import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { DEMO_STATIC } from '@/demo/store';
import { API_URL, clearSessionCookies, isSameOrigin, REFRESH_COOKIE } from '@/lib/session';

export async function POST(req: Request) {
  if (!isSameOrigin(req)) return NextResponse.json({ error: { code: 'forbidden', message: 'Cross-site request' } }, { status: 403 });
  const refreshToken = (await cookies()).get(REFRESH_COOKIE)?.value;
  if (refreshToken && !DEMO_STATIC) {
    await fetch(`${API_URL}/auth/logout`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ refreshToken }),
      cache: 'no-store',
    }).catch(() => undefined);
  }
  const res = NextResponse.json({ ok: true });
  clearSessionCookies(res);
  return res;
}
