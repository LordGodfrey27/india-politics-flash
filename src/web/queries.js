// Public read queries with validated filters.
import { TOPICS, URGENCY, VERIFICATION, SENTIMENT } from '../lib/schema.js';

export const SECTIONS = {
  live: {}, breaking: { urgency: ['breaking', 'developing'] }, elections: { topic: 'elections' },
  parliament: { topic: 'parliament_government' }, parties: { topic: 'parties_leaders' }, states: { topic: 'state_politics' },
  courts: { topic: 'courts_institutions' }, protests: { topic: 'protests' }, international: { topic: 'international' },
};

const LANGS = ['en', 'hi', 'ta', 'bn'];
const likeEscape = (s) => s.replace(/[\\%_]/g, (c) => `\\${c}`);
const istDayStart = (d) => new Date(`${d}T00:00:00+05:30`).toISOString();
const istDayEnd = (d) => new Date(`${d}T23:59:59.999+05:30`).toISOString();

/** Parse + validate query params. Unknown/invalid values become errors (400), never raw SQL. */
export function parseFlashQuery(params) {
  const errors = [];
  const q = {};
  const get = (k) => { const v = params.get(k); return v === null || v === '' ? null : v; };
  q.section = get('section') || 'live';
  if (!SECTIONS[q.section]) errors.push('section');
  q.q = get('q'); if (q.q && q.q.length > 100) errors.push('q');
  for (const k of ['from', 'to']) { q[k] = get(k); if (q[k] && !/^\d{4}-\d{2}-\d{2}$/.test(q[k])) errors.push(k); }
  q.state = get('state'); if (q.state && q.state.length > 60) errors.push('state');
  q.party = get('party'); if (q.party && q.party.length > 40) errors.push('party');
  q.topic = get('topic'); if (q.topic && !TOPICS.includes(q.topic)) errors.push('topic');
  q.source = get('source'); if (q.source && !/^[a-z0-9-]{2,60}$/.test(q.source)) errors.push('source');
  q.language = get('language'); if (q.language && !LANGS.includes(q.language)) errors.push('language');
  q.verification = get('verification'); if (q.verification && !VERIFICATION.includes(q.verification)) errors.push('verification');
  q.urgency = get('urgency'); if (q.urgency && !URGENCY.includes(q.urgency)) errors.push('urgency');
  q.sentiment = get('sentiment'); if (q.sentiment && !SENTIMENT.includes(q.sentiment)) errors.push('sentiment');
  // keywords=a,b,c -> stories matching ANY tracked keyword
  q.keywords = (get('keywords') || '').split(',').map((k) => k.trim().toLowerCase()).filter(Boolean);
  if (q.keywords.length > 20 || q.keywords.some((k) => k.length > 60)) errors.push('keywords');
  q.demo = get('demo') || 'include'; if (!['include', 'exclude', 'only'].includes(q.demo)) errors.push('demo');
  q.limit = Math.min(100, Math.max(1, Number(get('limit') || 40) || 40));
  q.before = get('before'); if (q.before && !/^[0-9T:.\-Z]+\|\d+$/.test(q.before)) errors.push('before');
  return { q, errors };
}

function where(q) {
  const w = ["f.status = 'published'"], p = [];
  const sec = SECTIONS[q.section] || {};
  if (sec.urgency) { w.push(`f.urgency IN (${sec.urgency.map(() => '?').join(',')})`); p.push(...sec.urgency); }
  if (sec.topic) { w.push("f.topics LIKE ? ESCAPE '\\'"); p.push(`%|${sec.topic}|%`); }
  if (q.q) { w.push("f.search_text LIKE ? ESCAPE '\\'"); p.push(`%${likeEscape(q.q.toLowerCase())}%`); }
  if (q.from) { w.push('f.sort_at >= ?'); p.push(istDayStart(q.from)); }
  if (q.to) { w.push('f.sort_at <= ?'); p.push(istDayEnd(q.to)); }
  if (q.state) { w.push("f.states LIKE ? ESCAPE '\\'"); p.push(`%|${likeEscape(q.state)}|%`); }
  if (q.party) { w.push("lower(f.parties) LIKE ? ESCAPE '\\'"); p.push(`%|${likeEscape(q.party.toLowerCase())}|%`); }
  if (q.topic) { w.push("f.topics LIKE ? ESCAPE '\\'"); p.push(`%|${q.topic}|%`); }
  if (q.source) { w.push("f.sources LIKE ? ESCAPE '\\'"); p.push(`%|${likeEscape(q.source)}|%`); }
  if (q.language) { w.push('f.language = ?'); p.push(q.language); }
  if (q.verification) { w.push('f.verification_status = ?'); p.push(q.verification); }
  if (q.urgency) { w.push('f.urgency = ?'); p.push(q.urgency); }
  if (q.sentiment) { w.push('f.sentiment = ?'); p.push(q.sentiment); }
  if (q.keywords?.length) {
    w.push(`(${q.keywords.map(() => "f.search_text LIKE ? ESCAPE '\\'").join(' OR ')})`);
    p.push(...q.keywords.map((k) => `%${likeEscape(k)}%`));
  }
  if (q.demo === 'exclude') w.push('f.is_demo = 0');
  if (q.demo === 'only') w.push('f.is_demo = 1');
  return { w, p };
}

export function listFlashes(db, q) {
  const { w, p } = where(q);
  if (q.before) {
    const [t, id] = q.before.split('|');
    w.push('(f.sort_at < ? OR (f.sort_at = ? AND f.id < ?))'); p.push(t, t, Number(id));
  }
  const rows = db.all(`SELECT f.id, f.sort_at, f.payload_json FROM flash f WHERE ${w.join(' AND ')} ORDER BY f.sort_at DESC, f.id DESC LIMIT ?`, ...p, q.limit + 1);
  const more = rows.length > q.limit;
  const page = rows.slice(0, q.limit);
  return {
    flashes: page.map((r) => JSON.parse(r.payload_json)),
    next_cursor: more ? `${page[page.length - 1].sort_at}|${page[page.length - 1].id}` : null,
  };
}

export function facets(db, q) {
  const { w, p } = where({ ...q, topic: null, state: null, party: null, source: null, language: null, verification: null, sentiment: null });
  const rows = db.all(`SELECT f.payload_json FROM flash f WHERE ${w.join(' AND ')} ORDER BY f.sort_at DESC LIMIT 5000`, ...p);
  const c = { topics: {}, states: {}, parties: {}, sources: {}, languages: {}, verification: {}, sentiment: {} };
  const inc = (o, k) => { if (k) o[k] = (o[k] || 0) + 1; };
  for (const r of rows) {
    const f = JSON.parse(r.payload_json);
    f.topics.forEach((t) => inc(c.topics, t));
    f.states.forEach((s) => inc(c.states, s));
    f.entities.parties.forEach((s) => inc(c.parties, s));
    [f.source, ...f.related_sources].forEach((s) => inc(c.sources, s.id));
    inc(c.languages, f.original_language);
    inc(c.verification, f.verification_status);
    inc(c.sentiment, f.sentiment || 'neutral');
  }
  return c;
}

export function flashDetail(db, key, { includeHeld = false } = {}) {
  const f = db.get('SELECT * FROM flash WHERE event_key = ?', key);
  if (!f || (!includeHeld && f.status !== 'published' && f.status !== 'retracted')) return null;
  const revisions = db.all('SELECT revision, reason, actor, model, created_at, payload_json FROM flash_revision WHERE flash_id = ? ORDER BY revision DESC', f.id)
    .map((r) => {
      const p = JSON.parse(r.payload_json);
      return { revision: r.revision, reason: r.reason, actor: r.actor.startsWith('user:') ? 'editor' : r.actor, model: r.model, created_at: r.created_at,
        headline_en: p.headline_en, verification_status: p.verification_status, status: p.status };
    });
  const payload = JSON.parse(f.payload_json);
  // Retracted content is not re-served publicly (it may be the reason for retraction); only the notice and history metadata.
  if (f.status === 'retracted' && !includeHeld) {
    return { flash: { event_key: payload.event_key, status: 'retracted' }, revisions: revisions.map(({ headline_en, ...r }) => r) };
  }
  return { flash: payload, revisions };
}

export function changesSince(db, seq, limit = 100) {
  return db.all('SELECT seq, status, payload_json FROM flash WHERE seq > ? ORDER BY seq LIMIT ?', seq, limit)
    .map((r) => ({ seq: r.seq, status: r.status, flash: r.status === 'published' ? JSON.parse(r.payload_json) : { event_key: JSON.parse(r.payload_json).event_key, status: r.status } }));
}
