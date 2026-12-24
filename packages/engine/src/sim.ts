// Phase E 1,000-Seed Simulation Runner (4 explorers, pure @hollowhearth/engine API, zero hardcoded stats).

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

  // 1. Play Speed boost (Quick Step / Speed Tonic) if we want extra reach
  for (const inst of [...active.hand]) {
    const def = content.cards.get(inst.cardId);
    if (!def || active.arcs < def.arcCost) continue;
    if (def.effect.draw || def.effect.passive) {
      const r = playCard(cur, active.id, inst.instanceId, undefined, content);
      if (r.ok) cur = r.state;
    }
  }

  // 2. Choose movement goal:
  //    a) Adjacent to knocked-out ally if holding heal/mend
  //    b) Adjacent to awakened Beast or visible monster (preferring monsters already hit this round for Formation!)
  //    c) Nearest unentered tile heading roughly toward Beast lair / exploring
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
      // Pick closest unentered tile (exploring outwards toward the northern half)
      const unentered = Object.values(cur.tiles)
        .filter((t) => !t.entered && !t.obstacle)
        .sort(
          (a, b) =>
            manhattanDistance(exp.position, a) - manhattanDistance(exp.position, b) ||
            a.y - b.y
        );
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
    if (manhattanDistance(bestEntry.coord, goal) >= manhattanDistance(exp.position, goal) && cur.tiles[coordKey(bestEntry.coord)]?.entered) {
      break;
    }
    const mRes = moveExplorerAlongPath(cur, exp.id, bestEntry.coord, content);
    if (!mRes.ok) break;
    cur = mRes.state;
  }

  // 3. Play combat / heal / shield cards while affordable
  for (let pass = 0; pass < 4 && cur.status === 'active'; pass++) {
    const exp = getActiveExplorer(cur);
    if (!exp || exp.knockedOut) break;
    let playedAny = false;

    // Priority 1: Revive knocked-out adjacent ally or heal hurt ally/self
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

    // Priority 2: Damage cards (prioritize Beast if awakened, else Formation target, else lowest HP monster)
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

    // Priority 3: Defensive Shield if adjacent to an enemy and unshielded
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

  // 4. Free Basic Attack if adjacent to any enemy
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

function runSimulation(gamesCount = 1000): void {
  const content = loadContent();
  const party = ['aldric', 'kestrel', 'seraphine', 'brenna'];
  const maxRounds = 40;

  let wins = 0;
  let losses = 0;
  let timeouts = 0;
  let totalRounds = 0;
  let gamesWithKo = 0;
  let totalKos = 0;
  let firstFightSum = 0;
  let firstFightCount = 0;
  let firstBeastMoveSum = 0;
  let firstBeastMoveCount = 0;
  let startMonsterReachedWithin6 = 0;
  let startMonsterReachedRoundSum = 0;
  let startMonsterReachedCount = 0;
  let totalScore = 0;
  let totalMonstersDefeated = 0;
  let totalRelicsFound = 0;
  let totalObjectivesCompleted = 0;

  for (let i = 0; i < gamesCount; i++) {
    let state = createGame({ seed: `phase-e-sim-${i}`, explorerIds: party, content });
    let safety = 0;
    while (state.status === 'active' && state.round <= maxRounds && safety < 400) {
      safety += 1;
      state = runBotTurn(state, content);
      if (state.status !== 'active') break;
      const ended = endTurn(state, content);
      state = ended.state;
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
    if (state.stats.firstBeastMoveRound !== null) {
      firstBeastMoveSum += state.stats.firstBeastMoveRound;
      firstBeastMoveCount += 1;
    }
    if (state.stats.startingMonsterReachedRound !== null) {
      startMonsterReachedCount += 1;
      startMonsterReachedRoundSum += state.stats.startingMonsterReachedRound;
      if (state.stats.startingMonsterReachedRound <= 6) {
        startMonsterReachedWithin6 += 1;
      }
    }

    const scoreSummary = computeRunScore(state);
    totalScore += scoreSummary.score;
    totalMonstersDefeated += state.stats.monstersDefeated;
    totalRelicsFound += state.stats.relicsFound;
    totalObjectivesCompleted += state.stats.objectivesCompleted;
  }

  const pct = (n: number, d: number) => `${((n / Math.max(1, d)) * 100).toFixed(1)}%`;
  const avg = (s: number, d: number) => (s / Math.max(1, d)).toFixed(2);

  console.log('=== HOLLOWHEARTH PHASE E SIMULATION (1,000 SEEDED GAMES, 4 EXPLORERS) ===');
  console.log(`Games simulated:                   ${gamesCount}`);
  console.log(`Average game length (rounds):      ${avg(totalRounds, gamesCount)}`);
  console.log(`Win rate:                          ${pct(wins, gamesCount)} (${wins} wins / ${losses} losses / ${timeouts} timeouts)`);
  console.log(`Knock-out rate (games >= 1 KO):    ${pct(gamesWithKo, gamesCount)} (avg ${avg(totalKos, gamesCount)} KOs/game)`);
  console.log(`Rounds until first monster fight:  ${avg(firstFightSum, firstFightCount)} (occurred in ${pct(firstFightCount, gamesCount)} of games)`);
  console.log(`Rounds until first Beast move:     ${avg(firstBeastMoveSum, firstBeastMoveCount)} (occurred in ${pct(firstBeastMoveCount, gamesCount)} of games)`);
  console.log(`Starting monsters reach <= 6 rds:  ${pct(startMonsterReachedWithin6, gamesCount)} (avg round ${avg(startMonsterReachedRoundSum, startMonsterReachedCount)} when reached)`);
  console.log(`Average score:                     ${avg(totalScore, gamesCount)} (rounds ${avg(totalRounds, gamesCount)} + kills ${avg(totalMonstersDefeated, gamesCount)} + relics ${avg(totalRelicsFound, gamesCount)} + obj ${avg(totalObjectivesCompleted, gamesCount)})`);
}

runSimulation(1000);
