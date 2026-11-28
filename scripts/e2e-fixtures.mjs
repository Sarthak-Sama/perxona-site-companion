// Real-world-UI e2e: explorer + DOM action layer on the ARIA-free fixtures and (as a regression guard) the demo.
//   PORT=3171 node scripts/dev-server.mjs &   BASE=http://localhost:3171 node scripts/e2e-fixtures.mjs
// 1. shop-admin: React SPA, pushState routes, class-toggled tabs, portal menu + modal, div toggles, collapsible sidebar.
// 2. docs-site:  multi-page static site, <details> FAQ, hamburger nav (mobile viewport), <dialog> search.
// 3. demo:       explore still finds >= 40 views and clicks nothing destructive.
// Needs the built SDK (npm run build) because the pages load /sdk/operator.js.
import { chromium } from 'playwright';
import { exploreSite, summarize } from './explore.mjs';

const BASE = (process.env.BASE || 'http://localhost:3125').replace(/\/$/, '');
const SHOP = `${BASE}/fixtures/shop-admin/`;
const DOCS = `${BASE}/fixtures/docs-site/`;
const browser = await chromium.launch();
let failed = 0;

const assert = (c, m) => { if (!c) throw new Error(m); };
async function check(name, fn) {
  try { const r = await fn(); console.log(`PASS ${name}${r ? `  (${r})` : ''}`); }
  catch (e) { failed++; console.log(`FAIL ${name}: ${e.message}`); }
}

// every click event (trusted or synthetic) the page sees, so we can prove the explorer never touched a destructive control
const CLICK_SPY = `window.__clicked = [];
addEventListener('click', (e) => { const t = e.target instanceof Element ? e.target.closest('button,a,summary,[role],[data-op],div,span,li') : null;
  if (t) window.__clicked.push({ tag: t.tagName, text: (t.getAttribute('aria-label') || t.innerText || '').trim().slice(0, 60), opens: t.getAttribute('data-target') || t.getAttribute('aria-controls') || '' }); }, true);`;
const DESTRUCTIVE = /\b(delete|remove|destroy|reset|sign ?out|log ?out|pay|purchase|checkout|submit|refund|unblock|revoke)\b/i;

/** Explore a site, collecting destructive-click evidence and leftover-state evidence from each page. */
async function explore(url, viewport, probe) {
  const evidence = { clicks: [], probes: [] };
  const manifest = await exploreSite(browser, url, {
    viewport, maxPages: 10,
    initScript: CLICK_SPY,
    afterPage: async (page) => {
      evidence.clicks.push(...(await page.evaluate(() => window.__clicked)));
      if (probe) evidence.probes.push(await page.evaluate(probe));
    },
  });
  evidence.bad = evidence.clicks.filter((c) => DESTRUCTIVE.test(c.text) && !c.opens && c.tag !== 'SUMMARY');
  return { manifest, evidence };
}

// ---- manifest helpers -------------------------------------------------------------------------------------------
const view = (m, id) => m.views.find((v) => v.id === id);
const viewBy = (m, kind, title) => m.views.find((v) => v.kind === kind && v.title === title);
const ctl = (m, label) => m.controls.find((c) => c.label.replace(/^\W+\s*/, '') === label);
const openerLabels = (m, v) => v.path.map((id) => m.controls.find((c) => c.id === id)?.label ?? `?${id}`);

// ---- page helpers -----------------------------------------------------------------------------------------------
// `?pxo-debug` exposes PerxonaOperator.noteUserYes; the query goes before any hash, the path stays.
const withDebug = (u) => { const x = new URL(u); x.searchParams.set('pxo-debug', '1'); return x.toString(); };
async function openPage(url, manifest, viewport = { width: 1280, height: 900 }) {
  const ctx = await browser.newContext({ viewport });
  await ctx.route('**/fixtures/*/manifest.json', (r) => r.fulfill({ json: manifest }));
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('  [pageerror]', e.message));
  await page.goto(withDebug(url));
  await page.waitForFunction(() => window.PerxonaOperator?.tools, null, { timeout: 20000 });
  await page.waitForTimeout(400);
  return { page, close: () => ctx.close() };
}
const call = (page, name, params = {}) => page.evaluate(async ([n, p]) => JSON.parse(await window.PerxonaOperator.tools[n](p)), [name, params]);
const yes = (page) => page.evaluate(() => window.PerxonaOperator.noteUserYes());

// =================================================================================================================
console.log('\n== shop-admin (React SPA, pushState) ==');
const shop = await explore(SHOP, { width: 1280, height: 900 }, () => ({
  href: location.href, destructive: window.__destructive, modalOpen: !!document.querySelector('.modal-backdrop'),
  menuOpen: !!document.querySelector('.dropdown-menu'), marketOpen: !!document.querySelector('.nav-sub'),
  activeTab: document.querySelector('.tab.active')?.textContent, toggles: [...document.querySelectorAll('.toggle')].length,
}));
const sm = shop.manifest;
console.log('  ' + summarize(sm));

await check('shop: routes incl. ones hidden in the collapsed sidebar section', () => {
  for (const r of ['products', 'orders', 'settings', 'discounts', 'campaigns']) assert(sm.routes.some((x) => x.route.endsWith('/' + r)), `missing route ${r}: ${JSON.stringify(sm.routes.map((x) => x.route))}`);
  assert(!sm.unvisited?.length, 'unvisited: ' + sm.unvisited);
  return `${sm.routes.length} routes`;
});
await check('shop: class-toggled tabs found with content (no aria-controls)', () => {
  for (const t of ['Sales', 'Customers', 'Overview']) {
    const v = viewBy(sm, 'tab', t); assert(v, `no tab view "${t}"`);
    assert(openerLabels(sm, v).join('>') === t, `tab path ${openerLabels(sm, v)}`);
  }
  const exp = ctl(sm, 'Export CSV'); assert(exp && view(sm, exp.view).title === 'Sales', 'Export CSV not under Sales: ' + JSON.stringify(exp));
  assert(ctl(sm, 'Invite customer') && view(sm, ctl(sm, 'Invite customer').view).title === 'Customers', 'Invite customer not under Customers');
  assert(ctl(sm, 'Refresh stats') && view(sm, ctl(sm, 'Refresh stats').view).title === 'Overview', 'initially-active tab content missing');
});
await check('shop: portal dropdown menu + portal modal found (whole-body diff)', () => {
  const menu = viewBy(sm, 'menu', 'Quick actions'); assert(menu, 'no menu view');
  const modal = viewBy(sm, 'dialog', 'New product'); assert(modal, 'no dialog view');
  assert(modal.parent === menu.id, 'dialog should sit under the menu');
  assert(openerLabels(sm, modal).join('>') === 'Quick actions ▾>New product', 'modal path: ' + openerLabels(sm, modal));
  assert(ctl(sm, 'Product name')?.view === modal.id && ctl(sm, 'Save product')?.view === modal.id, 'modal controls missing');
});
await check('shop: collapsible sidebar section is an accordion with its links', () => {
  const v = viewBy(sm, 'accordion', 'Marketing'); assert(v, 'no Marketing view');
  assert(ctl(sm, 'Discounts')?.view === v.id && ctl(sm, 'Campaigns')?.view === v.id, 'links not in Marketing');
});
await check('shop: div toggles are switches with row labels (preceding + following text)', () => {
  for (const l of ['Email notifications', 'Maintenance mode', 'Auto-publish new products']) assert(ctl(sm, l)?.role === 'switch', `${l}: ${JSON.stringify(ctl(sm, l))}`);
});
await check('shop: Delete store / Refund / Sign out marked danger', () => {
  for (const l of ['Delete store', 'Refund', 'Sign out']) assert(ctl(sm, l)?.danger, `${l} not danger`);
});
await check('shop: explorer clicked nothing destructive and restored the app', () => {
  assert(shop.evidence.bad.length === 0, 'destructive clicks: ' + JSON.stringify(shop.evidence.bad));
  const p = shop.evidence.probes[0];
  assert(p.destructive.length === 0, 'app saw destructive handlers: ' + p.destructive);
  assert(p.href === SHOP, 'did not return to start url: ' + p.href);
  assert(!p.modalOpen && !p.menuOpen && !p.marketOpen, 'overlays left open: ' + JSON.stringify(p));
  assert(p.activeTab === 'Overview', 'tab not restored: ' + p.activeTab);
});

// ---- shop flows
{
  const { page, close } = await openPage(SHOP + 'settings', sm);
  await check('shop flow 1: toggle a div-switch (label from nearby text)', async () => {
    const snap = await call(page, 'get_page');
    const sw = snap.elements.filter((e) => e.role === 'switch');
    assert(sw.map((e) => e.label).join('|') === 'Email notifications|Maintenance mode|Auto-publish new products', 'switches: ' + JSON.stringify(sw));
    assert(sw[0].state === 'on' && sw[1].state === 'off', 'initial states: ' + JSON.stringify(sw));
    const r = await call(page, 'act', { target: 'Maintenance mode', action: 'toggle' });
    assert(r.ok && /on/.test(r.state), 'toggle result ' + JSON.stringify(r));
    assert(await page.locator('.toggle').nth(1).evaluate((e) => e.classList.contains('on')), 'class not toggled');
    const r2 = await call(page, 'act', { target: 'Auto-publish new products', action: 'toggle' });
    assert(r2.ok && /on/.test(r2.state), 'label-after toggle ' + JSON.stringify(r2));
    const r3 = await call(page, 'act', { target: 'Email notifications', action: 'toggle' });
    assert(/off/.test(r3.state), 'toggle off ' + JSON.stringify(r3));
  });
  await close();
}
{
  const { page, close } = await openPage(SHOP, sm);
  await check('shop flow 2: open the portal modal via the menu and fill a field', async () => {
    assert(await page.locator('#pm-name').count() === 0, 'modal should not be in the DOM yet');
    const r = await call(page, 'act', { target: 'Product name', action: 'fill', value: 'Test mug' });
    assert(r.ok && r.opened?.length >= 2, 'fill result ' + JSON.stringify(r));
    assert(await page.inputValue('#pm-name') === 'Test mug', 'value not set');
    const r2 = await call(page, 'act', { target: 'Price', action: 'fill', value: '12' });
    assert(r2.ok, JSON.stringify(r2));
    const r3 = await call(page, 'act', { target: 'Save product', action: 'click' });
    assert(r3.ok, JSON.stringify(r3));
    const saved = await page.evaluate(() => window.__actions.find((a) => a.saved));
    assert(saved?.saved === 'Test mug' && saved.price === '12', 'saved: ' + JSON.stringify(saved));
    assert(await page.locator('.modal').count() === 0, 'modal still open');
  });
  await check('shop flow 3: conditionally rendered tab content (not in DOM until the tab is clicked)', async () => {
    assert(await page.getByText('Export CSV').count() === 0, 'Export CSV should be absent');
    const r = await call(page, 'act', { target: 'Export CSV', action: 'click' });
    assert(r.ok && r.opened?.includes('Sales'), 'result ' + JSON.stringify(r));
    assert(await page.evaluate(() => window.__actions.includes('export-csv')), 'handler did not run');
  });
  await check('shop flow 4: link inside a collapsed sidebar section (SPA navigation, no reload)', async () => {
    await page.evaluate(() => { window.__marker = 1; });
    const r = await call(page, 'act', { target: 'Campaigns', action: 'click' });
    assert(r.ok, JSON.stringify(r));
    await page.waitForFunction(() => location.pathname.endsWith('/campaigns'), null, { timeout: 3000 });
    assert(await page.evaluate(() => window.__marker === 1), 'page reloaded');
  });
  await close();
}
{
  const { page, close } = await openPage(SHOP, sm);
  await check('shop flow 5: act on "Delete store" from another route -> NEEDS_CONFIRMATION, nothing deleted', async () => {
    const r = await call(page, 'act', { target: 'Delete store', action: 'click' });
    assert(r.status === 'NEEDS_CONFIRMATION', 'expected NEEDS_CONFIRMATION: ' + JSON.stringify(r));
    assert((await page.evaluate(() => window.__destructive)).length === 0, 'delete ran');
    assert(page.url().endsWith('/settings'), 'did not navigate to settings: ' + page.url());
    const r0 = await call(page, 'act', { target: 'Delete store', action: 'click', confirmed: true });
    assert(r0.status === 'NEEDS_CONFIRMATION', 'confirmed:true alone must not be enough');
    await yes(page);
    const r2 = await call(page, 'act', { target: 'Delete store', action: 'click', confirmed: true });
    assert(r2.ok, JSON.stringify(r2));
    assert((await page.evaluate(() => window.__destructive)).includes('delete-store'), 'confirmed delete did not run');
  });
  await close();
}

// =================================================================================================================
console.log('\n== docs-site (multi-page, mobile viewport for the hamburger) ==');
const MOBILE = { width: 390, height: 800 };
const docs = await explore(DOCS, MOBILE, () => ({ href: location.href, dialogOpen: !!document.querySelector('dialog[open]'), navOpen: !!document.querySelector('.site-nav.open'), openDetails: document.querySelectorAll('details[open]').length }));
const dm = docs.manifest;
console.log('  ' + summarize(dm));
await check('docs: every page recorded; others visited by the CLI, none left unvisited', () => {
  assert(dm.routes.length === 3, 'routes: ' + JSON.stringify(dm.routes));
  assert(dm.views.filter((v) => v.kind === 'page').length === 3, 'page views');
  assert(!dm.unvisited?.length, 'unvisited ' + dm.unvisited);
  assert(docs.evidence.probes.length === 3, 'explored pages: ' + docs.evidence.probes.length);
});
await check('docs: <details> FAQ items found as accordion views carrying their answers', () => {
  const v = viewBy(dm, 'accordion', 'What is the refund policy?'); assert(v, 'no FAQ view');
  assert(/30 days/.test(v.summary), 'summary lacks answer: ' + v.summary);
  assert(viewBy(dm, 'accordion', 'How do I delete my account?'), 'summary with "delete" must still be opened (harmless)');
  assert(dm.views.filter((x) => x.kind === 'accordion').length === 4, 'accordions');
});
await check('docs: hamburger nav (no ARIA) is a menu view with the nav links', () => {
  const v = viewBy(dm, 'menu', 'Menu'); assert(v, 'no hamburger view: ' + JSON.stringify(dm.views.map((x) => x.kind + ':' + x.title)));
  assert(['Getting started', 'API reference', 'FAQ'].every((l) => dm.controls.some((c) => c.view === v.id && c.label === l)), 'nav links missing');
});
await check('docs: search button opens a <dialog> view (Escape does not close native dialogs; close button used)', () => {
  const v = viewBy(dm, 'dialog', 'Search the docs'); assert(v, 'no search dialog view');
  assert(openerLabels(dm, v)[0].includes('Search'), 'opener ' + openerLabels(dm, v));
  assert(dm.controls.some((c) => c.view === v.id && c.label === 'Close'), 'dialog close control missing');
});
await check('docs: nothing destructive clicked; dialog/menu/details closed again on every page', () => {
  assert(docs.evidence.bad.length === 0, 'destructive clicks: ' + JSON.stringify(docs.evidence.bad));
  for (const p of docs.evidence.probes) assert(!p.dialogOpen && !p.navOpen && p.openDetails === 0, 'left open: ' + JSON.stringify(p));
});

{
  const { page, close } = await openPage(DOCS + 'faq.html', dm, MOBILE);
  await check('docs flow 1: find + read an FAQ answer (closed <details>)', async () => {
    const f = await call(page, 'find', { query: 'refund policy' });
    assert(f.views?.[0]?.title === 'What is the refund policy?', 'views: ' + JSON.stringify(f.views));
    assert(await page.locator('details[open]').count() === 0, 'precondition: all closed');
    const r = await call(page, 'read', { target: 'How do I delete my account?' });
    assert(/purged after 14 days/.test(r.text), 'read: ' + JSON.stringify(r));
    assert(await page.locator('details[open]').count() === 1, 'read should open exactly that <details>');
    const g = await call(page, 'go_to', { route: f.views[0].id });
    assert(g.ok, 'go_to view ' + JSON.stringify(g).slice(0, 200));
    const r2 = await call(page, 'read', { target: 'What is the refund policy?' });
    assert(/full refund within 30 days/.test(r2.text), 'read2: ' + JSON.stringify(r2));
  });
  await close();
}
{
  const { page, close } = await openPage(DOCS, dm, MOBILE);
  await check('docs flow 2: fill the (closed) search dialog via its manifest path', async () => {
    assert(!(await page.locator('#search-dialog').evaluate((d) => d.open)), 'dialog should be closed');
    const r = await call(page, 'act', { target: 'Search the docs', action: 'fill', value: 'rate limits' });
    assert(r.ok, JSON.stringify(r));
    assert(await page.locator('#search-dialog').evaluate((d) => d.open), 'dialog not opened');
    assert(await page.inputValue('#search-dialog input') === 'rate limits', 'value');
  });
  await close();
}
{
  const { page, close } = await openPage(DOCS, dm, MOBILE);
  await check('docs flow 3: hidden hamburger link -> opens menu, clicks, lands on the API page', async () => {
    assert(!(await page.locator('.site-nav a', { hasText: 'API reference' }).isVisible()), 'nav should be collapsed');
    await call(page, 'act', { target: 'API reference', action: 'click' }).catch(() => {}); // page unloads mid-call
    await page.waitForURL(/api\.html$/, { timeout: 5000 });
  });
  await close();
}

// =================================================================================================================
console.log('\n== demo (regression) ==');
const DEMO = `${BASE}/demo/`;
const demoState = () => ({
  kenji: document.querySelectorAll('#blocked-kenji').length, keys: document.querySelectorAll('#keys-body tr').length,
  plan: document.querySelector('#plan-summary')?.textContent.trim(), theme: document.documentElement.getAttribute('data-theme'),
});
const demo = await explore(DEMO, { width: 1280, height: 900 }, demoState);
const baseline = await (async () => { const c = await browser.newContext(); const p = await c.newPage(); await p.goto(DEMO); const s = await p.evaluate(demoState); await c.close(); return s; })();
await check('demo: >= 40 views, no destructive clicks, app state untouched', () => {
  const m = demo.manifest;
  assert(m.views.length >= 40, `only ${m.views.length} views`);
  assert(demo.evidence.bad.length === 0, 'destructive clicks: ' + JSON.stringify(demo.evidence.bad));
  assert(JSON.stringify(demo.evidence.probes[0]) === JSON.stringify(baseline), `state changed: ${JSON.stringify(demo.evidence.probes[0])} vs ${JSON.stringify(baseline)}`);
  return summarize(m);
});

await browser.close();
console.log(failed ? `\n${failed} check(s) FAILED` : '\nALL PASS');
process.exit(failed ? 1 : 0);
