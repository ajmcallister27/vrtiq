-- Admin-managed social posts, the reel editor records, and chunked reel media.

CREATE TABLE social_posts (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL DEFAULT 'image',
  status TEXT NOT NULL DEFAULT 'draft',
  template_id TEXT,
  title TEXT NOT NULL DEFAULT '',
  resort_id TEXT NOT NULL DEFAULT 'both',
  image TEXT,
  caption TEXT NOT NULL DEFAULT '',
  platforms TEXT NOT NULL DEFAULT '{"facebook":true,"instagram":true}',
  add_live_line INTEGER NOT NULL DEFAULT 1,
  scheduled_at TEXT,
  timezone TEXT NOT NULL DEFAULT 'America/Los_Angeles',
  reel_id TEXT,
  results TEXT NOT NULL DEFAULT '{}',
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  published_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT
);
CREATE INDEX idx_social_posts_status_schedule ON social_posts(status, scheduled_at);

CREATE TABLE social_reels (
  id TEXT PRIMARY KEY,
  post_id TEXT NOT NULL,
  public_token TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'awaiting_upload',
  progress TEXT,
  script TEXT NOT NULL DEFAULT '{}',
  source_filename TEXT,
  source_ext TEXT,
  source_bytes INTEGER,
  source_seconds REAL,
  output_seconds REAL,
  width INTEGER,
  height INTEGER,
  error TEXT,
  video_bytes INTEGER,
  cover_bytes INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_social_reels_post ON social_reels(post_id);
CREATE INDEX idx_social_reels_status ON social_reels(status);

CREATE TABLE social_media_chunks (
  reel_id TEXT NOT NULL,
  file_name TEXT NOT NULL,
  chunk_index INTEGER NOT NULL,
  bytes BLOB NOT NULL,
  PRIMARY KEY (reel_id, file_name, chunk_index)
);

CREATE TABLE social_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
