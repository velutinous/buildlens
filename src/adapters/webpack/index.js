// webpack 5 adapter: locating the config, describing the job for the worker
// process, and normalising its output.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeWebpackSample, extractGraph } from '../../trace/normalize.js';

const here = path.dirname(fileURLToPath(import.meta.url));

export const CONFIG_CANDIDATES = [
  'webpack.config.js',
  'webpack.config.cjs',
  'webpack.config.mjs',
  'webpack.config.ts',
  'webpack.config.cts',
  'webpack.config.mts',
  '.webpack/webpack.config.js',
];

export const webpackAdapter = {
  name: 'webpack',
  displayName: 'webpack 5',
  workerPath: path.join(here, 'worker.cjs'),
  capabilities: {
    totalDuration: 'measured',
    phases: 'measured (compiler and compilation hook timestamps)',
    moduleTimings: 'measured (webpack --profile module profile + buildModule/succeedModule intervals)',
    dependencyGraph: 'measured (stats reasons)',
    cache: 'measured (persistent-cache lookups observed on compiler.cache.hooks.get; module rebuild flags from stats)',
    resources: 'measured (process.resourceUsage of the build process)',
    pluginTimings: 'optional (webpack ProfilingPlugin trace in a separate, unmeasured run)',
  },

  detect(root, explicitConfig) {
    if (explicitConfig) {
      const p = path.resolve(root, explicitConfig);
      if (!fs.existsSync(p)) return null;
      return { configPath: path.relative(root, p) };
    }
    for (const c of CONFIG_CANDIDATES) {
      if (fs.existsSync(path.join(root, c))) return { configPath: c };
    }
    return null;
  },

  createJob({ root, configPath, resultPath, outputPath, cacheDirectory, forceFilesystemCache, mode, env, pluginTracePath }) {
    return {
      root,
      configPath,
      resultPath,
      outputPath,
      cacheDirectory,
      forceFilesystemCache: !!forceFilesystemCache,
      mode: mode || null,
      env: env || {},
      pluginTracePath: pluginTracePath || null,
    };
  },

  normalize: normalizeWebpackSample,
  graph: extractGraph,

  /** Files whose change can plausibly affect webpack build time. */
  configPatterns: [
    /(^|\/)webpack\.[^/]*\.(c|m)?(j|t)s$/,
    /(^|\/)(babel\.config\.[cm]?js|\.babelrc(\.[a-z]+)?)$/,
    /(^|\/)tsconfig[^/]*\.json$/,
    /(^|\/)postcss\.config\.[cm]?js$/,
    /(^|\/)\.browserslistrc$/,
    /(^|\/)(swc|\.swcrc)$/,
    /(^|\/)package\.json$/,
    /(^|\/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|npm-shrinkwrap\.json|bun\.lockb?)$/,
  ],
};

export const adapters = { webpack: webpackAdapter };

export function getAdapter(name = 'webpack') {
  const a = adapters[name];
  if (!a) throw new Error(`Unknown adapter "${name}". Available: ${Object.keys(adapters).join(', ')}`);
  return a;
}
