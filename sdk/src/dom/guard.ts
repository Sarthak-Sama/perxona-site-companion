import { state } from '../state';
import type { ManifestControl } from '../types';

export const DANGER_RE = /\b(delete|remove|cancel|unsubscribe|pay|submit|unblock|revoke|confirm|create key)\b/i;
export const YES_RE = /\b(yes|yeah|yep|yup|sure|confirm(ed)?|do it|go ahead|proceed|please do|ok(ay)?|affirmative|correct)\b/i;
export const NO_RE = /\b(no|nope|don'?t|stop|cancel that|never ?mind|wait)\b/i;
const WINDOW_MS = 20_000;

let pendingAt = 0;      // when NEEDS_CONFIRMATION was issued
let pendingKey = '';    // which element
let yesAt = 0;          // when the user said/clicked yes (after pendingAt)

export function controlFor(el: Element): ManifestControl | undefined {
  const op = el.getAttribute('data-op');
  return state.manifest.controls.find((c) => (op && c.id === op) || (c.selector && safeMatches(el, c.selector)));
}
const safeMatches = (el: Element, sel: string) => { try { return el.matches(sel); } catch { return false; } };

export function isDanger(el: Element): boolean {
  if (el.hasAttribute('data-danger')) return true;
  // Opening/closing a dialog is not destructive by itself (the submit button inside is the guarded step).
  if (el.hasAttribute('data-target') || el.hasAttribute('data-close')) return false;
  if (controlFor(el)?.danger) return true;
  const text = (el.getAttribute('aria-label') || (el as HTMLElement).innerText || el.textContent || '').slice(0, 80);
  return DANGER_RE.test(text);
}

export function requestConfirmation(key: string) { pendingKey = key; pendingAt = Date.now(); yesAt = 0; }
export function hasPending() { return !!pendingKey && Date.now() - pendingAt < WINDOW_MS; }
/** Called when STT hears an affirmative or the Confirm chip is clicked. */
export function noteUserYes() { if (hasPending()) yesAt = Date.now(); }
export function noteUserNo() { pendingKey = ''; yesAt = 0; }
export function hasFreshYes(key: string) { return key === pendingKey && yesAt >= pendingAt && Date.now() - yesAt < WINDOW_MS; }
export function consumeYes() { pendingKey = ''; yesAt = 0; pendingAt = 0; }
