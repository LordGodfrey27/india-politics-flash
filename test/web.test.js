import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { tmpDb, testConfig } from './helpers.js';
import { createServer } from '../src/web/server.js';
import { seedDemo } from '../src/seed/demo.js';
import { hashPassword } from '../src/web/auth.js';

let db, server, base;
const cfg = testConfig();

before(async () => {
  db = tmpDb();
  await seedDemo(db);
  db.run("INSERT INTO admin_user(username, password_hash, role, created_at) VALUES ('editor', ?, 'reviewer', ?)", hashPassword('correct horse battery'), new Date().toISOString());
  db.run("INSERT INTO admin_user(username, password_hash, role, created_at) VALUES ('boss', ?, 'admin', ?)", hashPassword('another long password'), new Date().toISOString());
  server = createServer({ db, cfg });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.closeAll());

const j = async (path, opts) => { const r = await fetch(base + path, opts); return { status: r.status, headers: r.headers, body: await r.json().catch(() => null) }; };

function setHealthy(on) {
  db.run('DELETE FROM worker_heartbeat');
  db.run("DELETE FROM feed_source WHERE id = 'real-feed'");
  if (!on) return;
  const now = new Date().toISOString();
  db.run('INSERT INTO worker_heartbeat(worker_id, pid, started_at, beat_at) VALUES (?,?,?,?)', 'w', 1, now, now);
  db.run(`INSERT INTO feed_source(id,name,url,host,publisher,language,beat,tier,source_type,poll_interval_minutes,catalog_enabled,verification_state,
      last_success_at,last_polled_at,created_at,updated_at) VALUES ('real-feed','Real','https://r.example/rss','r.example','r.example','en','politics','high','publisher_rss',5,1,'verified_runtime',?,?,?,?)`, now, now, now, now);
}

test('liveness is always 200; readiness requires DB + worker heartbeat + fresh ingest', async () => {
  setHealthy(false);
  assert.equal((await j('/api/health/live')).status, 200);
  let r = await j('/api/health/ready');
  assert.equal(r.status, 503);
  assert.equal(r.body.checks.worker_heartbeat.ok, false);
  setHealthy(true);
  r = await j('/api/health/ready');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  // Worker stops -> not ready even though DB is fine
  db.run("UPDATE worker_heartbeat SET beat_at = ?", new Date(Date.now() - 10 * 60_000).toISOString());
  r = await j('/api/health/ready');
  assert.equal(r.status, 503);
  assert.equal((await j('/api/health/worker')).status, 503);
  // Ingest stale -> not ready
  setHealthy(true);
  db.run("UPDATE feed_source SET last_success_at = ? WHERE id='real-feed'", new Date(Date.now() - 2 * 3600_000).toISOString());
  r = await j('/api/health/ready');
  assert.equal(r.status, 503);
  assert.equal(r.body.checks.feed_ingest.ok, false);
});

test('stale flag is exposed on flashes and status for the STALE DATA banner', async () => {
  setHealthy(false);
  assert.equal((await j('/api/flashes')).body.stale, true);
  assert.equal((await j('/api/status')).body.stale, true);
  setHealthy(true);
  assert.equal((await j('/api/flashes')).body.stale, false);
});

test('flashes API: deliverable format, filters, sections, validation and demo labelling', async () => {
  const r = await j('/api/flashes');
  assert.equal(r.status, 200);
  assert.equal(r.body.schema_version, '1.0');
  assert.ok(r.body.processed_at);
  assert.ok(r.body.flashes.length >= 5);
  for (const f of r.body.flashes) {
    for (const k of ['event_key', 'status', 'politics_relevance', 'headline_en', 'summary_en', 'original_headline', 'original_language', 'published_at',
      'event_at', 'source', 'verification_status', 'related_sources', 'entities', 'topics', 'urgency', 'why_it_matters', 'caveat', 'revision']) assert.ok(k in f, k);
    assert.equal(f.is_demo, true);
  }
  assert.ok((await j('/api/flashes?section=breaking')).body.flashes.every((f) => f.urgency !== 'routine'));
  assert.ok((await j('/api/flashes?verification=corroborated')).body.flashes.every((f) => f.verification_status === 'corroborated'));
  assert.equal((await j('/api/flashes?language=ta')).body.flashes.length, 1);
  assert.equal((await j('/api/flashes?demo=exclude')).body.flashes.length, 0);
  assert.ok((await j('/api/flashes?q=coalition')).body.flashes.length >= 1);
  assert.ok((await j('/api/flashes?party=Demo%20Party%20B')).body.flashes.length === 1);
  assert.ok((await j('/api/flashes?section=elections')).body.flashes.every((f) => f.topics.includes('elections')));
  assert.equal((await j('/api/flashes?verification=bogus')).status, 400);
  assert.equal((await j("/api/flashes?q=%27%20OR%201%3D1--")).status, 200);
  const page1 = await j('/api/flashes?limit=2');
  assert.ok(page1.body.next_cursor);
  const page2 = await j(`/api/flashes?limit=2&before=${encodeURIComponent(page1.body.next_cursor)}`);
  assert.ok(!page2.body.flashes.some((f) => page1.body.flashes.some((g) => g.event_key === f.event_key)));
  const fc = await j('/api/facets');
  assert.ok(fc.body.verification.corroborated >= 2);
});

test('held flashes are not public', async () => {
  const key = db.get('SELECT event_key FROM flash LIMIT 1').event_key;
  db.run("UPDATE flash SET status='held_for_review' WHERE event_key = ?", key);
  assert.equal((await j(`/api/flashes/${key}`)).status, 404);
  assert.ok(!(await j('/api/flashes')).body.flashes.some((f) => f.event_key === key));
  db.run("UPDATE flash SET status='published' WHERE event_key = ?", key);
  const d = await j(`/api/flashes/${key}`);
  assert.equal(d.status, 200);
  assert.ok(Array.isArray(d.body.revisions));
});

test('security headers and no secrets in front-end bundles', async () => {
  const r = await fetch(base + '/');
  assert.match(r.headers.get('content-security-policy'), /script-src 'self'/);
  assert.equal(r.headers.get('x-frame-options'), 'DENY');
  for (const f of ['/static/app.js', '/static/admin.js']) {
    const t = await (await fetch(base + f)).text();
    assert.ok(!/LLM_API_KEY|SESSION_SECRET|x-api-key|sk-ant/i.test(t), `${f} leaks secrets`);
    assert.ok(!/\.innerHTML\s*=/.test(t), `${f} uses innerHTML`);
  }
  assert.equal((await fetch(base + '/static/../src/lib/env.js')).status, 404);
});

test('admin: auth required, login, RBAC, CSRF, review approval and audited edits', async () => {
  assert.equal((await j('/admin/api/overview')).status, 401);
  const bad = await j('/admin/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'editor', password: 'wrong password!!' }) });
  assert.equal(bad.status, 401);
  const login = async (u, p) => {
    const r = await fetch(base + '/admin/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: u, password: p }) });
    assert.equal(r.status, 200);
    const cookie = r.headers.get('set-cookie').split(';')[0];
    assert.match(r.headers.get('set-cookie'), /HttpOnly; SameSite=Strict/);
    const me = await j('/admin/api/me', { headers: { cookie } });
    return { cookie, csrf: me.body.csrf };
  };
  const ed = await login('editor', 'correct horse battery');
  const ov = await j('/admin/api/overview', { headers: { cookie: ed.cookie } });
  assert.equal(ov.status, 200);
  assert.ok(ov.body.open_reviews >= 1);
  // Reviewer cannot manage feeds (RBAC)
  const fid = 'demo-alpha';
  assert.equal((await j(`/admin/api/feeds/${fid}`, { method: 'POST', headers: { cookie: ed.cookie, 'x-csrf-token': ed.csrf, 'content-type': 'application/json' }, body: '{"action":"poll_now"}' })).status, 403);
  // CSRF token required for mutations
  const reviews = await j('/admin/api/reviews', { headers: { cookie: ed.cookie } });
  const task = reviews.body.reviews[0];
  assert.equal((await j(`/admin/api/reviews/${task.id}`, { method: 'POST', headers: { cookie: ed.cookie, 'content-type': 'application/json' }, body: '{"decision":"approve"}' })).status, 403);
  // Approve with CSRF
  const ok = await j(`/admin/api/reviews/${task.id}`, { method: 'POST', headers: { cookie: ed.cookie, 'x-csrf-token': ed.csrf, 'content-type': 'application/json' }, body: '{"decision":"approve","notes":"checked"}' });
  assert.equal(ok.status, 200);
  // Edit creates a revision, recorded in the audit log and public history
  const key = task.event_key;
  const edit = await j(`/admin/api/flashes/${key}/edit`, { method: 'POST', headers: { cookie: ed.cookie, 'x-csrf-token': ed.csrf, 'content-type': 'application/json' },
    body: JSON.stringify({ headline_en: '[DEMO] Corrected headline', reason: 'clarify attribution' }) });
  assert.equal(edit.status, 200);
  const pub = await j(`/api/flashes/${key}`);
  assert.equal(pub.body.flash.headline_en, '[DEMO] Corrected headline');
  assert.match(pub.body.revisions[0].reason, /editor_correction/);
  assert.ok(db.get("SELECT COUNT(*) c FROM admin_audit_log WHERE action='flash_edit'").c === 1);
  // Official evidence must come from an official domain
  const ev = await j(`/admin/api/flashes/${key}/evidence`, { method: 'POST', headers: { cookie: ed.cookie, 'x-csrf-token': ed.csrf, 'content-type': 'application/json' },
    body: JSON.stringify({ kind: 'official_record', url: 'https://example.com/fake', description: 'x' }) });
  assert.equal(ev.status, 400);
  // Retraction hides content publicly
  const rt = await j(`/admin/api/flashes/${key}/retract`, { method: 'POST', headers: { cookie: ed.cookie, 'x-csrf-token': ed.csrf, 'content-type': 'application/json' }, body: '{"reason":"test"}' });
  assert.equal(rt.status, 200);
  const gone = await j(`/api/flashes/${key}`);
  assert.equal(gone.body.flash.status, 'retracted');
  assert.equal(gone.body.flash.headline_en, undefined);
  // Admin can manage feeds
  const boss = await login('boss', 'another long password');
  assert.equal((await j(`/admin/api/feeds/${fid}`, { method: 'POST', headers: { cookie: boss.cookie, 'x-csrf-token': boss.csrf, 'content-type': 'application/json' }, body: '{"action":"set_interval","poll_interval_minutes":2}' })).status, 400);
  assert.equal((await j(`/admin/api/feeds/${fid}`, { method: 'POST', headers: { cookie: boss.cookie, 'x-csrf-token': boss.csrf, 'content-type': 'application/json' }, body: '{"action":"set_interval","poll_interval_minutes":15}' })).status, 200);
  // Cross-origin mutation rejected
  assert.equal((await j(`/admin/api/alerts/1/ack`, { method: 'POST', headers: { cookie: boss.cookie, 'x-csrf-token': boss.csrf, origin: 'https://evil.example', 'content-type': 'application/json' }, body: '{}' })).status, 403);
});

test('SSE stream pushes new flash revisions to connected clients', async () => {
  const received = await new Promise((resolve, reject) => {
    const req = http.get(`${base}/api/stream`, (res) => {
      assert.equal(res.headers['content-type'], 'text/event-stream');
      let buf = '';
      res.on('data', (c) => {
        buf += c;
        if (buf.includes('event: status') && !req.bumped) {
          req.bumped = true;
          // Simulate the worker publishing a change
          const f = db.get("SELECT * FROM flash WHERE status='published' LIMIT 1");
          db.run("UPDATE meta SET v = CAST(v AS INTEGER) + 1 WHERE k='flash_seq'");
          db.run('UPDATE flash SET seq = (SELECT CAST(v AS INTEGER) FROM meta WHERE k=\'flash_seq\') WHERE id = ?', f.id);
        }
        if (buf.includes('event: flash')) { req.destroy(); resolve(buf); }
      });
    });
    req.on('error', (e) => { if (!req.destroyed) reject(e); });
    setTimeout(() => reject(new Error('no SSE flash event within 6s')), 6000);
  });
  assert.match(received, /id: \d+\nevent: flash\ndata: \{"seq":\d+,"status":"(published|retracted)"/);
});

test('metrics endpoint requires auth and exposes Prometheus gauges', async () => {
  assert.equal((await fetch(base + '/api/metrics')).status, 401);
  process.env.METRICS_TOKEN = 'm'.repeat(32);
  const r = await fetch(base + '/api/metrics', { headers: { authorization: `Bearer ${'m'.repeat(32)}` } });
  assert.equal(r.status, 200);
  const t = await r.text();
  for (const k of ['ipf_ready', 'ipf_worker_heartbeat_age_seconds', 'ipf_llm_spend_usd{window="day"}', 'ipf_jobs', 'ipf_http_responses_total{class="2xx"}']) assert.ok(t.includes(k), k);
  assert.equal((await fetch(base + '/api/metrics', { headers: { authorization: 'Bearer wrong' } })).status, 401);
  delete process.env.METRICS_TOKEN;
});

test('public read API allows cross-origin reads; admin and metrics do not', async () => {
  assert.equal((await fetch(base + '/api/flashes')).headers.get('access-control-allow-origin'), '*');
  assert.equal((await fetch(base + '/admin/api/me')).headers.get('access-control-allow-origin'), null);
  assert.equal((await fetch(base + '/api/metrics')).headers.get('access-control-allow-origin'), null);
});

test('flashes are ordered by first report time (newest first), not by latest update', async () => {
  const r = await j('/api/flashes?limit=100');
  const t = r.body.flashes.map((f) => Date.parse(f.published_at || f.updated_at));
  for (let i = 1; i < t.length; i++) assert.ok(t[i - 1] >= t[i], `item ${i} out of order`);
});
