// The Hype Field: a living backdrop behind HypeMap. A slow aurora of the app's own colours (🔥 love pink, peak gold,
// 💤 drift blue, nebula violet) with, on the landing page, a glowing attention line across it. Tap or click anywhere
// that isn't a control and a bloom of heat spreads from that point, the way fans tap 🔥 while they listen.
// Plain WebGL 1, no libraries. Cheap on phones: drawn at a fraction of the screen's resolution, ~40 fps at most,
// stops when the tab is hidden, one still frame with reduced motion, and a CSS gradient if WebGL is missing.
// <body data-cosmos="hero"> = full strength + attention line (landing). Anything else = calmer background.
(() => {
  if (window.HMCosmos) return;
  const hero = document.body && document.body.dataset.cosmos === 'hero';
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const root = document.documentElement;
  if (!document.querySelector('link[href="/cosmos.css"]')) { const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = '/cosmos.css'; document.head.appendChild(l); }

  const canvas = document.createElement('canvas');
  canvas.className = 'cosmos';
  canvas.setAttribute('aria-hidden', 'true');
  document.body.prepend(canvas);
  const gl = canvas.getContext('webgl', { alpha: false, antialias: false, depth: false, powerPreference: 'low-power', preserveDrawingBuffer: false });
  if (!gl) { root.classList.add('cosmos-off'); return; }
  root.classList.add('cosmos-on');
  if (hero) root.classList.add('cosmos-hero');

  const VS = 'attribute vec2 p; void main(){ gl_Position = vec4(p, 0., 1.); }';
  const FS = `precision mediump float;
uniform vec2 res; uniform float t; uniform float hero; uniform float scroll; uniform vec2 mouse;
uniform vec3 taps[8];
float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
  return mix(mix(h(i), h(i+vec2(1,0)), f.x), mix(h(i+vec2(0,1)), h(i+vec2(1,1)), f.x), f.y); }
float fbm(vec2 p){ float v = 0., a = .5; mat2 m = mat2(1.6, 1.2, -1.2, 1.6); for (int i = 0; i < 5; i++) { v += a * n(p); p = m * p; a *= .5; } return v; }
void main(){
  vec2 uv = gl_FragCoord.xy / res; float asp = res.x / res.y;
  vec2 p = vec2(uv.x * asp, uv.y);
  float T = t * .045;
  // the pointer bends the field a little, like gravity
  vec2 m = vec2(mouse.x * asp, mouse.y); float md = length(p - m); p += (m - p) * .06 * exp(-md * 2.2);
  // domain-warped noise: slow, deep, never repeating
  vec2 q = vec2(fbm(p * 1.4 + vec2(0., T)), fbm(p * 1.4 + vec2(5.2, 1.3 - T)));
  vec2 r = vec2(fbm(p * 1.8 + 3. * q + vec2(1.7, 9.2) + T * .8), fbm(p * 1.8 + 3. * q + vec2(8.3, 2.8) - T * .6));
  float f = fbm(p * 1.6 + 2.6 * r);
  // aurora ribbons: horizontal bands, like a spectrogram, bent by the noise
  float bands = .5 + .5 * sin((uv.y * 7. + f * 5.5 + T * 6.) );
  float heat = smoothstep(.35, 1., f * 1.15 + .25 * bands);
  // taps: a bloom of heat and a ring that travels outwards, then fades
  float bloom = 0., ring = 0.;
  for (int i = 0; i < 8; i++) {
    vec3 k = taps[i]; if (k.z < 0.) continue;
    float age = k.z; vec2 c = vec2(k.x * asp, k.y); float d = length(vec2(uv.x * asp, uv.y) - c);
    float fade = exp(-age * .9);
    bloom += fade * exp(-d * d * 26.) * 1.05;
    ring += fade * exp(-pow((d - age * .32) * 22., 2.)) * .9;
  }
  heat = clamp(heat + bloom * .9, 0., 1.6);
  // colour: void -> nebula violet -> drift blue in the cold parts, love pink -> peak gold in the hot parts
  vec3 voidc = vec3(.024, .016, .05), neb = vec3(.23, .12, .43), drift = vec3(.30, .67, 1.), love = vec3(1., .30, .43), gold = vec3(1., .82, .40);
  vec3 col = mix(voidc, neb, smoothstep(.15, .7, f));
  col = mix(col, drift * .55, smoothstep(.55, .95, r.y) * (1. - heat) * .7);
  col = mix(col, love, smoothstep(.45, 1.05, heat) * .85);
  col = mix(col, gold, smoothstep(1., 1.45, heat) * .9);
  col += love * ring * .6 + gold * ring * .4;
  // the attention line (landing only): a thin luminous curve, the shape of a song's hype
  if (hero > .5) {
    float y0 = .36 + .07 * (fbm(vec2(uv.x * 2.2 + T * 3., T)) - .5) * 2. + .035 * sin(uv.x * 9. - T * 9.);
    float d = abs(uv.y - y0 - scroll * .25);
    float line = .0026 / (d + .0026) * smoothstep(0., .18, uv.x) * smoothstep(1., .82, uv.x);
    col += mix(love, gold, uv.x) * line * 1.25 * (1. - scroll);
  }
  // stars: a few, very faint, twinkling
  vec2 g = floor(gl_FragCoord.xy); float s = h(g); col += vec3(.95, .93, 1.) * step(.9985, s) * max(0., .35 + .65 * sin(t * 1.3 + s * 90.)) * .8;
  // vignette, and calmer away from the landing hero
  col *= mix(.55, 1., smoothstep(1.15, .2, length((uv - .5) * vec2(asp * .7, 1.))));
  col = mix(col * .42, col, hero);
  gl_FragColor = vec4(col, 1.);
}`;
  function sh(type, src) { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; }
  const prog = gl.createProgram();
  gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) { root.classList.remove('cosmos-on'); root.classList.add('cosmos-off'); canvas.remove(); return; }
  gl.useProgram(prog);
  const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(prog, 'p'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  const U = name => gl.getUniformLocation(prog, name);
  const uRes = U('res'), uT = U('t'), uHero = U('hero'), uScroll = U('scroll'), uMouse = U('mouse'), uTaps = U('taps');

  // drawn small and stretched: the field is soft anyway, and phones stay cool
  const SCALE = hero ? 0.5 : 0.35;
  function size() {
    const w = Math.max(1, Math.round(innerWidth * SCALE)), h = Math.max(1, Math.round(innerHeight * SCALE));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; gl.viewport(0, 0, w, h); }
  }
  const taps = []; // {x, y, born}
  let mouse = [0.7, 0.6], want = [0.7, 0.6], t0 = performance.now(), last = 0, raf = 0, lost = false;
  const tapData = new Float32Array(24);
  function frame(now) {
    raf = 0;
    if (lost) return;
    if (now - last < 24) { loop(); return; } // ~40 fps cap
    last = now; size();
    mouse[0] += (want[0] - mouse[0]) * 0.06; mouse[1] += (want[1] - mouse[1]) * 0.06;
    const t = reduced.matches ? 40 : (now - t0) / 1000;
    for (let i = 0; i < 8; i++) {
      const k = taps[i], age = k ? (now - k.born) / 1000 : -1;
      tapData[i * 3] = k ? k.x : 0; tapData[i * 3 + 1] = k ? k.y : 0; tapData[i * 3 + 2] = k && age < 6 ? age : -1;
    }
    const sc = hero ? Math.min(1, scrollY / Math.max(1, innerHeight * 0.9)) : 0;
    gl.uniform2f(uRes, canvas.width, canvas.height); gl.uniform1f(uT, t); gl.uniform1f(uHero, hero ? 1 : 0);
    gl.uniform1f(uScroll, sc); gl.uniform2f(uMouse, mouse[0], mouse[1]); gl.uniform3fv(uTaps, tapData);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    loop();
  }
  function loop() {
    if (raf || document.hidden || lost) return;
    const busy = taps.some(k => performance.now() - k.born < 6000);
    if (reduced.matches && !busy) return; // still frame, unless a bloom is fading out
    raf = requestAnimationFrame(frame);
  }
  function kick() { if (!raf) raf = requestAnimationFrame(frame); }

  // the pointer pulls the field a little (mouse only, so phones don't jitter while scrolling)
  addEventListener('pointermove', e => {
    if (e.pointerType !== 'mouse') return;
    want = [e.clientX / innerWidth, 1 - e.clientY / innerHeight];
  }, { passive: true });
  // a tap on empty space = a 🔥 bloom. Controls, links, fields and text selections are left alone.
  addEventListener('pointerdown', e => {
    if (e.button > 0 || e.target.closest('a, button, input, select, textarea, label, summary, [role=button], [contenteditable], .hc, .hn-menu, canvas:not(.cosmos)')) return;
    taps.push({ x: e.clientX / innerWidth, y: 1 - e.clientY / innerHeight, born: performance.now() });
    if (taps.length > 8) taps.shift();
    kick();
  }, { passive: true });
  addEventListener('resize', kick, { passive: true });
  addEventListener('scroll', () => { if (hero) kick(); }, { passive: true });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) kick(); });
  reduced.addEventListener && reduced.addEventListener('change', kick);
  canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); lost = true; root.classList.add('cosmos-off'); });
  canvas.addEventListener('webglcontextrestored', () => { location.reload(); });

  size(); kick();
  window.HMCosmos = { bloom(x = 0.5, y = 0.5) { taps.push({ x, y: 1 - y, born: performance.now() }); if (taps.length > 8) taps.shift(); kick(); } };
})();
