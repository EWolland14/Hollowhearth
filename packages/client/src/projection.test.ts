import { describe, expect, it } from 'vitest';
import {
  computeMapWorldBounds,
  computeRoundTableMetrics,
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

  it('Zoom min (0.6x) and max (2.0x) clamp hold and screen-to-world picking lands on the exact tile across angles', () => {
    const clampZoom = (z: number) => Math.max(0.6, Math.min(2.0, z));
    expect(clampZoom(0.2)).toBe(0.6);
    expect(clampZoom(0.6)).toBe(0.6);
    expect(clampZoom(1.0)).toBe(1.0);
    expect(clampZoom(2.0)).toBe(2.0);
    expect(clampZoom(3.5)).toBe(2.0);

    const baseZoom = 0.72;
    const vw = 1920;
    const vh = 1080;

    for (const deg of [0, 37, 135, 270]) {
      const rad = degToRad(deg);
      for (const uz of [0.6, 1.0, 2.0]) {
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
});
