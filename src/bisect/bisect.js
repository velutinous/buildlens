// Bounded, opt-in commit bisection.
//
// Bisection builds every probed commit, which runs that commit's code, so it
// only starts with --allow-bisect. It never touches the user's checkout:
// each probe is a temporary detached worktree. It reports the first commit
// at which the regression was *observed under the chosen benchmark
// conditions*, which is weaker than "the commit that caused it" when
// results are noisy; inconclusive probes are reported as such.
import { resolveRev, commitInfo, commitRange, isAncestor } from '../git/git.js';
import { runBench, compareRecords } from '../core.js';
import { compareMetric, summarize } from '../analysis/stats.js';

export async function planBisect(ctx, { good, bad, maxSteps = 8 }) {
  if (!ctx.git) throw new Error('bisect needs a git repository');
  const goodSha = await resolveRev(ctx.root, good);
  const badSha = await resolveRev(ctx.root, bad);
  if (!(await isAncestor(ctx.root, goodSha, badSha))) throw new Error(`${good} is not an ancestor of ${bad}`);
  const range = await commitRange(ctx.root, goodSha, badSha);
  if (!range.length) throw new Error('No commits between good and bad');
  const steps = Math.min(maxSteps, Math.ceil(Math.log2(range.length)) + 1);
  return {
    good: await commitInfo(ctx.root, goodSha),
    bad: await commitInfo(ctx.root, badSha),
    range,
    candidates: range.length,
    steps,
    maxSteps,
  };
}


export async function runBisect(ctx, plan, opts) {
  const { log = () => {}, thresholds } = opts;
  const deadline = opts.budgetMs > 0 ? Date.now() + opts.budgetMs : Infinity;
  const kinds = ['cold'];
  const probes = [];
  // Keep worktrees (and their installs) for the whole bisection.
  const keepBefore = ctx.worktrees.keep;
  ctx.worktrees.keep = true;
  const times = (rec) => rec.kinds.cold.samples.filter((s) => s.ok).map((s) => s.wallMs);
  // Every probe is measured interleaved with the good commit, so slow drift
  // in machine state between probes cannot masquerade as a regression.
  const measure = async (sha) => {
    const { records } = await runBench(ctx, [plan.good.sha, sha], { ...opts, kinds, budgetMs: 0, labels: ['good', sha.slice(0, 7)], log: (s) => log(`  ${s}`) });
    const [g, p] = records;
    if (g.failure) throw new Error(`the good commit failed to build: ${g.failure.kind}`);
    if (p.failure) return { rec: null, good: g, verdict: 'build-failed' };
    const c = compareMetric(times(g), times(p), thresholds);
    if (cut === null || !c.ci) return { rec: p, good: g, verdict: c.verdict, delta: c.delta };
    // Probes are classified against half of the regression observed at the
    // bad endpoint: "has this commit acquired the slowdown we are hunting?"
    const verdict = c.ci.low > cut ? 'regression' : c.ci.high < cut ? 'no-material-change' : 'inconclusive';
    return { rec: p, good: g, verdict, delta: c.delta, ci: c.ci };
  };
  let cut = null;
  const conditionsBase = `${opts.runs}${opts.maxRuns > opts.runs ? `-${opts.maxRuns}` : ''} cold builds per commit interleaved with the good commit (+${opts.warmup} warm-up), threshold ${thresholds.minAbsMs} ms and ${thresholds.minRelPct}%, alpha ${thresholds.alpha}, webpack Node API in fresh processes`;
  let conditions = conditionsBase;
  try {
    log(`bisect: measuring bad endpoint ${plan.bad.short} against good ${plan.good.short}`);
    const badM = await measure(plan.bad.sha);
    probes.push({ sha: plan.good.sha, short: plan.good.short, subject: plan.good.subject, role: 'good', verdict: 'baseline', medianMs: summarize(times(badM.good)).median });
    probes.push({ sha: plan.bad.sha, short: plan.bad.short, subject: plan.bad.subject, role: 'bad', verdict: badM.verdict, medianMs: badM.rec ? summarize(times(badM.rec)).median : null, deltaMs: badM.delta });
    if (badM.verdict !== 'regression') {
      return { status: 'no-regression', reason: `the "bad" commit is not slower than "good" under these conditions (verdict: ${badM.verdict})`, probes, conditions, plan: strip(plan) };
    }
    cut = badM.delta / 2;
    conditions = `${conditionsBase}; a probe is "regressed" when the 95% interval of its change vs good lies above +${Math.round(cut)} ms (half the endpoint regression)`;
    log(`bisect: bad is ${Math.round(badM.delta)} ms slower; a probe counts as regressed when its 95% interval lies above +${Math.round(cut)} ms, and as good when it lies below`);
    // Invariant: everything at index < lo is not regressed; index hi is regressed.
    let lo = 0;
    let hi = plan.range.length - 1;
    const recs = new Map([[plan.bad.sha, badM]]);
    const skipped = new Set();
    let steps = 0;
    let stopReason = null;
    while (lo < hi) {
      if (steps >= plan.maxSteps) {
        stopReason = `step limit (${plan.maxSteps}) reached`;
        break;
      }
      if (Date.now() > deadline) {
        stopReason = 'time budget reached';
        break;
      }
      // probe the middle of the untested, unskipped candidates in [lo, hi)
      const cands = [];
      for (let i = lo; i < hi; i++) if (!skipped.has(plan.range[i])) cands.push(i);
      if (!cands.length) {
        stopReason = 'every remaining candidate was inconclusive or failed to build';
        break;
      }
      const mid = cands[Math.floor((cands.length - 1) / 2)];
      const sha = plan.range[mid];
      const info = await commitInfo(ctx.root, sha);
      steps++;
      log(`bisect step ${steps}: ${info.short} ${info.subject}`);
      const m = await measure(sha);
      probes.push({ sha, short: info.short, subject: info.subject, role: 'probe', verdict: m.verdict, medianMs: m.rec ? summarize(times(m.rec)).median : null, goodMedianMs: summarize(times(m.good)).median, deltaMs: m.delta });
      if (m.verdict === 'regression') {
        hi = mid;
        recs.set(sha, m);
      } else if (m.verdict === 'no-material-change' || m.verdict === 'improvement') {
        lo = mid + 1;
        recs.set(sha, m);
      } else {
        skipped.add(sha);
      }
    }
    if (lo !== hi) {
      return { status: 'incomplete', reason: stopReason || 'search did not converge', probes, conditions, remaining: plan.range.slice(lo, hi + 1), plan: strip(plan) };
    }
    const firstSha = plan.range[lo];
    const first = await commitInfo(ctx.root, firstSha);
    const parentSha = lo === 0 ? plan.good.sha : plan.range[lo - 1];
    // Explain the step itself: parent vs first regressed commit, interleaved.
    log(`bisect: comparing ${parentSha.slice(0, 7)} with ${first.short} for the explanation`);
    const { records } = await runBench(ctx, [parentSha, firstSha], { ...opts, kinds, budgetMs: 0, log: (s) => log(`  ${s}`) });
    const comparison = await compareRecords(ctx, records[0], records[1], { kind: 'cold', thresholds, adapter: opts.adapter });
    return { status: 'found', first, parent: await commitInfo(ctx.root, parentSha), probes, conditions, comparison, plan: strip(plan) };
  } finally {
    ctx.worktrees.keep = keepBefore;
    await ctx.worktrees.cleanup();
  }
}

function strip(plan) {
  const { range, ...rest } = plan;
  return { ...rest, rangeSize: range.length };
}
