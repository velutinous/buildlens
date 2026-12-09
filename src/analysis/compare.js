// Builds a comparison between a baseline and a candidate benchmark.
import { compareMetric, summarize, DEFAULT_THRESHOLDS } from './stats.js';
import { diffGraphs } from './graph.js';
import { buildFindings } from './findings.js';

export const COMPARISON_SCHEMA = 'buildlens/comparison@1';

const ok = (samples) => samples.filter((s) => s.ok);

export const METRICS = [
  { key: 'wallMs', label: 'Total build (process wall time)', get: (s) => s.wallMs, primary: true },
  { key: 'inProcess.buildMs', label: 'Compilation (run to done)', get: (s) => s.inProcess?.buildMs },
  { key: 'inProcess.startupMs', label: 'Load webpack', get: (s) => s.inProcess?.startupMs },
  { key: 'inProcess.configMs', label: 'Load config', get: (s) => s.inProcess?.configMs },
  { key: 'inProcess.compilerCreateMs', label: 'Create compiler (incl. cache restore)', get: (s) => s.inProcess?.compilerCreateMs },
  { key: 'inProcess.cacheFlushMs', label: 'Persist cache on close', get: (s) => s.inProcess?.cacheFlushMs },
  { key: 'resource.userCpuMs', label: 'User CPU time', get: (s) => s.resource?.userCpuMs },
  { key: 'resource.systemCpuMs', label: 'System CPU time', get: (s) => s.resource?.systemCpuMs },
  { key: 'resource.maxRssMb', label: 'Peak memory (max RSS, MB)', get: (s) => (s.resource ? s.resource.maxRssKb / 1024 : undefined), unit: 'MB' },
];

const PHASES = ['make', 'finish-modules', 'seal', 'optimize-dependencies', 'optimize', 'ids', 'code-generation', 'hash', 'process-assets', 'emit'];

function sideSummary(kindResult) {
  const s = ok(kindResult.samples);
  const first = s[0];
  return {
    samples: kindResult.samples.length,
    okSamples: s.length,
    warmups: kindResult.warmups.length,
    failures: kindResult.samples.filter((x) => !x.ok).map((x) => ({ index: x.index, kind: x.failure?.kind, message: String(x.failure?.message || '').slice(0, 600) })),
    tool: first?.tool,
    options: first?.options,
    overrides: first?.overrides,
    cacheType: first?.cacheType,
    counts: first?.counts,
  };
}

/** Median per-module profile times across samples. */
export function moduleMedians(samples) {
  const acc = new Map();
  for (const s of samples) {
    for (const m of s.modules || []) {
      let a = acc.get(m.name);
      if (!a) acc.set(m.name, (a = { name: m.name, total: [], building: [], resolving: [], attributed: [], built: 0, cached: 0, n: 0 }));
      a.n++;
      if (m.built) a.built++;
      if (m.cached) a.cached++;
      // primary per-module time: measured build interval, else profile total
      const t = typeof m.buildMs === 'number' ? m.buildMs : m.total;
      if (typeof t === 'number') a.total.push(t);
      if (typeof m.attributedMs === 'number') a.attributed.push(m.attributedMs);
      if (typeof m.building === 'number') a.building.push(m.building);
      if (typeof m.resolving === 'number') a.resolving.push(m.resolving);
    }
  }
  const out = new Map();
  for (const [k, a] of acc) {
    out.set(k, {
      name: a.name,
      n: a.n,
      builtRuns: a.built,
      cachedRuns: a.cached,
      total: summarize(a.total),
      building: summarize(a.building),
      resolving: summarize(a.resolving),
      attributed: summarize(a.attributed),
      totals: a.total,
    });
  }
  return out;
}

export function cacheSummary(samples) {
  const s = ok(samples);
  if (!s.length) return null;
  // lookups are deterministic for a given build; take the median sample's counts
  const sorted = [...s].sort((a, b) => a.wallMs - b.wallMs);
  const mid = sorted[Math.floor(sorted.length / 2)];
  const cats = mid.cache?.categories || {};
  let lookups = 0;
  let hits = 0;
  let persistentHits = 0;
  const categories = Object.entries(cats)
    .map(([name, c]) => {
      lookups += c.lookups;
      hits += c.memoryHits + c.persistentHits;
      persistentHits += c.persistentHits;
      return { name, ...c, hitRate: c.lookups ? (c.memoryHits + c.persistentHits) / c.lookups : null };
    })
    .sort((a, b) => b.lookups - a.lookups);
  return {
    cacheType: mid.cacheType,
    available: mid.cacheType !== 'disabled' && lookups > 0,
    lookups,
    hits,
    persistentHits,
    misses: lookups - hits,
    hitRate: lookups ? hits / lookups : null,
    modulesBuilt: summarize(s.map((x) => x.counts.built)),
    modulesNotRebuilt: summarize(s.map((x) => x.counts.cached)),
    categories,
  };
}

export function diffOptions(a, b) {
  const out = [];
  if (!a || !b) return out;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) {
    const va = JSON.stringify(a[k] ?? null);
    const vb = JSON.stringify(b[k] ?? null);
    if (va !== vb) out.push({ key: k, base: a[k] ?? null, head: b[k] ?? null });
  }
  return out;
}

/**
 * @param base  {label, rev, env, project, kinds}
 * @param head  same
 * @param opts  {kind, thresholds, changedFiles, adapter, seed}
 */
export function compareBenchmarks(base, head, opts = {}) {
  const kind = opts.kind || 'cold';
  const thresholds = { ...DEFAULT_THRESHOLDS, ...(opts.thresholds || {}) };
  const bk = base.kinds[kind];
  const hk = head.kinds[kind];
  if (!bk || !hk) throw new Error(`Both sides need ${kind} samples`);
  const bs = ok(bk.samples);
  const hs = ok(hk.samples);
  let seed = opts.seed ?? 1;
  const metrics = METRICS.map((m) => {
    const t = m.unit === 'MB' ? { ...thresholds, minAbsMs: 10, minRelPct: 5 } : m.primary ? thresholds : { ...thresholds, minAbsMs: Math.max(10, thresholds.minAbsMs / 2) };
    const c = compareMetric(
      bs.map(m.get).filter((x) => typeof x === 'number'),
      hs.map(m.get).filter((x) => typeof x === 'number'),
      t,
      { seed: seed++ },
    );
    return { key: m.key, label: m.label, unit: m.unit || 'ms', primary: !!m.primary, ...c };
  });
  const phaseKeys = [...new Set([...bs, ...hs].flatMap((s) => Object.keys(s.phases || {})))].sort((x, y) => PHASES.indexOf(x) - PHASES.indexOf(y));
  const phaseT = { ...thresholds, minAbsMs: Math.max(10, thresholds.minAbsMs / 2), minRelPct: Math.max(5, thresholds.minRelPct) };
  const phases = phaseKeys.map((p) => ({
    key: p,
    ...compareMetric(
      bs.map((s) => s.phases?.[p] ?? 0),
      hs.map((s) => s.phases?.[p] ?? 0),
      phaseT,
      { seed: seed++ },
    ),
  }));
  const stageKeys = [...new Set([...bs, ...hs].flatMap((s) => Object.keys(s.assetStages || {})))];
  const assetStages = stageKeys
    .map((p) => ({
      key: p,
      ...compareMetric(
        bs.map((s) => s.assetStages?.[p] ?? 0),
        hs.map((s) => s.assetStages?.[p] ?? 0),
        phaseT,
        { seed: seed++ },
      ),
    }))
    .filter((x) => (x.base.median || 0) + (x.head.median || 0) >= 1);

  const bm = moduleMedians(bs);
  const hm = moduleMedians(hs);
  const modT = { ...thresholds, minAbsMs: opts.moduleMinAbsMs ?? 5, minRelPct: 20, minSamples: Math.min(3, thresholds.minSamples) };
  const changedModules = [];
  for (const [name, h] of hm) {
    const b = bm.get(name);
    if (!b) continue;
    if (!b.totals.length || !h.totals.length) continue;
    const roughDelta = h.total.median - b.total.median;
    if (Math.abs(roughDelta) < modT.minAbsMs) continue;
    const c = compareMetric(b.totals, h.totals, modT, { seed: seed++ });
    if (c.verdict === 'regression' || c.verdict === 'improvement') {
      // The build interval includes async waiting. When the concurrency-adjusted
      // share did not move, the interval most likely stretched because the
      // module waited behind other work, not because it got more expensive.
      const attributedDelta = b.attributed.n && h.attributed.n ? h.attributed.median - b.attributed.median : null;
      const contended = attributedDelta !== null && Math.sign(attributedDelta) !== Math.sign(c.delta) || (attributedDelta !== null && Math.abs(attributedDelta) < 2);
      changedModules.push({ name, ...c, values: undefined, attributedDelta, contended });
    }
  }
  changedModules.sort((x, y) => Math.abs(y.delta) - Math.abs(x.delta));

  const graph = bk.graph && hk.graph ? diffGraphs(bk.graph, hk.graph) : null;
  const comparison = {
    schema: COMPARISON_SCHEMA,
    createdAt: new Date().toISOString(),
    kind,
    thresholds,
    adapter: opts.adapter?.name || 'webpack',
    base: { label: base.label, rev: base.rev, env: base.env, project: base.project, notes: base.notes || [], ...sideSummary(bk) },
    head: { label: head.label, rev: head.rev, env: head.env, project: head.project, notes: head.notes || [], ...sideSummary(hk) },
    metrics,
    phases,
    assetStages,
    modules: {
      base: [...bm.values()].map(stripMod),
      head: [...hm.values()].map(stripMod),
      changed: changedModules.slice(0, 200),
    },
    graph: graph
      ? {
          added: graph.added.length,
          removed: graph.removed.length,
          addedEdges: graph.addedEdges.length,
          removedEdges: graph.removedEdges.length,
          groups: graph.groups,
          removedNames: graph.removed.map((n) => n.name).slice(0, 2000),
        }
      : null,
    cache: { base: cacheSummary(bk.samples), head: cacheSummary(hk.samples) },
    configDiff: diffOptions(bk.samples.find((s) => s.ok)?.options, hk.samples.find((s) => s.ok)?.options),
    changedFiles: opts.changedFiles || null,
    pluginTimings: { base: bk.pluginTimings || null, head: hk.pluginTimings || null },
    timelines: {
      base: representative(bs),
      head: representative(hs),
    },
    graphs: { base: compactGraph(bk.graph), head: compactGraph(hk.graph) },
  };
  comparison.findings = buildFindings(comparison, { adapter: opts.adapter, headGraph: hk.graph, baseGraph: bk.graph, baseModules: bm, headModules: hm, diffHunks: opts.diffHunks || {} });
  comparison.verdict = metrics.find((m) => m.primary).verdict;
  return comparison;
}

function stripMod(m) {
  return {
    name: m.name,
    builtRuns: m.builtRuns,
    cachedRuns: m.cachedRuns,
    n: m.n,
    totalMedian: m.total.median ?? null,
    buildingMedian: m.building.median ?? null,
    resolvingMedian: m.resolving.median ?? null,
    attributedMedian: m.attributed.median ?? null,
  };
}

/** The sample closest to the median wall time: its timeline is shown. */
export function representative(samples) {
  if (!samples.length) return null;
  const med = summarize(samples.map((s) => s.wallMs)).median;
  const s = samples.reduce((best, x) => (Math.abs(x.wallMs - med) < Math.abs(best.wallMs - med) ? x : best), samples[0]);
  return {
    index: s.index,
    wallMs: s.wallMs,
    inProcess: s.inProcess,
    spans: s.spans,
    modules: (s.modules || []).filter((m) => m.interval).map((m) => ({ name: m.name, start: m.interval[0], end: m.interval[1] })),
  };
}

function compactGraph(g) {
  if (!g) return null;
  return {
    entries: g.entries,
    nodes: g.nodes.map((n) => ({ name: n.name, size: n.size, depth: n.depth, loaders: n.loaders, resource: n.resource })),
    edges: g.edges.map((e) => [e.from, e.to, e.type]),
  };
}
