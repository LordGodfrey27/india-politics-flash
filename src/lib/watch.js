// Watchlist matching shared by alerts and the site export. Terms match case-insensitively on whole words
// (for Latin-script terms) against headline, summary, briefing points, original headline, entities, states and ministries.
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export function compileTerms(terms) {
  return (terms || []).map((t) => String(t).trim()).filter((t) => t.length >= 2).map((t) => ({
    term: t, re: /^[\x20-\x7e]+$/.test(t) ? new RegExp(`(^|[^a-z0-9])${escRe(t.toLowerCase())}($|[^a-z0-9])`, 'i') : null, low: t.toLowerCase(),
  }));
}
export function matchWatch(f, compiled) {
  const text = [f.headline_en, f.summary_en, f.original_headline, ...(f.key_points || []), ...(f.ministries || []), ...(f.states || []),
    ...Object.values(f.entities || {}).flat()].join(' \n ');
  const low = text.toLowerCase();
  return compiled.filter((c) => (c.re ? c.re.test(text) : low.includes(c.low))).map((c) => c.term);
}
