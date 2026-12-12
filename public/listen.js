const $ = id => document.getElementById(id);
const testId = location.pathname.split('/').pop();
const audio = $('audio');
const fmt = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

let test, order = [], step = 0, favorite = null;
const events = [], reached = {};
const lastTap = { love: 0, drop: 0 };

// Anonymous fan id (anti-spam: the server accepts one session per fan per test)
function getFanId() {
  try {
    let id = localStorage.getItem('hm_fan');
    if (!id || !/^[\w-]{8,64}$/.test(id)) {
      id = (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36));
      localStorage.setItem('hm_fan', id);
    }
    return id;
  } catch { return null; } // storage blocked: the server falls back to its cookie
}
const fanId = getFanId();
const doneKey = `hm_done_${testId}`;
function showAlreadyDone() {
  ['intro', 'player', 'vote'].forEach(s => $(s).classList.add('hidden'));
  $('thanks').classList.remove('hidden');
  $('thanks').querySelector('.lead').textContent = 'You already sent feedback for this track. Thanks for helping the artist!';
}

fetch(`/api/tests/${testId}`).then(r => r.json()).then(t => {
  if (t.error) return ($('hTitle').textContent = 'This test does not exist.');
  test = t;
  let done = t.alreadyVoted;
  try { done = done || localStorage.getItem(doneKey) === '1'; } catch {}
  if (done) return showAlreadyDone();
  $('hTitle').textContent = `${t.artist} needs your ears`;
  $('hSub').textContent = `“${t.title}”: unreleased. Help pick the final version.`;
  $('nCount').textContent = t.versions.length;
  // blind + random order so position doesn't bias results
  order = t.versions.map(v => v.idx).sort(() => Math.random() - 0.5);
});

$('start').onclick = () => { $('intro').classList.add('hidden'); $('player').classList.remove('hidden'); load(0); };

function load(i) {
  step = i;
  const v = test.versions[order[i]];
  $('step').textContent = `Track ${i + 1} of ${order.length}`;
  $('trackName').textContent = `Version ${i + 1}`;
  $('marks').innerHTML = ''; $('bar').style.width = '0';
  $('next').textContent = i === order.length - 1 ? 'Finish ✓' : 'Next track ⏭';
  reached[order[i]] = 0;
  audio.src = v.audioUrl; audio.currentTime = 0;
  audio.play().catch(() => {}); $('pause').textContent = 'Pause';
}

audio.ontimeupdate = () => {
  const v = order[step], d = audio.duration || test.versions[v].duration || 1;
  reached[v] = Math.max(reached[v] || 0, audio.currentTime);
  $('bar').style.width = `${100 * audio.currentTime / d}%`;
  $('time').textContent = fmt(audio.currentTime);
  $('dur').textContent = isFinite(audio.duration) ? fmt(audio.duration) : '–';
};
audio.onended = () => { reached[order[step]] = audio.duration; next(); };

function tap(type) {
  if (audio.paused || $('player').classList.contains('hidden')) return;
  const now = Date.now();
  if (now - lastTap[type] < 600) return; // one tap per 0.6s, so mashing doesn't skew data
  lastTap[type] = now;
  const t = audio.currentTime, d = audio.duration || 1;
  events.push({ v: order[step], t, type });
  const m = document.createElement('i');
  m.style.left = `${100 * t / d}%`; m.style.background = `var(--${type})`;
  $('marks').appendChild(m);
  const b = $(type); b.classList.add('pulse'); setTimeout(() => b.classList.remove('pulse'), 120);
  if (navigator.vibrate) navigator.vibrate(15);
}

function next() {
  audio.pause();
  if (step < order.length - 1) return load(step + 1);
  $('player').classList.add('hidden'); $('vote').classList.remove('hidden');
  $('question').textContent = test.question;
  $('choices').innerHTML = order.map((v, i) => `<button data-v="${v}">Version ${i + 1}</button>`).join('');
}

$('love').onclick = () => tap('love');
$('drop').onclick = () => tap('drop');
$('next').onclick = next;
$('pause').onclick = () => { if (audio.paused) { audio.play(); $('pause').textContent = 'Pause'; } else { audio.pause(); $('pause').textContent = 'Resume'; } };
document.addEventListener('keydown', e => {
  if (e.key === 'ArrowUp') { e.preventDefault(); tap('love'); }
  if (e.key === 'ArrowDown') { e.preventDefault(); tap('drop'); }
  if (e.key === 'ArrowRight' && !$('player').classList.contains('hidden')) next();
});

$('choices').onclick = e => {
  const b = e.target.closest('button'); if (!b) return;
  favorite = +b.dataset.v;
  [...$('choices').children].forEach(c => c.classList.toggle('sel', c === b));
  $('submit').disabled = false;
};

$('submit').onclick = async () => {
  $('submit').disabled = true;
  const r = await fetch(`/api/tests/${testId}/sessions`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ events, reached, favorite, fanId }) });
  if (r.status === 409) { try { localStorage.setItem(doneKey, '1'); } catch {} return showAlreadyDone(); }
  if (!r.ok) { $('msg').textContent = 'Could not send. Try again.'; $('submit').disabled = false; return; }
  try { localStorage.setItem(doneKey, '1'); } catch {}
  $('vote').classList.add('hidden'); $('thanks').classList.remove('hidden');
};
