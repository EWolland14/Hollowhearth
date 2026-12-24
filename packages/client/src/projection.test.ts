import { describe, expect, it } from 'vitest';
import {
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
});
