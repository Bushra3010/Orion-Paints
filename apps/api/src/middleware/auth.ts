import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { pool } from '../db.js';
import { HttpError } from '../lib/errors.js';
import { verifyAccessToken, type AuthClaims, type Role } from '../lib/tokens.js';

/** The PRD's 8 business modules, plus the Phase 4 control modules (fraud center, analytics, audit log, staff admin). */
export const MODULES = ['dealers', 'painters', 'products', 'qrBatches', 'creditNotes', 'orders', 'lifeStore', 'kawach',
  'fraud', 'analytics', 'audit', 'staff', 'schemes'] as const;
export const ACTIONS = ['view', 'edit', 'approve', 'export'] as const;
export type Module = (typeof MODULES)[number];
export type Action = (typeof ACTIONS)[number];
export type Permissions = Partial<Record<Module, Partial<Record<Action, boolean>>>>;

export interface AdminUser {
  id: string;
  name: string;
  email: string;
  department: string;
  role_name: string;
  region: string;
  approval_limit: number;
  permissions: Permissions;
  must_change_password: boolean;
}
export interface DealerAccount {
  id: string;
  code: string;
  name: string;
  phone: string;
  region: string;
  city: string;
  status: 'active' | 'hold' | 'archived';
  latitude: number | null;
  longitude: number | null;
}

export interface PainterAccount {
  id: string;
  name: string;
  phone: string;
  status: 'active' | 'hold' | 'archived';
  kyc_status: 'verified' | 'pending' | 'rejected';
  mapped_dealer_id: string | null;
  preferred_language: string;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      auth?: AuthClaims;
      admin?: AdminUser;
      dealer?: DealerAccount;
      painter?: PainterAccount;
    }
  }
}

export const authenticate: RequestHandler = (req, _res, next) => {
  const header = req.headers.authorization ?? '';
  const claims = header.startsWith('Bearer ') ? verifyAccessToken(header.slice(7)) : null;
  if (!claims) throw new HttpError(401, 'unauthorized', 'Missing or invalid access token');
  req.auth = claims;
  next();
};

export const requireRole = (...roles: Role[]): RequestHandler => (req, _res, next) => {
  if (!req.auth || !roles.includes(req.auth.role)) throw new HttpError(403, 'forbidden', 'Not allowed for this account type');
  next();
};

/** Loads the staff record on every request so permission or status changes take effect immediately. */
export const loadAdmin: RequestHandler = async (req, _res, next) => {
  const { rows } = await pool.query(
    `SELECT id, name, email, department, role_name, region, approval_limit, permissions, must_change_password
     FROM internal_users WHERE id = $1 AND status = 'active'`,
    [req.auth!.sub],
  );
  if (!rows[0]) throw new HttpError(401, 'unauthorized', 'Staff account is disabled or missing');
  req.admin = rows[0];
  next();
};

export const requirePermission = (module: Module, action: Action): RequestHandler => (req, _res, next) => {
  if (!req.admin?.permissions?.[module]?.[action]) {
    throw new HttpError(403, 'forbidden', `Requires permission ${module}.${action}`);
  }
  next();
};

/** Archived dealers lose access entirely; dealers on hold can still log in and view, but cannot redeem. */
export const loadDealer: RequestHandler = async (req, _res, next) => {
  const { rows } = await pool.query(
    `SELECT id, code, name, phone, region, city, status, latitude, longitude FROM dealers WHERE id = $1`,
    [req.auth!.sub],
  );
  if (!rows[0] || rows[0].status === 'archived') throw new HttpError(401, 'unauthorized', 'Dealer account not available');
  req.dealer = rows[0];
  next();
};

/** Painters on hold can still sign in and see their wallet, but cannot spend points. */
export const loadPainter: RequestHandler = async (req, _res, next) => {
  const { rows } = await pool.query(
    `SELECT id, name, phone, status, kyc_status, mapped_dealer_id, preferred_language FROM painters WHERE id = $1`,
    [req.auth!.sub],
  );
  if (!rows[0] || rows[0].status === 'archived') throw new HttpError(401, 'unauthorized', 'Painter account not available');
  req.painter = rows[0];
  next();
};

/**
 * Region restriction (PRD Module 11): staff whose region is not "All India" only see dealers, painters,
 * credit notes, fraud alerts and analytics for their own region. Returns null when unrestricted.
 */
export const regionScope = (admin: AdminUser | undefined): string | null =>
  !admin || !admin.region || admin.region === 'All India' ? null : admin.region;

/**
 * Router.param guard: answers 404 when a region-restricted staff member asks for a record in another region.
 * `sql` takes the record id as $1 and returns its region.
 */
export function regionGuard(sql: string) {
  return (req: Request, _res: Response, next: NextFunction, id: string) => {
    const region = regionScope(req.admin);
    if (!region || !/^[0-9a-f-]{36}$/i.test(id)) return next();
    pool.query(sql, [id]).then(({ rows }) => {
      if (rows[0] && rows[0].region !== region) next(new HttpError(404, 'not_found', 'Not found'));
      else next();
    }, next);
  };
}

export function fullPermissions(): Permissions {
  return Object.fromEntries(MODULES.map((m) => [m, Object.fromEntries(ACTIONS.map((a) => [a, true]))]));
}
