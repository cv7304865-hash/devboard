import { config } from './config.js';
import { createDb } from './db.js';
import { createApp } from './app.js';
import { syncAll } from './ingest.js';

const db = createDb(config.dbFile);
const app = createApp(db);

const server = app.listen(config.port, () => {
  console.log(`DevBoard escuchando en http://localhost:${config.port}`);
  console.log(`BD: ${config.dbFile} · sincronización cada ${Math.round(config.syncIntervalMs / 60_000)} min`);
});

// Primera ejecución sin seed: si no hay ofertas, se sincroniza al arrancar.
if (db.prepare('SELECT COUNT(*) AS n FROM jobs').get().n === 0) {
  syncAll(db).then((results) => {
    const inserted = results.reduce((sum, item) => sum + item.inserted, 0);
    console.log(`Sincronización inicial: ${inserted} ofertas`);
  });
}

if (config.syncIntervalMs > 0) {
  const timer = setInterval(() => {
    syncAll(db).catch((error) => console.error('sync_failed', error));
  }, config.syncIntervalMs);
  timer.unref();
}

function shutdown(signal) {
  console.log(`\n${signal} recibido, cerrando...`);
  server.close(() => {
    db.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
