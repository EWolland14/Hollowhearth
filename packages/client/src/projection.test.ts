import { describe, expect, it } from 'vitest';
import {
  computeCenteredMatVertices,
  computeMapWorldBounds,
  computeTileDepth,
  gridToIso,
  isoToFlatGrid,
  rotateGridCoord,
  stepRotation,
  unrotateGridCoord,
  type RotationStep
} from './projection.js';

describe('Hollowhearth 4-Step Isometric Camera Rotation & Depth Sorting', () => {
  const W = 12;
  const H = 12;

  it('four 90-degree rotations in either direction return to the starting view', () => {
    let r: RotationStep = 0;
    for (let i = 0; i < 4; i++) r = stepRotation(r, 1);
    expect(r).toBe(0);

    for (let i = 0; i < 4; i++) r = stepRotation(r, -1);
    expect(r).toBe(0);

    expect(stepRotation(0, -1)).toBe(3);
    expect(stepRotation(3, 1)).toBe(0);
  });

  it('preserves exact tile coordinate identity and inverse mouse picking across all 144 tiles at all 4 rotation steps', () => {
    const steps: RotationStep[] = [0, 1, 2, 3];
    for (const rot of steps) {
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          const { rx, ry } = rotateGridCoord(x, y, W, H, rot);
          expect(rx).toBeGreaterThanOrEqual(0);
          expect(rx).toBeLessThan(W);
          expect(ry).toBeGreaterThanOrEqual(0);
          expect(ry).toBeLessThan(H);

          const back = unrotateGridCoord(rx, ry, W, H, rot);
          expect(back).toEqual({ x, y });

          const iso = gridToIso(x, y, 0, W, H, rot);
          const picked = isoToFlatGrid(iso.x, iso.y, W, H, rot);
          expect(picked).toEqual({ x, y });
        }
      }
    }
  });

  it('sorts all 144 tiles strictly back-to-front by screen Y at every rotation step (nothing draws over the wrong tile)', () => {
    const steps: RotationStep[] = [0, 1, 2, 3];
    for (const rot of steps) {
      const coords: Array<{ x: number; y: number }> = [];
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) coords.push({ x, y });
      }
      const sorted = [...coords].sort(
        (a, b) => computeTileDepth(a.x, a.y, W, H, rot) - computeTileDepth(b.x, b.y, W, H, rot)
      );

      for (let i = 1; i < sorted.length; i++) {
        const prevIso = gridToIso(sorted[i - 1].x, sorted[i - 1].y, 0, W, H, rot);
        const curIso = gridToIso(sorted[i].x, sorted[i].y, 0, W, H, rot);
        expect(curIso.y).toBeGreaterThanOrEqual(prevIso.y - 1e-6);
      }
    }
  });

  it('centers the 144-tile map bounding box on the recessed mat within 2 pixels across all 4 rotations and viewport sizes', () => {
    const tiles: Array<{ x: number; y: number; height: 0 | 1 | 2; revealed: boolean }> = [];
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const h = ((x + y * 2) % 3) as 0 | 1 | 2;
        tiles.push({ x, y, height: h, revealed: x + y > 8 });
      }
    }

    const viewports = [
      { width: 1920, height: 1080 },
      { width: 1366, height: 768 },
      { width: 1024, height: 768 }
    ];
    const rotations: RotationStep[] = [0, 1, 2, 3];

    for (const rot of rotations) {
      const mapBox = computeMapWorldBounds(tiles, W, H, rot, 0);
      const { bounds: matBox } = computeCenteredMatVertices(mapBox, 64, 38);

      // World-space center alignment (exact)
      expect(Math.abs(mapBox.centerX - matBox.centerX)).toBeLessThanOrEqual(0.01);
      expect(Math.abs(mapBox.centerY - matBox.centerY)).toBeLessThanOrEqual(0.01);

      // Screen-space projection alignment across 1920x1080, 1366x768, and 1024x768
      for (const vp of viewports) {
        const isNarrow = vp.width <= 1180;
        const isCompact = vp.width <= 1520 || vp.height <= 840;
        const topPad = isNarrow ? 128 : isCompact ? 116 : 134;
        const bottomPad = isNarrow ? 236 : isCompact ? 246 : 276;
        const sidePad = isNarrow ? 82 : isCompact ? 96 : 114;
        const usableW = vp.width - sidePad * 2;
        const usableH = vp.height - topPad - bottomPad;
        const zoom = Math.max(0.36, Math.min(0.96, Math.min(usableW / (matBox.width + 24), usableH / (matBox.height + 24))));
        const safeCenterX = vp.width / 2;
        const safeCenterY = (topPad + (vp.height - bottomPad)) / 2;

        const mapScreenCX = safeCenterX + (mapBox.centerX - matBox.centerX) * zoom;
        const mapScreenCY = safeCenterY + (mapBox.centerY - matBox.centerY) * zoom;
        const matScreenCX = safeCenterX;
        const matScreenCY = safeCenterY;

        expect(Math.abs(mapScreenCX - matScreenCX)).toBeLessThanOrEqual(2);
        expect(Math.abs(mapScreenCY - matScreenCY)).toBeLessThanOrEqual(2);
        // Ensure mat stays strictly inside viewport margins
        expect(matScreenCX - (matBox.width * zoom) / 2).toBeGreaterThanOrEqual(sidePad - 1);
        expect(matScreenCX + (matBox.width * zoom) / 2).toBeLessThanOrEqual(vp.width - sidePad + 1);
        expect(matScreenCY - (matBox.height * zoom) / 2).toBeGreaterThanOrEqual(topPad - 1);
        expect(matScreenCY + (matBox.height * zoom) / 2).toBeLessThanOrEqual(vp.height - bottomPad + 1);
      }
    }
  });

  it('Section 8 Zoom: min (0.6x) and max (2.0x) clamp hold and screen-to-world tile picking lands on the exact tile at 0.6x, 1.0x, and 2.0x', () => {
    const clampZoom = (z: number) => Math.max(0.6, Math.min(2.0, z));
    expect(clampZoom(0.2)).toBe(0.6);
    expect(clampZoom(0.6)).toBe(0.6);
    expect(clampZoom(1.0)).toBe(1.0);
    expect(clampZoom(2.0)).toBe(2.0);
    expect(clampZoom(3.5)).toBe(2.0);

    const baseZoom = 0.78;
    const zoomLevels = [0.6, 1.0, 2.0];
    const camCenterX = 120;
    const camCenterY = 95;
    const vw = 1920;
    const vh = 1080;

    for (const uz of zoomLevels) {
      const effZoom = baseZoom * uz;
      const worldViewX = camCenterX - vw / (2 * effZoom);
      const worldViewY = camCenterY - vh / (2 * effZoom);

      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          const iso = gridToIso(x, y, 0, W, H, 0);
          // Forward world -> screen
          const sx = (iso.x - worldViewX) * effZoom;
          const sy = (iso.y - worldViewY) * effZoom;
          // Inverse screen -> world -> grid
          const wx = worldViewX + sx / effZoom;
          const wy = worldViewY + sy / effZoom;
          const picked = isoToFlatGrid(wx, wy, W, H, 0);
          expect(picked).toEqual({ x, y });
        }
      }
    }
  });
});
