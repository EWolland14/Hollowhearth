// Milestone M2: Full Seeded 10x10 Map Generator + Cardinal Grid, Height, Obstacle, Monument & LOS Engine Helpers.

import type { SeededRng } from './rng.js';
import type {
  BiomeId,
  ContentBundle,
  Coord,
  GameState,
  HeightLevel,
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

/** True if a tile can be crossed from `fromTile` to `toTile` respecting cliffs, ramps, obstacles, bridges, and Monuments. */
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

  // Base cost (thicket = 2, normal = 1) + uphill height cost (+1 if climbing higher, 0 if level or downhill)
  const baseCost = toTile.obstacle ? (content.obstacles.get(toTile.obstacle)?.moveCost ?? 1) : 1;
  const uphillCost = dh > 0 ? content.config.uphillExtraSpeedCost : 0;
  return { ok: true, moveCost: baseCost + uphillCost };
}

/**
 * Checks Bow Shot / Piercing Shot line of sight along a cardinal straight line:
 * - Blocked by obstacles with blocksLineOfSight (walls, tall trees, outcrops).
 * - Low tiles directly behind a higher tile are blocked (intervening tile.height > targetTile.height).
 * - Monuments do NOT block Bow Shot.
 */
export function hasBowLineOfSight(
  state: GameState,
  origin: Coord,
  target: Coord,
  content: ContentBundle
): { ok: true } | { ok: false; reason: string } {
  if (sameCoord(origin, target)) return { ok: true };
  if (origin.x !== target.x && origin.y !== target.y) {
    return { ok: false, reason: 'Bow Shot must fire along a straight grid line.' };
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
    if (isObstacleBlockingLineOfSight(midTile, content)) {
      const obsName = content.obstacles.get(midTile.obstacle!)?.name ?? 'Obstacle';
      return { ok: false, reason: `Line of sight blocked by ${obsName}.` };
    }
    if (midTile.height > targetTile.height) {
      return { ok: false, reason: 'Target is blocked behind higher ground.' };
    }
  }
  return { ok: true };
}

export function isTileOccupiedByEnemy(state: GameState, coord: Coord): boolean {
  if (state.beast.awakened && state.beast.health > 0 && sameCoord(state.beast.position, coord)) {
    return true;
  }
  return state.monsters.some((m) => sameCoord(m.position, coord));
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

    // Stop pathing through unentered face-down tiles (entering triggers discovery)
    if (cur.path.length > 0 && !curTile.revealed) continue;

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
      if (t.biome > nt.biome) continue; // Deduplicate unordered biome pairs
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

/** Returns all tile keys reachable from `origin` via legal cardinal steps (heights, cliffs, ramps, obstacles, bridges). */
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

/**
 * Full Milestone M2 Seeded 10x10 Map Generator:
 * - Fixed Camp on bottom edge (4, 9), starts revealed & clear.
 * - 4 connected biome regions with organic irregular boundaries (ZERO straight-line borders!) & transition features.
 * - Natural multi-tile surface patches using all 4 surface types per biome.
 * - Coherent height levels (0, 1, 2) with guaranteed ramps connecting low & high ground.
 * - Biome-authentic obstacles, crossings (bridges & ramps), special features, and walkable multi-tile structures.
 * - Beast's lair placed at random >= 6 tiles from Camp on a legally reachable non-obstacle tile.
 */
export function generateMap(
  content: ContentBundle,
  rng: SeededRng
): { tiles: Record<string, TileState>; campPosition: Coord; beastLairPosition: Coord } {
  const width = content.config.gridWidth;
  const height = content.config.gridHeight;
  const campPosition: Coord = { ...content.config.campPosition };
  const campKey = coordKey(campPosition);

  // 1. Seeded randomized 4-region biome growth (organic, connected, non-straight boundaries)
  const biomeIds = rng.shuffle(content.lists.biomes.map((b) => b.id));
  const midX = Math.floor(width / 2);
  const midY = Math.floor(height / 2);
  const quadrantSeeds = [
    { minX: 1, maxX: midX - 2, minY: 1, maxY: midY - 2 },
    { minX: midX + 1, maxX: width - 2, minY: 1, maxY: midY - 2 },
    { minX: Math.max(1, campPosition.x - 3), maxX: Math.max(1, campPosition.x - 1), minY: Math.max(midY + 1, campPosition.y - 3), maxY: height - 2 },
    { minX: Math.min(width - 2, campPosition.x + 1), maxX: Math.min(width - 2, campPosition.x + 3), minY: Math.max(midY + 1, campPosition.y - 3), maxY: height - 2 }
  ];

  const assigned = new Map<string, BiomeId>();
  const frontiers = new Map<BiomeId, Coord[]>();

  for (let i = 0; i < biomeIds.length; i++) {
    const bId = biomeIds[i];
    const q = quadrantSeeds[i % quadrantSeeds.length];
    let sx = q.minX + rng.nextInt(Math.max(1, q.maxX - q.minX + 1));
    let sy = q.minY + rng.nextInt(Math.max(1, q.maxY - q.minY + 1));
    if (sx === campPosition.x && sy === campPosition.y) sy = Math.max(0, sy - 1);
    const seedCoord = { x: sx, y: sy };
    assigned.set(coordKey(seedCoord), bId);
    frontiers.set(bId, [seedCoord]);
  }

  let unassignedCount = width * height - 1 - assigned.size;
  let guard = 0;
  while (unassignedCount > 0 && guard < width * height * 25) {
    guard += 1;
    const order = rng.shuffle(biomeIds);
    let grew = false;
    for (const bId of order) {
      const frontier = frontiers.get(bId)!;
      if (frontier.length === 0) continue;
      // Pick randomly from frontier to create jagged, organic tendrils rather than straight edges
      const idx = rng.nextInt(frontier.length);
      const cell = frontier[idx];
      const openNeighbors = getCardinalNeighbors(cell, width, height).filter((n) => {
        const nk = coordKey(n);
        return nk !== campKey && !assigned.has(nk);
      });
      if (openNeighbors.length === 0) {
        frontier.splice(idx, 1);
        continue;
      }
      const next = rng.pick(openNeighbors);
      assigned.set(coordKey(next), bId);
      frontier.push(next);
      unassignedCount -= 1;
      grew = true;
      if (unassignedCount <= 0) break;
    }
    if (!grew) {
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const k = coordKey({ x, y });
          if (k === campKey || assigned.has(k)) continue;
          const adj = getCardinalNeighbors({ x, y }, width, height).find((n) => assigned.has(coordKey(n)));
          if (adj) {
            const bId = assigned.get(coordKey(adj))!;
            assigned.set(k, bId);
            frontiers.get(bId)!.push({ x, y });
            unassignedCount -= 1;
          }
        }
      }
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
        herbConsumed: false,
        discoveryOutcome: null,
        monument: null
      };
    }
  }

  // 3. Enforce irregular boundaries: break any straight-line border between two biomes while preserving 4-connectivity
  for (let pass = 0; pass < 12 && hasStraightLineBiomeBorder(tiles, width, height); pass++) {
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

      // Try swapping one tile on the straight edge to create a jog, ensuring both biomes stay 4-connected and >= 8 tiles
      const shuffledEdges = rng.shuffle(pair.edges);
      for (const edge of shuffledEdges) {
        const candidates: Array<{ tile: TileState; from: BiomeId; to: BiomeId }> = [
          { tile: edge.tileA, from: pair.a, to: pair.b },
          { tile: edge.tileB, from: pair.b, to: pair.a }
        ];
        let swapped = false;
        for (const cand of candidates) {
          const prevCount = Array.from(assigned.values()).filter((b) => b === cand.from).length;
          if (prevCount <= 8) continue;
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

  // 4. Paint natural multi-tile surface patches (all 4 surface types per biome!)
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
    // Guarantee every single one of the 4 surfaces appears on at least its anchor tile
    for (const sc of seedCenters) {
      sc.anchor.surface = sc.surface;
    }
  }

  // 5. Assign coherent height plateaus (0 = low, 1 = mid, 2 = high)
  // Keep Camp (4,9) and its immediate north/side apron at height 0 for clean starting footing
  const campSafeKeys = new Set<string>([
    campKey,
    coordKey({ x: campPosition.x, y: Math.max(0, campPosition.y - 1) }),
    coordKey({ x: Math.max(0, campPosition.x - 1), y: campPosition.y }),
    coordKey({ x: Math.min(width - 1, campPosition.x + 1), y: campPosition.y })
  ]);

  // Seed 2 high-ground (level 2) plateaus and 2 mid-ground (level 1) plateaus across the map
  const plateauAnchors: Array<{ coord: Coord; level: HeightLevel; radius: number }> = [];
  const frozenTiles = Object.values(tiles).filter((t) => t.biome === 'frozen_span' && !campSafeKeys.has(t.key));
  const overgrownTiles = Object.values(tiles).filter((t) => t.biome === 'overgrown_terraces' && !campSafeKeys.has(t.key));
  const ruinsTiles = Object.values(tiles).filter((t) => t.biome === 'sunken_ruins' && !campSafeKeys.has(t.key));
  const lavaTiles = Object.values(tiles).filter((t) => t.biome === 'lava_depths' && !campSafeKeys.has(t.key));

  if (frozenTiles.length > 0) {
    const a = rng.pick(frozenTiles);
    plateauAnchors.push({ coord: { x: a.x, y: a.y }, level: 2, radius: 1 });
  }
  if (overgrownTiles.length > 0) {
    const a = rng.pick(overgrownTiles);
    plateauAnchors.push({ coord: { x: a.x, y: a.y }, level: 2, radius: 1 });
  }
  if (ruinsTiles.length > 0) {
    const a = rng.pick(ruinsTiles);
    plateauAnchors.push({ coord: { x: a.x, y: a.y }, level: 1, radius: 2 });
  }
  if (lavaTiles.length > 0) {
    const a = rng.pick(lavaTiles);
    plateauAnchors.push({ coord: { x: a.x, y: a.y }, level: 1, radius: 2 });
  }

  for (const anchor of plateauAnchors) {
    for (const tile of Object.values(tiles)) {
      if (campSafeKeys.has(tile.key)) continue;
      const d = manhattanDistance(tile, anchor.coord);
      if (d <= anchor.radius && tile.height < anchor.level) {
        tile.height = anchor.level;
      } else if (anchor.level === 2 && d === anchor.radius + 1 && tile.height === 0 && rng.next() < 0.45) {
        tile.height = 1;
      }
    }
  }

  // Guarantee at least one level-2 high tile adjacent to a level-0 low tile, bridged by a Ramp!
  let rampCount = 0;
  const highTiles = Object.values(tiles).filter((t) => t.height === 2 && !campSafeKeys.has(t.key));
  if (highTiles.length === 0) {
    const fallback = Object.values(tiles).find((t) => !campSafeKeys.has(t.key) && t.y <= 5);
    if (fallback) {
      fallback.height = 2;
      highTiles.push(fallback);
    }
  }

  for (const ht of rng.shuffle(highTiles)) {
    const lowNeighbors = getCardinalNeighbors(ht, width, height)
      .map((n) => tiles[coordKey(n)])
      .filter((nt) => nt && nt.height === 0 && !nt.isCamp && !nt.crossing);
    if (lowNeighbors.length > 0 && rampCount < 3) {
      const target = rng.pick(lowNeighbors);
      target.crossing = 'ramp';
      rampCount += 1;
    }
  }
  // If every level-2 plateau was wrapped completely in level-1 tiles, create one crisp cliff-and-ramp connection
  if (rampCount === 0 && highTiles.length > 0) {
    const ht = highTiles[0];
    const adj = getCardinalNeighbors(ht, width, height)
      .map((n) => tiles[coordKey(n)])
      .find((nt) => nt && !nt.isCamp);
    if (adj) {
      adj.height = 0;
      adj.crossing = 'ramp';
      rampCount += 1;
    }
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

  // 7. Stamp walkable multi-tile structures (Ruined Temple 2x2 in Overgrown/Ruins, Gatehouse 2x1 in Ruins)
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
      if (cells.some((c) => !c || c.isCamp || campSafeKeys.has(c.key) || c.crossing || c.structureId)) continue;
      const baseH = tl.height;
      cells.forEach((c, i) => {
        c.height = baseH;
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
        (t) => t.biome === 'sunken_ruins' && t.x < width - 1 && !campSafeKeys.has(t.key) && !t.structureId
      )
    );
    for (const left of candidates) {
      const right = tiles[coordKey({ x: left.x + 1, y: left.y })];
      if (!right || right.isCamp || campSafeKeys.has(right.key) || right.structureId || right.crossing) continue;
      const baseH = left.height;
      left.height = baseH;
      right.height = baseH;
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

  // 8. Place biome-specific features, obstacles, and bridge crossings (never on Camp, camp apron, ramps, or structures)
  const canPlaceTerrainOn = (t: TileState) =>
    !t.isCamp && !campSafeKeys.has(t.key) && !t.crossing && !t.structureId && !t.obstacle && !t.feature;

  // Frozen Span: frost_ridge features on height 2, ice_wall + frozen_lake obstacles
  const frozenOpen = rng.shuffle(Object.values(tiles).filter((t) => t.biome === 'frozen_span' && canPlaceTerrainOn(t)));
  const frozenHigh = frozenOpen.filter((t) => t.height === 2);
  for (const t of frozenHigh.slice(0, 3)) {
    t.feature = 'frost_ridge';
    t.surface = 'glacier_ridge';
  }
  const frozenRest = frozenOpen.filter((t) => !t.feature);
  for (const t of frozenRest.slice(0, 2)) t.obstacle = 'ice_wall';
  for (const t of frozenRest.slice(2, 4)) t.obstacle = 'frozen_lake';

  // Sunken Ruins: relic_site spiral carvings, stone_wall, deep_water (+ 1 bridge crossing!)
  const ruinsOpen = rng.shuffle(Object.values(tiles).filter((t) => t.biome === 'sunken_ruins' && canPlaceTerrainOn(t)));
  for (const t of ruinsOpen.slice(0, 2)) {
    t.feature = 'relic_site';
    t.surface = 'relic_spiral';
  }
  for (const t of ruinsOpen.slice(2, 4)) t.obstacle = 'stone_wall';
  if (ruinsOpen[4]) {
    ruinsOpen[4].obstacle = 'deep_water';
    ruinsOpen[4].crossing = 'bridge';
    ruinsOpen[4].transition = 'bridge';
  }
  if (ruinsOpen[5]) ruinsOpen[5].obstacle = 'deep_water';

  // Lava Depths: vents (+1 Arc), lava seams (1 dmg unless Shield), lava_river, rock_wall
  const lavaOpen = rng.shuffle(Object.values(tiles).filter((t) => t.biome === 'lava_depths' && canPlaceTerrainOn(t)));
  for (const t of lavaOpen.slice(0, 2)) t.feature = 'vent';
  for (const t of lavaOpen.slice(2, 5)) {
    t.feature = 'lava';
    t.surface = 'magma_seam';
  }
  for (const t of lavaOpen.slice(5, 7)) t.obstacle = 'lava_river';
  for (const t of lavaOpen.slice(7, 9)) t.obstacle = 'rock_wall';

  // Overgrown Terraces: herb patches (+2 HP), thickets (2 Speed), tall_tree, mountain_outcrop
  const overOpen = rng.shuffle(
    Object.values(tiles).filter((t) => t.biome === 'overgrown_terraces' && canPlaceTerrainOn(t))
  );
  for (const t of overOpen.slice(0, 2)) t.feature = 'herb';
  for (const t of overOpen.slice(2, 5)) t.obstacle = 'thicket';
  for (const t of overOpen.slice(5, 7)) t.obstacle = 'tall_tree';
  if (overOpen[7]) {
    overOpen[7].obstacle = 'mountain_outcrop';
    overOpen[7].height = 2;
  }

  // 8b. Guarantee all 4 surface types per biome remain present after structures & special features are stamped
  for (const biomeDef of content.lists.biomes) {
    const bTiles = Object.values(tiles).filter((t) => t.biome === biomeDef.id);
    const present = new Set(bTiles.map((t) => t.surface));
    const editable = bTiles.filter((t) => !t.structureId && !t.feature);
    for (const reqSurf of biomeDef.surfaces) {
      if (!present.has(reqSurf)) {
        const candidate = editable.find((t) => {
          const countOfItsSurf = bTiles.filter((x) => x.surface === t.surface).length;
          return countOfItsSurf > 1;
        }) ?? editable[0];
        if (candidate) {
          candidate.surface = reqSurf;
          present.add(reqSurf);
        }
      }
    }
  }

  // 9. Connectivity safety pass: ensure Camp reaches all major regions & place Beast's Lair >= 6 tiles from Camp
  let reachable = getReachableTileKeysFrom(tiles, campPosition, width, height, content);

  // If fewer than 65% of walkable tiles are reachable (due to a lucky wall/cliff ring), bridge or ramp into unreachable zones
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
      // Bridge or clear one blocking obstacle adjacent to reachable area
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

  // Pick Beast's lair randomly from reachable, non-Camp, non-obstacle, non-structure tiles at distance >= 6 from Camp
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

  return {
    tiles,
    campPosition,
    beastLairPosition: { x: lairTile.x, y: lairTile.y }
  };
}
