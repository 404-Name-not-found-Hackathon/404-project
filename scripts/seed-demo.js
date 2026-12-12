// Creates a demo test with 3 synthetic tracks and ~40 simulated fans.
// Usage: start the server (`npm start`), then in another terminal: `npm run seed`
// Prints the fan link and the dashboard link. Great for working on the dashboard
// without real audio, and as a backup for the live demo.
const BASE = process.env.BASE_URL || 'http://localhost:3000';
const SR = 8000, DUR = 40;

// A simple synth melody as WAV (mono 16-bit). `variant` changes intro length and hook.
function makeWav(variant) {
  const n = SR * DUR, buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVEfmt ', 8);
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(SR, 24); buf.writeUInt32LE(SR * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
  const scale = [220, 247, 262, 294, 330, 392, 440];
  const intro = [12, 4, 4][variant];
  for (let i = 0; i < n; i++) {
    const t = i / SR, beat = Math.floor(t * 2);
    const inHook = t > intro && t < intro + 10;
    const f = inHook ? scale[(beat * (variant + 2)) % 7] * 2 : scale[beat % 7];
    const env = 1 - (t * 2 % 1) * 0.8;
    let s = Math.sin(2 * Math.PI * f * t) * env * (t < intro ? 0.25 : 0.5);
    if (t > intro) s += Math.sin(2 * Math.PI * 55 * t) * 0.2 * ((t * 2 % 1) < 0.15);
    buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, s)) * 32000), 44 + i * 2);
  }
  return buf;
}

const rnd = (a, b) => a + Math.random() * (b - a);
// Per version: where fans love it, where they drop, how many leave early.
const profile = [
  { love: [[14, 22]], drop: [[3, 11]], leaveAt: [8, 14], leaveRate: 0.45, vote: 0.15 },  // long boring intro
  { love: [[5, 13], [24, 32]], drop: [[34, 38]], leaveAt: [33, 38], leaveRate: 0.1, vote: 0.6 }, // strong hook
  { love: [[6, 12]], drop: [[16, 24]], leaveAt: [17, 25], leaveRate: 0.3, vote: 0.25 },   // weak second half
];

async function main() {
  const r = await fetch(`${BASE}/api/tests`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ artist: 'Demo Artist', title: 'Midnight Signal', versionCount: 3,
      labels: ['Original mix', 'Shorter intro', 'Alt chorus'] }) });
  const t = await r.json();
  for (let v = 0; v < 3; v++) {
    await fetch(`${BASE}/api/tests/${t.id}/versions/${v}/audio?key=${t.adminKey}&duration=${DUR}`,
      { method: 'PUT', headers: { 'Content-Type': 'audio/wav' }, body: makeWav(v) });
  }
  for (let f = 0; f < 40; f++) {
    const events = [], reached = {};
    profile.forEach((p, v) => {
      const end = Math.random() < p.leaveRate ? rnd(...p.leaveAt) : DUR;
      reached[v] = end;
      for (const [a, b] of p.love) for (let k = 0; k < 3; k++) if (Math.random() < 0.55) { const tt = rnd(a, b); if (tt < end) events.push({ v, t: tt, type: 'love' }); }
      for (const [a, b] of p.drop) if (Math.random() < 0.5) { const tt = rnd(a, b); if (tt < end) events.push({ v, t: tt, type: 'drop' }); }
    });
    const x = Math.random();
    const favorite = x < profile[0].vote ? 0 : x < profile[0].vote + profile[1].vote ? 1 : 2;
    await fetch(`${BASE}/api/tests/${t.id}/sessions`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ events, reached, favorite, fanId: `seed-fan-${t.id}-${f}` }) });
  }
  console.log(`Fan link:       ${BASE}/t/${t.id}`);
  console.log(`Dashboard link: ${BASE}/d/${t.id}?key=${t.adminKey}`);
}
main().catch(e => { console.error('Is the server running? (npm start)\n', e.message); process.exit(1); });
