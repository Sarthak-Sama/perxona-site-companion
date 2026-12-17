// Access gate for the live /demo/. POST {code}. Compares in constant time against HOSTED_DEMO_ACCESS_CODE
// (the same code that gates /hosted-demo/). 503 until a code of at least 16 characters is configured.
import { json, fail, preflight, env } from '../lib/http.js';
import { createHash, timingSafeEqual } from 'node:crypto';
export const OPTIONS = preflight;

const sha = (s) => createHash('sha256').update(String(s)).digest(); // fixed 32 bytes, so lengths always match

export async function POST(req) {
  const expected = env('HOSTED_DEMO_ACCESS_CODE');
  if (expected.length < 16) return fail(503, 'The live demo is not open yet.');
  let body;
  try { body = await req.json(); } catch { return fail(400, 'Could not read that request.'); }
  const code = typeof body?.code === 'string' ? body.code.trim().slice(0, 256) : '';
  const ok = timingSafeEqual(sha(code), sha(expected));
  if (!ok) return fail(401, "That code isn't on the guest list.");
  return json({ ok: true });
}
