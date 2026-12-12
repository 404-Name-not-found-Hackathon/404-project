/* public/rewards-ui.js - shared rewards pieces for the fan pages, the feed, the top nav and /rewards (issue #37 bundle).
 * Needs /rewards.css and /rewards-fan-api.js loaded first.
 *
 * window.HMRewards
 *   afterReview(el, response, kind)   thank-you screens: "+20 points", progress toward the cheapest reward, "Claim it"
 *   showEarned(el, points)            the same block from a ready {earned, reason, balance}
 *   loginHint(el)                     before a review: "Log in to earn points toward free tickets" (only when logged out)
 *   claim(reward)                     confirm step + claim. Resolves to { balance, ticket }, or null if the fan backed out
 *   confirmAction(options)            the confirm dialog on its own (used for "Give back")
 *   openTicket(ticket)                full-screen QR for the door
 *   refresh()                         re-read the balance and repaint every badge
 * Any link with the attribute data-rw-badge gets the balance as a small badge (listeners only).
 * After points change, document receives the event "hm:points" with detail { balance }.
 * Every text that comes from the server is written with textContent, never as HTML.
 */
(() => {
  'use strict';

  const api = window.HMRewardsAPI;
  const PAGE = '/rewards';   // the address of the rewards page (docs/rewards-spec.md)
  const LOGIN = '/login';
  const reduce = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };

  // Voucher status (spec: issued | redeemed | cancelled) -> what the fan reads
  const STATUS = {
    issued: { tag: 'Valid', door: '' },
    redeemed: { tag: 'Used', door: 'USED. Not valid.' },
    cancelled: { tag: 'Cancelled', door: 'CANCELLED. Not valid.' }
  };

  // el('p', { class: 'x' }, ['text', node]) - strings become text nodes, so nothing is ever parsed as HTML.
  function el(tag, attrs, children) {
    const node = document.createElement(tag);
    Object.keys(attrs || {}).forEach((name) => node.setAttribute(name, attrs[name]));
    (children || []).forEach((child) => {
      if (child != null) node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
    });
    return node;
  }

  const points = (n) => n + (Math.abs(n) === 1 ? ' point' : ' points');
  const loginHref = () => LOGIN + '?next=' + encodeURIComponent(location.pathname + location.search);
  const statusOf = (ticket) => STATUS[ticket.status] || { tag: String(ticket.status), door: 'Not valid.' };
  const messageOf = (err) => (err && err.reason ? err.message : "Couldn't reach the server. Check your connection and try again.");

  // ---- who is looking, and their balance: one cached read shared by the badge and the login line ----
  // A failed read gives known: false. Nothing is shown then, rather than guessing "logged out".
  let cached = null;
  function me(fresh) {
    if (!cached || fresh) {
      cached = api.account().then(
        (a) => ({ known: true, loggedIn: a.loggedIn, listener: a.listener, balance: a.points ? a.points.balance : null }),
        () => ({ known: false, loggedIn: false, listener: false, balance: null })
      );
    }
    return cached;
  }
  function publish(balance) {
    const state = { known: true, loggedIn: true, listener: true, balance };
    cached = Promise.resolve(state);
    paintBadges(state);
    document.dispatchEvent(new CustomEvent('hm:points', { detail: { balance } }));
  }
  let lastState = null;
  function paintBadges(state) {
    lastState = state;
    const show = state.listener && typeof state.balance === 'number';
    document.querySelectorAll('[data-rw-badge]').forEach((link) => {
      let badge = link.querySelector('.rw-badge');
      if (!badge) { badge = el('span', { class: 'rw-badge' }); link.appendChild(badge); }
      badge.textContent = '';
      badge.hidden = !show;
      if (show) {
        badge.appendChild(document.createTextNode(String(state.balance)));
        badge.appendChild(el('span', { class: 'rw-sr' }, [' points']));
      }
    });
  }
  function refresh() { return me(true).then(paintBadges); }

  // ---- small parts ----
  function countUp(node, to, prefix, suffix) {
    const show = (n) => { node.textContent = prefix + n + suffix; };
    if (reduce.matches || !window.requestAnimationFrame) { show(to); return; }
    const start = performance.now();
    const duration = 700;
    (function frame(now) {
      const k = Math.min(1, Math.max(0, (now - start) / duration));
      show(Math.round(to * (1 - Math.pow(1 - k, 3))));   // ease-out
      if (k < 1) requestAnimationFrame(frame);
    })(start);
  }

  // Progress bar. Only transform is animated (the fill is scaled), per the motion rules of issue #28.
  function bar(value, max, label) {
    const fill = el('i');
    const node = el('div', { class: 'rw-bar', role: 'progressbar', 'aria-label': label, 'aria-valuemin': '0', 'aria-valuemax': String(max) }, [fill]);
    const set = (v) => {
      node.setAttribute('aria-valuenow', String(Math.max(0, Math.min(v, max))));
      node.setAttribute('aria-valuetext', v + ' of ' + points(max));
      fill.style.setProperty('--p', String(max > 0 ? Math.max(0, Math.min(1, v / max)) : 0));
    };
    set(value);
    return { node, set };
  }

  // The ticket's QR picture comes from the server (spec: qr: '/qr.svg?data=...'). If it cannot be loaded,
  // onMissing runs and the readable code is what the fan shows at the door.
  function qrImage(ticket, onMissing) {
    const img = el('img', { src: ticket.qr, alt: '', width: '240', height: '240', decoding: 'async' });
    img.addEventListener('error', () => onMissing(img), { once: true });
    return img;
  }

  // ---- confirm dialog ----
  // options: { text, detail, confirmLabel, busyLabel, run }. run() returns a promise and never runs twice at once.
  // Resolves to run()'s result, or null when the fan cancels.
  function confirmAction(options) {
    const opener = document.activeElement;
    if (!window.HTMLDialogElement || !HTMLDialogElement.prototype.showModal) {
      if (!window.confirm(options.text + (options.detail ? '\n' + options.detail : ''))) return Promise.resolve(null);
      return options.run().catch((err) => { window.alert(messageOf(err)); return null; });
    }
    return new Promise((resolve) => {
      const error = el('p', { class: 'err', role: 'alert' });
      const cancel = el('button', { type: 'button', class: 'ghost rw-btn' }, ['Cancel']);
      const ok = el('button', { type: 'button', class: 'rw-btn' }, [options.confirmLabel]);
      const dialog = el('dialog', { class: 'rw-dialog', 'aria-labelledby': 'rw-dialog-title' }, [
        el('h2', { id: 'rw-dialog-title' }, [options.text]),
        options.detail ? el('p', { class: 'muted' }, [options.detail]) : null,
        error,
        el('div', { class: 'rw-actions' }, [cancel, ok])
      ]);
      let busy = false;
      let result = null;

      cancel.addEventListener('click', () => dialog.close());
      dialog.addEventListener('cancel', (e) => { if (busy) e.preventDefault(); });   // Esc while the request is running
      dialog.addEventListener('click', (e) => {                                      // tap outside the box
        if (busy || e.target !== dialog) return;
        const box = dialog.getBoundingClientRect();
        if (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom) dialog.close();
      });
      dialog.addEventListener('close', () => {
        dialog.remove();
        if (opener && opener.isConnected && opener.focus) opener.focus();
        resolve(result);
      });
      ok.addEventListener('click', () => {
        if (busy) return;   // a double tap must not spend twice
        busy = true;
        ok.disabled = cancel.disabled = true;
        ok.textContent = options.busyLabel;
        error.textContent = '';
        options.run().then((value) => {
          busy = false;
          result = value;
          dialog.close();
        }, (err) => {
          busy = false;
          cancel.disabled = false;
          ok.textContent = options.confirmLabel;
          ok.disabled = !!(err && err.reason);   // a "no" from the server stays a "no"; a dropped connection can be retried
          error.textContent = messageOf(err);
          if (err && err.reason === 'logged_out') error.appendChild(el('a', { href: loginHref() }, [' Log in']));
          (ok.disabled ? cancel : ok).focus();
        });
      });

      document.body.appendChild(dialog);
      dialog.showModal();
    });
  }

  // reward: an item from HMRewardsAPI.rewards()
  function claim(reward) {
    return confirmAction({
      text: 'Spend ' + points(reward.cost) + ' on 1 ticket?',
      detail: reward.name,
      confirmLabel: 'Claim',
      busyLabel: 'Claiming\u2026',
      run: () => api.claim(reward)
    }).then((res) => {
      if (res) publish(res.balance);
      return res;
    });
  }

  // ---- full-screen ticket for the door ----
  // A web page cannot change the screen brightness. What it can do: a pure white screen, the largest QR that
  // fits, and a wake lock so the screen does not dim or lock while the fan waits in the queue.
  function openTicket(ticket) {
    const opener = document.activeElement;
    const valid = ticket.status === 'issued';
    const hint = valid ? el('p', { class: 'rw-full-hint' }, ['Turn your screen brightness up.']) : null;
    const frame = el('div', { class: 'rw-full-qr' });
    frame.appendChild(qrImage(ticket, () => {
      frame.remove();
      if (hint) hint.textContent = 'The QR code could not be loaded. Show this code at the door.';
    }));
    const closeButton = el('button', { type: 'button', class: 'rw-full-close' }, ['Close']);
    const dialog = el('dialog', { class: 'rw-full', 'data-status': String(ticket.status), 'aria-label': 'Ticket' }, [
      closeButton,
      el('p', { class: 'rw-full-title' }, [ticket.name]),
      ticket.meta.length ? el('p', { class: 'rw-full-meta' }, [ticket.meta.join(' \u00b7 ')]) : null,
      valid ? null : el('p', { class: 'rw-full-invalid' }, [statusOf(ticket).door]),
      frame,
      el('p', { class: 'rw-code' }, [ticket.code]),
      hint
    ]);
    const modal = typeof dialog.showModal === 'function';
    let open = true;
    let lock = null;

    function keepAwake() {
      if (!open || !valid || !navigator.wakeLock || document.visibilityState !== 'visible') return;
      if (lock && lock.released === false) return;   // still held
      navigator.wakeLock.request('screen').then((sentinel) => {
        if (open) lock = sentinel; else sentinel.release();
      }, () => { /* refused (battery saver, not https): the ticket still works */ });
    }
    function finish() {
      if (!open) return;
      open = false;
      document.removeEventListener('visibilitychange', keepAwake);
      document.removeEventListener('keydown', onKey);
      if (lock) lock.release().catch(() => {});
      dialog.remove();
      if (opener && opener.isConnected && opener.focus) opener.focus();
    }
    function onKey(e) { if (e.key === 'Escape' && !modal) finish(); }

    closeButton.addEventListener('click', () => { if (modal) dialog.close(); else finish(); });
    dialog.addEventListener('close', finish);
    document.addEventListener('visibilitychange', keepAwake);   // the lock is dropped when the tab is hidden: take it again
    document.addEventListener('keydown', onKey);

    document.body.appendChild(dialog);
    if (modal) dialog.showModal(); else { dialog.setAttribute('open', ''); closeButton.focus(); }
    keepAwake();
  }

  // ---- fan pages ----
  function loginHint(container) {
    return me().then((state) => {
      container.textContent = '';
      if (state.known && !state.loggedIn) container.appendChild(el('a', { class: 'rw-link', href: loginHref() }, ['Log in to earn points toward free tickets']));
    });
  }

  // result: the `points` object of a review answer, {earned, reason, balance}. null: show nothing.
  // earned: null means "only the balance is known": the block then shows the progress bar without a "+N" line.
  function showEarned(container, result) {
    container.textContent = '';
    if (!result) return Promise.resolve();
    const spoken = el('p', { class: 'rw-sr', role: 'status' });
    const box = el('div', { class: 'rw-earned' }, [spoken]);
    container.appendChild(box);

    const known = typeof result.earned === 'number';   // false: only the balance is known (see rewards-listen.js)
    const earned = known ? result.earned : 0;
    if (!known) {
      // nothing to say about this review: the bar and the balance below are the whole block
    } else if (result.earned > 0) {
      const plus = el('p', { class: 'rw-plus', 'aria-hidden': 'true' });
      box.appendChild(plus);
      countUp(plus, result.earned, '+', result.earned === 1 ? ' point' : ' points');
      if (result.reason) box.appendChild(el('p', { class: 'rw-reason' }, [String(result.reason)]));
    } else {
      box.appendChild(el('p', { class: 'rw-note' }, ['No points this time' + (result.reason ? ': ' + result.reason : '') + '.']));
    }
    // Screen readers hear the final value once, not every frame of the count-up.
    setTimeout(() => {
      spoken.textContent = (earned > 0 ? 'You earned ' + points(earned) + '. ' : '') + 'You have ' + points(result.balance) + '.';
    }, 150);
    publish(result.balance);

    // The bar counts toward the cheapest reward on offer (spec, Pages table).
    return api.rewards().then((list) => list.slice().sort((a, b) => a.cost - b.cost)[0] || null, () => null).then((goal) => {
      if (!goal) { box.appendChild(el('p', { class: 'rw-goal' }, ['You have ' + points(result.balance) + '.'])); return; }
      const progress = bar(result.balance - earned, goal.cost, 'Points toward a free ticket');
      const enough = result.balance >= goal.cost;
      const actions = el('div', { class: 'rw-actions' });
      box.appendChild(progress.node);
      box.appendChild(el('p', { class: 'rw-goal' }, [
        el('b', {}, [result.balance + ' / ' + goal.cost]),
        (enough ? ' Enough for ' : ' to ') + (goal.show ? 'a free ticket for ' : '') + goal.name
      ]));
      box.appendChild(actions);
      void progress.node.offsetWidth;        // let the bar start from the old balance, then fill
      progress.set(result.balance);

      if (enough) {
        const button = el('button', { type: 'button', class: 'rw-btn' }, ['Claim it']);
        button.addEventListener('click', () => {
          claim(goal).then((res) => {
            if (!res) return;
            const link = el('a', { class: 'btn rw-btn', href: PAGE + '#tickets' }, ['My tickets']);
            actions.textContent = '';
            actions.appendChild(el('p', { class: 'rw-done', role: 'status' }, ['Ticket claimed. You have ' + points(res.balance) + ' left.']));
            actions.appendChild(link);
            link.focus();
          });
        });
        actions.appendChild(button);
      } else {
        actions.appendChild(el('a', { class: 'rw-link', href: PAGE }, ['See all rewards']));
      }
    });
  }

  // response: the parsed answer of the review / track test submit. kind: 'track' | 'concert'.
  function afterReview(container, response, kind) {
    return api.pointsFromReview(response, kind).then((result) => showEarned(container, result), () => { container.textContent = ''; });
  }

  window.HMRewards = { PAGE, afterReview, showEarned, loginHint, claim, confirmAction, openTicket, refresh, publish, bar, qrImage, el, points, loginHref, statusOf, messageOf };

  // The shared top nav (nav.js) is drawn after HM.ready, and can be drawn again later (HM.render).
  function start() {
    const hasLink = () => !!document.querySelector('[data-rw-badge]');
    const first = () => { if (hasLink()) refresh(); };
    const ready = window.HM && window.HM.ready;
    if (ready && typeof ready.then === 'function') ready.then(first, first); else first();
    const nav = document.getElementById('topnav');
    if (nav && window.MutationObserver) {
      new MutationObserver(() => {
        if (!hasLink() || document.querySelector('[data-rw-badge] .rw-badge')) return;
        if (lastState) paintBadges(lastState); else refresh();
      }).observe(nav, { childList: true });
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
