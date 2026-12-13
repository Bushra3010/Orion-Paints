-- Phase 7: product → base → pack SKU configuration, bill notes, order add-ons and placed-by, dealer delivery
-- confirmation, salesman tasks, payment reminders and in-app notifications.

-- 1. PRODUCT FAMILIES. HQ creates a product once (category, name, whether it comes in bases, which bases); every
-- base × pack size it is sold in is one row of `products` (the SKU: its own code, price and coupon values), so QR
-- batches, schemes, orders and analytics keep working on SKUs exactly as before.
CREATE TABLE product_families (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code VARCHAR(20) NOT NULL,
  name VARCHAR(180) NOT NULL,
  category VARCHAR(80) NOT NULL,
  base_applicable BOOLEAN NOT NULL DEFAULT FALSE,
  -- Ordered list of the bases offered (e.g. White Base, Pastel Base, Deep Base). Empty when base_applicable is false.
  bases TEXT[] NOT NULL DEFAULT '{}',
  color_swatch VARCHAR(20) NOT NULL DEFAULT '#FFB703',
  description TEXT,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by UUID REFERENCES internal_users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT family_bases_match CHECK (base_applicable OR cardinality(bases) = 0)
);

ALTER TABLE products
  ADD COLUMN family_id UUID REFERENCES product_families(id),
  -- NULL for products without bases.
  ADD COLUMN base VARCHAR(60);

-- Existing SKUs: one family per product name + category (e.g. LUX10 and LUX20 become two packs of one product).
INSERT INTO product_families (code, name, category, color_swatch, description, active)
SELECT DISTINCT ON (name, category)
       COALESCE(NULLIF(regexp_replace(sku, '[-0-9]+$', ''), ''), sku), name, category, color_swatch, description,
       bool_or(active) OVER (PARTITION BY name, category)
FROM products ORDER BY name, category, created_at;
UPDATE products p SET family_id = f.id FROM product_families f WHERE f.name = p.name AND f.category = p.category;
-- A SKU inserted without a family (older scripts, single-SKU API) joins the product of the same name and category,
-- or starts a new one without bases.
CREATE OR REPLACE FUNCTION products_default_family() RETURNS trigger AS $$
BEGIN
  IF NEW.family_id IS NULL THEN
    SELECT id INTO NEW.family_id FROM product_families WHERE name = NEW.name AND category = NEW.category ORDER BY created_at LIMIT 1;
    IF NEW.family_id IS NULL THEN
      INSERT INTO product_families (code, name, category, color_swatch, description)
      VALUES (left(COALESCE(NULLIF(regexp_replace(NEW.sku, '[-0-9]+$', ''), ''), NEW.sku), 20), NEW.name, NEW.category,
              COALESCE(NEW.color_swatch, '#FFB703'), NEW.description)
      RETURNING id INTO NEW.family_id;
    END IF;
  END IF;
  RETURN NEW;
END
$$ LANGUAGE plpgsql;
CREATE TRIGGER trg_products_default_family BEFORE INSERT ON products FOR EACH ROW EXECUTE FUNCTION products_default_family();

ALTER TABLE products ALTER COLUMN family_id SET NOT NULL;
CREATE INDEX idx_products_family ON products(family_id);

-- Pack units: L, ML, Kg, GM (stored in litres / kg like ML already is), PCS, BOX or any unit HQ types in.
-- pack_volume_litres keeps its meaning: litres for L/ML, kilograms for Kg/GM, pieces per pack for anything else.

-- 2. BILL NOTES: the physical Tally bill / government challan number written against a bill in the app.
-- bill_id is the factory order id, or the ledger entry id of a stand-alone debit note.
CREATE TABLE dealer_bill_notes (
  bill_id UUID PRIMARY KEY,
  dealer_id UUID NOT NULL REFERENCES dealers(id),
  note VARCHAR(300) NOT NULL,
  updated_by UUID REFERENCES internal_users(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_bill_notes_dealer ON dealer_bill_notes(dealer_id);

-- 3. ORDERS: who placed it, items added later (and by whom), dealer delivery confirmation, order history.
ALTER TABLE factory_orders
  ADD COLUMN placed_by_type VARCHAR(10) NOT NULL DEFAULT 'dealer' CHECK (placed_by_type IN ('dealer', 'salesman', 'admin')),
  ADD COLUMN placed_by_id UUID,
  ADD COLUMN placed_by_name VARCHAR(160),
  ADD COLUMN delivery_confirmed_at TIMESTAMPTZ,
  ADD COLUMN delivery_confirmed_via VARCHAR(12) CHECK (delivery_confirmed_via IN ('otp', 'signature', 'hq')),
  ADD COLUMN delivery_confirmed_by_type VARCHAR(10) CHECK (delivery_confirmed_by_type IN ('dealer', 'admin')),
  ADD COLUMN delivery_confirmed_by_id UUID,
  ADD COLUMN delivery_confirmed_by_name VARCHAR(160),
  ADD COLUMN delivery_receiver_name VARCHAR(120),
  -- PNG data URL of the signature drawn on the dealer's phone.
  ADD COLUMN delivery_signature TEXT,
  ADD COLUMN delivery_note TEXT,
  ADD COLUMN delivery_ip VARCHAR(64);
UPDATE factory_orders o SET placed_by_id = o.dealer_id, placed_by_name = d.name FROM dealers d WHERE d.id = o.dealer_id;

ALTER TABLE factory_order_items
  ADD COLUMN is_addition BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN added_by_type VARCHAR(10) NOT NULL DEFAULT 'dealer' CHECK (added_by_type IN ('dealer', 'salesman', 'admin')),
  ADD COLUMN added_by_id UUID,
  ADD COLUMN added_by_name VARCHAR(160),
  ADD COLUMN added_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN addition_note VARCHAR(300);
UPDATE factory_order_items i SET added_at = o.created_at, added_by_id = o.placed_by_id, added_by_name = o.placed_by_name
FROM factory_orders o WHERE o.id = i.order_id;

CREATE TABLE factory_order_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id UUID NOT NULL REFERENCES factory_orders(id) ON DELETE CASCADE,
  event VARCHAR(30) NOT NULL,
  actor_type VARCHAR(10) NOT NULL CHECK (actor_type IN ('dealer', 'salesman', 'admin', 'system')),
  actor_id UUID,
  actor_name VARCHAR(160),
  details JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_order_events_order ON factory_order_events(order_id, created_at);

-- One pending delivery OTP per order (kept apart from login OTPs so it can never sign anyone in).
CREATE TABLE delivery_otps (
  order_id UUID PRIMARY KEY REFERENCES factory_orders(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. SALESMAN TASKS assigned by HQ, with the salesman's updates.
CREATE TABLE salesman_tasks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  task_type VARCHAR(30) NOT NULL CHECK (task_type IN ('payment_collection', 'dealer_meeting', 'new_dealer', 'payment_followup', 'market_visit', 'other')),
  title VARCHAR(160) NOT NULL,
  assigned_to UUID NOT NULL REFERENCES internal_users(id),
  dealer_id UUID REFERENCES dealers(id),
  area VARCHAR(120),
  due_date DATE,
  instructions TEXT,
  status VARCHAR(12) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'in_progress', 'completed', 'cancelled')),
  -- 'reminder' = opened automatically by the payment-reminder sweep, closed by it once the dues are cleared.
  source VARCHAR(10) NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'reminder')),
  created_by UUID REFERENCES internal_users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ
);
CREATE INDEX idx_tasks_assignee ON salesman_tasks(assigned_to, status);
CREATE INDEX idx_tasks_dealer ON salesman_tasks(dealer_id);

CREATE TABLE salesman_task_updates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id UUID NOT NULL REFERENCES salesman_tasks(id) ON DELETE CASCADE,
  author_id UUID REFERENCES internal_users(id),
  author_name VARCHAR(160),
  status VARCHAR(12) NOT NULL,
  note TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_task_updates_task ON salesman_task_updates(task_id, created_at);

-- 5. PAYMENT REMINDERS. Each bill is due `credit_days` after its bill date (60 by default).
ALTER TABLE dealers ADD COLUMN credit_days INTEGER NOT NULL DEFAULT 60 CHECK (credit_days BETWEEN 0 AND 365);

CREATE TABLE payment_reminders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  dealer_id UUID NOT NULL REFERENCES dealers(id),
  salesman_id UUID REFERENCES internal_users(id),
  kind VARCHAR(10) NOT NULL CHECK (kind IN ('auto', 'manual')),
  stage VARCHAR(12) NOT NULL CHECK (stage IN ('upcoming', 'due', 'overdue')),
  channels TEXT[] NOT NULL DEFAULT '{}',
  amount_due NUMERIC(14,2) NOT NULL,
  overdue_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
  bills JSONB,
  message TEXT NOT NULL,
  sent_by UUID REFERENCES internal_users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_reminders_dealer ON payment_reminders(dealer_id, created_at DESC);

CREATE TABLE reminder_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  auto_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  -- First reminder this many days before a bill falls due; then on the due date; then every repeat_days while overdue.
  days_before INTEGER NOT NULL DEFAULT 7 CHECK (days_before BETWEEN 0 AND 30),
  repeat_days INTEGER NOT NULL DEFAULT 7 CHECK (repeat_days BETWEEN 1 AND 30),
  sms_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  last_run_at TIMESTAMPTZ,
  updated_by UUID REFERENCES internal_users(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
INSERT INTO reminder_settings (id) VALUES (1);

-- In-app notifications for dealers (dealer app) and staff (HQ portal, e.g. a salesman's follow-ups).
CREATE TABLE notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_type VARCHAR(10) NOT NULL CHECK (recipient_type IN ('dealer', 'staff')),
  recipient_id UUID NOT NULL,
  kind VARCHAR(30) NOT NULL,
  title VARCHAR(160) NOT NULL,
  body TEXT NOT NULL,
  link VARCHAR(200),
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_notifications_recipient ON notifications(recipient_type, recipient_id, created_at DESC);

-- 6. PERMISSIONS: new "tasks" module. Super Admins get it in full; salesmen can view (and update) their own tasks.
UPDATE internal_users SET permissions = permissions || '{"tasks":{"view":true,"edit":true,"approve":true,"export":true}}'::jsonb
WHERE role_name = 'Super Admin';
UPDATE internal_users SET permissions = permissions || '{"tasks":{"view":true}}'::jsonb WHERE department = 'Salesman';
