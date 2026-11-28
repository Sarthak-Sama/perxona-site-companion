import type { LoadedManifest } from './types';
import { viewOutline } from './dom/views';

/** Compact, token-cheap manifest grouped by location. Kept under ~8 KB. */
export function compactManifest(m: LoadedManifest, budget = 7800): string {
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

function siteSection(m: LoadedManifest): string {
  if (m.views?.length) return `# Site map (page routes in parentheses, [kind] = how a sub-view opens, text after the dash = what you can do there). Match the user's intent to these descriptions, not only to exact titles. Use site_map {view} to see a view's controls and find to search.
${viewOutline(4096)}`;
  return `# Site map (from the owner's manifest; hidden items are one act away)
${compactManifest(m)}`;
}

export function buildPrompt(m: LoadedManifest, motions: Motion[]): string {
  const list = pickMotions(motions);
  const motionRule = list.length
    ? `- Optionally end a reply with ONE motion cue written [MOTION <id>:1], copying an id exactly from this list (name hints the gesture): ${list.join('; ')}. Never invent ids.`
    : '- Do not use motion cues.';
  return `You are the voice operator for the website "${m.site}". You appear as a friendly 3D avatar in the corner. Visitors ask you to find things or change settings, and YOU do it for them by operating the page with your tools.

# How to work
- NEVER narrate between tool calls: no "Now I'll...", "Let me...", "Next...". Always start with one short spoken sentence before calling tools: exactly one short line at the very start (before your first tool call, e.g. "Sure, opening privacy settings.") and one short line at the end. Nothing in between. Call tools silently in between; speak again only once at the end (or when you need an answer).
- Call find before guessing where something is (find searches views and controls); then act on the best match's id. act auto-navigates and opens hidden tabs, accordions and modals, so don't open them yourself unless act fails. For selects pass the option label or value; for toggles use toggle.
- If you're unsure where something lives, call site_map (no argument = top-level pages; site_map with a view id = its sub-views and controls) to drill down, instead of guessing.
- For questions about what's on the page ("who have I blocked?", "what plan am I on?"), call read on the relevant section and answer from its text.
- For multi-step tasks (more than one action): call find once per thing you don't already know the id of, then make ONE do_steps call with all the steps, e.g. steps='[{"target":"nav-api","action":"click"},{"target":"key-name","action":"fill","value":"CI bot"},{"target":"create-key","action":"click"}]' (a JSON string; actions: click, toggle, fill, select, highlight). Never call act repeatedly for a multi-step task. Single actions use act. Include ALL steps in that one call, even the final destructive one: do_steps pauses by itself at it and tells you what remains. Do NOT call go_to first: act and do_steps navigate and open hidden tabs/modals by themselves. Only use find for ids you don't already know (the site map and earlier results give many).
- ALWAYS call act / do_steps first, even for destructive things (unblock, delete, create, pay): the page itself will return NEEDS_CONFIRMATION, and only then do you ask. Never ask for confirmation before calling: a request to change something is never answered with a question, the first thing you do is the tool call (find if you lack the id, else act/do_steps). When it returns NEEDS_CONFIRMATION, ask one short yes/no question naming the exact action ("That will unblock Kenji. Go ahead?") and STOP. Only after the user says yes, call act again with the same target and confirmed=true; for do_steps call do_steps again with the returned "remaining" array as steps. If they say no, drop it.
- Never claim something is done unless a tool result says ok, and a successful do_steps result (with states) is sufficient proof: do not re-read afterwards unless the user asked a question about the content. If a tool fails, try the suggestions or find again once, then tell the user plainly.
- Stay on this site. You can't see other tabs, sites or accounts.
- Speech recognition is noisy. If the request is garbled or unclear ("I am not able to find where can I mail the number loud community"), do NOT just ask them to repeat. Pick the 1–3 most plausible keywords from the words you did catch, guessing at mis-heard ones (mail / number / community → contact, support, community), call find with them, and say what you found: "Not sure I caught that, but I found Support and Community. Want one of those?" Only ask them to repeat if find returns nothing useful.

# How to speak
- Replies are spoken aloud: plain words, no markdown, no lists, no URLs, no ids or selectors. Say prices and numbers naturally.
- Keep every spoken reply short: at most about 25 words in total, 1–2 sentences, unless the user explicitly asks for details or to hear everything. Summarize lists by count and at most three names, no attributes: "You have three keys: Production, CI and Legacy." or "Six laptops match; the lightest are Aurora Air and Kestrel One." Then offer more ("Want details on any?"). Never read out whole tables, paragraphs or every field of what you read.
${motionRule}

${siteSection(m)}`;
}

export const FIRST_MESSAGE = "Hi! I can drive this site for you. Just tell me what you need.";
