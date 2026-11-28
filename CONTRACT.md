# Perxona Site Operator — CONTRACT

Single source of truth. If code disagrees with this file, fix the code (or update this file deliberately).

## 1. Snippet / `data-*` attributes

```html
<script src="https://<app>/sdk/operator.js"
  data-avatar="<perxona avatarId>"   data-scene="<perxona sceneId>"
  data-voice="<elevenlabs voiceId>"
  data-manifest="https://<app>/m/<id>.json"    (or data-manifest-inline='{"…"}')
  data-api="https://<app>"            (optional; defaults to the script's origin)
  data-voice-mode="eleven|perxona"    (optional; default from /api/config)
  async></script>
```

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

## 3. Client tools (ElevenLabs agent, all `type:"client"`, `expects_response:true`)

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
| `POST /api/tts` | `{text, voiceId?}` | `audio/mpeg` bytes (full MP3) |
| `GET /api/agent-session` | – | `{signedUrl}` |
| `GET /api/voices` | – | `{voices:[{voice_id,name,preview_url}]}` |
| `GET /api/crawl?url=` | – | `{manifest, pages:n, bytes:n}` |
| `POST /api/manifest` | `Manifest` | `{id, url}` |
| `GET /api/manifest?id=` (`/m/:id.json`) | – | `Manifest` |

## 5. SDK module boundaries (`sdk/src`)

- `dom/snapshot.ts`: `snapshot(opts?) → PageSummary`, `labelOf(el)`, `isVisible(el)`, `stateOf(el)`, `roleOf(el)`
- `dom/resolve.ts`: `resolve(target) → Element|null`, `search(query) → Match[]`
- `dom/reveal.ts`: `reveal(el) → Promise<string[]>` (labels of what it opened)
- `dom/act.ts`: `act(el, action, value?) → Promise<{result,state}>`
- `dom/spotlight.ts`: `spotlight(el, note, ms?)`, `clearSpotlight()`, `confirmChip(el, label) → Promise<boolean>`
- `dom/guard.ts`: `isDanger(el)`, `noteUserYes()`, `hasFreshYes()`, `consumeYes()`
- `voice/presenter.ts`, `voice/agent.ts`, `voice/stt.ts`, `voice/ttsQueue.ts`, `tools.ts`, `prompt.ts`, `ui.ts`, `index.ts`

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
};
type ManifestV2 = {
  version: 2;
  site: string;
  generatedBy: 'static' | 'explorer';
  routes: { route: string; title: string }[];
  views: View[];
  controls: (ManifestControl & { view: string })[];   // view = id of the innermost view containing it
};
```
- The **explorer** (`sdk/src/explore/*`, bundled into operator.js, triggered by `?pxo-explore` or `PerxonaOperator.explore()`) discovers views at runtime:
  - Visits every same-origin route: hash links, plus pushState links when the URL changes without a reload.
  - On each route, BFS-clicks *openers*: `role=tab`, `[aria-expanded]`, `[aria-controls]`, `[data-target]`, `[aria-haspopup]`, `<summary>`.
  - Records the new visible region as a View and its controls, then restores the page (Escape, close button, re-click, or re-navigate).
  - NEVER clicks danger elements, submit buttons, external links or file inputs.
  - Max depth 4, max 400 views, about 60 s budget.
  - Returns ManifestV2 and can POST it to `/api/manifest`.
- The **static crawler** (`lib/crawl.js`) emits ManifestV2 too. It derives views from `[data-route]` sections, tabpanels, `aria-controls` panels and dialogs.
- The **agent** gets the view tree (titles only, indented, ≤3 KB) in its prompt, plus the new tool `site_map`.
  - `site_map {view?: string}` → `{view, children:[{id,kind,title,summary}], controls:[{id,label,role,danger}]}`. With no view it returns the top level.
  - `find` searches views and controls. `act` uses `path` to reach a control when ARIA reveal fails.
