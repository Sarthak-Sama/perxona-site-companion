// Summarize recent voice sessions from .data/logs (written by api/log.js when running locally).
// Usage: node scripts/sessions.mjs [N=5] [--real] [--all] [--sid <prefix>] [--day YYYY-MM-DD] [--max-lines 120]
//   --all   include page loads with no user activity.  --real  hide headless (Playwright) sessions.   Output is compact on purpose: it is read by an orchestrator.
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const opt = (name, d) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : d; };
const N = Number(args.find((a) => /^\d+$/.test(a)) ?? 5);
const REAL = args.includes('--real');
const SID = opt('--sid', '');
const DAY = opt('--day', '');
const MAX_LINES = Number(opt('--max-lines', 120));
const root = join(new URL('..', import.meta.url).pathname, '.data', 'logs');

const YES = /\b(yes|yeah|yep|yup|sure|confirm(ed)?|do it|go ahead|proceed|ok(ay)?)\b/i;
const clip = (s, n) => { s = String(s ?? '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const sec = (ms) => (ms / 1000).toFixed(1) + 's';
const pct = (a, p) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)]; };
const stat = (a) => (a.length ? `n=${a.length} avg=${Math.round(a.reduce((x, y) => x + y, 0) / a.length)} p50=${pct(a, 50)} p90=${pct(a, 90)}` : 'n=0');
const parseJ = (s) => { try { return typeof s === 'string' ? JSON.parse(s) : s; } catch { return null; } };

// --- load -------------------------------------------------------------------
if (!existsSync(root)) { console.log(`no logs yet (${root}). Use the demo with the SDK loaded; see docs/debugging.md`); process.exit(0); }
const files = [];
for (const day of readdirSync(root)) {
  if (DAY && day !== DAY) continue;
  const d = join(root, day);
  if (!statSync(d).isDirectory()) continue;
  for (const f of readdirSync(d)) if (f.endsWith('.jsonl')) files.push({ path: join(d, f), sid: f.slice(0, -6), mtime: statSync(join(d, f)).mtimeMs });
}
const sessions = [];
for (const f of files.sort((a, b) => b.mtime - a.mtime)) {
  if (SID && !f.sid.startsWith(SID)) continue;
  const ev = readFileSync(f.path, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean).sort((a, b) => a.t - b.t);
  if (!ev.length) continue;
  const start = ev.find((e) => e.type === 'session_start');
  const ua = start?.ua ?? '';
  const s = { sid: f.sid, ev, ua, page: (start?.page ?? '').replace(/^https?:\/\/[^/]+/, ''), headless: /Headless/i.test(ua), ts: ev[0].ts ?? f.mtime };
  if (REAL && s.headless) continue;
  if (!args.includes('--all') && !ev.some((e) => ['user_send', 'stt_final', 'tool', 'error'].includes(e.type))) continue; // page loads that never talked
  sessions.push(s);
  if (sessions.length >= N) break;
}
if (!sessions.length) { console.log('no sessions found' + (REAL ? ' (--real hides headless runs)' : '')); process.exit(0); }

// --- analyse ----------------------------------------------------------------
const all = { lat: [], latReal: [], tool: {}, ft: [], tts: [], llm: [] };
const out = [];
const perSession = [];

for (const s of sessions) {
  const { ev } = s;
  const turnIdx = ev.map((e, i) => (e.type === 'user_send' ? i : -1)).filter((i) => i >= 0);
  const turns = turnIdx.map((i, k) => ({ n: k + 1, start: ev[i], evs: ev.slice(i, turnIdx[k + 1] ?? ev.length), pre: ev.slice(Math.max(0, i - 6), i) }));
  const flags = [];
  const lines = [];
  const errors = ev.filter((e) => e.type === 'error');
  const confirms = ev.filter((e) => e.type === 'confirm');
  const echo = ev.filter((e) => e.type === 'stt_final' && e.dropped_echo);
  const failCount = new Map();
  const noTool = [];
  const noAudio = [];
  const hasAudioEvents = ev.some((e) => e.type === 'speak_start');

  for (const t of turns) {
    const tools = t.evs.filter((e) => e.type === 'tool');
    const llm = t.evs.filter((e) => e.type === 'llm_turn' && !e.discarded);
    const lat = t.evs.find((e) => e.type === 'latency');
    const ft = t.evs.find((e) => e.type === 'llm_first_token');
    const stt = t.pre.reverse().find((e) => e.type === 'stt_final' && !e.dropped_echo && e.text === t.start.text);
    const text = t.start.text;
    if (lat) { all.lat.push(lat.speech_final_to_first_audio_ms); if (lat.text !== 'On it.') all.latReal.push(lat.speech_final_to_first_audio_ms); }
    for (const e of t.evs) {
      if (e.type === 'llm_first_token') all.ft.push(e.ms);
      if (e.type === 'tts_request') all.tts.push(e.ms_to_audio);
      if (e.type === 'llm_turn') all.llm.push(e.ms);
    }
    const toolStr = tools.map((e) => {
      all.tool[e.name] = (all.tool[e.name] ?? []).concat(e.ms);
      const a = e.args ?? {};
      const brief = e.name === 'act' ? `${a.target} ${a.action}${a.value ? '=' + clip(a.value, 14) : ''}` : e.name === 'go_to' ? a.route : e.name === 'find' ? a.query : e.name === 'read' ? a.target : e.name === 'do_steps' ? `${(parseJ(a.steps) ?? a.steps ?? []).length ?? '?'} steps` : '';
      const r = parseJ(e.result) ?? {};
      const conf = /NEEDS_CONFIRMATION/.test(e.result ?? '');
      const bad = !conf && (r.ok === false || r.error);
      if (bad) { const k = `${e.name}[${clip(brief, 30)}]`; failCount.set(k, (failCount.get(k) ?? 0) + 1); }
      return `${e.name}${brief ? `(${clip(brief, 28)})` : ''} ${e.ms}ms${conf ? ' CONFIRM?' : ''}${bad ? ' FAIL:' + clip(r.error ?? '', 36) : ''}`;
    });
    const spoken = t.evs.filter((e) => e.type === 'speak_start').map((e) => e.text);
    const said = clip((llm.map((e) => e.text).filter(Boolean).join(' ') || spoken.join(' ')).replace(/\[MOTION[^\]]*\]?/g, '').replace(/\s{2,}/g, ' ').trim(), 150); // cues are noise here (raw log keeps them)
    const isYesNo = text.length < 40 && (YES.test(text) || /\b(no|nope|cancel|stop)\b/i.test(text));
    if (!tools.length && !isYesNo) noTool.push(t.n);
    if (isYesNo && YES.test(text) && !tools.length && confirms.length) flags.push(`turn ${t.n}: "${clip(text, 20)}" after a confirm request but NO tool call (action not executed?)`);
    if (hasAudioEvents && !lat && llm.some((e) => e.text)) noAudio.push(t.n);
    const via = stt ? 'voice' : /^Yes, confirmed/.test(text) ? 'chip' : 'typed';
    lines.push(` ${t.n}. +${sec(t.start.t)} [${via}] "${clip(text, 70)}"`);
    lines.push(`    ${lat ? `lat=${lat.speech_final_to_first_audio_ms}ms ` : ''}${ft ? `ft=${ft.ms}ms ` : ''}${toolStr.length ? '| ' + toolStr.join(' > ') + ' ' : '| (no tools) '}| "${said}"`);
  }

  // confirmation flow
  const states = confirms.map((c) => c.state);
  const req = states.filter((x) => x === 'requested').length;
  const resolved = states.filter((x) => x !== 'requested').length;
  const confResults = ev.filter((e) => e.type === 'tool' && /NEEDS_CONFIRMATION/.test(e.result ?? '')).length;
  if (req && resolved < req) flags.push(`confirmation: ${req} requested, only ${resolved} answered (yes/no)`);
  if (!req && resolved) flags.push(`confirmation: ${resolved} yes/no without a request`);
  if (req > 2 && confResults > req) flags.push(`confirmation: NEEDS_CONFIRMATION returned ${confResults}x for ${req} request(s) (re-asked?)`);
  for (let i = 1; i < states.length; i++) if (states[i] === 'requested' && states[i - 1] === 'requested') { flags.push('confirmation: re-requested without an answer'); break; }
  if (echo.length) flags.push(`echo drops: ${echo.length} (${echo.slice(0, 3).map((e) => `"${clip(e.text, 25)}"${e.echo ? ` run=${e.echo.run} ratio=${e.echo.ratio}` : ''}`).join(', ')})`);
  if (noTool.length) flags.push(`no tool call in turn(s) ${noTool.join(',')}`);
  if (noAudio.length) flags.push(`no speech started in turn(s) ${noAudio.join(',')}`);
  const rep = [...failCount].filter(([, n]) => n >= 2).map(([k, n]) => `${k} x${n}`);
  if (rep.length) flags.push(`repeated failures: ${rep.join('; ')}`);
  const fillers = ev.filter((e) => e.type === 'filler').length;
  const barge = ev.filter((e) => e.type === 'barge_in').length;
  const pres = ev.filter((e) => e.type === 'presenter' && /fail|reject/i.test(`${e.status} ${e.message}`));
  const unlocked = ev.some((e) => e.type === 'presenter' && e.status === 'unlock_ok');
  if (unlocked) pres.splice(0, pres.length, ...pres.filter((e) => e.status !== 'unlock_failed'));
  if (pres.length) flags.push(`presenter: ${pres.map((e) => e.status).join(',')}`);

  const dur = ev[ev.length - 1].t;
  const time = new Date(s.ts).toTimeString().slice(0, 8);
  const head = `== ${s.sid.slice(0, 4)} ${new Date(s.ts).toISOString().slice(5, 10)} ${time} ${sec(dur)} ${s.page}${s.headless ? ' [headless]' : ''} turns=${turns.length} tools=${ev.filter((e) => e.type === 'tool').length} err=${errors.length} filler=${fillers} barge=${barge}`;
  perSession.push({ head, lines, flags, errors });
}

// --- render (budget lines) ---------------------------------------------------
const overhead = 14 + perSession.length * 3 + perSession.reduce((a, p) => a + Math.min(p.flags.length + p.errors.length, 6), 0);
const budget = Math.max(4, MAX_LINES - overhead);
const per = Math.max(2, Math.floor(budget / perSession.length / 2) * 2); // even: turns take 2 lines
for (const p of perSession) {
  out.push(p.head);
  if (p.lines.length > per) { out.push(...p.lines.slice(0, per - 2), `    … ${(p.lines.length - per + 2) / 2} more turns …`); }
  else out.push(...p.lines);
  for (const e of p.errors.slice(0, 3)) out.push(` ERR +${sec(e.t)} ${e.where}: ${clip(e.message, 100)}`);
  if (p.errors.length > 3) out.push(` ERR … ${p.errors.length - 3} more`);
  for (const f of p.flags.slice(0, 6)) out.push(` FLAG ${f}`);
}
out.push('-- aggregate (' + sessions.length + ' sessions)');
out.push(` speech_final->first_audio ms: ${stat(all.lat)}${all.latReal.length !== all.lat.length ? `  | excl. "On it." filler: ${stat(all.latReal)}` : ''}`);
out.push(` llm first token ms: ${stat(all.ft)} | llm turn ms: ${stat(all.llm)} | tts ms_to_audio: ${stat(all.tts)}`);
const toolRows = Object.entries(all.tool).sort((a, b) => b[1].length - a[1].length).map(([n, a]) => `${n} ${stat(a)}`);
if (toolRows.length) out.push(` tools ms: ${toolRows.join(' | ')}`);
console.log(out.slice(0, MAX_LINES).join('\n'));
