// M9: Illustrated Phaser 3 Isometric Board Scene for Hollowhearth.
// Renders hand-textured biome tiles, detailed 3D-painterly sprites for buildings, locations,
// crystals, small monsters, all 6 character standees, and the Boss Titan with rich animations.

import Phaser from 'phaser';
import type { ApiContent, ProjectedGameView, ProjectedTile, ToolMode } from './types';

const TILE_W = 116;
const TILE_H = 58;

function hexToInt(hex: string, fallback = 0xd4a653): number {
  if (!hex || !hex.startsWith('#')) return fallback;
  const parsed = Number.parseInt(hex.slice(1), 16);
  return Number.isNaN(parsed) ? fallback : parsed;
}

function hashTileVariant(x: number, y: number): number {
  const h = Math.abs((x * 73856093) ^ (y * 19349663));
  return h % 3;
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

const BIOME_KEYS = [
  'campsite',
  'frozen_span',
  'overgrown_terraces',
  'lava_depths',
  'desert_sands',
  'sunken_ruins',
  'boss_territory'
];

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
  onTileClick: (x: number, y: number) => void;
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

  private tileLayer!: Phaser.GameObjects.Container;
  private propGfx!: Phaser.GameObjects.Graphics;
  private propSpriteLayer!: Phaser.GameObjects.Container;
  private entityLayer!: Phaser.GameObjects.Container;
  private overlayGfx!: Phaser.GameObjects.Graphics;
  private fxLayer!: Phaser.GameObjects.Container;
  private ambientLayer!: Phaser.GameObjects.Container;

  private tileSprites = new Map<string, Phaser.GameObjects.Image>();
  private propSprites = new Map<string, Phaser.GameObjects.Image>();
  private entitySprites = new Map<string, Phaser.GameObjects.Image>();
  private entityLabels = new Map<string, Phaser.GameObjects.Text>();
  private propLabels: Phaser.GameObjects.Text[] = [];
  private ghostSprite: Phaser.GameObjects.Image | null = null;
  private ambientSparks: Array<{ obj: Phaser.GameObjects.Arc; vx: number; vy: number; baseAlpha: number }> = [];

  private smoothPositions = new Map<string, SmoothPos>();
  private lastGridCoords = new Map<string, { x: number; y: number }>();
  private previouslyExplored = new Set<string>();
  private newlyRevealedTimers = new Map<string, number>();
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
    for (const biome of BIOME_KEYS) {
      for (let v = 0; v < 3; v++) {
        this.load.image(`tile_${biome}_${v}`, `/assets/tiles/${biome}_${v}.png`);
      }
    }
    this.load.image('tile_fog', '/assets/tiles/fog.png');
    this.load.image('tile_boss_fog', '/assets/tiles/boss_fog.png');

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
    this.cameras.main.setBackgroundColor('#0f0d14');
    this.cameras.main.centerOn(0, 0);

    this.tileLayer = this.add.container(0, 0);
    this.propGfx = this.add.graphics();
    this.propSpriteLayer = this.add.container(0, 0);
    this.entityLayer = this.add.container(0, 0);
    this.overlayGfx = this.add.graphics();
    this.fxLayer = this.add.container(0, 0);
    this.ambientLayer = this.add.container(0, 0).setScrollFactor(0);

    this.ghostSprite = this.add.image(0, 0, 'bld_barricade').setOrigin(0.5, 0.84).setVisible(false);
    this.fxLayer.add(this.ghostSprite);

    for (let i = 0; i < 24; i++) {
      const spark = this.add.circle(
        Phaser.Math.Between(0, window.innerWidth),
        Phaser.Math.Between(0, window.innerHeight),
        Phaser.Math.FloatBetween(1.4, 2.8),
        0xffb454,
        0.35
      );
      this.ambientLayer.add(spark);
      this.ambientSparks.push({
        obj: spark,
        vx: Phaser.Math.FloatBetween(-8, 12),
        vy: Phaser.Math.FloatBetween(-26, -10),
        baseAlpha: Phaser.Math.FloatBetween(0.22, 0.52)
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
      const nextZoom = Phaser.Math.Clamp(this.cameras.main.zoom - dy * 0.0008, 0.5, 1.75);
      this.cameras.main.setZoom(nextZoom);
    });

    if (this.view) {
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
      sp.obj.alpha = sp.baseAlpha + Math.sin(time * 0.003 + sp.obj.x) * 0.14;
      if (sp.obj.y < -10) {
        sp.obj.y = this.scale.height + 10;
        sp.obj.x = Phaser.Math.Between(0, this.scale.width);
      }
      if (sp.obj.x < -10) sp.obj.x = this.scale.width + 10;
      if (sp.obj.x > this.scale.width + 10) sp.obj.x = -10;
    }

    for (const [key, remain] of this.newlyRevealedTimers.entries()) {
      const next = remain - delta;
      if (next <= 0) {
        this.newlyRevealedTimers.delete(key);
      } else {
        this.newlyRevealedTimers.set(key, next);
      }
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
          if (tile.explored && !this.previouslyExplored.has(tile.key)) {
            this.newlyRevealedTimers.set(tile.key, 460);
            if (this.assetsReady) this.spawnDustBurst(tile.x, tile.y);
          }
        }
      }
      this.previouslyExplored = new Set(view.tiles.filter((t) => t.explored).map((t) => t.key));

      for (const p of view.players) this.trackMove(`p_${p.id}`, p.position, now, 260);
      for (const m of view.monsters) this.trackMove(`m_${m.id}`, m.position, now, 240);
      if (view.boss.spawned && view.boss.position) this.trackMove('boss', view.boss.position, now, 340);

      if (view.activePlayerId !== this.lastActivePlayerId && this.assetsReady) {
        this.lastActivePlayerId = view.activePlayerId;
        const active = view.players.find((p) => p.id === view.activePlayerId);
        if (active) {
          const iso = this.gridToIso(active.position.x, active.position.y);
          this.cameras.main.pan(iso.x, iso.y, 500, 'Sine.easeInOut');
        }
      }

      if (this.cameras?.main) {
        const bg = view.boss.spawned
          ? view.boss.halfHealthTransformed
            ? '#180c14'
            : '#0f1220'
          : view.round >= 6
            ? '#0c121d'
            : '#110f15';
        this.cameras.main.setBackgroundColor(bg);
      }
    }

    this.view = view;
    if (this.assetsReady) {
      this.syncSprites();
      this.renderDynamicFrame(now);
    }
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
      const hopY = -Math.sin(t * Math.PI) * 18;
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
      const ring = this.add.circle(iso.x, iso.y - 18, 12, 0xffd166, 0.78);
      ring.setStrokeStyle(3, 0xffffff, 0.95);
      this.fxLayer.add(ring);
      this.tweens.add({
        targets: ring,
        scale: 2.9,
        alpha: 0,
        duration: 300,
        ease: 'Cubic.easeOut',
        onComplete: () => ring.destroy()
      });

      for (let i = 0; i < 8; i++) {
        const angle = (Math.PI * 2 * i) / 8 + Math.random() * 0.3;
        const p = this.add.circle(iso.x, iso.y - 18, 3, 0xffb74d, 0.95);
        this.fxLayer.add(p);
        this.tweens.add({
          targets: p,
          x: iso.x + Math.cos(angle) * 36,
          y: iso.y - 18 + Math.sin(angle) * 24,
          alpha: 0,
          scale: 0.2,
          duration: 340,
          onComplete: () => p.destroy()
        });
      }

      if (floatingText) {
        this.spawnFloatingText(iso.x, iso.y - 48, floatingText, color);
      }
    }
  }

  public spawnFloatingText(isoX: number, isoY: number, text: string, color = '#ffe08a'): void {
    if (!this.assetsReady) return;
    const lbl = this.add
      .text(isoX, isoY, text, {
        fontFamily: 'JetBrains Mono, monospace',
        fontSize: '15px',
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
      duration: 950,
      ease: 'Cubic.easeOut',
      onComplete: () => lbl.destroy()
    });
  }

  private spawnDustBurst(gx: number, gy: number): void {
    const iso = this.gridToIso(gx, gy);
    for (let i = 0; i < 6; i++) {
      const a = (Math.PI * 2 * i) / 6;
      const puff = this.add.circle(iso.x, iso.y, 4.5, 0xe8c170, 0.65);
      this.fxLayer.add(puff);
      this.tweens.add({
        targets: puff,
        x: iso.x + Math.cos(a) * 26,
        y: iso.y + Math.sin(a) * 14 - 8,
        alpha: 0,
        scale: 1.9,
        duration: 420,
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
          `Weakness: ${this.view.boss.weakness.toUpperCase()}`,
          this.view.boss.halfHealthTransformed ? 'Phase 2 Transformed' : 'Phase 1'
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
          mob.statChangePopup ? `Growth: ${mob.statChangePopup}` : `Trait: ${mob.trait.replace(/_/g, ' ')}`
        ],
        clientX,
        clientY
      });
      return;
    }

    const tile = this.view.tiles.find((t) => t.x === grid.x && t.y === grid.y);
    if (tile && tile.explored) {
      const lines: string[] = [`Biome: ${tile.biome.replace(/_/g, ' ')}`];
      if (tile.locationId) lines.push(`Location: ${tile.locationId.replace(/_/g, ' ')}`);
      if (tile.building) {
        lines.push(
          `Building: ${tile.building.buildingId.replace(/_/g, ' ')} (Stage ${tile.building.stage}, ${tile.building.health}/${tile.building.maxHealth} HP)`
        );
      }
      if (tile.isCliff || tile.isWall) lines.push('Blocks movement and line of sight');
      if (tile.isDangerousVisible) lines.push('Dangerous ground (2 damage)');
      if (tile.hasCrystal) lines.push('Amethyst Crystal (harvest for Arcs)');
      if (tile.isBossTerritory) lines.push('Boss Territory');
      this.callbacks.onHoverInfo({
        title: `Tile (${tile.x}, ${tile.y})`,
        lines,
        clientX,
        clientY
      });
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
    if (
      mob &&
      (this.toolMode.kind === 'attack' ||
        this.toolMode.kind === 'signature' ||
        this.toolMode.kind === 'card' ||
        this.toolMode.kind === 'spell')
    ) {
      this.callbacks.onMonsterClick(mob.id, grid.x, grid.y);
      return;
    }

    const clickedPlayer = this.view.players.find(
      (p) => !p.eliminated && p.position.x === grid.x && p.position.y === grid.y && p.id !== this.view!.viewerId
    );
    if (clickedPlayer && this.toolMode.kind === 'move') {
      this.callbacks.onPlayerClick(clickedPlayer.id);
    }

    this.callbacks.onTileClick(grid.x, grid.y);
  }

  private syncSprites(): void {
    if (!this.view) return;

    const sortedTiles = [...this.view.tiles].sort((a, b) => a.x + a.y - (b.x + b.y));
    const activePropKeys = new Set<string>();

    for (let i = 0; i < sortedTiles.length; i++) {
      const tile = sortedTiles[i];
      let texKey = tile.isBossTerritory ? 'tile_boss_fog' : 'tile_fog';
      if (tile.explored) {
        const bKey = tile.isBossTerritory ? 'boss_territory' : tile.biome;
        texKey = `tile_${bKey}_${hashTileVariant(tile.x, tile.y)}`;
      }

      let spr = this.tileSprites.get(tile.key);
      if (!spr) {
        spr = this.add.image(0, 0, texKey).setOrigin(0.5, 0.44);
        this.tileLayer.add(spr);
        this.tileSprites.set(tile.key, spr);
      } else if (spr.texture.key !== texKey) {
        spr.setTexture(texKey);
      }
      spr.setScale(TILE_W / 120);
      spr.setDepth(i);

      if (!tile.explored) continue;

      // Illustrated Location landmark sprite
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

      // Illustrated Building sprite (stages 1-3)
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

      // Illustrated Amethyst Crystal Cluster sprite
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
    this.tileLayer.sort('depth');

    for (const [k, spr] of this.propSprites.entries()) {
      if (!activePropKeys.has(k)) {
        spr.destroy();
        this.propSprites.delete(k);
      }
    }

    // Sync Character Standees, Illustrated Monsters, and Boss Titan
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
            fontSize: '11px',
            fontStyle: 'bold',
            color: '#f3eee5',
            stroke: '#0b0910',
            strokeThickness: 3.5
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
            fontSize: '10.5px',
            fontStyle: 'bold',
            color: '#ffd9d9',
            stroke: '#0c0810',
            strokeThickness: 3.5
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
            fontSize: '12px',
            fontStyle: 'bold',
            color: '#f3d285',
            stroke: '#0a070d',
            strokeThickness: 4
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

    const sortedTiles = [...this.view.tiles].sort((a, b) => a.x + a.y - (b.x + b.y));
    for (const tile of sortedTiles) {
      const iso = this.gridToIso(tile.x, tile.y);
      const slideRemain = this.newlyRevealedTimers.get(tile.key) ?? 0;
      const slideY = slideRemain > 0 ? Math.pow(slideRemain / 460, 2) * 34 : 0;

      const spr = this.tileSprites.get(tile.key);
      if (spr) {
        spr.setPosition(iso.x, iso.y + slideY);
        spr.setAlpha(slideRemain > 0 ? 1 - (slideRemain / 460) * 0.5 : 1);
      }

      if (tile.explored) {
        this.positionAndDrawTileProps(tile, iso.x, iso.y + slideY, time);
      }
    }
    this.propSpriteLayer.sort('depth');

    // Hover highlight & illustrated Ghost Building Preview
    if (this.ghostSprite) this.ghostSprite.setVisible(false);
    if (this.hoveredTile) {
      const hPos = this.gridToIso(this.hoveredTile.x, this.hoveredTile.y);
      this.drawDiamond(this.overlayGfx, hPos.x, hPos.y, TILE_W / 2 - 2, TILE_H / 2 - 1, 0xf3d285, 0.14, 0xf3d285, 0.9, 2.2);

      if (this.toolMode.kind === 'build' && this.ghostSprite) {
        const hTile = this.view.tiles.find(
          (t) => t.x === this.hoveredTile!.x && t.y === this.hoveredTile!.y
        );
        if (hTile && hTile.explored) {
          const gTex = buildingTextureKey(this.toolMode.buildingId);
          this.ghostSprite.setTexture(gTex);
          this.ghostSprite.setPosition(hPos.x, hPos.y + 8);
          this.ghostSprite.setScale(58 / Math.max(1, this.ghostSprite.height));
          this.ghostSprite.setTint(0x7ef5b5);
          this.ghostSprite.setAlpha(0.62);
          this.ghostSprite.setVisible(true);
        }
      }
    }

    if (this.view.boss.plannedNextMove) {
      const bp = this.gridToIso(this.view.boss.plannedNextMove.x, this.view.boss.plannedNextMove.y);
      this.drawDiamond(this.overlayGfx, bp.x, bp.y, TILE_W / 2 - 5, TILE_H / 2 - 3, 0xe04545, 0.24, 0xff7575, 0.95, 2.5);
    }

    // Position Illustrated Small Monsters
    for (const mob of this.view.monsters) {
      const pos = this.getInterpolatedIso(`m_${mob.id}`, mob.position, now);
      const bob = Math.sin(time * 0.0046 + mob.position.x) * 2.4;
      const mx = pos.x;
      const my = pos.y + pos.hopY;

      this.overlayGfx.fillStyle(0x000000, 0.5);
      this.overlayGfx.fillEllipse(mx, pos.y + 5, 38, 15);
      this.overlayGfx.lineStyle(2, mob.isFallen ? 0xc084fc : 0xe04545, 0.85);
      this.overlayGfx.strokeEllipse(mx, pos.y + 4, 34, 14);

      const mSpr = this.entitySprites.get(`m_${mob.id}`);
      if (mSpr) {
        const targetH = mob.maxHealth >= 7 ? 74 : 62;
        mSpr.setPosition(mx, my + bob + 4);
        mSpr.setScale(targetH / Math.max(1, mSpr.height));
        mSpr.setDepth(pos.y + 95);
      }

      const barY = my + bob - (mob.maxHealth >= 7 ? 76 : 64);
      const pct = Math.max(0, mob.health / Math.max(1, mob.maxHealth));
      this.overlayGfx.fillStyle(0x110d16, 0.94);
      this.overlayGfx.fillRect(mx - 22, barY, 44, 7);
      this.overlayGfx.fillStyle(mob.isFallen ? 0xa855f7 : 0xe04545, 1);
      this.overlayGfx.fillRect(mx - 21, barY + 1, 42 * pct, 5);

      const mLbl = this.entityLabels.get(`m_${mob.id}`);
      if (mLbl) {
        mLbl.setText(`${mob.name.split(' ')[0]} ${mob.health}/${mob.maxHealth}`);
        mLbl.setPosition(mx, barY - 3);
        mLbl.setDepth(pos.y + 96);
      }
    }

    // Position Character Standees
    const tileBuckets = new Map<string, number>();
    for (const p of this.view.players) {
      const bKey = `${p.position.x},${p.position.y}`;
      const idx = tileBuckets.get(bKey) ?? 0;
      tileBuckets.set(bKey, idx + 1);

      const pos = this.getInterpolatedIso(`p_${p.id}`, p.position, now);
      const ox = idx === 0 ? 0 : (idx % 2 === 1 ? -1 : 1) * 19;
      const oy = idx > 1 ? 10 : 0;
      const px = pos.x + ox;
      const py = pos.y + oy;
      const bob = p.eliminated ? 0 : Math.sin(time * 0.0038 + idx * 1.3) * 2.2;

      const charDef = this.content?.characters.find((c) => c.id === p.characterId);
      const accent = hexToInt(charDef?.accentColor ?? '#d4a653');
      const isActive = p.id === this.view.activePlayerId && !p.eliminated;

      this.overlayGfx.fillStyle(0x000000, 0.54);
      this.overlayGfx.fillEllipse(px, py + 4, 36, 15);
      this.overlayGfx.fillStyle(accent, 0.9);
      this.overlayGfx.lineStyle(2, 0x110d16, 1);
      this.overlayGfx.fillEllipse(px, py + 2, 28, 12);
      this.overlayGfx.strokeEllipse(px, py + 2, 28, 12);

      if (isActive) {
        const pct = Math.max(0, Math.min(1, this.view.timers.turnSecondsRemaining / 45));
        this.overlayGfx.lineStyle(3.5, 0xf3d285, 0.96);
        this.overlayGfx.beginPath();
        this.overlayGfx.arc(px, py + 2, 22, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * pct, false);
        this.overlayGfx.strokePath();
      }

      if (p.traitorBorderTint || p.traitorRevealed) {
        this.overlayGfx.lineStyle(2.5, 0xef4444, 0.95);
        this.overlayGfx.strokeEllipse(px, py + 2, 34, 15);
      }

      const spr = this.entitySprites.get(`p_${p.id}`);
      if (spr) {
        const targetH = 72;
        spr.setPosition(px, py + pos.hopY + bob + 2);
        spr.setScale(targetH / Math.max(1, spr.height));
        spr.setAngle(p.eliminated ? 84 : 0);
        spr.setAlpha(p.eliminated ? 0.5 : 1);
        spr.setDepth(py + 100);
      }

      const lbl = this.entityLabels.get(`p_${p.id}`);
      if (lbl) {
        lbl.setText(`${p.name.slice(0, 10)} ${p.health}/${p.maxHealth}${p.isWizard ? ' ★' : ''}`);
        lbl.setColor(p.id === this.view.viewerId ? '#ffe599' : '#f3eee5');
        lbl.setPosition(px, py + pos.hopY + bob - 72);
        lbl.setDepth(py + 101);
      }
    }

    // Position Boss Titan Standee
    if (this.view.boss.spawned && !this.view.boss.defeated && this.view.boss.position) {
      const pos = this.getInterpolatedIso('boss', this.view.boss.position, now);
      const pulse = Math.sin(time * 0.004) * 3;
      const transformed = this.view.boss.halfHealthTransformed;

      this.overlayGfx.fillStyle(transformed ? 0xdc2626 : 0x7c3aed, 0.34);
      this.overlayGfx.fillEllipse(pos.x, pos.y + 6, transformed ? 76 : 62, transformed ? 34 : 26);
      this.overlayGfx.lineStyle(3, transformed ? 0xffb703 : 0xf43f5e, 0.95);
      this.overlayGfx.strokeEllipse(pos.x, pos.y + 6, transformed ? 76 : 62, transformed ? 34 : 26);

      const bSpr = this.entitySprites.get('boss');
      if (bSpr) {
        const targetH = transformed ? 118 : 102;
        bSpr.setPosition(pos.x, pos.y + pos.hopY + pulse + 6);
        bSpr.setScale(targetH / Math.max(1, bSpr.height));
        bSpr.setTint(transformed ? 0xffc6b8 : 0xffffff);
        bSpr.setDepth(pos.y + 150);
      }

      const bLbl = this.entityLabels.get('boss');
      if (bLbl) {
        bLbl.setText(`${this.view.boss.name} (${this.view.boss.health}/${this.view.boss.maxHealth})`);
        bLbl.setPosition(pos.x, pos.y + pos.hopY + pulse - (transformed ? 120 : 104));
        bLbl.setDepth(pos.y + 151);
      }
    }

    this.entityLayer.sort('depth');
  }

  private positionAndDrawTileProps(tile: ProjectedTile, cx: number, cy: number, time: number): void {
    // Location landmark sprite + subtle glow
    if (tile.locationId) {
      const lSpr = this.propSprites.get(`loc_${tile.key}`);
      if (lSpr) {
        const isCamp = tile.locationId === 'campsite';
        const targetH = isCamp ? 54 : 56;
        lSpr.setPosition(cx, cy + (isCamp ? 14 : 6));
        lSpr.setScale(targetH / Math.max(1, lSpr.height));
        lSpr.setDepth(cy + 10);
      }
      if (tile.locationId === 'campsite') {
        const flick = Math.sin(time * 0.015) * 3;
        this.propGfx.fillStyle(0xff9c2a, 0.22 + Math.sin(time * 0.01) * 0.05);
        this.propGfx.fillEllipse(cx, cy, 82, 40);
        this.propGfx.fillStyle(0xfef08a, 0.85);
        this.propGfx.fillTriangle(cx - 5, cy - 2, cx, cy - 16 - flick, cx + 5, cy - 2);
      } else {
        const tagMap: Record<string, string> = {
          healing_shrine: 'SHRINE',
          market: 'MARKET',
          watchtower: 'TOWER',
          crystal_mine: 'MINE',
          scriptorium: 'SCRIPTORIUM'
        };
        const locLbl = this.add
          .text(cx, cy + 16, tagMap[tile.locationId] ?? tile.locationId.toUpperCase(), {
            fontFamily: 'Cinzel, serif',
            fontSize: '9.5px',
            fontStyle: 'bold',
            color: '#f3d285',
            backgroundColor: 'rgba(15,12,20,0.82)',
            padding: { x: 4, y: 2 }
          })
          .setOrigin(0.5);
        this.propLabels.push(locLbl);
      }
    }

    // Illustrated Building sprite (scales & glows by Stage 1..3)
    if (tile.building) {
      const bSpr = this.propSprites.get(`bld_${tile.key}`);
      if (bSpr) {
        const targetH = 48 + tile.building.stage * 9;
        bSpr.setPosition(cx, cy + 8);
        bSpr.setScale(targetH / Math.max(1, bSpr.height));
        bSpr.setTint(tile.building.stage === 3 ? 0xd9fff8 : tile.building.stage === 2 ? 0xfff0c2 : 0xffffff);
        bSpr.setDepth(cy + 20);
      }
      const bLbl = this.add
        .text(cx, cy - 42 - tile.building.stage * 8, `${tile.building.buildingId.slice(0, 4).toUpperCase()} S${tile.building.stage}`, {
          fontFamily: 'JetBrains Mono, monospace',
          fontSize: '9.5px',
          fontStyle: 'bold',
          color: '#fff6da',
          stroke: '#0d0a12',
          strokeThickness: 3
        })
        .setOrigin(0.5);
      this.propLabels.push(bLbl);
    }

    // Illustrated Amethyst Crystal Cluster sprite with subtle breathing glow
    if (tile.hasCrystal) {
      const cSpr = this.propSprites.get(`crys_${tile.key}`);
      if (cSpr) {
        const pulse = 1 + Math.sin(time * 0.005 + tile.x) * 0.04;
        cSpr.setPosition(cx + 16, cy + 4);
        cSpr.setScale((38 / Math.max(1, cSpr.height)) * pulse);
        cSpr.setDepth(cy + 15);
      }
      this.propGfx.fillStyle(0xa855f7, 0.22 + Math.sin(time * 0.006 + tile.y) * 0.08);
      this.propGfx.fillEllipse(cx + 16, cy + 2, 28, 12);
    }

    // Elevated cliffs / walls
    if (tile.isCliff || tile.isWall) {
      const rockMain = tile.biome === 'frozen_span' ? 0x628fa3 : tile.isWall ? 0x5c5b58 : 0x4b434d;
      const rockDark = tile.biome === 'frozen_span' ? 0x3b6073 : 0x2c2730;
      const rockTop = tile.biome === 'frozen_span' ? 0xc5e4f0 : 0x7c746c;
      this.propGfx.fillStyle(rockMain, 1);
      this.propGfx.lineStyle(2, 0x120f17, 1);
      this.propGfx.fillPoints(
        [
          new Phaser.Geom.Point(cx - 26, cy - 2),
          new Phaser.Geom.Point(cx - 18, cy - 30),
          new Phaser.Geom.Point(cx + 2, cy - 36),
          new Phaser.Geom.Point(cx + 22, cy - 24),
          new Phaser.Geom.Point(cx + 26, cy - 2),
          new Phaser.Geom.Point(cx, cy + 10)
        ],
        true
      );
      this.propGfx.strokePath();
      this.propGfx.fillStyle(rockDark, 0.85);
      this.propGfx.fillTriangle(cx + 2, cy - 36, cx + 26, cy - 2, cx, cy + 10);
      this.propGfx.fillStyle(rockTop, 0.7);
      this.propGfx.fillTriangle(cx - 18, cy - 30, cx + 2, cy - 36, cx - 2, cy - 16);
    }

    if (tile.isDangerousVisible) {
      const crackColor = tile.biome === 'lava_depths' ? 0xff6b2b : 0x180f18;
      this.propGfx.lineStyle(3.5, crackColor, 0.95);
      this.propGfx.lineBetween(cx - 18, cy - 5, cx - 2, cy + 3);
      this.propGfx.lineBetween(cx - 2, cy + 3, cx + 16, cy - 4);
      this.propGfx.lineStyle(1.4, 0xf05252, 0.9);
      this.propGfx.lineBetween(cx - 16, cy - 5, cx - 2, cy + 2);
      this.propGfx.lineBetween(cx - 2, cy + 2, cx + 14, cy - 4);
    }

    if (tile.hasRubble) {
      this.propGfx.fillStyle(0x706c68, 0.9);
      this.propGfx.lineStyle(1.5, 0x141118, 1);
      this.propGfx.fillCircle(cx - 10, cy + 4, 5);
      this.propGfx.fillCircle(cx + 6, cy + 7, 4);
    }

    if (tile.barrier) {
      this.propGfx.lineStyle(3, 0x74c2f7, 0.95);
      this.propGfx.strokeEllipse(cx, cy - 2, 54, 26);
    }

    if (this.colorBlindMode) {
      const sym = BIOME_CB_SYMBOL[tile.biome] ?? '';
      if (sym) {
        const cbLbl = this.add
          .text(cx - 26, cy + 2, sym, {
            fontSize: '11px',
            color: '#ffffff',
            stroke: '#000',
            strokeThickness: 2.5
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
