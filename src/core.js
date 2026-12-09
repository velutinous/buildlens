// Orchestration shared by the CLI commands: materialise revisions, install,
// benchmark, store and compare. The user's checkout is fingerprinted before
// and after so any accidental change to it is detected and reported.
import path from 'node:path';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { WorktreeManager, resolveRev, commitInfo, repoRoot, isGitRepo, isDirty, checkoutFingerprint, changedFiles } from './git/git.js';
import { ensureInstalled } from './runner/install.js';
import { benchmark } from './runner/benchmark.js';
import { machineInfo, machineFingerprint, projectInfo, noiseWarnings } from './runner/environment.js';
import { compareBenchmarks } from './analysis/compare.js';
import { summarizePluginTrace } from './trace/chrome.js';
import { Store } from './store/store.js';
import { redactDeep } from './util/redact.js';

const require = createRequire(import.meta.url);
export const VERSION = require('../package.json').version;

export const WORKTREE_SPEC = '.';

export async function openContext({ cwd = process.cwd(), storeDir, keepWorktrees = false } = {}) {
  const git = await isGitRepo(cwd);
  const root = git ? await repoRoot(cwd) : path.resolve(cwd);
  const projectRel = path.relative(root, path.resolve(cwd));
  const store = new Store(storeDir ? path.resolve(storeDir) : path.join(root, '.buildlens'));
  return { cwd: path.resolve(cwd), git, root, projectRel, store, worktrees: git ? new WorktreeManager(root, { keep: keepWorktrees }) : null };
}

export async function prepareSide(ctx, spec, { adapter, configPath, install = 'auto', allowScripts = false, installTimeoutMs, signal, log = () => {}, label } = {}) {
  let root;
  let rev = null;
  if (spec === WORKTREE_SPEC) {
    root = ctx.cwd;
    if (ctx.git) {
      const sha = await resolveRev(ctx.root, 'HEAD').catch(() => null);
      rev = sha ? { ...(await commitInfo(ctx.root, sha)), dirty: await isDirty(ctx.root), workingTree: true } : { workingTree: true };
    }
    if (install !== 'never' && !fs.existsSync(path.join(root, 'node_modules'))) {
      throw new Error('The working tree has no node_modules. Install dependencies first (BuildLens does not install into your checkout).');
    }
  } else {
    if (!ctx.git) throw new Error(`"${spec}" looks like a git revision, but ${ctx.cwd} is not in a git repository`);
    const sha = await resolveRev(ctx.root, spec);
    rev = { ...(await commitInfo(ctx.root, sha)), spec };
    log(`materialising ${rev.short} (${rev.subject}) in a temporary worktree`);
    const wt = await ctx.worktrees.create(sha, { signal });
    root = path.join(wt, ctx.projectRel);
    const inst = await ensureInstalled(root, { policy: install, allowScripts, timeoutMs: installTimeoutMs, signal, log });
    rev.install = inst;
  }
  const det = adapter.detect(root, configPath);
  if (!det) {
    throw new Error(`No webpack config found in ${path.relative(ctx.root, root) || '.'}${configPath ? ` (looked for ${configPath})` : ''}. Pass --config.`);
  }
  return {
    label: label || (rev?.short ? `${rev.short}${rev.workingTree ? (rev.dirty ? '+dirty' : '') : ''}` : 'worktree'),
    root,
    configPath: det.configPath,
    rev,
    project: projectInfo(root, det.configPath),
  };
}

function attachPluginTimings(kindResult) {
  if (kindResult.pluginTrace) {
    try {
      kindResult.pluginTimings = summarizePluginTrace(kindResult.pluginTrace);
    } catch (e) {
      kindResult.pluginTimings = { error: e.message };
    }
    delete kindResult.pluginTrace;
    delete kindResult.pluginTraceFile;
  }
}

export function makeRunRecord(side, result, env, settings) {
  for (const k of Object.values(result.kinds)) attachPluginTimings(k);
  return redactDeep({
    schema: 'buildlens/run@1',
    createdAt: new Date().toISOString(),
    buildlens: VERSION,
    label: side.label,
    rev: side.rev,
    project: side.project,
    env,
    settings,
    notes: result.notes,
    failure: result.failure || null,
    toolVersion: result.kinds && Object.values(result.kinds)[0]?.samples.find((s) => s.ok)?.tool?.version,
    kinds: result.kinds,
  });
}

export function captureEnv(samplesLoads = []) {
  const machine = machineInfo();
  return { machine, fingerprint: machineFingerprint(machine), warnings: noiseWarnings(machine, samplesLoads) };
}

/**
 * Benchmark one or two specs. Two specs are interleaved.
 */
export async function runBench(ctx, specs, opts) {
  const { adapter, log = () => {} } = opts;
  const before = ctx.git ? await checkoutFingerprint(ctx.root) : null;
  try {
    const sides = [];
    for (const [i, spec] of specs.entries()) {
      sides.push(await prepareSide(ctx, spec, { ...opts, label: opts.labels?.[i] }));
    }
    if (sides.length === 2 && sides[0].label === sides[1].label) {
      sides[0].label += '-base';
      sides[1].label += '-head';
    }
    const settings = {
      kinds: opts.kinds,
      runs: opts.runs,
      warmup: opts.warmup,
      maxRuns: opts.maxRuns,
      timeoutMs: opts.timeoutMs,
      mode: opts.mode || null,
      forceFilesystemCache: !!opts.forceFilesystemCache,
      interleaved: sides.length > 1,
      install: opts.install,
      allowScripts: !!opts.allowScripts,
      configPath: sides[0].configPath,
      command: 'in-process webpack Node API, one fresh process per build (see docs/benchmark-methodology.md)',
      cachePolicy: describeCachePolicy(opts),
    };
    const result = await benchmark(sides, adapter, { ...opts, log });
    const loads = result.sides.flatMap((s) => Object.values(s.kinds).flatMap((k) => k.samples.map((x) => x.load).filter(Boolean)));
    const env = captureEnv(loads);
    const records = sides.map((side, i) => makeRunRecord(side, result.sides[i], env, settings));
    return { sides, records, env };
  } finally {
    if (ctx.worktrees && !ctx.worktrees.keep) await ctx.worktrees.cleanup();
    if (before) {
      const after = await checkoutFingerprint(ctx.root);
      if (after.digest !== before.digest && specs.includes(WORKTREE_SPEC)) {
        log('warning: files in your working tree changed during the run. A build of the working tree ran there, so its own outputs may be the cause; check `git status`.');
      } else if (after.digest !== before.digest) {
        // No build ran in the checkout, so this must never happen: fail loudly.
        throw new Error('BuildLens detected a change to your working tree during the run. Please report this bug. Your files were not intentionally modified; check `git status`.');
      }
    }
  }
}

export function describeCachePolicy(opts) {
  const parts = [];
  if ((opts.kinds || []).includes('cold')) parts.push('cold: isolated webpack cache directory deleted before every build');
  if ((opts.kinds || []).includes('warm')) parts.push('warm: cache primed by one unmeasured build of the same revision, then reused');
  parts.push(opts.forceFilesystemCache ? 'webpack filesystem cache forced on' : "project's own cache setting kept (only its directory is isolated)");
  parts.push('loader caches outside webpack (e.g. babel-loader cacheDirectory in node_modules/.cache) are not cleared');
  return parts.join('; ');
}

export async function compareRecords(ctx, baseRec, headRec, { kind, thresholds, adapter }) {
  let files = null;
  if (ctx.git && baseRec.rev?.sha && headRec.rev?.sha) {
    files = await changedFiles(ctx.root, baseRec.rev.sha, headRec.rev.sha).catch(() => null);
    if (files && ctx.projectRel) {
      const prefix = ctx.projectRel.split(path.sep).join('/') + '/';
      files = files.map((f) => ({ ...f, path: f.path.startsWith(prefix) ? f.path.slice(prefix.length) : f.path }));
    }
    if (files && headRec.rev.workingTree) files = null; // uncommitted edits are not in the diff
  }
  const cmp = compareBenchmarks(
    { label: baseRec.label, rev: baseRec.rev, env: baseRec.env, project: baseRec.project, notes: baseRec.notes, kinds: baseRec.kinds },
    { label: headRec.label, rev: headRec.rev, env: headRec.env, project: headRec.project, notes: headRec.notes, kinds: headRec.kinds },
    { kind, thresholds, changedFiles: files, adapter },
  );
  cmp.settings = headRec.settings;
  cmp.buildlens = VERSION;
  cmp.envWarnings = [...new Set([...(baseRec.env?.warnings || []), ...(headRec.env?.warnings || [])])];
  cmp.machine = headRec.env?.machine;
  return cmp;
}
