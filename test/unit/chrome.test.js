import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summarizePluginTrace, unionLength, sampleToChromeTrace } from '../../src/trace/chrome.js';

test('unionLength merges overlapping intervals', () => {
  assert.equal(unionLength([[0, 10], [5, 15], [20, 25]]), 20);
  assert.equal(unionLength([]), 0);
});

test('summarizePluginTrace pairs B/E events and does not double count overlap', () => {
  const ev = [
    { ph: 'B', name: 'P', id: 1, ts: 0, cat: 'blink.user_timing' },
    { ph: 'B', name: 'P', id: 2, ts: 500, cat: 'blink.user_timing' },
    { ph: 'E', name: 'P', id: 1, ts: 1000, cat: 'blink.user_timing' },
    { ph: 'E', name: 'P', id: 2, ts: 1500, cat: 'blink.user_timing' },
    { ph: 'B', name: 'Q', id: 3, ts: 0, cat: 'blink.user_timing' },
    { ph: 'X', name: 'ignored', ts: 0, dur: 5, cat: 'toplevel' },
  ];
  const r = summarizePluginTrace(JSON.stringify(ev));
  assert.deepEqual(r.plugins, [{ name: 'P', calls: 2, ms: 1.5 }]);
  assert.equal(r.unmatched, 1);
});

test('summarizePluginTrace rejects non-trace input', () => {
  assert.throws(() => summarizePluginTrace('{"a":1}'), /not a Chrome trace/);
});

test('sampleToChromeTrace emits phases and laned modules', () => {
  const t = sampleToChromeTrace({ spans: [{ name: 'make', start: 1, end: 3 }], modules: [{ name: 'a', interval: [1, 2] }, { name: 'b', interval: [1.5, 2.5] }, { name: 'c', interval: null }] });
  const xs = t.traceEvents.filter((e) => e.ph === 'X');
  assert.equal(xs.length, 3);
  const tids = xs.filter((e) => e.cat === 'module').map((e) => e.tid);
  assert.deepEqual(tids, [1, 2]);
});
