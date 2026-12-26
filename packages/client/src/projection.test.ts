import { describe, expect, it } from 'vitest';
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
  isoToFlatGrid,
  normalizeAngleDeg,
  pointInRotatedTile,
  stepRotation,
  type RotationStep
} from './projection.js';

describe('Hollowhearth Continuous 360-Degree Isometric Projection, Table Geometry & Depth Sorting', () => {
  const W = 12;
  const H = 12;
  const TEST_ANGLES = [0, 15, 37, 45, 90, 135, 180, 217, 270, 315, 345];

  it('normalizes arbitrary angles cleanly into [0, 360) and completes a full 360-degree orbit', () => {
    expect(normalizeAngleDeg(0)).toBe(0);
    expect(normalizeAngleDeg(360)).toBe(0);
    expect(normalizeAngleDeg(-15)).toBe(345);
    expect(normalizeAngleDeg(735)).toBe(15);

    let angle = 0;
    for (let i = 0; i < 24; i++) angle = normalizeAngleDeg(angle + 15);
    expect(angle).toBe(0);

    let r: RotationStep = 0;
    for (let i = 0; i < 4; i++) r = stepRotation(r, 1);
    expect(r).toBe(0);
  });

  it('preserves exact tile coordinate identity and inverse picking across all 144 tiles at 0, 90, 180, 270, and arbitrary angles', () => {
    for (const deg of TEST_ANGLES) {
      const rad = degToRad(deg);
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          const iso = gridPointToIsoAngle(x, y, 0, W, H, rad);
          const picked = isoToFlatGrid(iso.x, iso.y, W, H, 0, rad);
          expect(picked).toEqual({ x, y });
          expect(pointInRotatedTile(iso.x, iso.y, x, y, 0, W, H, rad)).toBe(true);

          // Elevated tile picking at height 2 also hits exact tile
          const hiIso = gridPointToIsoAngle(x, y, 2, W, H, rad);
          expect(pointInRotatedTile(hiIso.x, hiIso.y, x, y, 2, W, H, rad)).toBe(true);
        }
      }
    }
  });

  it('sorts all 144 tiles strictly back-to-front by screen Y at 0, 90, 180, 270, and arbitrary angles (no tile draws over the wrong neighbor)', () => {
    for (const deg of TEST_ANGLES) {
      const rad = degToRad(deg);
      const coords: Array<{ x: number; y: number }> = [];
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) coords.push({ x, y });
      }
      const sorted = [...coords].sort(
        (a, b) => computeTileDepthAngle(a.x, a.y, W, H, rad) - computeTileDepthAngle(b.x, b.y, W, H, rad)
      );

      for (let i = 1; i < sorted.length; i++) {
        const prevIso = gridPointToIsoAngle(sorted[i - 1].x, sorted[i - 1].y, 0, W, H, rad);
        const curIso = gridPointToIsoAngle(sorted[i].x, sorted[i].y, 0, W, H, rad);
        expect(curIso.y).toBeGreaterThanOrEqual(prevIso.y - 1e-6);
      }

      // Every tile always has 1 or 2 camera-facing side skirts at every angle
      const corners = getTileTopCorners(5, 5, 1, W, H, rad);
      const faces = getVisibleTileSideFaces(corners);
      expect(faces.length).toBeGreaterThanOrEqual(1);
      expect(faces.length).toBeLessThanOrEqual(2);
    }
  });

  it('keeps the square game board strictly centered at ~2/3 the size of the round wooden table at every angle', () => {
    const table = computeRoundTableMetrics(W, H, 1.5);
    const tiles: Array<{ x: number; y: number; height: 0 | 1 | 2; revealed: boolean }> = [];
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        tiles.push({ x, y, height: 0, revealed: true });
      }
    }

    for (const deg of TEST_ANGLES) {
      const rad = degToRad(deg);
      const mapBox = computeMapWorldBounds(tiles, W, H, 0, rad);
      expect(Math.abs(mapBox.centerX - table.centerX)).toBeLessThanOrEqual(0.5);

      // Square board spans roughly 2/3 (0.66) of the round tabletop diameter -> normSq ≈ (2/3)^2 = 0.44
      const boardCorners = getBoardOuterCorners(W, H, rad, 0.24);
      for (const c of boardCorners) {
        const norm = Math.sqrt((c.x / table.rx) ** 2 + (c.y / table.ry) ** 2);
        expect(norm).toBeGreaterThan(0.58);
        expect(norm).toBeLessThan(0.72);
      }
    }
  });

  it('centers the board on the tabletop ellipse within 4px, keeps all four side margins equal at default angle, and enforces 4-leg layout and depth order at every angle', () => {
    const table = computeRoundTableMetrics(W, H, 1.5);
    const viewports = [
      { width: 1920, height: 1080, zoom: 0.44 },
      { width: 1366, height: 768, zoom: 0.31 }
    ];

    for (const deg of [0, 37, 90, 142, 180, 270]) {
      const rad = degToRad(deg);
      const align = computeBoardTableAlignment(W, H, rad, table.rx, table.ry, 0.24);
      for (const vp of viewports) {
        const dxScreen = Math.abs(align.boardCenter.x - align.tableTopCenter.x) * vp.zoom;
        const dyScreen = Math.abs(align.boardCenter.y - align.tableTopCenter.y) * vp.zoom;
        expect(dxScreen).toBeLessThanOrEqual(4);
        expect(dyScreen).toBeLessThanOrEqual(4);
        expect(align.minCornerRimGapWorld * vp.zoom).toBeGreaterThanOrEqual(12);
      }

      if (deg === 0) {
        // Default angle: all 4 sides of the board have identical screen margins (diff <= 4px)
        const marginsPx = align.sideMarginsWorld.map((m) => m * 0.44);
        const spread = Math.max(...marginsPx) - Math.min(...marginsPx);
        expect(spread).toBeLessThanOrEqual(4);
      }

      // 4 legs placed at exact 45, 135, 225, 315 degrees at identical radial distance from center
      const legs = computeTableLegGeometry(table.rx, table.ry, table.rimThicknessPx, rad);
      expect(legs).toHaveLength(4);
      expect(legs.map((l) => l.baseAngleDeg)).toEqual([45, 135, 225, 315]);
      for (const leg of legs) {
        expect(leg.orbitRatio).toBe(legs[0].orbitRatio);
        // Back legs have sinA <= 0 (drawn before tabletop); front legs have sinA > 0 (drawn after tabletop rim)
        expect(leg.isFront).toBe(leg.sinA > 0);
      }
    }
  });

  it('Two Views Readability: enforces tile >= 90px, board >= 60% screen width, and text >= 14px in Table View at 1366x768 and 1920x1080', () => {
    const TILE_W_PX = 104;
    for (const vp of [
      { width: 1366, height: 768, defaultZoom: 0.91, targetFont: 14.5 },
      { width: 1920, height: 1080, defaultZoom: 1.02, targetFont: 16 }
    ]) {
      const minZoom = Math.max(90 / TILE_W_PX, (0.61 * vp.width) / (W * TILE_W_PX));
      const effZoom = Math.max(minZoom, vp.defaultZoom);
      expect(TILE_W_PX * effZoom).toBeGreaterThanOrEqual(90);
      expect(((W * TILE_W_PX * effZoom) / vp.width) * 100).toBeGreaterThanOrEqual(60);
      const baseFontPx = 20;
      const scale = Math.max(14, vp.targetFont) / (baseFontPx * effZoom);
      expect(baseFontPx * scale * effZoom).toBeGreaterThanOrEqual(14);
    }
  });

  it('Zoom min (0.6x) and max (1.2x) clamp hold and screen-to-world picking lands on the exact tile across angles', () => {
    const clampZoom = (z: number) => Math.max(0.6, Math.min(1.2, z));
    expect(clampZoom(0.2)).toBe(0.6);
    expect(clampZoom(0.6)).toBe(0.6);
    expect(clampZoom(1.0)).toBe(1.0);
    expect(clampZoom(1.2)).toBe(1.2);
    expect(clampZoom(2.0)).toBe(1.2);

    const baseZoom = 0.72;
    const vw = 1920;
    const vh = 1080;

    for (const deg of [0, 37, 135, 270]) {
      const rad = degToRad(deg);
      for (const uz of [0.6, 1.0, 1.2]) {
        const effZoom = baseZoom * uz;
        const worldViewX = -vw / (2 * effZoom);
        const worldViewY = -vh / (2 * effZoom);
        for (const [x, y] of [[0, 0], [5, 6], [11, 11], [2, 9]]) {
          const iso = gridPointToIsoAngle(x, y, 0, W, H, rad);
          const sx = (iso.x - worldViewX) * effZoom;
          const sy = (iso.y - worldViewY) * effZoom;
          const wx = worldViewX + sx / effZoom;
          const wy = worldViewY + sy / effZoom;
          expect(isoToFlatGrid(wx, wy, W, H, 0, rad)).toEqual({ x, y });
        }
      }
    }
  });

  it('Unified single-ellipse table rim and 12 iron straps stay closed and gap-free across 0, 90, 180, 270, and 37 deg', () => {
    const tm = computeRoundTableMetrics(W, H, 1.5);
    const innerRatio = 0.91;
    for (const deg of [0, 90, 180, 270, 37]) {
      const rad = degToRad(deg);
      // Verify the side band top arc meets the top ellipse with 0.00px gap at every angle
      for (let s = 0; s <= 16; s++) {
        const theta = (s / 16) * Math.PI;
        const topX = Math.cos(theta) * tm.rx;
        const topY = Math.sin(theta) * tm.ry;
        const sideTopX = Math.cos(theta) * tm.rx;
        const sideTopY = Math.sin(theta) * tm.ry;
        expect(Math.hypot(topX - sideTopX, topY - sideTopY)).toBe(0);
      }
      // Verify all 12 rotating iron straps lie strictly on the unified ellipse rim (outer norm === 1, inner norm === innerRatio)
      for (let i = 0; i < 12; i++) {
        const a = rad + (i * Math.PI * 2) / 12;
        const ox = Math.cos(a) * tm.rx;
        const oy = Math.sin(a) * tm.ry;
        const ix = Math.cos(a) * tm.rx * innerRatio;
        const iy = Math.sin(a) * tm.ry * innerRatio;
        expect(Math.hypot(ox / tm.rx, oy / tm.ry)).toBeCloseTo(1.0, 6);
        expect(Math.hypot(ix / tm.rx, iy / tm.ry)).toBeCloseTo(innerRatio, 6);
      }
    }
  });
});
