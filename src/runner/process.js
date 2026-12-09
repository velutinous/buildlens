// Child-process execution with timeouts, cancellation and process-group
// cleanup. Every build and install BuildLens starts goes through here.
import { spawn } from 'node:child_process';
import { performance } from 'node:perf_hooks';

export class TimeoutError extends Error {
  constructor(message) {
    super(message);
    this.name = 'TimeoutError';
  }
}

export class CancelledError extends Error {
  constructor(message = 'Cancelled') {
    super(message);
    this.name = 'CancelledError';
  }
}

const TAIL = 16 * 1024;

function killTree(child, signal) {
  if (!child.pid) return;
  try {
    // detached children lead their own process group: kill the whole group
    process.kill(-child.pid, signal);
  } catch {
    try {
      child.kill(signal);
    } catch {
      /* already gone */
    }
  }
}

/**
 * Run a command. Resolves with {code, signal, wallMs, stdout, stderr};
 * rejects with TimeoutError / CancelledError. Output is kept as a bounded
 * tail so a chatty build cannot exhaust memory.
 */
export function run(cmd, args, { cwd, env, timeoutMs = 0, signal, onStdout, onStderr, graceMs = 3000 } = {}) {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) return reject(new CancelledError());
    const start = performance.now();
    const isWin = process.platform === 'win32';
    const child = spawn(cmd, args, {
      cwd,
      env: env || process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: !isWin,
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    let settled = false;
    let timer;
    let killTimer;
    let reason = null;
    child.stdout.on('data', (b) => {
      const s = b.toString();
      stdout = (stdout + s).slice(-TAIL);
      if (onStdout) onStdout(s);
    });
    child.stderr.on('data', (b) => {
      const s = b.toString();
      stderr = (stderr + s).slice(-TAIL);
      if (onStderr) onStderr(s);
    });
    const stop = (why) => {
      if (reason) return;
      reason = why;
      killTree(child, 'SIGTERM');
      killTimer = setTimeout(() => killTree(child, 'SIGKILL'), graceMs);
      killTimer.unref?.();
    };
    if (timeoutMs > 0) {
      timer = setTimeout(() => stop('timeout'), timeoutMs);
    }
    const onAbort = () => stop('cancel');
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    const finish = (fn) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(killTimer);
      if (signal) signal.removeEventListener('abort', onAbort);
      fn();
    };
    child.on('error', (err) => finish(() => reject(err)));
    child.on('close', (code, sig) => {
      const wallMs = performance.now() - start;
      finish(() => {
        if (reason === 'timeout') reject(new TimeoutError(`${cmd} timed out after ${timeoutMs} ms`));
        else if (reason === 'cancel') reject(new CancelledError());
        else resolve({ code, signal: sig, wallMs, stdout, stderr });
      });
    });
  });
}

/** Run and throw on a non-zero exit, with the stderr tail in the message. */
export async function runChecked(cmd, args, opts = {}) {
  const r = await run(cmd, args, opts);
  if (r.code !== 0) {
    const err = new Error(`${cmd} ${args.join(' ')} exited with ${r.code}${r.signal ? ` (${r.signal})` : ''}\n${r.stderr.trim().slice(-2000)}`);
    err.result = r;
    throw err;
  }
  return r;
}
