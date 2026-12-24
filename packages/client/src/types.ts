// Client-side mirrors of server API payloads and player-projected GameView.

export interface ApiContent {
  config: {
    version: string;
    game: Record<string, any>;
    map: Record<string, any>;
    market: Record<string, any>;
  };
  characters: any[];
  activeCharacters: any[];
  cards: any[];
  items: any[];
  monsters: any[];
  biomes: any[];
  bossAbilities: any[];
  buildings: any[];
  locations: any[];
  spells: any[];
  events: any[];
  traitorAbilities: any[];
  campsiteUpgrades: any[];
}

export interface LobbyStatePayload {
  code: string;
  name: string;
  visibility: 'public' | 'private';
  maxPlayers: 3 | 4;
  hostPlayerId: string;
  status: 'lobby' | 'countdown' | 'playing' | 'ended';
  countdownSeconds: number;
  fireBrightness: number;
  players: Array<{
    id: string;
    name: string;
    characterId: string | null;
    ready: boolean;
    connected: boolean;
    isBot?: boolean;
  }>;
  chat: ChatMsg[];
}

export interface ChatMsg {
  id: string;
  senderId: string;
  senderName: string;
  text: string;
  timestamp: number;
  system?: boolean;
}

export interface ExitPathInfo {
  biome: string;
  locationId: string;
  distance: number;
  threat: 'Low' | 'Moderate' | 'High';
  revealed?: boolean;
}

export interface ProjectedTile {
  key: string;
  x: number;
  y: number;
  blockX: number;
  blockY: number;
  explored: boolean;
  biome: string;
  regionId?: string;
  surface?: string;
  transition?: 'road' | 'bridge' | 'shoreline' | 'frost_creep' | 'ash_border' | null;
  exitInfo?: ExitPathInfo | null;
  structureId?: string | null;
  structureType?: 'ruined_temple' | 'watch_tower' | 'gatehouse' | null;
  structureRole?: 'interior' | 'entrance' | null;
  structureName?: string | null;
  isCliff: boolean;
  isWall: boolean;
  isDangerousVisible: boolean;
  hasCrystal: boolean;
  hasRubble: boolean;
  hasLavaPatch: boolean;
  isBossTerritory: boolean;
  locationId: string | null;
  building: { id: string; buildingId: string; stage: 1 | 2 | 3; health: number; maxHealth: number; ownerId: string } | null;
  barrier: { id: string; roundsRemaining: number; ownerId: string } | null;
  droppedItems: Array<{ instanceId: string; itemId: string; usesRemaining: number | null }>;
}

export interface ProjectedPlayer {
  id: string;
  name: string;
  isBot?: boolean;
  characterId: string;
  position: { x: number; y: number };
  health: number;
  maxHealth: number;
  magic: number;
  maxMagic: number;
  arcs: number;
  baseSpeed?: number;
  speedModifier?: number;
  speed?: number;
  eliminated: boolean;
  disconnected: boolean;
  isWizard: boolean;
  visitedScriptorium: boolean;
  unlockedAbility: boolean;
  unlockProgress: number;
  items: Array<{ instanceId: string; itemId: string; usesRemaining: number | null; usedThisRound: boolean }>;
  handCount: number;
  hand: Array<{ instanceId: string; cardId: string; kind: 'action' | 'character' | 'spell'; reusable: boolean; alwaysInHand?: boolean }>;
  deckCount: number;
  spellCount: number | null;
  isTraitor: boolean;
  traitorRevealed: boolean;
  traitorBorderTint: boolean;
  traitorAbilityId: string | null;
  usedSignatureThisTurn: boolean;
  usedGeneralThisTurn: boolean;
  usedCardThisTurn?: boolean;
  marketOpenThisTurn?: boolean;
  freeMovesUsedThisTurn?: number;
  movesRemaining?: number | null;
  riposteActive: boolean;
  stealthRounds: number;
  defenseBonus: number;
  rootedTurns: number;
  frozenTurns: number;
}

export interface ProjectedGameView {
  seed: string;
  phase: 'active' | 'ended';
  outcome: 'none' | 'explorers_win' | 'traitor_win' | 'monsters_win';
  outcomeReason: string | null;
  round: number;
  turnOrder: string[];
  activePlayerId: string;
  viewerId: string;
  players: ProjectedPlayer[];
  tiles: ProjectedTile[];
  monsters: any[];
  boss: {
    name: string;
    bio: string;
    health: number;
    maxHealth: number;
    spawned: boolean;
    defeated: boolean;
    halfHealthTransformed: boolean;
    weakness: string;
    unlockedAbilities: Array<{ id: string; name: string; description: string }>;
    totalAbilities: number;
    journalHints: string[];
    position: { x: number; y: number } | null;
    plannedNextMove: { x: number; y: number } | null;
  };
  campsite: {
    health: number;
    maxHealth: number;
    destroyed: boolean;
    upgrades: string[];
    vaultItems: Array<{ instanceId: string; itemId: string; usesRemaining: number | null }>;
  };
  traitorAbilityPoolInPlay: string[];
  traitorSharedPowerActive: boolean;
  marketStock: Array<{ id: string; kind: 'card' | 'item' | 'spell' | 'event'; refId: string; price: number }>;
  pendingTrades: Array<{ id: string; fromPlayerId: string; toPlayerId: string; arcs: number; cardInstanceIds: string[] }>;
  pendingExplore: { blockX: number; blockY: number; biome: string; rerolled: boolean } | null;
  timers: {
    turnSecondsRemaining: number;
    tableIdleSecondsElapsed: number;
    paused: boolean;
    pauseReason: 'none' | 'table_idle' | 'player_disconnect';
  };
  secretPeekResults: Array<{ targetPlayerId: string; cardId: string; round: number }>;
  log: Array<{ seq: number; round: number; type: string; message: string; actorId?: string; data?: Record<string, unknown> }>;
  summary: {
    outcome: string;
    outcomeReason: string | null;
    roundsPlayed: number;
    mvpPlayerId: string | null;
    players: Array<{
      id: string;
      name: string;
      characterId: string;
      eliminated: boolean;
      wasTraitor: boolean;
      wasWizard: boolean;
      stats: {
        damageDealt: number;
        damageTaken: number;
        buildingsBuilt: number;
        arcsEarned: number;
        cardsPlayed: number;
        itemsUsed: number;
        turnsTaken: number;
      };
    }>;
  } | null;
}

export type ToolMode =
  | { kind: 'move' }
  | { kind: 'explore' }
  | { kind: 'attack'; itemInstanceId?: string }
  | { kind: 'signature' }
  | { kind: 'build'; buildingId: string }
  | { kind: 'card'; cardInstanceId: string; cardId: string }
  | { kind: 'spell'; spellId: string }
  | { kind: 'sabotage' };
