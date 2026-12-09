import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { makeDemo, cli, linkInstall, worktrees } from './setup.js';

let demo;
const commit = (msg) => {
  execFileSync('git', ['add', '-A'], { cwd: demo.dir });
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.invalid', 'commit', '-q', '-m', msg], { cwd: demo.dir });
  return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: demo.dir }).toString().trim();
};

before(() => {
  demo = makeDemo();
});

test('a revision that fails to build is reported, not crashed on', () => {
  fs.writeFileSync(path.join(demo.dir, 'src/index.js'), 'import { nope } from "./does-not-exist.js";\nconsole.log(nope);\n');
  const broken = commit('broken import');
  const r = cli(['compare', demo.shas[7], broken, '--install', linkInstall, '--warmup', '0', '--runs', '3', '--format', 'json', '--no-html', '--no-save', '--out', demo.dir + '-o1'], { cwd: demo.dir });
  assert.equal(r.code, 0, r.stderr);
  const cmp = JSON.parse(r.stdout);
  assert.equal(cmp.verdict, 'insufficient-data');
  assert.ok(cmp.head.failures.length >= 1);
  assert.equal(cmp.head.failures[0].kind, 'build-errors');
  assert.match(cmp.head.failures[0].message, /does-not-exist/);
  execFileSync('git', ['reset', '-q', '--hard', demo.shas[7]], { cwd: demo.dir });
});

test('a hanging build is stopped by the per-build timeout', () => {
  const cfg = path.join(demo.dir, 'webpack.config.js');
  fs.writeFileSync(cfg, 'const end = Date.now() + 120000; while (Date.now() < end) {}\nmodule.exports = {};\n');
  const hang = commit('hang in config');
  const t0 = Date.now();
  const r = cli(['bench', hang, '--install', linkInstall, '--warmup', '0', '--runs', '2', '--timeout', '2', '--format', 'json', '--no-save'], { cwd: demo.dir });
  assert.ok(Date.now() - t0 < 30000, 'timeouts must bound the run');
  assert.equal(r.code, 2);
  const rec = JSON.parse(r.stdout);
  assert.equal(rec.kinds.cold.samples[0].failure.kind, 'timeout');
  assert.equal(rec.failure.kind, 'timeout');
  assert.equal(worktrees(demo.dir), 1);
  execFileSync('git', ['reset', '-q', '--hard', demo.shas[7]], { cwd: demo.dir });
});

test('refuses option-like revisions', () => {
  const r = cli(['compare', '--', '--output=/tmp/x', demo.shas[0]], { cwd: demo.dir });
  assert.equal(r.code, 2);
});

test('usage errors exit 2 with a message', () => {
  const r = cli(['compare', 'HEAD', '--runs', 'abc'], { cwd: demo.dir });
  assert.equal(r.code, 2);
  assert.match(r.stderr, /--runs must be an integer/);
  assert.equal(cli(['--version']).code, 0);
  assert.equal(cli(['frobnicate'], { cwd: demo.dir }).code, 2);
});

test('import analyses an existing webpack --profile --json stats file', () => {
  const stats = path.join(demo.dir, '..', path.basename(demo.dir) + '-stats.json');
  execFileSync(process.execPath, ['-e', `
    const webpack = require('webpack');
    const cfg = require('./webpack.config.js'); cfg.profile = true; cfg.cache = false;
    webpack(cfg).run((e, s) => { require('fs').writeFileSync(${JSON.stringify(stats)}, JSON.stringify(s.toJson({ all: false, modules: true, reasons: true, timings: true, version: true, errorsCount: true }))); });
  `], { cwd: demo.dir });
  const r = cli(['import', stats, '--no-save'], { cwd: demo.dir });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /imported: 1\/1 ok/);
  assert.match(r.stdout, /modules/);
});
