// Pure Hollowhearth Rules Engine domain types (zero Phaser imports).

export interface Coord {
  x: number;
  y: number;
}

export type BiomeId = 'frozen_span' | 'sunken_ruins' | 'lava_depths' | 'overgrown_terraces';
export type TileBiomeId = BiomeId | 'camp';
export type HeightLevel = 0 | 1 | 2;

export interface BiomeDiscoveryModifiers {
  relicMultiplier: number;
  trapMultiplier: number;
}

export interface BiomeDef {
  id: BiomeId;
  name: string;
  baseColor: string;
  sideColor: string;
  accentColor: string;
  surfaces: string[];
  obstacles: string[];
  specialFeature: string;
  discoveryModifiers: BiomeDiscoveryModifiers | null;
  description: string;
}

export interface ObstacleDef {
  id: string;
  name: string;
  blocksMovement: boolean;
  blocksLineOfSight: boolean;
  moveCost: number;
  crossableWith: string | null;
}

export interface TileFeatureDef {
  id: string;
  name: string;
  startOfTurnShield?: number;
  startOfTurnArcs?: number;
  startOfTurnDamageIfNoShield?: number;
  onEnterHeal?: number;
}

export interface CrossingDef {
  id: string;
  name: string;
  allowsCliffCrossing?: boolean;
  allowsObstacleCrossing?: boolean;
}

export interface TilesContent {
  obstacles: ObstacleDef[];
  features: TileFeatureDef[];
  crossings: CrossingDef[];
}

export interface ExplorerDef {
  id: string;
  name: string;
  fullName: string;
  role: string;
  spriteId: string;
  maxHealth: number;
  speed: number;
  startingArcs: number;
  reusableCardIds: [string, string];
  passiveId: string | null;
  passiveName?: string;
  passiveDescription?: string;
  accentColor: string;
  flavorText: string;
}

export interface MonsterOnHitEffect {
  kind: 'slow' | 'poison' | 'web';
  amount: number;
  durationRounds: number;
}

export interface MonsterDef {
  id: string;
  name: string;
  biomeId: BiomeId;
  maxHealth: number;
  attack: number;
  damageTag: string | null;
  onHitEffect: MonsterOnHitEffect | null;
}

export type CardCategory = 'reusable' | 'earned';

export type CardTargeting =
  | 'self'
  | 'adjacent_enemy'
  | 'all_adjacent_enemies'
  | 'line_enemy'
  | 'self_or_adjacent_ally'
  | 'adjacent_ally'
  | 'adjacent_tile';

export interface CardEffectDef {
  damage?: number;
  hits?: number;
  aoeAdjacent?: boolean;
  isBowShot?: boolean;
  nextBowShotBonusDamage?: number;
  slowTargetNextTurn?: number;
  shield?: number;
  pushImmune?: boolean;
  heal?: number;
  canRevive?: boolean;
  draw?: number;
  speedBonus?: number;
  knockback?: number;
  buildMonument?: boolean;
  passive?:
    | 'heavy_strike_bonus_damage'
    | 'shield_bonus'
    | 'turn_start_arcs'
    | 'bow_shot_bonus_range'
    | 'heal_bonus'
    | 'permanent_speed';
  amount?: number;
}

export interface CardDef {
  id: string;
  name: string;
  category: CardCategory;
  reusable: boolean;
  ownerId?: string;
  arcCost: number;
  targeting: CardTargeting;
  range: number;
  effect: CardEffectDef;
  description: string;
}

export type DiscoveryId = 'empty' | 'monster' | 'arc_cache' | 'healing_herb' | 'relic' | 'trap';

export interface DiscoveryDef {
  id: DiscoveryId;
  name: string;
  weight: number;
  arcGain?: number;
  healAmount?: number;
  damage?: number;
}

export interface BeastDef {
  id: string;
  name: string;
  maxHealth: number;
  attack: number;
  moveSteps: number;
  roarThreshold: number;
  roarDamage: number;
  roarIgnoresShield: boolean;
}

export interface GameConfig {
  gridWidth: number;
  gridHeight: number;
  campPosition: Coord;
  beastLairMinDistance: number;
  minPlayers: number;
  maxPlayers: number;
  maxArcs: number;
  arcsPerTurn: number;
  drawPerTurn: number;
  handLimit: number;
  reusableCardsPerExplorer: number;
  maxEarnedCards: number;
  earnedOverflowArcs: number;
  startingMonstersCount: number;
  startingMonsterMaxDistanceFromCamp: number;
  monsterArcDropChance: number;
  monsterArcDropAmount: number;
  basicStrikeDamage: number;
  basicStrikeRange: number;
  reviveHealth: number;
  minSpeed: number;
  highGroundLevel: HeightLevel;
  uphillExtraSpeedCost: number;
  cliffHeightDifference: number;
  highGroundBowRangeBonus: number;
  monsterAggroRange: number;
  monsterMoveSteps: number;
  poisonDamagePerTurn: number;
  maxMonumentsPerExplorer: number;
  monumentArcPerTurn: number;
  monumentMaxHeightDiff: number;
}

export interface ContentBundle {
  config: GameConfig;
  biomes: ReadonlyMap<BiomeId, BiomeDef>;
  obstacles: ReadonlyMap<string, ObstacleDef>;
  features: ReadonlyMap<string, TileFeatureDef>;
  crossings: ReadonlyMap<string, CrossingDef>;
  explorers: ReadonlyMap<string, ExplorerDef>;
  monsters: ReadonlyMap<string, MonsterDef>;
  cards: ReadonlyMap<string, CardDef>;
  beast: BeastDef;
  discoveryTable: readonly DiscoveryDef[];
  lists: {
    biomes: readonly BiomeDef[];
    obstacles: readonly ObstacleDef[];
    features: readonly TileFeatureDef[];
    crossings: readonly CrossingDef[];
    explorers: readonly ExplorerDef[];
    monsters: readonly MonsterDef[];
    cards: readonly CardDef[];
    reusableCards: readonly CardDef[];
    earnedCards: readonly CardDef[];
  };
}

export interface CardInstance {
  instanceId: string;
  cardId: string;
}

export interface MonumentState {
  id: string;
  ownerId: string;
  ownerName: string;
  accentColor: string;
  position: Coord;
}

export interface TileState {
  key: string;
  x: number;
  y: number;
  biome: TileBiomeId;
  height: HeightLevel;
  surface: string;
  obstacle: string | null;
  feature: string | null;
  crossing: string | null;
  transition: 'road' | 'bridge' | 'shoreline' | 'frost_creep' | null;
  structureId: string | null;
  structureType: 'ruined_temple' | 'gatehouse' | null;
  structureRole: 'entrance' | 'interior' | null;
  isCamp: boolean;
  isBeastLair: boolean;
  revealed: boolean;
  entered: boolean;
  herbConsumed: boolean;
  discoveryOutcome: DiscoveryId | 'beast_lair' | null;
  monument: MonumentState | null;
}

export interface ExplorerState {
  id: string;
  name: string;
  fullName: string;
  role: string;
  spriteId: string;
  accentColor: string;
  passiveId: string | null;
  position: Coord;
  health: number;
  maxHealth: number;
  arcs: number;
  shield: number;
  pushImmuneThisTurn: boolean;
  nextBowShotBonusDamage: number;
  baseSpeed: number;
  speedRemaining: number;
  tempSpeedBonusThisTurn: number;
  speedPenaltyNextTurn: number;
  rangersTrailAppliedThisTurn: boolean;
  poisonRounds: number;
  knockedOut: boolean;
  usedBasicStrikeThisTurn: boolean;
  /** Unique earned card IDs held by this explorer (cap 4). */
  earnedCardIds: string[];
  /** Passive earned card IDs currently owned (kept in sync with earnedCardIds for passive checks). */
  relics: string[];
  /** Draw pile (contains ONLY earned cards, never reusable cards). */
  deck: CardInstance[];
  /** Active hand (contains the 2 reusable cards + drawn earned cards, up to handLimit 6). */
  hand: CardInstance[];
  /** Discard pile (contains ONLY played/overflow earned cards, never reusable cards). */
  discard: CardInstance[];
}

export interface MonsterState {
  id: string;
  defId: string;
  name: string;
  biomeId: BiomeId;
  position: Coord;
  health: number;
  maxHealth: number;
  attack: number;
  damageTag: string | null;
  slowedNextTurn: number;
}

export interface BeastState {
  id: string;
  name: string;
  position: Coord;
  health: number;
  maxHealth: number;
  attack: number;
  awakened: boolean;
  awakenedOnRound: number | null;
  roarTriggeredCount: number;
  slowedNextTurn: number;
}

export type GameStatus = 'active' | 'won' | 'lost';

export interface GameEvent {
  round: number;
  type:
    | 'game_started'
    | 'turn_started'
    | 'terrain_effect'
    | 'monument_income'
    | 'poison_damage'
    | 'cards_drawn'
    | 'card_discarded_overflow'
    | 'explorer_moved'
    | 'tile_revealed'
    | 'discovery'
    | 'beast_awakened'
    | 'card_played'
    | 'monument_built'
    | 'basic_strike'
    | 'monster_damaged'
    | 'monster_pushed'
    | 'monster_defeated'
    | 'beast_damaged'
    | 'beast_pushed'
    | 'beast_defeated'
    | 'monster_moved'
    | 'monster_attack'
    | 'beast_moved'
    | 'beast_attack'
    | 'beast_roar'
    | 'explorer_knocked_out'
    | 'explorer_revived'
    | 'round_ended'
    | 'game_over';
  message: string;
  actorId?: string;
  data?: Record<string, unknown>;
}

export interface GameState {
  seed: string;
  rngState: number;
  nextEntityId: number;
  width: number;
  height: number;
  round: number;
  status: GameStatus;
  activeExplorerIndex: number;
  campPosition: Coord;
  beastLairPosition: Coord;
  tiles: Record<string, TileState>;
  explorers: ExplorerState[];
  monsters: MonsterState[];
  beast: BeastState;
  events: GameEvent[];
  stats: {
    knockouts: number;
    revives: number;
    tilesRevealed: number;
    monstersDefeated: number;
    cardsPlayed: number;
    monumentsBuilt: number;
    arcsEarnedTotal: number;
    arcsEarnedFromMonuments: number;
    arcsEarnedFromDrops: number;
  };
}

export interface ActionTarget {
  monsterId?: string;
  targetBeast?: boolean;
  explorerId?: string;
  coord?: Coord;
}

export interface ActionResult {
  ok: boolean;
  state: GameState;
  events: GameEvent[];
  error?: string;
}
