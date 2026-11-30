import { NextResponse } from 'next/server';
import { API_URL, isSameOrigin, setSessionCookies } from '@/lib/session';

export async function POST(req: Request) {
  if (!isSameOrigin(req)) return NextResponse.json({ error: { code: 'forbidden', message: 'Cross-site request' } }, { status: 403 });
  const body = await req.text();
  const r = await fetch(`${API_URL}/auth/admin/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': req.headers.get('x-forwarded-for') ?? '' },
    body,
    cache: 'no-store',
  }).catch(() => null);
  if (!r) return NextResponse.json({ error: { code: 'api_unreachable', message: 'Cannot reach the Orion API server' } }, { status: 502 });

  const data = await r.json();
  if (!r.ok) return NextResponse.json(data, { status: r.status });
  const res = NextResponse.json({ profile: data.profile, permissions: data.permissions });
  setSessionCookies(res, data.accessToken, data.refreshToken);
  return res;
}
