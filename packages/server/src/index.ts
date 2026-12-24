// Authoritative Hollowhearth Server: serves Vite client static files + /health + /ws WebSocket multiplayer.

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import { loadContent } from '@hollowhearth/engine';
import { RoomManager, type RoomSnapshot } from './roomManager.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.resolve(__dirname, '../../client/dist');
const PORT = Number(process.env.PORT || 8080);

// Read build commit from env or build-meta.json (generated before deploy)
let buildCommit = process.env.BUILD_COMMIT || '';
try {
  const metaPath = path.resolve(__dirname, '../../../build-meta.json');
  if (!buildCommit && fs.existsSync(metaPath)) {
    const parsed = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    if (typeof parsed.commit === 'string') buildCommit = parsed.commit;
  }
} catch {
  // ignore
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2'
};

const content = loadContent();
const rooms = new RoomManager(content);

interface ClientMeta {
  ws: WebSocket;
  roomCode: string | null;
  playerId: string | null;
}

const clients = new Set<ClientMeta>();

function sendJson(ws: WebSocket, payload: unknown): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function broadcastRoom(code: string): void {
  for (const c of clients) {
    if (c.roomCode === code) {
      const snap = rooms.getRoomSnapshot(code, c.playerId);
      if (snap) {
        sendJson(c.ws, { type: 'room_state', room: snap, youPlayerId: c.playerId });
      }
    }
  }
}

const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];

  if (urlPath === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(
      JSON.stringify({
        ok: true,
        service: process.env.K_SERVICE || 'local',
        revision: process.env.K_REVISION || 'local',
        commit: buildCommit || 'dev'
      })
    );
    return;
  }

  const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
  let filePath = path.resolve(DIST_DIR, rel);
  if (!filePath.startsWith(DIST_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    filePath = path.join(DIST_DIR, 'index.html');
  }

  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME[ext] || 'application/octet-stream';
  const cacheControl = ext === '.html' ? 'no-cache, no-store, must-revalidate' : 'public, max-age=3600';
  const acceptEncoding = String(req.headers['accept-encoding'] || '');
  const compressible = ext === '.js' || ext === '.css' || ext === '.html' || ext === '.json' || ext === '.svg';

  if (compressible && acceptEncoding.includes('gzip')) {
    res.writeHead(200, {
      'Content-Type': contentType,
      'Cache-Control': cacheControl,
      'Content-Encoding': 'gzip',
      Vary: 'Accept-Encoding'
    });
    fs.createReadStream(filePath).pipe(zlib.createGzip()).pipe(res);
  } else {
    res.writeHead(200, { 'Content-Type': contentType, 'Cache-Control': cacheControl });
    fs.createReadStream(filePath).pipe(res);
  }
});

const wss = new WebSocketServer({ server, path: '/ws' });

wss.on('connection', (ws) => {
  const meta: ClientMeta = { ws, roomCode: null, playerId: null };
  clients.add(meta);

  ws.on('message', (raw) => {
    let msg: any;
    try {
      msg = JSON.parse(raw.toString('utf8'));
    } catch {
      sendJson(ws, { type: 'error', message: 'Invalid JSON message.' });
      return;
    }

    switch (msg?.type) {
      case 'create_room': {
        const mode = msg.mode === 'race' ? 'race' : 'coop';
        const res = rooms.createRoom(String(msg.name ?? ''), mode);
        meta.roomCode = res.roomCode;
        meta.playerId = res.playerId;
        sendJson(ws, { type: 'joined', roomCode: res.roomCode, playerId: res.playerId, room: res.room });
        broadcastRoom(res.roomCode);
        break;
      }
      case 'set_mode': {
        if (!meta.roomCode || !meta.playerId) return;
        const mode = msg.mode === 'race' ? 'race' : 'coop';
        const res = rooms.setRoomMode(meta.roomCode, meta.playerId, mode);
        if (!res.ok) {
          sendJson(ws, { type: 'error', message: res.error });
          return;
        }
        broadcastRoom(meta.roomCode);
        break;
      }
      case 'join_room': {
        const res = rooms.joinRoom(String(msg.code ?? ''), String(msg.name ?? ''), msg.playerId ? String(msg.playerId) : undefined);
        if (!res.ok) {
          sendJson(ws, { type: 'error', message: res.error });
          return;
        }
        meta.roomCode = res.roomCode;
        meta.playerId = res.playerId;
        const mySnap = rooms.getRoomSnapshot(res.roomCode, res.playerId) ?? res.room;
        sendJson(ws, { type: 'joined', roomCode: res.roomCode, playerId: res.playerId, room: mySnap });
        broadcastRoom(res.roomCode);
        break;
      }
      case 'select_explorer': {
        if (!meta.roomCode || !meta.playerId) return;
        const res = rooms.selectExplorer(meta.roomCode, meta.playerId, String(msg.explorerId ?? ''));
        if (!res.ok) {
          sendJson(ws, { type: 'error', message: res.error });
          return;
        }
        broadcastRoom(meta.roomCode);
        break;
      }
      case 'toggle_ready': {
        if (!meta.roomCode || !meta.playerId) return;
        const res = rooms.toggleReady(meta.roomCode, meta.playerId);
        if (!res.ok) {
          sendJson(ws, { type: 'error', message: res.error });
          return;
        }
        broadcastRoom(meta.roomCode);
        break;
      }
      case 'start_game': {
        if (!meta.roomCode || !meta.playerId) return;
        const res = rooms.startGame(meta.roomCode, meta.playerId, msg.seed ? String(msg.seed) : undefined);
        if (!res.ok) {
          sendJson(ws, { type: 'error', message: res.error });
          return;
        }
        broadcastRoom(meta.roomCode);
        break;
      }
      case 'end_game': {
        if (!meta.roomCode || !meta.playerId) return;
        const res = rooms.endGame(meta.roomCode, meta.playerId);
        if (!res.ok) {
          sendJson(ws, { type: 'error', message: res.error });
          return;
        }
        broadcastRoom(meta.roomCode);
        break;
      }
      case 'action': {
        if (!meta.roomCode || !meta.playerId || !msg.action) return;
        const res = rooms.performAction(meta.roomCode, meta.playerId, msg.action);
        if (!res.ok) {
          sendJson(ws, { type: 'error', message: res.error });
          return;
        }
        broadcastRoom(meta.roomCode);
        break;
      }
      default:
        sendJson(ws, { type: 'error', message: 'Unknown message type.' });
    }
  });

  ws.on('close', () => {
    clients.delete(meta);
    if (meta.roomCode && meta.playerId) {
      const snap = rooms.markDisconnected(meta.roomCode, meta.playerId);
      if (snap) broadcastRoom(meta.roomCode);
    }
  });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(
    `[hollowhearth-server] serving ${DIST_DIR} + /ws on port ${PORT} (revision=${process.env.K_REVISION || 'local'}, commit=${buildCommit || 'dev'})`
  );
});
