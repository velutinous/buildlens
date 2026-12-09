# Architecture

BuildLens is a Node.js command-line tool with no runtime dependencies (about 4,700 lines). It drives the user's own webpack in child processes; it never bundles or replaces it.

```
 buildlens compare base head
        │
        ▼
 src/cli.js ── parses options, writes outputs, exit codes
        │
 src/core.js ── openContext → prepareSide ×2 → runBench → compareRecords
        │            │
        │            ├─ src/git/git.js        revision validation, worktrees in the OS temp dir,
        │            │                         checkout fingerprint before/after
        │            └─ src/runner/install.js  npm/pnpm/yarn install in worktrees (--ignore-scripts)
        ▼
 src/runner/benchmark.js ── warm-ups, interleaved A/B runs, cold/warm, adaptive extra runs, budget
        │
        ▼ one build = one fresh process (src/runner/process.js: process group, timeout, cancel)
 src/adapters/webpack/worker.cjs ── loads the project's webpack + config, applies recorded overrides
        │   └─ plugin.cjs ── hook timestamps, module intervals, processAssets stages, cache lookups
        ▼ raw JSON result
 src/trace/normalize.js ── sample: phases, stages, spans, modules (+ concurrency-adjusted share),
        │                   cache, resources; graph extraction
        ▼
 src/store/store.js ── .buildlens/runs, .buildlens/comparisons, index.jsonl (atomic writes, lock)
        ▼
 src/analysis/
   stats.js     medians, robust spread, bootstrap CI, Mann-Whitney permutation test, verdicts
   graph.js     dependency-graph diff grouped by the import that pulled modules in
   compare.js   metric/phase/stage/module comparisons, config diff, cache summary
   findings.js  measured findings, hypotheses, suggestions, "not explained" findings
        ▼
 src/report/
   text.js      terminal and Markdown
   html.js      self-contained HTML (data as escaped JSON, CSP with script hash)
   viewer.js    the report UI: findings, trace timeline (canvas), metrics, modules, graph, cache, conditions
 src/bisect/bisect.js ── bounded bisection on top of runBench
 src/trace/chrome.js, stats-import.js ── Chrome-trace export, ProfilingPlugin summaries, stats import
```

## Data flow and formats

| Stage | Format | Where |
|---|---|---|
| Worker output | `buildlens/webpack-raw@1` JSON, one per build | temp dir, deleted after use |
| Sample | normalised, tool-neutral object (see `src/trace/normalize.js`) | inside a run record |
| Run record | one side, one revision: env, project info, cache policy, all samples, graph | `.buildlens/runs/<id>.json` |
| Comparison | `buildlens/comparison@1` (metrics, phases, modules, graph diff, findings, verdict) | `.buildlens/comparisons/<id>.json`, `--out`/comparison.json |
| Report | HTML / Markdown / text rendered from a comparison | `--out` or `.buildlens/reports/<id>` |

Because comparisons are plain JSON, `buildlens report <id>` can re-render any old result and `compare-runs` can compare any two stored runs.

## Design decisions

- **Fresh process per build.** Module caches, JIT state and leaked handles from one build cannot affect the next. The parent measures wall time from spawn to exit, which is what a developer waits for.
- **Worktrees, never checkouts.** Other revisions are built in detached `git worktree`s under the OS temp directory. The checkout is fingerprinted before and after; a change is an error.
- **Interleaving.** A B, B A, A B … spreads slow drift (thermal, background load, page cache) across both sides.
- **Statistics that can say "not sure".** The verdict needs both a material change (absolute and relative thresholds) and a significant test with a confidence interval that excludes zero; otherwise it is *inconclusive*, never a guess.
- **Measure, then attribute.** Attribution uses webpack's own hooks and stats. Module build intervals overlap, so BuildLens also reports a concurrency-adjusted share. Cache hits are counted on `compiler.cache.hooks.get`, never inferred from timings.
- **Measured vs hypothesis.** Findings carry `kind: measured | hypothesis` and the renderers always show it.
- **Adapters.** Everything after the worker is tool-neutral; see [docs/adapters.md](docs/adapters.md).

## Error handling and cancellation

Every child process runs in its own process group with a timeout; Ctrl-C (SIGINT/SIGTERM) aborts the run through an `AbortController`, kills the group (SIGTERM, then SIGKILL), removes worktrees and exits with 130. A side that fails twice in a row stops being measured; the comparison then reports *insufficient data* with the error. Store writes are atomic (write to temp, rename) and guarded by a lock file.

## Tests

- `test/unit`: statistics, graph diff, normalisation, findings, redaction, process control, store, report escaping, stats import. Synthetic data, labelled as such.
- `test/integration`: real webpack builds of the generated demo repository, covering compare (regression, improvement, warm cache), failure modes (broken revision, timeout, bad revision names, dirty checkout preserved) and bisection.
