// Command-line interface.
import { parseArgs } from 'node:util';
import path from 'node:path';
import fsp from 'node:fs/promises';
import fs from 'node:fs';
import { getAdapter } from './adapters/webpack/index.js';
import { openContext, runBench, compareRecords, VERSION, WORKTREE_SPEC } from './core.js';
import { renderTerminal, renderMarkdown, bold, dim, red, green, yellow, ms } from './report/text.js';
import { renderHtml } from './report/html.js';
import { sampleToChromeTrace } from './trace/chrome.js';
import { importStatsFiles } from './trace/stats-import.js';
import { runBisect, planBisect } from './bisect/bisect.js';
import { machineInfo, noiseWarnings, loadSnapshot } from './runner/environment.js';
import { isGitRepo, isDirty } from './git/git.js';
import { CancelledError } from './runner/process.js';
import { DEFAULT_THRESHOLDS, summarize } from './analysis/stats.js';
import { writeFileAtomic } from './util/fsx.js';

const HELP = `BuildLens ${VERSION}: find and explain webpack build-time changes between commits.

Usage
  buildlens compare <base> [head]     Benchmark two revisions and explain the difference
                                      (head defaults to "." = your working tree as it is)
  buildlens bench [rev]               Benchmark one revision and store the result
  buildlens compare-runs <a> <b>      Compare two stored runs (ids, prefixes or commits)
  buildlens bisect --good <rev> --bad <rev> --allow-bisect
                                      Find the first commit with a regression (bounded)
  buildlens report [id|latest|file]   Re-render a stored comparison (html, md, text, json)
  buildlens history                   List stored runs and comparisons
  buildlens trace <run-id> -o f.json  Export a run as a Chrome trace (Perfetto)
  buildlens import <stats.json...>    Analyse existing \`webpack --profile --json\` output
  buildlens prune --keep <n>          Delete old stored results
  buildlens doctor                    Check the environment for benchmarking

Benchmark options
  --runs <n>            measured builds per side and kind (default 5)
  --warmup <n>          discarded warm-up builds per side (default 1)
  --max-runs <n>        keep adding runs while the verdict is inconclusive (default = --runs)
  --kind <k>            cold | warm | both (default cold)
  --config <path>       webpack config (default: auto-detect)
  --mode <m>            override webpack mode (production | development)
  --install <policy>    auto | always | never | "<command>" for revisions in worktrees (default auto)
  --allow-scripts       let installs run lifecycle scripts (off by default: untrusted code)
  --force-fs-cache      use webpack's filesystem cache even if the config does not
  --plugin-trace        one extra, unmeasured build with webpack's ProfilingPlugin for per-plugin times
  --timeout <s>         per-build timeout in seconds (default 600)
  --budget <min>        overall time budget in minutes (default none)
  --threshold-ms <n>    minimum absolute change to call material (default ${DEFAULT_THRESHOLDS.minAbsMs})
  --threshold-pct <n>   minimum relative change in % (default ${DEFAULT_THRESHOLDS.minRelPct})
  --alpha <p>           significance level (default ${DEFAULT_THRESHOLDS.alpha})

Output options
  --format <f>          text | markdown | json (stdout; default text)
  --out <dir>           where to write report.html / comparison.json (default .buildlens/reports/<id>)
  --no-html             skip the HTML report
  --no-save             do not store results in history
  --store <dir>         history directory (default <repo>/.buildlens)
  --fail-on-regression  exit 1 when the verdict is a regression (for CI)
  --keep-worktrees      keep temporary worktrees for inspection
  -C, --cwd <dir>       project directory (default .)
  -q, --quiet           less progress output
  -h, --help            show this help; -v, --version print the version

Exit codes: 0 done, 1 regression (with --fail-on-regression), 2 error, 130 cancelled.
Docs: https://github.com/velutinous/buildlens`;

const OPTIONS = {
  runs: { type: 'string' },
  warmup: { type: 'string' },
  'max-runs': { type: 'string' },
  kind: { type: 'string' },
  config: { type: 'string' },
  mode: { type: 'string' },
  install: { type: 'string' },
  'allow-scripts': { type: 'boolean' },
  'force-fs-cache': { type: 'boolean' },
  'plugin-trace': { type: 'boolean' },
  timeout: { type: 'string' },
  budget: { type: 'string' },
  'threshold-ms': { type: 'string' },
  'threshold-pct': { type: 'string' },
  alpha: { type: 'string' },
  format: { type: 'string' },
  out: { type: 'string', short: 'o' },
  'no-html': { type: 'boolean' },
  'no-save': { type: 'boolean' },
  store: { type: 'string' },
  'fail-on-regression': { type: 'boolean' },
  'keep-worktrees': { type: 'boolean' },
  cwd: { type: 'string', short: 'C' },
  quiet: { type: 'boolean', short: 'q' },
  help: { type: 'boolean', short: 'h' },
  version: { type: 'boolean', short: 'v' },
  good: { type: 'string' },
  bad: { type: 'string' },
  'allow-bisect': { type: 'boolean' },
  'max-steps': { type: 'string' },
  keep: { type: 'string' },
  label: { type: 'string' },
  limit: { type: 'string' },
  side: { type: 'string' },
};

function int(v, name, { min = 0, max = Infinity } = {}) {
  if (v === undefined) return undefined;
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max || Math.floor(n) !== n) throw usage(`--${name} must be an integer between ${min} and ${max}`);
  return n;
}

function num(v, name, { min = 0, max = Infinity } = {}) {
  if (v === undefined) return undefined;
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) throw usage(`--${name} must be a number between ${min} and ${max}`);
  return n;
}

function usage(msg) {
  const e = new Error(msg);
  e.usage = true;
  return e;
}

export function benchOptions(v) {
  const runs = int(v.runs, 'runs', { min: 1, max: 200 }) ?? 5;
  const kind = v.kind || 'cold';
  if (!['cold', 'warm', 'both'].includes(kind)) throw usage('--kind must be cold, warm or both');
  const mode = v.mode;
  if (mode && !['production', 'development', 'none'].includes(mode)) throw usage('--mode must be production, development or none');
  const thresholds = {
    minAbsMs: num(v['threshold-ms'], 'threshold-ms', { min: 0 }) ?? DEFAULT_THRESHOLDS.minAbsMs,
    minRelPct: num(v['threshold-pct'], 'threshold-pct', { min: 0, max: 1000 }) ?? DEFAULT_THRESHOLDS.minRelPct,
    alpha: num(v.alpha, 'alpha', { min: 0.0001, max: 0.5 }) ?? DEFAULT_THRESHOLDS.alpha,
  };
  return {
    runs,
    warmup: int(v.warmup, 'warmup', { min: 0, max: 20 }) ?? 1,
    maxRuns: Math.max(runs, int(v['max-runs'], 'max-runs', { min: 1, max: 500 }) ?? runs),
    kinds: kind === 'both' ? ['cold', 'warm'] : [kind],
    configPath: v.config,
    mode,
    install: v.install || 'auto',
    allowScripts: !!v['allow-scripts'],
    forceFilesystemCache: !!v['force-fs-cache'],
    pluginTrace: !!v['plugin-trace'],
    timeoutMs: (num(v.timeout, 'timeout', { min: 1, max: 86400 }) ?? 600) * 1000,
    installTimeoutMs: 15 * 60 * 1000,
    budgetMs: (num(v.budget, 'budget', { min: 0.1, max: 10080 }) ?? 0) * 60000,
    thresholds,
  };
}

async function writeOutputs(ctx, cmp, values, log) {
  const outDir = values.out ? path.resolve(values.out) : path.join(ctx.store.dir, 'reports', cmp.id || 'unsaved');
  await fsp.mkdir(outDir, { recursive: true });
  await writeFileAtomic(path.join(outDir, 'comparison.json'), JSON.stringify(cmp, null, 1));
  await writeFileAtomic(path.join(outDir, 'summary.md'), renderMarkdown(cmp));
  let html = null;
  if (!values['no-html']) {
    html = path.join(outDir, 'report.html');
    await writeFileAtomic(html, renderHtml(cmp));
  }
  log(dim(`wrote ${displayPath(outDir)}/{comparison.json,summary.md${html ? ',report.html' : ''}}`));
  return { outDir, html };
}

function emit(cmp, values, paths) {
  const fmt = values.format || 'text';
  if (fmt === 'json') process.stdout.write(JSON.stringify(cmp, null, 1) + '\n');
  else if (fmt === 'markdown' || fmt === 'md') process.stdout.write(renderMarkdown(cmp) + '\n');
  else if (fmt === 'text') process.stdout.write(renderTerminal(cmp, { reportPath: paths?.html ? displayPath(paths.html) : null }) + '\n');
  else throw usage('--format must be text, markdown or json');
}

function exitFor(cmp, values) {
  return values['fail-on-regression'] && cmp.verdict === 'regression' ? 1 : 0;
}

export async function main(argv = process.argv.slice(2)) {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true, strict: true });
  } catch (e) {
    process.stderr.write(`${e.message}\n\nRun "buildlens --help" for usage.\n`);
    return 2;
  }
  const { values, positionals } = parsed;
  if (values.version) {
    process.stdout.write(`${VERSION}\n`);
    return 0;
  }
  const [cmd, ...args] = positionals;
  if (values.help || !cmd || cmd === 'help') {
    process.stdout.write(HELP + '\n');
    return cmd || values.help ? 0 : 2;
  }
  const quiet = !!values.quiet || values.format === 'json' || values.format === 'markdown' || values.format === 'md';
  const log = (s) => {
    if (!quiet) process.stderr.write(s + '\n');
  };
  const ac = new AbortController();
  const onSig = () => {
    if (ac.signal.aborted) process.exit(130);
    process.stderr.write('\nCancelling: stopping the current build and cleaning up (Ctrl-C again to force)...\n');
    ac.abort();
  };
  process.on('SIGINT', onSig);
  process.on('SIGTERM', onSig);
  try {
    const adapter = getAdapter('webpack');
    const ctx = await openContext({ cwd: values.cwd, storeDir: values.store, keepWorktrees: !!values['keep-worktrees'] });
    switch (cmd) {
      case 'compare': {
        if (!args.length || args.length > 2) throw usage('compare needs <base> [head]');
        const o = benchOptions(values);
        const [base, head = WORKTREE_SPEC] = args;
        log(bold(`BuildLens ${VERSION}: comparing ${base} → ${head === WORKTREE_SPEC ? 'working tree' : head}`));
        const { records } = await runBench(ctx, [base, head], { ...o, adapter, signal: ac.signal, log });
        let ids = [null, null];
        if (!values['no-save']) ids = [await ctx.store.saveRun(records[0]), await ctx.store.saveRun(records[1])];
        let code = 0;
        for (const kind of o.kinds) {
          const cmp = await compareRecords(ctx, records[0], records[1], { kind, thresholds: o.thresholds, adapter });
          if (!values['no-save']) await ctx.store.saveComparison(cmp, { baseRunId: ids[0], headRunId: ids[1] });
          const paths = await writeOutputs(ctx, cmp, o.kinds.length > 1 && values.out ? { ...values, out: path.join(values.out, kind) } : values, log);
          emit(cmp, values, paths);
          code = Math.max(code, exitFor(cmp, values));
        }
        return code;
      }
      case 'bench': {
        if (args.length > 1) throw usage('bench takes at most one revision');
        const o = benchOptions(values);
        const spec = args[0] || WORKTREE_SPEC;
        const { records } = await runBench(ctx, [spec], { ...o, adapter, signal: ac.signal, log, labels: values.label ? [values.label] : undefined });
        const rec = records[0];
        if (!values['no-save']) rec.id = await ctx.store.saveRun(rec);
        if (values.format === 'json') {
          process.stdout.write(JSON.stringify(rec, null, 1) + '\n');
          return rec.failure ? 2 : 0;
        }
        process.stdout.write(renderRunSummary(rec) + '\n');
        return rec.failure ? 2 : 0;
      }
      case 'compare-runs': {
        if (args.length !== 2) throw usage('compare-runs needs two run ids');
        const o = benchOptions(values);
        const a = await ctx.store.loadRun(await ctx.store.resolve(args[0], 'run'));
        const b = await ctx.store.loadRun(await ctx.store.resolve(args[1], 'run'));
        const kinds = o.kinds.filter((k) => a.kinds[k] && b.kinds[k]);
        const shared = kinds.length ? kinds : Object.keys(a.kinds).filter((k) => b.kinds[k]);
        if (!shared.length) throw new Error('The two runs have no build kind in common');
        let code = 0;
        for (const kind of shared) {
          const cmp = await compareRecords(ctx, a, b, { kind, thresholds: o.thresholds, adapter });
          if (!values['no-save']) await ctx.store.saveComparison(cmp, { baseRunId: a.id, headRunId: b.id });
          const paths = await writeOutputs(ctx, cmp, values, log);
          emit(cmp, values, paths);
          code = Math.max(code, exitFor(cmp, values));
        }
        return code;
      }
      case 'report': {
        const target = args[0] || 'latest';
        let cmp;
        if (target.endsWith('.json') && fs.existsSync(target)) cmp = JSON.parse(await fsp.readFile(target, 'utf8'));
        else cmp = await ctx.store.loadComparison(await ctx.store.resolve(target, 'comparison'));
        const fmt = values.format || 'html';
        let text;
        if (fmt === 'html') text = renderHtml(cmp);
        else if (fmt === 'markdown' || fmt === 'md') text = renderMarkdown(cmp);
        else if (fmt === 'json') text = JSON.stringify(cmp, null, 1);
        else if (fmt === 'text') text = renderTerminal(cmp);
        else throw usage('--format must be html, markdown, text or json');
        if (values.out) {
          await writeFileAtomic(path.resolve(values.out), text);
          log(`wrote ${values.out}`);
        } else process.stdout.write(text + '\n');
        return 0;
      }
      case 'history': {
        const entries = await ctx.store.entries();
        const limit = int(values.limit, 'limit', { min: 1 }) ?? 30;
        if (values.format === 'json') {
          process.stdout.write(JSON.stringify(entries.slice(-limit), null, 1) + '\n');
          return 0;
        }
        process.stdout.write(renderHistory(entries.slice(-limit)) + '\n');
        return 0;
      }
      case 'trace': {
        if (!args[0]) throw usage('trace needs a run id');
        const rec = await ctx.store.loadRun(await ctx.store.resolve(args[0], 'run'));
        const kind = values.kind && values.kind !== 'both' ? values.kind : Object.keys(rec.kinds)[0];
        const samples = (rec.kinds[kind]?.samples || []).filter((s) => s.ok);
        if (!samples.length) throw new Error(`Run has no successful ${kind} samples`);
        const med = summarize(samples.map((s) => s.wallMs)).median;
        const sample = samples.reduce((best, s) => (Math.abs(s.wallMs - med) < Math.abs(best.wallMs - med) ? s : best));
        const trace = sampleToChromeTrace(sample, { label: `${rec.label} ${kind} #${sample.index}` });
        const out = values.out || `${rec.id}-${kind}.trace.json`;
        await writeFileAtomic(path.resolve(out), JSON.stringify(trace));
        process.stdout.write(`wrote ${out} (open it in https://ui.perfetto.dev or chrome://tracing)\n`);
        return 0;
      }
      case 'import': {
        if (!args.length) throw usage('import needs one or more stats.json files');
        const rec = await importStatsFiles(args.map((a) => path.resolve(a)), { label: values.label || path.basename(args[0]), adapter });
        if (!values['no-save']) rec.id = await ctx.store.saveRun(rec);
        process.stdout.write(renderRunSummary(rec) + '\n');
        return 0;
      }
      case 'bisect': {
        if (!values.good || !values.bad) throw usage('bisect needs --good <rev> and --bad <rev>');
        const o = benchOptions({ runs: '5', 'max-runs': values['max-runs'] || String(Math.max(10, Number(values.runs || 5) * 2)), ...values });
        const plan = await planBisect(ctx, { good: values.good, bad: values.bad, maxSteps: int(values['max-steps'], 'max-steps', { min: 1, max: 30 }) ?? 8 });
        if (o.runs < 4) log(yellow('note: with fewer than 4 runs per commit the permutation test cannot reach p < 0.05, so no probe can be classified as a regression.'));
        if (!values['allow-bisect']) {
          process.stdout.write(
            `${bold('Bisection plan (not started)')}\n` +
              `  ${plan.candidates} commits between ${plan.good.short} (good) and ${plan.bad.short} (bad), first-parent history\n` +
              `  up to ${plan.steps} probe commits plus the bad endpoint; each is built ${o.runs} times (up to ${o.maxRuns} if inconclusive)\n` +
              `  interleaved with the good commit, so every probe costs about ${2 * o.runs} to ${2 * o.maxRuns} builds\n` +
              `  each probe checks out a temporary worktree and installs dependencies (${o.install})\n` +
              `  your checkout and uncommitted work are not touched\n\n` +
              `Bisection runs builds of every probed commit, which executes that commit's code.\n` +
              `Re-run with --allow-bisect to start${o.budgetMs ? '' : ' (consider --budget <minutes>)'}.\n`,
          );
          return 0;
        }
        const res = await runBisect(ctx, plan, { ...o, adapter, signal: ac.signal, log });
        if (!values['no-save']) await ctx.store.init();
        const outDir = values.out ? path.resolve(values.out) : path.join(ctx.store.dir, 'bisect', new Date().toISOString().replace(/[:.]/g, '-'));
        await fsp.mkdir(outDir, { recursive: true });
        await writeFileAtomic(path.join(outDir, 'bisect.json'), JSON.stringify(res, null, 1));
        if (res.comparison) {
          await writeFileAtomic(path.join(outDir, 'report.html'), renderHtml(res.comparison, { bisect: res }));
          await writeFileAtomic(path.join(outDir, 'summary.md'), renderMarkdown(res.comparison));
        }
        process.stdout.write(renderBisect(res) + `\n${dim(`wrote ${displayPath(outDir)}`)}\n`);
        return res.status === 'found' ? 0 : 2;
      }
      case 'prune': {
        const keep = int(values.keep, 'keep', { min: 0 });
        if (keep === undefined) throw usage('prune needs --keep <n>');
        const n = await ctx.store.prune(keep);
        process.stdout.write(`removed ${n} stored result(s)\n`);
        return 0;
      }
      case 'doctor':
        process.stdout.write((await doctor(ctx, adapter, values)) + '\n');
        return 0;
      default:
        throw usage(`Unknown command "${cmd}"`);
    }
  } catch (e) {
    if (e instanceof CancelledError || ac.signal.aborted) {
      process.stderr.write('Cancelled. Temporary worktrees were removed; your checkout was not modified.\n');
      return 130;
    }
    if (e.usage) {
      process.stderr.write(`${e.message}\n\nRun "buildlens --help" for usage.\n`);
      return 2;
    }
    process.stderr.write(red(`error: ${e.message}`) + '\n');
    if (process.env.BUILDLENS_DEBUG) process.stderr.write(e.stack + '\n');
    return 2;
  } finally {
    process.off('SIGINT', onSig);
    process.off('SIGTERM', onSig);
  }
}

export function renderRunSummary(rec) {
  const out = [bold(`Run ${rec.id || '(unsaved)'}: ${rec.label}`)];
  if (rec.rev?.subject) out.push(dim(`  ${rec.rev.sha?.slice(0, 12) || ''} ${rec.rev.subject}`));
  for (const [kind, k] of Object.entries(rec.kinds)) {
    const okS = k.samples.filter((s) => s.ok);
    const s = summarize(okS.map((x) => x.wallMs));
    const label = kind === 'imported' ? 'webpack-reported time' : 'wall time';
    out.push(`  ${kind}: ${okS.length}/${k.samples.length} ok, median ${label} ${ms(s.median)} (robust spread ±${((s.rcv || 0) * 100).toFixed(1)}%, min ${ms(s.min)}, max ${ms(s.max)})`);
    const first = okS[0];
    if (first) {
      out.push(dim(`    ${first.counts.modules} modules, ${first.counts.built} built, ${first.counts.cached} restored from cache; webpack ${first.tool?.version}`));
      const top = [...(first.modules || [])].filter((m) => m.total).sort((a, b) => b.total - a.total).slice(0, 5);
      if (top.length) out.push(dim(`    slowest modules: ${top.map((m) => `${m.name} ${Math.round(m.total)} ms`).join(', ')}`));
    }
  }
  for (const n of rec.notes || []) out.push(yellow(`  ! ${n}`));
  if (rec.failure) out.push(red(`  ! failed: ${rec.failure.kind}: ${String(rec.failure.message).split('\n')[0]}`));
  return out.join('\n');
}

function renderHistory(entries) {
  if (!entries.length) return 'No stored results yet. Run `buildlens bench` or `buildlens compare <base>`.';
  const out = [bold('History') + dim('  (newest last)')];
  for (const e of entries) {
    if (e.type === 'run') {
      const kinds = Object.entries(e.kinds || {})
        .map(([k, v]) => `${k} ${ms(v.median)} ±${((v.rcv || 0) * 100).toFixed(1)}% (n=${v.n})`)
        .join(', ');
      out.push(`  ${dim(e.createdAt.slice(0, 16).replace('T', ' '))}  run  ${e.id}  ${(e.rev?.short || e.label || '').padEnd(10)} ${kinds}${e.rev?.dirty ? yellow(' dirty') : ''}`);
    } else {
      const v = e.verdict === 'regression' ? red(e.verdict) : e.verdict === 'improvement' ? green(e.verdict) : e.verdict;
      out.push(`  ${dim(e.createdAt.slice(0, 16).replace('T', ' '))}  cmp  ${e.id}  ${e.base} → ${e.head} (${e.kind}) ${v}${e.deltaMs != null ? ` ${e.deltaMs >= 0 ? '+' : ''}${Math.round(e.deltaMs)} ms` : ''}`);
    }
  }
  return out.join('\n');
}

function renderBisect(res) {
  const out = [bold('Bisection')];
  for (const p of res.probes) {
    const v = p.verdict === 'regression' ? red('regressed') : p.verdict === 'no-material-change' || p.verdict === 'improvement' ? green('ok') : yellow(p.verdict);
    out.push(`  ${p.short} ${v.padEnd(12)} ${p.medianMs != null ? ms(p.medianMs) : ''} ${dim(p.subject || '')}`);
  }
  if (res.status === 'found') {
    out.push('');
    out.push(bold(`First observed regression: ${res.first.short} ${res.first.subject}`));
    out.push(dim(`  under: ${res.conditions}`));
  } else {
    out.push('');
    out.push(yellow(`No conclusion: ${res.reason}`));
  }
  return out.join('\n');
}

async function doctor(ctx, adapter, values) {
  const out = [bold(`BuildLens ${VERSION} doctor`)];
  const m = machineInfo();
  const ok = (s) => `  ${green('ok')}   ${s}`;
  const warn = (s) => `  ${yellow('warn')} ${s}`;
  const bad = (s) => `  ${red('fail')} ${s}`;
  const major = Number(process.versions.node.split('.')[0]);
  out.push(major >= 20 ? ok(`Node ${process.version}`) : bad(`Node ${process.version}: BuildLens needs Node 20 or newer`));
  out.push(ok(`${m.cpuModel} x${m.cpuCount}, ${m.totalMemMb} MB RAM, ${m.platform}/${m.arch}`));
  out.push((await isGitRepo(ctx.cwd)) ? ok(`git repository at ${ctx.root}`) : warn('not a git repository: only `bench` of the working tree and `import` work'));
  if (ctx.git && (await isDirty(ctx.root))) out.push(warn('working tree has uncommitted changes (they are measured only when you benchmark ".")'));
  const det = adapter.detect(ctx.cwd, values.config);
  out.push(det ? ok(`webpack config: ${det.configPath}`) : warn('no webpack config found here (use --config)'));
  try {
    const { createRequire } = await import('node:module');
    const v = createRequire(path.join(ctx.cwd, 'package.json'))('webpack/package.json').version;
    out.push(Number(v.split('.')[0]) === 5 ? ok(`webpack ${v}`) : bad(`webpack ${v}: only webpack 5 is supported`));
  } catch {
    out.push(warn('webpack is not installed in this project'));
  }
  const load = loadSnapshot();
  out.push(load.load1 > m.cpuCount * 0.5 ? warn(`load average ${load.load1} on ${m.cpuCount} CPUs: close other work for steadier timings`) : ok(`load average ${load.load1}`));
  for (const w of noiseWarnings(m, [load])) out.push(warn(w));
  return out.join('\n');
}

function displayPath(p) {
  const rel = path.relative(process.cwd(), p);
  return !rel ? '.' : rel.startsWith('..') || path.isAbsolute(rel) ? p : rel;
}
