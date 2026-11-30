import type { NextResponse } from 'next/server';

export const API_URL = (process.env.ORION_API_URL ?? 'http://127.0.0.1:3000/api/v1').replace(/\/$/, '');
// Distinct from the HQ portal's cookies: on one host (localhost in dev) cookies are shared across ports.
export const ACCESS_COOKIE = 'orion_m_at';
export const REFRESH_COOKIE = 'orion_m_rt';
/** Not a secret: only tells the app which mode to mount. The API enforces the real role on every call. */
export const ROLE_COOKIE = 'orion_m_role';

const secure = process.env.NODE_ENV === 'production';
const REFRESH_DAYS = 30;

/** Tokens live only in httpOnly cookies, so page scripts (and any XSS) can never read them. */
export function setSessionCookies(res: NextResponse, accessToken: string, refreshToken: string, role?: string) {
  res.cookies.set(ACCESS_COOKIE, accessToken, { httpOnly: true, secure, sameSite: 'strict', path: '/', maxAge: 3600 });
  res.cookies.set(REFRESH_COOKIE, refreshToken, { httpOnly: true, secure, sameSite: 'strict', path: '/', maxAge: REFRESH_DAYS * 86400 });
  if (role) res.cookies.set(ROLE_COOKIE, role, { httpOnly: false, secure, sameSite: 'strict', path: '/', maxAge: REFRESH_DAYS * 86400 });
}

export function clearSessionCookies(res: NextResponse) {
  for (const name of [ACCESS_COOKIE, REFRESH_COOKIE, ROLE_COOKIE]) {
    res.cookies.set(name, '', { httpOnly: name !== ROLE_COOKIE, secure, sameSite: 'strict', path: '/', maxAge: 0 });
  }
}

/** Rejects cross-site state-changing requests (defence in depth on top of SameSite=strict). */
export function isSameOrigin(req: Request): boolean {
  const origin = req.headers.get('origin');
  if (!origin) return true;
  const host = req.headers.get('x-forwarded-host') ?? req.headers.get('host');
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

// Refresh tokens are single-use, so concurrent 401s must share one refresh call.
const inflight = new Map<string, Promise<{ accessToken: string; refreshToken: string } | null>>();

export function refreshSession(refreshToken: string) {
  let p = inflight.get(refreshToken);
  if (!p) {
    p = fetch(`${API_URL}/auth/refresh`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ refreshToken }),
      cache: 'no-store',
    })
      .then(async (r) => (r.ok ? ((await r.json()) as { accessToken: string; refreshToken: string }) : null))
      .catch(() => null)
      .finally(() => setTimeout(() => inflight.delete(refreshToken), 2_000));
    inflight.set(refreshToken, p);
  }
  return p;
}

export const apiUnreachable = { error: { code: 'api_unreachable', message: 'Cannot reach the Orion server' } };
