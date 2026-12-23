// Content loader reading directly from /content/*.json without hardcoding content in code.

import configJson from '../../../content/config.json' with { type: 'json' };
import charactersJson from '../../../content/characters.json' with { type: 'json' };
import cardsJson from '../../../content/cards.json' with { type: 'json' };
import itemsJson from '../../../content/items.json' with { type: 'json' };
import monstersJson from '../../../content/monsters.json' with { type: 'json' };
import biomesJson from '../../../content/biomes.json' with { type: 'json' };
import bossPartsJson from '../../../content/boss-parts.json' with { type: 'json' };
import bossAbilitiesJson from '../../../content/boss-abilities.json' with { type: 'json' };
import buildingsJson from '../../../content/buildings.json' with { type: 'json' };
import locationsJson from '../../../content/locations.json' with { type: 'json' };
import spellsJson from '../../../content/spells.json' with { type: 'json' };
import eventsJson from '../../../content/events.json' with { type: 'json' };
import traitorAbilitiesJson from '../../../content/traitor-abilities.json' with { type: 'json' };
import campsiteUpgradesJson from '../../../content/campsite-upgrades.json' with { type: 'json' };

import type {
  BiomeDef,
  BossAbilityDef,
  BossPartDef,
  BuildingDef,
  CampsiteUpgradeDef,
  CardDef,
  CharacterDef,
  ContentBundle,
  EventDef,
  GameConfig,
  ItemDef,
  LocationDef,
  MonsterDef,
  SpellDef,
  TraitorAbilityDef
} from './types.js';

function toMap<T extends { id: string }>(arr: T[]): Map<string, T> {
  return new Map(arr.map((entry) => [entry.id, entry]));
}

export function buildContentBundle(raw: {
  config: GameConfig;
  characters: CharacterDef[];
  cards: CardDef[];
  items: ItemDef[];
  monsters: MonsterDef[];
  biomes: BiomeDef[];
  bossParts: BossPartDef[];
  bossAbilities: BossAbilityDef[];
  buildings: BuildingDef[];
  locations: LocationDef[];
  spells: SpellDef[];
  events: EventDef[];
  traitorAbilities: TraitorAbilityDef[];
  campsiteUpgrades: CampsiteUpgradeDef[];
}): ContentBundle {
  return {
    config: raw.config,
    characters: toMap(raw.characters),
    cards: toMap(raw.cards),
    items: toMap(raw.items),
    monsters: toMap(raw.monsters),
    biomes: toMap(raw.biomes),
    bossParts: toMap(raw.bossParts),
    bossAbilities: toMap(raw.bossAbilities),
    buildings: toMap(raw.buildings),
    locations: toMap(raw.locations),
    spells: toMap(raw.spells),
    events: toMap(raw.events),
    traitorAbilities: toMap(raw.traitorAbilities),
    campsiteUpgrades: toMap(raw.campsiteUpgrades),
    lists: {
      characters: raw.characters,
      activeCharacters: raw.characters.filter((c) => c.active),
      cards: raw.cards,
      openActionCards: raw.cards.filter((c) => c.type === 'action'),
      items: raw.items,
      openItems: raw.items.filter((i) => i.inOpenPool),
      monsters: raw.monsters,
      biomes: raw.biomes,
      explorableBiomes: raw.biomes.filter((b) => b.id !== 'campsite'),
      bossParts: raw.bossParts,
      bossAbilities: raw.bossAbilities,
      buildings: raw.buildings,
      locations: raw.locations,
      spells: raw.spells,
      events: raw.events,
      traitorAbilities: raw.traitorAbilities,
      campsiteUpgrades: raw.campsiteUpgrades
    }
  };
}

let cachedDefaultContent: ContentBundle | null = null;

export function loadDefaultContent(): ContentBundle {
  if (!cachedDefaultContent) {
    cachedDefaultContent = buildContentBundle({
      config: configJson as GameConfig,
      characters: charactersJson as CharacterDef[],
      cards: cardsJson as CardDef[],
      items: itemsJson as ItemDef[],
      monsters: monstersJson as MonsterDef[],
      biomes: biomesJson as BiomeDef[],
      bossParts: bossPartsJson as BossPartDef[],
      bossAbilities: bossAbilitiesJson as BossAbilityDef[],
      buildings: buildingsJson as BuildingDef[],
      locations: locationsJson as LocationDef[],
      spells: spellsJson as SpellDef[],
      events: eventsJson as EventDef[],
      traitorAbilities: traitorAbilitiesJson as TraitorAbilityDef[],
      campsiteUpgrades: campsiteUpgradesJson as CampsiteUpgradeDef[]
    });
  }
  return cachedDefaultContent;
}
