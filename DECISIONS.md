# Hollowhearth Launch Build Decisions

## Architecture & Deployment
- Pure TypeScript rules engine in `packages/engine` with zero Phaser imports and build-time `/content/*.json` schema validation (`npm run validate:content`).
- Local rules execution in browser (`packages/client`) served on Cloud Run via zero-dependency Node 22 static server (`server.mjs`) and multi-stage `Dockerfile` (legacy `packages/server`, traitor/building/old-card content removed).
- Projection and isometric depth sorting isolated in `packages/client/src/projection.ts` so camera rotation can be added later without refactoring rendering or rules.

## Rules Defaults (Where Unspecified)
1. **Snare Arrow (Corin, 1 Arc, Reusable):** Targets an enemy in straight-line Bow Shot line of sight (range 3, or 4 from high ground; +1 with Long Bow) and applies `-1` Speed on its next movement phase (preventing a 1-step monster or Beast move on that turn).
2. **Passive Earned Cards (`Swift Boots`, `Sharpened Edge`, `Warm Cloak`, `Lucky Coin`, `Long Bow`, `Herbal Pouch`):** Acquired into the explorer's 4-card earned pool and draw pile (no duplicates, 5th earned discovery converts to `+2 Arcs`). Their passive bonus activates immediately upon discovery, and playing one from hand for `0` Arcs cycles it to discard and draws 1 replacement card.
3. **Basic Attack:** Always available in hand, tagged `FREE ATTACK`, costs `0` Arcs, deals 1 damage to an adjacent target once per turn.
4. **Hunter's Mark (Kestrel, 1 Arc, Reusable):** Grants `+2` damage to Kestrel's next Bow Shot played this turn; cleared at end of turn if unused.
5. **Iron Stance (Dorvan, 1 Arc, Reusable):** Grants `3` Shield and push immunity until the start of Dorvan's next turn.
6. **Card Hand & Hover Behavior:** Hand fan displays up to 6 cards cleanly with art visible; hovering or selecting a card lifts and expands full text. Selecting highlights valid targets; clicking the card again, clicking empty space, or pressing Escape cancels without spending Arcs.
7. **Locked Assets:** Pre-change campfire lobby layout, background, logo, room code pill, 6 explorer portraits (`*_card.jpg`), 6 explorer sprites (`*.png`), and per-character glow colors are preserved verbatim from git `HEAD`.
