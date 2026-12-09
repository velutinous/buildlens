// Import existing `webpack --profile --json` output, for teams that already
// produce stats files in CI. Each file becomes one sample of kind
// "imported". Only what the file contains is used: there is no process wall
// time, so the primary metric is webpack's own reported `time`.
import fsp from 'node:fs/promises';
import { redactDeep } from '../util/redact.js';

const MAX_BYTES = 512 * 1024 * 1024;

function flattenModules(mods, out = [], seen = new Set()) {
  for (const m of mods || []) {
    if (!m) continue;
    if (m.type === 'hidden category' || m.type === 'modules by path' || m.type === 'modules by layer') {
      flattenModules(m.children || m.modules, out, seen);
      continue;
    }
    if (m.moduleType === 'runtime') continue;
    // concatenated wrapper ("./a.js + 12 modules"): keep its members instead
    if (Array.isArray(m.modules) && m.modules.length && / \+ \d+ modules?$/.test(m.name || '')) {
      flattenModules(m.modules, out, seen);
      continue;
    }
    if (seen.has(m.name)) continue;
    seen.add(m.name);
    out.push(m);
  }
  return out;
}

export function statsToRaw(json) {
  const stats = json.children && json.children.length === 1 && !json.modules ? json.children[0] : json;
  const mods = flattenModules(stats.modules);
  if (!mods.length) throw new Error('stats file has no modules (generate it with `webpack --profile --json=stats.json`)');
  const hasProfile = mods.some((m) => m.profile);
  const loaderNames = (identifier) => {
    const parts = String(identifier || '').split('!');
    return parts.length < 2
      ? []
      : parts.slice(0, -1).filter(Boolean).map((p) => {
          const m = p.split('?')[0].match(/node_modules[\\/]((?:@[^\\/]+[\\/])?[^\\/]+)/);
          return m ? m[1] : p.split(/[\\/]/).pop();
        });
  };
  return {
    ok: (stats.errorsCount ?? (stats.errors || []).length) === 0,
    hasProfile,
    tool: { name: 'webpack', version: stats.version || json.version || null },
    time: stats.time ?? null,
    modules: mods.map((m) => ({
      name: m.name,
      identifier: m.identifier || m.name,
      resource: null,
      loaders: loaderNames(m.identifier),
      moduleType: m.moduleType,
      size: m.size,
      built: m.built !== undefined ? !!m.built : null,
      cached: m.cached !== undefined ? !!m.cached : null,
      depth: m.depth,
      issuer: m.issuerName || null,
      orphan: !!m.orphan,
      profile: m.profile || null,
      reasons: (m.reasons || []).filter((r) => r.moduleName || r.type === 'entry').map((r) => ({ from: r.resolvedModule || r.moduleName || null, type: r.type, loc: r.loc, request: r.userRequest })),
    })),
    errorsCount: stats.errorsCount ?? (stats.errors || []).length,
    warningsCount: stats.warningsCount ?? (stats.warnings || []).length,
    assets: (stats.assets || []).map((a) => ({ name: a.name, size: a.size })),
  };
}

export async function importStatsFiles(files, { label, adapter }) {
  const samples = [];
  let graph = null;
  const notes = [];
  for (const [i, f] of files.entries()) {
    const st = await fsp.stat(f);
    if (st.size > MAX_BYTES) throw new Error(`${f} is larger than ${MAX_BYTES / 1048576} MB`);
    let json;
    try {
      json = JSON.parse(await fsp.readFile(f, 'utf8'));
    } catch (e) {
      throw new Error(`${f}: not valid JSON (${e.message})`);
    }
    const raw = statsToRaw(json);
    if (!raw.hasProfile) notes.push(`${f}: no per-module profile (build was not run with --profile); module timings unavailable.`);
    if (raw.modules.every((m) => m.cached === null)) notes.push(`${f}: no cached/built flags; cache behaviour unavailable.`);
    if (!graph) graph = adapter.graph(raw);
    samples.push({
      schema: 'buildlens/sample@1',
      index: i,
      kind: 'imported',
      ok: raw.ok,
      failure: raw.ok ? undefined : { kind: 'build-errors', message: `${raw.errorsCount} error(s) in stats` },
      // stats files carry no process wall time; webpack's own time is used
      wallMs: raw.time,
      webpackTimeMs: raw.time,
      tool: raw.tool,
      phases: {},
      assetStages: {},
      spans: [],
      counts: {
        modules: raw.modules.length,
        built: raw.modules.filter((m) => m.built).length,
        cached: raw.modules.filter((m) => m.cached).length,
        errors: raw.errorsCount,
        warnings: raw.warningsCount,
        assets: raw.assets.length,
        assetBytes: raw.assets.reduce((a, x) => a + (x.size || 0), 0),
      },
      modules: raw.modules.map((m) => ({
        name: m.name,
        built: m.built,
        cached: m.cached,
        total: m.profile ? (m.profile.total ?? (m.profile.factory || 0) + (m.profile.building || 0) + (m.profile.dependencies || 0)) : null,
        building: m.profile?.building ?? null,
        resolving: m.profile?.resolving ?? m.profile?.factory ?? null,
        restoring: m.profile?.restoring ?? null,
        interval: null,
      })),
    });
  }
  return redactDeep({
    schema: 'buildlens/run@1',
    createdAt: new Date().toISOString(),
    label,
    rev: null,
    imported: files.map((f) => f.split(/[\\/]/).pop()),
    env: null,
    settings: { source: 'imported webpack stats; no controlled benchmark conditions' },
    notes: [...new Set(notes), 'Imported stats: BuildLens did not control how these builds ran (cache, machine, load), so timing comparisons are weaker than for `compare`.'],
    kinds: { imported: { samples, warmups: [], graph } },
  });
}
