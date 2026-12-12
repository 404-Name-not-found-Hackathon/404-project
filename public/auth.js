// /login and /signup (one page). After success: back to ?next= (same site only), else Studio for artists, Feed for listeners.
(() => {
  const $ = id => document.getElementById(id);
  const params = new URLSearchParams(location.search);
  const raw = params.get('next') || '';
  const next = /^\/(?!\/)[\w\-/?=&.%]*$/.test(raw) ? raw : '';      // only paths on this site, never //evil.com
  const signup = location.pathname === '/signup';
  const go = user => { location.href = next || (user.role === 'artist' ? '/studio' : '/feed'); };
  const qs = next ? `?next=${encodeURIComponent(next)}` : '';
  $('toSignup').href = `/signup${qs}`; $('toLogin').href = `/login${qs}`;

  HM.ready.then(me => { if (me) return go(me); });   // already logged in: nothing to do here
  $(signup ? 'signupView' : 'loginView').classList.remove('hidden');
  document.title = signup ? 'HypeMap — create your account' : 'HypeMap — log in';
  if (next.startsWith('/t/')) $('loginWhy').textContent = 'Log in to listen to this preview and follow the artist.';
  const role = params.get('role');
  if (role === 'artist' || role === 'listener') document.querySelector(`[name=role][value=${role}]`).checked = true;
  const syncRole = () => { $('sNameLabel').textContent = document.querySelector('[name=role]:checked').value === 'artist' ? 'Artist name' : 'Your name'; };
  document.querySelectorAll('[name=role]').forEach(r => (r.onchange = syncRole)); syncRole();
  (signup ? $('sName') : $('lEmail')).focus();

  async function submit(btn, msgEl, path, body, check) {
    const problem = check(); if (problem) { msgEl.textContent = problem; return; }
    msgEl.textContent = ''; btn.disabled = true;
    const r = await HM.api(path, { method: 'POST', body: JSON.stringify(body) }).catch(() => ({ ok: false, data: { error: 'No connection. Try again.' } }));
    btn.disabled = false;
    if (!r.ok) { msgEl.textContent = r.data.error || 'Something went wrong. Try again.'; return; }
    go(r.data.user);
  }
  const emailOk = v => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
  $('loginForm').onsubmit = e => {
    e.preventDefault();
    const email = $('lEmail').value.trim(), password = $('lPass').value;
    submit($('lGo'), $('lMsg'), '/api/auth/login', { email, password },
      () => !emailOk(email) ? 'Enter your email address.' : !password ? 'Enter your password.' : '');
  };
  $('signupForm').onsubmit = e => {
    e.preventDefault();
    const name = $('sName').value.trim(), email = $('sEmail').value.trim(), password = $('sPass').value;
    const role = document.querySelector('[name=role]:checked').value;
    submit($('sGo'), $('sMsg'), '/api/auth/register', { name, email, password, role },
      () => !name ? 'Tell us your name.' : !emailOk(email) ? 'Enter a valid email address.' : password.length < 8 ? 'The password needs at least 8 characters.' : '');
  };
})();
