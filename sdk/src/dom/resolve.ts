import type { ActAction, Match, ManifestControl, View, ViewKind } from '../types';
import { state, clean } from '../state';
import { allInteractive, idOf, isVisible, labelOf, roleOf, currentRoute } from './snapshot';
import { isDanger } from './guard';
import { allViews, viewById, graph } from './views';

const norm = (s: string) => clean(s).toLowerCase().replace(/[^a-z0-9¥$€.\s-]/g, ' ');
const STOP = new Set(['the', 'a', 'an', 'my', 'to', 'of', 'and', 'or', 'for', 'in', 'on', 'me', 'i', 'please', 'button', 'go', 'open', 'show',
  've', 'll', 's', 't', 'd', 'm', 're', 'it', 'is', 'are', 'am', 'who', 'what', 'how', 'can', 'you', 'want', 'need', 'would', 'like', 'with', 'that', 'this', 'do', 'make', 'get', 'more', 'each']);
// Crude suffix stripping so "muted"/"mute", "blocked"/"block", "cheaper"/"cheap" line up (only used as an extra match path).
const stem = (t: string) => (t.length > 4 ? t.replace(/(ing|ed|er|es|ly|s)$/, '') : t).replace(/e$/, '').replace(/(.)\1$/, '$1');
const tokens = (s: string) => norm(s).split(/[\s-]+/).filter((t) => t && !STOP.has(t));

/**
 * Minimum evidence for any fuzzy match (live DOM, manifest, suggestions): some query token of length >= 3 must equal or
 * prefix a token of the label. Every fuzzy path (resolve, revealMissing, onOtherPage) must apply this same rule.
 */
export function matchEvidence(query: string, label: string): boolean {
  const h = tokens(label);
  return tokens(query).some((t) => t.length >= 3 && h.some((x) => x === t || x.startsWith(t) || (x.length >= 3 && t.startsWith(x))));
}

const ROLES: Partial<Record<ActAction, string[]>> = {
  fill: ['textbox', 'searchbox', 'textarea', 'contenteditable'],
  select: ['select', 'radio', 'checkbox', 'listbox', 'option', 'radiogroup', 'combobox'],
  toggle: ['switch', 'checkbox', 'button'],
};
/** Can an element of this role take this action? (click / highlight: anything; unknown role: assume yes). */
export function roleCompatible(role: string | undefined, action?: ActAction): boolean {
  const ok = action && ROLES[action];
  return !ok || !role || ok.includes(role);
}
export function compatible(el: Element, action?: ActAction): boolean {
  if (action === 'fill' && ((el as HTMLElement).isContentEditable || el.querySelector('input:not([type=checkbox]):not([type=radio]), textarea'))) return true;
  return roleCompatible(roleOf(el), action);
}

function score(query: string, hay: string): number {
  const q = tokens(query); const h = tokens(hay);
  if (!q.length || !h.length) return 0;
  const nq = norm(query), nh = norm(hay);
  if (nh === nq) return 10;
  let s = nh.includes(nq) ? 4 : 0;
  let hits = 0;
  const hs = h.map(stem);
  for (const t of q) {
    if (h.includes(t)) { s += 2; hits++; }
    else if (t.length > 3 && hs.includes(stem(t))) { s += 1.8; hits += 0.9; }
    else if (h.some((x) => x.startsWith(t) || t.startsWith(x)) && t.length > 2) { s += 1; hits += 0.5; }
  }
  // Covering more of the query beats covering one word of a short label; long labels are only mildly penalised.
  return (s * (0.4 + hits / q.length)) / Math.pow(h.length, 0.35);
}

export function controlById(id: string): ManifestControl | undefined {
  return state.manifest.controls.find((c) => c.id === id);
}

const q = (sel: string) => { try { return document.querySelector(sel); } catch { return null; } };

/** Resolve a target string into a live element. With `action`, compatible elements win; an incompatible best match is only the fallback. */
export function resolve(target: string, action?: ActAction): Element | null {
  const t = clean(target);
  if (!t) return null;
  const byOpId = q(`[data-op-id="${CSS.escape(t)}"]`); if (byOpId) return byOpId;
  const byOp = q(`[data-op="${CSS.escape(t)}"]`); if (byOp) return byOp;
  const c = controlById(t);
  if (c?.selector) { const el = q(c.selector); if (el) return el; }
  if (/^[#.\[]|^[a-z]+[#.\[]/i.test(t)) { const el = q(t); if (el) return el; }
  const byId = document.getElementById(t); if (byId) return byId;
  // Fuzzy label: prefer exact > prefix, current page + visible, and elements the action can work on.
  let best: Element | null = null; let bestScore = 0;
  let fit: Element | null = null; let fitScore = 0;
  for (const el of allInteractive()) {
    const lbl = labelOf(el);
    let s = score(t, lbl);
    if (!s) continue;
    if (isVisible(el)) s += 0.5;
    if (s < 1.5 || !matchEvidence(t, lbl)) continue;
    if (s > bestScore) { bestScore = s; best = el; }
    if (s > fitScore && compatible(el, action)) { fitScore = s; fit = el; }
  }
  if (fit) return fit;
  // Manifest label fuzzy
  for (const m of search(t)) {
    if (m.score < 1.5 || !matchEvidence(t, `${m.label} ${m.id}`) || !roleCompatible(m.role, action)) continue;
    const c2 = controlById(m.id); const el = c2?.selector ? q(c2.selector) : q(`[data-op="${m.id}"]`);
    if (el && compatible(el, action)) return el;
  }
  return best;
}

/** Find any region/element (for read): also considers headings, sections, tables. */
export function resolveRegion(target: string): Element | null {
  const el = resolve(target);
  if (el) {
    // An accordion trigger or tab → read its panel instead.
    const ctl = el.getAttribute('aria-controls') || el.getAttribute('data-target')?.replace(/^#/, '');
    const panel = ctl ? document.getElementById(ctl) : null;
    if (!panel && el.tagName === 'SUMMARY') return el.parentElement || el; // an FAQ question: read its whole <details>
    return panel || el;
  }
  let best: Element | null = null; let bestScore = 0;
  for (const h of document.querySelectorAll('h1,h2,h3,h4,legend,caption,[aria-label],summary')) {
    if (h.closest('[data-operator-ignore]')) continue;
    const s = score(target, h.getAttribute('aria-label') || h.textContent || '');
    if (s > bestScore) { bestScore = s; best = h; }
  }
  if (!best || bestScore < 1.5) return null;
  if (best.tagName === 'SUMMARY') return best.parentElement || best;
  return best.matches('[aria-label]') && !best.matches('h1,h2,h3,h4') ? best : best.closest('section, [role=region], [role=tabpanel], [role=dialog], fieldset, table, .card, div') || best;
}

/** Intent score of a view from its enrichment (keywords, desc, tasks); 0 when the manifest is not enriched. Always below a label match. */
function intentScore(query: string, v: View): number {
  if (!v.keywords?.length && !v.desc && !v.tasks?.length) return 0;
  const ks = (v.keywords ?? []).map((k) => score(query, k)).sort((a, b) => b - a);
  const kw = (ks[0] ?? 0) + 0.25 * (ks[1] ?? 0);
  const text = score(query, `${v.desc ?? ''} ${(v.tasks ?? []).join(' ')}`) * 0.5;
  return Math.max(kw, text);
}

export function search(query: string): Match[] {
  const out = new Map<string, Match>();
  const vcache = new Map<string, number>();
  const vscore = (id: string | undefined) => { // 0.3x of the owning view's intent score, so controls of a matching view surface
    const v = id ? viewById(id) : undefined;
    if (!v) return 0;
    if (!vcache.has(v.id)) vcache.set(v.id, intentScore(query, v) * 0.3);
    return vcache.get(v.id)!;
  };
  const g = graph();
  for (const c of state.manifest.controls) {
    const lbl = score(query, `${c.label} ${c.id} ${(c.revealPath ?? []).join(' ')} ${c.route.replace(/[#/]/g, ' ')}`) + score(query, `${c.label} ${c.id}`);
    const kw = (c.keywords ?? []).reduce((m, k) => Math.max(m, score(query, k)), 0);
    const vid = g.controlView.get(c.id);
    const s = lbl + kw + vscore(vid);
    if (s < 1) continue;
    out.set(c.id, { id: c.id, label: c.label, route: c.route, role: c.role, danger: c.danger || undefined, where: [c.route, ...(c.revealPath ?? [])].join(' > '), ...(vid ? { view: vid } : {}), score: +s.toFixed(2) });
  }
  const route = currentRoute();
  for (const el of allInteractive()) {
    const label = labelOf(el); if (!label) continue;
    const id = idOf(el);
    const op = el.getAttribute('data-op') ?? ''; // the developer-chosen name is a strong hint too (billing-annual)
    const s = Math.max(score(query, label), score(query, `${label} ${op}`)) * 2;
    if (s < 1) continue;
    const prev = out.get(id);
    const vis = isVisible(el);
    const m: Match = { id, label: label.slice(0, 60), route: el.closest('[data-route]')?.getAttribute('data-route') || route, role: roleOf(el), hidden: !vis || undefined, danger: isDanger(el) || undefined, where: prev?.where, score: +(Math.max(prev?.score ?? 0, s) + (vis ? 0.5 : 0)).toFixed(2) };
    out.set(id, m);
  }
  for (const r of state.manifest.routes) {
    const s = score(query, `${r.title} ${r.route.replace(/[#/]/g, ' ')}`);
    if (s >= 1) out.set(`route:${r.route}`, { id: r.route, label: `Page: ${r.title}`, route: r.route, role: 'page', score: +(s - 0.5).toFixed(2) });
  }
  return [...out.values()].sort((a, b) => b.score - a.score).slice(0, 5);
}

/** Views (pages, tabs, accordions, dialogs…) matching a query, best first. */
export function searchViews(query: string, limit = 3): { id: string; kind: ViewKind; title: string; route: string; path: string[]; summary?: string; desc?: string }[] {
  return allViews()
    .map((v) => ({ v, s: Math.max(score(query, v.title) * 1.5, score(query, `${v.title} ${v.summary ?? ''} ${v.id.replace(/[/-]/g, ' ')}`), intentScore(query, v)) }))
    .filter((x) => x.s >= 1.5)
    .sort((a, b) => b.s - a.s)
    .slice(0, limit)
    .map(({ v }) => ({ id: v.id, kind: v.kind, title: v.title, route: v.route, path: v.path, ...(v.summary ? { summary: v.summary } : {}), ...(v.desc ? { desc: v.desc } : {}) }));
}
