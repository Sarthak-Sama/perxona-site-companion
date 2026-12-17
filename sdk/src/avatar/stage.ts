// Avatar stage: where the floating avatar stands and how it moves around the page.
//
// The dock (#pxo-dock) is a fixed-position container that is moved with transforms only; <sv-presenter> is never re-parented, so
// WebGL is not re-initialised. Motion is an rAF spring with a hop and a lean into the direction of travel; the camera yaw turns
// the avatar toward where it is going (and toward the element it is pointing at once it arrives).
//
// Inputs: the `pxo:focus` window event (spotlight highlighted an element: act / do_steps / read / find), ui state changes
// (talking / thinking keep it in place), pointer drag on the body, double-click (home), resize / scroll, minimize.
import * as presenter from '../voice/presenter';

type R = { l: number; t: number; r: number; b: number };
export type Side = 'left' | 'right' | 'top';
export type Stage = ReturnType<typeof createStage>;
export type FocusDetail = { el: Element; rect: R; keep: R[] };

const HOME_KEY = `pxo-home:${location.origin}`;
const MARGIN = 10;
const IDLE_MS = 6000;
const DEFAULT_HOME = { r: 14, b: 0 };
const MIN_SIZE = 92;
const YAW_MAX = 24; // degrees

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const area = (a: R) => Math.max(0, a.r - a.l) * Math.max(0, a.b - a.t);
const inter = (a: R, b: R) => area({ l: Math.max(a.l, b.l), t: Math.max(a.t, b.t), r: Math.min(a.r, b.r), b: Math.min(a.b, b.b) });
const pad = (a: R, p: number): R => ({ l: a.l - p, t: a.t - p, r: a.r + p, b: a.b + p });

function loadHome(): { r: number; b: number } | null {
  try {
    const j = JSON.parse(localStorage.getItem(HOME_KEY) || 'null');
    if (j && isFinite(j.r) && isFinite(j.b)) return { r: j.r, b: j.b };
  } catch {}
  return null;
}
function saveHome(h: { r: number; b: number } | null) {
  try { if (h) localStorage.setItem(HOME_KEY, JSON.stringify(h)); else localStorage.removeItem(HOME_KEY); } catch {}
}

type Els = { dock: HTMLElement; actor: HTMLElement; hit: HTMLElement; bubble: HTMLElement; onSide?: (s: Side) => void; onArrive?: (rect: R) => void };

export function createStage(els: Els) {
  const { dock, actor, hit, bubble } = els;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const mobileMQ = matchMedia('(max-width: 519px)');

  // --- geometry ------------------------------------------------------------------------------------------------
  let sw = 232, sh = 300; // full stage (canvas) size
  let dw = sw, dh = sh;   // dock size (the stage, compact orb dock, or round minimized bubble)
  let minimized = false;
  let compact = false;
  const savedHome = loadHome();
  let hasCustomHome = !!savedHome;
  let homeOff = savedHome ?? { ...DEFAULT_HOME };
  const mobile = () => mobileMQ.matches;

  function measure() {
    const s = mobile() ? 0.76 : innerHeight < 560 ? 0.8 : 1;
    sw = Math.round(232 * s); sh = Math.round(300 * s);
    if (minimized) { dw = MIN_SIZE; dh = MIN_SIZE; }
    else if (compact) { dw = mobile() ? 228 : 252; dh = 122; }
    else { dw = sw; dh = sh; }
    dock.style.setProperty('--sw', `${sw}px`); dock.style.setProperty('--sh', `${sh}px`);
    dock.style.setProperty('--dw', `${dw}px`); dock.style.setProperty('--dh', `${dh}px`);
    dock.classList.toggle('mobile', mobile());
  }
  const maxX = () => Math.max(MARGIN, innerWidth - dw - MARGIN);
  const maxY = () => Math.max(MARGIN, innerHeight - dh - MARGIN);

  function homePos() {
    if (minimized) return { x: innerWidth - dw - 16, y: innerHeight - dh - 16 };
    if (compact) {
      if (mobile()) return { x: Math.round((innerWidth - dw) / 2), y: innerHeight - dh - 14 };
      const r = hasCustomHome ? homeOff.r : 18;
      const b = hasCustomHome ? homeOff.b : 18;
      return { x: clamp(innerWidth - dw - r, 8, innerWidth - dw - 8), y: clamp(innerHeight - dh - b, 8, innerHeight - dh - 8) };
    }
    if (mobile()) return { x: Math.round((innerWidth - dw) / 2), y: innerHeight - dh };
    return { x: clamp(innerWidth - dw - homeOff.r, 4, innerWidth - dw + 4), y: clamp(innerHeight - dh - homeOff.b, 0, innerHeight - dh) };
  }

  // --- spring --------------------------------------------------------------------------------------------------
  let x = 0, y = 0, vx = 0, vy = 0;
  let tx = 0, ty = 0;
  let K = 150, C = 2 * Math.sqrt(150) * 0.78; // ~550 ms settle, slight overshoot
  let raf = 0, last = 0, phase = 0;
  let yaw = 0, yawGoal = 0, yawApplied = 999, lastCam = 0;
  let faceSign = 0; // -1/+1: look toward the element it just pointed at; 0: forward
  let dragging = false;
  let away = false; // not at home
  let hop = 0;
  let yawBias = 0, biasTimer = 0; // transient look-around sway (persona idle life)
  let arrivePending = false; let arriveRect: R | null = null;

  function apply() {
    dock.style.transform = `translate3d(${x.toFixed(2)}px,${y.toFixed(2)}px,0)`;
    const lean = clamp(vx / 95, -7, 7);
    actor.style.transform = `translate3d(0,${hop.toFixed(2)}px,0) rotate(${lean.toFixed(2)}deg)`;
    dock.style.setProperty('--lift', String(clamp(-hop / 12, 0, 1).toFixed(3)));
  }

  function tick(now: number) {
    const dt = Math.min(0.033, (now - last) / 1000 || 0.016); last = now;
    const k = dragging ? 700 : K, c = dragging ? 2 * Math.sqrt(700) * 0.9 : C;
    vx += (-k * (x - tx) - c * vx) * dt; vy += (-k * (y - ty) - c * vy) * dt;
    x += vx * dt; y += vy * dt;
    const speed = Math.hypot(vx, vy);
    phase += dt * (7 + speed / 140);
    const amp = clamp((speed - 30) / 650, 0, 1) * 11;
    hop = dragging ? -4 : -Math.abs(Math.sin(phase)) * amp;
    // Lean the camera into the direction of travel; once settled, face the thing it points at.
    const travel = clamp(vx / 55, -1, 1) * YAW_MAX;
    yawGoal = (speed > 70 ? -travel : -faceSign * 20) + yawBias; // negative yaw turns the avatar toward screen-right
    yaw += (yawGoal - yaw) * Math.min(1, dt * 7);
    const settled = Math.abs(x - tx) < 0.3 && Math.abs(y - ty) < 0.3 && speed < 3;
    if (settled) { x = tx; y = ty; vx = vy = 0; hop = 0; }
    apply();
    if (Math.abs(yaw - yawApplied) > 0.6 && now - lastCam > 33) { lastCam = now; setYaw(yaw); }
    if (settled && arrivePending && !dragging) { arrivePending = false; if (arriveRect) els.onArrive?.(arriveRect); }
    if (settled && Math.abs(yaw - yawGoal) < 0.6 && !dragging) { raf = 0; setYaw(yawGoal); dock.classList.remove('moving'); return; }
    raf = requestAnimationFrame(tick);
  }
  function kick() { if (!raf) { last = performance.now(); dock.classList.add('moving'); raf = requestAnimationFrame(tick); } }

  /** Glide to (nx, ny). Reduced motion: fade out, jump, fade in. */
  function moveTo(nx: number, ny: number, instant = false) {
    nx = clamp(nx, 0, Math.max(0, innerWidth - dw)); ny = clamp(ny, 0, Math.max(0, innerHeight - dh));
    if (instant || (reduce.matches && (Math.abs(nx - x) > 4 || Math.abs(ny - y) > 4))) {
      if (!instant) {
        actor.style.transition = 'opacity .14s'; actor.style.opacity = '0';
        setTimeout(() => { x = tx = nx; y = ty = ny; vx = vy = 0; apply(); actor.style.opacity = '1'; setTimeout(() => { actor.style.transition = ''; }, 200); }, 150);
        tx = nx; ty = ny;
        return;
      }
      x = tx = nx; y = ty = ny; vx = vy = 0; apply(); return;
    }
    tx = nx; ty = ny; kick();
  }

  // --- camera --------------------------------------------------------------------------------------------------
  const el = () => dock.querySelector('sv-presenter') as any;
  const camOk = () => presenter.ready && !!el();
  function setYaw(deg: number) {
    yawApplied = deg;
    if (!camOk() || minimized) return;
    try { el().setCameraOrbit?.({ ...ORBIT, yaw: deg }); } catch {}
  }
  const ORBIT = { target: { bone: 'neck' }, distance: 1.95, pitch: 0 }; // matches updateCameraAngle('halfbody') but can yaw
  function frame() {
    if (!camOk()) return;
    const e = el();
    try {
      if (minimized) { e.setCameraOrbit?.({ target: { bone: 'head' }, distance: 1.05, yaw: 0, pitch: 0 }); return; }
      if (typeof e.setCameraOrbit === 'function') { e.setCameraOrbit({ ...ORBIT, yaw }); yawApplied = yaw; }
      else e.updateCameraAngle?.('halfbody');
    } catch {}
  }
  presenter.onAvatar((a) => { if (a.phase === 'ready') { setTimeout(frame, 120); setTimeout(frame, 800); } }); // onReady() resets the camera right after this event

  // --- bubble side ---------------------------------------------------------------------------------------------
  let side: Side = 'left';
  function chooseSide(keep: R[], target?: R) {
    const bw = Math.min(280, innerWidth - 24), bh = (bubble.offsetHeight || 90) + 10;
    const at = (s: Side): R => compact
      ? (s === 'left' ? { l: x - bw + 20, r: x + 20, t: y + dh - 8 - bh, b: y + dh - 8 }
        : s === 'right' ? { l: x + dw - 20, r: x + dw - 20 + bw, t: y + dh - 8 - bh, b: y + dh - 8 }
          : { l: x + dw / 2 - bw / 2, r: x + dw / 2 + bw / 2, t: y - bh + 4, b: y + 4 })
      : (s === 'left' ? { l: x - bw + 26, r: x + 26, t: y + dh * 0.04, b: y + dh * 0.04 + bh }
        : s === 'right' ? { l: x + dw - 26, r: x + dw - 26 + bw, t: y + dh * 0.04, b: y + dh * 0.04 + bh }
          : { l: x + dw / 2 - bw / 2, r: x + dw / 2 + bw / 2, t: y - bh + 10, b: y + 10 });
    const fits = (s: Side) => { const r = at(s); return r.l >= 4 && r.r <= innerWidth - 4 && r.t >= 4 && r.b <= innerHeight - 4; };
    const clear = (s: Side) => !keep.some((k) => inter(at(s), k) > 0);
    const away = target && (target.l + target.r) / 2 > x + dw / 2 ? ['left', 'right', 'top'] : ['right', 'left', 'top'];
    const pref: Side[] = mobile() ? ['top', 'left', 'right'] : target ? (away as Side[]) : (x + dw / 2 > innerWidth / 2 ? ['left', 'right', 'top'] : ['right', 'left', 'top']);
    const pick = pref.find((s) => fits(s) && clear(s)) ?? pref.find((s) => fits(s)) ?? 'top';
    if (pick !== side) { side = pick; }
    els.onSide?.(side);
  }

  // --- roaming -------------------------------------------------------------------------------------------------
  let focus: { el: Element } | null = null;
  let lastActive = Date.now();
  let busy = false;
  let idleTimer = 0;
  const touch = () => { lastActive = Date.now(); armIdle(); };
  function armIdle() {
    clearTimeout(idleTimer);
    idleTimer = window.setTimeout(() => {
      if (!away || dragging) return;
      if (busy || Date.now() - lastActive < IDLE_MS - 100) { armIdle(); return; }
      goHome();
    }, IDLE_MS);
  }

  /** Where to stand for a target: beside it on the side with the most room, never over it or over its spotlight caption. */
  function pickSpot(T: R, keep: R[]) {
    const gap = 18;
    const cx = (T.l + T.r) / 2, cy = (T.t + T.b) / 2;
    const cand: { x: number; y: number; pref: number }[] = [];
    const vy = (yy: number) => clamp(yy, MARGIN, maxY());
    const vx_ = (xx: number) => clamp(xx, MARGIN, maxX());
    const roomR = innerWidth - T.r, roomL = T.l, roomB = innerHeight - T.b, roomT = T.t;
    cand.push({ x: vx_(T.r + gap), y: vy(cy - dh * 0.5), pref: -roomR });
    cand.push({ x: vx_(T.l - gap - dw), y: vy(cy - dh * 0.5), pref: -roomL });
    cand.push({ x: vx_(cx - dw / 2), y: vy(T.b + gap), pref: -roomB * 0.6 });
    cand.push({ x: vx_(cx - dw / 2), y: vy(T.t - gap - dh), pref: -roomT * 0.6 });
    // Large targets leave no side room: stand in a corner / at the bottom edge instead.
    for (const px of [MARGIN, maxX()]) for (const py of [MARGIN, maxY()]) cand.push({ x: px, y: py, pref: 60 });
    const home = homePos();
    cand.push({ x: home.x, y: home.y, pref: 80 });
    let best = cand[0], bestCost = Infinity;
    const full = dw * dh;
    for (const c of cand) {
      // The visible body: skip the transparent edges of the stage.
      const body: R = { l: c.x + dw * 0.16, r: c.x + dw * 0.84, t: c.y + dh * 0.04, b: c.y + dh };
      let ov = 0;
      for (const k of keep) ov += inter(body, k);
      const d = Math.hypot(c.x + dw / 2 - cx, c.y + dh / 2 - cy);
      const cost = (ov / full) * 5000 + d * 0.05 + c.pref * 0.03 + Math.hypot(c.x - x, c.y - y) * 0.004;
      if (cost < bestCost) { bestCost = cost; best = c; }
    }
    return best;
  }

  function place(target: Element, info: { rect: R; keep: R[] }) {
    if (minimized || mobile() || dragging) return;
    const T = info.rect;
    if (T.r <= T.l || T.b <= T.t || T.b < 0 || T.t > innerHeight || T.r < 0 || T.l > innerWidth) return; // not on screen
    const spot = pickSpot(T, info.keep.length ? info.keep : [pad(T, 10)]);
    away = true;
    const cx = (T.l + T.r) / 2;
    faceSign = cx > spot.x + dw / 2 ? 1 : -1;
    arrivePending = true; arriveRect = T;
    moveTo(spot.x, spot.y);
    chooseSide(info.keep, T);
    dock.classList.add('away');
  }

  // spotlight() emits `pxo:focus` (a new target) and `pxo:focus-end`; wait for the scroll to settle, then place.
  let settleToken = 0;
  let lastKeep: R[] = [];
  function onFocus(e: Event) {
    const d = (e as CustomEvent<FocusDetail>).detail;
    if (!d?.el) return;
    focus = { el: d.el };
    touch();
    if (minimized || mobile() || dragging) return;
    const token = ++settleToken;
    let prev = '', stable = 0, frames = 0;
    const poll = () => {
      if (token !== settleToken || !focus) return;
      const r = d.el.getBoundingClientRect();
      const key = `${Math.round(r.top)}:${Math.round(r.left)}`;
      stable = key === prev ? stable + 1 : 0; prev = key; frames++;
      if (stable >= 3 || frames > 45) { replan(); return; }
      requestAnimationFrame(poll);
    };
    requestAnimationFrame(poll);
  }
  function replan() {
    if (!focus || !focus.el.isConnected) return;
    const r = focus.el.getBoundingClientRect();
    const info = presenterInfo(focus.el, r);
    lastKeep = info.keep;
    place(focus.el, info);
  }
  /** The spotlight caption / chip also stay clear: spotlight publishes them through the event, with a fallback to the target alone. */
  let capProvider: (() => R[]) | null = null;
  function presenterInfo(elm: Element, r: DOMRect) {
    const T: R = { l: r.left, t: r.top, r: r.right, b: r.bottom };
    const keep = [pad(T, 12), ...(capProvider?.() ?? [])];
    return { rect: T, keep };
  }
  addEventListener('pxo:focus', onFocus);
  addEventListener('pxo:focus-end', () => { touch(); });
  let scrollT = 0;
  addEventListener('scroll', () => {
    if (!focus || !away) return;
    if (scrollT) return;
    scrollT = window.setTimeout(() => { scrollT = 0; if (focus && Date.now() - lastActive < IDLE_MS) replan(); }, 260);
  }, { passive: true, capture: true });

  function goHome(instant = false) {
    focus = null; settleToken++; faceSign = 0; away = false;
    dock.classList.remove('away');
    const h = homePos();
    moveTo(h.x, h.y, instant);
    chooseSide([]);
    kick();
  }

  // --- drag / double-click ---------------------------------------------------------------------------------------
  let drag: { px: number; py: number; ox: number; oy: number; moved: boolean; id: number } | null = null;
  hit.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    drag = { px: e.clientX, py: e.clientY, ox: x, oy: y, moved: false, id: e.pointerId };
    try { hit.setPointerCapture(e.pointerId); } catch {}
  });
  hit.addEventListener('pointermove', (e) => {
    if (!drag || minimized || mobile()) return;
    const dx = e.clientX - drag.px, dy = e.clientY - drag.py;
    if (!drag.moved && Math.hypot(dx, dy) < 5) return;
    if (!drag.moved) { drag.moved = true; dragging = true; dock.classList.add('dragging'); }
    tx = clamp(drag.ox + dx, 0, innerWidth - dw); ty = clamp(drag.oy + dy, 0, innerHeight - dh);
    if (reduce.matches) { x = tx; y = ty; apply(); } else kick();
    chooseSide([]);
  });
  const endDrag = (e: PointerEvent) => {
    if (!drag) return;
    const d = drag; drag = null;
    try { hit.releasePointerCapture(d.id); } catch {}
    if (d.moved) {
      dragging = false; dock.classList.remove('dragging');
      // Snap to the right / bottom edge when released close to it; remember the spot as the new home.
      let r = innerWidth - dw - tx, b = innerHeight - dh - ty;
      if (compact) {
        if (r < 28 && b < 28) { hasCustomHome = false; homeOff = { ...DEFAULT_HOME }; saveHome(null); }
        else {
          hasCustomHome = true;
          homeOff = { r: Math.round(clamp(r, 8, innerWidth - dw - 8)), b: Math.round(clamp(b, 8, innerHeight - dh - 8)) };
          saveHome(homeOff);
        }
      } else {
        if (r < 28) r = DEFAULT_HOME.r; if (b < 28) b = 0;
        hasCustomHome = true;
        homeOff = { r: Math.round(clamp(r, -4, innerWidth - dw)), b: Math.round(clamp(b, 0, innerHeight - dh)) };
        saveHome(homeOff);
      }
      focus = null; settleToken++; faceSign = 0; away = false; dock.classList.remove('away');
      const h = homePos(); moveTo(h.x, h.y); chooseSide([]);
    } else if (minimized) setMinimized(false);
    else dock.dispatchEvent(new CustomEvent('pxo:avatar-tap'));
    void e;
  };
  hit.addEventListener('pointerup', endDrag);
  hit.addEventListener('pointercancel', endDrag);
  hit.addEventListener('dblclick', () => { if (minimized) return; hasCustomHome = false; homeOff = { ...DEFAULT_HOME }; saveHome(null); goHome(); });

  // --- minimize ------------------------------------------------------------------------------------------------
  function setMinimized(v: boolean) {
    if (v === minimized) return;
    minimized = v; focus = null; settleToken++; faceSign = 0; away = false;
    dock.classList.toggle('min', v); dock.classList.remove('away');
    measure();
    const h = homePos();
    moveTo(h.x, h.y, true);
    yawApplied = 999; yaw = 0;
    frame(); setTimeout(frame, 250);
    chooseSide([]);
  }

  // --- state / lifecycle ---------------------------------------------------------------------------------------
  addEventListener('resize', () => {
    measure();
    if (away && !minimized && !mobile()) { tx = clamp(tx, 0, maxX()); ty = clamp(ty, 0, maxY()); kick(); }
    else { const h = homePos(); moveTo(h.x, h.y, true); }
    chooseSide([]);
  });

  measure();
  { const h = homePos(); x = tx = h.x; y = ty = h.y; apply(); }
  chooseSide([]);

  function setCompact(v: boolean) {
    if (v === compact) return;
    compact = v;
    dock.classList.toggle('no-avatar', v);
    measure();
    if (!away && !minimized) {
      const h = homePos();
      moveTo(h.x, h.y, true);
    } else if (!minimized && !mobile()) {
      tx = clamp(tx, 0, maxX());
      ty = clamp(ty, 0, maxY());
      kick();
    }
    chooseSide(lastKeep);
  }

  return {
    /** ui.setState: talking / thinking pin the avatar where it is. */
    setActivity(s: string) { busy = s === 'talking' || s === 'thinking'; if (busy) touch(); else if (away) touch(); },
    setMinimized,
    setCompact,
    get compact() { return compact; },
    get minimized() { return minimized; },
    home: goHome,
    /** The spotlight caption + chip rects to keep clear (provided by dom/spotlight). */
    setKeepProvider(fn: () => R[]) { capProvider = fn; },
    /** Manual focus (tests / API): glide next to an element as if the agent highlighted it. */
    focusOn(elm: Element) { onFocus(new CustomEvent('pxo:focus', { detail: { el: elm } })); },
    get pos() { return { x, y, dw, dh, tx, ty, away, side, yaw }; },
    /** Persona hooks: a hop of joy, a small nod, a short look-around sway (degrees, screen-right is negative yaw). */
    cheer(power = 0.6) { if (minimized || dragging || reduce.matches) return; vy -= 190 + 170 * power; kick(); },
    nod() { if (minimized || dragging || reduce.matches) return; vy += 120; kick(); },
    sway(deg: number) {
      if (minimized || reduce.matches) return;
      yawBias = deg; clearTimeout(biasTimer); biasTimer = window.setTimeout(() => { yawBias = 0; kick(); }, 1500); kick();
    },
    set onArrive(fn: ((rect: R) => void) | undefined) { els.onArrive = fn; },
    refreshCamera: frame,
  };
}
