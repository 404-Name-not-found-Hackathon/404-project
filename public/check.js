// Door check: the artist scans (or types) the QR on a fan's ticket; one big green ✓ or red ✗, and the ticket is used.
// A ticket's QR encodes <origin>/check?code=CODE, so the phone's own camera app also lands here with the code.
(() => {
  const $ = id => document.getElementById(id);
  const show = (id, on = true) => $(id).classList.toggle('hidden', !on);
  const REDUCED = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  let me = null, stream = null, scanning = false, checked = 0, busy = false;

  async function boot() {
    let user = null;
    try { user = (await (await fetch('/api/me', { credentials: 'same-origin' })).json()).user; } catch {}
    if (!user || user.role !== 'artist') return show('needLogin');
    me = user;
    show('main');
    $('who').textContent = `Checking tickets for ${me.name}’s shows.`;
    if ('BarcodeDetector' in window && navigator.mediaDevices && navigator.mediaDevices.getUserMedia) show('scanBtn');
    const fromUrl = new URLSearchParams(location.search).get('code');
    if (fromUrl) { history.replaceState(null, '', '/check'); check(Rewards.parse(fromUrl)); }
    else $('code').focus();
  }

  async function check(code) {
    if (busy) return;
    if (!code || code.length < 6) { $('code').setCustomValidity('Type the 8-character code'); $('code').reportValidity(); return; }
    busy = true; $('checkBtn').disabled = true;
    let r;
    try { r = await Rewards.redeem(me, code); } catch { r = { ok: false, status: 0, data: { error: 'No connection. Check the internet and try again.' } }; }
    busy = false; $('checkBtn').disabled = false;
    if (r.ok) {
      checked++;
      result(true, 'Valid ticket', `${r.data.listenerName || 'Fan'} can come in${r.data.gifted ? ' (a ticket you gave them)' : ''}.`, code);
    } else if (r.status === 409) {
      const at = r.data.voucher && r.data.voucher.redeemedAt;
      result(false, r.data.error && /given back/i.test(r.data.error) ? 'Ticket given back' : 'Already used',
        at ? [`Checked in at ${new Date(at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`, r.data.listenerName].filter(Boolean).join(' · ') : (r.data.error || ''), code);
    } else if (r.status === 404) {
      result(false, 'Not a ticket for your show', 'Check the code with the fan, or ask them to open the ticket again.', code);
    } else {
      result(false, 'Could not check', r.data.error || 'Try again.', code);
    }
  }

  function result(ok, title, text, code) {
    $('result').className = `ck-result ${ok ? 'ok' : 'bad'}`;
    $('rIcon').textContent = ok ? '✓' : '✗';
    $('rTitle').textContent = title; $('rText').textContent = text; $('rCode').textContent = code;
    show('result');
    // vibrate only after a tap on the page (a code opened straight from the camera app hasn't had one)
    if (navigator.vibrate && (!navigator.userActivation || navigator.userActivation.hasBeenActive)) navigator.vibrate(ok ? 60 : [80, 60, 80]);
    $('count').textContent = checked ? `${checked} ticket${checked === 1 ? '' : 's'} let in on this phone` : '';
    $('nextBtn').focus();
  }
  function next() {
    show('result', false); $('code').value = ''; $('code').setCustomValidity('');
    if (stream) startScan(); else $('code').focus();
  }

  // ---------- camera scan (BarcodeDetector: Chrome on Android, recent Safari) ----------
  async function startScan() {
    try {
      stream = stream || await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
    } catch { stream = null; show('scanBtn', false); $('code').focus(); return; }
    const video = $('video'); video.srcObject = stream; await video.play().catch(() => {});
    show('camera'); scanning = true;
    const detector = new BarcodeDetector({ formats: ['qr_code'] });
    const tick = async () => {
      if (!scanning) return;
      try {
        const codes = await detector.detect(video);
        if (codes.length) { scanning = false; show('camera', false); return check(Rewards.parse(codes[0].rawValue)); }
      } catch {}
      setTimeout(tick, REDUCED ? 400 : 200);
    };
    tick();
  }
  function stopScan() {
    scanning = false; show('camera', false);
    if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; }
    $('code').focus();
  }

  $('scanBtn').onclick = startScan;
  $('camClose').onclick = stopScan;
  $('codeForm').onsubmit = e => { e.preventDefault(); check(Rewards.parse($('code').value)); };
  $('code').oninput = () => { $('code').setCustomValidity(''); const v = $('code').value.toUpperCase(); if (v !== $('code').value) $('code').value = v; };
  $('nextBtn').onclick = next;
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('camera').classList.contains('hidden')) stopScan(); });
  boot();
})();
