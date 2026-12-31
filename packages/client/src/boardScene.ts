// Milestone M3 Visual Pass: Dark Wood Table, Recessed Slate Mat, and 10x10 Reference-Matched Isometric Renderer.
// Displays pure @hollowhearth/engine state only — zero rules hardcoded.

import Phaser from 'phaser';
import {
  coordKey,
  getActiveExplorer,
  getBowRange,
  getMonsterIntents,
  getMonsterRangeTiles,
  getMonsterThreatTiles,
  getReachableTiles,
  getValidCardTargets,
  inspectEnemyAttackLine,
  inspectLineOfSight,
  isInStraightLine,
  manhattanDistance,
  predictBossRound1Route,
  traceStraightRangedLine,
  type ActionTarget,
  type ContentBundle,
  type Coord,
  type GameState,
  type TileState
} from '@hollowhearth/engine';
import {
  computeBoardTableAlignment,
  computeMapWorldBounds,
  computeRoundTableMetrics,
  computeTableLegGeometry,
  computeTileDepthAngle,
  degToRad,
  getBoardOuterCorners,
  getTileTopCorners,
  getVisibleTileSideFaces,
  gridPointToIsoAngle,
  HALF_TILE_H,
  HALF_TILE_W,
  isoToFlatGrid,
  normalizeAngleDeg,
  pointInRotatedTile,
  TILE_W,
  tileSkirtPx,
  type BoundingBox,
  type IsoPoint,
  type RotationStep,
  type TableLegGeometry
} from './projection.js';

export type CameraViewMode = 'room' | 'table' | 'transition_to_table' | 'transition_to_room';

export interface BoardLabelMetric {
  text: string;
  screenFontPx: number;
  screenX: number;
  screenY: number;
  halfW: number;
  halfH: number;
}

export type BoardInteractionMode =
  | { kind: 'move' }
  | { kind: 'scout' }
  | { kind: 'basic_strike' }
  | { kind: 'card'; cardInstanceId: string; cardId: string };

export interface HoverPayload {
  title: string;
  lines: string[];
  clientX: number;
  clientY: number;
}

export interface BoardCallbacks {
  onTileClick: (coord: Coord) => void;
  onPreviewTileClick?: (coord: Coord) => void;
  onTargetEnemyClick: (target: ActionTarget) => void;
  onTargetAllyClick: (explorerId: string) => void;
  onSelectTile: (coord: Coord | null) => void;
  onHover: (payload: HoverPayload | null) => void;
  onZoomChange?: (zoom: number) => void;
}

function hexToInt(hex: string): number {
  return parseInt(hex.replace('#', ''), 16);
}

function tileHash(x: number, y: number, salt: number): number {
  let n = Math.imul(x + 23, 374761393) ^ Math.imul(y + 41, 668265263) ^ Math.imul(salt, 1442695041);
  n = (n ^ (n >>> 13)) * 1274126177;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function shadeHex(hex: string, factor: number): string {
  const n = hexToInt(hex);
  const r = Math.min(255, Math.max(0, Math.round(((n >> 16) & 255) * factor)));
  const g = Math.min(255, Math.max(0, Math.round(((n >> 8) & 255) * factor)));
  const b = Math.min(255, Math.max(0, Math.round((n & 255) * factor)));
  return `rgb(${r},${g},${b})`;
}

export interface AttackFxRequest {
  kind: 'melee' | 'ranged' | 'magic';
  from: Coord;
  to: Coord;
  colorHex?: string;
  targetSpriteId?: string;
  floatingText?: string;
  floatingColor?: string;
  formationText?: string;
}

export class IsometricBoardScene extends Phaser.Scene {
  private state: GameState | null = null;
  private content: ContentBundle | null = null;
  private mode: BoardInteractionMode = { kind: 'move' };
  private callbacks: BoardCallbacks;
  private reducedMotion = false;
  private fxQueue: AttackFxRequest[] = [];
  private fxBusy = false;
  private fxLayer!: Phaser.GameObjects.Container;

  private tableImage!: Phaser.GameObjects.Image;
  private roomImage: Phaser.GameObjects.Image | null = null;
  private roomDimGfx: Phaser.GameObjects.Graphics | null = null;
  private candleGfx: Phaser.GameObjects.Graphics | null = null;
  private boardImage!: Phaser.GameObjects.Image;
  private boardTex!: Phaser.Textures.CanvasTexture;
  private highlightGfx!: Phaser.GameObjects.Graphics;
  private tokenGfx!: Phaser.GameObjects.Graphics;
  private entityLayer!: Phaser.GameObjects.Container;
  private labelLayer!: Phaser.GameObjects.Container;
  private entitySprites = new Map<string, Phaser.GameObjects.Image>();

  private hoveredCoord: Coord | null = null;
  private selectedCoord: Coord | null = null;
  private selectedMonsterId: string | null = null;
  private bossVisualOverridePos: { x: number; y: number } | null = null;
  private isPreviewMode = false;
  private isDragging = false;
  private isRightRotating = false;
  private didPanDrag = false;
  private dragStart = { x: 0, y: 0 };
  private camStart = { x: 0, y: 0 };
  private rotateDragStartX = 0;
  private rotateDragStartAngle = 0;

  // Section 1 & 2 Two Camera Views (Room View & Table View) + Smooth 3s Transition State
  private viewMode: CameraViewMode = 'room';
  private rotationAllowed = false;
  private roomVisibility = 1; // 1 = full room + legs visible, 0 = pure wood table view (no room/legs)
  private transitionTween: Phaser.Tweens.Tween | null = null;
  private transitionCamPose: { x: number; y: number; zoom: number } | null = null;
  private roomTiltDeg = 0; // free gentle vertical tilt in Room View only; strictly 0 (clamped above table) in Table View
  private walkAnimActive = false;
  private lastBoardLabelMetrics: BoardLabelMetric[] = [];

  // Section 8 Zoom & Pan state (Table View: 0.6x..1.2x, rim stays on screen, text >= 14px!)
  private baseFitZoom = 0.72;
  private userZoom = 1.0;
  private panOffsetX = 0;
  private panOffsetY = 0;
  private readonly minUserZoom = 0.6;
  private readonly maxUserZoom = 1.2;

  // Stage 1 (Section 3): Full continuous 360-degree orbit rotation state
  private angleDeg = 0;
  private rotateTween: Phaser.Tweens.Tween | null = null;
  private heldKeys = { q: false, e: false };
  private roomCoverRect = { x: 0, y: 0, w: 1920, h: 1080 };

  // Dynamic world-space bounding boxes computed from all projected tiles + round table
  private lastMapWorldBounds: BoundingBox | null = null;
  private lastMatWorldBounds: BoundingBox | null = null;
  private boardCanvasW = 2240;
  private boardCanvasH = 2040;
  private boardOriginX = 1120;
  private boardOriginY = 880;

  constructor(callbacks: BoardCallbacks) {
    super('IsometricBoardScene');
    this.callbacks = callbacks;
  }

  preload(): void {
    // Load exact pre-change explorer sprites untouched (do not restyle, recolor, or redraw!)
    const charSpriteIds = [
      'aldric_goldvane',
      'kestrel_ravenshade',
      'seraphine_bladewind',
      'noemie_emberleaf',
      'dorvan_stonefist',
      'emmett_thornwood'
    ];
    for (const sid of charSpriteIds) {
      this.load.image(`char_${sid}`, `/assets/chars/${sid}.png`);
    }
    this.load.image('mob_frozen_span', '/assets/props/mob_frozen_span.png');
    this.load.image('mob_sunken_ruins', '/assets/props/mob_sunken_ruins.png');
    this.load.image('mob_lava_depths', '/assets/props/mob_lava_depths.png');
    this.load.image('mob_overgrown_terraces', '/assets/props/mob_overgrown_terraces.png');
    this.load.image('boss_titan', '/assets/boss_titan.png');
    this.load.image('loc_campsite', '/assets/props/loc_campsite.png');
    this.load.image('medieval_room_bg', '/assets/medieval_room_bg.jpg');
    this.load.image('round_table_top', '/assets/round_table_top.png');

    // Standing boss figures (transparent full-body standees matching explorer style; portraits stay in Book only!)
    for (const bk of ['frost_warden', 'bone_abbot', 'magma_tyrant', 'thorn_mother', 'hollow_beast']) {
      this.load.image(`boss_standee_${bk}`, `/assets/bosses/${bk}_standee.png`);
    }

    // High-detail sculpted 3D isometric terrain tile textures
    for (const tk of [
      'tile_grass',
      'tile_ice',
      'tile_lava',
      'tile_moss_stone',
      'tile_relic_spiral',
      'tile_sunken_stone',
      'tile_camp',
      'tile_frost_ridge',
      'tile_lava_vent',
      'tile_fog'
    ]) {
      this.load.image(tk, `/assets/tiles/${tk}.png`);
    }

    // High-detail sculpted 3D miniature structures & ruin props
    for (const sk of [
      'struct_market',
      'struct_watchtower',
      'struct_pet_den',
      'struct_healing_spring',
      'struct_shrine',
      'struct_monster_nest',
      'struct_altar',
      'struct_well',
      'struct_pressure_plate',
      'struct_collapsing_bridge',
      'struct_spore_field',
      'struct_camp_outpost',
      'prop_ruined_temple',
      'prop_stone_wall',
      'prop_gatehouse',
      'prop_rock_outcrop'
    ]) {
      this.load.image(sk, `/assets/structures/${sk}.png`);
    }
  }

  private getTextureImage(key: string): HTMLImageElement | null {
    if (!this.textures || !this.textures.exists(key)) return null;
    const src = this.textures.get(key).getSourceImage() as HTMLImageElement | null;
    return src && src.width > 0 ? src : null;
  }

  private pickTileTextureKey(tile: TileState): string {
    if (tile.isCamp) return 'tile_camp';
    if (tile.feature === 'relic_site') return 'tile_relic_spiral';
    if (tile.feature === 'frost_ridge') return 'tile_frost_ridge';
    if (tile.feature === 'vent') return 'tile_lava_vent';
    if (tile.biome === 'overgrown_terraces') {
      return tile.surface === 'moss_stone' || tile.surface === 'mossy_blocks' ? 'tile_moss_stone' : 'tile_grass';
    }
    if (tile.biome === 'frozen_span') return 'tile_ice';
    if (tile.biome === 'lava_depths') return 'tile_lava';
    if (tile.biome === 'sunken_ruins') {
      return tile.surface === 'moss_paving' || tile.surface === 'spiral_stone' ? 'tile_moss_stone' : 'tile_sunken_stone';
    }
    return 'tile_sunken_stone';
  }

  create(): void {
    // 1. Fixed Medieval Room Backdrop (stone walls, timber beams, shelf, chalkboard, cauldron hearth, rug, books, wall sconces).
    // Never rotates with the table; only the sconce candle flames flicker slowly (disabled under Reduced Motion).
    const initW = this.scale.width || 1920;
    const initH = this.scale.height || 1080;
    this.buildTableTexture(initW, initH);
    this.tableImage = this.add
      .image(initW / 2, initH / 2, 'wood_table_bg')
      .setOrigin(0.5, 0.5)
      .setScrollFactor(0)
      .setDepth(0);

    if (this.textures.exists('medieval_room_bg')) {
      this.roomImage = this.add
        .image(initW / 2, initH / 2, 'medieval_room_bg')
        .setOrigin(0.5, 0.5)
        .setScrollFactor(0)
        .setDepth(1);
    }
    this.roomDimGfx = this.add.graphics().setScrollFactor(0).setDepth(2);
    this.candleGfx = this.add.graphics().setScrollFactor(0).setDepth(3);

    // 2. High-detail 2D CanvasTexture for Round Iron-Banded Wooden Table + Centered Square Board + 3D Sculpted Tiles
    if (this.textures.exists('iso_board_tex')) {
      this.textures.remove('iso_board_tex');
    }
    this.boardTex = this.textures.createCanvas('iso_board_tex', this.boardCanvasW, this.boardCanvasH)!;
    this.boardImage = this.add
      .image(-this.boardOriginX, -this.boardOriginY, 'iso_board_tex')
      .setOrigin(0, 0)
      .setDepth(10);

    // 3. Interactive Highlights (Teal moves, Red targets, Gold selection)
    this.highlightGfx = this.add.graphics().setDepth(20);
    // 4. Soft Per-Character Ground Glows & Neutral Shadows
    this.tokenGfx = this.add.graphics().setDepth(28);
    // 5. Original Explorer, Monster, and Beast Sprites (depth-sorted by y)
    this.entityLayer = this.add.container(0, 0).setDepth(34);
    // 6. Crisp non-overlapping upright nameplates
    this.labelLayer = this.add.container(0, 0).setDepth(42);
    // 7. Light confirmed-only combat VFX & floating numbers
    this.fxLayer = this.add.container(0, 0).setDepth(50);

    // Suppress context menu on the game canvas so right-click drag smoothly orbits 360 degrees
    this.input.mouse?.disableContextMenu();

    this.fitCameraToBoard();

    // Pointer interaction (Quick Fix: Table is FIXED in place; clicks never pan):
    // - Right-click drag anywhere smoothly orbits the view 360 degrees around the fixed table.
    // - Left-click / left-drag on the table, its legs, or the board NEVER pans or moves them.
    // - Panning uses middle-mouse drag or left-drag on empty room background ONLY (after > 6px movement).
    // - Mouse wheel zooms between 0.6x and 1.2x (capped so the rim stays on screen in Table View).
    this.input.on('pointerdown', (pointer: Phaser.Input.Pointer) => {
      if (!this.cameras?.main) return;
      const isRight = pointer.button === 2 || pointer.rightButtonDown();
      if (isRight) {
        if (!this.rotationAllowed || (this.viewMode !== 'table' && this.viewMode !== 'transition_to_table')) {
          return;
        }
        this.isRightRotating = true;
        this.isDragging = false;
        this.didPanDrag = false;
        this.dragStart = { x: pointer.x, y: pointer.y };
        this.rotateDragStartX = pointer.x;
        this.rotateDragStartAngle = this.angleDeg;
        if (this.rotateTween) {
          this.rotateTween.stop();
          this.rotateTween = null;
        }
        this.callbacks.onHover(null);
        return;
      }
      const wp = this.cameras.main.getWorldPoint(pointer.x, pointer.y);
      const hitTile = this.pickTileAt(wp.x, wp.y);
      const onTableOrBoard = Boolean(hitTile) || this.isPointOnTableOrBoard(wp.x, wp.y);
      const isMiddle = pointer.button === 1 || pointer.middleButtonDown();
      const canLeftPanEmptyRoom = pointer.button === 0 && this.viewMode === 'room' && !onTableOrBoard;
      if (isMiddle || canLeftPanEmptyRoom) {
        this.isDragging = true;
        this.didPanDrag = false;
        this.dragStart = { x: pointer.x, y: pointer.y };
        this.camStart = { x: this.panOffsetX, y: this.panOffsetY };
      } else {
        this.isDragging = false;
        this.didPanDrag = false;
      }
    });

    this.input.on('pointermove', (pointer: Phaser.Input.Pointer) => {
      if (this.isRightRotating && pointer.rightButtonDown()) {
        const dx = pointer.x - this.rotateDragStartX;
        const nextAngle = normalizeAngleDeg(this.rotateDragStartAngle + dx * 0.35);
        // Free gentle pitch tilt in Room View only; Table View strictly clamps tilt above the tabletop (never shows legs/underside!)
        if (this.viewMode === 'room') {
          const dy = pointer.y - this.dragStart.y;
          this.roomTiltDeg = Phaser.Math.Clamp(dy * 0.08, -12, 12);
        } else {
          this.roomTiltDeg = 0;
        }
        if (Math.abs(nextAngle - this.angleDeg) > 0.01) {
          this.angleDeg = nextAngle;
          this.redrawAll();
        }
        this.callbacks.onHover(null);
        return;
      }
      if (this.isDragging && (pointer.leftButtonDown() || pointer.middleButtonDown())) {
        const dx = pointer.x - this.dragStart.x;
        const dy = pointer.y - this.dragStart.y;
        if (Math.hypot(dx, dy) > 6) {
          this.didPanDrag = true;
          const effZoom = Math.max(0.2, this.baseFitZoom * this.userZoom);
          this.panOffsetX = Phaser.Math.Clamp(this.camStart.x - dx / effZoom, -620, 620);
          this.panOffsetY = Phaser.Math.Clamp(this.camStart.y - dy / effZoom, -460, 460);
          this.applyCameraTransform();
          this.callbacks.onHover(null);
          return;
        }
      }
      this.handleHover(pointer);
    });

    this.input.on('gameout', () => {
      this.isDragging = false;
      this.isRightRotating = false;
      if (this.hoveredCoord) {
        this.hoveredCoord = null;
        this.redrawHighlights();
      }
      this.callbacks.onHover(null);
    });

    this.input.on('pointerup', (pointer: Phaser.Input.Pointer) => {
      if (pointer.button === 2 || this.isRightRotating) {
        this.isRightRotating = false;
        return;
      }
      const wasPan = this.didPanDrag;
      this.isDragging = false;
      this.didPanDrag = false;
      if (pointer.button === 0 && !wasPan) {
        this.handleClick(pointer);
      }
    });

    this.input.on(
      'wheel',
      (
        pointer: Phaser.Input.Pointer,
        _gameObjects: unknown,
        _deltaX: number,
        deltaY: number
      ) => {
        if (!deltaY || this.viewMode !== 'table') return;
        const factor = deltaY < 0 ? 1.12 : 1 / 1.12;
        this.setUserZoom(this.userZoom * factor, pointer.x, pointer.y);
      }
    );

    this.scale.on('resize', (gameSize: Phaser.Structs.Size) => {
      const w = Math.max(320, Math.round(gameSize.width));
      const h = Math.max(240, Math.round(gameSize.height));
      this.buildTableTexture(w, h);
      if (this.tableImage) {
        this.tableImage.setTexture('wood_table_bg');
      }
      this.fitCameraToBoard();
    });

    if (this.state && this.content) {
      this.redrawAll();
      this.fitCameraToBoard();
    }
  }

  public update(time: number, delta: number): void {
    // Smooth continuous Q / E held rotation ONLY when rotation is enabled (Preview Table mode)
    const dir = (this.heldKeys.e ? 1 : 0) - (this.heldKeys.q ? 1 : 0);
    if (this.rotationAllowed && this.viewMode === 'table' && dir !== 0 && this.boardTex && this.state) {
      if (this.rotateTween) {
        this.rotateTween.stop();
        this.rotateTween = null;
      }
      const speedDegPerSec = this.reducedMotion ? 75 : 92;
      this.angleDeg = normalizeAngleDeg(this.angleDeg + dir * speedDegPerSec * (delta / 1000));
      this.redrawAll();
    }

    // Slow wall-sconce candle flame flicker only when the room is visible (static under Reduced Motion; hidden in Table View)
    if (this.candleGfx && this.roomVisibility > 0.01) {
      this.drawCandleFlames(time);
    }
  }

  public sync(state: GameState, content: ContentBundle, mode: BoardInteractionMode): void {
    const firstSync = !this.state;
    this.state = state;
    this.content = content;
    this.mode = mode;
    if (this.boardTex) {
      this.redrawAll();
      if (firstSync) {
        this.fitCameraToBoard();
      }
    }
  }

  public setReducedMotion(enabled: boolean): void {
    this.reducedMotion = enabled;
    if (this.candleGfx) {
      this.drawCandleFlames(0);
    }
  }

  public setRotationAllowed(allowed: boolean): void {
    this.rotationAllowed = allowed;
    if (!allowed) {
      this.isRightRotating = false;
      this.heldKeys.q = false;
      this.heldKeys.e = false;
    }
  }

  public setPreviewMode(preview: boolean): void {
    this.isPreviewMode = preview;
    if (preview) {
      this.selectedMonsterId = null;
    }
    if (this.boardTex && this.state) {
      this.redrawHighlights();
      this.redrawTokensAndLabels();
    }
  }

  public getSelectedMonsterId(): string | null {
    return this.selectedMonsterId;
  }

  public selectMonsterForTest(monsterId: string | null): void {
    this.selectedMonsterId = monsterId;
    if (this.boardTex && this.state) {
      this.redrawHighlights();
      this.redrawTokensAndLabels();
    }
  }

  /** Phase 3D (Section 1): Slides the boss sprite, shadow, and HP bar one visible tile at a time (~0.4s per tile). */
  public animateBossMovePath(path: Coord[], onComplete?: () => void): void {
    if (!this.state || !this.tweens || path.length < 2) {
      this.bossVisualOverridePos = null;
      onComplete?.();
      return;
    }
    const spr = this.entitySprites.get('boss_titan');
    if (!spr) {
      this.bossVisualOverridePos = null;
      onComplete?.();
      return;
    }
    const stepMs = this.reducedMotion ? 110 : 400;
    const pts = path.map((c) => {
      const tile = this.state?.tiles[coordKey(c)];
      return this.project(c.x, c.y, tile?.revealed ? tile.height : 0);
    });
    const proxy = { x: pts[0].x, y: pts[0].y };
    this.bossVisualOverridePos = { x: proxy.x, y: proxy.y };
    this.redrawTokensAndLabels();

    let idx = 1;
    const stepNext = () => {
      if (idx >= pts.length || !spr.active) {
        this.bossVisualOverridePos = null;
        this.redrawTokensAndLabels();
        onComplete?.();
        return;
      }
      const nextPt = pts[idx++];
      this.tweens.add({
        targets: proxy,
        x: nextPt.x,
        y: nextPt.y,
        duration: stepMs,
        ease: 'Sine.easeInOut',
        onUpdate: () => {
          this.bossVisualOverridePos = { x: proxy.x, y: proxy.y };
          this.redrawTokensAndLabels();
        },
        onComplete: stepNext
      });
    };
    stepNext();
  }

  /** Phase 3D: Smoothly slides a small monster 1 tile along its move path (~0.32s). */
  public animateMonsterMovePath(monsterId: string, path: Coord[]): void {
    if (!this.state || !this.tweens || path.length < 2) return;
    const spr = this.entitySprites.get(`mob_${monsterId}`);
    if (!spr) return;
    const startTile = this.state.tiles[coordKey(path[0])];
    const endTile = this.state.tiles[coordKey(path[path.length - 1])];
    const p0 = this.project(path[0].x, path[0].y, startTile?.revealed ? startTile.height : 0);
    const p1 = this.project(path[path.length - 1].x, path[path.length - 1].y, endTile?.revealed ? endTile.height : 0);
    spr.setPosition(p0.x, p0.y + 4);
    this.tweens.add({
      targets: spr,
      x: p1.x,
      y: p1.y + 4,
      duration: this.reducedMotion ? 100 : 320,
      ease: 'Sine.easeInOut'
    });
  }

  /** Deterministic helper to position the boss (with shadow & HP bar) mid-step between two tiles for live visual verification. */
  public setBossMidMoveForTest(from: Coord, to: Coord, progress = 0.55): void {
    if (!this.state) return;
    if (progress <= 0 || progress >= 1) {
      this.bossVisualOverridePos = null;
      this.redrawTokensAndLabels();
      return;
    }
    const t0 = this.state.tiles[coordKey(from)];
    const t1 = this.state.tiles[coordKey(to)];
    const p0 = this.project(from.x, from.y, t0?.revealed ? t0.height : 0);
    const p1 = this.project(to.x, to.y, t1?.revealed ? t1.height : 0);
    this.bossVisualOverridePos = {
      x: p0.x + (p1.x - p0.x) * progress,
      y: p0.y + (p1.y - p0.y) * progress
    };
    this.redrawTokensAndLabels();
  }

  /**
   * Phase 3D (Section 2): Visible Boss / Monster telegraph resolution (< 1s):
   * - Hit: melee swing (range 1) or ranged bolt (range > 1), target white flash + shake, floating damage number.
   * - Miss: swing/bolt at empty ground + crisp "Missed" floating label.
   */
  public playEnemyAttackFx(opts: {
    from: Coord;
    to: Coord;
    range: number;
    missed: boolean;
    damage?: number;
    attackerSpriteId?: string;
    targetSpriteId?: string;
    holdMs?: number;
  }): void {
    if (!this.fxLayer || !this.state || !this.tweens) return;
    const fromTile = this.state.tiles[coordKey(opts.from)];
    const toTile = this.state.tiles[coordKey(opts.to)];
    const p1 = this.project(opts.from.x, opts.from.y, fromTile?.revealed ? fromTile.height : 0);
    const p2 = this.project(opts.to.x, opts.to.y, toTile?.revealed ? toTile.height : 0);
    const isRanged = opts.range > 1;
    const totalMs = opts.holdMs ? opts.holdMs : this.reducedMotion ? 240 : 720;

    // Brief attacker lunge toward target
    const attackerSpr = opts.attackerSpriteId ? this.entitySprites.get(opts.attackerSpriteId) : undefined;
    if (attackerSpr && !this.reducedMotion && !opts.holdMs) {
      const origX = attackerSpr.x;
      const origY = attackerSpr.y;
      const dx = p2.x - p1.x;
      const dy = p2.y - p1.y;
      const dist = Math.max(1, Math.hypot(dx, dy));
      this.tweens.add({
        targets: attackerSpr,
        x: origX + (dx / dist) * 14,
        y: origY + (dy / dist) * 10,
        duration: 130,
        yoyo: true,
        ease: 'Quad.easeOut'
      });
    }

    const gfx = this.add.graphics();
    this.fxLayer.add(gfx);

    const showImpact = () => {
      if (opts.missed) {
        // Empty-ground swing dust / miss ring
        gfx.lineStyle(3.2, 0xcbd5e1, 0.85);
        gfx.strokeEllipse(p2.x, p2.y - 4, 42, 20);
        gfx.lineStyle(4, 0xf87171, 0.78);
        gfx.beginPath();
        gfx.arc(p2.x, p2.y - 16, 26, -Math.PI * 0.85, Math.PI * 0.15, false);
        gfx.strokePath();

        const missLbl = this.add
          .text(p2.x, p2.y - 46, 'Missed', {
            fontFamily: 'Inter, system-ui, sans-serif',
            fontSize: '18px',
            fontStyle: 'bold',
            color: '#f1f5f9',
            backgroundColor: 'rgba(15, 20, 32, 0.90)',
            padding: { x: 10, y: 4 },
            stroke: '#090b10',
            strokeThickness: 3
          })
          .setOrigin(0.5);
        this.fxLayer.add(missLbl);
        if (opts.holdMs) {
          this.time.delayedCall(opts.holdMs, () => {
            if (missLbl.active) missLbl.destroy();
            if (gfx.active) gfx.destroy();
          });
        } else {
          this.tweens.add({
            targets: [missLbl, gfx],
            alpha: 0,
            duration: Math.round(totalMs * 0.72),
            delay: Math.round(totalMs * 0.25),
            ease: 'Quad.easeOut',
            onComplete: () => {
              missLbl.destroy();
              gfx.destroy();
            }
          });
          this.tweens.add({
            targets: missLbl,
            y: p2.y - 72,
            duration: totalMs,
            ease: 'Cubic.easeOut'
          });
        }
        return;
      }

      // Hit: white flash + short shake on target + bold floating damage number
      if (opts.targetSpriteId) {
        const targetSpr = this.entitySprites.get(opts.targetSpriteId);
        if (targetSpr) {
          targetSpr.setTintFill(0xffffff);
          this.time.delayedCall(opts.holdMs ? 160 : 110, () => {
            if (targetSpr.active) targetSpr.clearTint();
          });
          if (!this.reducedMotion && !opts.holdMs) {
            const tx = targetSpr.x;
            this.tweens.add({
              targets: targetSpr,
              x: tx + 6,
              duration: 55,
              yoyo: true,
              repeat: 1,
              ease: 'Sine.easeInOut',
              onComplete: () => {
                if (targetSpr.active) targetSpr.x = tx;
              }
            });
          }
        }
      }

      gfx.lineStyle(4.5, 0xff523b, 0.94);
      gfx.beginPath();
      gfx.arc(p2.x, p2.y - 22, 28, -Math.PI * 0.85, Math.PI * 0.2, false);
      gfx.strokePath();
      gfx.fillStyle(0xffd2a6, 0.92);
      gfx.fillCircle(p2.x, p2.y - 22, 7);

      const dmgText = `-${opts.damage ?? 1}`;
      const dmgLbl = this.add
        .text(p2.x, p2.y - 54, dmgText, {
          fontFamily: 'JetBrains Mono, monospace',
          fontSize: '20px',
          fontStyle: 'bold',
          color: '#ff6b57',
          backgroundColor: 'rgba(18, 8, 10, 0.88)',
          padding: { x: 8, y: 3 },
          stroke: '#090608',
          strokeThickness: 3
        })
        .setOrigin(0.5);
      this.fxLayer.add(dmgLbl);

      if (opts.holdMs) {
        this.time.delayedCall(opts.holdMs, () => {
          if (dmgLbl.active) dmgLbl.destroy();
          if (gfx.active) gfx.destroy();
        });
      } else {
        this.tweens.add({
          targets: dmgLbl,
          y: p2.y - 84,
          alpha: 0,
          duration: totalMs,
          ease: 'Cubic.easeOut',
          onComplete: () => dmgLbl.destroy()
        });
        this.tweens.add({
          targets: gfx,
          alpha: 0,
          duration: Math.round(totalMs * 0.7),
          ease: 'Quad.easeOut',
          onComplete: () => gfx.destroy()
        });
      }
    };

    if (isRanged && !opts.holdMs) {
      // Glowing ranged bolt traveling from attacker to target tile
      const bolt = this.add.circle(p1.x, p1.y - 28, 6, 0xff6238, 1);
      bolt.setStrokeStyle(2, 0xfff0b8, 1);
      this.fxLayer.add(bolt);
      this.tweens.add({
        targets: bolt,
        x: p2.x,
        y: p2.y - 22,
        duration: Math.round(totalMs * 0.42),
        ease: 'Linear',
        onComplete: () => {
          bolt.destroy();
          showImpact();
        }
      });
    } else {
      if (isRanged) {
        // Draw crisp bolt trail in static hold capture mode
        gfx.lineStyle(3.5, 0xff7040, 0.9);
        gfx.beginPath();
        gfx.moveTo(p1.x, p1.y - 28);
        gfx.lineTo(p2.x, p2.y - 22);
        gfx.strokePath();
      }
      showImpact();
    }
  }

  public isRotationAllowed(): boolean {
    return this.rotationAllowed;
  }

  public setHeldRotateKey(key: 'q' | 'e', pressed: boolean): void {
    if (pressed && (!this.rotationAllowed || this.viewMode !== 'table')) return;
    this.heldKeys[key] = pressed;
  }

  private getAngleRad(): number {
    return degToRad(this.angleDeg);
  }

  private project(x: number, y: number, h: number): { x: number; y: number } {
    const w = this.state?.width ?? 12;
    const ht = this.state?.height ?? 12;
    return gridPointToIsoAngle(x, y, h, w, ht, this.getAngleRad());
  }

  private tileDepth(x: number, y: number): number {
    const w = this.state?.width ?? 12;
    const ht = this.state?.height ?? 12;
    return computeTileDepthAngle(x, y, w, ht, this.getAngleRad());
  }

  public getAngleDeg(): number {
    return Math.round(this.angleDeg * 100) / 100;
  }

  public setAngleDeg(deg: number): void {
    if (this.rotateTween) {
      this.rotateTween.stop();
      this.rotateTween = null;
    }
    this.angleDeg = normalizeAngleDeg(deg);
    if (this.boardTex && this.state) {
      this.redrawAll();
    }
  }

  /** Legacy 0..3 quadrant getter derived from continuous angleDeg. */
  public getRotation(): RotationStep {
    return (Math.round(this.angleDeg / 90) % 4) as RotationStep;
  }

  /** Smoothly rotates the table and board by `deltaDeg` (e.g., ±15 deg per button click) ONLY when rotation is allowed. */
  public rotateByDegrees(deltaDeg: number): void {
    if (!this.rotationAllowed || this.viewMode !== 'table') return;
    if (this.rotateTween) {
      this.rotateTween.stop();
      this.rotateTween = null;
    }
    const startDeg = this.angleDeg;
    const targetDeg = startDeg + deltaDeg;
    if (this.reducedMotion || !this.tweens) {
      this.angleDeg = normalizeAngleDeg(targetDeg);
      if (this.boardTex && this.state) this.redrawAll();
      return;
    }
    const proxy = { deg: startDeg };
    this.rotateTween = this.tweens.add({
      targets: proxy,
      deg: targetDeg,
      duration: 180,
      ease: 'Cubic.easeOut',
      onUpdate: () => {
        this.angleDeg = normalizeAngleDeg(proxy.deg);
        if (this.boardTex && this.state) this.redrawAll();
      },
      onComplete: () => {
        this.angleDeg = normalizeAngleDeg(targetDeg);
        this.rotateTween = null;
        if (this.boardTex && this.state) this.redrawAll();
      }
    });
  }

  /** Convenience step helper: turns 15 degrees per button click left (-1) or right (+1). */
  public rotate(delta: -1 | 1): void {
    this.rotateByDegrees(delta * 15);
  }

  /** Smoothly slides ONLY the moving explorer sprite after the rules engine confirms a move. */
  public animateMove(explorerId: string, from: Coord, to: Coord): void {
    if (!this.state || !this.tweens) return;
    const spr = this.entitySprites.get(`exp_${explorerId}`);
    if (!spr) return;
    const fromTile = this.state.tiles[coordKey(from)];
    const toTile = this.state.tiles[coordKey(to)];
    const startIso = this.project(from.x, from.y, fromTile?.revealed ? fromTile.height : 0);
    const endIso = this.project(to.x, to.y, toTile?.revealed ? toTile.height : 0);
    const duration = this.reducedMotion ? 80 : 240;
    spr.setPosition(startIso.x, startIso.y + 5);
    this.tweens.add({
      targets: spr,
      x: endIso.x,
      y: endIso.y + 5,
      duration,
      ease: 'Sine.easeOut'
    });
  }

  /** Queues light confirmed-only attack/ability VFX (0.6-0.8s, shortened under reduced motion). */
  public queueAttackEffect(req: AttackFxRequest): void {
    this.fxQueue.push(req);
    if (!this.fxBusy) {
      this.drainFxQueue();
    }
  }

  private drainFxQueue(): void {
    if (this.fxQueue.length === 0 || !this.fxLayer || !this.state) {
      this.fxBusy = false;
      return;
    }
    this.fxBusy = true;
    const req = this.fxQueue.shift()!;
    const fromTile = this.state.tiles[coordKey(req.from)];
    const toTile = this.state.tiles[coordKey(req.to)];
    const p1 = this.project(req.from.x, req.from.y, fromTile?.revealed ? fromTile.height : 0);
    const p2 = this.project(req.to.x, req.to.y, toTile?.revealed ? toTile.height : 0);
    const col = hexToInt(req.colorHex ?? (req.kind === 'ranged' ? '#88d8d0' : req.kind === 'magic' ? '#e9c675' : '#f4b56a'));
    const totalMs = this.reducedMotion ? 220 : 660;

    const gfx = this.add.graphics();
    this.fxLayer.add(gfx);

    const triggerHitFlash = () => {
      if (req.targetSpriteId) {
        const targetSpr = this.entitySprites.get(req.targetSpriteId);
        if (targetSpr) {
          targetSpr.setTintFill(0xffffff);
          this.time.delayedCall(120, () => {
            if (targetSpr.active) targetSpr.clearTint();
          });
          // Phase 3D (Section 3): Hitting the boss plays a short crisp impact shake!
          if (!this.reducedMotion && req.targetSpriteId === 'boss_titan') {
            const baseX = targetSpr.x;
            this.tweens.add({
              targets: targetSpr,
              x: baseX + 7,
              duration: 48,
              yoyo: true,
              repeat: 2,
              ease: 'Sine.easeInOut',
              onComplete: () => {
                if (targetSpr.active) targetSpr.x = baseX;
              }
            });
          }
        }
      }
      if (req.floatingText) {
        if (req.formationText) {
          const formTxt = this.add
            .text(p2.x, p2.y - 74, req.formationText, {
              fontFamily: 'Cinzel, Georgia, serif',
              fontSize: '12px',
              fontStyle: 'bold',
              color: '#ffe285',
              stroke: '#120d0a',
              strokeThickness: 3
            })
            .setOrigin(0.5);
          this.fxLayer.add(formTxt);
          this.tweens.add({
            targets: formTxt,
            y: p2.y - 104,
            alpha: 0,
            duration: Math.max(460, totalMs + 80),
            ease: 'Cubic.easeOut',
            onComplete: () => formTxt.destroy()
          });
        }
        const txt = this.add
          .text(p2.x, p2.y - 54, req.floatingText, {
            fontFamily: 'JetBrains Mono, monospace',
            fontSize: '14px',
            fontStyle: 'bold',
            color: req.floatingColor ?? '#ffdf9a',
            stroke: '#120d0a',
            strokeThickness: 3
          })
          .setOrigin(0.5);
        this.fxLayer.add(txt);
        this.tweens.add({
          targets: txt,
          y: p2.y - 84,
          alpha: 0,
          duration: Math.max(360, totalMs),
          ease: 'Cubic.easeOut',
          onComplete: () => txt.destroy()
        });
      }
    };

    if (req.kind === 'melee') {
      // Weapon slash arc + impact spark
      gfx.lineStyle(4, col, 0.92);
      gfx.beginPath();
      gfx.arc(p2.x, p2.y - 24, 24, -Math.PI * 0.85, Math.PI * 0.15, false);
      gfx.strokePath();
      gfx.fillStyle(0xfff4cf, 0.95);
      gfx.fillCircle(p2.x, p2.y - 24, 6);
      triggerHitFlash();
      this.tweens.add({
        targets: gfx,
        alpha: 0,
        duration: totalMs,
        ease: 'Quad.easeOut',
        onComplete: () => {
          gfx.destroy();
          this.drainFxQueue();
        }
      });
    } else if (req.kind === 'ranged') {
      // Projectile travels from attacker to target, then flashes hit
      const bolt = this.add.circle(p1.x, p1.y - 28, 5, col, 1);
      bolt.setStrokeStyle(1.5, 0xfff5d6, 1);
      this.fxLayer.add(bolt);
      this.tweens.add({
        targets: bolt,
        x: p2.x,
        y: p2.y - 24,
        duration: Math.round(totalMs * 0.55),
        ease: 'Linear',
        onComplete: () => {
          bolt.destroy();
          triggerHitFlash();
          gfx.lineStyle(2.5, col, 0.9);
          gfx.strokeCircle(p2.x, p2.y - 24, 14);
          this.tweens.add({
            targets: gfx,
            alpha: 0,
            duration: Math.round(totalMs * 0.45),
            onComplete: () => {
              gfx.destroy();
              this.drainFxQueue();
            }
          });
        }
      });
    } else {
      // Colored burst ring
      gfx.fillStyle(col, 0.32);
      gfx.fillCircle(p2.x, p2.y - 22, 22);
      gfx.lineStyle(2.5, col, 0.9);
      gfx.strokeCircle(p2.x, p2.y - 22, 24);
      triggerHitFlash();
      this.tweens.add({
        targets: gfx,
        alpha: 0,
        duration: totalMs,
        ease: 'Cubic.easeOut',
        onComplete: () => {
          gfx.destroy();
          this.drainFxQueue();
        }
      });
    }
  }

  /** Phase C.1: Expanding faint Noise ring that fades smoothly over 1 second (1000ms). */
  public playNoiseRing(coord: Coord, holdMs = 0): void {
    if (!this.fxLayer || !this.state || !this.tweens) return;
    const tile = this.state.tiles[coordKey(coord)];
    const center = this.project(coord.x, coord.y, tile?.revealed ? tile.height : 0);
    const ring = this.add.graphics();
    this.fxLayer.add(ring);

    const drawRing = (radius: number, alpha: number) => {
      ring.clear();
      ring.lineStyle(2.5, 0xf2d085, alpha);
      ring.strokeEllipse(center.x, center.y, radius * 2, radius);
      ring.lineStyle(1.4, 0x6ce6d8, alpha * 0.72);
      ring.strokeEllipse(center.x, center.y, radius * 1.38, radius * 0.69);
    };

    const proxy = { r: 24, a: 0.78 };
    drawRing(proxy.r, proxy.a);
    if (holdMs > 0) {
      // Optional hold used by live showcase verification so the ring is clearly visible mid-fade
      drawRing(112, 0.68);
      this.time.delayedCall(holdMs, () => {
        if (ring.active) ring.destroy();
      });
      return;
    }

    const duration = this.reducedMotion ? 320 : 1000;
    this.tweens.add({
      targets: proxy,
      r: 165,
      a: 0,
      duration,
      ease: 'Cubic.easeOut',
      onUpdate: () => drawRing(proxy.r, proxy.a),
      onComplete: () => ring.destroy()
    });
  }

  /** Phase C.4: Magma fracture pulse on tiles newly cracked by the Beast. */
  public playBeastCrackFx(coords: Coord[]): void {
    if (!this.fxLayer || !this.state || !this.tweens) return;
    const duration = this.reducedMotion ? 260 : 850;
    for (const c of coords) {
      const tile = this.state.tiles[coordKey(c)];
      const p = this.project(c.x, c.y, tile?.revealed ? tile.height : 0);
      const gfx = this.add.graphics();
      gfx.lineStyle(3, 0xff7038, 0.95);
      gfx.strokeEllipse(p.x, p.y, 72, 36);
      gfx.fillStyle(0xff4a1c, 0.28);
      gfx.fillEllipse(p.x, p.y, 58, 28);
      this.fxLayer.add(gfx);
      this.tweens.add({
        targets: gfx,
        alpha: 0,
        duration,
        ease: 'Quad.easeOut',
        onComplete: () => gfx.destroy()
      });
    }
  }

  /** Spawns a crisp short floating label directly above a board tile (start-of-turn effects, discoveries, heals). */
  public spawnFloatingLabel(coord: Coord, text: string, colorHex = '#f5d27a', delayMs = 0): void {
    if (!this.fxLayer || !this.state || !this.tweens) return;
    const run = () => {
      if (!this.fxLayer || !this.state) return;
      const tile = this.state.tiles[coordKey(coord)];
      const p = this.project(coord.x, coord.y, tile?.revealed ? tile.height : 0);
      const labelScale = Phaser.Math.Clamp(1 / Math.sqrt(this.userZoom), 0.72, 1.35);
      const lbl = this.add
        .text(p.x, p.y - 34, text, {
          fontFamily: '"Inter", system-ui, sans-serif',
          fontSize: '13px',
          fontStyle: 'bold',
          color: colorHex,
          backgroundColor: 'rgba(12, 16, 28, 0.88)',
          padding: { x: 6, y: 2 },
          stroke: '#070a12',
          strokeThickness: 3
        })
        .setOrigin(0.5)
        .setScale(labelScale);
      this.fxLayer.add(lbl);
      const duration = this.reducedMotion ? 320 : 1250;
      this.tweens.add({
        targets: lbl,
        y: p.y - 68,
        alpha: 0,
        duration,
        ease: 'Cubic.easeOut',
        onComplete: () => lbl.destroy()
      });
    };
    if (delayMs > 0) {
      this.time.delayedCall(delayMs, run);
    } else {
      run();
    }
  }

  public getUserZoom(): number {
    return this.userZoom;
  }

  public getViewMode(): CameraViewMode {
    return this.viewMode;
  }

  /**
   * Computes exact world-space camera pose (centerX, centerY, zoom) for Room View vs Table View.
   * - Room View: keeps table size & leg length unchanged, positioned down so all 4 leg feet rest cleanly on the crimson rug!
   * - Table View: board fills 45-55% of screen width (~50%), centered on the round tabletop with >= 15% wood visible on left & right.
   */
  private computeViewPose(targetMode: 'room' | 'table'): { x: number; y: number; zoom: number } {
    const vw = this.scale.width || window.innerWidth || 1920;
    const vh = this.scale.height || window.innerHeight || 1080;
    const w = this.state?.width ?? 12;
    const h = this.state?.height ?? 12;
    const tableMetrics = computeRoundTableMetrics(w, h, 1.5);

    if (targetMode === 'room') {
      // Section 1: Table is small, in the background on the left of the room view, lowered onto the crimson rug
      // so ALL FOUR feet and their soft <=35% contact shadows sit fully inside the rug's edges (identical physical size for 6x6 & 12x12)!
      const baseRefZoom = Phaser.Math.Clamp(0.188 * (vw / 1920), 0.132, 0.20);
      const roomZoom = baseRefZoom / Math.max(0.25, tableMetrics.scaleRatio);
      const defaultLegs = computeTableLegGeometry(
        tableMetrics.rx,
        tableMetrics.ry,
        tableMetrics.rimThicknessPx,
        0,
        0.8,
        tableMetrics.legHeightPx
      );
      const frontFootWorldY = Math.max(...defaultLegs.map((l) => l.footY));
      // Match reference image table position: centered cleanly on the crimson carpet between Book & Prep panel
      const targetScreenX = vw <= 1440 ? vw * 0.468 : vw * 0.515;
      const targetFootScreenY = vw <= 1440 ? vh * 0.885 : vh * 0.892;
      return {
        x: tableMetrics.centerX - (targetScreenX - vw / 2) / roomZoom,
        y: frontFootWorldY - (targetFootScreenY - vh / 2) / roomZoom,
        zoom: roomZoom
      };
    }

    // Table View (Quick Fix): board fills 45-55% of screen width (~50%) with >= 15% wood on left & right, centered on tabletop!
    const boardWorldWidth = (w + 0.48) * TILE_W;
    const rimWorldW = tableMetrics.rx * 2 + 24;
    const rimWorldH = tableMetrics.ry * 2 + tableMetrics.rimThicknessPx + 24;
    const zoomFor50Pct = (0.50 * vw) / boardWorldWidth;
    const zoomForRimFit = Math.min((vw - 24) / rimWorldW, (vh - 18) / rimWorldH);
    const minZoomFor45Pct = (0.455 * vw) / boardWorldWidth;
    const maxZoomFor55Pct = (0.545 * vw) / boardWorldWidth;
    const tableZoom = Phaser.Math.Clamp(Math.min(zoomFor50Pct, zoomForRimFit), minZoomFor45Pct, maxZoomFor55Pct);

    // Center the board on the round tabletop in the viewport (keeping full wood rim visible on all sides)
    const safeCenterY = vh / 2 - (vh <= 840 ? 12 : 16);
    return {
      x: 0,
      y: tableMetrics.rimThicknessPx * 0.25 - (safeCenterY - vh / 2) / tableZoom,
      zoom: tableZoom
    };
  }

  /** Max user zoom in Table View: up to 1.2x, stopping earlier if the round table rim would leave the screen! */
  private getMaxTableUserZoom(): number {
    const vw = this.scale.width || window.innerWidth || 1920;
    const vh = this.scale.height || window.innerHeight || 1080;
    const w = this.state?.width ?? 12;
    const h = this.state?.height ?? 12;
    const tm = computeRoundTableMetrics(w, h, 1.5);
    const maxEffZoomForRim = Math.min(
      (vw - 8) / (tm.rx * 2),
      (vh - 8) / (tm.ry * 2 + tm.rimThicknessPx)
    );
    const rimCapUserZoom = maxEffZoomForRim / Math.max(0.1, this.baseFitZoom);
    return Phaser.Math.Clamp(Math.floor(rimCapUserZoom * 100) / 100, 1.0, this.maxUserZoom);
  }

  /** Returns true if world point (worldX, worldY) lies on the round table, its rim, or (in Room View) its legs. */
  private isPointOnTableOrBoard(worldX: number, worldY: number): boolean {
    const w = this.state?.width ?? 12;
    const h = this.state?.height ?? 12;
    const tm = computeRoundTableMetrics(w, h, 1.5);
    const onTop = (worldX / (tm.rx + 16)) ** 2 + (worldY / (tm.ry + 16)) ** 2 <= 1;
    const onRim =
      worldY >= 0 && (worldX / (tm.rx + 16)) ** 2 + ((worldY - tm.rimThicknessPx) / (tm.ry + 16)) ** 2 <= 1;
    if (onTop || onRim) return true;
    if (this.roomVisibility > 0.01) {
      const legs = computeTableLegGeometry(tm.rx, tm.ry, tm.rimThicknessPx, this.getAngleRad(), 0.8, tm.legHeightPx);
      for (const leg of legs) {
        if (Math.abs(worldX - leg.x) <= 60 * tm.scaleRatio && worldY >= leg.undersideY && worldY <= leg.footY + 26 * tm.scaleRatio) {
          return true;
        }
      }
    }
    return false;
  }

  public getSelectedCoord(): Coord | null {
    return this.selectedCoord ? { ...this.selectedCoord } : null;
  }

  public getCameraState(): {
    viewMode: CameraViewMode;
    angleDeg: number;
    userZoom: number;
    effZoom: number;
    panOffsetX: number;
    panOffsetY: number;
    scrollX: number;
    scrollY: number;
    tableCenterScreen: IsoPoint;
  } | null {
    if (!this.cameras?.main) return null;
    const cam = this.cameras.main;
    return {
      viewMode: this.viewMode,
      angleDeg: this.angleDeg,
      userZoom: this.userZoom,
      effZoom: cam.zoom,
      panOffsetX: this.panOffsetX,
      panOffsetY: this.panOffsetY,
      scrollX: cam.scrollX,
      scrollY: cam.scrollY,
      tableCenterScreen: {
        x: (0 - cam.worldView.x) * cam.zoom,
        y: (0 - cam.worldView.y) * cam.zoom
      }
    };
  }

  /** Immediately switches camera mode without transition (used on initial run start or reset). */
  public setViewModeImmediate(mode: 'room' | 'table'): void {
    if (this.transitionTween) {
      this.transitionTween.stop();
      this.transitionTween = null;
    }
    this.transitionCamPose = null;
    this.viewMode = mode;
    this.rotationAllowed = mode === 'table';
    this.roomVisibility = mode === 'room' ? 1 : 0;
    this.roomTiltDeg = 0;
    this.userZoom = 1.0;
    this.panOffsetX = 0;
    this.panOffsetY = 0;
    this.fitCameraToBoard();
    this.redrawAll();
    this.callbacks.onZoomChange?.(1.0);
  }

  /**
   * Section 3: Smoothly transitions from Room View to Table View.
   * - Full lock-in uses durationMs=3000 with party walk; Preview Table uses durationMs=1000 without walk.
   * - Room backdrop and table legs fade out during the final third of the transition.
   */
  public transitionToTableView(onComplete?: () => void, durationMs = 3000, withWalk = true): void {
    if (this.transitionTween) {
      this.transitionTween.stop();
      this.transitionTween = null;
    }
    this.viewMode = 'transition_to_table';
    this.roomTiltDeg = 0;
    this.userZoom = 1.0;
    this.panOffsetX = 0;
    this.panOffsetY = 0;

    if (withWalk) {
      this.playPartyTravelWalk(false);
    }

    if (this.reducedMotion || !this.tweens) {
      const cutMs = durationMs <= 1200 ? 320 : 500;
      this.time.delayedCall(cutMs, () => {
        this.viewMode = 'table';
        this.roomVisibility = 0;
        this.transitionCamPose = null;
        this.fitCameraToBoard();
        this.redrawAll();
        onComplete?.();
      });
      return;
    }

    const fromPose = this.computeViewPose('room');
    const toPose = this.computeViewPose('table');
    const proxy = { t: 0 };

    this.transitionTween = this.tweens.add({
      targets: proxy,
      t: 1,
      duration: durationMs,
      ease: 'Cubic.easeInOut',
      onUpdate: () => {
        this.applyTransitionProgress(proxy.t, fromPose, toPose, true);
      },
      onComplete: () => {
        this.transitionTween = null;
        this.transitionCamPose = null;
        this.viewMode = 'table';
        this.roomVisibility = 0;
        this.fitCameraToBoard();
        this.redrawAll();
        onComplete?.();
      }
    });
  }

  /**
   * Section 3: Smoothly returns from Table View to Room View (2500ms after round end, 1000ms for Preview Back).
   */
  public transitionToRoomView(onComplete?: () => void, durationMs = 2500): void {
    if (this.transitionTween) {
      this.transitionTween.stop();
      this.transitionTween = null;
    }
    this.viewMode = 'transition_to_room';
    this.userZoom = 1.0;
    this.panOffsetX = 0;
    this.panOffsetY = 0;

    if (this.reducedMotion || !this.tweens) {
      const cutMs = durationMs <= 1200 ? 320 : 500;
      this.time.delayedCall(cutMs, () => {
        this.viewMode = 'room';
        this.roomVisibility = 1;
        this.transitionCamPose = null;
        this.fitCameraToBoard();
        this.redrawAll();
        onComplete?.();
      });
      return;
    }

    const fromPose = this.computeViewPose('table');
    const toPose = this.computeViewPose('room');
    const proxy = { t: 0 };

    this.transitionTween = this.tweens.add({
      targets: proxy,
      t: 1,
      duration: durationMs,
      ease: 'Cubic.easeInOut',
      onUpdate: () => {
        this.applyTransitionProgress(proxy.t, fromPose, toPose, false);
      },
      onComplete: () => {
        this.transitionTween = null;
        this.transitionCamPose = null;
        this.viewMode = 'room';
        this.roomVisibility = 1;
        this.fitCameraToBoard();
        this.redrawAll();
        onComplete?.();
      }
    });
  }

  /** Deterministic transition pose setter (e.g. t=0.55) for verifying mid-transition screenshots cleanly. */
  public setTransitionProgressForVerification(t: number): void {
    if (this.transitionTween) {
      this.transitionTween.stop();
      this.transitionTween = null;
    }
    this.viewMode = 'transition_to_table';
    const clamped = Phaser.Math.Clamp(t, 0, 1);
    const fromPose = this.computeViewPose('room');
    const toPose = this.computeViewPose('table');
    this.applyTransitionProgress(clamped, fromPose, toPose, true);
  }

  private applyTransitionProgress(
    t: number,
    fromPose: { x: number; y: number; zoom: number },
    toPose: { x: number; y: number; zoom: number },
    toTable: boolean
  ): void {
    // Smooth zoom & pan interpolation
    const zoom = Phaser.Math.Linear(fromPose.zoom, toPose.zoom, t);
    const x = Phaser.Math.Linear(fromPose.x, toPose.x, t);
    const y = Phaser.Math.Linear(fromPose.y, toPose.y, t);
    this.transitionCamPose = { x, y, zoom };

    // Section 3: Room and legs fade out during the LAST 1.0s of the 3.0s move (t in [0.667, 1.0])
    if (toTable) {
      this.roomVisibility = t < 0.667 ? 1 : Phaser.Math.Clamp(1 - (t - 0.667) / 0.333, 0, 1);
    } else {
      // Returning to room: fade room & legs back in during the first 1.2s
      this.roomVisibility = Phaser.Math.Clamp(t / 0.5, 0, 1);
    }

    this.applyCameraTransform();
    this.redrawAll();
  }

  /** Visual travel walk for the party (and pet if adopted) from Camp to the entrance (3.2s normal, 1.0s Reduced Motion). */
  public playPartyTravelWalk(reverse = false): void {
    if (!this.state || !this.tweens) return;
    this.walkAnimActive = true;
    const camp = this.state.campPosition;
    const waypoints: Coord[] = [
      { x: camp.x, y: Math.min(this.state.height - 1, camp.y) },
      { x: Math.max(0, camp.x - 1), y: Math.max(0, camp.y - 1) },
      { x: camp.x, y: Math.max(0, camp.y - 1) },
      { x: camp.x, y: camp.y }
    ];
    const path = reverse ? [...waypoints].reverse() : waypoints;
    const totalMs = this.reducedMotion ? 1000 : 3200;
    const stepMs = Math.round(totalMs / Math.max(1, path.length - 1));

    for (const exp of this.state.explorers) {
      const spr = this.entitySprites.get(`exp_${exp.id}`);
      if (!spr) continue;
      const pts = path.map((c) => {
        const tile = this.state?.tiles[coordKey(c)];
        const iso = this.project(c.x, c.y, tile?.revealed ? tile.height : 0);
        return { x: iso.x, y: iso.y + 5 };
      });
      spr.setPosition(pts[0].x, pts[0].y);
      let idx = 1;
      const stepNext = () => {
        if (idx >= pts.length || !spr.active) {
          this.walkAnimActive = false;
          return;
        }
        const target = pts[idx++];
        this.tweens.add({
          targets: spr,
          x: target.x,
          y: target.y,
          duration: stepMs,
          ease: 'Sine.easeInOut',
          onComplete: stepNext
        });
      };
      stepNext();
    }
  }

  /** Sets user zoom strictly clamped to [0.6x, 1.2x] in Table View (disabled in Room View!). */
  public setUserZoom(nextZoom: number, anchorScreenX?: number, anchorScreenY?: number): number {
    if (this.viewMode === 'room') {
      return this.userZoom;
    }
    const maxAllowedUserZoom =
      this.viewMode === 'table' ? this.getMaxTableUserZoom() : this.maxUserZoom;
    const clamped = Phaser.Math.Clamp(
      Math.round(nextZoom * 100) / 100,
      this.minUserZoom,
      maxAllowedUserZoom
    );
    if (!this.cameras?.main) {
      this.userZoom = clamped;
      this.callbacks.onZoomChange?.(clamped);
      return clamped;
    }

    const cam = this.cameras.main;
    const beforeWorld =
      anchorScreenX !== undefined && anchorScreenY !== undefined
        ? cam.getWorldPoint(anchorScreenX, anchorScreenY)
        : null;

    this.userZoom = clamped;
    this.applyCameraTransform();

    if (beforeWorld && anchorScreenX !== undefined && anchorScreenY !== undefined) {
      const afterWorld = cam.getWorldPoint(anchorScreenX, anchorScreenY);
      this.panOffsetX = Phaser.Math.Clamp(this.panOffsetX + (beforeWorld.x - afterWorld.x), -620, 620);
      this.panOffsetY = Phaser.Math.Clamp(this.panOffsetY + (beforeWorld.y - afterWorld.y), -460, 460);
      this.applyCameraTransform();
    }

    // Re-scale ONLY board labels so text NEVER falls below 14 screen pixels at any zoom level (including 0.6x)
    this.redrawTokensAndLabels();
    this.callbacks.onZoomChange?.(clamped);
    return clamped;
  }

  /** Stage 4 (Section 9): Smoothly pulls camera zoom to target within [0.6x, maxAllowedUserZoom]. */
  public animateZoomTo(targetZoom: number, durationMs = 1000): void {
    const maxAllowed = this.viewMode === 'table' ? this.getMaxTableUserZoom() : this.maxUserZoom;
    const clamped = Phaser.Math.Clamp(Math.round(targetZoom * 100) / 100, this.minUserZoom, maxAllowed);
    if (!this.tweens || !this.cameras?.main) {
      this.setUserZoom(clamped);
      return;
    }
    const holder = { z: this.userZoom };
    this.tweens.add({
      targets: holder,
      z: clamped,
      duration: durationMs,
      ease: 'Cubic.easeInOut',
      onUpdate: () => {
        this.userZoom = holder.z;
        this.applyCameraTransform();
      },
      onComplete: () => {
        this.userZoom = clamped;
        this.panOffsetX = 0;
        this.panOffsetY = 0;
        this.applyCameraTransform();
        this.redrawTokensAndLabels();
        this.callbacks.onZoomChange?.(clamped);
      }
    });
  }

  /** Section 3 & 8: Reset view returns the board to default angle (0 deg), centers it, and resets zoom to 1.0x. */
  public resetView(): void {
    if (this.rotateTween) {
      this.rotateTween.stop();
      this.rotateTween = null;
    }
    this.angleDeg = 0;
    this.roomTiltDeg = 0;
    this.userZoom = 1.0;
    this.panOffsetX = 0;
    this.panOffsetY = 0;
    this.redrawAll();
    this.fitCameraToBoard();
    this.callbacks.onZoomChange?.(1.0);
  }

  /** Returns live board label metrics, tile screen width, board screen width %, rim visibility, and leg foot coordinates. */
  public getReadabilityMetrics(): {
    viewMode: CameraViewMode;
    roomVisibility: number;
    roomOrLegsVisible: boolean;
    viewport: { width: number; height: number };
    userZoom: number;
    effZoom: number;
    tileWidthScreenPx: number;
    boardWidthScreenPx: number;
    boardWidthPct: number;
    woodLeftPct: number;
    woodRightPct: number;
    rimOnScreen: boolean;
    legFeetScreen: Array<{ index: number; isFront: boolean; x: number; y: number; yPct: number }>;
    minLabelFontPx: number;
    labelCount: number;
    overlappingLabelPairs: number;
    labels: BoardLabelMetric[];
  } | null {
    if (!this.cameras?.main || !this.state) return null;
    const cam = this.cameras.main;
    const vw = this.scale.width || window.innerWidth;
    const vh = this.scale.height || window.innerHeight;
    const effZoom = cam.zoom;
    const tileWidthScreenPx = TILE_W * effZoom;
    const tm = computeRoundTableMetrics(this.state.width, this.state.height, 1.5);
    const align = computeBoardTableAlignment(
      this.state.width,
      this.state.height,
      this.getAngleRad(),
      tm.rx,
      tm.ry,
      0.24
    );
    const xs = align.boardCorners.map((c) => c.x);
    const minBoardScreenX = (Math.min(...xs) - cam.worldView.x) * effZoom;
    const maxBoardScreenX = (Math.max(...xs) - cam.worldView.x) * effZoom;
    const boardWidthScreenPx = maxBoardScreenX - minBoardScreenX;
    const boardWidthPct = (boardWidthScreenPx / Math.max(1, vw)) * 100;
    const woodLeftPct = (minBoardScreenX / Math.max(1, vw)) * 100;
    const woodRightPct = ((vw - maxBoardScreenX) / Math.max(1, vw)) * 100;

    const rimLeft = (-tm.rx - cam.worldView.x) * effZoom;
    const rimRight = (tm.rx - cam.worldView.x) * effZoom;
    const rimTop = (-tm.ry - cam.worldView.y) * effZoom;
    const rimBottom = (tm.ry + tm.rimThicknessPx - cam.worldView.y) * effZoom;
    const rimOnScreen = rimLeft >= -2 && rimRight <= vw + 2 && rimTop >= -2 && rimBottom <= vh + 2;

    const legs = computeTableLegGeometry(tm.rx, tm.ry, tm.rimThicknessPx, this.getAngleRad(), 0.8, tm.legHeightPx);
    const legFeetScreen = legs.map((l) => {
      const sx = Math.round((l.x - cam.worldView.x) * effZoom);
      const sy = Math.round((l.footY - cam.worldView.y) * effZoom);
      return { index: l.index, isFront: l.isFront, x: sx, y: sy, yPct: Math.round((sy / Math.max(1, vh)) * 1000) / 10 };
    });

    let overlaps = 0;
    for (let i = 0; i < this.lastBoardLabelMetrics.length; i++) {
      const a = this.lastBoardLabelMetrics[i];
      for (let j = i + 1; j < this.lastBoardLabelMetrics.length; j++) {
        const b = this.lastBoardLabelMetrics[j];
        if (Math.abs(a.screenX - b.screenX) < a.halfW + b.halfW - 2 && Math.abs(a.screenY - b.screenY) < a.halfH + b.halfH - 2) {
          overlaps++;
        }
      }
    }

    const minLabelFontPx =
      this.lastBoardLabelMetrics.length > 0
        ? Math.min(...this.lastBoardLabelMetrics.map((l) => l.screenFontPx))
        : 0;

    return {
      viewMode: this.viewMode,
      roomVisibility: this.roomVisibility,
      roomOrLegsVisible: this.roomVisibility > 0.01,
      viewport: { width: vw, height: vh },
      userZoom: this.userZoom,
      effZoom,
      tileWidthScreenPx,
      boardWidthScreenPx,
      boardWidthPct,
      woodLeftPct,
      woodRightPct,
      rimOnScreen,
      legFeetScreen,
      minLabelFontPx,
      labelCount: this.lastBoardLabelMetrics.length,
      overlappingLabelPairs: overlaps,
      labels: this.lastBoardLabelMetrics
    };
  }

  /** Section 8: Moves camera to active explorer at turn start while preserving the current zoom level. */
  public focusOnCoord(coord: Coord): void {
    if (!this.cameras?.main || !this.state || !this.lastMatWorldBounds) return;
    // When at default 1.0x view and unpanned, keep full centered board view; when zoomed or panned, center on explorer!
    if (Math.abs(this.userZoom - 1.0) < 0.02 && Math.abs(this.panOffsetX) < 4 && Math.abs(this.panOffsetY) < 4) {
      return;
    }
    const tile = this.state.tiles[coordKey(coord)];
    const iso = this.project(coord.x, coord.y, tile?.revealed ? tile.height : 0);
    const targetPanX = Phaser.Math.Clamp(iso.x - this.lastMatWorldBounds.centerX, -620, 620);
    const targetPanY = Phaser.Math.Clamp(iso.y - this.lastMatWorldBounds.centerY, -460, 460);
    if (this.reducedMotion || !this.tweens) {
      this.panOffsetX = targetPanX;
      this.panOffsetY = targetPanY;
      this.applyCameraTransform();
      return;
    }
    this.tweens.add({
      targets: this,
      panOffsetX: targetPanX,
      panOffsetY: targetPanY,
      duration: 280,
      ease: 'Cubic.easeOut',
      onUpdate: () => this.applyCameraTransform()
    });
  }

  /** Returns viewport screen coordinates for a tile center (useful for accurate zoom-click verification). */
  public getTileScreenPosition(coord: Coord): { x: number; y: number } | null {
    if (!this.cameras?.main || !this.state) return null;
    const tile = this.state.tiles[coordKey(coord)];
    if (!tile) return null;
    const iso = this.project(tile.x, tile.y, tile.revealed ? tile.height : 0);
    const cam = this.cameras.main;
    return {
      x: (iso.x - cam.worldView.x) * cam.zoom,
      y: (iso.y - cam.worldView.y) * cam.zoom
    };
  }

  private getSafePlayAreaCenter(): { vw: number; vh: number; safeCenterX: number; safeCenterY: number } {
    const vw = this.scale.width || window.innerWidth || 1920;
    const vh = this.scale.height || window.innerHeight || 1080;
    const isNarrow = vw <= 1180;
    const isCompact = vw <= 1520 || vh <= 840;
    // Lower the table slightly so the medieval room walls, chalkboard, apothecary shelf & hearth breathe behind it,
    // while keeping the square board the largest centered focal element with zero HUD overlap.
    const topPad = isNarrow ? 142 : isCompact ? 132 : 162;
    const bottomPad = isNarrow ? 216 : isCompact ? 222 : 244;
    const sidePad = isNarrow ? 76 : isCompact ? 88 : 104;
    const safeLeft = sidePad;
    const safeRight = Math.max(safeLeft + 200, vw - sidePad);
    const safeTop = topPad;
    const safeBottom = Math.max(safeTop + 180, vh - bottomPad);
    return {
      vw,
      vh,
      safeCenterX: (safeLeft + safeRight) / 2,
      safeCenterY: (safeTop + safeBottom) / 2 + 12
    };
  }

  private applyCameraTransform(): void {
    if (!this.cameras?.main) return;
    if (this.transitionCamPose) {
      this.cameras.main.setZoom(this.transitionCamPose.zoom);
      this.cameras.main.centerOn(this.transitionCamPose.x, this.transitionCamPose.y);
      this.syncTableBackdropToViewport();
      return;
    }
    const pose = this.computeViewPose(this.viewMode === 'room' ? 'room' : 'table');
    this.baseFitZoom = pose.zoom;
    const maxAllowed = this.viewMode === 'table' ? this.getMaxTableUserZoom() : this.maxUserZoom;
    if (this.userZoom > maxAllowed) {
      this.userZoom = maxAllowed;
    }
    const effZoom = this.baseFitZoom * this.userZoom;
    this.cameras.main.setZoom(effZoom);
    this.cameras.main.centerOn(pose.x + this.panOffsetX, pose.y + this.panOffsetY);
    this.syncTableBackdropToViewport();
  }

  /**
   * Fits the active view mode (Room View or Table View) cleanly at 1920x1080, 1366x768, and any window resize.
   */
  public fitCameraToBoard(): void {
    if (!this.cameras?.main) return;
    const w = this.state?.width ?? 12;
    const h = this.state?.height ?? 12;
    const tileList = this.state ? Object.values(this.state.tiles) : [];
    const mapBounds = computeMapWorldBounds(tileList, w, h, 0, this.getAngleRad());
    const tableMetrics = computeRoundTableMetrics(w, h, 1.5);
    this.lastMapWorldBounds = mapBounds;
    this.lastMatWorldBounds = tableMetrics.bounds;

    const pose = this.computeViewPose(this.viewMode === 'room' ? 'room' : 'table');
    this.baseFitZoom = pose.zoom;
    this.applyCameraTransform();
    if (this.state) {
      this.redrawTokensAndLabels();
    }
  }

  /** Returns exact screen-pixel centering & margin metrics for board corners vs tabletop ellipse center. */
  public getCenteringMetrics(): {
    viewport: { width: number; height: number };
    rotation: RotationStep;
    angleDeg: number;
    boardCenterScreen: IsoPoint;
    tableTopCenterScreen: IsoPoint;
    centerDeltaX: number;
    centerDeltaY: number;
    sideMarginsScreen: [number, number, number, number];
    sideMarginSpreadPx: number;
    minCornerRimGapPx: number;
    mapScreenBox: BoundingBox;
    matScreenBox: BoundingBox;
    deltaX: number;
    deltaY: number;
  } | null {
    if (!this.cameras?.main || !this.state) return null;
    const cam = this.cameras.main;
    const vw = this.scale.width || window.innerWidth;
    const vh = this.scale.height || window.innerHeight;
    const angleRad = this.getAngleRad();
    const mapW = computeMapWorldBounds(
      Object.values(this.state.tiles),
      this.state.width,
      this.state.height,
      0,
      angleRad
    );
    const tableMetrics = computeRoundTableMetrics(this.state.width, this.state.height, 1.5);
    const align = computeBoardTableAlignment(
      this.state.width,
      this.state.height,
      angleRad,
      tableMetrics.rx,
      tableMetrics.ry,
      0.24
    );

    const toScreenPt = (p: IsoPoint): IsoPoint => ({
      x: (p.x - cam.worldView.x) * cam.zoom,
      y: (p.y - cam.worldView.y) * cam.zoom
    });

    const toScreenBox = (b: BoundingBox): BoundingBox => {
      const sx1 = (b.minX - cam.worldView.x) * cam.zoom;
      const sx2 = (b.maxX - cam.worldView.x) * cam.zoom;
      const sy1 = (b.minY - cam.worldView.y) * cam.zoom;
      const sy2 = (b.maxY - cam.worldView.y) * cam.zoom;
      return {
        minX: sx1,
        maxX: sx2,
        minY: sy1,
        maxY: sy2,
        width: sx2 - sx1,
        height: sy2 - sy1,
        centerX: (sx1 + sx2) / 2,
        centerY: (sy1 + sy2) / 2
      };
    };

    const boardCenterScreen = toScreenPt(align.boardCenter);
    const tableTopCenterScreen = toScreenPt(align.tableTopCenter);
    const centerDeltaX = Math.abs(boardCenterScreen.x - tableTopCenterScreen.x);
    const centerDeltaY = Math.abs(boardCenterScreen.y - tableTopCenterScreen.y);
    const sideMarginsScreen = align.sideMarginsWorld.map((m) => m * cam.zoom) as [number, number, number, number];
    const sideMarginSpreadPx = Math.max(...sideMarginsScreen) - Math.min(...sideMarginsScreen);
    const minCornerRimGapPx = align.minCornerRimGapWorld * cam.zoom;

    const mapScreenBox = toScreenBox(mapW);
    const matScreenBox = toScreenBox({
      minX: -tableMetrics.rx,
      maxX: tableMetrics.rx,
      minY: -tableMetrics.ry,
      maxY: tableMetrics.ry,
      width: tableMetrics.rx * 2,
      height: tableMetrics.ry * 2,
      centerX: 0,
      centerY: 0
    });
    return {
      viewport: { width: vw, height: vh },
      rotation: this.getRotation(),
      angleDeg: this.getAngleDeg(),
      boardCenterScreen,
      tableTopCenterScreen,
      centerDeltaX,
      centerDeltaY,
      sideMarginsScreen,
      sideMarginSpreadPx,
      minCornerRimGapPx,
      mapScreenBox,
      matScreenBox,
      deltaX: centerDeltaX,
      deltaY: centerDeltaY
    };
  }

  /** Locks the fixed medieval room backdrop & wall-sconce candles cleanly to the viewport regardless of zoom or rotation. */
  private syncTableBackdropToViewport(): void {
    if (!this.cameras?.main) return;
    const vw = this.scale.width || 1920;
    const vh = this.scale.height || 1080;
    const invZoom = 1 / Math.max(0.05, this.cameras.main.zoom);

    if (this.tableImage) {
      this.tableImage.setOrigin(0.5, 0.5).setPosition(vw / 2, vh / 2).setScale(invZoom);
    }

    const showRoom = this.roomVisibility > 0.01;
    if (this.roomImage) {
      const texW = this.roomImage.width || 1344;
      const texH = this.roomImage.height || 756;
      const coverScale = Math.max(vw / texW, vh / texH);
      const drawW = texW * coverScale;
      const drawH = texH * coverScale;
      this.roomCoverRect = {
        x: (vw - drawW) / 2,
        y: (vh - drawH) / 2,
        w: drawW,
        h: drawH
      };
      this.roomImage
        .setOrigin(0.5, 0.5)
        .setPosition(vw / 2, vh / 2)
        .setScale(coverScale * invZoom)
        .setAngle(0)
        .setAlpha(this.roomVisibility)
        .setVisible(showRoom);
    }

    if (this.roomDimGfx) {
      this.roomDimGfx.clear();
      this.roomDimGfx.setPosition(vw / 2, vh / 2).setScale(invZoom).setAlpha(this.roomVisibility).setVisible(showRoom);
      if (showRoom) {
        this.roomDimGfx.fillStyle(0x09070a, 0.34);
        this.roomDimGfx.fillRect(-vw / 2, -vh / 2, vw, vh);
        this.roomDimGfx.fillStyle(0x060508, 0.24);
        this.roomDimGfx.fillRect(-vw / 2, -vh / 2, vw, 118);
        this.roomDimGfx.fillStyle(0x060508, 0.28);
        this.roomDimGfx.fillRect(-vw / 2, vh / 2 - 210, vw, 210);
      }
    }

    if (this.candleGfx) {
      this.candleGfx.setPosition(vw / 2, vh / 2).setScale(invZoom).setAlpha(this.roomVisibility).setVisible(showRoom);
      if (showRoom) {
        this.drawCandleFlames(this.time?.now ?? 0);
      } else {
        this.candleGfx.clear();
      }
    }
  }

  /** Renders slow, gentle candle flame flicker ONLY on the two wall sconces (disabled under Reduced Motion). */
  private drawCandleFlames(timeMs: number): void {
    if (!this.candleGfx) return;
    const vw = this.scale.width || 1920;
    const vh = this.scale.height || 1080;
    const rect = this.roomCoverRect;
    this.candleGfx.clear();

    // Exact measured wick coordinates on medieval_room_bg.jpg
    const candles = [
      { u: 0.1042, v: 0.1931, phase: 0.0 },
      { u: 0.8891, v: 0.2381, phase: 2.3 }
    ];

    for (const c of candles) {
      const sx = rect.x + c.u * rect.w - vw / 2;
      const sy = rect.y + c.v * rect.h - vh / 2;
      const t = this.reducedMotion ? 0 : timeMs * 0.0024 + c.phase;
      const pulse = this.reducedMotion ? 0 : Math.sin(t) * 0.5 + Math.sin(t * 1.73) * 0.35 + Math.sin(t * 2.91) * 0.15;
      const swayX = this.reducedMotion ? 0 : Math.sin(t * 1.35) * 1.1;
      const flameH = 14 + pulse * 2.2;
      const glowR = 54 + pulse * 8;
      const glowA = 0.16 + pulse * 0.035;

      // Soft warm amber candlelight halo
      this.candleGfx.fillStyle(0xffa438, glowA * 0.55);
      this.candleGfx.fillCircle(sx, sy - 4, glowR);
      this.candleGfx.fillStyle(0xffcb68, glowA);
      this.candleGfx.fillCircle(sx, sy - 4, glowR * 0.45);

      // Outer golden flame teardrop
      this.candleGfx.fillStyle(0xff9c2e, 0.85);
      this.candleGfx.fillTriangle(sx - 4.5, sy + 2, sx + 4.5, sy + 2, sx + swayX, sy - flameH);
      // Bright warm white-gold inner core
      this.candleGfx.fillStyle(0xfff4c4, 0.96);
      this.candleGfx.fillTriangle(sx - 2.2, sy + 1, sx + 2.2, sy + 1, sx + swayX * 0.5, sy - flameH * 0.62);
    }
  }

  /**
   * Procedural Dark Polished Wood Table with subtle satin grain, warm overhead falloff,
   * and a thick, slightly raised outer wooden rim. Zero room, props, tokens, or glare.
   */
  private buildTableTexture(width: number, height: number): void {
    if (this.textures.exists('wood_table_bg')) {
      this.textures.remove('wood_table_bg');
    }
    const tex = this.textures.createCanvas('wood_table_bg', width, height)!;
    const ctx = tex.getContext();

    // Deep walnut-mahogany base fill (dim and low-contrast)
    const baseGrad = ctx.createRadialGradient(
      width * 0.5,
      height * 0.44,
      Math.min(width, height) * 0.08,
      width * 0.5,
      height * 0.48,
      Math.max(width, height) * 0.72
    );
    baseGrad.addColorStop(0, '#2e1f16');
    baseGrad.addColorStop(0.48, '#21150f');
    baseGrad.addColorStop(1, '#120b08');
    ctx.fillStyle = baseGrad;
    ctx.fillRect(0, 0, width, height);

    // Subtle horizontal satin wood planks & fine grain lines (zero glossy reflections)
    const plankCount = 9;
    const plankH = height / plankCount;
    for (let p = 0; p < plankCount; p++) {
      const py = p * plankH;
      const tone = (p % 2 === 0 ? 1 : -1) * 0.025;
      ctx.fillStyle = tone > 0 ? 'rgba(255, 210, 165, 0.022)' : 'rgba(0, 0, 0, 0.06)';
      ctx.fillRect(0, py, width, plankH);

      // Subtle plank seam
      ctx.fillStyle = 'rgba(8, 4, 2, 0.32)';
      ctx.fillRect(0, py, width, 1.5);

      // Delicate wavy wood grain fibers
      ctx.strokeStyle = 'rgba(18, 10, 6, 0.24)';
      ctx.lineWidth = 1;
      for (let g = 0; g < 6; g++) {
        const gy = py + (g + 0.5) * (plankH / 6);
        ctx.beginPath();
        ctx.moveTo(0, gy);
        for (let x = 0; x <= width; x += 120) {
          const wave = Math.sin(x * 0.004 + p * 1.9 + g * 0.8) * 3.2;
          ctx.lineTo(x, gy + wave);
        }
        ctx.stroke();
      }
    }

    // Thick, slightly raised outer table rim with soft beveled shadow
    const rim = Math.max(20, Math.round(Math.min(width, height) * 0.024));
    ctx.save();
    ctx.strokeStyle = '#38251a';
    ctx.lineWidth = rim * 2;
    ctx.strokeRect(0, 0, width, height);

    // Inner bevel highlight & recessed shadow along rim inner edge
    ctx.strokeStyle = 'rgba(220, 175, 128, 0.14)';
    ctx.lineWidth = 2;
    ctx.strokeRect(rim - 1, rim - 1, width - (rim - 1) * 2, height - (rim - 1) * 2);

    ctx.strokeStyle = 'rgba(5, 3, 2, 0.68)';
    ctx.lineWidth = 6;
    ctx.strokeRect(rim + 3, rim + 3, width - (rim + 3) * 2, height - (rim + 3) * 2);
    ctx.restore();

    // Soft warm overhead ambient light & gentle corner vignette
    const vig = ctx.createRadialGradient(
      width * 0.5,
      height * 0.45,
      Math.min(width, height) * 0.26,
      width * 0.5,
      height * 0.5,
      Math.max(width, height) * 0.68
    );
    vig.addColorStop(0, 'rgba(255, 206, 148, 0.045)');
    vig.addColorStop(0.55, 'rgba(0, 0, 0, 0)');
    vig.addColorStop(1, 'rgba(5, 3, 2, 0.56)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, width, height);

    tex.refresh();
  }

  private redrawAll(): void {
    this.redrawBoardCanvas();
    this.redrawHighlights();
    this.redrawTokensAndLabels();
  }

  /** Renders the Round Iron-Banded Wooden Table + Centered Square Board + all 360-deg rotated 3D isometric tiles. */
  private redrawBoardCanvas(): void {
    if (!this.state || !this.content || !this.boardTex) return;
    const ctx = this.boardTex.getContext();
    ctx.clearRect(0, 0, this.boardCanvasW, this.boardCanvasH);

    const state = this.state;
    const content = this.content;
    const angleRad = this.getAngleRad();

    // 1. Compute exact world bounds of the round table (board = 2/3 of table) + square board (centered on world origin 0,0)
    const mapBounds = computeMapWorldBounds(Object.values(state.tiles), state.width, state.height, 0, angleRad);
    const tableMetrics = computeRoundTableMetrics(state.width, state.height, 1.5);
    this.lastMapWorldBounds = mapBounds;
    this.lastMatWorldBounds = tableMetrics.bounds;

    this.boardOriginX = Math.round(this.boardCanvasW / 2);
    this.boardOriginY = Math.round(this.boardCanvasH / 2 - 140);
    this.boardImage.setPosition(-this.boardOriginX, -this.boardOriginY);

    // 2. Paint rotating Round Wooden Table with thick oak planks, iron rim bands, iron rivets, and sturdy grounded legs
    this.paintRoundWoodenTable(
      ctx,
      tableMetrics.rx,
      tableMetrics.ry,
      tableMetrics.rimThicknessPx,
      tableMetrics.legDropPx,
      angleRad
    );

    // 3. Paint Centered Square Game Board Frame sitting flat on the round tabletop
    const boardCorners = getBoardOuterCorners(state.width, state.height, angleRad, 0.24);
    this.paintSquareBoardFrame(ctx, boardCorners);

    // 4. Sort tiles strictly back-to-front by continuous rotated depth
    const sorted = Object.values(state.tiles).sort(
      (a, b) => this.tileDepth(a.x, a.y) - this.tileDepth(b.x, b.y)
    );

    const occupiedStructures = new Set<string>();
    for (const exp of state.explorers) {
      if (exp.knockedOut) continue;
      const t = state.tiles[coordKey(exp.position)];
      if (t?.structureId) occupiedStructures.add(t.structureId);
    }

    for (const tile of sorted) {
      const h = tile.revealed ? tile.height : 0;
      const iso = this.project(tile.x, tile.y, h);
      const cx = this.boardOriginX + iso.x;
      const cy = this.boardOriginY + iso.y;
      const skirt = tileSkirtPx(h);
      const corners = this.tileCanvasCorners(tile.x, tile.y, h, 0);

      if (!tile.revealed) {
        this.paintUnexploredStoneTile(ctx, tile, cx, cy, corners);
        continue;
      }

      this.paintRevealedTileBlock(ctx, tile, cx, cy, skirt, content, corners);

      if (tile.transition) {
        this.paintTransitionOverlay(ctx, tile, cx, cy, corners);
      }
      if (tile.crossing === 'ramp') {
        this.paintStoneRamp(ctx, cx, cy);
      }
      if (tile.crossing === 'bridge') {
        this.paintStoneBridge(ctx, cx, cy, corners);
      }
      if (tile.feature) {
        this.paintTileFeature(ctx, tile, cx, cy);
      }
      if (tile.obstacle && tile.crossing !== 'bridge') {
        this.paintObstacle(ctx, tile, cx, cy, corners);
      }
      if (tile.structureId) {
        this.paintStructurePiece(ctx, tile, cx, cy, occupiedStructures.has(tile.structureId));
      }
      if (tile.cracked) {
        this.paintCrackedGround(ctx, cx, cy, corners);
      }
      if (tile.tempLavaUntilRound && state.round <= tile.tempLavaUntilRound) {
        this.paintTempBossLava(ctx, cx, cy, corners);
      }
      if (tile.crackedSealMark) {
        this.paintCrackedSealMark(ctx, cx, cy, corners);
      }
      if (tile.cliffSides.length > 0) {
        this.paintMarkedCliffEdges(ctx, tile, cx, cy, corners);
      }
      if (tile.monument) {
        this.paintMonumentObelisk(ctx, tile.monument.accentColor, cx, cy);
      }
      if (tile.isCamp) {
        this.paintCampfireHearth(ctx, cx, cy);
      }
      if (tile.isBeastLair) {
        this.paintBeastLairSigil(ctx, cx, cy, corners);
      }
    }

    // 5. Phase 3F: Paint thin solid stone edge walls & open wooden doorways strictly back-to-front at every 360-deg angle!
    this.paintAllWallsAndDoors(ctx, state);

    this.boardTex.refresh();
  }

  /** Collects every unique interior edge wall/door across the map and paints them back-to-front at any rotation angle. */
  private paintAllWallsAndDoors(ctx: CanvasRenderingContext2D, state: GameState): void {
    interface EdgeRenderItem {
      kind: 'wall' | 'door';
      a: IsoPoint;
      b: IsoPoint;
      midY: number;
    }
    const items: EdgeRenderItem[] = [];
    const seen = new Set<string>();
    const dirs: Array<{ dir: 'n' | 's' | 'e' | 'w'; dx: number; dy: number; c0: number; c1: number }> = [
      { dir: 'n', dx: 0, dy: -1, c0: 0, c1: 1 },
      { dir: 'e', dx: 1, dy: 0, c0: 1, c1: 2 },
      { dir: 's', dx: 0, dy: 1, c0: 2, c1: 3 },
      { dir: 'w', dx: -1, dy: 0, c0: 3, c1: 0 }
    ];

    for (const tile of Object.values(state.tiles)) {
      const hasAny = (tile.walls && tile.walls.length > 0) || (tile.doors && tile.doors.length > 0);
      if (!hasAny) continue;
      const h = tile.revealed ? tile.height : 0;
      const corners = this.tileCanvasCorners(tile.x, tile.y, h, 0);

      for (const d of dirs) {
        const isWall = tile.walls?.includes(d.dir);
        const isDoor = tile.doors?.includes(d.dir);
        if (!isWall && !isDoor) continue;
        const nx = tile.x + d.dx;
        const ny = tile.y + d.dy;
        if (nx < 0 || nx >= state.width || ny < 0 || ny >= state.height) continue;

        const k1 = `${tile.x},${tile.y}`;
        const k2 = `${nx},${ny}`;
        const edgeKey = k1 < k2 ? `${k1}|${k2}` : `${k2}|${k1}`;
        if (seen.has(edgeKey)) continue;
        seen.add(edgeKey);

        const a = corners[d.c0];
        const b = corners[d.c1];
        items.push({
          kind: isDoor ? 'door' : 'wall',
          a,
          b,
          midY: (a.y + b.y) * 0.5
        });
      }
    }

    items.sort((u, v) => u.midY - v.midY);
    for (const item of items) {
      if (item.kind === 'wall') {
        this.paintStoneEdgeWall(ctx, item.a, item.b, 22);
      } else {
        this.paintOpenWoodenDoorway(ctx, item.a, item.b, 22);
      }
    }
  }

  /** Renders a thin, solid 3D carved stone wall along tile edge (a -> b), keeping both neighboring tiles fully usable. */
  private paintStoneEdgeWall(
    ctx: CanvasRenderingContext2D,
    a: IsoPoint,
    b: IsoPoint,
    wallH: number
  ): void {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.max(1, Math.hypot(dx, dy));
    // Perpendicular thickness offset (~3.2px each side = crisp thin 6.4px stone wall)
    const nx = (-dy / len) * 2.8;
    const ny = (dx / len) * 2.8;

    ctx.save();
    // Subtle ground contact shadow
    ctx.strokeStyle = 'rgba(6, 7, 12, 0.55)';
    ctx.lineWidth = 8.5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(a.x, a.y + 2);
    ctx.lineTo(b.x, b.y + 2);
    ctx.stroke();

    // Vertical stone wall face
    const faceGrad = ctx.createLinearGradient(a.x, a.y - wallH, b.x, b.y);
    faceGrad.addColorStop(0, '#827e76');
    faceGrad.addColorStop(0.55, '#625e57');
    faceGrad.addColorStop(1, '#474540');
    ctx.fillStyle = faceGrad;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.lineTo(b.x, b.y - wallH);
    ctx.lineTo(a.x, a.y - wallH);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#14171f';
    ctx.lineWidth = 1.6;
    ctx.stroke();

    // Carved ashlar stone course lines along the face
    ctx.strokeStyle = 'rgba(20, 22, 28, 0.48)';
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y - wallH * 0.48);
    ctx.lineTo(b.x, b.y - wallH * 0.48);
    for (const f of [0.32, 0.68]) {
      const mx = a.x + dx * f;
      const my = a.y + dy * f;
      ctx.moveTo(mx, my);
      ctx.lineTo(mx, my - wallH * 0.48);
    }
    const midX = a.x + dx * 0.5;
    const midY = a.y + dy * 0.5;
    ctx.moveTo(midX, midY - wallH * 0.48);
    ctx.lineTo(midX, midY - wallH);
    ctx.stroke();

    // Crisp beveled stone top cap so walls pop cleanly from every camera angle!
    ctx.fillStyle = '#bab3a4';
    ctx.beginPath();
    ctx.moveTo(a.x - nx, a.y - wallH - ny);
    ctx.lineTo(b.x - nx, b.y - wallH - ny);
    ctx.lineTo(b.x + nx, b.y - wallH + ny);
    ctx.lineTo(a.x + nx, a.y - wallH + ny);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#1d2029';
    ctx.lineWidth = 1.3;
    ctx.stroke();
    ctx.restore();
  }

  /** Renders an unmistakable open wooden doorway gap in a wall: stone stubs, oak threshold, jamb posts, and wooden lintel. */
  private paintOpenWoodenDoorway(
    ctx: CanvasRenderingContext2D,
    a: IsoPoint,
    b: IsoPoint,
    wallH: number
  ): void {
    const lerpPt = (t: number): IsoPoint => ({
      x: a.x + (b.x - a.x) * t,
      y: a.y + (b.y - a.y) * t
    });

    const pLeftStubEnd = lerpPt(0.20);
    const pRightStubStart = lerpPt(0.80);

    // 1. Short stone wall stubs on each side connecting cleanly into neighboring walls
    this.paintStoneEdgeWall(ctx, a, pLeftStubEnd, wallH);
    this.paintStoneEdgeWall(ctx, pRightStubStart, b, wallH);

    // 2. Warm oak wooden threshold plank flush on the floor across the open gap
    ctx.save();
    ctx.strokeStyle = '#24140a';
    ctx.lineWidth = 7;
    ctx.lineCap = 'butt';
    ctx.beginPath();
    ctx.moveTo(pLeftStubEnd.x, pLeftStubEnd.y);
    ctx.lineTo(pRightStubStart.x, pRightStubStart.y);
    ctx.stroke();

    ctx.strokeStyle = '#9c6a38';
    ctx.lineWidth = 4.2;
    ctx.beginPath();
    ctx.moveTo(pLeftStubEnd.x, pLeftStubEnd.y);
    ctx.lineTo(pRightStubStart.x, pRightStubStart.y);
    ctx.stroke();

    // 3. Two carved timber door jamb posts framing the open gap
    const postH = wallH + 4;
    for (const post of [pLeftStubEnd, pRightStubStart]) {
      ctx.fillStyle = '#8b5a2b';
      ctx.strokeStyle = '#24140a';
      ctx.lineWidth = 1.5;
      ctx.fillRect(post.x - 3, post.y - postH, 6, postH);
      ctx.strokeRect(post.x - 3, post.y - postH, 6, postH);
      ctx.fillStyle = '#cf9658';
      ctx.fillRect(post.x - 1.5, post.y - postH + 1, 2, postH - 2);
    }

    // 4. Slim carved wooden lintel beam bridging the top of the open doorway
    const l1 = { x: pLeftStubEnd.x, y: pLeftStubEnd.y - postH };
    const l2 = { x: pRightStubStart.x, y: pRightStubStart.y - postH };
    ctx.strokeStyle = '#24140a';
    ctx.lineWidth = 7.2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(l1.x, l1.y);
    ctx.lineTo(l2.x, l2.y);
    ctx.stroke();

    ctx.strokeStyle = '#b97f42';
    ctx.lineWidth = 4.2;
    ctx.beginPath();
    ctx.moveTo(l1.x, l1.y);
    ctx.lineTo(l2.x, l2.y);
    ctx.stroke();

    ctx.strokeStyle = '#f0c482';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(l1.x, l1.y - 1.3);
    ctx.lineTo(l2.x, l2.y - 1.3);
    ctx.stroke();
    ctx.restore();
  }

  private tileCanvasCorners(
    x: number,
    y: number,
    h: number,
    inset = 0
  ): [IsoPoint, IsoPoint, IsoPoint, IsoPoint] {
    const w = this.state?.width ?? 12;
    const ht = this.state?.height ?? 12;
    const raw = getTileTopCorners(x, y, h, w, ht, this.getAngleRad(), inset);
    return [
      { x: this.boardOriginX + raw[0].x, y: this.boardOriginY + raw[0].y },
      { x: this.boardOriginX + raw[1].x, y: this.boardOriginY + raw[1].y },
      { x: this.boardOriginX + raw[2].x, y: this.boardOriginY + raw[2].y },
      { x: this.boardOriginX + raw[3].x, y: this.boardOriginY + raw[3].y }
    ];
  }

  private tracePoly(ctx: CanvasRenderingContext2D, pts: [IsoPoint, IsoPoint, IsoPoint, IsoPoint]): void {
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    ctx.lineTo(pts[1].x, pts[1].y);
    ctx.lineTo(pts[2].x, pts[2].y);
    ctx.lineTo(pts[3].x, pts[3].y);
    ctx.closePath();
  }

  /**
   * Warps a sculpted 2:1 isometric tile PNG (192x120, whose top diamond lies at (96,0)-(192,48)-(96,96)-(0,48))
   * cleanly onto the exact rotated parallelogram corners [p0, p1, p2, p3] at ANY continuous angle 0..360.
   */
  private drawWarpedTileTexture(
    ctx: CanvasRenderingContext2D,
    img: HTMLImageElement,
    corners: [IsoPoint, IsoPoint, IsoPoint, IsoPoint]
  ): void {
    const W = img.width;
    const topH = W / 2;
    const [p0, p1, , p3] = corners;
    const e1x = p1.x - p0.x;
    const e1y = p1.y - p0.y;
    const e2x = p3.x - p0.x;
    const e2y = p3.y - p0.y;

    const a = (e1x - e2x) / W;
    const b = (e1y - e2y) / W;
    const c = (e1x + e2x) / topH;
    const d = (e1y + e2y) / topH;
    const e = p0.x - a * (W / 2);
    const f = p0.y - b * (W / 2);

    ctx.save();
    this.tracePoly(ctx, corners);
    ctx.clip();
    ctx.transform(a, b, c, d, e, f);
    ctx.drawImage(img, 0, 0);
    ctx.restore();
  }

  /**
   * Draws a single wooden table leg post with an iron top collar, iron foot cap, and soft blurred
   * contact shadow (opacity <= 35%, centered directly under the foot). Scales proportionally for 6x6 & 12x12 boards!
   */
  private paintSingleTableLeg(
    ctx: CanvasRenderingContext2D,
    leg: TableLegGeometry,
    cx: number,
    cy: number,
    scaleRatio = 1
  ): void {
    const legX = cx + leg.x;
    const footY = cy + leg.footY;
    const startY = leg.isFront ? cy + leg.rimBottomY - 1 : cy + leg.undersideY;
    const shaftH = footY - startY;
    if (shaftH <= 4) return;

    const halfW = Math.max(16, Math.round(42 * scaleRatio));
    const isRear = !leg.isFront;

    ctx.save();

    // 1. Soft blurred contact shadow centered directly under the foot (strictly <= 35% opacity, no hard edge!)
    const shadowRx = halfW * 1.38;
    const shadowRy = 24;
    const footShadow = ctx.createRadialGradient(legX, footY + 4, 4, legX, footY + 4, shadowRx);
    footShadow.addColorStop(0, 'rgba(4, 2, 2, 0.34)');
    footShadow.addColorStop(0.5, 'rgba(4, 2, 2, 0.20)');
    footShadow.addColorStop(0.82, 'rgba(4, 2, 2, 0.06)');
    footShadow.addColorStop(1, 'rgba(4, 2, 2, 0)');
    ctx.fillStyle = footShadow;
    ctx.beginPath();
    ctx.ellipse(legX, footY + 4, shadowRx, shadowRy, 0, 0, Math.PI * 2);
    ctx.fill();

    // 2. Carved solid oak wood post
    const postGrad = ctx.createLinearGradient(legX - halfW, startY, legX + halfW, startY);
    postGrad.addColorStop(0, isRear ? '#22140a' : '#351f10');
    postGrad.addColorStop(0.36, isRear ? '#4a2d18' : '#764b29');
    postGrad.addColorStop(0.7, isRear ? '#372010' : '#57351b');
    postGrad.addColorStop(1, '#1c0f06');
    ctx.fillStyle = postGrad;
    ctx.beginPath();
    ctx.roundRect(legX - halfW, startY, halfW * 2, shaftH, [3, 3, 5, 5]);
    ctx.fill();
    ctx.strokeStyle = '#150b05';
    ctx.lineWidth = 2.6;
    ctx.stroke();

    // Subtle vertical oak grain grooves along the wood post
    ctx.strokeStyle = 'rgba(18, 9, 4, 0.42)';
    ctx.lineWidth = 1.6;
    for (const f of [-0.45, -0.05, 0.36]) {
      ctx.beginPath();
      ctx.moveTo(legX + halfW * f, startY + 26);
      ctx.lineTo(legX + halfW * f, footY - 28);
      ctx.stroke();
    }

    // 3. Forged iron top collar right where the leg meets the underside of the table
    const collarH = Math.min(34, shaftH * 0.28);
    const collarGrad = ctx.createLinearGradient(legX - halfW - 4, startY, legX + halfW + 4, startY);
    collarGrad.addColorStop(0, '#181a1f');
    collarGrad.addColorStop(0.4, '#343842');
    collarGrad.addColorStop(1, '#14161b');
    ctx.fillStyle = collarGrad;
    ctx.beginPath();
    ctx.roundRect(legX - halfW - 4, startY, (halfW + 4) * 2, collarH, 3);
    ctx.fill();
    ctx.strokeStyle = '#0e1014';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Domed iron rivet on the top collar
    ctx.fillStyle = '#5e6470';
    ctx.beginPath();
    ctx.arc(legX, startY + collarH * 0.52, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#a4acbe';
    ctx.beginPath();
    ctx.arc(legX - 1.6, startY + collarH * 0.52 - 1.6, 2, 0, Math.PI * 2);
    ctx.fill();

    // 4. Forged iron foot cap at the bottom of the leg resting squarely on the floor
    const capH = Math.min(32, shaftH * 0.26);
    const capY = footY - capH;
    const capGrad = ctx.createLinearGradient(legX - halfW - 4, capY, legX + halfW + 4, capY);
    capGrad.addColorStop(0, '#17191e');
    capGrad.addColorStop(0.38, '#383c47');
    capGrad.addColorStop(0.75, '#252830');
    capGrad.addColorStop(1, '#121419');
    ctx.fillStyle = capGrad;
    ctx.beginPath();
    ctx.roundRect(legX - halfW - 4, capY, (halfW + 4) * 2, capH, [2, 2, 6, 6]);
    ctx.fill();
    ctx.strokeStyle = '#0d0f13';
    ctx.lineWidth = 2.2;
    ctx.stroke();

    // Foot cap rivets
    for (const rxOff of [-halfW * 0.45, halfW * 0.45]) {
      ctx.fillStyle = '#626876';
      ctx.beginPath();
      ctx.arc(legX + rxOff, capY + capH * 0.48, 4.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#a8b0c2';
      ctx.beginPath();
      ctx.arc(legX + rxOff - 1.2, capY + capH * 0.48 - 1.2, 1.4, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }

  /**
   * TABLE RIM (required): Builds the table top and its cylindrical side rim from ONE single ellipse shape
   * so top and rim meet with zero gap and zero overlap, continuous oak plank wood grain runs unbroken across
   * both top and rim, and all 12 forged iron straps & domed rivets rotate strictly from the same geometry.
   */
  private paintRoundWoodenTable(
    ctx: CanvasRenderingContext2D,
    rx: number,
    ry: number,
    rimH: number,
    _legDropPx: number,
    angleRad: number
  ): void {
    const cx = this.boardOriginX;
    const cy = this.boardOriginY;
    const tm = computeRoundTableMetrics(this.state?.width ?? 12, this.state?.height ?? 12, 1.5);
    const sr = tm.scaleRatio;
    // Broad soft floor shadow sits on the carpet directly beneath all four feet (opacity <= 34%)
    const floorCenterY = cy + rimH + ry * 0.56 + Math.round(435 * sr);

    ctx.save();

    // 1. Broad soft ambient floor shadow + BACK legs (Room View & transition ONLY — never in Table View!)
    const showRoomAndLegs = this.roomVisibility > 0.01;
    const allLegs = showRoomAndLegs ? computeTableLegGeometry(rx, ry, rimH, angleRad, 0.8, tm.legHeightPx) : [];
    const backLegs = allLegs.filter((l) => !l.isFront).sort((a, b) => a.footY - b.footY);
    const frontLegs = allLegs.filter((l) => l.isFront).sort((a, b) => a.footY - b.footY);

    if (showRoomAndLegs) {
      ctx.save();
      ctx.globalAlpha = this.roomVisibility;
      const floorShadow = ctx.createRadialGradient(cx, floorCenterY, rx * 0.12, cx, floorCenterY, rx * 0.92);
      floorShadow.addColorStop(0, 'rgba(3, 2, 2, 0.34)');
      floorShadow.addColorStop(0.55, 'rgba(3, 2, 2, 0.22)');
      floorShadow.addColorStop(0.84, 'rgba(3, 2, 2, 0.08)');
      floorShadow.addColorStop(1, 'rgba(3, 2, 2, 0)');
      ctx.fillStyle = floorShadow;
      ctx.beginPath();
      ctx.ellipse(cx, floorCenterY, rx * 0.90, ry * 0.46, 0, 0, Math.PI * 2);
      ctx.fill();

      for (const leg of backLegs) {
        this.paintSingleTableLeg(ctx, leg, cx, cy, sr);
      }
      ctx.restore();
    }

    // 2. SINGLE UNIFIED SHAPE (top ellipse + side band of the exact same ellipse shifted down by rimH)
    // Continuous carved oak planks & wood grain run across BOTH the top AND the rim without restarting!
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, Math.PI, Math.PI * 2); // back/top half of top ellipse
    ctx.lineTo(cx + rx, cy + rimH);
    ctx.ellipse(cx, cy + rimH, rx, ry, 0, 0, Math.PI); // front/bottom half of rim base ellipse
    ctx.lineTo(cx - rx, cy);
    ctx.closePath();
    ctx.clip();

    // Paint continuous rotating oak planks & fine flowing grain in the table's exact ground plane
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(1, ry / rx);
    ctx.rotate(angleRad);

    const span = rx * 1.38;
    const plankCount = 9;
    const plankH = (span * 2) / plankCount;
    const plankColors = [
      '#5b381e',
      '#694224',
      '#4f3018',
      '#633e22',
      '#56351c',
      '#6c4526',
      '#513219',
      '#603c20',
      '#54341b'
    ];

    for (let p = 0; p < plankCount; p++) {
      const py = -span + p * plankH;
      const pGrad = ctx.createLinearGradient(-span, py, span, py + plankH);
      pGrad.addColorStop(0, '#3a2211');
      pGrad.addColorStop(0.24, plankColors[p % plankColors.length]);
      pGrad.addColorStop(0.55, plankColors[(p + 1) % plankColors.length]);
      pGrad.addColorStop(0.84, plankColors[p % plankColors.length]);
      pGrad.addColorStop(1, '#341e0e');
      ctx.fillStyle = pGrad;
      ctx.fillRect(-span, py, span * 2, plankH + 1);

      // Flowing continuous wood grain fibers running unbroken across top & rim
      for (let g = 0; g < 9; g++) {
        const gy = py + ((g + 0.5) / 9) * plankH;
        const darkLine = g % 3 !== 1;
        ctx.strokeStyle = darkLine ? 'rgba(22, 11, 5, 0.28)' : 'rgba(210, 156, 98, 0.13)';
        ctx.lineWidth = darkLine ? 2.2 : 1.5;
        ctx.beginPath();
        for (let gx = -span; gx <= span; gx += 64) {
          const wave =
            Math.sin(gx * 0.0042 + p * 1.7 + g * 0.65) * 9.5 +
            Math.cos(gx * 0.011 + p * 0.9 - g * 1.1) * 3.4;
          if (gx === -span) ctx.moveTo(gx, gy + wave);
          else ctx.lineTo(gx, gy + wave);
        }
        ctx.stroke();
      }

      // Subtle natural oak knot on alternating planks
      if (p % 2 === 1) {
        const kx = ((p * 277) % 900) - 450;
        const ky = py + plankH * 0.52;
        ctx.strokeStyle = 'rgba(20, 10, 4, 0.34)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.ellipse(kx, ky, 34, 11, 0.06, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.ellipse(kx, ky, 18, 6, 0.06, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Recessed dark plank seam + warm top bevel highlight
      if (p > 0) {
        ctx.strokeStyle = 'rgba(18, 9, 4, 0.68)';
        ctx.lineWidth = 4.2;
        ctx.beginPath();
        ctx.moveTo(-span, py);
        ctx.lineTo(span, py);
        ctx.stroke();
        ctx.strokeStyle = 'rgba(222, 174, 118, 0.14)';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(-span, py + 3);
        ctx.lineTo(span, py + 3);
        ctx.stroke();
      }
    }
    ctx.restore(); // end rotated plank transform
    ctx.restore(); // end combined silhouette clip

    // 3. TOP ELLIPSE LIGHTING + CLOSED-LOOP CARVED BEVEL RING (exact same ellipse!)
    const innerRatio = 0.91;
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    ctx.clip();

    // Soft overhead warm ambient illumination across the top surface
    const topLight = ctx.createRadialGradient(cx, cy - ry * 0.16, rx * 0.14, cx, cy, rx * 1.02);
    topLight.addColorStop(0, 'rgba(255, 224, 178, 0.11)');
    topLight.addColorStop(0.62, 'rgba(0, 0, 0, 0)');
    topLight.addColorStop(0.89, 'rgba(14, 7, 3, 0.18)');
    topLight.addColorStop(1, 'rgba(10, 5, 2, 0.38)');
    ctx.fillStyle = topLight;
    ctx.fillRect(cx - rx, cy - ry, rx * 2, ry * 2);

    // Closed carved inner rim groove (0..2π complete loop)
    ctx.strokeStyle = 'rgba(16, 8, 4, 0.72)';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx * innerRatio, ry * innerRatio, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(228, 180, 122, 0.22)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx * innerRatio + 3, ry * innerRatio + 2, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    // 4. SIDE RIM BAND SHADING (exact crescent between top ellipse front arc & bottom ellipse front arc — ZERO gap/overlap!)
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI);
    ctx.lineTo(cx - rx, cy + rimH);
    ctx.ellipse(cx, cy + rimH, rx, ry, 0, Math.PI, 0, true);
    ctx.closePath();
    ctx.clip();

    // Cylindrical side-wall shading over the continuous wood grain
    const sideShade = ctx.createLinearGradient(cx - rx, cy, cx + rx, cy);
    sideShade.addColorStop(0, 'rgba(12, 6, 3, 0.62)');
    sideShade.addColorStop(0.24, 'rgba(18, 10, 5, 0.28)');
    sideShade.addColorStop(0.50, 'rgba(22, 12, 6, 0.16)');
    sideShade.addColorStop(0.76, 'rgba(14, 7, 3, 0.36)');
    sideShade.addColorStop(1, 'rgba(8, 4, 2, 0.66)');
    ctx.fillStyle = sideShade;
    ctx.fillRect(cx - rx, cy, rx * 2, ry + rimH + 4);

    // Lower forged dark-iron rim band hugging the exact bottom curve of the side band
    ctx.strokeStyle = '#23262d';
    ctx.lineWidth = 12;
    ctx.beginPath();
    ctx.ellipse(cx, cy + rimH - 9, rx - 1, ry - 1, 0, 0, Math.PI);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(142, 149, 164, 0.32)';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.ellipse(cx, cy + rimH - 15, rx - 1.5, ry - 1.5, 0, 0, Math.PI);
    ctx.stroke();
    ctx.restore();

    // 5. TWELVE UNIFIED FORGED IRON STRAPS & DOMED RIVETS (computed strictly from the SAME ellipse geometry!)
    const strapCount = 12;
    for (let i = 0; i < strapCount; i++) {
      const a = angleRad + (i * Math.PI * 2) / strapCount;
      const cosA = Math.cos(a);
      const sinA = Math.sin(a);
      const ox = cx + cosA * rx;
      const oy = cy + sinA * ry;
      const ix = cx + cosA * rx * innerRatio;
      const iy = cy + sinA * ry * innerRatio;

      // Tangent direction on the ellipse for crisp strap width
      const txRaw = -sinA * rx;
      const tyRaw = cosA * ry;
      const tLen = Math.max(1, Math.hypot(txRaw, tyRaw));
      const tx = (txRaw / tLen) * 14;
      const ty = (tyRaw / tLen) * 14;

      // Top-rim iron bracket connecting exact inner bevel ring to exact outer ellipse edge
      ctx.fillStyle = '#24272e';
      ctx.strokeStyle = '#101216';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(ix - tx, iy - ty);
      ctx.lineTo(ox - tx, oy - ty);
      ctx.lineTo(ox + tx, oy + ty);
      ctx.lineTo(ix + tx, iy + ty);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Domed iron rivet centered on the top-rim bracket
      const rvx = (ix + ox) * 0.5;
      const rvy = (iy + oy) * 0.5;
      ctx.fillStyle = '#5a606c';
      ctx.beginPath();
      ctx.arc(rvx, rvy, 5.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#a2aab8';
      ctx.beginPath();
      ctx.arc(rvx - 1.4, rvy - 1.4, 1.8, 0, Math.PI * 2);
      ctx.fill();

      // Front half (sinA >= 0): continue the EXACT SAME strap seamlessly down the cylindrical side rim!
      if (sinA >= 0) {
        const sideHalfW = Math.max(8, 12 + sinA * 5);
        ctx.fillStyle = '#20232a';
        ctx.strokeStyle = '#0f1115';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(ox - sideHalfW, oy);
        ctx.lineTo(ox + sideHalfW, oy);
        ctx.lineTo(ox + sideHalfW, oy + rimH);
        ctx.lineTo(ox - sideHalfW, oy + rimH);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // Matching side-band domed rivet
        ctx.fillStyle = '#5d6370';
        ctx.beginPath();
        ctx.arc(ox, oy + rimH * 0.5, 4.8, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#a6aebc';
        ctx.beginPath();
        ctx.arc(ox - 1.3, oy + rimH * 0.5 - 1.3, 1.7, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 6. CLOSED-LOOP RIM EDGES (zero gaps, zero cut-offs at every angle 0..360!)
    ctx.strokeStyle = 'rgba(226, 180, 124, 0.34)';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(12, 7, 4, 0.86)';
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx + 1, ry + 1, 0, Math.PI, Math.PI * 2);
    ctx.lineTo(cx + rx + 1, cy + rimH);
    ctx.ellipse(cx, cy + rimH, rx + 1, ry + 1, 0, 0, Math.PI);
    ctx.lineTo(cx - rx - 1, cy);
    ctx.closePath();
    ctx.stroke();

    // 7. Draw FRONT legs strictly AFTER the tabletop & rim (Room View & transition ONLY — never in Table View!)
    if (showRoomAndLegs) {
      ctx.save();
      ctx.globalAlpha = this.roomVisibility;
      for (const leg of frontLegs) {
        this.paintSingleTableLeg(ctx, leg, cx, cy, sr);
      }
      ctx.restore();
    }

    ctx.restore();
  }

  /** Phase 3 (Ch. 3 Magma Tyrant): Glowing 1-round temporary molten lava trail overlay. */
  private paintTempBossLava(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    corners: [IsoPoint, IsoPoint, IsoPoint, IsoPoint]
  ): void {
    ctx.save();
    this.tracePoly(ctx, corners);
    ctx.clip();
    const grad = ctx.createRadialGradient(cx, cy, 4, cx, cy, 44);
    grad.addColorStop(0, 'rgba(255, 196, 68, 0.85)');
    grad.addColorStop(0.45, 'rgba(242, 82, 28, 0.72)');
    grad.addColorStop(1, 'rgba(140, 26, 12, 0.42)');
    ctx.fillStyle = grad;
    ctx.fillRect(cx - 56, cy - 36, 112, 72);
    ctx.strokeStyle = '#ffbe55';
    ctx.lineWidth = 2;
    this.tracePoly(ctx, corners);
    ctx.stroke();
    ctx.restore();
  }

  /** Phase 3 (Section 3, Step 2): Persistent cracked seal mark left on the tile where the boss fell. */
  private paintCrackedSealMark(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    corners: [IsoPoint, IsoPoint, IsoPoint, IsoPoint]
  ): void {
    ctx.save();
    this.tracePoly(ctx, corners);
    ctx.clip();
    ctx.fillStyle = 'rgba(18, 12, 10, 0.46)';
    ctx.beginPath();
    ctx.ellipse(cx, cy, 30, 17, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#e5b858';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.ellipse(cx, cy, 24, 13.5, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = '#18100d';
    ctx.lineWidth = 2.6;
    for (const [dx, dy] of [[-26, -12], [24, -10], [-18, 14], [22, 12], [0, -16]]) {
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + dx * 0.55, cy + dy * 0.45);
      ctx.lineTo(cx + dx, cy + dy);
      ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(246, 206, 118, 0.8)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(cx - 14, cy - 6);
    ctx.lineTo(cx + 14, cy + 6);
    ctx.moveTo(cx + 14, cy - 6);
    ctx.lineTo(cx - 14, cy + 6);
    ctx.stroke();
    ctx.restore();
  }

  /** Phase 3 (Section 3, Step 2): Boss fades & collapses in place over ~900ms, revealing the cracked seal mark. */
  public playBossCollapseAnimation(onComplete?: () => void): void {
    const spr = this.entitySprites.get('boss_titan');
    if (!spr || this.reducedMotion || !this.tweens) {
      if (spr) spr.setVisible(false);
      this.redrawAll();
      onComplete?.();
      return;
    }
    const baseY = spr.y;
    const baseScaleX = spr.scaleX;
    const baseScaleY = spr.scaleY;
    this.tweens.add({
      targets: spr,
      alpha: 0,
      scaleY: baseScaleY * 0.25,
      scaleX: baseScaleX * 1.15,
      y: baseY + 14,
      duration: 900,
      ease: 'Cubic.easeIn',
      onComplete: () => {
        spr.setVisible(false);
        spr.setAlpha(1);
        spr.setScale(baseScaleX, baseScaleY);
        this.redrawAll();
        onComplete?.();
      }
    });
  }

  /** Phase 3 (Section 3, Step 6): Party walks back to camp over 3.2s (0.8s under Reduced Motion). */
  public playPartyReturnToCamp(onComplete?: () => void): void {
    if (!this.state || !this.tweens) {
      onComplete?.();
      return;
    }
    const camp = this.state.campPosition;
    const campTile = this.state.tiles[coordKey(camp)];
    const campIso = this.project(camp.x, camp.y, campTile?.height ?? 0);
    const totalMs = this.reducedMotion ? 800 : 3200;
    let remaining = 0;

    for (const exp of this.state.explorers) {
      const spr = this.entitySprites.get(`exp_${exp.id}`);
      if (!spr) continue;
      remaining += 1;
      this.tweens.add({
        targets: spr,
        x: campIso.x,
        y: campIso.y + 5,
        duration: totalMs,
        ease: 'Sine.easeInOut',
        onComplete: () => {
          remaining -= 1;
          if (remaining <= 0) onComplete?.();
        }
      });
    }
    if (remaining === 0) {
      this.time.delayedCall(totalMs, () => onComplete?.());
    }
  }

  /** Renders the square carved dark-slate board slab sitting centered flat on the round wooden table. */
  private paintSquareBoardFrame(
    ctx: CanvasRenderingContext2D,
    worldCorners: [IsoPoint, IsoPoint, IsoPoint, IsoPoint]
  ): void {
    const pts: [IsoPoint, IsoPoint, IsoPoint, IsoPoint] = [
      { x: this.boardOriginX + worldCorners[0].x, y: this.boardOriginY + worldCorners[0].y },
      { x: this.boardOriginX + worldCorners[1].x, y: this.boardOriginY + worldCorners[1].y },
      { x: this.boardOriginX + worldCorners[2].x, y: this.boardOriginY + worldCorners[2].y },
      { x: this.boardOriginX + worldCorners[3].x, y: this.boardOriginY + worldCorners[3].y }
    ];
    const boardThick = 16;

    ctx.save();

    // Contact shadow on the wooden tabletop directly underneath the square board
    ctx.fillStyle = 'rgba(6, 3, 2, 0.62)';
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y + boardThick + 6);
    ctx.lineTo(pts[1].x, pts[1].y + boardThick + 6);
    ctx.lineTo(pts[2].x, pts[2].y + boardThick + 6);
    ctx.lineTo(pts[3].x, pts[3].y + boardThick + 6);
    ctx.closePath();
    ctx.fill();

    // Camera-facing beveled stone board edges (rotates cleanly at every angle 0..360!)
    const faces = getVisibleTileSideFaces(pts);
    for (const f of faces) {
      ctx.fillStyle = f.outwardX < 0 ? '#2f3440' : '#1e222b';
      ctx.beginPath();
      ctx.moveTo(f.a.x, f.a.y);
      ctx.lineTo(f.b.x, f.b.y);
      ctx.lineTo(f.b.x, f.b.y + boardThick);
      ctx.lineTo(f.a.x, f.a.y + boardThick);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = 'rgba(10, 12, 16, 0.72)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }

    // Recessed dark slate board base top face
    this.tracePoly(ctx, pts);
    const matGrad = ctx.createLinearGradient(pts[0].x, pts[0].y, pts[2].x, pts[2].y);
    matGrad.addColorStop(0, '#1c2029');
    matGrad.addColorStop(0.55, '#161a22');
    matGrad.addColorStop(1, '#12151c');
    ctx.fillStyle = matGrad;
    ctx.fill();

    // Thin carved bronze-gold inset frame rule around the square board perimeter
    ctx.strokeStyle = 'rgba(202, 168, 108, 0.48)';
    ctx.lineWidth = 2.4;
    ctx.stroke();
    ctx.restore();
  }

  private traceDiamond(ctx: CanvasRenderingContext2D, cx: number, cy: number, inset = 0): void {
    const hw = HALF_TILE_W - inset;
    const hh = HALF_TILE_H - inset * 0.5;
    ctx.beginPath();
    ctx.moveTo(cx, cy - hh);
    ctx.lineTo(cx + hw, cy);
    ctx.lineTo(cx, cy + hh);
    ctx.lineTo(cx - hw, cy);
    ctx.closePath();
  }

  /** Face-down unexplored tile: solid dark stone polygon with faint texture, biome mist hints, and rotating edge skirts. */
  private paintUnexploredStoneTile(
    ctx: CanvasRenderingContext2D,
    tile: TileState,
    cx: number,
    cy: number,
    corners: [IsoPoint, IsoPoint, IsoPoint, IsoPoint]
  ): void {
    const skirt = tileSkirtPx(0);
    const maxW = (this.state?.width ?? 12) - 1;
    const maxH = (this.state?.height ?? 12) - 1;

    // Camera-facing dark slab skirt along outer edges of the board at any angle 0..360
    const faces = getVisibleTileSideFaces(corners);
    for (const f of faces) {
      const isOuter =
        (f.edgeIndex === 0 && tile.y === 0) ||
        (f.edgeIndex === 1 && tile.x === maxW) ||
        (f.edgeIndex === 2 && tile.y === maxH) ||
        (f.edgeIndex === 3 && tile.x === 0);
      if (!isOuter) continue;
      ctx.fillStyle = f.outwardX < 0 ? '#181c26' : '#11151d';
      ctx.beginPath();
      ctx.moveTo(f.a.x, f.a.y);
      ctx.lineTo(f.b.x, f.b.y);
      ctx.lineTo(f.b.x, f.b.y + skirt);
      ctx.lineTo(f.a.x, f.a.y + skirt);
      ctx.closePath();
      ctx.fill();
    }

    // Solid cohesive dark stone top polygon (slightly expanded by -0.012 grid units to eliminate sub-pixel seams at arbitrary angles)
    const expCorners = this.tileCanvasCorners(tile.x, tile.y, 0, -0.012);
    const delta = Math.round((tileHash(tile.x, tile.y, 1) - 0.5) * 4);
    const r = 30 + delta;
    const g = 35 + delta;
    const b = 45 + delta;
    ctx.fillStyle = `rgb(${r},${g},${b})`;
    this.tracePoly(ctx, expCorners);
    ctx.fill();

    // Faint matte stone texture flecks
    for (let i = 0; i < 4; i++) {
      const ox = (tileHash(tile.x, tile.y, 10 + i) - 0.5) * 44;
      const oy = (tileHash(tile.x, tile.y, 20 + i) - 0.5) * 20;
      const rad = 1.1 + tileHash(tile.x, tile.y, 30 + i) * 1.5;
      ctx.fillStyle = i % 2 === 0 ? 'rgba(54, 62, 78, 0.34)' : 'rgba(14, 17, 24, 0.38)';
      ctx.beginPath();
      ctx.arc(cx + ox, cy + oy, rad, 0, Math.PI * 2);
      ctx.fill();
    }

    // Subtle atmospheric biome hints on face-down regions (zero grid lines, never reveals discovery contents)
    const hintRoll = tileHash(tile.x, tile.y, 91);
    ctx.save();
    this.tracePoly(ctx, corners);
    ctx.clip();
    if (tile.biome === 'frozen_span') {
      ctx.fillStyle = 'rgba(116, 186, 232, 0.08)';
      ctx.fill();
      if (hintRoll < 0.24) {
        ctx.fillStyle = 'rgba(154, 212, 248, 0.44)';
        ctx.beginPath();
        ctx.moveTo(cx - 5, cy + 4);
        ctx.lineTo(cx, cy - 11);
        ctx.lineTo(cx + 5, cy + 4);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = 'rgba(204, 236, 255, 0.35)';
        ctx.beginPath();
        ctx.moveTo(cx + 6, cy + 5);
        ctx.lineTo(cx + 9, cy - 4);
        ctx.lineTo(cx + 12, cy + 5);
        ctx.closePath();
        ctx.fill();
      }
    } else if (tile.biome === 'sunken_ruins') {
      ctx.fillStyle = 'rgba(160, 178, 194, 0.05)';
      ctx.fill();
      if (hintRoll < 0.26) {
        ctx.strokeStyle = 'rgba(126, 216, 224, 0.42)';
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.arc(cx, cy, 7, 0, Math.PI * 1.5);
        ctx.stroke();
        ctx.fillStyle = 'rgba(222, 192, 122, 0.48)';
        ctx.beginPath();
        ctx.arc(cx, cy, 1.8, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (tile.biome === 'lava_depths') {
      ctx.fillStyle = 'rgba(232, 92, 38, 0.07)';
      ctx.fill();
      if (hintRoll < 0.26) {
        ctx.strokeStyle = 'rgba(255, 114, 52, 0.48)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(cx - 8, cy + 2);
        ctx.lineTo(cx - 1, cy - 1);
        ctx.lineTo(cx + 7, cy + 3);
        ctx.stroke();
        ctx.fillStyle = 'rgba(180, 162, 152, 0.22)';
        ctx.beginPath();
        ctx.ellipse(cx + 1, cy - 8, 5, 3, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (tile.biome === 'overgrown_terraces') {
      ctx.fillStyle = 'rgba(116, 176, 94, 0.08)';
      ctx.fill();
      if (hintRoll < 0.25) {
        ctx.fillStyle = 'rgba(92, 148, 76, 0.46)';
        ctx.beginPath();
        ctx.arc(cx - 4, cy - 2, 5.5, 0, Math.PI * 2);
        ctx.arc(cx + 4, cy - 1, 4.8, 0, Math.PI * 2);
        ctx.arc(cx, cy - 6, 5.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = 'rgba(196, 226, 134, 0.45)';
        ctx.beginPath();
        ctx.arc(cx + 7, cy - 7, 1.4, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  /** Renders a revealed raised tile block at ANY continuous 360-deg angle with camera-facing side skirts & affine-warped sculpted PNGs. */
  private paintRevealedTileBlock(
    ctx: CanvasRenderingContext2D,
    tile: TileState,
    cx: number,
    cy: number,
    skirt: number,
    content: ContentBundle,
    corners: [IsoPoint, IsoPoint, IsoPoint, IsoPoint]
  ): void {
    const bDef = tile.biome !== 'camp' ? content.biomes.get(tile.biome) : undefined;
    const baseHex = tile.isCamp ? '#6c5a44' : bDef?.baseColor ?? '#6d757e';
    const sideHex = tile.isCamp ? '#3d3124' : bDef?.sideColor ?? '#3a404a';

    // 1. Camera-facing raised cliff/side faces computed dynamically for the current 360-deg angle!
    const faces = getVisibleTileSideFaces(corners);
    for (const f of faces) {
      const shadeFactor = f.outwardX < 0 ? 1.06 : 0.72;
      ctx.fillStyle = shadeHex(sideHex, shadeFactor);
      ctx.beginPath();
      ctx.moveTo(f.a.x, f.a.y);
      ctx.lineTo(f.b.x, f.b.y);
      ctx.lineTo(f.b.x, f.b.y + skirt);
      ctx.lineTo(f.a.x, f.a.y + skirt);
      ctx.closePath();
      ctx.fill();

      // Biome-specific cliff side strata along each visible face
      if (tile.biome === 'overgrown_terraces') {
        ctx.fillStyle = f.outwardX < 0 ? '#4e7b3f' : '#3b6130';
        ctx.beginPath();
        ctx.moveTo(f.a.x, f.a.y);
        ctx.lineTo(f.b.x, f.b.y);
        ctx.lineTo(f.b.x, f.b.y + 5);
        ctx.lineTo(f.a.x, f.a.y + 5);
        ctx.closePath();
        ctx.fill();
      } else if (tile.biome === 'lava_depths') {
        const mx = (f.a.x + f.b.x) / 2;
        const my = (f.a.y + f.b.y) / 2;
        ctx.strokeStyle = '#ff4b1f';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(mx, my + 2);
        ctx.lineTo(mx - 2, my + skirt * 0.78);
        ctx.stroke();
      } else if (tile.biome === 'frozen_span') {
        ctx.strokeStyle = 'rgba(182, 232, 255, 0.35)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(f.a.x, f.a.y + 2);
        ctx.lineTo(f.b.x, f.b.y + 2);
        ctx.stroke();
      } else if (tile.biome === 'sunken_ruins') {
        ctx.strokeStyle = 'rgba(20, 22, 26, 0.48)';
        ctx.lineWidth = 1;
        for (let d = 10; d < skirt; d += 12) {
          ctx.beginPath();
          ctx.moveTo(f.a.x, f.a.y + d);
          ctx.lineTo(f.b.x, f.b.y + d);
          ctx.stroke();
        }
      }

      // Crisp corner vertical crease
      ctx.strokeStyle = 'rgba(8, 10, 14, 0.38)';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(f.a.x, f.a.y);
      ctx.lineTo(f.a.x, f.a.y + skirt);
      ctx.stroke();
    }

    // 2. Top Surface — affine-warp the high-detail sculpted 3D tile PNG cleanly onto the rotated tile polygon!
    const tileTexKey = this.pickTileTextureKey(tile);
    const tileImg = this.getTextureImage(tileTexKey);
    const expCorners = this.tileCanvasCorners(tile.x, tile.y, tile.height, -0.01);
    if (tileImg) {
      this.drawWarpedTileTexture(ctx, tileImg, expCorners);
      if (tile.height > 0) {
        ctx.save();
        this.tracePoly(ctx, corners);
        ctx.fillStyle = tile.height === 2 ? 'rgba(255, 248, 228, 0.11)' : 'rgba(255, 248, 228, 0.045)';
        ctx.fill();
        ctx.restore();
      }
    } else {
      ctx.save();
      this.tracePoly(ctx, expCorners);
      ctx.clip();
      const elevBoost = 1 + tile.height * 0.08;
      const topGrad = ctx.createLinearGradient(cx - HALF_TILE_W, cy - HALF_TILE_H, cx + HALF_TILE_W, cy + HALF_TILE_H);
      topGrad.addColorStop(0, shadeHex(baseHex, 1.12 * elevBoost));
      topGrad.addColorStop(1, shadeHex(baseHex, 0.88 * elevBoost));
      ctx.fillStyle = topGrad;
      ctx.fill();
      this.paintBiomeSurfaceDetail(ctx, tile, cx, cy);
      ctx.restore();
    }

    // Low-opacity grid edge ONLY on revealed tiles
    this.tracePoly(ctx, corners);
    ctx.strokeStyle =
      tile.height === 2
        ? 'rgba(248, 232, 194, 0.36)'
        : 'rgba(235, 226, 206, 0.16)';
    ctx.lineWidth = tile.height === 2 ? 1.4 : 1;
    ctx.stroke();
  }

  private paintBiomeSurfaceDetail(ctx: CanvasRenderingContext2D, tile: TileState, cx: number, cy: number): void {
    const s = tile.surface;

    // 1. FROZEN SPAN (Reference 2: Blue frozen slab with crisp crystalline facets & frost highlights)
    if (tile.biome === 'frozen_span') {
      if (s === 'packed_snow') {
        ctx.fillStyle = 'rgba(226, 242, 255, 0.42)';
        ctx.beginPath();
        ctx.moveTo(cx - 38, cy);
        ctx.lineTo(cx - 4, cy - 16);
        ctx.lineTo(cx + 26, cy - 4);
        ctx.lineTo(cx - 8, cy + 12);
        ctx.closePath();
        ctx.fill();
      } else if (s === 'frost_slate') {
        ctx.fillStyle = 'rgba(34, 66, 102, 0.32)';
        ctx.fillRect(cx - HALF_TILE_W, cy - HALF_TILE_H, HALF_TILE_W * 2, HALF_TILE_H * 2);
      } else if (s === 'glacier_ridge') {
        ctx.fillStyle = 'rgba(196, 238, 255, 0.34)';
        ctx.beginPath();
        ctx.moveTo(cx, cy - HALF_TILE_H + 3);
        ctx.lineTo(cx + HALF_TILE_W - 6, cy);
        ctx.lineTo(cx, cy + HALF_TILE_H - 3);
        ctx.lineTo(cx - HALF_TILE_W + 6, cy);
        ctx.closePath();
        ctx.fill();
      }
      // Subtle translucent diagonal ice facets & hairline fractures (matching Reference 2)
      ctx.fillStyle = 'rgba(215, 242, 255, 0.22)';
      ctx.beginPath();
      ctx.moveTo(cx - 28, cy - 2);
      ctx.lineTo(cx + 6, cy - 15);
      ctx.lineTo(cx + 18, cy - 5);
      ctx.lineTo(cx - 14, cy + 7);
      ctx.closePath();
      ctx.fill();

      ctx.strokeStyle = 'rgba(235, 249, 255, 0.48)';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(cx - 22, cy + 3);
      ctx.lineTo(cx - 3, cy - 4);
      ctx.lineTo(cx + 16, cy + 5);
      ctx.moveTo(cx - 3, cy - 4);
      ctx.lineTo(cx + 8, cy - 11);
      ctx.stroke();
      return;
    }

    // 2. SUNKEN RUINS (Reference 4 & 7: Cream/grey stone blocks with moss in seams & spiral relic sites)
    if (tile.biome === 'sunken_ruins') {
      if (s === 'weathered_marble') {
        ctx.fillStyle = 'rgba(224, 224, 218, 0.28)';
        ctx.fillRect(cx - HALF_TILE_W, cy - HALF_TILE_H, HALF_TILE_W * 2, HALF_TILE_H * 2);
      }
      // Cream stone block grid lines aligned with isometric diamond axes (Reference 4!)
      ctx.strokeStyle = s === 'mossy_flagstone' ? 'rgba(84, 126, 62, 0.65)' : 'rgba(54, 58, 64, 0.48)';
      ctx.lineWidth = s === 'mossy_flagstone' ? 2.2 : 1.4;
      for (const f of [-0.33, 0.33]) {
        ctx.beginPath();
        ctx.moveTo(cx + f * HALF_TILE_W - HALF_TILE_W * 0.5, cy + f * HALF_TILE_H - HALF_TILE_H * 0.5);
        ctx.lineTo(cx + f * HALF_TILE_W + HALF_TILE_W * 0.5, cy + f * HALF_TILE_H + HALF_TILE_H * 0.5);
        ctx.moveTo(cx + f * HALF_TILE_W + HALF_TILE_W * 0.5, cy - f * HALF_TILE_H - HALF_TILE_H * 0.5);
        ctx.lineTo(cx + f * HALF_TILE_W - HALF_TILE_W * 0.5, cy - f * HALF_TILE_H + HALF_TILE_H * 0.5);
        ctx.stroke();
      }
      if (s === 'mossy_flagstone' || s === 'broken_paving') {
        // Green moss tufts tucked in block seams
        ctx.fillStyle = 'rgba(92, 136, 60, 0.62)';
        ctx.beginPath();
        ctx.ellipse(cx - 14, cy + 4, 8, 4, 0.3, 0, Math.PI * 2);
        ctx.ellipse(cx + 16, cy - 6, 7, 3.5, -0.2, 0, Math.PI * 2);
        ctx.fill();
      }
      return;
    }

    // 3. LAVA DEPTHS (Reference 3: Cracked white/pale slabs with glowing red-orange lava between them!)
    if (tile.biome === 'lava_depths') {
      const isHeavyLava = tile.feature === 'lava' || s === 'magma_seam';
      ctx.fillStyle = isHeavyLava ? '#f53b16' : '#d63714';
      ctx.fillRect(cx - HALF_TILE_W, cy - HALF_TILE_H, HALF_TILE_W * 2, HALF_TILE_H * 2);

      // Glowing molten core with warm orange-red falloff
      const glow = ctx.createRadialGradient(cx, cy, 4, cx, cy, isHeavyLava ? 44 : 36);
      glow.addColorStop(0, isHeavyLava ? '#ff9942' : '#ff6b30');
      glow.addColorStop(0.55, '#e63315');
      glow.addColorStop(1, '#7a150b');
      ctx.fillStyle = glow;
      ctx.fillRect(cx - HALF_TILE_W, cy - HALF_TILE_H, HALF_TILE_W * 2, HALF_TILE_H * 2);

      // Irregular cracked pale stone crust slabs floating over molten fissures (Reference 3)
      const slabTop = s === 'basalt_slab' ? '#9e9792' : s === 'ash_crust' ? '#c2bcb6' : '#ded8d2';
      const slabRim = '#ff8b4a';
      const slabs = isHeavyLava
        ? [
            [[-36, -1], [-18, -11], [-8, -6], [-18, 2], [-30, 3]],
            [[8, -13], [28, -5], [34, 1], [16, 4], [5, -4]],
            [[-22, 8], [-6, 4], [10, 11], [-2, 19], [-18, 14]]
          ]
        : [
            [[-40, -1], [-10, -17], [3, -10], [-4, -2], [-24, 5]],
            [[8, -15], [38, -2], [22, 7], [6, 2], [2, -6]],
            [[-28, 7], [-4, 1], [18, 9], [1, 20], [-20, 14]],
            [[16, 10], [34, 2], [24, 11]]
          ];
      for (const poly of slabs) {
        ctx.fillStyle = slabTop;
        ctx.strokeStyle = slabRim;
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.moveTo(cx + poly[0][0], cy + poly[0][1]);
        for (let i = 1; i < poly.length; i++) ctx.lineTo(cx + poly[i][0], cy + poly[i][1]);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
      return;
    }

    // 4. OVERGROWN TERRACES (Reference 1 & 4: Lush grass platform & pale stone blocks with green moss)
    if (tile.biome === 'overgrown_terraces') {
      if (s === 'mossy_blocks') {
        // Cream stone blocks with green moss seams (Reference 4!)
        ctx.fillStyle = '#cfc3a2';
        ctx.fillRect(cx - HALF_TILE_W, cy - HALF_TILE_H, HALF_TILE_W * 2, HALF_TILE_H * 2);
        ctx.strokeStyle = '#53823e';
        ctx.lineWidth = 2.4;
        for (const f of [-0.3, 0.3]) {
          ctx.beginPath();
          ctx.moveTo(cx + f * HALF_TILE_W - 26, cy + f * HALF_TILE_H - 13);
          ctx.lineTo(cx + f * HALF_TILE_W + 26, cy + f * HALF_TILE_H + 13);
          ctx.moveTo(cx + f * HALF_TILE_W + 26, cy - f * HALF_TILE_H - 13);
          ctx.lineTo(cx + f * HALF_TILE_W - 26, cy - f * HALF_TILE_H + 13);
          ctx.stroke();
        }
      } else if (s === 'packed_earth') {
        ctx.fillStyle = 'rgba(118, 88, 54, 0.55)';
        ctx.beginPath();
        ctx.ellipse(cx, cy, 34, 15, 0.1, 0, Math.PI * 2);
        ctx.fill();
      } else {
        // Crisp grass blade strokes & fern glade patches (Reference 1!)
        ctx.strokeStyle = s === 'fern_glade' ? 'rgba(136, 198, 92, 0.55)' : 'rgba(116, 174, 78, 0.48)';
        ctx.lineWidth = 1.4;
        for (let i = 0; i < 6; i++) {
          const gx = cx + (tileHash(tile.x, tile.y, 40 + i) - 0.5) * 56;
          const gy = cy + (tileHash(tile.x, tile.y, 50 + i) - 0.5) * 22;
          ctx.beginPath();
          ctx.moveTo(gx, gy);
          ctx.lineTo(gx - 2, gy - 5);
          ctx.moveTo(gx, gy);
          ctx.lineTo(gx + 2, gy - 4.5);
          ctx.stroke();
        }
      }
    }
  }

  private paintTransitionOverlay(
    ctx: CanvasRenderingContext2D,
    tile: TileState,
    cx: number,
    cy: number,
    corners: [IsoPoint, IsoPoint, IsoPoint, IsoPoint]
  ): void {
    ctx.save();
    this.tracePoly(ctx, corners);
    ctx.clip();
    if (tile.transition === 'frost_creep') {
      ctx.fillStyle = 'rgba(176, 224, 248, 0.22)';
      ctx.beginPath();
      ctx.ellipse(cx - 18, cy - 6, 26, 11, -0.25, 0, Math.PI * 2);
      ctx.fill();
    } else if (tile.transition === 'road') {
      ctx.strokeStyle = 'rgba(196, 180, 146, 0.42)';
      ctx.lineWidth = 10;
      ctx.setLineDash([7, 5]);
      ctx.beginPath();
      ctx.moveTo(cx - 26, cy - 13);
      ctx.lineTo(cx + 26, cy + 13);
      ctx.stroke();
      ctx.setLineDash([]);
    } else if (tile.transition === 'shoreline') {
      ctx.strokeStyle = 'rgba(148, 206, 214, 0.35)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.ellipse(cx, cy, 28, 12, 0, 0.1, Math.PI * 1.2);
      ctx.stroke();
    }
    ctx.restore();
  }

  private paintStoneRamp(ctx: CanvasRenderingContext2D, cx: number, cy: number): void {
    ctx.save();
    ctx.fillStyle = '#a89f8d';
    ctx.strokeStyle = '#38332c';
    ctx.lineWidth = 1.5;
    // Sloped stepped stone ramp slab
    for (let step = 0; step < 4; step++) {
      const sy = cy + 8 - step * 4;
      const sw = 28 - step * 2;
      ctx.fillStyle = step % 2 === 0 ? '#b8ae9b' : '#9c9382';
      ctx.fillRect(cx - sw / 2, sy - 3, sw, 5);
      ctx.strokeRect(cx - sw / 2, sy - 3, sw, 5);
    }
    ctx.restore();
  }

  private paintStoneBridge(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    corners: [IsoPoint, IsoPoint, IsoPoint, IsoPoint]
  ): void {
    ctx.save();
    this.tracePoly(ctx, corners);
    ctx.fillStyle = '#1b475c';
    ctx.fill();
    // Arched stone/timber bridge deck oriented cleanly with the rotated tile
    const mx0 = (corners[0].x + corners[3].x) / 2;
    const my0 = (corners[0].y + corners[3].y) / 2;
    const mx1 = (corners[1].x + corners[2].x) / 2;
    const my1 = (corners[1].y + corners[2].y) / 2;
    const dx = corners[2].x - corners[1].x;
    const dy = corners[2].y - corners[1].y;
    const f = 0.28;
    ctx.fillStyle = '#b49e7c';
    ctx.strokeStyle = '#473a28';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(mx0 - dx * f, my0 - dy * f);
    ctx.lineTo(mx1 - dx * f, my1 - dy * f);
    ctx.lineTo(mx1 + dx * f, my1 + dy * f);
    ctx.lineTo(mx0 + dx * f, my0 + dy * f);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  private paintTileFeature(ctx: CanvasRenderingContext2D, tile: TileState, cx: number, cy: number): void {
    ctx.save();
    if (tile.feature === 'relic_site') {
      // Reference 7: Carved concentric spiral circle in Sunken Ruins stone paving with ferns!
      ctx.strokeStyle = '#534e43';
      ctx.lineWidth = 1.8;
      for (const r of [16, 11, 6]) {
        ctx.beginPath();
        ctx.ellipse(cx, cy, r, r * 0.52, 0, 0, Math.PI * 1.85);
        ctx.stroke();
      }
      ctx.fillStyle = '#d4a84f';
      ctx.beginPath();
      ctx.arc(cx, cy, 2.5, 0, Math.PI * 2);
      ctx.fill();
    } else if (tile.feature === 'frost_ridge') {
      // Phase 3D (Section 4): Keep decorative crystals strictly on outer tile border edges, never in the center!
      ctx.fillStyle = '#b8e8ff';
      ctx.strokeStyle = '#2d597a';
      ctx.lineWidth = 1.3;
      for (const [ox, oy, h] of [[-32, -3, 10], [31, -2, 9]]) {
        ctx.beginPath();
        ctx.moveTo(cx + ox - 4, cy + oy);
        ctx.lineTo(cx + ox, cy + oy - h);
        ctx.lineTo(cx + ox + 4, cy + oy);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
    } else if (tile.feature === 'vent') {
      // Glowing thermal vent fissure tucked cleanly at tile border
      ctx.fillStyle = '#2a1c18';
      ctx.beginPath();
      ctx.ellipse(cx + 22, cy - 8, 9, 4.5, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ff9838';
      ctx.beginPath();
      ctx.ellipse(cx + 22, cy - 8, 5, 2.5, 0, 0, Math.PI * 2);
      ctx.fill();
    } else if (tile.feature === 'herb' && !tile.herbConsumed) {
      // Healing herb blossoms tucked cleanly along the outer tile rim, keeping center clear for units
      ctx.fillStyle = '#5ad47a';
      for (const [ox, oy] of [[-26, -3], [24, -4]]) {
        ctx.beginPath();
        ctx.arc(cx + ox, cy + oy, 3.8, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = '#e8f9a2';
      ctx.beginPath();
      ctx.arc(cx - 26, cy - 4, 1.5, 0, Math.PI * 2);
      ctx.arc(cx + 24, cy - 5, 1.5, 0, Math.PI * 2);
      ctx.fill();
    } else if (
      tile.feature === 'market' ||
      tile.feature === 'watchtower' ||
      tile.feature === 'pet_den' ||
      tile.feature === 'healing_spring' ||
      tile.feature === 'shrine' ||
      tile.feature === 'monster_nest' ||
      tile.feature === 'altar' ||
      tile.feature === 'well' ||
      tile.feature === 'pressure_plate' ||
      tile.feature === 'collapsing_bridge' ||
      tile.feature === 'spore_field' ||
      tile.feature === 'camp_outpost'
    ) {
      // High-detail sculpted 3D tabletop miniature sprite for every structure & map feature!
      const spriteKey = `struct_${tile.feature}`;
      const img = this.getTextureImage(spriteKey);
      const isDepleted = Boolean(
        (tile.feature === 'shrine' && tile.shrineUsed) ||
          (tile.feature === 'monster_nest' && this.state?.monsterNest?.destroyed) ||
          ((tile.feature === 'altar' || tile.feature === 'well' || tile.feature === 'pressure_plate') && tile.featureUsed)
      );
      if (img) {
        // Distinct tabletop scale so Watchtower towers gracefully, Market fills its bazaar plaza, and flat plates sit flush!
        const targetW =
          tile.feature === 'market'
            ? 88
            : tile.feature === 'watchtower'
              ? 46
              : tile.feature === 'pet_den'
                ? 68
                : tile.feature === 'healing_spring' || tile.feature === 'camp_outpost' || tile.feature === 'altar'
                  ? 76
                  : tile.feature === 'collapsing_bridge'
                    ? 74
                    : tile.feature === 'pressure_plate'
                      ? 58
                      : 66;
        const targetH = (targetW * img.height) / Math.max(1, img.width);
        const anchorY =
          tile.feature === 'pressure_plate' || tile.feature === 'collapsing_bridge'
            ? cy + targetH * 0.44
            : cy + 16;

        // Subtle warm/arcane ambient glow under active hero structures
        if (!isDepleted && tile.feature !== 'pressure_plate' && tile.feature !== 'collapsing_bridge') {
          const glowCol =
            tile.feature === 'market' || tile.feature === 'camp_outpost'
              ? 'rgba(248, 200, 96, 0.34)'
              : tile.feature === 'healing_spring' || tile.feature === 'well'
                ? 'rgba(92, 234, 224, 0.38)'
                : tile.feature === 'shrine'
                  ? 'rgba(186, 98, 255, 0.42)'
                  : tile.feature === 'altar' || tile.feature === 'monster_nest'
                    ? 'rgba(248, 102, 48, 0.36)'
                    : tile.feature === 'spore_field'
                      ? 'rgba(166, 240, 88, 0.36)'
                      : 'rgba(182, 214, 255, 0.28)';
          const g = ctx.createRadialGradient(cx, cy + 2, 2, cx, cy + 2, 34);
          g.addColorStop(0, glowCol);
          g.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.ellipse(cx, cy + 3, 34, 16, 0, 0, Math.PI * 2);
          ctx.fill();
        }

        ctx.save();
        if (isDepleted) ctx.globalAlpha = 0.46;
        ctx.drawImage(img, cx - targetW / 2, anchorY - targetH, targetW, targetH);
        ctx.restore();
        ctx.restore();
        return;
      }
    }
    if (tile.feature === 'market') {
      // Phase 3.1: Golden-canopy Hollow Market stall with glowing lantern
      const glow = ctx.createRadialGradient(cx, cy, 2, cx, cy, 26);
      glow.addColorStop(0, 'rgba(245, 206, 108, 0.48)');
      glow.addColorStop(1, 'rgba(245, 206, 108, 0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.ellipse(cx, cy + 2, 26, 13, 0, 0, Math.PI * 2);
      ctx.fill();

      // Timber counter & posts
      ctx.fillStyle = '#6c4927';
      ctx.strokeStyle = '#26180d';
      ctx.lineWidth = 1.4;
      ctx.fillRect(cx - 17, cy - 8, 34, 10);
      ctx.strokeRect(cx - 17, cy - 8, 34, 10);
      ctx.fillRect(cx - 16, cy - 26, 3, 18);
      ctx.fillRect(cx + 13, cy - 26, 3, 18);

      // Striped crimson & gold awning roof
      ctx.fillStyle = '#b4442b';
      ctx.beginPath();
      ctx.moveTo(cx - 21, cy - 22);
      ctx.lineTo(cx, cy - 33);
      ctx.lineTo(cx + 21, cy - 22);
      ctx.lineTo(cx + 18, cy - 17);
      ctx.lineTo(cx - 18, cy - 17);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#f2cc74';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      // Gold coin emblem on awning peak
      ctx.fillStyle = '#f6d87e';
      ctx.beginPath();
      ctx.arc(cx, cy - 24, 3.5, 0, Math.PI * 2);
      ctx.fill();
    } else if (tile.feature === 'healing_spring') {
      // Stage 2: Luminous teal-emerald stone Healing Spring basin
      const glow = ctx.createRadialGradient(cx, cy, 2, cx, cy, 28);
      glow.addColorStop(0, 'rgba(92, 232, 198, 0.52)');
      glow.addColorStop(1, 'rgba(92, 232, 198, 0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.ellipse(cx, cy, 28, 14, 0, 0, Math.PI * 2);
      ctx.fill();

      // Carved pale stone rim
      ctx.fillStyle = '#9aa6aa';
      ctx.strokeStyle = '#2c3a40';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.ellipse(cx, cy, 20, 10, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Glowing spring water + healing droplets
      ctx.fillStyle = '#3ed9b8';
      ctx.beginPath();
      ctx.ellipse(cx, cy - 1, 14, 6.8, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#c8fff2';
      ctx.beginPath();
      ctx.arc(cx - 4, cy - 2, 2.2, 0, Math.PI * 2);
      ctx.arc(cx + 5, cy - 3, 1.6, 0, Math.PI * 2);
      ctx.fill();
      // Small fountain crest
      ctx.strokeStyle = '#aefae8';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(cx, cy - 2);
      ctx.quadraticCurveTo(cx - 4, cy - 14, cx - 8, cy - 4);
      ctx.moveTo(cx, cy - 2);
      ctx.quadraticCurveTo(cx + 4, cy - 14, cx + 8, cy - 4);
      ctx.stroke();
    } else if (tile.feature === 'pet_den') {
      // Stage 2: Warm lantern-lit stone Pet Den archway
      const glow = ctx.createRadialGradient(cx, cy - 4, 2, cx, cy - 4, 26);
      glow.addColorStop(0, 'rgba(244, 178, 88, 0.45)');
      glow.addColorStop(1, 'rgba(244, 178, 88, 0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.ellipse(cx, cy, 26, 13, 0, 0, Math.PI * 2);
      ctx.fill();

      // Mossy boulder arch
      ctx.fillStyle = '#7c776b';
      ctx.strokeStyle = '#2a261f';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(cx, cy - 4, 17, Math.PI, 0);
      ctx.lineTo(cx + 17, cy + 4);
      ctx.lineTo(cx - 17, cy + 4);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Warm glowing den interior
      ctx.fillStyle = '#2d1c10';
      ctx.beginPath();
      ctx.arc(cx, cy - 2, 9, Math.PI, 0);
      ctx.lineTo(cx + 9, cy + 4);
      ctx.lineTo(cx - 9, cy + 4);
      ctx.closePath();
      ctx.fill();
      // Glowing ember paw/eyes inside den
      ctx.fillStyle = '#ffd06b';
      ctx.beginPath();
      ctx.arc(cx - 3, cy - 3, 1.6, 0, Math.PI * 2);
      ctx.arc(cx + 3, cy - 3, 1.6, 0, Math.PI * 2);
      ctx.fill();
    } else if (tile.feature === 'watchtower') {
      // Stage 2: Tall timber & stone Watchtower lookout spire
      ctx.fillStyle = '#5e5a52';
      ctx.strokeStyle = '#22201c';
      ctx.lineWidth = 1.5;
      // Stone base
      ctx.fillRect(cx - 11, cy - 16, 22, 20);
      ctx.strokeRect(cx - 11, cy - 16, 22, 20);
      // Timber lookout platform
      ctx.fillStyle = '#8b5e34';
      ctx.fillRect(cx - 15, cy - 26, 30, 10);
      ctx.strokeRect(cx - 15, cy - 26, 30, 10);
      // Pointed roof & glowing beacon lantern
      ctx.fillStyle = '#3c4a66';
      ctx.beginPath();
      ctx.moveTo(cx - 17, cy - 26);
      ctx.lineTo(cx, cy - 40);
      ctx.lineTo(cx + 17, cy - 26);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#e8c474';
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.fillStyle = '#fff0a8';
      ctx.beginPath();
      ctx.arc(cx, cy - 21, 3.2, 0, Math.PI * 2);
      ctx.fill();
    } else if (tile.feature === 'shrine') {
      // Phase 3.2: Ancient carved Shrine pedestal with teal-gold glow (dims once used)
      const activeGlow = !tile.shrineUsed;
      if (activeGlow) {
        const glow = ctx.createRadialGradient(cx, cy - 8, 2, cx, cy - 8, 26);
        glow.addColorStop(0, 'rgba(92, 224, 212, 0.52)');
        glow.addColorStop(1, 'rgba(79, 209, 197, 0)');
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.ellipse(cx, cy, 24, 12, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = activeGlow ? '#9aa4aa' : '#575c63';
      ctx.strokeStyle = '#24282e';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.ellipse(cx, cy + 2, 13, 6.5, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillRect(cx - 6, cy - 20, 12, 22);
      ctx.strokeRect(cx - 6, cy - 20, 12, 22);
      // Glowing crystal crown when unused
      ctx.fillStyle = activeGlow ? '#6ef0e2' : '#4a525c';
      ctx.beginPath();
      ctx.moveTo(cx, cy - 32);
      ctx.lineTo(cx + 6, cy - 22);
      ctx.lineTo(cx, cy - 16);
      ctx.lineTo(cx - 6, cy - 22);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = activeGlow ? '#f5d98a' : '#2c3138';
      ctx.lineWidth = 1.2;
      ctx.stroke();
    } else if (tile.feature === 'monster_nest') {
      const destroyed = Boolean(this.state?.monsterNest?.destroyed || tile.featureUsed);
      const glow = ctx.createRadialGradient(cx, cy - 4, 2, cx, cy - 4, 26);
      glow.addColorStop(0, destroyed ? 'rgba(90, 90, 95, 0.25)' : 'rgba(196, 56, 42, 0.45)');
      glow.addColorStop(1, 'rgba(196, 56, 42, 0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.ellipse(cx, cy + 2, 24, 12, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = destroyed ? '#444248' : '#3a1f24';
      ctx.strokeStyle = destroyed ? '#242328' : '#d65d46';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.ellipse(cx, cy + 1, 18, 9, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = destroyed ? '#6e6a6a' : '#e6d8be';
      ctx.lineWidth = 2;
      for (const dx of [-11, -5, 2, 9]) {
        ctx.beginPath();
        ctx.moveTo(cx + dx, cy + 2);
        ctx.lineTo(cx + dx * 1.15, cy - (destroyed ? 6 : 16));
        ctx.stroke();
      }
      if (!destroyed) {
        ctx.fillStyle = '#ff7252';
        ctx.beginPath();
        ctx.arc(cx - 4, cy - 3, 2.4, 0, Math.PI * 2);
        ctx.arc(cx + 5, cy - 2, 2.4, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (tile.feature === 'altar') {
      const activeGlow = !tile.featureUsed;
      if (activeGlow) {
        const glow = ctx.createRadialGradient(cx, cy - 8, 2, cx, cy - 8, 26);
        glow.addColorStop(0, 'rgba(198, 124, 242, 0.55)');
        glow.addColorStop(1, 'rgba(198, 124, 242, 0)');
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.ellipse(cx, cy, 24, 12, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = activeGlow ? '#594b6e' : '#3f3e46';
      ctx.strokeStyle = activeGlow ? '#e5b968' : '#26252c';
      ctx.lineWidth = 1.4;
      ctx.fillRect(cx - 12, cy - 12, 24, 14);
      ctx.strokeRect(cx - 12, cy - 12, 24, 14);
      ctx.fillStyle = activeGlow ? '#e6a8ff' : '#585560';
      ctx.beginPath();
      ctx.moveTo(cx, cy - 24);
      ctx.lineTo(cx + 7, cy - 14);
      ctx.lineTo(cx, cy - 8);
      ctx.lineTo(cx - 7, cy - 14);
      ctx.closePath();
      ctx.fill();
    } else if (tile.feature === 'well') {
      const activeGlow = !tile.featureUsed;
      ctx.fillStyle = '#7b828e';
      ctx.strokeStyle = '#252932';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.ellipse(cx, cy + 2, 16, 8, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = activeGlow ? '#52e0d4' : '#3a464e';
      ctx.beginPath();
      ctx.ellipse(cx, cy - 1, 11, 5.5, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#8b653c';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(cx - 11, cy - 1);
      ctx.lineTo(cx - 11, cy - 18);
      ctx.lineTo(cx + 11, cy - 18);
      ctx.lineTo(cx + 11, cy - 1);
      ctx.stroke();
    } else if (tile.feature === 'pressure_plate') {
      const used = Boolean(tile.featureUsed);
      ctx.fillStyle = used ? '#4e5058' : '#a88446';
      ctx.strokeStyle = used ? '#2a2c32' : '#f2cf78';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(cx, cy - 7);
      ctx.lineTo(cx + 14, cy);
      ctx.lineTo(cx, cy + 7);
      ctx.lineTo(cx - 14, cy);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = used ? '#363840' : '#ffe69e';
      ctx.beginPath();
      ctx.arc(cx, cy, 3, 0, Math.PI * 2);
      ctx.fill();
    } else if (tile.feature === 'collapsing_bridge') {
      ctx.fillStyle = '#1b4766';
      ctx.beginPath();
      ctx.moveTo(cx, cy - 14);
      ctx.lineTo(cx + 26, cy);
      ctx.lineTo(cx, cy + 14);
      ctx.lineTo(cx - 26, cy);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#9c6e3b';
      ctx.strokeStyle = '#3c2512';
      ctx.lineWidth = 1.4;
      for (const offset of [-10, -4, 2, 8]) {
        ctx.fillRect(cx - 13, cy + offset - 2, 26, 4.5);
        ctx.strokeRect(cx - 13, cy + offset - 2, 26, 4.5);
      }
      ctx.strokeStyle = '#f5c25b';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(cx - 8, cy - 5);
      ctx.lineTo(cx + 1, cy + 1);
      ctx.lineTo(cx + 9, cy - 3);
      ctx.stroke();
    } else if (tile.feature === 'spore_field') {
      const glow = ctx.createRadialGradient(cx, cy - 2, 2, cx, cy - 2, 24);
      glow.addColorStop(0, 'rgba(154, 232, 86, 0.45)');
      glow.addColorStop(1, 'rgba(116, 68, 178, 0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.ellipse(cx, cy, 22, 11, 0, 0, Math.PI * 2);
      ctx.fill();
      for (const [dx, dy, r] of [
        [-9, 2, 5],
        [6, -3, 6],
        [0, 4, 4.5]
      ] as Array<[number, number, number]>) {
        ctx.fillStyle = '#7c489e';
        ctx.beginPath();
        ctx.arc(cx + dx, cy + dy - 5, r, Math.PI, 0);
        ctx.fill();
        ctx.fillStyle = '#c8f56a';
        ctx.beginPath();
        ctx.arc(cx + dx - 1, cy + dy - 7, 1.4, 0, Math.PI * 2);
        ctx.arc(cx + dx + 2, cy + dy - 6, 1.2, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (tile.feature === 'camp_outpost') {
      const glow = ctx.createRadialGradient(cx, cy - 4, 2, cx, cy - 4, 24);
      glow.addColorStop(0, 'rgba(255, 166, 72, 0.48)');
      glow.addColorStop(1, 'rgba(255, 166, 72, 0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.ellipse(cx, cy, 22, 11, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#b98c52';
      ctx.strokeStyle = '#3b2814';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(cx - 14, cy + 4);
      ctx.lineTo(cx - 3, cy - 15);
      ctx.lineTo(cx + 8, cy + 4);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#ff9836';
      ctx.beginPath();
      ctx.arc(cx + 11, cy + 1, 4, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  /** Renders obstacles matching References 6 (cracked grey stone wall), 9 (mossy rock outcrop), water, lava river, thickets & trees. */
  private paintObstacle(
    ctx: CanvasRenderingContext2D,
    tile: TileState,
    cx: number,
    cy: number,
    corners: [IsoPoint, IsoPoint, IsoPoint, IsoPoint]
  ): void {
    ctx.save();
    switch (tile.obstacle) {
      case 'stone_wall':
      case 'rock_wall':
      case 'ice_wall': {
        const wallImg = this.getTextureImage('prop_stone_wall');
        if (wallImg && tile.obstacle !== 'ice_wall') {
          const w = 64;
          const h = (w * wallImg.height) / Math.max(1, wallImg.width);
          ctx.drawImage(wallImg, cx - w / 2, cy + 16 - h, w, h);
          break;
        }
        // Sculpted multi-faceted translucent glacial ice spire cluster for Ice Wall!
        const shadowG = ctx.createRadialGradient(cx, cy + 4, 3, cx, cy + 4, 32);
        shadowG.addColorStop(0, 'rgba(8, 24, 46, 0.56)');
        shadowG.addColorStop(1, 'rgba(8, 24, 46, 0)');
        ctx.fillStyle = shadowG;
        ctx.beginPath();
        ctx.ellipse(cx, cy + 4, 32, 14, 0, 0, Math.PI * 2);
        ctx.fill();

        const spires: Array<{ ox: number; oy: number; hw: number; h: number; tilt: number }> = [
          { ox: -16, oy: 2, hw: 10, h: 28, tilt: -5 },
          { ox: 15, oy: 1, hw: 11, h: 32, tilt: 4 },
          { ox: 0, oy: 5, hw: 14, h: 46, tilt: -1 }
        ];
        for (const sp of spires) {
          const bx = cx + sp.ox;
          const by = cy + sp.oy;
          const tipX = bx + sp.tilt;
          const tipY = by - sp.h;
          // Left lit crystal facet
          const leftG = ctx.createLinearGradient(tipX, tipY, bx - sp.hw, by);
          leftG.addColorStop(0, '#eefaff');
          leftG.addColorStop(0.35, '#89d4ff');
          leftG.addColorStop(1, '#316ea8');
          ctx.fillStyle = leftG;
          ctx.beginPath();
          ctx.moveTo(tipX, tipY);
          ctx.lineTo(bx - sp.hw, by - 3);
          ctx.lineTo(bx, by + 5);
          ctx.closePath();
          ctx.fill();
          // Right shaded crystal facet
          const rightG = ctx.createLinearGradient(tipX, tipY, bx + sp.hw, by);
          rightG.addColorStop(0, '#a8e2ff');
          rightG.addColorStop(0.4, '#4589c4');
          rightG.addColorStop(1, '#193c69');
          ctx.fillStyle = rightG;
          ctx.beginPath();
          ctx.moveTo(tipX, tipY);
          ctx.lineTo(bx, by + 5);
          ctx.lineTo(bx + sp.hw, by - 3);
          ctx.closePath();
          ctx.fill();
          // Razor frost ridge highlight
          ctx.strokeStyle = 'rgba(232, 250, 255, 0.78)';
          ctx.lineWidth = 1.25;
          ctx.beginPath();
          ctx.moveTo(tipX, tipY);
          ctx.lineTo(bx, by + 5);
          ctx.stroke();
        }
        break;
      }
      case 'deep_water':
      case 'frozen_lake': {
        this.tracePoly(ctx, corners);
        const wGrad = ctx.createRadialGradient(cx, cy - 2, 4, cx, cy, 46);
        if (tile.obstacle === 'frozen_lake') {
          wGrad.addColorStop(0, '#4482a8');
          wGrad.addColorStop(0.65, '#255373');
          wGrad.addColorStop(1, '#16354d');
        } else {
          wGrad.addColorStop(0, '#235e78');
          wGrad.addColorStop(0.65, '#133a52');
          wGrad.addColorStop(1, '#0b2233');
        }
        ctx.fillStyle = wGrad;
        ctx.fill();
        ctx.strokeStyle = 'rgba(176, 234, 255, 0.45)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(cx - 18, cy - 3);
        ctx.quadraticCurveTo(cx - 4, cy - 7, cx + 16, cy - 2);
        ctx.moveTo(cx - 12, cy + 6);
        ctx.quadraticCurveTo(cx + 4, cy + 2, cx + 18, cy + 6);
        ctx.stroke();
        break;
      }
      case 'lava_river': {
        this.tracePoly(ctx, corners);
        const lGrad = ctx.createRadialGradient(cx, cy, 3, cx, cy, 46);
        lGrad.addColorStop(0, '#fff07a');
        lGrad.addColorStop(0.28, '#ff7d1a');
        lGrad.addColorStop(0.7, '#d4290e');
        lGrad.addColorStop(1, '#4d1009');
        ctx.fillStyle = lGrad;
        ctx.fill();
        // Flowing molten veins + dark obsidian crusts on banks
        ctx.strokeStyle = 'rgba(255, 240, 148, 0.85)';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(cx - 26, cy - 7);
        ctx.bezierCurveTo(cx - 8, cy + 6, cx + 8, cy - 9, cx + 26, cy + 5);
        ctx.stroke();
        ctx.fillStyle = '#2d2222';
        ctx.beginPath();
        ctx.ellipse(cx - 20, cy + 4, 8, 3.5, 0.3, 0, Math.PI * 2);
        ctx.ellipse(cx + 19, cy - 6, 7, 3, -0.25, 0, Math.PI * 2);
        ctx.fill();
        break;
      }
      case 'thicket': {
        // Sculpted tangled bramble roots & layered fern fronds (walkable at 2 Speed)
        ctx.fillStyle = 'rgba(12, 22, 10, 0.44)';
        ctx.beginPath();
        ctx.ellipse(cx, cy + 4, 30, 14, 0, 0, Math.PI * 2);
        ctx.fill();
        // Dark twisted woody vines
        ctx.strokeStyle = '#3d2a1b';
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.moveTo(cx - 22, cy + 4);
        ctx.quadraticCurveTo(cx - 6, cy - 10, cx + 10, cy + 5);
        ctx.moveTo(cx - 12, cy - 5);
        ctx.quadraticCurveTo(cx + 6, cy + 8, cx + 22, cy - 3);
        ctx.stroke();
        // Rich layered foliage clusters with sunlit top highlights
        for (const [ox, oy, rx, ry] of [
          [-16, -2, 11, 7],
          [14, -4, 11, 7],
          [-2, 5, 12, 7.5],
          [3, -7, 10, 6.5]
        ]) {
          ctx.fillStyle = '#22451d';
          ctx.beginPath();
          ctx.ellipse(cx + ox, cy + oy + 2, rx, ry, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#3d7430';
          ctx.beginPath();
          ctx.ellipse(cx + ox - 1, cy + oy, rx * 0.82, ry * 0.78, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#73b349';
          ctx.beginPath();
          ctx.ellipse(cx + ox - 3, cy + oy - 2, rx * 0.45, ry * 0.42, 0, 0, Math.PI * 2);
          ctx.fill();
        }
        break;
      }
      case 'tall_tree': {
        // Sculpted ancient forest tree with gnarled roots, textured bark, and rich dappled canopy
        ctx.fillStyle = 'rgba(10, 18, 9, 0.5)';
        ctx.beginPath();
        ctx.ellipse(cx, cy + 6, 26, 12, 0, 0, Math.PI * 2);
        ctx.fill();
        // Gnarled roots & tapered bark trunk
        ctx.fillStyle = '#47301d';
        ctx.strokeStyle = '#23160c';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(cx - 11, cy + 6);
        ctx.quadraticCurveTo(cx - 5, cy - 2, cx - 5, cy - 24);
        ctx.lineTo(cx + 5, cy - 24);
        ctx.quadraticCurveTo(cx + 5, cy - 2, cx + 11, cy + 6);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        // Multi-tiered shaded foliage crown
        const puffs: Array<[number, number, number, number, string]> = [
          [-12, -26, 15, 11, '#1f421a'],
          [12, -25, 14, 11, '#1b3a17'],
          [0, -24, 18, 12, '#285222'],
          [-9, -35, 14, 11, '#366b2b'],
          [10, -34, 13, 10, '#2d5c24'],
          [0, -39, 15, 11, '#4c8839'],
          [-4, -44, 10, 7, '#72b050']
        ];
        for (const [ox, oy, rx, ry, col] of puffs) {
          ctx.fillStyle = col;
          ctx.beginPath();
          ctx.ellipse(cx + ox, cy + oy, rx, ry, 0, 0, Math.PI * 2);
          ctx.fill();
        }
        break;
      }
      case 'mountain_outcrop': {
        const rockImg = this.getTextureImage('prop_rock_outcrop');
        if (rockImg) {
          const w = 78;
          const h = (w * rockImg.height) / Math.max(1, rockImg.width);
          ctx.drawImage(rockImg, cx - w / 2, cy + 14 - h, w, h);
          break;
        }
        // Reference 9: Mossy grey rock outcrop sitting on a grass base!
        ctx.fillStyle = '#62a34b';
        ctx.beginPath();
        ctx.ellipse(cx, cy + 3, 30, 14, 0, 0, Math.PI * 2);
        ctx.fill();
        // Layered boulders
        const rocks = [
          { ox: -10, oy: -6, w: 18, h: 16 },
          { ox: 10, oy: -4, w: 16, h: 14 },
          { ox: 0, oy: -16, w: 20, h: 18 }
        ];
        for (const rk of rocks) {
          ctx.fillStyle = '#7e8687';
          ctx.strokeStyle = '#363b3d';
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.roundRect(cx + rk.ox - rk.w / 2, cy + rk.oy - rk.h / 2, rk.w, rk.h, 4);
          ctx.fill();
          ctx.stroke();
          // Green moss cap on top of boulder (Reference 9!)
          ctx.fillStyle = '#6db34f';
          ctx.beginPath();
          ctx.ellipse(cx + rk.ox, cy + rk.oy - rk.h / 2 + 2, rk.w * 0.42, 3.5, 0, 0, Math.PI * 2);
          ctx.fill();
        }
        break;
      }
    }
    ctx.restore();
  }

  /** Renders walkable Ruined Temple (Ref 5) and Carved Stone Gatehouse (Ref 8), fading roof to outline when occupied! */
  private paintStructurePiece(
    ctx: CanvasRenderingContext2D,
    tile: TileState,
    cx: number,
    cy: number,
    explorerInside: boolean
  ): void {
    ctx.save();
    if (explorerInside) {
      ctx.globalAlpha = 0.28;
    }

    if (tile.structureType === 'gatehouse') {
      const ghImg = this.getTextureImage('prop_gatehouse');
      if (ghImg) {
        const w = 74;
        const h = (w * ghImg.height) / Math.max(1, ghImg.width);
        ctx.drawImage(ghImg, cx - w / 2, cy + 16 - h, w, h);
        ctx.restore();
        return;
      }
      // Reference 8: Carved stone gateway with twin pillars & open arch
      ctx.fillStyle = '#7e807b';
      ctx.strokeStyle = '#2d2f2e';
      ctx.lineWidth = 1.6;
      ctx.fillRect(cx - 24, cy - 34, 10, 34);
      ctx.strokeRect(cx - 24, cy - 34, 10, 34);
      ctx.fillRect(cx + 14, cy - 34, 10, 34);
      ctx.strokeRect(cx + 14, cy - 34, 10, 34);
      // Arch lintel
      ctx.fillStyle = '#92948e';
      ctx.fillRect(cx - 26, cy - 42, 52, 11);
      ctx.strokeRect(cx - 26, cy - 42, 52, 11);
    } else if (tile.structureType === 'ruined_temple') {
      const rtImg = this.getTextureImage('prop_ruined_temple');
      if (rtImg && tile.structureRole === 'entrance') {
        const w = 88;
        const h = (w * rtImg.height) / Math.max(1, rtImg.width);
        ctx.drawImage(rtImg, cx - w / 2, cy + 16 - h, w, h);
        ctx.restore();
        return;
      }
      // Interior / wing tiles of the ruined temple: sculpted broken mossy temple wall & columns!
      const wallImg = this.getTextureImage('prop_stone_wall');
      if (wallImg) {
        const w = 52;
        const h = (w * wallImg.height) / Math.max(1, wallImg.width);
        ctx.save();
        ctx.globalAlpha = explorerInside ? 0.24 : 0.92;
        ctx.drawImage(wallImg, cx - w / 2, cy + 12 - h, w, h);
        // Drape lush green moss across the ruined wall top
        ctx.fillStyle = '#558e3b';
        ctx.beginPath();
        ctx.ellipse(cx - 6, cy + 14 - h, 14, 5, -0.1, 0, Math.PI * 2);
        ctx.ellipse(cx + 8, cy + 16 - h, 10, 4, 0.15, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
        ctx.restore();
        return;
      }
    }
    ctx.restore();
  }

  /** Carved stone obelisk Monument in Sunken Ruins style with spiral base & owner's accent glow. */
  private paintMonumentObelisk(ctx: CanvasRenderingContext2D, accentColor: string, cx: number, cy: number): void {
    ctx.save();
    // Owner accent glow at base
    const glow = ctx.createRadialGradient(cx, cy + 2, 2, cx, cy + 2, 26);
    glow.addColorStop(0, accentColor);
    glow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.globalAlpha = 0.55;
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.ellipse(cx, cy + 2, 24, 12, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;

    // Carved plinth with spiral ring
    ctx.fillStyle = '#9e9b8e';
    ctx.strokeStyle = '#302e29';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.ellipse(cx, cy + 2, 14, 7, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Tall carved stone obelisk shaft + pyramidion tip
    ctx.fillStyle = '#b4b0a2';
    ctx.beginPath();
    ctx.moveTo(cx - 7, cy);
    ctx.lineTo(cx - 5, cy - 32);
    ctx.lineTo(cx, cy - 42);
    ctx.lineTo(cx + 5, cy - 32);
    ctx.lineTo(cx + 7, cy);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Accent rune stripe down obelisk center
    ctx.strokeStyle = accentColor;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(cx, cy - 32);
    ctx.lineTo(cx, cy - 6);
    ctx.stroke();
    ctx.restore();
  }

  private paintCampfireHearth(ctx: CanvasRenderingContext2D, cx: number, cy: number): void {
    ctx.save();
    const glow = ctx.createRadialGradient(cx, cy, 2, cx, cy, 28);
    glow.addColorStop(0, 'rgba(255, 188, 82, 0.72)');
    glow.addColorStop(1, 'rgba(255, 110, 30, 0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.ellipse(cx, cy, 28, 14, 0, 0, Math.PI * 2);
    ctx.fill();

    // Stone fire ring & warm flame
    ctx.strokeStyle = '#4a3f34';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.ellipse(cx, cy + 2, 11, 5.5, 0, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = '#f28c28';
    ctx.beginPath();
    ctx.moveTo(cx - 6, cy + 2);
    ctx.quadraticCurveTo(cx, cy - 14, cx + 6, cy + 2);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#ffe28a';
    ctx.beginPath();
    ctx.moveTo(cx - 3, cy + 2);
    ctx.quadraticCurveTo(cx, cy - 7, cx + 3, cy + 2);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  private paintBeastLairSigil(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    corners: [IsoPoint, IsoPoint, IsoPoint, IsoPoint]
  ): void {
    // Subtle carved bronze-stone floor rune (NO red outline; red outline shows ONLY on telegraph or valid target!)
    ctx.save();
    this.tracePoly(ctx, corners);
    ctx.clip();
    ctx.strokeStyle = 'rgba(186, 152, 92, 0.45)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.ellipse(cx, cy, 22, 11, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  /** Phase C.4: Dramatic dark-ember fractured ground overlay on Beast-cracked tiles (2 Speed cost). */
  private paintCrackedGround(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    corners: [IsoPoint, IsoPoint, IsoPoint, IsoPoint]
  ): void {
    ctx.save();
    this.tracePoly(ctx, corners);
    ctx.clip();
    // Subtle ember scorch wash
    const grad = ctx.createRadialGradient(cx, cy, 2, cx, cy, 34);
    grad.addColorStop(0, 'rgba(255, 86, 36, 0.32)');
    grad.addColorStop(1, 'rgba(18, 8, 6, 0.16)');
    ctx.fillStyle = grad;
    ctx.fillRect(cx - HALF_TILE_W, cy - HALF_TILE_H, HALF_TILE_W * 2, HALF_TILE_H * 2);

    // Jagged fissure cracks (dark outline + glowing orange-red core)
    const crackPaths: Array<Array<[number, number]>> = [
      [[-28, -4], [-10, 2], [4, -4], [24, 5]],
      [[-10, 2], [-18, 12]],
      [[4, -4], [12, -13]],
      [[-4, -12], [2, 1], [10, 12]]
    ];
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const path of crackPaths) {
      ctx.strokeStyle = '#180a08';
      ctx.lineWidth = 4.2;
      ctx.beginPath();
      ctx.moveTo(cx + path[0][0], cy + path[0][1]);
      for (let i = 1; i < path.length; i++) ctx.lineTo(cx + path[i][0], cy + path[i][1]);
      ctx.stroke();

      ctx.strokeStyle = '#ff7236';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(cx + path[0][0], cy + path[0][1]);
      for (let i = 1; i < path.length; i++) ctx.lineTo(cx + path[i][0], cy + path[i][1]);
      ctx.stroke();
    }
    ctx.restore();
  }

  /** Phase A.1: Crisp visible cliff rim markers on every tile edge dropping >= 2 height levels, honoring 360-deg rotation. */
  private paintMarkedCliffEdges(
    ctx: CanvasRenderingContext2D,
    tile: TileState,
    _cx: number,
    _cy: number,
    corners: [IsoPoint, IsoPoint, IsoPoint, IsoPoint]
  ): void {
    // corners = [(-0.5,-0.5), (+0.5,-0.5), (+0.5,+0.5), (-0.5,+0.5)] -> edges: 0=n, 1=e, 2=s, 3=w
    const sideToEdge: Record<'n' | 's' | 'e' | 'w', [IsoPoint, IsoPoint]> = {
      n: [corners[0], corners[1]],
      e: [corners[1], corners[2]],
      s: [corners[2], corners[3]],
      w: [corners[3], corners[0]]
    };

    ctx.save();
    for (const side of tile.cliffSides) {
      const edge = sideToEdge[side];
      ctx.strokeStyle = '#181410';
      ctx.lineWidth = 4.6;
      ctx.beginPath();
      ctx.moveTo(edge[0].x, edge[0].y);
      ctx.lineTo(edge[1].x, edge[1].y);
      ctx.stroke();

      ctx.strokeStyle = '#f2c272';
      ctx.lineWidth = 1.9;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.moveTo(edge[0].x, edge[0].y);
      ctx.lineTo(edge[1].x, edge[1].y);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.restore();
  }

  /** Renders highlights aligned to the exact rotated 360-degree tile polygons. */
  private redrawHighlights(): void {
    if (!this.highlightGfx) return;
    this.highlightGfx.clear();
    if (!this.state || !this.content) return;

    const state = this.state;
    const content = this.content;
    const active = getActiveExplorer(state);
    const angleRad = this.getAngleRad();

    const drawHighlight = (coord: Coord, color: number, alpha: number, width: number, fillAlpha: number) => {
      const t = state.tiles[coordKey(coord)];
      if (!t) return;
      const pts = getTileTopCorners(t.x, t.y, t.revealed ? t.height : 0, state.width, state.height, angleRad, 0.03);
      if (fillAlpha > 0) {
        this.highlightGfx.fillStyle(color, fillAlpha);
        this.highlightGfx.beginPath();
        this.highlightGfx.moveTo(pts[0].x, pts[0].y);
        this.highlightGfx.lineTo(pts[1].x, pts[1].y);
        this.highlightGfx.lineTo(pts[2].x, pts[2].y);
        this.highlightGfx.lineTo(pts[3].x, pts[3].y);
        this.highlightGfx.closePath();
        this.highlightGfx.fillPath();
      }
      this.highlightGfx.lineStyle(width, color, alpha);
      this.highlightGfx.beginPath();
      this.highlightGfx.moveTo(pts[0].x, pts[0].y);
      this.highlightGfx.lineTo(pts[1].x, pts[1].y);
      this.highlightGfx.lineTo(pts[2].x, pts[2].y);
      this.highlightGfx.lineTo(pts[3].x, pts[3].y);
      this.highlightGfx.closePath();
      this.highlightGfx.strokePath();
    };

    // Scout Target gold outline (Preview Table Section 3: shows in BOTH preview AND active play!)
    if (state.scoutTargetCoord) {
      drawHighlight(state.scoutTargetCoord, 0xf2c94c, 0.96, 3.2, 0.16);
    }

    // Preview Table mode ONLY: show valid start tile choices + predicted Round 1 boss route!
    if (this.isPreviewMode) {
      const validStarts = state.validStartTiles ?? [state.campPosition];
      const chosenStart = state.selectedStartTile ?? state.campPosition;
      for (const st of validStarts) {
        const isChosen = st.x === chosenStart.x && st.y === chosenStart.y;
        drawHighlight(st, 0x4fd1c5, isChosen ? 1.0 : 0.72, isChosen ? 3.4 : 2.1, isChosen ? 0.24 : 0.09);
      }

      // Boss Route Preview (Section 2): faint predicted Round 1 path from lair toward chosen start tile (PREVIEW ONLY!)
      const route = predictBossRound1Route(state, content);
      if (route.length >= 2) {
        const pts = route.map((c) => {
          const t = state.tiles[coordKey(c)];
          return this.project(c.x, c.y, t?.revealed ? t.height : 0);
        });
        this.highlightGfx.lineStyle(3.0, 0xf28b52, 0.72);
        this.highlightGfx.beginPath();
        this.highlightGfx.moveTo(pts[0].x, pts[0].y + 2);
        for (let i = 1; i < pts.length; i++) {
          this.highlightGfx.lineTo(pts[i].x, pts[i].y + 2);
        }
        this.highlightGfx.strokePath();
        // Subtle waypoint dots along predicted route
        for (let i = 1; i < pts.length; i++) {
          this.highlightGfx.fillStyle(0xf2a663, 0.78);
          this.highlightGfx.fillCircle(pts[i].x, pts[i].y + 2, 4.5);
        }
        const prev = pts[pts.length - 2];
        const tip = pts[pts.length - 1];
        const ang = Math.atan2(tip.y - prev.y, tip.x - prev.x);
        this.highlightGfx.fillStyle(0xf28b52, 0.85);
        this.highlightGfx.beginPath();
        this.highlightGfx.moveTo(tip.x, tip.y + 2);
        this.highlightGfx.lineTo(tip.x - 11 * Math.cos(ang - Math.PI / 6), tip.y + 2 - 11 * Math.sin(ang - Math.PI / 6));
        this.highlightGfx.lineTo(tip.x - 11 * Math.cos(ang + Math.PI / 6), tip.y + 2 - 11 * Math.sin(ang + Math.PI / 6));
        this.highlightGfx.closePath();
        this.highlightGfx.fillPath();
      }
      if (this.hoveredCoord) {
        drawHighlight(this.hoveredCoord, 0xe6b95c, 0.7, 2.0, 0.05);
      }
      return;
    }

    if (state.status === 'active' && active && !active.knockedOut) {
      // Legacy mode threat rings only (Chapter mode uses hover/selection-only Monster Range!)
      if (!state.chapterMode) {
        const threatTiles = getMonsterThreatTiles(state, content);
        for (const tk of threatTiles) {
          const t = state.tiles[tk];
          if (t) {
            drawHighlight({ x: t.x, y: t.y }, 0xd94336, 0.72, 2.0, 0.14);
          }
        }
      }

      // Section 3: Clue-revealed Beast lair region halo (4-tile radius around lair)
      if (state.clueRegionCenter && state.clueRegionRadius > 0 && !state.beast.awakened) {
        for (const t of Object.values(state.tiles)) {
          if (manhattanDistance(t, state.clueRegionCenter) === state.clueRegionRadius) {
            drawHighlight({ x: t.x, y: t.y }, 0xe6b95c, 0.42, 1.5, 0.04);
          }
        }
      }

      if (this.mode.kind === 'move') {
        const reachable = getReachableTiles(state, active.id, content);
        for (const info of reachable.values()) {
          drawHighlight(info.coord, 0x4fd1c5, 0.92, 2.4, 0.13);
        }
      } else if (this.mode.kind === 'scout') {
        for (const tile of Object.values(state.tiles)) {
          if (!tile.revealed) {
            const isHov = this.hoveredCoord && this.hoveredCoord.x === tile.x && this.hoveredCoord.y === tile.y;
            drawHighlight(tile, 0x6ce6d8, isHov ? 1.0 : 0.65, isHov ? 3.2 : 1.6, isHov ? 0.28 : 0.08);
          }
        }
      } else if (this.mode.kind === 'basic_strike') {
        for (const m of state.monsters) {
          if (!m.hidden && manhattanDistance(active.position, m.position) <= content.config.basicStrikeRange) {
            drawHighlight(m.position, 0xe05242, 0.96, 2.8, 0.22);
          }
        }
        if (state.beast.awakened && !state.beast.hiddenByShadow && state.beast.health > 0 && manhattanDistance(active.position, state.beast.position) <= content.config.basicStrikeRange) {
          drawHighlight(state.beast.position, 0xe05242, 0.96, 3, 0.25);
        }
      } else if (this.mode.kind === 'card') {
        const cardDef = content.cards.get(this.mode.cardId);
        const targets = getValidCardTargets(state, active.id, this.mode.cardId, content);

        // Section 5: For reach_line (Thornbark Strike) and line_enemy (Bow Shot, Snare Arrow, Piercing Shot),
        // show valid straight-line tiles in teal/gold AND draw blocked straight lines in red!
        if (cardDef && (cardDef.targeting === 'reach_line' || cardDef.targeting === 'line_enemy')) {
          const effectiveRange =
            cardDef.targeting === 'line_enemy' && cardDef.effect.isBowShot
              ? getBowRange(state, active, cardDef, content)
              : cardDef.range;
          const losKind = cardDef.targeting === 'reach_line' ? 'reach' : 'ranged';
          const originTile = state.tiles[coordKey(active.position)];
          const p0 = this.project(active.position.x, active.position.y, originTile?.revealed ? originTile.height : 0);

          const dirs: Coord[] = [
            { x: 1, y: 0 },
            { x: -1, y: 0 },
            { x: 0, y: 1 },
            { x: 0, y: -1 }
          ];
          for (const d of dirs) {
            for (let step = 1; step <= effectiveRange; step++) {
              const tc = { x: active.position.x + d.x * step, y: active.position.y + d.y * step };
              const tile = state.tiles[coordKey(tc)];
              if (!tile) break;
              const los = inspectLineOfSight(state, active.position, tc, losKind, content);
              if (los.ok) {
                drawHighlight(tc, 0x4fd1c5, 0.65, 1.8, 0.11);
              } else {
                // Draw blocked straight-line segment in bright red through the blocking obstacle!
                const pEnd = this.project(tc.x, tc.y, tile.revealed ? tile.height : 0);
                this.highlightGfx.lineStyle(3.2, 0xf2483b, 0.92);
                this.highlightGfx.beginPath();
                this.highlightGfx.moveTo(p0.x, p0.y - 4);
                this.highlightGfx.lineTo(pEnd.x, pEnd.y - 4);
                this.highlightGfx.strokePath();
                if (los.blockedAt) {
                  const bt = state.tiles[coordKey(los.blockedAt)];
                  const bp = this.project(los.blockedAt.x, los.blockedAt.y, bt?.revealed ? bt.height : 0);
                  this.highlightGfx.lineStyle(3.2, 0xff5a4f, 1);
                  this.highlightGfx.beginPath();
                  this.highlightGfx.moveTo(bp.x - 9, bp.y - 11);
                  this.highlightGfx.lineTo(bp.x + 9, bp.y + 7);
                  this.highlightGfx.moveTo(bp.x + 9, bp.y - 11);
                  this.highlightGfx.lineTo(bp.x - 9, bp.y + 7);
                  this.highlightGfx.strokePath();
                }
                // Highlight blocked enemy tile with red warning outline if an enemy stands behind the obstacle
                const hasBlockedEnemy =
                  (state.beast.awakened && state.beast.health > 0 && state.beast.position.x === tc.x && state.beast.position.y === tc.y) ||
                  state.monsters.some((m) => !m.hidden && m.position.x === tc.x && m.position.y === tc.y);
                if (hasBlockedEnemy || (this.hoveredCoord && this.hoveredCoord.x === tc.x && this.hoveredCoord.y === tc.y)) {
                  drawHighlight(tc, 0xf2483b, 0.92, 2.6, 0.16);
                }
              }
            }
          }
        }

        // Highlight valid targets within range prominently (red outline on boss tile ONLY when valid target!)
        for (const t of targets) {
          if (t.targetBeast) {
            drawHighlight(state.beast.position, 0xe05242, 1.0, 3.2, 0.24);
          } else if (t.monsterId) {
            const mon = state.monsters.find((m) => m.id === t.monsterId && !m.hidden);
            if (mon) drawHighlight(mon.position, 0xf2c96b, 1.0, 3.2, 0.28);
          } else if (t.explorerId) {
            const ally = state.explorers.find((e) => e.id === t.explorerId);
            if (ally) drawHighlight(ally.position, 0x4fd1c5, 0.96, 2.8, 0.2);
          } else if (t.coord) {
            drawHighlight(t.coord, 0xf2c96b, 0.96, 2.8, 0.2);
          }
        }
      }
    }

    // Phase B.2: Legacy planned monster path arrows (disabled in chapterMode to keep board clean)
    if (state.status === 'active' && !state.chapterMode) {
      const intents = getMonsterIntents(state, content);
      for (const intent of intents) {
        const mon = state.monsters.find((m) => m.id === intent.monsterId && !m.hidden);
        if (!mon || intent.plannedPath.length === 0) continue;
        const points: Array<{ x: number; y: number }> = [];
        const startTile = state.tiles[coordKey(mon.position)];
        points.push(this.project(mon.position.x, mon.position.y, startTile?.revealed ? startTile.height : 0));
        for (const step of intent.plannedPath) {
          const st = state.tiles[coordKey(step)];
          points.push(this.project(step.x, step.y, st?.revealed ? st.height : 0));
        }

        this.highlightGfx.lineStyle(2.6, 0xf28b6b, 0.56);
        this.highlightGfx.beginPath();
        this.highlightGfx.moveTo(points[0].x, points[0].y + 2);
        for (let i = 1; i < points.length; i++) {
          this.highlightGfx.lineTo(points[i].x, points[i].y + 2);
        }
        this.highlightGfx.strokePath();

        // Crisp arrowhead at planned destination
        const prev = points[points.length - 2];
        const tip = points[points.length - 1];
        const angle = Math.atan2(tip.y - prev.y, tip.x - prev.x);
        const headLen = 10;
        this.highlightGfx.fillStyle(0xf28b6b, 0.68);
        this.highlightGfx.beginPath();
        this.highlightGfx.moveTo(tip.x, tip.y + 2);
        this.highlightGfx.lineTo(
          tip.x - headLen * Math.cos(angle - Math.PI / 6),
          tip.y + 2 - headLen * Math.sin(angle - Math.PI / 6)
        );
        this.highlightGfx.lineTo(
          tip.x - headLen * Math.cos(angle + Math.PI / 6),
          tip.y + 2 - headLen * Math.sin(angle + Math.PI / 6)
        );
        this.highlightGfx.closePath();
        this.highlightGfx.fillPath();
      }
    }

    // Phase 3.4: Ember Tide warning rim on the warned edge tile 1 round before it turns to lava
    if (state.emberTideWarningCoord) {
      drawHighlight(state.emberTideWarningCoord, 0xff6b2b, 0.98, 3.4, 0.28);
    }

    // Stage 4 (Section 2), Phase 3F & Phase 3G: Multi-tile shaped Boss Telegraphs (Corridor Beams, Sweeps, Cross Blasts, 3x3 Slams) & wall-stop!
    const bossZone = state.beast.telegraphedZone ?? [];
    if (
      state.beast.telegraphedTarget ||
      bossZone.length > 0 ||
      (state.beast.telegraphedLine && state.beast.telegraphedLine.length >= 2)
    ) {
      const line = state.beast.telegraphedLine ?? [];
      const stoppedByWall = Boolean(state.beast.telegraphedStoppedByWall);
      const isColdBreath =
        state.beast.bossId === 'frost_warden' &&
        (stoppedByWall || state.beast.telegraphedPatternName === 'COLD BREATH');
      const lineColor = isColdBreath ? 0x56ccf2 : 0xff3b2f;

      // Paint EVERY tile in the shaped multi-tile danger zone first so sweeps/crosses/3x3 slams read immediately!
      if (bossZone.length > 0) {
        for (const zc of bossZone) {
          const isPrimary =
            state.beast.telegraphedTarget &&
            zc.x === state.beast.telegraphedTarget.x &&
            zc.y === state.beast.telegraphedTarget.y;
          drawHighlight(zc, lineColor, isPrimary ? 1.0 : 0.88, isPrimary ? 3.8 : 2.8, isPrimary ? 0.40 : 0.28);
        }
      }

      if (line.length >= 2 && (stoppedByWall || bossZone.length <= 1 || state.beast.lastAttackPattern === 'line')) {
        if (bossZone.length === 0) {
          for (let i = 1; i < line.length; i++) {
            const isEnd = i === line.length - 1;
            drawHighlight(line[i], lineColor, isEnd ? 1.0 : 0.78, isEnd ? 3.8 : 2.2, isEnd ? 0.38 : 0.18);
          }
        }
        const pts = line.map((c) => {
          const t = state.tiles[coordKey(c)];
          return this.project(c.x, c.y, t?.revealed ? t.height : 0);
        });
        // Extend beam slightly to the exact wall edge if stopped by a wall!
        if (stoppedByWall && state.beast.telegraphedTarget) {
          const lastC = line[line.length - 1];
          const dx = Math.sign(state.beast.telegraphedTarget.x - lastC.x);
          const dy = Math.sign(state.beast.telegraphedTarget.y - lastC.y);
          if (Math.abs(dx) + Math.abs(dy) === 1) {
            const wallSideC = { x: lastC.x + dx * 0.48, y: lastC.y + dy * 0.48 };
            const wPt = this.project(wallSideC.x, wallSideC.y, 0);
            pts.push(wPt);
          }
        }
        this.highlightGfx.lineStyle(5.5, lineColor, 0.85);
        this.highlightGfx.beginPath();
        this.highlightGfx.moveTo(pts[0].x, pts[0].y - 12);
        for (let i = 1; i < pts.length; i++) {
          this.highlightGfx.lineTo(pts[i].x, pts[i].y - 12);
        }
        this.highlightGfx.strokePath();

        this.highlightGfx.lineStyle(2.0, 0xfff3d6, 0.92);
        this.highlightGfx.beginPath();
        this.highlightGfx.moveTo(pts[0].x, pts[0].y - 12);
        for (let i = 1; i < pts.length; i++) {
          this.highlightGfx.lineTo(pts[i].x, pts[i].y - 12);
        }
        this.highlightGfx.strokePath();

        // Crisp impact stop spark right on the stone wall edge!
        if (stoppedByWall) {
          const tip = pts[pts.length - 1];
          this.highlightGfx.fillStyle(0xffffff, 0.95);
          this.highlightGfx.fillCircle(tip.x, tip.y - 12, 7);
          this.highlightGfx.lineStyle(3.2, lineColor, 1);
          this.highlightGfx.strokeCircle(tip.x, tip.y - 12, 13);
          this.highlightGfx.beginPath();
          this.highlightGfx.moveTo(tip.x - 10, tip.y - 22);
          this.highlightGfx.lineTo(tip.x + 10, tip.y - 2);
          this.highlightGfx.moveTo(tip.x + 10, tip.y - 22);
          this.highlightGfx.lineTo(tip.x - 10, tip.y - 2);
          this.highlightGfx.strokePath();
        }
      } else if (bossZone.length === 0 && state.beast.telegraphedTarget) {
        drawHighlight(state.beast.telegraphedTarget, lineColor, 1.0, 3.8, 0.44);
      }
    }
    for (const m of state.monsters) {
      if (!m.hidden && m.telegraphedTarget) {
        drawHighlight(m.telegraphedTarget, 0xff3b2f, 0.96, 3.4, 0.36);
        if (m.telegraphedLine && m.telegraphedLine.length >= 2) {
          const pts = m.telegraphedLine.map((c) => {
            const t = state.tiles[coordKey(c)];
            return this.project(c.x, c.y, t?.revealed ? t.height : 0);
          });
          this.highlightGfx.lineStyle(3.2, 0xff5a4f, 0.78);
          this.highlightGfx.beginPath();
          this.highlightGfx.moveTo(pts[0].x, pts[0].y - 8);
          for (let i = 1; i < pts.length; i++) {
            this.highlightGfx.lineTo(pts[i].x, pts[i].y - 8);
          }
          this.highlightGfx.strokePath();
        }
      }
    }
    for (const pc of state.beast.telegraphedPhaseCoords ?? []) {
      drawHighlight(pc, 0xff4c38, 0.96, 3.2, 0.34);
    }

    // Phase 3D Addition (Monster Range Visible): Show monster range ONLY on hover OR selection, in distinct violet-purple!
    const activeRangeMonsterIds = new Set<string>();
    if (this.selectedMonsterId && state.monsters.some((m) => !m.hidden && m.id === this.selectedMonsterId)) {
      activeRangeMonsterIds.add(this.selectedMonsterId);
    } else if (this.selectedMonsterId) {
      this.selectedMonsterId = null;
    }
    if (this.hoveredCoord) {
      const hoveredMob = state.monsters.find(
        (m) => !m.hidden && m.position.x === this.hoveredCoord!.x && m.position.y === this.hoveredCoord!.y
      );
      if (hoveredMob) activeRangeMonsterIds.add(hoveredMob.id);
    }
    for (const mobId of activeRangeMonsterIds) {
      const rangeData = getMonsterRangeTiles(state, mobId, content);
      for (const c of rangeData.extended) {
        drawHighlight(c, 0xb066ff, 0.56, 1.8, 0.09);
      }
      for (const c of rangeData.direct) {
        drawHighlight(c, 0xb066ff, 0.90, 2.6, 0.19);
      }
      const mob = state.monsters.find((m) => m.id === mobId);
      if (mob && this.selectedMonsterId === mobId) {
        drawHighlight(mob.position, 0xd4a6ff, 0.98, 2.8, 0.14);
      }
    }

    // Phase 3B (Section 4): Boss move path shows as a faint line when the boss moves!
    if (
      state.beast.awakened &&
      !state.beast.hiddenByShadow &&
      state.beast.health > 0 &&
      state.beast.lastMovePath &&
      state.beast.lastMovePath.length >= 2
    ) {
      const pts = state.beast.lastMovePath.map((c) => {
        const t = state.tiles[coordKey(c)];
        return this.project(c.x, c.y, t?.revealed ? t.height : 0);
      });
      this.highlightGfx.lineStyle(2.8, 0xf28b52, 0.56);
      this.highlightGfx.beginPath();
      this.highlightGfx.moveTo(pts[0].x, pts[0].y + 2);
      for (let i = 1; i < pts.length; i++) {
        this.highlightGfx.lineTo(pts[i].x, pts[i].y + 2);
      }
      this.highlightGfx.strokePath();
      const prev = pts[pts.length - 2];
      const tip = pts[pts.length - 1];
      const ang = Math.atan2(tip.y - prev.y, tip.x - prev.x);
      this.highlightGfx.fillStyle(0xf28b52, 0.68);
      this.highlightGfx.beginPath();
      this.highlightGfx.moveTo(tip.x, tip.y + 2);
      this.highlightGfx.lineTo(tip.x - 10 * Math.cos(ang - Math.PI / 6), tip.y + 2 - 10 * Math.sin(ang - Math.PI / 6));
      this.highlightGfx.lineTo(tip.x - 10 * Math.cos(ang + Math.PI / 6), tip.y + 2 - 10 * Math.sin(ang + Math.PI / 6));
      this.highlightGfx.closePath();
      this.highlightGfx.fillPath();
    }

    // Phase 3B (Section 4): Boss's attack range shows as a faint outline on reachable tiles when hovering the boss!
    if (
      state.beast.awakened &&
      !state.beast.hiddenByShadow &&
      state.beast.health > 0 &&
      this.hoveredCoord &&
      this.hoveredCoord.x === state.beast.position.x &&
      this.hoveredCoord.y === state.beast.position.y
    ) {
      const bossDef = state.beast.bossId ? content.bosses.bosses.get(state.beast.bossId) : undefined;
      const bossRange = state.beast.attackRange ?? bossDef?.attackRange ?? 1;
      const roarRange =
        state.beast.mechanic === 'hollow_beast_phases' && state.beast.health <= (bossDef?.roarThreshold ?? 20)
          ? (state.beast.roarRange ?? bossDef?.roarRange ?? 3)
          : 0;
      for (const tile of Object.values(state.tiles)) {
        const d = manhattanDistance(tile, state.beast.position);
        if (d >= 1 && d <= bossRange && inspectEnemyAttackLine(state, state.beast.position, tile, bossRange, content).ok) {
          drawHighlight(tile, 0xe04826, 0.86, 2.6, 0.16);
        } else if (roarRange > bossRange && d > bossRange && d <= roarRange) {
          drawHighlight(tile, 0xe6b95c, 0.56, 1.8, 0.08);
        }
      }
    }

    // Stage 4 (Section 4): Gamble tile mark — visible ONLY when adjacent to an explorer!
    if (active && !active.knockedOut) {
      for (const tile of Object.values(state.tiles)) {
        if (!tile.entered && tile.gambleId && manhattanDistance(tile, active.position) === 1) {
          drawHighlight(tile, 0xf7b731, 0.95, 3.0, 0.22);
        }
      }
    }

    if (this.selectedCoord) {
      drawHighlight(this.selectedCoord, 0xe6b95c, 0.95, 2.8, 0.08);
    } else if (this.hoveredCoord) {
      drawHighlight(this.hoveredCoord, 0xe6b95c, 0.65, 2, 0.04);
    }
  }

  private redrawTokensAndLabels(): void {
    if (!this.tokenGfx || !this.labelLayer) return;
    this.tokenGfx.clear();
    this.labelLayer.removeAll(true);
    this.lastBoardLabelMetrics = [];
    if (!this.state) return;

    const state = this.state;
    const active = getActiveExplorer(state);
    const usedSpriteIds = new Set<string>();
    const cam = this.cameras?.main;
    const effZoom = Math.max(0.2, cam?.zoom ?? this.baseFitZoom);
    const vw = this.scale.width || window.innerWidth || 1920;

    const upsertSprite = (id: string, texKey: string, x: number, y: number, targetHeight: number, originY = 0.92) => {
      if (!this.textures.exists(texKey)) return null;
      usedSpriteIds.add(id);
      let spr = this.entitySprites.get(id);
      if (!spr) {
        spr = this.add.image(x, y, texKey).setOrigin(0.5, originY);
        this.entityLayer.add(spr);
        this.entitySprites.set(id, spr);
      } else if (spr.texture.key !== texKey) {
        spr.setTexture(texKey);
      }
      const scale = targetHeight / Math.max(1, spr.height);
      spr.setScale(scale);
      spr.setPosition(x, y);
      spr.setDepth(Math.round(y + 2000));
      return spr;
    };

    // Section 2 (REQUIRED): Guaranteed readable board text >= 14px at 1366x768, scaled up to 15.5px at 1920x1080!
    // Text is supersampled at 32px (default resolution=1, NEVER setResolution(2) which doubles display size in Phaser WebGL)
    // and scaled by targetScreenPx / (32 * effZoom) so rendered screen size & collision bounds match to the exact pixel!
    const showBoardLabels = this.viewMode === 'table';
    const targetScreenPx = vw >= 1600 ? 15.5 : 14.5;
    const baseFontPx = 32;
    const labelScale = Math.max(14, targetScreenPx) / (baseFontPx * effZoom);
    const actualScreenFontPx = baseFontPx * labelScale * effZoom;

    const placedScreenBoxes: Array<{ sx: number; sy: number; halfW: number; halfH: number }> = [];
    const addLabel = (
      x: number,
      y: number,
      text: string,
      opts: { color: string; fontFamily?: string; fontStyle?: string; plateBg?: string; extraScale?: number }
    ) => {
      if (!showBoardLabels) return;
      const scale = labelScale * (opts.extraScale ?? 1);
      const screenFontPx = baseFontPx * scale * effZoom;
      const lbl = this.add
        .text(x, y, text, {
          fontFamily: opts.fontFamily ?? 'Inter, system-ui, sans-serif',
          fontSize: `${baseFontPx}px`,
          fontStyle: opts.fontStyle ?? 'bold',
          align: 'center',
          color: opts.color,
          backgroundColor: opts.plateBg ?? 'rgba(8, 10, 14, 0.78)',
          padding: { left: 14, right: 14, top: 6, bottom: 6 }
        })
        .setOrigin(0.5)
        .setScale(scale);

      const halfWScreen = (lbl.displayWidth * effZoom) / 2;
      const halfHScreen = (lbl.displayHeight * effZoom) / 2;
      const toScreenX = (wx: number) => (cam ? (wx - cam.worldView.x) * effZoom : wx);
      const toScreenY = (wy: number) => (cam ? (wy - cam.worldView.y) * effZoom : wy);

      let wy = y;
      let sy = toScreenY(wy);
      const sx = toScreenX(x);
      const lineStepWorld = (halfHScreen * 2 + 7) / effZoom;

      // Exact screen-space collision avoidance: shift overlapping lower label up by one full line until clear!
      for (let i = 0; i < 16; i++) {
        const hit = placedScreenBoxes.some(
          (p) =>
            Math.abs(sx - p.sx) < halfWScreen + p.halfW + 8 &&
            Math.abs(sy - p.sy) < halfHScreen + p.halfH + 5
        );
        if (!hit) break;
        wy -= lineStepWorld;
        sy = toScreenY(wy);
      }

      lbl.setPosition(x, wy);
      lbl.setAngle(0); // Always upright at every 360-degree angle!
      this.labelLayer.add(lbl);
      placedScreenBoxes.push({ sx, sy, halfW: halfWScreen, halfH: halfHScreen });
      this.lastBoardLabelMetrics.push({
        text,
        screenFontPx: Math.round(screenFontPx * 100) / 100,
        screenX: Math.round(sx),
        screenY: Math.round(sy),
        halfW: Math.round(halfWScreen),
        halfH: Math.round(halfHScreen)
      });
    };

    const isHoveredOrSelected = (c: Coord): boolean =>
      Boolean(
        (this.hoveredCoord && this.hoveredCoord.x === c.x && this.hoveredCoord.y === c.y) ||
          (this.selectedCoord && this.selectedCoord.x === c.x && this.selectedCoord.y === c.y)
      );

    // Campfire sprite on Camp tile
    const campTile = state.tiles[coordKey(state.campPosition)];
    if (campTile?.revealed) {
      const campIso = this.project(campTile.x, campTile.y, campTile.height);
      const fireSpr = upsertSprite('prop_camp_fire', 'loc_campsite', campIso.x, campIso.y + 4, 46, 0.85);
      if (fireSpr) fireSpr.setDepth(Math.round(campIso.y + 1950));
    }

    // Phase 3B, 3D & 3F: Readable Board — NO names, structure labels, or stat text shown on the board by default!
    // Only tiles, walls/doors, units, structures, thin HP bars, and telegraphed attack labels appear on the board.
    if (state.beast.telegraphedStoppedByWall && state.beast.telegraphedLine && state.beast.telegraphedLine.length >= 1) {
      const lastC = state.beast.telegraphedLine[state.beast.telegraphedLine.length - 1];
      const tt = state.tiles[coordKey(lastC)];
      const iso = this.project(lastC.x, lastC.y, tt?.height ?? 0);
      const labelTitle =
        state.beast.bossId === 'frost_warden'
          ? 'COLD BREATH · STOPPED BY WALL'
          : `${state.beast.name.toUpperCase()} · STOPPED BY WALL`;
      addLabel(iso.x, iso.y - 24, labelTitle, {
        color: '#e0f6ff',
        plateBg: 'rgba(18, 42, 68, 0.92)'
      });
    } else if (state.beast.telegraphedTarget && state.beast.telegraphedDamage > 0) {
      const tt = state.tiles[coordKey(state.beast.telegraphedTarget)];
      const iso = this.project(state.beast.telegraphedTarget.x, state.beast.telegraphedTarget.y, tt?.height ?? 0);
      const patTitle = state.beast.telegraphedPatternName ?? state.beast.name.toUpperCase();
      const isIce = state.beast.bossId === 'frost_warden' && patTitle === 'COLD BREATH';
      addLabel(iso.x, iso.y - 12, `${patTitle} · -${state.beast.telegraphedDamage} DMG`, {
        color: isIce ? '#e4f8ff' : '#ffffff',
        plateBg: isIce ? 'rgba(18, 56, 86, 0.92)' : 'rgba(168, 20, 18, 0.92)'
      });
    }

    // Small monsters: in chapterMode render cleanly with thin HP bar + telegraph badge (NO default name/stats!);
    // in legacy mode preserve legacy labels.
    const isTargeting = this.mode.kind === 'basic_strike' || this.mode.kind === 'card';
    const intentMap = !state.chapterMode
      ? new Map((this.content ? getMonsterIntents(state, this.content) : []).map((i) => [i.monsterId, i]))
      : new Map();
    for (const m of state.monsters) {
      if (m.hidden) continue;
      const tile = state.tiles[coordKey(m.position)];
      const iso = this.project(m.position.x, m.position.y, tile?.revealed ? tile.height : 0);
      const isHovered = this.hoveredCoord?.x === m.position.x && this.hoveredCoord?.y === m.position.y;
      const isSelectedMob = this.selectedMonsterId === m.id;
      const dist = active ? manhattanDistance(active.position, m.position) : 99;
      const targetable = isHovered || isSelectedMob || (isTargeting && dist <= 4);

      if (targetable && !state.chapterMode) {
        this.tokenGfx.fillStyle(0xc2462f, 0.16);
        this.tokenGfx.fillEllipse(iso.x, iso.y + 4, 58, 28);
        this.tokenGfx.fillStyle(0xe05542, 0.24);
        this.tokenGfx.fillEllipse(iso.x, iso.y + 4, 38, 18);
      }

      this.tokenGfx.fillStyle(0x05060c, 0.54);
      this.tokenGfx.fillEllipse(iso.x, iso.y + 5, 32, 14);

      const mobTex = `mob_${m.biomeId}`;
      const spr = upsertSprite(`mob_${m.id}`, mobTex, iso.x, iso.y + 4, 56, 0.9);
      if (spr) spr.clearTint();

      if (state.chapterMode) {
        // Thin HP bar sitting cleanly above the small monster (narrower than tile)
        const barW = 44;
        const barH = 4;
        const bx = iso.x - barW / 2;
        const by = iso.y - 60;
        const pct = Math.max(0, Math.min(1, m.health / Math.max(1, m.maxHealth)));
        this.tokenGfx.fillStyle(0x160a0d, 0.90);
        this.tokenGfx.fillRect(bx - 1, by - 1, barW + 2, barH + 2);
        this.tokenGfx.fillStyle(0xd9483b, 1);
        this.tokenGfx.fillRect(bx, by, Math.round(barW * pct), barH);
        this.tokenGfx.lineStyle(1, 0xb066ff, 0.85);
        this.tokenGfx.strokeRect(bx - 1, by - 1, barW + 2, barH + 2);

        if (m.telegraphedTarget && (m.telegraphedDamage ?? m.attack) > 0) {
          const mt = state.tiles[coordKey(m.telegraphedTarget)];
          const miso = this.project(m.telegraphedTarget.x, m.telegraphedTarget.y, mt?.height ?? 0);
          addLabel(miso.x, miso.y - 10, `${m.name.toUpperCase()} -${m.telegraphedDamage ?? m.attack} DMG`, {
            color: '#ffffff',
            plateBg: 'rgba(156, 24, 24, 0.88)'
          });
        }
      } else {
        const intent = intentMap.get(m.id);
        const intentSub = intent ? `moves ${intent.moves}, hits ${intent.damage}` : `moves 1, hits ${m.attack}`;
        addLabel(iso.x, iso.y - 56, `${m.name}  HP ${m.health}/${m.maxHealth}\n${intentSub}`, {
          color: '#ffe0db',
          plateBg: 'rgba(14, 8, 10, 0.80)'
        });
      }
    }

    // Awakened Boss: Standing figure matching explorer scale/style, feet on tile surface, thin HP bar <= tile width!
    if (state.beast.awakened && state.beast.health > 0 && !state.beast.hiddenByShadow) {
      const tile = state.tiles[coordKey(state.beast.position)];
      const baseIso = this.project(state.beast.position.x, state.beast.position.y, tile?.revealed ? tile.height : 0);
      const iso = this.bossVisualOverridePos ?? baseIso;

      // Neutral soft ground shadow under the standing figure's feet (same grounding language as explorers!)
      this.tokenGfx.fillStyle(0x05060c, 0.58);
      this.tokenGfx.fillEllipse(iso.x, iso.y + 5, 38, 16);

      const bossTexKey =
        state.beast.bossId && this.textures.exists(`boss_standee_${state.beast.bossId}`)
          ? `boss_standee_${state.beast.bossId}`
          : 'boss_titan';
      const spr = upsertSprite('boss_titan', bossTexKey, iso.x, iso.y + 5, 74, 0.94);
      if (spr) spr.setVisible(true);

      // Thin HP bar sitting just above the standing figure, strictly no wider than the tile (62px < 104px tile width)
      const barW = 62;
      const barH = 5;
      const bx = iso.x - barW / 2;
      const by = iso.y - 80;
      const pct = Math.max(0, Math.min(1, state.beast.health / Math.max(1, state.beast.maxHealth)));
      this.tokenGfx.fillStyle(0x160a0d, 0.92);
      this.tokenGfx.fillRect(bx - 1, by - 1, barW + 2, barH + 2);
      this.tokenGfx.fillStyle(0xc93b32, 1);
      this.tokenGfx.fillRect(bx, by, Math.round(barW * pct), barH);
      this.tokenGfx.lineStyle(1, 0xe6b95c, 0.85);
      this.tokenGfx.strokeRect(bx - 1, by - 1, barW + 2, barH + 2);

      // Phase 3G: Thin amber Stagger Gauge right beneath the Boss HP bar + Fury ember pips!
      if (state.chapterMode && (state.beast.staggerThreshold ?? 0) > 0) {
        const sThresh = Math.max(1, state.beast.staggerThreshold ?? 6);
        const sProg = Math.max(0, Math.min(sThresh, state.beast.staggerProgress ?? 0));
        const sPct = sProg / sThresh;
        const sy = by + barH + 3;
        const sBarH = 3.5;
        this.tokenGfx.fillStyle(0x120f08, 0.9);
        this.tokenGfx.fillRect(bx - 1, sy - 0.5, barW + 2, sBarH + 1);
        this.tokenGfx.fillStyle(state.beast.staggered ? 0xffe885 : 0xe8a838, 1);
        this.tokenGfx.fillRect(bx, sy, Math.round(barW * (state.beast.staggered ? 1 : sPct)), sBarH);
        this.tokenGfx.lineStyle(0.8, 0x8f7342, 0.8);
        this.tokenGfx.strokeRect(bx - 1, sy - 0.5, barW + 2, sBarH + 1);

        const fury = state.beast.furyStacks ?? 0;
        for (let fi = 0; fi < fury; fi++) {
          const fx = bx + barW + 6 + fi * 6;
          const fy = by + 3;
          this.tokenGfx.fillStyle(0xff6b2b, 1);
          this.tokenGfx.fillCircle(fx, fy, 2.6);
          this.tokenGfx.lineStyle(0.8, 0xffe5b8, 0.9);
          this.tokenGfx.strokeCircle(fx, fy, 2.6);
        }
      }
    }

    // Companion Pet
    if (state.pet) {
      const pet = state.pet;
      const petTile = state.tiles[coordKey(pet.position)];
      const iso = this.project(pet.position.x, pet.position.y, petTile?.revealed ? petTile.height : 0);
      const sameAsOwner = state.explorers.some(
        (e) => e.id === pet.ownerId && e.position.x === pet.position.x && e.position.y === pet.position.y
      );
      const px = iso.x + (sameAsOwner ? 24 : 0);
      const py = iso.y + (sameAsOwner ? 8 : 2);

      if (!pet.knockedOut) {
        this.tokenGfx.fillStyle(0xf2a649, 0.24);
        this.tokenGfx.fillEllipse(px, py + 3, 34, 16);
      }
      this.tokenGfx.fillStyle(0x05060c, 0.5);
      this.tokenGfx.fillEllipse(px, py + 4, 22, 10);

      const bodyColor = pet.knockedOut ? 0x5c5752 : 0xc47335;
      const trimColor = pet.knockedOut ? 0x8a847d : 0xffd17a;
      this.tokenGfx.fillStyle(bodyColor, pet.knockedOut ? 0.65 : 1);
      this.tokenGfx.fillEllipse(px, py - 8, 20, 13);
      this.tokenGfx.fillCircle(px + 6, py - 15, 7);
      this.tokenGfx.fillTriangle(px + 2, py - 20, px + 5, py - 27, px + 8, py - 20);
      this.tokenGfx.fillTriangle(px + 7, py - 20, px + 10, py - 26, px + 12, py - 19);
      this.tokenGfx.fillStyle(trimColor, pet.knockedOut ? 0.45 : 0.95);
      this.tokenGfx.fillCircle(px - 10, py - 12, 4.5);
      this.tokenGfx.fillStyle(0xfff5cc, pet.knockedOut ? 0.35 : 1);
      this.tokenGfx.fillCircle(px + 8, py - 16, 1.4);
    }

    // Explorers (always show Name + HP label >= 14px!)
    const buckets = new Map<string, typeof state.explorers>();
    for (const exp of state.explorers) {
      const k = coordKey(exp.position);
      const list = buckets.get(k) ?? [];
      list.push(exp);
      buckets.set(k, list);
    }

    for (const exp of state.explorers) {
      const k = coordKey(exp.position);
      const group = buckets.get(k) ?? [exp];
      const idx = group.indexOf(exp);
      const tile = state.tiles[k];
      const iso = this.project(exp.position.x, exp.position.y, tile?.revealed ? tile.height : 0);
      const ox = group.length > 1 ? (idx - (group.length - 1) / 2) * 26 : 0;
      const oy = group.length > 1 ? (idx % 2 === 0 ? -5 : 5) : 0;
      const x = iso.x + ox;
      const y = iso.y + oy;
      const isAct = active?.id === exp.id && state.status === 'active';
      const accent = hexToInt(exp.accentColor);

      if (!exp.knockedOut) {
        const layers = isAct
          ? [
              { rx: 36, ry: 18, a: 0.16 },
              { rx: 26, ry: 13, a: 0.24 },
              { rx: 17, ry: 8.5, a: 0.34 }
            ]
          : [
              { rx: 25, ry: 12.5, a: 0.1 },
              { rx: 15, ry: 7.5, a: 0.18 }
            ];
        for (const l of layers) {
          this.tokenGfx.fillStyle(accent, l.a);
          this.tokenGfx.fillEllipse(x, y + 3, l.rx * 2, l.ry * 2);
        }
        if (isAct) {
          this.tokenGfx.fillStyle(0xf2c96b, 0.18);
          this.tokenGfx.fillEllipse(x, y + 3, 46, 22);
        }
      }

      this.tokenGfx.fillStyle(0x05060c, 0.54);
      this.tokenGfx.fillEllipse(x, y + 5, 32, 14);

      const texKey = `char_${exp.spriteId}`;
      const spr = upsertSprite(`exp_${exp.id}`, texKey, x, y + 5, 68, 0.92);
      if (spr) {
        if (exp.knockedOut) {
          spr.setAlpha(0.42);
        } else {
          spr.setAlpha(1);
          spr.clearTint();
        }
      }
    }

    for (const [id, spr] of this.entitySprites.entries()) {
      if (!usedSpriteIds.has(id)) {
        spr.destroy();
        this.entitySprites.delete(id);
      }
    }
    this.entityLayer.sort('depth');
  }

  /** Picks the front-most isometric tile under world point (wx, wy), honoring continuous 360-deg rotation and elevation. */
  private pickTileAt(wx: number, wy: number): TileState | null {
    if (!this.state) return null;
    const angleRad = this.getAngleRad();
    const frontToBack = Object.values(this.state.tiles).sort(
      (a, b) => this.tileDepth(b.x, b.y) - this.tileDepth(a.x, a.y)
    );
    for (const tile of frontToBack) {
      const h = tile.revealed ? tile.height : 0;
      if (pointInRotatedTile(wx, wy, tile.x, tile.y, h, this.state.width, this.state.height, angleRad)) {
        return tile;
      }
    }
    const flat = isoToFlatGrid(wx, wy, this.state.width, this.state.height, 0, angleRad);
    return this.state.tiles[coordKey(flat)] ?? null;
  }

  /** Programmatic hover helper for verifying boss range outlines and hover tooltips cleanly. */
  public setHoveredCoordForTest(coord: Coord | null): HoverPayload | null {
    if (!this.state || !this.content || !coord) {
      this.hoveredCoord = null;
      this.redrawHighlights();
      this.redrawTokensAndLabels();
      this.callbacks.onHover(null);
      return null;
    }
    const tile = this.state.tiles[coordKey(coord)];
    if (!tile) return null;
    this.hoveredCoord = { x: tile.x, y: tile.y };
    this.redrawHighlights();
    this.redrawTokensAndLabels();
    const pos = this.getTileScreenPosition(coord);
    const payload = this.buildHoverPayload(tile, pos?.x ?? 600, pos?.y ?? 400);
    this.callbacks.onHover(payload);
    return payload;
  }

  /** Phase 3B (Section 3): Concise hover tooltips for Boss, Explorer, Telegraphed tile, and Structure (name only). */
  private buildHoverPayload(tile: TileState, clientX: number, clientY: number): HoverPayload | null {
    if (!this.state || !this.content) return null;

    // 1. Boss on tile: name, HP, Speed, Range, Hits, and mechanic in one line!
    if (
      this.state.beast.awakened &&
      !this.state.beast.hiddenByShadow &&
      this.state.beast.health > 0 &&
      this.state.beast.position.x === tile.x &&
      this.state.beast.position.y === tile.y
    ) {
      const bossDef = this.state.beast.bossId ? this.content.bosses.bosses.get(this.state.beast.bossId) : undefined;
      const spd = this.state.beast.moveSteps ?? bossDef?.moveSteps ?? this.content.beast.moveSteps;
      const rng = this.state.beast.attackRange ?? bossDef?.attackRange ?? 1;
      const roarRng = this.state.beast.roarRange ?? bossDef?.roarRange;
      const rangeStr = roarRng ? `${rng} (Roar ${roarRng})` : `${rng}`;
      const mechanicLine = this.state.beast.mechanicSummary ?? bossDef?.mechanicSummary ?? 'Guards its lair.';
      const staggerLine = this.state.chapterMode
        ? `Stagger ${this.state.beast.staggerProgress ?? 0}/${this.state.beast.staggerThreshold ?? 6}${(this.state.beast.furyStacks ?? 0) > 0 ? ` | Fury ${this.state.beast.furyStacks}/2 (+${this.state.beast.furyStacks} dmg${(this.state.beast.furyStacks ?? 0) >= 2 ? ', +1 spd' : ''})` : ''}`
        : null;
      return {
        title: this.state.beast.name,
        lines: [
          `HP ${this.state.beast.health}/${this.state.beast.maxHealth} | Speed ${spd} | Range ${rangeStr} | Hits ${this.state.beast.attack}`,
          ...(staggerLine ? [staggerLine] : []),
          mechanicLine
        ],
        clientX,
        clientY
      };
    }

    // 1b. Small Monster on tile: name, HP, Speed, Range, Hits (Phase 3D hover-only!)
    const mob = this.state.monsters.find((m) => !m.hidden && m.position.x === tile.x && m.position.y === tile.y);
    if (mob) {
      return {
        title: mob.name,
        lines: [
          `HP ${mob.health}/${mob.maxHealth} | Speed ${mob.moveSteps ?? 1} | Range ${mob.attackRange ?? 1} | Hits ${mob.attack}`,
          this.selectedMonsterId === mob.id ? 'Range pinned (click again to hide)' : 'Click to pin range outline'
        ],
        clientX,
        clientY
      };
    }

    // 2. Explorer on tile: name, HP, Speed, Arcs (+ telegraph warning if standing on a red telegraphed tile!)
    const exp = this.state.explorers.find((e) => e.position.x === tile.x && e.position.y === tile.y);
    if (exp) {
      const lines = [`HP ${exp.health}/${exp.maxHealth} | Speed ${exp.speedRemaining} | Arcs ${exp.arcs}`];
      const inDangerZone =
        (this.state.beast.telegraphedZone ?? []).some((zc) => zc.x === tile.x && zc.y === tile.y) ||
        (this.state.beast.telegraphedTarget &&
          this.state.beast.telegraphedTarget.x === tile.x &&
          this.state.beast.telegraphedTarget.y === tile.y);
      if (inDangerZone) {
        lines.push(`${this.state.beast.name} telegraph: ${this.state.beast.telegraphedDamage} damage`);
      }
      for (const tm of this.state.monsters) {
        if (!tm.hidden && tm.telegraphedTarget && tm.telegraphedTarget.x === tile.x && tm.telegraphedTarget.y === tile.y) {
          lines.push(`${tm.name} telegraph: ${tm.telegraphedDamage ?? tm.attack} damage`);
        }
      }
      return { title: exp.name, lines, clientX, clientY };
    }

    // 3. Telegraphed tile (Boss or Small Monster): attacker's name and damage!
    if (
      this.state.beast.telegraphedTarget &&
      this.state.beast.telegraphedTarget.x === tile.x &&
      this.state.beast.telegraphedTarget.y === tile.y &&
      this.state.beast.telegraphedDamage > 0
    ) {
      return {
        title: this.state.beast.name,
        lines: [`Telegraphed attack: ${this.state.beast.telegraphedDamage} damage`],
        clientX,
        clientY
      };
    }
    const teleMob = this.state.monsters.find(
      (m) => !m.hidden && m.telegraphedTarget && m.telegraphedTarget.x === tile.x && m.telegraphedTarget.y === tile.y
    );
    if (teleMob) {
      return {
        title: teleMob.name,
        lines: [`Telegraphed attack: ${teleMob.telegraphedDamage ?? teleMob.attack} damage`],
        clientX,
        clientY
      };
    }

    // 4. Companion Pet on tile
    if (this.state.pet && this.state.pet.position.x === tile.x && this.state.pet.position.y === tile.y) {
      return {
        title: this.state.pet.name,
        lines: [this.state.pet.knockedOut ? 'Knocked Out' : `HP ${this.state.pet.health}/${this.state.pet.maxHealth}`],
        clientX,
        clientY
      };
    }

    // 5. Structure on revealed tile: name ONLY!
    if (tile.revealed) {
      if (tile.isCamp) {
        return { title: 'Entrance', lines: [], clientX, clientY };
      }
      const structNames: Record<string, string> = {
        healing_spring: 'Healing Spring',
        watchtower: 'Watchtower',
        pet_den: 'Pet Den',
        market: 'Market',
        shrine: 'Ancient Shrine',
        altar: 'Hollow Altar',
        well: 'Ancient Well',
        camp_outpost: 'Camp Outpost'
      };
      if (tile.feature && structNames[tile.feature]) {
        return { title: structNames[tile.feature], lines: [], clientX, clientY };
      }
    }

    // 6. Active Move / Scout cost feedback on hovered tile
    const active = getActiveExplorer(this.state);
    if (this.mode.kind === 'scout' && !tile.revealed) {
      return {
        title: 'Scout Tile',
        lines: [`Cost: 1 Arc (${(this.state.scoutingMax ?? 6) - (this.state.scoutingUsed ?? 0)} left)`],
        clientX,
        clientY
      };
    }
    if (this.mode.kind === 'move' && active && !active.knockedOut) {
      const reachable = getReachableTiles(this.state, active.id, this.content);
      const reachInfo = reachable.get(tile.key);
      if (reachInfo) {
        return {
          title: tile.revealed ? (this.content.biomes.get(tile.biome as any)?.name ?? 'Tile') : 'Unexplored Tile',
          lines: [`Move cost: ${reachInfo.cost} of ${active.speedRemaining}`],
          clientX,
          clientY
        };
      }
    }

    return null;
  }

  private handleHover(pointer: Phaser.Input.Pointer): void {
    if (!this.state || !this.content || this.viewMode !== 'table') {
      this.callbacks.onHover(null);
      return;
    }
    const wp = this.cameras.main.getWorldPoint(pointer.x, pointer.y);
    const tile = this.pickTileAt(wp.x, wp.y);

    if (!tile) {
      if (this.hoveredCoord) {
        this.hoveredCoord = null;
        this.redrawHighlights();
        this.redrawTokensAndLabels();
      }
      this.callbacks.onHover(null);
      return;
    }

    if (!this.hoveredCoord || this.hoveredCoord.x !== tile.x || this.hoveredCoord.y !== tile.y) {
      this.hoveredCoord = { x: tile.x, y: tile.y };
      this.redrawHighlights();
      this.redrawTokensAndLabels();
    }

    const rect = this.game.canvas.getBoundingClientRect();
    const payload = this.buildHoverPayload(tile, rect.left + pointer.x, rect.top + pointer.y);
    this.callbacks.onHover(payload);
  }

  private handleClick(pointer: Phaser.Input.Pointer): void {
    if (!this.state || !this.content || (this.viewMode !== 'table' && this.viewMode !== 'room')) return;
    const wp = this.cameras.main.getWorldPoint(pointer.x, pointer.y);
    const tile = this.pickTileAt(wp.x, wp.y);
    if (!tile) {
      if (this.viewMode === 'table') {
        this.selectedCoord = null;
        this.selectedMonsterId = null;
        this.callbacks.onSelectTile(null);
        this.redrawHighlights();
        this.redrawTokensAndLabels();
      }
      return;
    }

    // Preview Table mode: clicks choose a valid start tile OR mark the gold scout target!
    if (this.isPreviewMode) {
      this.callbacks.onPreviewTileClick?.({ x: tile.x, y: tile.y });
      return;
    }

    this.selectedCoord = { x: tile.x, y: tile.y };
    this.callbacks.onSelectTile(this.selectedCoord);
    if (this.viewMode !== 'table') {
      this.redrawHighlights();
      this.redrawTokensAndLabels();
      return;
    }

    // Phase 3D Addition (Monster Range Visible): in default move mode, clicking a monster pins/unpins its range outline!
    if (this.mode.kind === 'move') {
      const clickedMon = this.state.monsters.find(
        (m) => !m.hidden && m.position.x === tile.x && m.position.y === tile.y
      );
      if (clickedMon) {
        this.selectedMonsterId = this.selectedMonsterId === clickedMon.id ? null : clickedMon.id;
        this.redrawHighlights();
        this.redrawTokensAndLabels();
        return;
      }
      if (this.selectedMonsterId) {
        this.selectedMonsterId = null;
      }
    }
    this.redrawHighlights();
    this.redrawTokensAndLabels();

    if (this.mode.kind === 'basic_strike' || this.mode.kind === 'card') {
      const cardDef = this.mode.kind === 'card' ? this.content.cards.get(this.mode.cardId) : undefined;
      if (cardDef?.targeting === 'self_or_adjacent_ally' || cardDef?.targeting === 'adjacent_ally') {
        const active = getActiveExplorer(this.state);
        const ally = this.state.explorers.find(
          (e) =>
            e.position.x === tile.x &&
            e.position.y === tile.y &&
            (cardDef.targeting !== 'adjacent_ally' || e.id !== active.id)
        );
        if (ally) {
          this.callbacks.onTargetAllyClick(ally.id);
          return;
        }
      } else if (cardDef?.targeting === 'adjacent_tile') {
        this.callbacks.onTileClick({ x: tile.x, y: tile.y });
        return;
      } else {
        if (
          this.state.beast.awakened &&
          !this.state.beast.hiddenByShadow &&
          this.state.beast.health > 0 &&
          this.state.beast.position.x === tile.x &&
          this.state.beast.position.y === tile.y
        ) {
          this.callbacks.onTargetEnemyClick({ targetBeast: true });
          return;
        }
        if (
          this.state.monsterNest &&
          !this.state.monsterNest.destroyed &&
          this.state.monsterNest.position.x === tile.x &&
          this.state.monsterNest.position.y === tile.y
        ) {
          this.callbacks.onTargetEnemyClick({ targetNest: true });
          return;
        }
        const mon = this.state.monsters.find((m) => !m.hidden && m.position.x === tile.x && m.position.y === tile.y);
        if (mon) {
          this.callbacks.onTargetEnemyClick({ monsterId: mon.id });
          return;
        }
      }
    }

    this.callbacks.onTileClick({ x: tile.x, y: tile.y });
  }
}
