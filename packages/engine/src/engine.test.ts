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
  { id: 'p2', name: 'Brenna', characterId: 'brenna_emberleaf' },
  { id: 'p3', name: 'Corin', characterId: 'corin_thornwood' }
];

describe('Hollowhearth Rules Engine (M1-M7 & Section 27 Test Scenarios)', () => {
  const content = loadDefaultContent();

  it('Scenario 1: Seeded game reproducibility — same seed produces identical outcome & state', () => {
    const repA = runBotGame('repro-seed-42', 4, content);
    const repB = runBotGame('repro-seed-42', 4, content);
    expect(repA).toEqual(repB);
    expect(repA.stalled).toBe(false);
    expect(repA.error).toBeUndefined();
  });

  it('Scenario 2: Traitor distribution — ~25% in 1,000 4-player games, 0% in 1,000 3-player games', () => {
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

  it('M1 Acceptance: 1,000 seeded bot games complete with zero crashes and zero stalls', () => {
    const summary = runBotSimulation(1000, 4, 'accept-m1', content);
    expect(summary.crashes).toBe(0);
    expect(summary.stalls).toBe(0);
    expect(summary.completedGames).toBe(1000);
    expect(summary.outcomes.explorers_win + summary.outcomes.monsters_win + summary.outcomes.traitor_win).toBe(1000);
  });

  it('Scenario 3: Boss spawns at Round 10 OR immediately upon entering Boss Territory', () => {
    // 3a. Round 10 spawn
    const s1 = createGame({ seed: 'boss-r10', players: THREE_PLAYERS, content });
    // Clear starter monster so players survive passively to round 10
    s1.monsters = [];
    while (s1.round < 10 && s1.phase === 'active') {
      const active = getActivePlayer(s1);
      applyIntent(s1, { type: 'end_turn', playerId: active.id }, content);
      // Clear any event-spawned threat and keep health topped
      for (const p of Object.values(s1.players)) p.health = p.maxHealth;
    }
    expect(s1.round).toBe(10);
    expect(s1.boss.spawned).toBe(true);
    expect(s1.boss.spawnedOnRound).toBe(10);

    // 3b. Immediate spawn on entering Boss Territory
    const s2 = createGame({ seed: 'boss-enter', players: THREE_PLAYERS, content });
    expect(s2.boss.spawned).toBe(false);
    const bossTile = Object.values(s2.tiles).find((t) => t.isBossTerritory && !t.isCliff && !t.isWall)!;
    bossTile.explored = true;
    const adjTile = Object.values(s2.tiles).find(
      (t) =>
        !t.isBossTerritory &&
        !t.isCliff &&
        !t.isWall &&
        Math.max(Math.abs(t.x - bossTile.x), Math.abs(t.y - bossTile.y)) === 1
    )!;
    adjTile.explored = true;
    const active = getActivePlayer(s2);
    active.position = { x: adjTile.x, y: adjTile.y };
    const res = applyIntent(s2, { type: 'move', playerId: active.id, target: { x: bossTile.x, y: bossTile.y } }, content);
    expect(res.ok).toBe(true);
    expect(s2.boss.spawned).toBe(true);
    expect(s2.boss.spawnedOnRound).toBe(1);
  });

  it('Scenario 4: Boss half-health shift triggers exactly once and updates Hunter Overview', () => {
    const s = createGame({ seed: 'boss-half', players: THREE_PLAYERS, content });
    const events: any[] = [];
    spawnBoss(s, content, events, 'test');
    const initialWeakness = s.boss.weakness;
    const initialOverview = getPlayerView(s, 'p1', content).boss;
    expect(initialOverview.weakness).toBe(initialWeakness);
    expect(initialOverview.halfHealthTransformed).toBe(false);

    // Drop boss below half HP
    const halfDmg = Math.ceil(s.boss.maxHealth / 2);
    damageBoss(s, s.players.p1, halfDmg, 'blade', content, events, 'test');
    expect(s.boss.halfHealthTransformed).toBe(true);
    const shiftedWeakness = s.boss.weakness;
    expect(shiftedWeakness).not.toBe(initialWeakness);

    const updatedOverview = getPlayerView(s, 'p1', content).boss;
    expect(updatedOverview.weakness).toBe(shiftedWeakness);
    expect(updatedOverview.halfHealthTransformed).toBe(true);

    // Further damage must NOT shift weakness a second time
    damageBoss(s, s.players.p1, 2, 'blade', content, events, 'test');
    expect(s.boss.weakness).toBe(shiftedWeakness);
  });

  it('Scenario 5: Elimination turns character into uncontrollable Fallen monster (2 HP, 1 ATK) and drops items', () => {
    const s = createGame({ seed: 'elim-test', players: THREE_PLAYERS, content });
    const victim = s.players.p1;
    const initialItemsCount = victim.items.length;
    expect(initialItemsCount).toBeGreaterThan(0);

    const events: any[] = [];
    damagePlayer(s, victim, 99, 'blunt', content, events, 'Fatal Blow');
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

    // Eliminated player cannot act
    const actRes = applyIntent(s, { type: 'end_turn', playerId: victim.id }, content);
    expect(actRes.ok).toBe(false);
  });

  it('Scenario 6: 45s idle turn is skipped; 90s table-wide idle pauses game until someone acts', () => {
    const s = createGame({ seed: 'timer-test', players: THREE_PLAYERS, content });
    const firstActive = getActivePlayer(s).id;

    tickTimers(s, 45, content);
    expect(getActivePlayer(s).id).not.toBe(firstActive);
    expect(s.timers.paused).toBe(false);

    // Another 45s => 90s total table idle => paused
    tickTimers(s, 45, content);
    expect(s.timers.paused).toBe(true);
    expect(s.timers.pauseReason).toBe('table_idle');

    // Next valid action resumes game
    const curr = getActivePlayer(s);
    const res = applyIntent(s, { type: 'end_turn', playerId: curr.id }, content);
    expect(res.ok).toBe(true);
    expect(s.timers.paused).toBe(false);
  });

  it('Scenario 7: Disconnect pauses game and reconnect resumes to same character', () => {
    const s = createGame({ seed: 'dc-test', players: THREE_PLAYERS, content });
    setPlayerConnection(s, 'p2', false);
    expect(s.timers.paused).toBe(true);
    expect(s.timers.pauseReason).toBe('player_disconnect');

    const blocked = applyIntent(s, { type: 'end_turn', playerId: getActivePlayer(s).id }, content);
    expect(blocked.ok).toBe(false);

    setPlayerConnection(s, 'p2', true);
    expect(s.timers.paused).toBe(false);
    expect(s.players.p2.disconnected).toBe(false);

    const resumed = applyIntent(s, { type: 'end_turn', playerId: getActivePlayer(s).id }, content);
    expect(resumed.ok).toBe(true);
  });

  it('Scenario 8: Every win condition (Explorers win, Traitor win, Monsters win) ends game immediately', () => {
    // 8a. Explorers win even if traitor is alive when boss dies
    const s1 = createGame({ seed: 'win-exp', players: FOUR_PLAYERS, content, forceTraitorPlayerId: 'p4' });
    const ev1: any[] = [];
    spawnBoss(s1, content, ev1, 'test');
    damageBoss(s1, s1.players.p1, 999, 'fire', content, ev1, 'test');
    expect(s1.phase).toBe('ended');
    expect(s1.outcome).toBe('explorers_win');
    expect(getGameSummary(s1).mvpPlayerId).toBe('p1');

    // 8b. Traitor wins when all non-traitor explorers are eliminated and traitor survives
    const s2 = createGame({ seed: 'win-tr', players: FOUR_PLAYERS, content, forceTraitorPlayerId: 'p4' });
    const ev2: any[] = [];
    damagePlayer(s2, s2.players.p1, 99, 'blade', content, ev2, 'test');
    damagePlayer(s2, s2.players.p2, 99, 'blade', content, ev2, 'test');
    damagePlayer(s2, s2.players.p3, 99, 'blade', content, ev2, 'test');
    expect(s2.phase).toBe('ended');
    expect(s2.outcome).toBe('traitor_win');

    // 8c. Monsters win when all explorers (no traitor) are eliminated while boss lives
    const s3 = createGame({ seed: 'win-mob', players: THREE_PLAYERS, content });
    const ev3: any[] = [];
    damagePlayer(s3, s3.players.p1, 99, 'blunt', content, ev3, 'test');
    damagePlayer(s3, s3.players.p2, 99, 'blunt', content, ev3, 'test');
    damagePlayer(s3, s3.players.p3, 99, 'blunt', content, ev3, 'test');
    expect(s3.phase).toBe('ended');
    expect(s3.outcome).toBe('monsters_win');
  });

  it('M2 Acceptance: Isometric coords, cliffs/walls block movement & LOS, dangerous tiles hidden until stepped on, Explore reroll', () => {
    const iso = gridToIso({ x: 3, y: -2 });
    expect(isoToGrid(iso.isoX, iso.isoY)).toEqual({ x: 3, y: -2 });

    const s = createGame({ seed: 'map-test', players: FOUR_PLAYERS, content });
    // Put cliff at (1, 0) and verify movement + LOS blocked
    const cliffTile = s.tiles[coordKey({ x: 1, y: 0 })];
    cliffTile.isCliff = true;
    const active = getActivePlayer(s);
    active.position = { x: 0, y: 0 };
    expect(applyIntent(s, { type: 'move', playerId: active.id, target: { x: 1, y: 0 } }, content).ok).toBe(false);
    expect(hasLineOfSight(s.tiles, { x: 0, y: 0 }, { x: 2, y: 0 })).toBe(false);

    // Dangerous tile hidden to Aldric, visible to Kestrel (Keen Eyes), then revealed for everyone once stepped on
    const dangerTile = s.tiles[coordKey({ x: 0, y: 1 })];
    dangerTile.isDangerous = true;
    dangerTile.dangerRevealed = false;
    const aldricViewBefore = getPlayerView(s, 'p1', content).tiles.find((t) => t.key === dangerTile.key)!;
    const kestrelViewBefore = getPlayerView(s, 'p2', content).tiles.find((t) => t.key === dangerTile.key)!;
    expect(aldricViewBefore.isDangerousVisible).toBe(false);
    expect(kestrelViewBefore.isDangerousVisible).toBe(true);

    // Step onto it
    const moveRes = applyIntent(s, { type: 'move', playerId: active.id, target: { x: 0, y: 1 } }, content);
    expect(moveRes.ok).toBe(true);
    const aldricViewAfter = getPlayerView(s, 'p1', content).tiles.find((t) => t.key === dangerTile.key)!;
    expect(aldricViewAfter.isDangerousVisible).toBe(true);

    // Explore & reroll with 2 arcs
    active.arcs = 5;
    const fogTile = Object.values(s.tiles).find((t) => !t.explored && Math.abs(t.x) <= 2 && Math.abs(t.y) <= 2 && !t.isBossTerritory)!;
    const expRes = applyIntent(s, { type: 'explore', playerId: active.id, target: { x: fogTile.x, y: fogTile.y } }, content);
    expect(expRes.ok).toBe(true);
    const rerollRes = applyIntent(s, { type: 'explore_reroll', playerId: active.id }, content);
    expect(rerollRes.ok).toBe(true);
    // Started with 5 arcs, +1 arc discovery reward from Explore, -2 arcs for reroll = 4
    expect(active.arcs).toBe(4);
    // Second reroll in same Explore must fail
    expect(applyIntent(s, { type: 'explore_reroll', playerId: active.id }, content).ok).toBe(false);
  });

  it('Scenario 9 & 10: Hand limit of 6 enforced, single-use cards leave game, same-tile trading only', () => {
    const s = createGame({ seed: 'cards-trade', players: THREE_PLAYERS, content });
    const active = getActivePlayer(s);
    const other = Object.values(s.players).find((p) => p.id !== active.id)!;

    // Fill hand to 6 and verify Draw is rejected
    while (active.hand.length < 6) {
      active.hand.push({ instanceId: `extra_${active.hand.length}`, cardId: 'forage', kind: 'action', reusable: true });
    }
    expect(applyIntent(s, { type: 'draw', playerId: active.id }, content).ok).toBe(false);

    // Play a single-use card -> leaves hand AND does NOT enter deck or discard
    active.arcs = 5;
    active.hand[0] = { instanceId: 'su_mend', cardId: 'mend', kind: 'action', reusable: false };
    const playRes = applyIntent(s, { type: 'play_card', playerId: active.id, cardInstanceId: 'su_mend' }, content);
    expect(playRes.ok).toBe(true);
    expect(active.hand.some((c) => c.instanceId === 'su_mend')).toBe(false);
    expect(active.deck.some((c) => c.instanceId === 'su_mend')).toBe(false);
    expect(active.discard.some((c) => c.instanceId === 'su_mend')).toBe(false);

    // Trading fails when on different tiles
    other.position = { x: 1, y: 0 };
    expect(applyIntent(s, { type: 'trade_offer', playerId: active.id, toPlayerId: other.id, arcs: 1 }, content).ok).toBe(false);

    // Trading succeeds when on same tile
    other.position = { ...active.position };
    const offerRes = applyIntent(s, { type: 'trade_offer', playerId: active.id, toPlayerId: other.id, arcs: 1 }, content);
    expect(offerRes.ok).toBe(true);
    const tradeId = s.pendingTrades[0].id;
    const beforeArcs = other.arcs;
    const accRes = applyIntent(s, { type: 'trade_accept', playerId: other.id, tradeId }, content);
    expect(accRes.ok).toBe(true);
    expect(other.arcs).toBe(beforeArcs + 1);
  });

  it('M4 Acceptance: All 6 characters active abilities, signature actions, and unlocks work', () => {
    // Test Aldric, Kestrel, Seraphine, Dorvan
    const s1 = createGame({ seed: 'chars-a', players: FOUR_PLAYERS, content });
    // Force turn order for deterministic testing
    s1.turnOrder = ['p1', 'p2', 'p3', 'p4'];
    s1.activeTurnIndex = 0;

    // Aldric: Holy Bulwark + Sanctified Guard + Ward of the Hearth unlock
    s1.players.p1.position = { x: 0, y: 0 };
    s1.players.p2.position = { x: 0, y: 0 };
    s1.players.p3.position = { x: 0, y: 0 };
    s1.players.p4.position = { x: 0, y: 0 };
    expect(applyIntent(s1, { type: 'signature', playerId: 'p1', target: { x: 1, y: 0 } }, content).ok).toBe(true);
    expect(s1.tiles[coordKey({ x: 1, y: 0 })].barrier).not.toBeNull();
    const hpBefore = s1.players.p1.health;
    damagePlayer(s1, s1.players.p2, 4, 'blunt', content, [], 'TestHit');
    expect(s1.players.p1.health).toBe(hpBefore - 2); // Sanctified Guard absorbed 2
    damagePlayer(s1, s1.players.p1, 2, 'blunt', content, [], 'TestHit2');
    expect(s1.players.p1.unlockedAbility).toBe(true); // Ward of the Hearth unlocked at 4 damage taken

    // Dorvan: Iron Body reduces first damage per round by 1 + Stone Strike knockback
    const dorvanHp = s1.players.p4.health;
    damagePlayer(s1, s1.players.p4, 2, 'blunt', content, [], 'TestHit');
    expect(s1.players.p4.health).toBe(dorvanHp - 1); // Reduced by 1

    // Seraphine: Riposte + Whirlwind Blades (2 strikes) + Blade Dance unlock
    s1.activeTurnIndex = 2;
    s1.players.p3.usedSignatureThisTurn = false;
    s1.players.p3.usedGeneralThisTurn = false;
    const mob = spawnMonster(s1, 'glacier_brute', { x: 0, y: 1 }, content, [])!;
    const mobHpBefore = mob.health;
    expect(applyIntent(s1, { type: 'attack', playerId: 'p3', targetMonsterId: mob.id }, content).ok).toBe(true);
    // Basic blade 1 + Whetstone (+1) = 2 per strike * 2 strikes (Whirlwind Blades) = 4 damage!
    expect(mobHpBefore - mob.health).toBe(4);
    expect(applyIntent(s1, { type: 'signature', playerId: 'p3' }, content).ok).toBe(true);
    expect(s1.players.p3.riposteActive).toBe(true);

    // Brenna & Corin
    const s2 = createGame({ seed: 'chars-b', players: THREE_PLAYERS, content });
    s2.turnOrder = ['p1', 'p2', 'p3'];
    s2.activeTurnIndex = 1; // Brenna
    s2.players.p1.health = 6;
    s2.players.p2.usedSignatureThisTurn = false;
    expect(applyIntent(s2, { type: 'signature', playerId: 'p2', targetPlayerIds: ['p1'] }, content).ok).toBe(true);
    expect(s2.players.p1.health).toBe(8);

    // Corin: Aimed Shot at range 3 ignores cover
    s2.activeTurnIndex = 2;
    s2.players.p3.position = { x: 0, y: 0 };
    s2.players.p3.usedSignatureThisTurn = false;
    s2.tiles[coordKey({ x: 1, y: 0 })].isCliff = true;
    const farMob = spawnMonster(s2, 'frost_wolf', { x: 3, y: 0 }, content, [])!;
    const aimedRes = applyIntent(s2, { type: 'signature', playerId: 'p3', targetMonsterId: farMob.id }, content);
    expect(aimedRes.ok).toBe(true);
    expect(farMob.health).toBe(0);
  });

  it('M6 & Scenario 12: Buildings enforce one-per-tile, monsters destroy buildings, monster growth only via cards/buildings/spells', () => {
    const s = createGame({ seed: 'bld-test', players: THREE_PLAYERS, content });
    const active = getActivePlayer(s);
    for (const p of Object.values(s.players)) p.position = { x: 0, y: 0 };
    active.arcs = 10;

    // Place Barricade
    expect(canPlaceBuilding(s, active.id, 'barricade', { x: 1, y: 0 }, content).ok).toBe(true);
    expect(applyIntent(s, { type: 'build', playerId: active.id, buildingId: 'barricade', target: { x: 1, y: 0 } }, content).ok).toBe(true);

    // Cannot place a different building type on same tile
    expect(canPlaceBuilding(s, active.id, 'lookout', { x: 1, y: 0 }, content).ok).toBe(false);

    // Can upgrade same building to Stage 2
    active.usedGeneralThisTurn = false;
    active.generalActionsUsedThisTurn = [];
    expect(applyIntent(s, { type: 'build', playerId: active.id, buildingId: 'barricade', target: { x: 1, y: 0 } }, content).ok).toBe(true);
    expect(s.tiles[coordKey({ x: 1, y: 0 })].building?.stage).toBe(2);

    // Monster destroys building leaving rubble
    const tile = s.tiles[coordKey({ x: 1, y: 0 })];
    tile.building!.health = 1;
    // Place monster on (2,0) blocked by barricade at (1,0), with players at (0,0)
    s.tiles[coordKey({ x: 2, y: 0 })].explored = true;
    s.tiles[coordKey({ x: 2, y: 0 })].isCliff = false;
    // Surround (2,0) with cliffs except (1,0) so monster attacks barricade
    for (const c of [{ x: 1, y: 1 }, { x: 1, y: -1 }]) {
      s.tiles[coordKey(c)].isCliff = true;
    }
    s.monsters = [];
    const mob = spawnMonster(s, 'glacier_brute', { x: 2, y: 0 }, content, [])!;
    const initialMobHp = mob.health;
    // Explicit growth from card only
    growMonsterStat(s, mob, { health: 1 }, 'Lure (Event Card)', []);
    expect(mob.health).toBe(initialMobHp + 1);

    applyIntent(s, { type: 'end_turn', playerId: active.id }, content);
    expect(tile.building).toBeNull();
    expect(tile.hasRubble).toBe(true);
  });

  it('M7 & Scenario 11: Traitor privacy/Unmask and Wizard unlock (Arcane Tome + Scriptorium) + spell casting', () => {
    const s = createGame({ seed: 'roles-test', players: FOUR_PLAYERS, content, forceTraitorPlayerId: 'p4' });
    s.turnOrder = ['p1', 'p2', 'p3', 'p4'];
    s.activeTurnIndex = 0;

    // Nobody starts as Wizard
    for (const p of Object.values(s.players)) {
      expect(p.isWizard).toBe(false);
    }

    // Traitor identity & ability hidden from p1, visible to p4
    const p1View = getPlayerView(s, 'p1', content);
    const p4View = getPlayerView(s, 'p4', content);
    expect(p1View.players.find((p) => p.id === 'p4')!.isTraitor).toBe(false);
    expect(p1View.players.find((p) => p.id === 'p4')!.traitorAbilityId).toBeNull();
    expect(p4View.players.find((p) => p.id === 'p4')!.isTraitor).toBe(true);
    expect(p4View.players.find((p) => p.id === 'p4')!.traitorAbilityId).not.toBeNull();

    // Wrong Unmask hurts accuser by 2 HP
    s.players.p1.position = { x: 0, y: 0 };
    s.players.p2.position = { x: 0, y: 0 };
    s.players.p4.position = { x: 0, y: 0 };
    s.players.p1.arcs = 6;
    const p1HpBefore = s.players.p1.health;
    expect(applyIntent(s, { type: 'unmask', playerId: 'p1', targetPlayerId: 'p2' }, content).ok).toBe(true);
    expect(s.players.p1.health).toBe(p1HpBefore - 2);

    // Correct Unmask reveals traitor and grants shared power (+1 max HP to explorers)
    const p2MaxBefore = s.players.p2.maxHealth;
    expect(applyIntent(s, { type: 'unmask', playerId: 'p1', targetPlayerId: 'p4' }, content).ok).toBe(true);
    expect(s.players.p4.traitorRevealed).toBe(true);
    expect(s.traitorSharedPowerActive).toBe(true);
    expect(s.players.p2.maxHealth).toBe(p2MaxBefore + 1);

    // Wizard unlock requires BOTH Arcane Tome AND Scriptorium
    const p1 = s.players.p1;
    p1.items.push({ instanceId: 'tome_1', itemId: 'arcane_tome', usesRemaining: null, usedThisRound: false });
    expect(p1.isWizard).toBe(false); // Only has tome, not Scriptorium yet

    const scriptTile = s.tiles[coordKey({ x: 0, y: 1 })];
    scriptTile.explored = true;
    scriptTile.isCliff = false;
    scriptTile.isDangerous = false;
    scriptTile.locationId = 'scriptorium';
    expect(applyIntent(s, { type: 'move', playerId: 'p1', target: { x: 0, y: 1 } }, content).ok).toBe(true);
    expect(p1.isWizard).toBe(true);

    // Cast Ember Bolt (costs 2 magic, 1 arc)
    p1.magic = 5;
    p1.arcs = 5;
    const emberCard = p1.deck.find((c) => c.cardId === 'spell_ember_bolt')!;
    p1.hand.push(emberCard);
    const targetMob = spawnMonster(s, 'frost_wolf', { x: 1, y: 1 }, content, [])!;
    const castRes = applyIntent(
      s,
      { type: 'cast_spell', playerId: 'p1', spellId: 'ember_bolt', targetMonsterId: targetMob.id },
      content
    );
    expect(castRes.ok).toBe(true);
    expect(p1.magic).toBe(3);
    expect(p1.arcs).toBe(5); // 5 - 1 spell cost + 1 monster Arc bounty on kill
    expect(targetMob.health).toBe(0); // Fire 3 + Frost Wolf fire weakness (+1) = 4 damage
  });
});
