// M2: Map System — isometric coordinates, organic Voronoi biome regions, fog of war, cliffs/walls, LOS, dangerous tiles, locations.

import type {
  BiomeId,
  BiomeTransitionKind,
  ContentBundle,
  Coord,
  GameState,
  GroundSurface,
  StructureType,
  Tile
} from './types.js';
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

export function manhattanDistance(a: Coord, b: Coord): number {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}

/** Strict 4-directional cardinal adjacency along grid edges (NO diagonal movement). */
export function isCardinalAdjacent(a: Coord, b: Coord): boolean {
  return manhattanDistance(a, b) === 1;
}

export function getNeighbors4(c: Coord): Coord[] {
  return [
    { x: c.x + 1, y: c.y },
    { x: c.x - 1, y: c.y },
    { x: c.x, y: c.y + 1 },
    { x: c.x, y: c.y - 1 }
  ];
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
  return (h - Math.floor(h)) * 1.45 - 0.725;
}

/** Smooth multi-tile patch noise so terrain surfaces cover natural multi-tile patches rather than single tiles. */
function patchNoise(x: number, y: number, salt: number): number {
  const v =
    Math.sin(x * 0.62 + y * 0.44 + salt * 1.7) * 0.55 +
    Math.cos(x * 0.41 - y * 0.68 + salt * 3.1) * 0.45;
  return (v + 1) * 0.5; // 0..1
}

/** At least 4 distinct ground surfaces per biome, grouped in natural multi-tile patches. */
export function pickBiomeSurface(biome: BiomeId, x: number, y: number, seedSalt = 0): GroundSurface {
  const n = patchNoise(x, y, seedSalt + biome.length * 0.9);
  switch (biome) {
    case 'campsite':
      if (x === 0 && y === 0) return 'stone_paving';
      if (n < 0.28) return 'stone_paving';
      if (n < 0.56) return 'dirt';
      if (n < 0.8) return 'cobble';
      return 'grass';
    case 'sunken_ruins':
      if (n < 0.28) return 'stone_paving';
      if (n < 0.54) return 'moss';
      if (n < 0.78) return 'water';
      return 'rubble';
    case 'frozen_span':
      if (n < 0.32) return 'snow';
      if (n < 0.6) return 'ice';
      if (n < 0.82) return 'cobble';
      return 'rubble';
    case 'lava_depths':
      if (n < 0.32) return 'basalt';
      if (n < 0.58) return 'lava';
      if (n < 0.8) return 'rubble';
      return 'dirt';
    default:
      return 'stone_paving';
  }
}

function chooseTransitionBetween(a: BiomeId, b: BiomeId): BiomeTransitionKind {
  const pair = new Set([a, b]);
  if (pair.has('sunken_ruins')) return 'shoreline';
  if (pair.has('frozen_span')) return 'frost_creep';
  if (pair.has('lava_depths')) return 'ash_border';
  if (pair.has('campsite')) return 'road';
  return 'bridge';
}

function stampStructure(
  tiles: Record<string, Tile>,
  structureId: string,
  structureType: StructureType,
  structureName: string,
  cells: Array<{ x: number; y: number; role: 'entrance' | 'interior' }>,
  explored = false
): boolean {
  const resolved: Tile[] = [];
  for (const c of cells) {
    const t = tiles[coordKey(c)];
    if (!t || t.structureId || t.isBossTerritory) return false;
    resolved.push(t);
  }
  for (let i = 0; i < cells.length; i++) {
    const t = resolved[i];
    t.structureId = structureId;
    t.structureType = structureType;
    t.structureRole = cells[i].role;
    t.structureName = structureName;
    t.surface = 'interior_flagstone';
    t.isCliff = false;
    t.isWall = false;
    t.isDangerous = false;
    if (explored) t.explored = true;
  }
  return true;
}

/**
 * Priority 0 World Map with Purposeful Opening Moves:
 * - 3 launch biomes (Frozen Span, Sunken Ruins, Lava Depths) forming organic connected regions
 * - Central Campsite enclosed by cliff walls EXCEPT exactly 3 marked cardinal worn-stone exit roads:
 *     1. West Exit  (-2, 0) -> Frozen Span  -> Healing Shrine (2 tiles, Low threat)
 *     2. East Exit  ( 2, 0) -> Sunken Ruins -> Market         (3 tiles, Moderate threat)
 *     3. South Exit ( 0, 2) -> Lava Depths  -> Scriptorium    (4 tiles, High threat — unlocks Wizard)
 * - Natural transition features wherever two biomes meet, 4+ multi-tile surfaces per biome,
 *   walkable multi-tile structures, and Boss Territory outline visible from Turn 1.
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
  const radius = 5;
  const tiles: Record<string, Tile> = {};
  const seedSalt = rng.next() * 10;

  // 3 organic biome region anchors aligned cleanly with the 3 cardinal Campsite exits
  const regionAnchors: Array<{ id: string; x: number; y: number; biome: BiomeId }> = [
    { id: 'reg_frozen_span', x: -3.6, y: -1.1, biome: 'frozen_span' },
    { id: 'reg_sunken_ruins', x: 3.6, y: -0.6, biome: 'sunken_ruins' },
    { id: 'reg_lava_depths', x: 0.2, y: 3.8, biome: 'lava_depths' }
  ];

  // Place Boss Territory in the outer perimeter (distance >= 4 from Campsite, clear of the 3 immediate opening roads)
  const bossCandidates: Coord[] = [
    { x: -4, y: -4 },
    { x: 4, y: -4 },
    { x: 4, y: 4 },
    { x: -4, y: 4 }
  ];
  const bossCenter: Coord = rng.pick(bossCandidates);

  for (let x = -radius; x <= radius; x++) {
    for (let y = -radius; y <= radius; y++) {
      const isCampsite = Math.abs(x) <= 1 && Math.abs(y) <= 1;
      const distToBoss = Math.hypot(x - bossCenter.x, y - bossCenter.y);
      const isBossTerritory = !isCampsite && distToBoss <= 1.35;

      let biome: BiomeId = 'campsite';
      let regionId = 'reg_campsite';
      if (!isCampsite) {
        let best = regionAnchors[0];
        let bestScore = Infinity;
        for (const anchor of regionAnchors) {
          const warp = Math.sin(x * 0.72 + seedSalt) * 0.65 + Math.cos(y * 0.72 - seedSalt) * 0.65;
          const d = Math.hypot(x - anchor.x, y - anchor.y) + warp + tileJitter(x + anchor.x, y + anchor.y) * 0.35;
          if (d < bestScore) {
            bestScore = d;
            best = anchor;
          }
        }
        biome = best.biome;
        regionId = best.id;
      }

      const key = coordKey({ x, y });
      const isCenter = x === 0 && y === 0;
      const isBossCenter = x === bossCenter.x && y === bossCenter.y;
      const canHaveObstacle = !isCampsite && !isBossCenter;

      const isCliff = canHaveObstacle && rng.chance(cliffChance * 0.7);
      const isWall = !isCliff && canHaveObstacle && biome === 'sunken_ruins' && rng.chance(0.05);
      const isDangerous = !isCampsite && !isCliff && !isWall && !isBossCenter && rng.chance(dangerousTileBaseChance);
      const hasCrystal = !isCampsite && !isCliff && !isWall && !isDangerous && rng.chance(crystalChance);
      const surface = pickBiomeSurface(biome, x, y, seedSalt);

      tiles[key] = {
        key,
        x,
        y,
        blockX: x,
        blockY: y,
        biome,
        regionId,
        surface,
        transition: null,
        exitInfo: null,
        structureId: null,
        structureType: null,
        structureRole: null,
        structureName: null,
        explored: isCampsite,
        isCliff,
        isWall,
        isDangerous,
        dangerRevealed: false,
        hasCrystal,
        crystalHarvested: false,
        hasRubble: surface === 'rubble',
        hasLavaPatch: surface === 'lava',
        isBossTerritory,
        locationId: isCenter ? 'campsite' : null,
        building: null,
        barrier: null,
        droppedItems: [],
        locationVisitedThisRoundBy: []
      };
    }
  }

  // Enclose Campsite perimeter ring (Chebyshev dist 2 from origin) with cliffs EXCEPT the 3 marked cardinal exits!
  const exitCoords = new Set(['-2,0', '2,0', '0,2']);
  for (let x = -2; x <= 2; x++) {
    for (let y = -2; y <= 2; y++) {
      if (Math.max(Math.abs(x), Math.abs(y)) !== 2) continue;
      const k = coordKey({ x, y });
      const t = tiles[k];
      if (!t) continue;
      if (!exitCoords.has(k)) {
        t.isCliff = true;
        t.isWall = false;
        t.isDangerous = false;
        t.hasCrystal = false;
      }
    }
  }

  // Carve the 3 purposeful cardinal opening roads + their visible launch destinations:
  // Path 1 (West): Close & Low-Risk -> Frozen Span -> Healing Shrine (distance 2 from exit)
  const carveRoad = (coords: Coord[], biome: BiomeId, regionId: string) => {
    for (const c of coords) {
      const t = tiles[coordKey(c)];
      if (!t) continue;
      t.biome = biome;
      t.regionId = regionId;
      t.isCliff = false;
      t.isWall = false;
      t.isDangerous = false;
      t.transition = 'road';
      t.surface = 'stone_paving';
    }
  };

  carveRoad([{ x: -2, y: 0 }, { x: -3, y: 0 }, { x: -4, y: 0 }], 'frozen_span', 'reg_frozen_span');
  tiles['-2,0'].explored = true;
  tiles['-2,0'].exitInfo = { biome: 'frozen_span', locationId: 'healing_shrine', distance: 2, threat: 'Low', revealed: false };
  tiles['-4,0'].locationId = 'healing_shrine';
  tiles['-4,0'].hasCrystal = false;

  // Path 2 (East): Medium Distance & Moderate Risk -> Sunken Ruins -> Market (distance 3 from exit)
  carveRoad([{ x: 2, y: 0 }, { x: 3, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 1 }], 'sunken_ruins', 'reg_sunken_ruins');
  tiles['2,0'].explored = true;
  tiles['2,0'].exitInfo = { biome: 'sunken_ruins', locationId: 'market', distance: 3, threat: 'Moderate', revealed: false };
  tiles['4,1'].locationId = 'market';
  tiles['4,1'].hasCrystal = false;

  // Path 3 (South): Far & High-Risk -> Lava Depths -> Scriptorium (distance 4 from exit, unlocks Wizard!)
  carveRoad([{ x: 0, y: 2 }, { x: 0, y: 3 }, { x: 0, y: 4 }, { x: 0, y: 5 }, { x: -1, y: 5 }], 'lava_depths', 'reg_lava_depths');
  tiles['0,2'].explored = true;
  tiles['0,2'].exitInfo = { biome: 'lava_depths', locationId: 'scriptorium', distance: 4, threat: 'High', revealed: false };
  tiles['-1,5'].locationId = 'scriptorium';
  tiles['-1,5'].hasCrystal = false;

  // Natural Biome Transitions wherever two different biomes meet along cardinal edges
  for (const tile of Object.values(tiles)) {
    if (tile.biome === 'campsite' || tile.transition === 'road') continue;
    for (const n of getNeighbors4(tile)) {
      const nt = tiles[coordKey(n)];
      if (nt && nt.biome !== tile.biome) {
        tile.transition = chooseTransitionBetween(tile.biome, nt.biome);
        if (tile.transition === 'road' || tile.transition === 'bridge') {
          tile.isCliff = false;
          tile.isWall = false;
        }
        break;
      }
    }
  }

  // Walkable Multi-Tile Structures:
  // 1. Hearth Gatehouse (2x1 pass-through gatehouse on East Exit road — arches on both sides)
  stampStructure(
    tiles,
    'struct_hearth_gatehouse',
    'gatehouse',
    'Hearth Gatehouse',
    [
      { x: 2, y: 0, role: 'entrance' },
      { x: 3, y: 0, role: 'entrance' }
    ],
    true
  );

  // 2. Ruined Temple (2x2 walkable ruin around the Scriptorium in Lava Depths)
  stampStructure(
    tiles,
    'struct_sunken_temple',
    'ruined_temple',
    'Ashen Scriptorium',
    [
      { x: 0, y: 4, role: 'entrance' },
      { x: -1, y: 4, role: 'interior' },
      { x: 0, y: 5, role: 'interior' },
      { x: -1, y: 5, role: 'interior' }
    ],
    false
  );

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
    regionId: `reg_${biome}`,
    surface: pickBiomeSurface(biome, bx, by, 1),
    transition: null,
    structureId: null,
    structureType: null,
    structureRole: null,
    structureName: null,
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
  return getNeighbors4(c).some((n) => tiles[coordKey(n)]?.explored === true);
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
    const neighbors = getNeighbors4(cur).sort((a, b) => {
      const da = manhattanDistance(a, to);
      const db = manhattanDistance(b, to);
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
