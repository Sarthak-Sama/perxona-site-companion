import type { ActAction } from './types';
import { state, sleep, clean } from './state';
import { snapshot, labelOf, idOf, mainRoot, currentRoute, isVisible } from './dom/snapshot';
import { resolve, resolveRegion, search, controlById } from './dom/resolve';
import { reveal, navigate } from './dom/reveal';
import { act as doAct } from './dom/act';
import { spotlight, confirmChip, dismissChip } from './dom/spotlight';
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
  const seq = ++chipSeq;
  confirmChip(el, label).then((yes) => {
    if (seq !== chipSeq) return; // a newer request replaced this chip: don't clobber its pending state
    if (yes) { noteUserYes(); hooks.onChipConfirm(label); } else noteUserNo();
  });
  return out({ status: 'NEEDS_CONFIRMATION', label, message: `"${label}" is destructive. Ask the user to confirm out loud, then call act again with confirmed=true after they say yes.` });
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
    return out({ matches });
  },

  async go_to({ route }: { route: string }) {
    const r = resolveRoute(route);
    const ok = await navigate(r);
    if (!ok) return out({ ok: true, note: 'full page navigation started' });
    return out({ ok: currentRoute() === r || !r.startsWith('#'), ...snapshot({ limit: 30, includeHidden: false }) });
  },

  async act({ target, action, value, confirmed }: { target: string; action: ActAction; value?: string; confirmed?: boolean }) {
    const c = controlById(target);
    if (c?.recipe?.length && action === 'click') return tools.run_recipe({ id: c.id, confirmed });
    const el = resolve(target);
    if (!el) return notFound(target);
    const opened = await reveal(el);
    const label = labelOf(el);
    if (action !== 'highlight') {
      const blocked = await guarded(el, label);
      if (blocked) return blocked;
    }
    spotlight(el, `${VERB[action] ?? 'Using'} **${label}**${value ? ` → ${value}` : ''}`, 2400);
    await sleep(600);
    try {
      const res = await doAct(el, action, value ?? '');
      return out({ ok: true, ...(opened.length ? { opened } : {}), ...res });
    } catch (e) {
      return out({ ok: false, error: (e as Error).message });
    }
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
