import { Router } from 'express';
import { config } from '../config.js';
import { pool } from '../db.js';
import { salesmanDealerSql, salesmanScope } from '../middleware/auth.js';

export const adminOverviewRouter = Router();

/**
 * Executive overview KPIs (PRD Module 1). Any signed-in staff member can see the headline numbers;
 * a salesman's numbers cover only their own dealers ($2 = salesman id, NULL for everyone else).
 */
adminOverviewRouter.get('/', async (req, res) => {
  const sid = salesmanScope(req.admin);
  const S = (dealerIdExpr: string, ph = '$2') => salesmanDealerSql(dealerIdExpr, ph);
  const painterOf = (painterIdExpr: string) => `${painterIdExpr} IN (SELECT pp.id FROM painters pp WHERE ${S('pp.mapped_dealer_id')})`;
  const { rows } = await pool.query(
    `SELECT
       (SELECT COUNT(*)::int FROM qr_codes) AS "qrGenerated",
       (SELECT COUNT(*)::int FROM qr_batches WHERE status = 'active') AS "liveBatches",
       (SELECT COUNT(*)::int FROM qr_scans WHERE status = 'valid' AND ${S('dealer_id')}) AS "validScans",
       (SELECT COUNT(*)::int FROM qr_scans WHERE ${S('dealer_id')}) AS "totalScans",
       (SELECT COALESCE(SUM(cash_paid), 0) FROM qr_scans
          WHERE status = 'valid' AND to_char(scanned_at AT TIME ZONE $1, 'YYYY-MM') = to_char(NOW() AT TIME ZONE $1, 'YYYY-MM')
            AND ${S('dealer_id')}) AS "monthCashLiability",
       (SELECT COALESCE(SUM(points_earned), 0)::int FROM qr_scans WHERE status = 'valid' AND ${S('dealer_id')}) AS "pointsIssued",
       (SELECT COUNT(*)::int FROM painters WHERE status = 'active' AND ${S('mapped_dealer_id')}) AS "activePainters",
       (SELECT COUNT(*)::int FROM dealers WHERE status = 'active' AND ${S('id')}) AS "activeDealers",
       (SELECT COALESCE(SUM(total_coupon_cash_value + adjustments), 0) FROM dealer_credit_notes
          WHERE status IN ('draft', 'under_verification') AND ${S('dealer_id')}) AS "pendingCnAmount",
       (SELECT COUNT(*)::int FROM fraud_alerts WHERE status = 'investigating' AND severity_num >= 80 AND ${S('dealer_id')}) AS "openHighSeverityAlerts",
       (SELECT COUNT(*)::int FROM factory_orders WHERE status IN ('backorder', 'submitted', 'processing', 'dispatched') AND ${S('dealer_id')}) AS "openFactoryOrders",
       (SELECT COUNT(*)::int FROM reward_orders WHERE status IN ('confirmed', 'processing', 'dispatched') AND ($2::uuid IS NULL OR ${painterOf('painter_id')})) AS "openRewardOrders",
       (SELECT COUNT(*)::int FROM kawach_policies WHERE status = 'pending_submission' AND ($2::uuid IS NULL OR ${painterOf('painter_id')})) AS "kawachToForward",
       (SELECT COUNT(*)::int FROM kawach_policies WHERE status = 'submitted_to_insurer' AND ($2::uuid IS NULL OR ${painterOf('painter_id')})) AS "kawachWithInsurer",
       (SELECT COUNT(*)::int FROM painters WHERE status <> 'archived' AND kyc_status = 'pending' AND ${S('mapped_dealer_id')}) AS "kycPending",
       to_char(NOW() AT TIME ZONE $1, 'Mon YYYY') AS "monthLabel"`,
    [config.timezone, sid],
  );
  const recentAlerts = await pool.query(
    `SELECT f.id, f.type, f.severity_num AS severity, f.target_entity AS "targetEntity", f.details, f.created_at AS "createdAt",
            d.name AS "dealerName"
     FROM fraud_alerts f LEFT JOIN dealers d ON d.id = f.dealer_id
     WHERE f.status = 'investigating' AND ${S('f.dealer_id', '$1')} ORDER BY f.created_at DESC LIMIT 5`,
    [sid],
  );
  const recentScans = await pool.query(
    `SELECT s.id, s.qr_serial AS serial, s.status, s.rejection_reason AS "rejectionReason", s.cash_paid AS "cashPaid",
            s.points_earned AS points, s.scanned_at AS "scannedAt", d.name AS "dealerName", p.name AS "painterName"
     FROM qr_scans s JOIN dealers d ON d.id = s.dealer_id LEFT JOIN painters p ON p.id = s.painter_id
     WHERE ${S('s.dealer_id', '$1')}
     ORDER BY s.scanned_at DESC LIMIT 8`,
    [sid],
  );
  res.json({ kpis: rows[0], recentAlerts: recentAlerts.rows, recentScans: recentScans.rows });
});
