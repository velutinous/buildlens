// Self-contained HTML report and trace viewer. One file, no network access:
// the data is embedded as JSON and every value from the build (module
// names, paths, messages) is inserted with textContent, never as HTML.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

function safeJson(value) {
  // Prevent </script> breakout and keep U+2028/9 from breaking the parser.
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

export function renderHtml(cmp, { bisect = null, title } = {}) {
  const js = fs.readFileSync(path.join(here, 'viewer.js'), 'utf8');
  const css = fs.readFileSync(path.join(here, 'viewer.css'), 'utf8');
  const hash = crypto.createHash('sha256').update(js).digest('base64');
  const csp = `default-src 'none'; script-src 'sha256-${hash}'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'`;
  const data = { comparison: cmp, bisect: bisect ? { ...bisect, comparison: undefined } : null };
  const pageTitle = title || `BuildLens: ${cmp.base?.label} → ${cmp.head?.label}`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="referrer" content="no-referrer">
<title>${escapeHtml(pageTitle)}</title>
<style>${css}</style>
</head>
<body>
<div id="app"><noscript>This report needs JavaScript to render. The raw data is in comparison.json next to this file.</noscript></div>
<script type="application/json" id="buildlens-data">${safeJson(data)}</script>
<script>${js}</script>
</body>
</html>
`;
}
