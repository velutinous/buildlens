import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { compareBenchmarks } from '../../src/analysis/compare.js';
import { renderHtml } from '../../src/report/html.js';
import { renderMarkdown, renderTerminal } from '../../src/report/text.js';
import { webpackAdapter } from '../../src/adapters/webpack/index.js';
import { sample, mod, graph } from '../helpers.js';

const evil = './src/</script><img src=x onerror=alert(1)>.js';

function cmp() {
  const mk = (label, wall, names) => ({
    label,
    rev: { sha: label, short: label, subject: '<b>subject</b> | pipe' },
    kinds: { cold: { samples: Array.from({ length: 5 }, (_, i) => sample({ index: i, wallMs: wall + i, modules: names.map((n) => mod(n, 3)) })), warmups: [], graph: graph(names, names.slice(1).map((n) => [names[0], n])) } },
  });
  return compareBenchmarks(mk('base', 1000, ['./src/index.js']), mk('head', 1500, ['./src/index.js', evil]), { adapter: webpackAdapter });
}

test('HTML report cannot be broken out of by module names', () => {
  const html = renderHtml(cmp());
  const scripts = html.match(/<script[\s>]/g);
  assert.equal(scripts.length, 2, 'only the data block and the viewer script');
  assert.ok(!html.includes('<img src=x'), 'raw markup from data must not appear');
  assert.ok(html.includes('\\u003c/script\\u003e'));
});

test('HTML report CSP pins the viewer script by hash and allows no network', () => {
  const html = renderHtml(cmp());
  const csp = /content="(default-src[^"]+)"/.exec(html)[1];
  assert.match(csp, /default-src 'none'/);
  assert.ok(!/https?:/.test(csp));
  const js = /<script>([\s\S]*?)<\/script>\n<\/body>/.exec(html)[1];
  const hash = crypto.createHash('sha256').update(js).digest('base64');
  assert.ok(csp.includes(`'sha256-${hash}'`));
});

test('Markdown escapes table-breaking and HTML characters', () => {
  const md = renderMarkdown(cmp());
  assert.ok(!md.includes('<img'), md);
  assert.match(md, /Regression/);
});

test('terminal report renders verdict and findings', () => {
  const t = renderTerminal(cmp());
  assert.match(t, /Verdict: REGRESSION/);
  assert.match(t, /Findings/);
});
