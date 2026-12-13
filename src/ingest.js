import { z } from 'zod';
import { fingerprintOf, newId, now, transaction } from './db.js';
import { adapters } from './adapters.js';

/**
 * Contrato de una oferta normalizada. Los adaptadores devuelven datos "crudos";
 * aquí se valida y se descarta lo que no cumple (sin romper la ingesta completa).
 */
const jobSchema = z.object({
  externalId: z.string().min(1).max(120),
  title: z.string().trim().min(2).max(200),
  company: z.string().trim().min(1).max(120),
  location: z.string().trim().min(1).max(120),
  remote: z.boolean().optional().default(false),
  seniority: z.enum(['junior', 'mid', 'senior', 'lead']).optional().default('mid'),
  salaryMin: z.number().int().nonnegative().nullable().optional(),
  salaryMax: z.number().int().nonnegative().nullable().optional(),
  currency: z.string().length(3).optional().default('EUR'),
  description: z.string().max(20_000).optional().default(''),
  url: z.string().url(),
  tags: z.array(z.string().trim().min(1).max(30)).max(20).optional().default([]),
  postedAt: z.string().min(8).optional(),
});

const normalize = (job) => ({
  ...job,
  currency: job.currency.toUpperCase(),
  tags: [...new Set(job.tags.map((tag) => tag.toLowerCase()))],
  postedAt: (job.postedAt ?? now()).slice(0, 10),
  salaryMin: job.salaryMin ?? null,
  salaryMax: job.salaryMax ?? null,
});

/**
 * Sincroniza una fuente: descarga, valida, deduplica por huella y escribe
 * ofertas + índice FTS en una única transacción.
 */
export async function syncSource(db, source, { logger = console } = {}) {
  const stats = {
    sourceId: source.id,
    source: source.name,
    found: 0,
    inserted: 0,
    skipped: 0,
    invalid: 0,
    error: null,
    durationMs: 0,
  };
  const startedAt = Date.now();

  try {
    const adapter = adapters[source.type];
    if (!adapter) throw new Error(`Tipo de fuente desconocido: ${source.type}`);

    const items = await adapter(source);
    if (!Array.isArray(items)) throw new Error('El adaptador no devolvió una lista');

    stats.found = items.length;
    const jobs = [];
    for (const item of items) {
      const parsed = jobSchema.safeParse(item);
      if (!parsed.success) {
        stats.invalid++;
        continue;
      }
      jobs.push(normalize(parsed.data));
    }

    const exists = db.prepare('SELECT 1 FROM jobs WHERE fingerprint = ?');
    const insertJob = db.prepare(
      `INSERT INTO jobs (id, source_id, external_id, fingerprint, title, company, location, remote,
                         seniority, salary_min, salary_max, currency, description, url, tags,
                         posted_at, ingested_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const insertFts = db.prepare(
      'INSERT INTO jobs_fts (job_id, title, company, description, tags) VALUES (?, ?, ?, ?, ?)',
    );
    const ingestedAt = now();

    transaction(db, () => {
      for (const job of jobs) {
        const fingerprint = fingerprintOf(job);
        if (exists.get(fingerprint)) {
          stats.skipped++;
          continue;
        }

        const id = newId();
        insertJob.run(
          id,
          source.id,
          job.externalId,
          fingerprint,
          job.title,
          job.company,
          job.location,
          job.remote ? 1 : 0,
          job.seniority,
          job.salaryMin,
          job.salaryMax,
          job.currency,
          job.description,
          job.url,
          JSON.stringify(job.tags),
          job.postedAt,
          ingestedAt,
        );
        insertFts.run(id, job.title, job.company, job.description, job.tags.join(' '));
        stats.inserted++;
      }
    });

    db.prepare('UPDATE sources SET last_synced_at = ?, last_status = ? WHERE id = ?').run(
      now(),
      `ok: ${stats.inserted} nuevas, ${stats.skipped} duplicadas, ${stats.invalid} inválidas`,
      source.id,
    );
  } catch (error) {
    stats.error = error.message;
    db.prepare('UPDATE sources SET last_synced_at = ?, last_status = ? WHERE id = ?').run(
      now(),
      `error: ${error.message}`,
      source.id,
    );
    logger.error({ err: error, source: source.name }, 'sync_failed');
  }

  stats.durationMs = Date.now() - startedAt;
  return stats;
}

/** Sincroniza todas las fuentes activas (o solo una si se indica). */
export async function syncAll(db, { sourceId = null, logger = console, onChange } = {}) {
  const sources = sourceId
    ? db.prepare('SELECT * FROM sources WHERE id = ?').all(sourceId)
    : db.prepare('SELECT * FROM sources WHERE enabled = 1 ORDER BY created_at').all();

  const results = [];
  for (const source of sources) {
    results.push(await syncSource(db, source, { logger }));
  }

  if (results.some((result) => result.inserted > 0)) onChange?.();
  return results;
}
