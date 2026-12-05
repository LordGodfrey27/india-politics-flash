// Day-by-day archive for the static site: archive/YYYY-MM-DD.json (IST days) + archive/index.json.
// The live page keeps loading the small data.json; the date filter and Excel download fetch only the days asked for.
import fs from 'node:fs';
import path from 'node:path';
import { logger } from '../lib/logger.js';

export const ARCHIVE_DAYS = 90;
const istDay = (iso) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(iso));

/** Published, non-demo flashes from the last `days` days, grouped by the IST day the page shows them under. */
export function buildArchive(db, { days = ARCHIVE_DAYS, now = Date.now() } = {}) {
  const oldest = istDay(new Date(now - (days - 1) * 86400_000).toISOString());
  const rows = db.all("SELECT payload_json FROM flash WHERE status='published' AND is_demo=0 AND sort_at >= ? ORDER BY sort_at DESC",
    new Date(now - (days + 1) * 86400_000).toISOString());
  const byDay = new Map();
  for (const r of rows) {
    const f = JSON.parse(r.payload_json);
    const t = f.published_at || f.updated_at;
    if (!t) continue;
    const d = istDay(t);
    if (d < oldest) continue;
    if (!byDay.has(d)) byDay.set(d, []);
    byDay.get(d).push(f);
  }
  return { oldest, byDay };
}

/**
 * Write the archive into <siteDir>/archive. Days the database no longer has (e.g. after a cache reset) are copied
 * from the currently published site, so history is not lost.
 */
export async function writeArchive(db, siteDir, { seedUrl = process.env.ARCHIVE_SEED_URL, days = ARCHIVE_DAYS, fetchImpl = fetch } = {}) {
  const dir = path.join(siteDir, 'archive');
  fs.mkdirSync(dir, { recursive: true });
  const { oldest, byDay } = buildArchive(db, { days });
  const index = {};
  for (const [d, flashes] of byDay) {
    fs.writeFileSync(path.join(dir, `${d}.json`), JSON.stringify({ date: d, flashes }));
    index[d] = flashes.length;
  }
  let seeded = 0;
  if (seedUrl) {
    try {
      const base = seedUrl.replace(/\/?$/, '/');
      const r = await fetchImpl(`${base}archive/index.json?t=${Date.now()}`, { cache: 'no-store' });
      if (r.ok) {
        const prev = (await r.json()).days || {};
        for (const d of Object.keys(prev)) {
          if (d < oldest || index[d] !== undefined || !/^\d{4}-\d{2}-\d{2}$/.test(d)) continue;
          const fr = await fetchImpl(`${base}archive/${d}.json`);
          if (!fr.ok) continue;
          const body = await fr.json();
          if (!Array.isArray(body.flashes)) continue;
          fs.writeFileSync(path.join(dir, `${d}.json`), JSON.stringify({ date: d, flashes: body.flashes }));
          index[d] = body.flashes.length; seeded++;
        }
      }
    } catch (e) { logger.warn('archive seed skipped', { error: e.message }); }
  }
  const sorted = Object.fromEntries(Object.entries(index).sort(([a], [b]) => (a < b ? 1 : -1)));
  fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify({ generated_at: new Date().toISOString(), keep_days: days, oldest, days: sorted }));
  return { days: Object.keys(sorted).length, stories: Object.values(sorted).reduce((a, b) => a + b, 0), seeded };
}
