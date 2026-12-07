import { Router } from 'express';
import { z } from 'zod';
import { config } from '../config.js';
import { pool } from '../db.js';
import { auditFromReq } from '../lib/audit.js';
import { HttpError } from '../lib/errors.js';
import { csvRow } from '../lib/export.js';
import { isPdf, readStored, saveFile, singleUpload } from '../lib/storage.js';
import { dealerScope, regionGuard, requirePermission, salesmanDealerSql, salesmanScope } from '../middleware/auth.js';
import {
  cancelApplication, forwardToInsurer, getSettings, issuePolicy, loadPolicy, POLICY_SELECT, updatePolicyCoverage,
} from '../services/kawach.js';

/** Module 6: Orion Suraksha Kawach operations desk. */
export const adminKawachRouter = Router();
// Salesmen only open/act on applications of painters mapped to their dealers (404 otherwise).
adminKawachRouter.param('id', regionGuard(
  `SELECT d.salesman_id FROM kawach_policies k JOIN painters p ON p.id = k.painter_id LEFT JOIN dealers d ON d.id = p.mapped_dealer_id WHERE k.id = $1`));

const STATUSES = ['pending_submission', 'submitted_to_insurer', 'active', 'expired', 'cancelled'] as const;
const EFFECTIVE = `(CASE WHEN k.status = 'active' AND k.expiry_date < (NOW() AT TIME ZONE '${config.timezone}')::date THEN 'expired' ELSE k.status::text END)`;

adminKawachRouter.get('/settings', requirePermission('kawach', 'view'), async (_req, res) => {
  res.json({ settings: await getSettings() });
});

const coverage = z.number().int('Cover must be a whole rupee amount')
  .min(config.kawach.minCoverage, `Cover must be at least ₹${config.kawach.minCoverage.toLocaleString('en-IN')}`)
  .max(config.kawach.maxCoverage, `Cover cannot exceed ₹${config.kawach.maxCoverage.toLocaleString('en-IN')} (cashless, painter only)`);

/**
 * Dynamic premium and plan-wide cover (cashless cover for the registered painter only, at most ₹3,00,000): both apply to every future
 * enrolment/renewal only; applications already made keep their price and cover.
 */
adminKawachRouter.patch('/settings', requirePermission('kawach', 'edit'), async (req, res) => {
  const body = z.object({
    annualPointsCost: z.number().int().min(1).max(1_000_000).optional(),
    coverageAmount: coverage.optional(),
    helpline: z.string().trim().min(3).max(30).optional(),
  }).refine((b) => b.annualPointsCost !== undefined || b.coverageAmount !== undefined || b.helpline !== undefined,
    'Send annualPointsCost, coverageAmount or helpline').parse(req.body);
  const before = await getSettings();
  await pool.query(
    `UPDATE kawach_settings SET annual_points_cost = COALESCE($1, annual_points_cost), coverage_amount = COALESCE($2, coverage_amount),
       helpline = COALESCE($3, helpline), updated_by = $4, updated_at = NOW() WHERE id = 1`,
    [body.annualPointsCost ?? null, body.coverageAmount ?? null, body.helpline ?? null, req.admin!.id],
  );
  const settings = await getSettings();
  await auditFromReq(req, { action: 'kawach.settings', entityType: 'kawach_settings', entityId: null,
    metadata: {
      from: before.annualPointsCost, to: settings.annualPointsCost,
      coverageFrom: before.coverageAmount, coverageTo: settings.coverageAmount,
      helpline: body.helpline,
    } });
  res.json({ settings });
});

adminKawachRouter.get('/', requirePermission('kawach', 'view'), async (req, res) => {
  const q = z.object({
    status: z.enum([...STATUSES, 'all', 'expiring']).default('all'),
    search: z.string().trim().max(80).optional(),
  }).parse(req.query);
  const where: string[] = [];
  const params: unknown[] = [];
  if (q.status === 'expiring') {
    params.push(config.kawach.renewWindowDays);
    where.push(`${EFFECTIVE} = 'active' AND k.expiry_date <= (NOW() AT TIME ZONE '${config.timezone}')::date + $${params.length}::int`);
  } else if (q.status !== 'all') {
    params.push(q.status);
    where.push(`${EFFECTIVE} = $${params.length}`);
  }
  if (q.search) {
    params.push(`%${q.search}%`);
    where.push(`(p.name ILIKE $${params.length} OR p.phone LIKE $${params.length} OR k.policy_number ILIKE $${params.length} OR k.card_member_id ILIKE $${params.length})`);
  }
  const mine = dealerScope(req.admin, 'p.mapped_dealer_id', params); // salesmen: their dealers' painters only
  if (mine) where.push(mine);
  const own = `k.painter_id IN (SELECT pp.id FROM painters pp WHERE ${salesmanDealerSql('pp.mapped_dealer_id', '$1')})`;
  const [list, counts] = await Promise.all([
    pool.query(
      `${POLICY_SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
       ORDER BY CASE k.status WHEN 'pending_submission' THEN 0 WHEN 'submitted_to_insurer' THEN 1 ELSE 2 END, k.request_date DESC LIMIT 500`,
      params,
    ),
    pool.query(
      `SELECT ${EFFECTIVE} AS status, COUNT(*)::int AS n FROM kawach_policies k WHERE ($1::uuid IS NULL OR ${own}) GROUP BY 1
       UNION ALL
       SELECT 'expiring', COUNT(*)::int FROM kawach_policies k
       WHERE ${EFFECTIVE} = 'active' AND k.expiry_date <= (NOW() AT TIME ZONE '${config.timezone}')::date + ${config.kawach.renewWindowDays}
         AND ($1::uuid IS NULL OR ${own})`,
      [salesmanScope(req.admin)],
    ),
  ]);
  res.json({ policies: list.rows, statusCounts: counts.rows, settings: await getSettings() });
});

/**
 * Insurer packet (CSV) for the external broker: every application currently with the insurer desk.
 * Contains KYC identifiers, so it needs kawach.export and is audited.
 */
adminKawachRouter.get('/insurer-packet', requirePermission('kawach', 'export'), async (req, res) => {
  const { status } = z.object({ status: z.enum(['submitted_to_insurer', 'pending_submission']).default('submitted_to_insurer') }).parse(req.query);
  const { rows } = await pool.query(
    `SELECT k.id, k.request_date, k.forwarded_date, k.coverage_amount, k.nominee_snapshot, k.renewal_of,
            prev.policy_number AS prev_policy, p.name, p.phone, p.city, p.region, p.address, p.pincode,
            p.kyc_doc_type, p.kyc_doc_number, d.name AS dealer
     FROM kawach_policies k JOIN painters p ON p.id = k.painter_id
     LEFT JOIN dealers d ON d.id = p.mapped_dealer_id
     LEFT JOIN kawach_policies prev ON prev.id = k.renewal_of
     WHERE k.status = $1 AND ${salesmanDealerSql('p.mapped_dealer_id', '$2')} ORDER BY k.request_date`,
    [status, salesmanScope(req.admin)],
  );
  const lines = [
    csvRow(['Application Ref', 'Type', 'Previous Policy No', 'Member Name', 'Mobile', 'City', 'Region', 'Address', 'PIN',
      'KYC Doc Type', 'KYC Doc Number', 'Nominee Name', 'Nominee Relation', 'Nominee Mobile', 'Plan', 'Insured',
      'Cashless Cover (INR)', 'Requested On', 'Forwarded On', 'Mapped Dealer']),
    ...rows.map((r) => csvRow([r.id, r.renewal_of ? 'Renewal' : 'New', r.prev_policy ?? '', r.name, r.phone, r.city, r.region, r.address ?? '', r.pincode ?? '',
      r.kyc_doc_type ?? '', r.kyc_doc_number ?? '', r.nominee_snapshot?.name ?? '', r.nominee_snapshot?.relation ?? '', r.nominee_snapshot?.phone ?? '',
      'Cashless medical - network (tie-up) hospitals', 'Painter only (family not covered)', Number(r.coverage_amount).toFixed(2), new Date(r.request_date).toISOString().slice(0, 10),
      r.forwarded_date ? new Date(r.forwarded_date).toISOString().slice(0, 10) : '', r.dealer ?? ''])),
  ];
  await auditFromReq(req, { action: 'kawach.insurer_packet', entityType: 'kawach_policy', entityId: null, metadata: { status, count: rows.length } });
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="orion-suraksha-kawach-insurer-packet-${new Date().toISOString().slice(0, 10)}.csv"`);
  res.setHeader('Cache-Control', 'no-store');
  res.send('﻿' + lines.join('\r\n') + '\r\n');
});

/** Bulk "Forward to Insurer Desk". */
adminKawachRouter.post('/forward', requirePermission('kawach', 'edit'), async (req, res) => {
  const { ids: asked } = z.object({ ids: z.array(z.string().uuid()).min(1).max(500) }).parse(req.body);
  const ids = salesmanScope(req.admin) ? (await pool.query(
    `SELECT k.id FROM kawach_policies k JOIN painters p ON p.id = k.painter_id
     WHERE k.id = ANY($1::uuid[]) AND ${salesmanDealerSql('p.mapped_dealer_id', '$2')}`, [asked, salesmanScope(req.admin)])).rows.map((r) => r.id as string) : asked;
  const moved = ids.length ? await forwardToInsurer(ids, req.admin!.id) : [];
  for (const id of moved) await auditFromReq(req, { action: 'kawach.forward', entityType: 'kawach_policy', entityId: id });
  res.json({ forwarded: moved.length, skipped: asked.length - moved.length, ids: moved });
});

adminKawachRouter.get('/:id', requirePermission('kawach', 'view'), async (req, res) => {
  res.json({ policy: await loadPolicy(z.string().uuid().parse(req.params.id)) });
});

adminKawachRouter.post('/:id/forward', requirePermission('kawach', 'edit'), async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const moved = await forwardToInsurer([id], req.admin!.id);
  if (!moved.length) {
    const p = await loadPolicy(id);
    throw new HttpError(409, 'invalid_transition', `A ${p.status} application cannot be forwarded`);
  }
  await auditFromReq(req, { action: 'kawach.forward', entityType: 'kawach_policy', entityId: id });
  res.json({ policy: await loadPolicy(id) });
});

/** "Issue Kawach Card" (multipart/form-data): policy PDF + card member ID + policy number → active. */
adminKawachRouter.post('/:id/issue', requirePermission('kawach', 'edit'),
  singleUpload('policyPdf', config.uploads.policyPdfMaxBytes), async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((d) => !Number.isNaN(Date.parse(d)), 'Invalid date');
    const body = z.object({
      cardMemberId: z.string().trim().min(3).max(60).regex(/^[A-Za-z0-9/-]+$/, 'Letters, digits, / and - only'),
      policyNumber: z.string().trim().min(3).max(60).regex(/^[A-Za-z0-9/-]+$/, 'Letters, digits, / and - only'),
      issuedDate: date.optional().or(z.literal('').transform(() => undefined)),
      expiryDate: date.optional().or(z.literal('').transform(() => undefined)),
    }).parse(req.body);
    const file = req.file;
    if (!file) throw new HttpError(400, 'validation_error', 'policyPdf: Attach the policy PDF from the insurer');
    if (!isPdf(file.buffer)) throw new HttpError(415, 'unsupported_file', 'The policy document must be a PDF');

    const key = await saveFile('kawach', '.pdf', file.buffer);
    const name = (file.originalname || 'policy.pdf').replace(/[^\w.() -]/g, '_').slice(0, 200);
    const policy = await issuePolicy(id, { ...body, document: { key, name, size: file.size } }, req.admin!.id);
    await auditFromReq(req, { action: 'kawach.issue', entityType: 'kawach_policy', entityId: id,
      metadata: { policyNumber: body.policyNumber, cardMemberId: body.cardMemberId, file: name, bytes: file.size } });
    res.json({ policy });
  });

/** Per-policy cover change (one painter's cashless cover, at most ₹3,00,000), with a reason; audited with from/to. */
adminKawachRouter.patch('/:id/coverage', requirePermission('kawach', 'edit'), async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const body = z.object({ coverageAmount: coverage, reason: z.string().trim().min(3).max(500) }).parse(req.body);
  const { from, policy } = await updatePolicyCoverage(id, body.coverageAmount);
  await auditFromReq(req, { action: 'kawach.coverage', entityType: 'kawach_policy', entityId: id,
    metadata: { from, to: body.coverageAmount, reason: body.reason } });
  res.json({ policy });
});

adminKawachRouter.post('/:id/cancel', requirePermission('kawach', 'approve'), async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const { reason } = z.object({ reason: z.string().trim().min(3).max(500) }).parse(req.body);
  const policy = await cancelApplication(id, reason, req.admin!.id);
  await auditFromReq(req, { action: 'kawach.cancel', entityType: 'kawach_policy', entityId: id, metadata: { reason, refunded: policy.annualPointsCost } });
  res.json({ policy });
});

adminKawachRouter.get('/:id/document', requirePermission('kawach', 'view'), async (req, res) => {
  const id = z.string().uuid().parse(req.params.id);
  const { rows } = await pool.query(`SELECT policy_document_path, policy_document_name FROM kawach_policies WHERE id = $1`, [id]);
  if (!rows[0]?.policy_document_path) throw new HttpError(404, 'not_found', 'No policy document uploaded');
  const data = await readStored(rows[0].policy_document_path);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${String(rows[0].policy_document_name).replace(/"/g, '')}"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(data);
});
