// robots.txt compliance (RFC 9309) for the catalog's respect_robots_and_licensing policy.
//  - 4xx (incl. 404): no restrictions.   - 5xx / network error: assume complete disallow (use last good copy if cached).
//  - Group selection: most specific matching user-agent token, else "*".  - Longest matching rule wins; Allow wins ties.

const cache = new Map(); // host -> { rules|null, fetchedAt, unreachable }
const TTL_MS = 24 * 3600_000;

export function clearRobotsCache() { cache.clear(); }

export function parseRobots(txt) {
  const groups = [];
  let cur = null, lastWasAgent = false;
  for (const raw of String(txt || '').split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, '').trim();
    const m = line.match(/^([A-Za-z-]+)\s*:\s*(.*)$/);
    if (!m) continue;
    const key = m[1].toLowerCase(), val = m[2].trim();
    if (key === 'user-agent') {
      if (!cur || !lastWasAgent) { cur = { agents: [], rules: [] }; groups.push(cur); }
      cur.agents.push(val.toLowerCase());
      lastWasAgent = true;
    } else if ((key === 'allow' || key === 'disallow') && cur) {
      lastWasAgent = false;
      if (val) cur.rules.push({ allow: key === 'allow', path: val });
      else if (key === 'disallow') { /* empty disallow = allow all */ }
    } else lastWasAgent = false;
  }
  return groups;
}

function ruleMatches(pattern, path) {
  const re = new RegExp('^' + pattern.split('*').map((p) => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*').replace(/\\\$$/, '$'));
  return re.test(path);
}

export function robotsAllows(txtOrGroups, userAgent, pathWithQuery) {
  const groups = Array.isArray(txtOrGroups) ? txtOrGroups : parseRobots(txtOrGroups);
  const token = String(userAgent || '').split('/')[0].trim().toLowerCase();
  let group = groups.filter((g) => g.agents.some((a) => a !== '*' && token && token.startsWith(a)));
  if (!group.length) group = groups.filter((g) => g.agents.includes('*'));
  const rules = group.flatMap((g) => g.rules);
  let best = null;
  for (const r of rules) {
    if (!ruleMatches(r.path, pathWithQuery)) continue;
    const len = r.path.replace(/[*$]/g, '').length;
    if (!best || len > best.len || (len === best.len && r.allow)) best = { len, allow: r.allow };
  }
  return best ? best.allow : true;
}

/**
 * @returns {Promise<{allowed:boolean, reason:string}>}
 */
export async function checkRobots(feedUrl, { fetchText, userAgent, now = Date.now() }) {
  const u = new URL(feedUrl);
  const host = u.host;
  let entry = cache.get(host);
  if (!entry || now - entry.fetchedAt > TTL_MS || (entry.unreachable && now - entry.fetchedAt > 3600_000)) {
    try {
      const r = await fetchText(`${u.protocol}//${host}/robots.txt`);
      entry = r.status >= 400 && r.status < 500
        ? { groups: [], fetchedAt: now, unreachable: false }
        : { groups: parseRobots(r.body), fetchedAt: now, unreachable: false };
    } catch (e) {
      if (e.status && e.status >= 400 && e.status < 500) entry = { groups: [], fetchedAt: now, unreachable: false };
      else if (entry && !entry.unreachable) entry = { ...entry, fetchedAt: now - TTL_MS + 3600_000 }; // keep last good copy, recheck in 1h
      else entry = { groups: null, fetchedAt: now, unreachable: true };
    }
    cache.set(host, entry);
  }
  if (entry.unreachable) return { allowed: false, reason: 'robots.txt unreachable (5xx/network); RFC 9309 says assume disallow', transient: true };
  const ok = robotsAllows(entry.groups, userAgent, u.pathname + u.search);
  return { allowed: ok, reason: ok ? 'allowed' : `robots.txt on ${host} disallows ${u.pathname} for this crawler`, transient: false };
}
