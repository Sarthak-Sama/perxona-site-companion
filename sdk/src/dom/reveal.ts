import { sleep, clean, state } from '../state';
import type { ActAction, ManifestControl, View } from '../types';
import { labelOf, isVisible, currentRoute, allInteractive, IGNORE } from './snapshot';
import { resolve, controlById, search, matchEvidence, roleCompatible } from './resolve';
import { controlFor } from './guard';
import { viewOfControl } from './views';
import * as session from '../session';

const isHiddenContainer = (el: Element) =>
  el.hasAttribute('hidden') || el.getAttribute('aria-hidden') === 'true' || (el instanceof HTMLElement && getComputedStyle(el).display === 'none');

async function waitFor(cond: () => boolean, ms = 1200) {
  const t0 = performance.now();
  while (performance.now() - t0 < ms) { if (cond()) return true; await sleep(35); }
  return cond();
}

/** Poll every 25 ms (plus MutationObserver wake) until checkFn returns true, capped at maxMs. */
export async function waitUntilVisible(checkFn: () => boolean, maxMs = 320): Promise<boolean> {
  if (checkFn()) return true;
  return new Promise((resolve) => {
    let done = false;
    let timer = 0;
    let iv = 0;
    const finish = (ok: boolean) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      clearInterval(iv);
      obs?.disconnect();
      resolve(ok);
    };
    const check = () => {
      try { if (checkFn()) finish(true); } catch {}
    };
    const obs = typeof MutationObserver !== 'undefined' ? new MutationObserver(check) : null;
    if (obs && document.body) {
      obs.observe(document.body, {
        childList: true, subtree: true, attributes: true,
        attributeFilter: ['hidden', 'aria-hidden', 'aria-expanded', 'aria-selected', 'open', 'class', 'style'],
      });
    }
    iv = window.setInterval(check, 25);
    timer = window.setTimeout(() => finish(checkFn()), maxMs);
  });
}

const normPath = (p: string) => p.replace(/\/index\.html?$/, '/').replace(/(.)\/$/, '$1');
/** Same document? ("/a/index.html" == "/a/"; query and hash ignored). */
export function samePath(route: string, than = location.pathname): boolean {
  try { return normPath(new URL(route, location.href).pathname) === normPath(new URL(than, location.href).pathname); } catch { return route === than; }
}

/**
 * Go to a route. Hash routes stay in-page; path routes do a full navigation (resolves false: the page unloads).
 * With an active assistant session the history and the pending tool call are saved first, so the next page resumes the task.
 * `intent` (e.g. {remaining:[steps]}) rides along into the tool result the next page hands to the model.
 */
export async function navigate(route: string, intent?: unknown): Promise<boolean> {
  if (!route || route === currentRoute() || (route.startsWith('/') && samePath(route))) return true;
  if (route.startsWith('#')) {
    location.hash = route;
    await waitUntilVisible(() => { const s = document.querySelector(`[data-route="${CSS.escape(route)}"]`); return !s || isVisible(s); }, 320);
    return true;
  }
  if (route.startsWith('/') && !samePath(route)) {
    // pushState SPA: follow a real link so the app's router handles it without a reload.
    const a = [...document.querySelectorAll<HTMLAnchorElement>('a[href]')].find((x) => {
      try { const u = new URL(x.href, location.href); return u.origin === location.origin && u.pathname.replace(/\/index\.html?$/, '/') === route && !x.target && !x.hash; } catch { return false; }
    });
    if (a) {
      session.beforeNavigate(route, intent); // in case the click turns out to be a full navigation
      a.click();
      if (await waitFor(() => samePath(route), 1200)) { session.cancelNavigate(); await sleep(45); return true; }
    }
    session.beforeNavigate(route, intent);
    location.href = route;
    return false; // page unloads
  }
  return true;
}

/** Find the element that opens a hidden container. */
function openerFor(c: Element): HTMLElement | null {
  const id = c.id;
  if (id) {
    const sel = `[aria-controls~="${CSS.escape(id)}"], [data-target="#${CSS.escape(id)}"], [data-bs-target="#${CSS.escape(id)}"], a[href="#${CSS.escape(id)}"], [popovertarget="${CSS.escape(id)}"]`;
    const o = [...document.querySelectorAll<HTMLElement>(sel)].find((x) => !c.contains(x));
    if (o) return o;
    // aria-labelledby on the panel pointing to its tab/trigger
    const lb = c.getAttribute('aria-labelledby');
    const t = lb && document.getElementById(lb.split(/\s+/)[0]);
    if (t && !c.contains(t)) return t as HTMLElement;
  }
  if (c.tagName === 'DETAILS') return c.querySelector('summary');
  return null;
}

/**
 * Make `el` visible: navigate to its route, then open every hidden ancestor top-down
 * (tabs, accordions, modals, drawers). Returns labels of what it opened.
 */
export async function reveal(el: Element, depth = 0): Promise<string[]> {
  const opened: string[] = [];
  if (depth > 6) return opened;
  const section = el.closest('[data-route]');
  const route = section?.getAttribute('data-route');
  if (route && route !== currentRoute()) {
    if (!(await navigate(route))) return opened;
    opened.push(`page ${route}`);
  }
  if (el instanceof HTMLDetailsElement && !el.open) {
    el.querySelector('summary')?.click();
    if (!el.open) el.open = true;
    await waitUntilVisible(() => el.open, 120);
    opened.push(clean(el.querySelector('summary')?.textContent) || 'details');
  }
  if (isVisible(el)) return opened;

  // Conditionally-rendered or CSS-class-hidden content with no ARIA wiring: click the openers the explorer recorded for it.
  const ctl = controlFor(el);
  const view = ctl && viewOfControl(ctl.id);
  if (view?.path.length && depth === 0) {
    opened.push(...(await replayViewPath(view, () => isVisible(el))));
    if (isVisible(el)) return opened;
  }

  // Collect hidden ancestors, outermost first.
  const chain: Element[] = [];
  for (let p: Element | null = el; p && p !== document.body; p = p.parentElement) {
    if (p !== section && isHiddenContainer(p)) chain.unshift(p);
    if (p.tagName === 'DETAILS' && !(p as HTMLDetailsElement).open && p !== el) chain.unshift(p);
  }
  for (const c of chain) {
    if (isVisible(c) && !(c.tagName === 'DETAILS' && !(c as HTMLDetailsElement).open)) continue;
    const opener = openerFor(c);
    if (opener) {
      if (!isVisible(opener)) opened.push(...(await reveal(opener, depth + 1)));
      opener.scrollIntoView({ block: 'center', behavior: 'instant' as ScrollBehavior });
      opener.click();
      opened.push(labelOf(opener) || c.id);
      await waitUntilVisible(() => !isHiddenContainer(c), 320);
    }
    if (isHiddenContainer(c)) {
      // Fallback: force it open (sites without ARIA wiring).
      c.removeAttribute('hidden');
      if (c.getAttribute('aria-hidden') === 'true') c.setAttribute('aria-hidden', 'false');
      if (c instanceof HTMLElement && getComputedStyle(c).display === 'none') c.style.display = 'block';
      opened.push(`forced ${c.id || c.tagName.toLowerCase()}`);
    }
    if (c.tagName === 'DETAILS') (c as HTMLDetailsElement).open = true;
  }
  if (!isVisible(el)) await waitUntilVisible(() => isVisible(el), 100);
  return opened;
}

export async function revealTarget(target: string) {
  const el = resolve(target);
  return el ? reveal(el) : null;
}

const norm = (x: string) => clean(x).toLowerCase();
const q = (sel: string) => { try { return document.querySelector(sel); } catch { return null; } };

/** The live element for a manifest control: its selector (if the label still agrees), else the best label match among live controls. */
export function findControlEl(c: ManifestControl): Element | null {
  const want = norm(c.label);
  const bySel = c.selector ? q(c.selector) : null;
  if (bySel && !bySel.closest(IGNORE) && (!want || norm(labelOf(bySel)) === want || norm(labelOf(bySel)).includes(want))) return bySel;
  const op = q(`[data-op="${CSS.escape(c.id)}"]`); if (op) return op;
  let best: Element | null = null;
  for (const el of allInteractive()) {
    if (norm(labelOf(el)) !== want) continue;
    if (!best || (isVisible(el) && !isVisible(best))) best = el;
  }
  return best;
}

/**
 * Replay the opener chain of a view the way a user would: navigate to its route, then click each opener that is not
 * already open (an opener is "open" when the next opener / the goal is already visible). `done` short-circuits.
 */
export async function replayViewPath(view: View, done?: () => boolean): Promise<string[]> {
  const log: string[] = [];
  if (view.route && view.route !== '*' && view.route !== currentRoute()) {
    if (!(await navigate(view.route))) return log;
    log.push(`page ${view.route}`);
  }
  // A manifest control's recorded selector can be stale/positional (it then matches an unrelated element): trust only a label-verified match.
  const openerEl = (id: string) => { const c = controlById(id); return c ? findControlEl(c) ?? q(`[data-op-id="${CSS.escape(id)}"]`) : resolve(id); };
  for (let i = 0; i < view.path.length; i++) {
    if (done?.()) break;
    const opener = openerEl(view.path[i]);
    const next = i + 1 < view.path.length ? openerEl(view.path[i + 1]) : null;
    if (next && isVisible(next)) continue;                       // this opener is already open
    if (!opener || !isVisible(opener)) continue;
    const nextId = view.path[i + 1];
    const ctlId = opener.getAttribute('aria-controls') || opener.getAttribute('data-target')?.replace(/^#/, '');
    let mutated = false;
    const obs = typeof MutationObserver !== 'undefined' && document.body
      ? new MutationObserver(() => { mutated = true; })
      : null;
    obs?.observe(document.body, { childList: true, subtree: true, attributes: true });
    opener.scrollIntoView({ block: 'center', behavior: 'instant' as ScrollBehavior });
    (opener as HTMLElement).click();
    log.push(labelOf(opener) || view.path[i]);
    const ready = () => {
      if (done?.()) return true;
      if (nextId) { const nx = openerEl(nextId); return !!nx && isVisible(nx); }
      if (ctlId) { const p = document.getElementById(ctlId); return !!p && isVisible(p); }
      return mutated || opener.getAttribute('aria-expanded') === 'true' || opener.getAttribute('aria-selected') === 'true';
    };
    await waitUntilVisible(ready, 320);
    obs?.disconnect();
  }
  return log;
}

/**
 * The target is not in the DOM (conditional rendering), or only an incompatible element matched. Find a manifest control
 * for it (same minimum-evidence rule as resolve), open its view, re-resolve. With `action`, controls whose role can take
 * it win; `compatibleOnly` refuses the others.
 */
export async function revealMissing(target: string, action?: ActAction, compatibleOnly = false): Promise<{ el: Element; opened: string[] } | null> {
  const t = clean(target);
  if (!t) return null;
  const want = norm(t);
  const cands: ManifestControl[] = [];
  const byId = controlById(t); if (byId) cands.push(byId);
  const byLabel = state.manifest.controls.filter((x) => norm(x.label) === want);
  if (byLabel.length === 1 || (action && byLabel.some((x) => roleCompatible(x.role, action)))) cands.push(...byLabel);
  for (const m of search(t)) {
    if (m.score < 1.5 || !matchEvidence(t, `${m.label} ${m.id}`)) continue;
    const mc = controlById(m.id); if (mc) cands.push(mc);
  }
  const c = cands.find((x) => roleCompatible(x.role, action)) ?? (compatibleOnly ? undefined : cands[0]);
  if (!c) return null;
  const view = viewOfControl(c.id);
  let opened: string[] = [];
  if (view) opened = await replayViewPath(view, () => { const e = findControlEl(c); return !!e && isVisible(e); });
  const el = findControlEl(c);
  return el ? { el, opened } : null;
}
