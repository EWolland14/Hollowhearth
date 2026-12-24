# Hollowhearth Decisions Log

This document records all product, rules, balance, and launch-scope decisions made while implementing the Hollowhearth Fix Plan (Version 2).

## Priority 0: Simplified Card-Only Core & Purposeful Opening Moves

- **Date:** 2026-12-23
- **Resources:** Magic is removed from the launch build. Explorers track **Health**, **Arcs**, and **Speed** only. All cards and Wizard spells cost Arcs only.
- **Damage Types:** Consolidated from 7 to **3**: `physical` (covers Blade, Blunt, and Pierce), `fire`, and `arcane`.
- **Card-Only Turn Structure:**
  - Movement is free within a character's `Speed` along cardinal grid edges (no diagonal moves, zero arc cost, zero card play spent).
  - Every other action is a **Card**. Each turn, the active player may play **1 card** from hand.
  - **Basic Attack** is an always-available `0`-arc card pinned in every explorer's hand that never leaves hand and never gets discarded.
  - Hand starts with **3 cards** (`Basic Attack` + 2 drawn from the character's fixed 8-card deck). At the start of each turn, the active player automatically draws 1 card (up to hand limit 6; if full, the extra card is discarded with a `"Hand full."` toast).
  - Used non-basic cards go to the discard pile and reshuffle when the deck is empty.
  - Separate Signature Action button, Draw button, and radial Act menu are removed from the HUD. Each explorer's signature ability is now a card in their fixed 8-card deck.
- **Launch Explorer Roster (4):**
  1. `Aldric Goldvane` (Health 12, Speed 2, Physical 1 melee, Signature Card: `Holy Bulwark`)
  2. `Kestrel Ravenshade` (Health 8, Speed 4, Physical 1 melee, Signature Card: `Silent Step`)
  3. `Seraphine Bladewind` (Health 9, Speed 3, Physical 1 melee x2 via Whirlwind Blades, Signature Card: `Riposte`)
  4. `Dorvan Stonefist` (Health 12, Speed 2, Physical 1 melee, Signature Card: `Stone Strike`)
  - *Held for Later:* `Brenna Emberleaf`, `Corin Thornwood`, `Ysolda Oakbrand`, `Gideon Ashveil`.
- **Fixed 8-Card Character Decks (No Open Starter Pool):**
  - Every launch character's deck has 8 cards: their Signature Card (1), their 2 Exclusive Cards (2), `Explore` (1 arc), `Market Visit` (0 arcs), `Barricade` (2 arcs), `Lookout` (2 arcs), and `Hearth Turret` (3 arcs), plus always-in-hand `Basic Attack` (0 arcs).
- **Launch Biomes (3):** `Frozen Span`, `Sunken Ruins`, and `Lava Depths` (plus central `Campsite`). `Overgrown Terraces` and `Desert Sands` are moved to `DESIGN_LATER.md`.
- **Launch Monsters (6 + Fallen, Fixed Stats, No Growth):**
  - `Frozen Span`: `Frost Wolf` (3 HP, 1 ATK, weak Fire), `Glacier Brute` (6 HP, 2 ATK, weak Fire)
  - `Sunken Ruins`: `Ruin Sentry` (4 HP, 1 ATK, weak Arcane), `Drowned Knight` (6 HP, 2 ATK, weak Arcane)
  - `Lava Depths`: `Ember Imp` (3 HP, 1 ATK, weak Physical), `Ashen Golem` (6 HP, 2 ATK, weak Arcane, immune Fire)
  - `Fallen` (eliminated explorer): 2 HP, 1 ATK, weak Fire
  - Monster stat growth is completely removed from launch.
- **Launch Locations (3):**
  - `Healing Shrine` (automatic `+2 HP` heal at start of turn when standing on it, once per round).
  - `Market` (opened by playing the `0`-arc `Market Visit` card; sells **Items only**).
  - `Scriptorium` (automatic visit on entry/start of turn; single visit unlocks the **Wizard** role and adds the 3 launch spells to deck — no Arcane Tome combo required).
  - *Removed from launch:* `Watchtower` and `Crystal Mine`. Crystal decor tiles remain passive `+2 Arc` pickups.
- **Launch Buildings (3, 2 Upgrade Stages):** `Barricade`, `Lookout`, `Hearth Turret` (each capped at Stage 2; biome-specific buildings moved to `DESIGN_LATER.md`).
- **Launch Spells (3, Arc Cost Only):** `Ember Bolt` (2 arcs, Fire 3, range 2), `Frostward` (2 arcs, +2 defense for 1 round, range 1), `Arcane Pulse` (3 arcs, Arcane 2 AoE, range 1).
- **Launch Events (3, Round End):** `Storm Front` (small monsters move 1 tile toward nearest explorer), `Lucky Find` (each explorer draws 1 open item), `Hearth Warmth` (explorers on Campsite restore 1 HP and gain 1 Arc).
- **Fixed Boss Templates (3, 2 Abilities, No Healing):**
  - Chosen from 3 fixed templates (`Cindermaw, the Ash Tyrant`, `Glacierhorn, the Pale Colossus`, `Hollowbound, the Ruin Warden`).
  - Unlocks Ability 1 on spawn (Round 10 or Boss Territory entry) and Ability 2 + weakness shift at half health. Soul Drain healing mechanic removed.
- **Traitor Powers (2):** `Stealing` and `Sabotage` only (`Stealth` and `Seeing a Card` deferred to `DESIGN_LATER.md`). Unmask costs 2 arcs on same tile; wrong accusation deals 2 damage; max 1 discovery per game.
- **Purposeful Opening Moves (3 Marked Campsite Exits):**
  - The Campsite is enclosed by cliff walls except for **3 cardinal worn stone roads**:
    1. **West Exit -> Frozen Span -> Healing Shrine** (`2` tiles from exit, Threat: `Low`).
    2. **East Exit -> Sunken Ruins -> Market** (`3` tiles from exit, Threat: `Moderate`).
    3. **South Exit -> Lava Depths -> Scriptorium** (`4` tiles from exit, Threat: `High`).
  - Hovering any exit road shows Biome, Destination Location, Distance in tiles, and Threat level (without naming monsters or the Boss).
  - Each explorer's first step onto an exit road awakens that biome's starter threat path.
- **End-of-Game Summary (Priority 0):** Shows **Damage Dealt**, **Damage Taken**, and **Most Valuable Hunter** (highest damage dealt). Draw state and point scores removed.

## 6. Priority 0 Balance Simulation & Tuning Results

Verified across 2,000 seeded deterministic games (`1,000` 4-player games + `1,000` 3-player games) under the card-only core and 3-exit campsite map:

- **Tuned Boss Health:** Raised `bossBaseHealth` from `26` to **`29`** (`bossMinHealth: 24`, `bossMaxHealth: 36`) in `content/config.json`.
- **Map & Movement Bug Fixes Found by Simulation:**
  - Made `Hearth Gatehouse` (`(2,0)` and `(3,0)`) a double-arched pass-through entrance and enforced symmetric structure doorway rules (cannot exit through solid interior walls).
  - Enforced strictly cardinal adjacency in `isAdjacentToExplored` and `handleExplore` so players can never step diagonally onto isolated unexplored islands.
- **Turn 1 Opening Hand & Draw Symmetry:** Players are dealt 3 starting cards (`Basic Attack` + 2 deck cards) and automatically draw 1 card at the start of Turn 1 (4 cards on Turn 1, hand limit 6 with `"Hand full."` toast on overflow).
- **Verified 4-Player Metrics (1,000 seeded games):**
  - Crashes: `0` | Stalls: `0` | Avg Rounds: `16.22`
  - Explorer Win Rate (with Traitor): **`51.0%`** (Target: `40–55%`)
  - Max Consecutive Unplayable Turns: **`0`** (Target: `<= 5`)
  - Avg Arcs Earned / Spent per Round: `4.67` / `3.62`
  - Varied First Exits Chosen: **`87.1%`** (Target: `>= 60%`)
- **Verified 3-Player Metrics (1,000 seeded games):**
  - Crashes: `0` | Stalls: `0` | Avg Rounds: `16.75`
  - Explorer Win Rate: **`58.6%`** (Target: `50–65%`)
  - Max Consecutive Unplayable Turns: **`0`** (Target: `<= 5`)
  - Avg Arcs Earned / Spent per Round: `3.58` / `2.79`
  - Varied First Exits Chosen: **`68.6%`** (Target: `>= 60%`)
