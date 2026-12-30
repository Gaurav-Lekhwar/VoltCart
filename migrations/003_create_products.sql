CREATE TABLE products (
  sku VARCHAR(64) PRIMARY KEY CHECK (sku ~ '^[A-Z0-9_-]+$'),
  name TEXT NOT NULL,
  brand TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('smartphone', 'laptop', 'audio')),
  description TEXT NOT NULL,
  price_paise BIGINT NOT NULL CHECK (price_paise BETWEEN 1 AND 9007199254740991),
  specifications JSONB NOT NULL CHECK (jsonb_typeof(specifications) = 'object'),
  image_url TEXT NOT NULL,
  alternate_image_url TEXT NOT NULL,
  last_synced_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
