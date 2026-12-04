// Small, strict, non-validating XML parser for RSS/Atom.
// - Never expands DOCTYPE-defined entities (no XXE / billion-laughs).
// - Throws XmlError on malformed structure (callers fail closed).

export class XmlError extends Error {
  constructor(msg, pos) { super(`${msg} at ${pos}`); this.name = 'XmlError'; this.pos = pos; }
}

const XML_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
// Common HTML entities that real-world feeds use incorrectly; tolerated.
const HTML_ENTITIES = {
  nbsp: ' ', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', ndash: '–',
  mdash: '—', hellip: '…', copy: '©', reg: '®', trade: '™', rupee: '₹', bull: '•',
};

export function decodeEntities(s) {
  if (!s || s.indexOf('&') === -1) return s;
  return s.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z][a-zA-Z0-9]*);/g, (m, e) => {
    if (e[0] === '#') {
      const cp = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      if (!Number.isFinite(cp) || cp < 0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return '';
      return String.fromCodePoint(cp);
    }
    return XML_ENTITIES[e] ?? HTML_ENTITIES[e] ?? m;
  });
}

function isNameChar(c) {
  return /[A-Za-z0-9_:.\-·À-￿]/.test(c);
}

/**
 * @typedef {{name:string, attrs:Record<string,string>, children:XmlNode[], text:string}} XmlNode
 * @param {string} input
 * @returns {XmlNode} root element
 */
export function parseXml(input) {
  if (typeof input !== 'string') throw new XmlError('Input is not a string', 0);
  let s = input.replace(/^﻿/, '');
  let i = 0;
  const n = s.length;
  const root = { name: '#document', attrs: {}, children: [], text: '' };
  const stack = [root];
  let sawRoot = false;

  while (i < n) {
    const lt = s.indexOf('<', i);
    const textEnd = lt === -1 ? n : lt;
    if (textEnd > i) {
      const raw = s.slice(i, textEnd);
      const top = stack[stack.length - 1];
      if (top === root) {
        if (raw.trim()) throw new XmlError('Text outside root element', i);
      } else top.text += decodeEntities(raw);
    }
    if (lt === -1) break;
    i = lt;
    if (s.startsWith('<!--', i)) {
      const e = s.indexOf('-->', i + 4);
      if (e === -1) throw new XmlError('Unterminated comment', i);
      i = e + 3;
    } else if (s.startsWith('<![CDATA[', i)) {
      const e = s.indexOf(']]>', i + 9);
      if (e === -1) throw new XmlError('Unterminated CDATA', i);
      const top = stack[stack.length - 1];
      if (top === root) throw new XmlError('CDATA outside root', i);
      top.text += s.slice(i + 9, e);
      i = e + 3;
    } else if (s.startsWith('<?', i)) {
      const e = s.indexOf('?>', i + 2);
      if (e === -1) throw new XmlError('Unterminated processing instruction', i);
      i = e + 2;
    } else if (s.startsWith('<!DOCTYPE', i) || s.startsWith('<!doctype', i)) {
      // Skip DOCTYPE including any internal subset; entities declared there are NOT expanded.
      let depth = 0, j = i + 9;
      for (; j < n; j++) {
        if (s[j] === '[') depth++;
        else if (s[j] === ']') depth--;
        else if (s[j] === '>' && depth <= 0) break;
      }
      if (j >= n) throw new XmlError('Unterminated DOCTYPE', i);
      i = j + 1;
    } else if (s[i + 1] === '/') {
      const e = s.indexOf('>', i);
      if (e === -1) throw new XmlError('Unterminated end tag', i);
      const name = s.slice(i + 2, e).trim();
      const top = stack.pop();
      if (!top || top === root || top.name !== name) {
        throw new XmlError(`Mismatched end tag </${name}> (open: <${top?.name}>)`, i);
      }
      i = e + 1;
    } else {
      // start tag
      let j = i + 1;
      while (j < n && isNameChar(s[j])) j++;
      const name = s.slice(i + 1, j);
      if (!name) throw new XmlError('Invalid tag', i);
      const attrs = {};
      let selfClose = false;
      while (true) {
        while (j < n && /\s/.test(s[j])) j++;
        if (j >= n) throw new XmlError('Unterminated start tag', i);
        if (s[j] === '>') { j++; break; }
        if (s[j] === '/' && s[j + 1] === '>') { selfClose = true; j += 2; break; }
        const as = j;
        while (j < n && isNameChar(s[j])) j++;
        const an = s.slice(as, j);
        if (!an) throw new XmlError('Invalid attribute', j);
        while (j < n && /\s/.test(s[j])) j++;
        if (s[j] !== '=') throw new XmlError(`Attribute ${an} without value`, j);
        j++;
        while (j < n && /\s/.test(s[j])) j++;
        const q = s[j];
        if (q !== '"' && q !== "'") throw new XmlError('Unquoted attribute', j);
        const ve = s.indexOf(q, j + 1);
        if (ve === -1) throw new XmlError('Unterminated attribute', j);
        attrs[an] = decodeEntities(s.slice(j + 1, ve));
        j = ve + 1;
      }
      const node = { name, attrs, children: [], text: '' };
      const parent = stack[stack.length - 1];
      if (parent === root) {
        if (sawRoot) throw new XmlError('Multiple root elements', i);
        sawRoot = true;
      }
      parent.children.push(node);
      if (!selfClose) stack.push(node);
      i = j;
    }
  }
  if (stack.length !== 1) throw new XmlError(`Unclosed element <${stack[stack.length - 1].name}>`, n);
  if (!sawRoot) throw new XmlError('No root element', 0);
  return root.children[0];
}

// Helpers: match by local name, ignoring namespace prefix.
export const localName = (name) => (name.includes(':') ? name.split(':').pop() : name);
export function child(node, ...names) {
  return node.children.find((c) => names.includes(c.name) || names.includes(localName(c.name)));
}
export function childrenNamed(node, ...names) {
  return node.children.filter((c) => names.includes(c.name) || names.includes(localName(c.name)));
}
export function textOf(node, ...names) {
  const c = child(node, ...names);
  return c ? c.text.trim() : '';
}
