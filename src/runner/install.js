// Dependency installation for materialised revisions. Lifecycle scripts are
// disabled by default because a revision's install scripts are untrusted code.
import fs from 'node:fs';
import path from 'node:path';
import { run } from './process.js';
import { redact } from '../util/redact.js';

export function detectInstallCommand(root, { allowScripts = false } = {}) {
  const has = (f) => fs.existsSync(path.join(root, f));
  const ignore = allowScripts ? [] : ['--ignore-scripts'];
  if (has('pnpm-lock.yaml')) return { cmd: 'pnpm', args: ['install', '--frozen-lockfile', ...ignore] };
  if (has('yarn.lock')) return { cmd: 'yarn', args: ['install', '--frozen-lockfile', ...ignore] };
  if (has('package-lock.json') || has('npm-shrinkwrap.json')) {
    return { cmd: 'npm', args: ['ci', '--no-audit', '--no-fund', ...ignore] };
  }
  if (has('package.json')) return { cmd: 'npm', args: ['install', '--no-audit', '--no-fund', ...ignore] };
  return null;
}

/**
 * policy: 'auto' (install when node_modules is missing), 'always', 'never',
 * or a custom shell command string.
 */
export async function ensureInstalled(root, { policy = 'auto', allowScripts = false, timeoutMs = 600000, signal, log = () => {} } = {}) {
  if (policy === 'never') return { skipped: true, reason: 'install policy "never"' };
  const hasModules = fs.existsSync(path.join(root, 'node_modules'));
  // 'auto' and custom commands only run when node_modules is missing, so a
  // reused worktree is not reinstalled; 'always' reinstalls every time.
  if (policy !== 'always' && hasModules) return { skipped: true, reason: 'node_modules present' };
  let command;
  if (policy !== 'auto' && policy !== 'always') {
    command = { cmd: process.platform === 'win32' ? 'cmd' : 'sh', args: process.platform === 'win32' ? ['/c', policy] : ['-c', policy], display: policy };
  } else {
    const d = detectInstallCommand(root, { allowScripts });
    if (!d) return { skipped: true, reason: 'no package.json' };
    command = { ...d, display: `${d.cmd} ${d.args.join(' ')}` };
  }
  log(`installing dependencies: ${redact(command.display)}`);
  const r = await run(command.cmd, command.args, { cwd: root, timeoutMs, signal, env: { ...process.env, npm_config_update_notifier: 'false' } });
  if (r.code !== 0) {
    const err = new Error(`Dependency install failed (${redact(command.display)}): exit ${r.code}\n${redact(r.stderr.slice(-1500))}`);
    err.kind = 'install-failed';
    throw err;
  }
  return { skipped: false, command: redact(command.display), wallMs: Math.round(r.wallMs) };
}
