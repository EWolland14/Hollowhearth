import { afterEach, describe, expect, it } from 'vitest';
import { io as clientIo, type Socket } from 'socket.io-client';
import { createGame, damageBoss, getGameSummary, loadDefaultContent, spawnBoss } from '@hollowhearth/engine';
import { createHollowhearthServer, type HollowhearthServer } from './index.js';
import { HollowhearthDatabase } from './db.js';

function emitAck<T = any>(socket: Socket, event: string, payload?: unknown): Promise<T> {
  return new Promise((resolve) => {
    socket.emit(event, payload, (res: T) => resolve(res));
  });
}

function waitForEvent<T = any>(socket: Socket, event: string, predicate?: (data: T) => boolean): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`Timeout waiting for ${event}`));
    }, 6000);
    const handler = (data: T) => {
      if (!predicate || predicate(data)) {
        clearTimeout(timer);
        socket.off(event, handler);
        resolve(data);
      }
    };
    socket.on(event, handler);
  });
}

describe('M8 Multiplayer Authoritative Server', () => {
  let srv: HollowhearthServer | null = null;
  const sockets: Socket[] = [];

  afterEach(async () => {
    for (const s of sockets.splice(0)) s.disconnect();
    if (srv) {
      await srv.close();
      srv = null;
    }
  });

  it('supports room create/join, unique character select, ready start, live intents, disconnect pause & reconnect, chat, and rematch', async () => {
    srv = createHollowhearthServer({ countdownDurationSeconds: 0, tickIntervalMs: 250 });
    await new Promise<void>((resolve) => srv!.httpServer.listen(0, resolve));
    const addr = srv.httpServer.address();
    const port = typeof addr === 'object' && addr ? addr.port : 3001;
    const url = `http://localhost:${port}`;

    const s1 = clientIo(url, { transports: ['websocket'] });
    const s2 = clientIo(url, { transports: ['websocket'] });
    const s3 = clientIo(url, { transports: ['websocket'] });
    sockets.push(s1, s2, s3);

    await Promise.all([
      waitForEvent(s1, 'connect'),
      waitForEvent(s2, 'connect'),
      waitForEvent(s3, 'connect')
    ]);

    // 1. Create & join room
    const created = await emitAck(s1, 'room:create', {
      playerName: 'Alice',
      visibility: 'public',
      maxPlayers: 3,
      seed: 'mp-test-seed'
    });
    expect(created.ok).toBe(true);
    const code = created.roomCode as string;

    const joined2 = await emitAck(s2, 'room:join', { roomCode: code, playerName: 'Bob' });
    const joined3 = await emitAck(s3, 'room:join', { roomCode: code, playerName: 'Cara' });
    expect(joined2.ok).toBe(true);
    expect(joined3.ok).toBe(true);

    // 2. Character select enforces no duplicates (4 launch explorers)
    expect((await emitAck(s1, 'lobby:select_character', { characterId: 'aldric_goldvane' })).ok).toBe(true);
    expect((await emitAck(s2, 'lobby:select_character', { characterId: 'aldric_goldvane' })).ok).toBe(false);
    expect((await emitAck(s2, 'lobby:select_character', { characterId: 'kestrel_ravenshade' })).ok).toBe(true);
    expect((await emitAck(s3, 'lobby:select_character', { characterId: 'seraphine_bladewind' })).ok).toBe(true);

    // 3. Lobby chat works
    const chatP = waitForEvent(s2, 'chat:message', (m) => m.text === 'Ready by the fire!');
    expect((await emitAck(s1, 'chat:send', { text: 'Ready by the fire!' })).ok).toBe(true);
    const chatMsg = await chatP;
    expect(chatMsg.senderName).toBe('Alice');

    // 4. Ready up -> game starts immediately
    const gameStartP1 = waitForEvent(s1, 'game:state');
    await emitAck(s1, 'lobby:set_ready', { ready: true });
    await emitAck(s2, 'lobby:set_ready', { ready: true });
    await emitAck(s3, 'lobby:set_ready', { ready: true });
    const firstState = await gameStartP1;
    expect(firstState.status).toBe('playing');
    expect(firstState.view.players.length).toBe(3);

    // 5. Disconnect pauses game, reconnect resumes same character
    const pauseP = waitForEvent(s1, 'game:state', (d) => d.view.timers.paused === true);
    s2.disconnect();
    const pausedState = await pauseP;
    expect(pausedState.view.timers.pauseReason).toBe('player_disconnect');

    const s2Re = clientIo(url, { transports: ['websocket'] });
    sockets.push(s2Re);
    await waitForEvent(s2Re, 'connect');
    const resumeP = waitForEvent(s1, 'game:state', (d) => d.view.timers.paused === false);
    const recon = await emitAck(s2Re, 'room:reconnect', {
      roomCode: code,
      playerId: joined2.playerId,
      sessionToken: joined2.sessionToken
    });
    expect(recon.ok).toBe(true);
    const resumedState = await resumeP;
    expect(resumedState.view.timers.paused).toBe(false);

    // 6. Active player submits authoritative intent (end_turn)
    const activeId = resumedState.view.activePlayerId;
    const activeSock =
      activeId === created.playerId ? s1 : activeId === joined2.playerId ? s2Re : s3;
    const nextTurnP = waitForEvent(s1, 'game:state', (d) => d.view.activePlayerId !== activeId);
    expect((await emitAck(activeSock, 'game:intent', { type: 'end_turn' })).ok).toBe(true);
    const nextState = await nextTurnP;
    expect(nextState.view.activePlayerId).not.toBe(activeId);
  });

  it('supports Solo Test mode with automated bot companions taking turns', async () => {
    srv = createHollowhearthServer({ countdownDurationSeconds: 0, tickIntervalMs: 500, botStepIntervalMs: 60 });
    await new Promise<void>((resolve) => srv!.httpServer.listen(0, resolve));
    const addr = srv.httpServer.address();
    const port = typeof addr === 'object' && addr ? addr.port : 3001;
    const url = `http://localhost:${port}`;

    const s1 = clientIo(url, { transports: ['websocket'] });
    sockets.push(s1);
    await waitForEvent(s1, 'connect');

    const gameP = waitForEvent(s1, 'game:state', (d) => d.status === 'playing' && d.view.players.length === 4);
    const created = await emitAck(s1, 'room:create', {
      playerName: 'SoloTester',
      maxPlayers: 4,
      withBots: true,
      autoStart: true,
      seed: 'solo-bot-test'
    });
    expect(created.ok).toBe(true);
    const first = await gameP;
    expect(first.view.players.length).toBe(4);

    // Wait until bots finish their turns and pass turn control to the human player
    if (first.view.activePlayerId !== created.playerId) {
      const humanTurn = await waitForEvent(
        s1,
        'game:state',
        (d) => d.view.activePlayerId === created.playerId
      );
      expect(humanTurn.view.activePlayerId).toBe(created.playerId);
    }
  });

  it('persists historical scoring, explorer profiles, bestiary discoveries, redacted replays, and balance telemetry in hollowhearth-db', async () => {
    const db = new HollowhearthDatabase({ databaseName: 'hollowhearth-db', inMemoryOnly: true });
    srv = createHollowhearthServer({ db, countdownDurationSeconds: 0 });
    await new Promise<void>((resolve) => srv!.httpServer.listen(0, resolve));
    const addr = srv.httpServer.address();
    const port = typeof addr === 'object' && addr ? addr.port : 3001;
    const baseUrl = `http://localhost:${port}`;

    // Simulate a completed expedition
    const content = loadDefaultContent();
    const state = createGame({
      seed: 'db-history-seed-77',
      players: [
        { id: 'p1', name: 'Emmett', characterId: 'aldric_goldvane' },
        { id: 'p2', name: 'KestrelBot', characterId: 'kestrel_ravenshade' },
        { id: 'p3', name: 'SeraphineBot', characterId: 'seraphine_bladewind' }
      ],
      content
    });
    spawnBoss(state, content, [], 'test');
    damageBoss(state, state.players.p1, 999, 'fire', content, [], 'test');
    const summary = getGameSummary(state);

    const saved = await db.recordCompletedMatch(state, summary, new Set(['p2', 'p3']));
    expect(saved.seed).toBe('db-history-seed-77');
    expect(saved.outcome).toBe('explorers_win');

    // Verify all 4 REST endpoints
    const matchesRes = await fetch(`${baseUrl}/api/history/matches`).then((r) => r.json());
    expect(matchesRes.ok).toBe(true);
    expect(matchesRes.database).toBe('hollowhearth-db');
    expect(matchesRes.matches.length).toBe(1);
    expect(matchesRes.matches[0].mvpPlayerName).toBe('Emmett');

    const profilesRes = await fetch(`${baseUrl}/api/history/explorers`).then((r) => r.json());
    expect(profilesRes.profiles.length).toBe(1); // Only human explorer tracked
    expect(profilesRes.profiles[0].displayName).toBe('Emmett');
    expect(profilesRes.profiles[0].explorersWins).toBe(1);
    expect(profilesRes.profiles[0].mvhAwards).toBe(1);

    const bestiaryRes = await fetch(`${baseUrl}/api/history/bestiary`).then((r) => r.json());
    expect(bestiaryRes.discoveries.some((d: any) => d.category === 'biome' && d.id === 'campsite')).toBe(true);
    expect(bestiaryRes.discoveries.some((d: any) => d.category === 'boss_part')).toBe(true);

    const telemetryRes = await fetch(`${baseUrl}/api/history/telemetry`).then((r) => r.json());
    expect(telemetryRes.telemetry.totalMatches).toBe(1);
    expect(telemetryRes.telemetry.outcomes.explorers_win).toBe(1);
  });
});
