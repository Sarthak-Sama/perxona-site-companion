import { clean } from '../state';
import { IGNORE } from '../dom/snapshot';

export const slug = (s: string) =>
  clean(s).toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 48);

/** Resolve when the DOM has been quiet for `quiet` ms (or after `max` ms). Dock mutations are ignored. */
export function settle(quiet = 150, max = 1000): Promise<void> {
  return new Promise((res) => {
    let timer = 0;
    const done = () => { mo.disconnect(); clearTimeout(timer); clearTimeout(cap); res(); };
    const mo = new MutationObserver((recs) => {
      const real = recs.some((r) => { const el = r.target instanceof Element ? r.target : r.target.parentElement; return !el?.closest(IGNORE); });
      if (!real) return;
      clearTimeout(timer); timer = window.setTimeout(done, quiet);
    });
    const cap = window.setTimeout(done, max);
    mo.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
    timer = window.setTimeout(done, quiet);
  });
}

const count = (s: string) => { try { return document.querySelectorAll(s).length; } catch { return 0; } };
const esc = (s: string) => s.replace(/"/g, '\\"');

/** Stable-ish CSS selector: [data-op], #id, [name], a[href], [aria-label], else nth-of-type path from the nearest id. */
export function selectorFor(el: Element): string {
  const op = el.getAttribute('data-op');
  if (op) return `[data-op="${esc(op)}"]`;
  const tag = el.tagName.toLowerCase();
  const cands: string[] = [];
  if (el.id) cands.push(`#${CSS.escape(el.id)}`);
  const name = el.getAttribute('name'); if (name) cands.push(`${tag}[name="${esc(name)}"]`);
  const href = el.getAttribute('href'); if (tag === 'a' && href) cands.push(`a[href="${esc(href)}"]`);
  const aria = el.getAttribute('aria-label'); if (aria) cands.push(`${tag}[aria-label="${esc(aria)}"]`);
  for (const c of cands) if (count(c) === 1) return c;
  const parts: string[] = [];
  let cur: Element | null = el;
  for (let i = 0; cur && cur !== document.body && i < 8; i++) {
    if (cur.id && cur !== el) { parts.unshift(`#${CSS.escape(cur.id)}`); break; }
    const t = cur.tagName.toLowerCase();
    const sibs: Element[] = cur.parentElement ? [...cur.parentElement.children].filter((x) => x.tagName === cur!.tagName) : [];
    parts.unshift(sibs.length > 1 ? `${t}:nth-of-type(${sibs.indexOf(cur) + 1})` : t);
    cur = cur.parentElement;
  }
  return parts.join(' > ');
}
