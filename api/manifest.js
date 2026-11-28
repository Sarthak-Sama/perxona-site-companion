import { json, fail, preflight, env } from '../lib/http.js';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
export const OPTIONS = preflight;

const LOCAL_DIR = new URL('../.data/', import.meta.url);
const useBlob = () => !!env('BLOB_READ_WRITE_TOKEN');

export async function POST(req) {
  let m;
  try { m = await req.json(); } catch { return fail(400, 'bad json'); }
  if (!m || !Array.isArray(m.controls)) return fail(400, 'manifest.controls required');
  const body = JSON.stringify(m);
  if (body.length > 512_000) return fail(413, 'manifest too large');
  const id = randomUUID().slice(0, 12);
  const origin = new URL(req.url).origin;
  if (useBlob()) {
    const { put } = await import('@vercel/blob');
    await put(`manifests/${id}.json`, body, { access: 'public', contentType: 'application/json', addRandomSuffix: false });
  } else {
    await mkdir(LOCAL_DIR, { recursive: true });
    await writeFile(new URL(`${id}.json`, LOCAL_DIR), body);
  }
  return json({ id, url: `${origin}/m/${id}.json` });
}

export async function GET(req) {
  const id = new URL(req.url).searchParams.get('id') ?? '';
  if (!/^[\w-]{4,40}$/.test(id)) return fail(400, 'bad id');
  try {
    let body;
    if (useBlob()) {
      const { head } = await import('@vercel/blob');
      const meta = await head(`manifests/${id}.json`);
      body = await (await fetch(meta.url)).text();
    } else {
      body = await readFile(new URL(`${id}.json`, LOCAL_DIR), 'utf8');
    }
    return new Response(body, { headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'public, max-age=30' } });
  } catch {
    return fail(404, 'not found');
  }
}
