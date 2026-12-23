// M9: Hollowhearth Desktop Browser Client
// Strict two-font stone-carved UI, Campfire Lobby matching reference art, Solo Test side dock,
// detailed character portraits, zero em dashes, tabular numbers, and illustrated Phaser 3 board.

import './styles.css';
import Phaser from 'phaser';
import { io, type Socket } from 'socket.io-client';
import { HollowhearthBoardScene, type ScreenNamePlate } from './boardScene';
import { AudioManager } from './audio';
import {
  applySettingsToDom,
  KEYBOARD_SHORTCUTS,
  loadSettings,
  saveSettings,
  type UserSettings
} from './settings';
import type {
  ApiContent,
  ChatMsg,
  LobbyStatePayload,
  ProjectedGameView,
  ProjectedPlayer,
  ToolMode
} from './types';

type Screen = 'menu' | 'lobby' | 'game';
type DrawerTab = null | 'chat' | 'overview' | 'traitor' | 'build' | 'location' | 'items' | 'trade';

const WARN_ICON_SVG = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#ffd2d2" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>`;
const COIN_ICON_SVG = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="9.5" fill="#f3c653" stroke="#7d4f12" stroke-width="2"/><circle cx="12" cy="12" r="5.5" fill="none" stroke="#fff3c4" stroke-width="1.5"/></svg>`;
const CRYSTAL_ICON_SVG = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none"><polygon points="12,2 20,10 12,22 4,10" fill="#58b9f5" stroke="#184a7a" stroke-width="1.8"/><polygon points="12,2 16,10 12,18 8,10" fill="#bce8ff" opacity="0.55"/></svg>`;
const HEART_ICON_SVG = `<svg width="13" height="13" viewBox="0 0 24 24" fill="#ef6868"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg>`;
const BOOT_ICON_SVG = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#4fd1c5" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 4v9l-3 4v3h16v-3l-5-3-2-10H7z"/></svg>`;

const UNLIT_CAMPFIRE_SVG = `<svg width="78" height="54" viewBox="0 0 96 66" fill="none" aria-hidden="true">
  <ellipse cx="48" cy="51" rx="34" ry="9" stroke="#d4a04a" stroke-opacity="0.45" stroke-width="1.5" stroke-dasharray="4 4"/>
  <path d="M22 46 L72 30" stroke="#d4a04a" stroke-width="2.4" stroke-linecap="round"/>
  <path d="M74 46 L24 30" stroke="#d4a04a" stroke-width="2.4" stroke-linecap="round"/>
  <path d="M31 49 L65 49" stroke="#f2c96b" stroke-opacity="0.7" stroke-width="2" stroke-linecap="round"/>
  <ellipse cx="22" cy="50" rx="5.5" ry="3.2" stroke="#d4a04a" stroke-width="1.5"/>
  <ellipse cx="36" cy="54" rx="6" ry="3.2" stroke="#d4a04a" stroke-width="1.5"/>
  <ellipse cx="52" cy="55" rx="6.5" ry="3.3" stroke="#d4a04a" stroke-width="1.5"/>
  <ellipse cx="67" cy="53" rx="5.5" ry="3.1" stroke="#d4a04a" stroke-width="1.5"/>
  <ellipse cx="77" cy="48" rx="4.8" ry="2.8" stroke="#d4a04a" stroke-width="1.5"/>
  <path d="M48 25 C46 19, 51 16, 48 10" stroke="#f2c96b" stroke-opacity="0.45" stroke-width="1.4" stroke-linecap="round" stroke-dasharray="2 3"/>
  <path d="M40 27 C38 22, 42 20, 40 15" stroke="#f2c96b" stroke-opacity="0.32" stroke-width="1.2" stroke-linecap="round" stroke-dasharray="2 3"/>
  <path d="M56 27 C58 22, 54 20, 56 15" stroke="#f2c96b" stroke-opacity="0.32" stroke-width="1.2" stroke-linecap="round" stroke-dasharray="2 3"/>
</svg>`;

function renderHunterEmblems(filled: number, total: number): string {
  const icons: string[] = [];
  for (let i = 0; i < total; i++) {
    const active = i < filled;
    icons.push(
      `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <circle cx="12" cy="8" r="3.6" fill="${active ? '#f2c96b' : 'none'}" stroke="${active ? '#f2c96b' : '#5f6b8a'}" stroke-width="1.8"/>
        <path d="M5.5 19.5c0-3.4 2.9-5.8 6.5-5.8s6.5 2.4 6.5 5.8" fill="${active ? 'rgba(242,201,107,0.35)' : 'none'}" stroke="${active ? '#f2c96b' : '#5f6b8a'}" stroke-width="1.8" stroke-linecap="round"/>
      </svg>`
    );
  }
  return `<span class="room-hunter-icons" aria-label="${filled} of ${total} players">${icons.join('')}</span>`;
}

function renderLogoEmbersHtml(): string {
  const sparks: string[] = [];
  for (let i = 0; i < 10; i++) {
    const x = 16 + ((i * 11) % 68);
    const dur = 7.5 + (i % 4) * 1.6;
    const delay = (i * 0.9) % 7;
    const drift = (i % 2 === 0 ? 1 : -1) * (8 + (i % 3) * 8);
    sparks.push(
      `<span class="logo-ember-dot" style="--x:${x}%;--dur:${dur}s;--delay:${delay}s;--drift:${drift}px"></span>`
    );
  }
  return `<div class="logo-ember-drift" aria-hidden="true">${sparks.join('')}</div>`;
}

function renderPanelBrackets(): string {
  return `<span class="panel-bracket tl" aria-hidden="true"></span><span class="panel-bracket tr" aria-hidden="true"></span><span class="panel-bracket bl" aria-hidden="true"></span><span class="panel-bracket br" aria-hidden="true"></span>`;
}

function renderEmbersHtml(): string {
  const sparks: string[] = [];
  for (let i = 0; i < 18; i++) {
    const x = 40 + ((i * 7) % 21);
    const dur = 3.2 + (i % 5) * 0.75;
    const delay = (i * 0.37) % 4;
    const drift = ((i % 2 === 0 ? 1 : -1) * (12 + (i % 4) * 14));
    sparks.push(
      `<span class="ember-spark" style="--x:${x}%;--dur:${dur}s;--delay:${delay}s;--drift:${drift}px"></span>`
    );
  }
  return `<div class="ember-layer">${sparks.join('')}</div>`;
}

class HollowhearthApp {
  private overlay = document.getElementById('ui-overlay')!;
  private phaserRoot = document.getElementById('phaser-root')!;
  private nameplatesEl = document.getElementById('hh-nameplates')!;

  private socket: Socket;
  private content: ApiContent | null = null;
  private settings: UserSettings = loadSettings();
  private audio: AudioManager;
  private boardScene: HollowhearthBoardScene | null = null;
  private phaserGame: Phaser.Game | null = null;

  private screen: Screen = 'menu';
  private menuFadePending = true;
  private publicRooms: Array<{ code: string; name: string; playerCount: number; maxPlayers: number }> = [];
  private lobby: LobbyStatePayload | null = null;
  private gameView: ProjectedGameView | null = null;
  private chatMessages: ChatMsg[] = [];

  private playerId: string | null = null;
  private roomCode: string | null = null;
  private sessionToken: string | null = null;
  private playerName = '';

  private drawer: DrawerTab = null;
  private chatSubTab: 'chat' | 'log' = 'chat';
  private cornerMenuOpen = false;
  private actRadialOpen = false;
  private lobbyChatOpen = false;
  private toolMode: ToolMode = { kind: 'move' };
  private showSettings = false;
  private showHowToPlay = false;
  private showChronicles = false;
  private showMarket = false;
  private hoveredMarketId: string | null = null;
  private speedBanner: string | null = null;
  private speedTimer: number | null = null;
  private chroniclesTab: 'history' | 'careers' | 'codex' | 'balance' = 'history';
  private chroniclesData: {
    database: string;
    backend: string;
    matches: any[];
    profiles: any[];
    discoveries: any[];
    telemetry: any;
  } | null = null;
  private inspectedPlayerId: string | null = null;

  private errorBanner: string | null = null;
  private errorTimer: number | null = null;
  private unlockBanner: string | null = null;
  private unlockTimer: number | null = null;

  private traitorCutscene: { traitorName: string; script: string; secondsLeft: number } | null = null;
  private victoryPhase: 'scene' | 'summary' = 'scene';
  private victoryReturnCountdown = 30;
  private victoryTimerHandle: number | null = null;

  private hoverInfo: { title: string; lines: string[]; clientX: number; clientY: number } | null = null;
  private lastLogSeq = 0;

  constructor() {
    applySettingsToDom(this.settings);
    this.audio = new AudioManager(this.settings);
    this.socket = io();
    this.bindSocket();
    this.bindKeyboard();
    this.bindCardDrop();
    void this.bootstrap();
  }

  private async bootstrap(): Promise<void> {
    try {
      const [contentRes, roomsRes] = await Promise.all([
        fetch('/api/content').then((r) => r.json()),
        fetch('/api/rooms').then((r) => r.json())
      ]);
      this.content = contentRes as ApiContent;
      this.publicRooms = roomsRes.rooms ?? [];
    } catch {
      this.showError('Unable to reach the Hollowhearth server. Start the server and refresh.');
    }

    const saved = sessionStorage.getItem('hollowhearth.session');
    if (saved) {
      try {
        const s = JSON.parse(saved);
        if (s.roomCode && s.playerId && s.sessionToken) {
          this.socket.emit('room:reconnect', s, (res: any) => {
            if (res?.ok) {
              this.roomCode = s.roomCode;
              this.playerId = s.playerId;
              this.sessionToken = s.sessionToken;
            } else {
              sessionStorage.removeItem('hollowhearth.session');
            }
          });
        }
      } catch {
        // ignore invalid session payload
      }
    }

    this.render();
  }

  private ensurePhaser(): void {
    if (this.phaserGame) return;
    this.boardScene = new HollowhearthBoardScene({
      onTileClick: (x, y, tileExplored) => this.handleBoardTileClick(x, y, tileExplored),
      onMovePath: (steps) => this.executeMoveSteps(steps),
      onMonsterClick: (monsterId, x, y) => this.handleBoardMonsterClick(monsterId, x, y),
      onBossClick: (x, y) => this.handleBoardBossClick(x, y),
      onPlayerClick: (pid) => {
        this.inspectedPlayerId = pid;
        this.render();
      },
      onHoverInfo: (info) => {
        this.hoverInfo = info;
        this.renderTooltip();
      },
      onNamePlates: (plates) => {
        this.renderNamePlates(plates);
      }
    });

    this.phaserGame = new Phaser.Game({
      type: Phaser.AUTO,
      parent: this.phaserRoot,
      width: window.innerWidth,
      height: window.innerHeight,
      scale: { mode: Phaser.Scale.RESIZE, autoCenter: Phaser.Scale.CENTER_BOTH },
      scene: [this.boardScene]
    });
  }

  private bindSocket(): void {
    this.socket.on('lobby:state', (payload: LobbyStatePayload) => {
      this.lobby = payload;
      this.chatMessages = payload.chat ?? this.chatMessages;
      if (payload.status === 'lobby' || payload.status === 'countdown') {
        this.screen = 'lobby';
        this.gameView = null;
        this.stopVictoryTimer();
        this.audio.setMusicMood('campfire');
      }
      this.render();
    });

    this.socket.on('chat:message', (msg: ChatMsg) => {
      this.chatMessages.push(msg);
      if (this.chatMessages.length > 100) this.chatMessages.shift();
      this.render();
    });

    this.socket.on('game:state', (payload: { status: string; view: ProjectedGameView }) => {
      this.screen = 'game';
      this.ensurePhaser();
      const prevOutcome = this.gameView?.outcome ?? 'none';
      this.gameView = payload.view;

      this.audio.setMusicMood(this.gameView.boss.spawned ? 'boss' : 'exploration');

      for (const ev of this.gameView.log) {
        if (ev.seq <= this.lastLogSeq) continue;
        this.lastLogSeq = ev.seq;

        if (ev.type === 'ability_unlocked' || ev.type === 'wizard_unlocked') {
          this.showUnlock(ev.message);
          this.audio.playSfx('major');
        } else if (ev.type === 'boss_spawned' || ev.type === 'boss_half_health_shift' || ev.type === 'player_eliminated') {
          this.boardScene?.triggerMajorEffect('flash');
          this.audio.playSfx('major');
        } else if (ev.type === 'boss_ability_cast') {
          this.boardScene?.triggerMajorEffect('shake');
          this.audio.playSfx('combat');
        } else if (ev.type === 'combat_damage') {
          const toPos = (ev.data?.toPos as { x: number; y: number } | undefined) ?? this.gameView.monsters.find((m) => m.id === ev.data?.targetMonsterId)?.position;
          const fromPos = (ev.data?.fromPos as { x: number; y: number } | null | undefined) ?? null;
          const dmg = Number(ev.data?.damage ?? 0);
          const weak = Boolean(ev.data?.weaknessHit);
          const style = (ev.data?.attackStyle as 'melee' | 'ranged' | 'magic' | 'stone_strike' | undefined) ?? 'melee';
          if (toPos) {
            this.boardScene?.playAttackAnimation({
              fromPos,
              toPos,
              targetEntityKey: ev.data?.targetMonsterId ? `mob_${ev.data.targetMonsterId}` : undefined,
              attackStyle: style,
              damageType: String(ev.data?.damageType ?? 'blade'),
              damage: dmg,
              weaknessHit: weak
            });
          }
          this.audio.playSfx('combat');
        } else if (ev.type === 'combat_immune') {
          const toPos = ev.data?.toPos as { x: number; y: number } | undefined;
          const fromPos = (ev.data?.fromPos as { x: number; y: number } | null | undefined) ?? null;
          if (toPos) {
            this.boardScene?.playAttackAnimation({
              fromPos,
              toPos,
              targetEntityKey: ev.data?.monsterId ? `mob_${ev.data.monsterId}` : undefined,
              attackStyle: 'melee',
              damageType: String(ev.data?.damageType ?? 'blade'),
              damage: 0,
              blocked: true
            });
          }
          this.audio.playSfx('combat');
        } else if (ev.type === 'boss_damaged') {
          const dmg = Number(ev.data?.damage ?? 0);
          const weak = Boolean(ev.data?.weaknessHit);
          const toPos = (ev.data?.toPos as { x: number; y: number } | undefined) ?? this.gameView.boss.position ?? undefined;
          const fromPos = (ev.data?.fromPos as { x: number; y: number } | null | undefined) ?? null;
          const style = (ev.data?.attackStyle as 'melee' | 'ranged' | 'magic' | 'stone_strike' | undefined) ?? 'melee';
          if (toPos) {
            this.boardScene?.playAttackAnimation({
              fromPos,
              toPos,
              targetEntityKey: 'boss_titan',
              attackStyle: style,
              damageType: String(ev.data?.damageType ?? 'blade'),
              damage: dmg,
              weaknessHit: weak
            });
          }
          this.audio.playSfx('combat');
        } else if (ev.type === 'speed_changed') {
          const delta = Number(ev.data?.delta ?? 0);
          const reason = String(ev.data?.reason ?? '');
          const pos = ev.data?.pos as { x: number; y: number } | undefined;
          if (pos && delta !== 0) {
            this.boardScene?.showSpeedPopup(pos, delta, reason);
          }
          this.showSpeedToast(`${delta >= 0 ? '+' : ''}${delta} Speed${reason ? ` (${reason})` : ''}`);
        } else if (ev.type === 'player_damage') {
          const victim = this.gameView.players.find((p) => p.id === ev.actorId);
          const dmg = ev.data?.damage as number | undefined;
          if (victim && dmg) {
            this.boardScene?.triggerMajorEffect('combat', victim.position, `-${dmg}`, '#f06565');
          }
        } else if (ev.type === 'block_explored') {
          this.audio.playSfx('explore');
        } else if (ev.type === 'building_placed' || ev.type === 'building_upgraded') {
          this.audio.playSfx('build');
        } else if (ev.type === 'traitor_discovered') {
          const traitorId = ev.data?.traitorId as string | undefined;
          const traitor = this.gameView.players.find((p) => p.id === traitorId);
          const rawScript = String(ev.data?.revealScript ?? '');
          const cleanScript = rawScript.startsWith('//')
            ? 'The firelight fades as ancient malice uncoils beneath a trusted cloak.'
            : rawScript;
          this.startTraitorCutscene(traitor?.name ?? 'The Traitor', cleanScript);
          this.boardScene?.triggerMajorEffect('flash');
          this.audio.playSfx('major');
        }
      }

      if (prevOutcome === 'none' && this.gameView.phase === 'ended') {
        this.startVictoryFlow();
      }

      this.syncBoard();
      this.render();
    });
  }

  private bindKeyboard(): void {
    window.addEventListener('keydown', (e) => {
      if (this.screen !== 'game' || !this.gameView || this.traitorCutscene) return;
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;

      const k = e.key.toLowerCase();
      if (k === 'escape') {
        this.toolMode = { kind: 'move' };
        this.inspectedPlayerId = null;
        this.showMarket = false;
        this.actRadialOpen = false;
        this.cornerMenuOpen = false;
        this.syncBoard();
        this.render();
      } else if (k === 'd') {
        this.sendIntent({ type: 'draw' });
      } else if (k === 'e') {
        this.toolMode = { kind: 'explore' };
        this.syncBoard();
        this.render();
      } else if (k === 'b') {
        this.drawer = this.drawer === 'build' ? null : 'build';
        this.render();
      } else if (k === 'a') {
        this.toolMode = { kind: 'attack' };
        this.syncBoard();
        this.render();
      } else if (k === 's') {
        this.activateSignature();
      } else if (k === ' ') {
        e.preventDefault();
        this.sendIntent({ type: 'end_turn' });
      } else if (k === 'c') {
        this.drawer = this.drawer === 'chat' ? null : 'chat';
        this.render();
      } else if (k === 'o') {
        this.drawer = this.drawer === 'overview' ? null : 'overview';
        this.render();
      }
    });
  }

  private bindCardDrop(): void {
    window.addEventListener('dragover', (e) => {
      if (this.screen === 'game') e.preventDefault();
    });
    window.addEventListener('drop', (e) => {
      if (this.screen !== 'game' || !this.boardScene || !this.gameView) return;
      const raw = e.dataTransfer?.getData('application/x-hollowhearth-card');
      if (!raw) return;
      e.preventDefault();
      try {
        const { instanceId, cardId } = JSON.parse(raw);
        const tile = this.boardScene.screenToTile(e.clientX, e.clientY);
        if (!tile) return;
        this.playCardAtTile(instanceId, cardId, tile.x, tile.y);
      } catch {
        // ignore invalid drag payload
      }
    });
  }

  private syncBoard(): void {
    if (this.boardScene && this.content) {
      this.boardScene.setData(
        this.content,
        this.gameView,
        this.toolMode,
        this.settings.colorBlindMode,
        this.settings.reduceMotion
      );
    }
  }

  private renderNamePlates(plates: ScreenNamePlate[]): void {
    if (this.screen !== 'game') {
      if (this.nameplatesEl.childElementCount > 0) this.nameplatesEl.innerHTML = '';
      return;
    }

    const activeIds = new Set(plates.map((p) => p.id));
    Array.from(this.nameplatesEl.children).forEach((child) => {
      const pid = (child as HTMLElement).dataset.plateId;
      if (!pid || !activeIds.has(pid)) child.remove();
    });

    for (const plate of plates) {
      let el = this.nameplatesEl.querySelector<HTMLElement>(`[data-plate-id="${CSS.escape(plate.id)}"]`);
      if (!el) {
        el = document.createElement('div');
        el.dataset.plateId = plate.id;
        el.className = 'char-nameplate';
        el.innerHTML = `
          <div class="char-nameplate-top">
            <span class="char-role-icon"></span>
            <span class="char-short-name"></span>
            <span class="char-hp-num">${HEART_ICON_SVG}<span class="hp-val"></span></span>
          </div>
          <div class="char-hp-track"><div class="char-hp-fill"></div></div>
        `;
        el.addEventListener('click', () => {
          this.inspectedPlayerId = plate.id;
          this.render();
        });
        el.addEventListener('mouseenter', (ev) => {
          this.hoverInfo = {
            title: plate.fullName,
            lines: [`Health: ${plate.health}/${plate.maxHealth}`],
            clientX: ev.clientX,
            clientY: ev.clientY
          };
          this.renderTooltip();
        });
        el.addEventListener('mouseleave', () => {
          this.hoverInfo = null;
          this.renderTooltip();
        });
        this.nameplatesEl.appendChild(el);
      }

      el.classList.toggle('active', plate.isActive);
      el.style.left = `${Math.round(plate.x)}px`;
      el.style.top = `${Math.round(plate.y)}px`;
      el.title = plate.fullName;

      const iconEl = el.querySelector('.char-role-icon');
      const nameEl = el.querySelector('.char-short-name');
      const hpValEl = el.querySelector('.hp-val');
      const fillEl = el.querySelector<HTMLElement>('.char-hp-fill');
      if (iconEl && iconEl.textContent !== plate.roleIcon) iconEl.textContent = plate.roleIcon;
      if (nameEl && nameEl.textContent !== plate.shortName) nameEl.textContent = plate.shortName;
      const hpStr = `${plate.health}/${plate.maxHealth}`;
      if (hpValEl && hpValEl.textContent !== hpStr) hpValEl.textContent = hpStr;
      const pct = Math.max(0, Math.min(100, Math.round((plate.health / Math.max(1, plate.maxHealth)) * 100)));
      if (fillEl) fillEl.style.width = `${pct}%`;
    }
  }

  private showError(msg: string): void {
    this.audio.playSfx('error');
    this.errorBanner = msg;
    if (this.errorTimer) window.clearTimeout(this.errorTimer);
    this.errorTimer = window.setTimeout(() => {
      this.errorBanner = null;
      this.render();
    }, 3800);
    this.render();
  }

  private showUnlock(msg: string): void {
    this.unlockBanner = msg;
    if (this.unlockTimer) window.clearTimeout(this.unlockTimer);
    this.unlockTimer = window.setTimeout(() => {
      this.unlockBanner = null;
      this.render();
    }, 5200);
    this.render();
  }

  private showSpeedToast(msg: string): void {
    this.speedBanner = msg;
    if (this.speedTimer) window.clearTimeout(this.speedTimer);
    this.speedTimer = window.setTimeout(() => {
      this.speedBanner = null;
      this.render();
    }, 2400);
    this.render();
  }

  private executeMoveSteps(steps: Array<{ x: number; y: number }>): void {
    if (steps.length === 0) return;
    const stepNext = (idx: number) => {
      if (idx >= steps.length) return;
      const target = steps[idx];
      this.audio.unlock();
      this.socket.emit('game:intent', { type: 'move', target }, (res: any) => {
        if (!res?.ok) {
          if (res?.error) this.showError(res.error);
          return;
        }
        if (idx + 1 < steps.length) {
          window.setTimeout(() => stepNext(idx + 1), 290);
        }
      });
    };
    stepNext(0);
  }

  private startTraitorCutscene(traitorName: string, script: string): void {
    this.traitorCutscene = { traitorName, script, secondsLeft: 4 };
    const iv = window.setInterval(() => {
      if (!this.traitorCutscene) {
        window.clearInterval(iv);
        return;
      }
      this.traitorCutscene.secondsLeft -= 1;
      if (this.traitorCutscene.secondsLeft <= 0) {
        this.traitorCutscene = null;
        window.clearInterval(iv);
      }
      this.render();
    }, 1000);
    this.render();
  }

  private startVictoryFlow(): void {
    this.stopVictoryTimer();
    this.victoryPhase = 'scene';
    this.victoryReturnCountdown = this.content?.config.game.victoryReturnTimerSeconds ?? 30;
    window.setTimeout(() => {
      this.victoryPhase = 'summary';
      this.render();
    }, 2400);
    this.victoryTimerHandle = window.setInterval(() => {
      this.victoryReturnCountdown -= 1;
      if (this.victoryReturnCountdown <= 0) {
        this.stopVictoryTimer();
        this.socket.emit('room:return_to_lobby', {});
      }
      this.render();
    }, 1000);
  }

  private stopVictoryTimer(): void {
    if (this.victoryTimerHandle !== null) {
      window.clearInterval(this.victoryTimerHandle);
      this.victoryTimerHandle = null;
    }
  }

  private sendIntent(intent: Record<string, unknown>): void {
    this.audio.unlock();
    this.socket.emit('game:intent', intent, (res: any) => {
      if (!res?.ok && res?.error) {
        this.showError(res.error);
      } else {
        this.toolMode = { kind: 'move' };
        this.syncBoard();
        this.render();
      }
    });
  }

  private getSelf(): ProjectedPlayer | undefined {
    return this.gameView?.players.find((p) => p.id === this.gameView!.viewerId);
  }

  private activateSignature(): void {
    const self = this.getSelf();
    const ch = this.content?.characters.find((c) => c.id === self?.characterId);
    if (!self || !ch) return;
    if (ch.signatureAction.effect === 'counter_stance' || ch.signatureAction.effect === 'heal_allies') {
      this.sendIntent({ type: 'signature' });
    } else {
      this.toolMode = { kind: 'signature' };
      this.syncBoard();
      this.render();
    }
  }

  private playCardAtTile(instanceId: string, cardId: string, x: number, y: number): void {
    if (!this.gameView) return;
    const bossHit =
      this.gameView.boss.spawned &&
      this.gameView.boss.position &&
      this.gameView.boss.position.x === x &&
      this.gameView.boss.position.y === y;
    const mob = this.gameView.monsters.find((m) => m.position.x === x && m.position.y === y);
    const ally = this.gameView.players.find((p) => !p.eliminated && p.position.x === x && p.position.y === y);

    if (cardId.startsWith('spell_')) {
      const spell = this.content?.spells.find((s) => s.cardId === cardId);
      if (spell) {
        this.sendIntent({
          type: 'cast_spell',
          spellId: spell.id,
          target: { x, y },
          targetBoss: Boolean(bossHit),
          targetMonsterId: mob?.id,
          targetPlayerId: ally?.id
        });
        return;
      }
    }

    this.sendIntent({
      type: 'play_card',
      cardInstanceId: instanceId,
      target: { x, y },
      targetBoss: Boolean(bossHit),
      targetMonsterId: mob?.id,
      targetPlayerId: ally?.id
    });
  }

  private handleBoardTileClick(x: number, y: number, tileExplored: boolean): void {
    if (!this.gameView) return;
    this.audio.unlock();
    if (this.actRadialOpen || this.cornerMenuOpen) {
      this.actRadialOpen = false;
      this.cornerMenuOpen = false;
      this.render();
    }
    const mode = this.toolMode;
    const self = this.getSelf();

    if (mode.kind === 'build') {
      this.sendIntent({ type: 'build', buildingId: mode.buildingId, target: { x, y } });
    } else if (mode.kind === 'signature') {
      this.sendIntent({ type: 'signature', target: { x, y } });
    } else if (mode.kind === 'card') {
      const hasMob = this.gameView.monsters.some((m) => m.position.x === x && m.position.y === y);
      const hasBoss =
        this.gameView.boss.spawned &&
        this.gameView.boss.position?.x === x &&
        this.gameView.boss.position?.y === y;
      const hasAlly = this.gameView.players.some((p) => !p.eliminated && p.position.x === x && p.position.y === y);
      const def = this.content?.cards.find((c) => c.id === mode.cardId);
      const needsTile = def && ['place_barrier', 'place_building', 'reveal_tile', 'swap_unexplored_tiles'].includes(String(def.effect.kind));
      if (!hasMob && !hasBoss && !hasAlly && !needsTile) {
        // Clicking empty space deselects card without spending resources (Addendum B)
        this.toolMode = { kind: 'move' };
        this.syncBoard();
        this.render();
        return;
      }
      this.playCardAtTile(mode.cardInstanceId, mode.cardId, x, y);
    } else if (mode.kind === 'spell') {
      this.sendIntent({ type: 'cast_spell', spellId: mode.spellId, target: { x, y } });
    } else if (mode.kind === 'sabotage') {
      this.sendIntent({ type: 'traitor_ability', target: { x, y } });
    } else if (mode.kind === 'attack') {
      const enemyPlayer = this.gameView.players.find(
        (p) => !p.eliminated && p.id !== this.gameView!.viewerId && p.position.x === x && p.position.y === y
      );
      if (enemyPlayer) {
        this.sendIntent({ type: 'attack', targetPlayerId: enemyPlayer.id, itemInstanceId: mode.itemInstanceId });
      }
    } else {
      // Intuitive direct board click:
      // 1. Clicking your own current tile harvests crystal or opens location/trade drawer
      if (self && self.position.x === x && self.position.y === y) {
        const curTile = this.gameView.tiles.find((t) => t.x === x && t.y === y);
        if (curTile?.hasCrystal) {
          this.sendIntent({ type: 'harvest_crystal' });
          return;
        }
        const sameTileAlly = this.gameView.players.find(
          (p) => !p.eliminated && p.id !== self.id && p.position.x === x && p.position.y === y
        );
        if (sameTileAlly) {
          this.drawer = 'trade';
          this.render();
          return;
        }
        if (curTile?.locationId === 'market') {
          this.showMarket = true;
          this.render();
          return;
        }
        if (curTile?.locationId) {
          this.drawer = 'location';
          this.render();
          return;
        }
      }
      // 2. Clicking an adjacent unexplored fog tile Explores it directly (1 tile!)
      if (!tileExplored) {
        this.sendIntent({ type: 'explore', target: { x, y } });
      } else {
        // 3. Clicking an adjacent explored tile Moves directly
        this.sendIntent({ type: 'move', target: { x, y } });
      }
    }
  }

  private handleBoardMonsterClick(monsterId: string, x: number, y: number): void {
    const mode = this.toolMode;
    if (mode.kind === 'signature') {
      this.sendIntent({ type: 'signature', targetMonsterId: monsterId, target: { x, y } });
    } else if (mode.kind === 'card') {
      this.playCardAtTile(mode.cardInstanceId, mode.cardId, x, y);
    } else if (mode.kind === 'spell') {
      this.sendIntent({ type: 'cast_spell', spellId: mode.spellId, targetMonsterId: monsterId, target: { x, y } });
    } else {
      // Clicking a monster directly attacks it immediately!
      this.sendIntent({
        type: 'attack',
        targetMonsterId: monsterId,
        itemInstanceId: mode.kind === 'attack' ? mode.itemInstanceId : undefined
      });
    }
  }

  private handleBoardBossClick(x: number, y: number): void {
    const mode = this.toolMode;
    if (mode.kind === 'signature') {
      this.sendIntent({ type: 'signature', targetBoss: true, target: { x, y } });
    } else if (mode.kind === 'card') {
      this.playCardAtTile(mode.cardInstanceId, mode.cardId, x, y);
    } else if (mode.kind === 'spell') {
      this.sendIntent({ type: 'cast_spell', spellId: mode.spellId, targetBoss: true, target: { x, y } });
    } else {
      this.sendIntent({
        type: 'attack',
        targetBoss: true,
        itemInstanceId: mode.kind === 'attack' ? mode.itemInstanceId : undefined
      });
    }
  }

  private renderTooltip(): void {
    let tip = document.getElementById('hh-tooltip');
    if (!this.hoverInfo || this.showMarket || this.showSettings || this.showChronicles || this.showHowToPlay || this.inspectedPlayerId) {
      tip?.remove();
      return;
    }
    if (!tip) {
      tip = document.createElement('div');
      tip.id = 'hh-tooltip';
      tip.className = 'tooltip-float';
      document.body.appendChild(tip);
    }
    const offsetX = this.hoverInfo.clientX > window.innerWidth - 310 ? -286 : 20;
    const offsetY = this.hoverInfo.clientY > window.innerHeight - 160 ? -110 : 12;
    tip.style.left = `${Math.max(12, Math.min(window.innerWidth - 284, this.hoverInfo.clientX + offsetX))}px`;
    tip.style.top = `${Math.max(12, Math.min(window.innerHeight - 130, this.hoverInfo.clientY + offsetY))}px`;
    tip.innerHTML = `<div class="tooltip-title">${this.esc(this.hoverInfo.title)}</div>${this.hoverInfo.lines
      .map((l) => `<div>${this.esc(l)}</div>`)
      .join('')}`;
  }

  private esc(str: string): string {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  private render(): void {
    const parts: string[] = [];

    if (this.screen === 'menu') {
      this.nameplatesEl.innerHTML = '';
      parts.push(this.renderMainMenu());
    } else if (this.screen === 'lobby' && this.lobby) {
      this.nameplatesEl.innerHTML = '';
      parts.push(this.renderLobby(this.lobby));
    } else if (this.screen === 'game' && this.gameView) {
      parts.push(this.renderGameHud(this.gameView));
    }

    if (this.errorBanner) {
      parts.push(`<div class="error-banner">${WARN_ICON_SVG}<span>${this.esc(this.errorBanner)}</span></div>`);
    }
    if (this.unlockBanner) {
      parts.push(`<div class="unlock-banner">✦ ${this.esc(this.unlockBanner)}</div>`);
    }
    if (this.speedBanner) {
      parts.push(`<div class="speed-toast">${BOOT_ICON_SVG} ${this.esc(this.speedBanner)}</div>`);
    }
    if (this.showMarket && this.gameView) {
      parts.push(this.renderMarketModal(this.gameView, this.getSelf()));
    }
    if (this.showSettings) {
      parts.push(this.renderSettingsModal());
    }
    if (this.showHowToPlay) {
      parts.push(this.renderHowToPlayModal());
    }
    if (this.showChronicles) {
      parts.push(this.renderChroniclesModal());
    }
    if (this.traitorCutscene) {
      parts.push(`
        <div class="modal-backdrop">
          <div class="stone-panel modal-box cutscene-box">
            <h2 style="color:#ff7b7b;font-size:28px;margin-bottom:8px">The Traitor Revealed</h2>
            <h3 style="color:#f3d285;margin-bottom:14px">${this.esc(this.traitorCutscene.traitorName)}</h3>
            <p class="flavor-text" style="font-size:19px">${this.esc(this.traitorCutscene.script)}</p>
            <p class="num" style="color:#c9a0a0;margin-top:18px;font-size:12px">Transforming in ${this.traitorCutscene.secondsLeft}s</p>
          </div>
        </div>
      `);
    }

    this.overlay.innerHTML = parts.join('');
    this.wireDomEvents();
    this.renderTooltip();
  }

  private renderMainMenu(): string {
    const biomeThumbs = [
      '/assets/worlds/campsite.jpg',
      '/assets/worlds/overgrown_terraces.jpg',
      '/assets/worlds/sunken_ruins.jpg',
      '/assets/worlds/frozen_span.jpg',
      '/assets/worlds/lava_depths.jpg'
    ];

    const campfiresBody =
      this.publicRooms.length === 0
        ? `<div class="campfire-empty-state">
            ${UNLIT_CAMPFIRE_SVG}
            <p class="campfire-empty-text">No campfires are burning yet. Light one to begin.</p>
            <button id="mm-light-campfire" class="btn-ornate btn-ornate-secondary" style="width:100%">LIGHT A CAMPFIRE</button>
          </div>`
        : `<div class="campfire-room-list">
            ${this.publicRooms
              .map(
                (r, idx) => `
              <div class="campfire-room-card">
                <img class="room-biome-thumb" src="${biomeThumbs[idx % biomeThumbs.length]}" alt="" />
                <div class="room-card-meta">
                  <div class="room-card-name">${this.esc(r.name)}</div>
                  ${renderHunterEmblems(r.playerCount, r.maxPlayers)}
                </div>
                <button class="btn-ornate btn-ornate-secondary" style="min-width:96px" data-join-code="${this.esc(r.code)}">JOIN</button>
              </div>`
              )
              .join('')}
          </div>`;

    const fadeCls = this.menuFadePending ? ' menu-fade-in' : '';
    this.menuFadePending = false;

    return `
      <div class="campfire-stage menu-stage">
        <div class="menu-backdrop-img" aria-hidden="true"></div>
        <div class="menu-backdrop-vignette" aria-hidden="true"></div>
        <div class="menu-light-beam" aria-hidden="true"></div>

        <main class="menu-shell">
          <div class="menu-column">
            <!-- ZONE 1: Clean Logo on Backdrop + Gold Diamond Rule + Italic Serif Tagline -->
            <header class="menu-logo-zone">
              <div class="logo-radial-halo">
                ${renderLogoEmbersHtml()}
                <img class="hero-logo" src="/assets/logo.png" alt="Hollowhearth" />
              </div>
              <div class="logo-gold-rule" aria-hidden="true">
                <span class="logo-rule-diamond"></span>
              </div>
              <p class="menu-tagline">Gather by the embers. Chart the Hollow. Hunt the beast.</p>
            </header>

            <!-- ZONE 2: Deep Navy Main Menu Panel with Gold Brackets & Teal Top Gem -->
            <section class="ornate-navy-panel${fadeCls}" aria-label="Expedition Setup">
              ${renderPanelBrackets()}
              <span class="panel-top-gem" aria-hidden="true"></span>

              <div class="menu-form-stack">
                <input
                  id="mm-name"
                  class="menu-input"
                  type="text"
                  maxlength="24"
                  aria-label="Hunter name"
                  placeholder="Enter your hunter name."
                  value="${this.esc(this.playerName)}"
                />

                <div class="menu-select-row">
                  <select id="mm-size" class="menu-select" aria-label="Player count">
                    <option value="4">4 Players</option>
                    <option value="3">3 Players</option>
                  </select>
                  <select id="mm-vis" class="menu-select" aria-label="Campfire visibility">
                    <option value="public">Public Campfire</option>
                    <option value="private">Private Campfire</option>
                  </select>
                </div>

                <button id="mm-create" class="btn-ornate btn-ornate-primary">PLAY</button>

                <div class="menu-code-row">
                  <input
                    id="mm-code"
                    class="menu-input menu-code-input"
                    type="text"
                    maxlength="8"
                    aria-label="Room code"
                    placeholder="ROOM CODE"
                  />
                  <button id="mm-join" class="btn-ornate btn-ornate-secondary" style="flex:1">JOIN</button>
                </div>

                <div class="menu-footer-btns">
                  <button id="btn-chronicles" class="btn-ornate btn-ornate-secondary">CHRONICLES</button>
                  <button id="btn-howto" class="btn-ornate btn-ornate-secondary">GUIDE</button>
                  <button id="btn-settings" class="btn-ornate btn-ornate-secondary">SETTINGS</button>
                </div>
              </div>
            </section>

            <!-- ZONE 3: Public Campfires Browser -->
            <section class="ornate-navy-panel campfires-panel${fadeCls}" aria-label="Public Campfires">
              ${renderPanelBrackets()}
              <div class="campfires-header">
                <h2>PUBLIC CAMPFIRES</h2>
                <button id="mm-refresh" class="btn-ornate btn-ornate-secondary btn-ornate-compact">REFRESH</button>
              </div>
              ${campfiresBody}
            </section>
          </div>

          <!-- Side Practice Panel (Secondary Navy Buttons ONLY so PLAY stays the single gold CTA) -->
          <aside class="ornate-navy-panel solo-side-dock${fadeCls}" aria-label="Solo Practice">
            ${renderPanelBrackets()}
            <div class="dock-badge">Solo Practice</div>
            <p>Try Hollowhearth right now with three automated companions around the campfire.</p>
            <button id="mm-solo-lobby" class="btn-ornate btn-ornate-secondary" style="width:100%">TEST GAME</button>
            <button id="mm-quick-start" class="btn-ornate btn-ornate-secondary" style="width:100%">QUICK START</button>
          </aside>
        </main>
      </div>
    `;
  }

  private renderLobby(lobby: LobbyStatePayload): string {
    const me = lobby.players.find((p) => p.id === this.playerId);
    const activeChars = this.content?.activeCharacters ?? [];
    const humanTaken = new Set(
      lobby.players.filter((p) => p.id !== this.playerId && !p.isBot && p.characterId).map((p) => p.characterId!)
    );
    const selectedChar = activeChars.find((c) => c.id === me?.characterId) ?? activeChars[0];
    const hasBot = lobby.players.some((p) => p.isBot);

    const renderCornerBanner = (idx: number) => {
      const p = lobby.players[idx];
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
      const ch = activeChars.find((c) => c.id === p.characterId);
      const portraitSrc = ch ? `/assets/chars/${ch.id}_card.jpg` : '';
      return `
        <div class="corner-banner ${p.ready ? 'ready' : ''}">
          ${
            portraitSrc
              ? `<img class="corner-portrait" src="${portraitSrc}" alt="${this.esc(ch.name)}" style="--accent:${ch.accentColor}" />`
              : `<div class="corner-portrait"></div>`
          }
          <div style="flex:1">
            <div style="font-weight:700;font-size:13px;color:var(--gold-bright)">${this.esc(p.name)}</div>
            <div style="font-size:11.5px;color:var(--text-body)">${ch ? this.esc(ch.name) : 'Selecting Explorer'}</div>
          </div>
          <span class="num" style="font-size:11px;font-weight:700;color:${p.ready ? '#ffe294' : '#9c9285'}">${p.ready ? 'READY' : 'WAIT'}</span>
        </div>`;
    };

    const actorsHtml = lobby.players
      .map((p, idx) => {
        if (!p.characterId) return '';
        const ch = activeChars.find((c) => c.id === p.characterId);
        if (!ch) return '';
        const isMe = p.id === this.playerId;
        return `
          <div class="campfire-actor slot-${idx} ${p.ready ? 'ready' : ''}">
            <div class="actor-tag">${isMe ? '◀ ' : ''}${this.esc(p.name)}${isMe ? ' ▶' : ''}</div>
            <img class="standee" src="/assets/chars/${ch.id}.png" alt="${this.esc(ch.name)}" />
            <div class="actor-shadow"></div>
          </div>`;
      })
      .join('');

    const rosterHtml = activeChars
      .map((ch) => {
        const isMine = me?.characterId === ch.id;
        const isTaken = humanTaken.has(ch.id);
        return `
          <div class="roster-tile ${isMine ? 'selected' : ''} ${isTaken ? 'taken' : ''}" data-pick-char="${ch.id}" title="${this.esc(ch.name)}">
            <img src="/assets/chars/${ch.id}_card.jpg" alt="${this.esc(ch.name)}" />
            <div class="roster-name">${this.esc(ch.name.split(' ')[0])}</div>
          </div>`;
      })
      .join('');

    const chatHtml = this.chatMessages
      .map(
        (m) =>
          `<div style="margin-bottom:5px"><strong style="color:${m.system ? '#e8c170' : '#74c2f7'}">${this.esc(
            m.senderName
          )}:</strong> ${this.esc(m.text)}</div>`
      )
      .join('');

    return `
      <div class="campfire-stage" style="--fire-glow:${(0.18 + lobby.fireBrightness * 0.32).toFixed(2)}">
        <div class="campfire-vignette"></div>
        ${renderEmbersHtml()}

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
                <strong class="num" style="color:var(--gold-bright)">${this.esc(lobby.code)}</strong>
                <span class="num" style="color:var(--text-muted)">${lobby.players.length}/${lobby.maxPlayers}</span>
              </span>
            </div>
          </div>

          <div class="lobby-corner-group" style="align-items:flex-end">
            ${renderCornerBanner(2)}
            ${lobby.maxPlayers === 4 ? renderCornerBanner(3) : ''}
            <div class="row" style="margin-top:4px">
              ${lobby.players.length < lobby.maxPlayers ? `<button id="lobby-add-bot">ADD BOT</button>` : ''}
              ${hasBot ? `<button id="lobby-rem-bot">DROP BOT</button>` : ''}
              <button id="btn-chronicles">CHRONICLES</button>
              <button id="lobby-toggle-chat">CHAT</button>
              <button id="btn-settings">SETTINGS</button>
            </div>
          </div>
        </div>

        ${
          lobby.status === 'countdown'
            ? `<div class="stone-panel countdown-overlay">
                <h2 style="font-size:24px">Expedition Departing</h2>
                <div class="num" style="font-size:38px;color:#ffe294;margin-top:4px">${lobby.countdownSeconds}</div>
              </div>`
            : ''
        }

        <div class="campfire-circle">${actorsHtml}</div>

        ${
          this.lobbyChatOpen
            ? `<div class="stone-panel side-drawer" style="top:190px;z-index:22">
                <div class="row" style="justify-content:space-between;margin-bottom:8px">
                  <h3>Campfire Chat</h3>
                  <button id="lobby-close-chat">CLOSE</button>
                </div>
                <div class="chat-list">${chatHtml}</div>
                <div class="row">
                  <input id="chat-input" placeholder="Message the party..." style="flex:1" />
                  <button id="chat-send">SEND</button>
                </div>
              </div>`
            : ''
        }

        <div class="lobby-bottom-dock">
          <div class="stone-panel roster-strip">
            <div class="row" style="justify-content:space-between">
              <h3 style="font-size:15px">Choose Your Explorer</h3>
              <button id="lobby-ready" class="${me?.ready ? '' : 'primary'}" ${!me?.characterId ? 'disabled' : ''}>
                ${me?.ready ? 'UNREADY' : 'READY'}
              </button>
            </div>
            <div class="roster-grid">${rosterHtml}</div>
          </div>

          ${
            selectedChar
              ? `<div class="stone-panel dossier-panel">
                  <div class="row" style="justify-content:space-between;align-items:baseline">
                    <h3 style="font-size:16px">${this.esc(selectedChar.name)}, ${this.esc(selectedChar.title)}</h3>
                    <span class="num" style="font-size:12px;color:var(--gold-bright)">HP ${selectedChar.baseHealth} | MAG ${selectedChar.baseMagic} | ARCS ${selectedChar.startingArcs}</span>
                  </div>
                  <div class="flavor-text" style="font-size:14px">${this.esc(selectedChar.backstory)}</div>
                  <div style="font-size:12.5px"><strong style="color:var(--gold-heading)">Active (${this.esc(selectedChar.activeAbility.name)}):</strong> ${this.esc(selectedChar.activeAbility.description)}</div>
                  <div style="font-size:12.5px"><strong style="color:var(--gold-heading)">Signature (${this.esc(selectedChar.signatureAction.name)}):</strong> ${this.esc(selectedChar.signatureAction.description)}</div>
                  <div style="font-size:12.5px"><strong style="color:var(--gold-heading)">Unlock (${this.esc(selectedChar.unlock.name)}):</strong> ${this.esc(selectedChar.unlock.description)}</div>
                </div>`
              : ''
          }
        </div>
      </div>
    `;
  }

  private getCardArtUrl(cardId: string, _ownerCharId?: string): string {
    return `/assets/art/${cardId}.jpg`;
  }

  private getCardFrameStyle(cardDef: any, spellDef: any): { cls: string; style: string } {
    if (spellDef) return { cls: 'frame-spell', style: '' };
    if (!cardDef) return { cls: 'frame-common', style: '' };
    if (cardDef.type === 'character') {
      const ownerChar = this.content?.characters.find((c) => c.id === cardDef.owner);
      const accent = ownerChar?.accentColor ?? '#d4a653';
      return { cls: 'frame-character', style: `--card-accent:${accent}` };
    }
    if (cardDef.type === 'item') return { cls: 'frame-item', style: '' };
    if (cardDef.type === 'event') return { cls: 'frame-event', style: '' };
    if (cardDef.rarity === 'legendary') return { cls: 'frame-legendary', style: '' };
    if (cardDef.rarity === 'rare') return { cls: 'frame-rare', style: '' };
    return { cls: 'frame-common', style: '' };
  }

  private getCardStatBadges(cardDef: any, spellDef: any, reusable: boolean): string {
    const out: string[] = [];
    if (spellDef) {
      if (spellDef.amount) out.push(`<span>⚔ ${spellDef.amount}</span>`);
      if (spellDef.range) out.push(`<span>◎ ${spellDef.range}</span>`);
      out.push(`<span>${reusable ? '↻' : '1x'}</span>`);
      return out.join('');
    }
    if (!cardDef) return `<span>${reusable ? '↻' : '1x'}</span>`;
    const eff = cardDef.effect ?? {};
    if (eff.amount && ['damage', 'multi_damage', 'aoe_damage', 'charge_attack'].includes(String(eff.kind))) {
      out.push(`<span>⚔ ${eff.hits ? `${eff.hits}x${eff.amount}` : eff.amount}</span>`);
    }
    if (eff.amount && String(eff.kind).includes('heal')) {
      out.push(`<span>✚ ${eff.amount}</span>`);
    }
    if (eff.kind === 'gain_arcs') out.push(`<span>+${eff.amount}</span>`);
    if (eff.kind === 'gain_magic' || eff.kind === 'sacrifice_for_magic') {
      out.push(`<span>✧ +${eff.magicGain ?? eff.amount}</span>`);
    }
    if (eff.range) out.push(`<span>◎ ${eff.range}</span>`);
    if (eff.durationRounds) out.push(`<span>⛨ ${eff.durationRounds}R</span>`);
    out.push(`<span>${reusable ? '↻' : '1x'}</span>`);
    return out.join('');
  }

  private renderGameHud(view: ProjectedGameView): string {
    const self = this.getSelf();
    const isMyTurn = view.activePlayerId === view.viewerId && !self?.eliminated && view.phase === 'active';
    const selfChar = this.content?.characters.find((c) => c.id === self?.characterId);
    const bossPct = Math.round((view.boss.health / Math.max(1, view.boss.maxHealth)) * 100);
    const maxTurnSec = Number(this.content?.config.game.turnTimerSeconds ?? 45);
    const timerSec = Math.max(0, Math.ceil(view.timers.turnSecondsRemaining));
    const timerPct = Math.max(0, Math.min(100, Math.round((view.timers.turnSecondsRemaining / Math.max(1, maxTurnSec)) * 100)));
    const urgentTimer = timerSec <= 10;

    // Region 1: Turn Order Portrait Row + Round Chip
    const orderedPlayers = view.turnOrder
      .map((pid) => view.players.find((p) => p.id === pid))
      .filter((p): p is ProjectedPlayer => Boolean(p));

    const turnPortraitsHtml = orderedPlayers
      .map((p) => {
        const isActive = p.id === view.activePlayerId && !p.eliminated;
        const firstName = p.name.split(/\s+/)[0] || p.name;
        const shortName = p.isBot ? `${firstName} (Bot)` : firstName;
        const pSpeed = p.speed ?? p.baseSpeed ?? 2;
        return `
          <div class="turn-portrait-slot ${isActive ? 'active' : ''} ${isActive && urgentTimer ? 'urgent' : ''} ${p.eliminated ? 'eliminated' : ''}"
               data-inspect-player="${p.id}"
               title="${this.esc(shortName)} | HP ${p.health}/${p.maxHealth} | Speed ${pSpeed}">
            <div class="turn-ring-wrap" style="${isActive ? `--timer-pct:${timerPct}%` : ''}">
              <img class="turn-portrait-img" src="/assets/chars/${p.characterId}_card.jpg" alt="${this.esc(shortName)}" />
              ${p.eliminated ? `<span class="turn-skull-badge">☠</span>` : ''}
              ${isActive ? `<span class="turn-timer-pill">${view.timers.paused ? 'II' : `${timerSec}s`}</span>` : ''}
            </div>
            <span class="turn-short-label">${this.esc(shortName)}</span>
            <span class="turn-speed-pip" title="Speed ${pSpeed}">${BOOT_ICON_SVG}${pSpeed}</span>
          </div>`;
      })
      .join('');

    // Region 3: Card Hand (up to 5 cards in clean fan)
    const visibleHand = (self?.hand ?? []).slice(0, 5);
    const totalFanCount = visibleHand.length;
    const renderFanTransform = (idx: number) => {
      const mid = (totalFanCount - 1) / 2;
      const offset = idx - mid;
      const rot = (offset * 2.8).toFixed(1);
      const y = (Math.abs(offset) * Math.abs(offset) * 2.4).toFixed(1);
      return `--fan-rot:${rot}deg;--fan-y:${y}px`;
    };

    const handCards = visibleHand
      .map((inst, idx) => {
        const cardDef = this.content?.cards.find((c) => c.id === inst.cardId);
        const spellDef = this.content?.spells.find((s) => s.cardId === inst.cardId);
        const title = cardDef?.name ?? spellDef?.name ?? inst.cardId;
        const desc = cardDef?.description ?? spellDef?.description ?? '';
        const isSpell = inst.kind === 'spell' || Boolean(spellDef);
        const costNum = spellDef ? spellDef.cost.magic : (cardDef?.arcCost ?? 0);
        const isSelected = this.toolMode.kind === 'card' && this.toolMode.cardInstanceId === inst.instanceId;
        const artUrl = this.getCardArtUrl(inst.cardId, self?.characterId);
        const frame = this.getCardFrameStyle(cardDef, spellDef);
        return `
          <div class="ornate-card ${frame.cls} ${isSelected ? 'selected-card' : ''} ${!isMyTurn ? 'disabled-card' : ''}"
               draggable="true"
               data-card-instance="${inst.instanceId}"
               data-card-id="${inst.cardId}"
               style="${renderFanTransform(idx)};${frame.style}">
            <div class="card-cost-gem ${isSpell ? 'magic-gem' : ''}">
              ${isSpell ? CRYSTAL_ICON_SVG : COIN_ICON_SVG}
              <span>${costNum}</span>
            </div>
            <div class="ornate-card-inner">
              <div class="card-art-window">
                <img src="${artUrl}" alt="${this.esc(title)}" />
              </div>
              <div class="card-title-ribbon">${this.esc(title)}</div>
              <div class="card-stat-bar">${this.getCardStatBadges(cardDef, spellDef, inst.reusable)}</div>
              <div class="card-parchment"><span class="card-parchment-text">${this.esc(desc)}</span></div>
            </div>
            <div class="card-keyword-tag">${inst.reusable ? 'Reusable' : 'Single use'}</div>
          </div>`;
      })
      .join('');

    // Build list of ONLY available actions for the ACT radial menu
    const availableActButtons: string[] = [];
    if (isMyTurn && self) {
      const selfTile = view.tiles.find((t) => t.x === self.position.x && t.y === self.position.y);
      const canGeneral = !self.usedGeneralThisTurn;
      const canSig = !self.usedSignatureThisTurn && Boolean(selfChar);
      const hasAdjacentMonsterOrBoss =
        view.monsters.some((m) => Math.abs(m.position.x - self.position.x) + Math.abs(m.position.y - self.position.y) <= 2) ||
        Boolean(
          view.boss.spawned &&
            view.boss.position &&
            Math.abs(view.boss.position.x - self.position.x) + Math.abs(view.boss.position.y - self.position.y) <= 2
        );
      const hasSameTileAlly = view.players.some(
        (p) => !p.eliminated && p.id !== self.id && p.position.x === self.position.x && p.position.y === self.position.y
      );

      if (canSig) {
        availableActButtons.push(`<button id="act-sig" class="${this.toolMode.kind === 'signature' ? 'active-tool' : ''}">SIGNATURE</button>`);
      }
      if (canGeneral && (self.deckCount ?? 0) > 0) {
        availableActButtons.push(`<button id="act-draw">DRAW</button>`);
      }
      if (canGeneral) {
        availableActButtons.push(`<button id="act-explore" class="${this.toolMode.kind === 'explore' ? 'active-tool' : ''}">EXPLORE</button>`);
      }
      if (canGeneral && self.arcs >= 1) {
        availableActButtons.push(`<button id="act-build" class="${this.drawer === 'build' ? 'active-tool' : ''}">BUILD</button>`);
      }
      if (canGeneral && hasAdjacentMonsterOrBoss) {
        availableActButtons.push(`<button id="act-attack" class="${this.toolMode.kind === 'attack' ? 'active-tool' : ''}">ATTACK</button>`);
      }
      if (self.items.length > 0) {
        availableActButtons.push(`<button id="toggle-items" class="${this.drawer === 'items' ? 'active-tool' : ''}">ITEMS</button>`);
      }
      if (selfTile?.locationId || selfTile?.biome === 'campsite') {
        availableActButtons.push(`<button id="toggle-location" class="${this.drawer === 'location' ? 'active-tool' : ''}">LOCATION</button>`);
      }
      if (selfTile?.hasCrystal) {
        availableActButtons.push(`<button id="act-crystal">HARVEST</button>`);
      }
      if (hasSameTileAlly || view.pendingTrades.length > 0) {
        availableActButtons.push(`<button id="toggle-trade" class="${this.drawer === 'trade' ? 'active-tool' : ''}">TRADE</button>`);
      }
      if (view.pendingExplore && !view.pendingExplore.rerolled && self.arcs >= 2) {
        availableActButtons.push(`<button id="act-reroll">REROLL</button>`);
      }
    }

    const movesLeft = self?.movesRemaining ?? self?.speed ?? 2;
    const totalSpeed = self?.speed ?? self?.baseSpeed ?? 2;
    const moveLabel = `MOVE (${movesLeft})`;

    // Selected Card Confirm / Cancel Bar (Addendum B)
    let selectedCardBarHtml = '';
    if (this.toolMode.kind === 'card' && self) {
      const selCardDef = this.content?.cards.find((c) => c.id === (this.toolMode as { cardId: string }).cardId);
      const selSpellDef = this.content?.spells.find((s) => s.cardId === (this.toolMode as { cardId: string }).cardId);
      const selTitle = selCardDef?.name ?? selSpellDef?.name ?? 'Selected Card';
      const selDesc = selCardDef?.description ?? selSpellDef?.description ?? 'Choose a highlighted target or confirm.';
      selectedCardBarHtml = `
        <div class="card-confirm-bar">
          <div class="card-confirm-meta">
            <span class="card-confirm-title">${this.esc(selTitle)}</span>
            <span class="card-confirm-desc">${this.esc(selDesc)}</span>
          </div>
          <button id="card-confirm-play" class="primary" style="padding:8px 14px">CONFIRM</button>
          <button id="card-cancel-play" style="padding:8px 12px">CANCEL</button>
        </div>`;
    }

    return `
      ${self?.traitorBorderTint ? '<div class="traitor-tint-frame"></div>' : ''}

      <!-- REGION 1: Turn Order Portraits (with Speed pip) + Round Label -->
      <div class="hud-turn-region">
        <div class="stone-panel turn-order-strip">
          ${turnPortraitsHtml}
        </div>
        <div class="stone-panel round-chip">Round ${view.round}</div>
      </div>

      <!-- LABELED TOP BAR (Health, Arcs, Magic, Speed — every icon has a label + hover tooltip) -->
      <div class="stone-panel hud-stats-bar">
        <span class="hud-stat-pill" title="Health: ${self?.health ?? 0} of ${self?.maxHealth ?? 10}">
          <span class="res-icon">${HEART_ICON_SVG}</span>
          <span class="hud-stat-label">Health</span>
          <span class="num" style="color:#f5c2c2">${self?.health ?? 0}/${self?.maxHealth ?? 10}</span>
        </span>
        <span class="hud-stat-pill" title="Arcs: ${self?.arcs ?? 0}">
          <span class="res-icon">${COIN_ICON_SVG}</span>
          <span class="hud-stat-label">Arcs</span>
          <span class="num" style="color:#f2c96b">${self?.arcs ?? 0}</span>
        </span>
        <span class="hud-stat-pill" title="Magic: ${self?.magic ?? 0} of ${self?.maxMagic ?? 10}">
          <span class="res-icon">${CRYSTAL_ICON_SVG}</span>
          <span class="hud-stat-label">Magic</span>
          <span class="num" style="color:#74c2f7">${self?.magic ?? 0}/${self?.maxMagic ?? 10}</span>
        </span>
        <span class="hud-stat-pill" title="Speed: ${movesLeft} of ${totalSpeed} steps left this turn">
          <span class="res-icon">${BOOT_ICON_SVG}</span>
          <span class="hud-stat-label">Speed</span>
          <span class="num" style="color:#4fd1c5">${movesLeft}/${totalSpeed}</span>
        </span>
      </div>

      <!-- TOP-RIGHT LABELED CONTROLS (+ Conditional Labeled Boss HP Pill ONLY when Boss is spawned) -->
      <div class="hud-corner-region">
        ${
          view.boss.spawned
            ? `<button class="boss-labeled-pill" id="btn-boss-overview" title="${this.esc(view.boss.name)}: ${view.boss.health}/${view.boss.maxHealth} HP (Weak to ${this.esc(view.boss.weakness)})">
                <span>BOSS HP</span>
                <span class="num">${view.boss.health}/${view.boss.maxHealth}</span>
              </button>`
            : ''
        }
        <button id="top-btn-items" class="icon-btn ${this.drawer === 'items' ? 'active-tool' : ''}" title="Inventory">🎒</button>
        <button id="top-btn-build" class="icon-btn ${this.drawer === 'build' ? 'active-tool' : ''}" title="Build">⚒</button>
        <button id="top-btn-market" class="icon-btn ${this.showMarket ? 'active-tool' : ''}" title="Market">⚖</button>
        <button id="top-btn-chat" class="icon-btn ${this.drawer === 'chat' ? 'active-tool' : ''}" title="Chat">💬</button>
        <button id="top-btn-settings" class="icon-btn ${this.showSettings ? 'active-tool' : ''}" title="Settings">⚙</button>
        <button id="toggle-corner-menu" class="icon-btn ${this.cornerMenuOpen ? 'active-tool' : ''}" title="Menu">☰</button>
      </div>

      ${
        this.cornerMenuOpen
          ? `<div class="stone-panel corner-menu-popover">
              <button id="menu-overview"><span>OVERVIEW</span><span>O</span></button>
              <button id="menu-market"><span>MARKET</span><span>⚖</span></button>
              <button id="menu-chat"><span>CHAT &amp; LOG</span><span>C</span></button>
              <button id="menu-recenter"><span>CENTER VIEW</span><span>◎</span></button>
              <button id="menu-chronicles"><span>CHRONICLES</span><span>✦</span></button>
              <button id="menu-howto"><span>FIELD GUIDE</span><span>?</span></button>
              ${self?.isTraitor ? `<button id="menu-traitor" class="danger"><span>TRAITOR</span><span>☠</span></button>` : ''}
              <button id="menu-settings"><span>SETTINGS</span><span>⚙</span></button>
            </div>`
          : ''
      }

      ${this.renderDrawer(view, self)}
      ${selectedCardBarHtml}

      <!-- REGION 3: Card Hand + 3 Core Action Buttons (Move, Act, End Turn) -->
      <div class="hud-bottom">
        ${
          self?.eliminated
            ? `<div class="stone-panel" style="padding:10px 20px;margin-bottom:8px;color:#fca5a5;font-weight:700">Eliminated: Spectating Expedition</div>`
            : `
              <div class="hand-tray">
                <div class="card-fan">
                  ${handCards}
                </div>

                <div class="core-actions-col">
                  ${
                    this.actRadialOpen && availableActButtons.length > 0
                      ? `<div class="stone-panel act-radial-menu">
                          ${availableActButtons.join('')}
                        </div>`
                      : ''
                  }
                  <button id="act-move" class="${this.toolMode.kind === 'move' ? 'active-tool' : ''}" ${!isMyTurn ? 'disabled' : ''}>${moveLabel}</button>
                  <button id="act-radial-toggle" class="${this.actRadialOpen ? 'active-tool' : ''}" ${!isMyTurn || availableActButtons.length === 0 ? 'disabled' : ''}>ACT</button>
                  <button id="act-end" class="primary" ${!isMyTurn ? 'disabled' : ''}>END TURN</button>
                </div>
              </div>
            `
        }
      </div>

      ${view.phase === 'ended' && view.summary ? this.renderVictoryModal(view) : ''}
      ${this.inspectedPlayerId ? this.renderPlayerInspectModal(view, this.inspectedPlayerId) : ''}
    `;
  }

  private renderDrawer(view: ProjectedGameView, self: ProjectedPlayer | undefined): string {
    if (!this.drawer) return '';

    if (this.drawer === 'chat') {
      const msgs = this.chatMessages
        .map(
          (m) =>
            `<div style="margin-bottom:5px"><strong style="color:${m.system ? '#e8c170' : '#74c2f7'}">${this.esc(
              m.senderName
            )}:</strong> ${this.esc(m.text)}</div>`
        )
        .join('');
      const logEntries = [...view.log]
        .slice(-30)
        .reverse()
        .map(
          (ev) =>
            `<div style="margin-bottom:5px;color:var(--text-body)"><span class="num" style="color:var(--gold-heading);font-size:11px">R${ev.round}</span> ${this.esc(
              ev.message
            )}</div>`
        )
        .join('');

      return `
        <div class="stone-panel side-drawer">
          <div class="row" style="justify-content:space-between;margin-bottom:10px">
            <h3>${this.chatSubTab === 'chat' ? 'Party Chat' : 'Event Log'}</h3>
            <button data-close-drawer>CLOSE</button>
          </div>
          <div class="row" style="margin-bottom:8px">
            <button id="chat-tab-chat" class="${this.chatSubTab === 'chat' ? 'active-tool' : ''}" style="flex:1;padding:6px">CHAT</button>
            <button id="chat-tab-log" class="${this.chatSubTab === 'log' ? 'active-tool' : ''}" style="flex:1;padding:6px">LOG</button>
          </div>
          ${
            this.chatSubTab === 'chat'
              ? `<div class="chat-list">${msgs || '<div style="color:var(--text-muted)">No messages yet.</div>'}</div>
                 <div class="row">
                   <input id="chat-input" placeholder="Message party..." style="flex:1" />
                   <button id="chat-send">SEND</button>
                 </div>`
              : `<div class="chat-list" style="height:260px">${logEntries || '<div style="color:var(--text-muted)">No events yet.</div>'}</div>`
          }
        </div>`;
    }

    if (this.drawer === 'overview') {
      const b = view.boss;
      return `
        <div class="stone-panel side-drawer">
          <div class="row" style="justify-content:space-between;margin-bottom:10px">
            <h3>Hunter Overview</h3>
            <button data-close-drawer>CLOSE</button>
          </div>
          <div class="row" style="margin-bottom:10px;align-items:flex-start">
            <img src="/assets/boss_card.jpg" alt="Boss" style="width:76px;height:76px;object-fit:cover;border-radius:8px;border:1.5px solid var(--border-gold)" />
            <div>
              <h4 style="font-size:15px">${this.esc(b.name)}</h4>
              <div class="num" style="font-size:13px;color:var(--gold-bright)">HP: ${b.health} / ${b.maxHealth}</div>
              <div style="font-size:12.5px">Weakness: <strong style="color:#ffe294">${this.esc(b.weakness.toUpperCase())}</strong></div>
            </div>
          </div>
          <p class="flavor-text" style="margin:6px 0 10px">${this.esc(b.bio)}</p>
          <div style="margin:8px 0">
            <strong style="color:var(--gold-heading)">Unlocked Abilities (<span class="num">${b.unlockedAbilities.length}/${b.totalAbilities}</span>)</strong>
            ${
              b.unlockedAbilities.length === 0
                ? '<div style="color:var(--text-muted);font-size:12px;margin-top:4px">Revealed when the Boss awakens on Round 10 or on Territory entry.</div>'
                : b.unlockedAbilities
                    .map((a) => `<div style="margin-top:5px;font-size:12.5px"><strong>${this.esc(a.name)}:</strong> ${this.esc(a.description)}</div>`)
                    .join('')
            }
          </div>
          <div style="margin-top:12px;border-top:1px solid var(--border-gold-dim);padding-top:10px">
            <strong style="color:var(--gold-heading)">Explorer Journal Hints</strong>
            ${b.journalHints.map((h) => `<div class="flavor-text" style="font-size:14px;margin-top:5px">${this.esc(h)}</div>`).join('')}
          </div>
          <div style="margin-top:12px;border-top:1px solid var(--border-gold-dim);padding-top:10px">
            <strong style="color:var(--gold-heading)">Possible Traitor Abilities</strong>
            <div style="font-size:12px;color:var(--text-muted);margin-top:3px">${view.traitorAbilityPoolInPlay.join(', ')}</div>
          </div>
        </div>`;
    }

    if (this.drawer === 'traitor' && self?.isTraitor) {
      const ab = this.content?.traitorAbilities.find((a) => a.id === self.traitorAbilityId);
      const others = view.players.filter((p) => !p.eliminated && p.id !== self.id);
      return `
        <div class="stone-panel side-drawer" style="border-color:#e04545">
          <div class="row" style="justify-content:space-between;margin-bottom:10px">
            <h3 style="color:#ff8080">Traitor Panel</h3>
            <button data-close-drawer>CLOSE</button>
          </div>
          <p class="flavor-text" style="margin-top:0">Eliminate every explorer to claim the Hollow. If the Boss falls, you lose.</p>
          ${
            ab
              ? `<div style="padding:10px;background:rgba(120,20,30,0.34);border:1px solid rgba(240,100,100,0.4);border-radius:8px;margin-bottom:10px">
                  <div class="row" style="justify-content:space-between">
                    <strong style="color:#ffd1d1">${this.esc(ab.name)}</strong>
                    <span class="res-item" style="font-size:12px">${COIN_ICON_SVG}<span class="num" style="color:#f3d285">${ab.arcCost}</span></span>
                  </div>
                  <div style="font-size:12.5px;margin:5px 0">${this.esc(ab.description)}</div>
                  ${
                    ab.id === 'stealth'
                      ? `<button id="tr-use-stealth" class="danger">STEALTH</button>`
                      : ab.id === 'sabotage'
                        ? `<button id="tr-use-sabotage" class="danger">SABOTAGE</button>`
                        : others
                            .map((o) => `<button data-tr-target="${o.id}" class="danger" style="margin:3px">${this.esc(o.name)}</button>`)
                            .join('')
                  }
                </div>`
              : ''
          }
          ${
            view.secretPeekResults.length > 0
              ? `<div style="font-size:12px;margin-top:8px"><strong>Peeked Cards:</strong> ${view.secretPeekResults
                  .map((r) => `${r.cardId} (R${r.round})`)
                  .join(', ')}</div>`
              : ''
          }
        </div>`;
    }

    if (this.drawer === 'build') {
      const activeBuildings = (this.content?.buildings ?? []).filter((b) => b.active !== false);
      const list = activeBuildings
        .map(
          (b) => `
          <div style="padding:10px;border:1px solid var(--border-gold-dim);border-radius:8px;margin-bottom:8px;background:rgba(10,8,15,0.45)">
            <div class="row" style="justify-content:space-between">
              <strong style="color:var(--gold-bright)">${this.esc(b.name)}</strong>
              <span class="res-item" style="font-size:12.5px">${COIN_ICON_SVG}<span class="num" style="color:#f3d285">${b.cost.arcs}</span></span>
            </div>
            <div style="font-size:12px;margin:5px 0;color:var(--text-body)">Stage 1: ${this.esc(b.stages[0].description)}</div>
            <button data-select-build="${b.id}" style="margin-top:4px">PLACE</button>
          </div>`
        )
        .join('');
      return `
        <div class="stone-panel side-drawer">
          <div class="row" style="justify-content:space-between;margin-bottom:10px">
            <h3>Build Structures</h3>
            <button data-close-drawer>CLOSE</button>
          </div>
          ${list}
        </div>`;
    }

    if (this.drawer === 'items' && self) {
      const itemsHtml =
        self.items.length === 0
          ? `<div style="color:var(--text-muted)">No items equipped.</div>`
          : self.items
              .map((inst) => {
                const def = this.content?.items.find((i) => i.id === inst.itemId);
                const isWeapon = def?.effect.kind === 'weapon';
                return `
                  <div style="padding:9px;border:1px solid var(--border-gold-dim);border-radius:8px;margin-bottom:8px;background:rgba(10,8,15,0.45)">
                    <strong style="color:var(--gold-bright)">${this.esc(def?.name ?? inst.itemId)}</strong>
                    <div style="font-size:12px;color:var(--text-muted);margin:3px 0">${this.esc(def?.description ?? '')}</div>
                    ${
                      isWeapon
                        ? `<button data-use-weapon="${inst.instanceId}" style="margin-top:4px">ATTACK</button>`
                        : `<button data-use-item="${inst.instanceId}" style="margin-top:4px">USE</button>`
                    }
                  </div>`;
              })
              .join('');
      return `
        <div class="stone-panel side-drawer">
          <div class="row" style="justify-content:space-between;margin-bottom:10px">
            <h3>Equipped Items</h3>
            <button data-close-drawer>CLOSE</button>
          </div>
          ${itemsHtml}
        </div>`;
    }

    if (this.drawer === 'location' && self) {
      const tile = view.tiles.find((t) => t.x === self.position.x && t.y === self.position.y);
      const isCamp = tile?.biome === 'campsite';
      return `
        <div class="stone-panel side-drawer">
          <div class="row" style="justify-content:space-between;margin-bottom:10px">
            <h3>${this.esc((tile?.locationId ?? 'Location').replace(/_/g, ' '))}</h3>
            <button data-close-drawer>CLOSE</button>
          </div>
          ${
            isCamp
              ? `<div class="num" style="margin-bottom:8px">Campsite HP: ${view.campsite.health}/${view.campsite.maxHealth}</div>
                 ${(this.content?.campsiteUpgrades ?? [])
                   .map((u) => {
                     const owned = view.campsite.upgrades.includes(u.id);
                     return `<div style="padding:9px;border:1px solid var(--border-gold-dim);border-radius:8px;margin-bottom:8px">
                       <div class="row" style="justify-content:space-between">
                         <strong style="color:var(--gold-bright)">${this.esc(u.name)}</strong>
                         <span class="res-item" style="font-size:12px">${COIN_ICON_SVG}<span class="num" style="color:#f3d285">${u.cost.arcs}</span></span>
                       </div>
                       <div style="font-size:12px;color:var(--text-muted);margin:3px 0">${this.esc(u.description)}</div>
                       <button data-camp-upgrade="${u.id}" ${owned ? 'disabled' : ''}>${owned ? 'BUILT' : 'UPGRADE'}</button>
                     </div>`;
                   })
                   .join('')}`
              : tile?.locationId === 'market'
                ? view.marketStock
                    .map(
                      (s) => `<div class="row" style="justify-content:space-between;margin-bottom:8px">
                        <span>${this.esc(s.refId.replace(/_/g, ' '))}</span>
                        <div class="row" style="gap:6px">
                          <span class="res-item" style="font-size:12px">${COIN_ICON_SVG}<span class="num" style="color:#f3d285">${s.price}</span></span>
                          <button data-market-buy="${s.id}">BUY</button>
                        </div>
                      </div>`
                    )
                    .join('')
                : `<button id="act-visit-loc" class="primary">ACTIVATE</button>`
          }
        </div>`;
    }

    if (this.drawer === 'trade' && self) {
      const sameTile = view.players.filter(
        (p) => !p.eliminated && p.id !== self.id && p.position.x === self.position.x && p.position.y === self.position.y
      );
      return `
        <div class="stone-panel side-drawer">
          <div class="row" style="justify-content:space-between;margin-bottom:10px">
            <h3>Tile Actions</h3>
            <button data-close-drawer>CLOSE</button>
          </div>
          ${sameTile
            .map(
              (p) => `<div style="padding:9px;border:1px solid var(--border-gold-dim);border-radius:8px;margin-bottom:8px">
                <strong style="color:var(--gold-bright)">${this.esc(p.name)}</strong>
                <div class="row" style="margin-top:8px">
                  <button data-trade-arc="${p.id}">GIVE ARC</button>
                  <button data-unmask="${p.id}" class="danger">UNMASK</button>
                </div>
              </div>`
            )
            .join('')}
          ${
            view.pendingTrades.length > 0
              ? `<h4 style="margin-top:10px">Pending Offers</h4>` +
                view.pendingTrades
                  .map(
                    (t) => `<div class="row" style="margin-top:6px;justify-content:space-between">
                      <span class="res-item" style="font-size:12px">${COIN_ICON_SVG}<span class="num" style="color:#f3d285">${t.arcs}</span> <span class="num" style="margin-left:4px">${t.cardInstanceIds.length} card(s)</span></span>
                      ${
                        t.toPlayerId === self.id
                          ? `<div class="row"><button data-trade-accept="${t.id}" class="primary">ACCEPT</button><button data-trade-decline="${t.id}">DECLINE</button></div>`
                          : '<span style="color:var(--text-muted)">Waiting</span>'
                      }
                    </div>`
                  )
                  .join('')
              : ''
          }
        </div>`;
    }

    return '';
  }

  private resolveMarketEntry(stock: { id: string; kind: 'card' | 'item' | 'spell' | 'event'; refId: string; price: number }) {
    if (stock.kind === 'item') {
      const def = this.content?.items.find((i) => i.id === stock.refId);
      const eff = def?.effect ?? {};
      const stats: string[] = [];
      if (eff.amount && eff.damageType) stats.push(`⚔ ${eff.amount} ${String(eff.damageType)}`);
      else if (eff.amount && String(eff.kind).includes('heal')) stats.push(`✚ ${eff.amount}`);
      if (eff.range) stats.push(`◎ ${eff.range}`);
      stats.push(def?.reusable ? '↻' : `${def?.uses ?? 1}x`);
      return {
        name: def?.name ?? stock.refId,
        rarity: def?.rarity ?? 'common',
        desc: def?.description ?? '',
        art: `/assets/art/${stock.refId}.jpg`,
        statsHtml: stats.map((s) => `<span>${this.esc(s)}</span>`).join(''),
        tag: def?.reusable ? 'Reusable' : `${def?.uses ?? 1} use${(def?.uses ?? 1) === 1 ? '' : 's'}`
      };
    }
    if (stock.kind === 'spell') {
      const sp = this.content?.spells.find((s) => s.id === stock.refId);
      const stats: string[] = [];
      if (sp?.amount) stats.push(`⚔ ${sp.amount} ${sp.damageType}`);
      if (sp?.range) stats.push(`◎ ${sp.range}`);
      stats.push(`✧ ${sp?.cost.magic ?? 2}`);
      return {
        name: sp?.name ?? stock.refId,
        rarity: 'rare',
        desc: sp?.description ?? '',
        art: `/assets/art/${stock.refId}.jpg`,
        statsHtml: stats.map((s) => `<span>${this.esc(s)}</span>`).join(''),
        tag: 'Spell'
      };
    }
    if (stock.kind === 'event') {
      const ev = this.content?.events.find((e) => e.id === stock.refId);
      return {
        name: ev?.name ?? stock.refId,
        rarity: 'rare',
        desc: ev?.description ?? '',
        art: `/assets/art/${stock.refId}.jpg`,
        statsHtml: `<span>✦ World Event</span>`,
        tag: 'Event'
      };
    }
    const card = this.content?.cards.find((c) => c.id === stock.refId);
    return {
      name: card?.name ?? stock.refId,
      rarity: card?.rarity ?? 'common',
      desc: card?.description ?? '',
      art: `/assets/art/${stock.refId}.jpg`,
      statsHtml: this.getCardStatBadges(card, null, Boolean(card?.reusable)),
      tag: card?.reusable ? 'Reusable' : 'Single use'
    };
  }

  private renderMarketModal(view: ProjectedGameView, self: ProjectedPlayer | undefined): string {
    const arcs = self?.arcs ?? 0;
    const selfTile = self ? view.tiles.find((t) => t.x === self.position.x && t.y === self.position.y) : undefined;
    const atMarket = selfTile?.locationId === 'market';

    const groups: Array<{ title: string; kind: 'item' | 'card' | 'spell' | 'event' }> = [
      { title: 'Items', kind: 'item' },
      { title: 'Action Cards', kind: 'card' },
      { title: 'Spells', kind: 'spell' },
      { title: 'Events', kind: 'event' }
    ];

    const sectionsHtml = groups
      .map((grp) => {
        const entries = view.marketStock.filter((s) => s.kind === grp.kind);
        if (entries.length === 0) return '';
        const cardsHtml = entries
          .map((stock) => {
            const info = this.resolveMarketEntry(stock);
            const canAfford = arcs >= stock.price;
            const frameCls =
              stock.kind === 'spell'
                ? 'kind-spell'
                : stock.kind === 'event'
                  ? 'kind-event'
                  : `rarity-${info.rarity}`;
            return `
              <div class="market-card ${frameCls} ${canAfford ? '' : 'unaffordable'}"
                   data-market-preview="${stock.id}">
                <div class="market-card-inner">
                  <div class="market-card-art">
                    <img src="${info.art}" alt="${this.esc(info.name)}" />
                  </div>
                  <div class="card-title-ribbon">${this.esc(info.name)}</div>
                  <div class="card-stat-bar">${info.statsHtml}</div>
                  <div class="market-card-body">
                    <div class="market-card-desc">${this.esc(info.desc)}</div>
                  </div>
                  <div class="market-card-footer">
                    <span class="market-price ${canAfford ? '' : 'too-expensive'}">${COIN_ICON_SVG}<span>${stock.price}</span></span>
                    <button data-market-buy="${stock.id}" style="padding:4px 10px;font-size:10.5px" ${!canAfford || !atMarket ? 'disabled' : ''}>BUY</button>
                  </div>
                </div>
              </div>`;
          })
          .join('');
        return `
          <div>
            <h3 class="market-section-title">${grp.title}</h3>
            <div class="market-card-grid">${cardsHtml}</div>
          </div>`;
      })
      .join('');

    const previewStock =
      view.marketStock.find((s) => s.id === this.hoveredMarketId) ?? view.marketStock[0];
    const previewInfo = previewStock ? this.resolveMarketEntry(previewStock) : null;
    const previewCanAfford = previewStock ? arcs >= previewStock.price : false;

    return `
      <div class="modal-backdrop">
        <div class="ornate-navy-panel market-modal-box">
          ${renderPanelBrackets()}
          <div class="market-header">
            <div class="row" style="gap:14px">
              <h2 style="font-size:22px">Hollowhearth Market</h2>
              <span class="hud-stat-pill" style="padding:4px 12px;border-radius:999px;background:rgba(9,13,27,0.85);border:1px solid rgba(212,160,74,0.5)">
                ${COIN_ICON_SVG}
                <span class="hud-stat-label">Your Arcs</span>
                <span class="num" style="color:#f2c96b">${arcs}</span>
              </span>
              ${!atMarket ? `<span style="font-size:12.5px;color:#b5bccf">Stand on a Market tile to purchase</span>` : ''}
            </div>
            <button id="close-market" class="btn-ornate btn-ornate-secondary btn-ornate-compact">CLOSE</button>
          </div>

          <div class="market-layout">
            <div class="market-sections-scroll">
              ${sectionsHtml || '<div style="color:var(--text-muted)">The Market stalls are empty.</div>'}
            </div>

            <aside class="market-preview-pane">
              ${
                previewStock && previewInfo
                  ? `
                    <div class="market-preview-art"><img src="${previewInfo.art}" alt="${this.esc(previewInfo.name)}" /></div>
                    <h3 style="font-size:17px">${this.esc(previewInfo.name)}</h3>
                    <div class="row" style="justify-content:space-between;font-size:12px;color:#b5bccf">
                      <span style="text-transform:uppercase;letter-spacing:0.08em;color:#f2c96b">${this.esc(previewInfo.rarity)} ${this.esc(previewStock.kind)}</span>
                      <span>${this.esc(previewInfo.tag)}</span>
                    </div>
                    <div class="card-stat-bar" style="border-radius:4px;border:1px solid rgba(212,160,74,0.35)">${previewInfo.statsHtml}</div>
                    <p style="margin:4px 0;font-size:13.5px;line-height:1.5;color:#efe6d2">${this.esc(previewInfo.desc)}</p>
                    <div class="spacer"></div>
                    <div class="row" style="justify-content:space-between;padding-top:8px;border-top:1px solid rgba(212,160,74,0.35)">
                      <span class="market-price ${previewCanAfford ? '' : 'too-expensive'}" style="font-size:16px">${COIN_ICON_SVG}<span>${previewStock.price}</span></span>
                      <button data-market-buy="${previewStock.id}" class="btn-ornate btn-ornate-secondary btn-ornate-compact" ${!previewCanAfford || !atMarket ? 'disabled' : ''}>BUY</button>
                    </div>`
                  : `<div style="color:var(--text-muted)">Hover any card to inspect full details.</div>`
              }
            </aside>
          </div>
        </div>
      </div>`;
  }

  private renderPlayerInspectModal(view: ProjectedGameView, pid: string): string {
    const p = view.players.find((x) => x.id === pid);
    const ch = this.content?.characters.find((c) => c.id === p?.characterId);
    if (!p || !ch) return '';
    return `
      <div class="modal-backdrop">
        <div class="stone-panel modal-box" style="max-width:480px">
          <div class="row" style="justify-content:space-between;margin-bottom:10px">
            <h3>${this.esc(p.name)}: ${this.esc(ch.name)}</h3>
            <button id="close-inspect">CLOSE</button>
          </div>
          <div class="row" style="align-items:flex-start;gap:14px">
            <img src="/assets/chars/${ch.id}_card.jpg" alt="${this.esc(ch.name)}" style="width:110px;border-radius:8px;border:2px solid ${ch.accentColor}" />
            <div style="flex:1">
              <div class="num" style="color:var(--gold-bright);margin-bottom:6px">HP ${p.health}/${p.maxHealth} | MAG ${p.magic}/${p.maxMagic} | ARCS ${p.arcs}</div>
              <p class="flavor-text" style="margin:0 0 8px">${this.esc(ch.backstory)}</p>
              <div style="font-size:12.5px"><strong>Active:</strong> ${this.esc(ch.activeAbility.name)}. ${this.esc(ch.activeAbility.description)}</div>
              <div style="font-size:12.5px;margin-top:4px"><strong>Signature:</strong> ${this.esc(ch.signatureAction.name)}. ${this.esc(ch.signatureAction.description)}</div>
            </div>
          </div>
        </div>
      </div>`;
  }

  private renderVictoryModal(view: ProjectedGameView): string {
    const sum = view.summary!;
    const self = this.getSelf();
    const isVictory =
      (sum.outcome === 'explorers_win' && !self?.isTraitor) ||
      (sum.outcome === 'traitor_win' && Boolean(self?.isTraitor));
    const isDraw = sum.outcome === 'none';
    const bannerKind = isDraw ? 'draw' : isVictory ? 'victory' : 'defeat';
    const bannerWord = isDraw ? 'DRAW' : isVictory ? 'VICTORY' : 'DEFEAT';
    const subtitle =
      sum.outcome === 'explorers_win'
        ? 'The Explorers Prevailed'
        : sum.outcome === 'traitor_win'
          ? 'The Traitor Claimed The Hollow'
          : 'The Hollow Consumed The Party';

    if (this.victoryPhase === 'scene') {
      return `
        <div class="modal-backdrop">
          <div class="ornate-navy-panel modal-box" style="text-align:center;max-width:540px">
            ${renderPanelBrackets()}
            <div class="result-banner ${bannerKind}">
              <span class="result-banner-gem" aria-hidden="true"></span>
              <h1 class="result-banner-title">${bannerWord}</h1>
              <div style="font-family:var(--font-heading);font-size:14px;color:var(--gold-bright);margin-top:6px">${subtitle}</div>
            </div>
            <p class="flavor-text" style="margin:8px 0 0">${this.esc(sum.outcomeReason ?? '')}</p>
          </div>
        </div>`;
    }

    const rows = sum.players
      .map((p) => {
        const isMvp = p.id === sum.mvpPlayerId;
        return `
          <tr>
            <td><strong>${this.esc(p.name)}</strong> ${isMvp ? '★ MVH' : ''} ${p.wasTraitor ? '☠ Traitor' : ''} ${p.wasWizard ? '✦ Wizard' : ''}</td>
            <td class="num">${p.stats.damageDealt}</td>
            <td class="num">${p.stats.damageTaken}</td>
            <td class="num">${p.stats.buildingsBuilt}</td>
            <td class="num">${p.stats.arcsEarned}</td>
            <td class="num">${p.stats.cardsPlayed}</td>
            <td class="num">${p.stats.itemsUsed}</td>
            <td class="num">${p.stats.turnsTaken}</td>
          </tr>`;
      })
      .join('');

    return `
      <div class="modal-backdrop">
        <div class="ornate-navy-panel modal-box" style="width:min(780px,95vw)">
          ${renderPanelBrackets()}
          <div class="result-banner ${bannerKind}" style="margin-top:4px">
            <span class="result-banner-gem" aria-hidden="true"></span>
            <h2 class="result-banner-title" style="font-size:26px">${bannerWord}</h2>
            <p class="flavor-text" style="margin:6px 0 0">${this.esc(sum.outcomeReason ?? subtitle)} Survived <span class="num">${sum.roundsPlayed}</span> rounds.</p>
          </div>
          <table class="summary-table">
            <thead>
              <tr><th>Explorer</th><th>Dealt</th><th>Taken</th><th>Built</th><th>Arcs</th><th>Cards</th><th>Items</th><th>Turns</th></tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
          <div class="row" style="justify-content:flex-end;margin-top:16px;gap:12px">
            <button id="btn-return-lobby" class="btn-ornate btn-ornate-secondary">CAMPFIRE (<span class="num">${this.victoryReturnCountdown}s</span>)</button>
            <button id="btn-rematch" class="btn-ornate btn-ornate-primary" style="width:auto;min-width:170px;height:42px">REMATCH</button>
          </div>
        </div>
      </div>`;
  }

  private renderSettingsModal(): string {
    return `
      <div class="modal-backdrop">
        <div class="stone-panel modal-box">
          <div class="row" style="justify-content:space-between;margin-bottom:14px">
            <h2>Settings And Accessibility</h2>
            <button id="close-settings">CLOSE</button>
          </div>

          <div style="display:grid;gap:12px">
            <label class="row" style="justify-content:space-between">
              <span>Master Sound (<span class="num">${Math.round(this.settings.soundVolume * 100)}%</span>)</span>
              <input id="set-sound" type="range" min="0" max="1" step="0.05" value="${this.settings.soundVolume}" />
            </label>
            <label class="row" style="justify-content:space-between">
              <span>Music Volume (<span class="num">${Math.round(this.settings.musicVolume * 100)}%</span>)</span>
              <input id="set-music" type="range" min="0" max="1" step="0.05" value="${this.settings.musicVolume}" />
            </label>
            <label class="row" style="justify-content:space-between">
              <span>Effects Volume (<span class="num">${Math.round(this.settings.effectsVolume * 100)}%</span>)</span>
              <input id="set-sfx" type="range" min="0" max="1" step="0.05" value="${this.settings.effectsVolume}" />
            </label>
            <label class="row" style="justify-content:space-between">
              <span>Text Size</span>
              <select id="set-text">
                <option value="normal" ${this.settings.textSize === 'normal' ? 'selected' : ''}>Normal</option>
                <option value="large" ${this.settings.textSize === 'large' ? 'selected' : ''}>Large</option>
                <option value="xlarge" ${this.settings.textSize === 'xlarge' ? 'selected' : ''}>Extra Large</option>
              </select>
            </label>
            <label class="row" style="justify-content:space-between">
              <span>Hover Tooltip Size</span>
              <select id="set-hover">
                <option value="normal" ${this.settings.hoverSize === 'normal' ? 'selected' : ''}>Normal</option>
                <option value="large" ${this.settings.hoverSize === 'large' ? 'selected' : ''}>Large</option>
              </select>
            </label>
            <label class="row" style="justify-content:space-between">
              <span>Color Blind Mode (Shapes And Patterns)</span>
              <input id="set-cb" type="checkbox" ${this.settings.colorBlindMode ? 'checked' : ''} />
            </label>
            <label class="row" style="justify-content:space-between">
              <span>Reduce Motion (Disable Idle Breathing And Transitions)</span>
              <input id="set-reduce-motion" type="checkbox" ${this.settings.reduceMotion ? 'checked' : ''} />
            </label>
          </div>

          <h3 style="margin:20px 0 8px">Keyboard Shortcuts</h3>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;font-size:12.5px">
            ${KEYBOARD_SHORTCUTS.map((s) => `<div><strong class="num" style="color:var(--gold-bright)">${this.esc(s.key)}</strong>: ${this.esc(s.label)}</div>`).join('')}
          </div>
        </div>
      </div>`;
  }

  private async openChronicles(): Promise<void> {
    this.showChronicles = true;
    this.render();
    try {
      const [mRes, pRes, bRes, tRes] = await Promise.all([
        fetch('/api/history/matches?limit=25').then((r) => r.json()),
        fetch('/api/history/explorers?limit=30').then((r) => r.json()),
        fetch('/api/history/bestiary').then((r) => r.json()),
        fetch('/api/history/telemetry').then((r) => r.json())
      ]);
      this.chroniclesData = {
        database: mRes.database ?? 'hollowhearth-db',
        backend: mRes.backend ?? 'local',
        matches: mRes.matches ?? [],
        profiles: pRes.profiles ?? [],
        discoveries: bRes.discoveries ?? [],
        telemetry: tRes.telemetry ?? null
      };
      this.render();
    } catch {
      this.showError('Unable to load expedition chronicles from database.');
    }
  }

  private renderChroniclesModal(): string {
    const data = this.chroniclesData;
    const tab = this.chroniclesTab;

    let bodyHtml = `<div style="padding:20px;text-align:center;color:var(--text-muted)">Loading Hollowhearth Chronicles...</div>`;

    if (data) {
      if (tab === 'history') {
        bodyHtml =
          data.matches.length === 0
            ? `<div class="flavor-text" style="padding:18px;text-align:center">No completed expeditions recorded yet. Finish a match to inscribe it into the Chronicles.</div>`
            : data.matches
                .map((m) => {
                  const outcomeLabel =
                    m.outcome === 'explorers_win'
                      ? 'Explorers Victory'
                      : m.outcome === 'traitor_win'
                        ? 'Traitor Victory'
                        : 'Monsters Victory';
                  const outcomeCol =
                    m.outcome === 'explorers_win' ? '#4cc382' : m.outcome === 'traitor_win' ? '#f06565' : '#f0953c';
                  const playerRow = (m.players ?? [])
                    .map(
                      (p: any) =>
                        `<span style="font-size:11.5px;padding:2px 7px;border-radius:4px;background:rgba(0,0,0,0.45);border:1px solid var(--border-gold-dim)">${this.esc(
                          p.name
                        )} <span class="num" style="color:var(--gold-bright)">${p.stats.damageDealt} DMG</span></span>`
                    )
                    .join(' ');
                  return `
                    <div style="padding:12px;border:1px solid var(--border-gold-dim);border-radius:8px;margin-bottom:10px;background:rgba(10,8,15,0.52)">
                      <div class="row" style="justify-content:space-between;margin-bottom:6px">
                        <div>
                          <strong style="color:${outcomeCol};font-family:var(--font-heading)">${outcomeLabel}</strong>
                          <span style="color:var(--text-muted);font-size:12px;margin-left:8px">${this.esc(m.bossName)}</span>
                        </div>
                        <div class="row">
                          <span class="num" style="font-size:12px;color:var(--text-muted)">R${m.roundsPlayed}</span>
                          <button data-replay-seed="${this.esc(m.seed)}" style="padding:5px 9px;font-size:10.5px">REPLAY SEED</button>
                        </div>
                      </div>
                      <div style="font-size:11.5px;color:var(--text-muted);margin-bottom:6px">
                        Seed: <span class="num" style="color:var(--text-body)">${this.esc(m.seed)}</span> | MVH: <strong style="color:var(--gold-bright)">${this.esc(m.mvpPlayerName ?? 'None')}</strong>
                      </div>
                      <div class="row-wrap">${playerRow}</div>
                    </div>`;
                })
                .join('');
      } else if (tab === 'careers') {
        bodyHtml =
          data.profiles.length === 0
            ? `<div class="flavor-text" style="padding:18px;text-align:center">Complete a game to begin tracking Explorer Career records.</div>`
            : `<table class="summary-table">
                <thead>
                  <tr><th>Explorer</th><th>Games</th><th>Wins</th><th>MVH</th><th>Wizard</th><th>Total Dmg</th><th>Best Dmg</th><th>Built</th></tr>
                </thead>
                <tbody>
                  ${data.profiles
                    .map(
                      (p) => `<tr>
                        <td><strong>${this.esc(p.displayName)}</strong></td>
                        <td class="num">${p.matchesPlayed}</td>
                        <td class="num">${p.explorersWins + p.traitorWins}</td>
                        <td class="num">${p.mvhAwards}</td>
                        <td class="num">${p.wizardUnlocks}</td>
                        <td class="num">${p.totalDamageDealt}</td>
                        <td class="num">${p.bestDamageInMatch}</td>
                        <td class="num">${p.totalBuildingsBuilt}</td>
                      </tr>`
                    )
                    .join('')}
                </tbody>
              </table>`;
      } else if (tab === 'codex') {
        const discMap = new Map<string, any>(data.discoveries.map((d: any) => [`${d.category}:${d.id}`, d]));
        const allMonsters = this.content?.monsters ?? [];
        const allBiomes = this.content?.biomes ?? [];
        bodyHtml = `
          <h4 style="margin-bottom:8px">Discovered Biomes</h4>
          <div class="row-wrap" style="margin-bottom:14px">
            ${allBiomes
              .map((b) => {
                const seen = discMap.get(`biome:${b.id}`);
                return `<div style="padding:7px 10px;border-radius:6px;border:1px solid ${seen ? 'var(--border-gold)' : 'rgba(255,255,255,0.1)'};opacity:${seen ? 1 : 0.45};background:rgba(10,8,15,0.5)">
                  <strong style="color:${seen ? 'var(--gold-bright)' : 'var(--text-muted)'}">${seen ? this.esc(b.name) : 'Uncharted Biome'}</strong>
                  ${seen ? `<span class="num" style="font-size:11px;margin-left:6px">x${seen.encounters}</span>` : ''}
                </div>`;
              })
              .join('')}
          </div>
          <h4 style="margin-bottom:8px">Bestiary Encounters</h4>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
            ${allMonsters
              .map((m) => {
                const seen = discMap.get(`monster:${m.id}`);
                return `<div style="padding:8px 10px;border-radius:6px;border:1px solid ${seen ? 'var(--border-gold-dim)' : 'rgba(255,255,255,0.08)'};opacity:${seen ? 1 : 0.4};background:rgba(10,8,15,0.45)">
                  <div class="row" style="justify-content:space-between">
                    <strong style="color:${seen ? 'var(--gold-bright)' : 'var(--text-muted)'}">${seen ? this.esc(m.name) : 'Unknown Creature'}</strong>
                    ${seen ? `<span class="num" style="font-size:11px">HP ${m.health} | ATK ${m.attack}</span>` : ''}
                  </div>
                  <div style="font-size:11.5px;color:var(--text-muted)">${seen ? `Weakness: ${m.weakness.toUpperCase()} | ${this.esc(m.traitDescription)}` : 'Explore deeper to encounter'}</div>
                </div>`;
              })
              .join('')}
          </div>`;
      } else if (tab === 'balance' && data.telemetry) {
        const t = data.telemetry;
        bodyHtml = `
          <div class="row-wrap" style="margin-bottom:14px">
            <div class="stone-panel" style="padding:10px 14px;flex:1">
              <div style="font-size:11px;color:var(--text-muted)">TOTAL MATCHES</div>
              <div class="num" style="font-size:22px;color:var(--gold-bright)">${t.totalMatches}</div>
            </div>
            <div class="stone-panel" style="padding:10px 14px;flex:1">
              <div style="font-size:11px;color:var(--text-muted)">AVG ROUNDS</div>
              <div class="num" style="font-size:22px;color:var(--gold-bright)">${t.avgRounds}</div>
            </div>
            <div class="stone-panel" style="padding:10px 14px;flex:1">
              <div style="font-size:11px;color:var(--text-muted)">TRAITOR RATE</div>
              <div class="num" style="font-size:22px;color:#f06565">${t.traitorMatchRate}%</div>
            </div>
          </div>
          <div style="margin-bottom:14px;font-size:13px">
            <strong>Outcomes:</strong>
            <span class="num" style="color:#4cc382;margin-left:8px">Explorers ${t.outcomes.explorers_win}</span> |
            <span class="num" style="color:#f06565;margin-left:6px">Traitor ${t.outcomes.traitor_win}</span> |
            <span class="num" style="color:#f0953c;margin-left:6px">Monsters ${t.outcomes.monsters_win}</span>
          </div>
          <h4 style="margin-bottom:6px">Explorer Performance</h4>
          <table class="summary-table">
            <thead><tr><th>Character</th><th>Picks</th><th>Win Rate</th><th>Avg Damage</th></tr></thead>
            <tbody>
              ${(t.characterStats ?? [])
                .map(
                  (c: any) => `<tr>
                    <td>${this.esc(c.characterId.replace(/_/g, ' '))}</td>
                    <td class="num">${c.picks}</td>
                    <td class="num">${c.winRate}%</td>
                    <td class="num">${c.avgDamage}</td>
                  </tr>`
                )
                .join('')}
            </tbody>
          </table>`;
      }
    }

    return `
      <div class="modal-backdrop">
        <div class="stone-panel modal-box" style="width:min(820px,95vw)">
          <div class="row" style="justify-content:space-between;margin-bottom:12px">
            <div class="row" style="gap:12px">
              <img src="/assets/props/artifact_helm.png" alt="Chronicles Crest" style="width:42px;height:48px;object-fit:contain" />
              <div>
                <h2>Hollowhearth Chronicles</h2>
                <div style="font-size:11.5px;color:var(--text-muted)">Database: <span class="num" style="color:var(--gold-heading)">${this.esc(data?.database ?? 'hollowhearth-db')}</span> (${this.esc(data?.backend ?? 'connecting')})</div>
              </div>
            </div>
            <button id="close-chronicles">CLOSE</button>
          </div>

          <div class="row" style="margin-bottom:14px">
            <button data-chron-tab="history" class="${tab === 'history' ? 'active-tool' : ''}">HISTORY</button>
            <button data-chron-tab="careers" class="${tab === 'careers' ? 'active-tool' : ''}">CAREERS</button>
            <button data-chron-tab="codex" class="${tab === 'codex' ? 'active-tool' : ''}">CODEX</button>
            <button data-chron-tab="balance" class="${tab === 'balance' ? 'active-tool' : ''}">TELEMETRY</button>
          </div>

          ${bodyHtml}
        </div>
      </div>`;
  }

  private renderHowToPlayModal(): string {
    return `
      <div class="modal-backdrop">
        <div class="stone-panel modal-box">
          <div class="row" style="justify-content:space-between;margin-bottom:12px">
            <h2>Field Guide To The Hollow</h2>
            <button id="close-howto">CLOSE</button>
          </div>
          <ul style="line-height:1.7;color:var(--text-body);padding-left:20px">
            <li><strong style="color:var(--gold-heading)">Goal:</strong> Gather 3 or 4 explorers at the Campfire, push outward tile by tile, build defenses, and slay the Boss Titan.</li>
            <li><strong style="color:var(--gold-heading)">Your Turn:</strong> Move up to 3 steps across explored tiles, then perform 1 Signature Action and 1 General Action (Draw, Explore, Build, or Attack) within 45 seconds.</li>
            <li><strong style="color:var(--gold-heading)">Earning Arcs:</strong> Earn +1 Arc at the start of every turn, +1 Arc when exploring new tiles, +2 Arcs from crystals, +1 Arc from defeated monsters, or play Forage.</li>
            <li><strong style="color:var(--gold-heading)">Three Core Buildings:</strong> Place a Barricade to block foes, a Lookout to boost sight and range, or a Hearth Turret to fire each round.</li>
            <li><strong style="color:var(--gold-heading)">Drag Cards:</strong> Hover to inspect a card, click to select, or drag directly onto tiles or monsters on the board.</li>
            <li><strong style="color:var(--gold-heading)">Boss Awakening:</strong> The Boss awakens on Round 10 or when any explorer enters Boss Territory. At half health it transforms and shifts weakness.</li>
            <li><strong style="color:var(--gold-heading)">Hidden Traitor:</strong> In 4-player games, one explorer may secretly be a Traitor. Stand on the same tile and use Trade / Unmask if you suspect betrayal.</li>
          </ul>
          <h3 style="margin-top:16px;font-size:15px">Color Legend</h3>
          <div class="legend-grid">
            <div class="legend-item"><span class="legend-swatch" style="background:#f3d285;box-shadow:0 0 8px #f3d285"></span><span><strong>Gold:</strong> Active explorer, selected tile, and Arcs</span></div>
            <div class="legend-item"><span class="legend-swatch" style="background:#f06565;box-shadow:0 0 8px #f06565"></span><span><strong>Red:</strong> Targetable monster or enemy</span></div>
            <div class="legend-item"><span class="legend-swatch" style="background:#3ec9b6;box-shadow:0 0 8px #3ec9b6"></span><span><strong>Teal:</strong> Valid move tiles and interactable buildings</span></div>
            <div class="legend-item"><span class="legend-swatch" style="background:#ff7426;box-shadow:0 0 8px #ff7426"></span><span><strong>Orange:</strong> Lava or dangerous ground</span></div>
            <div class="legend-item"><span class="legend-swatch" style="background:#58b9f5;box-shadow:0 0 8px #58b9f5"></span><span><strong>Blue:</strong> Magic and arcane spells</span></div>
          </div>
        </div>
      </div>`;
  }

  private wireDomEvents(): void {
    const byId = (id: string) => document.getElementById(id);

    // Main Menu
    const createCampfire = (forcePublic = false) => {
      this.audio.unlock();
      this.playerName = (byId('mm-name') as HTMLInputElement)?.value.trim() || '';
      const maxPlayers = Number((byId('mm-size') as HTMLSelectElement)?.value) === 3 ? 3 : 4;
      const visibility = forcePublic
        ? 'public'
        : (byId('mm-vis') as HTMLSelectElement)?.value === 'private'
          ? 'private'
          : 'public';
      this.socket.emit('room:create', { playerName: this.playerName, maxPlayers, visibility }, (res: any) => {
        if (!res?.ok) return this.showError(res?.error || 'Could not create room.');
        this.saveSession(res.roomCode, res.playerId, res.sessionToken);
      });
    };

    byId('mm-create')?.addEventListener('click', () => createCampfire(false));
    byId('mm-light-campfire')?.addEventListener('click', () => createCampfire(true));

    // Side Playtest Dock: TEST GAME (Campfire Lobby with 3 Bot Companions) & QUICK START (Instant live board)
    byId('mm-solo-lobby')?.addEventListener('click', () => {
      this.audio.unlock();
      this.playerName = (byId('mm-name') as HTMLInputElement)?.value.trim() || '';
      this.socket.emit(
        'room:create',
        { playerName: this.playerName, maxPlayers: 4, visibility: 'private', withBots: true, autoStart: false },
        (res: any) => {
          if (!res?.ok) return this.showError(res?.error || 'Could not start solo lobby.');
          this.saveSession(res.roomCode, res.playerId, res.sessionToken);
        }
      );
    });

    byId('mm-quick-start')?.addEventListener('click', () => {
      this.audio.unlock();
      this.playerName = (byId('mm-name') as HTMLInputElement)?.value.trim() || '';
      this.socket.emit(
        'room:create',
        { playerName: this.playerName, maxPlayers: 4, visibility: 'private', withBots: true, autoStart: true },
        (res: any) => {
          if (!res?.ok) return this.showError(res?.error || 'Could not start solo game.');
          this.saveSession(res.roomCode, res.playerId, res.sessionToken);
        }
      );
    });

    byId('mm-join')?.addEventListener('click', () => {
      this.audio.unlock();
      this.playerName = (byId('mm-name') as HTMLInputElement)?.value.trim() || '';
      const code = (byId('mm-code') as HTMLInputElement)?.value.trim().toUpperCase();
      if (!code) return this.showError('Enter a room code to join.');
      this.joinRoom(code);
    });

    byId('mm-refresh')?.addEventListener('click', async () => {
      const r = await fetch('/api/rooms').then((x) => x.json());
      this.publicRooms = r.rooms ?? [];
      this.render();
    });

    this.overlay.querySelectorAll<HTMLElement>('[data-join-code]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.audio.unlock();
        this.playerName = (byId('mm-name') as HTMLInputElement)?.value.trim() || '';
        this.joinRoom(btn.dataset.joinCode!);
      });
    });

    // Lobby controls
    this.overlay.querySelectorAll<HTMLElement>('[data-pick-char]').forEach((card) => {
      card.addEventListener('click', () => {
        this.audio.unlock();
        this.audio.playSfx('click');
        this.socket.emit('lobby:select_character', { characterId: card.dataset.pickChar }, (res: any) => {
          if (!res?.ok && res?.error) this.showError(res.error);
        });
      });
    });

    byId('lobby-ready')?.addEventListener('click', () => {
      this.audio.unlock();
      const me = this.lobby?.players.find((p) => p.id === this.playerId);
      this.socket.emit('lobby:set_ready', { ready: !me?.ready }, (res: any) => {
        if (!res?.ok && res?.error) this.showError(res.error);
      });
    });

    byId('lobby-add-bot')?.addEventListener('click', () => {
      this.socket.emit('lobby:add_bot', {}, (res: any) => {
        if (!res?.ok && res?.error) this.showError(res.error);
      });
    });

    byId('lobby-rem-bot')?.addEventListener('click', () => {
      this.socket.emit('lobby:remove_bot', {}, (res: any) => {
        if (!res?.ok && res?.error) this.showError(res.error);
      });
    });

    byId('lobby-toggle-chat')?.addEventListener('click', () => {
      this.lobbyChatOpen = !this.lobbyChatOpen;
      this.render();
    });

    byId('lobby-close-chat')?.addEventListener('click', () => {
      this.lobbyChatOpen = false;
      this.render();
    });

    // Chat
    const sendChat = () => {
      const inp = byId('chat-input') as HTMLInputElement | null;
      if (!inp || !inp.value.trim()) return;
      this.socket.emit('chat:send', { text: inp.value.trim() });
      inp.value = '';
    };
    byId('chat-send')?.addEventListener('click', sendChat);
    byId('chat-input')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') sendChat();
    });

    // Turn Order portrait clicks
    this.overlay.querySelectorAll<HTMLElement>('[data-inspect-player]').forEach((slot) => {
      slot.addEventListener('click', () => {
        this.inspectedPlayerId = slot.dataset.inspectPlayer!;
        this.render();
      });
    });

    // Single Corner Menu Icon & Popover
    byId('toggle-corner-menu')?.addEventListener('click', () => {
      this.cornerMenuOpen = !this.cornerMenuOpen;
      this.actRadialOpen = false;
      this.render();
    });
    byId('menu-overview')?.addEventListener('click', () => {
      this.cornerMenuOpen = false;
      this.drawer = this.drawer === 'overview' ? null : 'overview';
      this.render();
    });
    byId('menu-chat')?.addEventListener('click', () => {
      this.cornerMenuOpen = false;
      this.drawer = this.drawer === 'chat' ? null : 'chat';
      this.render();
    });
    byId('menu-recenter')?.addEventListener('click', () => {
      this.cornerMenuOpen = false;
      this.boardScene?.recenterOnActive();
      this.render();
    });
    byId('menu-chronicles')?.addEventListener('click', () => {
      this.cornerMenuOpen = false;
      void this.openChronicles();
    });
    byId('menu-howto')?.addEventListener('click', () => {
      this.cornerMenuOpen = false;
      this.showHowToPlay = true;
      this.render();
    });
    byId('menu-traitor')?.addEventListener('click', () => {
      this.cornerMenuOpen = false;
      this.drawer = this.drawer === 'traitor' ? null : 'traitor';
      this.render();
    });
    byId('menu-settings')?.addEventListener('click', () => {
      this.cornerMenuOpen = false;
      this.showSettings = true;
      this.render();
    });

    // Chat / Event Log subtabs
    byId('chat-tab-chat')?.addEventListener('click', () => {
      this.chatSubTab = 'chat';
      this.render();
    });
    byId('chat-tab-log')?.addEventListener('click', () => {
      this.chatSubTab = 'log';
      this.render();
    });

    // Game HUD 3 Core Actions & ACT Radial Menu
    byId('act-move')?.addEventListener('click', () => {
      this.actRadialOpen = false;
      this.toolMode = { kind: 'move' };
      this.syncBoard();
      this.render();
    });
    byId('act-radial-toggle')?.addEventListener('click', () => {
      this.actRadialOpen = !this.actRadialOpen;
      this.cornerMenuOpen = false;
      this.render();
    });
    byId('act-sig')?.addEventListener('click', () => {
      this.actRadialOpen = false;
      this.activateSignature();
    });
    byId('act-draw')?.addEventListener('click', () => {
      this.actRadialOpen = false;
      this.sendIntent({ type: 'draw' });
    });
    byId('act-explore')?.addEventListener('click', () => {
      this.actRadialOpen = false;
      this.toolMode = { kind: 'explore' };
      this.syncBoard();
      this.render();
    });
    byId('act-reroll')?.addEventListener('click', () => {
      this.actRadialOpen = false;
      this.sendIntent({ type: 'explore_reroll' });
    });
    byId('act-build')?.addEventListener('click', () => {
      this.actRadialOpen = false;
      this.drawer = this.drawer === 'build' ? null : 'build';
      this.render();
    });
    byId('act-attack')?.addEventListener('click', () => {
      this.actRadialOpen = false;
      this.toolMode = { kind: 'attack' };
      this.syncBoard();
      this.render();
    });
    byId('act-crystal')?.addEventListener('click', () => {
      this.actRadialOpen = false;
      this.sendIntent({ type: 'harvest_crystal' });
    });
    byId('act-end')?.addEventListener('click', () => {
      this.actRadialOpen = false;
      this.cornerMenuOpen = false;
      this.sendIntent({ type: 'end_turn' });
    });

    // Drawers
    byId('toggle-overview')?.addEventListener('click', () => {
      this.drawer = this.drawer === 'overview' ? null : 'overview';
      this.render();
    });
    byId('btn-boss-overview')?.addEventListener('click', () => {
      this.cornerMenuOpen = false;
      this.drawer = this.drawer === 'overview' ? null : 'overview';
      this.render();
    });
    byId('toggle-chat')?.addEventListener('click', () => {
      this.drawer = this.drawer === 'chat' ? null : 'chat';
      this.render();
    });
    byId('toggle-traitor')?.addEventListener('click', () => {
      this.drawer = this.drawer === 'traitor' ? null : 'traitor';
      this.render();
    });
    byId('toggle-items')?.addEventListener('click', () => {
      this.actRadialOpen = false;
      this.drawer = this.drawer === 'items' ? null : 'items';
      this.render();
    });
    byId('toggle-location')?.addEventListener('click', () => {
      this.actRadialOpen = false;
      this.drawer = this.drawer === 'location' ? null : 'location';
      this.render();
    });
    byId('toggle-trade')?.addEventListener('click', () => {
      this.actRadialOpen = false;
      this.drawer = this.drawer === 'trade' ? null : 'trade';
      this.render();
    });
    this.overlay.querySelectorAll('[data-close-drawer]').forEach((b) => {
      b.addEventListener('click', () => {
        this.drawer = null;
        this.render();
      });
    });

    // Build / Item / Location / Trade / Traitor buttons
    this.overlay.querySelectorAll<HTMLElement>('[data-select-build]').forEach((b) => {
      b.addEventListener('click', () => {
        this.toolMode = { kind: 'build', buildingId: b.dataset.selectBuild! };
        this.drawer = null;
        this.syncBoard();
        this.render();
      });
    });
    this.overlay.querySelectorAll<HTMLElement>('[data-use-weapon]').forEach((b) => {
      b.addEventListener('click', () => {
        this.toolMode = { kind: 'attack', itemInstanceId: b.dataset.useWeapon! };
        this.drawer = null;
        this.syncBoard();
        this.render();
      });
    });
    this.overlay.querySelectorAll<HTMLElement>('[data-use-item]').forEach((b) => {
      b.addEventListener('click', () => {
        this.sendIntent({ type: 'use_item', itemInstanceId: b.dataset.useItem! });
      });
    });
    this.overlay.querySelectorAll<HTMLElement>('[data-camp-upgrade]').forEach((b) => {
      b.addEventListener('click', () => {
        this.sendIntent({ type: 'campsite_upgrade', upgradeId: b.dataset.campUpgrade! });
      });
    });
    this.overlay.querySelectorAll<HTMLElement>('[data-market-buy]').forEach((b) => {
      b.addEventListener('click', () => {
        this.sendIntent({ type: 'visit_location', marketBuyId: b.dataset.marketBuy! });
      });
    });
    byId('act-visit-loc')?.addEventListener('click', () => this.sendIntent({ type: 'visit_location' }));

    this.overlay.querySelectorAll<HTMLElement>('[data-trade-arc]').forEach((b) => {
      b.addEventListener('click', () => {
        this.sendIntent({ type: 'trade_offer', toPlayerId: b.dataset.tradeArc!, arcs: 1 });
      });
    });
    this.overlay.querySelectorAll<HTMLElement>('[data-unmask]').forEach((b) => {
      b.addEventListener('click', () => {
        this.sendIntent({ type: 'unmask', targetPlayerId: b.dataset.unmask! });
      });
    });
    this.overlay.querySelectorAll<HTMLElement>('[data-trade-accept]').forEach((b) => {
      b.addEventListener('click', () => {
        this.sendIntent({ type: 'trade_accept', tradeId: b.dataset.tradeAccept! });
      });
    });
    this.overlay.querySelectorAll<HTMLElement>('[data-trade-decline]').forEach((b) => {
      b.addEventListener('click', () => {
        this.sendIntent({ type: 'trade_decline', tradeId: b.dataset.tradeDecline! });
      });
    });

    byId('tr-use-stealth')?.addEventListener('click', () => this.sendIntent({ type: 'traitor_ability' }));
    byId('tr-use-sabotage')?.addEventListener('click', () => {
      this.toolMode = { kind: 'sabotage' };
      this.drawer = null;
      this.syncBoard();
      this.render();
    });
    this.overlay.querySelectorAll<HTMLElement>('[data-tr-target]').forEach((b) => {
      b.addEventListener('click', () => {
        this.sendIntent({ type: 'traitor_ability', targetPlayerId: b.dataset.trTarget! });
      });
    });

    // Top-right quick icon buttons (all have hover labels)
    byId('top-btn-items')?.addEventListener('click', () => {
      this.cornerMenuOpen = false;
      this.drawer = this.drawer === 'items' ? null : 'items';
      this.render();
    });
    byId('top-btn-build')?.addEventListener('click', () => {
      this.cornerMenuOpen = false;
      this.drawer = this.drawer === 'build' ? null : 'build';
      this.render();
    });
    byId('top-btn-market')?.addEventListener('click', () => {
      this.cornerMenuOpen = false;
      this.showMarket = !this.showMarket;
      this.render();
    });
    byId('menu-market')?.addEventListener('click', () => {
      this.cornerMenuOpen = false;
      this.showMarket = true;
      this.render();
    });
    byId('close-market')?.addEventListener('click', () => {
      this.showMarket = false;
      this.render();
    });
    this.overlay.querySelectorAll<HTMLElement>('[data-market-preview]').forEach((card) => {
      card.addEventListener('mouseenter', () => {
        const id = card.dataset.marketPreview!;
        if (this.hoveredMarketId !== id) {
          this.hoveredMarketId = id;
          // Update preview pane cleanly without scrolling the market list back to top
          const stock = this.gameView?.marketStock.find((s) => s.id === id);
          const pane = this.overlay.querySelector('.market-preview-pane');
          if (stock && pane && this.gameView) {
            const info = this.resolveMarketEntry(stock);
            const self = this.getSelf();
            const arcs = self?.arcs ?? 0;
            const selfTile = self ? this.gameView.tiles.find((t) => t.x === self.position.x && t.y === self.position.y) : undefined;
            const atMarket = selfTile?.locationId === 'market';
            const canAfford = arcs >= stock.price;
            pane.innerHTML = `
              <div class="market-preview-art"><img src="${info.art}" alt="${this.esc(info.name)}" /></div>
              <h3 style="font-size:17px">${this.esc(info.name)}</h3>
              <div class="row" style="justify-content:space-between;font-size:12px;color:#b5bccf">
                <span style="text-transform:uppercase;letter-spacing:0.08em;color:#f2c96b">${this.esc(info.rarity)} ${this.esc(stock.kind)}</span>
                <span>${this.esc(info.tag)}</span>
              </div>
              <div class="card-stat-bar" style="border-radius:4px;border:1px solid rgba(212,160,74,0.35)">${info.statsHtml}</div>
              <p style="margin:4px 0;font-size:13.5px;line-height:1.5;color:#efe6d2">${this.esc(info.desc)}</p>
              <div class="spacer"></div>
              <div class="row" style="justify-content:space-between;padding-top:8px;border-top:1px solid rgba(212,160,74,0.35)">
                <span class="market-price ${canAfford ? '' : 'too-expensive'}" style="font-size:16px">${COIN_ICON_SVG}<span>${stock.price}</span></span>
                <button data-market-buy="${stock.id}" class="btn-ornate btn-ornate-secondary btn-ornate-compact" ${!canAfford || !atMarket ? 'disabled' : ''}>BUY</button>
              </div>`;
            pane.querySelector<HTMLElement>('[data-market-buy]')?.addEventListener('click', () => {
              this.sendIntent({ type: 'visit_location', marketBuyId: stock.id });
            });
          }
        }
      });
    });
    byId('top-btn-chat')?.addEventListener('click', () => {
      this.cornerMenuOpen = false;
      this.drawer = this.drawer === 'chat' ? null : 'chat';
      this.render();
    });
    byId('top-btn-settings')?.addEventListener('click', () => {
      this.cornerMenuOpen = false;
      this.showSettings = !this.showSettings;
      this.render();
    });

    // Selected Card Confirm / Cancel Buttons (Addendum B)
    byId('card-cancel-play')?.addEventListener('click', () => {
      this.toolMode = { kind: 'move' };
      this.syncBoard();
      this.render();
    });
    byId('card-confirm-play')?.addEventListener('click', () => {
      if (this.toolMode.kind !== 'card') return;
      const { cardInstanceId, cardId } = this.toolMode;
      const self = this.getSelf();
      if (!self || !this.gameView) return;
      const def = this.content?.cards.find((c) => c.id === cardId);
      const kind = String(def?.effect?.kind ?? '');
      // Non-targeted or self-targeted cards play immediately on the active character;
      // targeted damage cards auto-target the closest valid monster/boss in range if user hits Confirm!
      if (['damage', 'multi_damage', 'stun_monster', 'root_monster', 'charge_attack'].includes(kind)) {
        const range = Number(def?.effect?.range ?? def?.effect?.moveRange ?? 2);
        const mob = this.gameView.monsters.find(
          (m) => Math.max(Math.abs(m.position.x - self.position.x), Math.abs(m.position.y - self.position.y)) <= range
        );
        if (mob) {
          this.playCardAtTile(cardInstanceId, cardId, mob.position.x, mob.position.y);
          return;
        }
        if (
          this.gameView.boss.spawned &&
          this.gameView.boss.position &&
          Math.max(Math.abs(this.gameView.boss.position.x - self.position.x), Math.abs(this.gameView.boss.position.y - self.position.y)) <= range
        ) {
          this.playCardAtTile(cardInstanceId, cardId, this.gameView.boss.position.x, this.gameView.boss.position.y);
          return;
        }
      }
      this.sendIntent({ type: 'play_card', cardInstanceId, target: { ...self.position }, targetPlayerId: self.id });
    });

    // Hand cards: clicking selects & previews without spending Arcs/Magic; clicking same card again deselects!
    this.overlay.querySelectorAll<HTMLElement>('[data-card-instance]').forEach((el) => {
      const instanceId = el.dataset.cardInstance!;
      const cardId = el.dataset.cardId!;
      el.addEventListener('dragstart', (e) => {
        e.dataTransfer?.setData('application/x-hollowhearth-card', JSON.stringify({ instanceId, cardId }));
      });
      el.addEventListener('click', () => {
        if (this.toolMode.kind === 'card' && this.toolMode.cardInstanceId === instanceId) {
          // Clicking same card again deselects cleanly
          this.toolMode = { kind: 'move' };
        } else {
          this.toolMode = { kind: 'card', cardInstanceId: instanceId, cardId };
        }
        this.actRadialOpen = false;
        this.syncBoard();
        this.render();
      });
    });

    // Victory buttons
    byId('btn-rematch')?.addEventListener('click', () => {
      this.stopVictoryTimer();
      this.socket.emit('room:rematch', {});
    });
    byId('btn-return-lobby')?.addEventListener('click', () => {
      this.stopVictoryTimer();
      this.socket.emit('room:return_to_lobby', {});
    });

    // Modals
    byId('btn-settings')?.addEventListener('click', () => {
      this.showSettings = true;
      this.render();
    });
    byId('close-settings')?.addEventListener('click', () => {
      this.showSettings = false;
      this.render();
    });
    byId('btn-chronicles')?.addEventListener('click', () => {
      void this.openChronicles();
    });
    byId('close-chronicles')?.addEventListener('click', () => {
      this.showChronicles = false;
      this.render();
    });
    this.overlay.querySelectorAll<HTMLElement>('[data-chron-tab]').forEach((b) => {
      b.addEventListener('click', () => {
        this.chroniclesTab = b.dataset.chronTab as 'history' | 'careers' | 'codex' | 'balance';
        this.render();
      });
    });
    this.overlay.querySelectorAll<HTMLElement>('[data-replay-seed]').forEach((b) => {
      b.addEventListener('click', () => {
        const seed = b.dataset.replaySeed!;
        this.showChronicles = false;
        this.audio.unlock();
        this.socket.emit(
          'room:create',
          { playerName: this.playerName, maxPlayers: 4, visibility: 'private', withBots: true, autoStart: true, seed },
          (res: any) => {
            if (!res?.ok) return this.showError(res?.error || 'Could not launch replay seed.');
            this.saveSession(res.roomCode, res.playerId, res.sessionToken);
          }
        );
      });
    });

    byId('btn-howto')?.addEventListener('click', () => {
      this.showHowToPlay = true;
      this.render();
    });
    byId('close-howto')?.addEventListener('click', () => {
      this.showHowToPlay = false;
      this.render();
    });
    byId('close-inspect')?.addEventListener('click', () => {
      this.inspectedPlayerId = null;
      this.render();
    });

    // Settings inputs
    const updateSet = () => {
      this.settings = {
        soundVolume: Number((byId('set-sound') as HTMLInputElement)?.value ?? this.settings.soundVolume),
        musicVolume: Number((byId('set-music') as HTMLInputElement)?.value ?? this.settings.musicVolume),
        effectsVolume: Number((byId('set-sfx') as HTMLInputElement)?.value ?? this.settings.effectsVolume),
        textSize: ((byId('set-text') as HTMLSelectElement)?.value as UserSettings['textSize']) ?? this.settings.textSize,
        hoverSize: ((byId('set-hover') as HTMLSelectElement)?.value as UserSettings['hoverSize']) ?? this.settings.hoverSize,
        colorBlindMode: Boolean((byId('set-cb') as HTMLInputElement)?.checked),
        reduceMotion: Boolean((byId('set-reduce-motion') as HTMLInputElement)?.checked)
      };
      saveSettings(this.settings);
      this.audio.updateSettings(this.settings);
      this.syncBoard();
      this.render();
    };
    ['set-sound', 'set-music', 'set-sfx', 'set-text', 'set-hover', 'set-cb', 'set-reduce-motion'].forEach((id) => {
      byId(id)?.addEventListener('change', updateSet);
    });
  }

  private joinRoom(code: string): void {
    this.socket.emit('room:join', { roomCode: code, playerName: this.playerName }, (res: any) => {
      if (!res?.ok) return this.showError(res?.error || 'Could not join room.');
      this.saveSession(res.roomCode, res.playerId, res.sessionToken);
    });
  }

  private saveSession(roomCode: string, playerId: string, sessionToken: string): void {
    this.roomCode = roomCode;
    this.playerId = playerId;
    this.sessionToken = sessionToken;
    sessionStorage.setItem('hollowhearth.session', JSON.stringify({ roomCode, playerId, sessionToken }));
  }
}

new HollowhearthApp();
