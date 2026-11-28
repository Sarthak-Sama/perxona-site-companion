// Floating avatar: no card, no box. The avatar renders on a transparent scene and stands directly on the page; controls are a
// compact pill under it, captions a speech bubble beside its head. Light DOM so <sv-presenter> renders normally; styles are namespaced.
// Placement and motion live in avatar/stage.ts (the dock is moved with transforms only).
import { createStage, type Side } from './avatar/stage';
import { keepClear } from './dom/spotlight';

const CSS_TEXT = `
#pxo-dock{--sw:232px;--sh:300px;--dw:232px;--dh:300px;--lvl:0;--lift:0;--ink:#15122b;--acc:#8b6cff;
  position:fixed;left:0;top:0;width:var(--dw);height:var(--dh);z-index:2147483647;pointer-events:none;
  font:500 13.5px/1.45 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:var(--ink);will-change:transform;-webkit-font-smoothing:antialiased}
#pxo-dock *{box-sizing:border-box}
#pxo-dock .pxo-actor{position:absolute;inset:0;transform-origin:50% 100%}
/* Ground shadow: an ellipse under the pill; it shrinks and blurs while the avatar is mid-hop. */
#pxo-dock .pxo-shadow{position:absolute;left:14%;right:14%;bottom:-5px;height:20px;border-radius:50%;pointer-events:none;
  background:radial-gradient(closest-side,rgba(18,14,48,.34),rgba(18,14,48,.12) 60%,transparent);filter:blur(3px);
  transform:scale(calc(1 - var(--lift)*.28),calc(1 - var(--lift)*.2)) translateY(calc(var(--lift)*10px));opacity:calc(.95 - var(--lift)*.4)}
/* The canvas fills the dock, but the engine's shadow DOM re-enables pointer events on itself, so pointer-events:none cannot reach it:
   clip-path also clips hit-testing, so the stage is clipped to a loose head-and-shoulders silhouette. Everything outside it (the transparent
   corners) is click-through to the site. .pxo-hit (inside the body) is what takes drags. */
#pxo-dock .pxo-glow{position:absolute;left:50%;margin-left:calc(var(--sw)/-2);top:0;width:var(--sw);height:var(--sh);pointer-events:none;
  filter:drop-shadow(0 2px 5px rgba(20,14,60,.22));transition:filter .35s}
#pxo-dock[data-state=listening] .pxo-glow{filter:drop-shadow(0 0 1.5px rgba(57,217,138,.95)) drop-shadow(0 0 13px rgba(57,217,138,.5))}
#pxo-dock[data-state=talking] .pxo-glow{filter:drop-shadow(0 0 1.5px rgba(150,124,255,.95)) drop-shadow(0 0 14px rgba(139,108,255,.55))}
#pxo-dock[data-state=thinking] .pxo-glow{animation:pxo-think 1.3s ease-in-out infinite}
@keyframes pxo-breathe-bob{0%,100%{scale:1 1;translate:0 0}50%{scale:1.004 1.011;translate:0 -1.5px}}
@keyframes pxo-think{0%,100%{filter:drop-shadow(0 0 1px rgba(255,181,71,.8)) drop-shadow(0 0 7px rgba(255,181,71,.3))}50%{filter:drop-shadow(0 0 1.5px rgba(255,181,71,1)) drop-shadow(0 0 15px rgba(255,181,71,.55))}}
#pxo-dock .pxo-stage{position:absolute;inset:0;pointer-events:none;transform-origin:50% 100%;animation:pxo-breathe-bob 4.2s ease-in-out infinite;clip-path:polygon(17% 0,83% 0,91% 26%,91% 100%,9% 100%,9% 26%);
  -webkit-mask-image:linear-gradient(#000 74%,rgba(0,0,0,.55) 88%,transparent 100%);mask-image:linear-gradient(#000 74%,rgba(0,0,0,.55) 88%,transparent 100%)}
#pxo-dock sv-presenter,#pxo-dock sv-presenter *{pointer-events:none!important}
#pxo-dock sv-presenter{display:block;width:100%;height:100%;position:relative;z-index:0;background:transparent}
#pxo-dock .pxo-hit{position:absolute;left:21%;right:21%;top:7%;bottom:17%;border-radius:46% 46% 18px 18px;pointer-events:auto;cursor:grab;touch-action:none;-webkit-tap-highlight-color:transparent}
#pxo-dock.dragging .pxo-hit{cursor:grabbing}
#pxo-dock.pre .pxo-hit{cursor:pointer}

/* Controls: one floating glass pill under the avatar. */
#pxo-dock .pxo-pill{position:absolute;left:50%;bottom:10px;transform:translateX(-50%);width:max-content;max-width:calc(100vw - 16px);display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:2px;
  padding:4px 5px 4px 11px;border-radius:99px;background:rgba(21,18,43,.84);color:#e9e6ff;white-space:nowrap;pointer-events:auto;
  -webkit-backdrop-filter:blur(14px) saturate(1.4);backdrop-filter:blur(14px) saturate(1.4);
  box-shadow:0 8px 24px rgba(14,10,46,.34),inset 0 0 0 1px rgba(255,255,255,.09);z-index:3;transition:opacity .25s,transform .25s}
#pxo-dock .pxo-status{display:flex;align-items:center;gap:6px;margin-right:4px;font-size:10.5px;font-weight:600;letter-spacing:.07em;text-transform:uppercase;color:#bdb6ff;min-width:58px}
#pxo-dock .pxo-status i{width:7px;height:7px;border-radius:50%;background:#7d779f;flex:none;transition:background .3s,box-shadow .3s}
#pxo-dock[data-state=listening] .pxo-status i{background:#39d98a;box-shadow:0 0 0 3px rgba(57,217,138,.22)}
#pxo-dock[data-state=thinking] .pxo-status i{background:#ffb547;animation:pxo-blink 1s infinite}
#pxo-dock[data-state=talking] .pxo-status i{background:#a38bff;box-shadow:0 0 0 3px rgba(139,108,255,.28)}
@keyframes pxo-blink{50%{opacity:.35}}
#pxo-dock .pxo-pill button{all:unset;cursor:pointer;position:relative;width:30px;height:30px;border-radius:50%;display:grid;place-items:center;color:#dcd8ff;transition:background .18s,color .18s}
#pxo-dock .pxo-pill button:hover{background:rgba(255,255,255,.12);color:#fff}
#pxo-dock .pxo-pill button:focus-visible{outline:2px solid #a38bff;outline-offset:1px}
#pxo-dock .pxo-pill svg{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
#pxo-dock .pxo-pill .pxo-mic{width:34px;height:34px;background:rgba(255,255,255,.1)}
#pxo-dock .pxo-pill .pxo-mic.on{background:#39d98a;color:#04281a}
#pxo-dock .pxo-pill .pxo-mic::before{content:"";position:absolute;inset:0;border-radius:50%;pointer-events:none;box-shadow:0 0 0 calc(var(--lvl)*7px) rgba(57,217,138,.38);transition:box-shadow .09s}
#pxo-dock .pxo-pill .pxo-mic.on::after{content:"";position:absolute;inset:-3px;border-radius:50%;border:2px solid rgba(57,217,138,.5);pointer-events:none;animation:pxo-breathe 2.2s ease-in-out infinite}
@keyframes pxo-breathe{0%,100%{transform:scale(.96);opacity:.9}50%{transform:scale(1.14);opacity:.15}}
#pxo-dock .pxo-pill .pxo-end:hover{background:rgba(255,92,122,.3);color:#ffd7de}
#pxo-dock .pxo-typed{display:none;flex:1 0 100%;order:-1;margin:2px 2px 5px;min-width:0;width:100%;padding:8px 12px;border-radius:99px;border:0;background:rgba(255,255,255,.1);color:#fff;font:inherit;font-size:13px;outline:none;pointer-events:auto}
#pxo-dock .pxo-typed::placeholder{color:#a8a3d6}
#pxo-dock .pxo-typed:focus{background:rgba(255,255,255,.16);box-shadow:0 0 0 2px rgba(139,108,255,.7)}
#pxo-dock.typing .pxo-typed{display:block}
#pxo-dock.typing .pxo-pill{border-radius:22px;width:calc(var(--dw) - 6px)}

/* Captions: a speech bubble beside the head; flips side (data-side) near the viewport edge. */
#pxo-dock .pxo-bubble{position:absolute;top:5%;width:max-content;max-width:min(272px,calc(100vw - 24px));padding:10px 14px 11px;border-radius:18px;background:rgba(255,255,255,.97);color:#1b1833;
  box-shadow:0 12px 34px rgba(18,14,56,.2),0 1px 0 rgba(255,255,255,.8) inset,0 0 0 1px rgba(21,18,43,.06);pointer-events:none;z-index:2;
  opacity:0;transform:translateY(6px) scale(.97);transition:opacity .28s,transform .28s;transform-origin:var(--tx,100%) 24px}
#pxo-dock .pxo-bubble.show{opacity:1;transform:none}
#pxo-dock .pxo-bubble::after{content:"";position:absolute;top:22px;width:12px;height:12px;background:inherit;border-radius:3px;transform:rotate(45deg);box-shadow:1px -1px 0 rgba(21,18,43,.06)}
#pxo-dock[data-side=left] .pxo-bubble{right:calc(100% - 30px);--tx:100%}
#pxo-dock[data-side=left] .pxo-bubble::after{right:-5px}
#pxo-dock[data-side=right] .pxo-bubble{left:calc(100% - 30px);--tx:0%}
#pxo-dock[data-side=right] .pxo-bubble::after{left:-5px;transform:rotate(225deg)}
#pxo-dock[data-side=top] .pxo-bubble{bottom:calc(100% - 6px);top:auto;left:50%;translate:-50% 0;--tx:50%}
#pxo-dock[data-side=top] .pxo-bubble::after{top:auto;bottom:-5px;left:50%;margin-left:-6px;transform:rotate(135deg)}
#pxo-dock .pxo-cap{max-height:118px;overflow:hidden;font-size:13.5px;overflow-wrap:anywhere}
#pxo-dock .pxo-cap .you{display:block;margin-bottom:3px;font-size:11.5px;font-weight:600;color:#7a7499;font-style:italic}
#pxo-dock .pxo-act{margin-top:6px;font-size:11.5px;font-weight:600;color:#6c4fe0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#pxo-dock .pxo-act:empty{display:none}
#pxo-dock.pre .pxo-bubble{display:none}

/* Start state: an inviting call to action standing next to the idle avatar. */
#pxo-dock .pxo-start{position:absolute;top:9%;display:flex;flex-direction:column;gap:6px;z-index:4;pointer-events:none}
#pxo-dock[data-side=left] .pxo-start{right:calc(100% - 26px);align-items:flex-end}
#pxo-dock[data-side=right] .pxo-start{left:calc(100% - 26px);align-items:flex-start}
#pxo-dock[data-side=top] .pxo-start{bottom:calc(100% - 6px);top:auto;left:50%;transform:translateX(-50%);align-items:center}
#pxo-dock .pxo-start button{all:unset;cursor:pointer;pointer-events:auto;position:relative;display:flex;align-items:center;gap:11px;padding:9px 20px 9px 9px;border-radius:99px;white-space:nowrap;
  background:linear-gradient(135deg,#6f4df5,#9a6bff);color:#fff;box-shadow:0 12px 30px rgba(96,64,240,.42),inset 0 1px 0 rgba(255,255,255,.3);
  transition:transform .18s,box-shadow .18s;animation:pxo-nudge 3.4s ease-in-out infinite}
#pxo-dock .pxo-start button:hover{transform:translateY(-2px) scale(1.03);box-shadow:0 16px 36px rgba(96,64,240,.55),inset 0 1px 0 rgba(255,255,255,.3)}
#pxo-dock .pxo-start button:focus-visible{outline:3px solid #fff;outline-offset:2px;box-shadow:0 0 0 6px #6f4df5}
#pxo-dock .pxo-start button::before{content:"";position:absolute;inset:0;border-radius:inherit;box-shadow:0 0 0 0 rgba(139,108,255,.55);animation:pxo-ripple 2.6s ease-out infinite;pointer-events:none}
#pxo-dock .pxo-start em{all:unset;flex:none;width:38px;height:38px;border-radius:50%;background:rgba(255,255,255,.2);display:grid;place-items:center}
#pxo-dock .pxo-start svg{width:19px;height:19px;fill:none;stroke:currentColor;stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round}
#pxo-dock .pxo-start span{display:flex;flex-direction:column;gap:1px;text-align:left}
#pxo-dock .pxo-start b{font-weight:680;font-size:15px;letter-spacing:.005em}
#pxo-dock .pxo-start small{font-size:11.5px;font-weight:500;opacity:.82}
@keyframes pxo-ripple{0%{box-shadow:0 0 0 0 rgba(139,108,255,.5)}70%,100%{box-shadow:0 0 0 14px rgba(139,108,255,0)}}
@keyframes pxo-nudge{0%,88%,100%{transform:none}93%{transform:translateY(-3px)}}
#pxo-dock.pre .pxo-pill{display:none}
#pxo-dock .pxo-tap{all:unset;cursor:pointer;pointer-events:auto;position:absolute;left:50%;bottom:62px;transform:translateX(-50%);padding:8px 16px;border-radius:99px;white-space:nowrap;background:linear-gradient(135deg,#7c5cff,#9a6bff);color:#fff;font-weight:650;font-size:13px;box-shadow:0 8px 22px rgba(110,80,255,.5);z-index:4}

/* Avatar boot state, inside the new layout: small status chips above the pill. */
#pxo-dock .pxo-load,#pxo-dock .pxo-aerr{position:absolute;left:50%;bottom:62px;transform:translateX(-50%);width:max-content;max-width:calc(var(--dw) - 8px);padding:7px 12px 8px;border-radius:14px;font-size:11.5px;font-weight:600;pointer-events:none;z-index:4;
  -webkit-backdrop-filter:blur(12px);backdrop-filter:blur(12px)}
#pxo-dock .pxo-load{background:rgba(21,18,43,.78);color:#e3dfff;box-shadow:inset 0 0 0 1px rgba(255,255,255,.08)}
#pxo-dock .pxo-load b{display:block;height:3px;margin-top:6px;border-radius:3px;background:rgba(255,255,255,.16);overflow:hidden}
#pxo-dock .pxo-load b i{display:block;height:100%;width:0;background:linear-gradient(90deg,#8b6cff,#b9a5ff);transition:width .3s}
#pxo-dock.pre .pxo-load,#pxo-dock.pre .pxo-aerr{bottom:14px}
#pxo-dock .pxo-aerr{background:rgba(70,20,34,.86);color:#ffd7de;white-space:normal}

/* Minimized: a round head-and-shoulders bubble in the corner (the canvas keeps its size and is clipped, so WebGL is not resized). */
#pxo-dock.min .pxo-pill,#pxo-dock.min .pxo-bubble,#pxo-dock.min .pxo-start,#pxo-dock.min .pxo-load,#pxo-dock.min .pxo-aerr,#pxo-dock.min .pxo-tap,#pxo-dock.min .pxo-shadow{display:none}
#pxo-dock.min::before{content:"";position:absolute;inset:0;border-radius:50%;background:radial-gradient(120% 120% at 30% 15%,#6d52e6,#241d52 75%);box-shadow:0 10px 28px rgba(14,10,46,.4),inset 0 0 0 2px rgba(255,255,255,.18)}
#pxo-dock.min .pxo-glow{left:calc(var(--dw)/2);top:calc(var(--dh)/2 - var(--sh)*.45);margin-left:calc(var(--sw)/-2);transform:scale(.4);transform-origin:50% 45%;clip-path:circle(114px at 50% 45%)}
#pxo-dock.min .pxo-stage{-webkit-mask-image:none;mask-image:none;clip-path:none}
#pxo-dock.min .pxo-hit{left:0;right:0;top:0;bottom:0;border-radius:50%;cursor:pointer}
#pxo-dock.min[data-state=listening]::before{box-shadow:0 10px 28px rgba(14,10,46,.4),0 0 0 3px rgba(57,217,138,.8)}
#pxo-dock.min[data-state=talking]::before{box-shadow:0 10px 28px rgba(14,10,46,.4),0 0 0 3px rgba(163,139,255,.9)}
#pxo-dock.min[data-state=thinking]::before{box-shadow:0 10px 28px rgba(14,10,46,.4),0 0 0 3px rgba(255,181,71,.85)}
#pxo-dock.min .pxo-actor{overflow:visible}

#pxo-dock.mobile .pxo-status span{display:none}
#pxo-dock.mobile .pxo-status{min-width:0}
@media (prefers-reduced-motion:reduce){#pxo-dock .pxo-start button,#pxo-dock .pxo-start button::before,#pxo-dock .pxo-mic::after,#pxo-dock .pxo-glow,#pxo-dock .pxo-stage{animation:none!important}#pxo-dock *{transition-duration:.01s!important}}
`;

const ICON = {
  mic: '<svg viewBox="0 0 24 24"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/></svg>',
  kbd: '<svg viewBox="0 0 24 24"><rect x="3" y="6" width="18" height="12" rx="3"/><path d="M7 10h.01M11 10h.01M15 10h.01M7.5 14h9"/></svg>',
  min: '<svg viewBox="0 0 24 24"><path d="M6 12h12"/></svg>',
  end: '<svg viewBox="0 0 24 24"><path d="M7 7l10 10M17 7L7 17"/></svg>',
};

export type Ui = ReturnType<typeof buildUi>;

export function buildUi() {
  const style = document.createElement('style');
  style.textContent = CSS_TEXT;
  document.head.append(style);
  const dock = document.createElement('div');
  dock.id = 'pxo-dock';
  dock.setAttribute('data-operator-ignore', '');
  dock.dataset.state = 'idle';
  dock.dataset.side = 'left';
  dock.classList.add('pre');
  dock.innerHTML = `
    <div class="pxo-actor">
      <div class="pxo-shadow"></div>
      <div class="pxo-glow"><div class="pxo-stage"></div></div>
      <div class="pxo-hit" title="Drag to move me · double-click to send me home"></div>
      <div class="pxo-pill" role="toolbar" aria-label="Assistant controls">
        <span class="pxo-status" role="status"><i></i><span>Offline</span></span>
        <button class="pxo-mic" title="Toggle microphone" aria-label="Toggle microphone">${ICON.mic}</button>
        <button class="pxo-kbd" title="Type instead (Ctrl+K)" aria-label="Type a command">${ICON.kbd}</button>
        <button class="pxo-min" title="Minimize" aria-label="Minimize assistant">${ICON.min}</button>
        <button class="pxo-end" title="End the session" aria-label="End assistant session">${ICON.end}</button>
        <input class="pxo-typed" placeholder="Type a command… (Ctrl+K)" aria-label="Type a command">
      </div>
    </div>
    <div class="pxo-bubble" role="log" aria-live="polite"><div class="pxo-cap">Ask me to find anything or change a setting.</div><div class="pxo-act"></div></div>
    <div class="pxo-start"><button><em>${ICON.mic}</em><span><b>Talk to this site</b><small>Ask me anything, I can click for you</small></span></button></div>`;
  document.body.append(dock);
  const $ = <T extends HTMLElement>(s: string) => dock.querySelector(s) as T;
  const stage = $<HTMLDivElement>('.pxo-stage');
  const actor = $<HTMLDivElement>('.pxo-actor');
  const bubble = $<HTMLDivElement>('.pxo-bubble');
  const cap = $<HTMLDivElement>('.pxo-cap');
  const actEl = $<HTMLDivElement>('.pxo-act');
  const pill = $<HTMLSpanElement>('.pxo-status span');
  const mic = $<HTMLButtonElement>('.pxo-mic');
  const input = $<HTMLInputElement>('.pxo-typed');
  const startOverlay = $<HTMLDivElement>('.pxo-start');
  const endBtn = $<HTMLButtonElement>('.pxo-end');
  let loadEl: HTMLDivElement | null = null;
  let errEl: HTMLDivElement | null = null;

  // The start overlay is removed by index.ts on start / resume: that is what leaves the "pre" state.
  const origRemove = startOverlay.remove.bind(startOverlay);
  startOverlay.remove = () => { origRemove(); dock.classList.remove('pre'); showBubble(); };

  const motion = createStage({
    dock, actor, hit: $('.pxo-hit'), bubble,
    onSide: (s: Side) => { dock.dataset.side = s; },
  });
  motion.setKeepProvider(keepClear);
  dock.addEventListener('pxo:avatar-tap', () => { if (dock.classList.contains('pre')) startOverlay.querySelector('button')?.click(); });

  // --- bubble visibility: shown while there is something to say, fades out after a quiet spell ------------------------
  let bubbleTimer = 0;
  let speaking = false;
  function showBubble() {
    if (dock.classList.contains('pre')) return;
    bubble.classList.add('show');
    clearTimeout(bubbleTimer);
    bubbleTimer = window.setTimeout(() => { if (speaking) return showBubble(); bubble.classList.remove('show'); }, 11_000);
  }

  const setMin = (v: boolean) => { motion.setMinimized(v); if (!v) showBubble(); };
  $('.pxo-min').addEventListener('click', (e) => { e.stopPropagation(); setMin(true); });
  const kbd = () => { dock.classList.toggle('typing'); if (dock.classList.contains('typing')) input.focus(); };
  $('.pxo-kbd').addEventListener('click', (e) => { e.stopPropagation(); kbd(); });
  addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); if (motion.minimized) setMin(false); kbd(); }
  });
  input.addEventListener('keydown', (e) => { if (e.key === 'Escape') { dock.classList.remove('typing'); input.blur(); } });

  // --- mic level ring: speech activity (interim results) bumps it, then it decays ------------------------------------------
  let lvl = 0, lvlRaf = 0;
  function decay() {
    lvl = Math.max(0, lvl - 0.06);
    dock.style.setProperty('--lvl', lvl.toFixed(2));
    lvlRaf = lvl > 0 ? requestAnimationFrame(decay) : 0;
  }

  const LABEL: Record<string, string> = { idle: 'Ready', listening: 'Listening', thinking: 'Working', talking: 'Speaking', offline: 'Offline', connecting: 'Connecting' };
  return {
    dock, stage, mic, input, startOverlay, endBtn, motion,
    /** Put the "Talk to this site" overlay back (after End). */
    showStart() { if (!startOverlay.isConnected) dock.append(startOverlay); dock.classList.add('pre'); dock.classList.remove('typing'); motion.home(); },
    /** "Tap to continue" pill (audio / mic need a gesture after a page reload). `onTap` runs inside the click. */
    showTap(onTap: () => void) {
      if (dock.querySelector('.pxo-tap')) return;
      const b = document.createElement('button');
      b.className = 'pxo-tap'; b.textContent = 'Tap to continue';
      b.addEventListener('click', (e) => { e.stopPropagation(); b.remove(); onTap(); });
      dock.append(b);
    },
    /** Avatar boot state: loading percent, ready (clears the overlay), or an error reason (the voice carries on without the avatar). */
    avatar(a: { phase: string; pct?: number; reason?: string }) {
      if (a.phase === 'loading') {
        errEl?.remove(); errEl = null;
        if (!loadEl) {
          loadEl = document.createElement('div'); loadEl.className = 'pxo-load'; loadEl.setAttribute('role', 'status');
          loadEl.innerHTML = '<span></span><b><i></i></b>'; dock.append(loadEl);
        }
        const pct = Math.max(0, Math.min(100, Math.round(a.pct ?? 0)));
        loadEl.querySelector('span')!.textContent = `Loading avatar… ${pct}%`;
        (loadEl.querySelector('i') as HTMLElement).style.width = `${pct}%`;
      } else {
        loadEl?.remove(); loadEl = null;
        if (a.phase === 'error') {
          if (!errEl) { errEl = document.createElement('div'); errEl.className = 'pxo-aerr'; errEl.setAttribute('role', 'status'); dock.append(errEl); }
          errEl.textContent = `Avatar unavailable: ${a.reason || 'unknown error'}`;
        } else { errEl?.remove(); errEl = null; }
      }
    },
    hideTap() { dock.querySelector('.pxo-tap')?.remove(); },
    setState(s: string) {
      dock.dataset.state = s; pill.textContent = LABEL[s] ?? s;
      speaking = s === 'talking' || s === 'thinking';
      if (speaking) showBubble();
      motion.setActivity(s);
    },
    caption(text: string, you?: string) {
      cap.innerHTML = '';
      if (you) { const y = document.createElement('span'); y.className = 'you'; y.textContent = `You: ${you}`; cap.append(y); }
      cap.append(document.createTextNode(text));
      showBubble();
    },
    activity(t: string) { actEl.textContent = t; if (t) showBubble(); },
    setMic(on: boolean) { mic.classList.toggle('on', on); },
    /** 0..1 speech activity: drives the ring around the mic. */
    setLevel(v: number) { lvl = Math.max(lvl, Math.min(1, v)); dock.style.setProperty('--lvl', lvl.toFixed(2)); if (!lvlRaf) lvlRaf = requestAnimationFrame(decay); },
    showTyping() { dock.classList.add('typing'); },
  };
}
