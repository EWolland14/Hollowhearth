// M9: Phaser 3 Isometric Board Scene for Hollowhearth.

import Phaser from 'phaser';
import type { ApiContent, ProjectedGameView, ProjectedTile, ToolMode } from './types';

const TILE_W = 88;
const TILE_H = 44;

function hexToInt(hex: string, fallback = 0x555555): number {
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

export interface BoardCallbacks {
  onTileClick: (x: number, y: number) => void;
  onMonsterClick: (monsterId: string, x: number, y: number) => void;
  onBossClick: (x: number, y: number) => void;
  onPlayerClick: (playerId: string) => void;
  onHoverInfo: (info: { title: string; lines: string[]; clientX: number; clientY: number } | null) => void;
}

export class HollowhearthBoardScene extends Phaser.Scene {
  private content: ApiContent | null = null;
  private view: ProjectedGameView | null = null;
  private toolMode: ToolMode = { kind: 'move' };
  private colorBlindMode = false;
  private callbacks: BoardCallbacks;

  private worldLayer!: Phaser.GameObjects.Container;
  private tileGfx!: Phaser.GameObjects.Graphics;
  private overlayGfx!: Phaser.GameObjects.Graphics;
  private fxLayer!: Phaser.GameObjects.Container;
  private labelObjects: Phaser.GameObjects.GameObject[] = [];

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

  public create(): void {
    this.cameras.main.setBackgroundColor('#131119');
    this.cameras.main.centerOn(0, 0);

    this.worldLayer = this.add.container(0, 0);
    this.tileGfx = this.add.graphics();
    this.overlayGfx = this.add.graphics();
    this.fxLayer = this.add.container(0, 0);
    this.worldLayer.add([this.tileGfx, this.overlayGfx, this.fxLayer]);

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
      const nextZoom = Phaser.Math.Clamp(this.cameras.main.zoom - dy * 0.0008, 0.55, 1.8);
      this.cameras.main.setZoom(nextZoom);
    });
  }

  public update(_time: number, delta: number): void {
    // Animate newly revealed tile slide-in & subtle breathing idle motion
    let needsRedraw = false;
    for (const [key, t] of this.newlyRevealedTimers.entries()) {
      const next = t - delta;
      if (next <= 0) {
        this.newlyRevealedTimers.delete(key);
      } else {
        this.newlyRevealedTimers.set(key, next);
      }
      needsRedraw = true;
    }
    if (needsRedraw || this.view) {
      this.redraw();
    }
  }

  public setData(content: ApiContent, view: ProjectedGameView | null, toolMode: ToolMode, colorBlind: boolean): void {
    this.content = content;
    this.toolMode = toolMode;
    this.colorBlindMode = colorBlind;

    if (view) {
      // Detect newly explored tiles for slide-in animation
      if (this.previouslyExplored.size > 0) {
        for (const tile of view.tiles) {
          if (tile.explored && !this.previouslyExplored.has(tile.key)) {
            this.newlyRevealedTimers.set(tile.key, 420);
          }
        }
      }
      this.previouslyExplored = new Set(view.tiles.filter((t) => t.explored).map((t) => t.key));

      // Camera smoothly follows the active player on turn switch
      if (view.activePlayerId !== this.lastActivePlayerId) {
        this.lastActivePlayerId = view.activePlayerId;
        const active = view.players.find((p) => p.id === view.activePlayerId);
        if (active) {
          const pos = this.gridToIso(active.position.x, active.position.y);
          this.cameras.main.pan(pos.x, pos.y, 450, 'Sine.easeInOut');
        }
      }

      // Dynamic lighting palette shift (warm campsite -> cooler mystical -> dark crimson boss)
      const bg = view.boss.spawned
        ? view.boss.halfHealthTransformed
          ? '#1e1018'
          : '#141522'
        : view.round >= 6
          ? '#111622'
          : '#181416';
      this.cameras.main.setBackgroundColor(bg);
    }

    this.view = view;
    this.redraw();
  }

  public triggerMajorEffect(kind: 'shake' | 'flash' | 'combat', coord?: { x: number; y: number }): void {
    if (!this.cameras?.main) return;
    if (kind === 'shake') {
      this.cameras.main.shake(260, 0.008);
    } else if (kind === 'flash') {
      this.cameras.main.shake(340, 0.012);
      this.cameras.main.flash(320, 240, 90, 60);
    } else if (kind === 'combat' && coord) {
      const iso = this.gridToIso(coord.x, coord.y);
      const slash = this.add.circle(iso.x, iso.y - 10, 14, 0xffd166, 0.85);
      this.fxLayer.add(slash);
      this.tweens.add({
        targets: slash,
        scale: 2.6,
        alpha: 0,
        duration: 280,
        onComplete: () => slash.destroy()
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

    // Check if hovering over Boss or Monster
    if (
      this.view.boss.spawned &&
      this.view.boss.position &&
      this.view.boss.position.x === grid.x &&
      this.view.boss.position.y === grid.y
    ) {
      this.callbacks.onHoverInfo({
        title: `${this.view.boss.name} (BOSS)`,
        lines: [
          `HP: ${this.view.boss.health} / ${this.view.boss.maxHealth}`,
          `Weakness: ${this.view.boss.weakness.toUpperCase()}`,
          this.view.boss.halfHealthTransformed ? 'Phase 2 Transformed!' : 'Phase 1'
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
          mob.statChangePopup ? `Growth: ${mob.statChangePopup}` : `Trait: ${mob.trait}`
        ],
        clientX,
        clientY
      });
      return;
    }

    const tile = this.view.tiles.find((t) => t.x === grid.x && t.y === grid.y);
    if (tile && tile.explored) {
      const lines: string[] = [`Biome: ${tile.biome.replace('_', ' ')}`];
      if (tile.locationId) lines.push(`Location: ${tile.locationId.replace('_', ' ')}`);
      if (tile.building) lines.push(`Building: ${tile.building.buildingId} (Stage ${tile.building.stage}, ${tile.building.health}/${tile.building.maxHealth} HP)`);
      if (tile.isCliff || tile.isWall) lines.push('Blocks movement & line of sight');
      if (tile.isDangerousVisible) lines.push('⚠ Dangerous ground!');
      if (tile.hasCrystal) lines.push('✦ Crystal (harvest for Arcs)');
      if (tile.isBossTerritory) lines.push('☠ Boss Territory');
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
    if (mob && (this.toolMode.kind === 'attack' || this.toolMode.kind === 'signature' || this.toolMode.kind === 'card' || this.toolMode.kind === 'spell')) {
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

  private getBiomeColor(biomeId: string): { fill: number; stroke: number } {
    const b = this.content?.biomes.find((x) => x.id === biomeId);
    if (b && Array.isArray(b.palette) && b.palette.length >= 2) {
      return { fill: hexToInt(b.palette[0], 0x3f4f59), stroke: hexToInt(b.palette[1], 0x20282e) };
    }
    return { fill: 0x22202b, stroke: 0x353042 };
  }

  private redraw(): void {
    if (!this.tileGfx || !this.overlayGfx || !this.view) return;
    this.tileGfx.clear();
    this.overlayGfx.clear();
    for (const obj of this.labelObjects) obj.destroy();
    this.labelObjects = [];

    const now = performance.now();
    const sortedTiles = [...this.view.tiles].sort((a, b) => a.x + a.y - (b.x + b.y));

    for (const tile of sortedTiles) {
      this.drawTile(tile);
    }

    // Ghost preview for building placement
    if (this.toolMode.kind === 'build' && this.hoveredTile) {
      const hTile = this.view.tiles.find(
        (t) => t.x === this.hoveredTile!.x && t.y === this.hoveredTile!.y
      );
      if (hTile && hTile.explored) {
        const pos = this.gridToIso(hTile.x, hTile.y);
        this.overlayGfx.fillStyle(0x7ef29d, 0.35);
        this.overlayGfx.lineStyle(2.5, 0x9bffb4, 0.9);
        this.overlayGfx.fillRoundedRect(pos.x - 16, pos.y - 26, 32, 24, 5);
        this.overlayGfx.strokeRoundedRect(pos.x - 16, pos.y - 26, 32, 24, 5);
      }
    }

    // Hover highlight diamond
    if (this.hoveredTile) {
      const hPos = this.gridToIso(this.hoveredTile.x, this.hoveredTile.y);
      this.drawDiamond(this.overlayGfx, hPos.x, hPos.y, TILE_W / 2, TILE_H / 2, 0xffe08a, 0.14, 0xffe08a, 0.85, 2);
    }

    // Boss planned move preview (only shown when server grants it via Eagle Sight / Stage 3 Lookout)
    if (this.view.boss.plannedNextMove) {
      const bp = this.gridToIso(this.view.boss.plannedNextMove.x, this.view.boss.plannedNextMove.y);
      this.drawDiamond(this.overlayGfx, bp.x, bp.y, TILE_W / 2 - 4, TILE_H / 2 - 2, 0xef4444, 0.25, 0xff6b6b, 0.95, 2.5);
    }

    // Draw Small Monsters
    for (const mob of this.view.monsters) {
      const iso = this.gridToIso(mob.position.x, mob.position.y);
      const bob = Math.sin(now * 0.005 + mob.position.x) * 2;
      const color = mob.isFallen ? 0x9d4edd : 0xd94646;

      this.overlayGfx.fillStyle(0x000000, 0.38);
      this.overlayGfx.fillEllipse(iso.x, iso.y + 4, 28, 12);

      this.overlayGfx.fillStyle(color, 1);
      this.overlayGfx.lineStyle(2.5, 0x120d14, 1);
      this.overlayGfx.fillCircle(iso.x, iso.y - 12 + bob, 13);
      this.overlayGfx.strokeCircle(iso.x, iso.y - 12 + bob, 13);

      // Health bar above monster
      const pct = Math.max(0, mob.health / Math.max(1, mob.maxHealth));
      this.overlayGfx.fillStyle(0x16121a, 0.9);
      this.overlayGfx.fillRect(iso.x - 16, iso.y - 32 + bob, 32, 6);
      this.overlayGfx.fillStyle(0xef4444, 1);
      this.overlayGfx.fillRect(iso.x - 15, iso.y - 31 + bob, 30 * pct, 4);

      const hpTxt = this.add
        .text(iso.x, iso.y - 41 + bob, `${mob.name.split(' ')[0]} ${mob.health}/${mob.maxHealth}`, {
          fontSize: '10px',
          color: '#ffd6d6',
          stroke: '#000',
          strokeThickness: 3
        })
        .setOrigin(0.5);
      this.worldLayer.add(hpTxt);
      this.labelObjects.push(hpTxt);
    }

    // Draw Boss
    if (this.view.boss.spawned && !this.view.boss.defeated && this.view.boss.position) {
      const iso = this.gridToIso(this.view.boss.position.x, this.view.boss.position.y);
      const pulse = Math.sin(now * 0.004) * 3;
      const transformed = this.view.boss.halfHealthTransformed;

      // Ominous aura
      this.overlayGfx.fillStyle(transformed ? 0xdc2626 : 0x7c3aed, 0.28);
      this.overlayGfx.fillCircle(iso.x, iso.y - 14, transformed ? 36 : 30);

      this.overlayGfx.fillStyle(transformed ? 0x991b1b : 0x3b1d5a, 1);
      this.overlayGfx.lineStyle(3.5, transformed ? 0xffb703 : 0xf43f5e, 1);
      this.overlayGfx.fillCircle(iso.x, iso.y - 18 + pulse, transformed ? 23 : 20);
      this.overlayGfx.strokeCircle(iso.x, iso.y - 18 + pulse, transformed ? 23 : 20);

      const bLabel = this.add
        .text(iso.x, iso.y - 48 + pulse, `☠ ${this.view.boss.name} (${this.view.boss.health}/${this.view.boss.maxHealth})`, {
          fontSize: '11px',
          fontStyle: 'bold',
          color: '#ffe08a',
          stroke: '#000',
          strokeThickness: 4
        })
        .setOrigin(0.5);
      this.worldLayer.add(bLabel);
      this.labelObjects.push(bLabel);
    }

    // Draw Players (offset slightly if sharing a tile)
    const tileBuckets = new Map<string, number>();
    for (const p of this.view.players) {
      const key = `${p.position.x},${p.position.y}`;
      const idx = tileBuckets.get(key) ?? 0;
      tileBuckets.set(key, idx + 1);

      const iso = this.gridToIso(p.position.x, p.position.y);
      const ox = (idx % 2 === 0 ? -1 : 1) * (idx === 0 ? 0 : 12);
      const oy = idx > 1 ? 8 : 0;
      const px = iso.x + ox;
      const py = iso.y + oy;

      const charDef = this.content?.characters.find((c) => c.id === p.characterId);
      const accent = hexToInt(charDef?.accentColor ?? '#c99b49');
      const isActive = p.id === this.view.activePlayerId && !p.eliminated;
      const bob = p.eliminated ? 0 : Math.sin(now * 0.0035 + idx) * 2.2;

      // Active turn 45-second timer ring around active character
      if (isActive) {
        const pct = Math.max(0, Math.min(1, this.view.timers.turnSecondsRemaining / 45));
        this.overlayGfx.lineStyle(3.5, 0xf6c978, 0.95);
        this.overlayGfx.beginPath();
        this.overlayGfx.arc(px, py - 10, 21, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * pct, false);
        this.overlayGfx.strokePath();
      }

      // Traitor secret crimson ring (visible only to traitor or after reveal)
      if (p.traitorBorderTint || p.traitorRevealed) {
        this.overlayGfx.lineStyle(3, 0xef4444, 0.9);
        this.overlayGfx.strokeCircle(px, py - 10 + bob, 17);
      }

      // Token body (eliminated characters lie fallen)
      if (p.eliminated) {
        this.overlayGfx.fillStyle(0x4b5563, 0.85);
        this.overlayGfx.fillEllipse(px, py, 24, 10);
      } else {
        this.overlayGfx.fillStyle(0x000000, 0.4);
        this.overlayGfx.fillEllipse(px, py + 4, 24, 10);
        this.overlayGfx.fillStyle(accent, 1);
        this.overlayGfx.lineStyle(2.5, 0xfdf6e3, 0.95);
        this.overlayGfx.fillCircle(px, py - 11 + bob, 13);
        this.overlayGfx.strokeCircle(px, py - 11 + bob, 13);
      }

      const tag = `${p.name.slice(0, 8)} ${p.health}/${p.maxHealth}${p.isWizard ? ' ★' : ''}`;
      const label = this.add
        .text(px, py - 31 + bob, tag, {
          fontSize: '10.5px',
          fontStyle: 'bold',
          color: p.id === this.view.viewerId ? '#fff0a8' : '#f4efe6',
          stroke: '#000',
          strokeThickness: 3
        })
        .setOrigin(0.5);
      this.worldLayer.add(label);
      this.labelObjects.push(label);
    }
  }

  private drawTile(tile: ProjectedTile): void {
    const iso = this.gridToIso(tile.x, tile.y);
    const slideRemain = this.newlyRevealedTimers.get(tile.key) ?? 0;
    const slideOffsetY = slideRemain > 0 ? (slideRemain / 420) * 28 : 0;
    const cx = iso.x;
    const cy = iso.y + slideOffsetY;
    const hw = TILE_W / 2 - 1.5;
    const hh = TILE_H / 2 - 1;

    if (!tile.explored) {
      const fogFill = tile.isBossTerritory ? 0x26152b : 0x1a1924;
      const fogStroke = tile.isBossTerritory ? 0x7e22ce : 0x2d2b3b;
      this.drawDiamond(this.tileGfx, cx, cy, hw, hh, fogFill, 0.88, fogStroke, 0.55, 1.2);
      return;
    }

    const { fill, stroke } = this.getBiomeColor(tile.biome);
    // Subtle organic base rim (3D slab thickness)
    this.drawDiamond(this.tileGfx, cx, cy + 5, hw, hh, stroke, 0.95, 0x0e0c12, 0.85, 1.5);
    // Top face with faint grid overlay
    this.drawDiamond(this.tileGfx, cx, cy, hw, hh, fill, 0.94, 0x16131c, 0.55, 1.4);

    if (tile.isBossTerritory) {
      this.drawDiamond(this.tileGfx, cx, cy, hw - 3, hh - 2, 0x7e22ce, 0.25, 0xc084fc, 0.8, 1.8);
    }

    if (tile.isCliff || tile.isWall) {
      // Elevated isometric cliff/wall rock
      this.tileGfx.fillStyle(tile.isWall ? 0x4b5563 : 0x3b3642, 1);
      this.tileGfx.lineStyle(2, 0x121016, 1);
      this.tileGfx.fillRoundedRect(cx - 18, cy - 22, 36, 22, 5);
      this.tileGfx.strokeRoundedRect(cx - 18, cy - 22, 36, 22, 5);
    }

    if (tile.isDangerousVisible) {
      this.tileGfx.lineStyle(2.2, 0xef4444, 0.95);
      this.tileGfx.lineBetween(cx - 12, cy - 4, cx + 2, cy + 5);
      this.tileGfx.lineBetween(cx + 2, cy + 5, cx + 12, cy - 3);
    }

    if (tile.hasCrystal) {
      this.tileGfx.fillStyle(0x38bdf8, 0.95);
      this.tileGfx.lineStyle(1.5, 0xe0f2fe, 0.95);
      this.tileGfx.fillTriangle(cx + 14, cy - 14, cx + 8, cy, cx + 20, cy);
      this.tileGfx.strokeTriangle(cx + 14, cy - 14, cx + 8, cy, cx + 20, cy);
    }

    if (tile.hasRubble) {
      this.tileGfx.fillStyle(0x6b7280, 0.85);
      this.tileGfx.fillCircle(cx - 8, cy + 2, 4);
      this.tileGfx.fillCircle(cx + 4, cy + 5, 3.5);
    }

    if (tile.barrier) {
      this.tileGfx.lineStyle(3, 0x60a5fa, 0.95);
      this.tileGfx.strokeEllipse(cx, cy - 2, 42, 20);
    }

    // Building with stage 1-3 distinct color & height
    if (tile.building) {
      const stageColors = [0xd4a373, 0xe9c46a, 0x2ec4b6];
      const stageH = 12 + tile.building.stage * 7;
      const bColor = stageColors[tile.building.stage - 1] ?? 0xd4a373;
      this.tileGfx.fillStyle(bColor, 0.95);
      this.tileGfx.lineStyle(2, 0x16131c, 1);
      this.tileGfx.fillRoundedRect(cx - 14, cy - stageH, 28, stageH, 4);
      this.tileGfx.strokeRoundedRect(cx - 14, cy - stageH, 28, stageH, 4);

      const bTag = this.add
        .text(cx, cy - stageH - 8, `S${tile.building.stage}`, {
          fontSize: '9px',
          fontStyle: 'bold',
          color: '#fff',
          stroke: '#000',
          strokeThickness: 2.5
        })
        .setOrigin(0.5);
      this.worldLayer.add(bTag);
      this.labelObjects.push(bTag);
    }

    // Location marker
    if (tile.locationId) {
      const locIcon =
        tile.locationId === 'campsite'
          ? '🔥'
          : tile.locationId === 'healing_shrine'
            ? '✚'
            : tile.locationId === 'market'
              ? '⚖'
              : tile.locationId === 'watchtower'
                ? '👁'
                : tile.locationId === 'crystal_mine'
                  ? '✦'
                  : '📜';
      const txt = this.add
        .text(cx, cy + 2, locIcon, { fontSize: '14px' })
        .setOrigin(0.5);
      this.worldLayer.add(txt);
      this.labelObjects.push(txt);
    }

    // Color-blind mode geometric cue per biome
    if (this.colorBlindMode) {
      const sym = BIOME_CB_SYMBOL[tile.biome] ?? '';
      if (sym) {
        const cbTxt = this.add
          .text(cx - 20, cy + 2, sym, { fontSize: '10px', color: '#ffffff', stroke: '#000', strokeThickness: 2 })
          .setOrigin(0.5);
        this.worldLayer.add(cbTxt);
        this.labelObjects.push(cbTxt);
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
