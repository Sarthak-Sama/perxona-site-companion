(function () {
  'use strict';
  var root = document.documentElement;
  function $(s, r) { return (r || document).querySelector(s); }
  function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
  function byId(id) { return document.getElementById(id); }

  /* ---------- toast ---------- */
  function toast(msg) {
    var box = byId('toasts'), t = document.createElement('div');
    t.className = 'toast'; t.setAttribute('role', 'status'); t.textContent = msg;
    box.appendChild(t);
    setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, 3500);
  }

  /* ---------- routing ---------- */
  function route() {
    var h = location.hash || '#/home';
    var secs = $$('section[data-route]');
    var match = secs.filter(function (s) { return s.getAttribute('data-route') === h; })[0];
    if (!match) { match = $('section[data-route="#/misc"]'); var p = byId('misc-path'); if (p) p.textContent = '(' + h + ')'; }
    secs.forEach(function (s) { s.hidden = s !== match; });
    $$('.sidebar a').forEach(function (a) {
      if (a.getAttribute('href') === h) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    var hd = $('h1', match);
    document.title = (hd ? hd.textContent + ' · ' : '') + 'Nimbus Cloud';
    closeMenus();
    window.scrollTo(0, 0);
  }
  window.addEventListener('hashchange', route);

  /* ---------- dropdowns / accordions / tabs ---------- */
  function setExpanded(btn, open) {
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    var p = byId(btn.getAttribute('aria-controls'));
    if (p) p.hidden = !open;
  }
  function closeMenus(except) {
    $$('.dd-trigger[aria-expanded="true"]').forEach(function (b) { if (b !== except) setExpanded(b, false); });
  }
  function selectTab(tab) {
    var list = tab.closest('[role="tablist"]');
    $$('[role="tab"]', list).forEach(function (t) {
      var on = t === tab;
      t.setAttribute('aria-selected', on ? 'true' : 'false');
      t.tabIndex = on ? 0 : -1;
      var p = byId(t.getAttribute('aria-controls'));
      if (p) p.hidden = !on;
    });
  }

  /* ---------- dialogs ---------- */
  var lastOpener = null;
  function openDialog(d, opener) {
    lastOpener = opener || null;
    d.hidden = false;
    var f = $('input:not([type=hidden]), select, button:not([aria-label="Close"])', $('.modal-body', d) || d);
    if (f) try { f.focus(); } catch (e) {}
  }
  function closeDialog(d) {
    d.hidden = true;
    if (lastOpener && document.contains(lastOpener)) try { lastOpener.focus(); } catch (e) {}
  }

  /* ---------- appearance ---------- */
  function setTheme(dark) { root.setAttribute('data-theme', dark ? 'dark' : 'light'); }
  var switchEffects = {
    'theme-dark-mode': function (on) { setTheme(on); },
    'a11y-reduce-motion': function (on) { root.classList.toggle('reduce-motion', on); },
    'a11y-high-contrast': function (on) { root.classList.toggle('high-contrast', on); },
    'a11y-underline-links': function (on) { root.classList.toggle('underline-links', on); },
    'appearance-show-promo': function (on) { var p = byId('promo-banner'); if (p) p.hidden = !on; }
  };

  /* ---------- store ---------- */
  var grid = byId('product-grid');
  function applyStore() {
    var cards = $$('.product', grid);
    var maxRaw = byId('f-filter-max-price').value.trim();
    var max = maxRaw === '' ? Infinity : parseFloat(maxRaw);
    if (isNaN(max)) max = Infinity;
    var brands = $$('#filter-drawer input[type=checkbox]:checked').map(function (c) {
      return c.getAttribute('data-op').replace('filter-brand-', '');
    });
    var shown = 0;
    cards.forEach(function (c) {
      var ok = parseFloat(c.dataset.price) <= max && (!brands.length || brands.indexOf(c.dataset.brand.toLowerCase()) > -1);
      c.hidden = !ok; if (ok) shown++;
    });
    var mode = byId('f-store-sort').value;
    var cmp = {
      'featured': function (a, b) { return a.dataset.order - b.dataset.order; },
      'price-asc': function (a, b) { return a.dataset.price - b.dataset.price; },
      'price-desc': function (a, b) { return b.dataset.price - a.dataset.price; },
      'weight-asc': function (a, b) { return a.dataset.weight - b.dataset.weight; }
    }[mode] || function () { return 0; };
    cards.sort(cmp).forEach(function (c) { grid.appendChild(c); });
    byId('store-count').textContent = shown + (shown === 1 ? ' laptop' : ' laptops');
    byId('store-empty').hidden = shown !== 0;
  }

  /* ---------- click delegation ---------- */
  document.addEventListener('click', function (e) {
    var t = e.target;
    if (!(t instanceof Element)) return;

    var dis = t.closest('[data-dismiss]');
    if (dis) { var x = $(dis.getAttribute('data-dismiss')); if (x) x.hidden = true; return; }

    var tab = t.closest('[role="tab"]');
    if (tab) { selectTab(tab); return; }

    var dd = t.closest('.dd-trigger');
    if (dd) {
      var open = dd.getAttribute('aria-expanded') !== 'true';
      closeMenus(dd); setExpanded(dd, open); return;
    }
    if (!t.closest('.dd') || t.closest('.dd-menu a')) closeMenus();

    var accT = t.closest('.acc-trigger');
    if (accT) { setExpanded(accT, accT.getAttribute('aria-expanded') !== 'true'); return; }

    var sw = t.closest('[role="switch"]');
    if (sw) {
      var on = sw.getAttribute('aria-checked') !== 'true';
      sw.setAttribute('aria-checked', on ? 'true' : 'false');
      var fx = switchEffects[sw.getAttribute('data-op')]; if (fx) fx(on);
      return;
    }

    var closer = t.closest('[data-close], [aria-label="Close"]');
    if (closer) { var dlg = closer.closest('[role="dialog"]'); if (dlg) closeDialog(dlg); return; }
    if (t.classList.contains('overlay') && t.getAttribute('role') === 'dialog') { closeDialog(t); return; }

    var op = t.closest('[data-op]');
    var opId = op && op.getAttribute('data-op');

    var tgt = t.closest('[data-target]');
    if (tgt) { var d = $(tgt.getAttribute('data-target')); if (d) openDialog(d, tgt); return; }

    if (!op) return;

    if (/^unblock-/.test(opId)) {
      var li = op.closest('li'), name = op.getAttribute('aria-label').replace(/^Unblock /, '');
      var ul = li.parentNode; li.parentNode.removeChild(li);
      var n = $$('li', ul).length;
      byId('blocked-count').textContent = n;
      byId('blocked-empty').hidden = n !== 0;
      toast('Unblocked ' + name);
    } else if (opId === 'billing-confirm') {
      var annual = byId('r-billing-annual').checked;
      var txt = annual ? 'Pro — Annual — ¥48,000/yr' : 'Pro — Monthly — ¥4,800/mo';
      $$('[data-plan-summary]').forEach(function (el) { el.textContent = txt; });
      closeDialog(byId('change-plan-modal'));
      toast('Plan updated: ' + txt);
    } else if (opId === 'key-create') {
      var nameEl = byId('f-key-name'), scope = byId('f-key-scope').value;
      var nm = nameEl.value.trim() || 'Untitled key';
      keyCount++;
      var chars = 'abcdef0123456789', k = '';
      for (var i = 0; i < 24; i++) k += chars[Math.floor(Math.random() * chars.length)];
      var tr = document.createElement('tr'); tr.id = 'key-row-new-' + keyCount;
      tr.innerHTML = '<td></td><td><code></code></td><td><span class="pill"></span></td><td>Nov 28, 2026</td><td><button type="button" class="btn btn-sm btn-outline" data-danger>Revoke</button></td>';
      tr.cells[0].textContent = nm; $('code', tr).textContent = 'nb_live_' + k; $('.pill', tr).textContent = scope;
      var rb = $('button', tr); rb.setAttribute('data-op', 'revoke-key-new-' + keyCount); rb.setAttribute('aria-label', 'Revoke key ' + nm);
      byId('keys-body').appendChild(tr);
      nameEl.value = '';
      closeDialog(byId('create-key-modal'));
      toast('API key "' + nm + '" created');
    } else if (/^revoke-key-/.test(opId)) {
      var row = op.closest('tr'); row.parentNode.removeChild(row); toast('Key revoked');
    } else if (opId === 'filter-apply') {
      applyStore(); closeDialog(byId('filter-drawer')); toast('Filters applied');
    } else if (opId === 'filter-reset') {
      byId('f-filter-max-price').value = '';
      $$('#filter-drawer input[type=checkbox]').forEach(function (c) { c.checked = false; });
      applyStore();
    } else if (opId === 'notifications-mute-all') {
      $$('#route-notifications input[type=checkbox]').forEach(function (c) { c.checked = false; });
    }
    var ts = op.getAttribute('data-toast');
    if (ts) toast(ts);
  });
  var keyCount = 0;

  /* ---------- input / change ---------- */
  function onField(e) {
    var op = e.target.getAttribute && e.target.getAttribute('data-op');
    if (!op) return;
    if (op === 'filter-max-price' || op === 'store-sort' || /^filter-brand-/.test(op)) applyStore();
    else if (op === 'appearance-accent') root.setAttribute('data-accent', e.target.value);
    else if (op === 'appearance-density') root.setAttribute('data-density', e.target.value);
    else if (op === 'appearance-radius') root.setAttribute('data-radius', e.target.value);
    else if (op === 'appearance-font-size') root.style.fontSize = e.target.value + 'px';
    else if (op === 'home-range') byId('home-range-caption').textContent = 'Showing the ' + e.target.options[e.target.selectedIndex].text.toLowerCase();
  }
  document.addEventListener('input', onField);
  document.addEventListener('change', onField);

  /* ---------- keyboard ---------- */
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') {
      var openD = $$('[role="dialog"]:not([hidden])');
      if (openD.length) closeDialog(openD[openD.length - 1]); else closeMenus();
    }
    var tab = e.target.closest && e.target.closest('[role="tab"]');
    if (tab && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
      var tabs = $$('[role="tab"]', tab.closest('[role="tablist"]'));
      var i = tabs.indexOf(tab) + (e.key === 'ArrowRight' ? 1 : -1);
      var nt = tabs[(i + tabs.length) % tabs.length]; selectTab(nt); nt.focus();
    }
  });

  route();
})();

/* ---------- access gate: operator.js (live LLM, TTS, Perxona) loads only after a valid access code ---------- */
(function () {
  'use strict';
  var KEY = 'btd-demo';
  function loadOperator() {
    if (document.querySelector('script[data-btd-operator]')) return;
    var s = document.createElement('script');
    s.src = '/sdk/operator.js';
    s.setAttribute('data-manifest', '/demo/manifest.json');
    s.setAttribute('data-voice-mode', 'eleven');
    s.setAttribute('data-voice', 'g7LVvkPWALzPxOQbF6OE');
    s.setAttribute('data-greeting', 'Hey! Want me to find something for you?');
    s.setAttribute('data-btd-operator', '');
    s.async = true;
    document.body.appendChild(s);
  }
  var seen = false;
  try { seen = sessionStorage.getItem(KEY) === '1'; } catch (e) {}
  // Local e2e scripts open /demo/?pxo-debug (or ?pxo-e2e); the bypass is honoured on localhost only.
  var local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
  if (seen || (local && /[?&]pxo-(debug|e2e)\b/.test(location.search))) { loadOperator(); return; }

  var gate = document.getElementById('btd-gate');
  if (!gate) { return; }
  gate.hidden = false;
  document.documentElement.classList.add('btd-gated');
  var form = document.getElementById('btd-gate-form'), input = document.getElementById('btd-gate-code'), err = document.getElementById('btd-gate-error');
  var btn = form.querySelector('button[type="submit"]'), busy = false;
  try { input.focus(); } catch (e) {}

  // Video fallback: hide the player and show the "still in the edit" note when the file is missing or errors.
  Array.prototype.forEach.call(gate.querySelectorAll('[data-demo-video]'), function (fig) {
    var video = fig.querySelector('video'), fb = fig.querySelector('.demo-video-fallback');
    if (!video || !fb) return;
    var fall = function () { video.hidden = true; fb.hidden = false; };
    video.addEventListener('error', fall, true);
    var src = video.querySelector('source');
    if (src) src.addEventListener('error', fall);
    fetch('/assets/video/demo.mp4', { method: 'HEAD' }).then(function (r) {
      if (!r.ok || !/video/i.test(r.headers.get('content-type') || '')) fall();
    }).catch(fall);
  });

  function showError(msg) { err.textContent = msg; err.hidden = false; }
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    if (busy) return;
    var code = input.value.trim();
    if (!code) { showError("That code isn't on the guest list."); return; }
    busy = true; btn.disabled = true; err.hidden = true;
    fetch('/api/demo-access', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: code }) })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { return { status: r.status, d: d }; }); })
      .then(function (res) {
        if (res.d && res.d.ok === true) {
          try { sessionStorage.setItem(KEY, '1'); } catch (e2) {}
          gate.hidden = true;
          document.documentElement.classList.remove('btd-gated');
          loadOperator();
        } else if (res.status === 503) {
          showError('The live demo is not open yet. Watch the newsreel or request early access.');
        } else {
          showError((res.d && res.d.error) || "That code isn't on the guest list.");
        }
      })
      .catch(function () { showError('Could not reach the palace gates. Try again in a moment.'); })
      .then(function () { busy = false; btn.disabled = false; });
  });
})();
