// E2E for the floating avatar stage (transparent scene, roaming, drag, minimize, mobile) in Chromium.
// Usage: PORT=3191 node scripts/dev-server.mjs & node scripts/e2e-avatar-stage.mjs
// (if nothing answers on BASE's origin the script starts its own dev server on port 3191).
// Env: BASE (default http://localhost:3191/demo/?pxo-debug&pxo-preinit), SHOTS (screenshot dir), HEADED=1.
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const BASE = process.env.BASE || 'http://localhost:3191/demo/?pxo-debug&pxo-preinit';
const SHOTS = process.env.SHOTS || '/private/tmp';
const READY_MS = 40_000;
const root = fileURLToPath(new URL('..', import.meta.url));
let failed = 0;
const assert = (c, m) => { if (!c) throw new Error(m); };
const step = async (name, fn) => { try { await fn(); console.log(`PASS ${name}`); } catch (e) { failed++; console.log(`FAIL ${name}: ${e.message}`); } };

let server = null;
try { await fetch(new URL(BASE).origin + '/api/config'); }
catch { server = spawn('node', ['scripts/dev-server.mjs'], { cwd: root, env: { ...process.env, PORT: new URL(BASE).port || '3191' }, stdio: 'ignore' }); await new Promise((r) => setTimeout(r, 1500)); }

const browser = await chromium.launch({ headless: process.env.HEADED !== '1' });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));

const rect = (sel) => page.evaluate((s) => { const r = document.querySelector(s)?.getBoundingClientRect(); return r && { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height }; }, sel);
const dock = () => rect('#pxo-dock');
const overlap = (a, b) => Math.max(0, Math.min(a.r, b.r) - Math.max(a.l, b.l)) * Math.max(0, Math.min(a.b, b.b) - Math.max(a.t, b.t));
// the avatar's visible body: the middle of the stage (the sides are transparent)
const body = (d) => ({ l: d.l + d.w * 0.2, r: d.r - d.w * 0.2, t: d.t + d.h * 0.06, b: d.b });
const settle = async () => { let prev = ''; for (let i = 0; i < 40; i++) { const d = JSON.stringify(await dock()); if (d === prev) return; prev = d; await page.waitForTimeout(150); } };
const shot = (name, opts = {}) => page.screenshot({ path: `${SHOTS}/stage-${name}.png`, ...opts });
const call = (name, params) => page.evaluate(async ([n, p]) => JSON.parse(await window.PerxonaOperator.tools[n](p)), [name, params]);

try {
  await page.goto(BASE);
  await page.waitForSelector('#pxo-dock .pxo-start button', { timeout: 15000 });
  await page.waitForFunction(() => window.PerxonaOperator?.presenter?.ready, null, { timeout: READY_MS });
  await page.waitForTimeout(2500);
  await shot('home');

  await step('avatar renders on a transparent background (no box)', async () => {
    const d = await dock();
    const bg = await page.evaluate(() => ['#pxo-dock', '#pxo-dock .pxo-stage', '#pxo-dock .pxo-glow', '#pxo-dock sv-presenter'].map((s) => getComputedStyle(document.querySelector(s)).backgroundColor));
    assert(bg.every((c) => c === 'rgba(0, 0, 0, 0)' || c === 'transparent'), `a layer paints a background: ${bg}`);
    // Pixels in the transparent corners of the stage must equal the page behind it (same region with the dock hidden).
    const corner = { x: Math.round(d.r - 40), y: Math.round(d.t + 8), width: 30, height: 30 };
    const withDock = await page.screenshot({ clip: corner });
    await page.addStyleTag({ content: '#pxo-dock{visibility:hidden!important}', });
    const without = await page.screenshot({ clip: corner });
    const centre = { x: Math.round(d.l + d.w / 2 - 20), y: Math.round(d.t + d.h * 0.3), width: 40, height: 40 };
    const cWithout = await page.screenshot({ clip: centre });
    await page.evaluate(() => { document.querySelectorAll('style').forEach((s) => s.textContent.includes('visibility:hidden!important') && s.remove()); });
    const cWith = await page.screenshot({ clip: centre });
    assert(withDock.equals(without), 'stage corner pixels differ from the page behind it: the canvas has a background');
    assert(!cWith.equals(cWithout), 'no avatar pixels where the body should be');
  });

  await step('start CTA is clickable (elementFromPoint hits it)', async () => {
    const hit = await page.evaluate(() => {
      const b = document.querySelector('#pxo-dock .pxo-start button'); const r = b.getBoundingClientRect();
      const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return { ok: !!top && b.contains(top), tag: top?.tagName + '.' + top?.className };
    });
    assert(hit.ok, `elementFromPoint hit ${hit.tag}`);
  });

  await step('a site button under the avatar\'s transparent area is still clickable', async () => {
    const d = await dock();
    await page.evaluate(([x, y]) => {
      const b = document.createElement('button'); b.id = 'under'; b.textContent = 'x';
      Object.assign(b.style, { position: 'fixed', left: `${x}px`, top: `${y}px`, width: '28px', height: '28px', zIndex: '5' });
      window.__clicked = 0; b.onclick = () => { window.__clicked++; };
      document.body.append(b);
    }, [d.r - 40, d.t + 6]);
    await page.mouse.click(d.r - 26, d.t + 20);
    const n = await page.evaluate(() => window.__clicked);
    await page.evaluate(() => document.getElementById('under').remove());
    assert(n === 1, `site button got ${n} clicks`);
  });

  // Start the session: the pill + bubble appear.
  // Log every playMotion call and expression write the persona / lip sync make on the presenter element.
  await page.evaluate(() => {
    const el = document.querySelector('sv-presenter'); window.__calls = [];
    const t0 = performance.now();
    const pm = el.playMotion.bind(el); el.playMotion = (id) => { window.__calls.push({ t: Math.round(performance.now() - t0), fn: 'playMotion', id }); return pm(id); };
    const se = el.setExpressionWeight.bind(el); el.setExpressionWeight = (n, w) => { window.__calls.push({ t: Math.round(performance.now() - t0), fn: 'expr', n, w }); return se(n, w); };
    const sl = el.setListening.bind(el); el.setListening = (v) => { window.__calls.push({ t: Math.round(performance.now() - t0), fn: 'setListening', v }); return sl(v); };
    const st = el.setThinking.bind(el); el.setThinking = (v) => { window.__calls.push({ t: Math.round(performance.now() - t0), fn: 'setThinking', v }); return st(v); };
  });
  await page.context().grantPermissions([], { origin: new URL(BASE).origin });
  await page.click('#pxo-dock .pxo-start button');
  await page.waitForSelector('#pxo-dock:not(.pre) .pxo-pill', { timeout: 5000 });
  await page.waitForTimeout(1500);
  await shot('started');


  await step('act on a target glides the avatar next to it without covering it, then it returns home', async () => {
    const home = await dock();
    await page.evaluate(() => { location.hash = '#/settings/appearance'; });
    await page.waitForTimeout(500);
    const r = await call('act', { target: 'nav-profile', action: 'highlight' }); // left sidebar: far from home (bottom-right)
    assert(r.ok, JSON.stringify(r));
    await page.waitForTimeout(260);
    await shot('mid-move');
    const mid = await dock();
    assert(Math.abs(mid.l - home.l) > 4 || Math.abs(mid.t - home.t) > 4, 'the avatar did not start moving');
    await settle();
    await page.waitForTimeout(250);
    await shot('at-target');
    const at = await dock();
    const T = await rect('[data-op="nav-profile"]');
    assert(Math.hypot(at.l - home.l, at.t - home.t) > 200, `avatar did not travel (home ${home.l | 0},${home.t | 0} -> ${at.l | 0},${at.t | 0})`);
    const ov = overlap(body(at), T);
    assert(ov === 0, `avatar body overlaps the target by ${ov}px²`);
    const dist = Math.max(0, Math.max(T.l - at.r, at.l - T.r, T.t - at.b, at.t - T.b));
    assert(dist < 420, `avatar ended ${Math.round(dist)}px away from the target`);
    assert(at.l >= 0 && at.t >= 0 && at.r <= 1280 && at.b <= 800, 'avatar left the viewport');
    // idle 6 s -> back home
    await page.waitForTimeout(9500);
    await settle();
    const back = await dock();
    assert(Math.hypot(back.l - home.l, back.t - home.t) < 6, `avatar did not return home (${back.l | 0},${back.t | 0} vs ${home.l | 0},${home.t | 0})`);
  });

  await step('act on a target at the top of the page (theme-dark-mode) keeps clear of it', async () => {
    await page.evaluate(() => { document.querySelector('[data-op="tab-appearance-theme"]').click(); });
    await page.waitForTimeout(300);
    const r = await call('act', { target: 'theme-dark-mode', action: 'highlight' });
    assert(r.ok, JSON.stringify(r));
    await page.waitForTimeout(1500);
    await settle();
    const at = await dock(); const T = await rect('[data-op="theme-dark-mode"]');
    assert(overlap(body(at), T) === 0, 'avatar body covers the dark-mode switch');
    await shot('at-target-2');
    await page.waitForTimeout(9000);
  });

  await step('drag moves the avatar and the new home is remembered', async () => {
    await settle();
    const d0 = await dock();
    const hx = d0.l + d0.w / 2, hy = d0.t + d0.h * 0.4;
    await page.mouse.move(hx, hy); await page.mouse.down();
    await page.mouse.move(hx - 120, hy - 140, { steps: 8 }); await page.mouse.move(hx - 400, hy - 220, { steps: 8 });
    await shot('dragging');
    await page.mouse.up();
    await settle();
    const d1 = await dock();
    assert(d1.l < d0.l - 250 && d1.t < d0.t - 150, `drag did not move it enough (${d0.l | 0},${d0.t | 0} -> ${d1.l | 0},${d1.t | 0})`);
    const saved = await page.evaluate(() => localStorage.getItem(`pxo-home:${location.origin}`));
    assert(saved, 'dragged home not saved');
    await page.waitForTimeout(500);
    await shot('dragged-home');
    // double-click sends it home
    await page.mouse.dblclick(d1.l + d1.w / 2, d1.t + d1.h * 0.4);
    await settle();
    const d2 = await dock();
    assert(Math.abs(d2.l - d0.l) < 8 && Math.abs(d2.t - d0.t) < 8, `double-click did not send it home (${d2.l | 0},${d2.t | 0} vs ${d0.l | 0},${d0.t | 0})`);
    assert(!(await page.evaluate(() => localStorage.getItem(`pxo-home:${location.origin}`))), 'home not cleared');
  });

  await step('speaking glow + bubble', async () => {
    await page.evaluate(() => window.PerxonaOperator.state && 0);
    await page.evaluate(() => { const d = document.querySelector('#pxo-dock'); d.dataset.state = 'talking'; });
    await page.waitForTimeout(500);
    await shot('speaking');
    await page.evaluate(() => { document.querySelector('#pxo-dock').dataset.state = 'idle'; });
  });

  await step('persona: scripted session (start -> act -> success -> confirm) plays suitable motions and expressions', async () => {
    const MOUTH = ['aa', 'ih', 'ou', 'ee', 'oh'];
    const ev = () => page.evaluate(() => window.PerxonaOperator.persona.events.filter((e) => e.kind === 'playMotion' || e.kind === 'skip').map((e) => ({ ...e })));
    const played = async (kind) => (await ev()).filter((e) => e.kind === 'playMotion' && e.motion_for === kind);
    const catalog = await page.evaluate(() => window.PerxonaOperator.persona.catalog());
    const intentOf = (id) => catalog.find((c) => c.id === id)?.intents ?? [];
    // 1. start: greeting motion
    await page.waitForFunction(() => window.PerxonaOperator.persona.events.some((e) => e.kind === 'playMotion' && e.motion_for === 'greet'), null, { timeout: 15000 }).catch(() => {});
    const g = await played('greet');
    assert(g.length >= 1 && intentOf(g[0].id).some((i) => /^greeting|^welcome/.test(i)), `no greeting motion on start: ${JSON.stringify(await ev())}`);
    await page.waitForTimeout(5000);
    // 2. tools via the agent hook path: highlight -> arrive -> point
    const run = (name, p) => page.evaluate(async ([n, q]) => JSON.parse(await window.PerxonaOperator.runTool[n](q)), [name, p]);
    await page.evaluate(() => { location.hash = '#/settings/appearance'; });
    await page.waitForTimeout(400);
    await run('act', { target: 'nav-profile', action: 'highlight' });
    await page.waitForFunction(() => window.PerxonaOperator.persona.events.some((e) => e.kind === 'point'), null, { timeout: 8000 });
    await page.waitForTimeout(500);
    const pt = await played('point');
    await shot('persona-point');
    // 3. success: toggle ok, then the agent's final turn
    await page.waitForTimeout(4500);
    const r = await run('act', { target: 'appearance-compact-sidebar', action: 'toggle' });
    assert(r.ok, JSON.stringify(r));
    await page.waitForTimeout(300);
    await shot('persona-happy');
    await page.evaluate(() => window.PerxonaOperator.persona.done());
    await page.waitForTimeout(600);
    const ok = (await played('approve')).concat(await played('celebrate'));
    assert(ok.length >= 1 && intentOf(ok[ok.length - 1].id).some((i) => /^approval|^agreement|^positive|^celebration|^cheering/.test(i)), `no approval/celebration: ${JSON.stringify(await ev())}`);
    await page.waitForTimeout(5000);
    // 4. confirmation request: asking gesture
    await page.evaluate(() => { location.hash = '#/settings/privacy'; });
    await page.waitForTimeout(500);
    const c = await run('act', { target: 'privacy-delete-account', action: 'click' });
    assert(c.status === 'NEEDS_CONFIRMATION', JSON.stringify(c));
    await page.waitForTimeout(700);
    const ask = await played('ask');
    assert(ask.length >= 1 && intentOf(ask[0].id).some((i) => /^offering|^uncertainty|^welcome/.test(i)), `no asking gesture: ${JSON.stringify(await ev())}`);
    await shot('persona-ask');
    // 5. failure: apologetic shrug
    await page.waitForTimeout(5000);
    await run('act', { target: 'no-such-control-xyz', action: 'click' });
    await page.waitForTimeout(600);
    const oops = await played('oops');
    assert(oops.length >= 1 && intentOf(oops[0].id).some((i) => /^apology|^uncertainty/.test(i)), `no apology motion: ${JSON.stringify(await ev())}`);
    // report
    const calls = await page.evaluate(() => window.__calls);
    const moves = calls.filter((x) => x.fn === 'playMotion').map((x) => `${x.t}ms ${catalog.find ? '' : ''}${x.id}`);
    const named = calls.filter((x) => x.fn === 'playMotion').map((x) => `${x.t}ms ${catalog.find((c) => c.id === x.id)?.name} [${intentOf(x.id).join(',')}]`);
    const exprs = calls.filter((x) => x.fn === 'expr' && !MOUTH.includes(x.n));
    const names = [...new Set(exprs.map((x) => x.n))];
    console.log('  playMotion calls:\n    ' + named.join('\n    '));
    console.log('  expression writes (non-mouth): ' + exprs.length + ' over ' + names.join(', ') + '; peaks ' + names.map((n) => `${n}=${Math.max(...exprs.filter((x) => x.n === n).map((x) => x.w))}`).join(' '));
    console.log('  posture calls: ' + calls.filter((x) => x.fn === 'setListening' || x.fn === 'setThinking').map((x) => `${x.t}ms ${x.fn}(${x.v})`).join(' '));
    assert(!calls.some((x) => x.fn === 'expr' && /^blink/.test(x.n)), 'persona wrote blink');
    assert(names.every((n) => /^(happy|relaxed|surprised|sad|lookLeft|lookRight|aa|ih|ou|ee|oh)$/.test(n)), `unexpected expressions ${names}`);
    // every expression written returns to 0 (face handed back to the animation)
    await page.waitForTimeout(5000);
    const finalW = await page.evaluate(() => { const el = document.querySelector('sv-presenter'); return ['happy', 'surprised', 'sad', 'lookLeft', 'lookRight'].map((n) => [n, el.getExpressionWeight(n)]); });
    assert(finalW.every(([, w]) => !w), `expressions not decayed: ${JSON.stringify(finalW)}`);
    // never stacked: consecutive playMotion calls are at least the persona's gap apart (LLM cues aside, none here)
    const ts = calls.filter((x) => x.fn === 'playMotion').map((x) => x.t);
    assert(ts.every((t, i) => i === 0 || t - ts[i - 1] >= 1300), `motions stacked: ${ts}`);
  });


  await step('minimize -> round head bubble; click restores', async () => {
    await page.click('#pxo-dock .pxo-min');
    await settle();
    await page.waitForTimeout(1200);
    await shot('minimized');
    const d = await dock();
    assert(d.w < 120 && d.h < 120, `minimized size ${d.w}x${d.h}`);
    assert(d.r > 1280 - 40 && d.b > 800 - 40, 'minimized bubble not in the corner');
    await page.mouse.click(d.l + d.w / 2, d.t + d.h / 2);
    await settle();
    const e = await dock();
    assert(e.w > 200, 'did not restore');
    await page.waitForTimeout(800);
  });

  await step('Ctrl+K opens the text input', async () => {
    await page.keyboard.press('Control+k');
    assert(await page.evaluate(() => document.querySelector('#pxo-dock').classList.contains('typing')), 'typing class missing');
    await page.waitForTimeout(300);
    await shot('typing');
    await page.keyboard.press('Escape');
  });

  await step('no page errors', async () => { assert(!errors.length, errors.slice(0, 3).join(' | ')); });
} catch (e) { failed++; console.log(`FAIL setup: ${e.message}`); await shot('failure').catch(() => {}); }

// --- mobile: docked bottom-centre, smaller, no roaming ---------------------------------------------------
const mctx = await browser.newContext({ viewport: { width: 390, height: 780 }, deviceScaleFactor: 2, hasTouch: true });
const mp = await mctx.newPage();
await step('mobile: docked bottom-centre, smaller, no roaming', async () => {
  await mp.goto(BASE);
  await mp.waitForFunction(() => window.PerxonaOperator?.presenter?.ready, null, { timeout: READY_MS });
  await mp.waitForTimeout(2000);
  const r = await mp.evaluate(() => { const d = document.querySelector('#pxo-dock').getBoundingClientRect(); return { l: d.left, r: d.right, b: d.bottom, w: d.width }; });
  assert(r.w < 232 && Math.abs((r.l + r.r) / 2 - 195) < 3 && Math.abs(r.b - 780) < 3, `mobile dock ${JSON.stringify(r)}`);
  await mp.screenshot({ path: `${SHOTS}/stage-mobile.png` });
  await mp.evaluate(() => document.querySelector('#pxo-dock .pxo-start button').click());
  await mp.waitForSelector('#pxo-dock:not(.pre) .pxo-pill', { timeout: 5000 });
  await mp.waitForTimeout(1500);
  await mp.evaluate(() => { location.hash = '#/settings/appearance'; });
  await mp.waitForTimeout(400);
  await mp.evaluate(async () => window.PerxonaOperator.tools.act({ target: 'nav-profile', action: 'highlight' }));
  await mp.waitForTimeout(1500);
  const r2 = await mp.evaluate(() => { const d = document.querySelector('#pxo-dock').getBoundingClientRect(); return { l: d.left, b: d.bottom }; });
  assert(Math.abs(r2.l - r.l) < 2 && Math.abs(r2.b - r.b) < 2, 'avatar roamed on mobile');
  await mp.screenshot({ path: `${SHOTS}/stage-mobile-started.png` });
});

await browser.close();
server?.kill();
console.log(failed ? `${failed} FAILED` : 'ALL PASS');
process.exit(failed ? 1 : 0);
