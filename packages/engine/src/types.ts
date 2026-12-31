// Pure Hollowhearth Rules Engine domain types (zero Phaser imports).

export interface Coord {
  x: number;
  y: number;
}

export type BiomeId = 'frozen_span' | 'sunken_ruins' | 'lava_depths' | 'overgrown_terraces';
export type TileBiomeId = BiomeId | 'camp';
export type HeightLevel = 0 | 1 | 2;

export interface BiomeDiscoveryModifiers {
  relicMultiplier?: number;
  trapMultiplier?: number;
  healingHerbMultiplier?: number;
  petDiscoveryMultiplier?: number;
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

export interface MapTemplateObstacle {
  x: number;
  y: number;
  id: string;
  crossing?: string;
}

export type EdgeDir = 'n' | 's' | 'e' | 'w';

export interface WallEdgeDef {
  x: number;
  y: number;
  dir: EdgeDir;
}

export interface HouseTemplateDef {
  id: string;
  name: string;
  size: number;
  entrance: Coord;
  lair: Coord;
  walls: WallEdgeDef[];
  doors: WallEdgeDef[];
  optionalDoors?: WallEdgeDef[];
  structures: {
    healing_spring?: Coord;
    watchtower?: Coord;
    pet_den?: Coord;
    market?: Coord;
  };
  hazards?: Array<{ x: number; y: number; id: string }>;
  doorGuardTiles?: Coord[];
}

export interface HouseTemplatesConfig {
  chapters: Record<string, readonly HouseTemplateDef[]>;
}

export interface MapTemplateFeature {
  x: number;
  y: number;
  id: string;
}

export interface MapTemplateDef {
  id: string;
  name: string;
  heights: HeightLevel[][];
  ramps: [number, number][];
  obstacles: MapTemplateObstacle[];
  features: MapTemplateFeature[];
}

export type ObjectiveId =
  | 'defeat_small_monster'
  | 'revive_explorer'
  | 'reach_relic_site'
  | 'reach_beast_lair'
  | 'survive_round';

export interface ObjectiveDef {
  id: ObjectiveId;
  name: string;
  description: string;
  rewardArcs: number;
  multiplayerOnly?: boolean;
}

export interface UnlockDef {
  id: string;
  kind: 'earned_card';
  cardId: string;
  name: string;
  description: string;
}

export interface MarketItemEffectDef {
  heal?: number;
  shield?: number;
  grantEarnedCard?: boolean;
  speedBonus?: number;
  grantPet?: boolean;
}

export interface MarketItemDef {
  id: string;
  name: string;
  arcCost: number;
  effect: MarketItemEffectDef;
  description: string;
}

export interface ShrineChoiceEffectDef {
  permanentSpeed?: number;
  maxHealth?: number;
  grantEarnedCard?: boolean;
}

export interface ShrineChoiceDef {
  id: string;
  name: string;
  effect: ShrineChoiceEffectDef;
  description: string;
}

export interface StructuresConfig {
  marketUpgradeCost: number;
  healingSpringHealAmount: number;
  healingSpringArcCost: number;
  petDenArcCost: number;
  watchtowerRevealRadius: number;
}

export type StanceId = 'standard' | 'brace' | 'sprint';

export interface StanceDef {
  id: StanceId;
  name: string;
  badge: string;
  shieldBonus: number;
  speedBonus: number;
  blocksMove: boolean;
  blocksAttack: boolean;
  description: string;
}

export interface GambleEffectDef {
  arcs?: number;
  heal?: number;
  damage?: number;
  grantEarnedCard?: boolean;
}

export interface GambleOptionDef {
  id: string;
  name: string;
  winChance: number;
  oddsText: string;
  winEffect: GambleEffectDef;
  loseEffect: GambleEffectDef;
}

export interface GamblesConfig {
  tilesPerMap: number;
  options: GambleOptionDef[];
}

export interface MapFeaturesConfig {
  monsterNest: { maxPerMap: number; maxHealth: number; spawnIntervalRounds: number; name: string };
  altar: { maxPerMap: number; arcCost: number; name: string };
  well: { maxPerMap: number; name: string };
  pressurePlate: { maxPerMap: number; revealRadius: number; name: string };
  collapsingBridge: { maxPerMap: number; becomesObstacle: string; name: string };
  sporeField: { maxPerMap: number; endTurnPoisonDamage: number; rangedBonus: number; name: string };
  campOutpost: { maxPerMap: number; minDistanceFromCamp: number; healAmount: number; name: string };
}

export type RunModifierId = 'thick_fog' | 'hungry_beast' | 'keen_eyes';

export interface RunModifierDef {
  id: RunModifierId;
  name: string;
  description: string;
  wakeRound?: number;
  rangedBonus?: number;
}

export interface RetryHintsConfig {
  noHealingKo: string;
  beastAliveAtLimit: string;
  noMarketUpgrade: string;
}

export interface MonsterNestState {
  position: Coord;
  health: number;
  maxHealth: number;
  destroyed: boolean;
  activeSpawnId: string | null;
}

export interface CardUpgradeState {
  powerBonus: number;
  rangeBonus: number;
}

export interface MarketStockItem {
  itemId: string;
  name: string;
  arcCost: number;
  description: string;
  bought: boolean;
}

export interface PendingRelicChoice {
  explorerId: string;
  cardIds: string[];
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
  reusableCardIds: string[];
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
  moveSteps: number;
  damageTag: string | null;
  isAmbusher?: boolean;
  packBonusDamage?: number;
  onHitEffect: MonsterOnHitEffect | null;
}

export type CardCategory = 'reusable' | 'earned';

export type CardTargeting =
  | 'self'
  | 'adjacent_enemy'
  | 'reach_line'
  | 'all_adjacent_enemies'
  | 'line_enemy'
  | 'self_or_adjacent_ally'
  | 'adjacent_ally'
  | 'adjacent_tile';

export interface CardEffectDef {
  damage?: number;
  bonusAdjacentDamage?: number;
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
  revealRadius?: number;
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
  createsNoise?: boolean;
  unlockRequired?: boolean;
  ownerId?: string;
  arcCost: number;
  targeting: CardTargeting;
  range: number;
  effect: CardEffectDef;
  description: string;
}

export interface PetPassiveDef {
  id: string;
  name: string;
  shieldAtTurnStart?: number;
  bonusAttackDamage?: number;
  description: string;
}

export interface PetDef {
  id: string;
  name: string;
  maxHealth: number;
  reviveHealthOnRest: number;
  reviveHealthOnMend: number;
  marketArcCost: number;
  rareDiscoveryChance?: number;
  overgrownDiscoveryMultiplier?: number;
  firstPassive: PetPassiveDef;
  secondAbilityObjectivesRequired: number;
  secondAbility: PetPassiveDef;
}

export interface PetState {
  id: string;
  name: string;
  ownerId: string;
  position: Coord;
  health: number;
  maxHealth: number;
  knockedOut: boolean;
  objectivesCompletedWithPet: number;
  secondAbilityUnlocked: boolean;
}

export type GearSlot = 'weapon' | 'charm';

export type DiscoveryId = 'monster' | 'arc_cache' | 'healing_herb' | 'relic' | 'trap' | 'clue' | 'pet';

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
  phase60Threshold: number;
  phase60CrackCount: number;
  phase60Radius: number;
  phase30Threshold: number;
  phase30SummonCount: number;
  phase30Radius: number;
  introLine: string;
  phase60Line: string;
  phase30Line: string;
  endgameThreshold: number;
  endgameZoom: number;
  endgameDurationMs: number;
  endgameLine: string;
}

export interface GameConfig {
  gridWidth: number;
  gridHeight: number;
  campPosition: Coord;
  beastLairMinDistance: number;
  maxRounds: number;
  maxPlateaus: number;
  clueRevealRadius: number;
  beastEnrageStartRound: number;
  beastEnrageDamagePerRound: number;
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
  maxMonstersOnMap: number;
  hiddenMonstersCount: number;
  monsterArcDropChance: number;
  monsterArcDropAmount: number;
  noiseRadius: number;
  formationBonusDamage: number;
  crackedTileMoveCost: number;
  highGroundRevealBonus: number;
  restArcCost: number;
  restHealAmount: number;
  campHealAmount: number;
  marketMinDistanceFromCamp: number;
  marketStockSize: number;
  marketRefreshInterval: number;
  shrinesCount: number;
  relicChoiceCount: number;
  emberTideInterval: number;
  emberTideDamage: number;
  weaponSlotDamageBonus: number;
  charmSlotShieldBonus: number;
  scarDamageThreshold: number;
  scarMaxHealthPenalty: number;
  scarMinMaxHealth: number;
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

export type BossMechanicId =
  | 'slow_on_hit'
  | 'hide_and_reappear'
  | 'lava_trail'
  | 'root_adjacent_end_turn'
  | 'hollow_beast_phases';

export interface BossDef {
  id: string;
  chapter: number;
  name: string;
  biomeId: BiomeId;
  imagePath: string;
  maxHealth: number;
  attack: number;
  moveSteps: number;
  attackRange: number;
  roarRange?: number;
  mechanic: BossMechanicId;
  mechanicSummary: string;
  slowAmount?: number;
  reappearRadius?: number;
  lavaDurationRounds?: number;
  lavaDamage?: number;
  phase60Threshold?: number;
  phase30Threshold?: number;
  roarThreshold?: number;
  roarDamage?: number;
  enrageAfterRound?: number;
  enrageDamagePerRound?: number;
}

export interface ChapterConfigDef {
  chapter: number;
  bossId: string;
  mapSize: number;
  primaryBiome: BiomeId;
  multiBiome: boolean;
  hasPetDen: boolean;
}

export interface ScoutingConfig {
  arcCostPerTile: number;
  maxTilesPerChapter: number;
}

export interface ChapterSmallMonstersConfig {
  countsByChapter: Record<string, number>;
  maxHealth: number;
  speed: number;
  range: number;
  attack: number;
  arcDrop: number;
}

export interface BossesConfig {
  wakeRadius: number;
  lairMinDistanceFromEntrance: number;
  bossArcDrop: number;
  marketStockSize: number;
  staggerDamageThreshold: number;
  chapterSmallMonsters: ChapterSmallMonstersConfig;
  scouting: ScoutingConfig;
  chapters: readonly ChapterConfigDef[];
  bosses: ReadonlyMap<string, BossDef>;
  bossList: readonly BossDef[];
}

export interface BossBookPageDef {
  chapter: number;
  bossId: string;
  bossName: string;
  biomeId: BiomeId;
  imagePath: string;
  clue: string;
  story: string;
}

export interface BossBookConfig {
  title: string;
  pages: readonly BossBookPageDef[];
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
  mapTemplates: ReadonlyMap<BiomeId, readonly MapTemplateDef[]>;
  objectives: ReadonlyMap<ObjectiveId, ObjectiveDef>;
  unlocks: ReadonlyMap<string, UnlockDef>;
  marketItems: ReadonlyMap<string, MarketItemDef>;
  shrineChoices: ReadonlyMap<string, ShrineChoiceDef>;
  pet: PetDef;
  structures: StructuresConfig;
  stances: ReadonlyMap<StanceId, StanceDef>;
  gambles: GamblesConfig;
  mapFeatures: MapFeaturesConfig;
  modifiers: ReadonlyMap<RunModifierId, RunModifierDef>;
  hints: RetryHintsConfig;
  bossBook: BossBookConfig;
  bosses: BossesConfig;
  houseTemplates: HouseTemplatesConfig;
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
    objectives: readonly ObjectiveDef[];
    unlocks: readonly UnlockDef[];
    marketItems: readonly MarketItemDef[];
    shrineChoices: readonly ShrineChoiceDef[];
    stances: readonly StanceDef[];
    modifiers: readonly RunModifierDef[];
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
  cracked: boolean;
  shrineUsed: boolean;
  featureUsed?: boolean;
  gambleId?: string | null;
  bridgeCollapsed?: boolean;
  bridgeSteppedOn?: boolean;
  isEmberTideLava: boolean;
  tempLavaUntilRound?: number | null;
  crackedSealMark?: boolean;
  scouted?: boolean;
  walls?: EdgeDir[];
  doors?: EdgeDir[];
  cliffSides: Array<'n' | 's' | 'e' | 'w'>;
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
  rootedThisTurn?: boolean;
  rootedNextTurn?: boolean;
  poisonRounds: number;
  knockedOut: boolean;
  usedBasicStrikeThisTurn: boolean;
  usedRestThisTurn: boolean;
  usedMarketThisTurn: boolean;
  usedSpringThisTurn: boolean;
  stance: StanceId;
  movedThisTurn: boolean;
  cardUpgrades: Record<string, CardUpgradeState>;
  scars: number;
  weaponSlot: string | null;
  charmSlot: string | null;
  earnedCardIds: string[];
  relics: string[];
  deck: CardInstance[];
  hand: CardInstance[];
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
  moveSteps?: number;
  attackRange?: number;
  damageTag: string | null;
  slowedNextTurn: number;
  hidden: boolean;
  ambushTriggered?: boolean;
  actedOnAmbushRound?: number | null;
  noiseTarget: Coord | null;
  telegraphedTarget?: Coord | null;
  telegraphedDamage?: number;
  telegraphedLine?: Coord[];
  telegraphedStoppedByWall?: boolean;
  lastMovePath?: Coord[];
  spawnedOnRound?: number;
  attackedByThisRound: string[];
}

export interface BeastState {
  id: string;
  bossId?: string;
  chapter?: number;
  biomeId?: BiomeId;
  name: string;
  imagePath?: string;
  position: Coord;
  health: number;
  maxHealth: number;
  attack: number;
  moveSteps?: number;
  attackRange?: number;
  roarRange?: number;
  mechanic?: BossMechanicId;
  mechanicSummary?: string;
  lastMovePath?: Coord[];
  staggered?: boolean;
  staggerProgress?: number;
  staggerThreshold?: number;
  exposedBonusDamage?: number;
  furyStacks?: number;
  lastAttackPattern?: 'area' | 'line' | null;
  awakened: boolean;
  awakenedOnRound: number | null;
  hiddenByShadow?: boolean;
  lastKnownPosition?: Coord | null;
  defeatedAtPosition?: Coord | null;
  roarTriggeredCount: number;
  slowedNextTurn: number;
  phase60Triggered: boolean;
  phase30Triggered: boolean;
  endgameTriggered: boolean;
  telegraphedTarget: Coord | null;
  telegraphedTargetKind?: 'explorer' | 'pet' | null;
  telegraphedDamage: number;
  telegraphedLine?: Coord[];
  telegraphedZone?: Coord[];
  telegraphedPatternName?: string | null;
  telegraphedStoppedByWall?: boolean;
  telegraphedPhaseCoords: Coord[];
  attackedByThisRound: string[];
}

export interface RoundObjectiveState {
  id: ObjectiveId;
  name: string;
  description: string;
  rewardArcs: number;
  completed: boolean;
  completedByExplorerId: string | null;
}

export interface MonsterIntent {
  monsterId: string;
  monsterName: string;
  moves: number;
  damage: number;
  targetExplorerId: string | null;
  targetExplorerName: string | null;
  willAttack: boolean;
  plannedPath: Coord[];
  label: string;
}

export interface RunScoreSummary {
  roundsSurvived: number;
  monstersDefeated: number;
  relicsFound: number;
  objectivesCompleted: number;
  score: number;
  formula: string;
}

export type GameStatus = 'active' | 'won' | 'lost';
export type RoomMode = 'coop' | 'race';

export interface RaceProgress {
  enabled: true;
  revealedByExplorer: Record<string, string[]>;
  endedTurnIds: string[];
  killsByExplorer: Record<string, number>;
  beastKillerId: string | null;
  beastFallRound: number | null;
  winnerExplorerId: string | null;
  finishRound: number | null;
  winnerHealthLeft: number | null;
}

export interface GameEvent {
  round: number;
  type:
    | 'game_started'
    | 'turn_started'
    | 'arcs_full'
    | 'explorer_rested'
    | 'camp_heal'
    | 'market_purchase'
    | 'market_refreshed'
    | 'card_upgraded'
    | 'healing_spring_used'
    | 'pet_den_used'
    | 'watchtower_activated'
    | 'shrine_used'
    | 'relic_choice_offered'
    | 'relic_choice_picked'
    | 'ember_tide_warning'
    | 'ember_tide_strike'
    | 'pet_acquired'
    | 'pet_knocked_out'
    | 'pet_revived'
    | 'pet_ability_unlocked'
    | 'gear_equipped'
    | 'gear_unequipped'
    | 'explorer_scarred'
    | 'terrain_effect'
    | 'monument_income'
    | 'poison_damage'
    | 'cards_drawn'
    | 'card_discarded_overflow'
    | 'explorer_moved'
    | 'tile_revealed'
    | 'discovery'
    | 'noise_created'
    | 'monster_woke_by_noise'
    | 'formation_bonus'
    | 'beast_awakened'
    | 'beast_phase'
    | 'objective_assigned'
    | 'objective_completed'
    | 'card_played'
    | 'monument_built'
    | 'basic_strike'
    | 'monster_damaged'
    | 'monster_pushed'
    | 'monster_defeated'
    | 'beast_damaged'
    | 'beast_pushed'
    | 'wall_slam'
    | 'boss_quick_swipe'
    | 'boss_fury_gained'
    | 'beast_defeated'
    | 'monster_moved'
    | 'monster_attack'
    | 'beast_moved'
    | 'beast_attack'
    | 'beast_roar'
    | 'explorer_knocked_out'
    | 'explorer_revived'
    | 'stance_selected'
    | 'beast_telegraph'
    | 'beast_telegraph_resolved'
    | 'beast_endgame'
    | 'monster_ambush'
    | 'gamble_resolved'
    | 'nest_spawned'
    | 'nest_damaged'
    | 'nest_destroyed'
    | 'altar_used'
    | 'well_used'
    | 'pressure_plate_triggered'
    | 'bridge_collapsed'
    | 'spore_poison'
    | 'outpost_heal'
    | 'tile_scouted'
    | 'boss_hidden'
    | 'boss_reappeared'
    | 'boss_lava_trail'
    | 'boss_staggered'
    | 'boss_attack_missed'
    | 'monster_telegraph'
    | 'monster_telegraph_resolved'
    | 'monster_attack_missed'
    | 'pet_damaged'
    | 'start_tile_chosen'
    | 'scout_target_marked'
    | 'explorer_rooted'
    | 'boss_defeated_seal'
    | 'round_ended'
    | 'game_over';
  message: string;
  actorId?: string;
  data?: Record<string, unknown>;
}

export interface GameState {
  seed: string;
  isSinglePlayer: boolean;
  chapterMode?: boolean;
  chapter?: number;
  scoutingUsed?: number;
  scoutingMax?: number;
  scoutingCost?: number;
  rngState: number;
  nextEntityId: number;
  width: number;
  height: number;
  round: number;
  status: GameStatus;
  activeExplorerIndex: number;
  campPosition: Coord;
  validStartTiles?: Coord[];
  selectedStartTile?: Coord | null;
  scoutTargetCoord?: Coord | null;
  doorGuardTiles?: Coord[];
  marketPosition: Coord;
  healingSpringPosition: Coord;
  petDenPosition: Coord;
  watchtowerPosition: Coord;
  watchtowerActivated: boolean;
  beastLairPosition: Coord;
  tiles: Record<string, TileState>;
  explorers: ExplorerState[];
  monsters: MonsterState[];
  beast: BeastState;
  monsterNest: MonsterNestState | null;
  activeModifierId: RunModifierId | null;
  pet: PetState | null;
  marketStock: MarketStockItem[];
  marketLastRefreshRound: number;
  pendingRelicChoice: PendingRelicChoice | null;
  emberTideWarningCoord: Coord | null;
  clueRegionCenter: Coord | null;
  clueRegionRadius: number;
  currentObjective: RoundObjectiveState | null;
  lastObjectiveId: ObjectiveId | null;
  unlockedIds: string[];
  race?: RaceProgress | null;
  events: GameEvent[];
  stats: {
    knockouts: number;
    revives: number;
    tilesRevealed: number;
    monstersDefeated: number;
    relicsFound: number;
    objectivesCompleted: number;
    cardsPlayed: number;
    monumentsBuilt: number;
    restCount: number;
    marketPurchases: number;
    marketUpgrades: number;
    healingSpringUses: number;
    petDenUses: number;
    watchtowerUses: number;
    shrinesUsed: number;
    petUsed: boolean;
    scarsTaken: number;
    damageTurns: number;
    healTurns: number;
    biomesEntered: Record<BiomeId, number>;
    arcsEarnedTotal: number;
    arcsEarnedFromMonuments: number;
    arcsEarnedFromDrops: number;
    firstMonsterFightRound: number | null;
    firstBeastMoveRound: number | null;
    startingMonsterReachedRound: number | null;
    stanceUses: Record<StanceId, number>;
    gambleUses: number;
    ambushCount: number;
    pairCount: number;
    nestSpawns: number;
    altarUses: number;
    wellUses: number;
  };
}

export interface ActionTarget {
  monsterId?: string;
  targetBeast?: boolean;
  targetNest?: boolean;
  explorerId?: string;
  coord?: Coord;
}

export interface ActionResult {
  ok: boolean;
  state: GameState;
  events: GameEvent[];
  error?: string;
}
