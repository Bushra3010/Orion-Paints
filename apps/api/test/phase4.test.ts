import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pool } from '../src/db.js';
import { addMonths, currentMonth } from '../src/lib/periods.js';
import { api, backdateToPreviousMonth, bearer, createAdmin, createBatch, createDealer, createPainter, createProduct, loginByOtp } from './helpers.js';

let admin: Awaited<ReturnType<typeof createAdmin>>;
let product: { id: string };
const PREV = addMonths(currentMonth(), -1);
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4a00000000049454e44ae426082', 'hex');

beforeAll(async () => {
  admin = await createAdmin();
  product = await createProduct(admin.token);
});
afterAll(() => pool.end());

const as = (token: string) => ({
  get: (url: string) => api().get(url).set(bearer(token)),
  post: (url: string, body?: object) => api().post(url).set(bearer(token)).send(body),
  patch: (url: string, body?: object) => api().patch(url).set(bearer(token)).send(body),
});
const login = (email: string, password: string) => api().post('/api/v1/auth/admin/login').send({ email, password });
let n = 0;
const email = () => `p4-${Date.now()}-${++n}@test.local`;

/** Creates a staff member through the Staff API and signs them in, setting a permanent password. */
async function staffViaApi(granter: string, body: Record<string, unknown>) {
  const created = await as(granter).post('/api/v1/admin/staff', { region: 'All India', approvalLimit: 0, roleName: 'Tester', ...body });
  expect({ s: created.status, b: created.body }).toMatchObject({ s: 201 });
  const first = await login(body.email as string, created.body.temporaryPassword);
  const password = `NewPassw0rd-${n}`;
  await as(first.body.accessToken).post('/api/v1/admin/me/password', { currentPassword: created.body.temporaryPassword, newPassword: password });
  const again = await login(body.email as string, password);
  return { id: created.body.staff.id as string, token: again.body.accessToken as string, password };
}

async function dealerScans(region = 'North') {
  const dealer = await createDealer({ region });
  const painter = await createPainter(dealer.id);
  const s = await loginByOtp(dealer.phone);
  const { codes, batch } = await createBatch(admin.token, product.id, { region: 'All India' });
  const redeem = (code: { encrypted_token: string }) => api().post('/api/v1/dealer/qr/redeem').set(bearer(s.accessToken))
    .send({ tokenOrSerial: code.encrypted_token, painterId: painter.id, cashConfirmedPaid: true, deviceId: `dev-${dealer.id}` });
  return { dealer, painter, session: s, codes, batch, redeem };
}

describe('staff & RBAC (Module 11)', () => {
  it('new staff get a one-time password and must change it before doing anything else', async () => {
    const meta = await as(admin.token).get('/api/v1/admin/staff/meta');
    const t = meta.body.templates.Finance;
    const mail = email();
    const created = await as(admin.token).post('/api/v1/admin/staff', { name: 'Priya Accounts', email: mail, department: 'Finance', region: 'All India', ...t });
    expect(created.status).toBe(201);
    expect(created.body.staff).toMatchObject({ department: 'Finance', approvalLimit: 50_000, mustChangePassword: true });
    expect(created.body.staff.password_hash).toBeUndefined();

    const first = await login(mail, created.body.temporaryPassword);
    expect(first.body.profile.mustChangePassword).toBe(true);
    const tok = first.body.accessToken;
    expect((await as(tok).get('/api/v1/admin/credit-notes')).body.error.code).toBe('password_change_required');
    expect((await as(tok).get('/api/v1/admin/me')).status).toBe(200);
    expect((await as(tok).post('/api/v1/admin/me/password', { newPassword: 'short1' })).status).toBe(400);
    expect((await as(tok).post('/api/v1/admin/me/password', { newPassword: created.body.temporaryPassword })).status).toBe(400);
    // Forced change after a temporary password: signing in with it was enough, it is not asked for again.
    expect((await as(tok).post('/api/v1/admin/me/password', { newPassword: 'Ledger-2026-ok' })).status).toBe(200);
    expect((await as(tok).get('/api/v1/admin/credit-notes')).status).toBe(200);
    expect((await login(mail, created.body.temporaryPassword)).status).toBe(401);
    const again = await login(mail, 'Ledger-2026-ok');
    expect(again.body.profile.mustChangePassword).toBe(false);
    // A normal change still needs the current password (stray spaces around it are ignored).
    const t2 = again.body.accessToken;
    expect((await as(t2).post('/api/v1/admin/me/password', { newPassword: 'Another1234' })).status).toBe(422);
    expect((await as(t2).post('/api/v1/admin/me/password', { currentPassword: 'wrong', newPassword: 'Another1234' })).status).toBe(422);
    expect((await as(t2).post('/api/v1/admin/me/password', { currentPassword: ' Ledger-2026-ok ', newPassword: 'Another1234' })).status).toBe(200);
  });

  it('nobody can grant access or limits beyond their own, or manage a more senior admin', async () => {
    const mgr = await staffViaApi(admin.token, {
      name: 'Regional HR', email: email(), department: 'Operations', approvalLimit: 10_000,
      permissions: { staff: { view: true, edit: true }, creditNotes: { view: true }, dealers: { view: true } },
    });
    const base = { name: 'New Joiner', email: email(), department: 'Sales', region: 'All India', roleName: 'Sales', approvalLimit: 0 };
    const esc = await as(mgr.token).post('/api/v1/admin/staff', { ...base, permissions: { creditNotes: { view: true, approve: true } } });
    expect(esc.status).toBe(403);
    expect(esc.body.error).toMatchObject({ code: 'permission_escalation', details: { permissions: ['creditNotes.approve'] } });
    expect((await as(mgr.token).post('/api/v1/admin/staff', { ...base, approvalLimit: 20_000, permissions: {} })).body.error.code).toBe('permission_escalation');
    const ok = await as(mgr.token).post('/api/v1/admin/staff', { ...base, permissions: { dealers: { view: true } } });
    expect(ok.status).toBe(201);

    // The manager cannot touch the Super Admin, nor themselves.
    expect((await as(mgr.token).patch(`/api/v1/admin/staff/${admin.id}/status`, { status: 'disabled' })).status).toBe(403);
    expect((await as(mgr.token).post(`/api/v1/admin/staff/${admin.id}/reset-password`)).status).toBe(403);
    expect((await as(mgr.token).patch(`/api/v1/admin/staff/${mgr.id}`, { approvalLimit: 0 })).status).toBe(403);
    expect((await as(admin.token).patch(`/api/v1/admin/staff/${admin.id}/status`, { status: 'disabled' })).status).toBe(403);
    // Staff without staff.view cannot see the list at all.
    const plain = await createAdmin({ dealers: { view: true } });
    expect((await as(plain.token).get('/api/v1/admin/staff')).status).toBe(403);
  });

  it('disabling signs the person out; a password reset forces a new password', async () => {
    const s = await staffViaApi(admin.token, { name: 'Temp Ops', email: email(), department: 'Operations', permissions: { products: { view: true } } });
    const reset = await as(admin.token).post(`/api/v1/admin/staff/${s.id}/reset-password`);
    expect(reset.body.temporaryPassword).toMatch(/^Orion-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
    expect(reset.body.temporaryPassword).toMatch(/\d/);
    const user = (await pool.query(`SELECT email FROM internal_users WHERE id = $1`, [s.id])).rows[0].email;
    expect((await login(user, s.password)).status).toBe(401);
    expect((await login(user, reset.body.temporaryPassword)).body.profile.mustChangePassword).toBe(true);

    const res = await login(user, reset.body.temporaryPassword);
    await as(admin.token).patch(`/api/v1/admin/staff/${s.id}/status`, { status: 'disabled' });
    expect((await as(res.body.accessToken).get('/api/v1/admin/me')).status).toBe(401);
    expect((await api().post('/api/v1/auth/refresh').send({ refreshToken: res.body.refreshToken })).status).toBe(401);
    expect((await login(user, reset.body.temporaryPassword)).status).toBe(401);
  });

  /** PRD Phase 4 acceptance: Finance users cannot approve CNs above their approval_limit. */
  it('ACCEPTANCE: a Finance user cannot approve a credit note above their approval limit', async () => {
    const t = (await as(admin.token).get('/api/v1/admin/staff/meta')).body.templates.Finance;
    const finance = await staffViaApi(admin.token, { name: 'Finance Checker', email: email(), department: 'Finance', ...t });
    expect(t.approvalLimit).toBe(50_000);
    const maker = await createAdmin({ creditNotes: { view: true, edit: true } });
    const cnFor = async (amount: number) => {
      const d = await dealerScans();
      await d.redeem(d.codes[0]);
      await backdateToPreviousMonth(d.dealer.id, PREV);
      const cn = (await pool.query(`UPDATE dealer_credit_notes SET total_coupon_cash_value = $2 WHERE dealer_id = $1 RETURNING id`, [d.dealer.id, amount])).rows[0].id;
      expect((await as(maker.token).post(`/api/v1/admin/credit-notes/${cn}/actions`, { action: 'submit' })).status).toBe(200);
      return cn as string;
    };
    const big = await cnFor(60_000);
    const refused = await as(finance.token).patch(`/api/v1/admin/credit-notes/${big}/approve`);
    expect(refused.status).toBe(409);
    expect(refused.body.error.message).toMatch(/approval limit/);
    const view = await as(finance.token).get(`/api/v1/admin/credit-notes/${big}`);
    expect(view.body.creditNote.status).toBe('under_verification');

    const small = await cnFor(45_000);
    const ok = await as(finance.token).patch(`/api/v1/admin/credit-notes/${small}/approve`);
    expect(ok.body.creditNote).toMatchObject({ status: 'approved', approvedAmount: 45_000 });
  });
});

describe('fraud & risk center (Module 12)', () => {
  it('lists alerts with evidence, needs a note to close, and one-click blocks with the right permission', async () => {
    const d = await dealerScans();
    await d.redeem(d.codes[0]);
    expect((await d.redeem(d.codes[0])).status).toBe(409); // duplicate → severity 95 alert
    const list = await as(admin.token).get('/api/v1/admin/fraud-alerts').query({ search: d.dealer.code });
    const alert = list.body.alerts.find((a: { type: string }) => a.type === 'duplicate_attempt');
    expect(alert).toMatchObject({ severity: 95, status: 'investigating', dealerId: d.dealer.id, qrStatus: 'redeemed', batchId: d.batch.id });

    const detail = await as(admin.token).get(`/api/v1/admin/fraud-alerts/${alert.id}`);
    expect(detail.body.scansAround.length).toBeGreaterThanOrEqual(2);

    expect((await as(admin.token).patch(`/api/v1/admin/fraud-alerts/${alert.id}`, { status: 'dismissed' })).status).toBe(400);

    const analyst = await createAdmin({ fraud: { view: true, edit: true, approve: true } });
    expect((await as(analyst.token).post(`/api/v1/admin/fraud-alerts/${alert.id}/block`, { target: 'dealer', note: 'Repeated duplicates' })).status).toBe(403);

    expect((await as(analyst.token).post(`/api/v1/admin/fraud-alerts/${alert.id}/block`, { target: 'qr', note: 'Check coupon' })).status).toBe(403);

    // Blocking an already-redeemed coupon changes nothing (it is accounting history) but closes the alert with a record.
    const qr = await as(admin.token).post(`/api/v1/admin/fraud-alerts/${alert.id}/block`, { target: 'qr', note: 'Coupon checked' });
    expect(qr.body.action).toMatch(/already redeemed; no change/);
    expect(qr.body.alert).toMatchObject({ status: 'resolved', resolution: 'blocked' });
    expect((await pool.query(`SELECT status FROM qr_codes WHERE serial_number = $1`, [alert.targetEntity])).rows[0].status).toBe('redeemed');

    // A second duplicate raises a fresh alert; this time the dealer is put on hold.
    await d.redeem(d.codes[0]);
    const fresh = (await as(admin.token).get('/api/v1/admin/fraud-alerts').query({ search: d.dealer.code })).body.alerts[0];
    expect(fresh.id).not.toBe(alert.id);
    const res = await as(admin.token).post(`/api/v1/admin/fraud-alerts/${fresh.id}/block`, { target: 'dealer', note: 'Repeated duplicate scans' });
    expect(res.status).toBe(200);
    expect(res.body.alert).toMatchObject({ status: 'resolved', resolution: 'blocked', dealerStatus: 'hold' });
    expect(res.body.action).toMatch(/put on hold/);
    expect((await d.redeem(d.codes[2])).body.error.code).toBe('dealer_on_hold');
  });

  it('a duplicate caught at the app\'s check step still raises the severity-95 alert; a valid check writes nothing', async () => {
    const d = await dealerScans();
    await d.redeem(d.codes[0]);
    const check = (code: { encrypted_token: string }) => api().post('/api/v1/dealer/qr/validate').set(bearer(d.session.accessToken))
      .send({ tokenOrSerial: code.encrypted_token, painterId: d.painter.id, deviceId: 'counter-tab' });
    const alertsFor = async () => (await pool.query(`SELECT type, severity_num FROM fraud_alerts WHERE dealer_id = $1`, [d.dealer.id])).rows;

    expect((await check(d.codes[1])).body.valid).toBe(true);
    expect(await alertsFor()).toHaveLength(0);
    const dup = await check(d.codes[0]);
    expect(dup.body).toMatchObject({ valid: false, code: 'already_redeemed' });
    expect(await alertsFor()).toEqual([{ type: 'duplicate_attempt', severity_num: 95 }]);
    const rejected = await pool.query(`SELECT device_fingerprint FROM qr_scans WHERE dealer_id = $1 AND status = 'rejected'`, [d.dealer.id]);
    expect(rejected.rows).toEqual([{ device_fingerprint: 'counter-tab' }]);
  });

  it('blocks a batch from a blocked-batch alert and resolves / dismisses with notes', async () => {
    const d = await dealerScans();
    await as(admin.token).patch(`/api/v1/admin/qr-batches/${d.batch.id}/status`, { status: 'blocked' });
    await d.redeem(d.codes[3]); // blocked_batch alert
    const a = (await as(admin.token).get('/api/v1/admin/fraud-alerts').query({ type: 'blocked_batch', search: d.dealer.code })).body.alerts[0];
    expect(a).toBeTruthy();
    const dis = await as(admin.token).patch(`/api/v1/admin/fraud-alerts/${a.id}`, { status: 'dismissed', note: 'QC hold already in place' });
    expect(dis.body.alert).toMatchObject({ status: 'dismissed', resolution: 'dismissed', notes: 'QC hold already in place' });
    expect(dis.body.alert.resolvedBy).toBeTruthy();
    const back = await as(admin.token).patch(`/api/v1/admin/fraud-alerts/${a.id}`, { status: 'investigating' });
    expect(back.body.alert).toMatchObject({ status: 'investigating', resolution: null });
    const b = await as(admin.token).post(`/api/v1/admin/fraud-alerts/${a.id}/block`, { target: 'batch', note: 'Keep quarantined' });
    expect(b.body.action).toMatch(/Batch .* blocked/);
  });
});

describe('region restriction', () => {
  it('region-locked staff only see and act on their own region', async () => {
    const north = await dealerScans('North');
    await north.redeem(north.codes[0]);
    await north.redeem(north.codes[0]);
    await backdateToPreviousMonth(north.dealer.id, PREV);
    const cn = (await pool.query(`SELECT id FROM dealer_credit_notes WHERE dealer_id = $1`, [north.dealer.id])).rows[0].id;

    const south = await createAdmin({ dealers: { view: true }, painters: { view: true }, creditNotes: { view: true, approve: true }, fraud: { view: true }, analytics: { view: true } });
    await pool.query(`UPDATE internal_users SET region = 'South' WHERE id = $1`, [south.id]);

    expect((await as(south.token).get(`/api/v1/admin/dealers/${north.dealer.id}`)).status).toBe(404);
    expect((await as(south.token).get(`/api/v1/admin/painters/${north.painter.id}`)).status).toBe(404);
    expect((await as(south.token).get(`/api/v1/admin/credit-notes/${cn}`)).status).toBe(404);
    expect((await as(south.token).post(`/api/v1/admin/credit-notes/${cn}/actions`, { action: 'approve' })).status).toBe(404);
    const dealers = await as(south.token).get('/api/v1/admin/dealers').query({ region: 'North', search: north.dealer.code });
    expect(dealers.body.dealers).toHaveLength(0);
    const cns = await as(south.token).get('/api/v1/admin/credit-notes');
    expect(cns.body.creditNotes.every((c: { region: string }) => c.region === 'South')).toBe(true);
    const alerts = await as(south.token).get('/api/v1/admin/fraud-alerts').query({ status: 'all' });
    expect(alerts.body.alerts.every((a: { dealerRegion: string }) => a.dealerRegion === 'South')).toBe(true);
    const analytics = await as(south.token).get('/api/v1/admin/analytics').query({ region: 'North' });
    expect(analytics.body).toMatchObject({ region: 'South', regionLocked: true });

    // HQ (All India) still sees everything.
    expect((await as(admin.token).get(`/api/v1/admin/credit-notes/${cn}`)).status).toBe(200);
  });
});

describe('audit log, analytics and backups', () => {
  it('audit log filters by area and actor, and CSV export needs audit.export', async () => {
    const res = await as(admin.token).get('/api/v1/admin/audit-logs').query({ action: 'staff.', pageSize: 5 });
    expect(res.status).toBe(200);
    expect(res.body.entries.length).toBeGreaterThan(0);
    expect(res.body.entries[0]).toMatchObject({ actorRole: 'admin', entityType: 'internal_user' });
    expect(res.body.entries[0].actorName).toBeTruthy();
    expect(res.body.areas).toEqual(expect.arrayContaining(['staff', 'qr', 'fraud']));

    const viewer = await createAdmin({ audit: { view: true } });
    expect((await as(viewer.token).get('/api/v1/admin/audit-logs')).status).toBe(200);
    expect((await as(viewer.token).get('/api/v1/admin/audit-logs/export')).status).toBe(403);
    const csv = await as(admin.token).get('/api/v1/admin/audit-logs/export').query({ action: 'fraud.' });
    expect(csv.headers['content-type']).toMatch(/text\/csv/);
    expect(csv.text).toContain('fraud.block_dealer');
  });

  it('market intelligence returns every section', async () => {
    const res = await as(admin.token).get('/api/v1/admin/analytics').query({ months: 12 });
    expect({ s: res.status, b: res.body }).toMatchObject({ s: 200 });
    for (const k of ['totals', 'territory', 'trend', 'skus', 'categoryGaps', 'topPainters', 'topDealers', 'batches', 'campaigns']) expect(res.body).toHaveProperty(k);
    expect(res.body.trend).toHaveLength(12);
    expect(res.body.topPainters.length).toBeGreaterThan(0);
  });

  it('backup status reports healthy only with a verified run in the last 26 hours', async () => {
    await pool.query(`INSERT INTO backup_runs (started_at, finished_at, file_name, size_bytes, status, verified, table_counts)
                      VALUES (NOW() - INTERVAL '3 days', NOW() - INTERVAL '3 days', 'old.sql.gz', 1000, 'ok', TRUE, '{"painters": 3}')`);
    expect((await as(admin.token).get('/api/v1/admin/system/backups')).body.healthy).toBe(false);
    await pool.query(`INSERT INTO backup_runs (started_at, file_name, size_bytes, status, verified, table_counts)
                      VALUES (NOW() - INTERVAL '2 minutes', 'orion_db_today.sql.gz', 52000, 'ok', TRUE, '{"painters": 3, "qr_codes": 25}')`);
    const ok = await as(admin.token).get('/api/v1/admin/system/backups');
    expect(ok.body).toMatchObject({ healthy: true, lastVerified: { fileName: 'orion_db_today.sql.gz', sizeBytes: 52000 } });
  });
});

describe('dealer app: dashboard, painters, KYC upload, leaderboard', () => {
  it('runs the dealer counter flows end to end', async () => {
    const d = await dealerScans();
    await d.redeem(d.codes[0]);
    await d.redeem(d.codes[1]);
    const dealer = as(d.session.accessToken);

    const dash = await dealer.get('/api/v1/dealer/dashboard');
    expect(dash.body).toMatchObject({ painters: { total: 1, active: 1 }, scans: { valid: 2, cashLiability: 300 }, creditNote: { status: 'draft' } });
    expect(dash.body.topPainters[0]).toMatchObject({ id: d.painter.id, scans: 2, litres: 40 });

    const add = await dealer.post('/api/v1/dealer/painters', { name: 'Kishore Yadav', phone: '+91 96000 11122', city: 'Jaipur', kycDocType: 'Aadhaar', kycDocNumber: '123456789012', nomineeName: 'Seema', nomineeRelation: 'Wife', nomineePhone: '9600011123' });
    expect(add.status).toBe(201);
    expect(add.body.painter).toMatchObject({ phone: '9600011122', kycStatus: 'pending', kycDocNumber: '••••••••9012', kycDocUploaded: false });
    const pid = add.body.painter.id;
    expect((await dealer.post('/api/v1/dealer/painters', { name: 'Dup', phone: d.dealer.phone, city: 'Jaipur' })).status).toBe(409);

    // HQ verifies, then a document change by the dealer sends KYC back to pending.
    await as(admin.token).patch(`/api/v1/admin/painters/${pid}/kyc`, { kycStatus: 'verified' });
    expect((await dealer.patch(`/api/v1/dealer/painters/${pid}`, { city: 'Ajmer' })).body.painter).toMatchObject({ city: 'Ajmer', kycStatus: 'verified' });
    expect((await dealer.patch(`/api/v1/dealer/painters/${pid}`, { kycDocNumber: '999988887777' })).body.painter.kycStatus).toBe('pending');

    const bad = await api().post(`/api/v1/dealer/painters/${pid}/kyc-document`).set(bearer(d.session.accessToken)).attach('document', Buffer.from('hello'), 'x.txt');
    expect(bad.status).toBe(415);
    const up = await api().post(`/api/v1/dealer/painters/${pid}/kyc-document`).set(bearer(d.session.accessToken)).attach('document', PNG, 'aadhaar.png');
    expect(up.status).toBe(200);
    const doc = await as(admin.token).get(`/api/v1/admin/painters/${pid}/kyc-document`).buffer(true);
    expect(doc.headers['content-type']).toBe('image/png');
    expect(Buffer.compare(doc.body, PNG)).toBe(0);
    const viewOnly = await createAdmin({ painters: { view: true } });
    expect((await as(viewOnly.token).get(`/api/v1/admin/painters/${pid}/kyc-document`)).status).toBe(403);

    // Another dealer cannot see or change this dealer's painters.
    const other = await createDealer();
    const os = await loginByOtp(other.phone);
    expect((await as(os.accessToken).get(`/api/v1/dealer/painters/${pid}`)).status).toBe(404);
    expect((await as(os.accessToken).patch(`/api/v1/dealer/painters/${pid}/status`, { status: 'hold' })).status).toBe(404);

    expect((await dealer.patch(`/api/v1/dealer/painters/${pid}/status`, { status: 'hold' })).body.status).toBe('hold');
    expect((await dealer.patch(`/api/v1/dealer/painters/${pid}/status`, { status: 'archived' })).status).toBe(400);

    const lb = await dealer.get('/api/v1/dealer/leaderboard');
    expect(lb.body.ranking[0]).toMatchObject({ rank: 1, id: d.painter.id, scans: 2 });
    expect(lb.body.ranking).toHaveLength(2);

    // A month without scans is an empty ledger, not an error.
    const empty = await dealer.get('/api/v1/dealer/coupon-ledger').query({ month: '2020-01' });
    expect(empty.status).toBe(200);
    expect(empty.body.totals).toMatchObject({ validScans: 0, cnStatus: 'draft' });
  });
});
