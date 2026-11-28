// Persona: makes the avatar feel like a companion that is alive. It maps what happens (start, the user finishing a sentence, tools
// running, arriving at an element, success, a question, a mistake) to Perxona's own capabilities:
//   - body motions chosen by the `intent:*` / `category:*` / `trait:*` tags of cfg.motions, played with presenter.playMotion (never stacked),
//   - facial expressions (happy / relaxed / surprised / sad / look*) through presenter.setExpressionWeight, smoothed in and out,
//   - listening / thinking postures (presenter.setListening / setThinking),
//   - idle life: glances, a slight camera sway, an occasional idle motion, and the stage's own bob / hop / nod.
// Lip sync owns the mouth: this file never writes aa / ih / ou / ee / oh, never touches `blink`, and never changes muteAudio. Lip sync's
// motion-only body mode fires [MOTION id] cues from the LLM text; noteCue() suppresses persona motions around them so nothing double-fires.
import * as presenter from '../voice/presenter';
import * as tel from '../telemetry';
import type { Stage } from './stage';

type MotionDef = { id: string; name: string; tags?: string[] };
export type Kind = 'greet' | 'approve' | 'celebrate' | 'point' | 'ask' | 'think' | 'oops' | 'idle';
type Entry = { id: string; name: string; intents: string[]; cat: string; dur: number; traits: string[] };

const MOUTH = new Set(['aa', 'ih', 'ou', 'ee', 'oh', 'blink', 'blinkLeft', 'blinkRight']); // owned by lip sync / the engine's blinker
const INTENTS: Record<Exclude<Kind, 'idle'>, RegExp[]> = {
  greet: [/^greeting/, /^welcome/],
  approve: [/^approval/, /^agreement/, /^positive_confirmation/],
  celebrate: [/^celebration/, /^cheering/],
  point: [/^explaining\.demonstration/, /^offering_options/, /^sharing\.information/],
  ask: [/^offering_options/, /^uncertainty/, /^welcome\.invitation/],
  think: [/^uncertainty/, /^insight/],
  oops: [/^apology/, /^uncertainty/],
};
const PRIO: Record<Kind, number> = { oops: 4, ask: 4, celebrate: 3, approve: 3, greet: 2, point: 2, think: 1, idle: 0 };
const MIN_GAP_MS = 1400;

export type PersonaOpts = { motions: MotionDef[]; personality: string; stage?: Stage };

export function createPersona(o: PersonaOpts) {
  const trait = (o.personality || 'Energetic').toLowerCase();
  const entries: Entry[] = o.motions.map((m) => {
    const tags = m.tags ?? [];
    const pick = (p: string) => tags.filter((t) => t.startsWith(p)).map((t) => t.slice(p.length));
    return { id: m.id, name: m.name, intents: pick('intent:'), cat: pick('category:')[0] ?? '', dur: Number(pick('duration:')[0]) || 4000, traits: pick('trait:') };
  });
  const recent: string[] = [];
  const events: { t: number; kind: string; [k: string]: unknown }[] = []; // debug ring buffer (PerxonaOperator.persona.events)
  const note = (kind: string, data: Record<string, unknown> = {}) => {
    events.push({ t: Math.round(performance.now()), kind, ...data }); if (events.length > 200) events.shift();
    tel.log('persona', { event: kind, ...data });
  };

  // --- motions -----------------------------------------------------------------------------------------------
  function choose(kind: Kind): Entry | null {
    let pool: Entry[];
    if (kind === 'idle') pool = entries.filter((e) => e.cat === 'idle');
    else {
      pool = [];
      for (const re of INTENTS[kind]) { pool = entries.filter((e) => e.cat === 'talking' && e.intents.some((i) => re.test(i))); if (pool.length) break; }
    }
    if (!pool.length) return null;
    const maxDur = kind === 'approve' ? 4500 : kind === 'idle' ? 13_000 : 8000;
    const score = (e: Entry) => (e.traits.includes(trait) ? 2 : 0) + (e.dur <= maxDur ? 1.2 : 0) - (recent.includes(e.id) ? 1.5 : 0) + Math.random() * 0.9;
    return [...pool].sort((a, b) => score(b) - score(a))[0];
  }

  let curPrio = -1, until = 0, lastAt = 0, cueUntil = 0, seq = 0;
  const speaking = () => presenter.talking;
  /** Play a motion for `kind` unless something more important (or a text cue) is already on. Returns whether it played. */
  async function play(kind: Kind): Promise<boolean> {
    const now = performance.now(), prio = PRIO[kind];
    const skip = (why: string) => { note('skip', { motion_for: kind, why }); return false; };
    if (!presenter.usable()) return skip('not-usable');
    if (now < cueUntil && prio < 4) return skip('llm-cue');
    if (now < until && prio <= curPrio) return skip('cooldown');
    if (now - lastAt < MIN_GAP_MS && prio < 3) return skip('gap');
    if (speaking() && prio < 2) return skip('speaking');
    const e = choose(kind);
    if (!e) return skip('no-motion');
    lastAt = now; curPrio = prio; until = now + Math.min(e.dur, 6500) * 0.8;
    recent.push(e.id); if (recent.length > 4) recent.shift();
    const my = ++seq;
    note('playMotion', { motion_for: kind, id: e.id, name: e.name, dur: e.dur, intents: e.intents });
    try { await presenter.playMotion(e.id); } catch (err) { tel.error('persona_motion', err); }
    if (my === seq) { /* still the latest motion */ }
    return true;
  }

  // --- expressions: smoothed weights, never touching the mouth -----------------------------------------------------
  type Ex = { cur: number; base: number; pulse: number; hold: number; sent: number };
  const ex = new Map<string, Ex>();
  const exs = (n: string) => { let e = ex.get(n); if (!e) ex.set(n, (e = { cur: 0, base: 0, pulse: 0, hold: 0, sent: 0 })); return e; };
  const known = new Map<string, boolean>(); // does this avatar have the expression?
  const hasEx = (n: string) => {
    if (known.has(n)) return known.get(n)!;
    const el = presenter.getElement() as any;
    if (!el || !presenter.faceReady() || typeof el.getExpressionWeight !== 'function') return true; // not ready: assume yes, re-check later
    let ok = true; try { ok = el.getExpressionWeight(n) !== null; } catch {}
    known.set(n, ok); return ok;
  };
  let exRaf = 0, exLast = 0;
  function exTick(now: number) {
    exRaf = 0;
    const dt = Math.min(0.1, (now - exLast) / 1000 || 0.016); exLast = now;
    let active = false;
    for (const [name, e] of ex) {
      if (e.hold && now > e.hold) { e.pulse = 0; e.hold = 0; }
      const target = Math.max(e.base, e.pulse);
      const k = target > e.cur ? 9 : 2.6; // quick in, slow out
      e.cur += (target - e.cur) * Math.min(1, dt * k);
      if (Math.abs(target - e.cur) < 0.006) e.cur = target;
      const w = Math.round(e.cur * 100) / 100;
      if (w !== e.sent && !MOUTH.has(name) && hasEx(name)) { e.sent = w; presenter.setExpressionWeight(name, w); }
      if (e.cur !== target || e.hold) active = true;
    }
    if (active) exRaf = requestAnimationFrame(exTick);
  }
  const wake = () => { if (!exRaf) { exLast = performance.now(); exRaf = requestAnimationFrame(exTick); } };
  /** A brief expression that fades back to the base level. */
  function emote(name: string, peak: number, holdMs = 1400) {
    if (MOUTH.has(name)) return;
    const e = exs(name); e.pulse = Math.max(e.pulse, peak); e.hold = performance.now() + holdMs;
    note('emote', { name, peak, holdMs }); wake();
  }
  /** A steady mood (0 clears it). */
  function mood(name: string, w: number) { const e = exs(name); if (e.base !== w) { e.base = w; note('mood', { name, w }); wake(); } }

  // --- listening / thinking / hearing ------------------------------------------------------------------------------
  let micOn = false, hearing = false, hearTimer = 0, busy = false, started = false;
  const refreshMood = () => mood('relaxed', micOn && started && !busy && !speaking() ? 0.2 : 0);
  function setHearing(v: boolean) {
    if (hearing === v) return;
    hearing = v; presenter.setListening(v); note(v ? 'listening' : 'listening-off');
    if (v) emote('relaxed', 0.35, 2500);
  }

  // --- idle life -----------------------------------------------------------------------------------------------
  let idleTimer = 0;
  const isIdle = () => !busy && !speaking() && !hearing && !o.stage?.pos.away && !o.stage?.minimized;
  function scheduleIdle() {
    clearTimeout(idleTimer);
    idleTimer = window.setTimeout(() => { if (isIdle()) idleBeat(); scheduleIdle(); }, 8000 + Math.random() * 7000);
  }
  function idleBeat() {
    const r = Math.random();
    const dir = Math.random() < 0.5 ? -1 : 1;
    if (r < 0.4) { glance(dir, 0.55, 1100); note('idle', { what: 'glance', dir }); }
    else if (r < 0.75) { o.stage?.sway(dir * (3 + Math.random() * 3)); glance(dir, 0.35, 900); note('idle', { what: 'sway', dir }); }
    else if (presenter.usable() && !speaking()) { void play('idle'); note('idle', { what: 'motion' }); }
    else { o.stage?.sway(dir * 5); note('idle', { what: 'sway', dir }); }
  }
  /** Look left / right (screen sides) with the eyes: shows only some of the time, since the avatar mostly looks at the camera. */
  function glance(dir: number, w: number, ms: number) {
    const n = dir > 0 ? 'lookRight' : 'lookLeft';
    emote(n, w, ms);
  }

  // --- the event API ---------------------------------------------------------------------------------------------
  let successes = 0, heavy = false, thinkTimer = 0, lastPointAt = 0;
  const api = {
    /** The session started: wave hello. */
    greet() {
      started = true; refreshMood();
      emote('happy', 0.55, 3200); o.stage?.cheer(0.7);
      note('greet');
      let tries = 0; const t0 = performance.now();
      const attempt = async () => { if (await play('greet') || ++tries > 30 || performance.now() - t0 > 12_000) return; setTimeout(attempt, 400); };
      void attempt();
    },
    /** The user finished a sentence: a small nod. */
    ack() { o.stage?.nod(); emote('relaxed', 0.3, 1200); note('ack'); },
    /** The user cut in: a flash of surprise. */
    bargeIn() { emote('surprised', 0.5, 700); note('barge-in'); },
    /** The mic hears the user (interim speech). */
    hearingNow() {
      if (busy) return;
      setHearing(true); clearTimeout(hearTimer); hearTimer = window.setTimeout(() => setHearing(false), 1600);
    },
    /** Mic switched on / off. */
    mic(on: boolean) { micOn = on; if (!on) { clearTimeout(hearTimer); setHearing(false); } refreshMood(); },
    /** The LLM or a tool is running (true) / finished (false). */
    think(on: boolean) {
      busy = on; refreshMood();
      clearTimeout(thinkTimer);
      if (on) { clearTimeout(hearTimer); setHearing(false); thinkTimer = window.setTimeout(function tick() { if (busy && !speaking()) void play('think'); thinkTimer = window.setTimeout(tick, 6500); }, 2600); }
    },
    /** Arrived next to an element it is showing the user: present it. */
    point(rect?: { l: number; t: number; r: number; b: number }) {
      const s = o.stage?.pos; const cx = rect ? (rect.l + rect.r) / 2 : 0;
      const dir = rect && s ? (cx > s.x + s.dw / 2 ? 1 : -1) : 0;
      if (dir) glance(dir, 0.7, 1800);
      emote('happy', 0.3, 1500);
      note('point', { dir });
      // Spotlights come in bursts (find, then act, do_steps...): present with the body at most every 8 s; the eyes still follow.
      if (performance.now() - lastPointAt > 8000) { lastPointAt = performance.now(); void play('point'); }
    },
    /** A tool finished (index.ts calls this from hooks.onToolEnd with the raw result string). */
    toolResult(name: string, res: string, params?: any) {
      let j: any = null; try { j = JSON.parse(res); } catch {}
      if (/NEEDS_CONFIRMATION/.test(res)) return api.ask();
      const failed = j && (j.ok === false || j.error || (name === 'find' && Array.isArray(j.matches) && !j.matches.length));
      if (failed) return api.oops();
      if ((name === 'act' && params?.action !== 'highlight') || name === 'do_steps' || name === 'run_recipe') {
        successes++; if (name === 'do_steps' && Array.isArray(j?.done) && j.done.length > 1) heavy = true;
        emote('happy', 0.45, 1700); o.stage?.cheer(0.45); note('tool-ok', { name });
      }
    },
    /** The agent's turn is over: celebrate if it got something done. */
    done() {
      if (successes > 0) { const big = heavy || successes > 1; api.success(big); }
      successes = 0; heavy = false;
    },
    success(big = false) {
      emote('happy', big ? 0.6 : 0.45, 2400); o.stage?.cheer(big ? 1 : 0.6); note('success', { big });
      void play(big ? 'celebrate' : 'approve');
    },
    /** A destructive step needs the user's OK: an asking gesture. */
    ask() { note('ask'); emote('surprised', 0.25, 900); void play('ask'); },
    /** Something failed / nothing found: apologetic shrug. */
    oops() { note('oops'); emote('sad', 0.3, 1800); void play('oops'); },
    /** An LLM text chunk carries [MOTION id] cues: lip sync fires them at the aligned time, so persona motions step aside. */
    noteCue(text: string) { if (/\[MOTION\s/.test(text)) { cueUntil = performance.now() + 4500; note('cue-seen'); } },
    /** Session ended. */
    reset() {
      started = false; busy = false; successes = 0; heavy = false; clearTimeout(thinkTimer); clearTimeout(hearTimer); setHearing(false); mood('relaxed', 0);
      for (const e of ex.values()) { e.pulse = 0; e.hold = 0; } wake();
    },
    events,
    play,
    emote,
    catalog: () => entries,
  };
  scheduleIdle();
  return api;
}
export type Persona = ReturnType<typeof createPersona>;
