// Manifest enrichment (CONTRACT §7): one LLM call per batch of views adds intent vocabulary so the agent can match
// "people I've muted" to "Muted words" without relying on the exact label.
//   views[i].desc (<=100 chars), views[i].keywords (6-12), views[i].tasks (2-4), controls[i].keywords (<=6, important only), manifest.enrichedAt
// Plain ESM, no deps (fetch only). Idempotent: items that already carry the fields are skipped unless `force`.
import { env } from './http.js';

const DEFAULTS = { batchSize: 12, concurrency: 4, deadlineMs: 50_000, callTimeoutMs: 40_000 };
const MAX_CTL_PER_VIEW = 14;
const SKIP_BTN = /^(close|cancel|dismiss|reset|apply|add\b|download|sign out)/i;

const clip = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const uniq = (a, max, len, lower) => {
  const out = [];
  for (const x of Array.isArray(a) ? a : []) {
    let t = clip(typeof x === 'string' ? x : '', len);
    if (lower) t = t.toLowerCase();
    if (t && !out.some((y) => y.toLowerCase() === t.toLowerCase())) out.push(t);
    if (out.length >= max) break;
  }
  return out;
};

/** Controls worth their own keywords: toggles, selects, checkboxes, danger buttons and primary buttons. Max MAX_CTL_PER_VIEW. */
function importantControls(controls) {
  const rank = (c) => (c.danger ? 0 : c.role === 'switch' ? 1 : c.role === 'select' ? 2 : c.role === 'button' && !SKIP_BTN.test(c.label) ? 3 : c.role === 'checkbox' ? 4 : 9);
  return controls.filter((c) => rank(c) < 9 && !/^close-/.test(c.id)).sort((a, b) => rank(a) - rank(b)).slice(0, MAX_CTL_PER_VIEW);
}

const isDone = (v, ctls) => !!(v.desc && v.keywords?.length && v.tasks?.length) && ctls.every((c) => c.keywords?.length);

function buildPlan(manifest, force) {
  const byId = new Map(manifest.views.map((v) => [v.id, v]));
  const ctlsOf = new Map();
  for (const c of manifest.controls) (ctlsOf.get(c.view) ?? ctlsOf.set(c.view, []).get(c.view)).push(c);
  const crumbs = (v) => { const t = []; for (let x = v, n = 0; x && n < 6; x = byId.get(x.parent), n++) t.unshift(x.title); return t.join(' > '); };
  const items = [];
  for (const v of manifest.views) {
    const all = ctlsOf.get(v.id) ?? [];
    const important = importantControls(all);
    if (!force && isDone(v, important)) continue;
    items.push({ view: v, important, crumbs: crumbs(v), others: all.filter((c) => c.role !== 'link' && !important.includes(c)).slice(0, 8).map((c) => clip(c.label, 30)) });
  }
  return items;
}

const SYSTEM = `You write search vocabulary for a voice assistant that operates a website for its users. Given UI views (pages, tabs, accordions, dialogs) of one site, output how real users would ASK for them.
Return STRICT JSON only: {"views":[{"i":<number>,"desc":"...","keywords":["..."],"tasks":["..."],"controls":{"<n>":["..."]}}]}
Per view:
- desc: at most 100 characters, plain words, what a user can do there (e.g. "Hide comments containing words you never want to see").
- keywords: 8 to 12 lowercase synonyms and everyday phrasings a user might say for this view, including words NOT in its title (e.g. for "Muted words": "people i've muted", "silence", "hide words", "filter comments"). Mix short phrases (1-4 words) with single everyday words, covering the goal ("cheaper", "budget" for a price filter) and the problem words ("dizzy", "annoying") a person might use.
- tasks: 2 to 4 example requests a user would say aloud ("Mute the word spoiler", "Show who I've muted").
- controls: only for the controls listed with numbers [n] under the view: up to 6 lowercase user phrasings each (synonyms, goals and everyday words, not the label itself). Omit controls that need none.
Every listed view must appear exactly once, keyed by its "i". No markdown, no commentary.`;

function renderBatch(batch) {
  return batch.map((it, i) => {
    const v = it.view;
    const lines = [`[${i}] ${v.kind}: ${it.crumbs}${v.kind === 'page' ? ` (${v.route})` : ''}`];
    if (v.summary) lines.push(`  summary: ${clip(v.summary, 140)}`);
    if (it.important.length) lines.push('  controls: ' + it.important.map((c, n) => `[${n}] ${clip(c.label, 40)} (${c.role}${c.danger ? ', danger' : ''})`).join('; '));
    if (it.others.length) lines.push('  other controls: ' + it.others.join('; '));
    return lines.join('\n');
  }).join('\n');
}

function parseJson(text) {
  const s = String(text ?? '').trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
  try { return JSON.parse(s); } catch {}
  const a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a >= 0 && b > a) { try { return JSON.parse(s.slice(a, b + 1)); } catch {} }
  throw new Error('model did not return JSON');
}

async function callLLM(user, cfg) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(new Error('LLM call timeout')), cfg.callTimeoutMs);
  try {
    const r = await fetch(`${cfg.baseUrl}/chat/completions`, {
      method: 'POST', signal: ctl.signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.apiKey}` },
      body: JSON.stringify({
        model: cfg.model, messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: user }],
        response_format: { type: 'json_object' }, reasoning_effort: 'none', temperature: 0.3, max_tokens: 7000,
      }),
    });
    if (!r.ok) throw new Error(`LLM ${r.status}: ${(await r.text().catch(() => '')).slice(0, 200)}`);
    const j = await r.json();
    return parseJson(j.choices?.[0]?.message?.content);
  } finally { clearTimeout(timer); }
}

function applyResult(batch, res) {
  let n = 0;
  const arr = Array.isArray(res?.views) ? res.views : Array.isArray(res) ? res : [];
  for (const o of arr) {
    const it = batch[Number(o?.i)];
    if (!it) continue;
    const desc = clip(o.desc, 100), keywords = uniq(o.keywords, 12, 40, true), tasks = uniq(o.tasks, 4, 80, false);
    if (!desc || keywords.length < 2) continue;
    Object.assign(it.view, { desc, keywords, tasks });
    for (const [k, list] of Object.entries(o.controls && typeof o.controls === 'object' ? o.controls : {})) {
      const c = it.important[Number(k)]; const kw = uniq(list, 6, 40, true);
      if (c && kw.length) c.keywords = kw;
    }
    n++;
  }
  return n;
}

/**
 * Enrich a ManifestV2. Returns a new object; the input is untouched.
 * opts: { force, apiKey, baseUrl, model, batchSize, concurrency, deadlineMs, stats, onProgress }
 * `opts.stats` (if given) receives { views, batches, enriched, failed, skipped, ms }.
 */
export async function enrichManifest(manifest, opts = {}) {
  const t0 = Date.now();
  const cfg = {
    ...DEFAULTS,
    apiKey: opts.apiKey ?? env('LLM_API_KEY'),
    baseUrl: (opts.baseUrl ?? env('LLM_BASE_URL', 'https://api.aiand.com/v1')).replace(/\/$/, ''),
    model: opts.model ?? env('LLM_MODEL', 'deepseek-ai/deepseek-v4.1-flash-1017'),
    ...Object.fromEntries(['batchSize', 'concurrency', 'deadlineMs', 'callTimeoutMs'].filter((k) => opts[k] != null).map((k) => [k, opts[k]])),
  };
  if (!Array.isArray(manifest?.views) || !manifest.views.length) throw new Error('enrich needs a v2 manifest with views');
  if (!cfg.apiKey) throw new Error('LLM_API_KEY not set');
  const m = structuredClone(manifest);
  const items = buildPlan(m, !!opts.force);
  const stats = { views: m.views.length, batches: 0, enriched: 0, failed: 0, skipped: m.views.length - items.length, ms: 0 };
  const batches = [];
  for (let i = 0; i < items.length; i += cfg.batchSize) batches.push(items.slice(i, i + cfg.batchSize));
  stats.batches = batches.length;
  let next = 0;
  const worker = async () => {
    while (next < batches.length) {
      const batch = batches[next++];
      let got = 0;
      for (let attempt = 0; attempt < 2 && !got && Date.now() - t0 < cfg.deadlineMs; attempt++) {
        try { got = applyResult(batch, await callLLM(renderBatch(batch), cfg)); } catch (e) { stats.error = String(e?.message ?? e); }
      }
      stats.enriched += got; stats.failed += batch.length - got;
      opts.onProgress?.({ done: stats.enriched + stats.failed, total: items.length });
    }
  };
  await Promise.all(Array.from({ length: Math.min(cfg.concurrency, batches.length) }, worker));
  if (stats.enriched || !items.length) m.enrichedAt = new Date().toISOString();
  stats.ms = Date.now() - t0;
  if (opts.stats) Object.assign(opts.stats, stats);
  return m;
}

export default enrichManifest;
