import { describe, expect, it } from 'vitest';
import {
  coordKey,
  countPlateauEdgeRamps,
  createGame,
  generateMap,
  getCardinalNeighbors,
  getPlateauComponents,
  getReachableTileKeysFrom,
  hasStraightLineBiomeBorder,
  isBiomeConnected,
  isObstacleBlockingMovement,
  loadContent,
  manhattanDistance,
  SeededRng,
  validateGeneratedMap
} from './index.js';
import type { BiomeId } from './types.js';

describe('Hollowhearth 12x12 Seeded Map Generator & Starting Monster Tests', () => {
  const content = loadContent();
  const biomeIds: BiomeId[] = ['frozen_span', 'sunken_ruins', 'lava_depths', 'overgrown_terraces'];

  it('produces identical 12x12 maps from the same seed and distinct maps from different seeds', () => {
    const m1 = generateMap(content, new SeededRng('m2-repro-seed'));
    const m2 = generateMap(content, new SeededRng('m2-repro-seed'));
    const m3 = generateMap(content, new SeededRng('m2-other-seed'));

    expect(m1).toEqual(m2);
    expect(Object.keys(m1.tiles).length).toBe(144);
    expect(Object.values(m1.tiles).map((t) => t.biome)).not.toEqual(Object.values(m3.tiles).map((t) => t.biome));
  });

  it('satisfies every 12x12 invariant across 200 seeded maps (144 tiles, 4 connected biomes, irregular borders, Camp on bottom edge, Beast lair >= 7 & reachable, ramps, transitions, 4 surfaces/biome)', () => {
    const lairPositions = new Set<string>();

    for (let i = 0; i < 200; i++) {
      const seed = `m2-stress-${i}`;
      const { tiles, campPosition, beastLairPosition } = generateMap(content, new SeededRng(seed));
      const allTiles = Object.values(tiles);

      // 1. Strict 12x12 size (144 tiles)
      expect(allTiles.length).toBe(144);
      expect(Math.max(...allTiles.map((t) => t.x))).toBe(11);
      expect(Math.max(...allTiles.map((t) => t.y))).toBe(11);

      // 2. Fixed Camp on bottom edge (5, 11) + Market, Healing Spring, Pet Den, Watchtower revealed at start (5 total); 139 tiles start face-down
      expect(campPosition).toEqual({ x: 5, y: 11 });
      const campTile = tiles[coordKey(campPosition)];
      expect(campTile.isCamp).toBe(true);
      expect(campTile.revealed).toBe(true);
      expect(campTile.obstacle).toBeNull();
      expect(allTiles.filter((t) => !t.revealed).length).toBe(139);

      // 3. All 4 biomes exist, are single 4-connected regions, and show all 4 surface types
      for (const bId of biomeIds) {
        const bTiles = allTiles.filter((t) => t.biome === bId);
        expect(bTiles.length).toBeGreaterThanOrEqual(4);
        expect(isBiomeConnected(tiles, bId, 12, 12)).toBe(true);
        const surfacesPresent = new Set(bTiles.map((t) => t.surface));
        const expectedSurfaces = content.biomes.get(bId)!.surfaces;
        expect(surfacesPresent.size).toBeGreaterThanOrEqual(Math.min(4, expectedSurfaces.length));
      }

      // 4. No two biomes meet in a straight line
      expect(hasStraightLineBiomeBorder(tiles, 12, 12)).toBe(false);

      // 5. Boundary transitions exist
      const transitionCount = allTiles.filter((t) => t.transition !== null).length;
      expect(transitionCount).toBeGreaterThanOrEqual(8);

      // 6. Height levels (0, 1, 2) and at least 1 ramp per map
      const heightsPresent = new Set(allTiles.map((t) => t.height));
      expect(heightsPresent.has(0)).toBe(true);
      expect(heightsPresent.has(2)).toBe(true);
      const ramps = allTiles.filter((t) => t.crossing === 'ramp');
      expect(ramps.length).toBeGreaterThanOrEqual(1);

      // 7. Beast's lair is >= 7 tiles from Camp, hidden, unobstructed, and legally reachable from Camp
      expect(manhattanDistance(campPosition, beastLairPosition)).toBeGreaterThanOrEqual(7);
      const lairTile = tiles[coordKey(beastLairPosition)];
      expect(lairTile.isBeastLair).toBe(true);
      expect(lairTile.revealed).toBe(false);
      expect(lairTile.obstacle).toBeNull();
      lairPositions.add(lairTile.key);

      const reachableFromCamp = getReachableTileKeysFrom(tiles, campPosition, 12, 12, content);
      expect(reachableFromCamp.has(lairTile.key)).toBe(true);

      // 8. Stage 1 template checks: validateGeneratedMap passes, <= 2 raised plateaus, every plateau has >= 2 ramps, every >=2 drop is a marked cliff
      const validation = validateGeneratedMap(tiles, campPosition, beastLairPosition, 12, 12, content);
      expect(validation.ok).toBe(true);

      const raisedPlateaus = getPlateauComponents(tiles, 1, 12, 12).filter((comp) =>
        comp.some((t) => !isObstacleBlockingMovement(t, content))
      );
      expect(raisedPlateaus.length).toBeLessThanOrEqual(content.config.maxPlateaus);

      for (const minH of [1, 2] as const) {
        const plateaus = getPlateauComponents(tiles, minH, 12, 12);
        for (const comp of plateaus) {
          if (comp.every((t) => isObstacleBlockingMovement(t, content))) continue;
          expect(countPlateauEdgeRamps(comp, tiles, 12, 12)).toBeGreaterThanOrEqual(2);
        }
      }

      for (const t of allTiles) {
        for (const n of getCardinalNeighbors(t, 12, 12)) {
          const nt = tiles[coordKey(n)];
          if (t.height - nt.height >= 2) {
            expect(t.cliffSides.length).toBeGreaterThan(0);
          }
        }
      }

      // 9. Starting monsters check on first 50 seeds: exactly 2 VISIBLE revealed within 4 tiles of camp in 2 different biomes
      if (i < 50) {
        const g = createGame({ seed, explorerIds: ['aldric', 'kestrel'], content });
        const visibleMonsters = g.monsters.filter((m) => !m.hidden);
        expect(visibleMonsters.length).toBe(2);
        const biomesUsed = new Set<string>();
        for (const m of visibleMonsters) {
          const dist = manhattanDistance(m.position, g.campPosition);
          expect(dist).toBeGreaterThanOrEqual(1);
          expect(dist).toBeLessThanOrEqual(4);
          const mt = g.tiles[coordKey(m.position)];
          expect(mt.revealed).toBe(true);
          expect(mt.discoveryOutcome).toBeNull();
          biomesUsed.add(mt.biome);
        }
        expect(biomesUsed.size).toBe(2);
      }
    }

    expect(lairPositions.size).toBeGreaterThan(30);
  });

  it('places biome obstacles, crossings, special features, and walkable multi-tile structures cleanly', () => {
    const { tiles } = generateMap(content, new SeededRng('m2-features-check'));
    const allTiles = Object.values(tiles);

    expect(allTiles.some((t) => t.obstacle !== null)).toBe(true);
    expect(allTiles.some((t) => t.crossing === 'bridge')).toBe(true);
    expect(allTiles.some((t) => t.crossing === 'ramp')).toBe(true);

    expect(allTiles.some((t) => t.feature === 'vent')).toBe(true);
    expect(allTiles.some((t) => t.feature === 'lava')).toBe(true);
    expect(allTiles.some((t) => t.feature === 'herb')).toBe(true);
    expect(allTiles.some((t) => t.feature === 'relic_site')).toBe(true);

    const structTiles = allTiles.filter((t) => t.structureId !== null);
    expect(structTiles.length).toBeGreaterThanOrEqual(2);
    expect(structTiles.some((t) => t.structureRole === 'entrance')).toBe(true);
  });
});
