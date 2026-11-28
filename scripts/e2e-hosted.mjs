// npm run build:hosted && node scripts/e2e-hosted.mjs
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { extname, resolve } from 'node:path';
import { chromium } from 'playwright';
import { POST } from '../api/hosted-browser.js';
import { runBrowserTool, siteDomain, siteUrl } from '../lib/hosted-browser.js';

const fixture = 'https://demo.example.org/';
const html = `<!doctype html><title>Unmodified docs fixture</title>
<main style="margin:60px;font:18px system-ui">
  <h1>Public documentation</h1>
  <button aria-expanded="false" aria-controls="filters" onclick="
    this.setAttribute('aria-expanded', 'true'); document.getElementById('filters').hidden = false
  ">Open filters</button>
  <div id="filters" hidden><label>Language <select><option>English</option><option>Japanese</option></select></label></div>
  <form action="/results" method="get"><input type="search" name="q" placeholder="Search documentation"></form>
  <form action="/settings" method="post"><button>Delete account</button></form>
  <a href="https://outside.example.org/">External resource</a>
  <p>The shortcut for command search is Control plus K.</p>
</main>`;

function runOn(page, name, args = {}) {
  return runBrowserTool(page, 'demo.example.org', name, args);
}

async function verifyBrowserTools(browser) {
  const page = await browser.newPage();
  await page.route('https://demo.example.org/**', route => route.fulfill({
    contentType: 'text/html',
    body: new URL(route.request().url()).pathname === '/results' ? '<h1>Search results</h1>' : html,
  }));
  await page.goto(fixture);
  const initial = await runOn(page, 'get_page');
  assert.equal(initial.title, 'Unmodified docs fixture');
  assert.ok(initial.headings.includes('Public documentation'));
  assert.equal((await runOn(page, 'find', { query: 'language' })).matches.length, 0);
  const find = async query => (await runOn(page, 'find', { query })).matches[0].id;
  const click = async target => runOn(page, 'act', { target, action: 'click' });
  const filter = await find('open filters');
  assert.equal((await click(filter)).ok, true);
  assert.ok(await page.locator('#filters').isVisible());
  assert.equal((await runOn(page, 'act', { target: await find('language'), action: 'select', value: 'Japanese' })).ok, true);
  assert.equal(await page.locator('select').inputValue(), 'Japanese');
  assert.match((await runOn(page, 'read', { target: 'shortcut' })).text, /Control plus K/);
  assert.equal((await click(await find('delete account'))).ok, false);
  assert.equal((await click(await find('external resource'))).ok, false);
  const search = await find('search documentation');
  assert.equal((await runOn(page, 'act', { target: search, action: 'search', value: 'keyboard' })).ok, true);
  assert.equal(new URL(page.url()).searchParams.get('q'), 'keyboard');
  assert.match((await runOn(page, 'read')).text, /Search results/);
  assert.equal((await click(filter)).ok, false);
  await page.close();
}

function sse(delta) {
  return 'data: ' + JSON.stringify({ choices: [{ delta }] }) + '\n\ndata: [DONE]\n\n';
}

async function verifyHostedUI(browser, width, height) {
  const page = await browser.newPage({ viewport: { width, height } });
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  const base = 'http://localhost:3030';
  const code = 'demo-test-phrase-27';
  let didSearch = false;
  let released = 0;

  await page.addInitScript(() => {
    window.SpeechRecognition = class {
      start() { window.demoRecognizer = this; this.onstart?.(); }
      stop() { this.onend?.(); }
    };
  });
  await page.route(base + '/**', async route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/config') return route.fulfill({ json: {
      perxonaPubKey: 'mock-key', presenterUrl: base + '/mock-presenter.js', voiceMode: 'perxona',
    } });
    if (url.pathname === '/mock-presenter.js') return route.fulfill({ contentType: 'text/javascript', body: `
      customElements.define('sv-presenter', class extends HTMLElement {
        connectedCallback() {
          this.style.cssText += 'display:grid;place-items:center;color:#ecfff9';
          this.innerText = 'Mock avatar';
        }
        resumeAudioPlayback() { return Promise.resolve(); }
        initializeWithConnectKey() {
          this.dispatchEvent(new CustomEvent('PRESENTER_STATUS', { detail: { status: 'Ready' } }));
          return Promise.resolve();
        }
        present(text) { this.dataset.spoken = text; return Promise.resolve({ success: true }); }
        setListening() {}
        setThinking() {}
        interruptPresentation() {}
      });
    ` });
    if (url.pathname === '/api/tts') return route.fulfill({ status: 503 });
    if (url.pathname === '/mock-view') return route.fulfill({ contentType: 'text/html', body: html });
    if (url.pathname === '/api/hosted-browser') {
      const body = route.request().postDataJSON();
      if (body.op === 'open') {
        if (body.accessCode !== code) return route.fulfill({ status: 401, json: { error: 'The demo access code is incorrect.' } });
        assert.equal(body.url, 'https://demo.example.org');
        return route.fulfill({ json: { url: fixture, token: 'test-token', liveUrl: base + '/mock-view', title: 'Unmodified docs fixture' } });
      }
      assert.equal(body.token, 'test-token');
      if (body.op === 'end') {
        released++;
        return route.fulfill({ json: { ok: true } });
      }
      if (body.op === 'tool') {
        assert.equal(body.name, 'act');
        assert.equal(body.args?.value, 'keyboard');
        didSearch = true;
        return route.fulfill({ json: { ok: true, url: fixture + 'results', label: 'Search documentation' } });
      }
      assert.equal(body.op, 'agent');
      const turn = body.messages.at(-1);
      const delta = turn.role === 'tool' ? { content: 'The search results are open.' } : { tool_calls: [{
        index: 0, id: 'call_search', function: {
          name: 'act', arguments: JSON.stringify({ target: 'c3-demo', action: 'search', value: 'keyboard' }),
        },
      }] };
      if (turn.role === 'user') assert.match(turn.content, /search for keyboard/i);
      return route.fulfill({ contentType: 'text/event-stream', body: sse(delta) });
    }
    const pathname = url.pathname === '/hosted-demo/' ? '/hosted-demo/index.html' : url.pathname;
    const type = {
      '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml',
    }[extname(pathname)] || 'text/html';
    return route.fulfill({ contentType: type, body: await readFile(new URL('../public' + pathname, import.meta.url)) });
  });

  await page.goto(base + '/hosted-demo/');
  await page.locator('h1').waitFor();
  assert.match(await page.title(), /Be the Dictator/);
  assert.equal(await page.locator('.brand img').evaluate(img => img.naturalWidth > 0), true);
  await page.keyboard.press('Tab');
  assert.equal(await page.locator('#site-url').evaluate(el => el === document.activeElement && el.matches(':focus-visible')), true);
  const open = page.getByRole('button', { name: 'Open site' });
  const beforeHover = await open.evaluate(el => getComputedStyle(el).backgroundColor);
  await open.hover();
  assert.notEqual(await open.evaluate(el => getComputedStyle(el).backgroundColor), beforeHover);
  await page.getByLabel('Website URL').fill('demo.example.org');
  await page.getByLabel('Demo access code').fill('wrong code');
  await open.click();
  await page.getByText('The demo access code is incorrect.').waitFor();
  await page.getByLabel('Demo access code').fill(code);
  await open.click();
  await page.getByRole('complementary', { name: 'Be the Dictator voice assistant' }).waitFor();
  await page.frameLocator('#live').getByRole('heading', { name: 'Public documentation' }).waitFor();
  await page.locator('sv-presenter').getByText('Mock avatar').waitFor();
  const boxes = await page.locator('#assistant, #live').evaluateAll(els =>
    els.map(el => { const b = el.getBoundingClientRect(); return [b.left, b.top, b.right, b.bottom]; }));
  const [stage, dock] = boxes;
  assert.ok(dock[0] >= stage[0] && dock[1] >= stage[1] && dock[2] <= stage[2] && dock[3] <= stage[3]);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
  if (process.env.HOSTED_TEST_SCREENSHOTS) await page.screenshot({ path: resolve(process.env.HOSTED_TEST_SCREENSHOTS, `hosted-${width}.png`) });
  await page.getByRole('button', { name: 'Hide avatar' }).click();
  assert.equal(await page.getByRole('button', { name: 'Show avatar' }).getAttribute('aria-expanded'), 'false');
  await page.getByRole('button', { name: 'Show avatar' }).click();
  await page.getByRole('button', { name: 'Start microphone' }).click();
  await page.getByText('Listening', { exact: true }).waitFor();
  await page.evaluate(() => {
    window.demoRecognizer.onresult({ resultIndex: 0, results: [Object.assign([{ transcript: 'Search for keyboard' }], { isFinal: true })] });
  });
  await page.getByText('The search results are open.').waitFor();
  await page.waitForFunction(() => document.querySelector('sv-presenter').dataset.spoken === 'The search results are open.');
  assert.equal(didSearch, true);
  assert.equal(await page.locator('#address').textContent(), fixture + 'results');
  await page.getByRole('button', { name: 'End session' }).click();
  await page.locator('h1').waitFor();
  assert.equal(released, 1);
  assert.deepEqual(pageErrors, []);
  await page.close();
}

async function verifyAccess() {
  assert.throws(() => siteUrl('https://127.0.0.1'), /public HTTPS/i);
  assert.throws(() => siteUrl('https://secret@docs.example.org'), /public HTTPS/i);
  assert.equal(siteDomain(siteUrl('https://www.wikipedia.org')), 'wikipedia.org');
  process.env.BROWSERBASE_API_KEY = 'local-test-key';
  process.env.HOSTED_DEMO_ACCESS_CODE = 'local-test-access-code';
  const request = body => new Request('https://app.example.org/api/hosted-browser', {
    method: 'POST', body: JSON.stringify(body),
  });
  assert.equal((await POST(request({ op: 'open', url: fixture, accessCode: 'bad' }))).status, 401);
  assert.equal((await POST(request({ op: 'open', url: 'https://127.0.0.1', accessCode: process.env.HOSTED_DEMO_ACCESS_CODE }))).status, 400);
  assert.equal((await POST(request({ op: 'tool', token: 'not-a-signed-session', name: 'act' }))).status, 401);
}

await verifyAccess();
const browser = await chromium.launch();
try {
  await verifyBrowserTools(browser);
  await verifyHostedUI(browser, 1360, 900);
  await verifyHostedUI(browser, 390, 844);
  console.log('PASS hosted access, live DOM controls, voice turn, and desktop/mobile layout');
} finally {
  await browser.close();
}
