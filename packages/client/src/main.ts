// M9: Hollowhearth Desktop Browser Client
// Strict two-font stone-carved UI, Campfire Lobby matching reference art, Solo Test side dock,
// detailed character portraits, zero em dashes, tabular numbers, and illustrated Phaser 3 board.

import './styles.css';
import Phaser from 'phaser';
import { io, type Socket } from 'socket.io-client';
import { HollowhearthBoardScene } from './boardScene';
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

  private socket: Socket;
  private content: ApiContent | null = null;
  private settings: UserSettings = loadSettings();
  private audio: AudioManager;
  private boardScene: HollowhearthBoardScene | null = null;
  private phaserGame: Phaser.Game | null = null;

  private screen: Screen = 'menu';
  private publicRooms: Array<{ code: string; name: string; playerCount: number; maxPlayers: number }> = [];
  private lobby: LobbyStatePayload | null = null;
  private gameView: ProjectedGameView | null = null;
  private chatMessages: ChatMsg[] = [];

  private playerId: string | null = null;
  private roomCode: string | null = null;
  private sessionToken: string | null = null;
  private playerName = 'Explorer';

  private drawer: DrawerTab = null;
  private lobbyChatOpen = false;
  private toolMode: ToolMode = { kind: 'move' };
  private showSettings = false;
  private showHowToPlay = false;
  private showChronicles = false;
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
      onMonsterClick: (monsterId, x, y) => this.handleBoardMonsterClick(monsterId, x, y),
      onBossClick: (x, y) => this.handleBoardBossClick(x, y),
      onPlayerClick: (pid) => {
        this.inspectedPlayerId = pid;
        this.render();
      },
      onHoverInfo: (info) => {
        this.hoverInfo = info;
        this.renderTooltip();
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
          const mob = this.gameView.monsters.find((m) => m.id === ev.data?.targetMonsterId);
          const dmg = ev.data?.damage as number | undefined;
          const weak = Boolean(ev.data?.weaknessHit);
          if (mob && dmg) {
            this.boardScene?.triggerMajorEffect('combat', mob.position, `-${dmg}${weak ? '!' : ''}`, weak ? '#ffe08a' : '#ff8a8a');
          }
          this.audio.playSfx('combat');
        } else if (ev.type === 'boss_damaged') {
          const dmg = ev.data?.damage as number | undefined;
          const weak = Boolean(ev.data?.weaknessHit);
          if (this.gameView.boss.position && dmg) {
            this.boardScene?.triggerMajorEffect('combat', this.gameView.boss.position, `-${dmg}${weak ? '!' : ''}`, '#ffe08a');
          }
          this.audio.playSfx('combat');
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
      this.boardScene.setData(this.content, this.gameView, this.toolMode, this.settings.colorBlindMode);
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
    const mode = this.toolMode;
    const self = this.getSelf();

    if (mode.kind === 'build') {
      this.sendIntent({ type: 'build', buildingId: mode.buildingId, target: { x, y } });
    } else if (mode.kind === 'signature') {
      this.sendIntent({ type: 'signature', target: { x, y } });
    } else if (mode.kind === 'card') {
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
    if (!this.hoverInfo) {
      tip?.remove();
      return;
    }
    if (!tip) {
      tip = document.createElement('div');
      tip.id = 'hh-tooltip';
      tip.className = 'tooltip-float';
      document.body.appendChild(tip);
    }
    tip.style.left = `${Math.min(window.innerWidth - 280, this.hoverInfo.clientX + 14)}px`;
    tip.style.top = `${Math.min(window.innerHeight - 130, this.hoverInfo.clientY + 14)}px`;
    tip.innerHTML = `<div class="carved-title" style="font-size:13px;margin-bottom:4px">${this.esc(this.hoverInfo.title)}</div>${this.hoverInfo.lines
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
      parts.push(this.renderMainMenu());
    } else if (this.screen === 'lobby' && this.lobby) {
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
  }

  private renderMainMenu(): string {
    const roomsHtml =
      this.publicRooms.length === 0
        ? `<div style="color:var(--text-muted);font-size:12.5px;padding-top:6px">No open public campfires yet. Light one above to begin.</div>`
        : this.publicRooms
            .map(
              (r) => `
            <div class="row" style="justify-content:space-between;padding:7px 10px;background:rgba(10,8,15,0.58);border:1px solid var(--border-gold-dim);border-radius:6px;margin-top:6px">
              <span><strong>${this.esc(r.name)}</strong> <span class="num" style="color:var(--gold-heading)">(${r.playerCount}/${r.maxPlayers})</span></span>
              <button data-join-code="${this.esc(r.code)}">JOIN</button>
            </div>`
            )
            .join('');

    return `
      <div class="campfire-stage" style="--fire-glow:0.34">
        <div class="campfire-vignette"></div>
        ${renderEmbersHtml()}

        <div class="menu-shell">
          <img class="hero-logo" src="/assets/logo.png" alt="Hollowhearth" />
          <p class="flavor-text" style="margin:0;text-align:center;font-size:17px">
            Gather by the embers. Chart the Hollow. Hunt the Titan.
          </p>

          <div class="stone-panel menu-box">
            <input id="mm-name" placeholder="Explorer Name" value="${this.esc(this.playerName)}" />
            <div class="row">
              <select id="mm-size" style="flex:1">
                <option value="4">4 Players (Traitor Possible)</option>
                <option value="3">3 Players (No Traitor)</option>
              </select>
              <select id="mm-vis" style="flex:1">
                <option value="public">Public Campfire</option>
                <option value="private">Private Invite</option>
              </select>
            </div>
            <button id="mm-create" class="primary">PLAY</button>

            <div class="row" style="margin-top:2px">
              <input id="mm-code" placeholder="Room Code" style="flex:1;text-transform:uppercase" />
              <button id="mm-join">JOIN</button>
            </div>

            <div style="margin-top:8px;padding-top:10px;border-top:1px solid var(--border-gold-dim)">
              <div class="row" style="justify-content:space-between">
                <h4 style="font-size:13px">Public Campfires</h4>
                <button id="mm-refresh" style="padding:5px 10px;font-size:11px">REFRESH</button>
              </div>
              ${roomsHtml}
            </div>

            <div class="row" style="margin-top:6px">
              <button id="btn-chronicles" style="flex:1">CHRONICLES</button>
              <button id="btn-howto" style="flex:1">GUIDE</button>
              <button id="btn-settings" style="flex:1">SETTINGS</button>
            </div>
          </div>
        </div>

        <aside class="stone-panel solo-side-dock">
          <div class="dock-badge">Solo Playtest</div>
          <h3 style="font-size:16px">Try Hollowhearth</h3>
          <p style="margin:0;font-size:12.5px;color:var(--text-muted)">
            Play right now with three automated companions around the campfire.
          </p>
          <button id="mm-solo-lobby" class="primary">TEST GAME</button>
          <button id="mm-quick-start">QUICK START</button>
        </aside>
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

  private getCardArtUrl(cardId: string, ownerCharId?: string): string {
    const map: Record<string, string> = {
      forage: '/assets/props/crystal_cluster.png',
      scout_ahead: '/assets/worlds/overgrown_terraces.jpg',
      quick_strike: '/assets/chars/seraphine_bladewind_card.jpg',
      mend: '/assets/props/loc_healing_shrine.png',
      fortify: '/assets/props/bld_barricade.png',
      torchlight: '/assets/campfire-bg.jpg',
      reroute: '/assets/worlds/boss_territory.jpg',
      grave_pact: '/assets/worlds/lava_depths.jpg',
      radiant_oath: '/assets/chars/aldric_goldvane_card.jpg',
      crusaders_charge: '/assets/chars/aldric_goldvane_card.jpg',
      shadow_veil: '/assets/chars/kestrel_ravenshade_card.jpg',
      hidden_pouch: '/assets/props/loc_market.png',
      flurry: '/assets/chars/seraphine_bladewind_card.jpg',
      feint: '/assets/chars/seraphine_bladewind_card.jpg',
      breath_of_stone: '/assets/chars/dorvan_stonefist_card.jpg',
      earthshaker: '/assets/chars/dorvan_stonefist_card.jpg',
      thornwall: '/assets/chars/brenna_emberleaf_card.jpg',
      ember_light: '/assets/chars/brenna_emberleaf_card.jpg',
      volley: '/assets/chars/corin_thornwood_card.jpg',
      snare_trap: '/assets/chars/corin_thornwood_card.jpg'
    };
    if (cardId.startsWith('spell_')) return '/assets/props/artifact_helm.png';
    return map[cardId] ?? (ownerCharId ? `/assets/chars/${ownerCharId}_card.jpg` : '/assets/props/artifact_helm.png');
  }

  private getCardStatBadges(cardDef: any, spellDef: any): string {
    if (spellDef) {
      return `<span>✧ ${spellDef.cost.magic}</span><span>◎ ${spellDef.range}</span>${spellDef.amount ? `<span>⚔ ${spellDef.amount}</span>` : ''}`;
    }
    if (!cardDef) return '<span>✦</span>';
    const eff = cardDef.effect ?? {};
    const out: string[] = [];
    if (eff.amount && ['damage', 'multi_damage', 'aoe_damage', 'charge_attack'].includes(String(eff.kind))) {
      out.push(`<span>⚔ ${eff.hits ? `${eff.hits}x${eff.amount}` : eff.amount}</span>`);
    }
    if (eff.amount && String(eff.kind).includes('heal')) {
      out.push(`<span>✚ ${eff.amount}</span>`);
    }
    if (eff.kind === 'gain_arcs') out.push(`<span>✦ +${eff.amount}</span>`);
    if (eff.kind === 'gain_magic' || eff.kind === 'sacrifice_for_magic') out.push(`<span>✧ +${eff.magicGain ?? eff.amount}</span>`);
    if (eff.range) out.push(`<span>◎ ${eff.range}</span>`);
    if (eff.durationRounds) out.push(`<span>⛨ ${eff.durationRounds}R</span>`);
    return out.length > 0 ? out.join('') : '<span>✦ ACTION</span>';
  }

  private renderGameHud(view: ProjectedGameView): string {
    const self = this.getSelf();
    const activePlayer = view.players.find((p) => p.id === view.activePlayerId);
    const isMyTurn = view.activePlayerId === view.viewerId && !self?.eliminated && view.phase === 'active';
    const selfChar = this.content?.characters.find((c) => c.id === self?.characterId);
    const bossPct = Math.round((view.boss.health / Math.max(1, view.boss.maxHealth)) * 100);

    // Ornate Gloomhaven-style fanned cards: Signature Card + Hand Cards
    const totalFanCount = (self?.hand.length ?? 0) + (selfChar ? 1 : 0);
    const renderFanTransform = (idx: number) => {
      const mid = (totalFanCount - 1) / 2;
      const offset = idx - mid;
      const rot = (offset * 3.4).toFixed(1);
      const y = (Math.abs(offset) * Math.abs(offset) * 3.2).toFixed(1);
      return `--fan-rot:${rot}deg;--fan-y:${y}px`;
    };

    const sigCardHtml = selfChar
      ? `
        <div id="act-sig"
             class="ornate-card sig-card ${this.toolMode.kind === 'signature' ? 'selected-card' : ''} ${!isMyTurn || self?.usedSignatureThisTurn ? 'disabled-card' : ''}"
             style="${renderFanTransform(0)}"
             title="Signature Action">
          <div class="card-cost-gem gold-gem"><span>★</span></div>
          <div class="ornate-card-inner">
            <div class="card-art-window">
              <img src="/assets/chars/${selfChar.id}_card.jpg" alt="${this.esc(selfChar.signatureAction.name)}" />
            </div>
            <div class="card-title-ribbon">${this.esc(selfChar.signatureAction.name)}</div>
            <div class="card-stat-bar">
              <span>SIGNATURE</span>
              ${selfChar.signatureAction.amount ? `<span>⚔ ${selfChar.signatureAction.amount}</span>` : ''}
              ${selfChar.signatureAction.range ? `<span>◎ ${selfChar.signatureAction.range}</span>` : ''}
            </div>
            <div class="card-parchment">${this.esc(selfChar.signatureAction.description)}</div>
          </div>
          <div class="card-bottom-medallion">↻</div>
        </div>`
      : '';

    const handCards = (self?.hand ?? [])
      .map((inst, idx) => {
        const cardDef = this.content?.cards.find((c) => c.id === inst.cardId);
        const spellDef = this.content?.spells.find((s) => s.cardId === inst.cardId);
        const title = cardDef?.name ?? spellDef?.name ?? inst.cardId;
        const desc = cardDef?.description ?? spellDef?.description ?? '';
        const costNum = spellDef ? spellDef.cost.magic : (cardDef?.arcCost ?? 0);
        const isSelected = this.toolMode.kind === 'card' && this.toolMode.cardInstanceId === inst.instanceId;
        const artUrl = this.getCardArtUrl(inst.cardId, self?.characterId);
        return `
          <div class="ornate-card ${isSelected ? 'selected-card' : ''} ${!isMyTurn ? 'disabled-card' : ''}"
               draggable="true"
               data-card-instance="${inst.instanceId}"
               data-card-id="${inst.cardId}"
               style="${renderFanTransform(idx + 1)}">
            <div class="card-cost-gem ${inst.kind === 'spell' ? '' : 'gold-gem'}"><span>${costNum}</span></div>
            <div class="ornate-card-inner">
              <div class="card-art-window">
                <img src="${artUrl}" alt="${this.esc(title)}" />
              </div>
              <div class="card-title-ribbon">${this.esc(title)}</div>
              <div class="card-stat-bar">${this.getCardStatBadges(cardDef, spellDef)}</div>
              <div class="card-parchment">${this.esc(desc)}</div>
            </div>
            <div class="card-bottom-medallion">${inst.reusable ? '↻' : '✦'}</div>
          </div>`;
      })
      .join('');

    return `
      ${self?.traitorBorderTint ? '<div class="traitor-tint-frame"></div>' : ''}

      <div class="hud-top">
        <!-- Super small & simple Turn Pill -->
        <div class="stone-panel mini-turn-pill">
          ${
            activePlayer
              ? `<img class="mini-turn-avatar" src="/assets/chars/${activePlayer.characterId}_card.jpg" alt="${this.esc(activePlayer.name)}" />`
              : ''
          }
          <div>
            <div style="font-size:12.5px;font-weight:700;color:${isMyTurn ? '#ffe294' : 'var(--text-body)'};line-height:1.15">
              ${isMyTurn ? 'Your Turn' : this.esc(activePlayer?.name ?? 'Waiting')}
            </div>
            <div class="num" style="font-size:11px;color:var(--text-muted)">
              R${view.round} | <span style="color:${view.timers.turnSecondsRemaining <= 10 ? '#ff7b7b' : '#ffe294'}">${Math.ceil(view.timers.turnSecondsRemaining)}s</span>${view.timers.paused ? ' PAUSED' : ''}
            </div>
          </div>
        </div>

        <!-- Compact Resources + Discreet Icon Controls -->
        <div class="row" style="gap:8px;pointer-events:auto">
          <div class="stone-panel resource-strip">
            <span class="res-item" title="Health">
              <span style="color:#f06565">♥</span>
              <span class="num">${self?.health ?? 0}/${self?.maxHealth ?? 10}</span>
            </span>
            <span class="res-item" title="Arcs">
              <img src="/assets/props/crystal_cluster.png" alt="Arcs" style="width:18px;height:18px;object-fit:contain" />
              <span class="num" style="color:#ffd166">${self?.arcs ?? 0}</span>
            </span>
            <span class="res-item" title="Magic">
              <span style="color:#74c2f7">✧</span>
              <span class="num" style="color:#74c2f7">${self?.magic ?? 0}/${self?.maxMagic ?? 10}</span>
            </span>
            ${
              self?.isWizard
                ? `<span class="res-item" title="Spells"><span style="color:#d8b4fe">★</span><span class="num" style="color:#d8b4fe">${self.spellCount ?? 0}</span></span>`
                : ''
            }
          </div>

          <div class="boss-mini-ring" style="--hp-pct:${bossPct}%" id="btn-boss-overview" title="Hunter Overview (${this.esc(view.boss.name)})">
            <div class="boss-mini-inner">
              <img src="/assets/boss_card.jpg" alt="Boss" />
              <span class="num">${view.boss.spawned ? view.boss.health : 'R10'}</span>
            </div>
          </div>

          <button id="toggle-items" class="icon-btn" title="Items">🎒</button>
          <button id="act-build" class="icon-btn ${this.drawer === 'build' ? 'active-tool' : ''}" title="Build">⚒</button>
          <button id="toggle-chat" class="icon-btn" title="Chat">💬</button>
          ${self?.isTraitor ? `<button id="toggle-traitor" class="icon-btn danger" title="Traitor">☠</button>` : ''}
          <button id="btn-settings" class="icon-btn" title="Settings">⚙</button>
        </div>
      </div>

      ${this.renderDrawer(view, self)}

      <div class="hud-bottom">
        ${
          self?.eliminated
            ? `<div class="stone-panel" style="padding:10px 20px;margin-bottom:16px;color:#fca5a5;font-weight:700">Eliminated: Spectating Expedition</div>`
            : `
              <div class="side-pile">
                <button id="act-draw" class="deck-stack-btn" ${!isMyTurn || self?.usedGeneralThisTurn ? 'disabled' : ''} title="Draw 1 Card">
                  <span style="font-size:18px;color:var(--gold-bright)">✦</span>
                  <span style="font-size:10px">DRAW</span>
                  <span class="num" style="font-size:11px;color:var(--text-muted)">${self?.deckCount ?? 0}</span>
                </button>
              </div>

              <div class="card-fan">
                ${sigCardHtml}
                ${handCards}
              </div>

              <div class="side-pile">
                ${
                  view.pendingExplore && !view.pendingExplore.rerolled
                    ? `<button id="act-reroll">REROLL</button>`
                    : ''
                }
                <button id="act-end" class="primary" style="padding:14px 18px" ${!isMyTurn ? 'disabled' : ''}>END TURN</button>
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
      return `
        <div class="stone-panel side-drawer">
          <div class="row" style="justify-content:space-between;margin-bottom:10px">
            <h3>Party Chat</h3>
            <button data-close-drawer>CLOSE</button>
          </div>
          <div class="chat-list">${msgs}</div>
          <div class="row">
            <input id="chat-input" placeholder="Message party..." style="flex:1" />
            <button id="chat-send">SEND</button>
          </div>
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
                  <strong style="color:#ffd1d1">${this.esc(ab.name)} (<span class="num">${ab.arcCost}A</span>)</strong>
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
      const list = (this.content?.buildings ?? [])
        .map(
          (b) => `
          <div style="padding:9px;border:1px solid var(--border-gold-dim);border-radius:8px;margin-bottom:8px;background:rgba(10,8,15,0.45)">
            <div class="row" style="justify-content:space-between">
              <strong style="color:var(--gold-bright)">${this.esc(b.name)}</strong>
              <span class="card-cost num">${b.cost.arcs}A</span>
            </div>
            <div style="font-size:11.5px;color:var(--text-muted)">${b.biome ? `Biome: ${b.biome.replace(/_/g, ' ')}` : 'Any Biome'}</div>
            <div style="font-size:12px;margin:4px 0">Stage 1: ${this.esc(b.stages[0].description)}</div>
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
                       <strong style="color:var(--gold-bright)">${this.esc(u.name)}</strong> (<span class="num">${u.cost.arcs}A</span>)
                       <div style="font-size:12px;color:var(--text-muted);margin:3px 0">${this.esc(u.description)}</div>
                       <button data-camp-upgrade="${u.id}" ${owned ? 'disabled' : ''}>${owned ? 'BUILT' : 'UPGRADE'}</button>
                     </div>`;
                   })
                   .join('')}`
              : tile?.locationId === 'market'
                ? view.marketStock
                    .map(
                      (s) => `<div class="row" style="justify-content:space-between;margin-bottom:8px">
                        <span>${this.esc(s.refId.replace(/_/g, ' '))} (<span class="num">${s.price}A</span>)</span>
                        <button data-market-buy="${s.id}">BUY</button>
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
                      <span class="num">${t.arcs}A, ${t.cardInstanceIds.length} card(s)</span>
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
    const headline =
      sum.outcome === 'explorers_win'
        ? 'Victory For The Explorers'
        : sum.outcome === 'traitor_win'
          ? 'The Traitor Claims The Hollow'
          : 'The Hollow Consumed The Party';

    if (this.victoryPhase === 'scene') {
      return `
        <div class="modal-backdrop">
          <div class="stone-panel modal-box" style="text-align:center">
            <img src="/assets/logo.png" alt="Hollowhearth" style="width:280px;margin-bottom:8px" />
            <h1 style="font-size:30px">${headline}</h1>
            <p class="flavor-text" style="margin-top:10px">${this.esc(sum.outcomeReason ?? '')}</p>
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
        <div class="stone-panel modal-box" style="width:min(780px,95vw)">
          <div class="row" style="gap:14px;margin-bottom:8px">
            <img src="/assets/props/artifact_helm.png" alt="Crest" style="width:48px;height:56px;object-fit:contain" />
            <div>
              <h2>${headline}</h2>
              <p class="flavor-text" style="margin:4px 0 0">${this.esc(sum.outcomeReason ?? '')} Survived <span class="num">${sum.roundsPlayed}</span> rounds.</p>
            </div>
          </div>
          <table class="summary-table">
            <thead>
              <tr><th>Explorer</th><th>Dealt</th><th>Taken</th><th>Built</th><th>Arcs</th><th>Cards</th><th>Items</th><th>Turns</th></tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
          <div class="row" style="justify-content:flex-end;margin-top:16px">
            <button id="btn-return-lobby">CAMPFIRE (<span class="num">${this.victoryReturnCountdown}s</span>)</button>
            <button id="btn-rematch" class="primary">REMATCH</button>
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
            <li><strong style="color:var(--gold-heading)">Goal:</strong> Gather 3 or 4 explorers, push outward block by block, build defenses, and slay the Boss Titan.</li>
            <li><strong style="color:var(--gold-heading)">Your Turn:</strong> Move freely across explored tiles, then perform 1 Signature Action and 1 General Action (Draw, Explore, Build, or Attack) in any order within 45 seconds.</li>
            <li><strong style="color:var(--gold-heading)">Drag Cards:</strong> Drag cards from your bottom hand directly onto tiles or monsters on the isometric board.</li>
            <li><strong style="color:var(--gold-heading)">Boss Awakening:</strong> The Boss spawns on Round 10, or immediately when any explorer enters the Boss Territory. At half health it transforms and shifts weakness.</li>
            <li><strong style="color:var(--gold-heading)">Wizard Path:</strong> Hold the Arcane Tome and visit a Scriptorium to unlock seven spells.</li>
            <li><strong style="color:var(--gold-heading)">Hidden Traitor:</strong> In 4-player games, one explorer may secretly be a Traitor. Stand on the same tile and use Unmask if you suspect betrayal.</li>
          </ul>
        </div>
      </div>`;
  }

  private wireDomEvents(): void {
    const byId = (id: string) => document.getElementById(id);

    // Main Menu
    byId('mm-create')?.addEventListener('click', () => {
      this.audio.unlock();
      this.playerName = (byId('mm-name') as HTMLInputElement)?.value.trim() || 'Explorer';
      const maxPlayers = Number((byId('mm-size') as HTMLSelectElement)?.value) === 3 ? 3 : 4;
      const visibility = (byId('mm-vis') as HTMLSelectElement)?.value === 'private' ? 'private' : 'public';
      this.socket.emit('room:create', { playerName: this.playerName, maxPlayers, visibility }, (res: any) => {
        if (!res?.ok) return this.showError(res?.error || 'Could not create room.');
        this.saveSession(res.roomCode, res.playerId, res.sessionToken);
      });
    });

    // Side Playtest Dock: TEST GAME (Campfire Lobby with 3 Bot Companions) & QUICK START (Instant live board)
    byId('mm-solo-lobby')?.addEventListener('click', () => {
      this.audio.unlock();
      this.playerName = (byId('mm-name') as HTMLInputElement)?.value.trim() || 'Explorer';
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
      this.playerName = (byId('mm-name') as HTMLInputElement)?.value.trim() || 'Explorer';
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
      this.playerName = (byId('mm-name') as HTMLInputElement)?.value.trim() || 'Explorer';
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
        this.playerName = (byId('mm-name') as HTMLInputElement)?.value.trim() || 'Explorer';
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

    // Game HUD actions
    byId('act-move')?.addEventListener('click', () => {
      this.toolMode = { kind: 'move' };
      this.syncBoard();
      this.render();
    });
    byId('act-sig')?.addEventListener('click', () => this.activateSignature());
    byId('act-draw')?.addEventListener('click', () => this.sendIntent({ type: 'draw' }));
    byId('act-explore')?.addEventListener('click', () => {
      this.toolMode = { kind: 'explore' };
      this.syncBoard();
      this.render();
    });
    byId('act-reroll')?.addEventListener('click', () => this.sendIntent({ type: 'explore_reroll' }));
    byId('act-build')?.addEventListener('click', () => {
      this.drawer = this.drawer === 'build' ? null : 'build';
      this.render();
    });
    byId('act-attack')?.addEventListener('click', () => {
      this.toolMode = { kind: 'attack' };
      this.syncBoard();
      this.render();
    });
    byId('act-crystal')?.addEventListener('click', () => this.sendIntent({ type: 'harvest_crystal' }));
    byId('act-end')?.addEventListener('click', () => this.sendIntent({ type: 'end_turn' }));

    // Drawers
    byId('toggle-overview')?.addEventListener('click', () => {
      this.drawer = this.drawer === 'overview' ? null : 'overview';
      this.render();
    });
    byId('btn-boss-overview')?.addEventListener('click', () => {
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
      this.drawer = this.drawer === 'items' ? null : 'items';
      this.render();
    });
    byId('toggle-location')?.addEventListener('click', () => {
      this.drawer = this.drawer === 'location' ? null : 'location';
      this.render();
    });
    byId('toggle-trade')?.addEventListener('click', () => {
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

    // Hand cards (click to select OR drag onto isometric map)
    this.overlay.querySelectorAll<HTMLElement>('[data-card-instance]').forEach((el) => {
      const instanceId = el.dataset.cardInstance!;
      const cardId = el.dataset.cardId!;
      el.addEventListener('dragstart', (e) => {
        e.dataTransfer?.setData('application/x-hollowhearth-card', JSON.stringify({ instanceId, cardId }));
      });
      el.addEventListener('click', () => {
        const def = this.content?.cards.find((c) => c.id === cardId);
        if (
          def &&
          ['gain_arcs', 'heal_self', 'heal_tile_allies', 'reveal_dangerous', 'sacrifice_for_magic', 'gain_magic', 'stealth_self', 'bonus_item_slot', 'aoe_damage'].includes(
            String(def.effect.kind)
          )
        ) {
          this.sendIntent({ type: 'play_card', cardInstanceId: instanceId });
        } else {
          this.toolMode = { kind: 'card', cardInstanceId: instanceId, cardId };
          this.syncBoard();
          this.render();
        }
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
        colorBlindMode: Boolean((byId('set-cb') as HTMLInputElement)?.checked)
      };
      saveSettings(this.settings);
      this.audio.updateSettings(this.settings);
      this.syncBoard();
      this.render();
    };
    ['set-sound', 'set-music', 'set-sfx', 'set-text', 'set-hover', 'set-cb'].forEach((id) => {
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
