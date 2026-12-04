import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tmpDb } from './helpers.js';
import { pollMeltwaterSocial, findDocuments, mapDocument, exportSocial } from '../src/pipeline/social-meltwater.js';

const accounts = [{ platform: 'x', handle: 'INCIndia', name: 'Indian National Congress', party: 'INC' },
  { platform: 'x', handle: 'IYC', name: 'Indian Youth Congress', party: 'INC' }, { platform: 'x', handle: 'AamAadmiParty', name: 'Aam Aadmi Party', party: 'AAP' }];

test('not configured without key and search id', async () => {
  assert.equal((await pollMeltwaterSocial(tmpDb(), { accounts })).status, 'not_configured');
});

test('Meltwater X results: IDs stored, only listed accounts kept, idempotent, apikey header sent', async () => {
  const db = tmpDb();
  let seen;
  const now = new Date();
  const body = { result: { documents: [
    { document_external_id: '1860000000000000001', document_publish_date: now.toISOString(), document_authors: [{ author_handle: 'INCIndia', author_external_id: '42' }] },
    { document_external_id: '1860000000000000002', document_url: 'https://x.com/AamAadmiParty/status/1860000000000000002', document_authors: [{}] },
    { document_external_id: '1860000000000000004', document_authors: [{}] },
    { document_external_id: '1860000000000000003', document_authors: [{ author_handle: 'someone_else' }] },
    { document_external_id: 'not-a-number' },
  ] } };
  const fetchImpl = async (url, opts) => { seen = { url, opts }; return new Response(JSON.stringify(body), { status: 200 }); };
  const r = await pollMeltwaterSocial(db, { apiKey: 'k', searchId: '123', accounts, fetchImpl, now });
  assert.equal(r.status, 'ok');
  assert.equal(r.stored, 2);
  assert.equal(r.otherAuthors, 1);
  assert.equal(seen.url, 'https://api.meltwater.com/v3/search/123');
  assert.equal(seen.opts.headers.apikey, 'k');
  assert.equal((await pollMeltwaterSocial(db, { apiKey: 'k', searchId: '123', accounts, fetchImpl, now })).stored, 0);
  const ex = exportSocial(db, accounts);
  assert.equal(ex.posts.length, 2);
  assert.ok(ex.posts.some((p) => p.url === 'https://x.com/AamAadmiParty/status/1860000000000000002'));
  assert.ok(ex.posts.some((p) => p.url === 'https://x.com/INCIndia/status/1860000000000000001'));
});

test('errors are reported without exposing the key', async () => {
  const r = await pollMeltwaterSocial(tmpDb(), { apiKey: 'secret-key', searchId: '9', accounts, fetchImpl: async () => new Response('no', { status: 401 }) });
  assert.equal(r.status, 'error');
  assert.ok(!JSON.stringify(r).includes('secret-key'));
  assert.equal((await pollMeltwaterSocial(tmpDb(), { apiKey: 'k', searchId: 'abc', accounts })).status, 'error');
});

test('document finder and mapper are tolerant of envelope shape', () => {
  assert.equal(findDocuments({ a: { b: [{ document_external_id: '1' }] } }).length, 1);
  assert.equal(mapDocument({ document_external_id: '123456789', document_authors: [{ handle: '@iyc' }] }, accounts).handle, 'IYC');
});

test('Meltwater v3 "author" object shape is understood', () => {
  const m = mapDocument({ external_id: '1860000000000000009', published_date: '2026-12-04T10:00:00Z', url: 'https://x.com/i/web/status/1860000000000000009',
    author: { handle: 'AamAadmiParty', external_id: '77' } }, accounts);
  assert.equal(m.handle, 'AamAadmiParty');
  assert.equal(m.author_external_id, '77');
  assert.equal(m.url, 'https://x.com/AamAadmiParty/status/1860000000000000009');
  assert.equal(mapDocument({ external_id: '1860000000000000010', author: { handle: 'BJP4India' } }, accounts).skip, 'other_author');
});

test('handle is recovered from the author profile URL', () => {
  const m = mapDocument({ external_id: '1860000000000000011', author: { handle: null, profile_url: 'https://twitter.com/INCIndia', external_id: '5' } }, accounts);
  assert.equal(m.handle, 'INCIndia');
  assert.equal(mapDocument({ external_id: '1860000000000000012', author: { profile_url: 'https://x.com/SomeoneElse' } }, accounts).skip, 'other_author');
});

test('numeric author ids are resolved once via X oEmbed and cached', async () => {
  const db = tmpDb();
  const now = new Date();
  const docs = [
    { external_id: '1860000000000000021', published_date: now.toISOString(), author: { external_id: '111' } },
    { external_id: '1860000000000000022', published_date: now.toISOString(), author: { external_id: '111' } },
    { external_id: '1860000000000000023', published_date: now.toISOString(), author: { external_id: '999' } },
  ];
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    if (url.includes('api.meltwater.com')) return new Response(JSON.stringify({ result: { documents: docs } }), { status: 200 });
    if (url.endsWith('/robots.txt')) return new Response('', { status: 404 });
    if (url.includes('1860000000000000021')) return new Response(JSON.stringify({ author_url: 'https://twitter.com/IYC' }), { status: 200 });
    return new Response(JSON.stringify({ author_url: 'https://twitter.com/random_user' }), { status: 200 });
  };
  const r = await pollMeltwaterSocial(db, { apiKey: 'k', searchId: '1', accounts, fetchImpl, now });
  assert.equal(r.stored, 2);
  assert.equal(r.otherAuthors, 1);
  assert.equal(r.resolvedNow, 2);
  const oembedCalls = calls.filter((u) => u.includes('oembed?')).length;
  await pollMeltwaterSocial(db, { apiKey: 'k', searchId: '1', accounts, fetchImpl, now });
  assert.equal(calls.filter((u) => u.includes('oembed?')).length, oembedCalls, 'cached authors are not looked up again');
  assert.ok(exportSocial(db, accounts).posts.every((p) => p.handle === 'IYC'));
});

test('unresolved authors are trusted only while the search returns no more authors than configured accounts', async () => {
  const now = new Date();
  const mk = (n) => Array.from({ length: n }, (_, i) => ({ external_id: `18600000000000010${10 + i}`, published_date: now.toISOString(), author: { external_id: String(500 + i) } }));
  const run = async (docs) => {
    const db = tmpDb();
    const fetchImpl = async (url) => url.endsWith('/robots.txt') ? new Response('User-agent: *\nDisallow: /', { status: 200 })
      : new Response(JSON.stringify({ result: { documents: docs } }), { status: 200 });
    return pollMeltwaterSocial(db, { apiKey: 'k', searchId: '1', accounts, fetchImpl, now });
  };
  const ok = await run(mk(3));
  assert.equal(ok.trustScope, true);
  assert.equal(ok.stored, 3);
  const wide = await run(mk(5));
  assert.equal(wide.trustScope, false);
  assert.equal(wide.stored, 0);
  // configured x_user_id maps authors to handles
  const db = tmpDb();
  const r = await pollMeltwaterSocial(db, { apiKey: 'k', searchId: '1', accounts: [{ ...accounts[0], x_user_id: '500' }, accounts[1], accounts[2]], now,
    fetchImpl: async (url) => url.endsWith('/robots.txt') ? new Response('User-agent: *\nDisallow: /') : new Response(JSON.stringify({ result: { documents: mk(1) } })) });
  assert.equal(r.stored, 1);
  assert.equal(exportSocial(db, accounts).posts[0].handle, 'INCIndia');
});

test('configured X user ids relabel previously stored posts so account filters work', async () => {
  const { backfillHandles } = await import('../src/pipeline/social-meltwater.js');
  const db = tmpDb();
  db.run("INSERT INTO social_post(platform, external_id, handle, author_external_id, posted_at, url, fetched_at) VALUES ('x','1860000000000000099',NULL,'16293020',?, 'https://x.com/i/status/1860000000000000099', ?)", new Date().toISOString(), new Date().toISOString());
  const mapped = [{ ...accounts[1], x_user_id: '16293020' }, accounts[0], accounts[2]];
  assert.equal(backfillHandles(db, mapped), 1);
  const p = exportSocial(db, mapped).posts[0];
  assert.equal(p.handle, 'IYC');
  assert.equal(p.url, 'https://x.com/IYC/status/1860000000000000099');
  assert.equal(backfillHandles(db, mapped), 0);
});
