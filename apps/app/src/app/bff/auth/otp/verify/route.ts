import { NextResponse } from 'next/server';
import { DEMO_OTP, DEMO_STATIC, demoData } from '@/demo/store';
import { API_URL, apiUnreachable, isSameOrigin, setSessionCookies } from '@/lib/session';

export async function POST(req: Request) {
  if (!isSameOrigin(req)) return NextResponse.json({ error: { code: 'forbidden', message: 'Cross-site request' } }, { status: 403 });
  if (DEMO_STATIC) {
    // UI demo: the dealer's demo number opens Dealer mode; any other number opens the demo painter.
    const { phone, otp } = (await req.json().catch(() => ({}))) as { phone?: string; otp?: string };
    if (otp !== DEMO_OTP) return NextResponse.json({ error: { code: 'otp_invalid', message: 'Incorrect OTP' } }, { status: 401 });
    const role = phone === demoData().dealerPhone ? 'dealer' : 'painter';
    const res = NextResponse.json({ role, profile: { phone } });
    setSessionCookies(res, 'demo-access', 'demo-refresh', role);
    return res;
  }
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
