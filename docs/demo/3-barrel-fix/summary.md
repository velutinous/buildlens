### BuildLens: 🟢 Improvement

cold webpack builds of `a0e4fb3` (base) and `a7c921c` (head), 7 + 7 interleaved runs.

| Metric | Base (median) | Head (median) | Change | 95% interval | Verdict |
|---|---:|---:|---:|---|---|
| Total build (process wall time) | 1923 ms ±0.8% | 1006 ms ±5.9% | -917 ms (-47.7%) | -959 ms to -840 ms | improvement |
| Compilation (run to done) | 1406 ms ±3.8% | 564 ms ±9.9% | -842 ms (-59.9%) | -919 ms to -741 ms | improvement |
| Load webpack | 2 ms ±2.4% | 3 ms ±6.8% | +1 ms (34.6%) | +0 ms to +1 ms | no-material-change |
| Load config | 0 ms ±15.1% | 1 ms ±24.7% | +0 ms (10.2%) | -0 ms to +0 ms | no-material-change |
| Create compiler (incl. cache restore) | 235 ms ±5.4% | 250 ms ±13.6% | +15 ms (6.4%) | -23 ms to +60 ms | inconclusive |
| Persist cache on close | 168 ms ±6.7% | 113 ms ±5.1% | -55 ms (-32.8%) | -63 ms to -32 ms | improvement |
| User CPU time | 2302 ms ±2.1% | 1216 ms ±5.1% | -1086 ms (-47.2%) | -1137 ms to -1010 ms | improvement |
| System CPU time | 277 ms ±5.5% | 162 ms ±3.2% | -115 ms (-41.5%) | -126 ms to -76 ms | improvement |
| Peak memory (max RSS, MB) | 165 MB ±0.3% | 145 MB ±0.4% | -21 MB | -21 to -19 MB | improvement |

**Findings**

- **401 module(s) left the graph** _(measured)_  
  Modules no longer built in the candidate accounted for 479 ms of concurrency-adjusted build time in the baseline.
  - Examples: ./src/utils/index.js, ./src/utils/icons/icon000.js, ./src/utils/icons/icon001.js, ./src/utils/icons/icon002.js, ./src/utils/icons/icon003.js
- **phase "make" got faster by −775 ms** _(measured)_  
  Measured from compiler hook timestamps across 7+7 builds.
  - Median 1015 ms → 240 ms (−775 ms, 95% interval −799 ms to −718 ms).
- **phase "finish-modules" got faster by −26 ms** _(measured)_  
  Measured from compiler hook timestamps across 7+7 builds.
  - Median 32 ms → 6 ms (−26 ms, 95% interval −30 ms to −24 ms).
- **Peak memory fell by 21 MB** _(measured)_  
  Median max RSS of the build process 165 MB → 145 MB.

<sub>BuildLens 0.1.0-beta.1. Cache policy: cold: isolated webpack cache directory deleted before every build; project's own cache setting kept (only its directory is isolated); loader caches outside webpack (e.g. babel-loader cacheDirectory in node\_modules/.cache) are not cleared</sub>