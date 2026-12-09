### BuildLens: 🟡 Inconclusive

cold webpack builds of `f1323c8` (base) and `950ac6b` (head), 7 + 7 interleaved runs.

| Metric | Base (median) | Head (median) | Change | 95% interval | Verdict |
|---|---:|---:|---:|---|---|
| Total build (process wall time) | 955 ms ±5.0% | 1003 ms ±3.0% | +48 ms (5.0%) | -14 ms to +99 ms | inconclusive |
| Compilation (run to done) | 498 ms ±6.7% | 543 ms ±7.6% | +45 ms (9.0%) | +4 ms to +96 ms | inconclusive |
| Load webpack | 2 ms ±11.9% | 3 ms ±21.7% | +0 ms (18.1%) | -1 ms to +1 ms | no-material-change |
| Load config | 1 ms ±20.8% | 1 ms ±15.1% | +0 ms (18.0%) | -0 ms to +0 ms | no-material-change |
| Create compiler (incl. cache restore) | 246 ms ±7.4% | 245 ms ±7.6% | -1 ms (-0.6%) | -50 ms to +28 ms | inconclusive |
| Persist cache on close | 112 ms ±7.1% | 123 ms ±12.7% | +11 ms (9.7%) | -6 ms to +24 ms | no-material-change |
| User CPU time | 1115 ms ±4.6% | 1166 ms ±2.1% | +51 ms (4.6%) | -24 ms to +130 ms | inconclusive |
| System CPU time | 151 ms ±6.5% | 155 ms ±25.0% | +4 ms (2.8%) | -30 ms to +37 ms | inconclusive |
| Peak memory (max RSS, MB) | 129 MB ±0.1% | 131 MB ±0.3% | +2 MB | 2 to 3 MB | no-material-change |

<sub>BuildLens 0.1.0-beta.1. Cache policy: cold: isolated webpack cache directory deleted before every build; project's own cache setting kept (only its directory is isolated); loader caches outside webpack (e.g. babel-loader cacheDirectory in node\_modules/.cache) are not cleared</sub>