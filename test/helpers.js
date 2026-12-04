import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Db, migrate } from '../src/db/index.js';
import { getConfig } from '../src/lib/env.js';
import { createLlm } from '../src/pipeline/llm.js';

process.env.LOG_SILENT = '1';

export function tmpDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ipf-test-'));
  const db = new Db(path.join(dir, 'test.sqlite'));
  migrate(db);
  return db;
}

export function testConfig(over = {}) {
  return { ...getConfig(), sessionSecret: 'x'.repeat(48), llmApiKey: '', staleAfterMinutes: 30, workerHeartbeatMaxAgeSeconds: 90,
    publicBaseUrl: 'http://localhost', apiRateLimitPerMinute: 10_000, loginRateLimitPerMinute: 100, ...over };
}

export const POLICY = {
  request_timeout_seconds: 2, max_attempts_per_poll: 3, new_item_max_age_hours: 48, admin_alert_after_consecutive_failures: 3,
};

let n = 0;
export function insertFeed(db, over = {}) {
  n++;
  const f = {
    id: `feed-${n}`, name: `Feed ${n}`, url: `https://pub${n}.example.com/rss.xml`, host: `pub${n}.example.com`, publisher: `pub${n}.example.com`,
    language: 'en', beat: 'politics', tier: 'high', source_type: 'publisher_rss', poll_interval_minutes: 10, catalog_enabled: 1, ...over,
  };
  const now = new Date().toISOString();
  db.run(`INSERT INTO feed_source(id, name, url, host, publisher, language, beat, tier, source_type, poll_interval_minutes, catalog_enabled,
      verification_state, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  f.id, f.name, f.url, f.host, f.publisher, f.language, f.beat, f.tier, f.source_type, f.poll_interval_minutes, f.catalog_enabled,
  'candidate_verify_on_deploy', now, now);
  return f;
}

export const publicLookup = async () => [{ address: '93.184.216.34', family: 4 }];

export function rss(items, { channelTitle = 'Test feed' } = {}) {
  return `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/"><channel><title>${channelTitle}</title>${items.map((i) => `
  <item><title><![CDATA[${i.title}]]></title><link>${i.link}</link><guid>${i.guid || i.link}</guid>
  ${i.pubDate ? `<pubDate>${i.pubDate}</pubDate>` : ''}${i.description ? `<description><![CDATA[${i.description}]]></description>` : ''}${i.author ? `<dc:creator>${i.author}</dc:creator>` : ''}</item>`).join('')}
  </channel></rss>`;
}

export const rfc822 = (d) => d.toUTCString().replace('GMT', '+0000');

/** Build a mock fetch from a map url -> handler(opts) returning {status, body, headers}. Records calls. */
export function mockFetch(routes) {
  const calls = [];
  const fn = async (url, opts = {}) => {
    calls.push({ url, headers: opts.headers || {} });
    let route = routes[url];
    if (!route && url.endsWith('/robots.txt')) route = { status: 404, body: '' }; // default: no robots restrictions
    if (!route) throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } });
    const r = typeof route === 'function' ? await route(opts, calls.filter((c) => c.url === url).length) : route;
    if (r.throw) throw r.throw;
    return new Response(r.status === 304 ? null : (r.body ?? ''), { status: r.status || 200, headers: r.headers || { 'content-type': 'application/rss+xml' } });
  };
  fn.calls = calls;
  return fn;
}

/** Mock LLM transport producing deterministic enrichment keyed on substrings of the headline. */
export function mockLlm(db, cfg, table, { invalidFirst = false, fail = false } = {}) {
  let calls = 0;
  const transport = async ({ system, user }) => {
    calls++;
    if (fail) throw new Error('boom');
    if (invalidFirst && calls === 1) return { text: '{"not":"valid"}', inputTokens: 100, outputTokens: 10 };
    if (system.includes('several news reports')) {
      return { text: JSON.stringify({ headline_en: 'Combined headline for event', summary_en: 'Several outlets report the development; details are attributed to them.',
        why_it_matters: 'Multiple outlets are reporting this.', conflicting_claims: !!table.__conflict, conflict_note: table.__conflict ? 'Outlets differ on the vote count.' : null }),
      inputTokens: 300, outputTokens: 80 };
    }
    const key = Object.keys(table).find((k) => !k.startsWith('__') && user.includes(k));
    const e = table[key] || { headline_en: 'Unrelated item headline', politics_relevance: 0.05 };
    return { text: '```json\n' + JSON.stringify({
      politics_relevance: 0.9, summary_en: 'A short attributed summary of the report.', entities: { people: [], parties: [], organizations: [], locations: [] },
      states: [], topics: ['state_politics'], urgency: 'routine', event_at: null, why_it_matters: 'It affects state politics.', claim_type: 'reported_fact',
      sensitivity: { election_result: false, unrest: false, national_security: false, communal: false, legal: false, defamation_risk: false },
      wire_agency: null, sentiment: 'neutral', ...e }) + '\n```', inputTokens: 400, outputTokens: 150 };
  };
  const llm = createLlm(db, { ...cfg, llmApiKey: 'test' }, transport);
  llm.callCount = () => calls;
  return llm;
}
