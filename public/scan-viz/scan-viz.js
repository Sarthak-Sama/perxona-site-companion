/* ScanViz: a self-contained, dependency-free explainer of "how we scan your site".
 *
 *   const viz = ScanViz.mount(el, { reducedMotion?: boolean })
 *   viz.start(url)                         begin a scan (enters 'fetch')
 *   viz.phase('fetch'|'parse'|'views'|'enrich'|'save')
 *   viz.reveal(manifestV2)                 replay discovery from the real manifest
 *   viz.done({views, controls, hidden, danger})
 *   viz.error(msg)    viz.reset()
 *
 * Phases are queued so each one is visible for at least 600 ms; skipped phases are
 * marked as skipped. Backwards phases are ignored. Styling lives in scan-viz.css.
 */
(function () {
  'use strict';

  var NS = 'http://www.w3.org/2000/svg';
  var PHASES = ['fetch', 'parse', 'views', 'enrich', 'save'];
  var STEP = { fetch: 'Download', parse: 'Read structure', views: 'Find hidden views', enrich: 'Learn meaning', save: 'Save map' };
  var CAPTION = {
    idle: function () { return 'Paste a link and we will map every page, tab and dialog on the site.'; },
    fetch: function (h) { return 'Downloading ' + (h || 'the site') + '.'; },
    parse: function () { return 'Reading the page structure: navigation, headings, buttons and forms.'; },
    views: function () { return 'Opening tabs, accordions and dialogs to find what is hidden behind them.'; },
    enrich: function () { return 'Learning what each part of the site is for, in the words people use.'; },
    save: function () { return 'Saving the site map so the assistant can find its way around.'; }
  };
  var HIDDEN_KINDS = { tab: 'tab', accordion: 'accordion', dialog: 'dialog', drawer: 'drawer', menu: 'menu' };
  var MIN_PHASE = 600;
  var MAX_NODES = 40;
  var uid = 0;

  /* ---------- helpers ---------- */
  function now() { return performance.now(); }
  function svg(tag, attrs, parent) {
    var n = document.createElementNS(NS, tag);
    if (attrs) for (var k in attrs) n.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(n);
    return n;
  }
  function hostOf(url) {
    try { return new URL(/^[a-z]+:\/\//i.test(url) ? url : 'https://' + url).host.replace(/^www\./, ''); }
    catch (e) { return String(url || '').replace(/^https?:\/\//, '').split('/')[0]; }
  }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }

  // A damped spring sampled into CSS linear() (falls back to an overshooting bezier).
  var SPRING = (function () {
    try {
      if (!(window.CSS && CSS.supports && CSS.supports('animation-timing-function', 'linear(0, 1)'))) throw 0;
      var z = 0.66, w = 6.4 / z, wd = w * Math.sqrt(1 - z * z), pts = [];
      for (var i = 0; i <= 40; i++) {
        var t = i / 40;
        var x = 1 - Math.exp(-z * w * t) * (Math.cos(wd * t) + (z * w / wd) * Math.sin(wd * t));
        pts.push(i === 40 ? 1 : Math.round(x * 1000) / 1000);
      }
      return 'linear(' + pts.join(', ') + ')';
    } catch (e) { return 'cubic-bezier(.34, 1.4, .64, 1)'; }
  })();
  var BOUNCE = (function () {
    try {
      if (!(window.CSS && CSS.supports && CSS.supports('animation-timing-function', 'linear(0, 1)'))) throw 0;
      var z = 0.38, w = 5.2 / z, wd = w * Math.sqrt(1 - z * z), pts = [];
      for (var i = 0; i <= 60; i++) {
        var t = i / 60;
        var x = 1 - Math.exp(-z * w * t) * (Math.cos(wd * t) + (z * w / wd) * Math.sin(wd * t));
        pts.push(i === 60 ? 1 : Math.round(x * 1000) / 1000);
      }
      return 'linear(' + pts.join(', ') + ')';
    } catch (e) { return 'cubic-bezier(.3, 1.9, .5, 1)'; }
  })();
  var OUT = 'cubic-bezier(.22, 1, .36, 1)';
  var IN = 'cubic-bezier(.55, 0, .75, .2)';

  function anim(node, frames, opts) {
    if (!node || !node.animate) return null;
    var o = { duration: 500, easing: OUT, fill: 'both' };
    for (var k in opts) o[k] = opts[k];
    return node.animate(frames, o);
  }

  /* ---------- manifest -> tree ---------- */
  function buildTree(m) {
    m = m || {};
    var views = Array.isArray(m.views) ? m.views.filter(function (v) { return v && v.id; }) : [];
    var controls = Array.isArray(m.controls) ? m.controls : [];
    // v1 manifests: synthesize one page per route.
    if (!views.length) {
      var routes = Array.isArray(m.routes) ? m.routes : [];
      views = routes.map(function (r, i) { return { id: 'route:' + (r.route || i), kind: 'page', title: r.title || r.route || 'Page', route: r.route }; });
      var byRoute = {};
      views.forEach(function (v) { byRoute[v.route] = v.id; });
      controls = controls.map(function (c) { return Object.assign({}, c, { view: c.view || byRoute[c.route] }); });
    }
    var byId = new Map();
    views.forEach(function (v) { byId.set(v.id, { v: v, kids: [], ctrls: [], desc: 0 }); });
    var roots = [];
    byId.forEach(function (n) {
      var p = n.v.parent && byId.get(n.v.parent);
      if (p && p !== n) p.kids.push(n); else roots.push(n);
    });
    var orphans = [];
    controls.forEach(function (c) { var n = byId.get(c.view); if (n) n.ctrls.push(c); else orphans.push(c); });
    if (orphans.length && roots.length) Array.prototype.push.apply(roots[roots.length - 1].ctrls, orphans);
    function count(n, d) { n.desc = 0; if (d > 12) return 0; n.kids.forEach(function (k) { n.desc += 1 + count(k, d + 1); }); return n.desc; }
    roots.forEach(function (r) { count(r, 0); });
    // Pages first (manifest order), then site-wide sections.
    roots.sort(function (a, b) { return (a.v.kind === 'page' ? 0 : 1) - (b.v.kind === 'page' ? 0 : 1); });
    var hidden = views.filter(function (v) { return HIDDEN_KINDS[v.kind]; }).length;
    var pages = views.filter(function (v) { return v.kind === 'page'; }).length;
    return {
      roots: roots, byId: byId,
      ids: views.map(function (v) { return v.id; }).join('|'),
      stats: { views: views.length, pages: pages, hidden: hidden, controls: controls.length, danger: controls.filter(function (c) { return c && c.danger; }).length }
    };
  }

  function allCtrls(n, out) { Array.prototype.push.apply(out, n.ctrls); n.kids.forEach(function (k) { allCtrls(k, out); }); return out; }

  /* ---------- markup ---------- */
  function wireframe(id) {
    var L = function (x, y, w, h, cls, rx) { return '<rect class="' + cls + '" x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '" rx="' + (rx == null ? 2 : rx) + '"/>'; };
    var tag = function (i, x, y, w, h, label) {
      var cw = label.length * 4.3 + 9;
      return '<g class="wf-tag" style="--i:' + i + '">' + L(x, y, w, h, 'wf-tagbox', 4) +
        L(x + w - cw - 3, y + 3, cw, 10, 'wf-tagchip', 5) +
        '<text class="wf-tagtx" x="' + (x + w - 3 - cw / 2) + '" y="' + (y + 10.4) + '" text-anchor="middle">' + label + '</text></g>';
    };
    var blk = function (i, inner) { return '<g class="wf-blk" style="--i:' + i + '">' + inner + '</g>'; };
    var chev = function (x, y) { return '<path class="wf-chev" d="M' + (x - 2.5) + ' ' + (y - 1.2) + 'l2.5 2.5 2.5-2.5"/>'; };
    return '' +
      '<svg class="sv-wf" viewBox="0 0 300 236" preserveAspectRatio="xMidYMid meet" aria-hidden="true">' +
      '<defs>' +
      '<clipPath id="' + id + 'c"><rect x="14" y="12" width="272" height="212" rx="10"/></clipPath>' +
      '<linearGradient id="' + id + 'b" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="wf-st0"/><stop offset="1" class="wf-st1"/></linearGradient>' +
      '<filter id="' + id + 'f" x="-30%" y="-30%" width="160%" height="170%"><feGaussianBlur stdDeviation="7"/></filter>' +
      '<filter id="' + id + 'g" x="-30%" y="-30%" width="160%" height="170%"><feGaussianBlur stdDeviation="4"/></filter>' +
      '</defs>' +
      '<g class="wf-page">' +
      '<rect class="wf-shadow" x="26" y="30" width="248" height="200" rx="14" filter="url(#' + id + 'f)"/>' +
      '<rect class="wf-win" x="14" y="12" width="272" height="212" rx="10"/>' +
      '<g clip-path="url(#' + id + 'c)">' +
      '<rect class="wf-chrome" x="14" y="12" width="272" height="22"/>' +
      '<line class="wf-sep" x1="14" y1="34" x2="286" y2="34"/>' +
      '<circle class="wf-tl" cx="26" cy="23" r="2.6"/><circle class="wf-tl" cx="34.5" cy="23" r="2.6"/><circle class="wf-tl" cx="43" cy="23" r="2.6"/>' +
      L(76, 17, 148, 12, 'wf-addr', 6) +
      '<path class="wf-lock" d="M84.4 22.4v-1.3a1.9 1.9 0 0 1 3.8 0v1.3M83.6 22.4h5.4v3.6h-5.4z"/>' +
      '<text class="wf-url" x="152" y="25.4" text-anchor="middle"></text>' +
      '<rect class="wf-load" x="14" y="32.6" width="272" height="1.8"/>' +
      // page content
      blk(0, L(28, 43, 26, 7, 'wf-strong') + L(168, 44.5, 18, 4, 'wf-bar') + L(193, 44.5, 18, 4, 'wf-bar') + L(218, 44.5, 18, 4, 'wf-bar') + '<circle class="wf-strong" cx="266" cy="46.5" r="5"/>') +
      blk(1, L(28, 62, 132, 10, 'wf-strong') + L(28, 78, 200, 5, 'wf-bar') + L(28, 87, 150, 5, 'wf-bar')) +
      blk(2, '<g class="wf-btn">' + L(28, 99, 50, 14, 'wf-acc', 7) + L(38, 104.5, 30, 3, 'wf-onacc', 1.5) + '</g>' + L(84, 99, 44, 14, 'wf-outline', 7) + L(94, 104.5, 24, 3, 'wf-bar', 1.5)) +
      blk(3, '<g class="wf-tabs">' + L(28, 126, 40, 13, 'wf-accsoft', 6.5) + L(73, 126, 34, 13, 'wf-pill', 6.5) + L(112, 126, 34, 13, 'wf-pill', 6.5) + '</g>' +
        '<line class="wf-sep" x1="28" y1="145.5" x2="272" y2="145.5"/>' + L(28, 151, 180, 4, 'wf-bar') + L(28, 159, 120, 4, 'wf-bar')) +
      blk(4, L(28, 170, 244, 13, 'wf-outline', 4) + L(36, 175, 70, 3, 'wf-bar', 1.5) + chev(262, 176.5)) +
      blk(5, '<g class="wf-acc2">' + L(28, 188, 244, 13, 'wf-outline', 4) + L(36, 193, 92, 3, 'wf-bar', 1.5) + chev(262, 194.5) + '</g>') +
      blk(6, L(28, 206, 244, 13, 'wf-outline', 4) + L(36, 211, 56, 3, 'wf-bar', 1.5) + chev(262, 212.5)) +
      // parse: structure outlines
      '<g class="wf-tags">' +
      tag(0, 22, 38, 256, 17, 'Navigation') + tag(1, 22, 57, 212, 39, 'Headings') + tag(2, 22, 96, 112, 21, 'Buttons') +
      tag(3, 22, 121, 256, 46, 'Tabs') + tag(4, 22, 167, 256, 55, 'Sections') +
      '</g>' +
      // views: openers light up
      '<g class="wf-hots">' + L(26, 97, 54, 18, 'wf-hot h1', 9) + L(71, 124, 38, 17, 'wf-hot h0', 8.5) + L(26, 186, 248, 17, 'wf-hot h2', 6) + '</g>' +
      '<rect class="wf-scrim" x="14" y="34" width="272" height="190"/>' +
      '<g class="wf-scan"><rect x="14" y="-46" width="272" height="46" fill="url(#' + id + 'b)"/><rect class="wf-line" x="14" y="-1" width="272" height="1.2"/></g>' +
      '</g>' +
      '</g>' +
      // hidden layers that lift out of the page (outside the clip so they can leave the window)
      '<g class="wf-layers">' +
      layer('l0', -12, -12, 26, 147, 186, 24, 'Tab panel', id, L(34, 154, 120, 4, 'wf-bar') + L(34, 162, 84, 4, 'wf-bar')) +
      layer('l2', -16, -14, 24, 199, 252, 22, 'Accordion', id, L(34, 205, 150, 3.5, 'wf-bar') + L(34, 212, 110, 3.5, 'wf-bar')) +
      layer('l1', -20, -24, 92, 66, 156, 96, 'Dialog', id,
        L(104, 80, 70, 6, 'wf-strong') + L(104, 94, 128, 4, 'wf-bar') + L(104, 102, 100, 4, 'wf-bar') + L(104, 110, 112, 4, 'wf-bar') +
        L(152, 138, 40, 13, 'wf-outline', 6.5) + L(197, 138, 40, 13, 'wf-danger', 6.5) + L(206, 143, 22, 3, 'wf-onacc', 1.5)) +
      '</g>' +
      '<g class="wf-cursor" transform="translate(250 236)"><circle class="wf-click" r="7"/>' +
      '<path class="wf-arrow" d="M0 0v13.2l3.3-3.1 2.4 5.3 2.3-1-2.4-5.2h4.6z"/></g>' +
      '</svg>';
  }
  function layer(cls, dx, dy, x, y, w, h, label, id, inner) {
    var cw = label.length * 4.6 + 12;
    return '<g class="wf-layer ' + cls + '" style="--dx:' + dx + 'px;--dy:' + dy + 'px">' +
      '<rect class="wf-lshadow" x="' + (x + 4) + '" y="' + (y + 8) + '" width="' + w + '" height="' + h + '" rx="7" filter="url(#' + id + 'g)"/>' +
      '<rect class="wf-lbody" x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '" rx="7"/>' + inner +
      '<rect class="wf-lchip" x="' + x + '" y="' + (y - 15) + '" width="' + cw + '" height="12" rx="6"/>' +
      '<text class="wf-lchiptx" x="' + (x + cw / 2) + '" y="' + (y - 6.4) + '" text-anchor="middle">' + label + '</text></g>';
  }

  function shell(id) {
    var steps = PHASES.map(function (p) {
      return '<li data-step="' + p + '"><span class="sv-sdot"><svg viewBox="0 0 10 10" aria-hidden="true">' +
        '<path class="ck" d="M2.4 5.2l1.8 1.8 3.6-3.8"/><path class="xx" d="M3 3l4 4M7 3l-4 4"/></svg></span>' +
        '<span class="sv-slbl">' + STEP[p] + '</span></li>';
    }).join('');
    return '' +
      '<div class="sv-stage">' +
      '<div class="sv-pane sv-browser">' + wireframe(id) + '</div>' +
      '<div class="sv-pane sv-graph">' +
      '<svg class="sv-g" aria-hidden="true"><g class="g-edges"></g><g class="g-tree"><g class="g-tedges"></g><g class="g-nodes"></g><g class="g-chips"></g></g>' +
      '<g class="g-root"><circle class="sv-ripple" r="9"/><circle class="sv-ripple r2" r="9"/><circle class="sv-root-disc" r="9"/>' +
      '<g class="sv-root-glyph"><circle r="4.6"/><ellipse rx="2" ry="4.6"/><path d="M-4.6 0h9.2"/></g></g>' +
      '<g class="g-save"></g></svg>' +
      '<div class="sv-meta"><div class="sv-host"></div><div class="sv-live" aria-live="polite"></div></div>' +
      '<div class="sv-saved"><svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3 6.2l2 2 4-4.4"/></svg>Site map saved</div>' +
      '<div class="sv-legend"><span><i class="k-page"></i>Page</span><span><i class="k-view"></i>Hidden view</span>' +
      '<span><i class="k-dot"></i>Control</span><span><i class="k-warn"></i>Risky action</span></div>' +
      '<div class="sv-empty">The site map appears here as pages are found.</div>' +
      '</div>' +
      '</div>' +
      '<div class="sv-foot">' +
      '<ol class="sv-steps" aria-label="Scan progress">' + steps + '</ol>' +
      '<div class="sv-readout">' +
      '<p class="sv-caption" role="status"></p>' +
      '<dl class="sv-counters">' +
      '<div class="sv-c"><dt>Views</dt><dd data-k="views">0</dd></div>' +
      '<div class="sv-c"><dt>Hidden views</dt><dd data-k="hidden">0</dd></div>' +
      '<div class="sv-c"><dt>Controls</dt><dd data-k="controls">0</dd></div>' +
      '<div class="sv-c is-warn"><dt>Risky actions</dt><dd data-k="danger">0</dd></div>' +
      '</dl></div></div>';
  }

  /* ---------- component ---------- */
  function Viz(el, opts) {
    opts = opts || {};
    this.el = el;
    this.id = 'sv' + (++uid);
    var mq = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
    this.reduced = opts.reducedMotion != null ? !!opts.reducedMotion : !!(mq && mq.matches);
    el.classList.add('scanviz');
    el.classList.toggle('sv-reduced', this.reduced);
    el.innerHTML = shell(this.id);
    var q = function (s) { return el.querySelector(s); };
    this.$ = {
      stage: q('.sv-stage'), graph: q('.sv-graph'), g: q('.sv-g'), url: q('.wf-url'), host: q('.sv-host'), live: q('.sv-live'),
      tree: q('.g-tree'), tedges: q('.g-tedges'), nodes: q('.g-nodes'), chips: q('.g-chips'), redges: q('.g-edges'),
      root: q('.g-root'), save: q('.g-save'), caption: q('.sv-caption'), steps: el.querySelectorAll('.sv-steps li'),
      layers: el.querySelectorAll('.wf-layer'), hots: el.querySelectorAll('.wf-hot'), counters: el.querySelectorAll('.sv-counters dd')
    };
    this.timers = [];
    this.anims = [];
    this._reset();
    var self = this;
    this.size = { w: 0, h: 0 };
    if (window.ResizeObserver) {
      this.ro = new ResizeObserver(function () {
        clearTimeout(self.roT);
        self.roT = setTimeout(function () { self._onResize(); }, 120);
      });
      this.ro.observe(this.$.graph);
    }
    this._measure();
    this._placeRoot();
  }

  Viz.prototype = {
    /* ----- public API ----- */
    start: function (url) {
      this.reset();
      this.url = String(url || '');
      this.host = hostOf(this.url);
      this.$.url.textContent = this.host.length > 30 ? this.host.slice(0, 29) + '…' : this.host;
      this.$.host.textContent = this.host;
      this.$.live.textContent = 'Looking for pages';
      this._attr('state', 'running');
      void this.el.offsetWidth; // commit the empty page so the content can stream in
      this.$.graph.classList.add('is-live');
      this._enqueue({ type: 'phase', name: 'fetch' });
      return this;
    },
    phase: function (name) {
      if (PHASES.indexOf(name) < 0) return this;
      if (this.state === 'idle') { this._attr('state', 'running'); this.$.graph.classList.add('is-live'); }
      this._enqueue({ type: 'phase', name: name });
      return this;
    },
    reveal: function (manifest) {
      var t = buildTree(manifest);
      this.manifest = manifest;
      if (this.tree && this.tree.ids === t.ids && this.treeDrawn) {
        // Same structure (e.g. now enriched): keep the drawing, refresh keywords.
        this.tree = t;
        this._relinkKeywords();
        this._sync();
        return this;
      }
      this.tree = t;
      if (this.state === 'idle') { this._attr('state', 'running'); this.$.graph.classList.add('is-live'); }
      this._renderTree(true);
      return this;
    },
    done: function (stats) {
      this._enqueue({ type: 'done', stats: stats || {} });
      return this;
    },
    error: function (msg) {
      this.queue = [];
      clearTimeout(this.qTimer); this.qTimer = null;
      var cur = this.cur || 'fetch';
      this._attr('state', 'error');
      this.$.steps.forEach(function (li) { if (li.dataset.step === cur) { li.classList.remove('is-active'); li.classList.add('is-error'); } });
      this._caption(msg ? String(msg) : 'The scan stopped. Check the link and try again.');
      this._stopEnrich();
      return this;
    },
    reset: function () {
      this._reset();
      return this;
    },

    /* ----- internals ----- */
    _attr: function (k, v) {
      if (k === 'state') this.state = v;
      if (v == null) this.el.removeAttribute('data-' + k); else this.el.setAttribute('data-' + k, v);
    },
    _later: function (fn, ms) { var t = setTimeout(fn, ms); this.timers.push(t); return t; },
    _reset: function () {
      this.timers.forEach(clearTimeout); this.timers = [];
      this.anims.forEach(function (a) { try { a.cancel(); } catch (e) {} }); this.anims = [];
      clearTimeout(this.qTimer); this.qTimer = null;
      cancelAnimationFrame(this.liveRaf); cancelAnimationFrame(this.countRaf);
      this._stopEnrich();
      this.queue = []; this.cur = null; this.curAt = 0;
      this.tree = null; this.treeDrawn = false; this.revealing = false; this.saveState = 'none'; this.finalStats = null;
      this.url = ''; this.host = '';
      this._attr('state', 'idle'); this._attr('phase', 'idle'); this._attr('tree', null);
      this.el.removeAttribute('data-loaded');
      this.$.graph.classList.remove('is-live', 'has-tree', 'is-saved');
      this.$.url.textContent = ''; this.$.host.textContent = ''; this.$.live.textContent = '';
      this.$.steps.forEach(function (li) { li.className = ''; });
      this.$.layers.forEach(function (l) { l.classList.remove('is-lifted'); });
      this.$.hots.forEach(function (l) { l.classList.remove('is-hot'); });
      this.$.tedges.textContent = ''; this.$.nodes.textContent = ''; this.$.chips.textContent = ''; this.$.redges.textContent = '';
      this.$.save.textContent = '';
      this.$.tree.style.transform = ''; this.$.tree.style.opacity = '';
      this.$.counters.forEach(function (d) { d.textContent = '0'; });
      this.$.caption.classList.remove('is-swap');
      this.$.caption.textContent = CAPTION.idle();
      if (this.size) this._placeRoot();
    },

    _enqueue: function (item) { this.queue.push(item); this._pump(); },
    _pump: function () {
      if (this.qTimer || this.state === 'error') return;
      while (this.queue.length) {
        var it = this.queue[0];
        if (it.type === 'phase') {
          var ni = PHASES.indexOf(it.name), ci = PHASES.indexOf(this.cur);
          if (this.cur === 'done' || ni <= ci) { this.queue.shift(); continue; } // duplicate or backwards
        }
        var wait = this.cur ? this.curAt + MIN_PHASE - now() : 0;
        if (wait > 0) {
          var self = this;
          this.qTimer = setTimeout(function () { self.qTimer = null; self._pump(); }, wait + 4);
          return;
        }
        this.queue.shift();
        if (it.type === 'phase') this._applyPhase(it.name); else if (it.type === 'done') this._applyDone(it.stats);
      }
    },

    _applyPhase: function (name) {
      var idx = PHASES.indexOf(name), prevIdx = PHASES.indexOf(this.cur);
      this.cur = name; this.curAt = now();
      this._attr('phase', name);
      this.$.steps.forEach(function (li, i) {
        if (i < idx) li.className = i === prevIdx || li.classList.contains('is-done') ? 'is-done' : 'is-skipped';
        else li.className = i === idx ? 'is-active' : '';
      });
      this._caption(CAPTION[name](this.host));
      this.el.setAttribute('data-loaded', '');
      if (name === 'views') this._liftLayers();
      if (name !== 'enrich') this._stopEnrich();
      this._sync();
    },

    _applyDone: function (stats) {
      var t = this.tree ? this.tree.stats : {};
      var s = {
        views: num(stats.views, t.views), controls: num(stats.controls, t.controls),
        hidden: num(stats.hidden, t.hidden), danger: num(stats.danger, t.danger)
      };
      this.finalStats = s;
      var lastIdx = PHASES.indexOf(this.cur);
      this.$.steps.forEach(function (li, i) {
        if (i === lastIdx || li.classList.contains('is-active')) li.className = 'is-done';
        else if (!li.classList.contains('is-done')) li.className = 'is-skipped';
      });
      this.cur = 'done'; this.curAt = now();
      this._attr('phase', 'done'); this._attr('state', 'done');
      this._stopEnrich();
      this.$.layers.forEach(function (l) { l.classList.remove('is-lifted'); });
      this._countUp(s);
      this._sync();
    },

    _caption: function (text) {
      var c = this.$.caption;
      if (c.textContent === text) return;
      if (this.reduced || !c.textContent) { c.textContent = text; return; }
      c.classList.add('is-swap');
      clearTimeout(this.capT);
      this.capT = setTimeout(function () { c.textContent = text; c.classList.remove('is-swap'); }, 200);
    },

    _liftLayers: function () {
      // A cursor clicks each opener (tab, button, accordion row) and its hidden layer pops out.
      var self = this, el = this.el, R = this.reduced;
      var steps = [
        { hot: 'h0', layer: 'l0', x: 92, y: 133 },
        { hot: 'h1', layer: 'l1', x: 56, y: 107 },
        { hot: 'h2', layer: 'l2', x: 200, y: 195 }
      ];
      var cur = el.querySelector('.wf-cursor'), arrow = el.querySelector('.wf-arrow'), ring = el.querySelector('.wf-click');
      var push = function (a) { if (a) self.anims.push(a); return a; };
      var pos = { x: 250, y: 236 }, gap = R ? 420 : 640, t = 150;
      if (!R) push(anim(cur, [{ opacity: 0 }, { opacity: 1 }], { duration: 250, delay: 100, fill: 'forwards' }));
      steps.forEach(function (st, i) {
        var at = t + i * gap;
        if (!R) {
          push(anim(cur, [{ transform: 'translate(' + pos.x + 'px,' + pos.y + 'px)' }, { transform: 'translate(' + st.x + 'px,' + st.y + 'px)' }],
            { duration: 380, delay: at, easing: 'cubic-bezier(.6,0,.2,1)', fill: 'forwards', composite: 'replace' }));
          push(anim(arrow, [{ transform: 'scale(1)' }, { transform: 'scale(.78)' }, { transform: 'scale(1)' }], { duration: 220, delay: at + 380, easing: 'ease-in-out', fill: 'none' }));
          push(anim(ring, [{ transform: 'scale(.2)', opacity: .9 }, { transform: 'scale(1.6)', opacity: 0 }], { duration: 480, delay: at + 400, easing: OUT, fill: 'none' }));
        }
        pos = st;
        self._later(function () {
          if (self.cur !== 'views') return;
          var hot = el.querySelector('.wf-hot.' + st.hot); if (hot) hot.classList.add('is-hot');
        }, at + (R ? 0 : 380));
        self._later(function () {
          var l = el.querySelector('.wf-layer.' + st.layer); if (!l || self.cur === 'done' || self.state === 'error') return;
          var hot = el.querySelector('.wf-hot.' + st.hot); if (hot) hot.classList.remove('is-hot');
          l.classList.add('is-lifted');
          if (R) return;
          var dx = l.style.getPropertyValue('--dx'), dy = l.style.getPropertyValue('--dy');
          push(anim(l, [
            { transform: 'translate(0px,0px) scale(.9)', opacity: 0 },
            { transform: 'translate(' + dx + ',' + dy + ') scale(1) rotate(-2.5deg)', opacity: 1, offset: 0.35 },
            { transform: 'translate(' + dx + ',' + dy + ') scale(1) rotate(0deg)', opacity: 1 }
          ], { duration: 900, easing: BOUNCE, fill: 'none' }));
        }, at + (R ? 120 : 470));
      });
      if (!R) push(anim(cur, [{ opacity: 1 }, { opacity: 0 }], { duration: 300, delay: t + steps.length * gap + 200, fill: 'forwards', composite: 'replace' }));
    },

    /* ----- drives tree-side visuals from (phase, tree, save) state ----- */
    _sync: function () {
      if (this.revealing) return; // resumes when the reveal finishes
      var p = this.cur;
      if (p === 'enrich' && this.treeDrawn) this._startEnrich();
      if ((p === 'save') && this.saveState === 'none') this._runSave();
      if (p === 'done') {
        if (this.saveState === 'none' || this.saveState === 'saving' || this.saveState === 'stored') this._finishSave();
      }
      this._attr('tree', this.treeDrawn ? (this.saveState === 'saving' || this.saveState === 'stored' ? 'hidden' : 'shown') : null);
    },

    _measure: function () {
      var r = this.$.graph.getBoundingClientRect();
      var w = Math.max(240, Math.round(r.width)), h = Math.max(200, Math.round(r.height));
      var changed = Math.abs(w - this.size.w) > 1 || Math.abs(h - this.size.h) > 1;
      this.size = { w: w, h: h };
      this.$.g.setAttribute('viewBox', '0 0 ' + w + ' ' + h);
      this.$.g.setAttribute('width', w); this.$.g.setAttribute('height', h);
      return changed;
    },
    _onResize: function () {
      if (!this._measure()) return;
      if (this.revealing) { this.resizePending = true; return; }
      if (this.treeDrawn) this._renderTree(false); else this._placeRoot();
      if (this.saveState === 'saving' || this.saveState === 'stored') this._drawSaveStatic();
    },
    _rootPos: function () {
      var narrow = this.size.w < 460;
      return { x: narrow ? 18 : 24, y: this.layoutCenter || this.size.h / 2 };
    },
    _placeRoot: function () {
      var p = this._rootPos();
      this.$.root.setAttribute('transform', 'translate(' + p.x + ',' + p.y + ')');
    },

    /* ----- layout ----- */
    _layout: function () {
      var W = this.size.w, H = this.size.h, narrow = W < 460;
      var D = narrow ? 2 : 3, rowH = narrow ? 22 : 20;
      var top = 50, bottom = 36;
      var R = Math.max(4, Math.floor((H - top - bottom) / rowH));
      var mk = function (n, depth, parent) { return { n: n, depth: depth, parent: parent, kids: [] }; };
      var roots = this.tree.roots.slice(), disp;
      if (roots.length > R) {
        var rest = roots.slice(R - 1);
        disp = roots.slice(0, R - 1).map(function (n) { return mk(n, 0, null); });
        disp.push({ more: rest.length, represented: rest, depth: 0, parent: null, kids: [] });
      } else disp = roots.map(function (n) { return mk(n, 0, null); });
      var count = disp.length, leaves = disp.length;
      var cand = disp.filter(function (d) { return d.n && d.n.kids.length; });
      var score = function (d) {
        var hid = d.n.kids.filter(function (k) { return HIDDEN_KINDS[k.v.kind] && k.v.kind !== 'menu'; }).length;
        return (d.n.desc + hid * 2) * (1 + d.depth * 0.6) - (d.n.v.kind === 'section' ? 4 : 0);
      };
      while (cand.length) {
        cand.sort(function (a, b) { return score(b) - score(a); });
        var d = cand.shift();
        if (d.depth >= D - 1) continue;
        var k = d.n.kids.length, avail = R - leaves, navail = MAX_NODES - count, s;
        if (k - 1 <= avail && k <= navail) s = k;
        else { s = Math.min(avail, navail - 1, k - 1); if (s < 1) continue; }
        var kids = d.n.kids.slice(0, s).map(function (n) { return mk(n, d.depth + 1, d); });
        if (s < k) kids.push({ more: k - s, represented: d.n.kids.slice(s), depth: d.depth + 1, parent: d, kids: [] });
        d.kids = kids; leaves += kids.length - 1; count += kids.length;
        kids.forEach(function (c) { if (c.n && c.n.kids.length) cand.push(c); });
      }
      // y positions: leaves in DFS order.
      var used = 1, order = [], li = 0;
      var totalH = leaves * rowH;
      var y0 = Math.max(top, top + (H - top - bottom - totalH) / 2) + rowH / 2;
      var walk = function (d) {
        order.push(d); used = Math.max(used, d.depth + 1);
        if (d.kids.length) { d.kids.forEach(walk); d.y = (d.kids[0].y + d.kids[d.kids.length - 1].y) / 2; }
        else { d.y = y0 + (li++) * rowH; }
      };
      disp.forEach(walk);
      var root = { x: narrow ? 18 : 24 };
      var colStart = root.x + (narrow ? 24 : 30);
      var colW = Math.min(narrow ? 190 : 236, (W - colStart - 16) / used);
      order.forEach(function (d) { d.x = colStart + d.depth * colW; });
      this.layoutCenter = disp.length ? (disp[0].y + disp[disp.length - 1].y) / 2 : H / 2;
      // Aggregate controls & hidden descendants into displayed nodes.
      order.forEach(function (d) {
        if (d.more) { d.ctrls = []; return; }
        var c = d.n.ctrls.slice(), hiddenDesc = 0;
        if (!d.kids.length) { d.n.kids.forEach(function (k) { allCtrls(k, c); }); hiddenDesc = d.n.desc; }
        else d.kids.forEach(function (kd) { if (kd.more) kd.represented.forEach(function (r) { allCtrls(r, c); }); });
        d.ctrls = c; d.hiddenDesc = hiddenDesc;
      });
      return { disp: disp, order: order, colW: colW, narrow: narrow, W: W, H: H, rootX: root.x };
    },

    /* ----- tree rendering ----- */
    _renderTree: function (animate) {
      var self = this, $ = this.$;
      this.anims.forEach(function (a) { try { a.cancel(); } catch (e) {} }); this.anims = [];
      this._stopEnrich();
      this._measure();
      $.tedges.textContent = ''; $.nodes.textContent = ''; $.chips.textContent = ''; $.redges.textContent = '';
      $.tree.style.transform = ''; $.tree.style.opacity = '';
      if (!this.tree || !this.tree.roots.length) { this.treeDrawn = false; this._placeRoot(); return; }
      var L = this._layout();
      this.L = L;
      this._placeRoot();
      var rp = this._rootPos();
      $.graph.classList.add('has-tree');

      L.order.forEach(function (d) {
        var g = svg('g', { class: 'sv-node', transform: 'translate(' + d.x + ',' + d.y + ')' }, $.nodes);
        var inner = svg('g', { class: 'sv-in' }, g);
        d.g = g; d.inner = inner;
        var hidden = d.n && HIDDEN_KINDS[d.n.v.kind];
        if (d.more) {
          d.mark = svg('circle', { class: 'sv-mark is-more', r: 3.6 }, inner);
        } else if (hidden) {
          d.mark = svg('circle', { class: 'sv-mark is-hidden', r: 4.2 }, inner);
        } else {
          d.mark = svg('rect', { class: 'sv-mark is-page', x: -4.6, y: -4.6, width: 9.2, height: 9.2, rx: 2.6 }, inner);
        }
        var t = svg('text', { class: 'sv-label' + (d.depth ? ' is-sub' : '') + (d.more ? ' is-more' : ''), x: 10, y: 3.8 }, inner);
        var leaf = !d.kids.length;
        var nextX = d.x + L.colW;
        var maxLabel = leaf ? Math.max(L.colW - 34, Math.min(L.W - d.x - 64, 200)) : L.colW - 40;
        if (d.more) {
          t.textContent = '+' + d.more + ' more';
        } else {
          var title = String(d.n.v.title || d.n.v.id).replace(/\s+/g, ' ').trim();
          var main = svg('tspan', {}, t); main.textContent = title;
          var suffix = '';
          if (!L.narrow && hidden) suffix = ' ' + HIDDEN_KINDS[d.n.v.kind];
          if (d.hiddenDesc) suffix += '  +' + d.hiddenDesc;
          var sfx = null;
          if (suffix) { sfx = svg('tspan', { class: 'sv-kind' }, t); sfx.textContent = suffix; }
          fit(t, main, title, maxLabel);
        }
        var len = safeLen(t);
        d.labelEnd = d.x + 10 + len;
        // control dots
        var startX = 10 + len + 7, limit = (leaf ? L.W - 14 : nextX - 24) - d.x;
        var cap = Math.max(0, Math.min(8, Math.floor((limit - startX) / 5.4) + 1));
        var picks = pickDots(d.ctrls || [], cap);
        d.dots = [];
        if (picks.length) {
          var dg = svg('g', { class: 'sv-dots' }, inner);
          picks.forEach(function (c, i) {
            d.dots.push(svg('circle', { class: 'sv-dot' + (c.danger ? ' is-danger' : ''), cx: startX + i * 5.4, cy: 0.2, r: 1.8 }, dg));
          });
        }
        d.end = d.x + (picks.length ? startX + (picks.length - 1) * 5.4 + 2 : 10 + len) ;
      });
      // edges
      var curve = function (x1, y1, x2, y2) {
        var m = (x1 + x2) / 2;
        return 'M' + x1 + ' ' + y1 + 'C' + m + ' ' + y1 + ' ' + m + ' ' + y2 + ' ' + x2 + ' ' + y2;
      };
      L.disp.forEach(function (d) {
        d.edge = svg('path', { class: 'sv-edge is-root', d: curve(rp.x + 11, rp.y, d.x - 8, d.y), pathLength: 1 }, $.redges);
      });
      L.order.forEach(function (d) {
        if (!d.kids.length) return;
        var x1 = Math.min(d.end + 7, d.kids[0].x - 22);
        d.kids.forEach(function (k) {
          k.edge = svg('path', { class: 'sv-edge', d: curve(x1, d.y, k.x - 8, k.y), pathLength: 1 }, $.tedges);
        });
      });
      this.treeDrawn = true;
      this._relinkKeywords();
      if (animate) this._animateReveal(L); else { this._setLive(1); this._sync(); }
    },

    _animateReveal: function (L) {
      var self = this, R = this.reduced;
      this.revealing = true;
      var groups = [];
      L.order.forEach(function (d) { (groups[d.depth] = groups[d.depth] || []).push(d); });
      var n = L.order.length, dots = L.order.reduce(function (a, d) { return a + d.dots.length; }, 0);
      var total = Math.max(2600, Math.min(3800, 2200 + n * 30 + dots * 2));
      var slices = { 0: [0.04, 0.34], 1: [0.30, 0.58], 2: [0.52, 0.74] };
      var dotStart = 0.62, dotEnd = 0.9;
      var push = function (a) { if (a) self.anims.push(a); };
      // root pulse
      push(anim(this.$.root.querySelector('.sv-root-disc'), [{ transform: 'scale(1)' }, { transform: 'scale(1.18)' }, { transform: 'scale(1)' }], { duration: 520, easing: 'ease-in-out', fill: 'none' }));
      groups.forEach(function (list, depth) {
        var sl = slices[depth] || [0.6, 0.78];
        var span = (sl[1] - sl[0]) * total, step = list.length > 1 ? Math.min(140, span / list.length) : 0;
        list.forEach(function (d, i) {
          var at = sl[0] * total + i * step;
          if (R) at = sl[0] * total; // reduced: crossfade per depth
          if (d.edge) {
            if (R) push(anim(d.edge, [{ opacity: 0 }, { opacity: 1 }], { duration: 400, delay: at, easing: 'linear' }));
            else push(anim(d.edge, [{ strokeDashoffset: 1, opacity: 1 }, { strokeDashoffset: 0, opacity: 1 }], { duration: 460, delay: at, easing: OUT }));
            d.edge.style.strokeDasharray = R ? '' : '1 1';
            if (!R) {
              var e = d.edge;
              self._later(function () { e.classList.add('is-fresh'); }, at);
              self._later(function () { e.classList.remove('is-fresh'); }, at + 650);
            }
          }
          var at2 = at + (R ? 0 : 200);
          if (R) push(anim(d.inner, [{ opacity: 0 }, { opacity: 1 }], { duration: 400, delay: at2, easing: 'linear' }));
          else {
            push(anim(d.mark, [{ transform: 'scale(0) rotate(-90deg)' }, { transform: 'scale(1) rotate(0deg)' }], { duration: 800, delay: at2, easing: BOUNCE }));
            var lbl = d.inner.querySelector('.sv-label');
            push(anim(lbl, [{ opacity: 0, transform: 'translateX(-10px)' }, { opacity: 1, transform: 'translateX(0)' }], { duration: 640, delay: at2 + 60, easing: SPRING }));
          }
          // dots of this node
          var dAt = Math.max(at2 + 260, dotStart * total + (i / Math.max(1, list.length)) * (dotEnd - dotStart) * total * 0.6 + depth * 120);
          d.dots.forEach(function (dot, j) {
            if (R) push(anim(dot, [{ opacity: 0 }, { opacity: 1 }], { duration: 300, delay: dotStart * total, easing: 'linear' }));
            else push(anim(dot, [{ opacity: 0, transform: 'translateY(-5px) scale(0)' }, { opacity: 1, transform: 'translateY(0) scale(1)' }], { duration: 620, delay: dAt + j * 26, easing: BOUNCE }));
          });
        });
      });
      // live counter
      var t0 = now(), st = this.tree.stats;
      var tick = function () {
        var p = Math.min(1, (now() - t0) / total);
        self._setLive(p);
        if (p < 1) self.liveRaf = requestAnimationFrame(tick);
      };
      cancelAnimationFrame(this.liveRaf);
      this.liveRaf = requestAnimationFrame(tick);
      this._later(function () {
        self.revealing = false;
        if (self.resizePending) { self.resizePending = false; self._measure(); self._renderTree(false); return; }
        self._sync();
      }, total + 200);
    },

    _setLive: function (p) {
      var st = this.tree && this.tree.stats; if (!st) return;
      var e = 1 - Math.pow(1 - p, 2);
      var pages = Math.round(st.pages * Math.min(1, e * 2.2));
      var hidden = Math.round(st.hidden * Math.max(0, Math.min(1, (e - 0.3) / 0.45)));
      var ctr = Math.round(st.controls * Math.max(0, Math.min(1, (e - 0.55) / 0.4)));
      var parts = [plural(pages, 'page', 'pages')];
      if (hidden || p > 0.4) parts.push(this.size.w < 460 ? hidden + ' hidden' : plural(hidden, 'hidden view', 'hidden views'));
      if (ctr || p > 0.6) parts.push(plural(ctr, 'control', 'controls'));
      this.$.live.textContent = (this.size.w < 460 ? '' : 'Found ') + parts.join(', ');
    },

    /* ----- enrich: keywords fade in beside the nodes they describe ----- */
    _relinkKeywords: function () {
      var L = this.L; if (!L || !this.tree) return;
      var self = this;
      L.order.forEach(function (d) {
        if (!d.n) return;
        var fresh = self.tree.byId.get(d.n.v.id);
        var kws = fresh && Array.isArray(fresh.v.keywords) ? fresh.v.keywords : [];
        var title = String(d.n.v.title || '').toLowerCase();
        d.kws = kws.map(String).filter(function (k) { k = k.toLowerCase().trim(); return k && k !== title && title.indexOf(k) < 0 && k.length <= 26; });
      });
      if (this.enriching) { this._stopEnrich(); this._startEnrich(); }
    },
    _startEnrich: function () {
      if (this.enriching || !this.L) return;
      this.enriching = true;
      var self = this, L = this.L, $ = this.$;
      $.chips.textContent = '';
      // Every visible part gets "understood" in reading order.
      var parts = L.order.filter(function (d) { return d.n; });
      var span = Math.min(1800, parts.length * 60);
      parts.forEach(function (d, i) {
        self._later(function () {
          if (!self.enriching) return;
          d.g.classList.add('is-known');
          if (!self.reduced) self.anims.push(anim(d.mark, [{ transform: 'scale(1)' }, { transform: 'scale(1.35)' }, { transform: 'scale(1)' }], { duration: 420, easing: 'ease-in-out', fill: 'none' }));
        }, (i / Math.max(1, parts.length)) * span);
      });
      // Keyword chips: leaves with room to their right.
      var slots = [];
      parts.forEach(function (d) {
        if (!d.kws || !d.kws.length || d.kids.length) return;
        slots.push(d);
      });
      var maxChips = L.narrow ? 4 : 8;
      // spread picks through the list
      var picked = [];
      if (slots.length <= maxChips) picked = slots;
      else for (var i = 0; i < maxChips; i++) picked.push(slots[Math.floor(i * slots.length / maxChips)]);
      this.chipSlots = picked.map(function (d, i) { return { d: d, k: 0, at: i }; });
      var place = function (slot, first) {
        var d = slot.d, word = d.kws[slot.k % d.kws.length];
        var x = d.end + 10, y = d.y;
        var g = svg('g', { class: 'sv-chip', transform: 'translate(' + x + ',' + y + ')' });
        var r = svg('rect', { y: -8, height: 16, rx: 8 }, g);
        var t = svg('text', { x: 8, y: 3.4 }, g); t.textContent = word;
        $.chips.appendChild(g);
        var w = safeLen(t) + 16;
        if (x + w > L.W - 8) {
          // too long: try the shortest keyword
          var short = d.kws.slice().sort(function (a, b) { return a.length - b.length; })[0];
          t.textContent = short; w = safeLen(t) + 16;
          if (x + w > L.W - 8) { g.remove(); return null; }
        }
        r.setAttribute('width', w);
        var a = self.reduced ? anim(g, [{ opacity: 0 }, { opacity: 1 }], { duration: 400, easing: 'linear' })
          : anim(g, [{ opacity: 0, transform: 'translate(' + (x - 6) + 'px,' + y + 'px)' }, { opacity: 1, transform: 'translate(' + x + 'px,' + y + 'px)' }], { duration: 520, delay: first ? slot.at * 140 : 0 });
        if (a) self.anims.push(a);
        return g;
      };
      this.chipSlots.forEach(function (s) { s.g = place(s, true); });
      // Cycle through each part's keywords while enrichment runs.
      this.enrichIv = setInterval(function () {
        if (!self.enriching) return;
        self.chipSlots.forEach(function (s, i) {
          if (!s.g || s.d.kws.length < 2) return;
          self._later(function () {
            if (!self.enriching) return;
            var old = s.g;
            var f = anim(old, [{ opacity: 1 }, { opacity: 0 }], { duration: 220, easing: 'ease-in', fill: 'forwards', composite: 'replace' });
            var fin = function () { old.remove(); if (self.enriching) { s.k++; s.g = place(s, false); } };
            if (f) f.onfinish = fin; else fin();
          }, i * 90);
        });
      }, 1700);
    },
    _stopEnrich: function () {
      this.enriching = false;
      clearInterval(this.enrichIv); this.enrichIv = null;
    },

    /* ----- save: the tree condenses into a token that drops into a cloud ----- */
    _savePos: function () {
      var W = this.size.w, H = this.size.h;
      return { x: W / 2, ty: H * 0.36, cy: H * 0.6 };
    },
    _buildSave: function () {
      var $ = this.$, P = this._savePos();
      $.save.textContent = '';
      var cloud = svg('g', { class: 'sv-cloud', transform: 'translate(' + P.x + ',' + P.cy + ')' }, $.save);
      var cin = svg('g', { class: 'sv-cin' }, cloud);
      svg('path', { class: 'sv-cloud-body', d: 'M-30 22h60a17 17 0 0 0 2.4-33.8 25 25 0 0 0-47.6-6.4A19 19 0 0 0-30 22z' }, cin);
      var arrow = svg('g', { class: 'sv-cloud-arrow' }, cin);
      svg('path', { d: 'M0 12V-3M-5.5 2.5L0-3l5.5 5.5' }, arrow);
      var ck = svg('path', { class: 'sv-cloud-check', d: 'M-7 3.5l4.5 4.5L8-3', pathLength: 1 }, cin);
      var burst = svg('g', { class: 'sv-burst' }, cloud);
      var sparks = [];
      for (var i = 0; i < 9; i++) {
        var a = -Math.PI * (0.08 + 0.84 * i / 8);
        sparks.push({ el: svg('circle', { class: 'sv-spark' + (i % 3 === 1 ? ' is-alt' : ''), r: i % 2 ? 2 : 2.8, cy: -14 }, burst), a: a });
      }
      var token = svg('g', { class: 'sv-token', transform: 'translate(' + P.x + ',' + P.ty + ')' }, $.save);
      var tin = svg('g', { class: 'sv-tin' }, token);
      svg('rect', { x: -46, y: -15, width: 92, height: 30, rx: 15 }, tin);
      var gl = svg('g', { class: 't-glyph', transform: 'translate(-30,0)' }, tin);
      svg('path', { d: 'M-4 0h3M-1-5v10M-1-5h4M-1 0h4M-1 5h4' }, gl);
      svg('circle', { class: 't-dot', cx: -5, cy: 0, r: 1.7 }, gl);
      var tx = svg('text', { x: -20, y: 3.8 }, tin); tx.textContent = 'Site map';
      this.saveEls = { cloud: cloud, cin: cin, token: token, tin: tin, arrow: arrow, check: ck, sparks: sparks, P: P };
    },
    _runSave: function () {
      var self = this, R = this.reduced;
      this.saveState = 'saving';
      this._buildSave();
      var S = this.saveEls, P = S.P, $ = this.$;
      var push = function (a) { if (a) self.anims.push(a); return a; };
      var cx = P.x, cy = P.ty;
      var t1 = 0;
      this.condense = [];
      if (this.treeDrawn && this.L) {
        if (R) push(anim($.tree, [{ opacity: 1 }, { opacity: 0 }], { duration: 400, easing: 'linear' }));
        else {
          // Every part of the map gets pulled into the token, nearest first.
          var nodes = this.L.order.slice().sort(function (a, b) { return Math.hypot(a.x - cx, a.y - cy) - Math.hypot(b.x - cx, b.y - cy); });
          nodes.forEach(function (d, i) {
            var a = anim(d.inner, [
              { transform: 'translate(0px,0px) scale(1)', opacity: 1 },
              { transform: 'translate(' + (cx - d.x) + 'px,' + (cy - d.y) + 'px) scale(.15)', opacity: 0 }
            ], { duration: 520, delay: i * Math.min(16, 420 / nodes.length), easing: IN, fill: 'forwards', composite: 'replace' });
            if (a) { push(a); self.condense.push(a); }
          });
          push(anim($.tedges, [{ opacity: 1 }, { opacity: 0 }], { duration: 260, easing: 'linear' }));
          push(anim($.chips, [{ opacity: 1 }, { opacity: 0 }], { duration: 200, easing: 'linear' }));
          t1 = 640;
        }
        push(anim($.redges, [{ opacity: 1 }, { opacity: 0 }], { duration: 260, easing: 'linear' }));
        if (R) t1 = 300;
      }
      push(anim($.root, [{ opacity: 1 }, { opacity: 0 }], { duration: 260, easing: 'linear' }));
      if (R) {
        push(anim(S.token, [{ opacity: 0 }, { opacity: 1 }], { duration: 400, delay: t1, easing: 'linear' }));
        push(anim(S.cloud, [{ opacity: 0 }, { opacity: 1 }], { duration: 400, delay: t1, easing: 'linear' }));
        push(anim(S.token, [{ opacity: 1 }, { opacity: 0 }], { duration: 400, delay: t1 + 900, easing: 'linear', fill: 'forwards', composite: 'replace' }));
      } else {
        // token pops out of the swirl with a squash
        push(anim(S.tin, [
          { transform: 'scale(.2)', opacity: 0 },
          { transform: 'scale(1.18, .86)', opacity: 1, offset: 0.35 },
          { transform: 'scale(.94, 1.06)', offset: 0.6 },
          { transform: 'scale(1)', opacity: 1 }
        ], { duration: 620, delay: t1 - 120, easing: 'ease-out' }));
        // cloud floats up
        push(anim(S.cin, [{ transform: 'translateY(16px) scale(.7)', opacity: 0 }, { transform: 'translateY(0) scale(1)', opacity: 1 }], { duration: 760, delay: t1 + 120, easing: BOUNCE }));
        // little hop, then fall into the cloud
        var dy = P.cy - P.ty, d0 = t1 + 700;
        push(anim(S.token, [
          { transform: 'translate(' + cx + 'px,' + cy + 'px)', opacity: 1, easing: 'cubic-bezier(.2,.6,.4,1)' },
          { transform: 'translate(' + cx + 'px,' + (cy - 14) + 'px) rotate(-6deg)', opacity: 1, offset: 0.3, easing: 'cubic-bezier(.6,0,.9,.5)' },
          { transform: 'translate(' + cx + 'px,' + (cy + dy * 0.85) + 'px) scale(.5) rotate(4deg)', opacity: 1, offset: 0.88 },
          { transform: 'translate(' + cx + 'px,' + (cy + dy) + 'px) scale(.3)', opacity: 0 }
        ], { duration: 760, delay: d0 }));
        var land = d0 + 700;
        push(anim(S.cin, [{ transform: 'scale(1)' }, { transform: 'scale(1.16, .84)' }, { transform: 'scale(.95, 1.05)' }, { transform: 'scale(1)' }],
          { duration: 560, delay: land, easing: 'ease-out', fill: 'none', composite: 'add' }));
        this._burst(land + 40);
      }
      this._later(function () {
        if (self.saveState !== 'saving') return;
        self.saveState = 'stored';
        S.cloud.classList.add('is-uploading');
        self._sync();
      }, t1 + (R ? 1300 : 1500));
      this._attr('tree', 'hidden');
    },
    _burst: function (delay) {
      var self = this, S = this.saveEls; if (!S || this.reduced) return;
      S.sparks.forEach(function (sp, i) {
        var r = 30 + (i % 3) * 9;
        var a = anim(sp.el, [
          { transform: 'translate(0px,0px) scale(.4)', opacity: 0 },
          { transform: 'translate(' + (Math.cos(sp.a) * r * 0.6) + 'px,' + (Math.sin(sp.a) * r * 0.6) + 'px) scale(1)', opacity: 1, offset: 0.35 },
          { transform: 'translate(' + (Math.cos(sp.a) * r) + 'px,' + (Math.sin(sp.a) * r + 6) + 'px) scale(.3)', opacity: 0 }
        ], { duration: 720, delay: delay + (i % 3) * 30, easing: 'cubic-bezier(.2,.8,.4,1)', fill: 'none' });
        if (a) self.anims.push(a);
      });
    },
    _drawSaveStatic: function () {
      // after a resize mid-save: redraw token/cloud at the new center, no motion
      this.anims.forEach(function (a) { try { a.finish(); } catch (e) {} });
      this._buildSave();
      this.saveEls.token.style.opacity = this.saveState === 'stored' ? '0' : '1';
      if (this.saveState === 'stored') this.saveEls.cloud.classList.add('is-uploading');
      this.$.tree.style.opacity = '0';
    },
    _finishSave: function () {
      var self = this, R = this.reduced, $ = this.$;
      var prior = this.saveState;
      this.saveState = 'saved';
      var S = this.saveEls;
      var push = function (a) { if (a) self.anims.push(a); return a; };
      var delay = prior === 'saving' && S ? 900 : 0; // let the drop land first
      this._later(function () {
        $.tree.style.opacity = '';
        if (S) {
          S.cloud.classList.remove('is-uploading');
          S.cloud.classList.add('is-done');
          if (!R) {
            push(anim(S.check, [{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], { duration: 420, easing: OUT }));
            push(anim(S.cin, [{ transform: 'translateY(0)' }, { transform: 'translateY(-10px) scale(1.06)' }, { transform: 'translateY(0)' }],
              { duration: 520, delay: 120, easing: 'ease-in-out', fill: 'none', composite: 'add' }));
            self._burst(320);
          }
          push(anim(S.cloud, [{ opacity: 1 }, { opacity: 0 }], { duration: 380, delay: 900, easing: 'linear', fill: 'forwards' }));
        }
        var back = S ? 1000 : 0;
        if (self.treeDrawn && self.L && prior !== 'none') {
          // drop the condense/fade animations, then the map springs back out of the cloud
          self.anims.forEach(function (a) {
            var tg = a.effect && a.effect.target;
            if (tg === $.tree || tg === $.tedges || tg === $.redges || tg === $.chips || (self.condense && self.condense.indexOf(a) >= 0)) try { a.cancel(); } catch (e) {}
          });
          var P = S ? S.P : { x: self.size.w / 2, cy: self.size.h / 2 };
          if (R) push(anim($.tree, [{ opacity: 0 }, { opacity: 1 }], { duration: 450, delay: back, easing: 'linear' }));
          else {
            self.L.order.forEach(function (d, i) {
              push(anim(d.inner, [
                { transform: 'translate(' + (P.x - d.x) + 'px,' + (P.cy - d.y) + 'px) scale(.2)', opacity: 0 },
                { transform: 'translate(0px,0px) scale(1)', opacity: 1 }
              ], { duration: 820, delay: back + i * 18, easing: SPRING }));
            });
            push(anim($.tedges, [{ opacity: 0 }, { opacity: 1 }], { duration: 500, delay: back + 450, easing: 'linear' }));
          }
          push(anim($.redges, [{ opacity: 0 }, { opacity: 1 }], { duration: 500, delay: back + 450, easing: 'linear' }));
          $.g.querySelectorAll('.sv-node.is-known').forEach(function (n) { n.classList.add('is-settled'); });
        }
        self.anims.forEach(function (a) { if (a.effect && a.effect.target === $.root) try { a.cancel(); } catch (e) {} });
        if (prior !== 'none') push(anim($.root, [{ opacity: 0, transform: $.root.getAttribute('transform').replace(/translate\(([^,]+),([^)]+)\)/, 'translate($1px,$2px) scale(0)') },
          { opacity: 1, transform: $.root.getAttribute('transform').replace(/translate\(([^,]+),([^)]+)\)/, 'translate($1px,$2px) scale(1)') }], { duration: 700, delay: back, easing: BOUNCE, fill: 'backwards' }));
        self._later(function () { $.graph.classList.add('is-saved'); self._attr('tree', self.treeDrawn ? 'shown' : null); }, back + 300);
      }, delay);
    },

    _countUp: function (s) {
      var self = this, keys = ['views', 'hidden', 'controls', 'danger'];
      var els = {}; this.$.counters.forEach(function (d) { els[d.dataset.k] = d; });
      if (this.reduced) { keys.forEach(function (k) { els[k].textContent = s[k]; }); return; }
      var t0 = now() + 250, dur = 1100;
      cancelAnimationFrame(this.countRaf);
      var tick = function () {
        var p = Math.max(0, Math.min(1, (now() - t0) / dur));
        var e = 1 - Math.pow(1 - p, 4);
        keys.forEach(function (k, i) {
          var pi = Math.max(0, Math.min(1, (now() - t0 - i * 90) / dur)), ei = 1 - Math.pow(1 - pi, 4);
          els[k].textContent = Math.round(s[k] * ei);
        });
        if (p < 1 || e < 1) self.countRaf = requestAnimationFrame(tick);
        else keys.forEach(function (k) { els[k].textContent = s[k]; });
      };
      this.countRaf = requestAnimationFrame(tick);
    }
  };

  function num(a, b) { a = Number(a); if (isFinite(a) && a >= 0) return Math.round(a); b = Number(b); return isFinite(b) ? b : 0; }
  function safeLen(t) { try { return t.getComputedTextLength(); } catch (e) { return (t.textContent || '').length * 6; } }
  function fit(t, main, title, max) {
    if (safeLen(t) <= max) return;
    var lo = 1, hi = title.length, best = 1;
    while (lo <= hi) {
      var mid = (lo + hi) >> 1;
      main.textContent = title.slice(0, mid).trimEnd() + '…';
      if (safeLen(t) <= max) { best = mid; lo = mid + 1; } else hi = mid - 1;
    }
    main.textContent = title.slice(0, best).trimEnd() + '…';
  }
  function pickDots(ctrls, cap) {
    if (ctrls.length <= cap) return ctrls;
    var danger = ctrls.filter(function (c) { return c && c.danger; }).slice(0, Math.ceil(cap / 2));
    var rest = ctrls.filter(function (c) { return !(c && c.danger); }).slice(0, cap - danger.length);
    var keep = new Set(danger.concat(rest));
    return ctrls.filter(function (c) { return keep.has(c); });
  }

  window.ScanViz = {
    mount: function (el, opts) {
      if (typeof el === 'string') el = document.querySelector(el);
      if (!el) throw new Error('ScanViz.mount: element not found');
      if (el.__scanviz) { el.__scanviz._reset(); if (el.__scanviz.ro) el.__scanviz.ro.disconnect(); }
      var v = new Viz(el, opts);
      el.__scanviz = v;
      return v;
    },
    version: '1.0.0'
  };
})();
