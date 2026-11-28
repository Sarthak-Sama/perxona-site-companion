# Perxona Site Operator — CONTRACT

Single source of truth. If code disagrees with this file, fix the code (or update this file deliberately).

## 1. Snippet / `data-*` attributes

```html
<script src="https://<app>/sdk/operator.js" async></script>
```
That is the whole zero-config install. Optional attributes:
```html
  data-avatar="<perxona avatarId>"   data-scene="<perxona sceneId>"
  data-voice="<elevenlabs voiceId>"
  data-manifest="https://<app>/m/<id>.json"    (advanced: pin one manifest version; or data-manifest-inline='{"…"}')
  data-api="https://<app>"            (optional; defaults to the script's origin)
  data-voice-mode="eleven|perxona"    (optional; default from /api/config)
```

**Manifest resolution at boot** (`sdk/src/manifest.ts`; first hit wins, the source is logged as `[operator] manifest source: …` and exposed as `PerxonaOperator.manifestInfo`):
1. `data-manifest-inline` (pinned).
2. `data-manifest` URL (pinned). A failed fetch falls through.
3. **Site map**: `GET ${API}/api/manifest?site=${location.origin}` (the latest manifest saved for this origin by the builder or the explorer; 404 = none). It is kept in `sessionStorage` per origin as an offline fallback. Controls the live page has but the stored map lacks (current route or site-wide only) are merged in memory under the current route's page view (`mergeLive` in `sdk/src/explore/passive.ts`); nothing is written back. After SPA navigation (`hashchange`/`popstate`) the page is re-scanned and merged again.
4. **Passive scan** (`passiveScan()` in `sdk/src/explore/passive.ts`): a ManifestV2 built from the current DOM without clicking anything (data-route pages, tabpanels, aria-controls/aria-expanded panels, dialogs, details). Accumulated in `sessionStorage` across pages of the same origin.

Pinned manifests (1, 2) are used as-is: no live merge.

## 2. Manifest schema (`Manifest`, keep < 8 KB serialized)

```ts
type Manifest = {
  site: string;                 // origin or name
  routes: { route: string; title: string }[];   // route = "#/settings/privacy" or "/pricing"
  controls: ManifestControl[];
};
type ManifestControl = {
  id: string;            // data-op value if present, else slug of label
  label: string;
  route: string;         // where it lives
  selector: string;      // CSS selector, prefer [data-op="…"]
  revealPath: string[];  // labels of containers to open, outermost first (informational)
  danger?: boolean;
  role?: string;         // button|switch|checkbox|radio|textbox|select|link|tab
  recipe?: RecipeStep[]; // optional owner-provided action map
};
type RecipeStep = { action: 'click'|'toggle'|'fill'|'select'|'goto'|'wait'; target?: string; value?: string; ms?: number };
```

## 3. Client tools (executed in the browser by our own agent loop; exposed to the LLM as OpenAI function tools, see "LLM loop" below)

| tool | params | returns (string, JSON) |
|---|---|---|
| `get_page` | – | `{route,title,headings[],elements:[{id,label,role,state,hidden,danger}] (≤80)}` |
| `find` | `query: string` | `{matches:[{id,label,route,role,hidden,danger,where}] (≤5)}` |
| `go_to` | `route: string` | page summary (as get_page, ≤30 elements) |
| `act` | `target: string, action: click\|toggle\|fill\|select\|highlight, value?: string, confirmed?: boolean` | `{ok,result,state}` or `{status:"NEEDS_CONFIRMATION",label}` or `{ok:false,error}` |
| `read` | `target?: string` | `{text}` (≤2 KB visible text) |
| `run_recipe` | `id: string, confirmed?: boolean` | `{ok,log[]}` |
| `site_map` | `view?: string` (view id, route or title) | `{view,kind,title,route,children:[{id,kind,title,summary?}],controls:[{id,label,role,danger?}] (≤40)}`; no view → `{view:null,children:<top-level pages>,controls:[]}` |
| `do_steps` | `steps: [{target,action,value?}]` (array, or a JSON string of it) | `{ok,done:[{target,action,result}]}`; at a destructive step `{status:"NEEDS_CONFIRMATION",done,pending:{index,label},remaining:[…incl. the pending step]}`; on failure `{ok:false,done,failed:{index,error},remaining}`. Resume by calling `do_steps` with `remaining` after the user says yes. |

`find` also returns `views:[{id,kind,title,route,path,summary?}]` (≤3) when views match. `go_to` accepts a view id (replays its opener `path`). `act` replays the control's view `path` when ARIA reveal cannot make it visible. Schemas for all tools in OpenAI function format: `lib/tool-schemas.js` (`TOOL_SCHEMAS`).

`target` resolution order: `data-op-id` (assigned by snapshot, e.g. `op12`) → `data-op` value → manifest control id → CSS selector → fuzzy label match.

**Confirmation guardrail** (SDK-enforced): an element is `danger` if manifest says so, it has `[data-danger]`, or its text matches `/delete|remove|cancel|unsubscribe|pay|submit|unblock|revoke|confirm|create key/i`.
`act` on danger without a *fresh user yes* (STT heard yes/confirm/do it/go ahead, or the on-screen Confirm chip was clicked, within 20 s after the request) returns `NEEDS_CONFIRMATION` and shows the chip. `confirmed:true` alone is not enough.

## 4. API routes (all CORS `*`)

| route | req | res |
|---|---|---|
| `GET /api/config` | – | `{perxonaPubKey, region, presenterUrl, avatarId, sceneId, voiceMode, defaultVoiceId, motions:[{id,name}]}` |
| `POST /api/tts` | `{text, voiceId?}` | `audio/mpeg` bytes (full MP3, builder preview); ElevenLabs is used for TTS only |
| `POST /api/tts` | `{text, voiceId?, timestamps:true}` | JSON `{audio_base64 (mp3_44100_64), alignment, normalized_alignment, durMs}` via ElevenLabs `/with-timestamps` (alignment = `{characters[], character_start_times_seconds[], character_end_times_seconds[]}`; used for lip-sync). Model `eleven_flash_v2_5`; both modes use `voice_settings.speed` = env `TTS_SPEED` (default 1.12, clamped 0.7–1.2), so the alignment already reflects the speed. |
| `POST /api/agent` | `{system: string (≤40 KB), messages: [{role:'user'\|'assistant'\|'tool',…}] (≤60)}` | `text/event-stream`: OpenAI `chat.completion.chunk` SSE proxied from the LLM (`delta.content`, `delta.tool_calls`), ends `data: [DONE]`. Replaces `GET /api/agent-session`. |
| `GET /api/voices` | – | `{voices:[{voice_id,name,preview_url}]}` |
| `GET /api/crawl?url=` | – | `{manifest, pages:n, bytes:n}` |
| `POST /api/enrich` | `ManifestV2` (≤512 KB; `?force=1` redoes already-enriched items) | enriched `ManifestV2` (§7 enrichment fields + `enrichedAt`); stats in `X-Enrich-Stats` header. `maxDuration` 60; one LLM call per ~12 views, 4 in parallel (demo: ~6 s). 400 if no `views`, 413 if too large, 502 if the LLM fails. |
| `POST /api/manifest` | `Manifest` / `ManifestV2` | `{id, url}`, plus `{site, key, siteUrl, pointer}` when `site` is an http(s) URL |
| `GET /api/manifest?id=` (`/m/:id.json`) | – | `Manifest` |
| `GET /api/manifest?site=<origin>` (`/s/:key.json`) | – | the site's latest `Manifest`; `404` if none; `Cache-Control: public, max-age=60`; headers `X-Pxo-Updated`, `X-Pxo-Views`, `X-Pxo-Controls`, `X-Pxo-Generated-By`, `X-Pxo-Manifest-Id` |

**Site-keyed storage.** `site` is the manifest's own `site` field. When it parses as an http(s) URL, `POST` also writes `sites/<key>/latest.json` (Blob, or `.data/sites/<key>/latest.json` locally) = `{id,url,updatedAt,generatedBy,views,controls}`, where `key` = first 16 hex of `sha256(origin)`. A `site` that is only a name (e.g. `"Nimbus Cloud"`) is stored by id only (pin it with `data-manifest`). `?pxo-explore` POSTs with `site: location.origin`, so the live map updates automatically (the dock shows "Site map updated: N views"). The builder's ingest/save does the same (its snippet omits `data-manifest` unless "pin" is ticked). There is no auth on `POST`: whoever can reach the API can replace an origin's live map.

## 5. SDK module boundaries (`sdk/src`)

- `dom/snapshot.ts`: `snapshot(opts?) → PageSummary`, `labelOf(el)`, `isVisible(el)`, `stateOf(el)`, `roleOf(el)`
- `dom/resolve.ts`: `resolve(target) → Element|null`, `search(query) → Match[]`
- `dom/reveal.ts`: `reveal(el) → Promise<string[]>` (labels of what it opened)
- `dom/act.ts`: `act(el, action, value?) → Promise<{result,state}>`
- `dom/spotlight.ts`: `spotlight(el, note, ms?)`, `clearSpotlight()`, `confirmChip(el, label) → Promise<boolean>`
- `dom/guard.ts`: `isDanger(el)`, `noteUserYes()`, `hasFreshYes()`, `consumeYes()`
- `avatar/stage.ts`: where the floating avatar stands and how it moves (transform-only spring, drag/home, minimize, mobile dock). `dom/spotlight.ts` emits the window events `pxo:focus` (`detail.el`) and `pxo:focus-end`, and exports `keepClear()` (caption/chip rects to stay clear of); the stage glides next to the highlighted element.
- `avatar/persona.ts`: `createPersona({motions, personality, stage})`: maps events (`greet`, `ack`, `bargeIn`, `hearingNow`, `mic`, `think`, `point(rect)`, `toolResult`, `done`, `success`, `ask`, `oops`, `noteCue`, `reset`) to Perxona motions (chosen by `intent:*` tags), expressions (never the lip-sync mouth names) and postures. Personality: `data-personality` / `?pxo-personality` = Casual | Energetic (default) | Professional.
- `voice/presenter.ts`, `voice/agent.ts`, `voice/stt.ts`, `voice/ttsQueue.ts`, `tools.ts`, `prompt.ts`, `ui.ts`, `index.ts`
- `voice/lipsync.ts` + `voice/visemes.ts`: **lip sync** (eleven mode). Perxona audio is muted (`presenter.muteAudio`); `ttsQueue` fetches `{audio, alignment}` and `lipsync.enqueue()` decodes the MP3, schedules it gaplessly on its own `AudioContext`, and every animation frame sets `presenter.setExpressionWeight(aa|ih|ou|ee|oh)`:
  - Shape: alignment timeline (`normalized_alignment` preferred; English graphemes and kana to visemes, bilabials close the lips briefly, consonants hold a neighbouring vowel at reduced weight), looked up at *audible* time + `config.LEAD_MS` (40). Audible time = `getOutputTimestamp()` mapped through `performanceTime`, fallback `currentTime - outputLatency - baseLatency`.
  - Amount: RMS envelope of the decoded buffer (gate closes the mouth in silences); attack/release smoothing; last 30% of a span blends into the next viseme.
  - Fallback: decode failure or suspended context uses `<audio>` + analyser RMS; no presenter means audio only.
  - Body motion (`config.BODY_MODE`): `motion-only` (default; `[MOTION id]` cues fire at their aligned character time), `silent-present` (`presentWithAudio` of a silent WAV, measured to start Perxona's performance 1.5–3 s late), `none`. Overrides: `?pxo-body=…&pxo-lead=…`.
  - Telemetry event `lipsync {clip_ms, onset_audible_ms, first_mouth_ms, lead_ms, mode, body}`. `PerxonaOperator.lipsync` exposes `on()`, `config`, `stats`, `probe()` for tests; `public/avatar-lab.html` (+ `public/sdk/lab.js`, built by `npm run build`) is the manual sync lab; `scripts/e2e-lipsync.mjs` the automated check.

## 6. Demo-site conventions (for any site that wants best results; the demo sandbox MUST follow)

- Tabs: `role="tab"`, `aria-controls="<panelId>"`, `aria-selected`. Panels: `role="tabpanel"`, `id`, `hidden` when inactive.
- Accordion triggers: `aria-expanded` + `aria-controls="<panelId>"`; panel has `id` and `hidden` when collapsed.
- Modal openers: `data-target="#modalId"`; modals: `role="dialog"`, `aria-label`, `id`, `hidden` when closed.
- Hidden containers use `hidden` or `aria-hidden="true"` and have an `id`.
- Every interactive control: visible label or `aria-label`, plus `data-op="<kebab-name>"`.
- Toggles: `<button role="switch" aria-checked="true|false">`.
- Destructive buttons: `data-danger`.
- Navigation: `<a href="#/...">`. Hash-route SPA; pages are `<section data-route="#/..." hidden>`.
- All content present in initial HTML (crawler sees everything). No frameworks. Normal DOM events.

## 7. Site graph (Manifest v2) — supersedes §2 for new code; v1 manifests must still load

```ts
type ViewKind = 'page' | 'tab' | 'accordion' | 'dialog' | 'drawer' | 'menu' | 'section';
type View = {
  id: string;            // stable slug, e.g. "settings-privacy/safety/blocked-accounts"
  kind: ViewKind;
  route: string;         // page route that contains it ("#/settings/privacy" or "/pricing")
  title: string;         // human title (tab/accordion/dialog label or page h1)
  parent?: string;       // parent view id (pages have none)
  path: string[];        // opener control ids to click, in order, starting from the route (empty for pages)
  summary?: string;      // ≤140 chars: headings + key text, e.g. "List of blocked users with Unblock buttons"
  // Enrichment (added by POST /api/enrich / lib/enrich.js, all optional):
  desc?: string;         // ≤100 chars: what a user can do here ("Hide comments containing words you never want to see")
  keywords?: string[];   // 6–12 lowercase synonyms / user phrasings ("people i've muted", "hide words")
  tasks?: string[];      // 2–4 example user requests ("Mute the word spoiler")
};
type ManifestV2 = {
  version: 2;
  site: string;
  generatedBy: 'static' | 'explorer';
  routes: { route: string; title: string }[];
  views: View[];
  controls: (ManifestControl & { view: string })[];   // view = id of the innermost view containing it
  enrichedAt?: string;   // ISO time of the last enrichment run
};
// ManifestControl gains `keywords?: string[]` (≤6 user phrasings), only for important controls: switches, selects, checkboxes, danger and primary buttons.
```
- The **explorer** (`sdk/src/explore/*`, bundled into operator.js, triggered by `?pxo-explore` or `PerxonaOperator.explore()`) discovers views at runtime:
  - Visits every same-origin route: hash links, plus pushState links when the URL changes without a reload.
  - On each route, BFS-clicks *openers*: `role=tab`, `[aria-expanded]`, `[aria-controls]`, `[data-target]`, `[aria-haspopup]`, `<summary>`.
  - Records the new visible region as a View and its controls, then restores the page (Escape, close button, re-click, or re-navigate).
  - NEVER clicks danger elements, submit buttons, external links or file inputs.
  - Max depth 4, max 400 views, about 60 s budget.
  - Returns ManifestV2 and can POST it to `/api/manifest`.
- The **static crawler** (`lib/crawl.js`) emits ManifestV2 too. It derives views from `[data-route]` sections, tabpanels, `aria-controls` panels and dialogs.
- **Enrichment** (`lib/enrich.js` `enrichManifest(m, {force})`, `scripts/build-demo-manifest.mjs --enrich`, builder "Enrich with AI"): one JSON-mode LLM call per batch of views fills the fields above. Idempotent: items that already have them are skipped unless `force`. Controls of unenriched manifests simply score on labels only.
- **Intent search** (`dom/resolve.ts`): `find` also scores view `keywords`/`desc`/`tasks` and control `keywords` (lexical, stemmed; a label match always outranks a keyword match). `find.views[]` and `site_map` children carry `desc`; each control match carries its `view` id.
- The **agent** gets the view tree (indented, ≤4 KB) in its prompt, plus the new tool `site_map`. Titles first; the short `desc` is appended after each title (` — desc`) as long as the outline stays ≤4 KB, dropping desc from the deepest levels first. Ordering is manifest order, so the prompt stays deterministic.
  - `site_map {view?: string}` → `{view, children:[{id,kind,title,summary}], controls:[{id,label,role,danger}]}`. With no view it returns the top level.
  - `find` searches views and controls. `act` uses `path` to reach a control when ARIA reveal fails.

## 8. LLM loop (replaces the ElevenLabs Conversational Agent)

- **Server** (`api/agent.js`): validates the body, then calls `${LLM_BASE_URL}/chat/completions` (OpenAI-compatible, ai&) with `Authorization: Bearer LLM_API_KEY`, `model=LLM_MODEL`, `tools=TOOL_SCHEMAS` (`lib/tool-schemas.js`), `reasoning_effort:"none"`, `max_tokens:400`, `temperature:0.3`, `stream:true`, and pipes the SSE body straight back. The server owns model/tools/params. A 5xx or no response headers within 8 s retries once on `LLM_FALLBACK_MODEL`. Env: `LLM_API_KEY` (required), `LLM_BASE_URL` (default `https://api.aiand.com/v1`), `LLM_MODEL` (default `deepseek-ai/deepseek-v4.1-flash-1017`), `LLM_FALLBACK_MODEL` (default `deepseek-ai/deepseek-v4-pro`).
- **Client** (`sdk/src/voice/agent.ts`) holds the history (user / assistant(+`tool_calls`) / tool messages; trimmed at user-message boundaries so tool pairs stay intact). The system prompt is built once in `configure()` and never changes between requests (prefix-cache friendly); dynamic state (page route, `context()` notes) goes in the latest user message as `[context] …`.
- **Turn**: parse the SSE; `delta.content` is sentence-chunked and each complete sentence goes to the TTS queue immediately (`onAgentDelta`), so speech starts before the turn ends. `delta.tool_calls` are accumulated by `index` (`id`, `function.name`, `function.arguments` fragments). When the stream ends with tool calls they run sequentially via the client tools, the assistant message and the `role:"tool"` results are pushed, and the loop calls the LLM again (max 8 iterations). `pxo:agent` fires with the full assistant text at the end of each LLM turn, `pxo:delta` per spoken sentence, `pxo:tool` per tool call.
- **Barge-in**: `agent.abort()` cancels the in-flight fetch and the pending loop; `index.ts` calls it (plus `tts.interrupt()`) when the user speaks while busy or talking.
- **Confirmation guard**: if the first turn after a fresh request ends with no tool call and only a confirmation-style question ("Go ahead?"), it is discarded unspoken and re-run once with a hidden `[system]` note telling the model to call `act`/`do_steps` first (the page issues `NEEDS_CONFIRMATION` itself).
- `scripts/setup-agent.mjs` is legacy (ElevenLabs agent) and unused.
- **Continuity across full page loads** (`sdk/src/session.ts`, multi-page / non-SPA sites): while the assistant is active, `sessionStorage["pxo:session:<origin>"]` holds `{active, at, history (≤60 KB, trimmed at user boundaries), mic, pendingTask?}`. It is rewritten after every finished run and on `pagehide`. `navigate()` (used by `go_to`, `act`/`do_steps` on a manifest control whose `route` is another path) calls `session.beforeNavigate()` before `location.href=…`. That saves the history including the in-flight assistant `tool_calls` message and `pendingTask {toolCallId, route, skipped[], remainingIntent{remaining[]}}`, and the loop stops. On the next page, if the session is active and < 10 min old, `index.ts` skips the "Talk to this site" overlay, restores the history (no greeting), restarts the mic, and shows a "Tap to continue" pill if presenter unlock or the mic needs a gesture. With a `pendingTask`, `agent.resume()` adds a tool result `{ok:true, navigated:route, remaining?}` for the navigating call (`skipped` for the rest of its round), then a user note `[context] page loaded: <route>, "<title>"`, and runs the loop (the confirmation-skip guard is off) so the model finishes the remaining steps. A visitor's own link click only persists on `pagehide`: the dock resumes active and nothing auto-continues. The dock's **End** button clears the session, mic, speech and history. Fixture: `public/fixtures/multipage/`; test: `scripts/e2e-multipage.mjs`.
- **Avatar boot** (`voice/presenter.ts`): the engine module is preloaded at boot with native `import()` (module `<script>` as fallback); `<sv-presenter>` is created only after `customElements.whenDefined`. The click runs `resumeAudioPlayback()` synchronously, then `initializeWithConnectKey` raced against PRESENTER_STATUS Ready/Failed and a 25 s deadline; after Ready it sets `updateCameraAngle('halfbody')` and unlocks again (a "Tap to continue" pill appears if audio is still locked). The dock shows `Loading avatar… N%` (ASSET_LOADING_PROGRESS) and, on failure, `Avatar unavailable: <reason>` while the voice continues through `<audio>`. The dock's overlays have explicit z-index so the avatar host never covers the start button. `/api/config` picks the scene: `?scene=` (`data-scene`) > `PERXONA_SCENE_ID` > first scene tagged `background:transparent` > first scene. Telemetry `presenter` statuses: `engine_loaded`, `element_defined`, `element_created`, `stage_size`, `init_called`, raw PRESENTER_STATUS values, `progress` (throttled), `ready` (`ready_ms`), `init_failed` (`message`), `unlock_ok`/`unlock_pre_ready`/`unlock_failed`. Debug: `?pxo-preinit` boots the avatar without a click. Test: `scripts/e2e-avatar.mjs`.
