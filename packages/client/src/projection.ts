// Dedicated fixed-camera isometric projection & depth sorting module (isolated so camera rotation can be added later).

import type { Coord, HeightLevel } from '@hollowhearth/engine';

export const TILE_WIDTH = 104;
export const TILE_HEIGHT = 52;
export const HALF_TILE_W = TILE_WIDTH / 2;
export const HALF_TILE_H = TILE_HEIGHT / 2;

/** Pixel thickness of base slab (height 0) plus each additional elevation level (1, 2). */
export const BASE_SLAB_DEPTH = 10;
export const HEIGHT_LEVEL_PX = 18;

export interface ScreenPoint {
  x: number;
  y: number;
}

/** Projects a 10x10 grid coordinate + elevation level (0, 1, 2) into isometric world space. */
export function gridToIso(gx: number, gy: number, height: HeightLevel | number = 0): ScreenPoint {
  const flatX = (gx - gy) * HALF_TILE_W;
  const flatY = (gx + gy) * HALF_TILE_H;
  return {
    x: flatX,
    y: flatY - height * HEIGHT_LEVEL_PX
  };
}

/** Inverse isometric projection (flat ground plane) for pointer picking; refined by checking elevated tile tops. */
export function isoToFlatGrid(wx: number, wy: number): Coord {
  const gx = Math.round((wx / HALF_TILE_W + wy / HALF_TILE_H) / 2);
  const gy = Math.round((wy / HALF_TILE_H - wx / HALF_TILE_W) / 2);
  return { x: gx, y: gy };
}

/** True if point (wx, wy) lies inside the diamond centered at (cx, cy). */
export function pointInDiamond(wx: number, wy: number, cx: number, cy: number): boolean {
  const dx = Math.abs(wx - cx) / HALF_TILE_W;
  const dy = Math.abs(wy - cy) / HALF_TILE_H;
  return dx + dy <= 1.0;
}

/** Stable painter's-algorithm depth key: back-to-front by (x + y), then sub-layer offset. */
export function computeTileDepth(x: number, y: number, subLayer = 0): number {
  return (x + y) * 100 + x * 0.1 + subLayer;
}

/** Computes pixel depth of a tile's side skirt given its height level (0, 1, or 2). */
export function tileSkirtPx(height: HeightLevel | number): number {
  return BASE_SLAB_DEPTH + height * HEIGHT_LEVEL_PX;
}
