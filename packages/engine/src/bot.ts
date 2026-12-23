// M1: Deterministic Bot Simulation Runner — plays full games to completion and reports stability & win rates.

import { applyIntent, canPlaceBuilding, createGame } from './engine.js';
import { loadDefaultContent } from './content.js';
import {
  chebyshevDistance,
  coordKey,
  findNextStepToward,
  getNeighbors8,
  hasLineOfSight,
  isAdjacentToExplored,
  isTilePassableForPlayer
} from './map.js';
import { getActivePlayer, getLivingPlayers, getPlayerHandLimit } from './helpers.js';
import type { ContentBundle, GameOutcome, GameState, PlayerIntent, PlayerSetup } from './types.js';

export interface BotGameReport {
  seed: string;
  playerCount: number;
  outcome: GameOutcome;
  rounds: number;
  actionsTaken: number;
  hadTraitor: boolean;
  bossSpawned: boolean;
  stalled: boolean;
  error?: string;
}

export interface BotSimulationSummary {
  totalGames: number;
  completedGames: number;
  crashes: number;
  stalls: number;
  outcomes: Record<GameOutcome, number>;
  traitorGames: number;
  avgRounds: number;
  maxRounds: number;
}

/** Deterministic bot policy choosing the next legal intent for the active player. */
export function chooseBotIntent(state: GameState, content: ContentBundle): PlayerIntent {
  const player = getActivePlayer(state);
  const charDef = content.characters.get(player.characterId)!;

  // 1. Accept any pending trade aimed at us
  const incomingTrade = state.pendingTrades.find((t) => t.toPlayerId === player.id);
  if (incomingTrade) {
    return { type: 'trade_accept', playerId: player.id, tradeId: incomingTrade.id };
  }

  // 2. Harvest crystal if standing on one
  const currentTile = state.tiles[coordKey(player.position)];
  if (currentTile?.hasCrystal && !currentTile.crystalHarvested) {
    return { type: 'harvest_crystal', playerId: player.id };
  }

  // 3. Visit Healing Shrine or Crystal Mine if on it and not yet visited this round
  if (
    currentTile?.locationId === 'healing_shrine' &&
    player.health < player.maxHealth &&
    !currentTile.locationVisitedThisRoundBy.includes(player.id)
  ) {
    return { type: 'visit_location', playerId: player.id };
  }
  if (
    currentTile?.locationId === 'crystal_mine' &&
    !currentTile.locationVisitedThisRoundBy.includes(player.id)
  ) {
    return { type: 'visit_location', playerId: player.id };
  }

  // 4. Traitor opportunistic play: attack adjacent explorer if able
  if (player.isTraitor && !player.usedGeneralThisTurn) {
    const adjacentExplorer = getLivingPlayers(state).find(
      (p) => !p.isTraitor && chebyshevDistance(player.position, p.position) <= charDef.basicAttackRange
    );
    if (adjacentExplorer && (state.round >= 4 || adjacentExplorer.health <= 3)) {
      return {
        type: 'attack',
        playerId: player.id,
        targetPlayerId: adjacentExplorer.id
      };
    }
  }

  // 5. Use Signature Action if not used yet
  if (!player.usedSignatureThisTurn) {
    const sig = charDef.signatureAction;
    if (sig.effect === 'counter_stance' && !player.riposteActive) {
      return { type: 'signature', playerId: player.id };
    }
    if (sig.effect === 'heal_allies') {
      const hurt = getLivingPlayers(state).filter(
        (p) => chebyshevDistance(player.position, p.position) <= (sig.range ?? 2) && p.health < p.maxHealth
      );
      if (hurt.length > 0) {
        return { type: 'signature', playerId: player.id, targetPlayerIds: hurt.slice(0, 2).map((p) => p.id) };
      }
    }
    if (sig.effect === 'ranged_attack_ignore_cover') {
      const range = sig.range ?? 3;
      if (state.boss.spawned && state.boss.position && chebyshevDistance(player.position, state.boss.position) <= range) {
        return { type: 'signature', playerId: player.id, targetBoss: true };
      }
      const mob = state.monsters.find((m) => chebyshevDistance(player.position, m.position) <= range);
      if (mob) {
        return { type: 'signature', playerId: player.id, targetMonsterId: mob.id };
      }
    }
    if (sig.effect === 'damage_and_knockback') {
      if (state.boss.spawned && state.boss.position && chebyshevDistance(player.position, state.boss.position) <= 1) {
        return { type: 'signature', playerId: player.id, targetBoss: true };
      }
      const mob = state.monsters.find((m) => chebyshevDistance(player.position, m.position) <= 1);
      if (mob) {
        return { type: 'signature', playerId: player.id, targetMonsterId: mob.id };
      }
    }
    if (sig.effect === 'place_barrier' && state.monsters.length > 0) {
      const adjTile = getNeighbors8(player.position)
        .map((c) => state.tiles[coordKey(c)])
        .find((t) => t && t.explored && !t.isCliff && !t.isWall && !t.barrier);
      if (adjTile) {
        return { type: 'signature', playerId: player.id, target: { x: adjTile.x, y: adjTile.y } };
      }
    }
  }

  // 6. Move toward boss (if spawned) or nearest monster or unexplored edge (up to effective Speed)
  const botSpeed = Math.max(1, player.baseSpeed + player.speedModifier);
  if (player.freeMovesUsedThisTurn < botSpeed && player.rootedTurns <= 0) {
    let goal = state.boss.spawned && state.boss.position ? state.boss.position : null;
    if (!goal && state.monsters.length > 0) {
      const nearestMob = [...state.monsters].sort(
        (a, b) => chebyshevDistance(player.position, a.position) - chebyshevDistance(player.position, b.position)
      )[0];
      goal = nearestMob.position;
    }
    if (!goal) {
      const fogEdge = Object.values(state.tiles).find(
        (t) => !t.explored && isAdjacentToExplored(state.tiles, t)
      );
      if (fogEdge) goal = { x: fogEdge.x, y: fogEdge.y };
    }
    if (goal && chebyshevDistance(player.position, goal) > charDef.basicAttackRange) {
      const nextStep = findNextStepToward(
        state,
        player.position,
        goal,
        (t) =>
          Boolean(
            t &&
              t.explored &&
              isTilePassableForPlayer(t, false) &&
              !(t.structureId && t.structureRole === 'interior' && currentTile?.structureId !== t.structureId) &&
              !state.monsters.some((m) => m.trait === 'block_tile' && m.position.x === t.x && m.position.y === t.y)
          ),
        false
      );
      if (nextStep) {
        return { type: 'move', playerId: player.id, target: nextStep };
      }
    }
  }

  // 6b. Use healing items if injured
  if (player.health <= Math.floor(player.maxHealth * 0.6)) {
    const healItem = player.items.find((i) => {
      const d = content.items.get(i.itemId);
      return d && d.effect.kind === 'heal_self' && !(d.usesPerRound && i.usedThisRound);
    });
    if (healItem) {
      return { type: 'use_item', playerId: player.id, itemInstanceId: healItem.instanceId };
    }
  }

  // 7. General action: attack boss or monster in range (prefer weapon if ranged/stronger)
  if (!player.usedGeneralThisTurn) {
    // Play Quick Strike or damage card if boss/monster is adjacent and affordable
    const quickCard = player.hand.find((c) => {
      const d = content.cards.get(c.cardId);
      return d && d.effect.kind === 'damage' && player.arcs >= d.arcCost;
    });
    if (quickCard) {
      const d = content.cards.get(quickCard.cardId)!;
      const r = (d.effect.range as number) ?? 1;
      if (state.boss.spawned && state.boss.position && chebyshevDistance(player.position, state.boss.position) <= r) {
        return { type: 'play_card', playerId: player.id, cardInstanceId: quickCard.instanceId, targetBoss: true };
      }
      const adjMob = state.monsters.find((m) => chebyshevDistance(player.position, m.position) <= r);
      if (adjMob) {
        return { type: 'play_card', playerId: player.id, cardInstanceId: quickCard.instanceId, targetMonsterId: adjMob.id };
      }
    }

    const weaponItem = player.items.find((i) => content.items.get(i.itemId)?.effect.kind === 'weapon');
    const weaponDef = weaponItem ? content.items.get(weaponItem.itemId) : undefined;
    const baseRange = weaponDef ? ((weaponDef.effect.range as number) ?? 1) : charDef.basicAttackRange;
    const isRanged = weaponDef ? Boolean(weaponDef.effect.ranged) : baseRange >= 2;
    const effectiveRange =
      isRanged && charDef.activeAbility.effect === 'ranged_bonus_range'
        ? baseRange + (charDef.activeAbility.amount ?? 1)
        : baseRange;

    if (
      state.boss.spawned &&
      state.boss.position &&
      chebyshevDistance(player.position, state.boss.position) <= effectiveRange &&
      hasLineOfSight(state.tiles, player.position, state.boss.position)
    ) {
      return {
        type: 'attack',
        playerId: player.id,
        targetBoss: true,
        itemInstanceId: weaponItem?.instanceId
      };
    }

    const mobInRange = state.monsters.find(
      (m) =>
        chebyshevDistance(player.position, m.position) <= effectiveRange &&
        hasLineOfSight(state.tiles, player.position, m.position)
    );
    if (mobInRange) {
      return {
        type: 'attack',
        playerId: player.id,
        targetMonsterId: mobInRange.id,
        itemInstanceId: weaponItem?.instanceId
      };
    }

    // Play Forage if low on arcs
    const forageCard = player.hand.find((c) => c.cardId === 'forage');
    if (forageCard && player.arcs < 3) {
      return { type: 'play_card', playerId: player.id, cardInstanceId: forageCard.instanceId };
    }

    // Explore adjacent unexplored tile closest to boss (or player)
    const targetRef = state.boss.position ?? player.position;
    const exploreTargets = Object.values(state.tiles)
      .filter((t) => !t.explored && isAdjacentToExplored(state.tiles, t))
      .sort((a, b) => chebyshevDistance(a, targetRef) - chebyshevDistance(b, targetRef));
    if (exploreTargets.length > 0) {
      return { type: 'explore', playerId: player.id, target: { x: exploreTargets[0].x, y: exploreTargets[0].y } };
    }

    // Build a Hearth Turret or Barricade if we have arcs
    if (player.arcs >= 3) {
      const buildCheck = canPlaceBuilding(state, player.id, 'hearth_turret', player.position, content);
      if (buildCheck.ok) {
        return { type: 'build', playerId: player.id, buildingId: 'hearth_turret', target: player.position };
      }
    }

    // Draw a card if under hand limit
    if (player.hand.length < getPlayerHandLimit(state, player, content) && (player.deck.length > 0 || player.discard.length > 0)) {
      return { type: 'draw', playerId: player.id };
    }
  }

  // 8. End turn
  return { type: 'end_turn', playerId: player.id };
}

export function runBotGame(
  seed: string,
  playerCount: 3 | 4 = 4,
  content: ContentBundle = loadDefaultContent(),
  maxRounds = 60
): BotGameReport {
  const activeChars = content.lists.activeCharacters;
  const players: PlayerSetup[] = [];
  for (let i = 0; i < playerCount; i++) {
    const ch = activeChars[i % activeChars.length];
    players.push({
      id: `bot_${i + 1}`,
      name: ch.name.split(' ')[0],
      characterId: ch.id
    });
  }

  let state: GameState;
  try {
    state = createGame({ seed, players, content });
  } catch (err) {
    return {
      seed,
      playerCount,
      outcome: 'none',
      rounds: 0,
      actionsTaken: 0,
      hadTraitor: false,
      bossSpawned: false,
      stalled: true,
      error: err instanceof Error ? err.message : String(err)
    };
  }

  let actionsTaken = 0;
  const maxActions = maxRounds * playerCount * 10;

  while (state.phase === 'active' && state.round <= maxRounds && actionsTaken < maxActions) {
    const intent = chooseBotIntent(state, content);
    const res = applyIntent(state, intent, content);
    actionsTaken += 1;
    if (!res.ok) {
      // Fallback to end_turn so bot never stalls on a rejected intent
      const active = getActivePlayer(state);
      applyIntent(state, { type: 'end_turn', playerId: active.id }, content);
      actionsTaken += 1;
    }
  }

  return {
    seed,
    playerCount,
    outcome: state.outcome,
    rounds: state.round,
    actionsTaken,
    hadTraitor: state.traitorPresent,
    bossSpawned: state.boss.spawned,
    stalled: state.phase !== 'ended'
  };
}

export function runBotSimulation(
  count: number,
  playerCount: 3 | 4 = 4,
  seedPrefix = 'sim',
  content: ContentBundle = loadDefaultContent()
): BotSimulationSummary {
  const outcomes: Record<GameOutcome, number> = {
    none: 0,
    explorers_win: 0,
    traitor_win: 0,
    monsters_win: 0
  };
  let crashes = 0;
  let stalls = 0;
  let traitorGames = 0;
  let totalRounds = 0;
  let maxRounds = 0;

  for (let i = 0; i < count; i++) {
    const rep = runBotGame(`${seedPrefix}-${i}`, playerCount, content);
    if (rep.error) crashes += 1;
    if (rep.stalled) stalls += 1;
    if (rep.hadTraitor) traitorGames += 1;
    outcomes[rep.outcome] += 1;
    totalRounds += rep.rounds;
    if (rep.rounds > maxRounds) maxRounds = rep.rounds;
  }

  return {
    totalGames: count,
    completedGames: count - crashes - stalls,
    crashes,
    stalls,
    outcomes,
    traitorGames,
    avgRounds: count > 0 ? Number((totalRounds / count).toFixed(2)) : 0,
    maxRounds
  };
}
