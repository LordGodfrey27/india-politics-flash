-- Watchlist alerts already sent (one per story), so a story is never alerted twice
CREATE TABLE IF NOT EXISTS alert_sent (
  event_key TEXT PRIMARY KEY,
  terms TEXT NOT NULL,
  sent_at TEXT NOT NULL
);
