import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { chromium } from 'playwright-core';

const privateNetworks = new BlockList();
for (const [address, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3],
]) privateNetworks.addSubnet(address, bits);
privateNetworks.addSubnet('2001:db8::', 32, 'ipv6');
privateNetworks.addSubnet('2002::', 16, 'ipv6');

export class BrowserDemoError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

export function siteUrl(value) {
  let url;
  try { url = new URL(value); } catch { /* report below */ }
  const host = url?.hostname;
  if (!host || url.protocol !== 'https:' || url.port || url.username || url.password ||
      !host.includes('.') || host.endsWith('.') || isIP(host) ||
      /\.(localhost|local|internal|test|invalid|example|onion)$/i.test(host)) {
    throw new BrowserDemoError('Enter a public HTTPS website URL.');
  }
  return url;
}

export async function publicSite(value) {
  const url = siteUrl(value);
  const addresses = await lookup(url.hostname, { all: true }).catch(() => []);
  if (!addresses.length || addresses.some(({ address, family }) =>
    family === 4 ? privateNetworks.check(address) : !/^[23][0-9a-f]{3}:/i.test(address) || privateNetworks.check(address, 'ipv6'))) {
    throw new BrowserDemoError('That hostname must resolve to a public website.');
  }
  return url;
}

export function siteDomain(url) { return url.hostname.replace(/^www\./, ''); }

export function isOnSite(value, domain) {
  try {
    const { hostname } = siteUrl(value);
    return hostname === domain || hostname.endsWith('.' + domain);
  } catch { return false; }
}

const CONTROL = 'a[href], button, input:not([type=hidden]), select, summary, [role=button], [role=tab], [role=menuitem], [role=checkbox], [role=switch], [role=radio], [role=searchbox]';
const CONTENT = 'h1,h2,h3,h4,h5,h6,p,li,dt,dd,td,blockquote,pre,summary';
const HIGHLIGHT = 'perxona-demo-highlight';

function inspectControls(input) {
  return (Array.isArray(input) ? input : [input]).slice(0, 1600).flatMap((el, index) => {
    if (el.closest('[hidden],[inert],[aria-hidden=true]') || !el.getClientRects().length ||
        getComputedStyle(el).visibility !== 'visible') return [];
    const item = inspect(el);
    return item.label ? [{ index, ...item }] : [];
  });

  function inspect(el) {
    const tag = el.tagName.toLowerCase();
    const type = (el.getAttribute('type') || (tag === 'button' ? el.type : '') || '').toLowerCase();
    const namedBy = (el.getAttribute('aria-labelledby') || '').split(/\s+/).map(id => document.getElementById(id)?.innerText).filter(Boolean).join(' ');
    const label = String(el.getAttribute('aria-label') || namedBy || el.labels?.[0]?.innerText ||
      (tag !== 'select' && el.innerText) || el.getAttribute('placeholder') || el.getAttribute('title') ||
      (type === 'submit' && el.value) || el.getAttribute('name') || '').replace(/\s+/g, ' ').trim().slice(0, 110);
    const disabled = el.matches(':disabled,[aria-disabled=true]') || Boolean(el.closest('[inert]'));
    const role = el.getAttribute('role') || (
      tag === 'a' ? 'link' : tag === 'select' ? 'select' : tag === 'input' ? type || 'text' : 'button'
    );
    const href = tag === 'a' ? el.href : '';
    const form = el.form || el.closest('form');
    const formAction = el.hasAttribute('formaction') ? el.formAction : form?.action;
    const formMethod = (el.getAttribute('formmethod') || form?.method || '').toLowerCase();
    const state = el.getAttribute('aria-expanded') !== null ? (el.getAttribute('aria-expanded') === 'true' ? 'expanded' : 'collapsed') :
      el.getAttribute('aria-checked') ?? el.getAttribute('aria-selected') ??
      (['checkbox', 'radio'].includes(type) ? String(el.checked) : undefined);
    const options = tag === 'select' ? Array.from(el.options).slice(0, 25).map(option => option.label.slice(0, 75)) : undefined;
    const search = /search/i.test([label, el.name, form?.getAttribute('role'), form?.getAttribute('action')].filter(Boolean).join(' ')) ||
      type === 'search' || role === 'searchbox';
    return { tag, label, disabled, role, href, formAction, formMethod, type, state, options, search,
      download: el.hasAttribute('download'), opener: el.hasAttribute('aria-expanded') || ![null, 'false'].includes(el.getAttribute('aria-haspopup')) };
  }
}

// Use the same selector for indexing and action lookup.
const signature = control => JSON.stringify([control.tag, control.label, control.role, control.href, control.type, control.formAction, control.formMethod]);
function ref(index, control, pageUrl) {
  const source = pageUrl + '\n' + signature(control);
  let hash = 0;
  for (const char of source) hash = (Math.imul(hash, 31) + char.codePointAt(0)) >>> 0;
  return `c${index}-${hash.toString(36)}`;
}

async function controlsOn(page) {
  const items = await page.locator(CONTROL).evaluateAll(inspectControls);
  const url = page.url();
  return items.map(control => ({ ...control, id: ref(control.index, control, url) }));
}

const summarize = ({ id, label, role, disabled, state, options }) => ({ id, label, role, disabled, state, options });
const words = value => String(value || '').toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
function relevance(query, text) {
  const needles = words(query);
  const haystack = words(text);
  return needles.filter(word => haystack.includes(word)).length + (needles.length && text.toLowerCase().includes(String(query).toLowerCase()) ? 2 : 0);
}

function mark(el, attr) {
  el.scrollIntoView({ block: 'center', inline: 'nearest' });
  const previous = [el.style.getPropertyValue('outline'), el.style.getPropertyPriority('outline')];
  if (el.hasAttribute(attr)) return;
  const marker = Math.random().toString(36);
  el.setAttribute(attr, marker);
  el.style.setProperty('outline', '4px solid #713fff', 'important');
  const applied = el.style.getPropertyValue('outline');
  setTimeout(() => {
    if (el.getAttribute(attr) !== marker) return;
    if (el.style.getPropertyValue('outline') === applied) el.style.setProperty('outline', ...previous);
    el.removeAttribute(attr);
  }, 2400);
}

const unsafe = /\b(buy|purchase|checkout|order|payment|pay|donate|subscribe|unsubscribe|book|reserve|send|delete|remove|revoke|submit|upload|download|sign[ -]?(in|up|out)|log[ -]?(in|out)|register|save changes|confirm)\b/i;
const safeButton = /\b(search|menu|filter|sort|next|previous|show|hide|expand|collapse|close|back|appearance|theme|contents|more|less|view|open|details|settings)\b/i;

export async function runBrowserTool(page, domain, name, args) {
  if (!isOnSite(page.url(), domain)) throw new BrowserDemoError('The browser left the selected public site.');
  const pageUrl = () => {
    const url = new URL(page.url());
    return url.origin + url.pathname + url.hash;
  };
  if (name === 'read') {
    const target = String(args.target || '').trim().slice(0, 160);
    const main = page.locator('main, [role=main]').first();
    const root = await main.count() ? main : page.locator('body');
    const sections = target ? await root.locator(CONTENT).evaluateAll(els => els
      .filter(el => el.getClientRects().length && !el.closest('[hidden],[aria-hidden=true]') && getComputedStyle(el).visibility === 'visible')
      .map(el => el.innerText.replace(/\s+/g, ' ').trim().slice(0, 420)).filter(Boolean).slice(0, 1000)) : [];
    const matches = sections.map(text => ({ text, score: relevance(target, text) }))
      .filter(item => item.score > 0).sort((a, b) => b.score - a.score).slice(0, 8).map(item => item.text);
    const text = target ? matches.join('\n') : (await root.innerText({ timeout: 3500 })).trim().slice(0, 5500);
    return { ok: Boolean(text), text, ...(text ? {} : { error: 'No matching visible text. Try a shorter phrase.' }), url: pageUrl() };
  }
  const controls = await controlsOn(page);
  if (name === 'get_page') {
    const headings = await page.locator('h1,h2,h3').evaluateAll(els => els.filter(el => el.getClientRects().length)
      .slice(0, 18).map(el => el.innerText.trim().slice(0, 120)));
    return { ok: true, title: (await page.title()).slice(0, 160), url: pageUrl(), headings, controls: controls.slice(0, 45).map(summarize) };
  }
  if (name === 'find') {
    const matches = controls.map(control => ({ control, score: relevance(String(args.query || '').slice(0, 160), control.label + ' ' + control.role) }))
      .filter(item => item.score > 0).sort((a, b) => b.score - a.score).slice(0, 12).map(item => summarize(item.control));
    return { ok: true, matches, url: pageUrl() };
  }
  const control = controls.find(item => item.id === args.target);
  if (!control || control.disabled) return { ok: false, error: 'That control is unavailable. Find it again in the current page.' };
  const el = await page.locator(CONTROL).nth(control.index).elementHandle({ timeout: 3500 });
  const action = args.action;
  try {
    const [latest] = await el.evaluate(inspectControls);
    if (!latest || latest.disabled || ref(control.index, latest, page.url()) !== control.id) return { ok: false, error: 'The page changed. Find the control again.' };
    const allowedSearch = control.search && (!control.formAction || (control.formMethod === 'get' && isOnSite(control.formAction, domain)));
    const readable = !unsafe.test(control.label) && !unsafe.test(control.href.replace(/[-_/]/g, ' ')) && !control.download;
    const toggle = ['checkbox', 'radio', 'switch'].includes(control.role);
    const navigates = control.tag === 'a' && isOnSite(control.href, domain);
    const safeClick = ['click', 'toggle'].includes(action) && readable &&
      (control.tag === 'a' ? navigates : control.formAction ?
        (control.type !== 'submit' || allowedSearch) && (allowedSearch || toggle || control.opener) :
        toggle || control.opener || control.tag === 'summary' || ['tab', 'menuitem'].includes(control.role) || safeButton.test(control.label));
    const fill = ['fill', 'search'].includes(action) && readable && control.tag === 'input' && ['text', 'search', 'searchbox'].includes(control.role) &&
      allowedSearch && typeof args.value === 'string' && args.value.trim().length > 0 && args.value.length <= 160;
    const select = action === 'select' && control.tag === 'select' && readable && typeof args.value === 'string' && control.options.includes(args.value);
    if (!(safeClick || fill || select || action === 'highlight')) {
      return { ok: false, error: 'This demo can navigate, search and use ordinary page controls. That action is unavailable.' };
    }
    await el.evaluate(mark, HIGHLIGHT);
    if (fill) {
      await el.fill(args.value.trim(), { timeout: 3500 });
      if (action === 'search') await el.press('Enter', { timeout: 4500 });
    } else if (select) {
      await el.selectOption({ label: args.value }, { timeout: 3500 });
    } else if (safeClick) {
      if (navigates && (await el.getAttribute('target'))?.toLowerCase() === '_blank') await page.goto(control.href, { waitUntil: 'domcontentloaded', timeout: 8500 });
      else await el.click({ timeout: 5000 });
    }
    if (!isOnSite(page.url(), domain)) throw new BrowserDemoError('The browser left the selected public site.');
    return { ok: true, action, label: control.label, url: pageUrl() };
  } finally {
    await el.dispose().catch(() => {});
  }
}

export async function withBrowserPage(endpoint, work) {
  const browser = await chromium.connectOverCDP(endpoint, { timeout: 9000, noDefaults: true });
  try {
    const page = browser.contexts()[0]?.pages()[0];
    if (!page) throw new BrowserDemoError('The demo browser tab is unavailable. Open a new session.', 410);
    page.setDefaultTimeout(5500);
    return await work(page);
  } finally {
    await browser.close().catch(() => {});
  }
}
