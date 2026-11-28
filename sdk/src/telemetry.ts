// Session telemetry: buffers small JSON events and ships them to POST {api}/api/log (every 2 s and on pagehide).
// Never throws, never blocks; a no-op until init() runs and when the snippet has data-telemetry="off".
type Ev = { t: number; type: string; [k: string]: unknown };

const FLUSH_MS = 2000;
const MAX_BUF = 600;
const MAX_CHUNK = 40_000; // serialized bytes per request (server limit is 64 KB)
const INTERIM_MS = 1000;

let enabled = false;
let url = '';
let sid = '';
let t0 = 0;
let buf: Ev[] = [];
let interim = '';
let interimTimer = 0;
let lastFinalAt = 0;
let turnAt = 0;       // start of the current turn (stt_final or typed input); cleared by the first speak_start
let speaking = false;
let speakText = '';
const turnLines = new Set<string>(); // lines handed to TTS since the current turn began

const rid = () => {
  try { return crypto.randomUUID().replace(/-/g, '').slice(0, 16); } catch { return Math.random().toString(36).slice(2, 10) + Date.now().toString(36); }
};
export const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n) + '…' : s);
/** Strings are clipped; objects are kept as-is unless their JSON is too long (then clipped to a string). */
export function cap(v: unknown, n: number): unknown {
  try {
    if (typeof v === 'string') return clip(v, n);
    if (v && typeof v === 'object') { const j = JSON.stringify(v); return j.length > n ? clip(j, n) : v; }
  } catch {}
  return v;
}

export function init(o: { api: string; off?: boolean }) {
  try {
    if (o.off || enabled) return;
    enabled = true;
    url = `${o.api}/api/log`;
    sid = rid();
    t0 = Date.now();
    log('session_start', { page: location.href, ua: navigator.userAgent });
    window.setInterval(flush, FLUSH_MS);
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); });
    window.addEventListener('error', (e) => error('window', e.message));
    window.addEventListener('unhandledrejection', (e) => error('promise', String((e.reason as Error)?.message ?? e.reason)));
  } catch { enabled = false; }
}

export const sessionId = () => sid;

export function log(type: string, data: Record<string, unknown> = {}) {
  if (!enabled) return;
  try {
    buf.push({ t: Date.now() - t0, type, ...data });
    if (buf.length > MAX_BUF) buf.splice(0, buf.length - MAX_BUF);
  } catch {}
}

export function error(where: string, message: unknown) {
  log('error', { where, message: clip(String((message as Error)?.message ?? message), 400) });
}

function send(events: Ev[]) {
  try {
    const body = JSON.stringify({ sessionId: sid, page: location.pathname + location.hash, ua: navigator.userAgent, t0, events });
    try { if (navigator.sendBeacon?.(url, new Blob([body], { type: 'text/plain;charset=UTF-8' }))) return; } catch {}
    fetch(url, { method: 'POST', body, keepalive: true, headers: { 'Content-Type': 'text/plain;charset=UTF-8' } }).catch(() => {});
  } catch {}
}

export function flush() {
  if (!enabled) return;
  try {
    flushInterim();
    if (!buf.length) return;
    const evs = buf; buf = [];
    let cur: Ev[] = [], size = 0;
    for (const e of evs) {
      const n = JSON.stringify(e).length;
      if (cur.length && size + n > MAX_CHUNK) { send(cur); cur = []; size = 0; }
      cur.push(e); size += n;
    }
    if (cur.length) send(cur);
  } catch {}
}

// --- speech in -------------------------------------------------------------
function flushInterim() {
  clearTimeout(interimTimer); interimTimer = 0;
  if (interim) { log('stt_interim', { text: clip(interim, 300) }); interim = ''; }
}
/** Throttled: only the latest interim text is kept and emitted once per second. */
export function sttInterim(text: string) {
  if (!enabled) return;
  interim = text;
  if (!interimTimer) interimTimer = window.setTimeout(flushInterim, INTERIM_MS);
}
export function sttFinal(text: string, droppedEcho = false, echo?: Record<string, unknown>) {
  if (!enabled) return;
  clearTimeout(interimTimer); interimTimer = 0; interim = '';
  log('stt_final', { text: clip(text, 500), ...(droppedEcho ? { dropped_echo: true, ...(echo ? { echo } : {}) } : {}) });
  if (!droppedEcho) lastFinalAt = Date.now();
}
/** What the page hands to the agent. Starts the latency clock (from the stt_final if it just happened). */
export function userSend(text: string) {
  if (!enabled) return;
  const n = Date.now();
  turnAt = n - lastFinalAt < 300 ? lastFinalAt : n;
  turnLines.clear();
  log('user_send', { text: clip(text, 500) });
}

// --- speech out ------------------------------------------------------------
/** The line the TTS queue is about to speak (used as the text of the next speak_start). */
export function setSpeechText(t: string) { speakText = t; }
/** A line was handed to the TTS queue (after the user's message). */
export function queued(t: string) { if (enabled && turnAt) turnLines.add(t); }
export function speakStart() {
  if (!enabled) return;
  // Only count speech that belongs to this turn (an older queued line may still be starting).
  if (turnAt && turnLines.has(speakText)) { log('latency', { speech_final_to_first_audio_ms: Date.now() - turnAt, text: clip(speakText, 80) }); turnAt = 0; }
  if (speaking) return;
  speaking = true;
  log('speak_start', { text: clip(speakText, 300) });
}
export function speakEnd() {
  if (!enabled || !speaking) return;
  speaking = false;
  log('speak_end');
}
export function bargeIn() {
  if (!enabled) return;
  log('barge_in');
  speakEnd();
}
