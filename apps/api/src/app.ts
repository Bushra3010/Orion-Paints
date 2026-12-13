import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { config } from './config.js';
import pg from 'pg';
import { pool, runWithPool } from './db.js';
import { errorHandler, HttpError } from './lib/errors.js';
import { authenticate, loadAdmin, loadDealer, loadPainter, requireRole } from './middleware/auth.js';
import { adminAnalyticsRouter } from './routes/adminAnalytics.js';
import { adminAuditRouter, adminSystemRouter } from './routes/adminAudit.js';
import { adminCreditNotesRouter } from './routes/adminCreditNotes.js';
import { adminFraudRouter } from './routes/adminFraud.js';
import { adminStaffRouter, changeOwnPassword } from './routes/adminStaff.js';
import { adminCollectionsRouter } from './routes/adminCollections.js';
import { adminDealersRouter } from './routes/adminDealers.js';
import { adminKawachRouter } from './routes/adminKawach.js';
import { adminLifeStoreRouter, adminRewardOrdersRouter } from './routes/adminLifeStore.js';
import { adminOrdersRouter } from './routes/adminOrders.js';
import { adminOverviewRouter } from './routes/adminOverview.js';
import { adminPaintersRouter } from './routes/adminPainters.js';
import { adminProductsRouter } from './routes/adminProducts.js';
import { adminQrBatchesRouter, adminQrCodesRouter } from './routes/adminQrBatches.js';
import { authRouter } from './routes/auth.js';
import { dealerRouter } from './routes/dealer.js';
import { dealerOrdersRouter } from './routes/dealerOrders.js';
import { dealerPaintersRouter } from './routes/dealerPainters.js';
import { lifeStoreRouter } from './routes/lifeStore.js';
import { painterRouter } from './routes/painter.js';
import { adminSchemesRouter } from './routes/adminSchemes.js';
import { adminRemindersRouter } from './routes/adminReminders.js';
import { adminNotificationsRouter, adminTasksRouter } from './routes/adminTasks.js';
import { dealerSchemesRouter, painterSchemesRouter, schemesPublicRouter } from './routes/schemes.js';

export interface AppOptions {
  /** Cloudflare Workers: a fresh pg pool per request (sockets cannot be shared across requests there). */
  requestPool?: () => pg.Pool;
}

export function createApp(opts: AppOptions = {}) {
  const app = express();
  if (opts.requestPool) {
    const make = opts.requestPool;
    app.use((_req, res, next) => {
      const p = make();
      // Close the request's connections once the response is done (Hyperdrive keeps the real pool warm).
      res.on('close', () => { p.end().catch(() => undefined); });
      runWithPool(p, next);
    });
  }
  app.set('trust proxy', 1); // behind Nginx
  app.disable('x-powered-by');
  app.use(helmet());
  app.use(cors({ origin: config.corsOrigins }));
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/v1/health', async (_req, res) => {
    await pool.query('SELECT 1');
    res.json({ ok: true });
  });

  app.use('/api/v1/auth', authRouter);
  app.use('/api/v1/life-store', lifeStoreRouter);
  app.use('/api/v1/schemes', schemesPublicRouter);

  const admin = express.Router();
  admin.use(authenticate, requireRole('admin'), loadAdmin);
  admin.get('/me', (req, res) => res.json({ user: req.admin }));
  admin.use('/me/password', changeOwnPassword);
  // After an admin password reset, nothing but /me and the password change works until a new password is set.
  admin.use((req, _res, next) => {
    if (req.admin!.must_change_password) throw new HttpError(403, 'password_change_required', 'Set a new password to continue');
    next();
  });
  admin.use('/overview', adminOverviewRouter);
  admin.use('/products', adminProductsRouter);
  admin.use('/qr-batches', adminQrBatchesRouter);
  admin.use('/qr-codes', adminQrCodesRouter);
  admin.use('/dealers', adminDealersRouter);
  admin.use('/collections', adminCollectionsRouter);
  admin.use('/orders', adminOrdersRouter);
  admin.use('/credit-notes', adminCreditNotesRouter);
  admin.use('/painters', adminPaintersRouter);
  admin.use('/life-store', adminLifeStoreRouter);
  admin.use('/reward-orders', adminRewardOrdersRouter);
  admin.use('/kawach', adminKawachRouter);
  admin.use('/fraud-alerts', adminFraudRouter);
  admin.use('/staff', adminStaffRouter);
  admin.use('/audit-logs', adminAuditRouter);
  admin.use('/analytics', adminAnalyticsRouter);
  admin.use('/system', adminSystemRouter);
  admin.use('/schemes', adminSchemesRouter);
  admin.use('/tasks', adminTasksRouter);
  admin.use('/payment-reminders', adminRemindersRouter);
  admin.use('/notifications', adminNotificationsRouter);
  app.use('/api/v1/admin', admin);

  const dealer = express.Router();
  dealer.use(authenticate, requireRole('dealer'), loadDealer);
  dealer.use(dealerRouter);
  dealer.use(dealerOrdersRouter);
  dealer.use(dealerPaintersRouter);
  dealer.use('/schemes', dealerSchemesRouter);
  app.use('/api/v1/dealer', dealer);

  const painter = express.Router();
  painter.use(authenticate, requireRole('painter'), loadPainter);
  painter.use(painterRouter);
  painter.use('/schemes', painterSchemesRouter);
  app.use('/api/v1/painter', painter);

  app.use((_req, _res, next) => next(new HttpError(404, 'not_found', 'Route not found')));
  app.use(errorHandler);
  return app;
}
