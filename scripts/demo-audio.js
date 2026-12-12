// Demo audio for the seed data: a lo-fi beat with chords and bass, no lead melody.
// Works in Node and in the browser (returns an ArrayBuffer with a 16-bit mono WAV).
// Three versions: 0 = long intro, 1 = short intro (strong), 2 = drums drop out in the second half (weak).
function makeBeat(variant, { seconds = 40, rate = 22050 } = {}) {
  const n = seconds * rate, buf = new ArrayBuffer(44 + n * 2), dv = new DataView(buf);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); dv.setUint32(4, 36 + n * 2, true); w(8, 'WAVEfmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true);
  dv.setUint16(22, 1, true); dv.setUint32(24, rate, true); dv.setUint32(28, rate * 2, true); dv.setUint16(32, 2, true);
  dv.setUint16(34, 16, true); w(36, 'data'); dv.setUint32(40, n * 2, true);

  const bpm = 84, beat = 60 / bpm, bar = beat * 4;
  const intro = [12, 4, 4][variant];
  // Am7 – Fmaj7 – Cmaj7 – G6 (frequencies in Hz)
  const chords = [[220, 261.63, 329.63, 392], [174.61, 220, 261.63, 329.63], [130.81, 164.81, 196, 246.94], [196, 246.94, 293.66, 329.63]];
  const roots = [55, 43.65, 65.41, 49];
  let seed = 12345 + variant, lp = 0, hpPrev = 0, hpOut = 0;
  const noise = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x3fffffff - 1; };
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / rate, b = Math.floor(t / bar) % 4, tb = t % beat, tbar = t % bar, beatIdx = Math.floor(tbar / beat);
    const drums = t >= intro && !(variant === 2 && t > 18 && t < 30);
    // chord pad: soft detuned sines with a slow swell per bar, warm low-pass
    let pad = 0;
    for (const f of chords[b]) pad += Math.sin(2 * Math.PI * f * t) + 0.5 * Math.sin(2 * Math.PI * f * 1.003 * t);
    pad *= 0.045 * (0.6 + 0.4 * Math.sin(Math.PI * Math.min(1, tbar / bar)));
    lp += 0.08 * (pad - lp);
    let s = lp * (t < intro ? 0.9 : 1);
    if (drums) {
      // kick on 1 and the "and" of 3
      const kt = [0, beat * 2.5].map(k => tbar - k).filter(x => x >= 0 && x < 0.25)[0];
      if (kt != null) s += 0.55 * Math.sin(2 * Math.PI * (45 + 90 * Math.exp(-kt * 30)) * kt) * Math.exp(-kt * 9);
      // snare on 2 and 4
      if ((beatIdx === 1 || beatIdx === 3) && tb < 0.2) s += (0.22 * noise() + 0.12 * Math.sin(2 * Math.PI * 190 * tb)) * Math.exp(-tb * 18);
      // swung hats on eighths
      const e = (tb < beat / 2 ? tb : tb - beat * 0.58);
      if (e >= 0 && e < 0.05) { const x = noise(); hpOut = 0.7 * (hpOut + x - hpPrev); hpPrev = x; s += 0.07 * hpOut * Math.exp(-e * 70); }
      // bass on the root, gently pumping
      s += 0.16 * Math.sin(2 * Math.PI * roots[b] * t) * (0.5 + 0.5 * Math.min(1, tb / 0.12));
    }
    // vinyl crackle
    if (noise() > 0.9993) s += 0.05 * noise();
    out[i] = s;
  }
  // fade in / out and normalise
  let peak = 0; for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(out[i]));
  for (let i = 0; i < n; i++) {
    const t = i / rate, fade = Math.min(1, t / 0.8, (seconds - t) / 1.5);
    dv.setInt16(44 + i * 2, Math.round((out[i] / (peak || 1)) * 0.85 * fade * 32000), true);
  }
  return buf;
}

if (typeof module !== 'undefined') module.exports = { makeBeat };
