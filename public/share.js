// Dashboard share panel: QR code for the fan link (generated on our server), full-screen QR for the
// projector, and the CSV export of every tap.
(() => {
  const $ = id => document.getElementById(id);
  const testId = location.pathname.split('/').pop();
  const key = new URLSearchParams(location.search).get('key') || '';
  const fan = `${location.origin}/t/${testId}`;
  const qr = `/qr.svg?data=${encodeURIComponent(fan)}`;
  $('fanQr').src = qr; $('qrBig').src = qr;
  $('csv').href = `/api/tests/${testId}/export.csv?key=${encodeURIComponent(key)}`;
  const open = () => { $('qrOverlay').classList.remove('hidden'); if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(() => {}); };
  const close = () => { $('qrOverlay').classList.add('hidden'); if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); };
  $('qrFull').onclick = open;
  $('fanQr').onclick = open;
  $('qrOverlay').onclick = close;
  document.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
})();
