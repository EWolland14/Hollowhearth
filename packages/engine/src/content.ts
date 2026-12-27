// Loads and validates all /content/*.json files (including map templates, objectives, unlocks, market, shrines).

import configJson from '../../../content/config.json' with { type: 'json' };
import biomesJson from '../../../content/biomes.json' with { type: 'json' };
import tilesJson from '../../../content/tiles.json' with { type: 'json' };
import explorersJson from '../../../content/explorers.json' with { type: 'json' };
import monstersJson from '../../../content/monsters.json' with { type: 'json' };
import cardsJson from '../../../content/cards.json' with { type: 'json' };
import discoveryJson from '../../../content/discovery.json' with { type: 'json' };
import beastJson from '../../../content/beast.json' with { type: 'json' };
import mapTemplatesJson from '../../../content/maps/templates.json' with { type: 'json' };
import objectivesJson from '../../../content/objectives.json' with { type: 'json' };
import unlocksJson from '../../../content/unlocks.json' with { type: 'json' };
import marketJson from '../../../content/market.json' with { type: 'json' };
import shrinesJson from '../../../content/shrines.json' with { type: 'json' };
import petJson from '../../../content/pet.json' with { type: 'json' };
import structuresJson from '../../../content/structures.json' with { type: 'json' };
import stancesJson from '../../../content/stances.json' with { type: 'json' };
import gamblesJson from '../../../content/gambles.json' with { type: 'json' };
import mapFeaturesJson from '../../../content/map_features.json' with { type: 'json' };
import modifiersJson from '../../../content/modifiers.json' with { type: 'json' };
import hintsJson from '../../../content/hints.json' with { type: 'json' };
import bossBookJson from '../../../content/boss_book.json' with { type: 'json' };
import bossesJson from '../../../content/bosses.json' with { type: 'json' };
import houseTemplatesJson from '../../../content/maps/house_templates.json' with { type: 'json' };
import { validateAndBuildContent } from './schema.js';
import type { ContentBundle } from './types.js';

let cachedBundle: ContentBundle | null = null;

export function loadContent(): ContentBundle {
  if (!cachedBundle) {
    cachedBundle = validateAndBuildContent({
      config: configJson,
      biomes: biomesJson,
      tiles: tilesJson,
      explorers: explorersJson,
      monsters: monstersJson,
      cards: cardsJson,
      discovery: discoveryJson,
      beast: beastJson,
      mapTemplates: mapTemplatesJson,
      objectives: objectivesJson,
      unlocks: unlocksJson,
      market: marketJson,
      shrines: shrinesJson,
      pet: petJson,
      structures: structuresJson,
      stances: stancesJson,
      gambles: gamblesJson,
      mapFeatures: mapFeaturesJson,
      modifiers: modifiersJson,
      hints: hintsJson,
      bossBook: bossBookJson,
      bosses: bossesJson,
      houseTemplates: houseTemplatesJson
    });
  }
  return cachedBundle;
}
