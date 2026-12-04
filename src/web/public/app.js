// India Politics Flash — public client (minimal single-column live page).
// All feed-derived text is inserted with textContent; no innerHTML.
(() => {
  'use strict';
  const TZ = 'Asia/Kolkata';
  const TOPIC_LABEL = {
    elections: 'Elections', parliament_government: 'Parliament & government', parties_leaders: 'Parties & leaders', state_politics: 'State politics',
    courts_institutions: 'Courts & institutions', protests: 'Protests', international: 'International', policy_economy: 'Policy & economy',
    security: 'Security', other_politics: 'Politics',
  };
  const VER_LABEL = { unverified_single_source: 'Unverified', corroborated: 'Corroborated', officially_confirmed: 'Officially confirmed', disputed: 'Disputed' };
  const VER_LONG = {
    unverified_single_source: 'Unverified — single independent source', corroborated: 'Corroborated — two or more independent sources',
    officially_confirmed: 'Officially confirmed — official record attached', disputed: 'Disputed — credible sources conflict',
  };
  const LANG_LABEL = { en: 'English', hi: 'Hindi', ta: 'Tamil', bn: 'Bengali' };
  const FILTER_KEYS = ['q', 'sentiment'];
  const SENT_LABEL = { positive: 'Positive', neutral: 'Neutral', negative: 'Negative' };
  const KW_STORE = 'ipf_tracked_keywords';
  const loadKeywords = () => { try { const v = JSON.parse(localStorage.getItem(KW_STORE) || '[]'); return Array.isArray(v) ? v.filter((x) => typeof x === 'string').slice(0, 20) : []; } catch { return []; } };
  const saveKeywords = (list) => { try { localStorage.setItem(KW_STORE, JSON.stringify(list)); } catch { /* storage unavailable: keep in memory */ } };

  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const c of kids.flat()) if (c !== null && c !== undefined && c !== false) el.append(c instanceof Node ? c : document.createTextNode(String(c)));
    return el;
  }
  const safeHref = (u) => (/^https?:\/\//i.test(u || '') ? u : '#');
  const ext = (href, ...kids) => h('a', { href: safeHref(href), target: '_blank', rel: 'noopener noreferrer nofollow' }, ...kids);
  const fmt = (iso) => {
    if (!iso) return 'unknown';
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? 'unknown'
      : new Intl.DateTimeFormat('en-IN', { timeZone: TZ, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).format(d) + ' IST';
  };
  const hm = (iso) => (iso ? new Intl.DateTimeFormat('en-IN', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso)) : '—');
  const ago = (iso) => {
    if (!iso) return '';
    const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
    if (m < 1) return 'just now';
    if (m < 60) return `${m}m ago`;
    const hr = Math.round(m / 60);
    return hr < 48 ? `${hr}h ago` : `${Math.round(hr / 24)}d ago`;
  };
  const dayLabel = (iso) => {
    if (!iso) return 'Time unknown';
    const f = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(d);
    const d = f(new Date(iso)), today = f(new Date()), yest = f(new Date(Date.now() - 86400_000));
    if (d === today) return 'Today';
    if (d === yest) return 'Yesterday';
    return new Intl.DateTimeFormat('en-IN', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(iso));
  };
  async function api(path) {
    const r = await fetch(path, { headers: { accept: 'application/json' } });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || `HTTP ${r.status}`);
    return r.json();
  }

  const state = { view: 'all', keywords: loadKeywords(), filters: {}, cursor: null, flashes: [], keys: new Set(), status: null, mode: 'connecting', facets: null, pendingNew: 0 };
  const app = document.getElementById('app');

  function readUrl() {
    const p = new URLSearchParams(location.search);
    state.filters = {};
    for (const k of FILTER_KEYS) if (p.get(k)) state.filters[k] = p.get(k);
    state.view = ['tracked', 'social'].includes(p.get('view')) ? p.get('view') : 'all';
    state.socialHandle = p.get('account') || '';
  }
  function writeUrl() {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(state.filters)) if (v) p.set(k, v);
    if (state.view !== 'all') p.set('view', state.view);
    if (state.view === 'social' && state.socialHandle) p.set('account', state.socialHandle);
    history.replaceState(null, '', `${location.pathname}${p.toString() ? `?${p}` : ''}`);
  }
  const queryString = (extra = {}) => {
    const p = new URLSearchParams({ ...state.filters, ...extra });
    if (state.view === 'tracked') p.set('keywords', state.keywords.join(','));
    for (const [k, v] of [...p]) if (!v) p.delete(k);
    return p.toString();
  };
  const matchedKeywords = (f) => {
    if (!state.keywords.length) return [];
    const text = [f.headline_en, f.summary_en, f.original_headline, ...f.states, ...Object.values(f.entities).flat()].join(' ').toLowerCase();
    return state.keywords.filter((k) => text.includes(k.toLowerCase()));
  };

  // ── Header: wordmark, quiet live status, clock. Staleness is plain text, not a band. ──
  function header() {
    const clock = h('span', { class: 'clock' });
    const tick = () => { clock.textContent = new Intl.DateTimeFormat('en-IN', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date()) + ' IST'; };
    tick(); setInterval(tick, 15_000);
    return h('header', { class: 'top' },
      h('a', { class: 'brand', href: '/' }, 'India Politics Flash'),
      h('span', { class: 'status', id: 'status' }, h('span', { class: 'dot', id: 'dot', 'aria-hidden': 'true' }), h('span', { id: 'status-text' }, 'Connecting')),
      clock);
  }
  function stateLine() {
    return h('p', { class: 'stale', id: 'stale', role: 'status', hidden: true });
  }
  function applyStatus(s) {
    state.status = s;
    const el = document.getElementById('stale');
    if (el) {
      el.hidden = !s.stale;
      if (s.stale) {
        const last = s.ingest?.last_successful_poll_at;
        el.textContent = `Stale data — ${!s.worker_ok ? 'the update service is not reporting' : 'feeds have not updated recently'}. Last update: ${last ? `${fmt(last)} (${ago(last)})` : 'none yet'}.`;
      }
    }
    renderStatus();
  }
  function setMode(mode) { state.mode = mode; renderStatus(); }
  function renderStatus() {
    const dot = document.getElementById('dot'), txt = document.getElementById('status-text');
    if (!dot || !txt) return;
    const stale = state.status?.stale;
    dot.className = `dot ${stale ? 'is-stale' : state.mode === 'stream' || state.mode === 'polling' ? 'is-live' : ''}`;
    const last = state.status?.ingest?.last_successful_poll_at;
    const live = state.mode === 'stream' || state.mode === 'polling';
    txt.textContent = stale ? 'Delayed' : live ? `Live${last ? ` · updated ${ago(last)}` : ''}` : state.mode === 'offline' ? 'Offline' : 'Connecting';
  }

  // Fallback text used when no AI summary exists; not worth showing on every card.
  const isPlaceholderSummary = (f) => !f.ai_generated && /AI summary is unavailable|English translation is pending/.test(f.summary_en || '');

  // ── Flash ──
  function flashItem(f, { detail = false } = {}) {
    const strong = (f.caveat && /UNVERIFIED high-stakes/.test(f.caveat)) || f.verification_status === 'disputed';
    const loc = [...f.states, ...f.entities.locations.filter((l) => !f.states.includes(l))].slice(0, 4);
    const ents = [...f.entities.people, ...f.entities.parties, ...f.entities.organizations].slice(0, 8);
    const showOrig = f.original_language !== 'en' || f.original_headline !== f.headline_en;
    const sources = [f.source, ...f.related_sources];
    const row = (k, ...v) => h('div', { class: 'row' }, h('dt', {}, k), h('dd', {}, ...v));
    const more = h('dl', { class: 'facts' },
      row('Why it matters', f.why_it_matters || 'Unknown.'),
      showOrig ? row(`Original (${LANG_LABEL[f.original_language] || f.original_language})`, h('span', { lang: f.original_language }, f.original_headline)) : null,
      row('Published', f.published_at ? fmt(f.published_at) : 'unknown'),
      row('Event time', f.event_at ? fmt(f.event_at) : 'unknown'),
      row('Last updated', `${fmt(f.updated_at)} · revision ${f.revision}`),
      row('Location', loc.length ? loc.join(', ') : 'unknown'),
      ents.length ? row('Entities', ents.join(', ')) : null,
      row('Topic', f.topics.map((t) => TOPIC_LABEL[t] || t).join(', ')),
      row('Verification', VER_LONG[f.verification_status]),
      row('Sentiment', `${SENT_LABEL[f.sentiment] || 'Neutral'} (tone of the reported event)`),
      row(sources.length > 1 ? `Sources (${sources.length})` : 'Source', h('span', { class: 'srcs' }, ...sources.map((s, i) => [i ? ', ' : '', ext(s.url, s.name)]))),
      f.caveat && !strong ? row('Note', f.caveat) : null,
      !detail ? row('', h('a', { href: `/flash/${encodeURIComponent(f.event_key)}` }, 'Full record and revision history')) : null);
    return h('article', { class: `flash${f.urgency === 'breaking' ? ' breaking' : ''}`, 'data-key': f.event_key, 'aria-labelledby': `h-${f.event_key}` },
      h('time', { class: 'when', datetime: f.published_at || '' }, hm(f.published_at)),
      h('div', { class: 'body' },
        h('p', { class: 'meta' },
          f.urgency !== 'routine' ? h('span', { class: `urg ${f.urgency}` }, f.urgency === 'breaking' ? 'Breaking' : 'Developing') : null,
          h('span', {}, f.source.name + (f.related_sources.length ? ` +${f.related_sources.length}` : '')),
          h('span', { class: `ver v-${f.verification_status}`, title: VER_LONG[f.verification_status] }, VER_LABEL[f.verification_status]),
          f.published_at ? h('span', {}, ago(f.published_at)) : h('span', {}, 'time unknown'),
          f.is_demo ? h('span', { class: 'demo', title: 'Fictional sample data, not news' }, 'Demo') : null,
          ...matchedKeywords(f).slice(0, 3).map((k) => h('span', { class: 'kw-hit', title: 'Matches a tracked keyword' }, k))),
        h('h2', { id: `h-${f.event_key}` }, detail ? f.headline_en : h('a', { href: `/flash/${encodeURIComponent(f.event_key)}` }, f.headline_en)),
        isPlaceholderSummary(f) ? null : h('p', { class: 'summary' }, f.summary_en),
        strong ? h('p', { class: 'caution' }, f.caveat) : null,
        detail ? more : h('details', {}, h('summary', {}, 'Details'), more)));
  }

  // ── Search, tracked keywords, sentiment ──
  function controls() {
    let t;
    const kwInput = h('input', { type: 'text', class: 'kw-input', placeholder: state.keywords.length ? 'Add keyword' : 'Track a keyword — e.g. BJP, Bihar, Rahul Gandhi', maxlength: '60', 'aria-label': 'Add a keyword to track',
      onkeydown: (e) => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        const v = e.target.value.trim().replace(/,/g, ' ');
        if (v && !state.keywords.some((k) => k.toLowerCase() === v.toLowerCase()) && state.keywords.length < 20) {
          state.keywords = [...state.keywords, v]; saveKeywords(state.keywords); state.view = 'tracked'; render(); focusKw();
        }
      } });
    const seg = (key, current, options) => h('div', { class: 'seg', role: 'group' }, ...options.map(([v, l]) =>
      h('button', { type: 'button', 'aria-pressed': String((current || '') === v), onclick: () => setFilter(key, v) }, l)));
    return h('form', { class: 'controls', role: 'search', onsubmit: (e) => e.preventDefault() },
      state.view === 'social' ? null : h('div', { class: 'searchline' },
        h('input', { type: 'search', 'aria-label': 'Search', placeholder: 'Search political news', value: state.filters.q || '', maxlength: '100',
          oninput: (e) => { clearTimeout(t); t = setTimeout(() => setFilter('q', e.target.value.trim()), 350); } })),
      h('div', { class: 'bar' },
        h('div', { class: 'seg views', role: 'group', 'aria-label': 'View' },
          h('button', { type: 'button', 'aria-pressed': String(state.view === 'all'), onclick: () => { state.view = 'all'; render(); } }, 'All stories'),
          h('button', { type: 'button', 'aria-pressed': String(state.view === 'tracked'), onclick: () => { state.view = 'tracked'; render(); } },
            `Tracked${state.keywords.length ? ` (${state.keywords.length})` : ''}`),
          h('button', { type: 'button', 'aria-pressed': String(state.view === 'social'), onclick: () => { state.view = 'social'; render(); } }, 'Social')),
        state.view === 'social' ? null : h('div', { class: 'sentiment' }, h('span', { class: 'lbl' }, 'Sentiment'),
          seg('sentiment', state.filters.sentiment, [['', 'All'], ['positive', 'Positive'], ['neutral', 'Neutral'], ['negative', 'Negative']]))),
      state.view === 'social' ? null : h('div', { class: 'keywords' },
        ...state.keywords.map((k) => h('button', { type: 'button', class: 'kw', title: `Stop tracking “${k}”`,
          onclick: () => { state.keywords = state.keywords.filter((x) => x !== k); saveKeywords(state.keywords); render(); } }, k, h('span', { 'aria-hidden': 'true' }, ' ×'))),
        kwInput));
  }
  const focusKw = () => { const el = document.querySelector('.kw-input'); if (el) el.focus(); };
  function setFilter(k, v) {
    if (v) state.filters[k] = v; else delete state.filters[k];
    writeUrl();
    load(true);
  }

  // ── List grouped by IST day ──
  function renderList() {
    const list = document.getElementById('list');
    if (!list) return;
    if (!state.flashes.length) {
      list.replaceChildren(h('p', { class: 'empty' }, state.view === 'tracked' && !state.keywords.length ? 'Add a keyword above to track stories about a person, party, place or issue.'
        : state.view === 'tracked' ? 'No recent stories match your tracked keywords.' : Object.keys(state.filters).length ? 'Nothing matches.' : 'No flashes yet.'));
    } else {
      const out = [];
      let lastDay = null;
      const when = (f) => Date.parse(f.published_at || f.updated_at) || 0;
      state.flashes.sort((a, b) => when(b) - when(a));
      for (const f of state.flashes) {
        const d = dayLabel(f.published_at || f.updated_at);
        if (d !== lastDay) { out.push(h('h3', { class: 'day' }, d)); lastDay = d; }
        out.push(flashItem(f));
      }
      list.replaceChildren(...out);
    }
    const more = document.getElementById('more');
    if (more) more.hidden = !state.cursor;
  }

  let loadToken = 0;
  async function load(reset) {
    const token = ++loadToken;
    if (state.view === 'tracked' && !state.keywords.length) { state.flashes = []; state.cursor = null; renderList(); return; }
    const list = document.getElementById('list');
    if (reset && list && !state.flashes.length) list.replaceChildren(h('p', { class: 'empty' }, 'Loading…'));
    try {
      const [r, fc] = await Promise.all([
        api(`/api/flashes?${queryString({ limit: 30, ...(reset ? {} : { before: state.cursor }) })}`),
        Promise.resolve(null),
      ]);
      if (token !== loadToken) return;
      state.facets = fc;
      state.flashes = reset ? r.flashes : [...state.flashes, ...r.flashes];
      state.keys = new Set(state.flashes.map((f) => `${f.event_key}:${f.revision}`));
      state.cursor = r.next_cursor;
      state.pendingNew = 0;
      const pill = document.getElementById('pill'); if (pill) pill.hidden = true;
      renderList();
    } catch (e) {
      if (list) list.replaceChildren(h('p', { class: 'empty error', role: 'alert' }, `Could not load flashes (${e.message}).`));
    }
  }

  async function refreshTop() {
    try {
      const r = await api(`/api/flashes?${queryString({ limit: 30 })}`);
      const fresh = r.flashes.filter((f) => !state.keys.has(`${f.event_key}:${f.revision}`));
      if (!fresh.length) return;
      if (window.scrollY > 300) {
        state.pendingNew += fresh.length;
        const pill = document.getElementById('pill');
        if (pill) { pill.hidden = false; pill.textContent = `${state.pendingNew} new`; }
        return;
      }
      const freshKeys = new Set(fresh.map((f) => f.event_key));
      state.flashes = [...r.flashes, ...state.flashes.filter((f) => !r.flashes.some((x) => x.event_key === f.event_key))];
      state.keys = new Set(state.flashes.map((f) => `${f.event_key}:${f.revision}`));
      renderList();
      for (const el of document.querySelectorAll('.flash')) if (freshKeys.has(el.dataset.key)) el.classList.add('fresh');
    } catch { /* retried on next event */ }
  }

  function footer() {
    return h('footer', { class: 'foot' },
      h('p', {}, 'Headlines link to the original publishers; article text is not republished. English summaries are machine-assisted — check the source. ',
        'Items marked Demo are fictional samples.'),
      h('p', {}, h('a', { href: '/sources' }, 'Sources & status'), ' · ', h('a', { href: '/api/flashes' }, 'API')));
  }

  function render() {
    writeUrl();
    app.replaceChildren(h('div', { class: 'page' }, header(), stateLine(),
      h('main', {},
        controls(),
        h('button', { class: 'pill', id: 'pill', hidden: true, onclick: () => { window.scrollTo({ top: 0 }); load(true); } }),
        state.view === 'social' ? h('div', { id: 'social', 'aria-live': 'polite' }) : h('div', { id: 'list', 'aria-live': 'polite' }),
        h('button', { class: 'text more', id: 'more', hidden: true, onclick: () => load(false) }, 'Older flashes')),
      footer()));
    if (state.status) applyStatus(state.status); else renderStatus();
    if (state.view === 'social') loadSocial(); else load(true);
  }

  // ── Social: official party posts (X), rendered with X's official embed ──
  let xScript = null;
  function loadXWidgets(container) {
    const go = () => { try { window.twttr?.widgets?.load(container); } catch { /* embeds stay as links */ } };
    if (window.twttr?.widgets) return go();
    if (!xScript) {
      xScript = document.createElement('script');
      xScript.src = 'https://platform.twitter.com/widgets.js';
      xScript.async = true;
      document.head.append(xScript);
    }
    xScript.addEventListener('load', go, { once: true });
  }
  async function loadSocial() {
    const box = document.getElementById('social');
    if (!box) return;
    let data;
    try { data = await api('/api/social'); } catch (e) { box.replaceChildren(h('p', { class: 'empty error' }, `Could not load social posts (${e.message}).`)); return; }
    const accounts = data.accounts || [];
    const byHandle = Object.fromEntries(accounts.map((a) => [a.handle.toLowerCase(), a]));
    const posts = (data.posts || []).filter((p) => !state.socialHandle || (p.handle || '').toLowerCase() === state.socialHandle.toLowerCase());
    const chips = h('div', { class: 'seg accounts', role: 'group', 'aria-label': 'Accounts' },
      h('button', { type: 'button', 'aria-pressed': String(!state.socialHandle), onclick: () => { state.socialHandle = ''; writeUrl(); loadSocial(); } }, 'All accounts'),
      ...accounts.map((a) => h('button', { type: 'button', 'aria-pressed': String(state.socialHandle.toLowerCase() === a.handle.toLowerCase()),
        onclick: () => { state.socialHandle = a.handle; writeUrl(); loadSocial(); } }, `@${a.handle}`)));
    const note = h('p', { class: 'note social-note' }, 'Official posts from party accounts on X. These are party statements, not verified news.');
    if (!posts.length) {
      box.replaceChildren(chips, note, h('p', { class: 'empty' }, 'No posts yet. They appear here once the Meltwater connection is active.'),
        h('ul', { class: 'reports' }, ...accounts.map((a) => h('li', {}, ext(`https://x.com/${a.handle}`, `@${a.handle}`), h('small', {}, `${a.name} · ${a.party}`)))));
      return;
    }
    const out = [];
    let lastDay = null;
    for (const p of posts) {
      const d = dayLabel(p.posted_at);
      if (d !== lastDay) { out.push(h('h3', { class: 'day' }, d)); lastDay = d; }
      const a = byHandle[(p.handle || '').toLowerCase()];
      out.push(h('article', { class: 'post' },
        h('p', { class: 'meta' }, h('span', { class: 'urg' }, a ? a.name : 'Official party post'), p.handle ? h('span', {}, `@${p.handle}`) : null,
          h('span', {}, p.posted_at ? `${hm(p.posted_at)} · ${ago(p.posted_at)}` : 'time unknown')),
        h('blockquote', { class: 'twitter-tweet', 'data-dnt': 'true', 'data-conversation': 'none' }, ext(p.url, 'View this post on X'))));
    }
    const anyHandle = (data.posts || []).some((p) => p.handle);
    box.replaceChildren(...(anyHandle ? [chips] : []), note, ...out);
    loadXWidgets(box);
  }

  // ── Detail ──
  async function renderDetail(key) {
    app.replaceChildren(h('div', { class: 'page' }, header(), stateLine(), h('main', { id: 'detail' }, h('p', { class: 'empty' }, 'Loading…')), footer()));
    const box = document.getElementById('detail');
    const back = h('p', { class: 'back' }, h('a', { href: '/' }, '← Live'));
    try {
      const d = await api(`/api/flashes/${encodeURIComponent(key)}`);
      const revs = h('ol', { class: 'revs' }, ...d.revisions.map((r) => h('li', {},
        h('span', {}, `Revision ${r.revision} · ${r.reason.replace(/_/g, ' ')}`),
        h('small', {}, `${fmt(r.created_at)} · ${r.actor}${r.model ? ` · ${r.model}` : ''}`))));
      if (d.flash.status === 'retracted') {
        box.replaceChildren(back, h('p', { class: 'empty' }, 'This flash was retracted by an editor.'), h('h3', { class: 'day' }, 'History'), revs);
        return;
      }
      const f = d.flash;
      document.title = `${f.headline_en} — India Politics Flash`;
      box.replaceChildren(back, flashItem(f, { detail: true }),
        h('h3', { class: 'day' }, 'Reports'),
        h('ul', { class: 'reports' }, ...[{ ...f.source, headline: f.original_headline, published_at: f.published_at, independent_group: 'primary' }, ...f.related_sources].map((s) =>
          h('li', {}, ext(s.url, s.headline), h('small', {}, `${s.name} · ${fmt(s.published_at)} · independence group: ${s.independent_group}`)))),
        h('h3', { class: 'day' }, 'History'), revs);
    } catch (e) {
      box.replaceChildren(back, h('p', { class: 'empty error' }, `Could not load this flash (${e.message}).`));
    }
  }

  // ── Sources & status (linked from footer only) ──
  async function renderSources() {
    app.replaceChildren(h('div', { class: 'page' }, header(), stateLine(), h('main', { id: 'src' }, h('p', { class: 'empty' }, 'Loading…')), footer()));
    const box = document.getElementById('src');
    try {
      const [src, st] = await Promise.all([api('/api/sources'), api('/api/status')]);
      applyStatus(st);
      box.replaceChildren(h('p', { class: 'back' }, h('a', { href: '/' }, '← Live')),
        h('h3', { class: 'day' }, 'Status'),
        h('dl', { class: 'facts' },
          h('div', { class: 'row' }, h('dt', {}, 'Update service'), h('dd', {}, st.worker_ok ? 'Running' : 'Not reporting')),
          h('div', { class: 'row' }, h('dt', {}, 'Last feed update'), h('dd', {}, st.ingest?.last_successful_poll_at ? `${fmt(st.ingest.last_successful_poll_at)} (${ago(st.ingest.last_successful_poll_at)})` : 'none yet')),
          h('div', { class: 'row' }, h('dt', {}, 'Healthy feeds'), h('dd', {}, `${st.feeds.healthy} of ${st.feeds.enabled}`)),
          h('div', { class: 'row' }, h('dt', {}, 'Data'), h('dd', {}, st.stale ? 'Stale' : 'Fresh'))),
        h('h3', { class: 'day' }, 'Sources'),
        h('ul', { class: 'reports' }, ...src.sources.map((s) => h('li', {}, ext(s.url, s.name),
          h('small', {}, `${LANG_LABEL[s.language] || s.language} · ${s.tier} tier · ${s.enabled ? s.health : 'disabled'}${s.last_success_at ? ` · updated ${ago(s.last_success_at)}` : ''}`)))),
        h('p', { class: 'note' }, 'Tier is an editorial classification, not a fact check. Outlets with the same owner count as one source for verification.'));
    } catch (e) {
      box.replaceChildren(h('p', { class: 'empty error' }, `Could not load sources (${e.message}).`));
    }
  }

  // ── Realtime: SSE, polling fallback ──
  let pollTimer = null, refreshTimer = null, sseFailures = 0;
  const scheduleRefresh = () => { clearTimeout(refreshTimer); refreshTimer = setTimeout(() => { if (document.getElementById('list')) refreshTop(); else if (document.getElementById('social')) loadSocial(); }, 1200); };
  function startPolling() {
    if (pollTimer) return;
    setMode('polling');
    const tick = async () => { try { applyStatus(await api('/api/status')); scheduleRefresh(); if (state.mode === 'offline') setMode('polling'); } catch { setMode('offline'); } };
    tick();
    pollTimer = setInterval(tick, 60_000);
  }
  function connect() {
    if (!('EventSource' in window)) return startPolling();
    const es = new EventSource('/api/stream');
    es.addEventListener('open', () => { sseFailures = 0; setMode('stream'); if (pollTimer) { clearInterval(pollTimer); pollTimer = null; } });
    es.addEventListener('status', (e) => { try { applyStatus(JSON.parse(e.data)); } catch { /* ignore */ } });
    es.addEventListener('flash', scheduleRefresh);
    es.addEventListener('error', () => { if (++sseFailures >= 3) { es.close(); startPolling(); setTimeout(() => { sseFailures = 0; connect(); }, 5 * 60_000); } });
  }

  readUrl();
  const m = location.pathname.match(/^\/flash\/(.+)$/);
  if (m) renderDetail(decodeURIComponent(m[1]));
  else if (location.pathname === '/sources') renderSources();
  else render();
  api('/api/status').then(applyStatus).catch(() => {});
  connect();
  setInterval(renderStatus, 30_000);
  // Social view: re-read posts every 15 minutes (the worker refreshes them on the same cadence).
  setInterval(() => { if (document.getElementById('social')) loadSocial(); }, 15 * 60_000);
  setInterval(() => { if (document.getElementById('list') && window.scrollY < 300 && !document.querySelector('details[open]')) renderList(); }, 60_000);
})();
