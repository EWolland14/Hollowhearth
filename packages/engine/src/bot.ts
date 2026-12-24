// Priority 0: Deterministic Card-Only Bot AI & Balance Simulation Runner.

import { applyIntent, canPlaceBuilding, createGame, getEffectiveSpeed } from './engine.js';
import { loadDefaultContent } from './content.js';
import {
  chebyshevDistance,
  coordKey,
  findNextStepToward,
  getNeighbors4,
  getNeighbors8,
  hasLineOfSight,
  isAdjacentToExplored,
  isTilePassableForPlayer
} from './map.js';
import { getActivePlayer, getLivingPlayers } from './helpers.js';
import type { ContentBundle, Coord, GameOutcome, GameState, PlayerIntent, PlayerSetup, PlayerState } from './types.js';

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
  avgArcsEarnedPerRound: number;
  avgArcsSpentPerRound: number;
  maxConsecutiveNoCardTurns: number;
  noActionTurnRatio: number;
  firstExitsChosen: string[];
}

export interface BotSimulationSummary {
  totalGames: number;
  completedGames: number;
  crashes: number;
  stalls: number;
  outcomes: Record<GameOutcome, number>;
  traitorGames: number;
  explorerWinRate: number;
  explorerWinRateWithTraitor: number;
  avgRounds: number;
  maxRounds: number;
  avgArcsEarnedPerRound: number;
  avgArcsSpentPerRound: number;
  maxConsecutiveNoCardTurns: number;
  noActionTurnRatio: number;
  variedExitGameRate: number;
}

const EXIT_TARGETS: Array<{ id: string; exit: Coord; dest: Coord; biome: string }> = [
  { id: 'west_frozen', exit: { x: -2, y: 0 }, dest: { x: -4, y: 0 }, biome: 'frozen_span' },
  { id: 'east_ruins', exit: { x: 2, y: 0 }, dest: { x: 4, y: 1 }, biome: 'sunken_ruins' },
  { id: 'south_lava', exit: { x: 0, y: 2 }, dest: { x: -1, y: 5 }, biome: 'lava_depths' }
];

function stableHash(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

/** Choose a purposeful opening exit for a bot based on seed, role, and Speed tradeoff. */
function chooseOpeningExit(state: GameState, player: PlayerState): (typeof EXIT_TARGETS)[number] {
  const h = stableHash(`${state.seed}:${player.id}:${player.characterId}`);
  const speed = player.baseSpeed;
  // High speed scouts (Speed 4) frequently contest the distant Scriptorium or Market;
  // Speed 2 paladins/guardians favor the closer Shrine or Market, while still varying across games.
  if (speed >= 4) {
    const roll = h % 10;
    if (roll < 5) return EXIT_TARGETS[2]; // South Lava Depths / Scriptorium (4 tiles)
    if (roll < 8) return EXIT_TARGETS[1]; // East Sunken Ruins / Market (3 tiles)
    return EXIT_TARGETS[0]; // West Frozen Span / Shrine (2 tiles)
  }
  if (speed === 3) {
    const roll = h % 9;
    if (roll < 4) return EXIT_TARGETS[1];
    if (roll < 7) return EXIT_TARGETS[2];
    return EXIT_TARGETS[0];
  }
  // Speed 2
  const roll = h % 10;
  if (roll < 4) return EXIT_TARGETS[0];
  if (roll < 8) return EXIT_TARGETS[1];
  return EXIT_TARGETS[2];
}

function isTileKnownDangerous(state: GameState, player: PlayerState, coord: Coord, content: ContentBundle): boolean {
  const tile = state.tiles[coordKey(coord)];
  if (!tile || !tile.isDangerous) return false;
  const charDef = content.characters.get(player.characterId);
  const canSeeDanger = charDef?.activeAbility.effect === 'see_danger';
  return tile.dangerRevealed || canSeeDanger;
}

/** Deterministic card-only bot policy choosing the next legal intent for the active player. */
export function chooseBotIntent(state: GameState, content: ContentBundle): PlayerIntent {
  const player = getActivePlayer(state);
  const charDef = content.characters.get(player.characterId)!;
  const currentTile = state.tiles[coordKey(player.position)];

  // 1. Accept any pending trade aimed at us
  const incomingTrade = state.pendingTrades.find((t) => t.toPlayerId === player.id);
  if (incomingTrade) {
    return { type: 'trade_accept', playerId: player.id, tradeId: incomingTrade.id };
  }

  // 2. If Market is open this turn, buy the best affordable item
  if (player.marketOpenThisTurn && state.marketStock.length > 0 && player.items.length < 3 + player.bonusItemSlots) {
    const affordable = state.marketStock
      .filter((s) => s.kind === 'item' && s.price <= player.arcs)
      .sort((a, b) => b.price - a.price);
    if (affordable.length > 0) {
      return { type: 'visit_location', playerId: player.id, marketBuyId: affordable[0].id };
    }
  }

  // 3. Use healing items if injured (items do not consume the 1 card play per turn)
  if (player.health <= Math.floor(player.maxHealth * 0.65)) {
    const healItem = player.items.find((i) => {
      const d = content.items.get(i.itemId);
      return d && (d.effect.kind === 'heal_self' || d.effect.kind === 'cleanse_and_heal') && !(d.usesPerRound && i.usedThisRound);
    });
    if (healItem) {
      return { type: 'use_item', playerId: player.id, itemInstanceId: healItem.instanceId };
    }
  }

  // 4. Free Speed-limited cardinal movement (priority: leave danger -> heal if critical -> fight boss -> fight monster -> opening exit / unexplored)
  const botSpeed = getEffectiveSpeed(player, content);
  if (player.freeMovesUsedThisTurn < botSpeed && player.rootedTurns <= 0) {
    const canPass = (t: (typeof state.tiles)[string] | undefined, avoidDanger: boolean): boolean => {
      if (!t || !t.explored || !isTilePassableForPlayer(t, false)) return false;
      if (t.structureId && t.structureRole === 'interior' && currentTile?.structureId !== t.structureId) return false;
      if (currentTile?.structureId && currentTile.structureRole === 'interior' && t.structureId !== currentTile.structureId) return false;
      if (state.monsters.some((m) => m.trait === 'block_tile' && m.position.x === t.x && m.position.y === t.y)) {
        return false;
      }
      if (avoidDanger && isTileKnownDangerous(state, player, { x: t.x, y: t.y }, content)) {
        return false;
      }
      return true;
    };

    // 4a. Leave known dangerous tile immediately if standing on one
    if (currentTile && isTileKnownDangerous(state, player, player.position, content)) {
      const safeNeighbor = getNeighbors4(player.position)
        .map((c) => state.tiles[coordKey(c)])
        .find((t) => canPass(t, true));
      if (safeNeighbor) {
        return { type: 'move', playerId: player.id, target: { x: safeNeighbor.x, y: safeNeighbor.y } };
      }
    }

    let goal: Coord | null = null;
    let stopDistance = charDef.basicAttackRange;

    // 4b. If low HP (<= 4) and Healing Shrine is explored, move to Shrine
    const shrineTile = Object.values(state.tiles).find((t) => t.locationId === 'healing_shrine' && t.explored);
    if (player.health <= 4 && shrineTile && (player.position.x !== shrineTile.x || player.position.y !== shrineTile.y)) {
      goal = { x: shrineTile.x, y: shrineTile.y };
      stopDistance = 0;
    }

    // 4c. Boss priority once spawned (traitor stalks explorers instead of helping slay the Boss!)
    if (!goal && state.boss.spawned && state.boss.position) {
      if (player.isTraitor) {
        const prey = getLivingPlayers(state)
          .filter((p) => !p.isTraitor)
          .sort((a, b) => a.health - b.health || chebyshevDistance(player.position, a.position) - chebyshevDistance(player.position, b.position))[0];
        if (prey) {
          goal = prey.position;
          stopDistance = charDef.basicAttackRange;
        }
      } else {
        goal = state.boss.position;
        stopDistance = charDef.basicAttackRange;
      }
    }

    // 4d. Nearest monster in explored area (traitor prefers hunting isolated explorers from Round 3+)
    if (!goal && player.isTraitor && state.round >= 3) {
      const prey = getLivingPlayers(state)
        .filter((p) => !p.isTraitor)
        .sort((a, b) => a.health - b.health || chebyshevDistance(player.position, a.position) - chebyshevDistance(player.position, b.position))[0];
      if (prey) {
        goal = prey.position;
        stopDistance = charDef.basicAttackRange;
      }
    }
    if (!goal && state.monsters.length > 0 && !player.isTraitor) {
      const nearestMob = [...state.monsters].sort(
        (a, b) => chebyshevDistance(player.position, a.position) - chebyshevDistance(player.position, b.position)
      )[0];
      goal = nearestMob.position;
      stopDistance = charDef.basicAttackRange;
    }

    // 4e. Purposeful opening exit if still in Campsite, else head toward exit destination, crystal, unexplored edge, or Boss Territory
    if (!goal) {
      const chosenExit = chooseOpeningExit(state, player);
      if (currentTile?.biome === 'campsite') {
        goal = chosenExit.exit;
        stopDistance = 0;
      } else {
        const destTile = state.tiles[coordKey(chosenExit.dest)];
        if (destTile && destTile.explored && (player.position.x !== destTile.x || player.position.y !== destTile.y) && state.round <= 3) {
          goal = chosenExit.dest;
          stopDistance = 0;
        } else {
          const hasExploreCard = player.hand.some((c) => {
            const d = content.cards.get(c.cardId);
            return d && d.effect.kind === 'explore_region' && player.arcs >= d.arcCost;
          });
          const crystalTile = Object.values(state.tiles)
            .filter((t) => t.explored && t.hasCrystal && !t.crystalHarvested && canPass(t, true))
            .sort((a, b) => chebyshevDistance(player.position, a) - chebyshevDistance(player.position, b))[0];
          const bossZone = Object.values(state.tiles).find((t) => t.isBossTerritory && t.explored && canPass(t, false));
          const fogEdge = hasExploreCard
            ? Object.values(state.tiles)
                .filter((t) => !t.explored && isAdjacentToExplored(state.tiles, t))
                .sort((a, b) => chebyshevDistance(player.position, a) - chebyshevDistance(player.position, b))[0]
            : undefined;
          if (fogEdge) {
            goal = { x: fogEdge.x, y: fogEdge.y };
            stopDistance = 1;
          } else if (crystalTile) {
            goal = { x: crystalTile.x, y: crystalTile.y };
            stopDistance = 0;
          } else if (bossZone) {
            goal = { x: bossZone.x, y: bossZone.y };
            stopDistance = 0;
          } else {
            // Patrol toward any explored neighbor to keep hunting
            const step = getNeighbors4(player.position)
              .map((c) => state.tiles[coordKey(c)])
              .find((t) => canPass(t, true));
            if (step) {
              return { type: 'move', playerId: player.id, target: { x: step.x, y: step.y } };
            }
          }
        }
      }
    }

    if (goal && chebyshevDistance(player.position, goal) > stopDistance) {
      // Try safe path first (avoiding known dangerous tiles)
      let nextStep = findNextStepToward(state, player.position, goal, (t) => canPass(t, true), false);
      if (!nextStep) {
        nextStep = findNextStepToward(state, player.position, goal, (t) => canPass(t, false), false);
      }
      if (nextStep) {
        return { type: 'move', playerId: player.id, target: nextStep };
      }
    }
  }

  // 5. Play 1 Card per Turn (everything other than Move & Item use is a Card!)
  if (!player.usedCardThisTurn) {
    // 5a. Traitor opportunistic sabotage / attack against adjacent explorer
    if (player.isTraitor) {
      const adjacentExplorer = getLivingPlayers(state)
        .filter((p) => !p.isTraitor && chebyshevDistance(player.position, p.position) <= charDef.basicAttackRange)
        .sort((a, b) => a.health - b.health)[0];
      if (adjacentExplorer && (state.round >= 2 || adjacentExplorer.health <= 4)) {
        const dmgCard = player.hand.find((c) => {
          const d = content.cards.get(c.cardId);
          return d && d.effect.kind === 'basic_attack';
        });
        if (dmgCard) {
          return {
            type: 'play_card',
            playerId: player.id,
            cardInstanceId: dmgCard.instanceId,
            targetPlayerId: adjacentExplorer.id
          };
        }
      }
    }

    // 5b. Wizard spell casting (Arcs only)
    if (player.isWizard) {
      const spellCard = player.hand.find((c) => c.kind === 'spell');
      if (spellCard) {
        const spellDef = content.lists.spells.find((s) => s.cardId === spellCard.cardId);
        if (spellDef && player.arcs >= spellDef.cost.arcs) {
          if (spellDef.effect.kind === 'damage') {
            if (state.boss.spawned && state.boss.position && chebyshevDistance(player.position, state.boss.position) <= spellDef.range) {
              return { type: 'play_card', playerId: player.id, cardInstanceId: spellCard.instanceId, targetBoss: true };
            }
            const m = state.monsters.find((mob) => chebyshevDistance(player.position, mob.position) <= spellDef.range);
            if (m) {
              return { type: 'play_card', playerId: player.id, cardInstanceId: spellCard.instanceId, targetMonsterId: m.id };
            }
          } else if (spellDef.effect.kind === 'aoe_damage') {
            const hasTarget =
              (state.boss.spawned && state.boss.position && chebyshevDistance(player.position, state.boss.position) <= spellDef.range) ||
              state.monsters.some((mob) => chebyshevDistance(player.position, mob.position) <= spellDef.range);
            if (hasTarget) {
              return { type: 'play_card', playerId: player.id, cardInstanceId: spellCard.instanceId };
            }
          } else if (spellDef.effect.kind === 'buff_defense') {
            return { type: 'play_card', playerId: player.id, cardInstanceId: spellCard.instanceId, targetPlayerId: player.id };
          }
        }
      }
    }

    // 5c. Market Visit card when standing on Market and we can afford an item
    if (currentTile?.locationId === 'market' && state.marketStock.some((s) => s.kind === 'item' && s.price <= player.arcs)) {
      const marketCard = player.hand.find((c) => c.cardId === 'market_visit');
      if (marketCard) {
        return { type: 'play_card', playerId: player.id, cardInstanceId: marketCard.instanceId };
      }
    }

    // 5d. Strongest affordable attack / damage card on Boss or monster in range (traitor skips attacking Boss)
    const attackCards = player.hand
      .filter((c) => {
        const d = content.cards.get(c.cardId);
        if (!d || player.arcs < d.arcCost) return false;
        return ['damage', 'multi_damage', 'aoe_damage', 'damage_and_knockback'].includes(String(d.effect.kind));
      })
      .sort((a, b) => (content.cards.get(b.cardId)?.arcCost ?? 0) - (content.cards.get(a.cardId)?.arcCost ?? 0));

    if (!player.isTraitor) {
      for (const card of attackCards) {
        const d = content.cards.get(card.cardId)!;
        const range = (d.effect.range as number) ?? 1;
        if (d.effect.kind === 'aoe_damage') {
          const hitsBoss = state.boss.spawned && state.boss.position && chebyshevDistance(player.position, state.boss.position) <= range;
          const hitsMob = state.monsters.some((m) => chebyshevDistance(player.position, m.position) <= range);
          if (hitsBoss || hitsMob) {
            return { type: 'play_card', playerId: player.id, cardInstanceId: card.instanceId };
          }
        } else {
          if (state.boss.spawned && state.boss.position && chebyshevDistance(player.position, state.boss.position) <= range) {
            return { type: 'play_card', playerId: player.id, cardInstanceId: card.instanceId, targetBoss: true };
          }
          const mob = state.monsters.find((m) => chebyshevDistance(player.position, m.position) <= range);
          if (mob) {
            return { type: 'play_card', playerId: player.id, cardInstanceId: card.instanceId, targetMonsterId: mob.id };
          }
        }
      }

      // 5e. Basic Attack (always in hand, 0 arcs!)
      const basicCard = player.hand.find((c) => c.cardId === 'basic_attack');
      if (basicCard) {
        const range = charDef.basicAttackRange;
        if (
          state.boss.spawned &&
          state.boss.position &&
          chebyshevDistance(player.position, state.boss.position) <= range &&
          hasLineOfSight(state.tiles, player.position, state.boss.position)
        ) {
          return { type: 'play_card', playerId: player.id, cardInstanceId: basicCard.instanceId, targetBoss: true };
        }
        const mobInRange = state.monsters.find(
          (m) =>
            chebyshevDistance(player.position, m.position) <= range &&
            hasLineOfSight(state.tiles, player.position, m.position)
        );
        if (mobInRange) {
          return { type: 'play_card', playerId: player.id, cardInstanceId: basicCard.instanceId, targetMonsterId: mobInRange.id };
        }
      }
    }

    // 5f. Self-heal / counter stance / defense cards when injured or threatened
    if (player.health <= player.maxHealth - 2) {
      const healCard = player.hand.find((c) => {
        const d = content.cards.get(c.cardId);
        return d && (d.effect.kind === 'heal_self' || d.effect.kind === 'heal' || d.effect.kind === 'heal_tile_allies') && player.arcs >= d.arcCost;
      });
      if (healCard) {
        return { type: 'play_card', playerId: player.id, cardInstanceId: healCard.instanceId, targetPlayerId: player.id };
      }
    }

    const riposteCard = player.hand.find((c) => {
      const d = content.cards.get(c.cardId);
      return d && d.effect.kind === 'counter_stance' && !player.riposteActive && player.arcs >= d.arcCost;
    });
    if (riposteCard && (state.monsters.length > 0 || state.boss.spawned)) {
      return { type: 'play_card', playerId: player.id, cardInstanceId: riposteCard.instanceId };
    }

    // 5g. Explore card on nearest unexplored region tile
    const exploreCard = player.hand.find((c) => {
      const d = content.cards.get(c.cardId);
      return d && d.effect.kind === 'explore_region' && player.arcs >= d.arcCost;
    });
    if (exploreCard) {
      const targetRef = state.boss.position ?? player.position;
      const exploreTargets = Object.values(state.tiles)
        .filter((t) => !t.explored && isAdjacentToExplored(state.tiles, t))
        .sort((a, b) => chebyshevDistance(a, targetRef) - chebyshevDistance(b, targetRef));
      if (exploreTargets.length > 0) {
        return {
          type: 'play_card',
          playerId: player.id,
          cardInstanceId: exploreCard.instanceId,
          target: { x: exploreTargets[0].x, y: exploreTargets[0].y }
        };
      }
    }

    // 5h. Build cards (Hearth Turret, Barricade, Lookout) when affordable
    const buildOrder = ['build_hearth_turret', 'build_barricade', 'build_lookout'];
    for (const cid of buildOrder) {
      const bCard = player.hand.find((c) => c.cardId === cid);
      if (!bCard) continue;
      const d = content.cards.get(bCard.cardId);
      if (!d || player.arcs < d.arcCost) continue;
      const bId = String(d.effect.buildingId ?? '');
      const checkHere = canPlaceBuilding(state, player.id, bId, player.position, content);
      if (checkHere.ok) {
        return { type: 'play_card', playerId: player.id, cardInstanceId: bCard.instanceId, target: player.position };
      }
      const adj = getNeighbors4(player.position).find((c) => canPlaceBuilding(state, player.id, bId, c, content).ok);
      if (adj) {
        return { type: 'play_card', playerId: player.id, cardInstanceId: bCard.instanceId, target: adj };
      }
    }

    // 5i. Utility cards (Holy Bulwark barrier, Silent Step)
    const bulwarkCard = player.hand.find((c) => {
      const d = content.cards.get(c.cardId);
      return d && d.effect.kind === 'place_barrier' && player.arcs >= d.arcCost;
    });
    if (bulwarkCard && (state.monsters.length > 0 || state.boss.spawned)) {
      const adjTile = getNeighbors8(player.position)
        .map((c) => state.tiles[coordKey(c)])
        .find((t) => t && t.explored && !t.isCliff && !t.isWall && !t.barrier);
      if (adjTile) {
        return { type: 'play_card', playerId: player.id, cardInstanceId: bulwarkCard.instanceId, target: { x: adjTile.x, y: adjTile.y } };
      }
    }
  }

  // 6. End turn
  return { type: 'end_turn', playerId: player.id };
}

/** Returns true if the active player has at least one legal move OR playable card/item option this turn. */
function hasPlayableOption(state: GameState, player: PlayerState, content: ContentBundle): boolean {
  // 1. Free cardinal move available within Speed?
  const speed = getEffectiveSpeed(player, content);
  if (player.freeMovesUsedThisTurn < speed && player.rootedTurns <= 0) {
    const curr = state.tiles[coordKey(player.position)];
    for (const c of getNeighbors4(player.position)) {
      const t = state.tiles[coordKey(c)];
      if (!t || !t.explored || !isTilePassableForPlayer(t, false)) continue;
      if (t.structureId && t.structureRole === 'interior' && curr?.structureId !== t.structureId) continue;
      if (curr?.structureId && curr.structureRole === 'interior' && t.structureId !== curr.structureId) continue;
      if (state.monsters.some((m) => m.trait === 'block_tile' && m.position.x === t.x && m.position.y === t.y)) continue;
      return true;
    }
  }
  // 2. Any affordable card in hand with a legal target (or Basic Attack with an in-range enemy)?
  if (!player.usedCardThisTurn) {
    const charDef = content.characters.get(player.characterId)!;
    for (const card of player.hand) {
      if (card.cardId === 'basic_attack') {
        const range = charDef.basicAttackRange;
        if (
          (state.boss.spawned && state.boss.position && chebyshevDistance(player.position, state.boss.position) <= range) ||
          state.monsters.some((m) => chebyshevDistance(player.position, m.position) <= range)
        ) {
          return true;
        }
        continue;
      }
      const def = content.cards.get(card.cardId);
      if (!def || player.arcs < def.arcCost) continue;
      if (['heal_self', 'heal', 'heal_tile_allies', 'counter_stance', 'gain_arcs'].includes(String(def.effect.kind))) {
        return true;
      }
      if (def.effect.kind === 'explore_region') {
        if (Object.values(state.tiles).some((t) => !t.explored && isAdjacentToExplored(state.tiles, t))) return true;
      }
      if (def.effect.kind === 'place_building') {
        const bId = String(def.effect.buildingId ?? '');
        if (canPlaceBuilding(state, player.id, bId, player.position, content).ok) return true;
      }
    }
  }
  return false;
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
      characterId: ch.id,
      isBot: true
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
      error: err instanceof Error ? err.message : String(err),
      avgArcsEarnedPerRound: 0,
      avgArcsSpentPerRound: 0,
      maxConsecutiveNoCardTurns: 0,
      noActionTurnRatio: 0,
      firstExitsChosen: []
    };
  }

  let actionsTaken = 0;
  const maxActions = maxRounds * playerCount * 12;

  // Telemetry trackers for Economy & Opening Exits acceptance tests
  const consecutiveIdleByPlayer: Record<string, number> = {};
  let maxConsecutiveNoCardTurns = 0;
  let totalTurns = 0;
  let noActionTurns = 0;
  let totalArcsSpent = 0;
  const firstExitByPlayer = new Map<string, string>();
  const turnMoved = new Set<string>();
  const turnPlayed = new Set<string>();
  const turnHadOption = new Set<string>();

  while (state.phase === 'active' && state.round <= maxRounds && actionsTaken < maxActions) {
    const active = getActivePlayer(state);
    if (!turnHadOption.has(active.id) && hasPlayableOption(state, active, content)) {
      turnHadOption.add(active.id);
    }
    const arcsBefore = active.arcs;
    const intent = chooseBotIntent(state, content);
    const res = applyIntent(state, intent, content);
    actionsTaken += 1;

    if (res.ok) {
      if (active.arcs < arcsBefore) {
        totalArcsSpent += arcsBefore - active.arcs;
      }
      if (intent.type === 'move') {
        turnMoved.add(active.id);
        const t = state.tiles[coordKey(active.position)];
        if (t?.exitInfo && !firstExitByPlayer.has(active.id)) {
          firstExitByPlayer.set(active.id, t.exitInfo.biome);
        }
      }
      if (intent.type === 'play_card' || intent.type === 'use_item' || intent.type === 'visit_location') {
        turnPlayed.add(active.id);
      }
      if (intent.type === 'end_turn') {
        totalTurns += 1;
        const hadPlayable = turnMoved.has(active.id) || turnPlayed.has(active.id) || turnHadOption.has(active.id);
        if (!hadPlayable) {
          noActionTurns += 1;
          consecutiveIdleByPlayer[active.id] = (consecutiveIdleByPlayer[active.id] ?? 0) + 1;
          if (consecutiveIdleByPlayer[active.id] > maxConsecutiveNoCardTurns) {
            maxConsecutiveNoCardTurns = consecutiveIdleByPlayer[active.id];
          }
        } else {
          consecutiveIdleByPlayer[active.id] = 0;
        }
        turnMoved.delete(active.id);
        turnPlayed.delete(active.id);
        turnHadOption.delete(active.id);
      }
    } else {
      // Fallback to end_turn so bot never stalls on a rejected intent
      applyIntent(state, { type: 'end_turn', playerId: active.id }, content);
      actionsTaken += 1;
    }
  }

  const totalArcsEarned = Object.values(state.players).reduce((sum, p) => sum + p.stats.arcsEarned, 0);
  const roundsSafe = Math.max(1, state.round);

  return {
    seed,
    playerCount,
    outcome: state.outcome,
    rounds: state.round,
    actionsTaken,
    hadTraitor: state.traitorPresent,
    bossSpawned: state.boss.spawned,
    stalled: state.phase !== 'ended',
    avgArcsEarnedPerRound: Number((totalArcsEarned / roundsSafe).toFixed(2)),
    avgArcsSpentPerRound: Number((totalArcsSpent / roundsSafe).toFixed(2)),
    maxConsecutiveNoCardTurns,
    noActionTurnRatio: totalTurns > 0 ? Number((noActionTurns / totalTurns).toFixed(3)) : 0,
    firstExitsChosen: Array.from(firstExitByPlayer.values())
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
  let traitorExplorerWins = 0;
  let totalRounds = 0;
  let maxRounds = 0;
  let sumArcsEarned = 0;
  let sumArcsSpent = 0;
  let worstConsecutiveIdle = 0;
  let sumNoActionRatio = 0;
  let variedExitGames = 0;

  for (let i = 0; i < count; i++) {
    const rep = runBotGame(`${seedPrefix}-${i}`, playerCount, content);
    if (rep.error) crashes += 1;
    if (rep.stalled) stalls += 1;
    if (rep.hadTraitor) {
      traitorGames += 1;
      if (rep.outcome === 'explorers_win') traitorExplorerWins += 1;
    }
    outcomes[rep.outcome] += 1;
    totalRounds += rep.rounds;
    if (rep.rounds > maxRounds) maxRounds = rep.rounds;
    sumArcsEarned += rep.avgArcsEarnedPerRound;
    sumArcsSpent += rep.avgArcsSpentPerRound;
    if (rep.maxConsecutiveNoCardTurns > worstConsecutiveIdle) {
      worstConsecutiveIdle = rep.maxConsecutiveNoCardTurns;
    }
    sumNoActionRatio += rep.noActionTurnRatio;
    if (new Set(rep.firstExitsChosen).size >= 2) {
      variedExitGames += 1;
    }
  }

  return {
    totalGames: count,
    completedGames: count - crashes - stalls,
    crashes,
    stalls,
    outcomes,
    traitorGames,
    explorerWinRate: count > 0 ? Number(((outcomes.explorers_win / count) * 100).toFixed(1)) : 0,
    explorerWinRateWithTraitor:
      traitorGames > 0 ? Number(((traitorExplorerWins / traitorGames) * 100).toFixed(1)) : 0,
    avgRounds: count > 0 ? Number((totalRounds / count).toFixed(2)) : 0,
    maxRounds,
    avgArcsEarnedPerRound: count > 0 ? Number((sumArcsEarned / count).toFixed(2)) : 0,
    avgArcsSpentPerRound: count > 0 ? Number((sumArcsSpent / count).toFixed(2)) : 0,
    maxConsecutiveNoCardTurns: worstConsecutiveIdle,
    noActionTurnRatio: count > 0 ? Number((sumNoActionRatio / count).toFixed(3)) : 0,
    variedExitGameRate: count > 0 ? Number(((variedExitGames / count) * 100).toFixed(1)) : 0
  };
}
