import 'dotenv/config';

const isProd = process.env.NODE_ENV === 'production';

function secret(name: string): string {
  const v = process.env[name];
  if (v && v.length >= 32) return v;
  if (isProd) throw new Error(`${name} must be set to at least 32 characters in production`);
  // Dev/test fallback only. Never reaches production because of the check above.
  return `dev-only-${name}-not-for-production-use-0000`;
}

export const config = {
  env: process.env.NODE_ENV ?? 'development',
  isProd,
  port: Number(process.env.PORT ?? 3000),
  databaseUrl:
    process.env.DATABASE_URL ?? 'postgres://postgres:postgres@127.0.0.1:5433/orion_paints_db',
  jwtSecret: secret('JWT_SECRET'),
  qrHmacSecret: secret('QR_HMAC_SECRET'),
  otpSecret: secret('OTP_SECRET'),
  corsOrigins: (process.env.CORS_ORIGINS ?? 'http://localhost:3001').split(',').map((s) => s.trim()),
  smsProvider: process.env.SMS_PROVIDER ?? 'console',
  /** Business timezone for month boundaries (Credit Note months, expiry dates). */
  timezone: 'Asia/Kolkata',
  accessTokenTtl: { admin: '8h', mobile: '1h' } as const,
  refreshTokenDays: 30,
  otp: { ttlMinutes: 5, maxAttempts: 5, maxSendsPer10Min: 3 },
  redeem: { maxPerMinutePerDevice: 30, velocityWindowMin: 5, velocityThreshold: 15, geoLimitKm: 50 },
  qr: { maxBatchSize: 200_000 },
};
