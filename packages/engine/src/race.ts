// Pure Hollowhearth Race Mode Engine (Stage 3, separate from single-player rules).
// - Two players share the exact same seed and 12x12 map, starting simultaneously.
// - Monsters and the Beast are shared: killing a monster removes it for both players.
// - Fog of war is per-player: players see the rival explorer on the board, NOT their hidden tiles.
// - Goal: defeat every monster on the map and the Beast first. Score = round Beast falls (tiebreak: Health left).

import { loadContent } from './content.js';
import {
  activateWatchtower,
  adoptPetAtDen,
  basicStrike,
  buyMarketItem,
  chooseRelicCard,
  chooseStance,
  createGame,
  endTurn,
  equipEarnedCard,
  moveExplorerAlongPath,
  playCard,
  restExplorer,
  unequipGearSlot,
  upgradeCardAtMarket,
  useAltar,
  useHealingSpring,
  useShrine,
  useWell
} from './engine.js';
import type {
  ActionResult,
  ActionTarget,
  ContentBundle,
  Coord,
  GameEvent,
  GameState,
  GearSlot,
  RaceProgress,
  StanceId,
  TileState
} from './types.js';

export type RaceAction =
  | { kind: 'move'; coord: Coord; confirmGamble?: boolean }
  | { kind: 'choose_stance'; stanceId: StanceId }
  | { kind: 'play_card'; cardInstanceId: string; target?: ActionTarget }
  | { kind: 'basic_attack'; target: ActionTarget }
  | { kind: 'rest' }
  | { kind: 'buy_market'; itemId: string }
  | { kind: 'upgrade_card'; cardId: string; upgradeKind: 'power' | 'range' }
  | { kind: 'use_healing_spring' }
  | { kind: 'adopt_pet' }
  | { kind: 'activate_watchtower' }
  | { kind: 'use_altar' }
  | { kind: 'use_well' }
  | { kind: 'use_shrine'; choiceId: string }
  | { kind: 'choose_relic'; cardId: string }
  | { kind: 'equip_gear'; cardId: string; slot: GearSlot }
  | { kind: 'unequip_gear'; slot: GearSlot }
  | { kind: 'end_turn' };

function deepCloneRaceState(state: GameState): GameState {
  return JSON.parse(JSON.stringify(state)) as GameState;
}

function getAllRevealedKeys(state: GameState): string[] {
  return Object.values(state.tiles)
    .filter((t) => t.revealed)
    .map((t) => t.key);
}

/** Creates a 2-player Race Mode game on a shared seed and shared 12x12 map with per-player fog. */
export function createRaceGame(options: {
  seed: string;
  explorerIds: string[];
  unlockedIds?: string[];
  content?: ContentBundle;
}): GameState {
  const content = options.content ?? loadContent();
  if (options.explorerIds.length < 2) {
    throw new Error('Race mode requires at least 2 explorers.');
  }

  const base = createGame({
    seed: options.seed,
    explorerIds: options.explorerIds,
    singlePlayer: false,
    unlockedIds: options.unlockedIds,
    content
  });

  const initialRevealed = getAllRevealedKeys(base);
  const revealedByExplorer: Record<string, string[]> = {};
  const killsByExplorer: Record<string, number> = {};

  // Ensure every racer begins Round 1 simultaneously with identical turn readiness & Round 1 Arcs
  for (let i = 0; i < base.explorers.length; i++) {
    const exp = base.explorers[i];
    revealedByExplorer[exp.id] = initialRevealed.slice();
    killsByExplorer[exp.id] = 0;
    if (i > 0) {
      exp.arcs = Math.min(content.config.maxArcs, exp.arcs + content.config.arcsPerTurn);
    }
    exp.speedRemaining = exp.baseSpeed;
    exp.stance = 'standard';
    exp.movedThisTurn = false;
    exp.usedBasicStrikeThisTurn = false;
    exp.usedRestThisTurn = false;
    exp.usedMarketThisTurn = false;
    exp.usedSpringThisTurn = false;
  }

  base.race = {
    enabled: true,
    revealedByExplorer,
    endedTurnIds: [],
    killsByExplorer,
    beastKillerId: null,
    beastFallRound: null,
    winnerExplorerId: null,
    finishRound: null,
    winnerHealthLeft: null
  };

  return base;
}

/**
 * Projects a Race Mode state for a specific viewer explorer:
 * - Only tiles in that viewer's revealed set are shown as revealed (rival's hidden tiles stay hidden!).
 * - Rival explorer remains visible on the map.
 * - Shared monsters that are dead are gone for both; living monsters on unrevealed tiles stay hidden unless visible.
 * - Sets activeExplorerIndex to viewer so the viewer's HUD & controls always belong to their explorer.
 */
export function projectRaceStateForExplorer(state: GameState, viewerExplorerId: string): GameState {
  const projected = deepCloneRaceState(state);
  if (!projected.race) return projected;

  const viewerIdx = projected.explorers.findIndex((e) => e.id === viewerExplorerId);
  if (viewerIdx >= 0) {
    projected.activeExplorerIndex = viewerIdx;
  }

  const viewerSet = new Set(projected.race.revealedByExplorer[viewerExplorerId] ?? []);
  for (const key in projected.tiles) {
    const tile: TileState = projected.tiles[key];
    tile.revealed = viewerSet.has(key);
  }

  // Monsters on tiles the viewer has NOT revealed stay hidden unless they are already awakened/visible monsters
  for (const mon of projected.monsters) {
    const k = `${mon.position.x},${mon.position.y}`;
    if (!viewerSet.has(k) && mon.hidden) {
      mon.hidden = true;
    }
  }

  // Keep Beast lair visibility per-viewer unless Beast is awakened globally
  const lairKey = `${projected.beastLairPosition.x},${projected.beastLairPosition.y}`;
  if (!projected.beast.awakened && !viewerSet.has(lairKey)) {
    projected.tiles[lairKey].revealed = false;
  }

  return projected;
}

function evaluateRaceWinOrLoss(
  state: GameState,
  actingExplorerId: string,
  events: GameEvent[]
): void {
  const race = state.race;
  if (!race) return;

  // Track Beast fall round & killer
  if (state.beast.health <= 0 && race.beastFallRound === null) {
    race.beastFallRound = state.round;
    race.beastKillerId = actingExplorerId;
  }

  const remainingMonsters = state.monsters.length;
  const beastDead = state.beast.health <= 0;

  // In Race Mode, BOTH the Beast AND every monster on the map must be defeated to win!
  if (beastDead && remainingMonsters > 0) {
    if (state.status === 'won') {
      state.status = 'active';
      events.push({
        round: state.round,
        type: 'beast_defeated',
        actorId: actingExplorerId,
        message: `${state.beast.name} fell! Defeat the remaining ${remainingMonsters} monster(s) to win the race!`
      });
    }
    return;
  }

  if (beastDead && remainingMonsters === 0) {
    // Winner is the explorer who completed the final requirement (tiebreak by Health left if ever contested)
    const actingExp = state.explorers.find((e) => e.id === actingExplorerId);
    const living = state.explorers.filter((e) => !e.knockedOut);
    let winner = actingExp && !actingExp.knockedOut ? actingExp : living[0] ?? state.explorers[0];

    // If acting explorer was not the Beast killer and somehow both cleared simultaneously, tiebreak by HP left
    if (!winner && living.length > 0) {
      winner = living.slice().sort((a, b) => b.health - a.health)[0];
    }

    state.status = 'won';
    race.winnerExplorerId = winner.id;
    race.finishRound = race.beastFallRound ?? state.round;
    race.winnerHealthLeft = winner.health;
    events.push({
      round: state.round,
      type: 'game_over',
      actorId: winner.id,
      message: `${winner.name} wins the Race in Round ${race.finishRound} with ${winner.health} HP left!`,
      data: {
        status: 'won',
        winnerExplorerId: winner.id,
        finishRound: race.finishRound,
        winnerHealthLeft: winner.health
      }
    });
    return;
  }

  // If one racer is knocked out while another racer is still alive, surviving racer wins the Race!
  const living = state.explorers.filter((e) => !e.knockedOut);
  if (living.length === 1 && state.explorers.length >= 2) {
    const survivor = living[0];
    state.status = 'won';
    race.winnerExplorerId = survivor.id;
    race.finishRound = state.round;
    race.winnerHealthLeft = survivor.health;
    events.push({
      round: state.round,
      type: 'game_over',
      actorId: survivor.id,
      message: `${survivor.name} wins the Race by survival in Round ${state.round}!`,
      data: {
        status: 'won',
        winnerExplorerId: survivor.id,
        finishRound: state.round,
        winnerHealthLeft: survivor.health
      }
    });
  } else if (living.length === 0) {
    state.status = 'lost';
    race.winnerExplorerId = null;
    race.finishRound = state.round;
    race.winnerHealthLeft = 0;
  }
}

/**
 * Resolves two racers' scores when comparing tie-breakers:
 * Lower round wins; ties broken by higher Health left.
 */
export function compareRaceFinishes(
  a: { explorerId: string; finishRound: number; healthLeft: number },
  b: { explorerId: string; finishRound: number; healthLeft: number }
): number {
  if (a.finishRound !== b.finishRound) {
    return a.finishRound - b.finishRound;
  }
  return b.healthLeft - a.healthLeft;
}

/** Authoritative Race Mode action dispatcher (simultaneous turns, shared monsters, per-player fog). */
export function performRaceAction(
  state: GameState,
  explorerId: string,
  action: RaceAction,
  content: ContentBundle = loadContent()
): ActionResult {
  if (!state.race?.enabled) {
    return { ok: false, state, events: [], error: 'Not a Race Mode game.' };
  }
  if (state.status !== 'active') {
    return { ok: false, state, events: [], error: 'Race has already ended.' };
  }

  const expIdx = state.explorers.findIndex((e) => e.id === explorerId);
  if (expIdx < 0) {
    return { ok: false, state, events: [], error: 'Explorer not found in race.' };
  }
  const exp = state.explorers[expIdx];
  if (exp.knockedOut) {
    return { ok: false, state, events: [], error: 'Your explorer is knocked out.' };
  }
  if (state.race.endedTurnIds.includes(explorerId)) {
    return { ok: false, state, events: [], error: 'Waiting for your rival to end their turn.' };
  }

  // Work on a cloned state with this explorer's fog applied as the active tile reveal state
  const working = deepCloneRaceState(state);
  const race = working.race!;
  const myRevealed = new Set(race.revealedByExplorer[explorerId] ?? []);

  // Preserve union of revealed tiles so we don't accidentally lose track of anything
  for (const key in working.tiles) {
    working.tiles[key].revealed = myRevealed.has(key);
  }
  working.activeExplorerIndex = expIdx;

  // Disable co-op Formation between rivals in Race Mode
  for (const m of working.monsters) m.attackedByThisRound = [];
  working.beast.attackedByThisRound = [];

  if (action.kind === 'end_turn') {
    const events: GameEvent[] = [];

    // Apply Camp heal for this racer if standing on Camp
    const myExp = working.explorers[expIdx];
    const myTile = working.tiles[`${myExp.position.x},${myExp.position.y}`];
    if (myTile?.isCamp && !myExp.knockedOut && myExp.health < myExp.maxHealth) {
      const before = myExp.health;
      myExp.health = Math.min(myExp.maxHealth, myExp.health + content.config.campHealAmount);
      const healed = myExp.health - before;
      if (healed > 0) {
        events.push({
          round: working.round,
          type: 'camp_heal',
          actorId: myExp.id,
          message: `${myExp.name} healed ${healed} Health at Camp.`,
          data: { healed }
        });
      }
    }

    if (!race.endedTurnIds.includes(explorerId)) {
      race.endedTurnIds.push(explorerId);
    }

    const livingIds = working.explorers.filter((e) => !e.knockedOut).map((e) => e.id);
    const allEnded = livingIds.every((id) => race.endedTurnIds.includes(id));

    if (!allEnded) {
      return { ok: true, state: working, events };
    }

    // All racers finished this round! Advance the shared round (monsters + Beast act once per round)
    working.activeExplorerIndex = working.explorers.length - 1;
    // Restore global union of revealed tiles during enemy resolution
    const unionRevealed = new Set<string>();
    for (const list of Object.values(race.revealedByExplorer)) {
      for (const k of list) unionRevealed.add(k);
    }
    for (const key in working.tiles) {
      working.tiles[key].revealed = unionRevealed.has(key);
    }

    // Prevent double camp heal on the last explorer during endTurn
    const prevHealths = new Map(working.explorers.map((e) => [e.id, e.health]));
    const endRes = endTurn(working, content);
    if (!endRes.ok) {
      return endRes;
    }

    const next = endRes.state;
    // Restore any duplicate camp heal on last explorer if already applied above
    const lastExp = next.explorers[next.explorers.length - 1];
    if (lastExp && myExp.id === lastExp.id) {
      const dupCampEv = endRes.events.find((e) => e.type === 'camp_heal' && e.actorId === lastExp.id);
      if (dupCampEv && typeof dupCampEv.data?.healed === 'number' && prevHealths.has(lastExp.id)) {
        lastExp.health = Math.max(1, lastExp.health - dupCampEv.data.healed);
      }
    }

    // Reset simultaneous turn flags and grant turn-start refresh to ALL living racers (explorer 0 already got startTurnInternal)
    const nextRace = next.race!;
    nextRace.endedTurnIds = [];
    for (let i = 1; i < next.explorers.length; i++) {
      const e = next.explorers[i];
      if (e.knockedOut) continue;
      e.shield = 0;
      e.pushImmuneThisTurn = false;
      e.nextBowShotBonusDamage = 0;
      e.tempSpeedBonusThisTurn = 0;
      e.usedBasicStrikeThisTurn = false;
      e.usedRestThisTurn = false;
      e.usedMarketThisTurn = false;
      e.usedSpringThisTurn = false;
      const effectiveSpeed = Math.max(content.config.minSpeed, e.baseSpeed - e.speedPenaltyNextTurn);
      e.speedPenaltyNextTurn = 0;
      e.speedRemaining = effectiveSpeed;
      if (e.arcs < content.config.maxArcs) {
        e.arcs = Math.min(content.config.maxArcs, e.arcs + content.config.arcsPerTurn);
      }
      // Draw up to drawPerTurn from earned deck if any
      for (let d = 0; d < content.config.drawPerTurn; d++) {
        if (e.deck.length === 0 && e.discard.length > 0) {
          e.deck = e.discard.splice(0);
        }
        if (e.deck.length > 0 && e.hand.length < content.config.handLimit) {
          const card = e.deck.shift()!;
          e.hand.push(card);
        }
      }
    }

    evaluateRaceWinOrLoss(next, explorerId, endRes.events);
    return { ok: true, state: next, events: [...events, ...endRes.events] };
  }

  const beforeMonsterIds = new Set(working.monsters.map((m) => m.id));
  const beforeMonsterCount = working.monsters.length;

  let res: ActionResult;
  switch (action.kind) {
    case 'move':
      res = moveExplorerAlongPath(working, explorerId, action.coord, content, { confirmGamble: action.confirmGamble });
      break;
    case 'choose_stance':
      res = chooseStance(working, explorerId, action.stanceId, content);
      break;
    case 'play_card':
      res = playCard(working, explorerId, action.cardInstanceId, action.target, content);
      break;
    case 'basic_attack':
      res = basicStrike(working, explorerId, action.target, content);
      break;
    case 'rest':
      res = restExplorer(working, explorerId, content);
      break;
    case 'buy_market':
      res = buyMarketItem(working, explorerId, action.itemId, content);
      break;
    case 'upgrade_card':
      res = upgradeCardAtMarket(working, explorerId, action.cardId, action.upgradeKind, content);
      break;
    case 'use_healing_spring':
      res = useHealingSpring(working, explorerId, content);
      break;
    case 'adopt_pet':
      res = adoptPetAtDen(working, explorerId, content);
      break;
    case 'activate_watchtower':
      res = activateWatchtower(working, explorerId, content);
      break;
    case 'use_altar':
      res = useAltar(working, explorerId, content);
      break;
    case 'use_well':
      res = useWell(working, explorerId, content);
      break;
    case 'use_shrine':
      res = useShrine(working, explorerId, action.choiceId, content);
      break;
    case 'choose_relic':
      res = chooseRelicCard(working, explorerId, action.cardId, content);
      break;
    case 'equip_gear':
      res = equipEarnedCard(working, explorerId, action.cardId, action.slot, content);
      break;
    case 'unequip_gear':
      res = unequipGearSlot(working, explorerId, action.slot, content);
      break;
  }

  if (!res.ok) return res;

  const next = res.state;
  const nextRace = next.race!;

  // In Race Mode, killing a monster does NOT respawn a replacement monster (so players can clear every monster on the map!)
  const hadKill = res.events.some((ev) => ev.type === 'monster_defeated');
  if (hadKill && action.kind !== 'move') {
    next.monsters = next.monsters.filter((m) => beforeMonsterIds.has(m.id));
  }
  void beforeMonsterCount;

  // Record ONLY this explorer's newly revealed tiles into their private fog set!
  const updatedViewerSet = new Set(nextRace.revealedByExplorer[explorerId] ?? []);
  for (const key in next.tiles) {
    if (next.tiles[key].revealed) {
      updatedViewerSet.add(key);
    }
  }
  nextRace.revealedByExplorer[explorerId] = Array.from(updatedViewerSet);

  // If the Beast awakened globally, reveal the Beast's tile to both racers
  if (next.beast.awakened) {
    const bk = `${next.beast.position.x},${next.beast.position.y}`;
    for (const e of next.explorers) {
      const s = new Set(nextRace.revealedByExplorer[e.id] ?? []);
      s.add(bk);
      nextRace.revealedByExplorer[e.id] = Array.from(s);
    }
  }

  // Count monster kills per explorer
  for (const ev of res.events) {
    if (ev.type === 'monster_defeated') {
      nextRace.killsByExplorer[explorerId] = (nextRace.killsByExplorer[explorerId] ?? 0) + 1;
    }
  }

  evaluateRaceWinOrLoss(next, explorerId, res.events);
  return { ok: true, state: next, events: res.events };
}
