// Hollowhearth Isometric World Board Scene:
// - Full region layout, biome boundaries, natural transitions, 4+ multi-tile ground surfaces per biome,
//   multi-tile walkable structures (with roof fade when entered), and visible location icon badges from start
// - Fog hides ONLY unexplored contents (monsters, hidden dangers, crystals, dropped items)
// - Strict cardinal grid-edge movement limited by character Speed, reachable highlights, terrain-hugging dotted route
// - Soft accent-colored ground light pools under characters (NO rings or ellipses), zero idle bobbing
// - Non-overlapping screen-space name plates with clean "Name (Bot)" formatting
// - Queued melee / ranged / magic / Stone Strike attack animations (0.65-0.85s) + 0.1s white hit flash + floating numbers

import Phaser from 'phaser';
import type { ApiContent, ProjectedGameView, ProjectedPlayer, ProjectedTile, ToolMode } from './types';

const TILE_W = 240;
const TILE_H = 120;
const WORLD_CANVAS_W = 3400;
const WORLD_CANVAS_H = 1900;
const WORLD_ORIGIN_X = WORLD_CANVAS_W / 2;
const WORLD_ORIGIN_Y = WORLD_CANVAS_H / 2;

const BIOME_CB_SYMBOL: Record<string, string> = {
  campsite: '☀',
  frozen_span: '❄',
  overgrown_terraces: '♣',
  lava_depths: '▲',
  desert_sands: '◆',
  sunken_ruins: '≈'
};

const ROLE_ICONS: Record<string, string> = {
  aldric_goldvane: '🛡',
  kestrel_ravenshade: '🗡',
  seraphine_bladewind: '⚔',
  dorvan_stonefist: '✊',
  brenna_emberleaf: '🌿',
  corin_thornwood: '🏹'
};

const LOCATION_ICONS: Record<string, string> = {
  campsite: '🔥',
  healing_shrine: '✚',
  market: '⚖',
  watchtower: '👁',
  crystal_mine: '💎',
  scriptorium: '📖'
};

const ACTIVE_CHAR_IDS = [
  'aldric_goldvane',
  'kestrel_ravenshade',
  'seraphine_bladewind',
  'dorvan_stonefist',
  'brenna_emberleaf',
  'corin_thornwood'
];

const WORLD_TEXTURES: Record<string, string> = {
  unexplored: '/assets/worlds/unexplored.jpg',
  campsite: '/assets/worlds/campsite.jpg',
  sunken_ruins: '/assets/worlds/sunken_ruins.jpg',
  overgrown_terraces: '/assets/worlds/overgrown_terraces.jpg',
  frozen_span: '/assets/worlds/frozen_span.jpg',
  lava_depths: '/assets/worlds/lava_depths.jpg',
  desert_sands: '/assets/worlds/desert_sands.jpg',
  boss_territory: '/assets/worlds/boss_territory.jpg'
};

const BIOME_SKIRT: Record<string, { left: string; right: string; rim: string }> = {
  campsite: { left: '#4c3a2b', right: '#33261c', rim: 'rgba(232, 193, 112, 0.28)' },
  sunken_ruins: { left: '#34423b', right: '#222d27', rim: 'rgba(130, 158, 142, 0.24)' },
  overgrown_terraces: { left: '#49543c', right: '#323a29', rim: 'rgba(154, 178, 116, 0.24)' },
  frozen_span: { left: '#4e6f82', right: '#324c5c', rim: 'rgba(196, 224, 238, 0.30)' },
  lava_depths: { left: '#2c2532', right: '#1d1822', rim: 'rgba(255, 112, 38, 0.44)' },
  desert_sands: { left: '#7d6442', right: '#5b472d', rim: 'rgba(220, 192, 140, 0.26)' },
  boss_territory: { left: '#272c3d', right: '#1a1e2b', rim: 'rgba(128, 154, 192, 0.28)' }
};

const PROP_ASSETS: Record<string, string> = {
  prop_crystal: '/assets/props/crystal_cluster.png',
  prop_artifact_helm: '/assets/props/artifact_helm.png',
  bld_barricade: '/assets/props/bld_barricade.png',
  bld_forge_pit: '/assets/props/bld_forge_pit.png',
  bld_hearth_turret: '/assets/props/bld_hearth_turret.png',
  bld_ice_wall: '/assets/props/bld_ice_wall.png',
  loc_campsite: '/assets/props/loc_campsite.png',
  loc_healing_shrine: '/assets/props/loc_healing_shrine.png',
  loc_market: '/assets/props/loc_market.png',
  loc_crystal_mine: '/assets/props/loc_crystal_mine.png',
  mob_sunken_ruins: '/assets/props/mob_sunken_ruins.png',
  mob_frozen_span: '/assets/props/mob_frozen_span.png',
  mob_lava_depths: '/assets/props/mob_lava_depths.png',
  mob_overgrown_terraces: '/assets/props/mob_overgrown_terraces.png',
  mob_desert_sands: '/assets/props/mob_desert_sands.png',
  mob_fallen: '/assets/props/mob_fallen.png'
};

function buildingTextureKey(buildingId: string): string {
  switch (buildingId) {
    case 'hearth_turret':
      return 'bld_hearth_turret';
    case 'lookout':
      return 'bld_barricade';
    case 'forge_pit':
      return 'bld_forge_pit';
    case 'ice_wall':
      return 'bld_ice_wall';
    default:
      return 'bld_barricade';
  }
}

function monsterTextureKey(mob: { biome?: string; isFallen?: boolean }): string {
  if (mob.isFallen) return 'mob_fallen';
  const key = `mob_${mob.biome ?? 'sunken_ruins'}`;
  return PROP_ASSETS[key] ? key : 'mob_sunken_ruins';
}

function titleCase(str: string): string {
  return str
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function hexToInt(hex: string | undefined, fallback = 0xd4a04a): number {
  if (!hex) return fallback;
  const clean = hex.replace('#', '');
  const n = Number.parseInt(clean, 16);
  return Number.isFinite(n) ? n : fallback;
}

export interface ScreenNamePlate {
  id: string;
  shortName: string;
  fullName: string;
  isBot: boolean;
  roleIcon: string;
  health: number;
  maxHealth: number;
  isActive: boolean;
  isSelf: boolean;
  x: number;
  y: number;
}

export interface AttackAnimSpec {
  fromPos: { x: number; y: number } | null;
  toPos: { x: number; y: number };
  targetEntityKey?: string;
  attackStyle: 'melee' | 'ranged' | 'magic' | 'stone_strike';
  damageType: string;
  damage: number;
  weaknessHit?: boolean;
  blocked?: boolean;
}

export interface BoardCallbacks {
  onTileClick: (x: number, y: number, tileExplored: boolean) => void;
  onMovePath?: (steps: Array<{ x: number; y: number }>) => void;
  onMonsterClick: (monsterId: string, x: number, y: number) => void;
  onBossClick: (x: number, y: number) => void;
  onPlayerClick: (playerId: string) => void;
  onHoverInfo: (info: { title: string; lines: string[]; clientX: number; clientY: number } | null) => void;
  onNamePlates?: (plates: ScreenNamePlate[]) => void;
}

interface SmoothPos {
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  startTime: number;
  duration: number;
}

export class HollowhearthBoardScene extends Phaser.Scene {
  private content: ApiContent | null = null;
  private view: ProjectedGameView | null = null;
  private toolMode: ToolMode = { kind: 'move' };
  private colorBlindMode = false;
  private reduceMotion = false;
  private callbacks: BoardCallbacks;
  private assetsReady = false;

  private floorCanvasTex: Phaser.Textures.CanvasTexture | null = null;
  private floorImage: Phaser.GameObjects.Image | null = null;
  private glowGfx!: Phaser.GameObjects.Graphics;
  private propGfx!: Phaser.GameObjects.Graphics;
  private propSpriteLayer!: Phaser.GameObjects.Container;
  private entityLayer!: Phaser.GameObjects.Container;
  private structureRoofGfx!: Phaser.GameObjects.Graphics;
  private overlayGfx!: Phaser.GameObjects.Graphics;
  private fxLayer!: Phaser.GameObjects.Container;

  private propSprites = new Map<string, Phaser.GameObjects.Image>();
  private entitySprites = new Map<string, Phaser.GameObjects.Image>();
  private badgeObjects: Phaser.GameObjects.GameObject[] = [];
  private ghostSprite: Phaser.GameObjects.Image | null = null;

  private smoothPositions = new Map<string, SmoothPos>();
  private lastGridCoords = new Map<string, { x: number; y: number }>();
  private lastFloorSignature = '';
  private lastActivePlayerId: string | null = null;
  private hoveredTile: { x: number; y: number } | null = null;
  private selectedTile: { x: number; y: number } | null = null;
  private reachablePaths = new Map<string, Array<{ x: number; y: number }>>();

  private animQueue: AttackAnimSpec[] = [];
  private animPlaying = false;

  private isDraggingCamera = false;
  private dragStart = { x: 0, y: 0 };
  private camDragStart = { x: 0, y: 0 };
  private dragMoved = false;
  private lastClickTime = 0;

  private worldBounds = { minX: -900, maxX: 900, minY: -560, maxY: 560 };

  constructor(callbacks: BoardCallbacks) {
    super('HollowhearthBoard');
    this.callbacks = callbacks;
  }

  public preload(): void {
    for (const [key, url] of Object.entries(WORLD_TEXTURES)) {
      this.load.image(`world_${key}`, url);
    }
    for (const cid of ACTIVE_CHAR_IDS) {
      this.load.image(`char_${cid}`, `/assets/chars/${cid}.png`);
    }
    this.load.image('boss_titan', '/assets/boss_titan.png');
    for (const [key, url] of Object.entries(PROP_ASSETS)) {
      this.load.image(key, url);
    }
  }

  public create(): void {
    this.cameras.main.setBackgroundColor('#0c1020');

    this.floorCanvasTex = this.textures.createCanvas('hh_world_floor', WORLD_CANVAS_W, WORLD_CANVAS_H);
    if (this.floorCanvasTex) {
      this.floorImage = this.add
        .image(0, 0, 'hh_world_floor')
        .setOrigin(0.5, 0.5)
        .setDepth(1);
    }

    this.glowGfx = this.add.graphics().setDepth(2);
    this.propGfx = this.add.graphics().setDepth(3);
    this.propSpriteLayer = this.add.container(0, 0).setDepth(4);
    this.entityLayer = this.add.container(0, 0).setDepth(6);
    this.structureRoofGfx = this.add.graphics().setDepth(7);
    this.overlayGfx = this.add.graphics().setDepth(8);
    this.fxLayer = this.add.container(0, 0).setDepth(10);

    const fitZoom = Math.min(this.scale.width / 1280, this.scale.height / 760);
    this.cameras.main.setZoom(Phaser.Math.Clamp(fitZoom * 0.92, 0.62, 1.0));
    this.cameras.main.centerOn(0, 0);

    this.input.on('pointerdown', (pointer: Phaser.Input.Pointer) => {
      if (pointer.rightButtonDown() || pointer.middleButtonDown() || pointer.leftButtonDown()) {
        this.isDraggingCamera = true;
        this.dragMoved = false;
        this.dragStart = { x: pointer.x, y: pointer.y };
        this.camDragStart = { x: this.cameras.main.scrollX, y: this.cameras.main.scrollY };
      }
    });

    this.input.on('pointermove', (pointer: Phaser.Input.Pointer) => {
      if (this.isDraggingCamera && pointer.isDown) {
        const dx = pointer.x - this.dragStart.x;
        const dy = pointer.y - this.dragStart.y;
        if (Math.hypot(dx, dy) > 8) {
          this.dragMoved = true;
          this.cameras.main.scrollX = this.camDragStart.x - dx / this.cameras.main.zoom;
          this.cameras.main.scrollY = this.camDragStart.y - dy / this.cameras.main.zoom;
          this.clampCamera();
        }
      }
      this.updateHover(pointer);
    });

    this.input.on('pointerup', (pointer: Phaser.Input.Pointer) => {
      const wasDrag = this.dragMoved;
      this.isDraggingCamera = false;
      this.dragMoved = false;
      if (!wasDrag && pointer.leftButtonReleased()) {
        const now = performance.now();
        if (now - this.lastClickTime < 310) {
          this.lastClickTime = 0;
          this.recenterOnActive();
          return;
        }
        this.lastClickTime = now;
        this.handlePointerClick(pointer);
      }
    });

    this.input.on('wheel', (_p: unknown, _objs: unknown, _dx: number, deltaY: number) => {
      const cam = this.cameras.main;
      const next = Phaser.Math.Clamp(cam.zoom - deltaY * 0.00055, 0.45, 1.35);
      cam.setZoom(next);
      this.clampCamera();
    });

    this.assetsReady = true;
    if (this.view) {
      this.redrawAll();
      this.recenterOnActive(true);
    }
  }

  public update(): void {
    if (!this.assetsReady || !this.view) return;
    const now = performance.now();
    let movingAny = false;

    for (const [id, anim] of this.smoothPositions.entries()) {
      const spr = this.entitySprites.get(id);
      if (!spr) {
        this.smoothPositions.delete(id);
        continue;
      }
      const t = Math.min(1, (now - anim.startTime) / anim.duration);
      const ease = 1 - Math.pow(1 - t, 3);
      const nx = anim.fromX + (anim.toX - anim.fromX) * ease;
      const ny = anim.fromY + (anim.toY - anim.fromY) * ease;
      // Walking lift plays ONLY during active move transition (Addendum G: zero idle bobbing!)
      const stepArc = this.reduceMotion ? 0 : Math.sin(t * Math.PI) * 9;
      spr.setPosition(nx, ny - stepArc);
      spr.setDepth(Math.round(ny + 2000));
      movingAny = true;
      if (t >= 1) {
        spr.setPosition(anim.toX, anim.toY);
        this.smoothPositions.delete(id);
      }
    }

    if (movingAny) {
      this.redrawGroundGlows();
    }

    this.emitNamePlates();
  }

  public setData(
    content: ApiContent,
    view: ProjectedGameView | null,
    toolMode: ToolMode,
    colorBlindMode: boolean,
    reduceMotion = false
  ): void {
    const prevActive = this.lastActivePlayerId;
    this.content = content;
    this.view = view;
    this.toolMode = toolMode;
    this.colorBlindMode = colorBlindMode;
    this.reduceMotion = reduceMotion;

    if (this.assetsReady) {
      this.computeReachablePaths();
      this.redrawAll();
      if (view && view.activePlayerId !== prevActive) {
        this.lastActivePlayerId = view.activePlayerId;
        this.recenterOnActive(false);
      }
    }
  }

  public recenterOnActive(instant = false): void {
    if (!this.view || !this.cameras?.main) return;
    const active =
      this.view.players.find((p) => p.id === this.view!.activePlayerId && !p.eliminated) ??
      this.view.players.find((p) => p.id === this.view!.viewerId);
    if (!active) return;
    const iso = this.gridToIso(active.position.x, active.position.y);
    if (instant || this.reduceMotion) {
      this.cameras.main.centerOn(iso.x, iso.y - 10);
      this.clampCamera();
    } else {
      this.cameras.main.pan(iso.x, iso.y - 10, 380, 'Sine.easeOut', true);
    }
  }

  public screenToTile(clientX: number, clientY: number): { x: number; y: number } | null {
    if (!this.cameras?.main) return null;
    const rect = this.game.canvas.getBoundingClientRect();
    const worldPoint = this.cameras.main.getWorldPoint(clientX - rect.left, clientY - rect.top);
    return this.isoToGrid(worldPoint.x, worldPoint.y);
  }

  public playAttackAnimation(spec: AttackAnimSpec): void {
    this.animQueue.push(spec);
    if (!this.animPlaying) {
      this.runNextAttackAnim();
    }
  }

  public showSpeedPopup(pos: { x: number; y: number }, delta: number, reason?: string): void {
    if (!this.assetsReady) return;
    const iso = this.gridToIso(pos.x, pos.y);
    const col = delta >= 0 ? '#4fd1c5' : '#f08c65';
    const label = `${delta >= 0 ? '+' : ''}${delta} Speed${reason ? ` (${reason})` : ''}`;
    this.spawnFloatingText(iso.x, iso.y - 76, label, col, 15);
  }

  public triggerMajorEffect(
    kind: 'shake' | 'flash' | 'combat',
    pos?: { x: number; y: number },
    label?: string,
    color = '#ffe08a'
  ): void {
    if (!this.assetsReady) return;
    if (kind === 'shake' && !this.reduceMotion) {
      this.cameras.main.shake(200, 0.004);
    } else if (kind === 'flash' && !this.reduceMotion) {
      this.cameras.main.flash(240, 220, 75, 45);
    } else if (kind === 'combat' && pos && label) {
      const iso = this.gridToIso(pos.x, pos.y);
      this.spawnFloatingText(iso.x, iso.y - 68, label, color, 20);
    }
  }

  private runNextAttackAnim(): void {
    if (this.animQueue.length === 0) {
      this.animPlaying = false;
      return;
    }
    this.animPlaying = true;
    const spec = this.animQueue.shift()!;
    const toIso = this.gridToIso(spec.toPos.x, spec.toPos.y);
    const fromIso = spec.fromPos
      ? this.gridToIso(spec.fromPos.x, spec.fromPos.y)
      : { x: toIso.x - 40, y: toIso.y - 30 };

    const duration = this.reduceMotion ? 260 : spec.attackStyle === 'stone_strike' ? 780 : 660;
    const elemCol = this.elementColorHex(spec.damageType);

    if (spec.attackStyle === 'melee') {
      // Curved gleaming weapon slash arc + hit spark
      const g = this.add.graphics().setDepth(12);
      this.fxLayer.add(g);
      const startAngle = Math.atan2(toIso.y - fromIso.y, toIso.x - fromIso.x) - 0.9;
      this.tweens.addCounter({
        from: 0,
        to: 1,
        duration: Math.round(duration * 0.45),
        ease: 'Cubic.easeOut',
        onUpdate: (tw) => {
          const p = tw.getValue() ?? 0;
          g.clear();
          g.lineStyle(6, elemCol, 0.92 * (1 - p * 0.35));
          g.beginPath();
          g.arc(toIso.x, toIso.y - 32, 46, startAngle, startAngle + p * 1.9, false);
          g.strokePath();
          g.lineStyle(2.5, 0xffffff, 0.9 * (1 - p * 0.4));
          g.beginPath();
          g.arc(toIso.x, toIso.y - 32, 42, startAngle, startAngle + p * 1.9, false);
          g.strokePath();
        },
        onComplete: () => {
          this.spawnHitBurst(toIso.x, toIso.y - 34, elemCol, 1.0);
          this.applyHitFeedback(spec, toIso);
          g.destroy();
        }
      });
    } else if (spec.attackStyle === 'ranged') {
      // Visible projectile flying from attacker to target
      const proj = this.add.graphics().setDepth(12);
      this.fxLayer.add(proj);
      const ang = Math.atan2(toIso.y - fromIso.y, toIso.x - fromIso.x);
      this.tweens.addCounter({
        from: 0,
        to: 1,
        duration: Math.round(duration * 0.48),
        ease: 'Quad.easeIn',
        onUpdate: (tw) => {
          const p = tw.getValue() ?? 0;
          const cx = Phaser.Math.Linear(fromIso.x, toIso.x, p);
          const cy = Phaser.Math.Linear(fromIso.y - 36, toIso.y - 34, p) - Math.sin(p * Math.PI) * 18;
          proj.clear();
          proj.lineStyle(3.5, 0xf2c96b, 0.95);
          proj.lineBetween(cx - Math.cos(ang) * 24, cy - Math.sin(ang) * 24, cx + Math.cos(ang) * 10, cy + Math.sin(ang) * 10);
          proj.fillStyle(0xffffff, 1);
          proj.fillCircle(cx + Math.cos(ang) * 10, cy + Math.sin(ang) * 10, 4);
        },
        onComplete: () => {
          proj.destroy();
          this.spawnHitBurst(toIso.x, toIso.y - 34, 0xf2c96b, 0.95);
          this.applyHitFeedback(spec, toIso);
        }
      });
    } else if (spec.attackStyle === 'stone_strike') {
      // Heavy impact earth shockwave + knockback slide feel
      const ring = this.add.graphics().setDepth(12);
      this.fxLayer.add(ring);
      this.tweens.addCounter({
        from: 0,
        to: 1,
        duration: Math.round(duration * 0.55),
        ease: 'Cubic.easeOut',
        onUpdate: (tw) => {
          const p = tw.getValue() ?? 0;
          ring.clear();
          ring.lineStyle(7 * (1 - p * 0.5), 0xd4a04a, 0.95 * (1 - p));
          ring.strokeEllipse(toIso.x, toIso.y - 6, 36 + p * 120, 18 + p * 60);
          ring.lineStyle(3, 0xfff0c8, 0.85 * (1 - p));
          ring.strokeEllipse(toIso.x, toIso.y - 6, 22 + p * 84, 11 + p * 42);
        },
        onComplete: () => ring.destroy()
      });
      this.spawnHitBurst(toIso.x, toIso.y - 26, 0xe8b45a, 1.3);
      this.applyHitFeedback(spec, toIso, true);
    } else {
      // Magic: element-colored bolt + burst + light flash
      const bolt = this.add.graphics().setDepth(12);
      this.fxLayer.add(bolt);
      this.tweens.addCounter({
        from: 0,
        to: 1,
        duration: Math.round(duration * 0.45),
        ease: 'Sine.easeInOut',
        onUpdate: (tw) => {
          const p = tw.getValue() ?? 0;
          const cx = Phaser.Math.Linear(fromIso.x, toIso.x, p);
          const cy = Phaser.Math.Linear(fromIso.y - 38, toIso.y - 34, p);
          bolt.clear();
          bolt.fillStyle(elemCol, 0.35);
          bolt.fillCircle(cx, cy, 18);
          bolt.fillStyle(elemCol, 0.95);
          bolt.fillCircle(cx, cy, 9);
          bolt.fillStyle(0xffffff, 0.95);
          bolt.fillCircle(cx, cy, 4);
        },
        onComplete: () => {
          bolt.destroy();
          this.spawnHitBurst(toIso.x, toIso.y - 34, elemCol, 1.35);
          this.applyHitFeedback(spec, toIso);
        }
      });
    }

    this.time.delayedCall(duration, () => {
      this.runNextAttackAnim();
    });
  }

  private applyHitFeedback(spec: AttackAnimSpec, toIso: { x: number; y: number }, forceNudge = false): void {
    // 0.1s white flash on target sprite
    if (spec.targetEntityKey) {
      const spr = this.entitySprites.get(spec.targetEntityKey);
      if (spr) {
        spr.setTintFill(0xffffff);
        this.time.delayedCall(100, () => {
          if (spr.active) spr.clearTint();
        });
      }
    }

    if (spec.blocked || spec.damage <= 0) {
      this.spawnFloatingText(toIso.x, toIso.y - 72, 'BLOCKED', '#c8d2e6', 17);
      return;
    }

    const label = `-${spec.damage}${spec.weaknessHit ? '!' : ''}`;
    const col = spec.weaknessHit ? '#f2c96b' : '#ff8a8a';
    this.spawnFloatingText(toIso.x, toIso.y - 72, label, col, spec.damage >= 3 ? 23 : 19);

    if ((spec.damage >= 3 || forceNudge) && !this.reduceMotion) {
      this.cameras.main.shake(120, 0.0028);
    }
  }

  private spawnHitBurst(x: number, y: number, color: number, scale = 1): void {
    const g = this.add.graphics().setDepth(12);
    this.fxLayer.add(g);
    this.tweens.addCounter({
      from: 0,
      to: 1,
      duration: 240,
      ease: 'Cubic.easeOut',
      onUpdate: (tw) => {
        const p = tw.getValue() ?? 0;
        g.clear();
        g.fillStyle(color, 0.45 * (1 - p));
        g.fillCircle(x, y, (14 + p * 34) * scale);
        g.lineStyle(3, 0xffffff, 0.9 * (1 - p));
        for (let i = 0; i < 6; i++) {
          const a = (Math.PI * 2 * i) / 6 + 0.3;
          const r1 = (6 + p * 12) * scale;
          const r2 = (14 + p * 32) * scale;
          g.lineBetween(x + Math.cos(a) * r1, y + Math.sin(a) * r1, x + Math.cos(a) * r2, y + Math.sin(a) * r2);
        }
      },
      onComplete: () => g.destroy()
    });
  }

  private spawnFloatingText(x: number, y: number, text: string, color: string, size = 19): void {
    const txt = this.add
      .text(x, y, text, {
        fontFamily: 'JetBrains Mono, monospace',
        fontSize: `${size}px`,
        fontStyle: 'bold',
        color,
        stroke: '#090b12',
        strokeThickness: 4
      })
      .setOrigin(0.5)
      .setDepth(13);
    this.fxLayer.add(txt);
    this.tweens.add({
      targets: txt,
      y: txt.y - 44,
      alpha: 0,
      duration: 850,
      ease: 'Cubic.easeOut',
      onComplete: () => txt.destroy()
    });
  }

  private elementColorHex(dmgType: string): number {
    switch (dmgType) {
      case 'fire':
        return 0xff7b2e;
      case 'frost':
        return 0x74d8ff;
      case 'nature':
        return 0x54d68c;
      case 'arcane':
        return 0xa882ff;
      case 'pierce':
        return 0xf2c96b;
      default:
        return 0xe6eefc;
    }
  }

  private gridToIso(x: number, y: number): { x: number; y: number } {
    return {
      x: (x - y) * (TILE_W / 2),
      y: (x + y) * (TILE_H / 2)
    };
  }

  private isoToGrid(isoX: number, isoY: number): { x: number; y: number } {
    const halfW = TILE_W / 2;
    const halfH = TILE_H / 2;
    const x = Math.round((isoX / halfW + isoY / halfH) / 2);
    const y = Math.round((isoY / halfH - isoX / halfW) / 2);
    return { x, y };
  }

  private clampCamera(): void {
    const cam = this.cameras?.main;
    if (!cam) return;
    const halfW = cam.width / (2 * cam.zoom);
    const halfH = cam.height / (2 * cam.zoom);
    const centerX = cam.scrollX + cam.width / 2;
    const centerY = cam.scrollY + cam.height / 2;
    const padX = Math.max(240, TILE_W * 1.4);
    const padY = Math.max(180, TILE_H * 1.6);
    const clampedX = Phaser.Math.Clamp(centerX, this.worldBounds.minX - padX + halfW * 0.2, this.worldBounds.maxX + padX - halfW * 0.2);
    const clampedY = Phaser.Math.Clamp(centerY, this.worldBounds.minY - padY + halfH * 0.2, this.worldBounds.maxY + padY - halfH * 0.2);
    cam.scrollX = clampedX - cam.width / 2;
    cam.scrollY = clampedY - cam.height / 2;
  }

  private getSelf(): ProjectedPlayer | undefined {
    return this.view?.players.find((p) => p.id === this.view!.viewerId);
  }

  /** Strict 4-directional cardinal BFS from active self up to Speed remaining. */
  private computeReachablePaths(): void {
    this.reachablePaths.clear();
    if (!this.view) return;
    const self = this.getSelf();
    if (!self || self.eliminated || self.id !== this.view.activePlayerId || self.rootedTurns > 0) return;

    const maxSteps = Math.max(0, self.movesRemaining ?? self.speed ?? 2);
    if (maxSteps <= 0) return;

    const tileMap = new Map(this.view.tiles.map((t) => [t.key, t]));
    const startKey = `${self.position.x},${self.position.y}`;
    const queue: Array<{ x: number; y: number; path: Array<{ x: number; y: number }> }> = [
      { x: self.position.x, y: self.position.y, path: [] }
    ];
    const visited = new Set<string>([startKey]);

    const dirs = [
      { dx: 1, dy: 0 },
      { dx: -1, dy: 0 },
      { dx: 0, dy: 1 },
      { dx: 0, dy: -1 }
    ];

    while (queue.length > 0) {
      const cur = queue.shift()!;
      if (cur.path.length >= maxSteps) continue;
      const curTile = tileMap.get(`${cur.x},${cur.y}`);

      for (const { dx, dy } of dirs) {
        const nx = cur.x + dx;
        const ny = cur.y + dy;
        const nk = `${nx},${ny}`;
        if (visited.has(nk)) continue;
        const nt = tileMap.get(nk);
        if (!nt || !nt.explored || nt.isCliff || nt.isWall) continue;
        // Structure entrance rule (symmetric: cannot enter OR exit through non-entrance interior wall)
        if (nt.structureId && nt.structureRole === 'interior' && curTile?.structureId !== nt.structureId) {
          continue;
        }
        if (curTile?.structureId && curTile.structureRole === 'interior' && nt.structureId !== curTile.structureId) {
          continue;
        }
        // Ruin Sentry block
        if (this.view.monsters.some((m) => m.trait === 'block_tile' && m.position.x === nx && m.position.y === ny)) {
          continue;
        }
        const nextPath = [...cur.path, { x: nx, y: ny }];
        visited.add(nk);
        this.reachablePaths.set(nk, nextPath);
        queue.push({ x: nx, y: ny, path: nextPath });
      }
    }
  }

  private getOccupiedStructureIds(): Set<string> {
    const out = new Set<string>();
    if (!this.view) return out;
    const tileMap = new Map(this.view.tiles.map((t) => [t.key, t]));
    for (const p of this.view.players) {
      if (p.eliminated) continue;
      const t = tileMap.get(`${p.position.x},${p.position.y}`);
      if (t?.structureId) out.add(t.structureId);
    }
    return out;
  }

  private getFloorSignature(): string {
    if (!this.view) return '';
    return this.view.tiles
      .map((t) => `${t.key}:${t.explored ? 1 : 0}:${t.biome}:${t.surface ?? ''}:${t.transition ?? ''}:${t.isCliff ? 1 : 0}:${t.isWall ? 1 : 0}:${t.isDangerousVisible ? 1 : 0}:${t.structureId ?? ''}`)
      .join('|');
  }

  private redrawAll(): void {
    if (!this.view || !this.content) return;

    const sig = this.getFloorSignature();
    if (sig !== this.lastFloorSignature) {
      this.lastFloorSignature = sig;
      this.bakeWorldFloor();
    }

    this.redrawGroundGlows();
    this.redrawPropsAndBadges();
    this.redrawEntities();
    this.redrawStructureRoofs();
    this.redrawOverlay();
  }

  /**
   * Paint the entire Hollow terrain layout onto a single crisp offscreen canvas:
   * - Full region terrain visible from Turn 1 (4+ multi-tile ground surfaces per biome)
   * - Natural biome transitions (roads, bridges, shorelines, frost creep, ash borders)
   * - Connected cliff walls with consistent shading & zero gaps
   * - Soft dark-slate fog veil on unexplored tiles (hiding contents while keeping terrain legible)
   * - Faint dark Boss Territory outline visible from Turn 1
   */
  private bakeWorldFloor(): void {
    if (!this.view || !this.floorCanvasTex) return;
    const ctx = this.floorCanvasTex.getContext();
    if (!ctx) return;

    ctx.clearRect(0, 0, WORLD_CANVAS_W, WORLD_CANVAS_H);

    // Calm dark slate backdrop (no full-screen grid!)
    const unexpImg = this.textures.get('world_unexplored')?.getSourceImage() as HTMLImageElement | undefined;
    if (unexpImg) {
      const pat = ctx.createPattern(unexpImg, 'repeat');
      if (pat) {
        ctx.fillStyle = pat;
        ctx.fillRect(0, 0, WORLD_CANVAS_W, WORLD_CANVAS_H);
      }
    } else {
      ctx.fillStyle = '#0c1020';
      ctx.fillRect(0, 0, WORLD_CANVAS_W, WORLD_CANVAS_H);
    }

    const tileMap = new Map(this.view.tiles.map((t) => [t.key, t]));
    const sorted = [...this.view.tiles].sort((a, b) => a.x + a.y - (b.x + b.y));
    const patterns = new Map<string, CanvasPattern | null>();
    for (const key of Object.keys(WORLD_TEXTURES)) {
      const img = this.textures.get(`world_${key}`)?.getSourceImage() as HTMLImageElement | undefined;
      patterns.set(key, img ? ctx.createPattern(img, 'repeat') : null);
    }

    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    const halfW = TILE_W / 2;
    const halfH = TILE_H / 2;

    const diamondPath = (cx: number, cy: number, pad = 0) => {
      ctx.beginPath();
      ctx.moveTo(cx, cy - halfH - pad);
      ctx.lineTo(cx + halfW + pad * 2, cy);
      ctx.lineTo(cx, cy + halfH + pad);
      ctx.lineTo(cx - halfW - pad * 2, cy);
      ctx.closePath();
    };

    for (const tile of sorted) {
      const iso = this.gridToIso(tile.x, tile.y);
      const cx = WORLD_ORIGIN_X + iso.x;
      const cy = WORLD_ORIGIN_Y + iso.y;

      minX = Math.min(minX, iso.x);
      maxX = Math.max(maxX, iso.x);
      minY = Math.min(minY, iso.y);
      maxY = Math.max(maxY, iso.y);

      const texKey = tile.isBossTerritory ? 'boss_territory' : tile.biome;
      const skirt = BIOME_SKIRT[texKey] ?? BIOME_SKIRT.sunken_ruins;
      const elev = tile.isCliff || tile.isWall ? 34 : 0;

      // Extruded cliff skirt connecting cleanly to neighbors
      const skirtH = tile.isCliff || tile.isWall ? 38 : 16;
      const southEast = tileMap.get(`${tile.x + 1},${tile.y}`);
      const southWest = tileMap.get(`${tile.x},${tile.y + 1}`);
      if (!southWest || elev > 0) {
        ctx.fillStyle = skirt.left;
        ctx.beginPath();
        ctx.moveTo(cx - halfW, cy - elev);
        ctx.lineTo(cx, cy + halfH - elev);
        ctx.lineTo(cx, cy + halfH + skirtH - elev);
        ctx.lineTo(cx - halfW, cy + skirtH - elev);
        ctx.closePath();
        ctx.fill();
      }
      if (!southEast || elev > 0) {
        ctx.fillStyle = skirt.right;
        ctx.beginPath();
        ctx.moveTo(cx + halfW, cy - elev);
        ctx.lineTo(cx, cy + halfH - elev);
        ctx.lineTo(cx, cy + halfH + skirtH - elev);
        ctx.lineTo(cx + halfW, cy + skirtH - elev);
        ctx.closePath();
        ctx.fill();
      }

      // Base biome floor texture (seamlessly world-aligned so neighboring tiles blend!)
      ctx.save();
      diamondPath(cx, cy - elev, 0.8);
      ctx.clip();

      const pat = patterns.get(texKey) ?? patterns.get('sunken_ruins');
      if (pat) {
        ctx.fillStyle = pat;
        ctx.fillRect(cx - halfW - 2, cy - halfH - elev - 2, TILE_W + 4, TILE_H + 4);
      } else {
        ctx.fillStyle = '#2c342f';
        ctx.fill();
      }

      // Multi-tile varied ground surface overlay (4+ distinct surfaces per biome!)
      this.paintSurfaceVariation(ctx, tile, cx, cy - elev, halfW, halfH);

      // Natural biome transition feature wherever two biomes meet (road, bridge, shoreline, frost creep, ash border)
      if (tile.transition) {
        this.paintBiomeTransition(ctx, tile, cx, cy - elev, halfW, halfH);
      }

      // Interior walkable structure flagstone floor
      if (tile.structureId) {
        this.paintStructureFloor(ctx, tile, cx, cy - elev, halfW, halfH);
      }

      // Glowing orange-red Lava Depths enhancement
      if (tile.biome === 'lava_depths' && tile.surface === 'lava') {
        const g = ctx.createRadialGradient(cx, cy - elev, 10, cx, cy - elev, halfW * 0.85);
        g.addColorStop(0, 'rgba(255, 130, 32, 0.48)');
        g.addColorStop(0.55, 'rgba(235, 68, 22, 0.24)');
        g.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = g;
        ctx.fillRect(cx - halfW, cy - halfH - elev, TILE_W, TILE_H);
      }

      // Warm central campfire hearth glow
      if (tile.x === 0 && tile.y === 0) {
        const g = ctx.createRadialGradient(cx, cy, 8, cx, cy, halfW * 0.9);
        g.addColorStop(0, 'rgba(255, 178, 72, 0.42)');
        g.addColorStop(0.6, 'rgba(220, 118, 36, 0.16)');
        g.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = g;
        ctx.fillRect(cx - halfW, cy - halfH, TILE_W, TILE_H);
      }

      // Muted cracked dangerous ground texture (only when revealed)
      if (tile.isDangerousVisible) {
        ctx.fillStyle = 'rgba(184, 88, 36, 0.22)';
        ctx.fillRect(cx - halfW, cy - halfH - elev, TILE_W, TILE_H);
        ctx.strokeStyle = 'rgba(255, 128, 52, 0.65)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(cx - 38, cy - elev - 10);
        ctx.lineTo(cx - 8, cy - elev + 4);
        ctx.lineTo(cx + 22, cy - elev - 12);
        ctx.moveTo(cx - 8, cy - elev + 4);
        ctx.lineTo(cx + 12, cy - elev + 18);
        ctx.stroke();
      }

      // Translucent mist veil on UNEXPLORED tiles (keeps terrain shape & biome clear while hiding contents!)
      if (!tile.explored) {
        ctx.fillStyle = 'rgba(10, 14, 28, 0.52)';
        ctx.fillRect(cx - halfW - 2, cy - halfH - elev - 2, TILE_W + 4, TILE_H + 4);
      }

      ctx.restore();

      // Subtle low-opacity grid ONLY on explored tiles (never full-screen grid!)
      if (tile.explored) {
        diamondPath(cx, cy - elev, 0);
        ctx.strokeStyle = 'rgba(242, 224, 186, 0.14)';
        ctx.lineWidth = 1;
        ctx.stroke();
      }

      // Boss territory: faint dark outline visible from the start (Part 1)
      if (tile.isBossTerritory) {
        diamondPath(cx, cy - elev, -2);
        ctx.strokeStyle = 'rgba(18, 12, 30, 0.85)';
        ctx.lineWidth = 3.5;
        ctx.stroke();
        diamondPath(cx, cy - elev, -4);
        ctx.strokeStyle = 'rgba(138, 114, 178, 0.36)';
        ctx.lineWidth = 1.4;
        ctx.stroke();
      }

      // Priority 0 Purposeful Opening Moves: Crisp golden waystone & threat gem on the 3 marked Campsite exit roads
      if (tile.exitInfo) {
        diamondPath(cx, cy - elev, -4);
        ctx.strokeStyle = 'rgba(242, 201, 107, 0.85)';
        ctx.lineWidth = 2.6;
        ctx.stroke();

        // Threat color gem (Teal Low, Gold Moderate, Ember High)
        const threatColor =
          tile.exitInfo.threat === 'Low'
            ? '#4fd1c5'
            : tile.exitInfo.threat === 'Moderate'
              ? '#f2c96b'
              : '#e05542';
        ctx.save();
        ctx.fillStyle = 'rgba(12, 16, 32, 0.88)';
        ctx.strokeStyle = '#f2c96b';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(cx, cy - elev + 12, 11, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = threatColor;
        ctx.beginPath();
        ctx.moveTo(cx, cy - elev + 5);
        ctx.lineTo(cx + 6, cy - elev + 12);
        ctx.lineTo(cx, cy - elev + 19);
        ctx.lineTo(cx - 6, cy - elev + 12);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }

      // Color-blind biome pattern glyph (discreet corner)
      if (this.colorBlindMode) {
        const sym = BIOME_CB_SYMBOL[tile.biome];
        if (sym) {
          ctx.fillStyle = 'rgba(255, 245, 220, 0.65)';
          ctx.font = 'bold 14px sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText(sym, cx, cy - elev + halfH - 14);
        }
      }
    }

    if (Number.isFinite(minX)) {
      this.worldBounds = { minX, maxX, minY, maxY };
    }
    this.floorCanvasTex.refresh();
  }

  private paintSurfaceVariation(
    ctx: CanvasRenderingContext2D,
    tile: ProjectedTile,
    cx: number,
    cy: number,
    hw: number,
    hh: number
  ): void {
    const s = tile.surface ?? 'stone_paving';
    switch (s) {
      case 'grass':
        ctx.fillStyle = 'rgba(72, 112, 54, 0.24)';
        ctx.fillRect(cx - hw, cy - hh, TILE_W, TILE_H);
        break;
      case 'dirt':
        ctx.fillStyle = 'rgba(112, 82, 52, 0.28)';
        ctx.fillRect(cx - hw, cy - hh, TILE_W, TILE_H);
        break;
      case 'stone_paving':
        ctx.strokeStyle = 'rgba(218, 206, 184, 0.16)';
        ctx.lineWidth = 1.2;
        ctx.strokeRect(cx - 42, cy - 18, 38, 16);
        ctx.strokeRect(cx + 4, cy - 6, 38, 16);
        break;
      case 'cobble':
        ctx.fillStyle = 'rgba(130, 140, 152, 0.18)';
        for (const [ox, oy] of [[-32, -8], [10, -14], [-12, 10], [28, 6]]) {
          ctx.beginPath();
          ctx.ellipse(cx + ox, cy + oy, 14, 7, 0, 0, Math.PI * 2);
          ctx.fill();
        }
        break;
      case 'moss':
        ctx.fillStyle = 'rgba(56, 108, 64, 0.30)';
        ctx.beginPath();
        ctx.ellipse(cx - 24, cy + 4, 46, 22, 0.2, 0, Math.PI * 2);
        ctx.ellipse(cx + 26, cy - 8, 38, 18, -0.2, 0, Math.PI * 2);
        ctx.fill();
        break;
      case 'water':
        ctx.fillStyle = 'rgba(42, 118, 138, 0.34)';
        ctx.fillRect(cx - hw, cy - hh, TILE_W, TILE_H);
        ctx.strokeStyle = 'rgba(162, 226, 240, 0.28)';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(cx - 34, cy - 4);
        ctx.quadraticCurveTo(cx - 10, cy - 10, cx + 16, cy - 4);
        ctx.moveTo(cx - 12, cy + 12);
        ctx.quadraticCurveTo(cx + 12, cy + 6, cx + 38, cy + 12);
        ctx.stroke();
        break;
      case 'rubble':
        ctx.fillStyle = 'rgba(92, 84, 76, 0.32)';
        for (const [ox, oy, r] of [[-48, 8, 9], [44, -6, 8], [-34, -18, 7]]) {
          ctx.beginPath();
          ctx.ellipse(cx + ox, cy + oy, r, r * 0.55, 0, 0, Math.PI * 2);
          ctx.fill();
        }
        break;
      case 'snow':
        ctx.fillStyle = 'rgba(224, 238, 248, 0.22)';
        ctx.fillRect(cx - hw, cy - hh, TILE_W, TILE_H);
        break;
      case 'ice':
        ctx.fillStyle = 'rgba(116, 198, 234, 0.26)';
        ctx.fillRect(cx - hw, cy - hh, TILE_W, TILE_H);
        ctx.strokeStyle = 'rgba(230, 250, 255, 0.38)';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(cx - 38, cy + 10);
        ctx.lineTo(cx + 22, cy - 16);
        ctx.stroke();
        break;
      case 'basalt':
        ctx.fillStyle = 'rgba(26, 24, 34, 0.30)';
        ctx.fillRect(cx - hw, cy - hh, TILE_W, TILE_H);
        break;
      case 'sand':
        ctx.fillStyle = 'rgba(206, 174, 118, 0.22)';
        ctx.fillRect(cx - hw, cy - hh, TILE_W, TILE_H);
        break;
      case 'sandstone':
        ctx.fillStyle = 'rgba(176, 134, 82, 0.24)';
        ctx.fillRect(cx - hw, cy - hh, TILE_W, TILE_H);
        ctx.strokeStyle = 'rgba(235, 204, 152, 0.2)';
        ctx.strokeRect(cx - 36, cy - 12, 72, 24);
        break;
      default:
        break;
    }
  }

  private paintBiomeTransition(
    ctx: CanvasRenderingContext2D,
    tile: ProjectedTile,
    cx: number,
    cy: number,
    hw: number,
    hh: number
  ): void {
    switch (tile.transition) {
      case 'road':
        // Packed flagstone road crossing cleanly along grid axes
        ctx.strokeStyle = 'rgba(182, 166, 138, 0.52)';
        ctx.lineWidth = 18;
        ctx.beginPath();
        ctx.moveTo(cx - hw * 0.5, cy - hh * 0.5);
        ctx.lineTo(cx + hw * 0.5, cy + hh * 0.5);
        ctx.stroke();
        ctx.strokeStyle = 'rgba(232, 216, 184, 0.34)';
        ctx.lineWidth = 10;
        ctx.setLineDash([12, 8]);
        ctx.stroke();
        ctx.setLineDash([]);
        break;
      case 'bridge':
        // Warm timber/stone bridge deck
        ctx.strokeStyle = 'rgba(128, 92, 56, 0.72)';
        ctx.lineWidth = 22;
        ctx.beginPath();
        ctx.moveTo(cx - hw * 0.48, cy + hh * 0.48);
        ctx.lineTo(cx + hw * 0.48, cy - hh * 0.48);
        ctx.stroke();
        ctx.strokeStyle = 'rgba(212, 174, 118, 0.55)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(cx - hw * 0.48, cy + hh * 0.48 - 10);
        ctx.lineTo(cx + hw * 0.48, cy - hh * 0.48 - 10);
        ctx.moveTo(cx - hw * 0.48, cy + hh * 0.48 + 10);
        ctx.lineTo(cx + hw * 0.48, cy - hh * 0.48 + 10);
        ctx.stroke();
        break;
      case 'shoreline':
        // Natural mossy wet pebble shoreline
        ctx.strokeStyle = 'rgba(136, 198, 210, 0.42)';
        ctx.lineWidth = 6;
        ctx.beginPath();
        ctx.ellipse(cx, cy, hw * 0.62, hh * 0.52, 0, 0.2, Math.PI * 1.1);
        ctx.stroke();
        break;
      case 'frost_creep':
        // Creeping pale frost tendrils blending into adjacent biome
        ctx.fillStyle = 'rgba(182, 228, 246, 0.24)';
        ctx.beginPath();
        ctx.ellipse(cx - 24, cy - 10, 48, 22, -0.3, 0, Math.PI * 2);
        ctx.ellipse(cx + 28, cy + 12, 42, 18, 0.25, 0, Math.PI * 2);
        ctx.fill();
        break;
      case 'ash_border':
        // Scorched basalt/ash border with faint ember cracks
        ctx.fillStyle = 'rgba(34, 24, 24, 0.36)';
        ctx.fillRect(cx - hw, cy - hh, TILE_W, TILE_H);
        ctx.strokeStyle = 'rgba(255, 112, 42, 0.42)';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(cx - 42, cy + 6);
        ctx.lineTo(cx + 12, cy - 8);
        ctx.lineTo(cx + 46, cy + 10);
        ctx.stroke();
        break;
    }
  }

  private paintStructureFloor(
    ctx: CanvasRenderingContext2D,
    tile: ProjectedTile,
    cx: number,
    cy: number,
    hw: number,
    hh: number
  ): void {
    // Crisp interior temple/gatehouse flagstones
    ctx.fillStyle = 'rgba(42, 48, 62, 0.55)';
    ctx.fillRect(cx - hw, cy - hh, TILE_W, TILE_H);
    ctx.strokeStyle = 'rgba(212, 160, 74, 0.34)';
    ctx.lineWidth = 1.4;
    ctx.strokeRect(cx - 52, cy - 22, 104, 44);
    if (tile.structureRole === 'entrance') {
      // Clear warm doorway threshold mat so entrance is immediately recognizable
      ctx.fillStyle = 'rgba(242, 201, 107, 0.32)';
      ctx.beginPath();
      ctx.ellipse(cx, cy + 10, 26, 13, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(242, 201, 107, 0.78)';
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  }

  /**
   * Part 4: Soft accent-colored ground light pools under characters (NO rings or ellipses!).
   * Active character = brighter, slightly larger; Inactive = dim; Eliminated = dark shadow only;
   * Monsters = faint red ground glow ONLY when targetable or hovered.
   */
  private redrawGroundGlows(): void {
    this.glowGfx.clear();
    if (!this.view || !this.content) return;

    const activePlayer = this.view.players.find((p) => p.id === this.view!.activePlayerId);
    const self = this.getSelf();

    // Character ground glows + soft neutral drop shadows
    for (const p of this.view.players) {
      if (p.eliminated) continue;
      const spr = this.entitySprites.get(`player_${p.id}`);
      const iso = spr ? { x: spr.x, y: spr.y + 4 } : this.gridToIso(p.position.x, p.position.y);
      const isActive = p.id === this.view.activePlayerId;
      const ch = this.content.characters.find((c) => c.id === p.characterId);
      const accent = hexToInt(ch?.accentColor, 0xd4a04a);

      // Soft multi-layered radial ground light pool (no sharp ring outline!)
      const layers = isActive
        ? [
            { rx: 68, ry: 34, a: 0.14 },
            { rx: 50, ry: 25, a: 0.22 },
            { rx: 32, ry: 16, a: 0.30 }
          ]
        : [
            { rx: 46, ry: 23, a: 0.08 },
            { rx: 28, ry: 14, a: 0.14 }
          ];
      for (const l of layers) {
        this.glowGfx.fillStyle(accent, l.a);
        this.glowGfx.fillEllipse(iso.x, iso.y + 4, l.rx * 2, l.ry * 2);
      }
      if (isActive) {
        // Warm highlight core so active character reads at a glance without any hard ring
        this.glowGfx.fillStyle(0xf2c96b, 0.16);
        this.glowGfx.fillEllipse(iso.x, iso.y + 4, 84, 42);
      }

      // Single soft neutral shadow under feet
      this.glowGfx.fillStyle(0x05060c, 0.52);
      this.glowGfx.fillEllipse(iso.x, iso.y + 6, 52, 22);
    }

    // Monster shadows + faint red ground glow ONLY when targetable or hovered
    const isTargeting = this.toolMode.kind === 'attack' || this.toolMode.kind === 'signature' || this.toolMode.kind === 'card' || this.toolMode.kind === 'spell';
    for (const m of this.view.monsters) {
      const iso = this.gridToIso(m.position.x, m.position.y);
      const isHovered = this.hoveredTile?.x === m.position.x && this.hoveredTile?.y === m.position.y;
      const dist = activePlayer
        ? Math.max(Math.abs(activePlayer.position.x - m.position.x), Math.abs(activePlayer.position.y - m.position.y))
        : 99;
      const selfRange = self ? (this.content.characters.find((c) => c.id === self.characterId)?.basicAttackRange ?? 1) : 1;
      const targetable = isHovered || (isTargeting && dist <= Math.max(3, selfRange)) || (self?.id === this.view.activePlayerId && dist <= selfRange);

      if (targetable) {
        this.glowGfx.fillStyle(0xc2462f, 0.16);
        this.glowGfx.fillEllipse(iso.x, iso.y + 4, 96, 48);
        this.glowGfx.fillStyle(0xe05542, 0.26);
        this.glowGfx.fillEllipse(iso.x, iso.y + 4, 64, 32);
      }

      // Neutral shadow only (eliminated Fallen monsters get dark shadow, no player glow!)
      this.glowGfx.fillStyle(0x05060c, 0.55);
      this.glowGfx.fillEllipse(iso.x, iso.y + 6, 54, 24);
    }

    // Boss shadow + targetable red glow
    if (this.view.boss.spawned && !this.view.boss.defeated && this.view.boss.position) {
      const iso = this.gridToIso(this.view.boss.position.x, this.view.boss.position.y);
      const isHovered = this.hoveredTile?.x === this.view.boss.position.x && this.hoveredTile?.y === this.view.boss.position.y;
      if (isHovered || isTargeting) {
        this.glowGfx.fillStyle(0xc2462f, 0.24);
        this.glowGfx.fillEllipse(iso.x, iso.y + 6, 136, 68);
      }
      this.glowGfx.fillStyle(0x05060c, 0.62);
      this.glowGfx.fillEllipse(iso.x, iso.y + 8, 86, 36);
    }
  }

  /** Multi-tile Walkable Structures (Addendum F): outer walls + roof fade to transparent outline when an explorer enters! */
  private redrawStructureRoofs(): void {
    this.structureRoofGfx.clear();
    if (!this.view) return;

    const occupied = this.getOccupiedStructureIds();
    const groups = new Map<string, ProjectedTile[]>();
    for (const t of this.view.tiles) {
      if (!t.structureId) continue;
      const arr = groups.get(t.structureId) ?? [];
      arr.push(t);
      groups.set(t.structureId, arr);
    }

    const hw = TILE_W / 2;
    const hh = TILE_H / 2;

    for (const [structId, tiles] of groups.entries()) {
      const inside = occupied.has(structId);
      const wallAlpha = inside ? 0.22 : 0.88;
      const roofAlpha = inside ? 0.14 : 0.78;
      const tileSet = new Set(tiles.map((t) => t.key));

      for (const t of tiles) {
        const iso = this.gridToIso(t.x, t.y);
        const wallH = t.structureType === 'watch_tower' ? 62 : 44;

        // Draw back walls (north-west & north-east exterior edges)
        const hasNW = tileSet.has(`${t.x - 1},${t.y}`);
        const hasNE = tileSet.has(`${t.x},${t.y - 1}`);
        if (!hasNW) {
          this.structureRoofGfx.fillStyle(0x2b3248, wallAlpha);
          this.structureRoofGfx.beginPath();
          this.structureRoofGfx.moveTo(iso.x - hw, iso.y);
          this.structureRoofGfx.lineTo(iso.x, iso.y - hh);
          this.structureRoofGfx.lineTo(iso.x, iso.y - hh - wallH);
          this.structureRoofGfx.lineTo(iso.x - hw, iso.y - wallH);
          this.structureRoofGfx.closePath();
          this.structureRoofGfx.fillPath();
          this.structureRoofGfx.lineStyle(1.5, 0xd4a04a, inside ? 0.45 : 0.65);
          this.structureRoofGfx.strokePath();
        }
        if (!hasNE) {
          this.structureRoofGfx.fillStyle(0x1f263a, wallAlpha);
          this.structureRoofGfx.beginPath();
          this.structureRoofGfx.moveTo(iso.x, iso.y - hh);
          this.structureRoofGfx.lineTo(iso.x + hw, iso.y);
          this.structureRoofGfx.lineTo(iso.x + hw, iso.y - wallH);
          this.structureRoofGfx.lineTo(iso.x, iso.y - hh - wallH);
          this.structureRoofGfx.closePath();
          this.structureRoofGfx.fillPath();
          this.structureRoofGfx.lineStyle(1.5, 0xd4a04a, inside ? 0.45 : 0.65);
          this.structureRoofGfx.strokePath();
        }

        // Entrance arch marker on doorway tile
        if (t.structureRole === 'entrance') {
          this.structureRoofGfx.lineStyle(3, 0xf2c96b, inside ? 0.55 : 0.92);
          this.structureRoofGfx.beginPath();
          this.structureRoofGfx.arc(iso.x, iso.y + 8, 22, Math.PI, 0, false);
          this.structureRoofGfx.strokePath();
        }

        // Roof canopy (fades to transparent outline when explorer enters so interior & player stay visible!)
        this.structureRoofGfx.fillStyle(t.structureType === 'ruined_temple' ? 0x2a3d3c : 0x243052, roofAlpha);
        this.structureRoofGfx.beginPath();
        this.structureRoofGfx.moveTo(iso.x, iso.y - hh - wallH);
        this.structureRoofGfx.lineTo(iso.x + hw, iso.y - wallH);
        this.structureRoofGfx.lineTo(iso.x, iso.y + hh - wallH);
        this.structureRoofGfx.lineTo(iso.x - hw, iso.y - wallH);
        this.structureRoofGfx.closePath();
        if (!inside) this.structureRoofGfx.fillPath();
        this.structureRoofGfx.lineStyle(inside ? 1.8 : 2, inside ? 0x4fd1c5 : 0xd4a04a, inside ? 0.65 : 0.8);
        this.structureRoofGfx.strokePath();
      }
    }
  }

  private redrawPropsAndBadges(): void {
    this.propGfx.clear();
    for (const obj of this.badgeObjects) obj.destroy();
    this.badgeObjects = [];
    if (!this.view) return;

    const usedKeys = new Set<string>();
    const sorted = [...this.view.tiles].sort((a, b) => a.x + a.y - (b.x + b.y));

    for (const tile of sorted) {
      const iso = this.gridToIso(tile.x, tile.y);

      // Central Campfire prop
      if (tile.x === 0 && tile.y === 0) {
        const key = 'loc_campsite_center';
        usedKeys.add(key);
        this.upsertPropSprite(key, 'loc_campsite', iso.x, iso.y + 12, 130, iso.y - 20);
      }

      // Locations: visible from Turn 1 as crisp icon badges ONLY (zero text printed on tiles!)
      if (tile.locationId && tile.locationId !== 'campsite') {
        const icon = LOCATION_ICONS[tile.locationId] ?? '✦';
        const bx = iso.x + 56;
        const by = iso.y - 24;
        const bg = this.add.graphics().setDepth(5);
        bg.fillStyle(tile.explored ? 0x13192e : 0x0f1324, tile.explored ? 0.92 : 0.76);
        bg.fillCircle(bx, by, 17);
        bg.lineStyle(2, tile.explored ? 0xf2c96b : 0x7c8aa8, 0.92);
        bg.strokeCircle(bx, by, 17);
        const txt = this.add
          .text(bx, by, icon, { fontSize: '15px', fontFamily: 'sans-serif' })
          .setOrigin(0.5)
          .setDepth(5);
        this.badgeObjects.push(bg, txt);

        if (tile.explored) {
          const propKey = `loc_${tile.locationId}`;
          if (PROP_ASSETS[propKey]) {
            const pk = `locprop_${tile.key}`;
            usedKeys.add(pk);
            this.upsertPropSprite(pk, propKey, iso.x - 54, iso.y - 16, 76, iso.y - 30);
          }
        }
      }

      // Explored crystals (placed neatly on edge, never blocking center)
      if (tile.explored && tile.hasCrystal && !tile.locationId) {
        const key = `crys_${tile.key}`;
        usedKeys.add(key);
        this.upsertPropSprite(key, 'prop_crystal', iso.x + 54, iso.y - 14, 52, iso.y - 22);
      }

      // Player Buildings: visual size/tint scales with stage + clean numeric stage pip (no text)
      if (tile.building) {
        const key = `bld_${tile.key}`;
        usedKeys.add(key);
        const stageScale = 76 + (tile.building.stage - 1) * 14;
        this.upsertPropSprite(key, buildingTextureKey(tile.building.buildingId), iso.x - 42, iso.y - 4, stageScale, iso.y - 5);

        const px = iso.x - 42;
        const py = iso.y - 46;
        const pip = this.add.graphics().setDepth(5);
        pip.fillStyle(0x14262b, 0.95);
        pip.fillCircle(px, py, 11);
        pip.lineStyle(2, 0x4fd1c5, 0.95);
        pip.strokeCircle(px, py, 11);
        const stxt = this.add
          .text(px, py, String(tile.building.stage), {
            fontFamily: 'JetBrains Mono, monospace',
            fontSize: '11px',
            fontStyle: 'bold',
            color: '#c4fff8'
          })
          .setOrigin(0.5)
          .setDepth(5);
        this.badgeObjects.push(pip, stxt);
      }

      // Barrier token
      if (tile.barrier && tile.barrier.roundsRemaining > 0) {
        this.propGfx.lineStyle(3, 0x4fd1c5, 0.85);
        this.propGfx.strokeEllipse(iso.x, iso.y, 116, 56);
      }

      // Dropped item marker (explored only)
      if (tile.explored && tile.droppedItems.length > 0) {
        const px = iso.x + 42;
        const py = iso.y + 18;
        const bag = this.add.graphics().setDepth(5);
        bag.fillStyle(0x1a2240, 0.95);
        bag.fillCircle(px, py, 12);
        bag.lineStyle(1.8, 0xf2c96b, 0.95);
        bag.strokeCircle(px, py, 12);
        const itxt = this.add.text(px, py, '✦', { fontSize: '12px', color: '#f2c96b' }).setOrigin(0.5).setDepth(5);
        this.badgeObjects.push(bag, itxt);
      }
    }

    for (const [key, spr] of this.propSprites.entries()) {
      if (!usedKeys.has(key)) {
        spr.destroy();
        this.propSprites.delete(key);
      }
    }
  }

  private upsertPropSprite(
    key: string,
    texKey: string,
    x: number,
    y: number,
    targetH: number,
    depth: number
  ): void {
    let spr = this.propSprites.get(key);
    if (!spr) {
      spr = this.add.image(x, y, texKey).setOrigin(0.5, 0.9);
      this.propSpriteLayer.add(spr);
      this.propSprites.set(key, spr);
    } else if (spr.texture.key !== texKey) {
      spr.setTexture(texKey);
    }
    const scale = targetH / Math.max(1, spr.height);
    spr.setScale(scale);
    spr.setPosition(x, y);
    spr.setDepth(Math.round(depth + 2000));
  }

  private redrawEntities(): void {
    if (!this.view) return;
    const usedIds = new Set<string>();
    const now = performance.now();

    // Group living players sharing the same tile so they stand cleanly side-by-side
    const tileBuckets = new Map<string, ProjectedPlayer[]>();
    for (const p of this.view.players) {
      if (p.eliminated) continue;
      const k = `${p.position.x},${p.position.y}`;
      const list = tileBuckets.get(k) ?? [];
      list.push(p);
      tileBuckets.set(k, list);
    }

    for (const p of this.view.players) {
      if (p.eliminated) continue;
      const id = `player_${p.id}`;
      usedIds.add(id);

      const bucket = tileBuckets.get(`${p.position.x},${p.position.y}`) ?? [p];
      const idx = bucket.indexOf(p);
      const offsetX = bucket.length > 1 ? (idx - (bucket.length - 1) / 2) * 52 : 0;
      const offsetY = bucket.length > 1 ? (idx % 2 === 0 ? -8 : 8) : 0;
      const iso = this.gridToIso(p.position.x, p.position.y);
      const tx = iso.x + offsetX;
      const ty = iso.y + offsetY;
      const texKey = `char_${p.characterId}`;

      let spr = this.entitySprites.get(id);
      if (!spr) {
        spr = this.add.image(tx, ty, texKey).setOrigin(0.5, 0.92);
        this.entityLayer.add(spr);
        this.entitySprites.set(id, spr);
      } else if (spr.texture.key !== texKey) {
        spr.setTexture(texKey);
      }
      const scale = 122 / Math.max(1, spr.height);
      spr.setScale(scale);
      spr.setAlpha(p.stealthRounds > 0 ? 0.55 : 1);

      const prev = this.lastGridCoords.get(id);
      if (prev && (prev.x !== p.position.x || prev.y !== p.position.y) && !this.reduceMotion) {
        this.smoothPositions.set(id, {
          fromX: spr.x,
          fromY: spr.y,
          toX: tx,
          toY: ty,
          startTime: now,
          duration: 300
        });
      } else if (!this.smoothPositions.has(id)) {
        spr.setPosition(tx, ty);
      }
      spr.setDepth(Math.round(ty + 2000));
      this.lastGridCoords.set(id, { x: p.position.x, y: p.position.y });
    }

    // Monsters (only visible on explored tiles; Fallen characters drawn as darker wraith monsters)
    for (const m of this.view.monsters) {
      const id = `mob_${m.id}`;
      usedIds.add(id);
      const iso = this.gridToIso(m.position.x, m.position.y);
      const texKey = monsterTextureKey(m);

      let spr = this.entitySprites.get(id);
      if (!spr) {
        spr = this.add.image(iso.x, iso.y, texKey).setOrigin(0.5, 0.9);
        this.entityLayer.add(spr);
        this.entitySprites.set(id, spr);
      } else if (spr.texture.key !== texKey) {
        spr.setTexture(texKey);
      }
      const scale = (m.isFallen ? 104 : 108) / Math.max(1, spr.height);
      spr.setScale(scale);
      if (m.isFallen) spr.setTint(0x887d99);
      else spr.clearTint();

      const prev = this.lastGridCoords.get(id);
      if (prev && (prev.x !== m.position.x || prev.y !== m.position.y) && !this.reduceMotion) {
        this.smoothPositions.set(id, {
          fromX: spr.x,
          fromY: spr.y,
          toX: iso.x,
          toY: iso.y,
          startTime: now,
          duration: 320
        });
      } else if (!this.smoothPositions.has(id)) {
        spr.setPosition(iso.x, iso.y);
      }
      spr.setDepth(Math.round(iso.y + 2000));
      this.lastGridCoords.set(id, { x: m.position.x, y: m.position.y });
    }

    // Boss Titan
    if (this.view.boss.spawned && !this.view.boss.defeated && this.view.boss.position) {
      const id = 'boss_titan';
      usedIds.add(id);
      const iso = this.gridToIso(this.view.boss.position.x, this.view.boss.position.y);
      let spr = this.entitySprites.get(id);
      if (!spr) {
        spr = this.add.image(iso.x, iso.y, 'boss_titan').setOrigin(0.5, 0.9);
        this.entityLayer.add(spr);
        this.entitySprites.set(id, spr);
      }
      const scale = 178 / Math.max(1, spr.height);
      spr.setScale(scale);
      spr.setPosition(iso.x, iso.y);
      spr.setDepth(Math.round(iso.y + 2020));
    }

    for (const [id, spr] of this.entitySprites.entries()) {
      if (!usedIds.has(id)) {
        spr.destroy();
        this.entitySprites.delete(id);
        this.smoothPositions.delete(id);
        this.lastGridCoords.delete(id);
      }
    }

    this.entityLayer.sort('depth');
  }

  /**
   * Overlay highlights:
   * - Move mode: reachable tiles highlighted in soft teal, unreachable explored tiles subtly dimmed,
   *   dotted route along cardinal terrain edges on hover
   * - Blocked tile hover: clear static (non-animated) crossed-stone marker
   * - Card/Attack/Signature targeting: valid targets highlighted clearly
   * - Monster compact health bar ONLY on hover or when targeted
   */
  private redrawOverlay(): void {
    this.overlayGfx.clear();
    if (this.ghostSprite) {
      this.ghostSprite.setVisible(false);
    }
    if (!this.view) return;

    const self = this.getSelf();
    const isMyTurn = self && !self.eliminated && self.id === this.view.activePlayerId && this.view.phase === 'active';
    const hw = TILE_W / 2;
    const hh = TILE_H / 2;
    const tileMap = new Map(this.view.tiles.map((t) => [t.key, t]));

    const strokeDiamond = (cx: number, cy: number, color: number, alpha: number, width: number, fillAlpha = 0) => {
      if (fillAlpha > 0) {
        this.overlayGfx.fillStyle(color, fillAlpha);
        this.overlayGfx.beginPath();
        this.overlayGfx.moveTo(cx, cy - hh + 3);
        this.overlayGfx.lineTo(cx + hw - 6, cy);
        this.overlayGfx.lineTo(cx, cy + hh - 3);
        this.overlayGfx.lineTo(cx - hw + 6, cy);
        this.overlayGfx.closePath();
        this.overlayGfx.fillPath();
      }
      this.overlayGfx.lineStyle(width, color, alpha);
      this.overlayGfx.beginPath();
      this.overlayGfx.moveTo(cx, cy - hh + 3);
      this.overlayGfx.lineTo(cx + hw - 6, cy);
      this.overlayGfx.lineTo(cx, cy + hh - 3);
      this.overlayGfx.lineTo(cx - hw + 6, cy);
      this.overlayGfx.closePath();
      this.overlayGfx.strokePath();
    };

    // Reachable Move highlights (bounded by Speed, strictly cardinal!)
    if (isMyTurn && this.toolMode.kind === 'move' && this.reachablePaths.size > 0) {
      for (const tile of this.view.tiles) {
        if (!tile.explored) continue;
        const iso = this.gridToIso(tile.x, tile.y);
        if (this.reachablePaths.has(tile.key)) {
          strokeDiamond(iso.x, iso.y, 0x4fd1c5, 0.72, 2.2, 0.11);
        } else if (tile.key !== `${self.position.x},${self.position.y}` && !tile.isCliff && !tile.isWall) {
          // Subtly gray out explored tiles beyond Speed
          strokeDiamond(iso.x, iso.y, 0x0c1020, 0.0, 0, 0.24);
        }
      }
    }

    // Inspect selected card definition for Priority 0 card-only targeting highlights
    const selCardDef =
      this.toolMode.kind === 'card'
        ? this.content?.cards.find((c) => c.id === (this.toolMode as { cardId: string }).cardId)
        : undefined;
    const selCardKind = String(selCardDef?.effect?.kind ?? '');
    const isExploreCard = this.toolMode.kind === 'explore' || selCardKind === 'explore_region';
    const isBuildCard = this.toolMode.kind === 'build' || selCardKind === 'place_building';
    const buildCardBuildingId =
      this.toolMode.kind === 'build'
        ? this.toolMode.buildingId
        : selCardKind === 'place_building'
          ? String(selCardDef?.effect?.buildingId ?? 'barricade')
          : null;
    const isBarrierCard = selCardKind === 'place_barrier';
    const isEnemyTargetCard =
      this.toolMode.kind === 'attack' ||
      this.toolMode.kind === 'spell' ||
      this.toolMode.kind === 'signature' ||
      (this.toolMode.kind === 'card' &&
        !isExploreCard &&
        !isBuildCard &&
        !isBarrierCard &&
        !['market_visit', 'heal_self', 'heal', 'heal_tile_allies', 'counter_stance', 'gain_arcs'].includes(selCardKind));

    // Valid Target highlights when an attack/damage card or spell is selected
    if (isMyTurn && isEnemyTargetCard) {
      const targetRange = this.getActiveToolRange();
      for (const m of this.view.monsters) {
        const d = Math.max(Math.abs(self.position.x - m.position.x), Math.abs(self.position.y - m.position.y));
        if (d <= targetRange) {
          const iso = this.gridToIso(m.position.x, m.position.y);
          strokeDiamond(iso.x, iso.y, 0xe05542, 0.9, 3, 0.18);
        }
      }
      if (this.view.boss.spawned && !this.view.boss.defeated && this.view.boss.position) {
        const d = Math.max(Math.abs(self.position.x - this.view.boss.position.x), Math.abs(self.position.y - this.view.boss.position.y));
        if (d <= targetRange) {
          const iso = this.gridToIso(this.view.boss.position.x, this.view.boss.position.y);
          strokeDiamond(iso.x, iso.y, 0xe05542, 0.92, 3.2, 0.2);
        }
      }
    }

    // Explore card: highlight cardinally adjacent unexplored region tiles in gold-teal
    if (isMyTurn && isExploreCard) {
      for (const tile of this.view.tiles) {
        if (tile.explored) continue;
        const hasExploredNeighbor = [
          tileMap.get(`${tile.x + 1},${tile.y}`),
          tileMap.get(`${tile.x - 1},${tile.y}`),
          tileMap.get(`${tile.x},${tile.y + 1}`),
          tileMap.get(`${tile.x},${tile.y - 1}`)
        ].some((n) => n?.explored);
        if (hasExploredNeighbor) {
          const iso = this.gridToIso(tile.x, tile.y);
          strokeDiamond(iso.x, iso.y, 0xf2c96b, 0.72, 2.2, 0.12);
        }
      }
    }

    // Build / Barrier card: highlight valid adjacent/current buildable tiles in teal
    if (isMyTurn && (isBuildCard || isBarrierCard)) {
      for (const tile of this.view.tiles) {
        if (!tile.explored || tile.isCliff || tile.isWall) continue;
        const d = Math.max(Math.abs(self.position.x - tile.x), Math.abs(self.position.y - tile.y));
        if (d <= 1 && (!isBarrierCard || d === 1)) {
          const iso = this.gridToIso(tile.x, tile.y);
          strokeDiamond(iso.x, iso.y, 0x4fd1c5, 0.78, 2.4, 0.14);
        }
      }
    }

    // Hovered tile feedback: terrain-hugging dotted cardinal route OR static blocked marker OR build ghost
    if (this.hoveredTile) {
      const hk = `${this.hoveredTile.x},${this.hoveredTile.y}`;
      const ht = tileMap.get(hk);
      const hiso = this.gridToIso(this.hoveredTile.x, this.hoveredTile.y);

      if (ht) {
        if (ht.isCliff || ht.isWall) {
          // Clear, non-animated blocked tile marker (Part 3)
          strokeDiamond(hiso.x, hiso.y - 34, 0xc2462f, 0.78, 2.2, 0.16);
          this.overlayGfx.lineStyle(3, 0xe06148, 0.9);
          this.overlayGfx.lineBetween(hiso.x - 18, hiso.y - 44, hiso.x + 18, hiso.y - 24);
          this.overlayGfx.lineBetween(hiso.x + 18, hiso.y - 44, hiso.x - 18, hiso.y - 24);
        } else {
          strokeDiamond(hiso.x, hiso.y, 0xf2c96b, 0.85, 2.4, 0.08);
        }

        // Terrain-hugging soft dotted route along cardinal tile edges (Part 3 & Addendum C)
        if (isMyTurn && this.toolMode.kind === 'move' && self && this.reachablePaths.has(hk)) {
          const steps = this.reachablePaths.get(hk)!;
          const pts = [{ x: self.position.x, y: self.position.y }, ...steps].map((c) => this.gridToIso(c.x, c.y));
          for (let i = 0; i < pts.length - 1; i++) {
            const p1 = pts[i];
            const p2 = pts[i + 1];
            const dots = 9;
            for (let d = 1; d < dots; d++) {
              const t = d / dots;
              const dx = Phaser.Math.Linear(p1.x, p2.x, t);
              const dy = Phaser.Math.Linear(p1.y, p2.y, t);
              this.overlayGfx.fillStyle(0x4fd1c5, 0.92);
              this.overlayGfx.fillCircle(dx, dy, 3.6);
            }
          }
          // Destination pin dot on terrain
          const end = pts[pts.length - 1];
          this.overlayGfx.fillStyle(0xf2c96b, 0.95);
          this.overlayGfx.fillCircle(end.x, end.y, 6);
        }

        // Build ghost preview (works for both legacy build mode and Priority 0 Build Cards!)
        if (isBuildCard && buildCardBuildingId) {
          const texKey = buildingTextureKey(buildCardBuildingId);
          if (!this.ghostSprite) {
            this.ghostSprite = this.add.image(hiso.x, hiso.y, texKey).setOrigin(0.5, 0.9).setDepth(9);
          } else {
            this.ghostSprite.setTexture(texKey).setPosition(hiso.x, hiso.y).setVisible(true);
          }
          const scale = 84 / Math.max(1, this.ghostSprite.height);
          this.ghostSprite.setScale(scale);
          const valid = ht.explored && !ht.isCliff && !ht.isWall;
          this.ghostSprite.setAlpha(0.62);
          this.ghostSprite.setTint(valid ? 0x4fd1c5 : 0xe05542);
        }
      }
    }

    // Selected tile outline
    if (this.selectedTile) {
      const siso = this.gridToIso(this.selectedTile.x, this.selectedTile.y);
      strokeDiamond(siso.x, siso.y, 0xf2c96b, 0.95, 2.8, 0.12);
    }

    // Monster compact health bar ONLY on hover or when targetable
    for (const m of this.view.monsters) {
      const isHovered = this.hoveredTile?.x === m.position.x && this.hoveredTile?.y === m.position.y;
      const isTargeting = this.toolMode.kind === 'attack' || this.toolMode.kind === 'card' || this.toolMode.kind === 'spell' || this.toolMode.kind === 'signature';
      if (!isHovered && !isTargeting) continue;
      const iso = this.gridToIso(m.position.x, m.position.y);
      const bw = 64;
      const bh = 7;
      const bx = iso.x - bw / 2;
      const by = iso.y - 116;
      const pct = Math.max(0, Math.min(1, m.health / Math.max(1, m.maxHealth)));
      this.overlayGfx.fillStyle(0x10121e, 0.9);
      this.overlayGfx.fillRoundedRect(bx - 2, by - 2, bw + 4, bh + 4, 3);
      this.overlayGfx.fillStyle(0x461c22, 1);
      this.overlayGfx.fillRect(bx, by, bw, bh);
      this.overlayGfx.fillStyle(0xe05542, 1);
      this.overlayGfx.fillRect(bx, by, Math.round(bw * pct), bh);
    }
  }

  private getActiveToolRange(): number {
    if (!this.content || !this.view) return 2;
    const self = this.getSelf();
    const ch = self ? this.content.characters.find((c) => c.id === self.characterId) : undefined;
    if (this.toolMode.kind === 'attack') {
      const base = ch?.basicAttackRange ?? 1;
      return ch?.activeAbility.effect === 'ranged_bonus_range' && base >= 2 ? base + 1 : base;
    }
    if (this.toolMode.kind === 'signature') {
      return ch?.signatureAction.range ?? 2;
    }
    if (this.toolMode.kind === 'card') {
      const cid = (this.toolMode as { cardId: string }).cardId;
      if (cid === 'basic_attack') {
        return ch?.basicAttackRange ?? 1;
      }
      const c = this.content.cards.find((x) => x.id === cid);
      const sp = this.content.spells.find((x) => x.cardId === cid);
      return Number(c?.effect?.range ?? sp?.range ?? 1);
    }
    if (this.toolMode.kind === 'spell') {
      const sp = this.content.spells.find((x) => x.id === (this.toolMode as { spellId: string }).spellId);
      return Number(sp?.range ?? 2);
    }
    return 1;
  }

  private emitNamePlates(): void {
    if (!this.callbacks.onNamePlates || !this.view || !this.cameras?.main) return;
    const cam = this.cameras.main;
    const rect = this.game.canvas.getBoundingClientRect();
    const raw: ScreenNamePlate[] = [];

    for (const p of this.view.players) {
      if (p.eliminated) continue;
      const spr = this.entitySprites.get(`player_${p.id}`);
      const wx = spr ? spr.x : this.gridToIso(p.position.x, p.position.y).x;
      const wy = (spr ? spr.y : this.gridToIso(p.position.x, p.position.y).y) - 126;

      const sx = rect.left + (wx - cam.scrollX - cam.width / 2) * cam.zoom + cam.width / 2;
      const sy = rect.top + (wy - cam.scrollY - cam.height / 2) * cam.zoom + cam.height / 2;

      if (sx < 40 || sx > window.innerWidth - 40 || sy < 72 || sy > window.innerHeight - 190) {
        continue;
      }

      const firstName = p.name.split(/\s+/)[0] || p.name;
      const displayShort = p.isBot ? `${firstName} (Bot)` : firstName;
      raw.push({
        id: p.id,
        shortName: displayShort,
        fullName: p.isBot ? `${p.name} (Bot)` : p.name,
        isBot: Boolean(p.isBot),
        roleIcon: ROLE_ICONS[p.characterId] ?? '✦',
        health: p.health,
        maxHealth: p.maxHealth,
        isActive: p.id === this.view.activePlayerId,
        isSelf: p.id === this.view.viewerId,
        x: sx,
        y: sy
      });
    }

    // Screen-space collision avoidance so name plates NEVER overlap each other or character glows
    raw.sort((a, b) => (a.isActive ? -1 : b.isActive ? 1 : a.y - b.y));
    const placed: ScreenNamePlate[] = [];
    for (const plate of raw) {
      let py = plate.y;
      for (const other of placed) {
        if (Math.abs(plate.x - other.x) < 138 && Math.abs(py - other.y) < 38) {
          py = other.y - 40;
        }
      }
      placed.push({ ...plate, y: py });
    }

    this.callbacks.onNamePlates(placed);
  }

  private updateHover(pointer: Phaser.Input.Pointer): void {
    if (!this.view || !this.content) return;
    const worldPoint = this.cameras.main.getWorldPoint(pointer.x, pointer.y);
    const grid = this.isoToGrid(worldPoint.x, worldPoint.y);
    const prev = this.hoveredTile;
    if (!prev || prev.x !== grid.x || prev.y !== grid.y) {
      this.hoveredTile = grid;
      this.redrawGroundGlows();
      this.redrawOverlay();
    }

    const tile = this.view.tiles.find((t) => t.x === grid.x && t.y === grid.y);
    if (!tile) {
      this.callbacks.onHoverInfo(null);
      return;
    }

    // Priority 0 Purposeful Opening Moves: Exit path hover shows Biome, Location, Distance & Threat (never monster/boss names)
    if (tile.exitInfo) {
      const exitBiomeName = titleCase(tile.exitInfo.biome);
      const exitLocName = titleCase(tile.exitInfo.locationId);
      const rect = this.game.canvas.getBoundingClientRect();
      this.callbacks.onHoverInfo({
        title: `Exit Road: ${exitBiomeName}`,
        lines: [
          `Biome: ${exitBiomeName}`,
          `Destination: ${exitLocName}`,
          `Distance: ${tile.exitInfo.distance} tiles`,
          `Threat: ${tile.exitInfo.threat}`
        ],
        clientX: rect.left + pointer.x,
        clientY: rect.top + pointer.y
      });
      return;
    }

    // Part 5: Location name appears ONCE in title (no duplicate text!), plus Region Summary (Part 1)
    const locName = tile.locationId ? titleCase(tile.locationId) : null;
    const structName = tile.structureName ?? null;
    const biomeName = titleCase(tile.biome);
    const title = locName ?? structName ?? biomeName;

    const lines: string[] = [];
    if (locName || structName) {
      lines.push(`Biome: ${biomeName}`);
    }
    if (tile.surface) {
      lines.push(`Ground: ${titleCase(tile.surface)}`);
    }
    if (tile.transition) {
      lines.push(`Border: ${titleCase(tile.transition)}`);
    }
    if (tile.structureId && tile.structureRole) {
      lines.push(
        tile.structureRole === 'entrance'
          ? 'Walkable entrance doorway'
          : 'Walkable interior (enter through doorway)'
      );
    }

    // Region summary (Part 1: known locations, known threats, unknown count in this region)
    if (tile.regionId) {
      const regionTiles = this.view.tiles.filter((t) => t.regionId === tile.regionId);
      const unknownCount = regionTiles.filter((t) => !t.explored).length;
      const regionThreats = this.view.monsters.filter((m) =>
        regionTiles.some((rt) => rt.x === m.position.x && rt.y === m.position.y)
      ).length;
      if (regionThreats > 0) lines.push(`Known Threats in Region: ${regionThreats}`);
      if (unknownCount > 0) lines.push(`Unexplored in Region: ${unknownCount} tile${unknownCount === 1 ? '' : 's'}`);
    }

    if (tile.isBossTerritory) lines.push('Boss Territory: Ancient dread gathers here');
    if (tile.isCliff || tile.isWall) lines.push('Blocked terrain');
    if (tile.isDangerousVisible) lines.push('Danger: Cracked hazardous ground');
    if (tile.explored && tile.hasCrystal) lines.push('Crystal vein ready to harvest (+2 Arcs)');
    if (tile.building) {
      const bDef = this.content.buildings.find((b) => b.id === tile.building!.buildingId);
      lines.push(`Building: ${bDef?.name ?? titleCase(tile.building.buildingId)} (Stage ${tile.building.stage})`);
    }
    if (tile.explored && tile.droppedItems.length > 0) {
      lines.push(`Items: ${tile.droppedItems.length} dropped item(s)`);
    }

    const mob = this.view.monsters.find((m) => m.position.x === tile.x && m.position.y === tile.y);
    if (mob) {
      lines.push(`Monster: ${mob.name} (${mob.health}/${mob.maxHealth} HP, weak to ${titleCase(mob.weakness)})`);
    }
    if (this.view.boss.spawned && !this.view.boss.defeated && this.view.boss.position?.x === tile.x && this.view.boss.position?.y === tile.y) {
      lines.push(`Boss: ${this.view.boss.name} (${this.view.boss.health}/${this.view.boss.maxHealth} HP)`);
    }

    const rect = this.game.canvas.getBoundingClientRect();
    this.callbacks.onHoverInfo({
      title,
      lines,
      clientX: rect.left + pointer.x,
      clientY: rect.top + pointer.y
    });
  }

  private handlePointerClick(pointer: Phaser.Input.Pointer): void {
    if (!this.view) return;
    const worldPoint = this.cameras.main.getWorldPoint(pointer.x, pointer.y);
    const grid = this.isoToGrid(worldPoint.x, worldPoint.y);
    const tile = this.view.tiles.find((t) => t.x === grid.x && t.y === grid.y);
    if (!tile) return;

    this.selectedTile = { x: grid.x, y: grid.y };
    this.redrawOverlay();

    // Boss click
    if (this.view.boss.spawned && !this.view.boss.defeated && this.view.boss.position?.x === grid.x && this.view.boss.position?.y === grid.y) {
      this.callbacks.onBossClick(grid.x, grid.y);
      return;
    }

    // Monster click
    const mob = this.view.monsters.find((m) => m.position.x === grid.x && m.position.y === grid.y);
    if (mob && this.toolMode.kind !== 'build') {
      this.callbacks.onMonsterClick(mob.id, grid.x, grid.y);
      return;
    }

    // Multi-step cardinal movement along highlighted Speed route!
    if (this.toolMode.kind === 'move' && this.reachablePaths.has(tile.key) && this.callbacks.onMovePath) {
      this.callbacks.onMovePath(this.reachablePaths.get(tile.key)!);
      return;
    }

    this.callbacks.onTileClick(grid.x, grid.y, tile.explored);
  }
}
