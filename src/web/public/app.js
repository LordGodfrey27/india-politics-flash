// Raisina Wire — public client (minimal single-column live page).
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
  const FILTER_KEYS = ['q', 'sentiment', 'stance', 'ministry', 'party', 'state', 'from', 'to', 'watch'];
  const STANCE_LABEL = { favourable: 'Favourable to Govt', unfavourable: 'Unfavourable to Govt', neutral: 'Neutral on Govt', not_applicable: 'Govt not involved' };
  const KEEP_DAYS = 90;
  const istDate = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(d);
  const istTime = (iso) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso));

  // ── Minimal .xlsx writer (no libraries): one sheet, bold frozen header, filters, wrapped text. ──
  const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  const crc32 = (b) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  function zip(files) {
    const enc = new TextEncoder(); const parts = []; const central = []; let off = 0;
    for (const [name, text] of files) {
      const nb = enc.encode(name), db = enc.encode(text), crc = crc32(db);
      const lh = new DataView(new ArrayBuffer(30));
      [[0, 0x04034b50, 4], [4, 20, 2], [6, 0x0800, 2], [8, 0, 2], [10, 0, 2], [12, 0x21, 2], [14, crc, 4], [18, db.length, 4], [22, db.length, 4], [26, nb.length, 2], [28, 0, 2]]
        .forEach(([o, v, s]) => (s === 4 ? lh.setUint32(o, v, true) : lh.setUint16(o, v, true)));
      const ch = new DataView(new ArrayBuffer(46));
      [[0, 0x02014b50, 4], [4, 20, 2], [6, 20, 2], [8, 0x0800, 2], [10, 0, 2], [12, 0, 2], [14, 0x21, 2], [16, crc, 4], [20, db.length, 4], [24, db.length, 4], [28, nb.length, 2], [30, 0, 2], [32, 0, 2], [34, 0, 2], [36, 0, 2], [38, 0, 4], [42, off, 4]]
        .forEach(([o, v, s]) => (s === 4 ? ch.setUint32(o, v, true) : ch.setUint16(o, v, true)));
      parts.push(new Uint8Array(lh.buffer), nb, db); central.push(new Uint8Array(ch.buffer), nb);
      off += 30 + nb.length + db.length;
    }
    const csize = central.reduce((a, b) => a + b.length, 0);
    const end = new DataView(new ArrayBuffer(22));
    [[0, 0x06054b50, 4], [4, 0, 2], [6, 0, 2], [8, files.length, 2], [10, files.length, 2], [12, csize, 4], [16, off, 4], [20, 0, 2]]
      .forEach(([o, v, s]) => (s === 4 ? end.setUint32(o, v, true) : end.setUint16(o, v, true)));
    return new Blob([...parts, ...central, new Uint8Array(end.buffer)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  }
  const xesc = (v) => String(v ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').slice(0, 32000);
  const colName = (i) => { let s = ''; for (i++; i; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s; return s; };
  function xlsx(headers, rows, widths, linkCol) {
    const cell = (v, r, c, style) => {
      const ref = `${colName(c)}${r}`;
      if (c === linkCol && v) return `<c r="${ref}" t="str" s="3"><f>HYPERLINK("${xesc(v).replace(/&quot;/g, '""')}","Open")</f><v>Open</v></c>`;
      return `<c r="${ref}" t="inlineStr" s="${style}"><is><t xml:space="preserve">${xesc(v)}</t></is></c>`;
    };
    const sheetRows = [`<row r="1">${headers.map((v, c) => cell(v, 1, c, 1)).join('')}</row>`,
      ...rows.map((row, i) => `<row r="${i + 2}">${row.map((v, c) => cell(v, i + 2, c, 2)).join('')}</row>`)].join('');
    const last = `${colName(headers.length - 1)}${rows.length + 1}`;
    const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${sheetRows}</sheetData><autoFilter ref="A1:${last}"/></worksheet>`;
    return zip([
      ['[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>'],
      ['_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'],
      ['xl/workbook.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Raisina Wire" sheetId="1" r:id="rId1"/></sheets></workbook>'],
      ['xl/_rels/workbook.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>'],
      ['xl/styles.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><u/><sz val="11"/><color rgb="FF1F3A68"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF1F3A68"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf><xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="top"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>'],
      ['xl/worksheets/sheet1.xml', sheet],
    ]);
  }
  const VER_TEXT = { official_confirmation: 'Official confirmation', corroborated: 'Corroborated', single_source: 'Single source', unverified_single_source: 'Single source', disputed: 'Disputed', needs_review: 'Under review' };
  function downloadExcel(flashes) {
    const when = (f) => f.published_at || f.updated_at;
    const list = [...flashes].sort((a, b) => (Date.parse(when(b)) || 0) - (Date.parse(when(a)) || 0));
    const headers = ['Date (IST)', 'Time (IST)', 'Headline', 'Summary', 'Key points', 'Publisher', 'Author', 'Also reported by', 'Verification', 'Sentiment (event)', 'Coverage of Govt', 'Ministries', 'Urgency', 'Topics', 'States', 'Parties', 'People', 'Original headline', 'Language', 'Link'];
    const rows = list.map((f) => [
      when(f) ? istDate(new Date(when(f))) : '', when(f) ? istTime(when(f)) : '', f.headline_en, f.summary_en,
      (f.key_points || []).map((k) => `• ${k}`).join('\n'), f.source?.name, f.source?.author || '',
      (f.related_sources || []).map((s) => s.name).filter((v, i, a) => a.indexOf(v) === i).join(', '),
      VER_TEXT[f.verification_status] || f.verification_status || '', f.sentiment || 'neutral', f.govt_stance ? STANCE_LABEL[f.govt_stance] : '', (f.ministries || []).join(', '), f.urgency || '',
      (f.topics || []).map((t) => t.replace(/_/g, ' ')).join(', '), (f.states || []).join(', '), (f.entities?.parties || []).join(', '),
      (f.entities?.people || []).join(', '), f.original_headline !== f.headline_en ? f.original_headline : '', f.original_language || '', f.source?.url || '',
    ]);
    const blob = xlsx(headers, rows, [11, 8, 50, 60, 70, 22, 20, 28, 16, 12, 20, 22, 11, 24, 18, 18, 28, 40, 9, 9], headers.length - 1);
    const from = state.filters.from || (list.length ? istDate(new Date(when(list[list.length - 1]))) : istDate(new Date()));
    const to = state.filters.to || (list.length ? istDate(new Date(when(list[0]))) : istDate(new Date()));
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `Raisina-Wire_${from === to ? from : `${from}_to_${to}`}.xlsx`;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }

  const SENT_LABEL = { positive: 'Positive', neutral: 'Neutral', negative: 'Negative' };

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

  const state = { view: 'all', filters: {}, cursor: null, flashes: [], keys: new Set(), status: null, mode: 'connecting', facets: null, pendingNew: 0 };
  const app = document.getElementById('app');

  function readUrl() {
    const p = new URLSearchParams(location.search);
    state.filters = {};
    for (const k of FILTER_KEYS) if (p.get(k)) state.filters[k] = p.get(k);
    state.view = p.get('view') === 'social' ? 'social' : 'all';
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
    for (const [k, v] of [...p]) if (!v) p.delete(k);
    return p.toString();
  };

  // ── Header: wordmark, quiet live status, clock. Staleness is plain text, not a band. ──
  function header() {
    const clock = h('span', { class: 'clock' });
    const tick = () => { clock.textContent = new Intl.DateTimeFormat('en-IN', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date()) + ' IST'; };
    tick(); setInterval(tick, 15_000);
    return h('header', { class: 'top' },
      h('a', { class: 'brand', href: '/' }, 'Raisina Wire'),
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
    const strong = f.verification_status === 'disputed';
    const loc = [...f.states, ...f.entities.locations.filter((l) => !f.states.includes(l))].slice(0, 4);
    const ents = [...f.entities.people, ...f.entities.parties, ...f.entities.organizations].slice(0, 8);
    const showOrig = f.original_language !== 'en' || f.original_headline !== f.headline_en;
    const sources = [f.source, ...f.related_sources];
    const row = (k, ...v) => h('div', { class: 'row' }, h('dt', {}, k), h('dd', {}, ...v));
    // Only show facts that add something: skip unknowns, defaults and boilerplate.
    const known = (v) => v && !/^unknown/i.test(String(v));
    const noteText = (f.caveat || '').split(/(?<=\.)\s+/).filter((x) => x && !/Publication time unknown|Automated summary unavailable|English translation pending|replaced with the fetch time|UNVERIFIED high-stakes/i.test(x)).join(' ');
    const more = h('dl', { class: 'facts' },
      known(f.why_it_matters) && !/automated analysis unavailable|Unknown from available reporting/i.test(f.why_it_matters) ? row('Why it matters', f.why_it_matters) : null,
      showOrig ? row(`Original (${LANG_LABEL[f.original_language] || f.original_language})`, h('span', { lang: f.original_language }, f.original_headline)) : null,
      f.published_at ? row('Published', fmt(f.published_at)) : null,
      f.event_at ? row('Event time', fmt(f.event_at)) : null,
      f.revision > 1 ? row('Updated', `${fmt(f.updated_at)} · revision ${f.revision}`) : null,
      loc.length ? row('Location', loc.join(', ')) : null,
      ents.length ? row('Entities', ents.join(', ')) : null,
      f.topics.some((t) => t !== 'other_politics') ? row('Topic', f.topics.filter((t) => t !== 'other_politics').map((t) => TOPIC_LABEL[t] || t).join(', ')) : null,
      f.verification_status !== 'unverified_single_source' ? row('Verification', VER_LONG[f.verification_status]) : null,
      f.sentiment && f.sentiment !== 'neutral' ? row('Sentiment', `${SENT_LABEL[f.sentiment]} (tone of the reported event)`) : null,
      f.govt_stance && f.govt_stance !== 'not_applicable' ? row('Coverage of Govt', STANCE_LABEL[f.govt_stance]) : null,
      f.ministries?.length ? row('Ministry', f.ministries.join(', ')) : null,
      sources.length > 1 ? row('Timeline', h('ol', { class: 'timeline' }, ...sources
        .map((s, i) => ({ s, t: i === 0 ? f.published_at : s.published_at }))
        .sort((a, b) => (Date.parse(a.t) || Infinity) - (Date.parse(b.t) || Infinity))
        .map(({ s, t }, i) => h('li', {}, h('span', { class: 'tl-t' }, t ? `${hm(t)}${dayLabel(t) !== dayLabel(f.published_at || t) ? ` (${dayLabel(t)})` : ''}` : '—'), ' ',
          ext(s.url, s.name), i === 0 ? h('span', { class: 'first' }, ' · broke first') : null)))) : null,
      row(sources.length > 1 ? `Sources (${sources.length})` : 'Source', h('span', { class: 'srcs' }, ...sources.map((s, i) => [i ? ', ' : '', ext(s.url, s.name)]))),
      noteText && !strong ? row('Note', noteText) : null,
      !detail ? row('', h('a', { href: `/flash/${encodeURIComponent(f.event_key)}` }, 'Full record and revision history')) : null);
    return h('article', { class: `flash${f.urgency === 'breaking' ? ' breaking' : ''}`, 'data-key': f.event_key, 'aria-labelledby': `h-${f.event_key}` },
      h('time', { class: 'when', datetime: f.published_at || '' }, hm(f.published_at)),
      h('div', { class: 'body' },
        h('p', { class: 'meta' },
          f.urgency !== 'routine' ? h('span', { class: `urg ${f.urgency}` }, f.urgency === 'breaking' ? 'Breaking' : 'Developing') : null,
          h('span', {}, f.source.name + (f.related_sources.length ? ` +${f.related_sources.length}` : '')),
          f.source.author ? h('span', { class: 'byline' }, `By ${f.source.author}`) : null,
          f.govt_stance === 'favourable' || f.govt_stance === 'unfavourable' ? h('span', { class: `stance s-${f.govt_stance}`, title: 'How this coverage reflects on the Union Government' }, f.govt_stance === 'favourable' ? 'Govt +' : 'Govt −') : null,
          f.verification_status !== 'unverified_single_source' ? h('span', { class: `ver v-${f.verification_status}`, title: VER_LONG[f.verification_status] }, VER_LABEL[f.verification_status]) : null,
          f.published_at ? h('span', {}, ago(f.published_at)) : h('span', {}, 'time unknown'),
          f.is_demo ? h('span', { class: 'demo', title: 'Fictional sample data, not news' }, 'Demo') : null,
),
        h('h2', { id: `h-${f.event_key}` }, detail ? f.headline_en : h('a', { href: `/flash/${encodeURIComponent(f.event_key)}` }, f.headline_en)),
        isPlaceholderSummary(f) ? null : h('p', { class: 'summary' }, f.summary_en),
        strong ? h('p', { class: 'caution' }, (f.caveat || '').split(/(?<=\.)\s+/).filter((x) => !/Automated summary unavailable|Publication time unknown|English translation pending|replaced with the fetch time|UNVERIFIED high-stakes/i.test(x)).join(' ')) : null,
        f.key_points?.length ? h('details', { class: 'kp', open: detail || null }, h('summary', {}, 'Summary'),
          h('ul', { class: 'points' }, ...f.key_points.map((k) => h('li', {}, k)))) : null,
        detail ? more : h('details', {}, h('summary', {}, 'Details'), more)));
  }

  // ── Search and sentiment (News) / views ──
  function controls() {
    let t;
    const seg = (key, current, options) => h('div', { class: 'seg', role: 'group' }, ...options.map(([v, l]) =>
      h('button', { type: 'button', 'aria-pressed': String((current || '') === v), onclick: () => setFilter(key, v) }, l)));
    return h('form', { class: 'controls', role: 'search', onsubmit: (e) => e.preventDefault() },
      state.view === 'social' ? null : h('div', { class: 'searchline' },
        h('input', { type: 'search', 'aria-label': 'Search', placeholder: 'Search political news', value: state.filters.q || '', maxlength: '100',
          oninput: (e) => { clearTimeout(t); t = setTimeout(() => setFilter('q', e.target.value.trim()), 350); } })),
      state.view === 'social' ? null : dateControls(),
      h('div', { class: 'bar' },
        h('div', { class: 'seg views', role: 'group', 'aria-label': 'View' },
          h('button', { type: 'button', 'aria-pressed': String(state.view === 'all'), onclick: () => { state.view = 'all'; render(); } }, 'News'),
          h('button', { type: 'button', 'aria-pressed': String(state.view === 'social'), onclick: () => { state.view = 'social'; render(); } }, 'Social')),
        state.view !== 'all' ? null : h('div', { class: 'sentiment' }, h('span', { class: 'lbl' }, 'Sentiment'),
          seg('sentiment', state.filters.sentiment, [['', 'All'], ['positive', 'Positive'], ['neutral', 'Neutral'], ['negative', 'Negative']]))),
      state.view !== 'all' ? null : h('div', { class: 'bar bar2' },
        h('div', { class: 'sentiment' }, h('span', { class: 'lbl' }, 'Coverage of Govt'),
          seg('stance', state.filters.stance, [['', 'All'], ['favourable', 'Favourable'], ['neutral', 'Neutral'], ['unfavourable', 'Unfavourable']])),
        selectsEl()),
    );
  }
  const selectsEl = () => h('div', { class: 'selects' }, select('ministry', 'All ministries', 'ministries'), select('party', 'All parties', 'parties'), select('state', 'All states', 'states'));
  function select(key, allLabel, facet) {
    const counts = state.facets?.[facet] || {};
    const cur = state.filters[key] || '';
    const opts = Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 40).map(([k]) => k);
    if (cur && !opts.includes(cur)) opts.unshift(cur);
    return h('select', { 'aria-label': allLabel.replace('All ', 'Filter by '), onchange: (e) => setFilter(key, e.target.value) },
      h('option', { value: '' }, allLabel), ...opts.map((o) => h('option', { value: o, selected: o === cur || null }, counts[o] ? `${o} (${counts[o]})` : o)));
  }
  function dateControls() {
    const today = istDate(new Date());
    const min = istDate(new Date(Date.now() - (KEEP_DAYS - 1) * 86400_000));
    const f = state.filters;
    const setRange = (from, to) => {
      if (from && to && from > to) [from, to] = [to, from];
      for (const [k, v] of [['from', from], ['to', to]]) { if (v) state.filters[k] = v; else delete state.filters[k]; }
      render();
    };
    const input = (k, label) => h('label', { class: 'date' }, h('span', { class: 'lbl' }, label),
      h('input', { type: 'date', min, max: today, value: f[k] || '', 'aria-label': `${label} date`,
        onchange: (e) => { const v = e.target.value; if (k === 'from') setRange(v, f.to || (v ? today : '')); else setRange(f.from || v, v); } }));
    const busy = { v: false };
    return h('div', { class: 'dates' },
      input('from', 'From'), input('to', 'To'),
      f.from || f.to ? h('button', { type: 'button', class: 'text', onclick: () => setRange('', '') }, 'Clear dates') : null,
      h('button', { type: 'button', class: 'dl', title: 'Download the stories shown (with the current dates, search and sentiment) as an Excel file',
        onclick: async (e) => {
          if (busy.v) return; busy.v = true; const b = e.currentTarget; const txt = b.textContent; b.textContent = 'Preparing…';
          try { downloadExcel(await allMatching()); } catch (err) { alert(`Download failed: ${err.message}`); } finally { busy.v = false; b.textContent = txt; }
        } }, 'Download Excel'));
  }
  async function allMatching() {
    let out = [...state.flashes]; let cursor = state.cursor; let guard = 0;
    while (cursor && guard++ < 100) {
      const r = await api(`/api/flashes?${queryString({ limit: 100, before: cursor })}`);
      out = out.concat(r.flashes); cursor = r.next_cursor;
    }
    return out;
  }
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
      list.replaceChildren(h('p', { class: 'empty' }, Object.keys(state.filters).length ? 'Nothing matches.' : 'No flashes yet.'));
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
    const list = document.getElementById('list');
    if (reset && list && !state.flashes.length) list.replaceChildren(h('p', { class: 'empty' }, 'Loading…'));
    try {
      const [r, fc] = await Promise.all([
        api(`/api/flashes?${queryString({ limit: 30, ...(reset ? {} : { before: state.cursor }) })}`),
        reset ? api(`/api/facets?${queryString()}`).catch(() => null) : Promise.resolve(state.facets),
      ]);
      if (token !== loadToken) return;
      const facetsChanged = reset && JSON.stringify(fc) !== JSON.stringify(state.facets);
      state.facets = fc;
      if (facetsChanged) { const c = document.querySelector('.selects'); if (c) c.replaceWith(selectsEl()); }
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
      document.title = `${f.headline_en} — Raisina Wire`;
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
  // Social view: re-read posts every 5 minutes (the worker refreshes them on the same cadence).
  setInterval(() => { if (document.getElementById('social')) loadSocial(); }, 5 * 60_000);
  setInterval(() => { if (document.getElementById('list') && window.scrollY < 300 && !document.querySelector('details[open]')) renderList(); }, 60_000);
})();
