// Local manifest-powered fallback executor: runs REAL clientTools when POST /api/agent is unavailable
// (5xx / 404 / network error), powering spotlight reticles, tethers, live feed, and Supreme Decree confirmation offline.
import type { ActAction, LoadedManifest } from '../types';
import { clean, state } from '../state';
import { YES_RE, NO_RE } from '../dom/guard';
import { resolve } from '../dom/resolve';

export type ToolCaller = Record<string, (p: any, signal?: AbortSignal) => Promise<string>>;

type PendingConfirm = {
  target: string;
  action: ActAction;
  value?: string;
  label: string;
};

let pending: PendingConfirm | null = null;

export function resetLocalFallback() {
  pending = null;
}

export function hasLocalPending() {
  return !!pending;
}

function parse(raw: string): any {
  try { return JSON.parse(raw); } catch { return {}; }
}

function hasControl(id: string): boolean {
  return state.manifest.controls.some((c) => c.id === id) || !!document.querySelector(`[data-op="${CSS.escape(id)}"]`);
}

function summarizeRead(raw: string, fallback = 'Done.'): string {
  const txt = clean(raw).replace(/×/g, ' ').trim();
  if (!txt) return fallback;
  const words = txt.split(/\s+/).slice(0, 22).join(' ');
  return words.length < txt.length ? `${words}…` : words;
}

function maybeConfirm(res: any, step: { target: string; action: ActAction; value?: string }): string | null {
  if (res?.status !== 'NEEDS_CONFIRMATION') return null;
  const label = clean(res.label || res.pending?.label || step.target);
  pending = { target: step.target, action: step.action, value: step.value, label };
  return `That will ${label.toLowerCase()}. Click Confirm or say yes to proceed.`;
}

export async function runLocalFallback(text: string, ct: ToolCaller, signal?: AbortSignal): Promise<string> {
  const t = clean(text);
  if (!t) return 'Tell me what you want to do on this page.';

  // 1. Handle answer to a pending destructive decree confirmation
  if (pending) {
    if (YES_RE.test(t) && !NO_RE.test(t)) {
      const p = pending;
      pending = null;
      const res = parse(await ct.act({ target: p.target, action: p.action, value: p.value, confirmed: true }, signal));
      if (res.status === 'NEEDS_CONFIRMATION') {
        pending = p;
        return `Please click Confirm or press Enter to ${p.label.toLowerCase()}.`;
      }
      if (res.ok === false) return res.error || `Could not complete ${p.label}.`;
      return `Done — ${res.result || p.label}.`;
    }
    if (NO_RE.test(t)) {
      pending = null;
      return 'Cancelled — nothing was changed.';
    }
    pending = null;
  }

  // 2. Dark / light mode
  if (/\b(dark|light|night)\s*(mode|theme|scheme)?\b|\bswitch\s+theme\b/i.test(t)) {
    const f = parse(await ct.find({ query: 'dark mode' }, signal));
    const sw = f.matches?.find((m: any) => m.id === 'theme-dark-mode')
      || f.matches?.find((m: any) => m.role === 'switch')
      || (hasControl('theme-dark-mode') ? { id: 'theme-dark-mode', label: 'Dark mode' } : null);
    if (sw) {
      const wantLight = /\blight\b|\bturn\s+off\b|\bdisable\b/i.test(t);
      const wantDark = /\bdark\b|\bnight\b|\bturn\s+on\b|\benable\b/i.test(t) && !wantLight;
      const el = resolve(sw.id, 'toggle');
      const isOn = el?.getAttribute('aria-checked') === 'true' || document.documentElement.getAttribute('data-theme') === 'dark';
      if ((wantDark && isOn) || (wantLight && !isOn)) {
        await ct.act({ target: sw.id, action: 'highlight' }, signal);
        return isOn ? 'Dark mode is already on.' : 'Light mode is already on.';
      }
      const res = (hasControl('nav-appearance') && hasControl('tab-appearance-theme') && (!el || !el.closest('[data-route="#/settings/appearance"]:not([hidden])')))
        ? parse(await ct.do_steps({
          steps: [
            { target: 'nav-appearance', action: 'click' },
            { target: 'tab-appearance-theme', action: 'click' },
            { target: sw.id, action: 'toggle' },
          ],
        }, signal))
        : parse(await ct.act({ target: sw.id, action: 'toggle' }, signal));
      if (res.ok === false) return res.error || 'Could not update theme.';
      const nowDark = document.documentElement.getAttribute('data-theme') === 'dark'
        || resolve(sw.id, 'toggle')?.getAttribute('aria-checked') === 'true';
      return nowDark ? 'Switched to dark mode.' : 'Switched to light mode.';
    }
  }

  // 3. Blocked accounts / unblock
  if (/\bblocked?\b|\bunblock\b/i.test(t)) {
    const f = parse(await ct.find({ query: t }, signal));
    if (/\bunblock\b/i.test(t)) {
      const m = f.matches?.find((x: any) => /unblock/i.test(`${x.id} ${x.label}`))
        || (hasControl('unblock-kenji') ? { id: 'unblock-kenji', label: 'Unblock Kenji Watanabe' } : null);
      if (m) {
        const res = parse(await ct.act({ target: m.id, action: 'click' }, signal));
        const msg = maybeConfirm(res, { target: m.id, action: 'click' });
        if (msg) return msg;
        if (res.ok) return `Done — ${res.result}.`;
      }
    }
    const toggleId = hasControl('blocked-accounts-toggle') ? 'blocked-accounts-toggle' : f.matches?.[0]?.id;
    if (toggleId) {
      if ((state.manifest as LoadedManifest).views?.some((v) => v.id === 'settings-privacy/safety/blocked-accounts')) {
        await ct.go_to({ route: 'settings-privacy/safety/blocked-accounts' }, signal);
      }
      const rr = parse(await ct.read({ target: toggleId }, signal));
      const names = [...String(rr.text ?? '').matchAll(/([A-Z][a-z]+ [A-Z][a-z]+)\s+@/g)].map((m) => m[1]);
      if (names.length) {
        const head = names.slice(0, 3).join(', ');
        return names.length > 3
          ? `You have ${names.length} blocked accounts: ${head}, and ${names.length - 3} more.`
          : `You have ${names.length} blocked accounts: ${head}.`;
      }
      return summarizeRead(rr.text, 'Opened blocked accounts.');
    }
  }

  // 4. API keys
  if (/\bapi\s*keys?\b|\bkeys?\b|\brevoke\b/i.test(t)) {
    const f = parse(await ct.find({ query: t }, signal));
    if (/\brevoke\b/i.test(t)) {
      const m = f.matches?.find((x: any) => /revoke/i.test(`${x.id} ${x.label}`)) || f.matches?.[0];
      if (m) {
        const res = parse(await ct.act({ target: m.id, action: 'click' }, signal));
        const msg = maybeConfirm(res, { target: m.id, action: 'click' });
        if (msg) return msg;
      }
    }
    if (/\b(create|new|add|make)\b/i.test(t)) {
      const openId = hasControl('create-key-open') ? 'create-key-open' : hasControl('key-create-open') ? 'key-create-open' : f.matches?.[0]?.id;
      if (openId) {
        const res = parse(await ct.act({ target: openId, action: 'click' }, signal));
        if (res.ok) return 'Opened the Create API key dialog. Tell me a name to fill in.';
      }
    }
    if ((state.manifest as LoadedManifest).views?.some((v) => v.id === 'developer-api/keys')) {
      await ct.go_to({ route: 'developer-api/keys' }, signal);
    } else if (hasControl('nav-developer-api')) {
      await ct.act({ target: 'nav-developer-api', action: 'click' }, signal);
    }
    const readTarget = hasControl('tab-api-keys') ? 'tab-api-keys' : f.matches?.[0]?.id;
    const rr = parse(await ct.read(readTarget ? { target: readTarget } : {}, signal));
    const txt = String(rr.text ?? '');
    const known = ['Production server', 'CI pipeline', 'Legacy importer'].filter((k) => txt.includes(k));
    if (known.length) return `You have ${known.length} API keys: ${known.join(', ')}.`;
    return summarizeRead(txt, 'Here are your API keys.');
  }

  // 5. Cancel plan / delete account / sign out (triggers Supreme Decree Confirmation HUD!)
  if (/\bcancel\b|\bunsubscribe\b|\bdelete\s*(my\s*)?account\b|\bsign\s*out\b/i.test(t)) {
    const q = /\bdelete\b/i.test(t) ? 'delete account'
      : /\bsign\s*out\b/i.test(t) ? 'sign out'
        : 'cancel subscription';
    const f = parse(await ct.find({ query: q }, signal));
    const pick = f.matches?.find((m: any) => m.danger)
      || (/\bcancel\b|\bunsubscribe\b/i.test(t) && hasControl('cancel-subscription') ? { id: 'cancel-subscription', label: 'Cancel subscription' } : null)
      || (/\bdelete\b/i.test(t) && hasControl('privacy-delete-account') ? { id: 'privacy-delete-account', label: 'Delete account' } : null)
      || f.matches?.[0];
    if (pick) {
      const res = parse(await ct.act({ target: pick.id, action: 'click' }, signal));
      const msg = maybeConfirm(res, { target: pick.id, action: 'click' });
      if (msg) return msg;
      if (res.ok) return `Done — ${res.result}.`;
      return res.error || `Could not complete ${pick.label}.`;
    }
  }

  // 6. Store / laptops / filters
  if (/\b(laptop|store|budget|cheapest|weight|sort)\b/i.test(t) && (hasControl('store-sort') || state.manifest.routes.some((r) => r.route === '#/store'))) {
    await ct.go_to({ route: '#/store' }, signal);
    const steps: { target: string; action: ActAction; value?: string }[] = [];
    const priceM = t.match(/\b(\d[\d,]*)\s*(k)?\b/i);
    if (priceM && hasControl('filter-max-price')) {
      const raw = Number(priceM[1].replace(/,/g, '')) * (priceM[2] ? 1000 : 1);
      if (raw >= 1000) {
        if (hasControl('open-filters')) steps.push({ target: 'open-filters', action: 'click' });
        steps.push({ target: 'filter-max-price', action: 'fill', value: String(raw) });
        if (hasControl('filter-apply')) steps.push({ target: 'filter-apply', action: 'click' });
      }
    }
    if (/\b(weight|lightest|light)\b/i.test(t) && hasControl('store-sort')) {
      steps.push({ target: 'store-sort', action: 'select', value: 'weight' });
    } else if (/\b(cheapest|lowest|low)\b/i.test(t) && hasControl('store-sort')) {
      steps.push({ target: 'store-sort', action: 'select', value: 'price: low' });
    }
    if (steps.length) {
      const res = parse(await ct.do_steps({ steps }, signal));
      if (res.ok) return 'Updated the store results.';
    }
    const rr = parse(await ct.read({}, signal));
    return summarizeRead(rr.text, 'Opened the store.');
  }

  // 7. Generic manifest-powered intent match
  const f = parse(await ct.find({ query: t }, signal));
  const m = f.matches?.[0];
  const v = f.views?.[0];
  const wantsRead = /\b(who|what|which|where|when|how|show|list|read|tell|check|view)\b|\?$/i.test(t);

  if (wantsRead && v) {
    await ct.go_to({ route: v.id }, signal);
    const rr = parse(await ct.read({ target: (m && m.role !== 'page' ? m.id : v.title) }, signal));
    return summarizeRead(rr.text, `Opened ${v.title}.`);
  }
  if (m) {
    if (m.role === 'page') {
      await ct.go_to({ route: m.route }, signal);
      if (wantsRead) {
        const rr = parse(await ct.read({}, signal));
        return summarizeRead(rr.text, `Opened ${m.label}.`);
      }
      return `Navigated to ${m.label.replace(/^Page:\s*/i, '')}.`;
    }
    const action: ActAction = m.role === 'switch' || m.role === 'checkbox' ? 'toggle'
      : (m.role === 'textbox' || m.role === 'select') ? 'highlight'
        : 'click';
    const res = parse(await ct.act({ target: m.id, action }, signal));
    const msg = maybeConfirm(res, { target: m.id, action });
    if (msg) return msg;
    if (res.ok) {
      if (wantsRead) {
        const rr = parse(await ct.read({ target: m.id }, signal));
        return summarizeRead(rr.text, `Done — ${res.result}.`);
      }
      return `Done — ${res.result}.`;
    }
    return res.error || `Could not interact with ${m.label}.`;
  }
  if (v) {
    await ct.go_to({ route: v.id }, signal);
    return `Opened ${v.title}.`;
  }
  return "I couldn't find that control on this page — try another phrase or tap a quick decree.";
}
