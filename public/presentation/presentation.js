/* Perxona presentation: navigation, progress, and the few figures that need a clock. No dependencies. */
(function () {
  'use strict';
  var NS = 'http://www.w3.org/2000/svg';
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var mqReduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  var reduce = function () { return mqReduce.matches; };

  function svg(tag, attrs, parent) {
    var e = document.createElementNS(NS, tag);
    for (var k in attrs) if (attrs[k] != null) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  }
  function txt(parent, x, y, s, attrs) {
    var a = { x: x, y: y }; for (var k in attrs) a[k] = attrs[k];
    var t = svg('text', a, parent); t.textContent = s; return t;
  }

  /* ---------- timed step loops (data-step on the figure drives CSS) ---------- */
  function stepper(el, durs, rest, onStep) {
    var i = 0, t = 0, running = false;
    function set(n) { i = n; el.setAttribute('data-step', n); if (onStep) onStep(n); }
    function go(n) { set(n); t = setTimeout(function () { go((i + 1) % durs.length); }, durs[n]); }
    return {
      start: function () { clearTimeout(t); if (reduce()) { set(rest); return; } running = true; go(0); },
      stop: function () { clearTimeout(t); running = false; },
      rest: function () { clearTimeout(t); set(rest); }
    };
  }

  var loops = {};      /* id -> {start, stop} run while that stop is the current one */
  var enters = {};     /* id -> fn when the stop first becomes visible */
  var leaves = {};

  /* ---------- 2: the maze path and click counter ---------- */
  (function maze() {
    var path = $('#mazePath'); if (!path) return;
    var pts = path.getAttribute('d').match(/-?\d+(\.\d+)?/g).map(Number), P = [];
    for (var i = 0; i < pts.length; i += 2) P.push([pts[i], pts[i + 1]]);
    var total = path.getTotalLength();
    path.style.strokeDasharray = total + 2; path.style.strokeDashoffset = total + 2;
    path.style.setProperty('--tot', total);
    var g = $('#mazeDots'), cum = 0, dots = [];
    P.forEach(function (p, i) {
      if (i) cum += Math.hypot(p[0] - P[i - 1][0], p[1] - P[i - 1][1]);
      var d = 500 + 4600 * cum / total;
      var gg = svg('g', { 'class': 'maze-dot', style: '--d:' + d }, g);
      svg('circle', { cx: p[0], cy: p[1], r: 9, style: 'fill:var(--accent);stroke:var(--surface);stroke-width:1.5' }, gg);
      txt(gg, p[0], p[1] + 3.5, String(i + 1), { 'font-size': 10, 'text-anchor': 'middle', 'font-weight': 600, style: 'fill:#fff' });
      dots.push(d);
    });
    var out = $('#count'), timers = [];
    enters.problem = function () {
      timers.forEach(clearTimeout); timers = [];
      if (reduce()) { out.textContent = P.length; return; }
      out.textContent = 0;
      dots.forEach(function (d, i) { timers.push(setTimeout(function () { out.textContent = i + 1; }, d)); });
    };
    leaves.problem = function () { timers.forEach(clearTimeout); out.textContent = 0; };
    /* the CSS transition uses 4.6 s; set it to match the real length */
    path.style.transition = 'stroke-dashoffset 4.6s linear 0.5s';
  })();
  /* .in sets offset 0 through CSS, but our inline offset wins; handle via class observer below */
  (function () {
    var sec = $('#problem'), path = $('#mazePath');
    new MutationObserver(function () {
      path.style.strokeDashoffset = sec.classList.contains('in') || reduce() ? 0 : (parseFloat(path.getTotalLength()) + 2);
    }).observe(sec, { attributes: true, attributeFilter: ['class'] });
  })();

  /* ---------- 4a: site map tree ---------- */
  (function tree() {
    var host = $('#tree'); if (!host) return;
    var X = [0, 138, 276, 414, 552], W = 108, H = 38;
    var N = [
      ['dash', 'page', 'Dashboard', 0, 60], ['set', 'page', 'Settings', 0, 170], ['bill', 'page', 'Billing', 0, 280],
      ['prof', 'tab', 'Profile', 1, 130], ['priv', 'tab', 'Privacy', 1, 210],
      ['safe', 'accordion', 'Safety', 2, 190], ['vis', 'accordion', 'Visibility', 2, 252],
      ['blk', 'dialog', 'Blocked accounts', 3, 158], ['mute', 'dialog', 'Muted words', 3, 228],
      ['kenji', 'control', 'Unblock Kenji', 4, 134, 1], ['srch', 'control', 'Search', 4, 176], ['spoil', 'control', 'Hide spoilers', 4, 226], ['add', 'control', 'Add word', 4, 268]
    ];
    var par = { prof: 'set', priv: 'set', safe: 'priv', vis: 'priv', blk: 'safe', mute: 'safe', kenji: 'blk', srch: 'blk', spoil: 'mute', add: 'mute' };
    var hl = ['set', 'priv', 'safe', 'blk', 'kenji'];
    var by = {}; N.forEach(function (n) { by[n[0]] = n; });
    ['Page', 'Tab', 'Accordion', 'Dialog', 'Control'].forEach(function (h, c) { txt(host, X[c], 14, h, { 'font-size': 12, 'class': 't3' }); });
    var gE = svg('g', {}, host), gH = svg('g', {}, host), gN = svg('g', {}, host);
    function edge(a, b, parent, cls, d) {
      var p = by[a], q = by[b], x1 = X[p[3]] + W, y1 = p[4] + 10, x2 = X[q[3]], y2 = q[4] + 10, xm = (x1 + x2) / 2;
      var e = svg('path', { d: 'M' + x1 + ' ' + y1 + 'C' + xm + ' ' + y1 + ' ' + xm + ' ' + y2 + ' ' + x2 + ' ' + y2, 'class': cls, style: '--d:' + d }, parent);
      e.style.setProperty('--len', Math.ceil(e.getTotalLength()) + 2); return e;
    }
    Object.keys(par).forEach(function (k) { var q = by[k]; edge(par[k], k, gE, 'ln dr', q[3] * 380 + 150); });
    for (var i = 1; i < hl.length; i++) edge(hl[i - 1], hl[i], gH, 'acc dr', 2600 + i * 280);
    N.forEach(function (n, idx) {
      var id = n[0], kind = n[1], label = n[2], c = n[3], cy = n[4], danger = n[5], x = X[c], y = cy - H / 2 + 10;
      var d = c * 380 + idx * 24;
      var g = svg('g', { 'class': 'pop', style: '--d:' + d }, gN);
      if (kind === 'page') svg('rect', { x: x, y: y, width: W, height: H, rx: 10, 'class': 'box' }, g);
      else if (kind === 'tab') svg('path', { d: 'M' + x + ' ' + (y + H) + 'V' + (y + 10) + 'Q' + x + ' ' + y + ' ' + (x + 10) + ' ' + y + 'H' + (x + W - 10) + 'Q' + (x + W) + ' ' + y + ' ' + (x + W) + ' ' + (y + 10) + 'V' + (y + H) + 'Z', 'class': 'box' }, g);
      else if (kind === 'accordion') { svg('rect', { x: x, y: y, width: W, height: H, rx: 6, 'class': 'box', style: 'stroke-dasharray:4 3' }, g); svg('path', { d: 'M' + (x + W - 18) + ' ' + (y + H / 2 - 2) + 'l4 4 4-4', 'class': 'ln' }, g); }
      else if (kind === 'dialog') { svg('rect', { x: x + 4, y: y + 4, width: W, height: H, rx: 8, style: 'fill:var(--line2);stroke:none' }, g); svg('rect', { x: x, y: y, width: W, height: H, rx: 8, 'class': 'box', style: 'stroke:var(--ink2)' }, g); }
      else {
        if (danger) { svg('rect', { x: x, y: y, width: W, height: H, rx: 19, 'class': 'hatch' }, g); svg('rect', { x: x + 6, y: y + 5, width: W - 12, height: H - 10, rx: 14, style: 'fill:var(--surface)' }, g); }
        else svg('rect', { x: x, y: y, width: W, height: H, rx: 19, 'class': 'box' }, g);
      }
      var two = label.indexOf(' ') > 0 && label.length > 11, ts = { 'text-anchor': 'middle', 'font-size': two ? 12 : 13.5, 'font-weight': hl.indexOf(id) >= 0 ? 600 : 500 };
      if (two) { var sp = label.indexOf(' '); txt(g, x + W / 2, y + H / 2 - 2, label.slice(0, sp), ts); txt(g, x + W / 2, y + H / 2 + 11, label.slice(sp + 1), ts); }
      else txt(g, x + W / 2, y + H / 2 + 5, label, ts);
      if (hl.indexOf(id) >= 0) {
        var ov = svg('g', { 'class': 'rv', style: '--d:' + (2500 + hl.indexOf(id) * 280) }, gN);
        svg('rect', { x: x - 2, y: y - 2, width: W + 4, height: H + 4, rx: kind === 'control' ? 21 : 10, 'class': 'acc', style: 'stroke-width:1.8' }, ov);
      }
    });
  })();

  /* ---------- 5a: the agent loop ---------- */
  var brain = (function () {
    var host = $('#brain-fig'); if (!host) return null;
    var C = 320, R = 235, PW = 190, PH = 58;
    var S = [['You speak', 'the mic'], ['Speech to text', 'in the browser'], ['DeepSeek Flash', 'via /api/agent'], ['Tool calls', 'run in the page'], ['Result', 'what the page did'], ['Reply', 'spoken as it streams']];
    var pos = function (a) { var r = a * Math.PI / 180; return [C + R * Math.sin(r), C - R * Math.cos(r)]; };
    var inside = function (p, q, m) { return Math.abs(p[0] - q[0]) < PW / 2 + m && Math.abs(p[1] - q[1]) < PH / 2 + m; };
    var cen = S.map(function (_, i) { return pos(i * 60); });
    function exitAngle(i, dir) { var a = i * 60; for (var d = 1; d < 40; d += 0.5) { if (!inside(pos(a + dir * d), cen[i], 9)) return a + dir * d; } return a + dir * 20; }
    svg('circle', { cx: C, cy: C, r: R, 'class': 'ln2', style: 'fill:none' }, host);
    var edges = [];
    for (var i = 0; i < 6; i++) {
      var a = exitAngle(i, 1), b = exitAngle((i + 1) % 6, -1) + (i === 5 ? 360 : (i + 1) * 0 + 0);
      var j = (i + 1) % 6; b = exitAngle(j, -1); if (j === 0) b += 360;
      var p1 = pos(a), p2 = pos(b);
      edges.push(svg('path', { d: 'M' + p1[0] + ' ' + p1[1] + 'A' + R + ' ' + R + ' 0 0 1 ' + p2[0] + ' ' + p2[1], 'class': 'arrow' }, host));
    }
    /* the repeat chord: Result back to DeepSeek */
    var y = cen[4][1], chord = svg('path', { d: 'M' + (cen[4][0] + PW / 2 + 6) + ' ' + y + 'H' + (cen[2][0] - PW / 2 - 8), 'class': 'arrow loopback', style: 'stroke-dasharray:5 5' }, host);
    var lt = txt(host, C, y - 14, 'not done? go again', { 'font-size': 15, 'text-anchor': 'middle', 'class': 't2 loopt', 'font-weight': 500 });
    txt(host, C, y + 22, 'up to 8 laps', { 'font-size': 13, 'text-anchor': 'middle', 'class': 't3' });
    var av = svg('g', { transform: 'translate(278,176) scale(.84)' }, host); svg('use', { href: '#av' }, av);
    txt(host, C, 306, 'the agent loop', { 'font-size': 18, 'text-anchor': 'middle', 'font-weight': 600 });
    txt(host, C, 328, 'runs in your browser', { 'font-size': 13, 'text-anchor': 'middle', 'class': 't2' });
    var nodes = S.map(function (s, i) {
      var g = svg('g', { 'class': 'node' }, host), p = cen[i];
      svg('rect', { x: p[0] - PW / 2, y: p[1] - PH / 2, width: PW, height: PH, rx: 29, 'class': 'box', style: 'stroke:var(--ink2)' }, g);
      txt(g, p[0], p[1] - 3, s[0], { 'text-anchor': 'middle', 'font-size': 20, 'font-weight': 600 });
      txt(g, p[0], p[1] + 16, s[1], { 'text-anchor': 'middle', 'font-size': 12.5, 'class': 't2 sub' });
      return g;
    });
    /* sequence: you, stt, brain, tools, result, loop back, brain, reply */
    var seq = [[0], [1], [2], [3], [4], ['c'], [2], [5]];
    function show(n) {
      var cur = seq[n][0];
      nodes.forEach(function (g, i) { g.classList.toggle('on', cur === i); });
      edges.forEach(function (e, i) { e.classList.toggle('on', typeof cur === 'number' && i === ((cur + 5) % 6) && n !== 6); });
      chord.classList.toggle('on', cur === 'c'); lt.classList.toggle('on', cur === 'c');
      if (cur === 'c') { nodes[4].classList.add('on'); nodes[2].classList.add('on'); }
    }
    var s = stepper(host, [1000, 1000, 1200, 1200, 1100, 1300, 1000, 1700], 7, show);
    return s;
  })();
  if (brain) loops.brain = brain;

  /* ---------- 6: hands (spotlight travels, page reacts) ---------- */
  (function hands() {
    var fig = $('#hands-fig'); if (!fig) return;
    var hole = $('#hHole'), ring = $('#hRing'), note = $('#hNote'), nb = $('#hNoteBox'), nt = $('#hNoteTxt');
    var T = [
      [116, 8, 88, 40, 'Opening Privacy'], [20, 114, 520, 44, 'Opening Safety'], [36, 164, 208, 48, 'Opening Muted words'],
      [378, 184, 62, 34, 'Turning on Hide spoilers'], [378, 184, 62, 34, 'Turning on Hide spoilers'], [378, 184, 62, 34, 'Hide spoilers is on']
    ];
    var cur = T[0].slice(0, 4), tgt = T[0].slice(0, 4), raf = 0, lis = $$('#handsSteps li'), map = [[0, 1], [0, 1], [0, 1], [1, 2], [2], [3]];
    function paint() {
      ['x', 'y', 'width', 'height'].forEach(function (a, i) { hole.setAttribute(a, cur[i]); ring.setAttribute(a, cur[i]); });
      var w = nt.textContent.length * 7 + 26, x = Math.max(8, Math.min(552 - w, cur[0] + cur[2] / 2 - w / 2)), y = cur[1] + cur[3] + 10;
      if (y > 360) y = cur[1] - 36;
      nb.setAttribute('x', x); nb.setAttribute('y', y); nb.setAttribute('width', w); nt.setAttribute('x', x + w / 2); nt.setAttribute('y', y + 17);
    }
    function tick() {
      var moving = false;
      for (var i = 0; i < 4; i++) { var d = tgt[i] - cur[i]; if (Math.abs(d) > 0.3) { cur[i] += d * 0.14; moving = true; } else cur[i] = tgt[i]; }
      paint(); raf = moving ? requestAnimationFrame(tick) : 0;
    }
    function onStep(n) {
      nt.textContent = T[n][4]; tgt = T[n].slice(0, 4);
      if (reduce()) { cur = tgt.slice(); paint(); } else if (!raf) raf = requestAnimationFrame(tick);
      lis.forEach(function (li, i) { li.classList.toggle('on', map[n].indexOf(i) >= 0); });
    }
    loops.hands = stepper(fig, [1500, 1500, 1500, 1500, 1300, 2600], 5, onStep);
    onStep(0);
  })();

  /* ---------- simple loops ---------- */
  var safe = $('#safe-fig'); if (safe) loops.safety = stepper(safe, [1500, 2200, 2200, 2400, 1600, 3200], 5);
  var cont = $('#cont-fig'); if (cont) loops.continuity = stepper(cont, [1400, 1600, 1700, 1600, 1700, 3000], 5);
  var pres = $('#pres-fig'); if (pres) loops.presence = stepper(pres, [1200, 1500, 2300, 1500, 1500, 2300, 1500], 2);
  var exp = $('#exp-fig'); if (exp) loops.build = stepper(exp, [900, 1300, 900, 1500, 1900, 1000], 4);

  /* ---------- 10b: the ladder ---------- */
  (function ladder() {
    var rungs = $$('#ladder .rung'); if (!rungs.length) return;
    function set(n) {
      var st = [
        [[], [], []], [['check'], [], []], [['miss', 'not set'], ['check'], []], [['miss', 'not set'], ['miss', '404'], ['check']],
        [['miss', 'not set'], ['miss', '404'], ['hit', 'in use']]
      ][n];
      rungs.forEach(function (r, i) {
        r.className = 'rung' + (st[i][0] ? ' ' + st[i][0] : '');
        r.querySelector('.res').textContent = st[i][1] || '';
      });
    }
    var tm = 0, n = 0, dur = [900, 1100, 1200, 1200, 3200];
    function go() { set(n); tm = setTimeout(function () { n = (n + 1) % dur.length; go(); }, dur[n]); }
    loops.zero = { start: function () { clearTimeout(tm); if (reduce()) { set(4); return; } n = 0; go(); }, stop: function () { clearTimeout(tm); } };
  })();

  /* ---------- 8a: lip sync ---------- */
  (function lip() {
    var fig = $('#lip-fig'); if (!fig) return;
    var PHRASE = 'Switch billing to annual', X0 = 310, WID = 470, T_SPEAK = 2.5, T_LOOP = 3.5, LEAD = 0.04;
    var VOW = { a: 'aa', e: 'ee', i: 'ih', o: 'oh', u: 'ou' }, BIL = /[bmp]/;
    var SHAPE = { aa: [9, 9], ih: [11, 3.5], ou: [5, 5], ee: [11, 5], oh: [7, 7.5], closed: [8, 0.6] };
    var ch = PHRASE.split(''), dur = ch.map(function (c) { return c === ' ' ? 0.5 : BIL.test(c.toLowerCase()) ? 0.8 : VOW[c.toLowerCase()] ? 1.5 : 1; });
    var sum = dur.reduce(function (a, b) { return a + b; }, 0), t = 0, seg = [];
    ch.forEach(function (c, i) {
      var lc = c.toLowerCase(), d = dur[i] / sum * T_SPEAK, v, w;
      if (c === ' ') { v = 'closed'; w = 0; }
      else if (BIL.test(lc)) { v = 'closed'; w = 0; }
      else if (VOW[lc]) { v = VOW[lc]; w = 1; }
      else {
        var j = i + 1; while (j < ch.length && ch[j] !== ' ' && !VOW[ch[j].toLowerCase()]) j++;
        var k = i - 1; while (k >= 0 && ch[k] !== ' ' && !VOW[ch[k].toLowerCase()]) k--;
        var src = (j < ch.length && ch[j] !== ' ') ? ch[j] : (k >= 0 && ch[k] !== ' ') ? ch[k] : 'a';
        v = lc === 'w' ? 'ou' : VOW[src.toLowerCase()] || 'ih'; w = 0.42;
      }
      seg.push({ c: c, t0: t, t1: t + d, v: v, w: w }); t += d;
    });
    var px = function (s) { return X0 + s / T_LOOP * WID; };
    /* waveform: loudness follows the vowels, silent in gaps */
    var wave = $('#lipWave'), N = 96, bars = [], env = function (s) {
      for (var i = 0; i < seg.length; i++) if (s >= seg[i].t0 && s < seg[i].t1) return seg[i].c === ' ' ? 0.04 : seg[i].v === 'closed' ? 0.18 : 0.28 + 0.72 * seg[i].w;
      return 0.02;
    };
    for (var i = 0; i < N; i++) {
      var s = (i + 0.5) / N * T_LOOP, a = env(s) * (0.7 + 0.3 * Math.abs(Math.sin(i * 1.7) * Math.cos(i * 0.6))), h = Math.max(2, a * 104);
      bars.push(svg('rect', { x: px(s) - 1.8, y: 92 - h / 2, width: 3.6, height: h, rx: 1.8, style: 'fill:var(--ink3)' }, wave));
    }
    var strip = $('#lipStrip'), chars = $('#lipChars');
    svg('line', { x1: X0, y1: 214, x2: X0 + WID, y2: 214, 'class': 'ln2' }, strip);
    seg.forEach(function (g) {
      if (g.c === ' ') return;
      var h = g.v === 'closed' ? 4 : 8 + 22 * g.w;
      svg('rect', { x: px(g.t0) + 0.8, y: 214 - h, width: Math.max(2, px(g.t1) - px(g.t0) - 1.6), height: h, rx: 3, style: g.v === 'closed' ? 'fill:var(--ink3)' : 'fill:var(--accent);opacity:' + (0.35 + 0.65 * g.w) }, strip);
      if (g.w === 1) txt(strip, (px(g.t0) + px(g.t1)) / 2, 214 - h - 4, g.v, { 'font-size': 10.5, 'text-anchor': 'middle', 'class': 't2 m' });
      txt(chars, (px(g.t0) + px(g.t1)) / 2, 246, g.c, { 'font-size': 14, 'text-anchor': 'middle', 'class': 'm', style: 'fill:var(--ink2)' });
      svg('line', { x1: px(g.t0), y1: 224, x2: px(g.t0), y2: 230, 'class': 'ln' }, chars);
    });
    txt(chars, X0, 276, 'characters, each with its start time', { 'font-size': 13, 'class': 't2' });
    var head = $('#lipHead'), clk = $('#lipClock'), mouth = $('#mouth'), raf = 0, t0 = 0, rx = 7, ry = 1;
    function frame(now) {
      var s = ((now - t0) / 1000) % T_LOOP, sx = px(s);
      head.setAttribute('x1', sx); head.setAttribute('x2', sx); clk.textContent = 'audio clock ' + s.toFixed(2) + ' s';
      render(s); raf = requestAnimationFrame(frame);
    }
    function render(s) {
      var u = s + LEAD, cur = null;
      for (var i = 0; i < seg.length; i++) if (u >= seg[i].t0 && u < seg[i].t1) { cur = seg[i]; break; }
      var shape = cur ? SHAPE[cur.v] : SHAPE.closed, amp = cur && cur.c !== ' ' ? (cur.v === 'closed' ? 0 : (0.35 + 0.65 * cur.w) * (0.75 + 0.25 * env(s))) : 0;
      var trx = shape[0], try_ = Math.max(0.6, shape[1] * amp);
      rx += (trx - rx) * 0.4; ry += (try_ - ry) * 0.4;
      mouth.setAttribute('rx', rx.toFixed(2)); mouth.setAttribute('ry', ry.toFixed(2));
    }
    loops.voice = {
      start: function () { cancelAnimationFrame(raf); if (reduce()) { head.setAttribute('x1', px(1.1)); head.setAttribute('x2', px(1.1)); clk.textContent = 'audio clock 1.10 s'; render(1.1); render(1.1); render(1.1); return; } t0 = performance.now(); raf = requestAnimationFrame(frame); },
      stop: function () { cancelAnimationFrame(raf); }
    };
    render(0);
  })();

  /* ---------- 11: architecture ---------- */
  (function arch() {
    var host = $('#arch-fig'); if (!host) return;
    var row = function (r) { return 112 + 64 * (r - 1); };
    var G = [['Browser', 'The SDK. One script tag, about 115 KB.', 10, 370, 654], ['Vercel', 'Serverless routes, plus storage.', 450, 330, 578], ['External', 'Services we call.', 820, 370, 654]];
    G.forEach(function (g) {
      svg('rect', { x: g[2], y: 46, width: g[3], height: g[4], rx: 20, 'class': 'soft', style: 'fill:none;stroke:var(--line)' }, host);
      txt(host, g[2] + 30, 80, g[0], { 'font-size': 20, 'font-weight': 700 });
      txt(host, g[2] + 30, 100, g[1], { 'font-size': 13, 'class': 't2' });
    });
    function node(x, r, rows, w, label, sub, dashed, acc) {
      var y = row(r), h = 46 + 64 * (rows - 1);
      svg('rect', { x: x, y: y, width: w, height: h, rx: 12, 'class': 'box', style: (dashed ? 'stroke-dasharray:4 3;' : '') + (acc ? 'stroke:var(--accent)' : '') }, host);
      var m = h / 2 + y;
      txt(host, x + 18, m - 3, label, { 'font-size': 15.5, 'font-weight': 600, 'class': label.charAt(0) === '/' ? 'm' : '' });
      txt(host, x + 18, m + 15, sub, { 'font-size': 12.5, 'class': 't2' });
    }
    var BX = 40, BW = 300, VX = 490, VW = 260, EX = 850, EW = 310;
    node(BX, 1, 1, BW, 'Agent loop', 'talks to the model, runs tools');
    node(BX, 2, 2, BW, 'Builder page', 'crawl, enrich, save maps', true);
    node(BX, 4, 1, BW, 'Voice', 'speech in, spoken sentences out');
    node(BX, 5, 1, BW, 'Explorer + map loader', 'opens the page, loads the map');
    node(BX, 6, 1, BW, 'Dock + DOM layer', 'see, reveal, act, guard');
    node(BX, 7, 2, BW, 'Boot + telemetry', 'config on start, logs as it runs');
    node(BX, 9, 1, BW, 'Lip sync + avatar', 'mouth shapes on the audio clock');
    node(VX, 1, 1, VW, '/api/agent', 'streams the model');
    node(VX, 2, 1, VW, '/api/enrich', 'adds keywords and tasks');
    node(VX, 3, 1, VW, '/api/crawl', 'reads a site’s HTML');
    node(VX, 4, 1, VW, '/api/tts', 'speech with character times');
    node(VX, 5, 1, VW, '/api/manifest', 'stores and serves site maps');
    node(VX, 6, 1, VW, 'Blob storage', 'one latest map per site', true);
    node(VX, 7, 1, VW, '/api/config', 'keys, scene, voice');
    node(VX, 8, 1, VW, '/api/log', 'session telemetry');
    node(EX, 1, 2, EW, 'ai& DeepSeek', 'DeepSeek V4.1 Flash, OpenAI-style');
    node(EX, 3, 1, EW, 'Your site', 'the HTML pages it reads', true);
    node(EX, 4, 1, EW, 'ElevenLabs', 'voice, with timings');
    node(EX, 9, 1, EW, 'Perxona CDN + Connect API', 'the avatar engine and face');
    function arrow(x1, x2, r, label, dir, o) {
      var y = row(r) + 23, p = svg('path', { d: 'M' + x1 + ' ' + y + 'H' + x2, 'class': 'arrow', 'marker-start': dir === 2 ? 'url(#arr)' : null, style: dir === 2 ? '' : '' }, host);
      if (dir === 0) { p.setAttribute('d', 'M' + x2 + ' ' + y + 'H' + x1); }
      txt(host, (x1 + x2) / 2, y - 8, label, { 'font-size': 12.5, 'text-anchor': 'middle', 'class': 't2' });
      return y;
    }
    arrow(BX + BW + 4, VX - 4, 1, 'chat, tool results', 2);
    arrow(BX + BW + 4, VX - 4, 2, 'site map', 1);
    arrow(BX + BW + 4, VX - 4, 3, 'site URL', 1);
    arrow(BX + BW + 4, VX - 4, 4, 'text, audio + times', 2);
    arrow(BX + BW + 4, VX - 4, 5, 'get, save map', 2);
    arrow(BX + BW + 4, VX - 4, 7, 'keys, scene', 0);
    arrow(BX + BW + 4, VX - 4, 8, 'telemetry', 1);
    arrow(VX + VW + 4, EX - 4, 1, 'chat stream', 1);
    arrow(VX + VW + 4, EX - 4, 2, 'views', 1);
    arrow(VX + VW + 4, EX - 4, 3, 'fetch HTML', 1);
    arrow(VX + VW + 4, EX - 4, 4, 'text', 1);
    /* manifest <-> blob */
    svg('path', { d: 'M' + (VX + VW / 2) + ' ' + (row(5) + 48) + 'V' + (row(6) - 2), 'class': 'arrow', 'marker-start': 'url(#arr)' }, host);
    /* browser straight to Perxona, under the Vercel column */
    var yl = row(9) + 23;
    svg('path', { d: 'M' + (BX + BW + 4) + ' ' + yl + 'H' + (EX - 4), 'class': 'arrow', 'marker-start': 'url(#arr)' }, host);
    txt(host, 595, yl - 8, 'avatar engine from the CDN, mouth shapes over Connect', { 'font-size': 12.5, 'text-anchor': 'middle', 'class': 't2' });
    /* pulses on the three main flows */
    if (!reduce()) [[row(1) + 23, BX + BW, VX, 2.4], [row(4) + 23, BX + BW, VX, 2.9], [row(1) + 23, VX + VW, EX, 2.4]].forEach(function (f) {
      var c = svg('circle', { r: 3.2, 'class': 'accf' }, host);
      var a = svg('animateMotion', { dur: f[3] + 's', repeatCount: 'indefinite', path: 'M' + f[1] + ' ' + f[0] + 'H' + f[2] }, c);
    });
  })();

  /* ---------- navigation, progress, current-stop tracking ---------- */
  var stops = $$('.stop'), rail = $('#rail'), bar = $('#bar'), here = $('#here');
  var groups = [], seen = {};
  stops.forEach(function (s, i) {
    var n = +s.dataset.n;
    if (!seen[n]) { seen[n] = i; groups.push([n, i]); }
  });
  var TOTAL = groups.length;
  groups.forEach(function (g) {
    var a = document.createElement('a'); a.href = '#' + stops[g[1]].id; a.setAttribute('aria-label', stops[g[1]].dataset.title);
    var sp = document.createElement('span'); sp.textContent = stops[g[1]].dataset.title; a.appendChild(sp); rail.appendChild(a);
  });
  var dots = $$('a', rail), cur = -1;
  function currentIndex() {
    var mid = innerHeight * 0.5, idx = 0;
    for (var i = 0; i < stops.length; i++) if (stops[i].getBoundingClientRect().top <= mid) idx = i;
    return idx;
  }
  function setCurrent(i) {
    if (i === cur) return;
    var prev = stops[cur]; if (prev && loops[prev.id]) loops[prev.id].stop();
    cur = i; var s = stops[i];
    stops.forEach(function (x) { x.classList.toggle('active', x === s); });
    var n = +s.dataset.n;
    here.textContent = n + ' / ' + TOTAL;
    dots.forEach(function (d, k) { d.setAttribute('aria-current', groups[k][0] === n ? 'true' : 'false'); });
    if (loops[s.id]) loops[s.id].start();
    try { history.replaceState(null, '', '#' + s.id); } catch (e) { }
  }
  var ticking = false;
  function onScroll() {
    if (ticking) return; ticking = true;
    requestAnimationFrame(function () {
      ticking = false;
      var max = document.documentElement.scrollHeight - innerHeight;
      bar.style.transform = 'scaleX(' + (max > 0 ? Math.min(1, scrollY / max) : 0) + ')';
      setCurrent(currentIndex());
    });
  }
  addEventListener('scroll', onScroll, { passive: true });
  addEventListener('resize', onScroll);

  var io = new IntersectionObserver(function (es) {
    es.forEach(function (e) {
      var s = e.target, was = s.classList.contains('in');
      if (e.isIntersecting && !was) { s.classList.add('in'); if (enters[s.id]) enters[s.id](); }
      else if (!e.isIntersecting && was) { s.classList.remove('in'); if (leaves[s.id]) leaves[s.id](); }
    });
  }, { rootMargin: '-14% 0px -14% 0px', threshold: 0 });
  stops.forEach(function (s) { io.observe(s); });

  function go(i) {
    i = Math.max(0, Math.min(stops.length - 1, i));
    stops[i].scrollIntoView({ behavior: reduce() ? 'auto' : 'smooth', block: 'start' });
  }
  addEventListener('keydown', function (e) {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    var t = e.target, tag = t && t.tagName;
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(tag)) return;
    var k = e.key, idx = currentIndex();
    if (k === 'ArrowDown' || k === 'PageDown' || k === 'ArrowRight') { e.preventDefault(); go(idx + 1); }
    else if (k === 'ArrowUp' || k === 'PageUp' || k === 'ArrowLeft') { e.preventDefault(); go(idx - 1); }
    else if (k === ' ' && !/^(SUMMARY|A|BUTTON)$/.test(tag)) { e.preventDefault(); go(idx + (e.shiftKey ? -1 : 1)); }
    else if (k === 'Home') { e.preventDefault(); go(0); }
    else if (k === 'End') { e.preventDefault(); go(stops.length - 1); }
  });
  mqReduce.addEventListener && mqReduce.addEventListener('change', function () { var s = stops[cur]; if (s && loops[s.id]) { loops[s.id].stop(); loops[s.id].start(); } });

  setCurrent(currentIndex()); onScroll();
})();
