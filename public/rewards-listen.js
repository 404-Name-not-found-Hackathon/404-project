/* public/rewards-listen.js - rewards on the fan listening page (issue #37 bundle).
 * Start screen: "Log in to earn points toward free tickets" under the intro, only for logged-out fans.
 * It is a plain link. It never disables or delays the Start button.
 * The points after a review ("+20 points", progress, "Claim") are shown by points.js (#64), which listen.js calls
 * with the review's answer, so this file no longer watches fetch or adds a second block on the thank-you screen.
 */
(() => {
  'use strict';
  const ui = window.HMRewards;
  if (!ui) return;
  function addHint() {
    const anchor = document.getElementById('social');
    if (!anchor || document.getElementById('rwHint')) return;
    const box = ui.el('div', { id: 'rwHint' });
    anchor.insertAdjacentElement('afterend', box);
    ui.loginHint(box);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', addHint); else addHint();
})();
