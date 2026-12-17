// Floating avatar HUD: transparent WebGL stage with obsidian-glass control dock, live 5-bar waveform,
// live tool execution timeline feed, context-aware quick-decree chips, and speech captions.
// Placement and spring motion live in avatar/stage.ts (moved with transforms only).
import { createStage, type Side } from './avatar/stage';
import { keepClear } from './dom/spotlight';

const CSS_TEXT = `
#pxo-dock{--sw:232px;--sh:300px;--dw:232px;--dh:300px;--lvl:0;--lift:0;--ink:#eef2ff;--acc:#8b6cff;--cyan:#38f2d4;--gold:#ffc83d;--coral:#ff5238;
  position:fixed;left:0;top:0;width:var(--dw);height:var(--dh);z-index:2147483647;pointer-events:none;
  font:500 13.5px/1.45 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:var(--ink);will-change:transform;-webkit-font-smoothing:antialiased}
#pxo-dock *{box-sizing:border-box}
#pxo-dock .pxo-actor{position:absolute;inset:0;transform-origin:50% 100%}

/* Ground shadow & state-reactive holographic emitter aura at the pedestal (keeps top corners 100% transparent). */
#pxo-dock .pxo-shadow{position:absolute;left:14%;right:14%;bottom:-5px;height:20px;border-radius:50%;pointer-events:none;
  background:radial-gradient(closest-side,rgba(10,12,28,.42),rgba(10,12,28,.14) 62%,transparent);filter:blur(3px);
  transform:scale(calc(1 - var(--lift)*.28),calc(1 - var(--lift)*.2)) translateY(calc(var(--lift)*10px));opacity:calc(.95 - var(--lift)*.4)}
#pxo-dock .pxo-aura{position:absolute;left:50%;bottom:4px;width:calc(var(--sw) * .78);height:28px;transform:translateX(-50%);border-radius:50%;pointer-events:none;z-index:1;
  background:radial-gradient(closest-side,rgba(56,242,212,.22),rgba(56,242,212,.06) 65%,transparent);
  box-shadow:0 0 18px rgba(56,242,212,.18);opacity:.65;transition:background .35s,box-shadow .35s,opacity .35s}
#pxo-dock:not(.pre)[data-state=idle] .pxo-aura{animation:pxo-aura-idle 3.6s ease-in-out infinite}
#pxo-dock[data-state=listening] .pxo-aura{background:radial-gradient(closest-side,rgba(56,242,212,.42),rgba(56,242,212,.12) 66%,transparent);box-shadow:0 0 26px rgba(56,242,212,.38);opacity:.95}
#pxo-dock[data-state=thinking] .pxo-aura{background:radial-gradient(closest-side,rgba(255,200,61,.4),rgba(255,200,61,.1) 66%,transparent);box-shadow:0 0 26px rgba(255,200,61,.35);opacity:.95}
#pxo-dock[data-state=talking] .pxo-aura{background:radial-gradient(closest-side,rgba(155,123,255,.46),rgba(139,108,255,.14) 66%,transparent);box-shadow:0 0 28px rgba(155,123,255,.42);opacity:1}
@keyframes pxo-aura-idle{0%,100%{opacity:.48;transform:translateX(-50%) scale(.97)}50%{opacity:.82;transform:translateX(-50%) scale(1.03)}}

/* Stage silhouette glow via drop-shadow (never paints corners). */
#pxo-dock .pxo-glow{position:absolute;left:50%;margin-left:calc(var(--sw)/-2);top:0;width:var(--sw);height:var(--sh);pointer-events:none;
  filter:drop-shadow(0 2px 5px rgba(20,14,60,.22));transition:filter .35s}
#pxo-dock:not(.pre)[data-state=idle] .pxo-glow{animation:pxo-ready-shimmer 3.8s ease-in-out infinite}
#pxo-dock[data-state=listening] .pxo-glow{filter:drop-shadow(0 0 1.5px rgba(56,242,212,.95)) drop-shadow(0 0 14px rgba(56,242,212,.5))}
#pxo-dock[data-state=talking] .pxo-glow{filter:drop-shadow(0 0 1.5px rgba(167,139,250,.98)) drop-shadow(0 0 16px rgba(139,92,246,.58))}
#pxo-dock[data-state=thinking] .pxo-glow{animation:pxo-think 1.25s ease-in-out infinite}
@keyframes pxo-breathe-bob{0%,100%{scale:1 1;translate:0 0}50%{scale:1.004 1.011;translate:0 -1.5px}}
@keyframes pxo-ready-shimmer{0%,100%{filter:drop-shadow(0 0 1px rgba(56,242,212,.45)) drop-shadow(0 2px 10px rgba(56,242,212,.16))}50%{filter:drop-shadow(0 0 1.5px rgba(56,242,212,.75)) drop-shadow(0 2px 14px rgba(56,242,212,.3))}}
@keyframes pxo-think{0%,100%{filter:drop-shadow(0 0 1px rgba(255,200,61,.85)) drop-shadow(0 0 8px rgba(255,200,61,.32))}50%{filter:drop-shadow(0 0 1.8px rgba(255,200,61,1)) drop-shadow(0 0 16px rgba(255,200,61,.58))}}
#pxo-dock .pxo-stage{position:absolute;inset:0;pointer-events:none;transform-origin:50% 100%;animation:pxo-breathe-bob 4.2s ease-in-out infinite;clip-path:polygon(17% 0,83% 0,91% 26%,91% 100%,9% 100%,9% 26%);
  -webkit-mask-image:linear-gradient(#000 74%,rgba(0,0,0,.55) 88%,transparent 100%);mask-image:linear-gradient(#000 74%,rgba(0,0,0,.55) 88%,transparent 100%)}
#pxo-dock sv-presenter,#pxo-dock sv-presenter *{pointer-events:none!important}
#pxo-dock sv-presenter{display:block;width:100%;height:100%;position:relative;z-index:0;background:transparent}
#pxo-dock .pxo-hit{position:absolute;left:21%;right:21%;top:7%;bottom:17%;border-radius:46% 46% 18px 18px;pointer-events:auto;cursor:grab;touch-action:none;-webkit-tap-highlight-color:transparent}
#pxo-dock.dragging .pxo-hit{cursor:grabbing}
#pxo-dock.pre .pxo-hit{cursor:pointer}

/* Controls: obsidian-glass pill under the avatar with luminous hairline & 5-bar live waveform. */
#pxo-dock .pxo-pill{position:absolute;left:50%;bottom:10px;transform:translateX(-50%);width:max-content;max-width:calc(100vw - 16px);
  display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:2px;
  padding:4px 5px 4px 10px;border-radius:99px;
  background:linear-gradient(180deg,rgba(16,19,34,.9),rgba(9,11,22,.96));color:#eef2ff;white-space:nowrap;pointer-events:auto;
  -webkit-backdrop-filter:blur(18px) saturate(1.5);backdrop-filter:blur(18px) saturate(1.5);
  border:1px solid rgba(56,242,212,.18);
  box-shadow:0 12px 32px rgba(4,7,20,.5),0 0 18px -6px rgba(56,242,212,.22),inset 0 1px 0 rgba(255,255,255,.12);
  z-index:10;transition:opacity .25s,transform .25s,border-color .3s,box-shadow .3s}
#pxo-dock[data-state=listening] .pxo-pill{border-color:rgba(56,242,212,.45);box-shadow:0 12px 32px rgba(4,7,20,.5),0 0 22px -4px rgba(56,242,212,.34),inset 0 1px 0 rgba(255,255,255,.14)}
#pxo-dock[data-state=thinking] .pxo-pill{border-color:rgba(255,200,61,.45);box-shadow:0 12px 32px rgba(4,7,20,.5),0 0 22px -4px rgba(255,200,61,.28),inset 0 1px 0 rgba(255,255,255,.14)}
#pxo-dock[data-state=talking] .pxo-pill{border-color:rgba(155,123,255,.52);box-shadow:0 12px 32px rgba(4,7,20,.5),0 0 24px -4px rgba(155,123,255,.36),inset 0 1px 0 rgba(255,255,255,.14)}

#pxo-dock .pxo-status{display:flex;align-items:center;gap:6px;margin-right:2px;font-size:10.5px;font-weight:700;letter-spacing:.07em;text-transform:uppercase;color:#c7d2fe;min-width:54px}
#pxo-dock .pxo-status i{width:7px;height:7px;border-radius:50%;background:#64748b;flex:none;transition:background .3s,box-shadow .3s}
#pxo-dock[data-state=idle] .pxo-status i{background:#38f2d4;box-shadow:0 0 6px rgba(56,242,212,.55)}
#pxo-dock[data-state=connecting] .pxo-status i{background:#60a5fa;animation:pxo-blink .9s infinite}
#pxo-dock[data-state=listening] .pxo-status i{background:#38f2d4;box-shadow:0 0 0 3px rgba(56,242,212,.22),0 0 8px #38f2d4}
#pxo-dock[data-state=thinking] .pxo-status i{background:#ffc83d;box-shadow:0 0 8px rgba(255,200,61,.6);animation:pxo-blink .9s infinite}
#pxo-dock[data-state=talking] .pxo-status i{background:#a78bfa;box-shadow:0 0 0 3px rgba(155,123,255,.28),0 0 10px #a78bfa}
@keyframes pxo-blink{50%{opacity:.32}}

/* 5-bar live audio/activity waveform visualizer */
#pxo-dock .pxo-wave{display:flex;align-items:center;gap:2px;height:16px;padding:0 5px 0 2px;margin-right:2px}
#pxo-dock .pxo-wave i{display:block;width:2px;height:4px;border-radius:99px;background:rgba(148,163,184,.42);transform-origin:center;transition:height .09s ease,background-color .25s ease,box-shadow .25s ease}
#pxo-dock[data-state=idle] .pxo-wave i{background:rgba(56,242,212,.45)}
#pxo-dock[data-state=listening] .pxo-wave i{background:#38f2d4;box-shadow:0 0 6px rgba(56,242,212,.45)}
#pxo-dock[data-state=talking] .pxo-wave i{background:#a78bfa;box-shadow:0 0 7px rgba(167,139,250,.55)}
#pxo-dock[data-state=thinking] .pxo-wave i{background:#ffc83d;box-shadow:0 0 6px rgba(255,200,61,.45)}
#pxo-dock[data-state=listening] .pxo-wave i:nth-child(1),#pxo-dock[data-state=talking] .pxo-wave i:nth-child(1){height:calc(5px + var(--lvl)*7px);animation:pxo-wv .74s ease-in-out infinite}
#pxo-dock[data-state=listening] .pxo-wave i:nth-child(2),#pxo-dock[data-state=talking] .pxo-wave i:nth-child(2){height:calc(7px + var(--lvl)*9px);animation:pxo-wv .62s .11s ease-in-out infinite}
#pxo-dock[data-state=listening] .pxo-wave i:nth-child(3),#pxo-dock[data-state=talking] .pxo-wave i:nth-child(3){height:calc(8px + var(--lvl)*10px);animation:pxo-wv .68s .22s ease-in-out infinite}
#pxo-dock[data-state=listening] .pxo-wave i:nth-child(4),#pxo-dock[data-state=talking] .pxo-wave i:nth-child(4){height:calc(6px + var(--lvl)*8px);animation:pxo-wv .58s .16s ease-in-out infinite}
#pxo-dock[data-state=listening] .pxo-wave i:nth-child(5),#pxo-dock[data-state=talking] .pxo-wave i:nth-child(5){height:calc(5px + var(--lvl)*6px);animation:pxo-wv .79s .06s ease-in-out infinite}
#pxo-dock[data-state=thinking] .pxo-wave i{animation:pxo-wv-think 1.05s ease-in-out infinite}
#pxo-dock[data-state=thinking] .pxo-wave i:nth-child(2){animation-delay:.12s}
#pxo-dock[data-state=thinking] .pxo-wave i:nth-child(3){animation-delay:.24s}
#pxo-dock[data-state=thinking] .pxo-wave i:nth-child(4){animation-delay:.36s}
#pxo-dock[data-state=thinking] .pxo-wave i:nth-child(5){animation-delay:.48s}
@keyframes pxo-wv{0%,100%{transform:scaleY(.55)}50%{transform:scaleY(1.18)}}
@keyframes pxo-wv-think{0%,100%{height:4px;opacity:.45}50%{height:11px;opacity:1}}

#pxo-dock .pxo-pill button{all:unset;cursor:pointer;position:relative;width:30px;height:30px;border-radius:50%;display:grid;place-items:center;color:#dce3ff;transition:background .18s,color .18s,transform .14s}
#pxo-dock .pxo-pill button:hover{background:rgba(255,255,255,.12);color:#fff}
#pxo-dock .pxo-pill button:focus-visible{outline:2px solid var(--cyan);outline-offset:1px}
#pxo-dock .pxo-pill svg{width:15.5px;height:15.5px;fill:none;stroke:currentColor;stroke-width:1.85;stroke-linecap:round;stroke-linejoin:round}
#pxo-dock .pxo-pill .pxo-mic{width:33px;height:33px;background:rgba(255,255,255,.1)}
#pxo-dock .pxo-pill .pxo-mic.on{background:linear-gradient(135deg,#38f2d4,#22d3ee);color:#042024;box-shadow:0 0 14px rgba(56,242,212,.45)}
#pxo-dock .pxo-pill .pxo-mic::before{content:"";position:absolute;inset:0;border-radius:50%;pointer-events:none;box-shadow:0 0 0 calc(var(--lvl)*7px) rgba(56,242,212,.38);transition:box-shadow .09s}
#pxo-dock .pxo-pill .pxo-mic.on::after{content:"";position:absolute;inset:-3px;border-radius:50%;border:1.5px solid rgba(56,242,212,.55);pointer-events:none;animation:pxo-breathe 2.2s ease-in-out infinite}
@keyframes pxo-breathe{0%,100%{transform:scale(.96);opacity:.9}50%{transform:scale(1.15);opacity:.15}}
#pxo-dock .pxo-pill .pxo-end:hover{background:rgba(255,82,56,.28);color:#ffd5cf}
#pxo-dock .pxo-typed{display:none;flex:1 0 100%;order:-1;position:relative;z-index:11;margin:2px 2px 5px;min-width:0;width:100%;padding:8px 12px;border-radius:99px;border:1px solid rgba(255,255,255,.12);
  background:rgba(255,255,255,.1);color:#fff;font:inherit;font-size:13px;outline:none;pointer-events:auto;transition:border-color .18s,background .18s,box-shadow .18s}
#pxo-dock .pxo-typed::placeholder{color:#94a3c8}
#pxo-dock .pxo-typed:focus{background:rgba(255,255,255,.14);border-color:rgba(56,242,212,.65);box-shadow:0 0 0 2px rgba(56,242,212,.22)}
#pxo-dock.typing .pxo-typed{display:block}
#pxo-dock.typing .pxo-pill{border-radius:20px;width:calc(var(--dw) + 14px)}

/* Cluster beside/above the avatar: Live Execution Feed + Obsidian Speech Bubble + Quick-Decree Chips */
#pxo-dock .pxo-cluster{position:absolute;top:4%;display:flex;flex-direction:column;gap:7px;width:max-content;max-width:min(308px,calc(100vw - 24px));pointer-events:none;z-index:9}
#pxo-dock[data-side=left] .pxo-cluster{right:calc(100% - 28px);align-items:flex-end}
#pxo-dock[data-side=right] .pxo-cluster{left:calc(100% - 28px);align-items:flex-start}
#pxo-dock[data-side=top] .pxo-cluster{bottom:calc(100% - 6px);top:auto;left:50%;translate:-50% 0;align-items:center}
#pxo-dock.no-avatar[data-side=left] .pxo-cluster{right:calc(100% - 14px)}
#pxo-dock.no-avatar[data-side=right] .pxo-cluster{left:calc(100% - 14px)}
#pxo-dock.typing[data-side=left] .pxo-cluster{right:calc(100% + 16px)}
#pxo-dock.typing[data-side=right] .pxo-cluster{left:calc(100% + 16px)}
#pxo-dock.no-avatar.typing[data-side=top] .pxo-cluster{bottom:calc(100% + 46px)}
#pxo-dock.pre .pxo-cluster,#pxo-dock.min .pxo-cluster{display:none}

/* Live Tool Execution Feed strip right above the speech bubble */
#pxo-dock .pxo-feed{display:flex;flex-wrap:wrap;align-items:center;gap:4px 5px;max-width:100%;padding:0 10px;border-radius:13px;
  background:rgba(9,12,24,.90);color:#e2e8f0;border:1px solid transparent;
  -webkit-backdrop-filter:blur(18px) saturate(1.4);backdrop-filter:blur(18px) saturate(1.4);
  box-shadow:0 10px 28px rgba(4,7,20,.46),inset 0 1px 0 rgba(255,255,255,.08);
  max-height:0;overflow:hidden;opacity:0;transform:translateY(4px) scale(.97);
  transition:max-height .24s ease,padding .24s ease,opacity .22s ease,transform .22s ease,border-color .22s ease}
#pxo-dock .pxo-feed.on{max-height:130px;padding:6px 10px;border-color:rgba(56,242,212,.26);opacity:1;transform:none}
#pxo-dock .pxo-step{display:inline-flex;align-items:center;gap:5px;font-size:11.5px;font-weight:600;line-height:1.25;max-width:100%}
#pxo-dock .pxo-step b{font-weight:600;color:#cbd5e1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:190px}
#pxo-dock .pxo-step[data-st=running] b{color:#fff}
#pxo-dock .pxo-step[data-st=done] b{color:#a7f3d0}
#pxo-dock .pxo-step[data-st=confirm] b,#pxo-dock .pxo-step[data-st=error] b{color:#fda4af}
#pxo-dock .pxo-ico{flex:none;width:13px;height:13px;display:inline-grid;place-items:center;font-style:normal;font-size:10.5px;line-height:1}
#pxo-dock .pxo-step[data-st=running] .pxo-ico{border-radius:50%;border:1.8px solid rgba(56,242,212,.25);border-top-color:#38f2d4;animation:pxo-spin .7s linear infinite}
#pxo-dock .pxo-step[data-st=done] .pxo-ico{color:#38f2d4;font-weight:800}
#pxo-dock .pxo-step[data-st=confirm] .pxo-ico,#pxo-dock .pxo-step[data-st=error] .pxo-ico{color:#ff5238;font-weight:800}
#pxo-dock .pxo-sep{color:rgba(148,163,184,.55);font-size:11px;line-height:1;user-select:none}
@keyframes pxo-spin{to{transform:rotate(360deg)}}

/* Obsidian-glass speech bubble */
#pxo-dock .pxo-bubble{position:relative;width:max-content;max-width:min(286px,calc(100vw - 24px));padding:10px 14px 11px;border-radius:16px;
  background:rgba(11,14,26,.92);color:#eef2ff;border:1px solid rgba(56,242,212,.22);
  -webkit-backdrop-filter:blur(18px) saturate(1.4);backdrop-filter:blur(18px) saturate(1.4);
  box-shadow:0 14px 36px rgba(4,7,20,.46),inset 0 1px 0 rgba(255,255,255,.09);pointer-events:none;
  opacity:0;transform:translateY(6px) scale(.97);transition:opacity .26s,transform .26s,border-color .3s;transform-origin:var(--tx,100%) 24px}
#pxo-dock[data-state=talking] .pxo-bubble{border-color:rgba(155,123,255,.4)}
#pxo-dock[data-state=thinking] .pxo-bubble{border-color:rgba(255,200,61,.35)}
#pxo-dock .pxo-bubble.show{opacity:1;transform:none}
#pxo-dock .pxo-bubble::after{content:"";position:absolute;top:20px;width:11px;height:11px;background:rgba(11,14,26,.94);border-radius:2px;
  border-top:1px solid rgba(56,242,212,.22);border-right:1px solid rgba(56,242,212,.22);transform:rotate(45deg)}
#pxo-dock[data-state=talking] .pxo-bubble::after{border-color:rgba(155,123,255,.4)}
#pxo-dock[data-state=thinking] .pxo-bubble::after{border-color:rgba(255,200,61,.35)}
#pxo-dock[data-side=left] .pxo-bubble{--tx:100%}
#pxo-dock[data-side=left] .pxo-bubble::after{right:-6px}
#pxo-dock[data-side=right] .pxo-bubble{--tx:0%}
#pxo-dock[data-side=right] .pxo-bubble::after{left:-6px;transform:rotate(225deg)}
#pxo-dock[data-side=top] .pxo-bubble{--tx:50%}
#pxo-dock[data-side=top] .pxo-bubble::after{top:auto;bottom:-6px;left:50%;margin-left:-5.5px;transform:rotate(135deg)}
#pxo-dock .pxo-cap{max-height:122px;overflow:hidden;font-size:13.5px;line-height:1.45;overflow-wrap:anywhere;color:#eef2ff}
#pxo-dock .pxo-cap .you{display:block;margin-bottom:3px;font-size:11.5px;font-weight:600;color:#7ee8d8;font-style:italic}
#pxo-dock .pxo-act{margin-top:6px;font-size:11.5px;font-weight:600;color:#ffc83d;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#pxo-dock .pxo-act:empty{display:none}

/* Context-aware Quick-Decree chips */
#pxo-dock .pxo-chips{display:none;flex-wrap:wrap;align-items:center;gap:5px;max-width:100%;pointer-events:auto;animation:pxo-chip-in .22s ease}
#pxo-dock .pxo-chips.on{display:flex}
#pxo-dock[data-side=left] .pxo-chips{justify-content:flex-end}
#pxo-dock[data-side=right] .pxo-chips{justify-content:flex-start}
#pxo-dock[data-side=top] .pxo-chips{justify-content:center;order:-1}
#pxo-dock[data-side=top] .pxo-feed{order:-2}
#pxo-dock .pxo-chip{all:unset;cursor:pointer;display:inline-flex;align-items:center;gap:5px;padding:5px 10px;border-radius:99px;
  background:rgba(12,15,28,.88);color:#dbeafe;border:1px solid rgba(56,242,212,.26);
  -webkit-backdrop-filter:blur(14px);backdrop-filter:blur(14px);
  font-size:11.5px;font-weight:600;line-height:1.2;white-space:nowrap;max-width:210px;overflow:hidden;text-overflow:ellipsis;
  box-shadow:0 6px 18px rgba(4,7,20,.36);transition:transform .14s ease,border-color .18s ease,background .18s ease,color .18s ease}
#pxo-dock .pxo-chip::before{content:"✦";font-size:10px;color:#38f2d4;flex:none}
#pxo-dock .pxo-chip:hover{transform:translateY(-1px);background:rgba(20,26,48,.96);border-color:rgba(56,242,212,.68);color:#fff;box-shadow:0 8px 22px rgba(56,242,212,.2)}
#pxo-dock .pxo-chip:focus-visible{outline:2px solid #38f2d4;outline-offset:1px}
#pxo-dock .pxo-chips-x{all:unset;cursor:pointer;width:22px;height:22px;border-radius:50%;display:grid;place-items:center;
  background:rgba(12,15,28,.78);color:#94a3b8;border:1px solid rgba(255,255,255,.12);font-size:13px;line-height:1;transition:background .15s,color .15s}
#pxo-dock .pxo-chips-x:hover{background:rgba(255,255,255,.14);color:#fff}
@keyframes pxo-chip-in{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}

/* Start state: luminous futuristic border-shimmer launcher pill */
#pxo-dock .pxo-start{position:absolute;top:9%;display:flex;flex-direction:column;gap:6px;z-index:4;pointer-events:none}
#pxo-dock[data-side=left] .pxo-start{right:calc(100% - 26px);align-items:flex-end}
#pxo-dock[data-side=right] .pxo-start{left:calc(100% - 26px);align-items:flex-start}
#pxo-dock[data-side=top] .pxo-start{bottom:calc(100% - 6px);top:auto;left:50%;transform:translateX(-50%);align-items:center}
#pxo-dock .pxo-start button{all:unset;cursor:pointer;pointer-events:auto;position:relative;display:flex;align-items:center;gap:11px;padding:9px 20px 9px 9px;border-radius:99px;white-space:nowrap;
  border:1.5px solid transparent;
  background:linear-gradient(135deg,rgba(14,17,34,.95),rgba(30,22,70,.95)) padding-box,
             linear-gradient(120deg,#38f2d4,#8b6cff,#ffc83d,#38f2d4) border-box;
  background-size:100% 100%,240% 240%;
  color:#fff;box-shadow:0 14px 36px rgba(14,12,48,.52),0 0 24px -4px rgba(56,242,212,.38),inset 0 1px 0 rgba(255,255,255,.18);
  transition:transform .18s,box-shadow .18s;animation:pxo-shimmer 4s linear infinite,pxo-nudge 3.6s ease-in-out infinite}
#pxo-dock .pxo-start button:hover{transform:translateY(-2px) scale(1.03);box-shadow:0 18px 42px rgba(14,12,48,.62),0 0 30px rgba(56,242,212,.52),inset 0 1px 0 rgba(255,255,255,.26)}
#pxo-dock .pxo-start button:focus-visible{outline:3px solid #38f2d4;outline-offset:2px}
#pxo-dock .pxo-start button::before{content:"";position:absolute;inset:-2px;border-radius:inherit;box-shadow:0 0 0 0 rgba(56,242,212,.48);animation:pxo-ripple 2.6s ease-out infinite;pointer-events:none}
#pxo-dock .pxo-start em{all:unset;flex:none;width:38px;height:38px;border-radius:50%;
  background:radial-gradient(circle at 30% 30%,rgba(56,242,212,.42),rgba(139,108,255,.55));
  border:1px solid rgba(56,242,212,.48);box-shadow:0 0 14px rgba(56,242,212,.35);display:grid;place-items:center}
#pxo-dock .pxo-start svg{width:19px;height:19px;fill:none;stroke:#fff;stroke-width:1.95;stroke-linecap:round;stroke-linejoin:round}
#pxo-dock .pxo-start span{display:flex;flex-direction:column;gap:1px;text-align:left}
#pxo-dock .pxo-start b{font-weight:700;font-size:15px;letter-spacing:.005em;color:#fff}
#pxo-dock .pxo-start small{font-size:11.5px;font-weight:500;color:#bae6fd;opacity:.92}
@keyframes pxo-shimmer{0%{background-position:0 0,0% 50%}100%{background-position:0 0,240% 50%}}
@keyframes pxo-ripple{0%{box-shadow:0 0 0 0 rgba(56,242,212,.46)}70%,100%{box-shadow:0 0 0 15px rgba(56,242,212,0)}}
@keyframes pxo-nudge{0%,88%,100%{transform:none}93%{transform:translateY(-3px)}}
#pxo-dock.pre:not(.typing) .pxo-pill{display:none}
#pxo-dock .pxo-tap{all:unset;cursor:pointer;pointer-events:auto;position:absolute;left:50%;bottom:64px;transform:translateX(-50%);padding:8px 16px;border-radius:99px;white-space:nowrap;
  background:linear-gradient(135deg,#4f46e5,#8b5cf6);border:1px solid rgba(56,242,212,.45);color:#fff;font-weight:650;font-size:13px;box-shadow:0 10px 26px rgba(14,12,48,.5);z-index:4}

/* Avatar boot state chips (kept clear of .pxo-typed when typing; error cards never rendered) */
#pxo-dock .pxo-load{position:absolute;left:50%;bottom:62px;transform:translateX(-50%);width:max-content;max-width:calc(var(--dw) - 8px);padding:7px 12px 8px;border-radius:14px;font-size:11.5px;font-weight:600;pointer-events:none;z-index:4;
  -webkit-backdrop-filter:blur(14px);backdrop-filter:blur(14px);background:rgba(11,14,26,.86);color:#e2e8f0;border:1px solid rgba(56,242,212,.22)}
#pxo-dock .pxo-load b{display:block;height:3px;margin-top:6px;border-radius:3px;background:rgba(255,255,255,.16);overflow:hidden}
#pxo-dock .pxo-load b i{display:block;height:100%;width:0;background:linear-gradient(90deg,#38f2d4,#8b6cff);transition:width .3s}
#pxo-dock.pre .pxo-load{bottom:14px}
#pxo-dock.typing .pxo-load,#pxo-dock.typing .pxo-tap{bottom:112px}

/* Compact Dictator Core Orb (used when no 3D avatar is configured or Perxona is unavailable) */
#pxo-dock .pxo-orb{display:none}
#pxo-dock.no-avatar .pxo-glow,#pxo-dock.no-avatar .pxo-stage,#pxo-dock.no-avatar .pxo-load{display:none}
#pxo-dock.no-avatar .pxo-aura{bottom:2px;width:190px;height:22px}
#pxo-dock.no-avatar .pxo-orb{display:grid;place-items:center;position:absolute;left:50%;bottom:56px;width:54px;height:54px;transform:translateX(-50%);pointer-events:none;z-index:2;transition:bottom .22s ease,right .22s ease,transform .18s ease}
#pxo-dock.no-avatar.typing .pxo-orb{bottom:108px}
#pxo-dock.no-avatar .pxo-orb-ring{position:absolute;inset:0;border-radius:50%;border:1.5px solid rgba(56,242,212,.25);border-top-color:#38f2d4;border-right-color:rgba(139,108,255,.78);box-shadow:0 0 14px rgba(56,242,212,.24);animation:pxo-spin 5.5s linear infinite}
#pxo-dock.no-avatar .pxo-orb-ring2{position:absolute;inset:6px;border-radius:50%;border:1px dashed rgba(139,108,255,.45);animation:pxo-spin-rev 8.5s linear infinite}
#pxo-dock.no-avatar .pxo-orb-core{width:30px;height:30px;border-radius:50%;
  background:radial-gradient(circle at 32% 28%,rgba(255,255,255,.78),rgba(56,242,212,.62) 38%,rgba(19,22,48,.96) 88%);
  box-shadow:0 0 18px rgba(56,242,212,.5),inset 0 0 9px rgba(56,242,212,.65);
  transform:scale(calc(1 + var(--lvl)*.18));transition:background .3s,box-shadow .3s,transform .09s}
#pxo-dock.no-avatar[data-state=listening] .pxo-orb-core{box-shadow:0 0 24px rgba(56,242,212,.78),inset 0 0 11px rgba(56,242,212,.8)}
#pxo-dock.no-avatar[data-state=thinking] .pxo-orb-ring{border-top-color:#ffc83d;border-right-color:rgba(255,200,61,.55);animation-duration:1.4s}
#pxo-dock.no-avatar[data-state=thinking] .pxo-orb-core{background:radial-gradient(circle at 32% 28%,rgba(255,255,255,.75),rgba(255,200,61,.68) 40%,rgba(36,24,14,.96) 88%);box-shadow:0 0 22px rgba(255,200,61,.65),inset 0 0 10px rgba(255,200,61,.7)}
#pxo-dock.no-avatar[data-state=talking] .pxo-orb-ring{border-top-color:#a78bfa;border-right-color:#38f2d4;animation-duration:2.2s}
#pxo-dock.no-avatar[data-state=talking] .pxo-orb-core{background:radial-gradient(circle at 32% 28%,rgba(255,255,255,.8),rgba(167,139,250,.72) 40%,rgba(28,18,58,.96) 88%);box-shadow:0 0 26px rgba(155,123,255,.78),inset 0 0 11px rgba(167,139,250,.8)}
@keyframes pxo-spin-rev{to{transform:rotate(-360deg)}}

#pxo-dock.no-avatar .pxo-hit{left:50%;right:auto;top:auto;bottom:49px;width:68px;height:68px;transform:translateX(-50%);border-radius:50%}
#pxo-dock.no-avatar.typing .pxo-hit{bottom:101px}
#pxo-dock.no-avatar.pre .pxo-orb{left:auto;right:8px;bottom:8px;transform:none}
#pxo-dock.no-avatar.pre .pxo-hit{left:auto;right:1px;bottom:1px;transform:none}
#pxo-dock.no-avatar.pre .pxo-aura{left:auto;right:2px;width:72px;transform:none}
#pxo-dock.no-avatar.pre .pxo-start{top:auto;bottom:10px;right:74px;left:auto;align-items:flex-end}
#pxo-dock.no-avatar.pre.mobile .pxo-orb{left:50%;right:auto;bottom:6px;transform:translateX(-50%)}
#pxo-dock.no-avatar.pre.mobile .pxo-hit{left:50%;right:auto;bottom:0;transform:translateX(-50%)}
#pxo-dock.no-avatar.pre.mobile .pxo-aura{left:50%;right:auto;transform:translateX(-50%)}
#pxo-dock.no-avatar.pre.mobile .pxo-start{bottom:72px;left:50%;right:auto;transform:translateX(-50%);align-items:center}
#pxo-dock.no-avatar[data-side=left] .pxo-cluster,#pxo-dock.no-avatar[data-side=right] .pxo-cluster{top:auto;bottom:8px}
#pxo-dock.no-avatar.min .pxo-orb{left:50%;top:50%;bottom:auto;right:auto;transform:translate(-50%,-50%) scale(1.22)}
#pxo-dock.no-avatar.min .pxo-hit{left:0;right:0;top:0;bottom:0;width:auto;height:auto;transform:none}

/* Minimized: a round head-and-shoulders orb in the corner */
#pxo-dock.min .pxo-pill,#pxo-dock.min .pxo-cluster,#pxo-dock.min .pxo-start,#pxo-dock.min .pxo-load,#pxo-dock.min .pxo-tap,#pxo-dock.min .pxo-shadow,#pxo-dock.min .pxo-aura{display:none}
#pxo-dock.min::before{content:"";position:absolute;inset:0;border-radius:50%;background:radial-gradient(120% 120% at 30% 15%,#4c38c7,#101428 75%);box-shadow:0 12px 30px rgba(4,7,20,.5),inset 0 0 0 1.5px rgba(56,242,212,.32)}
#pxo-dock.min .pxo-glow{left:calc(var(--dw)/2);top:calc(var(--dh)/2 - var(--sh)*.45);margin-left:calc(var(--sw)/-2);transform:scale(.4);transform-origin:50% 45%;clip-path:circle(114px at 50% 45%)}
#pxo-dock.min .pxo-stage{-webkit-mask-image:none;mask-image:none;clip-path:none}
#pxo-dock.min .pxo-hit{left:0;right:0;top:0;bottom:0;border-radius:50%;cursor:pointer}
#pxo-dock.min[data-state=listening]::before{box-shadow:0 12px 30px rgba(4,7,20,.5),0 0 0 3px rgba(56,242,212,.85),0 0 18px rgba(56,242,212,.4)}
#pxo-dock.min[data-state=talking]::before{box-shadow:0 12px 30px rgba(4,7,20,.5),0 0 0 3px rgba(155,123,255,.92),0 0 18px rgba(155,123,255,.45)}
#pxo-dock.min[data-state=thinking]::before{box-shadow:0 12px 30px rgba(4,7,20,.5),0 0 0 3px rgba(255,200,61,.88),0 0 18px rgba(255,200,61,.4)}
#pxo-dock.min .pxo-actor{overflow:visible}

#pxo-dock.mobile .pxo-status span{display:none}
#pxo-dock.mobile .pxo-status{min-width:0}
@media (prefers-reduced-motion:reduce){
  #pxo-dock .pxo-start button,#pxo-dock .pxo-start button::before,#pxo-dock .pxo-mic::after,#pxo-dock .pxo-glow,#pxo-dock .pxo-stage,#pxo-dock .pxo-aura,#pxo-dock .pxo-wave i,#pxo-dock .pxo-step[data-st=running] .pxo-ico,#pxo-dock .pxo-chips,#pxo-dock .pxo-orb-ring,#pxo-dock .pxo-orb-ring2{animation:none!important}
  #pxo-dock *{transition-duration:.01s!important}
}
`;

const ICON = {
  mic: '<svg viewBox="0 0 24 24"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/></svg>',
  kbd: '<svg viewBox="0 0 24 24"><rect x="3" y="6" width="18" height="12" rx="3"/><path d="M7 10h.01M11 10h.01M15 10h.01M7.5 14h9"/></svg>',
  min: '<svg viewBox="0 0 24 24"><path d="M6 12h12"/></svg>',
  end: '<svg viewBox="0 0 24 24"><path d="M7 7l10 10M17 7L7 17"/></svg>',
};

type ToolPhase = 'start' | 'done' | 'error' | 'confirm';
type ToolDetail = { id?: string; phase?: ToolPhase; tool?: string; name?: string; summary?: string };
type FeedEntry = { id: string; tool: string; summary: string; status: 'running' | 'done' | 'error' | 'confirm' };

const VISIBLE_FEED_TOOLS = new Set(['find', 'go_to', 'act', 'read', 'run_recipe', 'do_steps']);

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
      <div class="pxo-aura"></div>
      <div class="pxo-glow"><div class="pxo-stage"></div></div>
      <div class="pxo-orb" aria-hidden="true"><i class="pxo-orb-ring"></i><i class="pxo-orb-ring2"></i><span class="pxo-orb-core"></span></div>
      <div class="pxo-hit" title="Drag to move me · double-click to send me home"></div>
      <div class="pxo-pill" role="toolbar" aria-label="Assistant controls">
        <span class="pxo-status" role="status"><i></i><span>Offline</span></span>
        <span class="pxo-wave" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></span>
        <button class="pxo-mic" title="Toggle microphone" aria-label="Toggle microphone">${ICON.mic}</button>
        <button class="pxo-kbd" title="Type instead (Ctrl+K)" aria-label="Type a command">${ICON.kbd}</button>
        <button class="pxo-min" title="Minimize" aria-label="Minimize assistant">${ICON.min}</button>
        <button class="pxo-end" title="End the session" aria-label="End assistant session">${ICON.end}</button>
        <input class="pxo-typed" placeholder="Type a command… (Ctrl+K)" aria-label="Type a command">
      </div>
    </div>
    <div class="pxo-cluster">
      <div class="pxo-feed" aria-live="polite" aria-label="Agent actions"></div>
      <div class="pxo-bubble" role="log" aria-live="polite"><div class="pxo-cap">Ask me to find anything or change a setting.</div><div class="pxo-act"></div></div>
      <div class="pxo-chips" aria-label="Quick commands"></div>
    </div>
    <div class="pxo-start"><button><em>${ICON.mic}</em><span><b>Talk to this site</b><small>Ask me anything, I can click for you</small></span></button></div>`;
  document.body.append(dock);

  const $ = <T extends HTMLElement>(s: string) => dock.querySelector(s) as T;
  const stage = $<HTMLDivElement>('.pxo-stage');
  const actor = $<HTMLDivElement>('.pxo-actor');
  const bubble = $<HTMLDivElement>('.pxo-bubble');
  const cap = $<HTMLDivElement>('.pxo-cap');
  const actEl = $<HTMLDivElement>('.pxo-act');
  const feedEl = $<HTMLDivElement>('.pxo-feed');
  const chipsEl = $<HTMLDivElement>('.pxo-chips');
  const pill = $<HTMLSpanElement>('.pxo-status span');
  const mic = $<HTMLButtonElement>('.pxo-mic');
  const input = $<HTMLInputElement>('.pxo-typed');
  const startOverlay = $<HTMLDivElement>('.pxo-start');
  const endBtn = $<HTMLButtonElement>('.pxo-end');
  let loadEl: HTMLDivElement | null = null;

  // --- quick-decree chips ----------------------------------------------------------------------------------
  let suggestions: string[] = [];
  let onSuggestionPick: ((cmd: string) => void) | null = null;
  let idleChipsArmed = false;
  let idleChipsTimer = 0;
  let typingChipsDismissed = false;

  function renderChips() {
    chipsEl.innerHTML = '';
    for (const cmd of suggestions.slice(0, 4)) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'pxo-chip';
      b.textContent = cmd;
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        idleChipsArmed = false;
        clearTimeout(idleChipsTimer);
        dock.classList.remove('typing');
        input.blur();
        syncChips();
        onSuggestionPick?.(cmd);
      });
      chipsEl.append(b);
    }
    if (suggestions.length) {
      const x = document.createElement('button');
      x.type = 'button';
      x.className = 'pxo-chips-x';
      x.textContent = '×';
      x.title = 'Dismiss suggestions';
      x.setAttribute('aria-label', 'Dismiss suggestions');
      x.addEventListener('click', (e) => {
        e.stopPropagation();
        idleChipsArmed = false;
        typingChipsDismissed = true;
        clearTimeout(idleChipsTimer);
        syncChips();
      });
      chipsEl.append(x);
    }
  }

  function syncChips() {
    const active = !dock.classList.contains('pre') && !dock.classList.contains('min') && suggestions.length > 0;
    const typingOn = dock.classList.contains('typing') && !typingChipsDismissed;
    const st = dock.dataset.state;
    const idleOn = idleChipsArmed && (st === 'idle' || st === 'listening');
    const show = active && (typingOn || idleOn);
    chipsEl.classList.toggle('on', show);
  }

  // --- live tool execution feed ---------------------------------------------------------------------------
  const feedItems = new Map<string, FeedEntry>();
  let feedOrder: string[] = [];
  let feedCollapseTimer = 0;

  function renderFeed() {
    feedEl.innerHTML = '';
    const entries = feedOrder.map((id) => feedItems.get(id)!).filter(Boolean).slice(-4);
    entries.forEach((entry, idx) => {
      if (idx > 0) {
        const sep = document.createElement('span');
        sep.className = 'pxo-sep';
        sep.setAttribute('aria-hidden', 'true');
        sep.textContent = '→';
        feedEl.append(sep);
      }
      const item = document.createElement('span');
      item.className = 'pxo-step';
      item.dataset.st = entry.status;
      const ico = document.createElement('i');
      ico.className = 'pxo-ico';
      ico.setAttribute('aria-hidden', 'true');
      ico.textContent = entry.status === 'done' ? '✓' : entry.status === 'error' || entry.status === 'confirm' ? '⚠' : '';
      const lbl = document.createElement('b');
      lbl.textContent = entry.summary;
      item.append(ico, lbl);
      feedEl.append(item);
    });
  }

  function clearFeed() {
    clearTimeout(feedCollapseTimer);
    feedCollapseTimer = 0;
    feedItems.clear();
    feedOrder = [];
    feedEl.classList.remove('on');
    feedEl.innerHTML = '';
  }

  function onToolEvent(ev: Event) {
    const d = (ev as CustomEvent<ToolDetail>).detail;
    if (!d) return;
    const tool = d.tool || d.name || '';
    const phase = d.phase;
    if (!tool || !phase) return;
    if (!VISIBLE_FEED_TOOLS.has(tool) && phase !== 'error') return;

    // If previous turn finished and had collapsed, clear old entries when a new tool starts.
    if (phase === 'start' && !feedEl.classList.contains('on')) {
      feedItems.clear();
      feedOrder = [];
    }

    const id = d.id || `${tool}-${feedOrder.length}`;
    const existing = feedItems.get(id);
    const status: FeedEntry['status'] = phase === 'start' ? 'running' : phase;
    const summary = d.summary || existing?.summary || tool;

    if (!existing) feedOrder.push(id);
    feedItems.set(id, { id, tool, summary, status });
    if (feedOrder.length > 6) {
      const drop = feedOrder.shift()!;
      feedItems.delete(drop);
    }

    renderFeed();
    clearTimeout(feedCollapseTimer);
    feedEl.classList.add('on');
    showBubble();

    const anyRunning = [...feedItems.values()].some((x) => x.status === 'running' || x.status === 'confirm');
    if (!anyRunning) {
      feedCollapseTimer = window.setTimeout(() => {
        feedEl.classList.remove('on');
      }, 3600);
    }
  }
  window.addEventListener('pxo:tool', onToolEvent);

  // The start overlay is removed by index.ts on start / resume: that is what leaves the "pre" state.
  const origRemove = startOverlay.remove.bind(startOverlay);
  startOverlay.remove = () => { origRemove(); dock.classList.remove('pre'); showBubble(); syncChips(); };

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

  const setMin = (v: boolean) => { motion.setMinimized(v); if (!v) showBubble(); syncChips(); };
  $('.pxo-min').addEventListener('click', (e) => { e.stopPropagation(); setMin(true); });
  const kbd = () => {
    const open = dock.classList.toggle('typing');
    if (open) {
      typingChipsDismissed = false;
      input.focus();
    }
    syncChips();
  };
  $('.pxo-kbd').addEventListener('click', (e) => { e.stopPropagation(); kbd(); });

  addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.altKey || e.shiftKey) return;
    if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'k') return;
    const t = (e.composedPath?.()[0] ?? e.target) as Element | null;
    if (t && t !== input) {
      const editable = t.closest?.('input, textarea, select, [contenteditable]');
      if (editable && editable !== input) return;
    }
    e.preventDefault();
    if (motion.minimized) setMin(false);
    kbd();
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      dock.classList.remove('typing');
      input.blur();
      syncChips();
    }
  });

  // --- mic / voice level: speech activity bumps it, then decays smoothly ------------------------------------------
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
    showStart() {
      if (!startOverlay.isConnected) dock.append(startOverlay);
      dock.classList.add('pre');
      dock.classList.remove('typing');
      idleChipsArmed = false;
      clearTimeout(idleChipsTimer);
      clearFeed();
      syncChips();
      motion.home();
    },
    /** "Tap to continue" pill (audio / mic need a gesture after a page reload). `onTap` runs inside the click. */
    showTap(onTap: () => void) {
      if (dock.querySelector('.pxo-tap')) return;
      const b = document.createElement('button');
      b.className = 'pxo-tap'; b.textContent = 'Tap to continue';
      b.addEventListener('click', (e) => { e.stopPropagation(); b.remove(); onTap(); });
      dock.append(b);
    },
    /** Avatar boot state: loading percent, ready (clears the overlay), or unavailable (switches seamlessly to compact orb). */
    avatar(a: { phase: string; pct?: number; reason?: string }) {
      if (a.phase === 'loading') {
        if (dock.classList.contains('no-avatar')) return;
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
          motion.setCompact(true);
        } else if (a.phase === 'ready') {
          motion.setCompact(false);
        }
      }
    },
    setNoAvatar(v: boolean) {
      if (v) { loadEl?.remove(); loadEl = null; }
      motion.setCompact(v);
    },
    hideTap() { dock.querySelector('.pxo-tap')?.remove(); },
    setState(s: string) {
      dock.dataset.state = s; pill.textContent = LABEL[s] ?? s;
      speaking = s === 'talking' || s === 'thinking';
      if (speaking) showBubble();
      motion.setActivity(s);
      syncChips();
    },
    caption(text: string, you?: string) {
      cap.innerHTML = '';
      if (you) { const y = document.createElement('span'); y.className = 'you'; y.textContent = `You: ${you}`; cap.append(y); }
      cap.append(document.createTextNode(text));
      showBubble();
    },
    activity(t: string) { actEl.textContent = t; if (t) showBubble(); },
    setMic(on: boolean) { mic.classList.toggle('on', on); },
    /** 0..1 audio/speech activity: drives the mic halo and 5-bar waveform. */
    setLevel(v: number) { lvl = Math.max(lvl, Math.min(1, v)); dock.style.setProperty('--lvl', lvl.toFixed(2)); if (!lvlRaf) lvlRaf = requestAnimationFrame(decay); },
    showTyping() { dock.classList.add('typing'); typingChipsDismissed = false; syncChips(); },
    /** Set context-aware quick-decree command chips and click handler. */
    setSuggestions(cmds: string[], onPick: (cmd: string) => void) {
      suggestions = cmds.filter(Boolean).slice(0, 4);
      onSuggestionPick = onPick;
      renderChips();
      syncChips();
    },
    /** Briefly surface quick-decree chips when idle right after connecting. */
    armIdleChips() {
      idleChipsArmed = true;
      clearTimeout(idleChipsTimer);
      idleChipsTimer = window.setTimeout(() => { idleChipsArmed = false; syncChips(); }, 18_000);
      syncChips();
    },
    disarmIdleChips() {
      idleChipsArmed = false;
      clearTimeout(idleChipsTimer);
      syncChips();
    },
    resetFeed: clearFeed,
  };
}
