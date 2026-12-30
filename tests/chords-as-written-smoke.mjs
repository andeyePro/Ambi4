/**
 * Chords "as written" (chordLanguage.chordsAs: 'written') — run with:
 *   node tests/chords-as-written-smoke.mjs
 *
 * A symbol sounds as it says, in or out of the key: chordScale puts its tones
 * on the scale steps every track already counts in, and the ENGINE then emits
 * them. Pitches are read from the notes the engine publishes, never from the
 * param the test wrote. The last checks hold what must not have moved: a genre
 * without the field compiles and plays exactly as before.
 */
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { mulberry, recordPiece } from './fixtures/genre-equivalence.mjs';
import * as engineModule from '../src/scripts/ambient-engine.js';
import {
  applyGenreOverrides, compileGenre, diminishedChordWords, expandProgression, genreChordFaults, loopInMode,
} from '../src/scripts/genre-compiler.js';
import { recipeFromText, recipeToText } from '../src/scripts/recipe.js';

const {
  SCALES, CHORD_QUALITIES, WRITTEN_SUFFIXES, HOOK_MAX_WRITTEN, buildHook, chordScale, cloneHook, hookKey, mutateHook,
  parseWrittenChord, playableHookSeed, sanitiseParams, writtenChordFault, writtenSymbol,
} = engineModule;

const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const pc = (n) => ((Math.round(n) % 12) + 12) % 12;
const pcs = (list) => [...new Set(list.map(pc))].sort((a, b) => a - b);
const NOTES = { C: 0, 'C#': 1, Db: 1, D: 2, Eb: 3, E: 4, F: 5, 'F#': 6, Gb: 6, G: 7, Ab: 8, A: 9, Bb: 10, B: 11, Cb: 11 };
const named = (text) => pcs(text.split(' ').map((n) => NOTES[n]));

const slot = (token) => {
  const chord = parseWrittenChord(token);
  assert.ok(chord, `${token}: ${writtenChordFault(token)}`);
  return { degree: chord.degree, extension: 0, root: chord.root, quality: chord.quality };
};
const seedOf = (text) => text.split(' ').map(slot);

/** What each symbol's chord is made of, written out by hand, in semitones above its root. */
const TONES = {
  I: [0, 4, 7], I6: [0, 4, 7, 9], I7: [0, 4, 7, 10], Imaj7: [0, 4, 7, 11], IM7: [0, 4, 7, 11],
  I9: [0, 2, 4, 7, 10], Imaj9: [0, 2, 4, 7, 11], I13: [0, 4, 7, 9, 10], I7b9: [0, 1, 4, 7, 10], 'I7#9': [0, 3, 4, 7, 10],
  I7b5: [0, 4, 6, 10], 'I7#5': [0, 4, 8, 10], Isus4: [0, 5, 7], I7sus4: [0, 5, 7, 10],
  i: [0, 3, 7], i6: [0, 3, 7, 9], i7: [0, 3, 7, 10], imaj7: [0, 3, 7, 11], i9: [0, 2, 3, 7, 10], i13: [0, 3, 7, 9, 10],
  i7b9: [0, 1, 3, 7, 10], i7b5: [0, 3, 6, 10], 'i7#5': [0, 3, 8, 10], im7b5: [0, 3, 6, 10], 'i\u00f87': [0, 3, 6, 10],
  io7: [0, 3, 6, 9], idim7: [0, 3, 6, 9],
};
const NUMERALS = ['I', 'bII', 'II', 'bIII', 'III', 'IV', '#IV', 'V', 'bVI', 'VI', 'bVII', 'VII'];

test('chordScale: every symbol, on all twelve roots, in every mode the engine has', () => {
  let checked = 0;
  for (const mode of Object.keys(SCALES)) {
    for (const [symbol, tones] of Object.entries(TONES)) {
      const minor = symbol[0] === 'i';
      const suffix = symbol.slice(1);
      NUMERALS.forEach((numeral, root) => {
        const token = numeral.replace(/[IV]+/, (n) => (minor ? n.toLowerCase() : n)) + suffix;
        const chord = parseWrittenChord(token);
        const where = `${token} in ${mode}`;
        assert.ok(chord, `${where} was refused`);
        assert.equal(chord.root, root, `${where}: root`);
        const scale = chordScale(mode, chord.root, chord.quality, chord.degree);
        assert.equal(scale.length, 7, `${where}: steps`);
        for (let i = 1; i < 7; i += 1) assert.ok(scale[i] > scale[i - 1], `${where} does not ascend: ${scale}`);
        assert.ok(scale[6] - scale[0] < 12, `${where} is wider than an octave: ${scale}`);
        // The chord's tones ARE the steps the engine stacks.
        const at = (step) => scale[(chord.degree + step) % 7] + 12 * Math.floor((chord.degree + step) / 7);
        assert.deepEqual(pcs(CHORD_QUALITIES[chord.quality].stack.map((step) => at(step) - root)), tones, `${where}: ${scale}`);
        assert.equal(pc(at(0)), root, `${where}: the root is on its own degree`);
        checked += 1;
      });
    }
  }
  assert.equal(checked, Object.keys(SCALES).length * Object.keys(TONES).length * 12);
});

test('chordScale: the notes the chord does not name stay the mode’s where they can', () => {
  assert.deepEqual([...chordScale('ionian', 9, '7')], [1, 2, 4, 5, 7, 9, 11]);
  const bII7 = chordScale('ionian', 1, '7');
  assert.deepEqual([bII7[0], bII7[1], bII7[3], bII7[5]], [-1, 1, 5, 8]);
  assert.deepEqual([...bII7], [-1, 1, 4, 5, 7, 8, 10]);
  // A chord the mode already has changes nothing at all.
  for (const [mode, tokens] of Object.entries({ ionian: 'Imaj7 ii7 iii7 IVmaj7 V7 vi7 viim7b5', aeolian: 'i7 iim7b5 bIIImaj7 iv7 v7 bVImaj7 bVII7' })) {
    for (const token of tokens.split(' ')) {
      const chord = parseWrittenChord(token);
      assert.deepEqual([...chordScale(mode, chord.root, chord.quality, chord.degree)], SCALES[mode], `${token} in ${mode}`);
    }
  }
});

test('a five- or six-note mode takes its parent seven-note scale', () => {
  assert.deepEqual([...chordScale('majorPentatonic', 0, 'maj7')], SCALES.ionian);
  assert.deepEqual([...chordScale('minorPentatonic', 0, 'm7')], SCALES.aeolian);
  assert.deepEqual([...chordScale('wholeTone', 2, '7')].filter((n) => SCALES.wholeTone.includes(n)).length >= 5, true);
});

test('symbols: accidentals, spellings and refusals in words', () => {
  assert.deepEqual(parseWrittenChord('\u266dII7').root, 1);
  assert.deepEqual(parseWrittenChord('\u266fIVo7').root, 6);
  for (const token of ['bII7', 'VI7b9', 'ii7', '#ivdim7', 'viim7b5', 'V7sus4', 'i', 'IV6', 'imaj7']) {
    assert.equal(writtenSymbol(parseWrittenChord(token)), token);
  }
  for (const [token, words] of [['V7alt', /"7alt"/], ['Vadd9', /ending/], ['H7', /numeral/], ['bbII', /numeral/], ['iV7', /numeral/], ['ii7#9', /minor third/], ['', /numeral/]]) {
    assert.equal(parseWrittenChord(token), null, token);
    assert.match(writtenChordFault(token), words);
  }
  for (const suffix of WRITTEN_SUFFIXES) assert.ok(parseWrittenChord(`V${suffix}`), suffix);
});

// -- the sanitiser ------------------------------------------------------------

test('the seed: written slots are kept, bounded, and degrade to their degree', () => {
  const seed = seedOf('ii7 bII7 Imaj7 VI7b9');
  const params = sanitiseParams({ mode: 'ionian', harmony: { seed } });
  assert.deepEqual(params.harmony.seed, seed);
  assert.deepEqual(sanitiseParams({}, params).harmony.seed, seed, 'an unrelated write keeps the loop');
  assert.deepEqual(sanitiseParams({ mode: 'minorPentatonic' }, params).harmony.seed, seed);
  assert.deepEqual(playableHookSeed(seed, 'minorPentatonic'), seed, 'a written chord is playable in any mode');
  const plain = [{ degree: 4, extension: 0 }];
  for (const bad of [{ root: 99, quality: '7' }, { root: 7, quality: 'constructor' }, { root: 7.5, quality: '7' }, { root: 2, quality: '7' }, { root: 7 }, { quality: '7' }, { root: '7', quality: '7' }]) {
    assert.deepEqual(sanitiseParams({ harmony: { seed: [{ degree: 4, extension: 0, ...bad }] }, mode: 'ionian' }).harmony.seed, plain, JSON.stringify(bad));
  }
  // Half a written loop is a loop of degrees.
  assert.deepEqual(sanitiseParams({ mode: 'ionian', harmony: { seed: [slot('V7'), 'IV'] } }).harmony.seed, [{ degree: 4, extension: 0 }, { degree: 3, extension: -1 }]);
  const many = (n, make) => Array.from({ length: n }, make);
  assert.equal(HOOK_MAX_WRITTEN, 16);
  assert.equal(sanitiseParams({ harmony: { seed: many(16, () => slot('I7')) } }).harmony.seed.length, 16);
  assert.equal(sanitiseParams({ harmony: { seed: many(17, () => slot('I7')) } }).harmony.seed, null);
  assert.equal(sanitiseParams({ mode: 'ionian', harmony: { seed: many(9, () => ({ degree: 0, extension: 0 })) } }).harmony.seed, null, 'a loop of the scale’s chords is still eight at most');
});

test('a share link’s JSON and a recipe’s text carry the loop whole', () => {
  const params = sanitiseParams({ mode: 'ionian', harmony: { seed: seedOf('ii7 bII7 Imaj7 VI7b9') } });
  const carried = sanitiseParams(JSON.parse(JSON.stringify(params)));
  assert.deepEqual(carried.harmony, params.harmony);
  const back = recipeFromText(recipeToText({ harmony: params.harmony }));
  assert.deepEqual(sanitiseParams(back.recipe ?? back).harmony.seed, params.harmony.seed);
});

// -- the hook ------------------------------------------------------------------

test('the hook carries the written chords, and mutates only among them', () => {
  const seed = seedOf('iim7b5 bII7 Imaj7 VI7b9');
  const loop = buildHook({ seed, scaleLength: 5 });
  assert.deepEqual(loop.degrees, [1, 1, 0, 5]);
  assert.notEqual(hookKey(loop), hookKey({ ...cloneHook(loop), written: seedOf('II7 bII7 Imaj7 VI7b9') }), 'the same degrees as other chords are another loop');
  const allowed = new Set(loop.written.map((c) => JSON.stringify(c)));
  const rng = mulberry(3);
  let hook = loop;
  let substituted = 0;
  for (let i = 0; i < 600; i += 1) {
    const before = hookKey(hook);
    const next = mutateHook(hook, { scaleLength: 7, complexity: 0.9, rng, scale: SCALES.ionian, loop });
    assert.notEqual(hookKey(next), before, 'every mutation is audible');
    assert.equal(hookKey(hook), before, 'the variant it came from is untouched');
    if (JSON.stringify(next.written) !== JSON.stringify(hook.written)) substituted += 1;
    next.written.forEach((c, at) => {
      assert.ok(allowed.has(JSON.stringify(c)), `${JSON.stringify(c)} was never written`);
      assert.equal(next.degrees[at], c.degree);
    });
    assert.deepEqual(next.extensions, [0, 0, 0, 0], 'a symbol keeps its colour');
    assert.deepEqual(next.written[0], loop.written[0], 'the first chord stays');
    hook = next;
  }
  assert.ok(substituted > 50, `only ${substituted} substitutions`);
});

// -- the engine's own notes -----------------------------------------------------

const quiet = { state: 'off' };
const steady = { state: 'on', randomness: 0, dissonance: 0, timing: 0, octaveWander: 0, voiceWander: 0 };
const piece = (seed, over = {}) => sanitiseParams({
  mode: 'ionian', root: 'C', structure: 'drone', bpm: 100, swing: 0, complexity: 0.3, repetition: 1, timeSignature: '4/4',
  ...over,
  harmony: { rhythm: 1, seed, hookRule: { chance: 0, when: 'pass', pool: [], order: 'weight' }, ...(over.harmony || {}) },
  tracks: { pad: steady, bass: steady, melody: quiet, arp: quiet, texture: quiet, percussion: quiet, ...(over.tracks || {}) },
});
/**
 * The notes of `track` that start while each published chord sounds. A note
 * may be humanised a hair early onto its chord; the texture's float anywhere
 * in the bar and are planned for exactly where they fall.
 */
function byChord(played, track) {
  const early = track === 'texture' ? 1e-6 : 0.03;
  return played.chords.map((chord, i) => {
    const end = played.chords[i + 1]?.time ?? Infinity;
    return played.notes.filter((n) => n.track === track && n.time >= chord.time - early && n.time < end - early).map((n) => n.midi);
  });
}

test('| Dm7 | Db7 | Cmaj7 | A7b9 |: the pad plays each chord whole and the bass its root and fifth', async () => {
  const played = await recordPiece(piece(seedOf('ii7 bII7 Imaj7 VI7b9')), { bars: 9 });
  assert.deepEqual(played.chords.slice(0, 5).map((c) => c.name), ['Dm7', 'C#7', 'Cmaj7', 'A7b9', 'Dm7']);
  const want = ['D F A C', 'Db F Ab Cb', 'C E G B', 'A C# E G Bb'].map(named);
  const pad = byChord(played, 'pad');
  const bass = byChord(played, 'bass');
  const roots = [2, 1, 0, 9];
  assert.deepEqual(pcs(pad[0]), want[0], `pad, bar 0: ${pad[0]}`);
  // From bar 1: the bass always lets the first bar go by.
  for (let i = 1; i < 9; i += 1) {
    assert.deepEqual(pcs(pad[i]), want[i % 4], `pad, bar ${i}: ${pad[i]}`);
    assert.ok(bass[i].length, `bass, bar ${i} is silent`);
    assert.equal(pc(bass[i][0]), roots[i % 4], `bass, bar ${i}, lands on the root`);
    for (const midi of bass[i]) assert.ok(want[i % 4].includes(pc(midi)), `bass, bar ${i}: ${midi}`);
  }
  // The published role of each pad note is read against the same chord.
  for (const note of played.notes.filter((n) => n.track === 'pad' && n.role)) assert.notEqual(note.role, 'outside');
});

test('the bass takes the fifth the symbol says: flat, sharp or perfect', async () => {
  const fifths = new Set();
  for (let seed = 1; seed <= 12; seed += 1) {
    const played = await recordPiece(piece(seedOf('V7#5 iim7b5'), { complexity: 0.8, tracks: { pad: steady, bass: { ...steady, density: 2 } } }), { bars: 8, seed });
    byChord(played, 'bass').slice(0, 8).forEach((midis, i) => {
      const root = i % 2 ? 2 : 7;
      const fifth = i % 2 ? 6 : 8;
      for (const midi of midis) {
        const above = pc(midi - root);
        assert.ok(above === 0 || above === fifth, `seed ${seed}, bar ${i}: ${midi} is ${above} above the root`);
        if (above) fifths.add(above);
      }
    });
  }
  assert.deepEqual([...fifths].sort(), [6, 8], 'both altered fifths were played');
});

test('melody, arp, texture and an added track lie in the scale of the chord sounding', async () => {
  const seed = seedOf('ii7 bII7 Imaj7 VI7b9');
  const grid = { mode: 'manual', weights: [1], steps: Array.from({ length: 20 }, (_, i) => ({ on: i % 2 === 0, prob: 1, vmin: 0.6, vmax: 0.8 })) };
  for (const mode of ['ionian', 'aeolian', 'majorPentatonic', 'wholeTone']) {
    const heard = { melody: 0, arp: 0, texture: 0, lead: 0 };
    for (let s = 1; s <= 4; s += 1) {
      const params = piece(seed, {
        mode, complexity: 0.8, root: 'Eb',
        userTracks: [{ id: 'user1', label: 'LEAD', family: 'melodic', voiceSet: 'pad' }],
        tracks: { melody: steady, arp: steady, texture: { ...steady, density: 2 }, user1: { ...steady, sequencers: [grid] } },
      });
      const user = params.userTracks[0].id;
      const played = await recordPiece(params, { bars: 17, seed: s });
      for (const track of ['melody', 'arp', 'texture', user]) {
        byChord(played, track).slice(0, 16).forEach((midis, i) => {
          const { root, quality, degree } = seed[i % 4];
          const allowed = pcs(chordScale(mode, root, quality, degree).map((n) => n + 3));
          const chordPcs = pcs(CHORD_QUALITIES[quality].stack.map((step) => {
            const at = degree + step;
            return chordScale(mode, root, quality, degree)[at % 7] + 3;
          }));
          for (const midi of midis) {
            assert.ok((track === 'arp' ? chordPcs : allowed).includes(pc(midi)), `${track} in ${mode}, bar ${i} (${writtenSymbol(seed[i % 4])}): ${midi} is not in ${allowed}`);
            heard[track === user ? 'lead' : track] += 1;
          }
        });
      }
    }
    for (const [track, n] of Object.entries(heard)) assert.ok(n > 8, `${track} in ${mode} played only ${n} notes`);
  }
});

test('two chords in one bar: each beat reads its own chord', async () => {
  const seed = seedOf('ii7 bII7 Imaj7 VI7b9');
  const played = await recordPiece(piece(seed, { complexity: 0.8, harmony: { beats: 2 }, tracks: { melody: steady, arp: steady } }), { bars: 8 });
  assert.deepEqual(played.chords.slice(0, 4).map((c) => [c.bar, c.beat, c.name]), [[0, 0, 'Dm7'], [0, 2, 'C#7'], [1, 0, 'Cmaj7'], [1, 2, 'A7b9']]);
  const want = ['D F A C', 'Db F Ab Cb', 'C E G B', 'A C# E G Bb'].map(named);
  const heard = { pad: 0, bass: 0, melody: 0, arp: 0 };
  for (const track of Object.keys(heard)) {
    byChord(played, track).slice(0, 15).forEach((midis, i) => {
      const { root, quality, degree } = seed[i % 4];
      const allowed = track === 'melody' ? pcs(chordScale('ionian', root, quality, degree)) : want[i % 4];
      for (const midi of midis) {
        assert.ok(allowed.includes(pc(midi)), `${track}, chord ${i}: ${midi} is not in ${allowed}`);
        heard[track] += 1;
      }
    });
  }
  for (const [track, n] of Object.entries(heard)) assert.ok(n > 8, `${track} played only ${n} notes`);
});

test('a twelve-bar form plays in order, twice', async () => {
  const form = 'I7 IV7 I7 I7 IV7 #ivdim7 I7 VI7b9 ii7 V7 I7 V7#5';
  const played = await recordPiece(piece(seedOf(form)), { bars: 25 });
  const names = ['C7', 'F7', 'C7', 'C7', 'F7', 'F#dim7', 'C7', 'A7b9', 'Dm7', 'G7', 'C7', 'G7#5'];
  assert.deepEqual(played.chords.slice(0, 24).map((c) => c.name), [...names, ...names]);
});

test('Complexity does not widen a symbol; a hand-set voicing does', async () => {
  for (const complexity of [0, 1]) {
    const played = await recordPiece(piece(seedOf('I V7'), { complexity }), { bars: 4 });
    const pad = byChord(played, 'pad');
    assert.deepEqual([pcs(pad[0]), pcs(pad[1])], [named('C E G'), named('G B D F')], `complexity ${complexity}`);
  }
  const wide = await recordPiece(piece(seedOf('I V7'), { harmony: { voicing: [{ inversion: 0, extension: 1 }, { inversion: 1, extension: -1 }] } }), { bars: 4 });
  const pad = byChord(wide, 'pad');
  assert.deepEqual([pcs(pad[0]), pcs(pad[1])], [named('C E G B'), named('G B D')]);
  assert.equal(pc(Math.min(...pad[1])), 11, 'first inversion');
});

test('Finish comes home to the loop’s own tonic', async () => {
  for (const [form, tonic] of [['I7 IV7', 'C E G'], ['i7 iv7', 'C Eb G']]) {
    const played = await recordPiece(piece(seedOf(form)), { bars: 7, during: (engine) => { engine.finish(); } });
    const closing = played.notes.filter((n) => n.track === 'pad' && n.source === 'closing').map((n) => n.midi);
    assert.ok(closing.length, 'no closing chord');
    assert.deepEqual(pcs(closing), named(tonic), form);
  }
});

test('a followed chord is the scale’s own', async () => {
  const played = await recordPiece(piece(seedOf('bII7 bII7')), { bars: 6, during: (engine) => engine.setChordFollow(5) });
  assert.deepEqual(pcs(byChord(played, 'pad')[2]), named('A C E'));
  // Five-note modes count their own degrees: 1 of the major pentatonic is D.
  const five = await recordPiece(piece(seedOf('bII7 bII7'), { mode: 'majorPentatonic' }), { bars: 6, during: (engine) => engine.setChordFollow(1) });
  assert.deepEqual(pcs(byChord(five, 'pad')[2]), named('D F A'));
});

test('Jam takes a written loop onto the player’s chord, pad and bass, in the scale’s own notes', async () => {
  // D minor, struck in every bar from the third, over a loop that stays on Db7.
  const bar = 2.4;
  let held = false;
  const played = await recordPiece(piece(seedOf('bII7 bII7')), {
    bars: 9,
    during: (engine) => { engine.setJam(true); engine.setJamListen('chords'); },
    at: (engine, now) => {
      const into = now % bar;
      const down = now > 2.2 * bar && into > 0.4 && into < 1.8;
      if (down !== held) for (const midi of [62, 65, 69]) (down ? engine.noteOn('melody', midi, 0.7) : engine.noteOff('melody', midi));
      held = down;
    },
  });
  const from = (track, a, b) => pcs(played.notes.filter((n) => n.track === track && !n.live && n.time > a * bar && n.time < b * bar).map((n) => n.midi));
  assert.deepEqual(from('pad', 0, 2), named('Db F Ab Cb'), 'before the player');
  assert.deepEqual(from('pad', 5, 8).filter((n) => !named('D F A C').includes(n)), [], 'the pad under the player');
  assert.ok(from('pad', 5, 8).includes(2));
  assert.deepEqual(from('bass', 5, 8).filter((n) => !named('D A').includes(n)), [], 'the bass under the player');
});

// -- the genre compiler ------------------------------------------------------------

const genre = (language, modes = ['ionian']) => ({
  slug: 'x',
  essence: {
    bpm: [100, 100], modes, timeSignatures: ['4/4'],
    chordLanguage: { harmonicRhythm: [1], extensionBias: 0.5, ...language },
    instrumentation: { perTrack: { pad: { state: 'on' }, bass: { state: 'on' } } },
  },
});

test('the compiler: rows and substitutions as written, no stand-in and no diminished steer', () => {
  const g = genre({
    chordsAs: 'written',
    progressionGrammar: ['iim7b5 V7 Imaj7 vi7'],
    substitutionRules: [{ from: 'V7', to: 'bII7', prob: 1 }, { from: 'VI7', to: 'I', prob: 1 }],
    modeNumerals: { ionian: { ii: 'IV' } },
  });
  const { seed } = compileGenre(g, { rng: mulberry(1) }).harmony;
  assert.deepEqual(seed.map(writtenSymbol), ['iim7b5', 'bII7', 'Imaj7', 'vi7'], 'VI7 is not vi7, so its rule does not fire');
  assert.deepEqual(genreChordFaults(g), []);
  assert.deepEqual(diminishedChordWords(g), []);
  assert.deepEqual(loopInMode(seed, 'locrian', g), { seed, moved: [] });
  // The same chords in every mode, five-note ones included.
  for (const mode of Object.keys(SCALES)) {
    assert.deepEqual(compileGenre({ ...g, essence: { ...g.essence, modes: [mode] } }, { rng: mulberry(1) }).harmony.seed, seed, mode);
  }
});

test('the choice is an override like the rest, and only its two values are taken', () => {
  const g = genre({ progressionGrammar: ['I VI7'] });
  const on = applyGenreOverrides(g, { chordsAs: 'written' });
  assert.equal(on.essence.chordLanguage.chordsAs, 'written');
  assert.equal(g.essence.chordLanguage.chordsAs, undefined);
  assert.equal(applyGenreOverrides(on, { chordsAs: 'scale' }).essence.chordLanguage.chordsAs, 'scale');
  assert.equal(applyGenreOverrides(on, { chordsAs: 'junk' }).essence.chordLanguage.chordsAs, 'written');
});

test('nothing moves without it: stock genres compile the same with chordsAs scale, and carry no written slot', () => {
  const dir = new URL('../src/data/genres/', import.meta.url);
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.json'))) {
    const stock = JSON.parse(readFileSync(new URL(file, dir), 'utf8'));
    for (let s = 1; s <= 40; s += 1) {
      const a = compileGenre(stock, { rng: mulberry(s) });
      assert.deepEqual(compileGenre(applyGenreOverrides(stock, { chordsAs: 'scale' }), { rng: mulberry(s) }), a, file);
      for (const entry of a.harmony.seed) assert.deepEqual(Object.keys(entry), ['degree', 'extension'], file);
    }
    assert.equal(expandProgression(stock, mulberry(1), 'ionian').asWritten, false);
  }
});

test('the blank genre: as written, and its I IV V I plays the same notes either way', async () => {
  const source = readFileSync(new URL('../src/pages/index.astro', import.meta.url), 'utf8');
  const from = source.indexOf('const BLANK_GENRE = Object.freeze(') + 'const BLANK_GENRE = Object.freeze('.length;
  const blank = new Function(`return ${source.slice(from, source.indexOf('\n      });', from))}\n}`)();
  assert.equal(blank.essence.chordLanguage.chordsAs, 'written');
  for (let s = 1; s <= 8; s += 1) {
    const play = async (chordsAs) => {
      const params = compileGenre(applyGenreOverrides(blank, { chordsAs }), { rng: mulberry(s) });
      // Held: a loop that moves picks its next chord differently, which is the point.
      const played = await recordPiece({ ...params, harmony: { ...params.harmony, hookRule: { chance: 0 } } }, { bars: 16, seed: s });
      return played.notes.map((n) => [n.track, n.midi, Math.round(n.time * 1e4), Math.round((n.velocity ?? 0) * 1e4)]);
    };
    const written = await play('written');
    assert.ok(written.length > 60);
    assert.deepEqual(written, await play('scale'), `seed ${s}`);
  }
});

let failures = 0;
for (const [name, fn] of tests) {
  try {
    await fn();
    console.log(`ok   ${name}`);
  } catch (error) {
    failures += 1;
    console.error(`FAIL ${name}\n     ${error.message.split('\n').slice(0, 14).join('\n     ')}`);
  }
}
console.log(`${tests.length - failures}/${tests.length} passed`);
if (failures) process.exit(1);
