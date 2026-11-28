// In-browser site explorer: visits every route, BFS-clicks "openers" (tabs, accordions, dialogs, menus…),
// records each revealed region as a View with its controls, and restores the page. Generic: no site-specific ids.
import type { ManifestControl, ManifestV2, View, ViewKind } from '../types';
import { clean, sleep } from '../state';
import { IGNORE, allInteractive, currentRoute as locRoute, isVisible, labelOf, mainRoot, roleOf } from '../dom/snapshot';
import { isDanger, isExploreDanger, EXPLORE_DANGER_RE } from '../dom/guard';
import { navigate } from '../dom/reveal';
import { selectorFor, settle, slug } from './util';

export type ExploreOpts = {
  maxViews?: number; maxDepth?: number; timeBudget?: number; // ms
  onProgress?: (msg: string, stats: { views: number; controls: number; routes: number }) => void;
};

// Openers with explicit semantics. Everything else is judged by the heuristics in isOpenerLike() and then by what the click does to the DOM.
const OPENER = '[role=tab], [aria-expanded], [aria-controls], [data-target], [data-bs-target], [aria-haspopup], summary';
const SKIP_ROLES = /^(switch|checkbox|radio|option|textbox|combobox|spinbutton|slider|searchbox)$/;
const CLOSE_LABEL = /^(close|cancel|dismiss|no thanks|not now|back|×|✕|✖|x)$/i;
const DIALOG_SEL = 'dialog, [role=dialog], [role=alertdialog], [aria-modal=true]';
const LIVE = '[aria-live], [role=status], [role=alert]';
const isDialogEl = (el: Element | null | undefined) => !!el && (el.tagName === 'DIALOG' || /^(alert)?dialog$/.test(el.getAttribute('role') || '') || el.getAttribute('aria-modal') === 'true');

// --- generic (ARIA-less) opener heuristics ---
const HINT_CLASS = /^(tabs?|tab-?list|tab-?bar|tab-?nav|navbar|nav|nav-.+|.+-nav|menu|.+-menu|menu-.+|sidebar|side-?bar|dropdown|dropdown-.+|.+-dropdown|accordion|accordion-.+|.*collaps.*|segment(ed)?|segmented-.+|toolbar|drawer|pills?|chips?|filters?)$/i;
const HINT_SELF = /(tab|trigger|burger|menu|dropdown|collaps|expand|accordion|caret|chevron|kebab|ellips|overflow|disclosure|nav-section|section-btn)/i;
const HINT_TAGS = new Set(['NAV', 'HEADER', 'ASIDE']);
const GLYPH = /[▾▼▸▶▿▴⌄⌃⋮⋯…☰≡]|\.\.\.$|[+›»]$/;
// Verbs that typically open something (a form, a picker, a panel) vs. verbs that commit an action. Commit verbs are never probed.
const OPEN_VERB = /^(add|new|create|edit|open|view|show|more|filters?|manage|configure|change|select|choose|compare|details?|help|search|settings|menu|customi[sz]e|options|actions?|columns?|sort)\b/i;
const COMMIT = /\b(save|apply|send|publish|buy|cart|wishlist|follow|subscribe|like|post|accept|approve|ship|archive|sync|deploy|enable|disable|activate|block|ban|empty|clear|mark|download|export|import|print|duplicate|clone|upload|refresh|retry|undo|redo|copy)\b/i;
const ACTIVE_TOKENS = new Set(['active', 'selected', 'current', 'on', 'open', 'opened', 'checked']);
const classOf = (el: Element | null) => el?.getAttribute('class') ?? '';
const tokensOf = (el: Element) => classOf(el).toLowerCase().split(/\s+/).filter(Boolean);
const normPath = (p: string) => p.replace(/\/index\.html?$/, '/');
const textLen = (el: Element) => clean((el as HTMLElement).innerText ?? el.textContent).length;

function looksActive(el: Element): boolean {
  if (el.getAttribute('aria-selected') === 'true' || el.getAttribute('aria-pressed') === 'true' || el.getAttribute('aria-current') && el.getAttribute('aria-current') !== 'false') return true;
  return classOf(el).toLowerCase().split(/[\s_-]+/).some((t) => ACTIVE_TOKENS.has(t));
}
/** A button that sits in a row of similar sibling buttons (a tab strip, a segmented control, filter chips). */
function isTabGroup(op: Element): boolean {
  const p = op.parentElement; if (!p) return false;
  const base = (e: Element) => tokensOf(e).filter((t) => !ACTIVE_TOKENS.has(t.replace(/^(is|has)-/, '')) && !ACTIVE_TOKENS.has(t));
  const mine = base(op);
  const sibs = [...p.children].filter((c) => c.tagName === op.tagName && c.getAttribute('role') === op.getAttribute('role') && isVisible(c) && labelOf(c)
    && (mine.length ? base(c).some((t) => mine.includes(t)) : !base(c).length));
  return sibs.length >= 2 && sibs.length <= 12;
}
function hintedContext(el: Element): boolean {
  let n: Element | null = el;
  for (let i = 0; n && n !== document.body && i < 6; i++, n = n.parentElement) {
    if (HINT_TAGS.has(n.tagName) || /^(tablist|menu|menubar|toolbar)$/.test(n.getAttribute('role') || '')) return true;
    if (tokensOf(n).some((t) => HINT_CLASS.test(t))) return true;
  }
  return false;
}
/** Could clicking this reveal something? Explicit ARIA openers always; otherwise short-labelled clickables in nav/tab/menu-ish places, or "opening" verbs. */
function isOpenerLike(el: Element): boolean {
  if (el.matches(OPENER)) return true;
  const tag = el.tagName.toLowerCase();
  const role = el.getAttribute('role') || '';
  const href = el.getAttribute('href');
  const clickable = tag === 'button' || role === 'button' || role === 'menuitem' || (tag === 'a' && (href === null || href === '' || href === '#' || /^javascript:/i.test(href))) || (!/^(a|input|select|textarea|label)$/.test(tag) && !role);
  if (!clickable) return false;
  const label = labelOf(el);
  if (label.length > 40 || COMMIT.test(label)) return false;
  if (!label) return false;
  const hasText = !!clean((el as HTMLElement).innerText ?? '');
  if (!hasText) return true; // icon-only button (hamburger, kebab, chevron)
  return GLYPH.test(label) || hintedContext(el) || HINT_SELF.test(`${classOf(el)} ${classOf(el.parentElement)}`) || OPEN_VERB.test(label);
}

type Ctl = ManifestControl & { view: string };

/** Route of what the user is looking at: the visible [data-route] section if any, else hash/path. */
const currentRoute = () => {
  const sec = [...document.querySelectorAll('[data-route]')].find((s) => isVisible(s));
  return sec?.getAttribute('data-route') || locRoute();
};


/** Record every element added to the document while `stop()` has not been called (portals, conditionally rendered panels). */
function watchAdds() {
  const added = new Set<Element>();
  const take = (recs: MutationRecord[]) => { for (const r of recs) r.addedNodes.forEach((n) => { if (n instanceof Element && !n.closest(IGNORE)) added.add(n); }); };
  const mo = new MutationObserver(take);
  mo.observe(document.documentElement, { subtree: true, childList: true });
  return {
    stop(): Element[] {
      take(mo.takeRecords()); mo.disconnect();
      const live = [...added].filter((e) => e.isConnected);
      return live.filter((e) => !live.some((o) => o !== e && o.contains(e))); // topmost only
    },
  };
}

export async function explore(opts: ExploreOpts = {}): Promise<ManifestV2> {
  const maxViews = opts.maxViews ?? 400, maxDepth = opts.maxDepth ?? 4, budget = opts.timeBudget ?? 60_000;
  const t0 = performance.now();
  const over = () => performance.now() - t0 > budget;

  const startHref = location.href, startHash = location.hash, startPath = normPath(location.pathname);
  const startDir = startPath.replace(/[^/]*$/, '');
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
  let spaProven = false;                         // a same-origin link changed the URL without a page load

  const progress = (msg: string) => {
    try { opts.onProgress?.(msg, { views: views.length, controls: controls.length, routes: routes.length }); } catch { /* ignore */ }
  };

  // ---- history interception (pushState SPA detection) -----------------------------------------------------------
  let pushes = 0, backs = 0, navTick = 0;
  const origPush = history.pushState, origReplace = history.replaceState;
  history.pushState = function (this: History, ...a: Parameters<History['pushState']>) { pushes++; navTick++; return origPush.apply(this, a); };
  history.replaceState = function (this: History, ...a: Parameters<History['replaceState']>) { navTick++; return origReplace.apply(this, a); };
  const onPop = () => { navTick++; };
  addEventListener('popstate', onPop);
  const firePop = () => dispatchEvent(new PopStateEvent('popstate', { state: history.state }));

  // ---- stable ids -----------------------------------------------------------------------------------------------
  const routeKey = (r: string) => (r.startsWith('#') ? r.replace(/^#?\/?/, '') : normPath(r).replace(startDir, '').replace(/\.html?$/, '').replace(/^\/+|\/+$/g, ''));
  const registry = new Map<string, Element>();
  const ids = new WeakMap<Element, string>();
  function idFor(el: Element): string {
    const op = el.getAttribute('data-op'); if (op) return op;
    const known = ids.get(el); if (known) return known;
    const base = slug(`${routeKey(curRoute) || 'home'}-${labelOf(el)}`) || 'control';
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
    const r = regionOf(op); if (r) return isVisible(r);
    return isTabGroup(op) && looksActive(op); // class-toggled tab: the active one is "open"
  }
  function eligible(op: Element): boolean {
    if (!op.isConnected || op.closest(IGNORE)) return false;
    if ((op as HTMLButtonElement).disabled || op.getAttribute('aria-disabled') === 'true') return false;
    const tag = op.tagName.toLowerCase();
    if (tag === 'input' || tag === 'select' || tag === 'textarea') return false;
    if (SKIP_ROLES.test(roleOf(op))) return false; // switches/checkboxes (also div toggles) change state: never click them
    if (tag === 'a') { const h = op.getAttribute('href') || ''; if (h && !(h.startsWith('#') && !h.startsWith('#/'))) return false; }
    const type = (op.getAttribute('type') || '').toLowerCase();
    if (type === 'submit' || type === 'file' || type === 'reset') return false;
    if (tag === 'button' && (op as HTMLButtonElement).form && (op as HTMLButtonElement).type === 'submit') return false;
    if (op.hasAttribute('data-danger')) return false;
    // Text-only danger: nothing matching delete/remove/reset/sign out/pay/submit/... is ever clicked. The one exception is
    // an explicit dialog opener ("Create key"), where the dialog's own confirm button stays untouched.
    const risky = isExploreDanger(op) || (op.tagName !== 'SUMMARY' && EXPLORE_DANGER_RE.test(labelOf(op)));
    if (risky && !(isDanger(op) && isDialogEl(regionOf(op)))) return false;
    return true;
  }
  /** Explicit ARIA openers and heuristic ones, deduped; class-active tabs last so their content shows up as a fresh DOM diff. */
  function openerCandidates(root: ParentNode, limit = 40): Element[] {
    const out = new Set<Element>(root.querySelectorAll(OPENER));
    let generic = 0;
    for (const el of allInteractive(root)) { if (!out.has(el) && generic < limit && isOpenerLike(el)) { out.add(el); generic++; } }
    const list = [...out].filter((e) => isVisible(e) && !e.closest(IGNORE));
    return [...list.filter((e) => !(isTabGroup(e) && looksActive(e) && !e.hasAttribute('aria-selected'))), ...list.filter((e) => isTabGroup(e) && looksActive(e) && !e.hasAttribute('aria-selected'))];
  }
  const openersIn = (els: Iterable<Element>) => [...els].filter(isOpenerLike);

  function overlayKind(c: Element): 'modal' | 'popup' | null {
    for (let n: Element | null = c; n && n !== document.body; n = n.parentElement) {
      const pos = getComputedStyle(n).position;
      if (pos !== 'fixed' && pos !== 'absolute') continue;
      const r = n.getBoundingClientRect();
      if (pos === 'fixed' && r.width * r.height >= innerWidth * innerHeight * 0.6) return 'modal';
      return 'popup';
    }
    return null;
  }
  function classify(op: Element, container: Element | null): ViewKind {
    const crole = container?.getAttribute('role') || '';
    if (op.getAttribute('role') === 'tab' || crole === 'tabpanel') return 'tab';
    if (isDialogEl(container) || op.getAttribute('aria-haspopup') === 'dialog') return isDrawer(container) ? 'drawer' : 'dialog';
    const hp = op.getAttribute('aria-haspopup');
    if ((hp && hp !== 'false') || crole === 'menu' || container?.querySelector('[role=menuitem]')) return 'menu';
    if (op.hasAttribute('aria-expanded') || op.tagName === 'SUMMARY') return 'accordion';
    // No ARIA at all: judge by how the revealed DOM sits relative to the opener.
    if (container) {
      const ov = overlayKind(container);
      if (ov === 'modal') return isDrawer(container) ? 'drawer' : 'dialog';
      if (ov === 'popup') return 'menu';
      if (/menu|burger/i.test(`${classOf(op)} ${labelOf(op)}`)) return 'menu';
      if (op.parentElement?.contains(container) && !isTabGroup(op)) return 'accordion';
    }
    return isTabGroup(op) ? 'tab' : 'section';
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
  const GLYPH_TAIL = /[\s▾▼▸▶▿▴⌄⌃⋮⋯…☰≡+›»]+$/;
  function titleOf(kind: ViewKind, op: Element, container: Element | null) {
    const heading = clean(container?.querySelector('h1,h2,h3,h4')?.textContent);
    const aria = isDialogEl(container) ? clean(container!.getAttribute('aria-label')) : '';
    const generic = (kind === 'dialog' || kind === 'drawer') && !(container && /^(alert)?dialog$/.test(container.getAttribute('role') || ''));
    return (aria || (generic && heading) || labelOf(op) || heading || 'section').replace(GLYPH_TAIL, '').replace(/\s+\d+$/, '');
  }
  /** The element that holds what a click revealed, found by diffing the whole document (portals, class-toggled panels, text blocks). */
  function containerFromDiff(fresh: Element[], roots: Element[], op: Element): Element | null {
    const vis = roots.filter((r) => isVisible(r) && !r.contains(op) && !r.matches(LIVE) && !r.closest(LIVE));
    if (fresh.length) {
      let lca: Element | null = fresh[0];
      for (const e of fresh.slice(1)) while (lca && !lca.contains(e)) lca = lca.parentElement;
      if (!lca || lca === document.body || lca === document.documentElement) return null;
      const c = vis.find((r) => r.contains(lca!)) ?? lca;
      return c === mainRoot() || c.contains(op) || c === document.body ? null : c;
    }
    let best: Element | null = null, bestLen = 0;
    for (const r of vis) { const n = textLen(r); if (n >= 20 && n > bestLen) { best = r; bestLen = n; } }
    return best;
  }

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
      const dup = controls.find((c) => c.id === id);
      if (dup) {
        // Same control seen again (conditionally rendered content gets new elements each time): the innermost view wins.
        if (dup.view !== view.id && isAncestor(dup.view, view)) { dup.view = view.id; dup.revealPath = reveal; dup.route = view.route; dup.selector = selectorFor(el); assigned.set(el, view.id); have.add(id); }
        continue;
      }
      if (pageLevel) { if (pageCtlSeen.has(id)) continue; pageCtlSeen.add(id); }
      have.add(id); assigned.set(el, view.id);
      const c: Ctl = { id, label: labelOf(el).slice(0, 60), route: view.route, selector: selectorFor(el), revealPath: reveal, role: roleOf(el), view: view.id };
      if (isDanger(el) || (EXPLORE_DANGER_RE.test(labelOf(el)) && !/^(SUMMARY|A)$/.test(el.tagName))) c.danger = true;
      controls.push(c);
    }
  }

  // ---- navigation / restore -------------------------------------------------------------------------------------
  const linkFor = (route: string) => [...document.querySelectorAll<HTMLAnchorElement>('a[href]')].find((a) => {
    if (a.closest(IGNORE) || a.target === '_blank' || a.hasAttribute('download')) return false;
    try { const u = new URL(a.href, location.href); return u.origin === location.origin && normPath(u.pathname) === route && !u.hash.startsWith('#/'); } catch { return false; }
  });
  /** Go to a pushState route: click a real link for it (the app's router handles it), else pushState + popstate once SPA routing is proven. */
  async function goPath(route: string): Promise<boolean> {
    if (normPath(location.pathname) === route) return true;
    const a = linkFor(route);
    const href0 = location.href, tick0 = navTick;
    if (a) {
      let handled = false;
      const guard = (e: Event) => { if (e.defaultPrevented) handled = true; else e.preventDefault(); }; // multi-page links never actually load
      addEventListener('click', guard);
      a.click();
      await settle(150, 900);
      removeEventListener('click', guard);
      if (location.href !== href0 && (handled || navTick > tick0)) { spaProven = true; return true; }
      return false;
    }
    if (spaProven) {
      history.pushState(null, '', route); firePop();
      await settle(150, 900);
      return normPath(location.pathname) === route;
    }
    return false;
  }
  async function backTo(href: string) {
    if (location.href === href) return;
    backs++; history.back();
    await settle(150, 900);
    if (location.href !== href) { history.pushState(null, '', href); firePop(); await settle(150, 900); }
  }
  async function goRoute(route: string): Promise<boolean> {
    if (route === currentRoute()) return true;
    if (route.startsWith('#')) { await navigate(route); await settle(100, 600); return true; }
    return goPath(route);
  }
  async function replay(view: View): Promise<boolean> {
    if (!(await goRoute(view.route))) return false;
    for (let i = 0; i < view.path.length; i++) {
      const el = findById(view.path[i]);
      const next = i + 1 < view.path.length ? findById(view.path[i + 1]) : null;
      if (next && isVisible(next)) continue; // this opener is already open
      if (!el || !isVisible(el)) return false;
      if (!isOpen(el)) { (el as HTMLElement).click(); await settle(); }
    }
    return true;
  }
  const guardRoute = async () => { if (currentRoute() !== curRoute && curRoute.startsWith('#')) { await navigate(curRoute); await settle(100, 600); } };
  /** An opener whose click navigated (pushState) was a link in disguise: remember the route, go back. */
  async function guardLocation(href0: string, label: string): Promise<boolean> {
    if (location.href === href0) return false;
    let before: URL; try { before = new URL(href0); } catch { return false; }
    if (normPath(location.pathname) === normPath(before.pathname)) return false; // hash-only: guardRoute handles it
    spaProven = true;
    enqueue([{ route: normPath(location.pathname), title: label, path: true }]);
    await backTo(href0);
    return true;
  }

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
  /** Simulate a click on nothing in particular (body), plus on the backdrop if the container sits on one. Never on a random element at a point. */
  async function clickOutside(container: Element | null) {
    const fire = (t: Element) => { for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) t.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window })); };
    fire(document.body);
    await settle(100, 500);
    if (container?.isConnected && isVisible(container) && overlayKind(container) === 'modal') {
      let back: Element = container;
      while (back.parentElement && back.parentElement !== document.body && overlayKind(back.parentElement) === 'modal') back = back.parentElement;
      fire(back); await settle(100, 500); // a backdrop closes on its own click
    }
  }
  /** Undo what clicking `op` did: Escape, a close button, click outside, re-click the opener, (native dialog.close()), history back. */
  async function restore(op: Element, container: Element | null, els: Element[], kind: ViewKind) {
    if (kind === 'tab') return;
    const closed = () => (container ? !container.isConnected || !isVisible(container) : els.every((e) => !e.isConnected || !isVisible(e)));
    const toggle = async () => { if (op.isConnected && (isOpen(op) || !closed())) { (op as HTMLElement).click(); await settle(100, 700); } };
    const esc = async () => { pressEscape(); await settle(100, 700); };
    const aria = op.hasAttribute('aria-expanded') || op.tagName === 'SUMMARY';
    const attempts: (() => Promise<void>)[] = aria ? [toggle, esc] : [esc];
    for (const a of attempts) { await a(); if (closed()) return; }
    if (container) {
      for (const b of closeButtons(container)) { b.click(); await settle(100, 700); if (closed()) return; }
      if (container instanceof HTMLDialogElement && container.open) { container.close(); await settle(100, 300); if (closed()) return; }
    }
    if (!aria) {
      await clickOutside(container); if (closed()) return;
      await toggle(); if (closed()) return;
    }
    if (container && isDialogEl(container) && container.getAttribute('role')) { container.setAttribute('hidden', ''); await settle(100, 300); } // last resort for ARIA dialogs: never leave a modal stuck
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
    const href0 = location.href;
    const watch = watchAdds();
    if (!wasOpen) {
      (op as HTMLElement).scrollIntoView?.({ block: 'nearest' });
      (op as HTMLElement).click();
      await settle();
    }
    const roots = watch.stop();
    if (await guardLocation(href0, labelOf(op))) return;
    await guardRoute();
    const regionVisible = !!region && isVisible(region);
    const regionEls = regionVisible ? controlsIn(region!).filter((e) => e !== op) : [];
    // Whole-document diff: anything interactive that is visible now and was not before (portals included).
    const fresh = controlsIn(document).filter((e) => !before.has(e) && e !== op && !e.closest(LIVE));
    const free = (e: Element) => !assigned.has(e) || isAncestor(assigned.get(e), parent);
    let els = [...new Set([...regionEls, ...fresh])].filter(free);
    let container: Element | null = regionVisible ? region : null;
    if (!container) container = fresh.map((e) => e.closest(DIALOG_SEL)).find(Boolean) ?? null;
    if (!container) container = containerFromDiff(fresh, roots, op);
    if (container && !regionVisible) els = [...new Set([...controlsIn(container), ...els])].filter((e) => free(e) && e !== op);

    const kind = classify(op, container);
    if (!els.length && !regionVisible && !container) { await restore(op, container, els, kind); return; } // opener revealed nothing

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
    enqueue(collectLinks());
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
  type Link = { route: string; title: string; path: boolean };
  const queue: Link[] = [];
  const seen = new Set<string>();
  function enqueue(ls: Link[]) { for (const l of ls) if (!seen.has(l.route) && l.route !== startRoute) { seen.add(l.route); queue.push(l); } }
  function collectLinks(): Link[] {
    const out: Link[] = [];
    for (const a of document.querySelectorAll<HTMLAnchorElement>('a[href]')) {
      if (a.closest(IGNORE) || a.target === '_blank' || a.hasAttribute('download')) continue;
      const href = a.getAttribute('href') || '';
      if (/^(mailto|tel|javascript|data|blob):/i.test(href)) continue;
      let u: URL; try { u = new URL(a.href, location.href); } catch { continue; }
      if (u.origin !== location.origin) continue;
      const title = clean((a as HTMLElement).innerText || a.getAttribute('aria-label') || a.textContent).slice(0, 60);
      const p = normPath(u.pathname);
      if (u.hash.startsWith('#/') && p === startPath) out.push({ route: u.hash.split('?')[0], title, path: false });
      else if (p !== startPath) out.push({ route: p, title, path: true });
    }
    return out;
  }

  async function visitRoute(route: string, linkTitle: string, isPath: boolean) {
    if (isPath) {
      if (!(await goPath(route))) { unvisited.push(route); routes.push({ route, title: linkTitle || route }); return; }
    } else if (!(await goRoute(route))) return;
    const here = locRoute();   // a real redirect changes the hash; unknown-route fallback sections must not alias routes
    curRoute = isPath ? here : here.startsWith('#/') ? here : route;
    if (routes.some((r) => r.route === curRoute) && curRoute !== route) return; // redirected into an already-visited route
    if (routes.some((r) => r.route === curRoute)) return;
    const root = mainRoot();
    const h = [...root.querySelectorAll('h1,h2')].find(isVisible);
    const title = clean(h?.textContent) || linkTitle || document.title || curRoute;
    routes.push({ route: curRoute, title });
    const page: View = { id: uniqueViewId(slug(routeKey(curRoute)) || 'home'), kind: 'page', route: curRoute, title: title.slice(0, 80), path: [] };
    addView(page);
    progress(`Route ${curRoute}`);

    record(controlsIn(document), page, true); // the page's own controls first; openers below move content into the views that reveal it
    const selectedTabs = [...document.querySelectorAll('[role=tab][aria-selected=true]')].filter(isVisible);
    const openers = openerCandidates(document);
    const activeGeneric = openers.filter((e) => isTabGroup(e) && looksActive(e) && !e.hasAttribute('aria-selected')).map((e) => idFor(e));
    for (const op of openers) {
      if (over() || views.length >= maxViews) break;
      await tryOpener(op, idFor(op), page, 1);
    }
    // put tab selections back the way we found them
    for (const t of selectedTabs) {
      const el = t.isConnected ? t : findById(idFor(t));
      if (el && isVisible(el) && el.getAttribute('aria-selected') !== 'true' && !isDanger(el)) { (el as HTMLElement).click(); await settle(100, 500); }
    }
    for (const tid of activeGeneric) {
      const el = findById(tid);
      if (el && isVisible(el) && !looksActive(el) && eligible(el)) { (el as HTMLElement).click(); await settle(100, 500); }
    }
    enqueue(collectLinks());
  }

  // ---- run ------------------------------------------------------------------------------------------------------
  // Block native form submits and stray full-page navigations from anything the explorer clicks.
  const stopSubmit = (e: Event) => e.preventDefault();
  document.addEventListener('submit', stopSubmit, true);
  try {
    seen.add(startRoute);
    await visitRoute(startRoute, document.title, false);
    enqueue(collectLinks());
    while (queue.length && !over() && views.length < maxViews) {
      const l = queue.shift()!;
      await visitRoute(l.route, l.title, l.path);
      enqueue(collectLinks());
    }
    for (const l of queue) { if (l.path) { unvisited.push(l.route); routes.push({ route: l.route, title: l.title || l.route }); } }
  } finally {
    document.removeEventListener('submit', stopSubmit, true);
    // Never leave the page in a broken state: go back to where we started.
    try {
      if (normPath(location.pathname) !== startPath && pushes > backs) { history.go(-(pushes - backs)); await settle(150, 900); }
      if (location.href !== startHref && normPath(location.pathname) !== startPath) { history.pushState(null, '', startHref); firePop(); await settle(150, 900); }
      if (location.href !== startHref) {
        location.hash = startHash;
        await sleep(60);
        if (location.href !== startHref) history.replaceState(history.state, '', startHref);
        await settle(100, 600);
      }
      scrollTo(startScroll[0], startScroll[1]);
    } catch { /* ignore */ }
    history.pushState = origPush; history.replaceState = origReplace;
    removeEventListener('popstate', onPop);
  }

  const out: ManifestV2 = { version: 2, site: location.origin, generatedBy: 'explorer', routes, views, controls };
  const todo = [...new Set(unvisited)].filter((r) => !routes.some((x) => x.route === r && views.some((v) => v.kind === 'page' && v.route === r)));
  if (todo.length) out.unvisited = todo;
  progress(`Done: ${views.length} views, ${controls.length} controls in ${((performance.now() - t0) / 1000).toFixed(1)}s`);
  return out;
}
