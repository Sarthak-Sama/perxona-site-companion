import { state } from '../state';
import type { ManifestControl } from '../types';

export const DANGER_RE = /\b(delete|remove|destroy|cancel|unsubscribe|pay|purchase|checkout|submit|unblock|revoke|confirm|create key|sign ?out|log ?out)\b/i;
/** Stricter text check used by the explorer, which must never click these (also catches resets, terminations…). */
export const EXPLORE_DANGER_RE = /\b(delete|remove|destroy|erase|wipe|reset|cancel (my |your |the )?(subscription|plan|account|order|membership)|close account|sign ?out|log ?out|logout|pay|purchase|checkout|check out|submit|refund|unsubscribe|revoke|unblock|terminate|deactivate|place order|buy now)\b/i;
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

const textOf = (el: Element) => (el.getAttribute('aria-label') || (el as HTMLElement).innerText || el.textContent || '').slice(0, 80);

/** Text-level danger check for the explorer: summaries only toggle <details>, so they are exempt (an FAQ about "delete account" is harmless). */
export function isExploreDanger(el: Element): boolean {
  if (el.hasAttribute('data-danger')) return true;
  if (el.tagName === 'SUMMARY') return false;
  return isDanger(el) || EXPLORE_DANGER_RE.test(textOf(el));
}

export function isDanger(el: Element): boolean {
  if (el.hasAttribute('data-danger')) return true;
  if (el.tagName === 'SUMMARY') return false; // toggling a <details> is never destructive
  // Opening/closing a dialog is not destructive by itself (the submit button inside is the guarded step).
  if (el.hasAttribute('data-target') || el.hasAttribute('data-close')) return false;
  if (controlFor(el)?.danger) return true;
  return DANGER_RE.test(textOf(el));
}

export function requestConfirmation(key: string) { pendingKey = key; pendingAt = Date.now(); yesAt = 0; }
export function hasPending() { return !!pendingKey && Date.now() - pendingAt < WINDOW_MS; }
/** Called when STT hears an affirmative or the Confirm chip is clicked. */
export function noteUserYes() { if (hasPending()) yesAt = Date.now(); }
export function noteUserNo() { pendingKey = ''; yesAt = 0; }
export function hasFreshYes(key: string) { return key === pendingKey && yesAt >= pendingAt && Date.now() - yesAt < WINDOW_MS; }
export function consumeYes() { pendingKey = ''; yesAt = 0; pendingAt = 0; }
