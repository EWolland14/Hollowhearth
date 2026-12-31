// Pure Hollowhearth Rules Engine (zero Phaser imports, zero hardcoded stats).

import { loadContent } from './content.js';
import {
  canStepBetweenTiles,
  coordKey,
  generateChapterMap,
  generateMap,
  getCardinalNeighbors,
  getReachableTiles,
  hasBowLineOfSight,
  hasDoorBetweenTiles,
  hasWallBetweenTiles,
  inspectEnemyAttackLine,
  inspectLineOfSight,
  isInStraightLine,
  isObstacleBlockingMovement,
  isStructureTile,
  isTileOccupiedByEnemy,
  isTileOccupiedByExplorer,
  manhattanDistance,
  sameCoord,
  traceStraightRangedLine
} from './map.js';
import { SeededRng } from './rng.js';
import type {
  ActionResult,
  ActionTarget,
  BiomeId,
  CardDef,
  CardInstance,
  ContentBundle,
  Coord,
  DiscoveryDef,
  ExplorerState,
  GameEvent,
  GameState,
  GearSlot,
  MarketStockItem,
  MonsterIntent,
  MonsterState,
  MonumentState,
  ObjectiveId,
  RunModifierId,
  RunScoreSummary,
  StanceId,
  TileState,
  UnlockDef
} from './types.js';

function cloneState(state: GameState): GameState {
  const tiles: Record<string, TileState> = {};
  for (const k in state.tiles) {
    const t = state.tiles[k];
    tiles[k] = {
      ...t,
      walls: t.walls ? t.walls.slice() : undefined,
      doors: t.doors ? t.doors.slice() : undefined,
      cliffSides: (t.cliffSides ?? []).slice(),
      monument: t.monument ? { ...t.monument, position: { ...t.monument.position } } : null
    };
  }
  return {
    ...state,
    campPosition: { ...state.campPosition },
    validStartTiles: state.validStartTiles ? state.validStartTiles.map((c) => ({ ...c })) : undefined,
    selectedStartTile: state.selectedStartTile ? { ...state.selectedStartTile } : null,
    scoutTargetCoord: state.scoutTargetCoord ? { ...state.scoutTargetCoord } : null,
    doorGuardTiles: state.doorGuardTiles ? state.doorGuardTiles.map((c) => ({ ...c })) : undefined,
    marketPosition: { ...state.marketPosition },
    healingSpringPosition: { ...state.healingSpringPosition },
    petDenPosition: { ...state.petDenPosition },
    watchtowerPosition: { ...state.watchtowerPosition },
    beastLairPosition: { ...state.beastLairPosition },
    tiles,
    explorers: state.explorers.map((e) => ({
      ...e,
      position: { ...e.position },
      cardUpgrades: Object.fromEntries(
        Object.entries(e.cardUpgrades ?? {}).map(([k, v]) => [k, { ...v }])
      ),
      earnedCardIds: e.earnedCardIds.slice(),
      relics: e.relics.slice(),
      deck: e.deck.slice(),
      hand: e.hand.slice(),
      discard: e.discard.slice()
    })),
    monsters: state.monsters.map((m) => ({
      ...m,
      position: { ...m.position },
      noiseTarget: m.noiseTarget ? { ...m.noiseTarget } : null,
      telegraphedTarget: m.telegraphedTarget ? { ...m.telegraphedTarget } : null,
      telegraphedLine: m.telegraphedLine ? m.telegraphedLine.map((c) => ({ ...c })) : undefined,
      lastMovePath: m.lastMovePath ? m.lastMovePath.map((c) => ({ ...c })) : undefined,
      attackedByThisRound: (m.attackedByThisRound ?? []).slice()
    })),
    beast: {
      ...state.beast,
      position: { ...state.beast.position },
      lastMovePath: state.beast.lastMovePath ? state.beast.lastMovePath.map((c) => ({ ...c })) : [],
      lastKnownPosition: state.beast.lastKnownPosition ? { ...state.beast.lastKnownPosition } : null,
      defeatedAtPosition: state.beast.defeatedAtPosition ? { ...state.beast.defeatedAtPosition } : null,
      telegraphedTarget: state.beast.telegraphedTarget ? { ...state.beast.telegraphedTarget } : null,
      telegraphedLine: state.beast.telegraphedLine ? state.beast.telegraphedLine.map((c) => ({ ...c })) : [],
      telegraphedZone: state.beast.telegraphedZone ? state.beast.telegraphedZone.map((c) => ({ ...c })) : [],
      telegraphedPhaseCoords: (state.beast.telegraphedPhaseCoords ?? []).map((c) => ({ ...c })),
      attackedByThisRound: (state.beast.attackedByThisRound ?? []).slice()
    },
    monsterNest: state.monsterNest
      ? { ...state.monsterNest, position: { ...state.monsterNest.position } }
      : null,
    pet: state.pet ? { ...state.pet, position: { ...state.pet.position } } : null,
    marketStock: (state.marketStock ?? []).map((s) => ({ ...s })),
    pendingRelicChoice: state.pendingRelicChoice
      ? { explorerId: state.pendingRelicChoice.explorerId, cardIds: state.pendingRelicChoice.cardIds.slice() }
      : null,
    emberTideWarningCoord: state.emberTideWarningCoord ? { ...state.emberTideWarningCoord } : null,
    clueRegionCenter: state.clueRegionCenter ? { ...state.clueRegionCenter } : null,
    currentObjective: state.currentObjective ? { ...state.currentObjective } : null,
    unlockedIds: state.unlockedIds.slice(),
    events: state.events.slice(-180),
    stats: {
      ...state.stats,
      biomesEntered: { ...state.stats.biomesEntered },
      stanceUses: { ...(state.stats.stanceUses ?? { standard: 0, brace: 0, sprint: 0 }) }
    }
  };
}

function withRng<T>(state: GameState, fn: (rng: SeededRng) => T): T {
  const rng = new SeededRng(state.rngState);
  const result = fn(rng);
  state.rngState = rng.state;
  return result;
}

function allocId(state: GameState, prefix: string): string {
  state.nextEntityId += 1;
  return `${prefix}_${state.nextEntityId}`;
}

function emitEvent(
  state: GameState,
  turnEvents: GameEvent[],
  type: GameEvent['type'],
  message: string,
  extra?: { actorId?: string; data?: Record<string, unknown> }
): void {
  const ev: GameEvent = {
    round: state.round,
    type,
    message,
    actorId: extra?.actorId,
    data: extra?.data
  };
  state.events.push(ev);
  turnEvents.push(ev);
}

export function getActiveExplorer(state: GameState): ExplorerState {
  return state.explorers[state.activeExplorerIndex];
}

export function getLivingExplorers(state: GameState): ExplorerState[] {
  return state.explorers.filter((e) => !e.knockedOut);
}

/** Computes the Run End Score summary and formula string. */
export function computeRunScore(state: GameState): RunScoreSummary {
  const roundsSurvived = state.round;
  const monstersDefeated = state.stats.monstersDefeated;
  const relicsFound = state.stats.relicsFound;
  const objectivesCompleted = state.stats.objectivesCompleted;
  const score = roundsSurvived + monstersDefeated + relicsFound + objectivesCompleted;
  return {
    roundsSurvived,
    monstersDefeated,
    relicsFound,
    objectivesCompleted,
    score,
    formula: 'Score = rounds survived + monsters defeated + relics found + objectives completed'
  };
}

/** Stage 4 (Section 10): Selects a single matching retry hint line from /content/hints.json after a loss. */
export function selectRetryHint(
  state: GameState,
  content: ContentBundle = loadContent()
): string | null {
  if (state.status !== 'lost') return null;
  const anyKnockedOut = state.explorers.some((e) => e.knockedOut);
  const usedAnyHealing =
    state.stats.restCount > 0 ||
    state.stats.healingSpringUses > 0 ||
    state.stats.healTurns > 0 ||
    state.stats.wellUses > 0;
  if (anyKnockedOut && !usedAnyHealing) {
    return content.hints.noHealingKo;
  }
  if (state.round >= content.config.maxRounds && state.beast.health > 0) {
    return content.hints.beastAliveAtLimit;
  }
  if (state.stats.marketUpgrades === 0) {
    return content.hints.noMarketUpgrade;
  }
  return content.hints.noHealingKo;
}

/** Returns the single item unlocked on a Win (or null on Loss or if all unlocks are already owned). */
export function computeWinUnlock(
  state: GameState,
  existingUnlockedIds: readonly string[],
  content: ContentBundle = loadContent()
): UnlockDef | null {
  if (state.status !== 'won') return null;
  const owned = new Set(existingUnlockedIds);
  for (const unlock of content.lists.unlocks) {
    if (!owned.has(unlock.id)) {
      return unlock;
    }
  }
  return null;
}

/** Counts how many copies of a given passive relic effect an explorer owns. */
export function getRelicPassiveBonus(
  explorer: ExplorerState,
  passive: NonNullable<CardDef['effect']['passive']>,
  content: ContentBundle
): number {
  let total = 0;
  for (const relicId of explorer.relics) {
    const def = content.cards.get(relicId);
    if (def?.effect.passive === passive) {
      total += def.effect.amount ?? 1;
    }
  }
  return total;
}

/** True if explorer is Emmett (passiveId === 'rangers_trail') and stands on a tile adjacent to Overgrown Terraces. */
export function isRangersTrailActive(state: GameState, explorer: ExplorerState): boolean {
  if (explorer.passiveId !== 'rangers_trail') return false;
  return getCardinalNeighbors(explorer.position, state.width, state.height).some((n) => {
    const t = state.tiles[coordKey(n)];
    return t?.biome === 'overgrown_terraces';
  });
}

/** Computes an explorer's current effective max Speed (base + Swift Boots + Ranger's Trail + temp card bonus - penalties, min 1). */
export function getExplorerEffectiveSpeed(
  state: GameState,
  explorer: ExplorerState,
  content: ContentBundle = loadContent(),
  includeNextTurnPenalty = false
): number {
  const permanentBonus = getRelicPassiveBonus(explorer, 'permanent_speed', content);
  const trailBonus = isRangersTrailActive(state, explorer) ? 1 : 0;
  const penalty = includeNextTurnPenalty ? explorer.speedPenaltyNextTurn : 0;
  return Math.max(
    content.config.minSpeed,
    explorer.baseSpeed + permanentBonus + trailBonus + explorer.tempSpeedBonusThisTurn - penalty
  );
}

/** Counts how many Monuments an explorer currently owns on the board. */
export function countOwnedMonuments(state: GameState, explorerId: string): number {
  let count = 0;
  for (const tile of Object.values(state.tiles)) {
    if (tile.monument?.ownerId === explorerId) count += 1;
  }
  return count;
}

/** Computes the effective normalized discovery table for a biome (applying biome multipliers and re-normalizing to 100%). */
export function getEffectiveDiscoveryTable(biomeId: BiomeId, content: ContentBundle): DiscoveryDef[] {
  const base = content.discoveryTable;
  const biomeDef = content.biomes.get(biomeId);
  const mods = biomeDef?.discoveryModifiers;
  if (!mods) {
    return base.map((d) => ({ ...d }));
  }

  const weighted = base.map((entry) => {
    let mult = 1;
    if (entry.id === 'relic' && mods.relicMultiplier) mult = mods.relicMultiplier;
    else if (entry.id === 'trap' && mods.trapMultiplier) mult = mods.trapMultiplier;
    else if (entry.id === 'healing_herb' && mods.healingHerbMultiplier) mult = mods.healingHerbMultiplier;
    return { ...entry, weight: entry.weight * mult };
  });

  const sum = weighted.reduce((acc, e) => acc + e.weight, 0);
  if (sum <= 0) return base.map((d) => ({ ...d }));
  return weighted.map((entry) => ({
    ...entry,
    weight: (entry.weight / sum) * 100
  }));
}

/** Quantized 8-way general compass direction from active explorer toward the Beast's lair (never exposes exact tile). */
export function getLairCompassDirection(state: GameState): { sectorIndex: number; label: string; dx: number; dy: number } {
  const origin = getActiveExplorer(state)?.position ?? state.campPosition;
  const dx = state.beastLairPosition.x - origin.x;
  const dy = state.beastLairPosition.y - origin.y;
  if (dx === 0 && dy === 0) {
    return { sectorIndex: 0, label: 'HERE', dx: 0, dy: 0 };
  }
  // Map grid vector to 8 sectors (0 = N (0,-1), clockwise: NE, E, SE, S, SW, W, NW)
  const angle = Math.atan2(dx, -dy); // 0 = N, PI/2 = E, PI = S, -PI/2 = W
  const norm = ((angle % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
  const sector = Math.round(norm / (Math.PI / 4)) % 8;
  const labels = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  return { sectorIndex: sector, label: labels[sector], dx: Math.sign(dx), dy: Math.sign(dy) };
}

function addArcs(state: GameState, explorer: ExplorerState, amount: number, content: ContentBundle, fromMonument = false): number {
  if (amount <= 0) return 0;
  const before = explorer.arcs;
  explorer.arcs = Math.min(content.config.maxArcs, explorer.arcs + amount);
  const gained = explorer.arcs - before;
  state.stats.arcsEarnedTotal += gained;
  if (fromMonument) state.stats.arcsEarnedFromMonuments += gained;
  return gained;
}

function healExplorerHealth(explorer: ExplorerState, amount: number): number {
  if (explorer.knockedOut || amount <= 0) return 0;
  const before = explorer.health;
  explorer.health = Math.min(explorer.maxHealth, explorer.health + amount);
  return explorer.health - before;
}

/** Reveals terrain (NOT discovery) around `origin`. Standing on high ground reveals 2 tiles farther out. */
function revealTerrainAround(
  state: GameState,
  origin: Coord,
  actorId: string | undefined,
  content: ContentBundle,
  events: GameEvent[],
  overrideRadius?: number
): void {
  const originTile = state.tiles[coordKey(origin)];
  const baseRadius = 1;
  const thickFogActive = state.activeModifierId === 'thick_fog';
  const highBonus =
    !thickFogActive && originTile && originTile.height >= content.config.highGroundLevel
      ? content.config.highGroundRevealBonus
      : 0;
  const radius = thickFogActive ? 1 : (overrideRadius ?? baseRadius + highBonus);

  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      const dist = Math.abs(dx) + Math.abs(dy);
      if (dist === 0 || dist > radius) continue;
      const nx = origin.x + dx;
      const ny = origin.y + dy;
      if (nx < 0 || nx >= state.width || ny < 0 || ny >= state.height) continue;
      const nt = state.tiles[coordKey({ x: nx, y: ny })];
      if (!nt || nt.revealed) continue;
      nt.revealed = true;
      state.stats.tilesRevealed += 1;
      emitEvent(state, events, 'tile_revealed', `Terrain revealed (${nt.biome.replace(/_/g, ' ')}).`, {
        actorId,
        data: { coord: { x: nx, y: ny }, biome: nt.biome, scoutedFromHighGround: highBonus > 0 }
      });
    }
  }
}

function isObjectiveOpen(state: GameState, id: ObjectiveId): boolean {
  switch (id) {
    case 'defeat_small_monster':
      return true;
    case 'revive_explorer':
      return !state.isSinglePlayer && state.explorers.some((e) => e.knockedOut);
    case 'reach_relic_site': {
      const relicTiles = Object.values(state.tiles).filter((t) => t.feature === 'relic_site');
      return relicTiles.length > 0;
    }
    case 'reach_beast_lair':
      return !state.beast.awakened;
    case 'survive_round':
      return true;
  }
}

/** Assigns one open round objective with seeded RNG, never repeating two rounds in a row. */
function assignRoundObjective(state: GameState, content: ContentBundle, events: GameEvent[]): void {
  // Exclude multiplayer-only objectives (e.g. revive_explorer) permanently in single player.
  // In Chapter Mode, also exclude passive "survive_round" freebie so players earn bonus Arcs through active combat.
  const modeAllowed = content.lists.objectives.filter(
    (o) => !(state.isSinglePlayer && o.multiplayerOnly) && !(state.chapterMode && o.id === 'survive_round')
  );
  if (modeAllowed.length === 0) return;

  let candidates = modeAllowed.filter((o) => o.id !== state.lastObjectiveId && isObjectiveOpen(state, o.id));
  if (candidates.length === 0) {
    candidates = modeAllowed.filter((o) => o.id !== state.lastObjectiveId);
  }
  if (candidates.length === 0) {
    candidates = [...modeAllowed];
  }

  const chosen = withRng(state, (r) => r.pick(candidates));
  state.currentObjective = {
    id: chosen.id,
    name: chosen.name,
    description: chosen.description,
    rewardArcs: chosen.rewardArcs,
    completed: false,
    completedByExplorerId: null
  };
  state.lastObjectiveId = chosen.id;

  emitEvent(state, events, 'objective_assigned', `Round ${state.round} Objective: ${chosen.description}`, {
    data: { objectiveId: chosen.id, name: chosen.name, description: chosen.description }
  });
}

function tryCompleteObjective(
  state: GameState,
  objectiveId: ObjectiveId,
  explorer: ExplorerState,
  content: ContentBundle,
  events: GameEvent[]
): void {
  const cur = state.currentObjective;
  if (!cur || cur.completed || cur.id !== objectiveId) return;

  cur.completed = true;
  cur.completedByExplorerId = explorer.id;
  state.stats.objectivesCompleted += 1;
  const gained = addArcs(state, explorer, cur.rewardArcs, content, false);
  emitEvent(
    state,
    events,
    'objective_completed',
    `Objective complete! ${explorer.name} earned +${gained} Arc.`,
    {
      actorId: explorer.id,
      data: { objectiveId: cur.id, rewardArcs: gained }
    }
  );

  // Phase 4.1: Companion pet gains its second ability after completing 3 objectives while on the map
  if (state.pet && !state.pet.knockedOut && state.pet.ownerId === explorer.id) {
    state.pet.objectivesCompletedWithPet += 1;
    if (
      !state.pet.secondAbilityUnlocked &&
      state.pet.objectivesCompletedWithPet >= content.pet.secondAbilityObjectivesRequired
    ) {
      state.pet.secondAbilityUnlocked = true;
      emitEvent(
        state,
        events,
        'pet_ability_unlocked',
        `${state.pet.name} awakened ${content.pet.secondAbility.name}! (${content.pet.secondAbility.description})`,
        { actorId: explorer.id, data: { abilityId: content.pet.secondAbility.id } }
      );
    }
  }
}

/** Pure win/loss check: Win when Beast HP <= 0; Lose when all explorers are knocked out. No draw state. */
export function checkWinOrLoss(state: GameState, events: GameEvent[]): GameState['status'] {
  if (state.status !== 'active') return state.status;
  if (state.beast.health <= 0) {
    state.status = 'won';
    emitEvent(state, events, 'game_over', `${state.beast.name} has been defeated! Victory!`, {
      data: { status: 'won' }
    });
    return 'won';
  }
  if (getLivingExplorers(state).length === 0) {
    state.status = 'lost';
    emitEvent(state, events, 'game_over', 'Every explorer has been knocked out. Defeat.', {
      data: { status: 'lost' }
    });
    return 'lost';
  }
  return 'active';
}

function applyDamageToExplorer(
  state: GameState,
  explorer: ExplorerState,
  rawDamage: number,
  options: { ignoresShield: boolean; source: string },
  events: GameEvent[]
): number {
  if (explorer.knockedOut || rawDamage <= 0) return 0;
  let dmg = rawDamage;
  if (!options.ignoresShield && explorer.shield > 0) {
    const blocked = Math.min(explorer.shield, dmg);
    explorer.shield -= blocked;
    dmg -= blocked;
  }
  if (dmg > 0) {
    explorer.health = Math.max(0, explorer.health - dmg);
  }
  if (explorer.health === 0 && !explorer.knockedOut) {
    explorer.knockedOut = true;
    explorer.shield = 0;
    explorer.speedRemaining = 0;
    explorer.tempSpeedBonusThisTurn = 0;
    explorer.poisonRounds = 0;
    explorer.speedPenaltyNextTurn = 0;
    state.stats.knockouts += 1;
    emitEvent(state, events, 'explorer_knocked_out', `${explorer.name} was knocked out by ${options.source}!`, {
      actorId: explorer.id,
      data: { source: options.source }
    });
  }
  checkWinOrLoss(state, events);
  return dmg;
}

function drawCardsInternal(
  state: GameState,
  explorer: ExplorerState,
  count: number,
  content: ContentBundle,
  events: GameEvent[]
): CardInstance[] {
  const drawn: CardInstance[] = [];
  for (let i = 0; i < count; i++) {
    if (explorer.deck.length === 0 && explorer.discard.length > 0) {
      explorer.deck = withRng(state, (r) => r.shuffle(explorer.discard));
      explorer.discard = [];
    }
    const card = explorer.deck.shift();
    if (!card) break;
    if (explorer.hand.length >= content.config.handLimit) {
      explorer.discard.push(card);
      emitEvent(
        state,
        events,
        'card_discarded_overflow',
        `${explorer.name}'s hand is full (${content.config.handLimit}); discarded drawn card.`,
        { actorId: explorer.id, data: { cardId: card.cardId } }
      );
    } else {
      explorer.hand.push(card);
      drawn.push(card);
    }
  }
  if (drawn.length > 0) {
    emitEvent(state, events, 'cards_drawn', `${explorer.name} drew ${drawn.length} card(s).`, {
      actorId: explorer.id,
      data: { count: drawn.length, cardIds: drawn.map((c) => c.cardId) }
    });
  }
  return drawn;
}

function startTurnInternal(state: GameState, content: ContentBundle, events: GameEvent[]): void {
  if (state.status !== 'active') return;
  const explorer = getActiveExplorer(state);
  if (!explorer || explorer.knockedOut) return;

  // 1. Start-of-turn Arcs
  // In Chapter Mode: tight per-turn energy budget! Refresh to 3 Arcs (+1 max carry-over if you saved Arcs, capped at 4 at turn start).
  // In Legacy Mode: +1 Arc per turn up to maxArcs (10).
  const currentTile = state.tiles[coordKey(explorer.position)];
  const featureDef = currentTile?.feature ? content.features.get(currentTile.feature) : undefined;
  let gainedBaseArcs = 0;
  let turnArcs = 0;

  if (state.chapterMode) {
    const isInitialRound1Start = state.round === 1 && state.events.length <= 3;
    if (isInitialRound1Start) {
      // Keep starting/carried Arcs available for Room View Prep & Scouting; combat cap enforced on Turn 2+
      gainedBaseArcs = 0;
    } else {
      const carry = Math.min(1, Math.max(0, explorer.arcs));
      let budget = 3 + carry + getRelicPassiveBonus(explorer, 'turn_start_arcs', content);
      if (featureDef?.startOfTurnArcs) {
        budget += featureDef.startOfTurnArcs;
        emitEvent(state, events, 'terrain_effect', `${explorer.name} gathered +${featureDef.startOfTurnArcs} Arc from ${featureDef.name}.`, {
          actorId: explorer.id,
          data: { feature: featureDef.id, arcs: featureDef.startOfTurnArcs }
        });
      }
      const nextArcs = Math.min(4, budget);
      gainedBaseArcs = Math.max(0, nextArcs - explorer.arcs);
      explorer.arcs = nextArcs;
      state.stats.arcsEarnedTotal += gainedBaseArcs;
    }
  } else {
    turnArcs = content.config.arcsPerTurn + getRelicPassiveBonus(explorer, 'turn_start_arcs', content);
    if (featureDef?.startOfTurnArcs) {
      turnArcs += featureDef.startOfTurnArcs;
      emitEvent(state, events, 'terrain_effect', `${explorer.name} gathered +${featureDef.startOfTurnArcs} Arc from ${featureDef.name}.`, {
        actorId: explorer.id,
        data: { feature: featureDef.id, arcs: featureDef.startOfTurnArcs }
      });
    }

    gainedBaseArcs = addArcs(state, explorer, turnArcs, content, false);
    if (turnArcs > 0 && gainedBaseArcs < turnArcs) {
      emitEvent(state, events, 'arcs_full', 'Arcs full', {
        actorId: explorer.id,
        data: { cap: content.config.maxArcs }
      });
    }
  }

  // Adjacent owned Monuments grant +1 Arc each (never to another explorer)
  let adjacentOwnedMonuments = 0;
  for (const n of getCardinalNeighbors(explorer.position, state.width, state.height)) {
    const nt = state.tiles[coordKey(n)];
    if (nt?.monument && nt.monument.ownerId === explorer.id) {
      adjacentOwnedMonuments += 1;
    }
  }
  if (adjacentOwnedMonuments > 0) {
    const monGain = addArcs(state, explorer, adjacentOwnedMonuments * content.config.monumentArcPerTurn, content, true);
    if (monGain > 0) {
      emitEvent(state, events, 'monument_income', `${explorer.name} gained +${monGain} Arc from adjacent Monument.`, {
        actorId: explorer.id,
        data: { arcs: monGain, monuments: adjacentOwnedMonuments }
      });
    } else if (gainedBaseArcs >= turnArcs) {
      emitEvent(state, events, 'arcs_full', 'Arcs full', {
        actorId: explorer.id,
        data: { cap: content.config.maxArcs }
      });
    }
  }

  emitEvent(state, events, 'turn_started', `Round ${state.round}: ${explorer.name}'s turn (+${gainedBaseArcs} Arc).`, {
    actorId: explorer.id,
    data: { coord: { ...explorer.position }, arcs: gainedBaseArcs }
  });

  // 2. Apply Lava tile start-of-turn damage BEFORE clearing previous-turn Shield so Shield protects against Lava
  if (featureDef?.startOfTurnDamageIfNoShield) {
    if (explorer.shield <= 0) {
      const dmg = applyDamageToExplorer(
        state,
        explorer,
        featureDef.startOfTurnDamageIfNoShield,
        { ignoresShield: true, source: featureDef.name },
        events
      );
      emitEvent(state, events, 'terrain_effect', `${explorer.name} suffered ${dmg} damage on ${featureDef.name}.`, {
        actorId: explorer.id,
        data: { feature: featureDef.id, damage: dmg, coord: { ...explorer.position } }
      });
    } else {
      emitEvent(state, events, 'terrain_effect', `${explorer.name}'s Shield blocked ${featureDef.name}.`, {
        actorId: explorer.id,
        data: { feature: featureDef.id, blocked: true, coord: { ...explorer.position } }
      });
    }
  }

  // 2b. Magma Tyrant temporary lava trail (1 damage at start of turn to any explorer standing on it)
  if (
    !explorer.knockedOut &&
    currentTile?.tempLavaUntilRound &&
    state.round <= currentTile.tempLavaUntilRound
  ) {
    const bossDef = state.beast.bossId ? content.bosses.bosses.get(state.beast.bossId) : undefined;
    const lavaDmg = bossDef?.lavaDamage ?? 1;
    const dealt = applyDamageToExplorer(
      state,
      explorer,
      lavaDmg,
      { ignoresShield: true, source: `${state.beast.name} Lava Trail` },
      events
    );
    emitEvent(state, events, 'terrain_effect', `${explorer.name} suffered ${dealt} lava trail damage.`, {
      actorId: explorer.id,
      data: { feature: 'boss_lava_trail', damage: dealt, coord: { ...explorer.position } }
    });
  }

  // 3. Apply active poison
  if (!explorer.knockedOut && explorer.poisonRounds > 0) {
    const pDmg = content.config.poisonDamagePerTurn;
    explorer.poisonRounds = Math.max(0, explorer.poisonRounds - 1);
    applyDamageToExplorer(state, explorer, pDmg, { ignoresShield: false, source: 'Poison' }, events);
    emitEvent(state, events, 'poison_damage', `${explorer.name} took ${pDmg} poison damage.`, {
      actorId: explorer.id,
      data: { damage: pDmg }
    });
  }

  // 4. Clear previous-turn Shield & push immunity
  explorer.shield = 0;
  explorer.pushImmuneThisTurn = false;
  explorer.nextBowShotBonusDamage = 0;

  if (explorer.knockedOut || state.status !== 'active') return;

  // 5. Apply Frost Ridge start-of-turn Shield, Companion Pet passive Shield, and Charm gear slot Shield
  if (featureDef?.startOfTurnShield) {
    explorer.shield = Math.max(explorer.shield, featureDef.startOfTurnShield);
    emitEvent(state, events, 'terrain_effect', `${explorer.name} gained ${featureDef.startOfTurnShield} Shield on ${featureDef.name}.`, {
      actorId: explorer.id,
      data: { feature: featureDef.id, shield: featureDef.startOfTurnShield, coord: { ...explorer.position } }
    });
  }
  if (state.pet && !state.pet.knockedOut && state.pet.ownerId === explorer.id && content.pet.firstPassive.shieldAtTurnStart) {
    explorer.shield += content.pet.firstPassive.shieldAtTurnStart;
    emitEvent(state, events, 'terrain_effect', `${state.pet.name} granted +${content.pet.firstPassive.shieldAtTurnStart} Shield.`, {
      actorId: explorer.id,
      data: { feature: 'pet_passive', shield: content.pet.firstPassive.shieldAtTurnStart, coord: { ...explorer.position } }
    });
    // Pet also takes 1 lava damage if standing on lava
    const petTile = state.tiles[coordKey(state.pet.position)];
    if (petTile?.feature === 'lava') {
      damagePet(state, content.config.emberTideDamage, 'Lava', events);
    }
  }
  if (explorer.charmSlot && content.config.charmSlotShieldBonus > 0) {
    explorer.shield += content.config.charmSlotShieldBonus;
  }

  // 6. Compute turn Speed & reset per-turn action flags (Thorn Mother root blocks all movement this turn!)
  explorer.tempSpeedBonusThisTurn = 0;
  const trailNow = isRangersTrailActive(state, explorer);
  explorer.rangersTrailAppliedThisTurn = trailNow;
  explorer.rootedThisTurn = Boolean(explorer.rootedNextTurn);
  explorer.rootedNextTurn = false;
  explorer.speedRemaining = explorer.rootedThisTurn
    ? 0
    : getExplorerEffectiveSpeed(state, explorer, content, true);
  explorer.speedPenaltyNextTurn = 0;
  explorer.usedBasicStrikeThisTurn = false;
  explorer.usedRestThisTurn = false;
  explorer.usedMarketThisTurn = false;
  explorer.usedSpringThisTurn = false;
  explorer.stance = 'standard';
  explorer.movedThisTurn = false;

  // 7. Draw cards for the turn (Chapter Mode: draw 3 from curated deck; Legacy Mode: draw 2 earned cards)
  const drawCount = state.chapterMode ? 3 : content.config.drawPerTurn;
  drawCardsInternal(state, explorer, drawCount, content, events);
}

function rollMarketStock(state: GameState, content: ContentBundle): MarketStockItem[] {
  // Only one pet per run: exclude companion_pet once a pet exists in this run
  const pool = content.lists.marketItems.filter((item) => !(item.effect.grantPet && state.pet !== null));
  if (pool.length === 0) return [];
  const shuffled = withRng(state, (r) => r.shuffle([...pool]));
  const stockCount = state.chapterMode ? content.bosses.marketStockSize : content.config.marketStockSize;
  return shuffled.slice(0, stockCount).map((item) => ({
    itemId: item.id,
    name: item.name,
    arcCost: item.arcCost,
    description: item.description,
    bought: false
  }));
}

function grantPetToExplorer(
  state: GameState,
  explorer: ExplorerState,
  content: ContentBundle,
  events: GameEvent[],
  sourceLabel: string
): boolean {
  if (state.pet !== null) {
    // Only one pet per run -> convert duplicate discovery to +2 Arcs
    const added = addArcs(state, explorer, content.config.earnedOverflowArcs, content, false);
    emitEvent(state, events, 'discovery', `${explorer.name} already has a companion; gained +${added} Arcs.`, {
      actorId: explorer.id
    });
    return false;
  }
  state.pet = {
    id: content.pet.id,
    name: content.pet.name,
    ownerId: explorer.id,
    position: { ...explorer.position },
    health: content.pet.maxHealth,
    maxHealth: content.pet.maxHealth,
    knockedOut: false,
    objectivesCompletedWithPet: 0,
    secondAbilityUnlocked: false
  };
  state.stats.petUsed = true;
  emitEvent(state, events, 'pet_acquired', `${explorer.name} gained companion ${content.pet.name} (${sourceLabel})!`, {
    actorId: explorer.id,
    data: { petId: content.pet.id }
  });
  return true;
}

/** Pure helper to apply damage to the companion pet (can be knocked out; revivable by Rest or Mend). */
export function damagePet(
  state: GameState,
  amount: number,
  source: string,
  events: GameEvent[]
): void {
  if (!state.pet || state.pet.knockedOut || amount <= 0) return;
  state.pet.health = Math.max(0, state.pet.health - amount);
  if (state.pet.health === 0) {
    state.pet.knockedOut = true;
    emitEvent(state, events, 'pet_knocked_out', `${state.pet.name} was knocked out by ${source}! Revive with Rest or Mend.`, {
      actorId: state.pet.ownerId,
      data: { source }
    });
  }
}

function grantEarnedCardToExplorer(
  state: GameState,
  explorer: ExplorerState,
  cardId: string,
  content: ContentBundle,
  events: GameEvent[],
  sourceLabel: string
): boolean {
  const earnedDef = content.cards.get(cardId);
  if (!earnedDef) return false;
  if (explorer.earnedCardIds.length >= content.config.maxEarnedCards || explorer.earnedCardIds.includes(cardId)) {
    const added = addArcs(state, explorer, content.config.earnedOverflowArcs, content, false);
    emitEvent(
      state,
      events,
      'discovery',
      `${explorer.name} already holds ${content.config.maxEarnedCards} earned cards; ${sourceLabel} converted to +${added} Arcs.`,
      { actorId: explorer.id, data: { convertedToArcs: added } }
    );
    return false;
  }

  const earnedInst: CardInstance = {
    instanceId: allocId(state, 'earned'),
    cardId: earnedDef.id
  };
  explorer.earnedCardIds.push(earnedDef.id);
  explorer.deck.push(earnedInst);
  explorer.deck = withRng(state, (r) => r.shuffle(explorer.deck));
  if (earnedDef.effect.passive) {
    explorer.relics.push(earnedDef.id);
    if (earnedDef.effect.passive === 'permanent_speed') {
      explorer.speedRemaining += earnedDef.effect.amount ?? 1;
    }
  }
  emitEvent(state, events, 'discovery', `${explorer.name} gained "${earnedDef.name}" (${sourceLabel})!`, {
    actorId: explorer.id,
    data: { outcome: 'relic', cardId: earnedDef.id }
  });
  return true;
}

function spawnReplacementMonster(state: GameState, avoidCoord: Coord, content: ContentBundle): void {
  if (state.monsters.length >= content.config.maxMonstersOnMap) return;
  const candidates = withRng(state, (r) =>
    r.shuffle(
      Object.values(state.tiles).filter(
        (t) =>
          !t.isCamp &&
          !t.isBeastLair &&
          t.feature !== 'market' &&
          t.biome !== 'camp' &&
          !t.monument &&
          !isObstacleBlockingMovement(t, content) &&
          manhattanDistance(t, avoidCoord) >= 3 &&
          !isTileOccupiedByEnemy(state, t) &&
          !isTileOccupiedByExplorer(state, t) &&
          !state.monsters.some((m) => sameCoord(m.position, t))
      )
    )
  );
  const spawnTile = candidates[0];
  if (!spawnTile) return;
  const biomeMonsters = content.lists.monsters.filter((m) => m.biomeId === spawnTile.biome);
  if (biomeMonsters.length === 0) return;
  const monDef = withRng(state, (r) => r.pick(biomeMonsters));
  state.monsters.push({
    id: allocId(state, 'mon'),
    defId: monDef.id,
    name: monDef.name,
    biomeId: monDef.biomeId,
    position: { x: spawnTile.x, y: spawnTile.y },
    health: monDef.maxHealth,
    maxHealth: monDef.maxHealth,
    attack: monDef.attack,
    damageTag: monDef.damageTag,
    slowedNextTurn: 0,
    hidden: !spawnTile.revealed,
    noiseTarget: null,
    attackedByThisRound: []
  });
}

export interface ExplorerCarryOver {
  id: string;
  health: number;
  maxHealth: number;
  arcs: number;
  earnedCardIds: string[];
  cardUpgrades: Record<string, { powerBonus: number; rangeBonus: number }>;
  weaponSlot: string | null;
  charmSlot: string | null;
  scars: number;
}

/** Creates a brand-new seeded Hollowhearth game (supports Phase 3 five-chapter mode via `chapter: 1..5`). */
export function createGame(options: {
  seed: string;
  explorerIds?: string[];
  singlePlayer?: boolean;
  chapter?: number;
  carryOverExplorers?: ExplorerCarryOver[];
  carryOverPet?: GameState['pet'];
  unlockedIds?: string[];
  modifierId?: RunModifierId | null;
  disableModifier?: boolean;
  content?: ContentBundle;
}): GameState {
  const content = options.content ?? loadContent();
  const requestedIds =
    options.explorerIds ?? content.lists.explorers.slice(0, content.config.maxPlayers).map((e) => e.id);
  const isSinglePlayer = options.singlePlayer ?? requestedIds.length === 1;
  const chapterMode = options.chapter !== undefined;
  const chapterNum = chapterMode ? Math.max(1, Math.min(5, Math.round(options.chapter!))) : undefined;
  if (requestedIds.length < content.config.minPlayers || requestedIds.length > content.config.maxPlayers) {
    throw new Error(
      `Hollowhearth requires between ${content.config.minPlayers} and ${content.config.maxPlayers} explorers (got ${requestedIds.length}).`
    );
  }
  if (new Set(requestedIds).size !== requestedIds.length) {
    throw new Error('Duplicate explorer IDs are not allowed.');
  }

  const rng = new SeededRng(options.seed);
  const generated = chapterMode
    ? generateChapterMap(chapterNum!, content, rng)
    : { ...generateMap(content, rng), width: content.config.gridWidth, height: content.config.gridHeight };
  const {
    width,
    height,
    tiles,
    campPosition,
    validStartTiles,
    doorGuardTiles,
    marketPosition,
    healingSpringPosition,
    petDenPosition,
    watchtowerPosition,
    beastLairPosition
  } = generated;
  let nextEntityId = 0;
  const makeId = (prefix: string) => {
    nextEntityId += 1;
    return `${prefix}_${nextEntityId}`;
  };

  const CHAPTER_STARTER_DECKS: Record<string, string[]> = {
    aldric: ['shield_bash', 'holy_ward', 'heavy_strike', 'shield', 'speed_tonic', 'rally'],
    kestrel: ['quick_step', 'hunters_mark', 'bow_shot', 'shield', 'speed_tonic', 'rally'],
    seraphine: ['twin_strike', 'whirlwind_blades', 'heavy_strike', 'shield', 'speed_tonic', 'rally'],
    noemie: ['mend', 'natures_grace', 'thornbark_strike', 'shield', 'heal', 'speed_tonic'],
    dorvan: ['stone_strike', 'iron_stance', 'heavy_strike', 'shield', 'speed_tonic', 'rally'],
    emmett: ['piercing_shot', 'snare_arrow', 'bow_shot', 'shield', 'speed_tonic', 'rally']
  };

  const carryById = new Map((options.carryOverExplorers ?? []).map((c) => [c.id, c]));
  const explorers: ExplorerState[] = requestedIds.map((id) => {
    const def = content.explorers.get(id);
    if (!def) throw new Error(`Unknown explorer id: "${id}"`);
    const carry = carryById.get(id);
    const earnedIds = carry ? carry.earnedCardIds.slice() : [];
    const reusableHand: CardInstance[] = chapterMode
      ? []
      : def.reusableCardIds.map((cardId) => ({
          instanceId: makeId('reusable'),
          cardId
        }));
    const starterDeckIds = chapterMode
      ? [...(CHAPTER_STARTER_DECKS[def.id] ?? [...def.reusableCardIds, 'shield', 'speed_tonic', 'rally']), ...earnedIds]
      : earnedIds;
    const rawDeck: CardInstance[] = starterDeckIds.map((cardId) => ({
      instanceId: makeId(def.reusableCardIds.includes(cardId) ? 'sig' : 'earned'),
      cardId
    }));
    const carriedDeck: CardInstance[] = chapterMode ? rng.shuffle(rawDeck) : rawDeck;
    const maxHp = carry ? carry.maxHealth : def.maxHealth;
    const hp = carry ? Math.max(1, Math.min(maxHp, carry.health)) : def.maxHealth;
    return {
      id: def.id,
      name: def.name,
      fullName: def.fullName,
      role: def.role,
      spriteId: def.spriteId,
      accentColor: def.accentColor,
      passiveId: def.passiveId,
      position: { ...campPosition },
      health: hp,
      maxHealth: maxHp,
      arcs: carry ? Math.min(content.config.maxArcs, Math.max(0, carry.arcs)) : def.startingArcs,
      shield: 0,
      pushImmuneThisTurn: false,
      nextBowShotBonusDamage: 0,
      baseSpeed: def.speed,
      speedRemaining: def.speed,
      tempSpeedBonusThisTurn: 0,
      speedPenaltyNextTurn: 0,
      rangersTrailAppliedThisTurn: false,
      rootedThisTurn: false,
      rootedNextTurn: false,
      poisonRounds: 0,
      knockedOut: false,
      usedBasicStrikeThisTurn: false,
      usedRestThisTurn: false,
      usedMarketThisTurn: false,
      usedSpringThisTurn: false,
      stance: 'standard',
      movedThisTurn: false,
      cardUpgrades: carry
        ? Object.fromEntries(Object.entries(carry.cardUpgrades).map(([k, v]) => [k, { ...v }]))
        : {},
      scars: carry ? carry.scars : 0,
      weaponSlot: carry ? carry.weaponSlot : null,
      charmSlot: carry ? carry.charmSlot : null,
      earnedCardIds: earnedIds,
      relics: [],
      deck: carriedDeck,
      hand: reusableHand,
      discard: []
    };
  });

  const chapterCfg = chapterMode
    ? content.bosses.chapters.find((c) => c.chapter === chapterNum)
    : undefined;
  const chapterBossDef = chapterCfg ? content.bosses.bosses.get(chapterCfg.bossId) : undefined;

  const state: GameState = {
    seed: options.seed,
    isSinglePlayer,
    chapterMode,
    chapter: chapterNum,
    scoutingUsed: 0,
    scoutingMax: content.bosses.scouting.maxTilesPerChapter,
    scoutingCost: content.bosses.scouting.arcCostPerTile,
    rngState: rng.state,
    nextEntityId,
    width,
    height,
    round: 1,
    status: 'active',
    activeExplorerIndex: 0,
    campPosition,
    validStartTiles: validStartTiles ? validStartTiles.map((c) => ({ ...c })) : [{ ...campPosition }],
    selectedStartTile: { ...campPosition },
    scoutTargetCoord: null,
    doorGuardTiles: doorGuardTiles ? doorGuardTiles.map((c) => ({ ...c })) : [],
    marketPosition,
    healingSpringPosition,
    petDenPosition,
    watchtowerPosition,
    watchtowerActivated: false,
    beastLairPosition,
    tiles,
    explorers,
    monsters: [],
    beast: chapterBossDef
      ? {
          id: chapterBossDef.id,
          bossId: chapterBossDef.id,
          chapter: chapterBossDef.chapter,
          biomeId: chapterBossDef.biomeId,
          name: chapterBossDef.name,
          imagePath: chapterBossDef.imagePath,
          position: { ...beastLairPosition },
          health: chapterBossDef.maxHealth,
          maxHealth: chapterBossDef.maxHealth,
          attack: chapterBossDef.attack,
          moveSteps: chapterBossDef.moveSteps,
          attackRange: chapterBossDef.attackRange,
          roarRange: chapterBossDef.roarRange,
          mechanic: chapterBossDef.mechanic,
          mechanicSummary: chapterBossDef.mechanicSummary,
          lastMovePath: [],
          staggered: false,
          staggerProgress: 0,
          staggerThreshold: chapterNum === 1 ? 6 : chapterNum === 2 ? 7 : chapterNum === 3 ? 8 : chapterNum === 4 ? 8 : 10,
          exposedBonusDamage: 0,
          furyStacks: 0,
          lastAttackPattern: null,
          awakened: true,
          awakenedOnRound: 1,
          hiddenByShadow: false,
          lastKnownPosition: { ...beastLairPosition },
          defeatedAtPosition: null,
          roarTriggeredCount: 0,
          slowedNextTurn: 0,
          phase60Triggered: false,
          phase30Triggered: false,
          endgameTriggered: false,
          telegraphedTarget: null,
          telegraphedTargetKind: null,
          telegraphedDamage: 0,
          telegraphedLine: [],
          telegraphedZone: [],
          telegraphedPatternName: null,
          telegraphedStoppedByWall: false,
          telegraphedPhaseCoords: [],
          attackedByThisRound: []
        }
      : {
          id: content.beast.id,
          name: content.beast.name,
          position: { ...beastLairPosition },
          health: content.beast.maxHealth,
          maxHealth: content.beast.maxHealth,
          attack: content.beast.attack,
          moveSteps: content.beast.moveSteps,
          attackRange: 1,
          roarRange: 3,
          lastMovePath: [],
          awakened: false,
          awakenedOnRound: null,
          hiddenByShadow: false,
          lastKnownPosition: { ...beastLairPosition },
          defeatedAtPosition: null,
          roarTriggeredCount: 0,
          slowedNextTurn: 0,
          phase60Triggered: false,
          phase30Triggered: false,
          endgameTriggered: false,
          telegraphedTarget: null,
          telegraphedDamage: 0,
          telegraphedPhaseCoords: [],
          attackedByThisRound: []
        },
    monsterNest: null,
    activeModifierId:
      chapterMode || options.disableModifier
        ? null
        : options.modifierId !== undefined
          ? options.modifierId
          : content.lists.modifiers.length > 0
            ? rng.pick(content.lists.modifiers).id
            : null,
    pet: options.carryOverPet
      ? { ...options.carryOverPet, position: { ...campPosition }, knockedOut: false }
      : null,
    marketStock: [],
    marketLastRefreshRound: 1,
    pendingRelicChoice: null,
    emberTideWarningCoord: null,
    clueRegionCenter: null,
    clueRegionRadius: 0,
    currentObjective: null,
    lastObjectiveId: null,
    unlockedIds: options.unlockedIds ? options.unlockedIds.slice() : [],
    events: [],
    stats: {
      knockouts: 0,
      revives: 0,
      tilesRevealed: 1,
      monstersDefeated: 0,
      relicsFound: 0,
      objectivesCompleted: 0,
      cardsPlayed: 0,
      monumentsBuilt: 0,
      restCount: 0,
      marketPurchases: 0,
      marketUpgrades: 0,
      healingSpringUses: 0,
      petDenUses: 0,
      watchtowerUses: 0,
      shrinesUsed: 0,
      petUsed: false,
      scarsTaken: 0,
      damageTurns: 0,
      healTurns: 0,
      biomesEntered: {
        frozen_span: 0,
        sunken_ruins: 0,
        lava_depths: 0,
        overgrown_terraces: 0
      },
      arcsEarnedTotal: 0,
      arcsEarnedFromMonuments: 0,
      arcsEarnedFromDrops: 0,
      firstMonsterFightRound: null,
      firstBeastMoveRound: null,
      startingMonsterReachedRound: null,
      stanceUses: { standard: 0, brace: 0, sprint: 0 },
      gambleUses: 0,
      ambushCount: 0,
      pairCount: 0,
      nestSpawns: 0,
      altarUses: 0,
      wellUses: 0
    }
  };

  // Initialize Monster Nest entity from map feature if placed (never in boss-only chapter mode!)
  const nestTile = !chapterMode
    ? Object.values(state.tiles).find((t) => t.feature === 'monster_nest')
    : undefined;
  if (nestTile) {
    state.monsterNest = {
      position: { x: nestTile.x, y: nestTile.y },
      health: content.mapFeatures.monsterNest.maxHealth,
      maxHealth: content.mapFeatures.monsterNest.maxHealth,
      destroyed: false,
      activeSpawnId: null
    };
  }

  state.marketStock = rollMarketStock(state, content);

  // Phase 3D & 3F: Chapter small monsters (Ch 1: 0, Ch 2: 1, Ch 3: 2, Ch 4: 2, Ch 5: 3) — prefer guarding doorways!
  if (chapterMode && chapterNum !== undefined) {
    const csm = content.bosses.chapterSmallMonsters;
    const targetCount = csm.countsByChapter[String(chapterNum)] ?? 0;
    if (targetCount > 0) {
      const startKeys = new Set((state.validStartTiles ?? [campPosition]).map(coordKey));
      const isValidMobSpawn = (t: TileState | undefined): t is TileState =>
        Boolean(
          t &&
            !t.isCamp &&
            !t.isBeastLair &&
            !startKeys.has(t.key) &&
            !isStructureTile(t) &&
            t.biome !== 'camp' &&
            !isObstacleBlockingMovement(t, content) &&
            !state.monsters.some((m) => sameCoord(m.position, t))
        );

      const prioritized: TileState[] = [];
      const seenKeys = new Set<string>();
      for (const dg of state.doorGuardTiles ?? []) {
        const t = state.tiles[coordKey(dg)];
        if (isValidMobSpawn(t) && !seenKeys.has(t.key)) {
          prioritized.push(t);
          seenKeys.add(t.key);
        }
      }
      const fallbackCandidates = Object.values(state.tiles).filter(
        (t) =>
          isValidMobSpawn(t) &&
          !seenKeys.has(t.key) &&
          manhattanDistance(t, campPosition) >= 2 &&
          manhattanDistance(t, beastLairPosition) >= 1
      );
      const rankedFallback = withRng(state, (r) => r.shuffle(fallbackCandidates)).sort((a, b) => {
        const da = Math.abs(manhattanDistance(a, campPosition) - Math.ceil(state.height / 2));
        const db = Math.abs(manhattanDistance(b, campPosition) - Math.ceil(state.height / 2));
        return da - db;
      });
      const spawnOrder = [...prioritized, ...rankedFallback];

      for (let i = 0; i < Math.min(targetCount, spawnOrder.length); i++) {
        const tile = spawnOrder[i];
        const bId = tile.biome as BiomeId;
        const pool = content.lists.monsters.filter((m) => m.biomeId === bId && !m.isAmbusher);
        const fallbackPool = content.lists.monsters.filter((m) => m.biomeId === bId);
        const monDef = withRng(state, (r) => r.pick(pool.length > 0 ? pool : fallbackPool));
        tile.revealed = true;
        tile.entered = true;
        state.monsters.push({
          id: allocId(state, 'ch_mon'),
          defId: monDef.id,
          name: monDef.name,
          biomeId: monDef.biomeId,
          position: { x: tile.x, y: tile.y },
          health: csm.maxHealth,
          maxHealth: csm.maxHealth,
          attack: csm.attack,
          moveSteps: csm.speed,
          attackRange: csm.range,
          damageTag: null,
          slowedNextTurn: 0,
          hidden: false,
          ambushTriggered: false,
          actedOnAmbushRound: null,
          noiseTarget: null,
          telegraphedTarget: null,
          telegraphedDamage: 0,
          telegraphedLine: [],
          telegraphedStoppedByWall: false,
          lastMovePath: [],
          spawnedOnRound: 1,
          attackedByThisRound: []
        });
      }
    }
  } else {
  // Spawn starting monsters: 2 revealed small non-ambusher monsters within 4 tiles of Camp, in DIFFERENT biomes
  const targetStartCount = Math.min(content.config.startingMonstersCount, content.config.maxMonstersOnMap);
  const maxDist = content.config.startingMonsterMaxDistanceFromCamp;
  const nearWalkable = Object.values(state.tiles).filter(
    (t) =>
      !t.isCamp &&
      !t.isBeastLair &&
      !isStructureTile(t) &&
      t.biome !== 'camp' &&
      !isObstacleBlockingMovement(t, content) &&
      manhattanDistance(t, campPosition) >= 1 &&
      manhattanDistance(t, campPosition) <= maxDist
  );
  const byBiome = new Map<BiomeId, TileState[]>();
  for (const t of nearWalkable) {
    const b = t.biome as BiomeId;
    const list = byBiome.get(b) ?? [];
    list.push(t);
    byBiome.set(b, list);
  }
  const availableBiomes = withRng(state, (r) => r.shuffle(Array.from(byBiome.keys())));
  for (let i = 0; i < Math.min(targetStartCount, availableBiomes.length); i++) {
    const bId = availableBiomes[i];
    const tile = withRng(state, (r) => r.pick(byBiome.get(bId)!));
    const biomeMonsters = content.lists.monsters.filter((m) => m.biomeId === bId && !m.isAmbusher);
    const pool = biomeMonsters.length > 0 ? biomeMonsters : content.lists.monsters.filter((m) => m.biomeId === bId);
    const monDef = withRng(state, (r) => r.pick(pool));
    tile.revealed = true;
    tile.entered = true;
    tile.discoveryOutcome = null;
    state.monsters.push({
      id: allocId(state, 'start_mon'),
      defId: monDef.id,
      name: monDef.name,
      biomeId: monDef.biomeId,
      position: { x: tile.x, y: tile.y },
      health: monDef.maxHealth,
      maxHealth: monDef.maxHealth,
      attack: monDef.attack,
      damageTag: monDef.damageTag,
      slowedNextTurn: 0,
      hidden: false,
      ambushTriggered: false,
      actedOnAmbushRound: null,
      noiseTarget: null,
      attackedByThisRound: []
    });
  }

  // Spawn dormant hidden monsters up to maxMonstersOnMap (2 starting + 2 hidden = 4 cap max!)
  // Prefer placing at least 1 ambusher (Mire Spider / Ice Wraith) when matching biome tiles exist
  const remainingMonsterSlots = Math.max(0, content.config.maxMonstersOnMap - state.monsters.length);
  const hiddenCount = Math.min(content.config.hiddenMonstersCount, remainingMonsterSlots);
  const hiddenCandidates = withRng(state, (r) =>
    r.shuffle(
      Object.values(state.tiles).filter(
        (t) =>
          !t.isCamp &&
          !t.isBeastLair &&
          !isStructureTile(t) &&
          !t.entered &&
          t.biome !== 'camp' &&
          !isObstacleBlockingMovement(t, content) &&
          manhattanDistance(t, campPosition) >= 3 &&
          !state.monsters.some((m) => sameCoord(m.position, t))
      )
    )
  );
  for (let i = 0; i < Math.min(hiddenCount, hiddenCandidates.length); i++) {
    const tile =
      i === 0
        ? hiddenCandidates.find((t) => t.biome === 'overgrown_terraces' || t.biome === 'frozen_span') ?? hiddenCandidates[i]
        : hiddenCandidates[i];
    if (!tile || state.monsters.some((m) => sameCoord(m.position, tile))) continue;
    const biomeMonsters = content.lists.monsters.filter((m) => m.biomeId === tile.biome);
    if (biomeMonsters.length === 0) continue;
    const ambushChoice = i === 0 ? biomeMonsters.find((m) => m.isAmbusher) : undefined;
    const monDef = ambushChoice ?? withRng(state, (r) => r.pick(biomeMonsters));
    state.monsters.push({
      id: allocId(state, 'hidden_mon'),
      defId: monDef.id,
      name: monDef.name,
      biomeId: monDef.biomeId,
      position: { x: tile.x, y: tile.y },
      health: monDef.maxHealth,
      maxHealth: monDef.maxHealth,
      attack: monDef.attack,
      damageTag: monDef.damageTag,
      slowedNextTurn: 0,
      hidden: true,
      ambushTriggered: false,
      actedOnAmbushRound: null,
      noiseTarget: null,
      attackedByThisRound: []
    });
  }
  } // end if (!chapterMode)

  // Stage 4 (Section 4): Mark configured number of face-down tiles as Discovery Gamble tiles
  if (content.gambles.tilesPerMap > 0 && content.gambles.options.length > 0) {
    const gambleCandidates = withRng(state, (r) =>
      r.shuffle(
        Object.values(state.tiles).filter(
          (t) =>
            !t.isCamp &&
            !t.isBeastLair &&
            !t.revealed &&
            !t.entered &&
            !t.obstacle &&
            !t.feature &&
            !isStructureTile(t) &&
            !state.monsters.some((m) => sameCoord(m.position, t))
        )
      )
    );
    for (const gt of gambleCandidates.slice(0, content.gambles.tilesPerMap)) {
      gt.gambleId = withRng(state, (r) => r.pick(content.gambles.options).id);
    }
  }

  const initEvents: GameEvent[] = [];
  // Phase A.2: Reveal terrain of tiles immediately adjacent to Camp at start (without triggering discovery)
  revealTerrainAround(state, campPosition, undefined, content, initEvents, 1);
  state.stats.tilesRevealed = Object.values(state.tiles).filter((t) => t.revealed).length;

  emitEvent(state, initEvents, 'game_started', `Expedition started with ${explorers.length} explorer(s).`);
  assignRoundObjective(state, content, initEvents);
  startTurnInternal(state, content, initEvents);
  return state;
}

/** Pure start-of-turn transition (exported for unit tests). */
export function startTurn(state: GameState, content: ContentBundle = loadContent()): ActionResult {
  const next = cloneState(state);
  const events: GameEvent[] = [];
  if (next.status !== 'active') {
    return { ok: false, state: next, events, error: 'Game has already ended.' };
  }
  startTurnInternal(next, content, events);
  return { ok: true, state: next, events };
}

function getAvailableEarnedCardsForExplorer(
  state: GameState,
  explorer: ExplorerState,
  content: ContentBundle
): CardDef[] {
  const heldSet = new Set(explorer.earnedCardIds);
  const unlockedCardIds = new Set(
    content.lists.unlocks
      .filter((u) => state.unlockedIds.includes(u.id))
      .map((u) => u.cardId)
  );
  return content.lists.earnedCards.filter((c) => {
    if (heldSet.has(c.id)) return false;
    if (c.unlockRequired && !unlockedCardIds.has(c.id)) return false;
    return true;
  });
}

/** Resolves a seeded discovery roll on a tile (never Empty; applies biome modifiers + Clue + rare Pet discovery). */
export function resolveDiscovery(
  state: GameState,
  explorer: ExplorerState,
  tileKey: string,
  content: ContentBundle,
  events: GameEvent[]
): void {
  const tile = state.tiles[tileKey];
  if (!tile || tile.isCamp || tile.isBeastLair || tile.biome === 'camp') return;

  // Rare companion pet discovery (more likely in Overgrown Terraces), strictly 1 per run
  if (!state.pet && (content.pet.rareDiscoveryChance ?? 0) > 0) {
    const biomeMod = content.biomes.get(tile.biome)?.discoveryModifiers?.petDiscoveryMultiplier ?? 1;
    const petChance = (content.pet.rareDiscoveryChance ?? 0.04) * biomeMod;
    if (withRng(state, (r) => r.next()) < petChance) {
      tile.discoveryOutcome = 'pet';
      grantPetToExplorer(state, explorer, content, events, 'Discovery');
      return;
    }
  }

  const table = getEffectiveDiscoveryTable(tile.biome, content);
  const outcome = withRng(state, (r) => r.weightedPick(table));
  tile.discoveryOutcome = outcome.id;

  switch (outcome.id) {
    case 'monster': {
      // Phase 3: Chapter mode has ZERO small monsters; convert monster rolls to Arc Cache.
      if (state.chapterMode || state.monsters.length >= content.config.maxMonstersOnMap) {
        tile.discoveryOutcome = 'arc_cache';
        const gain = content.discoveryTable.find((d) => d.id === 'arc_cache')?.arcGain ?? 3;
        const added = addArcs(state, explorer, gain, content, false);
        emitEvent(state, events, 'discovery', `${explorer.name} discovered an Arc Cache (+${added} Arcs).`, {
          actorId: explorer.id,
          data: { outcome: 'arc_cache', arcGain: added, coord: { x: tile.x, y: tile.y } }
        });
        break;
      }
      const biomeMonsters = content.lists.monsters.filter((m) => m.biomeId === tile.biome);
      const monDef = withRng(state, (r) => r.pick(biomeMonsters));
      const monster: MonsterState = {
        id: allocId(state, 'mon'),
        defId: monDef.id,
        name: monDef.name,
        biomeId: monDef.biomeId,
        position: { x: tile.x, y: tile.y },
        health: monDef.maxHealth,
        maxHealth: monDef.maxHealth,
        attack: monDef.attack,
        damageTag: monDef.damageTag,
        slowedNextTurn: 0,
        hidden: false,
        noiseTarget: null,
        attackedByThisRound: []
      };
      state.monsters.push(monster);
      emitEvent(state, events, 'discovery', `${monDef.name} appeared!`, {
        actorId: explorer.id,
        data: { outcome: 'monster', monsterId: monster.id, monsterDefId: monDef.id, coord: { x: tile.x, y: tile.y } }
      });
      break;
    }
    case 'arc_cache': {
      const gain = outcome.arcGain ?? 3;
      const added = addArcs(state, explorer, gain, content, false);
      emitEvent(state, events, 'discovery', `${explorer.name} discovered an Arc Cache (+${added} Arcs).`, {
        actorId: explorer.id,
        data: { outcome: 'arc_cache', arcGain: added, coord: { x: tile.x, y: tile.y } }
      });
      break;
    }
    case 'healing_herb': {
      const heal = outcome.healAmount ?? 3;
      const actual = healExplorerHealth(explorer, heal);
      emitEvent(state, events, 'discovery', `${explorer.name} found a Healing Herb (+${actual} Health).`, {
        actorId: explorer.id,
        data: { outcome: 'healing_herb', healAmount: actual, coord: { x: tile.x, y: tile.y } }
      });
      break;
    }
    case 'relic': {
      state.stats.relicsFound += 1;
      const availablePool = getAvailableEarnedCardsForExplorer(state, explorer, content);

      if (explorer.earnedCardIds.length >= content.config.maxEarnedCards || availablePool.length === 0) {
        const added = addArcs(state, explorer, content.config.earnedOverflowArcs, content, false);
        emitEvent(
          state,
          events,
          'discovery',
          `${explorer.name} already holds ${content.config.maxEarnedCards} earned cards; discovery converted to +${added} Arcs.`,
          { actorId: explorer.id, data: { outcome: 'relic', convertedToArcs: added, coord: { x: tile.x, y: tile.y } } }
        );
        break;
      }

      // Relic discovery offers 2 earned cards; explorer picks 1, the other returns to the pool
      const offered = withRng(state, (r) => r.shuffle([...availablePool]))
        .slice(0, content.config.relicChoiceCount)
        .map((c) => c.id);
      state.pendingRelicChoice = {
        explorerId: explorer.id,
        cardIds: offered
      };
      emitEvent(
        state,
        events,
        'relic_choice_offered',
        `${explorer.name} uncovered a Relic! Choose 1 of ${offered.length} earned cards.`,
        { actorId: explorer.id, data: { outcome: 'relic', cardIds: offered, coord: { x: tile.x, y: tile.y } } }
      );
      break;
    }
    case 'trap': {
      const dmg = outcome.damage ?? 2;
      const dealt = applyDamageToExplorer(state, explorer, dmg, { ignoresShield: false, source: 'Trap' }, events);
      emitEvent(state, events, 'discovery', `${explorer.name} triggered a Trap (-${dealt} Health).`, {
        actorId: explorer.id,
        data: { outcome: 'trap', damage: dealt, coord: { x: tile.x, y: tile.y } }
      });
      break;
    }
    case 'clue': {
      const radius = content.config.clueRevealRadius;
      state.clueRegionCenter = { ...state.beastLairPosition };
      state.clueRegionRadius = radius;
      let revealedCount = 0;
      for (const t of Object.values(state.tiles)) {
        if (manhattanDistance(t, state.beastLairPosition) <= radius && !t.revealed) {
          t.revealed = true;
          state.stats.tilesRevealed += 1;
          revealedCount += 1;
        }
      }
      emitEvent(
        state,
        events,
        'discovery',
        `Clue found! The Beast's lair region (${radius}-tile radius) was revealed.`,
        {
          actorId: explorer.id,
          data: {
            outcome: 'clue',
            radius,
            revealedCount,
            coord: { x: tile.x, y: tile.y }
          }
        }
      );
      break;
    }
    case 'pet': {
      grantPetToExplorer(state, explorer, content, events, 'Discovery');
      break;
    }
  }
}

/** Stage 4 (Section 1): Choose turn stance (Standard, Brace, Sprint) before moving. Free, lasts 1 turn. */
export function chooseStance(
  state: GameState,
  explorerId: string,
  stanceId: StanceId,
  content: ContentBundle = loadContent()
): ActionResult {
  const next = cloneState(state);
  const events: GameEvent[] = [];
  if (next.status !== 'active') {
    return { ok: false, state: next, events, error: 'Game has already ended.' };
  }
  const active = getActiveExplorer(next);
  if (!active || active.id !== explorerId) {
    return { ok: false, state: next, events, error: "It is not this explorer's turn." };
  }
  if (active.knockedOut) {
    return { ok: false, state: next, events, error: 'Knocked-out explorers cannot choose a stance.' };
  }
  if (active.movedThisTurn) {
    return { ok: false, state: next, events, error: 'Choose your stance before moving.' };
  }
  const newDef = content.stances.get(stanceId);
  if (!newDef) {
    return { ok: false, state: next, events, error: `Unknown stance: ${stanceId}` };
  }
  const prevDef = content.stances.get(active.stance);
  if (prevDef) {
    if (prevDef.shieldBonus > 0) {
      active.shield = Math.max(0, active.shield - prevDef.shieldBonus);
    }
    if (prevDef.speedBonus > 0) {
      active.tempSpeedBonusThisTurn = Math.max(0, active.tempSpeedBonusThisTurn - prevDef.speedBonus);
      active.speedRemaining = Math.max(0, active.speedRemaining - prevDef.speedBonus);
    }
    if (prevDef.blocksMove && !newDef.blocksMove) {
      active.speedRemaining = getExplorerEffectiveSpeed(next, active, content) + active.tempSpeedBonusThisTurn;
    }
  }

  active.stance = stanceId;
  if (newDef.shieldBonus > 0) {
    active.shield += newDef.shieldBonus;
  }
  if (newDef.speedBonus > 0) {
    active.tempSpeedBonusThisTurn += newDef.speedBonus;
    active.speedRemaining += newDef.speedBonus;
  }
  if (newDef.blocksMove) {
    active.speedRemaining = 0;
  }

  emitEvent(next, events, 'stance_selected', `${active.name} adopted ${newDef.name} stance.`, {
    actorId: active.id,
    data: { stance: stanceId, badge: newDef.badge, coord: { ...active.position } }
  });
  return { ok: true, state: next, events };
}

/**
 * Pure 1-step cardinal move for the active explorer.
 * Phase A.2: Adjacency reveals terrain only (high ground reveals +2 tiles farther); entering triggers discovery once.
 */
export function moveExplorer(
  state: GameState,
  explorerId: string,
  target: Coord,
  content: ContentBundle = loadContent(),
  options?: { confirmGamble?: boolean }
): ActionResult {
  const next = cloneState(state);
  const events: GameEvent[] = [];
  if (next.status !== 'active') {
    return { ok: false, state: next, events, error: 'Game has already ended.' };
  }
  const active = getActiveExplorer(next);
  if (!active || active.id !== explorerId) {
    return { ok: false, state: next, events, error: 'It is not this explorer\'s turn.' };
  }
  if (active.knockedOut) {
    return { ok: false, state: next, events, error: 'Knocked-out explorers cannot move.' };
  }
  const stanceDef = content.stances.get(active.stance);
  if (stanceDef?.blocksMove) {
    return { ok: false, state: next, events, error: 'Brace stance prevents movement this turn.' };
  }
  if (active.rootedThisTurn) {
    return { ok: false, state: next, events, error: 'Rooted by Thorn Mother! Cannot move this turn.' };
  }
  if (target.x < 0 || target.x >= next.width || target.y < 0 || target.y >= next.height) {
    return { ok: false, state: next, events, error: 'Target tile is out of bounds.' };
  }

  const fromTile = next.tiles[coordKey(active.position)];
  const toTile = next.tiles[coordKey(target)];
  if (!fromTile || !toTile) {
    return { ok: false, state: next, events, error: 'Target tile does not exist.' };
  }
  if (isTileOccupiedByEnemy(next, target)) {
    return { ok: false, state: next, events, error: 'Cannot move onto a tile occupied by an enemy.' };
  }
  if (!toTile.entered && toTile.gambleId && !options?.confirmGamble) {
    return { ok: false, state: next, events, error: 'Confirm gamble odds before entering this tile.' };
  }

  const stepCheck = canStepBetweenTiles(fromTile, toTile, content);
  if (!stepCheck.ok) {
    return { ok: false, state: next, events, error: stepCheck.reason };
  }

  // Phase 1.1: Strictly enforce Speed on EVERY move (never allow moving more than Speed)
  if (active.speedRemaining < stepCheck.moveCost) {
    return {
      ok: false,
      state: next,
      events,
      error: `Not enough Speed (needs ${stepCheck.moveCost}, have ${active.speedRemaining}).`
    };
  }
  active.speedRemaining -= stepCheck.moveCost;
  active.movedThisTurn = true;

  const prevExplorerPos = { ...active.position };
  active.position = { ...target };

  // Stage 4 (Section 6): Collapsing Bridge — collapses into water right after one crossing!
  if (fromTile.feature === 'collapsing_bridge' && !fromTile.bridgeCollapsed) {
    fromTile.bridgeCollapsed = true;
    fromTile.crossing = null;
    fromTile.feature = null;
    fromTile.obstacle = content.mapFeatures.collapsingBridge.becomesObstacle;
    emitEvent(next, events, 'bridge_collapsed', 'The Collapsing Bridge gave way into deep water!', {
      actorId: active.id,
      data: { coord: { x: fromTile.x, y: fromTile.y } }
    });
  }
  if (toTile.feature === 'collapsing_bridge' && !toTile.bridgeCollapsed) {
    toTile.bridgeSteppedOn = true;
  }

  if (toTile.biome !== 'camp') {
    next.stats.biomesEntered[toTile.biome] = (next.stats.biomesEntered[toTile.biome] ?? 0) + 1;
  }
  // Phase 4.1: Companion pet follows the explorer cleanly onto their previous tile
  if (next.pet && !next.pet.knockedOut && next.pet.ownerId === active.id) {
    next.pet.position = prevExplorerPos;
  }
  emitEvent(next, events, 'explorer_moved', `${active.name} moved.`, {
    actorId: active.id,
    data: { to: { ...target }, speedRemaining: active.speedRemaining }
  });

  // Emmett's Ranger's Trail
  if (!active.rangersTrailAppliedThisTurn && isRangersTrailActive(next, active)) {
    active.rangersTrailAppliedThisTurn = true;
    active.speedRemaining += 1;
  }

  // Overgrown Terraces herb tile heals 2 Health on entry (once per herb patch)
  const featureDef = toTile.feature ? content.features.get(toTile.feature) : undefined;
  if (featureDef?.onEnterHeal && !toTile.herbConsumed) {
    toTile.herbConsumed = true;
    const healed = healExplorerHealth(active, featureDef.onEnterHeal);
    emitEvent(next, events, 'terrain_effect', `${active.name} gathered herbs and healed ${healed} Health.`, {
      actorId: active.id,
      data: { feature: featureDef.id, healed }
    });
  }

  // Reveal current tile if somehow not already revealed, then reveal adjacent terrain (or +2 farther on high ground)
  if (!toTile.revealed) {
    toTile.revealed = true;
    next.stats.tilesRevealed += 1;
    emitEvent(next, events, 'tile_revealed', `${active.name} revealed ${toTile.biome.replace(/_/g, ' ')}.`, {
      actorId: active.id,
      data: { coord: { ...target }, biome: toTile.biome }
    });
  }
  revealTerrainAround(next, target, active.id, content, events);

  // Stage 2 (Section 4) + Stage 4 Thick Fog check: Stepping onto Watchtower reveals 3 tiles unless Thick Fog is active
  if (toTile.feature === 'watchtower' && !next.watchtowerActivated) {
    next.watchtowerActivated = true;
    next.stats.watchtowerUses += 1;
    if (next.activeModifierId === 'thick_fog') {
      emitEvent(next, events, 'watchtower_activated', 'Thick Fog shrouds the Watchtower. Nothing is revealed.', {
        actorId: active.id,
        data: { coord: { ...target }, radius: 0, blockedByModifier: 'thick_fog' }
      });
    } else {
      const radius = next.chapterMode ? 2 : content.structures.watchtowerRevealRadius;
      revealTerrainAround(next, target, active.id, content, events, radius);
      if (next.scoutTargetCoord) {
        const st = next.tiles[coordKey(next.scoutTargetCoord)];
        if (st && !st.revealed) {
          st.revealed = true;
          next.stats.tilesRevealed += 1;
        }
        revealTerrainAround(next, next.scoutTargetCoord, active.id, content, events, 1);
      }
      emitEvent(next, events, 'watchtower_activated', `${active.name} climbed the Watchtower and revealed all tiles within ${radius} spaces!`, {
        actorId: active.id,
        data: { coord: { ...target }, radius, scoutTargetRevealed: Boolean(next.scoutTargetCoord) }
      });
    }
  }

  // Stage 4 (Section 6): Pressure Plate reveals 1 hidden monster within 3 tiles
  if (toTile.feature === 'pressure_plate' && !toTile.featureUsed) {
    toTile.featureUsed = true;
    const radius = content.mapFeatures.pressurePlate.revealRadius;
    const hiddenNearby = next.monsters
      .filter((m) => m.hidden && manhattanDistance(m.position, target) <= radius)
      .sort((a, b) => manhattanDistance(a.position, target) - manhattanDistance(b.position, target))[0];
    if (hiddenNearby) {
      hiddenNearby.hidden = false;
      const mt = next.tiles[coordKey(hiddenNearby.position)];
      if (mt && !mt.revealed) {
        mt.revealed = true;
        next.stats.tilesRevealed += 1;
      }
      emitEvent(
        next,
        events,
        'pressure_plate_triggered',
        `Pressure Plate triggered! ${hiddenNearby.name} revealed nearby!`,
        {
          actorId: active.id,
          data: { coord: { ...target }, monsterId: hiddenNearby.id, monsterCoord: { ...hiddenNearby.position } }
        }
      );
    } else {
      emitEvent(next, events, 'pressure_plate_triggered', 'Pressure Plate clicked, but no hidden monster was nearby.', {
        actorId: active.id,
        data: { coord: { ...target } }
      });
    }
  }

  // Check Relic Site round objective when stepping onto a revealed relic site
  if (toTile.feature === 'relic_site') {
    tryCompleteObjective(next, 'reach_relic_site', active, content, events);
  }

  // Trigger discovery OR gamble ONCE on first entry
  if (!toTile.entered) {
    toTile.entered = true;
    if (toTile.gambleId) {
      const gambleOpt = content.gambles.options.find((o) => o.id === toTile.gambleId) ?? content.gambles.options[0];
      toTile.gambleId = null;
      next.stats.gambleUses += 1;
      const roll = withRng(next, (r) => r.next());
      const won = roll < gambleOpt.winChance;
      const eff = won ? gambleOpt.winEffect : gambleOpt.loseEffect;
      let summary = '';
      if (eff.arcs && eff.arcs > 0) {
        const gained = addArcs(next, active, eff.arcs, content, false);
        summary = `Gamble won! +${gained} Arcs`;
      } else if (eff.heal && eff.heal > 0) {
        const healed = healExplorerHealth(active, eff.heal);
        summary = `Gamble won! +${healed} HP`;
      } else if (eff.grantEarnedCard) {
        const pool = getAvailableEarnedCardsForExplorer(next, active, content);
        if (pool.length > 0 && active.earnedCardIds.length < content.config.maxEarnedCards) {
          const picked = withRng(next, (r) => r.pick(pool));
          active.earnedCardIds.push(picked.id);
          active.deck.push({ instanceId: allocId(next, 'earned'), cardId: picked.id });
          summary = `Gamble won! Gained ${picked.name}`;
        } else {
          const gained = addArcs(next, active, content.config.earnedOverflowArcs, content, false);
          summary = `Gamble won! +${gained} Arcs`;
        }
      } else if (eff.damage && eff.damage > 0) {
        const dealt = applyDamageToExplorer(next, active, eff.damage, { ignoresShield: true, source: gambleOpt.name }, events);
        summary = `Gamble lost! -${dealt} HP`;
      }
      emitEvent(next, events, 'gamble_resolved', summary || `${gambleOpt.name} resolved.`, {
        actorId: active.id,
        data: { coord: { ...target }, gambleId: gambleOpt.id, won, summary }
      });
    } else if (toTile.isBeastLair) {
      toTile.discoveryOutcome = 'beast_lair';
      next.beast.awakened = true;
      next.beast.awakenedOnRound = next.round;
      emitEvent(
        next,
        events,
        'beast_awakened',
        `${active.name} entered the Beast's Lair! ${next.beast.name} awakens!`,
        {
          actorId: active.id,
          data: {
            coord: { ...target },
            beastName: next.beast.name,
            introLine: content.beast.introLine
          }
        }
      );
      tryCompleteObjective(next, 'reach_beast_lair', active, content, events);
    } else {
      const hiddenHere = next.monsters.find((m) => m.hidden && sameCoord(m.position, target));
      if (hiddenHere) {
        hiddenHere.hidden = false;
        hiddenHere.noiseTarget = null;
        toTile.discoveryOutcome = 'monster';
        emitEvent(next, events, 'discovery', `${hiddenHere.name} ambushed ${active.name}!`, {
          actorId: active.id,
          data: { outcome: 'monster', monsterId: hiddenHere.id, monsterDefId: hiddenHere.defId, coord: { ...target } }
        });
      } else {
        resolveDiscovery(next, active, toTile.key, content, events);
      }
    }
  }

  // Phase 3 (Section 1): Boss stays in its lair until an explorer enters the 3-tile zone around it!
  if (
    next.chapterMode &&
    !next.beast.awakened &&
    next.beast.health > 0 &&
    manhattanDistance(active.position, next.beast.position) <= content.bosses.wakeRadius
  ) {
    next.beast.awakened = true;
    next.beast.awakenedOnRound = next.round;
    const lairTile = next.tiles[coordKey(next.beast.position)];
    if (lairTile && !lairTile.revealed) {
      lairTile.revealed = true;
      next.stats.tilesRevealed += 1;
    }
    emitEvent(
      next,
      events,
      'beast_awakened',
      `${next.beast.name} stirs as ${active.name} enters its territory!`,
      {
        actorId: next.beast.id,
        data: { coord: { ...next.beast.position }, beastName: next.beast.name }
      }
    );
  }
  // If Bone Abbot was hidden in shadows and explorer moves adjacent, spot it immediately
  if (
    next.beast.awakened &&
    next.beast.hiddenByShadow &&
    next.beast.health > 0 &&
    manhattanDistance(active.position, next.beast.position) <= 1
  ) {
    next.beast.hiddenByShadow = false;
    emitEvent(next, events, 'boss_reappeared', `${active.name} spotted ${next.beast.name} in the shadows!`, {
      actorId: next.beast.id,
      data: { coord: { ...next.beast.position } }
    });
  }

  return { ok: true, state: next, events };
}

/**
 * Phase 3 (Section 4 Scouting): Spend 1 Arc to reveal any unrevealed tile's terrain & structure (up to 6 tiles/chapter).
 * Scouted tiles stay revealed for the chapter and NEVER show or wake the boss.
 */
export function scoutTile(
  state: GameState,
  explorerId: string,
  coord: Coord,
  content: ContentBundle = loadContent()
): ActionResult {
  const next = cloneState(state);
  const events: GameEvent[] = [];
  if (next.status !== 'active') {
    return { ok: false, state: next, events, error: 'Game has already ended.' };
  }
  const active = getActiveExplorer(next);
  if (!active || active.id !== explorerId) {
    return { ok: false, state: next, events, error: 'It is not this explorer\'s turn.' };
  }
  const maxTiles = next.scoutingMax ?? content.bosses.scouting.maxTilesPerChapter;
  const used = next.scoutingUsed ?? 0;
  if (used >= maxTiles) {
    return { ok: false, state: next, events, error: `Scouting limit reached (${maxTiles}/${maxTiles}).` };
  }
  const cost = next.scoutingCost ?? content.bosses.scouting.arcCostPerTile;
  if (active.arcs < cost) {
    return { ok: false, state: next, events, error: `Not enough Arcs to scout (needs ${cost}).` };
  }
  const tile = next.tiles[coordKey(coord)];
  if (!tile) {
    return { ok: false, state: next, events, error: 'Tile is out of bounds.' };
  }
  if (tile.revealed) {
    return { ok: false, state: next, events, error: 'Tile is already revealed.' };
  }
  active.arcs -= cost;
  tile.revealed = true;
  tile.scouted = true;
  next.scoutingUsed = used + 1;
  next.stats.tilesRevealed += 1;
  emitEvent(
    next,
    events,
    'tile_scouted',
    `${active.name} scouted terrain (${next.scoutingUsed}/${maxTiles}).`,
    {
      actorId: active.id,
      data: { coord: { x: tile.x, y: tile.y }, scoutingUsed: next.scoutingUsed, scoutingMax: maxTiles }
    }
  );
  return { ok: true, state: next, events };
}

/** Moves an explorer step-by-step along a reachable cardinal path, halting if an unentered tile triggers discovery. */
export function moveExplorerAlongPath(
  state: GameState,
  explorerId: string,
  destination: Coord,
  content: ContentBundle = loadContent(),
  options?: { confirmGamble?: boolean }
): ActionResult {
  const active = getActiveExplorer(state);
  if (active && active.id === explorerId && content.stances.get(active.stance)?.blocksMove) {
    return { ok: false, state: cloneState(state), events: [], error: 'Brace stance prevents movement this turn.' };
  }
  if (active && active.id === explorerId && active.rootedThisTurn) {
    return { ok: false, state: cloneState(state), events: [], error: 'Rooted by Thorn Mother! Cannot move this turn.' };
  }
  const reachable = getReachableTiles(state, explorerId, content);
  const info = reachable.get(coordKey(destination));
  if (!info || info.path.length === 0) {
    return { ok: false, state: cloneState(state), events: [], error: 'Destination tile is not reachable.' };
  }

  let curState = state;
  const allEvents: GameEvent[] = [];
  for (const step of info.path) {
    const stepTile = curState.tiles[coordKey(step)];
    const wasUnentered = !stepTile?.entered;
    if (wasUnentered && stepTile?.gambleId && !options?.confirmGamble) {
      return {
        ok: false,
        state: curState,
        events: allEvents,
        error: 'Confirm gamble odds before entering this tile.'
      };
    }
    const res = moveExplorer(curState, explorerId, step, content, options);
    allEvents.push(...res.events);
    if (!res.ok) {
      return { ok: allEvents.length > 0, state: curState, events: allEvents, error: res.error };
    }
    curState = res.state;
    if (wasUnentered || curState.status !== 'active') break;
  }
  return { ok: true, state: curState, events: allEvents };
}

/** Returns the Market upgrade bonuses (+1 power or +1 range) applied to a card for an explorer. */
export function getCardUpgradeBonus(
  explorer: ExplorerState,
  cardId: string
): { powerBonus: number; rangeBonus: number } {
  const u = explorer.cardUpgrades?.[cardId];
  return {
    powerBonus: u?.powerBonus ?? 0,
    rangeBonus: u?.rangeBonus ?? 0
  };
}

/** Computes effective Bow Shot / Piercing Shot range (base + upgrade + Long Bow relic + Spore Field + Keen Eyes). */
export function getBowRange(
  state: GameState,
  explorer: ExplorerState,
  cardDef: CardDef,
  content: ContentBundle
): number {
  const tile = state.tiles[coordKey(explorer.position)];
  const highBonus = tile && tile.height >= content.config.highGroundLevel ? content.config.highGroundBowRangeBonus : 0;
  const relicBonus = getRelicPassiveBonus(explorer, 'bow_shot_bonus_range', content);
  const upg = getCardUpgradeBonus(explorer, cardDef.id);
  const sporeBonus = tile?.feature === 'spore_field' ? content.mapFeatures.sporeField.rangedBonus : 0;
  const keenBonus =
    state.activeModifierId === 'keen_eyes' ? (content.modifiers.get('keen_eyes')?.rangedBonus ?? 1) : 0;
  return cardDef.range + highBonus + relicBonus + upg.rangeBonus + sporeBonus + keenBonus;
}

/** Validates whether an explorer can legally build a Monument on `targetCoord`. */
export function canBuildMonument(
  state: GameState,
  explorer: ExplorerState,
  targetCoord: Coord,
  content: ContentBundle
): { ok: true } | { ok: false; reason: string } {
  if (countOwnedMonuments(state, explorer.id) >= content.config.maxMonumentsPerExplorer) {
    return { ok: false, reason: `Each explorer can own at most ${content.config.maxMonumentsPerExplorer} Monuments.` };
  }
  if (manhattanDistance(explorer.position, targetCoord) !== 1) {
    return { ok: false, reason: 'Monument must be built on an adjacent tile.' };
  }
  const fromTile = state.tiles[coordKey(explorer.position)];
  const targetTile = state.tiles[coordKey(targetCoord)];
  if (!fromTile || !targetTile) {
    return { ok: false, reason: 'Target tile is out of bounds.' };
  }
  if (!targetTile.revealed) {
    return { ok: false, reason: 'Monument target tile must be revealed.' };
  }
  if (Math.abs(targetTile.height - fromTile.height) > content.config.monumentMaxHeightDiff) {
    return { ok: false, reason: 'Monument tile cannot differ by more than 1 height level.' };
  }
  if (targetTile.isBeastLair) {
    return { ok: false, reason: 'Cannot build a Monument on the Beast\'s lair.' };
  }
  if (targetTile.monument) {
    return { ok: false, reason: 'That tile already holds a Monument.' };
  }
  if (targetTile.obstacle) {
    return { ok: false, reason: 'Cannot build a Monument on a tile with an obstacle.' };
  }
  if (isTileOccupiedByEnemy(state, targetCoord) || isTileOccupiedByExplorer(state, targetCoord)) {
    return { ok: false, reason: 'Cannot build a Monument on an occupied tile.' };
  }
  return { ok: true };
}

/** Phase C.1: Noise wakes hidden monsters within `noiseRadius` tiles and sends them toward the noise on their next move. */
function triggerNoiseAt(
  state: GameState,
  attacker: ExplorerState,
  sourceName: string,
  content: ContentBundle,
  events: GameEvent[]
): void {
  const origin = { ...attacker.position };
  const radius = content.config.noiseRadius;
  emitEvent(state, events, 'noise_created', `${attacker.name}'s ${sourceName} created noise!`, {
    actorId: attacker.id,
    data: { coord: origin, radius }
  });

  for (const mon of state.monsters) {
    if (!mon.hidden) continue;
    if (manhattanDistance(mon.position, origin) <= radius) {
      mon.hidden = false;
      mon.noiseTarget = { ...origin };
      const t = state.tiles[coordKey(mon.position)];
      if (t && !t.revealed) {
        t.revealed = true;
        state.stats.tilesRevealed += 1;
      }
      emitEvent(
        state,
        events,
        'monster_woke_by_noise',
        `${mon.name} heard the noise and began closing in!`,
        {
          actorId: mon.id,
          data: { monsterId: mon.id, coord: { ...mon.position }, noiseOrigin: origin }
        }
      );
    }
  }
}

/** Phase C.4 + Stage 4 + Phase 3 Ch. 5: Checks Hollow Beast 60% (<= 24 HP) and 30% (<= 12 HP) phases. */
function checkBeastPhases(state: GameState, content: ContentBundle, events: GameEvent[]): void {
  if (state.beast.health <= 0) return;
  if (state.chapterMode && state.beast.mechanic !== 'hollow_beast_phases') return;
  const bossDef = state.beast.bossId ? content.bosses.bosses.get(state.beast.bossId) : undefined;
  const p60 = bossDef?.phase60Threshold ?? content.beast.phase60Threshold;
  const p30 = bossDef?.phase30Threshold ?? content.beast.phase30Threshold;

  // Phase 60% (24 Health): telegraph cracks on 3 random tiles within 2 tiles of the Beast (crack at start of next round!)
  if (!state.beast.phase60Triggered && state.beast.health <= p60) {
    state.beast.phase60Triggered = true;
    const candidates = Object.values(state.tiles).filter(
      (t) =>
        !t.isCamp &&
        !t.cracked &&
        !isObstacleBlockingMovement(t, content) &&
        manhattanDistance(t, state.beast.position) <= content.beast.phase60Radius
    );
    const chosen = withRng(state, (r) => r.shuffle(candidates)).slice(0, content.beast.phase60CrackCount);
    const crackedCoords: Coord[] = [];
    for (const tile of chosen) {
      if (!tile.revealed) {
        tile.revealed = true;
        state.stats.tilesRevealed += 1;
      }
      crackedCoords.push({ x: tile.x, y: tile.y });
    }
    state.beast.telegraphedPhaseCoords = crackedCoords;
    emitEvent(state, events, 'beast_phase', content.beast.phase60Line, {
      actorId: state.beast.id,
      data: {
        phase: 60,
        beastName: state.beast.name,
        announcement: content.beast.phase60Line,
        crackedCoords,
        telegraphed: true
      }
    });
  }

  // Stage 4 (Section 9): Endgame Moment — once per run when Beast drops to <= 20 HP
  if (!state.beast.endgameTriggered && state.beast.health <= content.beast.endgameThreshold) {
    state.beast.endgameTriggered = true;
    emitEvent(state, events, 'beast_endgame', content.beast.endgameLine, {
      actorId: state.beast.id,
      data: {
        beastName: state.beast.name,
        line: content.beast.endgameLine,
        zoom: content.beast.endgameZoom,
        durationMs: content.beast.endgameDurationMs
      }
    });
  }

  // Phase 30% (12 Health): in chapterMode, cracks 3 more tiles (no small monsters!); in legacy mode, summons 1 small monster
  if (!state.beast.phase30Triggered && state.beast.health <= p30) {
    state.beast.phase30Triggered = true;
    if (state.chapterMode) {
      const candidates = Object.values(state.tiles).filter(
        (t) =>
          !t.isCamp &&
          !t.cracked &&
          !isObstacleBlockingMovement(t, content) &&
          manhattanDistance(t, state.beast.position) <= content.beast.phase30Radius
      );
      const chosen = withRng(state, (r) => r.shuffle(candidates)).slice(0, content.beast.phase60CrackCount);
      const crackedCoords = chosen.map((t) => ({ x: t.x, y: t.y }));
      state.beast.telegraphedPhaseCoords = [...(state.beast.telegraphedPhaseCoords ?? []), ...crackedCoords];
      emitEvent(state, events, 'beast_phase', content.beast.phase30Line, {
        actorId: state.beast.id,
        data: { phase: 30, telegraphedCracks: crackedCoords }
      });
      return;
    }
    const beastTile = state.tiles[coordKey(state.beast.position)];
    const summonBiome: BiomeId =
      beastTile && beastTile.biome !== 'camp' ? beastTile.biome : 'lava_depths';
    const biomeMonsters = content.lists.monsters.filter((m) => m.biomeId === summonBiome);
    const emptyNear = Object.values(state.tiles).filter(
      (t) =>
        !t.isCamp &&
        !t.monument &&
        !isObstacleBlockingMovement(t, content) &&
        manhattanDistance(t, state.beast.position) <= content.beast.phase30Radius &&
        !isTileOccupiedByEnemy(state, t) &&
        !isTileOccupiedByExplorer(state, t)
    );

    const summonedIds: string[] = [];
    let summonedName = '';
    let summonedCoord: Coord | null = null;
    const spawnTiles = withRng(state, (r) => r.shuffle(emptyNear)).slice(
      0,
      Math.max(0, Math.min(content.beast.phase30SummonCount, content.config.maxMonstersOnMap - state.monsters.length))
    );
    for (const st of spawnTiles) {
      if (biomeMonsters.length === 0) break;
      const monDef = withRng(state, (r) => r.pick(biomeMonsters));
      const summoned: MonsterState = {
        id: allocId(state, 'summon_mon'),
        defId: monDef.id,
        name: monDef.name,
        biomeId: monDef.biomeId,
        position: { x: st.x, y: st.y },
        health: monDef.maxHealth,
        maxHealth: monDef.maxHealth,
        attack: monDef.attack,
        damageTag: monDef.damageTag,
        slowedNextTurn: 0,
        hidden: false,
        noiseTarget: null,
        attackedByThisRound: []
      };
      if (!st.revealed) {
        st.revealed = true;
        state.stats.tilesRevealed += 1;
      }
      state.monsters.push(summoned);
      summonedIds.push(summoned.id);
      summonedName = summoned.name;
      summonedCoord = { x: st.x, y: st.y };
    }

    emitEvent(state, events, 'beast_phase', content.beast.phase30Line, {
      actorId: state.beast.id,
      data: {
        phase: 30,
        beastName: state.beast.name,
        announcement: content.beast.phase30Line,
        summonedMonsterIds: summonedIds,
        summonedName,
        coord: summonedCoord
      }
    });
  }
}

function dealDamageToEnemyTarget(
  state: GameState,
  attacker: ExplorerState,
  target: ActionTarget,
  amount: number,
  sourceName: string,
  content: ContentBundle,
  events: GameEvent[],
  allowFormation = true
): void {
  const formationEnabled = !state.isSinglePlayer && state.explorers.length > 1;
  // Phase 4.1 & 4.2: Weapon gear slot (+1 dmg) and Pet second ability Ember Fang (+1 dmg)
  const weaponBonus = attacker.weaponSlot ? content.config.weaponSlotDamageBonus : 0;
  const petDmgBonus =
    state.pet && !state.pet.knockedOut && state.pet.ownerId === attacker.id && state.pet.secondAbilityUnlocked
      ? (content.pet.secondAbility.bonusAttackDamage ?? 0)
      : 0;
  const effectiveAmount = amount + weaponBonus + petDmgBonus;

  if (target.targetNest) {
    if (!state.monsterNest || state.monsterNest.destroyed) return;
    state.monsterNest.health = Math.max(0, state.monsterNest.health - effectiveAmount);
    emitEvent(
      state,
      events,
      'nest_damaged',
      `${attacker.name} dealt ${effectiveAmount} damage to Monster Nest (${state.monsterNest.health}/${state.monsterNest.maxHealth} HP).`,
      {
        actorId: attacker.id,
        data: { damage: effectiveAmount, remainingHealth: state.monsterNest.health, coord: { ...state.monsterNest.position } }
      }
    );
    if (state.monsterNest.health === 0) {
      state.monsterNest.destroyed = true;
      const nt = state.tiles[coordKey(state.monsterNest.position)];
      if (nt) nt.featureUsed = true;
      emitEvent(state, events, 'nest_destroyed', `${attacker.name} destroyed the Monster Nest! No more spawns.`, {
        actorId: attacker.id,
        data: { coord: { ...state.monsterNest.position } }
      });
    }
    return;
  }

  if (target.targetBeast) {
    // Formation check on Beast (multiplayer only)
    let totalDamage = effectiveAmount;
    let formationBonus = 0;
    const hadOtherAttacker = state.beast.attackedByThisRound.some((id) => id !== attacker.id);
    if (formationEnabled && !state.beast.attackedByThisRound.includes(attacker.id)) {
      state.beast.attackedByThisRound.push(attacker.id);
    }
    if (formationEnabled && allowFormation && hadOtherAttacker) {
      formationBonus = content.config.formationBonusDamage;
      totalDamage += formationBonus;
      emitEvent(state, events, 'formation_bonus', `Formation +${formationBonus} against ${state.beast.name}!`, {
        actorId: attacker.id,
        data: { targetBeast: true, bonus: formationBonus, coord: { ...state.beast.position } }
      });
    }

    // Consume Exposed bonus (+1 damage after a Stagger Break!)
    const exposedBonus = state.chapterMode && (state.beast.exposedBonusDamage ?? 0) > 0
      ? (state.beast.exposedBonusDamage ?? 0)
      : 0;
    if (exposedBonus > 0) {
      totalDamage += exposedBonus;
      state.beast.exposedBonusDamage = 0;
    }

    state.beast.health = Math.max(0, state.beast.health - totalDamage);
    emitEvent(state, events, 'beast_damaged', `${attacker.name} dealt ${totalDamage} damage to ${state.beast.name} (${sourceName}).`, {
      actorId: attacker.id,
      data: { damage: totalDamage, formationBonus, exposedBonus, remainingHealth: state.beast.health, coord: { ...state.beast.position } }
    });
    // Phase 3G: Real Stagger Gauge (replaces infinite 3+ dmg stunlock)!
    // Filling the boss's Stagger Gauge interrupts its active telegraph, skips its move next round,
    // exposes it (+1 next hit), grants +1 Arc, and raises the next threshold by +2.
    if (state.chapterMode && state.beast.health > 0 && totalDamage > 0) {
      const thresh = state.beast.staggerThreshold ?? 6;
      const nextProg = (state.beast.staggerProgress ?? 0) + totalDamage;
      if (nextProg >= thresh) {
        state.beast.staggerProgress = 0;
        state.beast.staggerThreshold = thresh + 2;
        state.beast.staggered = true;
        state.beast.exposedBonusDamage = 1;
        // Interrupt any active boss telegraph!
        const interrupted = Boolean(state.beast.telegraphedTarget || (state.beast.telegraphedZone && state.beast.telegraphedZone.length > 0));
        state.beast.telegraphedTarget = null;
        state.beast.telegraphedTargetKind = null;
        state.beast.telegraphedDamage = 0;
        state.beast.telegraphedLine = [];
        state.beast.telegraphedZone = [];
        state.beast.telegraphedPatternName = null;
        state.beast.telegraphedStoppedByWall = false;
        // Reward Stagger Break with +1 Arc (capped at 5 in chapter combat)
        if (attacker.arcs < 5) {
          attacker.arcs += 1;
          state.stats.arcsEarnedTotal += 1;
        }
        emitEvent(state, events, 'boss_staggered', `${state.beast.name} staggered.`, {
          actorId: attacker.id,
          data: {
            bossName: state.beast.name,
            damage: totalDamage,
            interrupted,
            arcBonus: 1,
            nextThreshold: state.beast.staggerThreshold,
            coord: { ...state.beast.position }
          }
        });
      } else {
        state.beast.staggerProgress = nextProg;
      }
    }
    if (state.chapterMode && totalDamage > 0) {
      tryCompleteObjective(state, 'defeat_small_monster', attacker, content, events);
    }
    if (state.beast.health === 0) {
      state.beast.defeatedAtPosition = { ...state.beast.position };
      state.beast.telegraphedTarget = null;
      state.beast.telegraphedDamage = 0;
      state.beast.telegraphedPhaseCoords = [];
      const defeatTile = state.tiles[coordKey(state.beast.position)];
      if (defeatTile) {
        defeatTile.crackedSealMark = true;
      }
      // Boss NEVER drops Arcs!
      emitEvent(state, events, 'boss_defeated_seal', `A cracked seal marks where ${state.beast.name} fell.`, {
        actorId: state.beast.id,
        data: { coord: { ...state.beast.position }, bossName: state.beast.name, chapter: state.chapter ?? 5 }
      });
      emitEvent(state, events, 'beast_defeated', `${attacker.name} slew ${state.beast.name}!`, {
        actorId: attacker.id,
        data: { coord: { ...state.beast.position }, bossName: state.beast.name, chapter: state.chapter ?? 5 }
      });
      checkWinOrLoss(state, events);
    } else {
      checkBeastPhases(state, content, events);
    }
    return;
  }

  if (target.monsterId) {
    const idx = state.monsters.findIndex((m) => m.id === target.monsterId && !m.hidden);
    if (idx < 0) return;
    const monster = state.monsters[idx];

    if (state.stats.firstMonsterFightRound === null) {
      state.stats.firstMonsterFightRound = state.round;
    }

    // Phase C.2: Formation (multiplayer only: +1 damage when 2 explorers attack the same monster in the same round)
    let totalDamage = effectiveAmount;
    let formationBonus = 0;
    const hadOtherAttacker = monster.attackedByThisRound.some((id) => id !== attacker.id);
    if (formationEnabled && !monster.attackedByThisRound.includes(attacker.id)) {
      monster.attackedByThisRound.push(attacker.id);
    }
    if (formationEnabled && allowFormation && hadOtherAttacker) {
      formationBonus = content.config.formationBonusDamage;
      totalDamage += formationBonus;
      emitEvent(state, events, 'formation_bonus', `Formation +${formationBonus} against ${monster.name}!`, {
        actorId: attacker.id,
        data: { monsterId: monster.id, bonus: formationBonus, coord: { ...monster.position } }
      });
    }

    monster.health = Math.max(0, monster.health - totalDamage);
    emitEvent(state, events, 'monster_damaged', `${attacker.name} dealt ${totalDamage} damage to ${monster.name} (${sourceName}).`, {
      actorId: attacker.id,
      data: {
        monsterId: monster.id,
        damage: totalDamage,
        formationBonus,
        remainingHealth: monster.health,
        coord: { ...monster.position }
      }
    });
    if (monster.health === 0) {
      state.monsters.splice(idx, 1);
      state.stats.monstersDefeated += 1;
      let droppedArcs = 0;
      if (
        !state.chapterMode &&
        content.config.monsterArcDropAmount > 0 &&
        withRng(state, (r) => r.next()) < content.config.monsterArcDropChance
      ) {
        droppedArcs = addArcs(state, attacker, content.config.monsterArcDropAmount, content, false);
        state.stats.arcsEarnedFromDrops += droppedArcs;
      }
      const dropText = droppedArcs > 0 ? ` (+${droppedArcs} Arc)` : '';
      emitEvent(state, events, 'monster_defeated', `${attacker.name} defeated ${monster.name}!${dropText}`, {
        actorId: attacker.id,
        data: {
          monsterId: monster.id,
          monsterDefId: monster.defId,
          arcDrop: droppedArcs,
          coord: { ...monster.position },
          spawnedOnRound: monster.spawnedOnRound ?? 1
        }
      });
      tryCompleteObjective(state, 'defeat_small_monster', attacker, content, events);
      // Phase 3.5: Legacy mode spawns replacement monster; chapterMode has fixed per-chapter monster counts!
      if (!state.chapterMode) {
        spawnReplacementMonster(state, attacker.position, content);
      }
    }
  }
}

function tryPushEnemyBack(
  state: GameState,
  attacker: ExplorerState,
  target: ActionTarget,
  content: ContentBundle,
  events: GameEvent[]
): void {
  const attackerPos = attacker.position;
  const pushFrom = target.targetBeast
    ? state.beast.health > 0
      ? state.beast.position
      : null
    : state.monsters.find((m) => m.id === target.monsterId && !m.hidden)?.position ?? null;
  if (!pushFrom) return;

  const dx = Math.sign(pushFrom.x - attackerPos.x);
  const dy = Math.sign(pushFrom.y - attackerPos.y);
  if (Math.abs(dx) + Math.abs(dy) !== 1) return;

  const dest: Coord = { x: pushFrom.x + dx, y: pushFrom.y + dy };
  const fromTile = state.tiles[coordKey(pushFrom)];
  const destTile = state.tiles[coordKey(dest)];
  if (!fromTile) return;

  // Phase 3G: Wall Slam! Pushing an enemy into a stone wall edge or map dropoff deals +2 bonus damage (+2 Stagger on boss)!
  const hitWallOrEdge =
    !destTile ||
    hasWallBetweenTiles(fromTile, destTile) ||
    isObstacleBlockingMovement(destTile, content);

  if (hitWallOrEdge) {
    if (state.chapterMode) {
      emitEvent(state, events, 'wall_slam', `Wall Slam! +2 bonus damage!`, {
        actorId: attacker.id,
        data: { coord: { ...pushFrom }, damage: 2, targetBeast: Boolean(target.targetBeast), monsterId: target.monsterId }
      });
      if (target.targetBeast && state.beast.health > 0) {
        state.beast.staggerProgress = (state.beast.staggerProgress ?? 0) + 2;
      }
      dealDamageToEnemyTarget(state, attacker, target, 2, 'Wall Slam', content, events, false);
    }
    return;
  }

  if (isTileOccupiedByEnemy(state, dest) || isTileOccupiedByExplorer(state, dest)) return;
  if (!canStepBetweenTiles(fromTile, destTile, content).ok) return;

  if (target.targetBeast) {
    state.beast.position = dest;
    emitEvent(state, events, 'beast_pushed', `${state.beast.name} was pushed back 1 tile!`, { data: { to: dest } });
  } else if (target.monsterId) {
    const mon = state.monsters.find((m) => m.id === target.monsterId);
    if (mon) {
      mon.position = dest;
      emitEvent(state, events, 'monster_pushed', `${mon.name} was pushed back 1 tile!`, {
        actorId: mon.id,
        data: { to: dest }
      });
    }
  }
}

function isValidEnemyTarget(
  state: GameState,
  explorer: ExplorerState,
  cardDef: CardDef,
  target: ActionTarget | undefined,
  content: ContentBundle
): { ok: true } | { ok: false; error: string } {
  if (!target || (!target.targetBeast && !target.monsterId && !target.targetNest)) {
    return { ok: false, error: 'Select a valid enemy target.' };
  }
  let targetPos: Coord | null = null;
  if (target.targetNest) {
    if (!state.monsterNest || state.monsterNest.destroyed) {
      return { ok: false, error: 'Monster Nest is already destroyed.' };
    }
    const nt = state.tiles[coordKey(state.monsterNest.position)];
    if (!nt?.revealed) {
      return { ok: false, error: 'Monster Nest is not yet revealed.' };
    }
    targetPos = state.monsterNest.position;
  } else if (target.targetBeast) {
    if (!state.beast.awakened || state.beast.health <= 0) {
      return { ok: false, error: 'The Beast is not awakened.' };
    }
    targetPos = state.beast.position;
  } else if (target.monsterId) {
    const mon = state.monsters.find((m) => m.id === target.monsterId && !m.hidden);
    if (!mon) return { ok: false, error: 'Target monster not found.' };
    targetPos = mon.position;
  }
  if (!targetPos) return { ok: false, error: 'Invalid target.' };

  const upg = getCardUpgradeBonus(explorer, cardDef.id);
  const keenBonus =
    state.activeModifierId === 'keen_eyes' ? (content.modifiers.get('keen_eyes')?.rangedBonus ?? 1) : 0;
  const standTile = state.tiles[coordKey(explorer.position)];
  const sporeRangedBonus =
    standTile?.feature === 'spore_field' ? content.mapFeatures.sporeField.rangedBonus : 0;

  if (cardDef.targeting === 'reach_line') {
    const effectiveRange = cardDef.range + upg.rangeBonus + keenBonus;
    const okLine = sameCoord(explorer.position, targetPos) || isInStraightLine(explorer.position, targetPos, effectiveRange);
    if (!okLine) {
      return { ok: false, error: `Target must be in a straight line within ${effectiveRange} tiles.` };
    }
    const los = inspectLineOfSight(state, explorer.position, targetPos, 'reach', content);
    if (!los.ok) return { ok: false, error: los.reason };
    return { ok: true };
  }

  if (cardDef.targeting === 'line_enemy') {
    const effectiveRange = cardDef.effect.isBowShot
      ? getBowRange(state, explorer, cardDef, content)
      : cardDef.range + upg.rangeBonus + sporeRangedBonus + keenBonus;
    const okLine = sameCoord(explorer.position, targetPos) || isInStraightLine(explorer.position, targetPos, effectiveRange);
    if (!okLine) {
      return { ok: false, error: `Target must be in a straight line within ${effectiveRange} tiles.` };
    }
    const los = hasBowLineOfSight(state, explorer.position, targetPos, content);
    if (!los.ok) return { ok: false, error: los.reason };
    return { ok: true };
  }

  const effectiveRange = cardDef.range + upg.rangeBonus;
  const dist = manhattanDistance(explorer.position, targetPos);
  if (dist > effectiveRange) {
    return { ok: false, error: `No target in range (max ${effectiveRange}).` };
  }
  // Phase 3F (Section 3): Melee attacks reach ONLY across an open edge (walls block melee!)
  if (dist === 1) {
    const expTile = state.tiles[coordKey(explorer.position)];
    const tgtTile = state.tiles[coordKey(targetPos)];
    if (expTile && tgtTile && hasWallBetweenTiles(expTile, tgtTile)) {
      return { ok: false, error: 'A stone wall blocks melee attacks across that edge.' };
    }
  } else if (dist > 1) {
    const los = inspectEnemyAttackLine(state, explorer.position, targetPos, effectiveRange, content);
    if (!los.ok) {
      return { ok: false, error: 'A stone wall blocks that attack.' };
    }
  }
  return { ok: true };
}

/** Plays a card from the active explorer's hand if affordable and legally targeted. */
export function playCard(
  state: GameState,
  explorerId: string,
  cardInstanceId: string,
  target?: ActionTarget,
  content: ContentBundle = loadContent()
): ActionResult {
  const next = cloneState(state);
  const events: GameEvent[] = [];
  if (next.status !== 'active') {
    return { ok: false, state: next, events, error: 'Game has already ended.' };
  }
  const active = getActiveExplorer(next);
  if (!active || active.id !== explorerId) {
    return { ok: false, state: next, events, error: 'It is not this explorer\'s turn.' };
  }
  if (active.knockedOut) {
    return { ok: false, state: next, events, error: 'Knocked-out explorers cannot play cards.' };
  }

  const handIdx = active.hand.findIndex((c) => c.instanceId === cardInstanceId);
  if (handIdx < 0) {
    return { ok: false, state: next, events, error: 'Card not found in hand.' };
  }
  const cardInst = active.hand[handIdx];
  const cardDef = content.cards.get(cardInst.cardId);
  if (!cardDef) {
    return { ok: false, state: next, events, error: `Unknown card definition: ${cardInst.cardId}` };
  }
  const stanceDef = content.stances.get(active.stance);
  const isAttackCard = Boolean(
    cardDef.effect.damage ||
      cardDef.effect.aoeAdjacent ||
      cardDef.targeting === 'adjacent_enemy' ||
      cardDef.targeting === 'reach_line' ||
      cardDef.targeting === 'line_enemy' ||
      cardDef.targeting === 'all_adjacent_enemies'
  );
  if (stanceDef?.blocksAttack && isAttackCard) {
    return { ok: false, state: next, events, error: 'Sprint stance prevents attacks this turn.' };
  }
  if (active.arcs < cardDef.arcCost) {
    return {
      ok: false,
      state: next,
      events,
      error: `Not enough Arcs (needs ${cardDef.arcCost}, have ${active.arcs}).`
    };
  }

  let healTargetExplorer: ExplorerState | undefined;
  let monumentCoord: Coord | undefined;
  let aoeEnemyTargets: ActionTarget[] = [];

  if (cardDef.targeting === 'self') {
    if (cardDef.effect.heal) {
      healTargetExplorer = active;
    }
  } else if (cardDef.targeting === 'all_adjacent_enemies') {
    const activeTile = next.tiles[coordKey(active.position)];
    const openAdj = (pos: Coord) => {
      const d = manhattanDistance(active.position, pos);
      if (d > cardDef.range) return false;
      if (d === 1 && activeTile) {
        const tt = next.tiles[coordKey(pos)];
        if (tt && hasWallBetweenTiles(activeTile, tt)) return false;
      }
      return true;
    };
    if (
      next.beast.awakened &&
      next.beast.health > 0 &&
      openAdj(next.beast.position)
    ) {
      aoeEnemyTargets.push({ targetBeast: true });
    }
    for (const m of next.monsters) {
      if (!m.hidden && openAdj(m.position)) {
        aoeEnemyTargets.push({ monsterId: m.id });
      }
    }
    if (aoeEnemyTargets.length === 0) {
      return { ok: false, state: next, events, error: `No adjacent enemies in range for ${cardDef.name}.` };
    }
  } else if (cardDef.targeting === 'adjacent_enemy' || cardDef.targeting === 'reach_line' || cardDef.targeting === 'line_enemy') {
    const check = isValidEnemyTarget(next, active, cardDef, target, content);
    if (!check.ok) return { ok: false, state: next, events, error: check.error };
  } else if (cardDef.targeting === 'self_or_adjacent_ally' || cardDef.targeting === 'adjacent_ally') {
    const targetId = target?.explorerId ?? (cardDef.targeting === 'self_or_adjacent_ally' ? active.id : undefined);
    if (!targetId) {
      return { ok: false, state: next, events, error: 'Select an adjacent explorer to heal.' };
    }
    if (cardDef.targeting === 'adjacent_ally' && targetId === active.id) {
      return { ok: false, state: next, events, error: `${cardDef.name} must target another adjacent explorer.` };
    }
    const ally = next.explorers.find((e) => e.id === targetId);
    if (!ally) return { ok: false, state: next, events, error: 'Target explorer not found.' };
    if (manhattanDistance(active.position, ally.position) > cardDef.range) {
      return { ok: false, state: next, events, error: 'Target explorer is not adjacent.' };
    }
    healTargetExplorer = ally;
  } else if (cardDef.targeting === 'adjacent_tile' && cardDef.effect.buildMonument) {
    if (!target?.coord) {
      return { ok: false, state: next, events, error: 'Select an adjacent tile to build a Monument.' };
    }
    const monCheck = canBuildMonument(next, active, target.coord, content);
    if (!monCheck.ok) return { ok: false, state: next, events, error: monCheck.reason };
    monumentCoord = target.coord;
  }

  active.arcs -= cardDef.arcCost;
  // Phase 3G: In Chapter Mode, every played card enters Discard (no infinite card spamming in one turn!).
  if (next.chapterMode || !cardDef.reusable) {
    active.hand.splice(handIdx, 1);
    active.discard.push(cardInst);
  }
  next.stats.cardsPlayed += 1;

  emitEvent(next, events, 'card_played', `${active.name} played ${cardDef.name}.`, {
    actorId: active.id,
    data: { cardId: cardDef.id, arcCost: cardDef.arcCost, reusable: cardDef.reusable }
  });

  // Phase C.1: Noise check for loud combat cards
  if (cardDef.createsNoise) {
    triggerNoiseAt(next, active, cardDef.name, content, events);
  }

  const eff = cardDef.effect;
  const upg = getCardUpgradeBonus(active, cardDef.id);

  if (cardDef.category === 'earned' && eff.passive) {
    drawCardsInternal(next, active, 1, content, events);
    return { ok: true, state: next, events };
  }

  if (eff.aoeAdjacent && eff.damage) {
    for (const enemyTarget of aoeEnemyTargets) {
      if (next.status !== 'active') break;
      dealDamageToEnemyTarget(next, active, enemyTarget, eff.damage + upg.powerBonus, cardDef.name, content, events, true);
    }
  } else if (eff.damage && target) {
    const hits = eff.hits ?? 1;
    const heavyBonus =
      cardDef.id === 'heavy_strike' ? getRelicPassiveBonus(active, 'heavy_strike_bonus_damage', content) : 0;
    const bowMarkBonus = eff.isBowShot && active.nextBowShotBonusDamage > 0 ? active.nextBowShotBonusDamage : 0;
    if (bowMarkBonus > 0) {
      active.nextBowShotBonusDamage = 0;
    }
    const perHitDamage = eff.damage + heavyBonus + bowMarkBonus + upg.powerBonus;

    for (let h = 0; h < hits; h++) {
      if (next.status !== 'active') break;
      if (target.monsterId && !next.monsters.some((m) => m.id === target.monsterId && !m.hidden)) break;
      dealDamageToEnemyTarget(next, active, target, perHitDamage, cardDef.name, content, events, h === 0);
    }

    const appliesChapterPush =
      next.chapterMode && (cardDef.id === 'shield_bash' || cardDef.id === 'heavy_strike');
    if ((eff.knockback || appliesChapterPush) && next.status === 'active') {
      tryPushEnemyBack(next, active, target, content, events);
    }
  }

  if (eff.slowTargetNextTurn && target) {
    if (target.targetBeast && next.beast.awakened && next.beast.health > 0) {
      next.beast.slowedNextTurn += eff.slowTargetNextTurn;
    } else if (target.monsterId) {
      const mon = next.monsters.find((m) => m.id === target.monsterId && !m.hidden);
      if (mon) mon.slowedNextTurn += eff.slowTargetNextTurn;
    }
  }

  if (eff.nextBowShotBonusDamage) {
    active.nextBowShotBonusDamage += eff.nextBowShotBonusDamage;
  }

  if (eff.shield) {
    const cloakBonus = cardDef.id === 'shield' ? getRelicPassiveBonus(active, 'shield_bonus', content) : 0;
    const shieldUpg = !eff.damage ? upg.powerBonus : 0;
    active.shield = Math.max(active.shield, eff.shield + cloakBonus + shieldUpg);
  }

  if (eff.pushImmune) {
    active.pushImmuneThisTurn = true;
  }

  if (eff.revealRadius) {
    revealTerrainAround(next, active.position, active.id, content, events, eff.revealRadius);
  }

  if (eff.heal && healTargetExplorer) {
    if (healTargetExplorer.knockedOut) {
      if (eff.canRevive) {
        healTargetExplorer.knockedOut = false;
        healTargetExplorer.health = content.config.reviveHealth;
        next.stats.revives += 1;
        emitEvent(
          next,
          events,
          'explorer_revived',
          `${active.name} revived ${healTargetExplorer.name} to ${content.config.reviveHealth} Health!`,
          { actorId: active.id, data: { targetExplorerId: healTargetExplorer.id, health: healTargetExplorer.health } }
        );
        tryCompleteObjective(next, 'revive_explorer', active, content, events);
      }
    } else {
      const pouchBonus = cardDef.id === 'heal' ? getRelicPassiveBonus(active, 'heal_bonus', content) : 0;
      const healUpg = !eff.damage && !eff.shield ? upg.powerBonus : 0;
      healExplorerHealth(healTargetExplorer, eff.heal + pouchBonus + healUpg);
      // Phase 4.1: Mend also revives or heals the explorer's companion pet!
      if (cardDef.id === 'mend' && next.pet && next.pet.ownerId === active.id) {
        if (next.pet.knockedOut) {
          next.pet.knockedOut = false;
          next.pet.health = content.pet.reviveHealthOnMend;
          emitEvent(next, events, 'pet_revived', `${active.name} revived ${next.pet.name} with Mend!`, {
            actorId: active.id
          });
        } else {
          next.pet.health = Math.min(next.pet.maxHealth, next.pet.health + eff.heal);
        }
      }
    }
  }

  // Phase 1.6: Nature's Grace also deals 1 damage to an adjacent visible enemy (if one is adjacent)
  if (eff.bonusAdjacentDamage && next.status === 'active') {
    const adjMonster = next.monsters
      .filter((m) => !m.hidden && manhattanDistance(active.position, m.position) <= 1)
      .sort((a, b) => a.health - b.health)[0];
    if (adjMonster) {
      dealDamageToEnemyTarget(next, active, { monsterId: adjMonster.id }, eff.bonusAdjacentDamage, cardDef.name, content, events, true);
    } else if (
      next.beast.awakened &&
      next.beast.health > 0 &&
      manhattanDistance(active.position, next.beast.position) <= 1
    ) {
      dealDamageToEnemyTarget(next, active, { targetBeast: true }, eff.bonusAdjacentDamage, cardDef.name, content, events, true);
    }
  }

  if (eff.speedBonus) {
    active.tempSpeedBonusThisTurn += eff.speedBonus;
    active.speedRemaining += eff.speedBonus;
  }

  if (eff.draw) {
    drawCardsInternal(next, active, eff.draw, content, events);
  }

  if (eff.buildMonument && monumentCoord) {
    const t = next.tiles[coordKey(monumentCoord)];
    const monument: MonumentState = {
      id: allocId(next, 'monument'),
      ownerId: active.id,
      ownerName: active.name,
      accentColor: active.accentColor,
      position: { ...monumentCoord }
    };
    t.monument = monument;
    next.stats.monumentsBuilt += 1;
    emitEvent(next, events, 'monument_built', `${active.name} built a Monument!`, {
      actorId: active.id,
      data: { monumentId: monument.id, coord: { ...monumentCoord } }
    });
  }

  return { ok: true, state: next, events };
}

/** One free Basic Strike per turn (1 damage to an adjacent monster or the Beast; no card or Arcs needed). */
export function basicStrike(
  state: GameState,
  explorerId: string,
  target: ActionTarget,
  content: ContentBundle = loadContent()
): ActionResult {
  const next = cloneState(state);
  const events: GameEvent[] = [];
  if (next.status !== 'active') {
    return { ok: false, state: next, events, error: 'Game has already ended.' };
  }
  const active = getActiveExplorer(next);
  if (!active || active.id !== explorerId) {
    return { ok: false, state: next, events, error: 'It is not this explorer\'s turn.' };
  }
  if (active.knockedOut) {
    return { ok: false, state: next, events, error: 'Knocked-out explorers cannot strike.' };
  }
  if (active.usedBasicStrikeThisTurn) {
    return { ok: false, state: next, events, error: 'Basic Strike has already been used this turn.' };
  }
  if (content.stances.get(active.stance)?.blocksAttack) {
    return { ok: false, state: next, events, error: 'Sprint stance prevents attacks this turn.' };
  }

  const pseudoCard: CardDef = {
    id: 'basic_strike',
    name: 'Basic Strike',
    category: 'reusable',
    reusable: true,
    arcCost: 0,
    targeting: 'adjacent_enemy',
    range: content.config.basicStrikeRange,
    effect: { damage: content.config.basicStrikeDamage },
    description: ''
  };
  const check = isValidEnemyTarget(next, active, pseudoCard, target, content);
  if (!check.ok) return { ok: false, state: next, events, error: check.error };

  active.usedBasicStrikeThisTurn = true;
  const basicUpg = getCardUpgradeBonus(active, 'basic_strike');
  // Phase 1.7: Hunter's Mark (+2 damage) works on Basic Attack too so Kestrel always has a solo damage option
  const markBonus = active.nextBowShotBonusDamage > 0 ? active.nextBowShotBonusDamage : 0;
  if (markBonus > 0) active.nextBowShotBonusDamage = 0;
  emitEvent(next, events, 'basic_strike', `${active.name} used Basic Attack.`, { actorId: active.id });
  dealDamageToEnemyTarget(
    next,
    active,
    target,
    content.config.basicStrikeDamage + markBonus + basicUpg.powerBonus,
    'Basic Attack',
    content,
    events,
    true
  );

  return { ok: true, state: next, events };
}

/** Stage 2 (Section 4): Upgrade any owned card once per run at the Market for 3 Arcs (+1 power or +1 range). */
export function upgradeCardAtMarket(
  state: GameState,
  explorerId: string,
  cardId: string,
  upgradeKind: 'power' | 'range',
  content: ContentBundle = loadContent()
): ActionResult {
  const next = cloneState(state);
  const events: GameEvent[] = [];
  if (next.status !== 'active') return { ok: false, state: next, events, error: 'Game has already ended.' };
  const active = getActiveExplorer(next);
  if (!active || active.id !== explorerId) return { ok: false, state: next, events, error: "It is not this explorer's turn." };
  if (active.knockedOut) return { ok: false, state: next, events, error: 'Knocked-out explorers cannot upgrade cards.' };
  if (!sameCoord(active.position, next.marketPosition)) {
    return { ok: false, state: next, events, error: 'Stand on the Market tile to upgrade cards.' };
  }

  const def = content.explorers.get(active.id);
  const ownsCard =
    cardId === 'basic_strike' ||
    Boolean(def?.reusableCardIds.includes(cardId)) ||
    active.earnedCardIds.includes(cardId);
  if (!ownsCard) {
    return { ok: false, state: next, events, error: 'You do not own that card.' };
  }
  if (active.cardUpgrades[cardId]) {
    return { ok: false, state: next, events, error: 'That card has already been upgraded this run.' };
  }

  const cost = content.structures.marketUpgradeCost;
  if (active.arcs < cost) {
    return { ok: false, state: next, events, error: `Not enough Arcs (needs ${cost}, have ${active.arcs}).` };
  }

  const cardDef = cardId === 'basic_strike' ? null : content.cards.get(cardId);
  const baseRange = cardId === 'basic_strike' ? content.config.basicStrikeRange : (cardDef?.range ?? 0);
  if (upgradeKind === 'range' && baseRange <= 0) {
    return { ok: false, state: next, events, error: 'Self-targeted cards cannot gain +1 range.' };
  }

  active.arcs -= cost;
  active.cardUpgrades[cardId] = {
    powerBonus: upgradeKind === 'power' ? 1 : 0,
    rangeBonus: upgradeKind === 'range' ? 1 : 0
  };
  next.stats.marketUpgrades += 1;

  const cardName = cardId === 'basic_strike' ? 'Basic Attack' : (cardDef?.name ?? cardId);
  const label = upgradeKind === 'power' ? '+1 Power' : '+1 Range';
  emitEvent(next, events, 'card_upgraded', `${active.name} upgraded ${cardName} (${label})!`, {
    actorId: active.id,
    data: { cardId, upgradeKind, coord: { ...active.position } }
  });
  return { ok: true, state: next, events };
}

/** Stage 2 (Section 4): Healing Spring — heal 4 Health for 2 Arcs, once per turn. */
export function useHealingSpring(
  state: GameState,
  explorerId: string,
  content: ContentBundle = loadContent()
): ActionResult {
  const next = cloneState(state);
  const events: GameEvent[] = [];
  if (next.status !== 'active') return { ok: false, state: next, events, error: 'Game has already ended.' };
  const active = getActiveExplorer(next);
  if (!active || active.id !== explorerId) return { ok: false, state: next, events, error: "It is not this explorer's turn." };
  if (active.knockedOut) return { ok: false, state: next, events, error: 'Knocked-out explorers cannot use the Healing Spring.' };
  if (!sameCoord(active.position, next.healingSpringPosition)) {
    return { ok: false, state: next, events, error: 'Stand on the Healing Spring to drink from it.' };
  }
  if (active.usedSpringThisTurn) {
    return { ok: false, state: next, events, error: 'Healing Spring already used this turn.' };
  }
  const cost = content.structures.healingSpringArcCost;
  if (active.arcs < cost) {
    return { ok: false, state: next, events, error: `Not enough Arcs (needs ${cost}, have ${active.arcs}).` };
  }

  active.arcs -= cost;
  active.usedSpringThisTurn = true;
  const healed = healExplorerHealth(active, content.structures.healingSpringHealAmount);
  next.stats.healingSpringUses += 1;
  emitEvent(next, events, 'healing_spring_used', `${active.name} drank from the Healing Spring (+${healed} Health).`, {
    actorId: active.id,
    data: { healed, arcCost: cost, coord: { ...active.position } }
  });
  return { ok: true, state: next, events };
}

/** Stage 2 (Section 4): Pet Den — adopt one companion pet for 4 Arcs (1 pet per run). */
export function adoptPetAtDen(
  state: GameState,
  explorerId: string,
  content: ContentBundle = loadContent()
): ActionResult {
  const next = cloneState(state);
  const events: GameEvent[] = [];
  if (next.status !== 'active') return { ok: false, state: next, events, error: 'Game has already ended.' };
  const active = getActiveExplorer(next);
  if (!active || active.id !== explorerId) return { ok: false, state: next, events, error: "It is not this explorer's turn." };
  if (active.knockedOut) return { ok: false, state: next, events, error: 'Knocked-out explorers cannot adopt a pet.' };
  if (!sameCoord(active.position, next.petDenPosition)) {
    return { ok: false, state: next, events, error: 'Stand on the Pet Den tile to adopt a pet.' };
  }
  if (next.pet !== null) {
    return { ok: false, state: next, events, error: 'Only one companion pet can join per run.' };
  }
  const cost = content.structures.petDenArcCost;
  if (active.arcs < cost) {
    return { ok: false, state: next, events, error: `Not enough Arcs (needs ${cost}, have ${active.arcs}).` };
  }

  active.arcs -= cost;
  grantPetToExplorer(next, active, content, events, 'Pet Den');
  next.stats.petDenUses += 1;
  emitEvent(next, events, 'pet_den_used', `${active.name} adopted ${content.pet.name} at the Pet Den!`, {
    actorId: active.id,
    data: { arcCost: cost, coord: { ...active.position } }
  });
  return { ok: true, state: next, events };
}

/** Stage 2 (Section 4): Watchtower — reveals every tile within 3 tiles for the rest of the run. */
export function activateWatchtower(
  state: GameState,
  explorerId: string,
  content: ContentBundle = loadContent()
): ActionResult {
  const next = cloneState(state);
  const events: GameEvent[] = [];
  if (next.status !== 'active') return { ok: false, state: next, events, error: 'Game has already ended.' };
  const active = getActiveExplorer(next);
  if (!active || active.id !== explorerId) return { ok: false, state: next, events, error: "It is not this explorer's turn." };
  if (!sameCoord(active.position, next.watchtowerPosition)) {
    return { ok: false, state: next, events, error: 'Stand on the Watchtower tile to survey the Hollow.' };
  }
  if (next.activeModifierId === 'thick_fog') {
    if (!next.watchtowerActivated) {
      next.watchtowerActivated = true;
      next.stats.watchtowerUses += 1;
    }
    emitEvent(next, events, 'watchtower_activated', 'Thick Fog shrouds the Watchtower. Nothing is revealed.', {
      actorId: active.id,
      data: { radius: 0, coord: { ...next.watchtowerPosition }, blockedByModifier: 'thick_fog' }
    });
    return { ok: true, state: next, events };
  }
  const radius = content.structures.watchtowerRevealRadius;
  revealTerrainAround(next, next.watchtowerPosition, active.id, content, events, radius);
  if (next.scoutTargetCoord) {
    const st = next.tiles[coordKey(next.scoutTargetCoord)];
    if (st && !st.revealed) {
      st.revealed = true;
      next.stats.tilesRevealed += 1;
    }
    revealTerrainAround(next, next.scoutTargetCoord, active.id, content, events, 1);
  }
  if (!next.watchtowerActivated) {
    next.watchtowerActivated = true;
    next.stats.watchtowerUses += 1;
  }
  emitEvent(next, events, 'watchtower_activated', `${active.name} surveyed ${radius} tiles around the Watchtower.`, {
    actorId: active.id,
    data: { radius, coord: { ...next.watchtowerPosition }, scoutTargetRevealed: Boolean(next.scoutTargetCoord) }
  });
  return { ok: true, state: next, events };
}

/** Preview Table (Section 1): Choose one of the 2-3 valid start tiles around the entrance before lock-in (free, repeatable). */
export function selectStartTile(
  state: GameState,
  coord: Coord,
  content: ContentBundle = loadContent()
): ActionResult {
  const next = cloneState(state);
  const events: GameEvent[] = [];
  const validStarts = next.validStartTiles ?? [next.campPosition];
  if (!validStarts.some((c) => sameCoord(c, coord))) {
    return { ok: false, state: next, events, error: 'Not a valid start tile.' };
  }
  next.selectedStartTile = { ...coord };
  for (const exp of next.explorers) {
    exp.position = { ...coord };
  }
  if (next.pet) {
    next.pet.position = { ...coord };
  }
  const stTile = next.tiles[coordKey(coord)];
  if (stTile) {
    stTile.revealed = true;
    stTile.entered = true;
  }
  revealTerrainAround(next, coord, undefined, content, events, 1);
  emitEvent(next, events, 'start_tile_chosen', `Party start position set to (${coord.x}, ${coord.y}).`, {
    data: { coord: { ...coord } }
  });
  return { ok: true, state: next, events };
}

/** Preview Table (Section 3): Mark any non-start tile as the gold-outlined scout target for Watchtower reveal (free before lock-in). */
export function setScoutTarget(
  state: GameState,
  coord: Coord | null,
  _content: ContentBundle = loadContent()
): ActionResult {
  const next = cloneState(state);
  const events: GameEvent[] = [];
  if (!coord) {
    next.scoutTargetCoord = null;
    return { ok: true, state: next, events };
  }
  const tile = next.tiles[coordKey(coord)];
  if (!tile) {
    return { ok: false, state: next, events, error: 'Scout target is out of bounds.' };
  }
  const validStarts = next.validStartTiles ?? [next.campPosition];
  if (validStarts.some((c) => sameCoord(c, coord))) {
    return { ok: false, state: next, events, error: 'Cannot mark a start tile as scout target.' };
  }
  next.scoutTargetCoord = { x: tile.x, y: tile.y };
  emitEvent(next, events, 'scout_target_marked', `Scout target marked at (${tile.x}, ${tile.y}).`, {
    data: { coord: { x: tile.x, y: tile.y } }
  });
  return { ok: true, state: next, events };
}

/** Preview Table (Section 2): Predicts the boss's Round 1 route from its lair toward the chosen start tile. */
export function predictBossRound1Route(
  state: GameState,
  content: ContentBundle = loadContent()
): Coord[] {
  if (!state.beast || state.beast.health <= 0) return [];
  const startCoord = state.selectedStartTile ?? getLivingExplorers(state)[0]?.position ?? state.campPosition;
  const bossDef = state.beast.bossId ? content.bosses.bosses.get(state.beast.bossId) : undefined;
  const steps = state.beast.moveSteps ?? bossDef?.moveSteps ?? content.beast.moveSteps;
  const route: Coord[] = [{ ...state.beast.position }];
  if (steps <= 0) return route;

  let cur = { ...state.beast.position };
  for (let i = 0; i < steps; i++) {
    if (manhattanDistance(cur, startCoord) <= 1) break;
    const nextStep = stepEntityToward(state, cur, startCoord, content, (c) =>
      state.monsters.some((m) => !m.hidden && sameCoord(m.position, c))
    );
    if (!nextStep) break;
    route.push({ ...nextStep });
    cur = nextStep;
  }
  return route;
}

/** Phase 3D Addition (Monster Range Visible): Returns tiles a monster can reach or attack from its current tile. */
export function getMonsterRangeTiles(
  state: GameState,
  monsterId: string,
  content: ContentBundle = loadContent()
): { direct: Coord[]; extended: Coord[] } {
  const monster = state.monsters.find((m) => m.id === monsterId && !m.hidden);
  if (!monster) return { direct: [], extended: [] };

  const moveSteps = Math.max(
    0,
    (monster.moveSteps ?? getMonsterBaseMoveSteps(monster, content)) - monster.slowedNextTurn
  );
  const attackRange = monster.attackRange ?? 1;
  const forbid = (c: Coord) => {
    const t = state.tiles[coordKey(c)];
    if (!t || t.isBeastLair || t.isCamp || isStructureTile(t)) return true;
    if (isObstacleBlockingMovement(t, content)) return true;
    if (state.monsters.some((m) => !m.hidden && m.id !== monster.id && sameCoord(m.position, c))) return true;
    if (state.beast.awakened && state.beast.health > 0 && sameCoord(state.beast.position, c)) return true;
    return false;
  };

  const directMap = new Map<string, Coord>();
  const extendedMap = new Map<string, Coord>();
  const originKey = coordKey(monster.position);

  // 1. All tiles reachable by moving up to Speed
  const movePositions = getMonsterStepPositions(state, monster.position, moveSteps, content, forbid);
  for (const k of movePositions.keys()) {
    if (k !== originKey) {
      const t = state.tiles[k];
      if (t) directMap.set(k, { x: t.x, y: t.y });
    }
  }

  // 2. All tiles directly attackable from the monster's current tile (within attackRange, respecting walls!)
  for (const tile of Object.values(state.tiles)) {
    const d = manhattanDistance(monster.position, tile);
    if (
      d >= 1 &&
      d <= attackRange &&
      !isObstacleBlockingMovement(tile, content) &&
      inspectEnemyAttackLine(state, monster.position, tile, attackRange, content).ok
    ) {
      directMap.set(tile.key, { x: tile.x, y: tile.y });
    }
  }

  // 3. All tiles attackable after moving up to Speed (threat envelope, respecting walls!)
  for (const k of movePositions.keys()) {
    const posTile = state.tiles[k];
    if (!posTile) continue;
    for (const tile of Object.values(state.tiles)) {
      const d = manhattanDistance(posTile, tile);
      if (
        d >= 1 &&
        d <= attackRange &&
        tile.key !== originKey &&
        !directMap.has(tile.key) &&
        !isObstacleBlockingMovement(tile, content) &&
        inspectEnemyAttackLine(state, posTile, tile, attackRange, content).ok
      ) {
        extendedMap.set(tile.key, { x: tile.x, y: tile.y });
      }
    }
  }

  return {
    direct: Array.from(directMap.values()),
    extended: Array.from(extendedMap.values())
  };
}

/** Stage 4 (Section 6): Altar — spend 2 Arcs to gain 1 random earned card from the pool (once per run per Altar). */
export function useAltar(
  state: GameState,
  explorerId: string,
  content: ContentBundle = loadContent()
): ActionResult {
  const next = cloneState(state);
  const events: GameEvent[] = [];
  if (next.status !== 'active') return { ok: false, state: next, events, error: 'Game has already ended.' };
  const active = getActiveExplorer(next);
  if (!active || active.id !== explorerId) return { ok: false, state: next, events, error: "It is not this explorer's turn." };
  const tile = next.tiles[coordKey(active.position)];
  if (!tile || tile.feature !== 'altar') {
    return { ok: false, state: next, events, error: 'Stand on an Altar tile to make an offering.' };
  }
  if (tile.featureUsed) {
    return { ok: false, state: next, events, error: 'This Altar has already been used.' };
  }
  const cost = content.mapFeatures.altar.arcCost;
  if (active.arcs < cost) {
    return { ok: false, state: next, events, error: `Not enough Arcs (Altar requires ${cost} Arcs).` };
  }
  active.arcs -= cost;
  tile.featureUsed = true;
  next.stats.altarUses += 1;

  const pool = getAvailableEarnedCardsForExplorer(next, active, content);
  if (pool.length > 0 && active.earnedCardIds.length < content.config.maxEarnedCards) {
    const picked = withRng(next, (r) => r.pick(pool));
    active.earnedCardIds.push(picked.id);
    active.deck.push({ instanceId: allocId(next, 'earned'), cardId: picked.id });
    emitEvent(next, events, 'altar_used', `${active.name} offered ${cost} Arcs at the Altar and gained ${picked.name}!`, {
      actorId: active.id,
      data: { cardId: picked.id, coord: { ...active.position } }
    });
  } else {
    const gained = addArcs(next, active, content.config.earnedOverflowArcs, content, false);
    emitEvent(next, events, 'altar_used', `${active.name} offered ${cost} Arcs at the Altar (hand full, refunded +${gained} Arcs).`, {
      actorId: active.id,
      data: { overflowArcs: gained, coord: { ...active.position } }
    });
  }
  return { ok: true, state: next, events };
}

/** Stage 4 (Section 6): Well — heal to full Health (once per run per Well). */
export function useWell(
  state: GameState,
  explorerId: string,
  content: ContentBundle = loadContent()
): ActionResult {
  const next = cloneState(state);
  const events: GameEvent[] = [];
  if (next.status !== 'active') return { ok: false, state: next, events, error: 'Game has already ended.' };
  const active = getActiveExplorer(next);
  if (!active || active.id !== explorerId) return { ok: false, state: next, events, error: "It is not this explorer's turn." };
  const tile = next.tiles[coordKey(active.position)];
  if (!tile || tile.feature !== 'well') {
    return { ok: false, state: next, events, error: 'Stand on a Well tile to drink.' };
  }
  if (tile.featureUsed) {
    return { ok: false, state: next, events, error: 'This Well has already been used.' };
  }
  tile.featureUsed = true;
  next.stats.wellUses += 1;
  const healed = healExplorerHealth(active, active.maxHealth);
  emitEvent(next, events, 'well_used', `${active.name} drank from the Ancient Well and restored full Health (+${healed} HP)!`, {
    actorId: active.id,
    data: { healed, coord: { ...active.position } }
  });
  return { ok: true, state: next, events };
}

/** Phase 2.1: Rest — spend 2 Arcs to heal 2 Health once per turn, blocked when an enemy is adjacent. */
export function restExplorer(
  state: GameState,
  explorerId: string,
  content: ContentBundle = loadContent()
): ActionResult {
  const next = cloneState(state);
  const events: GameEvent[] = [];
  if (next.status !== 'active') {
    return { ok: false, state: next, events, error: 'Game has already ended.' };
  }
  const active = getActiveExplorer(next);
  if (!active || active.id !== explorerId) {
    return { ok: false, state: next, events, error: "It is not this explorer's turn." };
  }
  if (active.knockedOut) {
    return { ok: false, state: next, events, error: 'Knocked-out explorers cannot rest.' };
  }
  if (active.usedRestThisTurn) {
    return { ok: false, state: next, events, error: 'Already rested this turn.' };
  }
  const enemyAdjacent =
    next.monsters.some((m) => !m.hidden && manhattanDistance(active.position, m.position) <= 1) ||
    (next.beast.awakened && next.beast.health > 0 && manhattanDistance(active.position, next.beast.position) <= 1);
  if (enemyAdjacent) {
    return { ok: false, state: next, events, error: 'Cannot rest while an enemy is adjacent.' };
  }
  if (active.arcs < content.config.restArcCost) {
    return { ok: false, state: next, events, error: 'Not enough Arcs.' };
  }

  active.arcs -= content.config.restArcCost;
  active.usedRestThisTurn = true;
  const healed = healExplorerHealth(active, content.config.restHealAmount);
  // Phase 4.1: Rest also revives a knocked-out companion pet (or heals it by 2)
  if (next.pet && next.pet.ownerId === active.id) {
    if (next.pet.knockedOut) {
      next.pet.knockedOut = false;
      next.pet.health = content.pet.reviveHealthOnRest;
      emitEvent(next, events, 'pet_revived', `${active.name} revived ${next.pet.name} while resting!`, {
        actorId: active.id
      });
    } else {
      next.pet.health = Math.min(next.pet.maxHealth, next.pet.health + content.pet.reviveHealthOnRest);
    }
  }
  next.stats.restCount += 1;
  emitEvent(next, events, 'explorer_rested', `${active.name} rested (-${content.config.restArcCost} Arcs, +${healed} Health).`, {
    actorId: active.id,
    data: { arcCost: content.config.restArcCost, healed }
  });
  return { ok: true, state: next, events };
}

/** Phase 3.1: Buy one item per turn while standing on the Market tile. */
export function buyMarketItem(
  state: GameState,
  explorerId: string,
  itemId: string,
  content: ContentBundle = loadContent()
): ActionResult {
  const next = cloneState(state);
  const events: GameEvent[] = [];
  if (next.status !== 'active') {
    return { ok: false, state: next, events, error: 'Game has already ended.' };
  }
  if (next.chapterMode) {
    return { ok: false, state: next, events, error: 'Market items can only be bought during camp prep.' };
  }
  const active = getActiveExplorer(next);
  if (!active || active.id !== explorerId) {
    return { ok: false, state: next, events, error: "It is not this explorer's turn." };
  }
  if (active.knockedOut) {
    return { ok: false, state: next, events, error: 'Knocked-out explorers cannot visit the Market.' };
  }
  if (!sameCoord(active.position, next.marketPosition)) {
    return { ok: false, state: next, events, error: 'Stand on the Market tile to buy items.' };
  }
  if (active.usedMarketThisTurn) {
    return { ok: false, state: next, events, error: 'Already bought an item at the Market this turn.' };
  }
  const stockEntry = next.marketStock.find((s) => s.itemId === itemId);
  if (!stockEntry) {
    return { ok: false, state: next, events, error: 'Item is not currently in Market stock.' };
  }
  if (stockEntry.bought) {
    return { ok: false, state: next, events, error: 'That item has already been bought.' };
  }
  if (active.arcs < stockEntry.arcCost) {
    return { ok: false, state: next, events, error: 'Not enough Arcs.' };
  }
  const itemDef = content.marketItems.get(itemId);
  if (!itemDef) {
    return { ok: false, state: next, events, error: `Unknown market item: ${itemId}` };
  }

  active.arcs -= stockEntry.arcCost;
  stockEntry.bought = true;
  active.usedMarketThisTurn = true;
  next.stats.marketPurchases += 1;

  const eff = itemDef.effect;
  if (eff.heal) {
    healExplorerHealth(active, eff.heal);
  }
  if (eff.shield) {
    active.shield = Math.max(active.shield, eff.shield);
  }
  if (eff.speedBonus) {
    active.tempSpeedBonusThisTurn += eff.speedBonus;
    active.speedRemaining += eff.speedBonus;
  }
  if (eff.grantEarnedCard) {
    const pool = getAvailableEarnedCardsForExplorer(next, active, content);
    if (pool.length > 0 && active.earnedCardIds.length < content.config.maxEarnedCards) {
      const picked = withRng(next, (r) => r.pick(pool));
      grantEarnedCardToExplorer(next, active, picked.id, content, events, 'Market');
    } else {
      addArcs(next, active, content.config.earnedOverflowArcs, content, false);
    }
  }

  if (eff.grantPet) {
    grantPetToExplorer(next, active, content, events, 'Market');
  }

  emitEvent(next, events, 'market_purchase', `${active.name} bought ${stockEntry.name} (${stockEntry.arcCost} Arcs).`, {
    actorId: active.id,
    data: { itemId, arcCost: stockEntry.arcCost }
  });
  return { ok: true, state: next, events };
}

/** Phase 3.2: Activate an unused Shrine once per game to pick one of the 3 shrine blessings. */
export function useShrine(
  state: GameState,
  explorerId: string,
  choiceId: string,
  content: ContentBundle = loadContent()
): ActionResult {
  const next = cloneState(state);
  const events: GameEvent[] = [];
  if (next.status !== 'active') {
    return { ok: false, state: next, events, error: 'Game has already ended.' };
  }
  const active = getActiveExplorer(next);
  if (!active || active.id !== explorerId) {
    return { ok: false, state: next, events, error: "It is not this explorer's turn." };
  }
  if (active.knockedOut) {
    return { ok: false, state: next, events, error: 'Knocked-out explorers cannot use a Shrine.' };
  }
  const tile = next.tiles[coordKey(active.position)];
  if (!tile || tile.feature !== 'shrine') {
    return { ok: false, state: next, events, error: 'Stand on a Shrine tile to claim a blessing.' };
  }
  if (tile.shrineUsed) {
    return { ok: false, state: next, events, error: 'This Shrine has already been used.' };
  }
  const choice = content.shrineChoices.get(choiceId);
  if (!choice) {
    return { ok: false, state: next, events, error: `Unknown shrine blessing: ${choiceId}` };
  }

  tile.shrineUsed = true;
  next.stats.shrinesUsed += 1;

  if (choice.effect.permanentSpeed) {
    active.baseSpeed += choice.effect.permanentSpeed;
    active.speedRemaining += choice.effect.permanentSpeed;
  }
  if (choice.effect.maxHealth) {
    active.maxHealth += choice.effect.maxHealth;
    active.health = Math.min(active.maxHealth, active.health + choice.effect.maxHealth);
  }
  if (choice.effect.grantEarnedCard) {
    const pool = getAvailableEarnedCardsForExplorer(next, active, content);
    if (pool.length > 0 && active.earnedCardIds.length < content.config.maxEarnedCards) {
      const picked = withRng(next, (r) => r.pick(pool));
      grantEarnedCardToExplorer(next, active, picked.id, content, events, 'Shrine');
    } else {
      addArcs(next, active, content.config.earnedOverflowArcs, content, false);
    }
  }

  emitEvent(next, events, 'shrine_used', `${active.name} claimed Shrine blessing: ${choice.name}.`, {
    actorId: active.id,
    data: { choiceId, coord: { ...active.position } }
  });
  return { ok: true, state: next, events };
}

/** Phase 3.3: Resolve a pending Relic discovery choice by keeping 1 offered card (the other stays in the pool). */
export function chooseRelicCard(
  state: GameState,
  explorerId: string,
  chosenCardId: string,
  content: ContentBundle = loadContent()
): ActionResult {
  const next = cloneState(state);
  const events: GameEvent[] = [];
  if (!next.pendingRelicChoice) {
    return { ok: false, state: next, events, error: 'No pending Relic choice.' };
  }
  if (next.pendingRelicChoice.explorerId !== explorerId) {
    return { ok: false, state: next, events, error: 'Another explorer must make this Relic choice.' };
  }
  if (!next.pendingRelicChoice.cardIds.includes(chosenCardId)) {
    return { ok: false, state: next, events, error: 'Selected card was not offered.' };
  }
  const explorer = next.explorers.find((e) => e.id === explorerId);
  if (!explorer) {
    return { ok: false, state: next, events, error: 'Explorer not found.' };
  }

  next.pendingRelicChoice = null;
  grantEarnedCardToExplorer(next, explorer, chosenCardId, content, events, 'Relic');
  emitEvent(next, events, 'relic_choice_picked', `${explorer.name} chose ${content.cards.get(chosenCardId)?.name ?? chosenCardId}.`, {
    actorId: explorer.id,
    data: { cardId: chosenCardId }
  });
  return { ok: true, state: next, events };
}

/** Phase 4.2: Equip an owned earned card into the explorer's Weapon or Charm gear slot (counts toward 4-card limit). */
export function equipEarnedCard(
  state: GameState,
  explorerId: string,
  cardId: string,
  slot: GearSlot,
  content: ContentBundle = loadContent()
): ActionResult {
  const next = cloneState(state);
  const events: GameEvent[] = [];
  if (next.status !== 'active') return { ok: false, state: next, events, error: 'Game has already ended.' };
  const active = getActiveExplorer(next);
  if (!active || active.id !== explorerId) return { ok: false, state: next, events, error: "It is not this explorer's turn." };
  if (!active.earnedCardIds.includes(cardId)) {
    return { ok: false, state: next, events, error: 'You do not own that earned card.' };
  }
  if (active.weaponSlot === cardId || active.charmSlot === cardId) {
    return { ok: false, state: next, events, error: 'That card is already equipped in a gear slot.' };
  }

  // If another card was in that slot, return it to the discard pile so it stays in the 4-card pool
  const prevInSlot = slot === 'weapon' ? active.weaponSlot : active.charmSlot;
  if (prevInSlot) {
    active.discard.push({ instanceId: allocId(next, 'earned'), cardId: prevInSlot });
  }

  // Remove the newly equipped card from hand, deck, or discard so it lives in the gear slot instead of hand
  const removeOne = (arr: CardInstance[]) => {
    const idx = arr.findIndex((c) => c.cardId === cardId);
    if (idx >= 0) {
      arr.splice(idx, 1);
      return true;
    }
    return false;
  };
  removeOne(active.hand) || removeOne(active.deck) || removeOne(active.discard);

  if (slot === 'weapon') active.weaponSlot = cardId;
  else active.charmSlot = cardId;

  const cardName = content.cards.get(cardId)?.name ?? cardId;
  emitEvent(next, events, 'gear_equipped', `${active.name} equipped ${cardName} in ${slot} slot.`, {
    actorId: active.id,
    data: { cardId, slot }
  });
  return { ok: true, state: next, events };
}

/** Phase 4.2: Unequip a card from the Weapon or Charm gear slot back into the explorer's discard pile. */
export function unequipGearSlot(
  state: GameState,
  explorerId: string,
  slot: GearSlot,
  content: ContentBundle = loadContent()
): ActionResult {
  const next = cloneState(state);
  const events: GameEvent[] = [];
  if (next.status !== 'active') return { ok: false, state: next, events, error: 'Game has already ended.' };
  const active = getActiveExplorer(next);
  if (!active || active.id !== explorerId) return { ok: false, state: next, events, error: "It is not this explorer's turn." };

  const prevInSlot = slot === 'weapon' ? active.weaponSlot : active.charmSlot;
  if (!prevInSlot) return { ok: false, state: next, events, error: `No card equipped in ${slot} slot.` };

  if (slot === 'weapon') active.weaponSlot = null;
  else active.charmSlot = null;
  active.discard.push({ instanceId: allocId(next, 'earned'), cardId: prevInSlot });

  const cardName = content.cards.get(prevInSlot)?.name ?? prevInSlot;
  emitEvent(next, events, 'gear_unequipped', `${active.name} unequipped ${cardName} from ${slot} slot.`, {
    actorId: active.id,
    data: { cardId: prevInSlot, slot }
  });
  return { ok: true, state: next, events };
}

/** Returns all legal targets for a card in hand. */
export function getValidCardTargets(
  state: GameState,
  explorerId: string,
  cardId: string,
  content: ContentBundle = loadContent()
): ActionTarget[] {
  const explorer = state.explorers.find((e) => e.id === explorerId);
  const cardDef = content.cards.get(cardId);
  if (!explorer || explorer.knockedOut || !cardDef) return [];

  if (cardDef.targeting === 'self') return [{}];
  if (cardDef.targeting === 'all_adjacent_enemies') {
    const hasAdjBeast =
      state.beast.awakened &&
      state.beast.health > 0 &&
      manhattanDistance(explorer.position, state.beast.position) <= cardDef.range;
    const hasAdjMon = state.monsters.some(
      (m) => !m.hidden && manhattanDistance(explorer.position, m.position) <= cardDef.range
    );
    return hasAdjBeast || hasAdjMon ? [{}] : [];
  }
  if (cardDef.targeting === 'adjacent_enemy' || cardDef.targeting === 'reach_line' || cardDef.targeting === 'line_enemy') {
    const out: ActionTarget[] = [];
    if (state.beast.awakened && state.beast.health > 0) {
      if (isValidEnemyTarget(state, explorer, cardDef, { targetBeast: true }, content).ok) {
        out.push({ targetBeast: true });
      }
    }
    if (state.monsterNest && !state.monsterNest.destroyed) {
      if (isValidEnemyTarget(state, explorer, cardDef, { targetNest: true }, content).ok) {
        out.push({ targetNest: true });
      }
    }
    for (const m of state.monsters) {
      if (!m.hidden && isValidEnemyTarget(state, explorer, cardDef, { monsterId: m.id }, content).ok) {
        out.push({ monsterId: m.id });
      }
    }
    return out;
  }
  if (cardDef.targeting === 'self_or_adjacent_ally' || cardDef.targeting === 'adjacent_ally') {
    return state.explorers
      .filter((ally) => {
        if (cardDef.targeting === 'adjacent_ally' && ally.id === explorer.id) return false;
        return manhattanDistance(explorer.position, ally.position) <= cardDef.range;
      })
      .map((ally) => ({ explorerId: ally.id }));
  }
  if (cardDef.targeting === 'adjacent_tile' && cardDef.effect.buildMonument) {
    return getCardinalNeighbors(explorer.position, state.width, state.height)
      .filter((c) => canBuildMonument(state, explorer, c, content).ok)
      .map((c) => ({ coord: c }));
  }
  return [];
}

function stepEntityToward(
  state: GameState,
  from: Coord,
  goal: Coord,
  content: ContentBundle,
  forbidTile: (c: Coord) => boolean
): Coord | null {
  const fromTile = state.tiles[coordKey(from)];
  const goalTile = state.tiles[coordKey(goal)];
  // Already adjacent across an OPEN edge (not separated by a wall!)
  if (
    fromTile &&
    goalTile &&
    manhattanDistance(from, goal) <= 1 &&
    !hasWallBetweenTiles(fromTile, goalTile)
  ) {
    return null;
  }

  const visited = new Set<string>([coordKey(from)]);
  const queue: Array<{ coord: Coord; firstStep: Coord | null; steps: number }> = [
    { coord: from, firstStep: null, steps: 0 }
  ];
  let bestFallbackStep: Coord | null = null;
  let bestFallbackDist = manhattanDistance(from, goal);

  while (queue.length > 0) {
    const cur = queue.shift()!;
    const curTile = state.tiles[coordKey(cur.coord)];
    if (!curTile) continue;

    if (
      cur.firstStep &&
      goalTile &&
      manhattanDistance(cur.coord, goal) <= 1 &&
      !hasWallBetweenTiles(curTile, goalTile)
    ) {
      return cur.firstStep;
    }

    if (cur.firstStep) {
      const d = manhattanDistance(cur.coord, goal);
      if (d < bestFallbackDist) {
        bestFallbackDist = d;
        bestFallbackStep = cur.firstStep;
      }
    }

    const neighbors = getCardinalNeighbors(cur.coord, state.width, state.height).sort(
      (a, b) => manhattanDistance(a, goal) - manhattanDistance(b, goal) || a.x - b.x || a.y - b.y
    );
    for (const n of neighbors) {
      const nk = coordKey(n);
      if (visited.has(nk) || forbidTile(n)) continue;
      const nextTile = state.tiles[nk];
      if (!nextTile) continue;
      if (!canStepBetweenTiles(curTile, nextTile, content).ok) continue;
      visited.add(nk);
      queue.push({ coord: n, firstStep: cur.firstStep ?? n, steps: cur.steps + 1 });
    }
  }
  return bestFallbackStep;
}

/** Finds all tiles a monster can stand on within `maxSteps` legal cardinal steps (for targeting & intent preview). */
function getMonsterStepPositions(
  state: GameState,
  origin: Coord,
  maxSteps: number,
  content: ContentBundle,
  forbidTile: (c: Coord) => boolean
): Map<string, Coord[]> {
  const paths = new Map<string, Coord[]>([[coordKey(origin), []]]);
  if (maxSteps <= 0) return paths;

  const queue: Array<{ coord: Coord; path: Coord[] }> = [{ coord: origin, path: [] }];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (cur.path.length >= maxSteps) continue;
    const curTile = state.tiles[coordKey(cur.coord)];
    if (!curTile) continue;

    for (const n of getCardinalNeighbors(cur.coord, state.width, state.height)) {
      const nk = coordKey(n);
      if (paths.has(nk) || forbidTile(n)) continue;
      const nt = state.tiles[nk];
      if (!nt) continue;
      if (!canStepBetweenTiles(curTile, nt, content).ok) continue;
      const nextPath = [...cur.path, n];
      paths.set(nk, nextPath);
      queue.push({ coord: n, path: nextPath });
    }
  }
  return paths;
}

function getMonsterBaseMoveSteps(monster: MonsterState, content: ContentBundle): number {
  if (typeof monster.moveSteps === 'number') return monster.moveSteps;
  return content.monsters.get(monster.defId)?.moveSteps ?? content.config.monsterMoveSteps;
}

/**
 * Computes a single monster's planned move path and attack target for the current round.
 * Section 5 rules:
 * - Attacks ONLY if an explorer ends their turn adjacent; otherwise moves up to moveSteps toward nearest/lowest-HP explorer within 3 tiles.
 * - Beyond 3 tiles (without noiseTarget), the monster waits.
 * - Never shares a tile and never enters structures.
 */
function planSingleMonsterTurn(
  state: GameState,
  monster: MonsterState,
  content: ContentBundle
): MonsterIntent {
  const living = getLivingExplorers(state);
  const stepsAllowed = Math.max(0, getMonsterBaseMoveSteps(monster, content) - monster.slowedNextTurn);
  const forbid = (c: Coord) => {
    const t = state.tiles[coordKey(c)];
    if (!t || isStructureTile(t)) return true;
    const otherMonster = state.monsters.some((m) => !m.hidden && m.id !== monster.id && sameCoord(m.position, c));
    const onBeast = state.beast.awakened && state.beast.health > 0 && sameCoord(state.beast.position, c);
    return otherMonster || onBeast;
  };

  if (living.length === 0) {
    return {
      monsterId: monster.id,
      monsterName: monster.name,
      moves: 0,
      damage: monster.attack,
      targetExplorerId: null,
      targetExplorerName: null,
      willAttack: false,
      plannedPath: [],
      label: `moves 0, hits ${monster.attack}`
    };
  }

  // 1. If any living explorer is ALREADY adjacent, attack the lowest-HP adjacent explorer (tiebreak: nearest / id) — do NOT move!
  const adjLiving = living
    .filter((e) => manhattanDistance(monster.position, e.position) <= 1)
    .sort(
      (a, b) =>
        a.health - b.health ||
        manhattanDistance(monster.position, a.position) - manhattanDistance(monster.position, b.position) ||
        a.id.localeCompare(b.id)
    );

  if (adjLiving.length > 0) {
    const chosen = adjLiving[0];
    return {
      monsterId: monster.id,
      monsterName: monster.name,
      moves: 0,
      damage: monster.attack,
      targetExplorerId: chosen.id,
      targetExplorerName: chosen.name,
      willAttack: true,
      plannedPath: [],
      label: `moves 0, hits ${monster.attack}, targets ${chosen.name}`
    };
  }

  // 2. Otherwise, pursue nearest/lowest-HP explorer within monsterAggroRange (3 tiles), or move toward noiseTarget. Beyond 3 tiles it waits.
  const inAggro = living
    .filter((e) => manhattanDistance(monster.position, e.position) <= content.config.monsterAggroRange)
    .sort(
      (a, b) =>
        a.health - b.health ||
        manhattanDistance(monster.position, a.position) - manhattanDistance(monster.position, b.position) ||
        a.id.localeCompare(b.id)
    );

  let chaseGoal: Coord | null = null;
  let chaseTarget: ExplorerState | null = null;
  if (inAggro.length > 0) {
    chaseTarget = inAggro[0];
    chaseGoal = chaseTarget.position;
  } else if (monster.noiseTarget) {
    chaseGoal = monster.noiseTarget;
  }

  const plannedPath: Coord[] = [];
  if (chaseGoal && stepsAllowed > 0) {
    let simPos = { ...monster.position };
    for (let s = 0; s < stepsAllowed; s++) {
      if (manhattanDistance(simPos, chaseGoal) <= 1) break;
      const stepTo = stepEntityToward(state, simPos, chaseGoal, content, forbid);
      if (!stepTo) break;
      plannedPath.push(stepTo);
      simPos = stepTo;
    }
  }

  if (chaseTarget) {
    return {
      monsterId: monster.id,
      monsterName: monster.name,
      moves: plannedPath.length,
      damage: monster.attack,
      targetExplorerId: chaseTarget.id,
      targetExplorerName: chaseTarget.name,
      willAttack: false,
      plannedPath,
      label: `moves ${plannedPath.length}, hits ${monster.attack}, targets ${chaseTarget.name}`
    };
  }

  return {
    monsterId: monster.id,
    monsterName: monster.name,
    moves: plannedPath.length,
    damage: monster.attack,
    targetExplorerId: null,
    targetExplorerName: null,
    willAttack: false,
    plannedPath,
    label: `moves ${plannedPath.length}, hits ${monster.attack}`
  };
}

/** Section 5: Returns every tile coordinate key a visible monster can reach next turn (for red threat rings). */
export function getMonsterThreatTiles(
  state: GameState,
  content: ContentBundle = loadContent()
): Set<string> {
  const threatened = new Set<string>();
  for (const monster of state.monsters) {
    if (monster.hidden) continue;
    const stepsAllowed = Math.max(0, getMonsterBaseMoveSteps(monster, content) - monster.slowedNextTurn);
    const forbid = (c: Coord) => {
      const t = state.tiles[coordKey(c)];
      if (!t || isStructureTile(t)) return true;
      const otherMonster = state.monsters.some((m) => !m.hidden && m.id !== monster.id && sameCoord(m.position, c));
      const onBeast = state.beast.awakened && state.beast.health > 0 && sameCoord(state.beast.position, c);
      return otherMonster || onBeast;
    };
    // Every tile the monster can move onto next turn
    const reachable = getMonsterStepPositions(state, monster.position, stepsAllowed, content, forbid);
    for (const k of reachable.keys()) {
      if (k !== coordKey(monster.position)) {
        threatened.add(k);
      }
    }
    // Plus cardinal adjacent tiles where ending a turn triggers an immediate monster attack
    for (const adj of getCardinalNeighbors(monster.position, state.width, state.height)) {
      const t = state.tiles[coordKey(adj)];
      if (t && !isObstacleBlockingMovement(t, content)) {
        threatened.add(coordKey(adj));
      }
    }
  }
  return threatened;
}

/** Phase B.2 & C.3: Returns planned path and target intent for every visible monster on the board. */
export function getMonsterIntents(
  state: GameState,
  content: ContentBundle = loadContent()
): MonsterIntent[] {
  const intents: MonsterIntent[] = [];
  for (const mon of state.monsters) {
    if (mon.hidden) continue;
    intents.push(planSingleMonsterTurn(state, mon, content));
  }
  return intents;
}

/** Pure function running all visible monsters' phase (move toward target, attack lowest-HP reachable explorer). */
export function runMonstersTurn(state: GameState, content: ContentBundle = loadContent()): ActionResult {
  const next = cloneState(state);
  const events: GameEvent[] = [];
  runMonstersTurnInternal(next, content, events);
  return { ok: true, state: next, events };
}

interface CombatTargetRef {
  kind: 'explorer' | 'pet';
  id: string;
  name: string;
  position: Coord;
  health: number;
}

function getLivingCombatTargets(state: GameState): CombatTargetRef[] {
  const targets: CombatTargetRef[] = getLivingExplorers(state).map((e) => ({
    kind: 'explorer',
    id: e.id,
    name: e.name,
    position: e.position,
    health: e.health
  }));
  if (state.pet && !state.pet.knockedOut) {
    targets.push({
      kind: 'pet',
      id: state.pet.id,
      name: state.pet.name,
      position: state.pet.position,
      health: state.pet.health
    });
  }
  return targets;
}

function pickNearestCombatTarget(
  origin: Coord,
  targets: CombatTargetRef[],
  preferPetOnAdjTie = true
): CombatTargetRef | null {
  if (targets.length === 0) return null;
  const sorted = [...targets].sort((a, b) => {
    const da = manhattanDistance(origin, a.position);
    const db = manhattanDistance(origin, b.position);
    if (da !== db) return da - db;
    // Pet on an adjacent tile draws the attack over an equidistant explorer!
    if (preferPetOnAdjTie && da === 1 && a.kind !== b.kind) {
      return a.kind === 'pet' ? -1 : 1;
    }
    return a.health - b.health || a.id.localeCompare(b.id);
  });
  return sorted[0];
}

function runChapterMonstersTurnInternal(state: GameState, content: ContentBundle, events: GameEvent[]): void {
  if (state.status !== 'active') return;

  // 1. Resolve any pending 1-round-ahead monster telegraphs from the previous round (respecting stone walls!)
  for (const monster of state.monsters) {
    if (monster.hidden || !monster.telegraphedTarget) continue;
    const targetCoord = { ...monster.telegraphedTarget };
    const dmgAmt = monster.telegraphedDamage ?? monster.attack;
    const mRange = monster.attackRange ?? 1;
    monster.telegraphedTarget = null;
    monster.telegraphedDamage = 0;
    monster.telegraphedLine = [];
    monster.telegraphedStoppedByWall = false;

    const canHitPos = (pos: Coord) =>
      inspectEnemyAttackLine(state, monster.position, pos, mRange, content).ok;

    const livingExp = getLivingExplorers(state).filter(
      (e) => canHitPos(e.position) && (sameCoord(e.position, targetCoord) || manhattanDistance(e.position, monster.position) <= mRange)
    );
    const petHit =
      state.pet &&
      !state.pet.knockedOut &&
      canHitPos(state.pet.position) &&
      (sameCoord(state.pet.position, targetCoord) ||
        (livingExp.length === 0 && manhattanDistance(state.pet.position, monster.position) <= mRange));

    if (petHit && state.pet && sameCoord(state.pet.position, targetCoord)) {
      damagePet(state, dmgAmt, monster.name, events);
      emitEvent(
        state,
        events,
        'monster_attack',
        `${monster.name} struck ${state.pet.name} for ${dmgAmt} damage!`,
        {
          actorId: monster.id,
          data: {
            monsterId: monster.id,
            monsterName: monster.name,
            targetPet: true,
            damage: dmgAmt,
            from: { ...monster.position },
            coord: { ...state.pet.position },
            range: mRange
          }
        }
      );
    } else if (livingExp.length > 0) {
      const victim = livingExp[0];
      const dealt = applyDamageToExplorer(
        state,
        victim,
        dmgAmt,
        { ignoresShield: false, source: monster.name },
        events
      );
      emitEvent(
        state,
        events,
        'monster_attack',
        `${monster.name} struck ${victim.name} for ${dealt} damage!`,
        {
          actorId: monster.id,
          data: {
            monsterId: monster.id,
            monsterName: monster.name,
            targetExplorerId: victim.id,
            damage: dealt,
            from: { ...monster.position },
            coord: { ...victim.position },
            range: mRange
          }
        }
      );
      if (state.status !== 'active') return;
    } else {
      emitEvent(
        state,
        events,
        'monster_attack_missed',
        `${monster.name} swung at empty ground and missed!`,
        {
          actorId: monster.id,
          data: {
            monsterId: monster.id,
            monsterName: monster.name,
            from: { ...monster.position },
            coord: targetCoord,
            range: mRange,
            missed: true
          }
        }
      );
    }
  }

  // 2. Each monster moves 1 tile toward the nearest explorer (never onto lair or entrance!), then telegraphs if in Range 1
  for (const monster of state.monsters) {
    if (monster.hidden) continue;
    const targets = getLivingCombatTargets(state);
    const nearest = pickNearestCombatTarget(monster.position, targets, true);
    if (!nearest) break;

    const mSpeed = Math.max(0, (monster.moveSteps ?? 1) - monster.slowedNextTurn);
    const mRange = monster.attackRange ?? 1;
    monster.slowedNextTurn = 0;
    monster.lastMovePath = [{ ...monster.position }];

    const forbid = (c: Coord) => {
      const t = state.tiles[coordKey(c)];
      if (!t || t.isBeastLair || t.isCamp || isStructureTile(t)) return true;
      if (state.monsters.some((m) => !m.hidden && m.id !== monster.id && sameCoord(m.position, c))) return true;
      if (state.beast.health > 0 && sameCoord(state.beast.position, c)) return true;
      if (isTileOccupiedByExplorer(state, c)) return true;
      return false;
    };

    const alreadyInOpenReach = inspectEnemyAttackLine(state, monster.position, nearest.position, mRange, content).ok;
    if (!alreadyInOpenReach && mSpeed > 0) {
      for (let s = 0; s < mSpeed; s++) {
        if (inspectEnemyAttackLine(state, monster.position, nearest.position, mRange, content).ok) break;
        const stepTo = stepEntityToward(state, monster.position, nearest.position, content, forbid);
        if (!stepTo) break;
        monster.position = { ...stepTo };
        monster.lastMovePath.push({ ...stepTo });
        emitEvent(
          state,
          events,
          'monster_moved',
          `${monster.name} advanced toward ${nearest.name}.`,
          { actorId: monster.id, data: { monsterId: monster.id, to: { ...stepTo } } }
        );
      }
    }

    // Telegraph 1 round ahead on any target within Range 1 across an OPEN edge (walls block melee!)
    const inReach = getLivingCombatTargets(state).filter(
      (t) => inspectEnemyAttackLine(state, monster.position, t.position, mRange, content).ok
    );
    const atkTarget = pickNearestCombatTarget(monster.position, inReach, true);
    if (atkTarget) {
      const atkLine = inspectEnemyAttackLine(state, monster.position, atkTarget.position, mRange, content);
      monster.telegraphedTarget = { ...atkTarget.position };
      monster.telegraphedDamage = monster.attack;
      monster.telegraphedLine = atkLine.lineCoords;
      monster.telegraphedStoppedByWall = false;
      emitEvent(
        state,
        events,
        'monster_telegraph',
        `${monster.name} telegraphs an attack on ${atkTarget.name}'s tile (${monster.attack} dmg next round).`,
        {
          actorId: monster.id,
          data: {
            monsterId: monster.id,
            monsterName: monster.name,
            coord: { ...atkTarget.position },
            line: atkLine.lineCoords,
            damage: monster.attack
          }
        }
      );
    }
  }
}

function runMonstersTurnInternal(state: GameState, content: ContentBundle, events: GameEvent[]): void {
  if (state.status !== 'active') return;
  if (state.chapterMode) {
    runChapterMonstersTurnInternal(state, content, events);
    return;
  }

  for (let i = state.monsters.length - 1; i >= 0; i--) {
    const monster = state.monsters[i];
    if (monster.hidden) continue;
    // Phase 3.4: A creature standing on lava / Ember Tide takes 1 damage at the start of its turn
    const standTile = state.tiles[coordKey(monster.position)];
    if (standTile?.feature === 'lava') {
      monster.health = Math.max(0, monster.health - content.config.emberTideDamage);
      emitEvent(state, events, 'terrain_effect', `${monster.name} took ${content.config.emberTideDamage} lava damage.`, {
        actorId: monster.id,
        data: { damage: content.config.emberTideDamage }
      });
      if (monster.health === 0) {
        state.monsters.splice(i, 1);
        spawnReplacementMonster(state, monster.position, content);
      }
    }
  }

  for (const monster of state.monsters) {
    if (monster.hidden) continue;
    // Skip monsters that already performed their Ambush free attack on this same round
    if (monster.actedOnAmbushRound === state.round) {
      monster.actedOnAmbushRound = null;
      continue;
    }
    const living = getLivingExplorers(state);
    if (living.length === 0) break;

    const plan = planSingleMonsterTurn(state, monster, content);
    monster.slowedNextTurn = 0;

    // Section 5: Monsters attack ONLY if an explorer ended their turn adjacent; otherwise they move.
    if (plan.willAttack && plan.targetExplorerId) {
      const adjTarget = getLivingExplorers(state).find((e) => e.id === plan.targetExplorerId);
      if (adjTarget && manhattanDistance(monster.position, adjTarget.position) <= 1) {
        monster.noiseTarget = null;
        if (state.stats.firstMonsterFightRound === null) {
          state.stats.firstMonsterFightRound = state.round;
        }
        if (monster.id.startsWith('start_mon_') && state.stats.startingMonsterReachedRound === null) {
          state.stats.startingMonsterReachedRound = state.round;
        }

        // Stage 4 (Section 5): Monster Pairs — two adjacent Frost Wolves each deal +1 damage ("Pack +1")
        const def = content.monsters.get(monster.defId);
        let packBonus = 0;
        if (def?.packBonusDamage && def.packBonusDamage > 0) {
          const hasAdjacentPackMate = state.monsters.some(
            (other) =>
              other.id !== monster.id &&
              !other.hidden &&
              other.defId === monster.defId &&
              manhattanDistance(other.position, monster.position) === 1
          );
          if (hasAdjacentPackMate) {
            packBonus = def.packBonusDamage;
            state.stats.pairCount += 1;
          }
        }

        const dealt = applyDamageToExplorer(
          state,
          adjTarget,
          monster.attack + packBonus,
          { ignoresShield: false, source: monster.name },
          events
        );
        emitEvent(
          state,
          events,
          'monster_attack',
          `${monster.name} attacked ${adjTarget.name} for ${dealt} damage${packBonus > 0 ? ` (Pack +${packBonus})` : ''}.`,
          {
            actorId: monster.id,
            data: { targetExplorerId: adjTarget.id, damage: dealt, packBonus, coord: { ...adjTarget.position } }
          }
        );

        if (!adjTarget.knockedOut && def?.onHitEffect) {
          if (def.onHitEffect.kind === 'slow' || def.onHitEffect.kind === 'web') {
            adjTarget.speedPenaltyNextTurn += def.onHitEffect.amount;
          } else if (def.onHitEffect.kind === 'poison') {
            adjTarget.poisonRounds = Math.max(adjTarget.poisonRounds, def.onHitEffect.durationRounds);
          }
        }

        if (state.status !== 'active') return;
      }
    } else {
      for (const stepTo of plan.plannedPath) {
        monster.position = { ...stepTo };
        emitEvent(
          state,
          events,
          'monster_moved',
          `${monster.name} moved${plan.targetExplorerName ? ` toward ${plan.targetExplorerName}` : ''}.`,
          {
            actorId: monster.id,
            data: { to: { ...stepTo } }
          }
        );
        // Track when a starting monster reaches adjacency to any explorer
        if (
          monster.id.startsWith('start_mon_') &&
          state.stats.startingMonsterReachedRound === null &&
          getLivingExplorers(state).some((e) => manhattanDistance(monster.position, e.position) <= 1)
        ) {
          state.stats.startingMonsterReachedRound = state.round;
        }
      }

      // Clear noise target once reached or adjacent
      if (monster.noiseTarget && manhattanDistance(monster.position, monster.noiseTarget) <= 1) {
        monster.noiseTarget = null;
      }
    }
  }
}

/** Pure function running the Beast's end-of-round phase (move 1, attack lowest-HP adjacent for 6, Roar at <= 20 HP). */
export function runBeastTurn(state: GameState, content: ContentBundle = loadContent()): ActionResult {
  const next = cloneState(state);
  const events: GameEvent[] = [];
  runBeastTurnInternal(next, content, events);
  return { ok: true, state: next, events };
}

/**
 * Phase 3G: Computes a wall-respecting multi-tile shaped telegraph pattern for each chapter boss
 * so bosses threaten corridors, sweeps, crosses, and 3x3 slams instead of 1 easily dodged square!
 */
function computeChapterBossTelegraph(
  state: GameState,
  bossPos: Coord,
  targetPos: Coord,
  baseDamage: number,
  content: ContentBundle
): {
  zone: Coord[];
  line: Coord[];
  patternName: string;
  patternKind: 'area' | 'line';
  damage: number;
  stoppedByWall: boolean;
} | null {
  const ch = state.chapter ?? 5;
  const dist = manhattanDistance(bossPos, targetPos);
  const aligned = bossPos.x === targetPos.x || bossPos.y === targetPos.y;
  const furyBonus = state.beast.furyStacks ?? 0;
  const effectiveDamage = baseDamage + furyBonus;
  const lastPat = state.beast.lastAttackPattern ?? null;

  const dedup = (coords: Coord[]): Coord[] => {
    const seen = new Set<string>();
    const out: Coord[] = [];
    for (const c of coords) {
      if (c.x < 0 || c.y < 0 || c.x >= state.width || c.y >= state.height) continue;
      const k = coordKey(c);
      if (seen.has(k)) continue;
      seen.add(k);
      out.push({ x: c.x, y: c.y });
    }
    return out;
  };

  const buildLinePattern = (name: string, maxRange: number, dmg: number) => {
    if (!aligned || dist === 0 || dist > maxRange) return null;
    const dx = Math.sign(targetPos.x - bossPos.x);
    const dy = Math.sign(targetPos.y - bossPos.y);
    const farTarget: Coord = {
      x: Math.max(0, Math.min(state.width - 1, bossPos.x + dx * maxRange)),
      y: Math.max(0, Math.min(state.height - 1, bossPos.y + dy * maxRange))
    };
    const tr = traceStraightRangedLine(state, bossPos, farTarget, maxRange, content);
    const zone = tr.lineCoords.slice(1); // all tiles in front of boss up to wall/maxRange
    if (zone.length === 0) return null;
    const reachesExplorer = zone.some((c) => sameCoord(c, targetPos));
    if (!reachesExplorer) return null;
    return {
      zone: dedup(zone),
      line: tr.lineCoords,
      patternName: name,
      patternKind: 'line' as const,
      damage: dmg,
      stoppedByWall: false
    };
  };

  const buildCrossPattern = (name: string, maxRange: number, dmg: number) => {
    if (dist > maxRange) return null;
    const los = inspectEnemyAttackLine(state, bossPos, targetPos, maxRange, content);
    if (!los.ok) return null;
    const centerTile = state.tiles[coordKey(targetPos)];
    const zone: Coord[] = [{ ...targetPos }];
    for (const nb of getCardinalNeighbors(targetPos, state.width, state.height)) {
      if (sameCoord(nb, bossPos)) continue;
      const nt = state.tiles[coordKey(nb)];
      if (centerTile && nt && !hasWallBetweenTiles(centerTile, nt)) {
        zone.push(nb);
      }
    }
    return {
      zone: dedup(zone),
      line: los.lineCoords,
      patternName: name,
      patternKind: 'area' as const,
      damage: dmg,
      stoppedByWall: false
    };
  };

  const buildFrontalSweep = (name: string, dmg: number) => {
    if (dist > 2) return null;
    const adx = targetPos.x - bossPos.x;
    const ady = targetPos.y - bossPos.y;
    const dx = Math.abs(adx) >= Math.abs(ady) ? Math.sign(adx) : 0;
    const dy = dx === 0 ? Math.sign(ady) : 0;
    if (dx === 0 && dy === 0) return null;
    const front: Coord = { x: bossPos.x + dx, y: bossPos.y + dy };
    const bossTile = state.tiles[coordKey(bossPos)];
    const frontTile = state.tiles[coordKey(front)];
    if (!bossTile || !frontTile || hasWallBetweenTiles(bossTile, frontTile)) return null;
    const zone: Coord[] = [front];
    // Flanking tiles beside front tile (not across walls)
    const px = dy;
    const py = dx;
    for (const s of [-1, 1]) {
      const flank: Coord = { x: front.x + px * s, y: front.y + py * s };
      const ft = state.tiles[coordKey(flank)];
      if (ft && !hasWallBetweenTiles(frontTile, ft)) {
        zone.push(flank);
      }
    }
    // Also add 2nd tile forward if open (deep T-sweep when target is 2 tiles away)
    const deep: Coord = { x: front.x + dx, y: front.y + dy };
    const dt = state.tiles[coordKey(deep)];
    if (dt && !hasWallBetweenTiles(frontTile, dt)) {
      zone.push(deep);
    }
    if (!zone.some((c) => sameCoord(c, targetPos))) return null;
    return {
      zone: dedup(zone),
      line: [bossPos, front],
      patternName: name,
      patternKind: 'area' as const,
      damage: dmg,
      stoppedByWall: false
    };
  };

  const build3x3Slam = (name: string, dmg: number) => {
    const cheb = Math.max(Math.abs(targetPos.x - bossPos.x), Math.abs(targetPos.y - bossPos.y));
    if (cheb > 1) return null;
    const bossTile = state.tiles[coordKey(bossPos)];
    if (!bossTile) return null;
    const zone: Coord[] = [];
    // Cardinal neighbors open from boss
    const openCardinals = new Set<string>();
    for (const nb of getCardinalNeighbors(bossPos, state.width, state.height)) {
      const nt = state.tiles[coordKey(nb)];
      if (nt && !hasWallBetweenTiles(bossTile, nt)) {
        zone.push(nb);
        openCardinals.add(coordKey(nb));
      }
    }
    // Diagonal neighbors reachable around an open cardinal corner without crossing walls
    for (const ddx of [-1, 1]) {
      for (const ddy of [-1, 1]) {
        const diag: Coord = { x: bossPos.x + ddx, y: bossPos.y + ddy };
        const diagT = state.tiles[coordKey(diag)];
        if (!diagT) continue;
        const c1 = state.tiles[coordKey({ x: bossPos.x + ddx, y: bossPos.y })];
        const c2 = state.tiles[coordKey({ x: bossPos.x, y: bossPos.y + ddy })];
        const openViaC1 = c1 && openCardinals.has(c1.key) && !hasWallBetweenTiles(c1, diagT);
        const openViaC2 = c2 && openCardinals.has(c2.key) && !hasWallBetweenTiles(c2, diagT);
        if (openViaC1 || openViaC2) {
          zone.push(diag);
        }
      }
    }
    if (!zone.some((c) => sameCoord(c, targetPos))) return null;
    return {
      zone: dedup(zone),
      line: [bossPos, targetPos],
      patternName: name,
      patternKind: 'area' as const,
      damage: dmg,
      stoppedByWall: false
    };
  };

  if (ch === 1) {
    // Frost Warden: alternates Glacial Cleave (close frontal sweep) & Cold Breath (4-tile corridor beam)
    const linePat = buildLinePattern('COLD BREATH', 4, effectiveDamage + 1);
    const areaPat = buildFrontalSweep('GLACIAL CLEAVE', effectiveDamage);
    if (lastPat === 'area' && linePat) return linePat;
    return areaPat ?? linePat;
  }
  if (ch === 2) {
    // Bone Abbot: Sanctum Cross (5-tile + blast, range 3) & Shadow Bolt (4-tile corridor line)
    const crossPat = buildCrossPattern('SANCTUM CROSS', 3, effectiveDamage);
    const linePat = buildLinePattern('SHADOW BOLT', 4, effectiveDamage);
    if (lastPat === 'area' && linePat) return linePat;
    return crossPat ?? linePat;
  }
  if (ch === 3) {
    // Magma Tyrant: Cinder Slam (3x3 lava blast) & Magma Surge (4-tile corridor lava beam)
    const slamPat = build3x3Slam('CINDER SLAM', effectiveDamage);
    const linePat = buildLinePattern('MAGMA SURGE', 4, effectiveDamage);
    if (lastPat === 'area' && linePat) return linePat;
    return slamPat ?? linePat;
  }
  if (ch === 4) {
    // Thorn Mother: Briar Burst (5-tile + blast, range 2) & Thorn Volley (3-tile doorway lash)
    const crossPat = buildCrossPattern('BRIAR BURST', 2, effectiveDamage);
    const linePat = buildLinePattern('THORN VOLLEY', 3, Math.max(2, effectiveDamage - 1));
    if (lastPat === 'area' && linePat) return linePat;
    return crossPat ?? linePat;
  }
  // Chapter 5 The Hollow Beast: Rending Sweep (3x3 slam) & Void Breath (5-tile corridor beam)
  const slamPat = build3x3Slam('RENDING SWEEP', effectiveDamage);
  const linePat = buildLinePattern('VOID BREATH', 5, Math.max(4, effectiveDamage - 2));
  if (lastPat === 'area' && linePat) return linePat;
  return slamPat ?? linePat;
}

function resolvePendingBeastTelegraphs(
  state: GameState,
  content: ContentBundle,
  events: GameEvent[]
): void {
  // Resolve Beast phase-crack tiles if any
  if (state.beast.telegraphedPhaseCoords && state.beast.telegraphedPhaseCoords.length > 0) {
    const resolvedCoords = state.beast.telegraphedPhaseCoords.slice();
    state.beast.telegraphedPhaseCoords = [];
    for (const c of resolvedCoords) {
      const t = state.tiles[coordKey(c)];
      if (t) {
        t.cracked = true;
        t.revealed = true;
      }
    }
    emitEvent(state, events, 'beast_telegraph_resolved', 'The ground shattered beneath the Beast!', {
      actorId: state.beast.id,
      data: { crackedCoords: resolvedCoords }
    });
  }

  // Resolve telegraphed Beast strike across its full shaped telegraphedZone (or single tile in legacy mode)!
  if (state.beast.telegraphedTarget || (state.beast.telegraphedZone && state.beast.telegraphedZone.length > 0)) {
    const targetCoord = state.beast.telegraphedTarget
      ? { ...state.beast.telegraphedTarget }
      : { ...state.beast.telegraphedZone![0] };
    const zoneCoords =
      state.beast.telegraphedZone && state.beast.telegraphedZone.length > 0
        ? state.beast.telegraphedZone.map((c) => ({ ...c }))
        : [targetCoord];
    const zoneKeys = new Set(zoneCoords.map(coordKey));
    const dmgAmt = state.beast.telegraphedDamage;
    const targetKind = state.beast.telegraphedTargetKind ?? 'explorer';
    const patternName = state.beast.telegraphedPatternName ?? null;
    const wasStoppedByWall = Boolean(state.beast.telegraphedStoppedByWall);
    state.beast.telegraphedTarget = null;
    state.beast.telegraphedTargetKind = null;
    state.beast.telegraphedDamage = 0;
    state.beast.telegraphedLine = [];
    state.beast.telegraphedZone = [];
    state.beast.telegraphedPatternName = null;
    state.beast.telegraphedStoppedByWall = false;

    const bossDef = state.beast.bossId ? content.bosses.bosses.get(state.beast.bossId) : undefined;
    const bossRange = state.beast.attackRange ?? bossDef?.attackRange ?? 1;

    // Magma Tyrant Cinder Slam scorches cardinal adjacent tiles into 1-round lava on resolution!
    if (state.chapterMode && state.beast.mechanic === 'lava_trail' && patternName === 'CINDER SLAM') {
      const bossTile = state.tiles[coordKey(state.beast.position)];
      for (const nb of getCardinalNeighbors(state.beast.position, state.width, state.height)) {
        const nt = state.tiles[coordKey(nb)];
        if (bossTile && nt && !nt.isCamp && !hasWallBetweenTiles(bossTile, nt)) {
          nt.tempLavaUntilRound = state.round + (bossDef?.lavaDurationRounds ?? 1);
          nt.revealed = true;
        }
      }
    }

    const inDangerZone = (pos: Coord) => !wasStoppedByWall && zoneKeys.has(coordKey(pos));

    // Companion Pet absorbs hit if standing inside the danger zone and targeted (or no explorer is in the zone)
    const petInZone = Boolean(state.pet && !state.pet.knockedOut && inDangerZone(state.pet.position));
    const victims = getLivingExplorers(state).filter((e) => inDangerZone(e.position));

    if (petInZone && state.pet && (targetKind === 'pet' || victims.length === 0)) {
      state.beast.furyStacks = 0;
      damagePet(state, dmgAmt, state.beast.name, events);
      emitEvent(
        state,
        events,
        'pet_damaged',
        `${state.beast.name} struck ${state.pet.name} for ${dmgAmt} damage!`,
        {
          actorId: state.beast.id,
          data: {
            targetPet: true,
            damage: dmgAmt,
            from: { ...state.beast.position },
            coord: { ...state.pet.position },
            range: bossRange,
            bossName: state.beast.name,
            patternName
          }
        }
      );
      emitEvent(
        state,
        events,
        'beast_attack',
        `${state.beast.name}'s ${patternName ?? 'telegraphed strike'} hit ${state.pet.name} for ${dmgAmt} damage!`,
        {
          actorId: state.beast.id,
          data: {
            targetPet: true,
            damage: dmgAmt,
            from: { ...state.beast.position },
            coord: { ...state.pet.position },
            range: bossRange,
            bossName: state.beast.name,
            patternName
          }
        }
      );
      return;
    }

    if (victims.length === 0) {
      // Phase 3G: Fury Escalation! Dodging a heavy telegraph builds +1 Fury (max 2: +1 dmg/stack, +1 Speed at 2!)
      if (state.chapterMode) {
        const nextFury = Math.min(2, (state.beast.furyStacks ?? 0) + 1);
        state.beast.furyStacks = nextFury;
        emitEvent(
          state,
          events,
          'boss_fury_gained',
          `${state.beast.name} grows furious! (Fury ${nextFury}/2: +${nextFury} dmg${nextFury >= 2 ? ', +1 Speed' : ''})`,
          { actorId: state.beast.id, data: { furyStacks: nextFury, bossName: state.beast.name } }
        );
      }
      emitEvent(
        state,
        events,
        'boss_attack_missed',
        `${state.beast.name}'s ${patternName ?? 'strike'} missed!`,
        {
          actorId: state.beast.id,
          data: {
            from: { ...state.beast.position },
            coord: targetCoord,
            range: bossRange,
            bossName: state.beast.name,
            patternName,
            missed: true
          }
        }
      );
      emitEvent(
        state,
        events,
        'beast_telegraph_resolved',
        `${state.beast.name}'s ${patternName ?? 'strike'} smashed empty ground!`,
        {
          actorId: state.beast.id,
          data: {
            from: { ...state.beast.position },
            coord: targetCoord,
            range: bossRange,
            bossName: state.beast.name,
            patternName,
            dodged: true,
            missed: true
          }
        }
      );
    } else {
      state.beast.furyStacks = 0;
      for (const victim of victims) {
        const dealt = applyDamageToExplorer(
          state,
          victim,
          dmgAmt,
          { ignoresShield: false, source: state.beast.name },
          events
        );
        emitEvent(
          state,
          events,
          'beast_attack',
          `${state.beast.name}'s ${patternName ?? 'telegraphed strike'} hit ${victim.name} for ${dealt} damage!`,
          {
            actorId: state.beast.id,
            data: {
              targetExplorerId: victim.id,
              damage: dealt,
              from: { ...state.beast.position },
              coord: { ...victim.position },
              range: bossRange,
              bossName: state.beast.name,
              patternName
            }
          }
        );
        // Ch. 1 Frost Warden: hits slow the target by 1 Speed next turn!
        if (!victim.knockedOut && state.beast.mechanic === 'slow_on_hit') {
          const slowAmt = bossDef?.slowAmount ?? 1;
          victim.speedPenaltyNextTurn += slowAmt;
        }
        // Scars — if the Beast deals >= 6 damage in a single hit, lower max Health by 1 (never below 6)
        if (dealt >= content.config.scarDamageThreshold) {
          victim.scars += 1;
          state.stats.scarsTaken += 1;
          victim.maxHealth = Math.max(
            content.config.scarMinMaxHealth,
            victim.maxHealth - content.config.scarMaxHealthPenalty
          );
          victim.health = Math.min(victim.health, victim.maxHealth);
          emitEvent(
            state,
            events,
            'explorer_scarred',
            `${victim.name} suffered a Scar! Max Health lowered to ${victim.maxHealth}.`,
            { actorId: victim.id, data: { scars: victim.scars, maxHealth: victim.maxHealth } }
          );
        }
        if (state.status !== 'active') return;
      }
    }
  }
}

function runBeastTurnInternal(state: GameState, content: ContentBundle, events: GameEvent[]): void {
  if (state.status !== 'active') return;
  if (!state.beast.awakened || state.beast.health <= 0) return;

  // Stage 4 (Section 2): Resolve any pending telegraphed strike/phase from the previous round first
  resolvePendingBeastTelegraphs(state, content, events);
  if (state.status !== 'active') return;

  const living = getLivingExplorers(state);
  if (living.length === 0) return;

  const allTargets = getLivingCombatTargets(state);
  const nearest = pickNearestCombatTarget(state.beast.position, allTargets, true)!;
  const bossDef = state.beast.bossId ? content.bosses.bosses.get(state.beast.bossId) : undefined;

  // Phase 3 (Ch. 2 Bone Abbot): if currently hidden in shadows, reappear on a random open tile within 2 tiles of last position!
  let justReappeared = false;
  if (state.beast.mechanic === 'hide_and_reappear' && state.beast.hiddenByShadow) {
    justReappeared = true;
    const anchor = state.beast.lastKnownPosition ?? state.beast.position;
    const radius = bossDef?.reappearRadius ?? 2;
    const candidates = Object.values(state.tiles).filter(
      (t) =>
        !t.isCamp &&
        !t.monument &&
        !isObstacleBlockingMovement(t, content) &&
        !isTileOccupiedByExplorer(state, t) &&
        !state.monsters.some((m) => !m.hidden && sameCoord(m.position, t)) &&
        manhattanDistance(t, anchor) >= 1 &&
        manhattanDistance(t, anchor) <= radius
    );
    if (candidates.length > 0) {
      const dest = withRng(state, (r) => r.pick(candidates));
      state.beast.position = { x: dest.x, y: dest.y };
      state.beast.lastKnownPosition = { x: dest.x, y: dest.y };
    }
    state.beast.hiddenByShadow = false;
    emitEvent(
      state,
      events,
      'boss_reappeared',
      `${state.beast.name} stepped out from the shadows nearby!`,
      { actorId: state.beast.id, data: { coord: { ...state.beast.position } } }
    );
  }

  const baseMoveSteps = state.beast.moveSteps ?? bossDef?.moveSteps ?? content.beast.moveSteps;
  const bossAttackRange = state.beast.attackRange ?? bossDef?.attackRange ?? 1;

  // Phase 3G: Staggered boss skips its move (and quick swipe) this round, then recovers!
  // Fury >= 2 grants +1 chase Speed so endlessly running away makes the boss faster!
  const wasStaggered = Boolean(state.beast.staggered);
  state.beast.staggered = false;
  const furySpeedBonus = state.chapterMode && (state.beast.furyStacks ?? 0) >= 2 && baseMoveSteps > 0 ? 1 : 0;
  const beastSteps = wasStaggered ? 0 : Math.max(0, baseMoveSteps + furySpeedBonus - state.beast.slowedNextTurn);
  state.beast.slowedNextTurn = 0;
  state.beast.lastMovePath = [{ ...state.beast.position }];

  const bossAlreadyAdjOpen = (() => {
    const bt = state.tiles[coordKey(state.beast.position)];
    const nt = state.tiles[coordKey(nearest.position)];
    return Boolean(bt && nt && manhattanDistance(state.beast.position, nearest.position) <= 1 && !hasWallBetweenTiles(bt, nt));
  })();

  if (!justReappeared && !bossAlreadyAdjOpen && beastSteps > 0) {
    for (let step = 0; step < beastSteps; step++) {
      const curBt = state.tiles[coordKey(state.beast.position)];
      const curNt = state.tiles[coordKey(nearest.position)];
      if (curBt && curNt && manhattanDistance(state.beast.position, nearest.position) <= 1 && !hasWallBetweenTiles(curBt, curNt)) {
        break;
      }
      const stepTo = stepEntityToward(state, state.beast.position, nearest.position, content, (c) =>
        state.monsters.some((m) => !m.hidden && sameCoord(m.position, c)) ||
        isTileOccupiedByExplorer(state, c) ||
        Boolean(state.pet && !state.pet.knockedOut && sameCoord(state.pet.position, c))
      );
      if (stepTo) {
        const prevPos = { ...state.beast.position };
        const prevTile = state.tiles[coordKey(prevPos)];
        const nextTile = state.tiles[coordKey(stepTo)];
        const crossedDoor = Boolean(prevTile && nextTile && hasDoorBetweenTiles(prevTile, nextTile));
        state.beast.position = stepTo;
        state.beast.lastKnownPosition = { ...stepTo };
        state.beast.lastMovePath.push({ ...stepTo });
        if (nextTile && !nextTile.revealed) {
          nextTile.revealed = true;
          state.stats.tilesRevealed += 1;
        }
        if (state.stats.firstBeastMoveRound === null) {
          state.stats.firstBeastMoveRound = state.round;
        }
        // Phase 3 (Ch. 3 Magma Tyrant): each tile it leaves becomes lava for 1 round (deals 1 dmg at turn start)!
        if (state.beast.mechanic === 'lava_trail') {
          const leftTile = state.tiles[coordKey(prevPos)];
          if (leftTile && !leftTile.isCamp) {
            leftTile.tempLavaUntilRound = state.round + (bossDef?.lavaDurationRounds ?? 1);
            leftTile.revealed = true;
            emitEvent(state, events, 'boss_lava_trail', `${state.beast.name} scorched the ground into lava!`, {
              actorId: state.beast.id,
              data: { coord: prevPos, untilRound: leftTile.tempLavaUntilRound }
            });
          }
        }
        emitEvent(state, events, 'beast_moved', `${state.beast.name} stalked closer to ${nearest.name}.`, {
          actorId: state.beast.id,
          data: { from: prevPos, to: { ...stepTo }, crossedDoor }
        });
      }
    }
  }

  // Phase 3 (Ch. 2 Bone Abbot): if on a tile not visible to any explorer, hide in shadows until next round!
  if (!justReappeared && state.beast.mechanic === 'hide_and_reappear' && !state.beast.hiddenByShadow) {
    const visibleToAny = living.some(
      (e) =>
        manhattanDistance(e.position, state.beast.position) <= 1 ||
        (state.tiles[coordKey(state.beast.position)]?.revealed &&
          manhattanDistance(e.position, state.beast.position) <= bossAttackRange &&
          hasBowLineOfSight(state, e.position, state.beast.position, content).ok)
    );
    if (!visibleToAny) {
      state.beast.hiddenByShadow = true;
      state.beast.lastKnownPosition = { ...state.beast.position };
      emitEvent(
        state,
        events,
        'boss_hidden',
        `${state.beast.name} vanished into the unseen stone!`,
        { actorId: state.beast.id, data: { lastKnownPosition: { ...state.beast.position } } }
      );
      return;
    }
  }

  // Phase 3G: Close-Quarters Quick Swipe (immediate punishment for standing adjacent without Shield/Brace!)
  if (state.chapterMode && !wasStaggered && state.status === 'active') {
    const bossTileNow = state.tiles[coordKey(state.beast.position)];
    const adjOpenTargets = getLivingCombatTargets(state).filter((t) => {
      if (manhattanDistance(state.beast.position, t.position) !== 1) return false;
      const tt = state.tiles[coordKey(t.position)];
      return Boolean(bossTileNow && tt && !hasWallBetweenTiles(bossTileNow, tt));
    });
    const swipeVictim = pickNearestCombatTarget(state.beast.position, adjOpenTargets, true);
    if (swipeVictim) {
      const swipeDmg = (state.chapter ?? 1) <= 2 ? 1 : 2;
      if (swipeVictim.kind === 'pet' && state.pet && !state.pet.knockedOut) {
        damagePet(state, swipeDmg, `${state.beast.name} Swipe`, events);
        emitEvent(
          state,
          events,
          'boss_quick_swipe',
          `${state.beast.name} swiped ${state.pet.name} for ${swipeDmg} damage!`,
          {
            actorId: state.beast.id,
            data: {
              targetPet: true,
              damage: swipeDmg,
              from: { ...state.beast.position },
              coord: { ...state.pet.position },
              range: 1,
              bossName: state.beast.name
            }
          }
        );
      } else if (swipeVictim.kind === 'explorer') {
        const expVictim = state.explorers.find((e) => e.id === swipeVictim.id && !e.knockedOut);
        if (expVictim) {
          const dealt = applyDamageToExplorer(
            state,
            expVictim,
            swipeDmg,
            { ignoresShield: false, source: `${state.beast.name} Swipe` },
            events
          );
          emitEvent(
            state,
            events,
            'boss_quick_swipe',
            dealt > 0
              ? `${state.beast.name} swiped ${expVictim.name} for ${dealt} damage!`
              : `${expVictim.name}'s Shield blocked ${state.beast.name}'s swipe!`,
            {
              actorId: state.beast.id,
              data: {
                targetExplorerId: expVictim.id,
                damage: dealt,
                blocked: dealt === 0,
                from: { ...state.beast.position },
                coord: { ...expVictim.position },
                range: 1,
                bossName: state.beast.name
              }
            }
          );
        }
      }
      if (state.status !== 'active') return;
    }
  }

  // Phase 3G: Telegraph a multi-tile shaped attack (Corridor Beam, Frontal Cleave, Cross Blast, or 3x3 Slam)!
  const isHollowBeast = !state.chapterMode || state.beast.mechanic === 'hollow_beast_phases';
  const enrageStart = bossDef?.enrageAfterRound ?? content.config.beastEnrageStartRound;
  const enragePerRound = bossDef?.enrageDamagePerRound ?? content.config.beastEnrageDamagePerRound;
  const enrageBonus = isHollowBeast ? Math.max(0, state.round - enrageStart) * enragePerRound : 0;
  const effectiveBeastAttack = state.beast.attack + enrageBonus;

  if (state.chapterMode) {
    const sortedTargets = getLivingCombatTargets(state).sort(
      (a, b) => manhattanDistance(state.beast.position, a.position) - manhattanDistance(state.beast.position, b.position)
    );
    let chosenTarget: CombatTargetRef | null = null;
    let chosenPattern: ReturnType<typeof computeChapterBossTelegraph> = null;
    for (const cand of sortedTargets) {
      const pat = computeChapterBossTelegraph(state, state.beast.position, cand.position, effectiveBeastAttack, content);
      if (pat) {
        chosenTarget = cand;
        chosenPattern = pat;
        break;
      }
    }
    if (chosenTarget && chosenPattern) {
      state.beast.telegraphedTarget = { ...chosenTarget.position };
      state.beast.telegraphedTargetKind = chosenTarget.kind;
      state.beast.telegraphedDamage = chosenPattern.damage;
      state.beast.telegraphedLine = chosenPattern.line;
      state.beast.telegraphedZone = chosenPattern.zone;
      state.beast.telegraphedPatternName = chosenPattern.patternName;
      state.beast.telegraphedStoppedByWall = chosenPattern.stoppedByWall;
      state.beast.lastAttackPattern = chosenPattern.patternKind;
      emitEvent(
        state,
        events,
        'beast_telegraph',
        `${state.beast.name} telegraphs ${chosenPattern.patternName} (${chosenPattern.damage} dmg across ${chosenPattern.zone.length} tiles)!`,
        {
          actorId: state.beast.id,
          data: {
            coord: { ...chosenTarget.position },
            line: chosenPattern.line,
            zone: chosenPattern.zone,
            patternName: chosenPattern.patternName,
            damage: chosenPattern.damage,
            targetExplorerId: chosenTarget.kind === 'explorer' ? chosenTarget.id : undefined,
            targetPet: chosenTarget.kind === 'pet'
          }
        }
      );
    }
  } else {
    const targetsInRange = getLivingCombatTargets(state).filter((t) =>
      inspectEnemyAttackLine(state, state.beast.position, t.position, bossAttackRange, content).ok
    );
    const adjTarget = pickNearestCombatTarget(state.beast.position, targetsInRange, true);

    if (adjTarget) {
      const lineCheck = inspectEnemyAttackLine(state, state.beast.position, adjTarget.position, bossAttackRange, content);
      state.beast.telegraphedTarget = { ...adjTarget.position };
      state.beast.telegraphedTargetKind = adjTarget.kind;
      state.beast.telegraphedDamage = effectiveBeastAttack;
      state.beast.telegraphedLine = lineCheck.lineCoords;
      state.beast.telegraphedZone = [{ ...adjTarget.position }];
      state.beast.telegraphedPatternName = null;
      state.beast.telegraphedStoppedByWall = false;
      emitEvent(
        state,
        events,
        'beast_telegraph',
        `${state.beast.name} telegraphs an attack on ${adjTarget.name}'s tile (${effectiveBeastAttack} dmg next round)!`,
        {
          actorId: state.beast.id,
          data: {
            coord: { ...adjTarget.position },
            line: lineCheck.lineCoords,
            damage: effectiveBeastAttack,
            targetExplorerId: adjTarget.kind === 'explorer' ? adjTarget.id : undefined,
            targetPet: adjTarget.kind === 'pet'
          }
        }
      );
    }
  }

  // Roar applies ONLY to The Hollow Beast (<= 20 HP), targeting explorers within roarRange (3 tiles)
  const canRoar = !state.chapterMode || state.beast.mechanic === 'hollow_beast_phases';
  const roarThresh = bossDef?.roarThreshold ?? content.beast.roarThreshold;
  const roarDmg = bossDef?.roarDamage ?? content.beast.roarDamage;
  const roarRange = state.beast.roarRange ?? bossDef?.roarRange ?? 3;
  if (canRoar && state.beast.health <= roarThresh && state.beast.health > 0) {
    const roarTargets = getLivingExplorers(state).filter(
      (e) => !state.chapterMode || manhattanDistance(state.beast.position, e.position) <= roarRange
    );
    if (roarTargets.length > 0) {
      const victim = withRng(state, (r) => r.pick(roarTargets));
      state.beast.roarTriggeredCount += 1;
      const dealt = applyDamageToExplorer(
        state,
        victim,
        roarDmg,
        { ignoresShield: content.beast.roarIgnoresShield, source: `${state.beast.name} Roar` },
        events
      );
      emitEvent(
        state,
        events,
        'beast_roar',
        `${state.beast.name} unleashes a Roar! ${victim.name} takes ${dealt} damage (ignores Shield).`,
        { actorId: state.beast.id, data: { targetExplorerId: victim.id, damage: dealt } }
      );
    }
  }
}

/** Ends the active explorer's turn, advances turn order, or runs end-of-round phases + new round objective. */
export function endTurn(state: GameState, content: ContentBundle = loadContent()): ActionResult {
  const next = cloneState(state);
  const events: GameEvent[] = [];
  if (next.status !== 'active') {
    return { ok: false, state: next, events, error: 'Game has already ended.' };
  }

  const finishing = getActiveExplorer(next);
  if (finishing) {
    // Phase 3G: Discard unplayed hand cards at end of turn in Chapter Mode so each turn draws a fresh 3-card hand!
    if (next.chapterMode && finishing.hand.length > 0) {
      finishing.discard.push(...finishing.hand.splice(0, finishing.hand.length));
    }
    // Record stance usage
    next.stats.stanceUses[finishing.stance] = (next.stats.stanceUses[finishing.stance] ?? 0) + 1;

    const finishTile = next.tiles[coordKey(finishing.position)];
    // Phase 2.2: Camp heals any explorer standing on it for 2 Health at the end of their turn (always free)
    if (!finishing.knockedOut && sameCoord(finishing.position, next.campPosition)) {
      const campHealed = healExplorerHealth(finishing, content.config.campHealAmount);
      if (campHealed > 0) {
        emitEvent(next, events, 'camp_heal', `${finishing.name} recovered +${campHealed} Health by the Campfire.`, {
          actorId: finishing.id,
          data: { healed: campHealed, coord: { ...finishing.position } }
        });
      }
    }
    // Stage 4 (Section 6): Camp Outpost heals 2 Health at end of turn (like Camp, sells nothing)
    if (!finishing.knockedOut && finishTile?.feature === 'camp_outpost') {
      const outpostHealed = healExplorerHealth(finishing, content.mapFeatures.campOutpost.healAmount);
      if (outpostHealed > 0) {
        emitEvent(next, events, 'outpost_heal', `${finishing.name} recovered +${outpostHealed} Health at Camp Outpost.`, {
          actorId: finishing.id,
          data: { healed: outpostHealed, coord: { ...finishing.position } }
        });
      }
    }
    // Stage 4 (Section 6): Spore Field deals 1 poison damage when ending turn on it
    if (!finishing.knockedOut && finishTile?.feature === 'spore_field') {
      const sporeDmg = applyDamageToExplorer(
        next,
        finishing,
        content.mapFeatures.sporeField.endTurnPoisonDamage,
        { ignoresShield: true, source: 'Spore Field' },
        events
      );
      if (sporeDmg > 0) {
        emitEvent(next, events, 'spore_poison', `${finishing.name} took ${sporeDmg} poison damage from the Spore Field!`, {
          actorId: finishing.id,
          data: { damage: sporeDmg, coord: { ...finishing.position } }
        });
      }
    }
    // Stage 4 (Section 3): Ambushers (Mire Spider, Ice Wraith) stay hidden until explorer ends turn adjacent -> 1 free attack + "Ambush!"
    if (!finishing.knockedOut && next.status === 'active') {
      for (const mon of next.monsters) {
        if (!mon.hidden || mon.ambushTriggered) continue;
        const mDef = content.monsters.get(mon.defId);
        if (!mDef?.isAmbusher) continue;
        if (manhattanDistance(mon.position, finishing.position) === 1) {
          mon.hidden = false;
          mon.ambushTriggered = true;
          mon.actedOnAmbushRound = next.round;
          const mt = next.tiles[coordKey(mon.position)];
          if (mt && !mt.revealed) {
            mt.revealed = true;
            next.stats.tilesRevealed += 1;
          }
          next.stats.ambushCount += 1;
          const dealt = applyDamageToExplorer(
            next,
            finishing,
            mon.attack,
            { ignoresShield: false, source: `${mon.name} Ambush` },
            events
          );
          if (!finishing.knockedOut && mDef.onHitEffect) {
            if (mDef.onHitEffect.kind === 'slow' || mDef.onHitEffect.kind === 'web') {
              finishing.speedPenaltyNextTurn += mDef.onHitEffect.amount;
            } else if (mDef.onHitEffect.kind === 'poison') {
              finishing.poisonRounds = Math.max(finishing.poisonRounds, mDef.onHitEffect.durationRounds);
            }
          }
          emitEvent(next, events, 'monster_ambush', `Ambush! ${mon.name} struck ${finishing.name} for ${dealt} damage!`, {
            actorId: mon.id,
            data: {
              monsterId: mon.id,
              targetExplorerId: finishing.id,
              damage: dealt,
              coord: { ...mon.position },
              targetCoord: { ...finishing.position }
            }
          });
          if (next.status !== 'active') return { ok: true, state: next, events };
        }
      }
    }
    // Phase 3B & 3G (Ch. 4 Thorn Mother): roots an explorer in Range 2 with open LOS (never through walls, never 2 turns in a row!)
    const thornRange = next.beast.attackRange ?? 2;
    if (
      !finishing.knockedOut &&
      !finishing.rootedThisTurn &&
      next.status === 'active' &&
      next.beast.awakened &&
      next.beast.health > 0 &&
      next.beast.mechanic === 'root_adjacent_end_turn' &&
      manhattanDistance(finishing.position, next.beast.position) <= thornRange &&
      inspectEnemyAttackLine(next, next.beast.position, finishing.position, thornRange, content).ok
    ) {
      finishing.rootedNextTurn = true;
      emitEvent(
        next,
        events,
        'explorer_rooted',
        `${next.beast.name}'s roots snared ${finishing.name}! Cannot move next turn.`,
        { actorId: next.beast.id, data: { targetExplorerId: finishing.id, coord: { ...finishing.position } } }
      );
    }
    finishing.rootedThisTurn = false;
    finishing.tempSpeedBonusThisTurn = 0;
    finishing.nextBowShotBonusDamage = 0;
  }

  let foundNextInRound = false;
  for (let idx = next.activeExplorerIndex + 1; idx < next.explorers.length; idx++) {
    if (!next.explorers[idx].knockedOut) {
      next.activeExplorerIndex = idx;
      foundNextInRound = true;
      break;
    }
  }

  if (foundNextInRound) {
    startTurnInternal(next, content, events);
    if (next.status === 'active' && getActiveExplorer(next).knockedOut) {
      const follow = endTurn(next, content);
      return { ok: true, state: follow.state, events: [...events, ...follow.events] };
    }
    return { ok: true, state: next, events };
  }

  // End of round: Monsters -> Beast -> Survive-round objective -> Clear Formation trackers -> Round + 1 -> New Objective
  runMonstersTurnInternal(next, content, events);
  if (next.status === 'active') {
    runBeastTurnInternal(next, content, events);
  }
  if (next.status !== 'active') {
    return { ok: true, state: next, events };
  }

  // Complete "Survive a round with at least 1 Health" if active/living explorer survived the round
  const survivor = getLivingExplorers(next).find((e) => e.health >= 1);
  if (survivor) {
    tryCompleteObjective(next, 'survive_round', survivor, content, events);
  }

  for (const mon of next.monsters) {
    mon.attackedByThisRound = [];
  }
  next.beast.attackedByThisRound = [];

  emitEvent(next, events, 'round_ended', `Round ${next.round} ended.`);

  // Section 2 & 7: Legacy single-player run ends in defeat when Round 15 ends with Beast alive
  // (In Phase 3 chapterMode, Ch. 5 Hollow Beast instead gains +1 damage/round after round 15!)
  if (!next.chapterMode && next.isSinglePlayer && next.round >= content.config.maxRounds && next.beast.health > 0) {
    next.status = 'lost';
    emitEvent(
      next,
      events,
      'game_over',
      `Round ${content.config.maxRounds} ended with ${next.beast.name} still alive. Defeat.`,
      { data: { status: 'lost', reason: 'round_limit' } }
    );
    return { ok: true, state: next, events };
  }

  next.round += 1;

  // Expire temporary Magma Tyrant lava tiles after their 1-round duration
  for (const t of Object.values(next.tiles)) {
    if (t.tempLavaUntilRound && next.round > t.tempLavaUntilRound) {
      t.tempLavaUntilRound = null;
    }
  }

  // Stage 4 (Section 8): Hungry Beast modifier wakes the Beast at Round 3 even if no explorer entered its lair
  if (next.activeModifierId === 'hungry_beast' && !next.beast.awakened) {
    const wakeRound = content.modifiers.get('hungry_beast')?.wakeRound ?? 3;
    if (next.round >= wakeRound) {
      next.beast.awakened = true;
      next.beast.awakenedOnRound = next.round;
      const lairT = next.tiles[coordKey(next.beast.position)];
      if (lairT && !lairT.revealed) {
        lairT.revealed = true;
        next.stats.tilesRevealed += 1;
      }
      emitEvent(
        next,
        events,
        'beast_awakened',
        `Hungry Beast awakens on Round ${next.round} and begins hunting!`,
        {
          actorId: next.beast.id,
          data: {
            coord: { ...next.beast.position },
            beastName: next.beast.name,
            introLine: content.beast.introLine
          }
        }
      );
    }
  }

  // Stage 4 (Section 6): Monster Nest spawns 1 small monster next to it every 3 rounds while none of its spawns is alive
  if (
    next.monsterNest &&
    !next.monsterNest.destroyed &&
    next.round % content.mapFeatures.monsterNest.spawnIntervalRounds === 0
  ) {
    const spawnStillAlive =
      next.monsterNest.activeSpawnId !== null &&
      next.monsters.some((m) => m.id === next.monsterNest!.activeSpawnId);
    if (!spawnStillAlive && next.monsters.length < content.config.maxMonstersOnMap) {
      const nestTile = next.tiles[coordKey(next.monsterNest.position)];
      const spawnBiome: BiomeId = nestTile && nestTile.biome !== 'camp' ? nestTile.biome : 'overgrown_terraces';
      const adjOpen = getCardinalNeighbors(next.monsterNest.position, next.width, next.height)
        .map((c) => next.tiles[coordKey(c)])
        .filter(
          (t): t is TileState =>
            Boolean(t) &&
            !t.isCamp &&
            !t.isBeastLair &&
            !t.monument &&
            !isObstacleBlockingMovement(t, content) &&
            !isTileOccupiedByEnemy(next, t) &&
            !isTileOccupiedByExplorer(next, t)
        );
      const biomeMobs = content.lists.monsters.filter((m) => m.biomeId === spawnBiome && !m.isAmbusher);
      const mobPool = biomeMobs.length > 0 ? biomeMobs : content.lists.monsters.filter((m) => m.biomeId === spawnBiome);
      if (adjOpen.length > 0 && mobPool.length > 0) {
        const spawnTile = withRng(next, (r) => r.pick(adjOpen));
        const monDef = withRng(next, (r) => r.pick(mobPool));
        const spawned: MonsterState = {
          id: allocId(next, 'nest_mon'),
          defId: monDef.id,
          name: monDef.name,
          biomeId: monDef.biomeId,
          position: { x: spawnTile.x, y: spawnTile.y },
          health: monDef.maxHealth,
          maxHealth: monDef.maxHealth,
          attack: monDef.attack,
          damageTag: monDef.damageTag,
          slowedNextTurn: 0,
          hidden: false,
          ambushTriggered: false,
          actedOnAmbushRound: null,
          noiseTarget: null,
          attackedByThisRound: []
        };
        next.monsters.push(spawned);
        next.monsterNest.activeSpawnId = spawned.id;
        next.stats.nestSpawns += 1;
        if (!spawnTile.revealed) {
          spawnTile.revealed = true;
          next.stats.tilesRevealed += 1;
        }
        emitEvent(next, events, 'nest_spawned', `Monster Nest spawned a ${spawned.name}!`, {
          actorId: spawned.id,
          data: { coord: { x: spawnTile.x, y: spawnTile.y }, monsterId: spawned.id }
        });
      }
    }
  }

  // Phase 3.1: Refresh Market stock every 3 rounds (Rounds 4, 7, 10, ...)
  if (next.round - next.marketLastRefreshRound >= content.config.marketRefreshInterval) {
    next.marketStock = rollMarketStock(next, content);
    next.marketLastRefreshRound = next.round;
    emitEvent(next, events, 'market_refreshed', 'The Hollow Market refreshed its stock!', {
      data: { round: next.round }
    });
  }

  // Phase 3.4: Ember Tide — turns warned edge tile to lava every 3 rounds, warns 1 round ahead!
  const tideInterval = content.config.emberTideInterval;
  if (next.emberTideWarningCoord && next.round % tideInterval === 0) {
    const t = next.tiles[coordKey(next.emberTideWarningCoord)];
    if (t) {
      t.feature = 'lava';
      t.surface = 'magma_seam';
      t.isEmberTideLava = true;
      t.revealed = true;
      emitEvent(next, events, 'ember_tide_strike', 'The Ember Tide struck an edge tile, turning it to lava!', {
        data: { coord: { ...next.emberTideWarningCoord } }
      });
    }
    next.emberTideWarningCoord = null;
  }
  if ((next.round + 1) % tideInterval === 0) {
    const edgeCandidates = Object.values(next.tiles).filter(
      (t) =>
        (t.x === 0 || t.x === next.width - 1 || t.y === 0 || t.y === next.height - 1) &&
        !t.isCamp &&
        !t.isBeastLair &&
        t.feature !== 'market' &&
        t.feature !== 'lava'
    );
    if (edgeCandidates.length > 0) {
      const picked = withRng(next, (r) => r.pick(edgeCandidates));
      next.emberTideWarningCoord = { x: picked.x, y: picked.y };
      picked.revealed = true;
      emitEvent(next, events, 'ember_tide_warning', 'Ember Tide warning: an edge tile will turn to lava next round!', {
        data: { coord: { x: picked.x, y: picked.y } }
      });
    }
  }

  const firstLiving = next.explorers.findIndex((e) => !e.knockedOut);
  if (firstLiving < 0) {
    checkWinOrLoss(next, events);
    return { ok: true, state: next, events };
  }
  next.activeExplorerIndex = firstLiving;
  assignRoundObjective(next, content, events);
  startTurnInternal(next, content, events);
  if (next.status === 'active' && getActiveExplorer(next).knockedOut) {
    const follow = endTurn(next, content);
    return { ok: true, state: follow.state, events: [...events, ...follow.events] };
  }

  return { ok: true, state: next, events };
}
