import { describe, expect, it } from 'vitest';
import {
  activateWatchtower,
  adoptPetAtDen,
  basicStrike,
  buyMarketItem,
  canStepBetweenTiles,
  chooseRelicCard,
  computeRunScore,
  computeWinUnlock,
  coordKey,
  createGame,
  endTurn,
  equipEarnedCard,
  getActiveExplorer,
  getEffectiveDiscoveryTable,
  getExplorerEffectiveSpeed,
  getLairCompassDirection,
  getMonsterIntents,
  getMonsterThreatTiles,
  inspectLineOfSight,
  loadContent,
  manhattanDistance,
  moveExplorer,
  playCard,
  resolveDiscovery,
  restExplorer,
  runBeastTurn,
  runMonstersTurn,
  startTurn,
  unequipGearSlot,
  upgradeCardAtMarket,
  useHealingSpring,
  useShrine,
  validateAndBuildContent
} from './index.js';
import type { DiscoveryId } from './types.js';

describe('Hollowhearth Milestone M1: Rules Engine & Content Validation', () => {
  const content = loadContent();

  it('Content schema validation succeeds on /content and fails on broken content', () => {
    expect(content.lists.biomes.length).toBe(4);
    expect(content.lists.explorers.length).toBe(6);
    expect(content.lists.monsters.length).toBe(8);
    expect(content.lists.reusableCards.length).toBe(13);
    expect(content.lists.earnedCards.length).toBe(14);
    expect(content.lists.objectives.length).toBe(5);
    expect(content.lists.unlocks.length).toBe(1);
    expect(content.lists.marketItems.length).toBe(4);
    expect(content.lists.shrineChoices.length).toBe(3);
    expect(content.beast.maxHealth).toBe(40);

    // Fails when discovery weights do not sum to 100
    expect(() =>
      validateAndBuildContent({
        config: content.config,
        biomes: [...content.lists.biomes],
        tiles: {
          obstacles: [...content.lists.obstacles],
          features: [...content.lists.features],
          crossings: [...content.lists.crossings]
        },
        explorers: [...content.lists.explorers],
        monsters: [...content.lists.monsters],
        cards: [...content.lists.cards],
        discovery: [{ id: 'monster', name: 'Monster', weight: 50 }],
        beast: content.beast,
        mapTemplates: {},
        objectives: [...content.lists.objectives],
        unlocks: [...content.lists.unlocks]
      })
    ).toThrow(/sum to 100/i);

    // Fails when an explorer references an unknown reusable card
    expect(() =>
      validateAndBuildContent({
        config: content.config,
        biomes: [...content.lists.biomes],
        tiles: {
          obstacles: [...content.lists.obstacles],
          features: [...content.lists.features],
          crossings: [...content.lists.crossings]
        },
        explorers: [
          { ...content.lists.explorers[0], reusableCardIds: ['does_not_exist', 'holy_ward'] },
          ...content.lists.explorers.slice(1)
        ],
        monsters: [...content.lists.monsters],
        cards: [...content.lists.cards],
        discovery: [...content.discoveryTable],
        beast: content.beast,
        mapTemplates: {},
        objectives: [...content.lists.objectives],
        unlocks: [...content.lists.unlocks]
      })
    ).toThrow(/reusableCardId/i);
  });

  it('All 6 explorers have exact starting stats from /content and Health never exceeds Max Health', () => {
    const expected: Record<string, { hp: number; spd: number; arcs: number }> = {
      aldric: { hp: 12, spd: 2, arcs: 3 },
      kestrel: { hp: 10, spd: 3, arcs: 2 },
      seraphine: { hp: 11, spd: 2, arcs: 3 },
      noemie: { hp: 13, spd: 2, arcs: 4 },
      dorvan: { hp: 14, spd: 2, arcs: 2 },
      emmett: { hp: 10, spd: 3, arcs: 3 }
    };

    // Check first 4 explorers (note: active explorer 0 gains +1 Arc on Turn 1 startTurn)
    const g1 = createGame({ seed: 'stats-1', explorerIds: ['aldric', 'kestrel', 'seraphine', 'noemie'], content });
    expect(g1.explorers[0].maxHealth).toBe(expected.aldric.hp);
    expect(g1.explorers[0].health).toBe(expected.aldric.hp);
    expect(g1.explorers[0].baseSpeed).toBe(expected.aldric.spd);
    expect(g1.explorers[0].arcs).toBe(expected.aldric.arcs + 1); // +1 Turn 1 start-of-turn Arc

    for (const exp of g1.explorers.slice(1)) {
      expect(exp.health).toBe(expected[exp.id].hp);
      expect(exp.maxHealth).toBe(expected[exp.id].hp);
      expect(exp.baseSpeed).toBe(expected[exp.id].spd);
      expect(exp.arcs).toBe(expected[exp.id].arcs);
    }

    // Check Dorvan and Emmett
    const g2 = createGame({ seed: 'stats-2', explorerIds: ['dorvan', 'emmett'], content });
    expect(g2.explorers[0].health).toBe(expected.dorvan.hp);
    expect(g2.explorers[0].baseSpeed).toBe(expected.dorvan.spd);
    expect(g2.explorers[0].arcs).toBe(expected.dorvan.arcs + 1);
    expect(g2.explorers[1].health).toBe(expected.emmett.hp);
    expect(g2.explorers[1].baseSpeed).toBe(expected.emmett.spd);
    expect(g2.explorers[1].arcs).toBe(expected.emmett.arcs);

    // Health cannot exceed Max Health even when healed at full HP
    g1.explorers[0].arcs = 5;
    g1.explorers[0].hand = [{ instanceId: 'c_heal', cardId: 'heal' }];
    const healRes = playCard(g1, 'aldric', 'c_heal', { explorerId: 'aldric' }, content);
    expect(healRes.ok).toBe(true);
    expect(healRes.state.explorers[0].health).toBe(expected.aldric.hp);
  });

  it('Height rules: uphill +1 extra Speed, downhill free, 2-level cliff blocked, ramp allowed, high-ground reveals neighbors', () => {
    let state = createGame({ seed: 'height-rules', explorerIds: ['kestrel', 'aldric'], content });
    state.monsters = [];
    const { x: cx, y: cy } = state.campPosition;
    const setTile = (x: number, y: number, patch: Partial<(typeof state.tiles)[string]>) => {
      const t = state.tiles[coordKey({ x, y })];
      Object.assign(t, { revealed: true, entered: true, obstacle: null, feature: null, crossing: null, isBeastLair: false }, patch);
    };

    setTile(cx, cy, { height: 0 });
    setTile(cx, cy - 1, { height: 1 }); // uphill (+1 extra => cost 2)
    setTile(cx, cy - 2, { height: 0 }); // downhill (0 extra => cost 1)
    setTile(cx, cy - 3, { height: 2 }); // 2-level cliff -> BLOCKED!
    setTile(cx + 1, cy - 2, { height: 2, crossing: 'ramp' }); // ramp bridges 0 -> 2!
    state.tiles[coordKey({ x: cx + 2, y: cy - 2 })].revealed = false;
    state.tiles[coordKey({ x: cx + 1, y: cy - 3 })].revealed = false;

    expect(getActiveExplorer(state).speedRemaining).toBe(3);

    // Diagonal rejected
    expect(moveExplorer(state, 'kestrel', { x: cx + 1, y: cy - 1 }, content).ok).toBe(false);

    // Uphill costs 2 Speed -> 1 remaining
    const up = moveExplorer(state, 'kestrel', { x: cx, y: cy - 1 }, content);
    expect(up.ok).toBe(true);
    state = up.state;
    expect(getActiveExplorer(state).speedRemaining).toBe(1);

    // Downhill costs 1 Speed -> 0 remaining
    const down = moveExplorer(state, 'kestrel', { x: cx, y: cy - 2 }, content);
    expect(down.ok).toBe(true);
    state = down.state;
    expect(getActiveExplorer(state).speedRemaining).toBe(0);

    // Restore Speed to test cliff vs ramp
    state.explorers[0].speedRemaining = 3;
    expect(moveExplorer(state, 'kestrel', { x: cx, y: cy - 3 }, content).ok).toBe(false);

    const rampMove = moveExplorer(state, 'kestrel', { x: cx + 1, y: cy - 2 }, content);
    expect(rampMove.ok).toBe(true);
    state = rampMove.state;
    expect(state.tiles[coordKey({ x: cx + 2, y: cy - 2 })].revealed).toBe(true);
    expect(state.tiles[coordKey({ x: cx + 1, y: cy - 3 })].revealed).toBe(true);
  });

  it('Bow Shot range (no high-ground bonus), blocked LOS by tall trees/walls, and NOT blocked by Monuments', () => {
    let state = createGame({ seed: 'bow-los', explorerIds: ['aldric', 'kestrel'], content });
    for (let y = 2; y <= 9; y++) {
      const t = state.tiles[coordKey({ x: 4, y })];
      t.revealed = true;
      t.entered = true;
      t.height = 0;
      t.obstacle = null;
      t.monument = null;
    }

    state.explorers[0].arcs = 10;
    state.explorers[0].position = { x: 4, y: 9 };
    state.explorers[0].hand = [
      { instanceId: 'b1', cardId: 'bow_shot' },
      { instanceId: 'b2', cardId: 'bow_shot' },
      { instanceId: 'b3', cardId: 'bow_shot' }
    ];
    state.monsters = [
      { id: 'm1', defId: 'frost_wolf', name: 'Frost Wolf', biomeId: 'frozen_span', position: { x: 4, y: 5 }, health: 6, maxHealth: 6, attack: 2, damageTag: null, slowedNextTurn: 0, hidden: false, noiseTarget: null, attackedByThisRound: [] }
    ];

    // Distance 4 is out of Bow Shot range (3) even from high ground (high ground gives NO attack bonus!)
    state.tiles[coordKey({ x: 4, y: 9 })].height = 2;
    expect(playCard(state, 'aldric', 'b1', { monsterId: 'm1' }, content).ok).toBe(false);

    // Move monster to distance 3 -> HITS!
    state.monsters[0].position = { x: 4, y: 6 };
    const hitShot = playCard(state, 'aldric', 'b1', { monsterId: 'm1' }, content);
    expect(hitShot.ok).toBe(true);
    state = hitShot.state;
    expect(state.monsters[0].health).toBe(3);

    // Tall tree on (4,7) blocks Bow Shot and inspectLineOfSight reports exact blockedAt tile!
    state.tiles[coordKey({ x: 4, y: 7 })].obstacle = 'tall_tree';
    const blocked = inspectLineOfSight(state, { x: 4, y: 9 }, { x: 4, y: 6 }, 'ranged', content);
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.blockedAt).toEqual({ x: 4, y: 7 });
    expect(playCard(state, 'aldric', 'b2', { monsterId: 'm1' }, content).ok).toBe(false);
    state.tiles[coordKey({ x: 4, y: 7 })].obstacle = null;

    // Monument on (4,7) does NOT block Bow Shot!
    state.tiles[coordKey({ x: 4, y: 7 })].monument = {
      id: 'mon_1',
      ownerId: 'aldric',
      ownerName: 'Aldric',
      accentColor: '#d4a84f',
      position: { x: 4, y: 7 }
    };
    const throughMonument = playCard(state, 'aldric', 'b2', { monsterId: 'm1' }, content);
    expect(throughMonument.ok).toBe(true);
    expect(throughMonument.state.monsters.some((m) => m.id === 'm1')).toBe(false); // killed!
  });

  it('Terrain effects: Frost Shield, Lava with/without Shield, Vent Arc gain, Herb heal, Thicket cost, Water/Wall blocking & Bridge crossing', () => {
    let state = createGame({ seed: 'terrain-fx', explorerIds: ['aldric', 'kestrel'], content });
    const exp = state.explorers[0];

    // 1. Frost Ridge gives +2 Shield at turn start
    const frostTile = state.tiles[coordKey({ x: 4, y: 8 })];
    frostTile.revealed = true;
    frostTile.entered = true;
    frostTile.biome = 'frozen_span';
    frostTile.feature = 'frost_ridge';
    exp.position = { x: 4, y: 8 };
    exp.shield = 0;
    const frostTurn = startTurn(state, content);
    expect(frostTurn.state.explorers[0].shield).toBe(2);

    // 2. Lava tile deals 1 damage without Shield, 0 with Shield
    const lavaTile = state.tiles[coordKey({ x: 3, y: 8 })];
    lavaTile.revealed = true;
    lavaTile.entered = true;
    lavaTile.biome = 'lava_depths';
    lavaTile.feature = 'lava';
    exp.position = { x: 3, y: 8 };
    exp.health = 10;
    exp.shield = 0;
    expect(startTurn(state, content).state.explorers[0].health).toBe(9);
    exp.shield = 2;
    expect(startTurn(state, content).state.explorers[0].health).toBe(10);

    // 3. Vent tile gives +1 extra Arc at turn start (on top of +1 base = +2)
    const ventTile = state.tiles[coordKey({ x: 2, y: 8 })];
    ventTile.revealed = true;
    ventTile.entered = true;
    ventTile.biome = 'lava_depths';
    ventTile.feature = 'vent';
    exp.position = { x: 2, y: 8 };
    exp.arcs = 2;
    expect(startTurn(state, content).state.explorers[0].arcs).toBe(4);

    // 4. Overgrown Herb tile heals 2 Health on entry
    const herbTile = state.tiles[coordKey({ x: 2, y: 7 })];
    herbTile.revealed = true;
    herbTile.entered = true;
    herbTile.biome = 'overgrown_terraces';
    herbTile.feature = 'herb';
    herbTile.herbConsumed = false;
    exp.health = 8;
    exp.speedRemaining = 3;
    const herbMove = moveExplorer(state, 'aldric', { x: 2, y: 7 }, content);
    expect(herbMove.ok).toBe(true);
    expect(herbMove.state.explorers[0].health).toBe(10);

    // 5. Thicket costs 2 Speed to enter
    state = herbMove.state;
    const thicketTile = state.tiles[coordKey({ x: 3, y: 7 })];
    thicketTile.revealed = true;
    thicketTile.entered = true;
    thicketTile.obstacle = 'thicket';
    state.explorers[0].speedRemaining = 1;
    expect(moveExplorer(state, 'aldric', { x: 3, y: 7 }, content).ok).toBe(false);
    state.explorers[0].speedRemaining = 2;
    const thickOk = moveExplorer(state, 'aldric', { x: 3, y: 7 }, content);
    expect(thickOk.ok).toBe(true);
    expect(thickOk.state.explorers[0].speedRemaining).toBe(0);

    // 6. Stone wall blocks movement; deep water blocks without bridge, allows with bridge
    state = thickOk.state;
    state.explorers[0].speedRemaining = 3;
    const wallTile = state.tiles[coordKey({ x: 3, y: 6 })];
    wallTile.revealed = true;
    wallTile.obstacle = 'stone_wall';
    expect(moveExplorer(state, 'aldric', { x: 3, y: 6 }, content).ok).toBe(false);

    const waterTile = state.tiles[coordKey({ x: 4, y: 7 })];
    waterTile.revealed = true;
    waterTile.entered = true;
    waterTile.obstacle = 'deep_water';
    waterTile.crossing = null;
    expect(moveExplorer(state, 'aldric', { x: 4, y: 7 }, content).ok).toBe(false);

    waterTile.crossing = 'bridge';
    expect(moveExplorer(state, 'aldric', { x: 4, y: 7 }, content).ok).toBe(true);
  });

  it('Discovery outcomes never produce Empty, are deterministic from seed, and Sunken Ruins re-normalizes 3x Relic and 2x Trap to 100%', () => {
    const baseTable = getEffectiveDiscoveryTable('frozen_span', content);
    expect(baseTable.reduce((s, d) => s + d.weight, 0)).toBeCloseTo(100, 6);
    expect(baseTable.some((d) => (d.id as string) === 'empty')).toBe(false);

    const sunkenTable = getEffectiveDiscoveryTable('sunken_ruins', content);
    expect(sunkenTable.reduce((s, d) => s + d.weight, 0)).toBeCloseTo(100, 6);
    // Base weights: 30, 25, 15, 10, 10, 10 -> Sunken Ruins: relic 30, trap 20, total 130 -> relic = 30/130*100 = 23.08%
    expect(sunkenTable.find((d) => d.id === 'relic')!.weight).toBeCloseTo((30 / 130) * 100, 3);
    expect(sunkenTable.find((d) => d.id === 'trap')!.weight).toBeCloseTo((20 / 130) * 100, 3);

    // Fixed seed reproducibility
    const s1 = createGame({ seed: 'disc-fixed', explorerIds: ['aldric', 'kestrel'], content });
    const s2 = createGame({ seed: 'disc-fixed', explorerIds: ['aldric', 'kestrel'], content });
    s1.monsters = [];
    s2.monsters = [];
    const targetStep = { x: s1.campPosition.x, y: s1.campPosition.y - 1 };
    const r1 = moveExplorer(s1, 'aldric', targetStep, content);
    const r2 = moveExplorer(s2, 'aldric', targetStep, content);
    expect(r1.state.tiles[coordKey(targetStep)].discoveryOutcome).toBe(
      r2.state.tiles[coordKey(targetStep)].discoveryOutcome
    );

    // Statistical verification: Empty NEVER occurs across 1000 Sunken Ruins rolls; Relic & Trap boosted
    const probe = createGame({ seed: 'sunken-stat', explorerIds: ['aldric', 'kestrel'], content });
    const tk = coordKey({ x: 1, y: 1 });
    probe.tiles[tk].biome = 'sunken_ruins';
    probe.tiles[tk].isBeastLair = false;
    probe.tiles[tk].isCamp = false;
    const counts: Record<DiscoveryId, number> = { monster: 0, arc_cache: 0, healing_herb: 0, relic: 0, trap: 0, clue: 0, pet: 0 };
    for (let i = 0; i < 1000; i++) {
      probe.explorers[0].health = 12;
      probe.explorers[0].arcs = 0;
      probe.monsters = [];
      resolveDiscovery(probe, probe.explorers[0], tk, content, []);
      const out = probe.tiles[tk].discoveryOutcome as DiscoveryId;
      expect(out).not.toBe('empty');
      counts[out] += 1;
    }
    expect(counts.relic).toBeGreaterThan(170);
    expect(counts.trap).toBeGreaterThan(100);
    expect(counts.clue).toBeGreaterThan(30);
  });

  it('All 6 signature cards, card costs, Relics, and Monster Arc drops (small monsters only, to killer only, never Beast)', () => {
    let s1 = createGame({ seed: 'sigs-1', explorerIds: ['aldric', 'seraphine', 'dorvan', 'noemie'], content });
    const { x: cx, y: cy } = s1.campPosition;
    for (const c of [{ x: cx, y: cy - 1 }, { x: cx, y: cy - 2 }, { x: cx + 1, y: cy }]) {
      s1.tiles[coordKey(c)].revealed = true;
      s1.tiles[coordKey(c)].obstacle = null;
      s1.tiles[coordKey(c)].height = 0;
    }
    s1.monsters = [
      { id: 'm1', defId: 'magma_brute', name: 'Magma Brute', biomeId: 'lava_depths', position: { x: cx, y: cy - 1 }, health: 11, maxHealth: 11, attack: 4, damageTag: null, slowedNextTurn: 0 }
    ];

    // Card cost check: Aldric with 0 Arcs cannot play Shield Bash (costs 1)
    s1.explorers[0].arcs = 0;
    s1.explorers[0].hand = [{ instanceId: 'sb', cardId: 'shield_bash' }];
    expect(playCard(s1, 'aldric', 'sb', { monsterId: 'm1' }, content).ok).toBe(false);

    // Aldric with 1 Arc plays Shield Bash -> deals 2, gains 2 Shield
    s1.explorers[0].arcs = 1;
    const sbRes = playCard(s1, 'aldric', 'sb', { monsterId: 'm1' }, content);
    expect(sbRes.ok).toBe(true);
    s1 = sbRes.state;
    expect(s1.explorers[0].arcs).toBe(0);
    expect(s1.explorers[0].shield).toBe(2);
    expect(s1.monsters[0].health).toBe(9);

    // Seraphine Twin Strike (2 Arcs: 2x2 + 1 Formation = 5 dmg -> 4 HP left)
    s1.activeExplorerIndex = 1;
    s1.explorers[1].arcs = 2;
    s1.explorers[1].hand = [{ instanceId: 'ts', cardId: 'twin_strike' }];
    const tsRes = playCard(s1, 'seraphine', 'ts', { monsterId: 'm1' }, content);
    expect(tsRes.ok).toBe(true);
    s1 = tsRes.state;
    expect(s1.monsters[0].health).toBe(4);

    // Dorvan Stone Strike (2 Arcs: 4 dmg + 1 Formation = 5 dmg; give Brute 6 HP so it survives with 1 HP AND gets pushed 1 tile north!)
    s1.monsters[0].health = 6;
    s1.activeExplorerIndex = 2;
    s1.explorers[2].arcs = 2;
    s1.explorers[2].hand = [{ instanceId: 'ss', cardId: 'stone_strike' }];
    const ssRes = playCard(s1, 'dorvan', 'ss', { monsterId: 'm1' }, content);
    expect(ssRes.ok).toBe(true);
    s1 = ssRes.state;
    expect(s1.monsters[0].health).toBe(1);
    expect(s1.monsters[0].position).toEqual({ x: cx, y: cy - 2 });

    // Seeded Arc Drop test: small monsters drop 1 Arc ~50% of kills to killing explorer ONLY, NEVER to allies, NEVER from Beast!
    let dropCount = 0;
    for (let i = 0; i < 60; i++) {
      const ds = createGame({ seed: `drop-seed-${i}`, explorerIds: ['dorvan', 'aldric'], content });
      ds.currentObjective = null;
      const pos = ds.campPosition;
      ds.explorers[0].arcs = 2;
      ds.explorers[1].arcs = 2;
      ds.monsters = [
        { id: 'm_drop', defId: 'ember_imp', name: 'Ember Imp', biomeId: 'lava_depths', position: { x: pos.x, y: pos.y - 1 }, health: 1, maxHealth: 4, attack: 2, damageTag: 'Fire', slowedNextTurn: 0 }
      ];
      const kill = basicStrike(ds, 'dorvan', { monsterId: 'm_drop' }, content);
      expect(kill.ok).toBe(true);
      expect(kill.state.monsters.some((m) => m.id === 'm_drop')).toBe(false);
      expect(kill.state.explorers[1].arcs).toBe(2); // Ally NEVER gets killer's drop!
      if (kill.state.explorers[0].arcs === 3) dropCount += 1;
      else expect(kill.state.explorers[0].arcs).toBe(2);
    }
    expect(dropCount).toBeGreaterThan(15);
    expect(dropCount).toBeLessThan(45);

    // Defeating the Beast NEVER drops Arcs (even across 20 seeds)
    for (let i = 0; i < 20; i++) {
      const bs = createGame({ seed: `beast-nodrop-${i}`, explorerIds: ['aldric', 'kestrel'], content });
      bs.explorers[0].arcs = 2;
      bs.beast.awakened = true;
      bs.beast.health = 1;
      bs.beast.position = { x: bs.campPosition.x, y: bs.campPosition.y - 1 };
      const bKill = basicStrike(bs, 'aldric', { targetBeast: true }, content);
      expect(bKill.ok).toBe(true);
      expect(bKill.state.status).toBe('won');
      expect(bKill.state.explorers[0].arcs).toBe(2);
      expect(bKill.state.stats.arcsEarnedFromDrops).toBe(0);
    }

    // Noémie Mend heals adjacent injured explorer for 3
    s1.activeExplorerIndex = 3;
    s1.explorers[0].health = 6;
    s1.explorers[3].arcs = 2;
    s1.explorers[3].hand = [{ instanceId: 'md', cardId: 'mend' }];
    const mendRes = playCard(s1, 'noemie', 'md', { explorerId: 'aldric' }, content);
    expect(mendRes.ok).toBe(true);
    expect(mendRes.state.explorers[0].health).toBe(9);

    // Emmett Piercing Shot (2 Arcs: range 4 for 4 dmg, +1 with Long Bow relic -> range 5!)
    let s2 = createGame({ seed: 'sigs-2', explorerIds: ['emmett', 'kestrel'], content });
    const c2x = s2.campPosition.x;
    const c2y = s2.campPosition.y;
    for (let y = c2y - 5; y <= c2y; y++) {
      s2.tiles[coordKey({ x: c2x, y })].height = 0;
      s2.tiles[coordKey({ x: c2x, y })].obstacle = null;
    }
    s2.explorers[0].arcs = 5;
    s2.explorers[0].hand = [{ instanceId: 'ps', cardId: 'piercing_shot' }];
    s2.monsters = [
      { id: 'm_far', defId: 'frost_wolf', name: 'Frost Wolf', biomeId: 'frozen_span', position: { x: c2x, y: c2y - 5 }, health: 6, maxHealth: 6, attack: 2, damageTag: null, slowedNextTurn: 0 }
    ];
    expect(playCard(s2, 'emmett', 'ps', { monsterId: 'm_far' }, content).ok).toBe(false);
    s2.explorers[0].relics.push('long_bow');
    const psRes = playCard(s2, 'emmett', 'ps', { monsterId: 'm_far' }, content);
    expect(psRes.ok).toBe(true);
    expect(psRes.state.monsters[0].health).toBe(2);

    // Verify Sharpened Edge, Warm Cloak, Herbal Pouch, Lucky Coin
    s2.explorers[0].relics.push('sharpened_edge', 'warm_cloak', 'herbal_pouch', 'lucky_coin');
    s2.explorers[0].arcs = 1;
    const coinTurn = startTurn(s2, content);
    expect(coinTurn.state.explorers[0].arcs).toBe(3);
    s2 = coinTurn.state;
    s2.explorers[0].arcs = 10;
    s2.explorers[0].health = 4;
    s2.explorers[0].hand = [
      { instanceId: 'hs1', cardId: 'heavy_strike' },
      { instanceId: 'sh1', cardId: 'shield' },
      { instanceId: 'hl1', cardId: 'heal' }
    ];
    s2.monsters = [
      { id: 'm_adj', defId: 'magma_brute', name: 'Magma Brute', biomeId: 'lava_depths', position: { x: c2x, y: c2y - 1 }, health: 11, maxHealth: 11, attack: 4, damageTag: null, slowedNextTurn: 0 }
    ];
    s2 = playCard(s2, 'emmett', 'hs1', { monsterId: 'm_adj' }, content).state;
    expect(s2.monsters[0].health).toBe(4);
    s2 = playCard(s2, 'emmett', 'sh1', undefined, content).state;
    expect(s2.explorers[0].shield).toBe(6);
    s2 = playCard(s2, 'emmett', 'hl1', { explorerId: 'emmett' }, content).state;
    expect(s2.explorers[0].health).toBe(10);
  });

  it('Speed Overrides: Speed Tonic (+1 this turn only), Quick Step + Speed Tonic stack, Swift Boots permanent, Ranger\'s Trail (Emmett only), Speed >= 1 under slow + web', () => {
    let state = createGame({ seed: 'speed-overrides', explorerIds: ['kestrel', 'emmett'], content });
    state.monsters = [];
    const { x: cx, y: cy } = state.campPosition;
    for (const c of [{ x: cx - 1, y: cy }, { x: cx + 1, y: cy }, { x: cx, y: cy - 1 }]) {
      state.tiles[coordKey(c)].biome = 'sunken_ruins';
    }

    state.explorers[0].arcs = 5;
    state.explorers[0].hand = [
      { instanceId: 'st1', cardId: 'speed_tonic' },
      { instanceId: 'qs1', cardId: 'quick_step' }
    ];
    expect(state.explorers[0].speedRemaining).toBe(3);
    state = playCard(state, 'kestrel', 'st1', undefined, content).state;
    expect(state.explorers[0].speedRemaining).toBe(4);
    state = playCard(state, 'kestrel', 'qs1', undefined, content).state;
    expect(state.explorers[0].speedRemaining).toBe(6);

    state = endTurn(state, content).state;
    state = endTurn(state, content).state;
    expect(state.explorers[0].tempSpeedBonusThisTurn).toBe(0);
    expect(state.explorers[0].speedRemaining).toBe(3);

    state.explorers[0].relics.push('swift_boots');
    state = endTurn(state, content).state;
    state = endTurn(state, content).state;
    expect(state.explorers[0].speedRemaining).toBe(4);
    state = endTurn(state, content).state;
    state = endTurn(state, content).state;
    expect(state.explorers[0].speedRemaining).toBe(4);

    expect(getExplorerEffectiveSpeed(state, state.explorers[1], content)).toBe(3);
    state.tiles[coordKey({ x: cx, y: cy - 1 })].biome = 'overgrown_terraces';
    expect(getExplorerEffectiveSpeed(state, state.explorers[1], content)).toBe(4);
    expect(getExplorerEffectiveSpeed(state, state.explorers[0], content)).toBe(4);

    state = endTurn(state, content).state;
    expect(getActiveExplorer(state).id).toBe('emmett');
    expect(getActiveExplorer(state).speedRemaining).toBe(4);

    state.explorers[1].speedPenaltyNextTurn = 5;
    state.tiles[coordKey({ x: cx, y: cy - 1 })].biome = 'sunken_ruins';
    const slowed = startTurn(state, content);
    expect(slowed.state.explorers[1].speedRemaining).toBe(1);
  });

  it('Monuments: build rules, 3 Arc cost, max 2 per explorer, owner-only adjacent +1 Arc, blocks movement, does NOT block Bow Shot', () => {
    let state = createGame({ seed: 'monument-rules', explorerIds: ['aldric', 'kestrel'], content });
    state.monsters = [];
    const { x: cx, y: cy } = state.campPosition;
    for (const c of [{ x: cx - 1, y: cy }, { x: cx + 1, y: cy }, { x: cx, y: cy - 1 }, { x: cx, y: cy - 2 }]) {
      const t = state.tiles[coordKey(c)];
      t.revealed = true;
      t.entered = true;
      t.height = 0;
      t.obstacle = null;
      t.isBeastLair = false;
    }

    state.explorers[0].arcs = 10;
    state.explorers[0].hand = [
      { instanceId: 'bm1', cardId: 'build_monument' },
      { instanceId: 'bm2', cardId: 'build_monument' },
      { instanceId: 'bm3', cardId: 'build_monument' }
    ];

    expect(playCard(state, 'aldric', 'bm1', { coord: { x: cx, y: cy - 2 } }, content).ok).toBe(false);

    state.tiles[coordKey({ x: cx - 1, y: cy })].height = 2;
    expect(playCard(state, 'aldric', 'bm1', { coord: { x: cx - 1, y: cy } }, content).ok).toBe(false);
    state.tiles[coordKey({ x: cx - 1, y: cy })].height = 0;

    state.explorers[1].position = { x: cx - 1, y: cy };
    expect(playCard(state, 'aldric', 'bm1', { coord: { x: cx - 1, y: cy } }, content).ok).toBe(false);
    state.explorers[1].position = { x: cx, y: cy };

    state.tiles[coordKey({ x: cx - 1, y: cy })].isBeastLair = true;
    expect(playCard(state, 'aldric', 'bm1', { coord: { x: cx - 1, y: cy } }, content).ok).toBe(false);
    state.tiles[coordKey({ x: cx - 1, y: cy })].isBeastLair = false;

    const b1 = playCard(state, 'aldric', 'bm1', { coord: { x: cx - 1, y: cy } }, content);
    expect(b1.ok).toBe(true);
    state = b1.state;
    expect(state.explorers[0].arcs).toBe(7);
    expect(state.tiles[coordKey({ x: cx - 1, y: cy })].monument?.ownerId).toBe('aldric');

    expect(moveExplorer(state, 'aldric', { x: cx - 1, y: cy }, content).ok).toBe(false);

    state.monsters = [
      { id: 'm_block', defId: 'frost_wolf', name: 'Frost Wolf', biomeId: 'frozen_span', position: { x: cx - 2, y: cy }, health: 6, maxHealth: 6, attack: 2, damageTag: null, slowedNextTurn: 0 }
    ];
    state.tiles[coordKey({ x: cx - 2, y: cy - 1 })].obstacle = 'stone_wall';
    const monTurn = runMonstersTurn(state, content);
    expect(monTurn.state.monsters[0].position).not.toEqual({ x: cx - 1, y: cy });

    state.monsters = [];
    const b2 = playCard(state, 'aldric', 'bm2', { coord: { x: cx + 1, y: cy } }, content);
    expect(b2.ok).toBe(true);
    state = b2.state;
    expect(state.explorers[0].arcs).toBe(4);

    expect(playCard(state, 'aldric', 'bm3', { coord: { x: cx, y: cy - 1 } }, content).ok).toBe(false);

    state.explorers[1].arcs = 2;
    state = endTurn(state, content).state;
    expect(getActiveExplorer(state).id).toBe('kestrel');
    expect(getActiveExplorer(state).arcs).toBe(3);

    state.explorers[0].arcs = 1;
    state = endTurn(state, content).state;
    expect(getActiveExplorer(state).id).toBe('aldric');
    expect(getActiveExplorer(state).arcs).toBe(4);

    state.explorers[0].position = { x: cx, y: cy - 2 };
    state.explorers[0].arcs = 1;
    const farTurn = startTurn(state, content);
    expect(farTurn.state.explorers[0].arcs).toBe(2);
  });

  it('Knock-out, revive, monster attacks, Beast Roar at 20 HP, and Win/Loss with no Draw state', () => {
    let state = createGame({ seed: 'endgame-m1', explorerIds: ['aldric', 'noemie'], content });
    // Knock out Aldric, revive with adjacent Noémie's Heal to 3 HP
    state.explorers[0].health = 0;
    state.explorers[0].knockedOut = true;
    state.activeExplorerIndex = 1;
    state.explorers[1].arcs = 4;
    state.explorers[1].hand = [{ instanceId: 'h_rev', cardId: 'heal' }];
    const rev = playCard(state, 'noemie', 'h_rev', { explorerId: 'aldric' }, content);
    expect(rev.ok).toBe(true);
    state = rev.state;
    expect(state.explorers[0].knockedOut).toBe(false);
    expect(state.explorers[0].health).toBe(3);

    // Beast awakens on lair entry, hits for 6 (reduced by Shield), and Roars at <= 20 HP ignoring Shield
    const lair = state.beastLairPosition;
    const approach = lair.y < 9 ? { x: lair.x, y: lair.y + 1 } : { x: lair.x, y: lair.y - 1 };
    state.tiles[coordKey(approach)].height = 0;
    state.tiles[coordKey(lair)].height = 0;
    state.tiles[coordKey(lair)].obstacle = null;
    state.activeExplorerIndex = 0;
    state.explorers[0].position = { ...approach };
    state.explorers[0].speedRemaining = 3;
    const enterLair = moveExplorer(state, 'aldric', lair, content);
    expect(enterLair.ok).toBe(true);
    state = enterLair.state;
    expect(state.beast.awakened).toBe(true);

    // At 20 HP with huge Shield on both explorers, Beast Roar still deals 2 damage ignoring Shield
    state.beast.health = 20;
    state.explorers[0].health = 10;
    state.explorers[0].shield = 10;
    state.explorers[1].health = 10;
    state.explorers[1].shield = 10;
    const roarTurn = runBeastTurn(state, content);
    expect(roarTurn.state.beast.roarTriggeredCount).toBe(1);
    const lostHp = (10 - roarTurn.state.explorers[0].health) + (10 - roarTurn.state.explorers[1].health);
    expect(lostHp).toBe(2);

    // Win condition: Beast reaches 0 HP -> status === 'won'
    state.beast.health = 1;
    const winRes = basicStrike(state, 'aldric', { targetBeast: true }, content);
    expect(winRes.ok).toBe(true);
    expect(winRes.state.status).toBe('won');

    // Loss condition: all explorers knocked out simultaneously -> status === 'lost' (no draw)
    // Stage 4: Beast telegraphs 1 round ahead, then resolves on the following round!
    let sLose = createGame({ seed: 'loss-m1', explorerIds: ['aldric', 'noemie'], disableModifier: true, content });
    sLose.monsters = [];
    sLose.explorers[0].health = 2;
    sLose.explorers[1].health = 0;
    sLose.explorers[1].knockedOut = true;
    sLose.beast.awakened = true;
    sLose.beast.position = { x: sLose.campPosition.x, y: sLose.campPosition.y - 1 };
    const teleRes = endTurn(sLose, content);
    expect(teleRes.state.beast.telegraphedTarget).toEqual(sLose.campPosition);
    const loseRes = endTurn(teleRes.state, content);
    expect(loseRes.state.status).toBe('lost');
  });

  it('Card System Addendum: 2 starting reusable cards stay in hand, 0 starting earned cards, discovery adds up to 4 non-duplicate earned cards, 5th converts to +2 Arcs, draw 2 & reshuffle, hand limit 6', () => {
    // 1. Every explorer starts with exactly their 2 reusable cards in hand and 0 earned cards
    const gA = createGame({ seed: 'cardsys-1', explorerIds: ['aldric', 'kestrel', 'seraphine', 'noemie'], content });
    const gB = createGame({ seed: 'cardsys-2', explorerIds: ['dorvan', 'emmett'], content });
    for (const exp of [...gA.explorers, ...gB.explorers]) {
      const def = content.explorers.get(exp.id)!;
      expect(exp.hand.map((c) => c.cardId)).toEqual([...def.reusableCardIds]);
      expect(exp.deck.length).toBe(0);
      expect(exp.discard.length).toBe(0);
      expect(exp.earnedCardIds.length).toBe(0);
    }

    // 2. Playing a reusable card keeps it in hand (never enters draw or discard pile) and still costs Arcs
    let state = createGame({ seed: 'cardsys-play', explorerIds: ['aldric', 'kestrel', 'seraphine', 'emmett'], content });
    state.explorers[0].health = 9;
    state.explorers[0].arcs = 5;
    const holyWard = state.explorers[0].hand.find((c) => c.cardId === 'holy_ward')!;
    const hwRes = playCard(state, 'aldric', holyWard.instanceId, undefined, content);
    expect(hwRes.ok).toBe(true);
    state = hwRes.state;
    expect(state.explorers[0].arcs).toBe(3); // 5 - 2
    expect(state.explorers[0].shield).toBe(3);
    expect(state.explorers[0].health).toBe(10); // 9 + 1
    expect(state.explorers[0].hand.some((c) => c.cardId === 'holy_ward')).toBe(true);
    expect(state.explorers[0].deck.some((c) => c.cardId === 'holy_ward')).toBe(false);
    expect(state.explorers[0].discard.some((c) => c.cardId === 'holy_ward')).toBe(false);

    // Verify Kestrel Hunter's Mark (+2 next Bow Shot), Seraphine Whirlwind Blades (AoE 2), Dorvan Iron Stance (3 Shield + push immune), Emmett Snare Arrow (slows target)
    const { x: px, y: py } = state.campPosition;
    state.activeExplorerIndex = 1;
    state.explorers[1].arcs = 5;
    state.explorers[1].hand.push({ instanceId: 'bs_k', cardId: 'bow_shot' });
    state.tiles[coordKey({ x: px, y: py - 1 })].obstacle = null;
    state.tiles[coordKey({ x: px, y: py - 1 })].height = 0;
    state.tiles[coordKey({ x: px, y: py - 2 })].obstacle = null;
    state.tiles[coordKey({ x: px, y: py - 2 })].height = 0;
    state.monsters = [
      { id: 'm_a', defId: 'magma_brute', name: 'Magma Brute', biomeId: 'lava_depths', position: { x: px, y: py - 1 }, health: 11, maxHealth: 11, attack: 4, damageTag: null, slowedNextTurn: 0 },
      { id: 'm_b', defId: 'frost_wolf', name: 'Frost Wolf', biomeId: 'frozen_span', position: { x: px - 1, y: py }, health: 6, maxHealth: 6, attack: 2, damageTag: null, slowedNextTurn: 0 }
    ];
    const hm = state.explorers[1].hand.find((c) => c.cardId === 'hunters_mark')!;
    state = playCard(state, 'kestrel', hm.instanceId, undefined, content).state;
    expect(state.explorers[1].nextBowShotBonusDamage).toBe(2);
    state = playCard(state, 'kestrel', 'bs_k', { monsterId: 'm_a' }, content).state;
    expect(state.monsters.find((m) => m.id === 'm_a')!.health).toBe(6);
    expect(state.explorers[1].nextBowShotBonusDamage).toBe(0);

    state.activeExplorerIndex = 2;
    state.explorers[2].arcs = 5;
    const wb = state.explorers[2].hand.find((c) => c.cardId === 'whirlwind_blades')!;
    const wbRes = playCard(state, 'seraphine', wb.instanceId, undefined, content);
    expect(wbRes.ok).toBe(true);
    state = wbRes.state;
    // m_a was already hit by Kestrel this round -> Formation +1 (6 - 3 = 3); m_b was not -> 6 - 2 = 4
    expect(state.monsters.find((m) => m.id === 'm_a')!.health).toBe(3);
    expect(state.monsters.find((m) => m.id === 'm_b')!.health).toBe(4);
    expect(state.explorers[2].hand.some((c) => c.cardId === 'whirlwind_blades')).toBe(true);

    state.activeExplorerIndex = 3;
    state.explorers[3].arcs = 5;
    state.monsters = [
      { id: 'm_snare', defId: 'bone_crawler', name: 'Bone Crawler', biomeId: 'sunken_ruins', position: { x: px, y: py - 2 }, health: 6, maxHealth: 6, attack: 2, damageTag: null, slowedNextTurn: 0, hidden: false, noiseTarget: null, attackedByThisRound: [] }
    ];
    const sa = state.explorers[3].hand.find((c) => c.cardId === 'snare_arrow')!;
    const saRes = playCard(state, 'emmett', sa.instanceId, { monsterId: 'm_snare' }, content);
    expect(saRes.ok).toBe(true);
    expect(saRes.state.monsters[0].slowedNextTurn).toBe(1);
    const afterSlowMon = runMonstersTurn(saRes.state, content);
    expect(afterSlowMon.state.monsters[0].position).toEqual({ x: px, y: py - 2 });
    expect(afterSlowMon.state.monsters[0].slowedNextTurn).toBe(0);

    // 3. Relic discovery adds non-duplicate earned cards to draw pile up to 4; 5th converts to +2 Arcs
    const dState = createGame({ seed: 'earned-cap', explorerIds: ['aldric', 'kestrel'], content });
    const tk = coordKey({ x: 2, y: 2 });
    dState.tiles[tk].biome = 'sunken_ruins';
    dState.tiles[tk].isCamp = false;
    dState.tiles[tk].isBeastLair = false;
    const exp = dState.explorers[0];
    let relicsFound = 0;
    let fifthConverted = false;
    for (let i = 0; i < 400 && !fifthConverted; i++) {
      dState.explorers[0].health = 12;
      dState.explorers[0].arcs = 2;
      dState.monsters = [];
      const evs: import('./types.js').GameEvent[] = [];
      const curExp = dState.explorers[0];
      resolveDiscovery(dState, curExp, tk, content, evs);
      if (dState.tiles[tk].discoveryOutcome === 'relic') {
        relicsFound += 1;
        if (relicsFound <= 4) {
          expect(dState.pendingRelicChoice).not.toBeNull();
          expect(dState.pendingRelicChoice!.cardIds.length).toBe(2);
          const pickedRes = chooseRelicCard(dState, curExp.id, dState.pendingRelicChoice!.cardIds[0], content);
          expect(pickedRes.ok).toBe(true);
          dState.explorers[0] = pickedRes.state.explorers[0];
          dState.pendingRelicChoice = null;
          expect(dState.explorers[0].earnedCardIds.length).toBe(relicsFound);
          expect(new Set(dState.explorers[0].earnedCardIds).size).toBe(relicsFound); // zero duplicates
          expect(dState.explorers[0].deck.length).toBe(relicsFound); // earned cards enter draw pile
        } else {
          expect(dState.explorers[0].earnedCardIds.length).toBe(4);
          expect(dState.explorers[0].arcs).toBe(4); // 2 + 2 overflow Arcs!
          fifthConverted = true;
        }
      }
    }
    expect(fifthConverted).toBe(true);

    // 4. Draw 2 each turn from draw pile, reshuffle discard pile when empty, and enforce hand limit of 6 (2 reusable + 4 earned = 6)
    const drawState = createGame({ seed: 'draw-reshuffle', explorerIds: ['aldric', 'kestrel'], content });
    const a = drawState.explorers[0];
    a.earnedCardIds = ['shield', 'rally', 'speed_tonic', 'heal'];
    a.deck = [
      { instanceId: 'e1', cardId: 'shield' },
      { instanceId: 'e2', cardId: 'rally' }
    ];
    a.discard = [
      { instanceId: 'e3', cardId: 'speed_tonic' },
      { instanceId: 'e4', cardId: 'heal' },
      { instanceId: 'e5', cardId: 'bow_shot' }
    ];
    // Start with 2 reusable cards in hand; startTurn draws 2 -> 4 in hand, deck empty
    const t1 = startTurn(drawState, content).state;
    expect(t1.explorers[0].hand.length).toBe(4);
    expect(t1.explorers[0].deck.length).toBe(0);
    expect(t1.explorers[0].discard.length).toBe(3);

    // Next startTurn reshuffles 3 discard cards into deck and draws 2 -> 6 in hand (hand limit!)
    const t2 = startTurn(t1, content).state;
    expect(t2.explorers[0].hand.length).toBe(6);
    expect(t2.explorers[0].deck.length).toBe(1);

    // Next startTurn tries to draw 1 more, hits hand limit 6 -> overflow card discarded, hand stays 6!
    const t3 = startTurn(t2, content).state;
    expect(t3.explorers[0].hand.length).toBe(6);
    expect(t3.explorers[0].discard.length).toBe(1);
  });

  it('Phase E: Adjacency reveal shows terrain only, high ground reveals +2 farther, and entering triggers discovery once', () => {
    const state = createGame({ seed: 'phase-e-reveal', explorerIds: ['aldric', 'kestrel'], content });
    for (let y = 1; y <= 9; y++) {
      for (let x = 1; x <= 9; x++) {
        const t = state.tiles[coordKey({ x, y })];
        t.height = 0;
        t.obstacle = null;
        t.crossing = null;
        t.isBeastLair = false;
        t.revealed = false;
        t.entered = false;
        t.discoveryOutcome = null;
      }
    }
    state.monsters = [];
    const aldric = state.explorers[0];
    aldric.position = { x: 4, y: 5 };
    aldric.speedRemaining = 5;
    state.tiles[coordKey({ x: 4, y: 5 })].revealed = true;
    state.tiles[coordKey({ x: 4, y: 5 })].entered = true;

    const m1 = moveExplorer(state, 'aldric', { x: 4, y: 4 }, content);
    expect(m1.ok).toBe(true);
    expect(m1.state.tiles[coordKey({ x: 4, y: 4 })].entered).toBe(true);
    expect(m1.state.tiles[coordKey({ x: 4, y: 4 })].discoveryOutcome).not.toBeNull();
    expect(m1.state.tiles[coordKey({ x: 4, y: 3 })].revealed).toBe(true);
    expect(m1.state.tiles[coordKey({ x: 4, y: 3 })].entered).toBe(false);
    expect(m1.state.tiles[coordKey({ x: 4, y: 3 })].discoveryOutcome).toBeNull();
    expect(m1.state.tiles[coordKey({ x: 4, y: 2 })].revealed).toBe(false);

    // Moving back onto (4, 4) does NOT trigger discovery a second time
    const back = moveExplorer(m1.state, 'aldric', { x: 4, y: 5 }, content).state;
    const reenter = moveExplorer(back, 'aldric', { x: 4, y: 4 }, content);
    expect(reenter.events.some((e) => e.type === 'discovery')).toBe(false);

    // Standing on high ground gives NO extra reveal bonus (radius stays 1 per Section 5!)
    const highState = createGame({ seed: 'phase-e-high-reveal', explorerIds: ['aldric', 'kestrel'], content });
    for (const t of Object.values(highState.tiles)) {
      t.height = 0;
      t.obstacle = null;
      t.crossing = null;
      t.isBeastLair = false;
      t.revealed = false;
      t.entered = false;
    }
    highState.monsters = [];
    highState.tiles[coordKey({ x: 5, y: 5 })].height = 1;
    highState.tiles[coordKey({ x: 5, y: 5 })].revealed = true;
    highState.tiles[coordKey({ x: 5, y: 5 })].entered = true;
    highState.tiles[coordKey({ x: 5, y: 4 })].height = 2;
    highState.explorers[0].position = { x: 5, y: 5 };
    highState.explorers[0].speedRemaining = 5;

    const climbed = moveExplorer(highState, 'aldric', { x: 5, y: 4 }, content);
    expect(climbed.ok).toBe(true);
    expect(climbed.state.tiles[coordKey({ x: 5, y: 3 })].revealed).toBe(true);
    expect(climbed.state.tiles[coordKey({ x: 5, y: 1 })].revealed).toBe(false);
  });

  it('Phase E: Noise wakes hidden monsters within 3 tiles only and pulls them toward the noise', () => {
    const state = createGame({ seed: 'phase-e-noise', explorerIds: ['aldric', 'kestrel'], content });
    for (const t of Object.values(state.tiles)) {
      t.height = 0;
      t.obstacle = null;
      t.crossing = null;
      t.feature = null;
    }
    const aldric = state.explorers[0];
    aldric.position = { x: 5, y: 5 };
    aldric.arcs = 8;
    aldric.hand.push({ instanceId: 'hs_noise', cardId: 'heavy_strike' });

    state.monsters = [
      { id: 'target_m', defId: 'magma_brute', name: 'Magma Brute', biomeId: 'lava_depths', position: { x: 5, y: 4 }, health: 11, maxHealth: 11, attack: 4, damageTag: null, slowedNextTurn: 0, hidden: false, noiseTarget: null, attackedByThisRound: [] },
      { id: 'hid_near', defId: 'frost_wolf', name: 'Frost Wolf', biomeId: 'frozen_span', position: { x: 8, y: 5 }, health: 6, maxHealth: 6, attack: 2, damageTag: null, slowedNextTurn: 0, hidden: true, noiseTarget: null, attackedByThisRound: [] },
      { id: 'hid_far', defId: 'bone_crawler', name: 'Bone Crawler', biomeId: 'sunken_ruins', position: { x: 9, y: 5 }, health: 6, maxHealth: 6, attack: 2, damageTag: null, slowedNextTurn: 0, hidden: true, noiseTarget: null, attackedByThisRound: [] }
    ];

    const res = playCard(state, 'aldric', 'hs_noise', { monsterId: 'target_m' }, content);
    expect(res.ok).toBe(true);
    expect(res.events.some((e) => e.type === 'noise_created')).toBe(true);

    const near = res.state.monsters.find((m) => m.id === 'hid_near')!;
    const far = res.state.monsters.find((m) => m.id === 'hid_far')!;
    expect(near.hidden).toBe(false);
    expect(near.noiseTarget).toEqual({ x: 5, y: 5 });
    expect(far.hidden).toBe(true);
    expect(far.noiseTarget).toBeNull();

    res.state.explorers[0].position = { x: 0, y: 0 };
    res.state.explorers[1].position = { x: 0, y: 0 };
    const afterMob = runMonstersTurn(res.state, content).state;
    const movedNear = afterMob.monsters.find((m) => m.id === 'hid_near')!;
    const stayedFar = afterMob.monsters.find((m) => m.id === 'hid_far')!;
    expect(manhattanDistance(movedNear.position, { x: 5, y: 5 })).toBe(1); // Frost Wolf moves 2 steps toward noise (3 -> 1)!
    expect(stayedFar.position).toEqual({ x: 9, y: 5 });
  });

  it('Phase E: Formation grants +1 only when 2 distinct explorers hit the same monster in one round', () => {
    const state = createGame({ seed: 'phase-e-formation', explorerIds: ['aldric', 'kestrel'], content });
    for (const t of Object.values(state.tiles)) {
      t.height = 0;
      t.obstacle = null;
    }
    state.explorers[0].position = { x: 5, y: 5 };
    state.explorers[0].arcs = 5;
    state.explorers[1].position = { x: 5, y: 3 };
    state.monsters = [
      { id: 'm_form', defId: 'magma_brute', name: 'Magma Brute', biomeId: 'lava_depths', position: { x: 5, y: 4 }, health: 11, maxHealth: 11, attack: 4, damageTag: null, slowedNextTurn: 0, hidden: false, noiseTarget: null, attackedByThisRound: [] }
    ];

    const r1 = basicStrike(state, 'aldric', { monsterId: 'm_form' }, content);
    expect(r1.events.some((e) => e.type === 'formation_bonus')).toBe(false);
    expect(r1.state.monsters[0].health).toBe(10);

    const sb = r1.state.explorers[0].hand.find((c) => c.cardId === 'shield_bash')!;
    const r2 = playCard(r1.state, 'aldric', sb.instanceId, { monsterId: 'm_form' }, content);
    expect(r2.events.some((e) => e.type === 'formation_bonus')).toBe(false);
    expect(r2.state.monsters[0].health).toBe(8);

    const kestrelTurn = endTurn(r2.state, content).state;
    const r3 = basicStrike(kestrelTurn, 'kestrel', { monsterId: 'm_form' }, content);
    expect(r3.events.some((e) => e.type === 'formation_bonus')).toBe(true);
    expect(r3.state.monsters[0].health).toBe(6);

    const nextRound = endTurn(r3.state, content).state;
    expect(nextRound.round).toBe(2);
    const mon = nextRound.monsters.find((m) => m.id === 'm_form')!;
    nextRound.explorers[0].position = { x: mon.position.x, y: mon.position.y + 1 };
    const r4 = basicStrike(nextRound, 'aldric', { monsterId: 'm_form' }, content);
    expect(r4.events.some((e) => e.type === 'formation_bonus')).toBe(false);
    expect(r4.state.monsters[0].health).toBe(5);
  });

  it('Stage 1: Monster targeting picks lowest-HP adjacent explorer (attacks ONLY if already adjacent), pursues within 3 tiles only, and waits beyond 3 tiles', () => {
    const state = createGame({ seed: 'phase-e-targeting', explorerIds: ['aldric', 'kestrel', 'dorvan'], content });
    for (const t of Object.values(state.tiles)) {
      t.height = 0;
      t.obstacle = null;
      t.feature = null;
      t.isCamp = false;
    }
    // Both Aldric (HP 10) and Dorvan (HP 4) are adjacent to Magma Brute -> attacks lowest HP (Dorvan)!
    state.explorers[0].position = { x: 5, y: 4 };
    state.explorers[0].health = 10;
    state.explorers[1].position = { x: 1, y: 1 };
    state.explorers[2].position = { x: 5, y: 6 };
    state.explorers[2].health = 4;

    state.monsters = [
      { id: 'm_tgt', defId: 'magma_brute', name: 'Magma Brute', biomeId: 'lava_depths', position: { x: 5, y: 5 }, health: 11, maxHealth: 11, attack: 4, damageTag: null, slowedNextTurn: 0, hidden: false, noiseTarget: null, attackedByThisRound: [] }
    ];

    const intents = getMonsterIntents(state, content);
    expect(intents.length).toBe(1);
    expect(intents[0].willAttack).toBe(true);
    expect(intents[0].moves).toBe(0);
    expect(intents[0].targetExplorerId).toBe('dorvan');
    expect(intents[0].label).toContain('targets Dorvan');

    const res = runMonstersTurn(state, content);
    expect(res.state.explorers[2].health).toBe(0);
    expect(res.state.explorers[0].health).toBe(10);

    // Non-adjacent explorer at dist 2 -> monster MOVES 1 step and does NOT attack on the same turn!
    const moveOnly = createGame({ seed: 'move-no-atk', explorerIds: ['aldric'], singlePlayer: true, content });
    for (const t of Object.values(moveOnly.tiles)) {
      t.height = 0;
      t.obstacle = null;
      t.feature = null;
      t.isCamp = false;
    }
    moveOnly.explorers[0].position = { x: 5, y: 7 };
    moveOnly.explorers[0].health = 12;
    moveOnly.monsters = [
      { id: 'm_chase', defId: 'magma_brute', name: 'Magma Brute', biomeId: 'lava_depths', position: { x: 5, y: 5 }, health: 11, maxHealth: 11, attack: 4, damageTag: null, slowedNextTurn: 0, hidden: false, noiseTarget: null, attackedByThisRound: [] }
    ];
    const chaseRes = runMonstersTurn(moveOnly, content);
    expect(chaseRes.state.monsters[0].position).toEqual({ x: 5, y: 6 });
    expect(chaseRes.state.explorers[0].health).toBe(12); // moved only, did NOT attack!

    // Explorer at dist 4 (> 3 aggro range) -> monster WAITS!
    moveOnly.explorers[0].position = { x: 5, y: 9 };
    const waitRes = runMonstersTurn(moveOnly, content);
    expect(waitRes.state.monsters[0].position).toEqual({ x: 5, y: 5 });
  });

  it('Phase E: Beast phases crack 3 tiles at 24 HP (cost 2 Speed) and summon 1 biome monster at 12 HP, once each', () => {
    const state = createGame({ seed: 'phase-e-beast-phases', explorerIds: ['aldric', 'kestrel'], content });
    for (const t of Object.values(state.tiles)) {
      t.height = 0;
      t.obstacle = null;
      t.crossing = null;
      t.feature = null;
    }
    state.monsters = [];
    state.beast.awakened = true;
    state.beast.position = { x: 5, y: 5 };
    state.beast.health = 25;
    state.tiles[coordKey({ x: 5, y: 5 })].biome = 'lava_depths';
    state.explorers[0].position = { x: 5, y: 6 };
    state.explorers[0].arcs = 10;
    state.explorers[0].hand.push(
      { instanceId: 'hs_1', cardId: 'heavy_strike' },
      { instanceId: 'hs_2', cardId: 'heavy_strike' }
    );

    const p60 = basicStrike(state, 'aldric', { targetBeast: true }, content);
    expect(p60.state.beast.health).toBe(24);
    expect(p60.state.beast.phase60Triggered).toBe(true);
    expect(p60.events.filter((e) => e.type === 'beast_phase' && e.data?.phase === 60).length).toBe(1);
    // Stage 4: Phase 60 cracks are telegraphed 1 round ahead, then crack when Beast phase resolves
    expect(p60.state.beast.telegraphedPhaseCoords.length).toBe(3);
    const afterCrack = runBeastTurn(p60.state, content).state;
    const crackedTiles = Object.values(afterCrack.tiles).filter((t) => t.cracked);
    expect(crackedTiles.length).toBe(3);
    for (const ct of crackedTiles) {
      expect(manhattanDistance(ct, afterCrack.beast.position)).toBeLessThanOrEqual(2);
    }
    const sampleCracked = crackedTiles[0];
    const adjToCracked = afterCrack.tiles[coordKey({ x: sampleCracked.x, y: sampleCracked.y === 0 ? 1 : sampleCracked.y - 1 })];
    const step = canStepBetweenTiles(adjToCracked, sampleCracked, content);
    expect(step.ok && step.moveCost).toBe(2);

    const midHit = playCard(afterCrack, 'aldric', 'hs_1', { targetBeast: true }, content);
    expect(midHit.events.some((e) => e.type === 'beast_phase')).toBe(false);

    const p30 = playCard(midHit.state, 'aldric', 'hs_2', { targetBeast: true }, content);
    expect(p30.state.beast.health).toBe(12);
    expect(p30.state.beast.phase30Triggered).toBe(true);
    expect(p30.events.filter((e) => e.type === 'beast_phase' && e.data?.phase === 30).length).toBe(1);
    expect(p30.state.monsters.length).toBe(1);
    expect(p30.state.monsters[0].biomeId).toBe('lava_depths');
    expect(manhattanDistance(p30.state.monsters[0].position, p30.state.beast.position)).toBeLessThanOrEqual(2);

    p30.state.explorers[0].usedBasicStrikeThisTurn = false;
    const after30 = basicStrike(p30.state, 'aldric', { targetBeast: true }, content);
    expect(after30.events.some((e) => e.type === 'beast_phase')).toBe(false);
    expect(after30.state.monsters.length).toBe(1);
  });

  it('Phase E: Objectives never repeat two rounds in a row and completing one grants +1 Arc once; Arcs full event fires at cap 10', () => {
    let state = createGame({ seed: 'phase-e-objectives', explorerIds: ['aldric', 'kestrel'], content });
    state.monsters = [];

    let prevObjId = state.currentObjective!.id;
    for (let r = 0; r < 15; r++) {
      state = endTurn(state, content).state;
      state = endTurn(state, content).state;
      expect(state.currentObjective).not.toBeNull();
      expect(state.currentObjective!.id).not.toBe(prevObjId);
      prevObjId = state.currentObjective!.id;
    }

    state.currentObjective = {
      id: 'defeat_small_monster',
      name: 'Hunt the Hollow',
      description: 'Defeat one small monster.',
      rewardArcs: 1,
      completed: false,
      completedByExplorerId: null
    };
    const active = state.explorers[state.activeExplorerIndex];
    active.position = { x: 5, y: 5 };
    active.arcs = 3;
    active.usedBasicStrikeThisTurn = false;
    state.monsters = [
      { id: 'obj_m1', defId: 'ember_imp', name: 'Ember Imp', biomeId: 'lava_depths', position: { x: 5, y: 4 }, health: 1, maxHealth: 4, attack: 2, damageTag: 'Fire', slowedNextTurn: 0, hidden: false, noiseTarget: null, attackedByThisRound: [] },
      { id: 'obj_m2', defId: 'ember_imp', name: 'Ember Imp', biomeId: 'lava_depths', position: { x: 5, y: 6 }, health: 1, maxHealth: 4, attack: 2, damageTag: 'Fire', slowedNextTurn: 0, hidden: false, noiseTarget: null, attackedByThisRound: [] }
    ];
    const beforeObjCount = state.stats.objectivesCompleted;
    const noDropContent = { ...content, config: { ...content.config, monsterArcDropChance: 0 } };
    const k1 = basicStrike(state, active.id, { monsterId: 'obj_m1' }, noDropContent);
    expect(k1.state.currentObjective!.completed).toBe(true);
    expect(k1.state.stats.objectivesCompleted).toBe(beforeObjCount + 1);
    expect(k1.state.explorers[k1.state.activeExplorerIndex].arcs).toBe(4);
    expect(k1.events.some((e) => e.type === 'objective_completed')).toBe(true);

    k1.state.explorers[k1.state.activeExplorerIndex].usedBasicStrikeThisTurn = false;
    const k2 = basicStrike(k1.state, active.id, { monsterId: 'obj_m2' }, noDropContent);
    expect(k2.state.stats.objectivesCompleted).toBe(beforeObjCount + 1);
    expect(k2.state.explorers[k2.state.activeExplorerIndex].arcs).toBe(4);
    expect(k2.events.some((e) => e.type === 'objective_completed')).toBe(false);

    k2.state.explorers[k2.state.activeExplorerIndex].arcs = 10;
    const capRes = startTurn(k2.state, content);
    expect(capRes.state.explorers[capRes.state.activeExplorerIndex].arcs).toBe(10);
    expect(capRes.events.some((e) => e.type === 'arcs_full')).toBe(true);
  });

  it('Phase E: Score formula matches Run End summary; Win unlocks exactly 1 item and Loss unlocks nothing', () => {
    const state = createGame({ seed: 'phase-e-score-unlock', explorerIds: ['aldric', 'kestrel'], content });
    state.round = 11;
    state.stats.monstersDefeated = 5;
    state.stats.relicsFound = 3;
    state.stats.objectivesCompleted = 4;

    const scoreSummary = computeRunScore(state);
    expect(scoreSummary.score).toBe(11 + 5 + 3 + 4);
    expect(scoreSummary.formula).toBe('Score = rounds survived + monsters defeated + relics found + objectives completed');

    state.status = 'lost';
    expect(computeWinUnlock(state, [], content)).toBeNull();

    state.status = 'won';
    const unlocked = computeWinUnlock(state, [], content);
    expect(unlocked).not.toBeNull();
    expect(unlocked!.id).toBe('unlock_hearth_lantern');
    expect(unlocked!.cardId).toBe('hearth_lantern');
    expect(computeWinUnlock(state, ['unlock_hearth_lantern'], content)).toBeNull();
  });

  it('Phase E (Single Player): 1 chosen explorer only, Formation is OFF, revive objective never appears, and survive_round completes', () => {
    let sp = createGame({ seed: 'phase-e-solo-rules', explorerIds: ['dorvan'], singlePlayer: true, content });
    expect(sp.isSinglePlayer).toBe(true);
    expect(sp.explorers.length).toBe(1);
    expect(sp.explorers[0].id).toBe('dorvan');
    expect(sp.explorers[0].maxHealth).toBe(14);
    expect(sp.explorers[0].baseSpeed).toBe(2);
    expect(sp.explorers[0].hand.length).toBe(2);

    // Clear monsters & nest and run 12 rounds verifying revive_explorer NEVER appears and objectives never repeat (within 15-round solo limit!)
    sp.activeModifierId = null;
    sp.monsterNest = null;
    sp.monsters = [];
    let prevObj = sp.currentObjective!.id;
    expect(prevObj).not.toBe('revive_explorer');
    let sawSurviveComplete = false;
    for (let r = 0; r < 12; r++) {
      const res = endTurn(sp, content);
      if (res.events.some((e) => e.type === 'objective_completed' && e.data?.objectiveId === 'survive_round')) {
        sawSurviveComplete = true;
      }
      sp = res.state;
      expect(sp.currentObjective).not.toBeNull();
      expect(sp.currentObjective!.id).not.toBe('revive_explorer');
      expect(sp.currentObjective!.id).not.toBe(prevObj);
      prevObj = sp.currentObjective!.id;
    }
    expect(sawSurviveComplete).toBe(true);

    // Formation NEVER triggers in single player (even if attackedByThisRound had another id)
    sp.explorers[0].position = { x: 5, y: 5 };
    sp.explorers[0].usedBasicStrikeThisTurn = false;
    sp.monsters = [
      { id: 'sp_mob', defId: 'magma_brute', name: 'Magma Brute', biomeId: 'lava_depths', position: { x: 5, y: 4 }, health: 11, maxHealth: 11, attack: 4, damageTag: null, slowedNextTurn: 0, hidden: false, noiseTarget: null, attackedByThisRound: ['other_fake'] }
    ];
    const hit = basicStrike(sp, 'dorvan', { monsterId: 'sp_mob' }, content);
    expect(hit.ok).toBe(true);
    expect(hit.events.some((e) => e.type === 'formation_bonus')).toBe(false);
    expect(hit.state.monsters[0].health).toBe(10); // strictly 1 dmg, zero Formation bonus!

    // Single-player targeting always targets the sole explorer
    const spIntents = getMonsterIntents(hit.state, content);
    expect(spIntents[0].targetExplorerId).toBe('dorvan');
  });

  it('Overhaul Phases 1-3: Noémie solo kit, Kestrel Hunter Mark solo, Rest & Camp, Market, Shrines, Relic Choice, Ember Tide, and Monster Cap <= 4', () => {
    // 1. Noémie solo kit: Mend self-heals 3, Nature's Grace heals 2 + deals 1 adj dmg, Thornbark Strike deals 2 adj dmg
    let bState = createGame({ seed: 'oh-noemie-1', explorerIds: ['noemie'], singlePlayer: true, content });
    expect(bState.explorers[0].hand.map((c) => c.cardId).sort()).toEqual(['mend', 'natures_grace', 'thornbark_strike']);
    bState.explorers[0].position = { x: 5, y: 5 };
    bState.explorers[0].health = 7;
    bState.explorers[0].arcs = 10;
    bState.monsters = [
      { id: 'bm1', defId: 'frost_wolf', name: 'Frost Wolf', biomeId: 'frozen_span', position: { x: 5, y: 4 }, health: 6, maxHealth: 6, attack: 2, damageTag: null, slowedNextTurn: 0, hidden: false, noiseTarget: null, attackedByThisRound: [] }
    ];
    const mendId = bState.explorers[0].hand.find((c) => c.cardId === 'mend')!.instanceId;
    bState = playCard(bState, 'noemie', mendId, { explorerId: 'noemie' }, content).state;
    expect(bState.explorers[0].health).toBe(10); // self-healed +3 with no ally!

    const ngId = bState.explorers[0].hand.find((c) => c.cardId === 'natures_grace')!.instanceId;
    bState = playCard(bState, 'noemie', ngId, undefined, content).state;
    expect(bState.explorers[0].health).toBe(12); // healed +2
    expect(bState.monsters[0].health).toBe(5); // AND dealt 1 adj damage!

    const tbId = bState.explorers[0].hand.find((c) => c.cardId === 'thornbark_strike')!.instanceId;
    bState = playCard(bState, 'noemie', tbId, { monsterId: 'bm1' }, content).state;
    expect(bState.monsters[0].health).toBe(3); // Thornbark Strike dealt 2!

    // Kestrel solo: Hunter's Mark boosts Basic Attack by +2 (total 3 dmg!)
    let kState = createGame({ seed: 'oh-kestrel-1', explorerIds: ['kestrel'], singlePlayer: true, content });
    kState.explorers[0].position = { x: 5, y: 5 };
    kState.explorers[0].arcs = 5;
    kState.monsters = [
      { id: 'km1', defId: 'frost_wolf', name: 'Frost Wolf', biomeId: 'frozen_span', position: { x: 5, y: 4 }, health: 6, maxHealth: 6, attack: 2, damageTag: null, slowedNextTurn: 0, hidden: false, noiseTarget: null, attackedByThisRound: [] }
    ];
    const hmId = kState.explorers[0].hand.find((c) => c.cardId === 'hunters_mark')!.instanceId;
    kState = playCard(kState, 'kestrel', hmId, undefined, content).state;
    kState = basicStrike(kState, 'kestrel', { monsterId: 'km1' }, content).state;
    expect(kState.monsters[0].health).toBe(3); // 1 + 2 = 3 dmg!

    // 2. Rest (2 Arcs -> +2 HP, blocked next to enemy, once per turn) & Camp (+2 HP free at end of turn)
    let hState = createGame({ seed: 'oh-heal-1', explorerIds: ['aldric'], singlePlayer: true, content });
    hState.explorers[0].health = 6;
    hState.explorers[0].arcs = 5;
    hState.monsters = [
      { id: 'hm1', defId: 'frost_wolf', name: 'Frost Wolf', biomeId: 'frozen_span', position: { x: 5, y: 10 }, health: 6, maxHealth: 6, attack: 2, damageTag: null, slowedNextTurn: 0, hidden: false, noiseTarget: null, attackedByThisRound: [] }
    ];
    const blockedRest = restExplorer(hState, 'aldric', content);
    expect(blockedRest.ok).toBe(false);
    expect(blockedRest.error).toContain('enemy is adjacent');

    hState.monsters = [];
    const okRest = restExplorer(hState, 'aldric', content);
    expect(okRest.ok).toBe(true);
    expect(okRest.state.explorers[0].arcs).toBe(3);
    expect(okRest.state.explorers[0].health).toBe(8);
    expect(restExplorer(okRest.state, 'aldric', content).ok).toBe(false); // once per turn!

    // End turn on Camp heals +2 for free -> 10 HP
    const afterCampEnd = endTurn(okRest.state, content);
    expect(afterCampEnd.state.explorers[0].health).toBe(10);

    // 3. Market: revealed from start, >= 3 from Camp, purchase deducts Arcs & marks bought, refreshes every 3 rounds
    let mState = createGame({ seed: 'oh-market-1', explorerIds: ['aldric'], singlePlayer: true, content });
    const mTile = mState.tiles[coordKey(mState.marketPosition)];
    expect(mTile.feature).toBe('market');
    expect(mTile.revealed).toBe(true);
    expect(mTile.isBeastLair).toBe(false);
    expect(manhattanDistance(mState.marketPosition, mState.campPosition)).toBeGreaterThanOrEqual(3);
    expect(mState.monsters.some((m) => m.position.x === mTile.x && m.position.y === mTile.y)).toBe(false);
    expect(mState.marketStock.length).toBe(3);

    mState.explorers[0].position = { ...mState.marketPosition };
    mState.explorers[0].arcs = 10;
    const buyItem = mState.marketStock[0];
    const bought = buyMarketItem(mState, 'aldric', buyItem.itemId, content);
    expect(bought.ok).toBe(true);
    expect(bought.state.explorers[0].arcs).toBe(10 - buyItem.arcCost);
    expect(bought.state.marketStock[0].bought).toBe(true);
    expect(buyMarketItem(bought.state, 'aldric', mState.marketStock[1].itemId, content).ok).toBe(false); // once per turn!

    // Advance to Round 4 -> Market refreshes!
    let rState = bought.state;
    rState.monsters = [];
    rState = endTurn(rState, content).state; // R2
    rState = endTurn(rState, content).state; // R3
    rState = endTurn(rState, content).state; // R4 -> market refreshed!
    expect(rState.round).toBe(4);
    expect(rState.marketLastRefreshRound).toBe(4);
    expect(rState.marketStock.every((s) => !s.bought)).toBe(true);

    // 4. Shrine: one use per game, applies blessing (+2 perm Speed) when a shrine tile is present
    const shrineKey = coordKey({ x: 2, y: 2 });
    rState.tiles[shrineKey].feature = 'shrine';
    rState.tiles[shrineKey].shrineUsed = false;
    rState.explorers[0].position = { x: 2, y: 2 };
    const prevSpeed = rState.explorers[0].baseSpeed;
    const shr = useShrine(rState, 'aldric', 'swift_blessing', content);
    expect(shr.ok).toBe(true);
    expect(shr.state.explorers[0].baseSpeed).toBe(prevSpeed + 2);
    expect(shr.state.tiles[shrineKey].shrineUsed).toBe(true);
    expect(useShrine(shr.state, 'aldric', 'vitality_blessing', content).ok).toBe(false); // once per game!

    // 5. Relic Choice: 2 cards offered, 1 kept, 1 stays in pool
    let rcState = createGame({ seed: 'oh-relic-1', explorerIds: ['aldric'], singlePlayer: true, content });
    rcState.pendingRelicChoice = { explorerId: 'aldric', cardIds: ['heavy_strike', 'bow_shot'] };
    const picked = chooseRelicCard(rcState, 'aldric', 'heavy_strike', content);
    expect(picked.ok).toBe(true);
    expect(picked.state.pendingRelicChoice).toBeNull();
    expect(picked.state.explorers[0].earnedCardIds).toEqual(['heavy_strike']);
    expect(picked.state.explorers[0].earnedCardIds).not.toContain('bow_shot');

    // 6. Ember Tide: warns on Round 2, turns warned edge tile to lava on Round 3, deals 1 dmg to standing monster
    let tideState = createGame({ seed: 'oh-tide-1', explorerIds: ['aldric'], singlePlayer: true, content });
    tideState.monsters = [];
    expect(tideState.emberTideWarningCoord).toBeNull();
    tideState = endTurn(tideState, content).state; // Round 2 -> warns!
    expect(tideState.round).toBe(2);
    expect(tideState.emberTideWarningCoord).not.toBeNull();
    const warned = { ...tideState.emberTideWarningCoord! };
    tideState = endTurn(tideState, content).state; // Round 3 -> turns to lava!
    expect(tideState.round).toBe(3);
    expect(tideState.tiles[coordKey(warned)].feature).toBe('lava');
    expect(tideState.tiles[coordKey(warned)].isEmberTideLava).toBe(true);

    // 7. Monster cap: never > 4 on the map at once
    const capState = createGame({ seed: 'oh-cap-1', explorerIds: ['aldric'], singlePlayer: true, content });
    expect(capState.monsters.length).toBeLessThanOrEqual(4);
    expect(capState.monsters.filter((m) => !m.hidden).length).toBe(2);
  });

  it('Overhaul Phase 4: Companion Pet (1 per run, follows, +1 Shield, Rest/Mend revive, 3-objective 2nd ability), Gear Slots (4-card limit), and Scars (floor 6 HP)', () => {
    // 1. Companion Pet via Pet Den (4 Arcs) — only 1 per run
    let state = createGame({ seed: 'oh-phase4-1', explorerIds: ['noemie'], singlePlayer: true, content });
    state.monsters = [];
    state.explorers[0].position = { ...state.petDenPosition };
    state.explorers[0].arcs = 10;
    const boughtPet = adoptPetAtDen(state, 'noemie', content);
    expect(boughtPet.ok).toBe(true);
    state = boughtPet.state;
    expect(state.pet).not.toBeNull();
    expect(state.pet!.name).toBe('Ember Pup');
    expect(state.pet!.health).toBe(4);
    expect(state.pet!.knockedOut).toBe(false);
    expect(state.explorers[0].arcs).toBe(6);
    expect(adoptPetAtDen(state, 'noemie', content).ok).toBe(false); // strictly 1 pet per run!

    // Pet follows explorer onto previous tile and grants +1 Shield at start of turn
    const prevPos = { ...state.explorers[0].position };
    const nextCoord = { x: prevPos.x, y: prevPos.y > 0 ? prevPos.y - 1 : prevPos.y + 1 };
    const nextTile = state.tiles[coordKey(nextCoord)];
    nextTile.height = state.tiles[coordKey(prevPos)].height;
    nextTile.obstacle = null;
    nextTile.revealed = true;
    nextTile.entered = true;
    state.explorers[0].speedRemaining = 3;
    const moved = moveExplorer(state, 'noemie', nextCoord, content);
    expect(moved.ok).toBe(true);
    state = moved.state;
    expect(state.pet!.position).toEqual(prevPos);

    state.explorers[0].shield = 0;
    const turnWithPet = startTurn(state, content);
    expect(turnWithPet.state.explorers[0].shield).toBe(1); // Ward Howl (+1 Shield)

    // Pet KO -> revived by Rest (2 HP) and Mend (3 HP)
    state = turnWithPet.state;
    state.pet!.health = 0;
    state.pet!.knockedOut = true;
    state.explorers[0].arcs = 8;
    state.explorers[0].usedRestThisTurn = false;
    const restRev = restExplorer(state, 'noemie', content);
    expect(restRev.ok).toBe(true);
    expect(restRev.state.pet!.knockedOut).toBe(false);
    expect(restRev.state.pet!.health).toBe(2);

    // Mend revives pet to 3 HP when pet is KO'd
    state = restRev.state;
    state.pet!.health = 0;
    state.pet!.knockedOut = true;
    const mendInst = state.explorers[0].hand.find((c) => c.cardId === 'mend')!;
    const mendRev = playCard(state, 'noemie', mendInst.instanceId, { explorerId: 'noemie' }, content);
    expect(mendRev.ok).toBe(true);
    expect(mendRev.state.pet!.knockedOut).toBe(false);
    expect(mendRev.state.pet!.health).toBe(3);

    // Completing 3 objectives while pet is alive unlocks 2nd ability (+1 attack dmg)
    state = mendRev.state;
    state.pet!.objectivesCompletedWithPet = 2;
    state.currentObjective = {
      id: 'defeat_small_monster',
      name: 'Hunt the Hollow',
      description: 'Defeat one small monster.',
      rewardArcs: 1,
      completed: false,
      completedByExplorerId: null
    };
    state.explorers[0].position = { x: 5, y: 5 };
    state.explorers[0].usedBasicStrikeThisTurn = false;
    state.monsters = [
      { id: 'pet_m1', defId: 'ember_imp', name: 'Ember Imp', biomeId: 'lava_depths', position: { x: 5, y: 4 }, health: 1, maxHealth: 4, attack: 2, damageTag: 'Fire', slowedNextTurn: 0, hidden: false, noiseTarget: null, attackedByThisRound: [] },
      { id: 'pet_m2', defId: 'frost_wolf', name: 'Frost Wolf', biomeId: 'frozen_span', position: { x: 5, y: 6 }, health: 6, maxHealth: 6, attack: 2, damageTag: null, slowedNextTurn: 0, hidden: false, noiseTarget: null, attackedByThisRound: [] }
    ];
    const objKill = basicStrike(state, 'noemie', { monsterId: 'pet_m1' }, content);
    expect(objKill.ok).toBe(true);
    expect(objKill.state.pet!.objectivesCompletedWithPet).toBe(3);
    expect(objKill.state.pet!.secondAbilityUnlocked).toBe(true);

    // With Ember Fang unlocked, Basic Strike deals 1 + 1 = 2 damage!
    objKill.state.explorers[0].usedBasicStrikeThisTurn = false;
    const fangHit = basicStrike(objKill.state, 'noemie', { monsterId: 'pet_m2' }, content);
    expect(fangHit.state.monsters.find((m) => m.id === 'pet_m2')!.health).toBe(4); // 6 - 2 = 4!

    // 2. Gear Slots: weapon (+1 dmg), charm (+1 Shield), counts toward 4-card limit, unequip restores to discard
    let gState = createGame({ seed: 'oh-gear-1', explorerIds: ['aldric'], singlePlayer: true, content });
    gState.monsters = [
      { id: 'gm1', defId: 'frost_wolf', name: 'Frost Wolf', biomeId: 'frozen_span', position: { x: 5, y: 4 }, health: 6, maxHealth: 6, attack: 2, damageTag: null, slowedNextTurn: 0, hidden: false, noiseTarget: null, attackedByThisRound: [] }
    ];
    gState.explorers[0].position = { x: 5, y: 5 };
    gState.explorers[0].earnedCardIds = ['heavy_strike', 'shield', 'rally', 'heal'];
    gState.explorers[0].hand.push(
      { instanceId: 'eq_hs', cardId: 'heavy_strike' },
      { instanceId: 'eq_sh', cardId: 'shield' }
    );
    const eqW = equipEarnedCard(gState, 'aldric', 'heavy_strike', 'weapon', content);
    expect(eqW.ok).toBe(true);
    expect(eqW.state.explorers[0].weaponSlot).toBe('heavy_strike');
    expect(eqW.state.explorers[0].hand.some((c) => c.cardId === 'heavy_strike')).toBe(false);
    expect(eqW.state.explorers[0].earnedCardIds.length).toBe(4); // still counts toward 4-card limit!

    const eqC = equipEarnedCard(eqW.state, 'aldric', 'shield', 'charm', content);
    expect(eqC.ok).toBe(true);
    expect(eqC.state.explorers[0].charmSlot).toBe('shield');

    // Weapon slot adds +1 to Basic Attack (2 dmg total)
    const wHit = basicStrike(eqC.state, 'aldric', { monsterId: 'gm1' }, content);
    expect(wHit.state.monsters[0].health).toBe(4);

    // Charm slot adds +1 Shield at start of turn
    wHit.state.explorers[0].shield = 0;
    const cTurn = startTurn(wHit.state, content);
    expect(cTurn.state.explorers[0].shield).toBe(1);

    // Unequip returns card to discard pile
    const unEq = unequipGearSlot(cTurn.state, 'aldric', 'weapon', content);
    expect(unEq.ok).toBe(true);
    expect(unEq.state.explorers[0].weaponSlot).toBeNull();
    expect(unEq.state.explorers[0].discard.some((c) => c.cardId === 'heavy_strike')).toBe(true);

    // 3. Scars: Beast dealing >= 6 damage lowers maxHealth by 1, floor is 6; shielded hit (< 6) causes NO scar
    let sState = createGame({ seed: 'oh-scars-1', explorerIds: ['aldric'], singlePlayer: true, content });
    sState.monsters = [];
    sState.explorers[0].position = { x: 5, y: 5 };
    sState.beast.awakened = true;
    sState.beast.position = { x: 5, y: 4 };
    sState.beast.health = 40;

    // Shielded hit: 6 - 2 = 4 dmg -> NO scar!
    sState.explorers[0].health = 12;
    sState.explorers[0].shield = 2;
    const shieldedHit = runBeastTurn(sState, content);
    expect(shieldedHit.state.explorers[0].scars).toBe(0);
    expect(shieldedHit.state.explorers[0].maxHealth).toBe(12);

    // Unshielded hits: 6 dmg each -> lowers maxHealth 12 -> 11 -> ... -> 6, and NEVER below 6!
    let cur = shieldedHit.state;
    for (let i = 0; i < 8; i++) {
      cur.explorers[0].health = 12;
      cur.explorers[0].shield = 0;
      cur.explorers[0].knockedOut = false;
      cur.beast.position = { x: 5, y: 4 };
      cur = runBeastTurn(cur, content).state;
    }
    expect(cur.explorers[0].scars).toBe(8);
    expect(cur.explorers[0].maxHealth).toBe(6); // floor 6 strictly enforced!
    expect(cur.explorers[0].health).toBeLessThanOrEqual(6);
  });

  it('Stage 1 Rebuild: Thornbark Strike reach (range 2, blocked by middle obstacle), Threat Rings, Frost Wolf moves 2, Compass, 15-round solo limit, and Beast +1 dmg after Round 15', () => {
    // 1. Thornbark Strike hits 2 tiles away in a straight line and is BLOCKED by a middle obstacle!
    let st = createGame({ seed: 's1-reach', explorerIds: ['noemie'], singlePlayer: true, content });
    for (let y = 3; y <= 7; y++) {
      const t = st.tiles[coordKey({ x: 5, y })];
      t.height = 0;
      t.obstacle = null;
      t.monument = null;
      t.feature = null;
      t.revealed = true;
    }
    st.explorers[0].position = { x: 5, y: 6 };
    st.explorers[0].arcs = 5;
    st.monsters = [
      { id: 'rm1', defId: 'frost_wolf', name: 'Frost Wolf', biomeId: 'frozen_span', position: { x: 5, y: 4 }, health: 6, maxHealth: 6, attack: 2, damageTag: null, slowedNextTurn: 0, hidden: false, noiseTarget: null, attackedByThisRound: [] }
    ];
    const tb = st.explorers[0].hand.find((c) => c.cardId === 'thornbark_strike')!;
    // Open middle tile (5,5) -> hits at range 2!
    const okHit = playCard(st, 'noemie', tb.instanceId, { monsterId: 'rm1' }, content);
    expect(okHit.ok).toBe(true);
    expect(okHit.state.monsters[0].health).toBe(4);

    // Blocked middle tile (5,5) -> REJECTED!
    okHit.state.tiles[coordKey({ x: 5, y: 5 })].obstacle = 'stone_wall';
    const blkHit = playCard(okHit.state, 'noemie', tb.instanceId, { monsterId: 'rm1' }, content);
    expect(blkHit.ok).toBe(false);
    expect(blkHit.error).toContain('blocked');

    // 2. Frost Wolf moves 2 tiles and Threat Rings match reachable tiles (never entering structures!)
    const wolfState = createGame({ seed: 's1-wolf', explorerIds: ['aldric'], singlePlayer: true, content });
    for (const t of Object.values(wolfState.tiles)) {
      t.height = 0;
      t.obstacle = null;
      t.feature = null;
      t.isCamp = false;
    }
    wolfState.tiles[coordKey({ x: 5, y: 6 })].feature = 'market'; // structure blocks monster entry!
    wolfState.monsters = [
      { id: 'fw1', defId: 'frost_wolf', name: 'Frost Wolf', biomeId: 'frozen_span', position: { x: 5, y: 5 }, health: 6, maxHealth: 6, attack: 2, damageTag: null, slowedNextTurn: 0, hidden: false, noiseTarget: null, attackedByThisRound: [] }
    ];
    const threats = getMonsterThreatTiles(wolfState, content);
    expect(threats.has(coordKey({ x: 5, y: 3 }))).toBe(true); // 2 steps north!
    expect(threats.has(coordKey({ x: 5, y: 7 }))).toBe(false); // blocked from stepping through Market!

    // 3. Compass points toward Beast lair general direction without exposing exact tile
    const comp = getLairCompassDirection(wolfState);
    expect(['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW', 'HERE']).toContain(comp.label);

    // 4. Single-player run ends in Defeat when Round 15 finishes with Beast alive
    let r15 = createGame({ seed: 's1-r15', explorerIds: ['aldric'], singlePlayer: true, content });
    r15.monsters = [];
    r15.round = 15;
    const ended15 = endTurn(r15, content);
    expect(ended15.state.status).toBe('lost');

    // 5. After Round 15 (multiplayer/endless Beast combat), Beast gains +1 damage each round!
    const enrage = createGame({ seed: 's1-enrage', explorerIds: ['aldric', 'dorvan'], singlePlayer: false, content });
    enrage.monsters = [];
    enrage.round = 17; // +2 enrage dmg -> 6 + 2 = 8 dmg!
    enrage.beast.awakened = true;
    enrage.beast.position = { x: 5, y: 4 };
    enrage.explorers[0].position = { x: 5, y: 5 };
    enrage.explorers[0].health = 12;
    enrage.explorers[0].shield = 0;
    const tele17 = runBeastTurn(enrage, content);
    expect(tele17.state.beast.telegraphedDamage).toBe(8);
    const hit17 = runBeastTurn(tele17.state, content);
    expect(hit17.state.explorers[0].health).toBe(4); // 12 - 8 = 4!
  });

  it('Stage 2 Structures & Upgrades: all 5 visible at start (never on lair/monster), Market 3-Arc upgrade once/card (+1 power/+1 range), Healing Spring (2 Arcs/+4 HP once/turn), Pet Den (4 Arcs), Watchtower (3-tile reveal)', () => {
    let st = createGame({ seed: 's2-struct-1', explorerIds: ['aldric'], singlePlayer: true, content });

    // All 5 structures visible at start, distinct, never on Beast lair or monsters
    const structCoords = [
      st.campPosition,
      st.marketPosition,
      st.healingSpringPosition,
      st.petDenPosition,
      st.watchtowerPosition
    ];
    expect(new Set(structCoords.map(coordKey)).size).toBe(5);
    for (const sc of structCoords) {
      const t = st.tiles[coordKey(sc)];
      expect(t.revealed).toBe(true);
      expect(t.isBeastLair).toBe(false);
      expect(st.monsters.some((m) => m.position.x === sc.x && m.position.y === sc.y)).toBe(false);
    }

    // Market card upgrade: +1 power on Shield Bash (3 Arcs, once per card!)
    st.explorers[0].position = { ...st.marketPosition };
    st.explorers[0].arcs = 10;
    const upg1 = upgradeCardAtMarket(st, 'aldric', 'shield_bash', 'power', content);
    expect(upg1.ok).toBe(true);
    expect(upg1.state.explorers[0].arcs).toBe(7);
    expect(upg1.state.explorers[0].cardUpgrades.shield_bash).toEqual({ powerBonus: 1, rangeBonus: 0 });
    // Cannot upgrade same card twice!
    expect(upgradeCardAtMarket(upg1.state, 'aldric', 'shield_bash', 'range', content).ok).toBe(false);

    // Verify +1 power applies in combat (Shield Bash deals 2 + 1 = 3 damage!)
    st = upg1.state;
    st.explorers[0].position = { x: 5, y: 5 };
    st.monsters = [
      { id: 'u_mob', defId: 'frost_wolf', name: 'Frost Wolf', biomeId: 'frozen_span', position: { x: 5, y: 4 }, health: 6, maxHealth: 6, attack: 2, damageTag: null, slowedNextTurn: 0, hidden: false, noiseTarget: null, attackedByThisRound: [] }
    ];
    const sbInst = st.explorers[0].hand.find((c) => c.cardId === 'shield_bash')!;
    const hitUpg = playCard(st, 'aldric', sbInst.instanceId, { monsterId: 'u_mob' }, content);
    expect(hitUpg.ok).toBe(true);
    expect(hitUpg.state.monsters[0].health).toBe(3); // 6 - 3 = 3!

    // Healing Spring: 2 Arcs -> heal 4 HP, once per turn
    st = hitUpg.state;
    st.explorers[0].position = { ...st.healingSpringPosition };
    st.explorers[0].health = 5;
    st.explorers[0].arcs = 6;
    const sp1 = useHealingSpring(st, 'aldric', content);
    expect(sp1.ok).toBe(true);
    expect(sp1.state.explorers[0].arcs).toBe(4);
    expect(sp1.state.explorers[0].health).toBe(9);
    expect(useHealingSpring(sp1.state, 'aldric', content).ok).toBe(false); // once per turn!

    // Watchtower: reveals every tile within 3 tiles permanently!
    st = sp1.state;
    st.explorers[0].position = { ...st.watchtowerPosition };
    const wt = activateWatchtower(st, 'aldric', content);
    expect(wt.ok).toBe(true);
    expect(wt.state.watchtowerActivated).toBe(true);
    for (const t of Object.values(wt.state.tiles)) {
      if (manhattanDistance(t, wt.state.watchtowerPosition) <= 3) {
        expect(t.revealed).toBe(true);
      }
    }
  });
});
