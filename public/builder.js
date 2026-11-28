// Builder: avatar + voice + crawl → manifest → snippet. Plain JS, no build.
const $ = (id) => document.getElementById(id);
const API = location.origin;
let manifest = null;
let manifestUrl = '';
let siteSaved = '';

const setStatus = (id, msg, err = false) => { const el = $(id); el.textContent = msg; el.classList.toggle('err', err); };
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const busy = (id, on) => { $(id).classList.toggle('busy', on); };
const ico = (n, cls = '') => `<svg class="ico ${cls}" aria-hidden="true"><use href="#i-${n}"/></svg>`;

// ---- Scan animation slot (window.ScanViz is optional; every call is a no-op if it is absent) ----
let _viz = null;
function getViz() {
  if (_viz || !window.ScanViz) return _viz;
  try { _viz = window.ScanViz.mount($('scan-viz')); $('scan-viz').classList.add('mounted'); } catch (e) { console.warn('ScanViz unavailable', e); }
  return _viz;
}
const vz = (fn, ...args) => { try { const v = getViz(); if (v && typeof v[fn] === 'function') v[fn](...args); } catch (e) { console.warn('ScanViz', fn, e); } };
const vizStats = (m) => ({
  views: m.views?.length || 0,
  controls: m.controls.length,
  hidden: m.controls.filter((c) => (c.revealPath || []).length).length,
  danger: m.controls.filter((c) => c.danger).length,
});

async function loadCatalog() {
  try {
    const { avatars = [], scenes = [] } = await (await fetch(`${API}/api/avatars`)).json();
    for (const a of avatars) $('avatar').append(new Option(a.name, a.id));
    for (const s of scenes) $('scene').append(new Option(`${s.name}${s.tags?.includes('background:transparent') ? ' (transparent)' : ''}`, s.id));
  } catch {}
}

async function loadVoices() {
  try {
    const r = await fetch(`${API}/api/voices`);
    const { voices = [], error } = await r.json();
    if (!r.ok) throw new Error(error);
    $('voice').innerHTML = '';
    for (const v of voices) $('voice').append(new Option(`${v.name}${v.labels?.accent ? ` · ${v.labels.accent}` : ''}`, v.voice_id));
  } catch (e) {
    $('voice').innerHTML = '<option value="">Default voice</option>';
    setStatus('voice-status', `Could not list voices: ${e.message}`, true);
  }
}

// ---- Voice preview: idle → loading → playing, and a second press stops it ----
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

const KIND_ICON = { page: 'page', tab: 'tab', accordion: 'accordion', dialog: 'dialog', drawer: 'drawer', menu: 'menu', section: 'section' };
const kindIco = (k) => ico(KIND_ICON[k] || 'dot', 'kico');

function ctlRow(c) {
  return `<div class="ctl ${c.danger ? 'danger' : ''}"><input type="checkbox" class="check" title="Ask for confirmation before running" aria-label="Ask before running ${esc(c.label)}" data-id="${esc(c.id)}" ${c.danger ? 'checked' : ''}><div class="l"><span>${esc(c.label)}</span><code>${esc(c.id)}</code></div><span class="path">${esc((c.revealPath || []).join(' › '))}</span></div>`;
}

// Per-kind counts, e.g. "9 page · 13 tab · 5 accordion"
function kindCounts(m) {
  const k = {};
  for (const v of m.views || []) k[v.kind] = (k[v.kind] || 0) + 1;
  return k;
}

// Chips above the outline: per-kind view counts, control total, and how many ask first.
function renderKinds() {
  const k = kindCounts(manifest);
  const n = manifest.controls.filter((c) => c.role !== 'link').length;
  const danger = manifest.controls.filter((c) => c.danger).length;
  const chip = (num, label, cls = '') => `<span class="chip ${cls}"><b>${num}</b> ${label}</span>`;
  $('kinds').innerHTML = Object.entries(k).map(([name, v]) => chip(v, v === 1 ? name : `${name}s`)).join('') + chip(n, n === 1 ? 'control' : 'controls') + (danger ? chip(danger, 'ask first', 'warn') : '');
  $('kinds').hidden = false;
}

function showTree() {
  $('outline').hidden = false;
  renderKinds();
}

function renderTree() {
  const shown = (c) => c.role !== 'link';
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
  const node = (v, depth) => {
    const own = ctls.get(v.id) || [];
    const subs = kids.get(v.id) || [];
    const n = total(v);
    return `<details class="view k-${esc(v.kind)}" ${depth === 0 && dangerIn(v) ? 'open' : ''}>
      <summary>${ico('chev', 'chev')}${kindIco(v.kind)}<span class="nm" title="${esc(v.kind)}">${esc(v.title)}<em>${esc(v.kind)}</em></span><span class="meta">${dangerIn(v) ? '<i class="dng" title="Contains destructive controls"></i>' : ''}${n ? `${n} ${n === 1 ? 'control' : 'controls'}` : ''}</span>${sub(v)}</summary>
      <div class="vbody">${own.map(ctlRow).join('')}${subs.map((ch) => node(ch, depth + 1)).join('')}</div>
    </details>`;
  };
  const roots = kids.get('') || [];
  const loose = ctls.get('') || [];
  $('tree').innerHTML = roots.map((v) => node(v, 0)).join('') + (loose.length ? `<details class="view"><summary>${ico('chev', 'chev')}${ico('folder', 'kico')}<span class="nm">Other controls</span><span class="meta">${loose.length}</span></summary><div class="vbody">${loose.map(ctlRow).join('')}</div></details>` : '');
  showTree();
}

function renderFlatTree() {
  const groups = new Map();
  for (const c of manifest.controls) {
    if (c.role === 'link') continue;
    const k = c.route;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(c);
  }
  const title = (r) => manifest.routes.find((x) => x.route === r)?.title || r;
  $('tree').innerHTML = [...groups].map(([route, list]) => `
    <details class="view k-page" ${list.some((c) => c.danger) ? 'open' : ''}><summary>${ico('chev', 'chev')}${ico('page', 'kico')}<span class="nm">${esc(title(route))}<em>${esc(route)}</em></span><span class="meta">${list.length} ${list.length === 1 ? 'control' : 'controls'}</span></summary>
    <div class="vbody">${list.map(ctlRow).join('')}</div>
    </details>`).join('');
  showTree();
}

function describe(m, pages) {
  const views = m.views?.length || 0;
  const n = m.controls.filter((c) => c.role !== 'link').length;
  const routes = m.routes.length;
  return `Found ${views ? `${views} ${views === 1 ? 'view' : 'views'} and ` : ''}${n} ${n === 1 ? 'control' : 'controls'} across ${routes} ${routes === 1 ? 'route' : 'routes'}${pages ? ` (${pages} ${pages === 1 ? 'page' : 'pages'} fetched)` : ''}. Tick a control to make it ask before running.`;
}

// ---- Enrich with AI (POST /api/enrich adds intent keywords, descriptions and example tasks; CONTRACT §7) ----
const enrichBar = $('enrich-bar');

async function enrich(force = false) {
  if (!manifest?.views?.length) { setStatus('enrich-status', 'Enrichment needs a v2 manifest with views (use the crawler or explorer).', true); return false; }
  $('enrich-now').disabled = true; busy('enrich-now', true);
  vz('phase', 'enrich');
  setStatus('enrich-status', 'Enriching with AI… (about 10 seconds)');
  try {
    const r = await fetch(`${API}/api/enrich${force ? '?force=1' : ''}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(manifest) });
    const data = await r.json();
    if (!r.ok) throw new Error(data.error);
    manifest = data;
    const n = manifest.views.filter((v) => v.keywords?.length).length;
    setStatus('enrich-status', `Enriched ${n} of ${manifest.views.length} views.`);
    renderTree();
    return true;
  } catch (e) {
    setStatus('enrich-status', `Enrich failed (you can still save): ${e.message}`, true);
    return false;
  } finally { $('enrich-now').disabled = false; busy('enrich-now', false); }
}
const needsEnrich = () => !!manifest?.views?.length && !manifest.enrichedAt;
async function autoEnrich() {
  enrichBar.hidden = false;
  if ($('enrich-on').checked && needsEnrich()) await enrich();
}
$('enrich-now').addEventListener('click', () => enrich(true));

$('tree').addEventListener('change', (e) => {
  const id = e.target.dataset?.id; if (!id) return;
  const c = manifest.controls.find((x) => x.id === id);
  if (c) { c.danger = e.target.checked || undefined; e.target.closest('.ctl').classList.toggle('danger', e.target.checked); renderKinds(); }
});

$('ingest').addEventListener('click', async () => {
  const url = $('site-url').value.trim();
  if (!url) return setStatus('ingest-status', 'Enter a URL first', true);
  $('ingest').disabled = true; busy('ingest', true);
  setStatus('ingest-status', 'Scanning…');
  vz('start', url);
  vz('phase', 'fetch');
  try {
    const r = await fetch(`${API}/api/crawl?url=${encodeURIComponent(url)}`);
    const data = await r.json();
    if (!r.ok) throw new Error(data.error);
    manifest = data.manifest;
    vz('phase', 'parse');
    vz('phase', 'views');
    vz('reveal', manifest);
    setStatus('ingest-status', describe(manifest, data.pages));
    renderTree();
    refreshProgress();
    await autoEnrich();
  } catch (e) {
    setStatus('ingest-status', `Scan failed: ${e.message}`, true);
    vz('error', e.message);
  } finally { $('ingest').disabled = false; busy('ingest', false); }
});

// ---- Ingest mode toggle + browser explorer ----
function setMode(mode) {
  $('mode-crawl').hidden = mode !== 'crawl';
  $('mode-explore').hidden = mode !== 'explore';
  $('tab-crawl').classList.toggle('on', mode === 'crawl');
  $('tab-explore').classList.toggle('on', mode === 'explore');
  $('tab-crawl').setAttribute('aria-pressed', String(mode === 'crawl'));
  $('tab-explore').setAttribute('aria-pressed', String(mode === 'explore'));
  $('modes').dataset.on = mode;
}
$('tab-crawl').addEventListener('click', () => setMode('crawl'));
$('tab-explore').addEventListener('click', () => setMode('explore'));

const originOf = (raw) => { try { const u = new URL(String(raw).trim()); return /^https?:$/.test(u.protocol) ? u.origin : ''; } catch { return ''; } };

function exploreUrl() {
  const raw = $('explore-url').value.trim();
  let u;
  try { u = new URL(raw); } catch { return ''; }
  const sep = u.search || raw.includes('?') ? '&' : '?';
  // Keep any #hash after the query.
  return u.hash ? raw.replace(u.hash, '') + sep + 'pxo-explore' + u.hash : raw + sep + 'pxo-explore';
}
$('explore-open').addEventListener('click', () => {
  const u = exploreUrl();
  if (!u) return setStatus('explore-status', 'Enter a valid site URL first (including https://).', true);
  window.open(u, '_blank');
  setStatus('explore-status', 'Opened. Wait for the dock to say "Site map updated" (about a minute). It is saved as the live site map for that origin; press Load site map to review it.');
});
$('explore-load').addEventListener('click', async () => {
  const typed = $('explore-manifest').value.trim();
  const origin = originOf($('explore-url').value);
  const u = typed || (origin && `${API}/api/manifest?site=${encodeURIComponent(origin)}`);
  if (!u) return setStatus('explore-status', 'Enter the site URL above (or a manifest URL).', true);
  $('explore-load').disabled = true; busy('explore-load', true);
  setStatus('explore-status', 'Loading…');
  vz('start', origin || u);
  vz('phase', 'fetch');
  try {
    const r = await fetch(u);
    if (r.status === 404 && !typed) throw new Error('no site map yet. Run the explorer first');
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const m = await r.json();
    if (!m || !Array.isArray(m.controls) || !Array.isArray(m.routes)) throw new Error('not a manifest');
    manifest = m;
    vz('phase', 'parse');
    vz('phase', 'views');
    vz('reveal', manifest);
    setStatus('explore-status', describe(manifest));
    renderTree();
    refreshProgress();
    await autoEnrich();
  } catch (e) {
    setStatus('explore-status', `Could not load manifest: ${e.message}`, true);
    vz('error', e.message);
  } finally { $('explore-load').disabled = false; busy('explore-load', false); }
});
$('site-url').addEventListener('input', () => { $('check-url').value = $('site-url').value; if (!$('explore-url').value) $('explore-url').placeholder = $('site-url').value; });

function snippet() {
  const attrs = [
    `src="${API}/sdk/operator.js"`,
    $('avatar').value && `data-avatar="${$('avatar').value}"`,
    $('scene').value && `data-scene="${$('scene').value}"`,
    $('voice').value && `data-voice="${$('voice').value}"`,
    $('pin').checked && manifestUrl && `data-manifest="${manifestUrl}"`,
    'async',
  ].filter(Boolean);
  return `<script ${attrs.join('\n        ')}></script>`;
}

function showSnippet() {
  $('snippet').textContent = snippet();
  $('snippet').hidden = false;
  $('snippet-empty').hidden = true;
  $('copy').disabled = false;
  refreshProgress();
}

$('generate').addEventListener('click', async () => {
  // Zero-config: with no manifest the snippet still works (the SDK scans the page); saving one just makes it richer.
  if (!manifest) {
    manifestUrl = '';
    showSnippet(); $('open-demo').disabled = true;
    return setStatus('gen-status', 'No site map yet: the snippet will scan each page live. Scan or explore a site (step 3) for a fuller map.');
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
    } catch (e) { return setStatus('gen-status', `Action map is not valid JSON: ${e.message}`, true); }
  }
  $('generate').disabled = true; busy('generate', true);
  try {
    if ($('enrich-on').checked && needsEnrich()) { // enrich before saving, folding in any action-map edits
      const keep = manifest; manifest = m;
      if (!(await enrich())) manifest = keep; else m = manifest;
    }
    vz('phase', 'save');
    const r = await fetch(`${API}/api/manifest`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(m) });
    const data = await r.json();
    if (!r.ok) throw new Error(data.error);
    manifestUrl = data.url;
    siteSaved = data.site || '';
    if (!siteSaved) $('pin').checked = true; // no http(s) origin to key on: only a pinned manifest can work
    showSnippet();
    $('open-demo').disabled = false;
    vz('done', vizStats(m));
    setStatus('gen-status', siteSaved ? `Saved as the live site map for ${siteSaved} (${JSON.stringify(m).length.toLocaleString()} bytes).` : `Manifest saved (${JSON.stringify(m).length.toLocaleString()} bytes), but its site is not an http(s) URL, so it can only be pinned.`);
  } catch (e) {
    setStatus('gen-status', `Save failed: ${e.message}`, true);
    vz('error', e.message);
  } finally { $('generate').disabled = false; busy('generate', false); }
});

$('pin').addEventListener('change', () => { if (!$('snippet').hidden) $('snippet').textContent = snippet(); });

$('check').addEventListener('click', async () => {
  const origin = originOf($('check-url').value);
  if (!origin) return setStatus('check-status', 'Enter your site URL (including https://).', true);
  $('check').disabled = true; busy('check', true); $('check-status').classList.remove('ok');
  setStatus('check-status', 'Checking…');
  try {
    const r = await fetch(`${API}/api/manifest?site=${encodeURIComponent(origin)}`, { cache: 'no-store' });
    if (r.status === 404) return setStatus('check-status', `No site map for ${origin} yet. Save one above, or open your site once with the snippet installed: it scans itself, and ?pxo-explore builds the full map.`, true);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const m = await r.json();
    const when = r.headers.get('X-Pxo-Updated');
    $('check-status').classList.add('ok');
    setStatus('check-status', `Live site map for ${origin}: ${m.views?.length ?? 0} views, ${m.controls.filter((c) => c.role !== 'link').length} controls${when ? `, updated ${new Date(when).toLocaleString()}` : ''}${m.generatedBy ? ` (${m.generatedBy})` : ''}. The snippet will use it.`);
  } catch (e) { setStatus('check-status', `Check failed: ${e.message}`, true); }
  finally { $('check').disabled = false; busy('check', false); }
});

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
  clearTimeout(copyTimer);
  copyTimer = setTimeout(() => { $('copy').classList.remove('copied'); $('copy').querySelector('.lbl-t').textContent = 'Copy'; }, 1800);
});

$('open-demo').addEventListener('click', () => {
  const q = new URLSearchParams({ 'pxo-manifest': manifestUrl });
  if ($('voice').value) q.set('pxo-voice', $('voice').value);
  if ($('avatar').value) q.set('pxo-avatar', $('avatar').value);
  if ($('scene').value) q.set('pxo-scene', $('scene').value);
  window.open(`/demo/?${q}`, '_blank');
});

// ---- Stepper: one focused step at a time, free navigation through the progress bar ----
const STEPS = 5;
let cur = 0;
const visited = new Set([0]);
const stepDone = (i) => (i === 2 ? !!manifest : i === 4 ? !$('snippet').hidden : visited.has(i) && i !== cur);
function nextLabel() {
}
function refreshProgress() {
  nextLabel();
  document.querySelectorAll('.seg-step').forEach((b, i) => {
    b.classList.toggle('on', i === cur);
    b.classList.toggle('done', i !== cur && stepDone(i));
    b.setAttribute('aria-selected', String(i === cur));
    b.tabIndex = i === cur ? 0 : -1;
  });
}
function go(i, user = true) {
  cur = Math.max(0, Math.min(STEPS - 1, i));
  visited.add(cur);
  for (let n = 0; n < STEPS; n++) $(`p-${n}`).hidden = n !== cur;
  $('back').hidden = cur === 0;
  $('next').hidden = cur === STEPS - 1;
  $('count').textContent = `Step ${cur + 1} of ${STEPS}`;
  refreshProgress();
  if (user) {
    const top = $('sheet').getBoundingClientRect().top;
    if (top < 56 || top > innerHeight * 0.5) $('sheet').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  }
}
document.querySelectorAll('.seg-step').forEach((b) => {
  b.addEventListener('click', () => go(+b.dataset.i));
  b.addEventListener('keydown', (e) => {
    const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (!d) return;
    e.preventDefault(); go(cur + d, false); $(`t-${cur}`).focus();
  });
});
$('next').addEventListener('click', () => go(cur + 1));
$('back').addEventListener('click', () => go(cur - 1));
$('action-map').addEventListener('input', () => { if (cur === 3) go(3, false); });

$('site-url').value = `${location.origin}/demo/`;
$('explore-url').value = `${location.origin}/demo/`;
$('check-url').value = `${location.origin}/demo/`;
setMode('crawl');
getViz(); // mount the scan animation (if present) so it can show its idle state
go(0, false);
loadCatalog();
loadVoices();
