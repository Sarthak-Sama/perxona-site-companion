// E2E for the Perxona avatar boot (engine preload -> element -> init -> Ready -> audio) in Chromium and WebKit.
// Usage: PORT=3162 node scripts/dev-server.mjs & node scripts/e2e-avatar.mjs [chromium|webkit ...]
// Env: BASE (default http://localhost:3162/demo/?pxo-debug), SHOTS (screenshot dir), HEADED=1, REQUIRE_WEBKIT=1 (fail instead of skip).
// Playwright's WebKit build crashes at launch on some macOS versions (segfault); that is reported as SKIP unless REQUIRE_WEBKIT=1.
import { chromium, webkit } from 'playwright';

const BASE = process.env.BASE || 'http://localhost:3162/demo/?pxo-debug';
const SHOTS = process.env.SHOTS || '/private/tmp';
const READY_MS = 25_000;
const names = process.argv.slice(2).length ? process.argv.slice(2) : ['chromium', 'webkit'];
let failed = 0;
const assert = (c, m) => { if (!c) throw new Error(m); };

async function run(name) {
  let browser;
  let ctx, page;
  try {
    browser = await { chromium, webkit }[name].launch({ headless: process.env.HEADED !== '1' });
    ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    page = await ctx.newPage(); // WebKit's segfault surfaces here, not in launch()
  } catch (e) {
    const why = String(e.message).split('\n').find((l) => /segfault|Segmentation|Executable|launch/i.test(l)) || String(e.message).split('\n')[0];
    if (process.env.REQUIRE_WEBKIT === '1' || name === 'chromium') { failed++; console.log(`FAIL ${name}: cannot launch (${why})`); } else console.log(`SKIP ${name}: cannot launch (${why})`);
    await browser?.close().catch(() => {});
    return;
  }
  const initScript = () => {
    window.__ev = [];
    // Open every shadow root so the test can find the avatar's canvas.
    const attach = Element.prototype.attachShadow;
    Element.prototype.attachShadow = function (o) { return attach.call(this, { ...o, mode: 'open' }); };
    const d = EventTarget.prototype.dispatchEvent;
    EventTarget.prototype.dispatchEvent = function (e) {
      if (/^(PRESENTER_STATUS|CONNECT_KEY_REJECTED)$/.test(e.type)) window.__ev.push({ t: Date.now(), type: e.type, status: e.detail?.status, message: e.detail?.message });
      return d.call(this, e);
    };
  };
  const deepCanvas = () => {
    const walk = (root) => {
      for (const c of root.querySelectorAll('canvas')) { const r = c.getBoundingClientRect(); if (r.width > 0 && r.height > 0) return { w: Math.round(r.width), h: Math.round(r.height), bw: c.width, bh: c.height }; }
      for (const n of root.querySelectorAll('*')) if (n.shadowRoot) { const f = walk(n.shadowRoot); if (f) return f; }
      return null;
    };
    return walk(document);
  };

  // --- 1. happy path ---------------------------------------------------------
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(initScript);
  try {
    await page.goto(BASE);
    await page.waitForSelector('#pxo-dock .pxo-start button', { timeout: 15000 });
    // Engine preload at boot: <sv-presenter> is defined and the element exists BEFORE any click.
    await page.waitForFunction(() => customElements.get('sv-presenter') && document.querySelector('#pxo-dock sv-presenter'), null, { timeout: READY_MS });
    const up = await page.evaluate(() => typeof document.querySelector('sv-presenter').initializeWithConnectKey);
    assert(up === 'function', `element not upgraded before click (initializeWithConnectKey is ${up})`);
    console.log(`  [${name}] engine preloaded + element upgraded before click`);

    const t0 = Date.now();
    await page.click('#pxo-dock .pxo-start button');
    await page.waitForFunction(() => document.querySelector('#pxo-dock .pxo-load, #pxo-dock .pxo-aerr') !== null || window.__ev.some((e) => e.status === 'Ready'), null, { timeout: 5000 }).catch(() => {});
    const sawLoad = await page.evaluate(() => !!document.querySelector('#pxo-dock .pxo-load'));
    await page.waitForFunction(() => window.__ev.some((e) => e.status === 'Ready' || e.status === 'Failed' || e.type === 'CONNECT_KEY_REJECTED'), null, { timeout: READY_MS });
    const ev = await page.evaluate(() => window.__ev);
    const last = ev.filter((e) => e.type === 'PRESENTER_STATUS').map((e) => e.status);
    assert(last.includes('Initializing') && last.includes('Ready'), `status events: ${JSON.stringify(ev)}`);
    console.log(`  [${name}] Ready in ${((Date.now() - t0) / 1000).toFixed(1)}s (statuses ${last.join('>')}; loading bar seen during load: ${sawLoad})`);

    await page.waitForTimeout(1500); // let the first frames render
    const cv = await page.evaluate(deepCanvas);
    assert(cv && cv.w > 0 && cv.h > 0, `no canvas with non-zero size: ${JSON.stringify(cv)}`);
    console.log(`  [${name}] canvas ${cv.w}x${cv.h} css, ${cv.bw}x${cv.bh} backing`);
    assert(await page.evaluate(() => !document.querySelector('#pxo-dock .pxo-load') && !document.querySelector('#pxo-dock .pxo-aerr')), 'loading/error overlay still shown after Ready');

    // Audio: a real gesture, then the unlock, then presentWithAudio of a short /api/tts clip.
    await page.mouse.click(640, 300);
    const unlocked = await page.waitForFunction(() => window.PerxonaOperator.presenter.usable(), null, { timeout: 8000 }).then(() => true, () => false);
    console.log(`  [${name}] presenter.usable() (ready+unlocked): ${unlocked}`);
    const res = await page.evaluate(async () => {
      const r = await fetch('/api/tts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: 'Hello, I am ready.' }) });
      if (!r.ok) return { success: false, code: `tts_http_${r.status}` };
      const buf = await r.arrayBuffer();
      return document.querySelector('#pxo-dock sv-presenter').presentWithAudio(buf, 'Hello, I am ready.');
    });
    assert(res.success, `presentWithAudio: ${JSON.stringify(res)}`);
    console.log(`  [${name}] presentWithAudio success (${res.code})`);
    await page.waitForTimeout(1200);
    await page.screenshot({ path: `${SHOTS}/avatar-${name}.png`, clip: { x: 900, y: 380, width: 380, height: 520 } });
    assert(unlocked, 'presenter never became usable (audio unlock)');
    assert(!errors.length, `page errors: ${errors.slice(0, 3).join(' | ')}`);
    console.log(`PASS ${name} avatar boot  (screenshot ${SHOTS}/avatar-${name}.png)`);
  } catch (e) { failed++; console.log(`FAIL ${name} avatar boot: ${e.message}`); }
  finally { await ctx.close(); }

  // --- 2. engine unreachable: visible reason, no crash ----------------------------
  const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const p2 = await ctx2.newPage();
  await p2.route(/cdn\.perxona\.ai\/.*presenter\.js/, (r) => r.abort());
  try {
    await p2.goto(BASE);
    await p2.waitForSelector('#pxo-dock .pxo-start button', { timeout: 15000 });
    await p2.click('#pxo-dock .pxo-start button');
    await p2.waitForSelector('#pxo-dock .pxo-aerr', { timeout: 10000 });
    const txt = await p2.textContent('#pxo-dock .pxo-aerr');
    assert(/^Avatar unavailable: .+/.test(txt), `error text: ${txt}`);
    console.log(`PASS ${name} error state ("${txt}")`);
  } catch (e) { failed++; console.log(`FAIL ${name} error state: ${e.message}`); }
  finally { await ctx2.close(); }
  await browser.close();
}

for (const n of names) await run(n);
process.exit(failed ? 1 : 0);
