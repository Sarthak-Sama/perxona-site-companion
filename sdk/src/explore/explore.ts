// In-browser site explorer: visits every route, BFS-clicks "openers" (tabs, accordions, dialogs, menus…),
// records each revealed region as a View with its controls, and restores the page. Generic: no site-specific ids.
import type { ManifestControl, ManifestV2, View, ViewKind } from '../types';
import { clean, sleep } from '../state';
import { IGNORE, allInteractive, currentRoute as locRoute, isVisible, labelOf, mainRoot, roleOf } from '../dom/snapshot';
import { isDanger } from '../dom/guard';
import { navigate } from '../dom/reveal';
import { selectorFor, settle, slug } from './util';

export type ExploreOpts = {
  maxViews?: number; maxDepth?: number; timeBudget?: number; // ms
  onProgress?: (msg: string, stats: { views: number; controls: number; routes: number }) => void;
};

const OPENER = '[role=tab], [aria-expanded], [aria-controls], [data-target], [data-bs-target], [aria-haspopup], summary';
const SKIP_ROLES = /^(switch|checkbox|radio|option|textbox|combobox|spinbutton|slider|searchbox)$/;
const CLOSE_LABEL = /^(close|cancel|dismiss|no thanks|not now|back|×|✕|✖|x)$/i;
const isDialogEl = (el: Element | null | undefined) => !!el && (/^(alert)?dialog$/.test(el.getAttribute('role') || '') || el.getAttribute('aria-modal') === 'true');

type Ctl = ManifestControl & { view: string };

/** Route of what the user is looking at: the visible [data-route] section if any, else hash/path. */
const currentRoute = () => {
  const sec = [...document.querySelectorAll('[data-route]')].find((s) => isVisible(s));
  return sec?.getAttribute('data-route') || locRoute();
};

export async function explore(opts: ExploreOpts = {}): Promise<ManifestV2> {
  const maxViews = opts.maxViews ?? 400, maxDepth = opts.maxDepth ?? 4, budget = opts.timeBudget ?? 60_000;
  const t0 = performance.now();
  const over = () => performance.now() - t0 > budget;

  const startHref = location.href, startHash = location.hash, startPath = location.pathname;
  const startScroll = [scrollX, scrollY];
  const startRoute = currentRoute();

  const views: View[] = [];
  const controls: Ctl[] = [];
  const routes: { route: string; title: string }[] = [];
  const unvisited: string[] = [];
  const viewById = new Map<string, View>();
  const sigSeen = new Set<string>();
  const assigned = new Map<Element, string>();   // element -> view id it was recorded in
  const visited = new WeakSet<Element>();        // openers already handled
  const chromeSeen = new Set<string>();          // opener ids outside the page content (header/nav) already explored
  const pageCtlSeen = new Set<string>();         // page-level control ids already recorded (shared chrome)
  let curRoute = startRoute;
  let spa: boolean | null = null;

  const progress = (msg: string) => {
    try { opts.onProgress?.(msg, { views: views.length, controls: controls.length, routes: routes.length }); } catch { /* ignore */ }
  };

  // ---- stable ids -----------------------------------------------------------------------------------------------
  const registry = new Map<string, Element>();
  const ids = new WeakMap<Element, string>();
  function idFor(el: Element): string {
    const op = el.getAttribute('data-op'); if (op) return op;
    const known = ids.get(el); if (known) return known;
    const base = slug(`${curRoute.replace(/^#?\/?/, '')}-${labelOf(el)}`) || 'control';
    let cand = base, n = 1;
    for (;;) {
      const ex = registry.get(cand);
      if (!ex || ex === el || !ex.isConnected) break;
      cand = `${base}-${++n}`;
    }
    registry.set(cand, el); ids.set(el, cand);
    return cand;
  }
  function findById(id: string): Element | null {
    const reg = registry.get(id); if (reg?.isConnected) return reg;
    try { const el = document.querySelector(`[data-op="${id.replace(/"/g, '\\"')}"]`); if (el) return el; } catch { /* ignore */ }
    for (const el of [...controlsIn(document), ...document.querySelectorAll(OPENER)]) if (!el.closest(IGNORE) && idFor(el) === id) return el;
    return null;
  }

  // ---- DOM helpers ----------------------------------------------------------------------------------------------
  function controlsIn(root: ParentNode): Element[] {
    const set = new Set<Element>(allInteractive(root));
    root.querySelectorAll('summary').forEach((s) => { if (!s.closest(IGNORE)) set.add(s); });
    return [...set].filter((el) => isVisible(el) && labelOf(el));
  }
  function regionOf(op: Element): Element | null {
    for (const id of (op.getAttribute('aria-controls') || '').split(/\s+/).filter(Boolean)) {
      const t = document.getElementById(id); if (t && !t.contains(op)) return t;
    }
    const dt = op.getAttribute('data-target') || op.getAttribute('data-bs-target');
    if (dt) { try { const t = document.querySelector(dt); if (t && !t.contains(op)) return t; } catch { /* ignore */ } }
    if (op.tagName === 'SUMMARY') return op.parentElement;
    return null;
  }
  function isOpen(op: Element): boolean {
    if (op.getAttribute('aria-selected') === 'true') return true;
    if (op.getAttribute('aria-expanded') === 'true') return true;
    if (op.tagName === 'SUMMARY') return !!(op.parentElement as HTMLDetailsElement)?.open;
    if (op.hasAttribute('aria-selected') || op.hasAttribute('aria-expanded')) return false;
    const r = regionOf(op); return !!r && isVisible(r);
  }
  function eligible(op: Element): boolean {
    if (!op.isConnected || op.closest(IGNORE)) return false;
    if ((op as HTMLButtonElement).disabled || op.getAttribute('aria-disabled') === 'true') return false;
    const tag = op.tagName.toLowerCase();
    if (tag === 'input' || tag === 'select' || tag === 'textarea') return false;
    if (SKIP_ROLES.test(op.getAttribute('role') || '')) return false;
    if (tag === 'a') { const h = op.getAttribute('href') || ''; if (h && !(h.startsWith('#') && !h.startsWith('#/'))) return false; }
    const type = (op.getAttribute('type') || '').toLowerCase();
    if (type === 'submit' || type === 'file') return false;
    if (tag === 'button' && (op as HTMLButtonElement).form && (op as HTMLButtonElement).type === 'submit') return false;
    if (op.hasAttribute('data-danger')) return false;
    // Text-only danger (e.g. "Create key") is fine when the click merely opens a dialog; the dialog's own confirm stays untouched.
    if (isDanger(op) && !isDialogEl(regionOf(op))) return false;
    return true;
  }
  const openersIn = (els: Iterable<Element>) => [...els].filter((e) => e.matches(OPENER));

  function classify(op: Element, container: Element | null): ViewKind {
    const crole = container?.getAttribute('role') || '';
    if (op.getAttribute('role') === 'tab' || crole === 'tabpanel') return 'tab';
    if (isDialogEl(container) || op.getAttribute('aria-haspopup') === 'dialog') return isDrawer(container) ? 'drawer' : 'dialog';
    const hp = op.getAttribute('aria-haspopup');
    if ((hp && hp !== 'false') || crole === 'menu' || container?.querySelector('[role=menuitem]')) return 'menu';
    if (op.hasAttribute('aria-expanded') || op.tagName === 'SUMMARY') return 'accordion';
    return 'section';
  }
  function isDrawer(c: Element | null): boolean {
    if (!c) return false;
    const inner = c.firstElementChild;
    if (/drawer|offcanvas|sidebar|side-?panel|sheet/i.test(`${c.id} ${c.className} ${inner?.className ?? ''}`)) return true;
    const box = (inner instanceof HTMLElement && isVisible(inner) ? inner : c) as HTMLElement;
    const r = box.getBoundingClientRect();
    return r.height >= innerHeight * 0.85 && r.width <= innerWidth * 0.7 && (r.left <= 2 || r.right >= innerWidth - 2);
  }
  function summarize(container: Element | null, els: Element[]): string {
    let head = '', rest = '';
    if (container) {
      head = clean(container.querySelector('h1,h2,h3,h4,legend,[role=heading]')?.textContent);
      rest = clean((container as HTMLElement).innerText ?? container.textContent).replace(/[×✕✖]/g, '').trim();
      if (head && rest.toLowerCase().startsWith(head.toLowerCase())) rest = rest.slice(head.length).trim();
    } else rest = els.slice(0, 6).map((e) => labelOf(e)).join(', ');
    const s = head ? `${head}: ${rest.slice(0, 100)}` : rest.slice(0, 120);
    return clean(s).slice(0, 140);
  }
  const titleOf = (kind: ViewKind, op: Element, container: Element | null) =>
    ((isDialogEl(container) && clean(container!.getAttribute('aria-label'))) || labelOf(op) || clean(container?.querySelector('h1,h2,h3,h4')?.textContent) || 'section').replace(/\s+\d+$/, '');

  // ---- recording ------------------------------------------------------------------------------------------------
  function uniqueViewId(base: string) {
    let id = base, n = 1;
    while (viewById.has(id)) id = `${base}-${++n}`;
    return id;
  }
  function addView(v: View) { views.push(v); viewById.set(v.id, v); }
  function chainTitles(v: View): string[] {
    const out: string[] = [];
    for (let c: View | undefined = v; c && c.kind !== 'page'; c = c.parent ? viewById.get(c.parent) : undefined) out.unshift(c.title);
    return out;
  }
  const isAncestor = (vid: string | undefined, v: View) => { for (let c: View | undefined = v; c; c = c.parent ? viewById.get(c.parent) : undefined) if (c.id === vid) return true; return false; };
  function record(els: Element[], view: View, pageLevel = false) {
    const reveal = chainTitles(view);
    const have = new Set(controls.filter((c) => c.view === view.id).map((c) => c.id));
    for (const el of els) {
      const prev = assigned.get(el);
      if (prev && prev !== view.id) {
        // An element first seen in an ancestor view (e.g. an accordion already open inside a tab) moves down to the innermost view.
        if (!isAncestor(prev, view)) continue;
        const old = controls.find((c) => c.view === prev && c.id === idFor(el));
        if (old) { old.view = view.id; old.revealPath = reveal; assigned.set(el, view.id); have.add(old.id); }
        continue;
      }
      const id = idFor(el);
      if (have.has(id)) continue;
      if (pageLevel) { if (pageCtlSeen.has(id)) continue; pageCtlSeen.add(id); }
      have.add(id); assigned.set(el, view.id);
      const c: Ctl = { id, label: labelOf(el).slice(0, 60), route: view.route, selector: selectorFor(el), revealPath: reveal, role: roleOf(el), view: view.id };
      if (isDanger(el)) c.danger = true;
      controls.push(c);
    }
  }

  // ---- navigation / restore -------------------------------------------------------------------------------------
  async function goRoute(route: string): Promise<boolean> {
    if (route === currentRoute()) return true;
    if (route.startsWith('#')) { await navigate(route); await settle(100, 600); return true; }
    return false;
  }
  async function replay(view: View): Promise<boolean> {
    if (!(await goRoute(view.route))) return false;
    for (const id of view.path) {
      const el = findById(id);
      if (!el || !isVisible(el)) return false;
      if (!isOpen(el)) { (el as HTMLElement).click(); await settle(); }
    }
    return true;
  }
  const guardRoute = async () => { if (currentRoute() !== curRoute && curRoute.startsWith('#')) { await navigate(curRoute); await settle(100, 600); } };

  function pressEscape() {
    const t = document.activeElement || document.body;
    for (const target of [t, document]) target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true, cancelable: true }));
  }
  function closeButtons(container: Element): HTMLElement[] {
    return [...container.querySelectorAll<HTMLElement>('[data-close], [data-dismiss], [aria-label], button, [role=button]')].filter((b) => {
      if (b.hasAttribute('data-danger') || !isVisible(b)) return false;
      const l = labelOf(b);
      return /\bclose\b|\bdismiss\b/i.test(b.getAttribute('aria-label') || '') || CLOSE_LABEL.test(l) || b.hasAttribute('data-close') && CLOSE_LABEL.test(l);
    });
  }
  /** Undo what clicking `op` did. */
  async function restore(op: Element, container: Element | null, els: Element[], kind: ViewKind) {
    if (kind === 'tab') return;
    const closed = () => (container ? !isVisible(container) : els.every((e) => !e.isConnected || !isVisible(e)));
    const toggle = async () => { if (op.isConnected && isOpen(op)) { (op as HTMLElement).click(); await settle(100, 700); } };
    const attempts: (() => Promise<void>)[] = op.hasAttribute('aria-expanded') || op.tagName === 'SUMMARY'
      ? [toggle, async () => { pressEscape(); await settle(100, 700); }]
      : [async () => { pressEscape(); await settle(100, 700); }, toggle];
    for (const a of attempts) { await a(); if (closed()) return; }
    if (container) {
      for (const b of closeButtons(container)) { b.click(); await settle(100, 700); if (closed()) return; }
      if (isDialogEl(container)) { container.setAttribute('hidden', ''); await settle(100, 300); } // last resort: never leave a modal stuck
    }
  }

  // ---- the BFS over openers -------------------------------------------------------------------------------------
  async function tryOpener(opIn: Element, id: string, parent: View, depth: number) {
    let op: Element | null = opIn.isConnected ? opIn : findById(id);
    if (!op || visited.has(op)) return;
    if (over() || views.length >= maxViews || depth > maxDepth) return;
    if (!isVisible(op) && !(await replay(parent))) return;
    op = opIn.isConnected && isVisible(opIn) ? opIn : findById(id);
    if (!op || !isVisible(op) || !eligible(op)) return;
    visited.add(op);
    const root = mainRoot();
    if (root !== document.body && !root.contains(op)) { if (chromeSeen.has(id)) return; chromeSeen.add(id); } // shared header/nav: explore once

    const region = regionOf(op);
    const wasOpen = isOpen(op);
    const before = new Set(controlsIn(document));
    if (!wasOpen) {
      (op as HTMLElement).scrollIntoView?.({ block: 'nearest' });
      (op as HTMLElement).click();
      await settle();
      await guardRoute();
    }
    const regionVisible = !!region && isVisible(region);
    const regionEls = regionVisible ? controlsIn(region!).filter((e) => e !== op) : [];
    const fresh = controlsIn(document).filter((e) => !before.has(e) && e !== op && !e.closest('[aria-live], [role=status], [role=alert]'));
    const free = (e: Element) => !assigned.has(e) || isAncestor(assigned.get(e), parent);
    let els = [...new Set([...regionEls, ...fresh])].filter(free);
    let container: Element | null = regionVisible ? region : null;
    if (!container) container = fresh.map((e) => e.closest('[role=dialog], [role=alertdialog], [aria-modal=true]')).find(Boolean) ?? null;
    if (container && !regionVisible) els = [...new Set([...controlsIn(container), ...els])].filter((e) => free(e) && e !== op);

    const kind = classify(op, container);
    if (!els.length && !regionVisible) { await restore(op, container, els, kind); return; } // opener revealed nothing

    const title = titleOf(kind, op, container);
    const sig = `${parent.route}|${els.map(idFor).sort().join(',')}|${els.length ? '' : title}`;
    if (sigSeen.has(sig)) { await restore(op, container, els, kind); return; }
    sigSeen.add(sig);

    const view: View = {
      id: uniqueViewId(`${parent.id}/${slug(title) || kind}`),
      kind, route: parent.route, title: title.slice(0, 80), parent: parent.id, path: [...parent.path, id],
      summary: summarize(container, els) || undefined,
    };
    addView(view);
    record(els, view);
    progress(`${parent.route} › ${chainTitles(view).join(' › ')}`);

    // Recurse into openers revealed inside this view.
    const kids = openersIn(els).map((e) => [e, idFor(e)] as const);
    for (const [k, kid] of kids) await tryOpener(k, kid, view, depth + 1);

    if (!wasOpen) {
      await restore(op, container, els, kind);
      // Verify the parent's context is intact; otherwise re-navigate and replay.
      const o = op.isConnected ? op : findById(id);
      if (!o || !isVisible(o)) await replay(parent);
    }
  }

  // ---- routes ---------------------------------------------------------------------------------------------------
  type Link = { route: string; title: string; path: boolean; el: HTMLAnchorElement };
  function collectLinks(): Link[] {
    const out: Link[] = [];
    for (const a of document.querySelectorAll<HTMLAnchorElement>('a[href]')) {
      if (a.closest(IGNORE) || a.target === '_blank' || a.hasAttribute('download')) continue;
      const href = a.getAttribute('href') || '';
      if (/^(mailto|tel|javascript|data|blob):/i.test(href)) continue;
      let u: URL; try { u = new URL(a.href, location.href); } catch { continue; }
      if (u.origin !== location.origin) continue;
      const title = clean(a.innerText || a.getAttribute('aria-label') || a.textContent).slice(0, 60);
      if (u.hash.startsWith('#/') && u.pathname === startPath) out.push({ route: u.hash.split('?')[0], title, path: false, el: a });
      else if (u.pathname !== startPath) out.push({ route: u.pathname, title, path: true, el: a });
    }
    return out;
  }

  async function enterPathRoute(l: Link): Promise<boolean> {
    if (spa === false) return false;
    let handled = false;
    const guard = (e: Event) => { if (e.defaultPrevented) handled = true; else e.preventDefault(); };
    window.addEventListener('click', guard);
    const before = location.href;
    l.el.click();
    await settle();
    window.removeEventListener('click', guard);
    spa = handled && location.href !== before;
    if (!spa) { if (location.href !== before) history.back(); return false; }
    return true;
  }

  async function visitRoute(route: string, linkTitle: string, link?: Link) {
    if (link?.path) { if (!(await enterPathRoute(link))) { unvisited.push(route); routes.push({ route, title: linkTitle || route }); return; } }
    else if (!(await goRoute(route))) return;
    const here = locRoute();   // a real redirect changes the hash; unknown-route fallback sections must not alias routes
    curRoute = link?.path ? here : here.startsWith('#/') ? here : route;
    if (routes.some((r) => r.route === curRoute) && curRoute !== route) return; // redirected into an already-visited route
    const root = mainRoot();
    const h = [...root.querySelectorAll('h1,h2')].find(isVisible);
    const title = clean(h?.textContent) || linkTitle || document.title || curRoute;
    routes.push({ route: curRoute, title });
    const page: View = { id: uniqueViewId(slug(curRoute) || 'home'), kind: 'page', route: curRoute, title: title.slice(0, 80), path: [] };
    addView(page);
    progress(`Route ${curRoute}`);

    const initial = controlsIn(document);
    const selectedTabs = [...document.querySelectorAll('[role=tab][aria-selected=true]')].filter(isVisible);
    const openers = [...document.querySelectorAll(OPENER)].filter((e) => isVisible(e) && !e.closest(IGNORE));
    for (const op of openers) {
      if (over() || views.length >= maxViews) break;
      await tryOpener(op, idFor(op), page, 1);
    }
    // put tab selections back the way we found them
    for (const t of selectedTabs) {
      const el = t.isConnected ? t : findById(idFor(t));
      if (el && isVisible(el) && el.getAttribute('aria-selected') !== 'true' && !isDanger(el)) { (el as HTMLElement).click(); await settle(100, 500); }
    }
    record(initial.filter((e) => e.isConnected), page, true);
  }

  // ---- run ------------------------------------------------------------------------------------------------------
  // Block native form submits and stray full-page navigations from anything the explorer clicks.
  const stopSubmit = (e: Event) => e.preventDefault();
  document.addEventListener('submit', stopSubmit, true);
  try {
    const queue: Link[] = [];
    const seen = new Set<string>();
    const enqueue = (ls: Link[]) => { for (const l of ls) if (!seen.has(l.route) && l.route !== startRoute) { seen.add(l.route); queue.push(l); } };
    seen.add(startRoute);
    await visitRoute(startRoute, document.title);
    enqueue(collectLinks());
    while (queue.length && !over() && views.length < maxViews) {
      const l = queue.shift()!;
      if (l.path && spa === true && location.pathname !== startPath) { history.back(); await settle(); }
      const lnk = l.path ? collectLinks().find((x) => x.route === l.route) ?? l : undefined;
      await visitRoute(l.route, l.title, lnk);
      enqueue(collectLinks());
    }
    for (const l of queue) { if (l.path) { unvisited.push(l.route); routes.push({ route: l.route, title: l.title || l.route }); } }
  } finally {
    document.removeEventListener('submit', stopSubmit, true);
    // Never leave the page in a broken state: go back to where we started.
    try {
      if (location.pathname !== startPath) { history.back(); await settle(); }
      if (location.href !== startHref) {
        location.hash = startHash;
        await sleep(60);
        if (location.href !== startHref) history.replaceState(history.state, '', startHref);
        await settle(100, 600);
      }
      scrollTo(startScroll[0], startScroll[1]);
    } catch { /* ignore */ }
  }

  const out: ManifestV2 = { version: 2, site: location.origin, generatedBy: 'explorer', routes, views, controls };
  if (unvisited.length) out.unvisited = [...new Set(unvisited)];
  progress(`Done: ${views.length} views, ${controls.length} controls in ${((performance.now() - t0) / 1000).toFixed(1)}s`);
  return out;
}
