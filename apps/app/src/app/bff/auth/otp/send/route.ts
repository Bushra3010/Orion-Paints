import { NextResponse } from 'next/server';
import { DEMO_OTP, DEMO_STATIC } from '@/demo/store';
import { API_URL, apiUnreachable, isSameOrigin } from '@/lib/session';

export async function POST(req: Request) {
  if (!isSameOrigin(req)) return NextResponse.json({ error: { code: 'forbidden', message: 'Cross-site request' } }, { status: 403 });
  if (DEMO_STATIC) {
    // UI demo: no SMS; the code is always shown on screen.
    const { phone } = (await req.json().catch(() => ({}))) as { phone?: string };
    if (!/^\d{10}$/.test(String(phone ?? ''))) return NextResponse.json({ error: { code: 'validation_error', message: 'Enter a 10-digit mobile number' } }, { status: 400 });
    return NextResponse.json({ sent: true, expiresInSeconds: 300, devOtp: DEMO_OTP });
  }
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
