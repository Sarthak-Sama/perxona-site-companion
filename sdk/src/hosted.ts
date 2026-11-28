import type { Config } from './types';
import * as agent from './voice/agent';
import * as lipsync from './voice/lipsync';
import * as presenter from './voice/presenter';
import * as stt from './voice/stt';
import * as tts from './voice/ttsQueue';
import { checkEcho, stripMotion, type Spoken } from './voice/echo';

const get = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const siteForm = get<HTMLFormElement>('site-form');
const siteUrl = get<HTMLInputElement>('site-url');
const accessInput = get<HTMLInputElement>('access-code');
const openButton = get<HTMLButtonElement>('open');
const endButton = get<HTMLButtonElement>('end');
const live = get<HTMLIFrameElement>('live');
const assistant = get('assistant');
const commandForm = get<HTMLFormElement>('command-form');
const command = get<HTMLInputElement>('command');
const mic = get<HTMLButtonElement>('mic');
const collapse = get<HTMLButtonElement>('collapse');
const avatarStage = get('avatar-stage');

type BrowserSession = { token: string; title: string; url: string; liveUrl: string };
type ToolResult = { ok?: boolean; label?: string; url?: string; error?: string };

const endpoint = '/api/hosted-browser';
let session: BrowserSession | undefined;
let opening = false;
let accessCode = '';
let working = false;
let dispatchId = 0;
let listening = false;
let visibleError = false;
const audibleClips = new Set<number>();
let presenterSpeaking = false;
let stoppedAt = 0;
const spoken: Spoken[] = [];

function request(body: object, signal?: AbortSignal) {
  return fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal });
}

async function responseData<T>(response: Response): Promise<T> {
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw new Error(data?.error || 'The hosted demo did not respond.');
  return data;
}

function message(id: string, text = '') {
  const element = get(id);
  element.textContent = text;
  element.hidden = !text;
}

function status() {
  const speaking = presenterSpeaking || audibleClips.size > 0;
  get('voice-status').textContent = speaking ? 'Speaking' : working ? 'Working…' : listening ? 'Listening' : 'Ready';
  presenter.setThinking(working && !speaking);
  presenter.setListening(listening && !speaking);
  mic.setAttribute('aria-pressed', String(listening));
  mic.setAttribute('aria-label', listening ? 'Stop microphone' : 'Start microphone');
}

function address(value: string) {
  const element = get('address');
  element.textContent = element.title = value;
}

presenter.mount(get('avatar'));
presenter.onAvatar(({ phase, pct }) => message('avatar-status', phase === 'ready' ? ''
  : phase === 'error' ? 'Avatar unavailable. Voice and captions are still usable.'
  : phase === 'loading' && pct ? `Loading avatar… ${pct}%` : 'Loading avatar…'));
presenter.onPerformance(state => {
  if (presenterSpeaking && state !== 'Talking') stoppedAt = performance.now();
  presenterSpeaking = state === 'Talking';
  status();
});
lipsync.on(event => {
  if (event.type === 'start') audibleClips.add(event.id);
  else if (event.type === 'end') { audibleClips.delete(event.id); stoppedAt = performance.now(); }
  else if (event.type === 'stop') audibleClips.clear();
  else return;
  status();
});

function configureVoice(cfg?: Config) {
  tts.configure({
    api: '', voiceId: cfg?.defaultVoiceId || '', mode: cfg?.voiceMode === 'perxona' ? 'perxona' : 'eleven',
    onSpeak(text) {
      spoken.push({ text, at: performance.now() });
      if (spoken.length > 8) spoken.shift();
    },
  });
}
configureVoice();
const config = fetch('/api/config').then(responseData<Config>).then(cfg => {
  configureVoice(cfg);
  if (!cfg.perxonaPubKey) throw new Error('Missing Perxona key');
  void presenter.loadEngine(cfg).catch(() => {});
  return cfg;
}).catch(() => {
  message('avatar-status', 'Avatar unavailable. Voice and captions are still usable.');
  return undefined;
});

function showSession(active?: BrowserSession) {
  session = active;
  get('intake').hidden = Boolean(active);
  assistant.hidden = live.hidden = endButton.hidden = !active;
  get('connection').dataset.live = String(Boolean(active));
  get('connection').textContent = active ? 'Live website' : 'No site open';
  if (active) live.src = active.liveUrl;
  else live.removeAttribute('src');
  live.title = active?.title ? `Live website: ${active.title}` : 'Live website session';
  address(active?.url || '');
}

async function endSession() {
  const previous = session;
  if (!previous) return;
  dispatchId++;
  stt.stop();
  listening = false;
  await agent.stop();
  agent.reset();
  tts.interrupt();
  working = false;
  spoken.length = 0;
  status();
  try {
    const response = await request({ op: 'end', token: previous.token }, AbortSignal.timeout(10000));
    if (response.status !== 410) await responseData(response);
    showSession();
  } catch (error) {
    // Keep the session visible so the presenter can retry ending it before allocating another browser.
    throw new Error('Could not end the current session. Try again in a moment.', { cause: error });
  }
}

async function runTool(name: string, args: unknown, signal: AbortSignal, active: BrowserSession) {
  const labels: Record<string, string> = { get_page: 'Inspecting page', find: 'Finding controls', read: 'Reading page', act: 'Operating page' };
  if (session !== active) throw new Error('The session changed.');
  message('activity', labels[name]);
  try {
    const result = await responseData<ToolResult>(await request({ op: 'tool', token: active.token, name, args }, signal));
    if (!signal.aborted && session === active) {
      if (result.url) address(result.url);
      if (name === 'act' && result.ok && result.label) message('activity', result.label);
    }
    return JSON.stringify(result);
  } catch (error) {
    if (!signal.aborted && session === active) {
      message('activity', (error as Error).message);
      visibleError = true;
    }
    throw error;
  }
}

async function startSession(active: BrowserSession) {
  showSession(active);
  message('user-caption');
  message('activity');
  visibleError = false;
  agent.configure({
    api: '', prompt: '', firstMessage: 'What would you like to do on this page?',
    requestTurn: (body, signal) => request({ ...JSON.parse(body), op: 'agent', token: active.token }, signal),
    skipConfirmationRetry: true,
    clientTools: Object.fromEntries(['get_page', 'find', 'read', 'act'].map(name =>
      [name, (args: unknown, signal: AbortSignal) => runTool(name, args, signal, active)])),
    onAgentText: text => message('reply', stripMotion(text)),
    onAgentDelta(sentence, full) { message('reply', stripMotion(full)); void tts.say(stripMotion(sentence)); },
    onStatus: status,
    onDone() { working = false; if (!visibleError) message('activity'); status(); },
    onError(error) { visibleError = true; message('activity', error); },
  });
  void config.then(cfg => {
    if (cfg && session === active) void presenter.init(cfg);
  });
  await agent.start();
  mic.focus();
}

function setOpening(value: boolean, label = 'Open site') {
  opening = value;
  openButton.disabled = endButton.disabled = value;
  openButton.textContent = label;
}

function normalizedUrl(value: string) {
  const trimmed = value.trim();
  return /^[a-z][a-z\d+.\-]*:\/\//i.test(trimmed) ? trimmed : 'https://' + trimmed;
}

siteForm.addEventListener('submit', async event => {
  event.preventDefault();
  if (opening) return;
  presenter.unlock();
  void lipsync.unlock();
  const url = normalizedUrl(siteUrl.value);
  const code = accessCode || accessInput.value;
  setOpening(true, 'Opening…');
  message('site-error');
  try {
    await endSession();
    get('connection').textContent = 'Opening site…';
    const response = await request({ op: 'open', url, accessCode: code }, AbortSignal.timeout(52000));
    if (response.status === 401) {
      accessCode = '';
      get('access-field').hidden = false;
      accessInput.required = true;
      accessInput.focus();
    }
    const active = await responseData<BrowserSession>(response);
    accessCode = code;
    accessInput.value = '';
    accessInput.required = false;
    get('access-field').hidden = true;
    await startSession(active);
  } catch (error) {
    if (!session) get('connection').textContent = 'No site open';
    message('site-error', error instanceof Error ? error.message : 'The site could not be opened.');
  } finally {
    setOpening(false);
  }
});

endButton.addEventListener('click', async () => {
  if (opening) return;
  setOpening(true);
  message('site-error');
  try { await endSession(); siteUrl.focus(); }
  catch (error) { message('site-error', (error as Error).message); }
  finally { setOpening(false); }
});

async function send(value: string) {
  const text = value.trim().slice(0, 500);
  if (!session || opening || !text) return;
  const current = ++dispatchId;
  tts.interrupt();
  await agent.stop();
  if (current !== dispatchId || !session || opening) return;
  tts.interrupt();
  visibleError = false;
  message('user-caption', text);
  message('reply', 'Working…');
  message('activity');
  working = true;
  status();
  void agent.send(text).catch(error => {
    working = false;
    message('activity', error.message);
    status();
  });
}

commandForm.addEventListener('submit', event => {
  event.preventDefault();
  if (opening || !session) return;
  presenter.unlock();
  void lipsync.unlock();
  void send(command.value);
  command.value = '';
});

mic.addEventListener('click', () => {
  if (!session || opening) return;
  presenter.unlock();
  void lipsync.unlock();
  if (stt.isOn()) { stt.stop(); listening = false; status(); return; }
  if (!stt.supported) {
    message('activity', 'Voice input is unavailable in this browser. Try Chrome or type a command.');
    command.focus();
    return;
  }
  stt.start({
    onState(on) { listening = on && stt.isOn(); status(); },
    onError() { message('activity', 'Microphone unavailable. Check microphone permissions or type a command.'); },
    onFinal(transcript) {
      if (!stt.isOn()) return;
      if (!checkEcho({ transcript, spoken, speaking: presenterSpeaking || audibleClips.size > 0, stoppedAt, now: performance.now() }).echo) void send(transcript);
    },
  });
});

collapse.addEventListener('click', () => {
  avatarStage.hidden = !avatarStage.hidden;
  collapse.textContent = avatarStage.hidden ? 'Show' : 'Hide';
  collapse.setAttribute('aria-label', avatarStage.hidden ? 'Show avatar' : 'Hide avatar');
  collapse.setAttribute('aria-expanded', String(!avatarStage.hidden));
});

document.querySelectorAll<HTMLButtonElement>('[data-site]').forEach(button => button.addEventListener('click', () => {
  siteUrl.value = button.dataset.site || '';
  if (accessInput.required && !accessInput.value) accessInput.focus();
  else siteForm.requestSubmit();
}));

window.addEventListener('message', event => {
  if (!session || event.source !== live.contentWindow || event.origin !== new URL(session.liveUrl).origin ||
      event.data !== 'browserbase-disconnected') return;
  get('connection').dataset.live = 'false';
  get('connection').textContent = 'Live view disconnected';
  message('site-error', 'The live view disconnected. Open the site again to restart it.');
});

window.addEventListener('pagehide', () => {
  if (session) navigator.sendBeacon(endpoint, new Blob([JSON.stringify({ op: 'end', token: session.token })], { type: 'application/json' }));
});
