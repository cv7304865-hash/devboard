import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createClient, startTestServer } from './helpers.js';

let server;
let api;

before(async () => {
  server = await startTestServer();
  api = createClient(server.baseUrl);
  const reg = await api.register('jobs@example.com', 'Jobs Tester');
  assert.equal(reg.status, 201);
});

after(async () => {
  await server.close();
});

const sync = (body = {}) => api.post('/api/v1/admin/sync', body);

describe('autenticación', () => {
  it('registra y devuelve el perfil', async () => {
    const me = await api.get('/api/v1/auth/me');
    assert.equal(me.status, 200);
    assert.equal(me.body.data.user.email, 'jobs@example.com');
  });

  it('rechaza credenciales inválidas', async () => {
    const anonymous = createClient(server.baseUrl);
    assert.equal((await anonymous.get('/api/v1/jobs')).status, 401);

    const bad = await api.login('jobs@example.com', 'mala');
    assert.equal(bad.status, 401);
    await api.login('jobs@example.com'); // recupera la sesión para el resto de tests
  });
});

describe('ingesta y deduplicación', () => {
  it('sincroniza las dos fuentes y descarta duplicados entre portales', async () => {
    const result = await sync();
    assert.equal(result.status, 200);

    const { inserted, skipped, errors } = result.body.data;
    assert.equal(errors, 0);
    assert.equal(inserted, 26); // 15 + 12 − 1 repetida
    assert.equal(skipped, 1);

    const jobs = server.db.prepare('SELECT COUNT(*) AS n FROM jobs').get().n;
    assert.equal(jobs, 26);
  });

  it('es idempotente: una segunda sincronización no inserta nada', async () => {
    const result = await sync();
    assert.equal(result.body.data.inserted, 0);
    assert.equal(result.body.data.skipped, 27);
  });

  it('publica el estado por fuente', async () => {
    const res = await api.get('/api/v1/admin/sources');
    assert.equal(res.status, 200);
    const alpha = res.body.data.find((source) => source.name === 'Portal Alpha');
    assert.equal(alpha.jobs, 15);
    assert.match(alpha.last_status, /^ok:/);
  });

  it('permite sincronizar una sola fuente', async () => {
    const res = await sync({ sourceId: server.sources.beta });
    assert.equal(res.status, 200);
    assert.equal(res.body.data.results.length, 1);
    assert.equal(res.body.data.results[0].source, 'Portal Beta');
  });
});

describe('búsqueda full-text', () => {
  it('encuentra ofertas por texto libre', async () => {
    const res = await api.get('/api/v1/jobs?q=react');
    assert.equal(res.status, 200);
    assert.ok(res.body.meta.total > 0);
    assert.ok(
      res.body.data.every((job) => `${job.title} ${job.tags.join(' ')} ${job.description}`.toLowerCase().includes('react')),
    );
  });

  it('ordena por relevancia con bm25 (el título pesa más)', async () => {
    const res = await api.get('/api/v1/jobs?q=frontend&limit=5');
    assert.equal(res.status, 200);
    const first = res.body.data[0];
    assert.match(first.title.toLowerCase(), /frontend/);
  });

  it('soporta prefijos de palabra', async () => {
    const res = await api.get('/api/v1/jobs?q=kubern');
    assert.ok(res.body.meta.total >= 2);
  });

  it('no se rompe con sintaxis FTS del usuario', async () => {
    const weird = encodeURIComponent('react "sin cerrar (AND OR NOT) *');
    const res = await api.get(`/api/v1/jobs?q=${weird}`);
    assert.equal(res.status, 200);
    assert.ok(Array.isArray(res.body.data));
  });

  it('aplica filtros combinados', async () => {
    const remote = await api.get('/api/v1/jobs?remote=true&limit=50');
    assert.ok(remote.body.data.every((job) => job.remote === true));

    const senior = await api.get('/api/v1/jobs?seniority=senior&limit=50');
    assert.ok(senior.body.data.every((job) => job.seniority === 'senior'));

    const kubernetes = await api.get('/api/v1/jobs?tech=kubernetes&limit=50');
    assert.ok(kubernetes.body.data.length >= 1);
    assert.ok(kubernetes.body.data.every((job) => job.tags.includes('kubernetes')));

    const salary = await api.get('/api/v1/jobs?minSalary=60000&sort=salary&limit=50');
    assert.ok(salary.body.data.every((job) => (job.salary.max ?? job.salary.min ?? 0) >= 60000));
    const values = salary.body.data.map((job) => job.salary.max ?? job.salary.min);
    assert.deepEqual(values, [...values].sort((a, b) => b - a));
  });

  it('devuelve facetas y metadatos de paginación', async () => {
    const res = await api.get('/api/v1/jobs?limit=5');
    assert.equal(res.body.data.length, 5);
    assert.equal(res.body.meta.pages, Math.ceil(res.body.meta.total / 5));
    assert.equal(res.body.facets.total, 26);
    assert.ok(res.body.facets.tags.length > 0);
    assert.ok(res.body.facets.remote > 0);
  });

  it('devuelve el detalle de una oferta y relacionadas de la empresa', async () => {
    const list = await api.get('/api/v1/jobs?q=nova');
    const job = list.body.data[0];
    const detail = await api.get(`/api/v1/jobs/${job.id}`);
    assert.equal(detail.status, 200);
    assert.equal(detail.body.data.job.company, 'Nova Labs');
    assert.ok(Array.isArray(detail.body.data.related));

    const missing = await api.get('/api/v1/jobs/00000000-0000-0000-0000-000000000000');
    assert.equal(missing.status, 404);
  });
});

describe('alertas guardadas y digest', () => {
  it('crea una alerta y calcula las coincidencias nuevas', async () => {
    const res = await api.post('/api/v1/searches', {
      name: 'Remote React',
      filters: { q: 'react', remote: true },
    });
    assert.equal(res.status, 201);

    const list = await api.get('/api/v1/searches');
    assert.equal(list.body.data.length, 1);
    assert.ok(list.body.data[0].newMatches > 0);
    assert.equal(list.body.data[0].name, 'Remote React');
  });

  it('el digest devuelve solo lo nuevo y avanza el cursor', async () => {
    const before = await api.get('/api/v1/searches');
    const { id } = before.body.data[0];

    const first = await api.post(`/api/v1/searches/${id}/run`);
    assert.equal(first.status, 200);
    assert.ok(first.body.data.total > 0);
    assert.ok(first.body.data.jobs.length > 0);

    const second = await api.post(`/api/v1/searches/${id}/run`);
    assert.equal(second.body.data.total, 0);
  });

  it('detecta ofertas ingeridas después de la última ejecución', async () => {
    const created = await api.post('/api/v1/searches', {
      name: 'Solo Node',
      filters: { q: 'node' },
    });
    const id = created.body.data.id;
    await api.post(`/api/v1/searches/${id}/run`);

    // Simula una ingesta posterior: fila nueva + índice FTS, como hace el worker.
    const { newId } = await import('../src/db.js');
    const jobId = newId();
    server.db
      .prepare(
        `INSERT INTO jobs (id, source_id, external_id, fingerprint, title, company, location, remote,
                           seniority, salary_min, salary_max, currency, description, url, tags, posted_at, ingested_at)
         VALUES (?, ?, 'manual-1', 'fp-manual-1', 'Node.js Platform Developer', 'Acme', 'Remoto, ES', 1,
                 'mid', 40000, 50000, 'EUR', 'Servicios con Node.js y Express', 'https://example.com/manual',
                 '["node","express"]', ?, ?)`,
      )
      .run(jobId, server.sources.alpha, '2026-12-13', new Date().toISOString());
    server.db
      .prepare('INSERT INTO jobs_fts (job_id, title, company, description, tags) VALUES (?, ?, ?, ?, ?)')
      .run(jobId, 'Node.js Platform Developer', 'Acme', 'Servicios con Node.js y Express', 'node express');

    const digest = await api.post(`/api/v1/searches/${id}/run`);
    assert.equal(digest.body.data.total, 1);
    assert.equal(digest.body.data.jobs[0].title, 'Node.js Platform Developer');
  });

  it('aísla las alertas entre usuarios', async () => {
    const other = createClient(server.baseUrl);
    await other.register('other-jobs@example.com', 'Otra Persona');

    const list = await other.get('/api/v1/searches');
    assert.equal(list.body.data.length, 0);

    const mine = await api.get('/api/v1/searches');
    const foreign = await other.post(`/api/v1/searches/${mine.body.data[0].id}/run`);
    assert.equal(foreign.status, 404);

    const remove = await other.delete(`/api/v1/searches/${mine.body.data[0].id}`);
    assert.equal(remove.status, 404);
  });
});

describe('robustez', () => {
  it('valida el payload de una alerta', async () => {
    const res = await api.post('/api/v1/searches', { name: 'x', filters: {} });
    assert.equal(res.status, 422);
    assert.equal(res.body.error.code, 'validation_error');
  });

  it('expone el healthcheck con métricas', async () => {
    const res = await api.get('/api/v1/health');
    assert.equal(res.status, 200);
    assert.equal(res.body.jobs, 27); // 26 + la oferta insertada a mano
    assert.ok(res.body.lastSync);
  });
});
