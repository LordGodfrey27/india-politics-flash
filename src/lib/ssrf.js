// SSRF protection for configured feed URLs: https only (http allowed only for test loopback),
// host must be on the catalog allowlist, and every resolved IP must be public.
import dns from 'node:dns/promises';
import net from 'node:net';

export class SsrfError extends Error { constructor(m) { super(m); this.name = 'SsrfError'; } }

function ipv4ToInt(ip) { return ip.split('.').reduce((a, o) => (a << 8) + Number(o), 0) >>> 0; }
const V4_BLOCK = [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24],
  ['224.0.0.0', 4], ['240.0.0.0', 4],
].map(([b, m]) => [ipv4ToInt(b), m]);

export function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const n = ipv4ToInt(ip);
    return V4_BLOCK.some(([b, m]) => (n >>> (32 - m)) === (b >>> (32 - m)));
  }
  if (net.isIPv6(ip)) {
    const l = ip.toLowerCase();
    if (l === '::' || l === '::1') return true;
    const mapped = l.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateIp(mapped[1]);
    return /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(l) || l.startsWith('64:ff9b:') || l.startsWith('2001:db8');
  }
  return true;
}

/**
 * @param {string} rawUrl
 * @param {{allowedHosts:Set<string>, allowPrivateForTests?:boolean, lookup?:Function}} opts
 */
export async function assertSafeUrl(rawUrl, { allowedHosts, allowPrivateForTests = false, lookup = dns.lookup }) {
  let url;
  try { url = new URL(rawUrl); } catch { throw new SsrfError('Invalid URL'); }
  if (url.username || url.password) throw new SsrfError('Credentials in URL are not allowed');
  const host = url.hostname.toLowerCase();
  const isLoopbackTest = allowPrivateForTests && (host === '127.0.0.1' || host === 'localhost');
  if (url.protocol !== 'https:' && !(isLoopbackTest && url.protocol === 'http:')) throw new SsrfError('Only https URLs are allowed');
  if (url.port && !['', '443'].includes(url.port) && !isLoopbackTest) throw new SsrfError('Non-standard port not allowed');
  if (!allowedHosts.has(host) && !isLoopbackTest) throw new SsrfError(`Host ${host} is not in the source catalog allowlist`);
  if (isLoopbackTest) return url;
  if (net.isIP(host)) throw new SsrfError('IP-literal hosts are not allowed');
  const addrs = await lookup(host, { all: true, verbatim: true });
  if (!addrs.length) throw new SsrfError('DNS returned no addresses');
  for (const a of addrs) if (isPrivateIp(a.address)) throw new SsrfError(`Host resolves to non-public address`);
  return url;
}
