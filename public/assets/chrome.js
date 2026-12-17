// Shared page chrome for Be the Dictator: theme toggle, mobile menu, Supreme Mode, scroll reveal.
// Include with <script src="/assets/chrome.js" defer></script>. Every piece is optional: missing elements are skipped.
// Public API: window.pxoChrome = { applySupreme(on), isSupreme(), setTheme(t) }.
// Supreme Mode fires a `pxo:supreme` event on document ({detail: {on}}) so pages can re-render their own text.
(() => {
  const $ = (id) => document.getElementById(id);
  const root = document.documentElement;
  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const store = {
    get(k) { try { return localStorage.getItem(k) || ''; } catch { return ''; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch {} },
  };

  // ---- Theme: follows the system, with a manual override (localStorage pxo-theme) ----
  const sysDark = matchMedia('(prefers-color-scheme: dark)');
  let theme = store.get('pxo-theme');
  function applyTheme(t) {
    if (t === 'light' || t === 'dark') root.dataset.theme = t; else delete root.dataset.theme;
    root.dataset.dark = (t === 'light' || t === 'dark' ? t === 'dark' : sysDark.matches) ? '1' : '0';
  }
  applyTheme(theme);
  sysDark.addEventListener?.('change', () => applyTheme(theme));
  $('theme-btn')?.addEventListener('click', () => {
    theme = root.dataset.dark === '1' ? 'light' : 'dark';
    applyTheme(theme);
    store.set('pxo-theme', theme);
  });

  // ---- Mobile menu ----
  const navToggle = $('nav-toggle');
  const mobileMenu = $('mobile-menu');
  if (navToggle && mobileMenu) {
    const setOpen = (open) => { mobileMenu.hidden = !open; navToggle.setAttribute('aria-expanded', String(open)); };
    navToggle.addEventListener('click', () => setOpen(mobileMenu.hidden));
    mobileMenu.addEventListener('click', (e) => { if (e.target.closest('a')) setOpen(false); });
    addEventListener('keydown', (e) => { if (e.key === 'Escape' && !mobileMenu.hidden) { setOpen(false); navToggle.focus(); } });
    matchMedia('(min-width: 921px)').addEventListener?.('change', (e) => { if (e.matches) setOpen(false); });
  }

  // ---- Current page marker in the nav (pages may also hard-code aria-current) ----
  const here = location.pathname.replace(/index\.html$/, '');
  document.querySelectorAll('.nav-links a, .mobile-menu a').forEach((a) => {
    const href = a.getAttribute('href') || '';
    if (!href.startsWith('/') || href.includes('#') || a.classList.contains('btn')) return;
    if (href !== '/' && href === here) a.setAttribute('aria-current', 'page');
  });

  // ---- Supreme Mode: swaps text on [data-supreme] elements (localStorage pxo-supreme) ----
  const toggle = $('supreme-toggle');
  const status = $('supreme-status');
  const toast = $('supreme-toast');
  const toastMsg = $('supreme-toast-msg');
  let toastTimer = 0;
  let supreme = store.get('pxo-supreme') === '1';
  function applySupreme(on, announce = false) {
    supreme = !!on;
    root.dataset.supremeMode = supreme ? '1' : '0';
    document.querySelectorAll('body [data-supreme]').forEach((el) => {
      if (el.dataset.normal === undefined) el.dataset.normal = el.textContent;
      el.textContent = supreme ? el.dataset.supreme : el.dataset.normal;
    });
    if (toggle) toggle.checked = supreme;
    if (status) status.textContent = supreme ? 'Supreme Mode (total obedience)' : 'Normal UX';
    if (announce && toast && toastMsg) {
      toastMsg.textContent = supreme
        ? 'Supreme Mode activated. Approval rating: mandatory.'
        : 'Normal UX restored. The populace remains mildly pleased.';
      toast.hidden = false;
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => { toast.hidden = true; }, 3200);
    }
    document.dispatchEvent(new CustomEvent('pxo:supreme', { detail: { on: supreme } }));
  }
  applySupreme(supreme, false);
  toggle?.addEventListener('change', () => {
    store.set('pxo-supreme', toggle.checked ? '1' : '0');
    applySupreme(toggle.checked, true);
  });

  // ---- Scroll reveal for [data-reveal] ----
  const revealEls = [...document.querySelectorAll('[data-reveal]')];
  if (revealEls.length && !reduced() && 'IntersectionObserver' in window) {
    root.classList.add('reveal-ready');
    const io = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) { entry.target.classList.add('in'); io.unobserve(entry.target); }
      }
    }, { threshold: 0.1 });
    for (const el of revealEls) io.observe(el);
  }

  // ---- Demo video: show a fallback card when the video file is missing or fails to load ----
  document.querySelectorAll('[data-demo-video]').forEach((fig) => {
    try {
      const video = fig.querySelector('video');
      const fallback = fig.querySelector('.demo-video-fallback');
      if (!video || !fallback) return;
      let done = false;
      const showFallback = () => {
        if (done) return;
        done = true;
        try { video.pause(); } catch {}
        video.hidden = true;
        fallback.hidden = false;
      };
      video.addEventListener('error', showFallback, true);
      const src = video.querySelector('source')?.getAttribute('src') || video.getAttribute('src') || '/assets/video/demo.mp4';
      fetch(src, { method: 'HEAD' })
        .then((r) => { if (!r.ok) showFallback(); })
        .catch(showFallback);
    } catch {}
  });

  window.pxoChrome = { applySupreme, isSupreme: () => supreme, setTheme: (t) => { theme = t || ''; applyTheme(theme); store.set('pxo-theme', theme); } };
})();
