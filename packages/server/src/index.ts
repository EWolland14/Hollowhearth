// M8: Express + Socket.IO authoritative game server for Hollowhearth with hollowhearth-db persistence.

import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import { Server as SocketIOServer } from 'socket.io';
import { loadDefaultContent } from '@hollowhearth/engine';
import { RoomManager, type RoomManagerOptions } from './roomManager.js';
import { HollowhearthDatabase, type DatabaseOptions } from './db.js';

export interface HollowhearthServerOptions extends RoomManagerOptions {
  dbOptions?: DatabaseOptions;
}

export interface HollowhearthServer {
  app: express.Express;
  httpServer: http.Server;
  io: SocketIOServer;
  rooms: RoomManager;
  db: HollowhearthDatabase;
  close: () => Promise<void>;
}

export function createHollowhearthServer(options: HollowhearthServerOptions = {}): HollowhearthServer {
  const app = express();
  app.use(cors());
  app.use(express.json());

  const httpServer = http.createServer(app);
  const io = new SocketIOServer(httpServer, {
    cors: { origin: '*' }
  });

  const content = options.content ?? loadDefaultContent();
  const db = options.db ?? new HollowhearthDatabase(options.dbOptions);
  const rooms = new RoomManager(io, { ...options, content, db });

  io.on('connection', (socket) => {
    rooms.attachSocket(socket);
  });

  app.get('/api/health', async (_req, res) => {
    await db.ready();
    res.json({
      ok: true,
      version: content.config.version,
      rooms: rooms.rooms.size,
      database: { name: db.databaseName, backend: db.backend }
    });
  });

  app.get('/api/rooms', (_req, res) => {
    res.json({ rooms: rooms.getPublicRoomList() });
  });

  app.get('/api/content', (_req, res) => {
    res.json({
      config: content.config,
      characters: content.lists.characters,
      activeCharacters: content.lists.activeCharacters,
      cards: content.lists.cards,
      items: content.lists.items,
      monsters: content.lists.monsters,
      biomes: content.lists.biomes,
      bossParts: content.lists.bossParts,
      bossAbilities: content.lists.bossAbilities,
      buildings: content.lists.buildings,
      locations: content.lists.locations,
      spells: content.lists.spells,
      events: content.lists.events,
      traitorAbilities: content.lists.traitorAbilities,
      campsiteUpgrades: content.lists.campsiteUpgrades
    });
  });

  // Historical Scoring & Match Archive
  app.get('/api/history/matches', async (req, res) => {
    try {
      const limit = Math.min(100, Math.max(1, Number(req.query.limit ?? 25)));
      const matches = await db.getRecentMatches(limit);
      res.json({ ok: true, database: db.databaseName, backend: db.backend, matches });
    } catch (err) {
      res.status(500).json({ ok: false, error: (err as Error).message });
    }
  });

  app.get('/api/history/matches/:matchId', async (req, res) => {
    try {
      const match = await db.getMatchById(req.params.matchId);
      if (!match) return res.status(404).json({ ok: false, error: 'Match not found.' });
      res.json({ ok: true, match });
    } catch (err) {
      res.status(500).json({ ok: false, error: (err as Error).message });
    }
  });

  // Explorer Career Chronicles
  app.get('/api/history/explorers', async (req, res) => {
    try {
      const limit = Math.min(100, Math.max(1, Number(req.query.limit ?? 30)));
      const profiles = await db.getExplorerProfiles(limit);
      res.json({ ok: true, profiles });
    } catch (err) {
      res.status(500).json({ ok: false, error: (err as Error).message });
    }
  });

  app.get('/api/history/explorers/:name', async (req, res) => {
    try {
      const profile = await db.getExplorerProfileByKey(req.params.name);
      res.json({ ok: true, profile });
    } catch (err) {
      res.status(500).json({ ok: false, error: (err as Error).message });
    }
  });

  // Bestiary & Hollow World Discovery Codex
  app.get('/api/history/bestiary', async (_req, res) => {
    try {
      const discoveries = await db.getBestiaryDiscoveries();
      res.json({ ok: true, discoveries });
    } catch (err) {
      res.status(500).json({ ok: false, error: (err as Error).message });
    }
  });

  // Live Balance & Designer Telemetry
  app.get('/api/history/telemetry', async (_req, res) => {
    try {
      const telemetry = await db.getBalanceTelemetry();
      res.json({ ok: true, telemetry });
    } catch (err) {
      res.status(500).json({ ok: false, error: (err as Error).message });
    }
  });

  // Serve built frontend bundle if present
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const clientDistCandidates = [
    path.resolve(process.cwd(), 'packages/client/dist'),
    path.resolve(process.cwd(), '../client/dist'),
    path.resolve(__dirname, '../../../client/dist'),
    path.resolve(__dirname, '../../../../../client/dist'),
    path.resolve(__dirname, '../../../../../../packages/client/dist')
  ];
  const clientDist = clientDistCandidates.find((p) => fs.existsSync(path.join(p, 'index.html')));
  if (clientDist) {
    app.use(express.static(clientDist));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/') || req.path.startsWith('/socket.io')) return next();
      res.sendFile(path.join(clientDist, 'index.html'));
    });
  }

  return {
    app,
    httpServer,
    io,
    rooms,
    db,
    close: async () => {
      rooms.dispose();
      await new Promise<void>((resolve) => io.close(() => resolve()));
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
      await db.close();
    }
  };
}

// Start standalone when executed directly
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const port = Number(process.env.PORT ?? 3001);
  const srv = createHollowhearthServer();
  srv.httpServer.listen(port, '0.0.0.0', () => {
    console.log(`Hollowhearth authoritative server listening on http://0.0.0.0:${port}`);
  });
}
