# Using BuildLens in CI

## GitHub Actions

```yaml
name: Build time
on: pull_request
permissions:
  contents: read
jobs:
  buildlens:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v6
        with:
          fetch-depth: 0            # BuildLens needs the base commit
      - uses: actions/setup-node@v6
        with:
          node-version: 22
          cache: npm
      - run: npm ci               # the head side is the checked-out tree
      - uses: velutinous/buildlens@v0.1.0-beta.1
        with:
          runs: '5'
          max-runs: '10'
          fail-on-regression: 'false'
```

The action compares the pull request's base commit with the checked-out tree and writes the Markdown report to the job summary. Outputs: `verdict`, `delta-ms`, `report-dir` (contains `report.html`; upload it with `actions/upload-artifact` if you want the full report).

| Input | Default | Meaning |
|---|---|---|
| `base` | PR base SHA, else `HEAD~1` | baseline revision |
| `head` | `.` | revision to compare; `.` is the working tree |
| `runs` / `max-runs` | 5 / 10 | measured builds per side; extra runs while inconclusive |
| `kind` | `cold` | `cold`, `warm` or `both` |
| `threshold-ms` / `threshold-pct` | 50 / 3 | materiality |
| `fail-on-regression` | `false` | fail the step on a regression verdict |
| `install` | `auto` | install policy for the baseline worktree |
| `working-directory` | `.` | project directory |
| `extra-args` | | more `buildlens compare` flags |

## Noise on shared runners

GitHub-hosted runners are shared virtual machines. Expect a robust spread of several percent and sometimes much more. BuildLens interleaves the two sides so drift hits both, and reports *inconclusive* rather than guessing, but small changes (a few percent) are often not resolvable on these machines. In practice:

- start with `fail-on-regression: 'false'` and read the reports for a while;
- raise `threshold-pct` (for example to 5–10) before failing builds on it;
- use a self-hosted runner with a fixed CPU governor for tighter numbers.

## Untrusted pull requests

Benchmarking runs the pull request's code (webpack config, loaders, plugins). Run the job on `pull_request` (not `pull_request_target`), with `contents: read` and no secrets. See [security-model.md](security-model.md).

## Other CI systems

Any CI with Node.js 22+ and git works:

```bash
npx --yes github:velutinous/buildlens#v0.1.0-beta.1 compare origin/main . --format markdown --fail-on-regression > buildlens.md
```

or install the release tarball (see the README). Exit codes: 0 done, 1 regression with `--fail-on-regression`, 2 error, 130 cancelled.
