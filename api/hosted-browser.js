import { createHmac, timingSafeEqual } from 'node:crypto';
import { streamAgent } from '../lib/stream-agent.js';
import { hostedPrompt, hostedTools } from '../lib/hosted-agent.js';
import { BrowserDemoError, isOnSite, publicSite, runBrowserTool, siteDomain, withBrowserPage } from '../lib/hosted-browser.js';
import { env } from '../lib/http.js';

const TTL = 10 * 60;
const MAX_BODY = 192 * 1024;
const PROVIDER = 'https://api.browserbase.com/v1/sessions';

const json = (data, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });

function equal(a, b) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

const mac = (value, key) => createHmac('sha256', key).update('perxona:hosted-session:' + value).digest('base64url');
function issue(session, domain, key) {
  const payload = Buffer.from(JSON.stringify({ id: session.id, domain, expires: Date.now() + TTL * 1000 })).toString('base64url');
  return payload + '.' + mac(payload, key);
}

function verify(token, key) {
  if (typeof token !== 'string' || token.length > 900) throw new BrowserDemoError('Open a live browser first.', 401);
  const parts = token.split('.');
  if (parts.length !== 2 || !equal(parts[1], mac(parts[0], key))) throw new BrowserDemoError('Open a live browser first.', 401);
  const session = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
  if (session.expires <= Date.now()) throw new BrowserDemoError('This session expired. Open the site again.', 410);
  return session;
}

async function provider(key, path = '', payload) {
  const response = await fetch(PROVIDER + path, {
    method: payload ? 'POST' : 'GET',
    headers: { 'X-BB-API-Key': key, 'Content-Type': 'application/json' },
    body: payload ? JSON.stringify(payload) : undefined,
    redirect: 'error',
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) {
    if (response.status === 404) throw new BrowserDemoError('This browser session is unavailable. Open the site again.', 410);
    if ([409, 429].includes(response.status)) throw new BrowserDemoError('All demo browsers are busy. Close another session or try again.', 503);
    throw new BrowserDemoError('The cloud browser provider could not complete the request.', 502);
  }
  return response.json();
}

function providerUrl(value, protocol) {
  let url;
  try { url = new URL(value); } catch { /* report below */ }
  if (url?.protocol !== protocol || !(url.hostname === 'browserbase.com' || url.hostname.endsWith('.browserbase.com'))) {
    throw new BrowserDemoError('The cloud browser returned an unavailable connection.', 502);
  }
  return url.href;
}

const release = (key, id) => provider(key, '/' + encodeURIComponent(id), { status: 'REQUEST_RELEASE' });

async function launch(body, key, req) {
  if (typeof body.url !== 'string' || body.url.length > 2048) throw new BrowserDemoError('Enter a public HTTPS website URL.');
  const url = await publicSite(body.url);
  const domain = siteDomain(url);
  const session = await provider(key, '', {
    keepAlive: true,
    timeout: TTL,
    browserSettings: {
      allowedDomains: [domain], viewport: { width: 1280, height: 850 },
      solveCaptchas: false, recordSession: false, logSession: false,
    },
    ...(env('BROWSERBASE_PROJECT_ID') ? { projectId: env('BROWSERBASE_PROJECT_ID') } : {}),
  });
  try {
    const pageInfo = await withBrowserPage(providerUrl(session.connectUrl, 'wss:'), async (page) => {
      const loaded = await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 14000 });
      if (!isOnSite(page.url(), domain) || !loaded?.ok()) {
        throw new BrowserDemoError('The site could not load in the cloud browser. Try another public page.', 422);
      }
      return runBrowserTool(page, domain, 'get_page', {});
    });
    const live = await provider(key, '/' + encodeURIComponent(session.id) + '/debug');
    const liveUrl = providerUrl(live.pages?.[0]?.debuggerFullscreenUrl || live.debuggerFullscreenUrl, 'https:');
    req.signal.throwIfAborted();
    return json({ token: issue(session, domain, key), liveUrl, title: pageInfo.title, url: pageInfo.url });
  } catch (error) {
    await release(key, session.id).catch(() => {});
    throw error;
  }
}

export async function POST(req) {
  const key = env('BROWSERBASE_API_KEY');
  const accessCode = env('HOSTED_DEMO_ACCESS_CODE');
  if (!key || accessCode.length < 16) return json({ error: 'The hosted demo needs a Browserbase key and a configured demo access code.' }, 503);
  const declaredOrigin = req.headers.get('origin');
  if (declaredOrigin && declaredOrigin !== new URL(req.url).origin) return json({ error: 'Open the demo from its own page.' }, 403);
  if (Number(req.headers.get('content-length')) > MAX_BODY) return json({ error: 'The request is too large.' }, 413);
  let body;
  try {
    const text = await req.text();
    if (Buffer.byteLength(text) > MAX_BODY) return json({ error: 'The request is too large.' }, 413);
    body = JSON.parse(text);
  } catch { return json({ error: 'Invalid request.' }, 400); }
  if (!body || typeof body !== 'object') return json({ error: 'Invalid request.' }, 400);
  try {
    if (body.op === 'open') {
      if (typeof body.accessCode !== 'string' || !equal(body.accessCode, accessCode)) throw new BrowserDemoError('The demo access code is incorrect.', 401);
      return await launch(body, key, req);
    }
    const session = verify(body.token, key);
    if (body.op === 'end') {
      await release(key, session.id);
      return json({ ok: true });
    }
    if (body.op !== 'agent' && (body.op !== 'tool' || !hostedTools.some(tool => tool.function.name === body.name))) {
      throw new BrowserDemoError('Unknown browser operation.');
    }
    const remote = await provider(key, '/' + encodeURIComponent(session.id));
    if (remote.status !== 'RUNNING') throw new BrowserDemoError('This browser session ended. Open the site again.', 410);
    if (body.op === 'agent') {
      const response = await streamAgent(req, { body, system: hostedPrompt, tools: hostedTools });
      // This endpoint and its short-lived session token are local to the hosted demo.
      response.headers.delete('Access-Control-Allow-Origin');
      return response;
    }
    const args = body.args && typeof body.args === 'object' ? body.args : {};
    return await withBrowserPage(providerUrl(remote.connectUrl, 'wss:'), async page => {
      req.signal.throwIfAborted();
      return json(await runBrowserTool(page, session.domain, body.name, args));
    });
  } catch (error) {
    if (error instanceof BrowserDemoError) return json({ error: error.message }, error.status);
    if (body.op === 'tool') return json({ ok: false, error: 'The browser control was unavailable or timed out. Inspect the page and try again.' });
    return json({ error: 'The live browser did not respond. Try opening the site again.' }, 502);
  }
}
