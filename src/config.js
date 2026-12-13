import process from 'node:process';

try {
  process.loadEnvFile('.env');
} catch {
  // .env opcional
}

const isProd = process.env.NODE_ENV === 'production';
if (isProd && !process.env.JWT_SECRET) throw new Error('JWT_SECRET es obligatorio en producción');

export const config = {
  env: process.env.NODE_ENV ?? 'development',
  isProd,
  port: Number(process.env.PORT ?? 3003),
  dbFile: process.env.DB_FILE ?? 'data/devboard.db',
  jwtSecret: process.env.JWT_SECRET ?? 'dev-only-insecure-secret-change-me',
  tokenTtl: process.env.TOKEN_TTL ?? '12h',
  // Sincronización automática de fuentes (0 = desactivada).
  syncIntervalMs: Number(process.env.SYNC_INTERVAL_MS ?? 30 * 60_000),
  searchCacheTtlMs: Number(process.env.SEARCH_CACHE_TTL_MS ?? 20_000),
};
