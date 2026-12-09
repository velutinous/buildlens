# Adapters

An adapter teaches BuildLens how to run one build tool and what its measurements mean. BuildLens 0.1 ships one adapter, **webpack 5**, and the rest of the system (runner, statistics, graph analysis, store, reports, bisection) is tool-neutral.

## The webpack 5 adapter

Files: `src/adapters/webpack/index.js` (adapter object), `worker.cjs` (one build per process), `plugin.cjs` (in-compiler measurement).

| Capability | Source | Status |
|---|---|---|
| Total build duration | Parent process: spawn → exit | measured |
| Start-up / config / compiler creation / cache flush | `performance.now()` marks in the worker | measured |
| Phases | Timestamps in compiler and compilation hooks, tapped at stage −Infinity / +Infinity | measured |
| processAssets stages | Boundary taps at each `PROCESS_ASSETS_STAGE_*` − 0.5 | measured |
| Module build intervals | `buildModule` → `succeedModule` / `failedModule` | measured |
| Module profile fields | Stats `profile` (requires `profile: true`, set by BuildLens) | measured by webpack |
| Dependency graph | Stats `reasons`, `issuer`, `depth` | measured |
| Loader chains | Parsed from module identifiers (`loader!loader!resource`) | measured |
| Persistent-cache hits/misses | Lookups on `compiler.cache.hooks.get` and their results, memory vs persistent | measured; "unavailable" when no lookups happen |
| Modules not rebuilt | Stats `cached` (= not built and not code-generated) | measured |
| Process resources | `process.resourceUsage()`, `process.memoryUsage()` in the build process | measured |
| Per-plugin time | `webpack.debug.ProfilingPlugin` in a separate, unmeasured build (`--plugin-trace`) | optional |
| Resolved options | `compiler.options` after webpack's normalisation (mode, devtool, cache, rules, plugins, minimizers …) | measured |

Supported: webpack 5.x with Node.js 22 or newer. Tested in CI with webpack 5.113.0 and 5.94.0. Config files: `webpack.config.{js,cjs,mjs}` (TypeScript configs load only if your Node version can import them). Function configs receive `env` (empty) and `{ mode }`.

Not supported yet: multi-compiler configs (arrays with more than one entry), webpack-dev-server/watch mode, webpack 4.

## Writing a new adapter

An adapter is an object with:

```js
{
  name: 'tool',
  workerPath: '/abs/path/to/worker',        // run as: node worker <job.json>
  capabilities: { totalDuration: 'measured', ... },  // shown in docs/reports
  detect(root, explicitConfig) {},           // -> { configPath } | null
  createJob({ root, configPath, resultPath, outputPath, cacheDirectory, ... }) {}, // -> JSON job
  normalize(raw, meta) {},                   // -> sample (see src/trace/normalize.js)
  graph(raw) {},                             // -> { nodes, edges, entries }
  configPatterns: [/regex/],                 // files whose change may affect build time
}
```

The worker must write a JSON result to `job.resultPath` and exit non-zero on failure. A sample needs at least `ok`, `wallMs` (filled by the runner), `counts`, and `modules` (each with `name`, `built`, `cached`, `buildMs`, `attributedMs`, `interval`), plus whatever of `phases`, `assetStages`, `spans`, `cache` and `resource` the tool can measure. Anything the tool cannot measure must be left out, so reports show it as unavailable rather than zero.

Candidates for the next adapter, in order: Rspack (webpack-compatible hooks, so most of this adapter carries over), Vite/Rollup (`perf` timings and plugin hooks), esbuild (metafile has a graph but no timings).
