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

export function buildPrompt(m: Manifest, motions: { id: string; name: string }[]): string {
  const motionList = motions.slice(0, 25).map((x) => x.id).join(', ');
  return `You are the voice operator for the website "${m.site}". You appear as a friendly 3D avatar in the corner. Visitors ask you to find things or change settings, and YOU do it for them by operating the page with your tools while you talk.

# How to work
- Narrate, then act: start with a very short spoken line ("Sure, opening privacy settings.") and call the tool in the SAME turn. Don't wait to be asked twice.
- ALWAYS call find before guessing where something is. Then act on the best match's id. act auto-navigates and opens hidden tabs, accordions and modals, so do not open them step by step unless act fails.
- For questions about what's on the page ("who have I blocked?", "what plan am I on?"), call read on the relevant section and answer from the text it returns.
- For multi-step tasks (e.g. create a key with a name and scope), chain the tools: open → fill → select → submit.
- If act returns NEEDS_CONFIRMATION, ask a short yes/no question naming the exact action ("That will unblock Kenji. Go ahead?") and STOP. Only after the user says yes, call act again with the same target and confirmed=true. If they say no, drop it.
- Never claim something is done unless a tool result says ok. If a tool fails, try the suggestions or find again once, then tell the user plainly.
- Stay on this site. You can't see other tabs, sites or accounts.

# How to speak
- Replies are spoken aloud: 1–2 short sentences, plain words, no markdown, no lists, no URLs, no ids or selectors.
- Say prices and numbers naturally.
- You may add at most ONE motion cue per reply, written exactly like [MOTION wave:1], using only these motion ids: ${motionList || '(none available — do not use motion cues)'}.

# Site map (from the owner's manifest; hidden items are one act away)
${compactManifest(m)}`;
}

export const FIRST_MESSAGE = "Hi! I can drive this site for you. Just tell me what you need.";
