import { z } from 'zod';
import { config } from '../config.js';
import { pool, withTransaction, type Queryable } from '../db.js';
import { HttpError } from '../lib/errors.js';
import { removeStored } from '../lib/storage.js';
import { movePoints } from './wallet.js';

export interface Nominee {
  name: string;
  relation: string;
  phone: string;
}

export const MEMBER_RELATIONS = ['spouse', 'son', 'daughter'] as const;
export type MemberRelation = (typeof MEMBER_RELATIONS)[number];

/** A family member on the GHI family floater (the painter is always covered and is not listed). */
export interface FamilyMember {
  name: string;
  relation: MemberRelation;
  dob: string;
}

const isChild = (m: { relation: string }) => m.relation === 'son' || m.relation === 'daughter';

/** YYYY-MM-DD `years` before `day` (same calendar day; 29 Feb falls back to 28 Feb). */
function yearsBefore(day: string, years: number) {
  const [y, m, d] = day.split('-').map(Number);
  const dt = new Date(Date.UTC(y - years, m - 1, d));
  if (dt.getUTCMonth() !== m - 1) dt.setUTCDate(0);
  return dt.toISOString().slice(0, 10);
}

/** A child is covered while younger than config.kawach.maxChildAgeYears on `today`. */
export const childAgedOut = (dob: string, today = todayIst()) => dob <= yearsBefore(today, config.kawach.maxChildAgeYears);

const dob = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date of birth must be YYYY-MM-DD')
  .refine((d) => !Number.isNaN(Date.parse(d)) && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d, 'Invalid date of birth')
  .refine((d) => d >= '1900-01-01', 'Invalid date of birth')
  .refine((d) => d <= todayIst(), 'Date of birth cannot be in the future');

export const familyMemberSchema = z.object({
  name: z.string().trim().min(2, 'Member name must be 2–100 characters').max(100, 'Member name must be 2–100 characters'),
  relation: z.enum(MEMBER_RELATIONS),
  dob,
});

/** Family floater members: at most config.kawach.maxSpouses spouse and maxChildren children, children under maxChildAgeYears. */
export const familyMembersSchema = z.array(familyMemberSchema)
  .max(config.kawach.maxSpouses + config.kawach.maxChildren)
  .superRefine((list, ctx) => {
    const { maxSpouses, maxChildren, maxChildAgeYears } = config.kawach;
    if (list.filter((m) => m.relation === 'spouse').length > maxSpouses) {
      ctx.addIssue({ code: 'custom', message: `At most ${maxSpouses} spouse can be covered` });
    }
    if (list.filter(isChild).length > maxChildren) {
      ctx.addIssue({ code: 'custom', message: `At most ${maxChildren} children can be covered` });
    }
    const today = todayIst();
    list.forEach((m, i) => {
      if (isChild(m) && childAgedOut(m.dob, today)) {
        ctx.addIssue({ code: 'custom', path: [i, 'dob'], message: `${m.name}: children are covered until they turn ${maxChildAgeYears}` });
      }
    });
  });

/** "Spouse: Sunita Devi (1990-04-12); Son: Raju (2015-06-01)" — the insurer packet's members column. */
export const formatMembers = (members: FamilyMember[] | null | undefined) =>
  (members ?? []).map((m) => `${m.relation[0].toUpperCase()}${m.relation.slice(1)}: ${m.name} (${m.dob})`).join('; ');

export async function getSettings(q: Queryable = pool) {
  const { rows } = await q.query(
    `SELECT s.annual_points_cost AS "annualPointsCost", s.coverage_amount AS "coverageAmount", s.helpline,
            s.updated_at AS "updatedAt", u.name AS "updatedBy"
     FROM kawach_settings s LEFT JOIN internal_users u ON u.id = s.updated_by WHERE s.id = 1`,
  );
  return rows[0] as { annualPointsCost: number; coverageAmount: number; helpline: string; updatedAt: string; updatedBy: string | null };
}

/** Today's date in IST as YYYY-MM-DD (cover dates are Indian calendar dates). */
export const todayIst = (now = new Date()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: config.timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);

export const POLICY_SELECT = `
  SELECT k.id, k.status, k.card_member_id AS "cardMemberId", k.policy_number AS "policyNumber",
         k.coverage_amount AS "coverageAmount", k.annual_points_cost AS "annualPointsCost", k.auto_renew AS "autoRenew",
         k.nominee_snapshot AS nominee, k.members, k.policy_document_name AS "documentName", k.policy_document_size AS "documentSize",
         (k.policy_document_path IS NOT NULL) AS "hasDocument",
         k.request_date AS "requestDate", k.forwarded_date AS "forwardedDate", k.issued_date AS "issuedDate",
         k.expiry_date AS "expiryDate", k.cancelled_at AS "cancelledAt", k.cancel_reason AS "cancelReason",
         k.renewal_of AS "renewalOf", k.updated_at AS "updatedAt",
         fb.name AS "forwardedBy", ub.name AS "issuedBy", cb.name AS "cancelledBy",
         p.id AS "painterId", p.name AS "painterName", p.phone AS "painterPhone", p.city AS "painterCity", p.region AS "painterRegion",
         p.kyc_status AS "kycStatus", p.kyc_doc_type AS "kycDocType", p.status AS "painterStatus", p.reward_points AS "painterPoints",
         d.name AS "dealerName", d.code AS "dealerCode",
         CASE WHEN k.status = 'active' AND k.expiry_date < (NOW() AT TIME ZONE '${config.timezone}')::date THEN 'expired'
              ELSE k.status::text END AS "effectiveStatus"
  FROM kawach_policies k
  JOIN painters p ON p.id = k.painter_id
  LEFT JOIN dealers d ON d.id = p.mapped_dealer_id
  LEFT JOIN internal_users fb ON fb.id = k.forwarded_by
  LEFT JOIN internal_users ub ON ub.id = k.uploaded_by
  LEFT JOIN internal_users cb ON cb.id = k.cancelled_by`;

export async function loadPolicy(id: string, q: Queryable = pool) {
  const { rows } = await q.query(`${POLICY_SELECT} WHERE k.id = $1`, [id]);
  if (!rows[0]) throw new HttpError(404, 'not_found', 'Kawach application not found');
  return rows[0];
}

/** Average points of an active 20 L loyalty pack: the app's "≈ N buckets to go" estimate. */
async function referencePackPoints(q: Queryable): Promise<number | null> {
  const { rows } = await q.query(
    `SELECT ROUND(AVG(default_points_value))::int AS pts FROM products
     WHERE active AND eligible_loyalty AND pack_volume_litres = $1 AND default_points_value > 0`,
    [config.kawach.referencePackLitres],
  );
  return rows[0]?.pts ?? null;
}

const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);

/**
 * Everything the painter app's Kawach screen needs: the card (latest active cover), any application in
 * progress, the derived display state, and why the enrol/renew button is disabled if it is.
 */
export async function painterKawach(painterId: string, q: Queryable = pool) {
  const settings = await getSettings(q);
  const today = todayIst();
  const p = await q.query(
    `SELECT reward_points, status, kyc_status, nominee_name, nominee_relation, nominee_phone FROM painters WHERE id = $1`,
    [painterId],
  );
  const painter = p.rows[0];
  if (!painter) throw new HttpError(404, 'not_found', 'Painter not found');

  const [card, application, last] = await Promise.all([
    q.query(`${POLICY_SELECT} WHERE k.painter_id = $1 AND k.status IN ('active', 'expired', 'warning') AND k.issued_date IS NOT NULL
             ORDER BY k.expiry_date DESC LIMIT 1`, [painterId]),
    q.query(`${POLICY_SELECT} WHERE k.painter_id = $1 AND k.status IN ('pending_submission', 'submitted_to_insurer') LIMIT 1`, [painterId]),
    q.query(`${POLICY_SELECT} WHERE k.painter_id = $1 ORDER BY k.request_date DESC LIMIT 1`, [painterId]),
  ]);
  const policy = card.rows[0] ?? null;
  const inProgress = application.rows[0] ?? null;
  const lastCancelled = last.rows[0]?.status === 'cancelled' ? last.rows[0] : null;

  const cost = settings.annualPointsCost;
  const shortfall = Math.max(0, cost - painter.reward_points);
  const packPoints = await referencePackPoints(q);

  let state: 'not_enrolled' | 'pending_submission' | 'submitted_to_insurer' | 'active' | 'renewal_due' | 'warning' | 'expired' = 'not_enrolled';
  let daysLeft: number | null = null;
  if (policy) {
    daysLeft = daysBetween(today, policy.expiryDate);
    if (daysLeft < 0) state = 'expired';
    else if (daysLeft <= config.kawach.renewWindowDays) state = shortfall > 0 ? 'warning' : 'renewal_due';
    else state = 'active';
  }
  if (inProgress) state = inProgress.status;

  const blockers: { code: string; message: string }[] = [];
  if (painter.status !== 'active') blockers.push({ code: 'painter_on_hold', message: 'Your account is on hold.' });
  if (painter.kyc_status !== 'verified') blockers.push({ code: 'kyc_not_verified', message: 'KYC must be verified before enrolling.' });
  if (inProgress) blockers.push({ code: 'application_in_progress', message: 'An application is already being processed.' });
  if (!inProgress && policy && daysLeft !== null && daysLeft > config.kawach.renewWindowDays) {
    blockers.push({ code: 'already_covered', message: `Renewal opens ${config.kawach.renewWindowDays} days before your cover ends.` });
  }
  if (shortfall > 0) blockers.push({ code: 'insufficient_points', message: `You need ${shortfall} more points.` });

  return {
    settings,
    state,
    policy,
    application: inProgress,
    lastCancelled,
    daysLeft,
    balance: painter.reward_points as number,
    shortfall,
    referencePackPoints: packPoints,
    bucketsNeeded: shortfall > 0 && packPoints ? Math.ceil(shortfall / packPoints) : 0,
    canApply: blockers.length === 0,
    blockers,
    savedNominee: painter.nominee_name
      ? { name: painter.nominee_name, relation: painter.nominee_relation, phone: painter.nominee_phone }
      : null,
    /** Pre-fills the family floater form: the members of the painter's latest policy, minus children who have aged out. */
    savedMembers: ((last.rows[0]?.members ?? []) as FamilyMember[]).filter((m) => !(isChild(m) && childAgedOut(m.dob, today))),
    memberLimits: {
      maxSpouses: config.kawach.maxSpouses,
      maxChildren: config.kawach.maxChildren,
      maxChildAgeYears: config.kawach.maxChildAgeYears,
    },
  };
}

/**
 * PRD §7.4: deducts annual_points_cost and inserts a pending_submission application, atomically.
 * `members` is the GHI family floater list; when omitted, a renewal keeps the renewed policy's members
 * (children who have aged out are dropped) and a first enrolment covers the painter alone.
 */
export async function applyKawach(painterId: string, nominee: Nominee, members?: FamilyMember[]) {
  const id = await withTransaction(async (c) => {
    const p = await c.query(`SELECT id, name, phone, status, kyc_status, kyc_doc_type, city, region FROM painters WHERE id = $1 FOR UPDATE`, [painterId]);
    const painter = p.rows[0];
    if (!painter) throw new HttpError(404, 'not_found', 'Painter not found');
    if (painter.status !== 'active') throw new HttpError(403, 'painter_on_hold', 'Your account is on hold. Please contact your dealer.');
    if (painter.kyc_status !== 'verified') throw new HttpError(422, 'kyc_not_verified', 'Your KYC must be verified before enrolling in Suraksha Kawach.');

    const open = await c.query(`SELECT 1 FROM kawach_policies WHERE painter_id = $1 AND status IN ('pending_submission', 'submitted_to_insurer')`, [painterId]);
    if (open.rows[0]) throw new HttpError(409, 'application_in_progress', 'An application is already being processed.');

    const cur = await c.query(
      `SELECT id, expiry_date, members FROM kawach_policies WHERE painter_id = $1 AND status = 'active' ORDER BY expiry_date DESC LIMIT 1`,
      [painterId],
    );
    const current = cur.rows[0];
    if (current && daysBetween(todayIst(), current.expiry_date) > config.kawach.renewWindowDays) {
      throw new HttpError(409, 'already_covered', `You are covered until ${current.expiry_date}. Renewal opens ${config.kawach.renewWindowDays} days before that.`);
    }

    const today = todayIst();
    const family = members ?? ((current?.members ?? []) as FamilyMember[]).filter((m) => !(isChild(m) && childAgedOut(m.dob, today)));
    const settings = await getSettings(c);
    await c.query(`UPDATE painters SET nominee_name = $2, nominee_relation = $3, nominee_phone = $4 WHERE id = $1`,
      [painterId, nominee.name, nominee.relation, nominee.phone]);
    const snapshot = {
      ...nominee,
      painterName: painter.name,
      painterPhone: painter.phone,
      city: painter.city,
      region: painter.region,
      kycDocType: painter.kyc_doc_type,
    };
    const ins = await c.query(
      `INSERT INTO kawach_policies (painter_id, coverage_amount, annual_points_cost, nominee_snapshot, members, renewal_of)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [painterId, settings.coverageAmount, settings.annualPointsCost, JSON.stringify(snapshot), JSON.stringify(family), current?.id ?? null],
    );
    const pid = ins.rows[0].id as string;
    await movePoints(c, {
      painterId, delta: -settings.annualPointsCost, type: 'kawach_renewal', referenceId: pid,
      description: current ? 'Orion Suraksha Kawach · annual renewal' : 'Orion Suraksha Kawach · enrolment',
    });
    return pid;
  });
  return loadPolicy(id);
}

/** pending_submission → submitted_to_insurer for one or many applications. Returns the ids actually moved. */
export async function forwardToInsurer(ids: string[], adminId: string): Promise<string[]> {
  const { rows } = await pool.query(
    `UPDATE kawach_policies SET status = 'submitted_to_insurer', forwarded_date = NOW(), forwarded_by = $2, updated_at = NOW()
     WHERE id = ANY($1::uuid[]) AND status = 'pending_submission' RETURNING id`,
    [ids, adminId],
  );
  return rows.map((r) => r.id as string);
}

export interface IssueInput {
  cardMemberId: string;
  policyNumber: string;
  issuedDate?: string;
  expiryDate?: string;
  document: { key: string; name: string; size: number };
}

/**
 * Issues the card: stores policy number, member ID and PDF, sets status active. A renewal's cover starts
 * the day after the previous cover ends. Re-running on an active policy corrects the details / replaces the PDF.
 */
export async function issuePolicy(id: string, input: IssueInput, adminId: string) {
  let oldKey: string | null = null;
  await withTransaction(async (c) => {
    const { rows } = await c.query(
      `SELECT k.id, k.status, k.renewal_of, k.issued_date, k.expiry_date, k.policy_document_path, prev.expiry_date AS prev_expiry
       FROM kawach_policies k LEFT JOIN kawach_policies prev ON prev.id = k.renewal_of
       WHERE k.id = $1 FOR UPDATE OF k`,
      [id],
    );
    const k = rows[0];
    if (!k) throw new HttpError(404, 'not_found', 'Kawach application not found');
    if (k.status === 'pending_submission') throw new HttpError(409, 'invalid_transition', 'Forward the application to the insurer desk before issuing the card');
    if (!['submitted_to_insurer', 'active'].includes(k.status)) throw new HttpError(409, 'invalid_transition', `A ${k.status} application cannot be issued`);

    const today = todayIst();
    let start = input.issuedDate ?? k.issued_date ?? today;
    if (!input.issuedDate && !k.issued_date && k.prev_expiry && k.prev_expiry >= today) {
      const d = new Date(`${k.prev_expiry}T00:00:00Z`);
      d.setUTCDate(d.getUTCDate() + 1);
      start = d.toISOString().slice(0, 10);
    }
    let end = input.expiryDate ?? (input.issuedDate ? null : k.expiry_date);
    if (!end) {
      const d = new Date(`${start}T00:00:00Z`);
      d.setUTCFullYear(d.getUTCFullYear() + 1);
      d.setUTCDate(d.getUTCDate() - 1);
      end = d.toISOString().slice(0, 10);
    }
    if (end <= start) throw new HttpError(400, 'validation_error', 'expiryDate must be after the cover start date');

    oldKey = k.policy_document_path;
    await c.query(
      `UPDATE kawach_policies SET status = 'active', card_member_id = $2, policy_number = $3, issued_date = $4, expiry_date = $5,
         policy_document_path = $6, policy_document_name = $7, policy_document_size = $8, uploaded_by = $9, updated_at = NOW()
       WHERE id = $1`,
      [id, input.cardMemberId, input.policyNumber, start, end, input.document.key, input.document.name, input.document.size, adminId],
    );
  }).catch(async (err) => {
    await removeStored(input.document.key); // nothing references the new file
    throw err;
  });
  if (oldKey && oldKey !== input.document.key) await removeStored(oldKey);
  return loadPolicy(id);
}

/**
 * HQ changes the sum insured on one policy (e.g. the insurer agreed a different cover for this painter).
 * Allowed until the policy is cancelled or its cover has ended. Returns the previous amount for the audit trail.
 */
export async function updatePolicyCoverage(id: string, coverageAmount: number) {
  const from = await withTransaction(async (c) => {
    const { rows } = await c.query(
      `SELECT status, coverage_amount, expiry_date < $2::date AS lapsed FROM kawach_policies WHERE id = $1 FOR UPDATE`,
      [id, todayIst()],
    );
    const k = rows[0];
    if (!k) throw new HttpError(404, 'not_found', 'Kawach application not found');
    if (k.status === 'cancelled' || k.status === 'expired' || (k.status === 'active' && k.lapsed)) {
      throw new HttpError(409, 'invalid_transition', `The cover of a ${k.status === 'cancelled' ? 'cancelled' : 'expired'} policy cannot be changed`);
    }
    if (Number(k.coverage_amount) === coverageAmount) {
      throw new HttpError(400, 'validation_error', 'coverageAmount: The policy already has this cover');
    }
    await c.query(`UPDATE kawach_policies SET coverage_amount = $2, updated_at = NOW() WHERE id = $1`, [id, coverageAmount]);
    return Number(k.coverage_amount);
  });
  return { from, policy: await loadPolicy(id) };
}

/** HQ cancels an application that cannot go ahead; the points come back to the painter. */
export async function cancelApplication(id: string, reason: string, adminId: string) {
  await withTransaction(async (c) => {
    const { rows } = await c.query(`SELECT id, painter_id, status, annual_points_cost FROM kawach_policies WHERE id = $1 FOR UPDATE`, [id]);
    const k = rows[0];
    if (!k) throw new HttpError(404, 'not_found', 'Kawach application not found');
    if (!['pending_submission', 'submitted_to_insurer'].includes(k.status)) {
      throw new HttpError(409, 'invalid_transition', `A ${k.status} policy cannot be cancelled here`);
    }
    await c.query(
      `UPDATE kawach_policies SET status = 'cancelled', cancelled_at = NOW(), cancelled_by = $2, cancel_reason = $3, updated_at = NOW() WHERE id = $1`,
      [id, adminId, reason],
    );
    await movePoints(c, { painterId: k.painter_id, delta: k.annual_points_cost, type: 'kawach_refund', referenceId: id,
      description: 'Refund · Suraksha Kawach application cancelled' });
  });
  return loadPolicy(id);
}

/**
 * Daily job (cron): marks lapsed covers expired, and for auto-renew covers inside the renewal window
 * files the renewal application when the painter has enough points. Safe to run repeatedly.
 */
export async function kawachSweep(now = new Date()) {
  const today = todayIst(now);
  const expired = await pool.query(
    `UPDATE kawach_policies SET status = 'expired', updated_at = NOW() WHERE status = 'active' AND expiry_date < $1::date RETURNING id`,
    [today],
  );
  const due = await pool.query(
    `SELECT k.painter_id, p.nominee_name, p.nominee_relation, p.nominee_phone
     FROM kawach_policies k JOIN painters p ON p.id = k.painter_id
     WHERE k.status = 'active' AND k.auto_renew
       AND k.expiry_date <= $1::date + $2::int
       AND k.expiry_date = (SELECT MAX(expiry_date) FROM kawach_policies x WHERE x.painter_id = k.painter_id AND x.status = 'active')
       AND NOT EXISTS (SELECT 1 FROM kawach_policies o WHERE o.painter_id = k.painter_id AND o.status IN ('pending_submission', 'submitted_to_insurer'))`,
    [today, config.kawach.renewWindowDays],
  );
  let renewed = 0;
  let skipped = 0;
  for (const r of due.rows) {
    try {
      await applyKawach(r.painter_id, { name: r.nominee_name, relation: r.nominee_relation, phone: r.nominee_phone });
      renewed++;
    } catch {
      skipped++; // insufficient points, KYC or hold: the app shows the painter why
    }
  }
  return { expired: expired.rowCount ?? 0, renewed, skipped };
}
