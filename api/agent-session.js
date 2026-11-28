import { json, fail, preflight, env } from '../lib/http.js';
export const OPTIONS = preflight;

export async function GET() {
  const agentId = env('ELEVENLABS_AGENT_ID');
  if (!agentId) return fail(500, 'ELEVENLABS_AGENT_ID not set — run `npm run setup-agent`');
  const r = await fetch(`https://api.elevenlabs.io/v1/convai/conversation/get-signed-url?agent_id=${encodeURIComponent(agentId)}`, {
    headers: { 'xi-api-key': env('ELEVENLABS_API_KEY') },
  });
  if (!r.ok) return fail(r.status, `signed url: ${(await r.text()).slice(0, 300)}`);
  const { signed_url } = await r.json();
  return json({ signedUrl: signed_url }, 200, { 'Cache-Control': 'no-store' });
}
