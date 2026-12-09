// Turns a raw adapter result into BuildLens's tool-neutral sample format.
// Adapters for other build tools produce the same shape.

export const SAMPLE_SCHEMA = 'buildlens/sample@1';

/** Durations between consecutive processAssets stage marks. */
export function assetStageDurations(marks) {
  const out = {};
  for (let i = 0; i < marks.length - 1; i++) {
    const [name, t] = marks[i];
    const next = marks[i + 1][1];
    const d = next - t;
    if (name === 'end') continue;
    out[name] = (out[name] || 0) + d;
  }
  return out;
}

const PHASE_ORDER = ['make', 'finish-modules', 'seal', 'optimize-dependencies', 'optimize', 'ids', 'code-generation', 'hash', 'process-assets', 'emit'];

export function phaseDurations(spans) {
  const out = {};
  for (const s of spans) out[s.name] = (out[s.name] || 0) + (s.end - s.start);
  return out;
}

/**
 * @param raw   worker JSON
 * @param meta  {index, kind, warmup, wallMs, startedAt, load}
 */
export function normalizeWebpackSample(raw, meta) {
  const base = {
    schema: SAMPLE_SCHEMA,
    index: meta.index,
    kind: meta.kind,
    warmup: !!meta.warmup,
    startedAt: meta.startedAt,
    wallMs: meta.wallMs,
    load: meta.load,
    ok: !!(raw && raw.ok),
    failure: raw ? raw.failure : { kind: 'no-result', message: meta.stderr || 'worker produced no result' },
  };
  if (!raw || !raw.modules) return base;
  const m = raw.marks;
  const phases = phaseDurations(raw.spans || []);
  const assetStages = assetStageDurations(raw.assetStageMarks || []);
  const byId = new Map();
  for (const mod of raw.modules) byId.set(mod.identifier, mod);
  const intervals = new Map();
  for (const [id, s, e, failed] of raw.moduleIntervals || []) intervals.set(id, [s, e, failed]);
  const attributed = attributeIntervals(
    raw.modules.map((mod) => {
      const iv = intervals.get(mod.identifier);
      return iv && iv[1] !== null ? [iv[0], iv[1]] : null;
    }),
  );
  const modules = raw.modules.map((mod, i) => {
    const iv = intervals.get(mod.identifier);
    const p = mod.profile || {};
    const has = iv && iv[1] !== null;
    return {
      name: mod.name,
      built: mod.built,
      cached: mod.cached,
      // measured wall interval buildModule -> succeedModule (includes async waits)
      buildMs: has ? round(iv[1] - iv[0]) : null,
      // concurrency-adjusted share of that interval (sums to <= busy wall time)
      attributedMs: has ? round(attributed[i]) : null,
      // webpack --profile fields (integers, ms; resolving includes queue wait)
      total: p.total ?? null,
      building: p.building ?? null,
      resolving: p.resolving ?? null,
      restoring: p.restoring ?? null,
      interval: has ? [round(iv[0]), round(iv[1])] : null,
    };
  });
  const builtCount = raw.modules.filter((x) => x.built).length;
  const cachedCount = raw.modules.filter((x) => x.cached).length;
  return {
    ...base,
    tool: raw.tool,
    node: raw.node,
    webpackTimeMs: raw.webpackTimeMs,
    inProcess: {
      startupMs: round(m.webpackLoaded),
      configMs: round(m.configLoaded - m.webpackLoaded),
      compilerCreateMs: round(m.compilerCreated - m.configLoaded),
      buildMs: round(m.buildDone - m.compilerCreated),
      cacheFlushMs: round(m.cacheClosed - m.buildDone),
      totalMs: round(m.cacheClosed),
    },
    phases: mapRound(phases),
    assetStages: mapRound(assetStages),
    spans: (raw.spans || []).map((s) => ({ name: s.name, start: round(s.start), end: round(s.end) })),
    counts: {
      modules: raw.modules.length,
      built: builtCount,
      cached: cachedCount,
      errors: raw.errorsCount,
      warnings: raw.warningsCount,
      assets: (raw.assets || []).length,
      assetBytes: (raw.assets || []).reduce((a, x) => a + (x.size || 0), 0),
    },
    cache: raw.cache,
    cacheType: raw.cacheType,
    resource: raw.resource,
    modules,
    options: raw.options,
    overrides: raw.overrides,
  };
}

/**
 * Concurrency-adjusted attribution: walk the timeline and split every
 * instant equally among the modules building at that instant. The result
 * for a module is its share of wall time; shares never sum to more than the
 * time during which any module was building.
 */
export function attributeIntervals(list) {
  const out = new Array(list.length).fill(0);
  const ev = [];
  list.forEach((iv, i) => {
    if (!iv || !(iv[1] > iv[0])) return;
    ev.push([iv[0], 1, i], [iv[1], -1, i]);
  });
  ev.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const active = new Set();
  let last = null;
  for (const [t, type, i] of ev) {
    if (last !== null && active.size && t > last) {
      const share = (t - last) / active.size;
      for (const j of active) out[j] += share;
    }
    last = t;
    if (type === 1) active.add(i);
    else active.delete(i);
  }
  return out;
}

/** Static graph (modules + edges) from one raw result. */
export function extractGraph(raw) {
  const nodes = raw.modules.map((m) => ({
    name: m.name,
    resource: m.resource,
    loaders: m.loaders,
    size: m.size,
    depth: m.depth,
    issuer: m.issuer,
    orphan: m.orphan,
    moduleType: m.moduleType,
    nested: m.nested,
  }));
  const names = new Set(nodes.map((n) => n.name));
  const edges = [];
  const seen = new Set();
  for (const m of raw.modules) {
    for (const r of m.reasons || []) {
      if (!r.from) continue;
      const key = `${r.from}\u0000${m.name}`;
      if (seen.has(key)) continue;
      seen.add(key);
      edges.push({ from: r.from, to: m.name, type: r.type, loc: r.loc, request: r.request, known: names.has(r.from) });
    }
  }
  const entries = raw.modules.filter((m) => (m.reasons || []).some((r) => r.type === 'entry')).map((m) => m.name);
  return { nodes, edges, entries };
}

function round(x) {
  return typeof x === 'number' ? Math.round(x * 100) / 100 : x;
}

function mapRound(o) {
  const out = {};
  for (const [k, v] of Object.entries(o)) out[k] = round(v);
  return out;
}

export { PHASE_ORDER };
