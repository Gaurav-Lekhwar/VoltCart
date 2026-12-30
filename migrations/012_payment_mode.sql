ALTER TABLE orders ADD COLUMN payment_mode TEXT NOT NULL DEFAULT 'razorpay'
  CHECK (payment_mode IN ('mock','razorpay'));
