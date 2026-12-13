import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { config } from './config.js';
import { HttpError, route } from './lib/http.js';

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };

export function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, SCRYPT.keylen, { ...SCRYPT, maxmem: 64 * 1024 * 1024 });
  return ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString('base64url'), hash.toString('base64url')].join('$');
}

export function verifyPassword(password, stored) {
  const [scheme, N, r, p, salt, hash] = String(stored).split('$');
  if (scheme !== 'scrypt') return false;
  const expected = Buffer.from(hash, 'base64url');
  const actual = crypto.scryptSync(password, Buffer.from(salt, 'base64url'), expected.length, {
    N: Number(N),
    r: Number(r),
    p: Number(p),
    maxmem: 64 * 1024 * 1024,
  });
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

export const signToken = (user) =>
  jwt.sign({ sub: user.id, email: user.email }, config.jwtSecret, { expiresIn: config.tokenTtl, issuer: 'devboard' });

export function authenticated(db) {
  return route((req, _res, next) => {
    const [scheme, token] = (req.get('authorization') ?? '').split(' ');
    if (scheme !== 'Bearer' || !token) throw new HttpError(401, 'missing_token', 'Falta la cabecera Authorization');

    let payload;
    try {
      payload = jwt.verify(token, config.jwtSecret, { issuer: 'devboard' });
    } catch {
      throw new HttpError(401, 'invalid_token', 'Token inválido o expirado');
    }

    const user = db.prepare('SELECT id, email, name, created_at FROM users WHERE id = ?').get(payload.sub);
    if (!user) throw new HttpError(401, 'invalid_token', 'Usuario inexistente');

    req.user = user;
    next();
  });
}
