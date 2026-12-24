/**
 * Which suites a change could reach, for `node tests/all.mjs --changed`.
 *
 * It reads each suite, everything it imports, and everything those name in
 * passing, and errs towards running: a file named anywhere in that text (a
 * comment will do) counts, a folder name stands for all it holds, and a suite
 * that builds a path at run time out of parts is always run. It is still a
 * guess about files. It cannot know that a page change breaks a rule some
 * unrelated suite holds, so it never stands in for the full run.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

/** What `npm run build` reads: a change here reaches every suite that opens dist/. */
const BUILT_FROM = /^(src\/|public\/|astro\.config\.mjs$|package(-lock)?\.json$|tsconfig\.json$)/;
/** A change here can reach any suite at all. */
const REACHES_ALL = /^(tests\/all\.mjs|tests\/lib\/|package(-lock)?\.json|\.node-version|\.nvmrc)/;
/** Folder names too common to stand for what is in them, unless named with the folder around them. */
const COMMON = new Set(['src', 'scripts', 'tests', 'data', 'pages', 'fixtures', 'page']);

/** Files differing from where this branch left `ref`, uncommitted and new ones too. */
export function changedFiles(root, ref) {
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
  const base = execFileSync('git', ['merge-base', ref, 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
  return [...new Set([
    ...git('diff', '--name-only', '--no-renames', '-z', base),
    ...git('ls-files', '--others', '--exclude-standard', '-z'),
  ])].sort();
}

/** A suite's own text and that of every project file it names, followed all the way. */
export function textBehind(root, entry, read = new Map()) {
  const seen = new Map();
  /** One file's text and the project files it names; `read` spans the suites, which share most of them. */
  const open = (rel) => {
    if (read.has(rel)) return read.get(rel);
    const text = readFileSync(path.join(root, rel), 'utf8');
    const names = new Set();
    read.set(rel, { text, names });
    if (!/\.(mjs|js)$/.test(rel)) return read.get(rel);
    // A path may start with a hole: `${ROOT}src/scripts/ambient-engine.js`.
    for (const [, name] of text.matchAll(/(?:['"`]|\})([\w./@-]+\.(?:mjs|js|json))(?:\?[^'"`]*)?['"`]/g)) {
      for (const at of [path.join(path.dirname(rel), name), name, path.join('src/scripts', name)]) {
        const file = path.normalize(at);
        if (!file.startsWith('..') && !file.startsWith('/') && existsSync(path.join(root, file)) && statSync(path.join(root, file)).isFile()) names.add(file);
      }
    }
    return read.get(rel);
  };
  const visit = (rel) => {
    if (seen.has(rel)) return;
    const { text, names } = open(rel);
    seen.set(rel, text);
    names.forEach(visit);
  };
  visit(entry);
  return seen;
}

/** Of `suites` (names in tests/), those that `files` could reach, and why each. */
export function affectedBy(root, suites, files) {
  const out = new Map();
  const read = new Map();
  for (const suite of suites) {
    const behind = textBehind(root, `tests/${suite}`, read);
    // Only what the TESTS say about paths: the app's own code opens no files.
    const said = [...behind].filter(([rel]) => rel.startsWith('tests/') && rel.endsWith('.mjs')).map(([, text]) => text).join('\n');
    const word = (name) => said.includes(name) && new RegExp(`(^|[^\\w-])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\w-])`).test(said);
    const anyPath = /\.\.\/(src\/data\/|src\/)?\$\{/.test(said);
    const why = files.find((file) => behind.has(file)
      || REACHES_ALL.test(file)
      || (BUILT_FROM.test(file) && word('dist'))
      || (anyPath && !file.startsWith('tests/'))
      || word(path.basename(file))
      || path.dirname(file).split('/').some((dir, i, all) => dir !== '.' && word(COMMON.has(dir) && i > 1 ? `${all[i - 1]}/${dir}` : COMMON.has(dir) ? '\0' : dir)));
    if (why) out.set(suite, why);
  }
  return out;
}
