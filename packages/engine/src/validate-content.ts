// Build-time content validation script: validates every /content/*.json file against schemas and exits 1 on failure.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateAndBuildContent } from './schema.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const contentDir = path.resolve(here, '../../../content');

function readJson(relPath: string): unknown {
  const fullPath = path.join(contentDir, relPath);
  if (!fs.existsSync(fullPath)) {
    throw new Error(`Missing required content file: ${fullPath}`);
  }
  return JSON.parse(fs.readFileSync(fullPath, 'utf8'));
}

try {
  const bundle = validateAndBuildContent({
    config: readJson('config.json'),
    biomes: readJson('biomes.json'),
    tiles: readJson('tiles.json'),
    explorers: readJson('explorers.json'),
    monsters: readJson('monsters.json'),
    cards: readJson('cards.json'),
    discovery: readJson('discovery.json'),
    beast: readJson('beast.json'),
    mapTemplates: readJson('maps/templates.json'),
    objectives: readJson('objectives.json'),
    unlocks: readJson('unlocks.json'),
    market: readJson('market.json'),
    shrines: readJson('shrines.json'),
    pet: readJson('pet.json'),
    structures: readJson('structures.json'),
    stances: readJson('stances.json'),
    gambles: readJson('gambles.json'),
    mapFeatures: readJson('map_features.json'),
    modifiers: readJson('modifiers.json'),
    hints: readJson('hints.json'),
    bossBook: readJson('boss_book.json'),
    bosses: readJson('bosses.json'),
    houseTemplates: readJson('maps/house_templates.json')
  });
  let templateCount = 0;
  for (const list of bundle.mapTemplates.values()) templateCount += list.length;
  console.log(
    `[validate:content] OK - ${bundle.lists.biomes.length} biomes, ${templateCount} map templates, ${bundle.lists.explorers.length} explorers, ${bundle.lists.monsters.length} monsters, ${bundle.lists.cards.length} cards (${bundle.lists.reusableCards.length} reusable, ${bundle.lists.earnedCards.length} earned), ${bundle.lists.objectives.length} objectives, ${bundle.lists.unlocks.length} unlocks, ${bundle.lists.marketItems.length} market items, ${bundle.lists.shrineChoices.length} shrine choices, ${bundle.lists.stances.length} stances, ${bundle.lists.modifiers.length} modifiers, ${bundle.bosses.bossList.length} bosses, ${bundle.bossBook.pages.length} book pages, beast="${bundle.beast.name}".`
  );
} catch (err) {
  console.error('[validate:content] FAILED:', err instanceof Error ? err.message : String(err));
  process.exit(1);
}
