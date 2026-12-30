ALTER TABLE users DROP COLUMN pending_email;

ALTER TABLE orders
  DROP COLUMN request_hash,
  DROP COLUMN confirmation_due_at,
  DROP COLUMN confirmation_attempts,
  DROP COLUMN confirmation_sent_at;
