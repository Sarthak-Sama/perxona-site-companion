// POST /api/enrich  ManifestV2 -> enriched ManifestV2 (adds views[].desc/keywords/tasks, controls[].keywords, enrichedAt). CONTRACT §4/§7.
// ?force=1 re-enriches items that already carry the fields.
import { json, fail, preflight, env } from '../lib/http.js';
import { enrichManifest } from '../lib/enrich.js';

export const OPTIONS = preflight;
export const config = { maxDuration: 60 };
const MAX_BYTES = 512_000;

export async function POST(req) {
  if (!env('LLM_API_KEY')) return fail(500, 'LLM_API_KEY not set');
  let text;
  try { text = await req.text(); } catch { return fail(400, 'unreadable body'); }
  if (text.length > MAX_BYTES) return fail(413, 'manifest too large (max 512 KB)');
  let m;
  try { m = JSON.parse(text); } catch { return fail(400, 'invalid JSON'); }
  if (!m || !Array.isArray(m.controls) || !Array.isArray(m.views) || !m.views.length) return fail(400, 'a v2 manifest with views[] and controls[] is required');
  const force = ['1', 'true'].includes(new URL(req.url).searchParams.get('force') ?? '');
  const stats = {};
  try {
    const out = await enrichManifest(m, { force, stats, deadlineMs: 50_000 });
    return json(out, 200, { 'X-Enrich-Stats': JSON.stringify(stats), 'Access-Control-Expose-Headers': 'X-Enrich-Stats' });
  } catch (e) {
    return fail(502, `enrich failed: ${String(e?.message ?? e).slice(0, 300)}`);
  }
}
