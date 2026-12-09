// Small filesystem helpers: atomic writes and an exclusive lock file.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

export async function writeFileAtomic(file, data) {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  await fsp.writeFile(tmp, data);
  await fsp.rename(tmp, file);
}

export async function writeJsonAtomic(file, value) {
  await writeFileAtomic(file, JSON.stringify(value, null, 1) + '\n');
}

export async function readJson(file) {
  return JSON.parse(await fsp.readFile(file, 'utf8'));
}

export async function exists(p) {
  try {
    await fsp.access(p);
    return true;
  } catch {
    return false;
  }
}

/**
 * Hold an exclusive lock (O_EXCL lock file) while fn runs. Stale locks older
 * than staleMs (owner crashed) are broken.
 */
export async function withLock(lockFile, fn, { timeoutMs = 10000, staleMs = 60000 } = {}) {
  await fsp.mkdir(path.dirname(lockFile), { recursive: true });
  const start = Date.now();
  let handle;
  for (;;) {
    try {
      handle = await fsp.open(lockFile, 'wx');
      await handle.writeFile(String(process.pid));
      break;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      try {
        const st = await fsp.stat(lockFile);
        if (Date.now() - st.mtimeMs > staleMs) {
          await fsp.rm(lockFile, { force: true });
          continue;
        }
      } catch {
        continue;
      }
      if (Date.now() - start > timeoutMs) throw new Error(`Timed out waiting for lock ${lockFile}`);
      await new Promise((r) => setTimeout(r, 50));
    }
  }
  try {
    return await fn();
  } finally {
    await handle.close().catch(() => {});
    await fsp.rm(lockFile, { force: true });
  }
}

export function sha256File(file) {
  try {
    return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  } catch {
    return null;
  }
}

export function sha256(text) {
  return crypto.createHash('sha256').update(text).digest('hex');
}
