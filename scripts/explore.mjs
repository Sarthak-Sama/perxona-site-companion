// Run the in-browser explorer headlessly. Usage: node scripts/explore.mjs <url> [out.json]
// The page at <url> must include the SDK script (e.g. http://localhost:3000/demo/).
import { chromium } from 'playwright';
import { writeFileSync } from 'node:fs';

const [url, out = 'explore-out.json'] = process.argv.slice(2);
if (!url) { console.error('usage: node scripts/explore.mjs <url> [out.json]'); process.exit(1); }

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
await page.goto(url);
await page.waitForFunction(() => window.PerxonaOperator?.explore, null, { timeout: 20000 });
await page.waitForTimeout(300);

const t0 = Date.now();
const manifest = await page.evaluate(() => window.PerxonaOperator.explore());
const ms = Date.now() - t0;
const after = page.url();
await browser.close();

writeFileSync(out, JSON.stringify(manifest, null, 2));
const byKind = {};
for (const v of manifest.views) byKind[v.kind] = (byKind[v.kind] || 0) + 1;
console.log(`routes: ${manifest.routes.length}  views: ${manifest.views.length} (${Object.entries(byKind).map(([k, n]) => `${k}=${n}`).join(', ')})  controls: ${manifest.controls.length}  bytes: ${JSON.stringify(manifest).length}  time: ${ms} ms`);
if (manifest.unvisited?.length) console.log('unvisited path routes:', manifest.unvisited.join(', '));
console.log(`start url: ${url}\nend url:   ${after}\nwrote ${out}`);
