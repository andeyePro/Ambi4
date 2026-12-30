/**
 * The chord of the piece's own scale that a few notes ask for.
 *
 *   node tests/chord-follow-smoke.mjs
 *
 * followDegree (src/scripts/chord-follow.js): MIDI notes plus the piece's
 * root and mode in, the best-fitting chord degree out. What Jam makes of a
 * lone note; whole chords are jam-any-chord-smoke's.
 */
import assert from 'node:assert/strict';
import { followDegree, scoreDegrees, degreeTones } from '../src/scripts/chord-follow.js';
import { SCALES } from '../src/scripts/ambient-engine.js';

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

// ---- the mapper ------------------------------------------------------------

const C_MAJOR = { root: 'C', mode: [0, 2, 4, 5, 7, 9, 11] };
const at = (opts, ...notes) => followDegree(notes, { ...C_MAJOR, ...opts });

test('root-position triads name their degree (C major: I ii iii IV V vi vii)', () => {
  const triads = [[60, 64, 67], [62, 65, 69], [64, 67, 71], [65, 69, 72], [67, 71, 74], [69, 72, 76], [71, 74, 77]];
  triads.forEach((notes, degree) => assert.equal(at({}, ...notes), degree, `${notes} -> ${degree}`));
});

test('inversions still name their chord', () => {
  assert.equal(at({}, 64, 67, 72), 0, 'C/E is I');
  assert.equal(at({}, 67, 72, 76), 0, 'C/G is I');
  assert.equal(at({}, 62, 67, 71), 4, 'G/D is V');
  assert.equal(at({}, 65, 69, 74), 1, 'Dm/F is ii');
});

test('sevenths name their degree, not the triad a third above', () => {
  assert.equal(at({}, 67, 71, 74, 77), 4, 'G7 is V');
  assert.equal(at({}, 62, 65, 69, 72), 1, 'Dm7 is ii');
  assert.equal(at({}, 60, 64, 67, 71), 0, 'Cmaj7 is I');
  assert.equal(at({}, 57, 60, 64, 67), 5, 'Am7 is vi');
});

test('a lone note is the degree it is the root of; a lone note off the mode holds', () => {
  for (let d = 0; d < 7; d++) assert.equal(at({}, 60 + C_MAJOR.mode[d]), d, `degree ${d}`);
  assert.equal(at({}, 48 + 7), 4, 'any octave');
  assert.equal(at({ current: 3 }, 61), 3, 'C# alone holds the current chord');
  assert.equal(at({}, 61), null, 'with nothing sounding, nothing to follow');
});

test('out-of-scale notes count against, and a set that fits nothing holds', () => {
  // C E G + F#: still I, but scored lower than plain C E G.
  assert.equal(at({}, 60, 64, 66, 67), 0);
  const clean = scoreDegrees([60, 64, 67], C_MAJOR)[0].score;
  const dirty = scoreDegrees([60, 64, 66, 67], C_MAJOR)[0].score;
  assert.ok(dirty < clean, `an outside note did not count against (${dirty} vs ${clean})`);
  assert.equal(at({ current: 2 }, 61, 63, 66), 2, 'C# D# F# fits nothing in C major: hold');
  assert.equal(at({ current: 5 }, 61, 66), 5);
});

test('ties go to the current chord', () => {
  // G4 with E5 above: I (C E G) and iii (E G B) both hold both notes, and
  // neither root is in the bass — a tie.
  const tie = scoreDegrees([67, 76], C_MAJOR);
  assert.equal(tie[0].score, tie[2].score, 'G E should tie I and iii');
  assert.equal(at({ current: 0 }, 67, 76), 0);
  assert.equal(at({ current: 2 }, 67, 76), 2);
  assert.equal(at({}, 67, 76), 0, 'no current: the lowest degree');
  // ... and a tie the current chord is NOT in does not stick to it.
  assert.equal(at({ current: 6 }, 67, 76), 0);
});

test('the root and the mode are honoured (A dorian, F# major)', () => {
  const dorian = { root: 'A', mode: SCALES.dorian };
  assert.equal(followDegree([57, 60, 64], dorian), 0, 'Am in A dorian');
  assert.equal(followDegree([62, 66, 69], dorian), 3, 'D major is IV in A dorian');
  assert.equal(followDegree([66, 70, 73], { root: 'F#', mode: SCALES.ionian }), 0);
  assert.equal(followDegree([66, 70, 73], { root: 6, mode: SCALES.ionian }), 0, 'a root as a pitch class');
});

test('every mode in SCALES: each degree\'s own chord, root in the bass, names that degree', () => {
  for (const [name, scale] of Object.entries(SCALES)) {
    for (let d = 0; d < scale.length; d++) {
      const tones = degreeTones(scale, d);
      const rootMidi = 48 + 2 + tones.root; // root D
      const notes = [rootMidi, ...[...tones.triad].filter((pc) => pc !== tones.root).map((pc) => 60 + 2 + pc)];
      assert.equal(followDegree(notes, { root: 'D', mode: scale }), d, `${name} degree ${d}: ${notes}`);
      // And a held set it fits never moves away from it.
      assert.equal(followDegree(notes, { root: 'D', mode: scale, current: d }), d, `${name} degree ${d} held`);
      // Each scale degree alone is its own chord.
      assert.equal(followDegree([62 + scale[d]], { root: 'D', mode: scale }), d, `${name} lone degree ${d}`);
    }
  }
});

test('junk in: nothing held or no mode holds the current chord', () => {
  assert.equal(followDegree([], { ...C_MAJOR, current: 4 }), 4);
  assert.equal(followDegree(null, { ...C_MAJOR, current: 1 }), 1);
  assert.equal(followDegree([60, 64, 67], { root: 'C', mode: undefined, current: 3 }), 3);
  assert.equal(followDegree(['x', 999, -3], { ...C_MAJOR, current: 2 }), 2);
});

let failures = 0;
for (const [name, fn] of tests) {
  try {
    await fn();
    console.log(`ok   ${name}`);
  } catch (error) {
    failures += 1;
    console.error(`FAIL ${name}\n     ${error.message}`);
  }
}
console.log(`\n${tests.length - failures}/${tests.length} passed`);
process.exit(failures ? 1 : 0);
