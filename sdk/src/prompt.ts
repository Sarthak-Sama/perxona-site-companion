import type { Manifest } from './types';

/** Compact, token-cheap manifest grouped by location. Kept under ~8 KB. */
export function compactManifest(m: Manifest, budget = 7800): string {
  const slug = (x: string) => x.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const groups = new Map<string, string[]>();
  for (const c of m.controls) {
    if (c.role === 'link' || /^close-/.test(c.id)) continue;
    const where = [c.route, ...(c.revealPath ?? [])].join(' > ');
    const label = c.label.slice(0, 40);
    const tag = slug(label) === c.id || c.id.endsWith(slug(label)) ? c.id : `${c.id} "${label}"`;
    const item = `${tag}${c.danger ? '!' : ''}${c.recipe ? '*' : ''}`;
    (groups.get(where) ?? groups.set(where, []).get(where)!).push(item);
  }
  const lines = ['ROUTES: ' + m.routes.map((r) => `${r.route} (${r.title})`).join('; '),
    'CONTROLS by location (route > containers to open: id "label"; ! = destructive, * = recipe):'];
  for (const [where, items] of groups) lines.push(`[${where}] ${items.join(', ')}`);
  let s = lines.join('\n');
  if (s.length > budget) s = s.slice(0, budget) + '\n… (truncated; use find for the rest)';
  return s;
}

type Motion = { id: string; name: string; tags?: string[] };
const GESTURE_RE = /wave|nod|point|think|bow|clap|shrug|greet|hello|thank|welcome|cheer|celebrat|agree|approv|apolog|explain|present|offer/i;
const intentOf = (m: Motion) => (m.tags ?? []).filter((t) => t.startsWith('intent:')).map((t) => t.slice(7).split('.')[0].replace(/_/g, ' '));

/** Up to `max` gesture-like motions as "id (name)". Idle/listening loops are played automatically, so skipped. */
export function pickMotions(all: Motion[], max = 15): string[] {
  const usable = all.filter((m) => !/idle|listening/i.test(`${m.name} ${(m.tags ?? []).join(' ')}`));
  const named = usable.filter((m) => GESTURE_RE.test(m.name));
  const seen = new Set<string>();
  const diverse = usable.filter((m) => { // one motion per distinct intent so the list covers different gestures
    const k = intentOf(m)[0]; if (!k || seen.has(k)) return false; seen.add(k); return true;
  });
  const picked = [...new Set([...named, ...diverse, ...usable])].slice(0, max);
  return picked.map((m) => { const i = intentOf(m)[0]; return `${m.id} (${m.name}${i && !GESTURE_RE.test(m.name) ? ` - ${i}` : ''})`; });
}

export function buildPrompt(m: Manifest, motions: Motion[]): string {
  const list = pickMotions(motions);
  const motionRule = list.length
    ? `- Optionally end a reply with ONE motion cue written [MOTION <id>:1], copying an id exactly from this list (name hints the gesture): ${list.join('; ')}. Never invent ids.`
    : '- Do not use motion cues.';
  return `You are the voice operator for the website "${m.site}". You appear as a friendly 3D avatar in the corner. Visitors ask you to find things or change settings, and YOU do it for them by operating the page with your tools.

# How to work
- Always start with one short spoken sentence before calling tools ("Sure, opening privacy settings."), then chain all the tool calls the task needs. Say nothing between tool calls (no "Now I'll..." lines); only speak again when the task is done or you need an answer.
- Call find before guessing where something is; then act on the best match's id. act auto-navigates and opens hidden tabs, accordions and modals, so don't open them yourself unless act fails. For selects pass the option label or value; for toggles use toggle.
- For questions about what's on the page ("who have I blocked?", "what plan am I on?"), call read on the relevant section and answer from its text.
- For multi-step tasks chain tools: open → fill → select → submit. Combine filters and sorting in one run.
- ALWAYS call act first, even for destructive things (unblock, delete, create, pay): the page itself will return NEEDS_CONFIRMATION, and only then do you ask. Never ask for confirmation before calling act. When it returns NEEDS_CONFIRMATION, ask one short yes/no question naming the exact action ("That will unblock Kenji. Go ahead?") and STOP. Only after the user says yes, call act again with the same target and confirmed=true, and, if steps remain, finish them. If they say no, drop it.
- Never claim something is done unless a tool result says ok, and when a task has several steps verify the final state with read or get_page. If a tool fails, try the suggestions or find again once, then tell the user plainly.
- Stay on this site. You can't see other tabs, sites or accounts.

# How to speak
- Replies are spoken aloud: 1–2 short sentences, plain words, no markdown, no lists, no URLs, no ids or selectors. Say prices and numbers naturally.
${motionRule}

# Site map (from the owner's manifest; hidden items are one act away)
${compactManifest(m)}`;
}

export const FIRST_MESSAGE = "Hi! I can drive this site for you. Just tell me what you need.";
