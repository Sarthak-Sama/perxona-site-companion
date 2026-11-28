// Regenerates public/demo/manifest.json (Manifest v2) from the demo HTML (same extractor as /api/crawl).
// Global header/menu controls and views (route = the page path) are re-homed under route "*".
// Flags: --enrich  add LLM intent vocabulary (views desc/keywords/tasks, control keywords) via lib/enrich.js (needs LLM_API_KEY, read from .env.local);
//        --force   with --enrich, redo items that are already enriched.
// Without --enrich, enrichment already present in the old manifest.json is carried over by id so a rebuild never loses it.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { extractManifest } from '../lib/crawl.js';
import { enrichManifest } from '../lib/enrich.js';
for (const line of existsSync(new URL('../.env.local', import.meta.url)) ? readFileSync(new URL('../.env.local', import.meta.url), 'utf8').split('\n') : []) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
  if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
}
const html = readFileSync(new URL('../public/demo/index.html', import.meta.url), 'utf8');
const x = extractManifest(html, 'https://demo.local/demo/');
const GLOBAL = '/demo/';
const rename = (id) => (id === 'demo/site' || id?.startsWith('demo/site/') ? id.replace(/^demo\/site/, 'site') : id);
const fixRoute = (o) => (o.route === GLOBAL ? '*' : o.route);
const manifest = {
  version: 2,
  site: 'Nimbus Cloud',
  generatedBy: 'static',
  routes: x.routes.filter((r) => r.route !== '#/misc'),
  views: x.views.map((v) => ({ ...v, id: rename(v.id), route: fixRoute(v), ...(v.parent ? { parent: rename(v.parent) } : {}) })),
  controls: x.controls.map((c) => ({ ...c, route: fixRoute(c), view: rename(c.view) })),
};
// Drop the unused misc page (and anything inside it).
const miscIds = new Set(manifest.views.filter((v) => v.route === '#/misc').map((v) => v.id));
manifest.views = manifest.views.filter((v) => !miscIds.has(v.id));
manifest.controls = manifest.controls.filter((c) => !miscIds.has(c.view));
const OUT = new URL('../public/demo/manifest.json', import.meta.url);
try { // carry over earlier enrichment
  const old = JSON.parse(readFileSync(OUT, 'utf8'));
  const ov = new Map(old.views.map((v) => [v.id, v])), oc = new Map(old.controls.map((c) => [c.id, c]));
  for (const v of manifest.views) { const o = ov.get(v.id); if (o?.desc) Object.assign(v, { desc: o.desc, keywords: o.keywords, tasks: o.tasks }); }
  for (const c of manifest.controls) { const o = oc.get(c.id); if (o?.keywords) c.keywords = o.keywords; }
  if (old.enrichedAt) manifest.enrichedAt = old.enrichedAt;
} catch {}
let final = manifest;
if (process.argv.includes('--enrich')) {
  const stats = {};
  final = await enrichManifest(manifest, { force: process.argv.includes('--force'), stats });
  console.log(`enrich: ${JSON.stringify(stats)}`);
  if (stats.failed) console.warn('WARNING: some views failed to enrich; re-run with --enrich to fill the gaps');
}
writeFileSync(OUT, JSON.stringify(final));
const kinds = {};
for (const v of final.views) kinds[v.kind] = (kinds[v.kind] || 0) + 1;
console.log(`manifest v2: ${final.views.length} views ${JSON.stringify(kinds)}, ${final.controls.length} controls, ${JSON.stringify(final).length} bytes${final.enrichedAt ? ', enriched' : ''}`);
