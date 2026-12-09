# Third-party notices

BuildLens has **no runtime dependencies**. The published package contains only BuildLens's own code (MIT, see [LICENSE](LICENSE)).

## Used at run time, but not bundled

| Component | How BuildLens uses it | Licence |
|---|---|---|
| [webpack](https://github.com/webpack/webpack) 5.x | Loaded from *your project's* `node_modules` (optional peer dependency); never shipped with BuildLens | MIT |
| [Node.js](https://nodejs.org/) 22+ | Runtime | MIT and others |
| [git](https://git-scm.com/) | Called as a subprocess for worktrees and history | GPL-2.0 (not linked, not distributed) |

## Development only (not in the package)

| Component | Purpose | Licence |
|---|---|---|
| webpack 5.113.0 | Integration tests and the demo project | MIT |
| Playwright (pre-installed in the build environment, not a dependency) | README screenshots | Apache-2.0 |

The HTML report is self-contained: its script and styles are BuildLens's own code and it loads nothing from the network.
