// Git helpers. BuildLens never checks out, resets, stashes or cleans the
// user's working tree: other revisions are materialised in detached
// worktrees under a temp directory and removed afterwards.
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { run, runChecked } from '../runner/process.js';
import { sha256 } from '../util/fsx.js';

export function assertSafeRev(rev) {
  if (typeof rev !== 'string' || !rev.length) throw new Error('A git revision is required');
  if (rev.startsWith('-')) throw new Error(`Refusing revision that looks like an option: ${rev}`);
  if (/[\0\n\r]/.test(rev) || rev.length > 256) throw new Error('Invalid git revision');
  return rev;
}

export async function git(cwd, args, opts = {}) {
  const r = await runChecked('git', args, { cwd, timeoutMs: opts.timeoutMs ?? 120000, signal: opts.signal });
  return r.stdout.trim();
}

export async function repoRoot(cwd) {
  return git(cwd, ['rev-parse', '--show-toplevel']);
}

export async function isGitRepo(cwd) {
  const r = await run('git', ['rev-parse', '--is-inside-work-tree'], { cwd, timeoutMs: 10000 }).catch(() => null);
  return !!r && r.code === 0 && r.stdout.trim() === 'true';
}

export async function resolveRev(cwd, rev) {
  assertSafeRev(rev);
  return git(cwd, ['rev-parse', '--verify', '--end-of-options', `${rev}^{commit}`]);
}

export async function commitInfo(cwd, sha) {
  const out = await git(cwd, ['show', '-s', '--format=%H%x00%h%x00%s%x00%cI', sha]);
  const [full, short, subject, date] = out.split('\0');
  return { sha: full, short, subject, date };
}

/** A fingerprint of the user's working tree state, used to prove we left it untouched. */
export async function checkoutFingerprint(cwd) {
  const head = await git(cwd, ['rev-parse', 'HEAD']).catch(() => 'NO-HEAD');
  const status = await git(cwd, ['status', '--porcelain=v1', '-z', '--untracked-files=all']);
  const diff = await git(cwd, ['diff', 'HEAD', '--binary']).catch(() => '');
  return { head, status, digest: sha256(head + '\0' + status + '\0' + diff) };
}

export async function isDirty(cwd) {
  const s = await git(cwd, ['status', '--porcelain=v1', '--untracked-files=no']);
  return s.length > 0;
}

export async function changedFiles(cwd, fromSha, toSha) {
  const out = await git(cwd, ['diff', '--name-status', '--no-renames', fromSha, toSha, '--']);
  if (!out) return [];
  return out.split('\n').map((line) => {
    const [status, ...rest] = line.split('\t');
    return { status, path: rest.join('\t') };
  });
}

/** Line-level diff hunks for one file, used to point at the changed import. */
export async function fileDiff(cwd, fromSha, toSha, file) {
  return git(cwd, ['diff', '--unified=0', fromSha, toSha, '--', file]).catch(() => '');
}

/** First-parent commits strictly after good up to and including bad, oldest first. */
export async function commitRange(cwd, goodSha, badSha) {
  const out = await git(cwd, ['rev-list', '--first-parent', '--reverse', `${goodSha}..${badSha}`]);
  return out ? out.split('\n') : [];
}

export async function isAncestor(cwd, a, b) {
  const r = await run('git', ['merge-base', '--is-ancestor', a, b], { cwd, timeoutMs: 30000 });
  return r.code === 0;
}

export class WorktreeManager {
  constructor(repo, { keep = false, baseDir } = {}) {
    this.repo = repo;
    this.keep = keep;
    this.baseDir = baseDir || path.join(os.tmpdir(), `buildlens-${sha256(repo).slice(0, 10)}`);
    this.created = new Map();
  }

  async create(sha, { signal } = {}) {
    if (this.created.has(sha)) return this.created.get(sha);
    const dir = path.join(this.baseDir, sha.slice(0, 12));
    await fsp.mkdir(this.baseDir, { recursive: true });
    const existing = await run('git', ['-C', dir, 'rev-parse', 'HEAD'], { timeoutMs: 10000 }).catch(() => null);
    if (existing && existing.code === 0 && existing.stdout.trim() === sha) {
      this.created.set(sha, dir);
      return dir;
    }
    await run('git', ['worktree', 'remove', '--force', dir], { cwd: this.repo, timeoutMs: 60000 }).catch(() => {});
    await fsp.rm(dir, { recursive: true, force: true });
    await run('git', ['worktree', 'prune'], { cwd: this.repo, timeoutMs: 60000 }).catch(() => {});
    await git(this.repo, ['worktree', 'add', '--detach', '--force', dir, sha], { signal, timeoutMs: 300000 });
    this.created.set(sha, dir);
    return dir;
  }

  async cleanup() {
    if (this.keep && !this.forceCleanup) return;
    for (const dir of this.created.values()) {
      await run('git', ['worktree', 'remove', '--force', dir], { cwd: this.repo, timeoutMs: 120000 }).catch(() => {});
      await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
    }
    this.created.clear();
    await run('git', ['worktree', 'prune'], { cwd: this.repo, timeoutMs: 60000 }).catch(() => {});
  }
}
