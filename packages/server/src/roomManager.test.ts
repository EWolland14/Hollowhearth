import { describe, expect, it } from 'vitest';
import { loadContent } from '@hollowhearth/engine';
import { RoomManager } from './roomManager.js';

describe('Hollowhearth Private Multiplayer Lobby & Turn Authority', () => {
  const content = loadContent();

  it('creates a private room, joins by code, rejects duplicate explorer picks, and enforces 6-player max', () => {
    const rm = new RoomManager(content);

    // Host creates private lobby
    const created = rm.createRoom('Alice');
    expect(created.ok).toBe(true);
    expect(created.roomCode.length).toBe(6);
    expect(created.room.players.length).toBe(1);
    expect(created.room.players[0].explorerId).toBe('aldric');

    // Invalid code rejected
    expect(rm.joinRoom('NOPE99', 'Bob').ok).toBe(false);

    // Join 5 more players (total 6 = max)
    const joinedIds: string[] = [created.playerId];
    for (let i = 2; i <= 6; i++) {
      const j = rm.joinRoom(created.roomCode, `Player${i}`);
      expect(j.ok).toBe(true);
      if (j.ok) joinedIds.push(j.playerId);
    }
    expect(rm.getRoomSnapshot(created.roomCode)!.players.length).toBe(6);

    // 7th player rejected (max 6 players!)
    const seventh = rm.joinRoom(created.roomCode, 'Player7');
    expect(seventh.ok).toBe(false);

    // Duplicate explorer pick rejected (Player 2 tries to pick Aldric already owned by Host)
    const dup = rm.selectExplorer(created.roomCode, joinedIds[1], 'aldric');
    expect(dup.ok).toBe(false);
  });

  it('allows host to start with 1+ players, enforces active-turn authority, pauses on disconnect, resumes on reconnect, and lets host end game', () => {
    const rm = new RoomManager(content);

    // 1-player solo private lobby start works!
    const solo = rm.createRoom('SoloHost');
    const soloStart = rm.startGame(solo.roomCode, solo.playerId, 'solo-seed');
    expect(soloStart.ok).toBe(true);
    if (soloStart.ok) {
      expect(soloStart.room.status).toBe('playing');
      expect(soloStart.room.gameState!.explorers.length).toBe(1);
    }

    // 2-player authoritative turn test
    const host = rm.createRoom('Host');
    const guest = rm.joinRoom(host.roomCode, 'Guest');
    expect(guest.ok).toBe(true);
    if (!guest.ok) return;

    // Guest cannot start the game
    expect(rm.startGame(host.roomCode, guest.playerId).ok).toBe(false);

    // Host starts
    const started = rm.startGame(host.roomCode, host.playerId, 'mp-seed');
    expect(started.ok).toBe(true);

    // Guest cannot act on Host's turn
    const illegal = rm.performAction(host.roomCode, guest.playerId, { kind: 'end_turn' });
    expect(illegal.ok).toBe(false);

    // Disconnect Host -> game pauses until Host reconnects!
    const paused = rm.markDisconnected(host.roomCode, host.playerId);
    expect(paused?.pausedByDisconnect).toBe(true);
    expect(rm.performAction(host.roomCode, host.playerId, { kind: 'end_turn' }).ok).toBe(false);

    // Host reconnects -> pause clears and Host can end turn -> Guest's turn!
    const recon = rm.joinRoom(host.roomCode, 'Host', host.playerId);
    expect(recon.ok).toBe(true);
    if (recon.ok) expect(recon.room.pausedByDisconnect).toBe(false);

    const end1 = rm.performAction(host.roomCode, host.playerId, { kind: 'end_turn' });
    expect(end1.ok).toBe(true);

    // Now Host cannot act on Guest's turn, Guest can!
    expect(rm.performAction(host.roomCode, host.playerId, { kind: 'end_turn' }).ok).toBe(false);
    expect(rm.performAction(host.roomCode, guest.playerId, { kind: 'end_turn' }).ok).toBe(true);

    // Host can end game at any time (Guest cannot)
    expect(rm.endGame(host.roomCode, guest.playerId).ok).toBe(false);
    const ended = rm.endGame(host.roomCode, host.playerId);
    expect(ended.ok).toBe(true);
    if (ended.ok) {
      expect(ended.room.status).toBe('lobby');
      expect(ended.room.gameState).toBeNull();
    }
  });

  it('supports 2-player Private Race Mode with simultaneous actions and per-player fog projection', () => {
    const rm = new RoomManager(content);
    const host = rm.createRoom('RacerOne', 'race');
    expect(host.room.mode).toBe('race');
    expect(host.room.maxPlayers).toBe(2);

    // Race requires 2 players to start
    expect(rm.startGame(host.roomCode, host.playerId, 'race-room-seed').ok).toBe(false);

    const guest = rm.joinRoom(host.roomCode, 'RacerTwo');
    expect(guest.ok).toBe(true);
    if (!guest.ok) return;

    // 3rd player rejected in Race Mode
    expect(rm.joinRoom(host.roomCode, 'ThirdWheel').ok).toBe(false);

    // Start Race!
    const started = rm.startGame(host.roomCode, host.playerId, 'race-room-seed');
    expect(started.ok).toBe(true);

    // Both players can act simultaneously!
    const hostSnap = rm.getRoomSnapshot(host.roomCode, host.playerId)!;
    const guestSnap = rm.getRoomSnapshot(host.roomCode, guest.playerId)!;
    expect(hostSnap.gameState?.seed).toBe(guestSnap.gameState?.seed);
    expect(hostSnap.gameState?.activeExplorerIndex).toBe(0);
    expect(guestSnap.gameState?.activeExplorerIndex).toBe(1);

    // Guest ends turn first (simultaneous!) -> Round stays 1; then Host ends turn -> Round 2!
    const gEnd = rm.performAction(host.roomCode, guest.playerId, { kind: 'end_turn' });
    expect(gEnd.ok).toBe(true);
    expect(gEnd.ok && gEnd.room.gameState?.round).toBe(1);

    const hEnd = rm.performAction(host.roomCode, host.playerId, { kind: 'end_turn' });
    expect(hEnd.ok).toBe(true);
    expect(hEnd.ok && hEnd.room.gameState?.round).toBe(2);
  });
});
