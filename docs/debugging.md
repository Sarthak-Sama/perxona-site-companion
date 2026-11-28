# Debugging voice sessions

The SDK ships telemetry (`sdk/src/telemetry.ts`) to `POST /api/log` every 2 s and on `pagehide`. Off with `data-telemetry="off"` on the script tag.

## Local
```bash
mkdir -p .data
pkill -f "scripts/dev-server.mjs"; node scripts/dev-server.mjs >> .data/dev.log 2>&1 &   # serves :3030
tail -f .data/dev.log | grep '\[pxo'      # live: [pxo ab12 +3401ms] stt_final text="..."
node scripts/sessions.mjs                 # summary of the last 5 sessions (N, --real, --sid <prefix>, --day YYYY-MM-DD)
```
Raw events: `.data/logs/<YYYY-MM-DD>/<sessionId>.jsonl` (one JSON event per line, `t` = ms since page load, `ts` = epoch ms).
`--real` hides headless (e2e) sessions. Add `?pxo-debug` to the page URL for console logging.

## Vercel
Same lines go to the function logs (`vercel logs`, filter on `[pxo`); nothing is written to disk there.

## Events
`session_start`, `stt_interim`, `stt_final {dropped_echo?, echo?:{reason,run,ratio,words}}`, `user_send`, `llm_request/llm_first_token/llm_turn {iter,...}`,
`tool {name,args,result,ms}`, `tts_request {ms_to_audio}`, `speak_start/speak_end`, `presenter`, `confirm {state}`,
`filler`, `barge_in`, `error {where,message}`, `latency {speech_final_to_first_audio_ms}` (stt_final -> first speak_start of the turn).
