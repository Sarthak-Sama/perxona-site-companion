import { sleep } from '../state';
import { labelOf, isVisible, currentRoute } from './snapshot';
import { resolve } from './resolve';
import * as session from '../session';

const isHiddenContainer = (el: Element) =>
  el.hasAttribute('hidden') || el.getAttribute('aria-hidden') === 'true' || (el instanceof HTMLElement && getComputedStyle(el).display === 'none');

async function waitFor(cond: () => boolean, ms = 1200) {
  const t0 = performance.now();
  while (performance.now() - t0 < ms) { if (cond()) return true; await sleep(40); }
  return cond();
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
    await waitFor(() => { const s = document.querySelector(`[data-route="${CSS.escape(route)}"]`); return !s || isVisible(s); });
    await sleep(120);
    return true;
  }
  if (route.startsWith('/') && !samePath(route)) {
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
  if (isVisible(el)) return opened;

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
      await waitFor(() => !isHiddenContainer(c), 800);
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
  await sleep(60);
  return opened;
}

export async function revealTarget(target: string) {
  const el = resolve(target);
  return el ? reveal(el) : null;
}
