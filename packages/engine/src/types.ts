// Pure TypeScript types for Hollowhearth rules engine (no rendering or networking imports).

export type DamageType = 'physical' | 'fire' | 'arcane';
export type Rarity = 'common' | 'rare' | 'legendary';
export type GeneralActionType = 'draw' | 'explore' | 'build' | 'attack';
export type BiomeId = 'campsite' | 'frozen_span' | 'sunken_ruins' | 'lava_depths';

export interface Coord {
  x: number;
  y: number;
}

export interface GameConfig {
  version: string;
  game: {
    minPlayers: number;
    maxPlayers: number;
    traitorChance4Player: number;
    traitorChance3Player: number;
    turnTimerSeconds: number;
    tableIdlePauseSeconds: number;
    victoryReturnTimerSeconds: number;
    bossSpawnRound: number;
    startingHandSize: number;
    handLimit: number;
    itemCarryLimit: number;
    startingArcs: number;
    maxMagic: number;
    defaultBaseHealth: number;
    defaultBaseMagic: number;
    exploreRerollArcCost: number;
    unmaskArcCost: number;
    unmaskWrongPenaltyHealth: number;
    fallenMonsterHealth: number;
    fallenMonsterAttack: number;
    bossBaseHealth: number;
    bossMinHealth: number;
    bossMaxHealth: number;
    bossAbility2Round: number;
    bossSoulDrainHealPerRound: number;
    traitorSharedPowerBonusMaxHealth: number;
    traitorSharedPowerCampsiteHeal: number;
    // TODO(TBD): Confirm whether Attack is the only action type allowed twice per turn with a card.
    tbdAllowDuplicateAttackWithCard: boolean;
    // Movement steps per turn (default 3)
    tbdFreeMovementLimitPerTurn: number | null;
    // Arcs dropped when defeating a monster
    tbdMonsterArcDrop: number;
    // Arcs gained at start of each turn
    turnStartArcIncome?: number;
    // Arcs gained when discovering a new tile
    exploreArcReward?: number;
    // TODO(TBD): Clarify boss-alive traitor win condition edge case.
    tbdTraitorWinsIfBossAliveAndExplorersDead: boolean;
  };
  map: {
    blockSize: number;
    initialGridRadius: number;
    maxGridRadius: number;
    bossTerritoryMinDistance: number;
    dangerousTileBaseChance: number;
    dangerousTileDamage: number;
    cliffChance: number;
    crystalChance: number;
    crystalHarvestArcs: number;
  };
  market: {
    pricesByRarity: Record<Rarity, number>;
    stockSize: number;
  };
}

export interface CharacterDef {
  id: string;
  name: string;
  title: string;
  role: string;
  active: boolean;
  baseHealth: number;
  baseMagic: number;
  startingArcs: number;
  speed?: number;
  basicAttackDamage: number;
  basicAttackType: DamageType;
  basicAttackRange: number;
  accentColor: string;
  secondaryColor: string;
  look: string;
  activeAbility: {
    id: string;
    name: string;
    description: string;
    effect: string;
    amount?: number;
    usesPerRound?: number;
  };
  signatureAction: {
    id: string;
    name: string;
    description: string;
    effect: string;
    damageType?: DamageType;
    amount?: number;
    durationRounds?: number;
    knockback?: number;
    maxTargets?: number;
    range?: number;
  };
  startingItem: string;
  signatureCardId?: string;
  exclusiveCards: string[];
  deckCards?: string[];
  unlock: {
    id: string;
    name: string;
    description: string;
    condition: { kind: string; threshold: number };
    effect: { kind: string; amount?: number; usesPerGame?: number; usesPerRound?: number };
  };
  backstory: string;
  revealScript: string;
}

export interface CardDef {
  id: string;
  name: string;
  type: 'action' | 'character' | 'spell';
  owner?: string;
  rarity: Rarity;
  arcCost: number;
  reusable: boolean;
  alwaysInHand?: boolean;
  damageType?: DamageType;
  description: string;
  effect: Record<string, unknown>;
}

export interface ItemDef {
  id: string;
  name: string;
  rarity: Rarity;
  reusable: boolean;
  uses: number | null;
  usesPerRound?: number;
  inOpenPool: boolean;
  description: string;
  effect: Record<string, unknown>;
}

export interface MonsterDef {
  id: string;
  name: string;
  biome: BiomeId;
  starter: boolean;
  health: number;
  damageType: DamageType;
  weakness: DamageType;
  immunity?: DamageType;
  attack: number;
  range: number;
  trait: string;
  traitDescription: string;
  movement: number;
}

export interface BiomeDef {
  id: BiomeId;
  name: string;
  palette: string[];
  monsters: string[];
  buildings: string[];
  modifier: { kind: string; effect: string };
  decor: { kind: string; harvest: string | null };
}

export interface BossPartDef {
  id: string;
  name: string;
  slot: 'head' | 'body' | 'weapon';
  healthModifier: number;
  abilityPool: string[];
  weakness: DamageType;
  bioHint: string;
}

export interface BossAbilityDef {
  id: string;
  name: string;
  description: string;
  damageType: DamageType;
  amount: number;
  range?: number;
  tileCount?: number;
  healAmount?: number;
  kind: string;
}

export interface BuildingStageDef {
  stage: 1 | 2 | 3;
  effect: string;
  description: string;
  amount?: number;
  count?: number;
  durationRounds?: number;
  range?: number;
  magicAmount?: number;
  drawAmount?: number;
}

export interface BuildingDef {
  id: string;
  name: string;
  active?: boolean;
  biome: BiomeId | null;
  cost: { arcs: number };
  maxHealth: number;
  stages: BuildingStageDef[];
}

export interface LocationDef {
  id: string;
  name: string;
  description: string;
  biomes: BiomeId[];
  effect: Record<string, unknown>;
}

export interface SpellDef {
  id: string;
  name: string;
  cardId: string;
  cost: { magic: number; arcs: number };
  damageType: DamageType;
  amount: number;
  range: number;
  description: string;
  effect: Record<string, unknown>;
}

export interface EventDef {
  id: string;
  name: string;
  trigger: 'round_end';
  description: string;
  effect: Record<string, unknown>;
}

export interface TraitorAbilityDef {
  id: string;
  name: string;
  arcCost: number;
  description: string;
  effect: Record<string, unknown>;
}

export interface CampsiteUpgradeDef {
  id: string;
  name: string;
  cost: { arcs: number };
  tbdCostNote?: string;
  description: string;
  effect: Record<string, unknown>;
}

export interface ContentBundle {
  config: GameConfig;
  characters: Map<string, CharacterDef>;
  cards: Map<string, CardDef>;
  items: Map<string, ItemDef>;
  monsters: Map<string, MonsterDef>;
  biomes: Map<string, BiomeDef>;
  bossParts: Map<string, BossPartDef>;
  bossAbilities: Map<string, BossAbilityDef>;
  buildings: Map<string, BuildingDef>;
  locations: Map<string, LocationDef>;
  spells: Map<string, SpellDef>;
  events: Map<string, EventDef>;
  traitorAbilities: Map<string, TraitorAbilityDef>;
  campsiteUpgrades: Map<string, CampsiteUpgradeDef>;
  lists: {
    characters: CharacterDef[];
    activeCharacters: CharacterDef[];
    cards: CardDef[];
    openActionCards: CardDef[];
    items: ItemDef[];
    openItems: ItemDef[];
    monsters: MonsterDef[];
    biomes: BiomeDef[];
    explorableBiomes: BiomeDef[];
    bossParts: BossPartDef[];
    bossAbilities: BossAbilityDef[];
    buildings: BuildingDef[];
    locations: LocationDef[];
    spells: SpellDef[];
    events: EventDef[];
    traitorAbilities: TraitorAbilityDef[];
    campsiteUpgrades: CampsiteUpgradeDef[];
  };
}

export interface BarrierToken {
  id: string;
  roundsRemaining: number;
  ownerId: string;
}

export interface BuildingInstance {
  id: string;
  buildingId: string;
  stage: 1 | 2 | 3;
  health: number;
  maxHealth: number;
  ownerId: string;
}

export interface DroppedItem {
  instanceId: string;
  itemId: string;
  usesRemaining: number | null;
}

export type GroundSurface =
  | 'grass'
  | 'dirt'
  | 'stone_paving'
  | 'cobble'
  | 'moss'
  | 'rubble'
  | 'water'
  | 'snow'
  | 'ice'
  | 'basalt'
  | 'lava'
  | 'sand'
  | 'sandstone'
  | 'interior_flagstone';

export type BiomeTransitionKind = 'road' | 'bridge' | 'shoreline' | 'frost_creep' | 'ash_border';
export type StructureType = 'ruined_temple' | 'watch_tower' | 'gatehouse';

export interface ExitPathInfo {
  biome: BiomeId;
  locationId: string;
  distance: number;
  threat: 'Low' | 'Moderate' | 'High';
  revealed?: boolean;
}

export interface Tile {
  key: string;
  x: number;
  y: number;
  blockX: number;
  blockY: number;
  biome: BiomeId;
  regionId: string;
  surface: GroundSurface;
  transition: BiomeTransitionKind | null;
  exitInfo?: ExitPathInfo | null;
  structureId: string | null;
  structureType: StructureType | null;
  structureRole: 'interior' | 'entrance' | null;
  structureName: string | null;
  explored: boolean;
  isCliff: boolean;
  isWall: boolean;
  isDangerous: boolean;
  dangerRevealed: boolean;
  hasCrystal: boolean;
  crystalHarvested: boolean;
  hasRubble: boolean;
  hasLavaPatch: boolean;
  isBossTerritory: boolean;
  locationId: string | null;
  building: BuildingInstance | null;
  barrier: BarrierToken | null;
  droppedItems: DroppedItem[];
  locationVisitedThisRoundBy: string[];
}

export interface CardInstance {
  instanceId: string;
  cardId: string;
  kind: 'action' | 'character' | 'spell';
  reusable: boolean;
  alwaysInHand?: boolean;
}

export interface ItemInstance {
  instanceId: string;
  itemId: string;
  usesRemaining: number | null;
  usedThisRound: boolean;
}

export interface PlayerStats {
  damageDealt: number;
  damageTaken: number;
  buildingsBuilt: number;
  arcsEarned: number;
  cardsPlayed: number;
  itemsUsed: number;
  turnsTaken: number;
  healingDone: number;
  tilesExplored: number;
  rangedAttacksMade: number;
}

export interface PlayerState {
  id: string;
  name: string;
  isBot?: boolean;
  characterId: string;
  position: Coord;
  health: number;
  maxHealth: number;
  magic: number;
  maxMagic: number;
  arcs: number;
  baseSpeed: number;
  speedModifier: number;
  eliminated: boolean;
  disconnected: boolean;
  isTraitor: boolean;
  traitorRevealed: boolean;
  traitorAbilityId: string | null;
  traitorSecretRevealUsedThisRound: boolean;
  isWizard: boolean;
  visitedScriptorium: boolean;
  deck: CardInstance[];
  hand: CardInstance[];
  discard: CardInstance[];
  items: ItemInstance[];
  bonusItemSlots: number;
  unlockProgress: number;
  unlockedAbility: boolean;
  unlockUsedCount: number;
  // Per-round / per-turn flags
  sanctifiedGuardUsedThisRound: boolean;
  ironBodyUsedThisRound: boolean;
  bladeDanceUsedThisRound: boolean;
  riposteActive: boolean;
  stealthRounds: number;
  defenseBonus: number;
  defenseBonusRounds: number;
  rootedTurns: number;
  frozenTurns: number;
  skipNextTurn: boolean;
  nextAttackTypeOverride: DamageType | null;
  mirrorVeilTargetMonsterId: string | null;
  // Turn action tracking
  usedSignatureThisTurn: boolean;
  usedGeneralThisTurn: boolean;
  usedCardThisTurn?: boolean;
  marketOpenThisTurn?: boolean;
  generalActionsUsedThisTurn: GeneralActionType[];
  freeMovesUsedThisTurn: number;
  stats: PlayerStats;
}

export interface MonsterInstance {
  id: string;
  monsterId: string;
  name: string;
  biome: BiomeId;
  position: Coord;
  health: number;
  maxHealth: number;
  damageType: DamageType;
  weakness: DamageType;
  immunity?: DamageType;
  attack: number;
  range: number;
  movement: number;
  trait: string;
  isFallen: boolean;
  fallenPlayerId?: string;
  stunnedRounds: number;
  rootedRounds: number;
  frozenRounds: number;
  hidden: boolean;
  statChangePopup?: string;
}

export interface BossState {
  spawned: boolean;
  spawnedOnRound: number | null;
  defeated: boolean;
  position: Coord | null;
  headPartId: string;
  bodyPartId: string;
  weaponPartId: string;
  name: string;
  health: number;
  maxHealth: number;
  weakness: DamageType;
  shiftedWeakness: DamageType;
  halfHealthTransformed: boolean;
  abilityIds: string[];
  unlockedAbilityCount: number;
  nextAbilityIndex: number;
  soulDrainUnlocked: boolean;
  bio: string;
  journalHints: string[];
  plannedNextMove: Coord | null;
}

export interface CampsiteState {
  health: number;
  maxHealth: number;
  destroyed: boolean;
  upgrades: string[];
  vaultItems: ItemInstance[];
}

export interface PendingTradeOffer {
  id: string;
  fromPlayerId: string;
  toPlayerId: string;
  arcs: number;
  cardInstanceIds: string[];
}

export interface MarketStockItem {
  id: string;
  kind: 'card' | 'item' | 'spell' | 'event';
  refId: string;
  price: number;
}

export interface PendingExploreReroll {
  playerId: string;
  blockX: number;
  blockY: number;
  targetCoord: Coord;
  biome: BiomeId;
  rerolled: boolean;
}

export interface TimerState {
  turnSecondsElapsed: number;
  tableIdleSecondsElapsed: number;
  paused: boolean;
  pauseReason: 'none' | 'table_idle' | 'player_disconnect';
  disconnectedPlayerIds: string[];
}

export type GameOutcome = 'none' | 'explorers_win' | 'traitor_win' | 'monsters_win';

export interface GameLogEntry {
  seq: number;
  round: number;
  type: string;
  message: string;
  actorId?: string;
  data?: Record<string, unknown>;
  /** If set, only this player (or everyone if omitted) may see this entry in projected view */
  privateToPlayerId?: string;
}

export interface GameState {
  seed: string;
  rngState: number;
  nextEntityId: number;
  phase: 'active' | 'ended';
  outcome: GameOutcome;
  outcomeReason: string | null;
  round: number;
  turnOrder: string[];
  activeTurnIndex: number;
  players: Record<string, PlayerState>;
  tiles: Record<string, Tile>;
  exploredBlocks: string[];
  bossTerritoryBlock: { blockX: number; blockY: number };
  monsters: MonsterInstance[];
  boss: BossState;
  campsite: CampsiteState;
  traitorPresent: boolean;
  traitorAbilityPoolInPlay: string[];
  traitorSharedPowerActive: boolean;
  unmaskUsedInGame?: boolean;
  eventDeck: string[];
  eventDiscard: string[];
  marketStock: MarketStockItem[];
  pendingTrades: PendingTradeOffer[];
  pendingExplore: PendingExploreReroll | null;
  timers: TimerState;
  log: GameLogEntry[];
  /** Records last secret peek result for a player */
  secretPeekResults: Record<string, { targetPlayerId: string; cardId: string; round: number }[]>;
}

export interface PlayerSetup {
  id: string;
  name: string;
  characterId: string;
  isBot?: boolean;
}

export type PlayerIntent =
  | { type: 'move'; playerId: string; target: Coord }
  | { type: 'draw'; playerId: string }
  | { type: 'explore'; playerId: string; target: Coord; reroll?: boolean }
  | { type: 'explore_reroll'; playerId: string }
  | { type: 'build'; playerId: string; buildingId: string; target: Coord }
  | { type: 'attack'; playerId: string; targetMonsterId?: string; targetBoss?: boolean; targetPlayerId?: string; itemInstanceId?: string }
  | { type: 'signature'; playerId: string; target?: Coord; targetMonsterId?: string; targetBoss?: boolean; targetPlayerIds?: string[] }
  | { type: 'play_card'; playerId: string; cardInstanceId: string; target?: Coord; target2?: Coord; targetMonsterId?: string; targetBoss?: boolean; targetPlayerId?: string }
  | { type: 'use_item'; playerId: string; itemInstanceId: string; targetMonsterId?: string; targetBoss?: boolean; targetPlayerId?: string }
  | { type: 'cast_spell'; playerId: string; spellId: string; targetMonsterId?: string; targetBoss?: boolean; targetPlayerId?: string; target?: Coord }
  | { type: 'harvest_crystal'; playerId: string }
  | { type: 'visit_location'; playerId: string; marketBuyId?: string }
  | { type: 'pickup_dropped_item'; playerId: string; itemInstanceId: string }
  | { type: 'campsite_upgrade'; playerId: string; upgradeId: string }
  | { type: 'vault_store'; playerId: string; itemInstanceId: string }
  | { type: 'vault_take'; playerId: string; itemInstanceId: string }
  | { type: 'trade_offer'; playerId: string; toPlayerId: string; arcs?: number; cardInstanceIds?: string[] }
  | { type: 'trade_accept'; playerId: string; tradeId: string }
  | { type: 'trade_decline'; playerId: string; tradeId: string }
  | { type: 'traitor_ability'; playerId: string; target?: Coord; targetPlayerId?: string; stealKind?: 'arcs' | 'item' }
  | { type: 'traitor_secret_reveal'; playerId: string; toPlayerId: string; cardInstanceId: string }
  | { type: 'unmask'; playerId: string; targetPlayerId: string }
  | { type: 'end_turn'; playerId: string };

export interface ActionResult {
  ok: boolean;
  error?: string;
  events: GameLogEntry[];
}

export interface GameSummary {
  outcome: GameOutcome;
  outcomeReason: string | null;
  roundsPlayed: number;
  mvpPlayerId: string | null;
  players: Array<{
    id: string;
    name: string;
    characterId: string;
    eliminated: boolean;
    wasTraitor: boolean;
    wasWizard: boolean;
    stats: PlayerStats;
  }>;
}
