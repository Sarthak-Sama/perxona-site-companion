// Echo filter: decide whether a speech-recognition result is just the avatar's own voice picked up by the mic.
// Pure functions (no DOM, no imports) so scripts/test-echo.mjs can run them with node's type stripping.

/** After the avatar stops talking, a late STT final can still be its own tail. Past this, treat input as the user. */
export const ECHO_TAIL_MS = 800;
/** Only spoken lines this recent are candidates for being echoed. */
export const SPOKEN_WINDOW_MS = 20_000;
/** >= this many consecutive words copied from the avatar's speech. */
export const MIN_RUN = 4;
/** or this fraction of the transcript's words found in order (LCS), for transcripts of >= MIN_RUN words. */
export const MIN_RATIO = 0.85;

export type Spoken = { text: string; at: number };
export type EchoScore = { run: number; lcs: number; ratio: number; words: number };
export type EchoResult = EchoScore & { echo: boolean; reason: string };

/** Lowercase words; apostrophes dropped ("I'm" -> "im"), other punctuation is a separator. */
export function words(s: string): string[] {
  return s.toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean);
}

/** Longest run of consecutive shared words, and the in-order (LCS) word overlap of `transcript` against `spoken`. */
export function score(transcript: string[], spoken: string[]): EchoScore {
  const n = transcript.length, m = spoken.length;
  let run = 0;
  let prevLcs = new Array<number>(m + 1).fill(0);
  let prevRun = new Array<number>(m + 1).fill(0);
  for (let i = 1; i <= n; i++) {
    const lcs = new Array<number>(m + 1).fill(0);
    const rn = new Array<number>(m + 1).fill(0);
    for (let j = 1; j <= m; j++) {
      if (transcript[i - 1] === spoken[j - 1]) { lcs[j] = prevLcs[j - 1] + 1; rn[j] = prevRun[j - 1] + 1; if (rn[j] > run) run = rn[j]; }
      else lcs[j] = Math.max(prevLcs[j], lcs[j - 1]);
    }
    prevLcs = lcs; prevRun = rn;
  }
  const l = prevLcs[m];
  return { run, lcs: l, ratio: n ? l / n : 0, words: n };
}

/**
 * Is `transcript` an echo of what the avatar said? Only when the avatar is speaking now (or stopped < ECHO_TAIL_MS ago)
 * AND the transcript is a near-verbatim copy of its recent speech. Anything else is the user (barge-in or a new utterance).
 */
export function checkEcho(o: { transcript: string; spoken: Spoken[]; speaking: boolean; stoppedAt: number; now: number }): EchoResult {
  const none = (reason: string, s?: EchoScore): EchoResult => ({ echo: false, reason, run: 0, lcs: 0, ratio: 0, words: 0, ...s });
  const t = words(o.transcript);
  if (!t.length) return none('empty');
  if (!o.speaking && !(o.stoppedAt > 0 && o.now - o.stoppedAt < ECHO_TAIL_MS)) return none('avatar-silent');
  const pool = words(o.spoken.filter((r) => o.now - r.at < SPOKEN_WINDOW_MS).map((r) => r.text).join(' '));
  if (!pool.length) return none('nothing-spoken');
  const s = score(t, pool);
  if (s.run >= MIN_RUN) return { ...s, echo: true, reason: 'run' };
  if (s.words >= MIN_RUN && s.ratio >= MIN_RATIO) return { ...s, echo: true, reason: 'ratio' };
  return { ...s, echo: false, reason: 'barge-in' };
}

/** Motion cues ([MOTION id:1]) must never reach captions/transcripts. Also drops a half-streamed cue at the end ("[MOTION 01M2"). */
export function stripMotion(t: string): string {
  return t.replace(/\[MOTION[^\]]*\]/gi, '').replace(/\[MOTION[^\]]*$/i, '').replace(/\[M(?:O(?:T(?:I(?:O)?)?)?)?$/i, '').replace(/\s{2,}/g, ' ').trim();
}
