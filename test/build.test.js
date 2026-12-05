import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('site build succeeds in both modes and the page script parses', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'site-'));
  execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', 'scripts/build-standalone.js', '--static', dir], { stdio: 'pipe' });
  const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
  for (const m of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) assert.doesNotThrow(() => new Function(m[1]), 'inline script must parse');
  assert.ok(fs.existsSync(path.join(dir, 'manifest.webmanifest')));
  execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', 'scripts/build-standalone.js'], { stdio: 'pipe' });
});
