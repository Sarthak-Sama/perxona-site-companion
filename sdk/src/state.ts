import type { Manifest } from './types';
// Shared runtime state (set once at boot).
export const state = {
  manifest: { site: location.origin, routes: [], controls: [] } as Manifest,
  log: (..._a: unknown[]) => {},
};
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const clean = (s: unknown) => String(s ?? '').replace(/\s+/g, ' ').trim();
