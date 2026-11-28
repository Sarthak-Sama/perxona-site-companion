// Headless e2e for the DOM action layer against public/demo. Usage: PORT=3125 node scripts/dev-server.mjs & node scripts/e2e-dom.mjs
import { chromium } from 'playwright';

const BASE = process.env.BASE || 'http://localhost:3125/demo/?pxo-debug';
const browser = await chromium.launch();
let failed = 0;

async function newPage(hash = '#/home') {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.on('pageerror', (e) => console.log('  [pageerror]', e.message));
  await page.goto(BASE + hash);
  await page.waitForFunction(() => window.PerxonaOperator?.tools, null, { timeout: 15000 });
  await page.waitForTimeout(300);
  return page;
}
// call a tool inside the page, parse its JSON result
const call = (page, name, params = {}) =>
  page.evaluate(async ([n, p]) => JSON.parse(await window.PerxonaOperator.tools[n](p)), [name, params]);
const yes = (page) => page.evaluate(() => window.PerxonaOperator.noteUserYes());
const ok = (r, what) => { if (!r || r.ok === false || r.error) throw new Error(`${what}: ${JSON.stringify(r).slice(0, 300)}`); return r; };
const assert = (c, m) => { if (!c) throw new Error(m); };

async function flow(name, fn, hash) {
  const page = await newPage(hash);
  try { await fn(page); console.log(`PASS ${name}`); }
  catch (e) { failed++; console.log(`FAIL ${name}: ${e.message}`); }
  finally { await page.close(); }
}

await flow('1 find+read blocked accounts', async (p) => {
  const f = await call(p, 'find', { query: 'blocked accounts' });
  assert(f.matches.some((m) => m.id === 'blocked-accounts-toggle'), 'find missed toggle: ' + JSON.stringify(f.matches.map((m) => m.id)));
  const r = await call(p, 'read', { target: 'blocked-accounts-toggle' });
  assert(/Kenji/.test(r.text), 'read text lacks Kenji: ' + JSON.stringify(r).slice(0, 200));
});

await flow('2 unblock-kenji confirm', async (p) => {
  const r1 = await call(p, 'act', { target: 'unblock-kenji', action: 'click' });
  assert(r1.status === 'NEEDS_CONFIRMATION', 'expected NEEDS_CONFIRMATION: ' + JSON.stringify(r1));
  assert(await p.locator('#blocked-kenji').count() === 1, 'row removed before confirmation');
  const r0 = await call(p, 'act', { target: 'unblock-kenji', action: 'click', confirmed: true });
  assert(r0.status === 'NEEDS_CONFIRMATION', 'confirmed:true alone must not be enough');
  await yes(p);
  ok(await call(p, 'act', { target: 'unblock-kenji', action: 'click', confirmed: true }), 'act confirmed');
  assert(await p.locator('#blocked-kenji').count() === 0, 'row still exists');
});

await flow('3 dark mode toggle', async (p) => {
  ok(await call(p, 'act', { target: 'theme-dark-mode', action: 'toggle' }), 'toggle');
  assert(await p.getAttribute('[data-op="theme-dark-mode"]', 'aria-checked') === 'true', 'aria-checked not true');
  assert(await p.evaluate(() => document.documentElement.getAttribute('data-theme')) === 'dark', 'data-theme not dark');
});

await flow('4 create API key', async (p) => {
  ok(await call(p, 'act', { target: 'key-create-open', action: 'click' }), 'open');
  ok(await call(p, 'act', { target: 'key-name', action: 'fill', value: 'CI read-only' }), 'fill');
  ok(await call(p, 'act', { target: 'key-scope', action: 'select', value: 'read-only' }), 'select');
  const r1 = await call(p, 'act', { target: 'key-create', action: 'click' });
  assert(r1.status === 'NEEDS_CONFIRMATION', 'expected NEEDS_CONFIRMATION: ' + JSON.stringify(r1));
  await yes(p);
  ok(await call(p, 'act', { target: 'key-create', action: 'click', confirmed: true }), 'create');
  assert(await p.locator('#keys-body tr', { hasText: 'CI read-only' }).count() === 1, 'new key row missing');
});

await flow('5 change plan to annual', async (p) => {
  ok(await call(p, 'act', { target: 'change-plan', action: 'click' }), 'open');
  ok(await call(p, 'act', { target: 'billing-annual', action: 'select' }), 'select annual');
  const r1 = await call(p, 'act', { target: 'billing-confirm', action: 'click' });
  assert(r1.status === 'NEEDS_CONFIRMATION', 'expected NEEDS_CONFIRMATION: ' + JSON.stringify(r1));
  await yes(p);
  ok(await call(p, 'act', { target: 'billing-confirm', action: 'click', confirmed: true }), 'confirm');
  const t = await p.textContent('#plan-summary');
  assert(/Annual/.test(t), 'plan card: ' + t);
});

await flow('6 store filter+sort', async (p) => {
  await call(p, 'go_to', { route: '#/store' });
  ok(await call(p, 'act', { target: 'filter-max-price', action: 'fill', value: '150000' }), 'fill');
  ok(await call(p, 'act', { target: 'store-sort', action: 'select', value: 'weight' }), 'sort');
  const rows = await p.$$eval('#product-grid .product:not([hidden])', (els) => els.map((e) => [+e.dataset.price, +e.dataset.weight]));
  assert(rows.length > 0, 'no visible products');
  assert(rows.every(([pr]) => pr <= 150000), 'price > 150000 visible: ' + JSON.stringify(rows));
  assert(rows.every((r, i) => !i || rows[i - 1][1] <= r[1]), 'not sorted by weight: ' + JSON.stringify(rows));
  assert(await p.inputValue('#f-store-sort') === 'weight-asc', 'sort value not weight-asc');
});

await flow('7a fuzzy: act "Dark mode"', async (p) => {
  ok(await call(p, 'act', { target: 'Dark mode', action: 'toggle' }), 'toggle');
  assert(await p.getAttribute('[data-op="theme-dark-mode"]', 'aria-checked') === 'true', 'not toggled');
});

await flow('7b fuzzy: find "annual billing"', async (p) => {
  const f = await call(p, 'find', { query: 'annual billing' });
  const ids = f.matches.map((m) => m.id);
  assert(ids.slice(0, 3).includes('billing-annual'), 'top3: ' + JSON.stringify(ids));
});

await flow('8 bogus target is notFound, not fuzzy-matched', async (p) => {
  const r = await call(p, 'act', { target: 'nonexistent-zzz', action: 'click' });
  assert(r.ok === false && /No element matches/.test(r.error || ''), 'expected notFound: ' + JSON.stringify(r).slice(0, 200));
  assert(Array.isArray(r.suggestions), 'no suggestions array');
});

await browser.close();
console.log(failed ? `\n${failed} flow(s) FAILED` : '\nALL PASS');
process.exit(failed ? 1 : 0);
