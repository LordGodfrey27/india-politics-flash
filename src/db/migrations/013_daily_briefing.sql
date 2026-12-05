-- Daily ministerial briefing (one per IST day), generated at 8 AM IST for the previous day
CREATE TABLE IF NOT EXISTS daily_briefing (
  day TEXT PRIMARY KEY,            -- IST date covered (YYYY-MM-DD)
  created_at TEXT NOT NULL,
  mode TEXT NOT NULL,              -- 'analysis' (model-written) or 'basic' (stats + top stories only)
  json TEXT NOT NULL
);
