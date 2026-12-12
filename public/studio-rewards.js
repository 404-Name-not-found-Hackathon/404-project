// Studio → Rewards (#38): ticket offers for the fans who review the most. Contract: docs/rewards-spec.md.
(() => {
  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const when = t => t ? new Date(t).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
  const toast = msg => { const t = $('toast'); if (!t) return; t.textContent = msg; t.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 2500); };
  let me = null, offers = [], concerts = [];

  document.addEventListener('hm:me', async e => {
    me = e.detail;
    if (!me || me.role !== 'artist') return;
    await Rewards.detect();
    $('rwDemo').classList.toggle('hidden', !Rewards.demo);
    await Promise.all([loadConcerts(), loadOffers()]);
    const want = new URLSearchParams(location.search).get('offer');
    if (want) openForm(want);
    else if (location.hash === '#rewards') $('rewards').scrollIntoView({ block: 'start' });
  });

  async function loadConcerts() {
    const r = await Rewards.myConcerts(me);
    concerts = r.ok ? r.data : [];
    $('oShow').innerHTML = '<option value="">No specific show</option>' + concerts.map(c =>
      `<option value="${esc(c.id)}">${esc([c.venue, c.date].filter(Boolean).join(' · ') || c.artist)}</option>`).join('');
  }
  async function loadOffers() {
    const r = await Rewards.myRewards(me);
    if (!r.ok) { $('offers').innerHTML = `<p class="err">${esc(r.data.error || 'Could not load your offers')}</p>`; return; }
    offers = r.data; render();
  }

  function status(o) {
    if (o.expiresAt && Date.now() > new Date(o.expiresAt).getTime() + 86400000) return ['exp', 'Expired'];
    if (!o.left) return ['exp', 'All claimed'];
    if (!o.active) return ['fol', 'Paused'];
    return ['live', 'Open'];
  }
  function render() {
    if (!offers.length) {
      $('offers').innerHTML = `<div class="panel st-empty"><h3>No ticket offers yet</h3>
        <p class="muted">A few free tickets bring many more reviews. Fans see the offer as soon as you publish it.</p></div>`;
      return;
    }
    $('offers').innerHTML = offers.map(o => {
      const [cls, label] = status(o), pct = o.stock ? Math.min(100, Math.round(100 * o.claimed / o.stock)) : 0;
      const show = o.concert ? [o.concert.venue, o.concert.date].filter(Boolean).join(' · ') : 'Any of your shows';
      return `<article class="pv offer" data-id="${esc(o.id)}">
        <div class="pv-head"><h3>🎟️ ${esc(o.title)}</h3><div class="pv-badges"><span class="pill ${cls}">${label}</span><span class="pill fol">${o.cost} points</span></div></div>
        <p class="muted offer-show">${esc(show)}${o.expiresAt ? ` · until ${esc(new Date(o.expiresAt).toLocaleDateString())}` : ''}</p>
        <div class="meter" aria-label="Tickets claimed">
          <div class="meter-bar"><div style="width:${pct}%"></div></div>
          <div class="meter-text"><span><b>${o.claimed}</b> of ${o.stock} claimed · <b>${o.left}</b> left</span><span><b>${o.redeemed}</b> used at the door</span></div>
        </div>
        <div class="pv-actions">
          <button type="button" class="ghost" data-act="toggle">${o.active ? 'Pause' : 'Resume'}</button>
          <button type="button" class="ghost" data-act="add" aria-expanded="false">+ Add tickets</button>
          <button type="button" class="ghost" data-act="list" aria-expanded="false">Tickets (${o.vouchers.length})</button>
        </div>
        <form class="pv-edit hidden" data-act="addform">
          <label>How many more tickets</label>
          <div class="copy"><input type="number" name="more" min="1" max="500" value="5" inputmode="numeric"><button type="submit">Add</button></div>
        </form>
        <div class="vlist hidden">${o.vouchers.length ? o.vouchers.map(v => `
          <div class="vrow"><span class="vname">${esc(v.userName || 'Fan')}</span><code>${esc(v.code.slice(0, 4))}••••</code>
            <span class="vstat s-${esc(v.status)}">${v.status === 'redeemed' ? `✓ used ${when(v.redeemedAt)}` : v.status === 'cancelled' ? 'given back' : `claimed ${when(v.issuedAt)}`}</span></div>`).join('')
          : '<p class="muted small">Nobody has claimed one yet.</p>'}</div>
      </article>`;
    }).join('');
  }

  $('offers').addEventListener('click', async e => {
    const el = e.target.closest('[data-act]'); if (!el) return;
    const card = el.closest('.offer'), o = offers.find(x => x.id === card.dataset.id);
    if (el.dataset.act === 'toggle') {
      const r = await Rewards.patch(me, o.id, { active: !o.active });
      if (!r.ok) return toast(r.data.error || 'Could not save');
      toast(o.active ? 'Offer paused' : 'Offer open again'); loadOffers();
    }
    if (el.dataset.act === 'add' || el.dataset.act === 'list') {
      const box = card.querySelector(el.dataset.act === 'add' ? '.pv-edit' : '.vlist');
      box.classList.toggle('hidden'); el.setAttribute('aria-expanded', String(!box.classList.contains('hidden')));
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
    if (!title) return msg('Give the offer a title.');
    if (!(cost >= 20 && cost <= 1000)) return msg('Cost: between 20 and 1000 points.');
    if (!(stock >= 1 && stock <= 500)) return msg('Tickets: between 1 and 500.');
    msg(''); $('oGo').disabled = true;
    const r = await Rewards.create(me, { title, description: $('oDesc').value.trim(), concertId: $('oShow').value || null, cost, stock,
      expiresAt: $('oUntil').value || null });
    $('oGo').disabled = false;
    if (!r.ok) return msg(r.data.error || 'Could not publish the offer');
    $('offerForm').reset(); $('offerForm').classList.add('hidden');
    toast('Offer published 🎟️'); loadOffers();
  };
})();
