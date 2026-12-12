// /login and /signup as full pages (direct links, ?next= from a preview). The same form opens as a pop-up elsewhere.
(() => {
  const params = new URLSearchParams(location.search);
  const mode = location.pathname === '/signup' ? 'signup' : 'login';
  const root = document.getElementById('authRoot');
  HMAuth.mount(root);
  HMAuth.show(root, { mode, role: params.get('role'), next: params.get('next') });
  document.title = mode === 'signup' ? 'HypeMap — create your account' : 'HypeMap — log in';
  HM.ready.then(me => { if (me) HMAuth.go(me); }); // already logged in: nothing to do here
})();
