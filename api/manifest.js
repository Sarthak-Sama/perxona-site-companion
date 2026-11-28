import { json, fail, preflight, env, CORS } from '../lib/http.js';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { randomUUID, createHash } from 'node:crypto';
export const OPTIONS = preflight;

const LOCAL_DIR = new URL('../.data/', import.meta.url);
const useBlob = () => !!env('BLOB_READ_WRITE_TOKEN');
const localFile = (path) => new URL(path.replace(/^manifests\//, ''), LOCAL_DIR); // manifests/<id>.json -> .data/<id>.json, sites/<key>/latest.json -> .data/sites/<key>/latest.json

/** Origin of an http(s) URL, or '' when `site` is a plain name / not a URL. */
export function siteOrigin(site) {
  try { const u = new URL(String(site)); return /^https?:$/.test(u.protocol) ? u.origin : ''; } catch { return ''; }
}
/** Site key = first 16 hex chars of sha256(origin). */
export const siteKey = (origin) => createHash('sha256').update(origin).digest('hex').slice(0, 16);

async function putText(path, body, cacheSeconds) {
  if (useBlob()) {
    const { put } = await import('@vercel/blob');
    await put(path, body, { access: 'public', contentType: 'application/json', addRandomSuffix: false, cacheControlMaxAge: cacheSeconds });
  } else {
    const file = localFile(path);
    await mkdir(new URL('./', file), { recursive: true });
    await writeFile(file, body);
  }
}
async function getText(path) {
  if (useBlob()) {
    const { head } = await import('@vercel/blob');
    const meta = await head(path);
    const r = await fetch(meta.url, { cache: 'no-store' });
    if (!r.ok) throw new Error(`blob ${r.status}`);
    return r.text();
  }
  return readFile(localFile(path), 'utf8');
}

export async function POST(req) {
  let m;
  try { m = await req.json(); } catch { return fail(400, 'bad json'); }
  if (!m || !Array.isArray(m.controls)) return fail(400, 'manifest.controls required');
  const body = JSON.stringify(m);
  if (body.length > 512_000) return fail(413, 'manifest too large');
  const id = randomUUID().slice(0, 12);
  const origin = new URL(req.url).origin;
  await putText(`manifests/${id}.json`, body, 31_536_000);
  const url = `${origin}/m/${id}.json`;
  const res = { id, url };
  // Site-keyed "latest" pointer: when the manifest's `site` is an http(s) URL, the live site map for that origin is updated.
  const so = siteOrigin(m.site);
  if (so) {
    const key = siteKey(so);
    const pointer = { id, url, updatedAt: new Date().toISOString(), generatedBy: m.generatedBy ?? 'static', views: Array.isArray(m.views) ? m.views.length : 0, controls: m.controls.length };
    await putText(`sites/${key}/latest.json`, JSON.stringify(pointer), 15);
    Object.assign(res, { site: so, key, siteUrl: `${origin}/s/${key}.json`, pointer });
  }
  return json(res);
}

const EXPOSE = ['X-Pxo-Manifest-Id', 'X-Pxo-Updated', 'X-Pxo-Views', 'X-Pxo-Controls', 'X-Pxo-Generated-By'];

export async function GET(req) {
  const q = new URL(req.url).searchParams;
  let id = q.get('id') ?? '';
  const extra = {};
  const site = q.get('site');
  const keyParam = q.get('key');
  if (site || keyParam) {
    let key = keyParam || '';
    if (site) {
      const so = siteOrigin(site);
      if (!so) return fail(400, 'bad site');
      key = siteKey(so);
    }
    if (!/^[0-9a-f]{16}$/.test(key)) return fail(400, 'bad key');
    let pointer;
    try { pointer = JSON.parse(await getText(`sites/${key}/latest.json`)); } catch { return fail(404, 'no manifest for this site'); }
    id = pointer.id;
    Object.assign(extra, {
      'X-Pxo-Manifest-Id': id, 'X-Pxo-Updated': pointer.updatedAt, 'X-Pxo-Views': String(pointer.views),
      'X-Pxo-Controls': String(pointer.controls), 'X-Pxo-Generated-By': String(pointer.generatedBy),
      'Access-Control-Expose-Headers': EXPOSE.join(', '), 'Cache-Control': 'public, max-age=60',
    });
  }
  if (!/^[\w-]{4,40}$/.test(id)) return fail(400, 'bad id');
  try {
    const body = await getText(`manifests/${id}.json`);
    return new Response(body, { headers: { 'Content-Type': 'application/json', ...CORS, 'Cache-Control': 'public, max-age=30', ...extra } });
  } catch {
    return fail(404, 'not found');
  }
}
