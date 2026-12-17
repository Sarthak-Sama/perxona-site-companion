// Perxona <sv-presenter> wrapper. Never throws on speak; falls back to plain <audio> when the avatar is unavailable.
//
// Boot order (matters in Safari): preload the engine module at boot -> create <sv-presenter> only AFTER it is defined (so it is
// born upgraded) -> on the user's click: resumeAudioPlayback() synchronously in the gesture, then initializeWithConnectKey()
// raced against PRESENTER_STATUS Ready/Failed and a 25 s deadline -> after Ready: camera, state, and a second unlock.
import type { Config } from '../types';
import { state } from '../state';
import * as tel from '../telemetry';

type Result = { success: boolean; code: string; message?: string };
type PresenterEl = HTMLElement & {
  resumeAudioPlayback(): Promise<void>;
  initializeWithConnectKey(key: string, t: { avatarId?: string; sceneId?: string; voiceId?: string; personalityTrait?: string }): Promise<void>;
  present(text: string): Promise<Result>;
  presentWithAudio(audio: ArrayBuffer, text: string): Promise<Result>;
  interruptPresentation(): void;
  setListening(v: boolean): void;
  setThinking(v: boolean): void;
  playMotion(id: string): Promise<Result>;
  updateCameraAngle?(a: 'fullbody' | 'halfbody'): void;
};
/** What the dock shows for the avatar: loading percent, ready, or an error reason (voice continues without it). */
export type AvatarState = { phase: 'idle' | 'loading' | 'ready' | 'error'; pct?: number; reason?: string };

const TAG = 'sv-presenter';
const ALLOWED = new Set(['cdn.perxona.ai', 'localhost', '127.0.0.1']);
const INIT_TIMEOUT_MS = 25_000;
const ENGINE_TIMEOUT_MS = 25_000;
let el: PresenterEl | null = null;
let container: HTMLElement | null = null;
let engine: Promise<void> | null = null;
export let ready = false;
let failed = false;
let unlocked = false;
let lastGesture = 0;
const GESTURE_WINDOW = 4000;
let fallbackAudio: HTMLAudioElement | null = null;
const listeners = new Set<(s: string) => void>();
export const onPerformance = (fn: (s: string) => void) => listeners.add(fn);
export let talking = false;
const unlockListeners = new Set<() => void>();
export const onUnlocked = (fn: () => void) => unlockListeners.add(fn);
let wantListening = false;
let wantThinking = false;

const avatarListeners = new Set<(s: AvatarState) => void>();
export const onAvatar = (fn: (s: AvatarState) => void) => { avatarListeners.add(fn); fn(avatarNow); };
let avatarNow: AvatarState = { phase: 'idle' };
function setAvatar(s: AvatarState) { avatarNow = s; avatarListeners.forEach((f) => { try { f(s); } catch {} }); }

const withTimeout = <T,>(p: Promise<T>, ms: number, what: string) => new Promise<T>((res, rej) => {
  const t = setTimeout(() => rej(new Error(`${what} timed out after ${Math.round(ms / 1000)}s`)), ms);
  p.then((v) => { clearTimeout(t); res(v); }, (e) => { clearTimeout(t); rej(e); });
});

function hasAvatarConfig(cfg: Config): boolean {
  return Boolean(cfg.presenterUrl && cfg.perxonaPubKey && cfg.avatarId);
}

// --- engine ------------------------------------------------------------------
/** Preload the engine module (call at boot, no gesture needed). Resolves once <sv-presenter> is defined, then creates the element. */
export function loadEngine(cfg: Config): Promise<void> {
  if (!hasAvatarConfig(cfg)) return Promise.reject(new Error('avatar not configured'));
  if (engine) return engine;
  const t0 = performance.now();
  let u: URL;
  try { u = new URL(cfg.presenterUrl, document.baseURI); } catch { return (engine = Promise.reject(new Error('invalid presenter url'))); }
  const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
  if (!ALLOWED.has(u.hostname) || (u.protocol !== 'https:' && !(local && u.protocol === 'http:'))) {
    return (engine = Promise.reject(new Error(`presenter host not allowed: ${u.protocol}//${u.hostname}`)));
  }
  const href = u.href;
  // Native import() first (what the working integrations use); a plain module <script> as a fallback.
  const viaScript = () => new Promise<void>((res, rej) => {
    const s = Object.assign(document.createElement('script'), { type: 'module', src: href });
    s.onload = () => res();
    s.onerror = () => rej(new Error('Presenter engine failed to load'));
    document.head.append(s);
  });
  const load = (async () => {
    if (!customElements.get(TAG)) {
      try { await import(/* @vite-ignore */ href); }
      catch (e) { tel.log('presenter', { status: 'engine_import_failed', message: String((e as Error)?.message ?? e) }); await viaScript(); }
      tel.log('presenter', { status: 'engine_loaded', ms: Math.round(performance.now() - t0) });
    }
    await customElements.whenDefined(TAG);
    tel.log('presenter', { status: 'element_defined', ms: Math.round(performance.now() - t0) });
  })();
  engine = withTimeout(load, ENGINE_TIMEOUT_MS, 'Presenter engine load').then(() => { ensureElement(); }, (e) => { engine = null; throw e; });
  engine.catch((e) => { tel.error('presenter_engine', e); state.log('[presenter] engine', e); });
  return engine;
}

// --- element -----------------------------------------------------------------
type Attempt = { stageReady: Promise<void>; ok: () => void; bad: (e: Error) => void };
let attempt: Attempt | null = null;
let tInit = 0;
const progress: Record<string, number> = {};
let pctMax = 0;
let lastProgLog = 0;
let lastProgPct = -100;

/** Where the dock mounts the stage. The element itself is created once the engine is defined. */
export function mount(c: HTMLElement) {
  container = c;
  armGestureRetry();
  return ensureElement();
}

function ensureElement(): PresenterEl | null {
  if (el?.isConnected) return el;
  if (!container || !customElements.get(TAG)) return null;
  const e = document.createElement(TAG) as PresenterEl;
  Object.assign(e.style, { display: 'block', width: '100%', height: '100%' });
  let ok!: () => void, bad!: (e: Error) => void;
  const stageReady = new Promise<void>((res, rej) => { ok = res; bad = rej; });
  stageReady.catch(() => {}); // a deadline may win the race first; never surface this as an unhandled rejection
  attempt = { stageReady, ok, bad };
  el = e;
  ready = false;
  for (const k of Object.keys(progress)) delete progress[k];
  pctMax = 0;
  e.addEventListener('PRESENTER_STATUS', (ev: any) => {
    const status = ev.detail?.status as string | undefined;
    state.log('[presenter]', status, ev.detail?.message ?? '');
    tel.log('presenter', { status, message: ev.detail?.message });
    if (status === 'Ready') onReady();
    else if (status === 'Failed') { const msg = ev.detail?.message || 'Perxona could not initialize the avatar'; attempt?.bad(new Error(msg)); fail(msg); }
  });
  e.addEventListener('ASSET_LOADING_PROGRESS', (ev: any) => {
    const t = String(ev.detail?.assetType ?? 'x'); const p = Number(ev.detail?.progress);
    if (!isFinite(p)) return;
    progress[t] = Math.max(progress[t] ?? 0, Math.min(1, p));
    // Three asset types load (Scene, Avatar, Motion): the mean of those seen so far, never going backwards.
    const vals = ['Scene', 'Avatar', 'Motion'].map((k) => progress[k] ?? 0);
    const pct = Math.max(pctMax, Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 100));
    if (pct === pctMax && avatarNow.phase === 'loading') return;
    pctMax = pct;
    if (!ready && !failed) setAvatar({ phase: 'loading', pct });
    const now = Date.now();
    if (pct >= 100 || (now - lastProgLog > 1000 && pct - lastProgPct >= 5)) { lastProgLog = now; lastProgPct = pct; tel.log('presenter', { status: 'progress', pct, type: t }); }
  });
  e.addEventListener('CONNECT_KEY_REJECTED', () => {
    const msg = 'Perxona rejected the Connect key (check the domain allowlist)';
    tel.log('presenter', { status: 'CONNECT_KEY_REJECTED' }); state.log('[presenter] connect key rejected - check domain allowlist');
    attempt?.bad(new Error(msg)); fail(msg);
  });
  e.addEventListener('PERFORMANCE_STATE', (ev: any) => {
    talking = ev.detail?.state === 'Talking';
    talking ? tel.speakStart() : tel.speakEnd();
    listeners.forEach((f) => f(ev.detail?.state));
  });
  container.append(e);
  tel.log('presenter', { status: 'element_created' });
  return e;
}

function onReady() {
  const wasFailed = failed;
  ready = true; failed = false;
  const ms = tInit ? Math.round(performance.now() - tInit) : undefined;
  tel.log('presenter', { status: 'ready', ready_ms: ms, ...(wasFailed ? { recovered: true } : {}) });
  attempt?.ok();
  setAvatar({ phase: 'ready', pct: 100 });
  try { el?.updateCameraAngle?.('halfbody'); } catch {}
  try { el?.setListening(wantListening); el?.setThinking(wantThinking); } catch {}
  void (unlocking ?? Promise.resolve()).then(() => tryUnlock()); // second unlock: the first one (in the click) may have come before the engine was initialised
}

function fail(reason: string) {
  if (el) { el.remove(); el = null; }
  if (failed && avatarNow.phase === 'error') return;
  failed = true; ready = false;
  tel.log('presenter', { status: 'init_failed', message: reason, ms: tInit ? Math.round(performance.now() - tInit) : undefined });
  state.log('[presenter] unavailable:', reason);
  setAvatar({ phase: 'error', reason });
}

/** A hidden or collapsed stage gives the engine a 0x0 canvas; make sure it has real pixels before initialising. */
async function ensureStageSize(e: PresenterEl) {
  const size = () => { const r = e.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; };
  let [w, h] = size();
  for (let i = 0; i < 20 && (!w || !h); i++) { await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 50))); [w, h] = size(); }
  if (!w || !h) { Object.assign(e.style, { width: '300px', height: '280px' }); [w, h] = size(); }
  tel.log('presenter', { status: 'stage_size', w, h });
}

/** resumeAudioPlayback() throws "Presenter is not ready" until the engine is initialised, and may hang without a gesture. */
let unlocking: Promise<boolean> | null = null;
let unlockFails = 0;
export function tryUnlock(): Promise<boolean> {
  if (unlocked) return Promise.resolve(true);
  if (unlocking) return unlocking;
  if (!el || typeof el.resumeAudioPlayback !== 'function') return Promise.resolve(false);
  const wasReady = ready; // an unlock that resolves before Ready is not trusted: Ready re-runs it
  let resume: Promise<boolean>;
  try { resume = el.resumeAudioPlayback().then(() => true); } catch (e) { resume = Promise.reject(e); } // called synchronously: keeps the gesture
  unlocking = Promise.race([
    resume,
    new Promise<boolean>((r) => setTimeout(() => r(false), 2500)),
  ]).then((ok) => {
    if (ok && wasReady) { unlocked = true; state.log('[presenter] unlocked'); tel.log('presenter', { status: 'unlock_ok' }); unlockListeners.forEach((f) => f()); }
    else if (ok) tel.log('presenter', { status: 'unlock_pre_ready' });
    else if (unlockFails++ < 3) tel.log('presenter', { status: 'unlock_failed', message: 'timeout' });
    return ok && wasReady;
  }).catch((e) => { state.log('[presenter] unlock', String(e)); if (unlockFails++ < 3) tel.log('presenter', { status: 'unlock_failed', message: String(e) }); return false; })
    .finally(() => { unlocking = null; });
  return unlocking;
}

/** Until unlocked, every user gesture is another chance (capture phase, so page handlers can't swallow it). */
let armed = false;
function armGestureRetry() {
  if (armed) return; armed = true;
  const onGesture = () => {
    lastGesture = Date.now();
    if (unlocked) { off(); return; }
    tryUnlock().then((ok) => { if (ok) off(); });
  };
  const off = () => { for (const t of ['pointerdown', 'keydown']) document.removeEventListener(t, onGesture, true); armed = false; };
  for (const t of ['pointerdown', 'keydown']) document.addEventListener(t, onGesture, true);
}

/** Call synchronously inside a user gesture (first line of the click handler): resumeAudioPlayback() runs in the same tick
 *  when the element already exists (the engine is preloaded at boot). Retried after Ready and on later gestures. */
export function unlock() {
  lastGesture = Date.now();
  armGestureRetry();
  if (el) void tryUnlock();
  else engine?.then(() => { if (Date.now() - lastGesture < GESTURE_WINDOW) void tryUnlock(); }, () => {});
}

/** After init: the engine can accept resumeAudioPlayback now. */
export function retryUnlock() { if (!unlocked) void tryUnlock(); }

let initP: Promise<boolean> | null = null;
/** Boot the avatar: resolves true on Ready, false (never throws) on failure/timeout. The dock shows progress / the reason. */
export function init(cfg: Config): Promise<boolean> {
  if (ready) return Promise.resolve(true);
  if (!hasAvatarConfig(cfg)) {
    fail('Avatar not configured');
    return Promise.resolve(false);
  }
  if (initP && !failed) return initP;
  if (failed && el) { el.remove(); el = null; failed = false; ready = false; } // a failed element cannot be re-initialised: use a fresh one
  tInit = performance.now();
  setAvatar({ phase: 'loading', pct: 0 });
  const run = (async () => {
    await loadEngine(cfg);
    const e = ensureElement();
    if (!e) throw new Error('presenter element unavailable');
    await ensureStageSize(e);
    const att = attempt!;
    tel.log('presenter', { status: 'init_called' });
    await Promise.all([
      att.stageReady,
      Promise.resolve().then(() => e.initializeWithConnectKey(cfg.perxonaPubKey, { avatarId: cfg.avatarId || undefined, sceneId: cfg.sceneId || undefined, voiceId: cfg.perxonaVoiceId || undefined, personalityTrait: cfg.personality || undefined })),
    ]);
    return true;
  })();
  const p = withTimeout(run, INIT_TIMEOUT_MS, 'Avatar loading').then(() => true, (e) => {
    // A late Ready after the deadline still recovers (onReady clears the error).
    if (!ready) { fail(String((e as Error)?.message ?? e)); tel.error('presenter_init', e); }
    return ready;
  });
  return (initP = p);
}

export const usable = () => !!el && unlocked && ready && !failed;

function playFallback(audio: ArrayBuffer): Promise<void> {
  return new Promise((res) => {
    const url = URL.createObjectURL(new Blob([audio], { type: 'audio/mpeg' }));
    fallbackAudio = new Audio(url);
    if (!unlocked && Date.now() - lastGesture < GESTURE_WINDOW) void tryUnlock(); // still inside a gesture: unlock the avatar engine too
    talking = true; tel.speakStart(); listeners.forEach((f) => f('Talking'));
    const done = () => { talking = false; tel.speakEnd(); listeners.forEach((f) => f('Idle')); URL.revokeObjectURL(url); res(); };
    fallbackAudio.onended = done; fallbackAudio.onerror = done;
    fallbackAudio.play().catch(done);
  });
}

/** Queue one line with our audio. Text may contain [MOTION id:n] cues. */
export async function speakAudio(audio: ArrayBuffer, text: string): Promise<void> {
  if (usable()) {
    const r = await el!.presentWithAudio(audio, text);
    if (r.success) return;
    state.log('[presenter] presentWithAudio failed', r.code, r.message);
    if (/AUDIO_CONTEXT/i.test(`${r.code}`)) { unlocked = false; armGestureRetry(); } // locked again: the next gesture re-unlocks
    if (/interrupt/i.test(`${r.message}`)) tel.log('presenter', { status: 'interrupted', code: r.code }); else tel.error('presentWithAudio', `${r.code} ${r.message ?? ''}`);
  }
  await playFallback(audio);
}

export async function speakNative(text: string): Promise<boolean> {
  if (!usable()) return false;
  const r = await el!.present(text);
  if (!r.success) state.log('[presenter] present failed', r.code, r.message);
  return r.success;
}

export function interrupt() {
  try { el?.interruptPresentation(); } catch {}
  if (fallbackAudio) { fallbackAudio.pause(); fallbackAudio.onended?.(new Event('ended')); fallbackAudio = null; }
}
export function setListening(v: boolean) { wantListening = v; if (usable()) try { el!.setListening(v); } catch {} }
export function setThinking(v: boolean) { wantThinking = v; if (usable()) try { el!.setThinking(v); } catch {} }
export async function playMotion(id: string) { if (usable()) await el!.playMotion(id); }

// --- lip-sync helpers (used by voice/lipsync.ts; Perxona's own audio is muted, our expression weights drive the mouth) ---
/** Face can take expression weights (no audio unlock needed for those). */
export const faceReady = () => !!el && ready && !failed;
export const getElement = () => el;
export function setExpressionWeight(name: string, weight: number) { if (faceReady()) try { (el as any).setExpressionWeight?.(name, weight); } catch {} }
export function muteAudio(muted: boolean) { if (faceReady()) try { (el as any).muteAudio?.(muted); } catch {} }
/** Silent WAV of the clip's duration + text with [MOTION] cues: Perxona runs its talking body motion, our audio/mouth are separate. */
export async function presentSilent(wav: ArrayBuffer, text: string): Promise<boolean> {
  if (!usable()) return false;
  try { const r = await el!.presentWithAudio(wav, text); return r.success; } catch { return false; }
}
/** Talking state driven by our own player (Perxona may not be performing at all). */
export function setTalking(v: boolean) {
  if (talking === v) return;
  talking = v;
  v ? tel.speakStart() : tel.speakEnd();
  listeners.forEach((f) => f(v ? 'Talking' : 'Idle'));
}
