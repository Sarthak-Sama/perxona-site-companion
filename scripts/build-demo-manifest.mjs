// Regenerates public/demo/manifest.json from the demo HTML (same extractor as /api/crawl).
import { readFileSync, writeFileSync } from 'node:fs';
import { extractManifest } from '../lib/crawl.js';
const html = readFileSync(new URL('../public/demo/index.html', import.meta.url), 'utf8');
const { routes, controls } = extractManifest(html, 'https://demo.local/demo/');
const manifest = { site: 'Nimbus Cloud', routes: routes.filter((r) => r.route !== '#/misc'), controls: controls.map((c) => (c.route === '/demo/' ? { ...c, route: '*' } : c)) };
writeFileSync(new URL('../public/demo/manifest.json', import.meta.url), JSON.stringify(manifest));
console.log(`manifest: ${manifest.controls.length} controls, ${JSON.stringify(manifest).length} bytes`);
