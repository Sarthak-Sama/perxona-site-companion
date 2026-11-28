# Master Plan: Semantic Video Call (EN→JP, Perxona + ElevenLabs)

## Context
This is a 5-hour hackathon build in `/Users/yato_sar/hackathon/perxona-2`. Caller A speaks English. Caller B sees A's 3D Perxona avatar speaking Japanese in A's cloned voice, with lip-sync. B's network carries only JSON plus a small compressed audio clip, about 30–40 kbps against roughly 2,000 kbps for 720p video.

The project fails if the call isn't smooth and realtime under a throttled network. The user runs that final test.

Decisions already made:
- **TTS runs on the relay server.** It pushes the MP3 and its timing data down B's one existing WebSocket.
- **EN→JP is built first.** The pipeline is symmetric and driven by config, so JP→EN is a stretch goal.
- **GPT-6 Luna** (`gpt-6-luna`) handles server-side translation and emotion tagging via the OpenAI Responses API. [Model reference](https://developers.openai.com/api/docs/models/gpt-6-luna)

### Verified facts from prior research (2026-11-28)
- **Perxona Connect Kit** (repo: github.com/XRSPACE-Inc/perxona-connect-kit)
  - The custom element is `<sv-presenter>`. Its engine is loaded with a dynamic `import()` from `cdn.perxona.ai`.
  - Init is `initializeWithConnectKey(key, {avatarId, sceneId, voiceId})`.
  - External audio has two entry points: `presentWithAudio(ArrayBuffer, content, opts)` and `presentDirect` (a **complete** WAV or MP3; raw PCM is not accepted).
  - Other methods: `setExpressionWeight(name, 0..1)` (VRM presets: `happy`, `sad`, `aa`, `blink`, `look*`), `present(content, {emotion, intensity})`, `playMotion(id)`, `setThinking`, `setListening`, `muteAudio`, `interruptPresentation`.
  - Events: `AUDIO_PLAYBACK_STATE`, `PERFORMANCE_END`, `ALL_PERFORMANCE_FINISHED`.
  - The base to reuse is the `samples/express` sample. It needs a publishable key (browser) and a secret key (server).
  - How lip-sync works is not documented.
- **ElevenLabs**
  - TTS models: `eleven_flash_v2_5` (~100 ms, Japanese supported) and `eleven_v4_turbo` (~100 ms, Japanese supported, may not work on stream endpoints).
  - `POST /v1/text-to-speech/{voice}/with-timestamps` returns `audio_base64` plus per-character `alignment`. Output formats include `mp3_22050_32`.
  - STT is Scribe realtime at `wss://api.elevenlabs.io/v1/speech-to-text/realtime`: input `pcm_16000`, `commit_strategy=vad`, messages `partial_transcript` and `committed_transcript`, about 150 ms latency.
  - The browser connects with a single-use token from `POST /v1/single-use-token/realtime_scribe` (expires after 15 minutes).
  - Instant voice clone is `POST /v1/voices/add` (multipart: `name`, `files`), which returns a `voice_id`.
  - Concurrency limits on Flash: Free 4, Starter 6, Creator 10.
- **Unverified (checked in Phase 0 spikes):**
  - Japanese alignment quality.
  - `language_code=ja` on Flash v2.5.
  - How a cross-lingual clone sounds.
  - Whether `presentDirect` makes network calls per utterance.
  - Whether DevTools throttling applies to WebSocket frames.
  - Perxona motion IDs (for "nod").

## Architecture
```
Caller A tab (EN speaker)                        Relay (Node, good network)                   Caller B tab (throttled)
mic → AudioWorklet 16k PCM ──wss──► ElevenLabs Scribe RT (single-use token)
   partial ─► {t:"partial"} ──ws──► forwards {t:"speaking"} ─────────────────────────ws──► avatar setListening/Thinking
   committed ─► {t:"utt",id,text} ─► GPT-6 Luna → {ja, emo}  (target ~400 ms)
                                     ElevenLabs with-timestamps (flash_v2_5, mp3_22050_32)
                                     → {t:"say",id,text,emo,dur,vis/align,lat} ─────ws──► playback queue (ordered by id)
                                     → binary [uint32 id | mp3]  ─────────────────ws──► lipsync.speak(mp3,{align,emo})
                                     (optional per-client token-bucket "link simulator")      HUD: kbps in/out, latency
```
- **Latency budget:** from the end of A's speech to B hearing audio should be **under 1.6 s**. VAD commit ~400 ms, LLM ~400 ms, TTS ~400 ms, transfer at 2G ~200–400 ms, playback start <100 ms. Each hop is timestamped in the `say.lat` field and shown in the HUD.
- **One persistent WebSocket per client**, with no per-utterance HTTP. All Perxona assets load *before* throttling starts.
- **Stack:** plain ES modules and no build step. Express serves `public/` and adds the `ws` server and the Perxona presenter route copied from `samples/express`. Fewer moving parts means fewer failures.

### Repo layout (ownership = no merge conflicts)
| Path | Owner track |
|---|---|
| `shared/protocol.js` (+ `public/js/protocol.js` copy), `public/js/net.js`, `public/js/main.js` stub, `public/index.html`, `.env.example` | **Phase 0, main orchestrator.** Frozen after Phase 0. |
| `server/` (`index.js`, `rooms.js`, `translate.js`, `tts.js`, `tokens.js`, `throttle.js`) | T1 Server |
| `public/js/capture/` (`mic-worklet.js`, `stt-scribe.js`, `stt-webspeech.js`) | T2 Capture |
| `public/js/avatar/` (`presenter.js`, `lipsync.js`, `emotions.js`, `queue.js`) | T3 Avatar & Sync (GPT-6.2 Sol-led) |
| `public/js/ui/`, `public/css/` (`join.js`, `hud.js`) | T4 UI/HUD (GPT-6.2 Sol) |
| `scripts/` (`clone-voice.sh`, `tts-probe.mjs`) | Phase 0 |
| `vendor/perxona-connect-kit/` (git clone, reference only, gitignored) | — |

### Wire protocol (frozen in Phase 0, in `shared/protocol.js`)
- C→S `join {room, name, lang:"en", listenLang:"ja", avatarId, voiceId}`. S→C `peer {state:"joined"|"left", name, avatarId}`.
- C→S `partial {}`, throttled to at most 2 per second. S→peer `speaking {on}`. No text is sent, so bytes stay tiny.
- C→S `utt {id, text, tEnd}`. S→peer `say {id, src, text, emo:"neutral|happy|thinking|nod", dur, align, lat:{tEnd,tLlm,tTts,tSend}}`, then a binary frame `[uint32 id][mp3]`.
- C→S `ping {ts}`, S→C `pong {ts}` (RTT for the HUD). C→S `sim {kbps|0}` sets the server-side downlink simulator for that client.
- `net.js` counts every byte sent and received, including about 6 bytes of WebSocket framing per frame. It exposes `onStats(cb)` once per second as `{inKbps, outKbps, textBytes, audioBytes}`.

## Agent roster & token policy
- **Main orchestrator (Codex on GPT-6.2 Sol, `gpt-6.2-sol`)** uses medium reasoning effort at Standard speed to scaffold Phase 0, create worktrees, merge and integrate the tracks, and report results. Agents report diffs and short summaries to limit the code the orchestrator needs to read.
- **Research** uses read-only GPT-6.2 Sol (`gpt-6.2-sol`) subagents at low reasoning effort. Answers are capped at 300 words.
- **Implementation** uses GPT-6.2 Sol subagents at medium reasoning effort. Each gets its own worktree and a brief specifying the files it owns, the protocol contract, done criteria, and "minimal tests: a smoke script only".
- **Lip-sync** uses a GPT-6.2 Sol subagent to plan, dispatch implementers, review, and report back. Use GPT-6.2 Astra (`gpt-6.2-astra`) at low reasoning effort and Standard speed for a focused review if Sol gets stuck on lip-sync. [Codex subagents](https://learn.chatgpt.com/docs/agent-configuration/subagents)
- The orchestrator creates local worktrees with `git worktree add .worktrees/<track> -b <track>`. Each agent's prompt names its absolute worktree path.

---

## Phase 0: Scaffold + risk spikes (0:00–0:30)
**Main orchestrator, sequential:**
1. Use the existing Git repository. If starting in an uninitialized directory, run `git init`. Add `node_modules`, `.env`, `vendor/`, and `.worktrees/` to `.gitignore`, and clone the Perxona kit into `vendor/`.
2. Copy `vendor/.../samples/express` into `server/` as the base. Keep its presenter route and key handling, then add `ws` and the OpenAI Node SDK (`openai`).
3. Write the frozen files: `shared/protocol.js`, `public/js/net.js`, `public/index.html` (mount points `#join`, `#stage`, `#hud`), the `public/js/main.js` stub, and `.env.example`.
   - `.env.example` holds `ELEVENLABS_API_KEY`, `ELEVEN_VOICE_ID`, `ELEVEN_MODEL=eleven_flash_v2_5`, `OPENAI_API_KEY`, `PERXONA_CONNECT_PUBLISHABLE_KEY`, `PERXONA_CONNECT_SECRET_KEY`, `PERXONA_AVATAR_ID`, `PERXONA_SCENE_ID`, and `PRESENTER_URL`.
4. Commit, then create the `t1-server`, `t2-capture`, `t3-avatar`, and `codex-ui` worktrees.

**🛑 STOP #1: user actions (in parallel with step 1–3):**
- Put the keys in `.env`: ElevenLabs, an OpenAI API key with access to `gpt-6-luna`, and the Perxona publishable and secret keys, plus the avatar and scene IDs from Studio.
- Record 60–90 s of clean English speech as `voice.m4a`. Then run `bash scripts/clone-voice.sh voice.m4a` and paste the voice ID into `.env`. The Phase 0 script makes a single `curl` call to `/v1/voices/add`.

**🛑 STOP #2: start the GPT-6.2 Sol UI/HUD subagent (task C1, in its own worktree):**
> In `/Users/yato_sar/hackathon/perxona-2/.worktrees/codex-ui` (branch `codex-ui`), only edit `public/js/ui/` and `public/css/`. Read `shared/protocol.js` and `public/js/net.js` (do not modify).
>
> Build:
> 1. `join.js`: `export function mountJoin(el, onJoin)`. A room ID input, a name input, and an "I speak / I hear" language pair (default EN→JA). Plus a Join button that calls `onJoin({room,name,lang,listenLang})`.
> 2. `hud.js`: `export function mountHud(el, net)`. It subscribes to `net.onStats`. The overlay shows:
>    - Live in and out kbps, with a 60 s sparkline drawn on a plain canvas.
>    - A big comparison bar: "This call: X kbps" against "720p WebRTC: 2,000 kbps", plus a "% saved" figure.
>    - Cumulative KB this call against what 720p would have used.
>    - Text bytes against audio bytes.
>    - RTT from ping/pong.
>    - Per-utterance latency, broken down into STT→LLM→TTS→play. It gets these from an `export function hudLatency(lat)` hook.
>    - A "Link simulator" dropdown (Off, 256, 128, 64, 32 kbps) that calls `net.send({t:"sim",kbps})`.
> 3. `styles.css`: dark, stage-readable, large numbers, top-right overlay.
>
> No frameworks and no build step: ES modules only. Commit to branch `codex-ui` when done.

**Risk spikes, launched in parallel right after the scaffold commit (≈15 min each):**
- **S1 (GPT-6.2 Sol, low reasoning effort, research only):**
  - Does Chrome DevTools network throttling apply to WebSocket frames in current Chrome?
  - Does Scribe realtime accept `ulaw_8000`? That would mean ~64 kbps uplink against 256 kbps for PCM.
  - What are the Perxona motion IDs and `present` emotion values? Check `vendor/` docs and samples.
  - Answer in ≤200 words.
- **S2 (GPT-6.2 Sol, worktree `t1-server`, folded into T1's first step):** `scripts/tts-probe.mjs`.
  - Synthesize 2 Japanese sentences with the cloned voice through `with-timestamps`.
  - Compare `eleven_flash_v2_5` (with and without `language_code=ja`) against `eleven_v4_turbo`.
  - Print latency and byte size, and save the MP3s and alignment JSON to `scripts/out/`.
  - **🛑 STOP #3: the user listens to the MP3s and picks the model.** About 1 minute.

---

## Phase 1: Parallel build in worktrees (0:30–2:30)

### T1 Server (GPT-6.2 Sol, `t1-server`)
- `rooms.js`: room ID → up to 2 sockets. Broadcast `peer` events. Clean up on close.
- `tokens.js`: `GET /api/scribe-token` mints a `realtime_scribe` single-use token.
- `translate.js` makes one OpenAI Responses API call per utterance with `gpt-6-luna`. Use strict Structured Outputs via `text.format` to return `{ja, emo}`. [Structured Outputs guide](https://developers.openai.com/api/docs/guides/structured-outputs)
  - The system prompt asks for natural spoken Japanese at polite-casual level, and an `emo` value from an enum.
  - Set `reasoning.effort` to `none` and `max_output_tokens` to `200`. Set the SDK request options to `timeout: 3000` and `maxRetries: 0`. [OpenAI Node SDK](https://github.com/openai/openai-node#retries)
  - On error, fall back to `{ja: src, emo: "neutral"}` so the call never stalls.
- `tts.js`: `with-timestamps`, using `ELEVEN_MODEL` and `mp3_22050_32`. Reuse a keep-alive HTTPS agent.
  - Returns `{mp3Buffer, align, durMs}`.
  - Starts the moment the translation lands. Utterances are processed concurrently but sent strictly in `id` order.
- `throttle.js`: a per-client token-bucket send queue for `sim` (stage proof that doesn't depend on DevTools).
- `index.js`: wires `utt → translate → tts → send say + binary` and stamps the `lat` fields. Also handles ping/pong.
- **Done when:** `node scripts/smoke-ws.mjs` joins two fake clients, sends `utt`, and receives `say` plus the binary frame. It prints the latency breakdown. This is the only test.

### T2 Capture (GPT-6.2 Sol, `t2-capture`)
- `mic-worklet.js`: an AudioWorklet that downsamples to 16 kHz PCM16 and emits 100 ms chunks. Enable echo cancellation and noise suppression on `getUserMedia`.
- `stt-scribe.js`: `export function startStt({onPartial,onCommit})`.
  - Fetches a token, then opens the Scribe realtime socket with `model_id=scribe_v2_realtime`, `language_code=en`, `commit_strategy=vad`, and a short silence threshold (~0.4–0.5 s, tunable).
  - Sends `input_audio_chunk`.
  - Force-commits when a partial ends in sentence punctuation and is longer than ~80 characters, so long monologues still flow.
  - Auto-reconnects with a fresh token. Tokens are single-use and last 15 minutes.
- `stt-webspeech.js`: a fallback with the same interface, using `webkitSpeechRecognition`. It has a low uplink and needs no key. Selected with `?stt=webspeech`.
- **Done when:** a scratch page `public/capture-test.html` logs partials and commits live from the mic.

### T3 Avatar & Lip-sync (GPT-6.2 Sol, `t3-avatar`)
The GPT-6.2 Sol subagent investigates whether Perxona loses sync with external ElevenLabs audio and leads the work below.

1. **Investigate (≤20 min).** Read `vendor/perxona-connect-kit/docs/en/sdk-reference.md` and the samples.
   - Build `public/avatar-lab.html`. It loads `<sv-presenter>` and plays the S2 probe MP3s three ways:
     - (a) `presentDirect(mp3)`
     - (b) `presentWithAudio(arrayBuffer, content)`
     - (c) Perxona muted (`muteAudio`), our own WebAudio playback, and the mouth driven by `setExpressionWeight` for the `aa/ih/ou/ee/oh` visemes in a `requestAnimationFrame` loop locked to `AudioContext.currentTime`. Visemes come from the ElevenLabs alignment, by mapping Japanese kana to vowels, mixed with an `AnalyserNode` RMS envelope for kanji and gaps.
   - Measure start-latency offset and drift by eye on a slow-motion screen recording. Also record any network calls Perxona makes per utterance, since those would be fatal under throttling.
   - Report to the main orchestrator in ≤200 words, with a recommendation.
2. **Plan.** Write `docs/lipsync-plan.md` with the chosen path and the module contract below.
3. **Dispatch GPT-6.2 Sol implementers** (inside `t3-avatar`, owned files only):
   - `presenter.js`: load the engine, `init(avatarId)`, and a ready promise. Call `resumeAudioPlayback` on the first user gesture.
   - `lipsync.js`: `speak(mp3ArrayBuffer, {text, align, emo, dur}) → Promise<void>`.
   - `emotions.js`: `emo → setExpressionWeight` plus `playMotion`. `thinking` maps to `setThinking`, and `speaking{on}` maps to `setListening`.
   - `queue.js`: an ordered playback queue. Buffer ahead and never overlap. Drop the stale backlog if the queue is more than 2 utterances behind.
4. **Review** the diff, check it in the lab page, and report to the main orchestrator in ≤200 words: the path chosen, the measured offset, known issues.
- **Fallback if Perxona can't be driven cleanly:** keep Perxona for rendering and use path (c) for the mouth. If the Perxona engine itself fails, the last resort is `@pixiv/three-vrm` directly, behind the same `lipsync.js` contract.

### T4 UI/HUD (GPT-6.2 Sol)

Merge C1 when ready.

**Orchestrator during Phase 1:** idle-wait on completion notifications. No polling. Answer agents' blocking questions only.

---

## Phase 2: Integrate (2:30–3:10). Main orchestrator.
1. Merge `t1-server`, `t2-capture`, `t3-avatar`, and `codex-ui` into `main`. Folder ownership means there are no conflicts.
2. Fill in `public/js/main.js`:
   - `mountJoin` → `net.connect` + `join`.
   - On `peer` joined: `presenter.init(peer.avatarId)`.
   - `startStt`: partials send `partial`, commits send `utt`.
   - `say` + binary frame → `queue.push` → `lipsync.speak`.
   - `mountHud(net)`, and `hudLatency(say.lat + playStart)`.
3. Run `npm start` and open two Chrome windows (A: EN, B: JA). Speak a few sentences. Fix wiring bugs with a GPT-6.2 Sol subagent only if a fix is more than ~20 lines.

**🛑 STOP #4: user smoke test.** Two tabs, unthrottled. Report any stutter, latency, or sync issues.

## Phase 3: Smoothness under throttle (3:10–4:15)
- Load both tabs fully, then throttle B. Use a DevTools custom profile ("2G": 100 kbps down / 50 kbps up / 300 ms RTT), or HUD sim at 64 kbps, or macOS Network Link Conditioner, depending on S1's findings.
- Tuning knobs, in priority order:
  1. VAD silence threshold.
  2. GPT-6 Luna prompt length and `max_output_tokens`.
  3. Start TTS on clause boundaries: split long utterances at Japanese "、。" and pipeline them.
  4. Pre-warm the TTS and OpenAI connections at join.
  5. Queue backlog drop.
  6. B's avatar shows `setThinking` and `setListening` while A speaks, so the wait feels natural.
- Stretch: JP→EN by flipping `lang/listenLang`. The code is already symmetric. Use the Scribe `ja` language code and translate to EN.

**🛑 STOP #5: start a GPT-6.2 Sol documentation subagent (task C2, optional, if Codex quota remains):**
> In branch `codex-docs`, write `README.md` and `docs/demo-runbook.md`. Cover:
> - Setup (`.env`, voice clone, `npm start`).
> - A stage demo script: load both tabs, throttle B, speak lines, point at the HUD.
> - A troubleshooting checklist.
>
> Do not touch code.

**🛑 STOP #6: user's final realtime test under throttle.** This is the go/no-go gate.

## Phase 4: Polish & buffer (4:15–5:00)
- Fix only what STOP #6 surfaced. Freeze the code by 4:45. Rehearse the runbook.

---

## Verification (minimal tests by design)
- T1: `scripts/smoke-ws.mjs` (two fake clients, prints the latency breakdown).
- T2: `public/capture-test.html` (live partials and commits in the console).
- T3: `public/avatar-lab.html` (side-by-side comparison of the lip-sync paths).
- End-to-end (the real gate):
  - Two Chrome windows, B throttled.
  - A speaks 5 varied sentences (statement, question, laughing line, long sentence, quick back-to-back).
  - Pass criteria:
    - Each sentence's speech-end to audio is under 1.6 s in the HUD.
    - No audio gaps or overlap.
    - The mouth stays visibly in sync.
    - The HUD reads under 50 kbps on B.
    - No stalls after 3 minutes of conversation.

## Top risks → mitigations
| Risk | Mitigation |
|---|---|
| Perxona lip-sync drifts with external audio | T3's lab comparison of three paths. Path (c) gives us full control of mouth timing. |
| Perxona makes a network call per utterance (slow under throttle) | Measured in the T3 lab. If it does, prefer `presentDirect` or path (c), with assets preloaded. |
| DevTools doesn't throttle WebSockets (dishonest demo) | Server-side `sim` token bucket plus Network Link Conditioner. |
| Cross-lingual clone sounds off in Japanese | S2 probe and user listening at STOP #3. Try both models. |
| Long utterances add latency | Force-commit on punctuation, plus clause-level TTS pipelining. |
| LLM or TTS hiccup stalls the call | 3 s timeouts, fall back to the source text or skip, and the queue never blocks on a failed id. |
| ElevenLabs concurrency limits | One TTS per utterance with at most 2 in flight. Flash limit is ≥4 on all tiers. |
