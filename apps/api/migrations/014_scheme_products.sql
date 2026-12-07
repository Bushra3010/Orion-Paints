-- Painter schemes limited to chosen products, and the dealer's per-scan "add to the running scheme?" answer.

-- Products whose coupon scans count toward a scheme. No rows = every product counts (the behaviour before this
-- migration). Fixed once the scheme is published, like its other terms.
CREATE TABLE scheme_products (
  scheme_id UUID NOT NULL REFERENCES schemes(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES products(id),
  PRIMARY KEY (scheme_id, product_id)
);
CREATE INDEX idx_scheme_products_product ON scheme_products(product_id);

-- FALSE when the dealer answered NO to "Add this product's volume to the running scheme?" at the counter: the scan
-- still pays cash and points as usual but does not count toward any scheme. Earlier scans keep counting.
ALTER TABLE qr_scans ADD COLUMN count_in_schemes BOOLEAN NOT NULL DEFAULT TRUE;
