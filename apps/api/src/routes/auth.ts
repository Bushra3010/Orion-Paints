import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { Router, type RequestHandler } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { config } from '../config.js';
import { pool } from '../db.js';
import { audit } from '../lib/audit.js';
import { HttpError } from '../lib/errors.js';
import { sendOtpSms } from '../lib/sms.js';
import { consumeRefreshToken, issueRefreshToken, signAccessToken, type AuthClaims } from '../lib/tokens.js';
import { verifyTotp } from '../lib/totp.js';

export const authRouter = Router();

const phoneSchema = z
  .string()
  .transform((s) => s.replace(/[\s-]/g, '').replace(/^(\+91|91|0)(?=\d{10}$)/, ''))
  .refine((s) => /^[6-9]\d{9}$/.test(s), 'Enter a valid 10-digit Indian mobile number');

const hashOtp = (phone: string, otp: string) => createHmac('sha256', config.otpSecret).update(`${phone}:${otp}`).digest('hex');

/** Dealer takes precedence if a phone is somehow registered as both. Archived accounts cannot log in. */
async function findMobileAccount(phone: string): Promise<{ role: 'dealer' | 'painter'; profile: Record<string, unknown> } | null> {
  const d = await pool.query(
    `SELECT id, code, name, contact_person, phone, region, state, city, status, credit_limit, credit_available
     FROM dealers WHERE phone = $1 AND status <> 'archived'`,
    [phone],
  );
  if (d.rows[0]) return { role: 'dealer', profile: d.rows[0] };
  const p = await pool.query(
    `SELECT id, name, phone, avatar_url, kyc_status, status, mapped_dealer_id, region, city, reward_points,
            lifetime_cash_earned, preferred_language
     FROM painters WHERE phone = $1 AND status <> 'archived'`,
    [phone],
  );
  if (p.rows[0]) return { role: 'painter', profile: p.rows[0] };
  return null;
}

// Coarse per-IP guards in front of the precise per-phone / per-account rules below.
// (In-memory, so per PM2 worker; Nginx carries the cluster-wide limit.)
/** Cloudflare Workers forbid timers at load time (the in-memory limiter's cleanup); there the edge rate-limit rule applies. */
const onWorkers = typeof navigator !== 'undefined' && navigator.userAgent === 'Cloudflare-Workers';

const ipLimiter = (max: number): RequestHandler =>
  onWorkers
    ? (_req, _res, next) => next()
    : rateLimit({
        windowMs: 10 * 60_000,
        limit: max,
        standardHeaders: true,
        legacyHeaders: false,
        skip: () => config.env === 'test',
        message: { error: { code: 'rate_limited', message: 'Too many requests, try again later' } },
      });

authRouter.post('/otp/send', ipLimiter(30), async (req, res) => {
  const { phone } = z.object({ phone: phoneSchema }).parse(req.body);

  const account = await findMobileAccount(phone);
  if (!account) throw new HttpError(404, 'not_registered', 'This number is not registered. Please contact your Orion dealer or HQ.');

  const recent = await pool.query(
    `SELECT COUNT(*)::int AS n FROM otp_codes WHERE phone = $1 AND created_at > NOW() - INTERVAL '10 minutes'`,
    [phone],
  );
  if (recent.rows[0].n >= config.otp.maxSendsPer10Min) {
    throw new HttpError(429, 'otp_rate_limited', 'Too many OTP requests. Please try again in 10 minutes.');
  }

  const otp = String(randomInt(0, 1_000_000)).padStart(6, '0');
  await pool.query(
    `INSERT INTO otp_codes (phone, code_hash, expires_at) VALUES ($1, $2, NOW() + make_interval(mins => $3))`,
    [phone, hashOtp(phone, otp), config.otp.ttlMinutes],
  );
  await sendOtpSms(phone, otp);

  res.json({
    sent: true,
    expiresInSeconds: config.otp.ttlMinutes * 60,
    // Never present in production: lets the app and tests run before an SMS gateway is connected.
    ...(config.isProd && !config.demoMode ? {} : { devOtp: otp }),
  });
});

authRouter.post('/otp/verify', ipLimiter(60), async (req, res) => {
  const { phone, otp, deviceId } = z
    .object({ phone: phoneSchema, otp: z.string().regex(/^\d{6}$/), deviceId: z.string().min(1).max(120) })
    .parse(req.body);

  // Count the attempt first (atomically) so parallel guesses cannot exceed the cap.
  const { rows } = await pool.query(
    `UPDATE otp_codes SET attempts = attempts + 1
     WHERE id = (SELECT id FROM otp_codes
                 WHERE phone = $1 AND consumed_at IS NULL AND expires_at > NOW()
                 ORDER BY created_at DESC LIMIT 1)
     RETURNING id, code_hash, attempts`,
    [phone],
  );
  const row = rows[0];
  if (!row) throw new HttpError(401, 'otp_invalid', 'OTP expired or not requested. Please request a new one.');
  if (row.attempts > config.otp.maxAttempts) throw new HttpError(429, 'otp_locked', 'Too many wrong attempts. Please request a new OTP.');

  const ok = timingSafeEqual(Buffer.from(row.code_hash), Buffer.from(hashOtp(phone, otp)));
  if (!ok) throw new HttpError(401, 'otp_invalid', 'Incorrect OTP');

  const consumed = await pool.query(`UPDATE otp_codes SET consumed_at = NOW() WHERE id = $1 AND consumed_at IS NULL`, [row.id]);
  if (consumed.rowCount !== 1) throw new HttpError(401, 'otp_invalid', 'OTP already used');

  const account = await findMobileAccount(phone);
  if (!account) throw new HttpError(404, 'not_registered', 'This number is not registered.');

  const claims: AuthClaims = { sub: account.profile.id as string, role: account.role };
  res.json({
    accessToken: signAccessToken(claims),
    refreshToken: await issueRefreshToken(claims, deviceId),
    role: account.role,
    profile: account.profile,
  });
});

authRouter.post('/admin/login', ipLimiter(20), async (req, res) => {
  const { email, password, totpCode } = z
    .object({ email: z.string().email().toLowerCase(), password: z.string().min(1).max(200), totpCode: z.string().regex(/^\d{6}$/).optional() })
    .parse(req.body);

  const { rows } = await pool.query(
    `SELECT id, name, email, password_hash, department, role_name, region, approval_limit, permissions,
            mfa_enabled, totp_secret, status, must_change_password
     FROM internal_users WHERE lower(email) = $1`,
    [email],
  );
  const user = rows[0];
  // Compare against a dummy hash when the user is unknown so timing does not reveal valid emails.
  const hash = user?.password_hash ?? '$2a$12$C6UzMDM.H6dfI/f/IKcEeO7Zc8H3b1nLwQ0b2m1mH9D1Qf0y5sQ2a';
  const passwordOk = await bcrypt.compare(password, hash);
  if (!user || !passwordOk || user.status !== 'active') throw new HttpError(401, 'invalid_credentials', 'Invalid email or password');

  if (user.mfa_enabled && user.totp_secret) {
    if (!totpCode) throw new HttpError(401, 'totp_required', 'Authenticator code required');
    if (!verifyTotp(user.totp_secret, totpCode)) throw new HttpError(401, 'totp_invalid', 'Incorrect authenticator code');
  }

  const claims: AuthClaims = { sub: user.id, role: 'admin' };
  await audit({ actorId: user.id, actorRole: 'admin', action: 'admin.login', entityType: 'internal_user', entityId: user.id, ip: req.ip ?? null });
  await pool.query(`UPDATE internal_users SET last_login_at = NOW() WHERE id = $1`, [user.id]);
  res.json({
    accessToken: signAccessToken(claims),
    refreshToken: await issueRefreshToken(claims),
    role: 'admin',
    profile: {
      id: user.id,
      name: user.name,
      email: user.email,
      department: user.department,
      roleName: user.role_name,
      region: user.region,
      approvalLimit: user.approval_limit,
      mfaEnrolled: Boolean(user.totp_secret),
      mustChangePassword: user.must_change_password,
    },
    permissions: user.permissions,
  });
});

authRouter.post('/refresh', ipLimiter(120), async (req, res) => {
  const { refreshToken } = z.object({ refreshToken: z.string().min(20).max(200) }).parse(req.body);
  const session = await consumeRefreshToken(refreshToken);
  if (!session) throw new HttpError(401, 'unauthorized', 'Session expired. Please log in again.');

  const table = session.role === 'admin' ? 'internal_users' : session.role === 'dealer' ? 'dealers' : 'painters';
  const blocked = session.role === 'admin' ? `status <> 'active'` : `status = 'archived'`;
  const still = await pool.query(`SELECT 1 FROM ${table} WHERE id = $1 AND NOT (${blocked})`, [session.sub]);
  if (!still.rows[0]) throw new HttpError(401, 'unauthorized', 'Account is no longer active');

  const claims: AuthClaims = { sub: session.sub, role: session.role };
  res.json({ accessToken: signAccessToken(claims), refreshToken: await issueRefreshToken(claims, session.deviceId) });
});

authRouter.post('/logout', async (req, res) => {
  const { refreshToken } = z.object({ refreshToken: z.string().min(20).max(200) }).parse(req.body);
  await consumeRefreshToken(refreshToken);
  res.json({ ok: true });
});
