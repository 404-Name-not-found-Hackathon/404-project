// Profile photos, shared by every page that shows people (nav, feed, artist profile, studio, dashboard).
// window.HMAvatar
//   html({ name, avatarUrl }, cls)  -> '<span class="avatar ...">' with the photo, or the first letter if there is none
//   choose()                        -> Promise<user | null>: file picker, square crop, shrink to 256 px, upload
//   remove()                        -> Promise<user | null>
(() => {
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const SIZE = 256;

  function html(person, cls = '') {
    const name = (person && person.name) || '?';
    const url = person && person.avatarUrl;
    // only our own /avatars/ paths, so a bad value can never become another kind of URL
    if (url && /^\/avatars\/[\w-]+\.(png|jpg|webp)$/.test(url))
      return `<span class="avatar has-img ${cls}" aria-hidden="true"><img src="${esc(url)}" alt="" loading="lazy" decoding="async"></span>`;
    return `<span class="avatar ${cls}" aria-hidden="true">${esc(name.trim().charAt(0).toUpperCase() || '?')}</span>`;
  }

  function pickFile() {
    return new Promise(resolve => {
      const input = document.createElement('input');
      input.type = 'file'; input.accept = 'image/png,image/jpeg,image/webp,image/*';
      input.onchange = () => resolve(input.files[0] || null);
      input.click();
    });
  }
  function loadImage(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file), img = new Image();
      img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('That file is not an image we can read. Try a JPG or PNG.')); };
      img.src = url;
    });
  }
  // centre square, 256 x 256; WebP where the browser can make it, else JPEG (Safari)
  async function squareBlob(file) {
    const img = await loadImage(file);
    const side = Math.min(img.naturalWidth, img.naturalHeight);
    if (!side) throw new Error('That image is empty.');
    const c = document.createElement('canvas'); c.width = c.height = SIZE;
    const g = c.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, SIZE, SIZE);
    const blob = type => new Promise(r => c.toBlob(r, type, 0.86));
    let b = await blob('image/webp');
    if (!b || b.type !== 'image/webp') b = await blob('image/jpeg');
    return b;
  }

  async function send(method, body) {
    const r = await fetch('/api/me/avatar', { method, credentials: 'same-origin', body,
      headers: body ? { 'Content-Type': body.type } : undefined });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || 'Could not save the photo. Try again.');
    return data.user;
  }
  async function choose() {
    const file = await pickFile();
    if (!file) return null;
    if (file.size > 25 * 1024 * 1024) throw new Error('That photo is very large. Pick one under 25 MB.');
    return send('PUT', await squareBlob(file));
  }
  const remove = () => send('DELETE');

  window.HMAvatar = { html, choose, remove };
})();
