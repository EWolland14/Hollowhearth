// M9: Seamless World-Space Illustrated Phaser 3 Isometric Board for Hollowhearth.
// Features large spacious tiles (196x98), continuous world-aligned biome paintings from reference art,
// integrated extruded biome cliffs, blazing central Campfire Hearth, illustrated props/monsters/standees,
// direct click-to-move/explore/attack interactions, and rich animations.

import Phaser from 'phaser';
import type { ApiContent, ProjectedGameView, ProjectedTile, ToolMode } from './types';

const TILE_W = 196;
const TILE_H = 98;
const WORLD_CANVAS_W = 2800;
const WORLD_CANVAS_H = 1600;
const WORLD_ORIGIN_X = WORLD_CANVAS_W / 2;
const WORLD_ORIGIN_Y = WORLD_CANVAS_H / 2;

function hexToInt(hex: string, fallback = 0xd4a653): number {
  if (!hex || !hex.startsWith('#')) return fallback;
  const parsed = Number.parseInt(hex.slice(1), 16);
  return Number.isNaN(parsed) ? fallback : parsed;
}

const BIOME_CB_SYMBOL: Record<string, string> = {
  campsite: '☀',
  frozen_span: '❄',
  overgrown_terraces: '♣',
  lava_depths: '▲',
  desert_sands: '◆',
  sunken_ruins: '≈'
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
  campsite: '/assets/worlds/campsite.jpg',
  sunken_ruins: '/assets/worlds/sunken_ruins.jpg',
  overgrown_terraces: '/assets/worlds/overgrown_terraces.jpg',
  frozen_span: '/assets/worlds/frozen_span.jpg',
  lava_depths: '/assets/worlds/lava_depths.jpg',
  desert_sands: '/assets/worlds/desert_sands.jpg',
  boss_territory: '/assets/worlds/boss_territory.jpg'
};

const BIOME_SKIRT_COLORS: Record<string, { left: string; right: string; rim: string }> = {
  campsite: { left: '#5e452f', right: '#3d2c1e', rim: 'rgba(244, 184, 102, 0.35)' },
  sunken_ruins: { left: '#3c4c43', right: '#25322b', rim: 'rgba(148, 178, 158, 0.25)' },
  overgrown_terraces: { left: '#586346', right: '#39422c', rim: 'rgba(176, 206, 120, 0.28)' },
  frozen_span: { left: '#5a8399', right: '#37586b', rim: 'rgba(220, 245, 255, 0.38)' },
  lava_depths: { left: '#382a3b', right: '#231926', rim: 'rgba(255, 118, 46, 0.38)' },
  desert_sands: { left: '#8d6c40', right: '#664c2b', rim: 'rgba(248, 218, 152, 0.3)' },
  boss_territory: { left: '#234452', right: '#152b36', rim: 'rgba(120, 224, 232, 0.42)' }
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
    case 'forge_pit':
      return 'bld_forge_pit';
    case 'hearth_turret':
      return 'bld_hearth_turret';
    case 'ice_wall':
      return 'bld_ice_wall';
    case 'sun_shade':
      return 'loc_market';
    default:
      return 'bld_barricade';
  }
}

function locationTextureKey(locationId: string): string {
  switch (locationId) {
    case 'campsite':
      return 'loc_campsite';
    case 'healing_shrine':
      return 'loc_healing_shrine';
    case 'market':
      return 'loc_market';
    case 'crystal_mine':
      return 'loc_crystal_mine';
    case 'watchtower':
      return 'bld_barricade';
    case 'scriptorium':
      return 'prop_artifact_helm';
    default:
      return 'loc_healing_shrine';
  }
}

function monsterTextureKey(mob: { biome?: string; isFallen?: boolean }): string {
  if (mob.isFallen) return 'mob_fallen';
  const key = `mob_${mob.biome ?? 'sunken_ruins'}`;
  return PROP_ASSETS[key] ? key : 'mob_sunken_ruins';
}

export interface BoardCallbacks {
  onTileClick: (x: number, y: number, tileExplored: boolean) => void;
  onMonsterClick: (monsterId: string, x: number, y: number) => void;
  onBossClick: (x: number, y: number) => void;
  onPlayerClick: (playerId: string) => void;
  onHoverInfo: (info: { title: string; lines: string[]; clientX: number; clientY: number } | null) => void;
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
  private callbacks: BoardCallbacks;
  private assetsReady = false;

  private floorCanvasTex: Phaser.Textures.CanvasTexture | null = null;
  private floorImage: Phaser.GameObjects.Image | null = null;
  private propGfx!: Phaser.GameObjects.Graphics;
  private propSpriteLayer!: Phaser.GameObjects.Container;
  private entityLayer!: Phaser.GameObjects.Container;
  private overlayGfx!: Phaser.GameObjects.Graphics;
  private fxLayer!: Phaser.GameObjects.Container;
  private ambientLayer!: Phaser.GameObjects.Container;

  private propSprites = new Map<string, Phaser.GameObjects.Image>();
  private entitySprites = new Map<string, Phaser.GameObjects.Image>();
  private entityLabels = new Map<string, Phaser.GameObjects.Text>();
  private propLabels: Phaser.GameObjects.Text[] = [];
  private ghostSprite: Phaser.GameObjects.Image | null = null;
  private ambientSparks: Array<{ obj: Phaser.GameObjects.Arc; vx: number; vy: number; baseAlpha: number }> = [];

  private smoothPositions = new Map<string, SmoothPos>();
  private lastGridCoords = new Map<string, { x: number; y: number }>();
  private previouslyExplored = new Set<string>();
  private lastFloorSignature = '';
  private lastActivePlayerId: string | null = null;
  private hoveredTile: { x: number; y: number } | null = null;

  private isDraggingCamera = false;
  private dragStart = { x: 0, y: 0 };
  private camDragStart = { x: 0, y: 0 };
  private dragMoved = false;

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
    this.cameras.main.setBackgroundColor('#0c0b12');
    this.cameras.main.setZoom(0.92);
    this.cameras.main.centerOn(0, 0);

    // Create high-resolution world-space CanvasTexture for seamless connected biome ground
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
    this.ambientLayer = this.add.container(0, 0).setScrollFactor(0);

    this.ghostSprite = this.add.image(0, 0, 'bld_barricade').setOrigin(0.5, 0.84).setVisible(false);
    this.fxLayer.add(this.ghostSprite);

    for (let i = 0; i < 20; i++) {
      const spark = this.add.circle(
        Phaser.Math.Between(0, window.innerWidth),
        Phaser.Math.Between(0, window.innerHeight),
        Phaser.Math.FloatBetween(1.4, 2.6),
        0xffb454,
        0.3
      );
      this.ambientLayer.add(spark);
      this.ambientSparks.push({
        obj: spark,
        vx: Phaser.Math.FloatBetween(-7, 11),
        vy: Phaser.Math.FloatBetween(-22, -9),
        baseAlpha: Phaser.Math.FloatBetween(0.18, 0.45)
      });
    }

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
        }
      }
      this.updateHover(pointer);
    });

    this.input.on('pointerup', (pointer: Phaser.Input.Pointer) => {
      const wasDrag = this.dragMoved;
      this.isDraggingCamera = false;
      this.dragMoved = false;
      if (!wasDrag) {
        this.handleClick(pointer);
      }
    });

    this.input.on('wheel', (_pointer: Phaser.Input.Pointer, _objs: unknown, _dx: number, dy: number) => {
      const nextZoom = Phaser.Math.Clamp(this.cameras.main.zoom - dy * 0.0007, 0.48, 1.45);
      this.cameras.main.setZoom(nextZoom);
    });

    if (this.view) {
      this.rebuildWorldFloor();
      this.syncSprites();
    }
  }

  public update(time: number, delta: number): void {
    const dt = delta / 1000;
    const isBoss = Boolean(this.view?.boss.spawned);
    const sparkColor = isBoss ? 0xc084fc : 0xffb454;

    for (const sp of this.ambientSparks) {
      sp.obj.x += sp.vx * dt;
      sp.obj.y += sp.vy * dt;
      sp.obj.fillColor = sparkColor;
      sp.obj.alpha = sp.baseAlpha + Math.sin(time * 0.003 + sp.obj.x) * 0.12;
      if (sp.obj.y < -10) {
        sp.obj.y = this.scale.height + 10;
        sp.obj.x = Phaser.Math.Between(0, this.scale.width);
      }
      if (sp.obj.x < -10) sp.obj.x = this.scale.width + 10;
      if (sp.obj.x > this.scale.width + 10) sp.obj.x = -10;
    }

    if (this.view && this.assetsReady) {
      this.renderDynamicFrame(time);
    }
  }

  public setData(content: ApiContent, view: ProjectedGameView | null, toolMode: ToolMode, colorBlind: boolean): void {
    this.content = content;
    this.toolMode = toolMode;
    this.colorBlindMode = colorBlind;

    const now = performance.now();
    if (view) {
      if (this.previouslyExplored.size > 0) {
        for (const tile of view.tiles) {
          if (tile.explored && !this.previouslyExplored.has(tile.key) && this.assetsReady) {
            this.spawnExploreRevealFx(tile.x, tile.y);
          }
        }
      }
      this.previouslyExplored = new Set(view.tiles.filter((t) => t.explored).map((t) => t.key));

      for (const p of view.players) this.trackMove(`p_${p.id}`, p.position, now, 280);
      for (const m of view.monsters) this.trackMove(`m_${m.id}`, m.position, now, 250);
      if (view.boss.spawned && view.boss.position) this.trackMove('boss', view.boss.position, now, 360);

      if (view.activePlayerId !== this.lastActivePlayerId && this.assetsReady) {
        this.lastActivePlayerId = view.activePlayerId;
        const active = view.players.find((p) => p.id === view.activePlayerId);
        if (active) {
          const iso = this.gridToIso(active.position.x, active.position.y);
          this.cameras.main.pan(iso.x, iso.y, 520, 'Sine.easeInOut');
        }
      }

      if (this.cameras?.main) {
        const bg = view.boss.spawned
          ? view.boss.halfHealthTransformed
            ? '#160b12'
            : '#0c101b'
          : view.round >= 6
            ? '#0a0f19'
            : '#0d0c13';
        this.cameras.main.setBackgroundColor(bg);
      }
    }

    this.view = view;
    if (this.assetsReady) {
      const sig = view
        ? view.tiles
            .map((t) => `${t.key}:${t.explored ? t.biome : 'f'}:${t.isCliff ? 1 : 0}:${t.isWall ? 1 : 0}:${t.isDangerousVisible ? 1 : 0}:${t.isBossTerritory ? 1 : 0}`)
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
   * Paint the entire explored world into one continuous, seamless world-space isometric painting.
   * Tiles of the same biome connect invisibly with zero choppy tile borders; 3D drop-off cliffs only
   * appear along outer explored edges; cliffs/walls extrude seamlessly out of the biome's own rock!
   */
  private rebuildWorldFloor(): void {
    if (!this.floorCanvasTex || !this.view) return;
    const ctx = this.floorCanvasTex.getContext();
    ctx.clearRect(0, 0, WORLD_CANVAS_W, WORLD_CANVAS_H);

    // Build reusable CanvasPatterns for every biome's seamless hand-painted reference map
    const patterns: Record<string, CanvasPattern | null> = {};
    for (const key of Object.keys(WORLD_TEXTURES)) {
      const src = this.textures.get(`world_${key}`).getSourceImage() as HTMLImageElement | HTMLCanvasElement;
      if (src) patterns[key] = ctx.createPattern(src, 'repeat');
    }

    const tileMap = new Map<string, ProjectedTile>(this.view.tiles.map((t) => [t.key, t]));
    const sorted = [...this.view.tiles].sort((a, b) => a.x + a.y - (b.x + b.y));
    const hw = TILE_W / 2;
    const hh = TILE_H / 2;

    // Only show fog frontier tiles adjacent to explored land (keeps the world clean & organic, NOT a giant grid box!)
    const isNearExplored = (t: ProjectedTile): boolean => {
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          if (dx === 0 && dy === 0) continue;
          if (tileMap.get(`${t.x + dx},${t.y + dy}`)?.explored) return true;
        }
      }
      return false;
    };

    // Pass 1: Soft mist diamonds for immediately explorable fog frontier tiles
    for (const t of sorted) {
      if (t.explored || !isNearExplored(t)) continue;
      const iso = this.gridToIso(t.x, t.y);
      const cx = WORLD_ORIGIN_X + iso.x;
      const cy = WORLD_ORIGIN_Y + iso.y;
      ctx.save();
      this.traceDiamond(ctx, cx, cy, hw, hh);
      ctx.fillStyle = t.isBossTerritory ? 'rgba(62, 32, 88, 0.42)' : 'rgba(30, 27, 44, 0.46)';
      ctx.fill();
      ctx.strokeStyle = t.isBossTerritory ? 'rgba(176, 112, 235, 0.55)' : 'rgba(212, 166, 83, 0.22)';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([6, 6]);
      ctx.stroke();
      ctx.restore();
    }

    // Pass 2: Outer 3D stone/earth cliff drop-off skirts ONLY on outer edges of explored terrain
    const skirtDepth = 34;
    for (const t of sorted) {
      if (!t.explored) continue;
      const iso = this.gridToIso(t.x, t.y);
      const cx = WORLD_ORIGIN_X + iso.x;
      const cy = WORLD_ORIGIN_Y + iso.y;
      const bKey = t.isBossTerritory ? 'boss_territory' : t.biome;
      const skirt = BIOME_SKIRT_COLORS[bKey] ?? BIOME_SKIRT_COLORS.sunken_ruins;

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
        ctx.strokeStyle = 'rgba(10, 8, 14, 0.72)';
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
        ctx.strokeStyle = 'rgba(8, 6, 12, 0.8)';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    }

    // Pass 3: Continuous world-space painted biome ground (zero borders between connected tiles!)
    for (const t of sorted) {
      if (!t.explored) continue;
      const iso = this.gridToIso(t.x, t.y);
      const cx = WORLD_ORIGIN_X + iso.x;
      const cy = WORLD_ORIGIN_Y + iso.y;
      const bKey = t.isBossTerritory ? 'boss_territory' : t.biome;
      const pat = patterns[bKey];

      ctx.save();
      // Slightly overdraw by 1.5px so zero subpixel gaps appear between connected neighbors
      this.traceDiamond(ctx, cx, cy, hw + 1.5, hh + 0.8);
      ctx.clip();
      if (pat) {
        ctx.fillStyle = pat;
        ctx.fillRect(cx - hw - 2, cy - hh - 2, TILE_W + 4, TILE_H + 4);
      } else {
        ctx.fillStyle = '#3c4048';
        ctx.fill();
      }

      // Subtle warm firelight pool over the Campsite clearing
      if (t.biome === 'campsite') {
        const grad = ctx.createRadialGradient(
          WORLD_ORIGIN_X,
          WORLD_ORIGIN_Y,
          20,
          WORLD_ORIGIN_X,
          WORLD_ORIGIN_Y,
          TILE_W * 1.45
        );
        grad.addColorStop(0, 'rgba(255, 168, 64, 0.34)');
        grad.addColorStop(0.55, 'rgba(235, 122, 36, 0.14)');
        grad.addColorStop(1, 'rgba(18, 12, 8, 0.18)');
        ctx.fillStyle = grad;
        ctx.fillRect(cx - hw - 2, cy - hh - 2, TILE_W + 4, TILE_H + 4);
      }
      ctx.restore();

      // Delicate faint grid overlay (soft & unobtrusive)
      ctx.save();
      this.traceDiamond(ctx, cx, cy, hw, hh);
      ctx.strokeStyle = 'rgba(255, 245, 224, 0.13)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.restore();

      // Visible dangerous terrain fractures embedded directly into the ground
      if (t.isDangerousVisible) {
        ctx.save();
        ctx.strokeStyle = t.biome === 'lava_depths' ? '#ff6420' : '#120b14';
        ctx.lineWidth = 5;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(cx - 34, cy - 8);
        ctx.lineTo(cx - 6, cy + 5);
        ctx.lineTo(cx + 28, cy - 6);
        ctx.stroke();
        ctx.strokeStyle = '#ff5454';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.restore();
      }
    }

    // Pass 4: Integrated world-textured Cliff & Wall terrain extrusions (feel physically carved out of the world!)
    const cliffLift = 42;
    for (const t of sorted) {
      if (!t.explored || (!t.isCliff && !t.isWall)) continue;
      const iso = this.gridToIso(t.x, t.y);
      const cx = WORLD_ORIGIN_X + iso.x;
      const cy = WORLD_ORIGIN_Y + iso.y;
      const bKey = t.isBossTerritory ? 'boss_territory' : t.biome;
      const pat = patterns[bKey];
      const skirt = BIOME_SKIRT_COLORS[bKey] ?? BIOME_SKIRT_COLORS.sunken_ruins;
      const chw = hw - 6;
      const chh = hh - 3;

      // Ground cast ambient shadow blending the cliff base into the world floor
      ctx.save();
      this.traceDiamond(ctx, cx + 10, cy + 8, chw + 8, chh + 4);
      ctx.fillStyle = 'rgba(6, 5, 10, 0.48)';
      ctx.fill();
      ctx.restore();

      // Left extruded cliff face (world-textured + shaded)
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(cx - chw, cy - cliffLift);
      ctx.lineTo(cx, cy + chh - cliffLift);
      ctx.lineTo(cx, cy + chh);
      ctx.lineTo(cx - chw, cy);
      ctx.closePath();
      ctx.fillStyle = skirt.left;
      ctx.fill();
      if (pat) {
        ctx.globalAlpha = 0.35;
        ctx.fillStyle = pat;
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      ctx.strokeStyle = 'rgba(12, 10, 16, 0.85)';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();

      // Right extruded cliff face (deeper shadow)
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(cx + chw, cy - cliffLift);
      ctx.lineTo(cx, cy + chh - cliffLift);
      ctx.lineTo(cx, cy + chh);
      ctx.lineTo(cx + chw, cy);
      ctx.closePath();
      ctx.fillStyle = skirt.right;
      ctx.fill();
      if (pat) {
        ctx.globalAlpha = 0.25;
        ctx.fillStyle = pat;
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      ctx.strokeStyle = 'rgba(8, 6, 12, 0.9)';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();

      // Raised world-textured plateau cap
      ctx.save();
      this.traceDiamond(ctx, cx, cy - cliffLift, chw, chh);
      ctx.clip();
      if (pat) {
        ctx.fillStyle = pat;
        ctx.fillRect(cx - chw, cy - cliffLift - chh, chw * 2, chh * 2);
      } else {
        ctx.fillStyle = '#524c58';
        ctx.fill();
      }
      // Sun/moonlight top highlight
      ctx.fillStyle = 'rgba(255, 248, 232, 0.14)';
      ctx.fillRect(cx - chw, cy - cliffLift - chh, chw * 2, chh * 2);
      ctx.restore();

      ctx.save();
      this.traceDiamond(ctx, cx, cy - cliffLift, chw, chh);
      ctx.strokeStyle = skirt.rim;
      ctx.lineWidth = 2;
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
        duration
      });
    }
    this.lastGridCoords.set(entityKey, { x: coord.x, y: coord.y });
  }

  private getInterpolatedIso(entityKey: string, coord: { x: number; y: number }, now: number): { x: number; y: number; hopY: number } {
    const anim = this.smoothPositions.get(entityKey);
    if (anim) {
      const t = Math.min(1, Math.max(0, (now - anim.startTime) / anim.duration));
      const ease = 1 - Math.pow(1 - t, 3);
      const x = anim.fromX + (anim.toX - anim.fromX) * ease;
      const y = anim.fromY + (anim.toY - anim.fromY) * ease;
      const hopY = -Math.sin(t * Math.PI) * 24;
      if (t >= 1) this.smoothPositions.delete(entityKey);
      return { x, y, hopY };
    }
    const iso = this.gridToIso(coord.x, coord.y);
    return { x: iso.x, y: iso.y, hopY: 0 };
  }

  public triggerMajorEffect(
    kind: 'shake' | 'flash' | 'combat',
    coord?: { x: number; y: number },
    floatingText?: string,
    color = '#ffd166'
  ): void {
    if (!this.assetsReady || !this.cameras?.main) return;
    if (kind === 'shake') {
      this.cameras.main.shake(280, 0.008);
    } else if (kind === 'flash') {
      this.cameras.main.shake(380, 0.013);
      this.cameras.main.flash(360, 235, 95, 55);
    } else if (kind === 'combat' && coord) {
      const iso = this.gridToIso(coord.x, coord.y);
      const ring = this.add.circle(iso.x, iso.y - 26, 16, 0xffd166, 0.78);
      ring.setStrokeStyle(3.5, 0xffffff, 0.95);
      this.fxLayer.add(ring);
      this.tweens.add({
        targets: ring,
        scale: 3.1,
        alpha: 0,
        duration: 320,
        ease: 'Cubic.easeOut',
        onComplete: () => ring.destroy()
      });

      for (let i = 0; i < 9; i++) {
        const angle = (Math.PI * 2 * i) / 9 + Math.random() * 0.3;
        const p = this.add.circle(iso.x, iso.y - 26, 3.5, 0xffb74d, 0.95);
        this.fxLayer.add(p);
        this.tweens.add({
          targets: p,
          x: iso.x + Math.cos(angle) * 48,
          y: iso.y - 26 + Math.sin(angle) * 32,
          alpha: 0,
          scale: 0.2,
          duration: 360,
          onComplete: () => p.destroy()
        });
      }

      if (floatingText) {
        this.spawnFloatingText(iso.x, iso.y - 68, floatingText, color);
      }
    }
  }

  public spawnFloatingText(isoX: number, isoY: number, text: string, color = '#ffe08a'): void {
    if (!this.assetsReady) return;
    const lbl = this.add
      .text(isoX, isoY, text, {
        fontFamily: 'JetBrains Mono, monospace',
        fontSize: '18px',
        fontStyle: 'bold',
        color,
        stroke: '#0d0a12',
        strokeThickness: 4.5
      })
      .setOrigin(0.5);
    this.fxLayer.add(lbl);
    this.tweens.add({
      targets: lbl,
      y: isoY - 46,
      alpha: 0,
      duration: 980,
      ease: 'Cubic.easeOut',
      onComplete: () => lbl.destroy()
    });
  }

  private spawnExploreRevealFx(gx: number, gy: number): void {
    const iso = this.gridToIso(gx, gy);
    for (let i = 0; i < 8; i++) {
      const a = (Math.PI * 2 * i) / 8;
      const puff = this.add.circle(iso.x, iso.y, 6, 0xf3d285, 0.6);
      this.fxLayer.add(puff);
      this.tweens.add({
        targets: puff,
        x: iso.x + Math.cos(a) * 44,
        y: iso.y + Math.sin(a) * 24 - 10,
        alpha: 0,
        scale: 2.2,
        duration: 480,
        onComplete: () => puff.destroy()
      });
    }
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

  private updateHover(pointer: Phaser.Input.Pointer): void {
    if (!this.view) return;
    const world = this.cameras.main.getWorldPoint(pointer.x, pointer.y);
    const grid = this.isoToGrid(world.x, world.y);
    this.hoveredTile = grid;
    const ev = pointer.event as MouseEvent | TouchEvent;
    const clientX = 'clientX' in ev ? ev.clientX : (ev.touches?.[0]?.clientX ?? pointer.x);
    const clientY = 'clientY' in ev ? ev.clientY : (ev.touches?.[0]?.clientY ?? pointer.y);

    if (
      this.view.boss.spawned &&
      this.view.boss.position &&
      this.view.boss.position.x === grid.x &&
      this.view.boss.position.y === grid.y
    ) {
      this.callbacks.onHoverInfo({
        title: `${this.view.boss.name} (Boss)`,
        lines: [
          `HP: ${this.view.boss.health} / ${this.view.boss.maxHealth}`,
          `Weakness: ${this.view.boss.weakness.toUpperCase()}`
        ],
        clientX,
        clientY
      });
      return;
    }

    const mob = this.view.monsters.find((m) => m.position.x === grid.x && m.position.y === grid.y);
    if (mob) {
      this.callbacks.onHoverInfo({
        title: `${mob.name}${mob.isFallen ? ' (Fallen)' : ''}`,
        lines: [
          `HP: ${mob.health} / ${mob.maxHealth} | ATK: ${mob.attack} (${mob.damageType})`,
          `Weakness: ${mob.weakness.toUpperCase()}`,
          `Click to Attack`
        ],
        clientX,
        clientY
      });
      return;
    }

    const tile = this.view.tiles.find((t) => t.x === grid.x && t.y === grid.y);
    if (tile && tile.explored) {
      const lines: string[] = [tile.biome.replace(/_/g, ' ')];
      if (tile.locationId) lines.push(`Location: ${tile.locationId.replace(/_/g, ' ')}`);
      if (tile.building) lines.push(`Building: ${tile.building.buildingId.replace(/_/g, ' ')} Stage ${tile.building.stage}`);
      if (tile.hasCrystal) lines.push('Crystal Vein (Click while standing to Harvest)');
      if (tile.isDangerousVisible) lines.push('Dangerous Terrain');
      if (tile.isCliff || tile.isWall) lines.push('Impassable Cliff');
      this.callbacks.onHoverInfo({ title: tile.locationId ? tile.locationId.replace(/_/g, ' ').toUpperCase() : tile.biome.replace(/_/g, ' ').toUpperCase(), lines, clientX, clientY });
      return;
    }

    this.callbacks.onHoverInfo(null);
  }

  private handleClick(pointer: Phaser.Input.Pointer): void {
    if (!this.view) return;
    const world = this.cameras.main.getWorldPoint(pointer.x, pointer.y);
    const grid = this.isoToGrid(world.x, world.y);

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

      if (tile.locationId) {
        const pKey = `loc_${tile.key}`;
        activePropKeys.add(pKey);
        const lTex = locationTextureKey(tile.locationId);
        let pSpr = this.propSprites.get(pKey);
        if (!pSpr) {
          pSpr = this.add.image(0, 0, lTex).setOrigin(0.5, 0.78);
          this.propSpriteLayer.add(pSpr);
          this.propSprites.set(pKey, pSpr);
        } else if (pSpr.texture.key !== lTex) {
          pSpr.setTexture(lTex);
        }
      }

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

      let lbl = this.entityLabels.get(key);
      if (!lbl) {
        lbl = this.add
          .text(0, 0, '', {
            fontFamily: 'Plus Jakarta Sans, sans-serif',
            fontSize: '12px',
            fontStyle: 'bold',
            color: '#f3eee5',
            stroke: '#0b0910',
            strokeThickness: 4
          })
          .setOrigin(0.5, 1);
        this.entityLayer.add(lbl);
        this.entityLabels.set(key, lbl);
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

      let lbl = this.entityLabels.get(key);
      if (!lbl) {
        lbl = this.add
          .text(0, 0, '', {
            fontFamily: 'JetBrains Mono, monospace',
            fontSize: '11.5px',
            fontStyle: 'bold',
            color: '#ffd9d9',
            stroke: '#0c0810',
            strokeThickness: 4
          })
          .setOrigin(0.5, 1);
        this.entityLayer.add(lbl);
        this.entityLabels.set(key, lbl);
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
      let bLbl = this.entityLabels.get('boss');
      if (!bLbl) {
        bLbl = this.add
          .text(0, 0, '', {
            fontFamily: 'Cinzel, serif',
            fontSize: '14px',
            fontStyle: 'bold',
            color: '#f3d285',
            stroke: '#0a070d',
            strokeThickness: 4.5
          })
          .setOrigin(0.5, 1);
        this.entityLayer.add(bLbl);
        this.entityLabels.set('boss', bLbl);
      }
    }

    for (const [key, spr] of this.entitySprites.entries()) {
      if (!activeEntityKeys.has(key)) {
        spr.destroy();
        this.entitySprites.delete(key);
      }
    }
    for (const [key, lbl] of this.entityLabels.entries()) {
      if (!activeEntityKeys.has(key)) {
        lbl.destroy();
        this.entityLabels.delete(key);
      }
    }
  }

  private renderDynamicFrame(time: number): void {
    if (!this.view) return;
    const now = performance.now();

    this.propGfx.clear();
    this.overlayGfx.clear();
    for (const l of this.propLabels) l.destroy();
    this.propLabels = [];

    for (const tile of this.view.tiles) {
      if (!tile.explored) continue;
      const iso = this.gridToIso(tile.x, tile.y);
      this.positionAndDrawTileProps(tile, iso.x, iso.y, time);
    }
    this.propSpriteLayer.sort('depth');

    if (this.ghostSprite) this.ghostSprite.setVisible(false);
    if (this.hoveredTile) {
      const hPos = this.gridToIso(this.hoveredTile.x, this.hoveredTile.y);
      this.drawDiamond(this.overlayGfx, hPos.x, hPos.y, TILE_W / 2 - 2, TILE_H / 2 - 1, 0xf3d285, 0.14, 0xf3d285, 0.85, 2.2);

      if (this.toolMode.kind === 'build' && this.ghostSprite) {
        const hTile = this.view.tiles.find(
          (t) => t.x === this.hoveredTile!.x && t.y === this.hoveredTile!.y
        );
        if (hTile && hTile.explored) {
          const gTex = buildingTextureKey(this.toolMode.buildingId);
          this.ghostSprite.setTexture(gTex);
          this.ghostSprite.setPosition(hPos.x, hPos.y + 10);
          this.ghostSprite.setScale(88 / Math.max(1, this.ghostSprite.height));
          this.ghostSprite.setTint(0x7ef5b5);
          this.ghostSprite.setAlpha(0.65);
          this.ghostSprite.setVisible(true);
        }
      }
    }

    if (this.view.boss.plannedNextMove) {
      const bp = this.gridToIso(this.view.boss.plannedNextMove.x, this.view.boss.plannedNextMove.y);
      this.drawDiamond(this.overlayGfx, bp.x, bp.y, TILE_W / 2 - 6, TILE_H / 2 - 3, 0xe04545, 0.24, 0xff7575, 0.95, 2.5);
    }

    // Illustrated Small Monsters
    for (const mob of this.view.monsters) {
      const pos = this.getInterpolatedIso(`m_${mob.id}`, mob.position, now);
      const bob = Math.sin(time * 0.0046 + mob.position.x) * 2.5;
      const mx = pos.x;
      const my = pos.y + pos.hopY;

      this.overlayGfx.fillStyle(0x000000, 0.5);
      this.overlayGfx.fillEllipse(mx, pos.y + 8, 56, 22);
      this.overlayGfx.lineStyle(2.2, mob.isFallen ? 0xc084fc : 0xe04545, 0.88);
      this.overlayGfx.strokeEllipse(mx, pos.y + 6, 48, 20);

      const mSpr = this.entitySprites.get(`m_${mob.id}`);
      if (mSpr) {
        const targetH = mob.maxHealth >= 7 ? 108 : 92;
        mSpr.setPosition(mx, my + bob + 8);
        mSpr.setScale(targetH / Math.max(1, mSpr.height));
        mSpr.setDepth(pos.y + 95);
      }

      const barY = my + bob - (mob.maxHealth >= 7 ? 110 : 94);
      const pct = Math.max(0, mob.health / Math.max(1, mob.maxHealth));
      this.overlayGfx.fillStyle(0x110d16, 0.94);
      this.overlayGfx.fillRect(mx - 28, barY, 56, 8);
      this.overlayGfx.fillStyle(mob.isFallen ? 0xa855f7 : 0xe04545, 1);
      this.overlayGfx.fillRect(mx - 27, barY + 1, 54 * pct, 6);

      const mLbl = this.entityLabels.get(`m_${mob.id}`);
      if (mLbl) {
        mLbl.setText(`${mob.name.split(' ')[0]} ${mob.health}/${mob.maxHealth}`);
        mLbl.setPosition(mx, barY - 4);
        mLbl.setDepth(pos.y + 96);
      }
    }

    // Illustrated Character Standees (spacious offsets so players NEVER overlap!)
    const tileBuckets = new Map<string, number>();
    for (const p of this.view.players) {
      const bKey = `${p.position.x},${p.position.y}`;
      const idx = tileBuckets.get(bKey) ?? 0;
      tileBuckets.set(bKey, idx + 1);

      const pos = this.getInterpolatedIso(`p_${p.id}`, p.position, now);
      const offsets = [
        { x: 0, y: 0 },
        { x: -34, y: -6 },
        { x: 34, y: -6 },
        { x: 0, y: 16 }
      ];
      const off = offsets[idx % offsets.length];
      const px = pos.x + off.x;
      const py = pos.y + off.y;
      const bob = p.eliminated ? 0 : Math.sin(time * 0.0038 + idx * 1.3) * 2.5;

      const charDef = this.content?.characters.find((c) => c.id === p.characterId);
      const accent = hexToInt(charDef?.accentColor ?? '#d4a653');
      const isActive = p.id === this.view.activePlayerId && !p.eliminated;

      this.overlayGfx.fillStyle(0x000000, 0.56);
      this.overlayGfx.fillEllipse(px, py + 7, 52, 20);
      this.overlayGfx.fillStyle(accent, 0.9);
      this.overlayGfx.lineStyle(2, 0x110d16, 1);
      this.overlayGfx.fillEllipse(px, py + 4, 42, 16);
      this.overlayGfx.strokeEllipse(px, py + 4, 42, 16);

      if (isActive) {
        const pct = Math.max(0, Math.min(1, this.view.timers.turnSecondsRemaining / 45));
        this.overlayGfx.lineStyle(4, 0xf3d285, 0.98);
        this.overlayGfx.beginPath();
        this.overlayGfx.arc(px, py + 4, 30, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * pct, false);
        this.overlayGfx.strokePath();
      }

      if (p.traitorBorderTint || p.traitorRevealed) {
        this.overlayGfx.lineStyle(3, 0xef4444, 0.95);
        this.overlayGfx.strokeEllipse(px, py + 4, 48, 20);
      }

      const spr = this.entitySprites.get(`p_${p.id}`);
      if (spr) {
        const targetH = 104;
        spr.setPosition(px, py + pos.hopY + bob + 4);
        spr.setScale(targetH / Math.max(1, spr.height));
        spr.setAngle(p.eliminated ? 84 : 0);
        spr.setAlpha(p.eliminated ? 0.5 : 1);
        spr.setDepth(py + 100);
      }

      const lbl = this.entityLabels.get(`p_${p.id}`);
      if (lbl) {
        lbl.setText(`${p.name.slice(0, 12)} ${p.health}/${p.maxHealth}${p.isWizard ? ' ★' : ''}`);
        lbl.setColor(p.id === this.view.viewerId ? '#ffe599' : '#f3eee5');
        lbl.setPosition(px, py + pos.hopY + bob - 102);
        lbl.setDepth(py + 101);
      }
    }

    // Boss Titan Standee
    if (this.view.boss.spawned && !this.view.boss.defeated && this.view.boss.position) {
      const pos = this.getInterpolatedIso('boss', this.view.boss.position, now);
      const pulse = Math.sin(time * 0.004) * 3.5;
      const transformed = this.view.boss.halfHealthTransformed;

      this.overlayGfx.fillStyle(transformed ? 0xdc2626 : 0x7c3aed, 0.34);
      this.overlayGfx.fillEllipse(pos.x, pos.y + 10, transformed ? 110 : 90, transformed ? 46 : 38);
      this.overlayGfx.lineStyle(3.5, transformed ? 0xffb703 : 0xf43f5e, 0.95);
      this.overlayGfx.strokeEllipse(pos.x, pos.y + 10, transformed ? 110 : 90, transformed ? 46 : 38);

      const bSpr = this.entitySprites.get('boss');
      if (bSpr) {
        const targetH = transformed ? 168 : 146;
        bSpr.setPosition(pos.x, pos.y + pos.hopY + pulse + 10);
        bSpr.setScale(targetH / Math.max(1, bSpr.height));
        bSpr.setTint(transformed ? 0xffc6b8 : 0xffffff);
        bSpr.setDepth(pos.y + 150);
      }

      const bLbl = this.entityLabels.get('boss');
      if (bLbl) {
        bLbl.setText(`${this.view.boss.name} (${this.view.boss.health}/${this.view.boss.maxHealth})`);
        bLbl.setPosition(pos.x, pos.y + pos.hopY + pulse - (transformed ? 170 : 148));
        bLbl.setDepth(pos.y + 151);
      }
    }

    this.entityLayer.sort('depth');
  }

  private positionAndDrawTileProps(tile: ProjectedTile, cx: number, cy: number, time: number): void {
    if (tile.locationId) {
      const lSpr = this.propSprites.get(`loc_${tile.key}`);
      if (lSpr) {
        const isCamp = tile.locationId === 'campsite';
        const targetH = isCamp ? 96 : 86;
        lSpr.setPosition(cx, cy + (isCamp ? 24 : 10));
        lSpr.setScale(targetH / Math.max(1, lSpr.height));
        lSpr.setDepth(cy + 10);
      }
      if (tile.locationId === 'campsite') {
        const flick = Math.sin(time * 0.014) * 5;
        const flick2 = Math.cos(time * 0.019) * 3;
        // Rich glowing hearth light + lively animated campfire flames
        this.propGfx.fillStyle(0xff9c2a, 0.25 + Math.sin(time * 0.01) * 0.06);
        this.propGfx.fillEllipse(cx, cy + 2, 148, 72);
        this.propGfx.fillStyle(0xf97316, 0.92);
        this.propGfx.fillTriangle(cx - 16, cy + 4, cx + flick2, cy - 30 - flick, cx + 16, cy + 4);
        this.propGfx.fillStyle(0xfef08a, 0.96);
        this.propGfx.fillTriangle(cx - 8, cy + 4, cx - flick2 * 0.5, cy - 18 - flick * 0.7, cx + 8, cy + 4);
      } else {
        const tagMap: Record<string, string> = {
          healing_shrine: 'SHRINE',
          market: 'MARKET',
          watchtower: 'TOWER',
          crystal_mine: 'MINE',
          scriptorium: 'SCRIPTORIUM'
        };
        const locLbl = this.add
          .text(cx, cy + 24, tagMap[tile.locationId] ?? tile.locationId.toUpperCase(), {
            fontFamily: 'Cinzel, serif',
            fontSize: '11px',
            fontStyle: 'bold',
            color: '#f3d285',
            backgroundColor: 'rgba(15,12,20,0.82)',
            padding: { x: 6, y: 2 }
          })
          .setOrigin(0.5);
        this.propLabels.push(locLbl);
      }
    }

    if (tile.building) {
      const bSpr = this.propSprites.get(`bld_${tile.key}`);
      if (bSpr) {
        const targetH = 74 + tile.building.stage * 12;
        bSpr.setPosition(cx, cy + 12);
        bSpr.setScale(targetH / Math.max(1, bSpr.height));
        bSpr.setTint(tile.building.stage === 3 ? 0xd9fff8 : tile.building.stage === 2 ? 0xfff0c2 : 0xffffff);
        bSpr.setDepth(cy + 20);
      }
      const bLbl = this.add
        .text(cx, cy - 66 - tile.building.stage * 10, `${tile.building.buildingId.slice(0, 4).toUpperCase()} S${tile.building.stage}`, {
          fontFamily: 'JetBrains Mono, monospace',
          fontSize: '10.5px',
          fontStyle: 'bold',
          color: '#fff6da',
          stroke: '#0d0a12',
          strokeThickness: 3.5
        })
        .setOrigin(0.5);
      this.propLabels.push(bLbl);
    }

    if (tile.hasCrystal) {
      const cSpr = this.propSprites.get(`crys_${tile.key}`);
      if (cSpr) {
        const pulse = 1 + Math.sin(time * 0.005 + tile.x) * 0.04;
        cSpr.setPosition(cx + 28, cy + 6);
        cSpr.setScale((58 / Math.max(1, cSpr.height)) * pulse);
        cSpr.setDepth(cy + 15);
      }
      this.propGfx.fillStyle(0xa855f7, 0.24 + Math.sin(time * 0.006 + tile.y) * 0.08);
      this.propGfx.fillEllipse(cx + 28, cy + 4, 44, 18);
    }

    if (tile.barrier) {
      this.propGfx.lineStyle(3.5, 0x74c2f7, 0.95);
      this.propGfx.strokeEllipse(cx, cy - 2, 86, 40);
    }

    if (this.colorBlindMode) {
      const sym = BIOME_CB_SYMBOL[tile.biome] ?? '';
      if (sym) {
        const cbLbl = this.add
          .text(cx - 46, cy + 2, sym, {
            fontSize: '13px',
            color: '#ffffff',
            stroke: '#000',
            strokeThickness: 3
          })
          .setOrigin(0.5);
        this.propLabels.push(cbLbl);
      }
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
