import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFeed, FeedParseError } from '../src/lib/feed-parser.js';
import { parseXml } from '../src/lib/xml.js';
import { stripHtml, canonicalUrl } from '../src/lib/text.js';

test('parses RSS 2.0 with CDATA, entities, dc:creator and categories', () => {
  const xml = `<?xml version="1.0"?><rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/"><channel><title>T</title>
    <item><title><![CDATA[Minister &amp; MPs <b>meet</b>]]></title><link>https://ex.com/a?utm_source=x</link><guid isPermaLink="false">g1</guid>
    <pubDate>Thu, 03 Dec 2026 12:45:36 +0530</pubDate><description>&lt;p&gt;Teaser &amp;amp; more&lt;/p&gt;</description><dc:creator>PTI</dc:creator>
    <category>Politics</category></item></channel></rss>`;
  const r = parseFeed(xml);
  assert.equal(r.format, 'rss');
  assert.equal(r.items.length, 1);
  const it = r.items[0];
  assert.equal(it.title, 'Minister &amp; MPs meet'.replace('&amp;', '&'));
  assert.equal(it.guid, 'g1');
  assert.equal(it.author, 'PTI');
  assert.equal(it.description, 'Teaser & more');
  assert.deepEqual(it.categories, ['Politics']);
});

test('parses Atom with alternate link and published date', () => {
  const xml = `<feed xmlns="http://www.w3.org/2005/Atom"><title>A</title><entry><title type="html">Atom &lt;i&gt;title&lt;/i&gt;</title>
    <link rel="self" href="https://ex.com/self"/><link rel="alternate" href="https://ex.com/story"/><id>urn:1</id>
    <published>2026-12-03T04:00:00Z</published><summary>Sum</summary><author><name>Jane</name></author></entry></feed>`;
  const r = parseFeed(xml);
  assert.equal(r.format, 'atom');
  assert.equal(r.items[0].link, 'https://ex.com/story');
  assert.equal(r.items[0].title, 'Atom title');
  assert.equal(r.items[0].rawDate, '2026-12-03T04:00:00Z');
  assert.equal(r.items[0].author, 'Jane');
});

test('parses RSS 1.0 (RDF)', () => {
  const xml = `<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns="http://purl.org/rss/1.0/"><channel><title>R</title></channel>
    <item><title>One</title><link>https://ex.com/1</link></item></rdf:RDF>`;
  assert.equal(parseFeed(xml).items[0].link, 'https://ex.com/1');
});

test('tolerates wrong Atom namespace URI and Hindi/Tamil/Bengali text', () => {
  const xml = `<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atomx"><channel><atom:link href="https://x" rel="self"/>
    <item><title>मुख्यमंत्री ने बैठक की</title><link>https://ex.com/hi</link></item>
    <item><title>முதல்வர் அறிவிப்பு</title><link>https://ex.com/ta</link></item>
    <item><title>মুখ্যমন্ত্রীর বৈঠক</title><link>https://ex.com/bn</link></item></channel></rss>`;
  const r = parseFeed(xml);
  assert.equal(r.items.length, 3);
  assert.equal(r.items[0].title, 'मुख्यमंत्री ने बैठक की');
});

test('invalid XML fails closed', () => {
  assert.throws(() => parseFeed('<rss><channel><item><title>x</title></channel></rss>'), FeedParseError);
  assert.throws(() => parseFeed('<rss><channel>'), FeedParseError);
  assert.throws(() => parseFeed('not xml at all'), FeedParseError);
});

test('HTML error pages and unknown roots are rejected', () => {
  assert.throws(() => parseFeed('<!DOCTYPE html><html><body>Blocked</body></html>'), /HTML/);
  assert.throws(() => parseFeed('<root><a/></root>'), /Unsupported root/);
});

test('empty body and empty feed', () => {
  assert.throws(() => parseFeed(''), /Empty/);
  const r = parseFeed('<rss version="2.0"><channel><title>Empty</title></channel></rss>');
  assert.equal(r.items.length, 0);
});

test('items without http(s) link are dropped (require_item_link)', () => {
  const r = parseFeed(`<rss version="2.0"><channel><item><title>No link</title></item><item><title>JS</title><link>javascript:alert(1)</link></item>
    <item><title>Ok</title><link>https://ex.com/ok</link></item></channel></rss>`);
  assert.equal(r.items.length, 1);
  assert.equal(r.droppedNoLink, 2);
});

test('DOCTYPE-declared entities are never expanded (XXE / billion laughs)', () => {
  const xml = `<?xml version="1.0"?><!DOCTYPE rss [<!ENTITY xxe SYSTEM "file:///etc/passwd"><!ENTITY lol "lol">]>
    <rss version="2.0"><channel><item><title>&xxe;&lol;</title><link>https://ex.com/x</link></item></channel></rss>`;
  const r = parseFeed(xml);
  assert.equal(r.items[0].title, '&xxe;&lol;');
});

test('stripHtml removes scripts and tags; output is plain text', () => {
  assert.equal(stripHtml('<p>Hi <script>alert(1)</script><b>there</b></p>'), 'Hi there');
  assert.equal(stripHtml('a &lt;img src=x onerror=1&gt; b'), 'a <img src=x onerror=1> b'); // stays text; UI uses textContent
});

test('canonicalUrl removes tracking params and normalizes host', () => {
  assert.equal(canonicalUrl('http://WWW.Example.com/a/?utm_source=x&id=5#frag'), 'https://example.com/a/?id=5');
});

test('parseXml rejects multiple roots', () => {
  assert.throws(() => parseXml('<a></a><b></b>'));
});
