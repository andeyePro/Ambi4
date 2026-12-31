/**
 * Taking a preset down — run with: node tests/takedown-smoke.mjs
 *
 * scripts/takedown.mjs itself, run in a throwaway git repository on the real
 * data files with one submitted preset published among them:
 *   - only the reference, or --without-reference, removes anything, and a name
 *     that could mean two presets is refused;
 *   - afterwards the preset is in none of the lists, its address is recorded
 *     with the day and nothing else, the other presets are byte for byte as
 *     they were, and one commit holds exactly that;
 *   - a build that fails, or still holds the preset, puts everything back;
 *   - the list a build ships never holds a removed preset, even if someone
 *     puts it back in the data or it is in the fallback module.
 *
 * `npm run build` is stood in for (the test run's packages do not include
 * Astro) by a script that calls the real resolveFactoryPresets(). The real
 * build is checked by the same leftInBuild() at every real take-down.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findPreset, submissionOf } from '../scripts/takedown.mjs';
import { newReference } from '../src/scripts/page/submit-preset.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = ['src/data/factory-presets.json', 'src/data/removed-presets.json', 'src/data/link-bases-0318.json', 'tests/audio-reference-baseline.json'];
const [PRESETS, REMOVED, BASES, BASELINE] = DATA;
const dir = mkdtempSync(path.join(os.tmpdir(), 'ambi4-takedown-'));
process.on('exit', () => rmSync(dir, { recursive: true, force: true }));

for (const file of [...DATA, 'src/data/factory-presets-fallback.js', 'scripts/takedown.mjs']) {
  mkdirSync(path.join(dir, path.dirname(file)), { recursive: true });
  cpSync(path.join(ROOT, file), path.join(dir, file));
}
const read = (file) => readFileSync(path.join(dir, file), 'utf8');
const json = (file) => JSON.parse(read(file));
const write = (file, text) => writeFileSync(path.join(dir, file), text);

// The stand-in for `npm run build`.
mkdirSync(path.join(dir, 'bin'));
write('package.json', '{"type":"module"}\n');
write('.gitignore', 'dist\nbin\n');
write('bin/build.mjs', `
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
if (process.env.BUILD === 'fails') { console.error('no such luck'); process.exit(1); }
const source = readFileSync('src/data/factory-presets-fallback.js', 'utf8')
  .replace(/import\\.meta\\.glob\\('\\.\\/([\\w-]+\\.json)', \\{ eager: true(, import: 'default')? \\}\\)/g,
    (_, file, bare) => { const data = readFileSync('src/data/' + file, 'utf8'); return '({ x: ' + (bare ? data : '{ default: ' + data + ' }') + ' })'; });
const { removedPresets, resolveFactoryPresets } = await import('data:text/javascript,' + encodeURIComponent(source));
rmSync('dist', { recursive: true, force: true });
mkdirSync('dist');
const page = (slug, html) => { mkdirSync('dist/' + slug); writeFileSync('dist/' + slug + '/index.html', html); };
const list = resolveFactoryPresets();
for (const p of list) page(p.slug, p.oneLiner);
for (const p of removedPresets()) page(p.slug, "removed at its maker's request");
writeFileSync('dist/index.html', '<script id="factory-presets-data" type="application/json">' + JSON.stringify(list) + '</script>');
if (process.env.BUILD === 'leaks') writeFileSync('dist/old.js', 'A tune nobody else would describe like this.');
`);
write('bin/npm', `#!/bin/sh\nexec "${process.execPath}" bin/build.mjs\n`);
chmodSync(path.join(dir, 'bin/npm'), 0o755);

const env = { ...process.env, PATH: `${path.join(dir, 'bin')}:${process.env.PATH}`, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' };
const git = (...args) => {
  const { status, stdout, stderr } = spawnSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test', ...args], { cwd: dir, env, encoding: 'utf8' });
  assert.equal(status, 0, stderr);
  return stdout;
};
const takedown = (args, more = {}) => {
  const { status, stdout, stderr } = spawnSync(process.execPath, ['scripts/takedown.mjs', ...args], { cwd: dir, env: { ...env, ...more }, encoding: 'utf8' });
  return { ok: status === 0, said: stdout + stderr };
};
const commits = () => git('log', '--format=%s').trim().split('\n').length;
let checks = 0;
const check = (ok, what, detail = '') => { assert.ok(ok, `${what}${detail && `\n${detail}`}`); checks += 1; };

// ---- publish one submitted preset, and another of the same name --------------
const reference = newReference();
check(/^([0-9A-HJKMNP-TV-Z]{4}-){3}[0-9A-HJKMNP-TV-Z]{4}$/.test(reference), 'a reference is four groups of four plain characters', reference);
const before = read(PRESETS);
const ours = json(PRESETS);
const entry = (slug, name) => `  {\n    "slug": "${slug}",\n    "name": "${name}",\n    "oneLiner": "A tune nobody else would describe like this.",\n    "rationale": "",\n    "params": {\n      "bpm": 61\n    }\n  }`;
write(PRESETS, `${before.trimEnd().slice(0, -2)},\n${entry('quiet-copper-lake', 'Copper Lake')},\n${entry('second-copper-lake', 'copper lake')}\n]\n`);
const bases = json(BASES); bases.presets['quiet-copper-lake'] = { bpm: 60 }; write(BASES, `${JSON.stringify(bases)}\n`);
const baseline = json(BASELINE); baseline.configs['preset:quiet-copper-lake'] = { bars: [] }; write(BASELINE, `${JSON.stringify(baseline, null, 2)}\n`);
git('init', '-q');
git('config', 'user.name', 'Test'); git('config', 'user.email', 'test');

check(!takedown(['--stamp', 'quiet-copper-lake', 'ABCD']).ok, 'a broken reference is not stamped');
check(takedown(['--stamp', 'quiet-copper-lake', reference]).ok, 'a published preset is tied to its submission');
check(json(PRESETS).find((p) => p.slug === 'quiet-copper-lake').submission === submissionOf(reference), 'the list holds the hash of the reference');
check(!read(PRESETS).includes(reference), 'and never the reference itself');
check(!takedown(['--stamp', 'second-copper-lake', reference]).ok, 'one reference is not put on two presets');
git('add', '-A'); git('commit', '-qm', 'published');
const published = Object.fromEntries(DATA.map((file) => [file, read(file)]));
const untouched = (what) => { check(DATA.every((file) => read(file) === published[file]) && commits() === 1, `${what}: nothing changed`); };

// ---- what it refuses ---------------------------------------------------------
for (const [args, why, what] of [
  [[], /one reference/, 'no preset named'],
  [[newReference()], /No published preset/, 'a reference nobody was given'],
  [['Copper Lake', '--without-reference'], /any of 2 presets.*\/quiet-copper-lake, \/second-copper-lake/, 'a name two presets share'],
  [['Copper', '--without-reference'], /No published preset.*Close: /, 'part of a name'],
  [['quiet-copper-lake'], /Ask for the reference/, 'a submitted preset by name alone'],
  [[ours[0].name], /one of our own/, 'one of our own by name alone'],
  [[reference, '--force'], /No such option/, 'an option it does not have'],
]) {
  const { ok, said } = takedown(args);
  check(!ok && why.test(said), `refuses ${what}`, said);
  untouched(what);
}
const asked = takedown([reference.toLowerCase().replaceAll('-', ' '), '--check']);
check(asked.ok && /Copper Lake \(\/quiet-copper-lake\)/.test(asked.said), '--check names the preset, however the reference is typed', asked.said);
untouched('--check');
check(findPreset(json(PRESETS), [], 'https://ambi4.work/second-copper-lake/', true).slug === 'second-copper-lake', 'an address picks between two of one name');

// ---- a build that goes wrong ---------------------------------------------------
for (const [BUILD, why] of [['fails', /build failed[\s\S]*no such luck/], ['leaks', /old\.js still holds its words/]]) {
  const { ok, said } = takedown([reference], { BUILD });
  check(!ok && why.test(said), `a build that ${BUILD} is reported`, said);
  untouched(`a build that ${BUILD}`);
}
write(PRESETS, `${read(PRESETS)}\n`);
check(/not committed/.test(takedown([reference]).said), 'uncommitted work in the same files is not swept into the commit');
write(PRESETS, published[PRESETS]);

// ---- the take-down --------------------------------------------------------------
// The other preset shares its words, so it goes first, by address: the other way in.
const second = takedown(['/second-copper-lake', '--without-reference']);
check(!second.ok && /still holds its words/.test(second.said), 'words another preset still shows are not called gone', second.said);
write(PRESETS, read(PRESETS).replace(/("name": "copper lake",\n {4}"oneLiner": )"[^"]*"/, '$1"Its own words, and nobody else\'s."'));
git('commit', '-qam', 'reworded');
const other = json(PRESETS).find((p) => p.slug === 'second-copper-lake');
const done = takedown([reference]);
check(done.ok, 'the reference takes the preset down', done.said);
check(json(PRESETS).length === ours.length + 1 && !read(PRESETS).includes('quiet-copper-lake'), 'it is out of the list');
check(read(PRESETS).startsWith(before.trimEnd().slice(0, -2)), 'every other preset is byte for byte as it was');
assert.deepEqual(json(PRESETS).at(-1), other);
check(!json(BASES).presets['quiet-copper-lake'] && !json(BASELINE).configs['preset:quiet-copper-lake'], 'and out of the old-link and audio tables');
assert.deepEqual(json(REMOVED).at(-1), { slug: 'quiet-copper-lake', removed: new Date().toISOString().slice(0, 10) });
check(!/copper lake/i.test(read(REMOVED)), 'the record is the address and the day, with no name');
check(commits() === 3 && git('status', '--porcelain') === '', 'one commit holds it, and nothing is left over');
check(git('log', '-1', '--format=%s').trim() === "Take down /quiet-copper-lake at its maker's request", 'the commit names the address only');
check(/already taken down/.test(takedown(['quiet-copper-lake']).said), 'asking again says it is already gone');

// ---- nothing brings it back ------------------------------------------------------
write(PRESETS, published[PRESETS]);
write(REMOVED, JSON.stringify([...json(REMOVED), { slug: 'night-shift', removed: '2026-12-31' }]));
const shipped = () => {
  assert.equal(spawnSync('npm', ['run', 'build'], { cwd: dir, env }).status, 0);
  return [JSON.parse(/json">([\s\S]*)<\/script>/.exec(read('dist/index.html'))[1]), read('dist/night-shift/index.html')];
};
let [list, address] = shipped();
check(!list.some((p) => ['quiet-copper-lake', 'night-shift'].includes(p.slug)) && list.length === ours.length, 'a removed preset put back in the data is not shipped');
write(PRESETS, '[]');
[list, address] = shipped();
check(list.length > 1 && !list.some((p) => p.slug === 'night-shift') && /removed at its maker/.test(address), 'nor one the fallback module holds');

console.log(`takedown-smoke ok: ${checks} checks`);
