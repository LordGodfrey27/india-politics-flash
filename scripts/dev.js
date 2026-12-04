// Local development: run migrations, then the web server and the worker as two separate processes.
import { spawn, spawnSync } from 'node:child_process';

const node = process.execPath;
const flags = ['--disable-warning=ExperimentalWarning'];
const m = spawnSync(node, [...flags, 'src/db/migrate.js'], { stdio: 'inherit' });
if (m.status !== 0) process.exit(m.status);
const procs = [
  spawn(node, [...flags, 'src/web/server.js'], { stdio: 'inherit' }),
  spawn(node, [...flags, 'src/worker/index.js'], { stdio: 'inherit' }),
];
const stop = () => { for (const p of procs) p.kill('SIGTERM'); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
for (const p of procs) p.on('exit', (code) => { if (code) { console.error(`child exited with ${code}`); stop(); process.exitCode = code; } });
