// Lip-sync player. Perxona's own audio is muted; we decode the ElevenLabs MP3, schedule it on OUR AudioContext and drive the
// face every animation frame with presenter.setExpressionWeight(aa|ih|ou|ee|oh).
//
//   mouth shape  <- alignment timeline (visemes.ts), looked up at  AUDIBLE time + LEAD_MS
//   mouth amount <- RMS envelope of the decoded buffer at the same instant (pre-computed, so there is no analyser latency)
//   audible time <- context.getOutputTimestamp() (what the speaker is playing now, includes Bluetooth/device latency),
//                   fallback currentTime - outputLatency - baseLatency
//
// Clips are scheduled back to back on the audio clock (gapless). Fallback: <audio> element + analyser RMS mouth.
import * as presenter from './presenter';
import * as tel from '../telemetry';
import { VISEMES, buildVisemeTimeline, locate, pickAlignment, visemeIndex, type Span, type Alignment } from './visemes';

export type BodyMode = 'silent-present' | 'motion-only' | 'none';
/** Mutable tuning. LEAD_MS: the mouth forms this much before the sound. BODY_MODE: how Perxona's talking body motion is kept.
 *  Default 'motion-only': measured in the lab (headless, real presenter) 'silent-present' starts Perxona's performance 1.5-3 s AFTER our
 *  audio (PERFORMANCE_START), far over the 150 ms budget. 'motion-only' fires [MOTION] cues at their aligned character time instead. */
export const config: { LEAD_MS: number; BODY_MODE: BodyMode } = { LEAD_MS: 40, BODY_MODE: 'motion-only' };
export const setLeadMs = (n: number) => { config.LEAD_MS = Math.max(0, Math.min(300, Number(n) || 0)); };
export const setBodyMode = (m: BodyMode) => { config.BODY_MODE = m; };
try { // ?pxo-lead=60&pxo-body=motion-only (lab / e2e / debugging)
  const q = new URLSearchParams(location.search);
  if (q.has('pxo-lead')) setLeadMs(+q.get('pxo-lead')!);
  const b = q.get('pxo-body');
  if (b === 'silent-present' || b === 'motion-only' || b === 'none') config.BODY_MODE = b;
} catch {}

const PRE_S = 0.05;            // schedule the first clip this far ahead
const ATTACK_TAU = 0.013;      // s, mouth opening
const RELEASE_TAU = 0.021;     // s, mouth closing
const CLOSE_TAU = 0.010;       // s, forced closure (bilabials)
const MAX_OPEN = 0.9;
// ih/ee/ou are narrow shapes on most VRMs (ih looks like a flat line): add a little jaw opening so loudness stays visible
const JAW = [0, 0.3, 0.2, 0.25, 0.1];
const COART = 0.3;             // last 30% of a span blends into the next viseme
const MOUTH_ON = 0.1;          // "first mouth" threshold
const MOTION_RE = /\[MOTION\s+([^\s:\]]+)[^\]]*\]/g;

export type ClipInput = {
  audio: ArrayBuffer;                 // MP3 bytes (not detached: we copy)
  alignment?: unknown; normalized_alignment?: unknown; durMs?: number;
  text: string;                       // may contain [MOTION id:n] cues
  onStart?: () => void;               // fired when the clip becomes audible
};
export type LipEvent =
  | { type: 'weight'; perf: number; viseme: string; weight: number }
  | { type: 'start'; perf: number; id: number; text: string; audiblePerf: number; schedPerf: number; durMs: number; firstSpanMs: number | null; envOnsetMs: number | null; mode: string }
  | { type: 'end'; perf: number; id: number; audiblePerf: number; stopped: boolean }
  | { type: 'stop'; perf: number };

type Env = { hop: number; v: Float32Array; ref: number };
type Clip = {
  id: number; input: ClipInput; mode: 'webaudio' | 'media'; dur: number;
  timeline: Span[]; env: Env | null; cues: { t: number; id: string; fired: boolean }[];
  startAt: number; src?: AudioBufferSourceNode;
  media?: HTMLAudioElement; an?: AnalyserNode; samples?: any; liveLevel: number; mediaRouted: boolean;
  started: boolean; finished: boolean; stopped: boolean; done: () => void;
  schedPerf: number; audiblePerf: number; firstMouth?: number; logged: boolean;
};

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let list: Clip[] = [];
let endTime = 0;
let gen = 0;
let sched: Promise<void> = Promise.resolve();
let pending = 0;
let idleWaiters: (() => void)[] = [];
let nextId = 1;
let raf = 0;
let watchdog = 0;
let lastTickPerf = 0;
let lastAud = 0;
let bodyChain: Promise<unknown> = Promise.resolve();
let bodyGen = 0;
let bodyUsed = false;
const cur = new Float32Array(VISEMES.length);
const sent = new Float32Array(VISEMES.length);
const listeners = new Set<(e: LipEvent) => void>();
export const on = (fn: (e: LipEvent) => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
const emit = (e: LipEvent) => { for (const f of listeners) try { f(e); } catch {} };

/** Live numbers for the lab's meter (mutated in place every frame). */
export const stats = { playing: false, clipId: -1, viseme: '', ci: -1, level: 0, deltaMs: 0, weights: [0, 0, 0, 0, 0] as number[], mouthKind: '' };

// --- audio context -------------------------------------------------------------------------------------------------
function ensureCtx(): AudioContext | null {
  try {
    if (ctx && ctx.state !== 'closed') return ctx;
    const AC = window.AudioContext || (window as any).webkitAudioContext;
    if (!AC) return null;
    ctx = new AC({ latencyHint: 'interactive' });
    master = ctx.createGain();
    master.connect(ctx.destination);
    lastAud = 0; endTime = 0;
    return ctx;
  } catch { return null; }
}
/** Call inside a user gesture (also armed automatically on the first click/keypress). */
export function unlock(): Promise<boolean> {
  const c = ensureCtx();
  if (!c) return Promise.resolve(false);
  return (c.state === 'running' ? Promise.resolve() : c.resume()).then(() => c.state === 'running', () => false);
}
let armed = false;
export function arm() {
  if (armed || typeof document === 'undefined') return; armed = true;
  ensureCtx();
  const on = () => { void unlock().then((ok) => { if (ok) off(); }); };
  const off = () => { for (const t of ['pointerdown', 'keydown']) document.removeEventListener(t, on, true); armed = false; };
  for (const t of ['pointerdown', 'keydown']) document.addEventListener(t, on, true);
}

/** Context time (s) of the sample the listener hears right now. */
export function audibleCtxTime(): number {
  const c = ctx!;
  let t = c.currentTime - (c.outputLatency || 0) - (c.baseLatency || 0);
  try {
    const ts = c.getOutputTimestamp?.();
    if (ts && ts.contextTime! > 0 && ts.performanceTime! > 0) {
      const v = ts.contextTime! + (performance.now() - ts.performanceTime!) / 1000;
      if (v <= c.currentTime + 0.002 && v > c.currentTime - 1) t = v;
    }
  } catch {}
  t = Math.min(t, c.currentTime);
  if (t < lastAud) t = lastAud;
  return (lastAud = t);
}
/** performance.now() timeline instant at which context time t is (or was/will be) audible. */
export function ctxToPerf(t: number): number {
  const c = ctx!;
  try {
    const ts = c.getOutputTimestamp?.();
    if (ts && ts.contextTime! > 0 && ts.performanceTime! > 0) return ts.performanceTime! + (t - ts.contextTime!) * 1000;
  } catch {}
  return performance.now() + (t - audibleCtxTime()) * 1000;
}
/** Diagnostics: how far the audible position is behind currentTime. */
export function probe() {
  if (!ctx) return { state: 'none', currentTime: 0, audible: 0, deltaMs: 0, outputLatencyMs: 0, baseLatencyMs: 0, viaTimestamp: false };
  const ts = ctx.getOutputTimestamp?.();
  const a = audibleCtxTime();
  return { state: ctx.state, currentTime: ctx.currentTime, audible: a, deltaMs: (ctx.currentTime - a) * 1000, outputLatencyMs: (ctx.outputLatency || 0) * 1000, baseLatencyMs: (ctx.baseLatency || 0) * 1000, viaTimestamp: !!(ts && ts.contextTime! > 0) };
}

// --- helpers -------------------------------------------------------------------------------------------------------
function buildEnv(buf: AudioBuffer): Env {
  const sr = buf.sampleRate, ch = buf.getChannelData(0);
  const hop = Math.max(1, Math.round(sr * 0.005)), win = Math.round(sr * 0.02);
  const n = Math.ceil(ch.length / hop) + 1;
  const cs = new Float64Array(ch.length + 1);
  for (let i = 0; i < ch.length; i++) cs[i + 1] = cs[i] + ch[i] * ch[i];
  const v = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    const a = Math.max(0, k * hop - (win >> 1)), b = Math.min(ch.length, k * hop + (win >> 1));
    v[k] = b > a ? Math.sqrt((cs[b] - cs[a]) / (b - a)) : 0;
  }
  const loud = Array.from(v).filter((x) => x > 0.002).sort((x, y) => x - y);
  const ref = Math.max(0.01, loud.length ? loud[Math.floor(loud.length * 0.9)] : 0.05);
  return { hop: hop / sr, v, ref };
}
function envAt(e: Env, t: number): number {
  const x = t / e.hop;
  if (x < 0 || x >= e.v.length - 1) return 0;
  const i = Math.floor(x), f = x - i;
  return (e.v[i] * (1 - f) + e.v[i + 1] * f) / e.ref;
}
const envOnset = (e: Env) => { for (let i = 0; i < e.v.length; i++) if (e.v[i] / e.ref > 0.12) return i * e.hop; return null; };
const smoothstep = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** 16 kHz mono silent WAV of the same duration as the clip. */
export function silentWav(durMs: number, rate = 16000): ArrayBuffer {
  const n = Math.max(1, Math.round((durMs / 1000) * rate));
  const buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
  const s = (o: number, t: string) => { for (let i = 0; i < t.length; i++) v.setUint8(o + i, t.charCodeAt(i)); };
  s(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); s(8, 'WAVE'); s(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true);
  v.setUint16(22, 1, true); v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  s(36, 'data'); v.setUint32(40, n * 2, true);
  return buf;
}

function parseCues(text: string, align: Alignment | null, dur: number): Clip['cues'] {
  const cues: Clip['cues'] = [];
  const strip = (t: string) => t.replace(MOTION_RE, '').replace(/\s{2,}/g, ' ').trim();
  for (const m of text.matchAll(MOTION_RE)) {
    const idx = strip(text.slice(0, m.index)).length;
    const st = align?.character_start_times_seconds;
    const t = st && idx < st.length ? Number(st[idx]) || 0 : Math.max(0, dur - 0.3);
    cues.push({ t: Math.min(t, Math.max(0, dur - 0.1)), id: m[1], fired: false });
  }
  return cues;
}

// --- queue ---------------------------------------------------------------------------------------------------------
function checkIdle() {
  if (list.length || pending) return;
  presenter.setTalking(false);
  const w = idleWaiters; idleWaiters = []; for (const f of w) f();
}
/** Resolves when nothing is scheduled or playing (also after stop()). */
export function idle(): Promise<void> {
  if (!list.length && !pending) return Promise.resolve();
  return new Promise((r) => idleWaiters.push(r));
}
export const isPlaying = () => list.length > 0 || pending > 0;

/**
 * Hand a clip to the player. Resolves as soon as it is SCHEDULED (gapless: it starts exactly where the previous one ends),
 * with `ended` resolving when it has been heard to the end (or was stopped). Decoding starts immediately (prefetch).
 */
export function enqueue(input: ClipInput): Promise<{ ended: Promise<void> }> {
  const g = gen;
  pending++;
  const c0 = ensureCtx();
  const decoded: Promise<AudioBuffer | null> = c0 ? c0.decodeAudioData(input.audio.slice(0)).catch(() => null) : Promise.resolve(null);
  let done!: () => void;
  const ended = new Promise<void>((r) => { done = r; });
  const step = sched.then(async () => {
    try {
      if (g !== gen) { done(); return; }
      const buffer = await decoded;
      if (g !== gen) { done(); return; }
      const align = pickAlignment(input.alignment, input.normalized_alignment);
      const clip: Clip = {
        id: nextId++, input, mode: 'webaudio', dur: buffer?.duration ?? (input.durMs ?? 0) / 1000,
        timeline: buildVisemeTimeline(align), env: null, cues: [], startAt: 0, liveLevel: 0, mediaRouted: false,
        started: false, finished: false, stopped: false, done, schedPerf: performance.now(), audiblePerf: 0, logged: false,
      };
      clip.cues = parseCues(input.text, pickAlignment(input.alignment, null), clip.dur);
      const c = ctx;
      if (buffer && c && c.state !== 'running') await Promise.race([c.resume().catch(() => {}), new Promise((r) => setTimeout(r, 300))]);
      if (g !== gen) { done(); return; }
      if (buffer && c && c.state === 'running') {
        clip.env = buildEnv(buffer);
        const now = c.currentTime;
        clip.startAt = endTime >= now ? endTime : now + PRE_S;   // gapless when queued behind a playing clip
        endTime = clip.startAt + buffer.duration;
        const src = c.createBufferSource();
        src.buffer = buffer; src.connect(master!); clip.src = src;
        src.onended = () => { if (clip.finished) return; const wait = Math.max(0, (clip.startAt + clip.dur - audibleCtxTime()) * 1000); setTimeout(() => finish(clip), wait); };
        list.push(clip);
        src.start(clip.startAt);
        bodyStart(clip);
        ensureLoop();
      } else {
        // decode failed / context not running: plain <audio> + RMS mouth. Sequential: wait for it to finish.
        clip.mode = 'media';
        list.push(clip);
        bodyStart(clip);
        ensureLoop();
        await startMedia(clip);
      }
    } finally { pending--; checkIdle(); }
  });
  sched = step.catch(() => {});
  return step.then(() => ({ ended }));
}

/** Perxona's talking body: a silent clip of the same length, started together with our audio. */
function bodyStart(c: Clip) {
  presenter.muteAudio(true);
  if (config.BODY_MODE !== 'silent-present' || !presenter.usable()) return;
  const wav = silentWav(Math.round(c.dur * 1000));
  bodyUsed = true;
  const bg = bodyGen;
  bodyChain = bodyChain.then(() => (bg === bodyGen ? presenter.presentSilent(wav, c.input.text) : false)).catch(() => false);
}

function startMedia(c: Clip): Promise<void> {
  return new Promise<void>((resolve) => {
    const url = URL.createObjectURL(new Blob([c.input.audio.slice(0)], { type: 'audio/mpeg' }));
    const a = new Audio(url);
    c.media = a;
    const cx = ctx;
    if (cx && cx.state === 'running') {
      try {
        const node = cx.createMediaElementSource(a), an = cx.createAnalyser();
        an.fftSize = 512; node.connect(an); an.connect(master!);
        c.an = an; c.samples = new Float32Array(an.fftSize); c.mediaRouted = true;
      } catch {}
    }
    const end = () => { URL.revokeObjectURL(url); finish(c); resolve(); };
    a.onplaying = () => { if (!c.started) markStarted(c, performance.now()); };
    a.onended = end; a.onerror = end;
    a.onloadedmetadata = () => { if (Number.isFinite(a.duration)) c.dur = a.duration; };
    c.done = ((prev) => () => { prev(); resolve(); })(c.done);
    a.play().catch(end);
  });
}

function markStarted(c: Clip, audiblePerf: number) {
  if (c.started || c.finished) return;
  c.started = true;
  c.audiblePerf = audiblePerf;
  try { c.input.onStart?.(); } catch {}
  presenter.setTalking(true);
  const first = c.timeline.find((s) => s.kind !== 'closed');
  emit({ type: 'start', perf: performance.now(), id: c.id, text: c.input.text, audiblePerf, schedPerf: c.schedPerf, durMs: c.dur * 1000, firstSpanMs: first ? first.start * 1000 : null, envOnsetMs: c.env ? (envOnset(c.env) ?? NaN) * 1000 : null, mode: c.mode });
}

function finish(c: Clip, stopped = false) {
  if (c.finished) return;
  if (!c.started && !stopped) markStarted(c, c.audiblePerf || performance.now());
  c.finished = true; c.stopped = stopped;
  try { c.src?.stop(); } catch {}
  try { c.src?.disconnect(); } catch {}
  if (c.media) { c.media.onended = c.media.onerror = c.media.onplaying = null; try { c.media.pause(); } catch {} }
  try { c.an?.disconnect(); } catch {}
  list = list.filter((x) => x !== c);
  emit({ type: 'end', perf: performance.now(), id: c.id, audiblePerf: c.audiblePerf, stopped });
  if (c.started && !stopped && !c.logged) {
    c.logged = true;
    tel.log('lipsync', {
      clip_ms: Math.round(c.dur * 1000),
      onset_audible_ms: Math.round(c.audiblePerf - c.schedPerf),                          // request -> sound at the speaker
      first_mouth_ms: c.firstMouth === undefined ? null : Math.round(c.firstMouth - c.audiblePerf), // mouth vs sound (negative = mouth first)
      lead_ms: config.LEAD_MS, mode: c.mode, body: config.BODY_MODE,
    });
  }
  c.done();
  checkIdle();
}

/** Interrupt: sound and mouth stop now, weights go to 0, Perxona's performance is cancelled. */
export function stop() {
  gen++; bodyGen++;
  sched = Promise.resolve();
  const was = list; list = []; endTime = 0;
  for (const c of was) { c.finished = false; finish(c, true); }
  cur.fill(0);
  for (let i = 0; i < VISEMES.length; i++) send(i, 0, true);
  if (raf) cancelAnimationFrame(raf); raf = 0; clearTimeout(watchdog);
  stats.playing = false; stats.viseme = ''; stats.level = 0; stats.mouthKind = '';
  if (bodyUsed) { bodyUsed = false; presenter.interrupt(); }
  emit({ type: 'stop', perf: performance.now() });
  checkIdle();
}

// --- per-frame driver ----------------------------------------------------------------------------------------------
function send(i: number, w: number, force = false) {
  if (!force && Math.abs(w - sent[i]) < 0.004 && !(w === 0 && sent[i] !== 0)) return;
  sent[i] = w;
  presenter.setExpressionWeight(VISEMES[i], w);
  if (listeners.size) emit({ type: 'weight', perf: performance.now(), viseme: VISEMES[i], weight: w });
}

function ensureLoop() { if (!raf) { lastTickPerf = performance.now(); raf = requestAnimationFrame(tick); armWatchdog(); } }
function armWatchdog() { clearTimeout(watchdog); watchdog = window.setTimeout(() => { if (performance.now() - lastTickPerf > 150) { if (raf) cancelAnimationFrame(raf); raf = 0; tick(performance.now()); } else armWatchdog(); }, 200); }

let lastFrame = 0;
function tick(ts: number) {
  raf = 0;
  const now = performance.now();
  const dt = lastFrame ? Math.min(0.1, Math.max(0.001, (now - lastFrame) / 1000)) : 0.016;
  lastFrame = now; lastTickPerf = now;
  const lead = config.LEAD_MS / 1000;
  const aud = ctx ? audibleCtxTime() : 0;
  const target = [0, 0, 0, 0, 0];
  let active: Clip | null = null, activeT = 0, activeIdx = -1, activeLevel = 0, closing = false;

  for (const c of [...list]) {
    let pos: number;
    if (c.mode === 'webaudio') pos = aud - c.startAt;
    else if (c.media && c.started) pos = c.media.currentTime - (c.mediaRouted && ctx ? (ctx.outputLatency || 0) + (ctx.baseLatency || 0) : 0);
    else pos = -1;
    if (!c.started && c.mode === 'webaudio' && pos >= 0) markStarted(c, ctxToPerf(c.startAt));
    if (c.mode === 'webaudio' && pos >= c.dur) { finish(c); continue; }
    if (c.started && config.BODY_MODE === 'motion-only') for (const q of c.cues) if (!q.fired && pos >= q.t) { q.fired = true; void presenter.playMotion(q.id).catch(() => {}); }
    const T = pos + lead;
    if (T >= 0 && T < c.dur + 0.02) { active = c; activeT = T; }   // later clips win: the next clip's mouth forms during the previous one's last LEAD ms
  }
  if (active) {
    const c = active, T = activeT;
    activeLevel = c.env ? envAt(c.env, T) : mediaLevel(c);
    const tl = c.timeline;
    if (tl.length) {
      const i = locate(tl, T);
      if (i >= 0) {
        const s = tl[i], nx = tl[i + 1];
        const dur = s.end - s.start;
        let b = 0;
        if (nx && nx.start - s.end < 0.06 && dur > 0.02) b = smoothstep(0, 1, ((T - s.start) / dur - (1 - COART)) / COART);
        activeIdx = s.ci;
        if (s.mouth === 'closed') closing = true;
        else target[visemeIndex(s.mouth)] += s.w * (1 - b);
        if (nx && b > 0 && nx.mouth !== 'closed') target[visemeIndex(nx.mouth)] += nx.w * b;
        stats.mouthKind = s.mouth;
      } else stats.mouthKind = '';
    } else { target[0] = 0.8; stats.mouthKind = 'rms'; }  // no alignment: RMS-driven 'aa'
  }
  for (let i = 1; i < VISEMES.length; i++) target[0] += target[i] * JAW[i];
  // RMS gate + amplitude: the mouth closes in the silences between words and opens wider on louder syllables
  const gate = active ? smoothstep(0.04, 0.14, activeLevel) : 0;
  const amp = 0.3 + 0.7 * Math.min(1, activeLevel);
  let mx = 0, best = -1;
  for (let i = 0; i < VISEMES.length; i++) {
    const tg = closing ? 0 : Math.min(1, target[i] * amp * gate) * MAX_OPEN;
    const tau = tg > cur[i] ? ATTACK_TAU : closing ? CLOSE_TAU : RELEASE_TAU;
    cur[i] += (tg - cur[i]) * (1 - Math.exp(-dt / tau));
    if (cur[i] < 0.004 && tg === 0) cur[i] = 0;
    send(i, cur[i]);
    stats.weights[i] = cur[i];
    if (cur[i] > mx) { mx = cur[i]; best = i; }
  }
  if (active && active.firstMouth === undefined && mx >= MOUTH_ON) active.firstMouth = now;
  stats.playing = list.length > 0; stats.clipId = active?.id ?? -1; stats.level = activeLevel; stats.ci = activeIdx;
  stats.viseme = mx > 0.02 ? VISEMES[best] : (closing ? 'closed' : '');
  if (ctx) stats.deltaMs = (ctx.currentTime - aud) * 1000;

  if (list.length || pending || mx > 0) { raf = requestAnimationFrame(tick); armWatchdog(); }
  else { stats.playing = false; stats.viseme = ''; clearTimeout(watchdog); lastFrame = 0; }
}

function mediaLevel(c: Clip): number {
  if (c.an && c.samples) {
    c.an.getFloatTimeDomainData(c.samples);
    let e = 0; for (let i = 0; i < c.samples.length; i++) e += c.samples[i] * c.samples[i];
    c.liveLevel = Math.min(1, Math.max(0, (Math.sqrt(e / c.samples.length) - 0.009) * 4.8));
    return c.liveLevel;
  }
  return c.started ? 0.55 + 0.35 * Math.abs(Math.sin(performance.now() / 95)) : 0; // no analyser: a plausible flap
}
