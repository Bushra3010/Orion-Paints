import { createHash, randomBytes } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { pool } from '../db.js';

export type Role = 'admin' | 'dealer' | 'painter';
export interface AuthClaims {
  sub: string;
  role: Role;
}

export function signAccessToken(claims: AuthClaims): string {
  const ttl = claims.role === 'admin' ? config.accessTokenTtl.admin : config.accessTokenTtl.mobile;
  return jwt.sign({ role: claims.role }, config.jwtSecret, { subject: claims.sub, expiresIn: ttl, algorithm: 'HS256' });
}

export function verifyAccessToken(token: string): AuthClaims | null {
  try {
    const p = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] }) as jwt.JwtPayload;
    if (!p.sub || !['admin', 'dealer', 'painter'].includes(p.role)) return null;
    return { sub: p.sub, role: p.role };
  } catch {
    return null;
  }
}

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

export async function issueRefreshToken(claims: AuthClaims, deviceId?: string | null): Promise<string> {
  const raw = randomBytes(48).toString('base64url');
  await pool.query(
    `INSERT INTO refresh_tokens (subject_id, subject_role, token_hash, device_id, expires_at)
     VALUES ($1,$2,$3,$4, NOW() + make_interval(days => $5))`,
    [claims.sub, claims.role, sha256(raw), deviceId ?? null, config.refreshTokenDays],
  );
  return raw;
}

/** Single-use rotation: the presented token is revoked and the caller issues a new one. */
export async function consumeRefreshToken(raw: string): Promise<(AuthClaims & { deviceId: string | null }) | null> {
  const { rows } = await pool.query(
    `UPDATE refresh_tokens SET revoked_at = NOW()
     WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > NOW()
     RETURNING subject_id, subject_role, device_id`,
    [sha256(raw)],
  );
  if (!rows[0]) return null;
  return { sub: rows[0].subject_id, role: rows[0].subject_role, deviceId: rows[0].device_id };
}
