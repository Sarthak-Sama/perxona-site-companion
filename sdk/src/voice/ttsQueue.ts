// Sequential speech queue. Fetches TTS for each line immediately (prefetch), plays in order.
import * as presenter from './presenter';
import { state } from '../state';
import * as tel from '../telemetry';

const MOTION_RE = /\[MOTION [^\]]+\]/g;
export const stripCues = (t: string) => t.replace(MOTION_RE, '').replace(/\s{2,}/g, ' ').trim();

let api = '';
let voiceId = '';
let mode: 'eleven' | 'perxona' = 'eleven';
let gen = 0;
let chain: Promise<void> = Promise.resolve();
const cache = new Map<string, Promise<ArrayBuffer>>();
let onSpeak: (text: string) => void = () => {};

export function configure(o: { api: string; voiceId: string; mode: 'eleven' | 'perxona'; onSpeak?: (t: string) => void }) {
  api = o.api; voiceId = o.voiceId; mode = o.mode; if (o.onSpeak) onSpeak = o.onSpeak;
}
export const getMode = () => mode;

export function fetchTts(text: string): Promise<ArrayBuffer> {
  const key = `${voiceId}|${text}`;
  let p = cache.get(key);
  if (!p) {
    const t0 = performance.now();
    p = fetch(`${api}/api/tts`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, voiceId }) })
      .then((r) => { if (!r.ok) throw new Error(`tts ${r.status}`); return r.arrayBuffer(); })
      .then((b) => { tel.log('tts_request', { text: tel.clip(text, 200), ms_to_audio: Math.round(performance.now() - t0) }); return b; });
    p.catch((e) => { cache.delete(key); tel.error('tts', e); });
    cache.set(key, p);
    if (cache.size > 40) cache.delete(cache.keys().next().value!);
  }
  return p.then((b) => b.slice(0)); // presenter may detach the buffer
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
    if (!plain) { // cue-only chunk (e.g. a trailing "[MOTION wave:1]"): just play the gesture in order
      const id = line.match(/\[MOTION ([^\s:\]]+)/)?.[1];
      if (id) chain = chain.then(() => (g === gen ? presenter.playMotion(id).catch(() => {}) : undefined));
      continue;
    }
    tel.queued(plain);
    const audio = mode === 'eleven' ? fetchTts(plain) : null;
    audio?.catch(() => {});
    chain = chain.then(async () => {
      if (g !== gen) return;
      onSpeak(plain);
      if (mode === 'perxona') {
        if (await presenter.speakNative(line)) return;
      }
      try {
        const buf = await (audio ?? fetchTts(plain));
        if (g !== gen) return;
        await presenter.speakAudio(buf, line);
      } catch (e) {
        state.log('[tts] failed', e);
      }
    });
  }
  return chain;
}

export function interrupt() {
  gen++;
  chain = Promise.resolve();
  presenter.interrupt();
}
