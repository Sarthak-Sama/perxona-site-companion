// Sequential speech queue. Fetches TTS (audio + character alignment) for each line immediately (prefetch) and hands the clips to
// voice/lipsync.ts, which schedules them gaplessly on its own audio clock and drives the face. perxona VOICE_MODE path unchanged.
import * as presenter from './presenter';
import * as lipsync from './lipsync';
import { state } from '../state';
import * as tel from '../telemetry';

const MOTION_RE = /\[MOTION [^\]]+\]/g;
export const stripCues = (t: string) => t.replace(MOTION_RE, '').replace(/\s{2,}/g, ' ').trim();

export type TtsClip = { audio: ArrayBuffer; alignment: unknown; normalized_alignment: unknown; durMs: number };

let api = '';
let voiceId = '';
let mode: 'eleven' | 'perxona' = 'eleven';
let gen = 0;
let chain: Promise<void> = Promise.resolve();
const cache = new Map<string, Promise<TtsClip>>();
let onSpeak: (text: string) => void = () => {};
let ttsOfflineUntil = 0;

export function configure(o: { api: string; voiceId: string; mode: 'eleven' | 'perxona'; onSpeak?: (t: string) => void }) {
  api = o.api; voiceId = o.voiceId; mode = o.mode; if (o.onSpeak) onSpeak = o.onSpeak;
  ttsOfflineUntil = 0;
  lipsync.arm();
}
export const getMode = () => mode;

const post = (body: object) => fetch(`${api}/api/tts`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const b64 = (s: string) => { const bin = atob(s), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u.buffer; };

async function requestClip(text: string): Promise<TtsClip> {
  if (Date.now() < ttsOfflineUntil) throw new Error('tts offline');
  let r: Response;
  try {
    r = await post({ text, voiceId, timestamps: true });
  } catch (e) {
    ttsOfflineUntil = Date.now() + 45_000;
    throw e;
  }
  if (r.ok) {
    ttsOfflineUntil = 0;
    const j = await r.json().catch(() => null);
    if (j?.audio_base64) return { audio: b64(j.audio_base64), alignment: j.alignment ?? null, normalized_alignment: j.normalized_alignment ?? null, durMs: j.durMs ?? 0 };
  }
  if (r.status >= 500 || r.status === 404) {
    ttsOfflineUntil = Date.now() + 45_000;
    throw new Error(`tts ${r.status}`);
  }
  tel.error('tts_timestamps', `tts ${r.status}`); // no alignment: plain MP3 fallback for 400/422
  const r2 = await post({ text, voiceId });
  if (!r2.ok) {
    if (r2.status >= 500) ttsOfflineUntil = Date.now() + 45_000;
    throw new Error(`tts ${r2.status}`);
  }
  ttsOfflineUntil = 0;
  return { audio: await r2.arrayBuffer(), alignment: null, normalized_alignment: null, durMs: 0 };
}

/** Audio + alignment for one line (cached; the cached buffer is never handed out, clips copy it). */
export function fetchClip(text: string): Promise<TtsClip> {
  if (Date.now() < ttsOfflineUntil) return Promise.reject(new Error('tts offline'));
  const key = `${voiceId}|${text}`;
  let p = cache.get(key);
  if (!p) {
    const t0 = performance.now();
    p = requestClip(text).then((c) => { tel.log('tts_request', { text: tel.clip(text, 200), ms_to_audio: Math.round(performance.now() - t0) }); return c; });
    p.catch((e) => { cache.delete(key); if (Date.now() >= ttsOfflineUntil) tel.error('tts', e); });
    cache.set(key, p);
    if (cache.size > 40) cache.delete(cache.keys().next().value!);
  }
  return p;
}
export function fetchTts(text: string): Promise<ArrayBuffer> {
  return fetchClip(text).then((c) => c.audio.slice(0));
}

/** Split long replies into sentences so the first one starts sooner. */
function splitLines(text: string): string[] {
  const parts = text.match(/[^.!?。！？]+[.!?。！？]+["')\]]*\s*|[^.!?。！？]+$/g) ?? [text];
  const lines: string[] = [];
  for (const p of parts) {
    const s = p.trim(); if (!s) continue;
    if (lines.length && (lines[lines.length - 1].length < 40 || stripCues(s).length < 12)) lines[lines.length - 1] += ' ' + s;
    else lines.push(s);
  }
  return lines;
}

export function say(text: string) {
  const g = gen;
  for (const line of splitLines(text)) {
    const plain = stripCues(line);
    if (!plain) { // cue-only chunk (e.g. a trailing "[MOTION wave:1]"): play the gesture once the speech before it has been heard
      const id = line.match(/\[MOTION ([^\s:\]]+)/)?.[1];
      if (id) chain = chain.then(async () => { await lipsync.idle(); if (g === gen) await presenter.playMotion(id).catch(() => {}); });
      continue;
    }
    if (mode === 'eleven' && Date.now() < ttsOfflineUntil) { onSpeak(plain); continue; }
    tel.queued(plain);
    const clip = mode === 'eleven' ? fetchClip(plain) : null; // prefetch: starts now, while earlier lines are still playing
    clip?.catch(() => {});
    chain = chain.then(async () => {
      if (g !== gen) return;
      if (mode === 'perxona') {
        await lipsync.idle();
        if (g !== gen) return;
        presenter.muteAudio(false);
        onSpeak(plain);
        if (await presenter.speakNative(line)) return;
      }
      try {
        const c = await (clip ?? fetchClip(plain));
        if (g !== gen) return;
        // resolves once scheduled (right behind the previous clip on the audio clock), not when finished: that keeps playback gapless
        await lipsync.enqueue({ ...c, text: line, onStart: () => onSpeak(plain) });
      } catch (e) {
        onSpeak(plain);
        if (Date.now() >= ttsOfflineUntil) state.log('[tts] failed', e);
      }
    });
  }
  return chain.then(() => lipsync.idle());
}

export function interrupt() {
  gen++;
  chain = Promise.resolve();
  lipsync.stop();
  presenter.interrupt();
}
