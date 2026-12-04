// Container healthcheck for the worker: exit 0 only if a worker heartbeat is fresh.
import { DatabaseSync } from 'node:sqlite';
import { config } from '../src/lib/env.js';

try {
  const db = new DatabaseSync(config.databasePath, { readOnly: true });
  const row = db.prepare('SELECT MAX(beat_at) t FROM worker_heartbeat').get();
  const ageS = row?.t ? (Date.now() - new Date(row.t).getTime()) / 1000 : Infinity;
  db.close();
  if (ageS > config.workerHeartbeatMaxAgeSeconds) { console.error(`worker heartbeat stale (${Math.round(ageS)}s)`); process.exit(1); }
  process.exit(0);
} catch (e) {
  console.error(`worker health check failed: ${e.message}`);
  process.exit(1);
}
