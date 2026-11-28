import type { ActAction, View } from './types';
import { state, sleep, clean } from './state';
import { snapshot, labelOf, idOf, mainRoot, currentRoute, isVisible } from './dom/snapshot';
import { resolve, resolveRegion, search, searchViews, controlById, matchEvidence, compatible } from './dom/resolve';
import { findView, topViews, childViews, controlsOfView, viewOfControl } from './dom/views';
import { reveal, navigate, samePath, revealMissing } from './dom/reveal';
import * as session from './session';
import { act as doAct } from './dom/act';
import { spotlight, confirmChip, dismissChip } from './dom/spotlight';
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
  for (const id of view.path ?? []) {
    const o = resolve(id);
    if (!o) break;
    if (!isVisible(o)) await reveal(o);
    const open = o.getAttribute('aria-expanded') === 'true' || o.getAttribute('aria-selected') === 'true';
    if (!open) { o.scrollIntoView({ block: 'center', behavior: 'instant' as ScrollBehavior }); (o as HTMLElement).click(); await sleep(220); }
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
async function actCore({ target, action, value, confirmed }: Step, pace = 600, remaining?: Step[]): Promise<string> {
  const c = controlById(target);
  if (c?.recipe?.length && action === 'click') return tools.run_recipe({ id: c.id, confirmed });
  let el = resolve(target, action);
  const opened: string[] = [];
  if (!el) {
    const route = onOtherPage(target);
    if (route) {
      const stayed = await navigate(route, { remaining: remaining ?? [{ target, action, value }] });
      if (!stayed || session.navigatingTo()) return navigatedOut(route);
      el = resolve(target, action); // SPA route change: the target may exist now
    }
  }
  if (!el || !compatible(el, action)) {
    // Not in the DOM (conditionally rendered), or only an element the action can't work on matched: replay the manifest
    // view path to open a compatible one. An incompatible best match stays the fallback.
    const m = await revealMissing(target, action, !!el);
    if (m && (!el || compatible(m.el, action))) { el = m.el; opened.push(...m.opened); }
    else if (!el) return notFound(target);
  }
  opened.push(...(await reveal(el)));
  if (session.navigatingTo()) return navigatedOut(session.navigatingTo());
  if (action !== 'highlight' && !isVisible(el)) {
    // ARIA reveal didn't work: replay the recorded opener path of the control's view.
    const ctl = c ?? controlById(el.getAttribute('data-op') ?? '');
    const view = ctl && viewOfControl(ctl.id);
    if (view?.path.length) {
      opened.push(...(await replayPath(view)));
      el = resolve(target, action) ?? el;
    }
  }
  const label = labelOf(el);
  if (action !== 'highlight') {
    const blocked = await guarded(el, label);
    if (blocked) return blocked;
  }
  spotlight(el, `${VERB[action] ?? 'Using'} **${label}**${value ? ` → ${value}` : ''}`, 2400);
  await sleep(pace);
  try {
    const res = await doAct(el, action, value ?? '');
    return out({ ok: true, ...(opened.length ? { opened } : {}), ...res });
  } catch (e) {
    return out({ ok: false, error: (e as Error).message });
  }
}

export const tools = {
  async get_page() {
    return out(snapshot());
  },

  async find({ query }: { query: string }) {
    const matches = search(query ?? '');
    if (matches[0]) {
      const el = resolve(matches[0].id);
      if (el && isVisible(el)) spotlight(el, `Found **${labelOf(el)}**`, 1500);
    }
    const views = searchViews(query ?? '');
    return out(views.length ? { matches, views } : { matches });
  },

  async go_to({ route }: { route: string }) {
    const v = findView(clean(route));
    if (v && v.kind !== 'page') {
      await replayPath(v);
      return out({ ok: true, view: v.id, ...snapshot({ limit: 30, includeHidden: false }) });
    }
    const r = resolveRoute(route);
    const ok = await navigate(r);
    if (!ok) return navigatedOut(r);
    return out({ ok: currentRoute() === r || !r.startsWith('#'), ...snapshot({ limit: 30, includeHidden: false }) });
  },

  async act(p: Step) {
    return actCore(p);
  },

  /** Batch: run several act steps in one tool call (no LLM round-trip between them). Stops at the first confirmation or failure. */
  async do_steps({ steps }: { steps: string | Step[] }) {
    let list: Step[];
    try { list = typeof steps === 'string' ? JSON.parse(steps) : (steps as unknown as Step[]); if (!Array.isArray(list)) throw new Error('not an array'); }
    catch (e) { return out({ ok: false, error: `steps must be a JSON array of {target, action, value?}: ${(e as Error).message}` }); }
    const done: { target: string; action: string; result: string }[] = [];
    for (let i = 0; i < list.length; i++) {
      const st = list[i];
      if (!st?.target || !st.action) return out({ ok: false, done, failed: { index: i, error: 'step needs target and action' }, remaining: list.slice(i + 1) });
      let r: any;
      try { r = JSON.parse(await actCore(st, i === 0 ? 300 : 150, list.slice(i))); } catch (e) { r = { ok: false, error: (e as Error).message }; }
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

  async read({ target }: { target?: string } = {}) {
    let el: Element | null = target ? resolveRegion(target) : mainRoot();
    if (!el) return notFound(target!);
    await reveal(el);
    // If the resolved element is a small control, read its nearest container.
    if (clean((el as HTMLElement).innerText).length < 20 && el.parentElement) el = el.closest('section, [role=tabpanel], [role=region], [role=dialog], fieldset, table, ul, ol') || el;
    spotlight(el, `Reading **${clean(labelOf(el)).slice(0, 40) || 'this section'}**`, 2000);
    const text = clean((el as HTMLElement).innerText ?? el.textContent).slice(0, 2000);
    return out({ text });
  },

  async run_recipe({ id, confirmed }: { id: string; confirmed?: boolean }) {
    void confirmed;
    const c = controlById(id);
    if (!c?.recipe?.length) return out({ ok: false, error: `No recipe "${id}"` });
    const log: string[] = [];
    for (const step of c.recipe) {
      if (step.action === 'goto') { await navigate(step.value || step.target || ''); log.push(`goto ${step.value || step.target}`); continue; }
      if (step.action === 'wait') { await sleep(step.ms ?? 400); continue; }
      const el = resolve(step.target ?? '');
      if (!el) return out({ ok: false, log, error: `step target not found: ${step.target}` });
      await reveal(el);
      const blocked = await guarded(el, labelOf(el));
      if (blocked) return blocked;
      spotlight(el, `${VERB[step.action]} **${labelOf(el)}**`, 1500);
      await sleep(400);
      log.push((await doAct(el, step.action, step.value)).result);
    }
    return out({ ok: true, log });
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
      hooks.onToolEnd(name, res, params, ms);
      return res;
    };
  }
  return wrapped;
}
