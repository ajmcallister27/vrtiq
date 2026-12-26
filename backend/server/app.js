// Express app setup: security, CORS, JSON gzip, routers, static app, and errors.

import 'express-async-errors';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { resolveJwtSecret } from './lib/auth.js';
import { attachUser } from './middleware.js';
import { createAuthRouter } from './routes/auth.js';
import { createPublicRouter } from './routes/public.js';
import { createAdminRouter } from './routes/admin.js';
import { get } from './lib/db.js';
import { createContactService, DEFAULT_CONTACT_EMAIL_TO, DEFAULT_CONTACT_EMAIL_FROM } from './lib/contact.js';

const SITE_ORIGIN = 'https://vrtiq.com';
// Public content that lives on the canonical GitHub Pages site stays redirected.
const PUBLIC_SITE_PATHS = /^\/(?:blog(?:\/.*)?|privacy\.html|contact\.html|robots\.txt|sitemap\.xml|feed\.xml|alpental-lift-wait-times\.html|summit-at-snoqualmie-lift-wait-times\.html|assets\/og-default\.jpg|assets\/blog\/.+|404\.html)$/;
// Retired public docs and API descriptions must not fall through to the app shell.
const RETIRED_PRIVATE_PATHS = /^\/(?:docs(?:\/.*)?|openapi\.json|llms\.txt|llms-full\.txt)$/;

export function createApp({
  db,
  jwtSecret,
  serveStatic = true,
  distDir = null,
  snowFetch = null,
  geocodeFetch = null,
  runsFetch = null,
  contactFetch = null,
  compressJson = true,
  backgroundSnowRefresh = true,
  inlineWaitRecalculation = true,
  observationBatchLimit = 500,
  resendApiKey = process.env.RESEND_API_KEY || '',
  contactEmailTo = process.env.CONTACT_EMAIL_TO || DEFAULT_CONTACT_EMAIL_TO,
  contactEmailFrom = process.env.CONTACT_EMAIL_FROM || DEFAULT_CONTACT_EMAIL_FROM,
} = {}) {
  if (!db) throw new Error('createApp requires a database connection.');
  const app = express();
  app.locals.db = db;
  app.locals.jwtSecret = resolveJwtSecret(jwtSecret);
  app.locals.snowFetch = snowFetch;
  app.locals.geocodeFetch = geocodeFetch;
  app.locals.runsFetch = runsFetch;
  app.locals.backgroundSnowRefresh = backgroundSnowRefresh;
  app.locals.inlineWaitRecalculation = inlineWaitRecalculation;
  app.locals.observationBatchLimit = observationBatchLimit;
  app.locals.contactService = createContactService({
    apiKey: resendApiKey,
    emailTo: contactEmailTo,
    emailFrom: contactEmailFrom,
    fetchImpl: contactFetch,
  });
  const isLibsql = db.dialect === 'libsql';
  const isRemoteLibsql = isLibsql && typeof db.target === 'string' && /^(https?|libsql|wss?):/i.test(db.target);
  const databaseInfo = {
    engine: isLibsql ? 'libsql' : 'sqlite',
    persistent: isRemoteLibsql,
  };
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use(helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: { policy: 'cross-origin' },
  }));

  const allowedOrigins = String(process.env.CORS_ALLOWED_ORIGINS || '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
  const isAlwaysAllowedOrigin = (origin) => (
    /^https:\/\/([a-z0-9-]+\.)?vrtiq\.com$/i.test(origin)
    || origin === 'https://vrtiq.onrender.com'
    || origin === 'https://vrtiq-api.vrtiq-backup.workers.dev'
    || /^(capacitor|ionic):\/\/localhost$/i.test(origin)
    || /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)
  );
  app.use(cors((req, callback) => {
    const origin = req.headers.origin;
    if (!origin) {
      callback(null, { origin: false, credentials: false });
      return;
    }
    let originHost = '';
    try { originHost = new URL(origin).host; } catch { originHost = ''; }
    const requestHost = String(req.get('x-forwarded-host') || req.get('host') || '').split(',')[0].trim();
    const sameOrigin = Boolean(originHost && requestHost && originHost === requestHost);
    if (allowedOrigins.length === 0 || isAlwaysAllowedOrigin(origin) || allowedOrigins.includes(origin) || sameOrigin) {
      callback(null, { origin: true, credentials: false });
      return;
    }
    callback(Object.assign(new Error('Origin is not allowed by CORS policy.'), { statusCode: 403 }));
  }));
  app.use(express.json({ limit: '2mb' }));

  // Compress larger JSON replies (boards, analytics, admin lists) with gzip.
  // Smaller replies stay uncompressed, and clients without gzip are unchanged.
  app.use((req, res, next) => {
    if (!compressJson || !/\bgzip\b/i.test(String(req.headers['accept-encoding'] || ''))) return next();
    const sendJson = res.json.bind(res);
    res.json = (body) => {
      if (res.headersSent || res.getHeader('Content-Encoding')) return sendJson(body);
      let text;
      try { text = JSON.stringify(body); } catch { return sendJson(body); }
      if (text === undefined) return sendJson(body);
      if (text.length < 1024) return sendJson(body);
      zlib.gzip(Buffer.from(text), (error, compressed) => {
        if (error || res.headersSent) {
          if (!res.headersSent) sendJson(body);
          return;
        }
        res.set('Content-Encoding', 'gzip');
        res.set('Vary', 'Accept-Encoding');
        res.type('application/json').send(compressed);
      });
      return res;
    };
    next();
  });

  app.get('/health/live', (req, res) => {
    res.json({ status: 'ok', uptime_seconds: Math.round(process.uptime()) });
  });
  app.get('/health', (req, res) => {
    res.json({ status: 'ok', uptime_seconds: Math.round(process.uptime()), database: databaseInfo });
  });
  app.get('/health/ready', async (req, res) => {
    try {
      await get(db, 'SELECT 1 AS ok');
      res.json({ status: 'ready', database: databaseInfo });
    } catch {
      res.status(503).json({ status: 'degraded', reason: 'database_unavailable', database: databaseInfo });
    }
  });

  // APIs are private infrastructure: never index or cache them.
  app.use('/api', (req, res, next) => {
    res.set('X-Robots-Tag', 'noindex, nofollow');
    next();
  });

  app.use(attachUser(db));

  app.use('/api/v1/auth', createAuthRouter(db));
  app.use('/api/v1/admin', createAdminRouter(db));
  app.use('/api/v1', createPublicRouter(db));

  app.use('/api', (req, res) => {
    res.status(404).json({ error: 'API route not found.' });
  });

  // Retired public docs and specs return a plain noindex 404 on every host.
  app.use((req, res, next) => {
    if (RETIRED_PRIVATE_PATHS.test(req.path)) {
      res.set('X-Robots-Tag', 'noindex, nofollow');
      res.status(404).json({ error: 'Not found.' });
      return;
    }
    next();
  });

  if (serveStatic) {
    const staticDir = distDir || path.resolve(process.cwd(), 'dist');
    const indexFile = path.join(staticDir, 'index.html');
    if (fs.existsSync(indexFile)) {
      // Public docs, blog, and crawler files live on the canonical GitHub Pages site.
      app.get(PUBLIC_SITE_PATHS, (req, res) => {
        res.redirect(301, `${SITE_ORIGIN}${req.originalUrl}`);
      });
      app.use(express.static(staticDir, { index: false, maxAge: '1h' }));
      app.get('*', (req, res) => {
        const host = String(req.hostname || '').toLowerCase();
        if (host === 'onrender.com' || host.endsWith('.onrender.com')) {
          const isPrivate = /^\/(?:admin|login)(?:\/|$)/.test(req.path);
          res.set('X-Robots-Tag', isPrivate ? 'noindex, nofollow' : 'noindex, follow');
        }
        res.sendFile(indexFile);
      });
    } else {
      app.get('/', (req, res) => {
        res.status(200).type('text/plain').send('vrtIQ API is running. Build the frontend with `npm run build` or run `npm run dev`.');
      });
    }
  }

  // 404 handler
  app.use((req, res) => {
    res.status(404).json({ error: 'Not found.' });
  });

  // Central error handler
  // eslint-disable-next-line no-unused-vars
  app.use((error, req, res, next) => {
    const status = Number(error.statusCode || error.status || 500);
    if (status >= 500) {
      console.error('[vrtiq] request failed:', error.message);
    }
    const payload = { error: status >= 500 && process.env.NODE_ENV === 'production' ? 'Internal server error.' : error.message || 'Request failed.' };
    if (error.code) payload.code = error.code;
    res.status(status >= 400 && status < 600 ? status : 500).json(payload);
  });

  return app;
}
