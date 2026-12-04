import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { DEMO_STATIC, readOnly, recorded } from '@/demo/store';
import { ACCESS_COOKIE, API_URL, clearSessionCookies, isSameOrigin, REFRESH_COOKIE, refreshSession, setSessionCookies } from '@/lib/session';

type Ctx = { params: Promise<{ path: string[] }> };

/**
 * Backend-for-frontend: forwards /bff/api/admin/* to the Orion API with the bearer token taken from
 * the httpOnly cookie, refreshing it once on expiry. Only admin routes are reachable through here.
 */
async function forward(req: Request, { params }: Ctx) {
  const { path } = await params;
  // Admin API, plus the public Life Store product images and scheme banners so the pages can show them.
  const allowed = path[0] === 'admin'
    || (req.method === 'GET' && (path[0] === 'life-store' || path[0] === 'schemes') && path[1] === 'images' && path.length === 3);
  if (!allowed || path.some((p) => p === '..' || p === '.' || p.includes('/'))) {
    return NextResponse.json({ error: { code: 'not_found', message: 'Route not found' } }, { status: 404 });
  }
  if (req.method !== 'GET' && !isSameOrigin(req)) {
    return NextResponse.json({ error: { code: 'forbidden', message: 'Cross-site request' } }, { status: 403 });
  }

  if (DEMO_STATIC) {
    // UI demo: answer from recorded sample data; nothing is ever written.
    if (!(await cookies()).has(ACCESS_COOKIE)) return NextResponse.json({ error: { code: 'unauthorized', message: 'Sign in' } }, { status: 401 });
    const url = new URL(req.url);
    return req.method === 'GET' ? recorded('GET', url, `/${path.join('/')}`) : readOnly();
  }

  const jar = await cookies();
  let accessToken = jar.get(ACCESS_COOKIE)?.value;
  const refreshToken = jar.get(REFRESH_COOKIE)?.value;
  const target = `${API_URL}/${path.map(encodeURIComponent).join('/')}${new URL(req.url).search}`;
  const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : await req.arrayBuffer();

  const call = (token?: string) =>
    fetch(target, {
      method: req.method,
      headers: {
        ...(req.headers.get('content-type') ? { 'content-type': req.headers.get('content-type')! } : {}),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        'x-forwarded-for': req.headers.get('x-forwarded-for') ?? '',
      },
      body,
      cache: 'no-store',
    });

  let upstream = await call(accessToken).catch(() => null);
  let rotated: { accessToken: string; refreshToken: string } | null = null;
  if (upstream?.status === 401 && refreshToken) {
    rotated = await refreshSession(refreshToken);
    if (rotated) {
      accessToken = rotated.accessToken;
      upstream = await call(accessToken).catch(() => null);
    }
  }
  if (!upstream) return NextResponse.json({ error: { code: 'api_unreachable', message: 'Cannot reach the Orion API server' } }, { status: 502 });

  const headers = new Headers();
  for (const h of ['content-type', 'content-disposition']) {
    const v = upstream.headers.get(h);
    if (v) headers.set(h, v);
  }
  headers.set('cache-control', 'no-store');
  const res = new NextResponse(upstream.body, { status: upstream.status, headers });
  if (rotated) setSessionCookies(res, rotated.accessToken, rotated.refreshToken);
  else if (upstream.status === 401) clearSessionCookies(res);
  return res;
}

export { forward as GET, forward as POST, forward as PATCH, forward as PUT, forward as DELETE };
