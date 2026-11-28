// Hamburger + search dialog: plain DOM scripting, no ARIA.
const nav = document.querySelector('.site-nav');
document.querySelector('.nav-toggle').addEventListener('click', () => nav.classList.toggle('open'));
const dlg = document.getElementById('search-dialog');
document.querySelector('.search-btn').addEventListener('click', () => { dlg.showModal(); dlg.querySelector('input').focus(); });
dlg.querySelector('.dialog-close').addEventListener('click', () => dlg.close());
