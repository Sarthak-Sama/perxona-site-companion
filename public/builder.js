// Builder: avatar + voice + crawl → manifest → snippet. Plain JS, no build.
const $ = (id) => document.getElementById(id);
const API = location.origin;
let manifest = null;
let manifestUrl = '';
let siteSaved = '';

const setStatus = (id, msg, err = false) => { const el = $(id); el.textContent = msg; el.classList.toggle('err', err); };
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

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

$('preview').addEventListener('click', async () => {
  const btn = $('preview');
  btn.disabled = true; btn.textContent = '… Loading';
  try {
    const r = await fetch(`${API}/api/tts`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: "Hi! I can find any setting on this site for you. Just ask.", voiceId: $('voice').value }) });
    if (!r.ok) throw new Error((await r.json()).error);
    const audio = new Audio(URL.createObjectURL(await r.blob()));
    btn.textContent = '■ Playing';
    audio.onended = () => { btn.disabled = false; btn.textContent = '▶ Preview'; };
    await audio.play();
    setStatus('voice-status', '');
  } catch (e) {
    btn.disabled = false; btn.textContent = '▶ Preview';
    setStatus('voice-status', `Preview failed: ${e.message}`, true);
  }
});

const KIND_ICON = { page: '▤', tab: '⊟', accordion: '▾', dialog: '◫', drawer: '◨', menu: '☰', section: '◇' };

function ctlRow(c) {
  return `<div class="ctl ${c.danger ? 'danger' : ''}"><input type="checkbox" title="Requires confirmation" data-id="${esc(c.id)}" ${c.danger ? 'checked' : ''}><code>${esc(c.id)}</code> ${esc(c.label)}<span class="path">${esc((c.revealPath || []).join(' › '))}</span></div>`;
}

// Per-kind counts, e.g. "9 page · 13 tab · 5 accordion"
function kindCounts(m) {
  const k = {};
  for (const v of m.views || []) k[v.kind] = (k[v.kind] || 0) + 1;
  return k;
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
  const node = (v, depth) => {
    const own = ctls.get(v.id) || [];
    const sub = kids.get(v.id) || [];
    return `<details class="view k-${esc(v.kind)}" ${depth === 0 && dangerIn(v) ? 'open' : ''}>
      <summary><span class="kind" title="${esc(v.kind)}">${KIND_ICON[v.kind] || '•'} ${esc(v.kind)}</span> ${esc(v.title)} <small>${total(v)} controls${v.path?.length ? ` · via ${esc(v.path.join(' › '))}` : ''}</small>${v.summary ? `<small class="sum">${esc(v.summary)}</small>` : ''}${v.tasks?.length ? `<small class="sum tasks" title="${esc(v.desc || '')}">Try: ${v.tasks.slice(0, 3).map((t) => `“${esc(t)}”`).join(' · ')}</small>` : ''}</summary>
      <div class="vbody">${own.map(ctlRow).join('')}${sub.map((ch) => node(ch, depth + 1)).join('')}</div>
    </details>`;
  };
  const roots = kids.get('') || [];
  const loose = ctls.get('') || [];
  $('tree').innerHTML = roots.map((v) => node(v, 0)).join('') + (loose.length ? `<details class="view"><summary>Other controls <small>${loose.length}</small></summary><div class="vbody">${loose.map(ctlRow).join('')}</div></details>` : '');
  $('tree').hidden = false;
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
    <details ${list.some((c) => c.danger) ? 'open' : ''}><summary>${esc(title(route))} <small>${esc(route)} · ${list.length} controls</small></summary>
    ${list.map(ctlRow).join('')}
    </details>`).join('');
  $('tree').hidden = false;
}

function describe(m, pages) {
  const danger = m.controls.filter((c) => c.danger).length;
  const k = kindCounts(m);
  const kinds = Object.entries(k).map(([n, v]) => `${v} ${n}${v === 1 ? '' : 's'}`).join(', ');
  return `${pages ? `${pages} page(s), ` : ''}${m.routes.length} routes${kinds ? `, ${kinds}` : ''}, ${m.controls.length} controls (${danger} flagged destructive). Uncheck/check to change confirmation rules.`;
}

// ---- Enrich with AI (POST /api/enrich adds intent keywords, descriptions and example tasks; CONTRACT §7) ----
const enrichBar = document.createElement('div');
enrichBar.className = 'row';
enrichBar.hidden = true;
enrichBar.innerHTML = `<label style="display:flex;gap:8px;align-items:center;margin:0"><input type="checkbox" id="enrich-on" checked style="width:auto"> Enrich with AI</label>
  <button id="enrich-now" class="ghost">Enrich now</button><span class="status" id="enrich-status">Adds synonyms and example requests so the assistant understands what people mean, not just what the labels say.</span>`;
$('tree').before(enrichBar);

async function enrich(force = false) {
  if (!manifest?.views?.length) { setStatus('enrich-status', 'Enrichment needs a v2 manifest with views (use the crawler or explorer).', true); return false; }
  $('enrich-now').disabled = true;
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
  } finally { $('enrich-now').disabled = false; }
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
  if (c) { c.danger = e.target.checked || undefined; e.target.closest('.ctl').classList.toggle('danger', e.target.checked); }
});

$('ingest').addEventListener('click', async () => {
  const url = $('site-url').value.trim();
  if (!url) return setStatus('ingest-status', 'Enter a URL first', true);
  $('ingest').disabled = true;
  setStatus('ingest-status', 'Crawling…');
  try {
    const r = await fetch(`${API}/api/crawl?url=${encodeURIComponent(url)}`);
    const data = await r.json();
    if (!r.ok) throw new Error(data.error);
    manifest = data.manifest;
    setStatus('ingest-status', describe(manifest, data.pages));
    renderTree();
    await autoEnrich();
  } catch (e) {
    setStatus('ingest-status', `Crawl failed: ${e.message}`, true);
  } finally { $('ingest').disabled = false; }
});

// ---- Ingest mode toggle + browser explorer ----
function setMode(mode) {
  $('mode-crawl').hidden = mode !== 'crawl';
  $('mode-explore').hidden = mode !== 'explore';
  $('tab-crawl').classList.toggle('on', mode === 'crawl');
  $('tab-explore').classList.toggle('on', mode === 'explore');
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
  $('explore-load').disabled = true;
  setStatus('explore-status', 'Loading…');
  try {
    const r = await fetch(u);
    if (r.status === 404 && !typed) throw new Error('no site map yet. Run the explorer first');
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const m = await r.json();
    if (!m || !Array.isArray(m.controls) || !Array.isArray(m.routes)) throw new Error('not a manifest');
    manifest = m;
    setStatus('explore-status', describe(manifest));
    renderTree();
    await autoEnrich();
  } catch (e) {
    setStatus('explore-status', `Could not load manifest: ${e.message}`, true);
  } finally { $('explore-load').disabled = false; }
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

$('generate').addEventListener('click', async () => {
  // Zero-config: with no manifest the snippet still works (the SDK scans the page); saving one just makes it richer.
  if (!manifest) {
    manifestUrl = '';
    $('snippet').textContent = snippet(); $('snippet').hidden = false; $('copy').disabled = false; $('open-demo').disabled = true;
    return setStatus('gen-status', 'No site map yet: the snippet will scan each page live. Ingest or explore a site (step 3) for a fuller map.');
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
  $('generate').disabled = true;
  try {
    if ($('enrich-on').checked && needsEnrich()) { // enrich before saving, folding in any action-map edits
      const keep = manifest; manifest = m;
      if (!(await enrich())) manifest = keep; else m = manifest;
    }
    const r = await fetch(`${API}/api/manifest`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(m) });
    const data = await r.json();
    if (!r.ok) throw new Error(data.error);
    manifestUrl = data.url;
    siteSaved = data.site || '';
    if (!siteSaved) $('pin').checked = true; // no http(s) origin to key on: only a pinned manifest can work
    $('snippet').textContent = snippet();
    $('snippet').hidden = false;
    $('copy').disabled = false; $('open-demo').disabled = false;
    setStatus('gen-status', siteSaved ? `Saved as the live site map for ${siteSaved} (${JSON.stringify(m).length.toLocaleString()} bytes).` : `Manifest saved (${JSON.stringify(m).length.toLocaleString()} bytes), but its site is not an http(s) URL, so it can only be pinned.`);
  } catch (e) {
    setStatus('gen-status', `Save failed: ${e.message}`, true);
  } finally { $('generate').disabled = false; }
});

$('pin').addEventListener('change', () => { if (!$('snippet').hidden) $('snippet').textContent = snippet(); });

$('check').addEventListener('click', async () => {
  const origin = originOf($('check-url').value);
  if (!origin) return setStatus('check-status', 'Enter your site URL (including https://).', true);
  $('check').disabled = true;
  setStatus('check-status', 'Checking…');
  try {
    const r = await fetch(`${API}/api/manifest?site=${encodeURIComponent(origin)}`, { cache: 'no-store' });
    if (r.status === 404) return setStatus('check-status', `No site map for ${origin} yet. Save one above, or open your site once with the snippet installed: it scans itself, and ?pxo-explore builds the full map.`, true);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const m = await r.json();
    const when = r.headers.get('X-Pxo-Updated');
    setStatus('check-status', `Live site map for ${origin}: ${m.views?.length ?? 0} views, ${m.controls.length} controls${when ? `, updated ${new Date(when).toLocaleString()}` : ''}${m.generatedBy ? ` (${m.generatedBy})` : ''}. The snippet will use it.`);
  } catch (e) { setStatus('check-status', `Check failed: ${e.message}`, true); }
  finally { $('check').disabled = false; }
});

$('copy').addEventListener('click', async () => {
  await navigator.clipboard.writeText($('snippet').textContent);
  $('copy').textContent = 'Copied ✓'; setTimeout(() => ($('copy').textContent = 'Copy'), 1500);
});

$('open-demo').addEventListener('click', () => {
  const q = new URLSearchParams({ 'pxo-manifest': manifestUrl });
  if ($('voice').value) q.set('pxo-voice', $('voice').value);
  if ($('avatar').value) q.set('pxo-avatar', $('avatar').value);
  if ($('scene').value) q.set('pxo-scene', $('scene').value);
  window.open(`/demo/?${q}`, '_blank');
});

$('site-url').value = `${location.origin}/demo/`;
$('explore-url').value = `${location.origin}/demo/`;
$('check-url').value = `${location.origin}/demo/`;
setMode('crawl');
loadCatalog();
loadVoices();
