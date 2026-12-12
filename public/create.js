const $ = id => document.getElementById(id);

function renderVersionInputs() {
  const n = +$('count').value;
  const old = [...document.querySelectorAll('[data-label]')].map(i => i.value);
  $('versions').innerHTML = Array.from({ length: n }, (_, i) => `
    <div class="row">
      <div><label for="vl${i}">Version ${'ABC'[i]} label (only you see it)</label>
        <input id="vl${i}" type="text" data-label value="${old[i] || ['Original mix', 'Shorter intro', 'Alt chorus'][i]}" maxlength="60"></div>
      <div><label for="vf${i}">Audio file</label><input id="vf${i}" type="file" accept="audio/*" data-file required></div>
    </div>`).join('');
}
$('count').addEventListener('change', renderVersionInputs);
renderVersionInputs();

function audioDuration(file) {
  return new Promise(resolve => {
    const a = new Audio(); a.preload = 'metadata';
    a.onloadedmetadata = () => { resolve(isFinite(a.duration) ? a.duration : null); URL.revokeObjectURL(a.src); };
    a.onerror = () => resolve(null);
    a.src = URL.createObjectURL(file);
  });
}

$('create').addEventListener('submit', async e => {
  e.preventDefault();
  const files = [...document.querySelectorAll('[data-file]')].map(i => i.files[0]);
  const labels = [...document.querySelectorAll('[data-label]')].map(i => i.value);
  if (files.some(f => !f)) return ($('msg').textContent = 'Add an audio file for every version.');
  $('go').disabled = true; $('msg').textContent = '';
  try {
    const r = await fetch('/api/tests', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ artist: $('artist').value, title: $('title').value, question: $('question').value,
        versionCount: files.length, labels }) });
    const t = await r.json(); if (!r.ok) throw new Error(t.error);
    for (let i = 0; i < files.length; i++) {
      $('go').textContent = `Uploading ${i + 1}/${files.length}…`;
      const d = await audioDuration(files[i]);
      const up = await fetch(`/api/tests/${t.id}/versions/${i}/audio?key=${t.adminKey}&duration=${d || ''}`,
        { method: 'PUT', headers: { 'Content-Type': files[i].type || 'audio/mpeg' }, body: files[i] });
      if (!up.ok) throw new Error((await up.json()).error);
    }
    const base = location.origin;
    $('fanLink').value = `${base}/t/${t.id}`;
    $('dashLink').value = `${base}/d/${t.id}?key=${t.adminKey}`;
    $('openDash').href = $('dashLink').value;
    $('create').classList.add('hidden'); $('done').classList.remove('hidden');
  } catch (err) {
    $('msg').textContent = err.message || 'Something went wrong';
    $('go').disabled = false; $('go').textContent = 'Create test';
  }
});

document.addEventListener('click', e => {
  const id = e.target.dataset.copy; if (!id) return;
  navigator.clipboard.writeText($(id).value); e.target.textContent = 'Copied';
});
