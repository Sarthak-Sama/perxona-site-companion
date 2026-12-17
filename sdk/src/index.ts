import type { Config, LoadedManifest } from './types';
import { clean, state } from './state';
import { buildUi } from './ui';
import * as presenter from './voice/presenter';
import * as tts from './voice/ttsQueue';
import * as lipsync from './voice/lipsync';
import * as stt from './voice/stt';
import * as agent from './voice/agent';
import { runLocalFallback, resetLocalFallback } from './voice/localFallback';
import { clientTools, hooks, tools } from './tools';
import { buildPrompt, FIRST_MESSAGE } from './prompt';
import { YES_RE, NO_RE, hasPending, noteUserYes, noteUserNo } from './dom/guard';
import { clearSpotlight, dismissChip } from './dom/spotlight';
import { currentRoute } from './dom/snapshot';
import * as dom from './dom/snapshot';
import { resolve, search } from './dom/resolve';
import { reveal } from './dom/reveal';
import { explore } from './explore/explore';
import * as tel from './telemetry';
import { loadManifest, watchRoutes, manifestInfo } from './manifest';
import * as session from './session';
import { createPersona } from './avatar/persona';
import { checkEcho, stripMotion } from './voice/echo';

const script = (document.currentScript as HTMLScriptElement | null) ?? document.querySelector<HTMLScriptElement>('script[src*="operator.js"]');
const ds: Record<string, string | undefined> = { ...(script?.dataset ?? {}) };
// URL overrides (used by the builder's "Open in demo"): ?pxo-manifest=…&pxo-voice=…&pxo-avatar=…&pxo-scene=…
for (const [k, v] of new URLSearchParams(location.search)) {
  const m = k.match(/^pxo-(manifest|voice|avatar|scene|voice-mode|personality)$/);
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

const DEMO_FALLBACKS = [
  'Switch to dark mode',
  'Who have I blocked?',
  'Show API keys',
  'Cancel my plan',
];

function cleanChipText(s: string): string {
  return clean(s).replace(/^([A-Z])\s?\1(?=[a-z])/, '$1');
}

/** Derive 3–4 concise, route-aware quick-decree chips from the loaded manifest. */
function suggestCommands(m: LoadedManifest, route: string): string[] {
  const picks: string[] = [];
  const seen = new Set<string>();
  const add = (raw?: string) => {
    const t = cleanChipText(raw ?? '');
    if (!t || t.length > 36) return;
    const k = t.toLowerCase();
    if (seen.has(k)) return;
    seen.add(k);
    picks.push(t);
  };

  const views = m.views ?? [];
  const hasId = (id: string) => m.controls.some((c) => c.id === id);
  const isDemo = hasId('theme-dark-mode') && hasId('blocked-accounts-toggle') && hasId('cancel-subscription');

  // 1. Current-route contextual suggestion when on a distinct sub-page (avoid duplicating the core demo chips)
  if (route && route !== '#/home' && route !== '/') {
    const localViews = views.filter((v) => v.route === route && v.tasks?.length);
    for (const lv of localViews) {
      const task = lv.tasks?.find((t) => !isDemo || !/\b(dark|block|api key|cancel)\b/i.test(t));
      if (task && (!isDemo || /^#\/(store|settings\/profile|settings\/notifications)/.test(route))) {
        add(task);
        break;
      }
    }
  }

  // 2. Signature controls if present on the site (keeps /demo/ ultra crisp)
  if (hasId('theme-dark-mode')) add('Switch to dark mode');
  if (hasId('blocked-accounts-toggle')) add('Who have I blocked?');
  if (hasId('tab-api-keys') || hasId('create-key-open') || hasId('key-create-open')) add('Show API keys');
  if (hasId('cancel-subscription') || hasId('billing-cancel') || hasId('privacy-delete-account')) {
    add((hasId('cancel-subscription') || hasId('billing-cancel')) ? 'Cancel my plan' : 'Delete my account');
  }

  // 3. Enriched view tasks from across the manifest
  if (picks.length < 4 && views.length) {
    for (const v of views) {
      if (picks.length >= 4) break;
      if (v.route === '*') continue;
      for (const task of v.tasks ?? []) {
        add(task);
        if (picks.length >= 4) break;
      }
    }
  }

  // 4. Unenriched fallback: synthesize from controls & routes
  if (picks.length < 4) {
    const sw = m.controls.find((c) => c.role === 'switch' && c.label);
    if (sw) add(`Toggle ${cleanChipText(sw.label)}`);
    const btn = m.controls.find((c) => c.role === 'button' && !c.danger && c.label && !/^close/i.test(c.label));
    if (btn) add(`Open ${cleanChipText(btn.label)}`);
    const r = m.routes.find((x) => x.route !== route && x.title);
    if (r) add(`Go to ${cleanChipText(r.title)}`);
    const dng = m.controls.find((c) => c.danger && c.label);
    if (dng) add(cleanChipText(dng.label));
  }

  // 5. Final fallback if manifest is sparse
  for (const fb of DEMO_FALLBACKS) {
    if (picks.length >= 4) break;
    add(fb);
  }
  return picks.slice(0, 4);
}

const DEFAULT_CFG: Config = {
  perxonaPubKey: '', region: '', presenterUrl: '', avatarId: '', sceneId: '',
  voiceMode: 'eleven', defaultVoiceId: '', personality: 'Energetic', motions: [],
};

function humanError(raw: unknown): string {
  const s = clean(typeof raw === 'string' ? raw : (raw as Error)?.message ?? raw);
  if (!s) return 'Something went wrong — please try again.';
  if (/network|failed to fetch|load failed|timeout|upstream|404|5\d\d/i.test(s)) {
    return 'Assistant service offline — using local page controls.';
  }
  return s.replace(/^agent \d+:\s*/i, '').replace(/\{.*\}$/, '').trim().slice(0, 90) || 'Something went wrong — please try again.';
}

async function boot() {
  const q = new URLSearchParams();
  if (ds.avatar) q.set('avatar', ds.avatar);
  if (ds.scene) q.set('scene', ds.scene);
  const [cfg, manifest] = await Promise.all([
    fetch(`${API}/api/config?${q}`).then((r) => (r.ok ? (r.json() as Promise<Config>) : DEFAULT_CFG)).catch(() => DEFAULT_CFG),
    loadManifest(ds, API), // inline > data-manifest > /api/manifest?site=<origin> > passive scan of this page (see manifest.ts)
  ]);
  state.manifest = manifest;
  watchRoutes(() => /[?&]pxo-explore\b/.test(location.search));
  const voiceMode = (ds.voiceMode as Config['voiceMode']) || cfg.voiceMode || 'eleven';
  const voiceId = ds.voice || cfg.defaultVoiceId;

  // Personality trait: Casual | Energetic | Professional (data-personality / ?pxo-personality); picks Perxona's default motions for the avatar.
  const pt = String(ds.personality || cfg.personality || 'Energetic').toLowerCase();
  cfg.personality = pt.charAt(0).toUpperCase() + pt.slice(1);
  if (!['Casual', 'Energetic', 'Professional'].includes(cfg.personality)) cfg.personality = 'Energetic';

  const ui = buildUi();
  ui.setState('offline');
  const hasAvatar = Boolean(cfg.presenterUrl && cfg.perxonaPubKey && cfg.avatarId);
  const persona = createPersona({ motions: cfg.motions ?? [], personality: cfg.personality, stage: ui.motion });
  ui.motion.onArrive = (rect) => persona.point(rect);
  let avatarTap = false; // our "tap to enable avatar voice" pill is up
  if (hasAvatar) {
    presenter.mount(ui.stage);
    presenter.onAvatar((a) => ui.avatar(a));
    presenter.onUnlocked(() => { if (avatarTap && !needTap) { ui.hideTap(); } avatarTap = false; });
    presenter.loadEngine(cfg).catch((e) => state.log('[presenter] engine', e)); // preload at boot; <sv-presenter> is created once it is defined
    // The avatar is a floating character with a call to action next to it, so boot it as soon as the page is idle (data-preinit="off" keeps it for the click).
    if (ds.preinit !== 'off') { const go = () => void presenter.init(cfg); if (ds.preinit !== undefined || /[?&]pxo-preinit\b/.test(location.search)) go(); else setTimeout(go, 600); }
  } else {
    ui.setNoAvatar(true);
  }

  // --- speech output -------------------------------------------------------
  const recentSpoken: { text: string; at: number }[] = [];
  let talkStoppedAt = 0; // when the avatar last went from talking to silent (echo tail window)
  tts.configure({
    api: API, voiceId, mode: voiceMode,
    onSpeak: (t) => { tel.setSpeechText(t); recentSpoken.push({ text: t.toLowerCase(), at: Date.now() }); if (recentSpoken.length > 8) recentSpoken.shift(); },
  });
  presenter.onPerformance((s) => {
    if (s !== 'Talking') talkStoppedAt = Date.now();
    if (s === 'Talking') ui.setState('talking');
    else if (s === 'Idle' || s === 'Listening') ui.setState(busy ? 'thinking' : stt.isOn() ? 'listening' : 'idle');
  });

  // Drive the 5-bar waveform from real ElevenLabs lipsync RMS energy during speech.
  let waveRaf = 0;
  const pumpWave = () => {
    waveRaf = 0;
    if (!lipsync.stats.playing) return;
    ui.setLevel(Math.max(0.22, Math.min(1, lipsync.stats.level * 1.25)));
    waveRaf = requestAnimationFrame(pumpWave);
  };
  lipsync.on((ev) => {
    if (ev.type === 'start') {
      ui.setState('talking');
      if (!waveRaf) waveRaf = requestAnimationFrame(pumpWave);
    } else if (ev.type === 'end' || ev.type === 'stop') {
      if (!lipsync.stats.playing) {
        if (waveRaf) { cancelAnimationFrame(waveRaf); waveRaf = 0; }
        if (!presenter.talking) ui.setState(busy ? 'thinking' : stt.isOn() ? 'listening' : 'idle');
      }
    }
  });

  // Drop motion cues whose id the avatar doesn't have (the LLM sometimes invents them).
  const motionIds = new Set((cfg.motions ?? []).map((x) => x.id));
  const cleanCues = (t: string) => t.replace(/\[MOTION\s+([^\]:\s]+)[^\]]*\]/g, (m, id) => (motionIds.has(id) ? m : '')).replace(/\s{2,}/g, ' ').trim();

  // --- agent ---------------------------------------------------------------
  const ct = clientTools();
  let busy = false;
  let fillerTimer = 0;
  let spokenThisTurn = false; // a sentence has been handed to TTS since the user's last message
  let toolStartedThisTurn = false; // suppress canned "On it." filler once a tool starts
  const setBusy = (b: boolean) => {
    busy = b;
    presenter.setThinking(b);
    persona.think(b);
    if (!presenter.talking && !lipsync.stats.playing) ui.setState(b ? 'thinking' : stt.isOn() ? 'listening' : 'idle');
  };
  agent.configure({
    api: API,
    prompt: buildPrompt(state.manifest, cfg.motions ?? []),
    firstMessage: ds.greeting?.trim() || FIRST_MESSAGE,
    clientTools: ct,
    pageNote: currentRoute,
    // Full text of each LLM turn: caption + event (speech already went out sentence by sentence via onAgentDelta).
    onAgentText: (raw) => {
      persona.noteCue(raw);
      window.dispatchEvent(new CustomEvent('pxo:agent', { detail: stripMotion(raw) }));
      ui.caption(stripMotion(raw)); // never show [MOTION …] cues (also a half-streamed one) in captions
    },
    onAgentDelta: (sentence, full) => {
      persona.noteCue(sentence);
      window.dispatchEvent(new CustomEvent('pxo:delta', { detail: stripMotion(sentence) }));
      spokenThisTurn = true;
      clearTimeout(fillerTimer);
      ui.caption(stripMotion(full));
      tts.say(cleanCues(sentence));
    },
    onDone: () => { clearTimeout(fillerTimer); setBusy(false); persona.done(); session.persist(); },
    onStatus: (s) => { if (s === 'connecting') ui.setState('connecting'); if (s === 'connected') ui.setState(stt.isOn() ? 'listening' : 'idle'); },
    onError: (e) => { clearTimeout(fillerTimer); setBusy(false); ui.activity(humanError(e)); tel.error('agent', e); persona.oops(); },
    onFallback: (text, signal) => {
      clearTimeout(fillerTimer);
      return runLocalFallback(text, ct, signal);
    },
  });
  session.bind(agent.sessionSource(() => stt.isOn()));
  hooks.onToolStart = (name, p) => {
    toolStartedThisTurn = true;
    clearTimeout(fillerTimer);
    setBusy(true);
    ui.activity(TOOL_LABEL[name]?.(p ?? {}) ?? name);
  };
  hooks.onToolEnd = (n, res, params, ms) => {
    persona.toolResult(n, res, params);
    tel.log('tool', { name: n, args: tel.cap(params, 500), result: tel.clip(res, 500), ms });
    if (res.includes('NEEDS_CONFIRMATION')) ui.activity('✋ Waiting for your OK');
  };
  hooks.onChipConfirm = () => { tel.log('confirm', { state: 'yes_chip' }); userSaid('Yes, confirmed. Go ahead.', true); };

  // --- user input ----------------------------------------------------------
  // Echo = the mic picked up the avatar itself. Only while it is talking (or <800 ms after) AND the text is a near-verbatim copy
  // of what it just said (voice/echo.ts). Otherwise it is the user, including a barge-in.
  const echoCheck = (t: string) => checkEcho({ transcript: t, spoken: recentSpoken, speaking: presenter.talking, stoppedAt: talkStoppedAt, now: Date.now() });

  function userSaid(text: string, fromChip = false) {
    const t = text.trim(); if (!t) return;
    if (!fromChip) {
      if (hasPending() && YES_RE.test(t) && !NO_RE.test(t)) { noteUserYes(); tel.log('confirm', { state: 'yes_voice' }); }
      else if (hasPending() && NO_RE.test(t)) { noteUserNo(); dismissChip(); tel.log('confirm', { state: 'no' }); }
    }
    ui.disarmIdleChips();
    ui.resetFeed();
    tel.userSend(t);
    persona.ack();
    if (busy || presenter.talking) { tel.bargeIn(); persona.bargeIn(); agent.abort(); tts.interrupt(); } // barge-in: cancel the in-flight LLM turn and queued speech
    ui.caption('…', t);
    ui.activity('');
    setBusy(true);
    clearTimeout(fillerTimer);
    spokenThisTurn = false;
    toolStartedThisTurn = false;
    // Filler only if neither speech nor any tool call has started by now.
    fillerTimer = window.setTimeout(() => {
      if (busy && !spokenThisTurn && !toolStartedThisTurn && !presenter.talking) {
        tel.log('filler');
        tts.say('On it.');
      }
    }, 1400);
    agent.send(t).catch((e) => { setBusy(false); ui.activity(humanError(e)); tel.error('send', e); });
  }

  // --- context-aware quick-decree chips ------------------------------------
  const refreshSuggestions = () => {
    ui.setSuggestions(suggestCommands(state.manifest as LoadedManifest, currentRoute()), (cmd) => {
      if (!started) void start().then(() => userSaid(cmd));
      else userSaid(cmd);
    });
  };
  refreshSuggestions();
  window.addEventListener('hashchange', refreshSuggestions);
  window.addEventListener('popstate', refreshSuggestions);

  let sttGaveUp = false; // unsupported browser / denied permission / offline speech: shown once cleanly
  const giveUpOnVoice = (why: string) => {
    ui.showTyping();
    ui.setMic(false);
    if (!busy && !presenter.talking && !lipsync.stats.playing) ui.setState('idle');
    if (sttGaveUp) return;
    sttGaveUp = true;
    ui.activity(why); tel.error('stt', why);
  };
  function startMic() {
    if (!stt.supported) { giveUpOnVoice('Voice unavailable — type a command or tap a quick decree below'); return; }
    stt.start({
      onFinal: (t) => {
        const echo = echoCheck(t);
        if (echo.echo) { state.log('[stt] dropped echo:', t, echo); tel.sttFinal(t, true, { reason: echo.reason, run: echo.run, ratio: +echo.ratio.toFixed(2), words: echo.words }); return; }
        tel.sttFinal(t);
        userSaid(t);
      },
      onInterim: (t) => { tel.sttInterim(t); persona.hearingNow(); ui.setLevel(0.55 + Math.random() * 0.45); if (!presenter.talking) ui.caption('…', t); agent.activity(); },
      onState: (on) => { ui.setMic(on || stt.isOn()); if (!busy && !presenter.talking && !lipsync.stats.playing) ui.setState(on ? 'listening' : 'idle'); persona.mic(on || stt.isOn()); },
      onError: (e) => {
        if (e === 'not-allowed' || e === 'service-not-allowed' || e === 'network' || e === 'audio-capture') {
          if ((e === 'not-allowed' || e === 'service-not-allowed') && needTap) ui.showTap(tapContinue);
          giveUpOnVoice('Mic offline — type a command or tap a quick decree below');
          return;
        }
        tel.error('stt', e);
      },
    });
    ui.setMic(true);
  }

  ui.input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { userSaid(ui.input.value); ui.input.value = ''; }
  });
  ui.mic.addEventListener('click', () => { if (stt.isOn()) { stt.stop(); ui.setMic(false); ui.setState('idle'); } else startMic(); });

  // --- start (user gesture) ------------------------------------------------
  let started = false;
  let needTap = false; // resumed after a reload: audio/mic may still need a user gesture
  async function start() {
    if (started) return; started = true;
    ui.startOverlay.remove();
    ui.setState('connecting');
    if (hasAvatar) {
      presenter.unlock(); // synchronous resumeAudioPlayback() inside the click; init() below unlocks again after Ready
      persona.greet();
      presenter.init(cfg).then(async (ok) => {
        state.log('[presenter] init', ok);
        // Ready arrives long after the click (Safari wants a fresh gesture for audio): if still locked, ask for one tap.
        if (ok && !(await presenter.tryUnlock())) { avatarTap = true; ui.showTap(() => { avatarTap = false; void presenter.tryUnlock(); }); }
      });
    }
    if (voiceMode === 'eleven') tts.fetchTts('On it.').catch(() => {});
    startMic();
    try {
      await agent.start();
      session.activate();
      ui.armIdleChips();
    } catch (e) {
      tel.error('start', e);
      ui.activity(humanError(e));
      ui.setState('offline');
      started = false;
    }
  }
  ui.startOverlay.querySelector('button')!.addEventListener('click', start);

  // --- End: clear the saved session, stop mic/agent/speech, back to the start overlay ------------------------------
  ui.endBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    persona.reset(); session.clear(); stt.stop(); agent.reset(); resetLocalFallback(); tts.interrupt(); presenter.interrupt();
    if (waveRaf) { cancelAnimationFrame(waveRaf); waveRaf = 0; }
    clearTimeout(fillerTimer); needTap = false; ui.hideTap(); ui.setMic(false); setBusy(false);
    dismissChip(); clearSpotlight();
    ui.caption('Session ended. Tap below to start again.'); ui.activity(''); ui.setState('offline'); ui.showStart(); started = false;
  });

  // --- resume after a full page load (multi-page sites, CONTRACT §8 continuity) ----------------------------------------
  // The previous page left an active session: skip the overlay, restore history, don't greet again. Audio/mic may need a tap.
  function tapContinue() { needTap = false; ui.hideTap(); presenter.tryUnlock(); if (saved?.mic && !stt.isOn()) startMic(); }
  const saved = session.load();
  if (saved) {
    started = true; needTap = true;
    ui.startOverlay.remove(); ui.setState('connecting');
    agent.restore(saved.history);
    session.activate();
    if (hasAvatar) {
      presenter.init(cfg).then((ok) => ok && presenter.tryUnlock()).then((ok) => { if (!ok && needTap) ui.showTap(tapContinue); });
    }
    if (saved.mic) startMic();
    ui.setState(stt.isOn() ? 'listening' : 'idle');
    ui.caption('Welcome back.');
    if (saved.pendingTask) { setBusy(true); agent.resume(saved.pendingTask, `${currentRoute()}, "${document.title}"`); }
  }
  ui.input.addEventListener('focus', () => { if (!started) start(); });

  // --- explorer (?pxo-explore): crawl the live site, POST the ManifestV2, show its URL ------------------
  if (/[?&]pxo-explore\b/.test(location.search)) {
    setTimeout(async () => {
      try {
        const m = await explore({ onProgress: (msg) => ui.activity(`🗺 ${msg}`) });
        ui.activity(`🗺 ${m.views.length} views, ${m.controls.length} controls · saving…`);
        const r = await fetch(`${API}/api/manifest`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...m, site: location.origin }) }); // site key: this origin's live site map
        const j = await r.json();
        if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
        console.log('[operator] explorer manifest:', j.url, m);
        ui.activity(`🗺 Site map updated: ${m.views.length} views`);
      } catch (e) { console.warn('[operator] explore failed', e); ui.activity(`⚠️ explore: ${(e as Error).message}`); }
    }, 400);
  }

  (window as any).PerxonaOperator = { explore, tools, say: tts.say, interrupt: tts.interrupt, send: userSaid, state, dom: { ...dom, resolve, search, reveal }, presenter, lipsync, persona, ...(DEBUG ? { runTool: ct } : {}), start, ...(DEBUG ? { noteUserYes } : {}) /* e2e debug only */, manifestInfo };
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();
