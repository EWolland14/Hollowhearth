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
  const rx = Math.round(ux + (width - 1) / 2) || 0;
  const ry = Math.round(uy + (height - 1) / 2) || 0;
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

export interface BoundingBox {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  width: number;
  height: number;
  centerX: number;
  centerY: number;
}

/**
 * Projects all (width * height) tiles at the given rotation and computes the exact world-space
 * bounding box of the map (including tile diamond extents and elevated height/skirt bounds).
 */
export function computeMapWorldBounds(
  tiles: Iterable<{ x: number; y: number; height: HeightLevel; revealed?: boolean }>,
  width = 12,
  height = 12,
  rotation: RotationStep = 0,
  angleOffsetRad = 0
): BoundingBox {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let count = 0;

  for (const t of tiles) {
    count += 1;
    const h = t.revealed === false ? 0 : t.height;
    const iso = gridToIso(t.x, t.y, h, width, height, rotation, angleOffsetRad);
    const skirt = tileSkirtPx(h);
    if (iso.x - HALF_TILE_W < minX) minX = iso.x - HALF_TILE_W;
    if (iso.x + HALF_TILE_W > maxX) maxX = iso.x + HALF_TILE_W;
    if (iso.y - HALF_TILE_H < minY) minY = iso.y - HALF_TILE_H;
    if (iso.y + HALF_TILE_H + skirt > maxY) maxY = iso.y + HALF_TILE_H + skirt;
  }

  if (count === 0) {
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const iso = gridToIso(x, y, 0, width, height, rotation, angleOffsetRad);
        const skirt = tileSkirtPx(0);
        if (iso.x - HALF_TILE_W < minX) minX = iso.x - HALF_TILE_W;
        if (iso.x + HALF_TILE_W > maxX) maxX = iso.x + HALF_TILE_W;
        if (iso.y - HALF_TILE_H < minY) minY = iso.y - HALF_TILE_H;
        if (iso.y + HALF_TILE_H + skirt > maxY) maxY = iso.y + HALF_TILE_H + skirt;
      }
    }
  }

  return {
    minX,
    maxX,
    minY,
    maxY,
    width: maxX - minX,
    height: maxY - minY,
    centerX: (minX + maxX) / 2,
    centerY: (minY + maxY) / 2
  };
}

/**
 * Computes the recessed stone mat's 4 diamond vertices strictly centered on the exact map bounding box
 * center `(mapBounds.centerX, mapBounds.centerY)` in the same coordinate space, guaranteeing that the
 * map's bounding box center and the mat's bounding box center align within 0px at every rotation.
 */
export function computeCenteredMatVertices(
  mapBounds: BoundingBox,
  padX = 64,
  padY = 38
): { vertices: [IsoPoint, IsoPoint, IsoPoint, IsoPoint]; bounds: BoundingBox } {
  const halfW = mapBounds.width / 2 + padX;
  const halfH = mapBounds.height / 2 + padY;
  const cx = mapBounds.centerX;
  const cy = mapBounds.centerY;

  const vertices: [IsoPoint, IsoPoint, IsoPoint, IsoPoint] = [
    { x: cx, y: cy - halfH }, // top
    { x: cx + halfW, y: cy }, // right
    { x: cx, y: cy + halfH }, // bottom
    { x: cx - halfW, y: cy }  // left
  ];

  const bounds: BoundingBox = {
    minX: cx - halfW,
    maxX: cx + halfW,
    minY: cy - halfH,
    maxY: cy + halfH,
    width: halfW * 2,
    height: halfH * 2,
    centerX: cx,
    centerY: cy
  };

  return { vertices, bounds };
}
