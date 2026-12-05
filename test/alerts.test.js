import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { compileTerms, matchWatch } from '../src/lib/watch.js';
import { runAlerts, formatAlert } from '../src/pipeline/alerts-telegram.js';
import { openDb, migrate } from '../src/db/index.js';

test('watchlist matches whole words, case-insensitively, incl. Indic terms', () => {
  const c = compileTerms(['Amit Shah', 'AAP', 'वक्फ']);
  const f = { headline_en: 'amit shah meets CMs', entities: { people: [], parties: [], organizations: [], locations: [] }, states: [] };
  assert.deepEqual(matchWatch(f, c), ['Amit Shah']);
  assert.deepEqual(matchWatch({ ...f, headline_en: 'Aapke liye yojana' }, c), [], 'no partial-word match');
  assert.deepEqual(matchWatch({ ...f, headline_en: 'x', original_headline: 'वक्फ बोर्ड' }, c), ['वक्फ']);
});

test('alerts: adopts the first private chat, sends each matching recent story once, escapes HTML', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'al-'));
  fs.mkdirSync(path.join(root, 'config'));
  fs.writeFileSync(path.join(root, 'config', 'watchlist.json'), JSON.stringify({ terms: ['Waqf'] }));
  const db = openDb(':memory:', 'test'); migrate(db);
  const now = Date.now();
  const flash = (k, h, ago) => {
    const at = new Date(now - ago).toISOString();
    const ev = Number(db.run("INSERT INTO news_event(event_key, first_seen_at, last_article_at, match_tokens, entities_json, created_at, updated_at) VALUES (?,?,?,'[]','{}',?,?)", k, at, at, at, at).lastInsertRowid);
    db.run(`INSERT INTO flash(event_id, event_key, status, current_revision, payload_json, verification_status, urgency, sentiment, language, topics, states, parties, sources, search_text, sort_at, updated_at, seq, is_demo)
      VALUES (?, ?, 'published', 1, ?, 'single_source', 'routine', 'neutral', 'en', '', '', '', '', '', ?, ?, 1, 0)`, ev, k,
      JSON.stringify({ event_key: k, headline_en: h, key_points: ['<b>x</b>'], source: { name: 'NDTV', url: 'https://ndtv.com/a' }, related_sources: [], entities: {}, states: [] }), at, at);
  };
  flash('a', 'Waqf bill tabled', 60_000); flash('b', 'Budget session', 60_000); flash('c', 'Old Waqf story', 3 * 3600_000);
  const sent = [];
  const fetchImpl = async (url, opts) => {
    const body = JSON.parse(opts.body);
    if (url.endsWith('/getUpdates')) return new Response(JSON.stringify({ ok: true, result: [{ message: { chat: { id: 42, type: 'private', first_name: 'Owner' } } }] }));
    sent.push(body); return new Response(JSON.stringify({ ok: true, result: {} }));
  };
  const env = { TELEGRAM_BOT_TOKEN: 'T' };
  const r1 = await runAlerts(db, { root }, { env, fetchImpl, now });
  assert.equal(r1.sent, 1);
  assert.match(r1.chat, /connected to Owner/);
  assert.equal(sent.length, 2, 'welcome + one alert');
  assert.match(sent[1].text, /Waqf bill tabled/);
  assert.match(sent[1].text, /&lt;b&gt;x&lt;\/b&gt;/);
  const r2 = await runAlerts(db, { root }, { env, fetchImpl, now });
  assert.equal(r2.sent, 0, 'never twice');
  assert.equal(r2.chat, 'saved');
  assert.ok(formatAlert({ headline_en: 'H', source: { name: 'X', url: 'javascript:alert(1)' } }, ['t']).indexOf('javascript') === -1);
});
