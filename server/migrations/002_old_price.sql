ALTER TABLE products ADD COLUMN old_price BIGINT CHECK (old_price >= 0);  -- ancien prix barré (promotion affichée)
CREATE INDEX products_featured_idx ON products (is_featured) WHERE is_featured;
