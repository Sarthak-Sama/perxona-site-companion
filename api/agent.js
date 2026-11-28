// POST /api/agent  {system, messages}  ->  SSE passthrough of an OpenAI-compatible chat completion (DeepSeek via ai&).
// The server owns model, tools and sampling params; the client owns history and executes tool calls.
import { CORS, fail, preflight, env } from '../lib/http.js';
import { TOOL_SCHEMAS } from '../lib/tool-schemas.js';

export const OPTIONS = preflight;
export const config = { maxDuration: 60 };

const ROLES = new Set(['user', 'assistant', 'tool']);
const MAX_SYSTEM = 40 * 1024;
const MAX_MESSAGES = 60;
const HEADERS_TIMEOUT_MS = 8000;

async function callUpstream(model, system, messages, signal, toolChoice) {
  const base = env('LLM_BASE_URL', 'https://api.aiand.com/v1').replace(/\/$/, '');
  const ctl = new AbortController();
  const onAbort = () => ctl.abort();
  signal?.addEventListener('abort', onAbort);
  const timer = setTimeout(() => ctl.abort(new Error('upstream timeout')), HEADERS_TIMEOUT_MS);
  try {
    // fetch() resolves once headers arrive, so the timer only covers time-to-headers.
    return await fetch(`${base}/chat/completions`, {
      method: 'POST',
      signal: ctl.signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env('LLM_API_KEY')}` },
      body: JSON.stringify({
        model,
        messages: [{ role: 'system', content: system }, ...messages],
        tools: TOOL_SCHEMAS,
        ...(toolChoice === 'none' ? { tool_choice: 'none' } : {}),
        reasoning_effort: 'none',
        max_tokens: 400,
        temperature: 0.3,
        stream: true,
      }),
    });
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

export async function POST(req) {
  if (!env('LLM_API_KEY')) return fail(500, 'LLM_API_KEY not set');
  let body;
  try { body = await req.json(); } catch { return fail(400, 'invalid JSON'); }
  const { system, messages, toolChoice } = body ?? {};
  if (typeof system !== 'string' || !system) return fail(400, 'system must be a non-empty string');
  if (new TextEncoder().encode(system).length > MAX_SYSTEM) return fail(413, 'system too large (max 40 KB)');
  if (!Array.isArray(messages) || !messages.length) return fail(400, 'messages must be a non-empty array');
  if (messages.length > MAX_MESSAGES) return fail(413, `too many messages (max ${MAX_MESSAGES})`);
  for (const m of messages) {
    if (!m || typeof m !== 'object' || !ROLES.has(m.role)) return fail(400, 'message role must be user, assistant or tool');
  }

  const primary = env('LLM_MODEL', 'deepseek-ai/deepseek-v4.1-flash-1017');
  const fallback = env('LLM_FALLBACK_MODEL', 'deepseek-ai/deepseek-v4-pro');
  let upstream = null, lastErr = '';
  for (const model of primary === fallback ? [primary] : [primary, fallback]) {
    try {
      upstream = await callUpstream(model, system, messages, req.signal, toolChoice);
      if (upstream.status < 500) break; // 2xx and 4xx are final; only 5xx retries on the fallback
      lastErr = `${upstream.status}: ${(await upstream.text().catch(() => '')).slice(0, 200)}`;
    } catch (e) {
      upstream = null; lastErr = String(e?.message ?? e);
    }
  }
  if (!upstream) return fail(504, `LLM upstream unavailable (${lastErr})`);
  if (!upstream.ok) return fail(upstream.status, `LLM ${upstream.status}: ${(await upstream.text().catch(() => '')).slice(0, 300)}`);
  return new Response(upstream.body, {
    headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no', ...CORS },
  });
}
