// Lip-sync e2e (real ElevenLabs via /api/tts, headless chromium, own server on :3161).
// Asserts, in AUDIBLE time (context.getOutputTimestamp mapped to performance.now):
//   1. mouth weights rise within +-60 ms of the first mouth span of the alignment
//   2. weights are ~0 within 150 ms after the clip ends
//   3. interrupt() zeroes the weights immediately and nothing is driven afterwards
//   4. two queued clips play gaplessly (gap < 50 ms)
// The presenter is not needed: we tap lipsync's own weight stream (the exact values it hands to presenter.setExpressionWeight).
// Usage: node scripts/e2e-lipsync.mjs   (needs .env.local with ELEVENLABS_API_KEY; `npm run build` first)
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';

const PORT = +process.env.LIPSYNC_PORT || 3161;
const BASE = `http://localhost:${PORT}/demo/?pxo-debug#/home`;
const srv = spawn(process.execPath, ['scripts/dev-server.mjs'], { env: { ...process.env, PORT: String(PORT) }, stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail) => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}  ${detail}`); };

for (let i = 0; i < 40; i++) { try { if ((await fetch(`http://localhost:${PORT}/api/config`)).ok) break; } catch {} await sleep(250); }
const browser = await chromium.launch({ headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
const page = await (await browser.newContext({ viewport: { width: 1100, height: 800 } })).newPage();
const errs = [];
page.on('pageerror', (e) => errs.push(e.message));
await page.goto(BASE);
await page.waitForFunction(() => window.PerxonaOperator?.lipsync, null, { timeout: 15000 });
await page.evaluate(() => {
  window.__ev = [];
  window.PerxonaOperator.lipsync.on((e) => window.__ev.push(e));
});
const events = () => page.evaluate(() => window.__ev.splice(0));
const waitFor = (fn, arg, timeout = 25000) => page.waitForFunction(fn, arg, { timeout, polling: 50 });

/** weight of each viseme at perf time t, replayed from the event stream */
const weightsAt = (evs, t) => {
  const w = {};
  for (const e of evs) if (e.type === 'weight' && e.perf <= t) w[e.viseme] = e.weight;
  return w;
};
const maxW = (w) => Math.max(0, ...Object.values(w));

try {
  const lead = await page.evaluate(() => window.PerxonaOperator.lipsync.config.LEAD_MS);
  console.log(`LEAD_MS=${lead}`);

  // --- 1 + 2: one clip -------------------------------------------------------------------------------------------
  await page.evaluate(() => { window.PerxonaOperator.say('All set, I opened the settings page for you.'); });
  await waitFor(() => window.__ev.some((e) => e.type === 'end'));
  await sleep(400);
  let evs = await events();
  const st = evs.find((e) => e.type === 'start'), en = evs.find((e) => e.type === 'end');
  check('clip started and ended', !!st && !!en && !en.stopped, st ? `dur ${Math.round(st.durMs)} ms, mode ${st.mode}` : 'no start event');
  if (st && en) {
    const rise = evs.find((e) => e.type === 'weight' && e.weight >= 0.1 && e.perf >= st.audiblePerf - 300);
    const expected = st.audiblePerf + st.firstSpanMs;
    const envOn = st.envOnsetMs == null ? null : st.audiblePerf + st.envOnsetMs;
    const d = rise ? rise.perf - expected : NaN;
    check('mouth rises within +-60 ms of first vowel onset (audible time)', Math.abs(d) <= 60,
      `first weight>=0.1 at ${d.toFixed(0)} ms vs alignment onset (lead ${lead} ms)${envOn ? `; sound energy onset ${Math.round(envOn - expected)} ms after alignment onset` : ''}`);
    const tEnd = st.audiblePerf + st.durMs;
    const w150 = weightsAt(evs, tEnd + 150);
    check('weights ~0 within 150 ms after clip end', maxW(w150) < 0.03, `max weight at end+150 ms = ${maxW(w150).toFixed(3)}; end event ${Math.round(en.perf - tEnd)} ms after audible end`);
    const peak = Math.max(...evs.filter((e) => e.type === 'weight').map((e) => e.weight));
    const kinds = new Set(evs.filter((e) => e.type === 'weight' && e.weight > 0.3).map((e) => e.viseme));
    check('mouth actually moves with several visemes', peak > 0.5 && kinds.size >= 3, `peak ${peak.toFixed(2)}, visemes used: ${[...kinds].join(',')}`);
  }

  // --- 3: interrupt -----------------------------------------------------------------------------------------------
  await page.evaluate(() => { window.PerxonaOperator.say('This is a longer sentence so that we can interrupt it while the avatar is clearly in the middle of speaking.'); });
  await waitFor(() => window.__ev.some((e) => e.type === 'start'));
  await sleep(1200);
  const tStop = await page.evaluate(() => { const t = performance.now(); window.PerxonaOperator.interrupt(); return t; });
  await sleep(600);
  evs = await events();
  if (process.env.DEBUG) console.log(evs.filter((e) => e.type !== 'weight').map((e) => `${e.type}@${Math.round(e.perf - tStop)}`).join(' '), 'weights:', evs.filter((e) => e.type === 'weight').length);
  const before = weightsAt(evs, tStop - 1);
  const stopEv = evs.find((e) => e.type === 'stop');
  const after = evs.filter((e) => e.type === 'weight' && e.perf >= tStop);
  const wNow = weightsAt(evs, tStop + 50);
  check('interrupt zeroes weights immediately', maxW(before) > 0.2 && maxW(wNow) === 0 && !!stopEv && after.every((e) => e.weight === 0),
    `before ${maxW(before).toFixed(2)}, 50 ms after ${maxW(wNow).toFixed(2)}, stop event +${stopEv ? Math.round(stopEv.perf - tStop) : '?'} ms, nonzero writes after stop: ${after.filter((e) => e.weight > 0).length}`);

  // --- 4: gapless -------------------------------------------------------------------------------------------------
  await page.evaluate(() => {
    window.PerxonaOperator.say('First sentence is a fairly long one, so the next clip is queued while it plays.');
    window.PerxonaOperator.say('Second sentence follows it directly without any audible gap in between them.');
  });
  await waitFor(() => window.__ev.filter((e) => e.type === 'end').length >= 2);
  evs = await events();
  const starts = evs.filter((e) => e.type === 'start'), ends = evs.filter((e) => e.type === 'end');
  if (starts.length >= 2) {
    const gapAudible = starts[1].audiblePerf - (starts[0].audiblePerf + starts[0].durMs);
    const gapSeen = starts[1].perf - ends[0].perf;
    check('queued clips play gaplessly (gap < 50 ms)', Math.abs(gapAudible) < 50 && Math.abs(gapSeen) < 50, `scheduled gap ${gapAudible.toFixed(1)} ms, observed end->start ${gapSeen.toFixed(0)} ms`);
  } else check('queued clips play gaplessly (gap < 50 ms)', false, `only ${starts.length} start events`);
  check('no page errors', errs.length === 0, errs.slice(0, 2).join(' | '));
} catch (e) {
  check('e2e run', false, e.message);
} finally {
  await browser.close();
  srv.kill();
}
console.log(results.every(Boolean) ? '\nALL PASS' : '\nFAILURES');
process.exit(results.every(Boolean) ? 0 : 1);
