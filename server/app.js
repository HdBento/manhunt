import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import cors from 'cors';
import { Server as SocketServer } from 'socket.io';
import { loadConfig } from './config.js';
import { openDatabase } from './db.js';
import { GameManager } from './gameManager.js';
import { createAuthMiddleware } from './auth.js';
import { setupRealtime } from './realtime.js';
import { createApiRouter } from './routes.js';
import { createTtsService } from './tts.js';
import {
  createProtocolMiddleware, HEADER_SERVER_PROTOCOL, HEADER_MIN_PROTOCOL, HEADER_SERVER_VERSION,
} from './protocol.js';

export async function createManhuntServer(options = {}) {
  const config = loadConfig(options);
  const db = openDatabase(config.dbPath);
  const tts = options.tts ?? createTtsService(config, options.ttsOptions || {});
  const manager = new GameManager({ db, config, tts });

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(cors({
    origin: true,
    credentials: false,
    exposedHeaders: [HEADER_SERVER_PROTOCOL, HEADER_MIN_PROTOCOL, HEADER_SERVER_VERSION],
  }));
  app.use(express.json({ limit: '1mb' }));
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Permissions-Policy', 'geolocation=(self), camera=(self), microphone=(self)');
    next();
  });
  app.use(createProtocolMiddleware());

  const server = http.createServer(app);
  const io = new SocketServer(server, {
    cors: { origin: true, methods: ['GET', 'POST'] },
    maxHttpBufferSize: 12 * 1024 * 1024,
    pingInterval: 20000,
    pingTimeout: 25000,
  });
  manager.setIo(io);

  const { authRequired, resolveToken } = createAuthMiddleware({ db, jwtSecret: config.jwtSecret });
  const getUserFreshStmt = db.prepare('SELECT * FROM users WHERE id = ?');
  setupRealtime({ io, manager, resolveToken, getUserFresh: (id) => getUserFreshStmt.get(id) });

  const notifyUser = (userId, event, payload) => {
    io.to(`user:${userId}`).emit(event, payload);
  };

  const api = createApiRouter({ db, manager, games: manager, io, config, authRequired, notifyUser, tts });
  app.use('/api', api);

  // APK downloads (built native artifacts live in /release).
  const releaseDir = path.join(config.rootDir, 'release');
  if (fs.existsSync(releaseDir)) {
    app.use('/downloads', express.static(releaseDir, {
      setHeaders(res, filePath) {
        if (filePath.endsWith('.apk')) {
          res.setHeader('Content-Type', 'application/vnd.android.package-archive');
          res.setHeader('Content-Disposition', `attachment; filename="${path.basename(filePath)}"`);
        }
        res.setHeader('Cache-Control', 'public, max-age=300');
      },
    }));
  }

  if (config.serveWeb && fs.existsSync(path.join(config.distDir, 'index.html'))) {
    // Companion field kit (/field-kit/): static offline PWA (POV HUD recorder + edit timeline) with its own service worker.
    const fieldKitDir = path.join(config.distDir, 'field-kit');
    if (fs.existsSync(path.join(fieldKitDir, 'index.html'))) {
      app.use('/field-kit', express.static(fieldKitDir, {
        index: 'index.html',
        setHeaders(res, filePath) {
          if (filePath.endsWith('index.html') || filePath.endsWith('sw.js') || filePath.endsWith('manifest.webmanifest')) {
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      }));
    }
    app.use(express.static(config.distDir, {
      index: false,
      setHeaders(res, filePath) {
        if (filePath.endsWith('sw.js') || filePath.endsWith('manifest.webmanifest') || filePath.endsWith('index.html')) {
          res.setHeader('Cache-Control', 'no-cache');
        } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        }
      },
    }));
    const spaFallback = (req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') return next();
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(config.distDir, 'index.html'));
    };
    app.get(/^(?!\/api(?:\/|$)|\/socket\.io).*/, spaFallback);
    app.head(/^(?!\/api(?:\/|$)|\/socket\.io).*/, spaFallback);
  } else {
    app.get('/', (req, res) => {
      res.json({ name: 'Manhunt API', status: 'ok', webBuilt: false, hint: 'Lance `npm run build` pour compiler l’application web.' });
    });
  }

  // Global error handler.
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'JSON invalide.' });
    if (err?.type === 'entity.too.large') return res.status(413).json({ error: 'Requête trop volumineuse.' });
    console.error('[http]', err);
    res.status(err?.status || 500).json({ error: 'Erreur serveur inattendue.' });
  });

  manager.loadActiveGames();
  const tickTimer = setInterval(() => manager.tick(), 1000);

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(config.port, '0.0.0.0', () => resolve());
  });
  const port = server.address().port;

  let closed = false;
  async function close() {
    if (closed) return;
    closed = true;
    clearInterval(tickTimer);
    for (const game of manager.games.values()) {
      if (game._broadcastTimer) clearTimeout(game._broadcastTimer);
      if (game._dirty) manager.persist(game);
    }
    await new Promise((resolve) => io.close(() => resolve()));
    try { db.close(); } catch { /* already closed */ }
  }

  return { app, server, io, manager, tts, config, db, port, close };
}
