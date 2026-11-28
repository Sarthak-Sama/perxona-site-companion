// Perxona <sv-presenter> wrapper. Never throws on speak; falls back to plain <audio> when the avatar is unavailable.
import type { Config } from '../types';
import { state } from '../state';
import * as tel from '../telemetry';

type Result = { success: boolean; code: string; message?: string };
type PresenterEl = HTMLElement & {
  resumeAudioPlayback(): Promise<void>;
  initializeWithConnectKey(key: string, t: { avatarId?: string; sceneId?: string; voiceId?: string }): Promise<void>;
  present(text: string): Promise<Result>;
  presentWithAudio(audio: ArrayBuffer, text: string): Promise<Result>;
  interruptPresentation(): void;
  setListening(v: boolean): void;
  setThinking(v: boolean): void;
  playMotion(id: string): Promise<Result>;
  updateCameraAngle?(a: 'fullbody' | 'halfbody'): void;
};

const ALLOWED = new Set(['cdn.perxona.ai', 'localhost', '127.0.0.1']);
let el: PresenterEl | null = null;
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

export function loadEngine(cfg: Config): Promise<void> {
  if (engine) return engine;
  const u = new URL(cfg.presenterUrl);
  if (!ALLOWED.has(u.hostname)) return (engine = Promise.reject(new Error(`presenter host not allowed: ${u.hostname}`)));
  engine = new Promise<void>((res, rej) => {
    const s = Object.assign(document.createElement('script'), { type: 'module', src: cfg.presenterUrl });
    s.onload = () => customElements.whenDefined('sv-presenter').then(() => res());
    s.onerror = () => rej(new Error('Presenter engine failed to load'));
    document.head.append(s);
  });
  return engine;
}

export function mount(container: HTMLElement) {
  el = document.createElement('sv-presenter') as PresenterEl;
  container.append(el);
  el.addEventListener('PRESENTER_STATUS', (e: any) => {
    state.log('[presenter]', e.detail?.status, e.detail?.message ?? '');
    tel.log('presenter', { status: e.detail?.status, message: e.detail?.message });
    if (e.detail?.status === 'Ready') {
      ready = true; el!.updateCameraAngle?.('halfbody');
      if (!unlocked && Date.now() - lastGesture < GESTURE_WINDOW) void tryUnlock();
    }
    if (e.detail?.status === 'Failed') failed = true;
  });
  el.addEventListener('CONNECT_KEY_REJECTED', () => { failed = true; tel.log('presenter', { status: 'CONNECT_KEY_REJECTED' }); state.log('[presenter] connect key rejected — check domain allowlist'); });
  el.addEventListener('PERFORMANCE_STATE', (e: any) => {
    talking = e.detail?.state === 'Talking';
    talking ? tel.speakStart() : tel.speakEnd();
    listeners.forEach((f) => f(e.detail?.state));
  });
  armGestureRetry();
  return el;
}

/** resumeAudioPlayback() throws "Presenter is not ready" until the engine is initialised, and may hang without a gesture. */
let unlocking: Promise<boolean> | null = null;
let unlockFails = 0;
export function tryUnlock(): Promise<boolean> {
  if (unlocked) return Promise.resolve(true);
  if (unlocking) return unlocking;
  if (!el || typeof el.resumeAudioPlayback !== 'function') return Promise.resolve(false);
  unlocking = Promise.race([
    el.resumeAudioPlayback().then(() => true),
    new Promise<boolean>((r) => setTimeout(() => r(false), 2500)),
  ]).then((ok) => { if (ok) { unlocked = true; state.log('[presenter] unlocked'); tel.log('presenter', { status: 'unlock_ok' }); } else if (unlockFails++ < 3) tel.log('presenter', { status: 'unlock_failed', message: 'timeout' }); return ok; })
    .catch((e) => { state.log('[presenter] unlock', String(e)); if (unlockFails++ < 3) tel.log('presenter', { status: 'unlock_failed', message: String(e) }); return false; })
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

/** Call synchronously inside a user gesture (first line of the click handler). May fail now (engine not ready); retried later. */
export async function unlock() {
  lastGesture = Date.now();
  armGestureRetry();
  try { await engine; } catch {}
  void tryUnlock();
}

/** After init: the engine can accept resumeAudioPlayback now. */
export function retryUnlock() { if (!unlocked) void tryUnlock(); }

export async function init(cfg: Config) {
  if (!el || failed) return false;
  try {
    await engine;
    await el.initializeWithConnectKey(cfg.perxonaPubKey, { avatarId: cfg.avatarId || undefined, sceneId: cfg.sceneId || undefined, voiceId: cfg.perxonaVoiceId || undefined });
    return true;
  } catch (e) {
    failed = true;
    tel.error('presenter_init', e);
    state.log('[presenter] init failed', e);
    return false;
  }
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
export function setListening(v: boolean) { if (usable()) try { el!.setListening(v); } catch {} }
export function setThinking(v: boolean) { if (usable()) try { el!.setThinking(v); } catch {} }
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
