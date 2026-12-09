'use strict';
// BuildLensWebpackPlugin: measures phase boundaries, per-module build
// intervals and persistent-cache lookups from inside a webpack 5 compiler.
// Every number recorded here is a direct observation (a timestamp taken in a
// hook, or the value a cache lookup returned). Nothing is inferred.

const { performance } = require('node:perf_hooks');

const PLUGIN = 'BuildLensPlugin';
const now = () => performance.now();

// processAssets stages documented on webpack's Compilation class. We place a
// boundary mark just before each stage so time between marks is attributed
// to the plugins tapped at that stage (e.g. OPTIMIZE_SIZE = minifiers).
const ASSET_STAGES = [
  ['additional', -2000],
  ['pre-process', -1000],
  ['derived', -200],
  ['additions', -100],
  ['optimize', 100],
  ['optimize-count', 200],
  ['optimize-compatibility', 300],
  ['optimize-size', 400],
  ['dev-tooling', 500],
  ['optimize-inline', 700],
  ['summarize', 1000],
  ['optimize-hash', 2500],
  ['optimize-transfer', 3000],
  ['analyse', 4000],
  ['report', 5000],
];

function cacheCategory(identifier) {
  const s = String(identifier);
  const bar = s.indexOf('|');
  return bar === -1 ? s.slice(0, 60) : s.slice(0, bar);
}

class BuildLensPlugin {
  constructor() {
    this.data = {
      marks: [], // [name, ms]
      spans: [], // {name, start, end}
      modules: new Map(), // identifier -> {start, end, failed}
      assetStageMarks: [], // [stage, ms]
      cache: { lookups: 0, categories: {} },
      compilations: 0,
    };
    this._open = new Map();
  }

  _begin(name) {
    this._open.set(name, now());
  }

  _end(name) {
    const start = this._open.get(name);
    if (start === undefined) return;
    this._open.delete(name);
    this.data.spans.push({ name, start, end: now() });
  }

  apply(compiler) {
    const d = this.data;
    const first = { name: PLUGIN, stage: -Infinity };
    const last = { name: PLUGIN, stage: Infinity };
    const h = compiler.hooks;

    h.beforeRun.tap(first, () => d.marks.push(['run', now()]));
    h.beforeCompile.tap(first, () => this._begin('compile'));
    h.make.tap(first, () => this._begin('make'));
    h.finishMake.tap(last, () => this._end('make'));
    h.afterCompile.tap(last, () => this._end('compile'));
    h.emit.tap(first, () => this._begin('emit'));
    h.afterEmit.tap(last, () => this._end('emit'));
    h.done.tap(first, () => d.marks.push(['done', now()]));

    h.thisCompilation.tap(first, (compilation) => {
      d.compilations++;
      const c = compilation.hooks;
      c.buildModule.tap(first, (module) => {
        d.modules.set(module.identifier(), { start: now(), end: null, failed: false });
      });
      const finish = (failed) => (module) => {
        const rec = d.modules.get(module.identifier());
        if (rec && rec.end === null) {
          rec.end = now();
          rec.failed = failed;
        }
      };
      c.succeedModule.tap(last, finish(false));
      c.failedModule.tap(last, finish(true));

      c.finishModules.tap(first, () => this._begin('finish-modules'));
      // finishModules is async in webpack 5; afterSeal/seal ordering gives
      // the end: the next observable boundary is seal.
      c.seal.tap(first, () => {
        this._end('finish-modules');
        this._begin('seal');
      });
      c.afterSeal.tap(last, () => this._end('seal'));
      c.optimizeDependencies.tap(first, () => this._begin('optimize-dependencies'));
      c.afterOptimizeDependencies.tap(last, () => this._end('optimize-dependencies'));
      c.optimize.tap(first, () => this._begin('optimize'));
      c.afterOptimizeChunkModules.tap(last, () => this._end('optimize'));
      c.beforeModuleIds.tap(first, () => this._begin('ids'));
      c.afterOptimizeChunkIds.tap(last, () => this._end('ids'));
      c.beforeCodeGeneration.tap(first, () => this._begin('code-generation'));
      c.afterCodeGeneration.tap(last, () => this._end('code-generation'));
      c.beforeHash.tap(first, () => this._begin('hash'));
      c.afterHash.tap(last, () => this._end('hash'));
      c.processAssets.tap({ name: PLUGIN, stage: -Infinity }, () => this._begin('process-assets'));
      for (const [label, stage] of ASSET_STAGES) {
        c.processAssets.tap({ name: PLUGIN, stage: stage - 0.5 }, () => {
          d.assetStageMarks.push([label, now()]);
        });
      }
      c.processAssets.tap({ name: PLUGIN, stage: Infinity }, () => {
        d.assetStageMarks.push(['end', now()]);
      });
      c.afterProcessAssets.tap(last, () => this._end('process-assets'));
    });

    // Persistent cache: observe every lookup and the value it resolved to.
    // A tap before the memory layer (stage -10) sees every lookup; a tap after
    // it (stage 0) is only reached when memory did not answer.
    const cache = compiler.cache;
    if (cache && cache.hooks && cache.hooks.get) {
      const pending = new Map();
      cache.hooks.get.tapAsync({ name: PLUGIN, stage: -100 }, (identifier, etag, gotHandlers, cb) => {
        const entry = { t: now(), memoryMiss: false };
        let list = pending.get(identifier);
        if (!list) pending.set(identifier, (list = []));
        list.push(entry);
        gotHandlers.push((result, done) => {
          const l = pending.get(identifier);
          if (l) {
            const i = l.indexOf(entry);
            if (i !== -1) l.splice(i, 1);
            if (l.length === 0) pending.delete(identifier);
          }
          const cat = cacheCategory(identifier);
          const c = (d.cache.categories[cat] ||= { lookups: 0, memoryHits: 0, persistentHits: 0, misses: 0, lookupMs: 0 });
          c.lookups++;
          d.cache.lookups++;
          c.lookupMs += now() - entry.t;
          if (result === undefined || result === null) c.misses++;
          else if (entry.memoryMiss) c.persistentHits++;
          else c.memoryHits++;
          done();
        });
        cb();
      });
      cache.hooks.get.tapAsync({ name: PLUGIN, stage: 0 }, (identifier, etag, gotHandlers, cb) => {
        const l = pending.get(identifier);
        if (l && l.length) l[l.length - 1].memoryMiss = true;
        cb();
      });
    }
  }
}

module.exports = { BuildLensPlugin, ASSET_STAGES, cacheCategory };
