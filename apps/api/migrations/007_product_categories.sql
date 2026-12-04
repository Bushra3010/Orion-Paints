-- Product categories now follow Orion's own range (see PRODUCT_CATEGORIES in routes/adminProducts.ts).
-- Existing SKUs move to the closest new category so they stay editable; anything unmatched goes to 'Other'.
UPDATE products SET category = CASE category
    WHEN 'Luxury Emulsion' THEN 'Interior Luxury Emulsion'
    WHEN 'Exterior Weatherproof' THEN 'Exterior Premium Emulsion'
    WHEN 'PU Enamel' THEN 'Hi-Gloss Enamel'
    ELSE 'Other'
  END
WHERE category NOT IN ('Interior Emulsion', 'Interior Washable Emulsion', 'Interior Luxury Emulsion', 'Exterior Emulsion',
                       'Exterior Premium Emulsion', 'Hi-Gloss Enamel', 'Cement (Powder)', 'Other');
