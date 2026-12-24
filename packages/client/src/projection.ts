// Single isolated isometric projection, 4-step 90-degree camera rotation, and depth-sorting module.
// Rotation changes ONLY the visual projection; logical tile coordinates and rules never change.

import type { Coord, HeightLevel } from '@hollowhearth/engine';

export type RotationStep = 0 | 1 | 2 | 3;

export const TILE_W = 104;
export const TILE_H = 52;
export const HALF_TILE_W = TILE_W / 2;
export const HALF_TILE_H = TILE_H / 2;
export const BASE_SKIRT_PX = 14;
export const HEIGHT_LEVEL_PX = 20;

export interface IsoPoint {
  x: number;
  y: number;
}

/** Steps discrete camera rotation left (-1) or right (+1) in four exact 90-degree increments. */
export function stepRotation(current: RotationStep, delta: -1 | 1): RotationStep {
  return (((current + delta) % 4) + 4) % 4 as RotationStep;
}

/** Maps logical grid coordinate (x, y) to discrete rotated view coordinate (rx, ry) for step 0..3. */
export function rotateGridCoord(
  x: number,
  y: number,
  width: number,
  height: number,
  rotation: RotationStep
): { rx: number; ry: number } {
  switch (rotation) {
    case 0:
      return { rx: x, ry: y };
    case 1:
      return { rx: height - 1 - y, ry: x };
    case 2:
      return { rx: width - 1 - x, ry: height - 1 - y };
    case 3:
      return { rx: y, ry: width - 1 - x };
  }
}

/** Exact inverse of rotateGridCoord: maps rotated view coordinate (rx, ry) back to logical (x, y). */
export function unrotateGridCoord(
  rx: number,
  ry: number,
  width: number,
  height: number,
  rotation: RotationStep
): Coord {
  switch (rotation) {
    case 0:
      return { x: rx, y: ry };
    case 1:
      return { x: ry, y: height - 1 - rx };
    case 2:
      return { x: width - 1 - rx, y: height - 1 - ry };
    case 3:
      return { x: width - 1 - ry, y: rx };
  }
}

/** Rotates centered logical coordinates by (rotation * 90deg + angleOffsetRad) for smooth 0.3s step transitions. */
function rotatedCenteredCoord(
  x: number,
  y: number,
  width: number,
  height: number,
  rotation: RotationStep,
  angleOffsetRad = 0
): { ux: number; uy: number } {
  const cx = (width - 1) / 2;
  const cy = (height - 1) / 2;
  const dx = x - cx;
  const dy = y - cy;

  // Fast exact path at discrete 90-degree views (zero floating-point drift)
  if (angleOffsetRad === 0) {
    switch (rotation) {
      case 0:
        return { ux: dx, uy: dy };
      case 1:
        return { ux: -dy, uy: dx };
      case 2:
        return { ux: -dx, uy: -dy };
      case 3:
        return { ux: dy, uy: -dx };
    }
  }

  const theta = rotation * (Math.PI / 2) + angleOffsetRad;
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  return {
    ux: dx * cos - dy * sin,
    uy: dx * sin + dy * cos
  };
}

/** Projects logical tile (x, y) and height level into world-space isometric coordinates centered at (0, 0). */
export function gridToIso(
  x: number,
  y: number,
  heightLevel: HeightLevel | number = 0,
  width = 12,
  height = 12,
  rotation: RotationStep = 0,
  angleOffsetRad = 0
): IsoPoint {
  const { ux, uy } = rotatedCenteredCoord(x, y, width, height, rotation, angleOffsetRad);
  return {
    x: (ux - uy) * HALF_TILE_W,
    y: (ux + uy) * HALF_TILE_H - heightLevel * HEIGHT_LEVEL_PX
  };
}

/** Inverse projection for a flat (height 0) tile plane at the current discrete rotation step. */
export function isoToFlatGrid(
  worldX: number,
  worldY: number,
  width = 12,
  height = 12,
  rotation: RotationStep = 0
): Coord {
  const ux = (worldX / HALF_TILE_W + worldY / HALF_TILE_H) / 2;
  const uy = (worldY / HALF_TILE_H - worldX / HALF_TILE_W) / 2;
  const rx = Math.round(ux + (width - 1) / 2);
  const ry = Math.round(uy + (height - 1) / 2);
  return unrotateGridCoord(rx, ry, width, height, rotation);
}

/** Point-in-diamond hit test for accurate mouse picking on elevated isometric tiles. */
export function pointInDiamond(px: number, py: number, cx: number, cy: number): boolean {
  const dx = Math.abs(px - cx) / HALF_TILE_W;
  const dy = Math.abs(py - cy) / HALF_TILE_H;
  return dx + dy <= 1.02;
}

/**
 * Deterministic painter's back-to-front depth key for a tile at the current rotation step/angle.
 * Smaller values are further back (drawn first); larger values are closer to the camera (drawn last).
 */
export function computeTileDepth(
  x: number,
  y: number,
  width = 12,
  height = 12,
  rotation: RotationStep = 0,
  angleOffsetRad = 0
): number {
  const { ux, uy } = rotatedCenteredCoord(x, y, width, height, rotation, angleOffsetRad);
  return (ux + uy) * 1000 + ux * 0.01;
}

/** Returns total side-face skirt height in pixels for a tile at the given height level. */
export function tileSkirtPx(heightLevel: HeightLevel): number {
  return BASE_SKIRT_PX + heightLevel * HEIGHT_LEVEL_PX;
}
