// Historical result storage. Plain JSON files plus an append-only index, so
// results are diffable, greppable and survive tool upgrades. Writes are
// atomic (temp file + rename) and index appends are serialised by a lock.
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { writeJsonAtomic, readJson, withLock, exists } from '../util/fsx.js';
import { summarize } from '../analysis/stats.js';

export const STORE_VERSION = 1;

export class Store {
  constructor(dir) {
    this.dir = dir;
    this.index = path.join(dir, 'index.jsonl');
    this.lock = path.join(dir, '.lock');
  }

  static newId(prefix) {
    const t = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-');
    return `${prefix}-${t}-${crypto.randomBytes(3).toString('hex')}`;
  }

  async init() {
    await fsp.mkdir(path.join(this.dir, 'runs'), { recursive: true });
    await fsp.mkdir(path.join(this.dir, 'comparisons'), { recursive: true });
    const meta = path.join(this.dir, 'store.json');
    if (!(await exists(meta))) await writeJsonAtomic(meta, { version: STORE_VERSION, createdAt: new Date().toISOString() });
    const gi = path.join(this.dir, '.gitignore');
    if (!(await exists(gi))) await fsp.writeFile(gi, '# BuildLens results (machine-specific)\n*\n');
  }

  async _append(entry) {
    await withLock(this.lock, async () => {
      await fsp.appendFile(this.index, JSON.stringify(entry) + '\n');
    });
  }

  async saveRun(record) {
    await this.init();
    const id = record.id || Store.newId('run');
    record.id = id;
    await writeJsonAtomic(path.join(this.dir, 'runs', `${id}.json`), record);
    const kinds = {};
    for (const [k, v] of Object.entries(record.kinds || {})) {
      const okS = v.samples.filter((s) => s.ok);
      const s = summarize(okS.map((x) => x.wallMs));
      kinds[k] = { n: s.n, median: s.median ?? null, rcv: s.rcv ?? null, failed: v.samples.length - okS.length };
    }
    await this._append({
      type: 'run',
      id,
      createdAt: record.createdAt,
      label: record.label,
      rev: record.rev ? { sha: record.rev.sha, short: record.rev.short, subject: record.rev.subject, dirty: !!record.rev.dirty } : null,
      machine: record.env?.fingerprint,
      tool: record.toolVersion,
      kinds,
    });
    return id;
  }

  async saveComparison(cmp, { baseRunId, headRunId } = {}) {
    await this.init();
    const id = cmp.id || Store.newId('cmp');
    cmp.id = id;
    await writeJsonAtomic(path.join(this.dir, 'comparisons', `${id}.json`), cmp);
    const total = cmp.metrics.find((m) => m.primary);
    await this._append({
      type: 'comparison',
      id,
      createdAt: cmp.createdAt,
      kind: cmp.kind,
      base: cmp.base.rev?.short || cmp.base.label,
      head: cmp.head.rev?.short || cmp.head.label,
      baseRunId,
      headRunId,
      verdict: total.verdict,
      deltaMs: total.delta ?? null,
      relPct: total.relPct ?? null,
    });
    return id;
  }

  async entries({ type } = {}) {
    let text;
    try {
      text = await fsp.readFile(this.index, 'utf8');
    } catch (e) {
      if (e.code === 'ENOENT') return [];
      throw e;
    }
    const out = [];
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      try {
        const e = JSON.parse(line);
        if (!type || e.type === type) out.push(e);
      } catch {
        // a torn final line from a crash: skip it, keep the rest
      }
    }
    return out;
  }

  async loadRun(id) {
    return readJson(path.join(this.dir, 'runs', `${safeId(id)}.json`));
  }

  async loadComparison(id) {
    return readJson(path.join(this.dir, 'comparisons', `${safeId(id)}.json`));
  }

  /** Resolve a unique id prefix ("latest" = newest of that type). */
  async resolve(prefix, type) {
    const all = await this.entries({ type });
    if (prefix === 'latest') {
      if (!all.length) throw new Error(`No stored ${type}s yet`);
      return all[all.length - 1].id;
    }
    const m = all.filter((e) => e.id === prefix || e.id.startsWith(prefix) || (e.rev && (e.rev.sha === prefix || e.rev.short === prefix)));
    const ids = [...new Set(m.map((e) => e.id))];
    if (!ids.length) throw new Error(`No stored ${type} matches "${prefix}"`);
    if (ids.length > 1 && !ids.includes(prefix)) {
      // a commit benchmarked several times: take the newest
      if (m.every((e) => e.rev && (e.rev.sha === prefix || e.rev.short === prefix))) return ids[ids.length - 1];
      throw new Error(`"${prefix}" is ambiguous: ${ids.slice(0, 5).join(', ')}`);
    }
    return ids.includes(prefix) ? prefix : ids[0];
  }

  /** Delete all but the newest `keep` runs and comparisons. */
  async prune(keep) {
    return withLock(this.lock, async () => {
      const all = await this.entries();
      const drop = new Set();
      for (const type of ['run', 'comparison']) {
        const list = all.filter((e) => e.type === type);
        list.slice(0, Math.max(0, list.length - keep)).forEach((e) => drop.add(e.id));
      }
      for (const id of drop) {
        await fsp.rm(path.join(this.dir, id.startsWith('run') ? 'runs' : 'comparisons', `${safeId(id)}.json`), { force: true });
      }
      const kept = all.filter((e) => !drop.has(e.id));
      const tmp = this.index + '.tmp';
      await fsp.writeFile(tmp, kept.map((e) => JSON.stringify(e)).join('\n') + (kept.length ? '\n' : ''));
      await fsp.rename(tmp, this.index);
      return drop.size;
    });
  }
}

function safeId(id) {
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw new Error(`Invalid id: ${id}`);
  return id;
}
