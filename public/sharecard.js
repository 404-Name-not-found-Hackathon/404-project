// Story-sized share card (1080×1920 PNG) drawn with canvas, plus a tiny confetti burst.
// No libraries, no outside services: the QR comes from our own /qr.svg.
(() => {
  const W = 1080, H = 1920;
  const font = (w, px) => `${w} ${px}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;

  function wrap(g, text, maxW) {
    const words = String(text).split(/\s+/), lines = [];
    let line = '';
    for (const w of words) {
      const t = line ? `${line} ${w}` : w;
      if (g.measureText(t).width > maxW && line) { lines.push(line); line = w; } else line = t;
    }
    if (line) lines.push(line);
    return lines;
  }
  function round(g, x, y, w, h, r) {
    g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
  }
  const loadImg = src => new Promise(res => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = src; });

  // opts: { kicker, title, sub, note, stats: [[label, value]], url, accent }
  async function make(opts) {
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const g = c.getContext('2d');
    // background
    g.fillStyle = '#0b0b0f'; g.fillRect(0, 0, W, H);
    let rg = g.createRadialGradient(W * 0.5, 0, 50, W * 0.5, 0, 1300);
    rg.addColorStop(0, 'rgba(255,77,109,.55)'); rg.addColorStop(1, 'rgba(255,77,109,0)');
    g.fillStyle = rg; g.fillRect(0, 0, W, H);
    rg = g.createRadialGradient(W, H, 50, W, H, 1100);
    rg.addColorStop(0, 'rgba(255,209,102,.25)'); rg.addColorStop(1, 'rgba(255,209,102,0)');
    g.fillStyle = rg; g.fillRect(0, 0, W, H);
    // brand
    g.fillStyle = '#ff4d6d'; g.beginPath(); g.arc(110, 140, 16, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#fff'; g.font = font(900, 40); g.textBaseline = 'middle'; g.fillText('HYPEMAP', 140, 142);
    // headline
    let y = 420;
    g.textBaseline = 'alphabetic';
    g.fillStyle = '#ffd166'; g.font = font(800, 46); g.fillText(String(opts.kicker || '').toUpperCase(), 90, y); y += 120;
    g.fillStyle = '#fff'; g.font = font(900, 118);
    for (const l of wrap(g, opts.title, W - 180).slice(0, 3)) { g.fillText(l, 90, y); y += 128; }
    g.fillStyle = 'rgba(255,255,255,.85)'; g.font = font(700, 58);
    for (const l of wrap(g, opts.sub, W - 180).slice(0, 2)) { g.fillText(l, 90, y); y += 72; }
    if (opts.note) { g.fillStyle = 'rgba(255,255,255,.6)'; g.font = font(600, 44); g.fillText(opts.note, 90, y + 6); y += 70; }
    // stats
    y += 40;
    for (const [label, value] of (opts.stats || []).slice(0, 3)) {
      round(g, 90, y, W - 180, 150, 36); g.fillStyle = 'rgba(255,255,255,.08)'; g.fill();
      g.fillStyle = 'rgba(255,255,255,.6)'; g.font = font(700, 34); g.fillText(String(label).toUpperCase(), 130, y + 56);
      g.fillStyle = '#fff'; g.font = font(800, 54);
      g.fillText(wrap(g, value, W - 260)[0] || '', 130, y + 118);
      y += 176;
    }
    // QR + link
    const qr = opts.url ? await loadImg(`/qr.svg?data=${encodeURIComponent(opts.url)}`) : null;
    const qs = 300, qx = (W - qs) / 2, qy = H - 520;
    if (qr) { round(g, qx - 24, qy - 24, qs + 48, qs + 48, 32); g.fillStyle = '#fff'; g.fill(); g.drawImage(qr, qx, qy, qs, qs); }
    g.fillStyle = 'rgba(255,255,255,.8)'; g.font = font(700, 36); g.textAlign = 'center';
    g.fillText(opts.cta || 'Scan to listen before release', W / 2, H - 140);
    g.fillStyle = 'rgba(255,255,255,.5)'; g.font = font(600, 30);
    g.fillText(String(opts.url || '').replace(/^https?:\/\//, ''), W / 2, H - 92);
    g.textAlign = 'left';
    return new Promise(res => c.toBlob(res, 'image/png'));
  }

  // Share the PNG (phones) or download it (desktop). Call with a blob made beforehand, so the tap isn't delayed
  // and the browser still treats the share as a direct response to the tap.
  async function share(blob, { title = 'HypeMap', text = '', url = '', filename = 'hypemap-story.png' } = {}) {
    if (blob) {
      const file = new File([blob], filename, { type: 'image/png' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        try { await navigator.share({ files: [file], title, text: url ? `${text} ${url}` : text }); return 'shared'; }
        catch (e) { if (e.name === 'AbortError') return 'cancelled'; }
      }
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = filename;
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      return 'downloaded';
    }
    if (navigator.share) { try { await navigator.share({ title, text, url }); return 'shared'; } catch (e) { if (e.name === 'AbortError') return 'cancelled'; } }
    try { await navigator.clipboard.writeText(`${text} ${url}`); return 'copied'; } catch { return 'failed'; }
  }

  // ~60 particles, gone in about a second. Skipped when the user prefers reduced motion.
  function confetti() {
    if (window.HMFx) return HMFx.confetti(); // the fuller confetti from fx.js (cannons, flutter)
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const c = document.createElement('canvas'), dpr = Math.min(2, devicePixelRatio || 1);
    c.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:60';
    c.width = innerWidth * dpr; c.height = innerHeight * dpr;
    document.body.appendChild(c);
    const g = c.getContext('2d'); g.scale(dpr, dpr);
    const colors = ['#ffd166', '#ff4d6d', '#4dabff', '#3ddc97', '#ffffff'];
    const ps = Array.from({ length: 60 }, () => ({ x: innerWidth / 2 + (Math.random() - 0.5) * 80, y: innerHeight * 0.38,
      vx: (Math.random() - 0.5) * 14, vy: -8 - Math.random() * 10, r: Math.random() * Math.PI, vr: (Math.random() - 0.5) * 0.4,
      w: 6 + Math.random() * 6, h: 10 + Math.random() * 8, col: colors[Math.floor(Math.random() * colors.length)] }));
    const t0 = performance.now(), DUR = 1100;
    (function frame(now) {
      const t = now - t0; g.clearRect(0, 0, innerWidth, innerHeight);
      for (const p of ps) {
        p.vy += 0.55; p.x += p.vx; p.y += p.vy; p.r += p.vr;
        g.save(); g.globalAlpha = Math.max(0, 1 - t / DUR); g.translate(p.x, p.y); g.rotate(p.r);
        g.fillStyle = p.col; g.fillRect(-p.w / 2, -p.h / 2, p.w, p.h); g.restore();
      }
      if (t < DUR) requestAnimationFrame(frame); else c.remove();
    })(t0);
  }

  window.HMShare = { make, share, confetti };
})();
