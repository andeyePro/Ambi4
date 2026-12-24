/**
 * The runner's own gate: node tests/runner-smoke.mjs
 *
 * tests/all.mjs decides what every other suite's result means, so what it must
 * never do is held here, on a small project of made-up suites in a temporary
 * folder: lose a failure, wait for ever on a hang, call a suite green that a
 * second try did not pass, or let part of a run read as the whole. And
 * lib/jsdom.mjs, which answers plain selectors for every page suite, is held
 * to jsdom's own answers.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { affectedBy } from './lib/affected.mjs';
import { build } from './lib/build.mjs';
import { namedInTests, testPackages } from './lib/local-copy.mjs';
import { freeMb, processors, workersFor } from './lib/machine.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');
const work = mkdtempSync(path.join(os.tmpdir(), 'ambi4-runner-'));
process.on('exit', () => rmSync(work, { recursive: true, force: true }));

let passed = 0;
const failures = [];
const test = (name, fn) => {
  try { fn(); passed += 1; console.log(`ok   ${name}`); } catch (err) { failures.push(name); console.log(`FAIL ${name}\n     ${err.message}`); }
};

/** Run all.mjs over these made-up suites. */
let made = 0;
function runAll(suites, args = [], env = {}) {
  const root = path.join(work, `project-${++made}`);
  mkdirSync(path.join(root, 'tests'), { recursive: true });
  mkdirSync(path.join(root, 'src'));
  writeFileSync(path.join(root, 'package-lock.json'), JSON.stringify({ packages: { '': {} } }));
  cpSync(path.join(HERE, 'all.mjs'), path.join(root, 'tests/all.mjs'));
  cpSync(path.join(HERE, 'lib'), path.join(root, 'tests/lib'), { recursive: true });
  for (const [name, text] of Object.entries(suites)) writeFileSync(path.join(root, 'tests', name), text);
  const cache = path.join(work, `cache-${made}`);
  const { status, stdout, stderr } = spawnSync(process.execPath, ['tests/all.mjs', ...args], {
    cwd: root, encoding: 'utf8', env: { ...process.env, AMBI4_TEST_CACHE: cache, ...env },
  });
  return { status, out: stdout + stderr, left: existsSync(cache) ? readdirSync(cache).filter((n) => /^(run|draft)-/.test(n)) : [] };
}
const GREEN = "console.log('3/3 passed');";

test('all green is green, and leaves no copy behind', () => {
  const { status, out, left } = runAll({ 'a-smoke.mjs': GREEN, 'b-smoke.mjs': GREEN }, ['--jobs=2']);
  assert.equal(status, 0, out);
  assert.match(out, /2\/2 suites green/);
  assert.deepEqual(left, []);
});

test('a suite that fails, or crashes, turns the run red and is named', () => {
  const { status, out } = runAll({ 'a-smoke.mjs': GREEN, 'b-smoke.mjs': "console.log('1 wrong'); process.exit(1);", 'c-smoke.mjs': 'null.x;' }, ['--jobs=1']);
  assert.equal(status, 1);
  assert.match(out, /FAIL b-smoke/);
  assert.match(out, /FAIL c-smoke/);
  assert.match(out, /1\/3 suites green/);
});

test('red beside others and red alone is red', () => {
  const { status, out } = runAll({ 'a-smoke.mjs': "setTimeout(() => {}, 1500);", 'b-smoke.mjs': "setTimeout(() => process.exit(1), 600);" }, ['--jobs=2']);
  assert.equal(status, 1, out);
  assert.match(out, /b-smoke\.mjs failed beside others; it runs again alone/);
  assert.match(out, /FAIL b-smoke/);
});

test('red beside others and green alone is green, and said', () => {
  const flag = path.join(work, 'flag');
  const { status, out } = runAll({
    'a-smoke.mjs': "setTimeout(() => {}, 1500);",
    'b-smoke.mjs': `import fs from 'node:fs'; if (!fs.existsSync(${JSON.stringify(flag)})) { fs.writeFileSync(${JSON.stringify(flag)}, ''); setTimeout(() => { console.log('too slow'); process.exit(1); }, 600); }`,
  }, ['--jobs=2']);
  assert.equal(status, 0, out);
  assert.match(out, /Failed beside others and passed alone.*b-smoke/);
  assert.match(out, /too slow/, 'what it said the first time is lost');
});

test('a hang is killed with everything under it, reported, and red', () => {
  const pidFile = path.join(work, 'grandchild');
  const started = Date.now();
  const { status, out } = runAll({
    'a-smoke.mjs': GREEN,
    // As page-boot does: a second process holding the same output open.
    'b-smoke.mjs': `import { spawnSync } from 'node:child_process'; spawnSync(process.execPath, ['-e', "require('fs').writeFileSync(${JSON.stringify(pidFile).replaceAll('"', "'")}, String(process.pid)); setInterval(() => {}, 1000)"], { stdio: 'inherit' });`,
  }, ['--jobs=2'], { AMBI4_SUITE_LIMIT_MIN: '0.1' });
  assert.equal(status, 1, out);
  assert.match(out, /FAIL b-smoke/);
  assert.match(out, /HUNG: still running after 0\.1 minutes, killed/);
  assert.ok(Date.now() - started < 60000, 'the runner itself waited on the hang');
  assert.throws(() => process.kill(Number(readFileSync(pidFile, 'utf8')), 0), 'the hung suite left a process running');
});

test('a suite that grows without end is killed, reported, and not tried again', () => {
  const { status, out } = runAll({
    'a-smoke.mjs': "setTimeout(() => {}, 1500);",
    'b-smoke.mjs': "const held = []; const t = setInterval(() => { held.push(Buffer.alloc(2e7, 1)); if (held.length > 60) process.exit(0); }, 40);",
  }, ['--jobs=2'], { AMBI4_SUITE_LIMIT_MB: '300' });
  assert.equal(status, 1, out);
  assert.match(out, /TOO BIG: holding \d+ MB, more than the 300 MB/);
  assert.doesNotMatch(out, /runs again alone/);
});

test('a second run does not start beside the first', () => {
  const inner = "import { spawnSync } from 'node:child_process'; import path from 'node:path';"
    + "const r = spawnSync(process.execPath, [path.join(process.env.FIRST, 'tests/all.mjs')], { encoding: 'utf8' });"
    + `(await import('node:fs')).writeFileSync(${JSON.stringify(path.join(work, 'said'))}, 'second said ' + r.status + ' ' + r.stderr);`;
  const { out } = runAll({ 'a-smoke.mjs': inner }, ['--jobs=1'], { FIRST: path.join(work, `project-${made + 1}`) });
  assert.match(readFileSync(path.join(work, 'said'), 'utf8'), /second said 2 .*already going/, out);
});

test('memory is counted from the limit of the container, never the host', () => {
  const cgroup = path.join(work, 'cgroup');
  mkdirSync(cgroup);
  const set = (max, current, stat = '') => { writeFileSync(path.join(cgroup, 'memory.max'), max); writeFileSync(path.join(cgroup, 'memory.current'), current); writeFileSync(path.join(cgroup, 'memory.stat'), stat); };
  set(String(12 * 2 ** 30), String(5 * 2 ** 30));
  assert.equal(freeMb(cgroup), 7168);
  set(String(12 * 2 ** 30), String(5 * 2 ** 30), `anon 1\ninactive_file ${2 ** 30}\n`);
  assert.equal(freeMb(cgroup), 8192);
  set('max', String(2 ** 30));
  assert.ok(freeMb(cgroup) <= 8192, 'with no limit it counted the whole machine');
});

test('a clock never runs beside another clock, nor on less than a processor of its own', () => {
  const log = path.join(work, 'log');
  const body = (name) => `import fs from 'node:fs'; fs.appendFileSync(${JSON.stringify(log)}, '+${name}'); setTimeout(() => fs.appendFileSync(${JSON.stringify(log)}, '-${name}'), 700);`;
  const { status, out } = runAll({
    'a-smoke.mjs': body('a'), 'm-smoke.mjs': `// all.mjs: clock (test)\n${body('M')}`, 'n-smoke.mjs': `// all.mjs: clock (test)\n${body('N')}`,
  }, ['--jobs=3']);
  assert.equal(status, 0, out);
  assert.doesNotMatch(readFileSync(log, 'utf8'), /\+M(?!.*-M.*\+N)|\+N(?!.*-N).*\+M/, readFileSync(log, 'utf8'));
});

const SHARDED = (body) => `import { collectShards, shard, shardResult } from './lib/shards.mjs';
const SHARD_COUNT = 3;
if (!shard) {
  const parts = await collectShards(import.meta.url, SHARD_COUNT);
  console.log(JSON.stringify(parts));
  process.exit(parts.some((p) => p.died || p.failures.length) ? 1 : 0);
}
${body}`;
test('a suite of parts: every part runs once, and one that fails or dies is red', () => {
  const good = SHARDED("shardResult({ failures: [], k: shard.index });");
  const fine = runAll({ 'a-smoke.mjs': good }, ['--jobs=2']);
  assert.equal(fine.status, 0, fine.out);
  assert.match(fine.out, /"k":0.*"k":1.*"k":2/);
  const bad = runAll({ 'a-smoke.mjs': SHARDED("const failures = shard.index === 1 ? ['broken'] : []; shardResult({ failures }); process.exit(failures.length);") }, ['--jobs=2']);
  assert.equal(bad.status, 1, bad.out);
  assert.match(bad.out, /broken/);
  const dead = runAll({ 'a-smoke.mjs': SHARDED("if (shard.index === 2) process.kill(process.pid, 'SIGKILL'); shardResult({ failures: [] });") }, ['--jobs=1']);
  assert.equal(dead.status, 1, dead.out);
  assert.match(dead.out, /"died":"\(exit null, SIGKILL\)/);
});

test('naming suites says PARTIAL, first and last; a name that is not one stops the run', () => {
  const some = runAll({ 'a-smoke.mjs': GREEN, 'b-smoke.mjs': GREEN }, ['a-smoke']);
  assert.equal(some.status, 0, some.out);
  assert.equal(some.out.match(/PARTIAL RUN: 1 of 2 suites/g)?.length, 2, some.out);
  assert.equal(runAll({ 'a-smoke.mjs': GREEN }, ['no-such']).status, 2);
  assert.equal(runAll({ 'a-smoke.mjs': GREEN }, ['--chnaged']).status, 2);
});

test('the processor cap is read, not the core count', () => {
  const cores = processors('max 100000');
  assert.ok(cores >= 1);
  assert.equal(processors('80000 100000'), 0.8);
  assert.equal(processors('99999900000 100000'), cores);
  assert.deepEqual([0.4, 0.8, 1.2, 1.5, 3].map(workersFor), [1, 1, 1, 2, 3]);
});

test('--changed: each kind of file reaches the suites that read it', () => {
  const all = readdirSync(HERE).filter((n) => n !== 'runner-smoke.mjs' && /(-smoke|-page|-contract|-boot|-sounds|-structure|doc-drift)\.mjs$/.test(n));
  const reach = (...files) => affectedBy(ROOT, all, files);
  assert.equal(reach('tests/lib/machine.mjs').size, all.length);
  assert.equal(reach('package-lock.json').size, all.length);
  assert.deepEqual([...reach('tests/polish-smoke.mjs').keys()], ['polish-smoke.mjs']);
  const page = reach('src/pages/index.astro');
  for (const name of ['page-boot.mjs', 'recipe-sheet-page.mjs', 'hostile-structure.mjs', 'doc-drift.mjs']) assert.ok(page.has(name), `${name} missed the page`);
  assert.ok(!page.has('polish-smoke.mjs'), 'the page reaches a suite of the engine alone');
  const genre = reach('src/data/genres/synthwave.json');
  for (const name of ['genre-smoke.mjs', 'bass-range-smoke.mjs', 'page-boot.mjs', 'added-mode-dim-smoke.mjs']) assert.ok(genre.has(name), `${name} missed a genre`);
  const engine = reach('src/scripts/ambient-engine.js');
  for (const name of ['polish-smoke.mjs', 'engine-smoke.mjs', 'page-boot.mjs']) assert.ok(engine.has(name), `${name} missed the engine`);
  // The page's parts: built in, and read as source by name of their folder.
  const part = reach('src/scripts/page/track-editor.js');
  for (const name of ['page-boot.mjs', 'recipe-sheet-page.mjs', 'page-parts-page.mjs', 'tiny-dial-page.mjs', 'tutorial-smoke.mjs', 'doc-drift.mjs', 'registry-contract.mjs']) assert.ok(part.has(name), `${name} missed a part of the page`);
  assert.ok(!part.has('stop-tail-smoke.mjs'), 'a part of the page reaches a suite of the engine alone');
  assert.ok(reach('README.md').has('doc-drift.mjs'));
  assert.ok(reach('docs/TESTING.md').has('doc-drift.mjs'));
  // Through an import of an import: the engine's own voices.
  assert.ok(reach('src/scripts/engine-voices.js').has('polish-smoke.mjs'));
  // Through a path that starts with a variable.
  assert.ok(reach('src/scripts/pluck-kernel.js').has('genre-fidelity-smoke.mjs'));
});

test('--build builds once per source, and a failed build stops the run', () => {
  const root = path.join(work, 'built');
  mkdirSync(path.join(root, 'src'), { recursive: true });
  // Its `build` copies the source and counts itself.
  const counted = () => (existsSync(path.join(root, 'count')) ? readFileSync(path.join(root, 'count'), 'utf8').length : 0);
  const script = (extra = '') => writeFileSync(path.join(root, 'package.json'), JSON.stringify({ scripts: {
    build: `node -e "const f=require('fs');f.appendFileSync('count','1');f.rmSync('dist',{recursive:true,force:true});f.cpSync('src','dist',{recursive:true});${extra}"`,
  } }));
  process.env.AMBI4_TEST_CACHE = path.join(work, 'cache-build');
  const page = (text) => writeFileSync(path.join(root, 'src/index.html'), text);
  const built = () => readFileSync(path.join(root, 'dist/index.html'), 'utf8');
  script();
  page('one');
  assert.equal(build(root), 'built');
  page('two');
  assert.equal(build(root), 'built');
  assert.equal(built(), 'two');
  page('one');
  assert.equal(build(root), 'kept');
  assert.equal(built(), 'one', 'the wrong build came back');
  assert.equal(counted(), 2);
  script('process.exit(1)');
  assert.throws(() => build(root), /npm run build failed/);
  assert.throws(() => build(root), /npm run build failed/, 'a failed build was kept');
  delete process.env.AMBI4_TEST_CACHE;
});

test('the copy takes every package the tests need', () => {
  const lock = { packages: {
    '': {}, 'node_modules/a': { dependencies: { b: '1', c: '1' } },
    'node_modules/a/node_modules/b': { dependencies: { d: '1' } }, 'node_modules/b': {}, 'node_modules/c': {}, 'node_modules/d': {}, 'node_modules/z': {},
  } };
  assert.deepEqual(testPackages(lock, ['a', 'node:fs']), ['node_modules/a', 'node_modules/a/node_modules/b', 'node_modules/c', 'node_modules/d']);
  const ours = testPackages(JSON.parse(readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8')), namedInTests(ROOT));
  for (const name of ['jsdom', 'parse5', '@babel/parser']) assert.ok(ours.includes(`node_modules/${name}`), `${name} is not taken`);
});

test('lib/jsdom.mjs answers as jsdom does, and passes on what it should', () => {
  // In a process of its own: the check is switched on before jsdom is wrapped.
  const { status, stdout, stderr } = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import { JSDOM } from ${JSON.stringify(new URL('./lib/jsdom.mjs', import.meta.url).href)};
    const doc = new JSDOM('<!doctype html><div id=a class="x y"><p class=x>1<b data-k="v 1" type=TEXT>2</b></p><p id=dup>3</p></div>'
      + '<div id=dup hidden><p><i id=in class="x-y">4</i></p></div><svg><linearGradient id=g></linearGradient></svg>').window.document;
    const plain = ['p', '*', '#a', '#a p', '#a > p', '.x', '.x.y', 'p.x b', '#dup', '#dup p', '#dup > p > i', '[hidden]', '[data-k="v 1"]', '[data-k~=v]',
      '[data-k^="v"]', 'div:not(.x)', 'p:not(.x, #dup)', '#a, i', 'i, #a, p', '#none p', '#in', '#a #in', 'div #in', '.x-y', '.x-', 'b[type="number"]', 'body > #a'];
    const passOn = ['b[type="text"]', 'p:first-child', 'p + p', 'linearGradient', 'P', '#a:has(p)', 'p:not(p b)', ':scope > *'];
    const inner = doc.getElementById('a');
    const loose = doc.createElement('div'); loose.innerHTML = '<p id=in class=x><b></b></p>';
    for (const s of [...plain, ...passOn, ':scope > p', ':scope p b']) for (const root of [doc, inner, loose, doc.getElementById('in')]) {
      root.querySelectorAll(s); root.querySelector(s); root.matches?.(s); root.closest?.(s);
    }
    if (inner.querySelector('div #in') !== null) { console.log('an element from outside the one asked'); process.exit(4); }
    for (const s of ['', 'p >', '> p', '#1', 'p:nope(']) {
      let threw = false; try { doc.querySelectorAll(s); } catch { threw = true; }
      if (!threw) { console.log('accepted ' + JSON.stringify(s)); process.exit(3); }
    }
  `], { encoding: 'utf8', env: { ...process.env, AMBI4_SELECT_CHECK: '1' } });
  assert.equal(status, 0, stdout + stderr);
  const [, quick] = /selectors: (\d+) quick/.exec(stderr) || [];
  assert.ok(Number(quick) > 300, `only ${quick} selectors were answered here: ${stderr}`);
});

console.log(`${passed}/${passed + failures.length} passed`);
process.exit(failures.length ? 1 : 0);
