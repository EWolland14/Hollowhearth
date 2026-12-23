// M2: Map System — isometric coordinates, blocks, biome generation, fog, cliffs/walls, LOS, dangerous tiles, locations.

import type { BiomeId, ContentBundle, Coord, GameState, Tile } from './types.js';
import type { SeededRng } from './rng.js';

export function coordKey(c: Coord): string {
  return `${c.x},${c.y}`;
}

export function blockKey(bx: number, by: number): string {
  return `${bx},${by}`;
}

export function parseCoordKey(key: string): Coord {
  const [x, y] = key.split(',').map(Number);
  return { x, y };
}

/** 8-directional Chebyshev distance (Section 6: adjacent = 1 tile away in 8 directions). */
export function chebyshevDistance(a: Coord, b: Coord): number {
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
}

export function isAdjacent(a: Coord, b: Coord): boolean {
  const d = chebyshevDistance(a, b);
  return d === 1;
}

export function sameCoord(a: Coord, b: Coord): boolean {
  return a.x === b.x && a.y === b.y;
}

export function getNeighbors8(c: Coord): Coord[] {
  const out: Coord[] = [];
  for (let dx = -1; dx <= 1; dx++) {
    for (let dy = -1; dy <= 1; dy++) {
      if (dx === 0 && dy === 0) continue;
      out.push({ x: c.x + dx, y: c.y + dy });
    }
  }
  return out;
}

/** Convert grid coordinates to standard 2:1 isometric screen space. */
export function gridToIso(c: Coord, tileWidth = 64, tileHeight = 32): { isoX: number; isoY: number } {
  return {
    isoX: (c.x - c.y) * (tileWidth / 2),
    isoY: (c.x + c.y) * (tileHeight / 2)
  };
}

/** Convert isometric screen space back to nearest integer grid coordinates. */
export function isoToGrid(isoX: number, isoY: number, tileWidth = 64, tileHeight = 32): Coord {
  const halfW = tileWidth / 2;
  const halfH = tileHeight / 2;
  const x = Math.round((isoX / halfW + isoY / halfH) / 2);
  const y = Math.round((isoY / halfH - isoX / halfW) / 2);
  return { x, y };
}

export function coordToBlock(c: Coord, blockSize: number): { blockX: number; blockY: number } {
  const half = Math.floor(blockSize / 2);
  const blockX = Math.floor((c.x + half) / blockSize);
  const blockY = Math.floor((c.y + half) / blockSize);
  return { blockX, blockY };
}

export function blockOrigin(bx: number, by: number, blockSize: number): Coord {
  const half = Math.floor(blockSize / 2);
  return {
    x: bx * blockSize - half,
    y: by * blockSize - half
  };
}

export function isTilePassableForPlayer(tile: Tile | undefined, canPhaseCliff = false): boolean {
  if (!tile) return false;
  if (tile.isWall) return false;
  if (tile.isCliff && !canPhaseCliff) return false;
  return true;
}

export function isTilePassableForMonster(
  tile: Tile | undefined,
  monsterTrait?: string
): boolean {
  if (!tile) return false;
  if (tile.isCliff || tile.isWall) return false;
  if (tile.barrier && tile.barrier.roundsRemaining > 0) return false;
  if (tile.building) {
    const bId = tile.building.buildingId;
    if (bId === 'barricade' || bId === 'thornfence') return false;
    if (bId === 'ice_wall' && monsterTrait !== 'phase_ice_walls') return false;
  }
  return true;
}

export function tileBlocksLineOfSight(tile: Tile | undefined): boolean {
  if (!tile) return true;
  if (tile.isCliff || tile.isWall) return true;
  if (tile.barrier && tile.barrier.roundsRemaining > 0) return true;
  if (tile.building && tile.building.buildingId === 'barricade' && tile.building.stage >= 2) {
    return true;
  }
  return false;
}

/**
 * Supercover Bresenham line-of-sight check between two grid coordinates.
 * Intermediate tiles with cliffs, walls, barriers, or stage 2+ barricades block LOS.
 */
export function hasLineOfSight(
  tiles: Record<string, Tile>,
  from: Coord,
  to: Coord,
  ignoreCover = false
): boolean {
  if (ignoreCover) return true;
  if (sameCoord(from, to)) return true;

  let x0 = from.x;
  let y0 = from.y;
  const x1 = to.x;
  const y1 = to.y;

  const dx = Math.abs(x1 - x0);
  const dy = Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let err = dx - dy;

  while (true) {
    const e2 = 2 * err;
    if (e2 > -dy) {
      err -= dy;
      x0 += sx;
    }
    if (e2 < dx) {
      err += dx;
      y0 += sy;
    }
    if (x0 === x1 && y0 === y1) return true;
    const mid = tiles[coordKey({ x: x0, y: y0 })];
    if (tileBlocksLineOfSight(mid)) return false;
  }
}

/** Generate the initial world grid (unexplored fog outside starting campsite block). */
export function initializeMap(
  content: ContentBundle,
  rng: SeededRng
): {
  tiles: Record<string, Tile>;
  exploredBlocks: string[];
  bossTerritoryBlock: { blockX: number; blockY: number };
} {
  const { blockSize } = content.config.map;
  const tiles: Record<string, Tile> = {};
  const exploredBlocks: string[] = [];

  // Place boss territory randomly at distance 2 blocks from campsite (block 0,0)
  const candidateBossBlocks: Array<{ blockX: number; blockY: number }> = [];
  for (let bx = -2; bx <= 2; bx++) {
    for (let by = -2; by <= 2; by++) {
      if (Math.max(Math.abs(bx), Math.abs(by)) === 2) {
        candidateBossBlocks.push({ blockX: bx, blockY: by });
      }
    }
  }
  const bossTerritoryBlock = rng.pick(candidateBossBlocks);

  // Assign biomes to surrounding blocks deterministically so surrounding terrain stays coherent
  const blockBiomes = new Map<string, BiomeId>();
  blockBiomes.set(blockKey(0, 0), 'campsite');

  const explorableBiomes = content.lists.explorableBiomes.map((b) => b.id);
  for (let bx = -2; bx <= 2; bx++) {
    for (let by = -2; by <= 2; by++) {
      if (bx === 0 && by === 0) continue;
      // Pick matching neighbor biome 50% of the time for natural terrain cohesion
      const neighborBiomes: BiomeId[] = [];
      for (const [dx, dy] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1]
      ]) {
        const nb = blockBiomes.get(blockKey(bx + dx, by + dy));
        if (nb && nb !== 'campsite') neighborBiomes.push(nb);
      }
      const chosen =
        neighborBiomes.length > 0 && rng.chance(0.45)
          ? rng.pick(neighborBiomes)
          : rng.pick(explorableBiomes);
      blockBiomes.set(blockKey(bx, by), chosen);
    }
  }

  // Ensure at least one Sunken Ruins or Lava Depths block exists so Scriptorium is reachable
  const hasScriptoriumBiome = Array.from(blockBiomes.values()).some(
    (b) => b === 'sunken_ruins' || b === 'lava_depths'
  );
  if (!hasScriptoriumBiome) {
    blockBiomes.set(blockKey(1, 0), 'sunken_ruins');
  }

  // Populate all 5x5 blocks (-2..2 in each axis => 15x15 tiles)
  for (let bx = -2; bx <= 2; bx++) {
    for (let by = -2; by <= 2; by++) {
      const biome = blockBiomes.get(blockKey(bx, by))!;
      const isBossBlock = bx === bossTerritoryBlock.blockX && by === bossTerritoryBlock.blockY;
      const isStartBlock = bx === 0 && by === 0;
      generateBlockTiles(tiles, content, rng, bx, by, biome, isStartBlock, isBossBlock);
      if (isStartBlock) {
        exploredBlocks.push(blockKey(0, 0));
      }
    }
  }

  // Guarantee at least one Scriptorium tile exists on the map for wizard unlock path
  const anyScriptorium = Object.values(tiles).some((t) => t.locationId === 'scriptorium');
  if (!anyScriptorium) {
    const candidate = Object.values(tiles).find(
      (t) =>
        (t.biome === 'sunken_ruins' || t.biome === 'lava_depths') &&
        !t.isCliff &&
        !t.isWall &&
        !t.isBossTerritory
    );
    if (candidate) {
      candidate.locationId = 'scriptorium';
      candidate.isDangerous = false;
    }
  }

  return { tiles, exploredBlocks, bossTerritoryBlock };
}

export function generateBlockTiles(
  tiles: Record<string, Tile>,
  content: ContentBundle,
  rng: SeededRng,
  bx: number,
  by: number,
  biome: BiomeId,
  explored: boolean,
  isBossTerritory: boolean
): Tile[] {
  const { blockSize, dangerousTileBaseChance, cliffChance, crystalChance } = content.config.map;
  const origin = blockOrigin(bx, by, blockSize);
  const created: Tile[] = [];

  // Pick at most 1 location for non-campsite blocks matching biome
  let locationCoordKey: string | null = null;
  let chosenLocationId: string | null = null;
  if (biome !== 'campsite' && !isBossTerritory) {
    const matchingLocations = content.lists.locations.filter((loc) => loc.biomes.includes(biome));
    if (matchingLocations.length > 0 && rng.chance(0.75)) {
      chosenLocationId = rng.pick(matchingLocations).id;
      const lx = origin.x + rng.int(0, blockSize - 1);
      const ly = origin.y + rng.int(0, blockSize - 1);
      locationCoordKey = coordKey({ x: lx, y: ly });
    }
  }

  for (let dx = 0; dx < blockSize; dx++) {
    for (let dy = 0; dy < blockSize; dy++) {
      const x = origin.x + dx;
      const y = origin.y + dy;
      const key = coordKey({ x, y });
      const isCenter = x === 0 && y === 0;
      const isStartBlock = biome === 'campsite';
      const isLocationTile = key === locationCoordKey;

      // Never put cliffs/danger on center campsite tile or location tile or block center (guarantee connectivity)
      const isBlockCenter = dx === Math.floor(blockSize / 2) && dy === Math.floor(blockSize / 2);
      const canHaveObstacle = !isStartBlock && !isLocationTile && !isBlockCenter;

      const isCliff = canHaveObstacle && rng.chance(cliffChance);
      const isWall = !isCliff && canHaveObstacle && biome === 'sunken_ruins' && rng.chance(0.08);
      const isDangerous =
        !isStartBlock &&
        !isCliff &&
        !isWall &&
        !isLocationTile &&
        rng.chance(dangerousTileBaseChance);
      const hasCrystal =
        !isStartBlock && !isCliff && !isWall && !isDangerous && !isLocationTile && rng.chance(crystalChance);

      const tile: Tile = {
        key,
        x,
        y,
        blockX: bx,
        blockY: by,
        biome,
        explored,
        isCliff,
        isWall,
        isDangerous,
        dangerRevealed: false,
        hasCrystal,
        crystalHarvested: false,
        hasRubble: false,
        hasLavaPatch: false,
        isBossTerritory,
        locationId: isCenter ? 'campsite' : isLocationTile ? chosenLocationId : null,
        building: null,
        barrier: null,
        droppedItems: [],
        locationVisitedThisRoundBy: []
      };
      tiles[key] = tile;
      created.push(tile);
    }
  }

  return created;
}

/** Pick a biome matching adjacent explored terrain (or random explorable biome). */
export function chooseAdjacentBiome(
  state: GameState,
  content: ContentBundle,
  rng: SeededRng,
  bx: number,
  by: number,
  excludeBiome?: BiomeId
): BiomeId {
  const neighborBiomes: BiomeId[] = [];
  for (const [dx, dy] of [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1]
  ]) {
    const nbOrigin = blockOrigin(bx + dx, by + dy, content.config.map.blockSize);
    const tile = state.tiles[coordKey(nbOrigin)];
    if (tile && tile.explored && tile.biome !== 'campsite' && tile.biome !== excludeBiome) {
      neighborBiomes.push(tile.biome);
    }
  }
  const allExplorable = content.lists.explorableBiomes
    .map((b) => b.id)
    .filter((id) => id !== excludeBiome);

  if (neighborBiomes.length > 0 && rng.chance(0.6)) {
    return rng.pick(neighborBiomes);
  }
  return rng.pick(allExplorable.length > 0 ? allExplorable : content.lists.explorableBiomes.map((b) => b.id));
}

export function isAdjacentToExplored(tiles: Record<string, Tile>, c: Coord): boolean {
  return getNeighbors8(c).some((n) => tiles[coordKey(n)]?.explored === true);
}

/** Reveal an entire block and return its tiles. */
export function revealBlock(
  state: GameState,
  content: ContentBundle,
  bx: number,
  by: number
): Tile[] {
  const bk = blockKey(bx, by);
  if (!state.exploredBlocks.includes(bk)) {
    state.exploredBlocks.push(bk);
  }
  const { blockSize } = content.config.map;
  const origin = blockOrigin(bx, by, blockSize);
  const revealed: Tile[] = [];
  for (let dx = 0; dx < blockSize; dx++) {
    for (let dy = 0; dy < blockSize; dy++) {
      const t = state.tiles[coordKey({ x: origin.x + dx, y: origin.y + dy })];
      if (t) {
        t.explored = true;
        revealed.push(t);
      }
    }
  }
  return revealed;
}

/** Find a valid step toward a target coord (used by monsters & boss). */
export function findNextStepToward(
  state: GameState,
  from: Coord,
  to: Coord,
  isPassable: (tile: Tile | undefined) => boolean,
  allowUnexplored = false
): Coord | null {
  if (sameCoord(from, to)) return null;

  // BFS shortest path so entities navigate cleanly around cliffs/walls/barriers
  const startKey = coordKey(from);
  const goalKey = coordKey(to);
  const queue: Coord[] = [from];
  const cameFrom = new Map<string, Coord | null>();
  cameFrom.set(startKey, null);

  let foundGoal = false;
  let closestCoord = from;
  let closestDist = chebyshevDistance(from, to);

  let head = 0;
  while (head < queue.length && head < 300) {
    const cur = queue[head++];
    if (coordKey(cur) === goalKey) {
      foundGoal = true;
      break;
    }
    const neighbors = getNeighbors8(cur).sort((a, b) => {
      const da = chebyshevDistance(a, to);
      const db = chebyshevDistance(b, to);
      if (da !== db) return da - db;
      if (a.x !== b.x) return a.x - b.x;
      return a.y - b.y;
    });
    for (const n of neighbors) {
      const nk = coordKey(n);
      if (cameFrom.has(nk)) continue;
      const tile = state.tiles[nk];
      if (!tile) continue;
      if (!allowUnexplored && !tile.explored) continue;
      if (nk !== goalKey && !isPassable(tile)) continue;
      cameFrom.set(nk, cur);
      queue.push(n);
      const d = chebyshevDistance(n, to);
      if (d < closestDist) {
        closestDist = d;
        closestCoord = n;
      }
    }
  }

  const endNode = foundGoal ? to : closestCoord;
  if (sameCoord(endNode, from)) return null;

  // Backtrack from endNode to the first step after `from`
  let step: Coord = endNode;
  while (true) {
    const prev = cameFrom.get(coordKey(step));
    if (!prev || sameCoord(prev, from)) break;
    step = prev;
  }
  const stepTile = state.tiles[coordKey(step)];
  if (!stepTile || !isPassable(stepTile)) return null;
  return step;
}

/** Reveal dangerous tiles within Chebyshev range of center. */
export function revealDangerousTilesInRange(state: GameState, center: Coord, range: number): number {
  let count = 0;
  for (const tile of Object.values(state.tiles)) {
    if (tile.explored && tile.isDangerous && !tile.dangerRevealed && chebyshevDistance(center, tile) <= range) {
      tile.dangerRevealed = true;
      count++;
    }
  }
  return count;
}
