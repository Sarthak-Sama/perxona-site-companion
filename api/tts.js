import { CORS, fail, preflight, env } from '../lib/http.js';
export const OPTIONS = preflight;

export async function POST(req) {
  let body;
  try { body = await req.json(); } catch { return fail(400, 'bad json'); }
  const text = String(body.text ?? '').slice(0, 1200).trim();
  if (!text) return fail(400, 'text required');
  const voice = body.voiceId || env('ELEVENLABS_VOICE_ID', '21m00Tcm4TlvDq8ikWAM');
  const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voice)}?output_format=mp3_44100_128&optimize_streaming_latency=3`, {
    method: 'POST',
    headers: { 'xi-api-key': env('ELEVENLABS_API_KEY'), 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
    body: JSON.stringify({ text, model_id: 'eleven_flash_v2_5', voice_settings: { stability: 0.45, similarity_boost: 0.8 } }),
  });
  if (!r.ok) return fail(r.status, `elevenlabs tts: ${(await r.text()).slice(0, 300)}`);
  const buf = await r.arrayBuffer();
  return new Response(buf, { status: 200, headers: { 'Content-Type': 'audio/mpeg', 'Cache-Control': 'public, max-age=86400', ...CORS } });
}
