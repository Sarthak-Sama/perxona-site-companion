import { CORS, json, fail, preflight, env } from '../lib/http.js';
export const OPTIONS = preflight;

// POST {text, voiceId?}                  -> audio/mpeg bytes (builder preview, plain playback)
// POST {text, voiceId?, timestamps:true} -> JSON {audio_base64, alignment, normalized_alignment, durMs} for lip-sync
//   (ElevenLabs /with-timestamps: per-character start/end seconds; normalized_alignment spells out numbers/abbreviations).
const MP3_BYTES_PER_MS = 8; // mp3_44100_64 = 64 kbit/s
const MODEL = 'eleven_flash_v2_5';
// ElevenLabs voice speed (0.7-1.2). Replies felt slow at 1.0 (~2 words/s). The with-timestamps alignment comes from the same response, so it already reflects the speed.
const speed = () => { const v = parseFloat(env('TTS_SPEED', '1.12')); return Number.isFinite(v) ? Math.min(1.2, Math.max(0.7, v)) : 1.12; };
const settings = () => ({ stability: 0.45, similarity_boost: 0.8, speed: speed() });

const cleanAlign = (a) => {
  const c = a?.characters, s = a?.character_start_times_seconds, e = a?.character_end_times_seconds;
  return Array.isArray(c) && c.length && Array.isArray(s) && Array.isArray(e) && s.length === c.length && e.length === c.length
    ? { characters: c, character_start_times_seconds: s, character_end_times_seconds: e } : null;
};

export async function POST(req) {
  let body;
  try { body = await req.json(); } catch { return fail(400, 'bad json'); }
  const text = String(body.text ?? '').slice(0, 1200).trim();
  if (!text) return fail(400, 'text required');
  const voice = body.voiceId || env('ELEVENLABS_VOICE_ID', '21m00Tcm4TlvDq8ikWAM');
  const key = env('ELEVENLABS_API_KEY');

  if (body.timestamps) {
    const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voice)}/with-timestamps?output_format=mp3_44100_64`, {
      method: 'POST',
      headers: { 'xi-api-key': key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, model_id: MODEL, voice_settings: settings() }),
    });
    if (!r.ok) return fail(r.status, `elevenlabs tts: ${(await r.text()).slice(0, 300)}`);
    let p;
    try { p = await r.json(); } catch { return fail(502, 'elevenlabs tts: bad json'); }
    if (typeof p.audio_base64 !== 'string' || !p.audio_base64) return fail(502, 'elevenlabs tts: no audio');
    const alignment = cleanAlign(p.alignment), normalized = cleanAlign(p.normalized_alignment);
    const align = normalized ?? alignment;
    const endMs = align ? Math.max(...align.character_end_times_seconds) * 1000 : 0;
    const bytes = Math.floor(p.audio_base64.length * 0.75);
    return json({ audio_base64: p.audio_base64, alignment, normalized_alignment: normalized, durMs: Math.ceil(Math.max(endMs, bytes / MP3_BYTES_PER_MS)) });
  }

  const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voice)}?output_format=mp3_44100_128&optimize_streaming_latency=3`, {
    method: 'POST',
    headers: { 'xi-api-key': key, 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
    body: JSON.stringify({ text, model_id: MODEL, voice_settings: settings() }),
  });
  if (!r.ok) return fail(r.status, `elevenlabs tts: ${(await r.text()).slice(0, 300)}`);
  const buf = await r.arrayBuffer();
  return new Response(buf, { status: 200, headers: { 'Content-Type': 'audio/mpeg', 'Cache-Control': 'public, max-age=86400', ...CORS } });
}
