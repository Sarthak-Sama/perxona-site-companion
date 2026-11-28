// Lip-sync lab (public/avatar-lab.html): same boot as the operator (config -> presenter), none of its UI.
// Speaks a test sentence in each body mode, with a LEAD_MS slider, a live viseme meter and the audible-vs-currentTime delta.
import * as presenter from './voice/presenter';
import * as lipsync from './voice/lipsync';
import * as tts from './voice/ttsQueue';
import { VISEMES } from './voice/visemes';
import type { Config } from './types';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const mouthKinds = ['aa', 'ih', 'ou', 'ee', 'oh'];
let cfg: Config;
let started = false;
let lastOnset = 0;       // perf ms of the last audible onset (our audio)
let lastText = '';
let lastPlain = '';
let lastMode: lipsync.BodyMode = 'none';
let lastLead = 40;
let perfLag: number | null = null;

const status = (t: string) => { $('status').textContent = t; };

// meter bars
const bars = mouthKinds.map((v) => {
  const row = document.createElement('div'); row.className = 'bar';
  row.innerHTML = `<b>${v}</b><i><u></u></i><span>0.00</span>`;
  $('meter').append(row);
  return { u: row.querySelector('u') as HTMLElement, s: row.querySelector('span') as HTMLElement, row };
});

function renderText(ci: number) {
  const el = $('line');
  if (!lastPlain) { el.textContent = ''; return; }
  if (el.dataset.t !== lastPlain) { el.dataset.t = lastPlain; el.innerHTML = [...lastPlain].map((c) => `<span>${c.replace('<', '&lt;')}</span>`).join(''); }
  const kids = el.children;
  const prev = el.querySelector('.on'); if (prev) prev.classList.remove('on');
  if (ci >= 0 && kids[ci]) kids[ci].classList.add('on');
}

function frame() {
  const s = lipsync.stats;
  VISEMES.forEach((_, i) => { bars[i].u.style.width = `${Math.round(s.weights[i] * 100)}%`; bars[i].s.textContent = s.weights[i].toFixed(2); bars[i].row.classList.toggle('top', s.viseme === VISEMES[i]); });
  $('closed').classList.toggle('on', s.viseme === 'closed');
  $('level').style.width = `${Math.round(Math.min(1, s.level) * 100)}%`;
  const p = lipsync.probe();
  $('clock').textContent = p.state === 'none' ? 'no audio context yet'
    : `ctx ${p.state} | currentTime - audible = ${p.deltaMs.toFixed(1)} ms | outputLatency ${p.outputLatencyMs.toFixed(1)} ms, baseLatency ${p.baseLatencyMs.toFixed(1)} ms | ${p.viaTimestamp ? 'getOutputTimestamp()' : 'fallback (currentTime - latencies)'}`;
  $('lag').textContent = perfLag === null ? '-' : `${Math.round(perfLag)} ms${perfLag > 150 ? ' (over 150 ms: body motion starts late, prefer motion-only)' : ''}`;
  renderText(s.ci);
  requestAnimationFrame(frame);
}

async function boot() {
  try {
    cfg = await fetch('/api/config').then((r) => r.json());
  } catch (e) { status(`config failed: ${(e as Error).message}`); return; }
  tts.configure({ api: '', voiceId: cfg.defaultVoiceId, mode: 'eleven' });
  const sel = $<HTMLSelectElement>('motion');
  for (const m of cfg.motions ?? []) sel.append(new Option(m.name || m.id, m.id));
  presenter.mount($('stage'));
  presenter.loadEngine(cfg).then(() => status('engine loaded, press Start')).catch((e) => status(`presenter engine: ${e.message}`));
  presenter.getElement()?.addEventListener('PERFORMANCE_START', () => { perfLag = performance.now() - lastOnset; });
  presenter.getElement()?.addEventListener('PRESENTER_STATUS', (e: any) => status(`presenter ${e.detail?.status ?? ''} ${e.detail?.message ?? ''}`));
  lipsync.on((e) => { if (e.type === 'start') { lastOnset = e.audiblePerf; perfLag = null; } });
  requestAnimationFrame(frame);
  $('start').addEventListener('click', start);
  document.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((b) => b.addEventListener('click', () => speak(b.dataset.mode as lipsync.BodyMode)));
  $('stop').addEventListener('click', () => { tts.interrupt(); status('stopped'); });
  const lead = $<HTMLInputElement>('lead');
  lead.addEventListener('input', () => { lipsync.setLeadMs(+lead.value); $('leadv').textContent = `${lead.value} ms`; });
  lipsync.setLeadMs(+lead.value); $('leadv').textContent = `${lead.value} ms`;
  document.querySelectorAll<HTMLButtonElement>('[data-vote]').forEach((b) => b.addEventListener('click', () => vote(b.dataset.vote!)));
  loadVotes();
  (window as any).__lab = { lipsync, presenter, tts, speak };
}

async function start() {
  if (started) return; started = true;
  $('start').setAttribute('disabled', '');
  status('starting...');
  presenter.unlock(); // synchronous in the gesture; retried after Ready
  await lipsync.unlock();
  presenter.init(cfg).then((ok) => { status(ok ? 'avatar ready' : 'avatar unavailable: audio and meter still work'); if (ok) presenter.retryUnlock(); });
  document.querySelectorAll<HTMLButtonElement>('[data-mode], #stop').forEach((b) => b.removeAttribute('disabled'));
}

async function speak(mode: lipsync.BodyMode) {
  await start();
  tts.interrupt();
  lipsync.setBodyMode(mode);
  lastMode = mode; lastLead = lipsync.config.LEAD_MS;
  const cue = $<HTMLSelectElement>('motion').value;
  const plain = $<HTMLInputElement>('text').value.trim();
  const text = cue ? `[MOTION ${cue}:1] ${plain}` : plain;
  lastText = text; lastPlain = tts.stripCues(text);
  status(`fetching TTS (${mode})...`);
  try {
    const clip = await tts.fetchClip(lastPlain);
    status(`speaking (${mode}), lead ${lastLead} ms`);
    await lipsync.enqueue({ ...clip, text, onStart: () => status(`audible (${mode})`) });
  } catch (e) { status(`failed: ${(e as Error).message}`); }
}

// human judgement log
const KEY = 'pxo-lab-votes';
let votes: { mode: string; lead: number; vote: string; lag: number | null; at: string }[] = [];
function loadVotes() { try { votes = JSON.parse(localStorage.getItem(KEY) || '[]'); } catch {} renderVotes(); }
function vote(v: string) {
  votes.unshift({ mode: lastMode, lead: lastLead, vote: v, lag: perfLag === null ? null : Math.round(perfLag), at: new Date().toLocaleTimeString() });
  votes = votes.slice(0, 50);
  try { localStorage.setItem(KEY, JSON.stringify(votes)); } catch {}
  renderVotes();
}
function renderVotes() {
  $('votes').innerHTML = votes.map((x) => `<tr><td>${x.at}</td><td>${x.mode}</td><td>${x.lead} ms</td><td>${x.vote}</td><td>${x.lag ?? '-'}</td></tr>`).join('') || '<tr><td colspan="5">nothing judged yet</td></tr>';
}

boot();
