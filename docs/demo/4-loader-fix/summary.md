### BuildLens: 🟢 Improvement

cold webpack builds of `a7c921c` (base) and `950ac6b` (head), 7 + 7 interleaved runs.

| Metric | Base (median) | Head (median) | Change | 95% interval | Verdict |
|---|---:|---:|---:|---|---|
| Total build (process wall time) | 1082 ms ±1.8% | 1005 ms ±2.8% | -77 ms (-7.1%) | -159 ms to -56 ms | improvement |
| Compilation (run to done) | 627 ms ±9.2% | 529 ms ±6.7% | -98 ms (-15.6%) | -144 ms to -39 ms | improvement |
| Load webpack | 3 ms ±9.3% | 3 ms ±14.5% | -1 ms (-23.4%) | -1 ms to +0 ms | no-material-change |
| Load config | 1 ms ±26.5% | 1 ms ±20.0% | -0 ms (-7.1%) | -0 ms to +0 ms | no-material-change |
| Create compiler (incl. cache restore) | 278 ms ±7.6% | 272 ms ±21.8% | -6 ms (-2.2%) | -58 ms to +53 ms | inconclusive |
| Persist cache on close | 122 ms ±15.0% | 119 ms ±12.2% | -3 ms (-2.5%) | -29 ms to +17 ms | inconclusive |
| User CPU time | 1254 ms ±3.6% | 1189 ms ±3.2% | -65 ms (-5.2%) | -153 ms to -30 ms | improvement |
| System CPU time | 186 ms ±8.6% | 153 ms ±15.9% | -33 ms (-17.8%) | -50 ms to -3 ms | inconclusive |
| Peak memory (max RSS, MB) | 144 MB ±0.4% | 131 MB ±0.6% | -13 MB | -14 to -13 MB | improvement |

**Findings**

- **Loader chain changed on 62 modules** _(measured)_  
  Their concurrency-adjusted build time went from 110 ms to 70 ms per build (−39 ms).
  - Loader chain: i18n-extract.js → (no loaders) (from module identifiers in both builds).
  - Examples: ./src/index.js, ./src/utils/date.js, ./src/widgets/widget59.js, ./src/widgets/widget58.js
  - The resolved module.rules differ between the two sides.
  - File: `webpack.config.js`
- **phase "make" got faster by −60 ms** _(measured)_  
  Measured from compiler hook timestamps across 7+7 builds.
  - Median 263 ms → 202 ms (−60 ms, 95% interval −77 ms to −49 ms).
- **Likely cause: config "rules" changed (\[{"test":"/\\\\.js$/","loaders":\["loaders/i18n-extract.js"\]}\] → \[{"test":"/\\\\.js$/","include":"./src/components","loaders":\["loaders/i18n-ext…)** _(hypothesis)_  
  The phase "make" changed by −60 ms and the resolved webpack option "rules" differs between the sides. BuildLens did not isolate this change, so treat it as a hypothesis; test it by reverting only this option.
  - Resolved option rules: \[{"test":"/\\\\.js$/","loaders":\["loaders/i18n-extract.js"\]}\] → \[{"test":"/\\\\.js$/","include":"./src/components","loaders":\["loaders/i18n-ext…
  - phase "make": −60 ms
  - File: `webpack.config.js`
  - Suggestion: A module rule changed. Narrow the rule with include/exclude so the loader only runs where it is needed.
- **Peak memory fell by 13 MB** _(measured)_  
  Median max RSS of the build process 144 MB → 131 MB.

<sub>BuildLens 0.1.0-beta.1. Cache policy: cold: isolated webpack cache directory deleted before every build; project's own cache setting kept (only its directory is isolated); loader caches outside webpack (e.g. babel-loader cacheDirectory in node\_modules/.cache) are not cleared</sub>