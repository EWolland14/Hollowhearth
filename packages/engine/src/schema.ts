// Strict runtime & build-time schema validation for all /content/*.json files.

import type {
  BeastDef,
  BiomeDef,
  BiomeId,
  CardDef,
  ContentBundle,
  CrossingDef,
  DiscoveryDef,
  ExplorerDef,
  GambleOptionDef,
  GamblesConfig,
  GameConfig,
  HeightLevel,
  MapFeaturesConfig,
  MapTemplateDef,
  MarketItemDef,
  MonsterDef,
  ObjectiveDef,
  ObjectiveId,
  ObstacleDef,
  PetDef,
  RetryHintsConfig,
  RunModifierDef,
  RunModifierId,
  ShrineChoiceDef,
  StanceDef,
  StanceId,
  StructuresConfig,
  TileFeatureDef,
  UnlockDef
} from './types.js';

const VALID_BIOME_IDS = new Set<BiomeId>([
  'frozen_span',
  'sunken_ruins',
  'lava_depths',
  'overgrown_terraces'
]);

const VALID_CARD_CATEGORIES = new Set(['reusable', 'earned']);
const VALID_TARGETING = new Set([
  'self',
  'adjacent_enemy',
  'reach_line',
  'all_adjacent_enemies',
  'line_enemy',
  'self_or_adjacent_ally',
  'adjacent_ally',
  'adjacent_tile'
]);
const VALID_DISCOVERY_IDS = new Set([
  'monster',
  'arc_cache',
  'healing_herb',
  'relic',
  'trap',
  'clue',
  'pet'
]);
const VALID_OBJECTIVE_IDS = new Set<ObjectiveId>([
  'defeat_small_monster',
  'revive_explorer',
  'reach_relic_site',
  'reach_beast_lair',
  'survive_round'
]);

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function assertInt(obj: Record<string, unknown>, key: string, ctx: string, min = 1): number {
  const val = obj[key];
  if (typeof val !== 'number' || !Number.isInteger(val) || val < min) {
    throw new Error(`${ctx}: "${key}" must be an integer >= ${min} (got ${JSON.stringify(val)})`);
  }
  return val;
}

function assertNonEmptyString(obj: Record<string, unknown>, key: string, ctx: string): string {
  const val = obj[key];
  if (typeof val !== 'string' || val.trim().length === 0) {
    throw new Error(`${ctx}: "${key}" must be a non-empty string`);
  }
  return val;
}

function assertStringArray(obj: Record<string, unknown>, key: string, ctx: string, minLen = 1): string[] {
  const val = obj[key];
  if (!Array.isArray(val) || val.length < minLen) {
    throw new Error(`${ctx}: "${key}" must be an array with at least ${minLen} string(s)`);
  }
  return val.map((item, i) => {
    if (typeof item !== 'string' || item.trim().length === 0) {
      throw new Error(`${ctx}.${key}[${i}] must be a non-empty string`);
    }
    return item;
  });
}

export interface RawContentInput {
  config: unknown;
  biomes: unknown;
  tiles: unknown;
  explorers: unknown;
  monsters: unknown;
  cards: unknown;
  discovery: unknown;
  beast: unknown;
  mapTemplates: unknown;
  objectives: unknown;
  unlocks: unknown;
  market?: unknown;
  shrines?: unknown;
  pet?: unknown;
  structures?: unknown;
  stances?: unknown;
  gambles?: unknown;
  mapFeatures?: unknown;
  modifiers?: unknown;
  hints?: unknown;
  bossBook?: unknown;
  bosses?: unknown;
  houseTemplates?: unknown;
}

export function validateAndBuildContent(raw: RawContentInput): ContentBundle {
  // 1. Validate config.json
  if (!isRecord(raw.config)) throw new Error('config.json: must be a JSON object');
  const cfg = raw.config;
  const gridWidth = assertInt(cfg, 'gridWidth', 'config.json', 4);
  const gridHeight = assertInt(cfg, 'gridHeight', 'config.json', 4);
  if (!isRecord(cfg.campPosition)) throw new Error('config.json: campPosition must be an object');
  const campX = assertInt(cfg.campPosition, 'x', 'config.json.campPosition', 0);
  const campY = assertInt(cfg.campPosition, 'y', 'config.json.campPosition', 0);
  if (campX >= gridWidth || campY !== gridHeight - 1) {
    throw new Error(
      `config.json: campPosition (${campX}, ${campY}) must sit on the bottom edge (0 <= x < ${gridWidth}, y = ${gridHeight - 1})`
    );
  }
  const beastLairMinDistance = assertInt(cfg, 'beastLairMinDistance', 'config.json', 1);
  const maxRounds = typeof cfg.maxRounds === 'number' ? assertInt(cfg, 'maxRounds', 'config.json', 1) : 15;
  const maxPlateaus = typeof cfg.maxPlateaus === 'number' ? assertInt(cfg, 'maxPlateaus', 'config.json', 1) : 2;
  const clueRevealRadius = typeof cfg.clueRevealRadius === 'number' ? assertInt(cfg, 'clueRevealRadius', 'config.json', 1) : 4;
  const beastEnrageStartRound = typeof cfg.beastEnrageStartRound === 'number' ? assertInt(cfg, 'beastEnrageStartRound', 'config.json', 1) : 15;
  const beastEnrageDamagePerRound = typeof cfg.beastEnrageDamagePerRound === 'number' ? assertInt(cfg, 'beastEnrageDamagePerRound', 'config.json', 0) : 1;
  const minPlayers = assertInt(cfg, 'minPlayers', 'config.json', 1);
  const maxPlayers = assertInt(cfg, 'maxPlayers', 'config.json', minPlayers);
  const maxArcs = assertInt(cfg, 'maxArcs', 'config.json', 1);
  const arcsPerTurn = assertInt(cfg, 'arcsPerTurn', 'config.json', 0);
  const drawPerTurn = assertInt(cfg, 'drawPerTurn', 'config.json', 1);
  const handLimit = assertInt(cfg, 'handLimit', 'config.json', 1);
  const reusableCardsPerExplorer = assertInt(cfg, 'reusableCardsPerExplorer', 'config.json', 2);
  const maxEarnedCards = assertInt(cfg, 'maxEarnedCards', 'config.json', 1);
  const earnedOverflowArcs = assertInt(cfg, 'earnedOverflowArcs', 'config.json', 1);
  const startingMonstersCount = assertInt(cfg, 'startingMonstersCount', 'config.json', 0);
  const startingMonsterMaxDistanceFromCamp = assertInt(cfg, 'startingMonsterMaxDistanceFromCamp', 'config.json', 1);
  const maxMonstersOnMap = typeof cfg.maxMonstersOnMap === 'number' ? assertInt(cfg, 'maxMonstersOnMap', 'config.json', 1) : 4;
  const hiddenMonstersCount = assertInt(cfg, 'hiddenMonstersCount', 'config.json', 0);
  const monsterArcDropChance = cfg.monsterArcDropChance;
  if (typeof monsterArcDropChance !== 'number' || Number.isNaN(monsterArcDropChance) || monsterArcDropChance < 0 || monsterArcDropChance > 1) {
    throw new Error(`config.json: "monsterArcDropChance" must be a number in [0, 1]`);
  }
  const monsterArcDropAmount = assertInt(cfg, 'monsterArcDropAmount', 'config.json', 0);
  const noiseRadius = assertInt(cfg, 'noiseRadius', 'config.json', 1);
  const formationBonusDamage = assertInt(cfg, 'formationBonusDamage', 'config.json', 1);
  const crackedTileMoveCost = assertInt(cfg, 'crackedTileMoveCost', 'config.json', 1);
  const highGroundRevealBonus = assertInt(cfg, 'highGroundRevealBonus', 'config.json', 0);
  const restArcCost = typeof cfg.restArcCost === 'number' ? assertInt(cfg, 'restArcCost', 'config.json', 1) : 2;
  const restHealAmount = typeof cfg.restHealAmount === 'number' ? assertInt(cfg, 'restHealAmount', 'config.json', 1) : 2;
  const campHealAmount = typeof cfg.campHealAmount === 'number' ? assertInt(cfg, 'campHealAmount', 'config.json', 1) : 2;
  const marketMinDistanceFromCamp = typeof cfg.marketMinDistanceFromCamp === 'number' ? assertInt(cfg, 'marketMinDistanceFromCamp', 'config.json', 1) : 3;
  const marketStockSize = typeof cfg.marketStockSize === 'number' ? assertInt(cfg, 'marketStockSize', 'config.json', 1) : 3;
  const marketRefreshInterval = typeof cfg.marketRefreshInterval === 'number' ? assertInt(cfg, 'marketRefreshInterval', 'config.json', 1) : 3;
  const shrinesCount = typeof cfg.shrinesCount === 'number' ? assertInt(cfg, 'shrinesCount', 'config.json', 1) : 2;
  const relicChoiceCount = typeof cfg.relicChoiceCount === 'number' ? assertInt(cfg, 'relicChoiceCount', 'config.json', 1) : 2;
  const emberTideInterval = typeof cfg.emberTideInterval === 'number' ? assertInt(cfg, 'emberTideInterval', 'config.json', 1) : 3;
  const emberTideDamage = typeof cfg.emberTideDamage === 'number' ? assertInt(cfg, 'emberTideDamage', 'config.json', 1) : 1;
  const weaponSlotDamageBonus = typeof cfg.weaponSlotDamageBonus === 'number' ? assertInt(cfg, 'weaponSlotDamageBonus', 'config.json', 0) : 1;
  const charmSlotShieldBonus = typeof cfg.charmSlotShieldBonus === 'number' ? assertInt(cfg, 'charmSlotShieldBonus', 'config.json', 0) : 1;
  const scarDamageThreshold = typeof cfg.scarDamageThreshold === 'number' ? assertInt(cfg, 'scarDamageThreshold', 'config.json', 1) : 6;
  const scarMaxHealthPenalty = typeof cfg.scarMaxHealthPenalty === 'number' ? assertInt(cfg, 'scarMaxHealthPenalty', 'config.json', 1) : 1;
  const scarMinMaxHealth = typeof cfg.scarMinMaxHealth === 'number' ? assertInt(cfg, 'scarMinMaxHealth', 'config.json', 1) : 6;
  const basicStrikeDamage = assertInt(cfg, 'basicStrikeDamage', 'config.json', 1);
  const basicStrikeRange = assertInt(cfg, 'basicStrikeRange', 'config.json', 1);
  const reviveHealth = assertInt(cfg, 'reviveHealth', 'config.json', 1);
  const minSpeed = assertInt(cfg, 'minSpeed', 'config.json', 1);
  const highGroundLevel = assertInt(cfg, 'highGroundLevel', 'config.json', 1) as HeightLevel;
  const uphillExtraSpeedCost = assertInt(cfg, 'uphillExtraSpeedCost', 'config.json', 0);
  const cliffHeightDifference = assertInt(cfg, 'cliffHeightDifference', 'config.json', 2);
  const highGroundBowRangeBonus = assertInt(cfg, 'highGroundBowRangeBonus', 'config.json', 0);
  const monsterAggroRange = assertInt(cfg, 'monsterAggroRange', 'config.json', 1);
  const monsterMoveSteps = assertInt(cfg, 'monsterMoveSteps', 'config.json', 1);
  const poisonDamagePerTurn = assertInt(cfg, 'poisonDamagePerTurn', 'config.json', 1);
  const maxMonumentsPerExplorer = assertInt(cfg, 'maxMonumentsPerExplorer', 'config.json', 1);
  const monumentArcPerTurn = assertInt(cfg, 'monumentArcPerTurn', 'config.json', 1);
  const monumentMaxHeightDiff = assertInt(cfg, 'monumentMaxHeightDiff', 'config.json', 0);

  const config: GameConfig = {
    gridWidth,
    gridHeight,
    campPosition: { x: campX, y: campY },
    beastLairMinDistance,
    maxRounds,
    maxPlateaus,
    clueRevealRadius,
    beastEnrageStartRound,
    beastEnrageDamagePerRound,
    minPlayers,
    maxPlayers,
    maxArcs,
    arcsPerTurn,
    drawPerTurn,
    handLimit,
    reusableCardsPerExplorer,
    maxEarnedCards,
    earnedOverflowArcs,
    startingMonstersCount,
    startingMonsterMaxDistanceFromCamp,
    maxMonstersOnMap,
    hiddenMonstersCount,
    monsterArcDropChance,
    monsterArcDropAmount,
    noiseRadius,
    formationBonusDamage,
    crackedTileMoveCost,
    highGroundRevealBonus,
    restArcCost,
    restHealAmount,
    campHealAmount,
    marketMinDistanceFromCamp,
    marketStockSize,
    marketRefreshInterval,
    shrinesCount,
    relicChoiceCount,
    emberTideInterval,
    emberTideDamage,
    weaponSlotDamageBonus,
    charmSlotShieldBonus,
    scarDamageThreshold,
    scarMaxHealthPenalty,
    scarMinMaxHealth,
    basicStrikeDamage,
    basicStrikeRange,
    reviveHealth,
    minSpeed,
    highGroundLevel,
    uphillExtraSpeedCost,
    cliffHeightDifference,
    highGroundBowRangeBonus,
    monsterAggroRange,
    monsterMoveSteps,
    poisonDamagePerTurn,
    maxMonumentsPerExplorer,
    monumentArcPerTurn,
    monumentMaxHeightDiff
  };

  // 2. Validate tiles.json
  if (!isRecord(raw.tiles)) throw new Error('tiles.json: must be a JSON object');
  if (!Array.isArray(raw.tiles.obstacles) || raw.tiles.obstacles.length === 0) {
    throw new Error('tiles.json: obstacles must be a non-empty array');
  }
  if (!Array.isArray(raw.tiles.features) || raw.tiles.features.length === 0) {
    throw new Error('tiles.json: features must be a non-empty array');
  }
  if (!Array.isArray(raw.tiles.crossings) || raw.tiles.crossings.length === 0) {
    throw new Error('tiles.json: crossings must be a non-empty array');
  }

  const crossings = new Map<string, CrossingDef>();
  const crossingList: CrossingDef[] = [];
  for (let i = 0; i < raw.tiles.crossings.length; i++) {
    const item = raw.tiles.crossings[i];
    const ctx = `tiles.json.crossings[${i}]`;
    if (!isRecord(item)) throw new Error(`${ctx}: must be an object`);
    const id = assertNonEmptyString(item, 'id', ctx);
    if (crossings.has(id)) throw new Error(`${ctx}: duplicate crossing id "${id}"`);
    const def: CrossingDef = {
      id,
      name: assertNonEmptyString(item, 'name', ctx),
      allowsCliffCrossing: Boolean(item.allowsCliffCrossing),
      allowsObstacleCrossing: Boolean(item.allowsObstacleCrossing)
    };
    crossings.set(id, def);
    crossingList.push(def);
  }

  const obstacles = new Map<string, ObstacleDef>();
  const obstacleList: ObstacleDef[] = [];
  for (let i = 0; i < raw.tiles.obstacles.length; i++) {
    const item = raw.tiles.obstacles[i];
    const ctx = `tiles.json.obstacles[${i}]`;
    if (!isRecord(item)) throw new Error(`${ctx}: must be an object`);
    const id = assertNonEmptyString(item, 'id', ctx);
    if (obstacles.has(id)) throw new Error(`${ctx}: duplicate obstacle id "${id}"`);
    const crossableWith = typeof item.crossableWith === 'string' ? item.crossableWith : null;
    if (crossableWith && !crossings.has(crossableWith)) {
      throw new Error(`${ctx}: unknown crossableWith "${crossableWith}"`);
    }
    const def: ObstacleDef = {
      id,
      name: assertNonEmptyString(item, 'name', ctx),
      blocksMovement: Boolean(item.blocksMovement),
      blocksLineOfSight: Boolean(item.blocksLineOfSight),
      moveCost: assertInt(item, 'moveCost', ctx, 1),
      crossableWith
    };
    obstacles.set(id, def);
    obstacleList.push(def);
  }

  const features = new Map<string, TileFeatureDef>();
  const featureList: TileFeatureDef[] = [];
  for (let i = 0; i < raw.tiles.features.length; i++) {
    const item = raw.tiles.features[i];
    const ctx = `tiles.json.features[${i}]`;
    if (!isRecord(item)) throw new Error(`${ctx}: must be an object`);
    const id = assertNonEmptyString(item, 'id', ctx);
    if (features.has(id)) throw new Error(`${ctx}: duplicate feature id "${id}"`);
    const def: TileFeatureDef = {
      id,
      name: assertNonEmptyString(item, 'name', ctx),
      startOfTurnShield: typeof item.startOfTurnShield === 'number' ? item.startOfTurnShield : undefined,
      startOfTurnArcs: typeof item.startOfTurnArcs === 'number' ? item.startOfTurnArcs : undefined,
      startOfTurnDamageIfNoShield:
        typeof item.startOfTurnDamageIfNoShield === 'number' ? item.startOfTurnDamageIfNoShield : undefined,
      onEnterHeal: typeof item.onEnterHeal === 'number' ? item.onEnterHeal : undefined
    };
    features.set(id, def);
    featureList.push(def);
  }

  // 3. Validate biomes.json
  if (!Array.isArray(raw.biomes) || raw.biomes.length !== 4) {
    throw new Error('biomes.json: must contain exactly 4 biomes');
  }
  const biomes = new Map<BiomeId, BiomeDef>();
  const biomeList: BiomeDef[] = [];
  for (let i = 0; i < raw.biomes.length; i++) {
    const item = raw.biomes[i];
    const ctx = `biomes.json[${i}]`;
    if (!isRecord(item)) throw new Error(`${ctx}: must be an object`);
    const id = assertNonEmptyString(item, 'id', ctx) as BiomeId;
    if (!VALID_BIOME_IDS.has(id)) throw new Error(`${ctx}: invalid biome id "${id}"`);
    if (biomes.has(id)) throw new Error(`${ctx}: duplicate biome id "${id}"`);

    const surfaces = assertStringArray(item, 'surfaces', ctx, 4);
    const biomeObstacles = assertStringArray(item, 'obstacles', ctx, 1);
    for (const obsId of biomeObstacles) {
      if (!obstacles.has(obsId)) throw new Error(`${ctx}: references unknown obstacle "${obsId}"`);
    }
    const specialFeature = assertNonEmptyString(item, 'specialFeature', ctx);
    if (!features.has(specialFeature)) {
      throw new Error(`${ctx}: references unknown specialFeature "${specialFeature}"`);
    }

    let discoveryModifiers: BiomeDef['discoveryModifiers'] = null;
    if (item.discoveryModifiers !== null && item.discoveryModifiers !== undefined) {
      if (!isRecord(item.discoveryModifiers)) {
        throw new Error(`${ctx}: discoveryModifiers must be an object or null`);
      }
      const dm = item.discoveryModifiers;
      discoveryModifiers = {
        relicMultiplier: typeof dm.relicMultiplier === 'number' ? dm.relicMultiplier : undefined,
        trapMultiplier: typeof dm.trapMultiplier === 'number' ? dm.trapMultiplier : undefined,
        healingHerbMultiplier: typeof dm.healingHerbMultiplier === 'number' ? dm.healingHerbMultiplier : undefined,
        petDiscoveryMultiplier: typeof dm.petDiscoveryMultiplier === 'number' ? dm.petDiscoveryMultiplier : undefined
      };
    }

    const def: BiomeDef = {
      id,
      name: assertNonEmptyString(item, 'name', ctx),
      baseColor: assertNonEmptyString(item, 'baseColor', ctx),
      sideColor: assertNonEmptyString(item, 'sideColor', ctx),
      accentColor: assertNonEmptyString(item, 'accentColor', ctx),
      surfaces,
      obstacles: biomeObstacles,
      specialFeature,
      discoveryModifiers,
      description: assertNonEmptyString(item, 'description', ctx)
    };
    biomes.set(id, def);
    biomeList.push(def);
  }

  // 4. Validate cards.json
  if (!Array.isArray(raw.cards) || raw.cards.length === 0) {
    throw new Error('cards.json: must be a non-empty array');
  }
  const cards = new Map<string, CardDef>();
  const cardList: CardDef[] = [];
  for (let i = 0; i < raw.cards.length; i++) {
    const item = raw.cards[i];
    const ctx = `cards.json[${i}]`;
    if (!isRecord(item)) throw new Error(`${ctx}: must be an object`);
    const id = assertNonEmptyString(item, 'id', ctx);
    if (cards.has(id)) throw new Error(`${ctx}: duplicate card id "${id}"`);
    const category = assertNonEmptyString(item, 'category', ctx);
    if (!VALID_CARD_CATEGORIES.has(category)) throw new Error(`${ctx}: invalid category "${category}"`);
    const reusable = Boolean(item.reusable);
    if (category === 'reusable' && !reusable) {
      throw new Error(`${ctx}: category "reusable" must have reusable=true`);
    }
    if (category === 'earned' && reusable) {
      throw new Error(`${ctx}: category "earned" must have reusable=false`);
    }
    const targeting = assertNonEmptyString(item, 'targeting', ctx);
    if (!VALID_TARGETING.has(targeting)) throw new Error(`${ctx}: invalid targeting "${targeting}"`);
    if (!isRecord(item.effect) || Object.keys(item.effect).length === 0) {
      throw new Error(`${ctx}: effect must be a non-empty object`);
    }
    const def: CardDef = {
      id,
      name: assertNonEmptyString(item, 'name', ctx),
      category: category as CardDef['category'],
      reusable,
      createsNoise: Boolean(item.createsNoise),
      unlockRequired: Boolean(item.unlockRequired),
      ownerId: typeof item.ownerId === 'string' ? item.ownerId : undefined,
      arcCost: assertInt(item, 'arcCost', ctx, 0),
      targeting: targeting as CardDef['targeting'],
      range: assertInt(item, 'range', ctx, 0),
      effect: item.effect as CardDef['effect'],
      description: assertNonEmptyString(item, 'description', ctx)
    };
    cards.set(id, def);
    cardList.push(def);
  }

  const reusableCards = cardList.filter((c) => c.category === 'reusable');
  const earnedCards = cardList.filter((c) => c.category === 'earned');
  if (reusableCards.length < 12) {
    throw new Error(`cards.json: requires at least 12 reusable explorer cards (got ${reusableCards.length})`);
  }
  if (earnedCards.length < 13) {
    throw new Error(`cards.json: requires at least 13 earned pool cards (got ${earnedCards.length})`);
  }

  // 5. Validate explorers.json
  if (!Array.isArray(raw.explorers) || raw.explorers.length !== 6) {
    throw new Error(`explorers.json: must contain exactly 6 explorers`);
  }
  const explorers = new Map<string, ExplorerDef>();
  const explorerList: ExplorerDef[] = [];
  for (let i = 0; i < raw.explorers.length; i++) {
    const item = raw.explorers[i];
    const ctx = `explorers.json[${i}]`;
    if (!isRecord(item)) throw new Error(`${ctx}: must be an object`);
    const id = assertNonEmptyString(item, 'id', ctx);
    if (explorers.has(id)) throw new Error(`${ctx}: duplicate explorer id "${id}"`);
    const reusableCardIds = assertStringArray(item, 'reusableCardIds', ctx, reusableCardsPerExplorer);
    if (reusableCardIds.length < reusableCardsPerExplorer || reusableCardIds.length > 3) {
      throw new Error(`${ctx}: must have between ${reusableCardsPerExplorer} and 3 reusableCardIds`);
    }
    for (const cid of reusableCardIds) {
      const cDef = cards.get(cid);
      if (!cDef || !cDef.reusable) {
        throw new Error(`${ctx}: reusableCardId "${cid}" must reference a reusable card in cards.json`);
      }
    }
    const def: ExplorerDef = {
      id,
      name: assertNonEmptyString(item, 'name', ctx),
      fullName: assertNonEmptyString(item, 'fullName', ctx),
      role: assertNonEmptyString(item, 'role', ctx),
      spriteId: assertNonEmptyString(item, 'spriteId', ctx),
      maxHealth: assertInt(item, 'maxHealth', ctx, 1),
      speed: assertInt(item, 'speed', ctx, 1),
      startingArcs: assertInt(item, 'startingArcs', ctx, 0),
      reusableCardIds: reusableCardIds.slice(),
      passiveId: typeof item.passiveId === 'string' ? item.passiveId : null,
      passiveName: typeof item.passiveName === 'string' ? item.passiveName : undefined,
      passiveDescription: typeof item.passiveDescription === 'string' ? item.passiveDescription : undefined,
      accentColor: assertNonEmptyString(item, 'accentColor', ctx),
      flavorText: assertNonEmptyString(item, 'flavorText', ctx)
    };
    explorers.set(id, def);
    explorerList.push(def);
  }

  // 6. Validate monsters.json
  if (!Array.isArray(raw.monsters) || raw.monsters.length !== 8) {
    throw new Error('monsters.json: must contain exactly 8 monsters (2 per biome)');
  }
  const monsters = new Map<string, MonsterDef>();
  const monsterList: MonsterDef[] = [];
  const monstersPerBiome = new Map<BiomeId, number>();
  for (let i = 0; i < raw.monsters.length; i++) {
    const item = raw.monsters[i];
    const ctx = `monsters.json[${i}]`;
    if (!isRecord(item)) throw new Error(`${ctx}: must be an object`);
    const id = assertNonEmptyString(item, 'id', ctx);
    if (monsters.has(id)) throw new Error(`${ctx}: duplicate monster id "${id}"`);
    const biomeId = assertNonEmptyString(item, 'biomeId', ctx) as BiomeId;
    if (!biomes.has(biomeId)) throw new Error(`${ctx}: unknown biomeId "${biomeId}"`);
    let onHitEffect: MonsterDef['onHitEffect'] = null;
    if (item.onHitEffect !== null && item.onHitEffect !== undefined) {
      if (!isRecord(item.onHitEffect)) throw new Error(`${ctx}: onHitEffect must be an object or null`);
      const kind = assertNonEmptyString(item.onHitEffect, 'kind', `${ctx}.onHitEffect`);
      if (kind !== 'slow' && kind !== 'poison' && kind !== 'web') {
        throw new Error(`${ctx}.onHitEffect: invalid kind "${kind}"`);
      }
      onHitEffect = {
        kind,
        amount: assertInt(item.onHitEffect, 'amount', `${ctx}.onHitEffect`, 1),
        durationRounds: assertInt(item.onHitEffect, 'durationRounds', `${ctx}.onHitEffect`, 1)
      };
    }
    const def: MonsterDef = {
      id,
      name: assertNonEmptyString(item, 'name', ctx),
      biomeId,
      maxHealth: assertInt(item, 'maxHealth', ctx, 1),
      attack: assertInt(item, 'attack', ctx, 1),
      moveSteps: typeof item.moveSteps === 'number' ? assertInt(item, 'moveSteps', ctx, 1) : monsterMoveSteps,
      damageTag: typeof item.damageTag === 'string' ? item.damageTag : null,
      isAmbusher: Boolean(item.isAmbusher),
      packBonusDamage: typeof item.packBonusDamage === 'number' ? assertInt(item, 'packBonusDamage', ctx, 0) : 0,
      onHitEffect
    };
    monsters.set(id, def);
    monsterList.push(def);
    monstersPerBiome.set(biomeId, (monstersPerBiome.get(biomeId) ?? 0) + 1);
  }
  for (const b of biomeList) {
    if (monstersPerBiome.get(b.id) !== 2) {
      throw new Error(`monsters.json: biome "${b.id}" must have exactly 2 monsters`);
    }
  }

  // 7. Validate discovery.json
  if (!Array.isArray(raw.discovery) || raw.discovery.length === 0) {
    throw new Error('discovery.json: must be a non-empty array');
  }
  const discoveryTable: DiscoveryDef[] = [];
  let totalWeight = 0;
  const seenDisc = new Set<string>();
  for (let i = 0; i < raw.discovery.length; i++) {
    const item = raw.discovery[i];
    const ctx = `discovery.json[${i}]`;
    if (!isRecord(item)) throw new Error(`${ctx}: must be an object`);
    const id = assertNonEmptyString(item, 'id', ctx);
    if (!VALID_DISCOVERY_IDS.has(id)) throw new Error(`${ctx}: invalid discovery id "${id}"`);
    if (seenDisc.has(id)) throw new Error(`${ctx}: duplicate discovery id "${id}"`);
    seenDisc.add(id);
    const weight = assertInt(item, 'weight', ctx, 1);
    totalWeight += weight;
    discoveryTable.push({
      id: id as DiscoveryDef['id'],
      name: assertNonEmptyString(item, 'name', ctx),
      weight,
      arcGain: typeof item.arcGain === 'number' ? item.arcGain : undefined,
      healAmount: typeof item.healAmount === 'number' ? item.healAmount : undefined,
      damage: typeof item.damage === 'number' ? item.damage : undefined
    });
  }
  if (totalWeight !== 100) {
    throw new Error(`discovery.json: weights must sum to 100 (got ${totalWeight})`);
  }

  // 8. Validate beast.json
  if (!isRecord(raw.beast)) throw new Error('beast.json: must be a JSON object');
  const b = raw.beast;
  const beast: BeastDef = {
    id: assertNonEmptyString(b, 'id', 'beast.json'),
    name: assertNonEmptyString(b, 'name', 'beast.json'),
    maxHealth: assertInt(b, 'maxHealth', 'beast.json', 1),
    attack: assertInt(b, 'attack', 'beast.json', 1),
    moveSteps: assertInt(b, 'moveSteps', 'beast.json', 1),
    roarThreshold: assertInt(b, 'roarThreshold', 'beast.json', 1),
    roarDamage: assertInt(b, 'roarDamage', 'beast.json', 1),
    roarIgnoresShield: Boolean(b.roarIgnoresShield),
    phase60Threshold: assertInt(b, 'phase60Threshold', 'beast.json', 1),
    phase60CrackCount: assertInt(b, 'phase60CrackCount', 'beast.json', 1),
    phase60Radius: assertInt(b, 'phase60Radius', 'beast.json', 1),
    phase30Threshold: assertInt(b, 'phase30Threshold', 'beast.json', 1),
    phase30SummonCount: assertInt(b, 'phase30SummonCount', 'beast.json', 1),
    phase30Radius: assertInt(b, 'phase30Radius', 'beast.json', 1),
    introLine: assertNonEmptyString(b, 'introLine', 'beast.json'),
    phase60Line: assertNonEmptyString(b, 'phase60Line', 'beast.json'),
    phase30Line: assertNonEmptyString(b, 'phase30Line', 'beast.json'),
    endgameThreshold: typeof b.endgameThreshold === 'number' ? assertInt(b, 'endgameThreshold', 'beast.json', 1) : 20,
    endgameZoom: typeof b.endgameZoom === 'number' ? b.endgameZoom : 0.8,
    endgameDurationMs: typeof b.endgameDurationMs === 'number' ? assertInt(b, 'endgameDurationMs', 'beast.json', 100) : 1000,
    endgameLine:
      typeof b.endgameLine === 'string' && b.endgameLine.length > 0
        ? b.endgameLine
        : 'The Hollow fractures beneath the Beast! Finish the hunt!'
  };

  // 9. Validate maps/templates.json (3 hand-designed 6x6 templates per biome)
  if (!isRecord(raw.mapTemplates)) throw new Error('maps/templates.json: must be a JSON object keyed by biomeId');
  const mapTemplates = new Map<BiomeId, readonly MapTemplateDef[]>();
  for (const bDef of biomeList) {
    const arr = raw.mapTemplates[bDef.id];
    if (!Array.isArray(arr) || arr.length < 3) {
      throw new Error(`maps/templates.json: biome "${bDef.id}" must have at least 3 templates`);
    }
    const defs: MapTemplateDef[] = arr.map((tpl, idx) => {
      const ctx = `maps/templates.json.${bDef.id}[${idx}]`;
      if (!isRecord(tpl)) throw new Error(`${ctx}: must be an object`);
      const id = assertNonEmptyString(tpl, 'id', ctx);
      const name = assertNonEmptyString(tpl, 'name', ctx);
      if (!Array.isArray(tpl.heights) || tpl.heights.length !== 6) {
        throw new Error(`${ctx}: heights must be a 6x6 array`);
      }
      const heights = tpl.heights.map((row, r) => {
        if (!Array.isArray(row) || row.length !== 6) {
          throw new Error(`${ctx}.heights[${r}]: must have 6 columns`);
        }
        return row.map((v, c) => {
          if (v !== 0 && v !== 1 && v !== 2) {
            throw new Error(`${ctx}.heights[${r}][${c}]: invalid height ${v}`);
          }
          return v as HeightLevel;
        });
      });
      if (!Array.isArray(tpl.ramps) || tpl.ramps.length < 2) {
        throw new Error(`${ctx}: must define at least 2 ramps`);
      }
      const ramps: [number, number][] = tpl.ramps.map((r, ri) => {
        if (!Array.isArray(r) || r.length !== 2) throw new Error(`${ctx}.ramps[${ri}]: must be [x, y]`);
        return [Number(r[0]), Number(r[1])];
      });
      const tplObstacles = Array.isArray(tpl.obstacles) ? (tpl.obstacles as MapTemplateDef['obstacles']) : [];
      for (const o of tplObstacles) {
        if (!obstacles.has(o.id)) throw new Error(`${ctx}: unknown obstacle "${o.id}"`);
      }
      const tplFeatures = Array.isArray(tpl.features) ? (tpl.features as MapTemplateDef['features']) : [];
      for (const f of tplFeatures) {
        if (!features.has(f.id)) throw new Error(`${ctx}: unknown feature "${f.id}"`);
      }
      return { id, name, heights, ramps, obstacles: tplObstacles, features: tplFeatures };
    });
    mapTemplates.set(bDef.id, defs);
  }

  // 10. Validate objectives.json
  if (!Array.isArray(raw.objectives) || raw.objectives.length < 4) {
    throw new Error('objectives.json: must contain at least 4 objectives');
  }
  const objectives = new Map<ObjectiveId, ObjectiveDef>();
  const objectiveList: ObjectiveDef[] = [];
  for (let i = 0; i < raw.objectives.length; i++) {
    const item = raw.objectives[i];
    const ctx = `objectives.json[${i}]`;
    if (!isRecord(item)) throw new Error(`${ctx}: must be an object`);
    const id = assertNonEmptyString(item, 'id', ctx) as ObjectiveId;
    if (!VALID_OBJECTIVE_IDS.has(id)) throw new Error(`${ctx}: invalid objective id "${id}"`);
    if (objectives.has(id)) throw new Error(`${ctx}: duplicate objective id "${id}"`);
    const def: ObjectiveDef = {
      id,
      name: assertNonEmptyString(item, 'name', ctx),
      description: assertNonEmptyString(item, 'description', ctx),
      rewardArcs: assertInt(item, 'rewardArcs', ctx, 1),
      multiplayerOnly: Boolean(item.multiplayerOnly)
    };
    objectives.set(id, def);
    objectiveList.push(def);
  }

  // 11. Validate unlocks.json
  if (!Array.isArray(raw.unlocks) || raw.unlocks.length < 1) {
    throw new Error('unlocks.json: must contain at least 1 unlock');
  }
  const unlocks = new Map<string, UnlockDef>();
  const unlockList: UnlockDef[] = [];
  for (let i = 0; i < raw.unlocks.length; i++) {
    const item = raw.unlocks[i];
    const ctx = `unlocks.json[${i}]`;
    if (!isRecord(item)) throw new Error(`${ctx}: must be an object`);
    const id = assertNonEmptyString(item, 'id', ctx);
    const cardId = assertNonEmptyString(item, 'cardId', ctx);
    if (!cards.has(cardId)) throw new Error(`${ctx}: cardId "${cardId}" not found in cards.json`);
    const def: UnlockDef = {
      id,
      kind: 'earned_card',
      cardId,
      name: assertNonEmptyString(item, 'name', ctx),
      description: assertNonEmptyString(item, 'description', ctx)
    };
    unlocks.set(id, def);
    unlockList.push(def);
  }

  // 12. Validate market.json
  const marketItems = new Map<string, MarketItemDef>();
  const marketItemList: MarketItemDef[] = [];
  const rawMarket = Array.isArray(raw.market) ? raw.market : [];
  for (let i = 0; i < rawMarket.length; i++) {
    const item = rawMarket[i];
    const ctx = `market.json[${i}]`;
    if (!isRecord(item)) throw new Error(`${ctx}: must be an object`);
    const id = assertNonEmptyString(item, 'id', ctx);
    if (marketItems.has(id)) throw new Error(`${ctx}: duplicate market item "${id}"`);
    if (!isRecord(item.effect)) throw new Error(`${ctx}: effect must be an object`);
    const def: MarketItemDef = {
      id,
      name: assertNonEmptyString(item, 'name', ctx),
      arcCost: assertInt(item, 'arcCost', ctx, 0),
      effect: item.effect as MarketItemDef['effect'],
      description: assertNonEmptyString(item, 'description', ctx)
    };
    marketItems.set(id, def);
    marketItemList.push(def);
  }

  // 13. Validate shrines.json
  const shrineChoices = new Map<string, ShrineChoiceDef>();
  const shrineChoiceList: ShrineChoiceDef[] = [];
  const rawShrines = Array.isArray(raw.shrines) ? raw.shrines : [];
  for (let i = 0; i < rawShrines.length; i++) {
    const item = rawShrines[i];
    const ctx = `shrines.json[${i}]`;
    if (!isRecord(item)) throw new Error(`${ctx}: must be an object`);
    const id = assertNonEmptyString(item, 'id', ctx);
    if (shrineChoices.has(id)) throw new Error(`${ctx}: duplicate shrine choice "${id}"`);
    if (!isRecord(item.effect)) throw new Error(`${ctx}: effect must be an object`);
    const def: ShrineChoiceDef = {
      id,
      name: assertNonEmptyString(item, 'name', ctx),
      effect: item.effect as ShrineChoiceDef['effect'],
      description: assertNonEmptyString(item, 'description', ctx)
    };
    shrineChoices.set(id, def);
    shrineChoiceList.push(def);
  }

  // 14. Validate pet.json
  const rawPet = isRecord(raw.pet) ? raw.pet : null;
  const pet: PetDef = rawPet
    ? {
        id: assertNonEmptyString(rawPet, 'id', 'pet.json'),
        name: assertNonEmptyString(rawPet, 'name', 'pet.json'),
        maxHealth: assertInt(rawPet, 'maxHealth', 'pet.json', 1),
        reviveHealthOnRest: assertInt(rawPet, 'reviveHealthOnRest', 'pet.json', 1),
        reviveHealthOnMend: assertInt(rawPet, 'reviveHealthOnMend', 'pet.json', 1),
        marketArcCost: assertInt(rawPet, 'marketArcCost', 'pet.json', 1),
        rareDiscoveryChance: typeof rawPet.rareDiscoveryChance === 'number' ? rawPet.rareDiscoveryChance : 0.04,
        overgrownDiscoveryMultiplier:
          typeof rawPet.overgrownDiscoveryMultiplier === 'number' ? rawPet.overgrownDiscoveryMultiplier : 2.5,
        firstPassive: rawPet.firstPassive as PetDef['firstPassive'],
        secondAbilityObjectivesRequired: assertInt(rawPet, 'secondAbilityObjectivesRequired', 'pet.json', 1),
        secondAbility: rawPet.secondAbility as PetDef['secondAbility']
      }
    : {
        id: 'ember_pup',
        name: 'Ember Pup',
        maxHealth: 4,
        reviveHealthOnRest: 2,
        reviveHealthOnMend: 3,
        marketArcCost: 4,
        firstPassive: { id: 'ward_howl', name: 'Ward Howl', shieldAtTurnStart: 1, description: '+1 Shield at turn start.' },
        secondAbilityObjectivesRequired: 3,
        secondAbility: { id: 'ember_fang', name: 'Ember Fang', bonusAttackDamage: 1, description: '+1 bonus attack damage.' }
      };

  // 15. Validate structures.json
  const rawStruct = isRecord(raw.structures) ? raw.structures : null;
  const structures: StructuresConfig = rawStruct
    ? {
        marketUpgradeCost: assertInt(rawStruct, 'marketUpgradeCost', 'structures.json', 1),
        healingSpringHealAmount: assertInt(rawStruct, 'healingSpringHealAmount', 'structures.json', 1),
        healingSpringArcCost: assertInt(rawStruct, 'healingSpringArcCost', 'structures.json', 0),
        petDenArcCost: assertInt(rawStruct, 'petDenArcCost', 'structures.json', 1),
        watchtowerRevealRadius: assertInt(rawStruct, 'watchtowerRevealRadius', 'structures.json', 1)
      }
    : {
        marketUpgradeCost: 3,
        healingSpringHealAmount: 4,
        healingSpringArcCost: 2,
        petDenArcCost: 4,
        watchtowerRevealRadius: 3
      };

  // 16. Validate stances.json
  const stanceList: StanceDef[] = Array.isArray(raw.stances)
    ? raw.stances.map((s, i) => {
        if (!isRecord(s)) throw new Error(`stances.json[${i}] must be an object`);
        const id = assertNonEmptyString(s, 'id', `stances.json[${i}]`) as StanceId;
        return {
          id,
          name: assertNonEmptyString(s, 'name', `stances.json[${i}]`),
          badge: assertNonEmptyString(s, 'badge', `stances.json[${i}]`),
          shieldBonus: assertInt(s, 'shieldBonus', `stances.json[${i}]`, 0),
          speedBonus: assertInt(s, 'speedBonus', `stances.json[${i}]`, 0),
          blocksMove: Boolean(s.blocksMove),
          blocksAttack: Boolean(s.blocksAttack),
          description: assertNonEmptyString(s, 'description', `stances.json[${i}]`)
        };
      })
    : [
        { id: 'standard', name: 'Standard', badge: 'STD', shieldBonus: 0, speedBonus: 0, blocksMove: false, blocksAttack: false, description: 'No bonus.' },
        { id: 'brace', name: 'Brace', badge: 'BRACE', shieldBonus: 2, speedBonus: 0, blocksMove: true, blocksAttack: false, description: 'Do not move. Gain 2 Shield.' },
        { id: 'sprint', name: 'Sprint', badge: 'SPRINT', shieldBonus: 0, speedBonus: 2, blocksMove: false, blocksAttack: true, description: '+2 Speed. Cannot attack.' }
      ];
  const stances = new Map<StanceId, StanceDef>(stanceList.map((s) => [s.id, s]));

  // 17. Validate gambles.json
  const rawGambles = isRecord(raw.gambles) ? raw.gambles : null;
  const gambles: GamblesConfig = rawGambles
    ? {
        tilesPerMap: assertInt(rawGambles, 'tilesPerMap', 'gambles.json', 0),
        options: Array.isArray(rawGambles.options)
          ? rawGambles.options.map((o, i): GambleOptionDef => {
              if (!isRecord(o)) throw new Error(`gambles.json.options[${i}] must be an object`);
              return {
                id: assertNonEmptyString(o, 'id', `gambles.json.options[${i}]`),
                name: assertNonEmptyString(o, 'name', `gambles.json.options[${i}]`),
                winChance: typeof o.winChance === 'number' ? o.winChance : 0.5,
                oddsText: assertNonEmptyString(o, 'oddsText', `gambles.json.options[${i}]`),
                winEffect: isRecord(o.winEffect) ? (o.winEffect as GambleOptionDef['winEffect']) : { arcs: 3 },
                loseEffect: isRecord(o.loseEffect) ? (o.loseEffect as GambleOptionDef['loseEffect']) : { damage: 2 }
              };
            })
          : []
      }
    : {
        tilesPerMap: 5,
        options: [
          { id: 'ember_vault', name: 'Cracked Arc Vault', winChance: 0.5, oddsText: '50%: gain 3 Arcs. 50%: lose 2 Health.', winEffect: { arcs: 3 }, loseEffect: { damage: 2 } }
        ]
      };

  // 18. Validate map_features.json
  const rawMf = isRecord(raw.mapFeatures) ? raw.mapFeatures : null;
  const mapFeatures: MapFeaturesConfig = rawMf
    ? {
        monsterNest: isRecord(rawMf.monsterNest)
          ? {
              maxPerMap: assertInt(rawMf.monsterNest, 'maxPerMap', 'map_features.json.monsterNest', 0),
              maxHealth: assertInt(rawMf.monsterNest, 'maxHealth', 'map_features.json.monsterNest', 1),
              spawnIntervalRounds: assertInt(rawMf.monsterNest, 'spawnIntervalRounds', 'map_features.json.monsterNest', 1),
              name: assertNonEmptyString(rawMf.monsterNest, 'name', 'map_features.json.monsterNest')
            }
          : { maxPerMap: 1, maxHealth: 6, spawnIntervalRounds: 3, name: 'Monster Nest' },
        altar: isRecord(rawMf.altar)
          ? {
              maxPerMap: assertInt(rawMf.altar, 'maxPerMap', 'map_features.json.altar', 0),
              arcCost: assertInt(rawMf.altar, 'arcCost', 'map_features.json.altar', 0),
              name: assertNonEmptyString(rawMf.altar, 'name', 'map_features.json.altar')
            }
          : { maxPerMap: 2, arcCost: 2, name: 'Hollow Altar' },
        well: isRecord(rawMf.well)
          ? {
              maxPerMap: assertInt(rawMf.well, 'maxPerMap', 'map_features.json.well', 0),
              name: assertNonEmptyString(rawMf.well, 'name', 'map_features.json.well')
            }
          : { maxPerMap: 2, name: 'Ancient Well' },
        pressurePlate: isRecord(rawMf.pressurePlate)
          ? {
              maxPerMap: assertInt(rawMf.pressurePlate, 'maxPerMap', 'map_features.json.pressurePlate', 0),
              revealRadius: assertInt(rawMf.pressurePlate, 'revealRadius', 'map_features.json.pressurePlate', 1),
              name: assertNonEmptyString(rawMf.pressurePlate, 'name', 'map_features.json.pressurePlate')
            }
          : { maxPerMap: 3, revealRadius: 3, name: 'Pressure Plate' },
        collapsingBridge: isRecord(rawMf.collapsingBridge)
          ? {
              maxPerMap: assertInt(rawMf.collapsingBridge, 'maxPerMap', 'map_features.json.collapsingBridge', 0),
              becomesObstacle: assertNonEmptyString(rawMf.collapsingBridge, 'becomesObstacle', 'map_features.json.collapsingBridge'),
              name: assertNonEmptyString(rawMf.collapsingBridge, 'name', 'map_features.json.collapsingBridge')
            }
          : { maxPerMap: 2, becomesObstacle: 'deep_water', name: 'Collapsing Bridge' },
        sporeField: isRecord(rawMf.sporeField)
          ? {
              maxPerMap: assertInt(rawMf.sporeField, 'maxPerMap', 'map_features.json.sporeField', 0),
              endTurnPoisonDamage: assertInt(rawMf.sporeField, 'endTurnPoisonDamage', 'map_features.json.sporeField', 0),
              rangedBonus: assertInt(rawMf.sporeField, 'rangedBonus', 'map_features.json.sporeField', 0),
              name: assertNonEmptyString(rawMf.sporeField, 'name', 'map_features.json.sporeField')
            }
          : { maxPerMap: 2, endTurnPoisonDamage: 1, rangedBonus: 1, name: 'Spore Field' },
        campOutpost: isRecord(rawMf.campOutpost)
          ? {
              maxPerMap: assertInt(rawMf.campOutpost, 'maxPerMap', 'map_features.json.campOutpost', 0),
              minDistanceFromCamp: assertInt(rawMf.campOutpost, 'minDistanceFromCamp', 'map_features.json.campOutpost', 1),
              healAmount: assertInt(rawMf.campOutpost, 'healAmount', 'map_features.json.campOutpost', 1),
              name: assertNonEmptyString(rawMf.campOutpost, 'name', 'map_features.json.campOutpost')
            }
          : { maxPerMap: 1, minDistanceFromCamp: 4, healAmount: 2, name: 'Camp Outpost' }
      }
    : {
        monsterNest: { maxPerMap: 1, maxHealth: 6, spawnIntervalRounds: 3, name: 'Monster Nest' },
        altar: { maxPerMap: 2, arcCost: 2, name: 'Hollow Altar' },
        well: { maxPerMap: 2, name: 'Ancient Well' },
        pressurePlate: { maxPerMap: 3, revealRadius: 3, name: 'Pressure Plate' },
        collapsingBridge: { maxPerMap: 2, becomesObstacle: 'deep_water', name: 'Collapsing Bridge' },
        sporeField: { maxPerMap: 2, endTurnPoisonDamage: 1, rangedBonus: 1, name: 'Spore Field' },
        campOutpost: { maxPerMap: 1, minDistanceFromCamp: 4, healAmount: 2, name: 'Camp Outpost' }
      };

  // 19. Validate modifiers.json
  const modifierList: RunModifierDef[] = Array.isArray(raw.modifiers)
    ? raw.modifiers.map((m, i) => {
        if (!isRecord(m)) throw new Error(`modifiers.json[${i}] must be an object`);
        return {
          id: assertNonEmptyString(m, 'id', `modifiers.json[${i}]`) as RunModifierId,
          name: assertNonEmptyString(m, 'name', `modifiers.json[${i}]`),
          description: assertNonEmptyString(m, 'description', `modifiers.json[${i}]`),
          wakeRound: typeof m.wakeRound === 'number' ? assertInt(m, 'wakeRound', `modifiers.json[${i}]`, 1) : undefined,
          rangedBonus: typeof m.rangedBonus === 'number' ? assertInt(m, 'rangedBonus', `modifiers.json[${i}]`, 0) : undefined
        };
      })
    : [
        { id: 'thick_fog', name: 'Thick Fog', description: 'Only adjacent tiles are revealed, and the Watchtower reveals nothing.' },
        { id: 'hungry_beast', name: 'Hungry Beast', wakeRound: 3, description: 'The Beast starts moving at Round 3.' },
        { id: 'keen_eyes', name: 'Keen Eyes', rangedBonus: 1, description: 'Ranged cards gain +1 range.' }
      ];
  const modifiers = new Map<RunModifierId, RunModifierDef>(modifierList.map((m) => [m.id, m]));

  // 20. Validate hints.json
  const rawHints = isRecord(raw.hints) ? raw.hints : null;
  const hints: RetryHintsConfig = rawHints
    ? {
        noHealingKo: assertNonEmptyString(rawHints, 'noHealingKo', 'hints.json'),
        beastAliveAtLimit: assertNonEmptyString(rawHints, 'beastAliveAtLimit', 'hints.json'),
        noMarketUpgrade: assertNonEmptyString(rawHints, 'noMarketUpgrade', 'hints.json')
      }
    : {
        noHealingKo: 'Bring a healer, or use Rest before you are low.',
        beastAliveAtLimit: 'Find the lair sooner. Watch the compass.',
        noMarketUpgrade: 'Upgrade a card at the market early.'
      };

  // 21. Validate bosses.json (Phase 3: 5 chapter bosses, stats, mechanics, scouting, chapter configs)
  const validBossMechanics = new Set([
    'slow_on_hit',
    'hide_and_reappear',
    'lava_trail',
    'root_adjacent_end_turn',
    'hollow_beast_phases'
  ]);
  const rawBosses = isRecord(raw.bosses) ? raw.bosses : null;
  const bossMap = new Map<string, import('./types.js').BossDef>();
  const bossList: import('./types.js').BossDef[] = [];
  const chapterList: import('./types.js').ChapterConfigDef[] = [];
  if (rawBosses) {
    if (!Array.isArray(rawBosses.bosses) || rawBosses.bosses.length === 0) {
      throw new Error('bosses.json: bosses must be a non-empty array');
    }
    for (let i = 0; i < rawBosses.bosses.length; i++) {
      const b = rawBosses.bosses[i];
      const ctx = `bosses.json.bosses[${i}]`;
      if (!isRecord(b)) throw new Error(`${ctx}: must be an object`);
      const id = assertNonEmptyString(b, 'id', ctx);
      const biomeId = assertNonEmptyString(b, 'biomeId', ctx) as BiomeId;
      if (!biomes.has(biomeId)) throw new Error(`${ctx}: unknown biomeId "${biomeId}"`);
      const mechanic = assertNonEmptyString(b, 'mechanic', ctx);
      if (!validBossMechanics.has(mechanic)) throw new Error(`${ctx}: unknown mechanic "${mechanic}"`);
      const def: import('./types.js').BossDef = {
        id,
        chapter: assertInt(b, 'chapter', ctx, 1),
        name: assertNonEmptyString(b, 'name', ctx),
        biomeId,
        imagePath: assertNonEmptyString(b, 'imagePath', ctx),
        maxHealth: assertInt(b, 'maxHealth', ctx, 1),
        attack: assertInt(b, 'attack', ctx, 1),
        moveSteps: assertInt(b, 'moveSteps', ctx, 0),
        attackRange: typeof b.attackRange === 'number' ? assertInt(b, 'attackRange', ctx, 1) : 1,
        roarRange: b.roarRange !== undefined ? assertInt(b, 'roarRange', ctx, 1) : undefined,
        mechanic: mechanic as import('./types.js').BossMechanicId,
        mechanicSummary:
          typeof b.mechanicSummary === 'string' && b.mechanicSummary.trim().length > 0
            ? b.mechanicSummary.trim()
            : 'Guards its lair.',
        slowAmount: b.slowAmount !== undefined ? assertInt(b, 'slowAmount', ctx, 1) : undefined,
        reappearRadius: b.reappearRadius !== undefined ? assertInt(b, 'reappearRadius', ctx, 1) : undefined,
        lavaDurationRounds: b.lavaDurationRounds !== undefined ? assertInt(b, 'lavaDurationRounds', ctx, 1) : undefined,
        lavaDamage: b.lavaDamage !== undefined ? assertInt(b, 'lavaDamage', ctx, 1) : undefined,
        phase60Threshold: b.phase60Threshold !== undefined ? assertInt(b, 'phase60Threshold', ctx, 1) : undefined,
        phase30Threshold: b.phase30Threshold !== undefined ? assertInt(b, 'phase30Threshold', ctx, 1) : undefined,
        roarThreshold: b.roarThreshold !== undefined ? assertInt(b, 'roarThreshold', ctx, 1) : undefined,
        roarDamage: b.roarDamage !== undefined ? assertInt(b, 'roarDamage', ctx, 1) : undefined,
        enrageAfterRound: b.enrageAfterRound !== undefined ? assertInt(b, 'enrageAfterRound', ctx, 1) : undefined,
        enrageDamagePerRound: b.enrageDamagePerRound !== undefined ? assertInt(b, 'enrageDamagePerRound', ctx, 1) : undefined
      };
      bossMap.set(id, def);
      bossList.push(def);
    }
    if (!Array.isArray(rawBosses.chapters) || rawBosses.chapters.length !== 5) {
      throw new Error('bosses.json: chapters must have exactly 5 entries');
    }
    for (let i = 0; i < rawBosses.chapters.length; i++) {
      const ch = rawBosses.chapters[i];
      const ctx = `bosses.json.chapters[${i}]`;
      if (!isRecord(ch)) throw new Error(`${ctx}: must be an object`);
      const bossId = assertNonEmptyString(ch, 'bossId', ctx);
      if (!bossMap.has(bossId)) throw new Error(`${ctx}: unknown bossId "${bossId}"`);
      const primaryBiome = assertNonEmptyString(ch, 'primaryBiome', ctx) as BiomeId;
      if (!biomes.has(primaryBiome)) throw new Error(`${ctx}: unknown primaryBiome "${primaryBiome}"`);
      chapterList.push({
        chapter: assertInt(ch, 'chapter', ctx, 1),
        bossId,
        mapSize: assertInt(ch, 'mapSize', ctx, 6),
        primaryBiome,
        multiBiome: typeof ch.multiBiome === 'boolean' ? ch.multiBiome : false,
        hasPetDen: typeof ch.hasPetDen === 'boolean' ? ch.hasPetDen : false
      });
    }
  }
  const rawScouting = rawBosses && isRecord(rawBosses.scouting) ? rawBosses.scouting : null;
  const rawCsm =
    rawBosses && isRecord(rawBosses.chapterSmallMonsters) ? rawBosses.chapterSmallMonsters : null;
  const countsByChapter: Record<string, number> = { '1': 0, '2': 1, '3': 2, '4': 2, '5': 3 };
  if (rawCsm && isRecord(rawCsm.countsByChapter)) {
    for (const [k, v] of Object.entries(rawCsm.countsByChapter)) {
      if (typeof v === 'number' && Number.isInteger(v) && v >= 0) {
        countsByChapter[k] = v;
      }
    }
  }
  const bosses: import('./types.js').BossesConfig = {
    wakeRadius: rawBosses ? assertInt(rawBosses, 'wakeRadius', 'bosses.json', 1) : 3,
    lairMinDistanceFromEntrance: rawBosses ? assertInt(rawBosses, 'lairMinDistanceFromEntrance', 'bosses.json', 2) : 4,
    bossArcDrop: rawBosses ? assertInt(rawBosses, 'bossArcDrop', 'bosses.json', 0) : 0,
    marketStockSize:
      rawBosses && typeof rawBosses.marketStockSize === 'number'
        ? assertInt(rawBosses, 'marketStockSize', 'bosses.json', 1)
        : 2,
    staggerDamageThreshold:
      rawBosses && typeof rawBosses.staggerDamageThreshold === 'number'
        ? assertInt(rawBosses, 'staggerDamageThreshold', 'bosses.json', 1)
        : 3,
    chapterSmallMonsters: {
      countsByChapter,
      maxHealth: rawCsm ? assertInt(rawCsm, 'maxHealth', 'bosses.json.chapterSmallMonsters', 1) : 3,
      speed: rawCsm ? assertInt(rawCsm, 'speed', 'bosses.json.chapterSmallMonsters', 0) : 1,
      range: rawCsm ? assertInt(rawCsm, 'range', 'bosses.json.chapterSmallMonsters', 1) : 1,
      attack: rawCsm ? assertInt(rawCsm, 'attack', 'bosses.json.chapterSmallMonsters', 1) : 1,
      arcDrop: rawCsm ? assertInt(rawCsm, 'arcDrop', 'bosses.json.chapterSmallMonsters', 0) : 0
    },
    scouting: {
      arcCostPerTile: rawScouting ? assertInt(rawScouting, 'arcCostPerTile', 'bosses.json.scouting', 1) : 1,
      maxTilesPerChapter: rawScouting ? assertInt(rawScouting, 'maxTilesPerChapter', 'bosses.json.scouting', 1) : 6
    },
    chapters: chapterList,
    bosses: bossMap,
    bossList
  };

  // 22. Validate boss_book.json (80-120 words per story, zero em dashes, zero labeled hints!)
  const rawBook = isRecord(raw.bossBook) ? raw.bossBook : null;
  const bossBook = rawBook && Array.isArray(rawBook.pages)
    ? {
        title: assertNonEmptyString(rawBook, 'title', 'boss_book.json'),
        pages: rawBook.pages.map((p, i) => {
          const ctx = `boss_book.json.pages[${i}]`;
          if (!isRecord(p)) throw new Error(`${ctx}: must be an object`);
          const biomeId = assertNonEmptyString(p, 'biomeId', ctx) as BiomeId;
          if (!biomes.has(biomeId)) throw new Error(`${ctx}: unknown biomeId "${biomeId}"`);
          const bossId = assertNonEmptyString(p, 'bossId', ctx);
          if (bossMap.size > 0 && !bossMap.has(bossId)) {
            throw new Error(`${ctx}: unknown bossId "${bossId}"`);
          }
          const clue = assertNonEmptyString(p, 'clue', ctx);
          const story = assertNonEmptyString(p, 'story', ctx);
          if (story.includes('\u2014') || clue.includes('\u2014')) {
            throw new Error(`${ctx}: em dashes are not allowed`);
          }
          if (/\b(hint|tip|weakness|mechanic)\s*:/i.test(story)) {
            throw new Error(`${ctx}: hints must be woven into the story, not labeled`);
          }
          const words = story.trim().split(/\s+/).filter(Boolean).length;
          if (words < 80 || words > 120) {
            throw new Error(`${ctx}: story must be 80 to 120 words (got ${words})`);
          }
          return {
            chapter: assertInt(p, 'chapter', ctx, 1),
            bossId,
            bossName: assertNonEmptyString(p, 'bossName', ctx),
            biomeId,
            imagePath:
              typeof p.imagePath === 'string' && p.imagePath.trim().length > 0
                ? p.imagePath.trim()
                : `/assets/bosses/${bossId}.jpg`,
            clue,
            story
          };
        })
      }
    : {
        title: 'Chronicle of the Five Hollows',
        pages: []
      };

  // 23. Validate maps/house_templates.json (Phase 3F: edge-based walls, rooms, and doors per chapter)
  const validDirs = new Set(['n', 's', 'e', 'w']);
  const parseEdges = (arr: unknown, ctx: string): import('./types.js').WallEdgeDef[] => {
    if (!Array.isArray(arr)) return [];
    return arr.map((e, i) => {
      if (!isRecord(e)) throw new Error(`${ctx}[${i}]: must be an object`);
      const dir = assertNonEmptyString(e, 'dir', `${ctx}[${i}]`);
      if (!validDirs.has(dir)) throw new Error(`${ctx}[${i}]: invalid dir "${dir}"`);
      return {
        x: assertInt(e, 'x', `${ctx}[${i}]`, 0),
        y: assertInt(e, 'y', `${ctx}[${i}]`, 0),
        dir: dir as import('./types.js').EdgeDir
      };
    });
  };
  const parseCoord = (obj: unknown, ctx: string): import('./types.js').Coord => {
    if (!isRecord(obj)) throw new Error(`${ctx}: must be a coord object`);
    return { x: assertInt(obj, 'x', ctx, 0), y: assertInt(obj, 'y', ctx, 0) };
  };
  const houseChapters: Record<string, import('./types.js').HouseTemplateDef[]> = {};
  if (isRecord(raw.houseTemplates) && isRecord(raw.houseTemplates.chapters)) {
    for (const [chKey, list] of Object.entries(raw.houseTemplates.chapters)) {
      if (!Array.isArray(list)) continue;
      houseChapters[chKey] = list.map((tpl, idx) => {
        const ctx = `maps/house_templates.json.chapters.${chKey}[${idx}]`;
        if (!isRecord(tpl)) throw new Error(`${ctx}: must be an object`);
        const structs: import('./types.js').HouseTemplateDef['structures'] = {};
        if (isRecord(tpl.structures)) {
          if (tpl.structures.healing_spring) structs.healing_spring = parseCoord(tpl.structures.healing_spring, `${ctx}.structures.healing_spring`);
          if (tpl.structures.watchtower) structs.watchtower = parseCoord(tpl.structures.watchtower, `${ctx}.structures.watchtower`);
          if (tpl.structures.pet_den) structs.pet_den = parseCoord(tpl.structures.pet_den, `${ctx}.structures.pet_den`);
          if (tpl.structures.market) structs.market = parseCoord(tpl.structures.market, `${ctx}.structures.market`);
        }
        return {
          id: assertNonEmptyString(tpl, 'id', ctx),
          name: assertNonEmptyString(tpl, 'name', ctx),
          size: assertInt(tpl, 'size', ctx, 4),
          entrance: parseCoord(tpl.entrance, `${ctx}.entrance`),
          lair: parseCoord(tpl.lair, `${ctx}.lair`),
          walls: parseEdges(tpl.walls, `${ctx}.walls`),
          doors: parseEdges(tpl.doors, `${ctx}.doors`),
          optionalDoors: parseEdges(tpl.optionalDoors, `${ctx}.optionalDoors`),
          structures: structs,
          hazards: Array.isArray(tpl.hazards)
            ? tpl.hazards.map((h, hi) => {
                if (!isRecord(h)) throw new Error(`${ctx}.hazards[${hi}] must be an object`);
                return { x: assertInt(h, 'x', `${ctx}.hazards[${hi}]`, 0), y: assertInt(h, 'y', `${ctx}.hazards[${hi}]`, 0), id: assertNonEmptyString(h, 'id', `${ctx}.hazards[${hi}]`) };
              })
            : [],
          doorGuardTiles: Array.isArray(tpl.doorGuardTiles)
            ? tpl.doorGuardTiles.map((c, ci) => parseCoord(c, `${ctx}.doorGuardTiles[${ci}]`))
            : []
        };
      });
    }
  }
  const houseTemplates: import('./types.js').HouseTemplatesConfig = { chapters: houseChapters };

  return {
    config,
    biomes,
    obstacles,
    features,
    crossings,
    explorers,
    monsters,
    cards,
    beast,
    discoveryTable,
    mapTemplates,
    objectives,
    unlocks,
    marketItems,
    shrineChoices,
    pet,
    structures,
    stances,
    gambles,
    mapFeatures,
    modifiers,
    hints,
    bossBook,
    bosses,
    houseTemplates,
    lists: {
      biomes: biomeList,
      obstacles: obstacleList,
      features: featureList,
      crossings: crossingList,
      explorers: explorerList,
      monsters: monsterList,
      cards: cardList,
      reusableCards,
      earnedCards,
      objectives: objectiveList,
      unlocks: unlockList,
      marketItems: marketItemList,
      shrineChoices: shrineChoiceList,
      stances: stanceList,
      modifiers: modifierList
    }
  };
}
