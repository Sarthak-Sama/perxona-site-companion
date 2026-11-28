import type { ElementInfo, PageSummary } from '../types';
import { clean } from '../state';
import { isDanger } from './guard';

export const INTERACTIVE = 'a[href], button, summary, input:not([type=hidden]), select, textarea, [role=switch], [role=tab], [role=checkbox], [role=radio], [role=button], [role=menuitem], [role=option], [data-op]';
export const IGNORE = '[data-operator-ignore]';
let nextId = 1;

export function opId(el: Element): string {
  let id = el.getAttribute('data-op-id');
  if (!id) { id = `op${nextId++}`; el.setAttribute('data-op-id', id); }
  return id;
}
/** Stable, human-meaningful id for the agent: data-op if present, else op-id. */
export const idOf = (el: Element) => el.getAttribute('data-op') || opId(el);

const classOf = (el: Element) => el.getAttribute('class') ?? '';
const TOGGLE_CLASS = /(^|[\s_-])(toggle|switch)($|[\s_-])/i;
const MENUISH = /nav|menu|burger|sidebar|drawer|dropdown|collaps|accordion|toggler/i;
const ON_TOKENS = new Set(['on', 'active', 'checked', 'enabled', 'true']);

/** A switch/checkbox built from a non-semantic element: aria-pressed, or a toggle|switch class (but not a menu/nav opener). */
export function isToggleLike(el: Element): boolean {
  if (el.hasAttribute('role') || /^(input|select|textarea|a|summary)$/i.test(el.tagName)) return false;
  if (el.hasAttribute('aria-pressed')) return true;
  if (el.hasAttribute('aria-expanded') || el.hasAttribute('aria-haspopup') || el.hasAttribute('aria-controls')) return false;
  const cls = classOf(el);
  if (!TOGGLE_CLASS.test(cls)) return false;
  return !(MENUISH.test(cls) || MENUISH.test(el.id) || MENUISH.test(el.getAttribute('aria-label') || ''));
}
const classOn = (el: Element) => classOf(el).toLowerCase().split(/[\s_-]+/).some((t) => ON_TOKENS.has(t))
  || /^(on|checked|active|true)$/i.test(el.getAttribute('data-state') || el.getAttribute('data-checked') || '');

const ownText = (el: Element) => clean((el as HTMLElement).innerText ?? el.textContent);
const hasControl = (el: Element) => el.matches(INTERACTIVE) || !!el.querySelector(INTERACTIVE);
function rowText(s: Element): string {
  if (s.closest(IGNORE) || hasControl(s)) return '';
  const t = (s as HTMLElement).innerText ?? s.textContent ?? '';
  return clean(t.split('\n').map((x) => x.trim()).find(Boolean)).slice(0, 60); // first line = the title of a "title + description" block
}
/**
 * Label for a control with no text of its own (div toggles, bare inputs): the nearest preceding text in the same
 * row container, then the nearest following text. Climbs at most 3 levels and stops at containers that are not row-sized.
 */
function neighborLabel(el: Element): string {
  const textAt = (sib: ChildNode | null) => (!sib ? '' : sib.nodeType === 3 ? clean(sib.textContent).slice(0, 60) : sib instanceof Element ? rowText(sib) : '');
  let node: Element = el;
  for (let depth = 0; depth < 3 && node.parentElement && node !== document.body; depth++) {
    const parent: Element = node.parentElement;
    if (ownText(parent).length > 200) break;
    // The first level that has any text next to us is "the row": nearest preceding text wins, else nearest following.
    for (let sib: ChildNode | null = node.previousSibling; sib; sib = sib.previousSibling) { const t = textAt(sib); if (t) return t; }
    for (let sib: ChildNode | null = node.nextSibling; sib; sib = sib.nextSibling) { const t = textAt(sib); if (t) return t; }
    node = parent;
  }
  return '';
}

export function labelOf(el: Element): string {
  const aria = el.getAttribute('aria-label');
  if (aria) return clean(aria);
  const lb = el.getAttribute('aria-labelledby');
  if (lb) return clean(lb.split(/\s+/).map((i) => document.getElementById(i)?.textContent).join(' '));
  if ((el as HTMLInputElement).labels?.length) return clean((el as HTMLInputElement).labels![0].textContent);
  const wrap = el.closest('label');
  if (wrap) return clean(wrap.textContent);
  const t = clean((el as HTMLElement).innerText ?? el.textContent);
  if (t) return t.slice(0, 80);
  const own = clean(el.getAttribute('placeholder') || el.getAttribute('title') || (el as HTMLInputElement).value);
  if (own) return own;
  if (!(el instanceof HTMLElement) || isToggleLike(el) || /^(input|select|textarea|button)$/i.test(el.tagName) || el.hasAttribute('role') || el.hasAttribute('data-op')) {
    const n = neighborLabel(el); if (n) return n;
  }
  return clean(el.getAttribute('name'));
}

export function roleOf(el: Element): string {
  const r = el.getAttribute('role');
  if (r) return r;
  const t = el.tagName.toLowerCase();
  if (t === 'a') return 'link';
  if (t === 'select') return 'select';
  if (t === 'textarea') return 'textbox';
  if (t === 'input') {
    const ty = ((el as HTMLInputElement).type || 'text').toLowerCase();
    return ty === 'checkbox' || ty === 'radio' ? ty : ty === 'submit' || ty === 'button' ? 'button' : 'textbox';
  }
  return isToggleLike(el) ? 'switch' : 'button';
}

export function stateOf(el: Element): string | undefined {
  const s: string[] = [];
  let checked = el.getAttribute('aria-checked') ?? el.getAttribute('aria-pressed') ?? (('checked' in el && (el as HTMLInputElement).type?.match(/checkbox|radio/)) ? String((el as HTMLInputElement).checked) : null);
  if (checked == null && (el.getAttribute('role') === 'switch' || isToggleLike(el))) checked = String(classOn(el)); // class-driven div toggles
  if (checked != null) s.push(checked === 'true' ? 'on' : 'off');
  const sel = el.getAttribute('aria-selected'); if (sel === 'true') s.push('selected');
  const exp = el.getAttribute('aria-expanded'); if (exp != null) s.push(exp === 'true' ? 'expanded' : 'collapsed');
  if (el instanceof HTMLSelectElement) s.push(`value=${clean(el.selectedOptions[0]?.textContent)}`);
  else if ((el instanceof HTMLInputElement && !/checkbox|radio|button|submit/.test(el.type)) || el instanceof HTMLTextAreaElement) s.push(`value=${JSON.stringify(el.value.slice(0, 40))}`);
  if ((el as HTMLButtonElement).disabled) s.push('disabled');
  return s.length ? s.join(',') : undefined;
}

export function isVisible(el: Element): boolean {
  if (!(el instanceof HTMLElement)) return true;
  if (el.closest('[hidden], [aria-hidden="true"], [inert]')) return false;
  const anyEl = el as HTMLElement & { checkVisibility?: (o?: object) => boolean };
  if (anyEl.checkVisibility) return anyEl.checkVisibility({ checkOpacity: false, checkVisibilityCSS: true });
  return !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
}

/** The current route identifier (hash route if present, else pathname). */
export const currentRoute = () => (location.hash.startsWith('#/') ? location.hash.split('?')[0] : location.pathname.replace(/\/index\.html?$/, '/'));

export function mainRoot(): Element {
  const active = [...document.querySelectorAll('[data-route]')].find((s) => isVisible(s));
  return active || document.querySelector('main') || document.body;
}

// Elements with a click handler but no semantics (div/li/span "buttons", div toggles): found by cursor:pointer on the outermost element.
const PTR_TAGS = 'div, span, li, td, th, p, img, svg, i, b, strong, h3, h4, h5';
const ptrCache = new WeakMap<Element, { c: string; v: boolean }>();
const NATIVE = 'a[href], button, summary, label, input, select, textarea, [role=button], [role=link], [role=tab], [role=switch], [role=menuitem]';
function isPointerTarget(el: Element): boolean {
  const c = classOf(el);
  let hit = ptrCache.get(el);
  if (!hit || hit.c !== c) {
    let v = false;
    if (getComputedStyle(el).cursor === 'pointer') {
      const p = el.parentElement;
      v = (!p || getComputedStyle(p).cursor !== 'pointer') && !el.closest(NATIVE) && !el.querySelector(INTERACTIVE);
    }
    ptrCache.set(el, (hit = { c, v }));
  }
  if (!hit.v) return false;
  const n = ownText(el).length; // text is checked every time: the element may be hidden when first seen
  return isToggleLike(el) || (n > 0 && n <= 60);
}
export function pointerTargets(root: ParentNode = document): Element[] {
  return [...root.querySelectorAll(PTR_TAGS)].filter((el) => !el.closest(IGNORE) && !el.matches(INTERACTIVE) && isPointerTarget(el));
}

export function allInteractive(root: ParentNode = document): Element[] {
  return [...root.querySelectorAll(INTERACTIVE), ...pointerTargets(root)].filter((el) => !el.closest(IGNORE));
}

export function snapshot(opts: { limit?: number; includeHidden?: boolean } = {}): PageSummary {
  const limit = opts.limit ?? 80;
  const root = mainRoot();
  const visible: ElementInfo[] = [];
  const hidden: ElementInfo[] = [];
  for (const el of allInteractive(document)) {
    const label = labelOf(el);
    if (!label) continue;
    const vis = isVisible(el);
    // Hidden elements only from the active page (they're one reveal away).
    if (!vis && !root.contains(el)) continue;
    const info: ElementInfo = { id: idOf(el), label: label.slice(0, 60), role: roleOf(el) };
    const st = stateOf(el); if (st) info.state = st;
    if (!vis) info.hidden = true;
    if (isDanger(el)) info.danger = true;
    (vis ? visible : hidden).push(info);
  }
  const elements = [...visible, ...(opts.includeHidden === false ? [] : hidden)].slice(0, limit);
  const headings = [...root.querySelectorAll('h1,h2,h3')].filter(isVisible).map((h) => clean(h.textContent)).filter(Boolean).slice(0, 12);
  return { route: currentRoute(), title: document.title, headings, elements };
}
