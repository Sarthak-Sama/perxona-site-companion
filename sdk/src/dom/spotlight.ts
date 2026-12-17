// Holographic HUD spotlight overlay in an isolated Shadow DOM:
// corner-bracket reticle (with smooth rect spring glide), laser scanline, SVG energy tether from #pxo-dock,
// floating mode badge, action shockwave pulse, and Supreme Decree Confirmation HUD card.
export type SpotlightMode = 'locate' | 'reveal' | 'act' | 'read' | 'danger';
export type PulseKind = 'act' | 'danger' | 'reveal';

let host: HTMLElement | null = null;
let root: ShadowRoot;
let ring: HTMLElement;
let badgeMode: HTMLElement;
let noteEl: HTMLElement;
let caption: HTMLElement;
let chip: HTMLElement;
let chipTargetEl: HTMLElement;
let tetherSvg: SVGSVGElement;
let tetherGrad: SVGLinearGradientElement;
let tetherStop1: SVGStopElement;
let tetherStop2: SVGStopElement;
let tetherGlow: SVGPathElement;
let tetherCore: SVGPathElement;
let tetherSrc: SVGCircleElement;
let tetherDst: SVGCircleElement;

let raf = 0;
let hideTimer = 0;
let chipTimer = 0;
let current: Element | null = null;
let chipResolve: ((v: boolean) => void) | null = null;
let keyHandler: ((e: KeyboardEvent) => void) | null = null;

type RectBox = { l: number; t: number; w: number; h: number };
let curRect: RectBox | null = null;
let velRect: RectBox = { l: 0, t: 0, w: 0, h: 0 };
let lastFrame = 0;

const reduceMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

const MODE_META: Record<SpotlightMode, { tag: string; color: string; glow: string; soft: string; tetherA: string; tetherB: string }> = {
  locate: { tag: '🎯 LOCATED', color: '#38f2d4', glow: 'rgba(56,242,212,.55)', soft: 'rgba(56,242,212,.14)', tetherA: '#8b6cff', tetherB: '#38f2d4' },
  read:   { tag: '👁 READING', color: '#38f2d4', glow: 'rgba(56,242,212,.55)', soft: 'rgba(56,242,212,.14)', tetherA: '#60a5fa', tetherB: '#38f2d4' },
  reveal: { tag: '✦ REVEALING', color: '#ffc83d', glow: 'rgba(255,200,61,.55)', soft: 'rgba(255,200,61,.14)', tetherA: '#38f2d4', tetherB: '#ffc83d' },
  act:    { tag: '⚡ EXECUTING', color: '#ffc83d', glow: 'rgba(255,200,61,.58)', soft: 'rgba(255,200,61,.15)', tetherA: '#38f2d4', tetherB: '#ffc83d' },
  danger: { tag: '⚠ DECREE CONFIRM', color: '#ff5238', glow: 'rgba(255,82,56,.68)', soft: 'rgba(255,82,56,.18)', tetherA: '#ffc83d', tetherB: '#ff5238' },
};

const CSS_TEXT = `
:host { all: initial; --sp-color: #38f2d4; --sp-glow: rgba(56,242,212,.55); --sp-soft: rgba(56,242,212,.14); }
* { box-sizing: border-box; }

.tether {
  position: fixed; inset: 0; width: 100vw; height: 100vh; z-index: 2147483645;
  pointer-events: none; opacity: 0; transition: opacity .24s ease;
}
.tether.on { opacity: 1; }
.tether-glow { fill: none; stroke: url(#pxo-tether-grad); stroke-width: 6; stroke-linecap: round; opacity: .28; }
.tether-core {
  fill: none; stroke: url(#pxo-tether-grad); stroke-width: 2; stroke-linecap: round;
  stroke-dasharray: 10 8; animation: sp-flow .7s linear infinite;
}
.tether-src, .tether-dst { fill: var(--sp-color); filter: drop-shadow(0 0 6px var(--sp-color)); }
@keyframes sp-flow { to { stroke-dashoffset: -36; } }

.ring {
  position: fixed; z-index: 2147483646; pointer-events: none; border-radius: 10px;
  box-shadow: 0 0 0 1px var(--sp-soft), 0 0 26px -2px var(--sp-glow), inset 0 0 16px var(--sp-soft), 0 0 0 100vmax rgba(6, 9, 20, .34);
  opacity: 0; transition: opacity .22s ease, box-shadow .24s ease;
}
.ring.on { opacity: 1; }
.ring.danger {
  box-shadow: 0 0 0 1px var(--sp-soft), 0 0 32px rgba(255,82,56,.58), inset 0 0 20px var(--sp-soft), 0 0 0 100vmax rgba(14, 6, 12, .44);
}
.scan-wrap { position: absolute; inset: 1px; border-radius: 9px; overflow: hidden; pointer-events: none; }
.scan {
  position: absolute; left: 0; right: 0; height: 22px; top: -24px; opacity: 0;
  background: linear-gradient(180deg, transparent 0%, var(--sp-soft) 78%, var(--sp-color) 100%);
  box-shadow: 0 2px 10px var(--sp-glow);
}
.ring.on .scan { opacity: .85; animation: sp-scan 1.75s cubic-bezier(.4,0,.2,1) infinite; }
@keyframes sp-scan {
  0% { top: -24px; opacity: 0; }
  12% { opacity: .88; }
  88% { opacity: .78; }
  100% { top: 100%; opacity: 0; }
}

.c {
  position: absolute; width: clamp(10px, 26%, 16px); height: clamp(10px, 26%, 16px);
  border-color: var(--sp-color); border-style: solid; border-width: 0;
  filter: drop-shadow(0 0 5px var(--sp-glow));
  transition: border-color .2s ease, transform .22s ease;
}
.c.tl { top: -2px; left: -2px; border-top-width: 2.5px; border-left-width: 2.5px; border-top-left-radius: 5px; }
.c.tr { top: -2px; right: -2px; border-top-width: 2.5px; border-right-width: 2.5px; border-top-right-radius: 5px; }
.c.bl { bottom: -2px; left: -2px; border-bottom-width: 2.5px; border-left-width: 2.5px; border-bottom-left-radius: 5px; }
.c.br { bottom: -2px; right: -2px; border-bottom-width: 2.5px; border-right-width: 2.5px; border-bottom-right-radius: 5px; }
.ring.on .c { animation: sp-bracket 1.6s ease-in-out infinite; }
@keyframes sp-bracket {
  0%, 100% { transform: translate(0, 0); }
  50% { transform: scale(1.06); }
}

.cap {
  position: fixed; z-index: 2147483647; max-width: min(320px, calc(100vw - 16px));
  display: flex; flex-direction: column; gap: 4px; padding: 7px 11px 8px; border-radius: 12px;
  background: rgba(10, 13, 24, .90); color: #eef2ff;
  border: 1px solid color-mix(in srgb, var(--sp-color) 42%, rgba(255,255,255,.12));
  -webkit-backdrop-filter: blur(16px) saturate(1.4); backdrop-filter: blur(16px) saturate(1.4);
  font: 500 12.5px/1.35 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
  box-shadow: 0 12px 32px rgba(4, 7, 20, .52), 0 0 18px -6px var(--sp-glow), inset 0 1px 0 rgba(255,255,255,.1);
  pointer-events: none; opacity: 0; transform: translateY(4px) scale(.97);
  transition: opacity .2s ease, transform .2s ease, top .18s ease, left .18s ease, border-color .2s ease;
}
.cap.on { opacity: 1; transform: none; }
.badge {
  display: inline-flex; align-items: center; gap: 6px; font-size: 10px; font-weight: 700;
  letter-spacing: .09em; text-transform: uppercase; color: var(--sp-color);
}
.beacon {
  width: 6px; height: 6px; border-radius: 50%; background: var(--sp-color);
  box-shadow: 0 0 8px var(--sp-color); animation: sp-beacon 1.2s ease-in-out infinite;
}
@keyframes sp-beacon { 0%, 100% { opacity: 1; transform: scale(1); } 50% { opacity: .4; transform: scale(.78); } }
.note { color: #dbe2f9; font-weight: 500; overflow-wrap: anywhere; }
.note b { color: #fff; font-weight: 700; }

.chip {
  position: fixed; z-index: 2147483647; display: none; flex-direction: column; gap: 9px;
  width: min(336px, calc(100vw - 16px)); padding: 12px 14px; border-radius: 15px;
  background: linear-gradient(165deg, rgba(22, 12, 22, .95), rgba(10, 12, 24, .96));
  color: #fff5f5; border: 1.5px solid rgba(255, 82, 56, .78);
  -webkit-backdrop-filter: blur(20px) saturate(1.5); backdrop-filter: blur(20px) saturate(1.5);
  font: 500 13px/1.35 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
  box-shadow: 0 18px 46px rgba(0, 0, 0, .55), 0 0 28px rgba(255, 82, 56, .28), inset 0 1px 0 rgba(255, 255, 255, .1);
  pointer-events: auto;
}
.chip.on { display: flex; animation: sp-hazard 1.8s ease-in-out infinite; }
@keyframes sp-hazard {
  0%, 100% { border-color: rgba(255, 82, 56, .72); box-shadow: 0 18px 46px rgba(0,0,0,.55), 0 0 24px rgba(255,82,56,.26), inset 0 1px 0 rgba(255,255,255,.1); }
  50% { border-color: rgba(255, 118, 92, 1); box-shadow: 0 18px 46px rgba(0,0,0,.55), 0 0 36px rgba(255,82,56,.46), inset 0 1px 0 rgba(255,255,255,.14); }
}
.chip-head { display: flex; align-items: center; gap: 7px; font-size: 10.5px; font-weight: 800; letter-spacing: .1em; text-transform: uppercase; color: #ff7c66; }
.chip-head .beacon { background: #ff5238; box-shadow: 0 0 10px #ff5238; }
.chip-body { display: flex; flex-direction: column; gap: 3px; }
.chip-target { font-size: 14px; font-weight: 700; color: #fff; overflow-wrap: anywhere; }
.chip-body small { font-size: 11.5px; color: rgba(242, 224, 226, .72); }
.chip-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 2px; }
.chip button {
  all: unset; cursor: pointer; display: inline-flex; align-items: center; gap: 6px;
  padding: 7px 13px; border-radius: 9px; font-size: 12.5px; font-weight: 650;
  transition: transform .12s ease, background .15s ease, box-shadow .15s ease;
}
.chip button:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
.chip kbd {
  font: 600 10.5px/1 ui-monospace, SFMono-Regular, Menlo, monospace;
  padding: 2px 5px; border-radius: 4px; background: rgba(255,255,255,.16); color: inherit;
}
.chip .no { background: rgba(255, 255, 255, .1); color: #e2e8f0; border: 1px solid rgba(255, 255, 255, .14); }
.chip .no:hover { background: rgba(255, 255, 255, .18); }
.chip .yes {
  background: linear-gradient(135deg, #ff4733, #ff684a); color: #fff;
  box-shadow: 0 6px 18px rgba(255, 82, 56, .45), inset 0 1px 0 rgba(255,255,255,.28);
}
.chip .yes:hover { transform: translateY(-1px); box-shadow: 0 8px 22px rgba(255, 82, 56, .6); }

.pulse { position: fixed; z-index: 2147483647; pointer-events: none; transform: translate(-50%, -50%); }
.pulse i {
  position: absolute; inset: 0; border-radius: 50%; border: 2px solid var(--p-col, #ffc83d);
  box-shadow: 0 0 16px var(--p-col, #ffc83d); opacity: 0;
  animation: sp-shock .52s cubic-bezier(.16,.84,.32,1) forwards;
}
.pulse i:nth-child(2) { border-width: 1.5px; animation-delay: 75ms; animation-duration: .56s; }
.pulse.act { --p-col: #ffc83d; }
.pulse.danger { --p-col: #ff5238; }
.pulse.reveal { --p-col: #38f2d4; }
@keyframes sp-shock {
  0% { transform: scale(.35); opacity: .95; }
  100% { transform: scale(2.35); opacity: 0; }
}

@media (prefers-reduced-motion: reduce) {
  .tether-core, .ring.on .scan, .ring.on .c, .beacon, .chip.on, .pulse i { animation: none !important; }
  .ring, .cap, .tether { transition-duration: .01s !important; }
  .pulse { display: none !important; }
}
`;

function ensure() {
  if (host) return;
  host = document.createElement('div');
  host.setAttribute('data-operator-ignore', '');
  root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `
    <style>${CSS_TEXT}</style>
    <svg class="tether" aria-hidden="true">
      <defs>
        <linearGradient id="pxo-tether-grad" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="100" y2="100">
          <stop offset="0%" stop-color="#38f2d4"/>
          <stop offset="100%" stop-color="#ffc83d"/>
        </linearGradient>
      </defs>
      <path class="tether-glow" d=""/>
      <path class="tether-core" d=""/>
      <circle class="tether-src" r="3.5" cx="-20" cy="-20"/>
      <circle class="tether-dst" r="3.5" cx="-20" cy="-20"/>
    </svg>
    <div class="ring">
      <div class="scan-wrap"><div class="scan"></div></div>
      <i class="c tl"></i><i class="c tr"></i><i class="c bl"></i><i class="c br"></i>
    </div>
    <div class="cap">
      <span class="badge"><i class="beacon"></i><span class="mode"></span></span>
      <span class="note"></span>
    </div>
    <div class="chip" role="alertdialog" aria-modal="false" aria-label="Supreme Decree Confirmation">
      <div class="chip-head"><i class="beacon"></i><span>SUPREME DECREE CONFIRMATION</span></div>
      <div class="chip-body"><b class="chip-target"></b><small>Say “yes” or press Enter to confirm</small></div>
      <div class="chip-actions">
        <button type="button" class="no">Cancel <kbd>Esc</kbd></button>
        <button type="button" class="yes">Confirm <kbd>↵</kbd></button>
      </div>
    </div>`;
  tetherSvg = root.querySelector('.tether')!;
  tetherGrad = root.getElementById('pxo-tether-grad') as unknown as SVGLinearGradientElement;
  const stops = tetherGrad.querySelectorAll('stop');
  tetherStop1 = stops[0];
  tetherStop2 = stops[1];
  tetherGlow = root.querySelector('.tether-glow')!;
  tetherCore = root.querySelector('.tether-core')!;
  tetherSrc = root.querySelector('.tether-src')!;
  tetherDst = root.querySelector('.tether-dst')!;
  ring = root.querySelector('.ring')!;
  caption = root.querySelector('.cap')!;
  badgeMode = caption.querySelector('.mode')!;
  noteEl = caption.querySelector('.note')!;
  chip = root.querySelector('.chip')!;
  chipTargetEl = chip.querySelector('.chip-target')!;
  chip.querySelector('.yes')!.addEventListener('click', () => settleChip(true));
  chip.querySelector('.no')!.addEventListener('click', () => settleChip(false));
  document.documentElement.appendChild(host);
}

function inferMode(note: string, explicit?: SpotlightMode): SpotlightMode {
  if (explicit) return explicit;
  if (/^needs your ok:/i.test(note)) return 'danger';
  if (/^found\b/i.test(note)) return 'locate';
  if (/^reading\b/i.test(note)) return 'read';
  if (/^(opening|revealing)\b/i.test(note)) return 'reveal';
  if (/^here is\b/i.test(note)) return 'locate';
  return 'act';
}

function applyMode(mode: SpotlightMode) {
  const m = MODE_META[mode];
  host?.style.setProperty('--sp-color', m.color);
  host?.style.setProperty('--sp-glow', m.glow);
  host?.style.setProperty('--sp-soft', m.soft);
  ring.classList.toggle('danger', mode === 'danger');
  badgeMode.textContent = m.tag;
  tetherStop1?.setAttribute('stop-color', m.tetherA);
  tetherStop2?.setAttribute('stop-color', m.tetherB);
}

function updateTether(box: RectBox) {
  const dock = document.getElementById('pxo-dock');
  if (!dock || dock.classList.contains('pre')) {
    tetherSvg.classList.remove('on');
    return;
  }
  const dr = dock.getBoundingClientRect();
  if (dr.width <= 0 || dr.height <= 0) {
    tetherSvg.classList.remove('on');
    return;
  }
  const tCx = box.l + box.w / 2;
  const tCy = box.t + box.h / 2;
  const min = dock.classList.contains('min');
  const orb = dock.classList.contains('no-avatar') && !min ? dock.querySelector('.pxo-orb') : null;
  const or = orb ? orb.getBoundingClientRect() : null;
  const sx = or && or.width > 0 ? or.left + or.width / 2
    : min ? dr.left + dr.width / 2 : dr.left + dr.width * (tCx >= dr.left + dr.width / 2 ? 0.66 : 0.34);
  const sy = or && or.height > 0 ? or.top + or.height / 2
    : min ? dr.top + dr.height / 2 : dr.top + dr.height * 0.44;
  const ex = clamp(sx, box.l, box.l + box.w);
  const ey = clamp(sy, box.t, box.t + box.h);
  const dist = Math.hypot(ex - sx, ey - sy);
  if (dist < 6) {
    tetherSvg.classList.remove('on');
    return;
  }
  const dx = ex - sx;
  const dy = ey - sy;
  const nx = -dy / dist;
  const ny = dx / dist;
  const arch = Math.min(54, dist * 0.16) * (sy > ey ? 1 : -1);
  const cx1 = sx + dx * 0.32 + nx * arch;
  const cy1 = sy + dy * 0.32 + ny * arch - Math.min(26, dist * 0.08);
  const cx2 = sx + dx * 0.68 + nx * arch * 0.65;
  const cy2 = sy + dy * 0.68 + ny * arch * 0.65 - Math.min(18, dist * 0.05);
  const d = `M${sx.toFixed(1)},${sy.toFixed(1)} C${cx1.toFixed(1)},${cy1.toFixed(1)} ${cx2.toFixed(1)},${cy2.toFixed(1)} ${ex.toFixed(1)},${ey.toFixed(1)}`;
  tetherGlow.setAttribute('d', d);
  tetherCore.setAttribute('d', d);
  tetherGrad.setAttribute('x1', sx.toFixed(1));
  tetherGrad.setAttribute('y1', sy.toFixed(1));
  tetherGrad.setAttribute('x2', ex.toFixed(1));
  tetherGrad.setAttribute('y2', ey.toFixed(1));
  tetherSrc.setAttribute('cx', sx.toFixed(1));
  tetherSrc.setAttribute('cy', sy.toFixed(1));
  tetherDst.setAttribute('cx', ex.toFixed(1));
  tetherDst.setAttribute('cy', ey.toFixed(1));
  tetherSvg.classList.add('on');
}

function positionHud(r: DOMRect) {
  const capW = caption.offsetWidth || 220;
  const capH = caption.offsetHeight || 48;
  const hasAbove = r.top - 16 - capH >= 8;
  const capTop = hasAbove
    ? Math.max(8, r.top - 14 - capH)
    : Math.min(innerHeight - capH - 8, r.bottom + 14);
  const capLeft = clamp(r.left, 8, Math.max(8, innerWidth - capW - 8));
  Object.assign(caption.style, { top: `${capTop}px`, left: `${capLeft}px` });

  const chipW = chip.offsetWidth || 320;
  const chipH = chip.offsetHeight || 110;
  const roomBelow = innerHeight - (r.bottom + 14) - 8;
  let chipTop: number;
  if (hasAbove && roomBelow >= chipH) chipTop = r.bottom + 14;
  else if (!hasAbove) chipTop = Math.min(innerHeight - chipH - 8, capTop + capH + 10);
  else chipTop = Math.max(8, capTop - chipH - 10);
  const chipLeft = clamp(r.left, 8, Math.max(8, innerWidth - chipW - 8));
  Object.assign(chip.style, { top: `${chipTop}px`, left: `${chipLeft}px` });
}

function stepBox(target: RectBox, dt: number) {
  if (!curRect || reduceMotion()) {
    curRect = { ...target };
    velRect = { l: 0, t: 0, w: 0, h: 0 };
    return;
  }
  const k = 280;
  const c = 2 * Math.sqrt(k) * 0.86;
  const keys = ['l', 't', 'w', 'h'] as const;
  for (const key of keys) {
    const a = -k * (curRect[key] - target[key]) - c * velRect[key];
    velRect[key] += a * dt;
    curRect[key] += velRect[key] * dt;
    if (Math.abs(target[key] - curRect[key]) < 0.25 && Math.abs(velRect[key]) < 1.5) {
      curRect[key] = target[key];
      velRect[key] = 0;
    }
  }
}

function place(now = performance.now()) {
  if (!current) return;
  if (!current.isConnected) {
    if (!chip.classList.contains('on')) clearSpotlight();
    return;
  }
  const dt = lastFrame ? Math.min(0.032, Math.max(0.004, (now - lastFrame) / 1000)) : 0.016;
  lastFrame = now;
  const r = current.getBoundingClientRect();
  if (r.width === 0 && r.height === 0) {
    if (!chip.classList.contains('on')) clearSpotlight();
    return;
  }
  const pad = 6;
  const target: RectBox = {
    l: r.left - pad,
    t: r.top - pad,
    w: Math.max(12, r.width + pad * 2),
    h: Math.max(12, r.height + pad * 2),
  };
  stepBox(target, dt);
  const b = curRect!;
  Object.assign(ring.style, {
    left: `${b.l.toFixed(2)}px`,
    top: `${b.t.toFixed(2)}px`,
    width: `${b.w.toFixed(2)}px`,
    height: `${b.h.toFixed(2)}px`,
  });
  positionHud(r);
  updateTether(b);
  raf = requestAnimationFrame(place);
}

export function spotlight(el: Element, note = '', ms = 2600, mode?: SpotlightMode) {
  ensure();
  cancelAnimationFrame(raf);
  clearTimeout(hideTimer);
  const prevRect = current?.isConnected ? current.getBoundingClientRect() : null;
  const wasOn = ring.classList.contains('on') && !!curRect && !!prevRect && (prevRect.width > 0 || prevRect.height > 0);
  current = el;
  el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: reduceMotion() ? 'auto' : 'smooth' });
  const r = el.getBoundingClientRect();
  const pad = 6;
  if (!wasOn && !reduceMotion()) {
    // Fresh lock-in: start slightly expanded around target and spring-snap inward.
    curRect = { l: r.left - pad - 14, t: r.top - pad - 14, w: Math.max(12, r.width + (pad + 14) * 2), h: Math.max(12, r.height + (pad + 14) * 2) };
    velRect = { l: 0, t: 0, w: 0, h: 0 };
  }
  lastFrame = performance.now();
  applyMode(inferMode(note, mode));
  noteEl.innerHTML = '';
  noteEl.append(...note.split(/(\*\*[^*]+\*\*)/).map((p) => {
    if (p.startsWith('**')) {
      const b = document.createElement('b');
      b.textContent = p.slice(2, -2);
      return b;
    }
    return document.createTextNode(p);
  }));
  ring.classList.add('on');
  caption.classList.toggle('on', !!note);
  place(lastFrame);
  window.dispatchEvent(new CustomEvent('pxo:focus', { detail: { el } }));
  if (ms > 0) hideTimer = window.setTimeout(clearSpotlight, ms);
}

/** Expanding holographic shockwave ripple at the element's center when an action fires. */
export function pulseAction(el: Element, kind: PulseKind = 'act') {
  if (reduceMotion()) return;
  ensure();
  const r = el.getBoundingClientRect();
  if (r.width <= 0 && r.height <= 0) return;
  const cx = r.left + r.width / 2;
  const cy = r.top + r.height / 2;
  const size = Math.round(clamp(Math.max(r.width, r.height) * 0.65, 28, 80));
  const p = document.createElement('div');
  p.className = `pulse ${kind}`;
  Object.assign(p.style, { left: `${cx}px`, top: `${cy}px`, width: `${size}px`, height: `${size}px` });
  p.innerHTML = '<i></i><i></i>';
  root.appendChild(p);
  window.setTimeout(() => p.remove(), 660);
}

export function clearSpotlight() {
  if (!host || chip.classList.contains('on')) return;
  cancelAnimationFrame(raf);
  raf = 0;
  ring.classList.remove('on', 'danger');
  caption.classList.remove('on');
  tetherSvg.classList.remove('on');
  current = null;
  curRect = null;
  velRect = { l: 0, t: 0, w: 0, h: 0 };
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

function cleanupChipListeners() {
  clearTimeout(chipTimer);
  chipTimer = 0;
  if (keyHandler) {
    window.removeEventListener('keydown', keyHandler, true);
    keyHandler = null;
  }
}

function settleChip(v: boolean) {
  cleanupChipListeners();
  chip.classList.remove('on');
  const r = chipResolve;
  chipResolve = null;
  r?.(v);
  clearSpotlight();
}

/** Show a Supreme Decree Confirmation HUD card next to el. Resolves when confirmed/cancelled or after 20 s. */
export function confirmChip(el: Element, label: string): Promise<boolean> {
  ensure();
  if (chipResolve) settleChip(false);
  spotlight(el, `Needs your OK: **${label}**`, 0, 'danger');
  chipTargetEl.textContent = label;
  chip.classList.add('on');
  positionHud(el.getBoundingClientRect());
  return new Promise((res) => {
    chipResolve = res;
    keyHandler = (e: KeyboardEvent) => {
      if (e.isComposing || !chipResolve) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        settleChip(false);
        return;
      }
      if (e.key === 'Enter') {
        const target = (e.composedPath?.()[0] ?? e.target) as Element | null;
        if (target && target !== chip && !chip.contains(target)) {
          const formEl = target.closest?.('input, textarea, select, [contenteditable]');
          if (formEl) {
            if (formEl instanceof HTMLInputElement && formEl.classList.contains('pxo-typed') && !formEl.value.trim()) {
              // Empty dock input: allow Enter to confirm the pending decree.
            } else {
              return;
            }
          }
        }
        e.preventDefault();
        e.stopPropagation();
        settleChip(true);
      }
    };
    window.addEventListener('keydown', keyHandler, true);
    chipTimer = window.setTimeout(() => { if (chipResolve === res) settleChip(false); }, 20_000);
  });
}

export function dismissChip() { if (chipResolve) settleChip(false); }
export const chipOpen = () => !!chipResolve;
