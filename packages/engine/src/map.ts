// Seeded 12x12 Template-Based Map Generator + Cardinal Grid, Height, Cliff, Cracked, Obstacle, Monument & LOS Engine Helpers.

import type { SeededRng } from './rng.js';
import type {
  BiomeId,
  ContentBundle,
  Coord,
  GameState,
  HeightLevel,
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

  for (let step = 1; step < dist; step++) {
    const midCoord = { x: origin.x + dx * step, y: origin.y + dy * step };
    const midTile = state.tiles[coordKey(midCoord)];
    if (!midTile) return { ok: false, reason: 'Line of sight leaves map bounds.' };
    if (kind === 'reach') {
      if (midTile.monument) {
        return { ok: false, blockedAt: midCoord, reason: 'Middle tile is blocked by a Monument.' };
      }
      if (midTile.obstacle && isObstacleBlockingMovement(midTile, content)) {
        const obsName = content.obstacles.get(midTile.obstacle)?.name ?? 'Obstacle';
        return { ok: false, blockedAt: midCoord, reason: `Middle tile blocked by ${obsName}.` };
      }
      if (midTile.obstacle && isObstacleBlockingLineOfSight(midTile, content)) {
        const obsName = content.obstacles.get(midTile.obstacle)?.name ?? 'Obstacle';
        return { ok: false, blockedAt: midCoord, reason: `Middle tile blocked by ${obsName}.` };
      }
    } else {
      if (isObstacleBlockingLineOfSight(midTile, content)) {
        const obsName = content.obstacles.get(midTile.obstacle!)?.name ?? 'Obstacle';
        return { ok: false, blockedAt: midCoord, reason: `Line of sight blocked by ${obsName}.` };
      }
    }
  }
  return { ok: true };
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
 * Phase 4 (Section 1): Generates the Chapter 5 10x10 four-quarter map:
 * - Top left (x 0..4, y 0..4): Frozen Span
 * - Top right (x 5..9, y 0..4): Sunken Ruins
 * - Bottom right (x 5..9, y 5..9): Lava Depths
 * - Bottom left (x 0..4, y 5..9): Overgrown Terraces
 * - Entrance at bottom center seam (4, 9) between the two bottom quarters.
 * - Boss lair (The Hollow Beast) in the top right quarter, >= 6 tiles from entrance.
 * - Borders between quarters use stone roads, bridges, or shorelines.
 * - At most one structure of each type per quarter, placed by seeded RNG, never on the lair.
 */
export function generateChapter5Map(
  content: ContentBundle,
  rng: SeededRng
): GeneratedMapResult & { width: number; height: number } {
  const size = 10;
  const campPosition: Coord = { x: 4, y: 9 }; // bottom center on seam between bottom-left (0..4) and bottom-right (5..9)
  const tiles: Record<string, TileState> = {};

  const quarterBiomeAt = (x: number, y: number): BiomeId => {
    if (x < 5 && y < 5) return 'frozen_span';
    if (x >= 5 && y < 5) return 'sunken_ruins';
    if (x >= 5 && y >= 5) return 'lava_depths';
    return 'overgrown_terraces';
  };

  const chosenTemplates: Record<BiomeId, MapTemplateDef | null> = {
    frozen_span: null,
    sunken_ruins: null,
    lava_depths: null,
    overgrown_terraces: null
  };
  for (const bId of ['frozen_span', 'sunken_ruins', 'lava_depths', 'overgrown_terraces'] as BiomeId[]) {
    const list = content.mapTemplates.get(bId) ?? [];
    if (list.length > 0) chosenTemplates[bId] = rng.pick([...list]);
  }

  // 1. Build 10x10 grid with 4 strict 5x5 quarters and template heights
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const k = coordKey({ x, y });
      const biomeId = quarterBiomeAt(x, y);
      const biomeDef = content.biomes.get(biomeId)!;
      const lx = x % 5;
      const ly = y % 5;
      const tpl = chosenTemplates[biomeId];
      const rawH = tpl?.heights?.[ly]?.[lx] ?? 0;
      // Keep seam tiles gently leveled (height <= 1) so quarter transitions connect cleanly
      const onSeam = x === 4 || x === 5 || y === 4 || y === 5;
      const height: HeightLevel = onSeam ? 0 : rawH === 2 ? 2 : rawH === 1 ? 1 : 0;
      const surface = biomeDef.surfaces[(x * 3 + y * 5 + 5) % biomeDef.surfaces.length] ?? biomeDef.surfaces[0];

      tiles[k] = {
        key: k,
        x,
        y,
        biome: biomeId,
        height,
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
        cliffSides: [],
        herbConsumed: false,
        discoveryOutcome: null,
        monument: null
      };
    }
  }

  // 2. Apply template ramps, obstacles, and biome features inside each 5x5 quarter
  const quarterOffsets: Array<{ biomeId: BiomeId; ox: number; oy: number }> = [
    { biomeId: 'frozen_span', ox: 0, oy: 0 },
    { biomeId: 'sunken_ruins', ox: 5, oy: 0 },
    { biomeId: 'lava_depths', ox: 5, oy: 5 },
    { biomeId: 'overgrown_terraces', ox: 0, oy: 5 }
  ];
  for (const q of quarterOffsets) {
    const tpl = chosenTemplates[q.biomeId];
    if (!tpl) continue;
    for (const [rx, ry] of tpl.ramps) {
      if (rx < 5 && ry < 5) {
        const t = tiles[coordKey({ x: q.ox + rx, y: q.oy + ry })];
        if (t) t.crossing = 'ramp';
      }
    }
    for (const obs of tpl.obstacles) {
      if (obs.x < 5 && obs.y < 5) {
        const tx = q.ox + obs.x;
        const ty = q.oy + obs.y;
        const onSeam = tx === 4 || tx === 5 || ty === 4 || ty === 5;
        const t = tiles[coordKey({ x: tx, y: ty })];
        if (t && !onSeam && !sameCoord(t, campPosition)) {
          t.obstacle = obs.id;
          if (obs.crossing) t.crossing = obs.crossing;
        }
      }
    }
    for (const feat of tpl.features) {
      if (feat.x < 5 && feat.y < 5) {
        const tx = q.ox + feat.x;
        const ty = q.oy + feat.y;
        const onSeam = tx === 4 || tx === 5 || ty === 4 || ty === 5;
        const t = tiles[coordKey({ x: tx, y: ty })];
        if (t && !onSeam && !sameCoord(t, campPosition) && !t.obstacle) {
          t.feature = feat.id;
        }
      }
    }
  }

  // 3. Quarter border transitions (stone roads, bridges, shorelines) along x=4|5 and y=4|5
  for (let i = 0; i < size; i++) {
    // Vertical seam between left quarters (Frozen/Overgrown) and right quarters (Sunken/Lava)
    const vTrans: 'road' | 'bridge' | 'shoreline' = i < 5 ? 'bridge' : 'road';
    for (const sx of [4, 5]) {
      const vt = tiles[coordKey({ x: sx, y: i })];
      if (vt) {
        vt.transition = vTrans;
        vt.obstacle = null;
        if (vTrans === 'bridge' && (i === 2 || i === 3)) vt.crossing = 'bridge';
      }
    }
    // Horizontal seam between top quarters (Frozen/Sunken) and bottom quarters (Overgrown/Lava)
    const hTrans: 'road' | 'bridge' | 'shoreline' = i < 5 ? 'shoreline' : 'road';
    for (const sy of [4, 5]) {
      const ht = tiles[coordKey({ x: i, y: sy })];
      if (ht) {
        ht.transition = hTrans;
        ht.obstacle = null;
      }
    }
  }

  // 4. Configure bottom-center Entrance (Camp) at (4, 9) and 3 valid start tiles along the bottom edge
  const validStartTiles: Coord[] = [
    { x: campPosition.x - 1, y: campPosition.y },
    { x: campPosition.x, y: campPosition.y },
    { x: campPosition.x + 1, y: campPosition.y }
  ];
  const campTile = tiles[coordKey(campPosition)];
  campTile.biome = 'camp';
  campTile.height = 0;
  campTile.surface = 'stone_hearth';
  campTile.obstacle = null;
  campTile.feature = null;
  campTile.crossing = null;
  campTile.isCamp = true;
  campTile.revealed = true;
  campTile.entered = true;

  for (const st of validStartTiles) {
    const t = tiles[coordKey(st)];
    if (t && !t.isCamp) {
      t.height = 0;
      t.obstacle = null;
      t.feature = null;
      t.revealed = true;
    }
  }

  for (const n of getCardinalNeighbors(campPosition, size, size)) {
    const nt = tiles[coordKey(n)];
    if (nt) {
      if (nt.height === 2) nt.height = 1;
      nt.obstacle = null;
      nt.revealed = true;
    }
  }

  // 5. BFS reachable set from entrance
  const reachable = getReachableTileKeysFrom(tiles, campPosition, size, size, content);

  // 6. Place Boss Lair (The Hollow Beast) strictly in the Top-Right quarter (x: 5..9, y: 0..4), >= 6 tiles from entrance
  const lairCandidates = Object.values(tiles).filter(
    (t) =>
      t.x >= 5 &&
      t.x <= 9 &&
      t.y >= 0 &&
      t.y <= 4 &&
      reachable.has(t.key) &&
      !t.isCamp &&
      !isObstacleBlockingMovement(t, content) &&
      manhattanDistance(t, campPosition) >= 6
  );
  lairCandidates.sort((a, b) => manhattanDistance(b, campPosition) - manhattanDistance(a, campPosition));
  const topLairPool = lairCandidates.slice(0, Math.min(6, lairCandidates.length));
  const lairTile =
    topLairPool.length > 0 ? rng.pick(topLairPool) : tiles[coordKey({ x: 8, y: 1 })];
  lairTile.isBeastLair = true;
  lairTile.obstacle = null;
  lairTile.feature = null;
  lairTile.height = 0;
  lairTile.revealed = true; // Boss starts awake and visible in its lair from Round 1!

  // Keep a clear open corridor from entrance (4, 9) up seam x=4 to lairTile.y and across to lairTile.x
  const laneKeys = new Set<string>([campTile.key, lairTile.key]);
  for (let y = campPosition.y; y >= lairTile.y; y--) {
    const lt = tiles[coordKey({ x: campPosition.x, y })];
    if (lt) {
      lt.obstacle = null;
      if (!lt.isCamp && !lt.isBeastLair) lt.feature = null;
      lt.height = 0;
      laneKeys.add(lt.key);
    }
  }
  const minLx = Math.min(campPosition.x, lairTile.x);
  const maxLx = Math.max(campPosition.x, lairTile.x);
  for (let x = minLx; x <= maxLx; x++) {
    const lt = tiles[coordKey({ x, y: lairTile.y })];
    if (lt) {
      lt.obstacle = null;
      if (!lt.isCamp && !lt.isBeastLair) lt.feature = null;
      lt.height = 0;
      laneKeys.add(lt.key);
    }
  }

  // 7. Place at most one structure of each type per quarter via seeded RNG, NEVER on the lair, start tiles, or open lane!
  const used = new Set<string>([...laneKeys, ...validStartTiles.map(coordKey)]);
  const pickInQuarter = (qxMin: number, qxMax: number, qyMin: number, qyMax: number): TileState => {
    const pool = Object.values(tiles).filter(
      (t) =>
        t.x >= qxMin &&
        t.x <= qxMax &&
        t.y >= qyMin &&
        t.y <= qyMax &&
        reachable.has(t.key) &&
        !used.has(t.key) &&
        !t.isBeastLair &&
        !t.isCamp &&
        !isObstacleBlockingMovement(t, content)
    );
    const chosen =
      pool.length > 0
        ? rng.pick(pool)
        : Object.values(tiles).find((t) => !used.has(t.key) && !t.isBeastLair && !t.isCamp)!;
    used.add(chosen.key);
    chosen.obstacle = null;
    chosen.revealed = true;
    return chosen;
  };

  // One structure in each quarter (strictly <= 1 of each type per quarter, none on lair)
  const healingSpringTile = pickInQuarter(0, 4, 5, 9); // Overgrown Terraces (BL)
  healingSpringTile.feature = 'healing_spring';

  const watchtowerTile = pickInQuarter(0, 4, 0, 4); // Frozen Span (TL)
  watchtowerTile.feature = 'watchtower';

  const marketTile = pickInQuarter(5, 9, 5, 9); // Lava Depths (BR)
  marketTile.feature = 'market';

  const petDenTile = pickInQuarter(5, 9, 0, 4); // Sunken Ruins (TR, guaranteed != lair)
  petDenTile.feature = 'pet_den';

  // Cap obstacles + ice hazards to <= 25% of map tiles (<= 22 of 100 tiles)
  const obsOrIce = Object.values(tiles).filter(
    (t) => t.obstacle !== null || t.feature === 'frost_ridge' || t.feature === 'lava'
  );
  if (obsOrIce.length > 22) {
    for (const extra of rng.shuffle(obsOrIce).slice(22)) {
      extra.obstacle = null;
      if (extra.feature === 'frost_ridge' || extra.feature === 'lava') extra.feature = null;
    }
  }

  // Ensure every quarter keeps its key biome surfaces represented
  computeCliffSides(tiles, size, size, content.config.cliffHeightDifference);

  return {
    width: size,
    height: size,
    tiles,
    campPosition,
    validStartTiles,
    marketPosition: { x: marketTile.x, y: marketTile.y },
    healingSpringPosition: { x: healingSpringTile.x, y: healingSpringTile.y },
    petDenPosition: { x: petDenTile.x, y: petDenTile.y },
    watchtowerPosition: { x: watchtowerTile.x, y: watchtowerTile.y },
    beastLairPosition: { x: lairTile.x, y: lairTile.y }
  };
}

/**
 * Phase 3 & 4: Generates a 6x6 single-biome chapter map for Chapters 1-4 from hand-designed biome templates,
 * or the 10x10 four-quarter map for Chapter 5.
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
  const templates = content.mapTemplates.get(biomeId) ?? [];
  const tpl: MapTemplateDef | null = templates.length > 0 ? rng.pick([...templates]) : null;
  const campPosition: Coord = { x: Math.floor(size / 2) - 1, y: size - 1 }; // bottom edge (2, 5)
  const tiles: Record<string, TileState> = {};

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const k = coordKey({ x, y });
      const rawH = tpl?.heights?.[y]?.[x] ?? 0;
      const height: HeightLevel = rawH === 2 ? 2 : rawH === 1 ? 1 : 0;
      const surface = biomeDef.surfaces[(x * 3 + y * 5 + chapter) % biomeDef.surfaces.length] ?? biomeDef.surfaces[0];
      tiles[k] = {
        key: k,
        x,
        y,
        biome: biomeId,
        height,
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
        cliffSides: [],
        herbConsumed: false,
        discoveryOutcome: null,
        monument: null
      };
    }
  }

  // Apply template ramps, obstacles, and biome hazards
  if (tpl) {
    for (const [rx, ry] of tpl.ramps) {
      const t = tiles[coordKey({ x: rx, y: ry })];
      if (t) t.crossing = 'ramp';
    }
    for (const obs of tpl.obstacles) {
      const t = tiles[coordKey({ x: obs.x, y: obs.y })];
      if (t && !sameCoord(t, campPosition)) {
        t.obstacle = obs.id;
        if (obs.crossing) t.crossing = obs.crossing;
      }
    }
    for (const feat of tpl.features) {
      const t = tiles[coordKey({ x: feat.x, y: feat.y })];
      if (t && !sameCoord(t, campPosition) && !t.obstacle) {
        t.feature = feat.id;
      }
    }
  }

  // Configure entrance (Camp) on bottom edge and 3 valid start tiles for Preview Table
  const validStartTiles: Coord[] = [
    { x: campPosition.x - 1, y: campPosition.y },
    { x: campPosition.x, y: campPosition.y },
    { x: campPosition.x + 1, y: campPosition.y }
  ].filter((c) => c.x >= 0 && c.x < size);

  const campTile = tiles[coordKey(campPosition)];
  campTile.biome = 'camp';
  campTile.height = 0;
  campTile.surface = 'stone_hearth';
  campTile.obstacle = null;
  campTile.feature = null;
  campTile.crossing = null;
  campTile.isCamp = true;
  campTile.revealed = true;
  campTile.entered = true;

  for (const st of validStartTiles) {
    const t = tiles[coordKey(st)];
    if (t && !t.isCamp) {
      t.height = 0;
      t.obstacle = null;
      t.feature = null;
      t.crossing = null;
      t.revealed = true;
    }
  }

  // Reveal tiles directly adjacent to the entrance
  for (const n of getCardinalNeighbors(campPosition, size, size)) {
    const nt = tiles[coordKey(n)];
    if (nt) {
      if (nt.height === 2) nt.height = 1;
      nt.obstacle = null;
      nt.revealed = true;
    }
  }

  // Phase 3D (Section 4 Clearer Board): Place Boss Lair straight across on the entrance column (distance 5 >= 4)
  // and keep the ENTIRE straight lane from entrance to lair completely open (zero obstacles, zero structures, flat height 0)!
  const lairCoord: Coord = { x: campPosition.x, y: 0 };
  const lairTile = tiles[coordKey(lairCoord)];
  lairTile.isBeastLair = true;
  lairTile.obstacle = null;
  lairTile.feature = null;
  lairTile.crossing = null;
  lairTile.height = 0;
  lairTile.revealed = true; // Boss starts awake and visible in its lair from Round 1!

  const straightLaneKeys = new Set<string>();
  for (let y = 0; y < size; y++) {
    const lt = tiles[coordKey({ x: campPosition.x, y })];
    if (lt) {
      lt.obstacle = null;
      if (!lt.isCamp && !lt.isBeastLair) lt.feature = null;
      lt.crossing = null;
      lt.height = 0;
      straightLaneKeys.add(lt.key);
    }
  }

  // Phase 3D (Section 4 Clearer Board): Cap obstacles and ice hazards to no more than ~25% of tiles (<= 8 of 36 tiles)
  const maxObsAndIce = Math.min(8, Math.floor(size * size * 0.25));
  const obsAndIceTiles = Object.values(tiles).filter(
    (t) =>
      !straightLaneKeys.has(t.key) &&
      (t.obstacle !== null || t.feature === 'frost_ridge' || t.feature === 'lava')
  );
  if (obsAndIceTiles.length > maxObsAndIce) {
    for (const extra of rng.shuffle(obsAndIceTiles).slice(maxObsAndIce)) {
      extra.obstacle = null;
      if (extra.feature === 'frost_ridge' || extra.feature === 'lava') {
        extra.feature = null;
      }
    }
  }

  // BFS reachable tiles from entrance to place structures cleanly off the straight lane & start tiles
  const computeReachable = (): Set<string> => {
    const visited = new Set<string>([coordKey(campPosition)]);
    const queue: Coord[] = [campPosition];
    while (queue.length > 0) {
      const cur = queue.shift()!;
      const curTile = tiles[coordKey(cur)];
      for (const n of getCardinalNeighbors(cur, size, size)) {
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
  };

  const reachable = computeReachable();

  // At most 3 structures (Entrance + Healing Spring + Watchtower; +1 Pet Den on Chapters 1 and 3 = 4 total)
  // Never placed on the straight lane, lair, or valid start tiles!
  const used = new Set<string>([...straightLaneKeys, ...validStartTiles.map(coordKey)]);
  const pickStructureTile = (preferSide: 'left' | 'right', preferMid: boolean): TileState => {
    const pool = Object.values(tiles).filter(
      (t) =>
        reachable.has(t.key) &&
        !used.has(t.key) &&
        !t.feature &&
        !isObstacleBlockingMovement(t, content)
    );
    const ranked = pool.sort((a, b) => {
      const aSideMatch = (preferSide === 'left' ? a.x < campPosition.x : a.x > campPosition.x) ? 0 : 2;
      const bSideMatch = (preferSide === 'left' ? b.x < campPosition.x : b.x > campPosition.x) ? 0 : 2;
      const da = Math.abs(manhattanDistance(a, campPosition) - (preferMid ? 2 : 3)) + aSideMatch;
      const db = Math.abs(manhattanDistance(b, campPosition) - (preferMid ? 2 : 3)) + bSideMatch;
      return da - db;
    });
    const chosen =
      ranked[0] ??
      Object.values(tiles).find((t) => !used.has(t.key) && !t.isCamp && !t.isBeastLair)!;
    used.add(chosen.key);
    chosen.obstacle = null;
    chosen.revealed = true;
    return chosen;
  };

  const healingSpringTile = pickStructureTile('left', true);
  healingSpringTile.feature = 'healing_spring';

  const watchtowerTile = pickStructureTile('right', false);
  watchtowerTile.feature = 'watchtower';

  let petDenPosition: Coord = { x: -1, y: -1 };
  if (chCfg.hasPetDen) {
    const petDenTile = pickStructureTile('right', true);
    petDenTile.feature = 'pet_den';
    petDenPosition = { x: petDenTile.x, y: petDenTile.y };
  }

  // Mark cliff sides cleanly for 2-level drops
  for (const t of Object.values(tiles)) {
    const dirs: Array<{ dx: number; dy: number; side: 'n' | 's' | 'e' | 'w' }> = [
      { dx: 0, dy: -1, side: 'n' },
      { dx: 0, dy: 1, side: 's' },
      { dx: 1, dy: 0, side: 'e' },
      { dx: -1, dy: 0, side: 'w' }
    ];
    for (const d of dirs) {
      const nt = tiles[coordKey({ x: t.x + d.dx, y: t.y + d.dy })];
      if (nt && t.height - nt.height >= content.config.cliffHeightDifference) {
        if (t.crossing !== 'ramp' && nt.crossing !== 'ramp') {
          t.cliffSides.push(d.side);
        }
      }
    }
  }

  return {
    width: size,
    height: size,
    tiles,
    campPosition,
    validStartTiles,
    marketPosition: { x: -1, y: -1 },
    healingSpringPosition: { x: healingSpringTile.x, y: healingSpringTile.y },
    petDenPosition,
    watchtowerPosition: { x: watchtowerTile.x, y: watchtowerTile.y },
    beastLairPosition: { x: lairTile.x, y: lairTile.y }
  };
}
