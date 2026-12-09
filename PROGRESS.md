# Progress

## Current objective
Publish BuildLens 0.1.0-beta.1 publicly at github.com/velutinous/buildlens with CI passing, a release with the tested tarball and checksums, and the static demo site on GitHub Pages.

## Completed (implemented and tested)
- webpack 5 adapter (worker per build, in-compiler plugin): phases, processAssets stages, module intervals, loaders, graph, cache lookups, resources, resolved options, optional ProfilingPlugin run.
- Runner: worktrees, installs with `--ignore-scripts`, cold/warm, warm-ups, interleaving, timeouts, budget, cancellation, adaptive runs, checkout fingerprint.
- Statistics, graph diff, findings (measured / hypothesis / waiting), store, terminal / Markdown / JSON / HTML reports, Chrome trace export, stats import, bounded bisection, doctor.
- Demo repository generator and `examples/run-demo.sh`; published outputs in `docs/demo/` (2026-12-07 run).
- Docs: README, ARCHITECTURE, methodology, adapters, CI, security model, research, CONTRIBUTING, SECURITY, CHANGELOG, LICENSE (MIT), third-party notices, issue and PR templates.
- GitHub Action (`action.yml`), CI workflow (lint; Node 22/24 x webpack 5.113.0/5.94.0; pack + clean install; action self-test), Pages workflow (`scripts/build-site.mjs`).
- Screenshots and a recording of the real report in `docs/images/`.

## Decisions
- Name kept: no npm package named buildlens; GitHub namesakes solve different problems (docs/research.md).
- webpack 5 first: deepest documented profiling surface.
- No runtime dependencies; webpack is loaded from the user's project.
- Not published to the npm registry during the beta (would be a new external commitment); install from the release tarball or the git tag.
- Concatenated modules ("a.js + N modules") are replaced by their members so the graph is stable across webpack versions (found while testing 5.94.0).
- An unchanged module whose interval grows while many new modules build alongside it is a hypothesis (contention), not a regression.

## Test results (local, 2026-12-07)
- `npm test`: 72/72 pass with webpack 5.113.0; 72/72 with webpack 5.94.0 (before the last two unit tests were added: 68/68 integration + unit).
- `npm run lint`: 44 files ok.
- `npm pack` → installed into an empty project → `buildlens compare` on the demo repo: regression detected, report written.

## Not verified here
- CI on GitHub-hosted runners (Node 24 leg, action self-test) until the first push.
- macOS and Windows.
- `npx github:velutinous/buildlens#v0.1.0-beta.1` (needs the published tag).

## Blockers
- Publishing needs the owner's signed-in browser (repo creation, settings, Pages, release). Source may be pushed with git (owner's decision, 2026-12-07).

## Next concrete action
Create the public repository velutinous/buildlens in Chrome, push the source, enable Pages (source: GitHub Actions), check CI in Chrome, then create the v0.1.0-beta.1 release with the tarball and SHA256SUMS.
