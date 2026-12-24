// Phase E Dual Simulation Runner:
// 1. Single-Player Simulation: 1,000 seeded games for EACH of the 6 explorers (6,000 solo runs total).
// 2. Multiplayer Simulation: 1,000 seeded games with 4 explorers.
// Uses pure @hollowhearth/engine API only; zero Beast stat changes.

import {
  basicStrike,
  computeRunScore,
  coordKey,
  createGame,
  endTurn,
  getActiveExplorer,
  getReachableTiles,
  getValidCardTargets,
  loadContent,
  manhattanDistance,
  moveExplorerAlongPath,
  playCard,
  type ContentBundle,
  type Coord,
  type GameState
} from './index.js';

function runBotTurn(state: GameState, content: ContentBundle): GameState {
  let cur = state;
  const active = getActiveExplorer(cur);
  if (!active || active.knockedOut) return cur;

  for (const inst of [...active.hand]) {
    const def = content.cards.get(inst.cardId);
    if (!def || active.arcs < def.arcCost) continue;
    if (def.effect.draw || def.effect.passive) {
      const r = playCard(cur, active.id, inst.instanceId, undefined, content);
      if (r.ok) cur = r.state;
    }
  }

  for (let moveLoop = 0; moveLoop < 3 && cur.status === 'active'; moveLoop++) {
    const exp = getActiveExplorer(cur);
    if (!exp || exp.knockedOut || exp.speedRemaining <= 0) break;

    const visibleMonsters = cur.monsters.filter((m) => !m.hidden);
    const hasAdjEnemy =
      (cur.beast.awakened && cur.beast.health > 0 && manhattanDistance(exp.position, cur.beast.position) <= 1) ||
      visibleMonsters.some((m) => manhattanDistance(exp.position, m.position) <= 1);
    if (hasAdjEnemy) break;

    const reachable = getReachableTiles(cur, exp.id, content);
    if (reachable.size === 0) break;

    let goal: Coord | null = null;
    const koAlly = cur.explorers.find((e) => e.knockedOut && e.id !== exp.id);
    if (koAlly && exp.hand.some((c) => content.cards.get(c.cardId)?.effect.canRevive)) {
      goal = koAlly.position;
    } else if (cur.beast.awakened && cur.beast.health > 0) {
      goal = cur.beast.position;
    } else if (visibleMonsters.length > 0) {
      const sorted = [...visibleMonsters].sort(
        (a, b) =>
          (b.attackedByThisRound.length > 0 ? 1 : 0) - (a.attackedByThisRound.length > 0 ? 1 : 0) ||
          manhattanDistance(exp.position, a.position) - manhattanDistance(exp.position, b.position)
      );
      goal = sorted[0].position;
    } else {
      const unentered = Object.values(cur.tiles)
        .filter((t) => !t.entered && !t.obstacle)
        .sort((a, b) => manhattanDistance(exp.position, a) - manhattanDistance(exp.position, b) || a.y - b.y);
      goal = unentered[0] ? { x: unentered[0].x, y: unentered[0].y } : cur.beastLairPosition;
    }

    if (!goal) break;
    const bestEntry = Array.from(reachable.values()).sort((a, b) => {
      const da = manhattanDistance(a.coord, goal!);
      const db = manhattanDistance(b.coord, goal!);
      if (da !== db) return da - db;
      const unA = cur.tiles[coordKey(a.coord)]?.entered ? 1 : 0;
      const unB = cur.tiles[coordKey(b.coord)]?.entered ? 1 : 0;
      return unA - unB || b.cost - a.cost;
    })[0];

    if (!bestEntry) break;
    if (
      manhattanDistance(bestEntry.coord, goal) >= manhattanDistance(exp.position, goal) &&
      cur.tiles[coordKey(bestEntry.coord)]?.entered
    ) {
      break;
    }
    const mRes = moveExplorerAlongPath(cur, exp.id, bestEntry.coord, content);
    if (!mRes.ok) break;
    cur = mRes.state;
  }

  for (let pass = 0; pass < 4 && cur.status === 'active'; pass++) {
    const exp = getActiveExplorer(cur);
    if (!exp || exp.knockedOut) break;
    let playedAny = false;

    for (const inst of [...exp.hand]) {
      const def = content.cards.get(inst.cardId);
      if (!def || exp.arcs < def.arcCost || !def.effect.heal) continue;
      const targets = getValidCardTargets(cur, exp.id, def.id, content);
      const koTarget = targets.find((t) => t.explorerId && cur.explorers.find((e) => e.id === t.explorerId)?.knockedOut);
      const hurtTarget = targets
        .filter((t) => {
          const ally = cur.explorers.find((e) => e.id === t.explorerId);
          return ally && !ally.knockedOut && ally.health <= ally.maxHealth - 2;
        })
        .sort((a, b) => {
          const ea = cur.explorers.find((e) => e.id === a.explorerId)!;
          const eb = cur.explorers.find((e) => e.id === b.explorerId)!;
          return ea.health - eb.health;
        })[0];
      const chosen = koTarget ?? hurtTarget;
      if (chosen) {
        const res = playCard(cur, exp.id, inst.instanceId, chosen, content);
        if (res.ok) {
          cur = res.state;
          playedAny = true;
          break;
        }
      }
    }
    if (playedAny) continue;

    const dmgCards = exp.hand
      .map((inst) => ({ inst, def: content.cards.get(inst.cardId) }))
      .filter((x): x is { inst: typeof x.inst; def: NonNullable<typeof x.def> } => Boolean(x.def?.effect.damage) && exp.arcs >= x.def!.arcCost)
      .sort((a, b) => (b.def.effect.damage ?? 0) * (b.def.effect.hits ?? 1) - (a.def.effect.damage ?? 0) * (a.def.effect.hits ?? 1));

    for (const { inst, def } of dmgCards) {
      const targets = getValidCardTargets(cur, exp.id, def.id, content);
      if (targets.length === 0) continue;
      const chosen =
        targets.find((t) => t.targetBeast) ??
        targets.sort((a, b) => {
          const ma = cur.monsters.find((m) => m.id === a.monsterId);
          const mb = cur.monsters.find((m) => m.id === b.monsterId);
          return (ma?.health ?? 99) - (mb?.health ?? 99);
        })[0];
      const res = playCard(cur, exp.id, inst.instanceId, chosen, content);
      if (res.ok) {
        cur = res.state;
        playedAny = true;
        break;
      }
    }
    if (playedAny) continue;

    const inDanger =
      (cur.beast.awakened && cur.beast.health > 0 && manhattanDistance(exp.position, cur.beast.position) <= 2) ||
      cur.monsters.some((m) => !m.hidden && manhattanDistance(exp.position, m.position) <= 2);
    if (inDanger && exp.shield === 0) {
      const shieldCard = exp.hand.find((inst) => {
        const d = content.cards.get(inst.cardId);
        return d && d.effect.shield && !d.effect.damage && exp.arcs >= d.arcCost;
      });
      if (shieldCard) {
        const res = playCard(cur, exp.id, shieldCard.instanceId, undefined, content);
        if (res.ok) {
          cur = res.state;
          playedAny = true;
        }
      }
    }
    if (!playedAny) break;
  }

  if (cur.status === 'active') {
    const exp = getActiveExplorer(cur);
    if (exp && !exp.knockedOut && !exp.usedBasicStrikeThisTurn) {
      if (cur.beast.awakened && cur.beast.health > 0 && manhattanDistance(exp.position, cur.beast.position) <= 1) {
        const res = basicStrike(cur, exp.id, { targetBeast: true }, content);
        if (res.ok) cur = res.state;
      } else {
        const adjMon = cur.monsters
          .filter((m) => !m.hidden && manhattanDistance(exp.position, m.position) <= 1)
          .sort((a, b) => a.health - b.health)[0];
        if (adjMon) {
          const res = basicStrike(cur, exp.id, { monsterId: adjMon.id }, content);
          if (res.ok) cur = res.state;
        }
      }
    }
  }

  return cur;
}

function simulateBatch(explorerIds: string[], singlePlayer: boolean, gamesCount: number, seedPrefix: string) {
  const content = loadContent();
  const maxRounds = 40;

  let wins = 0;
  let losses = 0;
  let timeouts = 0;
  let totalRounds = 0;
  let gamesWithKo = 0;
  let totalKos = 0;
  let firstFightSum = 0;
  let firstFightCount = 0;
  let startMonsterReachedWithin6 = 0;
  let startMonsterReachedRoundSum = 0;
  let startMonsterReachedCount = 0;
  let totalScore = 0;

  for (let i = 0; i < gamesCount; i++) {
    let state = createGame({
      seed: `${seedPrefix}-${i}`,
      explorerIds,
      singlePlayer,
      content
    });
    let safety = 0;
    while (state.status === 'active' && state.round <= maxRounds && safety < 400) {
      safety += 1;
      state = runBotTurn(state, content);
      if (state.status !== 'active') break;
      state = endTurn(state, content).state;
    }

    if (state.status === 'won') wins += 1;
    else if (state.status === 'lost') losses += 1;
    else timeouts += 1;

    totalRounds += state.round;
    if (state.stats.knockouts > 0) gamesWithKo += 1;
    totalKos += state.stats.knockouts;

    if (state.stats.firstMonsterFightRound !== null) {
      firstFightSum += state.stats.firstMonsterFightRound;
      firstFightCount += 1;
    }
    if (state.stats.startingMonsterReachedRound !== null) {
      startMonsterReachedCount += 1;
      startMonsterReachedRoundSum += state.stats.startingMonsterReachedRound;
      if (state.stats.startingMonsterReachedRound <= 6) {
        startMonsterReachedWithin6 += 1;
      }
    }
    totalScore += computeRunScore(state).score;
  }

  return {
    gamesCount,
    avgRounds: totalRounds / gamesCount,
    winRate: (wins / gamesCount) * 100,
    wins,
    losses,
    timeouts,
    koRate: (gamesWithKo / gamesCount) * 100,
    avgKos: totalKos / gamesCount,
    avgFirstFight: firstFightCount > 0 ? firstFightSum / firstFightCount : 0,
    startReachWithin6Pct: (startMonsterReachedWithin6 / gamesCount) * 100,
    avgStartReachRound: startMonsterReachedCount > 0 ? startMonsterReachedRoundSum / startMonsterReachedCount : 0,
    avgScore: totalScore / gamesCount
  };
}

function main(): void {
  const content = loadContent();
  console.log('=== PHASE E SINGLE-PLAYER SIMULATION (1,000 SEEDED GAMES PER EXPLORER) ===');
  for (const exp of content.lists.explorers) {
    const r = simulateBatch([exp.id], true, 1000, `sp-${exp.id}`);
    console.log(
      `${exp.name.padEnd(10)} | avgLen=${r.avgRounds.toFixed(2)} rds | winRate=${r.winRate.toFixed(1)}% (${r.wins}W/${r.losses}L/${r.timeouts}T) | firstFight=${r.avgFirstFight.toFixed(2)} rds | avgScore=${r.avgScore.toFixed(2)}`
    );
  }

  console.log('\n=== PHASE E MULTIPLAYER SIMULATION (1,000 SEEDED GAMES, 4 EXPLORERS) ===');
  const mp = simulateBatch(['aldric', 'kestrel', 'seraphine', 'brenna'], false, 1000, 'mp-4p');
  console.log(`Average game length:               ${mp.avgRounds.toFixed(2)} rounds`);
  console.log(`Win rate:                          ${mp.winRate.toFixed(1)}% (${mp.wins}W / ${mp.losses}L / ${mp.timeouts}T)`);
  console.log(`Knock-out rate:                    ${mp.koRate.toFixed(1)}% (avg ${mp.avgKos.toFixed(2)} KOs/game)`);
  console.log(`Starting monsters reach <= 6 rds:  ${mp.startReachWithin6Pct.toFixed(1)}% (avg round ${mp.avgStartReachRound.toFixed(2)})`);
  console.log(`Average score:                     ${mp.avgScore.toFixed(2)}`);
}

main();
