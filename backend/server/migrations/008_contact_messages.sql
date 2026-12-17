-- Messages sent from the public contact form. Only the super admin can read
-- them in the admin area. Email delivery status is saved per message so a
-- failed forward can be seen even when the message itself was saved.

CREATE TABLE contact_messages (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  message TEXT NOT NULL,
  created_at TEXT NOT NULL,
  is_read INTEGER NOT NULL DEFAULT 0,
  read_at TEXT,
  email_status TEXT NOT NULL DEFAULT 'pending' CHECK (email_status IN ('pending', 'sent', 'failed', 'not_configured')),
  email_error TEXT,
  email_sent_at TEXT
);
CREATE INDEX idx_contact_messages_created ON contact_messages(created_at DESC);
CREATE INDEX idx_contact_messages_unread ON contact_messages(is_read, created_at DESC);
