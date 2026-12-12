// Statistics behind HypeMap: confidence intervals, rater normalisation, Bayesian ranking,
// significance tests and a tiny sentiment lexicon. Pure functions, no dependencies.

const sum = a => a.reduce((x, y) => x + y, 0);
const mean = a => (a.length ? sum(a) / a.length : NaN);
function sd(a) { // sample standard deviation
  if (a.length < 2) return 0;
  const m = mean(a);
  return Math.sqrt(sum(a.map(x => (x - m) ** 2)) / (a.length - 1));
}
const round = (x, d = 2) => (isFinite(x) ? Math.round(x * 10 ** d) / 10 ** d : null);

// ---------- special functions (Numerical Recipes style) ----------
function gammaln(x) {
  const c = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
  let y = x, tmp = x + 5.5; tmp -= (x + 0.5) * Math.log(tmp);
  let ser = 1.000000000190015;
  for (const ci of c) ser += ci / ++y;
  return -tmp + Math.log(2.5066282746310005 * ser / x);
}
function betacf(a, b, x) {
  const MAXIT = 200, EPS = 3e-14, FPMIN = 1e-300;
  let qab = a + b, qap = a + 1, qam = a - 1, c = 1, d = 1 - qab * x / qap;
  if (Math.abs(d) < FPMIN) d = FPMIN; d = 1 / d; let h = d;
  for (let m = 1; m <= MAXIT; m++) {
    const m2 = 2 * m;
    let aa = m * (b - m) * x / ((qam + m2) * (a + m2));
    d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN; c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN; d = 1 / d; h *= d * c;
    aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2));
    d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN; c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN; d = 1 / d;
    const del = d * c; h *= del; if (Math.abs(del - 1) < EPS) break;
  }
  return h;
}
function ibeta(x, a, b) { // regularized incomplete beta I_x(a, b)
  if (x <= 0) return 0; if (x >= 1) return 1;
  const bt = Math.exp(gammaln(a + b) - gammaln(a) - gammaln(b) + a * Math.log(x) + b * Math.log(1 - x));
  return x < (a + 1) / (a + b + 2) ? bt * betacf(a, b, x) / a : 1 - bt * betacf(b, a, 1 - x) / b;
}
function gammainc(a, x) { // regularized lower incomplete gamma P(a, x)
  if (x <= 0) return 0;
  if (x < a + 1) {
    let ap = a, s = 1 / a, del = s;
    for (let n = 0; n < 500; n++) { ap++; del *= x / ap; s += del; if (Math.abs(del) < Math.abs(s) * 3e-14) break; }
    return s * Math.exp(-x + a * Math.log(x) - gammaln(a));
  }
  let b = x + 1 - a, c = 1e300, d = 1 / b, h = d;
  for (let i = 1; i < 500; i++) {
    const an = -i * (i - a); b += 2;
    d = an * d + b; if (Math.abs(d) < 1e-300) d = 1e-300; c = b + an / c; if (Math.abs(c) < 1e-300) c = 1e-300;
    d = 1 / d; const del = d * c; h *= del; if (Math.abs(del - 1) < 3e-14) break;
  }
  return 1 - Math.exp(-x + a * Math.log(x) - gammaln(a)) * h;
}

// P(|T| > |t|) for Student's t with df degrees of freedom
const tTwoSided = (t, df) => ibeta(df / (df + t * t), df / 2, 0.5);
// Upper quantile t_{df, 1-alpha/2} by bisection on the two-sided p-value
function tCrit(df, alpha = 0.05) {
  if (!(df > 0)) return NaN;
  let lo = 0, hi = 1000;
  for (let i = 0; i < 100; i++) { const mid = (lo + hi) / 2; if (tTwoSided(mid, df) > alpha) lo = mid; else hi = mid; }
  return (lo + hi) / 2;
}
const chiSqSurvival = (x, k) => 1 - gammainc(k / 2, x / 2);

// ---------- estimators ----------
// x̄ ± t_{n-1} · s/√n
function meanCI(xs, alpha = 0.05) {
  const n = xs.length, m = mean(xs);
  if (n === 0) return { n, mean: null, low: null, high: null, half: null, sd: null };
  if (n === 1) return { n, mean: m, low: null, high: null, half: null, sd: 0 };
  const s = sd(xs), half = tCrit(n - 1, alpha) * s / Math.sqrt(n);
  return { n, mean: m, sd: s, half, low: m - half, high: m + half };
}
// (C·m + Σx) / (C + n): shrinks small samples towards the global mean m
const bayesAvg = (xs, m, C = 5) => (C * m + sum(xs)) / (C + xs.length);

// Welch's t-test for two independent samples (unequal variances)
function welch(a, b) {
  if (a.length < 2 || b.length < 2) return null;
  const va = sd(a) ** 2 / a.length, vb = sd(b) ** 2 / b.length, se = Math.sqrt(va + vb);
  const diff = mean(a) - mean(b);
  if (se === 0) return { t: diff === 0 ? 0 : Infinity, df: a.length + b.length - 2, p: diff === 0 ? 1 : 0, diff };
  const t = diff / se, df = (va + vb) ** 2 / (va ** 2 / (a.length - 1) + vb ** 2 / (b.length - 1));
  return { t, df, p: tTwoSided(t, df), diff };
}

// Chi-square goodness of fit against equal shares (are votes really different, or noise?)
function chiSquareUniform(counts) {
  const n = sum(counts), k = counts.length;
  if (n === 0 || k < 2) return null;
  const e = n / k, x2 = sum(counts.map(o => (o - e) ** 2 / e));
  return { x2, df: k - 1, p: chiSqSurvival(x2, k - 1), n };
}
// Wilson score interval for a proportion (vote share)
function wilson(k, n, z = 1.96) {
  if (!n) return { p: null, low: null, high: null };
  const p = k / n, d = 1 + z * z / n, c = p + z * z / (2 * n), h = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n));
  return { p, low: (c - h) / d, high: (c + h) / d };
}

// Rater normalisation: z = (x − μ_u) / σ_u per fan, mapped back onto the global scale.
// A 4 from someone who always gives 2 counts more than a 4 from someone who always gives 5.
function normalizeRaters(rows) { // rows: [{rater, value, ...}]
  const by = new Map();
  for (const r of rows) { if (!by.has(r.rater)) by.set(r.rater, []); by.get(r.rater).push(r.value); }
  const all = rows.map(r => r.value), gm = mean(all), gs = sd(all) || 1;
  return rows.map(r => {
    const xs = by.get(r.rater), mu = mean(xs), s = sd(xs);
    // a fan with one rating, or all-equal ratings, carries no severity information: keep their raw score
    const z = xs.length > 1 && s > 0 ? (r.value - mu) / s : (r.value - gm) / gs;
    return { ...r, z, adjusted: Math.min(5, Math.max(1, gm + z * gs)) };
  });
}

// ---------- sentiment ----------
const POS = ['love', 'loved', 'awesome', 'favorite', 'favourite', 'fire', 'hook', 'banger', 'catchy', 'beautiful', 'amazing', 'great', 'best', 'goat', 'insane', 'vibe', 'chills', 'drop', 'perfect', 'nice', 'good', 'wow', 'smooth', 'clean',
  'super', 'tare', 'frumos', 'genial', 'bomba', 'bun', 'misto', 'mișto', 'top', 'superb', '🔥', '❤️', '😍', '🤯'];
const NEG = ['boring', 'long', 'skip', 'slow', 'weak', 'bad', 'meh', 'repetitive', 'messy', 'loud', 'quiet', 'off', 'cringe', 'annoying', 'too', 'lost', 'muddy', 'flat',
  'plictisitor', 'lung', 'lent', 'slab', 'prost', 'enervant', '💤', '😴', '👎'];
const NEG_TAGS = new Set(['too-long', 'boring', 'muddy-mix', 'off-key', 'repetitive']);
const POS_TAGS = new Set(['hook', 'beat-drop', 'vocals', 'lyrics', 'chills', 'vibe']);
function sentiment(text = '', tag = null) {
  let s = 0;
  const words = String(text).toLowerCase().split(/[^\p{L}\p{N}\p{Extended_Pictographic}']+/u).filter(Boolean);
  for (let i = 0; i < words.length; i++) {
    const NEGATORS = ['not', 'no', 'nu', "isn't", "don't", 'never', 'prea'], w = words[i];
    const neg = [words[i - 1], words[i - 2]].some(x => NEGATORS.includes(x)) && !(w === 'lung' && words[i - 1] === 'prea');
    if (POS.includes(w)) s += neg ? -1 : 1;
    if (NEG.includes(w)) s += neg ? 1 : -1;
  }
  for (const ch of String(text)) { if (POS.includes(ch)) s++; if (NEG.includes(ch)) s--; }
  if (tag && POS_TAGS.has(tag)) s += 1.5;
  if (tag && NEG_TAGS.has(tag)) s -= 1.5;
  return s > 0.4 ? 'positive' : s < -0.4 ? 'negative' : 'neutral';
}

// Friedman test: do fans rank the k versions differently, or could the order be chance?
// rankings: arrays of version indexes, best first, each a permutation of 0..k-1
function friedman(rankings, k) {
  const N = rankings.length;
  if (N < 2 || k < 2) return null;
  const R = new Array(k).fill(0);
  for (const r of rankings) r.forEach((v, place) => { R[v] += place + 1; });
  const x2 = 12 / (N * k * (k + 1)) * R.reduce((a, x) => a + x * x, 0) - 3 * N * (k + 1);
  return { x2, df: k - 1, p: chiSqSurvival(Math.max(0, x2), k - 1), n: N, rankSums: R };
}

module.exports = { friedman, mean, sd, round, meanCI, bayesAvg, welch, chiSquareUniform, wilson, normalizeRaters, sentiment,
  tCrit, tTwoSided, chiSqSurvival, ibeta, gammainc };
