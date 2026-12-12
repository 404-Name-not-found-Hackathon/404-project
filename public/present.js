// Projector mode for the live demo (#29): huge QR, a fan counter that counts up, and a live
// "ranked 1st" race where bars grow and re-order smoothly. Fed by dashboard.js ('hm:data').
(() => {
  const $ = id => document.getElementById(id);
  const testId = location.pathname.split('/').pop();
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const REDUCED = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const COLORS = ['#c084fc', '#34d399', '#fb923c'];
  const fanUrl = `${location.origin}/t/${testId}`;
  let data = null, shownFans = 0, leader = null, rowsBuilt = false;

  $('prQr').src = `/qr.svg?data=${encodeURIComponent(fanUrl)}`;
  $('prLink').textContent = fanUrl.replace(/^https?:\/\//, '');

  function open() {
    $('present').classList.remove('hidden');
    document.body.style.overflow = 'hidden';
    if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(() => {});
    rowsBuilt = false; render(true);
    $('prClose').focus();
  }
  function close() {
    $('present').classList.add('hidden');
    document.body.style.overflow = '';
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    $('presentBtn').focus();
  }
  $('presentBtn').onclick = open;
  $('prClose').onclick = close;
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('present').classList.contains('hidden')) close(); });
  document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && !$('present').classList.contains('hidden')) render(true); });

  document.addEventListener('hm:data', e => { data = e.detail; render(false); });
  window.addEventListener('resize', () => render(true));

  function retrigger(el) { el.classList.remove('go', 'pop'); void el.offsetWidth; }

  function countTo(el, from, to) {
    if (REDUCED || from === to) { el.textContent = to; return; }
    const t0 = performance.now(), D = Math.min(900, 300 + Math.abs(to - from) * 60);
    const step = now => {
      const p = Math.min(1, (now - t0) / D), e = 1 - Math.pow(1 - p, 3);
      el.textContent = Math.round(from + (to - from) * e);
      if (p < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  function render(instant) {
    if (!data || $('present').classList.contains('hidden')) {
      if (data) shownFans = data.sessions;   // don't replay old fans when the view opens
      return;
    }
    const t = data.test;
    $('prTitle').textContent = `“${t.title}” · ${t.artist}`;

    // fan counter: count up, ping the QR and float "+N" for new fans
    const fans = data.sessions;
    if (fans > shownFans && !instant) {
      const plus = $('prPlus'); retrigger(plus); plus.textContent = `🎧 +${fans - shownFans}`; plus.classList.add('go');
      const ping = $('prPing'); retrigger(ping); ping.classList.add('go');
    }
    countTo($('prFans'), instant ? fans : shownFans, fans);
    shownFans = fans;

    // ranked-1st race
    const total = data.totalVotes || 0;
    const rows = data.versions.map(v => ({ idx: v.idx, label: v.label, votes: v.votes, share: total ? v.votes / total : 0 }))
      .sort((a, b) => b.votes - a.votes || a.idx - b.idx);
    const race = $('prRace');
    if (!rowsBuilt) {
      race.innerHTML = data.versions.map(v => `
        <div class="pr-row" data-idx="${v.idx}">
          <span class="pr-name"><span class="pr-crown"></span>${esc(v.label)}</span><span class="pr-pct">0%</span>
          <div class="pr-track"><div class="pr-bar" style="background:${COLORS[v.idx]};transform:scaleX(0)"></div></div>
        </div>`).join('');
      rowsBuilt = true;
    }
    const first = race.querySelector('.pr-row');
    const rowH = (first ? first.offsetHeight : 80) + Math.max(20, innerHeight * 0.03);
    race.style.height = `${rowH * rows.length}px`;
    const newLeader = total ? rows[0].idx : null;
    rows.forEach((r, pos) => {
      const el = race.querySelector(`.pr-row[data-idx="${r.idx}"]`);
      el.style.transform = `translateY(${pos * rowH}px)`;
      el.querySelector('.pr-bar').style.transform = `scaleX(${r.share})`;
      el.querySelector('.pr-pct').textContent = `${Math.round(r.share * 100)}%`;
      const crown = el.querySelector('.pr-crown');
      crown.textContent = r.idx === newLeader ? '🏆' : '';
      if (r.idx === newLeader && newLeader !== leader && !instant) { retrigger(crown); crown.classList.add('pop'); }
    });
    leader = newLeader;
    $('prNote').textContent = total ? `Ranked 1st by ${total} fan${total === 1 ? '' : 's'} · live` : 'Waiting for the first fans…';
  }
})();
