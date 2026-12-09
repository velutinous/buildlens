// Statistics for benchmark samples. Build timings are skewed and contain
// outliers, so BuildLens reports medians, median-based dispersion, a
// bootstrap confidence interval for the change in median, and a
// permutation test. All randomness is seeded so reports are reproducible.

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function quantile(sorted, q) {
  if (!sorted.length) return NaN;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

export function median(xs) {
  return quantile([...xs].sort((a, b) => a - b), 0.5);
}

export function summarize(xs) {
  const v = xs.filter((x) => typeof x === 'number' && Number.isFinite(x));
  const n = v.length;
  if (!n) return { n: 0 };
  const s = [...v].sort((a, b) => a - b);
  const mean = v.reduce((a, b) => a + b, 0) / n;
  const sd = n > 1 ? Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1)) : 0;
  const med = quantile(s, 0.5);
  const mad = quantile(
    v.map((x) => Math.abs(x - med)).sort((a, b) => a - b),
    0.5,
  );
  return {
    n,
    mean,
    median: med,
    sd,
    cv: mean ? sd / mean : 0,
    mad,
    // robust CV: 1.4826*MAD estimates sd for normal data
    rcv: med ? (1.4826 * mad) / med : 0,
    min: s[0],
    max: s[n - 1],
    q1: quantile(s, 0.25),
    q3: quantile(s, 0.75),
    values: v,
  };
}

function nCr(n, k) {
  if (k < 0 || k > n) return 0;
  k = Math.min(k, n - k);
  let r = 1;
  for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i;
  return Math.round(r);
}

function* combinations(n, k) {
  const idx = Array.from({ length: k }, (_, i) => i);
  for (;;) {
    yield idx;
    let i = k - 1;
    while (i >= 0 && idx[i] === n - k + i) i--;
    if (i < 0) return;
    idx[i]++;
    for (let j = i + 1; j < k; j++) idx[j] = idx[j - 1] + 1;
  }
}

/** Ranks with ties given their average rank (1-based). */
export function ranks(values) {
  const idx = values.map((v, i) => [v, i]).sort((a, b) => a[0] - b[0]);
  const r = new Array(values.length);
  for (let i = 0; i < idx.length; ) {
    let j = i;
    while (j + 1 < idx.length && idx[j + 1][0] === idx[i][0]) j++;
    const avg = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) r[idx[k][1]] = avg;
    i = j + 1;
  }
  return r;
}

/**
 * Two-sided Mann-Whitney U test computed by permutation: exact when the
 * number of relabellings is small, Monte Carlo (seeded) otherwise. Rank
 * based, so one slow outlier build cannot dominate it.
 */
export function permutationTest(a, b, { seed = 1, iterations = 20000, exactLimit = 50000 } = {}) {
  const all = [...a, ...b];
  const n = all.length;
  const k = a.length;
  const r = ranks(all);
  const expected = (k * (n + 1)) / 2;
  let obsSum = 0;
  for (let i = 0; i < k; i++) obsSum += r[i];
  const observed = Math.abs(obsSum - expected);
  const eps = 1e-9;
  const total = nCr(n, k);
  let extreme = 0;
  let count = 0;
  if (total <= exactLimit) {
    for (const comb of combinations(n, k)) {
      let sum = 0;
      for (const i of comb) sum += r[i];
      if (Math.abs(sum - expected) >= observed - eps) extreme++;
      count++;
    }
    return { p: extreme / count, exact: true, permutations: count, test: 'mann-whitney-u' };
  }
  const rnd = mulberry32(seed);
  const idx = all.map((_, i) => i);
  for (let it = 0; it < iterations; it++) {
    for (let i = n - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      [idx[i], idx[j]] = [idx[j], idx[i]];
    }
    let sum = 0;
    for (let i = 0; i < k; i++) sum += r[idx[i]];
    if (Math.abs(sum - expected) >= observed - eps) extreme++;
    count++;
  }
  // add-one correction keeps a Monte Carlo p-value from being exactly 0
  return { p: (extreme + 1) / (count + 1), exact: false, permutations: count, test: 'mann-whitney-u' };
}

/** Percentile bootstrap CI for median(b) - median(a). */
export function bootstrapMedianDiff(a, b, { seed = 7, iterations = 4000, level = 0.95 } = {}) {
  const rnd = mulberry32(seed);
  const pick = (xs) => {
    const out = new Array(xs.length);
    for (let i = 0; i < xs.length; i++) out[i] = xs[Math.floor(rnd() * xs.length)];
    return out;
  };
  const diffs = new Array(iterations);
  for (let i = 0; i < iterations; i++) diffs[i] = median(pick(b)) - median(pick(a));
  diffs.sort((x, y) => x - y);
  const alpha = (1 - level) / 2;
  return { low: quantile(diffs, alpha), high: quantile(diffs, 1 - alpha), level };
}

export const DEFAULT_THRESHOLDS = Object.freeze({
  // A change must clear BOTH to be called material.
  minAbsMs: 50,
  minRelPct: 3,
  alpha: 0.05,
  minSamples: 3,
  // Above this robust CV the environment is flagged as noisy.
  noisyRcv: 0.1,
});

/**
 * Compare two sample sets for one metric and decide what can honestly be
 * said. Verdicts: regression | improvement | no-material-change |
 * inconclusive | insufficient-data.
 */
export function compareMetric(a, b, thresholds = DEFAULT_THRESHOLDS, { seed = 1 } = {}) {
  const t = { ...DEFAULT_THRESHOLDS, ...thresholds };
  const sa = summarize(a);
  const sb = summarize(b);
  const out = { base: strip(sa), head: strip(sb), notes: [] };
  if (sa.n < t.minSamples || sb.n < t.minSamples) {
    out.verdict = 'insufficient-data';
    out.notes.push(`Need at least ${t.minSamples} successful samples per side (have ${sa.n} and ${sb.n}).`);
    if (sa.n && sb.n) {
      out.delta = sb.median - sa.median;
      out.relPct = sa.median ? (out.delta / sa.median) * 100 : null;
    }
    return out;
  }
  const delta = sb.median - sa.median;
  // relative change is undefined when the baseline is zero (e.g. a stage
  // that did not run before); materiality then rests on the absolute change
  const relPct = sa.median ? (delta / sa.median) * 100 : delta === 0 ? 0 : null;
  const ci = bootstrapMedianDiff(sa.values, sb.values, { seed: seed * 31 + 7 });
  const perm = permutationTest(sa.values, sb.values, { seed });
  const materialBound = Math.max(t.minAbsMs, (t.minRelPct / 100) * sa.median);
  const material = Math.abs(delta) >= t.minAbsMs && (relPct === null || Math.abs(relPct) >= t.minRelPct);
  const ciExcludesZero = ci.low > 0 || ci.high < 0;
  const significant = perm.p < t.alpha && ciExcludesZero;
  Object.assign(out, { delta, relPct, ci, p: perm.p, exactP: perm.exact, materialBoundMs: materialBound });
  if (Math.max(sa.rcv, sb.rcv) > t.noisyRcv) {
    out.notes.push(`High variability (robust CV ${(Math.max(sa.rcv, sb.rcv) * 100).toFixed(1)}%); small changes cannot be resolved.`);
  }
  const minP = 2 / nCr(sa.n + sb.n, sa.n);
  if (minP >= t.alpha) {
    out.notes.push(`With ${sa.n}+${sb.n} samples the smallest attainable p-value is ${minP.toFixed(3)}, which cannot reach alpha=${t.alpha}; add runs.`);
  }
  if (material && significant) {
    out.verdict = delta > 0 ? 'regression' : 'improvement';
  } else if (ci.low > -materialBound && ci.high < materialBound) {
    out.verdict = 'no-material-change';
    out.notes.push(`The 95% interval for the change [${fmt(ci.low)}, ${fmt(ci.high)}] lies within ±${fmt(materialBound)}, the configured materiality bound.`);
  } else {
    out.verdict = 'inconclusive';
    if (!significant) out.notes.push(`The change is not statistically distinguishable from noise (p=${perm.p.toFixed(3)}, 95% interval [${fmt(ci.low)}, ${fmt(ci.high)}]).`);
    else out.notes.push(`The change is statistically detectable but smaller than the threshold (${t.minAbsMs} ms and ${t.minRelPct}%).`);
  }
  return out;
}

function strip(s) {
  if (!s.n) return s;
  const { values, ...rest } = s;
  return { ...rest, values };
}

function fmt(ms) {
  return `${ms >= 0 ? '+' : ''}${Math.round(ms)} ms`;
}
