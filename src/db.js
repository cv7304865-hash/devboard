import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const MIGRATIONS = [
  `
  CREATE TABLE users (
    id            TEXT PRIMARY KEY,
    email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
    name          TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    created_at    TEXT NOT NULL
  );

  CREATE TABLE sources (
    id             TEXT PRIMARY KEY,
    name           TEXT NOT NULL,
    type           TEXT NOT NULL CHECK (type IN ('fixtures', 'http')),
    url            TEXT NOT NULL DEFAULT '',
    enabled        INTEGER NOT NULL DEFAULT 1,
    last_synced_at TEXT,
    last_status    TEXT,
    created_at     TEXT NOT NULL
  );

  CREATE TABLE jobs (
    id           TEXT PRIMARY KEY,
    source_id    TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
    external_id  TEXT NOT NULL,
    fingerprint  TEXT NOT NULL UNIQUE,
    title        TEXT NOT NULL,
    company      TEXT NOT NULL,
    location     TEXT NOT NULL,
    remote       INTEGER NOT NULL DEFAULT 0,
    seniority    TEXT NOT NULL CHECK (seniority IN ('junior', 'mid', 'senior', 'lead')),
    salary_min   INTEGER,
    salary_max   INTEGER,
    currency     TEXT NOT NULL DEFAULT 'EUR',
    description  TEXT NOT NULL DEFAULT '',
    url          TEXT NOT NULL,
    tags         TEXT NOT NULL DEFAULT '[]',
    posted_at    TEXT NOT NULL,
    ingested_at  TEXT NOT NULL,
    UNIQUE (source_id, external_id)
  );

  -- Índice invertido: título y stack pesan más en el ranking bm25.
  CREATE VIRTUAL TABLE jobs_fts USING fts5(
    job_id UNINDEXED,
    title,
    company,
    description,
    tags,
    tokenize = 'unicode61 remove_diacritics 2'
  );

  CREATE TABLE saved_searches (
    id          TEXT PRIMARY KEY,
    user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name        TEXT NOT NULL,
    query       TEXT NOT NULL,
    created_at  TEXT NOT NULL,
    last_run_at TEXT,
    -- Cursor monótono: rowid de la última oferta vista. Evita depender del reloj
    -- (dos ingestas en el mismo milisegundo no se pierden ni se duplican).
    last_rowid  INTEGER NOT NULL DEFAULT 0
  );

  CREATE INDEX idx_jobs_posted ON jobs(posted_at DESC);
  CREATE INDEX idx_jobs_filters ON jobs(remote, seniority);
  CREATE INDEX idx_jobs_salary ON jobs(salary_max);
  CREATE INDEX idx_saved_searches_user ON saved_searches(user_id);
  `,
];

export function createDb(file = 'data/devboard.db') {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });

  const db = new DatabaseSync(file);
  db.exec('PRAGMA foreign_keys = ON;');
  if (file !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL;');
    db.exec('PRAGMA synchronous = NORMAL;');
  }

  const current = db.prepare('PRAGMA user_version').get().user_version;
  for (let version = current; version < MIGRATIONS.length; version++) {
    db.exec('BEGIN');
    try {
      db.exec(MIGRATIONS[version]);
      db.exec(`PRAGMA user_version = ${version + 1}`);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw new Error(`Migración v${version + 1} fallida: ${error.message}`);
    }
  }
  return db;
}

export function transaction(db, fn) {
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export const now = () => new Date().toISOString();
export const newId = () => crypto.randomUUID();

export const hash = (value, length = 40) => crypto.createHash('sha256').update(value).digest('hex').slice(0, length);

export function isUniqueViolation(error) {
  return /UNIQUE constraint failed/i.test(String(error?.message));
}

/** Normaliza texto para deduplicar ofertas entre fuentes distintas. */
export function fingerprintOf(job) {
  const normalize = (value) =>
    String(value ?? '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  return hash(`${normalize(job.title)}|${normalize(job.company)}|${normalize(job.location)}`);
}
