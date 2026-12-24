/**
 * What this machine can really give a test run, right now.
 *
 * os.cpus() counts the host's cores; a container is usually held to a share of
 * them by its cgroup, and the cap can be moved while a run is under way. So
 * every reading here is fresh: the runner asks again before each suite it
 * starts.
 */
import { readFileSync } from 'node:fs';
import os from 'node:os';

const read = (file) => { try { return readFileSync(file, 'utf8').trim(); } catch { return ''; } };

/** Processors' worth of time available, as a fraction: 0.8 under `80000 100000`. */
export function processors(cap = read('/sys/fs/cgroup/cpu.max')) {
  const cores = os.availableParallelism();
  let [quota, period] = cap.split(/\s+/).map(Number);
  if (!cap) { // cgroup v1
    quota = Number(read('/sys/fs/cgroup/cpu/cpu.cfs_quota_us'));
    period = Number(read('/sys/fs/cgroup/cpu/cpu.cfs_period_us'));
  }
  // "max 100000" (and v1's -1) is no cap at all.
  return quota > 0 && period > 0 ? Math.min(cores, quota / period) : cores;
}

/** Suites worth running at once on that much: 3 of 3, 2 of 1.5, 1 of 0.8. */
export const workersFor = (cpus) => Math.max(1, Math.round(cpus));

/** What a run may count on where nothing says how much it may have. */
const UNCAPPED_MB = 8192;

/**
 * Memory a run may still take, in MB: the container's limit less what is in
 * use in it (page cache the kernel would give back does not count as used).
 * Never the machine's own free memory, which is other people's too: a run that
 * read 33 GB there took 40, and starved everything else on the host
 * (2026-12-24). With no limit set it is a fixed, modest amount.
 */
export function freeMb(cgroup = '/sys/fs/cgroup') {
  const max = Number(read(`${cgroup}/memory.max`));
  if (max > 0) {
    const cache = Number(/^inactive_file (\d+)/m.exec(read(`${cgroup}/memory.stat`))?.[1]) || 0;
    return (max - Number(read(`${cgroup}/memory.current`)) + cache) / 2 ** 20;
  }
  const available = /MemAvailable:\s+(\d+)/.exec(read('/proc/meminfo'));
  return Math.min(UNCAPPED_MB, available ? Number(available[1]) / 1024 : os.freemem() / 2 ** 20);
}

/**
 * Memory and processor time of a process and everything under it. `peakMb` is
 * the largest single process' high-water mark (VmHWM), `mb` what they hold
 * between them now, `cpu` the seconds of processor used so far, counting
 * children already gone. Linux only; elsewhere all three stay 0.
 */
export function usageOf(pid) {
  const total = { peakMb: 0, mb: 0, cpu: 0 };
  const visit = (id) => {
    const status = read(`/proc/${id}/status`);
    if (!status) return;
    const kb = (key) => Number(new RegExp(`${key}:\\s+(\\d+)`).exec(status)?.[1] || 0);
    total.peakMb = Math.max(total.peakMb, Math.round(kb('VmHWM') / 1024));
    total.mb += Math.round(kb('VmRSS') / 1024);
    const stat = read(`/proc/${id}/stat`);
    const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ').map(Number);
    total.cpu += (fields[11] + fields[12] + fields[13] + fields[14]) / 100 || 0;
    for (const kid of read(`/proc/${id}/task/${id}/children`).split(/\s+/).filter(Boolean)) visit(kid);
  };
  visit(pid);
  return total;
}
