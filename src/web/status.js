// System status used by readiness checks, the public health panel and the STALE DATA banner.
import { minutesAgo } from '../lib/time.js';
import { pendingMigrations } from '../db/index.js';
import { isFeedEnabled } from '../pipeline/catalog.js';

export function getSystemStatus(db, cfg) {
  const out = { checked_at: new Date().toISOString() };
  try {
    db.get('SELECT 1 AS ok');
    const pending = pendingMigrations(db);
    out.database = { ok: pending.length === 0, pending_migrations: pending };
  } catch (e) {
    out.database = { ok: false, error: 'database unreachable' };
    out.ready = false; out.stale = true;
    return out;
  }
  const beats = db.all('SELECT worker_id, beat_at FROM worker_heartbeat ORDER BY beat_at DESC');
  const freshBeats = beats.filter((b) => minutesAgo(b.beat_at) * 60 <= cfg.workerHeartbeatMaxAgeSeconds);
  out.worker = { ok: freshBeats.length > 0, alive_workers: freshBeats.length, last_heartbeat_at: beats[0]?.beat_at || null };

  const feeds = db.all("SELECT * FROM feed_source WHERE id NOT LIKE 'demo-%'");
  const enabled = feeds.filter(isFeedEnabled);
  const lastSuccess = enabled.reduce((m, f) => (f.last_success_at && f.last_success_at > m ? f.last_success_at : m), '') || null;
  const lagMin = minutesAgo(lastSuccess);
  out.ingest = {
    ok: lagMin <= cfg.staleAfterMinutes, last_successful_poll_at: lastSuccess,
    minutes_since_last_success: Number.isFinite(lagMin) ? Math.round(lagMin) : null, stale_after_minutes: cfg.staleAfterMinutes,
  };
  out.feeds = {
    total: feeds.length, enabled: enabled.length,
    healthy: enabled.filter((f) => f.last_success_at && f.consecutive_failures === 0).length,
    failing: enabled.filter((f) => f.consecutive_failures > 0).length,
    never_polled: enabled.filter((f) => !f.last_polled_at).length,
    disabled: feeds.length - enabled.length,
  };
  const lastFlash = db.get("SELECT MAX(updated_at) t FROM flash WHERE status='published' AND is_demo=0").t;
  out.content = { last_live_flash_update_at: lastFlash || null, demo_flashes: db.get("SELECT COUNT(*) c FROM flash WHERE is_demo=1").c };
  out.stale = !out.worker.ok || !out.ingest.ok;
  out.ready = out.database.ok && out.worker.ok && out.ingest.ok;
  return out;
}
