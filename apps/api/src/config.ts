import 'dotenv/config';
import { fileURLToPath } from 'node:url';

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
  /** Production binds to 127.0.0.1 so only Nginx can reach the API. */
  host: process.env.HOST || '0.0.0.0',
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
  orders: {
    gstRate: 0.18,
    /** Flat freight per factory order, waived at or above the threshold (ex-GST subtotal). */
    freightFlat: Number(process.env.ORDER_FREIGHT_FLAT ?? 1500),
    freeFreightAbove: Number(process.env.ORDER_FREE_FREIGHT_ABOVE ?? 100_000),
    paymentTerms: ['Advance', 'Net 15', 'Net 30', 'Net 45'] as const,
  },
  tally: {
    company: process.env.TALLY_COMPANY ?? 'Orion Paints',
    /** Ledger debited for coupon reimbursements; party ledger = dealer name exactly as in Tally. */
    expenseLedger: process.env.TALLY_EXPENSE_LEDGER ?? 'Painter Loyalty Coupon Reimbursement',
  },
  /** Product-gap rule: SKUs bought by at least this share of other active dealers in the region (trailing 12 months). */
  productGapMinAdoption: 0.4,
  /**
   * Private files (Kawach policy PDFs) live here, outside any web root, and are only served through
   * RBAC-checked routes. Life Store images go in its `public/` sub-folder and are served openly.
   */
  uploadDir: process.env.UPLOAD_DIR || fileURLToPath(new URL('../uploads', import.meta.url)),
  uploads: { policyPdfMaxBytes: 10 * 1024 * 1024, imageMaxBytes: 2 * 1024 * 1024 },
  kawach: {
    /** A renewal can be applied for this many days before the current cover ends. */
    renewWindowDays: 30,
    /** Reference pack for the app's "buckets needed" estimate (points of a 20 L loyalty pack). */
    referencePackLitres: 20,
  },
  /** Monthly litres milestones shown as the painter app's progress ring (bonus schemes are set by HQ). */
  painterMilestonesLitres: [100, 250, 500, 1000],
  lifeStore: {
    categories: ['Tools & Equipment', 'Home Appliances', 'Kitchen & Dining', 'Safety Gear', 'Lifestyle & Electronics'] as const,
    maxItemsPerOrder: 20,
  },
};
