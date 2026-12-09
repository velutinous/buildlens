# BuildLens

**Find and explain webpack build-time regressions between two commits.**

BuildLens builds a baseline and a proposed revision of your project many times, interleaved, in fresh processes and temporary git worktrees. It tells you whether the build really got slower (with a confidence interval, or an honest *inconclusive*), and points at the evidence: the import that pulled new modules in, the loader that now runs on more files, the phase that grew, the persistent-cache lookups that started missing. Every finding is labelled **measured** or **hypothesis**.

> Beta (0.1.0-beta.1). webpack 5 only. See [Limitations](#limitations).

**Live demo:** [velutinous.github.io/buildlens](https://velutinous.github.io/buildlens/) shows the real reports from the demo project below (a static site; BuildLens runs on your machine or in CI, not as a service).

![The BuildLens report for a barrel-import slowdown: the verdict, the 95% interval, and the measured finding that names src/index.js line 1](docs/images/screenshot-report.png)

## Why

When a webpack build gets slower, the usual tools each answer part of the question: `webpack --profile --json` and `ProfilingPlugin` describe one build, bundle analysers describe output size, and generic benchmark runners repeat a command without knowing what webpack did. Nothing compares two revisions under controlled conditions and connects the difference to its cause. Background, sources and alternatives: [docs/research.md](docs/research.md).

## What it does

- **Controlled benchmarks.** Cold builds (isolated cache deleted) and warm builds (cache primed), warm-up builds discarded, sides interleaved A B, B A …, each build in a fresh Node.js process with a timeout. Your checkout and uncommitted work are never touched: other revisions are built in temporary `git worktree`s, and BuildLens verifies your checkout is unchanged afterwards.
- **Statistics that can say "not sure".** Median change with a 95% bootstrap interval and a Mann-Whitney test. Verdicts: regression, improvement, no material change, *inconclusive*, insufficient data. Optional adaptive sampling adds runs while the answer is unclear.
- **Attribution from webpack itself.** Phase timings from compiler hooks, `processAssets` stage timings (minify, source maps …), per-module build intervals plus a concurrency-adjusted share, loader chains, a dependency-graph diff grouped by the import that caused it (file and line), persistent-cache hits and misses observed on `compiler.cache`, CPU and peak memory, resolved webpack options, optional per-plugin times.
- **Reports.** Terminal, Markdown (for PRs and job summaries), JSON, and a self-contained HTML report with a trace timeline. Results are stored in `.buildlens/` so you can compare past runs.
- **Bounded bisection.** `buildlens bisect --allow-bisect` finds the first commit at which a regression was observed, with every probe measured against the good commit.
- **CI.** A GitHub Action that writes the comparison to the job summary and can fail on regressions.

## Install

Requirements: Node.js 22+, git, and a project that builds with webpack 5.

From the release tarball (BuildLens has no runtime dependencies):

```bash
npm install --save-dev https://github.com/velutinous/buildlens/releases/download/v0.1.0-beta.1/buildlens-0.1.0-beta.1.tgz
npx buildlens doctor
```

Check the download against `SHA256SUMS` on the [release page](https://github.com/velutinous/buildlens/releases/tag/v0.1.0-beta.1). Or straight from the tagged source: `npx github:velutinous/buildlens#v0.1.0-beta.1 --help`. BuildLens is not published to the npm registry during the beta.

## Usage

Run these in your project (a git repository with a `webpack.config.{js,cjs,mjs}`).

```bash
# Is my working tree slower than main?
npx buildlens compare main

# Two commits, 7 runs each, cold and warm
npx buildlens compare v2.3.0 HEAD --runs 7 --kind both

# Find the commit that introduced a regression (asks for explicit permission)
npx buildlens bisect --good v2.3.0 --bad HEAD --allow-bisect --max-steps 6

# Past results
npx buildlens history
npx buildlens report latest --format markdown
npx buildlens trace <run-id> -o trace.json   # open in https://ui.perfetto.dev

# Analyse stats you already have (webpack --profile --json=stats.json)
npx buildlens import before.json after.json
```

`compare` prints a summary, writes `report.html`, `summary.md` and `comparison.json`, and stores the runs in `.buildlens/` (git-ignored automatically). `buildlens --help` lists every option; the important ones:

| Option | Default | |
|---|---|---|
| `--runs` / `--max-runs` | 5 / 5 | measured builds per side; extra runs while inconclusive |
| `--kind` | `cold` | `cold`, `warm` or `both` |
| `--threshold-ms` / `--threshold-pct` | 50 / 3 | what counts as a material change |
| `--install` | `auto` | install dependencies in worktrees (`--ignore-scripts` unless `--allow-scripts`) |
| `--timeout` / `--budget` | 600 s / none | per build / overall |
| `--plugin-trace` | off | one extra, unmeasured build with `ProfilingPlugin` for per-plugin times |
| `--fail-on-regression` | off | exit 1 on a regression (CI) |

Exit codes: 0 done, 1 regression with `--fail-on-regression`, 2 error, 130 cancelled.

![Terminal output of buildlens compare](docs/images/screenshot-terminal.png)

## Demo: real measurements

`examples/make-demo-repo.mjs` generates a small app with eight commits: two intentional slowdowns and their fixes. `examples/run-demo.sh` runs all comparisons and the bisection and writes the outputs to [docs/demo/](docs/demo/). These are the results from one run (7 + 7 cold builds after 1 warm-up each; Intel Xeon 2.1 GHz, 4 CPUs, 16 GB, Linux, Node 22.23.5, webpack 5.113.0). Your numbers will differ; rerun the script to check.

| Comparison | Verdict | Median total build | Change (95% interval) | Top finding |
|---|---|---|---|---|
| [Barrel import](docs/demo/1-barrel-slowdown.txt): `import { formatDate } from './utils'` where `utils/index.js` re-exports 400 modules | regression | 1011 → 1508 ms | +497 ms (+381 to +692) | 401 new modules via `./src/utils/index.js`, from `src/index.js:1` (measured) |
| [Loader on all JS](docs/demo/2-loader-slowdown.txt): an i18n loader rule with `test: /\.js$/` | regression | 1545 → 2137 ms | +592 ms (+431 to +697) | 465 modules now run through `i18n-extract.js` (measured); `rules` changed (hypothesis) |
| [Barrel fix](docs/demo/3-barrel-fix.txt) | improvement | 1923 → 1006 ms | −917 ms (−959 to −840) | 401 modules left the graph |
| [Loader fix](docs/demo/4-loader-fix.txt) (after the barrel fix, so only 62 modules were affected) | improvement | 1082 → 1005 ms | −77 ms (−159 to −56) | loader chain changed on 62 modules |
| [First vs last commit](docs/demo/5-end-to-end.txt) | inconclusive | 955 → 1003 ms | +48 ms (−14 to +99) | the interval is wider than the ±50 ms materiality bound, so BuildLens does not claim "no change" |
| [Barrel import, warm cache](docs/demo/6-warm.txt) | regression | 547 → 707 ms | +160 ms (+100 to +256) | 1395 of 1396 cache lookups hit; the extra modules still cost time |

[Bisection](docs/demo/7-bisect.txt) between the first commit and the loader commit confirmed the regression at the bad commit, measured 2 probes and reported `4bcf6d8 Import date helpers from the utils barrel` as the first observed regression.

The barrel suggestion was checked, not assumed: with `"sideEffects": false` webpack 5.113 built 64 modules instead of 464 for the same import ([docs/research.md](docs/research.md)).

![Trace timeline: base and head side by side, the head build spends much longer in make building the new modules](docs/images/screenshot-timeline.png)

A short recording of the report: [docs/images/demo.mp4](docs/images/demo.mp4).

Try it yourself:

```bash
git clone https://github.com/velutinous/buildlens && cd buildlens && npm ci
node examples/make-demo-repo.mjs /tmp/bl-demo
cd /tmp/bl-demo && node ~/buildlens/bin/buildlens.js compare HEAD~6 HEAD~5
```

## How to read a result

- **regression / improvement**: the change is at least the thresholds, p < 0.05, and the 95% interval excludes zero.
- **no material change**: the whole interval is inside ± the materiality bound.
- **inconclusive**: the data can't tell. Add runs (`--max-runs`), reduce noise (close other work, use a quieter machine), or accept a larger threshold.
- **measured** findings use only numbers observed in these builds. **hypothesis** findings link a measured change to a likely cause BuildLens did not isolate; the report says how to test it.

Methodology in detail: [docs/benchmark-methodology.md](docs/benchmark-methodology.md).

## CI

```yaml
- uses: actions/checkout@v6
  with: { fetch-depth: 0 }
- uses: actions/setup-node@v6
  with: { node-version: 22 }
- run: npm ci
- uses: velutinous/buildlens@v0.1.0-beta.1
  with:
    runs: '5'
    fail-on-regression: 'false'
```

More, including noise on shared runners and untrusted pull requests: [docs/ci.md](docs/ci.md).

## Security

Benchmarking a revision **runs that revision's code** (config, loaders, plugins). Only benchmark code you would run yourself; use a disposable environment for untrusted pull requests. Installs in worktrees use `--ignore-scripts` by default, the HTML report runs no network requests and escapes all repository data, and stored output is redacted on a best-effort basis. Details: [docs/security-model.md](docs/security-model.md). Report vulnerabilities privately: [SECURITY.md](SECURITY.md).

## Limitations

- webpack 5 only (tested with 5.113.0 and 5.94.0). No webpack 4, no multi-compiler configs (arrays), no watch mode or dev server.
- Timings depend on the machine. Shared CI runners are noisy: small changes are often *inconclusive* there.
- The concurrency-adjusted share splits time equally between modules building at the same instant; it does not know which module held the CPU.
- Per-module intervals include async waiting. When a module's interval grows only because new modules build alongside it, BuildLens reports that as a hypothesis or as waiting, not as the module getting slower.
- Loader caches outside webpack (for example `babel-loader`'s `cacheDirectory`) are not cleared for cold builds; the report states the cache policy.
- Bisection follows first-parent history and skips commits it cannot classify.
- Tested on Linux. macOS should work; Windows is untested.

## Roadmap

1. Rspack adapter (webpack-compatible hooks).
2. Multi-compiler configs.
3. PR comment mode for the Action (today it writes the job summary).
4. Vite/Rollup adapter.

Not planned: a hosted service. BuildLens stays a local tool.

## Project docs

[Architecture](ARCHITECTURE.md) · [Methodology](docs/benchmark-methodology.md) · [Adapters](docs/adapters.md) · [CI](docs/ci.md) · [Security model](docs/security-model.md) · [Research notes](docs/research.md) · [Contributing](CONTRIBUTING.md) · [Changelog](CHANGELOG.md) · [Third-party notices](THIRD_PARTY_NOTICES.md)

## Licence

MIT, see [LICENSE](LICENSE).
