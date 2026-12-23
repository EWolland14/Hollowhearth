// M8: Authoritative Room Manager for Hollowhearth (rooms, campfire lobby, bot companions for solo testing, game sync, timers, reconnect, chat, rematch).

import crypto from 'node:crypto';
import type { Server, Socket } from 'socket.io';
import {
  applyIntent,
  chooseBotIntent,
  createGame,
  getActivePlayer,
  getGameSummary,
  getPlayerView,
  isGameEnded,
  loadDefaultContent,
  setPlayerConnection,
  tickTimers,
  type ContentBundle,
  type GameState,
  type PlayerIntent
} from '@hollowhearth/engine';
import type { HollowhearthDatabase } from './db.js';

export interface LobbyPlayer {
  id: string;
  sessionToken: string;
  socketId: string | null;
  name: string;
  characterId: string | null;
  ready: boolean;
  connected: boolean;
  isBot: boolean;
}

export interface ChatMessage {
  id: string;
  senderId: string;
  senderName: string;
  text: string;
  timestamp: number;
  system?: boolean;
}

export interface Room {
  id: string;
  code: string;
  name: string;
  visibility: 'public' | 'private';
  maxPlayers: 3 | 4;
  hostPlayerId: string;
  status: 'lobby' | 'countdown' | 'playing' | 'ended';
  countdownSeconds: number;
  players: LobbyPlayer[];
  chat: ChatMessage[];
  game: GameState | null;
  seed?: string;
  matchRecorded?: boolean;
}

export interface RoomManagerOptions {
  content?: ContentBundle;
  db?: HollowhearthDatabase;
  countdownDurationSeconds?: number;
  tickIntervalMs?: number;
  botStepIntervalMs?: number;
}

function makeRoomCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  const bytes = crypto.randomBytes(6);
  for (let i = 0; i < 6; i++) {
    out += alphabet[bytes[i] % alphabet.length];
  }
  return out;
}

export class RoomManager {
  public readonly content: ContentBundle;
  public readonly db?: HollowhearthDatabase;
  public readonly rooms = new Map<string, Room>();
  private readonly socketToPlayer = new Map<string, { roomCode: string; playerId: string }>();
  private readonly io: Server;
  private readonly countdownDurationSeconds: number;
  private tickHandle: NodeJS.Timeout | null = null;
  private botHandle: NodeJS.Timeout | null = null;

  constructor(io: Server, options: RoomManagerOptions = {}) {
    this.io = io;
    this.content = options.content ?? loadDefaultContent();
    this.db = options.db;
    this.countdownDurationSeconds = options.countdownDurationSeconds ?? 3;
    const intervalMs = options.tickIntervalMs ?? 1000;
    const botMs = options.botStepIntervalMs ?? 650;
    this.tickHandle = setInterval(() => this.onTick(intervalMs / 1000), intervalMs);
    this.botHandle = setInterval(() => this.onBotTick(), botMs);
  }

  public dispose(): void {
    if (this.tickHandle) {
      clearInterval(this.tickHandle);
      this.tickHandle = null;
    }
    if (this.botHandle) {
      clearInterval(this.botHandle);
      this.botHandle = null;
    }
  }

  public getPublicRoomList() {
    return Array.from(this.rooms.values())
      .filter((r) => r.visibility === 'public' && r.status === 'lobby')
      .map((r) => ({
        code: r.code,
        name: r.name,
        playerCount: r.players.length,
        maxPlayers: r.maxPlayers,
        status: r.status
      }));
  }

  public attachSocket(socket: Socket): void {
    socket.on(
      'room:create',
      (
        payload: {
          playerName: string;
          roomName?: string;
          visibility?: 'public' | 'private';
          maxPlayers?: 3 | 4;
          seed?: string;
          withBots?: boolean;
          autoStart?: boolean;
          characterId?: string;
        },
        ack?: (res: Record<string, unknown>) => void
      ) => {
        const activeChars = this.content.lists.activeCharacters;
        const requestedChar =
          payload?.characterId && activeChars.some((c) => c.id === payload.characterId)
            ? payload.characterId
            : payload?.withBots
              ? activeChars[0]?.id ?? null
              : null;
        const rawName = (payload?.playerName || '').trim().slice(0, 24);
        const requestedCharDef = requestedChar
          ? this.content.characters.get(requestedChar)
          : activeChars[0];
        const playerName =
          rawName && rawName.toLowerCase() !== 'explorer'
            ? rawName
            : requestedCharDef
              ? requestedCharDef.name.split(' ')[0]
              : 'Aldric';
        const visibility = payload?.visibility === 'private' || payload?.withBots ? 'private' : 'public';
        const maxPlayers: 3 | 4 = payload?.maxPlayers === 3 ? 3 : 4;
        const code = makeRoomCode();
        const playerId = `plr_${crypto.randomBytes(4).toString('hex')}`;
        const sessionToken = crypto.randomBytes(12).toString('hex');

        const host: LobbyPlayer = {
          id: playerId,
          sessionToken,
          socketId: socket.id,
          name: playerName,
          characterId: requestedChar,
          ready: Boolean(payload?.autoStart && requestedChar),
          connected: true,
          isBot: false
        };

        const room: Room = {
          id: `room_${code}`,
          code,
          name: (payload?.roomName || (payload?.withBots ? `${playerName}'s Solo Expedition` : `${playerName}'s Campfire`)).trim().slice(0, 40),
          visibility,
          maxPlayers,
          hostPlayerId: playerId,
          status: 'lobby',
          countdownSeconds: 0,
          players: [host],
          chat: [],
          game: null,
          seed: payload?.seed
        };

        this.rooms.set(code, room);
        this.socketToPlayer.set(socket.id, { roomCode: code, playerId });
        socket.join(room.id);

        this.addSystemChat(room, `${playerName} lit the campfire (${code}).`);

        if (payload?.withBots) {
          while (room.players.length < room.maxPlayers) {
            this.addBotToRoom(room);
          }
        }

        if (payload?.autoStart && room.players.length >= this.content.config.game.minPlayers) {
          this.startGame(room);
        } else {
          this.broadcastLobby(room);
        }
        ack?.({ ok: true, roomCode: code, playerId, sessionToken });
      }
    );

    socket.on(
      'room:join',
      (
        payload: { roomCode: string; playerName: string },
        ack?: (res: Record<string, unknown>) => void
      ) => {
        const code = (payload?.roomCode || '').trim().toUpperCase();
        const room = this.rooms.get(code);
        if (!room) {
          ack?.({ ok: false, error: 'Room not found.' });
          return;
        }
        if (room.status !== 'lobby') {
          ack?.({ ok: false, error: 'Game has already started in this room.' });
          return;
        }
        if (room.players.length >= room.maxPlayers) {
          ack?.({ ok: false, error: 'Room is full.' });
          return;
        }

        const rawName = (payload?.playerName || '').trim().slice(0, 24);
        const takenChars = new Set(room.players.map((p) => p.characterId).filter(Boolean));
        const fallbackChar =
          this.content.lists.activeCharacters.find((c) => !takenChars.has(c.id)) ??
          this.content.lists.activeCharacters[0];
        // Remove generic "Explorer" placeholder: use an available character's first name when no custom name entered
        const playerName =
          rawName && rawName.toLowerCase() !== 'explorer'
            ? rawName
            : fallbackChar
              ? fallbackChar.name.split(' ')[0]
              : 'Aldric';
        const playerId = `plr_${crypto.randomBytes(4).toString('hex')}`;
        const sessionToken = crypto.randomBytes(12).toString('hex');

        const member: LobbyPlayer = {
          id: playerId,
          sessionToken,
          socketId: socket.id,
          name: playerName,
          characterId: null,
          ready: false,
          connected: true,
          isBot: false
        };
        room.players.push(member);
        this.socketToPlayer.set(socket.id, { roomCode: code, playerId });
        socket.join(room.id);

        this.addSystemChat(room, `${playerName} joined the campfire.`);
        this.broadcastLobby(room);
        ack?.({ ok: true, roomCode: code, playerId, sessionToken });
      }
    );

    socket.on('lobby:add_bot', (_payload: unknown, ack?: (res: Record<string, unknown>) => void) => {
      const ctx = this.getSocketContext(socket.id);
      if (!ctx) return ack?.({ ok: false, error: 'Not in a room.' });
      const { room } = ctx;
      if (room.status !== 'lobby') return ack?.({ ok: false, error: 'Room is not in lobby.' });
      if (room.players.length >= room.maxPlayers) return ack?.({ ok: false, error: 'Room is already full.' });
      const bot = this.addBotToRoom(room);
      if (!bot) return ack?.({ ok: false, error: 'No available character left for bot.' });
      this.addSystemChat(room, `${bot.name} joined the campfire as a companion.`);
      this.broadcastLobby(room);
      ack?.({ ok: true });
    });

    socket.on(
      'lobby:remove_bot',
      (payload: { botId?: string }, ack?: (res: Record<string, unknown>) => void) => {
        const ctx = this.getSocketContext(socket.id);
        if (!ctx) return ack?.({ ok: false, error: 'Not in a room.' });
        const { room } = ctx;
        if (room.status !== 'lobby') return ack?.({ ok: false, error: 'Room is not in lobby.' });
        const idx = payload?.botId
          ? room.players.findIndex((p) => p.id === payload.botId && p.isBot)
          : [...room.players].reverse().findIndex((p) => p.isBot);
        if (idx < 0) return ack?.({ ok: false, error: 'No companion bot to remove.' });
        const realIdx = payload?.botId ? idx : room.players.length - 1 - idx;
        const [removed] = room.players.splice(realIdx, 1);
        this.addSystemChat(room, `${removed.name} left the campfire.`);
        this.broadcastLobby(room);
        ack?.({ ok: true });
      }
    );

    socket.on(
      'room:reconnect',
      (
        payload: { roomCode: string; playerId: string; sessionToken: string },
        ack?: (res: Record<string, unknown>) => void
      ) => {
        const code = (payload?.roomCode || '').trim().toUpperCase();
        const room = this.rooms.get(code);
        if (!room) {
          ack?.({ ok: false, error: 'Room no longer exists.' });
          return;
        }
        const member = room.players.find(
          (p) => !p.isBot && p.id === payload.playerId && p.sessionToken === payload.sessionToken
        );
        if (!member) {
          ack?.({ ok: false, error: 'Invalid reconnect session.' });
          return;
        }

        member.socketId = socket.id;
        member.connected = true;
        this.socketToPlayer.set(socket.id, { roomCode: code, playerId: member.id });
        socket.join(room.id);

        if (room.game) {
          const events = setPlayerConnection(room.game, member.id, true);
          this.broadcastGameState(room, events);
        } else {
          this.broadcastLobby(room);
        }
        this.addSystemChat(room, `${member.name} reconnected.`);
        ack?.({ ok: true, roomCode: code, playerId: member.id, status: room.status });
      }
    );

    socket.on(
      'lobby:select_character',
      (payload: { characterId: string }, ack?: (res: Record<string, unknown>) => void) => {
        const ctx = this.getSocketContext(socket.id);
        if (!ctx) return ack?.({ ok: false, error: 'Not in a room.' });
        const { room, player } = ctx;
        if (room.status !== 'lobby') {
          return ack?.({ ok: false, error: 'Cannot change character after countdown begins.' });
        }
        const charDef = this.content.characters.get(payload.characterId);
        if (!charDef || !charDef.active) {
          return ack?.({ ok: false, error: 'Character is not available in the active roster.' });
        }

        // If a bot holds this character, swap the bot to another free character so humans can pick anyone freely!
        const holder = room.players.find(
          (p) => p.id !== player.id && p.characterId === payload.characterId
        );
        if (holder) {
          if (holder.isBot) {
            const taken = new Set(room.players.map((p) => p.characterId).filter(Boolean));
            const fallback =
              player.characterId ??
              this.content.lists.activeCharacters.find((c) => !taken.has(c.id))?.id ??
              null;
            holder.characterId = fallback;
            const fbDef = fallback ? this.content.characters.get(fallback) : undefined;
            if (fbDef) holder.name = fbDef.name.split(' ')[0];
          } else {
            return ack?.({ ok: false, error: 'That character is already selected by another player.' });
          }
        }

        player.characterId = payload.characterId;
        // If player had default character/placeholder name, sync to newly chosen character's short name
        const isDefaultCharName =
          !player.name ||
          player.name.toLowerCase() === 'explorer' ||
          this.content.lists.characters.some((c) => c.name.split(' ')[0] === player.name);
        if (isDefaultCharName) {
          player.name = charDef.name.split(' ')[0];
        }
        player.ready = false;
        this.broadcastLobby(room);
        ack?.({ ok: true });
      }
    );

    socket.on(
      'lobby:set_ready',
      (payload: { ready: boolean }, ack?: (res: Record<string, unknown>) => void) => {
        const ctx = this.getSocketContext(socket.id);
        if (!ctx) return ack?.({ ok: false, error: 'Not in a room.' });
        const { room, player } = ctx;
        if (room.status !== 'lobby' && room.status !== 'countdown') {
          return ack?.({ ok: false, error: 'Room is not in lobby.' });
        }
        if (payload.ready && !player.characterId) {
          return ack?.({ ok: false, error: 'Pick a character before marking ready.' });
        }
        player.ready = Boolean(payload.ready);

        const minP = this.content.config.game.minPlayers;
        const allReady =
          room.players.length >= minP &&
          room.players.every((p) => p.ready && p.characterId !== null);

        if (allReady && room.status === 'lobby') {
          if (this.countdownDurationSeconds <= 0) {
            this.startGame(room);
          } else {
            room.status = 'countdown';
            room.countdownSeconds = this.countdownDurationSeconds;
            this.addSystemChat(room, `All explorers ready. Departing in ${room.countdownSeconds}...`);
          }
        } else if (!allReady && room.status === 'countdown') {
          room.status = 'lobby';
          room.countdownSeconds = 0;
          this.addSystemChat(room, 'Countdown cancelled.');
        }

        this.broadcastLobby(room);
        ack?.({ ok: true });
      }
    );

    socket.on(
      'game:intent',
      (intent: Omit<PlayerIntent, 'playerId'>, ack?: (res: Record<string, unknown>) => void) => {
        const ctx = this.getSocketContext(socket.id);
        if (!ctx || !ctx.room.game) {
          return ack?.({ ok: false, error: 'No active game.' });
        }
        const fullIntent = { ...intent, playerId: ctx.player.id } as PlayerIntent;
        const res = applyIntent(ctx.room.game, fullIntent, this.content);
        if (!res.ok) {
          return ack?.({ ok: false, error: res.error });
        }
        if (ctx.room.game.phase === 'ended') {
          ctx.room.status = 'ended';
          this.persistCompletedMatch(ctx.room);
        }
        this.broadcastGameState(ctx.room, res.events);
        ack?.({ ok: true });
      }
    );

    socket.on(
      'chat:send',
      (payload: { text: string }, ack?: (res: Record<string, unknown>) => void) => {
        const ctx = this.getSocketContext(socket.id);
        if (!ctx) return ack?.({ ok: false, error: 'Not in a room.' });
        const text = (payload?.text || '').trim().slice(0, 300);
        if (!text) return ack?.({ ok: false, error: 'Empty message.' });

        const msg: ChatMessage = {
          id: `msg_${crypto.randomBytes(4).toString('hex')}`,
          senderId: ctx.player.id,
          senderName: ctx.player.name,
          text,
          timestamp: Date.now()
        };
        ctx.room.chat.push(msg);
        if (ctx.room.chat.length > 100) ctx.room.chat.shift();
        this.io.to(ctx.room.id).emit('chat:message', msg);
        ack?.({ ok: true });
      }
    );

    socket.on('room:rematch', (_payload: unknown, ack?: (res: Record<string, unknown>) => void) => {
      const ctx = this.getSocketContext(socket.id);
      if (!ctx) return ack?.({ ok: false, error: 'Not in a room.' });
      const { room } = ctx;
      if (room.status !== 'ended') {
        return ack?.({ ok: false, error: 'Rematch is available after the game ends.' });
      }
      room.seed = undefined;
      this.startGame(room);
      this.addSystemChat(room, `${ctx.player.name} started a rematch with the same group.`);
      ack?.({ ok: true });
    });

    socket.on('room:return_to_lobby', (_payload: unknown, ack?: (res: Record<string, unknown>) => void) => {
      const ctx = this.getSocketContext(socket.id);
      if (!ctx) return ack?.({ ok: false, error: 'Not in a room.' });
      const { room } = ctx;
      room.status = 'lobby';
      room.game = null;
      room.countdownSeconds = 0;
      for (const p of room.players) p.ready = p.isBot;
      this.broadcastLobby(room);
      ack?.({ ok: true });
    });

    socket.on('disconnect', () => {
      const mapping = this.socketToPlayer.get(socket.id);
      if (!mapping) return;
      this.socketToPlayer.delete(socket.id);
      const room = this.rooms.get(mapping.roomCode);
      if (!room) return;
      const member = room.players.find((p) => p.id === mapping.playerId);
      if (!member) return;

      member.connected = false;
      member.socketId = null;

      const remainingHumans = room.players.filter((p) => !p.isBot && p.connected);
      if (remainingHumans.length === 0 && room.players.some((p) => p.isBot)) {
        // Clean up solo bot rooms when the human leaves completely
        if (room.status === 'lobby' || room.status === 'countdown') {
          this.rooms.delete(room.code);
          return;
        }
      }

      if (room.game && room.status === 'playing') {
        const events = setPlayerConnection(room.game, member.id, false);
        this.addSystemChat(room, `${member.name} disconnected. Game paused until they reconnect.`);
        this.broadcastGameState(room, events);
      } else if (room.status === 'lobby' || room.status === 'countdown') {
        room.players = room.players.filter((p) => p.id !== member.id);
        const humans = room.players.filter((p) => !p.isBot);
        if (humans.length === 0) {
          this.rooms.delete(room.code);
          return;
        }
        if (room.hostPlayerId === member.id) {
          room.hostPlayerId = humans[0].id;
        }
        if (room.status === 'countdown') {
          room.status = 'lobby';
          room.countdownSeconds = 0;
        }
        this.addSystemChat(room, `${member.name} left the campfire.`);
        this.broadcastLobby(room);
      }
    });
  }

  private addBotToRoom(room: Room): LobbyPlayer | null {
    const taken = new Set(room.players.map((p) => p.characterId).filter(Boolean));
    const available = this.content.lists.activeCharacters.find((c) => !taken.has(c.id));
    if (!available) return null;
        const bot: LobbyPlayer = {
          id: `bot_${crypto.randomBytes(4).toString('hex')}`,
          sessionToken: '',
          socketId: null,
          name: available.name.split(' ')[0],
          characterId: available.id,
          ready: true,
          connected: true,
          isBot: true
        };
    room.players.push(bot);
    return bot;
  }

  private getSocketContext(socketId: string): { room: Room; player: LobbyPlayer } | null {
    const m = this.socketToPlayer.get(socketId);
    if (!m) return null;
    const room = this.rooms.get(m.roomCode);
    if (!room) return null;
    const player = room.players.find((p) => p.id === m.playerId);
    if (!player) return null;
    return { room, player };
  }

  private startGame(room: Room): void {
    const seed = room.seed ?? `${room.code}-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
    room.game = createGame({
      seed,
      players: room.players.map((p) => ({
        id: p.id,
        name: p.name,
        characterId: p.characterId!,
        isBot: p.isBot
      })),
      content: this.content
    });
    room.status = 'playing';
    room.countdownSeconds = 0;
    room.matchRecorded = false;
    this.broadcastLobby(room);
    this.broadcastGameState(room, room.game.log);
  }

  private persistCompletedMatch(room: Room): void {
    if (!this.db || !room.game || room.matchRecorded) return;
    room.matchRecorded = true;
    const summary = getGameSummary(room.game);
    const botIds = new Set(room.players.filter((p) => p.isBot).map((p) => p.id));
    void this.db.recordCompletedMatch(room.game, summary, botIds).catch((err) => {
      console.error('[hollowhearth-db] Failed to record completed match:', err);
    });
  }

  private onBotTick(): void {
    for (const room of this.rooms.values()) {
      if (room.status !== 'playing' || !room.game || room.game.phase !== 'active' || room.game.timers.paused) {
        continue;
      }
      // Auto-accept pending trades sent to bots
      for (const trade of [...room.game.pendingTrades]) {
        const recipient = room.players.find((p) => p.id === trade.toPlayerId);
        if (recipient?.isBot) {
          const res = applyIntent(room.game, { type: 'trade_accept', playerId: recipient.id, tradeId: trade.id }, this.content);
          if (res.ok) this.broadcastGameState(room, res.events);
        }
      }

      const activeEnginePlayer = getActivePlayer(room.game);
      if (!activeEnginePlayer || activeEnginePlayer.eliminated) continue;
      const lobbyMember = room.players.find((p) => p.id === activeEnginePlayer.id);
      if (!lobbyMember?.isBot) continue;

      const intent = chooseBotIntent(room.game, this.content);
      let res = applyIntent(room.game, intent, this.content);
      if (!res.ok) {
        res = applyIntent(room.game, { type: 'end_turn', playerId: lobbyMember.id }, this.content);
      }
      if (isGameEnded(room.game)) {
        room.status = 'ended';
        this.persistCompletedMatch(room);
      }
      this.broadcastGameState(room, res.events);
    }
  }

  private onTick(deltaSeconds: number): void {
    for (const room of this.rooms.values()) {
      if (room.status === 'countdown') {
        room.countdownSeconds = Math.max(0, room.countdownSeconds - deltaSeconds);
        if (room.countdownSeconds <= 0) {
          this.startGame(room);
        } else {
          this.broadcastLobby(room);
        }
      } else if (room.status === 'playing' && room.game) {
        const events = tickTimers(room.game, deltaSeconds, this.content);
        if (room.game.phase === 'ended') {
          room.status = 'ended';
          this.persistCompletedMatch(room);
        }
        this.broadcastGameState(room, events);
      }
    }
  }

  private addSystemChat(room: Room, text: string): void {
    const msg: ChatMessage = {
      id: `sys_${crypto.randomBytes(4).toString('hex')}`,
      senderId: 'system',
      senderName: 'Campfire',
      text,
      timestamp: Date.now(),
      system: true
    };
    room.chat.push(msg);
    if (room.chat.length > 100) room.chat.shift();
    this.io.to(room.id).emit('chat:message', msg);
  }

  private broadcastLobby(room: Room): void {
    const payload = {
      code: room.code,
      name: room.name,
      visibility: room.visibility,
      maxPlayers: room.maxPlayers,
      hostPlayerId: room.hostPlayerId,
      status: room.status,
      countdownSeconds: Math.ceil(room.countdownSeconds),
      fireBrightness: Math.min(1, 0.25 + room.players.length * 0.19),
      players: room.players.map((p) => ({
        id: p.id,
        name: p.name,
        characterId: p.characterId,
        ready: p.ready,
        connected: p.connected,
        isBot: p.isBot
      })),
      chat: room.chat
    };
    this.io.to(room.id).emit('lobby:state', payload);
  }

  private broadcastGameState(room: Room, recentEvents: unknown[]): void {
    if (!room.game) return;
    for (const member of room.players) {
      if (!member.socketId) continue;
      const view = getPlayerView(room.game, member.id, this.content);
      this.io.to(member.socketId).emit('game:state', {
        roomCode: room.code,
        status: room.status,
        view,
        recentEvents
      });
    }
  }
}
