-- Idempotency key for offline sync retries. Nullable for legacy/seed rows.
ALTER TABLE anonymized_queue_observations ADD COLUMN client_observation_id TEXT;
CREATE UNIQUE INDEX idx_observations_client_id ON anonymized_queue_observations(client_observation_id) WHERE client_observation_id IS NOT NULL;
