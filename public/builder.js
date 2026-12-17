// Builder: URL → scan → site map → snippet, plus the hero mini demo. Plain JS, no build.
const $ = (id) => document.getElementById(id);
const API = location.origin;
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
let manifest = null;
let manifestUrl = '';
let inlineManifest = '';

const setStatus = (id, msg, err = false) => { const el = $(id); el.textContent = msg; el.classList.toggle('err', err); el.classList.remove('ok'); };
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const busy = (id, on) => { $(id).classList.toggle('busy', on); };
const ico = (n, cls = '') => `<svg class="ico ${cls}" aria-hidden="true"><use href="#i-${n}"/></svg>`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const scrollTo = (el, block = 'start') => el.scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth', block });
const originOf = (raw) => { try { const u = new URL(String(raw).trim()); return /^https?:$/.test(u.protocol) ? u.origin : ''; } catch { return ''; } };
const hostOf = (raw) => { try { return new URL(raw).host; } catch { return raw; } };

// Theme, mobile menu, Supreme Mode and scroll reveal live in /assets/chrome.js.

// ---- The companion: eyes follow the pointer everywhere ----
const faces = [...document.querySelectorAll('.peeker, .stage-blob, .mb-face')];
let lookRaf = 0, lookX = 0, lookY = 0;
function look(x, y) {
  lookX = x; lookY = y;
  if (lookRaf) return;
  lookRaf = requestAnimationFrame(() => {
    lookRaf = 0;
    for (const f of faces) {
      const r = f.getBoundingClientRect(); if (!r.width) continue;
      const dx = lookX - (r.left + r.width / 2), dy = lookY - (r.top + r.height / 2);
      const d = Math.max(1, Math.hypot(dx, dy)), k = Math.min(1, d / 260);
      f.style.setProperty('--lx', ((dx / d) * k).toFixed(3));
      f.style.setProperty('--ly', ((dy / d) * k).toFixed(3));
    }
  });
}
addEventListener('pointermove', (e) => look(e.clientX, e.clientY), { passive: true });

// The peeker on the URL box reacts to typing.
const peeker = $('peeker');
function moodFromUrl() {
  const v = $('site-url').value.trim();
  peeker.classList.toggle('happy', !!originOf(v));
  peeker.classList.toggle('unsure', !!v && !originOf(v));
}
$('site-url').addEventListener('input', () => {
  peeker.classList.remove('typing'); void peeker.offsetWidth; peeker.classList.add('typing');
  const r = $('site-url').getBoundingClientRect();
  look(r.left + Math.min(r.width - 20, 24 + $('site-url').value.length * 8.5), r.top + r.height / 2);
  moodFromUrl();
  $('url-help').classList.remove('err');
  $('check-url').value = $('site-url').value;
  if (!$('explore-url').value) $('explore-url').placeholder = $('site-url').value;
});

// ---- Scan stage + progress rail. window.ScanViz is optional: every call is a no-op if it is absent ----
let _viz = null;
function getViz() {
  if (_viz || !window.ScanViz) return _viz;
  try { _viz = window.ScanViz.mount($('scan-viz')); $('scan-viz').classList.add('mounted'); } catch (e) { console.warn('ScanViz unavailable', e); }
  return _viz;
}
const vz = (fn, ...args) => { try { const v = getViz(); if (v && typeof v[fn] === 'function') v[fn](...args); } catch (e) { console.warn('ScanViz', fn, e); } };
const vizStats = (m) => ({
  controls: m.controls.length,
  danger: m.controls.filter((c) => c.danger).length,
});

const RAIL = ['fetch', 'parse', 'views', 'enrich', 'save'];
const LINES = {
  fetch: (u) => `Knocking on ${hostOf(u)}…`,
  parse: () => 'Reading the pages…',
  views: () => 'Opening tabs, menus and dialogs in my head…',
  enrich: () => 'Learning the words people use for things…',
  save: () => 'Saving your site map…',
};
let scanUrl = '';
function stageSay(t) { $('stage-line').textContent = t; }
function beam(on) {
  const idle = $('stage-idle'); let b = idle.querySelector('.scan-beam');
  if (on && !b) { b = document.createElement('div'); b.className = 'scan-beam'; idle.prepend(b); }
  if (!on && b) b.remove();
}
function railSet(p, state) {
  const i = RAIL.indexOf(p);
  document.querySelectorAll('#rail li').forEach((li, n) => {
    if (state === 'reset') { li.className = ''; return; }
    if (n < i) { if (!li.classList.contains('err')) li.className = 'done'; }
    if (n === i) li.className = state;
  });
}
const scan = {
  start(url) { scanUrl = url; railSet('fetch', 'reset'); $('stage').dataset.phase = 'fetch'; beam(true); vz('start', url); },
  phase(p) {
    vz('phase', p);
    railSet(p, 'on');
    $('stage').dataset.phase = p;
    if (LINES[p]) stageSay(LINES[p](scanUrl));
    beam(true);
  },
  reveal(m) {
    vz('reveal', m);
    railSet('views', 'done');
    $('stage').dataset.phase = 'reveal'; beam(false);
    stageSay(`Found ${m.views?.length ? `${plural(m.views.length, 'view')} and ` : ''}${plural(m.controls.length, 'control')}.`);
  },
  settle(p) { railSet(p, 'done'); $('stage').dataset.phase = 'reveal'; beam(false); },
  done(m) {
    vz('done', vizStats(m));
    railSet('save', 'done');
    $('stage').dataset.phase = 'done'; beam(false);
    stageSay('All set. Your companion knows its way around.');
  },
  error(msg, p) {
    vz('error', msg);
    const on = document.querySelector('#rail li.on');
    if (on) on.className = 'err'; else if (p) railSet(p, 'err');
    $('stage').dataset.phase = 'error'; beam(false);
    stageSay(`Hmm, that didn't work: ${msg}`);
  },
};

function station(id, state) {
  $(id).dataset.state = state;
  const stepMap = { 'st-scan': 'scan', 'st-map': 'map', 'st-install': 'install' };
  const step = document.querySelector(`#setup-steps [data-step="${stepMap[id]}"]`);
  if (step) step.dataset.state = state;
}

// ---- Avatar, scene and voice (smart defaults; they can be changed any time) ----
const niceAvatar = (n) => { const s = String(n).replace(/^cc\w*?_/, '').replace(/_/g, ' ').trim() || String(n); return s[0].toUpperCase() + s.slice(1); };
const avatarSelect = $('avatar');
let avatarCatalog = [];
let defaultAvatarId = '';
const avatarIndex = () => avatarCatalog.findIndex(({ id }) => id === (avatarSelect.value || defaultAvatarId));

function renderAvatarPreview() {
  const index = avatarIndex();
  const avatar = avatarCatalog[index];
  const frame = $('avatar-image');
  const status = $('avatar-status');
  frame.replaceChildren();
  status.hidden = false;
  status.textContent = 'Avatar preview unavailable.';
  $('avatar-name').textContent = avatar ? `${avatar.name}. ` : '';
  $('avatar-position').textContent = avatar ? `${index + 1} / ${avatarCatalog.length}` : '';
  if (!avatar?.thumbnail) return;

  const image = new Image();
  image.alt = `${avatar.name} avatar preview`;
  image.hidden = true;
  image.onload = () => {
    if (image.parentNode !== frame) return;
    image.hidden = false;
    status.hidden = true;
  };
  image.onerror = () => {
    if (image.parentNode !== frame) return;
    status.textContent = 'Avatar preview unavailable.';
  };
  status.textContent = 'Loading avatar preview…';
  frame.append(image);
  image.src = avatar.thumbnail;
}

function browseAvatars(direction) {
  const current = avatarIndex();
  const count = avatarCatalog.length;
  const next = current < 0 ? (direction > 0 ? 0 : count - 1) : (current + direction + count) % count;
  avatarSelect.value = avatarCatalog[next].id;
  avatarSelect.dispatchEvent(new Event('change'));
}
avatarSelect.addEventListener('change', renderAvatarPreview);
$('avatar-prev').addEventListener('click', () => browseAvatars(-1));
$('avatar-next').addEventListener('click', () => browseAvatars(1));

async function loadCatalog() {
  try {
    const response = await fetch(`${API}/api/avatars`);
    const data = await response.json().catch(() => null);
    if (!response.ok || !data || !Array.isArray(data.avatars)) {
      throw new Error('Avatar catalog unavailable');
    }
    const { avatars = [], scenes = [], defaultAvatarId: configuredDefault } = data;
    avatarCatalog = avatars.filter((a) => a.id).map((a) => ({ ...a, name: niceAvatar(a.name ?? a.id) }));
    defaultAvatarId = configuredDefault ?? avatarCatalog[0]?.id ?? '';
    const defaultAvatar = avatarCatalog.find((a) => a.id === defaultAvatarId);
    if (defaultAvatar) avatarSelect.options[0].text = `Default (${defaultAvatar.name})`;
    for (const a of avatarCatalog) avatarSelect.append(new Option(a.name, a.id));
    for (const s of scenes) $('scene').append(new Option(`${s.name}${s.tags?.includes('background:transparent') ? ' (transparent)' : ''}`, s.id));
    $('avatar-nav').hidden = avatarCatalog.length <= (defaultAvatar ? 1 : 0);
    renderAvatarPreview();
  } catch {
    $('avatar-status').textContent = 'Avatar catalog unavailable offline — default companion will be used.';
  }
}
async function loadVoices() {
  try {
    const r = await fetch(`${API}/api/voices`);
    const data = await r.json().catch(() => null);
    if (!r.ok || !data || !Array.isArray(data.voices)) {
      throw new Error(data?.error || 'Voice list unavailable');
    }
    $('voice').innerHTML = '';
    for (const v of data.voices) {
      const [first, ...rest] = String(v.name).split(' - ');
      const acc = v.labels?.accent ? ` (${v.labels.accent})` : '';
      $('voice').append(new Option(`${first}${rest.length ? `: ${rest.join(' - ')}` : ''}${acc}`, v.voice_id));
    }
  } catch {
    $('voice').innerHTML = '<option value="">Default voice</option>';
    setStatus('voice-status', 'Voice list unavailable offline — default voice will be used.');
  }
}

// Voice preview: idle → loading → playing, and a second press stops it.
let previewAudio = null;
function setPreview(state) {
  const btn = $('preview');
  btn.dataset.state = state;
  btn.querySelector('.lbl-t').textContent = { idle: 'Preview', loading: 'Loading', playing: 'Stop' }[state];
  btn.setAttribute('aria-label', { idle: 'Preview voice', loading: 'Loading preview', playing: 'Stop preview' }[state]);
  busy('preview', state === 'loading');
}
let previewRaf = 0;
function trackPreview() {
  const a = previewAudio;
  $('preview').style.setProperty('--p', a && a.duration ? String(Math.min(1, a.currentTime / a.duration)) : '0');
  if (a) previewRaf = requestAnimationFrame(trackPreview);
}
function stopPreview() {
  cancelAnimationFrame(previewRaf); $('preview').style.setProperty('--p', '0');
  if (previewAudio) { const a = previewAudio; previewAudio = null; a.onended = null; a.pause(); URL.revokeObjectURL(a.src); }
  setPreview('idle');
}
$('preview').addEventListener('click', async () => {
  const state = $('preview').dataset.state;
  if (state === 'playing') return stopPreview();
  if (state === 'loading') return;
  setPreview('loading');
  setStatus('voice-status', '');
  try {
    const r = await fetch(`${API}/api/tts`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: "Hi! I can find any setting on this site for you. Just ask.", voiceId: $('voice').value }) });
    if (!r.ok) throw new Error((await r.json()).error);
    const audio = new Audio(URL.createObjectURL(await r.blob()));
    previewAudio = audio;
    audio.onended = stopPreview;
    await audio.play();
    setPreview('playing');
    trackPreview();
  } catch (e) {
    stopPreview();
    setStatus('voice-status', `Preview failed: ${e.message}`, true);
  }
});
$('voice').addEventListener('change', stopPreview);
for (const id of ['avatar', 'scene', 'voice']) $(id).addEventListener('change', () => { if (!$('snippet').hidden) renderSnippet(); });

// ---- Site map: a board of page cards with nested views and "ask first" toggles ----
const KIND_ICON = { page: 'page', tab: 'tab', accordion: 'accordion', dialog: 'dialog', drawer: 'drawer', menu: 'menu', section: 'section' };
const kindIco = (k) => ico(KIND_ICON[k] || 'dot', 'kico');
const shown = (c) => c.role !== 'link';

function ctlRow(c) {
  const path = (c.revealPath || []).join(' › ');
  return `<div class="ctl ${c.danger ? 'danger' : ''}" data-t="${esc(`${c.label} ${c.id}`.toLowerCase())}">
    <div class="l"><span data-label="${esc(c.label)}">${esc(c.label)}</span><code>${esc(c.id)}</code></div>
    <label class="ask1" title="Ask for confirmation before running"><input type="checkbox" aria-label="Ask before running ${esc(c.label)}" data-id="${esc(c.id)}" ${c.danger ? 'checked' : ''}>Ask first<span class="hand">${ico('hand')}</span></label>
    <span class="path">${esc(path)}</span>
  </div>`;
}

function kindCounts(m) {
  const k = {};
  for (const v of m.views || []) k[v.kind] = (k[v.kind] || 0) + 1;
  return k;
}

function renderKinds() {
  const k = kindCounts(manifest);
  const n = manifest.controls.filter(shown).length;
  const danger = manifest.controls.filter((c) => c.danger).length;
  let i = 0;
  const chip = (num, label, cls = '') => `<span class="chip ${cls}" style="--i:${i++}"><b>${num}</b> ${label}</span>`;
  $('kinds').innerHTML = Object.entries(k).map(([name, v]) => chip(v, v === 1 ? name : `${name}s`)).join('') + chip(n, n === 1 ? 'control' : 'controls') + (danger ? chip(danger, 'ask first', 'warn') : '');
}

function showTree() {
  $('outline').hidden = false;
  $('map-empty').hidden = true;
  renderKinds();
  applyFilter();
}

function renderTree() {
  if (!Array.isArray(manifest.views) || !manifest.views.length) return renderFlatTree(); // v1 manifest
  const views = manifest.views;
  const kids = new Map();
  const ctls = new Map();
  const ids = new Set(views.map((v) => v.id));
  for (const v of views) {
    const p = v.parent && ids.has(v.parent) ? v.parent : '';
    if (!kids.has(p)) kids.set(p, []);
    kids.get(p).push(v);
  }
  for (const c of manifest.controls) {
    if (!shown(c)) continue;
    const k = ids.has(c.view) ? c.view : '';
    if (!ctls.has(k)) ctls.set(k, []);
    ctls.get(k).push(c);
  }
  const total = (v) => (ctls.get(v.id)?.length || 0) + (kids.get(v.id) || []).reduce((n, ch) => n + total(ch), 0);
  const dangerIn = (v) => (ctls.get(v.id) || []).some((c) => c.danger) || (kids.get(v.id) || []).some(dangerIn);
  const sub = (v) => {
    const line = v.desc || v.summary || (v.path?.length ? `Opened via ${v.path.join(' › ')}` : '');
    const tip = [v.summary, v.path?.length && `Opened via ${v.path.join(' › ')}`, v.tasks?.length && `Try: ${v.tasks.slice(0, 3).map((t) => `“${t}”`).join(', ')}`].filter(Boolean).join('\n');
    return line ? `<span class="sub" title="${esc(tip)}">${esc(line)}</span>` : '';
  };
  const node = (v, depth, i = 0) => {
    const own = ctls.get(v.id) || [];
    const subs = kids.get(v.id) || [];
    const n = total(v);
    const open = depth === 0 && (dangerIn(v) || i === 0);
    return `<details class="view k-${esc(v.kind)}" data-vid="${esc(v.id)}" data-t="${esc(v.title.toLowerCase())}" ${open ? 'open data-open' : ''} style="--i:${i}">
      <summary>${ico('chev', 'chev')}${kindIco(v.kind)}<span class="nm">${esc(v.title)}<em>${esc(v.kind)}</em></span><span class="meta">${dangerIn(v) ? `<span class="dng" title="Has controls that ask first">${ico('hand')}</span>` : ''}${n ? `<span class="n" title="${plural(n, 'control')}">${n}</span>` : ''}</span>${sub(v)}</summary>
      <div class="vbody">${own.map(ctlRow).join('')}${subs.map((ch) => node(ch, depth + 1)).join('')}</div>
    </details>`;
  };
  const roots = kids.get('') || [];
  const loose = ctls.get('') || [];
  $('tree').innerHTML = roots.map((v, i) => node(v, 0, i)).join('') + (loose.length ? `<details class="view k-other" data-vid="_other" data-t="other controls" style="--i:${roots.length}"><summary>${ico('chev', 'chev')}${ico('folder', 'kico')}<span class="nm">Other controls<em>loose</em></span><span class="meta"><span class="n">${loose.length}</span></span></summary><div class="vbody">${loose.map(ctlRow).join('')}</div></details>` : '');
  renderStrip([...roots.map((v) => ({ id: v.id, title: v.title, kind: v.kind, n: total(v), d: dangerIn(v) })), ...(loose.length ? [{ id: '_other', title: 'Other', kind: 'other', n: loose.length, d: loose.some((c) => c.danger) }] : [])]);
  showTree();
}

function renderFlatTree() {
  const groups = new Map();
  for (const c of manifest.controls) {
    if (!shown(c)) continue;
    if (!groups.has(c.route)) groups.set(c.route, []);
    groups.get(c.route).push(c);
  }
  const title = (r) => manifest.routes.find((x) => x.route === r)?.title || r;
  $('tree').innerHTML = [...groups].map(([route, list], i) => `
    <details class="view k-page" data-vid="${esc(route)}" data-t="${esc(String(title(route)).toLowerCase())}" ${list.some((c) => c.danger) || i === 0 ? 'open data-open' : ''} style="--i:${i}"><summary>${ico('chev', 'chev')}${ico('page', 'kico')}<span class="nm">${esc(title(route))}<em>${esc(route)}</em></span><span class="meta"><span class="n">${list.length}</span></span></summary>
    <div class="vbody">${list.map(ctlRow).join('')}</div>
    </details>`).join('');
  renderStrip([...groups].map(([route, list]) => ({ id: route, title: title(route), kind: 'page', n: list.length, d: list.some((c) => c.danger) })));
  showTree();
}

// Proportional strip: one segment per top-level area; click to jump to its card.
function renderStrip(items) {
  const list = items.filter((x) => x.n);
  $('strip').innerHTML = list.map((x) => `<button type="button" class="k-${esc(x.kind)} ${x.d ? 'dng' : ''}" style="--w:${x.n}" data-vid="${esc(x.id)}" title="${esc(`${x.title}: ${plural(x.n, 'control')}`)}">${esc(x.title)}</button>`).join('');
}
$('strip').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-vid]'); if (!b) return;
  const card = [...$('tree').children].find((d) => d.dataset.vid === b.dataset.vid); if (!card) return;
  card.open = true; scrollTo(card, 'center');
  card.classList.remove('flash'); void card.offsetWidth; card.classList.add('flash');
});

// Find + "asks first" filter, applied to the rendered board.
let onlyAsk = false;
function applyFilter() {
  const q = $('map-q').value.trim().toLowerCase();
  const active = !!q || onlyAsk;
  const re = q ? new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'ig') : null;
  let any = false;
  for (const c of $('tree').querySelectorAll('.ctl')) {
    const ok = (!q || c.dataset.t.includes(q) || c.closest('details').dataset.t.includes(q)) && (!onlyAsk || c.classList.contains('danger'));
    c.hidden = !ok;
    const s = c.querySelector('[data-label]');
    s.innerHTML = re && c.dataset.t.includes(q) ? esc(s.dataset.label).replace(re, (m) => `<mark>${m}</mark>`) : esc(s.dataset.label);
  }
  const walk = (d) => {
    let vis = [...d.querySelectorAll(':scope > .vbody > .ctl')].some((c) => !c.hidden);
    for (const ch of d.querySelectorAll(':scope > .vbody > details')) vis = walk(ch) || vis;
    d.hidden = active && !vis;
    if (active) d.open = vis; else d.open = d.hasAttribute('data-open');
    return vis;
  };
  for (const d of $('tree').children) any = walk(d) || any;
  $('map-none').hidden = !active || any;
  $('strip').hidden = active;
}
$('map-q').addEventListener('input', applyFilter);
$('only-ask').addEventListener('click', () => { onlyAsk = !onlyAsk; $('only-ask').setAttribute('aria-pressed', String(onlyAsk)); applyFilter(); });
$('fold-all').addEventListener('click', () => {
  const all = [...$('tree').querySelectorAll('details')];
  const open = !all.every((d) => d.open);
  for (const d of all) d.open = open;
  $('fold-all').textContent = open ? 'Collapse all' : 'Expand all';
});

$('tree').addEventListener('change', (e) => {
  const id = e.target.dataset?.id; if (!id) return;
  const c = manifest.controls.find((x) => x.id === id);
  if (c) { c.danger = e.target.checked || undefined; e.target.closest('.ctl').classList.toggle('danger', e.target.checked); renderKinds(); }
});

function describe(m, pages) {
  const views = m.views?.length || 0;
  const controls = m.controls.length;
  const links = controls - m.controls.filter(shown).length;
  const routes = m.routes.length;
  return `Found ${views ? `${plural(views, 'view')} and ` : ''}${plural(controls, 'control')}${links ? ` (including ${plural(links, 'link')})` : ''} across ${plural(routes, 'route')}${pages ? ` (${plural(pages, 'page')} fetched)` : ''}.`;
}

// ---- Enrich with AI (POST /api/enrich adds intent keywords, descriptions and example tasks; CONTRACT §7) ----
async function enrich(force = false) {
  if (!manifest?.views?.length) { setStatus('enrich-status', 'Enrichment needs a v2 manifest with views (use the scan or the explorer).', true); return false; }
  $('enrich-now').disabled = true; busy('enrich-now', true);
  scan.phase('enrich');
  setStatus('enrich-status', 'Enriching with AI, about 10 seconds…');
  try {
    const r = await fetch(`${API}/api/enrich${force ? '?force=1' : ''}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(manifest) });
    const data = await r.json();
    if (!r.ok) throw new Error(data.error);
    manifest = data;
    const n = manifest.views.filter((v) => v.keywords?.length).length;
    setStatus('enrich-status', `Enriched ${n} of ${manifest.views.length} views with synonyms and example requests.`);
    $('enrich-status').classList.add('ok');
    scan.settle('enrich');
    stageSay(`Done. I mapped ${plural(manifest.views.length, 'view')} and learned how people ask for them.`);
    renderTree();
    return true;
  } catch (e) {
    setStatus('enrich-status', `Enrich failed, but you can still save: ${e.message}`, true);
    scan.error(e.message, 'enrich');
    return false;
  } finally { $('enrich-now').disabled = false; busy('enrich-now', false); }
}
const needsEnrich = () => !!manifest?.views?.length && !manifest.enrichedAt;
async function autoEnrich() {
  $('enrich-bar').hidden = false;
  if ($('enrich-on').checked && needsEnrich()) await enrich();
}
$('enrich-now').addEventListener('click', () => enrich(true));

// After a manifest arrives (scan or explorer): reveal it, open the map, then enrich.
async function gotManifest(m, statusId, msg) {
  manifest = m;
  manifestUrl = ''; inlineManifest = '';
  $('snippet').hidden = true;
  $('snippet-empty').hidden = false;
  $('copy').disabled = true;
  $('open-demo').disabled = true;
  setStatus('gen-status', '');
  scan.phase('parse');
  scan.phase('views');
  scan.reveal(manifest);
  setStatus(statusId, msg);
  station('st-scan', 'done');
  station('st-map', 'active');
  station('st-install', 'ready');
  renderTree();
  updateGenerate();
  await autoEnrich();
  $('map-next-row').hidden = false;
}

async function ingest() {
  const url = $('site-url').value.trim();
  if (!url) {
    $('url-help').textContent = 'Paste a URL first, like https://your-site.com/';
    $('url-help').classList.add('err');
    $('url-form').classList.remove('shake'); void $('url-form').offsetWidth; $('url-form').classList.add('shake');
    return $('site-url').focus();
  }
  $('ingest').disabled = true; busy('ingest', true);
  station('st-scan', 'active');
  scrollTo($('st-scan'));
  setStatus('ingest-status', 'Scanning…');
  scan.start(url);
  scan.phase('fetch');
  try {
    const r = await fetch(`${API}/api/crawl?url=${encodeURIComponent(url)}`);
    const data = await r.json();
    if (!r.ok) throw new Error(data.error);
    await gotManifest(data.manifest, 'ingest-status', describe(data.manifest, data.pages));
  } catch (e) {
    setStatus('ingest-status', `Scan failed: ${e.message}. Check the URL is public and starts with https://, or explore it in the browser instead.`, true);
    scan.error(e.message);
    station('st-scan', manifest ? 'done' : 'ready');
  } finally { $('ingest').disabled = false; busy('ingest', false); }
}
$('url-form').addEventListener('submit', (e) => { e.preventDefault(); ingest(); });

// ---- Explore in browser ----
function exploreUrl() {
  const raw = $('explore-url').value.trim();
  let u;
  try { u = new URL(raw); } catch { return ''; }
  const sep = u.search || raw.includes('?') ? '&' : '?';
  return u.hash ? raw.replace(u.hash, '') + sep + 'pxo-explore' + u.hash : raw + sep + 'pxo-explore';
}
$('explore-open').addEventListener('click', () => {
  const u = exploreUrl();
  if (!u) return setStatus('explore-status', 'Enter a valid site URL first, including https://.', true);
  window.open(u, '_blank');
  setStatus('explore-status', 'Opened. Wait for the dock to say "Site map updated" (about a minute). It is saved as the live site map for that origin. Then choose Load site map to review it.');
});
$('explore-load').addEventListener('click', async () => {
  const typed = $('explore-manifest').value.trim();
  const origin = originOf($('explore-url').value);
  const u = typed || (origin && `${API}/api/manifest?site=${encodeURIComponent(origin)}`);
  if (!u) return setStatus('explore-status', 'Enter the site URL above, or a manifest URL.', true);
  $('explore-load').disabled = true; busy('explore-load', true);
  setStatus('explore-status', 'Loading…');
  station('st-scan', 'active');
  scan.start(origin || u);
  scan.phase('fetch');
  try {
    const r = await fetch(u);
    if (r.status === 404 && !typed) throw new Error('no site map yet. Run the explorer first');
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const m = await r.json();
    if (!m || !Array.isArray(m.controls) || !Array.isArray(m.routes)) throw new Error('not a manifest');
    await gotManifest(m, 'explore-status', describe(m));
  } catch (e) {
    setStatus('explore-status', `Could not load the site map: ${e.message}`, true);
    scan.error(e.message);
    station('st-scan', manifest ? 'done' : 'ready');
  } finally { $('explore-load').disabled = false; busy('explore-load', false); }
});

// ---- Snippet ----
function snippet() {
  const attrs = [
    `src="${API}/sdk/operator.js"`,
    $('avatar').value && `data-avatar="${$('avatar').value}"`,
    $('scene').value && `data-scene="${$('scene').value}"`,
    $('voice').value && `data-voice="${$('voice').value}"`,
    $('pin').checked && manifestUrl && `data-manifest="${manifestUrl}"`,
    inlineManifest && `data-manifest-inline="${esc(inlineManifest)}"`,
    'async',
  ].filter(Boolean);
  return `<script ${attrs.join('\n        ')}></script>`;
}
// Syntax colouring that keeps textContent identical to the raw snippet.
const hl = (s) => esc(s).replace(/(&lt;\/?script)|(&gt;)|([\w-]+)=&quot;(.*?)&quot;/g, (m, tag, gt, a, v) => tag || gt ? `<span class="t">${tag || gt}</span>` : `<span class="a">${a}</span>=<span class="v">&quot;${v}&quot;</span>`);
function renderSnippet() {
  $('snippet').classList.toggle('snippet-inline', Boolean(inlineManifest));
  $('snippet').innerHTML = hl(snippet());
}
function showSnippet() {
  renderSnippet();
  $('snippet').hidden = false;
  $('snippet-empty').hidden = true;
  $('copy').disabled = false;
  $('open-demo').disabled = false;
  station('st-install', 'done');
  if (manifest) station('st-map', 'done');
}
function updateGenerate() {
  $('generate').querySelector('.lbl-t').textContent = manifest ? 'Save site map and get snippet' : 'Get a snippet without a site map';
}

async function generate() {
  if ($('generate').disabled) return;
  // Zero-config: with no manifest the snippet still works (the SDK scans the page); saving one just makes it richer.
  if (!manifest) {
    manifestUrl = ''; inlineManifest = '';
    showSnippet();
    return setStatus('gen-status', 'No site map yet, so the snippet will scan each page live. Scan your site first for a fuller map.');
  }
  const raw = $('action-map').value.trim();
  let m = structuredClone(manifest);
  if (raw) {
    try {
      const extra = JSON.parse(raw);
      for (const c of Array.isArray(extra) ? extra : [extra]) {
        const i = m.controls.findIndex((x) => x.id === c.id);
        const merged = { selector: '', route: c.route || m.routes[0]?.route || '/', label: c.label || c.id, ...(i >= 0 ? m.controls[i] : {}), ...c };
        if (m.views?.length && !merged.view) merged.view = (m.views.find((v) => v.kind === 'page' && v.route === merged.route) || m.views[0]).id;
        if (i >= 0) m.controls[i] = merged; else m.controls.unshift(merged);
      }
    } catch (e) { return setStatus('gen-status', `The action map is not valid JSON: ${e.message}`, true); }
  }
  $('generate').disabled = true; busy('generate', true);
  station('st-install', 'active');
  try {
    if ($('enrich-on').checked && needsEnrich()) { // enrich before saving, folding in any action-map edits
      const keep = manifest; manifest = m;
      if (!(await enrich())) manifest = keep; else m = manifest;
    }
    scan.phase('save');
    const body = JSON.stringify(m);
    const r = await fetch(`${API}/api/manifest`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
    const data = await r.json().catch(() => null);
    if (!r.ok) throw new Error(data?.error || `HTTP ${r.status}`);
    if (typeof data?.url !== 'string' || !data.url) throw new Error('The server returned no site map URL.');
    manifestUrl = data.url;
    inlineManifest = '';
    const siteSaved = data.site;
    if (!siteSaved) $('pin').checked = true; // no http(s) origin to key on: only a pinned manifest can work
    showSnippet();
    scan.done(m);
    setStatus('gen-status', siteSaved ? `Saved as the live site map for ${siteSaved} (${body.length.toLocaleString()} bytes). Paste the snippet and you're done.` : `Site map saved (${body.length.toLocaleString()} bytes), but its site is not an http(s) URL, so it is pinned in the snippet.`);
    $('gen-status').classList.add('ok');
  } catch (e) {
    manifestUrl = '';
    inlineManifest = JSON.stringify(m);
    showSnippet();
    setStatus('gen-status', `Could not save the live site map (${e.message}). The snippet includes your map directly. You can retry saving above.`, true);
    scan.error(e.message, 'save');
    station('st-install', 'ready');
  } finally { $('generate').disabled = false; busy('generate', false); }
}
$('generate').addEventListener('click', generate);
$('map-next').addEventListener('click', () => { scrollTo($('st-install')); generate(); });

$('pin').addEventListener('change', () => { if (!$('snippet').hidden) renderSnippet(); });

$('check').addEventListener('click', async () => {
  const origin = originOf($('check-url').value);
  if (!origin) return setStatus('check-status', 'Enter your site URL, including https://.', true);
  $('check').disabled = true; busy('check', true);
  setStatus('check-status', 'Checking…');
  try {
    const r = await fetch(`${API}/api/manifest?site=${encodeURIComponent(origin)}`, { cache: 'no-store' });
    if (r.status === 404) return setStatus('check-status', `No site map for ${origin} yet. Save one above, or open your site once with the snippet installed: it scans itself, and ?pxo-explore builds the full map.`, true);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const m = await r.json();
    const when = r.headers.get('X-Pxo-Updated');
    setStatus('check-status', `Live site map for ${origin}: ${m.views?.length ?? 0} views, ${m.controls.filter(shown).length} controls${when ? `, updated ${new Date(when).toLocaleString()}` : ''}${m.generatedBy ? ` (${m.generatedBy})` : ''}. The snippet will use it.`);
    $('check-status').classList.add('ok');
  } catch (e) { setStatus('check-status', `Check failed: ${e.message}`, true); }
  finally { $('check').disabled = false; busy('check', false); }
});

function confetti(el) {
  if (reduced()) return;
  const r = el.getBoundingClientRect();
  const colors = ['#ffc83d', '#0fa36b', '#3a6bff', '#f2492a', '#8a5cf6'];
  for (let i = 0; i < 18; i++) {
    const p = document.createElement('i');
    p.className = 'confetti';
    const a = (Math.PI * 2 * i) / 18 + Math.random() * 0.4, d = 50 + Math.random() * 60;
    p.style.cssText = `left:${r.left + r.width / 2}px;top:${r.top + r.height / 2}px;background:${colors[i % colors.length]};--dx:${Math.cos(a) * d}px;--dy:${Math.sin(a) * d - 20}px;--rot:${Math.random() * 360}deg`;
    document.body.append(p);
    setTimeout(() => p.remove(), 900);
  }
}
let copyTimer;
$('copy').addEventListener('click', async () => {
  const text = $('snippet').textContent;
  try { await navigator.clipboard.writeText(text); }
  catch { // clipboard API blocked (insecure origin, permissions): select + execCommand fallback
    const r = document.createRange(); r.selectNodeContents($('snippet'));
    const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
    try { document.execCommand('copy'); } catch {}
    sel.removeAllRanges();
  }
  $('copy').classList.add('copied'); $('copy').querySelector('.lbl-t').textContent = 'Copied';
  confetti($('copy'));
  clearTimeout(copyTimer);
  copyTimer = setTimeout(() => { $('copy').classList.remove('copied'); $('copy').querySelector('.lbl-t').textContent = 'Copy'; }, 1800);
});

$('open-demo').addEventListener('click', () => {
  const url = new URL('/hosted-demo/', location.origin);
  const site = $('site-url').value.trim();
  if (site) url.searchParams.set('site', site);
  window.open(url, '_blank', 'noopener');
});

// ---- Hero mini demo: a fake cursor, a spotlight and a speech bubble operate a sample site ----
const mini = $('mini');
const M = { app: $('m-app'), spot: $('m-spot'), cur: $('m-cursor'), say: $('m-say'), yn: $('m-yn'), bubble: $('m-bubble'), face: mini.querySelector('.mb-face') };
let run = 0;
const q = (s) => mini.querySelector(s);
function rel(el) {
  let x = 0, y = 0, cur = el;
  while (cur && cur !== mini) {
    x += cur.offsetLeft;
    y += cur.offsetTop;
    cur = cur.offsetParent;
    if (cur && cur !== mini) {
      x += cur.clientLeft - cur.scrollLeft;
      y += cur.clientTop - cur.scrollTop;
    }
  }
  return { x, y, w: el.offsetWidth, h: el.offsetHeight };
}
function say(t) {
  M.say.textContent = t;
  M.bubble.classList.remove('pop'); void M.bubble.offsetWidth; M.bubble.classList.add('pop');
  M.face.classList.remove('talk'); void M.face.offsetWidth; M.face.classList.add('talk');
}
function spot(el, danger = false) {
  if (!el) { M.spot.classList.remove('on'); return; }
  const r = rel(el), p = 5;
  Object.assign(M.spot.style, { left: `${r.x - p}px`, top: `${r.y - p}px`, width: `${r.w + p * 2}px`, height: `${r.h + p * 2}px` });
  M.spot.classList.toggle('danger', danger);
  M.spot.classList.add('on');
}
async function pointAt(el, id) {
  const r = rel(el);
  M.cur.classList.add('on');
  M.cur.style.transform = `translate(${r.x + Math.min(r.w * 0.7, r.w - 10)}px, ${r.y + r.h * 0.55}px)`;
  look(mini.getBoundingClientRect().left + r.x, mini.getBoundingClientRect().top + r.y);
  await wait(reduced() ? 60 : 720, id);
}
async function tap(el, id) {
  const r = rel(el);
  M.cur.classList.remove('click'); void M.cur.offsetWidth; M.cur.classList.add('click');
  const rip = document.createElement('span'); rip.className = 'm-ripple';
  rip.style.left = `${r.x + Math.min(r.w * 0.7, r.w - 10)}px`; rip.style.top = `${r.y + r.h * 0.55}px`;
  mini.append(rip); setTimeout(() => rip.remove(), 600);
  await wait(220, id);
}
function wait(ms, id) { return sleep(ms).then(() => { if (id !== run) throw new Error('cancelled'); }); }
function pane(name) {
  mini.querySelectorAll('.m-nav').forEach((n) => n.classList.toggle('on', n.dataset.pane === name));
  mini.querySelectorAll('.m-pane').forEach((n) => n.classList.toggle('on', n.dataset.pane === name));
}
function resetMini() { pane('profile'); spot(null); $('m-pop').classList.remove('on'); M.yn.hidden = true; }

const darkCmdBtn = document.querySelector('.cmd[data-cmd="dark"]');
function syncDarkCmdLabel() {
  if (!darkCmdBtn) return;
  const isDark = M.app.classList.contains('dark');
  darkCmdBtn.textContent = isDark ? 'Switch to light mode' : 'Switch to dark mode';
}
const SCENES = {
  async dark(id, forceDark) {
    const targetDark = typeof forceDark === 'boolean' ? forceDark : !M.app.classList.contains('dark');
    if (typeof forceDark === 'boolean' && M.app.classList.contains('dark') === targetDark) {
      M.app.classList.toggle('dark', !targetDark);
      $('m-dark').classList.toggle('on', !targetDark);
    }
    say(`${targetDark ? 'Dark' : 'Light'} mode lives under Appearance. Opening it.`);
    const nav = q('.m-nav[data-pane="appearance"]');
    await pointAt(nav, id); spot(nav); await tap(nav, id); pane('appearance'); await wait(350, id);
    const sw = $('m-dark'); sw.classList.toggle('on', !targetDark);
    await pointAt(sw, id); spot(sw.parentElement); await tap(sw, id);
    sw.classList.toggle('on', targetDark); M.app.classList.toggle('dark', targetDark);
    syncDarkCmdLabel();
    say(`Done. ${targetDark ? 'Dark' : 'Light'} mode is on.`);
  },
  light(id) { return SCENES.dark(id, false); },
  async blocked(id) {
    say('Blocked accounts are in Privacy. Let me look.');
    const nav = q('.m-nav[data-pane="privacy"]');
    await pointAt(nav, id); spot(nav); await tap(nav, id); pane('privacy'); await wait(350, id);
    const row = $('m-blocked');
    await pointAt(row, id); spot(row); await tap(row, id);
    $('m-pop').classList.add('on'); await wait(300, id); spot($('m-pop'));
    say("You've blocked 3 accounts: @spamking, @not_a_bot and @mark.r.");
  },
  async bigger(id) {
    say('Text size is under Appearance.');
    const nav = q('.m-nav[data-pane="appearance"]');
    await pointAt(nav, id); spot(nav); await tap(nav, id); pane('appearance'); await wait(350, id);
    const seg = q('.m-seg'), L = seg.children[2];
    await pointAt(L, id); spot(seg); await tap(L, id);
    [...seg.children].forEach((c) => c.classList.toggle('on', c === L));
    say('Text is now large. Say “smaller” any time to undo it.');
  },
  async cancel(id) {
    say('Your plan is in Billing.');
    const nav = q('.m-nav[data-pane="billing"]');
    await pointAt(nav, id); spot(nav); await tap(nav, id); pane('billing'); await wait(350, id);
    const btn = $('m-cancel');
    await pointAt(btn, id); spot(btn, true);
    say('Cancelling ends your Pro plan on 3 Dec. Should I go ahead?');
    M.yn.hidden = false;
  },
};
async function play(name, arg) {
  const id = ++run;
  document.querySelectorAll('.cmd').forEach((b) => b.classList.toggle('on', b.dataset.cmd === name));
  resetMini();
  try { await SCENES[name](id, arg); } catch {}
  if (id === run) document.querySelectorAll('.cmd').forEach((b) => b.classList.remove('on'));
}
M.yn.addEventListener('click', async (e) => {
  const b = e.target.closest('button'); if (!b) return;
  const id = ++run;
  M.yn.hidden = true;
  if (b.dataset.yn === 'yes') {
    try { await tap($('m-cancel'), id); } catch { return; }
    spot(null);
    say("Okay, it's cancelled. This is only a demo, so your real plan is safe.");
  } else { spot(null); say('Kept. Nothing changed.'); }
});
let userTouched = false;
document.querySelectorAll('.cmd').forEach((b) => b.addEventListener('click', () => { userTouched = true; play(b.dataset.cmd); }));
$('ask-form').addEventListener('submit', (e) => {
  e.preventDefault(); userTouched = true;
  const t = $('ask').value.toLowerCase().trim(); if (!t) return $('ask').focus();
  $('ask').value = '';
  const name = /light/.test(t) ? 'light' : /dark|night|theme/.test(t) ? 'dark' : /block/.test(t) ? 'blocked' : /cancel|plan|billing|subscri|unsubscri/.test(t) ? 'cancel' : /big|large|size|text|font|read/.test(t) ? 'bigger' : '';
  if (name) return play(name, name === 'dark' ? true : undefined);
  ++run; resetMini();
  say('In this demo I only know a few tricks. Try dark mode, blocked accounts, text size or your plan. On your site I learn all of it.');
});
$('ask').addEventListener('input', () => { M.face.classList.remove('talk'); void M.face.offsetWidth; M.face.classList.add('talk'); });

// ---- Init ----
$('site-url').value = `${location.origin}/demo/`;
$('explore-url').value = `${location.origin}/demo/`;
$('check-url').value = `${location.origin}/demo/`;
moodFromUrl();
getViz(); // mount the scan animation (if present) so it can show its idle state
updateGenerate();
loadCatalog();
loadVoices();
// One orchestrated moment: the demo plays itself once unless the visitor gets there first.
if (!reduced()) setTimeout(() => { if (!userTouched) play('dark'); }, 1600);

// ---- Royal decree ticker ----
const DECREES = [
  'Now with 100% mandatory approval rating.',
  'Veni, Vidi, Clicki.',
  "L'interface, c'est moi.",
  'Your UX is under new management.',
  'Et tu, Cookie Banner?',
  'A polite coup against buried settings.',
  'Short on clicks, big on conquest.',
];
const decreeTicker = $('decree-ticker');
const decreeText = $('decree-text');
if (decreeTicker && decreeText) {
  let decreeIdx = 0;
  let decreePaused = false;
  const showDecree = (nextIdx, animate = true) => {
    decreeIdx = (nextIdx + DECREES.length) % DECREES.length;
    decreeText.textContent = DECREES[decreeIdx];
    if (animate && !reduced()) {
      decreeTicker.classList.remove('pop');
      void decreeTicker.offsetWidth;
      decreeTicker.classList.add('pop');
    }
  };
  decreeTicker.addEventListener('click', () => showDecree(decreeIdx + 1));
  decreeTicker.addEventListener('pointerenter', () => { decreePaused = true; });
  decreeTicker.addEventListener('pointerleave', () => { decreePaused = false; });
  decreeTicker.addEventListener('focus', () => { decreePaused = true; });
  decreeTicker.addEventListener('blur', () => { decreePaused = false; });
  if (!reduced()) {
    setInterval(() => {
      if (!decreePaused && !document.hidden) showDecree(decreeIdx + 1, false);
    }, 6500);
  }
}
