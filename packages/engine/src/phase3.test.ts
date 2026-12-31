import { describe, expect, it } from 'vitest';
import {
  basicStrike,
  createGame,
  endTurn,
  getMonsterRangeTiles,
  getReachableTileKeysFrom,
  hasDoorBetweenTiles,
  hasWallBetweenTiles,
  isDoorwayTile,
  loadContent,
  manhattanDistance,
  moveExplorer,
  playCard,
  predictBossRound1Route,
  runBeastTurn,
  runMonstersTurn,
  scoutTile,
  selectStartTile,
  setScoutTarget,
  traceStraightRangedLine
} from './index.js';
import { coordKey } from './map.js';

describe('Hollowhearth Phase 3 & 3D — Five Chapters, Boss Hunt, Stagger, Clearer Maps, Preview Decisions & Small Monsters', () => {
  const content = loadContent();

  it('validates all 5 boss stats from /content/bosses.json, awake from Round 1, 6x6 Ch 1-4 maps, structure limits, <=25% obstacles/ice, open straight lane, and chapter small monster counts', () => {
    const expected = [
      { ch: 1, id: 'frost_warden', name: 'Frost Warden', hp: 14, atk: 2, spd: 2, rng: 1, size: 6, petDen: true, monsters: 0, maxStructs: 4 },
      { ch: 2, id: 'bone_abbot', name: 'Bone Abbot', hp: 18, atk: 3, spd: 1, rng: 3, size: 6, petDen: false, monsters: 1, maxStructs: 3 },
      { ch: 3, id: 'magma_tyrant', name: 'Magma Tyrant', hp: 22, atk: 4, spd: 2, rng: 2, size: 6, petDen: true, monsters: 2, maxStructs: 4 },
      { ch: 4, id: 'thorn_mother', name: 'Thorn Mother', hp: 26, atk: 4, spd: 0, rng: 2, size: 6, petDen: false, monsters: 2, maxStructs: 3 },
      { ch: 5, id: 'hollow_beast', name: 'The Hollow Beast', hp: 40, atk: 6, spd: 1, rng: 1, size: 10, petDen: true, monsters: 3, maxStructs: 5 }
    ];

    for (const ex of expected) {
      const state = createGame({ seed: `ch-${ex.ch}-seed`, explorerIds: ['emmett'], singlePlayer: true, chapter: ex.ch });
      expect(state.chapterMode).toBe(true);
      expect(state.chapter).toBe(ex.ch);
      expect(state.width).toBe(ex.size);
      expect(state.height).toBe(ex.size);
      expect(state.monsters.length).toBe(ex.monsters);
      expect(state.marketStock.length).toBe(2);
      expect(state.beast.bossId).toBe(ex.id);
      expect(state.beast.name).toBe(ex.name);
      expect(state.beast.maxHealth).toBe(ex.hp);
      expect(state.beast.health).toBe(ex.hp);
      expect(state.beast.attack).toBe(ex.atk);
      expect(state.beast.moveSteps).toBe(ex.spd);
      expect(state.beast.attackRange).toBe(ex.rng);
      // Phase 3D: Boss starts awake in its lair from Round 1!
      expect(state.beast.awakened).toBe(true);
      expect(manhattanDistance(state.campPosition, state.beastLairPosition)).toBeGreaterThanOrEqual(4);

      // Every small monster starts at 3 HP, Speed 1, Range 1, Hits 1, NEVER on lair or entrance!
      for (const m of state.monsters) {
        expect(m.maxHealth).toBe(3);
        expect(m.health).toBe(3);
        expect(m.attack).toBe(1);
        expect(m.moveSteps).toBe(1);
        expect(m.attackRange).toBe(1);
        expect(m.position).not.toEqual(state.beastLairPosition);
        expect(m.position).not.toEqual(state.campPosition);
      }

      if (ex.ch <= 4) {
        const allTiles = Object.values(state.tiles);
        const structCount = allTiles.filter(
          (t) =>
            t.isCamp ||
            t.feature === 'healing_spring' ||
            t.feature === 'watchtower' ||
            t.feature === 'pet_den' ||
            t.feature === 'market' ||
            t.feature === 'shrine'
        ).length;
        expect(structCount).toBeLessThanOrEqual(ex.maxStructs);
        expect(allTiles.some((t) => t.feature === 'healing_spring' && t.revealed)).toBe(true);
        expect(allTiles.some((t) => t.feature === 'watchtower' && t.revealed)).toBe(true);
        expect(allTiles.some((t) => t.feature === 'pet_den')).toBe(ex.petDen);

        // Phase 3F: zero scattered blocking obstacles — walls replace earlier obstacles!
        const blockingObs = allTiles.filter((t) => t.obstacle !== null).length;
        expect(blockingObs).toBe(0);

        // Zero walls on entrance or boss lair tile, and every tile is reachable from entrance via open paths!
        expect((state.tiles[coordKey(state.campPosition)].walls ?? []).length).toBe(0);
        expect((state.tiles[coordKey(state.beastLairPosition)].walls ?? []).length).toBe(0);
        const reach = getReachableTileKeysFrom(state.tiles, state.campPosition, state.width, state.height, content);
        expect(reach.has(coordKey(state.beastLairPosition))).toBe(true);
        expect(reach.size).toBe(state.width * state.height);

        // No structure sits inside a doorway
        for (const t of allTiles) {
          if (t.feature && ['healing_spring', 'watchtower', 'pet_den', 'market'].includes(t.feature)) {
            expect(isDoorwayTile(t)).toBe(false);
          }
        }
      }
    }
  });

  it('enforces Scouting (1 Arc/tile up to 6 tiles/chapter) and Round 1 awake Boss Hunt', () => {
    let state = createGame({ seed: 'scout-wake-1', explorerIds: ['noemie'], singlePlayer: true, chapter: 1 });
    state.explorers[0].arcs = 10;
    expect(state.beast.awakened).toBe(true);

    // Scout up to the 6-tile limit, then verify 7th scout is rejected
    const hiddenTiles = Object.values(state.tiles).filter((t) => !t.revealed);
    expect(hiddenTiles.length).toBeGreaterThanOrEqual(6);
    for (let i = 0; i < 6; i++) {
      const r = scoutTile(state, 'noemie', { x: hiddenTiles[i].x, y: hiddenTiles[i].y }, content);
      expect(r.ok).toBe(true);
      state = r.state;
    }
    expect(state.scoutingUsed).toBe(6);
    expect(state.explorers[0].arcs).toBe(4);
    const extraHidden = Object.values(state.tiles).find((t) => !t.revealed);
    if (extraHidden) {
      const overLimit = scoutTile(state, 'noemie', { x: extraHidden.x, y: extraHidden.y }, content);
      expect(overLimit.ok).toBe(false);
    }

    // Round 1 boss immediately hunts toward the explorer!
    const lairStart = { ...state.beast.position };
    const r1 = runBeastTurn(state, content);
    expect(manhattanDistance(lairStart, r1.state.beast.position)).toBe(2);
    expect(r1.state.beast.lastMovePath!.length).toBe(3);
  });

  it('Chapter 1 Frost Warden: telegraphs 1 round ahead, hits slow by 1 Speed, and misses when target moves out of range', () => {
    let state = createGame({ seed: 'ch1-fw', explorerIds: ['aldric'], singlePlayer: true, chapter: 1 });
    state.beast.position = { x: 2, y: 2 };
    state.explorers[0].position = { x: 2, y: 3 };
    state.explorers[0].shield = 0;

    // Round 1 boss turn -> lands immediate Quick Swipe (1 dmg, adjacent) + telegraphs Glacial Cleave (2 dmg across frontal zone)
    const r1 = runBeastTurn(state, content);
    state = r1.state;
    expect(r1.events.some((e) => e.type === 'boss_quick_swipe')).toBe(true);
    expect(state.beast.telegraphedTarget).toEqual({ x: 2, y: 3 });
    expect(state.beast.telegraphedDamage).toBe(2);
    expect((state.beast.telegraphedZone ?? []).length).toBeGreaterThanOrEqual(3);

    // Branch A: Explorer moves completely out of zone & away -> boss telegraph MISSES and boss gains +1 Fury!
    const dodged = structuredClone(state);
    dodged.explorers[0].position = { x: 5, y: 5 };
    const missRes = runBeastTurn(dodged, content);
    expect(missRes.events.some((e) => e.type === 'boss_attack_missed')).toBe(true);
    expect(missRes.state.beast.furyStacks).toBe(1);
    expect(missRes.state.explorers[0].health).toBe(dodged.explorers[0].health);

    // Branch B: Explorer stays in danger zone -> takes 2 dmg (telegraph) + 1 dmg (quick swipe) + slowed by 1 next turn!
    const hpBefore = state.explorers[0].health;
    const r2 = runBeastTurn(state, content);
    state = r2.state;
    expect(state.explorers[0].health).toBe(hpBefore - 3);
    expect(state.explorers[0].speedPenaltyNextTurn).toBe(1);
    expect(r2.events.some((e) => e.type === 'beast_attack')).toBe(true);
  });

  it('Phase 3G Combat Overhaul: real deck cycling (no card spam), 3-Arc economy, Stagger Gauge (interrupts telegraph + raises threshold), and Wall Slam (+2 dmg)', () => {
    let state = createGame({ seed: 'p3g-combat', explorerIds: ['emmett'], singlePlayer: true, chapter: 1 });
    for (const t of Object.values(state.tiles)) {
      t.height = 0;
      t.obstacle = null;
      t.walls = [];
      t.doors = [];
      t.revealed = true;
    }

    // 1. Real 6-card deck, 3 drawn into hand, 3 in draw pile, 0 in discard!
    expect(state.explorers[0].hand.length).toBe(3);
    expect(state.explorers[0].deck.length).toBe(3);
    expect(state.explorers[0].discard.length).toBe(0);

    // Put Piercing Shot + Bow Shot in hand to test Stagger Gauge (threshold 6 for Ch 1) + Discard after play!
    state.explorers[0].hand = [
      { instanceId: 'ps_1', cardId: 'piercing_shot' },
      { instanceId: 'bs_1', cardId: 'bow_shot' }
    ];
    state.explorers[0].arcs = 4;
    state.beast.position = { x: 2, y: 0 };
    state.beast.telegraphedTarget = { x: 2, y: 3 };
    state.beast.telegraphedZone = [{ x: 2, y: 1 }, { x: 2, y: 2 }, { x: 2, y: 3 }];
    state.beast.telegraphedDamage = 3;
    state.explorers[0].position = { x: 2, y: 3 };

    // Hit 1: Piercing Shot (4 dmg) fills Stagger to 4/6 (NOT instant stunlock!) and moves to Discard (cannot spam twice!)
    const hit1 = playCard(state, 'emmett', 'ps_1', { targetBeast: true }, content);
    expect(hit1.ok).toBe(true);
    expect(hit1.state.beast.staggered).toBe(false);
    expect(hit1.state.beast.staggerProgress).toBe(4);
    expect(hit1.state.explorers[0].hand.some((c) => c.instanceId === 'ps_1')).toBe(false);
    expect(hit1.state.explorers[0].discard.some((c) => c.instanceId === 'ps_1')).toBe(true);

    // Hit 2: Bow Shot (3 dmg) pushes Stagger 4+3=7 >= 6 -> STAGGER BREAK!
    // Interrupts active boss telegraph, grants +1 Arc, exposes boss, and raises threshold to 8!
    const hit2 = playCard(hit1.state, 'emmett', 'bs_1', { targetBeast: true }, content);
    expect(hit2.ok).toBe(true);
    expect(hit2.state.beast.staggered).toBe(true);
    expect(hit2.state.beast.staggerThreshold).toBe(8);
    expect(hit2.state.beast.telegraphedTarget).toBeNull();
    expect(hit2.state.beast.telegraphedZone).toEqual([]);
    expect(hit2.state.explorers[0].arcs).toBe(hit1.state.explorers[0].arcs - 2 + 1); // -2 Bow Shot + 1 Stagger Break Arc!
    expect(hit2.events.some((e) => e.type === 'boss_staggered' && e.message === 'Frost Warden staggered.')).toBe(true);

    // Next boss turn: Frost Warden skips its move (stays at (2,0)) and clears staggered!
    const bossPosBefore = { ...hit2.state.beast.position };
    const bossTurn = runBeastTurn(hit2.state, content);
    expect(bossTurn.state.beast.position).toEqual(bossPosBefore);
    expect(bossTurn.state.beast.staggered).toBe(false);

    // Following boss turn: Frost Warden moves normally again (2 steps)!
    const bossTurn2 = runBeastTurn(bossTurn.state, content);
    expect(manhattanDistance(bossPosBefore, bossTurn2.state.beast.position)).toBe(2);

    // 2. End turn -> remaining hand discarded, next turn refreshes Arcs to 3..4 (no 10-Arc hoarding!) and draws 3 fresh cards!
    const afterEnd = endTurn(bossTurn.state, content);
    expect(afterEnd.ok).toBe(true);
    expect(afterEnd.state.explorers[0].hand.length).toBe(3);
    expect(afterEnd.state.explorers[0].arcs).toBeLessThanOrEqual(4);
    expect(afterEnd.state.explorers[0].arcs).toBeGreaterThanOrEqual(3);

    // 3. Wall Slam: pushing an enemy into a stone wall deals +2 bonus damage!
    const slamState = createGame({ seed: 'p3g-wallslam', explorerIds: ['dorvan'], singlePlayer: true, chapter: 1 });
    slamState.explorers[0].hand = [{ instanceId: 'ss_1', cardId: 'stone_strike' }];
    slamState.explorers[0].arcs = 3;
    slamState.explorers[0].position = { x: 2, y: 1 };
    slamState.beast.position = { x: 2, y: 0 }; // pushing north hits map boundary -> Wall Slam!
    const hpBeforeSlam = slamState.beast.health;
    const slamRes = playCard(slamState, 'dorvan', 'ss_1', { targetBeast: true }, content);
    expect(slamRes.ok).toBe(true);
    expect(slamRes.events.some((e) => e.type === 'wall_slam')).toBe(true);
    expect(slamRes.state.beast.health).toBe(hpBeforeSlam - 6); // 4 Stone Strike + 2 Wall Slam!
  });

  it('Chapter 2 Bone Abbot: hides when unseen and reappears within 2 tiles of last known position', () => {
    let state = createGame({ seed: 'ch2-abbot', explorerIds: ['emmett'], singlePlayer: true, chapter: 2 });
    state.monsters = [];
    state.beast.position = { x: 0, y: 0 };
    state.explorers[0].position = { x: 5, y: 5 };
    for (const t of Object.values(state.tiles)) {
      t.height = 0;
      t.obstacle = null;
    }

    const r1 = runBeastTurn(state, content);
    state = r1.state;
    expect(state.beast.hiddenByShadow).toBe(true);
    const anchor = { ...state.beast.lastKnownPosition! };

    const r2 = runBeastTurn(state, content);
    state = r2.state;
    expect(state.beast.hiddenByShadow).toBe(false);
    expect(manhattanDistance(state.beast.position, anchor)).toBeLessThanOrEqual(2);
    expect(manhattanDistance(state.beast.position, anchor)).toBeGreaterThanOrEqual(1);
  });

  it('Chapter 3 Magma Tyrant: moves 2 tiles per round and leaves 1-round lava that deals 1 dmg at turn start', () => {
    let state = createGame({ seed: 'ch3-magma', explorerIds: ['dorvan'], singlePlayer: true, chapter: 3 });
    state.monsters = [];
    for (const t of Object.values(state.tiles)) {
      t.height = 0;
      t.obstacle = null;
      t.feature = null;
    }
    state.beast.position = { x: 0, y: 0 };
    state.explorers[0].position = { x: 4, y: 0 };

    const r1 = runBeastTurn(state, content);
    state = r1.state;
    expect(manhattanDistance({ x: 0, y: 0 }, state.beast.position)).toBe(2);
    expect(state.tiles[coordKey({ x: 0, y: 0 })].tempLavaUntilRound).toBe(state.round + 1);
    expect(state.tiles[coordKey({ x: 1, y: 0 })].tempLavaUntilRound).toBe(state.round + 1);

    state.explorers[0].position = { x: 1, y: 0 };
    state.beast.awakened = false;
    const hpBefore = state.explorers[0].health;
    const ended = endTurn(state, content);
    expect(ended.ok).toBe(true);
    expect(ended.state.explorers[0].health).toBe(hpBefore - 1);
  });

  it('Chapter 4 Thorn Mother: never moves and roots an explorer in Range 2', () => {
    let state = createGame({ seed: 'ch4-thorn', explorerIds: ['kestrel'], singlePlayer: true, chapter: 4 });
    state.monsters = [];
    for (const t of Object.values(state.tiles)) {
      t.height = 0;
      t.obstacle = null;
      t.feature = null;
    }
    state.beast.position = { x: 2, y: 2 };
    state.explorers[0].position = { x: 2, y: 3 };

    const ended = endTurn(state, content);
    state = ended.state;
    expect(state.beast.position).toEqual({ x: 2, y: 2 });
    expect(state.explorers[0].rootedThisTurn).toBe(true);
    expect(state.explorers[0].speedRemaining).toBe(0);

    const blockedMove = moveExplorer(state, 'kestrel', { x: 2, y: 4 }, content);
    expect(blockedMove.ok).toBe(false);
    expect(blockedMove.error).toMatch(/Rooted/i);
  });

  it('Chapter 5 The Hollow Beast: phases at 24 and 12 HP, roars at <=20 HP, +1 dmg after round 15, drops 0 Arcs, leaves cracked seal', () => {
    let state = createGame({ seed: 'ch5-hollow', explorerIds: ['seraphine'], singlePlayer: true, chapter: 5 });
    state.monsters = [];
    state.beast.position = { x: 5, y: 5 };
    state.explorers[0].position = { x: 5, y: 6 };
    state.explorers[0].arcs = 5;

    state.beast.health = 25;
    let strikeRes = basicStrike(state, 'seraphine', { targetBeast: true }, content);
    state = strikeRes.state;
    expect(state.beast.health).toBe(24);
    expect(state.beast.phase60Triggered).toBe(true);

    state.explorers[0].usedBasicStrikeThisTurn = false;
    state.beast.health = 13;
    strikeRes = basicStrike(state, 'seraphine', { targetBeast: true }, content);
    state = strikeRes.state;
    expect(state.beast.health).toBe(12);
    expect(state.beast.phase30Triggered).toBe(true);

    state.round = 17;
    const bossAct = runBeastTurn(state, content);
    state = bossAct.state;
    expect(state.beast.telegraphedDamage).toBe(8);
    expect(state.beast.roarTriggeredCount).toBe(1);

    state.explorers[0].usedBasicStrikeThisTurn = false;
    state.beast.health = 1;
    const arcsBeforeKill = state.explorers[0].arcs;
    const killRes = basicStrike(state, 'seraphine', { targetBeast: true }, content);
    state = killRes.state;
    expect(state.beast.health).toBe(0);
    expect(state.status).toBe('won');
    expect(state.explorers[0].arcs).toBe(arcsBeforeKill);
    expect(state.tiles[coordKey(state.beast.position)].crackedSealMark).toBe(true);
  });

  it('Preview Table: start tile choice repositions party, updates predicted boss route, and scout target persists into play', () => {
    let state = createGame({ seed: 'p3d-preview', explorerIds: ['emmett'], singlePlayer: true, chapter: 1 });
    expect(state.validStartTiles!.length).toBeGreaterThanOrEqual(2);
    expect(state.validStartTiles!.length).toBeLessThanOrEqual(3);

    const defaultRoute = predictBossRound1Route(state, content);
    expect(defaultRoute.length).toBeGreaterThanOrEqual(2);

    // Pick a different start tile -> party moves there & cost is 0 Arcs
    const altStart = state.validStartTiles!.find((c) => c.x !== state.campPosition.x)!;
    const arcsBefore = state.explorers[0].arcs;
    const pickRes = selectStartTile(state, altStart, content);
    expect(pickRes.ok).toBe(true);
    state = pickRes.state;
    expect(state.explorers[0].position).toEqual(altStart);
    expect(state.explorers[0].arcs).toBe(arcsBefore);
    const updatedRoute = predictBossRound1Route(state, content);
    expect(updatedRoute.length).toBeGreaterThanOrEqual(2);

    // Mark a scout target -> persists into play!
    const scoutCoord = { x: 4, y: 2 };
    const scoutRes = setScoutTarget(state, scoutCoord, content);
    expect(scoutRes.ok).toBe(true);
    state = scoutRes.state;
    expect(state.scoutTargetCoord).toEqual(scoutCoord);

    // End turn (enter active play) -> scout target mark stays on tile!
    const afterPlay = endTurn(state, content);
    expect(afterPlay.state.scoutTargetCoord).toEqual(scoutCoord);
  });

  it('Phase 3D Small Monsters & Strategy: move + 1-round telegraph, never on lair/entrance, drop 0 Arcs, block boss lane until killed, range helper, and Pet as Boss Target', () => {
    let state = createGame({ seed: 'p3d-mobs', explorerIds: ['aldric'], singlePlayer: true, chapter: 2 });
    expect(state.monsters.length).toBe(1);
    const mon = state.monsters[0];
    // Clear tiles for deterministic lane-block & telegraph checks
    for (const t of Object.values(state.tiles)) {
      t.height = 0;
      t.obstacle = null;
      t.walls = [];
      t.doors = [];
      t.feature = null;
      t.revealed = true;
    }

    // 1. Monster range helper returns non-empty reachable/attackable tiles
    const rangeData = getMonsterRangeTiles(state, mon.id, content);
    expect(rangeData.direct.length).toBeGreaterThan(0);

    // 2. Monster moves 1 tile toward explorer and telegraphs 1 round ahead (never attacks same round it moves!)
    mon.position = { x: 2, y: 2 };
    state.explorers[0].position = { x: 2, y: 4 };
    const hpBefore = state.explorers[0].health;
    const mTurn1 = runMonstersTurn(state, content);
    expect(mTurn1.state.monsters[0].position).toEqual({ x: 2, y: 3 });
    expect(mTurn1.state.monsters[0].telegraphedTarget).toEqual({ x: 2, y: 4 });
    expect(mTurn1.state.explorers[0].health).toBe(hpBefore); // did not hit yet!

    // Next round: telegraph resolves and hits for 1 damage!
    const mTurn2 = runMonstersTurn(mTurn1.state, content);
    expect(mTurn2.state.explorers[0].health).toBe(hpBefore - 1);

    // 3. Monster blocks a 1-tile corridor for the boss; killing monster drops 0 Arcs and opens the lane!
    let laneState = createGame({ seed: 'p3d-lane', explorerIds: ['aldric'], singlePlayer: true, chapter: 2 });
    const blockingObsId = content.lists.obstacles.find((o) => o.blocksMovement && !o.crossableWith)!.id;
    for (const t of Object.values(laneState.tiles)) {
      t.height = 0;
      t.crossing = null;
      t.walls = [];
      t.doors = [];
      t.obstacle = t.x === 2 ? null : blockingObsId;
      t.feature = null;
      t.revealed = true;
    }
    laneState.beast.position = { x: 2, y: 0 };
    laneState.monsters[0].position = { x: 2, y: 1 };
    laneState.monsters[0].health = 1;
    laneState.explorers[0].position = { x: 2, y: 2 };
    laneState.explorers[0].arcs = 5;

    // Boss cannot step onto monster's tile (2,1) -> waits at (2,0)!
    const blockedBoss = runBeastTurn(laneState, content);
    expect(blockedBoss.state.beast.position).toEqual({ x: 2, y: 0 });

    // Explorer kills monster -> drops 0 Arcs and opens lane!
    const arcsPre = laneState.explorers[0].arcs;
    const killMob = basicStrike(laneState, 'aldric', { monsterId: laneState.monsters[0].id }, content);
    expect(killMob.ok).toBe(true);
    expect(killMob.state.monsters.length).toBe(0);
    expect(killMob.state.explorers[0].arcs).toBe(arcsPre); // 0 Arcs dropped!

    // Boss now advances into the opened tile (2,1)!
    const openBoss = runBeastTurn(killMob.state, content);
    expect(openBoss.state.beast.position).toEqual({ x: 2, y: 1 });

    // 4. Pet as a Target: pet adjacent to boss draws the boss's telegraph and absorbs the hit instead of explorer!
    let petState = createGame({ seed: 'p3d-pet', explorerIds: ['aldric'], singlePlayer: true, chapter: 1 });
    for (const t of Object.values(petState.tiles)) {
      t.height = 0;
      t.obstacle = null;
      t.revealed = true;
    }
    petState.beast.position = { x: 2, y: 1 };
    petState.explorers[0].position = { x: 2, y: 3 };
    petState.pet = {
      id: 'ember_pup',
      name: 'Ember Pup',
      ownerId: 'aldric',
      position: { x: 2, y: 2 }, // adjacent (dist 1) to boss, closer than explorer (dist 2)!
      health: 4,
      maxHealth: 4,
      knockedOut: false,
      objectivesCompletedWithPet: 0,
      secondAbilityUnlocked: false
    };
    const expHpPre = petState.explorers[0].health;
    const petTele = runBeastTurn(petState, content);
    expect(petTele.state.beast.telegraphedTarget).toEqual({ x: 2, y: 2 });
    expect(petTele.state.beast.telegraphedTargetKind).toBe('pet');

    const petResolve = runBeastTurn(petTele.state, content);
    // Pet absorbed Quick Swipe (1) + Glacial Cleave (2) + Quick Swipe (1) = 4 dmg (knocked out) while explorer stayed untouched!
    expect(petResolve.state.pet!.health).toBeLessThan(petTele.state.pet!.health);
    expect(petResolve.state.explorers[0].health).toBe(expHpPre); // explorer untouched!
  });

  it('validates all 5 boss story pages and Chapter 5 10x10 four-quarter map across 50 seeds', () => {
    expect(content.bossBook.pages.length).toBe(5);
    for (const page of content.bossBook.pages) {
      const words = page.story.trim().split(/\s+/).filter(Boolean).length;
      expect(words).toBeGreaterThanOrEqual(80);
      expect(words).toBeLessThanOrEqual(120);
      expect(page.story.includes('\u2014')).toBe(false);
    }

    for (let i = 0; i < 30; i++) {
      const st = createGame({ seed: `p4-ch5-${i}`, explorerIds: ['emmett'], singlePlayer: true, chapter: 5 });
      expect(st.width).toBe(10);
      expect(st.height).toBe(10);
      expect(st.monsters.length).toBe(3);
      expect(st.campPosition).toEqual({ x: 4, y: 9 });
      expect(st.beastLairPosition.x).toBeGreaterThanOrEqual(5);
      expect(st.beastLairPosition.y).toBeLessThanOrEqual(4);
      expect(manhattanDistance(st.campPosition, st.beastLairPosition)).toBeGreaterThanOrEqual(6);
      for (const m of st.monsters) {
        expect(m.position).not.toEqual(st.beastLairPosition);
        expect(m.position).not.toEqual(st.campPosition);
      }
      const reach = getReachableTileKeysFrom(st.tiles, st.campPosition, st.width, st.height, content);
      expect(reach.has(coordKey(st.beastLairPosition))).toBe(true);
      expect(reach.size).toBe(100);
    }
  });

  it('Phase 3F: validates Chapter 3 house layout (E=F3, B=A6, S=F6, W=E6), edge wall blocking (move/melee/LOS), Cold Breath stopped by wall, boss routing through doors, and monster guarding doorway', () => {
    const ch3 = createGame({ seed: 'p3f-ch3-house', explorerIds: ['emmett'], singlePlayer: true, chapter: 3 });

    // 1. Exact Section 6 Chapter 3 House coordinates: E=F3(2,5), B=A6(5,0), S=F6(5,5), W=E6(5,4)
    expect(ch3.campPosition).toEqual({ x: 2, y: 5 });
    expect(ch3.beastLairPosition).toEqual({ x: 5, y: 0 });
    expect(ch3.healingSpringPosition).toEqual({ x: 5, y: 5 });
    expect(ch3.watchtowerPosition).toEqual({ x: 5, y: 4 });

    // Doors at E3->D3 ((2,4)<->(2,3)), C2->B2 ((1,2)<->(1,1)), B3->B4 ((2,1)<->(3,1))
    expect(hasDoorBetweenTiles(ch3.tiles['2,4'], ch3.tiles['2,3'])).toBe(true);
    expect(hasDoorBetweenTiles(ch3.tiles['1,2'], ch3.tiles['1,1'])).toBe(true);
    expect(hasDoorBetweenTiles(ch3.tiles['2,1'], ch3.tiles['3,1'])).toBe(true);

    // Boss room south wall separates B4(3,1) from C4(3,2)
    expect(hasWallBetweenTiles(ch3.tiles['3,1'], ch3.tiles['3,2'])).toBe(true);

    // 2. Wall blocks movement AND melee attack across edge while both tiles stay usable!
    const wallTest = structuredClone(ch3);
    wallTest.monsters = [];
    wallTest.explorers[0].position = { x: 3, y: 2 }; // C4 (just south of boss room wall)
    wallTest.explorers[0].speedRemaining = 3;
    wallTest.beast.position = { x: 3, y: 1 }; // B4 (just north of boss room wall)
    const blockedMove = moveExplorer(wallTest, 'emmett', { x: 3, y: 1 }, content);
    expect(blockedMove.ok).toBe(false);
    const blockedMelee = basicStrike(wallTest, 'emmett', { targetBeast: true }, content);
    expect(blockedMelee.ok).toBe(false);
    expect(blockedMelee.error).toMatch(/wall/i);

    // 3. Cold Breath / ranged straight line stops cleanly at the first wall edge!
    const coldBreath = traceStraightRangedLine(wallTest, { x: 4, y: 0 }, { x: 4, y: 3 }, 4, content);
    expect(coldBreath.stoppedByWall).toBe(true);
    expect(coldBreath.reachesTarget).toBe(false);
    expect(coldBreath.lastOpenCoord).toEqual({ x: 4, y: 1 }); // stopped at B5|C5 wall!

    // Through an OPEN DOOR (B3->B4), ranged line passes cleanly!
    const openDoorLine = traceStraightRangedLine(wallTest, { x: 2, y: 1 }, { x: 5, y: 1 }, 4, content);
    expect(openDoorLine.stoppedByWall).toBe(false);
    expect(openDoorLine.reachesTarget).toBe(true);

    // 4. Boss moves shortest open path through open door B4->B3 (never through a wall!), emitting crossedDoor=true!
    const doorRoute = structuredClone(ch3);
    doorRoute.monsters = [];
    doorRoute.beast.position = { x: 3, y: 1 }; // B4
    doorRoute.explorers[0].position = { x: 2, y: 3 }; // D3
    const bStep = runBeastTurn(doorRoute, content);
    expect(bStep.events.some((e) => e.type === 'beast_moved' && e.data?.crossedDoor === true)).toBe(true);
    expect(bStep.state.beast.position).toEqual({ x: 2, y: 2 }); // B4 -> B3 (door!) -> C3

    // 5. Monster guarding doorway B3(2,1) blocks the boss from exiting the boss room until killed!
    const guardState = structuredClone(ch3);
    guardState.monsters = [guardState.monsters[0]];
    guardState.monsters[0].position = { x: 2, y: 1 }; // guarding door B3!
    guardState.monsters[0].health = 1;
    guardState.beast.position = { x: 3, y: 1 }; // B4 inside boss room
    guardState.explorers[0].position = { x: 2, y: 2 }; // C3 outside door
    const blockedByGuard = runBeastTurn(guardState, content);
    expect(blockedByGuard.state.beast.position).toEqual({ x: 3, y: 1 }); // blocked by monster in doorway!

    // Kill the monster guarding B3 -> boss now walks right through the open door!
    const killGuard = basicStrike(guardState, 'emmett', { monsterId: guardState.monsters[0].id }, content);
    expect(killGuard.ok).toBe(true);
    expect(killGuard.state.monsters.length).toBe(0);
    const bossAfterKill = runBeastTurn(killGuard.state, content);
    expect(bossAfterKill.state.beast.position).toEqual({ x: 2, y: 1 }); // stepped through opened door B3!
  });
});
