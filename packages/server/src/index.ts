// M8: Express + Socket.IO authoritative game server for Hollowhearth.

import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import { Server as SocketIOServer } from 'socket.io';
import { loadDefaultContent } from '@hollowhearth/engine';
import { RoomManager, type RoomManagerOptions } from './roomManager.js';

export interface HollowhearthServer {
  app: express.Express;
  httpServer: http.Server;
  io: SocketIOServer;
  rooms: RoomManager;
  close: () => Promise<void>;
}

export function createHollowhearthServer(options: RoomManagerOptions = {}): HollowhearthServer {
  const app = express();
  app.use(cors());
  app.use(express.json());

  const httpServer = http.createServer(app);
  const io = new SocketIOServer(httpServer, {
    cors: { origin: '*' }
  });

  const content = options.content ?? loadDefaultContent();
  const rooms = new RoomManager(io, { ...options, content });

  io.on('connection', (socket) => {
    rooms.attachSocket(socket);
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, version: content.config.version, rooms: rooms.rooms.size });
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
      bossAbilities: content.lists.bossAbilities,
      buildings: content.lists.buildings,
      locations: content.lists.locations,
      spells: content.lists.spells,
      events: content.lists.events,
      traitorAbilities: content.lists.traitorAbilities,
      campsiteUpgrades: content.lists.campsiteUpgrades
    });
  });

  // Serve built frontend bundle if present
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const clientDistCandidates = [
    path.resolve(process.cwd(), 'packages/client/dist'),
    path.resolve(__dirname, '../../../client/dist'),
    path.resolve(__dirname, '../../../../../packages/client/dist')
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
    close: async () => {
      rooms.dispose();
      await new Promise<void>((resolve) => io.close(() => resolve()));
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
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
