/**
 * Every Node suite, in one command:
 *
 *   npm run build && node tests/all.mjs
 *
 * Why this exists (audit, 2026-07-31): the gates were a LIST IN A DOC, run by
 * hand and by memory. Two suites — `voices-smoke` (red since v0.0.88, nine
 * failures) and `power-smoke` (red since the Node 22 move, six) — sat failing
 * for dozens of versions because nothing ran them and nobody noticed. A list
 * cannot fail; a runner can. Exit code is non-zero if ANY suite is red, and
 * the summary names which.
 *
 * The browser drives are NOT here: they need the Mac test bridge
 * (`.vibe/measure.sh`, see docs/rendering-host.md) and a built `dist/`, so
 * they stay a separate, explicitly-invoked pass.
 *
 * How it goes fast (2026-12-23, when one after another took 82 minutes):
 *  - the suites run from a copy on the local disk (lib/local-copy.mjs);
 *  - as many at once as the machine really has processors and memory for, read
 *    afresh before each one starts (lib/machine.mjs), longest first;
 *  - a suite on a REAL CLOCK says so in a line beginning `// all.mjs: clock`.
 *    Those run one at a time, first, and always with a whole processor to
 *    themselves: a starved clock fails a page that is fine;
 *  - a suite of parts (lib/shards.mjs) has its parts run as jobs like any other.
 *
 * A suite that fails beside others is run again ALONE at the end, which is how
 * every suite ran before, and that second reading is the one that counts. It is
 * named either way.
 *
 *   --changed[=ref]  only the suites the difference from ref (origin/dev) could
 *                    reach. PARTIAL: a push to dev still needs the full run.
 *   --jobs=N         N at once, whatever the machine says. 1 is the old way.
 *   --build          npm run build first, or bring back dist/ if this exact
 *                    source has been built here before (lib/build.mjs)
 *   --in-place       run from the checkout itself, not a copy
 *   <suite> ...      these alone, by name. PARTIAL too.
 */

import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { freeMb, processors, workersFor } from './lib/machine.mjs';
import { LIMIT_MB, LIMIT_MIN, runChild } from './lib/run-child.mjs';
import { readShard } from './lib/shards.mjs';
import { build } from './lib/build.mjs';
import { cacheDir, localCopy, takeTurn } from './lib/local-copy.mjs';
import { affectedBy, changedFiles } from './lib/affected.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

const args = process.argv.slice(2);
const flag = (name) => args.find((a) => a === `--${name}` || a.startsWith(`--${name}=`));
const flagValue = (name, fallback) => flag(name)?.split('=')[1] || fallback;
const unknown = args.filter((a) => a.startsWith('--') && !/^--(changed(=.+)?|jobs=[1-9]\d*|in-place|build)$/.test(a));
if (unknown.length) {
  console.error(`all.mjs: no such option: ${unknown.join(' ')}`);
  process.exit(2);
}
const fixedJobs = Number(flagValue('jobs', 0));

const inTheWay = takeTurn();
if (inTheWay) {
  console.error(`all.mjs: a run is already going (pid ${inTheWay}). One at a time: two would count the same memory twice.`);
  process.exit(2);
}
const started = Date.now();
if (flag('build')) {
  try {
    console.log(build(ROOT) === 'kept' ? 'dist/ brought back: this source was built before\n' : 'dist/ built\n');
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}
const copy = flag('in-place') ? { dir: ROOT, remove() {} } : localCopy(ROOT);
process.on('exit', () => copy.remove());
const TESTS = path.join(copy.dir, 'tests');

// Everything that runs under bare node: *-smoke.mjs plus the named gates.
// Discovered rather than listed, so a NEW suite is run the day it lands.
const EXCLUDE = new Set(['all.mjs']);
// A drive is a browser test: its default export is run by the Mac bridge and
// importing it under bare node proves nothing. Three of them are named
// *-render.mjs, so the name alone is not enough — onset-render, the click
// guard every voice is held to, was being "passed" here by merely loading.
const isDrive = (name) =>
  name.endsWith('-drive.mjs') ||
  /^export default (async )?function drive\b/m.test(readFileSync(path.join(TESTS, name), 'utf8'));
const every = readdirSync(TESTS)
  .filter((name) => name.endsWith('.mjs') && !EXCLUDE.has(name) && !isDrive(name))
  .sort();

let suites = every;
const named = args.filter((a) => !a.startsWith('--')).map((a) => path.basename(a).replace(/(\.mjs)?$/, '.mjs'));
if (named.length) {
  const missing = named.filter((name) => !every.includes(name));
  if (missing.length) {
    console.error(`all.mjs: no such suite: ${missing.join(' ')}`);
    process.exit(2);
  }
  suites = every.filter((name) => named.includes(name));
}
if (flag('changed')) {
  const ref = flagValue('changed', 'origin/dev');
  const files = changedFiles(ROOT, ref);
  const reached = affectedBy(copy.dir, suites, files);
  suites = suites.filter((name) => reached.has(name));
  console.log(`${files.length} file(s) changed since ${ref}: ${files.slice(0, 12).join(' ')}${files.length > 12 ? ' …' : ''}`);
}
const partial = suites.length < every.length
  ? `PARTIAL RUN: ${suites.length} of ${every.length} suites. A push to dev needs the full run: node tests/all.mjs` : '';
if (partial) console.log(`${partial}\n`);
if (!suites.length) process.exit(0);

const newest = (dir) => Math.max(0, ...readdirSync(dir, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile()).map((entry) => statSync(path.join(entry.parentPath, entry.name)).mtimeMs));
const builtPage = path.join(copy.dir, 'dist/index.html');
if (existsSync(builtPage) && newest(path.join(copy.dir, 'src')) > statSync(builtPage).mtimeMs) {
  console.log('NOTE: src/ holds files newer than dist/. The page suites test the BUILT page: npm run build\n');
}

// --------------------------------------------------------------------------
// What each suite cost last time here, for the order and the memory. Only a
// guess is needed: a wrong one costs minutes, never a result.
// --------------------------------------------------------------------------
const COSTS = path.join(cacheDir(), 'costs.json');
/** Processor seconds and peak MB of the long and the large, for a first run. */
const FIRST_GUESS = {
  'page-boot.mjs': [260, 1850], 'recipe-sheet-page.mjs': [150, 1600], 'hostile-structure.mjs': [40, 1500],
  'engine-smoke.mjs': [120, 1450], 'voices-smoke.mjs': [70, 280], 'lofi-consonance-smoke.mjs': [60, 1700],
  'energy-change-smoke.mjs': [50, 1700], 'hostile-prefs.mjs': [50, 2250], 'hostile-link.mjs': [50, 2150],
  'recipe-roundtrip.mjs': [35, 2550], 'link-hold-page.mjs': [35, 1500], 'cinematic-identity-smoke.mjs': [45, 1370],
  'genre-fidelity-smoke.mjs': [35, 1360], 'sample-match-smoke.mjs': [50, 120],
};
let costs = {};
try { costs = JSON.parse(readFileSync(COSTS, 'utf8')); } catch {}
const costOf = (key) => costs[key] || FIRST_GUESS[key.split(' ')[0]] || [10, 700];

// --------------------------------------------------------------------------
// The jobs
// --------------------------------------------------------------------------
const scratch = mkdtempSync(path.join(cacheDir(), 'run-'));
process.on('exit', () => rmSync(scratch, { recursive: true, force: true }));

const jobs = [];
const parts = new Map(); // suite -> its parts' results, as they come
for (const name of suites) {
  const text = readFileSync(path.join(TESTS, name), 'utf8');
  const shardCount = Number(/^const SHARD_COUNT = (\d+);/m.exec(text)?.[1]) || 0;
  if (!shardCount) {
    jobs.push({ name, key: name, clock: /^\/\/ all\.mjs: clock\b/m.test(text) });
    continue;
  }
  parts.set(name, { results: [], left: shardCount, ms: 0, cpu: 0, mb: 0 });
  for (let k = 0; k < shardCount; k++) jobs.push({ name, key: `${name} ${k}/${shardCount}`, shard: k, env: { AMBI4_SHARD: `${k}/${shardCount}` } });
}
// page-boot first (a blank page makes every other result meaningless), then
// the clocks, then the longest: a long one left to last runs on alone.
const rank = (job) => (job.name === 'page-boot.mjs' ? 0 : job.clock ? 1 : 2);
jobs.sort((a, b) => rank(a) - rank(b) || costOf(b.key)[0] - costOf(a.key)[0]);

const results = [];
const running = new Set();
const again = [];
const tidy = (out) => out.replaceAll(copy.dir, path.resolve(ROOT));
/** Left for the machine: this much memory is never counted on. */
const RESERVE_MB = 1024;
/** The page suites that hold gigabytes. Beside each other only if they all fit in this. */
const HEAVY = new Set(['page-boot.mjs', 'hostile-structure.mjs', 'blank-slate-sounds.mjs', 'recipe-sheet-page.mjs']);
const HEAVY_MB = 8192;

function report(result) {
  const tail = result.out.trim().split('\n').filter(Boolean).pop() || '(no output)';
  results.push(result);
  const secs = `${(result.ms / 1000).toFixed(1)}s`.padStart(7);
  const cpu = `${result.cpu.toFixed(1)}s cpu`.padStart(11);
  const mem = result.mb ? `${result.mb} MB`.padStart(8) : '';
  console.log(`${result.code === 0 ? 'ok  ' : 'FAIL'} ${result.name.padEnd(24)} ${secs}${cpu}${mem}  ${tail.slice(0, 90)}${result.note || ''}`);
}

/** Parts done: the suite itself adds them up and says what it says. */
async function addUp(name, had) {
  const file = path.join(scratch, `${name}.json`);
  writeFileSync(file, JSON.stringify(had.results));
  const sum = await runChild(path.join(TESTS, name), { cwd: copy.dir, env: { AMBI4_SHARD_RESULTS: file } });
  return { ...sum, name, ms: had.ms + sum.ms, cpu: had.cpu + sum.cpu, mb: Math.max(had.mb, sum.mb), first: had.first, out: tidy(sum.out) };
}

/** A job's final reading. `first` is the one it failed beside others, if it did. */
async function settle(job, result, first) {
  let done = { ...result, name: job.name, first };
  if (job.shard !== undefined) {
    const had = parts.get(job.name);
    had.results[job.shard] = readShard(done);
    had.ms += done.ms;
    had.cpu += done.cpu;
    had.mb = Math.max(had.mb, done.mb);
    had.first ||= first;
    had.left -= 1;
    if (had.left) return;
    done = await addUp(job.name, had);
  }
  if (done.first && done.code === 0) done.note = '  (failed beside others, passes alone)';
  report(done);
}

const runJob = async (job) => {
  const result = await runChild(path.join(TESTS, job.name), { cwd: copy.dir, env: job.env, task: job });
  if (result.code === 0) {
    costs[job.key] = [Math.max(1, Math.round(result.cpu)), result.mb];
    writeFileSync(COSTS, JSON.stringify(costs));
  }
  return { ...result, out: tidy(result.out) };
};

async function start(job) {
  running.add(job);
  if (running.size > 1) for (const one of running) one.crowded = true;
  const result = await runJob(job);
  if (result.code !== 0 && job.crowded && !result.stopped) {
    console.log(`     ${job.key} failed beside others; it runs again alone at the end`);
    again.push([job, result]);
  } else await settle(job, result);
  running.delete(job);
}

/** The next job there is room for now, or null. */
function next() {
  const cpus = fixedJobs || processors();
  if (running.size >= (fixedJobs || workersFor(cpus))) return null;
  // Beside a clock, whole processors only: 1.5 is not room for two.
  const clockOn = [...running].some((job) => job.clock);
  const whole = Math.max(1, Math.floor(cpus));
  // What the running ones are expected to grow by yet is spoken for.
  const owed = [...running].reduce((sum, job) => sum + Math.max(0, costOf(job.key)[1] - (job.mb || 0)), 0);
  const room = freeMb() - owed - RESERVE_MB;
  if (clockOn && running.size >= whole) return null;
  const heavyNow = [...running].filter((job) => HEAVY.has(job.name)).reduce((sum, job) => sum + Math.max(costOf(job.key)[1], job.mb || 0), 0);
  const at = jobs.findIndex((job) => {
    if (heavyNow && HEAVY.has(job.name) && heavyNow + costOf(job.key)[1] > HEAVY_MB) return false;
    if (job.clock && (clockOn || running.size >= whole)) return false;
    return !running.size || costOf(job.key)[1] <= room;
  });
  return at < 0 ? null : jobs.splice(at, 1)[0];
}

console.log(`${suites.length} suites, ${fixedJobs || workersFor(processors())} at once (${processors().toFixed(1)} processors, ${(freeMb() / 1024).toFixed(0)} GB to use), each killed after ${LIMIT_MIN} minutes or at ${LIMIT_MB} MB\n`);
await new Promise((resolve) => {
  const fill = () => {
    for (let job = next(); job; job = next()) start(job).then(fill);
    if (running.size || jobs.length) return;
    clearInterval(timer);
    resolve();
  };
  // Asked again as time passes too: the cap and the free memory both move.
  const timer = setInterval(fill, 5000);
  fill();
});
for (const [job, first] of again) await settle(job, await runJob(job), first);

const failed = results.filter((r) => r.code !== 0);
const strained = results.filter((r) => r.code === 0 && r.first);
const wall = ((Date.now() - started) / 1000).toFixed(1);
const cpuSecs = results.reduce((sum, r) => sum + r.cpu, 0).toFixed(0);
const maxMb = Math.max(0, ...results.map((r) => r.mb || 0));
console.log(`\n${results.length - failed.length}/${suites.length} suites green in ${wall}s (${cpuSecs}s of processor)` + (maxMb ? `, largest peak ${maxMb} MB` : ''));
const lastLines = (r) => `──── ${r.name} ────\n${r.out.trim().split('\n').slice(-25).join('\n')}`;
if (strained.length) {
  console.log(`\nFailed beside others and passed alone, so green, but its waits are tight: ${strained.map((r) => r.name).join(' ')}`);
  for (const r of strained) console.log(`\n${lastLines(r.first)}`);
}
for (const f of failed) console.error(`\n${lastLines(f)}`);
if (partial) console.log(`\n${partial}`);
process.exit(failed.length || results.length !== suites.length ? 1 : 0);
