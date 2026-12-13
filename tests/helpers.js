import { createDb, newId, now } from '../src/db.js';
import { createApp } from '../src/app.js';

const silentLogger = { log() {}, error() {} };

/** Inserta las dos fuentes de fixtures para poder sincronizar en los tests. */
export function seedSources(db) {
  const insert = db.prepare(
    'INSERT INTO sources (id, name, type, url, enabled, created_at) VALUES (?, ?, ?, ?, 1, ?)',
  );
  const ids = {};
  for (const [key, name, file] of [
    ['alpha', 'Portal Alpha', 'source-alpha.json'],
    ['beta', 'Portal Beta', 'source-beta.json'],
  ]) {
    const id = newId();
    insert.run(id, name, 'fixtures', file, now());
    ids[key] = id;
  }
  return ids;
}

export async function startTestServer() {
  const db = createDb(':memory:');
  const app = createApp(db, { logger: silentLogger, searchCacheTtlMs: 0 });
  const server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  return {
    db,
    baseUrl,
    sources: seedSources(db),
    close: () =>
      new Promise((resolve) => {
        server.close(() => {
          db.close();
          resolve();
        });
      }),
  };
}

export function createClient(baseUrl) {
  const state = { token: null };

  async function request(path, { method = 'GET', body } = {}) {
    const headers = {};
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (state.token) headers.authorization = `Bearer ${state.token}`;

    const response = await fetch(`${baseUrl}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    const json = text ? JSON.parse(text) : null;
    return { status: response.status, body: json, headers: response.headers };
  }

  return {
    state,
    request,
    get: (path) => request(path),
    post: (path, body) => request(path, { method: 'POST', body }),
    delete: (path) => request(path, { method: 'DELETE' }),
    async register(email, name = 'Test User', password = 'password123') {
      const res = await request('/api/v1/auth/register', { method: 'POST', body: { name, email, password } });
      state.token = res.body?.data?.token ?? null;
      return res;
    },
    async login(email, password = 'password123') {
      const res = await request('/api/v1/auth/login', { method: 'POST', body: { email, password } });
      state.token = res.body?.data?.token ?? null;
      return res;
    },
  };
}
