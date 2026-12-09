import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summarize, ranks, permutationTest, bootstrapMedianDiff, compareMetric, median, quantile } from '../../src/analysis/stats.js';

test('summarize computes robust statistics', () => {
  const s = summarize([10, 12, 11, 13, 100]);
  assert.equal(s.n, 5);
  assert.equal(s.median, 12);
  assert.equal(s.min, 10);
  assert.equal(s.max, 100);
  assert.equal(s.mad, 1);
  assert.ok(s.rcv < 0.2, 'robust CV ignores the outlier');
  assert.ok(s.cv > 1, 'classic CV is dominated by the outlier');
});

test('summarize ignores non-finite values and handles empty input', () => {
  assert.deepEqual(summarize([]), { n: 0 });
  assert.equal(summarize([1, NaN, Infinity, 3, null]).n, 2);
});

test('quantile interpolates', () => {
  assert.equal(quantile([1, 2, 3, 4], 0.5), 2.5);
  assert.equal(median([3, 1, 2]), 2);
});

test('ranks averages ties', () => {
  assert.deepEqual(ranks([10, 20, 20, 30]), [1, 2.5, 2.5, 4]);
});

test('exact Mann-Whitney permutation p for full separation of 5 vs 5', () => {
  const r = permutationTest([1, 2, 3, 4, 5], [6, 7, 8, 9, 10]);
  assert.equal(r.exact, true);
  assert.equal(r.permutations, 252);
  assert.ok(Math.abs(r.p - 2 / 252) < 1e-12);
});

test('identical samples give p = 1', () => {
  assert.equal(permutationTest([5, 5, 5], [5, 5, 5]).p, 1);
});

test('Monte Carlo path is seeded and deterministic', () => {
  const a = Array.from({ length: 20 }, (_, i) => 100 + i);
  const b = Array.from({ length: 20 }, (_, i) => 105 + i);
  const r1 = permutationTest(a, b, { seed: 3, iterations: 2000 });
  const r2 = permutationTest(a, b, { seed: 3, iterations: 2000 });
  assert.equal(r1.exact, false);
  assert.equal(r1.p, r2.p);
  assert.ok(r1.p > 0 && r1.p <= 1);
});

test('bootstrap interval brackets the true shift and is reproducible', () => {
  const a = [100, 102, 98, 101, 99, 100, 103];
  const b = a.map((x) => x + 50);
  const ci = bootstrapMedianDiff(a, b, { seed: 1 });
  assert.ok(ci.low <= 50 && ci.high >= 50, JSON.stringify(ci));
  assert.deepEqual(bootstrapMedianDiff(a, b, { seed: 1 }), ci);
});

test('compareMetric: clear regression', () => {
  const r = compareMetric([1000, 1010, 990, 1005, 995], [1500, 1490, 1510, 1505, 1495]);
  assert.equal(r.verdict, 'regression');
  assert.ok(r.delta > 450);
  assert.ok(r.p < 0.05);
});

test('compareMetric: improvement', () => {
  assert.equal(compareMetric([1500, 1490, 1510, 1505, 1495], [1000, 1010, 990, 1005, 995]).verdict, 'improvement');
});

test('compareMetric: tiny but significant change is no material change', () => {
  const r = compareMetric([1000, 1001, 1000, 1001, 1000, 1001], [1004, 1005, 1004, 1005, 1004, 1005]);
  assert.equal(r.verdict, 'no-material-change');
});

test('compareMetric: noisy data is inconclusive, never a confident verdict', () => {
  const r = compareMetric([1000, 1400, 900, 1300, 1100], [1200, 950, 1450, 1000, 1350]);
  assert.equal(r.verdict, 'inconclusive');
  assert.ok(r.notes.length > 0);
});

test('compareMetric: too few samples is insufficient data', () => {
  const r = compareMetric([1, 2], [3, 4, 5]);
  assert.equal(r.verdict, 'insufficient-data');
});

test('compareMetric: 3 vs 3 cannot be significant at alpha 0.05 and says so', () => {
  const r = compareMetric([1000, 1001, 1002], [2000, 2001, 2002]);
  assert.notEqual(r.verdict, 'regression');
  assert.ok(r.notes.some((n) => n.includes('smallest attainable p-value')));
});

test('thresholds are configurable', () => {
  const a = [1000, 1002, 998, 1001, 999];
  const b = [1040, 1042, 1038, 1041, 1039];
  assert.equal(compareMetric(a, b).verdict, 'no-material-change');
  assert.equal(compareMetric(a, b, { minAbsMs: 10, minRelPct: 1 }).verdict, 'regression');
});
