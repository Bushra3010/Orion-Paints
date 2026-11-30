import { NextResponse } from 'next/server';
import { API_URL, apiUnreachable, isSameOrigin } from '@/lib/session';

export async function POST(req: Request) {
  if (!isSameOrigin(req)) return NextResponse.json({ error: { code: 'forbidden', message: 'Cross-site request' } }, { status: 403 });
  const r = await fetch(`${API_URL}/auth/otp/send`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': req.headers.get('x-forwarded-for') ?? '' },
    body: await req.text(),
    cache: 'no-store',
  }).catch(() => null);
  if (!r) return NextResponse.json(apiUnreachable, { status: 502 });
  // The API only includes devOtp outside production; it is passed through so the app can be tried without SMS.
  return NextResponse.json(await r.json(), { status: r.status });
}
