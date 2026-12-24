// Authoritative Private Multiplayer Room Manager for Hollowhearth.
// Private lobbies ONLY (no public list, no matchmaking). Holds 1 to 6 players per room.

import {
  activateWatchtower,
  adoptPetAtDen,
  basicStrike,
  buyMarketItem,
  chooseRelicCard,
  chooseStance,
  createGame,
  createRaceGame,
  endTurn,
  equipEarnedCard,
  getActiveExplorer,
  loadContent,
  moveExplorerAlongPath,
  performRaceAction,
  playCard,
  projectRaceStateForExplorer,
  restExplorer,
  unequipGearSlot,
  upgradeCardAtMarket,
  useAltar,
  useHealingSpring,
  useShrine,
  useWell,
  type ActionResult,
  type ActionTarget,
  type ContentBundle,
  type Coord,
  type GameEvent,
  type GameState,
  type GearSlot,
  type RoomMode,
  type StanceId
} from '@hollowhearth/engine';

export interface RoomPlayer {
  id: string;
  name: string;
  explorerId: string;
  ready: boolean;
  connected: boolean;
  isHost: boolean;
}

export interface RoomSnapshot {
  code: string;
  mode: RoomMode;
  status: 'lobby' | 'playing';
  hostPlayerId: string;
  maxPlayers: number;
  players: RoomPlayer[];
  pausedByDisconnect: boolean;
  disconnectedPlayerName: string | null;
  gameState: GameState | null;
  lastEvents: GameEvent[];
}

interface InternalRoom {
  code: string;
  mode: RoomMode;
  status: 'lobby' | 'playing';
  hostPlayerId: string;
  players: RoomPlayer[];
  gameState: GameState | null;
  lastEvents: GameEvent[];
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export class RoomManager {
  private content: ContentBundle;
  private rooms = new Map<string, InternalRoom>();
  private playerCounter = 0;

  constructor(content: ContentBundle = loadContent()) {
    this.content = content;
  }

  private nextPlayerId(): string {
    this.playerCounter += 1;
    return `plr_${this.playerCounter}_${Math.random().toString(36).slice(2, 7)}`;
  }

  private generateCode(): string {
    for (let attempt = 0; attempt < 100; attempt++) {
      let code = '';
      for (let i = 0; i < 6; i++) {
        code += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
      }
      if (!this.rooms.has(code)) return code;
    }
    return `HH${Date.now().toString(36).slice(-4).toUpperCase()}`;
  }

  private firstFreeExplorerId(room: InternalRoom): string | null {
    const taken = new Set(room.players.map((p) => p.explorerId));
    const found = this.content.lists.explorers.find((e) => !taken.has(e.id));
    return found?.id ?? null;
  }

  public getRoomSnapshot(code: string, forPlayerId?: string | null): RoomSnapshot | null {
    const room = this.rooms.get(code.trim().toUpperCase());
    if (!room) return null;

    let pausedByDisconnect = false;
    let disconnectedPlayerName: string | null = null;
    if (room.status === 'playing' && room.gameState && room.gameState.status === 'active') {
      if (room.mode === 'race') {
        const disconnected = room.players.find((p) => !p.connected);
        if (disconnected) {
          pausedByDisconnect = true;
          disconnectedPlayerName = disconnected.name;
        }
      } else {
        const activeExp = getActiveExplorer(room.gameState);
        const owner = room.players.find((p) => p.explorerId === activeExp.id);
        if (owner && !owner.connected) {
          pausedByDisconnect = true;
          disconnectedPlayerName = owner.name;
        }
      }
    }

    let projectedState = room.gameState;
    if (room.mode === 'race' && room.gameState && forPlayerId) {
      const viewer = room.players.find((p) => p.id === forPlayerId);
      if (viewer) {
        projectedState = projectRaceStateForExplorer(room.gameState, viewer.explorerId);
      }
    }

    return {
      code: room.code,
      mode: room.mode,
      status: room.status,
      hostPlayerId: room.hostPlayerId,
      maxPlayers: room.mode === 'race' ? 2 : this.content.config.maxPlayers,
      players: room.players.map((p) => ({ ...p })),
      pausedByDisconnect,
      disconnectedPlayerName,
      gameState: projectedState,
      lastEvents: room.lastEvents
    };
  }

  public createRoom(
    hostName: string,
    mode: RoomMode = 'coop'
  ): { ok: true; roomCode: string; playerId: string; room: RoomSnapshot } {
    const code = this.generateCode();
    const playerId = this.nextPlayerId();
    const firstExplorer = this.content.lists.explorers[0];
    const cleanName = hostName.trim().slice(0, 24) || firstExplorer.name;

    const room: InternalRoom = {
      code,
      mode,
      status: 'lobby',
      hostPlayerId: playerId,
      players: [
        {
          id: playerId,
          name: cleanName,
          explorerId: firstExplorer.id,
          ready: false,
          connected: true,
          isHost: true
        }
      ],
      gameState: null,
      lastEvents: []
    };
    this.rooms.set(code, room);
    return { ok: true, roomCode: code, playerId, room: this.getRoomSnapshot(code, playerId)! };
  }

  public setRoomMode(
    code: string,
    requesterId: string,
    mode: RoomMode
  ): { ok: true; room: RoomSnapshot } | { ok: false; error: string } {
    const room = this.rooms.get(code.trim().toUpperCase());
    if (!room) return { ok: false, error: 'Room not found.' };
    if (room.hostPlayerId !== requesterId) return { ok: false, error: 'Only the host can change room mode.' };
    if (room.status !== 'lobby') return { ok: false, error: 'Cannot change mode after the game starts.' };
    if (mode === 'race' && room.players.length > 2) {
      return { ok: false, error: 'Race Mode supports exactly 2 players.' };
    }
    room.mode = mode;
    return { ok: true, room: this.getRoomSnapshot(room.code, requesterId)! };
  }

  public joinRoom(
    rawCode: string,
    playerName: string,
    reconnectPlayerId?: string
  ): { ok: true; roomCode: string; playerId: string; room: RoomSnapshot } | { ok: false; error: string } {
    const code = rawCode.trim().toUpperCase();
    const room = this.rooms.get(code);
    if (!room) {
      return { ok: false, error: `Room "${code}" was not found.` };
    }

    // Reconnect by existing playerId
    if (reconnectPlayerId) {
      const existing = room.players.find((p) => p.id === reconnectPlayerId);
      if (existing) {
        existing.connected = true;
        return { ok: true, roomCode: code, playerId: existing.id, room: this.getRoomSnapshot(code)! };
      }
    }

    // Reconnect to a disconnected seat during an active game by matching player name
    const cleanName = playerName.trim().slice(0, 24);
    if (room.status === 'playing') {
      const disconnectedSeat = room.players.find(
        (p) => !p.connected && (cleanName.length === 0 || p.name.toLowerCase() === cleanName.toLowerCase())
      );
      if (disconnectedSeat) {
        disconnectedSeat.connected = true;
        return { ok: true, roomCode: code, playerId: disconnectedSeat.id, room: this.getRoomSnapshot(code)! };
      }
      return { ok: false, error: 'That game is already in progress.' };
    }

    const roomMaxPlayers = room.mode === 'race' ? 2 : this.content.config.maxPlayers;
    if (room.players.length >= roomMaxPlayers) {
      return { ok: false, error: `Lobby is full (maximum ${roomMaxPlayers} players).` };
    }

    const freeExplorerId = this.firstFreeExplorerId(room);
    if (!freeExplorerId) {
      return { ok: false, error: 'No explorers remain available in this lobby.' };
    }
    const expDef = this.content.explorers.get(freeExplorerId)!;
    const playerId = this.nextPlayerId();
    room.players.push({
      id: playerId,
      name: cleanName || expDef.name,
      explorerId: freeExplorerId,
      ready: false,
      connected: true,
      isHost: false
    });
    return { ok: true, roomCode: code, playerId, room: this.getRoomSnapshot(code)! };
  }

  public selectExplorer(
    code: string,
    playerId: string,
    explorerId: string
  ): { ok: true; room: RoomSnapshot } | { ok: false; error: string } {
    const room = this.rooms.get(code.trim().toUpperCase());
    if (!room) return { ok: false, error: 'Room not found.' };
    if (room.status !== 'lobby') return { ok: false, error: 'Cannot change explorers after the game starts.' };
    if (!this.content.explorers.has(explorerId)) return { ok: false, error: 'Unknown explorer.' };

    const player = room.players.find((p) => p.id === playerId);
    if (!player) return { ok: false, error: 'Player not found in room.' };

    const takenByOther = room.players.find((p) => p.id !== playerId && p.explorerId === explorerId);
    if (takenByOther) {
      return { ok: false, error: 'That explorer is already picked by another player.' };
    }

    player.explorerId = explorerId;
    return { ok: true, room: this.getRoomSnapshot(room.code)! };
  }

  public toggleReady(code: string, playerId: string): { ok: true; room: RoomSnapshot } | { ok: false; error: string } {
    const room = this.rooms.get(code.trim().toUpperCase());
    if (!room) return { ok: false, error: 'Room not found.' };
    if (room.status !== 'lobby') return { ok: false, error: 'Game already started.' };
    const player = room.players.find((p) => p.id === playerId);
    if (!player) return { ok: false, error: 'Player not found in room.' };
    player.ready = !player.ready;
    return { ok: true, room: this.getRoomSnapshot(room.code)! };
  }

  public startGame(
    code: string,
    requesterId: string,
    seed?: string
  ): { ok: true; room: RoomSnapshot } | { ok: false; error: string } {
    const room = this.rooms.get(code.trim().toUpperCase());
    if (!room) return { ok: false, error: 'Room not found.' };
    if (room.hostPlayerId !== requesterId) {
      return { ok: false, error: 'Only the host can start the game.' };
    }
    if (room.mode === 'race' && room.players.length !== 2) {
      return { ok: false, error: 'Race Mode requires exactly 2 players in the lobby.' };
    }
    if (room.players.length < this.content.config.minPlayers) {
      return { ok: false, error: 'At least one player must be in the lobby to start.' };
    }
    const explorerIds = room.players.map((p) => p.explorerId);
    if (new Set(explorerIds).size !== explorerIds.length) {
      return { ok: false, error: 'Each player must have a unique explorer.' };
    }

    const finalSeed = seed?.trim() || `hh-${room.code.toLowerCase()}-${Date.now().toString(36)}`;
    room.gameState =
      room.mode === 'race'
        ? createRaceGame({ seed: finalSeed, explorerIds, content: this.content })
        : createGame({ seed: finalSeed, explorerIds, content: this.content });
    room.status = 'playing';
    room.lastEvents = room.gameState.events.slice(-6);
    return { ok: true, room: this.getRoomSnapshot(room.code, requesterId)! };
  }

  public endGame(code: string, requesterId: string): { ok: true; room: RoomSnapshot } | { ok: false; error: string } {
    const room = this.rooms.get(code.trim().toUpperCase());
    if (!room) return { ok: false, error: 'Room not found.' };
    if (room.hostPlayerId !== requesterId) {
      return { ok: false, error: 'Only the host can end the game.' };
    }
    room.status = 'lobby';
    room.gameState = null;
    room.lastEvents = [];
    for (const p of room.players) p.ready = false;
    return { ok: true, room: this.getRoomSnapshot(room.code)! };
  }

  public markDisconnected(code: string, playerId: string): RoomSnapshot | null {
    const room = this.rooms.get(code.trim().toUpperCase());
    if (!room) return null;
    const player = room.players.find((p) => p.id === playerId);
    if (!player) return this.getRoomSnapshot(room.code);
    player.connected = false;
    return this.getRoomSnapshot(room.code);
  }

  private assertCanAct(
    room: InternalRoom,
    playerId: string
  ): { ok: true; state: GameState; explorerId: string } | { ok: false; error: string } {
    if (room.status !== 'playing' || !room.gameState) {
      return { ok: false, error: 'Game has not started.' };
    }
    if (room.gameState.status !== 'active') {
      return { ok: false, error: 'Game has already ended.' };
    }
    const activeExp = getActiveExplorer(room.gameState);
    const owner = room.players.find((p) => p.explorerId === activeExp.id);
    if (!owner) {
      return { ok: false, error: 'Active explorer has no owner.' };
    }
    if (!owner.connected) {
      return { ok: false, error: `Game paused: waiting for ${owner.name} to reconnect.` };
    }
    if (owner.id !== playerId) {
      return { ok: false, error: `It is ${owner.name}'s turn (${activeExp.name}).` };
    }
    return { ok: true, state: room.gameState, explorerId: activeExp.id };
  }

  public performAction(
    code: string,
    playerId: string,
    action:
      | { kind: 'move'; coord: Coord; confirmGamble?: boolean }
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
  ): { ok: true; room: RoomSnapshot } | { ok: false; error: string } {
    const room = this.rooms.get(code.trim().toUpperCase());
    if (!room) return { ok: false, error: 'Room not found.' };

    if (room.mode === 'race') {
      const player = room.players.find((p) => p.id === playerId);
      if (!player) return { ok: false, error: 'Player not found in room.' };
      if (room.status !== 'playing' || !room.gameState) return { ok: false, error: 'Game has not started.' };
      const disconnected = room.players.find((p) => !p.connected);
      if (disconnected) {
        return { ok: false, error: `Race paused: waiting for ${disconnected.name} to reconnect.` };
      }
      const raceRes = performRaceAction(room.gameState, player.explorerId, action, this.content);
      if (!raceRes.ok) {
        return { ok: false, error: raceRes.error ?? 'Action rejected by race rules engine.' };
      }
      room.gameState = raceRes.state;
      room.lastEvents = raceRes.events;
      return { ok: true, room: this.getRoomSnapshot(room.code, playerId)! };
    }

    const auth = this.assertCanAct(room, playerId);
    if (!auth.ok) return auth;

    let res: ActionResult;
    switch (action.kind) {
      case 'move':
        res = moveExplorerAlongPath(auth.state, auth.explorerId, action.coord, this.content, { confirmGamble: action.confirmGamble });
        break;
      case 'choose_stance':
        res = chooseStance(auth.state, auth.explorerId, action.stanceId, this.content);
        break;
      case 'play_card':
        res = playCard(auth.state, auth.explorerId, action.cardInstanceId, action.target, this.content);
        break;
      case 'basic_attack':
        res = basicStrike(auth.state, auth.explorerId, action.target, this.content);
        break;
      case 'rest':
        res = restExplorer(auth.state, auth.explorerId, this.content);
        break;
      case 'buy_market':
        res = buyMarketItem(auth.state, auth.explorerId, action.itemId, this.content);
        break;
      case 'upgrade_card':
        res = upgradeCardAtMarket(auth.state, auth.explorerId, action.cardId, action.upgradeKind, this.content);
        break;
      case 'use_healing_spring':
        res = useHealingSpring(auth.state, auth.explorerId, this.content);
        break;
      case 'adopt_pet':
        res = adoptPetAtDen(auth.state, auth.explorerId, this.content);
        break;
      case 'activate_watchtower':
        res = activateWatchtower(auth.state, auth.explorerId, this.content);
        break;
      case 'use_altar':
        res = useAltar(auth.state, auth.explorerId, this.content);
        break;
      case 'use_well':
        res = useWell(auth.state, auth.explorerId, this.content);
        break;
      case 'use_shrine':
        res = useShrine(auth.state, auth.explorerId, action.choiceId, this.content);
        break;
      case 'choose_relic':
        res = chooseRelicCard(auth.state, auth.explorerId, action.cardId, this.content);
        break;
      case 'equip_gear':
        res = equipEarnedCard(auth.state, auth.explorerId, action.cardId, action.slot, this.content);
        break;
      case 'unequip_gear':
        res = unequipGearSlot(auth.state, auth.explorerId, action.slot, this.content);
        break;
      case 'end_turn':
        res = endTurn(auth.state, this.content);
        break;
    }

    if (!res.ok) {
      return { ok: false, error: res.error ?? 'Action rejected by rules engine.' };
    }

    room.gameState = res.state;
    room.lastEvents = res.events;
    return { ok: true, room: this.getRoomSnapshot(room.code)! };
  }
}
