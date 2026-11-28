(function () {
  'use strict';

  const params = new URLSearchParams(location.search);
  const site = params.get('site');
  if (!site) return;

  const input = document.getElementById('site-url');
  if (!input) return;

  try {
    const url = new URL(site);
    if (url.protocol !== 'https:' || url.username || url.password) return;
    input.value = url.href;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const accessCode = document.getElementById('access-code');
    if (accessCode && !accessCode.disabled) accessCode.focus();
  } catch {
    // Ignore malformed URLs; the hosted demo form will ask for a valid URL.
  }
})();
