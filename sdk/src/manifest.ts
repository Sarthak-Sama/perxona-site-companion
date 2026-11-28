// Boot-time manifest resolution (CONTRACT §1): inline > data-manifest URL > site map for this origin > local passive scan.
import type { LoadedManifest } from './types';
import { state } from './state';
import { passiveScan, mergeLive } from './explore/passive';
import { settle } from './explore/util';
import { currentRoute } from './dom/snapshot';

export type ManifestSource = 'inline' | 'url' | 'site' | 'passive' | 'empty';
export const manifestInfo: { source: ManifestSource; controls: number; views: number; added: number } = { source: 'empty', controls: 0, views: 0, added: 0 };

const SITE_KEY = () => `pxo:site-manifest:${location.origin}`;
const PASSIVE_KEY = () => `pxo:passive-manifest:${location.origin}`;
const read = (k: string): LoadedManifest | null => { try { const s = sessionStorage.getItem(k); return s ? JSON.parse(s) : null; } catch { return null; } };
const write = (k: string, m: unknown) => { try { sessionStorage.setItem(k, JSON.stringify(m)); } catch { /* quota / disabled */ } };
const valid = (m: any): m is LoadedManifest => !!m && Array.isArray(m.controls) && Array.isArray(m.routes);

/** Fresh passive scan of the current document (waits briefly for client-rendered UI to settle). */
async function scan() { await settle(150, 1500); return passiveScan(); }

export async function loadManifest(ds: Record<string, string | undefined>, api: string): Promise<LoadedManifest> {
  let m: LoadedManifest | null = null;
  let source = 'empty' as ManifestSource;
  let added = 0;
  const attempt = async (src: ManifestSource, get: () => Promise<unknown>) => {
    if (m) return;
    try { const r = await get(); if (valid(r)) { m = r; source = src; } } catch (e) { state.log('[manifest]', src, 'failed', e); }
  };
  await attempt('inline', async () => (ds.manifestInline ? JSON.parse(ds.manifestInline) : null));
  await attempt('url', async () => { if (!ds.manifest) return null; const r = await fetch(ds.manifest); return r.ok ? r.json() : null; });
  await attempt('site', async () => {
    try {
      const r = await fetch(`${api}/api/manifest?site=${encodeURIComponent(location.origin)}`);
      if (r.ok) { const j = await r.json(); write(SITE_KEY(), j); return j; }
      if (r.status === 404) return null;
      throw new Error(`HTTP ${r.status}`);
    } catch (e) { const cached = read(SITE_KEY()); if (cached) return cached; throw e; } // offline: last site map from this session
  });
  if (m && source === 'site') {
    // Stored map + live page: controls the page has but the stored map lacks are merged in memory (never saved).
    try { const r = mergeLive(m, await scan()); m = r.manifest; added = r.added; } catch (e) { state.log('[manifest] merge failed', e); }
  }
  if (!m) {
    try {
      const live = await scan();
      const prev = read(PASSIVE_KEY());
      // Multi-page sites: accumulate what earlier pages of this session revealed.
      const r = prev && valid(prev) ? mergeLive(prev, live) : { manifest: live as LoadedManifest, added: 0 };
      m = r.manifest; source = 'passive'; added = r.added;
      write(PASSIVE_KEY(), m);
    } catch (e) { console.warn('[operator] passive scan failed', e); }
  }
  const out: LoadedManifest = m ?? { site: document.title || location.host, routes: [], controls: [] };
  Object.assign(manifestInfo, { source: m ? source : 'empty', controls: out.controls.length, views: out.views?.length ?? 0, added });
  console.info(`[operator] manifest source: ${manifestInfo.source} (${manifestInfo.controls} controls, ${manifestInfo.views} views${added ? `, +${added} merged from the live page` : ''})`);
  return out;
}

/** Keep a site/passive-sourced map fresh across SPA navigation: re-scan after route changes and merge new controls in memory. */
export function watchRoutes(isExploring: () => boolean) {
  if (manifestInfo.source !== 'site' && manifestInfo.source !== 'passive') return;
  let t = 0;
  const run = () => {
    clearTimeout(t);
    t = window.setTimeout(async () => {
      if (isExploring()) return;
      try {
        await settle(150, 1200);
        const r = mergeLive(state.manifest as LoadedManifest, passiveScan(), currentRoute());
        if (r.added) { state.manifest = r.manifest; manifestInfo.added += r.added; manifestInfo.controls = r.manifest.controls.length; state.log('[manifest] +', r.added, 'live controls on', currentRoute()); }
      } catch { /* ignore */ }
    }, 400);
  };
  window.addEventListener('hashchange', run);
  window.addEventListener('popstate', run);
}
