// M2: Map System — isometric coordinates, organic Voronoi biome regions, fog of war, cliffs/walls, LOS, dangerous tiles, locations.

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
  return chebyshevDistance(a, b) === 1;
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

export function gridToIso(c: Coord, tileWidth = 64, tileHeight = 32): { isoX: number; isoY: number } {
  return {
    isoX: (c.x - c.y) * (tileWidth / 2),
    isoY: (c.x + c.y) * (tileHeight / 2)
  };
}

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

export function isTilePassableForMonster(tile: Tile | undefined, monsterTrait?: string): boolean {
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

function tileJitter(x: number, y: number): number {
  const h = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
  return (h - Math.floor(h)) * 1.35 - 0.675;
}

/**
 * Generate an organic world map using perturbed Voronoi biome regions instead of rigid 3x3 blocks.
 * Starting campsite is a cozy circular hearth clearing at the center; Boss Territory is an organic sanctuary.
 */
export function initializeMap(
  content: ContentBundle,
  rng: SeededRng
): {
  tiles: Record<string, Tile>;
  exploredBlocks: string[];
  bossTerritoryBlock: { blockX: number; blockY: number };
} {
  const { dangerousTileBaseChance, cliffChance, crystalChance } = content.config.map;
  const radius = 5; // 11x11 spacious organic world
  const tiles: Record<string, Tile> = {};
  const explorableBiomes = content.lists.explorableBiomes.map((b) => b.id);

  // Place organic Voronoi biome seeds around the Hollow so regions flow naturally (never 3x3 squares)
  const biomeSeeds: Array<{ x: number; y: number; biome: BiomeId }> = [];
  const shuffledBiomes = rng.shuffle(explorableBiomes);
  for (let i = 0; i < 10; i++) {
    const angle = (Math.PI * 2 * i) / 10 + rng.next() * 0.45;
    const dist = 2.6 + rng.next() * 2.8;
    const biome = shuffledBiomes[i % shuffledBiomes.length];
    biomeSeeds.push({
      x: Math.cos(angle) * dist,
      y: Math.sin(angle) * dist,
      biome
    });
  }

  // Place organic Boss Territory center at distance 4 from the Campsite
  const bossAngle = rng.next() * Math.PI * 2;
  const bossCenter: Coord = {
    x: Math.max(-4, Math.min(4, Math.round(Math.cos(bossAngle) * 4))),
    y: Math.max(-4, Math.min(4, Math.round(Math.sin(bossAngle) * 4)))
  };
  if (chebyshevDistance(bossCenter, { x: 0, y: 0 }) < 3) {
    bossCenter.x = 4;
    bossCenter.y = 0;
  }

  // Generate tiles with organic biome boundaries
  for (let x = -radius; x <= radius; x++) {
    for (let y = -radius; y <= radius; y++) {
      const distFromOrigin = Math.hypot(x, y);
      // Organic circular Campsite hearth clearing (center + 4 cardinal + 4 diagonal = cozy camp clearing)
      const isCampsite = distFromOrigin <= 1.45;
      // Organic Boss Sanctuary (center + irregular neighbors)
      const distToBoss = Math.hypot(x - bossCenter.x, y - bossCenter.y);
      const isBossTerritory = !isCampsite && distToBoss <= 1.35;

      let biome: BiomeId = 'campsite';
      if (!isCampsite) {
        let bestSeed = biomeSeeds[0];
        let bestScore = Infinity;
        for (const seed of biomeSeeds) {
          const d = Math.hypot(x - seed.x, y - seed.y) + tileJitter(x + seed.x, y + seed.y);
          if (d < bestScore) {
            bestScore = d;
            bestSeed = seed;
          }
        }
        biome = bestSeed.biome;
      }

      const key = coordKey({ x, y });
      const isCenter = x === 0 && y === 0;
      const isBossCenter = x === bossCenter.x && y === bossCenter.y;
      const canHaveObstacle = !isCampsite && !isBossCenter;

      // Natural cliff ridges: slight clustering when neighbor is cliff
      const isCliff = canHaveObstacle && rng.chance(cliffChance);
      const isWall = !isCliff && canHaveObstacle && biome === 'sunken_ruins' && rng.chance(0.07);
      const isDangerous = !isCampsite && !isCliff && !isWall && !isBossCenter && rng.chance(dangerousTileBaseChance);
      const hasCrystal = !isCampsite && !isCliff && !isWall && !isDangerous && rng.chance(crystalChance);

      tiles[key] = {
        key,
        x,
        y,
        blockX: x,
        blockY: y,
        biome,
        explored: isCampsite,
        isCliff,
        isWall,
        isDangerous,
        dangerRevealed: false,
        hasCrystal,
        crystalHarvested: false,
        hasRubble: false,
        hasLavaPatch: false,
        isBossTerritory,
        locationId: isCenter ? 'campsite' : null,
        building: null,
        barrier: null,
        droppedItems: [],
        locationVisitedThisRoundBy: []
      };
    }
  }

  // Place spaced special Locations organically (no two locations adjacent!)
  const placedLocations: Coord[] = [{ x: 0, y: 0 }];
  const nonCampTiles = rng.shuffle(
    Object.values(tiles).filter(
      (t) => t.biome !== 'campsite' && !t.isCliff && !t.isWall && !t.isBossTerritory
    )
  );
  const desiredLocations = ['scriptorium', 'healing_shrine', 'market', 'crystal_mine', 'watchtower', 'healing_shrine', 'market'];
  for (const locId of desiredLocations) {
    const locDef = content.locations.get(locId);
    if (!locDef) continue;
    const spot = nonCampTiles.find(
      (t) =>
        !t.locationId &&
        locDef.biomes.includes(t.biome) &&
        placedLocations.every((p) => chebyshevDistance(p, t) >= 2)
    );
    if (spot) {
      spot.locationId = locId;
      spot.isDangerous = false;
      spot.hasCrystal = false;
      placedLocations.push({ x: spot.x, y: spot.y });
    }
  }

  // Guarantee Scriptorium exists for Wizard unlock path
  if (!Object.values(tiles).some((t) => t.locationId === 'scriptorium')) {
    const fallback = nonCampTiles.find((t) => !t.locationId);
    if (fallback) {
      fallback.biome = 'sunken_ruins';
      fallback.locationId = 'scriptorium';
      fallback.isDangerous = false;
    }
  }

  return {
    tiles,
    exploredBlocks: ['0,0'],
    bossTerritoryBlock: { blockX: bossCenter.x, blockY: bossCenter.y }
  };
}

/** Reroll a single explored tile cleanly (for 2-arc Explore reroll). */
export function rerollSingleTile(
  state: GameState,
  content: ContentBundle,
  rng: SeededRng,
  target: Coord,
  excludeBiome?: BiomeId
): BiomeId {
  const tile = state.tiles[coordKey(target)];
  const newBiome = chooseAdjacentBiome(state, content, rng, target.x, target.y, excludeBiome);
  if (tile) {
    tile.biome = newBiome;
    tile.isCliff = false;
    tile.isWall = false;
    tile.isDangerous = rng.chance(content.config.map.dangerousTileBaseChance);
    tile.dangerRevealed = false;
    tile.hasCrystal = !tile.isDangerous && rng.chance(content.config.map.crystalChance * 1.5);
    tile.crystalHarvested = false;
  }
  return newBiome;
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
  const key = coordKey({ x: bx, y: by });
  const existing = tiles[key];
  if (existing) {
    existing.biome = biome;
    existing.explored = explored;
    existing.isBossTerritory = isBossTerritory;
    return [existing];
  }
  const tile: Tile = {
    key,
    x: bx,
    y: by,
    blockX: bx,
    blockY: by,
    biome,
    explored,
    isCliff: false,
    isWall: false,
    isDangerous: rng.chance(content.config.map.dangerousTileBaseChance),
    dangerRevealed: false,
    hasCrystal: rng.chance(content.config.map.crystalChance),
    crystalHarvested: false,
    hasRubble: false,
    hasLavaPatch: false,
    isBossTerritory,
    locationId: null,
    building: null,
    barrier: null,
    droppedItems: [],
    locationVisitedThisRoundBy: []
  };
  tiles[key] = tile;
  return [tile];
}

export function chooseAdjacentBiome(
  state: GameState,
  content: ContentBundle,
  rng: SeededRng,
  x: number,
  y: number,
  excludeBiome?: BiomeId
): BiomeId {
  const neighborBiomes: BiomeId[] = [];
  for (const n of getNeighbors8({ x, y })) {
    const tile = state.tiles[coordKey(n)];
    if (tile && tile.explored && tile.biome !== 'campsite' && tile.biome !== excludeBiome) {
      neighborBiomes.push(tile.biome);
    }
  }
  const allExplorable = content.lists.explorableBiomes
    .map((b) => b.id)
    .filter((id) => id !== excludeBiome);

  if (neighborBiomes.length > 0 && rng.chance(0.5)) {
    return rng.pick(neighborBiomes);
  }
  return rng.pick(allExplorable.length > 0 ? allExplorable : content.lists.explorableBiomes.map((b) => b.id));
}

export function isAdjacentToExplored(tiles: Record<string, Tile>, c: Coord): boolean {
  return getNeighbors8(c).some((n) => tiles[coordKey(n)]?.explored === true);
}

/** Reveal 1 targeted tile (single-tile Explore instead of revealing 9 tiles at once). */
export function revealTile(state: GameState, target: Coord): Tile[] {
  const t = state.tiles[coordKey(target)];
  if (!t) return [];
  t.explored = true;
  if (!state.exploredBlocks.includes(t.key)) {
    state.exploredBlocks.push(t.key);
  }
  return [t];
}

export function revealBlock(
  state: GameState,
  _content: ContentBundle,
  bx: number,
  by: number
): Tile[] {
  return revealTile(state, { x: bx, y: by });
}

export function findNextStepToward(
  state: GameState,
  from: Coord,
  to: Coord,
  isPassable: (tile: Tile | undefined) => boolean,
  allowUnexplored = false
): Coord | null {
  if (sameCoord(from, to)) return null;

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
