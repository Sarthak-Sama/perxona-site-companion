import type { ElementInfo, PageSummary } from '../types';
import { clean } from '../state';
import { isDanger } from './guard';

export const INTERACTIVE = 'a[href], button, input:not([type=hidden]), select, textarea, [role=switch], [role=tab], [role=checkbox], [role=radio], [role=button], [role=menuitem], [role=option], [data-op]';
export const IGNORE = '[data-operator-ignore]';
let nextId = 1;

export function opId(el: Element): string {
  let id = el.getAttribute('data-op-id');
  if (!id) { id = `op${nextId++}`; el.setAttribute('data-op-id', id); }
  return id;
}
/** Stable, human-meaningful id for the agent: data-op if present, else op-id. */
export const idOf = (el: Element) => el.getAttribute('data-op') || opId(el);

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
  return clean(el.getAttribute('placeholder') || el.getAttribute('title') || (el as HTMLInputElement).value || el.getAttribute('name'));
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
  return 'button';
}

export function stateOf(el: Element): string | undefined {
  const s: string[] = [];
  const checked = el.getAttribute('aria-checked') ?? (('checked' in el && (el as HTMLInputElement).type?.match(/checkbox|radio/)) ? String((el as HTMLInputElement).checked) : null);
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
export const currentRoute = () => (location.hash.startsWith('#/') ? location.hash.split('?')[0] : location.pathname);

export function mainRoot(): Element {
  const active = [...document.querySelectorAll('[data-route]')].find((s) => isVisible(s));
  return active || document.querySelector('main') || document.body;
}

export function allInteractive(root: ParentNode = document): Element[] {
  return [...root.querySelectorAll(INTERACTIVE)].filter((el) => !el.closest(IGNORE));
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
