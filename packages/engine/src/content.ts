// Loads and validates all /content/*.json files.

import configJson from '../../../content/config.json' with { type: 'json' };
import biomesJson from '../../../content/biomes.json' with { type: 'json' };
import tilesJson from '../../../content/tiles.json' with { type: 'json' };
import explorersJson from '../../../content/explorers.json' with { type: 'json' };
import monstersJson from '../../../content/monsters.json' with { type: 'json' };
import cardsJson from '../../../content/cards.json' with { type: 'json' };
import discoveryJson from '../../../content/discovery.json' with { type: 'json' };
import beastJson from '../../../content/beast.json' with { type: 'json' };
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
      beast: beastJson
    });
  }
  return cachedBundle;
}
