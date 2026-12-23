# Hollowhearth

**Hollowhearth** is a real-time online survival boardgame for 3–4 players in a desktop web browser. Explorers gather at a campfire in the Hollow, push outward block by block across five distinct biomes, build defenses, unlock spells and abilities, and hunt a procedurally constructed Boss — while watching for a hidden Traitor in 4-player games.

## Project Structure

- `/content` — All data-driven game content in JSON (`config.json`, `characters.json`, `cards.json`, `items.json`, `monsters.json`, `biomes.json`, `boss-parts.json`, `boss-abilities.json`, `buildings.json`, `locations.json`, `spells.json`, `events.json`, `traitor-abilities.json`, `campsite-upgrades.json`). No content is hardcoded in game logic.
- `/packages/engine` — Pure TypeScript rules engine (zero rendering or networking imports): seeded RNG, map & isometric math, cards/items/trading/events, 6 active characters (+ 2 reserve definitions), small monsters & procedural boss, buildings & campsite upgrades, traitor & wizard roles, pure turn/idle/disconnect timers, player-scoped state projection, and a deterministic bot simulator.
- `/packages/server` — Authoritative Node.js + Express + Socket.IO server: private/public rooms (3–4 players), campfire lobby, real-time intent validation, per-player secret-safe state sync, timers, disconnect pause & reconnect, chat, spectators, and rematch.
- `/packages/client` — Desktop web client built with Vite, TypeScript, Phaser 3 (isometric board, camera follow/pan, biome palettes, tile slide-in, ghost previews, combat FX), and HTML/CSS overlays (campfire lobby, card fan with drag-to-map, HUD, Hunter Overview, secret Traitor panel & border tint, Settings with color-blind mode, Victory summary).

## Quick Start

```bash
npm install
npm run build
npm test
npm run test:sim
```

### Run Locally

1. Start the authoritative server (serves API, Socket.IO, and the built client on `http://localhost:3001`):
   ```bash
   npm start
   ```
2. Or run server + Vite dev server separately for hot reload:
   ```bash
   npm run dev:server
   npm run dev:client
   ```

## Milestone Status (Build Spec v0.1)

- **M1–M7 (Pure Rules Engine & Simulation):** Complete and verified (14 automated test suites covering all 12 Section 27 scenarios + 1,000-game seeded bot simulation with 0 crashes and 0 stalls).
- **M8 (Multiplayer Server):** Complete and verified via Socket.IO integration tests.
- **M9 (Phaser 3 Isometric Board & HUD):** Complete and builds cleanly.
- **M10 (Guided Tutorial, Loading Screen Tips/Lore, Art/Audio Polish):** Ready for next iteration alongside designer art/audio assets and open `[TBD]` decisions.
