// Regenerates public/demo/manifest.json (Manifest v2) from the demo HTML (same extractor as /api/crawl).
// Global header/menu controls and views (route = the page path) are re-homed under route "*".
import { readFileSync, writeFileSync } from 'node:fs';
import { extractManifest } from '../lib/crawl.js';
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
writeFileSync(new URL('../public/demo/manifest.json', import.meta.url), JSON.stringify(manifest));
const kinds = {};
for (const v of manifest.views) kinds[v.kind] = (kinds[v.kind] || 0) + 1;
console.log(`manifest v2: ${manifest.views.length} views ${JSON.stringify(kinds)}, ${manifest.controls.length} controls, ${JSON.stringify(manifest).length} bytes`);
