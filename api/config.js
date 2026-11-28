import { json, preflight, env, perxonaBase } from '../lib/http.js';
export const OPTIONS = preflight;

let motionCache = { at: 0, key: '', motions: [] };

async function perxonaGet(path) {
  const key = env('PERXONA_SECRET_KEY') || env('PERXONA_PUB_KEY');
  const r = await fetch(`${perxonaBase()}${path}`, { headers: { 'X-Connect-Key': key }, signal: AbortSignal.timeout(6000) });
  if (!r.ok) throw new Error(`${path} → ${r.status}`);
  return r.json();
}
const firstId = async (path, field) => (await perxonaGet(`${path}?size=1`)).items?.[0]?.[field] ?? '';

// The dock's 300x280 stage paints its own background: prefer a scene tagged background:transparent, else the first one.
// PERXONA_SCENE_ID / ?scene= (the snippet's data-scene) always win and skip this lookup.
let sceneCache = { at: 0, id: '' };
async function pickScene() {
  if (sceneCache.id && Date.now() - sceneCache.at < 600_000) return sceneCache.id;
  const items = (await perxonaGet('/assets/scenes?size=100')).items ?? [];
  const t = items.find((s) => (s.tags ?? []).includes('background:transparent')) ?? items[0];
  const id = t?.scene_id ?? '';
  if (id) sceneCache = { at: Date.now(), id };
  return id;
}

export async function GET(req) {
  const u = new URL(req.url);
  const region = env('PERXONA_REGION', 'asia');
  let avatarId = u.searchParams.get('avatar') || env('PERXONA_AVATAR_ID');
  let sceneId = u.searchParams.get('scene') || env('PERXONA_SCENE_ID');
  let perxonaVoiceId = env('PERXONA_VOICE_ID');
  let motions = [];
  try {
    [avatarId, sceneId, perxonaVoiceId] = await Promise.all([
      avatarId || firstId('/assets/avatars', 'avatar_id'),
      sceneId || pickScene(),
      perxonaVoiceId || firstId('/voices', 'id'),
    ]);
    if (avatarId) {
      if (motionCache.key === avatarId && Date.now() - motionCache.at < 600_000) motions = motionCache.motions;
      else {
        const page = await perxonaGet(`/assets/avatars/${encodeURIComponent(avatarId)}/motions?size=100`);
        motions = (page.items ?? [])
          .map((m) => ({ id: m.motion_id ?? m.id ?? m.asset_id, name: m.name ?? m.display_name ?? m.motion_id ?? m.id, tags: m.tags ?? m.pose_tags }))
          .filter((m) => m.id);
        motionCache = { at: Date.now(), key: avatarId, motions };
      }
    }
  } catch (e) {
    console.warn('[config] perxona lookup failed:', e.message);
  }
  return json({
    perxonaPubKey: env('PERXONA_PUB_KEY'),
    region,
    presenterUrl: `https://cdn.perxona.ai/${region}/prod/connect/latest/widget/entry/presenter.js`,
    avatarId, sceneId, perxonaVoiceId,
    voiceMode: env('VOICE_MODE', 'eleven'),
    defaultVoiceId: env('ELEVENLABS_VOICE_ID', '21m00Tcm4TlvDq8ikWAM'),
    motions: motions.slice(0, 60),
  });
}
