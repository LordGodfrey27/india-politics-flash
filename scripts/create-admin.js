// Create or reset an admin/reviewer account without putting the password in shell history or code.
// Usage: npm run admin:create -- --username alice --role admin
//   The password is read from the ADMIN_PASSWORD env var if set, otherwise from stdin (first line).
import readline from 'node:readline';
import { openDb, audit } from '../src/db/index.js';
import { hashPassword } from '../src/web/auth.js';
import { config } from '../src/lib/env.js';

const arg = (k) => { const i = process.argv.indexOf(`--${k}`); return i > -1 ? process.argv[i + 1] : null; };
const username = arg('username');
const role = arg('role') || 'admin';
if (!username || !/^[a-zA-Z0-9_.-]{3,60}$/.test(username) || !['admin', 'reviewer'].includes(role)) {
  console.error('Usage: npm run admin:create -- --username <name> [--role admin|reviewer]');
  process.exit(2);
}
let password = process.env.ADMIN_PASSWORD;
if (!password) {
  process.stdout.write('Password (min 12 chars): ');
  const rl = readline.createInterface({ input: process.stdin, terminal: false });
  password = await new Promise((r) => rl.once('line', (l) => { rl.close(); r(l); }));
}
const db = openDb(config.databasePath, 'cli');
const hash = hashPassword(password);
const ex = db.get('SELECT id FROM admin_user WHERE username = ?', username);
if (ex) db.run('UPDATE admin_user SET password_hash = ?, role = ?, disabled = 0 WHERE id = ?', hash, role, ex.id);
else db.run('INSERT INTO admin_user(username, password_hash, role, created_at) VALUES (?,?,?,?)', username, hash, role, new Date().toISOString());
audit(db, 'cli', ex ? 'user_reset' : 'user_create', username, { role });
console.log(`\n${ex ? 'Updated' : 'Created'} ${role} user "${username}".`);
db.close();
