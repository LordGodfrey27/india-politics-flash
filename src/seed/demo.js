// Seed clearly-labelled FICTIONAL demo data so the UI can be exercised before live feeds arrive.
// Every demo item: is_demo=1, "[DEMO]" prefix, fictional names, example.org links. Remove with --clear.
// Usage: npm run seed:demo  |  npm run seed:clear-demo
import { openDb } from '../db/index.js';
import { config } from '../lib/env.js';
import { assignEvent } from '../pipeline/cluster.js';
import { buildFlash } from '../pipeline/flash.js';
import { sha256, normalizeText } from '../lib/text.js';

const DEMO_FEEDS = [
  { id: 'demo-alpha', name: 'DEMO Alpha Gazette (fictional)', host: 'alpha.example.org', publisher: 'alpha.example.org', language: 'en', tier: 'high' },
  { id: 'demo-beta', name: 'DEMO Beta Samachar (fictional)', host: 'beta.example.org', publisher: 'beta.example.org', language: 'hi', tier: 'medium' },
  { id: 'demo-gamma', name: 'DEMO Gamma Times (fictional)', host: 'gamma.example.org', publisher: 'gamma.example.org', language: 'en', tier: 'high' },
  { id: 'demo-delta', name: 'DEMO Delta Seithigal (fictional)', host: 'delta.example.org', publisher: 'delta.example.org', language: 'ta', tier: 'medium' },
];

const base = (o) => ({
  politics_relevance: 0.9, entities: { people: [], parties: [], organizations: [], locations: [] }, states: ['Demo State'],
  topics: ['state_politics'], urgency: 'routine', event_at: null, claim_type: 'reported_fact',
  sensitivity: { election_result: false, unrest: false, national_security: false, communal: false, legal: false, defamation_risk: false },
  wire_agency: null, sentiment: 'neutral', ...o,
});

// Each scenario: articles that should cluster into one event.
const SCENARIOS = [
  { name: 'corroborated cross-language', articles: [
    { feed: 'demo-alpha', minsAgo: 50, title: '[DEMO] Fictional Demo State assembly passes Model Water Sharing Bill',
      enr: base({ headline_en: '[DEMO] Demo State assembly passes fictional Model Water Sharing Bill', summary_en: 'According to the fictional Alpha Gazette, the Demo State assembly passed the Model Water Sharing Bill after a day-long debate. This is sample text, not real news.', why_it_matters: 'Demonstrates how a corroborated legislative flash is displayed.', sentiment: 'positive', topics: ['state_politics', 'parliament_government'], entities: { people: [], parties: ['Demo Party A'], organizations: ['Demo State Assembly'], locations: ['Demo City'] } }) },
    { feed: 'demo-beta', minsAgo: 35, title: '[डेमो] काल्पनिक डेमो राज्य विधानसभा ने मॉडल जल बंटवारा विधेयक पारित किया',
      enr: base({ headline_en: '[DEMO] Demo State assembly passes fictional Model Water Sharing Bill', summary_en: 'The fictional Beta Samachar also reports the bill was passed by the Demo State assembly. Sample text only.', why_it_matters: 'Shows cross-language clustering of a Hindi report.', topics: ['state_politics'], entities: { people: [], parties: ['Demo Party A'], organizations: ['Demo State Assembly'], locations: [] } }) },
  ] },
  { name: 'single source', articles: [
    { feed: 'demo-gamma', minsAgo: 95, title: '[DEMO] Fictional Demo Party B names new state unit chief',
      enr: base({ headline_en: '[DEMO] Demo Party B names new state unit chief, says party statement', summary_en: 'Demo Party B announced a new chief for its Demo State unit, according to a party statement reported by the fictional Gamma Times. Sample text only.', why_it_matters: 'Example of a single-source, unverified organisational update.', topics: ['parties_leaders'], claim_type: 'statement', entities: { people: ['Demo Person One'], parties: ['Demo Party B'], organizations: [], locations: [] } }) },
  ] },
  { name: 'wire copy is not corroboration', articles: [
    { feed: 'demo-alpha', minsAgo: 130, title: '[DEMO] Election body schedules fictional bypoll in Demo Constituency (PTI)', author: 'PTI',
      enr: base({ headline_en: '[DEMO] Election body schedules fictional bypoll in Demo Constituency', summary_en: 'A fictional election body scheduled a bypoll for Demo Constituency, according to a wire report carried by two demo outlets. Sample text only.', why_it_matters: 'Shows that two outlets carrying the same wire copy count as one source.', topics: ['elections'], wire_agency: 'PTI', entities: { people: [], parties: [], organizations: ['Demo Election Body'], locations: ['Demo Constituency'] } }) },
    { feed: 'demo-gamma', minsAgo: 125, title: '[DEMO] Election body schedules fictional bypoll in Demo Constituency', author: 'PTI',
      enr: base({ headline_en: '[DEMO] Election body schedules fictional bypoll in Demo Constituency', summary_en: 'Wire copy of the same fictional bypoll announcement.', why_it_matters: 'Wire copy example.', topics: ['elections'], wire_agency: 'PTI', entities: { people: [], parties: [], organizations: ['Demo Election Body'], locations: ['Demo Constituency'] } }) },
  ] },
  { name: 'high-stakes single source', articles: [
    { feed: 'demo-delta', minsAgo: 20, title: '[டெமோ] கற்பனை டெமோ நகரில் போராட்டம்: பதற்றம்',
      enr: base({ headline_en: '[DEMO] Protest reported in fictional Demo Town; tension claimed by one outlet', summary_en: 'A single fictional Tamil-language outlet reports a protest and tension in Demo Town. No other source has reported it. Sample text only.', why_it_matters: 'Example of a high-stakes claim shown prominently as unverified.', sentiment: 'negative', topics: ['protests'], urgency: 'developing', sensitivity: { election_result: false, unrest: true, national_security: false, communal: false, legal: false, defamation_risk: false }, entities: { people: [], parties: [], organizations: [], locations: ['Demo Town'] } }) },
  ] },
  { name: 'breaking corroborated', articles: [
    { feed: 'demo-gamma', minsAgo: 12, title: 'BREAKING [DEMO] Fictional Union Demo Ministry announces coalition talks',
      enr: base({ headline_en: '[DEMO] Fictional coalition talks announced between Demo Party A and Demo Party C', summary_en: 'Leaders of the fictional Demo Party A and Demo Party C said they had begun coalition talks, according to the Gamma Times. Sample text only.', why_it_matters: 'Example of a breaking flash corroborated by independent outlets.', topics: ['parties_leaders', 'parliament_government'], urgency: 'breaking', states: [], claim_type: 'statement', entities: { people: [], parties: ['Demo Party A', 'Demo Party C'], organizations: [], locations: ['Demo Capital'] } }) },
    { feed: 'demo-alpha', minsAgo: 8, title: '[DEMO] Demo Party A, Demo Party C open coalition talks',
      enr: base({ headline_en: '[DEMO] Fictional coalition talks announced between Demo Party A and Demo Party C', summary_en: 'Alpha Gazette independently reports the start of coalition talks. Sample text only.', why_it_matters: 'Independent corroboration example.', topics: ['parties_leaders'], urgency: 'breaking', states: [], claim_type: 'statement', entities: { people: [], parties: ['Demo Party A', 'Demo Party C'], organizations: [], locations: [] } }) },
  ] },
];

export function clearDemo(db) {
  db.tx(() => {
    const flashIds = db.all('SELECT id FROM flash WHERE is_demo = 1').map((r) => r.id);
    for (const id of flashIds) {
      db.run('DELETE FROM review_task WHERE flash_id = ?', id);
      db.run('DELETE FROM flash_revision WHERE flash_id = ?', id);
    }
    db.run('DELETE FROM flash WHERE is_demo = 1');
    db.run('DELETE FROM event_source WHERE article_id IN (SELECT id FROM raw_article WHERE is_demo = 1)');
    db.run('DELETE FROM claim_evidence WHERE event_id IN (SELECT id FROM news_event WHERE is_demo = 1)');
    db.run('DELETE FROM raw_article WHERE is_demo = 1');
    db.run('DELETE FROM news_event WHERE is_demo = 1');
    db.run("DELETE FROM feed_source WHERE id LIKE 'demo-%'");
  });
}

export async function seedDemo(db) {
  clearDemo(db);
  const now = new Date();
  db.tx(() => {
    for (const f of DEMO_FEEDS) {
      db.run(`INSERT INTO feed_source(id, name, url, host, publisher, language, beat, tier, source_type, poll_interval_minutes, catalog_enabled,
          admin_enabled, is_fallback, verification_state, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      f.id, f.name, `https://${f.host}/feed.xml`, f.host, f.publisher, f.language, 'politics', f.tier, 'demo_fixture', 60, 0, 0, 0, 'demo', now.toISOString(), now.toISOString());
    }
  });
  let count = 0;
  for (const sc of SCENARIOS) {
    let eventId;
    for (const a of sc.articles) {
      const feed = DEMO_FEEDS.find((f) => f.id === a.feed);
      const pub = new Date(now.getTime() - a.minsAgo * 60_000).toISOString();
      const url = `https://${feed.host}/demo/${sha256(a.title).slice(0, 10)}`;
      const id = Number(db.run(`INSERT INTO raw_article(feed_id, publisher, guid, url, url_canonical, title, description, language, author, published_at,
          fetched_at, title_hash, enrich_status, enrichment_json, relevance, is_demo) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1)`,
      feed.id, feed.publisher, url, url, url, a.title, 'Fictional demo teaser.', feed.language, a.author || null, pub, now.toISOString(),
      sha256(normalizeText(a.title)), 'done', JSON.stringify(a.enr), a.enr.politics_relevance).lastInsertRowid);
      const art = db.get('SELECT * FROM raw_article WHERE id = ?', id);
      ({ eventId } = assignEvent(db, art, a.enr));
    }
    await buildFlash(db, eventId, { cfg: config, reason: 'demo_seed', actor: 'seed' });
    count++;
  }
  return count;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const db = openDb(config.databasePath, 'seed');
  if (process.argv.includes('--clear')) { clearDemo(db); console.log('Demo data removed.'); }
  else console.log(`Seeded ${await seedDemo(db)} DEMO events (fictional; labelled DEMO in the UI). Remove with: npm run seed:clear-demo`);
  db.close();
}
