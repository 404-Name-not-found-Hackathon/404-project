// HypeMap — pre-release attention testing for musicians.
// Zero dependencies: run with `node server.js` (Node 18+).
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { aggregate } = require('./lib/aggregate');
const { producerNotes } = require('./lib/ai');

const PORT = process.env.PORT || 3000;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const PUBLIC_DIR = path.join(__dirname, 'public');
const MAX_AUDIO_BYTES = 30 * 1024 * 1024;

fs.mkdirSync(UPLOAD_DIR, { recursive: true });

// ---------- tiny JSON "database" ----------
let db = { tests: {}, sessions: {} };
if (fs.existsSync(DB_FILE)) db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
function save() {
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db));
  fs.renameSync(tmp, DB_FILE);
}
const newId = (n = 6) => crypto.randomBytes(n).toString('base64url');

// ---------- live updates (Server-Sent Events) for open dashboards ----------
const streams = new Map(); // testId -> Set<res>
function broadcast(testId) {
  for (const res of streams.get(testId) || []) res.write(`event: update\ndata: ${db.sessions[testId].length}\n\n`);
}
const aiCache = new Map(); // testId -> { sessions, result }

// ---------- helpers ----------
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4',
  '.webm': 'audio/webm', '.aac': 'audio/aac', '.flac': 'audio/flac',
};
const AUDIO_EXT = { 'audio/mpeg': '.mp3', 'audio/mp3': '.mp3', 'audio/wav': '.wav', 'audio/x-wav': '.wav',
  'audio/wave': '.wav', 'audio/ogg': '.ogg', 'audio/mp4': '.m4a', 'audio/x-m4a': '.m4a',
  'audio/webm': '.webm', 'audio/aac': '.aac', 'audio/flac': '.flac' };

function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}
function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on('data', c => {
      size += c.length;
      if (size > limit) { reject(Object.assign(new Error('Payload too large'), { status: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
async function readJson(req) {
  const buf = await readBody(req, 1024 * 1024);
  try { return JSON.parse(buf.toString('utf8') || '{}'); }
  catch { throw Object.assign(new Error('Invalid JSON'), { status: 400 }); }
}
function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
// Anonymous fan id: sent by the page (localStorage) and mirrored in a cookie,
// so clearing only one of them doesn't give a second vote.
const FAN_COOKIE = 'hm_fan';
const validFanId = s => typeof s === 'string' && /^[\w-]{8,64}$/.test(s);
function fanCookie(id) {
  return `${FAN_COOKIE}=${id}; Path=/; Max-Age=31536000; SameSite=Lax; HttpOnly`;
}
function csvCell(v) {
  const s = v == null ? '' : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
function requireAdmin(test, url) {
  if (!test || url.searchParams.get('key') !== test.adminKey)
    throw Object.assign(new Error('Not found or wrong key'), { status: 404 });
}
function publicTest(t) {
  return {
    id: t.id, title: t.title, artist: t.artist, question: t.question,
    versions: t.versions.map((v, i) => ({ idx: i, audioUrl: v.file ? `/audio/${v.file}` : null, duration: v.duration })),
  };
}

// Serves a file with HTTP Range support (needed for seeking audio, esp. Safari).
function serveFile(req, res, file) {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404); return res.end('Not found'); }
    const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
    const range = req.headers.range && /bytes=(\d*)-(\d*)/.exec(req.headers.range);
    if (range) {
      let start = range[1] ? parseInt(range[1], 10) : st.size - parseInt(range[2], 10);
      let end = range[1] && range[2] ? parseInt(range[2], 10) : st.size - 1;
      if (isNaN(start) || start < 0) start = 0;
      end = Math.min(end, st.size - 1);
      if (start > end) { res.writeHead(416, { 'Content-Range': `bytes */${st.size}` }); return res.end(); }
      res.writeHead(206, { 'Content-Type': type, 'Accept-Ranges': 'bytes',
        'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Content-Length': end - start + 1 });
      fs.createReadStream(file, { start, end }).pipe(res);
    } else {
      res.writeHead(200, { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Content-Length': st.size });
      fs.createReadStream(file).pipe(res);
    }
  });
}

// ---------- routes ----------
async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;
  let m;

  // Create a test: { title, artist, question?, versionCount (2-3) }
  if (req.method === 'POST' && p === '/api/tests') {
    const b = await readJson(req);
    const title = String(b.title || '').trim().slice(0, 120);
    const artist = String(b.artist || '').trim().slice(0, 120);
    const n = Math.max(2, Math.min(3, parseInt(b.versionCount, 10) || 2));
    if (!title || !artist) return send(res, 400, { error: 'title and artist are required' });
    const test = {
      id: newId(), adminKey: newId(12), title, artist,
      question: String(b.question || 'Which version would you add to your playlist?').slice(0, 200),
      versions: Array.from({ length: n }, (_, i) => ({ label: String((b.labels || [])[i] || `Version ${'ABC'[i]}`).slice(0, 60), file: null, duration: null })),
      createdAt: Date.now(),
    };
    db.tests[test.id] = test; db.sessions[test.id] = []; save();
    return send(res, 201, { id: test.id, adminKey: test.adminKey });
  }

  // Upload audio for one version (raw body, Content-Type audio/*). ?key=ADMIN&duration=SECONDS
  if (req.method === 'PUT' && (m = /^\/api\/tests\/([\w-]+)\/versions\/(\d)\/audio$/.exec(p))) {
    const test = db.tests[m[1]]; requireAdmin(test, url);
    const v = test.versions[+m[2]];
    if (!v) return send(res, 404, { error: 'No such version' });
    const ext = AUDIO_EXT[(req.headers['content-type'] || '').split(';')[0].trim()];
    if (!ext) return send(res, 415, { error: 'Upload an audio file (mp3, wav, m4a, ogg, webm, flac)' });
    const buf = await readBody(req, MAX_AUDIO_BYTES);
    const file = `${test.id}_${m[2]}_${newId(3)}${ext}`;
    fs.writeFileSync(path.join(UPLOAD_DIR, file), buf);
    if (v.file) fs.rm(path.join(UPLOAD_DIR, v.file), () => {});
    v.file = file;
    const d = parseFloat(url.searchParams.get('duration'));
    v.duration = isFinite(d) && d > 0 ? Math.round(d * 10) / 10 : null;
    save();
    return send(res, 200, { ok: true, version: v });
  }

  // Public test info (what fans see — no labels, so the test stays blind)
  if (req.method === 'GET' && (m = /^\/api\/tests\/([\w-]+)$/.exec(p))) {
    const test = db.tests[m[1]];
    if (!test) return send(res, 404, { error: 'Test not found' });
    let fan = parseCookies(req)[FAN_COOKIE];
    if (!validFanId(fan)) { fan = newId(12); res.setHeader('Set-Cookie', fanCookie(fan)); }
    const alreadyVoted = (db.sessions[test.id] || []).some(s => s.fanId === fan);
    return send(res, 200, { ...publicTest(test), alreadyVoted, fans: (db.sessions[test.id] || []).length });
  }

  // Fan submits a listening session
  // { events: [{v, t, type: 'love'|'drop'}], reached: {v: seconds}, favorite: v }
  if (req.method === 'POST' && (m = /^\/api\/tests\/([\w-]+)\/sessions$/.exec(p))) {
    const test = db.tests[m[1]];
    if (!test) return send(res, 404, { error: 'Test not found' });
    const b = await readJson(req);
    // Anti-spam: one session per fan per test. The fan id comes from the page
    // (localStorage) or, if missing, from the cookie set on a previous visit.
    const cookieFan = parseCookies(req)[FAN_COOKIE];
    const fanId = validFanId(b.fanId) ? b.fanId : validFanId(cookieFan) ? cookieFan : null;
    if (!fanId) return send(res, 400, { error: 'Missing fan id. Reload the page and try again.' });
    const ids = [fanId, cookieFan].filter(validFanId);
    if ((db.sessions[test.id] || []).some(s => ids.includes(s.fanId)))
      return send(res, 409, { error: 'You already sent feedback for this track. Thank you!', duplicate: true });
    const nv = test.versions.length;
    const events = (Array.isArray(b.events) ? b.events : []).slice(0, 2000)
      .filter(e => Number.isInteger(e.v) && e.v >= 0 && e.v < nv && isFinite(e.t) && e.t >= 0 && ['love', 'drop'].includes(e.type))
      .map(e => ({ v: e.v, t: Math.round(e.t * 10) / 10, type: e.type }));
    const reached = {};
    for (let i = 0; i < nv; i++) { const r = parseFloat((b.reached || {})[i]); if (isFinite(r) && r >= 0) reached[i] = r; }
    const favorite = Number.isInteger(b.favorite) && b.favorite >= 0 && b.favorite < nv ? b.favorite : null;
    db.sessions[test.id].push({ id: newId(), at: Date.now(), fanId, events, reached, favorite,
      fan: String(b.fan || '').slice(0, 60) });
    save();
    broadcast(test.id);
    res.setHeader('Set-Cookie', fanCookie(fanId));
    return send(res, 201, { ok: true, fanNumber: db.sessions[test.id].length });
  }

  // CSV export of every tap (plus how far each fan got and their vote), for the artist
  if (req.method === 'GET' && (m = /^\/api\/tests\/([\w-]+)\/export\.csv$/.exec(p))) {
    const test = db.tests[m[1]]; requireAdmin(test, url);
    const rows = [['session_id', 'submitted_at', 'version_idx', 'version_label', 'type', 'seconds']];
    const label = v => test.versions[v] ? test.versions[v].label : '';
    for (const s of db.sessions[test.id] || []) {
      const at = new Date(s.at).toISOString();
      for (const e of s.events) rows.push([s.id, at, e.v, label(e.v), e.type, e.t]);
      for (const [v, sec] of Object.entries(s.reached || {}))
        rows.push([s.id, at, +v, label(+v), 'reached', Math.round(sec * 10) / 10]);
      if (s.favorite != null) rows.push([s.id, at, s.favorite, label(s.favorite), 'favorite', '']);
    }
    const name = `hypemap-${test.title.replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase() || test.id}.csv`;
    res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${name}"` });
    return res.end('﻿' + rows.map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n');
  }

  if (req.method === 'GET' && p === '/api/health') return send(res, 200, { ok: true, tests: Object.keys(db.tests).length });

  // Artist dashboard data
  if (req.method === 'GET' && (m = /^\/api\/tests\/([\w-]+)\/results$/.exec(p))) {
    const test = db.tests[m[1]]; requireAdmin(test, url);
    return send(res, 200, { test: { ...publicTest(test), labels: test.versions.map(v => v.label) },
      ...aggregate(test, db.sessions[test.id] || []) });
  }

  // Producer notes written by Claude (cached until new fans arrive). ?refresh=1 forces a new call.
  if (req.method === 'GET' && (m = /^\/api\/tests\/([\w-]+)\/ai$/.exec(p))) {
    const test = db.tests[m[1]]; requireAdmin(test, url);
    const sessions = db.sessions[test.id] || [];
    const cached = aiCache.get(test.id);
    if (cached && cached.sessions === sessions.length && !url.searchParams.get('refresh')) return send(res, 200, cached.result);
    const result = await producerNotes(test, aggregate(test, sessions));
    aiCache.set(test.id, { sessions: sessions.length, result });
    return send(res, 200, result);
  }

  // Live stream: dashboard gets an `update` event whenever a fan submits.
  if (req.method === 'GET' && (m = /^\/api\/tests\/([\w-]+)\/stream$/.exec(p))) {
    const test = db.tests[m[1]]; requireAdmin(test, url);
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    res.write('retry: 3000\n\n');
    if (!streams.has(test.id)) streams.set(test.id, new Set());
    streams.get(test.id).add(res);
    const ping = setInterval(() => res.write(': ping\n\n'), 25000);
    req.on('close', () => { clearInterval(ping); streams.get(test.id).delete(res); });
    return;
  }

  if (req.method === 'GET' && (m = /^\/audio\/([\w.-]+)$/.exec(p))) return serveFile(req, res, path.join(UPLOAD_DIR, m[1]));

  // Pretty routes -> static pages
  if (req.method === 'GET') {
    let rel = p === '/' ? '/index.html' : p;
    if (/^\/t\/[\w-]+$/.test(p)) rel = '/listen.html';
    if (/^\/d\/[\w-]+$/.test(p)) rel = '/dashboard.html';
    const file = path.normalize(path.join(PUBLIC_DIR, rel));
    if (!file.startsWith(PUBLIC_DIR)) { res.writeHead(403); return res.end(); }
    return serveFile(req, res, file);
  }
  send(res, 404, { error: 'Not found' });
}

http.createServer((req, res) => {
  handle(req, res).catch(err => {
    if (!err.status) console.error(err);
    if (!res.headersSent) send(res, err.status || 500, { error: err.status ? err.message : 'Server error' });
  });
}).listen(PORT, () => console.log(`HypeMap running on http://localhost:${PORT}`));
