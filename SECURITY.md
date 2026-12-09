# Security policy

## Supported versions

Only the latest release receives fixes during the beta.

## Reporting a vulnerability

Please report vulnerabilities privately through GitHub's **Report a vulnerability** button on the repository's Security tab (private vulnerability reporting). Do not open a public issue.

Include the BuildLens version, Node.js version, operating system, the command you ran and, if possible, a minimal repository that reproduces the problem. You should get a first response within 7 days.

## Scope

BuildLens runs the code of the revisions it benchmarks (webpack configs, loaders, plugins, optionally install scripts). That is by design and documented in [docs/security-model.md](docs/security-model.md); running BuildLens on untrusted code is not a vulnerability in BuildLens. In scope, for example:

- BuildLens changing or deleting files in your checkout, or leaving your git state different from how it found it;
- script execution in the HTML report from data in the benchmarked repository;
- secrets from the environment or command line reaching stored results or reports;
- path traversal through stored result ids or report paths;
- install scripts running although `--allow-scripts` was not given.
