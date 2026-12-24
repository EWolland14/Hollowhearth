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
  GameConfig,
  HeightLevel,
  MonsterDef,
  ObstacleDef,
  TileFeatureDef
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
  'all_adjacent_enemies',
  'line_enemy',
  'self_or_adjacent_ally',
  'adjacent_ally',
  'adjacent_tile'
]);
const VALID_DISCOVERY_IDS = new Set([
  'empty',
  'monster',
  'arc_cache',
  'healing_herb',
  'relic',
  'trap'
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
  const monsterArcDropChance = cfg.monsterArcDropChance;
  if (typeof monsterArcDropChance !== 'number' || Number.isNaN(monsterArcDropChance) || monsterArcDropChance < 0 || monsterArcDropChance > 1) {
    throw new Error(`config.json: "monsterArcDropChance" must be a number in [0, 1]`);
  }
  const monsterArcDropAmount = assertInt(cfg, 'monsterArcDropAmount', 'config.json', 0);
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
    monsterArcDropChance,
    monsterArcDropAmount,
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
      discoveryModifiers = {
        relicMultiplier: assertInt(item.discoveryModifiers, 'relicMultiplier', `${ctx}.discoveryModifiers`, 1),
        trapMultiplier: assertInt(item.discoveryModifiers, 'trapMultiplier', `${ctx}.discoveryModifiers`, 1)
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

  // 4. Validate cards.json (12 reusable + 13 earned = 25 cards)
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
  if (reusableCards.length !== 12) {
    throw new Error(`cards.json: requires exactly 12 reusable explorer cards (got ${reusableCards.length})`);
  }
  if (earnedCards.length !== 13) {
    throw new Error(`cards.json: requires exactly 13 earned pool cards (got ${earnedCards.length})`);
  }

  // 5. Validate explorers.json
  if (!Array.isArray(raw.explorers) || raw.explorers.length !== 6) {
    throw new Error(
      `explorers.json: must contain exactly 6 explorers (got ${Array.isArray(raw.explorers) ? raw.explorers.length : 'non-array'})`
    );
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
    if (reusableCardIds.length !== reusableCardsPerExplorer) {
      throw new Error(`${ctx}: must have exactly ${reusableCardsPerExplorer} reusableCardIds`);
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
      reusableCardIds: [reusableCardIds[0], reusableCardIds[1]],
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
      damageTag: typeof item.damageTag === 'string' ? item.damageTag : null,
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
    roarIgnoresShield: Boolean(b.roarIgnoresShield)
  };
  if (beast.roarThreshold > beast.maxHealth) {
    throw new Error('beast.json: roarThreshold cannot exceed maxHealth');
  }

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
    lists: {
      biomes: biomeList,
      obstacles: obstacleList,
      features: featureList,
      crossings: crossingList,
      explorers: explorerList,
      monsters: monsterList,
      cards: cardList,
      reusableCards,
      earnedCards
    }
  };
}
