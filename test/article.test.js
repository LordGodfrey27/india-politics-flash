import test from 'node:test';
import assert from 'node:assert/strict';
import { extractArticle, articleHostAllowed, baseDomain, cleanAuthor } from '../src/pipeline/article.js';

test('extracts byline and body from JSON-LD NewsArticle', () => {
  const html = `<html><head><script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"WebPage"},
    {"@type":"NewsArticle","headline":"H","author":[{"@type":"Person","name":"Asha Rao"},{"@type":"Person","name":"Vikram Singh"}],
    "articleBody":"${'The Cabinet approved the scheme on Wednesday. '.repeat(10)}"}]}</script></head><body></body></html>`;
  const a = extractArticle(html, 'The Hindu');
  assert.equal(a.author, 'Asha Rao, Vikram Singh');
  assert.match(a.text, /Cabinet approved/);
  assert.equal(a.paywalled, false);
});

test('falls back to meta author and <p> text; flags paywalled pages', () => {
  const html = `<meta name="author" content="By Rahul Mehta"><script type="application/ld+json">{"@type":"NewsArticle","isAccessibleForFree":false}</script>
    <article><p>${'The opposition walked out of the Lok Sabha over the bill debate today. '.repeat(3)}</p><p>short</p><script>var x</script></article>`;
  const a = extractArticle(html);
  assert.equal(a.author, 'Rahul Mehta');
  assert.match(a.text, /walked out/);
  assert.doesNotMatch(a.text, /short|var x/);
  assert.equal(a.paywalled, true);
});

test('article must be on the publisher\'s own domain and https', () => {
  const feed = { host: 'feeds.feedburner.com', expect_domain: null, publisher_domain: 'ndtv.com' };
  assert.equal(articleHostAllowed('https://www.ndtv.com/india-news/x', feed), true);
  assert.equal(articleHostAllowed('https://evil.example.com/x', feed), false);
  assert.equal(articleHostAllowed('http://www.ndtv.com/x', feed), false);
  assert.equal(baseDomain('www.newsonair.gov.in'), 'newsonair.gov.in');
  assert.equal(baseDomain('english.jagran.com'), 'jagran.com');
});

test('author cleanup drops URLs, publisher names and duplicates', () => {
  assert.equal(cleanAuthor(['https://x.com/a', 'NDTV', 'Priya Nair', 'priya nair'], 'NDTV'), 'Priya Nair');
  assert.equal(cleanAuthor([]), null);
});
