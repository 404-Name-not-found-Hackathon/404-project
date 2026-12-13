// Sonner-style toasts (after Watermelon UI's "Sonner"), plain JS, no dependencies.
// Every page already shows its messages through a #toast element (nav.js, studio.js, dashboard.js, …). This file
// takes over that element without touching those functions: whenever #toast is shown, the same text becomes a toast
// in a stack at the bottom. Newest in front, older ones tucked behind; hover or focus spreads them out; they leave
// after 4 s (paused while hovered), with ✕, or with a swipe. The kind (success / error / info) is read from the words.
// Reduced motion: no sliding, they just appear and fade.
// Also: window.HMToast(text, { type: 'success' | 'error' | 'info', action: { label, onClick } }) for new code.
(() => {
  if (window.HMToast) return;
  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const MAX_SHOWN = 3, LIFE = 4000;
  let region = null;
  const items = [];

  function ensureRegion() {
    if (region) return region;
    region = document.createElement('section');
    region.className = 'sn-region';
    region.setAttribute('aria-label', 'Notifications');
    region.setAttribute('aria-live', 'polite');
    region.addEventListener('mouseenter', () => { region.classList.add('sn-open'); items.forEach(pause); layout(); });
    region.addEventListener('mouseleave', () => { region.classList.remove('sn-open'); items.forEach(resume); layout(); });
    region.addEventListener('focusin', () => { region.classList.add('sn-open'); layout(); });
    region.addEventListener('focusout', () => { region.classList.remove('sn-open'); layout(); });
    document.body.appendChild(region);
    document.documentElement.classList.add('sonner-on'); // hides the old single #toast
    return region;
  }

  const ERR = /\b(error|could ?n.t|cannot|can.t|failed|wrong|not (found|allowed|logged|enough|a )|too many|slow down|try again|expired|invalid|missing|refused|up to \d)/i;
  const OK = /🎉|✓|\b(saved|copied|done|sent|you follow|claimed|guest list|removed|added|created|published|updated|unfollowed|thanks|welcome)\b/i;
  const typeOf = text => (ERR.test(text) && !/🎉/.test(text) ? 'error' : OK.test(text) ? 'success' : 'info');
  const ICON = { success: '✓', error: '!', info: 'i' };

  function show(text, opts = {}) {
    text = String(text || '').trim();
    if (!text) return;
    const reg = ensureRegion();
    // the same message again while it's still on screen: refresh it instead of stacking a copy
    const same = items.find(x => x.text === text && !x.leaving);
    if (same) { same.left = LIFE; resume(same); bump(same.el); return; }
    const type = opts.type || typeOf(text);
    const el = document.createElement('div');
    el.className = `sn-toast sn-${type}`;
    el.setAttribute('role', type === 'error' ? 'alert' : 'status');
    el.innerHTML = `<span class="sn-icon" aria-hidden="true">${ICON[type]}</span><p class="sn-text"></p>`
      + (opts.action ? '<button type="button" class="sn-action"></button>' : '')
      + '<button type="button" class="sn-x" aria-label="Dismiss">✕</button>';
    el.querySelector('.sn-text').textContent = text;
    const item = { el, text, left: LIFE, timer: null, started: 0, leaving: false };
    if (opts.action) {
      const b = el.querySelector('.sn-action'); b.textContent = opts.action.label;
      b.onclick = () => { try { opts.action.onClick(); } finally { dismiss(item); } };
    }
    el.querySelector('.sn-x').onclick = () => dismiss(item);
    swipe(item);
    reg.appendChild(el);
    items.push(item);
    requestAnimationFrame(() => { el.classList.add('sn-in'); layout(); });
    if (!reg.classList.contains('sn-open')) resume(item);
    while (items.filter(x => !x.leaving).length > MAX_SHOWN + 2) dismiss(items.find(x => !x.leaving));
  }
  function bump(el) { if (!reduced()) el.animate([{ transform: el.style.transform + ' scale(1.03)' }, { transform: el.style.transform }], { duration: 220 }); }
  function pause(item) { if (item.timer) { clearTimeout(item.timer); item.timer = null; item.left -= Date.now() - item.started; } }
  function resume(item) {
    if (item.leaving || item.timer) return;
    item.started = Date.now();
    item.timer = setTimeout(() => dismiss(item), Math.max(800, item.left));
  }
  function dismiss(item) {
    if (!item || item.leaving) return;
    item.leaving = true; clearTimeout(item.timer);
    item.el.classList.add('sn-out');
    setTimeout(() => { item.el.remove(); items.splice(items.indexOf(item), 1); layout(); }, reduced() ? 120 : 260);
    layout();
  }
  // newest at the front; older ones behind it, a little smaller and higher (or spread out while hovered)
  function layout() {
    const live = items.filter(x => !x.leaving).reverse();
    const open = region && region.classList.contains('sn-open');
    let y = 0;
    live.forEach((x, i) => {
      const h = x.el.offsetHeight || 56;
      const hidden = i >= MAX_SHOWN;
      x.el.style.setProperty('--sn-y', `${open ? -y : -i * 12}px`);
      x.el.style.setProperty('--sn-s', open ? 1 : Math.max(0.8, 1 - i * 0.06));
      x.el.style.zIndex = String(100 - i);
      x.el.classList.toggle('sn-hidden', hidden && !open);
      x.el.classList.toggle('sn-behind', i > 0 && !open);
      y += h + 10;
    });
    if (region) region.style.setProperty('--sn-h', open ? `${y}px` : `${(live[0] && live[0].el.offsetHeight) || 0}px`);
  }
  // swipe down or sideways to dismiss
  function swipe(item) {
    let x0 = 0, y0 = 0, on = false;
    item.el.addEventListener('pointerdown', e => { if (e.target.closest('button')) return; on = true; x0 = e.clientX; y0 = e.clientY; item.el.setPointerCapture(e.pointerId); pause(item); });
    item.el.addEventListener('pointermove', e => {
      if (!on) return;
      const dx = e.clientX - x0, dy = Math.max(0, e.clientY - y0);
      item.el.style.setProperty('--sn-dx', `${dx}px`); item.el.style.setProperty('--sn-dy', `${dy}px`);
      item.el.style.opacity = String(Math.max(0.2, 1 - (Math.abs(dx) + dy) / 220));
    });
    const end = e => {
      if (!on) return; on = false;
      const dx = e.clientX - x0, dy = e.clientY - y0;
      item.el.style.removeProperty('--sn-dx'); item.el.style.removeProperty('--sn-dy'); item.el.style.opacity = '';
      if (Math.abs(dx) > 80 || dy > 50) dismiss(item); else resume(item);
    };
    item.el.addEventListener('pointerup', end); item.el.addEventListener('pointercancel', end);
  }

  // ---------- take over the old #toast ----------
  let last = '', lastAt = 0;
  function fromOld(t) {
    if (!t.classList.contains('show')) return;
    const text = t.textContent.trim(), now = Date.now();
    if (text === last && now - lastAt < 300) return; // the same call seen twice (class + text change)
    last = text; lastAt = now;
    show(text);
  }
  function watch(t) {
    if (t.dataset.sonner) return;
    t.dataset.sonner = '1';
    new MutationObserver(() => fromOld(t)).observe(t, { attributes: true, attributeFilter: ['class'], childList: true, characterData: true, subtree: true });
  }
  function start() {
    const t = document.getElementById('toast'); if (t) watch(t);
    // nav.js creates #toast the first time it needs it
    new MutationObserver(muts => { for (const m of muts) for (const n of m.addedNodes) if (n.id === 'toast') watch(n); })
      .observe(document.body, { childList: true });
  }
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);

  window.HMToast = show;
})();
