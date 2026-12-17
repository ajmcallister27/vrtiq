-- Admin access levels and editable next-lift connections.
-- - access_level is used only for non-super accounts. Super admins always have
--   full access. Existing resort operators keep their current abilities (manager).
-- - next_lift_mode controls how next-lift choices are built for a lift:
--   'auto' = any open lift at the same mountain plus open connections;
--   'custom' = only open connections listed in lift_connections.
-- - lift_connections are directed edges: after riding from_lift_id, a rider can
--   go next to to_lift_id. Cross-mountain edges are allowed.

ALTER TABLE users ADD COLUMN access_level TEXT NOT NULL DEFAULT 'manager';
UPDATE users SET access_level = 'super_admin' WHERE role = 'super_admin';

ALTER TABLE lifts ADD COLUMN next_lift_mode TEXT NOT NULL DEFAULT 'auto';

CREATE TABLE lift_connections (
  id TEXT PRIMARY KEY,
  from_lift_id TEXT NOT NULL REFERENCES lifts(id) ON DELETE CASCADE,
  to_lift_id TEXT NOT NULL REFERENCES lifts(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  label TEXT,
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (from_lift_id, to_lift_id),
  CHECK (from_lift_id <> to_lift_id)
);
CREATE INDEX idx_lift_connections_from ON lift_connections(from_lift_id, status);
CREATE INDEX idx_lift_connections_to ON lift_connections(to_lift_id);
