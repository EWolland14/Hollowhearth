import { describe, expect, it } from 'vitest';
import {
  applyIntent,
  canPlaceBuilding,
  coordKey,
  createGame,
  damageBoss,
  damagePlayer,
  getActivePlayer,
  getGameSummary,
  getPlayerView,
  gridToIso,
  growMonsterStat,
  hasLineOfSight,
  isoToGrid,
  loadDefaultContent,
  runBotGame,
  runBotSimulation,
  setPlayerConnection,
  spawnBoss,
  spawnMonster,
  tickTimers
} from './index.js';
import type { PlayerSetup } from './types.js';

const FOUR_PLAYERS: PlayerSetup[] = [
  { id: 'p1', name: 'Aldric', characterId: 'aldric_goldvane' },
  { id: 'p2', name: 'Kestrel', characterId: 'kestrel_ravenshade' },
  { id: 'p3', name: 'Seraphine', characterId: 'seraphine_bladewind' },
  { id: 'p4', name: 'Dorvan', characterId: 'dorvan_stonefist' }
];

const THREE_PLAYERS: PlayerSetup[] = [
  { id: 'p1', name: 'Aldric', characterId: 'aldric_goldvane' },
  { id: 'p2', name: 'Kestrel', characterId: 'kestrel_ravenshade' },
  { id: 'p3', name: 'Seraphine', characterId: 'seraphine_bladewind' }
];

describe('Hollowhearth Rules Engine (Priority 0 Card-Only Core & Acceptance Tests)', () => {
  const content = loadDefaultContent();

  it('Scenario 1: Seeded game reproducibility - same seed produces identical outcome & state', () => {
    const repA = runBotGame('repro-seed-42', 4, content);
    const repB = runBotGame('repro-seed-42', 4, content);
    expect(repA).toEqual(repB);
    expect(repA.stalled).toBe(false);
    expect(repA.error).toBeUndefined();
  });

  it('Scenario 2: Traitor distribution - ~25% in 1,000 4-player games, 0% in 1,000 3-player games', () => {
    let traitors4P = 0;
    for (let i = 0; i < 1000; i++) {
      const s = createGame({ seed: `t4-${i}`, players: FOUR_PLAYERS, content });
      if (s.traitorPresent) traitors4P += 1;
    }
    expect(traitors4P).toBeGreaterThanOrEqual(200);
    expect(traitors4P).toBeLessThanOrEqual(300);

    let traitors3P = 0;
    for (let i = 0; i < 1000; i++) {
      const s = createGame({ seed: `t3-${i}`, players: THREE_PLAYERS, content });
      if (s.traitorPresent) traitors3P += 1;
    }
    expect(traitors3P).toBe(0);
  });

  it('Priority 0 Economy & Boss Balance Acceptance: 1,000 4P + 1,000 3P games hit stability, idle, exit variety & win rate targets', () => {
    const sim4P = runBotSimulation(1000, 4, 'accept-p0-4p', content);
    const sim3P = runBotSimulation(1000, 3, 'accept-p0-3p', content);
    console.log('[PRIORITY 0 SIM 4P]', JSON.stringify(sim4P));
    console.log('[PRIORITY 0 SIM 3P]', JSON.stringify(sim3P));

    // Zero crashes, zero stalls
    expect(sim4P.crashes).toBe(0);
    expect(sim4P.stalls).toBe(0);
    expect(sim4P.completedGames).toBe(1000);
    expect(sim3P.crashes).toBe(0);
    expect(sim3P.stalls).toBe(0);
    expect(sim3P.completedGames).toBe(1000);

    // Economy target: no player goes more than 5 consecutive turns with no playable option
    expect(sim4P.maxConsecutiveNoCardTurns).toBeLessThanOrEqual(5);
    expect(sim3P.maxConsecutiveNoCardTurns).toBeLessThanOrEqual(5);

    // Purposeful Opening Moves: players/bots choose different exits in >= 60% of games
    expect(sim4P.variedExitGameRate).toBeGreaterThanOrEqual(60);

    // Boss balance target: 40-55% explorer win rate in 4P with traitor, 50-65% in 3P
    expect(sim4P.explorerWinRateWithTraitor).toBeGreaterThanOrEqual(40);
    expect(sim4P.explorerWinRateWithTraitor).toBeLessThanOrEqual(55);
    expect(sim3P.explorerWinRate).toBeGreaterThanOrEqual(50);
    expect(sim3P.explorerWinRate).toBeLessThanOrEqual(65);
  });

  it('Priority 0 Cards Are The Only Mechanic: Basic Attack always in hand, 1 card/turn, auto-draw, Hand full at 6, Items-only Market', () => {
    const s = createGame({ seed: 'p0-cards', players: FOUR_PLAYERS, content });
    const active = getActivePlayer(s);

    // Hand starts with 3 cards + Turn 1 start-of-turn draw = 4 cards, including pinned Basic Attack
    expect(active.hand.length).toBe(4);
    const basicCard = active.hand.find((c) => c.cardId === 'basic_attack');
    expect(basicCard).toBeDefined();
    expect(basicCard!.alwaysInHand).toBe(true);

    // Even if all other cards are removed, player can still Move and Basic Attack at 0 arcs
    active.hand = [basicCard!];
    active.arcs = 0;
    const mob = spawnMonster(s, 'frost_wolf', { x: active.position.x, y: active.position.y }, content, [])!;
    const atkRes = applyIntent(
      s,
      { type: 'play_card', playerId: active.id, cardInstanceId: basicCard!.instanceId, targetMonsterId: mob.id },
      content
    );
    expect(atkRes.ok).toBe(true);
    // Basic Attack never leaves hand
    expect(active.hand.some((c) => c.cardId === 'basic_attack')).toBe(true);
    expect(active.usedCardThisTurn).toBe(true);

    // Second card play in same turn is rejected
    active.hand.push({ instanceId: 'extra_card', cardId: 'explore_region', kind: 'action', reusable: true });
    active.arcs = 5;
    const secondPlay = applyIntent(
      s,
      { type: 'play_card', playerId: active.id, cardInstanceId: 'extra_card', target: { x: -2, y: 0 } },
      content
    );
    expect(secondPlay.ok).toBe(false);

    // Hand limit 6: next turn's auto-draw discards extra card and emits "Hand full."
    const nextPlayerId = s.turnOrder[(s.activeTurnIndex + 1) % s.turnOrder.length];
    const nextPlayer = s.players[nextPlayerId];
    while (nextPlayer.hand.length < 6) {
      nextPlayer.hand.push({
        instanceId: `pad_${nextPlayer.hand.length}`,
        cardId: 'build_barricade',
        kind: 'action',
        reusable: true
      });
    }
    const endRes = applyIntent(s, { type: 'end_turn', playerId: active.id }, content);
    expect(endRes.ok).toBe(true);
    expect(nextPlayer.hand.length).toBe(6);
    expect(endRes.events.some((e) => e.type === 'hand_full' && e.message.includes('Hand full.'))).toBe(true);

    // Market stocks items ONLY, and requires Market Visit card to open
    expect(s.marketStock.length).toBeGreaterThan(0);
    expect(s.marketStock.every((entry) => entry.kind === 'item')).toBe(true);

    const marketTile = Object.values(s.tiles).find((t) => t.locationId === 'market')!;
    marketTile.explored = true;
    nextPlayer.position = { x: marketTile.x, y: marketTile.y };
    nextPlayer.arcs = 10;

    // Buying without Market Visit fails
    expect(
      applyIntent(s, { type: 'visit_location', playerId: nextPlayer.id, marketBuyId: s.marketStock[0].id }, content).ok
    ).toBe(false);

    // Playing Market Visit opens Market and allows purchase
    const marketVisitInst = { instanceId: 'mv_1', cardId: 'market_visit', kind: 'action' as const, reusable: true };
    nextPlayer.hand[nextPlayer.hand.length - 1] = marketVisitInst;
    const mvRes = applyIntent(s, { type: 'play_card', playerId: nextPlayer.id, cardInstanceId: 'mv_1' }, content);
    expect(mvRes.ok).toBe(true);
    expect(nextPlayer.marketOpenThisTurn).toBe(true);
    const buyRes = applyIntent(
      s,
      { type: 'visit_location', playerId: nextPlayer.id, marketBuyId: s.marketStock[0].id },
      content
    );
    expect(buyRes.ok).toBe(true);
  });

  it('Priority 0 Purposeful Opening Moves: Exactly 3 cardinal Campsite exits with metadata, varied destinations & Speed tradeoff', () => {
    const s = createGame({ seed: 'p0-exits', players: FOUR_PLAYERS, content });
    const view = getPlayerView(s, 'p1', content);

    // Exactly 3 marked exit gates on the Campsite perimeter (Chebyshev distance 2 from 0,0)
    const exits = view.tiles.filter(
      (t) => Math.max(Math.abs(t.x), Math.abs(t.y)) === 2 && t.exitInfo !== null
    );
    expect(exits.length).toBe(3);

    // No diagonal exits: every exit lies on a cardinal axis from (0, 0)
    for (const ex of exits) {
      expect(ex.x === 0 || ex.y === 0).toBe(true);
      expect(ex.exitInfo!.biome).toBeTruthy();
      expect(ex.exitInfo!.locationId).toBeTruthy();
      expect(ex.exitInfo!.distance).toBeGreaterThanOrEqual(2);
      expect(['Low', 'Moderate', 'High']).toContain(ex.exitInfo!.threat);
    }

    // All 3 exits lead to distinct biomes & locations
    const biomes = new Set(exits.map((e) => e.exitInfo!.biome));
    const locations = new Set(exits.map((e) => e.exitInfo!.locationId));
    expect(biomes.size).toBe(3);
    expect(locations.size).toBe(3);

    // All other Campsite perimeter ring tiles (chebyshev distance 2 from 0,0) are cliffs/blocked
    const perimeterPassable = view.tiles.filter(
      (t) => Math.max(Math.abs(t.x), Math.abs(t.y)) === 2 && !t.isCliff && !t.isWall
    );
    expect(perimeterPassable.length).toBe(3);

    // Speed 2 character (Aldric) needs more turns than Speed 4 character (Kestrel) to reach the far exit (Scriptorium at (-1,5))
    const aldric = content.characters.get('aldric_goldvane')!;
    const kestrel = content.characters.get('kestrel_ravenshade')!;
    const farDist = Math.abs(-1 - 0) + Math.abs(5 - 0); // Manhattan distance = 6
    expect(Math.ceil(farDist / aldric.speed)).toBeGreaterThan(Math.ceil(farDist / kestrel.speed));

    // Stepping onto an exit reveals its path and spawns a small biome monster
    expect(s.monsters.length).toBe(0);
    s.turnOrder = ['p1', 'p2', 'p3', 'p4'];
    s.activeTurnIndex = 0;
    s.players.p1.position = { x: -1, y: 0 };
    const stepRes = applyIntent(s, { type: 'move', playerId: 'p1', target: { x: -2, y: 0 } }, content);
    expect(stepRes.ok).toBe(true);
    expect(s.monsters.length).toBeGreaterThanOrEqual(1);
  });

  it('Scenario 3: Boss spawns at Round 10 OR immediately upon entering Boss Territory', () => {
    const s1 = createGame({ seed: 'boss-r10', players: THREE_PLAYERS, content });
    s1.monsters = [];
    while (s1.round < 10 && s1.phase === 'active') {
      const active = getActivePlayer(s1);
      applyIntent(s1, { type: 'end_turn', playerId: active.id }, content);
      for (const p of Object.values(s1.players)) p.health = p.maxHealth;
    }
    expect(s1.round).toBe(10);
    expect(s1.boss.spawned).toBe(true);
    expect(s1.boss.spawnedOnRound).toBe(10);

    const s2 = createGame({ seed: 'boss-enter', players: THREE_PLAYERS, content });
    expect(s2.boss.spawned).toBe(false);
    const bossTile = Object.values(s2.tiles).find((t) => t.isBossTerritory && !t.isCliff && !t.isWall)!;
    bossTile.explored = true;
    const adjTile = Object.values(s2.tiles).find(
      (t) =>
        !t.isBossTerritory &&
        !t.isCliff &&
        !t.isWall &&
        Math.abs(t.x - bossTile.x) + Math.abs(t.y - bossTile.y) === 1
    )!;
    adjTile.explored = true;
    const active = getActivePlayer(s2);
    active.position = { x: adjTile.x, y: adjTile.y };
    const res = applyIntent(s2, { type: 'move', playerId: active.id, target: { x: bossTile.x, y: bossTile.y } }, content);
    expect(res.ok).toBe(true);
    expect(s2.boss.spawned).toBe(true);
    expect(s2.boss.spawnedOnRound).toBe(1);
  });

  it('Scenario 4: Fixed Boss template half-health shift triggers once and updates Hunter Overview (zero Soul Drain healing)', () => {
    const s = createGame({ seed: 'boss-half', players: THREE_PLAYERS, content });
    const events: any[] = [];
    spawnBoss(s, content, events, 'test');
    const initialWeakness = s.boss.weakness;
    const initialOverview = getPlayerView(s, 'p1', content).boss;
    expect(initialOverview.weakness).toBe(initialWeakness);
    expect(initialOverview.halfHealthTransformed).toBe(false);
    expect(s.boss.abilityIds.length).toBeLessThanOrEqual(2);

    const halfDmg = Math.ceil(s.boss.maxHealth / 2);
    damageBoss(s, s.players.p1, halfDmg, 'physical', content, events, 'test');
    expect(s.boss.halfHealthTransformed).toBe(true);
    const shiftedWeakness = s.boss.weakness;
    expect(shiftedWeakness).not.toBe(initialWeakness);

    const updatedOverview = getPlayerView(s, 'p1', content).boss;
    expect(updatedOverview.weakness).toBe(shiftedWeakness);
    expect(updatedOverview.halfHealthTransformed).toBe(true);

    damageBoss(s, s.players.p1, 2, 'physical', content, events, 'test');
    expect(s.boss.weakness).toBe(shiftedWeakness);
  });

  it('Scenario 5: Elimination turns character into uncontrollable Fallen monster (2 HP, 1 ATK) and drops items', () => {
    const s = createGame({ seed: 'elim-test', players: THREE_PLAYERS, content });
    const victim = s.players.p1;
    const initialItemsCount = victim.items.length;
    expect(initialItemsCount).toBeGreaterThan(0);

    const events: any[] = [];
    damagePlayer(s, victim, 99, 'physical', content, events, 'Fatal Blow');
    expect(victim.eliminated).toBe(true);
    expect(victim.health).toBe(0);
    expect(victim.items.length).toBe(0);
    expect(victim.arcs).toBe(0);

    const fallen = s.monsters.find((m) => m.isFallen && m.fallenPlayerId === victim.id);
    expect(fallen).toBeDefined();
    expect(fallen!.health).toBe(2);
    expect(fallen!.attack).toBe(1);

    const tile = s.tiles[coordKey(victim.position)];
    expect(tile.droppedItems.length).toBe(initialItemsCount);

    const actRes = applyIntent(s, { type: 'end_turn', playerId: victim.id }, content);
    expect(actRes.ok).toBe(false);
  });

  it('Scenario 6 & 7: Idle timers (45s skip / 90s pause) and disconnect pause/reconnect work cleanly', () => {
    const s = createGame({ seed: 'timer-test', players: THREE_PLAYERS, content });
    const firstActive = getActivePlayer(s).id;

    tickTimers(s, 45, content);
    expect(getActivePlayer(s).id).not.toBe(firstActive);
    expect(s.timers.paused).toBe(false);

    tickTimers(s, 45, content);
    expect(s.timers.paused).toBe(true);
    expect(s.timers.pauseReason).toBe('table_idle');

    const curr = getActivePlayer(s);
    expect(applyIntent(s, { type: 'end_turn', playerId: curr.id }, content).ok).toBe(true);
    expect(s.timers.paused).toBe(false);

    setPlayerConnection(s, 'p2', false);
    expect(s.timers.paused).toBe(true);
    expect(s.timers.pauseReason).toBe('player_disconnect');
    expect(applyIntent(s, { type: 'end_turn', playerId: getActivePlayer(s).id }, content).ok).toBe(false);

    setPlayerConnection(s, 'p2', true);
    expect(s.timers.paused).toBe(false);
    expect(applyIntent(s, { type: 'end_turn', playerId: getActivePlayer(s).id }, content).ok).toBe(true);
  });

  it('Scenario 8: Win conditions (Boss dies -> Explorers win; Traitor alone with Boss alive -> Traitor wins; Traitor + 1 Explorer -> continues; All dead -> Monsters win)', () => {
    // 8a. Boss dies -> Explorers win even if traitor alive
    const s1 = createGame({ seed: 'win-exp', players: FOUR_PLAYERS, content, forceTraitorPlayerId: 'p4' });
    const ev1: any[] = [];
    spawnBoss(s1, content, ev1, 'test');
    damageBoss(s1, s1.players.p1, 999, 'fire', content, ev1, 'test');
    expect(s1.phase).toBe('ended');
    expect(s1.outcome).toBe('explorers_win');
    expect(getGameSummary(s1).mvpPlayerId).toBe('p1');

    // 8b. Traitor + 1 explorer alive while Boss alive -> game continues; eliminating last explorer -> Traitor wins
    const s2 = createGame({ seed: 'win-tr', players: FOUR_PLAYERS, content, forceTraitorPlayerId: 'p4' });
    const ev2: any[] = [];
    spawnBoss(s2, content, ev2, 'test');
    damagePlayer(s2, s2.players.p1, 99, 'physical', content, ev2, 'test');
    damagePlayer(s2, s2.players.p2, 99, 'physical', content, ev2, 'test');
    expect(s2.phase).toBe('active'); // p3 & traitor p4 still alive
    damagePlayer(s2, s2.players.p3, 99, 'physical', content, ev2, 'test');
    expect(s2.phase).toBe('ended');
    expect(s2.outcome).toBe('traitor_win');

    // 8c. All explorers eliminated with no traitor -> Monsters win (never Draw)
    const s3 = createGame({ seed: 'win-mob', players: THREE_PLAYERS, content });
    const ev3: any[] = [];
    damagePlayer(s3, s3.players.p1, 99, 'physical', content, ev3, 'test');
    damagePlayer(s3, s3.players.p2, 99, 'physical', content, ev3, 'test');
    damagePlayer(s3, s3.players.p3, 99, 'physical', content, ev3, 'test');
    expect(s3.phase).toBe('ended');
    expect(s3.outcome).toBe('monsters_win');
  });

  it('M2 Acceptance: Isometric coords, cliffs block movement & LOS, cardinal movement only, dangerous tiles hidden until stepped on', () => {
    const iso = gridToIso({ x: 3, y: -2 });
    expect(isoToGrid(iso.isoX, iso.isoY)).toEqual({ x: 3, y: -2 });

    const s = createGame({ seed: 'map-test', players: FOUR_PLAYERS, content });
    s.turnOrder = ['p1', 'p2', 'p3', 'p4'];
    s.activeTurnIndex = 0;

    const cliffTile = s.tiles[coordKey({ x: 1, y: 0 })];
    cliffTile.isCliff = true;
    const active = getActivePlayer(s);
    active.position = { x: 0, y: 0 };
    expect(applyIntent(s, { type: 'move', playerId: active.id, target: { x: 1, y: 0 } }, content).ok).toBe(false);
    // Diagonal step rejected
    expect(applyIntent(s, { type: 'move', playerId: active.id, target: { x: 1, y: 1 } }, content).ok).toBe(false);
    expect(hasLineOfSight(s.tiles, { x: 0, y: 0 }, { x: 2, y: 0 })).toBe(false);

    // Dangerous tile hidden to Aldric, visible to Kestrel (Keen Eyes), then revealed once stepped on
    const dangerTile = s.tiles[coordKey({ x: 0, y: 1 })];
    dangerTile.isDangerous = true;
    dangerTile.dangerRevealed = false;
    const aldricViewBefore = getPlayerView(s, 'p1', content).tiles.find((t) => t.key === dangerTile.key)!;
    const kestrelViewBefore = getPlayerView(s, 'p2', content).tiles.find((t) => t.key === dangerTile.key)!;
    expect(aldricViewBefore.isDangerousVisible).toBe(false);
    expect(kestrelViewBefore.isDangerousVisible).toBe(true);

    const moveRes = applyIntent(s, { type: 'move', playerId: active.id, target: { x: 0, y: 1 } }, content);
    expect(moveRes.ok).toBe(true);
    const aldricViewAfter = getPlayerView(s, 'p1', content).tiles.find((t) => t.key === dangerTile.key)!;
    expect(aldricViewAfter.isDangerousVisible).toBe(true);
  });

  it('M4 & M6 Acceptance: 4 launch heroes abilities/signatures as cards, fixed monster stats (no growth), 2-stage buildings', () => {
    const s = createGame({ seed: 'chars-p0', players: FOUR_PLAYERS, content });
    s.turnOrder = ['p1', 'p2', 'p3', 'p4'];
    s.activeTurnIndex = 0;

    // Aldric: Holy Bulwark card + Sanctified Guard + Ward of the Hearth unlock
    for (const p of Object.values(s.players)) p.position = { x: 0, y: 0 };
    s.players.p1.arcs = 5;
    s.players.p1.hand.push({ instanceId: 'hb_1', cardId: 'holy_bulwark', kind: 'character', reusable: true });
    expect(
      applyIntent(s, { type: 'play_card', playerId: 'p1', cardInstanceId: 'hb_1', target: { x: 1, y: 0 } }, content).ok
    ).toBe(true);
    expect(s.tiles[coordKey({ x: 1, y: 0 })].barrier).not.toBeNull();

    const hpBefore = s.players.p1.health;
    damagePlayer(s, s.players.p2, 4, 'physical', content, [], 'TestHit');
    expect(s.players.p1.health).toBe(hpBefore - 2);
    damagePlayer(s, s.players.p1, 2, 'physical', content, [], 'TestHit2');
    expect(s.players.p1.unlockedAbility).toBe(true);

    // Dorvan: Iron Body reduces first damage per round by 1
    const dorvanHp = s.players.p4.health;
    damagePlayer(s, s.players.p4, 2, 'physical', content, [], 'TestHit');
    expect(s.players.p4.health).toBe(dorvanHp - 1);

    // Seraphine: Whirlwind Blades rolls twice on Basic Attack + Riposte card
    s.activeTurnIndex = 2;
    s.players.p3.usedCardThisTurn = false;
    s.players.p3.usedGeneralThisTurn = false;
    const mob = spawnMonster(s, 'glacier_brute', { x: 0, y: 1 }, content, [])!;
    const mobHpBefore = mob.health;
    // Fixed monster stats: growMonsterStat is a no-op in Priority 0
    growMonsterStat(s, mob, { health: 2, attack: 2 }, 'Test', []);
    expect(mob.health).toBe(mobHpBefore);

    const basicSeraphine = s.players.p3.hand.find((c) => c.cardId === 'basic_attack')!;
    expect(
      applyIntent(
        s,
        { type: 'play_card', playerId: 'p3', cardInstanceId: basicSeraphine.instanceId, targetMonsterId: mob.id },
        content
      ).ok
    ).toBe(true);
    expect(mobHpBefore - mob.health).toBe(4); // (1 + 1 Whetstone) * 2 strikes

    // Buildings cap at Stage 2 in Priority 0
    s.activeTurnIndex = 3;
    s.players.p4.arcs = 10;
    s.players.p4.usedCardThisTurn = false;
    s.players.p4.usedGeneralThisTurn = false;
    expect(canPlaceBuilding(s, 'p4', 'barricade', { x: -1, y: 0 }, content).ok).toBe(true);
    expect(applyIntent(s, { type: 'build', playerId: 'p4', buildingId: 'barricade', target: { x: -1, y: 0 } }, content).ok).toBe(true);
    s.players.p4.usedGeneralThisTurn = false;
    s.players.p4.generalActionsUsedThisTurn = [];
    expect(applyIntent(s, { type: 'build', playerId: 'p4', buildingId: 'barricade', target: { x: -1, y: 0 } }, content).ok).toBe(true);
    expect(s.tiles[coordKey({ x: -1, y: 0 })].building?.stage).toBe(2);
    // Stage 3 rejected
    expect(canPlaceBuilding(s, 'p4', 'barricade', { x: -1, y: 0 }, content).ok).toBe(false);
  });

  it('M7 & Priority 0 Roles: Traitor privacy, single Unmask per game, single-visit Scriptorium Wizard unlock & Arc-only spell casting', () => {
    const s = createGame({ seed: 'roles-p0', players: FOUR_PLAYERS, content, forceTraitorPlayerId: 'p4' });
    s.turnOrder = ['p1', 'p2', 'p3', 'p4'];
    s.activeTurnIndex = 0;

    // Traitor privacy
    const p1View = getPlayerView(s, 'p1', content);
    const p4View = getPlayerView(s, 'p4', content);
    expect(p1View.players.find((p) => p.id === 'p4')!.isTraitor).toBe(false);
    expect(p4View.players.find((p) => p.id === 'p4')!.isTraitor).toBe(true);

    // Wrong Unmask hurts accuser by 2 HP (still does not consume the single discovery)
    s.players.p1.position = { x: 0, y: 0 };
    s.players.p2.position = { x: 0, y: 0 };
    s.players.p4.position = { x: 0, y: 0 };
    s.players.p1.arcs = 8;
    const p1HpBefore = s.players.p1.health;
    expect(applyIntent(s, { type: 'unmask', playerId: 'p1', targetPlayerId: 'p2' }, content).ok).toBe(true);
    expect(s.players.p1.health).toBe(p1HpBefore - 2);

    // Correct Unmask reveals traitor once
    expect(applyIntent(s, { type: 'unmask', playerId: 'p1', targetPlayerId: 'p4' }, content).ok).toBe(true);
    expect(s.players.p4.traitorRevealed).toBe(true);
    expect(s.unmaskUsedInGame).toBe(true);

    // Second discovery attempt in the same game is rejected
    expect(applyIntent(s, { type: 'unmask', playerId: 'p1', targetPlayerId: 'p2' }, content).ok).toBe(false);

    // Priority 0: Visiting Scriptorium alone unlocks Wizard (no Arcane Tome needed!)
    const p1 = s.players.p1;
    expect(p1.isWizard).toBe(false);
    const scriptTile = s.tiles[coordKey({ x: 0, y: 1 })];
    scriptTile.explored = true;
    scriptTile.isCliff = false;
    scriptTile.isDangerous = false;
    scriptTile.locationId = 'scriptorium';
    expect(applyIntent(s, { type: 'move', playerId: 'p1', target: { x: 0, y: 1 } }, content).ok).toBe(true);
    expect(p1.isWizard).toBe(true);

    // Cast Ember Bolt using Arcs only (zero Magic!)
    p1.magic = 0;
    p1.arcs = 5;
    const emberCard = p1.deck.find((c) => c.cardId === 'spell_ember_bolt')!;
    expect(emberCard).toBeDefined();
    p1.hand.push(emberCard);
    const targetMob = spawnMonster(s, 'frost_wolf', { x: 1, y: 1 }, content, [])!;
    const castRes = applyIntent(
      s,
      { type: 'play_card', playerId: 'p1', cardInstanceId: emberCard.instanceId, targetMonsterId: targetMob.id },
      content
    );
    expect(castRes.ok).toBe(true);
    expect(p1.arcs).toBe(4); // 5 - 2 spell arc cost + 1 monster Arc bounty on kill
    expect(targetMob.health).toBe(0);
  });
});
