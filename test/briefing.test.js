import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { dueDay, makeBriefing, briefingDocx, dayStats } from '../src/worker/briefing.js';

const f = (i, extra = {}) => ({ event_key: `e${i}`, headline_en: `Story ${i} & <test>`, summary_en: 'S', key_points: ['Point A', 'Point B'],
  source: { name: 'The Hindu', url: `https://www.thehindu.com/x${i}` }, related_sources: i % 2 ? [{ name: 'NDTV' }] : [],
  sentiment: i % 3 ? 'neutral' : 'negative', govt_stance: ['favourable', 'unfavourable', 'neutral'][i % 3], ministries: ['Finance'],
  states: ['Kerala'], entities: { parties: ['BJP', 'INC'], people: ['A'], organizations: [], locations: [] }, original_language: i % 2 ? 'en' : 'hi',
  urgency: 'routine', verification_status: 'single_source', ...extra });

test('briefing is due only from 8 AM IST, for the previous IST day', () => {
  assert.equal(dueDay(new Date('2026-12-06T02:00:00Z')), null); // 07:30 IST
  assert.equal(dueDay(new Date('2026-12-06T02:31:00Z')), '2026-12-05'); // 08:01 IST
});

test('basic briefing (no model) still has stats and top stories; docx is a valid Word file', async () => {
  const flashes = Array.from({ length: 12 }, (_, i) => f(i + 1));
  const s = dayStats(flashes);
  assert.equal(s.stories, 12);
  assert.equal(s.stance.favourable + s.stance.unfavourable + s.stance.neutral, 12);
  const b = await makeBriefing(flashes, '2026-12-05', null);
  assert.equal(b.mode, 'basic');
  assert.equal(b.top_stories.length, 12);
  const buf = briefingDocx(b);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'docx-'));
  fs.writeFileSync(path.join(dir, 'b.docx'), buf);
  const py = `import zipfile,sys;z=zipfile.ZipFile(sys.argv[1]);assert z.testzip() is None;d=z.read('word/document.xml').decode();assert 'Story 1 &amp; &lt;test&gt;' in d;print('ok')`;
  assert.equal(execFileSync('python3', ['-c', py, path.join(dir, 'b.docx')]).toString().trim(), 'ok');
});

test('model analysis is used when available and maps story ids to sources', async () => {
  const flashes = Array.from({ length: 5 }, (_, i) => f(i + 1));
  const llm = { available: true, structured: async () => ({ value: {
    executive_summary: ['One', 'Two'], top_developments: [{ title: 'T', what_happened: 'W', why_it_matters: 'M', watch: null, story_ids: [1, 99] }],
    government_coverage: { summary: 'G', favourable_themes: [], critical_themes: ['C'] }, opposition: [], states: [], regional_press: '', what_to_watch: [] } }) };
  const b = await makeBriefing(flashes, '2026-12-05', llm);
  assert.equal(b.mode, 'analysis');
  assert.equal(b.analysis.top_developments[0].stories.length, 1, 'unknown ids dropped');
  assert.ok(briefingDocx(b).length > 1000);
});

import { runBriefing } from '../src/worker/briefing.js';
import { openDb, migrate } from '../src/db/index.js';
test('today-so-far edition is made and refreshed hourly; tomorrow 8 AM the final edition replaces it', async () => {
  const db = openDb(':memory:', 'test'); migrate(db);
  const pub = '2026-12-05T06:00:00.000Z';
  const ev = Number(db.run("INSERT INTO news_event(event_key, first_seen_at, last_article_at, match_tokens, entities_json, created_at, updated_at) VALUES ('e',?,?,'[]','{}',?,?)", pub, pub, pub, pub).lastInsertRowid);
  db.run(`INSERT INTO flash(event_id, event_key, status, current_revision, payload_json, verification_status, urgency, sentiment, language, topics, states, parties, sources, search_text, sort_at, updated_at, seq, is_demo)
    VALUES (?, 'e', 'published', 1, ?, 'single_source', 'routine', 'neutral', 'en', '', '', '', '', '', ?, ?, 1, 0)`, ev, JSON.stringify(f(1, { published_at: pub })), pub, pub);
  const at = (iso) => new Date(iso);
  let r = await runBriefing(db, null, null, { now: at('2026-12-05T14:00:00Z') }); // 19:30 IST
  assert.match(r.generated, /2026-12-05 so far \(basic\)/);
  r = await runBriefing(db, null, null, { now: at('2026-12-05T14:20:00Z') });
  assert.equal(r.generated, null, 'not refreshed within the hour');
  r = await runBriefing(db, null, null, { now: at('2026-12-05T15:00:00Z') });
  assert.match(r.generated, /so far/);
  const llm = { available: true, structured: async () => ({ value: { executive_summary: ['A', 'B'], top_developments: [{ title: 'T', what_happened: 'W', why_it_matters: 'M', watch: null, story_ids: [1] }],
    government_coverage: { summary: 'G', favourable_themes: [], critical_themes: [] }, sensitivities: ['S'], opposition: [], states: [], regional_press: '', what_to_watch: [] } }) };
  r = await runBriefing(db, llm, null, { now: at('2026-12-06T02:40:00Z') }); // 08:10 IST next day
  assert.match(r.generated, /2026-12-05 final \(analysis\)/);
  const b = JSON.parse(db.get("SELECT json FROM daily_briefing WHERE day = '2026-12-05'").json);
  assert.equal(b.partial, undefined);
  assert.ok(briefingDocx(b).length > 1000);
});
