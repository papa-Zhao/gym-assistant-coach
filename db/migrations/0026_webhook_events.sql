CREATE TABLE webhook_events (
  event_id text PRIMARY KEY,
  attempt uuid NOT NULL,
  lease_until timestamptz NOT NULL,
  completed boolean NOT NULL DEFAULT false,
  ai_started boolean NOT NULL DEFAULT false
);
