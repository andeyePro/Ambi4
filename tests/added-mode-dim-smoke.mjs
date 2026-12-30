/**
 * A mode a person ADDS in a genre's Rules panel never plays a diminished
 * chord the genre's loops did not ask for — and the panel says, in words,
 * which numeral the mode would have turned diminished and what it plays as.
 * Run with:  node tests/added-mode-dim-smoke.mjs
 *
 * v0.0.317 (tests/genre-half-dim-smoke.mjs) cleaned every mode a stock genre
 * LISTS: `chordLanguage.modeNumerals` names a stand-in for each one. A mode a
 * person adds has no stand-in, and the compiler played the numeral as written:
 * Lofi Beats with dorian added draws vi7 onto C dorian's sixth degree, Am7b5,
 * the chord the owner heard as "unlistenable" on v0.0.314. The steer
 * (genre-compiler.js steerNumeral) is the engine's own walk steer applied to
 * the written loop: no mode, genre or numeral is named in it.
 *
 *  1. Every stock genre x every mode the engine has (that has a consonant
 *     chord to go to), laid on through the Rules panel's own override, x
 *     every loop x every way the substitutions can fall: no compiled chord
 *     is diminished. Red before v0.0.319 (Lofi Beats in dorian, and the rest).
 *  2. A stand-in the person writes wins: onto a consonant numeral, and onto a
 *     diminished one if that is what they chose.
 *  3. The words: one line per mode and numeral, none for a stock genre.
 *  4. Stock genres are not moved: none of them leans on the steer (their
 *     genreChordFaults are empty), so they compile as before.
 *  5. The mutation and the ninth were already mode-generic (they read the
 *     scale): held here for every mode, not just the ones genres list.
 */

import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

globalThis.document = { hidden: true, addEventListener() {} };
const { compileGenre, applyGenreOverrides, genreChordFaults, diminishedChordWords, loopInMode } = await import('../src/scripts/genre-compiler.js');
const { SCALES, buildHook, mutateHook, voiceHookChord } = await import('../src/scripts/ambient-engine.js');

const GENRE_DIR = new URL('../src/data/genres/', import.meta.url);
const GENRES = readdirSync(GENRE_DIR).filter((f) => f.endsWith('.json')).sort()
  .map((f) => JSON.parse(readFileSync(new URL(f, GENRE_DIR), 'utf8')));
const lofi = GENRES.find((g) => g.slug === 'lofi-beats');

const pc = (m) => ((Math.round(m) % 12) + 12) % 12;
const semis = (degree, scale) => scale[((degree % scale.length) + scale.length) % scale.length]
  + 12 * Math.floor(degree / scale.length);
/** Measured here, not taken from the engine: root to fifth of the stack is a tritone. */
const diminished = (degree, scale) => semis(degree + 4, scale) - semis(degree, scale) === 6;
/** A mode with a consonant non-tonic chord for the steer to go to. */
const steerable = (scale) => scale.some((_, d) => d > 0 && !diminished(d, scale));

const seededRng = (seed) => {
  let s = (seed * 7919 + 104729) % 2147483647;
  const next = () => ((s = (s * 48271) % 2147483647) / 2147483647);
  for (let i = 0; i < 12; i++) next();
  return next;
};

const NUMERALS = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];
const degreeOf = (slot) => (typeof slot === 'string'
  ? NUMERALS.indexOf(/^[ivIV]+/.exec(slot)[0].toUpperCase())
  : slot.degree);

/** The genre with `mode` as its one mode, the way the Rules panel lays it on. */
/** The compiled loop as numerals, the engine's degrees read back. */
const loopOf = (params) => params.harmony.seed.map((slot) => NUMERALS[degreeOf(slot)]);
const withMode = (genre, mode, extra = {}) => applyGenreOverrides(genre, { modes: [{ value: mode, weight: 1 }], ...extra });

/** Every degree the compiled seed holds, every loop x every substitution outcome. */
function compiledDegrees(genre) {
  const language = genre.essence.chordLanguage;
  const seeds = (language.progressionGrammar ?? []).map((row) => (typeof row === 'object' ? row.value : row));
  const rules = language.substitutionRules ?? [];
  const rolled = rules.map((rule, i) => (rule.prob > 0 && rule.prob < 1 ? i : -1)).filter((i) => i >= 0);
  const out = [];
  for (const seed of seeds) {
    for (let mask = 0; mask < 2 ** rolled.length; mask++) {
      const forced = structuredClone(genre);
      forced.essence.chordLanguage.progressionGrammar = [seed];
      forced.essence.chordLanguage.substitutionRules = rules
        .map((rule, i) => (rolled.includes(i) ? { ...rule, prob: (mask >> rolled.indexOf(i)) & 1 ? 1 : 0 } : rule));
      const params = compileGenre(forced, { rng: seededRng(mask + 1) });
      for (const slot of params.harmony.seed ?? []) out.push({ seed, slot, degree: degreeOf(slot) % SCALES[params.mode].length, mode: params.mode });
    }
  }
  return out;
}

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

// 1 -- every genre, every mode a person could add -----------------------------

// A genre whose chords are written plays each as its symbol says, in any mode.
for (const genre of GENRES.filter((g) => g.essence.chordLanguage.chordsAs !== 'written')) {
  test(`${genre.slug}: given any mode in Rules, no loop it writes compiles to a diminished chord`, () => {
    const bad = new Set();
    for (const [mode, scale] of Object.entries(SCALES)) {
      if (!steerable(scale)) continue;
      for (const { seed, slot, degree, mode: drawn } of compiledDegrees(withMode(genre, mode))) {
        assert.equal(drawn, mode);
        if (degree !== 0 && diminished(degree, scale)) bad.add(`${JSON.stringify(slot)} in ${mode} ("${seed}")`);
      }
    }
    assert.deepEqual([...bad], [], `${genre.slug} plays diminished chords: ${[...bad].slice(0, 6).join('; ')}`);
  });
}

test('Lofi Beats with dorian: vi7 plays as the chord a third below (IV)', () => {
  const params = compileGenre(withMode(lofi, 'dorian', { progressionGrammar: ['Imaj7 vi7 ii7 V7'], substitutionRules: [] }), { rng: seededRng(3) });
  assert.equal(params.mode, 'dorian');
  assert.deepEqual(loopOf(params), ['I', 'IV', 'II', 'V']);
});

// 2 -- a stand-in the person wrote wins ----------------------------------------

test('a stand-in for the numeral in that mode is played, not the steer', () => {
  const loop = { progressionGrammar: ['Imaj7 vi7 ii7 V7'], substitutionRules: [] };
  const toIi = applyGenreOverrides(withMode(lofi, 'dorian', loop), {});
  toIi.essence.chordLanguage.modeNumerals = { dorian: { vi: 'ii' } };
  assert.deepEqual(loopOf(compileGenre(toIi, { rng: seededRng(3) })), ['I', 'II', 'II', 'V']);
  const keep = applyGenreOverrides(withMode(lofi, 'dorian', loop), {});
  keep.essence.chordLanguage.modeNumerals = { dorian: { VI: 'vi' } };
  assert.deepEqual(loopOf(compileGenre(keep, { rng: seededRng(3) })), ['I', 'VI', 'II', 'V'],
    'a stand-in onto the diminished chord is the person\'s choice');
  // A stand-in for ANOTHER mode does not stop the steer in this one.
  const other = applyGenreOverrides(withMode(lofi, 'dorian', loop), {});
  other.essence.chordLanguage.modeNumerals = { aeolian: { vi: 'ii' } };
  assert.deepEqual(loopOf(compileGenre(other, { rng: seededRng(3) })), ['I', 'IV', 'II', 'V']);
});

test('degree 0 is never moved (locrian keeps its tonic), and a mode with no way out plays as written', () => {
  const locrian = compileGenre(withMode(lofi, 'locrian', { progressionGrammar: ['Imaj7 IVmaj7'], substitutionRules: [] }), { rng: seededRng(3) });
  assert.deepEqual(loopOf(locrian), ['I', 'IV']);
  assert.ok(!steerable(SCALES.diminished), 'the octatonic scale is the no-way-out case this checks');
  const octa = compileGenre(withMode(lofi, 'diminished', { progressionGrammar: ['Imaj7 vi7'], substitutionRules: [] }), { rng: seededRng(3) });
  assert.deepEqual(loopOf(octa), ['I', 'VI']);
});

// 3 -- the words ---------------------------------------------------------------

test('Rules words: one line per mode and numeral, saying what it plays as', () => {
  const words = diminishedChordWords(applyGenreOverrides(lofi, { modes: [{ value: 'ionian', weight: 1 }, { value: 'dorian', weight: 1 }] }));
  assert.deepEqual(words, ['In dorian, vi falls on a diminished chord, so it plays as IV. A stand-in can choose another.']);
  const zero = diminishedChordWords(applyGenreOverrides(lofi, { modes: [{ value: 'ionian', weight: 1 }, { value: 'dorian', weight: 0 }] }));
  assert.deepEqual(zero, [], 'a mode at weight 0 is never drawn, so it says nothing');
  const chosen = applyGenreOverrides(lofi, { modes: [{ value: 'dorian', weight: 1 }] });
  chosen.essence.chordLanguage.modeNumerals = { dorian: { vi: 'vi' } };
  assert.deepEqual(diminishedChordWords(chosen), ['In dorian, vi plays as vi, a diminished chord, because its stand-in says so.']);
  const mended = applyGenreOverrides(lofi, { modes: [{ value: 'dorian', weight: 1 }] });
  mended.essence.chordLanguage.modeNumerals = { dorian: { vi: 'ii' } };
  assert.deepEqual(diminishedChordWords(mended), [], 'a stand-in onto a consonant chord leaves nothing to say');
  const octa = diminishedChordWords(applyGenreOverrides(lofi, { modes: [{ value: 'diminished', weight: 1 }] }));
  assert.ok(octa.length && octa.every((w) => /no other chord to play there/.test(w)), JSON.stringify(octa));
});

// 3b -- the Main page's scale picker: the same steer, on a loop already written

test('loopInMode: a written loop taken to any mode holds no diminished chord but the tonic\'s, colour kept', () => {
  const bad = new Set();
  for (const [mode, scale] of Object.entries(SCALES)) {
    if (scale.length !== 7 || !steerable(scale)) continue;
    const seed = [0, 1, 2, 3, 4, 5, 6].map((degree) => ({ degree, extension: degree % 2 }));
    const { seed: out, moved } = loopInMode(seed, mode);
    out.forEach((slot, i) => {
      assert.equal(slot.extension, seed[i].extension);
      if (diminished(i, scale) && i !== 0) {
        if (diminished(slot.degree, scale)) bad.add(`${NUMERALS[i]} in ${mode}`);
        assert.ok(moved.some((m) => m.from === i && m.to === slot.degree));
      } else assert.equal(slot.degree, i, `${NUMERALS[i]} in ${mode} is consonant and moved`);
    });
  }
  assert.deepEqual([...bad], []);
});

test('loopInMode: a genre\'s own stand-in answers first, and a loop the mode cannot hold is left whole', () => {
  const seed = [{ degree: 0, extension: 0 }, { degree: 5, extension: 0 }];
  const genre = { essence: { chordLanguage: { modeNumerals: { dorian: { VI: 'ii' } } } } };
  assert.deepEqual(loopInMode(seed, 'dorian', genre).seed.map((s) => s.degree), [0, 1]);
  assert.deepEqual(loopInMode(seed, 'dorian').seed.map((s) => s.degree), [0, 3]);
  assert.equal(loopInMode(seed, 'majorPentatonic').seed, seed);
  assert.equal(loopInMode(seed, 'ionian').seed, seed);
});

// 4 -- stock genres are not moved ----------------------------------------------

for (const genre of GENRES) {
  test(`${genre.slug}: as shipped, nothing it writes needs the steer (it compiles as before)`, () => {
    assert.deepEqual(genreChordFaults(genre), []);
    assert.deepEqual(diminishedChordWords(genre), []);
  });
}

// 5 -- the mutation and the ninth, every mode ----------------------------------

test('every mode: the mutation never lands on a diminished degree, no voicing stacks a minor ninth', () => {
  const bad = new Set();
  for (const [mode, scale] of Object.entries(SCALES)) {
    if (scale.length !== 7 || !steerable(scale)) continue;
    for (let start = 0; start < 7; start++) {
      if (diminished(start, scale)) continue;
      const rng = seededRng(start * 31 + 7);
      let hook = buildHook({ seed: [0, start, start, start].map((degree) => ({ degree, extension: 0 })), scaleLength: 7 });
      for (let i = 0; i < 300; i++) {
        hook = mutateHook(hook, { scaleLength: 7, complexity: rng(), rng, scale });
        for (const d of hook.degrees) if (d !== 0 && diminished(d, scale)) bad.add(`mutation to ${NUMERALS[d]} in ${mode}`);
      }
    }
    for (let degree = 1; degree < 7; degree++) {
      for (const colour of [0, 0.5, 0.75, 1]) {
        for (let inversion = 0; inversion < 3; inversion++) {
          const voiced = voiceHookChord(degree, colour, { inversion, extension: 1, scaleLength: 7, scale }).slice(0, 4);
          const root = semis(degree, scale);
          if (voiced.some((d) => pc(semis(d, scale) - root) === 1)) bad.add(`b9 on ${NUMERALS[degree]} in ${mode}`);
        }
      }
    }
  }
  assert.deepEqual([...bad], []);
});

let failures = 0;
for (const [name, fn] of tests) {
  try {
    await fn();
    console.log(`  ok    ${name}`);
  } catch (error) {
    failures += 1;
    console.log(`  FAIL  ${name}\n        ${error.message.split('\n')[0]}`);
  }
}
console.log(`\n${tests.length - failures}/${tests.length} passed`);
process.exit(failures ? 1 : 0);
