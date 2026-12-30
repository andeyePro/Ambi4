/**
 * The project, copied to this machine's own disk, for the length of a run.
 *
 * In a container the checkout is a folder shared from the host, where every
 * file opened is a round trip. Loading jsdom (1,900 small files) took three
 * minutes there on a busy machine and two seconds from a local disk, and
 * thirty-odd test processes load it. A copy also holds still: an edit or a
 * rebuild half way through a run cannot fail a suite, or pass one.
 *
 * node_modules is copied once per lockfile, only what the tests need, and
 * kept; everything else is copied fresh each run and removed at the end.
 */
import {
  cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';

const SKIP = new Set(['node_modules', '.git', '.astro', '.claude', '.vibe', '.vibe-signals', '.vss', '.wrangler', 'docs-private']);

/** Where the copies, and what each suite cost last time, are kept. */
export const cacheDir = () => {
  const dir = process.env.AMBI4_TEST_CACHE || path.join(os.tmpdir(), `ambi4-tests-${os.userInfo().username}`);
  mkdirSync(dir, { recursive: true });
  return dir;
};

/** Every package the files in tests/ ask for by name (astro brings one of them, not package.json). */
export function namedInTests(root) {
  const names = new Set();
  for (const entry of readdirSync(path.join(root, 'tests'), { recursive: true })) {
    if (!entry.endsWith('.mjs')) continue;
    const text = readFileSync(path.join(root, 'tests', entry), 'utf8');
    for (const [, name] of text.matchAll(/(?:from |import\(|require\(|resolve\()'((?:@[\w.-]+\/)?[a-z][\w.-]*)(?:\/[^']*)?'/g)) names.add(name);
  }
  return names;
}

/**
 * One full run at a time on this machine, whichever checkout it starts from:
 * two would each count the same memory as theirs. Returns the pid of the run in
 * the way, or 0 having taken the place, which is given up when this one exits.
 */
export function takeTurn() {
  const file = path.join(cacheDir(), 'running.pid');
  for (let i = 0; i < 2; i++) {
    try {
      writeFileSync(file, String(process.pid), { flag: 'wx' });
      process.on('exit', () => rmSync(file, { force: true }));
      return 0;
    } catch (err) { if (err.code !== 'EEXIST') throw err; }
    const pid = Number(readFileSync(file, 'utf8'));
    let alive = false;
    try { process.kill(pid, 0); alive = pid > 0; } catch {}
    // Numbers are used again: only a runner is in the way.
    if (alive && existsSync(`/proc/${pid}/cmdline`)) alive = readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes('all.mjs');
    if (alive) return pid;
    rmSync(file, { force: true });
  }
  return -1;
}

/** The lockfile's keys for these packages and all they depend on. */
export function testPackages(lock, names) {
  const all = lock.packages;
  const wanted = new Set();
  // Node's own rule: inside the package that asks, then in each one around it.
  const resolve = (from, name) => {
    for (let at = from; at; at = at.slice(0, Math.max(0, at.lastIndexOf('/node_modules/')))) {
      if (all[`${at}/node_modules/${name}`]) return `${at}/node_modules/${name}`;
    }
    return all[`node_modules/${name}`] ? `node_modules/${name}` : null;
  };
  const visit = (from, name) => {
    const key = resolve(from, name);
    if (!key || wanted.has(key)) return;
    wanted.add(key);
    for (const dep of Object.keys({ ...all[key].dependencies, ...all[key].optionalDependencies, ...all[key].peerDependencies })) visit(key, dep);
  };
  for (const name of names) visit('', name);
  return [...wanted].sort();
}

function localPackages(root) {
  const lock = JSON.parse(readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
  // A nested package travels inside its parent's folder.
  const keys = testPackages(lock, namedInTests(root)).filter((key, _, list) => !list.some((other) => key !== other && key.startsWith(`${other}/`)));
  const stamp = createHash('sha256').update(keys.map((key) => `${key}@${lock.packages[key].version}`).join('\n')).digest('hex').slice(0, 16);
  const home = path.join(cacheDir(), `packages-${stamp}`);
  if (!existsSync(home)) {
    // Built under a name of its own and moved into place whole, so two runs
    // starting together never see half a copy.
    const draft = mkdtempSync(path.join(cacheDir(), 'draft-'));
    for (const key of keys) {
      const from = path.join(root, key);
      if (existsSync(from)) cpSync(from, path.join(draft, key), { recursive: true });
    }
    try { renameSync(draft, home); } catch { rmSync(draft, { recursive: true, force: true }); }
  }
  return path.join(home, 'node_modules');
}

/** Copy `root`. Returns { dir, remove() }. */
export function localCopy(root) {
  const packages = localPackages(root);
  // A run that was itself killed left its copy behind.
  for (const name of readdirSync(cacheDir())) {
    const old = path.join(cacheDir(), name);
    if (/^(run|draft)-/.test(name) && Date.now() - statSync(old).mtimeMs > 86400000) rmSync(old, { recursive: true, force: true });
  }
  const dir = mkdtempSync(path.join(cacheDir(), 'run-'));
  for (const name of readdirSync(root)) {
    if (!SKIP.has(name)) cpSync(path.join(root, name), path.join(dir, name), { recursive: true, preserveTimestamps: true });
  }
  symlinkSync(packages, path.join(dir, 'node_modules'));
  return { dir, remove: () => rmSync(dir, { recursive: true, force: true }) };
}
