import test from 'node:test';
import assert from 'node:assert/strict';
import { statsToRaw } from '../../src/trace/stats-import.js';

test('concatenated modules are replaced by their members (names stay stable across builds)', () => {
  const raw = statsToRaw({
    version: '5.94.0',
    modules: [
      {
        name: './src/index.js + 2 modules',
        identifier: 'concat|./src/index.js',
        size: 300,
        modules: [
          { name: './src/index.js', identifier: '/p/src/index.js', size: 100, built: true },
          { name: './src/a.js', identifier: '/p/node_modules/babel-loader/lib/index.js!/p/src/a.js', size: 100, built: true },
          { name: './src/b.js', identifier: '/p/src/b.js', size: 100, built: true },
        ],
      },
      { name: './src/a.js', identifier: '/p/src/a.js', size: 100, built: true, orphan: true },
      { name: 'webpack/runtime/define', moduleType: 'runtime' },
    ],
  });
  assert.deepEqual(raw.modules.map((m) => m.name), ['./src/index.js', './src/a.js', './src/b.js']);
  assert.deepEqual(raw.modules[1].loaders, ['babel-loader']);
});

test('a stats file without modules is rejected with a hint', () => {
  assert.throws(() => statsToRaw({ modules: [] }), /--profile --json/);
});
