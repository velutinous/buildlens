# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [0.1.0-beta.1] - 2026-12-09

First public beta. webpack 5 only.

### Added
- `buildlens compare <base> [head]`: interleaved, repeated cold and/or warm builds of two git revisions in temporary worktrees, each build in a fresh Node.js process, with warm-ups, per-build timeouts, a total budget and adaptive extra runs while the verdict is inconclusive.
- Statistics: medians, robust spread, 95% bootstrap confidence interval of the change, exact or Monte Carlo Mann-Whitney U test, and five verdicts (regression, improvement, no material change, inconclusive, insufficient data).
- webpack 5 adapter: phase timestamps from compiler hooks, `processAssets` stage timings, per-module build intervals with a concurrency-adjusted share, loader chains, the dependency graph, persistent-cache hits and misses observed on `compiler.cache`, process CPU and memory, resolved options, optional per-plugin times from `ProfilingPlugin`.
- Findings labelled *measured* or *hypothesis*: new modules and the import that pulled them in (with file and line), barrel-file detection, loader-chain changes, slower phases linked to changed options, cache regressions, memory, waiting vs work for individual modules, and an explicit "insufficient evidence" finding.
- Self-contained HTML report (findings, trace timeline, metrics with every sample, modules, dependency changes, cache, conditions), Markdown summary, terminal output and JSON.
- `bench`, `compare-runs`, `history`, `report`, `prune`: local result history in `.buildlens/`.
- `bisect --allow-bisect`: bounded bisection with every probe interleaved against the good commit.
- `import`: analyse existing `webpack --profile --json` stats files.
- `trace`: export a run as a Chrome trace for Perfetto.
- `doctor`: environment checks for benchmarking.
- GitHub Action (`action.yml`) that posts a Markdown comparison to the job summary.
- Demo repository generator with two intentional slowdowns and their fixes, and a script that reproduces the published measurements.
