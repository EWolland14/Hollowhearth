// Hollowhearth Client:
// - Start Screen (Single Player default with all 6 explorers + Private Multiplayer)
// - Exact Pre-Change Campfire Lobby for Private Multiplayer (1-6 players, room code)
// - 12x12 Template Isometric Board with 4-step 90-degree rotation (Q/E), Move Cost tooltip & remaining Speed,
//   Monster Intent arrows & targeting labels, Noise ring, Formation +1, Beast Intro & Phases,
//   Round Objectives, Run Score formula + localStorage Best Score & Unlocks.

import Phaser from 'phaser';
import {
  activateWatchtower,
  adoptPetAtDen,
  basicStrike,
  buyMarketItem,
  chooseRelicCard,
  chooseStance,
  computeRunScore,
  computeWinUnlock,
  coordKey,
  createGame,
  endTurn,
  equipEarnedCard,
  getActiveExplorer,
  getCardUpgradeBonus,
  getLairCompassDirection,
  getReachableTiles,
  getValidCardTargets,
  loadContent,
  manhattanDistance,
  moveExplorerAlongPath,
  playCard,
  predictBossRound1Route,
  restExplorer,
  sameCoord,
  scoutTile,
  selectRetryHint,
  selectStartTile,
  setScoutTarget,
  traceStraightRangedLine,
  unequipGearSlot,
  upgradeCardAtMarket,
  useAltar,
  useHealingSpring,
  useShrine,
  useWell,
  type ActionTarget,
  type CardDef,
  type ContentBundle,
  type Coord,
  type ExplorerCarryOver,
  type ExplorerDef,
  type ExplorerState,
  type GambleOptionDef,
  type GameEvent,
  type GameState,
  type GearSlot,
  type StanceId,
  type UnlockDef
} from '@hollowhearth/engine';
import { IsometricBoardScene, type BoardInteractionMode, type HoverPayload } from './boardScene.js';
import { getCardArtPath } from './cardArt.js';
import { SoundManager } from './sound.js';
import './styles.css';

type Screen = 'start' | 'char_select' | 'lobby' | 'game';

const STORAGE_BEST_SCORE_KEY = 'hollowhearth_best_score_v1';
const STORAGE_UNLOCKS_KEY = 'hollowhearth_unlocks_v1';

interface RoomPlayer {
  id: string;
  name: string;
  explorerId: string;
  ready: boolean;
  connected: boolean;
  isHost: boolean;
}

interface RoomSnapshot {
  code: string;
  mode: 'coop' | 'race';
  status: 'lobby' | 'playing';
  hostPlayerId: string;
  maxPlayers: number;
  players: RoomPlayer[];
  pausedByDisconnect: boolean;
  disconnectedPlayerName: string | null;
  gameState: GameState | null;
  lastEvents: GameEvent[];
}

interface DisplayCardItem {
  key: string;
  cardId: string;
  instanceId: string | null;
  name: string;
  category: 'free' | 'reusable' | 'earned';
  arcCost: number;
  upgraded?: boolean;
  description: string;
  stats: Array<{ icon: 'sword' | 'range' | 'shield' | 'heal' | 'draw' | 'speed' | 'monument'; label: string }>;
  tag: string;
  disabled: boolean;
  unaffordable: boolean;
  disabledReason?: string;
}

function readBestScore(): number {
  try {
    const raw = window.localStorage.getItem(STORAGE_BEST_SCORE_KEY);
    if (!raw) return 0;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0;
  } catch {
    return 0;
  }
}

function writeBestScore(score: number): void {
  try {
    window.localStorage.setItem(STORAGE_BEST_SCORE_KEY, String(Math.max(0, Math.floor(score))));
  } catch {
    // Storage unavailable or blocked
  }
}

function readUnlockedIds(): string[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_UNLOCKS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function writeUnlockedIds(ids: string[]): void {
  try {
    window.localStorage.setItem(STORAGE_UNLOCKS_KEY, JSON.stringify(Array.from(new Set(ids))));
  } catch {
    // Storage unavailable or blocked
  }
}

function generateRunSeed(): string {
  const num = Math.floor(100000 + Math.random() * 899999);
  return `hh-${num}`;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function iconHeart(cls = 'stat-icon hp'): string {
  return `<svg class="${cls}" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 14s-5.8-3.5-5.8-7.7C2.2 4 3.9 2.4 5.9 2.4c1.2 0 2.1.6 2.1 1.5 0-.9.9-1.5 2.1-1.5 2 0 3.7 1.6 3.7 3.9C13.8 10.5 8 14 8 14z"/></svg>`;
}

function iconBoot(cls = 'stat-icon spd'): string {
  return `<svg class="${cls}" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M5.2 2h4.2l-.7 5.5 3.6 1.5c.7.3 1.2 1 1.2 1.8V13H2.8v-1.8l1.6-2.8L5.2 2zm-2.4 11.8h10.7V15H2.8v-1.2z"/></svg>`;
}

function iconArcCoin(cls = 'stat-icon arcs'): string {
  return `<svg class="${cls}" viewBox="0 0 16 16" fill="none" aria-hidden="true"><circle cx="8" cy="8" r="6.5" fill="#d9a848" stroke="#f6dc92" stroke-width="1.2"/><circle cx="8" cy="8" r="4" stroke="#6c4914" stroke-width="1"/><path d="M8 5.2l1.6 2.8L8 10.8 6.4 8 8 5.2z" fill="#fff2c4"/></svg>`;
}

function iconStatMini(kind: DisplayCardItem['stats'][number]['icon']): string {
  switch (kind) {
    case 'sword':
      return `<svg width="11" height="11" viewBox="0 0 16 16" fill="#e6b08a"><path d="M13.5 1.5L14.5 2.5 6.8 10.2 8.4 11.8 7.2 13 5.2 11 2.7 13.5 1.5 12.3 4 9.8 2 7.8 3.2 6.6 4.8 8.2z"/></svg>`;
    case 'range':
      return `<svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="#9ecae6" stroke-width="1.5"><circle cx="8" cy="8" r="5"/><path d="M8 1.5v3M8 11.5v3M1.5 8h3M11.5 8h3"/></svg>`;
    case 'shield':
      return `<svg width="11" height="11" viewBox="0 0 16 16" fill="#89b7df"><path d="M8 1.5L13.5 3.8v4.1c0 3.3-2.3 5.7-5.5 6.8C4.8 13.6 2.5 11.2 2.5 7.9V3.8L8 1.5z"/></svg>`;
    case 'heal':
      return `<svg width="11" height="11" viewBox="0 0 16 16" fill="#86cf7e"><path d="M6.4 2.5h3.2v3.9h3.9v3.2H9.6v3.9H6.4V9.6H2.5V6.4h3.9V2.5z"/></svg>`;
    case 'draw':
      return `<svg width="11" height="11" viewBox="0 0 16 16" fill="#dec58a"><rect x="3" y="3.5" width="7" height="10" rx="1.2" opacity="0.6"/><rect x="6" y="2" width="7" height="10" rx="1.2"/></svg>`;
    case 'speed':
      return iconBoot('stat-icon spd');
    case 'monument':
      return `<svg width="11" height="11" viewBox="0 0 16 16" fill="#d9c89f"><path d="M8 1.5l2.5 3.5v7.5H5.5V5L8 1.5zM3.5 13.5h9V15h-9z"/></svg>`;
  }
}

/** Approved illustrated card art (kept verbatim) + matching-style art for unlockable Hearth Lantern. */
function renderCardArtSvg(cardId: string): string {
  switch (cardId) {
    case 'basic_strike':
    case 'basic_attack':
      return `<svg viewBox="0 0 140 72" xmlns="http://www.w3.org/2000/svg">
        <defs><linearGradient id="bg-ba" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#1f2735"/><stop offset="100%" stop-color="#0f131b"/></linearGradient></defs>
        <rect width="140" height="72" fill="url(#bg-ba)"/>
        <path d="M22 58 Q72 8 118 22" stroke="#9eb8d0" stroke-width="5" fill="none" stroke-linecap="round" opacity="0.35"/>
        <path d="M36 58 L98 16 L108 14 L103 24 L42 62 Z" fill="#d5dce5" stroke="#2c3442" stroke-width="2"/>
        <path d="M40 50 L54 64" stroke="#b98a44" stroke-width="5" stroke-linecap="round"/>
        <circle cx="105" cy="18" r="4" fill="#f7e2a8"/>
      </svg>`;
    case 'heavy_strike':
      return `<svg viewBox="0 0 140 72" xmlns="http://www.w3.org/2000/svg">
        <defs><radialGradient id="bg-hs" cx="55%" cy="45%" r="65%"><stop offset="0%" stop-color="#5d2418"/><stop offset="100%" stop-color="#19100e"/></radialGradient></defs>
        <rect width="140" height="72" fill="url(#bg-hs)"/>
        <path d="M18 52 Q68 4 122 44" stroke="#f09b4b" stroke-width="7" fill="none" stroke-linecap="round" opacity="0.5"/>
        <path d="M28 60 L92 14 L112 20 L48 64 Z" fill="#e5d7c4" stroke="#2f1812" stroke-width="2.5"/>
        <path d="M90 12 L114 26 L104 42 L80 28 Z" fill="#c79546" stroke="#2c170f" stroke-width="2"/>
        <path d="M104 38 L122 52 M112 26 L130 30 M96 46 L106 62" stroke="#ffd27d" stroke-width="2.2" stroke-linecap="round"/>
      </svg>`;
    case 'bow_shot':
      return `<svg viewBox="0 0 140 72" xmlns="http://www.w3.org/2000/svg">
        <defs><linearGradient id="bg-bs" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#193038"/><stop offset="100%" stop-color="#0d171c"/></linearGradient></defs>
        <rect width="140" height="72" fill="url(#bg-bs)"/>
        <path d="M36 10 Q72 36 36 62" stroke="#b9874c" stroke-width="5" fill="none" stroke-linecap="round"/>
        <line x1="36" y1="12" x2="36" y2="60" stroke="#d8cdb8" stroke-width="1.5"/>
        <line x1="30" y1="36" x2="118" y2="36" stroke="#e9ddc6" stroke-width="2.6"/>
        <polygon points="124,36 112,30 114,36 112,42" fill="#88d8d0"/>
        <path d="M24 31 L34 36 L24 41" fill="none" stroke="#c89f52" stroke-width="2"/>
      </svg>`;
    case 'shield':
      return `<svg viewBox="0 0 140 72" xmlns="http://www.w3.org/2000/svg">
        <defs><radialGradient id="bg-sh" cx="50%" cy="48%" r="60%"><stop offset="0%" stop-color="#27405d"/><stop offset="100%" stop-color="#111926"/></radialGradient></defs>
        <rect width="140" height="72" fill="url(#bg-sh)"/>
        <path d="M70 10 L102 20 V38 C102 52 88 61 70 66 C52 61 38 52 38 38 V20 Z" fill="#5e7f9f" stroke="#e4bf6c" stroke-width="3"/>
        <path d="M70 16 L94 24 V38 C94 48 84 55 70 59 Z" fill="#476685"/>
        <path d="M70 22 V52 M56 35 H84" stroke="#f0d592" stroke-width="3" stroke-linecap="round"/>
      </svg>`;
    case 'heal':
      return `<svg viewBox="0 0 140 72" xmlns="http://www.w3.org/2000/svg">
        <defs><radialGradient id="bg-hl" cx="50%" cy="50%" r="62%"><stop offset="0%" stop-color="#284c35"/><stop offset="100%" stop-color="#101d15"/></radialGradient></defs>
        <rect width="140" height="72" fill="url(#bg-hl)"/>
        <circle cx="70" cy="36" r="24" fill="none" stroke="#85cf79" stroke-width="2" opacity="0.5"/>
        <path d="M62 18 H78 V30 H90 V42 H78 V54 H62 V42 H50 V30 H62 Z" fill="#a8e296" stroke="#244028" stroke-width="2"/>
        <path d="M40 54 Q52 40 62 46 M100 54 Q88 40 78 46" stroke="#6bb463" stroke-width="2.5" fill="none" stroke-linecap="round"/>
      </svg>`;
    case 'rally':
      return `<svg viewBox="0 0 140 72" xmlns="http://www.w3.org/2000/svg">
        <defs><linearGradient id="bg-rl" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#48361f"/><stop offset="100%" stop-color="#18120c"/></linearGradient></defs>
        <rect width="140" height="72" fill="url(#bg-rl)"/>
        <line x1="46" y1="10" x2="46" y2="64" stroke="#d8bc7e" stroke-width="3"/>
        <path d="M48 14 L104 22 L92 34 L104 46 L48 44 Z" fill="#b74a34" stroke="#e5c172" stroke-width="2"/>
        <polygon points="72,22 76,30 72,38 68,30" fill="#f3d68b"/>
      </svg>`;
    case 'speed_tonic':
      return `<svg viewBox="0 0 140 72" xmlns="http://www.w3.org/2000/svg">
        <defs><radialGradient id="bg-st" cx="50%" cy="55%" r="60%"><stop offset="0%" stop-color="#1c494a"/><stop offset="100%" stop-color="#0d1b1d"/></radialGradient></defs>
        <rect width="140" height="72" fill="url(#bg-st)"/>
        <path d="M24 28 H44 M18 40 H40 M96 28 H118 M100 42 H122" stroke="#5dd8cc" stroke-width="2" stroke-linecap="round" opacity="0.55"/>
        <rect x="64" y="10" width="12" height="9" rx="2" fill="#b7894c"/>
        <path d="M62 19 H78 L76 28 L90 48 C92 55 86 62 70 62 C54 62 48 55 50 48 L64 28 Z" fill="#2e8e8b" stroke="#c5ebe6" stroke-width="2"/>
        <path d="M55 48 Q70 43 85 48 C86 54 81 58 70 58 C59 58 54 54 55 48 Z" fill="#6ce6d8"/>
      </svg>`;
    case 'build_monument':
      return `<svg viewBox="0 0 140 72" xmlns="http://www.w3.org/2000/svg">
        <defs><radialGradient id="bg-bm" cx="50%" cy="46%" r="62%"><stop offset="0%" stop-color="#483a24"/><stop offset="100%" stop-color="#171411"/></radialGradient></defs>
        <rect width="140" height="72" fill="url(#bg-bm)"/>
        <ellipse cx="70" cy="58" rx="34" ry="8" fill="#5b574d" stroke="#c89f52" stroke-width="1.5"/>
        <polygon points="70,8 82,22 80,56 60,56 58,22" fill="#cbc4b2" stroke="#2f2c26" stroke-width="2"/>
        <polygon points="70,8 82,22 80,56 70,56" fill="#9c9482"/>
        <path d="M70 24 V44 M64 33 L70 28 L76 33" stroke="#e9c675" stroke-width="2" fill="none"/>
      </svg>`;
    case 'shield_bash':
      return `<svg viewBox="0 0 140 72" xmlns="http://www.w3.org/2000/svg">
        <defs><radialGradient id="bg-sb" cx="52%" cy="48%" r="60%"><stop offset="0%" stop-color="#5d451b"/><stop offset="100%" stop-color="#1a140d"/></radialGradient></defs>
        <rect width="140" height="72" fill="url(#bg-sb)"/>
        <path d="M22 36 H46 M18 24 H40 M18 48 H40" stroke="#f0ca72" stroke-width="2.5" stroke-linecap="round" opacity="0.65"/>
        <path d="M76 10 L108 20 V38 C108 52 94 60 76 64 C58 60 44 52 44 38 V20 Z" fill="#d4a84f" stroke="#fff0c2" stroke-width="2.5"/>
        <path d="M76 18 L98 25 V38 C98 47 88 54 76 57 Z" fill="#9b7329"/>
        <polygon points="76,24 83,36 76,48 69,36" fill="#fff3c9"/>
      </svg>`;
    case 'quick_step':
      return `<svg viewBox="0 0 140 72" xmlns="http://www.w3.org/2000/svg">
        <rect width="140" height="72" fill="#13252a"/>
        <path d="M20 48 Q64 16 116 32" stroke="#53d6c8" stroke-width="4" fill="none" stroke-linecap="round"/>
        <path d="M28 56 Q72 28 122 44" stroke="#2c8f87" stroke-width="3" fill="none" stroke-linecap="round"/>
        <polygon points="104,24 122,33 102,40" fill="#9bf2e8"/>
      </svg>`;
    case 'twin_strike':
      return `<svg viewBox="0 0 140 72" xmlns="http://www.w3.org/2000/svg">
        <rect width="140" height="72" fill="#2b1721"/>
        <path d="M26 56 L106 16" stroke="#f09bb4" stroke-width="5" stroke-linecap="round"/>
        <path d="M36 60 L116 20" stroke="#e5dce2" stroke-width="3" stroke-linecap="round"/>
        <path d="M30 18 L112 56" stroke="#d96b8a" stroke-width="4" stroke-linecap="round" opacity="0.8"/>
      </svg>`;
    case 'mend':
      return `<svg viewBox="0 0 140 72" xmlns="http://www.w3.org/2000/svg">
        <rect width="140" height="72" fill="#172b1c"/>
        <circle cx="70" cy="36" r="20" fill="#3a7545" stroke="#9be28d" stroke-width="2.5"/>
        <path d="M70 20 C60 30 60 44 70 52 C80 44 80 30 70 20 Z" fill="#c7f2b8"/>
      </svg>`;
    case 'piercing_shot':
      return `<svg viewBox="0 0 140 72" xmlns="http://www.w3.org/2000/svg">
        <rect width="140" height="72" fill="#1c2718"/>
        <line x1="16" y1="36" x2="124" y2="36" stroke="#b9dc78" stroke-width="3.5"/>
        <polygon points="128,36 112,27 116,36 112,45" fill="#e9f6b8"/>
        <circle cx="84" cy="36" r="14" fill="none" stroke="#98b856" stroke-width="2" stroke-dasharray="4 3"/>
      </svg>`;
    case 'holy_ward':
      return `<svg viewBox="0 0 140 72" xmlns="http://www.w3.org/2000/svg">
        <defs><radialGradient id="bg-hw" cx="50%" cy="42%" r="62%"><stop offset="0%" stop-color="#3c4c7a"/><stop offset="100%" stop-color="#121728"/></radialGradient></defs>
        <rect width="140" height="72" fill="url(#bg-hw)"/>
        <circle cx="70" cy="36" r="26" fill="none" stroke="#f5d580" stroke-width="2.2" opacity="0.72"/>
        <path d="M70 11 L96 20 V38 C96 50 84 58 70 62 C56 58 44 50 44 38 V20 Z" fill="#2d5ea8" stroke="#f6dd96" stroke-width="2.5"/>
        <path d="M70 22 V48 M59 34 H81" stroke="#fff2c8" stroke-width="3.5" stroke-linecap="round"/>
      </svg>`;
    case 'hunters_mark':
      return `<svg viewBox="0 0 140 72" xmlns="http://www.w3.org/2000/svg">
        <defs><radialGradient id="bg-hm" cx="50%" cy="50%" r="60%"><stop offset="0%" stop-color="#19444a"/><stop offset="100%" stop-color="#0d181c"/></radialGradient></defs>
        <rect width="140" height="72" fill="url(#bg-hm)"/>
        <circle cx="70" cy="36" r="22" fill="none" stroke="#4fd1c5" stroke-width="2.6"/>
        <circle cx="70" cy="36" r="11" fill="none" stroke="#f2c96b" stroke-width="2"/>
        <path d="M70 8 V22 M70 50 V64 M42 36 H56 M84 36 H98" stroke="#9ff3ea" stroke-width="2.4" stroke-linecap="round"/>
        <circle cx="70" cy="36" r="4" fill="#f5d98a"/>
      </svg>`;
    case 'whirlwind_blades':
      return `<svg viewBox="0 0 140 72" xmlns="http://www.w3.org/2000/svg">
        <defs><radialGradient id="bg-wb" cx="50%" cy="50%" r="60%"><stop offset="0%" stop-color="#353e56"/><stop offset="100%" stop-color="#12151f"/></radialGradient></defs>
        <rect width="140" height="72" fill="url(#bg-wb)"/>
        <ellipse cx="70" cy="38" rx="46" ry="18" fill="none" stroke="#d9e4f2" stroke-width="3.2" stroke-dasharray="32 10"/>
        <path d="M24 38 Q70 12 116 34" stroke="#f0d388" stroke-width="2.5" fill="none" stroke-linecap="round"/>
        <path d="M36 52 L98 20 L108 18 L102 28 L42 56 Z" fill="#e1e8f0" stroke="#222a38" stroke-width="2"/>
      </svg>`;
    case 'natures_grace':
      return `<svg viewBox="0 0 140 72" xmlns="http://www.w3.org/2000/svg">
        <defs><radialGradient id="bg-ng" cx="50%" cy="46%" r="62%"><stop offset="0%" stop-color="#22523a"/><stop offset="100%" stop-color="#0e1d16"/></radialGradient></defs>
        <rect width="140" height="72" fill="url(#bg-ng)"/>
        <path d="M70 58 C46 50 40 28 70 12 C100 28 94 50 70 58 Z" fill="#46965d" stroke="#b6f0b0" stroke-width="2.2"/>
        <path d="M70 16 V56 M70 30 L56 38 M70 38 L84 46" stroke="#dffad8" stroke-width="2" stroke-linecap="round"/>
        <circle cx="52" cy="22" r="2.5" fill="#f3dc92"/><circle cx="92" cy="24" r="2.5" fill="#f3dc92"/>
      </svg>`;
    case 'thornbark_strike':
      return `<svg viewBox="0 0 140 72" xmlns="http://www.w3.org/2000/svg">
        <defs><radialGradient id="bg-tbs" cx="52%" cy="48%" r="62%"><stop offset="0%" stop-color="#2d4c24"/><stop offset="100%" stop-color="#101a0e"/></radialGradient></defs>
        <rect width="140" height="72" fill="url(#bg-tbs)"/>
        <path d="M20 52 Q68 8 120 34" stroke="#8ad96c" stroke-width="5" fill="none" stroke-linecap="round" opacity="0.42"/>
        <path d="M26 60 L92 16 L108 14 L100 28 L38 64 Z" fill="#6b4a2b" stroke="#22170d" stroke-width="2"/>
        <path d="M46 46 L52 34 M64 34 L72 22 M80 24 L92 16 M62 46 L76 44 M80 34 L94 34" stroke="#9be874" stroke-width="2.6" stroke-linecap="round"/>
        <circle cx="104" cy="18" r="4" fill="#f2d884"/>
      </svg>`;
    case 'stone_strike':
      return `<svg viewBox="0 0 140 72" xmlns="http://www.w3.org/2000/svg">
        <defs><radialGradient id="bg-sts" cx="50%" cy="48%" r="60%"><stop offset="0%" stop-color="#4e4434"/><stop offset="100%" stop-color="#171410"/></radialGradient></defs>
        <rect width="140" height="72" fill="url(#bg-sts)"/>
        <path d="M26 56 L58 46 L70 28 L82 46 L114 56" stroke="#e4b86a" stroke-width="2.5" fill="none" opacity="0.65"/>
        <rect x="48" y="18" width="44" height="34" rx="9" fill="#9ea398" stroke="#232520" stroke-width="2.5"/>
        <path d="M56 30 H84 M60 18 V30 M70 18 V30 M80 18 V30" stroke="#3c4038" stroke-width="2.2"/>
      </svg>`;
    case 'iron_stance':
      return `<svg viewBox="0 0 140 72" xmlns="http://www.w3.org/2000/svg">
        <defs><linearGradient id="bg-is" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#3a4a36"/><stop offset="100%" stop-color="#131912"/></linearGradient></defs>
        <rect width="140" height="72" fill="url(#bg-is)"/>
        <polygon points="70,10 104,26 98,58 42,58 36,26" fill="#77847a" stroke="#d8c084" stroke-width="2.5"/>
        <polygon points="70,18 92,30 88,52 52,52 48,30" fill="#525e56"/>
        <path d="M40 60 H100" stroke="#e6c474" stroke-width="3.5" stroke-linecap="round"/>
      </svg>`;
    case 'snare_arrow':
      return `<svg viewBox="0 0 140 72" xmlns="http://www.w3.org/2000/svg">
        <defs><linearGradient id="bg-sa" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#2a3d24"/><stop offset="100%" stop-color="#11190f"/></linearGradient></defs>
        <rect width="140" height="72" fill="url(#bg-sa)"/>
        <path d="M30 48 Q56 20 82 48 Q98 62 114 32" stroke="#78b85e" stroke-width="3.2" fill="none" stroke-linecap="round"/>
        <line x1="22" y1="36" x2="116" y2="36" stroke="#e4d6b8" stroke-width="2.6"/>
        <polygon points="122,36 108,29 111,36 108,43" fill="#a8df76"/>
        <circle cx="80" cy="36" r="12" fill="none" stroke="#c89f52" stroke-width="2" stroke-dasharray="3 3"/>
      </svg>`;
    case 'swift_boots':
      return `<svg viewBox="0 0 140 72" xmlns="http://www.w3.org/2000/svg">
        <defs><radialGradient id="bg-swb" cx="50%" cy="50%" r="60%"><stop offset="0%" stop-color="#224852"/><stop offset="100%" stop-color="#101a20"/></radialGradient></defs>
        <rect width="140" height="72" fill="url(#bg-swb)"/>
        <path d="M52 14 H76 L72 40 L98 48 C102 50 104 54 104 58 H42 V48 L50 36 Z" fill="#9c6838" stroke="#f2d084" stroke-width="2.2"/>
        <path d="M24 26 Q38 22 48 30 M20 38 Q36 34 46 40" stroke="#79e2d8" stroke-width="2.5" fill="none" stroke-linecap="round"/>
      </svg>`;
    case 'sharpened_edge':
      return `<svg viewBox="0 0 140 72" xmlns="http://www.w3.org/2000/svg">
        <defs><radialGradient id="bg-se" cx="52%" cy="48%" r="60%"><stop offset="0%" stop-color="#5a3420"/><stop offset="100%" stop-color="#19110d"/></radialGradient></defs>
        <rect width="140" height="72" fill="url(#bg-se)"/>
        <path d="M26 56 L108 16 L116 20 L38 60 Z" fill="#dce2ea" stroke="#2a2f3a" stroke-width="2"/>
        <path d="M84 18 L92 10 M96 28 L108 26 M78 26 L80 14" stroke="#ffd880" stroke-width="2.4" stroke-linecap="round"/>
      </svg>`;
    case 'warm_cloak':
      return `<svg viewBox="0 0 140 72" xmlns="http://www.w3.org/2000/svg">
        <defs><radialGradient id="bg-wc" cx="50%" cy="44%" r="60%"><stop offset="0%" stop-color="#583024"/><stop offset="100%" stop-color="#191010"/></radialGradient></defs>
        <rect width="140" height="72" fill="url(#bg-wc)"/>
        <path d="M56 14 H84 L104 60 H36 Z" fill="#8f3b2c" stroke="#e9c472" stroke-width="2.2"/>
        <path d="M52 16 Q70 26 88 16" stroke="#f0d99e" stroke-width="4" fill="none" stroke-linecap="round"/>
        <circle cx="70" cy="22" r="4.5" fill="#f2cc74"/>
      </svg>`;
    case 'lucky_coin':
      return `<svg viewBox="0 0 140 72" xmlns="http://www.w3.org/2000/svg">
        <defs><radialGradient id="bg-lc" cx="50%" cy="50%" r="58%"><stop offset="0%" stop-color="#5b441b"/><stop offset="100%" stop-color="#19140c"/></radialGradient></defs>
        <rect width="140" height="72" fill="url(#bg-lc)"/>
        <circle cx="70" cy="36" r="23" fill="#d9a848" stroke="#fae29e" stroke-width="3"/>
        <circle cx="70" cy="36" r="16" fill="none" stroke="#755016" stroke-width="2"/>
        <polygon points="70,22 77,36 70,50 63,36" fill="#fff3c8"/>
      </svg>`;
    case 'long_bow':
      return `<svg viewBox="0 0 140 72" xmlns="http://www.w3.org/2000/svg">
        <defs><linearGradient id="bg-lb" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#2c3a25"/><stop offset="100%" stop-color="#11160e"/></linearGradient></defs>
        <rect width="140" height="72" fill="url(#bg-lb)"/>
        <path d="M44 6 Q92 36 44 66" stroke="#c8924c" stroke-width="5" fill="none" stroke-linecap="round"/>
        <line x1="44" y1="8" x2="44" y2="64" stroke="#e4d9c3" stroke-width="1.6"/>
        <line x1="36" y1="36" x2="122" y2="36" stroke="#f0e4cc" stroke-width="2.4"/>
        <polygon points="126,36 114,30 116,36 114,42" fill="#f0ca72"/>
      </svg>`;
    case 'herbal_pouch':
      return `<svg viewBox="0 0 140 72" xmlns="http://www.w3.org/2000/svg">
        <defs><radialGradient id="bg-hp" cx="50%" cy="52%" r="60%"><stop offset="0%" stop-color="#29482e"/><stop offset="100%" stop-color="#111a12"/></radialGradient></defs>
        <rect width="140" height="72" fill="url(#bg-hp)"/>
        <path d="M58 18 H82 L78 28 C92 34 94 56 70 60 C46 56 48 34 62 28 Z" fill="#8b6239" stroke="#e2be70" stroke-width="2"/>
        <path d="M62 20 Q56 10 48 16 M78 20 Q84 10 92 16" stroke="#85d678" stroke-width="3" fill="none" stroke-linecap="round"/>
        <line x1="58" y1="28" x2="82" y2="28" stroke="#f0d388" stroke-width="2.5"/>
      </svg>`;
    case 'hearth_lantern':
      return `<svg viewBox="0 0 140 72" xmlns="http://www.w3.org/2000/svg">
        <defs><radialGradient id="bg-hlnt" cx="50%" cy="48%" r="58%"><stop offset="0%" stop-color="#6e4a1c"/><stop offset="55%" stop-color="#2e1e11"/><stop offset="100%" stop-color="#14100d"/></radialGradient></defs>
        <rect width="140" height="72" fill="url(#bg-hlnt)"/>
        <circle cx="70" cy="38" r="28" fill="none" stroke="#f5d27b" stroke-width="1.4" stroke-dasharray="4 4" opacity="0.55"/>
        <path d="M62 12 Q70 5 78 12" fill="none" stroke="#d8ad56" stroke-width="2.5"/>
        <rect x="56" y="14" width="28" height="6" rx="2" fill="#b8883a" stroke="#f4d68c" stroke-width="1.4"/>
        <path d="M58 20 L54 52 H86 L82 20 Z" fill="#2c241b" stroke="#e8bf68" stroke-width="2"/>
        <ellipse cx="70" cy="36" rx="10" ry="12" fill="#ffbe4a"/>
        <path d="M70 26 Q75 34 70 44 Q65 34 70 26 Z" fill="#fff4c4"/>
        <rect x="52" y="52" width="36" height="6" rx="2" fill="#9a6f2e" stroke="#f0cd7e" stroke-width="1.4"/>
      </svg>`;
    default:
      return `<svg viewBox="0 0 140 72" xmlns="http://www.w3.org/2000/svg">
        <rect width="140" height="72" fill="#1e222c"/>
        <polygon points="70,12 90,36 70,60 50,36" fill="#d4a84f" stroke="#f4dd9c" stroke-width="2"/>
      </svg>`;
  }
}

function buildCardStats(card: CardDef, upg?: { powerBonus: number; rangeBonus: number }): DisplayCardItem['stats'] {
  const pBonus = upg?.powerBonus ?? 0;
  const rBonus = upg?.rangeBonus ?? 0;
  const stats: DisplayCardItem['stats'] = [];
  if (card.effect.damage) {
    const hits = card.effect.hits && card.effect.hits > 1 ? `x${card.effect.hits}` : '';
    stats.push({ icon: 'sword', label: `${card.effect.damage + pBonus}${hits}` });
  } else if (card.effect.bonusAdjacentDamage) {
    stats.push({ icon: 'sword', label: `${card.effect.bonusAdjacentDamage}` });
  }
  if (card.targeting === 'self') {
    stats.push({ icon: 'range', label: 'Self' });
  } else if (card.range > 0) {
    stats.push({ icon: 'range', label: `${card.range + rBonus}` });
  }
  if (card.effect.revealRadius) {
    stats.push({ icon: 'range', label: `${card.effect.revealRadius}` });
  }
  if (card.effect.shield) {
    const sBonus = !card.effect.damage ? pBonus : 0;
    stats.push({ icon: 'shield', label: `+${card.effect.shield + sBonus}` });
  }
  if (card.effect.heal) {
    const hBonus = !card.effect.damage && !card.effect.shield ? pBonus : 0;
    stats.push({ icon: 'heal', label: `+${card.effect.heal + hBonus}` });
  }
  if (card.effect.draw) {
    stats.push({ icon: 'draw', label: `+${card.effect.draw}` });
  }
  if (card.effect.speedBonus) {
    stats.push({ icon: 'speed', label: `+${card.effect.speedBonus}` });
  }
  if (card.effect.slowTargetNextTurn) {
    stats.push({ icon: 'speed', label: `-${card.effect.slowTargetNextTurn}` });
  }
  if (card.effect.nextBowShotBonusDamage) {
    stats.push({ icon: 'sword', label: `+${card.effect.nextBowShotBonusDamage}` });
  }
  if (card.effect.buildMonument) {
    stats.push({ icon: 'monument', label: '+1 Arc' });
  }
  if (card.effect.passive) {
    const amt = card.effect.amount ?? 1;
    if (card.effect.passive === 'permanent_speed') stats.push({ icon: 'speed', label: `+${amt}` });
    else if (card.effect.passive === 'heavy_strike_bonus_damage') stats.push({ icon: 'sword', label: `+${amt}` });
    else if (card.effect.passive === 'shield_bonus') stats.push({ icon: 'shield', label: `+${amt}` });
    else if (card.effect.passive === 'bow_shot_bonus_range') stats.push({ icon: 'range', label: `+${amt}` });
    else if (card.effect.passive === 'heal_bonus') stats.push({ icon: 'heal', label: `+${amt}` });
    else stats.push({ icon: 'monument', label: `+${amt} Arc` });
  }
  return stats;
}

class HollowhearthApp {
  private content: ContentBundle;
  private screen: Screen = 'start';
  private isSinglePlayer = true;
  private selectedSoloExplorerId = 'aldric';
  private state: GameState;
  private mode: BoardInteractionMode = { kind: 'move' };
  private inspectedExplorerId: string | null = null;
  private marketOpen = false;
  private springOpen = false;
  private petDenOpen = false;
  private watchtowerOpen = false;
  private shrineOpen = false;
  private gearOpen = false;
  private currentZoom = 1.0;
  private reducedMotion = false;
  private seed: string;
  private seedWasSpecified = false;

  // Run result persistence (Phase D.4 & D.5)
  private runFinishedRecorded = false;
  private lastRunIsNewBest = false;
  private lastRunBestScore = 0;
  private lastRunUnlock: UnlockDef | null = null;

  // Dramatic Beast intro / phase announcement banner (Phase C.4 & D.6)
  private beastBanner: { title: string; line: string } | null = null;
  private beastBannerTimer: number | null = null;
  // Phase 3D (Section 3): Short stagger banner "[Boss name] staggered."
  private staggerBanner: string | null = null;
  private staggerBannerTimer: number | null = null;

  // Two Camera Views (Room View & Table View) + Preview Table + One-Way Lock-In Gate state
  private viewPhase:
    | 'room'
    | 'preview_to_table'
    | 'table_preview'
    | 'preview_to_room'
    | 'transition_to_table'
    | 'table'
    | 'transition_to_room' = 'room';
  private currentChapter = 1;
  private unlockedChapter = 1;
  private bookOpen = true;
  private bookSelectedChapter = 1;
  private prepLockedIn = false;
  private prepHealUsed = false;
  private prepTab: 'upgrades' | 'market' | 'healing' | 'pet' = 'upgrades';
  private hudFadeIn = false;

  // Phase 3: Boss Defeated 7-Step Sequence state (strict input lock while active!)
  private bossDefeatSequenceActive = false;
  private bossDefeatBanner: { bossName: string; chapter: number } | null = null;
  private bossDefeatBookFlash = false;
  private bossDefeatHandledChapter: number | null = null;

  // Stage 4 state: Sound, Settings modal, Run-Start Modifier card, Gamble confirm box, Altar modal
  private sound = new SoundManager();
  private settingsOpen = false;
  private modifierCardVisible = false;
  private pendingGambleConfirm: { coord: Coord; option: GambleOptionDef } | null = null;
  private altarOpen = false;

  // Authoritative WebSocket private multiplayer state
  private ws: WebSocket | null = null;
  private wsConnected = false;
  private room: RoomSnapshot | null = null;
  private myPlayerId: string | null = null;
  private joinCodeDraft = '';
  private requestedJoinRoom: string | null = null;
  private requestedPlayerName = '';

  private boardHost: HTMLElement;
  private hudOverlay: HTMLElement;
  private boardScene: IsometricBoardScene;
  private hoverEl: HTMLElement | null = null;
  private hoverDelayTimer: number | null = null;
  private lastHoverKey: string | null = null;
  private toastEl: HTMLElement | null = null;
  private toastTimer: number | null = null;

  constructor() {
    this.content = loadContent();
    this.boardHost = document.getElementById('board-host')!;
    this.hudOverlay = document.getElementById('hud-overlay')!;

    const params = new URLSearchParams(window.location.search);
    const paramSeed = params.get('seed')?.trim();
    this.seed = paramSeed || generateRunSeed();
    this.seedWasSpecified = Boolean(paramSeed);
    this.requestedJoinRoom = params.get('room')?.trim().toUpperCase() || null;
    this.requestedPlayerName = params.get('name')?.trim() || '';

    this.lastRunBestScore = readBestScore();
    this.state = this.createSinglePlayerState(this.seed, this.selectedSoloExplorerId);
    this.inspectedExplorerId = getActiveExplorer(this.state).id;

    if (this.requestedJoinRoom) {
      this.isSinglePlayer = false;
      this.screen = 'lobby';
      this.connectWebSocket();
    } else if (params.get('mode') === 'single') {
      this.isSinglePlayer = true;
      this.screen = 'game';
    } else {
      this.screen = 'start';
    }

    this.boardScene = new IsometricBoardScene({
      onTileClick: (coord) => {
        if (this.viewPhase !== 'table') return;
        this.handleTileClick(coord);
      },
      onPreviewTileClick: (coord) => {
        if (this.viewPhase !== 'table_preview' || this.prepLockedIn) return;
        this.handlePreviewTileClick(coord);
      },
      onTargetEnemyClick: (target) => {
        if (this.viewPhase !== 'table') return;
        this.handleTargetEnemy(target);
      },
      onTargetAllyClick: (explorerId) => {
        if (this.viewPhase !== 'table') return;
        this.handleTargetAlly(explorerId);
      },
      onSelectTile: (coord) => {
        if (!coord && this.mode.kind !== 'move') {
          this.cancelSelection();
        }
      },
      onHover: (payload) => this.renderHoverTip(payload),
      onZoomChange: (zoom) => {
        this.currentZoom = zoom;
        const readout = this.hudOverlay.querySelector('#zoom-readout');
        if (readout) readout.textContent = `${zoom.toFixed(1)}x`;
      }
    });

    new Phaser.Game({
      type: Phaser.AUTO,
      parent: this.boardHost,
      width: this.boardHost.clientWidth || 1920,
      height: this.boardHost.clientHeight || 1080,
      backgroundColor: '#140d09',
      scale: {
        mode: Phaser.Scale.RESIZE,
        autoCenter: Phaser.Scale.CENTER_BOTH
      },
      scene: [this.boardScene]
    });

    window.addEventListener('keydown', (ev) => {
      const tag = (ev.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (ev.key === 'Escape' && this.mode.kind !== 'move') {
        this.cancelSelection();
      } else if (
        this.screen === 'game' &&
        (this.viewPhase === 'table_preview' || this.viewPhase === 'transition_to_table' || this.viewPhase === 'table') &&
        (ev.key === 'q' || ev.key === 'Q')
      ) {
        this.boardScene.setHeldRotateKey('q', true);
      } else if (
        this.screen === 'game' &&
        (this.viewPhase === 'table_preview' || this.viewPhase === 'transition_to_table' || this.viewPhase === 'table') &&
        (ev.key === 'e' || ev.key === 'E')
      ) {
        this.boardScene.setHeldRotateKey('e', true);
      } else if (this.screen === 'game' && this.viewPhase !== 'room' && (ev.key === '+' || ev.key === '=')) {
        this.boardScene.setUserZoom(this.boardScene.getUserZoom() + 0.2);
      } else if (this.screen === 'game' && this.viewPhase !== 'room' && (ev.key === '-' || ev.key === '_')) {
        this.boardScene.setUserZoom(this.boardScene.getUserZoom() - 0.2);
      } else if (this.screen === 'game' && this.viewPhase !== 'room' && ev.key === '0') {
        this.boardScene.resetView();
      }
    });

    window.addEventListener('keyup', (ev) => {
      if (ev.key === 'q' || ev.key === 'Q') {
        this.boardScene.setHeldRotateKey('q', false);
      } else if (ev.key === 'e' || ev.key === 'E') {
        this.boardScene.setHeldRotateKey('e', false);
      }
    });

    window.addEventListener('blur', () => {
      this.boardScene.setHeldRotateKey('q', false);
      this.boardScene.setHeldRotateKey('e', false);
    });

    window.addEventListener('resize', () => {
      if (this.boardScene) {
        this.boardScene.fitCameraToBoard();
      }
    });

    // Expose read-only inspection & live-verification API without printing any debug text on screen
    (window as unknown as Record<string, unknown>).__HOLLOWHEARTH__ = {
      getState: () => this.state,
      getScreen: () => this.screen,
      getBoardScene: () => this.boardScene,
      getSoundManager: () => this.sound,
      getCenteringMetrics: () => this.boardScene.getCenteringMetrics(),
      getReadabilityMetrics: () => this.boardScene.getReadabilityMetrics(),
      getViewPhase: () => this.viewPhase,
      getBookAndPrepState: () => ({
        bookOpen: this.bookOpen,
        bookSelectedChapter: this.bookSelectedChapter,
        prepLockedIn: this.prepLockedIn,
        viewPhase: this.viewPhase
      }),
      closeBook: () => this.handleCloseBook(),
      openBook: () => {
        if (this.prepLockedIn) return;
        this.bookOpen = true;
        this.renderGameHud();
      },
      previewTable: () => this.handlePreviewTable(),
      previewBack: () => this.handlePreviewBack(),
      lockInPrep: () => this.handleTogglePrepLockIn(),
      setViewModeImmediate: (mode: 'room' | 'table') => {
        this.viewPhase = mode;
        this.bookOpen = mode === 'room';
        this.prepLockedIn = mode === 'table';
        this.boardScene.setViewModeImmediate(mode);
        this.renderGameHud();
      },
      setTransitionProgress: (t: number) => {
        this.viewPhase = 'transition_to_table';
        this.boardScene.setTransitionProgressForVerification(t);
        this.renderGameHud();
      },
      returnToRoomPrep: () => this.returnToRoomView(),
      forceRoundEndForTest: (outcome: 'won' | 'lost') => {
        if (!this.state) return;
        this.state.status = outcome;
        this.renderGameHud();
      },
      setReducedMotion: (enabled: boolean) => {
        this.reducedMotion = enabled;
        this.boardScene.setReducedMotion(enabled);
      },
      isInputLocked: () => this.bossDefeatSequenceActive,
      startChapter: (chapter: number, explorerId?: string, seed?: string) =>
        this.startSinglePlayerRun(explorerId, seed, chapter),
      scoutTileForTest: (coord: Coord) => {
        const active = getActiveExplorer(this.state);
        const res = scoutTile(this.state, active.id, coord, this.content);
        if (res.ok) {
          this.state = res.state;
          this.syncAll();
        }
        return res;
      },
      hoverCoordForTest: (coord: Coord | null) => this.boardScene.setHoveredCoordForTest(coord),
      selectMonsterForTest: (id: string | null) => this.boardScene.selectMonsterForTest(id),
      getSelectedMonsterId: () => this.boardScene.getSelectedMonsterId(),
      selectStartTileForTest: (coord: Coord) => {
        const res = selectStartTile(this.state, coord, this.content);
        if (res.ok) {
          this.state = res.state;
          this.syncAll();
        }
        return res;
      },
      setScoutTargetForTest: (coord: Coord | null) => {
        const res = setScoutTarget(this.state, coord, this.content);
        if (res.ok) {
          this.state = res.state;
          this.syncAll();
        }
        return res;
      },
      getPredictedBossRouteForTest: () => predictBossRound1Route(this.state, this.content),
      setBossMidMoveForTest: (from: Coord, to: Coord, progress = 0.55) => {
        this.state.beast.lastMovePath = [from, to];
        this.syncAll();
        this.boardScene.setBossMidMoveForTest(from, to, progress);
      },
      playEnemyAttackFxForTest: (opts: {
        from: Coord;
        to: Coord;
        range: number;
        missed: boolean;
        damage?: number;
        attackerSpriteId?: string;
        targetSpriteId?: string;
        holdMs?: number;
      }) => this.boardScene.playEnemyAttackFx(opts),
      showStaggerBannerForTest: (bossName?: string) => {
        this.showStaggerBanner(bossName ?? this.state.beast.name, 12000);
      },
      showWallStoppedTelegraphForTest: (targetCoord: Coord, maxRange = 4) => {
        const tr = traceStraightRangedLine(this.state, this.state.beast.position, targetCoord, maxRange, this.content);
        this.state.beast.telegraphedTarget = { ...targetCoord };
        this.state.beast.telegraphedDamage = this.state.beast.attack;
        this.state.beast.telegraphedLine = tr.lineCoords;
        this.state.beast.telegraphedStoppedByWall = tr.stoppedByWall;
        this.syncAll();
        return tr;
      },
      revealAllTilesForTest: () => {
        for (const t of Object.values(this.state.tiles)) {
          t.revealed = true;
        }
        this.syncAll();
      },
      wakeBossOnlyForTest: () => {
        this.state.beast.awakened = true;
        this.state.beast.hiddenByShadow = false;
        this.state.beast.telegraphedTarget = null;
        this.state.beast.telegraphedDamage = 0;
        const lairTile = this.state.tiles[coordKey(this.state.beast.position)];
        if (lairTile) lairTile.revealed = true;
        this.syncAll();
      },
      wakeAndTelegraphBossForTest: () => {
        const active = getActiveExplorer(this.state);
        this.state.beast.awakened = true;
        this.state.beast.hiddenByShadow = false;
        const lairTile = this.state.tiles[coordKey(this.state.beast.position)];
        if (lairTile) lairTile.revealed = true;
        this.state.beast.telegraphedTarget = { ...active.position };
        this.state.beast.telegraphedDamage = this.state.beast.attack;
        this.syncAll();
        return {
          bossName: this.state.beast.name,
          bossHealth: this.state.beast.health,
          bossMaxHealth: this.state.beast.maxHealth,
          telegraph: this.state.beast.telegraphedTarget,
          telegraphDamage: this.state.beast.telegraphedDamage
        };
      },
      showBossDefeatBannerForTest: (bossName?: string, chapter?: number) => {
        this.bossDefeatSequenceActive = true;
        const ch = chapter ?? this.currentChapter;
        const name = bossName ?? this.state.beast.name;
        this.state.beast.awakened = true;
        this.state.beast.hiddenByShadow = false;
        this.state.beast.health = 0;
        this.state.beast.telegraphedTarget = null;
        this.state.beast.telegraphedDamage = 0;
        this.state.beast.telegraphedPhaseCoords = [];
        const bossTile = this.state.tiles[coordKey(this.state.beast.position)];
        if (bossTile) {
          bossTile.revealed = true;
          bossTile.crackedSealMark = true;
        }
        this.bossDefeatBanner = { bossName: name, chapter: ch };
        this.syncAll();
      },
      runBossDefeatSequenceForTest: () => {
        this.state.beast.awakened = true;
        this.state.beast.hiddenByShadow = false;
        this.state.beast.health = 0;
        this.state.beast.telegraphedTarget = null;
        this.state.beast.telegraphedDamage = 0;
        this.state.beast.telegraphedPhaseCoords = [];
        const bossTile = this.state.tiles[coordKey(this.state.beast.position)];
        if (bossTile) {
          bossTile.revealed = true;
          bossTile.crackedSealMark = true;
        }
        this.state.status = 'won';
        this.bossDefeatHandledChapter = null;
        this.startBossDefeatedSequence();
      },
      getAngleDeg: () => this.boardScene.getAngleDeg(),
      setAngleDeg: (deg: number) => this.boardScene.setAngleDeg(deg),
      setZoom: (z: number) => this.boardScene.setUserZoom(z),
      animateZoomTo: (z: number, ms?: number) => this.boardScene.animateZoomTo(z, ms),
      resetView: () => this.boardScene.resetView(),
      getUserZoom: () => this.boardScene.getUserZoom(),
      getSelectedCoord: () => this.boardScene.getSelectedCoord(),
      getCameraState: () => this.boardScene.getCameraState(),
      getTileScreenPosition: (coord: Coord) => this.boardScene.getTileScreenPosition(coord),
      startSinglePlayer: (explorerId?: string, seed?: string) => this.startSinglePlayerRun(explorerId, seed),
      dismissModifierCard: () => {
        this.modifierCardVisible = false;
        this.renderGameHud();
      },
      openGambleConfirm: (coord: Coord, gambleId?: string) => {
        const opt =
          (gambleId ? this.content.gambles.options.find((o) => o.id === gambleId) : null) ??
          this.content.gambles.options[0];
        this.pendingGambleConfirm = { coord, option: opt };
        this.renderGameHud();
      },
      openAltarModal: () => {
        this.altarOpen = true;
        this.renderGameHud();
      },
      setStateForVerification: (nextState: GameState) => {
        this.state = nextState;
        this.runFinishedRecorded = false;
        this.handleRunEndIfNeeded();
        this.inspectedExplorerId = getActiveExplorer(this.state).id;
        this.syncAll();
      },
      triggerBeastBanner: (title: string, line: string) => {
        this.showBeastBanner(title, line, 12000);
      }
    };

    this.syncAll();
  }

  private createSinglePlayerState(
    seed: string,
    explorerId: string,
    chapter = 1,
    carryOverExplorers?: ExplorerCarryOver[],
    carryOverPet?: GameState['pet']
  ): GameState {
    const unlockedIds = readUnlockedIds();
    return createGame({
      seed,
      explorerIds: [explorerId],
      singlePlayer: true,
      chapter,
      carryOverExplorers,
      carryOverPet,
      unlockedIds,
      content: this.content
    });
  }

  private buildCarryOverFromState(): { explorers: ExplorerCarryOver[]; pet: GameState['pet'] } {
    return {
      explorers: this.state.explorers.map((e) => ({
        id: e.id,
        health: Math.max(1, e.health),
        maxHealth: e.maxHealth,
        arcs: e.arcs,
        earnedCardIds: [...e.earnedCardIds],
        cardUpgrades: JSON.parse(JSON.stringify(e.cardUpgrades)),
        weaponSlot: e.weaponSlot,
        charmSlot: e.charmSlot,
        scars: e.scars
      })),
      pet: this.state.pet ? { ...this.state.pet, position: { ...this.state.pet.position } } : null
    };
  }

  private startSinglePlayerRun(explicitExplorerId?: string, explicitSeed?: string, chapter = 1): void {
    this.isSinglePlayer = true;
    this.room = null;
    const chosenId = explicitExplorerId ?? this.selectedSoloExplorerId;
    this.selectedSoloExplorerId = chosenId;
    const nextSeed = explicitSeed ?? (this.seedWasSpecified ? this.seed : generateRunSeed());
    this.seed = nextSeed;
    this.seedWasSpecified = false;
    this.runFinishedRecorded = false;
    this.lastRunIsNewBest = false;
    this.lastRunUnlock = null;
    this.beastBanner = null;
    this.bossDefeatSequenceActive = false;
    this.bossDefeatBanner = null;
    this.bossDefeatBookFlash = false;
    this.bossDefeatHandledChapter = null;
    this.pendingGambleConfirm = null;
    this.altarOpen = false;
    this.mode = { kind: 'move' };
    this.currentChapter = Math.max(1, Math.min(5, Math.floor(chapter)));
    this.unlockedChapter = Math.max(1, this.currentChapter);
    this.state = this.createSinglePlayerState(nextSeed, chosenId, this.currentChapter);
    this.modifierCardVisible = false;
    this.inspectedExplorerId = getActiveExplorer(this.state).id;
    // Start in Room View: medieval room + round table on carpet + open Book (Chapter page) on left + Prep panels on right!
    this.viewPhase = 'room';
    this.bookOpen = true;
    this.bookSelectedChapter = this.currentChapter;
    this.prepLockedIn = false;
    this.prepHealUsed = false;
    this.prepTab = 'upgrades';
    this.hudFadeIn = false;
    this.screen = 'game';
    this.syncAll();
    this.boardScene.setRotationAllowed(false);
    this.boardScene.setAngleDeg(0);
    this.boardScene.setViewModeImmediate('room');
  }

  /**
   * Phase 3 (Section 3): 7-Step Boss Defeated Sequence.
   * Input stays strictly locked until the entire sequence finishes.
   */
  private startBossDefeatedSequence(): void {
    if (this.bossDefeatSequenceActive) return;
    if (!this.state.chapterMode || this.state.beast.health > 0) return;
    const defeatedChapter = this.state.chapter ?? this.currentChapter;
    if (this.bossDefeatHandledChapter === defeatedChapter) return;
    this.bossDefeatHandledChapter = defeatedChapter;
    this.bossDefeatSequenceActive = true;
    this.mode = { kind: 'move' };
    this.marketOpen = false;
    this.springOpen = false;
    this.petDenOpen = false;
    this.watchtowerOpen = false;
    this.shrineOpen = false;
    this.gearOpen = false;
    this.altarOpen = false;
    this.pendingGambleConfirm = null;

    const bossName = this.state.beast.name;
    const rm = this.reducedMotion;
    const wait = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

    void (async () => {
      // Step 1: Pause ~1s (round stops, no actions run)
      this.syncAll();
      await wait(rm ? 180 : 1000);

      // Step 2: Boss fades & collapses in place; cracked seal mark remains on tile
      if (!rm) {
        await new Promise<void>((resolve) => this.boardScene.playBossCollapseAnimation(resolve));
      } else {
        this.boardScene.playBossCollapseAnimation();
      }

      // Step 3: Camera pulls back over ~1s to show the whole board (skipped in Reduced Motion)
      if (!rm) {
        this.boardScene.animateZoomTo(0.75, 1000);
        await wait(1050);
      }

      // Step 4: Gold banner reads "[Boss name] defeated" with chapter number (no stats, no summary!)
      this.bossDefeatBanner = { bossName, chapter: defeatedChapter };
      this.renderGameHud();
      await wait(rm ? 1000 : 1800);

      // Chapter 5: Play steps 1-4, skip walk & room view, show Victory result screen!
      if (defeatedChapter >= 5) {
        this.bossDefeatBanner = null;
        this.bossDefeatSequenceActive = false;
        this.handleRunEndIfNeeded();
        this.renderGameHud();
        return;
      }

      // Step 5: Book opens briefly to the defeated boss's page and closes on it
      this.bossDefeatBanner = null;
      this.bookSelectedChapter = defeatedChapter;
      this.bossDefeatBookFlash = true;
      this.renderGameHud();
      await wait(rm ? 420 : 1600);
      this.bossDefeatBookFlash = false;
      this.renderGameHud();
      await wait(rm ? 160 : 420);

      // Step 6: Party walks back to camp over 3-4 seconds
      await new Promise<void>((resolve) => this.boardScene.playPartyReturnToCamp(resolve));

      // Step 7: Advance chapter with carried-over health & move camera to Room View for next chapter prep!
      const nextChapter = Math.min(5, defeatedChapter + 1);
      const carry = this.buildCarryOverFromState();
      this.currentChapter = nextChapter;
      this.unlockedChapter = Math.max(this.unlockedChapter, nextChapter);
      this.bossDefeatHandledChapter = null;
      this.runFinishedRecorded = false;
      this.state = this.createSinglePlayerState(
        `${this.seed}-ch${nextChapter}`,
        this.selectedSoloExplorerId,
        nextChapter,
        carry.explorers,
        carry.pet
      );
      this.inspectedExplorerId = getActiveExplorer(this.state).id;
      this.viewPhase = 'transition_to_room';
      this.boardScene.setRotationAllowed(false);
      this.boardScene.setAngleDeg(0);
      this.syncAll();

      await new Promise<void>((resolve) => {
        this.boardScene.transitionToRoomView(resolve, rm ? 450 : 2500);
      });

      this.viewPhase = 'room';
      this.bookOpen = true;
      this.bookSelectedChapter = nextChapter;
      this.prepLockedIn = false;
      this.prepHealUsed = false;
      this.bossDefeatSequenceActive = false;
      this.syncAll();
    })();
  }

  private handlePreviewTileClick(coord: Coord): void {
    if (this.viewPhase !== 'table_preview' || this.prepLockedIn) return;
    const validStarts = this.state.validStartTiles ?? [this.state.campPosition];
    if (validStarts.some((c) => sameCoord(c, coord))) {
      const res = selectStartTile(this.state, coord, this.content);
      if (res.ok) {
        this.state = res.state;
        this.sound.play('card_played');
        this.syncAll();
      }
      return;
    }
    const scoutRes = setScoutTarget(this.state, coord, this.content);
    if (scoutRes.ok) {
      this.state = scoutRes.state;
      this.sound.play('arc_gain');
      this.syncAll();
    }
  }

  /** Strict One-Way Lock-In Gate: book MUST be closed before locking in; rotation works from transition start through end of round! */
  private checkAndTriggerTableTransition(): void {
    if (this.viewPhase !== 'room') return;
    if (!this.prepLockedIn || this.bookOpen) {
      this.renderGameHud();
      return;
    }
    this.boardScene.setPreviewMode(false);
    this.boardScene.setRotationAllowed(true);
    this.viewPhase = 'transition_to_table';
    this.hudFadeIn = false;
    this.renderGameHud();
    this.boardScene.transitionToTableView(
      () => {
        this.boardScene.setPreviewMode(false);
        this.boardScene.setRotationAllowed(true);
        this.viewPhase = 'table';
        // Phase 3G: Enter Round 1 combat with a clean 3..4 Arc tactical budget (never starved by Prep, never hoarding 10!)
        if (this.state?.chapterMode) {
          for (const e of this.state.explorers) {
            e.arcs = Math.min(4, Math.max(3, e.arcs));
          }
        }
        this.hudFadeIn = true;
        this.syncAll();
        window.setTimeout(() => {
          this.hudFadeIn = false;
        }, 600);
      },
      3000,
      true
    );
  }

  private handleCloseBook(): void {
    if (!this.bookOpen) return;
    this.bookOpen = false;
    this.renderGameHud();
  }

  /** Section 5: Short (~1s) non-destructive preview of the board in Table View with Back button & rotation enabled; repeatable until lock-in! */
  private handlePreviewTable(): void {
    if (this.viewPhase !== 'room' || this.prepLockedIn) return;
    this.boardScene.setRotationAllowed(false);
    this.viewPhase = 'preview_to_table';
    this.renderGameHud();
    this.boardScene.transitionToTableView(
      () => {
        this.viewPhase = 'table_preview';
        this.boardScene.setPreviewMode(true);
        this.boardScene.setRotationAllowed(true);
        this.renderGameHud();
      },
      1000,
      false
    );
  }

  /** Section 4 & 5: Snaps table back to default angle (0 deg), hides rotate controls, and returns (~1s) to Room View preserving all prep choices! */
  private handlePreviewBack(): void {
    if (this.viewPhase !== 'table_preview' || this.prepLockedIn) return;
    this.boardScene.setPreviewMode(false);
    this.boardScene.setRotationAllowed(false);
    this.boardScene.setAngleDeg(0);
    this.viewPhase = 'preview_to_room';
    this.renderGameHud();
    this.boardScene.transitionToRoomView(() => {
      this.viewPhase = 'room';
      this.renderGameHud();
    }, 1000);
  }

  /** Section 6: One-way lock-in for the round. Book must be closed first! */
  private handleTogglePrepLockIn(): void {
    if (this.viewPhase !== 'room' || this.prepLockedIn) return;
    if (this.bookOpen) {
      this.showToast('Close the book before locking in.');
      return;
    }
    this.prepLockedIn = true;
    this.checkAndTriggerTableTransition();
  }

  /** Section 6: Returning to Room View is strictly blocked during an active round; allowed only after win or loss for next prep! */
  public returnToRoomView(): boolean {
    if (this.state && this.state.status === 'active') {
      return false;
    }
    if (this.viewPhase === 'room' || this.viewPhase === 'transition_to_room') {
      return false;
    }
    this.boardScene.setRotationAllowed(false);
    this.boardScene.setAngleDeg(0);
    if (this.isSinglePlayer && this.state && this.state.status !== 'active') {
      const activeExp = getActiveExplorer(this.state);
      const nextSeed = `hollow-${Date.now().toString(36)}-${Math.floor(Math.random() * 999)}`;
      this.state = this.createSinglePlayerState(nextSeed, activeExp.id);
      this.inspectedExplorerId = activeExp.id;
      this.mode = { kind: 'move' };
    }
    this.viewPhase = 'transition_to_room';
    this.renderGameHud();
    this.boardScene.transitionToRoomView(() => {
      this.viewPhase = 'room';
      this.bookOpen = true;
      this.bookSelectedChapter = this.currentChapter;
      this.prepLockedIn = false;
      this.prepHealUsed = false;
      this.syncAll();
    }, 2500);
    return true;
  }

  private openPrivateMultiplayerLobby(): void {
    this.isSinglePlayer = false;
    this.screen = 'lobby';
    if (!this.wsConnected) {
      this.connectWebSocket();
    }
    this.renderLobby();
  }

  private connectWebSocket(): void {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${proto}//${window.location.host}/ws`;
    try {
      const ws = new WebSocket(url);
      this.ws = ws;
      ws.addEventListener('open', () => {
        this.wsConnected = true;
        if (this.room?.code && this.myPlayerId) {
          this.sendWs({ type: 'join_room', code: this.room.code, name: this.requestedPlayerName, playerId: this.myPlayerId });
        } else if (this.requestedJoinRoom) {
          this.sendWs({ type: 'join_room', code: this.requestedJoinRoom, name: this.requestedPlayerName });
        } else {
          this.sendWs({ type: 'create_room', name: this.requestedPlayerName || 'Aldric' });
        }
      });

      ws.addEventListener('message', (ev) => {
        try {
          const msg = JSON.parse(String(ev.data));
          if (msg.type === 'error') {
            this.showToast(String(msg.message ?? 'Server rejected action.'), 'error');
            return;
          }
          if (msg.type === 'joined') {
            this.myPlayerId = msg.playerId;
            this.applyRoomSnapshot(msg.room);
            return;
          }
          if (msg.type === 'room_state') {
            if (msg.youPlayerId) this.myPlayerId = msg.youPlayerId;
            this.applyRoomSnapshot(msg.room);
          }
        } catch {
          // ignore malformed messages
        }
      });

      ws.addEventListener('close', () => {
        this.wsConnected = false;
        window.setTimeout(() => {
          if (!this.isSinglePlayer && !this.wsConnected) {
            this.connectWebSocket();
          }
        }, 2500);
      });
    } catch {
      this.wsConnected = false;
    }
  }

  private sendWs(payload: unknown): boolean {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
      return true;
    }
    return false;
  }

  private applyRoomSnapshot(snapshot: RoomSnapshot): void {
    const prevState = this.state;
    this.room = snapshot;

    if (snapshot.status === 'playing' && snapshot.gameState) {
      this.state = snapshot.gameState;
      this.screen = 'game';
      const active = getActiveExplorer(this.state);
      this.inspectedExplorerId = active.id;
      this.mode = { kind: 'move' };
      this.handleRunEndIfNeeded();
      this.syncAll();
      this.processEventFeedback(prevState, snapshot.lastEvents ?? []);
    } else if (!this.isSinglePlayer) {
      this.screen = 'lobby';
      this.renderLobby();
    }
  }

  private handleRunEndIfNeeded(): void {
    if (this.state.chapterMode && this.state.beast.health === 0 && !this.bossDefeatSequenceActive) {
      const ch = this.state.chapter ?? this.currentChapter;
      if (this.bossDefeatHandledChapter !== ch) {
        this.startBossDefeatedSequence();
        return;
      }
      if (ch < 5) return;
    }
    if (this.state.status === 'active' || this.runFinishedRecorded) return;
    this.runFinishedRecorded = true;

    const summary = computeRunScore(this.state);
    const prevBest = readBestScore();
    if (summary.score > prevBest) {
      writeBestScore(summary.score);
      this.lastRunIsNewBest = true;
      this.lastRunBestScore = summary.score;
    } else {
      this.lastRunIsNewBest = false;
      this.lastRunBestScore = prevBest;
    }

    const existingUnlocks = readUnlockedIds();
    const earnedUnlock = computeWinUnlock(this.state, existingUnlocks, this.content);
    if (earnedUnlock) {
      writeUnlockedIds([...existingUnlocks, earnedUnlock.id]);
      this.lastRunUnlock = earnedUnlock;
    } else {
      this.lastRunUnlock = null;
    }
  }

  private showBeastBanner(title: string, line: string, durationMs = 5200): void {
    this.beastBanner = { title, line };
    if (this.beastBannerTimer) window.clearTimeout(this.beastBannerTimer);
    this.renderGameHud();
    this.beastBannerTimer = window.setTimeout(() => {
      this.beastBanner = null;
      if (this.screen === 'game') this.renderGameHud();
    }, durationMs);
  }

  private showStaggerBanner(bossName: string, durationMs = 2400): void {
    this.staggerBanner = `${bossName} staggered.`;
    if (this.staggerBannerTimer) window.clearTimeout(this.staggerBannerTimer);
    this.renderGameHud();
    this.staggerBannerTimer = window.setTimeout(() => {
      this.staggerBanner = null;
      if (this.screen === 'game') this.renderGameHud();
    }, durationMs);
  }

  private processEventFeedback(prevState: GameState, events: GameEvent[]): void {
    let animatedBossMove = false;
    const animatedMonsterIds = new Set<string>();
    for (const ev of events) {
      if (ev.type === 'explorer_moved' && ev.actorId) {
        const before = prevState.explorers.find((e) => e.id === ev.actorId);
        const after = this.state.explorers.find((e) => e.id === ev.actorId);
        if (before && after && (before.position.x !== after.position.x || before.position.y !== after.position.y)) {
          this.boardScene.animateMove(ev.actorId, before.position, after.position);
        }
      } else if (ev.type === 'noise_created') {
        const coord = ev.data?.coord as Coord | undefined;
        if (coord) this.boardScene.playNoiseRing(coord);
      } else if (ev.type === 'boss_staggered') {
        this.sound.play('beast_phase');
        const bossName = String(ev.data?.bossName ?? this.state.beast.name);
        const coord = ev.data?.coord as Coord | undefined;
        this.showStaggerBanner(bossName);
        if (coord) {
          this.boardScene.spawnFloatingLabel(coord, 'STAGGERED! +1 ARC', '#ffe285', 84);
        }
      } else if (ev.type === 'wall_slam') {
        this.sound.play('hit');
        const coord = ev.data?.coord as Coord | undefined;
        if (coord) {
          this.boardScene.spawnFloatingLabel(coord, 'WALL SLAM! +2', '#ffd166', 76);
        }
      } else if (ev.type === 'boss_quick_swipe') {
        const blocked = Boolean(ev.data?.blocked);
        this.sound.play(blocked ? 'miss_or_block' : 'hit');
        const coord = ev.data?.coord as Coord | undefined;
        const dmg = Number(ev.data?.damage ?? 0);
        if (coord) {
          this.boardScene.spawnFloatingLabel(
            coord,
            blocked ? 'SWIPE BLOCKED!' : `SWIPE -${dmg}`,
            blocked ? '#7ce8ff' : '#ff8a80',
            74
          );
        }
      } else if (ev.type === 'boss_fury_gained') {
        const fury = Number(ev.data?.furyStacks ?? 1);
        this.boardScene.spawnFloatingLabel(this.state.beast.position, `FURY ${fury}/2`, '#ff8c42', 88);
      } else if (ev.type === 'beast_moved') {
        this.sound.play('monster_move');
        if (!animatedBossMove && this.state.beast.lastMovePath && this.state.beast.lastMovePath.length >= 2) {
          animatedBossMove = true;
          this.boardScene.animateBossMovePath(this.state.beast.lastMovePath);
        }
      } else if (ev.type === 'monster_moved') {
        this.sound.play('monster_move');
        const mobId = String(ev.data?.monsterId ?? ev.actorId ?? '');
        if (mobId && !animatedMonsterIds.has(mobId)) {
          const mob = this.state.monsters.find((m) => m.id === mobId);
          if (mob?.lastMovePath && mob.lastMovePath.length >= 2) {
            animatedMonsterIds.add(mobId);
            this.boardScene.animateMonsterMovePath(mobId, mob.lastMovePath);
          }
        }
      } else if (ev.type === 'beast_attack') {
        this.sound.play('hit');
        const from = (ev.data?.from as Coord | undefined) ?? this.state.beast.position;
        const coord = ev.data?.coord as Coord | undefined;
        const dmg = Number(ev.data?.damage ?? this.state.beast.attack);
        const range = Number(ev.data?.range ?? this.state.beast.attackRange ?? 1);
        const targetId = ev.data?.targetExplorerId ? `exp_${String(ev.data.targetExplorerId)}` : undefined;
        if (coord) {
          this.boardScene.playEnemyAttackFx({
            from,
            to: coord,
            range,
            missed: false,
            damage: dmg,
            attackerSpriteId: 'boss_titan',
            targetSpriteId: targetId
          });
        }
      } else if (ev.type === 'boss_attack_missed') {
        this.sound.play('miss_or_block');
        const from = (ev.data?.from as Coord | undefined) ?? this.state.beast.position;
        const coord = ev.data?.coord as Coord | undefined;
        const range = Number(ev.data?.range ?? this.state.beast.attackRange ?? 1);
        if (coord) {
          this.boardScene.playEnemyAttackFx({
            from,
            to: coord,
            range,
            missed: true,
            attackerSpriteId: 'boss_titan'
          });
        }
      } else if (ev.type === 'monster_attack_missed') {
        this.sound.play('miss_or_block');
        const from = ev.data?.from as Coord | undefined;
        const coord = ev.data?.coord as Coord | undefined;
        const mobId = String(ev.data?.monsterId ?? ev.actorId ?? '');
        if (from && coord) {
          this.boardScene.playEnemyAttackFx({
            from,
            to: coord,
            range: 1,
            missed: true,
            attackerSpriteId: mobId ? `mob_${mobId}` : undefined
          });
        }
      } else if (ev.type === 'turn_started') {
        const coord = (ev.data?.coord as Coord | undefined) ?? getActiveExplorer(this.state)?.position;
        const gained = Number(ev.data?.arcs ?? 0);
        if (coord) {
          this.boardScene.focusOnCoord(coord);
          if (gained > 0) {
            this.sound.play('arc_gain');
            this.boardScene.spawnFloatingLabel(coord, `+${gained} Arc`, '#f5d27a', 40);
          }
        }
      } else if (ev.type === 'card_played') {
        this.sound.play('card_played');
      } else if (ev.type === 'monster_attack') {
        this.sound.play('hit');
        const from = ev.data?.from as Coord | undefined;
        const coord = ev.data?.coord as Coord | undefined;
        const dmg = Number(ev.data?.damage ?? 0);
        const packBonus = Number(ev.data?.packBonus ?? 0);
        const mobId = String(ev.data?.monsterId ?? ev.actorId ?? '');
        const targetId = ev.data?.targetExplorerId ? `exp_${String(ev.data.targetExplorerId)}` : undefined;
        if (this.state.chapterMode && from && coord) {
          this.boardScene.playEnemyAttackFx({
            from,
            to: coord,
            range: 1,
            missed: false,
            damage: dmg,
            attackerSpriteId: mobId ? `mob_${mobId}` : undefined,
            targetSpriteId: targetId
          });
        } else if (coord) {
          if (packBonus > 0) {
            this.boardScene.spawnFloatingLabel(coord, `Pack +${packBonus}`, '#9ee3ff', 0);
          }
          if (dmg > 0) {
            this.boardScene.spawnFloatingLabel(coord, `-${dmg} HP`, '#ff6e5a', packBonus > 0 ? 220 : 40);
          } else {
            this.sound.play('miss_or_block');
            this.boardScene.spawnFloatingLabel(coord, 'Blocked', '#8ac4ff', 40);
          }
        }
      } else if (ev.type === 'monster_ambush') {
        this.sound.play('monster_ambush');
        const coord = (ev.data?.coord as Coord | undefined) ?? getActiveExplorer(this.state)?.position;
        const targetCoord = (ev.data?.targetCoord as Coord | undefined) ?? coord;
        const dmg = Number(ev.data?.damage ?? 0);
        if (coord) this.boardScene.spawnFloatingLabel(coord, 'Ambush!', '#ff4d4d', 0);
        if (targetCoord && dmg > 0) this.boardScene.spawnFloatingLabel(targetCoord, `-${dmg} HP`, '#ff8a6b', 220);
        this.showToast(ev.message, 'error');
      } else if (ev.type === 'gamble_resolved') {
        this.sound.play('gamble_result');
        const coord = (ev.data?.coord as Coord | undefined) ?? getActiveExplorer(this.state)?.position;
        const won = Boolean(ev.data?.won);
        const summary = String(ev.data?.summary ?? ev.message);
        if (coord) this.boardScene.spawnFloatingLabel(coord, summary, won ? '#9be884' : '#ff6e5a', 40);
        this.showToast(summary, won ? 'success' : 'error');
      } else if (ev.type === 'beast_telegraph') {
        this.sound.play('beast_phase');
        this.showToast(ev.message, 'error');
      } else if (ev.type === 'beast_telegraph_resolved') {
        if (ev.data?.dodged) {
          this.sound.play('miss_or_block');
          this.showToast(ev.message, 'success');
        }
      } else if (ev.type === 'beast_endgame') {
        this.sound.play('beast_phase');
        const zoom = Number(ev.data?.zoom ?? this.content.beast.endgameZoom);
        const dur = Number(ev.data?.durationMs ?? this.content.beast.endgameDurationMs);
        const line = String(ev.data?.line ?? this.content.beast.endgameLine);
        const beastName = String(ev.data?.beastName ?? this.state.beast.name);
        this.boardScene.animateZoomTo(zoom, dur);
        this.showBeastBanner(beastName, line, 6500);
      } else if (ev.type === 'altar_used' || ev.type === 'well_used' || ev.type === 'outpost_heal') {
        this.sound.play(ev.type === 'altar_used' ? 'arc_gain' : 'heal');
        const coord = (ev.data?.coord as Coord | undefined) ?? getActiveExplorer(this.state)?.position;
        if (coord && ev.type === 'well_used') {
          this.boardScene.spawnFloatingLabel(coord, 'Full Health!', '#74f0e4', 40);
        } else if (coord && ev.type === 'outpost_heal') {
          this.boardScene.spawnFloatingLabel(coord, `+${ev.data?.healed ?? 2} HP`, '#8de086', 40);
        }
        this.showToast(ev.message, 'success');
      } else if (ev.type === 'pressure_plate_triggered' || ev.type === 'bridge_collapsed' || ev.type === 'spore_poison' || ev.type === 'nest_spawned' || ev.type === 'nest_destroyed') {
        if (ev.type === 'spore_poison') this.sound.play('hit');
        else if (ev.type === 'nest_spawned') this.sound.play('monster_move');
        this.showToast(ev.message, ev.type === 'spore_poison' || ev.type === 'nest_spawned' ? 'error' : 'info');
      } else if (ev.type === 'stance_selected') {
        this.sound.play('card_played');
      } else if (ev.type === 'terrain_effect') {
        const coord = (ev.data?.coord as Coord | undefined) ?? getActiveExplorer(this.state)?.position;
        if (coord) {
          if (ev.data?.blocked) {
            this.sound.play('miss_or_block');
          } else if (Number(ev.data?.shield ?? 0) > 0) {
            this.sound.play('miss_or_block');
            this.boardScene.spawnFloatingLabel(coord, `+${ev.data?.shield} Shield`, '#79d9e8', 220);
          } else if (Number(ev.data?.damage ?? 0) > 0) {
            this.sound.play('hit');
            this.boardScene.spawnFloatingLabel(coord, `-${ev.data?.damage} Lava`, '#ff7752', 220);
          } else if (Number(ev.data?.arcs ?? 0) > 0) {
            this.sound.play('arc_gain');
            this.boardScene.spawnFloatingLabel(coord, `+${ev.data?.arcs} Arc`, '#f5d27a', 220);
          } else if (Number(ev.data?.healed ?? 0) > 0) {
            this.sound.play('heal');
            this.boardScene.spawnFloatingLabel(coord, `+${ev.data?.healed} HP`, '#8de086', 220);
          }
        }
      } else if (ev.type === 'discovery') {
        const coord = (ev.data?.coord as Coord | undefined) ?? getActiveExplorer(this.state)?.position;
        const out = String(ev.data?.outcome ?? '');
        if (coord) {
          if (out === 'arc_cache') {
            this.sound.play('arc_gain');
            this.boardScene.spawnFloatingLabel(coord, `+${ev.data?.arcGain ?? 3} Arcs`, '#f5d27a');
          } else if (out === 'healing_herb') {
            this.sound.play('heal');
            this.boardScene.spawnFloatingLabel(coord, `+${ev.data?.healAmount ?? 3} HP`, '#8de086');
          } else if (out === 'trap') {
            this.sound.play('hit');
            this.boardScene.spawnFloatingLabel(coord, `-${ev.data?.damage ?? 2} Trap`, '#ff6e5a');
          } else if (out === 'clue') {
            this.boardScene.spawnFloatingLabel(coord, 'Lair Region Revealed!', '#f2c96b');
            this.showToast('Clue found! The boss lair region is revealed.', 'success');
          }
        }
      } else if (ev.type === 'arcs_full') {
        const coord = getActiveExplorer(this.state)?.position;
        if (coord) this.boardScene.spawnFloatingLabel(coord, 'Arcs full', '#e8c47a', 140);
        this.showToast('Arcs full', 'info');
      } else if (ev.type === 'explorer_rested' || ev.type === 'camp_heal') {
        this.sound.play('heal');
        const coord = getActiveExplorer(this.state)?.position;
        const healed = Number(ev.data?.healed ?? 2);
        if (coord) this.boardScene.spawnFloatingLabel(coord, `+${healed} HP`, '#8de086', 80);
        this.showToast(ev.message, 'success');
      } else if (ev.type === 'card_upgraded' || ev.type === 'healing_spring_used' || ev.type === 'pet_den_used' || ev.type === 'watchtower_activated' || ev.type === 'market_purchase' || ev.type === 'shrine_used' || ev.type === 'relic_choice_picked' || ev.type === 'pet_acquired' || ev.type === 'pet_revived' || ev.type === 'pet_ability_unlocked' || ev.type === 'gear_equipped' || ev.type === 'gear_unequipped') {
        if (ev.type === 'pet_acquired' || ev.type === 'pet_revived' || ev.type === 'pet_ability_unlocked' || ev.type === 'pet_den_used') {
          this.sound.play('pet_action');
        } else if (ev.type === 'healing_spring_used') {
          this.sound.play('heal');
        }
        const coord = (ev.data?.coord as Coord | undefined) ?? getActiveExplorer(this.state)?.position;
        if (coord && ev.type === 'healing_spring_used') {
          this.boardScene.spawnFloatingLabel(coord, `+${ev.data?.healed ?? 4} HP Spring`, '#7ef7dc');
        } else if (coord && ev.type === 'watchtower_activated') {
          this.boardScene.spawnFloatingLabel(coord, '3-Tile Area Revealed!', '#b4d8ff');
        } else if (coord && ev.type === 'card_upgraded') {
          this.boardScene.spawnFloatingLabel(coord, 'Card Upgraded!', '#f7d574');
        }
        this.showToast(ev.message, 'success');
      } else if (ev.type === 'explorer_scarred' || ev.type === 'pet_knocked_out') {
        this.sound.play('hit');
        this.showToast(ev.message, 'error');
      } else if (ev.type === 'ember_tide_warning') {
        this.showToast('Ember Tide warning: an edge tile turns to lava next round!', 'info');
      } else if (ev.type === 'ember_tide_strike') {
        this.showToast('Ember Tide struck an edge tile!', 'error');
      } else if (ev.type === 'objective_completed') {
        this.sound.play('arc_gain');
        this.showToast('Objective complete (+1 Arc)', 'success');
      } else if (ev.type === 'beast_awakened') {
        this.sound.play('beast_phase');
        const beastName = String(ev.data?.beastName ?? this.state.beast.name);
        const introLine = String(ev.data?.introLine ?? this.content.beast.introLine);
        this.showBeastBanner(beastName, introLine, 6000);
      } else if (ev.type === 'beast_phase') {
        this.sound.play('beast_phase');
        const phase = Number(ev.data?.phase ?? 60);
        const beastName = String(ev.data?.beastName ?? this.state.beast.name);
        const line = String(ev.data?.announcement ?? ev.message);
        this.showBeastBanner(`${beastName} — Phase ${phase}%`, line, 5600);
        const crackedCoords = ev.data?.crackedCoords as Coord[] | undefined;
        if (crackedCoords && crackedCoords.length > 0 && !ev.data?.telegraphed) {
          this.boardScene.playBeastCrackFx(crackedCoords);
        }
      }
    }
  }

  private cancelSelection(): void {
    this.mode = { kind: 'move' };
    this.syncAll();
  }

  private showToast(msg: string, tone: 'error' | 'info' | 'success' = 'error'): void {
    if (!this.toastEl) {
      this.toastEl = document.createElement('div');
      document.body.appendChild(this.toastEl);
    }
    this.toastEl.className = `error-toast tone-${tone}`;
    const iconColor = tone === 'success' ? '#8de086' : tone === 'info' ? '#f3d285' : '#f0826c';
    this.toastEl.innerHTML = `<svg width="15" height="15" viewBox="0 0 16 16" fill="${iconColor}" aria-hidden="true"><path d="M8 1.5L15 14H1L8 1.5zm-.8 4.4v3.8h1.6V5.9H7.2zm0 5.1v1.5h1.6V11H7.2z"/></svg><span>${escapeHtml(msg)}</span>`;
    this.toastEl.style.display = 'inline-flex';
    if (this.toastTimer) window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      if (this.toastEl) this.toastEl.style.display = 'none';
    }, 3200);
  }

  private renderHoverTip(payload: HoverPayload | null): void {
    if (!payload || this.screen !== 'game' || this.state.status !== 'active' || this.viewPhase !== 'table') {
      if (this.hoverDelayTimer) {
        window.clearTimeout(this.hoverDelayTimer);
        this.hoverDelayTimer = null;
      }
      this.lastHoverKey = null;
      if (this.hoverEl) this.hoverEl.style.display = 'none';
      return;
    }

    const applyTooltip = (p: HoverPayload) => {
      if (!this.hoverEl) {
        this.hoverEl = document.createElement('div');
        this.hoverEl.className = 'board-tooltip';
        document.body.appendChild(this.hoverEl);
      }
      this.hoverEl.innerHTML = `
        <div class="board-tooltip-title">${escapeHtml(p.title)}</div>
        ${p.lines.map((l) => `<div class="board-tooltip-line">${escapeHtml(l)}</div>`).join('')}
      `;
      this.hoverEl.style.display = 'block';
      const tipW = this.hoverEl.offsetWidth || 280;
      const tipH = this.hoverEl.offsetHeight || 72;

      let left = Math.min(window.innerWidth - tipW - 14, p.clientX + 18);
      let top = Math.max(12, Math.min(window.innerHeight - tipH - 12, p.clientY - 14));

      // Phase 3B (Section 3): Tooltip must NEVER cover Move, Rest, End Turn, or Scout action buttons!
      const actEl = this.hudOverlay.querySelector('.action-buttons');
      if (actEl) {
        const ar = actEl.getBoundingClientRect();
        const pad = 12;
        const overlapsX = left < ar.right + pad && left + tipW > ar.left - pad;
        const overlapsY = top < ar.bottom + pad && top + tipH > ar.top - pad;
        if (overlapsX && overlapsY) {
          // Move tooltip cleanly above the action buttons (or to the left if near top)
          const aboveTop = ar.top - tipH - pad;
          if (aboveTop >= 12) {
            top = aboveTop;
          } else {
            left = Math.max(12, ar.left - tipW - pad);
          }
        }
      }

      this.hoverEl.style.left = `${Math.round(left)}px`;
      this.hoverEl.style.top = `${Math.round(top)}px`;
    };

    const nextKey = `${payload.title}::${payload.lines.join('|')}`;
    const alreadyVisible = Boolean(this.hoverEl && this.hoverEl.style.display === 'block');
    if (alreadyVisible && this.lastHoverKey === nextKey) {
      applyTooltip(payload);
      return;
    }

    this.lastHoverKey = nextKey;
    if (this.hoverDelayTimer) window.clearTimeout(this.hoverDelayTimer);
    // Phase 3B (Section 3): Tooltips appear after a short 0.3s delay and disappear immediately when mouse leaves!
    this.hoverDelayTimer = window.setTimeout(() => {
      this.hoverDelayTimer = null;
      if (this.lastHoverKey === nextKey) {
        applyTooltip(payload);
      }
    }, 300);
  }

  private isMyTurn(): boolean {
    if (this.isSinglePlayer || !this.room || !this.wsConnected) return true;
    if (this.room.pausedByDisconnect) return false;
    const active = getActiveExplorer(this.state);
    const me = this.room.players.find((p) => p.id === this.myPlayerId);
    return Boolean(me && me.explorerId === active.id);
  }

  private dispatchAction(
    action:
      | { kind: 'move'; coord: Coord; confirmGamble?: boolean }
      | { kind: 'scout'; coord: Coord }
      | { kind: 'choose_stance'; stanceId: StanceId }
      | { kind: 'play_card'; cardInstanceId: string; target?: ActionTarget }
      | { kind: 'basic_attack'; target: ActionTarget }
      | { kind: 'rest' }
      | { kind: 'buy_market'; itemId: string }
      | { kind: 'upgrade_card'; cardId: string; upgradeKind: 'power' | 'range' }
      | { kind: 'use_healing_spring' }
      | { kind: 'adopt_pet' }
      | { kind: 'activate_watchtower' }
      | { kind: 'use_altar' }
      | { kind: 'use_well' }
      | { kind: 'use_shrine'; choiceId: string }
      | { kind: 'choose_relic'; cardId: string }
      | { kind: 'equip_gear'; cardId: string; slot: GearSlot }
      | { kind: 'unequip_gear'; slot: GearSlot }
      | { kind: 'end_turn' }
  ): void {
    if (this.bossDefeatSequenceActive) return;
    if (!this.isSinglePlayer && this.room && this.wsConnected) {
      if (!this.isMyTurn()) {
        const active = getActiveExplorer(this.state);
        this.showToast(
          this.room.pausedByDisconnect
            ? `Paused: waiting for ${this.room.disconnectedPlayerName ?? 'player'} to reconnect.`
            : `Wait for ${active.name}'s turn.`
        );
        return;
      }
      this.sendWs({ type: 'action', action });
      return;
    }

    // Single-player local rules engine execution
    const prevState = this.state;
    const active = getActiveExplorer(this.state);
    const prevPos = { ...active.position };

    if (action.kind === 'scout') {
      const res = scoutTile(this.state, active.id, action.coord, this.content);
      if (!res.ok) return this.showToast(res.error ?? 'Cannot scout that tile.');
      this.state = res.state;
      const used = this.state.scoutingUsed ?? 0;
      const maxS = this.state.scoutingMax ?? 6;
      if (used >= maxS || getActiveExplorer(this.state).arcs < 1) {
        this.mode = { kind: 'move' };
      }
      this.sound.play('card_played');
      this.boardScene.spawnFloatingLabel(action.coord, 'Scouted', '#6ce6d8', 40);
      this.syncAll();
      this.processEventFeedback(prevState, res.events);
      return;
    }
    if (action.kind === 'choose_stance') {
      const res = chooseStance(this.state, active.id, action.stanceId, this.content);
      if (!res.ok) return this.showToast(res.error ?? 'Cannot change stance right now.');
      this.state = res.state;
      this.syncAll();
      this.processEventFeedback(prevState, res.events);
      return;
    }
    if (action.kind === 'use_altar') {
      const res = useAltar(this.state, active.id, this.content);
      if (!res.ok) return this.showToast(res.error ?? 'Cannot use Altar.');
      this.state = res.state;
      this.altarOpen = false;
      this.syncAll();
      this.processEventFeedback(prevState, res.events);
      return;
    }
    if (action.kind === 'use_well') {
      const res = useWell(this.state, active.id, this.content);
      if (!res.ok) return this.showToast(res.error ?? 'Cannot use Well.');
      this.state = res.state;
      this.syncAll();
      this.processEventFeedback(prevState, res.events);
      return;
    }
    if (action.kind === 'move') {
      const res = moveExplorerAlongPath(this.state, active.id, action.coord, this.content, {
        confirmGamble: action.confirmGamble
      });
      if (!res.ok) return this.showToast(res.error ?? 'Not enough Speed.');
      this.state = res.state;
      const movedExp = getActiveExplorer(this.state);
      const stoodTile = this.state.tiles[coordKey(movedExp.position)];
      if (!this.state.chapterMode && stoodTile?.feature === 'market') this.marketOpen = true;
      if (stoodTile?.feature === 'healing_spring') this.springOpen = true;
      if (stoodTile?.feature === 'pet_den') this.petDenOpen = true;
      if (stoodTile?.feature === 'watchtower') this.watchtowerOpen = true;
      if (stoodTile?.feature === 'altar' && !stoodTile.featureUsed) this.altarOpen = true;
      if (stoodTile?.feature === 'shrine' && !stoodTile.shrineUsed) this.shrineOpen = true;
      this.handleRunEndIfNeeded();
      this.syncAll();
      this.processEventFeedback(prevState, res.events);
      return;
    }
    if (action.kind === 'rest') {
      const res = restExplorer(this.state, active.id, this.content);
      if (!res.ok) return this.showToast(res.error ?? 'Cannot rest right now.');
      this.state = res.state;
      this.syncAll();
      this.processEventFeedback(prevState, res.events);
      return;
    }
    if (action.kind === 'buy_market') {
      const res = buyMarketItem(this.state, active.id, action.itemId, this.content);
      if (!res.ok) return this.showToast(res.error ?? 'Purchase failed.');
      this.state = res.state;
      this.syncAll();
      this.processEventFeedback(prevState, res.events);
      return;
    }
    if (action.kind === 'upgrade_card') {
      const res = upgradeCardAtMarket(this.state, active.id, action.cardId, action.upgradeKind, this.content);
      if (!res.ok) return this.showToast(res.error ?? 'Card upgrade failed.');
      this.state = res.state;
      this.syncAll();
      this.processEventFeedback(prevState, res.events);
      return;
    }
    if (action.kind === 'use_healing_spring') {
      const res = useHealingSpring(this.state, active.id, this.content);
      if (!res.ok) return this.showToast(res.error ?? 'Cannot use Healing Spring.');
      this.state = res.state;
      this.syncAll();
      this.processEventFeedback(prevState, res.events);
      return;
    }
    if (action.kind === 'adopt_pet') {
      const res = adoptPetAtDen(this.state, active.id, this.content);
      if (!res.ok) return this.showToast(res.error ?? 'Cannot adopt pet.');
      this.state = res.state;
      this.petDenOpen = false;
      this.syncAll();
      this.processEventFeedback(prevState, res.events);
      return;
    }
    if (action.kind === 'activate_watchtower') {
      const res = activateWatchtower(this.state, active.id, this.content);
      if (!res.ok) return this.showToast(res.error ?? 'Cannot use Watchtower.');
      this.state = res.state;
      this.syncAll();
      this.processEventFeedback(prevState, res.events);
      return;
    }
    if (action.kind === 'use_shrine') {
      const res = useShrine(this.state, active.id, action.choiceId, this.content);
      if (!res.ok) return this.showToast(res.error ?? 'Shrine failed.');
      this.state = res.state;
      this.shrineOpen = false;
      this.syncAll();
      this.processEventFeedback(prevState, res.events);
      return;
    }
    if (action.kind === 'choose_relic') {
      const res = chooseRelicCard(this.state, active.id, action.cardId, this.content);
      if (!res.ok) return this.showToast(res.error ?? 'Relic choice failed.');
      this.state = res.state;
      this.syncAll();
      this.processEventFeedback(prevState, res.events);
      return;
    }
    if (action.kind === 'equip_gear') {
      const res = equipEarnedCard(this.state, active.id, action.cardId, action.slot, this.content);
      if (!res.ok) return this.showToast(res.error ?? 'Could not equip card.');
      this.state = res.state;
      this.syncAll();
      this.processEventFeedback(prevState, res.events);
      return;
    }
    if (action.kind === 'unequip_gear') {
      const res = unequipGearSlot(this.state, active.id, action.slot, this.content);
      if (!res.ok) return this.showToast(res.error ?? 'Could not unequip slot.');
      this.state = res.state;
      this.syncAll();
      this.processEventFeedback(prevState, res.events);
      return;
    }
    if (action.kind === 'basic_attack') {
      const res = basicStrike(this.state, active.id, action.target, this.content);
      if (!res.ok) return this.showToast(res.error ?? 'Basic Attack failed.');
      this.state = res.state;
      this.mode = { kind: 'move' };
      this.handleRunEndIfNeeded();
      this.syncAll();
      this.playConfirmedCombatFx(prevPos, 'melee', action.target, res.events);
      this.processEventFeedback(prevState, res.events);
      return;
    }
    if (action.kind === 'play_card') {
      const cardInst = active.hand.find((c) => c.instanceId === action.cardInstanceId);
      const cardDef = cardInst ? this.content.cards.get(cardInst.cardId) : undefined;
      const res = playCard(this.state, active.id, action.cardInstanceId, action.target, this.content);
      if (!res.ok) return this.showToast(res.error ?? 'Card could not be played.');
      this.state = res.state;
      this.mode = { kind: 'move' };
      this.handleRunEndIfNeeded();
      this.syncAll();
      const fxKind = cardDef?.effect.isBowShot ? 'ranged' : cardDef?.effect.damage ? 'melee' : 'magic';
      this.playConfirmedCombatFx(prevPos, fxKind, action.target, res.events);
      this.processEventFeedback(prevState, res.events);
      return;
    }
    if (action.kind === 'end_turn') {
      const res = endTurn(this.state, this.content);
      if (!res.ok) return this.showToast(res.error ?? 'Cannot end turn.');
      this.state = res.state;
      this.mode = { kind: 'move' };
      this.inspectedExplorerId = getActiveExplorer(this.state).id;
      this.handleRunEndIfNeeded();
      this.syncAll();
      this.processEventFeedback(prevState, res.events);
    }
  }

  private playConfirmedCombatFx(
    attackerPos: Coord,
    kind: 'melee' | 'ranged' | 'magic',
    target: ActionTarget | undefined,
    events: GameState['events'],
    colorHex?: string
  ): void {
    const dmgEvents = events.filter((e) => e.type === 'monster_damaged' || e.type === 'beast_damaged' || e.type === 'nest_damaged');
    if (dmgEvents.length > 0) {
      this.sound.play('hit');
      for (const dmgEv of dmgEvents) {
        const dmgNum = typeof dmgEv.data?.damage === 'number' ? `-${dmgEv.data.damage}` : undefined;
        const formBonus = typeof dmgEv.data?.formationBonus === 'number' ? dmgEv.data.formationBonus : 0;
        const coord = (dmgEv.data?.coord as Coord | undefined) ?? attackerPos;
        const spriteId =
          dmgEv.type === 'beast_damaged'
            ? 'boss_titan'
            : dmgEv.data?.monsterId
              ? `mob_${String(dmgEv.data.monsterId)}`
              : undefined;
        this.boardScene.queueAttackEffect({
          kind,
          from: attackerPos,
          to: coord,
          colorHex,
          targetSpriteId: spriteId,
          floatingText: dmgNum,
          floatingColor: kind === 'magic' ? '#9be28d' : '#ffcf86',
          formationText: !this.state.isSinglePlayer && formBonus > 0 ? `Formation +${formBonus}` : undefined
        });
      }
      return;
    }

    let toCoord: Coord = attackerPos;
    let targetSpriteId: string | undefined;
    if (target?.explorerId) {
      const ally = this.state.explorers.find((x) => x.id === target.explorerId);
      toCoord = ally?.position ?? attackerPos;
      targetSpriteId = `exp_${target.explorerId}`;
    } else if (target?.coord) {
      toCoord = target.coord;
    }
    this.boardScene.queueAttackEffect({
      kind,
      from: attackerPos,
      to: toCoord,
      colorHex,
      targetSpriteId
    });
  }

  private handleTileClick(coord: Coord): void {
    if (this.bossDefeatSequenceActive) return;
    if (this.screen !== 'game' || this.state.status !== 'active') return;
    const active = getActiveExplorer(this.state);

    if (this.mode.kind === 'scout') {
      this.dispatchAction({ kind: 'scout', coord });
      return;
    }

    if (this.mode.kind === 'card') {
      const def = this.content.cards.get(this.mode.cardId);
      if (def?.targeting === 'adjacent_tile') {
        this.dispatchAction({ kind: 'play_card', cardInstanceId: this.mode.cardInstanceId, target: { coord } });
        return;
      }
      this.cancelSelection();
      return;
    }

    if (this.mode.kind === 'basic_strike') {
      this.cancelSelection();
      return;
    }

    const reachable = getReachableTiles(this.state, active.id, this.content);
    const info = reachable.get(coordKey(coord));
    if (!info || info.path.length === 0) {
      // Phase 1.3: Show clear rejection toast on unreachable move click
      if (coord.x !== active.position.x || coord.y !== active.position.y) {
        const clickedTile = this.state.tiles[coordKey(coord)];
        if (!this.state.chapterMode && clickedTile?.feature === 'market' && coord.x === active.position.x && coord.y === active.position.y) {
          this.marketOpen = true;
          this.renderGameHud();
          return;
        }
        if (active.speedRemaining <= 0) {
          this.showToast('Not enough Speed.');
        } else if (clickedTile?.obstacle && !clickedTile.crossing) {
          this.showToast('That tile is blocked by an obstacle.');
        } else {
          this.showToast('Not enough Speed to reach that tile.');
        }
      }
      return;
    }

    // Stage 4 (Section 4): If stepping onto an adjacent unentered gamble tile, show the confirm box with odds!
    const destTile = this.state.tiles[coordKey(coord)];
    if (destTile && !destTile.entered && destTile.gambleId && manhattanDistance(active.position, coord) === 1) {
      const opt =
        this.content.gambles.options.find((o) => o.id === destTile.gambleId) ?? this.content.gambles.options[0];
      if (opt) {
        this.pendingGambleConfirm = { coord, option: opt };
        this.renderGameHud();
        return;
      }
    }

    this.dispatchAction({ kind: 'move', coord });
  }

  private handleTargetEnemy(target: ActionTarget): void {
    if (this.bossDefeatSequenceActive) return;
    if (this.screen !== 'game' || this.state.status !== 'active') return;
    if (this.mode.kind === 'basic_strike') {
      this.dispatchAction({ kind: 'basic_attack', target });
      return;
    }
    if (this.mode.kind === 'card') {
      this.dispatchAction({ kind: 'play_card', cardInstanceId: this.mode.cardInstanceId, target });
    }
  }

  private handleTargetAlly(explorerId: string): void {
    if (this.bossDefeatSequenceActive) return;
    if (this.screen !== 'game' || this.state.status !== 'active' || this.mode.kind !== 'card') return;
    this.dispatchAction({ kind: 'play_card', cardInstanceId: this.mode.cardInstanceId, target: { explorerId } });
  }

  private handleCardClick(item: DisplayCardItem): void {
    if (this.bossDefeatSequenceActive) return;
    if (this.state.status !== 'active') return;
    if (item.disabled) {
      this.showToast(item.disabledReason ?? 'Card cannot be played right now.');
      return;
    }

    if (item.cardId === 'basic_strike') {
      if (this.mode.kind === 'basic_strike') this.cancelSelection();
      else {
        this.mode = { kind: 'basic_strike' };
        this.syncAll();
      }
      return;
    }

    if (this.mode.kind === 'card' && this.mode.cardInstanceId === item.instanceId) {
      this.cancelSelection();
      return;
    }

    if (item.instanceId) {
      this.mode = { kind: 'card', cardInstanceId: item.instanceId, cardId: item.cardId };
      this.syncAll();
    }
  }

  private confirmSelectedCard(): void {
    if (this.state.status !== 'active') return;
    const active = getActiveExplorer(this.state);

    if (this.mode.kind === 'basic_strike') {
      const adjEnemy = this.state.monsters.find(
        (m) =>
          !m.hidden &&
          Math.abs(m.position.x - active.position.x) + Math.abs(m.position.y - active.position.y) === 1
      );
      if (adjEnemy) {
        this.dispatchAction({ kind: 'basic_attack', target: { monsterId: adjEnemy.id } });
        return;
      }
      if (
        this.state.beast.awakened &&
        !this.state.beast.hiddenByShadow &&
        this.state.beast.health > 0 &&
        Math.abs(this.state.beast.position.x - active.position.x) +
          Math.abs(this.state.beast.position.y - active.position.y) ===
          1
      ) {
        this.dispatchAction({ kind: 'basic_attack', target: { targetBeast: true } });
        return;
      }
      this.showToast('No adjacent enemy in range for Basic Attack.');
      return;
    }

    if (this.mode.kind !== 'card') return;
    const def = this.content.cards.get(this.mode.cardId);
    if (!def) return;

    if (def.targeting === 'self' || def.targeting === 'all_adjacent_enemies' || def.targeting === 'self_or_adjacent_ally') {
      this.dispatchAction({
        kind: 'play_card',
        cardInstanceId: this.mode.cardInstanceId,
        target: def.targeting === 'self_or_adjacent_ally' ? { explorerId: active.id } : undefined
      });
      return;
    }

    const targets = getValidCardTargets(this.state, active.id, def.id, this.content);
    if (targets.length === 1) {
      this.dispatchAction({ kind: 'play_card', cardInstanceId: this.mode.cardInstanceId, target: targets[0] });
      return;
    }
    this.showToast('Click a highlighted target on the board to confirm.');
  }

  private getDisplayCards(active: ExplorerState): DisplayCardItem[] {
    const basicUpg = getCardUpgradeBonus(active, 'basic_strike');
    const items: DisplayCardItem[] = [
      {
        key: 'basic_strike',
        cardId: 'basic_strike',
        instanceId: null,
        name: 'Basic Attack',
        category: 'free',
        arcCost: 0,
        upgraded: basicUpg.powerBonus > 0 || basicUpg.rangeBonus > 0,
        description: `Deal ${this.content.config.basicStrikeDamage + basicUpg.powerBonus} damage to a target within ${this.content.config.basicStrikeRange + basicUpg.rangeBonus} tile(s). Free once per turn.`,
        stats: [
          { icon: 'sword', label: `${this.content.config.basicStrikeDamage + basicUpg.powerBonus}` },
          { icon: 'range', label: `${this.content.config.basicStrikeRange + basicUpg.rangeBonus}` }
        ],
        tag: 'FREE ATTACK',
        disabled: active.usedBasicStrikeThisTurn,
        unaffordable: false,
        disabledReason: 'Basic Attack already used this turn.'
      }
    ];

    for (const inst of active.hand) {
      const def = this.content.cards.get(inst.cardId);
      if (!def) continue;
      const canAfford = active.arcs >= def.arcCost;
      const upg = getCardUpgradeBonus(active, def.id);
      items.push({
        key: inst.instanceId,
        cardId: def.id,
        instanceId: inst.instanceId,
        name: def.name,
        category: def.reusable ? 'reusable' : 'earned',
        arcCost: def.arcCost,
        upgraded: upg.powerBonus > 0 || upg.rangeBonus > 0,
        description: def.description,
        stats: buildCardStats(def, upg),
        tag: this.state.chapterMode
          ? def.reusable
            ? 'SIGNATURE'
            : 'TACTICAL'
          : def.reusable
            ? 'REUSABLE'
            : 'EARNED',
        disabled: !canAfford,
        unaffordable: !canAfford,
        disabledReason: !canAfford ? 'Not enough Arcs' : undefined
      });
    }

    return items;
  }

  private getExplorerSnapshot(def: ExplorerDef): {
    hp: number;
    maxHp: number;
    spd: number;
    arcs: number;
    knockedOut: boolean;
    isActive: boolean;
  } {
    const active = getActiveExplorer(this.state);
    const live = this.state.explorers.find((e) => e.id === def.id);
    if (live) {
      return {
        hp: live.health,
        maxHp: live.maxHealth,
        spd: live.id === active.id ? live.speedRemaining : live.baseSpeed,
        arcs: live.arcs,
        knockedOut: live.knockedOut,
        isActive: live.id === active.id
      };
    }
    return {
      hp: def.maxHealth,
      maxHp: def.maxHealth,
      spd: def.speed,
      arcs: def.startingArcs,
      knockedOut: false,
      isActive: false
    };
  }

  /** Phase D.1: Clean Start Screen with "Single Player" default primary button and "Private Multiplayer". */
  private renderStartScreen(): void {
    const bestScore = readBestScore();
    const unlockedIds = readUnlockedIds();

    this.hudOverlay.innerHTML = `
      <div class="campfire-stage start-screen" style="--fire-glow:0.38">
        <div class="campfire-vignette"></div>
        <div class="start-center-col">
          <img class="start-logo" src="/assets/logo.png" alt="Hollowhearth" />
          <div class="start-tagline flavor-text">Gather by the embers. Chart the Hollow. Hunt the Beast.</div>

          <div class="stone-panel start-menu-panel">
            <button type="button" id="btn-start-single" class="primary start-primary-btn">SINGLE PLAYER</button>
            <p class="start-subcopy">Choose one explorer and face five chapters across the Hollow.</p>

            <div class="start-divider"></div>

            <button type="button" id="btn-start-multiplayer" class="start-secondary-btn">PRIVATE MULTIPLAYER</button>
            <p class="start-subcopy">Create or join a private campfire room with a room code (1 to 6 players).</p>

            ${
              bestScore > 0 || unlockedIds.length > 0
                ? `<div class="start-progress-row num">
                    <span>Best Score: <strong>${bestScore}</strong></span>
                    <span>Unlocks: <strong>${unlockedIds.length}/${this.content.lists.unlocks.length}</strong></span>
                  </div>`
                : ''
            }
          </div>
        </div>
      </div>
    `;

    this.hudOverlay.querySelector('#btn-start-single')?.addEventListener('click', () => {
      this.screen = 'char_select';
      this.renderCharSelect();
    });

    this.hudOverlay.querySelector('#btn-start-multiplayer')?.addEventListener('click', () => {
      this.openPrivateMultiplayerLobby();
    });
  }

  /** Phase D.1: Single-player Character Choice with the 6 explorers (locked portraits & exact stats). */
  private renderCharSelect(): void {
    const selected =
      this.content.explorers.get(this.selectedSoloExplorerId) ?? this.content.lists.explorers[0];
    const reusableDefs = selected.reusableCardIds
      .map((cid) => this.content.cards.get(cid))
      .filter((c): c is CardDef => Boolean(c));

    const cardsHtml = this.content.lists.explorers
      .map((ch) => {
        const isSel = ch.id === selected.id;
        return `
          <button type="button" class="char-pick-card ${isSel ? 'is-selected' : ''}" data-solo-pick="${escapeHtml(ch.id)}" style="--char-accent:${escapeHtml(ch.accentColor)}">
            <div class="char-pick-portrait-wrap">
              <img src="/assets/chars/${escapeHtml(ch.spriteId)}_card.jpg" alt="${escapeHtml(ch.fullName)}" />
            </div>
            <div class="char-pick-body">
              <div class="char-pick-name">${escapeHtml(ch.name)}</div>
              <div class="char-pick-role">${escapeHtml(ch.role)}</div>
              <div class="char-pick-stats num">HP ${ch.maxHealth} | SPD ${ch.speed} | ARCS ${ch.startingArcs}</div>
            </div>
          </button>
        `;
      })
      .join('');

    this.hudOverlay.innerHTML = `
      <div class="campfire-stage char-select-screen" style="--fire-glow:0.38">
        <div class="campfire-vignette"></div>
        <div class="char-select-wrap">
          <div class="char-select-header">
            <img class="char-select-logo" src="/assets/logo.png" alt="Hollowhearth" />
            <h2>Choose Your Explorer</h2>
            <p class="flavor-text">Select one explorer to enter the Hollow alone.</p>
          </div>

          <div class="char-pick-grid" role="list" aria-label="Choose Explorer">
            ${cardsHtml}
          </div>

          <div class="stone-panel char-select-dossier">
            <div class="char-dossier-top">
              <div>
                <h3>${escapeHtml(selected.fullName)}, ${escapeHtml(selected.role)}</h3>
                <div class="flavor-text">${escapeHtml(selected.flavorText)}</div>
              </div>
              <div class="char-dossier-stats num">HP ${selected.maxHealth} | SPD ${selected.speed} | ARCS ${selected.startingArcs}</div>
            </div>
            <div class="char-dossier-cards">
              ${reusableDefs
                .map(
                  (c) =>
                    `<div class="char-dossier-card-line"><strong>${escapeHtml(c.name)} (${c.arcCost} ${c.arcCost === 1 ? 'Arc' : 'Arcs'}):</strong> ${escapeHtml(c.description)}</div>`
                )
                .join('')}
              ${
                selected.passiveName
                  ? `<div class="char-dossier-card-line"><strong>Passive (${escapeHtml(selected.passiveName)}):</strong> ${escapeHtml(selected.passiveDescription ?? '')}</div>`
                  : ''
              }
            </div>
            <div class="char-select-actions">
              <button type="button" id="btn-char-back">BACK</button>
              <button type="button" id="btn-char-begin" class="primary">START RUN AS ${escapeHtml(selected.name.toUpperCase())}</button>
            </div>
          </div>
        </div>
      </div>
    `;

    this.hudOverlay.querySelectorAll<HTMLElement>('[data-solo-pick]').forEach((el) => {
      el.addEventListener('click', () => {
        const id = el.dataset.soloPick;
        if (id) {
          this.selectedSoloExplorerId = id;
          this.renderCharSelect();
        }
      });
    });

    this.hudOverlay.querySelector('#btn-char-back')?.addEventListener('click', () => {
      this.screen = 'start';
      this.renderStartScreen();
    });

    this.hudOverlay.querySelector('#btn-char-begin')?.addEventListener('click', () => {
      this.startSinglePlayerRun(this.selectedSoloExplorerId);
    });
  }

  /** EXACT pre-change Campfire Lobby restored verbatim, powered by private WebSocket lobbies (1-6 players). */
  private renderLobby(): void {
    const players: RoomPlayer[] = this.room?.players ?? [
      { id: 'local', name: 'Aldric', explorerId: 'aldric', ready: false, connected: true, isHost: true }
    ];
    const me = players.find((p) => p.id === this.myPlayerId) ?? players[0];
    const isHost = Boolean(this.room ? this.room.hostPlayerId === this.myPlayerId : true);
    const roomMode: 'coop' | 'race' = this.room?.mode ?? 'coop';
    const roomCode = this.room?.code ?? 'CONNECT';
    const maxPlayers = this.room?.maxPlayers ?? (roomMode === 'race' ? 2 : this.content.config.maxPlayers);

    const selectedChar =
      this.content.explorers.get(me?.explorerId ?? 'aldric') ?? this.content.lists.explorers[0];

    const takenByOthers = new Set(players.filter((p) => p.id !== me?.id).map((p) => p.explorerId));

    const renderCornerBanner = (idx: number) => {
      const p = players[idx];
      if (!p) {
        return `
          <div class="corner-banner" style="opacity:0.52">
            <div class="corner-portrait" style="display:flex;align-items:center;justify-content:center;color:var(--text-muted)">?</div>
            <div>
              <div style="font-weight:700;font-size:13px">Explorer ${idx + 1}</div>
              <div style="font-size:11.5px;color:var(--text-muted)">Invite with code</div>
            </div>
          </div>`;
      }
      const ch = this.content.explorers.get(p.explorerId);
      const portraitSrc = ch ? `/assets/chars/${ch.spriteId}_card.jpg` : '';
      const statusText = !p.connected ? 'OFFLINE' : p.isHost ? 'HOST' : p.ready ? 'READY' : 'JOINED';
      return `
        <div class="corner-banner ${p.ready || p.isHost ? 'ready' : ''}">
          ${
            portraitSrc
              ? `<img class="corner-portrait" src="${portraitSrc}" alt="${escapeHtml(ch!.fullName)}" style="--accent:${ch!.accentColor}" />`
              : `<div class="corner-portrait"></div>`
          }
          <div style="flex:1">
            <div style="font-weight:700;font-size:13px;color:var(--gold-bright)">${escapeHtml(p.name)}</div>
            <div style="font-size:11.5px;color:var(--text-body)">${ch ? escapeHtml(ch.fullName) : 'Selecting Explorer'}</div>
          </div>
          <span class="num" style="font-size:10.5px;font-weight:700;color:${p.isHost || p.ready ? '#ffe294' : '#9c9285'}">${statusText}</span>
        </div>`;
    };

    const actorsHtml = players
      .map((p, idx) => {
        const ch = this.content.explorers.get(p.explorerId);
        if (!ch) return '';
        const isMe = p.id === me?.id;
        return `
          <div class="campfire-actor slot-${idx} ${p.ready || p.isHost ? 'ready' : ''}">
            <div class="actor-tag">${isMe ? '◀ ' : ''}${escapeHtml(p.name.toUpperCase())}${isMe ? ' ▶' : ''}</div>
            <img class="standee" src="/assets/chars/${ch.spriteId}.png" alt="${escapeHtml(ch.fullName)}" />
            <div class="actor-shadow"></div>
          </div>`;
      })
      .join('');

    const rosterHtml = this.content.lists.explorers
      .map((ch) => {
        const isMine = me?.explorerId === ch.id;
        const isTaken = takenByOthers.has(ch.id);
        return `
          <div class="roster-tile ${isMine ? 'selected' : ''} ${isTaken ? 'taken' : ''}" data-pick-char="${escapeHtml(ch.id)}" title="${escapeHtml(ch.fullName)}">
            <img src="/assets/chars/${ch.spriteId}_card.jpg" alt="${escapeHtml(ch.fullName)}" />
            <div class="roster-name">${escapeHtml(ch.name.toUpperCase())}</div>
          </div>`;
      })
      .join('');

    const reusableDefs = selectedChar.reusableCardIds
      .map((cid) => this.content.cards.get(cid))
      .filter((c): c is CardDef => Boolean(c));

    const leftSlots = players.length > 4 ? [0, 1, 4] : [0, 1];
    const rightSlots = players.length > 5 ? [2, 3, 5] : [2, 3];

    this.hudOverlay.innerHTML = `
      <div class="campfire-stage" style="--fire-glow:0.38">
        <div class="campfire-vignette"></div>

        <div class="lobby-top-bar">
          <div class="lobby-corner-group">
            ${leftSlots.map((idx) => renderCornerBanner(idx)).join('')}
          </div>

          <div class="lobby-center-header">
            <img src="/assets/logo.png" alt="Hollowhearth" />
            <div class="lobby-code-mode-row">
              <span class="room-code-pill">
                <span>Code:</span>
                <strong class="num" id="lobby-room-code" style="color:var(--gold-bright)">${escapeHtml(roomCode)}</strong>
                <span class="num" style="color:var(--text-muted)">${players.length}/${maxPlayers}</span>
              </span>
              <span class="lobby-mode-pill" role="group" aria-label="Room Mode">
                <button type="button" id="btn-mode-coop" class="lobby-mode-btn ${roomMode === 'coop' ? 'is-active' : ''}" ${!isHost ? 'disabled' : ''}>CO-OP</button>
                <button type="button" id="btn-mode-race" class="lobby-mode-btn ${roomMode === 'race' ? 'is-active' : ''}" ${!isHost ? 'disabled' : ''}>RACE (2P)</button>
              </span>
            </div>
            <div class="lobby-join-bar">
              <input id="input-join-code" class="lobby-code-input" maxlength="6" placeholder="ROOM CODE" value="${escapeHtml(this.joinCodeDraft)}" />
              <button id="btn-join-room">JOIN</button>
              <button id="btn-new-private-room">NEW ROOM</button>
              <button id="btn-back-start">BACK</button>
            </div>
          </div>

          <div class="lobby-corner-group" style="align-items:flex-end">
            ${rightSlots.map((idx) => renderCornerBanner(idx)).join('')}
          </div>
        </div>

        <div class="campfire-circle">${actorsHtml}</div>

        <div class="lobby-bottom-dock">
          <div class="stone-panel roster-strip">
            <div class="row" style="justify-content:space-between">
              <h3 style="font-size:15px">Choose Your Explorer</h3>
              ${
                isHost
                  ? `<button id="lobby-start" class="primary" ${roomMode === 'race' ? (players.length !== 2 ? 'disabled' : '') : players.length < 1 ? 'disabled' : ''}>${roomMode === 'race' ? 'START RACE' : 'START GAME'}</button>`
                  : `<button id="lobby-ready" class="${me?.ready ? '' : 'primary'}">${me?.ready ? 'UNREADY' : 'READY'}</button>`
              }
            </div>
            <div class="roster-grid">${rosterHtml}</div>
          </div>

          <div class="stone-panel dossier-panel">
            <div class="row" style="justify-content:space-between;align-items:baseline">
              <h3 style="font-size:16px">${escapeHtml(selectedChar.fullName)}, ${escapeHtml(selectedChar.role)}</h3>
              <span class="num" style="font-size:12px;color:var(--gold-bright)">HP ${selectedChar.maxHealth} | SPD ${selectedChar.speed} | ARCS ${selectedChar.startingArcs}</span>
            </div>
            <div class="flavor-text" style="font-size:14px">${escapeHtml(selectedChar.flavorText)}</div>
            ${reusableDefs
              .map(
                (c) =>
                  `<div style="font-size:12.5px"><strong style="color:var(--gold-heading)">Reusable (${escapeHtml(c.name)}, ${c.arcCost} ${c.arcCost === 1 ? 'Arc' : 'Arcs'}):</strong> ${escapeHtml(c.description)}</div>`
              )
              .join('')}
            ${
              selectedChar.passiveName
                ? `<div style="font-size:12.5px"><strong style="color:var(--gold-heading)">Passive (${escapeHtml(selectedChar.passiveName)}):</strong> ${escapeHtml(selectedChar.passiveDescription ?? '')}</div>`
                : ''
            }
          </div>
        </div>
      </div>
    `;

    const codeInput = this.hudOverlay.querySelector<HTMLInputElement>('#input-join-code');
    codeInput?.addEventListener('input', () => {
      this.joinCodeDraft = codeInput.value.toUpperCase();
    });

    this.hudOverlay.querySelector('#btn-join-room')?.addEventListener('click', () => {
      const code = (codeInput?.value ?? this.joinCodeDraft).trim().toUpperCase();
      if (!code) return this.showToast('Enter a private room code to join.');
      if (!this.sendWs({ type: 'join_room', code, name: this.requestedPlayerName })) {
        this.showToast('Connecting to server...', 'info');
      }
    });

    this.hudOverlay.querySelector('#btn-mode-coop')?.addEventListener('click', () => {
      if (this.wsConnected && this.room) {
        this.sendWs({ type: 'set_mode', mode: 'coop' });
      }
    });

    this.hudOverlay.querySelector('#btn-mode-race')?.addEventListener('click', () => {
      if (this.wsConnected && this.room) {
        this.sendWs({ type: 'set_mode', mode: 'race' });
      }
    });

    this.hudOverlay.querySelector('#btn-new-private-room')?.addEventListener('click', () => {
      this.myPlayerId = null;
      this.room = null;
      this.sendWs({ type: 'create_room', name: this.requestedPlayerName || 'Aldric', mode: roomMode });
    });

    this.hudOverlay.querySelector('#btn-back-start')?.addEventListener('click', () => {
      this.screen = 'start';
      this.renderStartScreen();
    });

    this.hudOverlay.querySelectorAll<HTMLElement>('[data-pick-char]').forEach((el) => {
      el.addEventListener('click', () => {
        const pickedId = el.dataset.pickChar;
        if (!pickedId) return;
        if (this.wsConnected && this.room) {
          this.sendWs({ type: 'select_explorer', explorerId: pickedId });
        }
      });
    });

    this.hudOverlay.querySelector('#lobby-ready')?.addEventListener('click', () => {
      this.sendWs({ type: 'toggle_ready' });
    });

    this.hudOverlay.querySelector('#lobby-start')?.addEventListener('click', () => {
      if (this.wsConnected && this.room) {
        this.sendWs({ type: 'start_game' });
      } else {
        this.startSinglePlayerRun();
      }
    });
  }

  private renderGameHud(): void {
    const active = getActiveExplorer(this.state);
    const inspectedDef =
      this.content.explorers.get(this.inspectedExplorerId ?? active.id) ??
      this.content.explorers.get(active.id) ??
      this.content.lists.explorers[0];
    const inspectedSnap = this.getExplorerSnapshot(inspectedDef);
    const roomCode = this.room?.code ?? null;
    const isHost = Boolean(this.room ? this.room.hostPlayerId === this.myPlayerId : true);

    const inspectedLive = this.state.explorers.find((e) => e.id === inspectedDef.id);
    const inspectedStanceDef = this.content.stances.get(inspectedLive?.stance ?? 'standard');
    const isInspectingActive = inspectedLive?.id === active.id;
    const weaponName = inspectedLive?.weaponSlot ? (this.content.cards.get(inspectedLive.weaponSlot)?.name ?? inspectedLive.weaponSlot) : 'Empty';
    const charmName = inspectedLive?.charmSlot ? (this.content.cards.get(inspectedLive.charmSlot)?.name ?? inspectedLive.charmSlot) : 'Empty';
    const petForInspected = this.state.pet && this.state.pet.ownerId === inspectedDef.id ? this.state.pet : null;

    const stanceButtonsHtml =
      isInspectingActive && this.state.status === 'active'
        ? `<div class="stance-picker-row" role="group" aria-label="Turn Stance">
            <span class="stance-picker-label">STANCE</span>
            ${this.content.lists.stances
              .map(
                (st) => `<button type="button" class="stance-btn ${active.stance === st.id ? 'is-active' : ''}" data-pick-stance="${escapeHtml(st.id)}" ${active.movedThisTurn ? 'disabled' : ''} title="${escapeHtml(st.description)}">${escapeHtml(st.name.toUpperCase())}</button>`
              )
              .join('')}
          </div>`
        : '';

    const explorerCardHtml = `
      <section class="explorer-card" aria-label="Explorer Details">
        <div class="explorer-card-header">
          <div class="explorer-identity">
            <img class="explorer-mini-portrait" src="/assets/chars/${escapeHtml(inspectedDef.spriteId)}_card.jpg" alt="${escapeHtml(inspectedDef.fullName)}" style="border-color:${escapeHtml(inspectedDef.accentColor)}" />
            <span class="explorer-name">${escapeHtml(inspectedDef.name)}</span>
            <span class="explorer-role">${escapeHtml(inspectedDef.role)}</span>
            ${
              inspectedStanceDef
                ? `<span class="stance-badge-pill stance-${escapeHtml(inspectedStanceDef.id)}" id="explorer-stance-badge" title="${escapeHtml(inspectedStanceDef.description)}">${escapeHtml(inspectedStanceDef.badge)}</span>`
                : ''
            }
          </div>
          <div class="explorer-stat-row">
            <span class="stat-chip">${iconHeart()}<span>HP ${inspectedSnap.hp}/${inspectedSnap.maxHp}</span></span>
            <span class="stat-sep">|</span>
            <span class="stat-chip">${iconBoot()}<span>SPD ${inspectedSnap.spd}</span></span>
            <span class="stat-sep">|</span>
            <span class="stat-chip">${iconArcCoin()}<span>ARCS ${inspectedSnap.arcs}</span></span>
          </div>
        </div>
        <div class="explorer-card-flavor">${escapeHtml(inspectedDef.flavorText)}</div>
        ${stanceButtonsHtml}
        <div class="explorer-gear-strip">
          <button type="button" class="gear-slot-chip" id="btn-open-gear" title="Equip earned cards into Weapon (+1 dmg) or Charm (+1 Shield)">
            <span>WEAPON: <strong>${escapeHtml(weaponName)}</strong></span>
            <span class="stat-sep">|</span>
            <span>CHARM: <strong>${escapeHtml(charmName)}</strong></span>
          </button>
          ${
            petForInspected
              ? `<span class="pet-status-chip ${petForInspected.knockedOut ? 'is-ko' : ''}" title="${escapeHtml(this.content.pet.firstPassive.description)}${petForInspected.secondAbilityUnlocked ? ` + ${this.content.pet.secondAbility.description}` : ` (${petForInspected.objectivesCompletedWithPet}/${this.content.pet.secondAbilityObjectivesRequired} objectives)`}">
                  ${escapeHtml(petForInspected.name)} ${petForInspected.knockedOut ? 'KO' : `${petForInspected.health}/${petForInspected.maxHealth}`}
                </span>`
              : ''
          }
          ${
            inspectedLive && inspectedLive.scars > 0
              ? `<span class="scar-badge" title="Each Beast hit of 6+ damage inflicts a Scar (-1 max HP, minimum 6).">SCARS ${inspectedLive.scars}</span>`
              : ''
          }
        </div>
      </section>
    `;

    const shownExplorers =
      this.state.isSinglePlayer || this.state.race?.enabled
        ? this.state.explorers
            .map((e) => this.content.explorers.get(e.id))
            .filter((d): d is ExplorerDef => Boolean(d))
        : this.content.lists.explorers;

    const rosterItemsHtml = shownExplorers
      .map((def) => {
        const snap = this.getExplorerSnapshot(def);
        const classes = ['roster-item'];
        if (snap.isActive) classes.push('is-active');
        if (def.id === inspectedDef.id) classes.push('is-inspected');
        if (snap.knockedOut) classes.push('is-knocked-out');
        return `
          <button type="button" class="${classes.join(' ')}" data-inspect-explorer="${escapeHtml(def.id)}">
            <div class="roster-item-top">
              <span class="roster-name-wrap">
                <span class="roster-dot" style="background:${escapeHtml(def.accentColor)}"></span>
                <span class="hud-roster-name">${escapeHtml(def.name)}</span>
              </span>
              ${snap.isActive ? `<span class="roster-turn-pill">Turn</span>` : ''}
            </div>
            <div class="roster-stats">HP ${snap.hp}<span class="stat-sep">|</span>SPD ${snap.spd}<span class="stat-sep">|</span>ARCS ${snap.arcs}</div>
          </button>
        `;
      })
      .join('');

    const metaTagHtml = roomCode
      ? `<div class="code-tag"><span class="round-label">Room</span><span class="code-value">${escapeHtml(roomCode)}</span></div>`
      : '';

    const compass = getLairCompassDirection(this.state);
    const rotDeg = this.boardScene ? this.boardScene.getAngleDeg() : 0;
    // Grid-north in isometric view points up-right (-45deg); add sector*45deg + continuous camera angle
    const needleDeg = compass.sectorIndex * 45 - 45 + rotDeg;
    const chapterNum = this.state.chapter ?? this.currentChapter;

    const topHudHtml = `
      <header class="top-hud">
        ${explorerCardHtml}
        <nav class="hud-roster-strip" aria-label="Explorers">
          <div class="round-tag chapter-counter-tag" id="chapter-counter">
            <span class="round-label">Chapter</span>
            <span class="round-value">Chapter ${chapterNum} of 5</span>
          </div>
          ${metaTagHtml}
          <div class="roster-items-grid">${rosterItemsHtml}</div>
        </nav>
        <div class="corner-actions">
          <div class="lair-compass" id="lair-compass" title="General direction of the boss's lair">
            <div class="compass-dial" aria-hidden="true">
              <svg width="26" height="26" viewBox="0 0 28 28" style="transform: rotate(${needleDeg}deg)">
                <circle cx="14" cy="14" r="11.5" fill="none" stroke="#8b6b37" stroke-width="1.4" opacity="0.75"/>
                <polygon points="14,3 17.5,14 14,12 10.5,14" fill="#f2c96b"/>
                <polygon points="14,25 16.5,14 14,16 11.5,14" fill="#5e6a82"/>
                <circle cx="14" cy="14" r="2" fill="#efe6d2"/>
              </svg>
            </div>
            <div class="compass-meta">
              <span class="compass-kicker">LAIR</span>
              <span class="compass-dir">${escapeHtml(compass.label)}</span>
            </div>
          </div>
          <div class="zoom-controls-pill" aria-label="Map Zoom Controls">
            <button type="button" class="zoom-btn" id="btn-zoom-out" title="Zoom Out (-)" aria-label="Zoom Out">−</button>
            <span class="zoom-readout num" id="zoom-readout">${this.currentZoom.toFixed(1)}x</span>
            <button type="button" class="zoom-btn" id="btn-zoom-in" title="Zoom In (+)" aria-label="Zoom In">+</button>
            <button type="button" class="zoom-btn zoom-reset-btn" id="btn-reset-view" title="Reset View (0)">RESET</button>
            <button type="button" class="zoom-btn zoom-reset-btn" id="btn-open-settings" title="Settings & Sound" aria-label="Settings">${this.sound.isEnabled() ? 'SFX ON' : 'SFX OFF'}</button>
          </div>
        </div>
      </header>
    `;

    // Stage 3: Race Mode HUD bar OR Phase D.3 Round Objective bar
    const race = this.state.race?.enabled ? this.state.race : null;
    const myEndedRaceTurn = Boolean(race && race.endedTurnIds.includes(active.id));
    const rivalExplorer = race ? this.state.explorers.find((e) => e.id !== active.id) ?? null : null;
    const threatsRemaining = this.state.monsters.length + (this.state.beast.health > 0 ? 1 : 0);
    const obj = this.state.currentObjective;
    const objectiveBarHtml = race
      ? `
        <div class="objective-bar race-status-bar" role="status" aria-label="Race Status">
          <span class="objective-kicker">RACE MODE</span>
          <span class="objective-desc">Threats Left: <strong class="num">${threatsRemaining}</strong> · Kills: <strong class="num">${race.killsByExplorer[active.id] ?? 0}</strong>${rivalExplorer ? ` · Rival ${escapeHtml(rivalExplorer.name)}: <strong class="num">HP ${rivalExplorer.health}/${rivalExplorer.maxHealth}</strong>` : ''}</span>
          <span class="objective-reward">${myEndedRaceTurn ? 'WAITING FOR RIVAL' : `SEED ${escapeHtml(this.state.seed)}`}</span>
        </div>
      `
      : obj
      ? `
        <div class="objective-bar ${obj.completed ? 'is-complete' : ''}" role="status" aria-label="Round Objective">
          <span class="objective-kicker">${obj.completed ? 'OBJECTIVE COMPLETE' : 'ROUND OBJECTIVE'}</span>
          <span class="objective-desc">${escapeHtml(obj.description)}</span>
          <span class="objective-reward">+${obj.rewardArcs} Arc</span>
        </div>
      `
      : '';

    // Phase 3.4: Ember Tide Warning pill beside/under Round Objective
    const tideBannerHtml = this.state.emberTideWarningCoord
      ? `<div class="tide-warning-pill" role="alert">EMBER TIDE WARNING: Highlighted edge tile turns to lava next round!</div>`
      : '';

    const beastBannerHtml = this.beastBanner
      ? `
        <div class="beast-banner" id="beast-banner" role="alert">
          <div class="beast-banner-title">${escapeHtml(this.beastBanner.title)}</div>
          <div class="beast-banner-line">${escapeHtml(this.beastBanner.line)}</div>
        </div>
      `
      : '';

    const staggerBannerHtml = this.staggerBanner
      ? `<div class="stagger-banner" id="stagger-banner" role="alert">${escapeHtml(this.staggerBanner)}</div>`
      : '';

    const pauseBannerHtml = this.room?.pausedByDisconnect
      ? `<div class="pause-banner">Paused: waiting for ${escapeHtml(this.room.disconnectedPlayerName ?? 'player')} to reconnect (Code: ${escapeHtml(roomCode ?? '')}).</div>`
      : '';

    const rotateButtonsHtml = `
      <div class="rotate-controls-layer" aria-label="Camera Rotation">
        <button type="button" class="rotate-btn" id="btn-rotate-left" title="Rotate Left 15° (Hold Q or Right-Drag)" aria-label="Rotate Left 15 degrees">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>
          <span class="rotate-key">Q</span>
        </button>
        <button type="button" class="rotate-btn" id="btn-rotate-right" title="Rotate Right 15° (Hold E or Right-Drag)" aria-label="Rotate Right 15 degrees">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/></svg>
          <span class="rotate-key">E</span>
        </button>
      </div>
    `;

    let selectionBarHtml = '';
    if (this.mode.kind === 'basic_strike') {
      selectionBarHtml = `
        <div class="selection-bar">
          <span>Selected <strong>Basic Attack</strong>: click an adjacent target or confirm.</span>
          <button type="button" class="sel-btn confirm" id="btn-confirm-card">Confirm</button>
          <button type="button" class="sel-btn cancel" id="btn-cancel-card">Cancel</button>
        </div>
      `;
    } else if (this.mode.kind === 'card') {
      const def = this.content.cards.get(this.mode.cardId);
      if (def) {
        const hint =
          def.targeting === 'self'
            ? 'confirm to play on yourself.'
            : def.targeting === 'all_adjacent_enemies'
              ? 'confirm to strike every adjacent enemy.'
              : def.targeting === 'adjacent_tile'
                ? 'click a highlighted tile to place a Monument.'
                : 'click a highlighted target on the board.';
        selectionBarHtml = `
          <div class="selection-bar">
            <span>Selected <strong>${escapeHtml(def.name)}</strong>: ${hint}</span>
            <button type="button" class="sel-btn confirm" id="btn-confirm-card">Confirm</button>
            <button type="button" class="sel-btn cancel" id="btn-cancel-card">Cancel</button>
          </div>
        `;
      }
    }

    const displayCards = this.getDisplayCards(active);
    const cardsHtml = displayCards
      .map((item) => {
        const isSelected =
          (item.cardId === 'basic_strike' && this.mode.kind === 'basic_strike') ||
          (this.mode.kind === 'card' && this.mode.cardInstanceId === item.instanceId);
        const cls = ['game-card', `type-${item.category}`];
        if (isSelected) cls.push('is-selected');
        if (item.disabled) cls.push('is-disabled');
        if (item.unaffordable) cls.push('is-unaffordable');

        const costGemCls = ['card-cost-gem'];
        if (item.arcCost === 0) costGemCls.push('is-free');
        if (item.unaffordable) costGemCls.push('unaffordable');

        const statsHtml = item.stats
          .map((s) => `<span class="card-stat-pill">${iconStatMini(s.icon)}<span>${escapeHtml(s.label)}</span></span>`)
          .join('');

        return `
          <button
            type="button"
            class="${cls.join(' ')}"
            data-card-key="${escapeHtml(item.key)}"
            ${item.disabledReason ? `title="${escapeHtml(item.disabledReason)}"` : ''}
          >
            ${item.unaffordable ? `<span class="unaffordable-hover-tip">Not enough Arcs</span>` : ''}
            <div class="${costGemCls.join(' ')}" title="${item.arcCost} Arcs">
              <span class="card-cost-num">${item.arcCost}</span>
            </div>
            ${item.upgraded ? `<span class="card-upg-badge" title="Upgraded at Market">+1</span>` : ''}
            <div class="card-art"><img class="card-art-img" src="${escapeHtml(getCardArtPath(item.cardId))}" alt="${escapeHtml(item.name)}" /></div>
            <div class="card-banner">
              <div class="card-title">${escapeHtml(item.name)}</div>
            </div>
            <div class="card-stats">${statsHtml}</div>
            <div class="card-parchment">
              <div class="card-desc">${escapeHtml(item.description)}</div>
              <div class="card-tag">${escapeHtml(item.tag)}</div>
            </div>
          </button>
        `;
      })
      .join('');

    const deckSummaryHtml = this.state.chapterMode
      ? `<span class="legend-item" id="deck-pile-pill" style="color:#e6c47a;font-weight:700;letter-spacing:0.05em;">DRAW ${active.deck.length} &middot; DISCARD ${active.discard.length}</span>`
      : '';
    const legendHtml = `
      <div class="card-icon-legend" aria-label="Card Icon Legend">
        ${deckSummaryHtml}
        <span class="legend-item">${iconArcCoin('stat-icon arcs')}<span>Arc cost</span></span>
        <span class="legend-item">${iconStatMini('sword')}<span>Damage</span></span>
        <span class="legend-item">${iconStatMini('range')}<span>Range</span></span>
        <span class="legend-item">${iconStatMini('shield')}<span>Shield</span></span>
        <span class="legend-item">${iconStatMini('heal')}<span>Healing</span></span>
      </div>
    `;

    // Phase 2.1: Rest button next to Move & End Turn (shows Arc cost, dimmed with clear reason when unusable)
    const enemyAdjForRest =
      this.state.monsters.some((m) => !m.hidden && manhattanDistance(active.position, m.position) <= 1) ||
      (this.state.beast.awakened && this.state.beast.health > 0 && manhattanDistance(active.position, this.state.beast.position) <= 1);
    const restCost = this.content.config.restArcCost;
    const restDisabledReason = active.usedRestThisTurn
      ? 'Already rested this turn.'
      : enemyAdjForRest
        ? 'Cannot rest while an enemy is adjacent.'
        : active.arcs < restCost
          ? 'Not enough Arcs.'
          : null;

    const onMarket =
      active.position.x === this.state.marketPosition.x && active.position.y === this.state.marketPosition.y;
    const onSpring =
      active.position.x === this.state.healingSpringPosition.x &&
      active.position.y === this.state.healingSpringPosition.y;
    const onPetDen =
      active.position.x === this.state.petDenPosition.x && active.position.y === this.state.petDenPosition.y;
    const onWatchtower =
      active.position.x === this.state.watchtowerPosition.x && active.position.y === this.state.watchtowerPosition.y;
    const activeTile = this.state.tiles[coordKey(active.position)];
    const onUnusedShrine = activeTile?.feature === 'shrine' && !activeTile.shrineUsed;
    const onUnusedAltar = activeTile?.feature === 'altar' && !activeTile.featureUsed;
    const onUnusedWell = activeTile?.feature === 'well' && !activeTile.featureUsed;

    const bottomHudHtml = `
      <footer class="bottom-hud">
        <div class="bottom-hud-main">
          <div class="hand-stage">
            ${selectionBarHtml}
            <div class="card-hand" role="list" aria-label="Card Hand">
              ${cardsHtml}
            </div>
          </div>
          <div class="action-buttons">
            ${!this.state.chapterMode && onMarket ? `<button type="button" class="action-btn market-btn" id="btn-open-market">MARKET</button>` : ''}
            ${onSpring ? `<button type="button" class="action-btn shrine-btn" id="btn-open-spring">SPRING</button>` : ''}
            ${onPetDen ? `<button type="button" class="action-btn market-btn" id="btn-open-pet-den">PET DEN</button>` : ''}
            ${onWatchtower ? `<button type="button" class="action-btn shrine-btn" id="btn-open-watchtower">WATCHTOWER</button>` : ''}
            ${onUnusedAltar ? `<button type="button" class="action-btn market-btn" id="btn-open-altar">ALTAR (${this.content.mapFeatures.altar.arcCost} ARCS)</button>` : ''}
            ${onUnusedWell ? `<button type="button" class="action-btn shrine-btn" id="btn-use-well">WELL (FULL HP)</button>` : ''}
            ${onUnusedShrine ? `<button type="button" class="action-btn shrine-btn" id="btn-open-shrine">SHRINE</button>` : ''}
            ${
              this.state.chapterMode && this.state.status === 'active'
                ? (() => {
                    const left = Math.max(0, (this.state.scoutingMax ?? 6) - (this.state.scoutingUsed ?? 0));
                    const cost = this.content.bosses.scouting.arcCostPerTile;
                    const scoutDisabled = left <= 0 || active.arcs < cost;
                    return `<button type="button" class="action-btn shrine-btn${this.mode.kind === 'scout' ? ' is-active' : ''}${scoutDisabled ? ' is-disabled' : ''}" id="btn-scout" title="Spend ${cost} Arc to reveal terrain without waking the boss (${left} left)">SCOUT (${left})</button>`;
                  })()
                : ''
            }
            <button type="button" class="action-btn move-btn${this.mode.kind === 'move' ? ' is-active' : ''}" id="btn-move">MOVE (${active.speedRemaining} left)</button>
            <button
              type="button"
              class="action-btn rest-btn${restDisabledReason ? ' is-disabled' : ''}"
              id="btn-rest"
              ${restDisabledReason ? `title="${escapeHtml(restDisabledReason)}"` : `title="Spend ${restCost} Arcs to heal ${this.content.config.restHealAmount} Health"`}
            >REST (${restCost} ARCS)</button>
            <button type="button" class="action-btn end-turn-btn${myEndedRaceTurn ? ' is-disabled' : ''}" id="btn-end-turn">${myEndedRaceTurn ? 'WAITING...' : 'END TURN'}</button>
          </div>
        </div>
        ${legendHtml}
      </footer>
    `;

    // Stage 2 (Section 4): Market Modal — Card Upgrades (3 Arcs, +1 power or +1 range, once per card) + 3-Item Shop
    const roundsUntilRefresh = Math.max(
      1,
      this.content.config.marketRefreshInterval - (this.state.round - this.state.marketLastRefreshRound)
    );
    const upgradeCost = this.content.structures.marketUpgradeCost;
    const explorerDef = this.content.explorers.get(active.id);
    const ownedCardIds = Array.from(
      new Set(['basic_strike', ...(explorerDef?.reusableCardIds ?? []), ...active.earnedCardIds])
    );

    const upgradeRowsHtml = ownedCardIds
      .map((cid) => {
        const isBasic = cid === 'basic_strike';
        const cDef = isBasic ? null : this.content.cards.get(cid);
        const name = isBasic ? 'Basic Attack' : (cDef?.name ?? cid);
        const upg = getCardUpgradeBonus(active, cid);
        const alreadyUpg = Boolean(active.cardUpgrades?.[cid]);
        const basePower = isBasic
          ? this.content.config.basicStrikeDamage
          : (cDef?.effect.damage ?? cDef?.effect.shield ?? cDef?.effect.heal ?? 1);
        const baseRange = isBasic ? this.content.config.basicStrikeRange : (cDef?.range ?? 0);
        const powerLabel = `${basePower + upg.powerBonus}`;
        const rangeLabel = baseRange > 0 ? `${baseRange + upg.rangeBonus}` : 'Self';
        const cantAfford = active.arcs < upgradeCost || !onMarket;
        return `
          <div class="upgrade-card-row ${alreadyUpg ? 'is-upgraded' : ''}">
            <div class="upgrade-card-info">
              <strong>${escapeHtml(name)}</strong>
              <span class="upgrade-card-stats num">Power ${powerLabel} · Range ${rangeLabel}</span>
            </div>
            <div class="upgrade-card-actions">
              ${
                alreadyUpg
                  ? `<span class="market-bought-badge">UPGRADED (${upg.powerBonus > 0 ? '+1 PWR' : '+1 RNG'})</span>`
                  : `<button type="button" class="sel-btn confirm" data-upgrade-card="${escapeHtml(cid)}" data-upgrade-kind="power" ${cantAfford ? 'data-blocked="1"' : ''}>+1 POWER (${upgradeCost})</button>
                     ${
                       baseRange > 0
                         ? `<button type="button" class="sel-btn confirm" data-upgrade-card="${escapeHtml(cid)}" data-upgrade-kind="range" ${cantAfford ? 'data-blocked="1"' : ''}>+1 RANGE (${upgradeCost})</button>`
                         : ''
                     }`
              }
            </div>
          </div>
        `;
      })
      .join('');

    const marketPanelHtml =
      this.marketOpen && this.state.status === 'active'
        ? `
          <div class="feature-modal-backdrop" id="market-modal">
            <div class="feature-modal-panel market-modal-wide">
              <div class="feature-modal-header">
                <div>
                  <h3 class="feature-modal-title">HOLLOW MARKET</h3>
                  <div class="feature-modal-sub">Upgrade any owned card once per run (${upgradeCost} Arcs) or buy 1 item per turn. Stock refreshes in ${roundsUntilRefresh} round(s).</div>
                </div>
                <button type="button" class="log-close-btn" id="btn-close-market">Close</button>
              </div>
              <div class="market-section-label">CARD UPGRADES (${upgradeCost} ARCS · ONCE PER CARD)</div>
              <div class="upgrade-list">${upgradeRowsHtml}</div>
              <div class="market-section-label">MARKET STOCK</div>
              <div class="market-grid">
                ${this.state.marketStock
                  .map((item) => {
                    const unaffordable = active.arcs < item.arcCost;
                    const cantBuy = !onMarket || active.usedMarketThisTurn || item.bought || unaffordable;
                    return `
                      <div class="market-item-card ${item.bought ? 'is-bought' : ''} ${unaffordable && !item.bought ? 'is-unaffordable' : ''}">
                        <div class="market-item-top">
                          <span class="market-item-name">${escapeHtml(item.name)}</span>
                          <span class="market-item-price">${iconArcCoin('stat-icon arcs')}<span>${item.arcCost}</span></span>
                        </div>
                        <div class="market-item-desc">${escapeHtml(item.description)}</div>
                        ${
                          item.bought
                            ? `<div class="market-bought-badge">BOUGHT</div>`
                            : `<button type="button" class="sel-btn confirm market-buy-btn" data-buy-item="${escapeHtml(item.itemId)}" ${cantBuy ? 'data-blocked="1"' : ''}>BUY</button>`
                        }
                      </div>
                    `;
                  })
                  .join('')}
              </div>
            </div>
          </div>
        `
        : '';

    // Stage 2 (Section 4): Healing Spring Modal (heal 4 Health for 2 Arcs, once per turn)
    const springCost = this.content.structures.healingSpringArcCost;
    const springHeal = this.content.structures.healingSpringHealAmount;
    const springModalHtml =
      this.springOpen && onSpring && this.state.status === 'active'
        ? `
          <div class="feature-modal-backdrop" id="spring-modal">
            <div class="feature-modal-panel">
              <div class="feature-modal-header">
                <div>
                  <h3 class="feature-modal-title">HEALING SPRING</h3>
                  <div class="feature-modal-sub">Warm crystalline water restores ${springHeal} Health for ${springCost} Arcs, once per turn.</div>
                </div>
                <button type="button" class="log-close-btn" id="btn-close-spring">Close</button>
              </div>
              <div class="structure-action-card">
                <div class="structure-action-info">
                  <strong>Drink from the Spring</strong>
                  <div class="feature-modal-sub">HP: ${active.health}/${active.maxHealth} · Arcs: ${active.arcs}</div>
                </div>
                <button type="button" class="sel-btn confirm" id="btn-use-spring" ${active.usedSpringThisTurn || active.arcs < springCost ? 'data-blocked="1"' : ''}>
                  ${active.usedSpringThisTurn ? 'USED THIS TURN' : `HEAL +${springHeal} (${springCost} ARCS)`}
                </button>
              </div>
            </div>
          </div>
        `
        : '';

    // Stage 2 (Section 4): Pet Den Modal (adopt Ember Pup for 4 Arcs, 1 per run)
    const petDenCost = this.content.structures.petDenArcCost;
    const petDenModalHtml =
      this.petDenOpen && onPetDen && this.state.status === 'active'
        ? `
          <div class="feature-modal-backdrop" id="pet-den-modal">
            <div class="feature-modal-panel">
              <div class="feature-modal-header">
                <div>
                  <h3 class="feature-modal-title">PET DEN</h3>
                  <div class="feature-modal-sub">Adopt one loyal companion for the rest of the run.</div>
                </div>
                <button type="button" class="log-close-btn" id="btn-close-pet-den">Close</button>
              </div>
              <div class="structure-action-card">
                <div class="structure-action-info">
                  <strong>${escapeHtml(this.content.pet.name)} (${this.content.pet.maxHealth} HP)</strong>
                  <div class="feature-modal-sub">${escapeHtml(this.content.pet.firstPassive.name)}: ${escapeHtml(this.content.pet.firstPassive.description)}</div>
                  <div class="feature-modal-sub">Unlocks ${escapeHtml(this.content.pet.secondAbility.name)} after ${this.content.pet.secondAbilityObjectivesRequired} objectives.</div>
                </div>
                ${
                  this.state.pet
                    ? `<span class="market-bought-badge">ADOPTED</span>`
                    : `<button type="button" class="sel-btn confirm" id="btn-adopt-pet" ${active.arcs < petDenCost ? 'data-blocked="1"' : ''}>ADOPT (${petDenCost} ARCS)</button>`
                }
              </div>
            </div>
          </div>
        `
        : '';

    // Stage 2 (Section 4): Watchtower Modal (reveals every tile within 3 spaces permanently)
    const towerRadius = this.content.structures.watchtowerRevealRadius;
    const watchtowerModalHtml =
      this.watchtowerOpen && onWatchtower && this.state.status === 'active'
        ? `
          <div class="feature-modal-backdrop" id="watchtower-modal">
            <div class="feature-modal-panel">
              <div class="feature-modal-header">
                <div>
                  <h3 class="feature-modal-title">WATCHTOWER</h3>
                  <div class="feature-modal-sub">Every tile within ${towerRadius} spaces of this tower is revealed for the rest of the run.</div>
                </div>
                <button type="button" class="log-close-btn" id="btn-close-watchtower">Close</button>
              </div>
              <div class="structure-action-card">
                <div class="structure-action-info">
                  <strong>High Lookout</strong>
                  <div class="feature-modal-sub">${this.state.watchtowerActivated ? `Survey active (${towerRadius}-tile radius permanently revealed).` : `Climb the Watchtower to reveal every tile within ${towerRadius} spaces.`}</div>
                </div>
                <button type="button" class="sel-btn confirm" id="btn-use-watchtower">
                  ${this.state.watchtowerActivated ? 'SURVEYED' : `REVEAL ${towerRadius} TILES`}
                </button>
              </div>
            </div>
          </div>
        `
        : '';

    // Phase 3.2: Shrine Blessing Choice Modal
    const shrineModalHtml =
      this.shrineOpen && onUnusedShrine && this.state.status === 'active'
        ? `
          <div class="feature-modal-backdrop" id="shrine-modal">
            <div class="feature-modal-panel">
              <div class="feature-modal-header">
                <div>
                  <h3 class="feature-modal-title">ANCIENT SHRINE</h3>
                  <div class="feature-modal-sub">Choose one blessing. This Shrine can only be used once per game.</div>
                </div>
                <button type="button" class="log-close-btn" id="btn-close-shrine">Later</button>
              </div>
              <div class="shrine-grid">
                ${this.content.lists.shrineChoices
                  .map(
                    (ch) => `
                    <button type="button" class="shrine-choice-card" data-shrine-choice="${escapeHtml(ch.id)}">
                      <div class="shrine-choice-name">${escapeHtml(ch.name)}</div>
                      <div class="shrine-choice-desc">${escapeHtml(ch.description)}</div>
                    </button>
                  `
                  )
                  .join('')}
              </div>
            </div>
          </div>
        `
        : '';

    // Phase 3.3: Relic Choice Modal (2 earned cards offered; pick 1, other returns to pool)
    const relicChoice = this.state.pendingRelicChoice;
    const relicModalHtml =
      relicChoice && relicChoice.explorerId === active.id && this.state.status === 'active'
        ? `
          <div class="feature-modal-backdrop" id="relic-modal">
            <div class="feature-modal-panel relic-modal-panel">
              <div class="feature-modal-header">
                <div>
                  <h3 class="feature-modal-title">RELIC DISCOVERY</h3>
                  <div class="feature-modal-sub">Choose 1 earned card to add to your deck. The other returns to the pool.</div>
                </div>
              </div>
              <div class="relic-choice-row">
                ${relicChoice.cardIds
                  .map((cid) => {
                    const def = this.content.cards.get(cid);
                    if (!def) return '';
                    const statsHtml = buildCardStats(def)
                      .map((s) => `<span class="card-stat-pill">${iconStatMini(s.icon)}<span>${escapeHtml(s.label)}</span></span>`)
                      .join('');
                    return `
                      <button type="button" class="game-card type-earned relic-pick-card" data-pick-relic="${escapeHtml(def.id)}">
                        <div class="card-cost-gem ${def.arcCost === 0 ? 'is-free' : ''}">
                          <span class="card-cost-num">${def.arcCost}</span>
                        </div>
                        <div class="card-art"><img class="card-art-img" src="${escapeHtml(getCardArtPath(def.id))}" alt="${escapeHtml(def.name)}" /></div>
                        <div class="card-banner"><div class="card-title">${escapeHtml(def.name)}</div></div>
                        <div class="card-stats">${statsHtml}</div>
                        <div class="card-parchment">
                          <div class="card-desc">${escapeHtml(def.description)}</div>
                          <div class="card-tag">CHOOSE CARD</div>
                        </div>
                      </button>
                    `;
                  })
                  .join('')}
              </div>
            </div>
          </div>
        `
        : '';

    let endScreenHtml = '';
    if (this.state.status !== 'active' && !this.bossDefeatSequenceActive) {
      if (this.hoverEl) this.hoverEl.style.display = 'none';
      const raceState = this.state.race?.enabled ? this.state.race : null;
      const isRaceWinner = raceState ? raceState.winnerExplorerId === active.id : this.state.status === 'won';
      const endOutcomeCls = raceState ? (isRaceWinner ? 'won' : 'lost') : this.state.status;
      const endHeading = raceState
        ? isRaceWinner
          ? 'RACE VICTORY'
          : 'RACE DEFEAT'
        : this.state.status === 'won'
          ? 'VICTORY'
          : 'DEFEAT';
      const summary = computeRunScore(this.state);
      // Stage 2 (Section 7): Minimal Result Screen — ONLY Victory/Defeat, Score, New best, and 1-line unlock on win (no breakdown/summary!)
      const unlockOneLine =
        !raceState && this.state.status === 'won' && this.lastRunUnlock
          ? `<div class="end-unlock-one-line">Unlocked: <strong>${escapeHtml(this.lastRunUnlock.name)}</strong></div>`
          : '';
      const winnerExp = raceState?.winnerExplorerId
        ? this.state.explorers.find((e) => e.id === raceState.winnerExplorerId)
        : null;
      const retryHintLine =
        !raceState && this.state.status === 'lost' ? selectRetryHint(this.state, this.content) : null;

      endScreenHtml = `
        <div class="end-backdrop">
          <div class="end-panel end-panel-minimal">
            <div class="end-title ${endOutcomeCls}">${endHeading}</div>
            ${
              raceState
                ? `<div class="end-minimal-score">
                     <span class="end-minimal-label">ROUND</span>
                     <strong class="num">${raceState.finishRound ?? this.state.round}</strong>
                     <span class="end-minimal-label">HP</span>
                     <strong class="num">${raceState.winnerHealthLeft ?? 0}</strong>
                   </div>
                   ${winnerExp ? `<div class="end-unlock-one-line">Winner: <strong>${escapeHtml(winnerExp.name)}</strong></div>` : ''}`
                : `<div class="end-minimal-score">
                     <span class="end-minimal-label">SCORE</span>
                     <strong class="num">${summary.score}</strong>
                     ${this.lastRunIsNewBest ? `<span class="new-best-pill">NEW BEST</span>` : ''}
                   </div>`
            }
            ${unlockOneLine}
            ${retryHintLine ? `<div class="end-retry-hint" id="end-retry-hint">${escapeHtml(retryHintLine)}</div>` : ''}
            <div class="end-actions">
              ${
                this.isSinglePlayer
                  ? `<button type="button" class="action-btn end-turn-btn" id="btn-next-prep-room">NEXT PREP</button>
                     <button type="button" class="action-btn move-btn" id="btn-play-again">NEW RUN</button>
                     <button type="button" class="action-btn move-btn" id="btn-end-game-modal">START SCREEN</button>`
                  : isHost
                    ? `<button type="button" class="action-btn end-turn-btn" id="btn-end-game-modal">RETURN TO LOBBY</button>`
                    : `<div style="font-size:12.5px;color:var(--ink-muted)">Waiting for host to return to the lobby.</div>`
              }
            </div>
          </div>
        </div>
      `;
    }

    // Phase 4.2: Gear Slots Equip/Unequip Modal (Weapon +1 dmg, Charm +1 Shield, counts toward 4-card limit)
    const gearModalHtml =
      this.gearOpen && this.state.status === 'active'
        ? `
          <div class="feature-modal-backdrop" id="gear-modal">
            <div class="feature-modal-panel">
              <div class="feature-modal-header">
                <div>
                  <h3 class="feature-modal-title">GEAR SLOTS (${active.earnedCardIds.length}/${this.content.config.maxEarnedCards} EARNED)</h3>
                  <div class="feature-modal-sub">Equip earned cards instead of holding them in hand. Weapon gives +1 attack damage; Charm gives +1 Shield at turn start.</div>
                </div>
                <button type="button" class="log-close-btn" id="btn-close-gear">Close</button>
              </div>
              <div class="gear-active-slots">
                <div class="gear-slot-box">
                  <div class="gear-slot-label">WEAPON SLOT (+1 DMG)</div>
                  <div class="gear-slot-val">${active.weaponSlot ? escapeHtml(this.content.cards.get(active.weaponSlot)?.name ?? active.weaponSlot) : 'Empty'}</div>
                  ${active.weaponSlot ? `<button type="button" class="sel-btn cancel" data-unequip-slot="weapon">Unequip</button>` : ''}
                </div>
                <div class="gear-slot-box">
                  <div class="gear-slot-label">CHARM SLOT (+1 SHIELD)</div>
                  <div class="gear-slot-val">${active.charmSlot ? escapeHtml(this.content.cards.get(active.charmSlot)?.name ?? active.charmSlot) : 'Empty'}</div>
                  ${active.charmSlot ? `<button type="button" class="sel-btn cancel" data-unequip-slot="charm">Unequip</button>` : ''}
                </div>
              </div>
              <div class="gear-card-list">
                ${
                  active.earnedCardIds.length === 0
                    ? `<div class="feature-modal-sub">No earned cards yet. Find Relics, visit Shrines, or buy cards at the Market.</div>`
                    : active.earnedCardIds
                        .map((cid) => {
                          const cDef = this.content.cards.get(cid);
                          if (!cDef) return '';
                          const isEquipped = active.weaponSlot === cid || active.charmSlot === cid;
                          return `
                            <div class="gear-card-row">
                              <div>
                                <strong>${escapeHtml(cDef.name)}</strong>
                                <div class="feature-modal-sub">${escapeHtml(cDef.description)}</div>
                              </div>
                              <div class="gear-row-btns">
                                ${
                                  isEquipped
                                    ? `<span class="market-bought-badge">EQUIPPED</span>`
                                    : `<button type="button" class="sel-btn confirm" data-equip-card="${escapeHtml(cid)}" data-equip-slot="weapon">Weapon</button>
                                       <button type="button" class="sel-btn confirm" data-equip-card="${escapeHtml(cid)}" data-equip-slot="charm">Charm</button>`
                                }
                              </div>
                            </div>
                          `;
                        })
                        .join('')
                }
              </div>
            </div>
          </div>
        `
        : '';

    // Stage 4 (Section 8): Run-Start Modifier Card (shown once at the start of a run)
    const activeModDef = this.state.activeModifierId
      ? this.content.modifiers.get(this.state.activeModifierId)
      : null;
    const modifierModalHtml =
      this.modifierCardVisible && activeModDef && this.state.status === 'active'
        ? `
          <div class="feature-modal-backdrop" id="modifier-start-modal">
            <div class="feature-modal-panel modifier-start-card">
              <div class="modifier-kicker">RUN MODIFIER</div>
              <h3 class="modifier-name">${escapeHtml(activeModDef.name)}</h3>
              <p class="modifier-desc">${escapeHtml(activeModDef.description)}</p>
              <button type="button" class="action-btn end-turn-btn" id="btn-dismiss-modifier">BEGIN HUNT</button>
            </div>
          </div>
        `
        : '';

    // Stage 4 (Section 4): Discovery Gamble Confirm Box (shows exact odds; cancel costs nothing)
    const gambleModalHtml =
      this.pendingGambleConfirm && this.state.status === 'active'
        ? `
          <div class="feature-modal-backdrop" id="gamble-confirm-modal">
            <div class="feature-modal-panel">
              <div class="feature-modal-header">
                <div>
                  <h3 class="feature-modal-title">${escapeHtml(this.pendingGambleConfirm.option.name.toUpperCase())}</h3>
                  <div class="feature-modal-sub">Choose whether to enter this gamble tile. Canceling costs nothing.</div>
                </div>
              </div>
              <div class="gamble-odds-box">${escapeHtml(this.pendingGambleConfirm.option.oddsText)}</div>
              <div class="gamble-actions">
                <button type="button" class="sel-btn cancel" id="btn-gamble-cancel">CANCEL</button>
                <button type="button" class="sel-btn confirm" id="btn-gamble-confirm">CONFIRM</button>
              </div>
            </div>
          </div>
        `
        : '';

    // Stage 4 (Section 6): Hollow Altar Modal
    const altarCost = this.content.mapFeatures.altar.arcCost;
    const altarModalHtml =
      this.altarOpen && onUnusedAltar && this.state.status === 'active'
        ? `
          <div class="feature-modal-backdrop" id="altar-modal">
            <div class="feature-modal-panel">
              <div class="feature-modal-header">
                <div>
                  <h3 class="feature-modal-title">HOLLOW ALTAR</h3>
                  <div class="feature-modal-sub">Spend ${altarCost} Arcs to receive one random earned card from the pool. Works once per run.</div>
                </div>
                <button type="button" class="log-close-btn" id="btn-close-altar">Close</button>
              </div>
              <div class="structure-action-card">
                <div class="structure-action-info">
                  <strong>Make an Offering</strong>
                  <div class="feature-modal-sub">Arcs available: ${active.arcs}</div>
                </div>
                <button type="button" class="sel-btn confirm" id="btn-confirm-altar" ${active.arcs < altarCost ? 'data-blocked="1"' : ''}>OFFER (${altarCost} ARCS)</button>
              </div>
            </div>
          </div>
        `
        : '';

    // Stage 4 (Section 7): Settings Modal with Sound ON/OFF toggle
    const settingsModalHtml = this.settingsOpen
      ? `
        <div class="feature-modal-backdrop" id="settings-modal">
          <div class="feature-modal-panel">
            <div class="feature-modal-header">
              <div>
                <h3 class="feature-modal-title">SETTINGS</h3>
                <div class="feature-modal-sub">Audio preferences are saved in your browser.</div>
              </div>
              <button type="button" class="log-close-btn" id="btn-close-settings">Close</button>
            </div>
            <div class="settings-toggle-row">
              <div>
                <strong>Sound Effects</strong>
                <div class="feature-modal-sub">Short cues for hits, blocks, heals, Arcs, ambushes, and Beast phases.</div>
              </div>
              <button type="button" class="sel-btn ${this.sound.isEnabled() ? 'confirm' : 'cancel'}" id="btn-toggle-sound">
                ${this.sound.isEnabled() ? 'SOUND: ON' : 'SOUND: OFF'}
              </button>
            </div>
          </div>
        </div>
      `
      : '';

    // Section 3: Table View Preview Mode (short 1s camera move, start tile choice, boss route preview, gold scout mark, Back button!)
    if (this.viewPhase === 'table_preview') {
      const zoomPct = `${this.boardScene.getUserZoom().toFixed(1)}x`;
      this.hudOverlay.innerHTML = `
        <div class="preview-table-shell" id="preview-table-shell">
          <div class="preview-top-bar">
            <div class="preview-badge">TABLE PREVIEW &middot; CHAPTER ${this.currentChapter}</div>
            <div class="preview-hint-pill" id="preview-hint-pill">Click a teal start tile to reposition &middot; Click any other tile to mark your gold scout target</div>
            <div class="preview-controls-right">
              <div class="zoom-controls" aria-label="Board zoom controls">
                <button type="button" class="zoom-btn" id="btn-zoom-out" title="Zoom out (-)">−</button>
                <span class="zoom-readout num" id="zoom-readout">${zoomPct}</span>
                <button type="button" class="zoom-btn" id="btn-zoom-in" title="Zoom in (+)">+</button>
                <button type="button" class="zoom-btn reset-btn" id="btn-reset-view" title="Reset view (0)">RESET</button>
              </div>
              <button type="button" class="preview-back-btn" id="btn-preview-back">BACK</button>
            </div>
          </div>
          ${rotateButtonsHtml}
        </div>
      `;
      this.hudOverlay.querySelector('#btn-preview-back')?.addEventListener('click', () => {
        this.handlePreviewBack();
      });
      this.hudOverlay.querySelector('#btn-rotate-left')?.addEventListener('click', () => {
        this.boardScene.rotateByDegrees(-15);
      });
      this.hudOverlay.querySelector('#btn-rotate-right')?.addEventListener('click', () => {
        this.boardScene.rotateByDegrees(15);
      });
      this.hudOverlay.querySelector('#btn-zoom-in')?.addEventListener('click', () => {
        this.boardScene.setUserZoom(this.boardScene.getUserZoom() + 0.2);
      });
      this.hudOverlay.querySelector('#btn-zoom-out')?.addEventListener('click', () => {
        this.boardScene.setUserZoom(this.boardScene.getUserZoom() - 0.2);
      });
      this.hudOverlay.querySelector('#btn-reset-view')?.addEventListener('click', () => {
        this.boardScene.resetView();
      });
      return;
    }

    // Section 1, 3, 4: Room View (Book open on left, small table on carpet in background, Prep panels on right)
    if (this.viewPhase !== 'table') {
      const isSlidingOut =
        this.viewPhase === 'transition_to_table' || this.viewPhase === 'preview_to_table';
      const isReturning =
        this.viewPhase === 'transition_to_room' || this.viewPhase === 'preview_to_room';
      const bookPages = this.content.bossBook.pages;
      const selectedPage =
        bookPages.find((p) => p.chapter === this.bookSelectedChapter) ?? bookPages[0];
      const isPageSealed = selectedPage ? selectedPage.chapter > this.unlockedChapter : false;
      const roman = ['I', 'II', 'III', 'IV', 'V'];

      const chapterTabsHtml = bookPages
        .map((p) => {
          const sealed = p.chapter > this.unlockedChapter;
          const activeCls = p.chapter === this.bookSelectedChapter ? 'active' : '';
          return `<button type="button" class="book-tab ${activeCls} ${sealed ? 'sealed' : ''}" data-book-chapter="${p.chapter}" title="Chapter ${p.chapter}">
            ${roman[p.chapter - 1] ?? p.chapter}${sealed ? ' 🔒' : ''}
          </button>`;
        })
        .join('');

      const bookPanelHtml = this.bookOpen
        ? `
          <aside class="boss-book-panel ${isSlidingOut ? 'slide-out-left' : ''}" id="boss-book-panel" aria-label="Book of Bosses">
            <div class="book-spine-accent" aria-hidden="true"></div>
            <div class="book-folio">
              <div class="book-top-bar">
                <div class="book-tabs-row">${chapterTabsHtml}</div>
                <button type="button" class="book-close-btn" id="btn-close-book">CLOSE BOOK</button>
              </div>
              ${
                selectedPage && !isPageSealed
                  ? `
                    <div class="book-chapter-kicker">CHAPTER ${selectedPage.chapter}</div>
                    <h2 class="book-boss-title">${escapeHtml(selectedPage.bossName)}</h2>
                    <div class="book-divider"></div>
                    <p class="book-clue">&ldquo;${escapeHtml(selectedPage.clue)}&rdquo;</p>
                    <p class="book-story">${escapeHtml(selectedPage.story)}</p>
                    ${
                      selectedPage.imagePath
                        ? `<div class="book-boss-preview">
                             <img src="${escapeHtml(selectedPage.imagePath)}" alt="${escapeHtml(selectedPage.bossName)}" />
                           </div>`
                        : ''
                    }
                  `
                  : `
                    <div class="book-sealed-page">
                      <div class="book-chapter-kicker">CHAPTER ${selectedPage?.chapter ?? this.bookSelectedChapter}</div>
                      <div class="wax-seal-emblem" aria-hidden="true">
                        <span class="wax-seal-rune">${roman[(selectedPage?.chapter ?? 2) - 1] ?? 'II'}</span>
                      </div>
                      <div class="book-sealed-label">Page Sealed Until Chapter Begins</div>
                    </div>
                  `
              }
              <div class="book-footer-hint">Close the book and lock in prep to travel to the board.</div>
            </div>
          </aside>
        `
        : `
          <button type="button" class="closed-book-pill ${isSlidingOut ? 'slide-out-left' : ''}" id="btn-reopen-book">
            <span class="closed-book-icon" aria-hidden="true">📖</span>
            <span>OPEN BOOK (CH. ${this.currentChapter})</span>
          </button>
        `;

      // Build Prep Panel tab content (Upgrades, Market, Healing, Pet Den) positioned strictly under the board on the right!
      const explorerDef = this.content.explorers.get(active.id);
      const ownedCardIds = Array.from(
        new Set([...(explorerDef?.reusableCardIds ?? []), ...active.hand.map((c) => c.cardId), ...active.earnedCardIds])
      );
      let prepBodyHtml = '';
      if (this.prepTab === 'upgrades') {
        const upgCost = this.content.structures.marketUpgradeCost;
        prepBodyHtml = `<div class="prep-items-grid prep-upgrades-grid">${ownedCardIds
          .slice(0, 4)
          .map((cid) => {
            const cdef = this.content.cards.get(cid);
            if (!cdef) return '';
            const upg = active.cardUpgrades[cid];
            const already = Boolean(upg && (upg.powerBonus > 0 || upg.rangeBonus > 0));
            const canAfford = active.arcs >= upgCost && !already && !this.prepLockedIn;
            return `<div class="prep-item-card">
              <div class="prep-item-head"><strong>${escapeHtml(cdef.name)}</strong><span class="prep-cost">${already ? 'UPGRADED' : `${upgCost} Arcs`}</span></div>
              <div class="prep-item-actions">
                <button type="button" class="prep-mini-btn" data-prep-upgrade="${escapeHtml(cid)}" data-prep-upgrade-kind="power" ${canAfford ? '' : 'disabled'}>+1 POWER</button>
                <button type="button" class="prep-mini-btn" data-prep-upgrade="${escapeHtml(cid)}" data-prep-upgrade-kind="range" ${canAfford ? '' : 'disabled'}>+1 RANGE</button>
              </div>
            </div>`;
          })
          .join('')}</div>`;
      } else if (this.prepTab === 'market') {
        prepBodyHtml = `<div class="prep-items-grid prep-market-grid">${this.state.marketStock
          .map((slot) => {
            const mdef = this.content.marketItems.get(slot.itemId);
            if (!mdef) return '';
            const canBuy = !slot.bought && active.arcs >= mdef.arcCost && !this.prepLockedIn;
            return `<div class="prep-item-card prep-market-card">
              <div class="prep-item-head"><strong>${escapeHtml(mdef.name)}</strong><span class="prep-cost">${slot.bought ? 'BOUGHT' : `${mdef.arcCost} Arcs`}</span></div>
              <div class="prep-item-desc">${escapeHtml(mdef.description)}</div>
              <button type="button" class="prep-mini-btn prep-buy-btn" data-prep-buy="${escapeHtml(slot.itemId)}" ${canBuy ? '' : 'disabled'}>${slot.bought ? 'SOLD' : 'BUY'}</button>
            </div>`;
          })
          .join('')}</div>`;
      } else if (this.prepTab === 'healing') {
        const needsHeal = active.health < active.maxHealth;
        const canHeal = !this.prepHealUsed && needsHeal && active.arcs >= 2 && !this.prepLockedIn;
        prepBodyHtml = `<div class="prep-single-row">
          <div>
            <strong>Campfire Rest</strong>
            <div class="prep-item-desc">Spend 2 Arcs to restore 2 Health (up to ${active.maxHealth} HP). Once per prep.</div>
          </div>
          <button type="button" class="prep-mini-btn primary" id="btn-prep-heal" ${canHeal ? '' : 'disabled'}>
            ${this.prepHealUsed ? 'HEALED' : !needsHeal ? 'FULL HP' : 'HEAL +2 (2 ARCS)'}
          </button>
        </div>`;
      } else {
        const hasPet = Boolean(this.state.pet);
        const petCost = this.content.structures.petDenArcCost;
        const canAdopt = !hasPet && active.arcs >= petCost && !this.prepLockedIn;
        prepBodyHtml = `<div class="prep-single-row">
          <div>
            <strong>${escapeHtml(this.content.pet.name)}</strong>
            <div class="prep-item-desc">${escapeHtml(this.content.pet.firstPassive.description)}</div>
          </div>
          <button type="button" class="prep-mini-btn primary" id="btn-prep-adopt-pet" ${canAdopt ? '' : 'disabled'}>
            ${hasPet ? 'ADOPTED' : `ADOPT (${petCost} ARCS)`}
          </button>
        </div>`;
      }

      const gateHint = !this.prepLockedIn && this.bookOpen
        ? 'Close the book & lock in prep to begin'
        : this.bookOpen
          ? 'Close the book to start travel'
          : !this.prepLockedIn
            ? 'Lock in prep to start travel'
            : 'Traveling to the Hollow...';

      const prepPanelHtml = `
        <section class="room-prep-panel ${isSlidingOut || isReturning ? 'fade-out' : ''}" id="room-prep-panel" aria-label="Camp Prep">
          <div class="prep-header-bar">
            <div class="prep-explorer-pill">
              <img class="explorer-mini-portrait" src="/assets/chars/${escapeHtml(active.spriteId)}_card.jpg" alt="${escapeHtml(active.name)}" style="border-color:${escapeHtml(active.accentColor)}" />
              <span class="prep-explorer-name">${escapeHtml(active.name)}</span>
              <span class="prep-stat-inline">HP ${active.health}/${active.maxHealth} | SPD ${active.baseSpeed} | ARCS ${active.arcs}</span>
            </div>
            <div class="prep-tabs">
              <button type="button" class="prep-tab-btn ${this.prepTab === 'upgrades' ? 'active' : ''}" data-prep-tab="upgrades">UPGRADES</button>
              <button type="button" class="prep-tab-btn ${this.prepTab === 'market' ? 'active' : ''}" data-prep-tab="market">MARKET</button>
              <button type="button" class="prep-tab-btn ${this.prepTab === 'healing' ? 'active' : ''}" data-prep-tab="healing">HEALING</button>
              <button type="button" class="prep-tab-btn ${this.prepTab === 'pet' ? 'active' : ''}" data-prep-tab="pet">PET DEN</button>
            </div>
          </div>
          <div class="prep-body">${prepBodyHtml}</div>
          <div class="prep-footer-stack">
            <div class="prep-footer-bar">
              <div class="prep-gate-status">
                <span class="gate-chip ${!this.bookOpen ? 'done' : ''}">${!this.bookOpen ? '✓' : '○'} Book Closed</span>
                <span class="gate-chip ${this.prepLockedIn ? 'done' : ''}">${this.prepLockedIn ? '✓' : '○'} Prep Locked In</span>
              </div>
              <button type="button" class="prep-lockin-btn ${this.prepLockedIn ? 'locked' : ''}" id="btn-prep-lock-in" ${this.prepLockedIn ? 'disabled' : ''}>
                ${this.prepLockedIn ? 'LOCKED IN' : 'LOCK IN'}
              </button>
            </div>
            ${
              !this.prepLockedIn
                ? `<div class="prep-preview-row">
                    <span class="prep-gate-hint">${escapeHtml(gateHint)}</span>
                    <button type="button" class="prep-preview-btn" id="btn-preview-table">PREVIEW TABLE</button>
                  </div>`
                : `<div class="prep-preview-row">
                    <span class="prep-gate-hint">${escapeHtml(gateHint)}</span>
                  </div>`
            }
          </div>
        </section>
      `;

      this.hudOverlay.innerHTML = `
        <div class="room-view-shell" id="room-view-shell">
          ${bookPanelHtml}
          ${prepPanelHtml}
        </div>
      `;

      // Quick Fix: Book closes ONLY via the Close Book button (never on table, board, or room background clicks!)
      this.hudOverlay.querySelector('#btn-close-book')?.addEventListener('click', () => {
        this.handleCloseBook();
      });
      this.hudOverlay.querySelector('#btn-reopen-book')?.addEventListener('click', () => {
        this.bookOpen = true;
        this.renderGameHud();
      });
      this.hudOverlay.querySelectorAll<HTMLElement>('[data-book-chapter]').forEach((el) => {
        el.addEventListener('click', () => {
          const ch = Number(el.dataset.bookChapter);
          if (Number.isInteger(ch)) {
            this.bookSelectedChapter = ch;
            this.renderGameHud();
          }
        });
      });
      this.hudOverlay.querySelectorAll<HTMLElement>('[data-prep-tab]').forEach((el) => {
        el.addEventListener('click', () => {
          const tab = el.dataset.prepTab as 'upgrades' | 'market' | 'healing' | 'pet';
          if (tab) {
            this.prepTab = tab;
            this.renderGameHud();
          }
        });
      });
      this.hudOverlay.querySelector('#btn-preview-table')?.addEventListener('click', () => {
        this.handlePreviewTable();
      });
      this.hudOverlay.querySelector('#btn-prep-lock-in')?.addEventListener('click', () => {
        this.handleTogglePrepLockIn();
      });
      this.hudOverlay.querySelectorAll<HTMLElement>('[data-prep-upgrade]').forEach((el) => {
        el.addEventListener('click', () => {
          const cid = el.dataset.prepUpgrade;
          const kind = el.dataset.prepUpgradeKind as 'power' | 'range';
          if (!cid || !kind || !this.state) return;
          const exp = getActiveExplorer(this.state);
          const cost = this.content.structures.marketUpgradeCost;
          const existing = exp.cardUpgrades[cid];
          if (exp.arcs < cost || (existing && (existing.powerBonus > 0 || existing.rangeBonus > 0))) {
            this.showToast('Not enough Arcs or already upgraded.');
            return;
          }
          exp.arcs -= cost;
          exp.cardUpgrades[cid] = {
            powerBonus: kind === 'power' ? 1 : 0,
            rangeBonus: kind === 'range' ? 1 : 0
          };
          this.sound.play('card_played');
          this.showToast(`Upgraded card (+1 ${kind}).`);
          this.renderGameHud();
        });
      });
      this.hudOverlay.querySelectorAll<HTMLElement>('[data-prep-buy]').forEach((el) => {
        el.addEventListener('click', () => {
          const itemId = el.dataset.prepBuy;
          if (!itemId || !this.state) return;
          const slot = this.state.marketStock.find((s) => s.itemId === itemId && !s.bought);
          const mdef = this.content.marketItems.get(itemId);
          const exp = getActiveExplorer(this.state);
          if (!slot || !mdef || exp.arcs < mdef.arcCost) {
            this.showToast('Cannot buy item.');
            return;
          }
          exp.arcs -= mdef.arcCost;
          slot.bought = true;
          if (mdef.effect.heal) exp.health = Math.min(exp.maxHealth, exp.health + mdef.effect.heal);
          if (mdef.effect.shield) exp.shield += mdef.effect.shield;
          if (mdef.effect.speedBonus) {
            exp.tempSpeedBonusThisTurn += mdef.effect.speedBonus;
            exp.speedRemaining += mdef.effect.speedBonus;
          }
          if (mdef.effect.grantEarnedCard) {
            const candidate = this.content.lists.earnedCards.find((c) => !exp.earnedCardIds.includes(c.id));
            if (candidate) {
              exp.earnedCardIds.push(candidate.id);
              exp.deck.push({
                instanceId: `prep_card_${this.state.nextEntityId++}`,
                cardId: candidate.id
              });
            }
          }
          this.sound.play('arc_gain');
          this.showToast(`Bought ${mdef.name}.`);
          this.renderGameHud();
        });
      });
      this.hudOverlay.querySelector('#btn-prep-heal')?.addEventListener('click', () => {
        if (!this.state || this.prepHealUsed) return;
        const exp = getActiveExplorer(this.state);
        if (exp.arcs < 2 || exp.health >= exp.maxHealth) return;
        exp.arcs -= 2;
        exp.health = Math.min(exp.maxHealth, exp.health + 2);
        this.prepHealUsed = true;
        this.sound.play('heal');
        this.showToast('Restored 2 Health at camp.');
        this.renderGameHud();
      });
      this.hudOverlay.querySelector('#btn-prep-adopt-pet')?.addEventListener('click', () => {
        if (!this.state || this.state.pet) return;
        const exp = getActiveExplorer(this.state);
        const cost = this.content.structures.petDenArcCost;
        if (exp.arcs < cost) return;
        exp.arcs -= cost;
        this.state.pet = {
          id: this.content.pet.id,
          name: this.content.pet.name,
          ownerId: exp.id,
          position: { ...exp.position },
          health: this.content.pet.maxHealth,
          maxHealth: this.content.pet.maxHealth,
          knockedOut: false,
          objectivesCompletedWithPet: 0,
          secondAbilityUnlocked: false
        };
        this.sound.play('pet_action');
        this.showToast(`Adopted ${this.content.pet.name}!`);
        this.syncAll();
      });
      this.hudOverlay.querySelector('#btn-rotate-left')?.addEventListener('click', () => {
        this.boardScene.rotateByDegrees(-15);
      });
      this.hudOverlay.querySelector('#btn-rotate-right')?.addEventListener('click', () => {
        this.boardScene.rotateByDegrees(15);
      });
      return;
    }

    const bossDefeatBannerHtml = this.bossDefeatBanner
      ? `
        <div class="boss-defeated-overlay" id="boss-defeated-banner" role="alert">
          <div class="boss-defeated-banner-plate">
            <div class="boss-defeated-chapter">CHAPTER ${this.bossDefeatBanner.chapter}</div>
            <div class="boss-defeated-title">${escapeHtml(this.bossDefeatBanner.bossName)} defeated</div>
          </div>
        </div>
      `
      : '';

    const flashBookPage = this.bossDefeatBookFlash
      ? this.content.bossBook.pages.find((p) => p.chapter === this.bookSelectedChapter) ?? this.content.bossBook.pages[0]
      : null;
    const bossDefeatBookFlashHtml = flashBookPage
      ? `
        <div class="boss-defeat-book-flash-backdrop" id="boss-defeat-book-flash">
          <aside class="boss-book-panel boss-book-flash-card" aria-label="Boss Page Closed">
            <div class="book-spine-accent" aria-hidden="true"></div>
            <div class="book-folio">
              <div class="book-chapter-kicker">CHAPTER ${flashBookPage.chapter}</div>
              <h2 class="book-boss-title">${escapeHtml(flashBookPage.bossName)}</h2>
              <div class="book-divider"></div>
              <p class="book-clue">&ldquo;${escapeHtml(flashBookPage.clue)}&rdquo;</p>
              <p class="book-story">${escapeHtml(flashBookPage.story)}</p>
              ${
                flashBookPage.imagePath
                  ? `<div class="book-boss-preview"><img src="${escapeHtml(flashBookPage.imagePath)}" alt="${escapeHtml(flashBookPage.bossName)}" /></div>`
                  : ''
              }
            </div>
          </aside>
        </div>
      `
      : '';

    const inputLockShieldHtml = this.bossDefeatSequenceActive
      ? `<div class="sequence-input-lock" id="sequence-input-lock" aria-hidden="true"></div>`
      : '';

    this.hudOverlay.innerHTML = `
      <div class="top-stack ${this.hudFadeIn ? 'hud-fade-in' : ''}">
        ${topHudHtml}
        ${objectiveBarHtml}
        ${tideBannerHtml}
        ${beastBannerHtml}
        ${staggerBannerHtml}
        ${pauseBannerHtml}
      </div>
      ${rotateButtonsHtml}
      <div class="${this.hudFadeIn ? 'hud-fade-in' : ''}">${bottomHudHtml}</div>
      ${marketPanelHtml}
      ${springModalHtml}
      ${petDenModalHtml}
      ${watchtowerModalHtml}
      ${altarModalHtml}
      ${shrineModalHtml}
      ${relicModalHtml}
      ${gearModalHtml}
      ${gambleModalHtml}
      ${modifierModalHtml}
      ${settingsModalHtml}
      ${bossDefeatBannerHtml}
      ${bossDefeatBookFlashHtml}
      ${inputLockShieldHtml}
      ${endScreenHtml}
    `;

    this.hudOverlay.querySelectorAll<HTMLElement>('[data-inspect-explorer]').forEach((el) => {
      el.addEventListener('click', () => {
        this.inspectedExplorerId = el.dataset.inspectExplorer ?? active.id;
        this.renderGameHud();
      });
    });

    const cardMap = new Map(displayCards.map((c) => [c.key, c]));
    this.hudOverlay.querySelectorAll<HTMLElement>('[data-card-key]').forEach((el) => {
      el.addEventListener('click', () => {
        const item = cardMap.get(el.dataset.cardKey ?? '');
        if (item) this.handleCardClick(item);
      });
    });

    this.hudOverlay.querySelector('#beast-banner')?.addEventListener('click', () => {
      this.beastBanner = null;
      this.renderGameHud();
    });

    this.hudOverlay.querySelector('#btn-rotate-left')?.addEventListener('click', () => {
      this.boardScene.rotateByDegrees(-15);
    });

    this.hudOverlay.querySelector('#btn-rotate-right')?.addEventListener('click', () => {
      this.boardScene.rotateByDegrees(15);
    });

    this.hudOverlay.querySelector('#btn-zoom-in')?.addEventListener('click', () => {
      this.boardScene.setUserZoom(this.boardScene.getUserZoom() + 0.2);
    });

    this.hudOverlay.querySelector('#btn-zoom-out')?.addEventListener('click', () => {
      this.boardScene.setUserZoom(this.boardScene.getUserZoom() - 0.2);
    });

    this.hudOverlay.querySelector('#btn-reset-view')?.addEventListener('click', () => {
      this.boardScene.resetView();
    });

    this.hudOverlay.querySelector('#btn-open-settings')?.addEventListener('click', () => {
      this.settingsOpen = true;
      this.renderGameHud();
    });
    this.hudOverlay.querySelector('#btn-close-settings')?.addEventListener('click', () => {
      this.settingsOpen = false;
      this.renderGameHud();
    });
    this.hudOverlay.querySelector('#btn-toggle-sound')?.addEventListener('click', () => {
      this.sound.toggle();
      this.renderGameHud();
    });

    this.hudOverlay.querySelectorAll<HTMLElement>('[data-pick-stance]').forEach((el) => {
      el.addEventListener('click', () => {
        const stanceId = el.dataset.pickStance as StanceId | undefined;
        if (stanceId) this.dispatchAction({ kind: 'choose_stance', stanceId });
      });
    });

    this.hudOverlay.querySelector('#btn-dismiss-modifier')?.addEventListener('click', () => {
      this.modifierCardVisible = false;
      this.renderGameHud();
    });

    this.hudOverlay.querySelector('#btn-gamble-cancel')?.addEventListener('click', () => {
      this.pendingGambleConfirm = null;
      this.renderGameHud();
    });
    this.hudOverlay.querySelector('#btn-gamble-confirm')?.addEventListener('click', () => {
      const pending = this.pendingGambleConfirm;
      this.pendingGambleConfirm = null;
      if (pending) {
        this.dispatchAction({ kind: 'move', coord: pending.coord, confirmGamble: true });
      }
    });

    this.hudOverlay.querySelector('#btn-open-altar')?.addEventListener('click', () => {
      this.altarOpen = true;
      this.renderGameHud();
    });
    this.hudOverlay.querySelector('#btn-close-altar')?.addEventListener('click', () => {
      this.altarOpen = false;
      this.renderGameHud();
    });
    this.hudOverlay.querySelector('#btn-confirm-altar')?.addEventListener('click', () => {
      this.dispatchAction({ kind: 'use_altar' });
    });
    this.hudOverlay.querySelector('#btn-use-well')?.addEventListener('click', () => {
      this.dispatchAction({ kind: 'use_well' });
    });

    this.hudOverlay.querySelector('#btn-scout')?.addEventListener('click', () => {
      if (this.bossDefeatSequenceActive) return;
      if (this.mode.kind === 'scout') {
        this.mode = { kind: 'move' };
      } else {
        const left = Math.max(0, (this.state.scoutingMax ?? 6) - (this.state.scoutingUsed ?? 0));
        const cost = this.content.bosses.scouting.arcCostPerTile;
        if (left <= 0) return this.showToast('No scouting actions remaining this chapter.');
        if (active.arcs < cost) return this.showToast('Not enough Arcs to scout.');
        this.mode = { kind: 'scout' };
      }
      this.syncAll();
    });

    this.hudOverlay.querySelector('#btn-move')?.addEventListener('click', () => {
      if (this.bossDefeatSequenceActive) return;
      this.mode = { kind: 'move' };
      this.syncAll();
    });

    this.hudOverlay.querySelector('#btn-rest')?.addEventListener('click', () => {
      this.dispatchAction({ kind: 'rest' });
    });

    this.hudOverlay.querySelector('#btn-open-market')?.addEventListener('click', () => {
      this.marketOpen = true;
      this.renderGameHud();
    });

    this.hudOverlay.querySelector('#btn-close-market')?.addEventListener('click', () => {
      this.marketOpen = false;
      this.renderGameHud();
    });

    this.hudOverlay.querySelectorAll<HTMLElement>('[data-buy-item]').forEach((el) => {
      el.addEventListener('click', () => {
        const itemId = el.dataset.buyItem;
        if (itemId) this.dispatchAction({ kind: 'buy_market', itemId });
      });
    });

    this.hudOverlay.querySelectorAll<HTMLElement>('[data-upgrade-card]').forEach((el) => {
      el.addEventListener('click', () => {
        const cardId = el.dataset.upgradeCard;
        const kind = el.dataset.upgradeKind as 'power' | 'range' | undefined;
        if (cardId && (kind === 'power' || kind === 'range')) {
          this.dispatchAction({ kind: 'upgrade_card', cardId, upgradeKind: kind });
        }
      });
    });

    this.hudOverlay.querySelector('#btn-open-spring')?.addEventListener('click', () => {
      this.springOpen = true;
      this.renderGameHud();
    });
    this.hudOverlay.querySelector('#btn-close-spring')?.addEventListener('click', () => {
      this.springOpen = false;
      this.renderGameHud();
    });
    this.hudOverlay.querySelector('#btn-use-spring')?.addEventListener('click', () => {
      this.dispatchAction({ kind: 'use_healing_spring' });
    });

    this.hudOverlay.querySelector('#btn-open-pet-den')?.addEventListener('click', () => {
      this.petDenOpen = true;
      this.renderGameHud();
    });
    this.hudOverlay.querySelector('#btn-close-pet-den')?.addEventListener('click', () => {
      this.petDenOpen = false;
      this.renderGameHud();
    });
    this.hudOverlay.querySelector('#btn-adopt-pet')?.addEventListener('click', () => {
      this.dispatchAction({ kind: 'adopt_pet' });
    });

    this.hudOverlay.querySelector('#btn-open-watchtower')?.addEventListener('click', () => {
      this.watchtowerOpen = true;
      this.renderGameHud();
    });
    this.hudOverlay.querySelector('#btn-close-watchtower')?.addEventListener('click', () => {
      this.watchtowerOpen = false;
      this.renderGameHud();
    });
    this.hudOverlay.querySelector('#btn-use-watchtower')?.addEventListener('click', () => {
      this.dispatchAction({ kind: 'activate_watchtower' });
    });

    this.hudOverlay.querySelector('#btn-open-shrine')?.addEventListener('click', () => {
      this.shrineOpen = true;
      this.renderGameHud();
    });

    this.hudOverlay.querySelector('#btn-close-shrine')?.addEventListener('click', () => {
      this.shrineOpen = false;
      this.renderGameHud();
    });

    this.hudOverlay.querySelectorAll<HTMLElement>('[data-shrine-choice]').forEach((el) => {
      el.addEventListener('click', () => {
        const choiceId = el.dataset.shrineChoice;
        if (choiceId) this.dispatchAction({ kind: 'use_shrine', choiceId });
      });
    });

    this.hudOverlay.querySelectorAll<HTMLElement>('[data-pick-relic]').forEach((el) => {
      el.addEventListener('click', () => {
        const cardId = el.dataset.pickRelic;
        if (cardId) this.dispatchAction({ kind: 'choose_relic', cardId });
      });
    });

    this.hudOverlay.querySelector('#btn-open-gear')?.addEventListener('click', () => {
      this.gearOpen = true;
      this.renderGameHud();
    });

    this.hudOverlay.querySelector('#btn-close-gear')?.addEventListener('click', () => {
      this.gearOpen = false;
      this.renderGameHud();
    });

    this.hudOverlay.querySelectorAll<HTMLElement>('[data-equip-card]').forEach((el) => {
      el.addEventListener('click', () => {
        const cardId = el.dataset.equipCard;
        const slot = el.dataset.equipSlot as GearSlot | undefined;
        if (cardId && (slot === 'weapon' || slot === 'charm')) {
          this.dispatchAction({ kind: 'equip_gear', cardId, slot });
        }
      });
    });

    this.hudOverlay.querySelectorAll<HTMLElement>('[data-unequip-slot]').forEach((el) => {
      el.addEventListener('click', () => {
        const slot = el.dataset.unequipSlot as GearSlot | undefined;
        if (slot === 'weapon' || slot === 'charm') {
          this.dispatchAction({ kind: 'unequip_gear', slot });
        }
      });
    });

    this.hudOverlay.querySelector('#btn-end-turn')?.addEventListener('click', () => {
      this.dispatchAction({ kind: 'end_turn' });
    });

    this.hudOverlay.querySelector('#btn-confirm-card')?.addEventListener('click', () => {
      this.confirmSelectedCard();
    });

    this.hudOverlay.querySelector('#btn-cancel-card')?.addEventListener('click', () => {
      this.cancelSelection();
    });

    this.hudOverlay.querySelector('#btn-next-prep-room')?.addEventListener('click', () => {
      this.returnToRoomView();
    });

    this.hudOverlay.querySelector('#btn-play-again')?.addEventListener('click', () => {
      this.screen = 'char_select';
      this.renderCharSelect();
    });

    const endGameHandler = () => {
      if (!this.isSinglePlayer && this.wsConnected && this.room) {
        this.sendWs({ type: 'end_game' });
      } else {
        this.screen = 'start';
        this.syncAll();
      }
    };
    this.hudOverlay.querySelector('#btn-end-game-modal')?.addEventListener('click', endGameHandler);
  }

  private syncAll(): void {
    this.boardScene.sync(this.state, this.content, this.mode);
    if (this.screen === 'start') {
      this.renderStartScreen();
    } else if (this.screen === 'char_select') {
      this.renderCharSelect();
    } else if (this.screen === 'lobby') {
      this.renderLobby();
    } else {
      this.renderGameHud();
    }
  }
}

window.addEventListener('DOMContentLoaded', () => {
  new HollowhearthApp();
});
