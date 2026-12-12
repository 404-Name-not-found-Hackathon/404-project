/* public/rewards.js - the /rewards page: balance, rewards to claim, my tickets, points history (issue #37 bundle). */
(() => {
  'use strict';

  const api = window.HMRewardsAPI;
  const ui = window.HMRewards;
  const el = ui.el;
  const points = ui.points;
  const root = document.getElementById('rw-root');
  const live = document.getElementById('rw-live');

  // History entry kinds (spec: track | concert | claim | refund) -> label
  const KIND = { track: 'Track test', concert: 'Concert review', claim: 'Ticket claimed', refund: 'Ticket given back' };

  let state = null;   // { points: {balance, today, dailyCap, history}, rewards: [], tickets: [] }

  const say = (text) => { live.textContent = ''; setTimeout(() => { live.textContent = text; }, 100); };
  const section = (title, id, children) => el('section', { class: 'rw-section' }, [el('h2', id ? { id, tabindex: '-1' } : {}, [title])].concat(children));
  const time = (iso) => { const t = new Date(iso).getTime(); return isNaN(t) ? 0 : t; };

  function skeleton() {
    const shape = (style) => el('span', { class: 'skel rw-skel', style });   // .skel adds the shimmer of #28 where it is merged
    const card = () => el('div', { class: 'panel' }, [shape('width:60%;height:20px'), shape('width:35%')]);
    root.setAttribute('aria-busy', 'true');
    root.textContent = '';
    root.appendChild(el('div', { 'aria-hidden': 'true' }, [shape('width:40%;height:48px;margin-bottom:24px'), card(), card(), card()]));
    say('Loading your rewards');
  }

  const fetchLists = () => Promise.all([api.rewards(), api.vouchers()]);

  function load() {
    skeleton();
    api.account().then((account) => {
      if (!account.loggedIn) return renderMessage('Log in to see your points and tickets.', el('a', { class: 'btn rw-btn', href: ui.loginHref() }, ['Log in']));
      if (!account.listener) return renderMessage('Points and free tickets are for listener accounts. Your ticket offers are in your studio.', el('a', { class: 'btn rw-btn', href: '/studio' }, ['Open my studio']));
      return fetchLists().then(([rewards, tickets]) => {
        state = { points: account.points, rewards, tickets };
        root.removeAttribute('aria-busy');
        render();
        say('You have ' + points(state.points.balance) + '.');
        if (location.hash === '#tickets') document.getElementById('tickets').scrollIntoView();
      });
    }).catch((err) => {
      if (err && err.reason === 'logged_out') renderMessage('Log in to see your points and tickets.', el('a', { class: 'btn rw-btn', href: ui.loginHref() }, ['Log in']));
      else renderError(err);
    });
  }

  // After a claim or a give back: re-read everything from the server and repaint, without a page reload.
  // If that read fails, `fallback` patches what is on screen so the fan still sees the result of the action.
  function update(message, fallback, fallbackMessage) {
    return Promise.all([api.points(), api.rewards(), api.vouchers()]).then(([p, rewards, tickets]) => {
      if (!p) { load(); return null; }   // the session ended in between
      state = { points: p, rewards, tickets };
      ui.publish(p.balance);
      return message;
    }, () => { fallback(state); return fallbackMessage || message; }).then((text) => {
      if (!text) return;
      render();
      const heading = document.getElementById('tickets');
      heading.focus({ preventScroll: true });
      heading.scrollIntoView({ block: 'start' });
      say(text.replace('{balance}', points(state.points.balance)));
    });
  }

  function renderMessage(text, action) {
    root.removeAttribute('aria-busy');
    root.textContent = '';
    root.appendChild(el('div', { class: 'panel' }, [el('p', {}, [text]), el('div', { class: 'rw-actions' }, [action])]));
    say(text);
  }

  function renderError(err) {
    const retry = el('button', { type: 'button', class: 'rw-btn' }, ['Try again']);
    retry.addEventListener('click', load);
    root.removeAttribute('aria-busy');
    root.textContent = '';
    root.appendChild(el('div', { class: 'panel' }, [
      el('p', { class: 'err', role: 'alert' }, ["We couldn't load your rewards. " + ui.messageOf(err)]),
      el('div', { class: 'rw-actions' }, [retry])
    ]));
  }

  function rewardCard(reward) {
    const balance = state.points.balance;
    const mine = state.tickets.some((t) => t.status === 'issued' && t.rewardId === reward.id);
    const facts = reward.meta.slice();
    if (typeof reward.left === 'number') facts.push(reward.left + ' left');
    const card = el('div', { class: 'panel rw-item' }, [
      el('h3', {}, [reward.name]),
      facts.length ? el('p', { class: 'muted small' }, [facts.join(' \u00b7 ')]) : null
    ]);
    if (mine) {
      card.appendChild(el('p', { class: 'muted' }, ['You have this ticket. ', el('a', { href: '#tickets' }, ['See it below'])]));
    } else if (balance >= reward.cost) {
      const button = el('button', { type: 'button', class: 'rw-btn' }, ['Claim']);
      button.addEventListener('click', () => {
        ui.claim(reward).then((res) => {
          if (!res) return;
          update('Ticket claimed. You have {balance} left.', (s) => { s.points.balance = res.balance; s.tickets.push(res.ticket); });
        });
      });
      card.appendChild(el('p', { class: 'muted' }, [points(reward.cost)]));
      card.appendChild(el('div', { class: 'rw-actions' }, [button]));
    } else {
      card.appendChild(el('p', { class: 'muted' }, [points(reward.cost - balance) + ' to go']));
      card.appendChild(ui.bar(balance, reward.cost, 'Points toward ' + reward.name).node);
      card.appendChild(el('p', { class: 'rw-goal' }, [el('b', {}, [balance + ' / ' + reward.cost])]));
    }
    return card;
  }

  function ticketCard(ticket) {
    const status = ui.statusOf(ticket);
    const valid = ticket.status === 'issued';
    const body = el('div', {}, [
      el('h3', {}, [ticket.name]),
      ticket.meta.length ? el('p', { class: 'muted small' }, [ticket.meta.join(' \u00b7 ')]) : null,
      el('span', { class: valid ? 'rw-pill rw-ok' : 'rw-pill' }, [status.tag]),
      el('p', { class: 'rw-code' }, [ticket.code])
    ]);
    const card = el('article', { class: 'panel rw-ticket', 'data-status': String(ticket.status) });
    // Tickets are a guest list now (#61: no door scanner), so the server sends no QR: say how to get in instead
    const hasQr = !!ticket.qr;
    if (hasQr) {
      const qrButton = el('button', { type: 'button', class: 'rw-qrbtn', 'aria-label': 'Show the QR code full screen' });
      qrButton.appendChild(ui.qrImage(ticket, () => { qrButton.remove(); card.classList.add('rw-noqr'); }));
      qrButton.addEventListener('click', () => ui.openTicket(ticket));
      card.appendChild(qrButton);
    } else {
      card.classList.add('rw-noqr');
      if (valid) body.appendChild(el('p', { class: 'rw-guest' }, ['✓ You’re on the guest list. Say your name at the door.']));
    }

    if (valid) {
      const show = hasQr ? el('button', { type: 'button', class: 'rw-btn' }, ['Show at the door']) : null;
      const giveBack = el('button', { type: 'button', class: 'ghost rw-btn' }, ['Give back']);
      if (show) show.addEventListener('click', () => ui.openTicket(ticket));
      giveBack.addEventListener('click', () => {
        ui.confirmAction({
          text: 'Give back this ticket?',
          detail: ticket.name + '. Your points come back.',
          confirmLabel: 'Give back',
          busyLabel: 'Giving back\u2026',
          run: () => api.cancel(ticket.code)
        }).then((done) => {
          if (!done) return;
          // If the re-read fails, the balance on screen is left as it was: the refund amount is the server's to say.
          update('Ticket given back. You have {balance}.', (s) => {
            const t = s.tickets.find((x) => x.code === ticket.code);
            if (t) t.status = 'cancelled';
            s.stale = true;
          }, 'Ticket given back.');
        });
      });
      body.appendChild(el('div', { class: 'rw-actions' }, [show, giveBack].filter(Boolean)));
    }
    card.appendChild(body);
    return card;
  }

  function historyRow(entry) {
    const when = entry.at ? api.dateText(entry.at) : '';
    const amount = Number(entry.points) || 0;
    return el('li', {}, [
      el('span', {}, [
        KIND[entry.kind] || 'Points',
        when ? el('span', { class: 'muted small' }, [' ' + when]) : null,
        entry.note ? el('span', { class: 'rw-hist-note muted small' }, [String(entry.note)]) : null
      ]),
      el('b', { class: amount < 0 ? 'rw-neg' : 'rw-pos' }, [(amount > 0 ? '+' : '') + amount])
    ]);
  }

  function render() {
    const p = state.points;
    const mine = (r) => state.tickets.some((t) => t.status === 'issued' && t.rewardId === r.id);
    const byCost = (a, b) => a.cost - b.cost;
    const now = state.rewards.filter((r) => !mine(r) && p.balance >= r.cost).sort(byCost);
    const later = state.rewards.filter((r) => !mine(r) && p.balance < r.cost).sort(byCost);
    const held = state.rewards.filter(mine);
    const tickets = state.tickets.slice().sort((a, b) => ((b.status === 'issued') - (a.status === 'issued')) || (time(b.issuedAt) - time(a.issuedAt)));
    const history = (p.history || []).slice().sort((a, b) => time(b.at) - time(a.at));

    root.textContent = '';
    root.appendChild(el('p', { class: 'rw-balance' }, [el('b', {}, [String(p.balance)]), p.balance === 1 ? ' point' : ' points']));
    if (state.stale) {
      const again = el('button', { type: 'button', class: 'ghost rw-btn' }, ['Refresh']);
      again.addEventListener('click', load);
      root.appendChild(el('p', { class: 'rw-note' }, ['Your points are being updated. ', again]));
    }
    if (typeof p.today === 'number' && typeof p.dailyCap === 'number') {
      root.appendChild(el('p', { class: 'muted small rw-today' }, ['Earned today: ' + p.today + ' of ' + p.dailyCap + '. A review still counts after that, it just earns no points.']));
    }
    if (now.length) root.appendChild(section('You can claim now', '', now.map(rewardCard)));
    if (later.length || held.length) root.appendChild(section(now.length ? 'Keep going' : 'Rewards', '', later.concat(held).map(rewardCard)));
    if (!state.rewards.length) root.appendChild(el('p', { class: 'muted rw-section' }, ['No rewards right now. Check back soon.']));

    root.appendChild(section('My tickets', 'tickets', tickets.length
      ? tickets.map(ticketCard)
      : [el('p', { class: 'muted' }, ['No tickets yet. Claim a reward and it shows up here.'])]));

    root.appendChild(el('details', { class: 'rw-history' }, [
      el('summary', {}, ['Points history']),
      history.length
        ? el('ul', { class: 'rw-hist' }, history.map(historyRow))
        : el('p', { class: 'muted' }, ['No points yet. Your first review starts the list.'])
    ]));
  }

  load();
})();
