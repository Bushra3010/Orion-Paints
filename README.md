# Orion Paints Loyalty & Supply Chain Ecosystem

Monorepo for the platform described in the PRD (v1.0).

| Path | What | Status |
| :--- | :--- | :--- |
| `apps/api` | Node.js 20 + Express 5 + TypeScript REST API on PostgreSQL 16 | Phases 1–2 done |
| `apps/admin` | HQ Admin web portal — Next.js 16 (App Router) + Tailwind 4 | Phases 1–2 screens done |
| `apps/mobile` | Unified Dealer / Painter app | not started |

## Run the API locally

No Docker or Postgres install needed: dev and tests use a real PostgreSQL 16 shipped via npm.

```bash
npm install
npm run db:dev      # terminal 1: starts PostgreSQL 16 on 127.0.0.1:5433 (data in apps/api/.pgdata)
npm run migrate     # terminal 2: applies apps/api/migrations/*.sql
npm run seed        # demo catalogue, 2 dealers, 3 painters, and a Super Admin (password printed once)
npm run seed:demo   # optional: 7 more dealers, 12 months of orders, last month's scans for CN reconciliation
npm run dev:api     # http://localhost:3000/api/v1/health
npm run dev:admin   # http://localhost:3001  (sign in with the seeded Super Admin)
npm test            # 37 API tests on a throwaway PostgreSQL 16 (double-scan race, credit-limit race, CSV = Tally XML)
```

To pick the Super Admin password yourself, set `SEED_ADMIN_PASSWORD` in `apps/api/.env` before seeding. To try the
credit-note maker-checker flow you need a second person: set `SEED_CHECKER_EMAIL` (and optionally
`SEED_CHECKER_PASSWORD`) and re-run `npm run seed` to create a Finance approver with a ₹50,000 limit.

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

| Dealers & Maal Khapat — monthly / FY volume, product gaps, CRUD, hold / archive | `/dealers` | 2 |
| Dealer breakdown — SKU-wise litres/kg, gap matrix, party ledger, record payment | `/dealers` (click a dealer) | 2 |
| Factory Orders — status tabs, dispatch with docket / LR, deliver, cancel | `/orders` | 3 |
| Monthly Party Credit Notes — verify, adjust, maker-checker approve, CSV sheet, Tally XML, post to ledger | `/credit-notes` | 5 |
| Printable A4 Party Credit Note Statement with signatory blocks | `/print/credit-note/:id` | 5 |

Other modules are listed in the sidebar with the phase they arrive in. Sidebar items are hidden for staff
without view permission on that module.

**How the portal talks to the API.** The browser never holds an API token. `/bff/auth/login` signs in
against the API and stores the access and refresh tokens in `httpOnly`, `SameSite=Strict` cookies;
`/bff/api/admin/*` forwards calls to the API with the bearer token, refreshes it once on expiry, and
refuses cross-site writes and any non-`admin` path. `src/proxy.ts` sends visitors without a session to
`/login`. Buttons are hidden when the staff member lacks the permission, and the API enforces the same
rule on every request. Set `ORION_API_URL` in `apps/admin/.env.local` (see `.env.example`).

## Phase 2 business rules (please confirm with Accounts / Sales)

- **Maal Khapat** counts factory orders that were *dispatched or delivered*, by order month. "Yearly" is the
  Indian financial year (April–March) to date. Litres and kilograms (putty) are reported separately. Counter
  QR scans are shown alongside as painter offtake.
- **Product gap**: an active SKU that at least 40% of the *other* active dealers in the same region bought in
  the last 12 months, but this dealer did not (`productGapMinAdoption` in `apps/api/src/config.ts`).
- **Factory order pricing**: dealer price × qty, plus 18% GST on goods, plus flat freight of ₹1,500 waived at a
  ₹1,00,000 subtotal (`ORDER_FREIGHT_FLAT`, `ORDER_FREE_FREIGHT_ABOVE`). GST is not charged on freight.
- **Credit**: every order, cancellation, payment and issued credit note is a party-ledger entry, and
  `credit_available = credit_limit − outstanding` is always re-derived from that ledger. Orders over available
  credit are refused; the dealer row is locked so parallel orders cannot overspend. Dealers on hold cannot order.
- **Credit notes**: a month can only be submitted after it ends (IST). The person who submits (maker) cannot
  approve (checker), and the checker's INR approval limit must cover the amount. Approval locks the amount.
  Tally export takes every approved CN of the month in one XML, marks them exported so they can't be exported
  twice, and its total equals the CSV sheet's "TOTAL APPROVED" line. "Post on party ledger" credits the dealer.
- **Tally**: one Credit Note voucher per party, dated the last day of the month — Cr the dealer's party ledger
  (named exactly as the dealer's firm name), Dr `Painter Loyalty Coupon Reimbursement` (`TALLY_EXPENSE_LEDGER`).
  No GST lines on the coupon credit note.

## Additions to the PRD schema

`migrations/001_init.sql` is the PRD DDL unchanged. `002_auth_and_ops_support.sql` adds what the PRD
implies but does not define: `otp_codes`, `refresh_tokens`, `internal_users.totp_secret`,
`dealers.latitude/longitude` (for the 50 km rule), a device index on `qr_scans`, and a trigger that
makes `audit_logs` append-only. `003_phase2_dealer_ops.sql` adds a `cancelled` order status, order lifecycle
timestamps, maker-checker columns on `dealer_credit_notes`, and the `dealer_ledger_entries` party ledger.
