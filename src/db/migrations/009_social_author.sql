-- Cache: X numeric author id -> handle, resolved once via X's public oEmbed endpoint
CREATE TABLE social_author (
  author_external_id TEXT PRIMARY KEY,
  handle TEXT,
  resolved_at TEXT NOT NULL
);
DELETE FROM meta WHERE k = 'social_last_poll';
