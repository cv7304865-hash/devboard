import { Router } from 'express';
import { z } from 'zod';
import { authenticated } from '../auth.js';
import { newId, now } from '../db.js';
import { HttpError, ok, parse, route } from '../lib/http.js';
import { searchJobs } from '../search.js';

const savedFilters = z.object({
  q: z.string().trim().max(120).optional().default(''),
  remote: z.boolean().optional().default(false),
  seniority: z.enum(['junior', 'mid', 'senior', 'lead']).optional(),
  tech: z.string().trim().max(30).optional(),
  minSalary: z.coerce.number().int().min(0).max(1_000_000).optional(),
});

const createSchema = z.object({
  name: z.string().trim().min(2).max(60),
  filters: savedFilters,
});

const toFilters = (row) => JSON.parse(row.query);

export function searchRoutes(db) {
  const router = Router();
  router.use(authenticated(db));

  router.get(
    '/',
    route((req, res) => {
      const rows = db
        .prepare('SELECT * FROM saved_searches WHERE user_id = ? ORDER BY created_at DESC')
        .all(req.user.id);

      // Cuántas ofertas nuevas hay desde la última ejecución de cada alerta.
      const data = rows.map((row) => {
        const { total } = searchJobs(db, toFilters(row), { page: 1, limit: 1, afterRowid: row.last_rowid });
        return {
          id: row.id,
          name: row.name,
          filters: toFilters(row),
          createdAt: row.created_at,
          lastRunAt: row.last_run_at,
          newMatches: total,
        };
      });

      return ok(res, data);
    }),
  );

  router.post(
    '/',
    route((req, res) => {
      const input = parse(createSchema, req.body);
      const id = newId();
      db.prepare('INSERT INTO saved_searches (id, user_id, name, query, created_at) VALUES (?, ?, ?, ?, ?)').run(
        id,
        req.user.id,
        input.name,
        JSON.stringify(input.filters),
        now(),
      );
      return ok(res, { id, name: input.name, filters: input.filters, newMatches: 0 }, 201);
    }),
  );

  router.delete(
    '/:searchId',
    route((req, res) => {
      const result = db
        .prepare('DELETE FROM saved_searches WHERE id = ? AND user_id = ?')
        .run(req.params.searchId, req.user.id);
      if (result.changes === 0) throw new HttpError(404, 'search_not_found', 'Alerta no encontrada');
      return res.status(204).end();
    }),
  );

  /**
   * Digest: devuelve solo lo publicado desde la última ejecución y avanza
   * el cursor. Es el equivalente a "enviar alerta por email" sin SMTP.
   */
  router.post(
    '/:searchId/run',
    route((req, res) => {
      const row = db
        .prepare('SELECT * FROM saved_searches WHERE id = ? AND user_id = ?')
        .get(req.params.searchId, req.user.id);
      if (!row) throw new HttpError(404, 'search_not_found', 'Alerta no encontrada');

      const filters = { ...toFilters(row), sort: 'recent' };
      // Se consulta con el cursor anterior y se avanza al máximo actual:
      // cualquier oferta ingerida después tendrá un rowid mayor.
      const cursor = db.prepare('SELECT COALESCE(MAX(rowid), 0) AS n FROM jobs').get().n;
      const { data, total } = searchJobs(db, filters, { page: 1, limit: 8, afterRowid: row.last_rowid });

      db.prepare('UPDATE saved_searches SET last_run_at = ?, last_rowid = ? WHERE id = ?').run(now(), cursor, row.id);

      return ok(res, {
        searchId: row.id,
        name: row.name,
        since: row.last_run_at,
        total,
        shown: data.length,
        jobs: data,
      });
    }),
  );

  return router;
}
