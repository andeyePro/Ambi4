/**
 * `npm run build`, unless this exact source has been built before.
 *
 * The key is everything a build reads: the files, node's version, the day (the
 * page prints it) and the deploy's own variables. The last few results are kept
 * beside the runner's other caches, so a second checkout of the same source, or
 * a run that changed only tests, has its dist/ in the time a copy takes.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, utimesSync } from 'node:fs';
import path from 'node:path';
import { cacheDir } from './local-copy.mjs';

const FILES = ['astro.config.mjs', 'package.json', 'package-lock.json', 'tsconfig.json'];
const FOLDERS = ['src', 'public'];
const VARIABLES = ['CF_PAGES_COMMIT_SHA', 'WORKERS_CI_COMMIT_SHA', 'PUBLIC_AMBI4_ENV'];
const KEEP = 6;

export function buildKey(root) {
  const hash = createHash('sha256');
  const add = (...parts) => { for (const part of parts) { hash.update(part); hash.update('\0'); } };
  add(process.version, new Date().toISOString().slice(0, 10), ...VARIABLES.map((name) => process.env[name] ?? ''));
  const files = FOLDERS.flatMap((folder) => (existsSync(path.join(root, folder))
    ? readdirSync(path.join(root, folder), { recursive: true }).map((name) => path.join(folder, name)) : []));
  for (const rel of [...FILES, ...files].sort()) {
    const file = path.join(root, rel);
    if (existsSync(file) && statSync(file).isFile()) add(rel, readFileSync(file));
  }
  return hash.digest('hex').slice(0, 20);
}

/** Leaves dist/ built from what is in `root` now. Returns 'built' or 'kept'; throws if the build fails. */
export function build(root) {
  const key = buildKey(root);
  const kept = path.join(cacheDir(), `dist-${key}`);
  const dist = path.join(root, 'dist');
  if (existsSync(kept)) {
    rmSync(dist, { recursive: true, force: true });
    cpSync(kept, dist, { recursive: true });
    utimesSync(kept, new Date(), new Date());
    return 'kept';
  }
  const { status, stdout, stderr } = spawnSync('npm', ['run', 'build'], { cwd: root, encoding: 'utf8', maxBuffer: 2 ** 26 });
  if (status !== 0) throw new Error(`npm run build failed\n${stdout}${stderr}`);
  // An edit made while it ran belongs to no key: use the result, keep nothing.
  if (buildKey(root) !== key) return 'built';
  const draft = mkdtempSync(path.join(cacheDir(), 'draft-'));
  cpSync(dist, draft, { recursive: true });
  try { renameSync(draft, kept); } catch { rmSync(draft, { recursive: true, force: true }); }
  const old = readdirSync(cacheDir()).filter((name) => name.startsWith('dist-'))
    .sort((a, b) => statSync(path.join(cacheDir(), b)).mtimeMs - statSync(path.join(cacheDir(), a)).mtimeMs).slice(KEEP);
  for (const name of old) rmSync(path.join(cacheDir(), name), { recursive: true, force: true });
  return 'built';
}
