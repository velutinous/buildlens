'use strict';
// Runs ONE webpack build in a fresh Node process and writes a JSON result.
// Started by the BuildLens runner: `node worker.cjs <job.json>`.
// The parent measures wall time and enforces the timeout; this process
// records what only the inside of the build can see.

const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const { pathToFileURL } = require('node:url');
const { performance } = require('node:perf_hooks');
const { BuildLensPlugin } = require('./plugin.cjs');

const RESULT_SCHEMA = 'buildlens/webpack-raw@1';

function fail(resultPath, kind, message, extra) {
  const out = { schema: RESULT_SCHEMA, ok: false, failure: { kind, message: String(message).slice(0, 4000) }, ...extra };
  try {
    fs.writeFileSync(resultPath, JSON.stringify(out));
  } catch {
    /* parent reports missing result */
  }
  process.exitCode = 2;
}

async function loadConfig(job) {
  const file = path.resolve(job.root, job.configPath);
  let mod;
  if (/\.(c?js|json)$/.test(file) && !file.endsWith('.mjs')) {
    try {
      const req = createRequire(file);
      mod = req(file);
    } catch (e) {
      if (e && (e.code === 'ERR_REQUIRE_ESM' || e.code === 'ERR_REQUIRE_ASYNC_MODULE')) {
        mod = await import(pathToFileURL(file).href);
      } else throw e;
    }
  } else {
    mod = await import(pathToFileURL(file).href);
  }
  if (mod && mod.__esModule && mod.default) mod = mod.default;
  else if (mod && typeof mod === 'object' && 'default' in mod && Object.keys(mod).length === 1) mod = mod.default;
  let config = mod;
  if (typeof config === 'function') {
    config = await config(job.env || {}, { mode: job.mode || undefined, env: job.env || {} });
  }
  config = await config;
  if (Array.isArray(config)) {
    if (config.length !== 1) {
      throw Object.assign(new Error('Multi-compiler configs (arrays) are not supported in this beta; select one with --config-index.'), { code: 'BL_MULTI' });
    }
    config = config[0];
  }
  if (!config || typeof config !== 'object') throw new Error('webpack config did not evaluate to an object');
  return config;
}

function loaderNames(identifier) {
  // NormalModule identifiers look like "loaderA??opts!loaderB!/abs/resource".
  const parts = String(identifier).split('!');
  if (parts.length < 2) return [];
  return parts.slice(0, -1).filter(Boolean).map((p) => {
    const clean = p.split('??')[0].split('?')[0];
    const m = clean.match(/node_modules[\\/]((?:@[^\\/]+[\\/])?[^\\/]+)/);
    return m ? m[1].replace(/\\/g, '/') : path.basename(clean);
  });
}

function rel(root, p) {
  if (!p) return p;
  const r = path.relative(root, p);
  return r.startsWith('..') ? p : r.split(path.sep).join('/');
}

function summariseRules(rules, root, out = []) {
  for (const r of rules || []) {
    if (!r || typeof r !== 'object') continue;
    if (Array.isArray(r.oneOf)) summariseRules(r.oneOf, root, out);
    if (Array.isArray(r.rules)) summariseRules(r.rules, root, out);
    const uses = [];
    const pushUse = (u) => {
      if (!u) return;
      if (typeof u === 'string') uses.push(u);
      else if (typeof u === 'function') uses.push('(function)');
      else if (u.loader) uses.push(u.loader);
    };
    if (r.loader) pushUse(r.loader);
    if (Array.isArray(r.use)) r.use.forEach(pushUse);
    else pushUse(r.use);
    if (!uses.length && !r.type) continue;
    out.push({
      test: r.test ? String(r.test) : undefined,
      include: r.include ? String(r.include).split(root).join('.') : undefined,
      exclude: r.exclude ? String(r.exclude).split(root).join('.') : undefined,
      type: r.type,
      loaders: uses.map((u) => {
        const m = String(u).match(/node_modules[\\/]((?:@[^\\/]+[\\/])?[^\\/]+)/);
        return m ? m[1] : rel(root, String(u));
      }),
    });
  }
  return out;
}

function summariseOptions(o, root) {
  const cache = o.cache;
  return {
    mode: o.mode,
    target: Array.isArray(o.target) ? o.target.join(',') : o.target === false ? 'false' : o.target,
    devtool: o.devtool === false ? 'false' : o.devtool,
    parallelism: o.parallelism,
    cache: cache && typeof cache === 'object' ? { type: cache.type, name: cache.name, version: cache.version || undefined } : { type: cache === false ? 'disabled' : String(cache) },
    entry: typeof o.entry === 'object' && o.entry ? Object.keys(o.entry) : [],
    minimize: o.optimization ? o.optimization.minimize : undefined,
    minimizers: ((o.optimization && o.optimization.minimizer) || []).map((m) => {
      if (m === '...') return '(webpack default)';
      const n = m && m.constructor ? m.constructor.name : typeof m;
      return n === 'Object' || n === 'Function' ? '(webpack default)' : n;
    }),
    sideEffects: o.optimization ? o.optimization.sideEffects : undefined,
    concatenateModules: o.optimization ? o.optimization.concatenateModules : undefined,
    splitChunks: o.optimization && o.optimization.splitChunks ? !!o.optimization.splitChunks.chunks : false,
    plugins: (o.plugins || []).filter(Boolean).map((p) => (p.constructor ? p.constructor.name : typeof p)).filter((n) => n !== 'BuildLensPlugin' && n !== 'ProfilingPlugin'),
    rules: summariseRules(o.module && o.module.rules, root),
    resolveExtensions: o.resolve && o.resolve.extensions,
    noParse: o.module && o.module.noParse ? String(o.module.noParse) : undefined,
  };
}

function extractModules(json, root) {
  const out = [];
  const seen = new Set();
  const visit = (m) => {
    if (!m || m.moduleType === 'runtime' || m.type === 'runtime modules') return;
    if (m.type === 'hidden category' || m.type === 'modules by path') {
      (m.children || m.modules || []).forEach(visit);
      return;
    }
    // A concatenated module ("./a.js + 12 modules") is an output-time wrapper
    // whose name depends on how many modules were merged; record its members
    // instead so the graph compares the same modules on both sides.
    if (Array.isArray(m.modules) && m.modules.length && / \+ \d+ modules?$/.test(m.name || '')) {
      m.modules.forEach(visit);
      return;
    }
    if (seen.has(m.name)) return;
    seen.add(m.name);
    const p = m.profile || null;
    out.push({
      name: m.name,
      identifier: m.identifier,
      resource: rel(root, m.nameForCondition || null),
      loaders: loaderNames(m.identifier),
      moduleType: m.moduleType,
      size: m.size,
      built: !!m.built,
      codeGenerated: !!m.codeGenerated,
      cached: !!m.cached,
      cacheable: m.cacheable,
      orphan: !!m.orphan,
      depth: m.depth,
      issuer: m.issuerName || null,
      profile: p
        ? {
            total: p.total,
            resolving: p.resolving,
            restoring: p.restoring,
            building: p.building,
            integration: p.integration,
            storing: p.storing,
            factory: p.factory,
            dependencies: p.dependencies,
          }
        : null,
      reasons: (m.reasons || [])
        .filter((r) => r.moduleName || r.type === 'entry')
        .map((r) => ({ from: r.resolvedModule || r.moduleName || null, type: r.type, loc: r.loc, request: r.userRequest }))
        .slice(0, 200),
      nested: m.modules ? m.modules.map((x) => x.name) : undefined,
    });
  };
  (json.modules || []).forEach(visit);
  return out;
}

async function main() {
  const jobPath = process.argv[2];
  const job = JSON.parse(fs.readFileSync(jobPath, 'utf8'));
  const resultPath = job.resultPath;
  const t0 = performance.now();
  let webpack;
  let webpackVersion;
  let tWebpack = t0;
  try {
    const req = createRequire(path.join(job.root, 'package.json'));
    const wpPath = req.resolve('webpack');
    webpack = req(wpPath);
    webpackVersion = webpack.version;
    tWebpack = performance.now();
  } catch (e) {
    return fail(resultPath, 'webpack-not-found', `Could not resolve webpack from ${job.root}: ${e.message}`);
  }
  if (!webpackVersion || Number(String(webpackVersion).split('.')[0]) < 5) {
    return fail(resultPath, 'unsupported-version', `BuildLens supports webpack 5; found ${webpackVersion}`);
  }

  let config;
  try {
    process.chdir(job.root);
    config = await loadConfig(job);
  } catch (e) {
    return fail(resultPath, e.code === 'BL_MULTI' ? 'unsupported-config' : 'config-error', e.stack || e.message);
  }
  const tConfig = performance.now();

  // Controlled overrides. Each is recorded in the result so reports state
  // exactly what BuildLens changed relative to the project's own config.
  const overrides = {};
  if (job.mode) {
    config.mode = job.mode;
    overrides.mode = job.mode;
  }
  config.profile = true;
  overrides.profile = true;
  if (job.outputPath) {
    config.output = { ...(config.output || {}), path: job.outputPath };
    overrides.outputPath = '(isolated temp dir)';
  }
  if (job.cacheDirectory) {
    const userCache = config.cache;
    const isFs = userCache && typeof userCache === 'object' && userCache.type === 'filesystem';
    if (isFs) {
      config.cache = { ...userCache, cacheDirectory: job.cacheDirectory };
      overrides.cacheDirectory = '(isolated per side)';
    } else if (job.forceFilesystemCache) {
      config.cache = { type: 'filesystem', cacheDirectory: job.cacheDirectory };
      overrides.cache = 'filesystem (forced by --force-fs-cache)';
    }
  }
  config.plugins = [...(config.plugins || [])];
  const lens = new BuildLensPlugin();
  config.plugins.push(lens);
  if (job.pluginTracePath) {
    config.plugins.push(new webpack.debug.ProfilingPlugin({ outputPath: job.pluginTracePath }));
    overrides.profilingPlugin = true;
  }
  config.infrastructureLogging = { ...(config.infrastructureLogging || {}), level: 'none' };

  let compiler;
  try {
    compiler = webpack(config);
  } catch (e) {
    return fail(resultPath, 'config-invalid', e.message);
  }
  const tCompiler = performance.now();
  const options = summariseOptions(compiler.options, job.root);
  const cacheType = compiler.options.cache && compiler.options.cache.type ? compiler.options.cache.type : compiler.options.cache === false ? 'disabled' : 'unknown';

  const stats = await new Promise((resolve) => {
    compiler.run((err, s) => resolve({ err, s }));
  });
  const tDone = performance.now();
  // close() flushes the persistent cache to disk; time it separately.
  await new Promise((resolve) => compiler.close(() => resolve()));
  const tClosed = performance.now();

  if (stats.err) {
    return fail(resultPath, 'build-crashed', stats.err.stack || stats.err.message);
  }
  const json = stats.s.toJson({
    all: false,
    modules: true,
    orphanModules: true,
    cachedModules: true,
    nestedModules: true,
    reasons: true,
    issuer: true,
    depth: true,
    ids: true,
    timings: true,
    version: true,
    assets: true,
    cachedAssets: true,
    errors: true,
    warnings: true,
    errorsCount: true,
    warningsCount: true,
  });
  const errors = (json.errors || []).slice(0, 5).map((e) => String(e.message || e).slice(0, 500));
  const modules = extractModules(json, job.root);
  const ru = process.resourceUsage();
  const mem = process.memoryUsage();
  const d = lens.data;
  const out = {
    schema: RESULT_SCHEMA,
    ok: (json.errorsCount || 0) === 0,
    failure: (json.errorsCount || 0) > 0 ? { kind: 'build-errors', message: errors.join('\n---\n') } : undefined,
    tool: { name: 'webpack', version: webpackVersion },
    node: process.version,
    overrides,
    options,
    cacheType,
    marks: {
      workerStart: 0,
      webpackLoaded: tWebpack - t0,
      configLoaded: tConfig - t0,
      compilerCreated: tCompiler - t0,
      buildDone: tDone - t0,
      cacheClosed: tClosed - t0,
    },
    origin: t0,
    webpackTimeMs: json.time,
    spans: d.spans.map((s) => ({ name: s.name, start: s.start - t0, end: s.end - t0 })),
    assetStageMarks: d.assetStageMarks.map(([n, t]) => [n, t - t0]),
    moduleIntervals: [...d.modules.entries()].map(([id, r]) => [id, r.start - t0, r.end === null ? null : r.end - t0, r.failed ? 1 : 0]),
    cache: d.cache,
    compilations: d.compilations,
    modules,
    assets: (json.assets || []).map((a) => ({ name: a.name, size: a.size, cached: !!a.cached })).slice(0, 500),
    errorsCount: json.errorsCount || 0,
    warningsCount: json.warningsCount || 0,
    resource: {
      maxRssKb: ru.maxRSS,
      userCpuMs: ru.userCPUTime / 1000,
      systemCpuMs: ru.systemCPUTime / 1000,
      fsReads: ru.fsRead,
      fsWrites: ru.fsWrite,
      heapUsedEndMb: mem.heapUsed / 1048576,
      voluntaryContextSwitches: ru.voluntaryContextSwitches,
      involuntaryContextSwitches: ru.involuntaryContextSwitches,
    },
  };
  fs.writeFileSync(resultPath, JSON.stringify(out));
  if (!out.ok) process.exitCode = 3;
}

main().catch((e) => {
  try {
    const job = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
    fail(job.resultPath, 'worker-crashed', e.stack || e.message);
  } catch {
    process.exitCode = 2;
  }
});
