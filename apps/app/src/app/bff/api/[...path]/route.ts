import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { simulate } from '@/demo/simulate';
import { DEMO_STATIC, recorded } from '@/demo/store';
import { ACCESS_COOKIE, API_URL, apiUnreachable, clearSessionCookies, isSameOrigin, REFRESH_COOKIE, refreshSession, ROLE_COOKIE, setSessionCookies } from '@/lib/session';

type Ctx = { params: Promise<{ path: string[] }> };

/**
 * Backend-for-frontend for the mobile app: forwards /bff/api/{painter|dealer}/* with the bearer token from
 * the httpOnly cookie (refreshing it once on expiry), plus read-only access to the public Life Store.
 * Admin routes are never reachable from here.
 */
async function forward(req: Request, { params }: Ctx) {
  const { path } = await params;
  // Scheme banners are public images, like Life Store photos.
  const schemeImage = path[0] === 'schemes' && path[1] === 'images' && path.length === 3 && req.method === 'GET';
  const allowed = path[0] === 'painter' || path[0] === 'dealer' || (path[0] === 'life-store' && req.method === 'GET') || schemeImage;
  if (!allowed || path.some((p) => p === '..' || p === '.' || p.includes('/'))) {
    return NextResponse.json({ error: { code: 'not_found', message: 'Route not found' } }, { status: 404 });
  }
  if (req.method !== 'GET' && !isSameOrigin(req)) {
    return NextResponse.json({ error: { code: 'forbidden', message: 'Cross-site request' } }, { status: 403 });
  }

  if (DEMO_STATIC) {
    // UI demo: recorded sample data; the dealer counter flow is simulated; nothing is ever written.
    const jar0 = await cookies();
    const role = jar0.get(ROLE_COOKIE)?.value;
    if (path[0] !== 'life-store') {
      if (!jar0.has(REFRESH_COOKIE)) return NextResponse.json({ error: { code: 'unauthorized', message: 'Sign in' } }, { status: 401 });
      if (path[0] !== role) return NextResponse.json({ error: { code: 'forbidden', message: 'Not allowed for this account type' } }, { status: 403 });
    }
    const apiPath = `/${path.join('/')}`;
    return req.method === 'GET' ? recorded('GET', new URL(req.url), apiPath) : simulate(req.method, apiPath, req);
  }

  const jar = await cookies();
  let accessToken = jar.get(ACCESS_COOKIE)?.value;
  const refreshToken = jar.get(REFRESH_COOKIE)?.value;
  const target = `${API_URL}/${path.map(encodeURIComponent).join('/')}${new URL(req.url).search}`;
  const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : await req.arrayBuffer();
  const isPublic = path[0] === 'life-store' || schemeImage;

  const call = (token?: string) =>
    fetch(target, {
      method: req.method,
      headers: {
        ...(req.headers.get('content-type') ? { 'content-type': req.headers.get('content-type')! } : {}),
        ...(token && !isPublic ? { authorization: `Bearer ${token}` } : {}),
        'x-forwarded-for': req.headers.get('x-forwarded-for') ?? '',
      },
      body,
      cache: 'no-store',
    });

  // An expired access cookie disappears after its max-age, so refresh up front when only the refresh token is left.
  let rotated: { accessToken: string; refreshToken: string } | null = null;
  if (!isPublic && !accessToken && refreshToken) {
    rotated = await refreshSession(refreshToken);
    accessToken = rotated?.accessToken;
  }
  let upstream = await call(accessToken).catch(() => null);
  if (!isPublic && upstream?.status === 401 && refreshToken && !rotated) {
    rotated = await refreshSession(refreshToken);
    if (rotated) upstream = await call(rotated.accessToken).catch(() => null);
  }
  if (!upstream) return NextResponse.json(apiUnreachable, { status: 502 });

  const headers = new Headers();
  for (const h of ['content-type', 'content-disposition', 'cache-control']) {
    const v = upstream.headers.get(h);
    if (v) headers.set(h, v);
  }
  if (!isPublic) headers.set('cache-control', 'no-store');
  const res = new NextResponse(upstream.body, { status: upstream.status, headers });
  if (rotated) setSessionCookies(res, rotated.accessToken, rotated.refreshToken);
  else if (upstream.status === 401 && !isPublic) clearSessionCookies(res);
  return res;
}

export { forward as GET, forward as POST, forward as PATCH, forward as PUT, forward as DELETE };
