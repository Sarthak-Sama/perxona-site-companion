import type { Config, Manifest } from './types';
import { state } from './state';
import { buildUi } from './ui';
import * as presenter from './voice/presenter';
import * as tts from './voice/ttsQueue';
import * as stt from './voice/stt';
import * as agent from './voice/agent';
import { clientTools, hooks, tools } from './tools';
import { buildPrompt, FIRST_MESSAGE } from './prompt';
import { YES_RE, NO_RE, hasPending, noteUserYes, noteUserNo } from './dom/guard';
import { dismissChip } from './dom/spotlight';
import { currentRoute } from './dom/snapshot';
import * as dom from './dom/snapshot';
import { resolve, search } from './dom/resolve';
import { reveal } from './dom/reveal';
import { explore } from './explore/explore';
import * as tel from './telemetry';

const script = (document.currentScript as HTMLScriptElement | null) ?? document.querySelector<HTMLScriptElement>('script[src*="operator.js"]');
const ds: Record<string, string | undefined> = { ...(script?.dataset ?? {}) };
// URL overrides (used by the builder's "Open in demo"): ?pxo-manifest=…&pxo-voice=…&pxo-avatar=…&pxo-scene=…
for (const [k, v] of new URLSearchParams(location.search)) {
  const m = k.match(/^pxo-(manifest|voice|avatar|scene|voice-mode)$/);
  if (m && v) ds[m[1].replace(/-(\w)/g, (_, c) => c.toUpperCase())] = v;
}
if (new URLSearchParams(location.search).has('pxo-manifest')) delete ds.manifestInline;
const API = (ds.api || (script?.src ? new URL(script.src).origin : location.origin)).replace(/\/$/, '');
tel.init({ api: API, off: ds.telemetry === 'off' });
const DEBUG = ds.debug !== undefined || /pxo-debug/.test(location.search);
state.log = (...a) => { if (DEBUG) console.log('[operator]', ...a); };

const TOOL_LABEL: Record<string, (p: any) => string> = {
  get_page: () => '👀 Looking at the page',
  find: (p) => `🔎 Searching “${p.query}”`,
  go_to: (p) => `🧭 Going to ${p.route}`,
  act: (p) => `👆 ${p.action} ${p.target}${p.value ? ` = ${p.value}` : ''}`,
  read: (p) => `📖 Reading ${p.target || 'page'}`,
  run_recipe: (p) => `⚙️ Recipe ${p.id}`,
  site_map: (p) => `🗺 Browsing ${p.view || 'the site map'}`,
  do_steps: (p) => `⚙️ Running ${Array.isArray(p.steps) ? p.steps.length : ''} steps`,
};

async function loadManifest(): Promise<Manifest | null> {
  try {
    if (ds.manifestInline) return JSON.parse(ds.manifestInline);
    if (ds.manifest) { const r = await fetch(ds.manifest); if (r.ok) return r.json(); }
  } catch (e) { console.warn('[operator] manifest load failed', e); }
  return null;
}

async function boot() {
  const q = new URLSearchParams();
  if (ds.avatar) q.set('avatar', ds.avatar);
  if (ds.scene) q.set('scene', ds.scene);
  const [cfg, manifest] = await Promise.all([
    fetch(`${API}/api/config?${q}`).then((r) => r.json() as Promise<Config>),
    loadManifest(),
  ]);
  if (manifest) state.manifest = manifest;
  else state.manifest = { site: document.title || location.host, routes: [], controls: [] };
  const voiceMode = (ds.voiceMode as Config['voiceMode']) || cfg.voiceMode || 'eleven';
  const voiceId = ds.voice || cfg.defaultVoiceId;

  const ui = buildUi();
  ui.setState('offline');
  presenter.mount(ui.stage);
  presenter.loadEngine(cfg).catch((e) => state.log('[presenter] engine', e));

  // --- speech output -------------------------------------------------------
  const recentSpoken: { text: string; at: number }[] = [];
  tts.configure({
    api: API, voiceId, mode: voiceMode,
    onSpeak: (t) => { tel.setSpeechText(t); recentSpoken.push({ text: t.toLowerCase(), at: Date.now() }); if (recentSpoken.length > 8) recentSpoken.shift(); },
  });
  presenter.onPerformance((s) => {
    if (s === 'Talking') ui.setState('talking');
    else if (s === 'Idle' || s === 'Listening') ui.setState(busy ? 'thinking' : stt.isOn() ? 'listening' : 'idle');
  });

  // Drop motion cues whose id the avatar doesn't have (the LLM sometimes invents them).
  const motionIds = new Set((cfg.motions ?? []).map((x) => x.id));
  const cleanCues = (t: string) => t.replace(/\[MOTION\s+([^\]:\s]+)[^\]]*\]/g, (m, id) => (motionIds.has(id) ? m : '')).replace(/\s{2,}/g, ' ').trim();

  // --- agent ---------------------------------------------------------------
  let busy = false;
  let fillerTimer = 0;
  let spokenThisTurn = false; // a sentence has been handed to TTS since the user's last message
  const setBusy = (b: boolean) => {
    busy = b;
    presenter.setThinking(b);
    if (!presenter.talking) ui.setState(b ? 'thinking' : stt.isOn() ? 'listening' : 'idle');
  };
  agent.configure({
    api: API,
    prompt: buildPrompt(state.manifest, cfg.motions ?? []),
    firstMessage: FIRST_MESSAGE,
    clientTools: clientTools(),
    pageNote: currentRoute,
    // Full text of each LLM turn: caption + event (speech already went out sentence by sentence via onAgentDelta).
    onAgentText: (raw) => {
      window.dispatchEvent(new CustomEvent('pxo:agent', { detail: raw }));
      ui.caption(tts.stripCues(cleanCues(raw)));
    },
    onAgentDelta: (sentence, full) => {
      window.dispatchEvent(new CustomEvent('pxo:delta', { detail: sentence }));
      spokenThisTurn = true;
      clearTimeout(fillerTimer);
      ui.caption(tts.stripCues(cleanCues(full)));
      tts.say(cleanCues(sentence));
    },
    onDone: () => { clearTimeout(fillerTimer); setBusy(false); },
    onStatus: (s) => { if (s === 'connecting') ui.setState('connecting'); if (s === 'connected') ui.setState(stt.isOn() ? 'listening' : 'idle'); },
    onError: (e) => { clearTimeout(fillerTimer); setBusy(false); ui.activity(`⚠️ ${e}`); tel.error('agent', e); },
  });
  hooks.onToolStart = (name, p) => { setBusy(true); ui.activity(TOOL_LABEL[name]?.(p ?? {}) ?? name); };
  hooks.onToolEnd = (n, res, params, ms) => { tel.log('tool', { name: n, args: tel.cap(params, 500), result: tel.clip(res, 500), ms }); window.dispatchEvent(new CustomEvent('pxo:tool', { detail: { name: n, params, ms, res } })); if (res.includes('NEEDS_CONFIRMATION')) ui.activity('✋ Waiting for your OK'); };
  hooks.onChipConfirm = () => { tel.log('confirm', { state: 'yes_chip' }); userSaid('Yes, confirmed. Go ahead.', true); };

  // --- user input ----------------------------------------------------------
  const tokens = (s: string) => s.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((w) => w.length > 2);
  function isEcho(t: string) {
    const recent = recentSpoken.filter((r) => Date.now() - r.at < 15_000).map((r) => r.text).join(' ');
    if (!recent) return false;
    const words = tokens(t); if (!words.length) return false;
    const pool = new Set(tokens(recent));
    const overlap = words.filter((w) => pool.has(w)).length / words.length;
    return overlap >= 0.6 && (presenter.talking || overlap >= 0.85);
  }

  function userSaid(text: string, fromChip = false) {
    const t = text.trim(); if (!t) return;
    if (!fromChip) {
      if (hasPending() && YES_RE.test(t) && !NO_RE.test(t)) { noteUserYes(); tel.log('confirm', { state: 'yes_voice' }); }
      else if (hasPending() && NO_RE.test(t)) { noteUserNo(); dismissChip(); tel.log('confirm', { state: 'no' }); }
    }
    tel.userSend(t);
    if (busy || presenter.talking) { tel.bargeIn(); agent.abort(); tts.interrupt(); } // barge-in: cancel the in-flight LLM turn and queued speech
    ui.caption('…', t);
    ui.activity('');
    setBusy(true);
    clearTimeout(fillerTimer);
    spokenThisTurn = false;
    // Filler only if the model hasn't handed a first sentence to TTS by now and nothing is playing.
    fillerTimer = window.setTimeout(() => { if (busy && !spokenThisTurn && !presenter.talking) { tel.log('filler'); tts.say('On it.'); } }, 1400);
    agent.send(t).catch((e) => { setBusy(false); ui.activity(`⚠️ ${e.message}`); tel.error('send', e); });
  }

  function startMic() {
    stt.start({
      onFinal: (t) => {
        if (isEcho(t)) { state.log('[stt] dropped echo:', t); tel.sttFinal(t, true); return; }
        tel.sttFinal(t);
        userSaid(t);
      },
      onInterim: (t) => { tel.sttInterim(t); if (!presenter.talking) ui.caption('…', t); agent.activity(); },
      onState: (on) => { ui.setMic(on || stt.isOn()); if (!busy && !presenter.talking) ui.setState(on ? 'listening' : 'idle'); presenter.setListening(on); },
      onError: (e) => { tel.error('stt', e); ui.activity(`🎙 ${e}`); if (!stt.supported || e === 'not-allowed') ui.showTyping(); },
    });
    ui.setMic(true);
  }

  ui.input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { userSaid(ui.input.value); ui.input.value = ''; }
  });
  ui.mic.addEventListener('click', () => { if (stt.isOn()) { stt.stop(); ui.setMic(false); ui.setState('idle'); } else startMic(); });

  // --- start (user gesture) ------------------------------------------------
  let started = false;
  async function start() {
    if (started) return; started = true;
    ui.startOverlay.remove();
    ui.setState('connecting');
    await presenter.unlock().catch((e) => state.log('[presenter] unlock', e)); // first await keeps the gesture
    presenter.init(cfg).then((ok) => { state.log('[presenter] init', ok); if (ok) presenter.retryUnlock(); });
    if (voiceMode === 'eleven') tts.fetchTts('On it.').catch(() => {});
    startMic();
    try { await agent.start(); } catch (e) { tel.error('start', e); ui.activity(`⚠️ ${(e as Error).message}`); ui.setState('offline'); started = false; }
  }
  ui.startOverlay.querySelector('button')!.addEventListener('click', start);
  ui.input.addEventListener('focus', () => { if (!started) start(); });

  // --- explorer (?pxo-explore): crawl the live site, POST the ManifestV2, show its URL ------------------
  if (/[?&]pxo-explore\b/.test(location.search)) {
    setTimeout(async () => {
      try {
        const m = await explore({ onProgress: (msg) => ui.activity(`🗺 ${msg}`) });
        ui.activity(`🗺 ${m.views.length} views, ${m.controls.length} controls · saving…`);
        const r = await fetch(`${API}/api/manifest`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(m) });
        const j = await r.json();
        if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
        console.log('[operator] explorer manifest:', j.url, m);
        ui.activity(`🗺 Manifest: ${j.url}`);
      } catch (e) { console.warn('[operator] explore failed', e); ui.activity(`⚠️ explore: ${(e as Error).message}`); }
    }, 400);
  }

  (window as any).PerxonaOperator = { explore, tools, say: tts.say, send: userSaid, state, dom: { ...dom, resolve, search, reveal }, presenter, start, ...(DEBUG ? { noteUserYes } : {}) /* e2e debug only */ };
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();
