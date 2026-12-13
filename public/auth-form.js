// The log in / sign up form, shared by the /login and /signup pages (auth.js) and the pop-up (auth-modal.js).
// After success: back to `next` (same site only), else Studio for artists, Feed for listeners.
(() => {
  const safeNext = raw => (/^\/(?!\/)[\w\-/?=&.%]*$/.test(raw || '') && raw !== '/' ? raw : ''); // never //evil.com
  const emailOk = v => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
  const markup = `
  <section data-view="login" class="hidden">
    <p class="eyebrow">Welcome back</p>
    <h2 class="auth-title">Log in</h2>
    <p class="lead" id="loginWhy">Hear previews from the artists you follow.</p>
    <form id="loginForm" class="panel" novalidate>
      <label for="lEmail">Email</label><input id="lEmail" type="email" autocomplete="email" required>
      <label for="lPass">Password</label><input id="lPass" type="password" autocomplete="current-password" required>
      <p class="small err" id="lMsg" role="alert"></p>
      <button type="submit" id="lGo">Log in</button>
    </form>
    <p class="alt">New here? <a id="toSignup" href="/signup">Create an account</a></p>
  </section>
  <section data-view="signup" class="hidden">
    <p class="eyebrow">Join HypeMap</p>
    <h2 class="auth-title">Create your account</h2>
    <p class="lead">It takes 20 seconds.</p>
    <form id="signupForm" class="panel" novalidate>
      <fieldset class="roles">
        <legend>I’m here to…</legend>
        <label><input type="radio" name="role" value="listener" checked><span><em>🎧</em><b>Listen</b><small>Hear tracks before release, follow artists</small></span></label>
        <label><input type="radio" name="role" value="artist"><span><em>🎤</em><b>Make music</b><small>Test versions with real fans</small></span></label>
      </fieldset>
      <label for="sName" id="sNameLabel">Your name</label><input id="sName" type="text" maxlength="80" autocomplete="name" required>
      <label for="sEmail">Email</label><input id="sEmail" type="email" autocomplete="email" required>
      <label for="sPass">Password (at least 8 characters)</label><input id="sPass" type="password" minlength="8" autocomplete="new-password" required>
      <p class="small err" id="sMsg" role="alert"></p>
      <button type="submit" id="sGo">Create account</button>
    </form>
    <p class="alt">Already have an account? <a id="toLogin" href="/login">Log in</a></p>
  </section>`;

  let next = '';
  const go = user => { location.href = next || (user.role === 'artist' ? '/studio' : '/feed'); };

  function mount(root) {
    root.innerHTML = markup;
    const $ = id => root.querySelector('#' + id);
    root.querySelectorAll('[name=role]').forEach(r => (r.onchange = () => syncRole(root)));
    async function submit(btn, msgEl, path, body, check) {
      const problem = check(); if (problem) { msgEl.textContent = problem; return; }
      msgEl.textContent = ''; btn.disabled = true; btn.setAttribute('aria-busy', 'true');
      const r = await HM.api(path, { method: 'POST', body: JSON.stringify(body) }).catch(() => ({ ok: false, data: { error: 'No connection. Try again.' } }));
      btn.disabled = false; btn.removeAttribute('aria-busy');
      if (!r.ok) { msgEl.textContent = r.data.error || 'Something went wrong. Try again.'; return; }
      go(r.data.user);
    }
    $('loginForm').onsubmit = e => {
      e.preventDefault();
      const email = $('lEmail').value.trim(), password = $('lPass').value;
      submit($('lGo'), $('lMsg'), '/api/auth/login', { email, password },
        () => !emailOk(email) ? 'Enter your email address.' : !password ? 'Enter your password.' : '');
    };
    $('signupForm').onsubmit = e => {
      e.preventDefault();
      const name = $('sName').value.trim(), email = $('sEmail').value.trim(), password = $('sPass').value;
      const role = root.querySelector('[name=role]:checked').value;
      submit($('sGo'), $('sMsg'), '/api/auth/register', { name, email, password, role },
        () => !name ? 'Tell us your name.' : !emailOk(email) ? 'Enter a valid email address.' : password.length < 8 ? 'The password needs at least 8 characters.' : '');
    };
  }
  function syncRole(root) {
    const artist = root.querySelector('[name=role]:checked').value === 'artist';
    root.querySelector('#sNameLabel').textContent = artist ? 'Artist name' : 'Your name';
  }
  // mode: 'login' | 'signup'; role preselects the sign-up choice; next = where to go after
  function show(root, { mode = 'login', role = null, next: n = '', focus = true } = {}) {
    next = safeNext(n);
    root.querySelector('[data-view=login]').classList.toggle('hidden', mode !== 'login');
    root.querySelector('[data-view=signup]').classList.toggle('hidden', mode !== 'signup');
    const qs = next ? `?next=${encodeURIComponent(next)}` : '';
    root.querySelector('#toSignup').href = `/signup${qs}`; root.querySelector('#toLogin').href = `/login${qs}`;
    root.querySelector('#loginWhy').textContent = next.startsWith('/t/') ? 'Log in to listen to this preview and follow the artist.'
      : next.startsWith('/a/') ? 'Log in to follow this artist.' : 'Hear previews from the artists you follow.';
    if (role === 'artist' || role === 'listener') root.querySelector(`[name=role][value=${role}]`).checked = true;
    syncRole(root);
    root.querySelectorAll('.err').forEach(m => (m.textContent = ''));
    if (focus) root.querySelector(mode === 'signup' ? '#sName' : '#lEmail').focus();
  }
  window.HMAuth = { mount, show, safeNext, go: user => go(user) };
})();
