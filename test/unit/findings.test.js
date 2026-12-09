import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareBenchmarks } from '../../src/analysis/compare.js';
import { webpackAdapter } from '../../src/adapters/webpack/index.js';
import { sample, mod, graph } from '../helpers.js';

const icons = Array.from({ length: 20 }, (_, i) => `./src/icons/i${i}.js`);

function sides({ headDevtool = 'false', headExtra = true } = {}) {
  const baseMods = [mod('./src/index.js', 5), mod('./src/date.js', 3)];
  const headMods = [...baseMods, ...(headExtra ? [mod('./src/utils/index.js', 4), ...icons.map((n) => mod(n, 6))] : [])];
  const b = { label: 'base', rev: { sha: 'a', short: 'a' }, kinds: { cold: { samples: [], warmups: [], graph: graph(['./src/index.js', './src/date.js'], [['./src/index.js', './src/date.js']]) } } };
  const h = {
    label: 'head',
    rev: { sha: 'b', short: 'b' },
    kinds: {
      cold: {
        samples: [],
        warmups: [],
        graph: headExtra
          ? graph(['./src/index.js', './src/date.js', './src/utils/index.js', ...icons], [['./src/index.js', './src/utils/index.js', 'harmony side effect evaluation', '3:0-40'], ['./src/utils/index.js', './src/date.js'], ...icons.map((i) => ['./src/utils/index.js', i])])
          : graph(['./src/index.js', './src/date.js'], [['./src/index.js', './src/date.js']]),
      },
    },
  };
  for (let i = 0; i < 6; i++) {
    b.kinds.cold.samples.push(sample({ index: i, wallMs: 1000 + (i % 3) * 5, make: 100 + i, modules: baseMods }));
    h.kinds.cold.samples.push(sample({ index: i, wallMs: 1400 + (i % 3) * 5, make: headExtra ? 400 + i : 100 + i, modules: headMods, options: { devtool: headDevtool } }));
  }
  if (headDevtool !== 'false') h.kinds.cold.samples.forEach((s) => (s.assetStages = { 'optimize-size': 30, 'dev-tooling': 300 }));
  if (headDevtool !== 'false') b.kinds.cold.samples.forEach((s) => (s.assetStages = { 'optimize-size': 30, 'dev-tooling': 0 }));
  return [b, h];
}

test('barrel regression: measured finding with the importing file, line and a suggestion', () => {
  const [b, h] = sides();
  const cmp = compareBenchmarks(b, h, { changedFiles: [{ status: 'M', path: 'src/index.js' }], adapter: webpackAdapter });
  assert.equal(cmp.verdict, 'regression');
  const f = cmp.findings.find((x) => x.id.startsWith('graph-added'));
  assert.ok(f, 'graph finding present');
  assert.equal(f.kind, 'measured');
  assert.equal(f.metrics.modules, 21);
  assert.deepEqual(f.files[0], { path: 'src/index.js', line: 3, reason: 'imports ./src/utils/index.js', changed: 'M' });
  assert.ok(f.evidence.some((e) => /barrel/.test(e.text)));
  assert.ok(f.suggestion && /Import the specific module/.test(f.suggestion.text));
  assert.ok(cmp.findings.some((x) => x.id === 'phase:make' && x.severity === 'regression'));
});

test('config change next to a slower phase is reported as a hypothesis, not a measurement', () => {
  const [b, h] = sides({ headDevtool: 'source-map', headExtra: false });
  const cmp = compareBenchmarks(b, h, { changedFiles: [{ status: 'M', path: 'webpack.config.js' }], adapter: webpackAdapter });
  const measured = cmp.findings.find((x) => x.id === 'phase:dev-tooling');
  assert.ok(measured, 'stage finding');
  assert.equal(measured.kind, 'measured');
  const hyp = cmp.findings.find((x) => x.id === 'hypothesis:dev-tooling:devtool');
  assert.ok(hyp, 'hypothesis finding');
  assert.equal(hyp.kind, 'hypothesis');
  assert.equal(hyp.files[0].path, 'webpack.config.js');
  assert.match(hyp.suggestion.text, /source map/i);
});

test('warm comparison with no observed cache lookups reports cache metrics as unavailable', () => {
  const [b, h] = sides({ headExtra: false });
  for (const s of [...b.kinds.cold.samples, ...h.kinds.cold.samples]) {
    s.kind = 'warm';
    s.cacheType = 'memory';
  }
  b.kinds = { warm: b.kinds.cold };
  h.kinds = { warm: h.kinds.cold };
  const cmp = compareBenchmarks(b, h, { kind: 'warm', adapter: webpackAdapter });
  const f = cmp.findings.find((x) => x.id === 'cache-unavailable');
  assert.ok(f);
  assert.equal(cmp.cache.head.available, false);
  assert.equal(cmp.cache.head.hitRate, null);
});

test('observed cache-hit drop is reported from lookups', () => {
  const [b, h] = sides({ headExtra: false });
  const cache = (hits, lookups) => ({ lookups, categories: { 'Compilation/modules': { lookups, memoryHits: 0, persistentHits: hits, misses: lookups - hits, lookupMs: 1 } } });
  b.kinds.cold.samples.forEach((s) => { s.kind = 'warm'; s.cache = cache(95, 100); s.counts.built = 2; });
  h.kinds.cold.samples.forEach((s) => { s.kind = 'warm'; s.cache = cache(10, 100); s.counts.built = 90; });
  b.kinds = { warm: b.kinds.cold };
  h.kinds = { warm: h.kinds.cold };
  const cmp = compareBenchmarks(b, h, { kind: 'warm', adapter: webpackAdapter });
  const f = cmp.findings.find((x) => x.id === 'cache-regression');
  assert.ok(f);
  assert.match(f.title, /95% → 10%/);
});

test('a slowdown with no attributable component says evidence is insufficient', () => {
  const [b, h] = sides({ headExtra: false });
  h.kinds.cold.samples.forEach((s) => (s.phases = { ...b.kinds.cold.samples[0].phases }));
  const cmp = compareBenchmarks(b, h, { adapter: webpackAdapter });
  assert.equal(cmp.verdict, 'regression');
  assert.ok(cmp.findings.find((x) => x.id === 'unexplained'));
});

test('per-module slowdown is detected and linked to the changed file', () => {
  const [b, h] = sides({ headExtra: false });
  h.kinds.cold.samples.forEach((s, i) => (s.modules = [mod('./src/index.js', 5), mod('./src/date.js', 80 + i)]));
  const cmp = compareBenchmarks(b, h, { changedFiles: [{ status: 'M', path: 'src/date.js' }], adapter: webpackAdapter });
  const f = cmp.findings.find((x) => x.id === 'module:./src/date.js');
  assert.ok(f);
  assert.equal(f.files[0].changed, 'M');
});

test('an unchanged module that slows down while many new modules build is a hypothesis, not a regression', () => {
  const [b, h] = sides();
  // date.js: same size and loaders, interval 3 ms -> 15 ms, adjusted share 1 ms -> 6 ms
  b.kinds.cold.samples.forEach((s) => (s.modules = s.modules.map((m) => (m.name === './src/date.js' ? { ...m, buildMs: 3, attributedMs: 1 } : m))));
  h.kinds.cold.samples.forEach((s, i) => (s.modules = s.modules.map((m) => (m.name === './src/date.js' ? { ...m, buildMs: 15 + i, attributedMs: 6 } : m))));
  const cmp = compareBenchmarks(b, h, { changedFiles: [{ status: 'M', path: 'src/index.js' }], adapter: webpackAdapter });
  const f = cmp.findings.find((x) => x.id === 'module:./src/date.js');
  assert.ok(f, 'module finding');
  assert.equal(f.kind, 'hypothesis');
  assert.equal(f.severity, 'info');
  assert.ok(f.evidence.some((e) => /waited for CPU/.test(e.text)));
});

test('a module whose interval grows but whose adjusted share does not is reported as waiting', () => {
  const [b, h] = sides({ headExtra: false });
  b.kinds.cold.samples.forEach((s) => (s.modules = s.modules.map((m) => (m.name === './src/date.js' ? { ...m, buildMs: 3, attributedMs: 2 } : m))));
  h.kinds.cold.samples.forEach((s, i) => (s.modules = s.modules.map((m) => (m.name === './src/date.js' ? { ...m, buildMs: 20 + i, attributedMs: 2.5 } : m))));
  const cmp = compareBenchmarks(b, h, { changedFiles: [], adapter: webpackAdapter });
  assert.ok(!cmp.findings.some((x) => x.id === 'module:./src/date.js'));
  const w = cmp.findings.find((x) => x.id === 'modules-waiting');
  assert.ok(w, 'waiting finding');
  assert.deepEqual(w.modules, ['./src/date.js']);
});
