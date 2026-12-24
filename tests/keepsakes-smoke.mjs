/**
 * The merge under two tabs and the everything file — run with:
 *   node tests/keepsakes-smoke.mjs
 */
import assert from 'node:assert/strict';
import { buildCopy, byId, byName, canonical, freeName, marks, mergeKept, readCopy, shapeOf } from '../src/scripts/keepsakes.js';

const P = (name, n) => ({ name, params: { n } });
const kind = byName(60);
const names = (r) => r.list.map((e) => `${e.name}:${e.params.n}`).join(' ');
const merge = (base, mine, theirs) => mergeKept(shapeOf(base, kind), mine, theirs, kind);

const A = P('A', 1);
assert.equal(names(merge([A], [A, P('B', 2)], [A, P('C', 3)])), 'A:1 B:2 C:3', 'each tab added one');
assert.equal(names(merge([A, P('B', 2)], [A, P('B', 2)], [A])), 'A:1', 'deleted there');
assert.equal(names(merge([A, P('B', 2)], [A], [A, P('B', 2)])), 'A:1', 'deleted here');
assert.equal(names(merge([A, P('B', 2)], [A], [A, P('B', 9)])), 'A:1 B:9', 'deleted here, changed there since: kept');
assert.equal(names(merge([A, P('B', 2)], [A, P('B', 5)], [A])), 'A:1 B:5', 'changed here, deleted there: kept');
assert.equal(names(merge([A], [A], [P('A', 7)])), 'A:7', 'changed there');
assert.equal(names(merge([A], [P('A', 5)], [P('A', 7)])), 'A:5 A 2:7', 'changed in both: both kept');
assert.equal(names(merge([], [P('N', 1)], [P('N', 2)])), 'N:1 N 2:2', 'one new name in both: both kept');
{
  const once = merge([], [P('N', 1)], [P('N', 2)]).list;
  const twice = merge([], once, [P('N', 2)]);
  assert.equal(twice.mineMoved, false, 'the same file opened twice adds nothing the second time');
}
{
  const r = merge([A], [A], [A]);
  assert.ok(!r.mineMoved && !r.theirsMoved, 'nothing changed, nothing to write');
}
// Key order is not a difference.
assert.equal(canonical({ b: 1, a: { d: 1, c: 2 } }), canonical({ a: { c: 2, d: 1 }, b: 1 }));
// Names that are also object keys, and odd ones.
for (const name of ['__proto__', 'constructor', 'toString', '🎹 été', '  spaced ', '<b>&"', 'a\u202Eb']) {
  const r = merge([], [], [P(name, 1)]);
  assert.equal(r.list[0]?.name, name);
  const back = readCopy(buildCopy({ presets: [P(name, 1)] }));
  assert.equal(back.parts.presets[0].name, name);
}
assert.equal(freeName('Calm', () => false), 'Calm');
const taken = (...list) => (n) => list.includes(n);
assert.equal(freeName('Calm', taken('Calm', 'Calm 2')), 'Calm 3');
assert.equal(freeName('Calm 2', taken('Calm', 'Calm 2')), 'Calm 3');
assert.equal(freeName('Set 2024', taken('Set 2024')), 'Set 2024 2', 'a number that is part of the name stays');
assert.ok(freeName('x'.repeat(60), taken('x'.repeat(60)), 60).length <= 60);

const voice = byId('id', 'v-');
{
  const r = mergeKept(new Map(), [{ id: 'v-a', name: 'Pad', patch: { q: 1 } }], [{ id: 'v-a', name: 'Pad', patch: { q: 2 } }], voice);
  assert.equal(r.list.length, 2);
  assert.ok(/^v-[a-z0-9]{1,30}$/.test(r.list[1].id) && r.list[1].id !== 'v-a');
  assert.equal(r.list[1].name, 'Pad 2');
}
assert.deepEqual(mergeKept(shapeOf(['a'], marks), ['a', 'b'], ['a', 'c'], marks).list, ['a', 'b', 'c']);
assert.deepEqual(mergeKept(shapeOf(['a'], marks), ['b'], ['a'], marks).list, ['b']);

const file = buildCopy({ presets: [A] }, { version: '1' });
assert.ok(readCopy(file.slice(0, -9)).error.includes('cut short'));
assert.ok(readCopy('hello').error.includes('not saved by Ambi4'));
assert.ok(readCopy('{"a":1}').error.includes('not saved by Ambi4'));
assert.ok(readCopy('null').error);
assert.equal(readCopy(`\uFEFF${file}`).parts.presets.length, 1);
assert.equal(readCopy(JSON.stringify(P('One', 1), null, 2)).parts.presets[0].name, 'One', "Copy JSON's text opens too");
assert.equal(readCopy(file.replace('"v": 1', '"v": 2')).newer, true);

console.log('keepsakes-smoke ok: two tabs merge, both sides of a clash are kept, and the file reads back');
process.exit(0);
