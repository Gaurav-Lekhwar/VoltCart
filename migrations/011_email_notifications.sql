ALTER TABLE users
  ADD COLUMN reset_hash TEXT,
  ADD COLUMN reset_sent_at TIMESTAMPTZ,
  ADD COLUMN reset_attempts INTEGER NOT NULL DEFAULT 0;

ALTER TABLE orders
  ADD COLUMN confirmation_due_at TIMESTAMPTZ,
  ADD COLUMN confirmation_attempts INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN confirmation_sent_at TIMESTAMPTZ;

CREATE INDEX orders_confirmation_due ON orders (confirmation_due_at)
  WHERE confirmation_due_at IS NOT NULL;
