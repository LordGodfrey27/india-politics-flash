// Timestamp normalization. All storage is UTC ISO-8601; display defaults to Asia/Kolkata.

const ZONES = {
  IST: '+0530', // India Standard Time (catalog context: India; never Irish/Israel time)
  GMT: '+0000', UT: '+0000', UTC: '+0000', Z: '+0000',
  EST: '-0500', EDT: '-0400', CST: '-0600', CDT: '-0500', MST: '-0700', MDT: '-0600', PST: '-0800', PDT: '-0700',
  BST: '+0100', CET: '+0100', CEST: '+0200',
};

/** @returns {Date|null} */
export function parseFeedDate(raw) {
  if (!raw || typeof raw !== 'string') return null;
  let s = raw.trim().replace(/\s+/g, ' ');
  // Replace trailing named zone (e.g. "IST") with numeric offset
  s = s.replace(/\s([A-Z]{1,4})$/, (m, z) => (ZONES[z] ? ' ' + ZONES[z] : m));
  // "+05:30" style offsets inside RFC-822 strings
  let d = new Date(s);
  if (Number.isNaN(d.getTime())) {
    // ISO without zone -> treat as IST (Indian publishers commonly omit it), recorded via caller flag
    const iso = s.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}(:\d{2})?)$/);
    if (iso) d = new Date(`${iso[1]}T${iso[2]}${iso[3] ? '' : ':00'}+05:30`);
  }
  if (Number.isNaN(d.getTime())) return null;
  const y = d.getUTCFullYear();
  if (y < 1995 || y > 2100) return null;
  return d;
}

/**
 * Normalize a publisher timestamp relative to fetch time.
 * Future-dated items (seen in real feeds) are clamped to fetch time and flagged.
 */
export function normalizePublished(raw, fetchedAt = new Date(), toleranceMin = 10) {
  const d = parseFeedDate(raw);
  if (!d) return { publishedAt: null, flags: ['published_at_unknown'] };
  if (d.getTime() > fetchedAt.getTime() + toleranceMin * 60_000) {
    return { publishedAt: fetchedAt.toISOString(), flags: ['publisher_timestamp_in_future'], original: d.toISOString() };
  }
  return { publishedAt: d.toISOString(), flags: [] };
}

export function formatIST(iso, opts = {}) {
  if (!iso) return 'unknown';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'unknown';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit', hour12: false, ...opts,
  }).format(d) + ' IST';
}

export const nowIso = () => new Date().toISOString();
export const minutesAgo = (iso, now = Date.now()) => (iso ? (now - new Date(iso).getTime()) / 60000 : Infinity);
