/* public/rewards-listen.js - puts the rewards pieces on the fan listening page (issue #37 bundle).
 * Loaded by listen.html BEFORE listen.js, after rewards-fan-api.js and rewards-ui.js. It does not change listen.js:
 *   1. Start screen: "Log in to earn points toward free tickets" under the intro, only for logged-out fans.
 *      It is a plain link. It never disables or delays the Start button.
 *   2. Thank-you screen: the points block ("+20 points", progress, "Claim it").
 *      The points come from the answer to POST /api/tests/:id/sessions (points: {earned, reason, balance}).
 *      This file reads that answer by watching fetch; the request and its answer reach listen.js unchanged.
 *      If no such answer was seen (the review was sent another way, or was already sent earlier), a logged-in
 *      listener still gets their balance and the progress bar, without the "+N".
 * Cleaner once someone edits listen.js: call HMRewards.afterReview(el, answer, 'track') there and delete part 2.
 */
(() => {
  'use strict';
  const ui = window.HMRewards;
  const api = window.HMRewardsAPI;
  if (!ui || !api) return;

  const SESSION = /\/api\/tests\/[^/?#]+\/sessions(?:[?#]|$)/;
  let pending = null;      // promise of the review answer's points object, once the request was seen
  let shown = false;       // the thank-you screen is on screen
  let rendered = false;

  // ---- 1. start screen ----
  function addHint() {
    const anchor = document.getElementById('social');
    if (!anchor || document.getElementById('rwHint')) return;
    const box = ui.el('div', { id: 'rwHint' });
    anchor.insertAdjacentElement('afterend', box);
    ui.loginHint(box);
  }

  // ---- 2. thank-you screen ----
  function holder() {
    let box = document.getElementById('rwEarned');
    if (box) return box;
    const anchor = document.getElementById('thanksText');
    if (!anchor) return null;
    box = ui.el('div', { id: 'rwEarned' });
    anchor.insertAdjacentElement('afterend', box);
    return box;
  }

  function balanceOnly(box) {
    return api.account().then((a) => {
      if (a.listener && a.points) return ui.showEarned(box, { earned: null, reason: null, balance: a.points.balance });
    }, () => {});
  }

  function render() {
    if (rendered || !shown) return;
    const box = holder();
    if (!box) return;
    rendered = true;
    if (!pending) { balanceOnly(box); return; }
    pending.then((result) => (result ? ui.showEarned(box, result) : balanceOnly(box)), () => balanceOnly(box));
  }

  function onThanksShown() {
    if (shown) return;
    shown = true;
    if (pending) render();
    else setTimeout(render, 1500);   // give a review that is sent after the screen change time to be seen
  }

  function watchThanks() {
    const thanks = document.getElementById('thanks');
    if (!thanks) return;
    const check = () => { if (!thanks.classList.contains('hidden')) onThanksShown(); };
    new MutationObserver(check).observe(thanks, { attributes: true, attributeFilter: ['class'] });
    check();
  }

  // Watch fetch for the review being saved. The original promise is returned untouched; the answer is read from a copy.
  if (typeof window.fetch === 'function') {
    const original = window.fetch;
    window.fetch = function (input, init) {
      const promise = original.apply(this, arguments);
      try {
        const url = typeof input === 'string' ? input : (input && input.url) || '';
        const method = String((init && init.method) || (input && input.method) || 'GET').toUpperCase();
        if (method === 'POST' && SESSION.test(url)) {
          pending = promise
            .then((res) => (res.ok ? res.clone().json() : null))
            .then((answer) => (answer ? api.pointsFromReview(answer, 'track') : null))
            .catch(() => null);
          if (shown) render();
        }
      } catch (e) { /* never get in the way of the page's own request */ }
      return promise;
    };
  }

  const start = () => { addHint(); watchThanks(); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
