// Chrome Trace Event format: ingesting webpack's ProfilingPlugin output and
// exporting BuildLens samples so they open in Perfetto or chrome://tracing.

const MAX_TRACE_BYTES = 256 * 1024 * 1024;

/**
 * Aggregate ProfilingPlugin begin/end events into the wall time during
 * which each plugin had at least one hook call open (the union of its
 * intervals, so overlapping async calls are not double counted). Different
 * plugins still overlap each other, so these do not partition wall time.
 */
export function summarizePluginTrace(input) {
  if (typeof input === 'string') {
    if (input.length > MAX_TRACE_BYTES) throw new Error('trace file too large');
    input = JSON.parse(input);
  }
  const events = Array.isArray(input) ? input : Array.isArray(input?.traceEvents) ? input.traceEvents : null;
  if (!events) throw new Error('not a Chrome trace (expected an array or {traceEvents})');
  const open = new Map();
  const totals = new Map();
  let unmatched = 0;
  for (const e of events) {
    if (!e || typeof e !== 'object' || typeof e.name !== 'string') continue;
    if (e.cat !== 'blink.user_timing') continue;
    const key = `${e.id ?? ''}\u0000${e.name}`;
    if (e.ph === 'B') open.set(key, e.ts);
    else if (e.ph === 'E') {
      const ts = open.get(key);
      if (ts === undefined) {
        unmatched++;
        continue;
      }
      open.delete(key);
      const t = totals.get(e.name) || { name: e.name, intervals: [], calls: 0 };
      t.intervals.push([ts, e.ts]);
      t.calls++;
      totals.set(e.name, t);
    }
  }
  const plugins = [...totals.values()]
    .map((t) => ({ name: t.name, calls: t.calls, ms: Math.round((unionLength(t.intervals) / 1000) * 100) / 100 }))
    .sort((a, b) => b.ms - a.ms);
  return { plugins, unmatched: unmatched + open.size };
}

/** Total length covered by a set of [start, end] intervals. */
export function unionLength(intervals) {
  const s = intervals.filter((x) => x[1] > x[0]).sort((a, b) => a[0] - b[0]);
  let total = 0;
  let cs = null;
  let ce = null;
  for (const [a, b] of s) {
    if (cs === null || a > ce) {
      if (cs !== null) total += ce - cs;
      cs = a;
      ce = b;
    } else if (b > ce) ce = b;
  }
  if (cs !== null) total += ce - cs;
  return total;
}

/** Export one normalized sample as Chrome trace events. */
export function sampleToChromeTrace(sample, { label = 'build', pid = 1 } = {}) {
  const ev = [];
  ev.push({ ph: 'M', name: 'process_name', pid, tid: 0, args: { name: `BuildLens: ${label}` } });
  ev.push({ ph: 'M', name: 'thread_name', pid, tid: 0, args: { name: 'phases' } });
  for (const s of sample.spans || []) {
    ev.push({ ph: 'X', name: s.name, cat: 'phase', pid, tid: 0, ts: Math.round(s.start * 1000), dur: Math.max(1, Math.round((s.end - s.start) * 1000)) });
  }
  // lay overlapping module intervals out on lanes
  const lanes = [];
  const mods = (sample.modules || []).filter((m) => m.interval).sort((a, b) => a.interval[0] - b.interval[0]);
  for (const m of mods) {
    let lane = lanes.findIndex((end) => end <= m.interval[0]);
    if (lane === -1) {
      lane = lanes.length;
      lanes.push(0);
      ev.push({ ph: 'M', name: 'thread_name', pid, tid: lane + 1, args: { name: `modules ${lane + 1}` } });
    }
    lanes[lane] = m.interval[1];
    ev.push({
      ph: 'X',
      name: m.name,
      cat: 'module',
      pid,
      tid: lane + 1,
      ts: Math.round(m.interval[0] * 1000),
      dur: Math.max(1, Math.round((m.interval[1] - m.interval[0]) * 1000)),
      args: { building: m.building, resolving: m.resolving },
    });
  }
  return { traceEvents: ev, displayTimeUnit: 'ms', otherData: { generator: 'buildlens', kind: sample.kind, wallMs: sample.wallMs } };
}

/** Assign module intervals to lanes (shared by the HTML viewer). */
export function laneLayout(intervals) {
  const lanes = [];
  return intervals
    .slice()
    .sort((a, b) => a.start - b.start)
    .map((iv) => {
      let lane = lanes.findIndex((end) => end <= iv.start);
      if (lane === -1) {
        lane = lanes.length;
        lanes.push(0);
      }
      lanes[lane] = iv.end;
      return { ...iv, lane };
    });
}
