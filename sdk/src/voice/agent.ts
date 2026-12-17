// Our own agent loop: OpenAI-style chat (DeepSeek via POST {api}/api/agent, SSE) with client-side tool execution.
// History lives here. The system prompt is built once in configure() and never changes, so the provider's prefix cache hits;
// dynamic state (page route, context notes) rides in the latest user message.
import * as tts from './ttsQueue';
import { state } from '../state';
import { YES_RE, NO_RE } from '../dom/guard';
import * as tel from '../telemetry';
import * as session from '../session';

type ToolFns = Record<string, (p: any, signal: AbortSignal) => Promise<string>>;
type Opts = {
  api: string; prompt: string; firstMessage: string;
  clientTools: ToolFns;
  /** Use a session-scoped transport when running outside the embedded SDK. */
  requestTurn?: (body: string, signal: AbortSignal) => Promise<Response>;
  skipConfirmationRetry?: boolean;
  /** Full assistant text when an LLM turn ends (non-empty only). */
  onAgentText: (t: string) => void;
  /** Each complete sentence as soon as it ends (for TTS); `full` is the turn's text so far (for captions). */
  onAgentDelta?: (sentence: string, full: string) => void;
  /** The whole run (all LLM turns and tool calls) finished, errored or was aborted. */
  onDone?: () => void;
  /** Optional page note (e.g. current route); added to a user message only when it changed. */
  pageNote?: () => string;
  onStatus: (s: string) => void;
  onError: (e: string) => void;
  /** Optional local executor invoked only when /api/agent is unreachable (5xx / 404 / network). */
  onFallback?: (userText: string, signal: AbortSignal) => Promise<string | void> | string | void;
};
type ToolCall = { id: string; type: 'function'; function: { name: string; arguments: string } };
type Msg =
  | { role: 'user'; content: string }
  | { role: 'assistant'; content: string | null; tool_calls?: ToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string };

const MAX_ITER = 8;
// A first-turn reply that only asks for confirmation (no tool call) means the model skipped act; the page's own guard never ran.
const CONFIRM_Q_RE = /\b(go ahead|confirm|are you sure|shall i|should i|proceed)\b[^?]*\?/i;
const RETRY_NOTE = '[system] Do not ask first. Call the act/do_steps tool now; the page will ask for confirmation itself.';
const TRIM_AT = 40;   // trim lazily (in blocks) so the message prefix stays stable between trims
const KEEP = 30;

let opts: Opts;
let system = '';
let history: Msg[] = [];
let pending: string[] = [];
let lastPageNote = '';
let ctl: AbortController | null = null;
let runId = 0;
let running: Promise<void> = Promise.resolve();
let lastUserText = '';
// The assistant message + results of the tool round currently executing (not in `history` until the round completes).
let inflight: { assistant: Msg; done: Msg[]; calls: ToolCall[]; i: number } | null = null;

export function configure(o: Opts) {
  opts = o;
  system = o.prompt; // built once; never rebuilt per request
  history = []; pending = []; lastPageNote = '';
}

/** Drop the oldest messages, always cutting at a user message so tool-call/tool-result pairs stay intact. */
function trim() {
  if (history.length <= TRIM_AT) return;
  let i = history.length - KEEP;
  while (i < history.length && history[i].role !== 'user') i++;
  if (i < history.length) history = history.slice(i);
}

/** Sentence chunker: emits a sentence once its terminator is followed by whitespace (or on flush). */
function makeChunker(emit: (s: string) => void) {
  let buf = '';
  const re = /[.!?。！？]+["')\]]*(\s+|$)/g;
  const drain = (final: boolean) => {
    for (;;) {
      re.lastIndex = 0;
      let cut = -1, m: RegExpExecArray | null;
      while ((m = re.exec(buf))) {
        const end = m.index + m[0].length;
        if (m[1] === '' && !final) break; // terminator at the very end: wait for the next token
        cut = end; break;
      }
      if (cut < 0) break;
      const s = buf.slice(0, cut).trim();
      buf = buf.slice(cut);
      if (s) emit(s);
    }
    if (final) { const s = buf.trim(); buf = ''; if (s) emit(s); }
  };
  return { push: (t: string) => { buf += t; drain(false); }, flush: () => drain(true) };
}

type Turn = { text: string; calls: ToolCall[]; held: string[]; ms: number };

/** hold: from the first sentence ending in "?" onward, don't hand sentences to TTS yet (returned in `held`). */
async function streamTurn(signal: AbortSignal, onText: (full: string) => void, hold: boolean, noTools = false, iter = 1): Promise<Turn> {
  const started = performance.now();
  tel.log('llm_request', { iter });
  const body = JSON.stringify({ system, messages: history, ...(noTools ? { toolChoice: 'none' } : {}) });
  const r = await (opts.requestTurn?.(body, signal) ?? fetch(`${opts.api}/api/agent`, {
    method: 'POST', signal,
    headers: { 'Content-Type': 'application/json' },
    body,
  }));
  if (!r.ok || !r.body) throw new Error(`agent ${r.status}: ${(await r.text().catch(() => '')).slice(0, 300)}`);

  let text = '';
  let gotFirst = false;
  const calls: ToolCall[] = [];
  const held: string[] = [];
  const chunker = makeChunker((s) => {
    if (hold && (held.length || /\?["')\]]*(\s*\[MOTION[^\]]*\])?$/.test(s))) held.push(s);
    else opts.onAgentDelta?.(s, text);
  });
  const reader = r.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  const handle = (line: string) => {
    if (!line.startsWith('data:')) return;
    const data = line.slice(5).trim();
    if (!data || data === '[DONE]') return;
    let j: any;
    try { j = JSON.parse(data); } catch { return; }
    if (j.error) throw new Error(typeof j.error === 'string' ? j.error : j.error.message ?? 'LLM error');
    const d = j.choices?.[0]?.delta;
    if (!d) return;
    if (!gotFirst && ((typeof d.content === 'string' && d.content) || d.tool_calls?.length)) { gotFirst = true; tel.log('llm_first_token', { iter, ms: Math.round(performance.now() - started) }); }
    if (typeof d.content === 'string' && d.content) {
      text += d.content;
      onText(text);
      chunker.push(d.content);
    }
    for (const tc of d.tool_calls ?? []) {
      chunker.flush(); // text is over once tool calls start: speak the last sentence now
      const idx: number = tc.index ?? (tc.id ? calls.length : Math.max(0, calls.length - 1));
      const c = (calls[idx] ??= { id: '', type: 'function', function: { name: '', arguments: '' } });
      if (tc.id) c.id = tc.id;
      if (tc.function?.name) c.function.name += tc.function.name;
      if (typeof tc.function?.arguments === 'string') c.function.arguments += tc.function.arguments;
    }
  };
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let nl: number;
      while ((nl = buf.indexOf('\n')) >= 0) { handle(buf.slice(0, nl).trim()); buf = buf.slice(nl + 1); }
    }
    if (buf.trim()) handle(buf.trim());
  } finally { try { reader.releaseLock(); } catch {} }
  chunker.flush();
  const done = calls.filter(Boolean).map((c, i) => ({ ...c, id: c.id || `call_${Date.now()}_${i}` }));
  return { text: text.trim(), calls: done, held, ms: Math.round(performance.now() - started) };
}

/** The user message (minus [context] lines) is a yes/no answer rather than a new request. */
function isAnswer(m: { content: string }): boolean {
  const t = m.content.split('\n').filter((l) => !l.startsWith('[context]')).join(' ').trim();
  return t.length < 60 && (YES_RE.test(t) || NO_RE.test(t));
}

async function runTool(c: ToolCall, signal: AbortSignal): Promise<string> {
  const fn = opts.clientTools[c.function.name];
  if (!fn) return JSON.stringify({ ok: false, error: `Unknown tool "${c.function.name}"` });
  let args: any = {};
  try { if (c.function.arguments.trim()) args = JSON.parse(c.function.arguments); }
  catch { return JSON.stringify({ ok: false, error: 'Tool arguments were not valid JSON.' }); }
  try { return await fn(args, signal); } catch (e) { return JSON.stringify({ ok: false, error: (e as Error).message }); }
}

function isUpstreamUnavailable(e: unknown): boolean {
  const msg = String((e as Error)?.message ?? e ?? '');
  return /\bagent (404|5\d\d)\b|failed to fetch|networkerror|load failed|network request failed|upstream|timeout|LLM_API_KEY/i.test(msg);
}

async function loop(id: number, c: AbortController, noGuard = false) {
  const live = () => id === runId && !c.signal.aborted;
  let retried = noGuard || !!opts.skipConfirmationRetry; // a resumed run continues a task: the skipped-act guard does not apply
  let mustAsk = false; // a tool returned NEEDS_CONFIRMATION: next turn may only speak the question
  let usedStream = false;
  try {
    for (let i = 0; i < MAX_ITER && live(); i++) {
      trim();
      let turn: Turn;
      let partial = '';
      try {
        // Only the first turn after a fresh request can be a skipped-act confirmation question.
        const first = history[history.length - 1]?.role === 'user' && !isAnswer(history[history.length - 1] as { content: string });
        turn = await streamTurn(c.signal, (t) => { partial = t; usedStream = true; }, first && !retried && !mustAsk, mustAsk, i + 1);
      } catch (e) {
        if (!live()) { if (partial.trim()) history.push({ role: 'assistant', content: partial.trim() }); return; }
        throw e;
      }
      if (!live()) { if (turn.text) history.push({ role: 'assistant', content: turn.text }); return; }
      tel.log('llm_turn', { iter: i + 1, text: tel.clip(turn.text, 1000), tool_calls: turn.calls.map((c) => ({ name: c.function.name, args: tel.cap(c.function.arguments, 300) })), ms: turn.ms, ...(!turn.calls.length && !retried && turn.held.length && CONFIRM_Q_RE.test(turn.text) ? { discarded: true } : {}) });
      if (!turn.calls.length && !retried && turn.held.length && CONFIRM_Q_RE.test(turn.text)) {
        retried = true; // discard the unspoken question and make the model act first
        history.push({ role: 'user', content: RETRY_NOTE });
        continue;
      }
      const full = turn.text;
      for (const s of turn.held) opts.onAgentDelta?.(s, full);
      if (turn.text) opts.onAgentText(turn.text);
      if (!turn.calls.length) { if (turn.text) history.push({ role: 'assistant', content: turn.text }); return; }
      const results: Msg[] = [];
      inflight = { assistant: { role: 'assistant', content: turn.text || null, tool_calls: turn.calls }, done: results, calls: turn.calls, i: 0 };
      mustAsk = false;
      for (const call of turn.calls) {
        inflight.i = results.length;
        const content = !live() ? JSON.stringify({ ok: false, error: 'cancelled: the user interrupted' })
          : mustAsk ? JSON.stringify({ ok: false, error: 'skipped: waiting for the user to confirm the previous step' })
          : await runTool(call, c.signal);
        // A full page navigation started: this page is going away. The pending result is written by the next page (resume()).
        if (session.navigatingTo()) return;
        if (content.includes('NEEDS_CONFIRMATION')) mustAsk = true;
        results.push({ role: 'tool', tool_call_id: call.id, content });
      }
      // push atomically so history never holds an assistant tool_calls message without its results
      history.push(inflight.assistant, ...results);
      inflight = null;
    }
    if (live()) opts.onError('agent stopped after too many steps');
  } catch (e) {
    if (live()) {
      if (!usedStream && opts.onFallback && isUpstreamUnavailable(e)) {
        try {
          const reply = await opts.onFallback(lastUserText, c.signal);
          if (live() && typeof reply === 'string' && reply.trim()) {
            const out = reply.trim();
            history.push({ role: 'assistant', content: out });
            opts.onAgentDelta?.(out, out);
            opts.onAgentText(out);
          }
          return;
        } catch (fe) {
          state.log('[agent] fallback error', fe);
        }
      }
      state.log('[agent] error', e);
      opts.onError((e as Error).message);
    }
  } finally {
    inflight = null;
    if (id === runId) opts.onDone?.();
  }
}

export async function start() {
  opts.onStatus('connected');
  history.push({ role: 'assistant', content: opts.firstMessage });
  opts.onAgentText(opts.firstMessage);
  tts.say(opts.firstMessage);
}

export async function send(text: string) {
  abort();
  await running.catch(() => {});
  lastUserText = text;
  const notes = pending.splice(0);
  const page = opts.pageNote?.() ?? '';
  if (page && page !== lastPageNote) { notes.push(`current page: ${page}`); lastPageNote = page; }
  const content = [...notes.map((n) => `[context] ${n}`), text].join('\n');
  history.push({ role: 'user', content });
  startRun();
}

function startRun(noGuard = false) {
  const c = (ctl = new AbortController());
  const id = ++runId;
  running = loop(id, c, noGuard);
}

// --- session continuity (multi-page sites): see session.ts / CONTRACT §8 ---------------------------------------------
/** State for session.ts. forNavigation adds the in-flight tool round: its assistant message, finished results, and which call navigates. */
export function sessionSource(mic: () => boolean): session.Source {
  return {
    mic,
    snapshot(forNavigation) {
      if (!forNavigation || !inflight) return { history: history.slice() };
      return {
        history: [...history, inflight.assistant, ...inflight.done],
        toolCallId: inflight.calls[inflight.i]?.id,
        skipped: inflight.calls.slice(inflight.i + 1).map((c) => c.id),
      };
    },
  };
}

/** Start over (End button): empty history; the next start() greets again. */
export function reset() { abort(); history = []; pending = []; lastPageNote = ''; lastUserText = ''; inflight = null; }

/** Restore the history saved by the previous page (no greeting, no run). */
export function restore(saved: any[]) { history = saved as Msg[]; }

/**
 * Continue a task across a full page load: answer the tool call that navigated (and skip the rest of its round),
 * add a context note about the new page and run the loop so the model finishes the remaining steps.
 */
export function resume(task: session.PendingTask, page: string) {
  const answered = new Set(history.filter((m): m is Extract<Msg, { role: 'tool' }> => m.role === 'tool').map((m) => m.tool_call_id));
  const last = [...history].reverse().find((m) => m.role === 'assistant' && m.tool_calls?.length) as Extract<Msg, { role: 'assistant' }> | undefined;
  const intent = task.remainingIntent && typeof task.remainingIntent === 'object' ? (task.remainingIntent as Record<string, unknown>) : {};
  for (const call of last?.tool_calls ?? []) {
    if (answered.has(call.id)) continue;
    history.push({ role: 'tool', tool_call_id: call.id, content: call.id === task.toolCallId
      ? JSON.stringify({ ok: true, navigated: task.route, ...intent, note: 'The page was loaded. Continue the user request here; anything listed in "remaining" has NOT been done yet.' })
      : JSON.stringify({ ok: false, error: 'skipped: the page navigated before this call ran; redo it if still needed' }) });
  }
  history.push({ role: 'user', content: `[context] page loaded: ${page}` });
  lastPageNote = opts.pageNote?.() ?? '';
  startRun(true);
}

/** Queue a note for the model; it rides along with the next user message (keeps the cached prefix intact). */
export async function context(text: string) { if (text.trim()) pending.push(text.trim()); }
export function activity() {}

/** Barge-in: cancel the in-flight request and any pending tool loop. */
export function abort() {
  runId++; // detach the old run so its late results/errors are ignored
  ctl?.abort(); ctl = null;
}
export async function stop() { abort(); await running.catch(() => {}); }
