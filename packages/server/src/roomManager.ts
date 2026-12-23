// M8: Authoritative Room Manager for Hollowhearth (rooms, campfire lobby, game sync, timers, reconnect, chat, rematch).

import crypto from 'node:crypto';
import type { Server, Socket } from 'socket.io';
import {
  applyIntent,
  createGame,
  getPlayerView,
  loadDefaultContent,
  setPlayerConnection,
  tickTimers,
  type ContentBundle,
  type GameState,
  type PlayerIntent
} from '@hollowhearth/engine';

export interface LobbyPlayer {
  id: string;
  sessionToken: string;
  socketId: string | null;
  name: string;
  characterId: string | null;
  ready: boolean;
  connected: boolean;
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
}

export interface RoomManagerOptions {
  content?: ContentBundle;
  countdownDurationSeconds?: number;
  tickIntervalMs?: number;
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
  public readonly rooms = new Map<string, Room>();
  private readonly socketToPlayer = new Map<string, { roomCode: string; playerId: string }>();
  private readonly io: Server;
  private readonly countdownDurationSeconds: number;
  private tickHandle: NodeJS.Timeout | null = null;

  constructor(io: Server, options: RoomManagerOptions = {}) {
    this.io = io;
    this.content = options.content ?? loadDefaultContent();
    this.countdownDurationSeconds = options.countdownDurationSeconds ?? 3;
    const intervalMs = options.tickIntervalMs ?? 1000;
    this.tickHandle = setInterval(() => this.onTick(intervalMs / 1000), intervalMs);
  }

  public dispose(): void {
    if (this.tickHandle) {
      clearInterval(this.tickHandle);
      this.tickHandle = null;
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
        },
        ack?: (res: Record<string, unknown>) => void
      ) => {
        const playerName = (payload?.playerName || 'Explorer').trim().slice(0, 24) || 'Explorer';
        const visibility = payload?.visibility === 'private' ? 'private' : 'public';
        const maxPlayers: 3 | 4 = payload?.maxPlayers === 3 ? 3 : 4;
        const code = makeRoomCode();
        const playerId = `plr_${crypto.randomBytes(4).toString('hex')}`;
        const sessionToken = crypto.randomBytes(12).toString('hex');

        const host: LobbyPlayer = {
          id: playerId,
          sessionToken,
          socketId: socket.id,
          name: playerName,
          characterId: null,
          ready: false,
          connected: true
        };

        const room: Room = {
          id: `room_${code}`,
          code,
          name: (payload?.roomName || `${playerName}'s Campfire`).trim().slice(0, 40),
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
        this.broadcastLobby(room);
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

        const playerName = (payload?.playerName || 'Explorer').trim().slice(0, 24) || 'Explorer';
        const playerId = `plr_${crypto.randomBytes(4).toString('hex')}`;
        const sessionToken = crypto.randomBytes(12).toString('hex');

        const member: LobbyPlayer = {
          id: playerId,
          sessionToken,
          socketId: socket.id,
          name: playerName,
          characterId: null,
          ready: false,
          connected: true
        };
        room.players.push(member);
        this.socketToPlayer.set(socket.id, { roomCode: code, playerId });
        socket.join(room.id);

        this.addSystemChat(room, `${playerName} joined the campfire.`);
        this.broadcastLobby(room);
        ack?.({ ok: true, roomCode: code, playerId, sessionToken });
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
          (p) => p.id === payload.playerId && p.sessionToken === payload.sessionToken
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
        const takenByOther = room.players.some(
          (p) => p.id !== player.id && p.characterId === payload.characterId
        );
        if (takenByOther) {
          return ack?.({ ok: false, error: 'That character is already selected by another player.' });
        }
        player.characterId = payload.characterId;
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

        // Check if all 3-4 players are ready to start countdown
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
            this.addSystemChat(room, `All explorers ready! Departing in ${room.countdownSeconds}...`);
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
      this.addSystemChat(room, `${ctx.player.name} started a rematch with the same group!`);
      ack?.({ ok: true });
    });

    socket.on('room:return_to_lobby', (_payload: unknown, ack?: (res: Record<string, unknown>) => void) => {
      const ctx = this.getSocketContext(socket.id);
      if (!ctx) return ack?.({ ok: false, error: 'Not in a room.' });
      const { room } = ctx;
      room.status = 'lobby';
      room.game = null;
      room.countdownSeconds = 0;
      for (const p of room.players) p.ready = false;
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

      if (room.game && room.status === 'playing') {
        const events = setPlayerConnection(room.game, member.id, false);
        this.addSystemChat(room, `${member.name} disconnected. Game paused until they reconnect.`);
        this.broadcastGameState(room, events);
      } else if (room.status === 'lobby' || room.status === 'countdown') {
        room.players = room.players.filter((p) => p.id !== member.id);
        if (room.players.length === 0) {
          this.rooms.delete(room.code);
          return;
        }
        if (room.hostPlayerId === member.id) {
          room.hostPlayerId = room.players[0].id;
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
        characterId: p.characterId!
      })),
      content: this.content
    });
    room.status = 'playing';
    room.countdownSeconds = 0;
    this.broadcastLobby(room);
    this.broadcastGameState(room, room.game.log);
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
        }
        // Broadcast every second so turn timers stay smooth & synced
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
        connected: p.connected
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
