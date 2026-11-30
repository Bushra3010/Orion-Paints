# Orion Paints Loyalty & Supply Chain Ecosystem

Monorepo for the platform described in the PRD (v1.0).

| Path | What | Status |
| :--- | :--- | :--- |
| `apps/api` | Node.js 20 + Express 5 + TypeScript REST API on PostgreSQL 16 | Phase 1 backend done |
| `apps/admin` | HQ Admin web portal — Next.js 16 (App Router) + Tailwind 4 | Phase 1 screens done |
| `apps/mobile` | Unified Dealer / Painter app | not started |

## Run the API locally

No Docker or Postgres install needed: dev and tests use a real PostgreSQL 16 shipped via npm.

```bash
npm install
npm run db:dev      # terminal 1: starts PostgreSQL 16 on 127.0.0.1:5433 (data in apps/api/.pgdata)
npm run migrate     # terminal 2: applies apps/api/migrations/*.sql
npm run seed        # demo catalogue, 2 dealers, 3 painters, and a Super Admin (password printed once)
npm run dev:api     # http://localhost:3000/api/v1/health
npm run dev:admin   # http://localhost:3001  (sign in with the seeded Super Admin)
npm test            # 22 API tests on a throwaway PostgreSQL 16, incl. the concurrent double-scan test
```

To pick the Super Admin password yourself, set `SEED_ADMIN_PASSWORD` in `apps/api/.env` before seeding.

Config lives in `apps/api/.env` (copy of `.env.example`). In development the OTP is printed to the
API log and returned as `devOtp`; neither happens when `NODE_ENV=production`.

## What Phase 1 covers (`/api/v1`)

- **Auth:** `auth/otp/send`, `auth/otp/verify` (routes a phone to dealer or painter), `auth/admin/login`
  (password + optional TOTP), `auth/refresh`, `auth/logout`.
- **Products & SKUs:** `admin/products` CRUD.
- **QR batches:** `admin/qr-batches` (generate, list), `:id/status` (activate / pause / block),
  `:id/export-csv`, and the `admin/qr-codes` inventory registry.
- **Counter redemption:** `dealer/qr/validate` (dry run) and `dealer/qr/redeem` (atomic settlement),
  plus `dealer/painters` for the scanner dropdown.
- RBAC permission matrix, append-only audit log, duplicate / blocked-batch / unauthorized-dealer /
  velocity / geo fraud alerts, monthly Credit Note draft roll-up.

## HQ Admin portal (Phase 1)

| Screen | Path | PRD module |
| :--- | :--- | :--- |
| Executive Overview — KPIs, risk banner, latest scans and alerts | `/` | 1 |
| Products & SKUs — add / edit / activate / remove | `/products` | 7 |
| QR Batch Production — list, activate / pause / block, CSV export | `/qr-batches` | 8 |
| Generate QR batch — product auto-fill, live liability summary | `/qr-batches/new` | 8 |
| Printable A4 sticker sheet (3 × 8, Scratch & Win, real QR codes) | `/print/stickers/:id` | 8 |
| QR Inventory Registry — search, filters, redemption proof, copy | `/qr-codes` | 8 |

Other modules are listed in the sidebar with the phase they arrive in.

**How the portal talks to the API.** The browser never holds an API token. `/bff/auth/login` signs in
against the API and stores the access and refresh tokens in `httpOnly`, `SameSite=Strict` cookies;
`/bff/api/admin/*` forwards calls to the API with the bearer token, refreshes it once on expiry, and
refuses cross-site writes and any non-`admin` path. `src/proxy.ts` sends visitors without a session to
`/login`. Buttons are hidden when the staff member lacks the permission, and the API enforces the same
rule on every request. Set `ORION_API_URL` in `apps/admin/.env.local` (see `.env.example`).

## Additions to the PRD schema

`migrations/001_init.sql` is the PRD DDL unchanged. `002_auth_and_ops_support.sql` adds what the PRD
implies but does not define: `otp_codes`, `refresh_tokens`, `internal_users.totp_secret`,
`dealers.latitude/longitude` (for the 50 km rule), a device index on `qr_scans`, and a trigger that
makes `audit_logs` append-only.
