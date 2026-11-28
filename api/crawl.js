import { json, fail, preflight } from '../lib/http.js';
import { crawl } from '../lib/crawl.js';
export const OPTIONS = preflight;

export async function GET(req) {
  const target = new URL(req.url).searchParams.get('url');
  let u;
  try { u = new URL(target); } catch { return fail(400, 'url required'); }
  if (!/^https?:$/.test(u.protocol)) return fail(400, 'http(s) only');
  try {
    const { manifest, pages } = await crawl(u.href);
    return json({ manifest, pages, bytes: JSON.stringify(manifest).length });
  } catch (e) {
    return fail(502, `crawl failed: ${e.message}`);
  }
}
