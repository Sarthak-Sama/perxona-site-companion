import { json, fail, preflight, env } from '../lib/http.js';
export const OPTIONS = preflight;

export async function GET() {
  const r = await fetch('https://api.elevenlabs.io/v1/voices', { headers: { 'xi-api-key': env('ELEVENLABS_API_KEY') } });
  if (!r.ok) return fail(r.status, `voices: ${(await r.text()).slice(0, 200)}`);
  const { voices = [] } = await r.json();
  return json({ voices: voices.map(({ voice_id, name, preview_url, labels }) => ({ voice_id, name, preview_url, labels })) }, 200, { 'Cache-Control': 'public, max-age=600' });
}
