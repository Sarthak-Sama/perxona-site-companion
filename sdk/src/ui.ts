// Floating avatar dock (bottom-right). Light DOM so <sv-presenter> renders normally; styles are namespaced.
const CSS_TEXT = `
#pxo-dock{position:fixed;right:20px;bottom:20px;z-index:2147483600;width:300px;font:14px/1.4 system-ui,-apple-system,"Segoe UI",sans-serif;color:#ecebff;
  background:linear-gradient(160deg,#1b1838,#0f0e22);border-radius:20px;box-shadow:0 18px 50px rgba(10,8,40,.45),0 0 0 1px rgba(255,255,255,.08);overflow:hidden;transition:width .25s,height .25s}
#pxo-dock *{box-sizing:border-box}
#pxo-dock .pxo-stage{position:relative;height:280px;background:radial-gradient(120% 90% at 50% 10%,#3a2f86 0,#15122e 70%)}
#pxo-dock sv-presenter{display:block;width:100%;height:100%}
#pxo-dock .pxo-ring{position:absolute;inset:8px;border-radius:14px;pointer-events:none;box-shadow:inset 0 0 0 2px transparent;transition:box-shadow .3s}
#pxo-dock[data-state=listening] .pxo-ring{box-shadow:inset 0 0 0 2px #39d98a}
#pxo-dock[data-state=thinking] .pxo-ring{box-shadow:inset 0 0 0 2px #ffb547;animation:pxo-pulse 1s infinite}
#pxo-dock[data-state=talking] .pxo-ring{box-shadow:inset 0 0 0 2px #8b6cff}
@keyframes pxo-pulse{50%{opacity:.4}}
#pxo-dock .pxo-pill{position:absolute;left:12px;top:12px;padding:3px 9px;border-radius:99px;background:rgba(0,0,0,.45);font-size:11px;letter-spacing:.02em;display:flex;gap:6px;align-items:center}
#pxo-dock .pxo-pill i{width:7px;height:7px;border-radius:50%;background:#888;display:inline-block}
#pxo-dock[data-state=listening] .pxo-pill i{background:#39d98a}#pxo-dock[data-state=thinking] .pxo-pill i{background:#ffb547}#pxo-dock[data-state=talking] .pxo-pill i{background:#8b6cff}
#pxo-dock .pxo-min{position:absolute;right:10px;top:10px;all:unset;cursor:pointer;width:26px;height:26px;border-radius:50%;background:rgba(0,0,0,.4);display:grid;place-items:center;font-size:14px}
#pxo-dock .pxo-start{position:absolute;inset:0;display:grid;place-items:center;background:rgba(10,8,30,.55);backdrop-filter:blur(2px)}
#pxo-dock .pxo-start button{all:unset;cursor:pointer;padding:12px 20px;border-radius:99px;background:#7c5cff;color:#fff;font-weight:600;box-shadow:0 8px 24px rgba(124,92,255,.5)}
#pxo-dock .pxo-tap{all:unset;cursor:pointer;position:absolute;left:50%;bottom:14px;transform:translateX(-50%);padding:7px 16px;border-radius:99px;background:#7c5cff;color:#fff;font-weight:600;font-size:13px;box-shadow:0 6px 20px rgba(124,92,255,.55)}
#pxo-dock .pxo-end{all:unset;cursor:pointer;margin-left:auto;padding:7px 12px;border-radius:99px;background:#2a2550;color:#d9d6ff;font-size:12px}
#pxo-dock .pxo-end:hover{background:#4a2a50}
#pxo-dock .pxo-body{padding:10px 14px 12px}
#pxo-dock .pxo-cap{min-height:40px;max-height:84px;overflow:auto;font-size:13px;color:#d9d6ff}
#pxo-dock .pxo-cap .you{color:#9a96c8;font-size:12px;display:block;margin-bottom:2px}
#pxo-dock .pxo-act{font-size:11.5px;color:#a89cff;min-height:16px;margin-top:4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#pxo-dock .pxo-row{display:flex;gap:8px;align-items:center;margin-top:8px}
#pxo-dock .pxo-mic{all:unset;cursor:pointer;width:38px;height:38px;border-radius:50%;display:grid;place-items:center;background:#2a2550;font-size:17px}
#pxo-dock .pxo-mic.on{background:#39d98a;color:#062}
#pxo-dock .pxo-row input{flex:1;min-width:0;padding:9px 11px;border-radius:10px;border:1px solid #3a3566;background:#141230;color:#fff;font:inherit;font-size:13px;outline:none}
#pxo-dock .pxo-row input:focus{border-color:#7c5cff}
#pxo-dock .pxo-typed{display:none}
#pxo-dock.typing .pxo-typed{display:block}
#pxo-dock.min{width:76px;height:76px;border-radius:50%;cursor:pointer}
#pxo-dock.min .pxo-body,#pxo-dock.min .pxo-pill,#pxo-dock.min .pxo-min,#pxo-dock.min .pxo-start{display:none}
#pxo-dock.min .pxo-stage{height:76px}
@media (max-width:520px){#pxo-dock{right:10px;bottom:10px;width:calc(100vw - 20px)}}
`;

export type Ui = ReturnType<typeof buildUi>;

export function buildUi() {
  const style = document.createElement('style');
  style.textContent = CSS_TEXT;
  document.head.append(style);
  const dock = document.createElement('div');
  dock.id = 'pxo-dock';
  dock.setAttribute('data-operator-ignore', '');
  dock.dataset.state = 'idle';
  dock.innerHTML = `
    <div class="pxo-stage"><div class="pxo-ring"></div>
      <div class="pxo-pill"><i></i><span>Offline</span></div>
      <button class="pxo-min" title="Minimize" aria-label="Minimize assistant">–</button>
      <div class="pxo-start"><button>🎙 Talk to this site</button></div>
    </div>
    <div class="pxo-body">
      <div class="pxo-cap">Ask me to find anything or change a setting.</div>
      <div class="pxo-act"></div>
      <div class="pxo-row">
        <button class="pxo-mic" title="Toggle microphone" aria-label="Toggle microphone">🎙</button>
        <button class="pxo-end" title="End the session" aria-label="End assistant session">End</button>
        <input class="pxo-typed" placeholder="Type a command… (Ctrl+K)" aria-label="Type a command">
      </div>
    </div>`;
  document.body.append(dock);
  const $ = <T extends HTMLElement>(s: string) => dock.querySelector(s) as T;
  const stage = $<HTMLDivElement>('.pxo-stage');
  const cap = $<HTMLDivElement>('.pxo-cap');
  const actEl = $<HTMLDivElement>('.pxo-act');
  const pill = $<HTMLSpanElement>('.pxo-pill span');
  const mic = $<HTMLButtonElement>('.pxo-mic');
  const input = $<HTMLInputElement>('.pxo-typed');
  const startOverlay = $<HTMLDivElement>('.pxo-start');
  const endBtn = $<HTMLButtonElement>('.pxo-end');

  $('.pxo-min').addEventListener('click', (e) => { e.stopPropagation(); dock.classList.add('min'); });
  dock.addEventListener('click', () => dock.classList.contains('min') && dock.classList.remove('min'));
  addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); dock.classList.toggle('typing'); if (dock.classList.contains('typing')) input.focus(); }
  });

  const LABEL: Record<string, string> = { idle: 'Ready', listening: 'Listening', thinking: 'Working…', talking: 'Speaking', offline: 'Offline', connecting: 'Connecting…' };
  return {
    stage, mic, input, startOverlay, endBtn,
    /** Put the "Talk to this site" overlay back (after End). */
    showStart() { if (!startOverlay.isConnected) stage.append(startOverlay); },
    /** "Tap to continue" pill (audio / mic need a gesture after a page reload). `onTap` runs inside the click. */
    showTap(onTap: () => void) {
      if (stage.querySelector('.pxo-tap')) return;
      const b = document.createElement('button');
      b.className = 'pxo-tap'; b.textContent = 'Tap to continue';
      b.addEventListener('click', (e) => { e.stopPropagation(); b.remove(); onTap(); });
      stage.append(b);
    },
    hideTap() { stage.querySelector('.pxo-tap')?.remove(); },
    setState(s: string) { dock.dataset.state = s; pill.textContent = LABEL[s] ?? s; },
    caption(text: string, you?: string) {
      cap.innerHTML = '';
      if (you) { const y = document.createElement('span'); y.className = 'you'; y.textContent = `You: ${you}`; cap.append(y); }
      cap.append(document.createTextNode(text));
    },
    activity(t: string) { actEl.textContent = t; },
    setMic(on: boolean) { mic.classList.toggle('on', on); },
    showTyping() { dock.classList.add('typing'); },
  };
}
