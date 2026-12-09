# Security model

## The core fact

**Benchmarking a revision runs that revision's code.** A webpack config is a JavaScript program; loaders and plugins are programs; installing dependencies can run lifecycle scripts. BuildLens is a measurement tool, not a sandbox. Treat every revision you benchmark as code you are executing with your own user's privileges.

Do not run `buildlens compare`, `bench` or `bisect` on revisions you would not run `npx webpack` on. For untrusted code (for example pull requests from forks in CI), run BuildLens inside a disposable container or VM, or in a CI job with no secrets and read-only tokens.

## What BuildLens does to limit risk

| Risk | Mitigation |
|---|---|
| Install scripts in a benchmarked revision | Dependency installs in worktrees use `--ignore-scripts` by default; `--allow-scripts` opts in. |
| Changes to your checkout or uncommitted work | Other revisions are built in temporary detached `git worktree`s under the OS temp directory. BuildLens never checks out, resets, stashes or cleans your working tree. It fingerprints `HEAD`, `git status` and `git diff` before and after a run and fails loudly if they changed when no build ran in your checkout. |
| Runaway or hanging builds | Every build and install runs in its own process group with a timeout (`--timeout`, default 600 s); on timeout or Ctrl-C the whole group is sent SIGTERM, then SIGKILL. `--budget` caps total time. Bisection requires `--allow-bisect` and is bounded by `--max-steps`. |
| Git argument injection from revision names | Revisions starting with `-` or containing control characters are rejected; `git rev-parse` is called with `--end-of-options`. |
| Untrusted content in reports (module names, paths, error messages come from the benchmarked repository) | The HTML report embeds data as JSON with `<`, `>`, `&`, U+2028 and U+2029 escaped and inserts every value with `textContent`. A Content-Security-Policy allows only the report's own script (pinned by SHA-256 hash) and no network access. Markdown output escapes HTML and table characters. Tests cover a module named `</script><img onerror=…>`. |
| Path traversal through stored result ids | Store ids are restricted to `[A-Za-z0-9_-]`. |
| Oversized inputs | Imported stats files are capped at 512 MB and ProfilingPlugin traces at 256 MB; child process output is kept as a 16 KB tail. |

## Secrets

- BuildLens never records environment variables.
- Commands, error messages and paths that are stored or printed pass through a redactor that removes `key=value` secrets (`token`, `secret`, `password`, `api_key`, `auth` …), `--token value` flags, credentials in URLs, common token formats (GitHub, npm, AWS access keys, Slack, `sk-` keys) and replaces your home directory with `~`.
- Redaction is best effort. Review `.buildlens/` before sharing it; it is git-ignored by default (BuildLens writes a `.gitignore` containing `*` into it).
- The report and JSON include module paths, commit subjects and your machine's CPU model and OS version. Decide whether that is acceptable before publishing a report.

## Network

BuildLens itself makes no network requests. Dependency installs (`npm ci` and friends) use the network as configured for your package manager. The HTML report makes no requests.

## Reporting vulnerabilities

See [SECURITY.md](../SECURITY.md).
