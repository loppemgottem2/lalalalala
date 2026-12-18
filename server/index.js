// Game server: serves the built client and runs online matches over
// WebSockets at /ws.
//   npm run dev    -> Vite dev server (hot reload) + game server on one port
//   npm start      -> serves ./dist (run `npm run build` first)

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { loadPhysics } from '../src/shared/physics.js';
import { MSG } from '../src/shared/protocol.js';
import { RoomManager, sanitizeProfile } from './rooms.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const DEV = process.argv.includes('--dev');
const PORT = Number(process.env.PORT) || 3000;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
};

function serveStatic(req, res) {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/healthz') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true, ...manager.stats() }));
    return;
  }
  let file;
  try {
    file = path.normalize(path.join(DIST, decodeURIComponent(url.pathname)));
  } catch {
    res.writeHead(400);
    res.end();
    return;
  }
  if (file !== DIST && !file.startsWith(DIST + path.sep)) {
    res.writeHead(403);
    res.end();
    return;
  }
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(DIST, 'index.html');
  if (!fs.existsSync(file)) {
    res.writeHead(500, { 'content-type': 'text/plain' });
    res.end('Client not built. Run `npm run build` first (or `npm run dev`).');
    return;
  }
  const ext = path.extname(file);
  const headers = { 'content-type': MIME[ext] || 'application/octet-stream' };
  if (file.includes(`${path.sep}assets${path.sep}`)) headers['cache-control'] = 'public, max-age=31536000, immutable';
  res.writeHead(200, headers);
  fs.createReadStream(file).pipe(res);
}

const R = await loadPhysics();
const manager = new RoomManager(R);

let handler = serveStatic;
const server = http.createServer((req, res) => handler(req, res));

if (DEV) {
  const { createServer } = await import('vite');
  const vite = await createServer({
    root: ROOT,
    server: { middlewareMode: true, hmr: { server } },
    appType: 'spa',
  });
  handler = (req, res) => {
    if (req.url.startsWith('/healthz')) return serveStatic(req, res);
    vite.middlewares(req, res);
  };
}

// ------------------------------------------------------------------ sockets

const wss = new WebSocketServer({ noServer: true, maxPayload: 8 * 1024 });
server.on('upgrade', (req, socket, head) => {
  const { pathname } = new URL(req.url, 'http://x');
  if (pathname !== '/ws') return; // leave other upgrades (e.g. Vite HMR) alone
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
});

let nextClientId = 1;
wss.on('connection', (ws) => {
  const client = { id: nextClientId++, ws, profile: sanitizeProfile(), room: null };
  ws.send(JSON.stringify({ t: MSG.WELCOME, id: client.id, ...manager.stats() }));

  ws.on('message', (data, isBinary) => {
    if (isBinary) return;
    let msg;
    try {
      msg = JSON.parse(data.toString());
    } catch {
      return;
    }
    if (!msg || typeof msg.t !== 'string') return;
    try {
      handleMessage(client, msg);
    } catch (err) {
      console.error('message error', msg.t, err);
    }
  });
  ws.on('close', () => manager.leave(client));
  ws.on('error', () => manager.leave(client));
});

function handleMessage(client, msg) {
  const { ws } = client;
  switch (msg.t) {
    case MSG.HELLO:
      client.profile = sanitizeProfile(msg);
      break;
    case MSG.QUICK:
      manager.quickMatch(client);
      break;
    case MSG.CREATE:
      manager.create(client, msg.mode, msg.bots);
      break;
    case MSG.JOIN:
      manager.join(client, msg.code);
      break;
    case MSG.START:
      manager.startRoom(client);
      break;
    case MSG.LEAVE:
      manager.leave(client);
      break;
    case MSG.THROW:
      if (client.room) client.room.handleThrow(client, msg);
      break;
    case MSG.REMATCH:
      if (client.room) client.room.handleRematch(client);
      break;
    case MSG.PING:
      ws.send(
        JSON.stringify({ t: MSG.PONG, ts: msg.ts, clock: client.room?.sim ? client.room.sim.clock : 0 }),
      );
      break;
    default:
      break;
  }
}

// drop dead connections
setInterval(() => {
  for (const ws of wss.clients) {
    if (ws._htAlive === false) {
      ws.terminate();
      continue;
    }
    ws._htAlive = false;
    ws.ping();
  }
}, 15000);
wss.on('connection', (ws) => {
  ws._htAlive = true;
  ws.on('pong', () => (ws._htAlive = true));
});

// ------------------------------------------------------------------ game loop

let last = performance.now();
setInterval(() => {
  const now = performance.now();
  const dt = Math.min(0.25, (now - last) / 1000);
  last = now;
  manager.update(dt);
}, 1000 / 120);

server.listen(PORT, () => {
  console.log(`Head Toss server on http://localhost:${PORT}${DEV ? ' (dev)' : ''}`);
});
