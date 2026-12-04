// One scheduled pass of the worker (for GitHub Actions or any cron runner):
// sync catalog -> poll every due feed -> process all queued items -> maintenance -> export static site data.
// Usage: node src/worker/run-once.js --export site/data.json
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../lib/env.js';
import { logger } from '../lib/logger.js';
import { openDb } from '../db/index.js';
import { loadCatalog, syncCatalog, isFeedEnabled } from '../pipeline/catalog.js';
import { createLlm } from '../pipeline/llm.js';
import { createWorker } from './index.js';
import { listFlashes, flashDetail } from '../web/queries.js';
import { getSystemStatus } from '../web/status.js';

export function exportSiteData(db, cfg = config) {
  const { flashes } = listFlashes(db, { section: 'live', limit: 100, demo: 'exclude' });
  // Up to 7 days, max 400 flashes
  const more = db.all("SELECT payload_json FROM flash WHERE status='published' AND is_demo=0 AND sort_at >= ? ORDER BY sort_at DESC LIMIT 400",
    new Date(Date.now() - 7 * 86400_000).toISOString()).map((r) => JSON.parse(r.payload_json));
  const all = more.length >= flashes.length ? more : flashes;
  const revisions = Object.fromEntries(all.map((f) => [f.event_key, flashDetail(db, f.event_key)?.revisions || []]));
  const st = getSystemStatus(db, cfg);
  const sources = db.all("SELECT * FROM feed_source WHERE id NOT LIKE 'demo-%' ORDER BY is_fallback, rowid").map((r) => ({
    id: r.id, name: r.name, url: r.url, language: r.language, beat: r.beat, tier: r.tier, ownership_group: r.publisher,
    enabled: isFeedEnabled(r), fallback: !!r.is_fallback, verification_state: r.verification_state,
    health: r.disabled_reason ? 'disabled' : !r.last_polled_at ? 'pending' : r.consecutive_failures ? 'failing' : 'ok',
    last_success_at: r.last_success_at, last_new_item_at: r.last_new_item_at,
  }));
  return {
    schema_version: '1.0',
    processed_at: new Date().toISOString(),
    generated_at: new Date().toISOString(),
    status: { ingest: st.ingest, feeds: st.feeds, stale_after_minutes: cfg.staleAfterMinutes },
    sources,
    flashes: all,
    revisions,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const exportPath = process.argv.includes('--export') ? process.argv[process.argv.indexOf('--export') + 1] : null;
  const catalog = loadCatalog(config.catalogPath);
  if (catalog.errors.length) { catalog.errors.forEach((e) => logger.error('catalog error', { error: e })); process.exit(1); }
  const db = openDb(config.databasePath, 'run-once');
  syncCatalog(db, catalog.feeds);
  const llm = createLlm(db, config);
  const worker = createWorker({ db, cfg: config, catalog, llm, workerId: `run-once-${process.env.GITHUB_RUN_ID || process.pid}` });
  const started = Date.now();
  worker.heartbeat();
  // Look ahead 3 min so feeds due just after this pass are not skipped until the next scheduled run (~10 min).
  const queued = worker.scheduleDuePolls(new Date(Date.now() + 3 * 60_000));
  await worker.drain();
  worker.maintenance();
  await worker.drain(); // any re-enrichment queued by maintenance
  db.run('DELETE FROM worker_heartbeat');
  const polls = db.all('SELECT status, COUNT(*) c FROM feed_poll WHERE started_at >= ? GROUP BY status', new Date(started).toISOString());
  logger.info('run-once complete', { pollsQueued: queued, polls: Object.fromEntries(polls.map((p) => [p.status, p.c])), seconds: Math.round((Date.now() - started) / 1000) });
  if (exportPath) {
    const data = exportSiteData(db);
    fs.mkdirSync(path.dirname(exportPath), { recursive: true });
    fs.writeFileSync(exportPath, JSON.stringify(data));
    logger.info('site data exported', { path: exportPath, flashes: data.flashes.length });
  }
  db.raw.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  db.close();
}
