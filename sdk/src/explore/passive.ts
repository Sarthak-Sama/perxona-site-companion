// Passive scan: build a ManifestV2 from the LIVE document without clicking anything.
// Port of lib/crawl.js view derivation (data-route pages, tabpanels, aria-controls panels, dialogs, details) to the real DOM.
// Also `mergeLive`: add controls the live page has but a stored manifest lacks (in memory only).
import type { LoadedManifest, ManifestControl, ManifestV2, View, ViewKind } from '../types';
import { clean } from '../state';
import { IGNORE, INTERACTIVE, currentRoute, labelOf, roleOf } from '../dom/snapshot';
import { isDanger } from '../dom/guard';
import { selectorFor, slug } from './util';

const GLOBAL = '*'; // route of site-wide chrome (header menus, shared dialogs); same convention as the static crawler's manifests
type Ctl = ManifestControl & { view: string };
type PView = { el: Element | null; kind: ViewKind; route?: string; id?: string; title?: string; path?: string[]; parent?: PView; opener?: Element; done?: boolean; state?: string };

const ignored = (el: Element) => !!el.closest(IGNORE);
export function passiveScan(opts: { maxControls?: number } = {}): ManifestV2 {
  const maxControls = opts.maxControls ?? 400;
  const here = currentRoute();
  const routeEls = [...document.querySelectorAll('[data-route]')].filter((e) => !ignored(e));
  const hasRoutes = routeEls.length > 0;
  const routes: { route: string; title: string }[] = [];
  for (const s of routeEls) {
    const r = s.getAttribute('data-route')!;
    if (!routes.some((x) => x.route === r)) routes.push({ route: r, title: clean(s.querySelector('h1,h2')?.textContent) || r });
  }
  if (!hasRoutes) routes.push({ route: here, title: clean(document.title) || here });

  const views = new Map<Element, PView>();
  const openerOf = new Map<string, Element>();
  const expanded = new Set<string>();
  for (const el of document.querySelectorAll('[aria-controls]')) {
    if (ignored(el)) continue;
    for (const id of (el.getAttribute('aria-controls') || '').split(/\s+/).filter(Boolean)) {
      if (!openerOf.has(id)) openerOf.set(id, el);
      if (el.hasAttribute('aria-expanded')) expanded.add(id);
    }
  }
  for (const el of document.querySelectorAll('[data-target], [data-bs-target]')) {
    if (ignored(el)) continue;
    const id = (el.getAttribute('data-target') || el.getAttribute('data-bs-target') || '').replace(/^#/, '');
    if (id && !openerOf.has(id)) openerOf.set(id, el);
  }
  for (const el of document.querySelectorAll('a[href^="#"]')) {
    const v = el.getAttribute('href') || '';
    if (ignored(el) || !/^#[^/!]/.test(v) || openerOf.has(v.slice(1))) continue;
    openerOf.set(v.slice(1), el);
  }

  const addView = (el: Element, kind: ViewKind, extra: Partial<PView> = {}) => { if (!views.has(el)) views.set(el, { el, kind, ...extra }); };
  if (!hasRoutes) addView(document.body, 'page', { route: here });
  for (const el of document.querySelectorAll('*')) {
    if (ignored(el) || /^(html|head|body|script|style|svg|link|meta|noscript)$/i.test(el.tagName)) continue;
    const id = el.id;
    const role = el.getAttribute('role');
    if (el.hasAttribute('data-route')) { addView(el, 'page', { route: el.getAttribute('data-route')! }); continue; }
    if (role === 'tabpanel') { addView(el, 'tab'); continue; }
    if (role === 'dialog' || role === 'alertdialog' || el.getAttribute('aria-modal') === 'true') {
      const hint = `${el.getAttribute('aria-label') || ''} ${id} ${el.getAttribute('class') || ''}`;
      addView(el, /drawer|filter|panel/i.test(hint) ? 'drawer' : 'dialog'); continue;
    }
    if (el.tagName.toLowerCase() === 'details') { addView(el, 'accordion'); continue; }
    if (id && expanded.has(id)) {
      const trig = openerOf.get(id);
      const hp = trig?.getAttribute('aria-haspopup');
      addView(el, (hp && hp !== 'false') || role === 'menu' ? 'menu' : 'accordion');
    }
  }
  const domView = (el: Element | null): PView | null => { for (let p = el?.parentElement ?? null; p; p = p.parentElement) { const v = views.get(p); if (v) return v; } return null; };

  // ---- controls ----
  const controls: (Ctl & { _el?: Element })[] = [];
  const seen = new Set<string>();
  const CONTROL_SEL = `${INTERACTIVE}, summary`;
  const containerLabel = (c: Element) => {
    const id = c.id;
    const opener = id ? document.querySelector(`[aria-controls~="${CSS.escape(id)}"], [data-target="#${CSS.escape(id)}"], a[href="#${CSS.escape(id)}"]`) : null;
    return opener ? labelOf(opener) : clean(c.getAttribute('aria-label') || id || c.tagName);
  };
  for (const el of document.querySelectorAll(CONTROL_SEL)) {
    if (controls.length >= maxControls) break;
    if (ignored(el)) continue;
    const label = labelOf(el);
    if (!label || label.length > 80) continue;
    const op = el.getAttribute('data-op');
    const role = roleOf(el);
    if (!op && role === 'link' && (el.getAttribute('href') || '').startsWith('#/')) continue; // plain nav links are covered by routes
    let id = op || slug(label);
    if (!id) continue;
    if (seen.has(id)) { if (!op) continue; id = `${id}-${controls.length}`; }
    seen.add(id);
    const revealPath: string[] = [];
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      if (views.get(p)?.kind === 'page') break;
      if (p.matches('[hidden], [aria-hidden=true]')) revealPath.unshift(containerLabel(p));
    }
    const c: Ctl & { _el?: Element } = { id, label: label.slice(0, 60), route: here, role, selector: selectorFor(el), view: '' };
    if (revealPath.length) c.revealPath = revealPath;
    if (isDanger(el)) c.danger = true;
    c._el = el;
    controls.push(c);
  }

  // ---- resolve ids / parents / paths ----
  let globalView: PView | null = null;
  const getGlobal = (): PView => globalView || (globalView = { el: null, kind: 'section', id: 'site', route: GLOBAL, title: 'Site-wide (header, menus, shared dialogs)', path: [], done: true });
  const usedIds = new Set<string>(['site']);
  const uniq = (id: string) => { let n = id, i = 2; while (usedIds.has(n)) n = `${id}-${i++}`; usedIds.add(n); return n; };
  const pathSlug = slug(here.replace(/^[#/]+|[#/]+$/g, '').replace(/\//g, '-'));
  const ctlIdOf = (el: Element) => controls.find((c) => c._el === el)?.id;
  const titleOf = (el: Element) => {
    if (el.getAttribute('aria-label') || el.getAttribute('aria-labelledby')) return labelOf(el);
    const c = el.cloneNode(true) as Element;
    c.querySelectorAll('[aria-hidden=true], [class*=badge], [class*=count], [class*=chip], [class*=chev]').forEach((n) => n.remove());
    return clean(c.textContent) || labelOf(el);
  };
  const openerFor = (v: PView): Element | undefined => {
    const el = v.el!;
    if (v.kind === 'accordion' && el.tagName.toLowerCase() === 'details') return el.querySelector(':scope > summary') ?? undefined;
    if (v.kind === 'tab') {
      const t = el.id ? openerOf.get(el.id) : undefined;
      if (t) return t;
      const lb = (el.getAttribute('aria-labelledby') || '').split(/\s+/)[0];
      return (lb && document.getElementById(lb)) || undefined;
    }
    return el.id ? openerOf.get(el.id) : undefined;
  };
  const inside = (a: Element, b: Element) => a === b || b.contains(a);
  const resolveView = (v: PView): PView | null => {
    if (v.done) return v;
    if (v.state === 'visiting') return null;
    v.state = 'visiting';
    const el = v.el!;
    const opener = openerFor(v);
    v.opener = opener && !ignored(opener) ? opener : undefined;
    let parent: PView | null = null;
    if (v.kind !== 'page') {
      const viaOpener = v.opener && !inside(v.opener, el) ? domView(v.opener) : null;
      const viaDom = domView(el);
      parent = (viaOpener && resolveView(viaOpener)) || (viaDom && resolveView(viaDom)) || null;
      if (!parent) parent = getGlobal();
    }
    v.parent = parent || undefined;
    const openerId = v.opener ? (ctlIdOf(v.opener) || v.opener.getAttribute('data-op') || slug(labelOf(v.opener))) : '';
    const openerLabel = v.opener ? titleOf(v.opener) : '';
    const heading = clean(el.querySelector('h1,h2,h3,h4,[role=heading]')?.textContent);
    if (v.kind === 'page') {
      v.title = clean(el.querySelector('h1,h2')?.textContent) || (hasRoutes ? v.route : clean(document.title) || here);
      v.path = [];
      v.id = uniq(hasRoutes ? slug(v.route!.replace(/^[#/]+/, '').replace(/\//g, '-')) || 'home' : pathSlug || 'home');
    } else {
      const aria = clean(el.getAttribute('aria-label'));
      v.title = (v.kind === 'dialog' || v.kind === 'drawer' ? aria || openerLabel : openerLabel || aria) || heading || clean(el.id) || v.kind;
      v.path = [...(parent?.path || []), ...(openerId ? [openerId] : [])];
      v.id = uniq(`${parent ? parent.id + '/' : ''}${slug(v.title) || v.kind}`);
      v.route = parent?.route || el.closest('[data-route]')?.getAttribute('data-route') || here;
    }
    v.done = true;
    return v;
  };
  for (const v of views.values()) resolveView(v);
  for (const v of views.values()) if (!v.done) { v.state = ''; resolveView(v); }

  const summaryOf = (v: PView) => {
    const c = v.el!.cloneNode(true) as Element;
    c.querySelectorAll('script,style,svg').forEach((n) => n.remove());
    const h = c.querySelector('h1,h2,h3,h4,[role=heading]');
    const heading = clean(h?.textContent); h?.remove();
    c.querySelector(':scope > summary')?.remove();
    c.querySelectorAll('*').forEach((n) => n.before(' '));
    return clean([heading, clean(c.textContent).slice(0, 100)].filter(Boolean).join(' — ')).slice(0, 140);
  };
  const outViews: View[] = [];
  for (const v of views.values()) {
    const o: View = { id: v.id!, kind: v.kind, route: v.route!, title: v.title!, path: v.path! };
    if (v.parent) o.parent = v.parent.id;
    const sm = summaryOf(v);
    if (sm) o.summary = sm;
    outViews.push(o);
  }
  for (const c of controls) {
    const v = domView(c._el!) || getGlobal();
    c.view = v.id!; c.route = v.route!;
    delete c._el;
  }
  if (globalView) outViews.unshift({ id: 'site', kind: 'section', route: GLOBAL, title: 'Site-wide (header, menus, shared dialogs)', path: [] });
  return { version: 2, site: location.origin, generatedBy: 'static', routes, views: outViews, controls: controls as Ctl[] };
}

/**
 * Merge live-page controls missing from a stored manifest into it, under the current route's page view. In memory only:
 * returns a new manifest object (or `stored` itself when nothing is missing). Only controls that belong to the current
 * route (or are site-wide) are considered, so a stored manifest is never "corrected" with content from other pages.
 */
export function mergeLive(stored: LoadedManifest, live: ManifestV2, route = currentRoute()): { manifest: LoadedManifest; added: number } {
  const ids = new Set(stored.controls.map((c) => c.id));
  const sels = new Set(stored.controls.map((c) => c.selector).filter(Boolean));
  const keyOf = (c: { label: string; role?: string }) => `${c.label.toLowerCase()}|${c.role ?? ''}`;
  const labels = new Set(stored.controls.map(keyOf));
  const missing = live.controls.filter((c) => (c.route === route || c.route === GLOBAL) && !ids.has(c.id) && !(c.selector && sels.has(c.selector)) && !labels.has(keyOf(c))).slice(0, 80);
  if (!missing.length) return { manifest: stored, added: 0 };

  const m: LoadedManifest = { ...stored, routes: [...stored.routes], controls: [...stored.controls] };
  const lr = live.routes.find((r) => r.route === route);
  if (lr && !m.routes.some((r) => r.route === route)) m.routes.push(lr);
  let pageId: string | undefined;
  if (stored.views?.length) {
    m.views = [...stored.views];
    let page = m.views.find((v) => v.kind === 'page' && v.route === route);
    if (!page) {
      const lp = live.views.find((v) => v.kind === 'page' && v.route === route);
      page = lp ? { ...lp, id: m.views.some((v) => v.id === lp.id) ? `${lp.id}-live` : lp.id } : { id: slug(route.replace(/^[#/]+/, '').replace(/\//g, '-')) || 'home-live', kind: 'page', route, title: lr?.title || route, path: [] };
      m.views.push(page);
    }
    pageId = page.id;
  }
  for (const c of missing) {
    let id = c.id;
    while (ids.has(id)) id += '-live';
    ids.add(id);
    const nc: ManifestControl & { view?: string } = { ...c, id, route };
    if (pageId) nc.view = pageId; else delete nc.view;
    m.controls.push(nc);
  }
  return { manifest: m, added: missing.length };
}
