// Spotlight overlay in an isolated Shadow DOM: dim backdrop + ring + caption bubble + confirm chip.
let host: HTMLElement | null = null;
let root: ShadowRoot;
let ring: HTMLElement, caption: HTMLElement, chip: HTMLElement;
let raf = 0, hideTimer = 0;
let current: Element | null = null;
let chipResolve: ((v: boolean) => void) | null = null;

const CSS_TEXT = `
:host { all: initial; }
.ring { position: fixed; z-index: 2147483646; pointer-events: none; border-radius: 10px;
  box-shadow: 0 0 0 3px #7c5cff, 0 0 0 7px rgba(124,92,255,.35), 0 0 0 100vmax rgba(10,12,30,.38);
  transition: top .35s cubic-bezier(.2,.8,.2,1), left .35s cubic-bezier(.2,.8,.2,1), width .35s, height .35s, opacity .25s; opacity: 0; }
.ring.on { opacity: 1; animation: pulse 1.4s ease-in-out infinite; }
@keyframes pulse { 50% { box-shadow: 0 0 0 3px #a48bff, 0 0 0 11px rgba(124,92,255,.18), 0 0 0 100vmax rgba(10,12,30,.38); } }
.cap { position: fixed; z-index: 2147483647; max-width: 300px; padding: 8px 12px; border-radius: 10px; background: #15132b; color: #fff;
  font: 500 13px/1.35 system-ui, -apple-system, Segoe UI, sans-serif; box-shadow: 0 8px 24px rgba(0,0,0,.3); pointer-events: none;
  opacity: 0; transform: translateY(4px); transition: opacity .2s, transform .2s, top .35s, left .35s; }
.cap.on { opacity: 1; transform: none; }
.cap b { color: #b9a8ff; font-weight: 600; }
.chip { position: fixed; z-index: 2147483647; display: none; gap: 8px; align-items: center; padding: 10px 12px; border-radius: 12px;
  background: #fff; color: #15132b; font: 500 13px/1.3 system-ui, sans-serif; box-shadow: 0 10px 30px rgba(0,0,0,.28); border: 2px solid #ff5c7a; }
.chip.on { display: flex; }
.chip span { max-width: 220px; }
.chip button { all: unset; cursor: pointer; padding: 6px 12px; border-radius: 8px; font-weight: 600; }
.chip .yes { background: #ff3d63; color: #fff; }
.chip .no { background: #eee; color: #333; }
`;

function ensure() {
  if (host) return;
  host = document.createElement('div');
  host.setAttribute('data-operator-ignore', '');
  root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `<style>${CSS_TEXT}</style><div class="ring"></div><div class="cap"></div><div class="chip"><span></span><button class="yes">Confirm</button><button class="no">Cancel</button></div>`;
  ring = root.querySelector('.ring')!; caption = root.querySelector('.cap')!; chip = root.querySelector('.chip')!;
  chip.querySelector('.yes')!.addEventListener('click', () => settleChip(true));
  chip.querySelector('.no')!.addEventListener('click', () => settleChip(false));
  document.documentElement.appendChild(host);
}

function place() {
  if (!current) return;
  const r = current.getBoundingClientRect();
  const pad = 6;
  Object.assign(ring.style, { top: `${r.top - pad}px`, left: `${r.left - pad}px`, width: `${r.width + pad * 2}px`, height: `${r.height + pad * 2}px` });
  const below = r.bottom + 14 + 40 < innerHeight;
  const capTop = below ? r.bottom + 12 : Math.max(8, r.top - 12 - caption.offsetHeight);
  const left = Math.min(Math.max(8, r.left), innerWidth - 316);
  Object.assign(caption.style, { top: `${capTop}px`, left: `${left}px` });
  const chipTop = below ? capTop + caption.offsetHeight + 8 : Math.max(8, capTop - chip.offsetHeight - 8);
  Object.assign(chip.style, { top: `${chipTop}px`, left: `${left}px` });
  raf = requestAnimationFrame(place);
}

export function spotlight(el: Element, note = '', ms = 2600) {
  ensure();
  cancelAnimationFrame(raf); clearTimeout(hideTimer);
  current = el;
  el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'smooth' });
  caption.innerHTML = '';
  caption.append(...note.split(/(\*\*[^*]+\*\*)/).map((p) => { if (p.startsWith('**')) { const b = document.createElement('b'); b.textContent = p.slice(2, -2); return b; } return document.createTextNode(p); }));
  ring.classList.add('on');
  caption.classList.toggle('on', !!note);
  place();
  window.dispatchEvent(new CustomEvent('pxo:focus', { detail: { el } })); // the avatar stage glides next to it (avatar/stage.ts)
  if (ms > 0) hideTimer = window.setTimeout(clearSpotlight, ms);
}

export function clearSpotlight() {
  if (!host || chip.classList.contains('on')) return;
  cancelAnimationFrame(raf);
  ring.classList.remove('on'); caption.classList.remove('on');
  current = null;
  window.dispatchEvent(new CustomEvent('pxo:focus-end'));
}

/** Rects the avatar must stay clear of while a spotlight is up: the caption bubble and the confirm chip (viewport coords). */
export function keepClear(): { l: number; t: number; r: number; b: number }[] {
  if (!host || !current) return [];
  const out: { l: number; t: number; r: number; b: number }[] = [];
  for (const n of [caption, chip]) {
    if (!n.classList.contains('on')) continue;
    const l = parseFloat(n.style.left), t = parseFloat(n.style.top);
    if (isFinite(l) && isFinite(t)) out.push({ l: l - 6, t: t - 6, r: l + n.offsetWidth + 6, b: t + n.offsetHeight + 6 });
  }
  return out;
}

function settleChip(v: boolean) {
  chip.classList.remove('on');
  const r = chipResolve; chipResolve = null;
  r?.(v);
  clearSpotlight();
}

/** Show a Confirm/Cancel chip next to el. Resolves when clicked, or false after 20 s / dismissChip(). */
export function confirmChip(el: Element, label: string): Promise<boolean> {
  ensure();
  if (chipResolve) settleChip(false);
  spotlight(el, `Needs your OK: **${label}**`, 0);
  chip.querySelector('span')!.textContent = 'Say “yes” or click Confirm';
  chip.classList.add('on');
  return new Promise((res) => {
    chipResolve = res;
    setTimeout(() => { if (chipResolve === res) settleChip(false); }, 20_000);
  });
}
export function dismissChip() { if (chipResolve) settleChip(false); }
export const chipOpen = () => !!chipResolve;
