// Log in / sign up as a pop-up: any link to /login or /signup on the page opens it instead of a new page.
// Native <dialog>: focus stays inside, Esc closes, the page behind is blurred (::backdrop in account.css).
(() => {
  const dlg = document.createElement('dialog');
  dlg.className = 'auth-modal';
  dlg.setAttribute('aria-label', 'Log in or create an account');
  dlg.innerHTML = '<div class="auth-box"><button type="button" class="auth-x ghost" aria-label="Close">✕</button><div class="acc auth-root"></div></div>';
  document.body.appendChild(dlg);
  const root = dlg.querySelector('.auth-root');
  HMAuth.mount(root);
  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

  function open(mode, params) {
    HMAuth.show(root, { mode, role: params.get('role'), next: params.get('next'), focus: false });
    if (!dlg.open) { dlg.showModal(); document.documentElement.classList.add('modal-open'); }
    else root.animate([{ opacity: 0, transform: 'translateX(8px)' }, { opacity: 1, transform: 'none' }], { duration: reduced() ? 0 : 200, easing: 'ease-out' });
    root.querySelector(mode === 'signup' ? '#sName' : '#lEmail').focus();
  }
  function close() {
    if (!dlg.open || dlg.classList.contains('closing')) return;
    dlg.classList.add('closing');
    setTimeout(() => { dlg.classList.remove('closing'); dlg.close(); }, reduced() ? 0 : 180);
  }
  dlg.addEventListener('close', () => document.documentElement.classList.remove('modal-open'));
  dlg.addEventListener('cancel', e => { e.preventDefault(); close(); });          // Esc
  dlg.addEventListener('click', e => { if (e.target === dlg) close(); });         // click on the blurred page
  dlg.querySelector('.auth-x').onclick = close;

  document.addEventListener('click', e => {
    const a = e.target.closest('a[href]');
    if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const u = new URL(a.href, location.href);
    if (u.origin !== location.origin || (u.pathname !== '/login' && u.pathname !== '/signup')) return;
    e.preventDefault();
    open(u.pathname === '/signup' ? 'signup' : 'login', u.searchParams);
  });
  window.HMAuthModal = { open: (mode, params = {}) => open(mode, new URLSearchParams(params)), close };
})();
