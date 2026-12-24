import { describe, expect, it } from 'vitest';
import {
  coordKey,
  generateMap,
  getReachableTileKeysFrom,
  hasStraightLineBiomeBorder,
  isBiomeConnected,
  loadContent,
  manhattanDistance,
  SeededRng
} from './index.js';
import type { BiomeId } from './types.js';

describe('Hollowhearth Milestone M2: 10x10 Seeded Map Generator Tests', () => {
  const content = loadContent();
  const biomeIds: BiomeId[] = ['frozen_span', 'sunken_ruins', 'lava_depths', 'overgrown_terraces'];

  it('produces identical 10x10 maps from the same seed and distinct maps from different seeds', () => {
    const m1 = generateMap(content, new SeededRng('m2-repro-seed'));
    const m2 = generateMap(content, new SeededRng('m2-repro-seed'));
    const m3 = generateMap(content, new SeededRng('m2-other-seed'));

    expect(m1).toEqual(m2);
    expect(Object.keys(m1.tiles).length).toBe(100);
    expect(Object.values(m1.tiles).map((t) => t.biome)).not.toEqual(Object.values(m3.tiles).map((t) => t.biome));
  });

  it('satisfies every M2 invariant across 200 seeded maps (10x10, 4 connected biomes, irregular borders, Camp, Beast lair >= 6 & reachable, ramps, transitions, 4 surfaces/biome)', () => {
    const lairPositions = new Set<string>();

    for (let i = 0; i < 200; i++) {
      const seed = `m2-stress-${i}`;
      const { tiles, campPosition, beastLairPosition } = generateMap(content, new SeededRng(seed));
      const allTiles = Object.values(tiles);

      // 1. Strict 10x10 size (100 tiles)
      expect(allTiles.length).toBe(100);
      expect(Math.max(...allTiles.map((t) => t.x))).toBe(9);
      expect(Math.max(...allTiles.map((t) => t.y))).toBe(9);

      // 2. Fixed Camp on bottom edge (4, 9), revealed; all other 99 tiles start face-down
      expect(campPosition).toEqual({ x: 4, y: 9 });
      const campTile = tiles[coordKey(campPosition)];
      expect(campTile.isCamp).toBe(true);
      expect(campTile.revealed).toBe(true);
      expect(campTile.obstacle).toBeNull();
      expect(allTiles.filter((t) => !t.revealed).length).toBe(99);

      // 3. All 4 biomes exist, are single 4-connected regions, and show all 4 surface types
      for (const bId of biomeIds) {
        const bTiles = allTiles.filter((t) => t.biome === bId);
        expect(bTiles.length).toBeGreaterThanOrEqual(4);
        expect(isBiomeConnected(tiles, bId, 10, 10)).toBe(true);
        const surfacesPresent = new Set(bTiles.map((t) => t.surface));
        const expectedSurfaces = content.biomes.get(bId)!.surfaces;
        // Every biome has at least 4 surface types (may also include structure surface mossy_blocks)
        expect(surfacesPresent.size).toBeGreaterThanOrEqual(Math.min(4, expectedSurfaces.length));
      }

      // 4. No two biomes meet in a straight line
      expect(hasStraightLineBiomeBorder(tiles, 10, 10)).toBe(false);

      // 5. Boundary transitions exist
      const transitionCount = allTiles.filter((t) => t.transition !== null).length;
      expect(transitionCount).toBeGreaterThanOrEqual(6);

      // 6. Height levels (0, 1, 2) and at least 1 ramp per map
      const heightsPresent = new Set(allTiles.map((t) => t.height));
      expect(heightsPresent.has(0)).toBe(true);
      expect(heightsPresent.has(2)).toBe(true);
      const ramps = allTiles.filter((t) => t.crossing === 'ramp');
      expect(ramps.length).toBeGreaterThanOrEqual(1);

      // 7. Beast's lair is >= 6 tiles from Camp, hidden, unobstructed, and legally reachable from Camp
      expect(manhattanDistance(campPosition, beastLairPosition)).toBeGreaterThanOrEqual(6);
      const lairTile = tiles[coordKey(beastLairPosition)];
      expect(lairTile.isBeastLair).toBe(true);
      expect(lairTile.revealed).toBe(false);
      expect(lairTile.obstacle).toBeNull();
      lairPositions.add(lairTile.key);

      const reachableFromCamp = getReachableTileKeysFrom(tiles, campPosition, 10, 10, content);
      expect(reachableFromCamp.has(lairTile.key)).toBe(true);
    }

    // Beast's lair placement is genuinely randomized across seeds
    expect(lairPositions.size).toBeGreaterThan(25);
  });

  it('places biome obstacles, crossings, special features, and walkable multi-tile structures cleanly', () => {
    const { tiles } = generateMap(content, new SeededRng('m2-features-check'));
    const allTiles = Object.values(tiles);

    // Obstacles & bridges exist
    expect(allTiles.some((t) => t.obstacle !== null)).toBe(true);
    expect(allTiles.some((t) => t.crossing === 'bridge')).toBe(true);
    expect(allTiles.some((t) => t.crossing === 'ramp')).toBe(true);

    // Biome features exist (vents, lava, herbs, frost ridges, relic sites)
    expect(allTiles.some((t) => t.feature === 'vent')).toBe(true);
    expect(allTiles.some((t) => t.feature === 'lava')).toBe(true);
    expect(allTiles.some((t) => t.feature === 'herb')).toBe(true);
    expect(allTiles.some((t) => t.feature === 'relic_site')).toBe(true);

    // Walkable structures (ruined_temple or gatehouse) have at least one entrance
    const structTiles = allTiles.filter((t) => t.structureId !== null);
    expect(structTiles.length).toBeGreaterThanOrEqual(2);
    expect(structTiles.some((t) => t.structureRole === 'entrance')).toBe(true);
  });
});
