import type { ActAction, View } from './types';
import { state, sleep, clean } from './state';
import { snapshot, labelOf, idOf, roleOf, mainRoot, currentRoute, isVisible } from './dom/snapshot';
import { resolve, resolveRegion, search, searchViews, controlById, matchEvidence, compatible } from './dom/resolve';
import { findView, topViews, childViews, controlsOfView, viewOfControl } from './dom/views';
import { reveal, navigate, samePath, revealMissing, waitUntilVisible } from './dom/reveal';
import * as session from './session';
import { act as doAct } from './dom/act';
import { spotlight, confirmChip, dismissChip, pulseAction } from './dom/spotlight';
import * as tel from './telemetry';
import { isDanger, hasFreshYes, requestConfirmation, consumeYes, noteUserYes, noteUserNo } from './dom/guard';

export const hooks = {
  onToolStart: (_name: string, _params: unknown) => {},
  onToolEnd: (_name: string, _result: string, _params?: unknown, _ms?: number) => {},
  /** The visitor clicked Confirm on the chip: tell the agent. */
  onChipConfirm: (_label: string) => {},
};

const out = (o: unknown) => JSON.stringify(o);
const VERB: Record<string, string> = { click: 'Clicking', toggle: 'Toggling', fill: 'Typing into', select: 'Choosing', highlight: 'Here is' };
const reduceMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const scrollCenter = (el: Element) => el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: reduceMotion() ? 'auto' : 'smooth' });

export type ToolPhase = 'start' | 'done' | 'error' | 'confirm';
let toolSeq = 0;
const nextToolId = (tool: string) => `${tool}_${++toolSeq}`;

function emitTool(
  id: string,
  phase: ToolPhase,
  tool: string,
  summary: string,
  extra?: { params?: unknown; ms?: number; res?: string },
) {
  window.dispatchEvent(new CustomEvent('pxo:tool', {
    detail: {
      id,
      phase,
      tool,
      summary,
      // Backwards-compatible fields for existing E2E observers
      name: tool,
      params: extra?.params,
      ms: extra?.ms ?? 0,
      res: extra?.res ?? '',
    },
  }));
}

function cleanLabel(raw: string): string {
  // Demo sidebar links prefix an aria-hidden initial ("AAppearance" / "A Appearance" -> "Appearance")
  return clean(raw).replace(/^([A-Z])\s?\1(?=[a-z])/, '$1');
}

function prettySlug(s: string): string {
  const base = s.replace(/^#?\/?/, '').split('/').filter(Boolean).pop() || s;
  const words = clean(base.replace(/[-_]+/g, ' '));
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : s;
}

function humanTarget(target: string, el?: Element | null): string {
  const c = controlById(target);
  const raw = (el && labelOf(el)) || c?.label || findView(target)?.title || '';
  const lbl = cleanLabel(raw);
  if (lbl) return lbl.slice(0, 40);
  return prettySlug(target).slice(0, 40);
}

function routeTitle(route: string): string {
  const r = clean(route);
  const v = findView(r);
  if (v?.title) return cleanLabel(v.title);
  const resolved = resolveRoute(r);
  const mr = state.manifest.routes.find((x) => x.route === resolved);
  if (mr?.title) return cleanLabel(mr.title);
  return prettySlug(r);
}

function isOpenerEl(el: Element): boolean {
  const role = roleOf(el);
  return role === 'tab' || role === 'link' || el.hasAttribute('aria-expanded') || el.hasAttribute('aria-controls') || el.hasAttribute('data-target');
}

function actSummary(phase: ToolPhase, action: ActAction, label: string, el?: Element | null, value?: string, stateStr?: string): string {
  if (phase === 'confirm') return `Confirm: ${label}`;
  if (phase === 'error') return `Failed: ${label}`;
  const opener = el ? isOpenerEl(el) : false;
  if (phase === 'start') {
    if (action === 'toggle') return `Toggling ${label}`;
    if (action === 'fill') return `Typing in ${label}`;
    if (action === 'select') return value ? `Selecting ${clean(value).slice(0, 28)}` : `Selecting ${label}`;
    if (action === 'highlight') return `Locating ${label}`;
    return opener ? `Opening ${label}` : `Clicking ${label}`;
  }
  if (action === 'toggle') return stateStr ? `${label} → ${stateStr}` : `Toggled ${label}`;
  if (action === 'fill') return `Filled ${label}`;
  if (action === 'select') return `Selected ${value ? clean(value).slice(0, 28) : label}`;
  if (action === 'highlight') return `Located ${label}`;
  return opener ? `Opened ${label}` : `Clicked ${label}`;
}

function notFound(target: string) {
  return out({ ok: false, error: `No element matches "${target}".`, suggestions: search(target).map(({ id, label, where }) => ({ id, label, where })) });
}

function resolveRoute(route: string): string {
  const r = clean(route);
  if (r.startsWith('#') || r.startsWith('/')) return r;
  const hit = search(r).find((m) => m.role === 'page');
  if (hit) return hit.route;
  if (state.manifest.routes.some((x) => x.route === `#/${r}`)) return `#/${r}`;
  return `#/${r.replace(/^#?\/?/, '')}`;
}

let chipSeq = 0;
async function guarded(el: Element, label: string): Promise<string | null> {
  if (!isDanger(el)) return null;
  const key = idOf(el);
  if (hasFreshYes(key)) { consumeYes(); dismissChip(); return null; }
  requestConfirmation(key);
  tel.log('confirm', { state: 'requested', label });
  const seq = ++chipSeq;
  confirmChip(el, label).then((yes) => {
    if (seq !== chipSeq) return; // a newer request replaced this chip: don't clobber its pending state
    if (yes) { noteUserYes(); hooks.onChipConfirm(label); } else { noteUserNo(); tel.log('confirm', { state: 'no', via: 'chip' }); }
  });
  return out({ status: 'NEEDS_CONFIRMATION', label, message: `"${label}" is destructive. Ask the user to confirm out loud, then call act again with confirmed=true after they say yes.` });
}

/** Re-open a view the way a user would: go to its route, then click each opener (skipping ones already open). */
async function replayPath(view: View): Promise<string[]> {
  const log: string[] = [];
  if (view.route && view.route !== '*' && view.route !== currentRoute()) {
    if (!(await navigate(view.route))) return log;
    log.push(`page ${view.route}`);
  }
  for (let i = 0; i < (view.path ?? []).length; i++) {
    const id = view.path[i];
    const o = resolve(id);
    if (!o) break;
    if (!isVisible(o)) await reveal(o);
    const open = o.getAttribute('aria-expanded') === 'true' || o.getAttribute('aria-selected') === 'true';
    if (!open) {
      const ctlId = o.getAttribute('aria-controls') || o.getAttribute('data-target')?.replace(/^#/, '');
      const nextId = view.path[i + 1];
      let mutated = false;
      const obs = typeof MutationObserver !== 'undefined' && document.body
        ? new MutationObserver(() => { mutated = true; })
        : null;
      obs?.observe(document.body, { childList: true, subtree: true, attributes: true });
      o.scrollIntoView({ block: 'center', behavior: 'instant' as ScrollBehavior });
      (o as HTMLElement).click();
      pulseAction(o, 'reveal');
      await waitUntilVisible(() => {
        if (nextId) { const nx = resolve(nextId); return !!nx && isVisible(nx); }
        if (ctlId) { const p = document.getElementById(ctlId); return !!p && isVisible(p); }
        return mutated || o.getAttribute('aria-expanded') === 'true' || o.getAttribute('aria-selected') === 'true';
      }, 320);
      obs?.disconnect();
    }
    log.push(labelOf(o) || id);
  }
  return log;
}

const briefView = (v: View) => ({ id: v.id, kind: v.kind, title: v.title, ...(v.desc ? { desc: v.desc } : {}), ...(v.summary ? { summary: v.summary } : {}) });

type Step = { target: string; action: ActAction; value?: string; confirmed?: boolean };

/** A manifest control that lives on another full page (path route): where to navigate to reach it. */
function onOtherPage(target: string): string | null {
  const best = search(target)[0];
  const c = controlById(target) ?? (best && best.score >= 1.5 && matchEvidence(target, `${best.label} ${best.id}`) ? controlById(best.id) : undefined);
  return c && c.route.startsWith('/') && !samePath(c.route) ? c.route : null;
}

const navigatedOut = (route: string) => out({ ok: true, navigated: route, note: 'full page navigation started' });

/** `remaining`: steps not done yet, handed back to the model by the next page (multi-page sites). */
async function actCore(step: Step, pace = 220, remaining?: Step[]): Promise<string> {
  const { target, action, value, confirmed } = step;
  const c = controlById(target);
  if (c?.recipe?.length && action === 'click') return tools.run_recipe({ id: c.id, confirmed });

  const eid = nextToolId('act');
  const t0 = performance.now();
  const initialLabel = humanTarget(target);
  emitTool(eid, 'start', 'act', actSummary('start', action, initialLabel, null, value), { params: step });
  const finish = (phase: ToolPhase, summary: string, res: string) => {
    emitTool(eid, phase, 'act', summary, { params: step, ms: Math.round(performance.now() - t0), res });
    return res;
  };

  let el = resolve(target, action);
  const opened: string[] = [];
  if (!el) {
    const route = onOtherPage(target);
    if (route) {
      const stayed = await navigate(route, { remaining: remaining ?? [{ target, action, value }] });
      if (!stayed || session.navigatingTo()) return finish('done', `Navigating to ${routeTitle(route)}`, navigatedOut(route));
      el = resolve(target, action); // SPA route change: the target may exist now
    }
  }
  if (!el || !compatible(el, action)) {
    const m = await revealMissing(target, action, !!el);
    if (m && (!el || compatible(m.el, action))) { el = m.el; opened.push(...m.opened); }
    else if (!el) {
      const res = notFound(target);
      return finish('error', actSummary('error', action, initialLabel), res);
    }
  }
  opened.push(...(await reveal(el)));
  if (session.navigatingTo()) {
    const nav = session.navigatingTo();
    return finish('done', `Navigating to ${routeTitle(nav)}`, navigatedOut(nav));
  }
  if (action !== 'highlight' && !isVisible(el)) {
    const ctl = c ?? controlById(el.getAttribute('data-op') ?? '');
    const view = ctl && viewOfControl(ctl.id);
    if (view?.path.length) {
      opened.push(...(await replayPath(view)));
      el = resolve(target, action) ?? el;
    }
  }
  const label = cleanLabel(labelOf(el)) || initialLabel;
  if (action !== 'highlight') {
    const blocked = await guarded(el, label);
    if (blocked) return finish('confirm', actSummary('confirm', action, label, el, value), blocked);
  }
  scrollCenter(el);
  const danger = isDanger(el);
  spotlight(el, `${VERB[action] ?? 'Using'} **${label}**${value ? ` → ${value}` : ''}`, 2400, action === 'highlight' ? 'locate' : danger ? 'danger' : 'act');
  await sleep(pace);
  try {
    pulseAction(el, action === 'highlight' ? 'reveal' : danger ? 'danger' : 'act');
    const res = await doAct(el, action, value ?? '');
    const json = out({ ok: true, ...(opened.length ? { opened } : {}), ...res });
    return finish('done', actSummary('done', action, label, el, value, res.state), json);
  } catch (e) {
    const json = out({ ok: false, error: (e as Error).message });
    return finish('error', actSummary('error', action, label, el, value), json);
  }
}

export const tools = {
  async get_page() {
    return out(snapshot());
  },

  async find(params: { query: string }) {
    const query = params?.query ?? '';
    const q = clean(query);
    const eid = nextToolId('find');
    const t0 = performance.now();
    emitTool(eid, 'start', 'find', q ? `Searching "${q}"` : 'Searching page', { params });
    const matches = search(query);
    if (matches[0]) {
      const el = resolve(matches[0].id);
      if (el && isVisible(el)) spotlight(el, `Found **${cleanLabel(labelOf(el)) || matches[0].label}**`, 1500, 'locate');
    }
    const views = searchViews(query);
    const res = out(views.length ? { matches, views } : { matches });
    const hitName = matches[0] ? cleanLabel(matches[0].label) : views[0]?.title;
    const summary = hitName ? `Found ${hitName}` : q ? `No match for "${q}"` : 'Search complete';
    emitTool(eid, 'done', 'find', summary, { params, ms: Math.round(performance.now() - t0), res });
    return res;
  },

  async go_to(params: { route: string }) {
    const route = params?.route ?? '';
    const eid = nextToolId('go_to');
    const t0 = performance.now();
    const title = routeTitle(route);
    emitTool(eid, 'start', 'go_to', `Navigating to ${title}`, { params });
    const v = findView(clean(route));
    if (v && v.kind !== 'page') {
      await replayPath(v);
      const res = out({ ok: true, view: v.id, ...snapshot({ limit: 30, includeHidden: false }) });
      emitTool(eid, 'done', 'go_to', `Opened ${cleanLabel(v.title) || title}`, { params, ms: Math.round(performance.now() - t0), res });
      return res;
    }
    const r = resolveRoute(route);
    const ok = await navigate(r);
    if (!ok) {
      const res = navigatedOut(r);
      emitTool(eid, 'done', 'go_to', `Navigating to ${title}`, { params, ms: Math.round(performance.now() - t0), res });
      return res;
    }
    const landed = currentRoute() === r || !r.startsWith('#');
    const res = out({ ok: landed, ...snapshot({ limit: 30, includeHidden: false }) });
    emitTool(eid, landed ? 'done' : 'error', 'go_to', landed ? `Opened ${title}` : `Could not open ${title}`, { params, ms: Math.round(performance.now() - t0), res });
    return res;
  },

  async act(p: Step) {
    return actCore(p, 220);
  },

  /** Batch: run several act steps in one tool call (no LLM round-trip between them). Stops at the first confirmation or failure. */
  async do_steps({ steps }: { steps: string | Step[] }) {
    let list: Step[];
    try { list = typeof steps === 'string' ? JSON.parse(steps) : (steps as unknown as Step[]); if (!Array.isArray(list)) throw new Error('not an array'); }
    catch (e) {
      const errRes = out({ ok: false, error: `steps must be a JSON array of {target, action, value?}: ${(e as Error).message}` });
      emitTool(nextToolId('do_steps'), 'error', 'do_steps', 'Invalid step list', { params: { steps }, res: errRes });
      return errRes;
    }
    const done: { target: string; action: string; result: string }[] = [];
    for (let i = 0; i < list.length; i++) {
      const st = list[i];
      if (!st?.target || !st.action) {
        const res = out({ ok: false, done, failed: { index: i, error: 'step needs target and action' }, remaining: list.slice(i + 1) });
        emitTool(nextToolId('do_steps'), 'error', 'do_steps', 'Incomplete step', { params: st, res });
        return res;
      }
      let r: any;
      try { r = JSON.parse(await actCore(st, i === 0 ? 140 : 90, list.slice(i))); } catch (e) { r = { ok: false, error: (e as Error).message }; }
      if (r.navigated) return out({ ok: true, navigated: r.navigated, done, remaining: list.slice(i) }); // page unloads; the next page hands this back
      if (r.status === 'NEEDS_CONFIRMATION') {
        return out({ status: 'NEEDS_CONFIRMATION', done, pending: { index: i, label: r.label }, remaining: list.slice(i),
          message: `Step ${i + 1} ("${r.label}") is destructive. Ask the user to confirm out loud; after they say yes call do_steps again with "remaining" as steps (the first step then goes through).` });
      }
      if (r.ok === false) return out({ ok: false, done, failed: { index: i, target: st.target, error: r.error, ...(r.suggestions ? { suggestions: r.suggestions } : {}) }, remaining: list.slice(i + 1) });
      done.push({ target: st.target, action: st.action, result: r.result ?? 'ok' });
    }
    return out({ ok: true, done });
  },

  async site_map({ view }: { view?: string } = {}) {
    const v = clean(view) ? findView(view!) : undefined;
    if (clean(view) && !v) return out({ ok: false, error: `No view "${view}".`, suggestions: searchViews(view!).map(briefView) });
    if (!v) return out({ view: null, children: topViews().map(briefView), controls: [] });
    const controls = controlsOfView(v.id).filter((c) => c.role !== 'link' || !/^close-/.test(c.id)).slice(0, 40)
      .map((c) => ({ id: c.id, label: c.label, role: c.role, ...(c.danger ? { danger: true } : {}) }));
    return out({ view: v.id, kind: v.kind, title: v.title, route: v.route, children: childViews(v.id).map(briefView), controls });
  },

  async read(params: { target?: string } = {}) {
    const target = params?.target;
    const eid = nextToolId('read');
    const t0 = performance.now();
    const targetLbl = target ? humanTarget(target) : 'page';
    emitTool(eid, 'start', 'read', `Reading ${targetLbl}`, { params });
    let el: Element | null = target ? resolveRegion(target) : mainRoot();
    if (!el) {
      const res = notFound(target!);
      emitTool(eid, 'error', 'read', `Not found: ${targetLbl}`, { params, ms: Math.round(performance.now() - t0), res });
      return res;
    }
    await reveal(el);
    if (clean((el as HTMLElement).innerText).length < 20 && el.parentElement) el = el.closest('section, [role=tabpanel], [role=region], [role=dialog], fieldset, table, ul, ol') || el;
    scrollCenter(el);
    const capLbl = cleanLabel(labelOf(el)).slice(0, 40) || targetLbl || 'this section';
    spotlight(el, `Reading **${capLbl}**`, 2000, 'read');
    const text = clean((el as HTMLElement).innerText ?? el.textContent).slice(0, 2000);
    const res = out({ text });
    emitTool(eid, 'done', 'read', `Read ${capLbl}`, { params, ms: Math.round(performance.now() - t0), res });
    return res;
  },

  async run_recipe(params: { id: string; confirmed?: boolean }) {
    const { id, confirmed } = params;
    void confirmed;
    const eid = nextToolId('run_recipe');
    const t0 = performance.now();
    const recipeLbl = humanTarget(id);
    emitTool(eid, 'start', 'run_recipe', `Running ${recipeLbl}`, { params });
    const c = controlById(id);
    if (!c?.recipe?.length) {
      const res = out({ ok: false, error: `No recipe "${id}"` });
      emitTool(eid, 'error', 'run_recipe', `No recipe: ${recipeLbl}`, { params, ms: Math.round(performance.now() - t0), res });
      return res;
    }
    const log: string[] = [];
    for (const step of c.recipe) {
      if (step.action === 'goto') { await navigate(step.value || step.target || ''); log.push(`goto ${step.value || step.target}`); continue; }
      if (step.action === 'wait') { await sleep(step.ms ?? 250); continue; }
      const el = resolve(step.target ?? '');
      if (!el) {
        const res = out({ ok: false, log, error: `step target not found: ${step.target}` });
        emitTool(eid, 'error', 'run_recipe', `Missing step in ${recipeLbl}`, { params, ms: Math.round(performance.now() - t0), res });
        return res;
      }
      await reveal(el);
      const lbl = cleanLabel(labelOf(el));
      const blocked = await guarded(el, lbl);
      if (blocked) {
        emitTool(eid, 'confirm', 'run_recipe', `Confirm: ${lbl}`, { params, ms: Math.round(performance.now() - t0), res: blocked });
        return blocked;
      }
      scrollCenter(el);
      const danger = isDanger(el);
      spotlight(el, `${VERB[step.action] ?? 'Using'} **${lbl}**`, 1500, danger ? 'danger' : 'act');
      await sleep(160);
      pulseAction(el, danger ? 'danger' : 'act');
      log.push((await doAct(el, step.action, step.value)).result);
    }
    const res = out({ ok: true, log });
    emitTool(eid, 'done', 'run_recipe', `Completed ${recipeLbl}`, { params, ms: Math.round(performance.now() - t0), res });
    return res;
  },
};

export type ToolName = keyof typeof tools;

/** Wrap tools so every call is logged, timed and never throws into the SDK. */
export function clientTools(): Record<string, (p: any) => Promise<string>> {
  const wrapped: Record<string, (p: any) => Promise<string>> = {};
  for (const [name, fn] of Object.entries(tools)) {
    wrapped[name] = async (params: any) => {
      hooks.onToolStart(name, params);
      const t0 = performance.now();
      let res: string;
      try { res = await (fn as (p: any) => Promise<string>)(params ?? {}); }
      catch (e) { res = out({ ok: false, error: (e as Error).message }); }
      const ms = Math.round(performance.now() - t0);
      state.log(`[tool] ${name}`, params, `${ms}ms`, res.slice(0, 300));
      if (name === 'get_page' || name === 'site_map') {
        let ok = true;
        try { const p = JSON.parse(res); if (p?.ok === false || p?.error) ok = false; } catch {}
        emitTool(nextToolId(name), ok ? 'done' : 'error', name, name === 'site_map' ? 'Checked site map' : 'Scanned page', { params, ms, res });
      }
      hooks.onToolEnd(name, res, params, ms);
      return res;
    };
  }
  return wrapped;
}
