import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { config } from '../src/config.js';
import { pool } from '../src/db.js';
import { api, createDealer } from './helpers.js';

const before = { provider: config.smsProvider, key: config.apitxt.authKey };
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const send = (phone: string) => api().post('/api/v1/auth/otp/send').send({ phone });

describe('OTP by SMS through apitxt', () => {
  beforeEach(() => {
    config.smsProvider = 'apitxt';
    config.apitxt.authKey = 'test-key';
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => {
    config.smsProvider = before.provider;
    config.apitxt.authKey = before.key;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
  afterAll(() => pool.end());

  it('sends the OTP by SMS, never shows it on screen, and the texted OTP signs in', async () => {
    const dealer = await createDealer();
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => reply(200, { status: 'success', message: 'Sms OTP Sent Successfully' }));
    vi.stubGlobal('fetch', fetchMock);
    const res = await send(dealer.phone);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ sent: true, expiresInSeconds: 300 });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://apitxt.com/api/sendOTP'); // no key or OTP in the URL
    const body = Object.fromEntries(init.body as URLSearchParams);
    expect(body).toMatchObject({ authkey: 'test-key', mobile: `91${dealer.phone}`, channel: 'sms' });
    expect(body.otp).toMatch(/^\d{6}$/);
    const ok = await api().post('/api/v1/auth/otp/verify').send({ phone: dealer.phone, otp: body.otp, deviceId: 'd' });
    expect(ok.status).toBe(200);
    expect(ok.body.role).toBe('dealer');
  });

  it('hides the OTP even if demo mode is left on', async () => {
    const dealer = await createDealer();
    vi.stubGlobal('fetch', vi.fn(async () => reply(200, { status: 'success' })));
    config.demoMode = true;
    try {
      expect((await send(dealer.phone)).body.devOtp).toBeUndefined();
    } finally {
      config.demoMode = false;
    }
  });

  it('answers a clear error, without the OTP or key, when the SMS cannot be sent', async () => {
    const cases: (() => Promise<Response>)[] = [
      async () => reply(401, { status: 'AUTH_FAILED', message: 'Invalid Auth Key' }),
      async () => reply(200, { status: 'error', message: 'Insufficient balance' }),
      async () => new Response('<html>down</html>', { status: 200 }),
      async () => { throw new TypeError('network'); },
    ];
    for (const c of cases) {
      const dealer = await createDealer();
      vi.stubGlobal('fetch', vi.fn(c));
      const res = await send(dealer.phone);
      expect(res.status).toBe(502);
      expect(res.body).toEqual({ error: { code: 'sms_failed', message: expect.stringMatching(/Could not send the OTP/) } });
    }
    config.apitxt.authKey = '';
    const dealer = await createDealer();
    const unused = vi.fn();
    vi.stubGlobal('fetch', unused);
    expect((await send(dealer.phone)).status).toBe(502);
    expect(unused).not.toHaveBeenCalled();
  });
});
