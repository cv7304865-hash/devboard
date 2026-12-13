import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import express from 'express';
import helmet from 'helmet';
import { config } from './config.js';
import { TtlCache } from './lib/cache.js';
import { errorHandler, notFound, route } from './lib/http.js';
import { authRoutes } from './routes/auth.js';
import { jobRoutes } from './routes/jobs.js';
import { searchRoutes } from './routes/searches.js';
import { adminRoutes } from './routes/admin.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

export function createApp(db, { logger = console, searchCacheTtlMs = config.searchCacheTtlMs } = {}) {
  const app = express();
  const searchCache = new TtlCache({ ttlMs: searchCacheTtlMs, maxEntries: 500 });

  // Cualquier ingesta invalida los resultados cacheados.
  const onChange = () => searchCache.clear();

  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'data:'],
          connectSrc: ["'self'"],
          objectSrc: ["'none'"],
          frameAncestors: ["'none'"],
        },
      },
      crossOriginEmbedderPolicy: false,
    }),
  );
  app.use(express.json({ limit: '100kb' }));

  app.use((req, res, next) => {
    const start = process.hrtime.bigint();
    res.on('finish', () => {
      if (config.env === 'test' || req.path.startsWith('/js/') || req.path.endsWith('.css')) return;
      const ms = Number(process.hrtime.bigint() - start) / 1e6;
      logger.log(`${req.method} ${req.originalUrl} ${res.statusCode} ${ms.toFixed(1)}ms`);
    });
    next();
  });

  app.get(
    '/api/v1/health',
    route((req, res) => {
      const jobs = db.prepare('SELECT COUNT(*) AS n FROM jobs').get().n;
      const lastSync = db.prepare('SELECT MAX(last_synced_at) AS value FROM sources').get().value;
      res.json({
        status: 'ok',
        jobs,
        lastSync,
        uptime: Math.round(process.uptime()),
        cache: searchCache.stats,
      });
    }),
  );

  app.use('/api/v1/auth', authRoutes(db));
  app.use('/api/v1/jobs', jobRoutes(db, searchCache));
  app.use('/api/v1/searches', searchRoutes(db));
  app.use('/api/v1/admin', adminRoutes(db, { onChange }));

  app.use('/api', notFound);

  app.use(express.static(join(root, 'public'), { maxAge: config.isProd ? '1h' : 0 }));
  app.get('*', (req, res, next) => (req.method === 'GET' ? res.sendFile(join(root, 'public', 'index.html')) : next()));

  app.use(errorHandler(logger));
  return app;
}
