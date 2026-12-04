// Structured JSON logger. Never log secrets, API keys, cookies or full article bodies.
const REDACT = /(api[_-]?key|authorization|cookie|password|secret|token)/i;

let sink = null; // optional DB sink set by db layer: (level, msg, ctx) => void

export function setLogSink(fn) { sink = fn; }

function clean(ctx) {
  if (!ctx || typeof ctx !== 'object') return ctx;
  const out = {};
  for (const [k, v] of Object.entries(ctx)) {
    if (REDACT.test(k)) out[k] = '[redacted]';
    else if (v instanceof Error) out[k] = { name: v.name, message: String(v.message).slice(0, 500) };
    else if (typeof v === 'string' && v.length > 1000) out[k] = v.slice(0, 1000) + '…';
    else out[k] = v;
  }
  return out;
}

function log(level, msg, ctx) {
  const c = clean(ctx);
  const line = { t: new Date().toISOString(), level, msg, ...c };
  if (process.env.LOG_SILENT !== '1') {
    (level === 'error' || level === 'warn' ? process.stderr : process.stdout).write(JSON.stringify(line) + '\n');
  }
  if (sink && level !== 'debug') {
    try { sink(level, msg, c); } catch { /* never let logging crash the process */ }
  }
}

export const logger = {
  debug: (m, c) => process.env.LOG_LEVEL === 'debug' && log('debug', m, c),
  info: (m, c) => log('info', m, c),
  warn: (m, c) => log('warn', m, c),
  error: (m, c) => log('error', m, c),
};
