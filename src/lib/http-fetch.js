// Polite feed fetcher: conditional GET (ETag/Last-Modified), timeouts, bounded retries with
// exponential backoff + jitter, Retry-After, response size cap, manual redirects re-checked for SSRF.
import { assertSafeUrl } from './ssrf.js';

export class FetchError extends Error {
  constructor(msg, { status = null, transient = true, retryAfterSec = null } = {}) {
    super(msg); this.name = 'FetchError'; this.status = status; this.transient = transient; this.retryAfterSec = retryAfterSec;
  }
}

export function parseRetryAfter(h, now = Date.now()) {
  if (!h) return null;
  if (/^\d+$/.test(h.trim())) return Math.min(Number(h), 6 * 3600);
  const d = Date.parse(h);
  return Number.isNaN(d) ? null : Math.max(0, Math.min(Math.round((d - now) / 1000), 6 * 3600));
}

export function backoffMs(attempt, baseMs = 1000, capMs = 60_000, rand = Math.random) {
  const exp = Math.min(capMs, baseMs * 2 ** (attempt - 1));
  return Math.round(exp / 2 + rand() * (exp / 2)); // "equal jitter"
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function readCapped(res, maxBytes) {
  const reader = res.body?.getReader();
  if (!reader) return '';
  const chunks = []; let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) { await reader.cancel(); throw new FetchError(`Response exceeds ${maxBytes} bytes`, { transient: false }); }
    chunks.push(value);
  }
  return new TextDecoder('utf-8').decode(Buffer.concat(chunks.map((c) => Buffer.from(c))));
}

/**
 * @returns {Promise<{status:number, notModified:boolean, body:string, etag:string|null, lastModified:string|null, attempts:number, finalUrl:string, contentType:string}>}
 */
export async function fetchFeed(url, {
  etag = null, lastModified = null, timeoutMs = 12_000, maxAttempts = 3, maxBytes = 5 * 1024 * 1024,
  userAgent, allowedHosts, allowPrivateForTests = false, fetchImpl = fetch, lookup, sleepImpl = sleep, rand = Math.random,
} = {}) {
  let lastErr;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      let current = url;
      for (let hop = 0; hop <= 3; hop++) {
        await assertSafeUrl(current, { allowedHosts, allowPrivateForTests, lookup });
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), timeoutMs);
        let res;
        try {
          const headers = { 'user-agent': userAgent, accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.5' };
          if (etag) headers['if-none-match'] = etag;
          if (lastModified) headers['if-modified-since'] = lastModified;
          res = await fetchImpl(current, { headers, redirect: 'manual', signal: ctrl.signal });
          if ([301, 302, 303, 307, 308].includes(res.status)) {
            const loc = res.headers.get('location');
            if (!loc) throw new FetchError('Redirect without location', { status: res.status, transient: false });
            current = new URL(loc, current).toString();
            continue;
          }
          if (res.status === 304) {
            return { status: 304, notModified: true, body: '', etag, lastModified, attempts: attempt, finalUrl: current, contentType: '' };
          }
          if (res.status === 429 || res.status === 503) {
            throw new FetchError(`HTTP ${res.status}`, { status: res.status, transient: true, retryAfterSec: parseRetryAfter(res.headers.get('retry-after')) });
          }
          if (res.status >= 500) throw new FetchError(`HTTP ${res.status}`, { status: res.status, transient: true });
          if (res.status >= 400) throw new FetchError(`HTTP ${res.status}`, { status: res.status, transient: false });
          const body = await readCapped(res, maxBytes);
          return {
            status: res.status, notModified: false, body,
            etag: res.headers.get('etag'), lastModified: res.headers.get('last-modified'),
            attempts: attempt, finalUrl: current, contentType: res.headers.get('content-type') || '',
          };
        } catch (e) {
          if (e.name === 'AbortError') throw new FetchError(`Timeout after ${timeoutMs}ms`, { transient: true });
          throw e;
        } finally { clearTimeout(timer); }
      }
      throw new FetchError('Too many redirects', { transient: false });
    } catch (e) {
      const err = e instanceof FetchError ? e
        : e.name === 'SsrfError' ? new FetchError(e.message, { transient: false })
        : new FetchError(e.cause?.code ? `Network error ${e.cause.code}` : `Network error: ${e.message}`, { transient: true });
      lastErr = err;
      if (!err.transient || attempt === maxAttempts) break;
      // Respect Retry-After: if the server asks for a long wait, stop and let the scheduler defer the next poll.
      if (err.retryAfterSec !== null && err.retryAfterSec > 60) break;
      await sleepImpl(err.retryAfterSec !== null ? err.retryAfterSec * 1000 : backoffMs(attempt, 1000, 30_000, rand));
    }
  }
  lastErr.attemptsExhausted = true;
  throw lastErr;
}
