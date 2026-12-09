# Contributing

Thanks for helping. BuildLens is a beta; issues with a reproducible case are the most useful contribution.

## Development setup

```bash
git clone https://github.com/velutinous/buildlens
cd buildlens
npm ci            # installs webpack 5.113.0 for the tests; BuildLens itself has no runtime dependencies
npm test          # unit + integration tests (real webpack builds, about 1-2 minutes)
npm run test:unit # unit tests only, a few seconds
npm run lint
```

Requirements: Node.js 22 or newer, git.

To try the CLI on the demo project:

```bash
node examples/make-demo-repo.mjs /tmp/bl-demo
cd /tmp/bl-demo
node /path/to/buildlens/bin/buildlens.js compare HEAD~6 HEAD~5
```

## Ground rules

- **No invented numbers.** Anything in docs, tests or reports that looks like a measurement must come from a real run, and say how it was produced. Unit tests use synthetic samples and say so.
- **Measured vs hypothesis.** A finding is *measured* only if every number in it was observed. Links between a measurement and a plausible cause are *hypotheses*.
- **Unavailable is not zero.** If a tool cannot measure something, leave it out of the sample.
- **Don't touch the user's checkout.** Anything that builds another revision does it in a temporary worktree.
- **No runtime dependencies** without discussion in an issue first.
- Every behaviour change comes with a test. Integration tests use the generated demo repository and the webpack from this package's `devDependencies`, so they need no network.

## Pull requests

Keep them focused, describe what you measured to check the change, and update `CHANGELOG.md` under *Unreleased*. CI runs the tests on Node 22 and 24 with webpack 5.113.0 and 5.94.0.

## Adding an adapter

See [docs/adapters.md](docs/adapters.md). Open an issue first so we can agree what the tool can actually measure.
