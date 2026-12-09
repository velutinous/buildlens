// Findings: what changed, the evidence for it, and whether the explanation
// is a direct measurement or a hypothesis.
//
// Rules of evidence used throughout:
// - "measured": every number in the finding was observed in these builds
//   (timestamps, profile times, counts, cache lookup results, config values).
// - "hypothesis": a plausible cause linked to the measurement (for example a
//   config change next to a slower phase) that BuildLens did not isolate.
// - Module build work runs in parallel, so per-module times are reported as
//   attributed work, never as a slice of wall time.
// - Cache misses are only reported from observed cache lookups, never
//   inferred from slow timings.
import { moduleFile, packageOf, adjacency } from './graph.js';

const REEXPORT_TYPES = new Set(['harmony export imported specifier', 'harmony side effect evaluation', 'harmony reexport (checked)', 'harmony export star']);

const PHASE_CONFIG_LINKS = {
  make: ['rules', 'resolveExtensions', 'noParse', 'entry', 'target'],
  'finish-modules': ['sideEffects'],
  optimize: ['concatenateModules', 'splitChunks', 'sideEffects'],
  'code-generation': ['devtool', 'concatenateModules', 'target'],
  'process-assets': ['minimize', 'minimizers', 'devtool', 'plugins'],
  'optimize-size': ['minimize', 'minimizers'],
  'dev-tooling': ['devtool'],
  'additional': ['plugins'],
  'additions': ['plugins'],
  'optimize': ['plugins'],
  emit: ['plugins'],
  seal: ['concatenateModules', 'splitChunks', 'devtool', 'minimize', 'minimizers'],
};

function ms(x) {
  if (x === null || x === undefined || Number.isNaN(x)) return 'n/a';
  const a = Math.abs(x);
  return a >= 10000 ? `${(x / 1000).toFixed(1)} s` : `${Math.round(x)} ms`;
}

function signed(x) {
  return `${x >= 0 ? '+' : '−'}${ms(Math.abs(x))}`;
}

function locLine(loc) {
  const m = /^(\d+):/.exec(String(loc || ''));
  return m ? Number(m[1]) : null;
}

function changedFileSet(cmp) {
  return new Map((cmp.changedFiles || []).map((f) => [f.path, f.status]));
}

export function buildFindings(cmp, ctx = {}) {
  const findings = [];
  const total = cmp.metrics.find((m) => m.primary);
  const changed = changedFileSet(cmp);
  const hasGit = Array.isArray(cmp.changedFiles);
  const headMods = ctx.headModules || new Map();
  const baseMods = ctx.baseModules || new Map();
  const configPatterns = ctx.adapter?.configPatterns || [];
  let explainedMs = 0;

  // 0. Headline
  findings.push({
    id: 'total',
    kind: 'measured',
    severity: total.verdict === 'regression' ? 'regression' : total.verdict === 'improvement' ? 'improvement' : 'info',
    title:
      total.verdict === 'regression'
        ? `Builds got slower by ${signed(total.delta)} (${total.relPct === null ? "new" : total.relPct.toFixed(1) + "%"})`
        : total.verdict === 'improvement'
          ? `Builds got faster by ${signed(total.delta)} (${total.relPct === null ? "new" : total.relPct.toFixed(1) + "%"})`
          : total.verdict === 'no-material-change'
            ? 'No material change in build time'
            : total.verdict === 'insufficient-data'
              ? 'Not enough successful builds to compare'
              : 'Build-time change is inconclusive',
    summary: total.base.n
      ? `Median ${cmp.kind} build: ${ms(total.base.median)} → ${ms(total.head.median)}` + (total.ci ? `; 95% interval for the change ${signed(total.ci.low)} to ${signed(total.ci.high)}, Mann–Whitney p=${total.p.toFixed(3)} (${total.base.n} vs ${total.head.n} runs).` : '.')
      : 'No successful samples.',
    evidence: total.notes.map((n) => ({ text: n })),
    confidence: total.verdict === 'regression' || total.verdict === 'improvement' ? 'high' : 'low',
  });

  // 1. Environment comparability
  const envNotes = [];
  if (cmp.base.env && cmp.head.env && cmp.base.env.fingerprint !== cmp.head.env.fingerprint) envNotes.push('The two sides were measured on different machines or Node versions; timings are not directly comparable.');
  const wb = cmp.base.tool?.version;
  const wh = cmp.head.tool?.version;
  if (wb && wh && wb !== wh) envNotes.push(`webpack version differs: ${wb} → ${wh}.`);
  const lb = JSON.stringify(cmp.base.project?.lockfiles || {});
  const lh = JSON.stringify(cmp.head.project?.lockfiles || {});
  if (lb !== lh) envNotes.push('The lockfile differs between the two sides, so dependency versions may differ.');
  if (envNotes.length) {
    findings.push({
      id: 'environment',
      kind: 'measured',
      severity: 'info',
      title: 'The two sides differ beyond source code',
      summary: envNotes.join(' '),
      evidence: envNotes.map((text) => ({ text })),
      files: lb !== lh ? Object.keys({ ...cmp.base.project?.lockfiles, ...cmp.head.project?.lockfiles }).map((p) => ({ path: p, reason: 'lockfile changed' })) : [],
      confidence: 'high',
    });
  }

  // 2. New / removed dependency subgraphs
  const graphNodes = new Map((ctx.headGraph?.nodes || []).map((n) => [n.name, n]));
  const baseNodes = new Map((ctx.baseGraph?.nodes || []).map((n) => [n.name, n]));
  const headAdj = ctx.headGraph ? adjacency(ctx.headGraph) : new Map();
  for (const g of cmp.graph?.groups || []) {
    const work = g.modules.reduce((a, n) => a + (headMods.get(n)?.attributed.median || 0), 0);
    const bigEnough = work >= Math.max(20, Math.abs(total.delta || 0) * 0.05) || g.modules.length >= 20;
    if (!bigEnough) continue;
    const fromFile = g.from ? moduleFile(graphNodes.get(g.from) || { name: g.from }) : null;
    const line = locLine(g.loc);
    const files = [];
    if (fromFile) {
      files.push({ path: fromFile, line, reason: `imports ${g.request || g.to}`, changed: changed.get(fromFile) || null });
    }
    const pkgs = new Map();
    for (const n of g.modules) {
      const p = packageOf(moduleFile(graphNodes.get(n) || { name: n }));
      if (p) pkgs.set(p, (pkgs.get(p) || 0) + 1);
    }
    // barrel detection: the target re-exports many modules of the group
    const out = headAdj.get(g.to) || [];
    const reexports = out.filter((e) => REEXPORT_TYPES.has(e.type));
    const isBarrel = reexports.length >= 8;
    const evidence = [
      { text: `${g.modules.length} module(s) entered the graph through ${g.from ? `${g.from} → ${g.to}` : 'an unknown importer'}${g.loc ? ` (line ${g.loc})` : ''}.` },
      { text: `Concurrency-adjusted build time of these modules: ${ms(work)} per build (median). Each instant of the build is shared among the modules building at that moment, so this is a measured share of wall time, not CPU time.` },
      { text: `They add ${(g.size / 1024).toFixed(1)} KiB of source to the graph.` },
    ];
    if (g.path && g.path.length > 1) evidence.push({ text: `Import path: ${g.path.join(' → ')}` });
    if (pkgs.size) evidence.push({ text: `Packages involved: ${[...pkgs.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([p, c]) => `${p} (${c})`).join(', ')}` });
    if (g.alsoVia.length) evidence.push({ text: `Also imported from: ${g.alsoVia.slice(0, 5).map((v) => v.from).join(', ')}` });
    if (hasGit && fromFile) {
      evidence.push({ text: changed.has(fromFile) ? `${fromFile} changed between the two revisions (${changed.get(fromFile)}).` : `${fromFile} did not change between the revisions; the new import may come from a dependency update or config.` });
    }
    let suggestion = null;
    if (isBarrel) {
      evidence.push({ text: `${g.to} re-exports ${reexports.length} modules (${[...new Set(reexports.map((e) => e.type))].join(', ')}), the shape of a barrel file.` });
      const targetPkg = packageOf(moduleFile(graphNodes.get(g.to) || { name: g.to }));
      suggestion = {
        text: targetPkg
          ? `Import the specific module from ${targetPkg} instead of its index, or check whether the package declares "sideEffects": false so webpack can skip unused re-exports.`
          : `Import the specific module instead of the barrel ${g.to}, or declare the code side-effect free ("sideEffects": false in package.json, or a module rule). With webpack 5.113 the BuildLens demo confirmed that this stops webpack from building unused re-exported modules; verify on your version with another comparison.`,
        evidence: `${reexports.length} re-export edges from ${g.to}; ${g.modules.length} modules entered the graph.`,
      };
    }
    explainedMs += work;
    findings.push({
      id: `graph-added:${g.to || 'orphans'}`,
      kind: 'measured',
      severity: 'regression',
      title: `${g.modules.length} new module${g.modules.length === 1 ? '' : 's'} via ${g.to ? shortName(g.to) : 'new entry points'}`,
      summary: `${g.from ? `${shortName(g.from)} now imports ${g.request || shortName(g.to)}` : g.note}, which pulled ${g.modules.length} module(s) into the build; they account for ${ms(work)} of concurrency-adjusted module build time.`,
      evidence,
      files,
      modules: g.modules.slice(0, 50),
      suggestion,
      confidence: 'high',
      metrics: { modules: g.modules.length, workMs: work, bytes: g.size },
    });
  }
  if (cmp.graph && cmp.graph.removed >= 10) {
    const removedWork = (cmp.graph.removedNames || []).reduce((a, n) => a + (baseMods.get(n)?.attributed.median || 0), 0);
    findings.push({
      id: 'graph-removed',
      kind: 'measured',
      severity: 'improvement',
      title: `${cmp.graph.removed} module(s) left the graph`,
      summary: `Modules no longer built in the candidate accounted for ${ms(removedWork)} of concurrency-adjusted build time in the baseline.`,
      evidence: [{ text: `Examples: ${(cmp.graph.removedNames || []).slice(0, 5).join(', ')}` }],
      confidence: 'high',
    });
  }

  // 3b. Loader chains that changed on modules present in both builds
  const loaderGroups = new Map();
  for (const [name, hn] of graphNodes) {
    const bn = baseNodes.get(name);
    if (!bn) continue;
    const before = (bn.loaders || []).join(' → ');
    const after = (hn.loaders || []).join(' → ');
    if (before === after) continue;
    const key = `${before}\u0000${after}`;
    let g = loaderGroups.get(key);
    if (!g) loaderGroups.set(key, (g = { before, after, modules: [], baseMs: 0, headMs: 0 }));
    g.modules.push(name);
    g.baseMs += baseMods.get(name)?.attributed.median || 0;
    g.headMs += headMods.get(name)?.attributed.median || 0;
  }
  const rulesChanged = (cmp.configDiff || []).find((d) => d.key === 'rules');
  for (const g of [...loaderGroups.values()].sort((a, b) => b.headMs - b.baseMs - (a.headMs - a.baseMs))) {
    const delta = g.headMs - g.baseMs;
    if (Math.abs(delta) < 20 && g.modules.length < 20) continue;
    const added = g.after && !g.before ? g.after : null;
    const cfgFiles = (cmp.changedFiles || []).filter((f) => configPatterns.some((re) => re.test(f.path)));
    explainedMs += Math.max(0, delta);
    findings.push({
      id: `loaders:${g.after || '(none)'}`,
      kind: 'measured',
      severity: delta > 0 ? 'regression' : 'improvement',
      title: added ? `${g.modules.length} modules now run through ${added}` : `Loader chain changed on ${g.modules.length} modules`,
      summary: `Their concurrency-adjusted build time went from ${ms(g.baseMs)} to ${ms(g.headMs)} per build (${signed(delta)}).`,
      evidence: [
        { text: `Loader chain: ${g.before || '(no loaders)'} → ${g.after || '(no loaders)'} (from module identifiers in both builds).` },
        { text: `Examples: ${g.modules.slice(0, 4).map(shortName).join(', ')}` },
        ...(rulesChanged ? [{ text: 'The resolved module.rules differ between the two sides.' }] : []),
      ],
      files: cfgFiles.map((f) => ({ path: f.path, reason: 'configuration changed', changed: f.status })),
      modules: g.modules.slice(0, 50),
      suggestion:
        delta > 0
          ? { text: `Limit the rule that adds ${g.after || 'the loader'} with include/exclude so it only runs on the files that need it, and check the loader itself for expensive work.`, evidence: `${g.modules.length} modules, ${signed(delta)} of concurrency-adjusted build time.` }
          : null,
      confidence: 'high',
    });
  }

  // 3. Existing modules that got slower
  const loaderExplained = new Set([...loaderGroups.values()].flatMap((g) => g.modules));
  const slowMods = (cmp.modules.changed || []).filter((x) => x.verdict === 'regression' && !loaderExplained.has(x.name) && !x.contended);
  const contendedMods = (cmp.modules.changed || []).filter((x) => x.verdict === 'regression' && !loaderExplained.has(x.name) && x.contended);
  if (slowMods.length > 3) {
    const sum = slowMods.reduce((a, m) => a + Math.max(0, m.delta), 0);
    const changedOnes = slowMods.filter((m) => changed.has(moduleFile(graphNodes.get(m.name) || { name: m.name })));
    findings.push({
      id: 'modules-slower',
      kind: 'measured',
      severity: 'regression',
      title: `${slowMods.length} existing modules take longer to build`,
      summary: `Each passed a per-module test (≥5 ms and ≥20%). Their build intervals grew by ${ms(sum)} in total (intervals overlap, so this is not wall time).`,
      evidence: slowMods.slice(0, 8).map((m) => ({ text: `${shortName(m.name)}: ${ms(m.base.median)} → ${ms(m.head.median)} (p=${m.p.toFixed(3)})` })),
      files: changedOnes.slice(0, 10).map((m) => ({ path: moduleFile(graphNodes.get(m.name) || { name: m.name }), reason: 'module got slower and changed', changed: changed.get(moduleFile(graphNodes.get(m.name) || { name: m.name })) })),
      modules: slowMods.map((m) => m.name).slice(0, 50),
      confidence: 'high',
    });
  }
  for (const m of slowMods.length > 3 ? [] : slowMods) {
    const node = graphNodes.get(m.name);
    const bnode = baseNodes.get(m.name);
    const file = moduleFile(node || { name: m.name });
    const evidence = [{ text: `Median build interval (buildModule → succeedModule) ${ms(m.base.median)} → ${ms(m.head.median)} (${signed(m.delta)}, p=${m.p.toFixed(3)}).` }];
    let kind = 'measured';
    const files = [{ path: file, reason: 'module got slower', changed: changed.get(file) || null }];
    if (hasGit) evidence.push({ text: changed.has(file) ? `${file} changed between the revisions.` : `${file} did not change; the slowdown may come from a loader, config or dependency change.` });
    if (node && bnode && JSON.stringify(node.loaders) !== JSON.stringify(bnode.loaders)) {
      evidence.push({ text: `Loader chain changed: ${bnode.loaders.join(' → ') || '(none)'} → ${node.loaders.join(' → ') || '(none)'}.` });
    }
    if (node && bnode && node.size !== bnode.size) evidence.push({ text: `Module size ${bnode.size} → ${node.size} bytes.` });
    // Unchanged module, same loaders, same size, while many new modules
    // build alongside it: the longer interval is most plausibly contention.
    const addedCount = cmp.graph?.added || 0;
    const unchanged = hasGit && !changed.has(file) && node && bnode && node.size === bnode.size && JSON.stringify(node.loaders) === JSON.stringify(bnode.loaders);
    if (unchanged && addedCount >= 10) {
      kind = 'hypothesis';
      evidence.splice(1, evidence.length - 1, { text: `${file} did not change, and its loader chain and size are the same.` });
      evidence.push({ text: `${addedCount} new modules now build in the same compilation; webpack builds modules concurrently, so this module most likely waited for CPU behind them. Not isolated: compare again without the new modules to confirm.` });
    } else {
      explainedMs += Math.max(0, m.delta);
    }
    findings.push({
      id: `module:${m.name}`,
      kind,
      severity: kind === 'hypothesis' ? 'info' : 'regression',
      title: kind === 'hypothesis' ? `${shortName(m.name)} took longer while new modules built alongside it` : `${shortName(m.name)} takes longer to build`,
      summary: `Measured per-module time rose by ${signed(m.delta)} (${m.relPct === null ? "new" : m.relPct.toFixed(0) + "%"}).`,
      evidence,
      files,
      confidence: 'high',
    });
  }

  // 4. Phases (and config links, as hypotheses)
  const cfgDiff = new Map((cmp.configDiff || []).map((d) => [d.key, d]));
  for (const p of [...cmp.phases, ...cmp.assetStages.map((s) => ({ ...s, key: s.key, assetStage: true }))]) {
    if (p.verdict !== 'regression' && p.verdict !== 'improvement') continue;
    if (p.key === 'compile' || p.key === 'seal' || p.key === 'process-assets') {
      // parents of finer phases; reported only if no child explains them
      const children = p.key === 'process-assets' ? cmp.assetStages : cmp.phases.filter((c) => c.key !== p.key && c.key !== 'compile');
      if (children.some((c) => c.verdict === p.verdict)) continue;
    }
    const links = (PHASE_CONFIG_LINKS[p.key] || []).filter((k) => cfgDiff.has(k));
    const label = p.assetStage ? `processAssets stage "${p.key}"` : `phase "${p.key}"`;
    const evidence = [{ text: `Median ${ms(p.base.median)} → ${ms(p.head.median)} (${signed(p.delta)}, 95% interval ${signed(p.ci.low)} to ${signed(p.ci.high)}).` }];
    findings.push({
      id: `phase:${p.key}`,
      kind: 'measured',
      severity: p.verdict,
      title: `${label} ${p.verdict === 'regression' ? 'got slower' : 'got faster'} by ${signed(p.delta)}`,
      summary: `Measured from compiler hook timestamps across ${p.base.n}+${p.head.n} builds.`,
      evidence,
      confidence: 'high',
    });
    for (const k of links) {
      const d = cfgDiff.get(k);
      const cfgFiles = (cmp.changedFiles || []).filter((f) => configPatterns.some((re) => re.test(f.path)));
      findings.push({
        id: `hypothesis:${p.key}:${k}`,
        kind: 'hypothesis',
        severity: p.verdict,
        title: `Likely cause: config "${k}" changed (${fmtVal(d.base)} → ${fmtVal(d.head)})`,
        summary: `The ${label} changed by ${signed(p.delta)} and the resolved webpack option "${k}" differs between the sides. BuildLens did not isolate this change, so treat it as a hypothesis; test it by reverting only this option.`,
        evidence: [{ text: `Resolved option ${k}: ${fmtVal(d.base)} → ${fmtVal(d.head)}` }, { text: `${label}: ${signed(p.delta)}` }],
        files: cfgFiles.map((f) => ({ path: f.path, reason: 'configuration file changed', changed: f.status })),
        suggestion: suggestionForOption(k, d),
        confidence: 'medium',
      });
    }
    if (p.verdict === 'regression' && !links.length) explainedMs += 0;
  }

  // 5. Cache behaviour (only from observed lookups)
  const cb = cmp.cache.base;
  const ch = cmp.cache.head;
  if (cmp.kind === 'warm') {
    if (!cb?.available || !ch?.available) {
      findings.push({
        id: 'cache-unavailable',
        kind: 'measured',
        severity: 'info',
        title: 'Cache metrics unavailable',
        summary: `No persistent-cache lookups were observed (cache type: ${cb?.cacheType ?? '?'} / ${ch?.cacheType ?? '?'}). Hit and miss counts are reported as unavailable rather than estimated.`,
        evidence: [],
        confidence: 'high',
      });
    } else {
      const rb = cb.hitRate;
      const rh = ch.hitRate;
      const builtB = cb.modulesBuilt.median;
      const builtH = ch.modulesBuilt.median;
      if (rh < rb - 0.05 || builtH > builtB + 10) {
        const cfgFiles = (cmp.changedFiles || []).filter((f) => configPatterns.some((re) => re.test(f.path)));
        findings.push({
          id: 'cache-regression',
          kind: 'measured',
          severity: 'regression',
          title: `Warm builds reuse less of the cache (${(rb * 100).toFixed(0)}% → ${(rh * 100).toFixed(0)}% hits)`,
          summary: `Observed persistent-cache lookups: ${cb.hits}/${cb.lookups} hits → ${ch.hits}/${ch.lookups}. Modules rebuilt in a warm build: ${builtB} → ${builtH}.`,
          evidence: ch.categories.slice(0, 6).map((c) => ({ text: `${c.name}: ${c.memoryHits + c.persistentHits}/${c.lookups} hits` })),
          files: cfgFiles.map((f) => ({ path: f.path, reason: 'build dependency changed', changed: f.status })),
          suggestion: cfgFiles.length
            ? { text: 'webpack invalidates its persistent cache when build dependencies (config files, lockfile-resolved packages) change. Check whether a value that changes on every build (timestamps, random IDs) is injected via DefinePlugin or the config.', evidence: `${cfgFiles.length} build-relevant file(s) changed.` }
            : null,
          confidence: 'high',
        });
      }
    }
  }

  // 5b. Intervals that stretched without more work (waiting, not cost)
  if (contendedMods.length) {
    findings.push({
      id: 'modules-waiting',
      kind: 'measured',
      severity: 'info',
      title: `${contendedMods.length} module(s) took longer only because they waited`,
      summary: 'Their buildModule → succeedModule interval grew, but their concurrency-adjusted share of build time did not, so the extra time is waiting behind other work rather than more work in these modules.',
      evidence: contendedMods.slice(0, 6).map((m) => ({ text: `${shortName(m.name)}: interval ${ms(m.base.median)} → ${ms(m.head.median)}, adjusted share ${m.attributedDelta >= 0 ? '+' : ''}${m.attributedDelta.toFixed(1)} ms` })),
      modules: contendedMods.map((m) => m.name).slice(0, 50),
      confidence: 'medium',
    });
  }

  // 6. Memory
  const rss = cmp.metrics.find((m) => m.key === 'resource.maxRssMb');
  if (rss && (rss.verdict === 'regression' || rss.verdict === 'improvement')) {
    findings.push({
      id: 'memory',
      kind: 'measured',
      severity: rss.verdict,
      title: `Peak memory ${rss.verdict === 'regression' ? 'rose' : 'fell'} by ${Math.abs(rss.delta).toFixed(0)} MB`,
      summary: `Median max RSS of the build process ${rss.base.median.toFixed(0)} MB → ${rss.head.median.toFixed(0)} MB.`,
      evidence: [],
      confidence: 'high',
    });
  }

  // 7. Honesty about what is not explained
  if (total.verdict === 'regression' && total.delta > 0) {
    const share = explainedMs / total.delta;
    if (findings.filter((f) => f.severity === 'regression' && f.id !== 'total').length === 0) {
      findings.push({
        id: 'unexplained',
        kind: 'measured',
        severity: 'info',
        title: 'Insufficient evidence for a cause',
        summary: 'The build is slower, but no phase, module, graph or cache change cleared its own threshold. The slowdown may be spread thinly across many modules, or come from process start-up or I/O that BuildLens does not attribute.',
        evidence: [{ text: 'Try more runs (--runs), --plugin-trace for per-plugin timings, or a warm comparison (--kind warm).' }],
        confidence: 'low',
      });
    } else if (share < 0.5 && cmp.graph?.groups?.length === 0) {
      findings.push({
        id: 'partially-explained',
        kind: 'measured',
        severity: 'info',
        title: 'Part of the slowdown is not attributed',
        summary: `Findings above account for about ${ms(explainedMs)} of measured work against a ${ms(total.delta)} wall-time change.`,
        evidence: [],
        confidence: 'low',
      });
    }
  }

  // 8. Standing suggestions for the candidate, each tied to observed data
  for (const s of standingSuggestions(cmp, ctx)) findings.push(s);

  // Config files changed with no measured effect: worth listing, not a finding
  return findings;
}

function standingSuggestions(cmp, ctx) {
  const out = [];
  const nodes = ctx.headGraph?.nodes || [];
  const mods = ctx.headModules || new Map();
  // loaders applied to node_modules
  const heavy = new Map();
  for (const n of nodes) {
    const file = moduleFile(n);
    if (!packageOf(file)) continue;
    for (const l of n.loaders || []) {
      if (!/babel-loader|ts-loader|swc-loader|esbuild-loader/.test(l)) continue;
      const h = heavy.get(l) || { count: 0, work: 0 };
      h.count++;
      h.work += mods.get(n.name)?.attributed.median || 0;
      heavy.set(l, h);
    }
  }
  for (const [loader, h] of heavy) {
    if (h.count < 20 || h.work < 200) continue;
    out.push({
      id: `suggest:loader-node-modules:${loader}`,
      kind: 'measured',
      severity: 'suggestion',
      title: `${loader} processes ${h.count} files from node_modules`,
      summary: `Concurrency-adjusted build time of those files: ${ms(h.work)} per build.`,
      evidence: [{ text: `${h.count} node_modules modules have ${loader} in their loader chain.` }],
      suggestion: { text: `Add exclude: /node_modules/ (or include only the packages that need transpiling) to the ${loader} rule.`, evidence: `${ms(h.work)} of concurrency-adjusted build time.` },
      confidence: 'medium',
    });
  }
  // persistent cache disabled
  const opts = cmp.head.options;
  if (opts && opts.cache && opts.cache.type !== 'filesystem' && cmp.kind === 'cold') {
    out.push({
      id: 'suggest:persistent-cache',
      kind: 'measured',
      severity: 'suggestion',
      title: 'Persistent caching is not enabled',
      summary: `The resolved config uses cache type "${opts.cache.type}", so every new webpack process starts cold.`,
      evidence: [{ text: `cache.type = ${opts.cache.type}` }],
      suggestion: { text: 'Set cache: { type: "filesystem", buildDependencies: { config: [__filename] } } and measure with `buildlens compare --kind warm --force-fs-cache` before adopting it.', evidence: 'Resolved webpack options.' },
      confidence: 'medium',
    });
  }
  return out;
}

function suggestionForOption(key, d) {
  if (key === 'devtool' && d.head && d.head !== 'false') {
    return { text: `Source maps of type "${d.head}" are costly to generate. If they are not needed for this build, use a cheaper devtool (e.g. "eval-cheap-module-source-map" in development) or disable it, and confirm with another comparison.`, evidence: `devtool ${fmtVal(d.base)} → ${fmtVal(d.head)}` };
  }
  if (key === 'minimizers' || key === 'minimize') {
    return { text: 'Compare minimizers in isolation (e.g. terser vs esbuild/swc minify) and keep minification out of development builds.', evidence: `${key} ${fmtVal(d.base)} → ${fmtVal(d.head)}` };
  }
  if (key === 'rules') {
    return { text: 'A module rule changed. Narrow the rule with include/exclude so the loader only runs where it is needed.', evidence: 'module.rules differs between the sides.' };
  }
  return null;
}

function fmtVal(v) {
  if (v === null || v === undefined) return '(unset)';
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s.length > 80 ? s.slice(0, 77) + '…' : s;
}

function shortName(name) {
  const s = String(name).split('!').pop();
  return s.length > 60 ? '…' + s.slice(-57) : s;
}
