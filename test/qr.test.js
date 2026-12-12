const test = require('node:test');
const assert = require('node:assert');
const { qrMatrix, qrSvg } = require('../lib/qr');

const finderAt = (m, x0, y0) => {
  for (let dy = 0; dy < 7; dy++) for (let dx = 0; dx < 7; dx++) {
    const d = Math.max(Math.abs(dx - 3), Math.abs(dy - 3));
    if (m[y0 + dy][x0 + dx] !== (d !== 2)) return false;
  }
  return true;
};

test('picks the smallest version that fits and draws the finder patterns', () => {
  for (const [text, size] of [['HELLO', 21], ['https://404-project-production.up.railway.app/t/EwNVLk__', 33], ['y'.repeat(300), 69]]) {
    const m = qrMatrix(text);
    assert.strictEqual(m.length, size);
    const n = m.length;
    assert.ok(finderAt(m, 0, 0) && finderAt(m, n - 7, 0) && finderAt(m, 0, n - 7));
    assert.strictEqual(m[n - 8][8], true, 'dark module');
    for (let i = 8; i < n - 8; i++) assert.strictEqual(m[6][i], i % 2 === 0, 'timing pattern');
  }
});

test('rejects text that does not fit and makes a valid SVG', () => {
  assert.throws(() => qrMatrix('z'.repeat(500)), /too long/);
  const svg = qrSvg('hi');
  assert.match(svg, /^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" viewBox="0 0 29 29"/);
});
