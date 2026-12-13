import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../db.js';
import { listNotifications, markRead } from '../services/notifications.js';
import { redeemScan, validateScan } from '../services/redeem.js';
import { maybeRunReminderSweep } from '../services/reminders.js';

export const dealerRouter = Router();

const scanBase = {
  tokenOrSerial: z.string().trim().min(4).max(130),
  painterId: z.string().uuid(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  deviceId: z.string().trim().min(1).max(120).optional(),
};

dealerRouter.get('/me', (req, res) => {
  res.json({ dealer: req.dealer });
});

/** Mapped painters for the scanner's "select painter" dropdown. */
dealerRouter.get('/painters', async (req, res) => {
  const { search } = z.object({ search: z.string().trim().max(60).optional() }).parse(req.query);
  const { rows } = await pool.query(
    `SELECT id, name, phone, city, kyc_status AS "kycStatus", status, reward_points AS "rewardPoints"
     FROM painters
     WHERE mapped_dealer_id = $1 AND status <> 'archived'
       AND ($2::text IS NULL OR name ILIKE '%' || $2 || '%' OR phone LIKE $2 || '%')
     ORDER BY name`,
    [req.dealer!.id, search || null],
  );
  res.json({ painters: rows });
});

dealerRouter.post('/qr/validate', async (req, res) => {
  const input = z.object(scanBase).parse(req.body);
  res.json(await validateScan(req.dealer!, input));
});

dealerRouter.post('/qr/redeem', async (req, res) => {
  const input = z
    .object({
      ...scanBase,
      // The dealer must tick "I confirm I have paid ₹X cash to <painter>" — anything but literal true is refused.
      cashConfirmedPaid: z.literal(true, { message: 'Confirm that cash has been paid to the painter' }),
      deviceId: z.string().trim().min(1).max(120),
      // "Add this product's volume to the running scheme?" — omitted = YES.
      addToSchemes: z.boolean().default(true),
    })
    .parse(req.body);
  const receipt = await redeemScan(req.dealer!, input, req.ip ?? null);
  res.json({ redeemed: true, receipt });
});

/** Dealer notifications (payment reminders). Opening the list runs the daily reminder sweep if it has not run today. */
dealerRouter.get('/notifications', async (req, res) => {
  await maybeRunReminderSweep();
  res.json(await listNotifications({ type: 'dealer', id: req.dealer!.id }));
});

dealerRouter.post('/notifications/read', async (req, res) => {
  const { ids } = z.object({ ids: z.array(z.string().uuid()).max(200).optional() }).parse(req.body ?? {});
  await markRead({ type: 'dealer', id: req.dealer!.id }, ids);
  res.json({ ok: true });
});
