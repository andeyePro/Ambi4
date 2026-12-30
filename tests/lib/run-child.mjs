/**
 * One test file as a child process: its output, exit code, time and memory,
 * killed with everything under it if it never ends.
 */
import { spawn } from 'node:child_process';
import { usageOf } from './machine.mjs';

/**
 * Minutes one file may take. Four on a free machine, but page-boot took 17 on
 * one starved to under a processor, and was killed after it had passed.
 */
export const LIMIT_MIN = Number(process.env.AMBI4_SUITE_LIMIT_MIN) || 40;

/**
 * MB one file may hold, with everything under it. The largest suite there is
 * peaks at 2.9 GB; past this it is growing without end, and the next thing to
 * die would be something else on the machine.
 */
export const LIMIT_MB = Number(process.env.AMBI4_SUITE_LIMIT_MB) || 4096;

const live = new Set();
// Each child leads a process group of its own, so killing it takes its
// children too: page-boot runs itself in a second process, which outlived the
// kill and held the output pipe open, so the run went on waiting for it.
const killGroup = (pid) => { try { process.kill(-pid, 'SIGKILL'); } catch {} };
process.on('exit', () => { for (const pid of live) killGroup(pid); });
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => process.exit(1));

/**
 * Run `file` under node. Resolves to { code, signal, stopped, out, ms, cpu, mb },
 * never rejects. `task.mb` is kept current while it runs, for whoever is counting.
 */
export function runChild(file, { env = {}, cwd, limitMin = LIMIT_MIN, limitMb = LIMIT_MB, task = {} } = {}) {
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn(process.execPath, [file], {
      cwd, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'], detached: true,
    });
    let out = '';
    let mb = 0;
    let cpu = 0;
    let stopped = false; // by us, for time or memory: no second try would differ
    if (child.pid) live.add(child.pid);
    const limit = setTimeout(() => {
      stopped = true;
      out += `\nHUNG: still running after ${limitMin} minutes, killed`;
      killGroup(child.pid);
    }, limitMin * 60000);
    const sampler = setInterval(() => {
      const now = usageOf(child.pid);
      mb = Math.max(mb, now.peakMb);
      cpu = Math.max(cpu, now.cpu);
      task.mb = now.mb;
      if (now.mb > limitMb && !stopped) {
        stopped = true;
        out += `\nTOO BIG: holding ${now.mb} MB, more than the ${limitMb} MB a suite may, killed`;
        killGroup(child.pid);
      }
    }, 250);
    child.stdout.setEncoding('utf8').on('data', (chunk) => { out += chunk; });
    child.stderr.setEncoding('utf8').on('data', (chunk) => { out += chunk; });
    const end = (code, signal) => {
      clearInterval(sampler);
      clearTimeout(limit);
      live.delete(child.pid);
      resolve({ code, signal, stopped, out, ms: Date.now() - started, cpu, mb });
    };
    child.on('error', (err) => { out += `\n${err.message}`; end(1, null); });
    child.on('close', end);
  });
}
