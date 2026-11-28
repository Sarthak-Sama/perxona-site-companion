// LEGACY: the site operator now runs its own agent loop (api/agent.js + sdk/src/voice/agent.ts); ElevenLabs is used for TTS only.
// This script is kept for reference and is no longer needed. Tool schemas now live in lib/tool-schemas.js.
// Creates the ElevenLabs agent + 6 client tools. Usage: npm run setup-agent   (reads .env.local)
// Re-running creates fresh tools/agent and rewrites ELEVENLABS_AGENT_ID in .env.local.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const KEY = process.env.ELEVENLABS_API_KEY;
if (!KEY) { console.error('ELEVENLABS_API_KEY missing (.env.local)'); process.exit(1); }
const LLM = process.env.ELEVENLABS_LLM || 'claude-haiku-4-5';
const API = 'https://api.elevenlabs.io/v1/convai';

async function call(method, path, body) {
  const r = await fetch(API + path, { method, headers: { 'xi-api-key': KEY, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
  const text = await r.text();
  if (!r.ok) throw new Error(`${method} ${path} → ${r.status}: ${text.slice(0, 800)}`);
  return JSON.parse(text);
}
const str = (description) => ({ type: 'string', description });
const tool = (name, description, properties = {}, required = []) => ({
  tool_config: {
    type: 'client', name, description, expects_response: true, response_timeout_secs: 30,
    parameters: { type: 'object', properties, required },
  },
});

const TOOLS = [
  tool('get_page', 'Snapshot of the current page: route, title, headings and up to 80 interactive elements with ids, labels, state, hidden and danger flags. Call when you need to see what is on screen.'),
  tool('find', 'Search the whole site (manifest of every page plus the live DOM) for controls or sections matching a query, including ones hidden in tabs, accordions and modals. ALWAYS call this before guessing where something is.', { query: str('What to look for, e.g. "blocked accounts", "dark mode", "annual billing"') }, ['query']),
  tool('go_to', 'Navigate to a route on this site (e.g. "#/settings/privacy"). Returns the new page summary.', { route: str('Route from find/get_page results, e.g. "#/billing"') }, ['route']),
  tool('act', 'Perform an action on an element. Automatically navigates to its page, opens hidden tabs/accordions/modals containing it, highlights it, then acts. Destructive actions return NEEDS_CONFIRMATION: then ask the user out loud and call again with confirmed=true only after they say yes.', {
    target: str('Element id from find/get_page (e.g. "unblock-kenji" or "op12"), or its exact label'),
    action: { type: 'string', description: 'click | toggle | fill | select | highlight', enum: ['click', 'toggle', 'fill', 'select', 'highlight'] },
    value: str('Text to type for fill, or option label/value for select. Empty otherwise.'),
    confirmed: { type: 'boolean', description: 'true only after the user explicitly said yes to this exact destructive action' },
  }, ['target', 'action']),
  tool('read', 'Read the visible text of a region (e.g. a list, table or card) so you can answer questions about it. Reveals it first if hidden.', { target: str('Element/section id or label to read; empty for the main content') }),
  tool('run_recipe', 'Run an owner-defined multi-step recipe from the manifest by id.', { id: str('Recipe/control id'), confirmed: { type: 'boolean', description: 'true only after the user said yes' } }, ['id']),
];

const BASE_PROMPT = 'You are a site operator. The page overrides this prompt at session start with the real instructions and site manifest.';

const toolIds = [];
for (const t of TOOLS) {
  const res = await call('POST', '/tools', t);
  toolIds.push(res.id);
  console.log(`tool ${t.tool_config.name} → ${res.id}`);
}
const agent = await call('POST', '/agents/create', {
  name: 'Perxona Site Operator',
  conversation_config: {
    agent: { first_message: '', language: 'en', prompt: { prompt: BASE_PROMPT, llm: LLM, tool_ids: toolIds, temperature: 0.2 } },
    tts: { voice_id: process.env.ELEVENLABS_VOICE_ID || '21m00Tcm4TlvDq8ikWAM', model_id: 'eleven_flash_v2_5' },
    conversation: { text_only: true },
  },
  platform_settings: {
    overrides: {
      conversation_config_override: {
        agent: { first_message: true, language: true, prompt: { prompt: true } },
        tts: { voice_id: true },
        conversation: { text_only: true },
      },
    },
  },
});
console.log(`agent → ${agent.agent_id} (llm ${LLM})`);

const envPath = new URL('../.env.local', import.meta.url);
let envText = existsSync(envPath) ? readFileSync(envPath, 'utf8') : '';
envText = /^ELEVENLABS_AGENT_ID=.*$/m.test(envText)
  ? envText.replace(/^ELEVENLABS_AGENT_ID=.*$/m, `ELEVENLABS_AGENT_ID=${agent.agent_id}`)
  : `${envText.trimEnd()}\nELEVENLABS_AGENT_ID=${agent.agent_id}\n`;
writeFileSync(envPath, envText);
console.log('wrote ELEVENLABS_AGENT_ID to .env.local');
