// Builder: avatar + voice + crawl → manifest → snippet. Plain JS, no build.
const $ = (id) => document.getElementById(id);
const API = location.origin;
let manifest = null;
let manifestUrl = '';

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

function renderTree() {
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
    ${list.map((c) => `<div class="ctl ${c.danger ? 'danger' : ''}"><input type="checkbox" title="Requires confirmation" data-id="${esc(c.id)}" ${c.danger ? 'checked' : ''}><code>${esc(c.id)}</code> ${esc(c.label)}<span class="path">${esc((c.revealPath || []).join(' › '))}</span></div>`).join('')}
    </details>`).join('');
  $('tree').hidden = false;
}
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
    const hidden = manifest.controls.filter((c) => c.revealPath?.length).length;
    const danger = manifest.controls.filter((c) => c.danger).length;
    setStatus('ingest-status', `${data.pages} page(s), ${manifest.routes.length} routes, ${manifest.controls.length} controls (${hidden} hidden, ${danger} flagged destructive). Uncheck/check to change confirmation rules.`);
    renderTree();
  } catch (e) {
    setStatus('ingest-status', `Crawl failed: ${e.message}`, true);
  } finally { $('ingest').disabled = false; }
});

function snippet() {
  const attrs = [
    `src="${API}/sdk/operator.js"`,
    $('avatar').value && `data-avatar="${$('avatar').value}"`,
    $('scene').value && `data-scene="${$('scene').value}"`,
    $('voice').value && `data-voice="${$('voice').value}"`,
    `data-manifest="${manifestUrl}"`,
    'async',
  ].filter(Boolean);
  return `<script ${attrs.join('\n        ')}></script>`;
}

$('generate').addEventListener('click', async () => {
  if (!manifest) return setStatus('gen-status', 'Ingest a site first (step 3).', true);
  const raw = $('action-map').value.trim();
  let m = structuredClone(manifest);
  if (raw) {
    try {
      const extra = JSON.parse(raw);
      for (const c of Array.isArray(extra) ? extra : [extra]) {
        const i = m.controls.findIndex((x) => x.id === c.id);
        const merged = { selector: '', route: c.route || m.routes[0]?.route || '/', label: c.label || c.id, ...(i >= 0 ? m.controls[i] : {}), ...c };
        if (i >= 0) m.controls[i] = merged; else m.controls.unshift(merged);
      }
    } catch (e) { return setStatus('gen-status', `Action map is not valid JSON: ${e.message}`, true); }
  }
  $('generate').disabled = true;
  try {
    const r = await fetch(`${API}/api/manifest`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(m) });
    const data = await r.json();
    if (!r.ok) throw new Error(data.error);
    manifestUrl = data.url;
    $('snippet').textContent = snippet();
    $('snippet').hidden = false;
    $('copy').disabled = false; $('open-demo').disabled = false;
    setStatus('gen-status', `Manifest saved (${JSON.stringify(m).length.toLocaleString()} bytes).`);
  } catch (e) {
    setStatus('gen-status', `Save failed: ${e.message}`, true);
  } finally { $('generate').disabled = false; }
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
loadCatalog();
loadVoices();
