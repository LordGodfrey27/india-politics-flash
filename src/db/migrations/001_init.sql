-- India Politics Flash: initial schema
CREATE TABLE feed_source (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  url TEXT NOT NULL,
  host TEXT NOT NULL,
  publisher TEXT NOT NULL,
  language TEXT NOT NULL,
  beat TEXT NOT NULL,
  tier TEXT NOT NULL,
  source_type TEXT NOT NULL,
  poll_interval_minutes INTEGER NOT NULL,
  catalog_enabled INTEGER NOT NULL,
  admin_enabled INTEGER,               -- NULL = follow catalog; 0/1 = admin override
  is_fallback INTEGER NOT NULL DEFAULT 0,
  verification_state TEXT NOT NULL,
  etag TEXT, last_modified TEXT,
  last_polled_at TEXT, last_success_at TEXT, last_new_item_at TEXT, next_poll_at TEXT,
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  last_error TEXT, disabled_reason TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);

CREATE TABLE feed_poll (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  feed_id TEXT NOT NULL REFERENCES feed_source(id),
  job_id INTEGER,
  started_at TEXT NOT NULL, finished_at TEXT,
  status TEXT NOT NULL,                -- ok | not_modified | error | parse_error
  http_status INTEGER, attempts INTEGER, items_seen INTEGER DEFAULT 0, items_new INTEGER DEFAULT 0,
  error TEXT, duration_ms INTEGER
);
CREATE INDEX feed_poll_feed ON feed_poll(feed_id, started_at);

CREATE TABLE raw_article (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  feed_id TEXT NOT NULL REFERENCES feed_source(id),
  publisher TEXT NOT NULL,
  guid TEXT NOT NULL,
  url TEXT NOT NULL,
  url_canonical TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT,                    -- short plain-text teaser for classification only; never displayed
  language TEXT NOT NULL,
  author TEXT,
  published_at TEXT,
  published_flags TEXT,
  fetched_at TEXT NOT NULL,
  title_hash TEXT NOT NULL,
  enrich_status TEXT NOT NULL DEFAULT 'pending', -- pending|done|fallback|irrelevant|too_old|failed
  enrichment_json TEXT,
  relevance REAL,
  event_id INTEGER REFERENCES news_event(id),
  is_demo INTEGER NOT NULL DEFAULT 0,
  UNIQUE(feed_id, guid),
  UNIQUE(publisher, url_canonical)
);
CREATE INDEX raw_article_title ON raw_article(publisher, title_hash);
CREATE INDEX raw_article_status ON raw_article(enrich_status);

CREATE TABLE news_event (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_key TEXT NOT NULL UNIQUE,
  first_seen_at TEXT NOT NULL,
  last_article_at TEXT NOT NULL,
  match_tokens TEXT NOT NULL,          -- JSON array of English tokens used for clustering
  entities_json TEXT NOT NULL,
  synth_json TEXT,                     -- cached multi-source synthesis
  synth_source_count INTEGER NOT NULL DEFAULT 0,
  override_json TEXT,                  -- human editor overrides (audited)
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX news_event_recent ON news_event(last_article_at);

CREATE TABLE event_source (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id INTEGER NOT NULL REFERENCES news_event(id),
  article_id INTEGER NOT NULL UNIQUE REFERENCES raw_article(id),
  independent_group TEXT NOT NULL,     -- publisher, or wire:<AGENCY> / copy:<hash> for wire copy
  is_wire INTEGER NOT NULL DEFAULT 0,
  added_at TEXT NOT NULL
);
CREATE INDEX event_source_event ON event_source(event_id);

CREATE TABLE claim_evidence (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id INTEGER NOT NULL REFERENCES news_event(id),
  kind TEXT NOT NULL,                  -- official_record | conflicting_report | correction
  url TEXT NOT NULL,
  description TEXT NOT NULL,
  added_by TEXT NOT NULL,
  added_at TEXT NOT NULL
);

CREATE TABLE flash (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id INTEGER NOT NULL UNIQUE REFERENCES news_event(id),
  event_key TEXT NOT NULL,
  status TEXT NOT NULL,                -- published | held_for_review | retracted
  current_revision INTEGER NOT NULL,
  payload_json TEXT NOT NULL,
  verification_status TEXT NOT NULL,
  urgency TEXT NOT NULL,
  language TEXT NOT NULL,
  topics TEXT NOT NULL, states TEXT NOT NULL, parties TEXT NOT NULL, sources TEXT NOT NULL,
  search_text TEXT NOT NULL,
  sort_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  seq INTEGER NOT NULL,
  is_demo INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX flash_sort ON flash(status, sort_at);
CREATE INDEX flash_seq ON flash(seq);

CREATE TABLE flash_revision (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  flash_id INTEGER NOT NULL REFERENCES flash(id),
  revision INTEGER NOT NULL,
  payload_json TEXT NOT NULL,
  reason TEXT NOT NULL,
  actor TEXT NOT NULL,
  model TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(flash_id, revision)
);

CREATE TABLE review_task (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  flash_id INTEGER NOT NULL REFERENCES flash(id),
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open', -- open | approved | rejected
  created_at TEXT NOT NULL, resolved_at TEXT, resolved_by TEXT, notes TEXT
);
CREATE UNIQUE INDEX review_open_unique ON review_task(flash_id) WHERE status = 'open';

CREATE TABLE agent_run (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL, worker_id TEXT NOT NULL,
  started_at TEXT NOT NULL, finished_at TEXT, status TEXT NOT NULL, stats_json TEXT
);

CREATE TABLE job (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  dedupe_key TEXT UNIQUE,
  status TEXT NOT NULL DEFAULT 'queued', -- queued | running | done | dead
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 3,
  run_at TEXT NOT NULL,
  locked_by TEXT, locked_until TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX job_ready ON job(status, run_at);

CREATE TABLE job_failure (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id INTEGER NOT NULL,
  type TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  error TEXT NOT NULL,
  attempt INTEGER NOT NULL,
  dead INTEGER NOT NULL DEFAULT 0,
  failed_at TEXT NOT NULL
);

CREATE TABLE admin_user (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL,                  -- admin | reviewer
  disabled INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE admin_audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL, target TEXT, details_json TEXT
);

CREATE TABLE model_call (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL, provider TEXT NOT NULL, model TEXT NOT NULL, purpose TEXT NOT NULL,
  input_tokens INTEGER DEFAULT 0, output_tokens INTEGER DEFAULT 0, cost_usd REAL DEFAULT 0,
  ok INTEGER NOT NULL, error TEXT, ref TEXT
);
CREATE INDEX model_call_at ON model_call(at);

CREATE TABLE worker_heartbeat (
  worker_id TEXT PRIMARY KEY, pid INTEGER, started_at TEXT NOT NULL, beat_at TEXT NOT NULL, info_json TEXT
);

CREATE TABLE admin_alert (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL, level TEXT NOT NULL, kind TEXT NOT NULL, target TEXT, message TEXT NOT NULL,
  acknowledged INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE app_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL, level TEXT NOT NULL, proc TEXT NOT NULL, msg TEXT NOT NULL, ctx_json TEXT
);

CREATE TABLE meta (k TEXT PRIMARY KEY, v TEXT NOT NULL);
INSERT INTO meta(k, v) VALUES ('flash_seq', '0');
