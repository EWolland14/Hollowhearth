// Hollowhearth Client:
// 1. Exact Pre-Change Campfire Lobby & 6-Explorer Character Selection (with updated Arcs & stats only).
// 2. 10x10 Isometric Board on Dark Wood Table & Recessed Stone Mat with original explorer sprites untouched.
// 3. New Reusable (Gold Frame) & Earned (Bronze Frame) Card System with approved + matching-style card art.

import Phaser from 'phaser';
import {
  basicStrike,
  coordKey,
  createGame,
  endTurn,
  getActiveExplorer,
  getReachableTiles,
  getValidCardTargets,
  loadContent,
  moveExplorerAlongPath,
  playCard,
  type ActionTarget,
  type CardDef,
  type ContentBundle,
  type Coord,
  type ExplorerDef,
  type ExplorerState,
  type GameState
} from '@hollowhearth/engine';
import { IsometricBoardScene, type BoardInteractionMode, type HoverPayload } from './boardScene.js';
import './styles.css';

type Screen = 'lobby' | 'game';

interface LobbySlot {
  id: string;
  name: string;
  explorerId: string;
  ready: boolean;
  isHuman: boolean;
}

interface DisplayCardItem {
  key: string;
  cardId: string;
  instanceId: string | null; // null for Basic Strike
  name: string;
  category: 'reusable' | 'earned';
  arcCost: number;
  description: string;
  stats: Array<{ icon: 'sword' | 'range' | 'shield' | 'heal' | 'draw' | 'speed' | 'monument'; label: string }>;
  tag: string;
  disabled: boolean;
  disabledReason?: string;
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

/**
 * Approved illustrated card art (kept verbatim for existing cards) + matching-style
 * bold-silhouette, soft-top-lighting, rich-color art for every newly added card.
 * Every single one of the 26 cards has unique illustrated art (zero placeholders).
 */
function renderCardArtSvg(cardId: string): string {
  switch (cardId) {
    // --- APPROVED EXISTING ART (DO NOT RESTYLE) ---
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

    // --- MATCHING-STYLE ART FOR NEW REUSABLE CARDS ---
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

    // --- MATCHING-STYLE ART FOR EARNED POOL CARDS ---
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
    default:
      return `<svg viewBox="0 0 140 72" xmlns="http://www.w3.org/2000/svg">
        <rect width="140" height="72" fill="#1e222c"/>
        <polygon points="70,12 90,36 70,60 50,36" fill="#d4a84f" stroke="#f4dd9c" stroke-width="2"/>
      </svg>`;
  }
}

function buildCardStats(card: CardDef): DisplayCardItem['stats'] {
  const stats: DisplayCardItem['stats'] = [];
  if (card.effect.damage) {
    const hits = card.effect.hits && card.effect.hits > 1 ? `x${card.effect.hits}` : '';
    stats.push({ icon: 'sword', label: `${card.effect.damage}${hits}` });
  }
  if (card.range > 0) {
    stats.push({ icon: 'range', label: `${card.range}` });
  }
  if (card.effect.shield) {
    stats.push({ icon: 'shield', label: `+${card.effect.shield}` });
  }
  if (card.effect.heal) {
    stats.push({ icon: 'heal', label: `+${card.effect.heal}` });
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
  private screen: Screen = 'lobby';
  private state: GameState;
  private mode: BoardInteractionMode = { kind: 'move' };
  private inspectedExplorerId: string | null = null;
  private logOpen = false;
  private reducedMotion = false;
  private previewShowcase = false;
  private seed = 'hollow-visual-4';
  private roomCode = '8SJSQB';

  private lobbySlots: LobbySlot[];
  private lobbyChatOpen = false;

  private boardHost: HTMLElement;
  private hudOverlay: HTMLElement;
  private boardScene: IsometricBoardScene;
  private hoverEl: HTMLElement | null = null;
  private toastEl: HTMLElement | null = null;
  private toastTimer: number | null = null;

  constructor() {
    this.content = loadContent();
    this.boardHost = document.getElementById('board-host')!;
    this.hudOverlay = document.getElementById('hud-overlay')!;

    const params = new URLSearchParams(window.location.search);
    if (params.get('seed')) this.seed = params.get('seed')!;
    this.previewShowcase = params.get('preview') === '1';
    if (params.get('screen') === 'game' || this.previewShowcase) {
      this.screen = 'game';
    } else {
      this.screen = 'lobby';
    }

    this.lobbySlots = [
      { id: 'p0', name: 'Aldric', explorerId: 'aldric', ready: false, isHuman: true },
      { id: 'p1', name: 'Kestrel', explorerId: 'kestrel', ready: true, isHuman: false },
      { id: 'p2', name: 'Seraphine', explorerId: 'seraphine', ready: true, isHuman: false },
      { id: 'p3', name: 'Dorvan', explorerId: 'dorvan', ready: true, isHuman: false }
    ];

    this.state = this.createInitialState();
    this.inspectedExplorerId = getActiveExplorer(this.state).id;

    this.boardScene = new IsometricBoardScene({
      onTileClick: (coord) => this.handleTileClick(coord),
      onTargetEnemyClick: (target) => this.handleTargetEnemy(target),
      onTargetAllyClick: (explorerId) => this.handleTargetAlly(explorerId),
      onSelectTile: (coord) => {
        if (!coord && this.mode.kind !== 'move') {
          this.cancelSelection();
        }
      },
      onHover: (payload) => this.renderHoverTip(payload)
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
      if (ev.key === 'Escape' && this.mode.kind !== 'move') {
        this.cancelSelection();
      }
    });

    this.syncAll();
  }

  private createInitialState(): GameState {
    const selectedIds = this.lobbySlots.map((s) => s.explorerId);
    const uniqueIds = Array.from(new Set(selectedIds));
    for (const e of this.content.lists.explorers) {
      if (uniqueIds.length >= 4) break;
      if (!uniqueIds.includes(e.id)) uniqueIds.push(e.id);
    }

    const state = createGame({
      seed: this.seed,
      explorerIds: uniqueIds.slice(0, 4),
      content: this.content
    });

    if (this.previewShowcase) {
      this.applyVisualShowcase(state);
    }
    return state;
  }

  /**
   * Client-side visual showcase (?preview=1) revealing 75% of the 10x10 board,
   * spacing the 4 explorers across biomes with their real PNG sprites, and showing
   * Aldric's 2 gold-framed Reusable cards + 3 bronze-framed Earned cards + Basic Strike.
   */
  private applyVisualShowcase(state: GameState): void {
    for (const tile of Object.values(state.tiles)) {
      const distFromEdge = Math.min(tile.x, tile.y, state.width - 1 - tile.x);
      const isOuterCornerFog =
        (tile.x <= 1 && tile.y <= 1) ||
        (tile.x >= 8 && tile.y <= 1) ||
        (tile.x === 0 && tile.y === 2) ||
        (tile.x === 9 && tile.y === 2) ||
        (tile.x === 0 && tile.y >= 8) ||
        (tile.x === 9 && tile.y >= 8);
      if (!isOuterCornerFog && !tile.isBeastLair) {
        tile.revealed = true;
      } else if (distFromEdge >= 2 && !tile.isBeastLair) {
        tile.revealed = true;
      }
    }

    const walkable = Object.values(state.tiles).filter(
      (t) => t.revealed && !t.obstacle && !t.isBeastLair && !t.monument && t.y >= 2
    );
    const pickNear = (tx: number, ty: number, used: Coord[]): Coord => {
      const sorted = walkable
        .filter((t) => used.every((u) => Math.abs(u.x - t.x) + Math.abs(u.y - t.y) >= 3))
        .sort((a, b) => Math.abs(a.x - tx) + Math.abs(a.y - ty) - (Math.abs(b.x - tx) + Math.abs(b.y - ty)));
      return sorted[0] ? { x: sorted[0].x, y: sorted[0].y } : { x: state.campPosition.x, y: state.campPosition.y };
    };
    const desiredAnchors: Array<[number, number]> = [
      [state.campPosition.x, state.campPosition.y - 1],
      [2, 5],
      [7, 4],
      [5, 8]
    ];
    const placed: Coord[] = [];
    state.explorers.forEach((exp, idx) => {
      const [ax, ay] = desiredAnchors[idx] ?? [4, 7];
      const pos = pickNear(ax, ay, placed);
      exp.position = pos;
      placed.push(pos);
    });

    const aldric = state.explorers[0];
    if (aldric) {
      aldric.health = 12;
      aldric.maxHealth = 12;
      aldric.speedRemaining = 2;
      aldric.arcs = 3;
      // Showcase 2 Reusable (Gold) + 3 Earned (Bronze) = 5 + Basic Strike = 6 cards (hand limit 6!)
      aldric.earnedCardIds = ['heavy_strike', 'bow_shot', 'build_monument', 'swift_boots'];
      aldric.hand = [
        { instanceId: 'reusable_1', cardId: 'shield_bash' },
        { instanceId: 'reusable_2', cardId: 'holy_ward' },
        { instanceId: 'earned_1', cardId: 'heavy_strike' },
        { instanceId: 'earned_2', cardId: 'bow_shot' },
        { instanceId: 'earned_3', cardId: 'build_monument' }
      ];
    }

    const monTile = Object.values(state.tiles).find(
      (t) =>
        t.revealed &&
        !t.isCamp &&
        !t.obstacle &&
        !t.structureId &&
        !t.isBeastLair &&
        Math.abs(t.x - state.explorers[0].position.x) + Math.abs(t.y - state.explorers[0].position.y) === 1 &&
        !state.explorers.some((e) => e.position.x === t.x && e.position.y === t.y)
    );
    if (monTile && aldric) {
      monTile.monument = {
        id: 'mon_showcase_1',
        ownerId: aldric.id,
        ownerName: aldric.name,
        accentColor: aldric.accentColor,
        position: { x: monTile.x, y: monTile.y }
      };
    }

    const monsterCandidates = Object.values(state.tiles).filter(
      (t) =>
        t.revealed &&
        !t.isCamp &&
        !t.obstacle &&
        !t.monument &&
        !t.isBeastLair &&
        t.y >= 2 &&
        t.y <= 6 &&
        t.x >= 2 &&
        t.x <= 7 &&
        state.explorers.every((e) => Math.abs(e.position.x - t.x) + Math.abs(e.position.y - t.y) >= 2)
    );
    const chosenMons = [monsterCandidates[0], monsterCandidates[Math.floor(monsterCandidates.length / 2)]].filter(Boolean);
    chosenMons.forEach((tile, i) => {
      const mDef = this.content.lists.monsters.find((m) => m.biomeId === tile.biome);
      if (mDef) {
        state.monsters.push({
          id: `mon_preview_${i + 1}`,
          defId: mDef.id,
          name: mDef.name,
          biomeId: mDef.biomeId,
          position: { x: tile.x, y: tile.y },
          health: mDef.maxHealth,
          maxHealth: mDef.maxHealth,
          attack: mDef.attack,
          damageTag: mDef.damageTag,
          slowedNextTurn: 0
        });
      }
    });
  }

  private cancelSelection(): void {
    this.mode = { kind: 'move' };
    this.syncAll();
  }

  private showError(msg: string): void {
    if (!this.toastEl) {
      this.toastEl = document.createElement('div');
      this.toastEl.className = 'error-toast';
      document.body.appendChild(this.toastEl);
    }
    this.toastEl.innerHTML = `<svg width="15" height="15" viewBox="0 0 16 16" fill="#f0826c" aria-hidden="true"><path d="M8 1.5L15 14H1L8 1.5zm-.8 4.4v3.8h1.6V5.9H7.2zm0 5.1v1.5h1.6V11H7.2z"/></svg><span>${escapeHtml(msg)}</span>`;
    this.toastEl.style.display = 'inline-flex';
    if (this.toastTimer) window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      if (this.toastEl) this.toastEl.style.display = 'none';
    }, 3200);
  }

  private renderHoverTip(payload: HoverPayload | null): void {
    if (!payload || this.screen !== 'game') {
      if (this.hoverEl) this.hoverEl.style.display = 'none';
      return;
    }
    if (!this.hoverEl) {
      this.hoverEl = document.createElement('div');
      this.hoverEl.className = 'board-tooltip';
      document.body.appendChild(this.hoverEl);
    }
    this.hoverEl.innerHTML = `
      <div class="board-tooltip-title">${escapeHtml(payload.title)}</div>
      ${payload.lines.map((l) => `<div class="board-tooltip-line">${escapeHtml(l)}</div>`).join('')}
    `;
    const left = Math.min(window.innerWidth - 275, payload.clientX + 18);
    const top = Math.max(12, Math.min(window.innerHeight - 140, payload.clientY - 14));
    this.hoverEl.style.left = `${left}px`;
    this.hoverEl.style.top = `${top}px`;
    this.hoverEl.style.display = 'block';
  }

  private handleTileClick(coord: Coord): void {
    if (this.screen !== 'game' || this.state.status !== 'active') return;
    const active = getActiveExplorer(this.state);

    if (this.mode.kind === 'card') {
      const def = this.content.cards.get(this.mode.cardId);
      if (def?.targeting === 'adjacent_tile') {
        const res = playCard(this.state, active.id, this.mode.cardInstanceId, { coord }, this.content);
        if (!res.ok) {
          this.showError(res.error ?? 'Cannot build Monument on that tile.');
          return;
        }
        this.state = res.state;
        this.mode = { kind: 'move' };
        this.syncAll();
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
    if (!info || info.path.length === 0) return;

    const prevPos = { ...active.position };
    const res = moveExplorerAlongPath(this.state, active.id, coord, this.content);
    if (!res.ok) {
      this.showError(res.error ?? 'Cannot move there.');
      return;
    }
    this.state = res.state;
    const movedExp = this.state.explorers.find((e) => e.id === active.id);
    this.syncAll();
    if (movedExp) {
      this.boardScene.animateMove(active.id, prevPos, movedExp.position);
    }
  }

  private playConfirmedCombatFx(
    attackerPos: Coord,
    kind: 'melee' | 'ranged' | 'magic',
    target: ActionTarget | undefined,
    events: GameState['events'],
    colorHex?: string
  ): void {
    const dmgEv = events.find((e) => e.type === 'monster_damaged' || e.type === 'beast_damaged');
    const dmgNum = typeof dmgEv?.data?.damage === 'number' ? `-${dmgEv.data.damage}` : undefined;
    let toCoord: Coord = attackerPos;
    let targetSpriteId: string | undefined;

    if (target?.targetBeast) {
      toCoord = this.state.beast.position;
      targetSpriteId = 'boss_titan';
    } else if (target?.monsterId) {
      const m = this.state.monsters.find((x) => x.id === target.monsterId);
      toCoord = m?.position ?? attackerPos;
      targetSpriteId = `mob_${target.monsterId}`;
    } else if (target?.explorerId) {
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
      targetSpriteId,
      floatingText: dmgNum,
      floatingColor: kind === 'magic' ? '#9be28d' : '#ffcf86'
    });
  }

  private handleTargetEnemy(target: ActionTarget): void {
    if (this.screen !== 'game' || this.state.status !== 'active') return;
    const active = getActiveExplorer(this.state);
    const attackerPos = { ...active.position };
    if (this.mode.kind === 'basic_strike') {
      const res = basicStrike(this.state, active.id, target, this.content);
      if (!res.ok) {
        this.showError(res.error ?? 'Basic Attack failed.');
        return;
      }
      this.state = res.state;
      this.mode = { kind: 'move' };
      this.syncAll();
      this.playConfirmedCombatFx(attackerPos, 'melee', target, res.events);
      return;
    }
    if (this.mode.kind === 'card') {
      const cardDef = this.content.cards.get(this.mode.cardId);
      const res = playCard(this.state, active.id, this.mode.cardInstanceId, target, this.content);
      if (!res.ok) {
        this.showError(res.error ?? 'Card could not be played.');
        return;
      }
      this.state = res.state;
      this.mode = { kind: 'move' };
      this.syncAll();
      this.playConfirmedCombatFx(attackerPos, cardDef?.effect.isBowShot ? 'ranged' : 'melee', target, res.events);
    }
  }

  private handleTargetAlly(explorerId: string): void {
    if (this.screen !== 'game' || this.state.status !== 'active' || this.mode.kind !== 'card') return;
    const active = getActiveExplorer(this.state);
    const attackerPos = { ...active.position };
    const res = playCard(this.state, active.id, this.mode.cardInstanceId, { explorerId }, this.content);
    if (!res.ok) {
      this.showError(res.error ?? 'Cannot target that explorer.');
      return;
    }
    this.state = res.state;
    this.mode = { kind: 'move' };
    this.syncAll();
    this.playConfirmedCombatFx(attackerPos, 'magic', { explorerId }, res.events, '#86cf7e');
  }

  private handleCardClick(item: DisplayCardItem): void {
    if (this.state.status !== 'active') return;
    if (item.disabled) {
      this.showError(item.disabledReason ?? 'Card cannot be played right now.');
      return;
    }

    if (item.cardId === 'basic_strike') {
      if (this.mode.kind === 'basic_strike') {
        this.cancelSelection();
      } else {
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
        (m) => Math.abs(m.position.x - active.position.x) + Math.abs(m.position.y - active.position.y) === 1
      );
      if (adjEnemy) {
        this.handleTargetEnemy({ monsterId: adjEnemy.id });
        return;
      }
      if (
        this.state.beast.awakened &&
        this.state.beast.health > 0 &&
        Math.abs(this.state.beast.position.x - active.position.x) +
          Math.abs(this.state.beast.position.y - active.position.y) ===
          1
      ) {
        this.handleTargetEnemy({ targetBeast: true });
        return;
      }
      this.showError('No adjacent enemy in range for Basic Strike.');
      return;
    }

    if (this.mode.kind !== 'card') return;
    const def = this.content.cards.get(this.mode.cardId);
    if (!def) return;

    if (def.targeting === 'self' || def.targeting === 'all_adjacent_enemies' || def.targeting === 'self_or_adjacent_ally') {
      const res = playCard(
        this.state,
        active.id,
        this.mode.cardInstanceId,
        def.targeting === 'self_or_adjacent_ally' ? { explorerId: active.id } : undefined,
        this.content
      );
      if (!res.ok) {
        this.showError(res.error ?? 'Card could not be played.');
        return;
      }
      this.state = res.state;
      this.mode = { kind: 'move' };
      this.syncAll();
      return;
    }

    const targets = getValidCardTargets(this.state, active.id, def.id, this.content);
    if (targets.length === 1) {
      const res = playCard(this.state, active.id, this.mode.cardInstanceId, targets[0], this.content);
      if (!res.ok) {
        this.showError(res.error ?? 'Card could not be played.');
        return;
      }
      this.state = res.state;
      this.mode = { kind: 'move' };
      this.syncAll();
      return;
    }
    this.showError('Click a highlighted target on the board to confirm.');
  }

  private handleEndTurn(): void {
    if (this.state.status !== 'active') return;
    const res = endTurn(this.state, this.content);
    if (!res.ok) {
      this.showError(res.error ?? 'Cannot end turn right now.');
      return;
    }
    this.state = res.state;
    this.mode = { kind: 'move' };
    this.inspectedExplorerId = getActiveExplorer(this.state).id;
    this.syncAll();
  }

  private getDisplayCards(active: ExplorerState): DisplayCardItem[] {
    const items: DisplayCardItem[] = [
      {
        key: 'basic_strike',
        cardId: 'basic_strike',
        instanceId: null,
        name: 'Basic Attack',
        category: 'reusable',
        arcCost: 0,
        description: `Deal ${this.content.config.basicStrikeDamage} damage to an adjacent target. Free once per turn.`,
        stats: [
          { icon: 'sword', label: `${this.content.config.basicStrikeDamage}` },
          { icon: 'range', label: `${this.content.config.basicStrikeRange}` }
        ],
        tag: 'FREE ATTACK',
        disabled: active.usedBasicStrikeThisTurn,
        disabledReason: 'Basic Attack already used this turn.'
      }
    ];

    for (const inst of active.hand) {
      const def = this.content.cards.get(inst.cardId);
      if (!def) continue;
      const canAfford = active.arcs >= def.arcCost;
      items.push({
        key: inst.instanceId,
        cardId: def.id,
        instanceId: inst.instanceId,
        name: def.name,
        category: def.reusable ? 'reusable' : 'earned',
        arcCost: def.arcCost,
        description: def.description,
        stats: buildCardStats(def),
        tag: def.reusable ? 'REUSABLE' : 'EARNED',
        disabled: !canAfford,
        disabledReason: !canAfford ? `Requires ${def.arcCost} Arcs.` : undefined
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

  /**
   * EXACT pre-change Campfire Lobby & 6-Explorer Character Selection layout:
   * Same backdrop, logo, room code pill, 4 corner banners, 4 campfire actors,
   * top-right buttons, 6-portrait roster grid, and dossier panel — updated ONLY
   * for per-explorer HP/SPD/Arcs and Reusable cards (Arcs everywhere, zero Ember).
   */
  private renderLobby(): void {
    const me = this.lobbySlots[0];
    const selectedChar =
      this.content.explorers.get(me.explorerId) ?? this.content.lists.explorers[0];

    const renderCornerBanner = (idx: number) => {
      const p = this.lobbySlots[idx];
      if (!p) {
        return `
          <div class="corner-banner" style="opacity:0.55">
            <div class="corner-portrait" style="display:flex;align-items:center;justify-content:center;color:var(--text-muted)">?</div>
            <div>
              <div style="font-weight:700;font-size:13px">Player ${idx + 1}</div>
              <div style="font-size:11.5px;color:var(--text-muted)">Waiting to join</div>
            </div>
          </div>`;
      }
      const ch = this.content.explorers.get(p.explorerId);
      const portraitSrc = ch ? `/assets/chars/${ch.spriteId}_card.jpg` : '';
      return `
        <div class="corner-banner ${p.ready ? 'ready' : ''}">
          ${
            portraitSrc
              ? `<img class="corner-portrait" src="${portraitSrc}" alt="${escapeHtml(ch!.fullName)}" style="--accent:${ch!.accentColor}" />`
              : `<div class="corner-portrait"></div>`
          }
          <div style="flex:1">
            <div style="font-weight:700;font-size:13px;color:var(--gold-bright)">${escapeHtml(p.name)}</div>
            <div style="font-size:11.5px;color:var(--text-body)">${ch ? escapeHtml(ch.fullName) : 'Selecting Explorer'}</div>
          </div>
          <span class="num" style="font-size:11px;font-weight:700;color:${p.ready ? '#ffe294' : '#9c9285'}">${p.ready ? 'READY' : 'WAIT'}</span>
        </div>`;
    };

    const actorsHtml = this.lobbySlots
      .map((p, idx) => {
        const ch = this.content.explorers.get(p.explorerId);
        if (!ch) return '';
        return `
          <div class="campfire-actor slot-${idx} ${p.ready ? 'ready' : ''}">
            <div class="actor-tag">${escapeHtml(ch.name.toUpperCase())}</div>
            <img class="standee" src="/assets/chars/${ch.spriteId}.png" alt="${escapeHtml(ch.fullName)}" />
            <div class="actor-shadow"></div>
          </div>`;
      })
      .join('');

    const rosterHtml = this.content.lists.explorers
      .map((ch) => {
        const isMine = me.explorerId === ch.id;
        return `
          <div class="roster-tile ${isMine ? 'selected' : ''}" data-pick-char="${escapeHtml(ch.id)}" title="${escapeHtml(ch.fullName)}">
            <img src="/assets/chars/${ch.spriteId}_card.jpg" alt="${escapeHtml(ch.fullName)}" />
            <div class="roster-name">${escapeHtml(ch.name.toUpperCase())}</div>
          </div>`;
      })
      .join('');

    const reusableDefs = selectedChar.reusableCardIds
      .map((cid) => this.content.cards.get(cid))
      .filter((c): c is CardDef => Boolean(c));

    this.hudOverlay.innerHTML = `
      <div class="campfire-stage" style="--fire-glow:0.38">
        <div class="campfire-vignette"></div>

        <div class="lobby-top-bar">
          <div class="lobby-corner-group">
            ${renderCornerBanner(0)}
            ${renderCornerBanner(1)}
          </div>

          <div class="lobby-center-header">
            <img src="/assets/logo.png" alt="Hollowhearth" />
            <div>
              <span class="room-code-pill">
                <span>Code:</span>
                <strong class="num" style="color:var(--gold-bright)">${escapeHtml(this.roomCode)}</strong>
                <span class="num" style="color:var(--text-muted)">${this.lobbySlots.length}/4</span>
              </span>
            </div>
          </div>

          <div class="lobby-corner-group" style="align-items:flex-end">
            ${renderCornerBanner(2)}
            ${renderCornerBanner(3)}
            <div class="row" style="margin-top:4px">
              <button id="lobby-drop-bot">DROP BOT</button>
              <button id="lobby-chronicles">CHRONICLES</button>
              <button id="lobby-toggle-chat">CHAT</button>
              <button id="lobby-settings">SETTINGS</button>
            </div>
          </div>
        </div>

        <div class="campfire-circle">${actorsHtml}</div>

        <div class="lobby-bottom-dock">
          <div class="stone-panel roster-strip">
            <div class="row" style="justify-content:space-between">
              <h3 style="font-size:15px">Choose Your Explorer</h3>
              <button id="lobby-ready" class="primary">READY</button>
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

    // Wire exact pre-change selection behavior
    this.hudOverlay.querySelectorAll<HTMLElement>('[data-pick-char]').forEach((el) => {
      el.addEventListener('click', () => {
        const pickedId = el.dataset.pickChar;
        if (!pickedId) return;
        const pickedDef = this.content.explorers.get(pickedId);
        if (!pickedDef) return;
        // If another slot held this explorer, swap them cleanly
        const other = this.lobbySlots.find((s, i) => i > 0 && s.explorerId === pickedId);
        if (other) {
          other.explorerId = this.lobbySlots[0].explorerId;
          other.name = this.content.explorers.get(other.explorerId)?.name ?? other.name;
        }
        this.lobbySlots[0].explorerId = pickedId;
        this.lobbySlots[0].name = pickedDef.name;
        this.renderLobby();
      });
    });

    this.hudOverlay.querySelector('#lobby-ready')?.addEventListener('click', () => {
      this.lobbySlots[0].ready = true;
      this.state = this.createInitialState();
      this.inspectedExplorerId = getActiveExplorer(this.state).id;
      this.screen = 'game';
      this.syncAll();
    });

    this.hudOverlay.querySelector('#lobby-drop-bot')?.addEventListener('click', () => {
      if (this.lobbySlots.length > 2) {
        this.lobbySlots.pop();
        this.renderLobby();
      }
    });

    this.hudOverlay.querySelector('#lobby-toggle-chat')?.addEventListener('click', () => {
      this.lobbyChatOpen = !this.lobbyChatOpen;
      this.renderLobby();
    });
  }

  private renderGameHud(): void {
    const active = getActiveExplorer(this.state);
    const inspectedDef =
      this.content.explorers.get(this.inspectedExplorerId ?? active.id) ??
      this.content.explorers.get(active.id) ??
      this.content.lists.explorers[0];
    const inspectedSnap = this.getExplorerSnapshot(inspectedDef);

    const explorerCardHtml = `
      <section class="explorer-card" aria-label="Explorer Details">
        <div class="explorer-card-header">
          <div class="explorer-identity">
            <img class="explorer-mini-portrait" src="/assets/chars/${escapeHtml(inspectedDef.spriteId)}_card.jpg" alt="${escapeHtml(inspectedDef.fullName)}" style="border-color:${escapeHtml(inspectedDef.accentColor)}" />
            <span class="explorer-name">${escapeHtml(inspectedDef.name)}</span>
            <span class="explorer-role">${escapeHtml(inspectedDef.role)}</span>
          </div>
          <div class="explorer-stat-row">
            <span class="stat-chip">${iconHeart()}<span>HP ${inspectedSnap.hp}</span></span>
            <span class="stat-sep">|</span>
            <span class="stat-chip">${iconBoot()}<span>SPD ${inspectedSnap.spd}</span></span>
            <span class="stat-sep">|</span>
            <span class="stat-chip">${iconArcCoin()}<span>ARCS ${inspectedSnap.arcs}</span></span>
          </div>
        </div>
        <div class="explorer-card-flavor">${escapeHtml(inspectedDef.flavorText)}</div>
      </section>
    `;

    const rosterItemsHtml = this.content.lists.explorers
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

    const topHudHtml = `
      <header class="top-hud">
        ${explorerCardHtml}
        <nav class="hud-roster-strip" aria-label="Explorers">
          <div class="round-tag">
            <span class="round-label">Round</span>
            <span class="round-value">${this.state.round}</span>
          </div>
          ${rosterItemsHtml}
        </nav>
        <div class="corner-actions">
          <button type="button" class="corner-menu-btn" id="btn-toggle-log">Log</button>
        </div>
      </header>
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

        const costGemCls = ['card-cost-gem'];
        if (item.arcCost === 0) costGemCls.push('is-free');
        if (item.disabled && item.arcCost > active.arcs) costGemCls.push('unaffordable');

        const statsHtml = item.stats
          .map((s) => `<span class="card-stat-pill">${iconStatMini(s.icon)}<span>${escapeHtml(s.label)}</span></span>`)
          .join('');

        return `
          <button type="button" class="${cls.join(' ')}" data-card-key="${escapeHtml(item.key)}">
            <div class="${costGemCls.join(' ')}" title="${item.arcCost} Arcs">
              ${iconArcCoin('stat-icon arcs')}
              <span class="card-cost-num">${item.arcCost}</span>
            </div>
            <div class="card-art">${renderCardArtSvg(item.cardId)}</div>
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

    const bottomHudHtml = `
      <footer class="bottom-hud">
        <div class="hand-stage">
          ${selectionBarHtml}
          <div class="card-hand" role="list" aria-label="Card Hand">
            ${cardsHtml}
          </div>
        </div>
        <div class="action-buttons">
          <button type="button" class="action-btn move-btn${this.mode.kind === 'move' ? ' is-active' : ''}" id="btn-move">Move</button>
          <button type="button" class="action-btn end-turn-btn" id="btn-end-turn">End Turn</button>
        </div>
      </footer>
    `;

    const logDrawerHtml = this.logOpen
      ? `
        <aside class="log-drawer" aria-label="Event Log">
          <div class="log-drawer-header">
            <span class="log-drawer-title">Chronicle Log</span>
            <button type="button" class="log-close-btn" id="btn-close-log">Close</button>
          </div>
          <div class="log-drawer-body">
            ${this.state.events
              .slice(-30)
              .reverse()
              .map(
                (ev) =>
                  `<div class="log-entry"><span class="log-entry-round">R${ev.round}</span>${escapeHtml(ev.message)}</div>`
              )
              .join('')}
          </div>
          <div class="log-drawer-footer">
            <button type="button" class="drawer-util-btn" id="btn-to-lobby">Lobby</button>
            <button type="button" class="drawer-util-btn" id="btn-reduce-motion">${this.reducedMotion ? 'Motion: Off' : 'Motion: On'}</button>
            <button type="button" class="drawer-util-btn" id="btn-recenter">Center</button>
            <button type="button" class="drawer-util-btn" id="btn-new-game">New</button>
          </div>
        </aside>
      `
      : '';

    const endScreenHtml =
      this.state.status !== 'active'
        ? `
          <div class="end-backdrop">
            <div class="end-panel">
              <div class="end-title ${this.state.status}">${this.state.status === 'won' ? 'VICTORY' : 'DEFEAT'}</div>
              <p class="end-copy">${
                this.state.status === 'won'
                  ? 'The Beast falls silent beneath the hearth of Hollowhearth.'
                  : 'Every explorer has fallen. The Hollow claims the campfire.'
              }</p>
              <div class="end-stats">Rounds: ${this.state.round} | Tiles Revealed: ${this.state.stats.tilesRevealed} | Monuments: ${this.state.stats.monumentsBuilt}</div>
              <button type="button" class="action-btn end-turn-btn" id="btn-play-again">Play Again</button>
            </div>
          </div>
        `
        : '';

    this.hudOverlay.innerHTML = `${topHudHtml}${bottomHudHtml}${logDrawerHtml}${endScreenHtml}`;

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

    this.hudOverlay.querySelector('#btn-move')?.addEventListener('click', () => {
      this.mode = { kind: 'move' };
      this.syncAll();
    });

    this.hudOverlay.querySelector('#btn-end-turn')?.addEventListener('click', () => {
      this.handleEndTurn();
    });

    this.hudOverlay.querySelector('#btn-confirm-card')?.addEventListener('click', () => {
      this.confirmSelectedCard();
    });

    this.hudOverlay.querySelector('#btn-cancel-card')?.addEventListener('click', () => {
      this.cancelSelection();
    });

    this.hudOverlay.querySelector('#btn-to-lobby')?.addEventListener('click', () => {
      this.logOpen = false;
      this.screen = 'lobby';
      this.syncAll();
    });

    this.hudOverlay.querySelector('#btn-reduce-motion')?.addEventListener('click', () => {
      this.reducedMotion = !this.reducedMotion;
      this.boardScene.setReducedMotion(this.reducedMotion);
      this.renderGameHud();
    });

    this.hudOverlay.querySelector('#btn-toggle-log')?.addEventListener('click', () => {
      this.logOpen = !this.logOpen;
      this.renderGameHud();
    });

    this.hudOverlay.querySelector('#btn-close-log')?.addEventListener('click', () => {
      this.logOpen = false;
      this.renderGameHud();
    });

    this.hudOverlay.querySelector('#btn-recenter')?.addEventListener('click', () => {
      this.boardScene.fitCameraToBoard();
    });

    this.hudOverlay.querySelector('#btn-new-game')?.addEventListener('click', () => {
      this.seed = `hollow-${Math.floor(Math.random() * 9000 + 1000)}`;
      this.state = this.createInitialState();
      this.mode = { kind: 'move' };
      this.inspectedExplorerId = getActiveExplorer(this.state).id;
      this.syncAll();
    });

    this.hudOverlay.querySelector('#btn-play-again')?.addEventListener('click', () => {
      this.seed = `hollow-${Math.floor(Math.random() * 9000 + 1000)}`;
      this.state = this.createInitialState();
      this.mode = { kind: 'move' };
      this.inspectedExplorerId = getActiveExplorer(this.state).id;
      this.syncAll();
    });
  }

  private syncAll(): void {
    this.boardScene.sync(this.state, this.content, this.mode);
    if (this.screen === 'lobby') {
      this.renderLobby();
    } else {
      this.renderGameHud();
    }
  }
}

window.addEventListener('DOMContentLoaded', () => {
  new HollowhearthApp();
});
