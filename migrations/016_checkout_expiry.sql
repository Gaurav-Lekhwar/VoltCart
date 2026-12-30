ALTER TABLE orders ADD COLUMN payment_expires_at TIMESTAMPTZ;
UPDATE orders SET payment_expires_at=created_at+interval '30 minutes';
ALTER TABLE orders ALTER COLUMN payment_expires_at SET NOT NULL,
  ALTER COLUMN payment_expires_at SET DEFAULT (now()+interval '30 minutes');
UPDATE orders SET next_retry_at=payment_expires_at
  WHERE payment_mode='mock' AND status='PAYMENT_PENDING';
