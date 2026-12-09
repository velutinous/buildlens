// Shared fixture: the real demo repository, built with real webpack.
// node_modules is linked from this package's devDependencies, so the tests
// need no network access.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const pkgRoot = path.resolve(here, '../..');
export const bin = path.join(pkgRoot, 'bin', 'buildlens.js');
export const nodeModules = path.join(pkgRoot, 'node_modules');
export const linkInstall = `ln -s '${nodeModules}' node_modules`;

export function makeDemo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bl-demo-'));
  fs.rmdirSync(dir);
  execFileSync(process.execPath, [path.join(pkgRoot, 'examples', 'make-demo-repo.mjs'), dir, '--no-install'], { stdio: 'ignore' });
  fs.symlinkSync(nodeModules, path.join(dir, 'node_modules'));
  const shas = execFileSync('git', ['log', '--reverse', '--format=%H'], { cwd: dir }).toString().trim().split('\n');
  return { dir, shas };
}

export function cli(args, { cwd, env } = {}) {
  try {
    const stdout = execFileSync(process.execPath, [bin, ...args], { cwd, env: { ...process.env, NO_COLOR: '1', ...env }, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
    return { code: 0, stdout: stdout.toString(), stderr: '' };
  } catch (e) {
    return { code: e.status, stdout: e.stdout?.toString() || '', stderr: e.stderr?.toString() || '' };
  }
}

export function gitState(dir) {
  const run = (...a) => execFileSync('git', a, { cwd: dir }).toString();
  return { head: run('rev-parse', 'HEAD'), status: run('status', '--porcelain=v1', '--untracked-files=all'), diff: run('diff') };
}

export function worktrees(dir) {
  return execFileSync('git', ['worktree', 'list', '--porcelain'], { cwd: dir }).toString().split('\n').filter((l) => l.startsWith('worktree ')).length;
}
