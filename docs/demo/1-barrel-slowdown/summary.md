### BuildLens: 🔴 Regression

cold webpack builds of `e457c48` (base) and `4bcf6d8` (head), 7 + 7 interleaved runs.

| Metric | Base (median) | Head (median) | Change | 95% interval | Verdict |
|---|---:|---:|---:|---|---|
| Total build (process wall time) | 1011 ms ±7.4% | 1508 ms ±3.4% | +497 ms (49.2%) | +381 ms to +692 ms | regression |
| Compilation (run to done) | 569 ms ±7.3% | 962 ms ±4.6% | +393 ms (69.1%) | +363 ms to +536 ms | regression |
| Load webpack | 3 ms ±18.1% | 3 ms ±11.8% | +0 ms (12.2%) | -0 ms to +1 ms | no-material-change |
| Load config | 1 ms ±17.1% | 1 ms ±22.6% | +0 ms (13.5%) | -0 ms to +0 ms | no-material-change |
| Create compiler (incl. cache restore) | 261 ms ±9.5% | 270 ms ±6.2% | +8 ms (3.2%) | -43 ms to +32 ms | inconclusive |
| Persist cache on close | 119 ms ±6.0% | 160 ms ±14.5% | +41 ms (34.0%) | +16 ms to +62 ms | regression |
| User CPU time | 1197 ms ±5.3% | 1921 ms ±1.7% | +723 ms (60.4%) | +596 ms to +901 ms | regression |
| System CPU time | 173 ms ±21.0% | 249 ms ±7.8% | +76 ms (43.8%) | +33 ms to +107 ms | regression |
| Peak memory (max RSS, MB) | 130 MB ±0.7% | 157 MB ±0.4% | +27 MB | 23 to 28 MB | regression |

**Findings**

- **401 new modules via ./src/utils/index.js** _(measured)_  
  ./src/index.js now imports ./utils/index.js, which pulled 401 module(s) into the build; they account for 169 ms of concurrency-adjusted module build time.
  - 401 module(s) entered the graph through ./src/index.js → ./src/utils/index.js (line 1:0-46).
  - Concurrency-adjusted build time of these modules: 169 ms per build (median). Each instant of the build is shared among the modules building at that moment, so this is a measured share of wall time, not CPU time.
  - They add 511.7 KiB of source to the graph.
  - src/index.js changed between the two revisions (M).
  - File: `src/index.js:1`
  - Suggestion: Import the specific module instead of the barrel ./src/utils/index.js, or declare the code side-effect free ("sideEffects": false in package.json, or a module rule). With webpack 5.113 the BuildLens demo confirmed that this stops webpack from building unused re-exported modules; verify on your version with another comparison.
- **phase "make" got slower by +383 ms** _(measured)_  
  Measured from compiler hook timestamps across 7+7 builds.
  - Median 224 ms → 608 ms (+383 ms, 95% interval +333 ms to +467 ms).
- **phase "finish-modules" got slower by +26 ms** _(measured)_  
  Measured from compiler hook timestamps across 7+7 builds.
  - Median 6 ms → 32 ms (+26 ms, 95% interval +21 ms to +30 ms).
- **Peak memory rose by 27 MB** _(measured)_  
  Median max RSS of the build process 130 MB → 157 MB.

<sub>BuildLens 0.1.0-beta.1. Cache policy: cold: isolated webpack cache directory deleted before every build; project's own cache setting kept (only its directory is isolated); loader caches outside webpack (e.g. babel-loader cacheDirectory in node\_modules/.cache) are not cleared</sub>