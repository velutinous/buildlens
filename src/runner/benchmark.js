// Controlled benchmark runner.
//
// Design (see docs/benchmark-methodology.md):
// - every build runs in a fresh Node process, so no in-memory state leaks
//   between runs;
// - cold runs delete the side's isolated persistent-cache directory first;
//   warm runs reuse a cache primed by an unmeasured build of the same side;
// - warm-up builds are run and discarded;
// - when two sides are measured they are interleaved (A B, B A, A B ...) so
//   slow drift in machine state (thermal, background load) hits both;
// - each build has a timeout; Ctrl-C cancels the current build and cleans up;
// - optional adaptive sampling adds runs while the result is inconclusive,
//   bounded by --max-runs and --budget.
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { run, TimeoutError } from './process.js';
import { loadSnapshot } from './environment.js';
import { compareMetric } from '../analysis/stats.js';

export const DEFAULT_BENCH = Object.freeze({
  runs: 5,
  warmup: 1,
  maxRuns: 5,
  kinds: ['cold'],
  timeoutMs: 10 * 60 * 1000,
  budgetMs: 0,
  forceFilesystemCache: false,
  pluginTrace: false,
});

export function sideTempDirs(base, label) {
  const dir = path.join(base, label.replace(/[^a-zA-Z0-9_-]/g, '_'));
  return { dir, cache: path.join(dir, 'cache'), out: path.join(dir, 'out'), results: path.join(dir, 'results') };
}

/**
 * Run a single build of one side and return {raw, meta}.
 */
export async function runOneBuild(side, adapter, { kind, index, warmup, tmp, timeoutMs, signal, pluginTracePath, forceFilesystemCache, mode, env }) {
  await fsp.mkdir(tmp.results, { recursive: true });
  const id = crypto.randomBytes(4).toString('hex');
  const resultPath = path.join(tmp.results, `${kind}-${index}-${id}.json`);
  const jobPath = path.join(tmp.results, `${kind}-${index}-${id}.job.json`);
  if (kind === 'cold') await fsp.rm(tmp.cache, { recursive: true, force: true });
  await fsp.rm(tmp.out, { recursive: true, force: true });
  const job = adapter.createJob({
    root: side.root,
    configPath: side.configPath,
    resultPath,
    outputPath: tmp.out,
    cacheDirectory: tmp.cache,
    forceFilesystemCache,
    mode,
    env,
    pluginTracePath,
  });
  await fsp.writeFile(jobPath, JSON.stringify(job));
  const startedAt = new Date().toISOString();
  const load = loadSnapshot();
  let r;
  let timedOut = false;
  try {
    r = await run(process.execPath, [adapter.workerPath, jobPath], {
      cwd: side.root,
      timeoutMs,
      signal,
      env: { ...process.env, NODE_ENV: process.env.NODE_ENV || (mode === 'development' ? 'development' : 'production') },
    });
  } catch (e) {
    if (e instanceof TimeoutError) timedOut = true;
    else throw e;
  }
  let raw = null;
  try {
    raw = JSON.parse(await fsp.readFile(resultPath, 'utf8'));
  } catch {
    raw = null;
  }
  await fsp.rm(resultPath, { force: true });
  await fsp.rm(jobPath, { force: true });
  if (timedOut) raw = { ok: false, failure: { kind: 'timeout', message: `Build exceeded ${Math.round(timeoutMs / 1000)} s and was stopped` } };
  const meta = {
    index,
    kind,
    warmup,
    startedAt,
    load,
    wallMs: r ? Math.round(r.wallMs * 100) / 100 : null,
    stderr: r ? r.stderr.slice(-2000) : '',
  };
  if (raw && !raw.ok && !raw.failure) raw.failure = { kind: 'unknown', message: meta.stderr };
  if (!raw && r) raw = { ok: false, failure: { kind: 'no-result', message: `worker exited ${r.code}: ${meta.stderr.slice(-800)}` } };
  return { raw, meta };
}

/**
 * Benchmark one or more sides.
 * sides: [{label, root, configPath, rev?}]
 * Returns {sides: [{label, kinds: {cold: {samples, graph}, warm: ...}}], log}
 */
export async function benchmark(sides, adapter, opts = {}) {
  const o = { ...DEFAULT_BENCH, ...opts };
  const log = o.log || (() => {});
  const tmpBase = o.tmpDir || (await fsp.mkdtemp(path.join(os.tmpdir(), 'buildlens-run-')));
  const deadline = o.budgetMs > 0 ? Date.now() + o.budgetMs : Infinity;
  const results = sides.map((s) => ({ label: s.label, kinds: {}, notes: [] }));
  const consecutiveFailures = sides.map(() => 0);
  const dead = sides.map(() => null);

  const doRun = async (si, kind, index, warmup) => {
    const side = sides[si];
    const tmp = sideTempDirs(tmpBase, `${side.label}-${kind}`);
    const { raw, meta } = await runOneBuild(side, adapter, {
      kind,
      index,
      warmup,
      tmp,
      timeoutMs: o.timeoutMs,
      signal: o.signal,
      forceFilesystemCache: o.forceFilesystemCache,
      mode: o.mode,
      env: o.env,
    });
    const sample = adapter.normalize(raw, meta);
    const k = (results[si].kinds[kind] ||= { samples: [], warmups: [], graph: null });
    if (raw && raw.ok && !k.graph) k.graph = adapter.graph(raw);
    if (warmup) k.warmups.push(sample);
    else k.samples.push(sample);
    if (!sample.ok) {
      consecutiveFailures[si]++;
      log(`  ${side.label} ${kind} #${index}${warmup ? ' (warm-up)' : ''}: FAILED (${sample.failure?.kind}) ${String(sample.failure?.message || '').split('\n')[0].slice(0, 200)}`);
      if (consecutiveFailures[si] >= 2) dead[si] = sample.failure;
    } else {
      consecutiveFailures[si] = 0;
      log(`  ${side.label} ${kind} #${index}${warmup ? ' (warm-up)' : ''}: ${Math.round(sample.wallMs)} ms wall, ${sample.counts.built}/${sample.counts.modules} modules built`);
    }
    return sample;
  };

  try {
    for (const kind of o.kinds) {
      log(`${kind} builds:`);
      if (kind === 'warm') {
        // prime each side's cache with an unmeasured build
        for (let si = 0; si < sides.length; si++) {
          if (dead[si]) continue;
          const tmp = sideTempDirs(tmpBase, `${sides[si].label}-warm`);
          await fsp.rm(tmp.cache, { recursive: true, force: true });
          const s = await doRun(si, 'warm-prime', 0, true);
          // move the prime sample into the warm bucket's warm-ups
          const pk = results[si].kinds['warm-prime'];
          delete results[si].kinds['warm-prime'];
          const wk = (results[si].kinds.warm ||= { samples: [], warmups: [], graph: null });
          wk.warmups.push({ ...s, kind: 'warm', primed: true });
          if (pk && pk.graph && !wk.graph) wk.graph = pk.graph;
          // the prime used the warm-prime dir; copy it to the warm dir
          const primeDir = sideTempDirs(tmpBase, `${sides[si].label}-warm-prime`);
          await fsp.rm(tmp.cache, { recursive: true, force: true });
          await fsp.mkdir(path.dirname(tmp.cache), { recursive: true });
          await fsp.cp(primeDir.cache, tmp.cache, { recursive: true }).catch(() => {});
          if (s.ok && s.cacheType !== 'filesystem') {
            results[si].notes.push(`warm builds: this config has no persistent cache (cache type "${s.cacheType}"), so a warm build starts from nothing, like a cold one. Use --force-fs-cache to measure with webpack's filesystem cache.`);
          }
        }
      }
      for (let w = 0; w < o.warmup; w++) {
        for (let si = 0; si < sides.length; si++) if (!dead[si]) await doRun(si, kind, w, true);
      }
      let i = 0;
      const pairs = () => {
        const order = sides.map((_, si) => si);
        return i % 2 === 0 ? order : order.reverse();
      };
      const target = () => o.runs;
      while (i < target()) {
        for (const si of pairs()) if (!dead[si]) await doRun(si, kind, i, false);
        i++;
        if (Date.now() > deadline) {
          log('time budget reached; stopping sampling');
          break;
        }
      }
      // adaptive extension: only meaningful when comparing exactly two sides
      if (sides.length === 2 && o.maxRuns > o.runs && !dead[0] && !dead[1]) {
        const metric = (si) => results[si].kinds[kind].samples.filter((s) => s.ok).map((s) => s.wallMs);
        while (i < o.maxRuns && Date.now() < deadline) {
          const c = compareMetric(metric(0), metric(1), o.thresholds);
          if (c.verdict !== 'inconclusive') break;
          log(`  result inconclusive after ${i} runs per side; adding a run (max ${o.maxRuns})`);
          for (const si of pairs()) await doRun(si, kind, i, false);
          i++;
        }
      }
      if (o.pluginTrace) {
        for (let si = 0; si < sides.length; si++) {
          if (dead[si]) continue;
          const tmp = sideTempDirs(tmpBase, `${sides[si].label}-trace`);
          const tracePath = path.join(tmp.dir, 'events.json');
          await fsp.mkdir(tmp.dir, { recursive: true });
          const { raw } = await runOneBuild(sides[si], adapter, { kind: 'cold', index: 0, warmup: true, tmp, timeoutMs: o.timeoutMs, signal: o.signal, pluginTracePath: tracePath, forceFilesystemCache: o.forceFilesystemCache, mode: o.mode, env: o.env });
          if (raw && raw.ok) {
            try {
              results[si].kinds[kind].pluginTraceFile = tracePath;
              results[si].kinds[kind].pluginTrace = await fsp.readFile(tracePath, 'utf8');
            } catch {
              results[si].notes.push('plugin trace was requested but webpack did not write it');
            }
          }
        }
      }
    }
  } finally {
    if (!o.keepTemp) await fsp.rm(tmpBase, { recursive: true, force: true }).catch(() => {});
  }
  sides.forEach((s, si) => {
    if (dead[si]) results[si].failure = dead[si];
  });
  return { sides: results };
}
