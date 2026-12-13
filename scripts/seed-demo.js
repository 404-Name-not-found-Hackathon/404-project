// Creates a demo test (3 lo-fi versions, no melody) with ~40 simulated fans who tap, rate and comment,
// plus a demo concert with reviews. The same 40 fans reviewed six earlier previews (other genres, released
// versions), so the dashboard's "Who's listening" has track records: hitmakers, mavericks, genre ears.
// Usage: start the server (`npm start`), then: `npm run seed`  (or BASE_URL=https://... npm run seed)
const { makeBeat } = require('./demo-audio');
const BASE = process.env.BASE_URL || 'http://localhost:3000';
const DUR = 40;
const rnd = (a, b) => a + Math.random() * (b - a);
const pick = a => a[Math.floor(Math.random() * a.length)];
const clamp = x => Math.max(1, Math.min(5, Math.round(x)));
const json = (url, method, body, cookie) => fetch(BASE + url, { method, body: JSON.stringify(body),
  headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) } });

// Demo accounts (docs/accounts-spec.md). Logs in if they already exist. Returns the session cookie.
async function account(email, name, role) {
  let r = await json('/api/auth/register', 'POST', { email, password: 'demo1234', name, role });
  if (r.status === 409) r = await json('/api/auth/login', 'POST', { email, password: 'demo1234' });
  if (!r.ok) throw new Error(`could not log in ${email}: ${(await r.json()).error}`);
  return r.headers.get('set-cookie').split(';')[0];
}

// Per version: where fans love it, where they drop, how many leave early, how they rate it, what they say.
const profile = [
  { love: [[14, 22]], drop: [[3, 11]], leaveAt: [8, 14], leaveRate: 0.45, vote: 0.15, rate: { hook: 3, vocals: 3.4, production: 3.6, vibe: 2.9 },
    notes: [[4, 10, 'too-long', 'intro takes forever'], [5, 11, 'boring', ''], [15, 20, 'beat-drop', 'finally the drums']] },
  { love: [[5, 13], [24, 32]], drop: [[34, 38]], leaveAt: [33, 38], leaveRate: 0.1, vote: 0.6, rate: { hook: 4.4, vocals: 3.9, production: 4.1, vibe: 4.5 },
    notes: [[5, 9, 'hook', 'this is the one 🔥'], [24, 30, 'chills', ''], [6, 12, 'beat-drop', 'drop hits so hard']] },
  { love: [[6, 12]], drop: [[16, 24]], leaveAt: [17, 25], leaveRate: 0.3, vote: 0.25, rate: { hook: 3.8, vocals: 3.6, production: 3.1, vibe: 3.4 },
    notes: [[18, 24, 'repetitive', 'where did the drums go'], [19, 25, 'boring', 'lost me here'], [7, 11, 'vibe', 'nice start']] },
];

// The demo fans: who they are as listeners (lib/listeners.js should find this out from what they do)
const GENRE_OF = ['lo-fi', 'electronic', 'rock', 'hip-hop', 'pop'];
const persona = f => ({ type: f % 10 < 2 ? 'hitmaker' : f % 10 === 2 ? 'maverick' : 'balanced', genre: GENRE_OF[f % 5] });
const fanIdOf = f => `seed-fan-${String(f).padStart(3, '0')}`;

// Earlier previews: genre, labels, how good each version really is, and the one that came out (the best)
const HISTORY = [
  { title: 'Neon Streets', genres: ['rock', 'indie'], labels: ['Live drums', 'Programmed', 'Stripped'], q: [0.55, 0.45, 0.3], released: 0 },
  { title: 'Run It Back', genres: ['hip-hop', 'trap'], labels: ['Hard 808', 'Soft keys', 'Double time'], q: [0.45, 0.3, 0.55], released: 2 },
  { title: 'Static Love', genres: ['electronic', 'synth-pop'], labels: ['Club edit', 'Radio edit', 'Ambient'], q: [0.45, 0.55, 0.3], released: 1 },
  { title: 'Paper Hearts', genres: ['pop'], labels: ['Piano', 'Full band', 'Acoustic'], q: [0.55, 0.5, 0.3], released: 0 },
  { title: 'Night Bus', genres: ['lo-fi'], labels: ['Vinyl crackle', 'Clean', 'Rain'], q: [0.4, 0.5, 0.45], released: 1 },
  { title: 'Glow', genres: ['electronic', 'house'], labels: ['Four on the floor', 'Breakbeat', 'Half time'], q: [0.5, 0.35, 0.45], released: 0 },
];
const HDUR = 20;
async function seedHistory(artistCookie) {
  for (const h of HISTORY) {
    const t = await (await json('/api/tests', 'POST', { title: h.title, versionCount: 3, labels: h.labels, genres: h.genres, visibility: 'link' }, artistCookie)).json();
    for (let v = 0; v < 3; v++)
      await fetch(`${BASE}/api/tests/${t.id}/versions/${v}/audio?key=${t.adminKey}&duration=${HDUR}`,
        { method: 'PUT', headers: { 'Content-Type': 'audio/wav' }, body: Buffer.from(makeBeat(v, { seconds: HDUR })) });
    const worst = h.q.indexOf(Math.min(...h.q));
    for (let f = 0; f < 40; f++) {
      const p = persona(f), mine = h.genres.includes(p.genre);
      if (!mine && Math.random() < 0.6) continue; // people mostly review what they listen to
      // what they pick: hitmakers hear the real winner, mavericks go for what nobody else likes, the rest are noisy
      const score = h.q.map((q, v) => q + rnd(-0.45, 0.45) + (p.type === 'hitmaker' && v === h.released ? 0.6 : 0) + (p.type === 'maverick' && v === worst ? 0.8 : 0));
      const ranking = [0, 1, 2].sort((a, b) => score[b] - score[a]);
      // how much they enjoy it: their own genre gets full listens, love taps and good ratings
      const like = mine ? rnd(0.8, 1) : rnd(0.3, 0.65);
      const reached = {}, events = [], ratings = {};
      for (let v = 0; v < 3; v++) {
        reached[v] = Math.min(HDUR, HDUR * (like + rnd(-0.1, 0.1)));
        for (let k = 0; k < Math.round(like * 4); k++) events.push({ v, t: rnd(1, reached[v]), type: 'love' });
        if (like < 0.6) events.push({ v, t: rnd(1, reached[v]), type: 'drop' });
        ratings[v] = { hook: clamp(1 + like * 4 + rnd(-0.6, 0.6)), vocals: clamp(1 + like * 4 + rnd(-0.8, 0.8)), production: clamp(1 + like * 4 + rnd(-0.6, 0.6)), vibe: clamp(1 + like * 4 + rnd(-0.5, 0.5)) };
      }
      await json(`/api/tests/${t.id}/start`, 'POST', { fanId: fanIdOf(f), startedAgoSec: Object.values(reached).reduce((a, b) => a + b, 0) + 20 });
      await json(`/api/tests/${t.id}/sessions`, 'POST', { events, reached, ranking, ratings, fanId: fanIdOf(f) });
    }
    await json(`/api/tests/${t.id}/release?key=${t.adminKey}`, 'POST', { version: h.released });
  }
}

async function seedTest(artistCookie) {
  const t = await (await json('/api/tests', 'POST', { artist: 'Demo Artist', title: 'Midnight Signal', versionCount: 3,
    labels: ['Original mix', 'Shorter intro', 'Alt chorus'], genres: ['lo-fi', 'electronic'], maxListens: 50, visibility: 'link' }, artistCookie)).json();
  for (let v = 0; v < 3; v++)
    await fetch(`${BASE}/api/tests/${t.id}/versions/${v}/audio?key=${t.adminKey}&duration=${DUR}`,
      { method: 'PUT', headers: { 'Content-Type': 'audio/wav' }, body: Buffer.from(makeBeat(v, { seconds: DUR })) });
  for (let f = 0; f < 40; f++) {
    const events = [], reached = {}, ratings = {}, notes = [];
    const severity = rnd(-0.8, 0.8); // some fans rate harshly, some generously
    profile.forEach((p, v) => {
      const end = Math.random() < p.leaveRate ? rnd(...p.leaveAt) : DUR;
      reached[v] = end;
      for (const [a, b] of p.love) for (let k = 0; k < 3; k++) if (Math.random() < 0.55) { const tt = rnd(a, b); if (tt < end) events.push({ v, t: tt, type: 'love' }); }
      for (const [a, b] of p.drop) if (Math.random() < 0.5) { const tt = rnd(a, b); if (tt < end) events.push({ v, t: tt, type: 'drop' }); }
      if (Math.random() < 0.85) ratings[v] = Object.fromEntries(Object.entries(p.rate).map(([k, m]) => [k, clamp(m + severity + rnd(-0.9, 0.9))]));
      if (Math.random() < 0.35) { const [a, b, tag, text] = pick(p.notes); const tt = rnd(a, b); if (tt < end) notes.push({ v, t: tt, tag, text }); }
    });
    const x = Math.random(), who = persona(f);
    let favorite = x < profile[0].vote ? 0 : x < profile[0].vote + profile[1].vote ? 1 : 2;
    // hitmakers hear it: Shorter intro; mavericks like the slow original; electronic ears lean to the alt chorus
    if (who.type === 'hitmaker' && Math.random() < 0.85) favorite = 1;
    else if (who.type === 'maverick' && Math.random() < 0.7) favorite = 0;
    else if (who.genre === 'electronic' && Math.random() < 0.5) favorite = 2;
    // full order (best first): the favourite, then the rest by how much fans like them, with some noise
    const ranking = [favorite, ...[0, 1, 2].filter(v => v !== favorite).sort((a, b) => (profile[b].vote + rnd(-0.3, 0.3)) - (profile[a].vote + rnd(-0.3, 0.3)))];
    const fanId = fanIdOf(f);
    // counts the listen (40 of 50); the demo fans pressed play as long ago as they listened (a local seed may say so)
    await json(`/api/tests/${t.id}/start`, 'POST', { fanId, startedAgoSec: Object.values(reached).reduce((a, b) => a + b, 0) + 20 });
    await json(`/api/tests/${t.id}/sessions`, 'POST', { events, reached, ranking, ratings, notes, fanId });
  }
  // and three careless ones, so the dashboard shows what "authentic feedback" leaves out
  for (let f = 0; f < 3; f++) {
    const fanId = `seed-rush-${t.id}-${f}`;
    await json(`/api/tests/${t.id}/start`, 'POST', { fanId }); // pressed play and "heard" everything in a second
    await json(`/api/tests/${t.id}/sessions`, 'POST', { events: [], reached: { 0: DUR, 1: DUR, 2: DUR }, ranking: [2, 1, 0],
      ratings: { 0: { hook: 5, vocals: 5, production: 5, vibe: 5 }, 1: { hook: 5, vocals: 5, production: 5, vibe: 5 }, 2: { hook: 5, vocals: 5, production: 5, vibe: 5 } }, fanId });
  }
  // song sections, so the dashboard can compare the same part across versions
  const parts = [[{ at: 0, name: 'Intro' }, { at: 9, name: 'Verse' }, { at: 18, name: 'Chorus' }, { at: 30, name: 'Outro' }],
    [{ at: 0, name: 'Intro' }, { at: 4, name: 'Verse' }, { at: 14, name: 'Chorus' }, { at: 28, name: 'Outro' }],
    [{ at: 0, name: 'Intro' }, { at: 8, name: 'Verse' }, { at: 17, name: 'Chorus' }, { at: 31, name: 'Outro' }]];
  for (let v = 0; v < 3; v++) await fetch(`${BASE}/api/tests/${t.id}/sections?key=${t.adminKey}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ version: v, sections: parts[v] }) });
  console.log(`Fan link:          ${BASE}/t/${t.id}`);
  console.log(`Dashboard link:    ${BASE}/d/${t.id}?key=${t.adminKey}  (log in as artist@demo.hm first: statistics are only for the artist)`);
  return t;
}

async function seedConcert(artistCookie) {
  const setlist = ['Neon Streets', 'Midnight Signal', 'Paper Planes', 'Slow Burn (acoustic)', 'Static Love', 'Run It Back'];
  const means = [3.9, 4.6, 3.6, 2.6, 3.8, 4.4];
  const tagsBy = [['mosh'], ['sing-along', 'best-moment', 'chills'], [], ['too-long', 'bathroom-break'], ['sing-along'], ['mosh', 'best-moment']];
  const comments = ['Insane energy, best show this year', 'Sound was a bit muddy at the front', 'Midnight Signal live gave me chills', '', '', 'The acoustic one was too long', 'Loved it!!', ''];
  const c = await (await json('/api/concerts', 'POST', { artist: 'Demo Artist', venue: 'Control Club, București', date: 'Sat 12 Dec', setlist }, artistCookie)).json();
  for (let f = 0; f < 34; f++) {
    const sev = rnd(-0.6, 0.6), songs = {};
    setlist.forEach((_, i) => { if (Math.random() < 0.85) songs[i] = { score: clamp(means[i] + sev + rnd(-0.9, 0.9)), tags: tagsBy[i].filter(() => Math.random() < 0.4) }; });
    const criteria = { sound: clamp(3.1 + sev + rnd(-1, 1)), energy: clamp(4.5 + sev + rnd(-0.8, 0.6)), setlist: clamp(3.9 + sev + rnd(-1, 1)), crowd: clamp(4.2 + sev + rnd(-1, 0.8)) };
    await json(`/api/concerts/${c.id}/reviews`, 'POST', { code: c.code, fanId: `seed-gig-${c.id}-${f}`, songs, criteria, comment: pick(comments) });
  }
  console.log(`Concert fan link:  ${BASE}/c/${c.id}   (show code ${c.code})`);
  console.log(`Concert dashboard: ${BASE}/cd/${c.id}?key=${c.adminKey}`);
  return c;
}

// A preview that already reached its limit (3 listens), to show the "expired" state
async function seedExpired(artistCookie) {
  const t = await (await json('/api/tests', 'POST', { title: 'Paper Planes (demo v1)', versionCount: 2,
    labels: ['Acoustic', 'Full band'], maxListens: 3 }, artistCookie)).json();
  for (let v = 0; v < 2; v++)
    await fetch(`${BASE}/api/tests/${t.id}/versions/${v}/audio?key=${t.adminKey}&duration=20`,
      { method: 'PUT', headers: { 'Content-Type': 'audio/wav' }, body: Buffer.from(makeBeat(v, { seconds: 20 })) });
  for (let f = 0; f < 3; f++) await json(`/api/tests/${t.id}/start`, 'POST', { fanId: `seed-early-${t.id}-${f}` });
  console.log(`Expired preview:   ${BASE}/t/${t.id}`);
}

async function main() {
  const artist = await account('artist@demo.hm', 'Demo Artist', 'artist');
  const fan = await account('fan@demo.hm', 'Demo Fan', 'listener');
  const me = await (await json('/api/me', 'GET', undefined, artist)).json();
  await json(`/api/artists/${me.user.id}/follow`, 'POST', {}, fan);
  await seedHistory(artist);
  const ms = await seedTest(artist);
  // the demo fan reviewed it seriously with "Shorter intro" first: release that version on the dashboard and they get "You called it"
  const mine = 'seed-demo-fan-0001', heard = { 0: DUR, 1: DUR, 2: DUR - 6 };
  await json(`/api/tests/${ms.id}/start`, 'POST', { fanId: mine, startedAgoSec: 3 * DUR + 30 }, fan);
  const r5 = { hook: 5, vocals: 4, production: 5, vibe: 5 }, r4 = { hook: 4, vocals: 4, production: 4, vibe: 3 }, r3 = { hook: 3, vocals: 4, production: 3, vibe: 3 };
  await json(`/api/tests/${ms.id}/sessions`, 'POST', { fanId: mine, reached: heard, ranking: [1, 0, 2], ratings: { 1: r5, 0: r4, 2: r3 },
    events: [{ v: 1, t: 9, type: 'love' }, { v: 1, t: 26, type: 'love' }, { v: 0, t: 14, type: 'love' }, { v: 2, t: 20, type: 'drop' }] }, fan);
  await seedExpired(artist);
  const show = await seedConcert(artist);
  // Rewards (docs/rewards-spec.md): a free-ticket offer, and the demo fan one review away from it
  await json('/api/rewards', 'POST', { title: 'Free ticket: Demo Artist @ Control Club', description: 'For fans who review seriously.',
    concertId: show.id, cost: 100, stock: 10 }, artist);
  const have = (await (await json('/api/me/points', 'GET', undefined, fan)).json()).balance || 0; // re-running the seed tops up to 85
  const pts = have >= 85 ? { balance: have } : await (await json('/api/dev/points', 'POST', { email: 'fan@demo.hm', points: 85 - have, note: 'Earlier reviews' })).json();
  if (pts.balance != null) console.log(`Rewards:           fan@demo.hm has ${pts.balance} points; "Free ticket: Demo Artist @ Control Club" costs 100 (${BASE}/feed#tickets)`);
  await require('./seed-avatars').main({ only: ['artist@demo.hm', 'fan@demo.hm'] });
  console.log('Demo accounts (password demo1234): artist@demo.hm (artist) · fan@demo.hm (listener, follows Demo Artist)');
}

main().catch(e => { console.error('Is the server running? (npm start)\n', e.message); process.exit(1); });
