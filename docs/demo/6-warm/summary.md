### BuildLens: 🔴 Regression

warm webpack builds of `e457c48` (base) and `4bcf6d8` (head), 7 + 7 interleaved runs.

| Metric | Base (median) | Head (median) | Change | 95% interval | Verdict |
|---|---:|---:|---:|---|---|
| Total build (process wall time) | 547 ms ±12.9% | 707 ms ±10.1% | +160 ms (29.2%) | +100 ms to +256 ms | regression |
| Compilation (run to done) | 164 ms ±11.3% | 298 ms ±12.1% | +134 ms (82.0%) | +96 ms to +173 ms | regression |
| Load webpack | 3 ms ±12.8% | 3 ms ±10.3% | +1 ms (19.5%) | -1 ms to +1 ms | no-material-change |
| Load config | 0 ms ±15.1% | 1 ms ±28.1% | +0 ms (18.4%) | -0 ms to +0 ms | no-material-change |
| Create compiler (incl. cache restore) | 265 ms ±12.6% | 290 ms ±13.8% | +25 ms (9.4%) | -45 ms to +65 ms | inconclusive |
| Persist cache on close | 1 ms ±33.3% | 1 ms ±17.1% | -0 ms (-20.4%) | -0 ms to +0 ms | no-material-change |
| User CPU time | 541 ms ±10.1% | 764 ms ±3.4% | +223 ms (41.2%) | +156 ms to +310 ms | regression |
| System CPU time | 75 ms ±21.8% | 100 ms ±25.2% | +25 ms (33.9%) | -8 ms to +64 ms | inconclusive |
| Peak memory (max RSS, MB) | 100 MB ±0.6% | 122 MB ±0.8% | +23 MB | 22 to 23 MB | regression |

**Findings**

- **401 new modules via ./src/utils/index.js** _(measured)_  
  ./src/index.js now imports ./utils/index.js, which pulled 401 module(s) into the build; they account for 0 ms of concurrency-adjusted module build time.
  - 401 module(s) entered the graph through ./src/index.js → ./src/utils/index.js (line 1:0-46).
  - Concurrency-adjusted build time of these modules: 0 ms per build (median). Each instant of the build is shared among the modules building at that moment, so this is a measured share of wall time, not CPU time.
  - They add 511.7 KiB of source to the graph.
  - src/index.js changed between the two revisions (M).
  - File: `src/index.js:1`
  - Suggestion: Import the specific module instead of the barrel ./src/utils/index.js, or declare the code side-effect free ("sideEffects": false in package.json, or a module rule). With webpack 5.113 the BuildLens demo confirmed that this stops webpack from building unused re-exported modules; verify on your version with another comparison.
- **./src/index.js takes longer to build** _(measured)_  
  Measured per-module time rose by +34 ms (67%).
  - Median build interval (buildModule → succeedModule) 51 ms → 85 ms (+34 ms, p=0.001).
  - src/index.js changed between the revisions.
  - Module size 413 → 414 bytes.
  - File: `src/index.js`
- **phase "make" got slower by +95 ms** _(measured)_  
  Measured from compiler hook timestamps across 7+7 builds.
  - Median 78 ms → 173 ms (+95 ms, 95% interval +77 ms to +101 ms).
- **Peak memory rose by 23 MB** _(measured)_  
  Median max RSS of the build process 100 MB → 122 MB.

<sub>BuildLens 0.1.0-beta.1. Cache policy: warm: cache primed by one unmeasured build of the same revision, then reused; project's own cache setting kept (only its directory is isolated); loader caches outside webpack (e.g. babel-loader cacheDirectory in node\_modules/.cache) are not cleared</sub>