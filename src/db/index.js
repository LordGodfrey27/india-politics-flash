import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { config } from '../lib/env.js';
import { setLogSink } from '../lib/logger.js';

const MIGRATIONS_DIR = path.join(path.dirname(new URL(import.meta.url).pathname), 'migrations');

export class Db {
  /** @param {string} file */
  constructor(file) {
    if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
    this.file = file;
    this.raw = new DatabaseSync(file);
    this.raw.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 8000; PRAGMA foreign_keys = ON; PRAGMA synchronous = NORMAL;');
    this._stmts = new Map();
    this._txDepth = 0;
  }
  _stmt(sql) {
    let s = this._stmts.get(sql);
    if (!s) { s = this.raw.prepare(sql); this._stmts.set(sql, s); }
    return s;
  }
  run(sql, ...p) { return this._stmt(sql).run(...p); }
  get(sql, ...p) { return this._stmt(sql).get(...p); }
  all(sql, ...p) { return this._stmt(sql).all(...p); }
  exec(sql) { this.raw.exec(sql); }
  /** Serializable write transaction (BEGIN IMMEDIATE). Nested calls join the outer transaction. */
  tx(fn) {
    if (this._txDepth > 0) return fn();
    this.raw.exec('BEGIN IMMEDIATE');
    this._txDepth++;
    try {
      const r = fn();
      this.raw.exec('COMMIT');
      return r;
    } catch (e) {
      try { this.raw.exec('ROLLBACK'); } catch { /* ignore */ }
      throw e;
    } finally { this._txDepth--; }
  }
  close() { this.raw.close(); }
}

export function migrate(db) {
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
  const applied = new Set(db.all('SELECT version FROM schema_migrations').map((r) => r.version));
  const files = fs.readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort();
  const ran = [];
  for (const f of files) {
    if (applied.has(f)) continue;
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, f), 'utf8');
    db.tx(() => {
      db.exec(sql);
      db.run('INSERT INTO schema_migrations(version, applied_at) VALUES (?, ?)', f, new Date().toISOString());
    });
    ran.push(f);
  }
  return ran;
}

export function pendingMigrations(db) {
  try {
    const applied = new Set(db.all('SELECT version FROM schema_migrations').map((r) => r.version));
    return fs.readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql') && !applied.has(f));
  } catch { return ['(schema_migrations missing)']; }
}

/** Open the application database and attach a bounded log sink for the admin log viewer. */
export function openDb(file = config.databasePath, procName = 'app') {
  const db = new Db(file);
  migrate(db);
  setLogSink((level, msg, ctx) => {
    db.run('INSERT INTO app_log(at, level, proc, msg, ctx_json) VALUES (?,?,?,?,?)',
      new Date().toISOString(), level, procName, String(msg).slice(0, 500), ctx ? JSON.stringify(ctx).slice(0, 2000) : null);
  });
  return db;
}

export function nextSeq(db) {
  db.run("UPDATE meta SET v = CAST(v AS INTEGER) + 1 WHERE k = 'flash_seq'");
  return Number(db.get("SELECT v FROM meta WHERE k = 'flash_seq'").v);
}

export function audit(db, actor, action, target, details) {
  db.run('INSERT INTO admin_audit_log(at, actor, action, target, details_json) VALUES (?,?,?,?,?)',
    new Date().toISOString(), actor, action, target ?? null, details ? JSON.stringify(details) : null);
}

export function raiseAlert(db, level, kind, target, message) {
  // Collapse identical unacknowledged alerts to avoid alert storms.
  const existing = db.get("SELECT id FROM admin_alert WHERE kind = ? AND IFNULL(target,'') = IFNULL(?, '') AND acknowledged = 0", kind, target ?? null);
  if (existing) return existing.id;
  const r = db.run('INSERT INTO admin_alert(at, level, kind, target, message) VALUES (?,?,?,?,?)',
    new Date().toISOString(), level, kind, target ?? null, message);
  return Number(r.lastInsertRowid);
}
