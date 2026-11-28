// POST /api/log  {sessionId, page, ua, t0?, events:[{t, type, ...}]}  (sent by sdk/src/telemetry.ts, text/plain to avoid a CORS preflight)
// Every event becomes one compact console line (Vercel logs / dev server stdout). Off Vercel it is also appended as raw JSONL
// to .data/logs/<YYYY-MM-DD>/<sessionId>.jsonl (read it with scripts/sessions.mjs).
import { json, fail, preflight } from '../lib/http.js';

export const OPTIONS = preflight;
export const config = { maxDuration: 10 };

const MAX_BODY = 64 * 1024;
const MAX_EVENTS = 500;
const SID_RE = /^[\w-]{4,64}$/;

const val = (v) => { let s = typeof v === 'string' ? JSON.stringify(v) : JSON.stringify(v) ?? ''; return s.length > 300 ? s.slice(0, 300) + '…' : s; };
function line(sid, e) {
  const { t, type, ...rest } = e;
  const kv = Object.entries(rest).map(([k, v]) => `${k}=${val(v)}`).join(' ');
  return `[pxo ${sid.slice(0, 4)} +${Math.round(Number(t) || 0)}ms] ${type}${kv ? ' ' + kv : ''}`;
}

export async function POST(req) {
  if (Number(req.headers.get('content-length') || 0) > MAX_BODY) return fail(413, 'body too large (max 64 KB)');
  let raw;
  try { raw = await req.text(); } catch { return fail(400, 'unreadable body'); }
  if (raw.length > MAX_BODY || new TextEncoder().encode(raw).length > MAX_BODY) return fail(413, 'body too large (max 64 KB)');
  let b;
  try { b = JSON.parse(raw); } catch { return fail(400, 'invalid JSON'); }
  const sid = b?.sessionId;
  if (typeof sid !== 'string' || !SID_RE.test(sid)) return fail(400, 'sessionId must match [\\w-]{4,64}');
  if (!Array.isArray(b.events)) return fail(400, 'events must be an array');
  const events = b.events.slice(0, MAX_EVENTS).filter((e) => e && typeof e === 'object' && typeof e.type === 'string');

  for (const e of events) console.log(line(sid, e));

  if (!process.env.VERCEL && events.length) {
    try {
      const { mkdir, appendFile } = await import('node:fs/promises');
      const { join } = await import('node:path');
      const dir = join(process.cwd(), '.data', 'logs', new Date().toISOString().slice(0, 10));
      await mkdir(dir, { recursive: true });
      const t0 = Number(b.t0) || Date.now();
      await appendFile(join(dir, `${sid}.jsonl`), events.map((e) => JSON.stringify({ ...e, ts: t0 + (Number(e.t) || 0) })).join('\n') + '\n');
    } catch (err) { console.error('[pxo log] write failed', err?.message ?? err); }
  }
  return json({ ok: true, n: events.length });
}
