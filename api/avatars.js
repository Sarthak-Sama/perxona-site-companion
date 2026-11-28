import { json, fail, preflight, env, perxonaBase } from '../lib/http.js';
export const OPTIONS = preflight;

export async function GET() {
  const key = env('PERXONA_SECRET_KEY') || env('PERXONA_PUB_KEY');
  if (!key) return fail(500, 'PERXONA keys not set');
  const get = (p) => fetch(`${perxonaBase()}${p}`, { headers: { 'X-Connect-Key': key } }).then((r) => (r.ok ? r.json() : { items: [] }));
  const [a, s] = await Promise.all([get('/assets/avatars?size=100'), get('/assets/scenes?size=100')]);
  const avatars = (a.items ?? []).map((x) => ({
    id: x.avatar_id,
    name: x.name ?? x.avatar_name ?? x.avatar_id,
    thumbnail: x.thumbnail_urls?.upper_body ?? x.thumbnail_urls?.default ?? x.thumbnail_url ?? x.thumbnail ?? x.preview_url ?? null,
  }));
  return json({
    avatars,
    defaultAvatarId: env('PERXONA_AVATAR_ID') || avatars[0]?.id || '',
    scenes: (s.items ?? []).map((x) => ({ id: x.scene_id, name: x.name ?? x.scene_id, tags: x.tags ?? [] })),
  }, 200, { 'Cache-Control': 'public, max-age=300' });
}
