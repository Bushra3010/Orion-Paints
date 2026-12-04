import { NextResponse } from 'next/server';
import { DEMO_STATIC, recordedJson } from '@/demo/store';
import { API_URL, isSameOrigin, setSessionCookies } from '@/lib/session';

export async function POST(req: Request) {
  if (!isSameOrigin(req)) return NextResponse.json({ error: { code: 'forbidden', message: 'Cross-site request' } }, { status: 403 });
  if (DEMO_STATIC) {
    // UI demo: no accounts exist; every sign-in becomes the recorded demo HQ admin.
    const user = recordedJson<{ user: Record<string, unknown> }>('/admin/me')?.user ?? {};
    const res = NextResponse.json({ profile: { ...user, name: user.name, mustChangePassword: false }, permissions: user.permissions });
    setSessionCookies(res, 'demo-access', 'demo-refresh');
    return res;
  }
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
