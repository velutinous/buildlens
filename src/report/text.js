// Terminal and Markdown renderings of a comparison.

const useColor = () => process.stdout.isTTY && !process.env.NO_COLOR;
const c = (code) => (s) => (useColor() ? `\x1b[${code}m${s}\x1b[0m` : String(s));
export const red = c(31);
export const green = c(32);
export const yellow = c(33);
export const dim = c(2);
export const bold = c(1);

export function ms(x) {
  if (x === null || x === undefined || Number.isNaN(x)) return 'n/a';
  return Math.abs(x) >= 10000 ? `${(x / 1000).toFixed(2)} s` : `${Math.round(x)} ms`;
}

export function signedMs(x) {
  if (x === null || x === undefined || Number.isNaN(x)) return 'n/a';
  return `${x >= 0 ? '+' : '-'}${ms(Math.abs(x))}`;
}

const VERDICT_LABEL = {
  regression: 'REGRESSION',
  improvement: 'IMPROVEMENT',
  'no-material-change': 'no material change',
  inconclusive: 'inconclusive',
  'insufficient-data': 'insufficient data',
};

function verdictColor(v, s) {
  if (v === 'regression') return red(s);
  if (v === 'improvement') return green(s);
  if (v === 'inconclusive' || v === 'insufficient-data') return yellow(s);
  return dim(s);
}

function fmtVal(m, x) {
  return m.unit === 'MB' ? `${x?.toFixed?.(0) ?? 'n/a'} MB` : ms(x);
}

function spread(s) {
  if (!s || !s.n) return '';
  return `±${((s.rcv || 0) * 100).toFixed(1)}%`;
}

function pad(s, n) {
  s = String(s);
  // eslint-disable-next-line no-control-regex
  const visible = s.replace(/\x1b\[[0-9;]*m/g, '').length;
  return s + ' '.repeat(Math.max(0, n - visible));
}

export function renderTerminal(cmp, { reportPath } = {}) {
  const out = [];
  const b = cmp.base;
  const h = cmp.head;
  const total = cmp.metrics.find((m) => m.primary);
  out.push(bold(`BuildLens comparison (${cmp.kind} builds, ${cmp.adapter})`));
  out.push(`  base  ${b.label}${b.rev?.subject ? dim(`  ${b.rev.subject}`) : ''}`);
  out.push(`  head  ${h.label}${h.rev?.subject ? dim(`  ${h.rev.subject}`) : ''}`);
  out.push(dim(`  ${total.base.n ?? 0} + ${total.head.n ?? 0} measured builds, interleaved; thresholds ${cmp.thresholds.minAbsMs} ms and ${cmp.thresholds.minRelPct}%`));
  out.push('');
  out.push(bold('Verdict: ') + verdictColor(total.verdict, VERDICT_LABEL[total.verdict] || total.verdict));
  out.push('');
  out.push(bold('Metrics') + dim('  (median, robust spread, change, 95% interval)'));
  for (const m of cmp.metrics) {
    if (!m.base?.n) continue;
    const ci = m.ci ? dim(` [${m.unit === 'MB' ? m.ci.low.toFixed(0) : signedMs(m.ci.low)}, ${m.unit === 'MB' ? m.ci.high.toFixed(0) : signedMs(m.ci.high)}]`) : '';
    const delta = m.unit === 'MB' ? `${m.delta >= 0 ? '+' : ''}${m.delta?.toFixed(0)} MB` : signedMs(m.delta);
    out.push(`  ${pad(m.label, 40)} ${pad(fmtVal(m, m.base.median), 9)} ${dim(pad(spread(m.base), 7))} → ${pad(fmtVal(m, m.head.median), 9)} ${dim(pad(spread(m.head), 7))} ${pad(verdictColor(m.verdict, delta), 10)}${ci}`);
  }
  const phases = cmp.phases.filter((p) => (p.base.median || 0) + (p.head.median || 0) >= 1);
  if (phases.length) {
    out.push('');
    out.push(bold('Phases') + dim('  (compiler hook timestamps; nested phases overlap their parents)'));
    for (const p of phases) {
      out.push(`  ${pad(p.key, 24)} ${pad(ms(p.base.median), 9)} → ${pad(ms(p.head.median), 9)} ${verdictColor(p.verdict, signedMs(p.delta))}`);
    }
    const stages = cmp.assetStages.filter((s) => (s.base.median || 0) + (s.head.median || 0) >= 5);
    for (const s of stages) out.push(`    ${pad('assets:' + s.key, 22)} ${pad(ms(s.base.median), 9)} → ${pad(ms(s.head.median), 9)} ${verdictColor(s.verdict, signedMs(s.delta))}`);
  }
  if (cmp.cache.base?.available || cmp.cache.head?.available) {
    const cb = cmp.cache.base;
    const ch = cmp.cache.head;
    out.push('');
    out.push(bold('Persistent cache') + dim('  (observed lookups)'));
    out.push(`  hits ${cb.hits}/${cb.lookups} → ${ch.hits}/${ch.lookups}; modules rebuilt ${cb.modulesBuilt.median} → ${ch.modulesBuilt.median}`);
  } else if (cmp.kind === 'warm') {
    out.push('');
    out.push(dim('Persistent cache: unavailable (no lookups observed)'));
  }
  if (cmp.graph) {
    out.push('');
    out.push(bold('Dependency graph') + `  +${cmp.graph.added} / -${cmp.graph.removed} modules, +${cmp.graph.addedEdges} / -${cmp.graph.removedEdges} edges`);
  }
  out.push('');
  out.push(bold('Findings'));
  for (const f of cmp.findings.filter((x) => x.id !== 'total')) {
    const tag = f.kind === 'hypothesis' ? yellow('[hypothesis]') : f.severity === 'suggestion' ? dim('[suggestion]') : dim('[measured]');
    const mark = f.severity === 'regression' ? red('▲') : f.severity === 'improvement' ? green('▼') : '•';
    out.push(`  ${mark} ${f.title} ${tag}`);
    if (f.summary) out.push(`    ${f.summary}`);
    for (const e of (f.evidence || []).slice(0, 6)) out.push(dim(`    - ${e.text}`));
    for (const file of (f.files || []).slice(0, 4)) out.push(`    file: ${file.path}${file.line ? `:${file.line}` : ''}${file.changed ? dim(` (${file.changed} in diff)`) : ''}`);
    if (f.suggestion) out.push(`    ${green('suggestion:')} ${f.suggestion.text}`);
  }
  if (cmp.findings.length <= 1) out.push(dim('  none beyond the headline'));
  const notes = [...(cmp.base.notes || []), ...(cmp.head.notes || []), ...(cmp.envWarnings || [])];
  if (notes.length) {
    out.push('');
    out.push(bold('Notes'));
    for (const n of [...new Set(notes)]) out.push(yellow(`  ! ${n}`));
  }
  for (const side of [b, h]) {
    for (const f of side.failures || []) out.push(red(`  ! ${side.label} run ${f.index} failed (${f.kind}): ${f.message.split('\n')[0]}`));
  }
  if (reportPath) {
    out.push('');
    out.push(`Report: ${reportPath}`);
  }
  return out.join('\n');
}

const MD_VERDICT = {
  regression: '🔴 Regression',
  improvement: '🟢 Improvement',
  'no-material-change': '⚪ No material change',
  inconclusive: '🟡 Inconclusive',
  'insufficient-data': '🟡 Insufficient data',
};

function mdEscape(s) {
  return String(s ?? '').replace(/[|\\`*_[\]<>]/g, (ch) => `\\${ch}`);
}

export function renderMarkdown(cmp, { reportUrl } = {}) {
  const total = cmp.metrics.find((m) => m.primary);
  const out = [];
  out.push(`### BuildLens: ${MD_VERDICT[total.verdict] || total.verdict}`);
  out.push('');
  out.push(`${cmp.kind} webpack builds of \`${mdEscape(cmp.base.label)}\` (base) and \`${mdEscape(cmp.head.label)}\` (head), ${total.base.n ?? 0} + ${total.head.n ?? 0} interleaved runs.`);
  out.push('');
  out.push('| Metric | Base (median) | Head (median) | Change | 95% interval | Verdict |');
  out.push('|---|---:|---:|---:|---|---|');
  for (const m of cmp.metrics) {
    if (!m.base?.n) continue;
    const f = (x) => (m.unit === 'MB' ? `${x?.toFixed(0)} MB` : ms(x));
    const d = m.unit === 'MB' ? `${m.delta >= 0 ? '+' : ''}${m.delta?.toFixed(0)} MB` : `${signedMs(m.delta)} (${m.relPct === null ? "new" : m.relPct?.toFixed(1) + "%"})`;
    const ci = m.ci ? (m.unit === 'MB' ? `${m.ci.low.toFixed(0)} to ${m.ci.high.toFixed(0)} MB` : `${signedMs(m.ci.low)} to ${signedMs(m.ci.high)}`) : '';
    out.push(`| ${mdEscape(m.label)} | ${f(m.base.median)} ±${((m.base.rcv || 0) * 100).toFixed(1)}% | ${f(m.head.median)} ±${((m.head.rcv || 0) * 100).toFixed(1)}% | ${d} | ${ci} | ${m.verdict} |`);
  }
  out.push('');
  const fs = cmp.findings.filter((f) => f.id !== 'total');
  if (fs.length) {
    out.push('**Findings**');
    out.push('');
    for (const f of fs) {
      out.push(`- **${mdEscape(f.title)}** _(${f.kind === 'hypothesis' ? 'hypothesis' : f.severity === 'suggestion' ? 'suggestion' : 'measured'})_  `);
      if (f.summary) out.push(`  ${mdEscape(f.summary)}`);
      for (const e of (f.evidence || []).slice(0, 4)) out.push(`  - ${mdEscape(e.text)}`);
      for (const file of (f.files || []).slice(0, 3)) out.push(`  - File: \`${mdEscape(file.path)}${file.line ? `:${file.line}` : ''}\``);
      if (f.suggestion) out.push(`  - Suggestion: ${mdEscape(f.suggestion.text)}`);
    }
    out.push('');
  }
  const notes = [...new Set([...(cmp.base.notes || []), ...(cmp.head.notes || []), ...(cmp.envWarnings || [])])];
  if (notes.length) {
    out.push('<details><summary>Measurement notes</summary>');
    out.push('');
    for (const n of notes) out.push(`- ${mdEscape(n)}`);
    out.push('');
    out.push('</details>');
    out.push('');
  }
  if (reportUrl) out.push(`[Full report](${reportUrl})`);
  out.push(`<sub>BuildLens ${cmp.buildlens || ''}. Cache policy: ${mdEscape(cmp.settings?.cachePolicy || 'n/a')}</sub>`);
  return out.join('\n');
}
