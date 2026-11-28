// Character alignment (ElevenLabs /with-timestamps) -> mouth-shape timeline for the VRM visemes aa ih ou ee oh (+ 'closed').
// English graphemes are parsed per word (digraphs first); kana keep the reference mapping so Japanese works too.
// Pure functions, no DOM: unit-testable in node.

export const VISEMES = ['aa', 'ih', 'ou', 'ee', 'oh'] as const;
export type Viseme = (typeof VISEMES)[number];
export type Mouth = Viseme | 'closed';
export const visemeIndex = (v: Viseme) => VISEMES.indexOf(v);

export type Alignment = { characters: string[]; character_start_times_seconds: number[]; character_end_times_seconds: number[] };
/** kind: vowel = full shape, cons = consonant holding a neighbouring vowel (reduced weight), closed = lips shut, fill = unknown glyph (kanji, digits) */
export type Span = { start: number; end: number; mouth: Mouth; w: number; kind: 'vowel' | 'cons' | 'closed' | 'fill'; ci: number };

const W_CONS = 0.55;
const W_LABIODENTAL = 0.4;
const W_GLIDE = 0.75;
const W_FILL = 0.6;
const CLOSURE_MAX_S = 0.07;   // bilabial closure never lasts longer than this, however long the character's slot is
const BRIDGE_S = 0.06;        // gaps shorter than this (spaces between words) are bridged by holding the previous shape
const MIN_SPAN_S = 0.03;

// --- kana (reference mapping) ---------------------------------------------------------------------------------------
const KANA_ROWS = [
  'あぁかがさざただなはばぱまやゃらわゎゕ',
  'いぃきぎしじちぢにひびぴみりゐ',
  'うぅくぐすずつづぬふぶぷむゆゅるゔ',
  'えぇけげせぜてでねへべぺめれゑゖ',
  'おぉこごそぞとどのほぼぽもよょろを',
];
const KANA = new Map<string, Viseme>(KANA_ROWS.flatMap((row, i) => Array.from(row, (c) => [c, VISEMES[i]] as [string, Viseme])));
const toHiragana = (c: string) => c.replace(/[ァ-ヶ]/gu, (k) => String.fromCodePoint(k.codePointAt(0)! - 0x60));

// --- English --------------------------------------------------------------------------------------------------------
const isVowelLetter = (c: string | undefined) => !!c && 'aeiou'.includes(c);
const isConsLetter = (c: string | undefined) => !!c && /[a-z]/.test(c) && !'aeiouy'.includes(c);
const WORD_EXCEPT: Record<string, Viseme> = { to: 'ou', do: 'ou', who: 'ou', two: 'ou', you: 'ou', of: 'aa', the: 'ih', a: 'aa' };

type Seg = { from: number; to: number; mouth: Mouth | null; w: number; kind: Span['kind'] };

/** Split one lowercase word (letters only) into segments. Each segment covers letters [from..to]. */
function parseWord(s: string): Seg[] {
  const n = s.length;
  const segs: Seg[] = [];
  const hasVowel = /[aeiou]/.test(s);
  const exc = WORD_EXCEPT[s];
  const vowel = (from: number, to: number, mouth: Viseme, w = 1) => segs.push({ from, to, mouth, w, kind: 'vowel' });
  const cons = (i: number, mouth: Mouth | null = null, w = W_CONS, kind: Span['kind'] = 'cons') => segs.push({ from: i, to: i, mouth, w, kind });
  // a vowel at i is "open" (long) when followed by one consonant and then a vowel ("tone", "even"), or ends the word
  const open = (i: number) => i === n - 1 || (isConsLetter(s[i + 1]) && (isVowelLetter(s[i + 2]) || (s[i + 2] === 'y' && i + 3 === n)));
  const magicE = (i: number) => isConsLetter(s[i + 1]) && s[i + 2] === 'e' && i + 3 === n;

  if (exc) { // tiny words with irregular vowels: one vowel group, everything else is consonant
    const first = s.search(/[aeiou]/);
    let last = first;
    while (first >= 0 && isVowelLetter(s[last + 1])) last++;
    for (let i = 0; i < n; i++) {
      if (i === first) { vowel(first, last, exc); i = last; } else cons(i);
    }
  }
  for (let i = 0; i < n && !exc;) {
    const c = s[i], two = s.slice(i, i + 2), three = s.slice(i, i + 3), four = s.slice(i, i + 4);
    // multi-letter vowel groups
    if (four === 'ough' || four === 'augh') { vowel(i, i + 3, 'oh'); i += 4; continue; }
    if (three === 'igh') { vowel(i, i + 2, 'ih'); i += 3; continue; }
    if (three === 'eau') { vowel(i, i + 2, 'oh'); i += 3; continue; }
    if (three === 'tch') { cons(i); cons(i + 1); cons(i + 2); i += 3; continue; }
    if (two === 'oo' || two === 'ou' || two === 'ow' || two === 'ew' || two === 'ue' || two === 'ui' || two === 'eu') { vowel(i, i + 1, 'ou'); i += 2; continue; }
    if (two === 'ee' || two === 'ea' || two === 'ie' || two === 'ey' || two === 'ei') { vowel(i, i + 1, 'ee'); i += 2; continue; }
    if (two === 'ai' || two === 'ay') { vowel(i, i + 1, 'ee'); i += 2; continue; }
    if (two === 'oa' || two === 'aw' || two === 'au' || two === 'oi' || two === 'oy') { vowel(i, i + 1, 'oh'); i += 2; continue; }
    if (two === 'ph') { segs.push({ from: i, to: i + 1, mouth: 'ih', w: W_LABIODENTAL, kind: 'cons' }); i += 2; continue; }
    if (two === 'qu') { cons(i); vowel(i + 1, i + 1, 'ou', W_GLIDE); i += 2; continue; }
    if (two === 'sh' || two === 'ch' || two === 'th' || two === 'ng' || two === 'ck' || two === 'gh') { cons(i); cons(i + 1); i += 2; continue; }
    if (two === 'wh') { vowel(i, i + 1, 'ou', W_GLIDE); i += 2; continue; }
    // single letters
    switch (c) {
      case 'a':
        if (/^al[lkwts]/.test(s.slice(i)) && !magicE(i)) vowel(i, i, 'oh');
        else vowel(i, i, magicE(i) ? 'ee' : 'aa');
        break;
      case 'e':
        if (i === n - 1 && n > 2 && hasVowel && /[aeiouy]/.test(s.slice(0, i)) && isConsLetter(s[i - 1])) cons(i);       // silent final e ("make")
        else if (i === n - 2 && n > 3 && (s[i + 1] === 's' || s[i + 1] === 'd') && isConsLetter(s[i - 1]) && /[aeiouy]/.test(s.slice(0, i))) cons(i); // "makes", "joined"-ish
        else vowel(i, i, open(i) ? 'ee' : 'ih');
        break;
      case 'i': vowel(i, i, 'ih'); break;
      case 'o': vowel(i, i, 'oh'); break;
      case 'u': vowel(i, i, open(i) || magicE(i) || s[i - 1] === 'q' ? 'ou' : 'aa'); break;
      case 'y':
        if (i === 0 && n > 1 && isVowelLetter(s[1])) vowel(i, i, 'ih', W_GLIDE);
        else if (i === n - 1 && n > 1) vowel(i, i, 'ee');
        else vowel(i, i, 'ih');
        break;
      case 'w': vowel(i, i, 'ou', W_GLIDE); break;
      case 'm': case 'b': case 'p':
        // doubled bilabial ("hammer"): one closure only
        if (s[i - 1] === c) cons(i); else segs.push({ from: i, to: i, mouth: 'closed', w: 0, kind: 'closed' });
        break;
      case 'f': case 'v': segs.push({ from: i, to: i, mouth: 'ih', w: W_LABIODENTAL, kind: 'cons' }); break;
      default: cons(i);
    }
    i++;
  }

  // consonants hold the nearest vowel of the word (ties -> next vowel: anticipation)
  const vowelSegs = segs.filter((g) => g.kind === 'vowel');
  for (const g of segs) {
    if (g.kind !== 'cons' || g.mouth) continue;
    let best: Seg | null = null, bd = 1e9;
    for (const v of vowelSegs) {
      const d = v.from >= g.to ? v.from - g.to : g.from - v.to;
      if (d < bd || (d === bd && v.from > g.from)) { bd = d; best = v; }
    }
    g.mouth = (best?.mouth as Mouth) ?? 'ih';
    if (!best) g.w = 0.4;
  }
  return segs;
}

type Unit = { ch: string; i: number; s: number; e: number };

export function buildVisemeTimeline(align: Alignment | null | undefined): Span[] {
  const chars = align?.characters, starts = align?.character_start_times_seconds, ends = align?.character_end_times_seconds;
  if (!Array.isArray(chars) || !Array.isArray(starts) || !Array.isArray(ends)) return [];
  const out: Span[] = [];
  const units: Unit[] = [];
  for (let i = 0; i < chars.length; i++) {
    const s = Number(starts[i]), e = Number(ends[i]);
    if (typeof chars[i] !== 'string' || !Number.isFinite(s) || !Number.isFinite(e) || s < 0) continue;
    units.push({ ch: chars[i], i, s, e });
  }
  const push = (start: number, end: number, mouth: Mouth, w: number, kind: Span['kind'], ci: number) => out.push({ start, end, mouth, w, kind, ci });

  let word: { c: string; u: Unit }[] = [];
  const flushWord = () => {
    if (!word.length) return;
    const s = word.map((x) => x.c).join('');
    for (const g of parseWord(s)) {
      const a = word[g.from].u, b = word[g.to].u;
      push(a.s, b.e, g.mouth ?? 'ih', g.w, g.kind, a.i);
    }
    word = [];
  };

  let prevKana: Viseme | undefined;
  for (const u of units) {
    const k = toHiragana(u.ch.normalize('NFKC'));
    const latin = u.ch.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();
    if (/^[a-z]$/.test(latin)) { word.push({ c: latin, u }); prevKana = undefined; continue; }
    if (latin === "'" || latin === '’') continue; // apostrophe inside a word: skip, the word continues
    flushWord();
    const kv = KANA.get(k);
    if (kv) { push(u.s, u.e, kv, 1, 'vowel', u.i); prevKana = kv; continue; }
    if (k === 'っ' || k === 'ん') { push(u.s, u.e, 'closed', 0, 'closed', u.i); prevKana = undefined; continue; }
    if (k === 'ー') { if (prevKana) push(u.s, u.e, prevKana, 1, 'vowel', u.i); continue; }
    if (/^\s*$/.test(k) || /^[\p{P}\p{S}]+$/u.test(k)) { prevKana = undefined; continue; } // spaces / punctuation: a gap
    push(u.s, u.e, 'aa', W_FILL, 'fill', u.i); // kanji, digits, anything else: generic open mouth, amplitude from RMS
    prevKana = undefined;
  }
  flushWord();

  // sort, give zero-length slots a minimum, cap bilabial closures, trim overlaps, bridge short gaps
  out.sort((a, b) => a.start - b.start || a.ci - b.ci);
  for (const sp of out) {
    if (sp.end < sp.start + MIN_SPAN_S) sp.end = sp.start + MIN_SPAN_S;
    if (sp.kind === 'closed') sp.end = Math.min(sp.end, sp.start + CLOSURE_MAX_S);
  }
  for (let i = 0; i + 1 < out.length; i++) {
    const a = out[i], b = out[i + 1];
    if (a.end > b.start) a.end = Math.max(a.start + 0.005, b.start);
    else if (a.kind !== 'closed' && b.start - a.end < BRIDGE_S) a.end = b.start;
  }
  return out;
}

/** Index of the span containing t, or -1 (gap / before / after). */
export function locate(tl: Span[], t: number): number {
  let lo = 0, hi = tl.length;
  while (lo < hi) { const m = (lo + hi) >>> 1; if (tl[m].start <= t) lo = m + 1; else hi = m; }
  const i = lo - 1;
  return i >= 0 && t < tl[i].end ? i : -1;
}

/** Valid alignment object or null. */
export function validAlignment(a: any): Alignment | null {
  if (!a || !Array.isArray(a.characters) || !a.characters.length) return null;
  const s = a.character_start_times_seconds, e = a.character_end_times_seconds;
  if (!Array.isArray(s) || !Array.isArray(e) || s.length !== a.characters.length || e.length !== a.characters.length) return null;
  return a as Alignment;
}
/** Prefer normalized_alignment (numbers/abbreviations spelled out, i.e. what is actually pronounced). */
export const pickAlignment = (alignment: any, normalized: any): Alignment | null => validAlignment(normalized) ?? validAlignment(alignment);
