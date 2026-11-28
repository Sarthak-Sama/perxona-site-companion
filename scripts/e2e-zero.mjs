// Zero-config site context e2e (local dev server, file-backed .data).
// Usage: npm run build; PORT=3151 node scripts/dev-server.mjs & node scripts/e2e-zero.mjs
// Generates public/demo-zero/ (gitignored): the demo page without data-manifest. Clears .data/sites first.
import { chromium } from 'playwright';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

const ORIGIN = process.env.ORIGIN || 'http://localhost:3151';
const root = new URL('../public/', import.meta.url);
rmSync(new URL('../.data/sites/', import.meta.url), { recursive: true, force: true });
mkdirSync(new URL('demo-zero/', root), { recursive: true });
const html = readFileSync(new URL('demo/index.html', root), 'utf8')
  .replace(/<script src="\/sdk\/operator.js"[^>]*><\/script>/, '<script src="/sdk/operator.js" async></script>')
  .replace(/(href|src)="(demo\.(css|js))"/g, '$1="/demo/$2"');
if (/data-manifest/.test(html)) throw new Error('demo-zero still has data-manifest');
writeFileSync(new URL('demo-zero/index.html', root), html);

const browser = await chromium.launch();
let failed = 0;
const assert = (c, m) => { if (!c) throw new Error(m); };
async function flow(name, fn) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  const logs = [];
  page.on('console', (m) => logs.push(m.text()));
  page.on('pageerror', (e) => console.log('  [pageerror]', e.message));
  try { await fn(page, logs); console.log(`PASS ${name}`); } catch (e) { failed++; console.log(`FAIL ${name}: ${e.message}`); }
  await ctx.close();
}
const open = async (page, path) => {
  await page.goto(ORIGIN + path);
  await page.waitForFunction(() => window.PerxonaOperator?.tools, null, { timeout: 15000 });
  await page.waitForTimeout(300);
};
const info = (page) => page.evaluate(() => ({ ...window.PerxonaOperator.manifestInfo, ids: window.PerxonaOperator.state.manifest.controls.map((c) => c.id) }));
const find = (page, query) => page.evaluate(async (q) => JSON.parse(await window.PerxonaOperator.tools.find({ query: q })), query);
const post = (body) => fetch(`${ORIGIN}/api/manifest`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
const unblock = (f) => f.matches.filter((m) => /^unblock-/.test(m.id));

{
  const r = await fetch(`${ORIGIN}/api/manifest?site=${encodeURIComponent(ORIGIN)}`);
  if (r.status === 404) console.log('PASS GET site with no manifest -> 404'); else { failed++; console.log('FAIL expected 404, got', r.status); }
}

await flow('a demo with data-manifest still works', async (p, logs) => {
  await open(p, '/demo/#/home');
  const i = await info(p);
  assert(i.source === 'url', 'source ' + i.source);
  assert(i.views > 0 && i.ids.includes('unblock-kenji'), 'manifest not loaded');
  assert(logs.some((l) => /manifest source: url/.test(l)), 'source not logged');
  assert((await find(p, 'blocked accounts')).matches.length, 'find empty');
});

await flow('b zero-config: passive scan (no data-manifest, no site map)', async (p, logs) => {
  await open(p, '/demo-zero/#/home');
  const i = await info(p);
  assert(i.source === 'passive', 'source ' + i.source);
  assert(i.views > 5 && i.controls > 30, `thin scan ${i.views}v ${i.controls}c`);
  assert(logs.some((l) => /manifest source: passive/.test(l)), 'source not logged');
  const f = await find(p, 'blocked accounts');
  assert(unblock(f).length >= 1, 'no unblock controls: ' + JSON.stringify(f.matches.map((m) => m.id)));
  const f2 = await find(p, 'unblock Kenji');
  assert(f2.matches.some((m) => m.id === 'unblock-kenji' && m.danger), 'unblock-kenji not found/danger');
  const sm = await p.evaluate(async () => JSON.parse(await window.PerxonaOperator.tools.site_map({ view: 'settings-privacy' })));
  assert(sm.children?.length, 'site_map has no children for settings-privacy: ' + JSON.stringify(sm).slice(0, 200));
});

await flow('c site-keyed manifest used on reload + merge of missing live controls', async (p, logs) => {
  const demo = JSON.parse(readFileSync(new URL('demo/manifest.json', root), 'utf8'));
  const stored = { ...demo, site: ORIGIN, generatedBy: 'explorer', controls: demo.controls.filter((c) => !/^unblock-/.test(c.id)) };
  const r = await post(stored);
  assert(r.key && r.siteUrl && r.pointer.controls === stored.controls.length, 'POST response ' + JSON.stringify(r));
  const g = await fetch(`${ORIGIN}/api/manifest?site=${encodeURIComponent(ORIGIN)}`);
  assert(g.status === 200 && /max-age=60/.test(g.headers.get('cache-control')), 'GET site ' + g.status + ' ' + g.headers.get('cache-control'));
  assert((await g.json()).controls.length === stored.controls.length, 'GET site returned wrong manifest');
  const s = await fetch(r.siteUrl);
  assert(s.status === 200, '/s/:key.json -> ' + s.status);
  await open(p, '/demo-zero/#/settings/privacy');
  const i = await info(p);
  assert(i.source === 'site', 'source ' + i.source);
  assert(i.added > 0 && i.ids.includes('unblock-kenji'), `merge: added=${i.added}`);
  assert(logs.some((l) => /manifest source: site/.test(l)), 'source not logged');
  assert(unblock(await find(p, 'blocked accounts')).length >= 1, 'no unblock after merge');
  const again = await (await fetch(`${ORIGIN}/api/manifest?site=${encodeURIComponent(ORIGIN)}`)).json();
  assert(again.controls.length === stored.controls.length, 'merge leaked into storage');
});

await browser.close();
console.log(failed ? `${failed} FAILED` : 'ALL PASS');
process.exit(failed ? 1 : 0);
