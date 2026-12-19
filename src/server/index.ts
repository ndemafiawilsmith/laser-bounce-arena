import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Server } from 'socket.io';
import { ClientToServer, ServerToClient } from '../shared/types';
import { Leaderboard } from './leaderboard';
import { Lobby } from './lobby';

const PORT = Number(process.env.PORT ?? 3000);
const HOST = process.env.HOST ?? '0.0.0.0';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const CLIENT_DIR = process.env.CLIENT_DIR ?? path.join(ROOT, 'dist/client');
const DATA_FILE = process.env.LEADERBOARD_FILE ?? path.join(ROOT, 'data/leaderboard.json');

const app = express();
app.disable('x-powered-by');
const server = http.createServer(app);

const io = new Server<ClientToServer, ServerToClient>(server, {
  // WebSocket first; long-polling fallback for restrictive mobile carriers / proxies.
  transports: ['websocket', 'polling'],
  // Generous heartbeats: mobile links (e.g. 3G/4G in Lagos) can stall for seconds without dying.
  pingInterval: 10_000,
  pingTimeout: 25_000,
  maxHttpBufferSize: 16 * 1024,
  cors: process.env.CORS_ORIGIN ? { origin: process.env.CORS_ORIGIN.split(',') } : undefined,
});

const leaderboard = new Leaderboard(DATA_FILE);
const lobby = new Lobby(io, leaderboard);

let lbTimer: NodeJS.Timeout | null = null;
leaderboard.onChange(() => {
  if (lbTimer) return;
  lbTimer = setTimeout(() => {
    lbTimer = null;
    io.emit('leaderboard', leaderboard.top());
  }, 1000);
});

io.on('connection', (socket) => lobby.attach(socket));

app.get('/api/health', (_req, res) => res.json({ ok: true, uptime: process.uptime() }));
app.get('/api/leaderboard', (_req, res) => {
  res.set('Cache-Control', 'public, max-age=5');
  res.json(leaderboard.top(100));
});

if (fs.existsSync(CLIENT_DIR)) {
  app.use(
    '/assets',
    express.static(path.join(CLIENT_DIR, 'assets'), { immutable: true, maxAge: '365d' }),
  );
  app.use(express.static(CLIENT_DIR, { maxAge: '5m' }));
  app.get('*', (_req, res) => res.sendFile(path.join(CLIENT_DIR, 'index.html')));
} else {
  app.get('/', (_req, res) =>
    res.type('text').send('Laser Bounce Arena server running. Client not built — use `npm run dev` (Vite on :5173) or `npm run build`.'),
  );
}

server.listen(PORT, HOST, () => {
  console.log(`[server] Laser Bounce Arena listening on http://${HOST}:${PORT}`);
});

function shutdown() {
  console.log('[server] shutting down');
  leaderboard.flush();
  io.close();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
