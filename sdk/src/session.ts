// Session continuity across full page loads (multi-page sites). Lives in sessionStorage, so it is per tab and per origin.
// Stores: active flag + timestamp, the (trimmed) agent history, mic state and, right before a full navigation,
// a pendingTask so the next page can answer the tool call that caused the navigation and let the model carry on.
const KEY = `pxo:session:${location.origin}`;
const MAX_AGE = 10 * 60_000;
const MAX_BYTES = 60_000;

export type PendingTask = { toolCallId: string; route: string; skipped?: string[]; remainingIntent?: unknown };
export type Saved = { v: 1; active: true; at: number; history: any[]; mic: boolean; pendingTask?: PendingTask };
export type Source = {
  /** forNavigation: include the in-flight assistant tool_calls message and the results gathered so far. */
  snapshot(forNavigation: boolean): { history: any[]; toolCallId?: string; skipped?: string[] };
  mic(): boolean;
};

let src: Source | null = null;
let active = false;
let navTo = '';
let hideBound = false;

const read = (): Saved | null => { try { return JSON.parse(sessionStorage.getItem(KEY) || 'null'); } catch { return null; } };
const write = (s: Saved) => { try { sessionStorage.setItem(KEY, JSON.stringify(s)); } catch {} };

/** A fresh active session left by the previous page, or null. */
export function load(): Saved | null {
  const s = read();
  return s?.active && Date.now() - s.at < MAX_AGE && Array.isArray(s.history) ? s : null;
}

/** Keep the history under the size cap: drop the oldest turns at user-message boundaries, then clip tool results. */
function cap(history: any[]): any[] {
  let h = history;
  const size = () => JSON.stringify(h).length;
  while (size() > MAX_BYTES) {
    const next = h.findIndex((m, i) => i > 0 && m.role === 'user');
    if (next < 0) break;
    h = h.slice(next);
  }
  if (size() > MAX_BYTES) h = h.map((m) => (m.role === 'tool' && m.content.length > 1200 ? { ...m, content: m.content.slice(0, 1200) } : m));
  return h;
}

function save(forNavigation: boolean, route = '', intent?: unknown) {
  if (!src) return;
  const snap = src.snapshot(forNavigation);
  const s: Saved = { v: 1, active: true, at: Date.now(), history: cap(snap.history), mic: src.mic() };
  if (forNavigation && snap.toolCallId) s.pendingTask = { toolCallId: snap.toolCallId, route, ...(snap.skipped?.length ? { skipped: snap.skipped } : {}), ...(intent !== undefined ? { remainingIntent: intent } : {}) };
  write(s);
}

/** Wire the agent/mic state in; also persists on pagehide so a visitor's own link click resumes on the next page. */
export function bind(s: Source) {
  src = s;
  if (hideBound) return; hideBound = true;
  addEventListener('pagehide', () => { if (active && !navTo) save(false); });
}
/** The assistant is running: from now on every page load can resume it. */
export function activate() { active = true; navTo = ''; save(false); }
/** Save the committed history (call after each finished run). */
export function persist() { if (active && !navTo) save(false); }
export function clear() { active = false; navTo = ''; try { sessionStorage.removeItem(KEY); } catch {} }
export const isActive = () => active;

/**
 * Call right before a full navigation. Saves the history plus the pending tool call (answered on the next page).
 * Returns false when no assistant session is active (plain navigation).
 */
export function beforeNavigate(route: string, remainingIntent?: unknown): boolean {
  if (!active || !src) return false;
  save(true, route, remainingIntent);
  navTo = route;
  setTimeout(() => { navTo = ''; }, 6000); // navigation did not happen (blocked?): unfreeze persistence
  return true;
}
/** An SPA route change happened instead of a full navigation: drop the pending-task snapshot. */
export function cancelNavigate() { if (!navTo) return; navTo = ''; if (active) save(false); }
/** Route of a full navigation already under way (the page is about to unload), else ''. */
export const navigatingTo = () => navTo;
