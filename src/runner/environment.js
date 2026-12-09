// Records the conditions a benchmark ran under, so results are only compared
// when they are comparable, and so a reader can reproduce them.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { sha256File, sha256 } from '../util/fsx.js';

const LOCKFILES = ['package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lock', 'bun.lockb'];

function readFirst(file) {
  try {
    return fs.readFileSync(file, 'utf8').trim();
  } catch {
    return null;
  }
}

export function machineInfo() {
  const cpus = os.cpus();
  const governor = readFirst('/sys/devices/system/cpu/cpu0/cpufreq/scaling_governor');
  const cgroupCpu = readFirst('/sys/fs/cgroup/cpu.max');
  return {
    platform: process.platform,
    arch: process.arch,
    osRelease: os.release(),
    osVersion: typeof os.version === 'function' ? os.version() : undefined,
    cpuModel: cpus[0] ? cpus[0].model.trim() : 'unknown',
    cpuCount: cpus.length,
    availableParallelism: typeof os.availableParallelism === 'function' ? os.availableParallelism() : cpus.length,
    totalMemMb: Math.round(os.totalmem() / 1048576),
    cpuGovernor: governor || undefined,
    cgroupCpuMax: cgroupCpu || undefined,
    node: process.version,
    ci: process.env.CI ? (process.env.GITHUB_ACTIONS ? 'github-actions' : 'ci') : undefined,
  };
}

/** Fingerprint of the machine fields that make timings comparable. */
export function machineFingerprint(m) {
  return sha256([m.platform, m.arch, m.cpuModel, m.cpuCount, m.totalMemMb, m.node].join('|')).slice(0, 12);
}

export function loadSnapshot() {
  const [l1, l5] = os.loadavg();
  return { load1: Number(l1.toFixed(2)), load5: Number(l5.toFixed(2)), freeMemMb: Math.round(os.freemem() / 1048576) };
}

export function projectInfo(root, configPath) {
  const lockfiles = {};
  for (const f of LOCKFILES) {
    const h = sha256File(path.join(root, f));
    if (h) lockfiles[f] = h.slice(0, 16);
  }
  let webpackVersion = null;
  let webpackCliVersion = null;
  try {
    const req = createRequire(path.join(root, 'package.json'));
    webpackVersion = req('webpack/package.json').version;
  } catch {
    /* not installed yet */
  }
  try {
    const req = createRequire(path.join(root, 'package.json'));
    webpackCliVersion = req('webpack-cli/package.json').version;
  } catch {
    /* optional */
  }
  const configHash = sha256File(path.join(root, configPath));
  return {
    lockfiles,
    toolVersions: { webpack: webpackVersion, 'webpack-cli': webpackCliVersion },
    configPath,
    configHash: configHash ? configHash.slice(0, 16) : null,
  };
}

export function lockfileDigest(lockfiles) {
  return sha256(JSON.stringify(lockfiles)).slice(0, 12);
}

/** Heuristic noise warnings, each with the observed value that triggered it. */
export function noiseWarnings(machine, loads) {
  const warnings = [];
  const cores = machine.availableParallelism || machine.cpuCount || 1;
  const maxLoad = Math.max(...loads.map((l) => l.load1), 0);
  if (maxLoad > cores * 0.75) {
    warnings.push(`System load reached ${maxLoad} on ${cores} CPUs during the benchmark; other processes may have competed for CPU.`);
  }
  if (machine.cpuGovernor && machine.cpuGovernor !== 'performance') {
    warnings.push(`CPU frequency governor is "${machine.cpuGovernor}"; frequency scaling adds variance (set "performance" for lower noise).`);
  }
  if (machine.ci) {
    warnings.push('Running on shared CI hardware; expect higher variance than on a dedicated machine.');
  }
  return warnings;
}
