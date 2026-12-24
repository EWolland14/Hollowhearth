// Pure Milestone M1 Hollowhearth Rules Engine (zero Phaser imports, zero hardcoded stats).

import { loadContent } from './content.js';
import {
  canStepBetweenTiles,
  coordKey,
  generateMap,
  getCardinalNeighbors,
  getReachableTiles,
  hasBowLineOfSight,
  isInStraightLine,
  isObstacleBlockingMovement,
  isTileOccupiedByEnemy,
  isTileOccupiedByExplorer,
  manhattanDistance,
  sameCoord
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
  MonsterState,
  MonumentState,
  TileState
} from './types.js';

function cloneState(state: GameState): GameState {
  const tiles: Record<string, TileState> = {};
  for (const k in state.tiles) {
    const t = state.tiles[k];
    tiles[k] = {
      ...t,
      monument: t.monument ? { ...t.monument, position: { ...t.monument.position } } : null
    };
  }
  return {
    ...state,
    campPosition: { ...state.campPosition },
    beastLairPosition: { ...state.beastLairPosition },
    tiles,
    explorers: state.explorers.map((e) => ({
      ...e,
      position: { ...e.position },
      earnedCardIds: e.earnedCardIds.slice(),
      relics: e.relics.slice(),
      deck: e.deck.slice(),
      hand: e.hand.slice(),
      discard: e.discard.slice()
    })),
    monsters: state.monsters.map((m) => ({
      ...m,
      position: { ...m.position }
    })),
    beast: {
      ...state.beast,
      position: { ...state.beast.position }
    },
    events: state.events.slice(-150),
    stats: { ...state.stats }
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

/** True if explorer is Corin (passiveId === 'rangers_trail') and stands on a tile adjacent to Overgrown Terraces. */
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

/** Computes the effective normalized discovery table for a biome (Sunken Ruins: 3x Relic, 2x Trap, re-normalized to 100%). */
export function getEffectiveDiscoveryTable(biomeId: BiomeId, content: ContentBundle): DiscoveryDef[] {
  const base = content.discoveryTable;
  const biomeDef = content.biomes.get(biomeId);
  const mods = biomeDef?.discoveryModifiers;
  if (!mods) {
    return base.map((d) => ({ ...d }));
  }

  let fixedTotal = 0;
  let otherBaseTotal = 0;
  const adjusted = base.map((entry) => {
    if (entry.id === 'relic') {
      const w = entry.weight * mods.relicMultiplier;
      fixedTotal += w;
      return { ...entry, weight: w, fixed: true };
    }
    if (entry.id === 'trap') {
      const w = entry.weight * mods.trapMultiplier;
      fixedTotal += w;
      return { ...entry, weight: w, fixed: true };
    }
    otherBaseTotal += entry.weight;
    return { ...entry, fixed: false };
  });

  const remainingBudget = Math.max(0, 100 - fixedTotal);
  return adjusted.map((entry) => {
    if (entry.fixed) {
      return { id: entry.id, name: entry.name, weight: entry.weight, arcGain: entry.arcGain, healAmount: entry.healAmount, damage: entry.damage };
    }
    const scaled = otherBaseTotal > 0 ? (entry.weight / otherBaseTotal) * remainingBudget : 0;
    return { id: entry.id, name: entry.name, weight: scaled, arcGain: entry.arcGain, healAmount: entry.healAmount, damage: entry.damage };
  });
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

  // 1. Gain start-of-turn Arcs (+1 base, +Lucky Coin relic, +Vent tile, +1 per adjacent owned Monument; max 10)
  let turnArcs = content.config.arcsPerTurn + getRelicPassiveBonus(explorer, 'turn_start_arcs', content);
  const currentTile = state.tiles[coordKey(explorer.position)];
  const featureDef = currentTile?.feature ? content.features.get(currentTile.feature) : undefined;
  if (featureDef?.startOfTurnArcs) {
    turnArcs += featureDef.startOfTurnArcs;
    emitEvent(state, events, 'terrain_effect', `${explorer.name} gathered +${featureDef.startOfTurnArcs} Arc from ${featureDef.name}.`, {
      actorId: explorer.id,
      data: { feature: featureDef.id, arcs: featureDef.startOfTurnArcs }
    });
  }
  const gainedBaseArcs = addArcs(state, explorer, turnArcs, content, false);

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
    }
  }

  emitEvent(state, events, 'turn_started', `Round ${state.round}: ${explorer.name}'s turn (+${gainedBaseArcs} Arc).`, {
    actorId: explorer.id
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
        data: { feature: featureDef.id, damage: dmg }
      });
    } else {
      emitEvent(state, events, 'terrain_effect', `${explorer.name}'s Shield blocked ${featureDef.name}.`, {
        actorId: explorer.id,
        data: { feature: featureDef.id, blocked: true }
      });
    }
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

  // 5. Apply Frost Ridge start-of-turn Shield (granted for this turn/round!)
  if (featureDef?.startOfTurnShield) {
    explorer.shield = Math.max(explorer.shield, featureDef.startOfTurnShield);
    emitEvent(state, events, 'terrain_effect', `${explorer.name} gained ${featureDef.startOfTurnShield} Shield on ${featureDef.name}.`, {
      actorId: explorer.id,
      data: { feature: featureDef.id, shield: featureDef.startOfTurnShield }
    });
  }

  // 6. Compute turn Speed (min 1; applies Swift Boots, Ranger's Trail, and Slow/Web penalties; clears temp card Speed)
  explorer.tempSpeedBonusThisTurn = 0;
  const trailNow = isRangersTrailActive(state, explorer);
  explorer.rangersTrailAppliedThisTurn = trailNow;
  explorer.speedRemaining = getExplorerEffectiveSpeed(state, explorer, content, true);
  explorer.speedPenaltyNextTurn = 0;
  explorer.usedBasicStrikeThisTurn = false;

  // 7. Draw 2 cards (hand limit 6; extra cards discarded)
  drawCardsInternal(state, explorer, content.config.drawPerTurn, content, events);
}

/** Creates a brand-new seeded Hollowhearth game for 2 to 4 explorers and begins Round 1 Turn 1. */
export function createGame(options: {
  seed: string;
  explorerIds?: string[];
  content?: ContentBundle;
}): GameState {
  const content = options.content ?? loadContent();
  const requestedIds =
    options.explorerIds ?? content.lists.explorers.slice(0, content.config.maxPlayers).map((e) => e.id);
  if (requestedIds.length < content.config.minPlayers || requestedIds.length > content.config.maxPlayers) {
    throw new Error(
      `Hollowhearth requires between ${content.config.minPlayers} and ${content.config.maxPlayers} explorers (got ${requestedIds.length}).`
    );
  }
  if (new Set(requestedIds).size !== requestedIds.length) {
    throw new Error('Duplicate explorer IDs are not allowed.');
  }

  const rng = new SeededRng(options.seed);
  const { tiles, campPosition, beastLairPosition } = generateMap(content, rng);
  let nextEntityId = 0;
  const makeId = (prefix: string) => {
    nextEntityId += 1;
    return `${prefix}_${nextEntityId}`;
  };

  const explorers: ExplorerState[] = requestedIds.map((id) => {
    const def = content.explorers.get(id);
    if (!def) throw new Error(`Unknown explorer id: "${id}"`);
    // Each explorer starts with exactly 2 character-specific reusable cards in hand and 0 earned cards
    const reusableHand: CardInstance[] = def.reusableCardIds.map((cardId) => ({
      instanceId: makeId('reusable'),
      cardId
    }));
    return {
      id: def.id,
      name: def.name,
      fullName: def.fullName,
      role: def.role,
      spriteId: def.spriteId,
      accentColor: def.accentColor,
      passiveId: def.passiveId,
      position: { ...campPosition },
      health: def.maxHealth,
      maxHealth: def.maxHealth,
      arcs: def.startingArcs,
      shield: 0,
      pushImmuneThisTurn: false,
      nextBowShotBonusDamage: 0,
      baseSpeed: def.speed,
      speedRemaining: def.speed,
      tempSpeedBonusThisTurn: 0,
      speedPenaltyNextTurn: 0,
      rangersTrailAppliedThisTurn: false,
      poisonRounds: 0,
      knockedOut: false,
      usedBasicStrikeThisTurn: false,
      earnedCardIds: [],
      relics: [],
      deck: [],
      hand: reusableHand,
      discard: []
    };
  });

  const state: GameState = {
    seed: options.seed,
    rngState: rng.state,
    nextEntityId,
    width: content.config.gridWidth,
    height: content.config.gridHeight,
    round: 1,
    status: 'active',
    activeExplorerIndex: 0,
    campPosition,
    beastLairPosition,
    tiles,
    explorers,
    monsters: [],
    beast: {
      id: content.beast.id,
      name: content.beast.name,
      position: { ...beastLairPosition },
      health: content.beast.maxHealth,
      maxHealth: content.beast.maxHealth,
      attack: content.beast.attack,
      awakened: false,
      awakenedOnRound: null,
      roarTriggeredCount: 0,
      slowedNextTurn: 0
    },
    events: [],
    stats: {
      knockouts: 0,
      revives: 0,
      tilesRevealed: 1,
      monstersDefeated: 0,
      cardsPlayed: 0,
      monumentsBuilt: 0,
      arcsEarnedTotal: 0,
      arcsEarnedFromMonuments: 0,
      arcsEarnedFromDrops: 0
    }
  };

  // Spawn starting monsters: 2 revealed small monsters within 4 tiles of Camp, in DIFFERENT biomes (not a discovery)
  const targetStartCount = content.config.startingMonstersCount;
  const maxDist = content.config.startingMonsterMaxDistanceFromCamp;
  const nearWalkable = Object.values(state.tiles).filter(
    (t) =>
      !t.isCamp &&
      !t.isBeastLair &&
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
    const biomeMonsters = content.lists.monsters.filter((m) => m.biomeId === bId);
    const monDef = withRng(state, (r) => r.pick(biomeMonsters));
    tile.revealed = true;
    tile.entered = true;
    tile.discoveryOutcome = null;
    state.monsters.push({
      id: allocId(state, 'mon'),
      defId: monDef.id,
      name: monDef.name,
      biomeId: monDef.biomeId,
      position: { x: tile.x, y: tile.y },
      health: monDef.maxHealth,
      maxHealth: monDef.maxHealth,
      attack: monDef.attack,
      damageTag: monDef.damageTag,
      slowedNextTurn: 0
    });
  }
  state.stats.tilesRevealed = Object.values(state.tiles).filter((t) => t.revealed).length;

  const initEvents: GameEvent[] = [];
  emitEvent(state, initEvents, 'game_started', `Expedition started with ${explorers.length} explorer(s).`);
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

/** Resolves a seeded discovery roll on a tile (applying biome modifiers such as Sunken Ruins 3x Relic / 2x Trap). */
export function resolveDiscovery(
  state: GameState,
  explorer: ExplorerState,
  tileKey: string,
  content: ContentBundle,
  events: GameEvent[]
): void {
  const tile = state.tiles[tileKey];
  if (!tile || tile.isCamp || tile.isBeastLair || tile.biome === 'camp') return;

  const table = getEffectiveDiscoveryTable(tile.biome, content);
  const outcome = withRng(state, (r) => r.weightedPick(table));
  tile.discoveryOutcome = outcome.id;

  switch (outcome.id) {
    case 'empty': {
      emitEvent(state, events, 'discovery', `${explorer.name} found nothing here.`, {
        actorId: explorer.id,
        data: { outcome: 'empty', coord: { x: tile.x, y: tile.y } }
      });
      break;
    }
    case 'monster': {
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
        slowedNextTurn: 0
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
        data: { outcome: 'arc_cache', arcGain: added }
      });
      break;
    }
    case 'healing_herb': {
      const heal = outcome.healAmount ?? 3;
      const actual = healExplorerHealth(explorer, heal);
      emitEvent(state, events, 'discovery', `${explorer.name} found a Healing Herb (+${actual} Health).`, {
        actorId: explorer.id,
        data: { outcome: 'healing_herb', healAmount: actual }
      });
      break;
    }
    case 'relic': {
      // Relic discovery draws 1 non-duplicate card from the shared earned pool (up to 4 earned cards).
      // A 5th earned card converts into +2 Arcs.
      const heldSet = new Set(explorer.earnedCardIds);
      const availablePool = content.lists.earnedCards.filter((c) => !heldSet.has(c.id));

      if (explorer.earnedCardIds.length >= content.config.maxEarnedCards || availablePool.length === 0) {
        const added = addArcs(state, explorer, content.config.earnedOverflowArcs, content, false);
        emitEvent(
          state,
          events,
          'discovery',
          `${explorer.name} already holds ${content.config.maxEarnedCards} earned cards; discovery converted to +${added} Arcs.`,
          { actorId: explorer.id, data: { outcome: 'relic', convertedToArcs: added } }
        );
        break;
      }

      const earnedDef = withRng(state, (r) => r.pick(availablePool));
      const earnedInst: CardInstance = {
        instanceId: allocId(state, 'earned'),
        cardId: earnedDef.id
      };
      explorer.earnedCardIds.push(earnedDef.id);
      // Earned cards go into the draw pile (never reusable cards)
      explorer.deck.push(earnedInst);
      explorer.deck = withRng(state, (r) => r.shuffle(explorer.deck));

      // Passive earned cards activate their passive bonus and stay registered in relics
      if (earnedDef.effect.passive) {
        explorer.relics.push(earnedDef.id);
        if (earnedDef.effect.passive === 'permanent_speed') {
          explorer.speedRemaining += earnedDef.effect.amount ?? 1;
        }
      }
      emitEvent(state, events, 'discovery', `${explorer.name} earned "${earnedDef.name}" from discovery!`, {
        actorId: explorer.id,
        data: { outcome: 'relic', cardId: earnedDef.id }
      });
      break;
    }
    case 'trap': {
      const dmg = outcome.damage ?? 2;
      const dealt = applyDamageToExplorer(state, explorer, dmg, { ignoresShield: false, source: 'Trap' }, events);
      emitEvent(state, events, 'discovery', `${explorer.name} triggered a Trap (-${dealt} Health).`, {
        actorId: explorer.id,
        data: { outcome: 'trap', damage: dealt }
      });
      break;
    }
  }
}

/**
 * Pure 1-step cardinal move for the active explorer.
 * Enforces Speed, height costs (uphill +1, downhill free, cliff blocked unless ramp), obstacles/bridges/Monuments,
 * high-ground surrounding tile reveal, Overgrown herb healing, Ranger's Trail, and first-entry discovery.
 */
export function moveExplorer(
  state: GameState,
  explorerId: string,
  target: Coord,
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
    return { ok: false, state: next, events, error: 'Knocked-out explorers cannot move.' };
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

  const stepCheck = canStepBetweenTiles(fromTile, toTile, content);
  if (!stepCheck.ok) {
    return { ok: false, state: next, events, error: stepCheck.reason };
  }

  if (toTile.revealed) {
    if (active.speedRemaining < stepCheck.moveCost) {
      return {
        ok: false,
        state: next,
        events,
        error: `Not enough Speed (needs ${stepCheck.moveCost}, have ${active.speedRemaining}).`
      };
    }
    active.speedRemaining -= stepCheck.moveCost;
  } else {
    if (active.speedRemaining < 1) {
      return { ok: false, state: next, events, error: 'No Speed remaining this turn.' };
    }
    active.speedRemaining = Math.max(0, active.speedRemaining - stepCheck.moveCost);
  }

  active.position = { ...target };
  emitEvent(next, events, 'explorer_moved', `${active.name} moved.`, {
    actorId: active.id,
    data: { to: { ...target }, speedRemaining: active.speedRemaining }
  });

  // Corin's Ranger's Trail: if stepping adjacent to Overgrown Terraces for the first time this turn, grant +1 Speed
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

  // Reveal tile & trigger discovery on first entry
  const firstEntry = !toTile.entered;
  if (!toTile.revealed) {
    toTile.revealed = true;
    next.stats.tilesRevealed += 1;
    emitEvent(next, events, 'tile_revealed', `${active.name} revealed ${toTile.biome.replace(/_/g, ' ')}.`, {
      actorId: active.id,
      data: { coord: { ...target }, biome: toTile.biome }
    });
  }

  // Standing on high ground during Explore also reveals surrounding tiles (terrain only; discoveries trigger on entry)
  if (toTile.height >= content.config.highGroundLevel) {
    for (const n of getCardinalNeighbors(target, next.width, next.height)) {
      const nt = next.tiles[coordKey(n)];
      if (nt && !nt.revealed) {
        nt.revealed = true;
        next.stats.tilesRevealed += 1;
        emitEvent(next, events, 'tile_revealed', `${active.name} scouted surrounding ${nt.biome.replace(/_/g, ' ')} from high ground.`, {
          actorId: active.id,
          data: { coord: { ...n }, biome: nt.biome, scoutedFromHighGround: true }
        });
      }
    }
  }

  if (firstEntry) {
    toTile.entered = true;
    if (toTile.isBeastLair) {
      toTile.discoveryOutcome = 'beast_lair';
      next.beast.awakened = true;
      next.beast.awakenedOnRound = next.round;
      emitEvent(next, events, 'beast_awakened', `${active.name} entered the Beast's Lair! ${next.beast.name} awakens!`, {
        actorId: active.id,
        data: { coord: { ...target } }
      });
    } else {
      resolveDiscovery(next, active, toTile.key, content, events);
    }
  }

  return { ok: true, state: next, events };
}

/** Moves an explorer step-by-step along a reachable cardinal path, halting if an unentered tile triggers discovery. */
export function moveExplorerAlongPath(
  state: GameState,
  explorerId: string,
  destination: Coord,
  content: ContentBundle = loadContent()
): ActionResult {
  const reachable = getReachableTiles(state, explorerId, content);
  const info = reachable.get(coordKey(destination));
  if (!info || info.path.length === 0) {
    return { ok: false, state: cloneState(state), events: [], error: 'Destination tile is not reachable.' };
  }

  let curState = state;
  const allEvents: GameEvent[] = [];
  for (const step of info.path) {
    const wasUnentered = !curState.tiles[coordKey(step)]?.entered;
    const res = moveExplorer(curState, explorerId, step, content);
    allEvents.push(...res.events);
    if (!res.ok) {
      return { ok: allEvents.length > 0, state: curState, events: allEvents, error: res.error };
    }
    curState = res.state;
    if (wasUnentered || curState.status !== 'active') break;
  }
  return { ok: true, state: curState, events: allEvents };
}

/** Computes effective Bow Shot / Piercing Shot range (base + high ground +1 + Long Bow relic). */
export function getBowRange(
  state: GameState,
  explorer: ExplorerState,
  cardDef: CardDef,
  content: ContentBundle
): number {
  const tile = state.tiles[coordKey(explorer.position)];
  const highBonus = tile && tile.height >= content.config.highGroundLevel ? content.config.highGroundBowRangeBonus : 0;
  const relicBonus = getRelicPassiveBonus(explorer, 'bow_shot_bonus_range', content);
  return cardDef.range + highBonus + relicBonus;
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

function dealDamageToEnemyTarget(
  state: GameState,
  attacker: ExplorerState,
  target: ActionTarget,
  amount: number,
  sourceName: string,
  content: ContentBundle,
  events: GameEvent[]
): void {
  if (target.targetBeast) {
    state.beast.health = Math.max(0, state.beast.health - amount);
    emitEvent(state, events, 'beast_damaged', `${attacker.name} dealt ${amount} damage to ${state.beast.name} (${sourceName}).`, {
      actorId: attacker.id,
      data: { damage: amount, remainingHealth: state.beast.health }
    });
    if (state.beast.health === 0) {
      // The Beast NEVER drops Arcs
      emitEvent(state, events, 'beast_defeated', `${attacker.name} slew ${state.beast.name}!`, {
        actorId: attacker.id
      });
      checkWinOrLoss(state, events);
    }
    return;
  }

  if (target.monsterId) {
    const idx = state.monsters.findIndex((m) => m.id === target.monsterId);
    if (idx < 0) return;
    const monster = state.monsters[idx];
    monster.health = Math.max(0, monster.health - amount);
    emitEvent(state, events, 'monster_damaged', `${attacker.name} dealt ${amount} damage to ${monster.name} (${sourceName}).`, {
      actorId: attacker.id,
      data: { monsterId: monster.id, damage: amount, remainingHealth: monster.health }
    });
    if (monster.health === 0) {
      state.monsters.splice(idx, 1);
      state.stats.monstersDefeated += 1;
      // Small monster Arc drop (configured in /content, killing explorer ONLY, seeded RNG)
      let droppedArcs = 0;
      if (
        content.config.monsterArcDropAmount > 0 &&
        withRng(state, (r) => r.next()) < content.config.monsterArcDropChance
      ) {
        droppedArcs = addArcs(state, attacker, content.config.monsterArcDropAmount, content, false);
        state.stats.arcsEarnedFromDrops += droppedArcs;
      }
      const dropText = droppedArcs > 0 ? ` (+${droppedArcs} Arc)` : '';
      emitEvent(state, events, 'monster_defeated', `${attacker.name} defeated ${monster.name}!${dropText}`, {
        actorId: attacker.id,
        data: { monsterId: monster.id, monsterDefId: monster.defId, arcDrop: droppedArcs }
      });
    }
  }
}

function tryPushEnemyBack(
  state: GameState,
  attackerPos: Coord,
  target: ActionTarget,
  content: ContentBundle,
  events: GameEvent[]
): void {
  const pushFrom = target.targetBeast
    ? state.beast.health > 0
      ? state.beast.position
      : null
    : state.monsters.find((m) => m.id === target.monsterId)?.position ?? null;
  if (!pushFrom) return;

  const dx = Math.sign(pushFrom.x - attackerPos.x);
  const dy = Math.sign(pushFrom.y - attackerPos.y);
  if (Math.abs(dx) + Math.abs(dy) !== 1) return;

  const dest: Coord = { x: pushFrom.x + dx, y: pushFrom.y + dy };
  const fromTile = state.tiles[coordKey(pushFrom)];
  const destTile = state.tiles[coordKey(dest)];
  if (!fromTile || !destTile) return;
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
  if (!target || (!target.targetBeast && !target.monsterId)) {
    return { ok: false, error: 'Select a valid enemy target.' };
  }
  let targetPos: Coord | null = null;
  if (target.targetBeast) {
    if (!state.beast.awakened || state.beast.health <= 0) {
      return { ok: false, error: 'The Beast is not awakened.' };
    }
    targetPos = state.beast.position;
  } else if (target.monsterId) {
    const mon = state.monsters.find((m) => m.id === target.monsterId);
    if (!mon) return { ok: false, error: 'Target monster not found.' };
    targetPos = mon.position;
  }
  if (!targetPos) return { ok: false, error: 'Invalid target.' };

  if (cardDef.targeting === 'line_enemy') {
    const effectiveRange = cardDef.effect.isBowShot
      ? getBowRange(state, explorer, cardDef, content)
      : cardDef.range;
    const okLine = sameCoord(explorer.position, targetPos) || isInStraightLine(explorer.position, targetPos, effectiveRange);
    if (!okLine) {
      return { ok: false, error: `Target must be in a straight line within ${effectiveRange} tiles.` };
    }
    const los = hasBowLineOfSight(state, explorer.position, targetPos, content);
    if (!los.ok) return { ok: false, error: los.reason };
    return { ok: true };
  }

  if (manhattanDistance(explorer.position, targetPos) > cardDef.range) {
    return { ok: false, error: `Target is out of range (max ${cardDef.range}).` };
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
  if (active.arcs < cardDef.arcCost) {
    return {
      ok: false,
      state: next,
      events,
      error: `Not enough Arcs (needs ${cardDef.arcCost}, have ${active.arcs}).`
    };
  }

  // Validate targeting before spending Arcs
  let healTargetExplorer: ExplorerState | undefined;
  let monumentCoord: Coord | undefined;
  let aoeEnemyTargets: ActionTarget[] = [];

  if (cardDef.targeting === 'self') {
    if (cardDef.effect.heal) {
      healTargetExplorer = active;
    }
  } else if (cardDef.targeting === 'all_adjacent_enemies') {
    if (
      next.beast.awakened &&
      next.beast.health > 0 &&
      manhattanDistance(active.position, next.beast.position) <= cardDef.range
    ) {
      aoeEnemyTargets.push({ targetBeast: true });
    }
    for (const m of next.monsters) {
      if (manhattanDistance(active.position, m.position) <= cardDef.range) {
        aoeEnemyTargets.push({ monsterId: m.id });
      }
    }
    if (aoeEnemyTargets.length === 0) {
      return { ok: false, state: next, events, error: `No adjacent enemies in range for ${cardDef.name}.` };
    }
  } else if (cardDef.targeting === 'adjacent_enemy' || cardDef.targeting === 'line_enemy') {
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

  // Spend Arcs. Reusable cards STAY in hand (never enter draw or discard pile); earned cards go to discard.
  active.arcs -= cardDef.arcCost;
  if (!cardDef.reusable) {
    active.hand.splice(handIdx, 1);
    active.discard.push(cardInst);
  }
  next.stats.cardsPlayed += 1;

  emitEvent(next, events, 'card_played', `${active.name} played ${cardDef.name}.`, {
    actorId: active.id,
    data: { cardId: cardDef.id, arcCost: cardDef.arcCost, reusable: cardDef.reusable }
  });

  const eff = cardDef.effect;

  // Passive earned cards cycled from hand draw 1 replacement card (their passive is active while owned)
  if (cardDef.category === 'earned' && eff.passive) {
    drawCardsInternal(next, active, 1, content, events);
    return { ok: true, state: next, events };
  }

  if (eff.aoeAdjacent && eff.damage) {
    for (const enemyTarget of aoeEnemyTargets) {
      if (next.status !== 'active') break;
      dealDamageToEnemyTarget(next, active, enemyTarget, eff.damage, cardDef.name, content, events);
    }
  } else if (eff.damage && target) {
    const hits = eff.hits ?? 1;
    const heavyBonus =
      cardDef.id === 'heavy_strike' ? getRelicPassiveBonus(active, 'heavy_strike_bonus_damage', content) : 0;
    const bowMarkBonus = eff.isBowShot && active.nextBowShotBonusDamage > 0 ? active.nextBowShotBonusDamage : 0;
    if (bowMarkBonus > 0) {
      active.nextBowShotBonusDamage = 0;
    }
    const perHitDamage = eff.damage + heavyBonus + bowMarkBonus;

    for (let h = 0; h < hits; h++) {
      if (next.status !== 'active') break;
      if (target.monsterId && !next.monsters.some((m) => m.id === target.monsterId)) break;
      dealDamageToEnemyTarget(next, active, target, perHitDamage, cardDef.name, content, events);
    }

    if (eff.knockback && next.status === 'active') {
      tryPushEnemyBack(next, active.position, target, content, events);
    }
  }

  if (eff.slowTargetNextTurn && target) {
    if (target.targetBeast && next.beast.awakened && next.beast.health > 0) {
      next.beast.slowedNextTurn += eff.slowTargetNextTurn;
    } else if (target.monsterId) {
      const mon = next.monsters.find((m) => m.id === target.monsterId);
      if (mon) mon.slowedNextTurn += eff.slowTargetNextTurn;
    }
  }

  if (eff.nextBowShotBonusDamage) {
    active.nextBowShotBonusDamage += eff.nextBowShotBonusDamage;
  }

  if (eff.shield) {
    const cloakBonus = cardDef.id === 'shield' ? getRelicPassiveBonus(active, 'shield_bonus', content) : 0;
    active.shield = Math.max(active.shield, eff.shield + cloakBonus);
  }

  if (eff.pushImmune) {
    active.pushImmuneThisTurn = true;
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
      }
    } else {
      const pouchBonus = cardDef.id === 'heal' ? getRelicPassiveBonus(active, 'heal_bonus', content) : 0;
      healExplorerHealth(healTargetExplorer, eff.heal + pouchBonus);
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
  emitEvent(next, events, 'basic_strike', `${active.name} used Basic Attack.`, { actorId: active.id });
  dealDamageToEnemyTarget(next, active, target, content.config.basicStrikeDamage, 'Basic Attack', content, events);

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
    const hasAdjMon = state.monsters.some((m) => manhattanDistance(explorer.position, m.position) <= cardDef.range);
    return hasAdjBeast || hasAdjMon ? [{}] : [];
  }
  if (cardDef.targeting === 'adjacent_enemy' || cardDef.targeting === 'line_enemy') {
    const out: ActionTarget[] = [];
    if (state.beast.awakened && state.beast.health > 0) {
      if (isValidEnemyTarget(state, explorer, cardDef, { targetBeast: true }, content).ok) {
        out.push({ targetBeast: true });
      }
    }
    for (const m of state.monsters) {
      if (isValidEnemyTarget(state, explorer, cardDef, { monsterId: m.id }, content).ok) {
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
  if (manhattanDistance(from, goal) <= 1) return null;
  const visited = new Set<string>([coordKey(from)]);
  const queue: Array<{ coord: Coord; firstStep: Coord | null }> = [{ coord: from, firstStep: null }];

  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (cur.firstStep && manhattanDistance(cur.coord, goal) <= 1) {
      return cur.firstStep;
    }
    const curTile = state.tiles[coordKey(cur.coord)];
    if (!curTile) continue;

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
      queue.push({ coord: n, firstStep: cur.firstStep ?? n });
    }
  }
  return null;
}

/** Pure function running all monsters' phase (move 1 toward nearest explorer within 4, attack adjacent). */
export function runMonstersTurn(state: GameState, content: ContentBundle = loadContent()): ActionResult {
  const next = cloneState(state);
  const events: GameEvent[] = [];
  runMonstersTurnInternal(next, content, events);
  return { ok: true, state: next, events };
}

function runMonstersTurnInternal(state: GameState, content: ContentBundle, events: GameEvent[]): void {
  if (state.status !== 'active') return;

  for (const monster of state.monsters) {
    const living = getLivingExplorers(state);
    if (living.length === 0) break;

    const nearest = [...living].sort(
      (a, b) =>
        manhattanDistance(monster.position, a.position) - manhattanDistance(monster.position, b.position) ||
        a.id.localeCompare(b.id)
    )[0];
    const dist = manhattanDistance(monster.position, nearest.position);
    if (dist > content.config.monsterAggroRange) continue;

    const stepsAllowed = Math.max(0, content.config.monsterMoveSteps - monster.slowedNextTurn);
    monster.slowedNextTurn = 0;

    if (dist > 1 && stepsAllowed > 0) {
      for (let step = 0; step < stepsAllowed; step++) {
        if (manhattanDistance(monster.position, nearest.position) <= 1) break;
        const stepTo = stepEntityToward(state, monster.position, nearest.position, content, (c) => {
          const otherMonster = state.monsters.some((m) => m.id !== monster.id && sameCoord(m.position, c));
          const onBeast = state.beast.awakened && state.beast.health > 0 && sameCoord(state.beast.position, c);
          return otherMonster || onBeast;
        });
        if (stepTo) {
          monster.position = stepTo;
          emitEvent(state, events, 'monster_moved', `${monster.name} moved closer to ${nearest.name}.`, {
            actorId: monster.id,
            data: { to: { ...stepTo } }
          });
        }
      }
    }

    const adjTarget = getLivingExplorers(state)
      .filter((e) => manhattanDistance(monster.position, e.position) <= 1)
      .sort(
        (a, b) =>
          manhattanDistance(monster.position, a.position) - manhattanDistance(monster.position, b.position) ||
          a.health - b.health
      )[0];

    if (adjTarget) {
      const dealt = applyDamageToExplorer(
        state,
        adjTarget,
        monster.attack,
        { ignoresShield: false, source: monster.name },
        events
      );
      emitEvent(state, events, 'monster_attack', `${monster.name} attacked ${adjTarget.name} for ${dealt} damage.`, {
        actorId: monster.id,
        data: { targetExplorerId: adjTarget.id, damage: dealt }
      });

      const def = content.monsters.get(monster.defId);
      if (!adjTarget.knockedOut && def?.onHitEffect) {
        if (def.onHitEffect.kind === 'slow' || def.onHitEffect.kind === 'web') {
          adjTarget.speedPenaltyNextTurn += def.onHitEffect.amount;
        } else if (def.onHitEffect.kind === 'poison') {
          adjTarget.poisonRounds = Math.max(adjTarget.poisonRounds, def.onHitEffect.durationRounds);
        }
      }

      if (state.status !== 'active') return;
    }
  }
}

/** Pure function running the Beast's end-of-round phase (move 1, attack adjacent for 6, Roar at <= 20 HP). */
export function runBeastTurn(state: GameState, content: ContentBundle = loadContent()): ActionResult {
  const next = cloneState(state);
  const events: GameEvent[] = [];
  runBeastTurnInternal(next, content, events);
  return { ok: true, state: next, events };
}

function runBeastTurnInternal(state: GameState, content: ContentBundle, events: GameEvent[]): void {
  if (state.status !== 'active') return;
  if (!state.beast.awakened || state.beast.health <= 0) return;

  const living = getLivingExplorers(state);
  if (living.length === 0) return;

  const nearest = [...living].sort(
    (a, b) =>
      manhattanDistance(state.beast.position, a.position) - manhattanDistance(state.beast.position, b.position) ||
      a.id.localeCompare(b.id)
  )[0];

  const beastSteps = Math.max(0, content.beast.moveSteps - state.beast.slowedNextTurn);
  state.beast.slowedNextTurn = 0;

  if (manhattanDistance(state.beast.position, nearest.position) > 1 && beastSteps > 0) {
    for (let step = 0; step < beastSteps; step++) {
      if (manhattanDistance(state.beast.position, nearest.position) <= 1) break;
      const stepTo = stepEntityToward(state, state.beast.position, nearest.position, content, (c) =>
        state.monsters.some((m) => sameCoord(m.position, c))
      );
      if (stepTo) {
        state.beast.position = stepTo;
        emitEvent(state, events, 'beast_moved', `${state.beast.name} stalked closer to ${nearest.name}.`, {
          actorId: state.beast.id,
          data: { to: { ...stepTo } }
        });
      }
    }
  }

  const adjTarget = getLivingExplorers(state)
    .filter((e) => manhattanDistance(state.beast.position, e.position) <= 1)
    .sort(
      (a, b) =>
        manhattanDistance(state.beast.position, a.position) - manhattanDistance(state.beast.position, b.position) ||
        a.health - b.health
    )[0];

  if (adjTarget) {
    const dealt = applyDamageToExplorer(
      state,
      adjTarget,
      state.beast.attack,
      { ignoresShield: false, source: state.beast.name },
      events
    );
    emitEvent(state, events, 'beast_attack', `${state.beast.name} struck ${adjTarget.name} for ${dealt} damage!`, {
      actorId: state.beast.id,
      data: { targetExplorerId: adjTarget.id, damage: dealt }
    });
    if (state.status !== 'active') return;
  }

  if (state.beast.health <= content.beast.roarThreshold && state.beast.health > 0) {
    const roarTargets = getLivingExplorers(state);
    if (roarTargets.length > 0) {
      const victim = withRng(state, (r) => r.pick(roarTargets));
      state.beast.roarTriggeredCount += 1;
      const dealt = applyDamageToExplorer(
        state,
        victim,
        content.beast.roarDamage,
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

/** Ends the active explorer's turn (clears temporary card Speed bonuses), advances turn order, or runs end-of-round phases. */
export function endTurn(state: GameState, content: ContentBundle = loadContent()): ActionResult {
  const next = cloneState(state);
  const events: GameEvent[] = [];
  if (next.status !== 'active') {
    return { ok: false, state: next, events, error: 'Game has already ended.' };
  }

  // Remove temporary Speed & Bow Shot mark bonuses at the end of the turn they were played
  const finishing = getActiveExplorer(next);
  if (finishing) {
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

  // End of round: Monsters -> Beast -> Round + 1
  runMonstersTurnInternal(next, content, events);
  if (next.status === 'active') {
    runBeastTurnInternal(next, content, events);
  }
  if (next.status !== 'active') {
    return { ok: true, state: next, events };
  }

  emitEvent(next, events, 'round_ended', `Round ${next.round} ended.`);
  next.round += 1;

  const firstLiving = next.explorers.findIndex((e) => !e.knockedOut);
  if (firstLiving < 0) {
    checkWinOrLoss(next, events);
    return { ok: true, state: next, events };
  }
  next.activeExplorerIndex = firstLiving;
  startTurnInternal(next, content, events);
  if (next.status === 'active' && getActiveExplorer(next).knockedOut) {
    const follow = endTurn(next, content);
    return { ok: true, state: follow.state, events: [...events, ...follow.events] };
  }

  return { ok: true, state: next, events };
}
