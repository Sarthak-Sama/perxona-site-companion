// Run the in-browser explorer headlessly.
// Usage: node scripts/explore.mjs <url> [out.json] [--viewport=1280x900] [--sdk=<url of operator.js>] [--max-pages=30]
//
// The explorer runs inside the page (SDK `explore()`); this CLI drives it. If the page does not include the SDK, it is injected
// with page.addScriptTag. Single-page sites (hash or pushState routing) are explored in one pass. Multi-page sites (every link
// is a full page load) come back from the in-page explorer with the other pages listed as `unvisited`; the CLI, and only the
// CLI, then loads each same-origin page itself, explores it, and merges everything into one ManifestV2.
import { chromium } from 'playwright';
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const normPath = (p) => p.replace(/\/index\.html?$/, '/');
const keyOf = (u) => { const x = new URL(u); return x.origin + normPath(x.pathname); };

async function ensureSdk(page, sdkUrl) {
  const ready = (ms) => page.waitForFunction(() => window.PerxonaOperator?.explore, null, { timeout: ms }).then(() => true, () => false);
  const tagged = await page.evaluate(() => !!document.querySelector('script[src*="operator.js"]'));
  if (!(await ready(tagged ? 15000 : 500))) {
    // The page does not include the SDK (or it failed to load): inject it.
    await page.addScriptTag({ url: sdkUrl || new URL('/sdk/operator.js', page.url()).href });
    if (!(await ready(20000))) throw new Error(`SDK did not start on ${page.url()}`);
  }
  await page.waitForTimeout(300);
}

/** Merge one page's ManifestV2 into the accumulated one. Shared chrome (header/nav views and controls repeated on every page) is kept once. */
function merge(acc, m) {
  for (const r of m.routes) {
    const ex = acc.routes.find((x) => x.route === r.route);
    if (!ex) acc.routes.push(r);
    else if (m.views.some((v) => v.kind === 'page' && v.route === r.route)) ex.title = r.title;
  }
  const lab = (c) => `${c.label}|${c.role}|${c.selector}`;
  const viewSig = (v) => `${v.kind}|${v.title}|${m.controls.filter((c) => c.view === v.id).map((c) => c.label).sort().join(',')}`;
  const have = new Set(acc.views.map((v) => v.sig).filter(Boolean)); // only views from EARLIER pages count as shared chrome
  const skipped = new Set();
  for (const v of m.views) {
    if (acc.views.some((x) => x.id === v.id)) { skipped.add(v.id); continue; }
    if (v.kind !== 'page') {
      const sig = viewSig(v);
      if ((v.parent && skipped.has(v.parent)) || (have.has(sig) && !sig.endsWith('|'))) { skipped.add(v.id); continue; }
      v.sig = sig;
    }
    acc.views.push(v);
  }
  const ctlSeen = new Set(acc.controls.map(lab));
  const ids = new Set(acc.controls.map((c) => c.id));
  for (const c of m.controls) {
    if (skipped.has(c.view) || ids.has(c.id)) continue;
    const pageLevel = m.views.find((v) => v.id === c.view)?.kind === 'page';
    if (pageLevel && ctlSeen.has(lab(c))) continue; // same header/nav control as on an earlier page
    ctlSeen.add(lab(c)); ids.add(c.id); acc.controls.push(c);
  }
}

/**
 * Explore a site starting at `url`. Returns one merged ManifestV2.
 * opts: { viewport, sdkUrl, maxPages, log, initScript (string injected into every page), afterPage(page, manifest) (called after each page's explore, for tests) }
 */
export async function exploreSite(browser, url, opts = {}) {
  const { viewport = { width: 1280, height: 900 }, sdkUrl, maxPages = 30, log = () => {}, initScript, afterPage } = opts;
  const ctx = await browser.newContext({ viewport });
  if (initScript) await ctx.addInitScript(initScript);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => log('[pageerror]', e.message));
  const acc = { version: 2, site: new URL(url).origin, generatedBy: 'explorer', routes: [], views: [], controls: [] };
  const visited = new Set();
  const todo = [url];
  let pages = 0;
  try {
    while (todo.length && pages < maxPages) {
      const next = todo.shift();
      const key = keyOf(next);
      if (visited.has(key)) continue;
      visited.add(key);
      await page.goto(next);
      await ensureSdk(page, sdkUrl);
      const m = await page.evaluate(() => window.PerxonaOperator.explore());
      pages++;
      await afterPage?.(page, m);
      visited.add(keyOf(page.url()));
      merge(acc, m);
      log(`  page ${pages}: ${next}  views=${m.views.length} controls=${m.controls.length} unvisited=${(m.unvisited || []).length}`);
      for (const r of m.unvisited || []) {
        const abs = new URL(r, page.url()).href;
        if (!visited.has(keyOf(abs))) todo.push(abs);
      }
    }
  } finally {
    await ctx.close();
  }
  // Anything still not visited (page cap) stays listed.
  const left = todo.map((u) => new URL(u).pathname).filter((p, i, a) => a.indexOf(p) === i && !acc.views.some((v) => v.kind === 'page' && v.route === normPath(p)));
  if (left.length) acc.unvisited = left;
  for (const v of acc.views) delete v.sig;
  return acc;
}

export function summarize(manifest) {
  const byKind = {};
  for (const v of manifest.views) byKind[v.kind] = (byKind[v.kind] || 0) + 1;
  return `routes: ${manifest.routes.length}  views: ${manifest.views.length} (${Object.entries(byKind).map(([k, n]) => `${k}=${n}`).join(', ')})  controls: ${manifest.controls.length}  bytes: ${JSON.stringify(manifest).length}`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const flag = (n) => args.find((a) => a.startsWith(`--${n}=`))?.split('=')[1];
  const [url, out = 'explore-out.json'] = args.filter((a) => !a.startsWith('--'));
  if (!url) { console.error('usage: node scripts/explore.mjs <url> [out.json] [--viewport=WxH] [--sdk=url] [--max-pages=N]'); process.exit(1); }
  const [w, h] = (flag('viewport') || '1280x900').split('x').map(Number);
  const browser = await chromium.launch();
  const t0 = Date.now();
  const manifest = await exploreSite(browser, url, { viewport: { width: w, height: h }, sdkUrl: flag('sdk'), maxPages: Number(flag('max-pages') || 30), log: console.log });
  const ms = Date.now() - t0;
  await browser.close();
  writeFileSync(out, JSON.stringify(manifest, null, 2));
  console.log(`${summarize(manifest)}  time: ${ms} ms`);
  if (manifest.unvisited?.length) console.log('unvisited path routes:', manifest.unvisited.join(', '));
  console.log(`start url: ${url}\nwrote ${out}`);
}
