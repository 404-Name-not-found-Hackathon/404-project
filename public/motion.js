/* public/motion.js - HypeMap motion helpers (issue #28). No dependencies, no build step.
 *
 * window.HMMotion
 *   skeleton(container, layout, opts) -> done()     loading placeholder; layout: 'fan' | 'cards' | 'rows' | function(group)
 *   slide(view, direction, render, opts)            version change; +1 = next (slides left), -1 = previous (slides right)
 *   flip(container, mutate, opts)                   FLIP reorder for the ranking list (opts.key for re-rendered lists)
 *   setRank(el, n, opts) / pop(el)                  rank number; pops when its value changes
 *   glow.attach(audio, host, opts) -> { destroy }   breathing glow driven by a Web Audio AnalyserNode
 *   glow.unlock()                                   call inside the play tap (needed on iOS)
 *   announce(text) / reduced / onReducedChange(fn)
 *
 * Rules: the state change happens first and synchronously, the animation follows.
 * Only transform and opacity are animated. With prefers-reduced-motion nothing moves.
 * Durations and easings come from the CSS variables in style.css (--t-med, --ease-out, --ease-pop).
 */
(function () {
  'use strict';
  if (window.HMMotion) return;

  // ---- reduced motion (kept up to date while the page is open) ---------------------------------
  const mq = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  let reduced = !!(mq && mq.matches);
  const reducedListeners = [];
  function onReduced(e) {
    reduced = !!e.matches;
    if (reduced) stopAllMotion();
    reducedListeners.slice().forEach((fn) => fn(reduced));
  }
  if (mq) {
    if (mq.addEventListener) mq.addEventListener('change', onReduced);
    else if (mq.addListener) mq.addListener(onReduced);
  }

  // ---- tokens from style.css -------------------------------------------------------------------
  function token(name, fallback) {
    const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    return v || fallback;
  }
  function ms(name, fallback) {
    const v = token(name, '');
    const n = parseFloat(v);
    if (!isFinite(n)) return fallback;
    return /[^m]s$/.test(v) ? n * 1000 : n;
  }

  const canAnimate = typeof Element !== 'undefined' && typeof Element.prototype.animate === 'function';
  const liveAnimations = new Set();   // FLIP and pop animations, so they can all be stopped at once
  const slideCleanups = new Set();

  function animate(el, keyframes, options) {
    let a = null;
    try { a = el.animate(keyframes, options); }
    catch (e) {
      // An easing string the browser rejects must not break the page: fall back to a plain ease-out.
      try { a = el.animate(keyframes, Object.assign({}, options, { easing: 'ease-out' })); } catch (e2) { a = null; }
    }
    return a;
  }
  function track(a) {
    if (!a) return a;
    liveAnimations.add(a);
    const drop = () => liveAnimations.delete(a);
    a.addEventListener('finish', drop);
    a.addEventListener('cancel', drop);
    return a;
  }
  function stopAllMotion() {
    Array.from(slideCleanups).forEach((fn) => fn());
    Array.from(liveAnimations).forEach((a) => { try { a.cancel(); } catch (e) { /* already gone */ } });
  }

  // iOS Safari only applies :active styles (the press feedback) when a touch listener exists.
  document.addEventListener('touchstart', function () {}, { passive: true });

  // ---- screen reader announcements -------------------------------------------------------------
  let liveRegion = null;
  function announce(text) {
    if (!text) return;
    if (!liveRegion || !liveRegion.isConnected) {
      liveRegion = document.createElement('div');
      liveRegion.setAttribute('aria-live', 'polite');
      liveRegion.setAttribute('role', 'status');
      liveRegion.style.cssText = 'position:absolute;width:1px;height:1px;margin:-1px;padding:0;border:0;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap';
      document.body.appendChild(liveRegion);
    }
    liveRegion.textContent = '';
    // Set a moment later so the same text twice in a row is still announced.
    setTimeout(() => { liveRegion.textContent = String(text); }, 30);
  }

  // ---- loading skeletons -----------------------------------------------------------------------
  function shape(cls, css) {
    const s = document.createElement('span');
    s.className = 'skel ' + cls;
    if (css) s.style.cssText = css;
    return s;
  }
  const skeletonLayouts = {
    // Fan page: title, subtitle, progress bar, the two tap buttons.
    fan(group) {
      group.appendChild(shape('skel-title'));
      group.appendChild(shape('skel-line', 'width:45%'));
      group.appendChild(shape('skel-line', 'height:8px;margin:16px 0 6px;border-radius:99px'));
      const row = document.createElement('div');
      row.className = 'skel-row';
      row.appendChild(shape('skel-block'));
      row.appendChild(shape('skel-block'));
      group.appendChild(row);
    },
    // Feed / studio list: a few cards with two text lines each.
    cards(group, count) {
      for (let i = 0; i < count; i++) {
        const card = document.createElement('div');
        card.className = 'skel-card';
        card.appendChild(shape('skel-line', 'width:55%;height:18px;margin-top:0'));
        card.appendChild(shape('skel-line', 'width:35%;margin-bottom:0'));
        group.appendChild(card);
      }
    },
    rows(group, count) {
      for (let i = 0; i < count; i++) group.appendChild(shape('skel-line', 'width:' + (i % 2 ? 70 : 90) + '%'));
    }
  };

  /* Replaces the container's content with placeholder shapes and returns done().
     Call done() just before rendering the real content (it is safe to call it more than once). */
  function skeleton(container, layout, opts) {
    opts = opts || {};
    const group = document.createElement('div');
    group.className = 'skel-group';
    group.setAttribute('aria-hidden', 'true');
    const build = typeof layout === 'function' ? layout : (skeletonLayouts[layout] || skeletonLayouts.rows);
    build(group, opts.count || 3);

    const status = document.createElement('span');   // what screen readers get instead of the shapes
    status.setAttribute('role', 'status');
    status.style.cssText = 'position:absolute;width:1px;height:1px;margin:-1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap';
    status.textContent = opts.label || 'Loading';

    container.textContent = '';
    container.appendChild(status);
    container.appendChild(group);
    container.setAttribute('aria-busy', 'true');

    // The group already holds its space; it only becomes visible if loading takes longer than the delay.
    const timer = setTimeout(() => group.classList.add('is-on'), opts.delay == null ? 150 : opts.delay);
    let finished = false;
    return function done() {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      if (group.parentNode) group.parentNode.removeChild(group);
      if (status.parentNode) status.parentNode.removeChild(status);
      container.removeAttribute('aria-busy');
    };
  }

  // ---- version slide ---------------------------------------------------------------------------
  const slides = new WeakMap();   // view -> cleanup of the slide in progress

  function makeGhost(view) {
    const ghost = view.cloneNode(true);
    // cloneNode does not copy canvas pixels.
    const from = view.querySelectorAll('canvas');
    const to = ghost.querySelectorAll('canvas');
    for (let i = 0; i < from.length && i < to.length; i++) {
      try { const c = to[i].getContext('2d'); if (c && from[i].width && from[i].height) c.drawImage(from[i], 0, 0); } catch (e) { /* tainted canvas */ }
    }
    ghost.removeAttribute('id');
    ghost.querySelectorAll('[id]').forEach((n) => n.removeAttribute('id'));
    ghost.querySelectorAll('audio, video, script, iframe').forEach((n) => n.remove());
    ghost.setAttribute('aria-hidden', 'true');
    ghost.setAttribute('inert', '');
    return ghost;
  }

  /* slide(view, direction, render, opts)
     view       the element that shows the current version
     direction  +1 when the index goes up (old slides out left, new comes in from the right), -1 for the reverse
     render     function that updates view to the new version; called at once, synchronously
     opts       { announce: 'Version B', clip: element that clips the motion (default: view.parentElement) } */
  function slide(view, direction, render, opts) {
    opts = opts || {};
    const dir = direction < 0 ? -1 : 1;

    // A slide still running (fast taps) is finished on the spot: never two ghosts, never a queue.
    const running = slides.get(view);
    if (running) running();

    const hadFocus = view.contains(document.activeElement);
    function settle() {
      // If the focused control was replaced by render(), keep focus inside the view instead of losing it to <body>.
      if (hadFocus && !view.contains(document.activeElement)) {
        if (!view.hasAttribute('tabindex')) view.setAttribute('tabindex', '-1');
        try { view.focus({ preventScroll: true }); } catch (e) { view.focus(); }
      }
      if (opts.announce) announce(opts.announce);
    }

    const parent = view.parentElement;
    if (reduced || !canAnimate || !parent || view.getClientRects().length === 0) {
      render();
      settle();
      return;
    }

    // Ghost of the old version, laid exactly over the view. The parent becomes the positioning and clipping box.
    const clip = opts.clip || parent;
    const saved = { position: parent.style.position, overflow: clip.style.overflow, overflowX: clip.style.overflowX, willChange: view.style.willChange };
    if (getComputedStyle(parent).position === 'static') parent.style.position = 'relative';
    const vr = view.getBoundingClientRect();
    const pr = parent.getBoundingClientRect();
    const ghost = makeGhost(view);
    ghost.style.position = 'absolute';
    ghost.style.margin = '0';
    ghost.style.boxSizing = 'border-box';
    ghost.style.left = (vr.left - pr.left - parent.clientLeft + parent.scrollLeft) + 'px';
    ghost.style.top = (vr.top - pr.top - parent.clientTop + parent.scrollTop) + 'px';
    ghost.style.width = vr.width + 'px';
    ghost.style.height = vr.height + 'px';
    ghost.style.pointerEvents = 'none';
    ghost.style.willChange = 'transform, opacity';

    let done = false;
    let timer = 0;
    let a1 = null;
    let a2 = null;
    function cleanup() {
      if (done) return;
      done = true;
      clearTimeout(timer);
      slides.delete(view);
      slideCleanups.delete(cleanup);
      [a1, a2].forEach((a) => { if (a) { a.onfinish = null; try { a.cancel(); } catch (e) { /* already gone */ } } });
      if (ghost.parentNode) ghost.parentNode.removeChild(ghost);
      view.style.willChange = saved.willChange;
      parent.style.position = saved.position;
      clip.style.overflow = saved.overflow;
      clip.style.overflowX = saved.overflowX;
    }

    try { render(); }                       // the action itself: nothing above waited for anything
    catch (e) { cleanup(); throw e; }

    // Clip sideways only where the browser can, so focus rings and shadows above/below are not cut.
    if (window.CSS && CSS.supports && CSS.supports('overflow-x', 'clip')) clip.style.overflowX = 'clip';
    else clip.style.overflow = 'hidden';
    parent.appendChild(ghost);
    view.style.willChange = 'transform, opacity';

    const timing = { duration: ms('--t-med', 300), easing: token('--ease-out', 'cubic-bezier(.2,.8,.2,1)') };
    a1 = animate(ghost, [
      { transform: 'translateX(0)', opacity: 1 },
      { transform: 'translateX(' + (-100 * dir) + '%)', opacity: 0 }
    ], Object.assign({ fill: 'forwards' }, timing));
    a2 = animate(view, [
      { transform: 'translateX(' + (100 * dir) + '%)', opacity: 0 },
      { transform: 'translateX(0)', opacity: 1 }
    ], timing);

    slides.set(view, cleanup);
    slideCleanups.add(cleanup);
    if (a2) a2.onfinish = cleanup; else cleanup();
    timer = setTimeout(cleanup, timing.duration + 250);   // safety net (background tab, cancelled animation)
    settle();
  }

  // ---- ranking: FLIP reorder + rank number pop ---------------------------------------------------
  const flips = new WeakMap();   // element -> its running FLIP animation
  const pops = new WeakMap();

  /* flip(container, mutate, opts)
     mutate  function that puts the items in their new order in the DOM
     opts    { selector: '.card' }  which descendants to animate (default: the container's children)
             { key: 'data-id' }     attribute name (or function el => id) that identifies an item. Needed only when
                                    mutate re-creates the items (innerHTML) instead of moving the existing nodes. */
  const FOCUSABLE = 'button, [href], input, select, textarea, [tabindex]';
  function flip(container, mutate, opts) {
    opts = opts || {};
    const items = () => Array.prototype.slice.call(opts.selector ? container.querySelectorAll(opts.selector) : container.children);
    const keyOf = !opts.key ? (el) => el : (typeof opts.key === 'function' ? opts.key : (el) => el.getAttribute(opts.key));

    // Moving or re-creating a DOM node drops keyboard focus from it (and from buttons inside it): put it back afterwards.
    const reorder = () => {
      const focused = container.contains(document.activeElement) ? document.activeElement : null;
      let focusKey = null;
      let focusIndex = -1;
      if (focused && opts.key) {
        const item = items().find((el) => el.contains(focused));
        if (item) { focusKey = keyOf(item); focusIndex = Array.prototype.indexOf.call(item.querySelectorAll(FOCUSABLE), focused); }
      }
      mutate();
      let target = focused;
      if (focused && !focused.isConnected && focusKey != null) {
        const item = items().find((el) => keyOf(el) === focusKey);
        target = item ? (item.querySelectorAll(FOCUSABLE)[focusIndex] || item) : null;
      }
      if (target && target.isConnected && document.activeElement !== target) {
        try { target.focus({ preventScroll: true }); } catch (e) { target.focus(); }
      }
    };

    if (reduced || !canAnimate) {
      items().forEach((el) => { const a = flips.get(el); if (a) a.cancel(); });
      reorder();
      return;
    }

    // First: where every item is on screen right now, including one that is still mid-flight.
    const first = new Map();
    const before = items();
    before.forEach((el) => first.set(keyOf(el), el.getBoundingClientRect()));
    before.forEach((el) => { const a = flips.get(el); if (a) a.cancel(); });

    reorder();   // the reorder itself, immediate

    // Last: read every new position, then (Invert + Play) start all animations. Reads and writes are not mixed.
    const moves = [];
    items().forEach((el) => {
      const f = first.get(keyOf(el));
      if (!f) return;
      const l = el.getBoundingClientRect();
      const dx = f.left - l.left;
      const dy = f.top - l.top;
      if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) moves.push([el, dx, dy]);
    });
    const timing = { duration: ms('--t-med', 300), easing: token('--ease-out', 'cubic-bezier(.2,.8,.2,1)') };
    moves.forEach(([el, dx, dy]) => {
      const a = track(animate(el, [{ transform: 'translate(' + dx + 'px,' + dy + 'px)' }, { transform: 'none' }], timing));
      if (!a) return;
      flips.set(el, a);
      const forget = () => { if (flips.get(el) === a) flips.delete(el); };
      a.addEventListener('finish', forget);
      a.addEventListener('cancel', forget);
    });
  }

  function pop(el) {
    if (!el || reduced || !canAnimate) return;
    // transform has no effect on inline boxes.
    if (getComputedStyle(el).display === 'inline') el.style.display = 'inline-block';
    const old = pops.get(el);
    if (old) old.cancel();   // restart cleanly when the number changes again mid-pop
    const a = track(animate(el, [{ transform: 'scale(.6)' }, { transform: 'scale(1)' }],
      { duration: ms('--t-med', 300), easing: token('--ease-pop', 'cubic-bezier(.2,1.6,.4,1)') }));
    if (a) pops.set(el, a);
  }

  /* Writes the rank number and pops it when the value really changed and it is in the top 3
     (opts.top changes that). The very first value does not pop. */
  function setRank(el, value, opts) {
    const next = String(value);
    const prev = el.textContent;
    if (prev === next) return;
    el.textContent = next;
    const top = opts && opts.top != null ? opts.top : 3;
    if (prev !== '' && Number(value) <= top) pop(el);
  }

  // ---- breathing glow ----------------------------------------------------------------------------
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  const isIOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const STATIC_LEVEL = 0.3;         // gentle fixed glow when the volume cannot be read
  const graphs = new WeakMap();     // audio element -> { analyser } ; createMediaElementSource works once per element
  let sharedCtx = null;
  let analyserWanted = false;     // true once any glow may use Web Audio (never on iOS unless opted in)
  let unlockHooked = false;
  const glowControllers = new Set();
  const hostGlows = new WeakMap();  // host -> { el, users } ; several <audio> elements may share one play area

  function context(create) {
    if (!sharedCtx && create && AudioCtx) {
      try { sharedCtx = new AudioCtx(); } catch (e) { sharedCtx = null; }
      if (sharedCtx) sharedCtx.addEventListener('statechange', () => glowControllers.forEach((c) => c.sync()));
    }
    return sharedCtx;
  }
  function resume(ctx) {
    if (ctx && ctx.state !== 'running' && ctx.state !== 'closed') {
      try { const p = ctx.resume(); if (p && p.catch) p.catch(() => {}); } catch (e) { /* not allowed yet */ }
    }
  }
  // Call from inside the play tap. Browsers that need a gesture to start Web Audio (iOS) get it here.
  function unlock() { resume(context(analyserWanted)); }

  // Audio from another origin without CORS reads as silence AND plays as silence once routed through Web Audio.
  function readable(audio) {
    if (audio.crossOrigin) return true;
    const src = audio.currentSrc || audio.src;
    if (!src || location.origin === 'null') return false;
    try { return new URL(src, location.href).origin === location.origin; } catch (e) { return false; }
  }

  /* glow.attach(audio, host, opts)
     audio  the <audio> element that plays the track
     host   the play area; the glow is inserted behind its content
     opts   { ios: true }      also use the analyser on iOS (off by default, see README: test on a real iPhone first)
            { analyser: false } never touch Web Audio, always show the gentle fixed glow
            { source }          the page's own MediaElementAudioSourceNode for this <audio> (already connected to the speakers)
            { context }         the page's own AudioContext, when it has one but no source node yet */
  function attachGlow(audio, host, opts) {
    opts = opts || {};
    const wantAnalyser = !!AudioCtx && opts.analyser !== false && (opts.ios === true || !isIOS);
    if (wantAnalyser) analyserWanted = true;
    let el = null;
    let raf = 0;
    let level = 0;
    let written = -1;
    let lastTime = 0;
    let silentSince = 0;
    let analyser = null;
    let samples = null;
    let on = false;
    let destroyed = false;

    function ensureElement() {
      if (!el) {
        let shared = hostGlows.get(host);
        if (!shared) {
          shared = { el: document.createElement('span'), users: 0 };
          shared.el.className = 'hm-glow-el';
          shared.el.setAttribute('aria-hidden', 'true');
          hostGlows.set(host, shared);
        }
        shared.users++;
        el = shared.el;
      }
      // The page may re-render the host and drop the element: put it back.
      if (el.parentNode !== host) { host.insertBefore(el, host.firstChild); written = -1; }
      host.classList.add('hm-glow');
      if (on) host.classList.add('is-playing');   // another <audio> on the same host may have just removed it
    }

    // Builds source -> analyser and source -> speakers, once. Returns the analyser or null. Never throws.
    function connect() {
      if (analyser || !wantAnalyser) return analyser;
      const known = graphs.get(audio);
      // A cached failure does not count when the page hands over its own source node: that path needs no new source.
      if (known && (known.analyser || !opts.source)) { analyser = known.analyser; return analyser; }
      if (!opts.source && !readable(audio)) return null;
      const ctx = opts.source ? opts.source.context : (opts.context || context(true));
      if (!ctx) return null;
      // Routing the element into a context that is not running would mute it, so wait until it runs.
      if (ctx.state !== 'running') { resume(ctx); return null; }
      try {
        const source = opts.source || ctx.createMediaElementSource(audio);
        const node = ctx.createAnalyser();
        node.fftSize = 256;
        source.connect(node);
        if (!opts.source) source.connect(ctx.destination);   // without this line playback goes silent
        graphs.set(audio, { analyser: node });
        analyser = node;
      } catch (e) {
        graphs.set(audio, { analyser: null });               // e.g. the element already has a source node elsewhere
      }
      return analyser;
    }

    function tick(now) {
      raf = 0;
      if (!on) return;
      ensureElement();
      const node = analyser || connect();
      let target = STATIC_LEVEL;
      if (node) {
        if (!samples) samples = new Uint8Array(node.fftSize);
        node.getByteTimeDomainData(samples);
        let sum = 0;
        for (let i = 0; i < samples.length; i++) { const d = samples[i] - 128; sum += d * d; }
        const rms = Math.sqrt(sum / samples.length) / 128;
        if (rms < 0.004) { if (!silentSince) silentSince = now; } else silentSince = 0;
        // Flat zeros for a while = data we cannot read (or real silence): show the gentle fixed glow, keep listening.
        target = silentSince && now - silentSince > 1500 ? STATIC_LEVEL : Math.min(1, rms * 3);
      }
      // One smoothed value per frame: fast attack, slow release, independent of the frame rate.
      const dt = lastTime ? Math.min(100, now - lastTime) : 16;
      lastTime = now;
      level += (target - level) * (1 - Math.exp(-dt / (target > level ? 45 : 260)));
      if (Math.abs(level - written) > 0.004) {
        written = level;
        el.style.setProperty('--level', level.toFixed(3));
      }
      // Without an analyser there is nothing to follow: stop once the fixed level is reached.
      if (!node && Math.abs(target - level) < 0.005) return;
      raf = requestAnimationFrame(tick);
    }

    function sync() {
      if (destroyed) return;
      const should = !reduced && !document.hidden && !audio.paused && !audio.ended;
      if (should && on) { if (!raf) raf = requestAnimationFrame(tick); return; }   // e.g. the context just started running
      if (should === on) return;
      on = should;
      if (on) {
        ensureElement();
        connect();
        level = 0; written = -1; lastTime = 0; silentSince = 0;
        el.style.setProperty('--level', '0');
        host.classList.add('is-playing');
        raf = requestAnimationFrame(tick);
      } else {
        if (raf) cancelAnimationFrame(raf);
        raf = 0;
        host.classList.remove('is-playing');   // CSS fades the glow out
      }
    }

    const ownCtx = () => (opts.source ? opts.source.context : opts.context) || sharedCtx;
    function onVisible() { if (!document.hidden) resume(ownCtx()); sync(); }
    function onPlay() { resume(ownCtx()); sync(); }
    function stop() { if (raf) cancelAnimationFrame(raf); raf = 0; on = false; host.classList.remove('is-playing'); }

    const audioEvents = ['play', 'playing', 'pause', 'ended', 'emptied'];
    audio.addEventListener('play', onPlay);
    audioEvents.slice(1).forEach((name) => audio.addEventListener(name, sync));
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('pagehide', stop);
    if (!unlockHooked) {
      unlockHooked = true;
      // Any tap or key press may be the gesture that lets Web Audio start.
      ['pointerdown', 'touchend', 'keydown'].forEach((name) => document.addEventListener(name, () => resume(sharedCtx), { capture: true, passive: true }));
    }

    const controller = {
      sync,
      destroy() {
        destroyed = true;
        stop();
        audio.removeEventListener('play', onPlay);
        audioEvents.slice(1).forEach((name) => audio.removeEventListener(name, sync));
        document.removeEventListener('visibilitychange', onVisible);
        window.removeEventListener('pagehide', stop);
        glowControllers.delete(controller);
        const shared = hostGlows.get(host);
        if (el && shared && --shared.users <= 0) {
          hostGlows.delete(host);
          if (el.parentNode) el.parentNode.removeChild(el);
          host.classList.remove('hm-glow');
        }
        el = null;
      }
    };
    glowControllers.add(controller);
    reducedListeners.push(sync);
    sync();
    return controller;
  }

  // ---- public API ----------------------------------------------------------------------------------
  const api = {
    skeleton, slide, flip, pop, setRank, announce,
    glow: { attach: attachGlow, unlock },
    onReducedChange(fn) { reducedListeners.push(fn); }
  };
  Object.defineProperty(api, 'reduced', { get: () => reduced });
  window.HMMotion = api;
})();
