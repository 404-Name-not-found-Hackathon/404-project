// Showcase data: makes HypeMap look like it is in use, for the demo and the pitch.
// 5 invented artists, 160 listener accounts that follow them, previews (open, followers-only, expired,
// one still uploading), a few hundred blind-test sessions with taps, ratings, rankings and comments,
// two concerts with reviews, free-ticket offers and vouchers already claimed.
// Everything goes through the normal API, so every number on the dashboards is computed the real way.
// All names are made up and all data is simulated: say so when you show it.
//
// Usage: start the server, then `npm run seed:showcase` (or BASE_URL=http://127.0.0.1:3000 node scripts/seed-showcase.js).
// On the deploy: set SEED_SHOWCASE=1 and the server runs this once by itself (see server.js).
// Safe to run again: it stops if the showcase artists already have previews.
const { makeBeat } = require('./demo-audio');
const BASE = process.env.BASE_URL || 'http://localhost:3000';
const PASSWORD = 'demo1234';

// Seeded random numbers, so every run builds the same story (same winners, same counts)
let seed = 20261212;
const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
const rnd = (a, b) => a + rand() * (b - a);
const pick = a => a[Math.floor(rand() * a.length)];
const chance = p => rand() < p;
const clamp = x => Math.max(1, Math.min(5, Math.round(x)));
const gauss = () => { let s = 0; for (let i = 0; i < 6; i++) s += rand(); return s - 3; }; // ~N(0, 0.7)
const shuffle = a => { const b = a.slice(); for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; };

async function call(url, method = 'GET', body, cookie) {
  const r = await fetch(BASE + url, { method, body: body === undefined ? undefined : JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) } });
  const data = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, data, cookie: (r.headers.get('set-cookie') || '').split(';')[0] };
}
async function account(email, name, role) {
  let r = await call('/api/auth/register', 'POST', { email, password: PASSWORD, name, role });
  if (r.status === 409) r = await call('/api/auth/login', 'POST', { email, password: PASSWORD });
  if (!r.ok) throw new Error(`${email}: ${r.data.error || r.status}`);
  return { cookie: r.cookie, user: r.data.user };
}

// ---------- the people ----------
const ARTISTS = [
  { key: 'nora', email: 'nora@demo.hm', name: 'Nora Vey', reach: 0.62,
    bio: 'Synth-pop from București. Second album in 2027. I test every single here first.' },
  { key: 'kairo', email: 'kairo@demo.hm', name: 'KAIRO', reach: 0.48,
    bio: 'Hip-hop / trap, Cluj. Beats at night, verses in the morning.' },
  { key: 'mira', email: 'mira@demo.hm', name: 'Mira Solis', reach: 0.4,
    bio: 'R&B and soul from Timișoara. Slow songs, loud feelings.' },
  { key: 'lanterns', email: 'lanterns@demo.hm', name: 'The Paper Lanterns', reach: 0.28,
    bio: 'Four-piece indie rock band from Iași. Recorded live in a basement.' },
  { key: 'ozon', email: 'ozon@demo.hm', name: 'Ozon', reach: 0.18,
    bio: 'Electronic / lo-fi producer, Brașov. New here.' },
];
const FIRST = ['Andrei', 'Ioana', 'Maria', 'Alex', 'Elena', 'Mihai', 'Ana', 'Radu', 'Bianca', 'Vlad', 'Diana', 'Stefan', 'Teodora',
  'Cristi', 'Irina', 'Paul', 'Larisa', 'Tudor', 'Alina', 'Matei', 'Sara', 'Luca', 'Roxana', 'David', 'Ilinca', 'Victor', 'Carla',
  'Sergiu', 'Delia', 'Robert', 'Oana', 'Darius', 'Patricia', 'Bogdan', 'Miruna', 'Eric', 'Denisa', 'Adrian', 'Andra', 'Sebi'];
const LAST = 'ABCDFGHIMNOPRSTVZ'.split('');
const FANS = 160;

// ---------- the tracks ----------
// Per version: q = how good fans find it (0..1); hot = parts fans love, cold = parts where they drop off
// (fractions of the track); notes = [tag, text] fans pin to hot (good tags) or cold (bad tags) parts.
const GOOD = { hook: ['refrenul ăsta 🔥', 'this hook is stuck in my head', 'can\'t stop replaying this', ''],
  'beat-drop': ['drop-ul 😮', 'the drop hits so hard', ''], vocals: ['vocea aici e superbă', 'that high note!!', ''],
  lyrics: ['versul ăsta m-a prins', 'lyrics hit different', ''], chills: ['pielea de găină', 'chills every time', ''],
  vibe: ['vibe perfect de seară', 'so smooth', ''] };
const BAD = { 'too-long': ['intro-ul e prea lung', 'get to the point 😅', ''], boring: ['aici m-am plictisit', 'lost me here', ''],
  'muddy-mix': ['vocea se pierde în mix', 'bass is too loud', ''], repetitive: ['se repetă prea mult', 'same loop again?', ''],
  'off-key': ['nota asta sună ciudat', ''] };
const TRACKS = [
  { artist: 'nora', title: 'Neon Rain', dur: 42, visibility: 'link', maxListens: 400, listeners: 0.85, anon: 22,
    question: 'Which version should be the single?',
    versions: [
      { label: 'Radio edit', beat: 1, q: 0.82, hot: [[0.12, 0.3], [0.55, 0.72]], cold: [[0.9, 0.98]], good: ['hook', 'chills'], bad: ['repetitive'] },
      { label: 'Extended intro', beat: 0, q: 0.45, hot: [[0.4, 0.55]], cold: [[0.05, 0.28]], good: ['beat-drop'], bad: ['too-long', 'boring'] },
      { label: 'Acoustic bridge', beat: 2, q: 0.6, hot: [[0.15, 0.3]], cold: [[0.45, 0.7]], good: ['vocals', 'lyrics'], bad: ['boring'] }] },
  { artist: 'nora', title: 'Glass Heart', dur: 36, visibility: 'followers', maxListens: 150, listeners: 0.55, anon: 0,
    versions: [
      { label: 'Piano', beat: 0, q: 0.66, hot: [[0.3, 0.5]], cold: [[0.05, 0.2]], good: ['vocals', 'chills'], bad: ['too-long'] },
      { label: 'Synth', beat: 1, q: 0.63, hot: [[0.15, 0.32], [0.6, 0.75]], cold: [[0.85, 0.95]], good: ['vibe', 'hook'], bad: ['muddy-mix'] }] },
  { artist: 'kairo', title: 'Fără semnal', dur: 40, visibility: 'link', maxListens: 300, listeners: 0.8, anon: 15,
    question: 'Which beat goes on the album?',
    versions: [
      { label: 'Original beat', beat: 0, q: 0.5, hot: [[0.35, 0.5]], cold: [[0.05, 0.25]], good: ['lyrics'], bad: ['too-long'] },
      { label: 'Beat switch', beat: 1, q: 0.78, hot: [[0.12, 0.25], [0.48, 0.62]], cold: [], good: ['beat-drop', 'hook'], bad: ['muddy-mix'] },
      { label: 'Feat. version', beat: 2, q: 0.58, hot: [[0.15, 0.3]], cold: [[0.45, 0.72]], good: ['vocals'], bad: ['repetitive', 'boring'] }] },
  { artist: 'kairo', title: 'Noaptea lungă (v1)', dur: 30, visibility: 'link', maxListens: 25, expire: true,
    versions: [{ label: 'Dark', beat: 0 }, { label: 'Bright', beat: 1 }] },
  { artist: 'mira', title: 'Slow Motion', dur: 44, visibility: 'link', maxListens: 250, listeners: 0.75, anon: 10,
    versions: [
      { label: 'Soul', beat: 0, q: 0.7, hot: [[0.3, 0.48], [0.7, 0.85]], cold: [[0.05, 0.22]], good: ['vocals', 'chills'], bad: ['too-long'] },
      { label: 'Uptempo', beat: 1, q: 0.67, hot: [[0.1, 0.25]], cold: [[0.75, 0.9]], good: ['vibe', 'hook'], bad: ['repetitive'] },
      { label: 'Stripped', beat: 2, q: 0.42, hot: [[0.12, 0.25]], cold: [[0.4, 0.75]], good: ['lyrics'], bad: ['boring', 'off-key'] }] },
  { artist: 'lanterns', title: 'Paper Moon', dur: 38, visibility: 'followers', maxListens: 120, listeners: 0.7, anon: 0,
    versions: [
      { label: 'Live take', beat: 2, q: 0.72, hot: [[0.15, 0.35]], cold: [[0.5, 0.7]], good: ['vibe', 'chills'], bad: ['muddy-mix'] },
      { label: 'Studio', beat: 1, q: 0.52, hot: [[0.6, 0.75]], cold: [[0.1, 0.3]], good: ['hook'], bad: ['boring'] }] },
  { artist: 'ozon', title: 'Dimineți', dur: 32, visibility: 'link', maxListens: 200, listeners: 0.6, anon: 4,
    versions: [
      { label: 'Lo-fi', beat: 0, q: 0.6, hot: [[0.4, 0.6]], cold: [[0.05, 0.2]], good: ['vibe'], bad: ['too-long'] },
      { label: 'Club', beat: 1, q: 0.6, hot: [[0.15, 0.3]], cold: [[0.8, 0.95]], good: ['beat-drop'], bad: ['repetitive'] }] },
  // shows "Upload incomplete" in Ozon's studio: no audio uploaded yet
  { artist: 'ozon', title: 'Untitled 04', dur: 30, visibility: 'link', maxListens: 100, noAudio: true,
    versions: [{ label: 'Idea A' }, { label: 'Idea B' }] },
];

// One fan's blind test of one track: taps, how far they got, ratings, comments, their ranking
function fanSession(track, mood) {
  const { dur, versions } = track, events = [], reached = {}, ratings = {}, notes = [];
  const rates = chance(0.8), comments = chance(0.4);
  versions.forEach((p, v) => {
    const leaveRate = 0.45 - 0.4 * p.q, cold = p.cold[0];
    const end = chance(leaveRate) && cold ? rnd(cold[0], cold[1] + 0.05) * dur : dur;
    reached[v] = Math.round(end * 10) / 10;
    for (const [a, b] of p.hot) for (let k = 0; k < 3; k++) if (chance(0.25 + 0.5 * p.q)) { const t = rnd(a, b) * dur; if (t < end) events.push({ v, t, type: 'love' }); }
    for (const [a, b] of p.cold) if (chance(0.7 - 0.5 * p.q)) { const t = rnd(a, b) * dur; if (t < end) events.push({ v, t, type: 'drop' }); }
    if (rates) {
      const base = 2.4 + 2.4 * p.q + mood;
      ratings[v] = { hook: clamp(base + gauss() + (p.good.includes('hook') ? 0.4 : 0)), vocals: clamp(base + gauss() + (p.good.includes('vocals') ? 0.4 : 0)),
        production: clamp(base + gauss() - (p.bad.includes('muddy-mix') ? 0.6 : 0)), vibe: clamp(base + gauss() + (p.good.includes('vibe') ? 0.4 : 0)) };
    }
    if (comments) {
      const good = chance(0.35 + 0.5 * p.q), tag = pick(good ? p.good : p.bad), zone = pick(good ? p.hot : p.cold.length ? p.cold : p.hot);
      const t = rnd(zone[0], zone[1]) * dur;
      if (t < end) notes.push({ v, t, tag, text: pick((good ? GOOD : BAD)[tag]) });
    }
  });
  // ranking: each fan's own taste (quality + noise), best first
  const ranking = versions.map((p, v) => [v, p.q + gauss() * 0.35]).sort((a, b) => b[1] - a[1]).map(x => x[0]);
  return { events, reached, ratings, notes, ranking, favorite: ranking[0] };
}

async function uploadAudio(id, key, track) {
  for (let v = 0; v < track.versions.length; v++) {
    const r = await fetch(`${BASE}/api/tests/${id}/versions/${v}/audio?key=${key}&duration=${track.dur}`,
      { method: 'PUT', headers: { 'Content-Type': 'audio/wav' }, body: Buffer.from(makeBeat(track.versions[v].beat, { seconds: track.dur })) });
    if (!r.ok) throw new Error(`upload ${track.title} v${v}: ${r.status}`);
  }
}

async function main() {
  const t0 = Date.now();
  // ---------- artists ----------
  const artists = {};
  for (const a of ARTISTS) {
    artists[a.key] = { ...a, ...(await account(a.email, a.name, 'artist')) };
    await call('/api/me', 'PATCH', { bio: a.bio }, artists[a.key].cookie);
  }
  const mine = await call('/api/me/previews', 'GET', undefined, artists.nora.cookie);
  if (mine.ok && Array.isArray(mine.data) && mine.data.length) {
    console.log('Showcase data is already there (Nora Vey has previews). Checking profile photos only.');
    await require('./seed-avatars').main(); // deploys seeded before photos existed get them now
    return;
  }

  // ---------- fans + follows ----------
  process.stdout.write('Fans ');
  const fans = [];
  for (let i = 0; i < FANS; i++) {
    const name = `${FIRST[i % FIRST.length]} ${LAST[(i * 7 + Math.floor(i / FIRST.length)) % LAST.length]}.`;
    const f = await account(`fan${String(i + 1).padStart(3, '0')}@demo.hm`, name, 'listener');
    f.mood = gauss() * 0.6; // some fans rate harshly, some generously
    f.follows = ARTISTS.filter(a => chance(a.reach)).map(a => a.key);
    if (!f.follows.length) f.follows.push(pick(ARTISTS).key);
    for (const k of f.follows) await call(`/api/artists/${artists[k].user.id}/follow`, 'POST', {}, f.cookie);
    fans.push(f);
    if (i % 20 === 19) process.stdout.write('.');
  }
  console.log(` ${fans.length}`);
  // the main demo listener follows the three biggest artists, so their feed is full
  const demoFan = await account('fan@demo.hm', 'Demo Fan', 'listener');
  for (const k of ['nora', 'kairo', 'mira']) await call(`/api/artists/${artists[k].user.id}/follow`, 'POST', {}, demoFan.cookie);

  // ---------- previews + listening ----------
  const links = [];
  for (const track of TRACKS) {
    const a = artists[track.artist];
    const t = await call('/api/tests', 'POST', { title: track.title, versionCount: track.versions.length, question: track.question,
      labels: track.versions.map(v => v.label), maxListens: track.maxListens, visibility: track.visibility }, a.cookie);
    if (!t.ok) throw new Error(`${track.title}: ${t.data.error}`);
    const { id, adminKey } = t.data;
    if (!track.noAudio) await uploadAudio(id, adminKey, track);
    if (track.expire) { // all listens used by early fans
      for (let i = 0; i < track.maxListens; i++) await call(`/api/tests/${id}/start`, 'POST', { fanId: `early-${id}-${i}` });
    }
    let sessions = 0;
    if (!track.noAudio && !track.expire) {
      const followers = shuffle(fans.filter(f => f.follows.includes(track.artist)));
      const listeners = followers.slice(0, Math.round(followers.length * track.listeners));
      for (const f of listeners) {
        const fanId = `u-${f.user.id}`;
        const s = await call(`/api/tests/${id}/start`, 'POST', { fanId, startedAgoSec: 900 }, f.cookie); // a real listen, earlier
        if (!s.ok) continue;
        if (chance(0.06)) continue; // opened it and left before voting
        const r = await call(`/api/tests/${id}/sessions`, 'POST', { ...fanSession(track, f.mood), fanId }, f.cookie);
        if (r.ok) sessions++;
      }
      for (let i = 0; i < track.anon; i++) { // people who got the link shared, without an account
        const fanId = `link-${id}-${i}`;
        if (!(await call(`/api/tests/${id}/start`, 'POST', { fanId, startedAgoSec: 900 })).ok) continue;
        if ((await call(`/api/tests/${id}/sessions`, 'POST', { ...fanSession(track, gauss() * 0.6), fanId })).ok) sessions++;
      }
    }
    const status = track.noAudio ? 'upload incomplete' : track.expire ? 'expired' : `${sessions} fans`;
    links.push(`  ${(a.name + ' · ' + track.title).padEnd(40)} ${status.padEnd(18)} ${BASE}/d/${id}?key=${adminKey}`);
    console.log(`Preview  ${a.name} · ${track.title}: ${status}`);
  }

  // ---------- concerts ----------
  const reviewShow = async (artistKey, show, means, tagsBy, comments, count) => {
    const a = artists[artistKey];
    const c = await call('/api/concerts', 'POST', { artist: a.name, ...show }, a.cookie);
    if (!c.ok) throw new Error(`${show.venue}: ${c.data.error}`);
    const crowd = shuffle(fans.filter(f => f.follows.includes(artistKey))).slice(0, count);
    for (const f of crowd) {
      const sev = f.mood, songs = {};
      show.setlist.forEach((_, i) => { if (chance(0.85)) songs[i] = { score: clamp(means[i] + sev + gauss()), tags: tagsBy[i].filter(() => chance(0.4)) }; });
      const criteria = { sound: clamp(3.4 + sev + gauss()), energy: clamp(4.4 + sev + gauss() * 0.8), setlist: clamp(3.9 + sev + gauss()), crowd: clamp(4.1 + sev + gauss()) };
      await call(`/api/concerts/${c.data.id}/reviews`, 'POST', { code: c.data.code, fanId: `u-${f.user.id}`, songs, criteria, comment: chance(0.45) ? pick(comments) : '' }, f.cookie);
    }
    links.push(`  ${(a.name + ' · ' + show.venue).padEnd(40)} ${(crowd.length + ' reviews').padEnd(18)} ${BASE}/cd/${c.data.id}?key=${c.data.adminKey}`);
    console.log(`Concert  ${a.name} @ ${show.venue}: ${crowd.length} reviews`);
    return c.data;
  };
  await reviewShow('nora', { venue: 'Hala 7, București', date: 'Sat 5 Dec',
    setlist: ['Lights Out', 'Neon Rain (unreleased)', 'Paper Hearts', 'Midnight Drive', 'Glass Heart (piano)', 'Static', 'Encore: Lights Out (reprise)'] },
  [4.1, 4.6, 3.7, 3.5, 4.2, 3.9, 4.4], [['sing-along'], ['best-moment', 'chills'], [], ['too-long'], ['chills'], ['mosh'], ['sing-along', 'best-moment']],
  ['Cel mai bun concert din an!', 'Neon Rain live 😭', 'Sunetul era cam încet în spate', 'Midnight Drive was a bit long', 'Visuals were insane', 'Can\'t wait for the album'], 70);
  await reviewShow('kairo', { venue: 'Sala Nouă, Cluj', date: 'Fri 27 Nov',
    setlist: ['Intro', 'Fără semnal (unreleased)', 'Cartier', 'Ploaie', 'Bass în piept', 'Final'] },
  [3.2, 4.5, 4.3, 3.4, 4.6, 3.8], [[], ['best-moment', 'mosh'], ['sing-along', 'mosh'], ['bathroom-break'], ['mosh'], []],
  ['Energie maximă', 'Fără semnal live a rupt', 'Microfonul a picat de două ori', 'Ploaie a fost cam lentă', 'Mosh pit 10/10'], 45);
  // upcoming shows with free-ticket offers
  const noraNext = (await call('/api/concerts', 'POST', { artist: 'Nora Vey', venue: 'Club Orbită, București', date: 'Sat 19 Dec',
    setlist: ['Lights Out', 'Neon Rain', 'Glass Heart', 'Static'] }, artists.nora.cookie)).data;
  const kairoNext = (await call('/api/concerts', 'POST', { artist: 'KAIRO', venue: 'Depozitul, Timișoara', date: 'Sat 9 Jan',
    setlist: ['Intro', 'Fără semnal', 'Cartier'] }, artists.kairo.cookie)).data;
  const noraTicket = (await call('/api/rewards', 'POST', { title: 'Free ticket: Nora Vey @ Club Orbită', description: 'For fans who helped pick the single.',
    concertId: noraNext.id, cost: 100, stock: 20 }, artists.nora.cookie)).data;
  const kairoTicket = (await call('/api/rewards', 'POST', { title: 'Ticket + meet & greet: KAIRO @ Depozitul', description: 'Five spots for the fans who listen closest.',
    concertId: kairoNext.id, cost: 150, stock: 5 }, artists.kairo.cookie)).data;

  // ---------- points from earlier weeks + claimed tickets ----------
  // Points earned today come from the sessions and reviews above. The most active fans also get points from
  // earlier days (only works on a local server or with SEED_SHOWCASE=1), and some of them claim the tickets.
  let claimed = 0;
  const regulars = shuffle(fans.filter(f => f.follows.includes('nora') || f.follows.includes('kairo'))).slice(0, 16);
  for (const f of regulars) {
    const p = await call('/api/dev/points', 'POST', { email: f.user.email, points: Math.round(rnd(70, 140)), daysAgo: Math.ceil(rnd(2, 20)), note: 'Earlier reviews' });
    if (!p.ok) break; // production without SEED_SHOWCASE: skip the tickets
    for (const [k, reward] of [['nora', noraTicket], ['kairo', kairoTicket]]) {
      if (!reward || !reward.id || !f.follows.includes(k) || !chance(0.6)) continue;
      if ((await call(`/api/rewards/${reward.id}/claim`, 'POST', {}, f.cookie)).ok) { claimed++; break; }
    }
  }
  console.log(`Rewards  2 offers, ${claimed} tickets claimed`);
  await require('./seed-avatars').main();

  console.log(`\nDone in ${Math.round((Date.now() - t0) / 1000)} s. Dashboards (artist view):`);
  console.log(links.join('\n'));
  console.log(`\nLog in with any of these (password ${PASSWORD}):`);
  console.log(`  artists:   ${ARTISTS.map(a => a.email).join(' · ')}`);
  console.log('  listeners: fan001@demo.hm … fan160@demo.hm, and fan@demo.hm (follows Nora Vey, KAIRO, Mira Solis)');
  console.log('All artists, fans and reviews are simulated.');
}

if (require.main === module) main().catch(e => { console.error('Showcase seed failed. Is the server running?\n', e.message); process.exit(1); });
module.exports = { main };
