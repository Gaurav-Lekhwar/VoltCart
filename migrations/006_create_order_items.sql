CREATE TABLE order_items (
  order_id BIGINT NOT NULL REFERENCES orders(id),
  sku VARCHAR(64) NOT NULL REFERENCES products(sku),
  product_name TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 10),
  unit_price_paise BIGINT NOT NULL CHECK (unit_price_paise BETWEEN 1 AND 9007199254740991),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (order_id, sku)
);
