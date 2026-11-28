import * as cheerio from 'cheerio';

const DANGER_RE = /\b(delete|remove|cancel|unsubscribe|pay|submit|unblock|revoke|confirm|create key)\b/i;
const CONTROL_SEL = 'a[href], button, input:not([type=hidden]), select, textarea, [role=switch], [role=tab], [role=checkbox], [role=radio], [data-op]';
const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const slug = (s) => clean(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);

export function extractManifest(html, pageUrl) {
  const $ = cheerio.load(html);
  const url = new URL(pageUrl);
  const byId = (id) => (id ? $(`[id="${id}"]`).first() : $());

  const labelOf = (el) => {
    const $el = $(el);
    const aria = $el.attr('aria-label');
    if (aria) return clean(aria);
    const lb = $el.attr('aria-labelledby');
    if (lb) return clean(lb.split(/\s+/).map((i) => byId(i).text()).join(' '));
    const id = $el.attr('id');
    if (id) { const l = $(`label[for="${id}"]`).first(); if (l.length) return clean(l.text()); }
    const wrap = $el.closest('label');
    if (wrap.length) return clean(wrap.text());
    return clean($el.text() || $el.attr('placeholder') || $el.attr('title') || $el.attr('value') || $el.attr('name'));
  };
  const containerLabel = (c) => {
    const $c = $(c);
    const id = $c.attr('id');
    const opener = id ? $(`[aria-controls="${id}"], [data-target="#${id}"], a[href="#${id}"]`).first() : $();
    if (opener.length) return labelOf(opener[0]);
    return clean($c.attr('aria-label') || id || c.tagName);
  };
  const roleOf = (el) => {
    const $el = $(el);
    const r = $el.attr('role');
    if (r) return r;
    const t = el.tagName.toLowerCase();
    if (t === 'a') return 'link';
    if (t === 'select') return 'select';
    if (t === 'textarea') return 'textbox';
    if (t === 'input') { const ty = ($el.attr('type') || 'text').toLowerCase(); return ['checkbox', 'radio'].includes(ty) ? ty : ty === 'submit' || ty === 'button' ? 'button' : 'textbox'; }
    return 'button';
  };

  const routes = [];
  $('[data-route]').each((_, s) => {
    const $s = $(s);
    routes.push({ route: $s.attr('data-route'), title: clean($s.find('h1,h2').first().text()) || $s.attr('data-route') });
  });
  if (!routes.length) routes.push({ route: url.pathname, title: clean($('title').text()) || url.pathname });

  const controls = [];
  const seen = new Set();
  $(CONTROL_SEL).each((_, el) => {
    const $el = $(el);
    if ($el.closest('[data-operator-ignore]').length) return;
    const label = labelOf(el);
    if (!label || label.length > 80) return;
    const op = $el.attr('data-op');
    const role = roleOf(el);
    // Plain nav links without data-op are covered by routes.
    if (!op && role === 'link' && ($el.attr('href') || '').startsWith('#/')) return;
    let id = op || slug(label);
    if (seen.has(id)) { if (!op) return; id = `${id}-${controls.length}`; }
    seen.add(id);
    let routeEl = $el.closest('[data-route]');
    // Modals/drawers often live outside the page section: inherit the opener's route.
    if (!routeEl.length) {
      const holder = $el.parents('[hidden], [aria-hidden=true], [role=dialog]').last();
      const hid = holder.attr('id');
      const opener = hid ? $(`[aria-controls="${hid}"], [data-target="#${hid}"]`).first() : $();
      if (opener.length) routeEl = opener.closest('[data-route]');
    }
    const route = routeEl.attr('data-route') || url.pathname;
    const revealPath = [];
    $el.parents().each((_, p) => {
      if (routeEl.length && p === routeEl[0]) return false;
      const $p = $(p);
      if ($p.is('[hidden], [aria-hidden=true]')) revealPath.unshift(containerLabel(p));
    });
    // modal openers/closers are not themselves destructive unless explicitly marked
    const danger = $el.is('[data-danger]') || (!$el.is('[data-target], [data-close]') && DANGER_RE.test(label));
    const selector = op ? `[data-op="${op}"]` : $el.attr('id') ? `#${$el.attr('id')}` : '';
    const c = { id, label, route, role, selector };
    if (revealPath.length) c.revealPath = revealPath;
    if (danger) c.danger = true;
    controls.push(c);
  });

  const links = new Set();
  $('a[href]').each((_, a) => {
    try {
      const u = new URL($(a).attr('href'), url);
      if (u.origin === url.origin && !u.hash && u.pathname !== url.pathname) links.add(u.origin + u.pathname);
    } catch {}
  });
  return { routes, controls, links: [...links] };
}

export async function crawl(startUrl, { maxPages = 10 } = {}) {
  const start = new URL(startUrl);
  const fetchHtml = async (u) => {
    const r = await fetch(u, { headers: { 'User-Agent': 'PerxonaOperatorCrawler/1.0' }, signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error(`${u} → ${r.status}`);
    return r.text();
  };
  const first = extractManifest(await fetchHtml(start.href), start.href);
  const routes = [...first.routes];
  const controls = [...first.controls];
  const extra = first.links.slice(0, maxPages - 1);
  const results = await Promise.allSettled(extra.map(async (u) => extractManifest(await fetchHtml(u), u)));
  const ids = new Set(controls.map((c) => c.id));
  for (const r of results) {
    if (r.status !== 'fulfilled') continue;
    routes.push(...r.value.routes);
    for (const c of r.value.controls) if (!ids.has(c.id)) { ids.add(c.id); controls.push(c); }
  }
  return { manifest: { site: start.origin + start.pathname, routes, controls }, pages: 1 + results.filter((r) => r.status === 'fulfilled').length };
}
