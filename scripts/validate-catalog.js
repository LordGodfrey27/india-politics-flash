// Usage: npm run validate:catalog [path]
import { loadCatalog } from '../src/pipeline/catalog.js';
import { config } from '../src/lib/env.js';

const file = process.argv[2] || config.catalogPath;
const r = loadCatalog(file);
console.log(`Catalog: ${file}`);
console.log(`Valid feeds: ${r.feeds.length} (${r.feeds.filter((f) => f.enabled && !f.is_fallback).length} enabled, ${r.feeds.filter((f) => f.is_fallback).length} fallback)`);
const byLang = {};
for (const f of r.feeds) byLang[f.language] = (byLang[f.language] || 0) + 1;
console.log(`By language: ${JSON.stringify(byLang)}`);
const byPub = {};
for (const f of r.feeds) (byPub[f.publisher] ||= []).push(f.id);
console.log('Independence groups (publisher/owner):');
for (const [p, ids] of Object.entries(byPub)) console.log(`  ${p}: ${ids.join(', ')}`);
for (const w of r.warnings) console.log(`WARN  ${w}`);
for (const e of r.errors) console.log(`ERROR ${e}`);
process.exitCode = r.errors.length ? 1 : 0;
