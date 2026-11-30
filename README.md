# Orion Paints Loyalty & Supply Chain Ecosystem

Monorepo for the platform described in the PRD (v1.0).

| Path | What | Status |
| :--- | :--- | :--- |
| `apps/api` | Node.js 20 + Express 5 + TypeScript REST API on PostgreSQL 16 | Phases 1–3 done |
| `apps/admin` | HQ Admin web portal — Next.js 16 (App Router) + Tailwind 4 | Phases 1–3 screens done |
| `apps/app` | Unified mobile app (installable PWA, English) — Next.js 16 + Tailwind 4 | Painter mode done (Phase 3); Dealer mode next |

## Run the API locally

No Docker or Postgres install needed: dev and tests use a real PostgreSQL 16 shipped via npm.

```bash
npm install
npm run db:dev      # terminal 1: starts PostgreSQL 16 on 127.0.0.1:5433 (data in apps/api/.pgdata)
npm run migrate     # terminal 2: applies apps/api/migrations/*.sql
npm run seed        # demo catalogue, 2 dealers, 3 painters, and a Super Admin (password printed once)
npm run seed:demo   # optional: 7 more dealers, 12 months of orders, scans, Life Store catalogue, reward orders, Kawach applications
npm run dev:api     # http://localhost:3000/api/v1/health
npm run dev:admin   # http://localhost:3001  (sign in with the seeded Super Admin)
npm run dev:app     # http://localhost:3002  painter app — in development the login screen lists tap-to-sign-in demo painters
npm test            # 53 API tests on a throwaway PostgreSQL 16 (double-scan, credit-limit and checkout races, CSV = Tally XML)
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

## HQ Admin portal (Phase 2)

| Screen | Path | PRD module |
| :--- | :--- | :--- |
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

## HQ Admin portal (Phase 3)

| Screen | Path | PRD module |
| :--- | :--- | :--- |
| Painters Directory — roster, KYC approve / reject, enrol, edit, hold / archive, HQ points bonus, wallet & scans | `/painters` | 9 |
| Order Management Hub — Factory Bulk Orders and Life Store Reward Orders (courier + tracking, cancel & refund) | `/orders` | 3 |
| Orion Life Store Catalog — items, points price, stock, photo upload, specifications, hide / delete | `/life-store` | 4 |
| Orion Suraksha Kawach desk — premium setting, bulk "Forward to Insurer Desk", insurer packet CSV, issue card with policy PDF, cancel & refund | `/kawach` | 6 |

The overview's quick-jump cards now show open factory / Life Store orders and Kawach applications waiting.

## Painter app (Phase 3, `apps/app`)

Mobile-first web app with a bottom navigation bar, in English only for now (all strings live in
`src/lib/i18n.ts`, so another language can be added later in one file). On wide screens it shows as a centred
phone-width column. One login screen (mobile + OTP) serves both roles: a painter
gets Painter mode, a dealer gets a placeholder until Dealer mode is built. It is installable (web manifest) so it
can be wrapped as a TWA for the Play Store in Phase 4.

| Screen | Path | PRD §4.3 |
| :--- | :--- | :--- |
| Home — greeting, KYC badge, dealer, Reward Points hero card, monthly / lifetime cash (read-only), litres ring, Kawach status, latest transactions | `/` | 1 |
| Reward Points Wallet — earned / bonuses / Life Store / Kawach breakdown and filterable statement | `/wallet` | 2 |
| Orion Life Store — search, category chips, product detail with specs, cart with steppers, live balance check, delivery address | `/store` | 3 |
| My orders — courier tracking timeline | `/store/orders` | 3 |
| Suraksha Kawach — digital card, PDF download, auto-renew, processing tracker, shortfall + buckets needed, enrol / renew | `/kawach` | 4 |
| Transaction timeline — every scan (product, batch, dealer, cash paid), store order and Kawach entry | `/activity` | 5 |

Like the portal, the app never holds an API token: `/bff/auth/otp/*` sets `httpOnly` cookies (named `orion_m_*`
so they never collide with the portal's on the same host) and `/bff/api/*` only forwards `painter/*`, `dealer/*`
and read-only `life-store/*`. Set `ORION_API_URL` in `apps/app/.env.local`.

## Phase 3 business rules (please confirm with Marketing / Operations)

- **Life Store checkout** is one transaction: points and every item's stock are checked and taken together, with
  the painter and product rows locked, so two painters can never get the last unit and one painter can never
  overspend (tested with concurrent checkouts). Painters on hold or with rejected KYC cannot spend points.
  The delivery address is remembered for next time.
- **Reward orders** move confirmed → processing → dispatched (courier + tracking number required) → delivered.
  Cancelling before dispatch needs `lifeStore.approve`, refunds the points and puts the stock back.
- **Catalogue delete**: an item nobody has ordered is deleted; an ordered item is archived (hidden everywhere,
  order history intact). Photos are JPEG / PNG / WebP up to 2 MB, checked by content.
- **Suraksha Kawach**: enrolment needs **verified KYC** and enough points; the annual premium in points is
  deducted when the painter applies (`annual_points_cost`, default 500, changeable by HQ — changes apply to new
  applications only). One application at a time. Renewal opens **30 days** before the cover ends and the new
  cover starts the day after the old one ends. HQ can cancel an application before the card is issued, which
  refunds exactly the points paid. Cover is one year from issue unless HQ enters other dates.
- **Policy PDFs** (PDF only, up to 10 MB) are stored outside any web root in `UPLOAD_DIR` (default
  `apps/api/uploads/`) and served only to that painter and to HQ staff with `kawach.view`.
- **Insurer packet** (CSV of applications with the insurer desk, including KYC document numbers) needs
  `kawach.export` and is audited. It is downloaded and sent to the broker by HQ; no email is sent automatically.
- **Daily job**: `npm run kawach:sweep -w @orion/api` marks lapsed covers expired and files auto-renewals for
  painters with enough points. Schedule it on the VPS (cron line in `src/scripts/kawach-sweep.ts`).
- **Monthly litres milestones** on the home ring are 100 / 250 / 500 / 1,000 L (`painterMilestonesLitres`);
  bonus schemes themselves are posted by HQ as "HQ bonus" points from the Painters Directory.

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
`004_phase3_painter_engagement.sql` adds `cancelled` to reward-order and Kawach statuses, reward-order recipient /
lifecycle fields, Life Store rating and archiving, Kawach document path / renewal chain / cancellation fields with
"one application in progress" and unique policy / member-ID indexes, painter address and KYC-verifier fields, and a
check that wallet entries use the known types (`life_store_refund`, `kawach_refund`, `admin_adjustment` are new).
