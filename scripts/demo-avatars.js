// Illustrated avatars for the demo accounts: abstract art made from a seed, no photos of real people.
// Artists: a gradient with a soft glow and equaliser bars (each artist gets their own colours and bar heights).
// Fans: a "marbled" gradient of three colours. Pure Node (zlib for the PNG), no dependencies.
const zlib = require('zlib');

// ---------- tiny PNG encoder (RGB, 8 bit) ----------
const CRC = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
function crc32(buf) { let c = -1; for (const b of buf) c = CRC[(c ^ b) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; }
function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0); out.write(type, 4, 'ascii'); data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}
function png(size, rgb) {
  const raw = Buffer.alloc((size * 3 + 1) * size);
  for (let y = 0; y < size; y++) { raw[y * (size * 3 + 1)] = 0; rgb.copy(raw, y * (size * 3 + 1) + 1, y * size * 3, (y + 1) * size * 3); }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

// ---------- colours and helpers ----------
function rng(str) { let h = 2166136261; for (const ch of str) h = Math.imul(h ^ ch.charCodeAt(0), 16777619); return () => ((h = Math.imul(h ^ (h >>> 15), 2246822507) ^ Math.imul(h ^ (h >>> 13), 3266489909)) >>> 0) / 2 ** 32; }
function hsl(h, s, l) { // -> [r,g,b] 0..255
  h = ((h % 360) + 360) % 360 / 360; const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
  const f = t => { t = (t + 1) % 1; return t < 1 / 6 ? p + (q - p) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p; };
  return [f(h + 1 / 3), f(h), f(h - 1 / 3)].map(v => Math.round(v * 255));
}
const mix = (a, b, t) => [0, 1, 2].map(i => a[i] + (b[i] - a[i]) * t);
const smooth = (e0, e1, x) => { const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
// HypeMap-ish hues: pinks, corals, ambers, blues, violets, teals
const HUES = [345, 352, 10, 22, 38, 200, 212, 232, 258, 280, 300, 170];

function artist(seed, size = 192) {
  const r = rng('artist:' + seed), pick = a => a[Math.floor(r() * a.length)];
  const h1 = pick(HUES);
  let h2 = (h1 + 30 + r() * 60) % 360; if (h2 > 55 && h2 < 165) h2 = (h2 + 120) % 360; // no olive / muddy greens
  const c1 = hsl(h1, 0.78, 0.55), c2 = hsl(h2, 0.7, 0.32), dark = hsl(h2, 0.4, 0.08), bar = hsl(h1 + 10, 0.9, 0.82);
  const ang = r() * Math.PI * 2, gx = 0.25 + r() * 0.5, gy = 0.2 + r() * 0.4;
  const bars = 5 + Math.floor(r() * 3), heights = Array.from({ length: bars }, () => 0.25 + r() * 0.5);
  const out = Buffer.alloc(size * size * 3);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = x / size, v = y / size;
    const t = (Math.cos(ang) * (u - 0.5) + Math.sin(ang) * (v - 0.5)) + 0.5;
    let col = mix(c2, dark, smooth(0.2, 1.1, t));
    col = mix(col, c1, 0.85 * Math.exp(-((u - gx) ** 2 + (v - gy) ** 2) / 0.06)); // glow
    // equaliser bars: vertical capsules, centred, anti-aliased (distance to a segment minus the radius)
    const bw = 0.62 / bars, i = Math.floor((u - 0.19) / bw);
    if (i >= 0 && i < bars) {
      const cx = 0.19 + (i + 0.5) * bw, w = bw * 0.28, half = heights[i] / 2;
      const dy = Math.max(0, Math.abs(v - 0.55) - (half - w));
      const d = Math.hypot(u - cx, dy) - w, px = 0.8 / size;
      col = mix(col, bar, 0.92 * (1 - smooth(-px, px, d)));
    }
    const o = (y * size + x) * 3; out[o] = col[0]; out[o + 1] = col[1]; out[o + 2] = col[2];
  }
  return png(size, out);
}

function fan(seed, size = 128) {
  const r = rng('fan:' + seed), pick = a => a[Math.floor(r() * a.length)];
  const base = pick(HUES), cols = [hsl(base, 0.7, 0.6), hsl(base + 35 + r() * 60, 0.65, 0.5), hsl(base - 40 - r() * 60, 0.55, 0.3)];
  const blobs = cols.map(() => [r(), r(), 0.12 + r() * 0.25]);
  const f1 = 2 + r() * 3, f2 = 2 + r() * 3, ph = r() * 6.28;
  const out = Buffer.alloc(size * size * 3);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = x / size, v = y / size;
    const wu = u + 0.08 * Math.sin(v * f1 * 3.14 + ph), wv = v + 0.08 * Math.sin(u * f2 * 3.14 - ph); // marbling
    let col = cols[2], wsum = 0, acc = [0, 0, 0];
    blobs.forEach(([bx, by, rad], k) => { const w = Math.exp(-((wu - bx) ** 2 + (wv - by) ** 2) / rad); wsum += w; acc = acc.map((c, i) => c + cols[k][i] * w); });
    col = mix(col, acc.map(c => c / wsum), Math.min(1, wsum));
    const o = (y * size + x) * 3; out[o] = col[0]; out[o + 1] = col[1]; out[o + 2] = col[2];
  }
  return png(size, out);
}

module.exports = { artistAvatar: artist, fanAvatar: fan };
