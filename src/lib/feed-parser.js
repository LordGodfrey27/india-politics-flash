import { parseXml, child, childrenNamed, textOf, localName, XmlError } from './xml.js';
import { stripHtml, truncate, isSafeHttpUrl } from './text.js';

export class FeedParseError extends Error {
  constructor(msg, cause) { super(msg); this.name = 'FeedParseError'; this.cause = cause; }
}

function atomLink(entry) {
  const links = childrenNamed(entry, 'link');
  const alt = links.find((l) => !l.attrs.rel || l.attrs.rel === 'alternate') || links[0];
  return alt ? (alt.attrs.href || alt.text || '').trim() : '';
}

function rssLink(item) {
  // <link> text; some feeds put atom:link or use guid isPermaLink
  const l = childrenNamed(item, 'link').find((x) => x.text.trim()) || childrenNamed(item, 'link').find((x) => x.attrs.href);
  if (l) return (l.text.trim() || l.attrs.href || '').trim();
  const g = child(item, 'guid');
  if (g && g.attrs.isPermaLink !== 'false' && isSafeHttpUrl(g.text.trim())) return g.text.trim();
  return '';
}

/**
 * Parse RSS 2.0 / RSS 1.0 (RDF) / Atom 1.0. Fails closed on malformed XML or unknown root.
 * Items without a usable http(s) link are dropped (catalog health check: require_item_link).
 * Descriptions are reduced to short plain text for internal classification only; never republished in full.
 */
export function parseFeed(xmlText) {
  if (!xmlText || !String(xmlText).trim()) throw new FeedParseError('Empty response body');
  const head = String(xmlText).trimStart().slice(0, 200).toLowerCase();
  if (head.startsWith('<!doctype html') || head.startsWith('<html')) throw new FeedParseError('Response is HTML, not RSS/Atom');
  let root;
  try { root = parseXml(String(xmlText)); } catch (e) {
    throw new FeedParseError(`Invalid XML: ${e instanceof XmlError ? e.message : 'parse failure'}`, e);
  }
  const rootName = localName(root.name).toLowerCase();
  let format, rawItems, feedTitle = '';
  if (rootName === 'rss') {
    const channel = child(root, 'channel');
    if (!channel) throw new FeedParseError('RSS without <channel>');
    format = 'rss';
    feedTitle = textOf(channel, 'title');
    rawItems = childrenNamed(channel, 'item');
  } else if (rootName === 'rdf') {
    format = 'rss1';
    const channel = child(root, 'channel');
    feedTitle = channel ? textOf(channel, 'title') : '';
    rawItems = childrenNamed(root, 'item');
  } else if (rootName === 'feed') {
    format = 'atom';
    feedTitle = textOf(root, 'title');
    rawItems = childrenNamed(root, 'entry');
  } else {
    throw new FeedParseError(`Unsupported root element <${root.name}>`);
  }

  const items = [];
  let droppedNoLink = 0;
  for (const it of rawItems) {
    const isAtom = format === 'atom';
    const link = (isAtom ? atomLink(it) : rssLink(it)).trim();
    if (!isSafeHttpUrl(link)) { droppedNoLink++; continue; }
    const title = stripHtml(textOf(it, 'title'));
    if (!title) { droppedNoLink++; continue; }
    const guid = (isAtom ? textOf(it, 'id') : textOf(it, 'guid')) || link;
    const date = isAtom
      ? textOf(it, 'published') || textOf(it, 'updated')
      : textOf(it, 'pubDate') || textOf(it, 'date') || textOf(it, 'published') || textOf(it, 'updated');
    const descRaw = isAtom ? textOf(it, 'summary') || textOf(it, 'content') : textOf(it, 'description') || textOf(it, 'encoded');
    const author = isAtom ? (child(it, 'author') ? textOf(child(it, 'author'), 'name') : '') : textOf(it, 'creator') || textOf(it, 'author');
    const src = !isAtom ? child(it, 'source') : null;
    const sourceName = src ? stripHtml(src.text).slice(0, 120) : '';
    const sourceUrl = src && isSafeHttpUrl(src.attrs.url || '') ? src.attrs.url : '';
    const categories = childrenNamed(it, 'category').map((c) => (c.attrs.term || c.text || '').trim()).filter(Boolean).slice(0, 10);
    items.push({
      guid: guid.slice(0, 1000),
      link,
      title: truncate(title, 400),
      description: truncate(stripHtml(descRaw), 800),
      author: truncate(stripHtml(author), 200),
      rawDate: date || null,
      categories,
      sourceName, sourceUrl,
    });
  }
  return { format, title: feedTitle, items, droppedNoLink, totalItems: rawItems.length };
}
