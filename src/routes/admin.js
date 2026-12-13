import { Router } from 'express';
import { z } from 'zod';
import { authenticated } from '../auth.js';
import { syncAll } from '../ingest.js';
import { ok, parse, route } from '../lib/http.js';

const syncSchema = z.object({ sourceId: z.string().uuid().optional() });

export function adminRoutes(db, { onChange } = {}) {
  const router = Router();
  router.use(authenticated(db));

  router.get(
    '/sources',
    route((req, res) => {
      const rows = db
        .prepare(
          `SELECT s.id, s.name, s.type, s.url, s.enabled, s.last_synced_at, s.last_status,
                  COUNT(j.id) AS jobs
             FROM sources s LEFT JOIN jobs j ON j.source_id = s.id
            GROUP BY s.id ORDER BY s.created_at`,
        )
        .all();
      return ok(res, rows);
    }),
  );

  /** Dispara la ingesta a demanda. En producción iría detrás de un rol de admin. */
  router.post(
    '/sync',
    route(async (req, res) => {
      const { sourceId } = parse(syncSchema, req.body ?? {});
      const results = await syncAll(db, { sourceId, onChange });
      return ok(res, {
        results,
        inserted: results.reduce((sum, item) => sum + item.inserted, 0),
        skipped: results.reduce((sum, item) => sum + item.skipped, 0),
        errors: results.filter((item) => item.error).length,
      });
    }),
  );

  return router;
}
