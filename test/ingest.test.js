import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tmpDb, testConfig, POLICY, insertFeed, publicLookup, rss, rfc822, mockFetch } from './helpers.js';
import { pollFeed } from '../src/pipeline/ingest.js';
import { fetchFeed, parseRetryAfter, backoffMs } from '../src/lib/http-fetch.js';
import { assertSafeUrl, isPrivateIp } from '../src/lib/ssrf.js';
import { createWorker } from '../src/worker/index.js';

const now = new Date();
const recent = (min) => rfc822(new Date(now.getTime() - min * 60_000));
const fast = { sleepImpl: async () => {} };

function deps(fetchImpl, over = {}) {
  return { cfg: testConfig(), policy: POLICY, fetchImpl: (u, o) => fetchImpl(u, o), lookup: publicLookup, ...over };
}

test('successful poll stores new items, verifies the feed and enqueues processing', async () => {
  const db = tmpDb();
  const f = insertFeed(db);
  const fetch = mockFetch({ [f.url]: { body: rss([
    { title: 'BJP and Congress clash in Lok Sabha', link: 'https://pub.example/a', pubDate: recent(10) },
    { title: 'Assembly session adjourned', link: 'https://pub.example/b', pubDate: recent(20) },
  ]), headers: { 'content-type': 'application/rss+xml', etag: '"v1"', 'last-modified': 'Thu, 03 Dec 2026 04:00:00 GMT' } } });
  const r = await pollFeed(db, f.id, deps(fetch));
  assert.equal(r.status, 'ok');
  assert.equal(r.itemsNew, 2);
  const feed = db.get('SELECT * FROM feed_source WHERE id = ?', f.id);
  assert.equal(feed.verification_state, 'verified_runtime');
  assert.equal(feed.etag, '"v1"');
  assert.equal(db.get("SELECT COUNT(*) c FROM job WHERE type='process_article'").c, 2);
  assert.equal(db.get('SELECT status FROM feed_poll').status, 'ok');
});

test('re-polling the same items is idempotent and sends conditional headers; 304 is handled', async () => {
  const db = tmpDb();
  const f = insertFeed(db);
  const body = rss([{ title: 'Election Commission announces bypoll dates', link: 'https://pub.example/c', pubDate: recent(5) }]);
  let n = 0;
  const fetch = mockFetch({ [f.url]: (opts) => {
    n++;
    if (n === 3) { assert.equal(opts.headers['if-none-match'], '"e1"'); return { status: 304 }; }
    return { body, headers: { etag: '"e1"' } };
  } });
  assert.equal((await pollFeed(db, f.id, deps(fetch))).itemsNew, 1);
  assert.equal((await pollFeed(db, f.id, deps(fetch))).itemsNew, 0);
  assert.equal((await pollFeed(db, f.id, deps(fetch))).status, 'not_modified');
  assert.equal(db.get('SELECT COUNT(*) c FROM raw_article').c, 1);
  assert.equal(db.get("SELECT COUNT(*) c FROM job WHERE type='process_article'").c, 1);
});

test('same publisher across two feeds is deduplicated by canonical URL and title', async () => {
  const db = tmpDb();
  const a = insertFeed(db, { publisher: 'samepub.com' });
  const b = insertFeed(db, { publisher: 'samepub.com' });
  const item = { title: 'Cabinet approves new reservation policy', link: 'https://samepub.com/story?utm_source=rss', pubDate: recent(5) };
  const fetch = mockFetch({
    [a.url]: { body: rss([item]) },
    [b.url]: { body: rss([{ ...item, link: 'https://www.samepub.com/story', guid: 'other-guid' }, { ...item, title: 'Cabinet approves new reservation policy ', link: 'https://samepub.com/other-url' }]) },
  });
  await pollFeed(db, a.id, deps(fetch));
  const r = await pollFeed(db, b.id, deps(fetch));
  assert.equal(r.itemsNew, 0);
  assert.equal(db.get('SELECT COUNT(*) c FROM raw_article').c, 1);
});

test('parse errors fail closed: nothing stored, failure recorded', async () => {
  const db = tmpDb();
  const f = insertFeed(db);
  const fetch = mockFetch({ [f.url]: { body: '<rss><channel><item><title>Broken</title><link>https://x</link></channel></rss>' } });
  const r = await pollFeed(db, f.id, deps(fetch));
  assert.equal(r.status, 'parse_error');
  assert.equal(db.get('SELECT COUNT(*) c FROM raw_article').c, 0);
  assert.equal(db.get('SELECT consecutive_failures c FROM feed_source WHERE id = ?', f.id).c, 1);
});

test('empty feed is a healthy poll with zero items', async () => {
  const db = tmpDb();
  const f = insertFeed(db);
  const r = await pollFeed(db, f.id, deps(mockFetch({ [f.url]: { body: rss([]) } })));
  assert.equal(r.status, 'ok');
  assert.equal(r.itemsSeen, 0);
});

test('items older than new_item_max_age_hours are ignored', async () => {
  const db = tmpDb();
  const f = insertFeed(db);
  const r = await pollFeed(db, f.id, deps(mockFetch({ [f.url]: { body: rss([
    { title: 'Old election news', link: 'https://p/old', pubDate: recent(60 * 72) },
    { title: 'New election news', link: 'https://p/new', pubDate: recent(30) }]) } })));
  assert.equal(r.itemsNew, 1);
});

test('timeouts are retried up to max attempts, then the poll fails', async () => {
  let calls = 0;
  const slow = async (url, opts) => {
    calls++;
    return new Promise((_, rej) => opts.signal.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' }))));
  };
  await assert.rejects(
    fetchFeed('https://pub.example.com/rss', { timeoutMs: 30, maxAttempts: 3, allowedHosts: new Set(['pub.example.com']), fetchImpl: slow, lookup: publicLookup, ...fast }),
    /Timeout/);
  assert.equal(calls, 3);
});

test('retry limits: 5xx retried 3 times; 4xx not retried', async () => {
  let c5 = 0, c4 = 0;
  const allowedHosts = new Set(['a.example.com', 'b.example.com']);
  await assert.rejects(fetchFeed('https://a.example.com/r', { allowedHosts, lookup: publicLookup, ...fast,
    fetchImpl: async () => { c5++; return new Response('x', { status: 502 }); } }));
  await assert.rejects(fetchFeed('https://b.example.com/r', { allowedHosts, lookup: publicLookup, ...fast,
    fetchImpl: async () => { c4++; return new Response('x', { status: 404 }); } }));
  assert.equal(c5, 3);
  assert.equal(c4, 1);
});

test('Retry-After: long waits stop retrying and defer the next poll', async () => {
  const db = tmpDb();
  const f = insertFeed(db);
  let calls = 0;
  const fetch = async (u) => { if (u.endsWith('/robots.txt')) return new Response('', { status: 404 }); calls++; return new Response('', { status: 429, headers: { 'retry-after': '3600' } }); };
  const r = await pollFeed(db, f.id, deps(fetch));
  assert.equal(r.status, 'error');
  assert.equal(calls, 1);
  const next = new Date(db.get('SELECT next_poll_at n FROM feed_source WHERE id=?', f.id).n).getTime();
  assert.ok(next - Date.now() >= 3500 * 1000);
  assert.equal(parseRetryAfter('120'), 120);
  assert.ok(backoffMs(3, 1000, 60000, () => 0.5) >= 2000);
});

test('unavailable feed is disabled and admin alerted after 3 consecutive failures', async () => {
  const db = tmpDb();
  const f = insertFeed(db);
  const fetch = mockFetch({ [f.url]: { status: 404, body: 'gone' } });
  for (let i = 0; i < 3; i++) {
    db.run('UPDATE feed_source SET next_poll_at = NULL WHERE id = ?', f.id);
    await pollFeed(db, f.id, deps(fetch));
  }
  const row = db.get('SELECT * FROM feed_source WHERE id = ?', f.id);
  assert.match(row.disabled_reason, /Auto-disabled after 3/);
  assert.equal(row.verification_state, 'failed_runtime');
  assert.equal(db.get("SELECT COUNT(*) c FROM admin_alert WHERE kind='feed_disabled'").c, 1);
});

test('transient failures alert at 3 but do not disable until the transient limit', async () => {
  const db = tmpDb();
  const f = insertFeed(db);
  const fetch = mockFetch({ [f.url]: { status: 503 } });
  for (let i = 0; i < 3; i++) await pollFeed(db, f.id, deps(fetch, { cfg: testConfig({ transientDisableAfter: 10 }) }));
  const row = db.get('SELECT * FROM feed_source WHERE id = ?', f.id);
  assert.equal(row.disabled_reason, null);
  assert.equal(db.get("SELECT COUNT(*) c FROM admin_alert WHERE kind='feed_failing'").c, 1);
});

test('disabled sources are never scheduled', async () => {
  const db = tmpDb();
  const on = insertFeed(db);
  const off = insertFeed(db, { catalog_enabled: 0 });
  const adminOff = insertFeed(db);
  db.run('UPDATE feed_source SET admin_enabled = 0 WHERE id = ?', adminOff.id);
  const w = createWorker({ db, cfg: testConfig(), catalog: { policy: POLICY, healthChecks: {} }, llm: null, fetchImpl: mockFetch({}), lookup: publicLookup });
  w.scheduleDuePolls();
  const scheduled = db.all("SELECT payload_json FROM job WHERE type='poll_feed'").map((j) => JSON.parse(j.payload_json).feedId);
  assert.deepEqual(scheduled, [on.id]);
  assert.ok(!scheduled.includes(off.id));
  // scheduling is idempotent for the same slot
  w.scheduleDuePolls();
  assert.equal(db.get("SELECT COUNT(*) c FROM job WHERE type='poll_feed'").c, 1);
});

test('SSRF: only allowlisted https hosts resolving to public IPs', async () => {
  const allowedHosts = new Set(['ok.example.com', 'evil.example.com']);
  await assert.rejects(assertSafeUrl('https://notlisted.example.com/x', { allowedHosts, lookup: publicLookup }), /allowlist/);
  await assert.rejects(assertSafeUrl('http://ok.example.com/x', { allowedHosts, lookup: publicLookup }), /https/);
  await assert.rejects(assertSafeUrl('https://evil.example.com/x', { allowedHosts, lookup: async () => [{ address: '169.254.169.254' }] }), /non-public/);
  await assert.rejects(assertSafeUrl('https://ok.example.com:8443/x', { allowedHosts, lookup: publicLookup }), /port/);
  await assertSafeUrl('https://ok.example.com/x', { allowedHosts, lookup: publicLookup });
  for (const ip of ['10.1.2.3', '127.0.0.1', '192.168.1.1', '100.64.0.1', '::1', 'fd00::1', '::ffff:10.0.0.1']) assert.ok(isPrivateIp(ip), ip);
  assert.ok(!isPrivateIp('8.8.8.8'));
});

test('redirects to a non-allowlisted host are refused', async () => {
  const allowedHosts = new Set(['pub.example.com']);
  await assert.rejects(fetchFeed('https://pub.example.com/rss', { allowedHosts, lookup: publicLookup, ...fast,
    fetchImpl: async () => new Response(null, { status: 302, headers: { location: 'https://internal.example.net/admin' } }) }), /allowlist/);
});

test('oversized responses are rejected', async () => {
  await assert.rejects(fetchFeed('https://pub.example.com/rss', { allowedHosts: new Set(['pub.example.com']), lookup: publicLookup, maxBytes: 100, ...fast,
    fetchImpl: async () => new Response('x'.repeat(1000)) }), /exceeds/);
});

import { robotsAllows, clearRobotsCache } from '../src/lib/robots.js';

test('robots.txt: rules parsed per RFC 9309 (agent groups, longest match, wildcards)', () => {
  const txt = `User-agent: *\nDisallow: /private\nAllow: /private/feed.xml\n\nUser-agent: BadBot\nDisallow: /\n\nUser-agent: IndiaPoliticsFlashBot\nDisallow: /*.php$`;
  const ua = 'IndiaPoliticsFlashBot/1.0 (+contact)';
  assert.equal(robotsAllows(txt, 'Other/1', '/private/x'), false);
  assert.equal(robotsAllows(txt, 'Other/1', '/private/feed.xml'), true);
  assert.equal(robotsAllows(txt, 'BadBot/2', '/rss'), false);
  assert.equal(robotsAllows(txt, ua, '/private/x'), true);       // our specific group overrides *
  assert.equal(robotsAllows(txt, ua, '/feed.php'), false);
  assert.equal(robotsAllows('', ua, '/anything'), true);
});

test('robots.txt disallow disables the feed and alerts; nothing is fetched', async () => {
  clearRobotsCache();
  const db = tmpDb();
  const f = insertFeed(db);
  const origin = new URL(f.url).origin;
  const fetch = mockFetch({ [`${origin}/robots.txt`]: { body: 'User-agent: *\nDisallow: /', headers: { 'content-type': 'text/plain' } }, [f.url]: { body: rss([]) } });
  const r = await pollFeed(db, f.id, deps(fetch));
  assert.equal(r.status, 'robots_blocked');
  assert.ok(!fetch.calls.some((c) => c.url === f.url));
  assert.match(db.get('SELECT disabled_reason FROM feed_source WHERE id=?', f.id).disabled_reason, /robots\.txt/);
  assert.equal(db.get("SELECT COUNT(*) c FROM admin_alert WHERE kind='feed_robots_disallow'").c, 1);
});

test('robots.txt unreachable (5xx) means assume disallow, counted as a transient failure', async () => {
  clearRobotsCache();
  const db = tmpDb();
  const f = insertFeed(db);
  const fetch = mockFetch({ [`${new URL(f.url).origin}/robots.txt`]: { status: 503 }, [f.url]: { body: rss([]) } });
  const r = await pollFeed(db, f.id, deps(fetch));
  assert.equal(r.status, 'robots_blocked');
  const row = db.get('SELECT * FROM feed_source WHERE id=?', f.id);
  assert.equal(row.disabled_reason, null);
  assert.equal(row.consecutive_failures, 1);
});

test('Google News items are attributed to the real publisher and deduped against direct feeds', async () => {
  clearRobotsCache();
  const db = tmpDb();
  const gn = insertFeed(db, { source_type: 'google_news', publisher: 'google-news', host: 'news.google.com', url: 'https://news.google.com/rss/search?q=site%3Abusiness-standard.com&hl=en-IN' });
  db.run("UPDATE feed_source SET expect_domain = 'business-standard.com' WHERE id = ?", gn.id);
  const direct = insertFeed(db, { publisher: 'business-standard.com' });
  const when = recent(10);
  const gnXml = `<rss version="2.0"><channel><title>GN</title>
    <item><title>Cabinet approves new metro corridor for Pune - Business Standard</title><link>https://news.google.com/rss/articles/abc</link><guid>abc</guid><pubDate>${when}</pubDate><source url="https://www.business-standard.com">Business Standard</source></item>
    <item><title>Other site story - Other</title><link>https://news.google.com/rss/articles/zzz</link><guid>zzz</guid><pubDate>${when}</pubDate><source url="https://www.example.com">Other</source></item>
    <item><title>No source tag</title><link>https://news.google.com/rss/articles/nos</link><guid>nos</guid><pubDate>${when}</pubDate></item>
  </channel></rss>`;
  const fetch = mockFetch({ [gn.url]: { body: gnXml }, [direct.url]: { body: rss([{ title: 'Cabinet approves new metro corridor for Pune', link: 'https://www.business-standard.com/x', pubDate: when }]) } });
  const r = await pollFeed(db, gn.id, deps(fetch));
  assert.equal(r.itemsNew, 1, 'only the attributable item from the expected site');
  const a = db.get('SELECT * FROM raw_article');
  assert.equal(a.publisher, 'business-standard.com');
  assert.equal(a.source_name, 'Business Standard');
  assert.equal(a.title, 'Cabinet approves new metro corridor for Pune');
  assert.equal(a.description, '');
  // the same story from the publisher's own feed is a same-publisher duplicate
  assert.equal((await pollFeed(db, direct.id, deps(fetch))).itemsNew, 0);
});
