### BuildLens: 🔴 Regression

cold webpack builds of `6b3aa4c` (base) and `a0e4fb3` (head), 7 + 7 interleaved runs.

| Metric | Base (median) | Head (median) | Change | 95% interval | Verdict |
|---|---:|---:|---:|---|---|
| Total build (process wall time) | 1545 ms ±6.5% | 2137 ms ±5.9% | +592 ms (38.4%) | +431 ms to +697 ms | regression |
| Compilation (run to done) | 1023 ms ±7.2% | 1498 ms ±5.0% | +475 ms (46.4%) | +449 ms to +656 ms | regression |
| Load webpack | 2 ms ±4.5% | 3 ms ±16.4% | +1 ms (36.2%) | -0 ms to +1 ms | no-material-change |
| Load config | 0 ms ±12.6% | 1 ms ±20.3% | +0 ms (8.5%) | -0 ms to +0 ms | no-material-change |
| Create compiler (incl. cache restore) | 261 ms ±9.2% | 276 ms ±2.9% | +15 ms (5.8%) | -3 ms to +47 ms | inconclusive |
| Persist cache on close | 172 ms ±5.3% | 175 ms ±15.5% | +3 ms (1.9%) | -17 ms to +31 ms | inconclusive |
| User CPU time | 1928 ms ±7.3% | 2594 ms ±4.3% | +667 ms (34.6%) | +462 ms to +783 ms | regression |
| System CPU time | 253 ms ±6.5% | 268 ms ±16.1% | +14 ms (5.7%) | -32 ms to +53 ms | inconclusive |
| Peak memory (max RSS, MB) | 157 MB ±0.3% | 165 MB ±0.3% | +8 MB | 7 to 8 MB | no-material-change |

**Findings**

- **465 modules now run through i18n-extract.js** _(measured)_  
  Their concurrency-adjusted build time went from 225 ms to 602 ms per build (+377 ms).
  - Loader chain: (no loaders) → i18n-extract.js (from module identifiers in both builds).
  - Examples: ./src/index.js, ./src/utils/date.js, ./src/widgets/widget59.js, ./src/components/header.js
  - The resolved module.rules differ between the two sides.
  - File: `webpack.config.js`
  - Suggestion: Limit the rule that adds i18n-extract.js with include/exclude so it only runs on the files that need it, and check the loader itself for expensive work.
- **phase "make" got slower by +497 ms** _(measured)_  
  Measured from compiler hook timestamps across 7+7 builds.
  - Median 588 ms → 1085 ms (+497 ms, 95% interval +446 ms to +635 ms).
- **Likely cause: config "rules" changed (\[\] → \[{"test":"/\\\\.js$/","loaders":\["loaders/i18n-extract.js"\]}\])** _(hypothesis)_  
  The phase "make" changed by +497 ms and the resolved webpack option "rules" differs between the sides. BuildLens did not isolate this change, so treat it as a hypothesis; test it by reverting only this option.
  - Resolved option rules: \[\] → \[{"test":"/\\\\.js$/","loaders":\["loaders/i18n-extract.js"\]}\]
  - phase "make": +497 ms
  - File: `webpack.config.js`
  - Suggestion: A module rule changed. Narrow the rule with include/exclude so the loader only runs where it is needed.

<sub>BuildLens 0.1.0-beta.1. Cache policy: cold: isolated webpack cache directory deleted before every build; project's own cache setting kept (only its directory is isolated); loader caches outside webpack (e.g. babel-loader cacheDirectory in node\_modules/.cache) are not cleared</sub>