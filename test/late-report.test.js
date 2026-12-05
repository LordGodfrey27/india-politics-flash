import test from 'node:test';
import assert from 'node:assert/strict';
import { openDb, migrate } from '../src/db/index.js';
import { lateCandidates, matchLateReport, headlineMatch, assignEvent } from '../src/pipeline/cluster.js';

function setup() {
  const db = openDb(':memory:', 'test'); migrate(db);
  const at = new Date(Date.now() - 6 * 3600_000).toISOString();
  const ev = (key, tokens, ents, headline) => {
    const id = Number(db.run("INSERT INTO news_event(event_key, first_seen_at, last_article_at, match_tokens, entities_json, created_at, updated_at) VALUES (?,?,?,?,?,?,?)",
      key, at, at, JSON.stringify(tokens), JSON.stringify(ents), at, at).lastInsertRowid);
    db.run(`INSERT INTO flash(event_id, event_key, status, current_revision, payload_json, verification_status, urgency, sentiment, language, topics, states, parties, sources, search_text, sort_at, updated_at, seq, is_demo)
      VALUES (?, ?, 'published', 1, ?, 'single_source', 'routine', 'neutral', 'en', '', '', '', '', '', ?, ?, 1, 0)`, id, key,
      JSON.stringify({ headline_en: headline, summary_en: 'S', published_at: at }), at, at);
    return id;
  };
  const kolam = ev('k', ['bjp', 'women', 'kolams', 'thank', 'modi'], ['narendra modi', 'bjp', 'tamil nadu'], "BJP urges women to draw 'Thank You Modi' kolams for PM's Tamil Nadu visit");
  ev('x', ['budget', 'session', 'parliament'], ['nirmala sitharaman'], 'Budget session dates announced');
  return { db, kolam };
}
const article = { id: 1, published_at: new Date().toISOString(), is_demo: 0 };
const enr = { headline_en: 'Prime Minister Modi to visit Tamil Nadu for temple prayers and public meeting', summary_en: 'Visit on 6 December.',
  entities: { people: ['Narendra Modi'], parties: ['BJP'], organizations: [], locations: ['Tamil Nadu'] } };

test('a differently-worded later report of a recent story is matched by the model and joins it', async () => {
  const { db, kolam } = setup();
  assert.equal(headlineMatch(db, article, enr), false, 'headline words alone do not match');
  const cands = lateCandidates(db, article, enr);
  assert.equal(cands[0].id, kolam, 'shared people/places rank the earlier story first');
  assert.equal(cands.length, 1, 'unrelated stories are not shown to the model');
  let seen = '';
  const llm = { available: true, structured: async ({ user }) => { seen = user; return { value: { match: 1 } }; } };
  const id = await matchLateReport(db, article, enr, llm);
  assert.equal(id, kolam);
  assert.match(seen, /Thank You Modi/);
  db.run("INSERT INTO feed_source(id, name, url, host, publisher, language, beat, tier, source_type, poll_interval_minutes, catalog_enabled, verification_state, created_at, updated_at) VALUES ('f','F','https://a.in/r','a.in','a.in','en','b','high','publisher_rss',5,1,'ok','x','x')");
  const aid = Number(db.run("INSERT INTO raw_article(feed_id, publisher, guid, url, url_canonical, title, language, fetched_at, title_hash) VALUES ('f','a.in','g','https://a.in/1','https://a.in/1','T','en',?, 'h')", new Date().toISOString()).lastInsertRowid);
  const r = assignEvent(db, { ...article, id: aid, publisher: 'a.in', title: 'T' }, enr, { forceEventId: id });
  assert.equal(r.eventId, kolam); assert.equal(r.late, true);
});

test('the model saying "different story" keeps it separate', async () => {
  const { db } = setup();
  const llm = { available: true, structured: async () => ({ value: { match: null } }) };
  assert.equal(await matchLateReport(db, article, enr, llm), null);
});
