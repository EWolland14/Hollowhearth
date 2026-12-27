// Seeded 12x12 Template-Based Map Generator + Cardinal Grid, Height, Cliff, Cracked, Obstacle, Monument & LOS Engine Helpers.

import type { SeededRng } from './rng.js';
import type {
  BiomeId,
  ContentBundle,
  Coord,
  EdgeDir,
  GameState,
  HeightLevel,
  HouseTemplateDef,
  MapTemplateDef,
  TileState
} from './types.js';

export function coordKey(c: Coord): string {
  return `${c.x},${c.y}`;
}

export function sameCoord(a: Coord, b: Coord): boolean {
  return a.x === b.x && a.y === b.y;
}

export function manhattanDistance(a: Coord, b: Coord): number {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}

export function edgeDirectionBetween(from: Coord, to: Coord): EdgeDir | null {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (Math.abs(dx) + Math.abs(dy) !== 1) return null;
  if (dy === -1) return 'n';
  if (dy === 1) return 's';
  if (dx === 1) return 'e';
  return 'w';
}

export function oppositeEdgeDir(dir: EdgeDir): EdgeDir {
  switch (dir) {
    case 'n': return 's';
    case 's': return 'n';
    case 'e': return 'w';
    case 'w': return 'e';
  }
}

export function neighborInDir(c: Coord, dir: EdgeDir): Coord {
  switch (dir) {
    case 'n': return { x: c.x, y: c.y - 1 };
    case 's': return { x: c.x, y: c.y + 1 };
    case 'e': return { x: c.x + 1, y: c.y };
    case 'w': return { x: c.x - 1, y: c.y };
  }
}

export function hasWallBetweenTiles(fromTile: TileState, toTile: TileState): boolean {
  const dir = edgeDirectionBetween(fromTile, toTile);
  if (!dir) return false;
  const opp = oppositeEdgeDir(dir);
  return Boolean(fromTile.walls?.includes(dir) || toTile.walls?.includes(opp));
}

export function hasDoorBetweenTiles(fromTile: TileState, toTile: TileState): boolean {
  const dir = edgeDirectionBetween(fromTile, toTile);
  if (!dir) return false;
  const opp = oppositeEdgeDir(dir);
  return Boolean(fromTile.doors?.includes(dir) || toTile.doors?.includes(opp));
}

export function isDoorwayTile(tile: TileState): boolean {
  return Boolean(tile.doors && tile.doors.length > 0);
}

export function addWallEdge(
  tiles: Record<string, TileState>,
  coord: Coord,
  dir: EdgeDir,
  width: number,
  height: number
): void {
  const nb = neighborInDir(coord, dir);
  // Outer edge of the map is a dropoff, NEVER a wall!
  if (nb.x < 0 || nb.x >= width || nb.y < 0 || nb.y >= height) return;
  const a = tiles[coordKey(coord)];
  const b = tiles[coordKey(nb)];
  if (!a || !b) return;
  const opp = oppositeEdgeDir(dir);
  if (!a.walls) a.walls = [];
  if (!b.walls) b.walls = [];
  if (!a.walls.includes(dir)) a.walls.push(dir);
  if (!b.walls.includes(opp)) b.walls.push(opp);
  if (a.doors) a.doors = a.doors.filter((d) => d !== dir);
  if (b.doors) b.doors = b.doors.filter((d) => d !== opp);
}

export function addDoorEdge(
  tiles: Record<string, TileState>,
  coord: Coord,
  dir: EdgeDir,
  width: number,
  height: number
): void {
  const nb = neighborInDir(coord, dir);
  if (nb.x < 0 || nb.x >= width || nb.y < 0 || nb.y >= height) return;
  const a = tiles[coordKey(coord)];
  const b = tiles[coordKey(nb)];
  if (!a || !b) return;
  const opp = oppositeEdgeDir(dir);
  if (a.walls) a.walls = a.walls.filter((d) => d !== dir);
  if (b.walls) b.walls = b.walls.filter((d) => d !== opp);
  if (!a.doors) a.doors = [];
  if (!b.doors) b.doors = [];
  if (!a.doors.includes(dir)) a.doors.push(dir);
  if (!b.doors.includes(opp)) b.doors.push(opp);
}

/** Strictly cardinal 4-neighbors (grid axes only; zero diagonal movement). */
export function getCardinalNeighbors(c: Coord, width: number, height: number): Coord[] {
  const dirs: Coord[] = [
    { x: c.x + 1, y: c.y },
    { x: c.x - 1, y: c.y },
    { x: c.x, y: c.y + 1 },
    { x: c.x, y: c.y - 1 }
  ];
  return dirs.filter((n) => n.x >= 0 && n.x < width && n.y >= 0 && n.y < height);
}

/** True if target lies on a strict cardinal straight line from origin within maxRange. */
export function isInStraightLine(origin: Coord, target: Coord, maxRange: number): boolean {
  if (sameCoord(origin, target)) return false;
  if (origin.x !== target.x && origin.y !== target.y) return false;
  return manhattanDistance(origin, target) <= maxRange;
}

/** True if the tile's obstacle blocks movement (accounting for crossings like bridges). */
export function isObstacleBlockingMovement(tile: TileState, content: ContentBundle): boolean {
  if (!tile.obstacle) return false;
  const obs = content.obstacles.get(tile.obstacle);
  if (!obs || !obs.blocksMovement) return false;
  if (obs.crossableWith && tile.crossing === obs.crossableWith) {
    return false;
  }
  return true;
}

/** True if the tile's obstacle blocks Bow Shot line of sight (Monuments do NOT block Bow Shot). */
export function isObstacleBlockingLineOfSight(tile: TileState, content: ContentBundle): boolean {
  if (!tile.obstacle) return false;
  const obs = content.obstacles.get(tile.obstacle);
  return Boolean(obs?.blocksLineOfSight);
}

/** True if a tile can be crossed from `fromTile` to `toTile` respecting cliffs, ramps, cracked ground, obstacles, bridges, and Monuments. */
export function canStepBetweenTiles(
  fromTile: TileState,
  toTile: TileState,
  content: ContentBundle
): { ok: true; moveCost: number } | { ok: false; reason: string } {
  if (manhattanDistance(fromTile, toTile) !== 1) {
    return { ok: false, reason: 'Movement follows grid edges only (no diagonal moves).' };
  }
  if (hasWallBetweenTiles(fromTile, toTile)) {
    return { ok: false, reason: 'A stone wall blocks movement across that edge.' };
  }
  if (toTile.monument) {
    return { ok: false, reason: 'A Monument blocks movement on that tile.' };
  }
  if (isObstacleBlockingMovement(toTile, content)) {
    const obsName = content.obstacles.get(toTile.obstacle!)?.name ?? 'Obstacle';
    return { ok: false, reason: `${obsName} blocks movement.` };
  }

  // Height & cliff check: drop/climb of 2 levels is a cliff unless a ramp connects them
  const dh = toTile.height - fromTile.height;
  const absDh = Math.abs(dh);
  if (absDh >= content.config.cliffHeightDifference) {
    const hasRamp =
      (fromTile.crossing && content.crossings.get(fromTile.crossing)?.allowsCliffCrossing) ||
      (toTile.crossing && content.crossings.get(toTile.crossing)?.allowsCliffCrossing);
    if (!hasRamp) {
      return { ok: false, reason: 'A 2-level cliff cannot be crossed without a ramp.' };
    }
  }

  // Base cost (thicket = 2, cracked = 2, normal = 1) + uphill height cost (+1 if climbing higher, 0 if level or downhill)
  const obstacleCost = toTile.obstacle ? (content.obstacles.get(toTile.obstacle)?.moveCost ?? 1) : 1;
  const crackedCost = toTile.cracked ? content.config.crackedTileMoveCost : 1;
  const baseCost = Math.max(obstacleCost, crackedCost);
  const uphillCost = dh > 0 ? content.config.uphillExtraSpeedCost : 0;
  return { ok: true, moveCost: baseCost + uphillCost };
}

/** True if the tile hosts a map structure or Stage 4 feature that monsters cannot spawn on. */
export function isStructureTile(tile: TileState): boolean {
  if (tile.isCamp) return true;
  if (
    tile.feature === 'market' ||
    tile.feature === 'shrine' ||
    tile.feature === 'healing_spring' ||
    tile.feature === 'pet_den' ||
    tile.feature === 'watchtower' ||
    tile.feature === 'monster_nest' ||
    tile.feature === 'altar' ||
    tile.feature === 'well' ||
    tile.feature === 'pressure_plate' ||
    tile.feature === 'collapsing_bridge' ||
    tile.feature === 'spore_field' ||
    tile.feature === 'camp_outpost'
  ) {
    return true;
  }
  return false;
}

/**
 * Inspects line of sight along a cardinal straight line for ranged or reach attacks.
 * - 'ranged': blocked by obstacles with blocksLineOfSight (walls, outcrops, tall trees).
 * - 'reach': middle tile must be open (no blocking obstacle, tall tree, thicket, or Monument).
 * - High ground gives no attack or LOS penalty (only the cliff rule applies).
 */
export function inspectLineOfSight(
  state: GameState,
  origin: Coord,
  target: Coord,
  kind: 'ranged' | 'reach',
  content: ContentBundle
): { ok: true } | { ok: false; blockedAt?: Coord; reason: string } {
  if (sameCoord(origin, target)) return { ok: true };
  if (origin.x !== target.x && origin.y !== target.y) {
    return { ok: false, reason: 'Attack must follow a straight grid line.' };
  }
  const targetTile = state.tiles[coordKey(target)];
  if (!targetTile) return { ok: false, reason: 'Target tile is out of bounds.' };

  const dx = Math.sign(target.x - origin.x);
  const dy = Math.sign(target.y - origin.y);
  const dist = manhattanDistance(origin, target);

  let prevCoord: Coord = origin;
  for (let step = 1; step <= dist; step++) {
    const curCoord = { x: origin.x + dx * step, y: origin.y + dy * step };
    const prevTile = state.tiles[coordKey(prevCoord)];
    const curTile = state.tiles[coordKey(curCoord)];
    if (!prevTile || !curTile) return { ok: false, reason: 'Line of sight leaves map bounds.' };
    // Phase 3F: Edge walls block ALL line of sight across that edge (doors allow it through!)
    if (hasWallBetweenTiles(prevTile, curTile)) {
      return { ok: false, blockedAt: prevCoord, reason: 'Line of sight blocked by a stone wall.' };
    }
    if (step < dist) {
      if (kind === 'reach') {
        if (curTile.monument) {
          return { ok: false, blockedAt: curCoord, reason: 'Middle tile is blocked by a Monument.' };
        }
        if (curTile.obstacle && isObstacleBlockingMovement(curTile, content)) {
          const obsName = content.obstacles.get(curTile.obstacle)?.name ?? 'Obstacle';
          return { ok: false, blockedAt: curCoord, reason: `Middle tile blocked by ${obsName}.` };
        }
        if (curTile.obstacle && isObstacleBlockingLineOfSight(curTile, content)) {
          const obsName = content.obstacles.get(curTile.obstacle)?.name ?? 'Obstacle';
          return { ok: false, blockedAt: curCoord, reason: `Middle tile blocked by ${obsName}.` };
        }
      } else {
        if (isObstacleBlockingLineOfSight(curTile, content)) {
          const obsName = content.obstacles.get(curTile.obstacle!)?.name ?? 'Obstacle';
          return { ok: false, blockedAt: curCoord, reason: `Line of sight blocked by ${obsName}.` };
        }
      }
    }
    prevCoord = curCoord;
  }
  return { ok: true };
}

/**
 * Phase 3F (Section 3): Traces a straight cardinal ranged attack (Cold Breath, monster ranged attack, Bow Shot)
 * from `origin` toward `target` up to `maxRange`, stopping immediately at the first stone wall edge!
 */
export function traceStraightRangedLine(
  state: GameState,
  origin: Coord,
  target: Coord,
  maxRange: number,
  content: ContentBundle
): {
  lineCoords: Coord[];
  reachesTarget: boolean;
  stoppedByWall: boolean;
  lastOpenCoord: Coord;
} {
  const lineCoords: Coord[] = [{ ...origin }];
  if (sameCoord(origin, target)) {
    return { lineCoords, reachesTarget: true, stoppedByWall: false, lastOpenCoord: { ...origin } };
  }
  if (origin.x !== target.x && origin.y !== target.y) {
    return { lineCoords, reachesTarget: false, stoppedByWall: false, lastOpenCoord: { ...origin } };
  }
  const dx = Math.sign(target.x - origin.x);
  const dy = Math.sign(target.y - origin.y);
  const steps = Math.min(maxRange, manhattanDistance(origin, target));
  let prev = { ...origin };
  for (let s = 1; s <= steps; s++) {
    const next = { x: origin.x + dx * s, y: origin.y + dy * s };
    const prevTile = state.tiles[coordKey(prev)];
    const nextTile = state.tiles[coordKey(next)];
    if (!prevTile || !nextTile) {
      return { lineCoords, reachesTarget: false, stoppedByWall: false, lastOpenCoord: prev };
    }
    if (hasWallBetweenTiles(prevTile, nextTile)) {
      return { lineCoords, reachesTarget: false, stoppedByWall: true, lastOpenCoord: prev };
    }
    if (s < steps && isObstacleBlockingLineOfSight(nextTile, content)) {
      return { lineCoords, reachesTarget: false, stoppedByWall: true, lastOpenCoord: prev };
    }
    lineCoords.push(next);
    prev = next;
  }
  return {
    lineCoords,
    reachesTarget: sameCoord(prev, target),
    stoppedByWall: false,
    lastOpenCoord: prev
  };
}

/**
 * Phase 3F (Section 3): Checks whether a boss/monster attack from `origin` can reach `target` within `maxRange`
 * without crossing a stone wall edge, returning the visual line of the attack for telegraphs!
 */
export function inspectEnemyAttackLine(
  state: GameState,
  origin: Coord,
  target: Coord,
  maxRange: number,
  content: ContentBundle
): { ok: boolean; lineCoords: Coord[]; stoppedByWall: boolean } {
  const dist = manhattanDistance(origin, target);
  if (dist === 0 || dist > maxRange) {
    return { ok: false, lineCoords: [{ ...origin }], stoppedByWall: false };
  }
  if (origin.x === target.x || origin.y === target.y) {
    const tr = traceStraightRangedLine(state, origin, target, maxRange, content);
    return { ok: tr.reachesTarget, lineCoords: tr.lineCoords, stoppedByWall: tr.stoppedByWall };
  }
  // Diagonal within range (e.g., Range 2-3): must have an unobstructed short orthogonal path (no wall crossings!)
  const queue: Array<{ coord: Coord; path: Coord[] }> = [{ coord: origin, path: [{ ...origin }] }];
  const visited = new Set<string>([coordKey(origin)]);
  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (cur.path.length - 1 >= maxRange) continue;
    const curTile = state.tiles[coordKey(cur.coord)];
    if (!curTile) continue;
    for (const nb of getCardinalNeighbors(cur.coord, state.width, state.height)) {
      const nk = coordKey(nb);
      if (visited.has(nk)) continue;
      const nbTile = state.tiles[nk];
      if (!nbTile || hasWallBetweenTiles(curTile, nbTile)) continue;
      const nextPath = [...cur.path, nb];
      if (sameCoord(nb, target)) {
        return { ok: true, lineCoords: nextPath, stoppedByWall: false };
      }
      if (nextPath.length - 1 < maxRange) {
        visited.add(nk);
        queue.push({ coord: nb, path: nextPath });
      }
    }
  }
  return { ok: false, lineCoords: [{ ...origin }], stoppedByWall: true };
}

/**
 * Checks Bow Shot / Piercing Shot / Snare Arrow line of sight along a cardinal straight line:
 * - Blocked by obstacles with blocksLineOfSight (walls, tall trees, outcrops).
 * - Monuments do NOT block Bow Shot.
 */
export function hasBowLineOfSight(
  state: GameState,
  origin: Coord,
  target: Coord,
  content: ContentBundle
): { ok: true } | { ok: false; blockedAt?: Coord; reason: string } {
  return inspectLineOfSight(state, origin, target, 'ranged', content);
}

/** True if a visible enemy (awakened Beast or non-hidden monster) occupies `coord`. */
export function isTileOccupiedByEnemy(state: GameState, coord: Coord): boolean {
  if (state.beast.awakened && state.beast.health > 0 && sameCoord(state.beast.position, coord)) {
    return true;
  }
  return state.monsters.some((m) => !m.hidden && sameCoord(m.position, coord));
}

export function isTileOccupiedByExplorer(state: GameState, coord: Coord): boolean {
  return state.explorers.some((e) => sameCoord(e.position, coord));
}

export interface ReachableTileInfo {
  coord: Coord;
  cost: number;
  path: Coord[];
}

/** Computes all cardinally reachable tiles for an explorer within their current speedRemaining. */
export function getReachableTiles(
  state: GameState,
  explorerId: string,
  content: ContentBundle
): Map<string, ReachableTileInfo> {
  const result = new Map<string, ReachableTileInfo>();
  const explorer = state.explorers.find((e) => e.id === explorerId);
  if (!explorer || explorer.knockedOut || explorer.speedRemaining <= 0) return result;

  const startKey = coordKey(explorer.position);
  const bestCost = new Map<string, number>([[startKey, 0]]);
  const queue: Array<{ coord: Coord; cost: number; path: Coord[] }> = [
    { coord: explorer.position, cost: 0, path: [] }
  ];

  while (queue.length > 0) {
    queue.sort((a, b) => a.cost - b.cost);
    const cur = queue.shift()!;
    const curKey = coordKey(cur.coord);
    const curTile = state.tiles[curKey];
    if (!curTile || cur.cost > (bestCost.get(curKey) ?? Infinity)) continue;

    // Stop pathing past an unentered tile because entering triggers its discovery once
    if (cur.path.length > 0 && !curTile.entered) continue;

    for (const next of getCardinalNeighbors(cur.coord, state.width, state.height)) {
      const nk = coordKey(next);
      const nextTile = state.tiles[nk];
      if (!nextTile) continue;
      if (isTileOccupiedByEnemy(state, next)) continue;

      const stepCheck = canStepBetweenTiles(curTile, nextTile, content);
      if (!stepCheck.ok) continue;

      const stepCost = nextTile.revealed ? stepCheck.moveCost : 1;
      const nextCost = cur.cost + stepCost;
      if (nextCost > explorer.speedRemaining) continue;

      if (nextCost < (bestCost.get(nk) ?? Infinity)) {
        bestCost.set(nk, nextCost);
        const nextPath = [...cur.path, next];
        result.set(nk, { coord: next, cost: nextCost, path: nextPath });
        queue.push({ coord: next, cost: nextCost, path: nextPath });
      }
    }
  }

  return result;
}

/** Checks whether a biome forms a single 4-connected component across the map. */
export function isBiomeConnected(
  tiles: Record<string, TileState>,
  biomeId: BiomeId,
  width: number,
  height: number
): boolean {
  const biomeTiles = Object.values(tiles).filter((t) => t.biome === biomeId);
  if (biomeTiles.length === 0) return false;
  const set = new Set(biomeTiles.map((t) => t.key));
  const visited = new Set<string>([biomeTiles[0].key]);
  const queue: Coord[] = [{ x: biomeTiles[0].x, y: biomeTiles[0].y }];

  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const n of getCardinalNeighbors(cur, width, height)) {
      const nk = coordKey(n);
      if (set.has(nk) && !visited.has(nk)) {
        visited.add(nk);
        queue.push(n);
      }
    }
  }
  return visited.size === biomeTiles.length;
}

interface BiomeBorderPair {
  a: BiomeId;
  b: BiomeId;
  edges: Array<{ tileA: TileState; tileB: TileState }>;
}

function getBiomeBorderPairs(tiles: Record<string, TileState>, width: number, height: number): BiomeBorderPair[] {
  const map = new Map<string, BiomeBorderPair>();
  for (const t of Object.values(tiles)) {
    if (t.biome === 'camp') continue;
    for (const n of getCardinalNeighbors(t, width, height)) {
      const nt = tiles[coordKey(n)];
      if (!nt || nt.biome === 'camp' || nt.biome === t.biome) continue;
      if (t.biome > nt.biome) continue;
      const pairKey = `${t.biome}|${nt.biome}`;
      let pair = map.get(pairKey);
      if (!pair) {
        pair = { a: t.biome, b: nt.biome, edges: [] };
        map.set(pairKey, pair);
      }
      pair.edges.push({ tileA: t, tileB: nt });
    }
  }
  return Array.from(map.values());
}

/**
 * Returns true if any pair of touching biomes meets exclusively along a single straight grid line
 * (all shared boundary edges aligned on the exact same constant x or y axis with length >= 2).
 */
export function hasStraightLineBiomeBorder(
  tiles: Record<string, TileState>,
  width: number,
  height: number
): boolean {
  const pairs = getBiomeBorderPairs(tiles, width, height);
  for (const pair of pairs) {
    if (pair.edges.length < 2) continue;
    const allVerticalSameX = pair.edges.every(
      (e) => e.tileA.y === e.tileB.y && e.tileA.x === pair.edges[0].tileA.x && e.tileB.x === pair.edges[0].tileB.x
    );
    const allHorizontalSameY = pair.edges.every(
      (e) => e.tileA.x === e.tileB.x && e.tileA.y === pair.edges[0].tileA.y && e.tileB.y === pair.edges[0].tileB.y
    );
    if (allVerticalSameX || allHorizontalSameY) {
      return true;
    }
  }
  return false;
}

/** Returns all tile keys reachable from `origin` via legal cardinal steps. */
export function getReachableTileKeysFrom(
  tiles: Record<string, TileState>,
  origin: Coord,
  width: number,
  height: number,
  content: ContentBundle
): Set<string> {
  const startKey = coordKey(origin);
  const visited = new Set<string>([startKey]);
  const queue: Coord[] = [origin];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    const curTile = tiles[coordKey(cur)];
    if (!curTile) continue;
    for (const n of getCardinalNeighbors(cur, width, height)) {
      const nk = coordKey(n);
      if (visited.has(nk)) continue;
      const nt = tiles[nk];
      if (!nt) continue;
      if (canStepBetweenTiles(curTile, nt, content).ok) {
        visited.add(nk);
        queue.push(n);
      }
    }
  }
  return visited;
}

/** Marks visible cliff edges (`cliffSides`) on every tile where an adjacent tile drops by >= cliffHeightDifference. */
export function computeCliffSides(
  tiles: Record<string, TileState>,
  width: number,
  height: number,
  cliffDiff: number
): void {
  const dirs: Array<{ side: 'n' | 's' | 'e' | 'w'; dx: number; dy: number }> = [
    { side: 'n', dx: 0, dy: -1 },
    { side: 's', dx: 0, dy: 1 },
    { side: 'e', dx: 1, dy: 0 },
    { side: 'w', dx: -1, dy: 0 }
  ];
  for (const tile of Object.values(tiles)) {
    const sides: Array<'n' | 's' | 'e' | 'w'> = [];
    for (const d of dirs) {
      const nx = tile.x + d.dx;
      const ny = tile.y + d.dy;
      if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
      const nt = tiles[coordKey({ x: nx, y: ny })];
      if (!nt) continue;
      if (tile.height - nt.height >= cliffDiff) {
        sides.push(d.side);
      }
    }
    tile.cliffSides = sides;
  }
}

/** Finds all 4-connected plateau components at `minHeight` (e.g. 2 for high plateaus, 1 for elevated plateaus). */
export function getPlateauComponents(
  tiles: Record<string, TileState>,
  minHeight: HeightLevel,
  width: number,
  height: number
): TileState[][] {
  const visited = new Set<string>();
  const components: TileState[][] = [];
  for (const tile of Object.values(tiles)) {
    if (tile.height < minHeight || visited.has(tile.key)) continue;
    const comp: TileState[] = [];
    const queue: TileState[] = [tile];
    visited.add(tile.key);
    while (queue.length > 0) {
      const cur = queue.shift()!;
      comp.push(cur);
      for (const n of getCardinalNeighbors(cur, width, height)) {
        const nk = coordKey(n);
        const nt = tiles[nk];
        if (nt && nt.height >= minHeight && !visited.has(nk)) {
          visited.add(nk);
          queue.push(nt);
        }
      }
    }
    components.push(comp);
  }
  return components;
}

/** Counts distinct ramp tiles (`crossing === 'ramp'`) sitting on or immediately bordering a plateau component. */
export function countPlateauEdgeRamps(
  comp: TileState[],
  tiles: Record<string, TileState>,
  width: number,
  height: number
): number {
  const compKeys = new Set(comp.map((t) => t.key));
  const rampKeys = new Set<string>();

  for (const tile of comp) {
    let touchesLower = false;
    for (const n of getCardinalNeighbors(tile, width, height)) {
      const nt = tiles[coordKey(n)];
      if (!nt || compKeys.has(nt.key)) continue;
      if (nt.height < tile.height) {
        touchesLower = true;
        if (nt.crossing === 'ramp') {
          rampKeys.add(nt.key);
        }
      }
    }
    if (touchesLower && tile.crossing === 'ramp') {
      rampKeys.add(tile.key);
    }
  }
  return rampKeys.size;
}

export interface MapValidationResult {
  ok: boolean;
  errors: string[];
}

/**
 * Validates every Phase A requirement on a generated 12x12 map:
 * - Exact grid size (144 tiles), all 4 biomes connected with irregular boundaries and all 4 surfaces.
 * - Camp clear on bottom edge; Beast Lair >= 7 tiles from Camp and reachable.
 * - Every plateau (height >= 1 and height === 2) has at least 2 ramps on its edge.
 * - No two adjacent tiles differ by > 1 height level unless marked as a cliff in `cliffSides`.
 */
export function validateGeneratedMap(
  tiles: Record<string, TileState>,
  campPosition: Coord,
  beastLairPosition: Coord,
  width: number,
  height: number,
  content: ContentBundle
): MapValidationResult {
  const errors: string[] = [];
  const allTiles = Object.values(tiles);
  if (allTiles.length !== width * height) {
    errors.push(`Expected ${width * height} tiles, found ${allTiles.length}.`);
  }

  const campTile = tiles[coordKey(campPosition)];
  if (!campTile || !campTile.isCamp || campTile.obstacle || campTile.height !== 0) {
    errors.push('Camp tile must be clear, at height 0, and marked isCamp.');
  }

  const lairTile = tiles[coordKey(beastLairPosition)];
  if (!lairTile || !lairTile.isBeastLair || lairTile.obstacle) {
    errors.push('Beast lair tile must be clear and marked isBeastLair.');
  }
  if (manhattanDistance(campPosition, beastLairPosition) < content.config.beastLairMinDistance) {
    errors.push(`Beast lair distance is less than ${content.config.beastLairMinDistance}.`);
  }

  for (const biomeDef of content.lists.biomes) {
    if (!isBiomeConnected(tiles, biomeDef.id, width, height)) {
      errors.push(`Biome "${biomeDef.id}" is not 4-connected.`);
    }
    const presentSurfaces = new Set(allTiles.filter((t) => t.biome === biomeDef.id).map((t) => t.surface));
    for (const s of biomeDef.surfaces) {
      if (!presentSurfaces.has(s)) {
        errors.push(`Biome "${biomeDef.id}" missing surface "${s}".`);
      }
    }
  }

  if (hasStraightLineBiomeBorder(tiles, width, height)) {
    errors.push('Two biomes meet in a straight line.');
  }

  // Verify every height jump >= 2 is explicitly marked as a cliff in `cliffSides`
  const sideFor = (from: Coord, to: Coord): 'n' | 's' | 'e' | 'w' => {
    if (to.y < from.y) return 'n';
    if (to.y > from.y) return 's';
    if (to.x > from.x) return 'e';
    return 'w';
  };
  for (const t of allTiles) {
    for (const n of getCardinalNeighbors(t, width, height)) {
      const nt = tiles[coordKey(n)];
      if (!nt) continue;
      if (t.height - nt.height >= content.config.cliffHeightDifference) {
        const expectedSide = sideFor(t, nt);
        if (!t.cliffSides.includes(expectedSide)) {
          errors.push(`Unmarked cliff between (${t.x},${t.y}) and (${nt.x},${nt.y}).`);
        }
      }
    }
  }

  // Verify total raised plateaus (height >= 1) does not exceed maxPlateaus (2)
  const raisedPlateaus = getPlateauComponents(tiles, 1, width, height).filter((comp) =>
    comp.some((t) => !isObstacleBlockingMovement(t, content))
  );
  if (raisedPlateaus.length > content.config.maxPlateaus) {
    errors.push(`Map has ${raisedPlateaus.length} raised plateaus; maximum allowed is ${content.config.maxPlateaus}.`);
  }

  // Verify every plateau (both elevated height >= 1 and high height === 2) has at least 2 ramps on its edge
  for (const minH of [1, 2] as HeightLevel[]) {
    const plateaus = getPlateauComponents(tiles, minH, width, height);
    for (const comp of plateaus) {
      // Skip single-tile decorative obstacles like mountain_outcrop with no walkable tiles
      const walkableInComp = comp.filter((t) => !isObstacleBlockingMovement(t, content));
      if (walkableInComp.length === 0) continue;
      const rampCount = countPlateauEdgeRamps(comp, tiles, width, height);
      if (rampCount < 2) {
        errors.push(
          `Plateau at height >= ${minH} (tile ${comp[0].key}, size ${comp.length}) has only ${rampCount} ramp(s); need >= 2.`
        );
      }
    }
  }

  const reachable = getReachableTileKeysFrom(tiles, campPosition, width, height, content);
  if (!reachable.has(coordKey(beastLairPosition))) {
    errors.push('Beast lair is not reachable from Camp.');
  }

  // Ensure at least 2 distinct biomes have walkable tiles within startingMonsterMaxDistanceFromCamp of Camp
  const nearBiomes = new Set(
    allTiles
      .filter(
        (t) =>
          !t.isCamp &&
          !t.isBeastLair &&
          t.biome !== 'camp' &&
          !isObstacleBlockingMovement(t, content) &&
          manhattanDistance(t, campPosition) >= 1 &&
          manhattanDistance(t, campPosition) <= content.config.startingMonsterMaxDistanceFromCamp
      )
      .map((t) => t.biome)
  );
  if (nearBiomes.size < content.config.startingMonstersCount) {
    errors.push('Fewer than 2 distinct biomes have walkable tiles near Camp for starting monsters.');
  }

  // Stage 4: Validate all 7 new map feature max counts per map (and none on lair)
  const countFeat = (fid: string) => allTiles.filter((t) => t.feature === fid).length;
  const mf = content.mapFeatures;
  if (countFeat('monster_nest') > mf.monsterNest.maxPerMap) errors.push('Too many monster nests.');
  if (countFeat('altar') > mf.altar.maxPerMap) errors.push('Too many altars.');
  if (countFeat('well') > mf.well.maxPerMap) errors.push('Too many wells.');
  if (countFeat('pressure_plate') > mf.pressurePlate.maxPerMap) errors.push('Too many pressure plates.');
  if (countFeat('collapsing_bridge') > mf.collapsingBridge.maxPerMap) errors.push('Too many collapsing bridges.');
  if (countFeat('spore_field') > mf.sporeField.maxPerMap) errors.push('Too many spore fields.');
  if (countFeat('camp_outpost') > mf.campOutpost.maxPerMap) errors.push('Too many camp outposts.');
  const outpost = allTiles.find((t) => t.feature === 'camp_outpost');
  if (outpost && manhattanDistance(outpost, campPosition) < mf.campOutpost.minDistanceFromCamp) {
    errors.push('Camp outpost is too close to main camp.');
  }

  return { ok: errors.length === 0, errors };
}

function isBiomeAssignedConnected(
  assigned: Map<string, BiomeId>,
  biomeId: BiomeId,
  width: number,
  height: number
): boolean {
  const keys: string[] = [];
  for (const [k, b] of assigned.entries()) {
    if (b === biomeId) keys.push(k);
  }
  if (keys.length === 0) return false;
  const set = new Set(keys);
  const visited = new Set<string>([keys[0]]);
  const [sx, sy] = keys[0].split(',').map(Number);
  const queue: Coord[] = [{ x: sx, y: sy }];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    for (const n of getCardinalNeighbors(cur, width, height)) {
      const nk = coordKey(n);
      if (set.has(nk) && !visited.has(nk)) {
        visited.add(nk);
        queue.push(n);
      }
    }
  }
  return visited.size === keys.length;
}

function transformTemplateCoord(x: number, y: number, flipX: boolean, flipY: boolean): Coord {
  return {
    x: flipX ? 5 - x : x,
    y: flipY ? 5 - y : y
  };
}

export interface GeneratedMapResult {
  tiles: Record<string, TileState>;
  campPosition: Coord;
  validStartTiles?: Coord[];
  doorGuardTiles?: Coord[];
  marketPosition: Coord;
  healingSpringPosition: Coord;
  petDenPosition: Coord;
  watchtowerPosition: Coord;
  beastLairPosition: Coord;
}

function buildMapOnce(
  content: ContentBundle,
  rng: SeededRng
): GeneratedMapResult {
  const width = content.config.gridWidth;
  const height = content.config.gridHeight;
  const campPosition: Coord = { ...content.config.campPosition };
  const campKey = coordKey(campPosition);

  const halfW = Math.floor(width / 2); // 6
  const halfH = Math.floor(height / 2); // 6

  // 1. Assign the 4 biomes to the 4 6x6 quadrants via seeded RNG
  const biomeOrder = rng.shuffle(content.lists.biomes.map((b) => b.id));
  const quadrants: Array<{ biome: BiomeId; ox: number; oy: number; template: MapTemplateDef; flipX: boolean; flipY: boolean }> = [
    { biome: biomeOrder[0], ox: 0, oy: 0, template: rng.pick(content.mapTemplates.get(biomeOrder[0])!), flipX: rng.next() < 0.5, flipY: rng.next() < 0.5 },
    { biome: biomeOrder[1], ox: halfW, oy: 0, template: rng.pick(content.mapTemplates.get(biomeOrder[1])!), flipX: rng.next() < 0.5, flipY: rng.next() < 0.5 },
    { biome: biomeOrder[2], ox: 0, oy: halfH, template: rng.pick(content.mapTemplates.get(biomeOrder[2])!), flipX: rng.next() < 0.5, flipY: rng.next() < 0.5 },
    { biome: biomeOrder[3], ox: halfW, oy: halfH, template: rng.pick(content.mapTemplates.get(biomeOrder[3])!), flipX: rng.next() < 0.5, flipY: rng.next() < 0.5 }
  ];

  // Initial quadrant biome assignment
  const assigned = new Map<string, BiomeId>();
  for (const q of quadrants) {
    for (let ly = 0; ly < halfH; ly++) {
      for (let lx = 0; lx < halfW; lx++) {
        const key = coordKey({ x: q.ox + lx, y: q.oy + ly });
        if (key !== campKey) {
          assigned.set(key, q.biome);
        }
      }
    }
  }

  // Create organic irregular biome borders by nudging seam tiles across quadrant boundaries
  const campSafeKeys = new Set<string>([
    campKey,
    coordKey({ x: campPosition.x, y: Math.max(0, campPosition.y - 1) }),
    coordKey({ x: Math.max(0, campPosition.x - 1), y: campPosition.y }),
    coordKey({ x: Math.min(width - 1, campPosition.x + 1), y: campPosition.y })
  ]);

  // Nudge along horizontal seam (y = halfH - 1 / halfH) and vertical seam (x = halfW - 1 / halfW)
  const seamCandidates: Array<{ x: number; y: number; nx: number; ny: number }> = [];
  for (let x = 0; x < width; x++) {
    seamCandidates.push({ x, y: halfH - 1, nx: x, ny: halfH });
    seamCandidates.push({ x, y: halfH, nx: x, ny: halfH - 1 });
  }
  for (let y = 0; y < height; y++) {
    seamCandidates.push({ x: halfW - 1, y, nx: halfW, ny: y });
    seamCandidates.push({ x: halfW, y, nx: halfW - 1, ny: y });
  }

  for (const s of rng.shuffle(seamCandidates)) {
    if (rng.next() > 0.38) continue;
    const kFrom = coordKey({ x: s.x, y: s.y });
    const kTo = coordKey({ x: s.nx, y: s.ny });
    if (kFrom === campKey || kTo === campKey) continue;
    const fromBiome = assigned.get(kFrom);
    const toBiome = assigned.get(kTo);
    if (!fromBiome || !toBiome || fromBiome === toBiome) continue;
    // Keep at least 2 biomes adjacent to Camp
    if (campSafeKeys.has(kFrom)) continue;

    assigned.set(kFrom, toBiome);
    if (
      !isBiomeAssignedConnected(assigned, fromBiome, width, height) ||
      !isBiomeAssignedConnected(assigned, toBiome, width, height)
    ) {
      assigned.set(kFrom, fromBiome);
    }
  }

  // 2. Build TileState shell
  const tiles: Record<string, TileState> = {};
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const key = coordKey({ x, y });
      const isCamp = key === campKey;
      const biome = isCamp ? 'camp' : assigned.get(key)!;
      const bDef = biome !== 'camp' ? content.biomes.get(biome)! : undefined;
      tiles[key] = {
        key,
        x,
        y,
        biome,
        height: 0,
        surface: isCamp ? 'camp_stone' : bDef!.surfaces[0],
        obstacle: null,
        feature: null,
        crossing: null,
        transition: null,
        structureId: null,
        structureType: null,
        structureRole: null,
        isCamp,
        isBeastLair: false,
        revealed: isCamp,
        entered: isCamp,
        cracked: false,
        shrineUsed: false,
        isEmberTideLava: false,
        cliffSides: [],
        herbConsumed: false,
        discoveryOutcome: null,
        monument: null
      };
    }
  }

  // 3. Break any remaining straight-line biome border while preserving connectivity
  for (let pass = 0; pass < 16 && hasStraightLineBiomeBorder(tiles, width, height); pass++) {
    const pairs = getBiomeBorderPairs(tiles, width, height);
    for (const pair of pairs) {
      if (pair.edges.length < 2) continue;
      const allV = pair.edges.every(
        (e) => e.tileA.y === e.tileB.y && e.tileA.x === pair.edges[0].tileA.x && e.tileB.x === pair.edges[0].tileB.x
      );
      const allH = pair.edges.every(
        (e) => e.tileA.x === e.tileB.x && e.tileA.y === pair.edges[0].tileA.y && e.tileB.y === pair.edges[0].tileB.y
      );
      if (!allV && !allH) continue;

      for (const edge of rng.shuffle(pair.edges)) {
        const candidates: Array<{ tile: TileState; from: BiomeId; to: BiomeId }> = [
          { tile: edge.tileA, from: pair.a, to: pair.b },
          { tile: edge.tileB, from: pair.b, to: pair.a }
        ];
        let swapped = false;
        for (const cand of candidates) {
          if (campSafeKeys.has(cand.tile.key)) continue;
          const prevCount = Array.from(assigned.values()).filter((b) => b === cand.from).length;
          if (prevCount <= 12) continue;
          assigned.set(cand.tile.key, cand.to);
          if (
            isBiomeAssignedConnected(assigned, cand.from, width, height) &&
            isBiomeAssignedConnected(assigned, cand.to, width, height)
          ) {
            cand.tile.biome = cand.to;
            swapped = true;
            break;
          } else {
            assigned.set(cand.tile.key, cand.from);
          }
        }
        if (swapped) break;
      }
    }
  }

  // 4. Stamp hand-designed biome templates (heights, ramps, obstacles, features) onto each quadrant!
  // Select at most `maxPlateaus` (2) quadrants to raise terrain heights so the map has at most 2 raised plateaus.
  const elevatedQuadIndices = new Set<number>(
    rng.shuffle([0, 1, 2, 3]).slice(0, Math.min(content.config.maxPlateaus, 4))
  );
  for (let qi = 0; qi < quadrants.length; qi++) {
    const q = quadrants[qi];
    const tpl = q.template;
    const applyHeights = elevatedQuadIndices.has(qi);
    if (applyHeights) {
      for (let ly = 0; ly < 6; ly++) {
        for (let lx = 0; lx < 6; lx++) {
          const tc = transformTemplateCoord(lx, ly, q.flipX, q.flipY);
          const gx = q.ox + tc.x;
          const gy = q.oy + tc.y;
          const key = coordKey({ x: gx, y: gy });
          const tile = tiles[key];
          if (!tile || campSafeKeys.has(key)) continue;
          tile.height = tpl.heights[ly][lx];
        }
      }

      for (const [rx, ry] of tpl.ramps) {
        const tc = transformTemplateCoord(rx, ry, q.flipX, q.flipY);
        const key = coordKey({ x: q.ox + tc.x, y: q.oy + tc.y });
        const tile = tiles[key];
        if (tile && !campSafeKeys.has(key)) {
          tile.crossing = 'ramp';
        }
      }
    }

    for (const obs of tpl.obstacles) {
      const tc = transformTemplateCoord(obs.x, obs.y, q.flipX, q.flipY);
      const key = coordKey({ x: q.ox + tc.x, y: q.oy + tc.y });
      const tile = tiles[key];
      if (!tile || campSafeKeys.has(key) || tile.crossing) continue;
      // Only stamp biome-appropriate obstacle if tile still belongs to this biome
      if (tile.biome !== q.biome) continue;
      tile.obstacle = obs.id;
      if (obs.crossing) {
        tile.crossing = obs.crossing;
        if (obs.crossing === 'bridge') tile.transition = 'bridge';
      }
    }

    for (const feat of tpl.features) {
      const tc = transformTemplateCoord(feat.x, feat.y, q.flipX, q.flipY);
      const key = coordKey({ x: q.ox + tc.x, y: q.oy + tc.y });
      const tile = tiles[key];
      if (!tile || campSafeKeys.has(key) || tile.obstacle || tile.crossing) continue;
      if (tile.biome !== q.biome) continue;
      tile.feature = feat.id;
    }
  }

  // Keep Camp and its immediate apron flat at height 0 with no obstacle
  for (const sk of campSafeKeys) {
    const t = tiles[sk];
    if (t) {
      t.height = 0;
      t.obstacle = null;
      t.crossing = null;
    }
  }

  // Enforce at most maxPlateaus (2) raised plateau components across the entire 12x12 map
  const allRaisedComps = getPlateauComponents(tiles, 1, width, height)
    .filter((comp) => comp.some((t) => !isObstacleBlockingMovement(t, content)))
    .sort((a, b) => b.length - a.length);
  if (allRaisedComps.length > content.config.maxPlateaus) {
    for (const extraComp of allRaisedComps.slice(content.config.maxPlateaus)) {
      for (const et of extraComp) {
        et.height = 0;
        if (et.crossing === 'ramp') et.crossing = null;
      }
    }
  }

  // 5. Paint natural multi-tile surface patches (all 4 surface types per biome!)
  for (const biomeDef of content.lists.biomes) {
    const bTiles = Object.values(tiles).filter((t) => t.biome === biomeDef.id);
    if (bTiles.length === 0) continue;
    const shuffled = rng.shuffle(bTiles);
    const seedCenters = biomeDef.surfaces.map((surf, idx) => ({
      surface: surf,
      anchor: shuffled[idx % shuffled.length]
    }));
    for (const tile of bTiles) {
      let bestSurf = seedCenters[0].surface;
      let bestDist = Infinity;
      for (const sc of seedCenters) {
        const d = manhattanDistance(tile, sc.anchor);
        if (d < bestDist) {
          bestDist = d;
          bestSurf = sc.surface;
        }
      }
      tile.surface = bestSurf;
    }
    for (const sc of seedCenters) {
      sc.anchor.surface = sc.surface;
    }
  }

  // Apply feature-aligned surfaces
  for (const tile of Object.values(tiles)) {
    if (tile.feature === 'frost_ridge') tile.surface = 'glacier_ridge';
    else if (tile.feature === 'relic_site') tile.surface = 'relic_spiral';
    else if (tile.feature === 'lava') tile.surface = 'magma_seam';
  }

  // 6. Stamp biome boundary transitions on every border tile
  const borderPairs = getBiomeBorderPairs(tiles, width, height);
  for (const pair of borderPairs) {
    const transitionType: TileState['transition'] =
      pair.a === 'frozen_span' || pair.b === 'frozen_span'
        ? 'frost_creep'
        : pair.a === 'sunken_ruins' || pair.b === 'sunken_ruins'
          ? 'road'
          : 'shoreline';
    for (const edge of pair.edges) {
      if (!edge.tileA.transition) edge.tileA.transition = transitionType;
      if (!edge.tileB.transition) edge.tileB.transition = transitionType;
    }
  }

  // 7. Stamp walkable multi-tile structures (Ruined Temple 2x2, Gatehouse 2x1) on flat open ground
  const tryStampTemple = () => {
    const candidates = rng.shuffle(
      Object.values(tiles).filter(
        (t) =>
          (t.biome === 'overgrown_terraces' || t.biome === 'sunken_ruins') &&
          t.x < width - 1 &&
          t.y < height - 1 &&
          !campSafeKeys.has(t.key)
      )
    );
    for (const tl of candidates) {
      const cells = [
        tiles[coordKey({ x: tl.x, y: tl.y })],
        tiles[coordKey({ x: tl.x + 1, y: tl.y })],
        tiles[coordKey({ x: tl.x, y: tl.y + 1 })],
        tiles[coordKey({ x: tl.x + 1, y: tl.y + 1 })]
      ];
      if (
        cells.some(
          (c) =>
            !c ||
            c.isCamp ||
            campSafeKeys.has(c.key) ||
            c.crossing ||
            c.obstacle ||
            c.feature ||
            c.structureId ||
            c.height !== tl.height
        )
      ) {
        continue;
      }
      cells.forEach((c, i) => {
        c.structureId = 'ruined_temple_1';
        c.structureType = 'ruined_temple';
        c.structureRole = i === 2 ? 'entrance' : 'interior';
        c.surface = 'mossy_blocks';
      });
      return true;
    }
    return false;
  };

  const tryStampGatehouse = () => {
    const candidates = rng.shuffle(
      Object.values(tiles).filter(
        (t) => t.biome === 'sunken_ruins' && t.x < width - 1 && !campSafeKeys.has(t.key) && !t.structureId && !t.obstacle && !t.crossing
      )
    );
    for (const left of candidates) {
      const right = tiles[coordKey({ x: left.x + 1, y: left.y })];
      if (
        !right ||
        right.isCamp ||
        campSafeKeys.has(right.key) ||
        right.structureId ||
        right.obstacle ||
        right.crossing ||
        right.height !== left.height
      ) {
        continue;
      }
      left.structureId = 'gatehouse_1';
      left.structureType = 'gatehouse';
      left.structureRole = 'entrance';
      right.structureId = 'gatehouse_1';
      right.structureType = 'gatehouse';
      right.structureRole = 'entrance';
      return true;
    }
    return false;
  };
  tryStampTemple();
  tryStampGatehouse();

  // 8. Ensure every plateau (height >= 1 and height === 2) has >= 2 ramps on its edge
  for (const minH of [2, 1] as HeightLevel[]) {
    const plateaus = getPlateauComponents(tiles, minH, width, height);
    for (const comp of plateaus) {
      const walkableInComp = comp.filter((t) => !isObstacleBlockingMovement(t, content));
      if (walkableInComp.length === 0) continue;
      const compKeys = new Set(comp.map((t) => t.key));
      let ramps = countPlateauEdgeRamps(comp, tiles, width, height);
      if (ramps >= 2) continue;

      // Collect candidate edge tiles (either on plateau bordering lower ground, or lower tile bordering plateau)
      const edgeCandidates: TileState[] = [];
      for (const t of comp) {
        for (const n of getCardinalNeighbors(t, width, height)) {
          const nt = tiles[coordKey(n)];
          if (!nt || compKeys.has(nt.key) || nt.height >= t.height) continue;
          if (!nt.isCamp && !campSafeKeys.has(nt.key) && !nt.obstacle && !nt.structureId && !nt.crossing) {
            edgeCandidates.push(nt);
          } else if (!t.isCamp && !campSafeKeys.has(t.key) && !t.obstacle && !t.structureId && !t.crossing) {
            edgeCandidates.push(t);
          }
        }
      }
      const uniqueCands = Array.from(new Map(edgeCandidates.map((t) => [t.key, t])).values());
      for (const cand of rng.shuffle(uniqueCands)) {
        if (ramps >= 2) break;
        cand.crossing = 'ramp';
        ramps = countPlateauEdgeRamps(comp, tiles, width, height);
      }
    }
  }

  // 8b. Guarantee all 4 surface types per biome remain present after features/structures
  for (const biomeDef of content.lists.biomes) {
    const bTiles = Object.values(tiles).filter((t) => t.biome === biomeDef.id);
    const present = new Set(bTiles.map((t) => t.surface));
    const editable = bTiles.filter((t) => !t.structureId && !t.feature);
    for (const reqSurf of biomeDef.surfaces) {
      if (!present.has(reqSurf)) {
        const candidate =
          editable.find((t) => bTiles.filter((x) => x.surface === t.surface).length > 1) ?? editable[0];
        if (candidate) {
          candidate.surface = reqSurf;
          present.add(reqSurf);
        }
      }
    }
  }

  // 9. Guarantee at least one visible cliff edge exists on the map (and mark ALL cliff edges in `cliffSides`)
  computeCliffSides(tiles, width, height, content.config.cliffHeightDifference);
  const hasAnyCliff = Object.values(tiles).some((t) => t.cliffSides.length > 0);
  if (!hasAnyCliff) {
    // Carve one clean cliff drop on the non-ramp side of a height-2 plateau tile
    const highTile = Object.values(tiles).find(
      (t) =>
        t.height === 2 &&
        !t.crossing &&
        !t.structureId &&
        getCardinalNeighbors(t, width, height).some((n) => {
          const nt = tiles[coordKey(n)];
          return nt && nt.height === 1 && !nt.crossing && !nt.structureId && !nt.isCamp && !campSafeKeys.has(nt.key);
        })
    );
    if (highTile) {
      const dropTarget = getCardinalNeighbors(highTile, width, height)
        .map((n) => tiles[coordKey(n)])
        .find((nt) => nt && nt.height === 1 && !nt.crossing && !nt.structureId && !nt.isCamp && !campSafeKeys.has(nt.key));
      if (dropTarget) {
        dropTarget.height = 0;
        computeCliffSides(tiles, width, height, content.config.cliffHeightDifference);
      }
    }
  }

  // 10. Connectivity safety pass & Beast Lair placement >= 7 tiles from Camp
  let reachable = getReachableTileKeysFrom(tiles, campPosition, width, height, content);
  for (let fixPass = 0; fixPass < 8; fixPass++) {
    const unreachableWalkable = Object.values(tiles).filter(
      (t) => !reachable.has(t.key) && !isObstacleBlockingMovement(t, content)
    );
    if (unreachableWalkable.length <= 4) break;
    let bridged = false;
    for (const ut of unreachableWalkable) {
      for (const n of getCardinalNeighbors(ut, width, height)) {
        const nt = tiles[coordKey(n)];
        if (!nt || !reachable.has(nt.key)) continue;
        if (Math.abs(ut.height - nt.height) >= content.config.cliffHeightDifference) {
          ut.crossing = 'ramp';
          bridged = true;
          break;
        }
      }
      if (bridged) break;
    }
    if (!bridged) {
      for (const rtKey of reachable) {
        const rt = tiles[rtKey];
        const blocker = getCardinalNeighbors(rt, width, height)
          .map((n) => tiles[coordKey(n)])
          .find((nt) => nt && isObstacleBlockingMovement(nt, content));
        if (blocker) {
          const obsDef = content.obstacles.get(blocker.obstacle!);
          if (obsDef?.crossableWith) {
            blocker.crossing = obsDef.crossableWith;
          } else {
            blocker.obstacle = null;
          }
          bridged = true;
          break;
        }
      }
    }
    if (!bridged) break;
    reachable = getReachableTileKeysFrom(tiles, campPosition, width, height, content);
  }

  // Re-mark cliffs after any safety adjustments
  computeCliffSides(tiles, width, height, content.config.cliffHeightDifference);

  // Pick Beast's lair randomly from reachable, non-Camp, non-obstacle, non-structure tiles at distance >= 7 from Camp
  let lairCandidates = Object.values(tiles).filter(
    (t) =>
      !t.isCamp &&
      !t.obstacle &&
      !t.structureId &&
      !t.crossing &&
      reachable.has(t.key) &&
      manhattanDistance(t, campPosition) >= content.config.beastLairMinDistance
  );
  if (lairCandidates.length === 0) {
    lairCandidates = Object.values(tiles).filter(
      (t) => !t.isCamp && !t.obstacle && manhattanDistance(t, campPosition) >= content.config.beastLairMinDistance
    );
  }
  const lairTile = rng.pick(lairCandidates);
  lairTile.isBeastLair = true;
  lairTile.feature = null;
  lairTile.obstacle = null;

  // Place 1 revealed Market tile between Camp and center of map, at least marketMinDistanceFromCamp (3) from Camp
  let marketCandidates = Object.values(tiles).filter(
    (t) =>
      !t.isCamp &&
      !t.isBeastLair &&
      !t.obstacle &&
      !t.structureId &&
      !t.crossing &&
      reachable.has(t.key) &&
      manhattanDistance(t, campPosition) >= content.config.marketMinDistanceFromCamp &&
      t.y >= 4 &&
      t.y <= 8 &&
      t.x >= 2 &&
      t.x <= 9
  );
  if (marketCandidates.length === 0) {
    marketCandidates = Object.values(tiles).filter(
      (t) =>
        !t.isCamp &&
        !t.isBeastLair &&
        !t.obstacle &&
        reachable.has(t.key) &&
        manhattanDistance(t, campPosition) >= content.config.marketMinDistanceFromCamp
    );
  }
  const marketTile = rng.pick(marketCandidates);
  marketTile.feature = 'market';
  marketTile.revealed = true;
  marketTile.entered = true;
  marketTile.discoveryOutcome = null;

  // Stage 2 (Section 4): Place visible Healing Spring, Pet Den, and Watchtower (never on Camp, Market, or Lair)
  const usedStructureKeys = new Set<string>([campKey, lairTile.key, marketTile.key]);
  const pickStructureTile = (preferFn?: (t: TileState) => boolean): TileState => {
    const base = Object.values(tiles).filter(
      (t) =>
        !usedStructureKeys.has(t.key) &&
        !t.isCamp &&
        !t.isBeastLair &&
        !t.obstacle &&
        !t.structureId &&
        !t.crossing &&
        reachable.has(t.key) &&
        manhattanDistance(t, campPosition) >= 2
    );
    const preferred = preferFn ? base.filter(preferFn) : [];
    const pool = preferred.length > 0 ? preferred : base.length > 0 ? base : Object.values(tiles).filter((t) => !usedStructureKeys.has(t.key) && !t.obstacle);
    const chosen = rng.pick(pool);
    usedStructureKeys.add(chosen.key);
    chosen.revealed = true;
    chosen.entered = true;
    chosen.discoveryOutcome = null;
    return chosen;
  };

  const healingSpringTile = pickStructureTile((t) => manhattanDistance(t, campPosition) <= 6);
  healingSpringTile.feature = 'healing_spring';

  const petDenTile = pickStructureTile((t) => t.biome === 'overgrown_terraces');
  petDenTile.feature = 'pet_den';

  const watchtowerTile = pickStructureTile((t) => t.x >= 3 && t.x <= 8 && t.y >= 3 && t.y <= 8);
  watchtowerTile.feature = 'watchtower';

  // Stage 4 (Section 6): Place up to the configured max of each of the 7 new map features (face-down, never on lair/structures/camp)
  const mf = content.mapFeatures;
  const pickFeatureTiles = (
    maxCount: number,
    filterFn: (t: TileState) => boolean
  ): TileState[] => {
    const candidates = rng.shuffle(
      Object.values(tiles).filter(
        (t) =>
          !usedStructureKeys.has(t.key) &&
          !t.isCamp &&
          !t.isBeastLair &&
          !t.obstacle &&
          !t.feature &&
          !t.structureId &&
          !t.crossing &&
          reachable.has(t.key) &&
          manhattanDistance(t, campPosition) >= 2 &&
          filterFn(t)
      )
    );
    const picked = candidates.slice(0, maxCount);
    for (const p of picked) usedStructureKeys.add(p.key);
    return picked;
  };

  // 1. Monster Nest (max 1)
  for (const t of pickFeatureTiles(mf.monsterNest.maxPerMap, (x) => manhattanDistance(x, campPosition) >= 4)) {
    t.feature = 'monster_nest';
  }
  // 2. Altar (max 2)
  for (const t of pickFeatureTiles(mf.altar.maxPerMap, () => true)) {
    t.feature = 'altar';
    t.featureUsed = false;
  }
  // 3. Well (max 2)
  for (const t of pickFeatureTiles(mf.well.maxPerMap, () => true)) {
    t.feature = 'well';
    t.featureUsed = false;
  }
  // 4. Pressure Plate (max 3)
  for (const t of pickFeatureTiles(mf.pressurePlate.maxPerMap, () => true)) {
    t.feature = 'pressure_plate';
    t.featureUsed = false;
  }
  // 5. Collapsing Bridge (max 2): crosses a gap (water beneath bridge); becomes deep_water after 1 crossing
  for (const t of pickFeatureTiles(mf.collapsingBridge.maxPerMap, (x) => {
    const ns = getCardinalNeighbors(x, width, height).map((n) => tiles[coordKey(n)]).filter(Boolean);
    return ns.filter((nt) => !isObstacleBlockingMovement(nt, content) && nt.height === x.height).length >= 2;
  })) {
    t.feature = 'collapsing_bridge';
    t.obstacle = mf.collapsingBridge.becomesObstacle;
    t.crossing = 'bridge';
    t.bridgeCollapsed = false;
    t.bridgeSteppedOn = false;
  }
  // 6. Spore Field (max 2)
  for (const t of pickFeatureTiles(mf.sporeField.maxPerMap, () => true)) {
    t.feature = 'spore_field';
  }
  // 7. Camp Outpost (max 1, >= 4 tiles from main Camp)
  for (const t of pickFeatureTiles(
    mf.campOutpost.maxPerMap,
    (x) => manhattanDistance(x, campPosition) >= mf.campOutpost.minDistanceFromCamp
  )) {
    t.feature = 'camp_outpost';
  }

  return {
    tiles,
    campPosition,
    marketPosition: { x: marketTile.x, y: marketTile.y },
    healingSpringPosition: { x: healingSpringTile.x, y: healingSpringTile.y },
    petDenPosition: { x: petDenTile.x, y: petDenTile.y },
    watchtowerPosition: { x: watchtowerTile.x, y: watchtowerTile.y },
    beastLairPosition: { x: lairTile.x, y: lairTile.y }
  };
}

/**
 * Generates a validated 12x12 map from hand-designed biome templates.
 * Any candidate failing template/ramp/cliff/plateau/connectivity checks is rejected and regenerated deterministically.
 */
export function generateMap(
  content: ContentBundle,
  rng: SeededRng
): GeneratedMapResult {
  const width = content.config.gridWidth;
  const height = content.config.gridHeight;
  let lastAttempt: GeneratedMapResult | null = null;
  let lastErrors: string[] = [];

  for (let attempt = 0; attempt < 25; attempt++) {
    const candidate = buildMapOnce(content, rng);
    const validation = validateGeneratedMap(
      candidate.tiles,
      candidate.campPosition,
      candidate.beastLairPosition,
      width,
      height,
      content
    );
    if (validation.ok) {
      return candidate;
    }
    lastAttempt = candidate;
    lastErrors = validation.errors;
  }

  throw new Error(`Failed to generate a valid template map after 25 attempts: ${lastErrors.join('; ')}`);
}

/**
 * Phase 3F: Stamps edge-based stone walls, open wooden doors, and RNG-picked optional doors from a HouseTemplateDef,
 * verifying that no wall touches the entrance or boss lair tile and every tile stays reachable from the entrance.
 */
function applyHouseTemplateWallsAndDoors(
  tiles: Record<string, TileState>,
  tpl: HouseTemplateDef,
  size: number,
  content: ContentBundle,
  rng: SeededRng
): void {
  const forbidWallOn = (c: Coord, dir: EdgeDir): boolean => {
    const nb = neighborInDir(c, dir);
    return (
      sameCoord(c, tpl.entrance) ||
      sameCoord(nb, tpl.entrance) ||
      sameCoord(c, tpl.lair) ||
      sameCoord(nb, tpl.lair)
    );
  };

  for (const w of tpl.walls) {
    if (forbidWallOn(w, w.dir)) continue;
    addWallEdge(tiles, { x: w.x, y: w.y }, w.dir, size, size);
  }
  for (const d of tpl.doors) {
    addDoorEdge(tiles, { x: d.x, y: d.y }, d.dir, size, size);
  }
  for (const opt of tpl.optionalDoors ?? []) {
    if (rng.next() < 0.5) {
      addDoorEdge(tiles, { x: opt.x, y: opt.y }, opt.dir, size, size);
    } else if (!forbidWallOn(opt, opt.dir)) {
      addWallEdge(tiles, { x: opt.x, y: opt.y }, opt.dir, size, size);
      // Guarantee every tile stays reachable; if closing this optional door disconnects any tile, turn it into an open door!
      const reach = getReachableTileKeysFrom(tiles, tpl.entrance, size, size, content);
      if (reach.size < size * size) {
        addDoorEdge(tiles, { x: opt.x, y: opt.y }, opt.dir, size, size);
      }
    }
  }
}

/**
 * Phase 3F & 4: Generates the Chapter 5 10x10 four-quarter map using house-style room layouts per quarter
 * with open wooden doorways connecting adjacent quarters, zero scattered obstacles, and lair in top-right >= 6 from entrance.
 */
export function generateChapter5Map(
  content: ContentBundle,
  rng: SeededRng
): GeneratedMapResult & { width: number; height: number } {
  const size = 10;
  const tplList = content.houseTemplates.chapters['5'] ?? [];
  const tpl: HouseTemplateDef | null = tplList.length > 0 ? rng.pick([...tplList]) : null;
  const campPosition: Coord = tpl ? { ...tpl.entrance } : { x: 4, y: 9 };
  const lairPosition: Coord = tpl ? { ...tpl.lair } : { x: 8, y: 1 };
  const tiles: Record<string, TileState> = {};

  const quarterBiomeAt = (x: number, y: number): BiomeId => {
    if (x < 5 && y < 5) return 'frozen_span';
    if (x >= 5 && y < 5) return 'sunken_ruins';
    if (x >= 5 && y >= 5) return 'lava_depths';
    return 'overgrown_terraces';
  };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const k = coordKey({ x, y });
      const biomeId = quarterBiomeAt(x, y);
      const biomeDef = content.biomes.get(biomeId)!;
      const surface = biomeDef.surfaces[(x * 3 + y * 5 + 5) % biomeDef.surfaces.length] ?? biomeDef.surfaces[0];
      tiles[k] = {
        key: k,
        x,
        y,
        biome: biomeId,
        height: 0,
        surface,
        obstacle: null,
        feature: null,
        crossing: null,
        transition: null,
        structureId: null,
        structureType: null,
        structureRole: null,
        isCamp: false,
        isBeastLair: false,
        revealed: false,
        entered: false,
        cracked: false,
        shrineUsed: false,
        isEmberTideLava: false,
        tempLavaUntilRound: null,
        crackedSealMark: false,
        scouted: false,
        walls: [],
        doors: [],
        cliffSides: [],
        herbConsumed: false,
        discoveryOutcome: null,
        monument: null
      };
    }
  }

  // Quarter border transitions (bridges / roads / shorelines along seams)
  for (let i = 0; i < size; i++) {
    const vTrans: 'road' | 'bridge' | 'shoreline' = i < 5 ? 'bridge' : 'road';
    for (const sx of [4, 5]) {
      const vt = tiles[coordKey({ x: sx, y: i })];
      if (vt) vt.transition = vTrans;
    }
    const hTrans: 'road' | 'bridge' | 'shoreline' = i < 5 ? 'shoreline' : 'road';
    for (const sy of [4, 5]) {
      const ht = tiles[coordKey({ x: i, y: sy })];
      if (ht) ht.transition = hTrans;
    }
  }

  // Apply hand-designed house-style walls & doors across all four quarters
  if (tpl) {
    applyHouseTemplateWallsAndDoors(tiles, tpl, size, content, rng);
    for (const hz of tpl.hazards ?? []) {
      const ht = tiles[coordKey(hz)];
      if (ht && !sameCoord(ht, campPosition) && !sameCoord(ht, lairPosition) && !isDoorwayTile(ht)) {
        ht.feature = hz.id;
      }
    }
  }

  // Entrance & 3 valid start tiles along bottom edge
  const validStartTiles: Coord[] = [
    { x: campPosition.x - 1, y: campPosition.y },
    { x: campPosition.x, y: campPosition.y },
    { x: campPosition.x + 1, y: campPosition.y }
  ].filter((c) => c.x >= 0 && c.x < size);

  const campTile = tiles[coordKey(campPosition)];
  campTile.biome = 'camp';
  campTile.surface = 'stone_hearth';
  campTile.isCamp = true;
  campTile.revealed = true;
  campTile.entered = true;

  for (const st of validStartTiles) {
    const t = tiles[coordKey(st)];
    if (t) t.revealed = true;
  }
  for (const n of getCardinalNeighbors(campPosition, size, size)) {
    const nt = tiles[coordKey(n)];
    if (nt && !hasWallBetweenTiles(campTile, nt)) nt.revealed = true;
  }

  // Boss Lair in top-right quarter, revealed from Round 1
  const lairTile = tiles[coordKey(lairPosition)];
  lairTile.isBeastLair = true;
  lairTile.obstacle = null;
  lairTile.feature = null;
  lairTile.revealed = true;

  // Structures: at most 1 of each type per quarter, never on lair, entrance, or doorway
  const springPos = tpl?.structures.healing_spring ?? { x: 0, y: 9 };
  const towerPos = tpl?.structures.watchtower ?? { x: 3, y: 0 };
  const marketPos = tpl?.structures.market ?? { x: 9, y: 9 };
  const petDenPos = tpl?.structures.pet_den ?? { x: 5, y: 0 };

  for (const [pos, feat] of [
    [springPos, 'healing_spring'],
    [towerPos, 'watchtower'],
    [marketPos, 'market'],
    [petDenPos, 'pet_den']
  ] as const) {
    const t = tiles[coordKey(pos)];
    if (t) {
      t.feature = feat;
      t.obstacle = null;
      t.revealed = true;
    }
  }

  return {
    width: size,
    height: size,
    tiles,
    campPosition,
    validStartTiles,
    doorGuardTiles: tpl?.doorGuardTiles ? tpl.doorGuardTiles.map((c) => ({ ...c })) : [],
    marketPosition: { ...marketPos },
    healingSpringPosition: { ...springPos },
    petDenPosition: { ...petDenPos },
    watchtowerPosition: { ...towerPos },
    beastLairPosition: { ...lairPosition }
  };
}

/**
 * Phase 3F: Generates a 6x6 chapter map for Chapters 1-4 from hand-designed edge-wall house/room templates
 * (or the 10x10 four-quarter house map for Chapter 5). Zero scattered blocking obstacles; walls sit strictly on tile edges!
 */
export function generateChapterMap(
  chapter: number,
  content: ContentBundle,
  rng: SeededRng
): GeneratedMapResult & { width: number; height: number } {
  const chCfg = content.bosses.chapters.find((c) => c.chapter === chapter);
  if (!chCfg || chCfg.multiBiome || chCfg.mapSize >= 10) {
    return generateChapter5Map(content, rng);
  }

  const size = chCfg.mapSize; // 6x6
  const biomeId = chCfg.primaryBiome;
  const biomeDef = content.biomes.get(biomeId)!;
  const tplList = content.houseTemplates.chapters[String(chapter)] ?? [];
  const tpl: HouseTemplateDef | null = tplList.length > 0 ? rng.pick([...tplList]) : null;
  const campPosition: Coord = tpl ? { ...tpl.entrance } : { x: 2, y: size - 1 };
  const lairCoord: Coord = tpl ? { ...tpl.lair } : { x: 2, y: 0 };
  const tiles: Record<string, TileState> = {};

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const k = coordKey({ x, y });
      const surface = biomeDef.surfaces[(x * 3 + y * 5 + chapter) % biomeDef.surfaces.length] ?? biomeDef.surfaces[0];
      tiles[k] = {
        key: k,
        x,
        y,
        biome: biomeId,
        height: 0,
        surface,
        obstacle: null,
        feature: null,
        crossing: null,
        transition: null,
        structureId: null,
        structureType: null,
        structureRole: null,
        isCamp: false,
        isBeastLair: false,
        revealed: false,
        entered: false,
        cracked: false,
        shrineUsed: false,
        isEmberTideLava: false,
        tempLavaUntilRound: null,
        crackedSealMark: false,
        scouted: false,
        walls: [],
        doors: [],
        cliffSides: [],
        herbConsumed: false,
        discoveryOutcome: null,
        monument: null
      };
    }
  }

  // Stamp hand-designed edge walls, open wooden doors, and non-blocking floor hazards
  if (tpl) {
    applyHouseTemplateWallsAndDoors(tiles, tpl, size, content, rng);
    for (const hz of tpl.hazards ?? []) {
      const ht = tiles[coordKey(hz)];
      if (ht && !sameCoord(ht, campPosition) && !sameCoord(ht, lairCoord) && !isDoorwayTile(ht)) {
        ht.feature = hz.id;
      }
    }
  }

  // Entrance & 3 valid start tiles along bottom edge (zero walls on entrance!)
  const validStartTiles: Coord[] = [
    { x: campPosition.x - 1, y: campPosition.y },
    { x: campPosition.x, y: campPosition.y },
    { x: campPosition.x + 1, y: campPosition.y }
  ].filter((c) => c.x >= 0 && c.x < size);

  const campTile = tiles[coordKey(campPosition)];
  campTile.biome = 'camp';
  campTile.surface = 'stone_hearth';
  campTile.obstacle = null;
  campTile.feature = null;
  campTile.isCamp = true;
  campTile.revealed = true;
  campTile.entered = true;

  for (const st of validStartTiles) {
    const t = tiles[coordKey(st)];
    if (t) {
      t.obstacle = null;
      if (!t.isCamp && t.feature && ['healing_spring', 'watchtower', 'pet_den'].includes(t.feature)) {
        t.feature = null;
      }
      t.revealed = true;
    }
  }
  for (const n of getCardinalNeighbors(campPosition, size, size)) {
    const nt = tiles[coordKey(n)];
    if (nt && !hasWallBetweenTiles(campTile, nt)) nt.revealed = true;
  }

  // Boss Lair (zero walls on lair tile, revealed from Round 1!)
  const lairTile = tiles[coordKey(lairCoord)];
  lairTile.isBeastLair = true;
  lairTile.obstacle = null;
  lairTile.feature = null;
  lairTile.revealed = true;

  // Place structures strictly on open non-doorway tiles (max 3 total, 4 on Ch 1 & 3 with Pet Den)
  const springPos = tpl?.structures.healing_spring ?? { x: 0, y: 4 };
  const towerPos = tpl?.structures.watchtower ?? { x: 5, y: 4 };
  const springTile = tiles[coordKey(springPos)];
  springTile.feature = 'healing_spring';
  springTile.obstacle = null;
  springTile.revealed = true;

  const towerTile = tiles[coordKey(towerPos)];
  towerTile.feature = 'watchtower';
  towerTile.obstacle = null;
  towerTile.revealed = true;

  let petDenPosition: Coord = { x: -1, y: -1 };
  if (chCfg.hasPetDen && tpl?.structures.pet_den) {
    const petTile = tiles[coordKey(tpl.structures.pet_den)];
    petTile.feature = 'pet_den';
    petTile.obstacle = null;
    petTile.revealed = true;
    petDenPosition = { ...tpl.structures.pet_den };
  }

  return {
    width: size,
    height: size,
    tiles,
    campPosition,
    validStartTiles,
    doorGuardTiles: tpl?.doorGuardTiles ? tpl.doorGuardTiles.map((c) => ({ ...c })) : [],
    marketPosition: { x: -1, y: -1 },
    healingSpringPosition: { ...springPos },
    petDenPosition,
    watchtowerPosition: { ...towerPos },
    beastLairPosition: { ...lairCoord }
  };
}
