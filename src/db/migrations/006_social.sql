-- Official party social media posts (IDs only for X, per X terms; content is shown via X's official embed)
CREATE TABLE social_post (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  platform TEXT NOT NULL,
  external_id TEXT NOT NULL,
  handle TEXT,
  author_external_id TEXT,
  posted_at TEXT,
  url TEXT NOT NULL,
  fetched_at TEXT NOT NULL,
  UNIQUE(platform, external_id)
);
CREATE INDEX social_post_time ON social_post(posted_at);
