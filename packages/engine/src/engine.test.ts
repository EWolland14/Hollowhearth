import { describe, expect, it } from 'vitest';
import {
  basicStrike,
  coordKey,
  createGame,
  endTurn,
  getActiveExplorer,
  getEffectiveDiscoveryTable,
  getExplorerEffectiveSpeed,
  loadContent,
  moveExplorer,
  playCard,
  resolveDiscovery,
  runBeastTurn,
  runMonstersTurn,
  startTurn,
  validateAndBuildContent
} from './index.js';
import type { DiscoveryId } from './types.js';

describe('Hollowhearth Milestone M1: Rules Engine & Content Validation', () => {
  const content = loadContent();

  it('Content schema validation succeeds on /content and fails on broken content', () => {
    expect(content.lists.biomes.length).toBe(4);
    expect(content.lists.explorers.length).toBe(6);
    expect(content.lists.monsters.length).toBe(8);
    expect(content.lists.reusableCards.length).toBe(12);
    expect(content.lists.earnedCards.length).toBe(13);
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
        discovery: [{ id: 'empty', name: 'Empty', weight: 50 }],
        beast: content.beast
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
        beast: content.beast
      })
    ).toThrow(/reusableCardId/i);
  });

  it('All 6 explorers have exact starting stats from /content and Health never exceeds Max Health', () => {
    const expected: Record<string, { hp: number; spd: number; arcs: number }> = {
      aldric: { hp: 12, spd: 2, arcs: 3 },
      kestrel: { hp: 10, spd: 3, arcs: 2 },
      seraphine: { hp: 11, spd: 2, arcs: 3 },
      brenna: { hp: 13, spd: 2, arcs: 4 },
      dorvan: { hp: 14, spd: 2, arcs: 2 },
      corin: { hp: 10, spd: 3, arcs: 3 }
    };

    // Check first 4 explorers (note: active explorer 0 gains +1 Arc on Turn 1 startTurn)
    const g1 = createGame({ seed: 'stats-1', explorerIds: ['aldric', 'kestrel', 'seraphine', 'brenna'], content });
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

    // Check Dorvan and Corin
    const g2 = createGame({ seed: 'stats-2', explorerIds: ['dorvan', 'corin'], content });
    expect(g2.explorers[0].health).toBe(expected.dorvan.hp);
    expect(g2.explorers[0].baseSpeed).toBe(expected.dorvan.spd);
    expect(g2.explorers[0].arcs).toBe(expected.dorvan.arcs + 1);
    expect(g2.explorers[1].health).toBe(expected.corin.hp);
    expect(g2.explorers[1].baseSpeed).toBe(expected.corin.spd);
    expect(g2.explorers[1].arcs).toBe(expected.corin.arcs);

    // Health cannot exceed Max Health even when healed at full HP
    g1.explorers[0].arcs = 5;
    g1.explorers[0].hand = [{ instanceId: 'c_heal', cardId: 'heal' }];
    const healRes = playCard(g1, 'aldric', 'c_heal', { explorerId: 'aldric' }, content);
    expect(healRes.ok).toBe(true);
    expect(healRes.state.explorers[0].health).toBe(expected.aldric.hp);
  });

  it('Height rules: uphill +1 extra Speed, downhill free, 2-level cliff blocked, ramp allowed, high-ground reveals neighbors', () => {
    let state = createGame({ seed: 'height-rules', explorerIds: ['kestrel', 'aldric'], content });
    // Clear tiles around (4,9) -> (4,8) -> (4,7) -> (4,6) -> (5,6)
    const setTile = (x: number, y: number, patch: Partial<(typeof state.tiles)[string]>) => {
      const t = state.tiles[coordKey({ x, y })];
      Object.assign(t, { revealed: true, entered: true, obstacle: null, feature: null, crossing: null, isBeastLair: false }, patch);
    };

    setTile(4, 9, { height: 0 });
    setTile(4, 8, { height: 1 }); // uphill (+1 extra => cost 2)
    setTile(4, 7, { height: 0 }); // downhill (0 extra => cost 1)
    setTile(4, 6, { height: 2 }); // 2-level cliff from (4,7) -> BLOCKED!
    setTile(5, 7, { height: 2, crossing: 'ramp' }); // ramp bridges 0 -> 2!
    // Keep neighbors of (5,7) face-down to verify high-ground Explore reveal
    state.tiles[coordKey({ x: 6, y: 7 })].revealed = false;
    state.tiles[coordKey({ x: 5, y: 6 })].revealed = false;

    // Kestrel starts with Speed 3
    expect(getActiveExplorer(state).speedRemaining).toBe(3);

    // Diagonal rejected
    expect(moveExplorer(state, 'kestrel', { x: 5, y: 8 }, content).ok).toBe(false);

    // Uphill (4,9 h=0 -> 4,8 h=1) costs 2 Speed -> 1 remaining
    const up = moveExplorer(state, 'kestrel', { x: 4, y: 8 }, content);
    expect(up.ok).toBe(true);
    state = up.state;
    expect(getActiveExplorer(state).speedRemaining).toBe(1);

    // Downhill (4,8 h=1 -> 4,7 h=0) costs 1 Speed (0 extra height cost) -> 0 remaining
    const down = moveExplorer(state, 'kestrel', { x: 4, y: 7 }, content);
    expect(down.ok).toBe(true);
    state = down.state;
    expect(getActiveExplorer(state).speedRemaining).toBe(0);

    // Restore Speed to test cliff vs ramp
    state.explorers[0].speedRemaining = 3;
    // 2-level cliff (4,7 h=0 -> 4,6 h=2) without ramp is BLOCKED
    expect(moveExplorer(state, 'kestrel', { x: 4, y: 6 }, content).ok).toBe(false);

    // Ramp tile (4,7 h=0 -> 5,7 h=2 with ramp) is ALLOWED and reveals surrounding face-down tiles!
    const rampMove = moveExplorer(state, 'kestrel', { x: 5, y: 7 }, content);
    expect(rampMove.ok).toBe(true);
    state = rampMove.state;
    expect(state.tiles[coordKey({ x: 6, y: 7 })].revealed).toBe(true);
    expect(state.tiles[coordKey({ x: 5, y: 6 })].revealed).toBe(true);
  });

  it('Bow Shot high-ground +1 range, blocked LOS behind higher tile & walls/tall trees, and NOT blocked by Monuments', () => {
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
      { instanceId: 'b3', cardId: 'bow_shot' },
      { instanceId: 'b4', cardId: 'bow_shot' }
    ];
    state.monsters = [
      { id: 'm1', defId: 'frost_wolf', name: 'Frost Wolf', biomeId: 'frozen_span', position: { x: 4, y: 5 }, health: 6, maxHealth: 6, attack: 2, damageTag: null, slowedNextTurn: 0 }
    ];

    // Distance 4 from height 0 -> out of base Bow Shot range (3)
    expect(playCard(state, 'aldric', 'b1', { monsterId: 'm1' }, content).ok).toBe(false);

    // Place Aldric on high ground (height 2) -> Bow Shot gains +1 range (4) -> HITS!
    state.tiles[coordKey({ x: 4, y: 9 })].height = 2;
    const highShot = playCard(state, 'aldric', 'b1', { monsterId: 'm1' }, content);
    expect(highShot.ok).toBe(true);
    state = highShot.state;
    expect(state.monsters[0].health).toBe(3);

    // Low tile (4,5 h=0) directly behind a higher tile (4,7 h=1) -> BLOCKED!
    state.tiles[coordKey({ x: 4, y: 7 })].height = 1;
    expect(playCard(state, 'aldric', 'b2', { monsterId: 'm1' }, content).ok).toBe(false);
    state.tiles[coordKey({ x: 4, y: 7 })].height = 0;

    // Tall tree / rock wall on (4,7) blocks Bow Shot
    state.tiles[coordKey({ x: 4, y: 7 })].obstacle = 'tall_tree';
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
    expect(throughMonument.state.monsters.length).toBe(0); // killed!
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

  it('Discovery outcomes are deterministic from seed and Sunken Ruins applies 3x Relic and 2x Trap re-normalized to 100%', () => {
    const baseTable = getEffectiveDiscoveryTable('frozen_span', content);
    expect(baseTable.reduce((s, d) => s + d.weight, 0)).toBeCloseTo(100, 6);

    const sunkenTable = getEffectiveDiscoveryTable('sunken_ruins', content);
    expect(sunkenTable.reduce((s, d) => s + d.weight, 0)).toBeCloseTo(100, 6);
    expect(sunkenTable.find((d) => d.id === 'relic')!.weight).toBe(15); // 3 * 5
    expect(sunkenTable.find((d) => d.id === 'trap')!.weight).toBe(10); // 2 * 5

    // Fixed seed reproducibility
    const s1 = createGame({ seed: 'disc-fixed', explorerIds: ['aldric', 'kestrel'], content });
    const s2 = createGame({ seed: 'disc-fixed', explorerIds: ['aldric', 'kestrel'], content });
    const r1 = moveExplorer(s1, 'aldric', { x: 4, y: 8 }, content);
    const r2 = moveExplorer(s2, 'aldric', { x: 4, y: 8 }, content);
    expect(r1.state.tiles[coordKey({ x: 4, y: 8 })].discoveryOutcome).toBe(
      r2.state.tiles[coordKey({ x: 4, y: 8 })].discoveryOutcome
    );

    // Statistical verification of Sunken Ruins boosted Relic (~15%) and Trap (~10%)
    const probe = createGame({ seed: 'sunken-stat', explorerIds: ['aldric', 'kestrel'], content });
    const tk = coordKey({ x: 1, y: 1 });
    probe.tiles[tk].biome = 'sunken_ruins';
    probe.tiles[tk].isBeastLair = false;
    probe.tiles[tk].isCamp = false;
    const counts: Record<DiscoveryId, number> = { empty: 0, monster: 0, arc_cache: 0, healing_herb: 0, relic: 0, trap: 0 };
    for (let i = 0; i < 2000; i++) {
      probe.explorers[0].health = 12;
      probe.explorers[0].arcs = 0;
      probe.monsters = [];
      resolveDiscovery(probe, probe.explorers[0], tk, content, []);
      counts[probe.tiles[tk].discoveryOutcome as DiscoveryId] += 1;
    }
    expect(counts.relic).toBeGreaterThan(220); // ~15% = 300
    expect(counts.trap).toBeGreaterThan(140); // ~10% = 200
  });

  it('All 6 signature cards, card costs, Relics, and zero Arcs from monster kills work cleanly', () => {
    // Aldric Shield Bash (1 Arc: 2 dmg + 2 Shield) & Seraphine Twin Strike (2 Arcs: 2x2) & Dorvan Stone Strike (2 Arcs: 4 dmg + push)
    let s1 = createGame({ seed: 'sigs-1', explorerIds: ['aldric', 'seraphine', 'dorvan', 'brenna'], content });
    for (const c of [{ x: 4, y: 8 }, { x: 4, y: 7 }, { x: 5, y: 9 }]) {
      s1.tiles[coordKey(c)].revealed = true;
      s1.tiles[coordKey(c)].obstacle = null;
      s1.tiles[coordKey(c)].height = 0;
    }
    s1.monsters = [
      { id: 'm1', defId: 'magma_brute', name: 'Magma Brute', biomeId: 'lava_depths', position: { x: 4, y: 8 }, health: 11, maxHealth: 11, attack: 4, damageTag: null, slowedNextTurn: 0 }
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

    // Seraphine Twin Strike (2 Arcs: 2x2 = 4 dmg -> 5 HP left)
    s1.activeExplorerIndex = 1;
    s1.explorers[1].arcs = 2;
    s1.explorers[1].hand = [{ instanceId: 'ts', cardId: 'twin_strike' }];
    const tsRes = playCard(s1, 'seraphine', 'ts', { monsterId: 'm1' }, content);
    expect(tsRes.ok).toBe(true);
    s1 = tsRes.state;
    expect(s1.monsters[0].health).toBe(5);

    // Dorvan Stone Strike (2 Arcs: 4 dmg -> 1 HP left AND pushes Brute from (4,8) to (4,7)!)
    s1.activeExplorerIndex = 2;
    s1.explorers[2].arcs = 2;
    s1.explorers[2].hand = [{ instanceId: 'ss', cardId: 'stone_strike' }];
    const ssRes = playCard(s1, 'dorvan', 'ss', { monsterId: 'm1' }, content);
    expect(ssRes.ok).toBe(true);
    s1 = ssRes.state;
    expect(s1.monsters[0].health).toBe(1);
    expect(s1.monsters[0].position).toEqual({ x: 4, y: 7 });

    // Killing a monster with Basic Strike grants ZERO Arcs!
    s1.explorers[2].position = { x: 4, y: 8 };
    const arcsBeforeKill = s1.explorers[2].arcs;
    const killRes = basicStrike(s1, 'dorvan', { monsterId: 'm1' }, content);
    expect(killRes.ok).toBe(true);
    expect(killRes.state.monsters.length).toBe(0);
    expect(killRes.state.explorers[2].arcs).toBe(arcsBeforeKill);

    // Brenna Mend heals adjacent injured explorer for 3
    s1 = killRes.state;
    s1.activeExplorerIndex = 3;
    s1.explorers[0].health = 6;
    s1.explorers[3].arcs = 2;
    s1.explorers[3].hand = [{ instanceId: 'md', cardId: 'mend' }];
    const mendRes = playCard(s1, 'brenna', 'md', { explorerId: 'aldric' }, content);
    expect(mendRes.ok).toBe(true);
    expect(mendRes.state.explorers[0].health).toBe(9);

    // Corin Piercing Shot (2 Arcs: range 4 for 4 dmg, +1 with Long Bow relic -> range 5!)
    let s2 = createGame({ seed: 'sigs-2', explorerIds: ['corin', 'kestrel'], content });
    for (let y = 4; y <= 9; y++) {
      s2.tiles[coordKey({ x: 4, y })].height = 0;
      s2.tiles[coordKey({ x: 4, y })].obstacle = null;
    }
    s2.explorers[0].arcs = 5;
    s2.explorers[0].hand = [{ instanceId: 'ps', cardId: 'piercing_shot' }];
    s2.monsters = [
      { id: 'm_far', defId: 'frost_wolf', name: 'Frost Wolf', biomeId: 'frozen_span', position: { x: 4, y: 4 }, health: 6, maxHealth: 6, attack: 2, damageTag: null, slowedNextTurn: 0 }
    ];
    // Distance 5 fails without Long Bow or high ground
    expect(playCard(s2, 'corin', 'ps', { monsterId: 'm_far' }, content).ok).toBe(false);
    // With Long Bow relic -> range 5 succeeds and deals 4 dmg!
    s2.explorers[0].relics.push('long_bow');
    const psRes = playCard(s2, 'corin', 'ps', { monsterId: 'm_far' }, content);
    expect(psRes.ok).toBe(true);
    expect(psRes.state.monsters[0].health).toBe(2);

    // Verify Sharpened Edge (+1 Heavy Strike), Warm Cloak (+2 Shield), Herbal Pouch (+2 Heal), Lucky Coin (+1 Arc at turn start)
    s2.explorers[0].relics.push('sharpened_edge', 'warm_cloak', 'herbal_pouch', 'lucky_coin');
    s2.explorers[0].arcs = 1;
    const coinTurn = startTurn(s2, content);
    expect(coinTurn.state.explorers[0].arcs).toBe(3); // 1 + 1 base + 1 Lucky Coin
    s2 = coinTurn.state;
    s2.explorers[0].arcs = 10;
    s2.explorers[0].health = 4;
    s2.explorers[0].hand = [
      { instanceId: 'hs1', cardId: 'heavy_strike' },
      { instanceId: 'sh1', cardId: 'shield' },
      { instanceId: 'hl1', cardId: 'heal' }
    ];
    s2.monsters = [
      { id: 'm_adj', defId: 'magma_brute', name: 'Magma Brute', biomeId: 'lava_depths', position: { x: 4, y: 8 }, health: 11, maxHealth: 11, attack: 4, damageTag: null, slowedNextTurn: 0 }
    ];
    s2 = playCard(s2, 'corin', 'hs1', { monsterId: 'm_adj' }, content).state;
    expect(s2.monsters[0].health).toBe(4); // 11 - (6 + 1 Sharpened Edge)
    s2 = playCard(s2, 'corin', 'sh1', undefined, content).state;
    expect(s2.explorers[0].shield).toBe(6); // 4 + 2 Warm Cloak
    s2 = playCard(s2, 'corin', 'hl1', { explorerId: 'corin' }, content).state;
    expect(s2.explorers[0].health).toBe(10); // 4 + (4 + 2 Herbal Pouch) = 10
  });

  it('Speed Overrides: Speed Tonic (+1 this turn only), Quick Step + Speed Tonic stack, Swift Boots permanent, Ranger\'s Trail (Corin only), Speed >= 1 under slow + web', () => {
    let state = createGame({ seed: 'speed-overrides', explorerIds: ['kestrel', 'corin'], content });
    // Ensure tiles near Camp are non-Overgrown first
    for (const c of [{ x: 3, y: 9 }, { x: 5, y: 9 }, { x: 4, y: 8 }]) {
      state.tiles[coordKey(c)].biome = 'sunken_ruins';
    }

    // 1. Speed Tonic adds +1 Speed for this turn only, and stacks with Quick Step (+2) -> +3 total!
    state.explorers[0].arcs = 5;
    state.explorers[0].hand = [
      { instanceId: 'st1', cardId: 'speed_tonic' },
      { instanceId: 'qs1', cardId: 'quick_step' }
    ];
    expect(state.explorers[0].speedRemaining).toBe(3); // Kestrel base 3
    state = playCard(state, 'kestrel', 'st1', undefined, content).state;
    expect(state.explorers[0].speedRemaining).toBe(4);
    state = playCard(state, 'kestrel', 'qs1', undefined, content).state;
    expect(state.explorers[0].speedRemaining).toBe(6); // 3 + 1 + 2 stacked!

    // End Kestrel's turn -> temp speed bonuses removed on next turn
    state = endTurn(state, content).state; // now Corin
    state = endTurn(state, content).state; // back to Kestrel (Round 2)
    expect(state.explorers[0].tempSpeedBonusThisTurn).toBe(0);
    expect(state.explorers[0].speedRemaining).toBe(3);

    // 2. Swift Boots adds +1 Speed permanently and persists across turns
    state.explorers[0].relics.push('swift_boots');
    state = endTurn(state, content).state; // Corin
    state = endTurn(state, content).state; // Kestrel Round 3
    expect(state.explorers[0].speedRemaining).toBe(4); // 3 + 1 permanent Swift Boots
    state = endTurn(state, content).state; // Corin
    state = endTurn(state, content).state; // Kestrel Round 4
    expect(state.explorers[0].speedRemaining).toBe(4); // still 4!

    // 3. Ranger's Trail applies ONLY when Corin is adjacent to Overgrown Terraces, and ONLY to Corin
    // Not adjacent to Overgrown Terraces -> Corin effective Speed = 3, Kestrel = 4 (3 + Swift Boots)
    expect(getExplorerEffectiveSpeed(state, state.explorers[1], content)).toBe(3);
    // Make (4, 8) Overgrown Terraces (adjacent to Camp (4, 9))
    state.tiles[coordKey({ x: 4, y: 8 })].biome = 'overgrown_terraces';
    // Corin gets +1 Speed (3 -> 4), Kestrel does NOT get Ranger's Trail (stays 4 from Swift Boots only)
    expect(getExplorerEffectiveSpeed(state, state.explorers[1], content)).toBe(4);
    expect(getExplorerEffectiveSpeed(state, state.explorers[0], content)).toBe(4);

    // Verify on Corin's turn start
    state = endTurn(state, content).state;
    expect(getActiveExplorer(state).id).toBe('corin');
    expect(getActiveExplorer(state).speedRemaining).toBe(4);

    // 4. Speed NEVER goes below 1, even with Ice Wraith slow AND Mire Spider web together (penalty = 5!)
    state.explorers[1].speedPenaltyNextTurn = 5;
    state.tiles[coordKey({ x: 4, y: 8 })].biome = 'sunken_ruins';
    const slowed = startTurn(state, content);
    expect(slowed.state.explorers[1].speedRemaining).toBe(1);
  });

  it('Monuments: build rules, 3 Arc cost, max 2 per explorer, owner-only adjacent +1 Arc, blocks movement, does NOT block Bow Shot', () => {
    let state = createGame({ seed: 'monument-rules', explorerIds: ['aldric', 'kestrel'], content });
    for (const c of [{ x: 3, y: 9 }, { x: 5, y: 9 }, { x: 4, y: 8 }, { x: 4, y: 7 }]) {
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

    // Fails if target tile is NOT adjacent
    expect(playCard(state, 'aldric', 'bm1', { coord: { x: 4, y: 7 } }, content).ok).toBe(false);

    // Fails if target tile is > 1 height level away
    state.tiles[coordKey({ x: 3, y: 9 })].height = 2;
    expect(playCard(state, 'aldric', 'bm1', { coord: { x: 3, y: 9 } }, content).ok).toBe(false);
    state.tiles[coordKey({ x: 3, y: 9 })].height = 0;

    // Fails if target tile is occupied by an explorer, obstacle, or Beast's lair
    state.explorers[1].position = { x: 3, y: 9 };
    expect(playCard(state, 'aldric', 'bm1', { coord: { x: 3, y: 9 } }, content).ok).toBe(false);
    state.explorers[1].position = { x: 4, y: 9 };

    state.tiles[coordKey({ x: 3, y: 9 })].isBeastLair = true;
    expect(playCard(state, 'aldric', 'bm1', { coord: { x: 3, y: 9 } }, content).ok).toBe(false);
    state.tiles[coordKey({ x: 3, y: 9 })].isBeastLair = false;

    // Succeeds on valid adjacent revealed tile (3, 9), charging 3 Arcs (10 -> 7)
    const b1 = playCard(state, 'aldric', 'bm1', { coord: { x: 3, y: 9 } }, content);
    expect(b1.ok).toBe(true);
    state = b1.state;
    expect(state.explorers[0].arcs).toBe(7);
    expect(state.tiles[coordKey({ x: 3, y: 9 })].monument?.ownerId).toBe('aldric');

    // Explorers CANNOT enter a Monument tile
    expect(moveExplorer(state, 'aldric', { x: 3, y: 9 }, content).ok).toBe(false);

    // Monsters CANNOT enter a Monument tile
    state.monsters = [
      { id: 'm_block', defId: 'frost_wolf', name: 'Frost Wolf', biomeId: 'frozen_span', position: { x: 2, y: 9 }, health: 6, maxHealth: 6, attack: 2, damageTag: null, slowedNextTurn: 0 }
    ];
    state.tiles[coordKey({ x: 2, y: 8 })].obstacle = 'stone_wall';
    const monTurn = runMonstersTurn(state, content);
    expect(monTurn.state.monsters[0].position).not.toEqual({ x: 3, y: 9 });

    // Build 2nd Monument on (5, 9) -> succeeds (7 -> 4 Arcs)
    state.monsters = [];
    const b2 = playCard(state, 'aldric', 'bm2', { coord: { x: 5, y: 9 } }, content);
    expect(b2.ok).toBe(true);
    state = b2.state;
    expect(state.explorers[0].arcs).toBe(4);

    // Build 3rd Monument on (4, 8) -> FAILS (max 2 Monuments per explorer!)
    expect(playCard(state, 'aldric', 'bm3', { coord: { x: 4, y: 8 } }, content).ok).toBe(false);

    // Start of Kestrel's turn (standing at (4, 9), adjacent to Aldric's 2 Monuments): Kestrel gets ONLY +1 base Arc (ZERO from Aldric's Monuments!)
    state.explorers[1].arcs = 2;
    state = endTurn(state, content).state;
    expect(getActiveExplorer(state).id).toBe('kestrel');
    expect(getActiveExplorer(state).arcs).toBe(3); // 2 + 1 base only!

    // Start of Aldric's next turn (standing at (4, 9), adjacent to his 2 Monuments): +1 base + 2 from Monuments = +3 Arcs!
    state.explorers[0].arcs = 1;
    state = endTurn(state, content).state;
    expect(getActiveExplorer(state).id).toBe('aldric');
    expect(getActiveExplorer(state).arcs).toBe(4); // 1 + 1 base + 2 Monuments!

    // Move Aldric away from both Monuments -> next turn gets only +1 base Arc
    state.explorers[0].position = { x: 4, y: 7 };
    state.explorers[0].arcs = 1;
    const farTurn = startTurn(state, content);
    expect(farTurn.state.explorers[0].arcs).toBe(2);
  });

  it('Knock-out, revive, monster attacks, Beast Roar at 20 HP, and Win/Loss with no Draw state', () => {
    let state = createGame({ seed: 'endgame-m1', explorerIds: ['aldric', 'brenna'], content });
    // Knock out Aldric, revive with adjacent Brenna's Heal to 3 HP
    state.explorers[0].health = 0;
    state.explorers[0].knockedOut = true;
    state.activeExplorerIndex = 1;
    state.explorers[1].arcs = 4;
    state.explorers[1].hand = [{ instanceId: 'h_rev', cardId: 'heal' }];
    const rev = playCard(state, 'brenna', 'h_rev', { explorerId: 'aldric' }, content);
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
    let sLose = createGame({ seed: 'loss-m1', explorerIds: ['aldric', 'brenna'], content });
    sLose.explorers[0].health = 2;
    sLose.explorers[1].health = 0;
    sLose.explorers[1].knockedOut = true;
    sLose.beast.awakened = true;
    sLose.beast.position = { x: 4, y: 8 };
    const loseRes = endTurn(sLose, content);
    expect(loseRes.state.status).toBe('lost');
  });

  it('Card System Addendum: 2 starting reusable cards stay in hand, 0 starting earned cards, discovery adds up to 4 non-duplicate earned cards, 5th converts to +2 Arcs, draw 2 & reshuffle, hand limit 6', () => {
    // 1. Every explorer starts with exactly their 2 reusable cards in hand and 0 earned cards
    const gA = createGame({ seed: 'cardsys-1', explorerIds: ['aldric', 'kestrel', 'seraphine', 'brenna'], content });
    const gB = createGame({ seed: 'cardsys-2', explorerIds: ['dorvan', 'corin'], content });
    for (const exp of [...gA.explorers, ...gB.explorers]) {
      const def = content.explorers.get(exp.id)!;
      expect(exp.hand.map((c) => c.cardId)).toEqual([...def.reusableCardIds]);
      expect(exp.deck.length).toBe(0);
      expect(exp.discard.length).toBe(0);
      expect(exp.earnedCardIds.length).toBe(0);
    }

    // 2. Playing a reusable card keeps it in hand (never enters draw or discard pile) and still costs Arcs
    let state = createGame({ seed: 'cardsys-play', explorerIds: ['aldric', 'kestrel', 'seraphine', 'corin'], content });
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

    // Verify Kestrel Hunter's Mark (+2 next Bow Shot), Seraphine Whirlwind Blades (AoE 2), Dorvan Iron Stance (3 Shield + push immune), Corin Snare Arrow (slows target)
    // Hunter's Mark + Bow Shot
    state.activeExplorerIndex = 1;
    state.explorers[1].arcs = 5;
    state.explorers[1].hand.push({ instanceId: 'bs_k', cardId: 'bow_shot' });
    state.tiles[coordKey({ x: 4, y: 8 })].obstacle = null;
    state.tiles[coordKey({ x: 4, y: 8 })].height = 0;
    state.tiles[coordKey({ x: 4, y: 7 })].obstacle = null;
    state.tiles[coordKey({ x: 4, y: 7 })].height = 0;
    state.monsters = [
      { id: 'm_a', defId: 'magma_brute', name: 'Magma Brute', biomeId: 'lava_depths', position: { x: 4, y: 8 }, health: 11, maxHealth: 11, attack: 4, damageTag: null, slowedNextTurn: 0 },
      { id: 'm_b', defId: 'frost_wolf', name: 'Frost Wolf', biomeId: 'frozen_span', position: { x: 3, y: 9 }, health: 6, maxHealth: 6, attack: 2, damageTag: null, slowedNextTurn: 0 }
    ];
    const hm = state.explorers[1].hand.find((c) => c.cardId === 'hunters_mark')!;
    state = playCard(state, 'kestrel', hm.instanceId, undefined, content).state;
    expect(state.explorers[1].nextBowShotBonusDamage).toBe(2);
    state = playCard(state, 'kestrel', 'bs_k', { monsterId: 'm_a' }, content).state;
    expect(state.monsters.find((m) => m.id === 'm_a')!.health).toBe(6); // 11 - (3 + 2)
    expect(state.explorers[1].nextBowShotBonusDamage).toBe(0);

    // Seraphine Whirlwind Blades hits EVERY adjacent enemy for 2 damage
    state.activeExplorerIndex = 2;
    state.explorers[2].arcs = 5;
    const wb = state.explorers[2].hand.find((c) => c.cardId === 'whirlwind_blades')!;
    const wbRes = playCard(state, 'seraphine', wb.instanceId, undefined, content);
    expect(wbRes.ok).toBe(true);
    state = wbRes.state;
    expect(state.monsters.find((m) => m.id === 'm_a')!.health).toBe(4);
    expect(state.monsters.find((m) => m.id === 'm_b')!.health).toBe(4);
    expect(state.explorers[2].hand.some((c) => c.cardId === 'whirlwind_blades')).toBe(true);

    // Corin Snare Arrow applies 1 slow to target monster so it cannot move 1 step next monster turn
    state.activeExplorerIndex = 3;
    state.explorers[3].arcs = 5;
    state.monsters = [
      { id: 'm_snare', defId: 'frost_wolf', name: 'Frost Wolf', biomeId: 'frozen_span', position: { x: 4, y: 7 }, health: 6, maxHealth: 6, attack: 2, damageTag: null, slowedNextTurn: 0 }
    ];
    const sa = state.explorers[3].hand.find((c) => c.cardId === 'snare_arrow')!;
    const saRes = playCard(state, 'corin', sa.instanceId, { monsterId: 'm_snare' }, content);
    expect(saRes.ok).toBe(true);
    expect(saRes.state.monsters[0].slowedNextTurn).toBe(1);
    const afterSlowMon = runMonstersTurn(saRes.state, content);
    expect(afterSlowMon.state.monsters[0].position).toEqual({ x: 4, y: 7 }); // did NOT move!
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
      exp.health = 12;
      exp.arcs = 2;
      dState.monsters = [];
      const evs: import('./types.js').GameEvent[] = [];
      resolveDiscovery(dState, exp, tk, content, evs);
      if (dState.tiles[tk].discoveryOutcome === 'relic') {
        relicsFound += 1;
        if (relicsFound <= 4) {
          expect(exp.earnedCardIds.length).toBe(relicsFound);
          expect(new Set(exp.earnedCardIds).size).toBe(relicsFound); // zero duplicates
          expect(exp.deck.length).toBe(relicsFound); // earned cards enter draw pile
        } else {
          expect(exp.earnedCardIds.length).toBe(4);
          expect(exp.arcs).toBe(4); // 2 + 2 overflow Arcs!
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
});
