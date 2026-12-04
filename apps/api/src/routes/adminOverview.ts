import { Router } from 'express';
import { config } from '../config.js';
import { pool } from '../db.js';

export const adminOverviewRouter = Router();

/** Executive overview KPIs (PRD Module 1). Any signed-in staff member can see the headline numbers. */
adminOverviewRouter.get('/', async (_req, res) => {
  const { rows } = await pool.query(
    `SELECT
       (SELECT COUNT(*)::int FROM qr_codes) AS "qrGenerated",
       (SELECT COUNT(*)::int FROM qr_batches WHERE status = 'active') AS "liveBatches",
       (SELECT COUNT(*)::int FROM qr_scans WHERE status = 'valid') AS "validScans",
       (SELECT COUNT(*)::int FROM qr_scans) AS "totalScans",
       (SELECT COALESCE(SUM(cash_paid), 0) FROM qr_scans
          WHERE status = 'valid' AND to_char(scanned_at AT TIME ZONE $1, 'YYYY-MM') = to_char(NOW() AT TIME ZONE $1, 'YYYY-MM')) AS "monthCashLiability",
       (SELECT COALESCE(SUM(points_earned), 0)::int FROM qr_scans WHERE status = 'valid') AS "pointsIssued",
       (SELECT COUNT(*)::int FROM painters WHERE status = 'active') AS "activePainters",
       (SELECT COUNT(*)::int FROM dealers WHERE status = 'active') AS "activeDealers",
       (SELECT COALESCE(SUM(total_coupon_cash_value + adjustments), 0) FROM dealer_credit_notes
          WHERE status IN ('draft', 'under_verification')) AS "pendingCnAmount",
       (SELECT COUNT(*)::int FROM fraud_alerts WHERE status = 'investigating' AND severity_num >= 80) AS "openHighSeverityAlerts",
       (SELECT COUNT(*)::int FROM factory_orders WHERE status IN ('backorder', 'submitted', 'processing', 'dispatched')) AS "openFactoryOrders",
       (SELECT COUNT(*)::int FROM reward_orders WHERE status IN ('confirmed', 'processing', 'dispatched')) AS "openRewardOrders",
       (SELECT COUNT(*)::int FROM kawach_policies WHERE status = 'pending_submission') AS "kawachToForward",
       (SELECT COUNT(*)::int FROM kawach_policies WHERE status = 'submitted_to_insurer') AS "kawachWithInsurer",
       (SELECT COUNT(*)::int FROM painters WHERE status <> 'archived' AND kyc_status = 'pending') AS "kycPending",
       to_char(NOW() AT TIME ZONE $1, 'Mon YYYY') AS "monthLabel"`,
    [config.timezone],
  );
  const recentAlerts = await pool.query(
    `SELECT f.id, f.type, f.severity_num AS severity, f.target_entity AS "targetEntity", f.details, f.created_at AS "createdAt",
            d.name AS "dealerName"
     FROM fraud_alerts f LEFT JOIN dealers d ON d.id = f.dealer_id
     WHERE f.status = 'investigating' ORDER BY f.created_at DESC LIMIT 5`,
  );
  const recentScans = await pool.query(
    `SELECT s.id, s.qr_serial AS serial, s.status, s.rejection_reason AS "rejectionReason", s.cash_paid AS "cashPaid",
            s.points_earned AS points, s.scanned_at AS "scannedAt", d.name AS "dealerName", p.name AS "painterName"
     FROM qr_scans s JOIN dealers d ON d.id = s.dealer_id LEFT JOIN painters p ON p.id = s.painter_id
     ORDER BY s.scanned_at DESC LIMIT 8`,
  );
  res.json({ kpis: rows[0], recentAlerts: recentAlerts.rows, recentScans: recentScans.rows });
});
