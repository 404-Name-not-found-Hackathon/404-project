// HypeMap FX: small "Watermelon-style" effects in plain JS, no dependencies.
// Rules from the motion system (#28): transform and opacity only, tokens from style.css, nothing moves with reduced motion,
// and content is never hidden for long: if an effect can't run, the page just shows everything.
//
// window.HMFx
//   reveal(target, { stagger })  cards fade + rise in as they scroll into view, one after another
//   spotlight(target)            a soft light follows the pointer over cards (mouse/trackpad only)
//   tilt(target, { max })        cards lean a little towards the pointer (mouse/trackpad only)
//   words(el)                    a heading appears word by word
//   confetti({ x, y })           confetti cannons with gravity, drag and flutter
//   auto(selector, kind, opts)   apply reveal / spotlight / tilt to matching elements, also ones added later
// target = a CSS selector, an element, or a list of elements
(() => {
  const mq = matchMedia('(prefers-reduced-motion: reduce)');
  const reduced = () => mq.matches;
  const finePointer = matchMedia('(hover: hover) and (pointer: fine)');
  const list = t => (typeof t === 'string' ? [...document.querySelectorAll(t)] : t instanceof Element ? [t] : [...(t || [])]);
  const ms = (name, fb) => { const v = parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name)); return isFinite(v) ? v : fb; };

  // ---------- reveal on scroll ----------
  let io = null;
  function observer() {
    if (io || !('IntersectionObserver' in window)) return io;
    io = new IntersectionObserver(entries => entries.forEach(e => {
      if (!e.isIntersecting) return;
      e.target.classList.add('fx-in'); io.unobserve(e.target);
    }), { rootMargin: '0px 0px -8% 0px', threshold: 0.08 });
    return io;
  }
  function reveal(target, { stagger = 70, max = 8 } = {}) {
    const els = list(target).filter(el => !el.dataset.fxR);
    if (!els.length) return;
    if (reduced() || !observer()) { els.forEach(el => { el.dataset.fxR = '1'; }); return; }
    // items that enter together get a short stagger; never more than `max` steps, so long lists don't wait
    els.forEach((el, i) => {
      el.dataset.fxR = '1';
      el.style.setProperty('--fx-d', `${Math.min(i, max) * stagger}ms`);
      el.classList.add('fx-r');
      io.observe(el);
    });
    // safety net: whatever hasn't been revealed after 1.6 s is shown anyway
    setTimeout(() => els.forEach(el => el.classList.add('fx-in')), 1600);
  }

  // ---------- spotlight + tilt (pointer devices only) ----------
  function spotlight(target) {
    if (!finePointer.matches) return;
    list(target).forEach(el => {
      if (el.dataset.fxS) return; el.dataset.fxS = '1';
      el.classList.add('fx-spot');
      el.addEventListener('pointermove', e => {
        const r = el.getBoundingClientRect();
        el.style.setProperty('--mx', `${e.clientX - r.left}px`); el.style.setProperty('--my', `${e.clientY - r.top}px`);
      });
    });
  }
  function tilt(target, { max = 4 } = {}) {
    if (!finePointer.matches) return;
    list(target).forEach(el => {
      if (el.dataset.fxT) return; el.dataset.fxT = '1';
      el.classList.add('fx-tilt');
      el.addEventListener('pointermove', e => {
        if (reduced()) return;
        const r = el.getBoundingClientRect(), x = (e.clientX - r.left) / r.width - 0.5, y = (e.clientY - r.top) / r.height - 0.5;
        el.style.transform = `perspective(900px) rotateX(${(-y * max).toFixed(2)}deg) rotateY(${(x * max).toFixed(2)}deg) translateY(-2px)`;
      });
      el.addEventListener('pointerleave', () => { el.style.transform = ''; });
    });
  }

  // ---------- heading word by word ----------
  function words(el) {
    if (!el || el.dataset.fxW) return;
    el.dataset.fxW = '1';
    if (reduced()) return;
    let i = 0;
    const split = node => [...node.childNodes].forEach(n => {
      if (n.nodeType === 3) {
        const frag = document.createDocumentFragment();
        n.textContent.split(/(\s+)/).forEach(part => {
          if (!part) return;
          if (/^\s+$/.test(part)) { frag.appendChild(document.createTextNode(part)); return; }
          const s = document.createElement('span'); s.className = 'fx-w'; s.style.setProperty('--i', i++); s.textContent = part;
          frag.appendChild(s);
        });
        n.replaceWith(frag);
      } else if (n.nodeType === 1) split(n);
    });
    split(el);
    el.classList.add('fx-words');
    requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add('fx-in')));
  }

  // ---------- confetti ----------
  const COLORS = ['#ffd166', '#ff4d6d', '#4dabff', '#3ddc97', '#ff8a5c', '#ffffff', '#8f7bff'];
  function confetti({ x, y, count = 150 } = {}) {
    if (reduced()) return;
    const W = innerWidth, H = innerHeight, dpr = Math.min(2, devicePixelRatio || 1);
    const c = document.createElement('canvas');
    c.setAttribute('aria-hidden', 'true');
    c.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:200';
    c.width = W * dpr; c.height = H * dpr; document.body.appendChild(c);
    const g = c.getContext('2d'); g.scale(dpr, dpr);
    // two cannons from the bottom corners + one burst at (x, y) (default: upper middle)
    const sources = [{ x: -10, y: H * 0.9, a: -60 }, { x: W + 10, y: H * 0.9, a: -120 }, { x: x ?? W / 2, y: y ?? H * 0.35, a: null }];
    const ps = [];
    sources.forEach((s, k) => {
      const n = Math.round(count * (k === 2 ? 0.3 : 0.35));
      for (let i = 0; i < n; i++) {
        const ang = (s.a == null ? Math.random() * 360 : s.a + (Math.random() - 0.5) * 40) * Math.PI / 180;
        const sp = s.a == null ? 4 + Math.random() * 7 : 11 + Math.random() * 9;
        ps.push({ x: s.x, y: s.y, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp, rot: Math.random() * 6.28, vr: (Math.random() - 0.5) * 0.35,
          w: 6 + Math.random() * 7, h: 8 + Math.random() * 10, wob: Math.random() * 6.28, kind: Math.random() < 0.18 ? 'dot' : 'rect',
          col: COLORS[Math.floor(Math.random() * COLORS.length)], delay: k === 2 ? 120 : 0 });
      }
    });
    const t0 = performance.now(), DUR = 2600;
    (function frame(now) {
      const t = now - t0; g.clearRect(0, 0, W, H);
      for (const p of ps) {
        if (t < p.delay) continue;
        p.vx *= 0.985; p.vy = p.vy * 0.985 + 0.32; p.wob += 0.12;
        p.x += p.vx + Math.sin(p.wob) * 0.8; p.y += p.vy; p.rot += p.vr;
        const fade = t > DUR * 0.7 ? Math.max(0, 1 - (t - DUR * 0.7) / (DUR * 0.3)) : 1;
        g.save(); g.globalAlpha = fade; g.translate(p.x, p.y); g.rotate(p.rot); g.fillStyle = p.col;
        if (p.kind === 'dot') { g.beginPath(); g.arc(0, 0, p.w / 2.4, 0, 6.28); g.fill(); }
        else { g.scale(1, Math.abs(Math.cos(p.wob))); g.fillRect(-p.w / 2, -p.h / 2, p.w, p.h); } // flutter: the strip turns
        g.restore();
      }
      if (t < DUR) requestAnimationFrame(frame); else c.remove();
    })(t0);
  }

  // ---------- auto: also for cards added later (feed lists, dashboard re-renders) ----------
  const rules = [];
  const KINDS = { reveal, spotlight, tilt };
  function apply(root) {
    for (const r of rules) {
      const found = [...(root.matches && root.matches(r.sel) ? [root] : []), ...(root.querySelectorAll ? root.querySelectorAll(r.sel) : [])];
      if (found.length) KINDS[r.kind](found, r.opts);
    }
  }
  let mo = null;
  function auto(sel, kind, opts) {
    rules.push({ sel, kind, opts });
    apply(document);
    if (!mo) {
      mo = new MutationObserver(muts => { for (const m of muts) m.addedNodes.forEach(n => { if (n.nodeType === 1) apply(n); }); });
      mo.observe(document.body, { childList: true, subtree: true });
    }
  }

  // ---------- segmented choice: a pill slides to the checked option (radio groups) ----------
  // Like Watermelon's animated tabs: on a change the pill first stretches over both options, then settles on the
  // new one with a little spring. Options on different rows (wrapped on phones) just glide. Reduced motion: it jumps.
  function segmented(target) {
    list(target).forEach(box => {
      if (box.dataset.fxSeg || !box.querySelector('input[type=radio]')) return;
      box.dataset.fxSeg = '1';
      const pill = document.createElement('i'); pill.className = 'seg-pill'; pill.setAttribute('aria-hidden', 'true');
      box.prepend(pill); box.classList.add('seg-on');
      let prev = null, timer = null;
      const rectOf = span => {
        const b = box.getBoundingClientRect(), r = span.getBoundingClientRect();
        return { x: r.left - b.left - box.clientLeft, y: r.top - b.top - box.clientTop, w: r.width, h: r.height };
      };
      const put = (r, mode) => {
        pill.dataset.mode = mode;
        pill.style.width = `${r.w}px`; pill.style.height = `${r.h}px`;
        pill.style.transform = `translate(${r.x}px, ${r.y}px)`;
      };
      const place = (animate) => {
        const on = box.querySelector('input[type=radio]:checked'), span = on && on.nextElementSibling;
        if (!span || !span.offsetWidth) { pill.style.opacity = '0'; return; }
        box.querySelectorAll('label').forEach(l => l.classList.toggle('seg-active', l.contains(on)));
        const r = rectOf(span);
        pill.style.opacity = '1';
        clearTimeout(timer);
        if (animate && prev && !reduced() && Math.abs(prev.y - r.y) < 2) {
          // stretch over old + new, then settle
          const x = Math.min(prev.x, r.x), w = Math.max(prev.x + prev.w, r.x + r.w) - x;
          put({ x, y: r.y, w, h: r.h }, 'stretch');
          timer = setTimeout(() => put(r, 'settle'), 150);
        } else put(r, animate && !reduced() ? 'glide' : 'still');
        prev = r;
      };
      box.addEventListener('change', () => place(true));
      addEventListener('resize', () => place(false));
      if ('ResizeObserver' in window) new ResizeObserver(() => place(false)).observe(box);
      requestAnimationFrame(() => place(false));
    });
  }

  window.HMFx = { reveal, spotlight, tilt, words, confetti, auto, reduced, segmented };
})();
