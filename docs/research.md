# Research notes

Written 2026-12-07 while scoping BuildLens 0.1.0-beta.1. Sources were read on that date; tools change, so re-check before relying on a claim.

## The problem developers describe

Build-time regressions are common and hard to attribute:

- Teams report large, unexplained slowdowns after upgrades and config changes, for example Tines' write-up "Understanding why our build got 15x slower with Webpack 5" (https://tines.com/blog/understanding-why-our-build-got-15x-slower-with-webpack-5) and webpack issues about initial build time increases after the webpack 4 → 5 upgrade (https://github.com/webpack/webpack/issues/12102).
- webpack's own guide recommends profiling loaders and plugins before blaming webpack (https://webpack.js.org/guides/build-performance/), but leaves the measuring method to the user.
- The most-used timing plugin, speed-measure-webpack-plugin, wraps the config and broke webpack 5 builds that used mini-css-extract-plugin for years ("Webpack 5 fails as soon as I smp.wrap() my config", issue #167, opened April 2021: https://github.com/stephencookdev/speed-measure-webpack-plugin/issues/167). A 2024 comment on that issue calls the project dead; the maintainer reported webpack 5 support in v1.6 in March 2026.

What is missing in each case is the same: a *controlled* comparison of two revisions, repeated enough to separate a real change from noise, with evidence pointing at the cause.

## Existing tools

| Tool | What it does | What it does not do |
|---|---|---|
| webpack `--profile --json` + ProfilingPlugin (https://webpack.js.org/api/stats/, https://webpack.js.org/plugins/profiling-plugin/) | Per-module profile fields, a Chrome trace of plugin hooks for one build | No comparison, no repetition, no statistics; the trace has to be read by hand |
| speed-measure-webpack-plugin | Loader and plugin times for one build | Wraps the config (compatibility problems above); one build, no comparison |
| Rsdoctor (https://main--rsdoctor.netlify.app/guide/start/intro) | Rich single-build analysis for Rspack and webpack: loader, plugin and resolver timings; a bundle diff (marked "Support in progress") | Its diff covers resources, packages and code, not build time; no repeated benchmarks, statistics or bisection are described |
| Statoscope (https://github.com/statoscope/statoscope) | Stats viewer and a rule-based stats validator that can check against a reference stats file | A validator for rules you write; no timing benchmark or causal explanation |
| webpack-bundle-analyzer, bundle size bots | Output size | Build time |
| hyperfine, CodSpeed and other generic benchmark runners | Repeated timing with statistics | Know nothing about webpack phases, modules, the dependency graph or caches |

## BuildLens's specific advantage

BuildLens combines what these tools do separately and adds the missing pieces:

1. **Controlled, interleaved benchmarks of two git revisions** in temporary worktrees (the user's checkout is never touched), cold and warm, each build in a fresh process, with warm-ups and a per-build timeout.
2. **Statistics that can say "not sure"**: bootstrap confidence intervals and an exact Mann-Whitney test, with an explicit *inconclusive* verdict instead of a guess.
3. **Attribution from webpack's own data**: phase timestamps from compiler hooks, per-module build intervals, a dependency-graph diff that names the import that pulled new modules in, loader-chain changes, and persistent-cache hits and misses observed on `compiler.cache` rather than inferred from timings.
4. **Measured vs hypothesis labelling** on every finding.
5. **Bounded, opt-in bisection** that reports the first commit at which the regression was observed under stated conditions.

## Verified facts the implementation relies on

Checked against webpack 5.113.0 (current `latest` on npm on 2026-12-07):

- Stats module objects carry `built`, `codeGenerated`, `cached` and `profile` (with `resolving`, `restoring`, `building`, `integration`, `storing`, `factory`, `dependencies`, `total`) when the compiler runs with `profile: true`. `cached` is not on the documented field list (https://webpack.js.org/api/stats/); in webpack's source it is defined as `!built && !codeGenerated` (lib/stats/DefaultStatsFactoryPlugin.js), so BuildLens reports it as "not rebuilt" and counts cache hits from cache lookups instead.
- `compiler.cache.hooks.get` is an `AsyncSeriesBailHook(identifier, etag, gotHandlers)`; the memory layer taps at stage −10 and the filesystem layer at +10 (lib/cache/Cache.js, `STAGE_MEMORY`, `STAGE_DISK`). BuildLens taps before and between them to observe each lookup's result and which layer answered.
- `processAssets` stages are numeric constants on `Compilation` (for example `PROCESS_ASSETS_STAGE_OPTIMIZE_SIZE = 400`, `PROCESS_ASSETS_STAGE_DEV_TOOLING = 500`).
- ProfilingPlugin writes Chrome trace events with `B`/`E` pairs named after plugins (`cat: "blink.user_timing"`), plus CPU-profile events.
- With `"sideEffects": false`, webpack 5.113 did not build the 400 unused re-exported modules of the demo's barrel file (64 modules instead of 464), which is why BuildLens suggests it for barrel findings.

## Name check

- npm: `buildlens` was not registered on 2026-12-07 (`npm view buildlens` → 404).
- GitHub: about 30 repositories use the name, almost all with no stars. Two are in adjacent spaces: an offline CI/build *failure* diagnosis CLI (krbrnkaan/buildlens) and AI CI-failure analysers. A Unity editor product called BuildLens analyses Unity build size. None measures JavaScript build performance. Because the requested name has no package conflict and the overlap is with tools for different problems, the project keeps the name and the README says plainly what it is ("webpack build-time regressions").

## Why webpack first

webpack 5 has the deepest documented profiling surface of the major JavaScript bundlers (stats with per-module profile, ProfilingPlugin, tapable hooks for every phase, an observable persistent cache) and is still used by a very large number of existing projects, which are the ones with slow builds to investigate. Vite/Rollup, esbuild and Rspack are candidates for later adapters (see the roadmap in the README).
