### BuildLens: 🔴 Regression

cold webpack builds of `e457c48` (base) and `4bcf6d8` (head), 5 + 5 interleaved runs.

| Metric | Base (median) | Head (median) | Change | 95% interval | Verdict |
|---|---:|---:|---:|---|---|
| Total build (process wall time) | 1011 ms ±3.0% | 1392 ms ±0.6% | +381 ms (37.6%) | +281 ms to +548 ms | regression |
| Compilation (run to done) | 558 ms ±4.9% | 901 ms ±3.9% | +343 ms (61.5%) | +318 ms to +453 ms | regression |
| Load webpack | 2 ms ±4.4% | 3 ms ±1.1% | +0 ms (15.3%) | -1 ms to +1 ms | no-material-change |
| Load config | 0 ms ±10.6% | 0 ms ±9.9% | +0 ms (7.1%) | -0 ms to +0 ms | no-material-change |
| Create compiler (incl. cache restore) | 262 ms ±19.8% | 254 ms ±5.6% | -8 ms (-3.0%) | -62 ms to +37 ms | inconclusive |
| Persist cache on close | 119 ms ±11.2% | 154 ms ±1.4% | +35 ms (29.4%) | +14 ms to +57 ms | regression |
| User CPU time | 1159 ms ±7.8% | 1823 ms ±2.2% | +664 ms (57.3%) | +537 ms to +814 ms | regression |
| System CPU time | 171 ms ±23.3% | 232 ms ±1.8% | +61 ms (35.3%) | +17 ms to +107 ms | regression |
| Peak memory (max RSS, MB) | 130 MB ±1.0% | 158 MB ±0.2% | +28 MB | 24 to 29 MB | regression |

**Findings**

- **401 new modules via ./src/utils/index.js** _(measured)_  
  ./src/index.js now imports ./utils/index.js, which pulled 401 module(s) into the build; they account for 137 ms of concurrency-adjusted module build time.
  - 401 module(s) entered the graph through ./src/index.js → ./src/utils/index.js (line 1:0-46).
  - Concurrency-adjusted build time of these modules: 137 ms per build (median). Each instant of the build is shared among the modules building at that moment, so this is a measured share of wall time, not CPU time.
  - They add 511.7 KiB of source to the graph.
  - src/index.js changed between the two revisions (M).
  - File: `src/index.js:1`
  - Suggestion: Import the specific module instead of the barrel ./src/utils/index.js, or declare the code side-effect free ("sideEffects": false in package.json, or a module rule). With webpack 5.113 the BuildLens demo confirmed that this stops webpack from building unused re-exported modules; verify on your version with another comparison.
- **phase "make" got slower by +316 ms** _(measured)_  
  Measured from compiler hook timestamps across 5+5 builds.
  - Median 193 ms → 509 ms (+316 ms, 95% interval +290 ms to +400 ms).
- **Peak memory rose by 28 MB** _(measured)_  
  Median max RSS of the build process 130 MB → 158 MB.

<sub>BuildLens 0.1.0-beta.1. Cache policy: cold: isolated webpack cache directory deleted before every build; project's own cache setting kept (only its directory is isolated); loader caches outside webpack (e.g. babel-loader cacheDirectory in node\_modules/.cache) are not cleared</sub>