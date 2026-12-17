/* Docs page: copy buttons + sidebar scrollspy. Progressive enhancement only. */
(function () {
  'use strict';

  // ---- copy buttons ----
  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text);
    return new Promise(function (resolve, reject) {
      var ta = document.createElement('textarea');
      ta.value = text; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;left:-9999px;top:0';
      document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy') ? resolve() : reject(); } catch (e) { reject(e); } finally { ta.remove(); }
    });
  }
  document.querySelectorAll('.code-block').forEach(function (block) {
    var btn = block.querySelector('.copy-btn');
    var code = block.querySelector('pre');
    if (!btn || !code) return;
    btn.setAttribute('aria-label', 'Copy code to clipboard');
    var timer;
    btn.addEventListener('click', function () {
      copyText(code.innerText.replace(/\n$/, '')).then(function () {
        btn.textContent = 'Copied'; btn.classList.add('copied');
      }, function () { btn.textContent = 'Press Ctrl/Cmd+C'; });
      clearTimeout(timer);
      timer = setTimeout(function () { btn.textContent = 'Copy'; btn.classList.remove('copied'); }, 1800);
    });
  });

  // ---- scrollspy ----
  var links = Array.prototype.slice.call(document.querySelectorAll('#docs-toc a[href^="#"]'));
  if (!links.length) return;
  var byId = {};
  var sections = [];
  links.forEach(function (a) {
    var el = document.getElementById(a.getAttribute('href').slice(1));
    if (el) { byId[el.id] = a; sections.push(el); }
  });
  function setActive(id) {
    links.forEach(function (a) {
      if (a === byId[id]) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current');
    });
  }
  function update() {
    var y = window.scrollY + window.innerHeight * 0.25, current = sections[0];
    for (var i = 0; i < sections.length; i++) {
      if (sections[i].getBoundingClientRect().top + window.scrollY <= y) current = sections[i];
    }
    if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4) current = sections[sections.length - 1];
    if (current) setActive(current.id);
  }
  var ticking = false;
  function onScroll() {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(function () { ticking = false; update(); });
  }
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onScroll);
  update();
})();
