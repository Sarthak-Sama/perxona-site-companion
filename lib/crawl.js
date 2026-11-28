import * as cheerio from 'cheerio';

const DANGER_RE = /\b(delete|remove|cancel|unsubscribe|pay|submit|unblock|revoke|confirm|create key)\b/i;
const CONTROL_SEL = 'a[href], button, input:not([type=hidden]), select, textarea, [role=switch], [role=tab], [role=checkbox], [role=radio], summary, [data-op]';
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
  // Opener text without badges/counters/decorations, for use as a view title.
  const titleOf = (el) => {
    const $el = $(el);
    if ($el.attr('aria-label') || $el.attr('aria-labelledby')) return labelOf(el);
    const $c = $el.clone();
    $c.find('[aria-hidden=true], [class*=badge], [class*=count], [class*=chip], [class*=chev]').remove();
    return clean($c.text()) || labelOf(el);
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
  const hasRoutes = routes.length > 0;
  if (!hasRoutes) routes.push({ route: url.pathname, title: clean($('title').text()) || url.pathname });

  // ---- 1. Find view elements (pages, tabs, accordions, dialogs, drawers, menus) ----
  const views = new Map(); // element -> view record
  const openerOf = new Map(); // id -> first element that opens it
  const byAttr = (attr, fn) => $(`[${attr}]`).each((_, el) => { if ($(el).closest('[data-operator-ignore]').length) return; fn(el, $(el).attr(attr)); });
  const expanded = new Set(); // ids targeted by aria-expanded triggers
  byAttr('aria-controls', (el, v) => v.split(/\s+/).filter(Boolean).forEach((id) => {
    if (!openerOf.has(id)) openerOf.set(id, el);
    if ($(el).is('[aria-expanded]')) expanded.add(id);
  }));
  byAttr('data-target', (el, v) => { const id = v.replace(/^#/, ''); if (id && !openerOf.has(id)) openerOf.set(id, el); });
  byAttr('href', (el, v) => { if (/^#[^/!]/.test(v) && !openerOf.has(v.slice(1))) openerOf.set(v.slice(1), el); });

  const addView = (el, kind, extra = {}) => { if (!views.has(el)) views.set(el, { el, kind, ...extra }); };
  if (!hasRoutes) addView($('body')[0] || $.root()[0], 'page', { route: url.pathname });
  $('*').each((_, el) => {
    const $el = $(el);
    if ($el.closest('[data-operator-ignore]').length || /^(html|head|body|script|style)$/i.test(el.tagName)) return;
    const id = $el.attr('id');
    const role = $el.attr('role');
    if ($el.is('[data-route]')) return addView(el, 'page', { route: $el.attr('data-route') });
    if (role === 'tabpanel') return addView(el, 'tab');
    if (role === 'dialog' || role === 'alertdialog' || $el.attr('aria-modal') === 'true') {
      const hint = `${$el.attr('aria-label') || ''} ${id || ''} ${$el.attr('class') || ''}`;
      return addView(el, /drawer|filter|panel/i.test(hint) ? 'drawer' : 'dialog');
    }
    if (el.tagName.toLowerCase() === 'details') return addView(el, 'accordion');
    if (id && expanded.has(id)) {
      const trig = openerOf.get(id);
      const popup = trig && $(trig).attr('aria-haspopup') && $(trig).attr('aria-haspopup') !== 'false';
      return addView(el, popup || role === 'menu' ? 'menu' : 'accordion');
    }
  });
  for (const v of views.values()) $(v.el).attr('data-pxo-view', '1');
  const domView = (el) => { for (const p of $(el).parents().toArray()) if (views.has(p)) return views.get(p); return null; };

  // ---- 2. Controls (ids first, views attached afterwards) ----
  const controls = [];
  const ctlIds = new Map();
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
    const revealPath = [];
    $el.parents().each((_, p) => {
      if (views.get(p)?.kind === 'page') return false;
      const $p = $(p);
      if ($p.is('[hidden], [aria-hidden=true]')) revealPath.unshift(containerLabel(p));
    });
    // modal openers/closers are not themselves destructive unless explicitly marked
    const danger = $el.is('[data-danger]') || (!$el.is('[data-target], [data-close]') && DANGER_RE.test(label));
    const selector = op ? `[data-op="${op}"]` : $el.attr('id') ? `#${$el.attr('id')}` : '';
    const c = { id, label, route: url.pathname, role, selector };
    if (revealPath.length) c.revealPath = revealPath;
    if (danger) c.danger = true;
    ctlIds.set(el, id);
    controls.push(c);
    c._el = el;
  });

  // ---- 3. Resolve parent / route / path / id / title for each view ----
  const pathSlug = slug(url.pathname.replace(/^\/+|\/+$/g, '').replace(/\//g, '-'));
  let globalView = null;
  const getGlobal = () => globalView || (globalView = { el: null, kind: 'section', id: `${pathSlug ? pathSlug + '/' : ''}site`, route: url.pathname, title: 'Site-wide (header, menus, shared dialogs)', path: [], done: true });
  const usedIds = new Set();
  const uniq = (id) => { let n = id, i = 2; while (usedIds.has(n)) n = `${id}-${i++}`; usedIds.add(n); return n; };
  const openerFor = (v) => {
    const $el = $(v.el);
    const id = $el.attr('id');
    if (v.kind === 'accordion' && v.el.tagName.toLowerCase() === 'details') return $el.children('summary').first()[0];
    if (v.kind === 'tab') {
      const lb = ($el.attr('aria-labelledby') || '').split(/\s+/)[0];
      const tab = id && openerOf.get(id);
      if (tab) return tab;
      if (lb) return byId(lb)[0];
      return undefined;
    }
    return id ? openerOf.get(id) : undefined;
  };
  const resolve = (v) => {
    if (v.done) return v;
    if (v.state === 'visiting') return null;
    v.state = 'visiting';
    const opener = openerFor(v);
    if (opener && $(opener).closest('[data-operator-ignore]').length) v.opener = undefined; else v.opener = opener;
    const inside = (a, b) => a === b || $(a).parents().toArray().includes(b);
    let parent = null;
    if (v.kind !== 'page') {
      const viaOpener = v.opener && !inside(v.opener, v.el) ? domView(v.opener) : null;
      parent = (viaOpener && resolve(viaOpener)) || (domView(v.el) && resolve(domView(v.el))) || null;
    }
    if (!parent && v.kind !== 'page') parent = getGlobal();
    v.parent = parent || undefined;
    const openerId = v.opener ? (ctlIds.get(v.opener) || $(v.opener).attr('data-op') || slug(labelOf(v.opener))) : '';
    const openerLabel = v.opener ? titleOf(v.opener) : '';
    const $el = $(v.el);
    const heading = clean($el.find('h1,h2,h3,h4,[role=heading]').first().text());
    if (v.kind === 'page') {
      v.title = clean($el.find('h1,h2').first().text()) || (hasRoutes ? v.route : clean($('title').text()) || url.pathname);
      v.path = [];
      v.baseId = hasRoutes ? (slug(v.route.replace(/^[#/]+/, '').replace(/\//g, '-')) || 'home') : (pathSlug || 'home');
      v.id = uniq(v.baseId);
    } else {
      const ariaLabel = clean($el.attr('aria-label'));
      v.title = (v.kind === 'dialog' || v.kind === 'drawer' ? ariaLabel || openerLabel : openerLabel || ariaLabel) || heading || clean($el.attr('id')) || v.kind;
      v.path = [...(parent?.path || []), ...(openerId ? [openerId] : [])];
      v.id = uniq(`${parent ? parent.id + '/' : ''}${slug(v.title) || v.kind}`);
      v.route = parent?.route || $el.closest('[data-route]').attr('data-route') || url.pathname;
    }
    v.done = true;
    return v;
  };
  for (const v of views.values()) resolve(v);
  for (const v of views.values()) if (!v.done) { v.state = ''; resolve(v); }

  // ---- 4. Summaries ----
  const summaryOf = (v) => {
    const $c = $(v.el).clone();
    $c.find('script,style,[data-pxo-view]').remove();
    $c.removeAttr('data-pxo-view');
    const $h = $c.find('h1,h2,h3,h4,[role=heading]').first();
    const heading = clean($h.text());
    $h.remove();
    $c.children('summary').remove();
    $c.find('*').before(' ');
    const text = clean($c.text()).slice(0, 100);
    return clean([heading, text].filter(Boolean).join(' — ')).slice(0, 140);
  };
  const outViews = [];
  const all = [...views.values()];
  for (const v of all) {
    const o = { id: v.id, kind: v.kind, route: v.route, title: v.title, path: v.path };
    if (v.parent) o.parent = v.parent.id;
    const sm = summaryOf(v);
    if (sm) o.summary = sm;
    outViews.push(o);
  }

  // ---- 5. Attach views to controls ----
  for (const c of controls) {
    const v = domView(c._el) || getGlobal();
    c.view = v.id;
    c.route = v.route;
    delete c._el;
  }
  if (globalView && !outViews.some((o) => o.id === globalView.id)) outViews.unshift({ id: globalView.id, kind: 'section', route: globalView.route, title: globalView.title, path: [] });

  const links = new Set();
  $('a[href]').each((_, a) => {
    try {
      const u = new URL($(a).attr('href'), url);
      if (u.origin === url.origin && !u.hash && u.pathname !== url.pathname) links.add(u.origin + u.pathname);
    } catch {}
  });
  return { version: 2, site: url.origin + url.pathname, generatedBy: 'static', routes, views: outViews, controls, links: [...links] };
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
  const views = [...first.views];
  const controls = [...first.controls];
  const viewIds = new Set(views.map((v) => v.id));
  const extra = first.links.slice(0, maxPages - 1);
  const results = await Promise.allSettled(extra.map(async (u) => extractManifest(await fetchHtml(u), u)));
  const ids = new Set(controls.map((c) => c.id));
  for (const r of results) {
    if (r.status !== 'fulfilled') continue;
    routes.push(...r.value.routes);
    for (const v of r.value.views) if (!viewIds.has(v.id)) { viewIds.add(v.id); views.push(v); }
    for (const c of r.value.controls) if (!ids.has(c.id)) { ids.add(c.id); controls.push(c); }
  }
  return { manifest: { version: 2, site: start.origin + start.pathname, generatedBy: 'static', routes, views, controls }, pages: 1 + results.filter((r) => r.status === 'fulfilled').length };
}
