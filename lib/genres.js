// Genres and "who to follow" recommendations.
// Artists pick up to 3 genres on their profile; listeners may pick favourites (up to 5).
// A listener's taste = their favourite genres (weight 2) + the genres of the artists they follow (weight 1 each).
// Recommended = artists they don't follow yet, ranked by how much of that taste they share, then by followers.
// With no taste yet (new listener), or too few matches, the list is topped up with the most followed artists.

const GENRES = [
  { key: 'pop', label: 'Pop' }, { key: 'synth-pop', label: 'Synth-pop' }, { key: 'hip-hop', label: 'Hip-hop' },
  { key: 'trap', label: 'Trap' }, { key: 'rnb', label: 'R&B' }, { key: 'soul', label: 'Soul' },
  { key: 'rock', label: 'Rock' }, { key: 'indie', label: 'Indie' }, { key: 'alternative', label: 'Alternative' },
  { key: 'electronic', label: 'Electronic' }, { key: 'house', label: 'House' }, { key: 'techno', label: 'Techno' },
  { key: 'lo-fi', label: 'Lo-fi' }, { key: 'folk', label: 'Folk' }, { key: 'acoustic', label: 'Acoustic' },
  { key: 'jazz', label: 'Jazz' }, { key: 'metal', label: 'Metal' }, { key: 'latin', label: 'Latin' },
];
const KEYS = GENRES.map(g => g.key);
const MAX = { artist: 3, listener: 5 };

// -> { ok, value } with known keys only, in the fixed order, no duplicates
function parseGenres(x, role) {
  if (!Array.isArray(x) || x.some(k => !KEYS.includes(k))) return { ok: false, error: `genres must be a list from: ${KEYS.join(', ')}` };
  const value = KEYS.filter(k => x.includes(k));
  if (value.length > MAX[role]) return { ok: false, error: `Pick at most ${MAX[role]} genres` };
  return { ok: true, value };
}

// users: db.users; follows: db.follows; me: the listener; followersOf(id) -> number
function recommend({ users, follows, me, followersOf, limit = 6 }) {
  const followed = new Set(follows[me.id] || []);
  const taste = {};
  for (const g of me.genres || []) taste[g] = (taste[g] || 0) + 2;
  for (const id of followed) for (const g of (users[id] && users[id].genres) || []) taste[g] = (taste[g] || 0) + 1;

  const candidates = Object.values(users).filter(u => u.role === 'artist' && u.id !== me.id && !followed.has(u.id))
    .map(a => {
      const shared = (a.genres || []).filter(g => taste[g]).sort((x, y) => taste[y] - taste[x]);
      return { artist: a, shared, score: shared.reduce((s, g) => s + taste[g], 0), followers: followersOf(a.id) };
    });
  const byScore = (x, y) => y.score - x.score || y.followers - x.followers || x.artist.name.localeCompare(y.artist.name);
  const matches = candidates.filter(c => c.score > 0).sort(byScore);
  const popular = candidates.filter(c => c.score === 0).sort(byScore);
  return [...matches, ...popular].slice(0, limit)
    .map(c => ({ artist: c.artist, followers: c.followers, because: c.shared }));
}

module.exports = { GENRES, KEYS, MAX, parseGenres, recommend };
