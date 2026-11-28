// Perxona <sv-presenter> wrapper. Never throws on speak; falls back to plain <audio> when the avatar is unavailable.
import type { Config } from '../types';
import { state } from '../state';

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
    if (e.detail?.status === 'Ready') { ready = true; el!.updateCameraAngle?.('halfbody'); }
    if (e.detail?.status === 'Failed') failed = true;
  });
  el.addEventListener('CONNECT_KEY_REJECTED', () => { failed = true; state.log('[presenter] connect key rejected — check domain allowlist'); });
  el.addEventListener('PERFORMANCE_STATE', (e: any) => {
    talking = e.detail?.state === 'Talking';
    listeners.forEach((f) => f(e.detail?.state));
  });
  return el;
}

/** Must be called synchronously inside a user gesture (first await of the click handler). */
export async function unlock() {
  try { await engine; } catch {}
  if (el && typeof el.resumeAudioPlayback === 'function') { await el.resumeAudioPlayback(); unlocked = true; }
}

export async function init(cfg: Config) {
  if (!el || failed) return false;
  try {
    await engine;
    await el.initializeWithConnectKey(cfg.perxonaPubKey, { avatarId: cfg.avatarId || undefined, sceneId: cfg.sceneId || undefined, voiceId: cfg.perxonaVoiceId || undefined });
    return true;
  } catch (e) {
    failed = true;
    state.log('[presenter] init failed', e);
    return false;
  }
}

export const usable = () => !!el && unlocked && ready && !failed;

function playFallback(audio: ArrayBuffer): Promise<void> {
  return new Promise((res) => {
    const url = URL.createObjectURL(new Blob([audio], { type: 'audio/mpeg' }));
    fallbackAudio = new Audio(url);
    talking = true; listeners.forEach((f) => f('Talking'));
    const done = () => { talking = false; listeners.forEach((f) => f('Idle')); URL.revokeObjectURL(url); res(); };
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
