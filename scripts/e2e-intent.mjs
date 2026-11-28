// Intent-search e2e: paraphrased queries must surface the right control or view in the top 3 of `find`,
// with the unenriched manifest (BEFORE) and the enriched public/demo/manifest.json (AFTER).
// Usage: node scripts/e2e-intent.mjs        (starts its own dev server on PORT, default 3152)
// Exit code 1 if the AFTER hit rate is below 15/18 (override with MIN_HITS) or any AFTER query that BEFORE got right regresses.
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';

const PORT = process.env.PORT || 3152;
const BASE = `http://localhost:${PORT}/demo/`;
const full = JSON.parse(readFileSync(new URL('../public/demo/manifest.json', import.meta.url), 'utf8'));
if (!full.enrichedAt) { console.error('public/demo/manifest.json is not enriched; run: node scripts/build-demo-manifest.mjs --enrich'); process.exit(2); }
const plain = structuredClone(full);
for (const v of plain.views) { delete v.desc; delete v.keywords; delete v.tasks; }
for (const c of plain.controls) delete c.keywords;
delete plain.enrichedAt;

// query -> acceptable control ids or view ids (any one of them in the top 3 controls + top 3 views is a hit)
const CASES = [
  // the eight from the brief (avatar picture does not exist in the demo; replaced by the animations query)
  ["people I've muted", ['settings-privacy/safety/muted-words', 'acc-muted-words', 'muted-word-input', 'muted-word-add']],
  ['make it dark', ['theme-dark-mode', 'settings-appearance/theme']],
  ['change how I pay yearly', ['billing-annual', 'billing/plan/change-plan', 'change-plan']],
  ['who did I block', ['settings-privacy/safety/blocked-accounts', 'blocked-accounts-toggle']],
  ['cheaper laptops', ['store/filters', 'open-filters', 'filter-max-price', 'store-sort']],
  ['api token', ['developer-api/keys', 'create-key-open', 'developer-api/keys/create-api-key']],
  ['email alerts', ['notif-channels-email', 'settings-notifications']],
  ['stop the animations', ['a11y-reduce-motion', 'appearance-animations']],
  // harder paraphrases with little word overlap with any label
  ['silence annoying words', ['settings-privacy/safety/muted-words', 'acc-muted-words', 'muted-word-input']],
  ['night theme please', ['theme-dark-mode', 'settings-appearance/theme']],
  ['bill me once a year', ['billing-annual', 'billing/plan/change-plan', 'change-plan']],
  ['budget notebooks', ['store/filters', 'open-filters', 'filter-max-price', 'store-sort']],
  ['secret credentials for my CI', ['developer-api/keys', 'create-key-open', 'developer-api/keys/create-api-key']],
  ['stop emailing me', ['notif-channels-email', 'settings-notifications']],
  ['less motion, it makes me dizzy', ['a11y-reduce-motion', 'appearance-animations']],
  ['log in more safely', ['safety-2fa-app', 'acc-two-factor', 'settings-privacy/safety/two-factor-authentication']],
  ['erase everything about me', ['privacy-delete-account', 'settings-privacy/data']],
  ['what am I paying each month', ['billing/plan', 'billing/overview', 'billing']],
];

const srv = spawn('node', ['scripts/dev-server.mjs'], { cwd: new URL('..', import.meta.url).pathname, env: { ...process.env, PORT: String(PORT) }, stdio: 'ignore' });
const stop = () => { try { srv.kill(); } catch {} };
process.on('exit', stop);
for (let i = 0; i < 50; i++) { try { if ((await fetch(BASE)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }

const browser = await chromium.launch();

async function run(label, manifest) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await page.route('**/demo/manifest.json', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify(manifest) }));
  await page.goto(BASE + '#/home');
  await page.waitForFunction(() => window.PerxonaOperator?.tools, null, { timeout: 15000 });
  await page.waitForTimeout(300);
  const rows = [];
  for (const [q, ok] of CASES) {
    const r = await page.evaluate(async (query) => JSON.parse(await window.PerxonaOperator.tools.find({ query })), q);
    const top = [...(r.matches ?? []).slice(0, 3).map((m) => m.id), ...(r.views ?? []).slice(0, 3).map((v) => v.id)];
    rows.push({ q, hit: top.some((id) => ok.includes(id)), top });
  }
  await page.close();
  console.log(`\n${label}: ${rows.filter((r) => r.hit).length}/${rows.length}`);
  for (const r of rows) console.log(`  ${r.hit ? 'HIT ' : 'MISS'} "${r.q}" -> ${r.top.join(', ')}`);
  return rows;
}

const before = await run('BEFORE (no enrichment)', plain);
const after = await run('AFTER  (enriched)', full);
await browser.close();
stop();

const nb = before.filter((r) => r.hit).length, na = after.filter((r) => r.hit).length;
console.log(`\nhit rate: before ${nb}/${CASES.length} -> after ${na}/${CASES.length}`);
const regress = after.filter((r, i) => before[i].hit && !r.hit);
if (regress.length) console.log('REGRESSIONS:', regress.map((r) => r.q).join('; '));
process.exit(na >= Number(process.env.MIN_HITS || 15) && !regress.length ? 0 : 1);
