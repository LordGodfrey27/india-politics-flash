// Article reader: fetches a story's own page (publisher host only, robots.txt respected) to get the byline and
// the article text. The text is used only as model input for the summary/sentiment; it is never stored or displayed.
import { fetchFeed } from '../lib/http-fetch.js';
import { checkRobots } from '../lib/robots.js';
import { decodeEntities } from '../lib/xml.js';
import { logger } from '../lib/logger.js';
import { loadCatalog } from './catalog.js';

let publisherDomains = null; // feed id -> publisher_domain from the catalog (e.g. FeedBurner-hosted NDTV feeds)
function catalogDomain(feed, cfg) {
  if (!publisherDomains) {
    publisherDomains = new Map();
    try { for (const f of loadCatalog(cfg.catalogPath).feeds || []) if (f.publisher_domain) publisherDomains.set(f.id, f.publisher_domain); } catch { /* catalog optional here */ }
  }
  return publisherDomains.get(feed.id) || null;
}

const MAX_TEXT = 7000;
const ARTICLE_TYPES = /^(NewsArticle|Article|ReportageNewsArticle|AnalysisNewsArticle|BlogPosting|LiveBlogPosting|OpinionNewsArticle)$/;

/** Registrable base of a host (handles .co.in / .gov.in / .nic.in style suffixes). */
export function baseDomain(host) {
  const p = String(host || '').toLowerCase().replace(/^www\./, '').split('.');
  if (p.length <= 2) return p.join('.');
  const sl = p[p.length - 2];
  return (['co', 'com', 'org', 'net', 'gov', 'nic', 'ac', 'edu', 'res'].includes(sl) && p[p.length - 1].length === 2) ? p.slice(-3).join('.') : p.slice(-2).join('.');
}

/** The article must live on the feed's own publisher domain (never a third-party host). */
export function articleHostAllowed(articleUrl, feed) {
  let host;
  try { const u = new URL(articleUrl); if (u.protocol !== 'https:') return false; host = u.hostname.toLowerCase(); } catch { return false; }
  const bases = new Set([feed.host, feed.expect_domain, feed.publisher_domain].filter(Boolean).map(baseDomain));
  return bases.has(baseDomain(host));
}

const clean = (s) => decodeEntities(String(s || '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

function namesOf(a) {
  if (!a) return [];
  if (Array.isArray(a)) return a.flatMap(namesOf);
  if (typeof a === 'string') return [a];
  if (typeof a === 'object') return a.name ? namesOf(a.name) : [];
  return [];
}

/** Tidy a byline: drop "By", URLs, emails and over-long junk; keep up to 3 names. */
export function cleanAuthor(names, publisherName = '') {
  const seen = new Set();
  const out = [];
  for (let n of names) {
    n = clean(n).replace(/^by\s+/i, '').replace(/\s*\|.*$/, '').trim();
    if (!n || n.length > 60 || /https?:|www\.|@|\.com\b/i.test(n)) continue;
    if (publisherName && n.toLowerCase() === publisherName.toLowerCase()) continue;
    const k = n.toLowerCase();
    if (!seen.has(k)) { seen.add(k); out.push(n); }
  }
  return out.slice(0, 3).join(', ') || null;
}

function walkLd(node, found) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) { node.forEach((n) => walkLd(n, found)); return; }
  const types = [].concat(node['@type'] || []);
  if (types.some((t) => ARTICLE_TYPES.test(String(t)))) found.push(node);
  if (node['@graph']) walkLd(node['@graph'], found);
  if (node.mainEntity) walkLd(node.mainEntity, found);
}

/** Extract { author, text, paywalled } from article HTML. */
export function extractArticle(html, publisherName = '') {
  const found = [];
  for (const m of html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try { walkLd(JSON.parse(m[1].trim()), found); } catch { /* malformed JSON-LD is common; skip */ }
  }
  const ld = found.find((n) => n.articleBody) || found[0] || null;
  const paywalled = found.some((n) => n.isAccessibleForFree === false || n.isAccessibleForFree === 'False' || n.isAccessibleForFree === 'false');

  const meta = (re) => { const m = html.match(re); return m ? m[1] : null; };
  const metaAuthors = [
    meta(/<meta[^>]+name=["']author["'][^>]+content=["']([^"']+)["']/i),
    meta(/<meta[^>]+content=["']([^"']+)["'][^>]+name=["']author["']/i),
    meta(/<meta[^>]+property=["']article:author["'][^>]+content=["']([^"']+)["']/i),
    meta(/<meta[^>]+name=["']parsely-author["'][^>]+content=["']([^"']+)["']/i),
  ].filter(Boolean);
  const author = cleanAuthor([...namesOf(ld?.author), ...metaAuthors], publisherName);

  let text = ld?.articleBody ? clean(ld.articleBody) : '';
  if (text.length < 300) {
    const scope = (html.match(/<article[\s\S]*?<\/article>/i) || [html])[0]
      .replace(/<(script|style|noscript|figure|aside|nav|footer|form)[\s\S]*?<\/\1>/gi, ' ');
    const paras = [...scope.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)].map((m) => clean(m[1])).filter((p) => p.length >= 60);
    const body = paras.join('\n');
    if (body.length > text.length) text = body;
  }
  return { author, text: text.slice(0, MAX_TEXT), paywalled };
}

/**
 * Fetch and extract one article. Returns null when not allowed / not reachable (caller falls back to the teaser).
 * Paywalled articles return the byline only; their text is not used.
 */
export async function readArticle(article, feed, cfg, { fetchImpl } = {}) {
  if (cfg.readArticles === false || !article.url) return null;
  if (!articleHostAllowed(article.url, { ...feed, publisher_domain: feed.publisher_domain || (cfg.catalogPath ? catalogDomain(feed, cfg) : null) })) return null;
  const host = new URL(article.url).hostname.toLowerCase();
  const opts = { userAgent: cfg.feedUserAgent, allowedHosts: new Set([host]), timeoutMs: 10_000, maxAttempts: 1, maxBytes: 2 * 1024 * 1024, ...(fetchImpl ? { fetchImpl } : {}) };
  try {
    const rob = await checkRobots(article.url, { userAgent: cfg.feedUserAgent, fetchText: (u) => fetchFeed(u, { ...opts, maxBytes: 512 * 1024 }) });
    if (!rob.allowed) return { author: null, text: '', blocked: true };
    const r = await fetchFeed(article.url, opts);
    if (!/html/i.test(r.contentType || 'text/html')) return null;
    const out = extractArticle(r.body, feed.name);
    return out.paywalled ? { author: out.author, text: '', paywalled: true } : out;
  } catch (e) {
    logger.info('article read skipped', { article: article.id, error: e.message });
    return null;
  }
}
