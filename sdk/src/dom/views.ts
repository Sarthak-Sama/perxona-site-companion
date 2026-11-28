// Site graph access (CONTRACT §7). v2 manifests carry `views`; v1 manifests get pseudo-views derived from routes + revealPath.
import type { LoadedManifest, ManifestControl, View } from '../types';
import { state } from '../state';

const slug = (x: string) => x.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const routeSlug = (r: string) => slug(r) || 'home';
const GLOBAL = '*';

type Graph = { views: View[]; controlView: Map<string, string>; derived: boolean };
let cache: { m: LoadedManifest; g: Graph } | null = null;

function derive(m: LoadedManifest): Graph {
  const views = new Map<string, View>();
  const controlView = new Map<string, string>();
  const page = (route: string, title: string): View => {
    const id = route === GLOBAL ? 'site-wide' : routeSlug(route);
    if (!views.has(id)) views.set(id, { id, kind: 'page', route, title, path: [] });
    return views.get(id)!;
  };
  for (const r of m.routes) page(r.route, r.title);
  const opener = (route: string, label: string, depth: number): ManifestControl | undefined =>
    m.controls.find((x) => (x.route === route || x.route === GLOBAL) && x.label === label && (x.revealPath?.length ?? 0) === depth);
  for (const c of m.controls) {
    let parent = page(c.route, c.route === GLOBAL ? 'Site-wide (header, menus)' : c.route);
    const path: string[] = [];
    (c.revealPath ?? []).forEach((label, i) => {
      const o = opener(c.route, label, i);
      if (o) path.push(o.id);
      const id = `${parent.id}/${slug(label)}`;
      if (!views.has(id)) views.set(id, { id, kind: 'section', route: c.route, title: label, parent: parent.id, path: [...path] });
      parent = views.get(id)!;
    });
    controlView.set(c.id, parent.id);
  }
  return { views: [...views.values()], controlView, derived: true };
}

export function graph(): Graph {
  const m = state.manifest as LoadedManifest;
  if (cache?.m === m) return cache.g;
  let g: Graph;
  if (m.views?.length) {
    const controlView = new Map<string, string>();
    for (const c of m.controls as (ManifestControl & { view?: string })[]) if (c.view) controlView.set(c.id, c.view);
    g = { views: m.views, controlView, derived: false };
  } else g = derive(m);
  cache = { m, g };
  return g;
}

export const isV2 = () => !!(state.manifest as LoadedManifest).views?.length;
export const allViews = () => graph().views;
export const viewById = (id: string) => graph().views.find((v) => v.id === id);
export const viewOfControl = (controlId: string) => { const id = graph().controlView.get(controlId); return id ? viewById(id) : undefined; };
export const childViews = (id: string) => graph().views.filter((v) => v.parent === id);
export const topViews = () => { const r = graph().views.filter((v) => !v.parent); return [...r.filter((v) => v.route !== GLOBAL), ...r.filter((v) => v.route === GLOBAL)]; };
export const controlsOfView = (id: string) => { const g = graph(); return state.manifest.controls.filter((c) => g.controlView.get(c.id) === id); };

/** Lookup by id, route, or exact/loose title. */
export function findView(q: string): View | undefined {
  const t = q.trim().toLowerCase();
  if (!t) return undefined;
  const vs = allViews();
  return vs.find((v) => v.id.toLowerCase() === t) || vs.find((v) => v.kind === 'page' && v.route.toLowerCase() === t)
    || vs.find((v) => v.title.toLowerCase() === t) || vs.find((v) => v.id.toLowerCase().endsWith('/' + t));
}

/**
 * Indented outline of the view tree for the prompt (deterministic: manifest order). Titles only at first, degrading depth,
 * then truncating, to fit `budget` chars. If the titles fit with room to spare, each view's short `desc` (enrichment) is added
 * after its title, dropping desc from the deepest levels first until the whole outline fits.
 */
export function viewOutline(budget = 4096): string {
  const vs = allViews();
  const kids = new Map<string, View[]>();
  for (const v of vs) if (v.parent) (kids.get(v.parent) ?? kids.set(v.parent, []).get(v.parent)!).push(v);
  const render = (maxDepth: number, descDepth = -1) => {
    const lines: string[] = [];
    const walk = (v: View, d: number) => {
      const desc = d <= descDepth && v.desc ? ` — ${v.desc.replace(/\s+/g, ' ').trim()}` : '';
      lines.push(`${'  '.repeat(d)}- ${v.title}${v.kind === 'page' ? ` (${v.route})` : ` [${v.kind}]`}${desc}`);
      if (d < maxDepth) for (const c of kids.get(v.id) ?? []) walk(c, d + 1);
    };
    for (const r of vs.filter((v) => !v.parent)) walk(r, 0);
    return lines.join('\n');
  };
  let s = '';
  for (let d = 6; d >= 0; d--) {
    s = render(d);
    if (s.length > budget) continue;
    if (vs.some((v) => v.desc)) for (let dd = d; dd >= 0; dd--) { const withDesc = render(d, dd); if (withDesc.length <= budget) return withDesc; }
    return s;
  }
  return s.slice(0, budget).replace(/\n[^\n]*$/, '') + '\n- …';
}
