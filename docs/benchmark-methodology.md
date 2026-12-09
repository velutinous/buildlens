# Benchmark methodology

BuildLens tries to answer one question honestly: *did this change make the build slower, by how much, and what evidence explains it?* This page explains how the numbers are produced and what they can and cannot support.

## What one build is

Every build runs in a **fresh Node.js process** (`src/adapters/webpack/worker.cjs`) that:

1. loads the project's own webpack (resolved from the project, never BuildLens's copy) and its config (CommonJS, ESM, or a function config called with `env` and `argv.mode`);
2. applies a small set of **recorded overrides**: `profile: true`; output to an isolated temp directory; for filesystem caches, an isolated cache directory per side; and the BuildLens plugin;
3. runs the compiler, then `compiler.close()` so the persistent cache is written, and reports what it saw.

The parent process measures **wall time from spawn to exit**. That is the primary metric, because it is what a developer waits for. Inside the process BuildLens also records start-up, config load, compiler creation (which includes restoring a persistent cache), the compilation itself and the cache flush.

Profiling is enabled on *both* sides of every comparison, so its overhead is the same on both. The optional ProfilingPlugin run (`--plugin-trace`) is an *extra* build per side and is never part of the timing statistics, because it adds heavy overhead.

## Cold and warm builds

- **cold** (default): the side's isolated webpack cache directory is deleted before every build.
- **warm**: one unmeasured build primes the cache, then each measured build reuses it.
- If the project's config has no persistent cache, a warm build starts from nothing like a cold one; BuildLens says so in the report. `--force-fs-cache` turns on webpack's filesystem cache for measurement.
- Loader caches outside webpack (for example `babel-loader`'s `cacheDirectory` in `node_modules/.cache`) are **not** cleared. Revisions built in worktrees start with empty `node_modules/.cache`; the working tree (`.`) keeps whatever it has. This is recorded in the cache policy line of every report.

## Repetition, warm-up and ordering

- `--warmup` builds (default 1 per side) run first and are discarded: they absorb disk-cache and JIT effects.
- `--runs` measured builds per side (default 5).
- With two sides the runs are **interleaved** A B, B A, A B … so slow drift in machine state (thermal throttling, background work, page cache) affects both sides equally.
- `--max-runs` enables adaptive sampling: while the verdict is *inconclusive*, BuildLens adds a pair of runs, up to the limit or the `--budget`.

## Statistics

For every metric BuildLens reports, per side: the median, a robust spread (1.4826 × MAD / median), min/max and all individual values.

The change is the difference of medians, with:

- a **95% percentile-bootstrap confidence interval** for the change in medians (4000 resamples, seeded, so a report is reproducible from its data);
- a two-sided **Mann-Whitney U test** computed by permutation: exact when the number of relabellings is at most 50 000 (for example 10 + 10 runs), otherwise 20 000 seeded Monte Carlo permutations.

Verdicts:

| Verdict | Rule |
|---|---|
| regression / improvement | change ≥ `--threshold-ms` **and** ≥ `--threshold-pct`, p < `--alpha`, and the interval excludes zero |
| no material change | the whole interval lies within ± the materiality bound (max of the two thresholds) |
| inconclusive | anything else: the data cannot distinguish "no change" from a material change |
| insufficient data | fewer than 3 successful builds on a side |

With very few runs an exact test cannot reach small p-values (3 + 3 runs: the smallest possible p is 0.1). BuildLens states this in the notes rather than lowering the bar. Use at least 4 runs per side, 5 or more in practice.

## Attribution

- **Phases** are measured between compiler and compilation hook timestamps (`make`, `seal`, `optimize`, `code-generation`, `process-assets` …). Nested phases overlap their parents.
- **processAssets stages** are measured by boundary marks placed just before each documented stage, so time is attributed to the plugins tapped at that stage (for example `optimize-size` = minifiers, `dev-tooling` = source maps).
- **Module build intervals** run from `buildModule` to `succeedModule`. Because webpack builds modules concurrently and these intervals include async waiting, their sum is not wall time. BuildLens therefore also reports a **concurrency-adjusted** share: every instant is split equally between the modules building at that instant. Shares add up to at most the time during which any module was building.
- webpack's own `--profile` fields are kept for reference. Their `resolving` value includes queueing behind other resolutions, so BuildLens does not use it for attribution.
- **Cache hits and misses** come only from observed lookups on `compiler.cache.hooks.get`, split into memory and persistent hits. If no lookups are observed, cache metrics are reported as unavailable. BuildLens never infers a cache miss from a slow timing.

## Measured vs hypothesis

A finding is **measured** when every number in it was observed in these builds. It is a **hypothesis** when it links a measured change to a plausible cause that BuildLens did not isolate, for example "the `seal` phase got slower and `devtool` changed". The report tells you how to test a hypothesis (revert only that change and compare again).

## Environment

Each run records CPU model and count, memory, OS, Node version, CPU governor and cgroup CPU limit when visible, CI detection, load average before every build, webpack and webpack-cli versions, lockfile hashes and the config file hash. Reports warn when the two sides differ in machine, webpack version or lockfile, when load was high, when the governor is not `performance`, and when running on shared CI hardware.

## Bisection

`buildlens bisect` measures every probe commit **interleaved with the good commit** (so drift between probes cannot look like a regression). It first checks that the bad commit is a regression versus good. A probe counts as regressed when the 95% interval of its change lies above half of the endpoint regression, and as good when it lies below; otherwise it is inconclusive, more runs are added up to `--max-runs`, and if it stays inconclusive the commit is skipped. The result is reported as *the first commit at which the regression was observed under these conditions*, with all probes listed.

## Known limitations

- Wall time includes Node start-up, which is identical on both sides but adds noise.
- Interleaving reduces but cannot remove noise from other processes; on shared CI runners, expect a larger materiality bound to be necessary.
- The concurrency-adjusted share splits time equally; it does not know which module actually held the CPU.
- Only webpack 5 is supported. Multi-compiler configs (arrays) are not supported in this beta.
