import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diffGraphs, shortestPath, moduleFile, packageOf } from '../../src/analysis/graph.js';

const node = (name, size = 100, depth = 0) => ({ name, size, depth, loaders: [] });
const edge = (from, to, type = 'harmony side effect evaluation') => ({ from, to, type, loc: '1:0-20', request: to });

const base = {
  entries: ['./src/index.js'],
  nodes: [node('./src/index.js'), node('./src/a.js', 100, 1), node('./src/old.js', 50, 1)],
  edges: [edge('./src/index.js', './src/a.js'), edge('./src/index.js', './src/old.js')],
};
const head = {
  entries: ['./src/index.js'],
  nodes: [node('./src/index.js'), node('./src/a.js', 100, 1), node('./src/barrel.js', 10, 1), node('./src/x.js', 200, 2), node('./src/y.js', 300, 2), node('./src/z.js', 5, 3), node('./src/lib.js', 7, 2)],
  edges: [
    edge('./src/index.js', './src/a.js'),
    edge('./src/index.js', './src/barrel.js'),
    edge('./src/barrel.js', './src/x.js'),
    edge('./src/barrel.js', './src/y.js'),
    edge('./src/x.js', './src/z.js'),
    edge('./src/y.js', './src/z.js'),
    edge('./src/a.js', './src/lib.js'),
  ],
};

test('diffGraphs finds added and removed modules and edges', () => {
  const d = diffGraphs(base, head);
  assert.deepEqual(d.added.map((n) => n.name).sort(), ['./src/barrel.js', './src/lib.js', './src/x.js', './src/y.js', './src/z.js']);
  assert.deepEqual(d.removed.map((n) => n.name), ['./src/old.js']);
  assert.equal(d.removedEdges.length, 1);
});

test('each added module is attributed to exactly one frontier import', () => {
  const d = diffGraphs(base, head);
  const all = d.groups.flatMap((g) => g.modules);
  assert.equal(all.length, new Set(all).size, 'no double counting');
  assert.equal(all.length, 5);
  const barrel = d.groups.find((g) => g.to === './src/barrel.js');
  assert.equal(barrel.from, './src/index.js');
  assert.deepEqual(barrel.modules.sort(), ['./src/barrel.js', './src/x.js', './src/y.js', './src/z.js']);
  assert.equal(barrel.size, 10 + 200 + 300 + 5);
  assert.deepEqual(barrel.path, ['./src/index.js', './src/barrel.js']);
  const lib = d.groups.find((g) => g.to === './src/lib.js');
  assert.equal(lib.from, './src/a.js');
});

test('shortestPath returns the BFS path from an entry or null', () => {
  assert.deepEqual(shortestPath(head, './src/z.js'), ['./src/index.js', './src/barrel.js', './src/x.js', './src/z.js']);
  assert.equal(shortestPath(head, './nope.js'), null);
});

test('diffGraphs handles cycles', () => {
  const cyc = { entries: ['a'], nodes: [node('a'), node('b'), node('c')], edges: [edge('a', 'b'), edge('b', 'c'), edge('c', 'b')] };
  const d = diffGraphs({ entries: ['a'], nodes: [node('a')], edges: [] }, cyc);
  assert.equal(d.groups.length, 1);
  assert.deepEqual(d.groups[0].modules.sort(), ['b', 'c']);
});

test('moduleFile and packageOf map module names to files and packages', () => {
  assert.equal(moduleFile({ name: './node_modules/css-loader/dist/cjs.js!./src/a.css' }), 'src/a.css');
  assert.equal(moduleFile({ name: './src/a.js + 3 modules' }), 'src/a.js');
  assert.equal(packageOf('node_modules/@scope/pkg/index.js'), '@scope/pkg');
  assert.equal(packageOf('node_modules/lodash/lodash.js'), 'lodash');
  assert.equal(packageOf('src/a.js'), null);
});
