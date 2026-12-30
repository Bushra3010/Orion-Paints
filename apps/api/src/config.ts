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

/** Where uploads live on a Node server; unused on Cloudflare (R2). Guarded because Workers bundles have no file URL. */
function defaultUploadDir(): string {
  try {
    return fileURLToPath(new URL('../uploads', import.meta.url));
  } catch {
    return '/tmp/orion-uploads';
  }
}

export const config = {
  env: process.env.NODE_ENV ?? 'development',
  isProd,
  /**
   * Public demo: OTPs are shown on screen (no SMS gateway yet) and demo accounts can sign in.
   * Everything else (secrets, cookies, CORS) still runs in production mode.
   */
  demoMode: process.env.DEMO_MODE === 'true',
  port: Number(process.env.PORT ?? 3000),
  /** Production binds to 127.0.0.1 so only Nginx can reach the API. */
  host: process.env.HOST || '0.0.0.0',
  databaseUrl:
    process.env.DATABASE_URL ?? 'postgres://postgres:postgres@127.0.0.1:5433/orion_paints_db',
  jwtSecret: secret('JWT_SECRET'),
  qrHmacSecret: secret('QR_HMAC_SECRET'),
  otpSecret: secret('OTP_SECRET'),
  corsOrigins: (process.env.CORS_ORIGINS ?? 'http://localhost:3001').split(',').map((s) => s.trim()),
  /** console (prints the OTP; dev / demo only) or apitxt (real SMS through apitxt.com). */
  smsProvider: process.env.SMS_PROVIDER ?? 'console',
  apitxt: {
    url: 'https://apitxt.com/api/sendOTP',
    authKey: process.env.APITXT_AUTH_KEY ?? '',
    /** Optional own SMS template id from the apitxt dashboard; blank = apitxt's default OTP message. */
    templateId: process.env.APITXT_OTP_TEMPLATE_ID ?? '',
  },
  /** OTPs may be returned to the screen only while no real SMS gateway is connected, and never in real production. */
  get showOtp(): boolean {
    return this.smsProvider === 'console' && (!this.isProd || this.demoMode);
  },
  /** Business timezone for month boundaries (Credit Note months, expiry dates). */
  timezone: 'Asia/Kolkata',
  accessTokenTtl: { admin: '8h', mobile: '1h' } as const,
  refreshTokenDays: 30,
  otp: { ttlMinutes: 5, maxAttempts: 5, maxSendsPer10Min: 3 },
  redeem: { maxPerMinutePerDevice: 30, velocityWindowMin: 5, velocityThreshold: 15, geoLimitKm: 50 },
  qr: { maxBatchSize: 200_000 },
  orders: {
    /**
     * Orders are billed at dealer price only: no GST or freight lines (the tax_gst / freight columns stay 0 for
     * new orders; older orders keep what they were billed). Dealers do not pick payment terms at checkout.
     */
    defaultPaymentTerms: 'Net 30',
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
  uploadDir: process.env.UPLOAD_DIR || defaultUploadDir(),
  uploads: { policyPdfMaxBytes: 10 * 1024 * 1024, imageMaxBytes: 2 * 1024 * 1024 },
  kawach: {
    /** A renewal can be applied for this many days before the current cover ends. */
    renewWindowDays: 30,
    /** Reference pack for the app's "buckets needed" estimate (points of a 20 L loyalty pack). */
    referencePackLitres: 20,
    /**
     * Bounds for the cashless cover HQ can set (₹), plan-wide or on one policy. Suraksha Kawach covers the
     * registered painter only (no family) for up to ₹3,00,000 cashless at the insurer's network hospitals;
     * the DB enforces the same ceiling (migration 013).
     */
    minCoverage: 10_000,
    maxCoverage: 300_000,
  },
  /** Monthly litres milestones shown as the painter app's progress ring (bonus schemes are set by HQ). */
  painterMilestonesLitres: [100, 250, 500, 1000],
  lifeStore: {
    categories: ['Tools & Equipment', 'Home Appliances', 'Kitchen & Dining', 'Safety Gear', 'Lifestyle & Electronics'] as const,
    maxItemsPerOrder: 20,
  },
};
