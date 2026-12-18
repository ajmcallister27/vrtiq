-- Open runs scraped from each resort's public trail report page.
-- resorts holds the source settings and last sync status; resort_runs holds
-- every run/trail with all fields the resort publishes.

ALTER TABLE resorts ADD COLUMN runs_feed_type TEXT NOT NULL DEFAULT 'manual'
  CHECK (runs_feed_type IN ('manual', 'reportpal'));
ALTER TABLE resorts ADD COLUMN runs_feed_url TEXT;
ALTER TABLE resorts ADD COLUMN runs_feed_area TEXT;
ALTER TABLE resorts ADD COLUMN runs_synced_at TEXT;
ALTER TABLE resorts ADD COLUMN runs_sync_error TEXT;

CREATE TABLE resort_runs (
  id TEXT PRIMARY KEY,
  resort_id TEXT NOT NULL REFERENCES resorts(id) ON DELETE CASCADE,
  run_key TEXT NOT NULL,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'trail',
  status TEXT NOT NULL DEFAULT 'unknown',
  difficulty TEXT,
  difficulty_label TEXT,
  groomed INTEGER,
  night_status TEXT,
  snow_making TEXT,
  uphill TEXT,
  run_type TEXT,
  length TEXT,
  comment TEXT,
  features TEXT NOT NULL DEFAULT '[]',
  details TEXT NOT NULL DEFAULT '{}',
  area_name TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  source_updated_at TEXT,
  updated_at TEXT NOT NULL,
  UNIQUE (resort_id, run_key)
);
CREATE INDEX idx_resort_runs_resort ON resort_runs(resort_id, sort_order, name);

-- Point the seeded Summit at Snoqualmie mountains at their public Mountain
-- Report pages. Left and right are from the rider's view walking toward the lift.
UPDATE resorts SET runs_feed_type = 'reportpal',
  runs_feed_url = 'https://summitatsnoqualmie.com/alpental/mountain-report',
  runs_feed_area = 'Alpental'
WHERE id = 'alpental';
UPDATE resorts SET runs_feed_type = 'reportpal',
  runs_feed_url = 'https://summitatsnoqualmie.com/mountain-report',
  runs_feed_area = 'Summit West'
WHERE id = 'snoqualmie-west';
UPDATE resorts SET runs_feed_type = 'reportpal',
  runs_feed_url = 'https://summitatsnoqualmie.com/mountain-report',
  runs_feed_area = 'Summit Central'
WHERE id = 'snoqualmie-central';
