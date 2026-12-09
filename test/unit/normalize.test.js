import { test } from 'node:test';
import assert from 'node:assert/strict';
import { attributeIntervals, assetStageDurations, normalizeWebpackSample, extractGraph } from '../../src/trace/normalize.js';

test('attributeIntervals splits overlapping time equally', () => {
  // a: 0-10, b: 5-15  -> a gets 5 + 2.5, b gets 2.5 + 5
  const r = attributeIntervals([[0, 10], [5, 15], null]);
  assert.deepEqual(r, [7.5, 7.5, 0]);
});

test('attributed shares never exceed busy wall time', () => {
  const ivs = Array.from({ length: 50 }, (_, i) => [i * 2, i * 2 + 30]);
  const r = attributeIntervals(ivs);
  const sum = r.reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(sum - (98 + 30)) < 1e-9, String(sum));
});

test('assetStageDurations measures time between stage marks', () => {
  const d = assetStageDurations([['optimize', 10], ['optimize-size', 12], ['dev-tooling', 112], ['end', 115]]);
  assert.deepEqual(d, { optimize: 2, 'optimize-size': 100, 'dev-tooling': 3 });
});

const raw = {
  ok: true,
  tool: { name: 'webpack', version: '5.113.0' },
  marks: { webpackLoaded: 10, configLoaded: 12, compilerCreated: 100, buildDone: 500, cacheClosed: 550 },
  spans: [{ name: 'make', start: 110, end: 300 }],
  assetStageMarks: [],
  moduleIntervals: [['/p/src/a.js', 120, 130, 0]],
  modules: [
    { name: './src/a.js', identifier: '/p/src/a.js', built: true, cached: false, size: 10, profile: { total: 5, building: 3, resolving: 2 }, reasons: [{ from: null, type: 'entry' }] },
    { name: './src/b.js', identifier: '/p/src/b.js', built: false, cached: true, size: 20, profile: null, reasons: [{ from: './src/a.js', type: 'harmony import specifier', loc: '1:0-10', request: './b' }] },
  ],
  errorsCount: 0,
  warningsCount: 0,
  assets: [{ name: 'main.js', size: 30 }],
  cache: { lookups: 0, categories: {} },
  cacheType: 'filesystem',
  resource: { maxRssKb: 1024 },
};

test('normalizeWebpackSample derives in-process timings and counts', () => {
  const s = normalizeWebpackSample(raw, { index: 0, kind: 'cold', wallMs: 600 });
  assert.equal(s.ok, true);
  assert.equal(s.inProcess.buildMs, 400);
  assert.equal(s.inProcess.cacheFlushMs, 50);
  assert.equal(s.counts.built, 1);
  assert.equal(s.counts.cached, 1);
  assert.equal(s.modules[0].buildMs, 10);
  assert.equal(s.modules[0].attributedMs, 10);
  assert.equal(s.modules[1].buildMs, null);
  assert.equal(s.phases.make, 190);
});

test('a failed worker result normalizes to a failure sample', () => {
  const s = normalizeWebpackSample({ ok: false, failure: { kind: 'timeout', message: 'x' } }, { index: 1, kind: 'cold' });
  assert.equal(s.ok, false);
  assert.equal(s.failure.kind, 'timeout');
});

test('extractGraph builds entries and deduplicated edges', () => {
  const g = extractGraph(raw);
  assert.deepEqual(g.entries, ['./src/a.js']);
  assert.equal(g.edges.length, 1);
  assert.equal(g.edges[0].from, './src/a.js');
});
