// Synthetic samples for unit tests (clearly fake data; integration tests use real builds).
export function sample({ index = 0, wallMs, make = 100, modules = [], counts, options = {}, cache, cacheType = 'filesystem', kind = 'cold' }) {
  return {
    schema: 'buildlens/sample@1',
    index,
    kind,
    ok: true,
    wallMs,
    tool: { name: 'webpack', version: '5.113.0' },
    inProcess: { startupMs: 5, configMs: 1, compilerCreateMs: 50, buildMs: wallMs - 100, cacheFlushMs: 20, totalMs: wallMs - 20 },
    phases: { compile: make + 50, make, seal: 40 },
    assetStages: { 'optimize-size': 30 },
    spans: [{ name: 'make', start: 60, end: 60 + make }],
    counts: counts || { modules: modules.length, built: modules.length, cached: 0, errors: 0, warnings: 0, assets: 1, assetBytes: 100 },
    cache: cache || { lookups: 0, categories: {} },
    cacheType,
    resource: { maxRssKb: 100 * 1024, userCpuMs: wallMs, systemCpuMs: 10 },
    modules,
    options: { mode: 'production', devtool: 'false', cache: { type: cacheType }, rules: [], plugins: [], minimizers: ['(webpack default)'], ...options },
  };
}

export function mod(name, ms, interval = [0, ms]) {
  return { name, built: true, cached: false, buildMs: ms, attributedMs: ms, total: ms, building: ms, resolving: 0, interval };
}

export function graph(names, edges, entries = [names[0]]) {
  return {
    entries,
    nodes: names.map((n, i) => ({ name: n, size: 1000, depth: i === 0 ? 0 : 1, loaders: [], resource: n.replace(/^\.\//, '') })),
    edges: edges.map(([from, to, type = 'harmony side effect evaluation', loc = '1:0-30']) => ({ from, to, type, loc, request: to })),
  };
}
