/**
 * Crea el usuario demo, las dos fuentes y ejecuta la ingesta inicial.
 * Uso: npm run seed  →  demo@devboard.dev / demo1234
 */
import { config } from '../src/config.js';
import { createDb, newId, now } from '../src/db.js';
import { hashPassword } from '../src/auth.js';
import { syncAll } from '../src/ingest.js';

const db = createDb(config.dbFile);

const EMAIL = 'demo@devboard.dev';
if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(EMAIL)) {
  console.log('Los datos de demo ya existen. Borra la BD o cambia DB_FILE.');
  process.exit(0);
}

const userId = newId();
db.prepare('INSERT INTO users (id, email, name, password_hash, created_at) VALUES (?, ?, ?, ?, ?)').run(
  userId,
  EMAIL,
  'Cinthia Rojas',
  hashPassword('demo1234'),
  now(),
);

const sources = [
  { name: 'Portal Alpha', type: 'fixtures', url: 'source-alpha.json' },
  { name: 'Portal Beta', type: 'fixtures', url: 'source-beta.json' },
];

for (const source of sources) {
  db.prepare('INSERT INTO sources (id, name, type, url, enabled, created_at) VALUES (?, ?, ?, ?, 1, ?)').run(
    newId(),
    source.name,
    source.type,
    source.url,
    now(),
  );
}

const results = await syncAll(db);
const inserted = results.reduce((sum, item) => sum + item.inserted, 0);
const skipped = results.reduce((sum, item) => sum + item.skipped, 0);

console.log(`Seed completado: ${inserted} ofertas nuevas, ${skipped} duplicadas descartadas.`);
console.log('  Email:    demo@devboard.dev');
console.log('  Password: demo1234');
