import { escapeLike, toMatchQuery } from './lib/fts.js';

const SORTS = {
  recent: 'j.posted_at DESC, j.ingested_at DESC',
  salary: '(j.salary_max IS NULL) ASC, j.salary_max DESC, j.posted_at DESC',
};

const serialize = (row) => ({
  ...row,
  remote: Boolean(row.remote),
  tags: JSON.parse(row.tags),
  salary: { min: row.salary_min, max: row.salary_max, currency: row.currency },
  rank: row.rank ?? null,
});

/**
 * Búsqueda única para listado, filtros y digests.
 * Con texto libre usa FTS5 + bm25 ponderado (título 5, empresa 2, tags 3, descripción 1).
 */
export function searchJobs(db, filters = {}, { page = 1, limit = 20, since = null, afterRowid = null } = {}) {
  const match = toMatchQuery(filters.q);
  const clauses = [];
  const params = [];

  if (match) params.push(match);
  if (since) {
    clauses.push('j.ingested_at > ?');
    params.push(since);
  }
  if (afterRowid !== null && afterRowid !== undefined) {
    clauses.push('j.rowid > ?');
    params.push(afterRowid);
  }
  if (filters.remote) clauses.push('j.remote = 1');
  if (filters.seniority) {
    clauses.push('j.seniority = ?');
    params.push(filters.seniority);
  }
  if (filters.tech) {
    clauses.push("j.tags LIKE ? ESCAPE '\\'");
    params.push(`%"${escapeLike(filters.tech.toLowerCase())}"%`);
  }
  if (filters.minSalary) {
    clauses.push('COALESCE(j.salary_max, j.salary_min) >= ?');
    params.push(filters.minSalary);
  }

  const from = match ? 'jobs_fts JOIN jobs j ON j.id = jobs_fts.job_id' : 'jobs j';
  const where = [match ? 'jobs_fts MATCH ?' : '1 = 1', ...clauses].join(' AND ');
  const order =
    filters.sort === 'salary'
      ? SORTS.salary
      : match && (!filters.sort || filters.sort === 'relevance')
        ? 'rank ASC'
        : SORTS.recent;

  const select = match
    ? `SELECT j.*, bm25(jobs_fts, 5.0, 2.0, 1.0, 3.0) AS rank FROM ${from} WHERE ${where} ORDER BY ${order} LIMIT ? OFFSET ?`
    : `SELECT j.* FROM ${from} WHERE ${where} ORDER BY ${order} LIMIT ? OFFSET ?`;

  const offset = (page - 1) * limit;
  const rows = db.prepare(select).all(...params, limit, offset);
  const total = db.prepare(`SELECT COUNT(*) AS n FROM ${from} WHERE ${where}`).get(...params).n;

  return { data: rows.map(serialize), total };
}

/** Conteos para pintar la barra de filtros y las etiquetas más demandadas. */
export function facets(db) {
  const seniority = db.prepare('SELECT seniority AS name, COUNT(*) AS count FROM jobs GROUP BY seniority').all();
  const remote = db.prepare('SELECT SUM(remote) AS remote, COUNT(*) AS total FROM jobs').get();
  const tags = db
    .prepare(
      `SELECT value AS name, COUNT(*) AS count
         FROM jobs, json_each(jobs.tags)
        GROUP BY value ORDER BY count DESC, value ASC LIMIT 14`,
    )
    .all();

  return {
    total: remote.total ?? 0,
    remote: remote.remote ?? 0,
    seniority: Object.fromEntries(seniority.map((row) => [row.name, row.count])),
    tags,
  };
}

export const publicJob = serialize;
