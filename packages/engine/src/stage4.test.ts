import { describe, expect, it } from 'vitest';
import {
  activateWatchtower,
  basicStrike,
  chooseStance,
  coordKey,
  createGame,
  endTurn,
  getBowRange,
  loadContent,
  manhattanDistance,
  moveExplorer,
  moveExplorerAlongPath,
  playCard,
  selectRetryHint,
  useAltar,
  useWell
} from './index.js';

describe('Hollowhearth Stage 4 — All 10 Addendum Mechanics', () => {
  const content = loadContent();

  it('Section 1 Stances: Brace gives +2 Shield & blocks move; Sprint gives +2 Speed & blocks attacks; Standard gives nothing', () => {
    let state = createGame({ seed: 's4-stances', explorerIds: ['aldric'], singlePlayer: true, content });
    const baseSpd = state.explorers[0].speedRemaining;

    // Brace: +2 Shield, Speed becomes 0, moving rejected
    const brace = chooseStance(state, 'aldric', 'brace', content);
    expect(brace.ok).toBe(true);
    expect(brace.state.explorers[0].stance).toBe('brace');
    expect(brace.state.explorers[0].shield).toBe(2);
    expect(brace.state.explorers[0].speedRemaining).toBe(0);
    const tryMove = moveExplorer(
      brace.state,
      'aldric',
      { x: state.campPosition.x, y: state.campPosition.y - 1 },
      content
    );
    expect(tryMove.ok).toBe(false);

    // Switch back to Standard before moving -> removes Brace Shield, restores Speed
    const std = chooseStance(brace.state, 'aldric', 'standard', content);
    expect(std.ok).toBe(true);
    expect(std.state.explorers[0].shield).toBe(0);
    expect(std.state.explorers[0].speedRemaining).toBe(baseSpd);

    // Sprint: +2 Speed, blocks Basic Attack and attack cards
    const sprint = chooseStance(std.state, 'aldric', 'sprint', content);
    expect(sprint.ok).toBe(true);
    expect(sprint.state.explorers[0].speedRemaining).toBe(baseSpd + 2);
    const s = sprint.state;
    const mob = s.monsters.find((m) => !m.hidden)!;
    s.explorers[0].position = { x: mob.position.x > 0 ? mob.position.x - 1 : mob.position.x + 1, y: mob.position.y };
    expect(basicStrike(s, 'aldric', { monsterId: mob.id }, content).ok).toBe(false);
    const bash = s.explorers[0].hand.find((c) => c.cardId === 'shield_bash')!;
    expect(playCard(s, 'aldric', bash.instanceId, { monsterId: mob.id }, content).ok).toBe(false);
  });

  it('Section 2 Telegraphs: target tile turns red 1 round ahead; moving off avoids damage; staying takes damage', () => {
    let state = createGame({ seed: 's4-telegraph', explorerIds: ['aldric'], singlePlayer: true, disableModifier: true, content });
    state.monsters = [];
    state.beast.awakened = true;
    state.beast.position = { x: 5, y: 5 };
    state.tiles[coordKey({ x: 5, y: 5 })].obstacle = null;
    state.tiles[coordKey({ x: 5, y: 6 })].obstacle = null;
    state.tiles[coordKey({ x: 5, y: 7 })].obstacle = null;
    state.tiles[coordKey({ x: 5, y: 6 })].height = state.tiles[coordKey({ x: 5, y: 7 })].height;
    state.explorers[0].position = { x: 5, y: 6 };
    const startHp = state.explorers[0].health;

    // End Round 1 -> Beast telegraphs (5,6), explorer takes 0 damage on Round 1!
    const r1 = endTurn(state, content);
    expect(r1.ok).toBe(true);
    expect(r1.state.beast.telegraphedTarget).toEqual({ x: 5, y: 6 });
    expect(r1.state.beast.telegraphedDamage).toBe(6);
    expect(r1.state.explorers[0].health).toBe(startHp);

    // Branch A: Explorer moves off (5,6) to (5,7) -> takes 0 damage when telegraph resolves!
    const moved = moveExplorer(r1.state, 'aldric', { x: 5, y: 7 }, content);
    expect(moved.ok).toBe(true);
    const dodged = endTurn(moved.state, content);
    expect(dodged.ok).toBe(true);
    expect(dodged.state.explorers[0].health).toBe(startHp);
    expect(dodged.events.some((e) => e.type === 'beast_telegraph_resolved' && e.data?.dodged === true)).toBe(true);

    // Branch B: Explorer stays on (5,6) -> takes 6 damage when telegraph resolves!
    const stayed = endTurn(r1.state, content);
    expect(stayed.ok).toBe(true);
    expect(stayed.state.explorers[0].health).toBe(startHp - 6);
  });

  it('Section 3 Ambushers: Mire Spider / Ice Wraith stay hidden until adjacent turn end, get 1 free attack, then act normally', () => {
    const state = createGame({ seed: 's4-ambush', explorerIds: ['aldric'], singlePlayer: true, disableModifier: true, content });
    state.monsters = [
      {
        id: 'amb_1',
        defId: 'mire_spider',
        name: 'Mire Spider',
        biomeId: 'overgrown_terraces',
        position: { x: 6, y: 6 },
        health: 5,
        maxHealth: 5,
        attack: 1,
        damageTag: null,
        slowedNextTurn: 0,
        hidden: true,
        ambushTriggered: false,
        actedOnAmbushRound: null,
        noiseTarget: null,
        attackedByThisRound: []
      }
    ];
    state.explorers[0].position = { x: 6, y: 7 };
    const hpBefore = state.explorers[0].health;

    // Ending turn adjacent triggers Ambush! (1 free attack, NOT double-attacked in same round!)
    const r1 = endTurn(state, content);
    expect(r1.ok).toBe(true);
    expect(r1.events.some((e) => e.type === 'monster_ambush')).toBe(true);
    expect(r1.state.monsters[0].hidden).toBe(false);
    expect(r1.state.monsters[0].ambushTriggered).toBe(true);
    expect(r1.state.stats.ambushCount).toBe(1);
    expect(r1.state.explorers[0].health).toBe(hpBefore - 1);

    // Next round: behaves like a normal monster (no second Ambush event)
    const r2 = endTurn(r1.state, content);
    expect(r2.events.some((e) => e.type === 'monster_ambush')).toBe(false);
    expect(r2.state.stats.ambushCount).toBe(1);
  });

  it('Section 4 Gambles: requires confirmation, canceling costs nothing, confirming resolves odds via seeded RNG', () => {
    const state = createGame({ seed: 's4-gamble', explorerIds: ['aldric'], singlePlayer: true, disableModifier: true, content });
    const gCoord = { x: state.campPosition.x, y: state.campPosition.y - 1 };
    const gTile = state.tiles[coordKey(gCoord)];
    gTile.obstacle = null;
    gTile.height = state.tiles[coordKey(state.campPosition)].height;
    gTile.entered = false;
    gTile.gambleId = 'ember_vault';
    state.monsters = [];

    const spdBefore = state.explorers[0].speedRemaining;
    const arcsBefore = state.explorers[0].arcs;

    // Without confirmGamble -> rejected & costs nothing!
    const canceled = moveExplorerAlongPath(state, 'aldric', gCoord, content, { confirmGamble: false });
    expect(canceled.ok).toBe(false);
    expect(canceled.state.explorers[0].speedRemaining).toBe(spdBefore);
    expect(canceled.state.explorers[0].arcs).toBe(arcsBefore);
    expect(canceled.state.tiles[coordKey(gCoord)].gambleId).toBe('ember_vault');

    // With confirmGamble: true -> resolves cleanly & consumes gamble
    const confirmed = moveExplorerAlongPath(state, 'aldric', gCoord, content, { confirmGamble: true });
    expect(confirmed.ok).toBe(true);
    expect(confirmed.events.some((e) => e.type === 'gamble_resolved')).toBe(true);
    expect(confirmed.state.stats.gambleUses).toBe(1);
    expect(confirmed.state.tiles[coordKey(gCoord)].gambleId).toBeNull();
  });

  it('Section 5 Monster Pairs: two adjacent Frost Wolves each deal +1 Pack bonus damage', () => {
    const state = createGame({ seed: 's4-pack', explorerIds: ['dorvan'], singlePlayer: true, disableModifier: true, content });
    state.monsters = [
      {
        id: 'wolf_1',
        defId: 'frost_wolf',
        name: 'Frost Wolf',
        biomeId: 'frozen_span',
        position: { x: 5, y: 5 },
        health: 6,
        maxHealth: 6,
        attack: 2,
        damageTag: null,
        slowedNextTurn: 0,
        hidden: false,
        noiseTarget: null,
        attackedByThisRound: []
      },
      {
        id: 'wolf_2',
        defId: 'frost_wolf',
        name: 'Frost Wolf',
        biomeId: 'frozen_span',
        position: { x: 6, y: 5 },
        health: 6,
        maxHealth: 6,
        attack: 2,
        damageTag: null,
        slowedNextTurn: 0,
        hidden: false,
        noiseTarget: null,
        attackedByThisRound: []
      }
    ];
    state.explorers[0].position = { x: 5, y: 6 }; // adjacent to wolf_1; wolf_2 is adjacent to wolf_1
    const hpBefore = state.explorers[0].health;

    const r1 = endTurn(state, content);
    const atkEv = r1.events.find((e) => e.type === 'monster_attack' && e.actorId === 'wolf_1');
    expect(atkEv).toBeDefined();
    expect(atkEv?.data?.packBonus).toBe(1);
    expect(atkEv?.data?.damage).toBe(3); // base 2 + Pack +1 = 3!
    expect(r1.state.explorers[0].health).toBe(hpBefore - 3);
    expect(r1.state.stats.pairCount).toBe(1);
  });

  it('Section 6 Map Features: max limits hold across 40 maps, Nest spawns & stops when killed, Altar/Well once, Bridge collapses, Spore poisons + range, Outpost heals', () => {
    for (let i = 0; i < 40; i++) {
      const g = createGame({ seed: `s4-feat-${i}`, explorerIds: ['aldric'], singlePlayer: true, content });
      const all = Object.values(g.tiles);
      expect(all.filter((t) => t.feature === 'monster_nest').length).toBeLessThanOrEqual(content.mapFeatures.monsterNest.maxPerMap);
      expect(all.filter((t) => t.feature === 'altar').length).toBeLessThanOrEqual(content.mapFeatures.altar.maxPerMap);
      expect(all.filter((t) => t.feature === 'well').length).toBeLessThanOrEqual(content.mapFeatures.well.maxPerMap);
      expect(all.filter((t) => t.feature === 'pressure_plate').length).toBeLessThanOrEqual(content.mapFeatures.pressurePlate.maxPerMap);
      expect(all.filter((t) => t.feature === 'collapsing_bridge').length).toBeLessThanOrEqual(content.mapFeatures.collapsingBridge.maxPerMap);
      expect(all.filter((t) => t.feature === 'spore_field').length).toBeLessThanOrEqual(content.mapFeatures.sporeField.maxPerMap);
      const outposts = all.filter((t) => t.feature === 'camp_outpost');
      expect(outposts.length).toBeLessThanOrEqual(content.mapFeatures.campOutpost.maxPerMap);
      if (outposts[0]) {
        expect(manhattanDistance(outposts[0], g.campPosition)).toBeGreaterThanOrEqual(content.mapFeatures.campOutpost.minDistanceFromCamp);
      }
      // None on lair or monster
      for (const m of g.monsters) {
        const mt = g.tiles[coordKey(m.position)];
        expect(mt.feature).not.toBe('monster_nest');
        expect(mt.feature).not.toBe('altar');
        expect(mt.feature).not.toBe('well');
      }
    }

    // Monster Nest spawns every 3 rounds and stops when killed (6 HP)
    let state = createGame({ seed: 's4-nest', explorerIds: ['aldric'], singlePlayer: true, disableModifier: true, content });
    state.monsters = [];
    state.monsterNest = { position: { x: 4, y: 4 }, health: 6, maxHealth: 6, destroyed: false, activeSpawnId: null };
    state.tiles[coordKey({ x: 4, y: 4 })].feature = 'monster_nest';
    state.tiles[coordKey({ x: 4, y: 4 })].revealed = true;
    state.tiles[coordKey({ x: 4, y: 5 })].obstacle = null;
    state.explorers[0].position = { x: 0, y: 11 };

    // Advance Round 1 -> 2 -> 3 (Round 3 triggers Nest spawn!)
    state = endTurn(state, content).state;
    expect(state.stats.nestSpawns).toBe(0);
    state = endTurn(state, content).state;
    expect(state.round).toBe(3);
    expect(state.stats.nestSpawns).toBe(1);
    expect(state.monsterNest?.activeSpawnId).toBeTruthy();

    // Kill the Nest (reduce HP to 1, hit with Basic Attack) -> stops future spawns
    state.monsters = [];
    state.monsterNest!.health = 1;
    state.explorers[0].position = { x: 4, y: 5 };
    const killNest = basicStrike(state, 'aldric', { targetNest: true }, content);
    expect(killNest.ok).toBe(true);
    expect(killNest.state.monsterNest?.destroyed).toBe(true);
    expect(killNest.events.some((e) => e.type === 'nest_destroyed')).toBe(true);

    // Altar & Well work once per run each
    let fw = createGame({ seed: 's4-altar-well', explorerIds: ['aldric'], singlePlayer: true, disableModifier: true, content });
    fw.tiles[coordKey({ x: 5, y: 5 })].feature = 'altar';
    fw.tiles[coordKey({ x: 5, y: 5 })].featureUsed = false;
    fw.explorers[0].position = { x: 5, y: 5 };
    fw.explorers[0].arcs = 5;
    const alt1 = useAltar(fw, 'aldric', content);
    expect(alt1.ok).toBe(true);
    expect(alt1.state.explorers[0].arcs).toBe(3);
    expect(alt1.state.explorers[0].earnedCardIds.length).toBe(1);
    expect(useAltar(alt1.state, 'aldric', content).ok).toBe(false); // once per run!

    fw = alt1.state;
    fw.tiles[coordKey({ x: 5, y: 5 })].feature = 'well';
    fw.tiles[coordKey({ x: 5, y: 5 })].featureUsed = false;
    fw.explorers[0].health = 3;
    const well1 = useWell(fw, 'aldric', content);
    expect(well1.ok).toBe(true);
    expect(well1.state.explorers[0].health).toBe(well1.state.explorers[0].maxHealth);
    expect(useWell(well1.state, 'aldric', content).ok).toBe(false); // once per run!

    // Collapsing Bridge becomes deep_water after one crossing
    let br = createGame({ seed: 's4-bridge', explorerIds: ['kestrel'], singlePlayer: true, disableModifier: true, content });
    br.monsters = [];
    const c1 = { x: 5, y: 9 };
    const cBridge = { x: 5, y: 8 };
    const c2 = { x: 5, y: 7 };
    for (const c of [c1, cBridge, c2]) {
      const t = br.tiles[coordKey(c)];
      t.height = 0;
      t.obstacle = null;
      t.crossing = null;
      t.feature = null;
      t.entered = true;
      t.revealed = true;
      t.gambleId = null;
    }
    br.tiles[coordKey(cBridge)].feature = 'collapsing_bridge';
    br.tiles[coordKey(cBridge)].obstacle = 'deep_water';
    br.tiles[coordKey(cBridge)].crossing = 'bridge';
    br.explorers[0].position = c1;
    const step1 = moveExplorer(br, 'kestrel', cBridge, content);
    expect(step1.ok).toBe(true);
    const step2 = moveExplorer(step1.state, 'kestrel', c2, content);
    expect(step2.ok).toBe(true);
    expect(step2.state.tiles[coordKey(cBridge)].bridgeCollapsed).toBe(true);
    expect(step2.state.tiles[coordKey(cBridge)].crossing).toBeNull();
    expect(step2.state.tiles[coordKey(cBridge)].obstacle).toBe('deep_water');

    // Spore Field adds +1 range and deals 1 poison at turn end
    let sp = createGame({ seed: 's4-spore', explorerIds: ['emmett'], singlePlayer: true, disableModifier: true, content });
    sp.monsters = [];
    sp.tiles[coordKey({ x: 5, y: 5 })].feature = 'spore_field';
    sp.tiles[coordKey({ x: 5, y: 5 })].height = 0;
    sp.explorers[0].position = { x: 5, y: 5 };
    const piercing = content.cards.get('piercing_shot')!;
    expect(getBowRange(sp, sp.explorers[0], piercing, content)).toBe(piercing.range + 1);
    const spHp = sp.explorers[0].health;
    const spEnd = endTurn(sp, content);
    expect(spEnd.state.explorers[0].health).toBe(spHp - 1);
    expect(spEnd.events.some((e) => e.type === 'spore_poison')).toBe(true);

    // Camp Outpost heals 2 at end of turn
    let out = createGame({ seed: 's4-outpost', explorerIds: ['aldric'], singlePlayer: true, disableModifier: true, content });
    out.monsters = [];
    out.tiles[coordKey({ x: 5, y: 5 })].feature = 'camp_outpost';
    out.explorers[0].position = { x: 5, y: 5 };
    out.explorers[0].health = 6;
    const outEnd = endTurn(out, content);
    expect(outEnd.state.explorers[0].health).toBe(8);
    expect(outEnd.events.some((e) => e.type === 'outpost_heal')).toBe(true);
  });

  it('Section 8 Modifiers, Section 9 Endgame Moment, and Section 10 Retry Hints work accurately', () => {
    // Every run rolls 1 modifier from /content
    const rolled = createGame({ seed: 's4-mod-roll', explorerIds: ['aldric'], singlePlayer: true, content });
    expect(['thick_fog', 'hungry_beast', 'keen_eyes']).toContain(rolled.activeModifierId);

    // Thick Fog blocks Watchtower reveal
    const fog = createGame({ seed: 's4-fog', explorerIds: ['aldric'], singlePlayer: true, modifierId: 'thick_fog', content });
    const revBefore = Object.values(fog.tiles).filter((t) => t.revealed).length;
    fog.explorers[0].position = { ...fog.watchtowerPosition };
    const wt = activateWatchtower(fog, 'aldric', content);
    expect(wt.ok).toBe(true);
    const revAfter = Object.values(wt.state.tiles).filter((t) => t.revealed).length;
    expect(revAfter).toBe(revBefore); // Watchtower reveals nothing under Thick Fog!

    // Hungry Beast wakes at Round 3
    let hungry = createGame({ seed: 's4-hungry', explorerIds: ['dorvan'], singlePlayer: true, modifierId: 'hungry_beast', content });
    hungry.monsters = [];
    expect(hungry.beast.awakened).toBe(false);
    hungry = endTurn(hungry, content).state; // R2
    expect(hungry.beast.awakened).toBe(false);
    hungry = endTurn(hungry, content).state; // R3
    expect(hungry.round).toBe(3);
    expect(hungry.beast.awakened).toBe(true);

    // Keen Eyes adds +1 range to ranged cards
    const keen = createGame({ seed: 's4-keen', explorerIds: ['emmett'], singlePlayer: true, modifierId: 'keen_eyes', content });
    keen.tiles[coordKey(keen.explorers[0].position)].height = 0;
    const piercing = content.cards.get('piercing_shot')!;
    expect(getBowRange(keen, keen.explorers[0], piercing, content)).toBe(piercing.range + 1);

    // Endgame Moment plays ONCE when Beast drops to <= 20 HP
    const eg = createGame({ seed: 's4-endgame', explorerIds: ['aldric'], singlePlayer: true, disableModifier: true, content });
    eg.beast.awakened = true;
    eg.beast.health = 21;
    eg.explorers[0].position = { x: eg.beast.position.x > 0 ? eg.beast.position.x - 1 : eg.beast.position.x + 1, y: eg.beast.position.y };
    const hit1 = basicStrike(eg, 'aldric', { targetBeast: true }, content);
    expect(hit1.ok).toBe(true);
    expect(hit1.state.beast.health).toBe(20);
    expect(hit1.state.beast.endgameTriggered).toBe(true);
    expect(hit1.events.some((e) => e.type === 'beast_endgame' && e.data?.zoom === 0.8)).toBe(true);
    // Hitting again does NOT trigger Endgame Moment a second time
    hit1.state.explorers[0].usedBasicStrikeThisTurn = false;
    const hit2 = basicStrike(hit1.state, 'aldric', { targetBeast: true }, content);
    expect(hit2.events.some((e) => e.type === 'beast_endgame')).toBe(false);

    // Retry hints match exact loss causes
    const lossNoHeal = createGame({ seed: 's4-hint1', explorerIds: ['aldric'], singlePlayer: true, content });
    lossNoHeal.status = 'lost';
    lossNoHeal.explorers[0].knockedOut = true;
    expect(selectRetryHint(lossNoHeal, content)).toBe(content.hints.noHealingKo);

    const lossTimeout = createGame({ seed: 's4-hint2', explorerIds: ['aldric'], singlePlayer: true, content });
    lossTimeout.status = 'lost';
    lossTimeout.round = 15;
    lossTimeout.stats.restCount = 2;
    expect(selectRetryHint(lossTimeout, content)).toBe(content.hints.beastAliveAtLimit);

    const lossNoUpg = createGame({ seed: 's4-hint3', explorerIds: ['aldric'], singlePlayer: true, content });
    lossNoUpg.status = 'lost';
    lossNoUpg.round = 10;
    lossNoUpg.explorers[0].knockedOut = true;
    lossNoUpg.stats.restCount = 2;
    lossNoUpg.stats.marketUpgrades = 0;
    expect(selectRetryHint(lossNoUpg, content)).toBe(content.hints.noMarketUpgrade);
  });
});
