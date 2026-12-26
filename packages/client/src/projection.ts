// Single isolated continuous 360-degree isometric tabletop projection and depth-sorting module.
// Rotation changes ONLY the visual projection; logical tile coordinates and rules never change.

import type { Coord, HeightLevel } from '@hollowhearth/engine';

export type RotationStep = 0 | 1 | 2 | 3;

export const TILE_W = 104;
export const TILE_H = 64;
export const HALF_TILE_W = TILE_W / 2;
export const HALF_TILE_H = TILE_H / 2;
export const BASE_SKIRT_PX = 14;
export const HEIGHT_LEVEL_PX = 20;

export interface IsoPoint {
  x: number;
  y: number;
}

export interface TileSideFace {
  a: IsoPoint;
  b: IsoPoint;
  /** Outward screen-space X direction (> 0 faces right, < 0 faces left) for directional lighting. */
  outwardX: number;
  /** Outward screen-space Y direction (> 0 faces toward camera). */
  outwardY: number;
  /** Edge index 0=top(-y), 1=right(+x), 2=bottom(+y), 3=left(-x) in logical tile space. */
  edgeIndex: 0 | 1 | 2 | 3;
}

/** Normalizes any angle in degrees cleanly into [0, 360). */
export function normalizeAngleDeg(angleDeg: number): number {
  const m = angleDeg % 360;
  return m < 0 ? m + 360 : m;
}

/** Converts degrees to radians. */
export function degToRad(angleDeg: number): number {
  return (angleDeg * Math.PI) / 180;
}

/** Steps discrete rotation left (-1) or right (+1) in 90-degree increments (legacy helper). */
export function stepRotation(current: RotationStep, delta: -1 | 1): RotationStep {
  return ((((current + delta) % 4) + 4) % 4) as RotationStep;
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

/**
 * Rotates centered logical coordinates (x, y) by an arbitrary angle `thetaRad` (radians).
 * At thetaRad = 0, (ux, uy) = (dx, dy), matching the default isometric orientation.
 */
function rotateCentered(
  x: number,
  y: number,
  width: number,
  height: number,
  thetaRad: number
): { ux: number; uy: number } {
  const cx = (width - 1) / 2;
  const cy = (height - 1) / 2;
  const dx = x - cx;
  const dy = y - cy;
  if (thetaRad === 0) {
    return { ux: dx, uy: dy };
  }
  const cos = Math.cos(thetaRad);
  const sin = Math.sin(thetaRad);
  return {
    ux: dx * cos - dy * sin,
    uy: dx * sin + dy * cos
  };
}

/** Projects continuous logical grid coordinates (may be fractional, e.g. tile corners x +/- 0.5) at any angle in radians. */
export function gridPointToIsoAngle(
  x: number,
  y: number,
  heightLevel: HeightLevel | number = 0,
  width = 12,
  height = 12,
  angleRad = 0
): IsoPoint {
  const { ux, uy } = rotateCentered(x, y, width, height, angleRad);
  return {
    x: (ux - uy) * HALF_TILE_W,
    y: (ux + uy) * HALF_TILE_H - heightLevel * HEIGHT_LEVEL_PX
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
  const theta = rotation * (Math.PI / 2) + angleOffsetRad;
  return gridPointToIsoAngle(x, y, heightLevel, width, height, theta);
}

/**
 * Returns the 4 projected top-face corners of tile (x, y) in clockwise screen order:
 * [top-left (-0.5,-0.5), top-right (+0.5,-0.5), bottom-right (+0.5,+0.5), bottom-left (-0.5,+0.5)].
 * Every shared edge between adjacent tiles matches identically at every angle 0..360.
 */
export function getTileTopCorners(
  x: number,
  y: number,
  heightLevel: HeightLevel | number = 0,
  width = 12,
  height = 12,
  angleRad = 0,
  inset = 0
): [IsoPoint, IsoPoint, IsoPoint, IsoPoint] {
  const h = 0.5 - inset;
  return [
    gridPointToIsoAngle(x - h, y - h, heightLevel, width, height, angleRad),
    gridPointToIsoAngle(x + h, y - h, heightLevel, width, height, angleRad),
    gridPointToIsoAngle(x + h, y + h, heightLevel, width, height, angleRad),
    gridPointToIsoAngle(x - h, y + h, heightLevel, width, height, angleRad)
  ];
}

/**
 * Returns the camera-facing (visible) side faces of a tile's top polygon at any rotation angle.
 * In Y-down screen coordinates with clockwise polygon winding, outward normal of edge a->b is (by-ay, -(bx-ax)).
 * Faces with outwardY > 0.25 face toward the camera and are drawn as 3D side skirts.
 */
export function getVisibleTileSideFaces(
  corners: [IsoPoint, IsoPoint, IsoPoint, IsoPoint]
): TileSideFace[] {
  const faces: TileSideFace[] = [];
  for (let i = 0; i < 4; i++) {
    const a = corners[i];
    const b = corners[(i + 1) % 4];
    const ex = b.x - a.x;
    const ey = b.y - a.y;
    const outwardX = ey;
    const outwardY = -ex;
    if (outwardY > 0.25) {
      faces.push({
        a,
        b,
        outwardX,
        outwardY,
        edgeIndex: i as 0 | 1 | 2 | 3
      });
    }
  }
  return faces;
}

/** Returns the 4 projected outer corners of the square game board at height 0 (with optional grid margin). */
export function getBoardOuterCorners(
  width = 12,
  height = 12,
  angleRad = 0,
  gridPad = 0.28
): [IsoPoint, IsoPoint, IsoPoint, IsoPoint] {
  const minX = -0.5 - gridPad;
  const maxX = width - 0.5 + gridPad;
  const minY = -0.5 - gridPad;
  const maxY = height - 0.5 + gridPad;
  return [
    gridPointToIsoAngle(minX, minY, 0, width, height, angleRad),
    gridPointToIsoAngle(maxX, minY, 0, width, height, angleRad),
    gridPointToIsoAngle(maxX, maxY, 0, width, height, angleRad),
    gridPointToIsoAngle(minX, maxY, 0, width, height, angleRad)
  ];
}

/**
 * Exact inverse projection from world-space (worldX, worldY) on a horizontal plane at `heightLevel`
 * back to continuous logical grid coordinates at any continuous angle `angleRad`.
 */
export function isoToGridFloatAngle(
  worldX: number,
  worldY: number,
  heightLevel: HeightLevel | number = 0,
  width = 12,
  height = 12,
  angleRad = 0
): { gx: number; gy: number } {
  const adjY = worldY + heightLevel * HEIGHT_LEVEL_PX;
  const ux = (worldX / HALF_TILE_W + adjY / HALF_TILE_H) / 2;
  const uy = (adjY / HALF_TILE_H - worldX / HALF_TILE_W) / 2;
  const cos = Math.cos(angleRad);
  const sin = Math.sin(angleRad);
  const dx = ux * cos + uy * sin;
  const dy = -ux * sin + uy * cos;
  return {
    gx: dx + (width - 1) / 2,
    gy: dy + (height - 1) / 2
  };
}

/** Inverse projection for a flat (height 0) tile plane at any discrete step or arbitrary angle. */
export function isoToFlatGrid(
  worldX: number,
  worldY: number,
  width = 12,
  height = 12,
  rotation: RotationStep = 0,
  angleOffsetRad = 0
): Coord {
  const theta = rotation * (Math.PI / 2) + angleOffsetRad;
  const { gx, gy } = isoToGridFloatAngle(worldX, worldY, 0, width, height, theta);
  return {
    x: Math.round(gx) || 0,
    y: Math.round(gy) || 0
  };
}

/** Point-in-tile hit test at any continuous angle `angleRad` for accurate picking on elevated tiles. */
export function pointInRotatedTile(
  worldX: number,
  worldY: number,
  tileX: number,
  tileY: number,
  heightLevel: HeightLevel | number,
  width = 12,
  height = 12,
  angleRad = 0
): boolean {
  const { gx, gy } = isoToGridFloatAngle(worldX, worldY, heightLevel, width, height, angleRad);
  return Math.abs(gx - tileX) <= 0.515 && Math.abs(gy - tileY) <= 0.515;
}

/** Legacy point-in-diamond hit test (exact when angleRad is a multiple of 90deg). */
export function pointInDiamond(px: number, py: number, cx: number, cy: number): boolean {
  const dx = Math.abs(px - cx) / HALF_TILE_W;
  const dy = Math.abs(py - cy) / HALF_TILE_H;
  return dx + dy <= 1.02;
}

/**
 * Deterministic painter's back-to-front depth key for a tile at any continuous angle.
 * Smaller values are further back (drawn first); larger values are closer to the camera (drawn last).
 */
export function computeTileDepthAngle(
  x: number,
  y: number,
  width = 12,
  height = 12,
  angleRad = 0
): number {
  const { ux, uy } = rotateCentered(x, y, width, height, angleRad);
  return (ux + uy) * 1000 + ux * 0.001;
}

/** Legacy wrapper taking RotationStep + angleOffsetRad. */
export function computeTileDepth(
  x: number,
  y: number,
  width = 12,
  height = 12,
  rotation: RotationStep = 0,
  angleOffsetRad = 0
): number {
  return computeTileDepthAngle(x, y, width, height, rotation * (Math.PI / 2) + angleOffsetRad);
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
 * Computes the round wooden table's rotation-invariant ellipse geometry in world coordinates
 * so that the square game board sits strictly centered at ~2/3 of the round tabletop diameter
 * (boardScaleRatio ≈ 0.67 -> radiusGrid = boardHalfDiag * 1.50), with sturdy grounded legs beneath it.
 */
export function computeRoundTableMetrics(
  width = 12,
  height = 12,
  tableToBoardRatio = 1.5
): {
  centerX: number;
  centerY: number;
  radiusGrid: number;
  rx: number;
  ry: number;
  rimThicknessPx: number;
  legDropPx: number;
  legHeightPx: number;
  scaleRatio: number;
  bounds: BoundingBox;
} {
  const boardHalfDiag = Math.hypot(width / 2 + 0.3, height / 2 + 0.3);
  const radiusGrid = boardHalfDiag * tableToBoardRatio;
  // A circle of radius R in ground grid units projects to an exact ellipse in isometric world space:
  const rx = radiusGrid * Math.SQRT2 * HALF_TILE_W;
  const ry = radiusGrid * Math.SQRT2 * HALF_TILE_H;
  // Scale rim thickness & leg geometry proportionally so 6x6 chapter tables match 12x12 table proportions identically!
  const refRx = Math.hypot(6.3, 6.3) * 1.5 * Math.SQRT2 * HALF_TILE_W;
  const scaleRatio = rx / refRx;
  const rimThicknessPx = Math.round(62 * scaleRatio);
  const legDropPx = Math.round(285 * scaleRatio);
  const legHeightPx = Math.round(515 * scaleRatio);
  const bounds: BoundingBox = {
    minX: -rx - 18 * scaleRatio,
    maxX: rx + 18 * scaleRatio,
    minY: -ry - 18 * scaleRatio,
    maxY: ry + rimThicknessPx + legDropPx,
    width: (rx + 18 * scaleRatio) * 2,
    height: ry * 2 + rimThicknessPx + legDropPx + 18 * scaleRatio,
    centerX: 0,
    centerY: (rimThicknessPx + legDropPx) / 2 - 24 * scaleRatio
  };
  return { centerX: 0, centerY: 0, radiusGrid, rx, ry, rimThicknessPx, legDropPx, legHeightPx, scaleRatio, bounds };
}

export interface TableLegGeometry {
  index: number;
  baseAngleDeg: 45 | 135 | 225 | 315;
  angleRad: number;
  sinA: number;
  cosA: number;
  /** True when the leg is on the front half of the table (drawn after the table rim, clipped below rimBottomY). */
  isFront: boolean;
  /** Ground-plane radial distance ratio from table center (identical for all 4 legs at every angle). */
  orbitRatio: number;
  x: number;
  /** Y coordinate on the underside of the table where the leg post attaches. */
  undersideY: number;
  /** Bottom Y of the table's cylindrical rim directly at this leg's X coordinate. */
  rimBottomY: number;
  /** Floor Y coordinate where the bottom of the iron foot cap rests. */
  footY: number;
}

/**
 * Computes exact geometry for the 4 wooden table legs placed at 45, 135, 225, and 315 degrees around
 * the table's center at a constant radial distance. Back legs (sinA <= 0) are drawn before the tabletop;
 * front legs (sinA > 0) are drawn after the tabletop rim starting flush at rimBottomY so no leg ever
 * draws over the tabletop.
 */
export function computeTableLegGeometry(
  rx: number,
  ry: number,
  rimThicknessPx: number,
  angleRad: number,
  orbitRatio = 0.8,
  legHeightPx = 515
): TableLegGeometry[] {
  const baseAngles: Array<45 | 135 | 225 | 315> = [45, 135, 225, 315];
  const legs: TableLegGeometry[] = [];
  for (let i = 0; i < 4; i++) {
    const baseDeg = baseAngles[i];
    const a = angleRad + degToRad(baseDeg);
    const cosA = Math.cos(a);
    const sinA = Math.sin(a);
    const x = cosA * rx * orbitRatio;
    const undersideY = sinA * ry * orbitRatio + rimThicknessPx * 0.72;
    const normX = Math.min(0.999, Math.abs(x) / Math.max(1, rx));
    const rimBottomY = rimThicknessPx + ry * Math.sqrt(Math.max(0, 1 - normX * normX));
    const footY = undersideY + legHeightPx;
    legs.push({
      index: i,
      baseAngleDeg: baseDeg,
      angleRad: a,
      sinA,
      cosA,
      isFront: sinA > 0,
      orbitRatio,
      x,
      undersideY,
      rimBottomY,
      footY
    });
  }
  return legs;
}

/**
 * Computes exact world-space centering and rim-margin metrics between the 4 projected square board
 * corners and the round table top ellipse centered at (0, 0).
 */
export function computeBoardTableAlignment(
  width: number,
  height: number,
  angleRad: number,
  rx: number,
  ry: number,
  gridPad = 0.24
): {
  boardCenter: IsoPoint;
  tableTopCenter: IsoPoint;
  boardCorners: [IsoPoint, IsoPoint, IsoPoint, IsoPoint];
  /** Radial world distances from each of the 4 board side midpoints to the tabletop ellipse rim. */
  sideMarginsWorld: [number, number, number, number];
  /** Minimum world distance from any board corner to the tabletop ellipse rim along its ray from center. */
  minCornerRimGapWorld: number;
} {
  const boardCorners = getBoardOuterCorners(width, height, angleRad, gridPad);
  const boardCenter: IsoPoint = {
    x: (boardCorners[0].x + boardCorners[1].x + boardCorners[2].x + boardCorners[3].x) / 4,
    y: (boardCorners[0].y + boardCorners[1].y + boardCorners[2].y + boardCorners[3].y) / 4
  };
  const tableTopCenter: IsoPoint = { x: 0, y: 0 };

  const rayToRimDist = (p: IsoPoint): number => {
    const t = Math.hypot(p.x / rx, p.y / ry);
    if (t <= 1e-6) return Math.min(rx, ry);
    const rimX = p.x / t;
    const rimY = p.y / t;
    return Math.hypot(rimX - p.x, rimY - p.y);
  };

  const sideMarginsWorld: [number, number, number, number] = [0, 1, 2, 3].map((i) => {
    const a = boardCorners[i];
    const b = boardCorners[(i + 1) % 4];
    return rayToRimDist({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  }) as [number, number, number, number];

  const minCornerRimGapWorld = Math.min(...boardCorners.map(rayToRimDist));

  return {
    boardCenter,
    tableTopCenter,
    boardCorners,
    sideMarginsWorld,
    minCornerRimGapWorld
  };
}

/**
 * Projects all (width * height) tiles at the given angle and computes the exact world-space
 * bounding box of the map (including tile corners and elevated height/skirt bounds).
 */
export function computeMapWorldBounds(
  tiles: Iterable<{ x: number; y: number; height: HeightLevel; revealed?: boolean }>,
  width = 12,
  height = 12,
  rotation: RotationStep = 0,
  angleOffsetRad = 0
): BoundingBox {
  const theta = rotation * (Math.PI / 2) + angleOffsetRad;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let count = 0;

  const includeTile = (x: number, y: number, h: HeightLevel) => {
    const corners = getTileTopCorners(x, y, h, width, height, theta);
    const skirt = tileSkirtPx(h);
    for (const p of corners) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y + skirt > maxY) maxY = p.y + skirt;
    }
  };

  for (const t of tiles) {
    count += 1;
    includeTile(t.x, t.y, t.revealed === false ? 0 : t.height);
  }

  if (count === 0) {
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        includeTile(x, y, 0);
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
 * Legacy recessed mat vertices helper centered on `mapBounds` (retained for compatibility).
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
    { x: cx, y: cy - halfH },
    { x: cx + halfW, y: cy },
    { x: cx, y: cy + halfH },
    { x: cx - halfW, y: cy }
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
