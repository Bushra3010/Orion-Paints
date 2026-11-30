import { NextResponse } from 'next/server';
import { API_URL, apiUnreachable, isSameOrigin, setSessionCookies } from '@/lib/session';

export async function POST(req: Request) {
  if (!isSameOrigin(req)) return NextResponse.json({ error: { code: 'forbidden', message: 'Cross-site request' } }, { status: 403 });
  const r = await fetch(`${API_URL}/auth/otp/verify`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': req.headers.get('x-forwarded-for') ?? '' },
    body: await req.text(),
    cache: 'no-store',
  }).catch(() => null);
  if (!r) return NextResponse.json(apiUnreachable, { status: 502 });
  const data = await r.json();
  if (!r.ok) return NextResponse.json(data, { status: r.status });
  const res = NextResponse.json({ role: data.role, profile: data.profile });
  setSessionCookies(res, data.accessToken, data.refreshToken, data.role);
  return res;
}
