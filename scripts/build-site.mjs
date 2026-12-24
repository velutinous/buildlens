// Builds the static demo site (GitHub Pages) from the committed demo output
// in docs/demo. Every number on the site is read from those files; nothing
// is typed in by hand. Usage: node scripts/build-site.mjs <out-dir>
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const demo = path.join(root, 'docs', 'demo');
const out = path.resolve(process.argv[2] || '_site');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fmtMs = (n) => `${n > 0 ? '+' : n < 0 ? '−' : '±'}${Math.abs(Math.round(n))} ms`;

const SCENARIOS = [
  { id: '1-barrel-slowdown', title: 'Barrel import slowdown', what: 'One line in src/index.js imports a helper from a utils barrel that re-exports 400 modules.' },
  { id: '2-loader-slowdown', title: 'Loader applied too widely', what: 'A config change runs an expensive i18n extraction loader on every JavaScript file.' },
  { id: '3-barrel-fix', title: 'Barrel fix', what: 'Import formatDate from its own module instead of the barrel.' },
  { id: '4-loader-fix', title: 'Loader fix', what: 'Limit the i18n loader to src/components (measured after the barrel fix, so only 62 modules were affected).' },
  { id: '5-end-to-end', title: 'First commit vs final commit', what: 'Both slowdowns introduced and fixed: is the final build back to the original time?' },
  { id: '6-warm', title: 'Barrel slowdown, warm cache', what: 'The same change measured with a primed persistent cache.' },
];

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, 'reports'), { recursive: true });

const rows = [];
let env = null;
for (const s of SCENARIOS) {
  const dir = path.join(demo, s.id);
  if (!fs.existsSync(path.join(dir, 'comparison.json'))) continue;
  const c = JSON.parse(fs.readFileSync(path.join(dir, 'comparison.json'), 'utf8'));
  env ||= c.base.env?.machine;
  const total = c.metrics.find((m) => m.key === 'wallMs');
  fs.copyFileSync(path.join(dir, 'report.html'), path.join(out, 'reports', `${s.id}.html`));
  fs.copyFileSync(path.join(demo, `${s.id}.txt`), path.join(out, 'reports', `${s.id}.txt`));
  const top = (c.findings || []).filter((f) => f.id !== 'total' && f.severity !== 'suggestion')[0];
  rows.push({ ...s, c, total, top });
}
const bisectTxt = fs.existsSync(path.join(demo, '7-bisect.txt')) ? fs.readFileSync(path.join(demo, '7-bisect.txt'), 'utf8') : null;
if (fs.existsSync(path.join(demo, '7-bisect', 'report.html'))) fs.copyFileSync(path.join(demo, '7-bisect', 'report.html'), path.join(out, 'reports', '7-bisect.html'));
const history = fs.existsSync(path.join(demo, 'history.txt')) ? fs.readFileSync(path.join(demo, 'history.txt'), 'utf8').trim().split('\n') : [];
for (const f of ['screenshot-report.png', 'screenshot-timeline.png', 'screenshot-terminal.png', 'demo.mp4']) {
  const p = path.join(root, 'docs', 'images', f);
  if (fs.existsSync(p)) fs.copyFileSync(p, path.join(out, f));
}

const verdictClass = (v) => ({ regression: 'bad', improvement: 'good', 'no-material-change': 'neutral' })[v] || 'unsure';
const card = (r) => `
  <article class="card">
    <header><h3>${esc(r.title)}</h3><span class="verdict ${verdictClass(r.c.verdict)}">${esc(r.c.verdict.replace(/-/g, ' '))}</span></header>
    <p class="what">${esc(r.what)}</p>
    <p class="nums"><b>${esc(fmtMs(r.total.delta))}</b> median total build time
      <span class="ci">95% interval ${esc(fmtMs(r.total.ci.low))} to ${esc(fmtMs(r.total.ci.high))}</span><br>
      ${esc(Math.round(r.total.base.median))} ms → ${esc(Math.round(r.total.head.median))} ms, ${r.total.base.n} + ${r.total.head.n} ${esc(r.c.kind)} builds, interleaved</p>
    <p class="revs"><code>${esc(r.c.base.rev.short)}</code> ${esc(r.c.base.rev.subject)}<br><code>${esc(r.c.head.rev.short)}</code> ${esc(r.c.head.rev.subject)}</p>
    ${r.top ? `<p class="finding"><span class="tag ${r.top.kind === 'hypothesis' ? 'hyp' : ''}">${esc(r.top.kind)}</span> ${esc(r.top.title)}</p>` : ''}
    <p class="links"><a href="reports/${esc(r.id)}.html">Open the full report</a> · <a href="reports/${esc(r.id)}.txt">terminal output</a></p>
  </article>`;

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; media-src 'self'; base-uri 'none'; form-action 'none'">
<title>BuildLens demo: real webpack build-time comparisons</title>
<meta name="description" content="Real reports from BuildLens ${esc(pkg.version)}: webpack build-time regressions found, measured and explained on a demo project.">
<style>
:root{--bg:#fbfbfa;--fg:#1d1f23;--muted:#5d6470;--card:#fff;--line:#e3e5e8;--bad:#b42318;--good:#067647;--unsure:#9a6700;--accent:#2f5bea}
@media (prefers-color-scheme:dark){:root{--bg:#121417;--fg:#e8eaed;--muted:#9aa3ae;--card:#1a1d21;--line:#2c3036;--bad:#ff7a6e;--good:#5fd39a;--unsure:#e3b341;--accent:#8aa8ff}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.55 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:1080px;margin:0 auto;padding:40px 20px 80px}
.banner{border:1px solid var(--line);background:var(--card);border-radius:10px;padding:12px 16px;color:var(--muted);font-size:14px}
h1{font-size:34px;line-height:1.15;margin:28px 0 8px;letter-spacing:-.01em}h2{margin:44px 0 12px;font-size:22px}
.lead{font-size:18px;color:var(--muted);max-width:760px}
a{color:var(--accent)}code,pre{font:13px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(320px,1fr));gap:16px}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:18px}
.card header{display:flex;justify-content:space-between;align-items:baseline;gap:10px}.card h3{margin:0;font-size:17px}
.verdict{font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.04em;padding:2px 8px;border-radius:99px;border:1px solid currentColor;white-space:nowrap}
.bad{color:var(--bad)}.good{color:var(--good)}.unsure,.neutral{color:var(--unsure)}
.what,.revs,.ci{color:var(--muted);font-size:14px}.nums b{font-size:20px}.ci{display:inline-block;margin-left:6px}
.tag{font-size:11px;text-transform:uppercase;border:1px solid var(--line);border-radius:4px;padding:1px 5px;color:var(--muted)}.tag.hyp{color:var(--unsure)}
pre{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:14px;overflow:auto}
img.shot,video.shot{max-width:100%;border:1px solid var(--line);border-radius:10px}
ol.hist{color:var(--muted);font-size:14px}footer{margin-top:60px;color:var(--muted);font-size:14px}
</style>
</head>
<body><main>
<p class="banner">Static demo site. These pages are reports that BuildLens ${esc(pkg.version)} produced on a generated demo project; nothing here runs a service. BuildLens itself is a command-line tool you run on your own machine or in CI.</p>
<h1>BuildLens: find and explain webpack build-time changes</h1>
<p class="lead">BuildLens builds two git revisions repeatedly and interleaved, tests whether the difference is real, and points at the import, loader or phase behind it, labelling each finding as measured or as a hypothesis.</p>
<p><a href="https://github.com/velutinous/buildlens">Source, install and docs on GitHub</a></p>
${fs.existsSync(path.join(out, 'demo.mp4')) ? '<p><video class="shot" src="demo.mp4" controls muted playsinline preload="metadata" aria-label="Recording: clicking through the BuildLens report for the barrel import slowdown"></video></p><p class="what">Recording of the real report for the first comparison below: findings, trace timeline, metrics, modules, dependency changes, cache and conditions.</p>' : ''}
${fs.existsSync(path.join(out, 'screenshot-terminal.png')) ? '<h2>In the terminal</h2><p><img class="shot" src="screenshot-terminal.png" alt="Terminal output of buildlens compare for the barrel import slowdown"></p>' : ''}
<h2>${rows.length} comparisons on the demo project</h2>
<div class="grid">${rows.map(card).join('')}</div>
${bisectTxt ? `<h2>Bisection</h2><p>Finding the first commit with the regression between the first commit and the loader slowdown, every probe interleaved with the good commit${fs.existsSync(path.join(out, 'reports', '7-bisect.html')) ? ' (<a href="reports/7-bisect.html">report</a>)' : ''}:</p><pre>${esc(bisectTxt.trim())}</pre>` : ''}
<h2>How these numbers were produced</h2>
<p>By <code>examples/run-demo.sh</code>, which generates the demo repository (${history.length} commits) and runs each comparison with 7 measured builds per side after 1 warm-up. Machine: ${esc(env ? `${env.cpuModel}, ${env.cpuCount} CPUs, ${env.totalMemMb} MB, ${env.platform}, Node ${env.node}` : 'see each report')}. Timings on your machine will differ; run the script to reproduce them.</p>
<ol class="hist">${history.map((l) => `<li><code>${esc(l.slice(0, 7))}</code> ${esc(l.slice(8))}</li>`).join('')}</ol>
<footer>BuildLens ${esc(pkg.version)} · MIT licence · <a href="https://github.com/velutinous/buildlens">github.com/velutinous/buildlens</a></footer>
</main></body></html>`;
fs.writeFileSync(path.join(out, 'index.html'), html);
fs.writeFileSync(path.join(out, '.nojekyll'), '');
console.log(`site: ${rows.length} reports -> ${out}`);
