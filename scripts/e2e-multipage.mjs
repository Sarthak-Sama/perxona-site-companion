// Live e2e: session continuity across full page navigations (multi-page, non-SPA site).
// Starts its own dev server on $E2E_PORT (default 3153); real LLM calls via /api/agent (LLM_API_KEY from .env.local).
// Needs a built SDK: npm run build. Usage: node scripts/e2e-multipage.mjs
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';

const PORT = process.env.E2E_PORT || 3153;
const BASE = `http://localhost:${PORT}/fixtures/multipage/`;
const T = +process.env.E2E_TIMEOUT || 90000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const assert = (c, m) => { if (!c) throw new Error(m); };

const server = spawn('node', ['scripts/dev-server.mjs'], { env: { ...process.env, PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'inherit'] });
process.on('exit', () => server.kill());
await new Promise((res, rej) => {
  server.stdout.on('data', (d) => /dev server/.test(String(d)) && res());
  server.on('exit', (c) => rej(new Error('dev server exited ' + c)));
  setTimeout(() => rej(new Error('dev server did not start')), 8000);
});
const browser = await chromium.launch({ headless: true, args: ['--autoplay-policy=no-user-gesture-required', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });

/** New browser context whose page events (agent text, tool calls, /api/agent requests) survive page loads via a node-side log. */
async function open(path) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, permissions: ['microphone'] });
  const ev = [];
  await ctx.exposeFunction('__e2e', (e) => ev.push({ ...e, url: e.url, at: Date.now() }));
  await ctx.addInitScript(() => {
    for (const k of ['agent', 'tool', 'delta']) window.addEventListener('pxo:' + k, (e) => window.__e2e({ k, url: location.pathname, ...(k === 'tool' ? { name: e.detail.name, params: e.detail.params, res: String(e.detail.res).slice(0, 400) } : { text: e.detail }) }));
  });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('  [pageerror]', e.message));
  page.on('request', (r) => { if (r.url().endsWith('/api/agent')) ev.push({ k: 'llm', url: new URL(page.url()).pathname, at: Date.now() }); });
  await page.goto(BASE + path);
  await ready(page);
  return { ctx, page, ev };
}
const ready = (page) => page.waitForFunction(() => window.PerxonaOperator?.tools && document.querySelector('#pxo-dock'), null, { timeout: 20000 });
async function until(what, fn, ms = T) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn().catch(() => false);
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error('timeout waiting for ' + what);
    await sleep(250);
  }
}
async function startAssistant(s) {
  await s.page.click('#pxo-dock .pxo-start button');
  await until('greeting', async () => s.ev.some((e) => e.k === 'agent'), 25000);
}
const session = (page) => page.evaluate(() => JSON.parse(sessionStorage.getItem('pxo:session:' + location.origin) || 'null'));
const send = (page, t) => page.evaluate((x) => window.PerxonaOperator.send(x), t);

const results = [];
async function flow(name, fn) {
  const s = await open('index.html');
  try { await fn(s); results.push(['PASS', name]); console.log('PASS', name); }
  catch (e) {
    results.push(['FAIL', name, e.message]); console.log('FAIL', name + ':', e.message);
    for (const x of s.ev.filter((x) => x.k !== 'llm' && x.k !== 'delta')) console.log('   ', x.k, x.url, x.name ?? '', JSON.stringify(x.params ?? x.text ?? '').slice(0, 140), String(x.res ?? '').slice(0, 140));
  } finally { await s.ctx.close(); }
}

await flow('1 voice task survives full navigation (go to pricing + annual + confirm)', async (s) => {
  const { page, ev } = s;
  await startAssistant(s);
  const sess0 = await session(page);
  assert(sess0?.active && sess0.history.length >= 1, 'session not persisted after start: ' + JSON.stringify(sess0)?.slice(0, 200));
  await send(page, 'Go to the pricing page, switch to annual billing and confirm the plan');
  await page.waitForURL(/pricing\.html/, { timeout: T });
  await ready(page);
  console.log('  navigated to pricing.html');
  assert(await page.locator('#pxo-dock .pxo-start').count() === 0, 'start overlay shown after navigation');
  assert((await page.getAttribute('#pxo-dock', 'data-state')) !== 'offline', 'dock is offline after navigation');
  // The agent resumes on its own and gets to the destructive confirm (not confirmed yet).
  await until('annual toggled', async () => (await page.getAttribute('[data-op="billing-annual"]', 'aria-checked')) === 'true');
  await until('NEEDS_CONFIRMATION on pricing page', async () => ev.some((e) => e.k === 'tool' && e.url.endsWith('pricing.html') && e.res.includes('NEEDS_CONFIRMATION')));
  assert(await page.textContent('#price') === '$99 / year', 'price is not annual');
  assert(!(await page.textContent('#status')).trim(), 'plan confirmed before the user said yes');
  const greetings = ev.filter((e) => e.k === 'agent' && /Hi! I can drive this site/.test(e.text));
  assert(greetings.length === 1, 'first message re-spoken: ' + greetings.length);
  await sleep(1500); // let the question turn finish
  await send(page, 'yes');
  await until('plan confirmed', async () => /confirmed: annual/i.test(await page.textContent('#status')));
  const tools = ev.filter((e) => e.k === 'tool').map((e) => `${e.name}@${e.url.split('/').pop()}`);
  console.log('  tools:', tools.join(' > '));
});

await flow('2 own link click resumes active dock without auto-continuing', async (s) => {
  const { page, ev } = s;
  await startAssistant(s);
  const llmBefore = ev.filter((e) => e.k === 'llm').length;
  await page.click('nav a[href="account.html"]');
  await page.waitForURL(/account\.html/);
  await ready(page);
  await page.waitForTimeout(1500);
  assert(await page.locator('#pxo-dock .pxo-start').count() === 0, 'start overlay shown after link click');
  const sess = await session(page);
  assert(sess?.active && !sess.pendingTask, 'expected active session without pendingTask: ' + JSON.stringify(sess)?.slice(0, 200));
  assert(ev.filter((e) => e.k === 'llm').length === llmBefore, 'agent auto-continued after a user-initiated navigation');
  assert(ev.filter((e) => e.k === 'agent' && /Hi! I can drive/.test(e.text)).length === 1, 'greeting repeated');
  // End: clears the session, brings the overlay back.
  await page.click('#pxo-dock .pxo-end');
  assert((await session(page)) === null, 'session not cleared by End');
  assert(await page.locator('#pxo-dock .pxo-start').count() === 1, 'start overlay not restored after End');
  await page.goto(BASE + 'pricing.html');
  await ready(page);
  await page.waitForTimeout(500);
  assert(await page.locator('#pxo-dock .pxo-start').count() === 1, 'ended session resumed on next page');
});

await browser.close();
server.kill();
const failed = results.filter((r) => r[0] === 'FAIL').length;
console.log(failed ? `\n${failed} FAILED` : '\nALL PASS');
process.exit(failed ? 1 : 0);
