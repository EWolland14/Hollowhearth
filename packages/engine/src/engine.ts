// Pure TypeScript rules engine for Hollowhearth (M1–M7).
// No rendering, DOM, or networking imports.

import { SeededRng } from './rng.js';
import { loadDefaultContent } from './content.js';
import {
  chebyshevDistance,
  coordKey,
  getNeighbors8,
  hasLineOfSight,
  initializeMap,
  isAdjacent,
  isAdjacentToExplored,
  isCardinalAdjacent,
  isTilePassableForPlayer,
  rerollSingleTile,
  revealDangerousTilesInRange,
  revealTile,
  sameCoord
} from './map.js';
import {
  addArcs,
  addMagic,
  applyPassiveTileRevealItems,
  checkCharacterUnlock,
  checkWinConditions,
  checkWizardUnlock,
  damageMonster,
  damagePlayer,
  drawCardsForPlayer,
  getActivePlayer,
  getLivingPlayers,
  getPlayerHandLimit,
  getPlayerItemLimit,
  grantItemToPlayer,
  healPlayer,
  isGameEnded,
  isOnSameTile,
  nextId,
  pushLog,
  withRng
} from './helpers.js';
import {
  growMonsterStat,
  moveSmallMonsterToward,
  runSmallMonsterPhase,
  spawnBiomeMonsterOnBlock,
  spawnMonster
} from './monsters.js';
import {
  buildBoss,
  buildHunterOverview,
  damageBoss,
  runBossRoundEnd,
  spawnBoss
} from './boss.js';
import type {
  ActionResult,
  CardDef,
  CardInstance,
  ContentBundle,
  Coord,
  DamageType,
  GameLogEntry,
  GameState,
  GameSummary,
  GeneralActionType,
  ItemInstance,
  MarketStockItem,
  PlayerIntent,
  PlayerSetup,
  PlayerState,
  Tile
} from './types.js';

export interface CreateGameOptions {
  seed: string;
  players: PlayerSetup[];
  content?: ContentBundle;
  /** Optional override for tests only (e.g. force traitor or non-traitor). */
  forceTraitorPlayerId?: string | null;
}

function createInitialStats() {
  return {
    damageDealt: 0,
    damageTaken: 0,
    buildingsBuilt: 0,
    arcsEarned: 0,
    cardsPlayed: 0,
    itemsUsed: 0,
    turnsTaken: 0,
    healingDone: 0,
    tilesExplored: 0,
    rangedAttacksMade: 0
  };
}

function rarityWeight(rarity: string): number {
  if (rarity === 'common') return 4;
  if (rarity === 'rare') return 2;
  return 1;
}

export function getEffectiveSpeed(player: PlayerState, content?: ContentBundle): number {
  let bonus = 0;
  if (content) {
    for (const inst of player.items) {
      const def = content.items.get(inst.itemId);
      if (def?.effect?.speedBonus) {
        bonus += Number(def.effect.speedBonus);
      }
    }
  }
  return Math.max(1, player.baseSpeed + player.speedModifier + bonus);
}

/** Priority 0: Market sells Items only. */
function generateMarketStock(
  content: ContentBundle,
  rng: SeededRng,
  nextIdFn: (prefix: string) => string
): MarketStockItem[] {
  const stock: MarketStockItem[] = [];
  const openItems = rng.shuffle(content.lists.openItems);
  const size = Math.min(content.config.market.stockSize, openItems.length);

  for (const item of openItems.slice(0, size)) {
    stock.push({
      id: nextIdFn('mkt'),
      kind: 'item',
      refId: item.id,
      price: content.config.market.pricesByRarity[item.rarity]
    });
  }
  return stock;
}

export function createGame(options: CreateGameOptions): GameState {
  const content = options.content ?? loadDefaultContent();
  const { minPlayers, maxPlayers } = content.config.game;

  if (options.players.length < minPlayers || options.players.length > maxPlayers) {
    throw new Error(`Hollowhearth requires ${minPlayers}-${maxPlayers} players.`);
  }

  const charIds = new Set<string>();
  for (const p of options.players) {
    const def = content.characters.get(p.characterId);
    if (!def) throw new Error(`Unknown character: ${p.characterId}`);
    if (charIds.has(p.characterId)) {
      throw new Error(`Duplicate character not allowed in room: ${p.characterId}`);
    }
    charIds.add(p.characterId);
  }

  const rng = new SeededRng(options.seed);
  let entityCounter = 1;
  const allocId = (prefix: string) => `${prefix}_${entityCounter++}`;

  // Fixed random turn order
  const turnOrder = rng.shuffle(options.players.map((p) => p.id));

  // Traitor assignment: 0% in 3-player, ~25% in 4-player using seeded RNG
  let traitorId: string | null = null;
  if (options.forceTraitorPlayerId !== undefined) {
    traitorId = options.players.length === 4 ? options.forceTraitorPlayerId : null;
  } else if (options.players.length === 4) {
    if (rng.chance(content.config.game.traitorChance4Player)) {
      traitorId = rng.pick(turnOrder);
    }
  }

  // Up to 3 traitor ability types in play, visible to all players at game start
  const traitorAbilityPoolInPlay = rng
    .shuffle(content.lists.traitorAbilities.map((a) => a.id))
    .slice(0, 3);
  const chosenTraitorAbilityId = traitorId ? rng.pick(traitorAbilityPoolInPlay) : null;

  // Build map
  const { tiles, exploredBlocks, bossTerritoryBlock } = initializeMap(content, rng);

  // Build boss
  const boss = buildBoss(content, rng);

  // Build players
  const players: Record<string, PlayerState> = {};
  const openActionCards = content.lists.openActionCards;

  // Place explorers neatly around the central Campfire (0,0) so they never stack on each other or cover the fire
  const campfireSeats: Coord[] = [
    { x: 1, y: 0 },
    { x: 0, y: 1 },
    { x: -1, y: 0 },
    { x: 0, y: -1 }
  ];

  for (let pIdx = 0; pIdx < options.players.length; pIdx++) {
    const setup = options.players[pIdx];
    const seat = campfireSeats[pIdx % campfireSeats.length];
    const charDef = content.characters.get(setup.characterId)!;
    const deck: CardInstance[] = [];

    // Priority 0: Fixed 8-card character deck (no open starter pool)
    const deckIds =
      charDef.deckCards && charDef.deckCards.length > 0
        ? charDef.deckCards
        : [
            ...charDef.exclusiveCards,
            'explore_region',
            'market_visit',
            'build_barricade',
            'build_lookout',
            'build_hearth_turret'
          ];

    for (const cid of deckIds) {
      const cardDef = content.cards.get(cid);
      if (cardDef) {
        deck.push({
          instanceId: allocId('card'),
          cardId: cardDef.id,
          kind: cardDef.type === 'character' ? 'character' : 'action',
          reusable: cardDef.reusable
        });
      }
    }

    const shuffledDeck = rng.shuffle(deck);
    // Always-available Basic Attack card (0 arcs, pinned in hand, never discarded)
    const basicAttackCard: CardInstance = {
      instanceId: allocId('card'),
      cardId: 'basic_attack',
      kind: 'action',
      reusable: true,
      alwaysInHand: true
    };
    const drawAtStart = Math.max(0, content.config.game.startingHandSize - 1);
    const startingHand = [basicAttackCard, ...shuffledDeck.splice(0, drawAtStart)];

    // Starting item
    const items: ItemInstance[] = [];
    const startItemDef = content.items.get(charDef.startingItem);
    if (startItemDef) {
      items.push({
        instanceId: allocId('item'),
        itemId: startItemDef.id,
        usesRemaining: startItemDef.uses,
        usedThisRound: false
      });
    }

    const isTraitor = setup.id === traitorId;
    players[setup.id] = {
      id: setup.id,
      name: setup.name,
      isBot: Boolean(setup.isBot),
      characterId: charDef.id,
      position: { ...seat },
      health: charDef.baseHealth ?? content.config.game.defaultBaseHealth,
      maxHealth: charDef.baseHealth ?? content.config.game.defaultBaseHealth,
      magic: charDef.baseMagic ?? content.config.game.defaultBaseMagic,
      maxMagic: content.config.game.maxMagic,
      arcs: charDef.startingArcs ?? content.config.game.startingArcs,
      baseSpeed: charDef.speed ?? 3,
      speedModifier: 0,
      eliminated: false,
      disconnected: false,
      isTraitor,
      traitorRevealed: false,
      traitorAbilityId: isTraitor ? chosenTraitorAbilityId : null,
      traitorSecretRevealUsedThisRound: false,
      isWizard: false,
      visitedScriptorium: false,
      deck: shuffledDeck,
      hand: startingHand,
      discard: [],
      items,
      bonusItemSlots: 0,
      unlockProgress: 0,
      unlockedAbility: false,
      unlockUsedCount: 0,
      sanctifiedGuardUsedThisRound: false,
      ironBodyUsedThisRound: false,
      bladeDanceUsedThisRound: false,
      riposteActive: false,
      stealthRounds: 0,
      defenseBonus: 0,
      defenseBonusRounds: 0,
      rootedTurns: 0,
      frozenTurns: 0,
      skipNextTurn: false,
      nextAttackTypeOverride: null,
      mirrorVeilTargetMonsterId: null,
      usedSignatureThisTurn: false,
      usedGeneralThisTurn: false,
      usedCardThisTurn: false,
      marketOpenThisTurn: false,
      generalActionsUsedThisTurn: [],
      freeMovesUsedThisTurn: 0,
      stats: createInitialStats()
    };
  }

  const eventDeck = rng.shuffle(content.lists.events.map((e) => e.id));
  const marketStock = generateMarketStock(content, rng, allocId);

  const state: GameState = {
    seed: options.seed,
    rngState: rng.state,
    nextEntityId: entityCounter,
    phase: 'active',
    outcome: 'none',
    outcomeReason: null,
    round: 1,
    turnOrder,
    activeTurnIndex: 0,
    players,
    tiles,
    exploredBlocks,
    bossTerritoryBlock,
    monsters: [],
    boss,
    campsite: {
      health: 12,
      maxHealth: 12,
      destroyed: false,
      upgrades: [],
      vaultItems: []
    },
    traitorPresent: traitorId !== null,
    traitorAbilityPoolInPlay,
    traitorSharedPowerActive: false,
    unmaskUsedInGame: false,
    eventDeck,
    eventDiscard: [],
    marketStock,
    pendingTrades: [],
    pendingExplore: null,
    timers: {
      turnSecondsElapsed: 0,
      tableIdleSecondsElapsed: 0,
      paused: false,
      pauseReason: 'none',
      disconnectedPlayerIds: []
    },
    log: [],
    secretPeekResults: {}
  };

  const initEvents: GameLogEntry[] = [];
  pushLog(
    state,
    initEvents,
    'game_started',
    `Hollowhearth began! Boss spotted in the Hunter Overview: ${boss.name} (Weakness: ${boss.weakness}).`,
    {
      data: {
        seed: options.seed,
        turnOrder,
        traitorAbilityPoolInPlay
      }
    }
  );

  // Priority 0: Campsite starts safe; first small monster spawns along each exit path on first entry

  // Run start-of-turn triggers for first active player
  beginPlayerTurn(state, content, initEvents);

  return state;
}

function beginPlayerTurn(state: GameState, content: ContentBundle, events: GameLogEntry[]): void {
  if (state.phase === 'ended') return;
  const active = getActivePlayer(state);
  if (!active || active.eliminated) return;

  active.usedSignatureThisTurn = false;
  active.usedGeneralThisTurn = false;
  active.usedCardThisTurn = false;
  active.marketOpenThisTurn = false;
  active.generalActionsUsedThisTurn = [];
  active.freeMovesUsedThisTurn = 0;
  active.speedModifier = 0;
  active.stats.turnsTaken += 1;
  state.pendingExplore = null;
  state.timers.turnSecondsElapsed = 0;

  // Priority 0: Start of turn automatically draws 1 card (if hand is full at 6, discards & logs "Hand full.")
  drawCardsForPlayer(state, active, 1, content, events);

  // Turn-start Arc income (rounds > 1)
  const turnArcs = content.config.game.turnStartArcIncome ?? 0;
  if (turnArcs > 0 && state.round > 1) {
    addArcs(state, active, turnArcs, events, 'Turn Income');
  }

  // Priority 0: Automatic start-of-turn location effects (Healing Shrine & Scriptorium)
  const curTile = state.tiles[coordKey(active.position)];
  if (curTile?.locationId === 'healing_shrine') {
    const contestedByBoss =
      state.boss.spawned && state.boss.position && sameCoord(state.boss.position, active.position);
    const contestedByMonster = state.monsters.some((m) => sameCoord(m.position, active.position));
    if (!contestedByBoss && !contestedByMonster && !curTile.locationVisitedThisRoundBy.includes(active.id)) {
      curTile.locationVisitedThisRoundBy.push(active.id);
      const healAmt = Number(content.locations.get('healing_shrine')?.effect.amount ?? 2);
      healPlayer(state, active, active, healAmt, content, events, 'Healing Shrine');
    }
  } else if (curTile?.locationId === 'scriptorium' && !active.visitedScriptorium) {
    active.visitedScriptorium = true;
    checkWizardUnlock(state, active, content, events);
  }

  // Brenna's active ability: Verdant Mend — at start of turn, restore 1 health to an adjacent ally
  const charDef = content.characters.get(active.characterId);
  if (charDef?.activeAbility.effect === 'turn_start_heal_adjacent_ally') {
    const injuredAlly = getLivingPlayers(state).find(
      (p) =>
        p.id !== active.id &&
        chebyshevDistance(active.position, p.position) <= 1 &&
        p.health < p.maxHealth
    );
    if (injuredAlly) {
      healPlayer(
        state,
        active,
        injuredAlly,
        charDef.activeAbility.amount ?? 1,
        content,
        events,
        'Verdant Mend'
      );
    }
  }

  // Check if active player is frozen or skipped by Hollow Roar
  if (active.skipNextTurn || active.frozenTurns > 0) {
    const reason = active.frozenTurns > 0 ? 'frozen' : 'stunned by Hollow Roar';
    active.skipNextTurn = false;
    if (active.frozenTurns > 0) active.frozenTurns -= 1;
    pushLog(state, events, 'turn_skipped', `${active.name} was ${reason} and skipped their turn!`, {
      actorId: active.id
    });
    finishPlayerTurn(state, content, events);
  }
}

/** Validate whether a player can spend a general action of the given type. */
function canUseGeneralAction(
  player: PlayerState,
  actionType: GeneralActionType,
  viaCard: boolean,
  content: ContentBundle
): { ok: boolean; reason?: string; usesBladeDance?: boolean } {
  // Seraphine's unlocked Blade Dance: once per round free attack without spending an action
  const charDef = content.characters.get(player.characterId);
  if (
    actionType === 'attack' &&
    player.unlockedAbility &&
    charDef?.unlock.effect.kind === 'free_attack_per_round' &&
    !player.bladeDanceUsedThisRound &&
    player.usedGeneralThisTurn
  ) {
    return { ok: true, usesBladeDance: true };
  }

  // TODO(TBD): Confirm whether Attack is the only action type allowed twice per turn with a card.
  if (
    actionType === 'attack' &&
    viaCard &&
    content.config.game.tbdAllowDuplicateAttackWithCard &&
    player.generalActionsUsedThisTurn.filter((a) => a === 'attack').length < 2
  ) {
    return { ok: true };
  }

  if (player.usedGeneralThisTurn) {
    return { ok: false, reason: 'General action already used this turn.' };
  }
  if (player.generalActionsUsedThisTurn.includes(actionType)) {
    return { ok: false, reason: `Cannot use ${actionType} twice in one turn.` };
  }
  return { ok: true };
}

function consumeGeneralAction(
  player: PlayerState,
  actionType: GeneralActionType,
  usesBladeDance = false
): void {
  if (usesBladeDance) {
    player.bladeDanceUsedThisRound = true;
    return;
  }
  player.usedGeneralThisTurn = true;
  player.generalActionsUsedThisTurn.push(actionType);
}

/** Validate whether a building can be placed or upgraded on target tile (also powers ghost preview). */
export function canPlaceBuilding(
  state: GameState,
  playerId: string,
  buildingId: string,
  target: Coord,
  content: ContentBundle = loadDefaultContent()
): { ok: boolean; isUpgrade: boolean; costArcs: number; reason?: string } {
  const player = state.players[playerId];
  if (!player || player.eliminated) {
    return { ok: false, isUpgrade: false, costArcs: 0, reason: 'Invalid player.' };
  }
  const bDef = content.buildings.get(buildingId);
  if (!bDef) {
    return { ok: false, isUpgrade: false, costArcs: 0, reason: `Unknown building: ${buildingId}` };
  }
  const tile = state.tiles[coordKey(target)];
  if (!tile || !tile.explored) {
    return { ok: false, isUpgrade: false, costArcs: 0, reason: 'Target tile must be explored.' };
  }
  if (tile.isCliff || tile.isWall) {
    return { ok: false, isUpgrade: false, costArcs: 0, reason: 'Cannot build on cliffs or walls.' };
  }
  if (chebyshevDistance(player.position, target) > 1) {
    return { ok: false, isUpgrade: false, costArcs: 0, reason: 'Can only build on your current or adjacent tile.' };
  }
  if (bDef.biome && bDef.biome !== tile.biome) {
    return {
      ok: false,
      isUpgrade: false,
      costArcs: bDef.cost.arcs,
      reason: `${bDef.name} can only be built in ${bDef.biome}.`
    };
  }
  if (tile.building) {
    if (tile.building.buildingId !== buildingId) {
      return {
        ok: false,
        isUpgrade: false,
        costArcs: bDef.cost.arcs,
        reason: 'Only one building type is allowed per tile.'
      };
    }
    if (tile.building.stage >= 2) {
      return {
        ok: false,
        isUpgrade: true,
        costArcs: bDef.cost.arcs,
        reason: 'Building is already at max stage (2).'
      };
    }
    if (player.arcs < bDef.cost.arcs) {
      return { ok: false, isUpgrade: true, costArcs: bDef.cost.arcs, reason: 'Not enough arcs.' };
    }
    return { ok: true, isUpgrade: true, costArcs: bDef.cost.arcs };
  }
  if (player.arcs < bDef.cost.arcs) {
    return { ok: false, isUpgrade: false, costArcs: bDef.cost.arcs, reason: 'Not enough arcs.' };
  }
  return { ok: true, isUpgrade: false, costArcs: bDef.cost.arcs };
}

function handleTileEntryEffects(
  state: GameState,
  player: PlayerState,
  tile: Tile,
  content: ContentBundle,
  events: GameLogEntry[]
): void {
  // Dangerous tile triggers and reveals permanently when stepped on
  if (tile.isDangerous) {
    const firstReveal = !tile.dangerRevealed;
    tile.dangerRevealed = true;
    const dmg = content.config.map.dangerousTileDamage;
    pushLog(
      state,
      events,
      'dangerous_tile_triggered',
      `${player.name} stepped onto a ${firstReveal ? 'hidden ' : ''}dangerous tile at (${tile.x}, ${tile.y})!`,
      { actorId: player.id, data: { x: tile.x, y: tile.y, firstReveal } }
    );
    damagePlayer(state, player, dmg, 'physical', content, events, 'Dangerous Terrain');
    if (player.eliminated || state.phase === 'ended') return;
  }

  // Priority 0: Passive crystal decor pickup (+2 Arcs automatically on entry)
  if (tile.explored && tile.hasCrystal && !tile.crystalHarvested) {
    tile.crystalHarvested = true;
    addArcs(state, player, content.config.map.crystalHarvestArcs, events, 'Crystal');
  }

  // Priority 0 Purposeful Opening Moves: first step onto one of the 3 marked exit paths awakens that biome's path
  if (tile.exitInfo && !tile.exitInfo.revealed) {
    tile.exitInfo.revealed = true;
    const roadNeighbors = Object.values(state.tiles).filter(
      (t) => t.regionId === tile.regionId && t.transition === 'road' && chebyshevDistance(tile, t) <= 2
    );
    for (const rt of roadNeighbors) {
      rt.explored = true;
    }
    const spawnSpot = roadNeighbors.find((rt) => !sameCoord(rt, player.position) && !rt.locationId) ?? roadNeighbors[0];
    if (spawnSpot) {
      spawnBiomeMonsterOnBlock(state, tile.exitInfo.biome, [{ x: spawnSpot.x, y: spawnSpot.y }], content, events, true);
    }
  }

  // Passive reveal items (e.g., Hollow Lantern)
  applyPassiveTileRevealItems(state, player, content);

  // Scriptorium visit for Wizard unlock
  if (tile.locationId === 'scriptorium' && !player.visitedScriptorium) {
    player.visitedScriptorium = true;
    pushLog(state, events, 'location_visited', `${player.name} studied at the Scriptorium.`, {
      actorId: player.id,
      data: { locationId: 'scriptorium' }
    });
    checkWizardUnlock(state, player, content, events);
  }

  // Boss territory entry spawns boss immediately!
  if (tile.isBossTerritory && !state.boss.spawned && !state.boss.defeated) {
    spawnBoss(state, content, events, `${player.name} entered the Boss Territory`);
  }
}

function resolveCardDisposal(state: GameState, player: PlayerState, card: CardInstance, events: GameLogEntry[]): void {
  // Priority 0: Basic Attack stays pinned in hand forever
  if (card.alwaysInHand || card.cardId === 'basic_attack') {
    return;
  }
  const idx = player.hand.findIndex((c) => c.instanceId === card.instanceId);
  if (idx >= 0) player.hand.splice(idx, 1);

  if (card.reusable) {
    // Priority 0: Used cards go to discard pile; reshuffled when deck empties
    player.discard.push(card);
  } else {
    pushLog(state, events, 'card_removed', `Single-use card ${card.cardId} was consumed and removed from the game.`, {
      actorId: player.id,
      data: { cardId: card.cardId }
    });
  }
}

export function applyIntent(
  state: GameState,
  intent: PlayerIntent,
  content: ContentBundle = loadDefaultContent()
): ActionResult {
  const events: GameLogEntry[] = [];
  if (state.phase === 'ended') {
    return { ok: false, error: 'Game has already ended.', events };
  }

  // Pause check: disconnect pause blocks actions; table-idle pause resumes on any action
  if (state.timers.paused) {
    if (state.timers.pauseReason === 'player_disconnect') {
      return { ok: false, error: 'Game is paused waiting for disconnected player(s) to reconnect.', events };
    }
    if (state.timers.pauseReason === 'table_idle') {
      state.timers.paused = false;
      state.timers.pauseReason = 'none';
      state.timers.tableIdleSecondsElapsed = 0;
      pushLog(state, events, 'game_resumed', 'Game resumed from idle pause.', { actorId: intent.playerId });
    }
  }

  const player = state.players[intent.playerId];
  if (!player) {
    return { ok: false, error: 'Player not found.', events };
  }
  if (player.eliminated) {
    return { ok: false, error: 'Eliminated players are spectators and cannot act.', events };
  }

  // Reset table idle timer on any valid actor input
  state.timers.tableIdleSecondsElapsed = 0;

  // Trade accept/decline can be done by the trade recipient even off-turn
  if (intent.type === 'trade_accept' || intent.type === 'trade_decline') {
    return handleTradeResponse(state, intent, content, events);
  }

  // Active turn enforcement
  const active = getActivePlayer(state);
  if (active.id !== player.id) {
    return { ok: false, error: `It is ${active.name}'s turn, not ${player.name}'s.`, events };
  }

  let result: ActionResult;
  switch (intent.type) {
    case 'move':
      result = handleMove(state, player, intent.target, content, events);
      break;
    case 'draw':
      result = handleDraw(state, player, content, events);
      break;
    case 'explore':
      result = handleExplore(state, player, intent.target, Boolean(intent.reroll), content, events);
      break;
    case 'explore_reroll':
      result = handleExploreReroll(state, player, content, events);
      break;
    case 'build':
      result = handleBuild(state, player, intent.buildingId, intent.target, content, events);
      break;
    case 'attack':
      result = handleAttack(state, player, intent, content, events);
      break;
    case 'signature':
      result = handleSignature(state, player, intent, content, events);
      break;
    case 'play_card':
      result = handlePlayCard(state, player, intent, content, events);
      break;
    case 'use_item':
      result = handleUseItem(state, player, intent, content, events);
      break;
    case 'cast_spell':
      result = handleCastSpell(state, player, intent, content, events);
      break;
    case 'harvest_crystal':
      result = handleHarvestCrystal(state, player, content, events);
      break;
    case 'visit_location':
      result = handleVisitLocation(state, player, intent.marketBuyId, content, events);
      break;
    case 'pickup_dropped_item':
      result = handlePickupDroppedItem(state, player, intent.itemInstanceId, content, events);
      break;
    case 'campsite_upgrade':
      result = handleCampsiteUpgrade(state, player, intent.upgradeId, content, events);
      break;
    case 'vault_store':
      result = handleVaultStore(state, player, intent.itemInstanceId, content, events);
      break;
    case 'vault_take':
      result = handleVaultTake(state, player, intent.itemInstanceId, content, events);
      break;
    case 'trade_offer':
      result = handleTradeOffer(state, player, intent, content, events);
      break;
    case 'traitor_ability':
      result = handleTraitorAbility(state, player, intent, content, events);
      break;
    case 'traitor_secret_reveal':
      result = handleTraitorSecretReveal(state, player, intent, events);
      break;
    case 'unmask':
      result = handleUnmask(state, player, intent.targetPlayerId, content, events);
      break;
    case 'end_turn':
      finishPlayerTurn(state, content, events);
      return { ok: true, events };
  }

  // If the active player died on their own turn (e.g. dangerous tile, failed Unmask), advance turn immediately
  if (result.ok && state.phase === 'active' && getActivePlayer(state)?.eliminated) {
    finishPlayerTurn(state, content, events);
  }
  return result;
}

function handleMove(
  state: GameState,
  player: PlayerState,
  target: Coord,
  content: ContentBundle,
  events: GameLogEntry[]
): ActionResult {
  if (player.rootedTurns > 0) {
    return { ok: false, error: 'You are rooted and cannot move this turn.', events };
  }
  const speedCap = getEffectiveSpeed(player, content);
  if (player.freeMovesUsedThisTurn >= speedCap) {
    return { ok: false, error: `Out of range. Speed is ${speedCap}.`, events };
  }
  if (!isCardinalAdjacent(player.position, target)) {
    return { ok: false, error: `Out of range. Speed is ${speedCap}.`, events };
  }
  const currentTile = state.tiles[coordKey(player.position)];
  const tile = state.tiles[coordKey(target)];
  if (!tile) {
    return { ok: false, error: 'Target tile is out of map bounds.', events };
  }
  if (!tile.explored) {
    return { ok: false, error: 'Target tile is unexplored. Use Explore to inspect it first.', events };
  }
  if (!isTilePassableForPlayer(tile, false)) {
    return { ok: false, error: 'Movement blocked by cliff or wall.', events };
  }
  // Multi-tile walkable structure rule: crossing a structure boundary (in OR out) requires an entrance doorway
  if (
    tile.structureId &&
    tile.structureRole === 'interior' &&
    currentTile?.structureId !== tile.structureId
  ) {
    return { ok: false, error: `Enter ${tile.structureName ?? 'the structure'} through its doorway.`, events };
  }
  if (
    currentTile?.structureId &&
    currentTile.structureRole === 'interior' &&
    tile.structureId !== currentTile.structureId
  ) {
    return { ok: false, error: `Exit ${currentTile.structureName ?? 'the structure'} through its doorway.`, events };
  }
  // Ruin Sentry trait blocks its tile
  const blockingSentry = state.monsters.find(
    (m) => m.trait === 'block_tile' && sameCoord(m.position, target)
  );
  if (blockingSentry) {
    return { ok: false, error: `Tile is blocked by ${blockingSentry.name}.`, events };
  }

  player.position = { ...target };
  player.freeMovesUsedThisTurn += 1;
  pushLog(state, events, 'player_moved', `${player.name} moved to (${target.x}, ${target.y}).`, {
    actorId: player.id,
    data: { target }
  });

  // Dynamic biome/surface Speed effects
  if (tile.surface === 'ice' && player.speedModifier >= 0 && player.baseSpeed > 1) {
    player.speedModifier = -1;
    pushLog(state, events, 'speed_changed', `${player.name} slipped on frost (-1 Speed).`, {
      actorId: player.id,
      data: { delta: -1, reason: 'Frozen Ground', newSpeed: getEffectiveSpeed(player), pos: { ...target } }
    });
  } else if (tile.transition === 'road' && player.speedModifier <= 0) {
    player.speedModifier = 1;
    pushLog(state, events, 'speed_changed', `${player.name} gained +1 Speed on the Stone Road.`, {
      actorId: player.id,
      data: { delta: 1, reason: 'Stone Road', newSpeed: getEffectiveSpeed(player), pos: { ...target } }
    });
  }

  handleTileEntryEffects(state, player, tile, content, events);
  return { ok: true, events };
}

function handleDraw(
  state: GameState,
  player: PlayerState,
  content: ContentBundle,
  events: GameLogEntry[]
): ActionResult {
  const check = canUseGeneralAction(player, 'draw', false, content);
  if (!check.ok) return { ok: false, error: check.reason, events };

  const limit = getPlayerHandLimit(state, player, content);
  if (player.hand.length >= limit) {
    return { ok: false, error: `Hand limit (${limit}) reached.`, events };
  }

  const drawn = drawCardsForPlayer(state, player, 1, content, events);
  if (drawn.length === 0) {
    return { ok: false, error: 'No cards left in deck to draw.', events };
  }
  consumeGeneralAction(player, 'draw');
  return { ok: true, events };
}

function handleExplore(
  state: GameState,
  player: PlayerState,
  target: Coord,
  rerollImmediately: boolean,
  content: ContentBundle,
  events: GameLogEntry[]
): ActionResult {
  const check = canUseGeneralAction(player, 'explore', false, content);
  if (!check.ok) return { ok: false, error: check.reason, events };

  const tile = state.tiles[coordKey(target)];
  if (!tile) {
    return { ok: false, error: 'Target tile is out of bounds.', events };
  }
  if (tile.explored) {
    return { ok: false, error: 'Target tile is already explored.', events };
  }
  if (!isAdjacentToExplored(state.tiles, target)) {
    return { ok: false, error: 'Explore target must be adjacent to the explored area.', events };
  }

  const revealedTiles = revealTile(state, target);
  player.stats.tilesExplored += revealedTiles.length;
  consumeGeneralAction(player, 'explore');
  const exploreArcs = content.config.game.exploreArcReward ?? 0;
  if (exploreArcs > 0) {
    addArcs(state, player, exploreArcs, events, 'Discovery');
  }

  const revealedTarget = state.tiles[coordKey(target)]!;
  state.pendingExplore = {
    playerId: player.id,
    blockX: target.x,
    blockY: target.y,
    targetCoord: { ...target },
    biome: revealedTarget.biome,
    rerolled: false
  };

  pushLog(
    state,
    events,
    'block_explored',
    `${player.name} explored (${target.x}, ${target.y}) revealing ${revealedTarget.biome.replace(/_/g, ' ')}.`,
    {
      actorId: player.id,
      data: { blockX: target.x, blockY: target.y, biome: revealedTarget.biome, tileCount: revealedTiles.length }
    }
  );

  // Optional immediate reroll if requested and affordable
  if (rerollImmediately) {
    const rerollRes = handleExploreReroll(state, player, content, events);
    if (!rerollRes.ok) return rerollRes;
  }

  // Move player onto explored tile if cardinally adjacent & passable (never diagonal!)
  const finalTile = state.tiles[coordKey(target)]!;
  if (isCardinalAdjacent(player.position, target) && isTilePassableForPlayer(finalTile, false)) {
    player.position = { ...target };
    handleTileEntryEffects(state, player, finalTile, content, events);
  }

  // Spawn a biome monster with ~40% odds on newly explored wilderness tiles so the board stays tactical
  if (finalTile.biome !== 'campsite' && !finalTile.isBossTerritory && withRng(state, (r) => r.chance(0.42))) {
    spawnBiomeMonsterOnBlock(
      state,
      finalTile.biome,
      [{ x: finalTile.x, y: finalTile.y }],
      content,
      events
    );
  }

  checkCharacterUnlock(state, player, content, events);
  return { ok: true, events };
}

function handleExploreReroll(
  state: GameState,
  player: PlayerState,
  content: ContentBundle,
  events: GameLogEntry[]
): ActionResult {
  const pending = state.pendingExplore;
  if (!pending || pending.playerId !== player.id) {
    return { ok: false, error: 'No recent Explore block available to reroll.', events };
  }
  if (pending.rerolled) {
    return { ok: false, error: 'Block can only be rerolled once per Explore.', events };
  }
  const cost = content.config.game.exploreRerollArcCost;
  if (player.arcs < cost) {
    return { ok: false, error: `Rerolling an explored block costs ${cost} arcs.`, events };
  }
  const isBossBlock =
    pending.blockX === state.bossTerritoryBlock.blockX &&
    pending.blockY === state.bossTerritoryBlock.blockY;
  if (isBossBlock) {
    return { ok: false, error: 'Cannot reroll the Boss Territory block.', events };
  }

  player.arcs -= cost;
  const newBiome = withRng(state, (rng) =>
    rerollSingleTile(state, content, rng, pending.targetCoord, pending.biome)
  );
  pending.biome = newBiome;
  pending.rerolled = true;

  pushLog(
    state,
    events,
    'block_rerolled',
    `${player.name} spent ${cost} arcs to reroll block (${pending.blockX}, ${pending.blockY}) into ${newBiome}!`,
    { actorId: player.id, data: { blockX: pending.blockX, blockY: pending.blockY, biome: newBiome } }
  );
  return { ok: true, events };
}

function handleBuild(
  state: GameState,
  player: PlayerState,
  buildingId: string,
  target: Coord,
  content: ContentBundle,
  events: GameLogEntry[]
): ActionResult {
  const genCheck = canUseGeneralAction(player, 'build', false, content);
  if (!genCheck.ok) return { ok: false, error: genCheck.reason, events };

  const validation = canPlaceBuilding(state, player.id, buildingId, target, content);
  if (!validation.ok) return { ok: false, error: validation.reason, events };

  const bDef = content.buildings.get(buildingId)!;
  const tile = state.tiles[coordKey(target)]!;

  player.arcs -= validation.costArcs;
  consumeGeneralAction(player, 'build');

  if (validation.isUpgrade && tile.building) {
    tile.building.stage = Math.min(2, tile.building.stage + 1) as 1 | 2;
    tile.building.health = tile.building.maxHealth;
    pushLog(
      state,
      events,
      'building_upgraded',
      `${player.name} upgraded ${bDef.name} at (${target.x}, ${target.y}) to Stage ${tile.building.stage}!`,
      { actorId: player.id, data: { buildingId, stage: tile.building.stage, target } }
    );
  } else {
    tile.hasRubble = false;
    tile.building = {
      id: nextId(state, 'bld'),
      buildingId: bDef.id,
      stage: 1,
      health: bDef.maxHealth,
      maxHealth: bDef.maxHealth,
      ownerId: player.id
    };
    player.stats.buildingsBuilt += 1;
    pushLog(
      state,
      events,
      'building_placed',
      `${player.name} built ${bDef.name} (Stage 1) at (${target.x}, ${target.y}).`,
      { actorId: player.id, data: { buildingId, stage: 1, target } }
    );
  }
  return { ok: true, events };
}

function handleAttack(
  state: GameState,
  player: PlayerState,
  intent: Extract<PlayerIntent, { type: 'attack' }>,
  content: ContentBundle,
  events: GameLogEntry[]
): ActionResult {
  const genCheck = canUseGeneralAction(player, 'attack', false, content);
  if (!genCheck.ok) return { ok: false, error: genCheck.reason, events };

  const charDef = content.characters.get(player.characterId)!;
  let damage = charDef.basicAttackDamage;
  let damageType: DamageType = charDef.basicAttackType;
  let range = charDef.basicAttackRange;
  let isRanged = range >= 2;
  let usedWeaponItem: ItemInstance | null = null;

  if (intent.itemInstanceId) {
    const inst = player.items.find((i) => i.instanceId === intent.itemInstanceId);
    if (!inst) return { ok: false, error: 'Weapon item not found in inventory.', events };
    const itemDef = content.items.get(inst.itemId);
    if (!itemDef || itemDef.effect.kind !== 'weapon') {
      return { ok: false, error: 'Selected item is not a weapon.', events };
    }
    damage = (itemDef.effect.amount as number) ?? damage;
    damageType = (itemDef.effect.damageType as DamageType) ?? damageType;
    range = (itemDef.effect.range as number) ?? range;
    isRanged = Boolean(itemDef.effect.ranged);
    usedWeaponItem = inst;
  }

  // Corin's Hawk Eye: ranged attacks gain +1 range
  if (isRanged && charDef.activeAbility.effect === 'ranged_bonus_range') {
    range += charDef.activeAbility.amount ?? 1;
  }

  // Determine target position
  let targetPos: Coord | null = null;
  let targetMonster = intent.targetMonsterId
    ? state.monsters.find((m) => m.id === intent.targetMonsterId)
    : undefined;
  let targetPlayer = intent.targetPlayerId ? state.players[intent.targetPlayerId] : undefined;

  if (intent.targetBoss) {
    if (!state.boss.spawned || state.boss.defeated || !state.boss.position) {
      return { ok: false, error: 'Boss is not currently on the board.', events };
    }
    targetPos = state.boss.position;
  } else if (targetMonster) {
    targetPos = targetMonster.position;
  } else if (targetPlayer) {
    // Section 16: Explorers cannot attack each other; only the traitor can attack other players.
    if (!player.isTraitor) {
      return { ok: false, error: 'Explorers cannot attack other explorers.', events };
    }
    if (targetPlayer.id === player.id || targetPlayer.eliminated) {
      return { ok: false, error: 'Invalid player target.', events };
    }
    targetPos = targetPlayer.position;
  } else {
    return { ok: false, error: 'Must specify a monster, boss, or (as traitor) player target.', events };
  }

  const dist = chebyshevDistance(player.position, targetPos);
  if (dist > range) {
    return { ok: false, error: `Target is out of range (${dist} > ${range}).`, events };
  }
  if (!hasLineOfSight(state.tiles, player.position, targetPos, false)) {
    return { ok: false, error: 'Line of sight is blocked by a cliff, wall, or barrier.', events };
  }

  consumeGeneralAction(player, 'attack', genCheck.usesBladeDance);
  if (isRanged) {
    player.stats.rangedAttacksMade += 1;
  }

  // Seraphine's Whirlwind Blades: melee attacks strike twice
  const strikes = !isRanged && charDef.activeAbility.effect === 'double_melee_hit' ? 2 : 1;

  for (let s = 0; s < strikes; s++) {
    if (state.phase === 'ended') break;
    if (intent.targetBoss) {
      damageBoss(state, player, damage, damageType, content, events, `${player.name}'s Attack`);
    } else if (targetMonster && targetMonster.health > 0) {
      damageMonster(state, player, targetMonster, damage, damageType, content, events, `${player.name}'s Attack`);
    } else if (targetPlayer && !targetPlayer.eliminated) {
      const dealt = damagePlayer(state, targetPlayer, damage, damageType, content, events, player.name);
      player.stats.damageDealt += dealt;
    }
  }

  // Consume single-use weapon item (e.g. Thornbow Arrow)
  if (usedWeaponItem) {
    player.stats.itemsUsed += 1;
    if (usedWeaponItem.usesRemaining !== null) {
      usedWeaponItem.usesRemaining -= 1;
      if (usedWeaponItem.usesRemaining <= 0) {
        player.items = player.items.filter((i) => i.instanceId !== usedWeaponItem!.instanceId);
      }
    }
  }

  checkCharacterUnlock(state, player, content, events);
  return { ok: true, events };
}

function handleSignature(
  state: GameState,
  player: PlayerState,
  intent: Extract<PlayerIntent, { type: 'signature' }>,
  content: ContentBundle,
  events: GameLogEntry[]
): ActionResult {
  if (player.usedSignatureThisTurn) {
    return { ok: false, error: 'Signature action already used this turn.', events };
  }

  const charDef = content.characters.get(player.characterId)!;
  const sig = charDef.signatureAction;

  switch (sig.effect) {
    case 'place_barrier': {
      // Aldric: Holy Bulwark — place Barrier token on adjacent tile for 2 rounds
      const target = intent.target;
      if (!target || !isAdjacent(player.position, target)) {
        return { ok: false, error: 'Holy Bulwark requires an adjacent tile target.', events };
      }
      const tile = state.tiles[coordKey(target)];
      if (!tile || !tile.explored || tile.isCliff || tile.isWall) {
        return { ok: false, error: 'Invalid tile for Holy Bulwark.', events };
      }
      tile.barrier = {
        id: nextId(state, 'bar'),
        roundsRemaining: sig.durationRounds ?? 2,
        ownerId: player.id
      };
      player.usedSignatureThisTurn = true;
      pushLog(state, events, 'signature_action', `${player.name} cast Holy Bulwark on (${target.x}, ${target.y})!`, {
        actorId: player.id,
        data: { signatureId: sig.id, target }
      });
      return { ok: true, events };
    }

    case 'move_and_reveal': {
      // Kestrel: Silent Step — move up to 2 tiles and reveal tile landed on; Ghost Path unlock phases cliff once/game
      const target = intent.target;
      const maxRange = sig.range ?? 2;
      if (!target || chebyshevDistance(player.position, target) < 1 || chebyshevDistance(player.position, target) > maxRange) {
        return { ok: false, error: `Silent Step moves 1-${maxRange} tiles.`, events };
      }
      const tile = state.tiles[coordKey(target)];
      if (!tile || tile.isWall) {
        return { ok: false, error: 'Cannot Silent Step onto out-of-bounds or wall.', events };
      }
      const canPhaseCliff =
        player.unlockedAbility &&
        charDef.unlock.effect.kind === 'phase_cliff_once' &&
        player.unlockUsedCount < (charDef.unlock.effect.usesPerGame ?? 1);
      const pathCrossesCliff = tile.isCliff || !hasLineOfSight(state.tiles, player.position, target, false);

      if (tile.isCliff) {
        return { ok: false, error: 'Cannot land directly on a cliff tile.', events };
      }
      if (pathCrossesCliff && !canPhaseCliff) {
        return { ok: false, error: 'Path is blocked by a cliff (Ghost Path not unlocked or already used).', events };
      }
      if (pathCrossesCliff && canPhaseCliff) {
        player.unlockUsedCount += 1;
        pushLog(state, events, 'ghost_path_used', `${player.name} phased through cliffs with Ghost Path!`, {
          actorId: player.id
        });
      }

      if (!tile.explored) {
        tile.explored = true;
        player.stats.tilesExplored += 1;
      }
      player.position = { ...target };
      player.usedSignatureThisTurn = true;
      pushLog(state, events, 'signature_action', `${player.name} used Silent Step to (${target.x}, ${target.y}).`, {
        actorId: player.id,
        data: { signatureId: sig.id, target }
      });
      handleTileEntryEffects(state, player, tile, content, events);
      checkCharacterUnlock(state, player, content, events);
      return { ok: true, events };
    }

    case 'counter_stance': {
      // Seraphine: Riposte — when attacked in melee, counter with Blade 2
      player.riposteActive = true;
      player.usedSignatureThisTurn = true;
      pushLog(state, events, 'signature_action', `${player.name} entered Riposte stance!`, {
        actorId: player.id,
        data: { signatureId: sig.id }
      });
      return { ok: true, events };
    }

    case 'damage_and_knockback': {
      // Dorvan: Stone Strike — Blunt 3 to adjacent monster/boss, knock back monster 1 tile
      const dmg = sig.amount ?? 3;
      const dmgType = sig.damageType ?? 'physical';
      if (intent.targetBoss) {
        if (!state.boss.spawned || !state.boss.position || chebyshevDistance(player.position, state.boss.position) > 1) {
          return { ok: false, error: 'Boss must be adjacent for Stone Strike.', events };
        }
        player.usedSignatureThisTurn = true;
        damageBoss(state, player, dmg, dmgType, content, events, 'Stone Strike');
        return { ok: true, events };
      }
      const monster = state.monsters.find((m) => m.id === intent.targetMonsterId);
      if (!monster || chebyshevDistance(player.position, monster.position) > 1) {
        return { ok: false, error: 'Stone Strike requires an adjacent monster.', events };
      }
      player.usedSignatureThisTurn = true;
      damageMonster(state, player, monster, dmg, dmgType, content, events, 'Stone Strike');
      if (monster.health > 0) {
        const dx = Math.sign(monster.position.x - player.position.x);
        const dy = Math.sign(monster.position.y - player.position.y);
        const pushed = { x: monster.position.x + dx, y: monster.position.y + dy };
        const pushedTile = state.tiles[coordKey(pushed)];
        if (pushedTile && pushedTile.explored && !pushedTile.isCliff && !pushedTile.isWall) {
          monster.position = pushed;
          pushLog(state, events, 'knockback', `${monster.name} was knocked back to (${pushed.x}, ${pushed.y})!`, {
            actorId: player.id
          });
        }
      }
      return { ok: true, events };
    }

    case 'heal_allies': {
      // Brenna: Healing Wind — restore 2 HP to up to 2 allies within 2 tiles (+1 magic each with Grove Keeper)
      const range = sig.range ?? 2;
      const maxTargets = sig.maxTargets ?? 2;
      const amount = sig.amount ?? 2;
      let targetIds = intent.targetPlayerIds ?? [];
      if (targetIds.length === 0) {
        targetIds = getLivingPlayers(state)
          .filter((p) => chebyshevDistance(player.position, p.position) <= range && p.health < p.maxHealth)
          .slice(0, maxTargets)
          .map((p) => p.id);
        if (targetIds.length === 0) targetIds = [player.id];
      }
      const validTargets = targetIds
        .slice(0, maxTargets)
        .map((id) => state.players[id])
        .filter((p) => p && !p.eliminated && chebyshevDistance(player.position, p.position) <= range);
      if (validTargets.length === 0) {
        return { ok: false, error: 'No valid allies within range 2 for Healing Wind.', events };
      }
      player.usedSignatureThisTurn = true;
      for (const ally of validTargets) {
        healPlayer(state, player, ally, amount, content, events, 'Healing Wind');
        if (player.unlockedAbility && charDef.unlock.effect.kind === 'healing_wind_restores_magic') {
          const mGain = addMagic(ally, charDef.unlock.effect.amount ?? 1);
          if (mGain > 0) {
            pushLog(state, events, 'magic_gained', `Grove Keeper restored ${mGain} magic to ${ally.name}!`, {
              actorId: player.id
            });
          }
        }
      }
      return { ok: true, events };
    }

    case 'ranged_attack_ignore_cover': {
      // Corin: Aimed Shot — Pierce 3 at range 3, ignores cover
      const range = sig.range ?? 3;
      const dmg = sig.amount ?? 3;
      const dmgType = sig.damageType ?? 'physical';
      if (intent.targetBoss) {
        if (!state.boss.spawned || !state.boss.position || chebyshevDistance(player.position, state.boss.position) > range) {
          return { ok: false, error: `Boss is not within range ${range} for Aimed Shot.`, events };
        }
        player.usedSignatureThisTurn = true;
        player.stats.rangedAttacksMade += 1;
        damageBoss(state, player, dmg, dmgType, content, events, 'Aimed Shot');
        checkCharacterUnlock(state, player, content, events);
        return { ok: true, events };
      }
      const monster = state.monsters.find((m) => m.id === intent.targetMonsterId);
      if (!monster || chebyshevDistance(player.position, monster.position) > range) {
        return { ok: false, error: `Aimed Shot requires a monster within range ${range}.`, events };
      }
      player.usedSignatureThisTurn = true;
      player.stats.rangedAttacksMade += 1;
      damageMonster(state, player, monster, dmg, dmgType, content, events, 'Aimed Shot');
      checkCharacterUnlock(state, player, content, events);
      return { ok: true, events };
    }

    default:
      return { ok: false, error: `Unsupported signature action: ${sig.effect}`, events };
  }
}

function handlePlayCard(
  state: GameState,
  player: PlayerState,
  intent: Extract<PlayerIntent, { type: 'play_card' }>,
  content: ContentBundle,
  events: GameLogEntry[]
): ActionResult {
  const cardInst = player.hand.find((c) => c.instanceId === intent.cardInstanceId);
  if (!cardInst) {
    return { ok: false, error: 'Card not found in hand.', events };
  }

  // Priority 0: Exactly 1 card play per turn (Seraphine's unlocked Blade Dance grants 1 free attack per round)
  if (player.usedCardThisTurn) {
    const charDef = content.characters.get(player.characterId);
    const cardDefCheck = content.cards.get(cardInst.cardId);
    const isAttackKind =
      cardDefCheck &&
      ['basic_attack', 'damage', 'multi_damage', 'aoe_damage', 'charge_attack', 'damage_and_knockback'].includes(
        String(cardDefCheck.effect.kind)
      );
    const canBladeDance =
      Boolean(isAttackKind) &&
      player.unlockedAbility &&
      charDef?.unlock.effect.kind === 'free_attack_per_round' &&
      !player.bladeDanceUsedThisRound;
    if (!canBladeDance) {
      return { ok: false, error: 'You already played a card this turn.', events };
    }
  }

  // If it's a spell card, delegate to cast_spell
  if (cardInst.kind === 'spell') {
    const spell = content.lists.spells.find((s) => s.cardId === cardInst.cardId);
    if (!spell) return { ok: false, error: 'Spell definition not found.', events };
    return handleCastSpell(
      state,
      player,
      {
        type: 'cast_spell',
        playerId: player.id,
        spellId: spell.id,
        target: intent.target,
        targetMonsterId: intent.targetMonsterId,
        targetBoss: intent.targetBoss,
        targetPlayerId: intent.targetPlayerId
      },
      content,
      events
    );
  }

  const cardDef: CardDef | undefined = content.cards.get(cardInst.cardId);
  if (!cardDef) return { ok: false, error: 'Card definition not found.', events };

  // Priority 0: Basic Attack delegates directly to handleAttack (costs 0 arcs, never leaves hand)
  if (cardDef.effect.kind === 'basic_attack') {
    const atkRes = handleAttack(
      state,
      player,
      {
        type: 'attack',
        playerId: player.id,
        targetMonsterId: intent.targetMonsterId,
        targetBoss: intent.targetBoss,
        targetPlayerId: intent.targetPlayerId
      },
      content,
      events
    );
    if (atkRes.ok) {
      player.usedCardThisTurn = true;
      player.stats.cardsPlayed += 1;
    }
    return atkRes;
  }

  // Priority 0: Explore card reveals region contents (monsters, items, dangers) within reach
  if (cardDef.effect.kind === 'explore_region') {
    if (player.arcs < cardDef.arcCost) {
      return { ok: false, error: `Not enough arcs (needs ${cardDef.arcCost}).`, events };
    }
    const target = intent.target;
    if (!target) return { ok: false, error: 'Select an unexplored region tile to explore.', events };
    const expRes = handleExplore(state, player, target, false, content, events);
    if (!expRes.ok) return expRes;
    player.arcs = Math.max(0, player.arcs - cardDef.arcCost);
    player.usedCardThisTurn = true;
    player.stats.cardsPlayed += 1;
    resolveCardDisposal(state, player, cardInst, events);
    return expRes;
  }

  // Priority 0: Build cards (Barricade, Lookout, Hearth Turret)
  if (cardDef.effect.kind === 'place_building') {
    const buildingId = String(cardDef.effect.buildingId ?? '');
    const target = intent.target ?? player.position;
    const bldRes = handleBuild(state, player, buildingId, target, content, events);
    if (!bldRes.ok) return bldRes;
    player.usedCardThisTurn = true;
    player.stats.cardsPlayed += 1;
    resolveCardDisposal(state, player, cardInst, events);
    return bldRes;
  }

  const isAttackCard = ['damage', 'multi_damage', 'aoe_damage', 'charge_attack', 'damage_and_knockback'].includes(
    String(cardDef.effect.kind)
  );
  const actionBucket: GeneralActionType = isAttackCard ? 'attack' : 'draw';
  const genCheck = canUseGeneralAction(player, actionBucket, true, content);
  if (!genCheck.ok) return { ok: false, error: genCheck.reason, events };

  if (player.arcs < cardDef.arcCost) {
    return { ok: false, error: `Not enough arcs (needs ${cardDef.arcCost}).`, events };
  }

  const eff = cardDef.effect;
  switch (eff.kind) {
    case 'market_visit': {
      const tile = state.tiles[coordKey(player.position)];
      if (!tile || tile.locationId !== 'market') {
        return { ok: false, error: 'Stand on a Market tile to play Market Visit.', events };
      }
      player.arcs -= cardDef.arcCost;
      player.marketOpenThisTurn = true;
      pushLog(state, events, 'market_opened', `${player.name} visited the Market stalls.`, {
        actorId: player.id
      });
      break;
    }
    case 'move_and_reveal': {
      // Kestrel: Silent Step as a card
      const target = intent.target;
      const maxRange = (eff.range as number) ?? 2;
      if (!target || chebyshevDistance(player.position, target) < 1 || chebyshevDistance(player.position, target) > maxRange) {
        return { ok: false, error: `Silent Step moves 1 to ${maxRange} tiles.`, events };
      }
      const tile = state.tiles[coordKey(target)];
      if (!tile || tile.isWall || tile.isCliff) {
        return { ok: false, error: 'Cannot Silent Step onto blocked terrain.', events };
      }
      player.arcs -= cardDef.arcCost;
      if (!tile.explored) {
        tile.explored = true;
        player.stats.tilesExplored += 1;
      }
      player.position = { ...target };
      handleTileEntryEffects(state, player, tile, content, events);
      break;
    }
    case 'counter_stance': {
      player.arcs -= cardDef.arcCost;
      player.riposteActive = true;
      break;
    }
    case 'damage_and_knockback': {
      const dmg = (eff.amount as number) ?? 3;
      const dmgType = (eff.damageType as DamageType) ?? 'physical';
      if (intent.targetBoss) {
        if (!state.boss.spawned || !state.boss.position || chebyshevDistance(player.position, state.boss.position) > 1) {
          return { ok: false, error: 'Boss must be adjacent for Stone Strike.', events };
        }
        player.arcs -= cardDef.arcCost;
        damageBoss(state, player, dmg, dmgType, content, events, 'Stone Strike');
      } else {
        const monster = state.monsters.find((m) => m.id === intent.targetMonsterId);
        if (!monster || chebyshevDistance(player.position, monster.position) > 1) {
          return { ok: false, error: 'Stone Strike requires an adjacent monster.', events };
        }
        player.arcs -= cardDef.arcCost;
        damageMonster(state, player, monster, dmg, dmgType, content, events, 'Stone Strike');
        if (monster.health > 0) {
          const dx = Math.sign(monster.position.x - player.position.x);
          const dy = Math.sign(monster.position.y - player.position.y);
          const pushed = { x: monster.position.x + dx, y: monster.position.y + dy };
          const pushedTile = state.tiles[coordKey(pushed)];
          if (pushedTile && pushedTile.explored && !pushedTile.isCliff && !pushedTile.isWall) {
            monster.position = pushed;
          }
        }
      }
      break;
    }
    case 'gain_arcs': {
      player.arcs -= cardDef.arcCost;
      addArcs(state, player, (eff.amount as number) ?? 1, events, cardDef.name);
      if (eff.bonusItemSlot) {
        player.bonusItemSlots += Number(eff.bonusItemSlot);
      }
      break;
    }
    case 'reveal_tile': {
      const target = intent.target;
      if (!target) return { ok: false, error: 'Select an unexplored tile to reveal.', events };
      const tile = state.tiles[coordKey(target)];
      if (!tile || tile.explored || !isAdjacentToExplored(state.tiles, target)) {
        return { ok: false, error: 'Target must be an unexplored tile adjacent to explored area.', events };
      }
      player.arcs -= cardDef.arcCost;
      tile.explored = true;
      player.stats.tilesExplored += 1;
      pushLog(state, events, 'tile_revealed', `${player.name} scouted (${target.x}, ${target.y}).`, {
        actorId: player.id,
        data: { target }
      });
      break;
    }
    case 'damage':
    case 'multi_damage': {
      const range = (eff.range as number) ?? 1;
      const dmg = (eff.amount as number) ?? 2;
      const hits = eff.kind === 'multi_damage' ? ((eff.hits as number) ?? 3) : 1;
      const dmgType = (eff.damageType as DamageType) ?? cardDef.damageType ?? 'physical';
      if (intent.targetBoss) {
        if (!state.boss.spawned || !state.boss.position || chebyshevDistance(player.position, state.boss.position) > range) {
          return { ok: false, error: 'Boss is out of range.', events };
        }
        player.arcs -= cardDef.arcCost;
        for (let i = 0; i < hits; i++) {
          if (state.phase === 'ended') break;
          damageBoss(state, player, dmg, dmgType, content, events, cardDef.name);
        }
      } else {
        const monster = state.monsters.find((m) => m.id === intent.targetMonsterId);
        if (!monster || chebyshevDistance(player.position, monster.position) > range) {
          return { ok: false, error: 'Target monster is out of range.', events };
        }
        player.arcs -= cardDef.arcCost;
        for (let i = 0; i < hits; i++) {
          if (monster.health <= 0) break;
          damageMonster(state, player, monster, dmg, dmgType, content, events, cardDef.name);
        }
      }
      break;
    }
    case 'aoe_damage': {
      const range = (eff.range as number) ?? 1;
      const dmg = (eff.amount as number) ?? 2;
      const dmgType = (eff.damageType as DamageType) ?? 'physical';
      player.arcs -= cardDef.arcCost;
      for (const m of [...state.monsters]) {
        if (chebyshevDistance(player.position, m.position) <= range) {
          damageMonster(state, player, m, dmg, dmgType, content, events, cardDef.name);
        }
      }
      if (state.boss.spawned && state.boss.position && chebyshevDistance(player.position, state.boss.position) <= range) {
        damageBoss(state, player, dmg, dmgType, content, events, cardDef.name);
      }
      break;
    }
    case 'charge_attack': {
      const moveRange = (eff.moveRange as number) ?? 2;
      const dest = intent.target ?? player.position;
      const destTile = state.tiles[coordKey(dest)];
      if (!destTile || !destTile.explored || !isTilePassableForPlayer(destTile, false) || chebyshevDistance(player.position, dest) > moveRange) {
        return { ok: false, error: 'Invalid charge destination.', events };
      }
      player.arcs -= cardDef.arcCost;
      player.position = { ...dest };
      handleTileEntryEffects(state, player, destTile, content, events);
      if (!player.eliminated && state.phase === 'active') {
        const dmg = (eff.amount as number) ?? 3;
        const dmgType = (eff.damageType as DamageType) ?? 'physical';
        if (intent.targetBoss && state.boss.spawned && state.boss.position && chebyshevDistance(player.position, state.boss.position) <= 1) {
          damageBoss(state, player, dmg, dmgType, content, events, cardDef.name);
        } else {
          const monster =
            state.monsters.find((m) => m.id === intent.targetMonsterId && chebyshevDistance(player.position, m.position) <= 1) ??
            state.monsters.find((m) => chebyshevDistance(player.position, m.position) <= 1);
          if (monster) {
            damageMonster(state, player, monster, dmg, dmgType, content, events, cardDef.name);
          }
        }
      }
      break;
    }
    case 'heal': {
      const range = (eff.range as number) ?? 1;
      const target = intent.targetPlayerId ? state.players[intent.targetPlayerId] : player;
      if (!target || target.eliminated || chebyshevDistance(player.position, target.position) > range) {
        return { ok: false, error: 'Target ally out of range for Mend.', events };
      }
      player.arcs -= cardDef.arcCost;
      healPlayer(state, player, target, (eff.amount as number) ?? 2, content, events, cardDef.name);
      break;
    }
    case 'heal_self': {
      player.arcs -= cardDef.arcCost;
      healPlayer(state, player, player, (eff.amount as number) ?? 2, content, events, cardDef.name);
      break;
    }
    case 'heal_tile_allies': {
      player.arcs -= cardDef.arcCost;
      for (const ally of getLivingPlayers(state)) {
        if (sameCoord(ally.position, player.position)) {
          healPlayer(state, player, ally, (eff.amount as number) ?? 1, content, events, cardDef.name);
        }
      }
      break;
    }
    case 'place_barrier': {
      const target = intent.target;
      if (!target || !isAdjacent(player.position, target)) {
        return { ok: false, error: 'Barrier requires an adjacent tile.', events };
      }
      const tile = state.tiles[coordKey(target)];
      if (!tile || !tile.explored || tile.isCliff || tile.isWall) {
        return { ok: false, error: 'Invalid tile for barrier.', events };
      }
      player.arcs -= cardDef.arcCost;
      tile.barrier = {
        id: nextId(state, 'bar'),
        roundsRemaining: (eff.durationRounds as number) ?? 2,
        ownerId: player.id
      };
      break;
    }
    case 'place_building': {
      const target = intent.target;
      const buildingId = eff.buildingId as string;
      const bDef = content.buildings.get(buildingId);
      if (!bDef || !target || !isAdjacent(player.position, target)) {
        return { ok: false, error: 'Invalid adjacent tile for Thornwall.', events };
      }
      const tile = state.tiles[coordKey(target)];
      if (!tile || !tile.explored || tile.isCliff || tile.isWall || tile.building) {
        return { ok: false, error: 'Tile cannot accept building.', events };
      }
      player.arcs -= cardDef.arcCost;
      tile.building = {
        id: nextId(state, 'bld'),
        buildingId: bDef.id,
        stage: 1,
        health: bDef.maxHealth,
        maxHealth: bDef.maxHealth,
        ownerId: player.id
      };
      player.stats.buildingsBuilt += 1;
      break;
    }
    case 'reveal_dangerous': {
      player.arcs -= cardDef.arcCost;
      const revealed = revealDangerousTilesInRange(state, player.position, (eff.range as number) ?? 2);
      pushLog(state, events, 'danger_revealed', `${player.name}'s Torchlight revealed ${revealed} dangerous tile(s).`, {
        actorId: player.id
      });
      break;
    }
    case 'swap_unexplored_tiles': {
      if (!intent.target || !intent.target2) {
        return { ok: false, error: 'Reroute requires two unexplored tile coordinates.', events };
      }
      const t1 = state.tiles[coordKey(intent.target)];
      const t2 = state.tiles[coordKey(intent.target2)];
      if (!t1 || !t2 || t1.explored || t2.explored) {
        return { ok: false, error: 'Both tiles must be unexplored for Reroute.', events };
      }
      player.arcs -= cardDef.arcCost;
      // Swap terrain attributes while preserving coords/keys
      const temp = {
        biome: t1.biome,
        isCliff: t1.isCliff,
        isWall: t1.isWall,
        isDangerous: t1.isDangerous,
        hasCrystal: t1.hasCrystal,
        locationId: t1.locationId
      };
      t1.biome = t2.biome;
      t1.isCliff = t2.isCliff;
      t1.isWall = t2.isWall;
      t1.isDangerous = t2.isDangerous;
      t1.hasCrystal = t2.hasCrystal;
      t1.locationId = t2.locationId;
      t2.biome = temp.biome;
      t2.isCliff = temp.isCliff;
      t2.isWall = temp.isWall;
      t2.isDangerous = temp.isDangerous;
      t2.hasCrystal = temp.hasCrystal;
      t2.locationId = temp.locationId;
      break;
    }
    case 'sacrifice_for_magic': {
      const hpCost = (eff.healthCost as number) ?? 2;
      if (player.health <= hpCost) {
        return { ok: false, error: 'Not enough health to survive Grave Pact.', events };
      }
      player.arcs -= cardDef.arcCost;
      damagePlayer(state, player, hpCost, 'arcane', content, events, 'Grave Pact');
      addMagic(player, (eff.magicGain as number) ?? 2);
      break;
    }
    case 'gain_magic': {
      player.arcs -= cardDef.arcCost;
      addMagic(player, (eff.amount as number) ?? 2);
      break;
    }
    case 'stealth_self': {
      player.arcs -= cardDef.arcCost;
      player.stealthRounds = Math.max(player.stealthRounds, (eff.durationRounds as number) ?? 1);
      if (eff.speedBonus) {
        player.speedModifier += Number(eff.speedBonus);
        pushLog(state, events, 'speed_changed', `${player.name} gained +${eff.speedBonus} Speed.`, {
          actorId: player.id,
          data: { delta: Number(eff.speedBonus), reason: cardDef.name, newSpeed: getEffectiveSpeed(player, content), pos: { ...player.position } }
        });
      }
      break;
    }
    case 'bonus_item_slot': {
      player.arcs -= cardDef.arcCost;
      player.bonusItemSlots += (eff.amount as number) ?? 1;
      break;
    }
    case 'stun_monster': {
      const monster = state.monsters.find((m) => m.id === intent.targetMonsterId);
      if (!monster || chebyshevDistance(player.position, monster.position) > ((eff.range as number) ?? 2)) {
        return { ok: false, error: 'Target monster out of range for Feint.', events };
      }
      player.arcs -= cardDef.arcCost;
      monster.stunnedRounds = Math.max(monster.stunnedRounds, (eff.durationRounds as number) ?? 1);
      break;
    }
    case 'root_monster': {
      const monster = state.monsters.find((m) => m.id === intent.targetMonsterId);
      if (!monster || chebyshevDistance(player.position, monster.position) > ((eff.range as number) ?? 2)) {
        return { ok: false, error: 'Target monster out of range for Snare Trap.', events };
      }
      player.arcs -= cardDef.arcCost;
      monster.rootedRounds = Math.max(monster.rootedRounds, (eff.durationRounds as number) ?? 2);
      break;
    }
    default:
      return { ok: false, error: `Unknown card effect: ${String(eff.kind)}`, events };
  }

  consumeGeneralAction(player, actionBucket, genCheck.usesBladeDance);
  player.usedCardThisTurn = true;
  player.stats.cardsPlayed += 1;
  resolveCardDisposal(state, player, cardInst, events);
  pushLog(state, events, 'card_played', `${player.name} played ${cardDef.name}.`, {
    actorId: player.id,
    data: { cardId: cardDef.id, reusable: cardInst.reusable }
  });
  checkCharacterUnlock(state, player, content, events);
  return { ok: true, events };
}

function handleUseItem(
  state: GameState,
  player: PlayerState,
  intent: Extract<PlayerIntent, { type: 'use_item' }>,
  content: ContentBundle,
  events: GameLogEntry[]
): ActionResult {
  const inst = player.items.find((i) => i.instanceId === intent.itemInstanceId);
  if (!inst) return { ok: false, error: 'Item not found in inventory.', events };
  const def = content.items.get(inst.itemId);
  if (!def) return { ok: false, error: 'Unknown item.', events };

  if (def.usesPerRound && inst.usedThisRound) {
    return { ok: false, error: `${def.name} can only be used once per round.`, events };
  }

  const eff = def.effect;
  switch (eff.kind) {
    case 'heal_self':
      healPlayer(state, player, player, (eff.amount as number) ?? 1, content, events, def.name);
      break;
    case 'gain_arcs_and_speed': {
      const aGain = Number(eff.arcs ?? 2);
      const sGain = Number(eff.speed ?? 1);
      addArcs(state, player, aGain, events, def.name);
      if (sGain !== 0) {
        player.speedModifier += sGain;
        pushLog(state, events, 'speed_changed', `${player.name} used ${def.name} (+${sGain} Speed).`, {
          actorId: player.id,
          data: { delta: sGain, reason: def.name, newSpeed: getEffectiveSpeed(player, content), pos: { ...player.position } }
        });
      }
      break;
    }
    case 'cleanse_and_heal':
      player.rootedTurns = 0;
      player.frozenTurns = 0;
      player.skipNextTurn = false;
      healPlayer(state, player, player, (eff.amount as number) ?? 2, content, events, def.name);
      break;
    case 'gain_magic':
      addMagic(player, (eff.amount as number) ?? 1);
      pushLog(state, events, 'item_used', `${player.name} used ${def.name} to restore magic.`, {
        actorId: player.id,
        data: { itemId: def.id }
      });
      break;
    case 'stealth_self':
      player.stealthRounds = Math.max(player.stealthRounds, (eff.durationRounds as number) ?? 1);
      pushLog(state, events, 'item_used', `${player.name} used ${def.name} and vanished from monster sight.`, {
        actorId: player.id
      });
      break;
    case 'cleanse_self':
      player.rootedTurns = 0;
      player.frozenTurns = 0;
      player.skipNextTurn = false;
      pushLog(state, events, 'item_used', `${player.name} used ${def.name} to clear negative effects.`, {
        actorId: player.id
      });
      break;
    case 'attack_and_buff': {
      const range = (eff.range as number) ?? 1;
      const dmg = (eff.amount as number) ?? 2;
      const dmgType = (eff.damageType as DamageType) ?? 'fire';
      if (intent.targetBoss && state.boss.spawned && state.boss.position && chebyshevDistance(player.position, state.boss.position) <= range) {
        damageBoss(state, player, dmg, dmgType, content, events, def.name);
      } else {
        const m = state.monsters.find((mob) => mob.id === intent.targetMonsterId);
        if (!m || chebyshevDistance(player.position, m.position) > range) {
          return { ok: false, error: 'Target out of range for Ember Brand.', events };
        }
        damageMonster(state, player, m, dmg, dmgType, content, events, def.name);
      }
      player.nextAttackTypeOverride = (eff.nextAttackType as DamageType) ?? 'fire';
      break;
    }
    case 'weapon':
      return handleAttack(
        state,
        player,
        {
          type: 'attack',
          playerId: player.id,
          targetMonsterId: intent.targetMonsterId,
          targetBoss: intent.targetBoss,
          targetPlayerId: intent.targetPlayerId,
          itemInstanceId: inst.instanceId
        },
        content,
        events
      );
    default:
      return { ok: false, error: `${def.name} is a passive item.`, events };
  }

  inst.usedThisRound = true;
  player.stats.itemsUsed += 1;
  if (inst.usesRemaining !== null) {
    inst.usesRemaining -= 1;
    if (inst.usesRemaining <= 0) {
      player.items = player.items.filter((i) => i.instanceId !== inst.instanceId);
    }
  }
  return { ok: true, events };
}

function handleCastSpell(
  state: GameState,
  player: PlayerState,
  intent: Extract<PlayerIntent, { type: 'cast_spell' }>,
  content: ContentBundle,
  events: GameLogEntry[]
): ActionResult {
  if (!player.isWizard) {
    return { ok: false, error: 'Only a player who unlocked the Wizard role can cast spells.', events };
  }
  const spell = content.spells.get(intent.spellId);
  if (!spell) return { ok: false, error: `Unknown spell: ${intent.spellId}`, events };

  const spellCardInHand = player.hand.find((c) => c.cardId === spell.cardId);
  if (!spellCardInHand) {
    return { ok: false, error: `You must hold the ${spell.name} spell card in hand to cast it.`, events };
  }

  const genCheck = canUseGeneralAction(player, 'attack', true, content);
  if (!genCheck.ok) return { ok: false, error: genCheck.reason, events };

  // Priority 0: Spells cost Arcs only (Magic removed)
  if (player.arcs < spell.cost.arcs) {
    return {
      ok: false,
      error: `${spell.name} requires ${spell.cost.arcs} arcs.`,
      events
    };
  }

  const kind = String(spell.effect.kind);
  switch (kind) {
    case 'damage': {
      if (intent.targetBoss) {
        if (!state.boss.spawned || !state.boss.position || chebyshevDistance(player.position, state.boss.position) > spell.range) {
          return { ok: false, error: 'Boss out of spell range.', events };
        }
        player.magic -= spell.cost.magic;
        player.arcs -= spell.cost.arcs;
        damageBoss(state, player, spell.amount, spell.damageType, content, events, spell.name);
      } else {
        const m = state.monsters.find((mob) => mob.id === intent.targetMonsterId);
        if (!m || chebyshevDistance(player.position, m.position) > spell.range) {
          return { ok: false, error: 'Monster out of spell range.', events };
        }
        player.magic -= spell.cost.magic;
        player.arcs -= spell.cost.arcs;
        damageMonster(state, player, m, spell.amount, spell.damageType, content, events, spell.name);
      }
      break;
    }
    case 'buff_defense': {
      const ally = intent.targetPlayerId ? state.players[intent.targetPlayerId] : player;
      if (!ally || ally.eliminated || chebyshevDistance(player.position, ally.position) > spell.range) {
        return { ok: false, error: 'Ally out of range for Frostward.', events };
      }
      player.magic -= spell.cost.magic;
      player.arcs -= spell.cost.arcs;
      ally.defenseBonus += spell.amount;
      ally.defenseBonusRounds = Math.max(ally.defenseBonusRounds, (spell.effect.durationRounds as number) ?? 1);
      break;
    }
    case 'heal_ally': {
      const ally = intent.targetPlayerId ? state.players[intent.targetPlayerId] : player;
      if (!ally || ally.eliminated || chebyshevDistance(player.position, ally.position) > spell.range) {
        return { ok: false, error: 'Ally out of range for Mending Light.', events };
      }
      player.magic -= spell.cost.magic;
      player.arcs -= spell.cost.arcs;
      healPlayer(state, player, ally, spell.amount, content, events, spell.name);
      break;
    }
    case 'root_monster': {
      const m = state.monsters.find((mob) => mob.id === intent.targetMonsterId);
      if (!m || chebyshevDistance(player.position, m.position) > spell.range) {
        return { ok: false, error: 'Monster out of range for Vine Snare.', events };
      }
      player.magic -= spell.cost.magic;
      player.arcs -= spell.cost.arcs;
      m.rootedRounds = Math.max(m.rootedRounds, (spell.effect.durationRounds as number) ?? 2);
      break;
    }
    case 'redirect_attack': {
      const ally = intent.targetPlayerId ? state.players[intent.targetPlayerId] : player;
      const m = state.monsters.find((mob) => mob.id === intent.targetMonsterId);
      if (!ally || ally.eliminated || !m || chebyshevDistance(player.position, ally.position) > spell.range) {
        return { ok: false, error: 'Mirror Veil requires an ally in range and a target monster.', events };
      }
      player.magic -= spell.cost.magic;
      player.arcs -= spell.cost.arcs;
      ally.mirrorVeilTargetMonsterId = m.id;
      break;
    }
    case 'aoe_damage': {
      player.magic -= spell.cost.magic;
      player.arcs -= spell.cost.arcs;
      for (const m of [...state.monsters]) {
        if (chebyshevDistance(player.position, m.position) <= spell.range) {
          damageMonster(state, player, m, spell.amount, spell.damageType, content, events, spell.name);
        }
      }
      if (state.boss.spawned && state.boss.position && chebyshevDistance(player.position, state.boss.position) <= spell.range) {
        damageBoss(state, player, spell.amount, spell.damageType, content, events, spell.name);
      }
      break;
    }
    case 'pull_monster': {
      const m = state.monsters.find((mob) => mob.id === intent.targetMonsterId);
      if (!m || chebyshevDistance(player.position, m.position) > spell.range) {
        return { ok: false, error: 'Monster out of range for Hollow Call.', events };
      }
      player.magic -= spell.cost.magic;
      player.arcs -= spell.cost.arcs;
      const dx = Math.sign(player.position.x - m.position.x);
      const dy = Math.sign(player.position.y - m.position.y);
      const pulled = { x: m.position.x + dx, y: m.position.y + dy };
      const tile = state.tiles[coordKey(pulled)];
      if (tile && tile.explored && !tile.isCliff && !tile.isWall) {
        m.position = pulled;
      }
      break;
    }
  }

  consumeGeneralAction(player, 'attack', genCheck.usesBladeDance);
  player.usedCardThisTurn = true;
  player.stats.cardsPlayed += 1;
  resolveCardDisposal(state, player, spellCardInHand, events);
  pushLog(state, events, 'spell_cast', `${player.name} cast ${spell.name}!`, {
    actorId: player.id,
    data: { spellId: spell.id }
  });
  return { ok: true, events };
}

function handleHarvestCrystal(
  state: GameState,
  player: PlayerState,
  content: ContentBundle,
  events: GameLogEntry[]
): ActionResult {
  const tile = state.tiles[coordKey(player.position)];
  if (!tile || !tile.hasCrystal || tile.crystalHarvested) {
    return { ok: false, error: 'No unharvested crystal on your current tile.', events };
  }
  tile.crystalHarvested = true;
  addArcs(state, player, content.config.map.crystalHarvestArcs, events, 'Crystal Harvest');
  return { ok: true, events };
}

function handleVisitLocation(
  state: GameState,
  player: PlayerState,
  marketBuyId: string | undefined,
  content: ContentBundle,
  events: GameLogEntry[]
): ActionResult {
  const tile = state.tiles[coordKey(player.position)];
  if (!tile || !tile.locationId) {
    return { ok: false, error: 'No location on your current tile.', events };
  }
  const loc = content.locations.get(tile.locationId);
  if (!loc) return { ok: false, error: 'Unknown location.', events };

  switch (loc.id) {
    case 'healing_shrine': {
      const contestedByBoss =
        state.boss.spawned && state.boss.position && sameCoord(state.boss.position, player.position);
      const contestedByMonster = state.monsters.some((m) => sameCoord(m.position, player.position));
      if (contestedByBoss || contestedByMonster) {
        return { ok: false, error: 'Cannot use the Healing Shrine while a monster or the Boss occupies this tile.', events };
      }
      if (tile.locationVisitedThisRoundBy.includes(player.id)) {
        return { ok: false, error: 'You already used this Healing Shrine this round.', events };
      }
      tile.locationVisitedThisRoundBy.push(player.id);
      healPlayer(state, player, player, (loc.effect.amount as number) ?? 3, content, events, 'Healing Shrine');
      return { ok: true, events };
    }
    case 'crystal_mine': {
      if (tile.locationVisitedThisRoundBy.includes(player.id)) {
        return { ok: false, error: 'You already harvested the Crystal Mine this round.', events };
      }
      tile.locationVisitedThisRoundBy.push(player.id);
      addArcs(state, player, (loc.effect.arcs as number) ?? 2, events, 'Crystal Mine');
      const mGain = addMagic(player, (loc.effect.magic as number) ?? 1);
      pushLog(state, events, 'location_visited', `${player.name} mined +${mGain} magic at the Crystal Mine.`, {
        actorId: player.id
      });
      return { ok: true, events };
    }
    case 'watchtower': {
      if (tile.locationVisitedThisRoundBy.includes(player.id)) {
        return { ok: false, error: 'You already used this Watchtower this round.', events };
      }
      tile.locationVisitedThisRoundBy.push(player.id);
      const count = (loc.effect.count as number) ?? 2;
      const unexplored = Object.values(state.tiles)
        .filter((t) => !t.explored)
        .sort((a, b) => chebyshevDistance(tile, a) - chebyshevDistance(tile, b))
        .slice(0, count);
      for (const u of unexplored) {
        u.explored = true;
        player.stats.tilesExplored += 1;
      }
      pushLog(state, events, 'location_visited', `${player.name} used the Watchtower and revealed ${unexplored.length} tile(s).`, {
        actorId: player.id
      });
      checkCharacterUnlock(state, player, content, events);
      return { ok: true, events };
    }
    case 'scriptorium': {
      player.visitedScriptorium = true;
      const unlocked = checkWizardUnlock(state, player, content, events);
      if (!unlocked) {
        pushLog(state, events, 'location_visited', `${player.name} visited the Scriptorium (needs Arcane Tome to unlock Wizard).`, {
          actorId: player.id
        });
      }
      return { ok: true, events };
    }
    case 'market': {
      if (!player.marketOpenThisTurn) {
        return { ok: false, error: 'Play the Market Visit card to open the Market stalls.', events };
      }
      if (!marketBuyId) {
        return { ok: false, error: 'Specify a market item id to purchase.', events };
      }
      const stockIdx = state.marketStock.findIndex((s) => s.id === marketBuyId);
      if (stockIdx < 0) return { ok: false, error: 'Market listing not found.', events };
      const listing = state.marketStock[stockIdx];
      if (player.arcs < listing.price) {
        return { ok: false, error: `Not enough arcs (needs ${listing.price}).`, events };
      }
      player.arcs -= listing.price;
      state.marketStock.splice(stockIdx, 1);
      if (listing.kind === 'item') {
        grantItemToPlayer(state, player, listing.refId, content, events, 'Market');
      } else if (listing.kind === 'spell') {
        const sp = content.spells.get(listing.refId);
        if (sp) {
          player.isWizard = true;
          const inst: CardInstance = {
            instanceId: nextId(state, 'card'),
            cardId: sp.cardId,
            kind: 'spell',
            reusable: true
          };
          if (player.hand.length < getPlayerHandLimit(state, player, content)) {
            player.hand.push(inst);
          } else {
            player.deck.push(inst);
          }
          pushLog(state, events, 'market_buy', `${player.name} acquired the ${sp.name} spell at the Market.`, {
            actorId: player.id
          });
        }
      } else if (listing.kind === 'event') {
        const evDef = content.events.get(listing.refId);
        if (evDef) {
          addMagic(player, 1);
          healPlayer(state, player, player, 1, content, events, evDef.name);
          pushLog(state, events, 'market_buy', `${player.name} invoked ${evDef.name} at the Market.`, {
            actorId: player.id
          });
        }
      } else {
        const cDef = content.cards.get(listing.refId);
        if (cDef) {
          const inst: CardInstance = {
            instanceId: nextId(state, 'card'),
            cardId: cDef.id,
            kind: 'action',
            reusable: cDef.reusable
          };
          if (player.hand.length < getPlayerHandLimit(state, player, content)) {
            player.hand.push(inst);
          } else {
            player.deck.push(inst);
          }
          pushLog(state, events, 'market_buy', `${player.name} bought ${cDef.name} at the Market.`, {
            actorId: player.id
          });
        }
      }
      return { ok: true, events };
    }
    default:
      return { ok: false, error: 'Use Campsite actions at the Campsite.', events };
  }
}

function handlePickupDroppedItem(
  state: GameState,
  player: PlayerState,
  itemInstanceId: string,
  content: ContentBundle,
  events: GameLogEntry[]
): ActionResult {
  const genCheck = canUseGeneralAction(player, 'draw', false, content);
  if (!genCheck.ok) return { ok: false, error: genCheck.reason, events };

  const tile = state.tiles[coordKey(player.position)];
  if (!tile) return { ok: false, error: 'Invalid tile.', events };
  const idx = tile.droppedItems.findIndex((i) => i.instanceId === itemInstanceId);
  if (idx < 0) return { ok: false, error: 'Dropped item not found on your tile.', events };
  if (player.items.length >= getPlayerItemLimit(player, content)) {
    return { ok: false, error: 'Item carry limit reached.', events };
  }
  const dropped = tile.droppedItems.splice(idx, 1)[0];
  player.items.push({
    instanceId: dropped.instanceId,
    itemId: dropped.itemId,
    usesRemaining: dropped.usesRemaining,
    usedThisRound: false
  });
  consumeGeneralAction(player, 'draw');
  pushLog(state, events, 'item_picked_up', `${player.name} picked up ${dropped.itemId}.`, {
    actorId: player.id
  });
  checkWizardUnlock(state, player, content, events);
  return { ok: true, events };
}

function handleCampsiteUpgrade(
  state: GameState,
  player: PlayerState,
  upgradeId: string,
  content: ContentBundle,
  events: GameLogEntry[]
): ActionResult {
  if (state.campsite.destroyed) {
    return { ok: false, error: 'The Campsite has been destroyed.', events };
  }
  const tile = state.tiles[coordKey(player.position)];
  if (!tile || tile.biome !== 'campsite') {
    return { ok: false, error: 'Must be on the Campsite to purchase upgrades.', events };
  }
  const upDef = content.campsiteUpgrades.get(upgradeId);
  if (!upDef) return { ok: false, error: `Unknown campsite upgrade: ${upgradeId}`, events };
  if (state.campsite.upgrades.includes(upgradeId)) {
    return { ok: false, error: `${upDef.name} is already built.`, events };
  }

  // Aldric's Ward of the Hearth unlock: campsite upgrades cost 1 fewer arc
  let cost = upDef.cost.arcs;
  const hasWardDiscount = getLivingPlayers(state).some((p) => {
    const c = content.characters.get(p.characterId);
    return p.unlockedAbility && c?.unlock.effect.kind === 'campsite_upgrade_discount';
  });
  if (hasWardDiscount) cost = Math.max(0, cost - 1);

  if (player.arcs < cost) {
    return { ok: false, error: `${upDef.name} costs ${cost} arcs.`, events };
  }

  player.arcs -= cost;
  state.campsite.upgrades.push(upgradeId);
  player.stats.buildingsBuilt += 1;
  pushLog(state, events, 'campsite_upgraded', `${player.name} upgraded the Campsite with ${upDef.name}!`, {
    actorId: player.id,
    data: { upgradeId, cost }
  });
  return { ok: true, events };
}

function handleVaultStore(
  state: GameState,
  player: PlayerState,
  itemInstanceId: string,
  content: ContentBundle,
  events: GameLogEntry[]
): ActionResult {
  if (!state.campsite.upgrades.includes('vault') || state.campsite.destroyed) {
    return { ok: false, error: 'Campsite Vault upgrade is required.', events };
  }
  if (state.tiles[coordKey(player.position)]?.biome !== 'campsite') {
    return { ok: false, error: 'Must be on the Campsite to use the Vault.', events };
  }
  const vaultCap = (content.campsiteUpgrades.get('vault')?.effect.capacity as number) ?? 6;
  if (state.campsite.vaultItems.length >= vaultCap) {
    return { ok: false, error: 'Campsite Vault is full.', events };
  }
  const idx = player.items.findIndex((i) => i.instanceId === itemInstanceId);
  if (idx < 0) return { ok: false, error: 'Item not found in inventory.', events };
  const [item] = player.items.splice(idx, 1);
  state.campsite.vaultItems.push(item);
  pushLog(state, events, 'vault_store', `${player.name} stored ${item.itemId} in the Campsite Vault.`, {
    actorId: player.id
  });
  return { ok: true, events };
}

function handleVaultTake(
  state: GameState,
  player: PlayerState,
  itemInstanceId: string,
  content: ContentBundle,
  events: GameLogEntry[]
): ActionResult {
  if (!state.campsite.upgrades.includes('vault') || state.campsite.destroyed) {
    return { ok: false, error: 'Campsite Vault upgrade is required.', events };
  }
  if (state.tiles[coordKey(player.position)]?.biome !== 'campsite') {
    return { ok: false, error: 'Must be on the Campsite to use the Vault.', events };
  }
  if (player.items.length >= getPlayerItemLimit(player, content)) {
    return { ok: false, error: 'Item carry limit reached.', events };
  }
  const idx = state.campsite.vaultItems.findIndex((i) => i.instanceId === itemInstanceId);
  if (idx < 0) return { ok: false, error: 'Item not found in Vault.', events };
  const [item] = state.campsite.vaultItems.splice(idx, 1);
  player.items.push(item);
  pushLog(state, events, 'vault_take', `${player.name} took ${item.itemId} from the Campsite Vault.`, {
    actorId: player.id
  });
  checkWizardUnlock(state, player, content, events);
  return { ok: true, events };
}

function handleTradeOffer(
  state: GameState,
  fromPlayer: PlayerState,
  intent: Extract<PlayerIntent, { type: 'trade_offer' }>,
  content: ContentBundle,
  events: GameLogEntry[]
): ActionResult {
  const toPlayer = state.players[intent.toPlayerId];
  if (!toPlayer || toPlayer.eliminated || toPlayer.id === fromPlayer.id) {
    return { ok: false, error: 'Invalid trade recipient.', events };
  }
  // Section 9: Trading only allowed when both players are on the exact same tile
  if (!isOnSameTile(fromPlayer, toPlayer)) {
    return { ok: false, error: 'Players must be on the same tile to trade.', events };
  }
  const arcs = Math.max(0, intent.arcs ?? 0);
  const cardIds = intent.cardInstanceIds ?? [];
  if (arcs === 0 && cardIds.length === 0) {
    return { ok: false, error: 'Trade offer must include arcs or cards.', events };
  }
  if (fromPlayer.arcs < arcs) {
    return { ok: false, error: 'Not enough arcs for trade offer.', events };
  }
  for (const cid of cardIds) {
    if (!fromPlayer.hand.some((c) => c.instanceId === cid)) {
      return { ok: false, error: 'Offered card not in hand.', events };
    }
  }
  const handLimit = getPlayerHandLimit(state, toPlayer, content);
  if (toPlayer.hand.length + cardIds.length > handLimit) {
    return { ok: false, error: `Recipient cannot exceed hand limit (${handLimit}).`, events };
  }

  const offer = {
    id: nextId(state, 'trade'),
    fromPlayerId: fromPlayer.id,
    toPlayerId: toPlayer.id,
    arcs,
    cardInstanceIds: [...cardIds]
  };
  state.pendingTrades.push(offer);
  pushLog(
    state,
    events,
    'trade_offered',
    `${fromPlayer.name} offered a trade to ${toPlayer.name} (${arcs} arcs, ${cardIds.length} card(s)).`,
    { actorId: fromPlayer.id, data: { tradeId: offer.id, toPlayerId: toPlayer.id } }
  );
  return { ok: true, events };
}

function handleTradeResponse(
  state: GameState,
  intent: Extract<PlayerIntent, { type: 'trade_accept' | 'trade_decline' }>,
  content: ContentBundle,
  events: GameLogEntry[]
): ActionResult {
  const idx = state.pendingTrades.findIndex((t) => t.id === intent.tradeId);
  if (idx < 0) return { ok: false, error: 'Trade offer not found.', events };
  const offer = state.pendingTrades[idx];
  if (offer.toPlayerId !== intent.playerId) {
    return { ok: false, error: 'Only the trade recipient can respond to this offer.', events };
  }
  state.pendingTrades.splice(idx, 1);

  if (intent.type === 'trade_decline') {
    pushLog(state, events, 'trade_declined', `Trade ${offer.id} was declined.`, { actorId: intent.playerId });
    return { ok: true, events };
  }

  const from = state.players[offer.fromPlayerId];
  const to = state.players[offer.toPlayerId];
  if (!from || !to || from.eliminated || to.eliminated || !isOnSameTile(from, to)) {
    return { ok: false, error: 'Trade failed: players are no longer on the same tile.', events };
  }
  if (from.arcs < offer.arcs) {
    return { ok: false, error: 'Trade failed: sender no longer has enough arcs.', events };
  }
  const handLimit = getPlayerHandLimit(state, to, content);
  if (to.hand.length + offer.cardInstanceIds.length > handLimit) {
    return { ok: false, error: 'Trade failed: recipient hand limit would be exceeded.', events };
  }

  from.arcs -= offer.arcs;
  to.arcs += offer.arcs;
  for (const cid of offer.cardInstanceIds) {
    const cIdx = from.hand.findIndex((c) => c.instanceId === cid);
    if (cIdx >= 0) {
      const [card] = from.hand.splice(cIdx, 1);
      to.hand.push(card);
    }
  }
  pushLog(
    state,
    events,
    'trade_completed',
    `${from.name} and ${to.name} completed a trade (${offer.arcs} arcs, ${offer.cardInstanceIds.length} card(s)).`,
    { actorId: to.id, data: { tradeId: offer.id } }
  );
  return { ok: true, events };
}

function handleTraitorAbility(
  state: GameState,
  player: PlayerState,
  intent: Extract<PlayerIntent, { type: 'traitor_ability' }>,
  content: ContentBundle,
  events: GameLogEntry[]
): ActionResult {
  if (!player.isTraitor || !player.traitorAbilityId) {
    return { ok: false, error: 'Only the traitor can use traitor abilities.', events };
  }
  const abDef = content.traitorAbilities.get(player.traitorAbilityId);
  if (!abDef) return { ok: false, error: 'Traitor ability definition not found.', events };
  if (player.arcs < abDef.arcCost) {
    return { ok: false, error: `${abDef.name} costs ${abDef.arcCost} arcs.`, events };
  }

  switch (abDef.id) {
    case 'stealth': {
      player.arcs -= abDef.arcCost;
      player.stealthRounds = Math.max(player.stealthRounds, (abDef.effect.durationRounds as number) ?? 1);
      pushLog(state, events, 'traitor_ability_used', `${player.name} activated Stealth!`, {
        actorId: player.id,
        privateToPlayerId: player.traitorRevealed ? undefined : player.id
      });
      return { ok: true, events };
    }
    case 'sabotage': {
      const target = intent.target;
      if (!target || chebyshevDistance(player.position, target) > 1) {
        return { ok: false, error: 'Sabotage requires an adjacent building tile.', events };
      }
      const tile = state.tiles[coordKey(target)];
      if (!tile || !tile.building) {
        return { ok: false, error: 'No building on target tile to sabotage.', events };
      }
      player.arcs -= abDef.arcCost;
      if (tile.building.stage > 1) {
        tile.building.stage = (tile.building.stage - 1) as 1 | 2 | 3;
      } else {
        tile.building = null;
        tile.hasRubble = true;
      }
      pushLog(state, events, 'traitor_sabotage', `A building at (${target.x}, ${target.y}) was sabotaged!`, {
        data: { target }
      });
      return { ok: true, events };
    }
    case 'stealing': {
      const victim = intent.targetPlayerId ? state.players[intent.targetPlayerId] : undefined;
      if (!victim || victim.eliminated || victim.id === player.id || !isOnSameTile(player, victim)) {
        return { ok: false, error: 'Stealing requires another player on the same tile.', events };
      }
      player.arcs -= abDef.arcCost;
      if (intent.stealKind === 'item' && victim.items.length > 0 && player.items.length < getPlayerItemLimit(player, content)) {
        const stolen = victim.items.pop()!;
        player.items.push(stolen);
        pushLog(state, events, 'traitor_ability_used', `You stole ${stolen.itemId} from ${victim.name}.`, {
          actorId: player.id,
          privateToPlayerId: player.id
        });
      } else {
        const stolenArcs = Math.min(victim.arcs, (abDef.effect.arcsAmount as number) ?? 2);
        victim.arcs -= stolenArcs;
        player.arcs += stolenArcs;
        pushLog(state, events, 'traitor_ability_used', `You stole ${stolenArcs} arc(s) from ${victim.name}.`, {
          actorId: player.id,
          privateToPlayerId: player.id
        });
      }
      return { ok: true, events };
    }
    case 'seeing_a_card': {
      const target = intent.targetPlayerId ? state.players[intent.targetPlayerId] : undefined;
      if (!target || target.eliminated || target.id === player.id || target.hand.length === 0) {
        return { ok: false, error: 'Target player has no cards to inspect.', events };
      }
      player.arcs -= abDef.arcCost;
      const peeked = target.hand[0];
      state.secretPeekResults[player.id] = state.secretPeekResults[player.id] ?? [];
      state.secretPeekResults[player.id].push({
        targetPlayerId: target.id,
        cardId: peeked.cardId,
        round: state.round
      });
      pushLog(
        state,
        events,
        'traitor_peek',
        `You peeked at ${target.name}'s hand and saw ${peeked.cardId}.`,
        { actorId: player.id, privateToPlayerId: player.id, data: { targetPlayerId: target.id, cardId: peeked.cardId } }
      );
      return { ok: true, events };
    }
    default:
      return { ok: false, error: `Unknown traitor ability: ${abDef.id}`, events };
  }
}

function handleTraitorSecretReveal(
  state: GameState,
  player: PlayerState,
  intent: Extract<PlayerIntent, { type: 'traitor_secret_reveal' }>,
  events: GameLogEntry[]
): ActionResult {
  if (!player.isTraitor) {
    return { ok: false, error: 'Only the traitor can secretly reveal a card.', events };
  }
  if (player.traitorSecretRevealUsedThisRound) {
    return { ok: false, error: 'Secret card reveal can only be used once per round.', events };
  }
  const toPlayer = state.players[intent.toPlayerId];
  if (!toPlayer || toPlayer.eliminated || toPlayer.id === player.id) {
    return { ok: false, error: 'Invalid target player.', events };
  }
  const card = player.hand.find((c) => c.instanceId === intent.cardInstanceId);
  if (!card) return { ok: false, error: 'Card not found in hand.', events };

  player.traitorSecretRevealUsedThisRound = true;
  state.secretPeekResults[toPlayer.id] = state.secretPeekResults[toPlayer.id] ?? [];
  state.secretPeekResults[toPlayer.id].push({
    targetPlayerId: player.id,
    cardId: card.cardId,
    round: state.round
  });
  pushLog(
    state,
    events,
    'traitor_secret_reveal',
    `${player.name} secretly showed you their card: ${card.cardId}.`,
    { actorId: player.id, privateToPlayerId: toPlayer.id, data: { cardId: card.cardId } }
  );
  return { ok: true, events };
}

function handleUnmask(
  state: GameState,
  accuser: PlayerState,
  targetPlayerId: string,
  content: ContentBundle,
  events: GameLogEntry[]
): ActionResult {
  if (state.unmaskUsedInGame) {
    return { ok: false, error: 'A traitor discovery has already occurred in this game.', events };
  }
  const target = state.players[targetPlayerId];
  if (!target || target.eliminated || target.id === accuser.id) {
    return { ok: false, error: 'Invalid Unmask target.', events };
  }
  if (!isOnSameTile(accuser, target)) {
    return { ok: false, error: 'You must be on the same tile to Unmask a player.', events };
  }
  const cost = content.config.game.unmaskArcCost;
  if (accuser.arcs < cost) {
    return { ok: false, error: `Unmask costs ${cost} arcs.`, events };
  }

  accuser.arcs -= cost;
  if (target.isTraitor && !target.traitorRevealed) {
    state.unmaskUsedInGame = true;
    target.traitorRevealed = true;
    state.traitorSharedPowerActive = true;
    const charDef = content.characters.get(target.characterId);
    // Shared explorer power on discovery: +1 max HP immediately, campsite heals +3/round
    const bonusHp = content.config.game.traitorSharedPowerBonusMaxHealth;
    for (const p of getLivingPlayers(state)) {
      if (!p.isTraitor) {
        p.maxHealth += bonusHp;
        p.health = Math.min(p.maxHealth, p.health + bonusHp);
      }
    }
    pushLog(
      state,
      events,
      'traitor_discovered',
      `${accuser.name} UNMASKED ${target.name} as the Traitor! The Traitor transforms into their monstrous form and the Explorers gain the Hearth's Shared Power (+${bonusHp} Max HP)!`,
      {
        actorId: accuser.id,
        data: {
          traitorId: target.id,
          revealScript: charDef?.revealScript ?? '// TODO(TBD): Reveal script text.'
        }
      }
    );
  } else {
    const penalty = content.config.game.unmaskWrongPenaltyHealth;
    pushLog(
      state,
      events,
      'unmask_failed',
      `${accuser.name} falsely accused ${target.name} and lost ${penalty} health!`,
      { actorId: accuser.id, data: { targetId: target.id, penalty } }
    );
    damagePlayer(state, accuser, penalty, 'arcane', content, events, 'False Unmask Accusation');
  }
  return { ok: true, events };
}

function finishPlayerTurn(state: GameState, content: ContentBundle, events: GameLogEntry[]): void {
  if (state.phase === 'ended') return;

  // Small monsters act after EACH player turn (Section 5 & 14)
  runSmallMonsterPhase(state, content, events);
  if (checkWinConditions(state, content, events)) return;

  // Advance to next living player
  const count = state.turnOrder.length;
  let nextIdx = state.activeTurnIndex + 1;
  let wrappedRound = false;

  for (let steps = 0; steps < count; steps++) {
    if (nextIdx >= count) {
      nextIdx = 0;
      wrappedRound = true;
    }
    const candidate = state.players[state.turnOrder[nextIdx]];
    if (candidate && !candidate.eliminated) {
      break;
    }
    nextIdx += 1;
  }

  if (wrappedRound) {
    runEndOfRound(state, content, events);
    if (isGameEnded(state)) return;
    // Re-pick first living player in turn order for the new round
    const firstLivingIdx = state.turnOrder.findIndex((id) => !state.players[id].eliminated);
    if (firstLivingIdx < 0) {
      checkWinConditions(state, content, events);
      return;
    }
    state.activeTurnIndex = firstLivingIdx;
  } else {
    state.activeTurnIndex = nextIdx;
  }

  beginPlayerTurn(state, content, events);
}

function runEndOfRound(state: GameState, content: ContentBundle, events: GameLogEntry[]): void {
  if (state.phase === 'ended') return;

  // 1. Building round-end effects (Section 10)
  runBuildingRoundEndEffects(state, content, events);
  if (checkWinConditions(state, content, events)) return;

  // 2. Campsite upgrade round-end effects & Traitor discovery shared power
  if (!state.campsite.destroyed) {
    if (state.campsite.upgrades.includes('bigger_hearth')) {
      for (const p of getLivingPlayers(state)) {
        if (state.tiles[coordKey(p.position)]?.biome === 'campsite') {
          healPlayer(state, null, p, 1, content, events, 'Bigger Hearth');
        }
      }
    }
    if (state.campsite.upgrades.includes('watch_post')) {
      const nextFog = Object.values(state.tiles).find(
        (t) => !t.explored && isAdjacentToExplored(state.tiles, t)
      );
      if (nextFog) {
        nextFog.explored = true;
        pushLog(state, events, 'watch_post_reveal', `Watch Post revealed (${nextFog.x}, ${nextFog.y}).`);
      }
    }
    if (state.traitorSharedPowerActive) {
      const sharedHeal = content.config.game.traitorSharedPowerCampsiteHeal;
      for (const p of getLivingPlayers(state)) {
        if (!p.isTraitor && state.tiles[coordKey(p.position)]?.biome === 'campsite') {
          healPlayer(state, null, p, sharedHeal, content, events, 'Shared Power Hearth');
        }
      }
    }
  }

  // 3. Boss round-end phase (movement, ability, Soul Drain healing)
  runBossRoundEnd(state, content, events);
  if (checkWinConditions(state, content, events)) return;

  // 4. Monster traits at round end (Elder Treant regrow)
  for (const m of state.monsters) {
    if (m.trait === 'regrow' && m.health < m.maxHealth) {
      m.health = Math.min(m.maxHealth, m.health + 1);
    }
    if (m.stunnedRounds > 0) m.stunnedRounds -= 1;
    if (m.rootedRounds > 0) m.rootedRounds -= 1;
    if (m.frozenRounds > 0) m.frozenRounds -= 1;
    m.statChangePopup = undefined;
  }

  // 5. Event card at round end (Section 9)
  triggerRoundEndEvent(state, content, events);
  if (checkWinConditions(state, content, events)) return;

  // 6. Decay barriers, per-round flags, and status timers
  for (const tile of Object.values(state.tiles)) {
    tile.locationVisitedThisRoundBy = [];
    if (tile.barrier) {
      tile.barrier.roundsRemaining -= 1;
      if (tile.barrier.roundsRemaining <= 0) tile.barrier = null;
    }
  }
  for (const p of Object.values(state.players)) {
    p.sanctifiedGuardUsedThisRound = false;
    p.ironBodyUsedThisRound = false;
    p.bladeDanceUsedThisRound = false;
    p.traitorSecretRevealUsedThisRound = false;
    if (p.stealthRounds > 0) p.stealthRounds -= 1;
    if (p.rootedTurns > 0) p.rootedTurns -= 1;
    if (p.defenseBonusRounds > 0) {
      p.defenseBonusRounds -= 1;
      if (p.defenseBonusRounds <= 0) p.defenseBonus = 0;
    }
    for (const item of p.items) {
      item.usedThisRound = false;
    }
  }

  // 7. Increment round counter
  state.round += 1;
  pushLog(state, events, 'round_started', `Round ${state.round} begins!`, {
    data: { round: state.round }
  });

  // Check rounds-survived unlocks (e.g., Dorvan's Unbroken)
  for (const p of getLivingPlayers(state)) {
    checkCharacterUnlock(state, p, content, events);
  }

  // 8. Boss spawn at start of round 10 if not already spawned
  if (state.round >= content.config.game.bossSpawnRound && !state.boss.spawned && !state.boss.defeated) {
    spawnBoss(state, content, events, `Round ${state.round} reached`);
  }

  checkWinConditions(state, content, events);
}

function runBuildingRoundEndEffects(state: GameState, content: ContentBundle, events: GameLogEntry[]): void {
  for (const tile of Object.values(state.tiles)) {
    const b = tile.building;
    if (!b) continue;
    const def = content.buildings.get(b.buildingId);
    const stageDef = def?.stages.find((s) => s.stage === b.stage);
    if (!def || !stageDef) continue;

    switch (b.buildingId) {
      case 'lookout': {
        const count = stageDef.count ?? 1;
        const nearbyFog = getNeighbors8(tile)
          .map((c) => state.tiles[coordKey(c)])
          .filter((t): t is Tile => Boolean(t && !t.explored))
          .slice(0, count);
        for (const f of nearbyFog) f.explored = true;
        break;
      }
      case 'hearth_turret': {
        const dmg = stageDef.amount ?? 1;
        const adjMonsters = state.monsters.filter((m) => chebyshevDistance(tile, m.position) <= 1);
        const targets = b.stage >= 3 ? adjMonsters : adjMonsters.slice(0, 1);
        for (const m of targets) {
          damageMonster(state, null, m, dmg, 'fire', content, events, 'Hearth Turret');
        }
        break;
      }
      case 'ice_wall': {
        if (b.stage >= 2) {
          for (const m of state.monsters) {
            if (chebyshevDistance(tile, m.position) <= 1) {
              m.frozenRounds = Math.max(m.frozenRounds, 1);
            }
          }
        }
        break;
      }
      case 'thornfence': {
        if (b.stage >= 2) {
          const dmg = stageDef.amount ?? 1;
          for (const m of [...state.monsters]) {
            if (chebyshevDistance(tile, m.position) <= 1) {
              damageMonster(state, null, m, dmg, 'arcane', content, events, 'Thornfence');
            }
          }
        }
        break;
      }
      case 'forge_pit': {
        if (b.stage >= 3) {
          for (const p of getLivingPlayers(state)) {
            if (chebyshevDistance(tile, p.position) <= 1) {
              addMagic(p, stageDef.magicAmount ?? 1);
            }
          }
        }
        break;
      }
      case 'sun_shade': {
        const heal = stageDef.amount ?? 1;
        for (const p of getLivingPlayers(state)) {
          if (chebyshevDistance(tile, p.position) <= 1) {
            healPlayer(state, null, p, heal, content, events, 'Sun Shade');
          }
        }
        break;
      }
      case 'stilt_hut': {
        if (b.stage >= 3) {
          for (const p of getLivingPlayers(state)) {
            if (sameCoord(p.position, tile)) {
              drawCardsForPlayer(state, p, stageDef.drawAmount ?? 1, content, events);
            }
          }
        }
        break;
      }
    }
  }
}

function triggerRoundEndEvent(state: GameState, content: ContentBundle, events: GameLogEntry[]): void {
  if (state.eventDeck.length === 0) {
    if (state.eventDiscard.length === 0) return;
    withRng(state, (rng) => {
      state.eventDeck = rng.shuffle(state.eventDiscard);
    });
    state.eventDiscard = [];
  }
  const eventId = state.eventDeck.shift()!;
  state.eventDiscard.push(eventId);
  const ev = content.events.get(eventId);
  if (!ev) return;

  pushLog(state, events, 'event_card', `Event: ${ev.name}. ${ev.description}`, {
    data: { eventId: ev.id, name: ev.name }
  });

  switch (ev.effect.kind) {
    case 'move_all_small_monsters': {
      const steps = (ev.effect.tiles as number) ?? 1;
      for (const m of state.monsters) {
        const living = getLivingPlayers(state);
        if (living.length === 0) break;
        const nearest = [...living].sort(
          (a, b) => chebyshevDistance(m.position, a.position) - chebyshevDistance(m.position, b.position)
        )[0];
        moveSmallMonsterToward(state, m, nearest.position, steps, content, events);
      }
      break;
    }
    case 'grant_item_all_players': {
      const openItems = content.lists.openItems;
      for (const p of getLivingPlayers(state)) {
        const item = withRng(state, (rng) => rng.weightedPick(openItems, (i) => rarityWeight(i.rarity)));
        grantItemToPlayer(state, p, item.id, content, events, 'Lucky Find');
      }
      break;
    }
    case 'buff_small_monsters_health': {
      const amt = (ev.effect.amount as number) ?? 1;
      for (const m of state.monsters) {
        growMonsterStat(state, m, { health: amt }, 'Night Falls (Event Card)', events);
      }
      break;
    }
    case 'heal_campsite_players': {
      if (!state.campsite.destroyed) {
        const amt = (ev.effect.amount as number) ?? 1;
        const arcAmt = (ev.effect.arcs as number) ?? 0;
        for (const p of getLivingPlayers(state)) {
          if (state.tiles[coordKey(p.position)]?.biome === 'campsite') {
            healPlayer(state, null, p, amt, content, events, 'Hearth Warmth');
            if (arcAmt > 0) addArcs(state, p, arcAmt, events, 'Hearth Warmth');
          }
        }
      }
      break;
    }
    case 'make_random_explored_dangerous': {
      const candidates = Object.values(state.tiles).filter(
        (t) => t.explored && t.biome !== 'campsite' && !t.isCliff && !t.isWall && !t.isDangerous
      );
      if (candidates.length > 0) {
        const chosen = withRng(state, (rng) => rng.pick(candidates));
        chosen.isDangerous = true;
        chosen.dangerRevealed = true;
      }
      break;
    }
    case 'grow_random_small_monster': {
      if (state.monsters.length > 0) {
        const chosen = withRng(state, (rng) => rng.pick(state.monsters));
        growMonsterStat(state, chosen, { health: (ev.effect.amount as number) ?? 1 }, 'Lure (Event Card)', events);
      }
      break;
    }
  }
}

/** Pure timer logic (M1 & M8): 45s turn skip, 90s table-wide idle pause. */
export function tickTimers(
  state: GameState,
  deltaSeconds: number,
  content: ContentBundle = loadDefaultContent()
): GameLogEntry[] {
  const events: GameLogEntry[] = [];
  if (state.phase === 'ended' || state.timers.paused || deltaSeconds <= 0) {
    return events;
  }

  state.timers.turnSecondsElapsed += deltaSeconds;
  state.timers.tableIdleSecondsElapsed += deltaSeconds;

  // 90s table-wide idle pauses the game until someone acts
  if (state.timers.tableIdleSecondsElapsed >= content.config.game.tableIdlePauseSeconds) {
    state.timers.paused = true;
    state.timers.pauseReason = 'table_idle';
    pushLog(state, events, 'game_paused', 'No actions for 90 seconds. Game paused until a player acts.', {
      data: { reason: 'table_idle' }
    });
    return events;
  }

  // 45s turn timer skips the active player's turn
  if (state.timers.turnSecondsElapsed >= content.config.game.turnTimerSeconds) {
    const active = getActivePlayer(state);
    state.timers.turnSecondsElapsed = 0;
    pushLog(state, events, 'turn_timeout', `${active.name} did not act within 45 seconds. Turn skipped!`, {
      actorId: active.id
    });
    finishPlayerTurn(state, content, events);
  }

  return events;
}

/** Handle player disconnect pause & reconnect resume (Section 3 & Section 6). */
export function setPlayerConnection(
  state: GameState,
  playerId: string,
  connected: boolean
): GameLogEntry[] {
  const events: GameLogEntry[] = [];
  const player = state.players[playerId];
  if (!player) return events;

  player.disconnected = !connected;
  if (!connected) {
    if (!state.timers.disconnectedPlayerIds.includes(playerId)) {
      state.timers.disconnectedPlayerIds.push(playerId);
    }
    state.timers.paused = true;
    state.timers.pauseReason = 'player_disconnect';
    pushLog(state, events, 'player_disconnected', `${player.name} disconnected. Game paused until they reconnect.`, {
      actorId: playerId
    });
  } else {
    state.timers.disconnectedPlayerIds = state.timers.disconnectedPlayerIds.filter((id) => id !== playerId);
    pushLog(state, events, 'player_reconnected', `${player.name} reconnected!`, {
      actorId: playerId
    });
    if (
      state.timers.disconnectedPlayerIds.length === 0 &&
      state.timers.pauseReason === 'player_disconnect'
    ) {
      state.timers.paused = false;
      state.timers.pauseReason = 'none';
      pushLog(state, events, 'game_resumed', 'All players connected. Game resumed!');
    }
  }
  return events;
}

/** Build end-of-game scoring summary (Section 18). */
export function getGameSummary(state: GameState): GameSummary {
  const players = state.turnOrder.map((id) => {
    const p = state.players[id];
    return {
      id: p.id,
      name: p.name,
      characterId: p.characterId,
      eliminated: p.eliminated,
      wasTraitor: p.isTraitor,
      wasWizard: p.isWizard,
      stats: { ...p.stats }
    };
  });

  let mvpPlayerId: string | null = null;
  let maxDmg = -1;
  for (const p of players) {
    if (p.stats.damageDealt > maxDmg) {
      maxDmg = p.stats.damageDealt;
      mvpPlayerId = p.id;
    }
  }

  return {
    outcome: state.outcome,
    outcomeReason: state.outcomeReason,
    roundsPlayed: state.round,
    mvpPlayerId,
    players
  };
}

/**
 * Project authoritative GameState into a player-scoped view so secrets never leak to clients:
 * - Only the traitor sees their traitor role, ability, and border tint (until discovered).
 * - Dangerous tiles remain hidden until stepped on or revealed (except for Kestrel's Keen Eyes).
 * - Other players' hands and spell counts are hidden.
 * - Boss plannedNextMove is hidden except for Corin with Eagle Sight or a Stage 3 Lookout.
 */
export function getPlayerView(
  state: GameState,
  viewerId: string,
  content: ContentBundle = loadDefaultContent()
) {
  const viewer = state.players[viewerId];
  const viewerChar = viewer ? content.characters.get(viewer.characterId) : undefined;
  const canSeeHiddenDanger = viewerChar?.activeAbility.effect === 'see_dangerous_tiles';

  const hasLookoutWarning = Object.values(state.tiles).some(
    (t) => t.building?.buildingId === 'lookout' && t.building.stage >= 2
  );
  const canPreviewBossMove =
    Boolean(
      viewer &&
        viewer.unlockedAbility &&
        viewerChar?.unlock.effect.kind === 'preview_boss_next_move'
    ) || hasLookoutWarning;

  // Part 1: Full region layout, biome boundaries, transition features, walkable structures, and location icons are visible from start.
  // Fog hides only the CONTENTS of unexplored regions (monsters, hidden dangers, crystals, dropped items).
  const projectedTiles = Object.values(state.tiles).map((t) => {
    if (!t.explored) {
      return {
        key: t.key,
        x: t.x,
        y: t.y,
        blockX: t.blockX,
        blockY: t.blockY,
        explored: false,
        biome: t.biome,
        regionId: t.regionId,
        surface: t.surface,
        transition: t.transition,
        exitInfo: t.exitInfo ?? null,
        structureId: t.structureId,
        structureType: t.structureType,
        structureRole: t.structureRole,
        structureName: t.structureName,
        isCliff: t.isCliff,
        isWall: t.isWall,
        isDangerousVisible: false,
        hasCrystal: false,
        hasRubble: t.hasRubble,
        hasLavaPatch: t.hasLavaPatch,
        isBossTerritory: t.isBossTerritory,
        locationId: t.locationId,
        building: null,
        barrier: null,
        droppedItems: []
      };
    }
    return {
      key: t.key,
      x: t.x,
      y: t.y,
      blockX: t.blockX,
      blockY: t.blockY,
      explored: true,
      biome: t.biome,
      regionId: t.regionId,
      surface: t.surface,
      transition: t.transition,
      exitInfo: t.exitInfo ?? null,
      structureId: t.structureId,
      structureType: t.structureType,
      structureRole: t.structureRole,
      structureName: t.structureName,
      isCliff: t.isCliff,
      isWall: t.isWall,
      isDangerousVisible: t.isDangerous && (t.dangerRevealed || canSeeHiddenDanger),
      hasCrystal: t.hasCrystal && !t.crystalHarvested,
      hasRubble: t.hasRubble,
      hasLavaPatch: t.hasLavaPatch,
      isBossTerritory: t.isBossTerritory,
      locationId: t.locationId,
      building: t.building,
      barrier: t.barrier,
      droppedItems: t.droppedItems
    };
  });

  const projectedPlayers = state.turnOrder.map((id) => {
    const p = state.players[id];
    const isSelf = id === viewerId;
    const showTraitor = p.traitorRevealed || state.phase === 'ended' || (isSelf && p.isTraitor);
    const spellCount = p.hand.filter((c) => c.kind === 'spell').length + p.deck.filter((c) => c.kind === 'spell').length;
    const effSpeed = getEffectiveSpeed(p, content);
    return {
      id: p.id,
      name: p.name,
      isBot: Boolean(p.isBot),
      characterId: p.characterId,
      position: p.position,
      health: p.health,
      maxHealth: p.maxHealth,
      magic: 0,
      maxMagic: 0,
      arcs: p.arcs,
      baseSpeed: p.baseSpeed,
      speedModifier: p.speedModifier,
      speed: effSpeed,
      eliminated: p.eliminated,
      disconnected: p.disconnected,
      isWizard: p.isWizard,
      visitedScriptorium: p.visitedScriptorium,
      unlockedAbility: p.unlockedAbility,
      unlockProgress: p.unlockProgress,
      items: p.items,
      handCount: p.hand.length,
      hand: isSelf ? p.hand : [],
      deckCount: p.deck.length,
      spellCount: isSelf ? spellCount : null,
      isTraitor: showTraitor ? p.isTraitor : false,
      traitorRevealed: p.traitorRevealed,
      traitorBorderTint: isSelf && p.isTraitor,
      traitorAbilityId: isSelf && p.isTraitor ? p.traitorAbilityId : null,
      usedSignatureThisTurn: p.usedSignatureThisTurn,
      usedGeneralThisTurn: p.usedGeneralThisTurn,
      usedCardThisTurn: Boolean(p.usedCardThisTurn || p.usedGeneralThisTurn),
      marketOpenThisTurn: Boolean(p.marketOpenThisTurn),
      freeMovesUsedThisTurn: p.freeMovesUsedThisTurn,
      movesRemaining: Math.max(0, effSpeed - p.freeMovesUsedThisTurn),
      riposteActive: p.riposteActive,
      stealthRounds: isSelf ? p.stealthRounds : 0,
      defenseBonus: p.defenseBonus,
      rootedTurns: p.rootedTurns,
      frozenTurns: p.frozenTurns
    };
  });

  const visibleMonsters = state.monsters
    .filter((m) => !m.hidden && state.tiles[coordKey(m.position)]?.explored)
    .map((m) => ({ ...m }));

  const visibleLog = state.log
    .filter((entry) => !entry.privateToPlayerId || entry.privateToPlayerId === viewerId || state.phase === 'ended')
    .slice(-50);

  return {
    seed: state.seed,
    phase: state.phase,
    outcome: state.outcome,
    outcomeReason: state.outcomeReason,
    round: state.round,
    turnOrder: state.turnOrder,
    activePlayerId: state.turnOrder[state.activeTurnIndex],
    viewerId,
    players: projectedPlayers,
    tiles: projectedTiles,
    monsters: visibleMonsters,
    boss: {
      ...buildHunterOverview(state, content),
      position: state.boss.position,
      defeated: state.boss.defeated,
      plannedNextMove: canPreviewBossMove ? state.boss.plannedNextMove : null
    },
    campsite: state.campsite,
    traitorAbilityPoolInPlay: state.traitorAbilityPoolInPlay,
    traitorSharedPowerActive: state.traitorSharedPowerActive,
    marketStock: state.marketStock,
    pendingTrades: state.pendingTrades.filter((t) => t.fromPlayerId === viewerId || t.toPlayerId === viewerId),
    pendingExplore: state.pendingExplore?.playerId === viewerId ? state.pendingExplore : null,
    timers: {
      turnSecondsRemaining: Math.max(0, content.config.game.turnTimerSeconds - state.timers.turnSecondsElapsed),
      tableIdleSecondsElapsed: state.timers.tableIdleSecondsElapsed,
      paused: state.timers.paused,
      pauseReason: state.timers.pauseReason
    },
    secretPeekResults: state.secretPeekResults[viewerId] ?? [],
    log: visibleLog,
    summary: state.phase === 'ended' ? getGameSummary(state) : null
  };
}
