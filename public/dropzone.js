// Upload picker: turns every <input type="file"> into a "Choose file" button that opens a screen with a drop area
// and a Browse button, shows the chosen file (name, size, length, a quick listen) and fills the real input,
// so the page's own code keeps reading input.files and its 'change' event. Drop several audio files at once and
// they fill the next empty file inputs of the same form (Version A, B, C). No libraries.
(() => {
  if (window.HMDropzone) return;
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const size = b => (b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
  const fmt = s => (isFinite(s) ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}` : '');
  const AUDIO_EXT = /\.(mp3|wav|m4a|aac|ogg|oga|webm|flac)$/i;
  const touch = matchMedia('(pointer: coarse)').matches;

  function accepts(input, file) {
    const acc = (input.accept || '').trim();
    if (!acc) return true;
    return acc.split(',').some(a => {
      a = a.trim();
      if (a.endsWith('/*')) return file.type.startsWith(a.slice(0, -1)) || (a === 'audio/*' && AUDIO_EXT.test(file.name));
      if (a.startsWith('.')) return file.name.toLowerCase().endsWith(a.toLowerCase());
      return file.type === a;
    });
  }
  function setFile(input, file) {
    const dt = new DataTransfer(); dt.items.add(file);
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }
  const nameOf = input => {
    const l = input.id && document.querySelector(`label[for="${CSS.escape(input.id)}"]`);
    const row = input.closest('.version, .vrow, div, label');
    const vl = row && row.parentElement && row.parentElement.querySelector('input[type=text]');
    return (vl && vl.value) || (l && l.textContent.trim()) || 'your file';
  };

  // ---------- the button that replaces the bare input ----------
  function enhance(input) {
    if (input.dataset.dz) return;
    input.dataset.dz = '1';
    input.classList.add('dz-native');
    const btn = document.createElement('button');
    btn.type = 'button'; btn.className = 'dz-pick ghost';
    btn.innerHTML = `<span class="dz-ic" aria-hidden="true">🎵</span><span class="dz-txt"><b>Choose file</b><small>${touch ? 'Tap to pick audio from your phone' : 'or drop it here'}</small></span>`;
    input.insertAdjacentElement('afterend', btn);
    const refresh = () => {
      const f = input.files && input.files[0];
      btn.classList.toggle('has', !!f);
      btn.querySelector('.dz-txt').innerHTML = f ? `<b>${esc(f.name)}</b><small>${size(f.size)} · tap to change</small>`
        : `<b>Choose file</b><small>${touch ? 'Tap to pick audio from your phone' : 'or drop it here'}</small>`;
      btn.querySelector('.dz-ic').textContent = f ? '✅' : '🎵';
    };
    input.addEventListener('change', refresh);
    btn.addEventListener('click', () => open(input));
    // desktop: drop straight on the button too
    btn.addEventListener('dragover', e => { e.preventDefault(); btn.classList.add('over'); });
    btn.addEventListener('dragleave', () => btn.classList.remove('over'));
    btn.addEventListener('drop', e => { e.preventDefault(); btn.classList.remove('over'); place(input, [...e.dataTransfer.files], true); });
    if (input.required) { input.addEventListener('invalid', () => { btn.classList.add('need'); setTimeout(() => btn.classList.remove('need'), 1200); }); }
    refresh();
  }

  // the file goes to this input; extra files fill the next empty file inputs of the same form
  function place(input, files, quick) {
    const ok = files.filter(f => accepts(input, f));
    if (!ok.length) { if (files.length) note('That is not an audio file. Try mp3, wav, m4a, ogg or flac.'); return []; }
    const scope = input.form || input.closest('form, .panel, section') || document;
    const all = [...scope.querySelectorAll('input[type=file]')];
    const targets = [input, ...all.slice(all.indexOf(input) + 1).filter(x => !(x.files && x.files.length))];
    const used = [];
    ok.slice(0, targets.length).forEach((f, i) => { setFile(targets[i], f); used.push([targets[i], f]); });
    if (quick && used.length > 1) note(`${used.length} files placed: ${used.map(([t]) => nameOf(t)).join(', ')}`);
    return used;
  }

  // ---------- the upload screen ----------
  let modal, current, audioUrl;
  function build() {
    modal = document.createElement('div');
    modal.className = 'dz-modal hidden';
    modal.setAttribute('role', 'dialog'); modal.setAttribute('aria-modal', 'true'); modal.setAttribute('aria-labelledby', 'dzTitle');
    modal.innerHTML = `
      <div class="dz-sheet">
        <div class="dz-head"><h2 id="dzTitle">Upload audio</h2><button type="button" class="ghost dz-x" aria-label="Close">✕</button></div>
        <div class="dz-area" tabindex="0">
          <div class="dz-wave" aria-hidden="true">${'<i></i>'.repeat(9)}</div>
          <p class="dz-big">${touch ? 'Pick a file from your phone' : 'Drag &amp; drop your audio here'}</p>
          <p class="dz-or">${touch ? '' : 'or'}</p>
          <button type="button" class="dz-browse">Browse files</button>
          <p class="dz-hint">mp3, wav, m4a, ogg, flac · up to 30 MB${touch ? '' : ' · drop several to fill every version'}</p>
        </div>
        <div class="dz-file hidden">
          <div class="dz-fi" aria-hidden="true">🎵</div>
          <div class="dz-meta"><b class="dz-name"></b><small class="dz-info"></small></div>
          <button type="button" class="ghost dz-play" aria-label="Listen">▶</button>
          <button type="button" class="ghost dz-rm" aria-label="Remove">✕</button>
        </div>
        <p class="dz-msg" role="status"></p>
        <div class="dz-foot"><button type="button" class="ghost dz-cancel">Cancel</button><button type="button" class="dz-ok" disabled>Use this file</button></div>
        <input type="file" class="dz-hidden" multiple tabindex="-1" aria-hidden="true">
        <audio class="dz-audio" preload="metadata"></audio>
      </div>`;
    document.body.appendChild(modal);
    const $ = s => modal.querySelector(s), area = $('.dz-area'), picker = $('.dz-hidden'), audio = $('.dz-audio');
    let chosen = [];
    const close = () => { modal.classList.add('hidden'); audio.pause(); if (audioUrl) URL.revokeObjectURL(audioUrl); audioUrl = null; document.body.classList.remove('dz-lock'); if (current) current.nextElementSibling && current.nextElementSibling.focus(); };
    const show = files => {
      chosen = files.filter(f => accepts(current, f));
      $('.dz-msg').textContent = files.length && !chosen.length ? 'That is not an audio file. Try mp3, wav, m4a, ogg or flac.' : '';
      const f = chosen[0];
      $('.dz-file').classList.toggle('hidden', !f); area.classList.toggle('small', !!f);
      $('.dz-ok').disabled = !f;
      if (!f) return;
      $('.dz-name').textContent = chosen.length > 1 ? `${chosen.length} files` : f.name;
      $('.dz-info').textContent = chosen.length > 1 ? chosen.map(x => x.name).join(' · ') : size(f.size);
      $('.dz-ok').textContent = chosen.length > 1 ? `Use ${chosen.length} files` : 'Use this file';
      if (audioUrl) URL.revokeObjectURL(audioUrl);
      audioUrl = URL.createObjectURL(f); audio.src = audioUrl; $('.dz-play').textContent = '▶';
      audio.onloadedmetadata = () => { if (chosen.length === 1) $('.dz-info').textContent = `${size(f.size)} · ${fmt(audio.duration)}`; };
    };
    modal.reset = () => { chosen = []; picker.value = ''; show([]); };
    $('.dz-x').onclick = close; $('.dz-cancel').onclick = close;
    modal.addEventListener('click', e => { if (e.target === modal) close(); });
    modal.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
    $('.dz-browse').onclick = () => picker.click();
    area.addEventListener('click', e => { if (e.target === area || e.target.closest('.dz-big, .dz-wave')) picker.click(); });
    area.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); picker.click(); } });
    picker.onchange = () => show([...picker.files]);
    ['dragenter', 'dragover'].forEach(t => area.addEventListener(t, e => { e.preventDefault(); area.classList.add('over'); }));
    ['dragleave', 'drop'].forEach(t => area.addEventListener(t, () => area.classList.remove('over')));
    area.addEventListener('drop', e => { e.preventDefault(); show([...e.dataTransfer.files]); });
    $('.dz-play').onclick = () => { if (audio.paused) { audio.play(); $('.dz-play').textContent = '❚❚'; } else { audio.pause(); $('.dz-play').textContent = '▶'; } };
    audio.onended = () => { $('.dz-play').textContent = '▶'; };
    $('.dz-rm').onclick = () => modal.reset();
    $('.dz-ok').onclick = () => { const used = place(current, chosen); close(); if (used.length > 1) note(`${used.length} files placed: ${used.map(([t]) => nameOf(t)).join(', ')}`); };
    // a file dropped anywhere on the page while the screen is open lands in it
    modal.addEventListener('dragover', e => e.preventDefault());
    modal.addEventListener('drop', e => { e.preventDefault(); show([...e.dataTransfer.files]); });
  }
  function open(input) {
    if (!modal) build();
    current = input;
    modal.querySelector('.dz-hidden').accept = input.accept || '';
    modal.querySelector('#dzTitle').textContent = `Upload ${nameOf(input) === 'your file' ? 'audio' : `“${nameOf(input)}”`}`.replace('“Audio file”', 'audio');
    modal.reset();
    modal.classList.remove('hidden'); document.body.classList.add('dz-lock');
    modal.querySelector(touch ? '.dz-browse' : '.dz-area').focus();
  }
  function note(msg) {
    let t = document.querySelector('.dz-toast');
    if (!t) { t = document.createElement('div'); t.className = 'dz-toast'; t.setAttribute('role', 'status'); document.body.appendChild(t); }
    t.textContent = msg; t.classList.add('show'); clearTimeout(note.t); note.t = setTimeout(() => t.classList.remove('show'), 2800);
  }

  // enhance what's there now and what the page adds later (version rows are created by script)
  const scan = root => (root.querySelectorAll ? root.querySelectorAll('input[type=file]:not(.dz-hidden)') : []).forEach(enhance);
  const start = () => { scan(document); new MutationObserver(ms => ms.forEach(m => m.addedNodes.forEach(n => { if (n.nodeType === 1) { if (n.matches('input[type=file]:not(.dz-hidden)')) enhance(n); scan(n); } }))).observe(document.body, { childList: true, subtree: true }); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
  window.HMDropzone = { enhance, open };
})();
