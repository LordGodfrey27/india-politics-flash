import crypto from 'node:crypto';
import { decodeEntities } from './xml.js';

export const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

/** Convert any HTML fragment to plain text. Output is always treated as text, never rendered as HTML. */
export function stripHtml(html) {
  if (!html) return '';
  let s = String(html)
    .replace(/<(script|style|iframe|object|embed|noscript)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/(p|div|li|h[1-6])>/gi, ' ')
    .replace(/<[^>]*>/g, ' ');
  s = decodeEntities(s);
  return s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim();
}

export function truncate(s, max) {
  if (!s) return '';
  if (s.length <= max) return s;
  const cut = s.slice(0, max);
  const sp = cut.lastIndexOf(' ');
  return (sp > max * 0.6 ? cut.slice(0, sp) : cut) + '…';
}

const TRACKING = /^(utm_|fbclid|gclid|mc_|ref$|ref_src|cmpid|ito|src$|from$)/i;
/** Canonicalize a URL for dedupe: lowercase host, drop tracking params, fragment and trailing slash. */
export function canonicalUrl(u) {
  try {
    const url = new URL(u);
    url.hash = '';
    url.hostname = url.hostname.toLowerCase().replace(/^www\./, '');
    for (const k of [...url.searchParams.keys()]) if (TRACKING.test(k)) url.searchParams.delete(k);
    let out = url.toString();
    if (out.endsWith('/') && url.pathname !== '/') out = out.slice(0, -1);
    return out.replace(/^http:/, 'https:');
  } catch {
    return String(u || '').trim();
  }
}

export function isSafeHttpUrl(u) {
  try {
    const url = new URL(u);
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch { return false; }
}

const STOP = new Set(('a an the of to in on for and or but with at by from as is are was were be been has have had it its this that ' +
  'after over into about amid says said say will would can could may might not no new news live update updates latest india indian ' +
  'today report reports reported his her their they he she we you who what when where why how than more most also').split(' '));

export function normalizeText(s) {
  return String(s || '').normalize('NFKC').toLowerCase()
    .replace(/[‘’'`]/g, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ').trim();
}

export function tokens(s) {
  return normalizeText(s).split(' ').filter((t) => t.length > 1 && !STOP.has(t));
}

export function jaccard(a, b) {
  const A = a instanceof Set ? a : new Set(a);
  const B = b instanceof Set ? b : new Set(b);
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const x of A) if (B.has(x)) inter++;
  return inter / (A.size + B.size - inter);
}

/** Character shingles: robust to small wording differences (used for wire-copy detection). */
export function shingles(s, k = 5) {
  const t = normalizeText(s).replace(/\s/g, '');
  const out = new Set();
  for (let i = 0; i + k <= t.length; i++) out.add(t.slice(i, i + k));
  return out;
}

export function slug(s) {
  return normalizeText(s).replace(/\s+/g, '-').slice(0, 80);
}
