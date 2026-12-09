import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { run, runChecked, TimeoutError, CancelledError } from '../../src/runner/process.js';

const node = process.execPath;

test('captures output and exit code', async () => {
  const r = await run(node, ['-e', 'process.stdout.write("hi"); process.exit(3)']);
  assert.equal(r.code, 3);
  assert.equal(r.stdout, 'hi');
  assert.ok(r.wallMs > 0);
});

test('times out and kills the process group, including grandchildren', async () => {
  const script = `
    const { spawn } = require('child_process');
    const c = spawn(process.execPath, ['-e', 'setInterval(()=>{}, 1000)'], { stdio: 'ignore' });
    console.log(c.pid);
    setInterval(() => {}, 1000);`;
  let grandchild;
  await assert.rejects(
    () => run(node, ['-e', script], { timeoutMs: 600, graceMs: 200, onStdout: (s) => (grandchild = Number(s.trim())) }),
    TimeoutError,
  );
  await new Promise((r) => setTimeout(r, 400));
  if (process.platform !== 'win32' && grandchild) {
    let alive = true;
    try {
      process.kill(grandchild, 0);
      // a zombie (killed, not yet reaped by init) still answers signal 0
      try {
        alive = !/\) Z /.test(fs.readFileSync(`/proc/${grandchild}/stat`, 'utf8'));
      } catch {
        alive = false;
      }
    } catch {
      alive = false;
    }
    assert.equal(alive, false, 'grandchild should be gone');
  }
});

test('cancellation via AbortSignal', async () => {
  const ac = new AbortController();
  setTimeout(() => ac.abort(), 200);
  await assert.rejects(() => run(node, ['-e', 'setInterval(()=>{},1000)'], { signal: ac.signal }), CancelledError);
});

test('already-aborted signal rejects immediately', async () => {
  const ac = new AbortController();
  ac.abort();
  await assert.rejects(() => run(node, ['-e', '1'], { signal: ac.signal }), CancelledError);
});

test('runChecked throws with stderr tail', async () => {
  await assert.rejects(() => runChecked(node, ['-e', 'console.error("boom"); process.exit(1)']), /boom/);
});

test('output is bounded', async () => {
  const r = await run(node, ['-e', 'process.stdout.write("x".repeat(1e6))']);
  assert.ok(r.stdout.length <= 16 * 1024);
});
