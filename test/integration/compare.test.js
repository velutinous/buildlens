import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeDemo, cli, gitState, worktrees, linkInstall } from './setup.js';

let demo;
before(() => {
  demo = makeDemo();
});

const common = ['--install', linkInstall, '--warmup', '0', '--runs', '5'];

test('detects and explains the barrel-import slowdown; leaves the checkout untouched', () => {
  // uncommitted work that must survive
  fs.appendFileSync(path.join(demo.dir, 'README.md'), '\nlocal edit\n');
  fs.writeFileSync(path.join(demo.dir, 'notes.txt'), 'untracked\n');
  const before = gitState(demo.dir);
  const out = path.join(demo.dir, '..', path.basename(demo.dir) + '-out1');
  const r = cli(['compare', demo.shas[1], demo.shas[2], ...common, '--format', 'json', '--out', out], { cwd: demo.dir });
  assert.equal(r.code, 0, r.stderr);
  const cmp = JSON.parse(r.stdout);
  assert.equal(cmp.verdict, 'regression');
  assert.equal(cmp.graph.added, 401);
  const g = cmp.findings.find((f) => f.id.startsWith('graph-added'));
  assert.ok(g, 'graph finding');
  assert.equal(g.files[0].path, 'src/index.js');
  assert.equal(g.files[0].line, 1);
  assert.equal(g.files[0].changed, 'M');
  assert.ok(g.suggestion, 'barrel suggestion');
  assert.ok(cmp.findings.some((f) => f.id === 'phase:make' && f.severity === 'regression'));
  // measurement metadata
  assert.equal(cmp.head.okSamples, 5);
  assert.ok(cmp.settings.cachePolicy.includes('cold'));
  assert.ok(cmp.machine.cpuCount > 0);
  assert.ok(fs.existsSync(path.join(out, 'report.html')));
  assert.ok(fs.existsSync(path.join(out, 'summary.md')));
  // checkout preserved, worktrees cleaned up
  assert.deepEqual(gitState(demo.dir), before);
  assert.equal(fs.readFileSync(path.join(demo.dir, 'notes.txt'), 'utf8'), 'untracked\n');
  assert.equal(worktrees(demo.dir), 1);
});

test('explains the loader slowdown with measured loader evidence and a config hypothesis', () => {
  const r = cli(['compare', demo.shas[4], demo.shas[5], ...common, '--format', 'json', '--no-html', '--out', demo.dir + '-out2'], { cwd: demo.dir });
  assert.equal(r.code, 0, r.stderr);
  const cmp = JSON.parse(r.stdout);
  assert.equal(cmp.verdict, 'regression');
  const loader = cmp.findings.find((f) => f.id.startsWith('loaders:'));
  assert.ok(loader, JSON.stringify(cmp.findings.map((f) => f.id)));
  assert.equal(loader.kind, 'measured');
  assert.match(loader.title, /465 modules now run through i18n-extract\.js/);
  assert.ok(loader.files.some((f) => f.path === 'webpack.config.js' && f.changed === 'M'));
  assert.ok(loader.suggestion);
  const hyp = cmp.findings.find((f) => f.id === 'hypothesis:make:rules');
  assert.ok(hyp);
  assert.equal(hyp.kind, 'hypothesis');
  // individual icon modules are explained by the loader finding, not listed one by one
  assert.ok(!cmp.findings.some((f) => f.id.startsWith('module:')));
});

test('the fix commit is reported as an improvement', () => {
  const r = cli(['compare', demo.shas[5], demo.shas[6], ...common, '--format', 'json', '--no-html', '--out', demo.dir + '-out3'], { cwd: demo.dir });
  assert.equal(r.code, 0, r.stderr);
  const cmp = JSON.parse(r.stdout);
  assert.equal(cmp.verdict, 'improvement');
  assert.equal(cmp.graph.removed, 401);
});

test('warm builds observe persistent-cache hits', () => {
  const r = cli(['compare', demo.shas[0], demo.shas[1], '--install', linkInstall, '--warmup', '0', '--runs', '3', '--kind', 'warm', '--format', 'json', '--no-html', '--no-save', '--out', demo.dir + '-out4'], { cwd: demo.dir });
  assert.equal(r.code, 0, r.stderr);
  const cmp = JSON.parse(r.stdout);
  assert.equal(cmp.kind, 'warm');
  assert.equal(cmp.cache.base.available, true);
  assert.ok(cmp.cache.base.persistentHits > 50, JSON.stringify(cmp.cache.base));
  assert.ok(cmp.cache.head.hitRate > 0.9);
  assert.equal(cmp.cache.base.modulesBuilt.median, 0);
});

test('history, trace export and report re-rendering work on stored results', () => {
  const h = cli(['history', '--format', 'json'], { cwd: demo.dir });
  assert.equal(h.code, 0);
  const entries = JSON.parse(h.stdout);
  assert.ok(entries.filter((e) => e.type === 'comparison').length >= 3);
  const runId = entries.find((e) => e.type === 'run').id;
  const tracePath = demo.dir + '-trace.json';
  const t = cli(['trace', runId, '-o', tracePath], { cwd: demo.dir });
  assert.equal(t.code, 0, t.stderr);
  const trace = JSON.parse(fs.readFileSync(tracePath, 'utf8'));
  assert.ok(trace.traceEvents.some((e) => e.cat === 'module'));
  const md = cli(['report', 'latest', '--format', 'markdown'], { cwd: demo.dir });
  assert.equal(md.code, 0);
  assert.match(md.stdout, /BuildLens/);
});

test('--fail-on-regression sets exit code 1', () => {
  const r = cli(['compare-runs', ...(() => {
    const e = JSON.parse(cli(['history', '--format', 'json'], { cwd: demo.dir }).stdout).filter((x) => x.type === 'comparison')[0];
    return [e.baseRunId, e.headRunId];
  })(), '--fail-on-regression', '--no-save', '--no-html', '-q', '--out', demo.dir + '-out5'], { cwd: demo.dir });
  assert.equal(r.code, 1, r.stdout + r.stderr);
});
