import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeDemo, cli, linkInstall, gitState, worktrees } from './setup.js';

let demo;
before(() => {
  demo = makeDemo();
});

test('without --allow-bisect only the plan is printed and nothing is built', () => {
  const r = cli(['bisect', '--good', demo.shas[0], '--bad', demo.shas[4], '--install', linkInstall], { cwd: demo.dir });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /Bisection plan \(not started\)/);
  assert.match(r.stdout, /4 commits/);
  assert.match(r.stdout, /interleaved with the good commit/);
  assert.ok(!fs.existsSync(path.join(demo.dir, '.buildlens', 'runs')));
});

test('finds the first commit with the regression and preserves the checkout', () => {
  fs.writeFileSync(path.join(demo.dir, 'scratch.txt'), 'keep me\n');
  const before = gitState(demo.dir);
  const out = demo.dir + '-bisect';
  const r = cli(['bisect', '--good', demo.shas[0], '--bad', demo.shas[4], '--allow-bisect', '--install', linkInstall, '--warmup', '0', '--runs', '5', '--out', out, '-q'], { cwd: demo.dir });
  assert.equal(r.code, 0, r.stdout + r.stderr);
  const res = JSON.parse(fs.readFileSync(path.join(out, 'bisect.json'), 'utf8'));
  assert.equal(res.status, 'found');
  assert.equal(res.first.sha, demo.shas[2]);
  assert.equal(res.parent.sha, demo.shas[1]);
  assert.equal(res.comparison.verdict, 'regression');
  assert.ok(fs.existsSync(path.join(out, 'report.html')));
  assert.match(r.stdout, /First observed regression/);
  assert.deepEqual(gitState(demo.dir), before);
  assert.equal(worktrees(demo.dir), 1);
});
