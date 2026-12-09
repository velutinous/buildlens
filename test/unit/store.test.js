import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../../src/store/store.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'bl-store-'));
const rec = (sha, times) => ({
  createdAt: new Date().toISOString(),
  label: sha.slice(0, 7),
  rev: { sha, short: sha.slice(0, 7), subject: 's' },
  kinds: { cold: { samples: times.map((t, i) => ({ ok: true, wallMs: t, index: i })), warmups: [] } },
});

test('saves, indexes, resolves and loads runs', async () => {
  const s = new Store(tmp());
  const id = await s.saveRun(rec('a'.repeat(40), [100, 110, 105]));
  const e = await s.entries({ type: 'run' });
  assert.equal(e.length, 1);
  assert.equal(e[0].kinds.cold.median, 105);
  assert.equal(await s.resolve('latest', 'run'), id);
  assert.equal(await s.resolve('aaaaaaa', 'run'), id);
  assert.equal(await s.resolve(id.slice(0, 12), 'run'), id);
  const loaded = await s.loadRun(id);
  assert.equal(loaded.kinds.cold.samples.length, 3);
  assert.ok(fs.existsSync(path.join(s.dir, '.gitignore')));
});

test('a commit benchmarked twice resolves to the newest run', async () => {
  const s = new Store(tmp());
  await s.saveRun(rec('b'.repeat(40), [1, 2, 3]));
  const id2 = await s.saveRun(rec('b'.repeat(40), [4, 5, 6]));
  assert.equal(await s.resolve('bbbbbbb', 'run'), id2);
});

test('rejects ids that could escape the store directory', async () => {
  const s = new Store(tmp());
  await assert.rejects(() => s.loadRun('../../etc/passwd'), /Invalid id/);
});

test('tolerates a torn final index line', async () => {
  const s = new Store(tmp());
  await s.saveRun(rec('c'.repeat(40), [1, 2, 3]));
  await fsp.appendFile(s.index, '{"type":"run","id":"broken');
  assert.equal((await s.entries()).length, 1);
});

test('concurrent saves do not lose index entries', async () => {
  const s = new Store(tmp());
  await Promise.all(Array.from({ length: 12 }, (_, i) => s.saveRun(rec(String(i).repeat(40).slice(0, 40), [i, i + 1, i + 2]))));
  assert.equal((await s.entries()).length, 12);
});

test('prune keeps the newest entries and deletes files', async () => {
  const s = new Store(tmp());
  const ids = [];
  for (let i = 0; i < 4; i++) ids.push(await s.saveRun(rec(String(i).repeat(40), [1, 2, 3])));
  assert.equal(await s.prune(1), 3);
  const left = await s.entries();
  assert.deepEqual(left.map((e) => e.id), [ids[3]]);
  assert.ok(!fs.existsSync(path.join(s.dir, 'runs', `${ids[0]}.json`)));
});
