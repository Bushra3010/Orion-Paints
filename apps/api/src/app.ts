import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { config } from './config.js';
import { pool } from './db.js';
import { errorHandler, HttpError } from './lib/errors.js';
import { authenticate, loadAdmin, loadDealer, requireRole } from './middleware/auth.js';
import { adminCreditNotesRouter } from './routes/adminCreditNotes.js';
import { adminDealersRouter } from './routes/adminDealers.js';
import { adminOrdersRouter } from './routes/adminOrders.js';
import { adminOverviewRouter } from './routes/adminOverview.js';
import { adminProductsRouter } from './routes/adminProducts.js';
import { adminQrBatchesRouter, adminQrCodesRouter } from './routes/adminQrBatches.js';
import { authRouter } from './routes/auth.js';
import { dealerRouter } from './routes/dealer.js';
import { dealerOrdersRouter } from './routes/dealerOrders.js';

export function createApp() {
  const app = express();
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

  const admin = express.Router();
  admin.use(authenticate, requireRole('admin'), loadAdmin);
  admin.get('/me', (req, res) => res.json({ user: req.admin }));
  admin.use('/overview', adminOverviewRouter);
  admin.use('/products', adminProductsRouter);
  admin.use('/qr-batches', adminQrBatchesRouter);
  admin.use('/qr-codes', adminQrCodesRouter);
  admin.use('/dealers', adminDealersRouter);
  admin.use('/orders', adminOrdersRouter);
  admin.use('/credit-notes', adminCreditNotesRouter);
  app.use('/api/v1/admin', admin);

  const dealer = express.Router();
  dealer.use(authenticate, requireRole('dealer'), loadDealer);
  dealer.use(dealerRouter);
  dealer.use(dealerOrdersRouter);
  app.use('/api/v1/dealer', dealer);

  app.use((_req, _res, next) => next(new HttpError(404, 'not_found', 'Route not found')));
  app.use(errorHandler);
  return app;
}
