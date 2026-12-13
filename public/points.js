// Points after a review + the way to a free ticket. Used by the track and concert thank-you screens and the feed.
// window.HMPoints
//   show(el, points)  points = the `points` object the review answer returns: { earned, reason, balance }
//   claim(reward)     confirm, then POST /api/rewards/:id/claim; resolves to the voucher or null
(() => {
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const getJson = (url, opts) => fetch(url, { credentials: 'same-origin', ...opts }).then(async r => ({ ok: r.ok, data: await r.json().catch(() => ({})) }));

  function countUp(el, to) {
    if (reduced() || to <= 1) { el.textContent = `+${to}`; return; }
    const t0 = performance.now(), dur = 700;
    const step = now => { const k = Math.min(1, (now - t0) / dur); el.textContent = `+${Math.round(to * (1 - Math.pow(1 - k, 3)))}`; if (k < 1) requestAnimationFrame(step); };
    requestAnimationFrame(step);
  }

  async function claim(reward) {
    if (!confirm(`Spend ${reward.cost} points on “${reward.title}”?`)) return null;
    const r = await getJson(`/api/rewards/${encodeURIComponent(reward.id)}/claim`, { method: 'POST' });
    if (!r.ok) { alert(r.data.error || 'Could not claim it. Try again.'); return null; }
    return r.data.voucher || {};
  }

  async function show(el, points) {
    if (!el || !points) return;
    // logged out: invite, never block. Artists don't collect points.
    if (points.balance == null) {
      if (!/log in/i.test(points.reason || '')) return;
      el.innerHTML = `<div class="pts-card"><div class="pts-top"><span class="pts-em" aria-hidden="true">🎟️</span>
        <div><b>Earn free tickets</b><small>Reviews like this one earn points when you’re logged in.</small></div></div>
        <a class="btn ghost pts-btn" href="/signup?role=listener&next=${encodeURIComponent(location.pathname)}">Sign up to earn points</a></div>`;
      el.classList.remove('hidden');
      return;
    }
    const st = await getJson('/api/me/points');
    const next = st.ok ? st.data.next : null, balance = st.ok ? st.data.balance : points.balance;
    const before = Math.max(0, balance - (points.earned || 0));
    const pct = v => (next ? Math.min(100, Math.round(100 * v / Math.max(1, next.reward.cost))) : 0);
    el.innerHTML = `<div class="pts-card${points.earned ? ' won' : ''}">
      <div class="pts-top">${points.earned
        ? `<span class="pts-big" aria-hidden="true">+0</span><div><b>points earned</b><small>${esc(points.reason || '')}</small></div>`
        : `<span class="pts-em" aria-hidden="true">⭐</span><div><b>No points for this one</b><small>${esc(points.reason || '')}</small></div>`}</div>
      <p class="sr-only" role="status">${points.earned ? `You earned ${points.earned} points.` : ''} You have ${balance} points.</p>
      ${next ? `<div class="pts-bar" aria-hidden="true"><i style="width:${pct(before)}%"></i></div>
        <p class="pts-next">${next.missing ? `<b>${balance}</b> / ${next.reward.cost} · ${next.missing} more for “${esc(next.reward.title)}”`
          : `<b>${balance} points</b>: enough for “${esc(next.reward.title)}” 🎉`}</p>
        ${next.missing ? '' : `<button type="button" class="cta pts-claim">Claim my free ticket</button>`}`
        : `<p class="pts-next"><b>${balance} points</b> · no ticket offers open right now</p>`}
      <a class="pts-link" href="/rewards">My rewards & tickets →</a></div>`;
    el.classList.remove('hidden');
    if (points.earned) countUp(el.querySelector('.pts-big'), points.earned);
    const bar = el.querySelector('.pts-bar i');
    if (bar) setTimeout(() => { bar.style.width = `${pct(balance)}%`; }, reduced() ? 0 : 350);
    const btn = el.querySelector('.pts-claim');
    if (btn) btn.onclick = async () => {
      btn.disabled = true; btn.setAttribute('aria-busy', 'true');
      const v = await claim(next.reward);
      btn.removeAttribute('aria-busy');
      if (!v) { btn.disabled = false; return; }
      el.querySelector('.pts-card').innerHTML = `<div class="pts-top"><span class="pts-em" aria-hidden="true">🎟️</span>
        <div><b>You’re on the guest list!</b><small>“${esc(next.reward.title)}”. Say your name at the door.</small></div></div>
        <a class="pts-link" href="/rewards">See my tickets →</a>`;
    };
  }

  window.HMPoints = { show, claim };
})();
