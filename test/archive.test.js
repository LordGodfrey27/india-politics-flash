import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { writeArchive } from '../src/worker/archive.js';

function fakeDb(rows) { return { all: () => rows.map((f) => ({ payload_json: JSON.stringify(f) })) }; }

test('archive writes one file per IST day and an index; old days restored from the published site', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arc-'));
  const now = Date.now();
  const iso = (msAgo) => new Date(now - msAgo).toISOString();
  const db = fakeDb([{ event_key: 'a', published_at: iso(0) }, { event_key: 'b', published_at: iso(86400_000) }]);
  const ist = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(now - d * 86400_000));
  const old = ist(20), tooOld = ist(120);
  const fetchImpl = async (url) => {
    if (url.includes('index.json')) return new Response(JSON.stringify({ days: { [old]: 1, [tooOld]: 1, [ist(0)]: 9 } }));
    return new Response(JSON.stringify({ flashes: [{ event_key: 'old' }] }));
  };
  const r = await writeArchive(db, dir, { seedUrl: 'https://example.org/site/', fetchImpl });
  const idx = JSON.parse(fs.readFileSync(path.join(dir, 'archive', 'index.json'), 'utf8'));
  assert.equal(idx.days[ist(0)], 1, 'database copy wins over the published copy');
  assert.equal(idx.days[old], 1, 'missing day restored');
  assert.equal(idx.days[tooOld], undefined, 'days beyond 90 are dropped');
  assert.equal(r.seeded, 1);
  assert.ok(fs.existsSync(path.join(dir, 'archive', `${old}.json`)));
});
