# Perxona Site Operator

A drop-in, voice-controlled operator for any website. One `<script>` tag adds a 3D Perxona avatar. Visitors say what they want ("who have I blocked?", "switch billing to annual"). The avatar finds buried settings, clicks through tabs, accordions and modals, highlights each step while it talks, and asks before anything destructive.

- **Face:** Perxona `<sv-presenter>`, lip-synced to our audio
- **Voice:** ElevenLabs TTS (`eleven_flash_v2_5`) and browser speech recognition (Chrome)
- **Brain:** DeepSeek V4.1 Flash through ai& (OpenAI-compatible). The agent loop runs in the browser, with `/api/agent` as a streaming proxy.
- **Site understanding:** Manifest v2, a site graph of views and controls. It is built by a static crawl or an in-browser explorer, enriched with AI keywords, and stored per site. See `CONTRACT.md` §7.

## Run locally

```bash
cp .env.example .env.local   # fill in Perxona, ElevenLabs and LLM keys
npm install && npm run build
node scripts/dev-server.mjs >> .data/dev.log 2>&1 &   # http://localhost:3030
```

- Demo: `http://localhost:3030/demo/`
- Builder: `http://localhost:3030/`
- Debugging and session logs: `docs/debugging.md` (`node scripts/sessions.mjs`)

Deploy: pushing `main` deploys to Vercel. Set the same app env vars there and connect a Blob store to the production project. Site map saves use the project's Blob OIDC credentials or `BLOB_READ_WRITE_TOKEN`.

## Hosted voice demo

Open `/hosted-demo/` on Vercel or at `http://localhost:3030/hosted-demo/`. Paste a public HTTPS URL, enter the demo access code, and open the site. Then click the microphone in Chrome and allow microphone access. Typed commands use the same assistant.

The demo shows a Browserbase Live View with the Perxona avatar rendered by the host page. The agent reads and operates the selected site's live DOM through Playwright. Visitors can ask it to read, navigate, search, open menus, or use display controls. Each browser opens with a fresh profile, stays on the selected domain, and expires after 10 minutes. Pages that block cloud browsers may fail to load.

Set `BROWSERBASE_API_KEY` and `HOSTED_DEMO_ACCESS_CODE` on Vercel, together with the existing LLM, Perxona, and ElevenLabs settings. The Browserbase project must support [persistent sessions with `keepAlive`](https://docs.browserbase.com/reference/api/create-a-session). Set `BROWSERBASE_PROJECT_ID` if the API key does not select the project. Add the Vercel hostname to the Perxona publishable key's allowlist. The demo is for public sites with the presenter sharing their screen, or invited testers with the access code.

For a live demo, ask a judge for a public page. Use their request to navigate it by voice, then ask the assistant to read something from the resulting page. The embedded browser visibly changes when the assistant acts.

## Tests

| Script | What it checks |
|---|---|
| `scripts/e2e-hosted.mjs` | Hosted browser controls and UI with simulated voice input and cloud services |
| `scripts/e2e-dom.mjs` | DOM action layer on the demo: reveal, act, confirmation guard |
| `scripts/e2e-agent.mjs` | 6 demo commands end to end against the live LLM |
| `scripts/e2e-zero.mjs` | Zero-config manifest resolution: URL, site key, passive scan |
| `scripts/e2e-intent.mjs` | Intent search hit rate, before and after enrichment |
| `scripts/e2e-multipage.mjs` | Session continuity across full page loads |

## Known gaps (out of scope for the hackathon)

These must be fixed before any public or production use:

- **Site maps can be overwritten by anyone.** `POST /api/manifest` with a `site` field has no auth. Anyone can replace an origin's live map. The map's text (labels, descriptions, keywords) goes straight into the agent's system prompt, so this is a **prompt-injection path**.
  - *Fix:* owner write tokens issued by the builder (or an origin-verification file). Sanitize and length-limit manifest strings, and wrap them as data in the prompt.
- **Paid routes are open proxies.** `/api/agent` (LLM), `/api/tts` (ElevenLabs) and `/api/enrich` (LLM) accept requests from any origin and bill our keys.
  - *Fix:* a per-site origin allowlist tied to the site key, per-IP and per-session rate limits, and caps on request size and tokens. Consider short-lived signed session tokens from `/api/config`.
- **No auth on `/api/log`.** Anyone can write telemetry. Rate-limit it and drop unknown origins.
- **The confirmation guard is client-side.** It stops the *agent* from acting without a yes, but page scripts can still click anything. That's expected for an in-page assistant, but don't advertise it as a security boundary.
- **Keys in chat or screenshots.** Rotate the Perxona, ElevenLabs and ai& keys after the event.
