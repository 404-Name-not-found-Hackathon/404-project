// Studio → Tickets: ticket batches for the artist's shows, the guest list of each batch, and the "Top fans" list
// where the artist gives tickets by hand to their most loyal fans. No scanning: the guest list is the door list.
// Contract: docs/rewards-spec.md.
(() => {
  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const when = t => t ? new Date(t).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
  const ago = t => { if (!t) return ''; const d = Math.round((Date.now() - t) / 86400000); return d <= 0 ? 'today' : d === 1 ? 'yesterday' : `${d} days ago`; };
  const toast = msg => { const t = $('toast'); if (!t) return; t.textContent = msg; t.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 2500); };
  const av = p => (window.HMAvatar ? HMAvatar.html({ name: p.userName || p.name, avatarUrl: p.avatarUrl }, 'sm') : '');
  let me = null, offers = [], concerts = [], fans = [];

  document.addEventListener('hm:me', async e => {
    me = e.detail;
    if (!me || me.role !== 'artist') return;
    await Promise.all([loadConcerts(), loadOffers(), loadFans()]);
    const want = new URLSearchParams(location.search).get('offer');
    if (want) openForm(want);
    else if (location.hash === '#rewards' || location.hash === '#fans') $(location.hash.slice(1)).scrollIntoView({ block: 'start' });
  });

  async function loadConcerts() {
    const r = await Rewards.myConcerts(me);
    concerts = r.ok ? r.data : [];
    $('oShow').innerHTML = '<option value="">No specific show</option>' + concerts.map(c =>
      `<option value="${esc(c.id)}">${esc([c.venue, c.date].filter(Boolean).join(' · ') || c.artist)}</option>`).join('');
  }
  async function loadOffers() {
    const r = await Rewards.myRewards(me);
    if (!r.ok) { $('offers').innerHTML = `<p class="err">${esc(r.data.error || 'Could not load your tickets')}</p>`; return; }
    offers = r.data; render(); renderFans();
  }
  async function loadFans() {
    const r = await Rewards.fans();
    fans = r.ok ? r.data : [];
    renderFans();
  }
  const openOffers = () => offers.filter(o => o.left > 0);

  function status(o) {
    if (o.expiresAt && Date.now() > new Date(o.expiresAt).getTime() + 86400000) return ['exp', 'Expired'];
    if (!o.left) return ['exp', 'All given'];
    if (!o.active) return ['fol', 'Paused'];
    return ['live', 'Open'];
  }
  function render() {
    if (!offers.length) {
      $('offers').innerHTML = `<div class="panel st-empty"><h3>No tickets yet</h3>
        <p class="muted">Make a batch of free tickets for your next show. A few tickets bring many more serious reviews.</p></div>`;
      return;
    }
    $('offers').innerHTML = offers.map(o => {
      const [cls, label] = status(o), pct = o.stock ? Math.min(100, Math.round(100 * o.claimed / o.stock)) : 0;
      const show = o.concert ? [o.concert.venue, o.concert.date].filter(Boolean).join(' · ') : 'Any of your shows';
      const guests = o.vouchers.filter(v => v.status !== 'cancelled'), gifted = guests.filter(v => v.gifted).length;
      return `<article class="pv offer" data-id="${esc(o.id)}">
        <div class="pv-head"><h3>🎟️ ${esc(o.title)}</h3><div class="pv-badges"><span class="pill ${cls}">${label}</span><span class="pill fol">${o.cost} points</span></div></div>
        <p class="muted offer-show">${esc(show)}${o.expiresAt ? ` · until ${esc(new Date(o.expiresAt).toLocaleDateString())}` : ''}</p>
        <div class="meter" aria-label="Tickets given">
          <div class="meter-bar"><div style="width:${pct}%"></div></div>
          <div class="meter-text"><span><b>${o.claimed}</b> of ${o.stock} given · <b>${o.left}</b> left</span><span>${gifted} by you · ${guests.length - gifted} with points · <b>${o.redeemed || 0}</b> checked in</span></div>
        </div>
        <div class="pv-actions">
          <button type="button" class="ghost" data-act="list" aria-expanded="false">📋 Guest list (${guests.length})</button>
          <button type="button" class="ghost" data-act="add" aria-expanded="false">+ Add tickets</button>
          <button type="button" class="ghost" data-act="toggle">${o.active ? 'Pause' : 'Resume'}</button>
        </div>
        <form class="pv-edit hidden" data-act="addform">
          <label>How many more tickets</label>
          <div class="copy"><input type="number" name="more" min="1" max="500" value="5" inputmode="numeric"><button type="submit">Add</button></div>
        </form>
        <div class="vlist hidden">${guests.length ? guests.map(v => `
          <div class="guest">${av(v)}<div class="g-main"><b>${esc(v.userName || 'Fan')}</b>
            <small>${v.gifted ? '🎁 given by you' : '⭐ claimed with points'} · ${esc(when(v.issuedAt))}</small></div>
            ${v.status === 'redeemed' ? `<span class="g-in">✓ In · ${esc(when(v.redeemedAt))}</span>`
              : `<button type="button" class="ghost small-btn" data-act="revoke" data-code="${esc(v.code)}" data-name="${esc(v.userName || 'this fan')}">Take back</button>`}</div>`).join('')
          : '<p class="muted small">Nobody has a ticket yet. Give one to a top fan below.</p>'}
          ${guests.length ? `<button type="button" class="ghost small-btn g-copy" data-act="copy">Copy names for the door</button>` : ''}</div>
      </article>`;
    }).join('');
  }

  function renderFans() {
    const box = $('fanList'); if (!box) return;
    if (!fans.length) {
      box.innerHTML = `<div class="panel st-empty"><h3>No fans with accounts yet</h3>
        <p class="muted">When logged-in fans review your tracks or shows, they show up here, most loyal first.</p></div>`;
      return;
    }
    const open = openOffers();
    box.innerHTML = fans.slice(0, 30).map((f, i) => {
      const has = f.tickets.length ? `<span class="chip ok">🎟️ ${esc(f.tickets.map(t => t.title).join(', '))}</span>` : '';
      const q = f.quality == null ? '' : ` · ${Math.round(f.quality * 100)}% serious`;
      const can = open.filter(o => !f.tickets.some(t => t.rewardId === o.id));
      const action = !offers.length ? `<button type="button" class="ghost small-btn" data-act="first">🎟️ Give ticket</button>`
        : !can.length ? '' : can.length === 1
          ? `<button type="button" class="small-btn give" data-act="give" data-reward="${esc(can[0].id)}">🎟️ Give ticket</button>`
          : `<div class="give-pick"><select aria-label="Which tickets">${can.map(o => `<option value="${esc(o.id)}">${esc(o.title)}${o.concert ? ` · ${esc(o.concert.venue)}` : ''} (${o.left} left)</option>`).join('')}</select>
             <button type="button" class="small-btn give" data-act="give">🎟️ Give</button></div>`;
      return `<div class="fan-row" data-id="${esc(f.id)}" data-name="${esc(f.name)}">
        <span class="rank${i < 3 ? ' top' : ''}">${i < 3 ? ['🥇', '🥈', '🥉'][i] : i + 1}</span>${av(f)}
        <div class="f-main"><b>${esc(f.name)}</b>${f.follower ? ' <span class="chip">Follows you</span>' : ''}
          <small>${f.tracks} track${f.tracks === 1 ? '' : 's'} · ${f.shows} show${f.shows === 1 ? '' : 's'} reviewed${q} · ${esc(ago(f.lastAt))}</small>${has}</div>
        <div class="f-act">${action}</div></div>`;
    }).join('');
  }

  $('fanList') && $('fanList').addEventListener('click', async e => {
    const el = e.target.closest('[data-act]'); if (!el) return;
    if (el.dataset.act === 'first') { toast('Make a ticket batch first'); return openForm(); }
    if (el.dataset.act !== 'give') return;
    const row = el.closest('.fan-row'), pick = row.querySelector('select');
    const rid = el.dataset.reward || (pick && pick.value);
    el.disabled = true;
    const r = await Rewards.give(rid, row.dataset.id);
    el.disabled = false;
    if (!r.ok) return toast(r.data.error || 'Could not give the ticket');
    toast(`🎟️ Ticket given to ${row.dataset.name}`);
    if (window.HMShare && HMShare.confetti) HMShare.confetti();
    await Promise.all([loadOffers(), loadFans()]);
  });

  $('offers').addEventListener('click', async e => {
    const el = e.target.closest('[data-act]'); if (!el) return;
    const card = el.closest('.offer'), o = offers.find(x => x.id === card.dataset.id);
    if (el.dataset.act === 'toggle') {
      const r = await Rewards.patch(me, o.id, { active: !o.active });
      if (!r.ok) return toast(r.data.error || 'Could not save');
      toast(o.active ? 'Paused: fans can no longer claim it' : 'Open again'); loadOffers();
    }
    if (el.dataset.act === 'add' || el.dataset.act === 'list') {
      const box = card.querySelector(el.dataset.act === 'add' ? '.pv-edit' : '.vlist');
      box.classList.toggle('hidden'); el.setAttribute('aria-expanded', String(!box.classList.contains('hidden')));
    }
    if (el.dataset.act === 'revoke') {
      if (el.dataset.sure !== '1') { el.dataset.sure = '1'; el.textContent = 'Sure? Tap again'; setTimeout(() => { el.dataset.sure = ''; el.textContent = 'Take back'; }, 3000); return; }
      const r = await Rewards.revoke(el.dataset.code);
      if (!r.ok) return toast(r.data.error || 'Could not take it back');
      toast(`Ticket taken back from ${el.dataset.name}`);
      await Promise.all([loadOffers(), loadFans()]);
      const again = document.querySelector(`.offer[data-id="${CSS.escape(o.id)}"]`);
      if (again) { again.querySelector('.vlist').classList.remove('hidden'); again.querySelector('[data-act="list"]').setAttribute('aria-expanded', 'true'); }
    }
    if (el.dataset.act === 'copy') {
      const names = o.vouchers.filter(v => v.status !== 'cancelled').map(v => v.userName).sort((a, b) => a.localeCompare(b));
      const text = `${o.title}${o.concert ? ` · ${o.concert.venue}${o.concert.date ? `, ${o.concert.date}` : ''}` : ''}\n${names.map((n, i) => `${i + 1}. ${n}`).join('\n')}`;
      try { await navigator.clipboard.writeText(text); toast('Guest list copied'); } catch { toast('Could not copy'); }
    }
  });
  $('offers').addEventListener('submit', async e => {
    e.preventDefault();
    const card = e.target.closest('.offer'), o = offers.find(x => x.id === card.dataset.id), more = parseInt(e.target.more.value, 10);
    if (!(more >= 1 && more <= 500)) return toast('Add between 1 and 500 tickets');
    const r = await Rewards.patch(me, o.id, { stock: o.stock + more });
    if (!r.ok) return toast(r.data.error || 'Could not save');
    toast(`${more} tickets added`); loadOffers();
  });

  // ---------- create ----------
  function costHint() {
    const c = parseInt($('oCost').value, 10) || 0;
    $('oCostHint').textContent = c ? `About ${Math.max(1, Math.round(c / 15))} reviews for a fan` : '';
  }
  function openForm(concertId) {
    $('offerForm').classList.remove('hidden');
    if (concertId) {
      if (![...$('oShow').options].some(o => o.value === concertId)) $('oShow').insertAdjacentHTML('beforeend', `<option value="${esc(concertId)}">This show</option>`);
      $('oShow').value = concertId;
    }
    costHint(); $('offerForm').scrollIntoView({ behavior: 'smooth', block: 'start' }); $('oTitle').focus();
  }
  $('newOffer').onclick = () => openForm();
  $('cancelOffer').onclick = () => $('offerForm').classList.add('hidden');
  $('oCost').oninput = costHint;
  $('offerForm').onsubmit = async e => {
    e.preventDefault();
    const msg = t => ($('oMsg').textContent = t);
    const title = $('oTitle').value.trim(), cost = parseInt($('oCost').value, 10), stock = parseInt($('oStock').value, 10);
    if (!title) return msg('Give the batch a title.');
    if (!(cost >= 20 && cost <= 1000)) return msg('Price: between 20 and 1000 points.');
    if (!(stock >= 1 && stock <= 500)) return msg('Tickets: between 1 and 500.');
    msg(''); $('oGo').disabled = true;
    const r = await Rewards.create(me, { title, description: $('oDesc').value.trim(), concertId: $('oShow').value || null, cost, stock,
      expiresAt: $('oUntil').value || null });
    $('oGo').disabled = false;
    if (!r.ok) return msg(r.data.error || 'Could not create the batch');
    $('offerForm').reset(); $('offerForm').classList.add('hidden');
    toast('Tickets ready 🎟️ Give them to your top fans below'); loadOffers();
  };
})();
