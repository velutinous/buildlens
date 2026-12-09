#!/usr/bin/env node
// Creates the BuildLens demonstration repository: a small webpack 5 app
// with a git history that contains two intentional build slowdowns and a
// fix. All content is generated deterministically.
//
//   node examples/make-demo-repo.mjs <target-dir> [--no-install]
//
// History (oldest first):
//   1 Initial app
//   2 Add header component                      (benign)
//   3 Import date helpers from the utils barrel  (SLOWDOWN: pulls ~400 icon modules into the graph)
//   4 Add footer component                      (benign)
//   5 Document the build                        (benign)
//   6 Run the i18n extraction loader on all JS  (SLOWDOWN: an expensive loader on every module)
//   7 Import formatDate directly                (FIX for commit 3)
//   8 Limit the i18n loader to components       (FIX for commit 6)
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const target = args.find((a) => !a.startsWith('--'));
const noInstall = args.includes('--no-install');
if (!target) {
  console.error('usage: node examples/make-demo-repo.mjs <target-dir> [--no-install]');
  process.exit(2);
}
const dir = path.resolve(target);
if (fs.existsSync(dir) && fs.readdirSync(dir).length) {
  console.error(`${dir} exists and is not empty`);
  process.exit(2);
}
fs.mkdirSync(dir, { recursive: true });

const ICONS = 400;
const APP_MODULES = 60;
const WEBPACK_VERSION = '5.113.0';

const git = (...a) =>
  execFileSync('git', a, {
    cwd: dir,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'BuildLens Demo',
      GIT_AUTHOR_EMAIL: 'demo@buildlens.invalid',
      GIT_COMMITTER_NAME: 'BuildLens Demo',
      GIT_COMMITTER_EMAIL: 'demo@buildlens.invalid',
    },
  }).toString();
const write = (rel, text) => {
  const p = path.join(dir, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, text);
};
let day = 1;
const commit = (msg) => {
  const date = `2026-11-${String(day++).padStart(2, '0')}T10:00:00Z`;
  git('add', '-A');
  execFileSync('git', ['commit', '-q', '-m', msg], {
    cwd: dir,
    env: { ...process.env, GIT_AUTHOR_NAME: 'BuildLens Demo', GIT_AUTHOR_EMAIL: 'demo@buildlens.invalid', GIT_COMMITTER_NAME: 'BuildLens Demo', GIT_COMMITTER_EMAIL: 'demo@buildlens.invalid', GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
  });
};

// deterministic pseudo-random
let seed = 42;
const rnd = () => {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed / 0x7fffffff;
};
const pathData = (n) => {
  let d = 'M12 2';
  for (let i = 0; i < n; i++) d += ` L${(rnd() * 24).toFixed(2)} ${(rnd() * 24).toFixed(2)} C${(rnd() * 24).toFixed(2)} ${(rnd() * 24).toFixed(2)} ${(rnd() * 24).toFixed(2)} ${(rnd() * 24).toFixed(2)} ${(rnd() * 24).toFixed(2)} ${(rnd() * 24).toFixed(2)}`;
  return d + ' Z';
};
const camel = (i) => `icon${String(i).padStart(3, '0')}`;

git('init', '-q', '-b', 'main');

// ---- commit 1: initial app ----
write(
  'package.json',
  JSON.stringify(
    {
      name: 'buildlens-demo-app',
      version: '1.0.0',
      private: true,
      description: 'Synthetic app used to demonstrate BuildLens. Not a real product.',
      scripts: { build: 'webpack --config webpack.config.js' },
      devDependencies: { webpack: WEBPACK_VERSION },
    },
    null,
    2,
  ) + '\n',
);
write('.gitignore', 'node_modules\ndist/\n.buildlens/\n');
write(
  'webpack.config.js',
  `const path = require('path');

module.exports = {
  mode: 'production',
  entry: './src/index.js',
  output: { path: path.resolve(__dirname, 'dist'), filename: 'app.[contenthash].js', clean: true },
  cache: { type: 'filesystem', buildDependencies: { config: [__filename] } },
  performance: { hints: false },
};
`,
);
write('src/utils/date.js', `export function formatDate(d) {\n  const pad = (n) => String(n).padStart(2, '0');\n  return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate());\n}\n\nexport function daysBetween(a, b) {\n  return Math.round((b - a) / 86400000);\n}\n`);
let barrel = `// Convenience barrel: re-exports every helper and icon.\nexport * from './date.js';\n`;
for (let i = 0; i < ICONS; i++) {
  const name = camel(i);
  write(
    `src/utils/icons/${name}.js`,
    `// generated icon ${i}\nconst PATHS = [\n  '${pathData(6)}',\n  '${pathData(6)}',\n  '${pathData(5)}',\n];\n\nexport function ${name}(size = 24, color = 'currentColor') {\n  return '<svg xmlns="http://www.w3.org/2000/svg" width="' + size + '" height="' + size + '" viewBox="0 0 24 24" fill="none" stroke="' + color + '">' +\n    PATHS.map((d) => '<path d="' + d + '"/>').join('') + '</svg>';\n}\n\nexport const ${name}Meta = { id: ${i}, name: '${name}', tags: ['generated', 'demo', 'set-${i % 8}'] };\n`,
  );
  barrel += `export { ${name}, ${name}Meta } from './icons/${name}.js';\n`;
}
write('src/utils/index.js', barrel);
for (let i = 0; i < APP_MODULES; i++) {
  const deps = i > 0 ? [`import { widget${i - 1} } from './widget${i - 1}.js';`] : [];
  write(
    `src/widgets/widget${i}.js`,
    `${deps.join('\n')}\n// widget ${i}\nexport function widget${i}(state) {\n  const items = [];\n  for (let k = 0; k < ${3 + (i % 5)}; k++) items.push({ id: k, label: 'item ' + k + ' of widget ${i}', active: state.active === k });\n  return { name: 'widget${i}', items${i > 0 ? `, child: widget${i - 1}(state)` : ''} };\n}\n`,
  );
}
const indexWith = (dateImport, extras = []) =>
  `${dateImport}\nimport { widget${APP_MODULES - 1} } from './widgets/widget${APP_MODULES - 1}.js';\n${extras.map((e) => e.import).join('\n')}\n\nexport function render(now = new Date(0)) {\n  const tree = widget${APP_MODULES - 1}({ active: 1 });\n  return [${extras.map((e) => e.call + ', ').join('')}'Built ' + formatDate(now), JSON.stringify(tree).length].join('\\n');\n}\n\nif (typeof document !== 'undefined') document.body.textContent = render(new Date());\n`;
write('src/index.js', indexWith(`import { formatDate } from './utils/date.js';`));
write('README.md', '# BuildLens demo app\n\nSynthetic app for demonstrating BuildLens. Build with `npx webpack`.\n');
if (!noInstall) {
  console.error('installing webpack to create package-lock.json ...');
  execFileSync('npm', ['install', '--no-audit', '--no-fund', '--ignore-scripts'], { cwd: dir, stdio: ['ignore', 'ignore', 'inherit'] });
}
commit('Initial app');

// ---- commit 2: header ----
const header = { import: `import { header } from './components/header.js';`, call: `header('Demo')` };
write('src/components/header.js', `export function header(title) {\n  return '== ' + title.toUpperCase() + ' ==';\n}\n`);
write('src/index.js', indexWith(`import { formatDate } from './utils/date.js';`, [header]));
commit('Add header component');

// ---- commit 3: barrel import (slowdown) ----
write('src/index.js', indexWith(`import { formatDate } from './utils/index.js';`, [header]));
commit('Import date helpers from the utils barrel');

// ---- commit 4: footer ----
const footer = { import: `import { footer } from './components/footer.js';`, call: `footer(2026)` };
write('src/components/footer.js', `export function footer(year) {\n  return '(c) ' + year + ' Demo';\n}\n`);
write('src/index.js', indexWith(`import { formatDate } from './utils/index.js';`, [header, footer]));
commit('Add footer component');

// ---- commit 5: docs ----
write('README.md', '# BuildLens demo app\n\nSynthetic app for demonstrating BuildLens. Build with `npx webpack`.\n\nThe history contains intentional build slowdowns; see the BuildLens docs.\n');
commit('Document the build');

// ---- commit 6: expensive loader on every module (slowdown) ----
write(
  'loaders/i18n-extract.js',
  `// Collects t('...') message keys for translators.
// DELIBERATELY EXPENSIVE: it hashes the source repeatedly to stand in for a
// heavy transform, so the BuildLens demo has a loader-driven slowdown.
const crypto = require('crypto');

module.exports = function i18nExtract(source) {
  let digest = '';
  for (let i = 0; i < 400; i++) digest = crypto.createHash('sha256').update(digest + source).digest('hex');
  const keys = [...source.matchAll(/t\\('([^']+)'\\)/g)].map((m) => m[1]);
  return source + '\\n/* i18n keys: ' + keys.length + ' (' + digest.slice(0, 8) + ') */\\n';
};
`,
);
const cfg6 = fs
  .readFileSync(path.join(dir, 'webpack.config.js'), 'utf8')
  .replace("  performance: { hints: false },\n", "  performance: { hints: false },\n  module: {\n    rules: [{ test: /\\.js$/, use: path.resolve(__dirname, 'loaders/i18n-extract.js') }],\n  },\n");
write('webpack.config.js', cfg6);
write('src/components/header.js', `const t = (s) => s;\nexport function header(title) {\n  return t('header.prefix') + ' ' + title.toUpperCase() + ' ==';\n}\n`);
commit('Run the i18n extraction loader on all JS');

// ---- commit 7: fix the barrel import ----
write('src/index.js', indexWith(`import { formatDate } from './utils/date.js';`, [header, footer]));
commit('Import formatDate directly');

// ---- commit 8: scope the loader ----
write('webpack.config.js', cfg6.replace("use: path.resolve(__dirname, 'loaders/i18n-extract.js') }", "include: path.resolve(__dirname, 'src/components'), use: path.resolve(__dirname, 'loaders/i18n-extract.js') }"));
commit('Limit the i18n loader to components');

const log = git('log', '--reverse', '--format=%h %s');
console.log(`demo repository created at ${dir}\n\n${log}`);
