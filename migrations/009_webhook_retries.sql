ALTER TABLE webhook_events
  ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN next_retry_at TIMESTAMPTZ NOT NULL DEFAULT now();
CREATE INDEX webhook_events_due_idx ON webhook_events(next_retry_at) WHERE status='PENDING';
