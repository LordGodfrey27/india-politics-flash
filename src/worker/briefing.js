// Daily briefing: at/after 8 AM IST, analyse the previous IST day's coverage and publish it as a Word document.
// Counts/tables are computed deterministically; the model only writes the narrative, from that day's stories only.
import fs from 'node:fs';
import path from 'node:path';
import { buildDocx } from '../lib/docx.js';
import { logger } from '../lib/logger.js';
import { buildArchive } from './archive.js';

export const BRIEFING_HOUR_IST = 8;
const istParts = (d) => Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hour12: false }).formatToParts(d).map((p) => [p.type, p.value]));
const istDate = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(d);
export const longDate = (day) => new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(`${day}T12:00:00+05:30`));

/** The day a briefing is due for (yesterday IST once it is past 8 AM IST), else null. */
export function dueDay(now = new Date()) {
  const p = istParts(now);
  if (Number(p.hour) < BRIEFING_HOUR_IST) return null;
  return istDate(new Date(now.getTime() - 86400_000));
}

const cnt = (arr) => { const m = {}; for (const k of arr) if (k) m[k] = (m[k] || 0) + 1; return Object.entries(m).sort((a, b) => b[1] - a[1]); };
const weight = (f) => 1 + (f.related_sources?.length || 0) * 1.5 + (f.urgency === 'breaking' ? 4 : f.urgency === 'developing' ? 2 : 0) + (f.verification_status === 'official_confirmation' ? 2 : 0);

export function dayStats(flashes) {
  const LANG = { en: 'English', hi: 'Hindi', ta: 'Tamil', bn: 'Bengali', ml: 'Malayalam', te: 'Telugu', kn: 'Kannada', mr: 'Marathi', gu: 'Gujarati', pa: 'Punjabi', or: 'Odia', ur: 'Urdu' };
  return {
    stories: flashes.length,
    reports: flashes.reduce((a, f) => a + 1 + (f.related_sources?.length || 0), 0),
    sentiment: Object.fromEntries(['positive', 'neutral', 'negative'].map((k) => [k, flashes.filter((f) => (f.sentiment || 'neutral') === k).length])),
    stance: Object.fromEntries(['favourable', 'neutral', 'unfavourable', 'not_applicable'].map((k) => [k, flashes.filter((f) => f.govt_stance === k).length])),
    stance_rated: flashes.filter((f) => f.govt_stance).length,
    parties: cnt(flashes.flatMap((f) => [...new Set(f.entities?.parties || [])])).slice(0, 10),
    people: cnt(flashes.flatMap((f) => [...new Set(f.entities?.people || [])])).slice(0, 10),
    states: cnt(flashes.flatMap((f) => f.states || [])).slice(0, 10),
    ministries: cnt(flashes.flatMap((f) => f.ministries || [])).slice(0, 10),
    languages: cnt(flashes.map((f) => LANG[f.original_language] || f.original_language)).slice(0, 10),
    outlets: cnt(flashes.flatMap((f) => [f.source?.name, ...(f.related_sources || []).map((s) => s.name)])).slice(0, 10),
  };
}

const ANALYSIS_SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['executive_summary', 'top_developments', 'government_coverage', 'opposition', 'states', 'regional_press', 'what_to_watch'],
  properties: {
    executive_summary: { type: 'array', minItems: 2, maxItems: 6, items: { type: 'string', maxLength: 400 } },
    top_developments: { type: 'array', minItems: 1, maxItems: 8, items: { type: 'object', additionalProperties: false, required: ['title', 'what_happened', 'why_it_matters', 'story_ids'],
      properties: { title: { type: 'string', maxLength: 160 }, what_happened: { type: 'string', maxLength: 600 }, why_it_matters: { type: 'string', maxLength: 500 },
        watch: { type: 'string', maxLength: 300, nullable: true }, story_ids: { type: 'array', maxItems: 6, items: { type: 'integer' } } } } },
    government_coverage: { type: 'object', additionalProperties: false, required: ['summary', 'favourable_themes', 'critical_themes'],
      properties: { summary: { type: 'string', maxLength: 700 }, favourable_themes: { type: 'array', maxItems: 6, items: { type: 'string', maxLength: 240 } },
        critical_themes: { type: 'array', maxItems: 6, items: { type: 'string', maxLength: 240 } } } },
    opposition: { type: 'array', maxItems: 8, items: { type: 'object', additionalProperties: false, required: ['party', 'summary'], properties: { party: { type: 'string', maxLength: 60 }, summary: { type: 'string', maxLength: 400 } } } },
    states: { type: 'array', maxItems: 8, items: { type: 'object', additionalProperties: false, required: ['state', 'summary'], properties: { state: { type: 'string', maxLength: 60 }, summary: { type: 'string', maxLength: 400 } } } },
    regional_press: { type: 'string', maxLength: 800 },
    what_to_watch: { type: 'array', maxItems: 8, items: { type: 'string', maxLength: 300 } },
  },
};

const SYSTEM = `You are the senior analyst preparing the morning political briefing for a Union Minister's office (OSD/PMO level) in India.
You receive the previous day's Indian political news stories (numbered), each with outlets, coverage tone and briefing points. Write a crisp, neutral, analytical briefing.
Rules:
- Use ONLY the stories provided. Never invent facts, numbers, quotes or events. Attribute contested claims ("X alleged", "according to <outlet>").
- Prioritise by political significance for the Union Government: national impact, Parliament, the Centre's policies and ministers, elections, major opposition moves, states with high stakes, security.
- Be analytical, not descriptive: connect related stories, explain stakes and likely next steps the reports indicate. No recommendations of political strategy, no partisan language, no praise or attack.
- government_coverage: how yesterday's coverage reflected on the Union Government — favourable themes and critical themes, each grounded in the stories.
- opposition: up to 8 parties with notable activity; states: up to 8 states with notable political developments.
- regional_press: what Hindi and other Indian-language outlets led with versus the English press, if the input shows it.
- story_ids: the [n] numbers of the stories each development is based on.
Reply with ONLY one JSON object: {"executive_summary": string[] (3-5 bullets), "top_developments": [{"title","what_happened","why_it_matters","watch"|null,"story_ids": int[]}] (5-8), "government_coverage": {"summary","favourable_themes": string[],"critical_themes": string[]}, "opposition": [{"party","summary"}], "states": [{"state","summary"}], "regional_press": string, "what_to_watch": string[]}`;

const LANG_NAME = { en: 'English', hi: 'Hindi', ta: 'Tamil', bn: 'Bengali', ml: 'Malayalam', te: 'Telugu', kn: 'Kannada', mr: 'Marathi' };

export function rankStories(flashes, max = 140) {
  return [...flashes].sort((a, b) => weight(b) - weight(a)).slice(0, max);
}

/** Create the briefing for `day` (model analysis when possible, else a basic stats + top-stories brief). */
export async function makeBriefing(flashes, day, llm, { allowBasic = true } = {}) {
  const stats = dayStats(flashes);
  const ranked = rankStories(flashes);
  let analysis = null;
  if (llm?.available && ranked.length) {
    const user = ranked.map((f, i) => {
      const outlets = [f.source?.name, ...(f.related_sources || []).map((s) => s.name)].filter((v, j, a) => v && a.indexOf(v) === j);
      return `[${i + 1}] ${f.headline_en}\n  Outlets (${outlets.length}): ${outlets.slice(0, 6).join(', ')} | Language: ${LANG_NAME[f.original_language] || f.original_language} | Tone: ${f.sentiment || 'neutral'} | Coverage of Govt: ${f.govt_stance || 'n/a'}${f.ministries?.length ? ` | Ministry: ${f.ministries.join(', ')}` : ''}${f.states?.length ? ` | States: ${f.states.join(', ')}` : ''}\n  ${(f.key_points?.length ? f.key_points : [f.summary_en]).join(' / ')}`;
    }).join('\n');
    try {
      const { value } = await llm.structured({ purpose: 'daily_briefing', system: SYSTEM, user: `Day: ${longDate(day)} (IST)\nStories: ${flashes.length} (most significant ${ranked.length} below)\n\n${user}`, schema: ANALYSIS_SCHEMA, maxTokens: 3500, timeoutMs: 120_000, ref: `briefing:${day}` });
      analysis = value;
    } catch (e) { logger.warn('briefing analysis unavailable', { day, error: e.message }); }
  }
  if (!analysis && !allowBasic) return null;
  const pick = (ids) => (ids || []).map((n) => ranked[n - 1]).filter(Boolean).map((f) => ({ headline: f.headline_en, outlet: f.source?.name, url: f.source?.url }));
  return {
    day, generated_at: new Date().toISOString(), mode: analysis ? 'analysis' : 'basic', stats,
    analysis: analysis ? { ...analysis, top_developments: analysis.top_developments.map((d) => ({ ...d, stories: pick(d.story_ids) })) } : null,
    top_stories: ranked.slice(0, 15).map((f) => ({ headline: f.headline_en, outlet: f.source?.name, url: f.source?.url, also: f.related_sources?.length || 0,
      tone: f.sentiment || 'neutral', stance: f.govt_stance || null, points: (f.key_points || []).slice(0, 3) })),
  };
}

const STANCE = { favourable: 'Favourable', neutral: 'Neutral', unfavourable: 'Unfavourable', not_applicable: 'Centre not involved' };
const pct = (n, d) => (d ? `${Math.round((n / d) * 100)}%` : '—');

/** Word document for a briefing. */
export function briefingDocx(b) {
  const s = b.stats; const a = b.analysis;
  const blocks = [
    { title: 'Raisina Wire — Daily Political Briefing' },
    { subtitle: `${longDate(b.day)} · ${s.stories} stories from ${s.reports} reports · prepared ${new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(b.generated_at))} IST` },
  ];
  if (a) {
    blocks.push({ h1: 'Executive summary' }, ...a.executive_summary.map((x) => ({ bullet: x })));
    blocks.push({ h1: 'Top developments' });
    a.top_developments.forEach((d, i) => {
      blocks.push({ h2: `${i + 1}. ${d.title}` }, { p: d.what_happened }, { p: [{ text: 'Why it matters: ', bold: true }, d.why_it_matters] });
      if (d.watch) blocks.push({ p: [{ text: 'Watch: ', bold: true }, d.watch] });
      if (d.stories?.length) blocks.push({ small: d.stories.flatMap((st, j) => [j ? ' · ' : 'Sources: ', { text: st.outlet || 'Report', link: st.url }]) });
    });
    blocks.push({ h1: 'Coverage of the Union Government' }, { p: a.government_coverage.summary });
  } else {
    blocks.push({ small: 'Automated analysis was unavailable this morning; this edition lists the day’s most-reported stories and coverage statistics.' });
  }
  const rated = s.stance_rated;
  if (!rated) blocks.push({ small: 'Coverage-of-Govt ratings began on 5 Dec 2026; none are available for this day.' });
  else {
    if (rated < s.stories) blocks.push({ small: `Coverage-of-Govt ratings were available for ${rated} of ${s.stories} stories; shares are of rated stories.` });
    blocks.push({ table: { header: ['Coverage of Govt', 'Stories', 'Share'], widths: [4680, 2340, 2340],
      rows: ['favourable', 'neutral', 'unfavourable', 'not_applicable'].map((k) => [STANCE[k], String(s.stance[k]), pct(s.stance[k], rated)]) } });
  }
  if (a) {
    if (a.government_coverage.favourable_themes.length) blocks.push({ h3: 'Favourable themes' }, ...a.government_coverage.favourable_themes.map((x) => ({ bullet: x })));
    if (a.government_coverage.critical_themes.length) blocks.push({ h3: 'Critical themes' }, ...a.government_coverage.critical_themes.map((x) => ({ bullet: x })));
    if (a.opposition.length) blocks.push({ h1: 'Opposition' }, ...a.opposition.map((o) => ({ p: [{ text: `${o.party}: `, bold: true }, o.summary] })));
    if (a.states.length) blocks.push({ h1: 'States' }, ...a.states.map((o) => ({ p: [{ text: `${o.state}: `, bold: true }, o.summary] })));
    if (a.regional_press) blocks.push({ h1: 'Regional-language press' }, { p: a.regional_press });
    if (a.what_to_watch.length) blocks.push({ h1: 'What to watch today' }, ...a.what_to_watch.map((x) => ({ bullet: x })));
  }
  blocks.push({ h1: 'Coverage at a glance' });
  blocks.push({ table: { header: ['Tone of events', 'Stories', 'Share'], widths: [4680, 2340, 2340], rows: ['positive', 'neutral', 'negative'].map((k) => [k[0].toUpperCase() + k.slice(1), String(s.sentiment[k]), pct(s.sentiment[k], s.stories)]) } });
  const two = (title, rows) => rows.length && blocks.push({ table: { header: [title, 'Stories'], widths: [6560, 2800], rows: rows.map(([k, v]) => [k, String(v)]) } });
  two('Most-mentioned parties', s.parties); two('Most-mentioned people', s.people); two('States in the news', s.states); two('Ministries in the news', s.ministries); two('Story language', s.languages);
  blocks.push({ h1: 'Most-reported stories' });
  for (const t of b.top_stories) {
    blocks.push({ h3: t.headline });
    blocks.push({ small: [{ text: t.outlet || 'Report', link: t.url }, t.also ? ` + ${t.also} more outlet${t.also > 1 ? 's' : ''}` : '', ` · Tone: ${t.tone}`, t.stance ? ` · Coverage of Govt: ${STANCE[t.stance]}` : ''] });
    for (const p of t.points) blocks.push({ bullet: p });
  }
  blocks.push({ spacer: true }, { small: 'Prepared automatically by Raisina Wire from public reporting by Indian news outlets. Summaries and coverage ratings are machine-assisted; verify against the linked sources before relying on them.' });
  return buildDocx(blocks, { title: `Raisina Wire briefing ${b.day}` });
}

/**
 * Generate the due briefing if missing (retries analysis until noon IST, then settles for a basic edition),
 * then write site/briefing/{index.json, DAY.json, DAY.docx}. Missing days are restored from the published site.
 */
export async function runBriefing(db, llm, siteDir, { now = new Date(), seedUrl = process.env.ARCHIVE_SEED_URL, fetchImpl = fetch } = {}) {
  let generated = null;
  const day = dueDay(now);
  const existing = day ? db.get('SELECT mode FROM daily_briefing WHERE day = ?', day) : null;
  // A basic edition (model unavailable) is upgraded to the full analysis when the model is back — at most hourly.
  if (existing?.mode === 'basic' && llm?.available) {
    const last = db.get("SELECT v FROM meta WHERE k = 'briefing_retry_at'");
    if (!last || now.getTime() - Date.parse(last.v) > 55 * 60_000) {
      db.run("INSERT OR REPLACE INTO meta(k, v) VALUES ('briefing_retry_at', ?)", now.toISOString());
      const flashes = buildArchive(db, { days: 3, now: now.getTime() }).byDay.get(day) || [];
      const b = flashes.length ? await makeBriefing(flashes, day, llm, { allowBasic: false }) : null;
      if (b) { db.run('INSERT OR REPLACE INTO daily_briefing(day, created_at, mode, json) VALUES (?,?,?,?)', day, b.generated_at, b.mode, JSON.stringify(b)); generated = { day, mode: 'analysis (upgraded)' }; }
    }
  }
  if (day && !existing) {
    const flashes = buildArchive(db, { days: 3, now: now.getTime() }).byDay.get(day) || [];
    if (flashes.length) {
      const late = Number(istParts(now).hour) >= 12;
      const b = await makeBriefing(flashes, day, llm, { allowBasic: late || !llm?.available });
      if (b) { db.run('INSERT OR REPLACE INTO daily_briefing(day, created_at, mode, json) VALUES (?,?,?,?)', day, b.generated_at, b.mode, JSON.stringify(b)); generated = { day, mode: b.mode }; }
    }
  }
  if (!siteDir) return { generated };
  const dir = path.join(siteDir, 'briefing');
  fs.mkdirSync(dir, { recursive: true });
  const index = {};
  const oldest = istDate(new Date(now.getTime() - 90 * 86400_000));
  for (const r of db.all('SELECT day, json FROM daily_briefing WHERE day >= ? ORDER BY day DESC', oldest)) {
    const b = JSON.parse(r.json);
    fs.writeFileSync(path.join(dir, `${r.day}.json`), r.json);
    fs.writeFileSync(path.join(dir, `${r.day}.docx`), briefingDocx(b));
    index[r.day] = { mode: b.mode, stories: b.stats.stories };
  }
  if (seedUrl) {
    try {
      const base = seedUrl.replace(/\/?$/, '/');
      const res = await fetchImpl(`${base}briefing/index.json?t=${Date.now()}`, { cache: 'no-store' });
      if (res.ok) for (const d of Object.keys((await res.json()).days || {})) {
        if (index[d] || d < oldest || !/^\d{4}-\d{2}-\d{2}$/.test(d)) continue;
        const jr = await fetchImpl(`${base}briefing/${d}.json`);
        if (!jr.ok) continue;
        const b = await jr.json();
        if (b?.day !== d || !b.stats) continue;
        db.run('INSERT OR IGNORE INTO daily_briefing(day, created_at, mode, json) VALUES (?,?,?,?)', d, b.generated_at || new Date().toISOString(), b.mode || 'basic', JSON.stringify(b));
        fs.writeFileSync(path.join(dir, `${d}.json`), JSON.stringify(b));
        fs.writeFileSync(path.join(dir, `${d}.docx`), briefingDocx(b));
        index[d] = { mode: b.mode, stories: b.stats.stories };
      }
    } catch (e) { logger.warn('briefing seed skipped', { error: e.message }); }
  }
  const sorted = Object.fromEntries(Object.entries(index).sort(([x], [y]) => (x < y ? 1 : -1)));
  fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify({ generated_at: new Date().toISOString(), ready_hour_ist: BRIEFING_HOUR_IST, days: sorted }));
  return { generated, available: Object.keys(sorted).length };
}
