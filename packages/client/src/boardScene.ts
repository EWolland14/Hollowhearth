// M9: Calm, Readable, High-Polish Isometric Board Scene for Hollowhearth.
// - Huge tiles (240x120), low-saturation seamless biome floors, vivid glowing orange-red Lava Depths
// - Solid dark stone unexplored area (no full-screen grid; subtle grid only on explored tiles)
// - Props strictly on tile edges/corners, icon-only location badges (ZERO text printed on tiles)
// - No character bobbing (optional <1px slow breathing disabled by Reduce Motion)
// - Single soft neutral shadow under feet (no colored ellipses), static gold active ring
// - Non-overlapping screen-space character name plates with role icon + compact HP bar
// - Monster health bar & red target ring only on hover/targetable
// - Dotted move path preview, clamped pan, 5x5 default zoom, double-click recenter

import Phaser from 'phaser';
import type { ApiContent, ProjectedGameView, ProjectedPlayer, ProjectedTile, ToolMode } from './types';

const TILE_W = 240;
const TILE_H = 120;
const WORLD_CANVAS_W = 3200;
const WORLD_CANVAS_H = 1800;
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
  campsite: { left: '#4c3a2b', right: '#33261c', rim: 'rgba(232, 193, 112, 0.25)' },
  sunken_ruins: { left: '#34423b', right: '#222d27', rim: 'rgba(130, 158, 142, 0.22)' },
  overgrown_terraces: { left: '#49543c', right: '#323a29', rim: 'rgba(154, 178, 116, 0.22)' },
  frozen_span: { left: '#4e6f82', right: '#324c5c', rim: 'rgba(196, 224, 238, 0.28)' },
  lava_depths: { left: '#2c2532', right: '#1d1822', rim: 'rgba(255, 112, 38, 0.42)' },
  desert_sands: { left: '#7d6442', right: '#5b472d', rim: 'rgba(220, 192, 140, 0.24)' },
  boss_territory: { left: '#2b3942', right: '#1d2830', rim: 'rgba(128, 174, 192, 0.26)' }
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

export interface ScreenNamePlate {
  id: string;
  shortName: string;
  fullName: string;
  roleIcon: string;
  health: number;
  maxHealth: number;
  isActive: boolean;
  isSelf: boolean;
  x: number;
  y: number;
}

export interface BoardCallbacks {
  onTileClick: (x: number, y: number, tileExplored: boolean) => void;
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
  private propGfx!: Phaser.GameObjects.Graphics;
  private propSpriteLayer!: Phaser.GameObjects.Container;
  private entityLayer!: Phaser.GameObjects.Container;
  private overlayGfx!: Phaser.GameObjects.Graphics;
  private fxLayer!: Phaser.GameObjects.Container;

  private propSprites = new Map<string, Phaser.GameObjects.Image>();
  private entitySprites = new Map<string, Phaser.GameObjects.Image>();
  private badgeObjects: Phaser.GameObjects.GameObject[] = [];
  private ghostSprite: Phaser.GameObjects.Image | null = null;

  private smoothPositions = new Map<string, SmoothPos>();
  private lastGridCoords = new Map<string, { x: number; y: number }>();
  private previouslyExplored = new Set<string>();
  private lastFloorSignature = '';
  private lastActivePlayerId: string | null = null;
  private activeGlowAlpha = 1;
  private hoveredTile: { x: number; y: number } | null = null;
  private selectedTile: { x: number; y: number } | null = null;

  private isDraggingCamera = false;
  private dragStart = { x: 0, y: 0 };
  private camDragStart = { x: 0, y: 0 };
  private dragMoved = false;
  private lastClickTime = 0;

  private worldBounds = { minX: -500, maxX: 500, minY: -320, maxY: 320 };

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
    this.assetsReady = true;
    this.cameras.main.setBackgroundColor('#141319');
    const defaultZoom = this.computeDefaultZoom();
    this.cameras.main.setZoom(defaultZoom);
    this.cameras.main.centerOn(0, 0);

    if (this.textures.exists('worldFloorCanvas')) {
      this.textures.remove('worldFloorCanvas');
    }
    this.floorCanvasTex = this.textures.createCanvas('worldFloorCanvas', WORLD_CANVAS_W, WORLD_CANVAS_H);
    this.floorImage = this.add.image(0, 0, 'worldFloorCanvas').setOrigin(0.5, 0.5);

    this.propGfx = this.add.graphics();
    this.propSpriteLayer = this.add.container(0, 0);
    this.entityLayer = this.add.container(0, 0);
    this.overlayGfx = this.add.graphics();
    this.fxLayer = this.add.container(0, 0);

    this.ghostSprite = this.add.image(0, 0, 'bld_barricade').setOrigin(0.5, 0.84).setVisible(false);
    this.fxLayer.add(this.ghostSprite);

    this.input.on('pointerdown', (pointer: Phaser.Input.Pointer) => {
      this.isDraggingCamera = true;
      this.dragMoved = false;
      this.dragStart = { x: pointer.x, y: pointer.y };
      this.camDragStart = { x: this.cameras.main.scrollX, y: this.cameras.main.scrollY };
    });

    this.input.on('pointermove', (pointer: Phaser.Input.Pointer) => {
      if (this.isDraggingCamera && pointer.isDown) {
        const dx = pointer.x - this.dragStart.x;
        const dy = pointer.y - this.dragStart.y;
        if (Math.hypot(dx, dy) > 6) {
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
      if (!wasDrag) {
        const now = performance.now();
        if (now - this.lastClickTime < 300) {
          // Section 6: Double-click resets camera to active character
          this.recenterOnActive();
          this.lastClickTime = 0;
          return;
        }
        this.lastClickTime = now;
        this.handleClick(pointer);
      }
    });

    this.input.on('wheel', (_pointer: Phaser.Input.Pointer, _objs: unknown, _dx: number, dy: number) => {
      const nextZoom = Phaser.Math.Clamp(this.cameras.main.zoom - dy * 0.0006, 0.45, 1.35);
      this.cameras.main.setZoom(nextZoom);
      this.clampCamera();
    });

    if (this.view) {
      this.rebuildWorldFloor();
      this.syncSprites();
    }
  }

  private computeDefaultZoom(): number {
    // Section 6: Default zoom shows roughly a 5x5 tile area around the active character
    const targetSpanX = TILE_W * 5.2;
    const targetSpanY = TILE_H * 5.8;
    const zx = window.innerWidth / targetSpanX;
    const zy = window.innerHeight / targetSpanY;
    return Phaser.Math.Clamp(Math.min(zx, zy), 0.62, 1.05);
  }

  public recenterOnActive(): void {
    if (!this.assetsReady || !this.view) return;
    const active = this.view.players.find((p) => p.id === this.view!.activePlayerId);
    if (!active) return;
    const iso = this.gridToIso(active.position.x, active.position.y);
    this.cameras.main.zoomTo(this.computeDefaultZoom(), 350, 'Sine.easeInOut');
    this.cameras.main.pan(iso.x, iso.y + 18, 420, 'Sine.easeInOut');
  }

  private clampCamera(): void {
    if (!this.cameras?.main) return;
    const cam = this.cameras.main;
    const cx = cam.scrollX + cam.width / 2;
    const cy = cam.scrollY + cam.height / 2;
    const clampedX = Phaser.Math.Clamp(cx, this.worldBounds.minX, this.worldBounds.maxX);
    const clampedY = Phaser.Math.Clamp(cy, this.worldBounds.minY, this.worldBounds.maxY);
    cam.scrollX = clampedX - cam.width / 2;
    cam.scrollY = clampedY - cam.height / 2;
  }

  public update(time: number, delta: number): void {
    if (this.activeGlowAlpha < 1) {
      this.activeGlowAlpha = Math.min(1, this.activeGlowAlpha + delta / 350);
    }
    if (this.view && this.assetsReady) {
      this.renderDynamicFrame(time);
    }
  }

  public setData(
    content: ApiContent,
    view: ProjectedGameView | null,
    toolMode: ToolMode,
    colorBlind: boolean,
    reduceMotion = false
  ): void {
    this.content = content;
    this.toolMode = toolMode;
    this.colorBlindMode = colorBlind;
    this.reduceMotion = reduceMotion;

    const now = performance.now();
    if (view) {
      if (this.previouslyExplored.size > 0) {
        for (const tile of view.tiles) {
          if (tile.explored && !this.previouslyExplored.has(tile.key) && this.assetsReady && !this.reduceMotion) {
            this.spawnExploreRevealFx(tile.x, tile.y);
          }
        }
      }
      this.previouslyExplored = new Set(view.tiles.filter((t) => t.explored).map((t) => t.key));

      // Addendum D: Only track movement smoothly one character at a time
      for (const p of view.players) this.trackMove(`p_${p.id}`, p.position, now, 280);
      for (const m of view.monsters) this.trackMove(`m_${m.id}`, m.position, now, 260);
      if (view.boss.spawned && view.boss.position) this.trackMove('boss', view.boss.position, now, 340);

      // Update camera clamp bounds from explored tiles
      const explored = view.tiles.filter((t) => t.explored);
      if (explored.length > 0) {
        let minX = Infinity;
        let maxX = -Infinity;
        let minY = Infinity;
        let maxY = -Infinity;
        for (const t of explored) {
          const iso = this.gridToIso(t.x, t.y);
          if (iso.x < minX) minX = iso.x;
          if (iso.x > maxX) maxX = iso.x;
          if (iso.y < minY) minY = iso.y;
          if (iso.y > maxY) maxY = iso.y;
        }
        this.worldBounds = {
          minX: minX - TILE_W * 1.4,
          maxX: maxX + TILE_W * 1.4,
          minY: minY - TILE_H * 1.6,
          maxY: maxY + TILE_H * 1.6
        };
      }

      // Section 6 & Addendum D: Follow active character only on turn switch (smooth gold fade-in)
      if (view.activePlayerId !== this.lastActivePlayerId && this.assetsReady) {
        this.lastActivePlayerId = view.activePlayerId;
        this.activeGlowAlpha = 0.15;
        const active = view.players.find((p) => p.id === view.activePlayerId);
        if (active) {
          const iso = this.gridToIso(active.position.x, active.position.y);
          this.cameras.main.pan(iso.x, iso.y + 18, this.reduceMotion ? 0 : 480, 'Sine.easeInOut');
        }
      }
    }

    this.view = view;
    if (this.assetsReady) {
      const sig = view
        ? view.tiles
            .map(
              (t) =>
                `${t.key}:${t.explored ? t.biome : 'u'}:${t.isCliff ? 1 : 0}:${t.isWall ? 1 : 0}:${t.isDangerousVisible ? 1 : 0}`
            )
            .join('|')
        : '';
      if (sig !== this.lastFloorSignature) {
        this.lastFloorSignature = sig;
        this.rebuildWorldFloor();
      }
      this.syncSprites();
      this.renderDynamicFrame(now);
    }
  }

  /**
   * Paint solid dark stone unexplored background (NO full-screen grid!) and seamless connected
   * explored biome floors with low-opacity grid lines ONLY on explored tiles.
   */
  private rebuildWorldFloor(): void {
    if (!this.floorCanvasTex || !this.view) return;
    const ctx = this.floorCanvasTex.getContext();
    ctx.clearRect(0, 0, WORLD_CANVAS_W, WORLD_CANVAS_H);

    const patterns: Record<string, CanvasPattern | null> = {};
    for (const key of Object.keys(WORLD_TEXTURES)) {
      const src = this.textures.get(`world_${key}`).getSourceImage() as HTMLImageElement | HTMLCanvasElement;
      if (src) patterns[key] = ctx.createPattern(src, 'repeat');
    }

    // Section 1: Unexplored backdrop is solid dark stone with a subtle texture — NO full-screen grid!
    if (patterns.unexplored) {
      ctx.fillStyle = patterns.unexplored;
      ctx.fillRect(0, 0, WORLD_CANVAS_W, WORLD_CANVAS_H);
    } else {
      ctx.fillStyle = '#141319';
      ctx.fillRect(0, 0, WORLD_CANVAS_W, WORLD_CANVAS_H);
    }

    const tileMap = new Map<string, ProjectedTile>(this.view.tiles.map((t) => [t.key, t]));
    const sorted = [...this.view.tiles].sort((a, b) => a.x + a.y - (b.x + b.y));
    const hw = TILE_W / 2;
    const hh = TILE_H / 2;

    // Pass 1: Soft outer explored drop-off stone walls ONLY where neighbors are unexplored
    const skirtDepth = 36;
    for (const t of sorted) {
      if (!t.explored) continue;
      const iso = this.gridToIso(t.x, t.y);
      const cx = WORLD_ORIGIN_X + iso.x;
      const cy = WORLD_ORIGIN_Y + iso.y;
      const bKey = t.isBossTerritory ? 'boss_territory' : t.biome;
      const skirt = BIOME_SKIRT[bKey] ?? BIOME_SKIRT.sunken_ruins;

      const swExplored = tileMap.get(`${t.x},${t.y + 1}`)?.explored;
      const seExplored = tileMap.get(`${t.x + 1},${t.y}`)?.explored;

      if (!swExplored) {
        ctx.beginPath();
        ctx.moveTo(cx - hw, cy);
        ctx.lineTo(cx, cy + hh);
        ctx.lineTo(cx, cy + hh + skirtDepth);
        ctx.lineTo(cx - hw, cy + skirtDepth);
        ctx.closePath();
        ctx.fillStyle = skirt.left;
        ctx.fill();
        ctx.strokeStyle = 'rgba(10, 9, 14, 0.78)';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      if (!seExplored) {
        ctx.beginPath();
        ctx.moveTo(cx + hw, cy);
        ctx.lineTo(cx, cy + hh);
        ctx.lineTo(cx, cy + hh + skirtDepth);
        ctx.lineTo(cx + hw, cy + skirtDepth);
        ctx.closePath();
        ctx.fillStyle = skirt.right;
        ctx.fill();
        ctx.strokeStyle = 'rgba(8, 7, 12, 0.85)';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    }

    // Pass 2: Seamless explored biome floor tiles (single base texture per biome, no seams!)
    for (const t of sorted) {
      if (!t.explored) continue;
      const iso = this.gridToIso(t.x, t.y);
      const cx = WORLD_ORIGIN_X + iso.x;
      const cy = WORLD_ORIGIN_Y + iso.y;
      const bKey = t.isBossTerritory ? 'boss_territory' : t.biome;
      const pat = patterns[bKey];

      ctx.save();
      this.traceDiamond(ctx, cx, cy, hw + 1.5, hh + 0.8);
      ctx.clip();
      if (pat) {
        ctx.fillStyle = pat;
        ctx.fillRect(cx - hw - 2, cy - hh - 2, TILE_W + 4, TILE_H + 4);
      } else {
        ctx.fillStyle = '#3c4048';
        ctx.fill();
      }

      // Warm subtle firelight glow across the Campsite clearing around (0,0)
      if (t.biome === 'campsite') {
        const grad = ctx.createRadialGradient(
          WORLD_ORIGIN_X,
          WORLD_ORIGIN_Y,
          24,
          WORLD_ORIGIN_X,
          WORLD_ORIGIN_Y,
          TILE_W * 1.55
        );
        grad.addColorStop(0, 'rgba(255, 166, 62, 0.32)');
        grad.addColorStop(0.6, 'rgba(220, 120, 42, 0.12)');
        grad.addColorStop(1, 'rgba(14, 10, 8, 0.08)');
        ctx.fillStyle = grad;
        ctx.fillRect(cx - hw - 2, cy - hh - 2, TILE_W + 4, TILE_H + 4);
      }

      // Addendum B: Soft fog fade along edges touching unexplored space
      const edgeFadeDirs = [
        { dx: -1, dy: 0, x0: cx - hw, y0: cy, x1: cx, y1: cy - hh },
        { dx: 0, dy: -1, x0: cx, y0: cy - hh, x1: cx + hw, y1: cy }
      ];
      for (const edge of edgeFadeDirs) {
        if (!tileMap.get(`${t.x + edge.dx},${t.y + edge.dy}`)?.explored) {
          const mx = (edge.x0 + edge.x1) / 2;
          const my = (edge.y0 + edge.y1) / 2;
          const g = ctx.createLinearGradient(mx, my, cx, cy);
          g.addColorStop(0, 'rgba(18, 17, 23, 0.65)');
          g.addColorStop(0.35, 'rgba(18, 17, 23, 0)');
          ctx.fillStyle = g;
          ctx.fillRect(cx - hw - 2, cy - hh - 2, TILE_W + 4, TILE_H + 4);
        }
      }
      ctx.restore();

      // Low-opacity grid ONLY on explored tiles (Section 1)
      ctx.save();
      this.traceDiamond(ctx, cx, cy, hw, hh);
      ctx.strokeStyle = 'rgba(255, 246, 228, 0.11)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.restore();

      // Section 1 & Addendum B: Muted cracked-ground hazard overlay (NOT bright yellow!)
      if (t.isDangerousVisible) {
        ctx.save();
        this.traceDiamond(ctx, cx, cy, hw - 4, hh - 2);
        ctx.fillStyle = 'rgba(218, 92, 38, 0.16)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(22, 14, 18, 0.88)';
        ctx.lineWidth = 4;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(cx - 46, cy - 10);
        ctx.lineTo(cx - 12, cy + 8);
        ctx.lineTo(cx + 18, cy - 4);
        ctx.lineTo(cx + 48, cy + 6);
        ctx.moveTo(cx - 12, cy + 8);
        ctx.lineTo(cx - 26, cy + 20);
        ctx.stroke();
        ctx.strokeStyle = 'rgba(235, 118, 56, 0.65)';
        ctx.lineWidth = 1.6;
        ctx.stroke();
        ctx.restore();
      }
    }

    // Pass 3: Connected extruded Cliffs & Walls matching the biome's exact stone & shading
    const cliffLift = 44;
    for (const t of sorted) {
      if (!t.explored || (!t.isCliff && !t.isWall)) continue;
      const iso = this.gridToIso(t.x, t.y);
      const cx = WORLD_ORIGIN_X + iso.x;
      const cy = WORLD_ORIGIN_Y + iso.y;
      const bKey = t.isBossTerritory ? 'boss_territory' : t.biome;
      const pat = patterns[bKey];
      const skirt = BIOME_SKIRT[bKey] ?? BIOME_SKIRT.sunken_ruins;
      const chw = hw - 2;
      const chh = hh - 1;

      // Soft cast shadow onto neighboring tiles
      ctx.save();
      this.traceDiamond(ctx, cx + 10, cy + 8, chw + 6, chh + 4);
      ctx.fillStyle = 'rgba(8, 6, 12, 0.42)';
      ctx.fill();
      ctx.restore();

      // Only draw exposed side walls when neighbor isn't also a cliff (clean connected walls!)
      const swCliff = Boolean(tileMap.get(`${t.x},${t.y + 1}`)?.isCliff || tileMap.get(`${t.x},${t.y + 1}`)?.isWall);
      const seCliff = Boolean(tileMap.get(`${t.x + 1},${t.y}`)?.isCliff || tileMap.get(`${t.x + 1},${t.y}`)?.isWall);

      if (!swCliff) {
        ctx.beginPath();
        ctx.moveTo(cx - chw, cy - cliffLift);
        ctx.lineTo(cx, cy + chh - cliffLift);
        ctx.lineTo(cx, cy + chh);
        ctx.lineTo(cx - chw, cy);
        ctx.closePath();
        ctx.fillStyle = skirt.left;
        ctx.fill();
        ctx.strokeStyle = 'rgba(12, 10, 16, 0.78)';
        ctx.lineWidth = 2;
        ctx.stroke();
      }

      if (!seCliff) {
        ctx.beginPath();
        ctx.moveTo(cx + chw, cy - cliffLift);
        ctx.lineTo(cx, cy + chh - cliffLift);
        ctx.lineTo(cx, cy + chh);
        ctx.lineTo(cx + chw, cy);
        ctx.closePath();
        ctx.fillStyle = skirt.right;
        ctx.fill();
        ctx.strokeStyle = 'rgba(8, 6, 12, 0.86)';
        ctx.lineWidth = 2;
        ctx.stroke();
      }

      ctx.save();
      this.traceDiamond(ctx, cx, cy - cliffLift, chw, chh);
      ctx.clip();
      if (pat) {
        ctx.fillStyle = pat;
        ctx.fillRect(cx - chw, cy - cliffLift - chh, chw * 2, chh * 2);
      } else {
        ctx.fillStyle = '#484452';
        ctx.fill();
      }
      ctx.fillStyle = 'rgba(255, 248, 232, 0.12)';
      ctx.fillRect(cx - chw, cy - cliffLift - chh, chw * 2, chh * 2);
      ctx.restore();

      ctx.save();
      this.traceDiamond(ctx, cx, cy - cliffLift, chw, chh);
      ctx.strokeStyle = skirt.rim;
      ctx.lineWidth = 1.8;
      ctx.stroke();
      ctx.restore();
    }

    this.floorCanvasTex.refresh();
  }

  private traceDiamond(ctx: CanvasRenderingContext2D, cx: number, cy: number, hw: number, hh: number): void {
    ctx.beginPath();
    ctx.moveTo(cx, cy - hh);
    ctx.lineTo(cx + hw, cy);
    ctx.lineTo(cx, cy + hh);
    ctx.lineTo(cx - hw, cy);
    ctx.closePath();
  }

  private trackMove(entityKey: string, coord: { x: number; y: number }, now: number, duration: number): void {
    const prev = this.lastGridCoords.get(entityKey);
    if (prev && (prev.x !== coord.x || prev.y !== coord.y)) {
      const fromIso = this.gridToIso(prev.x, prev.y);
      const toIso = this.gridToIso(coord.x, coord.y);
      this.smoothPositions.set(entityKey, {
        fromX: fromIso.x,
        fromY: fromIso.y,
        toX: toIso.x,
        toY: toIso.y,
        startTime: now,
        duration: this.reduceMotion ? 1 : duration
      });
    }
    this.lastGridCoords.set(entityKey, { x: coord.x, y: coord.y });
  }

  private getInterpolatedIso(entityKey: string, coord: { x: number; y: number }, now: number): { x: number; y: number } {
    const anim = this.smoothPositions.get(entityKey);
    if (anim) {
      const t = Math.min(1, Math.max(0, (now - anim.startTime) / anim.duration));
      const ease = 1 - Math.pow(1 - t, 3);
      const x = anim.fromX + (anim.toX - anim.fromX) * ease;
      const y = anim.fromY + (anim.toY - anim.fromY) * ease;
      if (t >= 1) this.smoothPositions.delete(entityKey);
      return { x, y };
    }
    return this.gridToIso(coord.x, coord.y);
  }

  public triggerMajorEffect(
    kind: 'shake' | 'flash' | 'combat',
    coord?: { x: number; y: number },
    floatingText?: string,
    color = '#ffd166'
  ): void {
    if (!this.assetsReady || !this.cameras?.main) return;
    if (kind === 'shake' && !this.reduceMotion) {
      this.cameras.main.shake(220, 0.006);
    } else if (kind === 'flash' && !this.reduceMotion) {
      this.cameras.main.shake(300, 0.01);
      this.cameras.main.flash(260, 235, 95, 55);
    } else if (kind === 'combat' && coord) {
      const iso = this.gridToIso(coord.x, coord.y);
      if (!this.reduceMotion) {
        const ring = this.add.circle(iso.x, iso.y - 26, 14, 0xffd166, 0.72);
        ring.setStrokeStyle(3, 0xffffff, 0.9);
        this.fxLayer.add(ring);
        this.tweens.add({
          targets: ring,
          scale: 2.6,
          alpha: 0,
          duration: 280,
          ease: 'Cubic.easeOut',
          onComplete: () => ring.destroy()
        });
      }
      if (floatingText) {
        this.spawnFloatingText(iso.x, iso.y - 72, floatingText, color);
      }
    }
  }

  public spawnFloatingText(isoX: number, isoY: number, text: string, color = '#ffe08a'): void {
    if (!this.assetsReady) return;
    const lbl = this.add
      .text(isoX, isoY, text, {
        fontFamily: 'JetBrains Mono, monospace',
        fontSize: '17px',
        fontStyle: 'bold',
        color,
        stroke: '#0d0a12',
        strokeThickness: 4
      })
      .setOrigin(0.5);
    this.fxLayer.add(lbl);
    this.tweens.add({
      targets: lbl,
      y: isoY - 38,
      alpha: 0,
      duration: 900,
      ease: 'Cubic.easeOut',
      onComplete: () => lbl.destroy()
    });
  }

  private spawnExploreRevealFx(gx: number, gy: number): void {
    const iso = this.gridToIso(gx, gy);
    const ring = this.add.ellipse(iso.x, iso.y, 90, 45, 0xf3d285, 0.25);
    this.fxLayer.add(ring);
    this.tweens.add({
      targets: ring,
      scale: 2.2,
      alpha: 0,
      duration: 420,
      onComplete: () => ring.destroy()
    });
  }

  public screenToTile(clientX: number, clientY: number): { x: number; y: number } | null {
    if (!this.sys?.canvas || !this.cameras?.main) return null;
    const rect = this.sys.canvas.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    const worldPt = this.cameras.main.getWorldPoint(sx, sy);
    return this.isoToGrid(worldPt.x, worldPt.y);
  }

  private gridToIso(gx: number, gy: number): { x: number; y: number } {
    return {
      x: (gx - gy) * (TILE_W / 2),
      y: (gx + gy) * (TILE_H / 2)
    };
  }

  private isoToGrid(ix: number, iy: number): { x: number; y: number } {
    const hw = TILE_W / 2;
    const hh = TILE_H / 2;
    const gx = Math.round((ix / hw + iy / hh) / 2);
    const gy = Math.round((iy / hh - ix / hw) / 2);
    return { x: gx, y: gy };
  }

  private isAdjacentToExplored(x: number, y: number): boolean {
    if (!this.view) return false;
    return this.view.tiles.some(
      (t) => t.explored && Math.max(Math.abs(t.x - x), Math.abs(t.y - y)) === 1
    );
  }

  private updateHover(pointer: Phaser.Input.Pointer): void {
    if (!this.view) return;
    const world = this.cameras.main.getWorldPoint(pointer.x, pointer.y);
    const grid = this.isoToGrid(world.x, world.y);
    this.hoveredTile = grid;
    const ev = pointer.event as MouseEvent | TouchEvent;
    const clientX = 'clientX' in ev ? ev.clientX : (ev.touches?.[0]?.clientX ?? pointer.x);
    const clientY = 'clientY' in ev ? ev.clientY : (ev.touches?.[0]?.clientY ?? pointer.y);

    const tile = this.view.tiles.find((t) => t.x === grid.x && t.y === grid.y);
    if (!tile) {
      this.callbacks.onHoverInfo(null);
      return;
    }

    if (!tile.explored) {
      if (this.isAdjacentToExplored(tile.x, tile.y)) {
        this.callbacks.onHoverInfo({
          title: 'Unexplored Frontier',
          lines: ['Use Explore to uncover this area (+1 Arc)'],
          clientX,
          clientY
        });
      } else {
        this.callbacks.onHoverInfo(null);
      }
      return;
    }

    // Section 5: Tooltip NEVER shows raw coordinates ("Tile (-4,-4)")!
    // Shows: biome name, location name (if any), characters (full name), buildings, monsters, items, danger
    const lines: string[] = [];
    let title = titleCase(tile.biome);

    if (tile.locationId) {
      const locDef = this.content?.locations.find((l) => l.id === tile.locationId);
      const locName = locDef?.name ?? titleCase(tile.locationId);
      title = `${locName} (${title})`;
      if (locDef?.description) lines.push(locDef.description);
    }

    const charsHere = this.view.players.filter(
      (p) => !p.eliminated && p.position.x === grid.x && p.position.y === grid.y
    );
    for (const p of charsHere) {
      const ch = this.content?.characters.find((c) => c.id === p.characterId);
      lines.push(`${ch?.name ?? p.name}: ♥ ${p.health}/${p.maxHealth}`);
    }

    if (
      this.view.boss.spawned &&
      this.view.boss.position &&
      this.view.boss.position.x === grid.x &&
      this.view.boss.position.y === grid.y
    ) {
      lines.push(`Boss: ${this.view.boss.name} (♥ ${this.view.boss.health}/${this.view.boss.maxHealth}, Weak: ${titleCase(this.view.boss.weakness)})`);
    }

    const mobsHere = this.view.monsters.filter((m) => m.position.x === grid.x && m.position.y === grid.y);
    for (const mob of mobsHere) {
      lines.push(`${mob.name}: ♥ ${mob.health}/${mob.maxHealth}, Attack ${mob.attack}, Weak: ${titleCase(mob.weakness)}`);
    }

    if (tile.building) {
      const bDef = this.content?.buildings.find((b) => b.id === tile.building!.buildingId);
      lines.push(`Building: ${bDef?.name ?? titleCase(tile.building.buildingId)} (Stage ${tile.building.stage})`);
    }
    if (tile.hasCrystal) lines.push('Crystal Vein: Harvest for +2 Arcs');
    if (tile.droppedItems.length > 0) lines.push(`Dropped Items: ${tile.droppedItems.length}`);
    if (tile.isCliff || tile.isWall) lines.push('Impassable terrain');
    if (tile.isDangerousVisible) lines.push('Danger: Cracked ground deals 2 damage');

    this.callbacks.onHoverInfo({ title, lines, clientX, clientY });
  }

  private handleClick(pointer: Phaser.Input.Pointer): void {
    if (!this.view) return;
    const world = this.cameras.main.getWorldPoint(pointer.x, pointer.y);
    const grid = this.isoToGrid(world.x, world.y);
    this.selectedTile = { x: grid.x, y: grid.y };

    if (
      this.view.boss.spawned &&
      this.view.boss.position &&
      this.view.boss.position.x === grid.x &&
      this.view.boss.position.y === grid.y
    ) {
      this.callbacks.onBossClick(grid.x, grid.y);
      return;
    }

    const mob = this.view.monsters.find((m) => m.position.x === grid.x && m.position.y === grid.y);
    if (mob) {
      this.callbacks.onMonsterClick(mob.id, grid.x, grid.y);
      return;
    }

    const tile = this.view.tiles.find((t) => t.x === grid.x && t.y === grid.y);
    this.callbacks.onTileClick(grid.x, grid.y, Boolean(tile?.explored));
  }

  private syncSprites(): void {
    if (!this.view) return;
    const activePropKeys = new Set<string>();

    for (const tile of this.view.tiles) {
      if (!tile.explored) continue;

      // Campsite keeps its warm stone firepit center landmark; other locations show clean icon badges (Section 4)
      if (tile.locationId === 'campsite') {
        const pKey = `loc_${tile.key}`;
        activePropKeys.add(pKey);
        let pSpr = this.propSprites.get(pKey);
        if (!pSpr) {
          pSpr = this.add.image(0, 0, 'loc_campsite').setOrigin(0.5, 0.72);
          this.propSpriteLayer.add(pSpr);
          this.propSprites.set(pKey, pSpr);
        }
      }

      // Buildings placed neatly on the north-west edge of the tile (never blocking character center!)
      if (tile.building) {
        const bKey = `bld_${tile.key}`;
        activePropKeys.add(bKey);
        const bTex = buildingTextureKey(tile.building.buildingId);
        let bSpr = this.propSprites.get(bKey);
        if (!bSpr) {
          bSpr = this.add.image(0, 0, bTex).setOrigin(0.5, 0.85);
          this.propSpriteLayer.add(bSpr);
          this.propSprites.set(bKey, bSpr);
        } else if (bSpr.texture.key !== bTex) {
          bSpr.setTexture(bTex);
        }
      }

      // Section 1: Crystal props strictly placed on tile edge/corner, never center
      if (tile.hasCrystal) {
        const cKey = `crys_${tile.key}`;
        activePropKeys.add(cKey);
        let cSpr = this.propSprites.get(cKey);
        if (!cSpr) {
          cSpr = this.add.image(0, 0, 'prop_crystal').setOrigin(0.5, 0.85);
          this.propSpriteLayer.add(cSpr);
          this.propSprites.set(cKey, cSpr);
        }
      }
    }

    for (const [k, spr] of this.propSprites.entries()) {
      if (!activePropKeys.has(k)) {
        spr.destroy();
        this.propSprites.delete(k);
      }
    }

    const activeEntityKeys = new Set<string>();
    for (const p of this.view.players) {
      if (p.eliminated) continue; // Eliminated players appear as Fallen monsters instead
      const key = `p_${p.id}`;
      activeEntityKeys.add(key);
      const texKey = `char_${p.characterId}`;
      let spr = this.entitySprites.get(key);
      if (!spr) {
        spr = this.add.image(0, 0, texKey).setOrigin(0.5, 0.92);
        this.entityLayer.add(spr);
        this.entitySprites.set(key, spr);
      } else if (spr.texture.key !== texKey) {
        spr.setTexture(texKey);
      }
    }

    for (const mob of this.view.monsters) {
      const key = `m_${mob.id}`;
      activeEntityKeys.add(key);
      const mTex = monsterTextureKey(mob);
      let spr = this.entitySprites.get(key);
      if (!spr) {
        spr = this.add.image(0, 0, mTex).setOrigin(0.5, 0.9);
        this.entityLayer.add(spr);
        this.entitySprites.set(key, spr);
      } else if (spr.texture.key !== mTex) {
        spr.setTexture(mTex);
      }
    }

    if (this.view.boss.spawned && !this.view.boss.defeated && this.view.boss.position) {
      activeEntityKeys.add('boss');
      let bSpr = this.entitySprites.get('boss');
      if (!bSpr) {
        bSpr = this.add.image(0, 0, 'boss_titan').setOrigin(0.5, 0.9);
        this.entityLayer.add(bSpr);
        this.entitySprites.set('boss', bSpr);
      }
    }

    for (const [key, spr] of this.entitySprites.entries()) {
      if (!activeEntityKeys.has(key)) {
        spr.destroy();
        this.entitySprites.delete(key);
      }
    }
  }

  private renderDynamicFrame(time: number): void {
    if (!this.view) return;
    const now = performance.now();

    this.propGfx.clear();
    this.overlayGfx.clear();
    for (const b of this.badgeObjects) b.destroy();
    this.badgeObjects = [];

    const self = this.view.players.find((p) => p.id === this.view!.viewerId);
    const isMyTurn = this.view.activePlayerId === this.view.viewerId && !self?.eliminated && this.view.phase === 'active';
    const hasMoveLeft = self && (self.movesRemaining === null || self.movesRemaining === undefined || self.movesRemaining > 0);

    // 1. Valid Move Highlights (Teal outline — Section 9 Color Legend) when in Move mode
    if (isMyTurn && this.toolMode.kind === 'move' && self && hasMoveLeft) {
      for (const tile of this.view.tiles) {
        if (
          tile.explored &&
          !tile.isCliff &&
          !tile.isWall &&
          Math.max(Math.abs(tile.x - self.position.x), Math.abs(tile.y - self.position.y)) === 1
        ) {
          const iso = this.gridToIso(tile.x, tile.y);
          this.drawDiamond(this.overlayGfx, iso.x, iso.y, TILE_W / 2 - 4, TILE_H / 2 - 2, 0x3ec4b6, 0.08, 0x4fd1c5, 0.72, 2);
        }
      }
      // Addendum D: Dotted move route line before confirming a move
      if (this.hoveredTile) {
        const hTile = this.view.tiles.find(
          (t) => t.x === this.hoveredTile!.x && t.y === this.hoveredTile!.y
        );
        if (
          hTile &&
          hTile.explored &&
          !hTile.isCliff &&
          !hTile.isWall &&
          Math.max(Math.abs(hTile.x - self.position.x), Math.abs(hTile.y - self.position.y)) === 1
        ) {
          const a = this.gridToIso(self.position.x, self.position.y);
          const b = this.gridToIso(hTile.x, hTile.y);
          this.drawDottedLine(this.overlayGfx, a.x, a.y, b.x, b.y, 0x5eead4);
        }
      }
    }

    // Explore mode: highlight frontier tiles adjacent to explored area softly in gold
    if (isMyTurn && this.toolMode.kind === 'explore') {
      for (const tile of this.view.tiles) {
        if (!tile.explored && this.isAdjacentToExplored(tile.x, tile.y)) {
          const iso = this.gridToIso(tile.x, tile.y);
          this.drawDiamond(this.overlayGfx, iso.x, iso.y, TILE_W / 2 - 4, TILE_H / 2 - 2, 0xe8c170, 0.1, 0xe8c170, 0.72, 2);
        }
      }
    }

    // Selected tile outline (Gold — Section 9 Color Legend)
    if (this.selectedTile) {
      const sTile = this.view.tiles.find((t) => t.x === this.selectedTile!.x && t.y === this.selectedTile!.y);
      if (sTile && sTile.explored) {
        const sp = this.gridToIso(sTile.x, sTile.y);
        this.drawDiamond(this.overlayGfx, sp.x, sp.y, TILE_W / 2 - 3, TILE_H / 2 - 2, 0xe8c170, 0.07, 0xe8c170, 0.85, 2.2);
      }
    }

    // Ghost building preview
    if (this.ghostSprite) this.ghostSprite.setVisible(false);
    if (this.toolMode.kind === 'build' && this.hoveredTile && this.ghostSprite) {
      const hTile = this.view.tiles.find((t) => t.x === this.hoveredTile!.x && t.y === this.hoveredTile!.y);
      if (hTile && hTile.explored) {
        const hp = this.gridToIso(hTile.x, hTile.y);
        this.ghostSprite.setTexture(buildingTextureKey(this.toolMode.buildingId));
        this.ghostSprite.setPosition(hp.x - 44, hp.y - 4);
        this.ghostSprite.setScale(72 / Math.max(1, this.ghostSprite.height));
        this.ghostSprite.setTint(0x5eead4);
        this.ghostSprite.setAlpha(0.68);
        this.ghostSprite.setVisible(true);
      }
    }

    // 2. Position Tile Props & Icon-Only Location/Building Badges (NO text printed on tiles!)
    for (const tile of this.view.tiles) {
      if (!tile.explored) continue;
      const iso = this.gridToIso(tile.x, tile.y);
      this.positionTilePropsAndBadges(tile, iso.x, iso.y, time, self);
    }
    this.propSpriteLayer.sort('depth');

    // 3. Position Monsters (NO bobbing, NO default ring, NO default text label!)
    // Red target ring ONLY when targetable or hovered; compact HP bar ONLY on hover or when targeted!
    for (const mob of this.view.monsters) {
      const pos = this.getInterpolatedIso(`m_${mob.id}`, mob.position, now);
      const isHovered = this.hoveredTile?.x === mob.position.x && this.hoveredTile?.y === mob.position.y;
      const isTargetable =
        isMyTurn &&
        self &&
        (this.toolMode.kind === 'attack' || this.toolMode.kind === 'signature' || this.toolMode.kind === 'card') &&
        Math.max(Math.abs(self.position.x - mob.position.x), Math.abs(self.position.y - mob.position.y)) <= 3;

      // Single neutral drop shadow
      this.overlayGfx.fillStyle(0x000000, 0.48);
      this.overlayGfx.fillEllipse(pos.x, pos.y + 6, 56, 22);

      // Section 2: Red target ring ONLY when targetable or hovered/selected
      if (isHovered || isTargetable) {
        this.overlayGfx.lineStyle(3, 0xe04545, 0.92);
        this.overlayGfx.strokeEllipse(pos.x, pos.y + 6, 62, 26);
      }

      const mSpr = this.entitySprites.get(`m_${mob.id}`);
      if (mSpr) {
        const targetH = mob.maxHealth >= 7 ? 108 : 94;
        mSpr.setPosition(pos.x, pos.y + 8);
        mSpr.setScale(targetH / Math.max(1, mSpr.height));
        // Fallen characters drawn darker (Section 2)
        mSpr.setTint(mob.isFallen ? 0x9b8db0 : 0xffffff);
        mSpr.setDepth(pos.y + 95);
      }

      // Section 3: Compact health bar above monster ONLY on hover or when targeted
      if (isHovered || isTargetable) {
        const barY = pos.y - (mob.maxHealth >= 7 ? 112 : 98);
        const pct = Math.max(0, mob.health / Math.max(1, mob.maxHealth));
        this.overlayGfx.fillStyle(0x100d15, 0.92);
        this.overlayGfx.fillRoundedRect(pos.x - 28, barY, 56, 8, 3);
        this.overlayGfx.fillStyle(0xe04545, 1);
        this.overlayGfx.fillRoundedRect(pos.x - 27, barY + 1, Math.max(2, 54 * pct), 6, 2);
      }
    }

    // 4. Position Living Characters (NO bobbing! Neutral shadows only! Static gold active ring!)
    const tileBuckets = new Map<string, number>();
    const rawPlates: ScreenNamePlate[] = [];
    const cam = this.cameras.main;
    const rect = this.sys.canvas.getBoundingClientRect();

    for (const p of this.view.players) {
      if (p.eliminated) continue;
      const bKey = `${p.position.x},${p.position.y}`;
      const idx = tileBuckets.get(bKey) ?? 0;
      tileBuckets.set(bKey, idx + 1);

      const pos = this.getInterpolatedIso(`p_${p.id}`, p.position, now);
      const offsets = [
        { x: 0, y: 0 },
        { x: -46, y: -8 },
        { x: 46, y: -8 },
        { x: 0, y: 18 }
      ];
      const off = offsets[idx % offsets.length];
      const px = pos.x + off.x;
      const py = pos.y + off.y;
      const isActive = p.id === this.view.activePlayerId;

      // Section 2: Single soft neutral shadow under feet (NO colored ellipses!)
      this.overlayGfx.fillStyle(0x000000, 0.44);
      this.overlayGfx.fillEllipse(px, py + 6, 54, 21);

      // Section 2: Active character marked by static gold ring with soft glow (fade in/out only)
      if (isActive) {
        this.overlayGfx.fillStyle(0xe8c170, 0.15 * this.activeGlowAlpha);
        this.overlayGfx.fillEllipse(px, py + 6, 74, 32);
        this.overlayGfx.lineStyle(3, 0xf3d285, 0.95 * this.activeGlowAlpha);
        this.overlayGfx.strokeEllipse(px, py + 6, 60, 25);
      }

      const spr = this.entitySprites.get(`p_${p.id}`);
      if (spr) {
        const targetH = 112;
        const baseScale = targetH / Math.max(1, spr.height);
        // Section 2: NO bobbing! Only <1px ultra-slow breathing on active character, disabled by Reduce Motion
        const breath = isActive && !this.reduceMotion ? Math.sin(time * 0.0018) * 0.004 : 0;
        spr.setPosition(px, py + 6);
        spr.setScale(baseScale, baseScale * (1 + breath));
        spr.setDepth(py + 100);
      }

      // Compute screen-space coordinates for clean HTML name plate with collision resolution
      const sx = rect.left + (px - cam.worldView.x) * cam.zoom;
      const sy = rect.top + (py - 114 - cam.worldView.y) * cam.zoom;

      // Hide name plates that drift outside the visible screen area (Section 3)
      if (sx > 20 && sx < window.innerWidth - 20 && sy > 58 && sy < window.innerHeight - 230) {
        const ch = this.content?.characters.find((c) => c.id === p.characterId);
        const shortName = p.name.split(' ')[0];
        rawPlates.push({
          id: p.id,
          shortName: shortName.length > 11 ? `${shortName.slice(0, 10)}…` : shortName,
          fullName: ch?.name ?? p.name,
          roleIcon: ROLE_ICONS[p.characterId] ?? '✦',
          health: p.health,
          maxHealth: p.maxHealth,
          isActive,
          isSelf: p.id === this.view.viewerId,
          x: sx,
          y: sy
        });
      }
    }

    // Section 3: Non-overlapping name plate collision pass
    rawPlates.sort((a, b) => a.y - b.y);
    const PLATE_W = 116;
    const PLATE_H = 34;
    for (let i = 0; i < rawPlates.length; i++) {
      for (let j = 0; j < i; j++) {
        const cur = rawPlates[i];
        const prev = rawPlates[j];
        if (Math.abs(cur.x - prev.x) < PLATE_W && Math.abs(cur.y - prev.y) < PLATE_H) {
          cur.y = prev.y - PLATE_H - 4;
        }
      }
    }
    this.callbacks.onNamePlates?.(rawPlates);

    // 5. Boss Titan Standee
    if (this.view.boss.spawned && !this.view.boss.defeated && this.view.boss.position) {
      const pos = this.getInterpolatedIso('boss', this.view.boss.position, now);
      const transformed = this.view.boss.halfHealthTransformed;
      const isHovered = this.hoveredTile?.x === this.view.boss.position.x && this.hoveredTile?.y === this.view.boss.position.y;

      this.overlayGfx.fillStyle(0x000000, 0.56);
      this.overlayGfx.fillEllipse(pos.x, pos.y + 10, 108, 44);
      if (isHovered || this.toolMode.kind === 'attack' || this.toolMode.kind === 'signature' || this.toolMode.kind === 'card') {
        this.overlayGfx.lineStyle(3.5, 0xe04545, 0.94);
        this.overlayGfx.strokeEllipse(pos.x, pos.y + 10, 114, 48);
      }

      const bSpr = this.entitySprites.get('boss');
      if (bSpr) {
        const targetH = transformed ? 176 : 154;
        bSpr.setPosition(pos.x, pos.y + 10);
        bSpr.setScale(targetH / Math.max(1, bSpr.height));
        bSpr.setTint(transformed ? 0xffc6b8 : 0xffffff);
        bSpr.setDepth(pos.y + 150);
      }
    }

    this.entityLayer.sort('depth');
  }

  private positionTilePropsAndBadges(
    tile: ProjectedTile,
    cx: number,
    cy: number,
    time: number,
    self: ProjectedPlayer | undefined
  ): void {
    // Campsite roaring stone firepit in center of (0,0)
    if (tile.locationId === 'campsite') {
      const lSpr = this.propSprites.get(`loc_${tile.key}`);
      if (lSpr) {
        lSpr.setPosition(cx, cy + 16);
        lSpr.setScale(106 / Math.max(1, lSpr.height));
        lSpr.setDepth(cy + 10);
      }
      const flick = this.reduceMotion ? 0 : Math.sin(time * 0.012) * 3;
      this.propGfx.fillStyle(0xff9c2a, 0.22);
      this.propGfx.fillEllipse(cx, cy + 2, 160, 78);
      this.propGfx.fillStyle(0xf97316, 0.9);
      this.propGfx.fillTriangle(cx - 15, cy + 2, cx, cy - 28 - flick, cx + 15, cy + 2);
      this.propGfx.fillStyle(0xfef08a, 0.95);
      this.propGfx.fillTriangle(cx - 7, cy + 2, cx, cy - 16 - flick * 0.6, cx + 7, cy + 2);
    } else if (tile.locationId) {
      // Section 4 & Addendum B: Locations shown as small icon badge ONLY (NO text printed on tile!)
      const bx = cx + 48;
      const by = cy - 18;
      this.propGfx.fillStyle(0x16131f, 0.92);
      this.propGfx.lineStyle(2, 0xd4a653, 0.9);
      this.propGfx.fillCircle(bx, by, 15);
      this.propGfx.strokeCircle(bx, by, 15);
      const icon = LOCATION_ICONS[tile.locationId] ?? '✦';
      const iconTxt = this.add.text(bx, by, icon, { fontSize: '14px' }).setOrigin(0.5);
      this.badgeObjects.push(iconTxt);
    }

    // Buildings placed neatly on NW corner with stage visual size + numeric stage badge ONLY (no text!)
    if (tile.building) {
      const bSpr = this.propSprites.get(`bld_${tile.key}`);
      const bx = cx - 44;
      const by = cy - 4;
      if (bSpr) {
        const targetH = 60 + tile.building.stage * 10;
        bSpr.setPosition(bx, by);
        bSpr.setScale(targetH / Math.max(1, bSpr.height));
        bSpr.setTint(tile.building.stage === 3 ? 0xd9fff8 : tile.building.stage === 2 ? 0xfff0c2 : 0xffffff);
        bSpr.setDepth(cy + 20);
      }
      // Section 9: Teal glow on interactable buildings adjacent to player
      if (self && Math.max(Math.abs(self.position.x - tile.x), Math.abs(self.position.y - tile.y)) <= 1) {
        this.propGfx.lineStyle(2, 0x4fd1c5, 0.72);
        this.propGfx.strokeEllipse(bx, by, 54, 22);
      }
      // Small numeric stage badge pip (no text)
      const pipX = bx + 22;
      const pipY = by - 54;
      this.propGfx.fillStyle(0x15121d, 0.94);
      this.propGfx.lineStyle(1.8, 0xe8c170, 0.95);
      this.propGfx.fillCircle(pipX, pipY, 10);
      this.propGfx.strokeCircle(pipX, pipY, 10);
      const pipTxt = this.add
        .text(pipX, pipY, String(tile.building.stage), {
          fontFamily: 'JetBrains Mono, monospace',
          fontSize: '11px',
          fontStyle: 'bold',
          color: '#f3d285'
        })
        .setOrigin(0.5);
      this.badgeObjects.push(pipTxt);
    }

    // Crystal prop placed cleanly on east corner, never center
    if (tile.hasCrystal) {
      const cSpr = this.propSprites.get(`crys_${tile.key}`);
      if (cSpr) {
        cSpr.setPosition(cx + 56, cy + 4);
        cSpr.setScale(48 / Math.max(1, cSpr.height));
        cSpr.setDepth(cy + 15);
      }
    }

    if (tile.barrier) {
      this.propGfx.lineStyle(3, 0x4fd1c5, 0.88);
      this.propGfx.strokeEllipse(cx, cy, 96, 46);
    }

    if (this.colorBlindMode) {
      const sym = BIOME_CB_SYMBOL[tile.biome] ?? '';
      if (sym) {
        const cbLbl = this.add
          .text(cx - 64, cy + 4, sym, {
            fontSize: '12px',
            color: '#f3eee5',
            stroke: '#000',
            strokeThickness: 2.5
          })
          .setOrigin(0.5);
        this.badgeObjects.push(cbLbl);
      }
    }
  }

  private drawDottedLine(
    gfx: Phaser.GameObjects.Graphics,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    color: number
  ): void {
    const steps = 9;
    gfx.fillStyle(color, 0.9);
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      gfx.fillCircle(x1 + (x2 - x1) * t, y1 + (y2 - y1) * t, 3.2);
    }
  }

  private drawDiamond(
    gfx: Phaser.GameObjects.Graphics,
    cx: number,
    cy: number,
    hw: number,
    hh: number,
    fill: number,
    fillAlpha: number,
    stroke: number,
    strokeAlpha: number,
    lineWidth: number
  ): void {
    gfx.fillStyle(fill, fillAlpha);
    gfx.lineStyle(lineWidth, stroke, strokeAlpha);
    gfx.beginPath();
    gfx.moveTo(cx, cy - hh);
    gfx.lineTo(cx + hw, cy);
    gfx.lineTo(cx, cy + hh);
    gfx.lineTo(cx - hw, cy);
    gfx.closePath();
    gfx.fillPath();
    gfx.strokePath();
  }
}
