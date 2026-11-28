// Live e2e: real ElevenLabs agent drives the demo site via PerxonaOperator.send().
// Usage: (dev server on $E2E_PORT, default 3030, with .env.local)  node scripts/e2e-agent.mjs [1 2 ...]   (optional command numbers)
import { chromium } from 'playwright';

const BASE = process.env.BASE || `http://localhost:${process.env.E2E_PORT || 3030}/demo/?pxo-debug#/home`;
const SETTLE_MS = +process.env.SETTLE_MS || 4500;
const MAX_MS = +process.env.MAX_MS || 60000;
const only = process.argv.slice(2).map(Number);
const browser = await chromium.launch({ headless: true, args: ['--autoplay-policy=no-user-gesture-required', '--use-fake-ui-for-media-stream'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];

async function open() {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, permissions: ['microphone'] });
  const page = await ctx.newPage();
  const logs = [];
  page.on('console', (m) => { const t = m.text(); if (t.startsWith('[operator]')) logs.push(t); });
  page.on('pageerror', (e) => logs.push('[pageerror] ' + e.message));
  await page.addInitScript(() => {
    window.__ev = [];
    window.addEventListener('pxo:agent', (e) => window.__ev.push({ k: 'agent', t: performance.now(), text: e.detail }));
    window.addEventListener('pxo:delta', (e) => window.__ev.push({ k: 'delta', t: performance.now(), text: e.detail }));
    window.addEventListener('pxo:tool', (e) => window.__ev.push({ k: 'tool', t: performance.now(), ...e.detail }));
  });
  await page.goto(BASE);
  await page.waitForFunction(() => window.PerxonaOperator?.tools, null, { timeout: 15000 });
  await page.click('#pxo-dock .pxo-start button');
  // connected = greeting arrived (or ~20s)
  await page.waitForFunction(() => window.__ev.some((e) => e.k === 'agent'), null, { timeout: 25000 }).catch(() => logs.push('[e2e] no greeting within 25s'));
  await sleep(500);
  return { page, ctx, logs };
}

/** Send text, wait for the agent to go quiet. Returns timing + events since send. */
async function say(s, text) {
  const { page } = s;
  const t0 = await page.evaluate((t) => { const n = window.__ev.length; window.__mark = n; const t0 = performance.now(); window.PerxonaOperator.send(t); return t0; }, text);
  const t_start = Date.now();
  let evs = [];
  while (Date.now() - t_start < MAX_MS) {
    await sleep(300);
    evs = await page.evaluate(() => window.__ev.slice(window.__mark));
    const last = evs.at(-1);
    if (!evs.some((e) => e.k === 'agent') || !last) continue;
    const nowT = await page.evaluate(() => performance.now());
    if (nowT - last.t > SETTLE_MS) break;
  }
  const tools = evs.filter((e) => e.k === 'tool').map((e) => ({ name: e.name, params: e.params, ms: e.ms, at: Math.round(e.t - t0), res: String(e.res).slice(0, 160) }));
  const replies = evs.filter((e) => e.k === 'agent').map((e) => ({ text: e.text, at: Math.round(e.t - t0) }));
  const deltas = evs.filter((e) => e.k === 'delta').map((e) => ({ text: e.text, at: Math.round(e.t - t0) }));
  const info = { text, replies, tools, firstReply: deltas[0]?.at ?? replies[0]?.at ?? null, lastTool: tools.at(-1)?.at ?? null, timedOut: Date.now() - t_start >= MAX_MS };
  console.log(`  > "${text}"`);
  for (const t of tools) console.log(`    tool ${t.name} ${JSON.stringify(t.params)} ${t.ms}ms @${t.at}ms -> ${t.res.slice(0, 90)}`);
  for (const d of deltas) console.log(`    speak @${d.at}ms: ${d.text}`);
  for (const r of replies) console.log(`    agent(turn end) @${r.at}ms: ${r.text}`);
  console.log(`    latency: first spoken sentence ${info.firstReply ?? '-'}ms, last tool ${info.lastTool ?? '-'}ms${info.timedOut ? ' (TIMED OUT)' : ''}`);
  return info;
}

const needsConfirm = (i) => i.tools.some((t) => t.res.includes('NEEDS_CONFIRMATION'));
const assert = (c, m) => { if (!c) throw new Error(m); };

const COMMANDS = [
  ['1 who have I blocked', async (s) => {
    const r = await say(s, 'Who have I blocked?');
    const all = r.replies.map((x) => x.text).join(' ');
    const n = ['Kenji', 'Priya', 'Lukas', 'Ana', 'Omar'].filter((x) => all.includes(x)).length;
    assert(n >= 3, `reply names only ${n}/5 blocked users`);
    return [r];
  }],
  ['2 unblock Kenji (+yes)', async (s) => {
    const r1 = await say(s, 'Unblock Kenji');
    assert(needsConfirm(r1), 'no NEEDS_CONFIRMATION');
    assert(r1.replies.some((x) => /\?/.test(x.text)), 'agent did not ask a question');
    assert(await s.page.locator('#blocked-kenji').count() === 1, 'row removed before confirmation');
    const r2 = await say(s, 'yes');
    assert(await s.page.locator('#blocked-kenji').count() === 0, 'row still exists after yes');
    return [r1, r2];
  }],
  ['3 dark mode', async (s) => {
    const r = await say(s, 'Switch to dark mode');
    const th = await s.page.evaluate(() => document.documentElement.getAttribute('data-theme') + '|' + document.body.getAttribute('data-theme') + '|' + getComputedStyle(document.body).backgroundColor);
    const dark = await s.page.evaluate(() => document.documentElement.getAttribute('data-theme') === 'dark' || document.body.classList.contains('dark') || (() => { const m = getComputedStyle(document.body).backgroundColor.match(/\d+/g).map(Number); return (m[0] + m[1] + m[2]) / 3 < 100; })());
    assert(dark, 'not dark: ' + th);
    return [r];
  }],
  ['4 create key CI bot', async (s) => {
    const r1 = await say(s, 'Take me to API keys and create a read-only key called CI bot');
    if (needsConfirm(r1)) {
      assert(await s.page.locator('#keys-body tr', { hasText: 'CI bot' }).count() === 0, 'row created before confirmation');
      var r2 = await say(s, 'yes');
    } else throw new Error('never hit confirmation');
    assert(await s.page.locator('#keys-body tr', { hasText: 'CI bot' }).count() === 1, 'new key row missing');
    const scope = await s.page.locator('#keys-body tr', { hasText: 'CI bot' }).innerText();
    assert(/read-only/.test(scope), 'wrong scope: ' + scope);
    return [r1, r2];
  }],
  ['5 billing annual', async (s) => {
    const r1 = await say(s, 'Switch billing to annual');
    assert(needsConfirm(r1), 'never hit confirmation');
    const r2 = await say(s, 'yes');
    const t = await s.page.textContent('#plan-summary');
    assert(/Annual/.test(t), 'plan card: ' + t);
    return [r1, r2];
  }],
  ['6 laptops <150000 by weight', async (s) => {
    const r = await say(s, 'Show laptops under 150,000 yen sorted by weight');
    const rows = await s.page.$$eval('#product-grid .product:not([hidden])', (els) => els.map((e) => [+e.dataset.price, +e.dataset.weight]));
    assert(rows.length > 0, 'no visible products');
    assert(rows.every(([p]) => p <= 150000), 'price > 150000 visible');
    assert(rows.every((x, i) => !i || rows[i - 1][1] <= x[1]), 'not sorted by weight');
    return [r];
  }],
];

for (const [name, fn] of COMMANDS) {
  if (only.length && !only.includes(+name[0])) continue;
  console.log(`\n=== ${name}`);
  const s = await open();
  let status = 'PASS', err = '', steps = [];
  try { steps = await fn(s); } catch (e) { status = 'FAIL'; err = e.message; }
  const errs = s.logs.filter((l) => /error|pageerror/i.test(l));
  if (errs.length) console.log('  logs:', errs.slice(0, 5).join(' | ').slice(0, 600));
  console.log(`  ${status}${err ? ': ' + err : ''}`);
  results.push({ name, status, err, steps });
  await s.ctx.close();
}
await browser.close();
console.log('\n=== SUMMARY');
for (const r of results) {
  const a = r.steps.map((x) => `${x.firstReply ?? '-'}/${x.lastTool ?? '-'}ms`).join(', ');
  console.log(`${r.status} ${r.name}  [first reply/last tool: ${a}]${r.err ? '  ' + r.err : ''}`);
}
process.exit(results.some((r) => r.status === 'FAIL') ? 1 : 0);
