// Programmatic API (beta: may change before 1.0).
export { getAdapter, webpackAdapter } from './adapters/webpack/index.js';
export { benchmark } from './runner/benchmark.js';
export { compareBenchmarks } from './analysis/compare.js';
export { compareMetric, summarize, DEFAULT_THRESHOLDS } from './analysis/stats.js';
export { diffGraphs, shortestPath } from './analysis/graph.js';
export { Store } from './store/store.js';
export { renderHtml } from './report/html.js';
export { renderMarkdown, renderTerminal } from './report/text.js';
export { summarizePluginTrace, sampleToChromeTrace } from './trace/chrome.js';
export { importStatsFiles, statsToRaw } from './trace/stats-import.js';
export { openContext, runBench, compareRecords, VERSION } from './core.js';
