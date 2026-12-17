# Canonical page chrome

Every public page uses the same head, icon sprite, nav, footer and scripts. Paste the blocks below exactly. Do not restyle them per page: the CSS lives in `/assets/pages.css`, the behaviour in `/assets/chrome.js`.

## 1. Head

```html
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="color-scheme" content="light dark">
<title>PAGE TITLE | Be the Dictator</title>
<meta name="description" content="One plain sentence about the page.">
<link rel="canonical" href="https://bethedictator.example/PATH/">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Be the Dictator">
<meta property="og:title" content="PAGE TITLE | Be the Dictator">
<meta property="og:description" content="Same as the description.">
<meta property="og:url" content="https://bethedictator.example/PATH/">
<meta property="og:image" content="https://bethedictator.example/assets/blob.svg">
<meta name="twitter:card" content="summary">
<meta name="twitter:title" content="PAGE TITLE | Be the Dictator">
<meta name="twitter:description" content="Same as the description.">
<meta name="twitter:image" content="https://bethedictator.example/assets/blob.svg">
<link rel="icon" href="/assets/blob.svg" type="image/svg+xml">
<script>
  try {
    const t = localStorage.getItem('pxo-theme');
    if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t;
    const sys = matchMedia('(prefers-color-scheme: dark)').matches;
    document.documentElement.dataset.dark = (t ? t === 'dark' : sys) ? '1' : '0';
  } catch {}
</script>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="/assets/theme.css">
<link rel="stylesheet" href="/assets/pages.css">
<!-- page-specific stylesheet, if any, goes here -->
</head>
<body>
```

Placeholder origin: `https://bethedictator.example` is used in canonical, Open Graph, `robots.txt` and `sitemap.xml`. Swap it for the real domain with one find-and-replace before launch (`grep -r bethedictator.example public`). The same applies to `hello@bethedictator.example`.

## 2. Icon sprite (first thing in `<body>`)

The sprite is a superset of what the chrome needs. Add more `<symbol id="i-...">` entries below `i-page` if your page needs other icons, and use them as `<svg class="ico"><use href="#i-name"/></svg>`.

```html
<svg width="0" height="0" style="position:absolute" aria-hidden="true" focusable="false">
  <symbol id="i-menu" viewBox="0 0 24 24"><path d="M5 7.5h14M5 12h14M5 16.5h14"/></symbol>
  <symbol id="i-close" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></symbol>
  <symbol id="i-moon" viewBox="0 0 24 24"><path d="M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10z"/></symbol>
  <symbol id="i-sun" viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/></symbol>
  <symbol id="i-check" viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></symbol>
  <symbol id="i-chev" viewBox="0 0 24 24"><path d="M9.5 6l6 6-6 6"/></symbol>
  <symbol id="i-arrow" viewBox="0 0 24 24"><path d="M5 12h14M13 6l6 6-6 6"/></symbol>
  <symbol id="i-external" viewBox="0 0 24 24"><path d="M14 4h6v6M20 4l-9 9M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4"/></symbol>
  <symbol id="i-crown" viewBox="0 0 24 24"><path d="M4 17.5L5.8 7.5l6.2 4.5 6.2-4.5 1.8 10z"/><path d="M4 19.5h16"/></symbol>
  <symbol id="i-spark" viewBox="0 0 24 24"><path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5L18 18M6 18l2.5-2.5M15.5 8.5L18 6"/></symbol>
  <symbol id="i-code" viewBox="0 0 24 24"><path d="M8.5 8l-4 4 4 4M15.5 8l4 4-4 4M13.5 5.5l-3 13"/></symbol>
  <symbol id="i-hand" viewBox="0 0 24 24"><path d="M8 13V6.5a1.5 1.5 0 0 1 3 0V11M11 10.5v-6a1.5 1.5 0 0 1 3 0v6M14 10.5V6a1.5 1.5 0 0 1 3 0v8.5c0 3.6-2.4 6-6 6-2.6 0-4-1.2-5.4-3.2L3.7 14.6a1.5 1.5 0 0 1 2.4-1.8L8 15"/></symbol>
  <symbol id="i-page" viewBox="0 0 24 24"><path d="M6.5 3.5H14l4.5 4.5v11a1.5 1.5 0 0 1-1.5 1.5H6.5A1.5 1.5 0 0 1 5 19V5a1.5 1.5 0 0 1 1.5-1.5z"/><path d="M14 3.5V8h4.5"/></symbol>
  <symbol id="blob" viewBox="0 0 120 120">
    <path class="blob-body" d="M60 8c26 0 50 16 50 50 0 30-20 54-50 54S10 90 10 60C10 28 34 8 60 8z"/>
    <path class="blob-moustache" d="M52 68h16l2 8q-10 2-20 0z"/>
  </symbol>
</svg>
```

## 3. Nav and mobile menu

```html
<a class="skip-link" href="#main">Skip to content</a>
<nav class="nav" aria-label="Primary">
  <a class="brand" href="/" aria-label="Be the Dictator home">
    <img src="/assets/blob.svg" alt="" width="28" height="28">
    <span>Be the Dictator</span>
  </a>
  <div class="nav-links">
    <a href="/#setup">Product</a>
    <a href="/docs/">Docs</a>
    <a href="/pricing/">Pricing</a>
    <a href="/use-cases/">Use cases</a>
    <a class="nav-cta" href="/#demo-video">Watch demo</a>
    <button class="theme-btn" id="theme-btn" type="button" aria-label="Switch colour theme"><svg class="ico i-moon"><use href="#i-moon"/></svg><svg class="ico i-sun"><use href="#i-sun"/></svg></button>
    <a class="btn sm" href="/early-access/">Get early access</a>
    <button class="nav-toggle" id="nav-toggle" type="button" aria-expanded="false" aria-controls="mobile-menu" aria-label="Toggle navigation menu"><svg class="ico i-menu"><use href="#i-menu"/></svg><svg class="ico i-close"><use href="#i-close"/></svg></button>
  </div>
</nav>
<div class="mobile-menu" id="mobile-menu" hidden>
  <a href="/#setup">Product</a>
  <a href="/docs/">Docs</a>
  <a href="/pricing/">Pricing</a>
  <a href="/use-cases/">Use cases</a>
  <a href="/#demo-video">Watch demo</a>
  <a class="btn" href="/early-access/">Get early access</a>
</div>
```

- Put `id="main"` on the first content element (`<main id="main">`, or the hero) so the skip link works.
- `chrome.js` sets `aria-current="page"` automatically for links whose path matches `location.pathname` (hash links and `.btn` are skipped). You can also hard-code it.
- Below 921px the links collapse into the mobile menu; below 641px the "Get early access" button also moves into the menu. At 1024px everything fits on one row.

## 4. Footer and Supreme Mode toast (end of `<body>`, before scripts)

```html
<footer class="site-foot">
  <div class="foot-grid">
    <div class="foot-brand">
      <a class="brand" href="/">
        <img src="/assets/blob.svg" alt="" width="28" height="28">
        <span>Be the Dictator</span>
      </a>
      <p data-supreme="Your site, operated by one voice. Mandatory satisfaction, delivered promptly.">Your site, operated by voice. Obedience without the tyranny.</p>
    </div>
    <div class="foot-col">
      <h4>Product</h4>
      <a href="/#setup">Set up</a>
      <a href="/#demo-video">Demo video</a>
      <a href="/pricing/">Pricing</a>
      <a href="/changelog/">Changelog</a>
    </div>
    <div class="foot-col">
      <h4>Learn</h4>
      <a href="/docs/">Docs</a>
      <a href="/presentation/">How it works</a>
      <a href="/use-cases/">Use cases</a>
      <a href="/manifesto/">Manifesto</a>
    </div>
    <div class="foot-col">
      <h4>Trust</h4>
      <a href="/security/">Security</a>
      <a href="/privacy/">Privacy</a>
      <a href="/terms/">Terms</a>
    </div>
    <div class="foot-col foot-ministry">
      <h4>Ministry of UX</h4>
      <label class="supreme-toggle" for="supreme-toggle">
        <input type="checkbox" class="switch" id="supreme-toggle">
        <span>
          <b>Supreme Mode</b>
          <small id="supreme-status">Normal UX</small>
        </span>
      </label>
      <p class="foot-legal" data-supreme="All citizens report total satisfaction. Reporting otherwise is discouraged.">No citizens were harmed in the clicking of these buttons. Be the Dictator is in early access.</p>
    </div>
  </div>
</footer>

<div class="supreme-toast" id="supreme-toast" role="status" aria-live="polite" hidden>
  <span aria-hidden="true">👑</span>
  <span id="supreme-toast-msg">Supreme Mode activated. Approval rating: mandatory.</span>
</div>
```

Supreme Mode: put `data-supreme="alternate text"` on any element whose text should change when the footer toggle is on. The element must contain only text (no child elements). Persisted in `localStorage` key `pxo-supreme`. `chrome.js` fires `document` event `pxo:supreme` (`detail.on`) when it changes and sets `<html data-supreme-mode="1|0">`.

## 5. Scripts

```html
<script src="/assets/chrome.js"></script>
<!-- page scripts after this line -->
```

`chrome.js` is a plain (non-module) script placed at the end of `<body>`. It exposes `window.pxoChrome = { applySupreme(on), isSupreme(), setTheme(t) }`.

## 6. Demo video component

Placement: homepage `#demo-video`, pricing (under the tier cards), docs quickstart, early-access, `/demo/`. CSS is in `/assets/pages.css` (section 6), behaviour in `chrome.js`. Markup:

```html
<figure class="demo-video" data-demo-video>
  <video controls preload="none" playsinline poster="/assets/video/demo-poster.jpg">
    <source src="/assets/video/demo.mp4" type="video/mp4">
    <track kind="captions" srclang="en" label="English" src="/assets/video/demo.en.vtt" default>
  </video>
  <figcaption>Recorded on our demo site, Nimbus Cloud. Voice input in Chrome; the companion's replies are generated live.</figcaption>
  <div class="demo-video-fallback" hidden>
    <svg class="dv-blob" viewBox="0 0 120 120" aria-hidden="true"><use href="#blob"/></svg>
    <p>The newsreel is still in the edit. Want a live briefing instead?</p>
    <a class="btn sm" href="/early-access/?plan=unsure">Request a live briefing</a>
  </div>
</figure>
```

On load, `chrome.js` sends a `HEAD` request for the first `<source>`. If it is not OK, or the `<video>` fires `error`, the video is hidden and the fallback card is shown. The files go in `/assets/video/` (see its `README.txt`); no fake video is committed.
