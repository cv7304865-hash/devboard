import { Router } from 'express';
import { z } from 'zod';
import { authenticated } from '../auth.js';
import { HttpError, ok, paginated, parse, route } from '../lib/http.js';
import { facets, publicJob, searchJobs } from '../search.js';

export const filterSchema = z.object({
  q: z.string().trim().max(120).optional().default(''),
  remote: z
    .union([z.boolean(), z.enum(['true', 'false', ''])])
    .optional()
    .transform((value) => value === true || value === 'true'),
  seniority: z.enum(['junior', 'mid', 'senior', 'lead']).optional(),
  tech: z.string().trim().max(30).optional(),
  minSalary: z.coerce.number().int().min(0).max(1_000_000).optional(),
  sort: z.enum(['recent', 'salary', 'relevance']).optional(),
  page: z.coerce.number().int().min(1).max(500).optional().default(1),
  limit: z.coerce.number().int().min(1).max(50).optional().default(20),
});

export function jobRoutes(db, searchCache) {
  const router = Router();
  router.use(authenticated(db));

  router.get(
    '/',
    route((req, res) => {
      const filters = parse(filterSchema, req.query);
      const cacheKey = JSON.stringify(filters);

      const cached = searchCache.get(cacheKey);
      if (cached) {
        res.set('X-Cache', 'HIT');
        return res.json(cached);
      }

      const { data, total } = searchJobs(db, filters, { page: filters.page, limit: filters.limit });
      const payload = { ...paginated(data, total, filters.page, filters.limit), facets: facets(db) };

      searchCache.set(cacheKey, payload);
      res.set('X-Cache', 'MISS');
      return res.json(payload);
    }),
  );

  router.get(
    '/:jobId',
    route((req, res) => {
      const row = db
        .prepare(
          `SELECT j.*, s.name AS source_name FROM jobs j
             JOIN sources s ON s.id = j.source_id
            WHERE j.id = ?`,
        )
        .get(req.params.jobId);
      if (!row) throw new HttpError(404, 'job_not_found', 'Oferta no encontrada');

      const related = db
        .prepare(
          `SELECT j.* FROM jobs j
            WHERE j.id != ? AND j.company = ?
            ORDER BY j.posted_at DESC LIMIT 3`,
        )
        .all(row.id, row.company)
        .map(publicJob);

      return ok(res, { job: publicJob(row), related, source: row.source_name });
    }),
  );

  return router;
}
