// Landing "/": logged-in people see a shortcut to their own page instead of the sign-up cards.
HM.ready.then(user => {
  if (!user) return;
  const artist = user.role === 'artist';
  document.getElementById('rolesPick').classList.add('hidden');
  document.getElementById('haveAccount').classList.add('hidden');
  document.getElementById('wbTitle').textContent = `Hi, ${user.name}!`;
  document.getElementById('wbText').textContent = artist
    ? 'Your previews, listens and fan maps are in your studio.'
    : 'New unreleased tracks from the artists you follow are in your feed.';
  const go = document.getElementById('wbGo');
  go.href = artist ? '/studio' : '/feed';
  go.textContent = artist ? 'Open my studio →' : 'Open my feed →';
  document.getElementById('welcomeBack').classList.remove('hidden');
});

// "Just want to try it?": opens and closes with a height animation instead of jumping
(() => {
  const det = document.querySelector('details.quick'); if (!det) return;
  const sum = det.querySelector('summary'), body = det.querySelector('.quick-body');
  let anim = null;
  sum.addEventListener('click', e => {
    e.preventDefault();
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) { det.open = !det.open; return; }
    const opening = !det.open || det.classList.contains('closing');
    const from = det.open ? body.offsetHeight : 0;
    if (anim) anim.cancel();
    det.open = true;
    det.classList.toggle('closing', !opening);
    const to = opening ? body.scrollHeight : 0;
    anim = body.animate([{ height: `${from}px`, opacity: from ? 1 : 0 }, { height: `${to}px`, opacity: to ? 1 : 0 }],
      { duration: opening ? 320 : 240, easing: opening ? 'cubic-bezier(.2,.8,.2,1)' : 'cubic-bezier(.4,0,1,1)' });
    anim.onfinish = () => {
      anim = null;
      if (!opening) { det.open = false; det.classList.remove('closing'); }
      else if (det.getBoundingClientRect().bottom > innerHeight) sum.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };
  });
})();

// Watermelon-style effects (fx.js): the headline arrives word by word, the two cards rise in and lean towards the
// pointer with a soft light, the rest rises in as you scroll. Nothing moves with reduced motion.
if (window.HMFx) {
  HMFx.words(document.querySelector('.hero h1'));
  HMFx.reveal('.role-card', { stagger: 140 });
  HMFx.tilt('.role-card'); HMFx.spotlight('.role-card, .tile, .steps3 li, .welcome-back');
  HMFx.reveal('.steps3 li', { stagger: 90 }); HMFx.reveal('.shot-fig'); HMFx.reveal('.tiles .tile', { stagger: 90 });
}
