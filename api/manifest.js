import { json, fail, preflight, env, CORS } from '../lib/http.js';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { randomUUID, createHash } from 'node:crypto';
export const OPTIONS = preflight;

const LOCAL_DIR = new URL('../.data/', import.meta.url);
// The SDK can obtain the OIDC token from Vercel's request context.
const useBlob = () => Boolean(env('BLOB_READ_WRITE_TOKEN') || env('BLOB_STORE_ID'));
let blobAccess = 'private';
const localFile = (path) => new URL(path.replace(/^manifests\//, ''), LOCAL_DIR); // manifests/<id>.json -> .data/<id>.json, sites/<key>/latest.json -> .data/sites/<key>/latest.json

/** Origin of an http(s) URL, or '' when `site` is a plain name / not a URL. */
export function siteOrigin(site) {
  try { const u = new URL(String(site)); return /^https?:$/.test(u.protocol) ? u.origin : ''; } catch { return ''; }
}
/** Site key = first 16 hex chars of sha256(origin). */
export const siteKey = (origin) => createHash('sha256').update(origin).digest('hex').slice(0, 16);

async function putText(path, body, cacheControlMaxAge, allowOverwrite = false) {
  if (useBlob()) {
    const { BlobError, put } = await import('@vercel/blob');
    const options = { access: blobAccess, contentType: 'application/json', addRandomSuffix: false, cacheControlMaxAge, allowOverwrite };
    try {
      await put(path, body, options);
    } catch (error) {
      // A public store rejects private writes. Retry only an explicit access-mode mismatch.
      if (options.access !== 'private' || !(error instanceof BlobError) || !/\bprivate\b.*\bpublic\b|\bpublic\b.*\bprivate\b/i.test(error.message)) throw error;
      await put(path, body, { ...options, access: 'public' });
      blobAccess = 'public';
    }
  } else {
    const file = localFile(path);
    await mkdir(new URL('./', file), { recursive: true });
    await writeFile(file, body);
  }
}
async function getText(path) {
  if (useBlob()) {
    const { get, head } = await import('@vercel/blob');
    const meta = await head(path);
    if (new URL(meta.url).hostname.endsWith('.private.blob.vercel-storage.com')) {
      const blob = await get(meta.url, { access: 'private', useCache: !path.endsWith('/latest.json') });
      if (!blob?.stream) throw new Error('Blob not found');
      return new Response(blob.stream).text();
    }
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
  if (process.env.VERCEL && !useBlob()) {
    console.error('Site map storage requires a connected Blob store on Vercel');
    return fail(503, 'Site map storage is not configured');
  }
  const id = randomUUID().slice(0, 12);
  const origin = new URL(req.url).origin;
  const url = `${origin}/m/${id}.json`;
  const res = { id, url };
  try {
    await putText(`manifests/${id}.json`, body, 31_536_000);
    // Publish the latest pointer only after the immutable map is available.
    const so = siteOrigin(m.site);
    if (so) {
      const key = siteKey(so);
      const pointer = { id, url, updatedAt: new Date().toISOString(), generatedBy: m.generatedBy ?? 'static', views: Array.isArray(m.views) ? m.views.length : 0, controls: m.controls.length };
      await putText(`sites/${key}/latest.json`, JSON.stringify(pointer), 60, true);
      Object.assign(res, { site: so, key, siteUrl: `${origin}/s/${key}.json`, pointer });
    }
  } catch (error) {
    console.error('Could not store site map', error);
    return fail(503, 'Site map storage is unavailable');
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
