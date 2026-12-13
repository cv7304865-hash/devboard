import { Router } from 'express';
import { z } from 'zod';
import { authenticated, hashPassword, signToken, verifyPassword } from '../auth.js';
import { isUniqueViolation, newId, now } from '../db.js';
import { HttpError, ok, parse, route } from '../lib/http.js';

const email = z.string().trim().toLowerCase().email().max(254);
const registerSchema = z.object({
  name: z.string().trim().min(2).max(80),
  email,
  password: z.string().min(8).max(128),
});
const loginSchema = z.object({ email, password: z.string().min(1).max(128) });

export function authRoutes(db) {
  const router = Router();

  router.post(
    '/register',
    route((req, res) => {
      const input = parse(registerSchema, req.body);
      const id = newId();
      try {
        db.prepare('INSERT INTO users (id, email, name, password_hash, created_at) VALUES (?, ?, ?, ?, ?)').run(
          id,
          input.email,
          input.name,
          hashPassword(input.password),
          now(),
        );
      } catch (error) {
        if (isUniqueViolation(error)) throw new HttpError(409, 'email_taken', 'Ya existe una cuenta con ese email');
        throw error;
      }
      const user = { id, email: input.email, name: input.name };
      return ok(res, { user, token: signToken(user) }, 201);
    }),
  );

  router.post(
    '/login',
    route((req, res) => {
      const input = parse(loginSchema, req.body);
      const row = db.prepare('SELECT * FROM users WHERE email = ?').get(input.email);
      if (!row || !verifyPassword(input.password, row.password_hash)) {
        throw new HttpError(401, 'invalid_credentials', 'Email o contraseña incorrectos');
      }
      const user = { id: row.id, email: row.email, name: row.name };
      return ok(res, { user, token: signToken(user) });
    }),
  );

  router.get(
    '/me',
    authenticated(db),
    route((req, res) => {
      const saved = db.prepare('SELECT COUNT(*) AS n FROM saved_searches WHERE user_id = ?').get(req.user.id).n;
      return ok(res, { user: req.user, totals: { savedSearches: saved } });
    }),
  );

  return router;
}
