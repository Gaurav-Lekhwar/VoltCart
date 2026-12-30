CREATE TABLE orders (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id),
  cart_revision INTEGER NOT NULL CHECK (cart_revision >= 0),
  idempotency_key VARCHAR(128) NOT NULL CHECK (trim(idempotency_key) <> ''),
  request_hash TEXT NOT NULL,
  external_order_id VARCHAR(128) NOT NULL UNIQUE,
  stockflow_order_id TEXT UNIQUE,
  stockflow_key VARCHAR(128) NOT NULL UNIQUE,
  -- Keep the original request text so retries send identical bytes.
  stockflow_payload TEXT NOT NULL,
  razorpay_order_id TEXT UNIQUE,
  razorpay_receipt TEXT UNIQUE,
  gateway_started_at TIMESTAMPTZ,
  total_paise BIGINT NOT NULL CHECK (total_paise BETWEEN 1 AND 9007199254740991),
  status TEXT NOT NULL DEFAULT 'STOCK_PENDING' CHECK (status IN (
    'STOCK_PENDING', 'STOCK_CONFIRMED', 'PAYMENT_PENDING', 'PAID',
    'REJECTED', 'CANCEL_PENDING', 'CANCELLED', 'REVIEW'
  )),
  cancel_requested_at TIMESTAMPTZ,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_retry_at TIMESTAMPTZ DEFAULT now(),
  claim_until TIMESTAMPTZ,
  claim_token TEXT,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, idempotency_key),
  UNIQUE (user_id, cart_revision)
);

CREATE INDEX orders_history_idx ON orders (user_id, created_at DESC, id DESC);
CREATE INDEX orders_retry_idx ON orders (next_retry_at)
  WHERE status IN ('STOCK_PENDING', 'STOCK_CONFIRMED', 'PAYMENT_PENDING', 'CANCEL_PENDING');
