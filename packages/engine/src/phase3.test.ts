import { describe, expect, it } from 'vitest';
import {
  basicStrike,
  createGame,
  endTurn,
  loadContent,
  manhattanDistance,
  moveExplorer,
  runBeastTurn,
  scoutTile
} from './index.js';
import { coordKey } from './map.js';

describe('Hollowhearth Phase 3 — Five Chapters, Bosses, Scouting & Boss Story Book', () => {
  const content = loadContent();

  it('validates all 5 boss stats from /content/bosses.json, 6x6 Ch 1-4 maps, Pet Den on Ch 1 & 3 only, and zero small monsters', () => {
    const expected = [
      { ch: 1, id: 'frost_warden', name: 'Frost Warden', hp: 14, atk: 2, spd: 1, size: 6, petDen: true },
      { ch: 2, id: 'bone_abbot', name: 'Bone Abbot', hp: 18, atk: 3, spd: 1, size: 6, petDen: false },
      { ch: 3, id: 'magma_tyrant', name: 'Magma Tyrant', hp: 22, atk: 4, spd: 2, size: 6, petDen: true },
      { ch: 4, id: 'thorn_mother', name: 'Thorn Mother', hp: 26, atk: 4, spd: 0, size: 6, petDen: false },
      { ch: 5, id: 'hollow_beast', name: 'The Hollow Beast', hp: 40, atk: 6, spd: 1, size: 12, petDen: true }
    ];

    for (const ex of expected) {
      const state = createGame({ seed: `ch-${ex.ch}-seed`, explorerIds: ['emmett'], singlePlayer: true, chapter: ex.ch });
      expect(state.chapterMode).toBe(true);
      expect(state.chapter).toBe(ex.ch);
      expect(state.width).toBe(ex.size);
      expect(state.height).toBe(ex.size);
      expect(state.monsters.length).toBe(0);
      expect(state.beast.bossId).toBe(ex.id);
      expect(state.beast.name).toBe(ex.name);
      expect(state.beast.maxHealth).toBe(ex.hp);
      expect(state.beast.health).toBe(ex.hp);
      expect(state.beast.attack).toBe(ex.atk);
      expect(state.beast.moveSteps).toBe(ex.spd);
      expect(state.beast.awakened).toBe(false);
      expect(manhattanDistance(state.campPosition, state.beastLairPosition)).toBeGreaterThanOrEqual(4);

      if (ex.ch <= 4) {
        const hasSpring = Object.values(state.tiles).some((t) => t.feature === 'healing_spring' && t.revealed);
        const hasTower = Object.values(state.tiles).some((t) => t.feature === 'watchtower' && t.revealed);
        const hasPetDen = Object.values(state.tiles).some((t) => t.feature === 'pet_den');
        expect(hasSpring).toBe(true);
        expect(hasTower).toBe(true);
        expect(hasPetDen).toBe(ex.petDen);
      }
    }
  });

  it('enforces Scouting (1 Arc/tile up to 6 tiles/chapter, reveals terrain without waking boss) and 3-tile wake zone', () => {
    let state = createGame({ seed: 'scout-wake-1', explorerIds: ['noemie'], singlePlayer: true, chapter: 1 });
    state.explorers[0].arcs = 10;

    // Scout the boss lair tile directly -> terrain reveals, but boss MUST remain dormant!
    const lairRes = scoutTile(state, 'noemie', state.beastLairPosition, content);
    expect(lairRes.ok).toBe(true);
    state = lairRes.state;
    expect(state.tiles[coordKey(state.beastLairPosition)].revealed).toBe(true);
    expect(state.beast.awakened).toBe(false);
    expect(state.scoutingUsed).toBe(1);
    expect(state.explorers[0].arcs).toBe(9);

    // Scout up to the 6-tile limit, then verify 7th scout is rejected
    const hiddenTiles = Object.values(state.tiles).filter((t) => !t.revealed);
    for (let i = 0; i < 5 && i < hiddenTiles.length; i++) {
      const r = scoutTile(state, 'noemie', { x: hiddenTiles[i].x, y: hiddenTiles[i].y }, content);
      expect(r.ok).toBe(true);
      state = r.state;
    }
    expect(state.scoutingUsed).toBe(6);
    const extraHidden = Object.values(state.tiles).find((t) => !t.revealed);
    if (extraHidden) {
      const overLimit = scoutTile(state, 'noemie', { x: extraHidden.x, y: extraHidden.y }, content);
      expect(overLimit.ok).toBe(false);
    }

    // Place explorer 4 tiles away -> boss stays asleep; step to 3 tiles away -> boss wakes!
    state.beast.position = { x: 5, y: 0 };
    state.explorers[0].position = { x: 1, y: 0 };
    state.explorers[0].speedRemaining = 3;
    state.tiles[coordKey({ x: 1, y: 0 })].height = 0;
    state.tiles[coordKey({ x: 1, y: 0 })].obstacle = null;
    state.tiles[coordKey({ x: 2, y: 0 })].height = 0;
    state.tiles[coordKey({ x: 2, y: 0 })].obstacle = null;
    expect(state.beast.awakened).toBe(false);

    const wakeMove = moveExplorer(state, 'noemie', { x: 2, y: 0 }, content);
    expect(wakeMove.ok).toBe(true);
    expect(wakeMove.state.beast.awakened).toBe(true);
  });

  it('Chapter 1 Frost Warden: telegraphs 1 round ahead and slows hit targets by 1 Speed next turn', () => {
    let state = createGame({ seed: 'ch1-fw', explorerIds: ['aldric'], singlePlayer: true, chapter: 1 });
    state.beast.awakened = true;
    state.beast.position = { x: 2, y: 2 };
    state.explorers[0].position = { x: 2, y: 3 };
    state.explorers[0].shield = 0;

    // Round 1 boss turn -> telegraphs strike on (2,3) for 2 damage
    const r1 = runBeastTurn(state, content);
    state = r1.state;
    expect(state.beast.telegraphedTarget).toEqual({ x: 2, y: 3 });
    expect(state.beast.telegraphedDamage).toBe(2);

    // Round 2 boss turn (explorer stayed on telegraphed tile) -> takes 2 damage + slowed by 1 next turn
    const hpBefore = state.explorers[0].health;
    const r2 = runBeastTurn(state, content);
    state = r2.state;
    expect(state.explorers[0].health).toBe(hpBefore - 2);
    expect(state.explorers[0].speedPenaltyNextTurn).toBe(1);
  });

  it('Chapter 2 Bone Abbot: hides when unseen and reappears within 2 tiles of last known position', () => {
    let state = createGame({ seed: 'ch2-abbot', explorerIds: ['emmett'], singlePlayer: true, chapter: 2 });
    state.beast.awakened = true;
    state.beast.position = { x: 0, y: 0 };
    state.explorers[0].position = { x: 5, y: 5 };
    // Clear tiles around (0,0) so Bone Abbot can move/reappear cleanly
    for (const t of Object.values(state.tiles)) {
      t.height = 0;
      t.obstacle = null;
    }

    const r1 = runBeastTurn(state, content);
    state = r1.state;
    expect(state.beast.hiddenByShadow).toBe(true);
    const anchor = { ...state.beast.lastKnownPosition! };

    // Next round -> Bone Abbot reappears within 2 tiles of last known position!
    const r2 = runBeastTurn(state, content);
    state = r2.state;
    expect(state.beast.hiddenByShadow).toBe(false);
    expect(manhattanDistance(state.beast.position, anchor)).toBeLessThanOrEqual(2);
    expect(manhattanDistance(state.beast.position, anchor)).toBeGreaterThanOrEqual(1);
  });

  it('Chapter 3 Magma Tyrant: moves 2 tiles per round and leaves 1-round lava that deals 1 dmg at turn start', () => {
    let state = createGame({ seed: 'ch3-magma', explorerIds: ['dorvan'], singlePlayer: true, chapter: 3 });
    for (const t of Object.values(state.tiles)) {
      t.height = 0;
      t.obstacle = null;
      t.feature = null;
    }
    state.beast.awakened = true;
    state.beast.position = { x: 0, y: 0 };
    state.explorers[0].position = { x: 4, y: 0 };

    const r1 = runBeastTurn(state, content);
    state = r1.state;
    // Moved 2 tiles from (0,0) -> (2,0), leaving lava on (0,0) and (1,0)
    expect(manhattanDistance({ x: 0, y: 0 }, state.beast.position)).toBe(2);
    expect(state.tiles[coordKey({ x: 0, y: 0 })].tempLavaUntilRound).toBe(state.round + 1);
    expect(state.tiles[coordKey({ x: 1, y: 0 })].tempLavaUntilRound).toBe(state.round + 1);

    // Put explorer onto the temporary lava tile and advance to next turn -> takes 1 lava trail damage!
    state.explorers[0].position = { x: 1, y: 0 };
    state.beast.awakened = false; // isolate turn-start lava damage check
    const hpBefore = state.explorers[0].health;
    const ended = endTurn(state, content);
    expect(ended.ok).toBe(true);
    expect(ended.state.explorers[0].health).toBe(hpBefore - 1);
  });

  it('Chapter 4 Thorn Mother: never moves and roots an adjacent explorer at the end of their turn', () => {
    let state = createGame({ seed: 'ch4-thorn', explorerIds: ['kestrel'], singlePlayer: true, chapter: 4 });
    for (const t of Object.values(state.tiles)) {
      t.height = 0;
      t.obstacle = null;
      t.feature = null;
    }
    state.beast.awakened = true;
    state.beast.position = { x: 2, y: 2 };
    state.explorers[0].position = { x: 2, y: 3 };

    // End turn adjacent to Thorn Mother -> explorer gets rooted for next turn and Thorn Mother stays at (2,2)!
    const ended = endTurn(state, content);
    state = ended.state;
    expect(state.beast.position).toEqual({ x: 2, y: 2 });
    expect(state.explorers[0].rootedThisTurn).toBe(true);
    expect(state.explorers[0].speedRemaining).toBe(0);

    const blockedMove = moveExplorer(state, 'kestrel', { x: 2, y: 4 }, content);
    expect(blockedMove.ok).toBe(false);
    expect(blockedMove.error).toMatch(/Rooted/i);
  });

  it('Chapter 5 The Hollow Beast: phases once at 24 and 12 HP (no small monsters), roars at <=20 HP, +1 dmg after round 15, drops 0 Arcs, leaves cracked seal', () => {
    let state = createGame({ seed: 'ch5-hollow', explorerIds: ['seraphine'], singlePlayer: true, chapter: 5 });
    state.beast.awakened = true;
    state.beast.position = { x: 5, y: 5 };
    state.explorers[0].position = { x: 5, y: 6 };
    state.explorers[0].arcs = 5;

    // Trigger Phase 60% at 24 HP
    state.beast.health = 25;
    let strikeRes = basicStrike(state, 'seraphine', { targetBeast: true }, content);
    state = strikeRes.state;
    expect(state.beast.health).toBe(24);
    expect(state.beast.phase60Triggered).toBe(true);
    expect(state.monsters.length).toBe(0);

    // Trigger Phase 30% at 12 HP (still 0 small monsters!)
    state.explorers[0].usedBasicStrikeThisTurn = false;
    state.beast.health = 13;
    strikeRes = basicStrike(state, 'seraphine', { targetBeast: true }, content);
    state = strikeRes.state;
    expect(state.beast.health).toBe(12);
    expect(state.beast.phase30Triggered).toBe(true);
    expect(state.monsters.length).toBe(0);

    // Round 17 -> enrage adds +2 damage (6 + 2 = 8) and Roar triggers at <= 20 HP!
    state.round = 17;
    const bossAct = runBeastTurn(state, content);
    state = bossAct.state;
    expect(state.beast.telegraphedDamage).toBe(8);
    expect(state.beast.roarTriggeredCount).toBe(1);

    // Kill the Hollow Beast -> drops 0 Arcs, marks crackedSealMark, sets won status!
    state.explorers[0].usedBasicStrikeThisTurn = false;
    state.beast.health = 1;
    const arcsBeforeKill = state.explorers[0].arcs;
    const killRes = basicStrike(state, 'seraphine', { targetBeast: true }, content);
    state = killRes.state;
    expect(state.beast.health).toBe(0);
    expect(state.status).toBe('won');
    expect(state.explorers[0].arcs).toBe(arcsBeforeKill); // 0 Arcs dropped!
    expect(state.tiles[coordKey(state.beast.position)].crackedSealMark).toBe(true);
  });

  it('validates all 5 boss story pages (80-120 words, no em dashes, no labeled hints, preview image path) and health carry-over', () => {
    expect(content.bossBook.pages.length).toBe(5);
    for (const page of content.bossBook.pages) {
      const words = page.story.trim().split(/\s+/).filter(Boolean).length;
      expect(words).toBeGreaterThanOrEqual(80);
      expect(words).toBeLessThanOrEqual(120);
      expect(page.story.includes('\u2014')).toBe(false);
      expect(/\b(hint|tip|weakness|mechanic)\s*:/i.test(page.story)).toBe(false);
      expect(page.imagePath).toMatch(/^\/assets\/bosses\/.+\.jpg$/);
    }

    // Carry over explorer health from Chapter 1 to Chapter 2
    const ch2 = createGame({
      seed: 'carry-test',
      explorerIds: ['aldric'],
      singlePlayer: true,
      chapter: 2,
      carryOverExplorers: [
        {
          id: 'aldric',
          health: 7,
          maxHealth: 12,
          arcs: 4,
          earnedCardIds: ['heavy_strike'],
          cardUpgrades: {},
          weaponSlot: null,
          charmSlot: null,
          scars: 0
        }
      ]
    });
    expect(ch2.explorers[0].health).toBe(7);
    expect(ch2.explorers[0].arcs).toBe(5); // 4 carried over + 1 Turn-1 start-of-turn Arc
    expect(ch2.explorers[0].earnedCardIds).toEqual(['heavy_strike']);
  });
});
