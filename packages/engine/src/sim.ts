// Single-Player Overhaul Simulation Runner:
// Runs 1,000 seeded single-player games for EACH of the 6 explorers (6,000 total runs)
// plus 1,000 seeded 4-player multiplayer games.
// Uses pure @hollowhearth/engine API only; Beast base stats remain untouched.

import {
  basicStrike,
  buyMarketItem,
  chooseRelicCard,
  computeRunScore,
  coordKey,
  createGame,
  endTurn,
  equipEarnedCard,
  getActiveExplorer,
  getReachableTiles,
  getValidCardTargets,
  loadContent,
  manhattanDistance,
  moveExplorerAlongPath,
  playCard,
  restExplorer,
  useShrine,
  type ContentBundle,
  type Coord,
  type GameState
} from './index.js';

interface TurnOutcome {
  state: GameState;
  dealtDamage: boolean;
  healed: boolean;
  marketBuys: number;
  rests: number;
}

function resolvePendingRelic(state: GameState, content: ContentBundle): GameState {
  if (!state.pendingRelicChoice) return state;
  const expId = state.pendingRelicChoice.explorerId;
  // Prefer high-impact combat/sustain cards
  const pref = [
    'heavy_strike',
    'heal',
    'shield',
    'bow_shot',
    'swift_boots',
    'lucky_coin',
    'herbal_pouch',
    'warm_cloak',
    'sharpened_edge',
    'hearth_lantern'
  ];
  const sorted = [...state.pendingRelicChoice.cardIds].sort((a, b) => {
    const ia = pref.indexOf(a);
    const ib = pref.indexOf(b);
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
  });
  const res = chooseRelicCard(state, expId, sorted[0], content);
  return res.ok ? res.state : state;
}

function tryEquipGear(state: GameState, content: ContentBundle): GameState {
  let cur = state;
  const exp = getActiveExplorer(cur);
  if (!exp || exp.knockedOut) return cur;

  // Equip a redundant/utility earned card into weapon (+1 dmg) or charm (+1 shield)
  const available = exp.earnedCardIds.filter((cid) => cid !== exp.weaponSlot && cid !== exp.charmSlot);
  if (!exp.weaponSlot && available.length > 0) {
    const pick =
      available.find((cid) => ['rally', 'speed_tonic', 'build_monument', 'bow_shot', 'sharpened_edge'].includes(cid)) ??
      available[0];
    const r = equipEarnedCard(cur, exp.id, pick, 'weapon', content);
    if (r.ok) cur = r.state;
  }
  const exp2 = getActiveExplorer(cur);
  if (exp2 && !exp2.charmSlot) {
    const rem = exp2.earnedCardIds.filter((cid) => cid !== exp2.weaponSlot && cid !== exp2.charmSlot);
    if (rem.length > 0) {
      const pick =
        rem.find((cid) => ['warm_cloak', 'build_monument', 'rally', 'speed_tonic', 'shield'].includes(cid)) ?? rem[0];
      const r = equipEarnedCard(cur, exp2.id, pick, 'charm', content);
      if (r.ok) cur = r.state;
    }
  }
  return cur;
}

function runBotTurn(state: GameState, content: ContentBundle): TurnOutcome {
  let cur = resolvePendingRelic(state, content);
  let dealtDamage = false;
  let healed = false;
  let marketBuys = 0;
  let rests = 0;

  const active = getActiveExplorer(cur);
  if (!active || active.knockedOut) {
    return { state: cur, dealtDamage, healed, marketBuys, rests };
  }

  cur = tryEquipGear(cur, content);

  // Play free draw / passive cards first
  for (const inst of [...getActiveExplorer(cur).hand]) {
    const exp = getActiveExplorer(cur);
    const def = content.cards.get(inst.cardId);
    if (!def || exp.arcs < def.arcCost) continue;
    if (def.effect.draw || def.effect.passive) {
      const r = playCard(cur, exp.id, inst.instanceId, undefined, content);
      if (r.ok) cur = r.state;
    }
  }

  // Handle Shrine / Market if currently standing on one
  const interactTileFeatures = () => {
    const exp = getActiveExplorer(cur);
    if (!exp || exp.knockedOut) return;
    const tile = cur.tiles[coordKey(exp.position)];
    if (tile?.feature === 'shrine' && !tile.shrineUsed) {
      const blessing = exp.health <= exp.maxHealth * 0.6 ? 'vitality_blessing' : 'swift_blessing';
      const sr = useShrine(cur, exp.id, blessing, content);
      if (sr.ok) cur = sr.state;
    }
    if (tile?.feature === 'market' && !exp.usedMarketThisTurn) {
      // Priority: Pet (4) -> Healing Draught if hurt -> Earned Card -> Shield Charm
      const buyOrder = ['companion_pet', 'healing_draught', 'earned_card', 'shield_charm', 'speed_tonic'];
      for (const itemId of buyOrder) {
        if (itemId === 'companion_pet' && cur.pet) continue;
        if (itemId === 'healing_draught' && exp.health > exp.maxHealth - 3) continue;
        const slot = cur.marketStock.find((s) => s.itemId === itemId && !s.bought);
        if (slot && exp.arcs >= slot.arcCost) {
          const br = buyMarketItem(cur, exp.id, slot.itemId, content);
          if (br.ok) {
            cur = br.state;
            marketBuys += 1;
            if (itemId === 'healing_draught') healed = true;
            cur = tryEquipGear(cur, content);
            break;
          }
        }
      }
    }
  };

  interactTileFeatures();

  // Movement phase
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
    const unusedShrine = Object.values(cur.tiles).find(
      (t) => t.revealed && t.feature === 'shrine' && !t.shrineUsed
    );
    const wantMarket =
      !exp.usedMarketThisTurn &&
      cur.marketStock.some((s) => !s.bought && exp.arcs >= s.arcCost && (s.itemId === 'companion_pet' ? !cur.pet : s.itemId === 'healing_draught' ? exp.health <= exp.maxHealth - 3 : s.itemId === 'earned_card' && exp.earnedCardIds.length < 4));

    if (koAlly && exp.hand.some((c) => content.cards.get(c.cardId)?.effect.canRevive)) {
      goal = koAlly.position;
    } else if (exp.health <= Math.ceil(exp.maxHealth * 0.4) && manhattanDistance(exp.position, cur.campPosition) <= 3) {
      goal = cur.campPosition;
    } else if (wantMarket && manhattanDistance(exp.position, cur.marketPosition) <= 3) {
      goal = cur.marketPosition;
    } else if (unusedShrine && manhattanDistance(exp.position, unusedShrine) <= 3) {
      goal = { x: unusedShrine.x, y: unusedShrine.y };
    } else if (cur.beast.awakened && cur.beast.health > 0) {
      goal = cur.beast.position;
    } else if (visibleMonsters.length > 0 && cur.round <= 12) {
      const sorted = [...visibleMonsters].sort(
        (a, b) =>
          (b.attackedByThisRound.length > 0 ? 1 : 0) - (a.attackedByThisRound.length > 0 ? 1 : 0) ||
          manhattanDistance(exp.position, a.position) - manhattanDistance(exp.position, b.position)
      );
      goal = sorted[0].position;
    } else {
      // Push toward Beast lair once geared or exploring unentered tiles toward lair
      const unentered = Object.values(cur.tiles)
        .filter((t) => !t.entered && !t.obstacle)
        .sort(
          (a, b) =>
            manhattanDistance(a, cur.beastLairPosition) - manhattanDistance(b, cur.beastLairPosition) ||
            manhattanDistance(exp.position, a) - manhattanDistance(exp.position, b)
        );
      goal = cur.round >= 6 || exp.earnedCardIds.length >= 2 ? cur.beastLairPosition : (unentered[0] ? { x: unentered[0].x, y: unentered[0].y } : cur.beastLairPosition);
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
    cur = resolvePendingRelic(mRes.state, content);
    cur = tryEquipGear(cur, content);
    interactTileFeatures();
  }

  // Card play phase
  for (let pass = 0; pass < 4 && cur.status === 'active'; pass++) {
    const exp = getActiveExplorer(cur);
    if (!exp || exp.knockedOut) break;
    let playedAny = false;

    // 1. Heal cards when hurt (or reviving ally/pet)
    for (const inst of [...exp.hand]) {
      const def = content.cards.get(inst.cardId);
      if (!def || exp.arcs < def.arcCost || !def.effect.heal) continue;
      if (def.effect.damage && def.effect.heal) {
        // Nature's Grace: use when hurt OR adjacent enemy
        const hasAdj =
          (cur.beast.awakened && cur.beast.health > 0 && manhattanDistance(exp.position, cur.beast.position) <= 1) ||
          cur.monsters.some((m) => !m.hidden && manhattanDistance(exp.position, m.position) <= 1);
        if (exp.health <= exp.maxHealth - 2 || hasAdj) {
          const res = playCard(cur, exp.id, inst.instanceId, undefined, content);
          if (res.ok) {
            cur = res.state;
            healed = true;
            if (hasAdj) dealtDamage = true;
            playedAny = true;
            break;
          }
        }
        continue;
      }
      const targets = getValidCardTargets(cur, exp.id, def.id, content);
      const koTarget = targets.find((t) => t.explorerId && cur.explorers.find((e) => e.id === t.explorerId)?.knockedOut);
      const petNeedsRevive = Boolean(cur.pet && cur.pet.knockedOut && def.id === 'mend');
      const hurtTarget = targets
        .filter((t) => {
          const ally = cur.explorers.find((e) => e.id === t.explorerId);
          return ally && !ally.knockedOut && ally.health <= ally.maxHealth - 3;
        })
        .sort((a, b) => {
          const ea = cur.explorers.find((e) => e.id === a.explorerId)!;
          const eb = cur.explorers.find((e) => e.id === b.explorerId)!;
          return ea.health - eb.health;
        })[0];
      const chosen = koTarget ?? (petNeedsRevive ? { explorerId: exp.id } : hurtTarget);
      if (chosen) {
        const res = playCard(cur, exp.id, inst.instanceId, chosen, content);
        if (res.ok) {
          cur = res.state;
          healed = true;
          playedAny = true;
          break;
        }
      }
    }
    if (playedAny) continue;

    // 2. Kestrel Hunter's Mark before attacking
    const hmInst = exp.hand.find((i) => i.cardId === 'hunters_mark');
    if (hmInst && exp.arcs >= 1 && exp.nextBowShotBonusDamage === 0) {
      const hasAdjOrRange =
        (cur.beast.awakened && cur.beast.health > 0 && manhattanDistance(exp.position, cur.beast.position) <= 3) ||
        cur.monsters.some((m) => !m.hidden && manhattanDistance(exp.position, m.position) <= 3);
      if (hasAdjOrRange) {
        const r = playCard(cur, exp.id, hmInst.instanceId, undefined, content);
        if (r.ok) {
          cur = r.state;
          playedAny = true;
          continue;
        }
      }
    }

    // 3. Damage cards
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
        dealtDamage = true;
        playedAny = true;
        break;
      }
    }
    if (playedAny) continue;

    // 4. Shield cards when in danger
    const inDanger =
      (cur.beast.awakened && cur.beast.health > 0 && manhattanDistance(exp.position, cur.beast.position) <= 2) ||
      cur.monsters.some((m) => !m.hidden && manhattanDistance(exp.position, m.position) <= 2);
    if (inDanger && exp.shield < 3) {
      const shieldCard = exp.hand.find((inst) => {
        const d = content.cards.get(inst.cardId);
        return d && d.effect.shield && !d.effect.damage && exp.arcs >= d.arcCost;
      });
      if (shieldCard) {
        const res = playCard(cur, exp.id, shieldCard.instanceId, undefined, content);
        if (res.ok) {
          cur = res.state;
          if (content.cards.get(shieldCard.cardId)?.effect.heal) healed = true;
          playedAny = true;
        }
      }
    }
    if (!playedAny) break;
  }

  // Free Basic Attack
  if (cur.status === 'active') {
    const exp = getActiveExplorer(cur);
    if (exp && !exp.knockedOut && !exp.usedBasicStrikeThisTurn) {
      if (cur.beast.awakened && cur.beast.health > 0 && manhattanDistance(exp.position, cur.beast.position) <= 1) {
        const res = basicStrike(cur, exp.id, { targetBeast: true }, content);
        if (res.ok) {
          cur = res.state;
          dealtDamage = true;
        }
      } else {
        const adjMon = cur.monsters
          .filter((m) => !m.hidden && manhattanDistance(exp.position, m.position) <= 1)
          .sort((a, b) => a.health - b.health)[0];
        if (adjMon) {
          const res = basicStrike(cur, exp.id, { monsterId: adjMon.id }, content);
          if (res.ok) {
            cur = res.state;
            dealtDamage = true;
          }
        }
      }
    }
  }

  // Rest if hurt (or pet KO'd) and safe
  if (cur.status === 'active') {
    const exp = getActiveExplorer(cur);
    const wantsRest = exp && (exp.health <= exp.maxHealth - 2 || Boolean(cur.pet && cur.pet.knockedOut));
    if (exp && !exp.knockedOut && !exp.usedRestThisTurn && wantsRest && exp.arcs >= content.config.restArcCost) {
      const rRes = restExplorer(cur, exp.id, content);
      if (rRes.ok) {
        cur = rRes.state;
        healed = true;
        rests += 1;
      }
    }
  }

  return { state: cur, dealtDamage, healed, marketBuys, rests };
}

function simulateBatch(explorerIds: string[], singlePlayer: boolean, gamesCount: number, seedPrefix: string) {
  const content = loadContent();
  const maxRounds = singlePlayer ? content.config.maxRounds : 45;

  let wins = 0;
  let losses = 0;
  let timeouts = 0;
  let totalRounds = 0;
  let totalEndHealth = 0;
  let totalMarketPurchases = 0;
  let gamesWithMarket = 0;
  let totalShrines = 0;
  let totalRests = 0;
  let gamesWithPet = 0;
  let totalScars = 0;
  let totalDamageTurns = 0;
  let totalHealTurns = 0;
  let totalTurns = 0;
  let monsterReachedWithin6 = 0;
  let totalScore = 0;
  const biomeTotals = {
    frozen_span: 0,
    sunken_ruins: 0,
    lava_depths: 0,
    overgrown_terraces: 0
  };

  for (let i = 0; i < gamesCount; i++) {
    let state = createGame({
      seed: `${seedPrefix}-${i}`,
      explorerIds,
      singlePlayer,
      content
    });
    let safety = 0;
    let gameMarketBuys = 0;

    while (state.status === 'active' && state.round <= maxRounds && safety < 400) {
      safety += 1;
      const out = runBotTurn(state, content);
      state = out.state;
      totalTurns += 1;
      if (out.dealtDamage) totalDamageTurns += 1;
      if (out.healed) totalHealTurns += 1;
      gameMarketBuys += out.marketBuys;
      totalRests += out.rests;
      if (state.status !== 'active') break;
      state = endTurn(state, content).state;
    }

    if (state.status === 'won') wins += 1;
    else if (state.status === 'lost') losses += 1;
    else timeouts += 1;

    totalRounds += state.round;
    totalEndHealth += state.explorers.reduce((s, e) => s + e.health, 0) / state.explorers.length;
    totalMarketPurchases += gameMarketBuys;
    if (gameMarketBuys > 0) gamesWithMarket += 1;
    totalShrines += state.stats.shrinesUsed;
    if (state.stats.petUsed || state.pet !== null) gamesWithPet += 1;
    totalScars += state.stats.scarsTaken;
    if (state.stats.startingMonsterReachedRound !== null && state.stats.startingMonsterReachedRound <= 6) {
      monsterReachedWithin6 += 1;
    }
    biomeTotals.frozen_span += state.stats.biomesEntered.frozen_span ?? 0;
    biomeTotals.sunken_ruins += state.stats.biomesEntered.sunken_ruins ?? 0;
    biomeTotals.lava_depths += state.stats.biomesEntered.lava_depths ?? 0;
    biomeTotals.overgrown_terraces += state.stats.biomesEntered.overgrown_terraces ?? 0;
    totalScore += computeRunScore(state).score;
  }

  return {
    gamesCount,
    avgRounds: totalRounds / gamesCount,
    winRate: (wins / gamesCount) * 100,
    wins,
    losses,
    timeouts,
    avgEndHealth: totalEndHealth / gamesCount,
    avgMarketBuys: totalMarketPurchases / gamesCount,
    marketUsePct: (gamesWithMarket / gamesCount) * 100,
    avgShrines: totalShrines / gamesCount,
    avgRests: totalRests / gamesCount,
    petUsePct: (gamesWithPet / gamesCount) * 100,
    avgScars: totalScars / gamesCount,
    monsterReach6Pct: (monsterReachedWithin6 / gamesCount) * 100,
    damageTurnsPct: totalTurns > 0 ? (totalDamageTurns / totalTurns) * 100 : 0,
    healTurnsPct: totalTurns > 0 ? (totalHealTurns / totalTurns) * 100 : 0,
    biomesPerGame: {
      frozen_span: biomeTotals.frozen_span / gamesCount,
      sunken_ruins: biomeTotals.sunken_ruins / gamesCount,
      lava_depths: biomeTotals.lava_depths / gamesCount,
      overgrown_terraces: biomeTotals.overgrown_terraces / gamesCount
    },
    avgScore: totalScore / gamesCount
  };
}

function main(): void {
  const content = loadContent();
  console.log('=== STAGE 1 SINGLE-PLAYER SIMULATION (1,000 SEEDED GAMES PER EXPLORER, 15-ROUND LIMIT, BEAST STATS UNCHANGED) ===');
  for (const exp of content.lists.explorers) {
    const r = simulateBatch([exp.id], true, 1000, `s1-sp-${exp.id}`);
    console.log(
      `${exp.name.padEnd(10)} | len=${r.avgRounds.toFixed(1)} | win=${r.winRate.toFixed(1)}% (${r.wins}W/${r.losses}L) | endHP=${r.avgEndHealth.toFixed(2)} | mkt=${r.avgMarketBuys.toFixed(2)}/g shr=${r.avgShrines.toFixed(2)}/g | rest=${r.avgRests.toFixed(2)}/g | pet=${r.petUsePct.toFixed(1)}% | scars=${r.avgScars.toFixed(2)}/g | mob<=6=${r.monsterReach6Pct.toFixed(1)}% | dmg=${r.damageTurnsPct.toFixed(1)}% vs heal=${r.healTurnsPct.toFixed(1)}% | biomes(F/S/L/O)=${r.biomesPerGame.frozen_span.toFixed(1)}/${r.biomesPerGame.sunken_ruins.toFixed(1)}/${r.biomesPerGame.lava_depths.toFixed(1)}/${r.biomesPerGame.overgrown_terraces.toFixed(1)}`
    );
  }

  console.log('\n=== 4-PLAYER MULTIPLAYER SIMULATION (1,000 SEEDED GAMES) ===');
  const mp = simulateBatch(['aldric', 'kestrel', 'seraphine', 'brenna'], false, 1000, 's1-mp-4p');
  console.log(
    `4P Co-op   | len=${mp.avgRounds.toFixed(1)} | win=${mp.winRate.toFixed(1)}% (${mp.wins}W/${mp.losses}L/${mp.timeouts}T) | endHP=${mp.avgEndHealth.toFixed(2)} | mkt=${mp.avgMarketBuys.toFixed(2)}/g | mob<=6=${mp.monsterReach6Pct.toFixed(1)}% | pet=${mp.petUsePct.toFixed(1)}% | scars=${mp.avgScars.toFixed(2)}/g`
  );
}

main();
