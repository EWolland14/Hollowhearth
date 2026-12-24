import { describe, expect, it } from 'vitest';
import {
  compareRaceFinishes,
  coordKey,
  createRaceGame,
  getReachableTiles,
  loadContent,
  performRaceAction,
  projectRaceStateForExplorer
} from './index.js';

describe('Hollowhearth Stage 3 — Race Mode Engine', () => {
  const content = loadContent();

  it('starts 2 explorers simultaneously on the exact same seed & map with independent fog sets', () => {
    const race = createRaceGame({ seed: 'race-seed-1', explorerIds: ['aldric', 'kestrel'], content });
    expect(race.race?.enabled).toBe(true);
    expect(race.explorers.length).toBe(2);
    expect(race.seed).toBe('race-seed-1');
    expect(race.width).toBe(12);
    expect(race.height).toBe(12);

    const p1View = projectRaceStateForExplorer(race, 'aldric');
    const p2View = projectRaceStateForExplorer(race, 'kestrel');
    expect(p1View.activeExplorerIndex).toBe(0);
    expect(p2View.activeExplorerIndex).toBe(1);
    expect(Object.keys(p1View.tiles)).toEqual(Object.keys(p2View.tiles));
  });

  it('keeps newly revealed tiles private per player while keeping rival explorer visible on board', () => {
    let race = createRaceGame({ seed: 'race-fog-test', explorerIds: ['aldric', 'kestrel'], content });

    // Move Aldric as far as Speed allows so Aldric reveals new tiles not yet revealed at Camp
    const p1Reach = getReachableTiles(race, 'aldric', content);
    const moveTarget = Array.from(p1Reach.values())
      .filter((r) => r.cost >= 1)
      .sort((a, b) => b.cost - a.cost || a.coord.y - b.coord.y)[0]?.coord;
    expect(moveTarget).toBeDefined();

    const mRes = performRaceAction(race, 'aldric', { kind: 'move', coord: moveTarget! }, content);
    expect(mRes.ok).toBe(true);
    race = mRes.state;

    const p1View = projectRaceStateForExplorer(race, 'aldric');
    const p2View = projectRaceStateForExplorer(race, 'kestrel');

    // Aldric's newly explored tiles are revealed to Aldric, NOT to Kestrel!
    const p1RevealedCount = Object.values(p1View.tiles).filter((t) => t.revealed).length;
    const p2RevealedCount = Object.values(p2View.tiles).filter((t) => t.revealed).length;
    expect(p1RevealedCount).toBeGreaterThan(p2RevealedCount);

    // Kestrel still sees Aldric's live position on the board!
    const aldricInP2View = p2View.explorers.find((e) => e.id === 'aldric')!;
    expect(aldricInP2View.position).toEqual(moveTarget);

    // Kestrel can act simultaneously in the same round without waiting for Aldric to end turn
    const p2Reach = getReachableTiles(p2View, 'kestrel', content);
    const p2Move = Array.from(p2Reach.values()).find((r) => r.cost === 1)?.coord;
    expect(p2Move).toBeDefined();
    const kRes = performRaceAction(race, 'kestrel', { kind: 'move', coord: p2Move! }, content);
    expect(kRes.ok).toBe(true);
  });

  it('shares monsters across both racers and requires both Beast and all monsters defeated to win', () => {
    let race = createRaceGame({ seed: 'race-shared-mobs', explorerIds: ['aldric', 'kestrel'], content });
    const mob = race.monsters.find((m) => !m.hidden)!;
    // Place Aldric adjacent to the monster and reduce monster HP to 1
    const adjX = mob.position.x > 0 ? mob.position.x - 1 : mob.position.x + 1;
    race.explorers[0].position = { x: adjX, y: mob.position.y };
    mob.health = 1;

    const beforeCount = race.monsters.length;
    const killRes = performRaceAction(race, 'aldric', { kind: 'basic_attack', target: { monsterId: mob.id } }, content);
    expect(killRes.ok).toBe(true);
    race = killRes.state;

    // Monster is gone for BOTH players!
    const p1View = projectRaceStateForExplorer(race, 'aldric');
    const p2View = projectRaceStateForExplorer(race, 'kestrel');
    expect(p1View.monsters.length).toBe(beforeCount - 1);
    expect(p2View.monsters.length).toBe(beforeCount - 1);
    expect(race.race?.killsByExplorer.aldric).toBe(1);

    // If Beast dies while monsters still remain, race stays active until last monster dies!
    race.beast.awakened = true;
    race.beast.health = 1;
    const bx = race.beast.position.x > 0 ? race.beast.position.x - 1 : race.beast.position.x + 1;
    race.explorers[1].position = { x: bx, y: race.beast.position.y };
    const beastKill = performRaceAction(race, 'kestrel', { kind: 'basic_attack', target: { targetBeast: true } }, content);
    expect(beastKill.ok).toBe(true);
    expect(beastKill.state.beast.health).toBe(0);
    expect(beastKill.state.status).toBe('active'); // monsters still remain!

    // Clear all remaining monsters except 1, then let Kestrel finish the last monster -> Kestrel wins!
    race = beastKill.state;
    race.monsters = race.monsters.slice(0, 1);
    const lastMob = race.monsters[0];
    lastMob.hidden = false;
    lastMob.health = 1;
    race.tiles[coordKey(lastMob.position)].revealed = true;
    race.race!.revealedByExplorer.kestrel.push(coordKey(lastMob.position));
    const lx = lastMob.position.x > 0 ? lastMob.position.x - 1 : lastMob.position.x + 1;
    race.explorers[1].position = { x: lx, y: lastMob.position.y };
    race.explorers[1].usedBasicStrikeThisTurn = false;

    const winRes = performRaceAction(race, 'kestrel', { kind: 'basic_attack', target: { monsterId: lastMob.id } }, content);
    expect(winRes.ok).toBe(true);
    expect(winRes.state.status).toBe('won');
    expect(winRes.state.race?.winnerExplorerId).toBe('kestrel');
    expect(winRes.state.race?.finishRound).toBe(1);
    expect(winRes.state.race?.winnerHealthLeft).toBe(winRes.state.explorers[1].health);
  });

  it('advances round only after both racers end turn and tie-breaks equal rounds by Health left', () => {
    let race = createRaceGame({ seed: 'race-round-advance', explorerIds: ['aldric', 'kestrel'], content });
    expect(race.round).toBe(1);

    const e1 = performRaceAction(race, 'aldric', { kind: 'end_turn' }, content);
    expect(e1.ok).toBe(true);
    expect(e1.state.round).toBe(1); // still waiting on Kestrel
    expect(e1.state.race?.endedTurnIds).toEqual(['aldric']);

    // Aldric cannot act again while waiting
    expect(performRaceAction(e1.state, 'aldric', { kind: 'end_turn' }, content).ok).toBe(false);

    // Kestrel ends turn -> round advances to 2 and both racers refresh!
    const e2 = performRaceAction(e1.state, 'kestrel', { kind: 'end_turn' }, content);
    expect(e2.ok).toBe(true);
    expect(e2.state.round).toBe(2);
    expect(e2.state.race?.endedTurnIds).toEqual([]);

    // Tiebreak check: lower round wins; equal round -> higher HP wins
    expect(
      compareRaceFinishes(
        { explorerId: 'aldric', finishRound: 6, healthLeft: 5 },
        { explorerId: 'kestrel', finishRound: 7, healthLeft: 10 }
      )
    ).toBeLessThan(0);
    expect(
      compareRaceFinishes(
        { explorerId: 'aldric', finishRound: 6, healthLeft: 9 },
        { explorerId: 'kestrel', finishRound: 6, healthLeft: 4 }
      )
    ).toBeLessThan(0);
  });
});
