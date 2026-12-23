// M9: Hollowhearth Desktop Browser Client (Main Menu, Campfire Lobby, Phaser 3 Board, HUD, Modals).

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
  private toolMode: ToolMode = { kind: 'move' };
  private showSettings = false;
  private showHowToPlay = false;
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
      this.showError('Could not connect to Hollowhearth server. Start packages/server on port 3001.');
    }

    // Attempt reconnect if previous session exists in sessionStorage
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
        // ignore
      }
    }

    this.render();
  }

  private ensurePhaser(): void {
    if (this.phaserGame) return;
    this.boardScene = new HollowhearthBoardScene({
      onTileClick: (x, y) => this.handleBoardTileClick(x, y),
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

    this.socket.on('game:state', (payload: { status: string; view: ProjectedGameView; recentEvents?: any[] }) => {
      this.screen = 'game';
      this.ensurePhaser();
      const prevOutcome = this.gameView?.outcome ?? 'none';
      this.gameView = payload.view;

      // Music shift between exploration and boss fight (Section 22)
      this.audio.setMusicMood(this.gameView.boss.spawned ? 'boss' : 'exploration');

      // React to new events (SFX, screen shake/flash, unlocks, traitor cutscene)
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
        } else if (ev.type === 'combat_damage' || ev.type === 'boss_damaged') {
          this.audio.playSfx('combat');
        } else if (ev.type === 'block_explored') {
          this.audio.playSfx('explore');
        } else if (ev.type === 'building_placed' || ev.type === 'building_upgraded') {
          this.audio.playSfx('build');
        } else if (ev.type === 'traitor_discovered') {
          const traitorId = ev.data?.traitorId as string | undefined;
          const traitor = this.gameView.players.find((p) => p.id === traitorId);
          this.startTraitorCutscene(
            traitor?.name ?? 'The Traitor',
            String(ev.data?.revealScript ?? 'The traitor has been unmasked and transforms!')
          );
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
        // ignore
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
    }, 3600);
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
    // Quick, non-skippable cutscene (4 seconds) per Section 16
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

  private handleBoardTileClick(x: number, y: number): void {
    if (!this.gameView) return;
    this.audio.unlock();
    const mode = this.toolMode;

    if (mode.kind === 'move') {
      this.sendIntent({ type: 'move', target: { x, y } });
    } else if (mode.kind === 'explore') {
      this.sendIntent({ type: 'explore', target: { x, y } });
    } else if (mode.kind === 'build') {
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
    }
  }

  private handleBoardMonsterClick(monsterId: string, x: number, y: number): void {
    const mode = this.toolMode;
    this.boardScene?.triggerMajorEffect('combat', { x, y });
    if (mode.kind === 'attack') {
      this.sendIntent({ type: 'attack', targetMonsterId: monsterId, itemInstanceId: mode.itemInstanceId });
    } else if (mode.kind === 'signature') {
      this.sendIntent({ type: 'signature', targetMonsterId: monsterId, target: { x, y } });
    } else if (mode.kind === 'card') {
      this.playCardAtTile(mode.cardInstanceId, mode.cardId, x, y);
    } else if (mode.kind === 'spell') {
      this.sendIntent({ type: 'cast_spell', spellId: mode.spellId, targetMonsterId: monsterId, target: { x, y } });
    }
  }

  private handleBoardBossClick(x: number, y: number): void {
    const mode = this.toolMode;
    this.boardScene?.triggerMajorEffect('combat', { x, y });
    if (mode.kind === 'attack') {
      this.sendIntent({ type: 'attack', targetBoss: true, itemInstanceId: mode.itemInstanceId });
    } else if (mode.kind === 'signature') {
      this.sendIntent({ type: 'signature', targetBoss: true, target: { x, y } });
    } else if (mode.kind === 'card') {
      this.playCardAtTile(mode.cardInstanceId, mode.cardId, x, y);
    } else if (mode.kind === 'spell') {
      this.sendIntent({ type: 'cast_spell', spellId: mode.spellId, targetBoss: true, target: { x, y } });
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
    tip.style.left = `${Math.min(window.innerWidth - 270, this.hoverInfo.clientX + 14)}px`;
    tip.style.top = `${Math.min(window.innerHeight - 120, this.hoverInfo.clientY + 14)}px`;
    tip.innerHTML = `<strong style="color:#f6c978">${this.esc(this.hoverInfo.title)}</strong>${this.hoverInfo.lines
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
      parts.push(`<div class="error-banner">${this.esc(this.errorBanner)}</div>`);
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
    if (this.traitorCutscene) {
      parts.push(`
        <div class="modal-backdrop">
          <div class="modal-box cutscene-box">
            <h2 style="color:#ff6b6b;font-size:28px;margin-bottom:10px">☠ THE TRAITOR REVEALED ☠</h2>
            <h3 style="color:#ffd166;margin-bottom:14px">${this.esc(this.traitorCutscene.traitorName)}</h3>
            <p style="font-size:16px;line-height:1.5;color:#f5d0d0">${this.esc(this.traitorCutscene.script)}</p>
            <p style="color:#a88;margin-top:16px;font-size:12px">Transforming into monstrous form... (${this.traitorCutscene.secondsLeft}s)</p>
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
        ? `<div style="color:var(--text-muted);font-size:12px">No open public campfires yet — light one above!</div>`
        : this.publicRooms
            .map(
              (r) => `
            <div class="row" style="justify-content:space-between;padding:6px 8px;background:rgba(0,0,0,0.35);border-radius:6px;margin-top:6px">
              <span><strong>${this.esc(r.name)}</strong> (${r.playerCount}/${r.maxPlayers})</span>
              <button data-join-code="${this.esc(r.code)}">Join</button>
            </div>`
            )
            .join('');

    return `
      <div class="campfire-screen" style="--fire-alpha: 0.42">
        <div class="campfire-hearth"><div class="campfire-flame"></div></div>
        <div class="menu-card">
          <h1 class="menu-title">HOLLOWHEARTH</h1>
          <p class="menu-subtitle">Gather by the embers. Chart the Hollow. Hunt the Titan.</p>

          <div class="menu-actions">
            <input id="mm-name" placeholder="Explorer Name" value="${this.esc(this.playerName)}" />
            <div class="row">
              <select id="mm-size" style="flex:1">
                <option value="4">4 Players (Traitor possible)</option>
                <option value="3">3 Players (No Traitor)</option>
              </select>
              <select id="mm-vis" style="flex:1">
                <option value="public">Public Campfire</option>
                <option value="private">Private Invite</option>
              </select>
            </div>
            <button id="mm-create" class="primary">Play — Light a New Campfire</button>

            <div class="row" style="margin-top:4px">
              <input id="mm-code" placeholder="Enter Room Code (e.g. X7K9P2)" style="flex:1;text-transform:uppercase" />
              <button id="mm-join">Join Code</button>
            </div>

            <div style="text-align:left;margin-top:10px;padding-top:10px;border-top:1px solid var(--border-muted)">
              <div class="row" style="justify-content:space-between">
                <span style="font-weight:600;color:#f6c978">Public Campfires</span>
                <button id="mm-refresh" style="padding:4px 8px;font-size:11px">Refresh</button>
              </div>
              ${roomsHtml}
            </div>

            <div class="row" style="margin-top:10px">
              <button id="btn-howto" style="flex:1">How to Play</button>
              <button id="btn-settings" style="flex:1">Settings</button>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  private renderLobby(lobby: LobbyStatePayload): string {
    const me = lobby.players.find((p) => p.id === this.playerId);
    const activeChars = this.content?.activeCharacters ?? [];
    const takenIds = new Set(lobby.players.filter((p) => p.id !== this.playerId && p.characterId).map((p) => p.characterId!));
    const selectedChar = activeChars.find((c) => c.id === me?.characterId) ?? activeChars[0];

    const slotsHtml = Array.from({ length: lobby.maxPlayers })
      .map((_, i) => {
        const p = lobby.players[i];
        if (!p) {
          return `<div class="player-slot" style="opacity:0.55"><div class="char-avatar">?</div><div>Waiting for Explorer...</div></div>`;
        }
        const ch = activeChars.find((c) => c.id === p.characterId);
        return `
          <div class="player-slot ${p.ready ? 'ready' : ''}">
            <div class="char-avatar" style="--accent:${ch?.accentColor ?? '#777'}">${this.esc(
          (ch?.name ?? p.name).slice(0, 1)
        )}</div>
            <div style="flex:1">
              <div><strong>${this.esc(p.name)}</strong> ${p.id === this.playerId ? '(You)' : ''}</div>
              <div style="font-size:12px;color:var(--text-muted)">${ch ? `${this.esc(ch.name)} — ${this.esc(ch.role)}` : 'Choosing character...'}</div>
            </div>
            <span style="color:${p.ready ? '#ffe08a' : '#888'};font-weight:700">${p.ready ? '✦ READY' : 'Not Ready'}</span>
          </div>`;
      })
      .join('');

    const charsHtml = activeChars
      .map((ch) => {
        const isMine = me?.characterId === ch.id;
        const isTaken = takenIds.has(ch.id);
        return `
          <div class="char-card ${isMine ? 'selected' : ''} ${isTaken ? 'taken' : ''}" data-pick-char="${ch.id}">
            <div class="row" style="margin-bottom:6px">
              <div class="char-avatar" style="--accent:${ch.accentColor}">${this.esc(ch.name[0])}</div>
              <div>
                <div style="font-weight:700;color:#f6e2b8">${this.esc(ch.name)}</div>
                <div style="font-size:11px;color:var(--text-muted)">${this.esc(ch.role)}</div>
              </div>
            </div>
            <div style="font-size:11.5px;color:#d6cfc2">HP ${ch.baseHealth} · Magic ${ch.baseMagic} · Arcs ${ch.startingArcs}</div>
            <div style="font-size:11px;color:#a5d8ff;margin-top:4px"><strong>Passive:</strong> ${this.esc(ch.activeAbility.name)}</div>
            <div style="font-size:11px;color:#ffd8a8"><strong>Signature:</strong> ${this.esc(ch.signatureAction.name)}</div>
          </div>`;
      })
      .join('');

    const chatHtml = this.chatMessages
      .map(
        (m) =>
          `<div style="margin-bottom:4px"><strong style="color:${m.system ? '#f6c978' : '#7dd3fc'}">${this.esc(
            m.senderName
          )}:</strong> ${this.esc(m.text)}</div>`
      )
      .join('');

    return `
      <div class="campfire-screen" style="--fire-alpha: ${lobby.fireBrightness}">
        <div class="campfire-hearth"><div class="campfire-flame" style="transform:scale(${0.8 + lobby.fireBrightness * 0.45})"></div></div>
        <h2 style="color:#f9d89c;margin-bottom:6px">${this.esc(lobby.name)} — Code: <span style="color:#fff">${this.esc(lobby.code)}</span></h2>
        <div style="color:var(--text-muted);font-size:12px;margin-bottom:12px">
          ${lobby.players.length}/${lobby.maxPlayers} Explorers gathered · Share code <strong>${this.esc(lobby.code)}</strong> to invite friends
        </div>

        ${
          lobby.status === 'countdown'
            ? `<div class="countdown-banner">🔥 All Explorers Ready — Departing in ${lobby.countdownSeconds}... 🔥</div>`
            : ''
        }

        <div class="lobby-layout">
          <div class="panel">
            <h3 style="color:#f6c978">Choose Your Explorer</h3>
            <div class="character-grid">${charsHtml}</div>
            ${
              selectedChar
                ? `<div style="margin-top:12px;padding:10px;background:rgba(0,0,0,0.35);border-radius:8px;font-size:12.5px">
                    <strong style="color:#ffe08a">${this.esc(selectedChar.name)}, ${this.esc(selectedChar.title)}</strong>
                    <div style="color:var(--text-muted);margin:4px 0">${this.esc(selectedChar.backstory)}</div>
                    <div><strong>Active:</strong> ${this.esc(selectedChar.activeAbility.name)} — ${this.esc(selectedChar.activeAbility.description)}</div>
                    <div><strong>Signature:</strong> ${this.esc(selectedChar.signatureAction.name)} — ${this.esc(selectedChar.signatureAction.description)}</div>
                    <div><strong>Unlock:</strong> ${this.esc(selectedChar.unlock.name)} — ${this.esc(selectedChar.unlock.description)}</div>
                  </div>`
                : ''
            }
          </div>

          <div class="panel">
            <h3 style="color:#f6c978;margin-bottom:10px">Campfire Party</h3>
            ${slotsHtml}
            <div class="row" style="margin:12px 0">
              <button id="lobby-ready" class="${me?.ready ? '' : 'primary'}" style="flex:1" ${!me?.characterId ? 'disabled' : ''}>
                ${me?.ready ? 'Cancel Ready' : 'Mark Ready'}
              </button>
              <button id="btn-settings">Settings</button>
            </div>
            <h4 style="margin:8px 0 6px;color:#f6c978">Campfire Chat</h4>
            <div class="chat-list">${chatHtml}</div>
            <div class="row">
              <input id="chat-input" placeholder="Say something by the fire..." style="flex:1" />
              <button id="chat-send">Send</button>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  private renderGameHud(view: ProjectedGameView): string {
    const self = this.getSelf();
    const isMyTurn = view.activePlayerId === view.viewerId && !self?.eliminated && view.phase === 'active';
    const selfChar = this.content?.characters.find((c) => c.id === self?.characterId);
    const bossPct = Math.round((view.boss.health / Math.max(1, view.boss.maxHealth)) * 100);

    const turnChips = view.players
      .map((p) => {
        const active = p.id === view.activePlayerId;
        return `<span class="turn-chip ${active ? 'active' : ''} ${p.eliminated ? 'eliminated' : ''}">
          ${this.esc(p.name)} (${p.health}/${p.maxHealth})
          ${p.disconnected ? ' ⚠' : ''}
          ${p.isWizard ? ' ★' : ''}
          ${p.traitorRevealed ? ' ☠' : ''}
        </span>`;
      })
      .join('');

    const handCards = (self?.hand ?? [])
      .map((inst) => {
        const cardDef = this.content?.cards.find((c) => c.id === inst.cardId);
        const spellDef = this.content?.spells.find((s) => s.cardId === inst.cardId);
        const title = cardDef?.name ?? spellDef?.name ?? inst.cardId;
        const desc = cardDef?.description ?? spellDef?.description ?? '';
        const costText = spellDef
          ? `${spellDef.cost.magic}M ${spellDef.cost.arcs}A`
          : `${cardDef?.arcCost ?? 0} Arcs`;
        const isSelected = this.toolMode.kind === 'card' && this.toolMode.cardInstanceId === inst.instanceId;
        return `
          <div class="hand-card ${isSelected ? 'selected-card' : ''}"
               draggable="true"
               data-card-instance="${inst.instanceId}"
               data-card-id="${inst.cardId}"
               style="--card-accent:${inst.kind === 'spell' ? '#60a5fa' : selfChar?.accentColor ?? '#c99b49'}">
            <div class="row" style="justify-content:space-between">
              <strong style="font-size:12px;color:#fce7b8">${this.esc(title)}</strong>
              <span class="card-cost">${this.esc(costText)}</span>
            </div>
            <div style="font-size:11px;color:#d6cfc2;flex:1;margin-top:2px">${this.esc(desc)}</div>
            <div style="font-size:10px;color:var(--text-muted)">${inst.reusable ? '↻ Reusable' : '✦ Single-Use'}</div>
          </div>`;
      })
      .join('');

    const currentTile = self ? view.tiles.find((t) => t.x === self.position.x && t.y === self.position.y) : undefined;
    const sameTileOthers = self
      ? view.players.filter((p) => !p.eliminated && p.id !== self.id && p.position.x === self.position.x && p.position.y === self.position.y)
      : [];

    const recentLog = view.log
      .slice(-8)
      .reverse()
      .map((l) => `<div class="log-item"><span style="color:#f6c978">R${l.round}</span> ${this.esc(l.message)}</div>`)
      .join('');

    return `
      ${self?.traitorBorderTint ? '<div class="traitor-tint-frame"></div>' : ''}

      <div class="hud-top">
        <div class="hud-pill">
          <strong class="display-font" style="color:#f6c978">R${view.round}</strong>
          <div class="row-wrap">${turnChips}</div>
          <span style="color:${view.timers.turnSecondsRemaining <= 10 ? '#ff7b7b' : '#ffe08a'};font-weight:700">
            ⏱ ${Math.ceil(view.timers.turnSecondsRemaining)}s
          </span>
          ${
            view.timers.paused
              ? `<span style="color:#ff8787;font-weight:700">PAUSED (${view.timers.pauseReason})</span>`
              : ''
          }
        </div>

        <div class="hud-pill">
          <span style="color:#ffd166;font-weight:700">✦ Arcs: ${self?.arcs ?? 0}</span>
          <span style="color:#7dd3fc;font-weight:700">✧ Magic: ${self?.magic ?? 0}/${self?.maxMagic ?? 10}</span>
          ${self?.isWizard ? `<span style="color:#c084fc;font-weight:700">★ Spells: ${self.spellCount ?? 0}</span>` : ''}
        </div>

        <div class="spacer"></div>

        <div class="hud-pill" style="cursor:pointer" id="btn-boss-overview" title="Open Hunter Overview">
          <div class="boss-ring" style="--hp-pct:${bossPct}%">
            <div class="boss-ring-inner">${view.boss.spawned ? view.boss.health : 'R10'}</div>
          </div>
          <div style="font-size:12px">
            <div style="font-weight:700;color:#fca5a5">${this.esc(view.boss.name)}</div>
            <div style="color:var(--text-muted)">Weak: ${this.esc(view.boss.weakness.toUpperCase())}${this.settings.colorBlindMode ? '<span class="cb-badge">W</span>' : ''}</div>
          </div>
        </div>

        <div class="hud-pill">
          <button id="toggle-overview">Overview</button>
          <button id="toggle-chat">Chat</button>
          ${self?.isTraitor ? `<button id="toggle-traitor" class="danger">Traitor</button>` : ''}
          <button id="btn-settings">⚙</button>
        </div>
      </div>

      <div class="left-log">${recentLog}</div>

      ${this.renderDrawer(view, self)}

      <div class="hud-bottom">
        <div class="action-bar">
          ${
            self?.eliminated
              ? `<span style="color:#fca5a5;font-weight:700">You were eliminated and are spectating as a Fallen spirit.</span>`
              : `
                <button id="act-move" class="${this.toolMode.kind === 'move' ? 'active-tool' : ''}" ${!isMyTurn ? 'disabled' : ''}>Move</button>
                <button id="act-sig" class="${this.toolMode.kind === 'signature' ? 'active-tool' : ''}" ${!isMyTurn || self?.usedSignatureThisTurn ? 'disabled' : ''}>
                  ✦ ${this.esc(selfChar?.signatureAction.name ?? 'Signature')}
                </button>
                <button id="act-draw" ${!isMyTurn || self?.usedGeneralThisTurn ? 'disabled' : ''}>Draw (D)</button>
                <button id="act-explore" class="${this.toolMode.kind === 'explore' ? 'active-tool' : ''}" ${!isMyTurn || self?.usedGeneralThisTurn ? 'disabled' : ''}>Explore (E)</button>
                ${
                  view.pendingExplore && !view.pendingExplore.rerolled
                    ? `<button id="act-reroll" class="primary">Reroll Block (2A)</button>`
                    : ''
                }
                <button id="act-build" class="${this.drawer === 'build' ? 'active-tool' : ''}" ${!isMyTurn || self?.usedGeneralThisTurn ? 'disabled' : ''}>Build (B)</button>
                <button id="act-attack" class="${this.toolMode.kind === 'attack' ? 'active-tool' : ''}" ${!isMyTurn ? 'disabled' : ''}>Attack (A)</button>
                <button id="toggle-items">Items (${self?.items.length ?? 0})</button>
                ${currentTile?.hasCrystal ? `<button id="act-crystal" ${!isMyTurn ? 'disabled' : ''}>Harvest Crystal</button>` : ''}
                ${currentTile?.locationId ? `<button id="toggle-location">Location: ${this.esc(currentTile.locationId.replace('_', ' '))}</button>` : ''}
                ${sameTileOthers.length > 0 ? `<button id="toggle-trade">Trade / Unmask</button>` : ''}
                <button id="act-end" class="primary" ${!isMyTurn ? 'disabled' : ''}>End Turn (Space)</button>
              `
          }
        </div>
        <div class="card-fan">${handCards}</div>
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
            `<div style="margin-bottom:4px"><strong style="color:${m.system ? '#f6c978' : '#7dd3fc'}">${this.esc(
              m.senderName
            )}:</strong> ${this.esc(m.text)}</div>`
        )
        .join('');
      return `
        <div class="side-drawer">
          <div class="row" style="justify-content:space-between;margin-bottom:8px">
            <h3 style="color:#f6c978">Party Chat</h3>
            <button data-close-drawer>✕</button>
          </div>
          <div class="chat-list">${msgs}</div>
          <div class="row">
            <input id="chat-input" placeholder="Message party..." style="flex:1" />
            <button id="chat-send">Send</button>
          </div>
        </div>`;
    }

    if (this.drawer === 'overview') {
      const b = view.boss;
      return `
        <div class="side-drawer">
          <div class="row" style="justify-content:space-between;margin-bottom:8px">
            <h3 style="color:#f6c978">Hunter Overview</h3>
            <button data-close-drawer>✕</button>
          </div>
          <h4 style="color:#fca5a5;margin:4px 0">${this.esc(b.name)}</h4>
          <p style="font-size:12.5px;color:var(--text-muted)">${this.esc(b.bio)}</p>
          <div style="margin:8px 0"><strong>Health:</strong> ${b.health} / ${b.maxHealth}</div>
          <div style="margin:8px 0"><strong>Current Weakness:</strong> <span style="color:#ffe08a">${this.esc(b.weakness.toUpperCase())}</span></div>
          <div style="margin:8px 0"><strong>Unlocked Abilities (${b.unlockedAbilities.length}/${b.totalAbilities}):</strong>
            ${
              b.unlockedAbilities.length === 0
                ? '<div style="color:var(--text-muted);font-size:12px">Revealed when Boss awakens (Round 10 or Territory entry).</div>'
                : b.unlockedAbilities
                    .map((a) => `<div style="margin-top:4px;font-size:12px">• <strong>${this.esc(a.name)}:</strong> ${this.esc(a.description)}</div>`)
                    .join('')
            }
          </div>
          <div style="margin-top:10px;border-top:1px solid var(--border-muted);padding-top:8px">
            <strong style="color:#f6c978">Past Explorer Journal Hints</strong>
            ${b.journalHints.map((h) => `<div style="font-size:12px;color:#d6cfc2;margin-top:4px">${this.esc(h)}</div>`).join('')}
          </div>
          <div style="margin-top:10px;border-top:1px solid var(--border-muted);padding-top:8px">
            <strong style="color:#f6c978">Possible Traitor Abilities In Play</strong>
            <div style="font-size:12px;color:var(--text-muted)">${view.traitorAbilityPoolInPlay.join(', ')}</div>
          </div>
        </div>`;
    }

    if (this.drawer === 'traitor' && self?.isTraitor) {
      const ab = this.content?.traitorAbilities.find((a) => a.id === self.traitorAbilityId);
      const others = view.players.filter((p) => !p.eliminated && p.id !== self.id);
      return `
        <div class="side-drawer" style="border-color:#ef4444">
          <div class="row" style="justify-content:space-between;margin-bottom:8px">
            <h3 style="color:#ff6b6b">☠ Traitor Panel (Secret)</h3>
            <button data-close-drawer>✕</button>
          </div>
          <p style="font-size:12px;color:#fca5a5">Eliminate all other explorers to win. If the Boss dies, you lose!</p>
          ${
            ab
              ? `<div style="padding:8px;background:rgba(120,20,30,0.35);border-radius:8px;margin-bottom:10px">
                  <strong>Your Ability: ${this.esc(ab.name)} (${ab.arcCost} Arcs)</strong>
                  <div style="font-size:12px;margin:4px 0">${this.esc(ab.description)}</div>
                  ${
                    ab.id === 'stealth'
                      ? `<button id="tr-use-stealth" class="danger">Activate Stealth (${ab.arcCost}A)</button>`
                      : ab.id === 'sabotage'
                        ? `<button id="tr-use-sabotage" class="danger">Select Adjacent Building to Sabotage</button>`
                        : others
                            .map(
                              (o) =>
                                `<button data-tr-target="${o.id}" class="danger" style="margin:3px">Use on ${this.esc(o.name)}</button>`
                            )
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
          <div style="padding:7px;border:1px solid var(--border-muted);border-radius:8px;margin-bottom:6px">
            <div class="row" style="justify-content:space-between">
              <strong>${this.esc(b.name)}</strong>
              <span class="card-cost">${b.cost.arcs} Arcs</span>
            </div>
            <div style="font-size:11.5px;color:var(--text-muted)">${b.biome ? `Biome: ${b.biome}` : 'Any Biome'}</div>
            <div style="font-size:11.5px;margin:3px 0">S1: ${this.esc(b.stages[0].description)}</div>
            <button data-select-build="${b.id}" style="margin-top:4px">Place / Upgrade (Ghost Preview)</button>
          </div>`
        )
        .join('');
      return `
        <div class="side-drawer">
          <div class="row" style="justify-content:space-between;margin-bottom:8px">
            <h3 style="color:#f6c978">Build / Upgrade</h3>
            <button data-close-drawer>✕</button>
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
                  <div style="padding:7px;border:1px solid var(--border-muted);border-radius:8px;margin-bottom:6px">
                    <strong>${this.esc(def?.name ?? inst.itemId)}</strong>
                    <div style="font-size:12px;color:var(--text-muted)">${this.esc(def?.description ?? '')}</div>
                    ${
                      isWeapon
                        ? `<button data-use-weapon="${inst.instanceId}" style="margin-top:5px">Attack with Weapon</button>`
                        : `<button data-use-item="${inst.instanceId}" style="margin-top:5px">Use Item</button>`
                    }
                  </div>`;
              })
              .join('');
      return `
        <div class="side-drawer">
          <div class="row" style="justify-content:space-between;margin-bottom:8px">
            <h3 style="color:#f6c978">Equipped Items</h3>
            <button data-close-drawer>✕</button>
          </div>
          ${itemsHtml}
        </div>`;
    }

    if (this.drawer === 'location' && self) {
      const tile = view.tiles.find((t) => t.x === self.position.x && t.y === self.position.y);
      const isCamp = tile?.biome === 'campsite';
      return `
        <div class="side-drawer">
          <div class="row" style="justify-content:space-between;margin-bottom:8px">
            <h3 style="color:#f6c978">${this.esc((tile?.locationId ?? 'Location').replace('_', ' ').toUpperCase())}</h3>
            <button data-close-drawer>✕</button>
          </div>
          ${
            isCamp
              ? `<div>Campsite HP: ${view.campsite.health}/${view.campsite.maxHealth}</div>
                 <h4 style="color:#f6c978;margin:10px 0 6px">Campsite Upgrades</h4>
                 ${(this.content?.campsiteUpgrades ?? [])
                   .map((u) => {
                     const owned = view.campsite.upgrades.includes(u.id);
                     return `<div style="padding:7px;border:1px solid var(--border-muted);border-radius:8px;margin-bottom:6px">
                       <strong>${this.esc(u.name)}</strong> (${u.cost.arcs}A)
                       <div style="font-size:12px;color:var(--text-muted)">${this.esc(u.description)}</div>
                       <button data-camp-upgrade="${u.id}" ${owned ? 'disabled' : ''}>${owned ? 'Built' : 'Build Upgrade'}</button>
                     </div>`;
                   })
                   .join('')}`
              : tile?.locationId === 'market'
                ? `<h4 style="color:#f6c978;margin-bottom:6px">Market Stock</h4>
                   ${view.marketStock
                     .map(
                       (s) => `<div class="row" style="justify-content:space-between;margin-bottom:6px">
                         <span>${this.esc(s.refId.replace(/_/g, ' '))} (${s.price}A)</span>
                         <button data-market-buy="${s.id}">Buy</button>
                       </div>`
                     )
                     .join('')}`
                : `<button id="act-visit-loc" class="primary">Use Location</button>`
          }
        </div>`;
    }

    if (this.drawer === 'trade' && self) {
      const sameTile = view.players.filter(
        (p) => !p.eliminated && p.id !== self.id && p.position.x === self.position.x && p.position.y === self.position.y
      );
      return `
        <div class="side-drawer">
          <div class="row" style="justify-content:space-between;margin-bottom:8px">
            <h3 style="color:#f6c978">Same-Tile Actions</h3>
            <button data-close-drawer>✕</button>
          </div>
          ${sameTile
            .map(
              (p) => `<div style="padding:8px;border:1px solid var(--border-muted);border-radius:8px;margin-bottom:8px">
                <strong>${this.esc(p.name)}</strong>
                <div class="row" style="margin-top:6px">
                  <button data-trade-arc="${p.id}">Offer 1 Arc</button>
                  <button data-unmask="${p.id}" class="danger">Unmask (2A)</button>
                </div>
              </div>`
            )
            .join('')}
          ${
            view.pendingTrades.length > 0
              ? `<h4 style="color:#f6c978">Pending Trades</h4>` +
                view.pendingTrades
                  .map(
                    (t) => `<div style="margin-top:6px">
                      Offer: ${t.arcs}A, ${t.cardInstanceIds.length} card(s)
                      ${
                        t.toPlayerId === self.id
                          ? `<button data-trade-accept="${t.id}" class="primary">Accept</button>
                             <button data-trade-decline="${t.id}">Decline</button>`
                          : '(Waiting)'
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
      <div class="modal-backdrop" id="close-inspect-bg">
        <div class="modal-box" style="max-width:440px">
          <div class="row" style="justify-content:space-between">
            <h3 style="color:#f6c978">${this.esc(p.name)} — ${this.esc(ch.name)}</h3>
            <button id="close-inspect">✕</button>
          </div>
          <p style="color:var(--text-muted);font-size:13px">${this.esc(ch.backstory)}</p>
          <div>HP: ${p.health}/${p.maxHealth} · Magic: ${p.magic}/${p.maxMagic} · Arcs: ${p.arcs}</div>
          <div style="margin-top:6px"><strong>Active:</strong> ${this.esc(ch.activeAbility.name)} — ${this.esc(ch.activeAbility.description)}</div>
          <div style="margin-top:4px"><strong>Signature:</strong> ${this.esc(ch.signatureAction.name)} — ${this.esc(ch.signatureAction.description)}</div>
          <div style="margin-top:4px"><strong>Role:</strong> ${p.isWizard ? 'Wizard ★' : 'Explorer'}</div>
        </div>
      </div>`;
  }

  private renderVictoryModal(view: ProjectedGameView): string {
    const sum = view.summary!;
    const headline =
      sum.outcome === 'explorers_win'
        ? '🏆 VICTORY FOR THE EXPLORERS!'
        : sum.outcome === 'traitor_win'
          ? '☠ THE TRAITOR CLAIMS THE HOLLOW'
          : '🔥 THE HOLLOW CONSUMED THE PARTY';

    if (this.victoryPhase === 'scene') {
      return `
        <div class="modal-backdrop">
          <div class="modal-box" style="text-align:center">
            <div class="campfire-hearth" style="margin:0 auto 12px"><div class="campfire-flame"></div></div>
            <h1 style="color:#ffe08a;font-size:30px">${headline}</h1>
            <p style="color:var(--text-muted);margin-top:10px">${this.esc(sum.outcomeReason ?? '')}</p>
            <p style="font-size:12px;color:#999;margin-top:14px">Preparing expedition summary...</p>
          </div>
        </div>`;
    }

    const rows = sum.players
      .map((p) => {
        const isMvp = p.id === sum.mvpPlayerId;
        return `
          <tr>
            <td><strong>${this.esc(p.name)}</strong> ${isMvp ? '🏆 MVH' : ''} ${p.wasTraitor ? '☠ Traitor' : ''} ${p.wasWizard ? '★ Wizard' : ''}</td>
            <td>${p.stats.damageDealt}</td>
            <td>${p.stats.damageTaken}</td>
            <td>${p.stats.buildingsBuilt}</td>
            <td>${p.stats.arcsEarned}</td>
            <td>${p.stats.cardsPlayed}</td>
            <td>${p.stats.itemsUsed}</td>
            <td>${p.stats.turnsTaken}</td>
          </tr>`;
      })
      .join('');

    return `
      <div class="modal-backdrop">
        <div class="modal-box" style="width:min(760px,95vw)">
          <h2 style="color:#ffe08a">${headline}</h2>
          <p style="color:var(--text-muted)">${this.esc(sum.outcomeReason ?? '')} · Survived ${sum.roundsPlayed} rounds</p>
          <table class="summary-table">
            <thead>
              <tr><th>Explorer</th><th>Dmg Dealt</th><th>Dmg Taken</th><th>Built</th><th>Arcs</th><th>Cards</th><th>Items</th><th>Turns</th></tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
          <div class="row" style="justify-content:flex-end;margin-top:14px">
            <button id="btn-return-lobby">Return to Campfire (${this.victoryReturnCountdown}s)</button>
            <button id="btn-rematch" class="primary">Rematch with Same Group</button>
          </div>
        </div>
      </div>`;
  }

  private renderSettingsModal(): string {
    return `
      <div class="modal-backdrop">
        <div class="modal-box">
          <div class="row" style="justify-content:space-between;margin-bottom:12px">
            <h2 style="color:#f6c978">Settings & Accessibility</h2>
            <button id="close-settings">✕</button>
          </div>

          <div style="display:grid;gap:12px">
            <label class="row" style="justify-content:space-between">
              <span>Master Sound (${Math.round(this.settings.soundVolume * 100)}%)</span>
              <input id="set-sound" type="range" min="0" max="1" step="0.05" value="${this.settings.soundVolume}" />
            </label>
            <label class="row" style="justify-content:space-between">
              <span>Music Volume (${Math.round(this.settings.musicVolume * 100)}%)</span>
              <input id="set-music" type="range" min="0" max="1" step="0.05" value="${this.settings.musicVolume}" />
            </label>
            <label class="row" style="justify-content:space-between">
              <span>Effects Volume (${Math.round(this.settings.effectsVolume * 100)}%)</span>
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
              <span>Color-Blind Mode (Shapes & Patterns)</span>
              <input id="set-cb" type="checkbox" ${this.settings.colorBlindMode ? 'checked' : ''} />
            </label>
          </div>

          <h3 style="color:#f6c978;margin:18px 0 8px">Keyboard Shortcuts</h3>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;font-size:12.5px">
            ${KEYBOARD_SHORTCUTS.map((s) => `<div><strong>${this.esc(s.key)}</strong> — ${this.esc(s.label)}</div>`).join('')}
          </div>
        </div>
      </div>`;
  }

  private renderHowToPlayModal(): string {
    return `
      <div class="modal-backdrop">
        <div class="modal-box">
          <div class="row" style="justify-content:space-between;margin-bottom:10px">
            <h2 style="color:#f6c978">How to Play Hollowhearth</h2>
            <button id="close-howto">✕</button>
          </div>
          <ul style="line-height:1.6;color:#e5ded2">
            <li><strong>Goal:</strong> Gather 3–4 explorers, explore the Hollow block by block, build defenses, and defeat the procedurally built Boss!</li>
            <li><strong>Your Turn (45s):</strong> Move freely across explored tiles, then take <strong>1 Signature Action</strong> + <strong>1 General Action</strong> (Draw, Explore, Build, or Attack) in any order.</li>
            <li><strong>Drag Cards:</strong> Drag cards from your bottom hand directly onto tiles or monsters on the isometric map.</li>
            <li><strong>Boss Spawn:</strong> The Boss awakens on Round 10, or immediately if any explorer enters the Boss Territory. At half health it transforms and shifts weakness!</li>
            <li><strong>Wizard Unlock:</strong> Hold the <em>Arcane Tome</em> AND visit a <em>Scriptorium</em> to unlock powerful spells.</li>
            <li><strong>Traitor (4P only, ~25%):</strong> One explorer may secretly be a Traitor trying to eliminate everyone else. Use <em>Unmask</em> on the same tile if you suspect someone!</li>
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

    byId('mm-join')?.addEventListener('click', () => {
      this.audio.unlock();
      this.playerName = (byId('mm-name') as HTMLInputElement)?.value.trim() || 'Explorer';
      const code = (byId('mm-code') as HTMLInputElement)?.value.trim().toUpperCase();
      if (!code) return this.showError('Enter a room code.');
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

    // Lobby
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

    // Hand cards (click to select OR drag to map)
    this.overlay.querySelectorAll<HTMLElement>('[data-card-instance]').forEach((el) => {
      const instanceId = el.dataset.cardInstance!;
      const cardId = el.dataset.cardId!;
      el.addEventListener('dragstart', (e) => {
        e.dataTransfer?.setData('application/x-hollowhearth-card', JSON.stringify({ instanceId, cardId }));
      });
      el.addEventListener('click', () => {
        const def = this.content?.cards.find((c) => c.id === cardId);
        // Self-targeted instant cards play immediately on click
        if (def && ['gain_arcs', 'heal_self', 'heal_tile_allies', 'reveal_dangerous', 'sacrifice_for_magic', 'gain_magic', 'stealth_self', 'bonus_item_slot', 'aoe_damage'].includes(String(def.effect.kind))) {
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
