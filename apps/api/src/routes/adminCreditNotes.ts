import { Router, type Request } from 'express';
import { z } from 'zod';
import { config } from '../config.js';
import { pool, withTransaction } from '../db.js';
import { auditFromReq } from '../lib/audit.js';
import { HttpError } from '../lib/errors.js';
import { csvRow, money, toPaise } from '../lib/export.js';
import { currentMonth, MONTH_RE, monthEnded, monthLabel } from '../lib/periods.js';
import { regionGuard, regionScope, requirePermission, type AdminUser } from '../middleware/auth.js';
import { postLedger } from '../services/ledger.js';
import { tallyXml } from '../services/tally.js';

export const adminCreditNotesRouter = Router();

type CnStatus = 'draft' | 'under_verification' | 'approved' | 'exported_to_tally' | 'cn_issued' | 'reconciled' | 'disputed' | 'closed';
const APPROVED_OR_LATER: CnStatus[] = ['approved', 'exported_to_tally', 'cn_issued', 'reconciled', 'closed'];

/**
 * Month-end workflow. "submit" is the maker step (Accounts verifies the scans), "approve" the checker
 * step — done by a different person whose INR approval limit covers the amount.
 */
const ACTIONS = {
  submit: { from: ['draft', 'disputed'], to: 'under_verification', perm: 'edit', label: 'Submit for verification' },
  send_back: { from: ['under_verification'], to: 'draft', perm: 'edit', label: 'Send back to draft' },
  approve: { from: ['under_verification'], to: 'approved', perm: 'approve', label: 'Approve CN' },
  dispute: { from: ['draft', 'under_verification', 'approved'], to: 'disputed', perm: 'edit', label: 'Mark disputed' },
  issue: { from: ['approved', 'exported_to_tally'], to: 'cn_issued', perm: 'approve', label: 'Post on party ledger (CN issued)' },
  reconcile: { from: ['cn_issued'], to: 'reconciled', perm: 'edit', label: 'Mark reconciled' },
  close: { from: ['reconciled'], to: 'closed', perm: 'edit', label: 'Close' },
} as const satisfies Record<string, { from: CnStatus[]; to: CnStatus; perm: 'edit' | 'approve'; label: string }>;
type ActionName = keyof typeof ACTIONS;

const CN_SELECT = `SELECT cn.id, cn.cn_number AS "cnNumber", cn.dealer_id AS "dealerId", d.name AS "dealerName", d.code AS "dealerCode",
  d.region, d.city, d.state, d.address AS "dealerAddress", d.phone AS "dealerPhone", cn.reconciliation_month AS month,
  cn.total_scans AS "totalScans", cn.valid_scans AS "validScans", cn.rejected_scans AS "rejectedScans",
  cn.total_coupon_cash_value AS "totalCash", cn.adjustments, cn.adjustment_reason AS "adjustmentReason",
  cn.approved_amount AS "approvedAmount", cn.status, cn.dispute_reason AS "disputeReason",
  cn.tally_export_status AS "tallyExportStatus", cn.tally_voucher_ref AS "tallyVoucherRef",
  cn.verified_by AS "verifiedBy", vu.name AS "verifiedByName", cn.verified_at AS "verifiedAt",
  cn.approved_by AS "approvedBy", au.name AS "approvedByName", cn.approved_at AS "approvedAt",
  cn.exported_at AS "exportedAt", cn.issued_at AS "issuedAt", cn.created_at AS "createdAt", cn.updated_at AS "updatedAt"
  FROM dealer_credit_notes cn
  JOIN dealers d ON d.id = cn.dealer_id
  LEFT JOIN internal_users vu ON vu.id = cn.verified_by
  LEFT JOIN internal_users au ON au.id = cn.approved_by`;

interface CnRow {
  id: string; status: CnStatus; month: string; totalCash: number; adjustments: number; approvedAmount: number; verifiedBy: string | null;
  totalScans: number; validScans: number; rejectedScans: number; dealerId: string; cnNumber: string; dealerName: string; dealerCode: string;
  [k: string]: unknown;
}

/** Amount the CN is worth now: locked approved amount once approved, otherwise the provisional total. */
const cnAmount = (cn: CnRow) => (APPROVED_OR_LATER.includes(cn.status) ? cn.approvedAmount : Math.round((cn.totalCash + cn.adjustments) * 100) / 100);

function blockers(cn: CnRow, action: ActionName, admin: AdminUser): string | null {
  const a = ACTIONS[action];
  if (!(a.from as readonly string[]).includes(cn.status)) return `Not available while the CN is ${cn.status.replace(/_/g, ' ')}`;
  if (!admin.permissions.creditNotes?.[a.perm]) return `Requires permission creditNotes.${a.perm}`;
  if (action === 'submit' && !monthEnded(cn.month)) return `${monthLabel(cn.month)} is still open — scans are still coming in`;
  if (action === 'approve') {
    const amount = cnAmount(cn);
    if (cn.verifiedBy === admin.id) return 'Maker-checker: the person who submitted this CN cannot approve it';
    if (amount > admin.approval_limit) return `Amount exceeds your approval limit of ₹${admin.approval_limit.toLocaleString('en-IN')}`;
    if (amount < 0) return 'CN amount cannot be negative';
  }
  return null;
}

const withActions = (cn: CnRow, admin: AdminUser) => ({
  ...cn,
  cnAmount: cnAmount(cn),
  actions: (Object.keys(ACTIONS) as ActionName[])
    .filter((k) => (ACTIONS[k].from as readonly string[]).includes(cn.status))
    .map((k) => ({ action: k, label: ACTIONS[k].label, blockedReason: blockers(cn, k, admin) })),
  canAdjust: ['draft', 'under_verification', 'disputed'].includes(cn.status) && Boolean(admin.permissions.creditNotes?.edit),
});

async function getCn(id: string): Promise<CnRow> {
  const { rows } = await pool.query(`${CN_SELECT} WHERE cn.id = $1`, [id]);
  if (!rows[0]) throw new HttpError(404, 'not_found', 'Credit note not found');
  return rows[0];
}

const monthParam = z.string().regex(MONTH_RE, 'Use YYYY-MM');

// Region-restricted staff cannot open, act on or export another region's credit notes.
adminCreditNotesRouter.param('id', regionGuard(`SELECT d.region FROM dealer_credit_notes cn JOIN dealers d ON d.id = cn.dealer_id WHERE cn.id = $1`));

adminCreditNotesRouter.get('/months', requirePermission('creditNotes', 'view'), async (_req, res) => {
  const { rows } = await pool.query(`SELECT DISTINCT reconciliation_month AS m FROM dealer_credit_notes ORDER BY m DESC`);
  const months = new Set<string>([currentMonth(), ...rows.map((r) => r.m)]);
  res.json({ months: [...months].sort().reverse().map((m) => ({ month: m, label: monthLabel(m), open: !monthEnded(m) })) });
});

adminCreditNotesRouter.get('/', requirePermission('creditNotes', 'view'), async (req, res) => {
  const q = z.object({
    month: z.union([monthParam, z.literal('all')]).default('all'),
    search: z.string().trim().max(80).optional(),
    status: z.string().max(30).optional(),
  }).parse(req.query);
  const where: string[] = [];
  const params: unknown[] = [];
  if (q.month !== 'all') {
    params.push(q.month);
    where.push(`cn.reconciliation_month = $${params.length}`);
  }
  if (q.search) {
    params.push(`%${q.search}%`);
    where.push(`(d.name ILIKE $${params.length} OR d.code ILIKE $${params.length} OR cn.cn_number ILIKE $${params.length})`);
  }
  if (q.status && q.status !== 'all') {
    params.push(q.status);
    where.push(`cn.status = $${params.length}`);
  }
  const region = regionScope(req.admin);
  if (region) {
    params.push(region);
    where.push(`d.region = $${params.length}`);
  }
  const { rows } = await pool.query(
    `${CN_SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY cn.reconciliation_month DESC, d.name`,
    params,
  );
  const list = rows.map((r: CnRow) => withActions(r, req.admin!));
  const summary = list.reduce(
    (a, r) => ({
      count: a.count + 1,
      totalScans: a.totalScans + r.totalScans,
      validScans: a.validScans + r.validScans,
      rejectedScans: a.rejectedScans + r.rejectedScans,
      totalCashPaise: a.totalCashPaise + toPaise(r.totalCash),
      cnAmountPaise: a.cnAmountPaise + toPaise(r.cnAmount),
      approvedPaise: a.approvedPaise + (APPROVED_OR_LATER.includes(r.status) ? toPaise(r.approvedAmount) : 0),
      pendingPaise: a.pendingPaise + (['draft', 'under_verification'].includes(r.status) ? toPaise(r.cnAmount) : 0),
    }),
    { count: 0, totalScans: 0, validScans: 0, rejectedScans: 0, totalCashPaise: 0, cnAmountPaise: 0, approvedPaise: 0, pendingPaise: 0 },
  );
  res.json({
    creditNotes: list,
    summary: {
      count: summary.count, totalScans: summary.totalScans, validScans: summary.validScans, rejectedScans: summary.rejectedScans,
      totalCash: summary.totalCashPaise / 100, cnAmount: summary.cnAmountPaise / 100,
      approvedAmount: summary.approvedPaise / 100, pendingAmount: summary.pendingPaise / 100,
    },
    approvalLimit: req.admin!.approval_limit,
  });
});

/** Monthly Party Credit Note Reconciliation Sheet for direct party-ledger posting. */
adminCreditNotesRouter.get('/export-sheet', requirePermission('creditNotes', 'export'), async (req, res) => {
  const { month } = z.object({ month: monthParam }).parse(req.query);
  const { rows } = await pool.query(`${CN_SELECT} WHERE cn.reconciliation_month = $1 AND ($2::text IS NULL OR d.region = $2::text) ORDER BY d.name`,
    [month, regionScope(req.admin)]);
  const header = ['Party Ledger Name', 'Dealer Code', 'Region', 'City', 'Reconciliation Month', 'CN Number', 'Total Scans', 'Valid Coupons',
    'Rejected Coupons', 'Total Coupon Cash (INR)', 'Adjustments (INR)', 'Adjustment Reason', 'CN Amount (INR)', 'Amount Basis',
    'Posting Status', 'Tally Voucher Ref', 'Verified By', 'Approved By', 'Approved At'];
  const t = { scans: 0, valid: 0, rejected: 0, cash: 0, adj: 0, cn: 0, approved: 0 };
  const lines = rows.map((r: CnRow) => {
    const amt = cnAmount(r);
    const approved = APPROVED_OR_LATER.includes(r.status);
    t.scans += r.totalScans as number; t.valid += r.validScans as number; t.rejected += r.rejectedScans as number;
    t.cash += toPaise(r.totalCash); t.adj += toPaise(r.adjustments); t.cn += toPaise(amt); if (approved) t.approved += toPaise(amt);
    return csvRow([r.dealerName, r.dealerCode, r.region, r.city, r.month, r.cnNumber, r.totalScans, r.validScans, r.rejectedScans,
      money(r.totalCash), money(r.adjustments), r.adjustmentReason ?? '', money(amt), approved ? 'Approved (locked)' : 'Provisional',
      r.status, r.tallyVoucherRef ?? '', r.verifiedByName ?? '', r.approvedByName ?? '',
      r.approvedAt ? new Date(r.approvedAt as string).toISOString() : '']);
  });
  const csv = [
    csvRow([`Orion Paints — Monthly Party Credit Note Reconciliation Sheet — ${monthLabel(month)}`]),
    csvRow(header),
    ...lines,
    csvRow(['TOTAL', '', '', '', month, `${rows.length} parties`, t.scans, t.valid, t.rejected, money(t.cash / 100), money(t.adj / 100), '',
      money(t.cn / 100), '', '', '', '', '', '']),
    csvRow(['TOTAL APPROVED (matches Tally export)', '', '', '', month, '', '', '', '', '', '', '', money(t.approved / 100)]),
  ].join('\r\n');
  await auditFromReq(req, { action: 'cn.export_sheet', entityType: 'credit_note_month', entityId: month });
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="orion-party-cn-sheet-${month}.csv"`);
  res.send('﻿' + csv + '\r\n'); // BOM so Excel opens ₹ and names correctly
});

/**
 * Tally export for a month: every approved, non-zero CN not yet exported. Marks them exported_to_tally
 * in the same transaction, so a CN can never be exported twice by accident.
 */
adminCreditNotesRouter.post('/tally-export', requirePermission('creditNotes', 'export'), async (req, res) => {
  const { month } = z.object({ month: monthParam }).parse(req.body);
  const { xml, count } = await withTransaction(async (c) => {
    const { rows } = await c.query(
      `SELECT cn.id, cn.cn_number, cn.reconciliation_month, cn.valid_scans, cn.approved_amount, d.name, d.code
       FROM dealer_credit_notes cn JOIN dealers d ON d.id = cn.dealer_id
       WHERE cn.reconciliation_month = $1 AND cn.status = 'approved' AND cn.approved_amount > 0
         AND ($2::text IS NULL OR d.region = $2::text)
       ORDER BY d.name FOR UPDATE OF cn`,
      [month, regionScope(req.admin)],
    );
    if (!rows.length) throw new HttpError(409, 'nothing_to_export', `No approved credit notes waiting for Tally export in ${monthLabel(month)}`);
    const out = tallyXml(rows.map((r) => ({ cnNumber: r.cn_number, dealerName: r.name, dealerCode: r.code, month: r.reconciliation_month,
      validScans: r.valid_scans, approvedAmount: r.approved_amount })));
    await c.query(
      `UPDATE dealer_credit_notes SET status = 'exported_to_tally', tally_export_status = 'exported', tally_voucher_ref = cn_number,
              exported_at = NOW(), updated_at = NOW() WHERE id = ANY($1::uuid[])`,
      [rows.map((r) => r.id)],
    );
    await auditFromReq(req, { action: 'cn.tally_export', entityType: 'credit_note_month', entityId: month,
      metadata: { count: rows.length, total: out.totalPaise / 100, cnNumbers: rows.map((r) => r.cn_number) } }, c);
    return { xml: out.xml, count: rows.length };
  });
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="orion-tally-credit-notes-${month}.xml"`);
  res.setHeader('X-Voucher-Count', String(count));
  res.send(xml);
});

adminCreditNotesRouter.get('/:id', requirePermission('creditNotes', 'view'), async (req, res) => {
  const cn = await getCn(z.string().uuid().parse(req.params.id));
  res.json({ creditNote: withActions(cn, req.admin!), monthLabel: monthLabel(cn.month), monthOpen: !monthEnded(cn.month) });
});

/** Every scan behind the CN: the transaction-level proof Accounts verifies. */
adminCreditNotesRouter.get('/:id/scans', requirePermission('creditNotes', 'view'), async (req, res) => {
  const cn = await getCn(z.string().uuid().parse(req.params.id));
  const { rows } = await pool.query(
    `SELECT s.id, s.scanned_at AS "scannedAt", s.qr_serial AS serial, s.status, s.rejection_reason AS "rejectionReason",
            s.cash_paid AS "cashPaid", s.points_earned AS points, p.name AS "painterName", p.phone AS "painterPhone",
            pr.sku, pr.name AS "productName", pr.pack_size AS "packSize", b.batch_number AS "batchNumber"
     FROM qr_scans s
     LEFT JOIN painters p ON p.id = s.painter_id
     LEFT JOIN qr_codes qc ON qc.id = s.qr_code_id
     LEFT JOIN products pr ON pr.id = qc.product_id
     LEFT JOIN qr_batches b ON b.id = qc.batch_id
     WHERE s.dealer_id = $1 AND to_char(s.scanned_at AT TIME ZONE $2, 'YYYY-MM') = $3
     ORDER BY s.scanned_at`,
    [cn.dealerId, config.timezone, cn.month],
  );
  res.json({ scans: rows });
});

adminCreditNotesRouter.get('/:id/tally-xml', requirePermission('creditNotes', 'export'), async (req, res) => {
  const cn = await getCn(z.string().uuid().parse(req.params.id));
  if (!APPROVED_OR_LATER.includes(cn.status)) throw new HttpError(409, 'not_approved', 'Only approved credit notes can be exported to Tally');
  if (cn.approvedAmount <= 0) throw new HttpError(409, 'zero_amount', 'A zero-value credit note has no Tally voucher');
  const { xml } = tallyXml([{ cnNumber: cn.cnNumber as string, dealerName: cn.dealerName as string, dealerCode: cn.dealerCode as string,
    month: cn.month, validScans: cn.validScans as number, approvedAmount: cn.approvedAmount }]);
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${cn.cnNumber}.xml"`);
  res.send(xml);
});

adminCreditNotesRouter.patch('/:id/adjustment', requirePermission('creditNotes', 'edit'), async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const { adjustments, reason } = z.object({
    adjustments: z.number().min(-10_000_000).max(10_000_000).multipleOf(0.01),
    reason: z.string().trim().min(3).max(500),
  }).parse(req.body);
  await withTransaction(async (c) => {
    const { rows } = await c.query(`SELECT status, total_coupon_cash_value, adjustments FROM dealer_credit_notes WHERE id = $1 FOR UPDATE`, [id]);
    const cn = rows[0];
    if (!cn) throw new HttpError(404, 'not_found', 'Credit note not found');
    if (!['draft', 'under_verification', 'disputed'].includes(cn.status)) throw new HttpError(409, 'locked', 'Approved credit notes are locked');
    if (cn.total_coupon_cash_value + adjustments < 0) throw new HttpError(422, 'negative_amount', 'Adjustment would make the CN amount negative');
    await c.query(`UPDATE dealer_credit_notes SET adjustments = $2, adjustment_reason = $3, updated_at = NOW() WHERE id = $1`, [id, adjustments, reason]);
    await auditFromReq(req, { action: 'cn.adjust', entityType: 'credit_note', entityId: id, metadata: { from: cn.adjustments, to: adjustments, reason } }, c);
  });
  const cn = await getCn(id);
  res.json({ creditNote: withActions(cn, req.admin!) });
});

async function runAction(req: Request, id: string, action: ActionName, reason?: string) {
  await withTransaction(async (c) => {
    const { rows } = await c.query(`${CN_SELECT} WHERE cn.id = $1 FOR UPDATE OF cn`, [id]);
    const cn: CnRow | undefined = rows[0];
    if (!cn) throw new HttpError(404, 'not_found', 'Credit note not found');
    const blocked = blockers(cn, action, req.admin!);
    if (blocked) throw new HttpError(blocked.startsWith('Requires permission') ? 403 : 409, 'action_blocked', blocked);
    if (action === 'dispute' && !reason) throw new HttpError(400, 'validation_error', 'reason: A reason is required to mark a dispute');

    const to = ACTIONS[action].to;
    const sets: string[] = ['status = $2', 'updated_at = NOW()'];
    const params: unknown[] = [id, to];
    const add = (sql: string, v: unknown) => { params.push(v); sets.push(`${sql} = $${params.length}`); };
    if (action === 'submit') { add('verified_by', req.admin!.id); sets.push('verified_at = NOW()'); }
    if (action === 'send_back' || action === 'dispute') { sets.push('approved_by = NULL', 'approved_at = NULL', 'approved_amount = 0'); }
    if (action === 'dispute') add('dispute_reason', reason);
    if (action === 'approve') { add('approved_by', req.admin!.id); add('approved_amount', cnAmount(cn)); sets.push('approved_at = NOW()'); }
    if (action === 'issue') {
      sets.push('issued_at = NOW()');
      if (cn.approvedAmount > 0) {
        await postLedger(c, { dealerId: cn.dealerId as string, type: 'credit_note', amount: -cn.approvedAmount, referenceId: id,
          referenceNo: cn.cnNumber as string, description: `Credit note ${cn.cnNumber} · coupons ${monthLabel(cn.month)}`, createdBy: req.admin!.id });
      }
    }
    await c.query(`UPDATE dealer_credit_notes SET ${sets.join(', ')} WHERE id = $1`, params);
    await auditFromReq(req, { action: `cn.${action}`, entityType: 'credit_note', entityId: id,
      metadata: { from: cn.status, to, amount: cnAmount(cn), reason } }, c);
  });
}

adminCreditNotesRouter.post('/:id/actions', requirePermission('creditNotes', 'view'), async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const { action, reason } = z.object({
    action: z.enum(Object.keys(ACTIONS) as [ActionName, ...ActionName[]]),
    reason: z.string().trim().min(3).max(500).optional(),
  }).parse(req.body);
  await runAction(req, id, action, reason);
  res.json({ creditNote: withActions(await getCn(id), req.admin!) });
});

/** PRD §7.3 alias: PATCH /credit-notes/:id/approve */
adminCreditNotesRouter.patch('/:id/approve', requirePermission('creditNotes', 'approve'), async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  await runAction(req, id, 'approve');
  res.json({ creditNote: withActions(await getCn(id), req.admin!) });
});
