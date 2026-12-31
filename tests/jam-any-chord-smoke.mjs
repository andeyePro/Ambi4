/**
 * Jam plays any chord — run with:
 *   node tests/jam-any-chord-smoke.mjs
 *
 * Two halves. The recogniser (recogniseChord in src/scripts/chord-follow.js):
 * notes in, a chord out, whatever the key. And the engine: with Jam on, a chord
 * of any key moves the whole band on the next beat. Pitches and times are read
 * from the notes the engine publishes, at a slow tempo where a bar is long
 * enough for "the next beat" and "the next bar" to be different answers.
 */
import assert from 'node:assert/strict';
import { recordPiece } from './fixtures/genre-equivalence.mjs';
import * as follow from '../src/scripts/chord-follow.js';
import * as engineModule from '../src/scripts/ambient-engine.js';

// A visible tab, where a note is published only if it will sound. (A hidden
// one plans 2.5 s ahead and moves what it has queued: jam-timing-smoke.)
globalThis.document = { hidden: false, addEventListener() {}, removeEventListener() {} };

const { CHORD_QUALITIES, SCALES, parseWrittenChord, sanitiseParams } = engineModule;
const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const pc = (n) => ((Math.round(n) % 12) + 12) % 12;
const pcs = (list) => [...new Set(list.map(pc))].sort((a, b) => a - b);
const NOTES = { C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, F: 5, 'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, Bb: 10, B: 11, Cb: 11 };
/** "C E G" as notes stacked upward from the octave under middle C. */
const stack = (text, from = 48) => {
  let last = from - 1;
  return text.split(' ').map((n) => { last += 1 + ((NOTES[n] - last - 1) % 12 + 12) % 12; return last; });
};
const named = (text) => pcs(text.split(' ').map((n) => NOTES[n]));

// -- the recogniser --------------------------------------------------------------

const read = (text, root = 'C', mode = 'ionian', current = null) => follow.recogniseChord(stack(text), { root, mode: SCALES[mode], current })?.name ?? null;
const semis = (id) => [0, ...Object.values(CHORD_QUALITIES[id].tones)].map(pc);

test('every quality, on all twelve roots, from every one of its notes', () => {
  // Chords that are the same notes under two names: only the bass says which.
  const twins = new Set(['6', 'm7', 'm6', 'm7b5', 'dim7', '7b5', 'm7#5', 'm7b9', '13', 'sus4']);
  let inversions = 0;
  for (const [id, { stack: steps, tones }] of Object.entries(CHORD_QUALITIES)) {
    for (let root = 0; root < 12; root += 1) {
      const above = steps.map((step) => 48 + root + (step >= 7 ? 12 : 0) + (step % 7 ? tones[step % 7] : 0)).sort((a, b) => a - b);
      const plain = follow.recogniseChord(above, { root: 'C', mode: SCALES.ionian });
      assert.deepEqual([plain?.root, plain?.quality], [root, id], `${id} on ${root}: ${above} read as ${plain?.name}`);
      for (let turn = 1; turn < above.length; turn += 1) {
        const turned = [...above.slice(turn), ...above.slice(0, turn).map((m) => m + 24)];
        const got = follow.recogniseChord(turned, { root: 'C', mode: SCALES.ionian });
        assert.ok(got, `${id} on ${root}, inversion ${turn}: not recognised`);
        if (got.root === root && got.quality === id) { inversions += 1; continue; }
        assert.ok(twins.has(id), `${id} on ${root}, inversion ${turn}, read as ${got.name}`);
        assert.ok(above.every((m) => follow.chordPitches(got).has(pc(m))) || id === 'm7#5', `${id}, inversion ${turn}: ${got.name} leaves out a note`);
      }
    }
  }
  assert.ok(inversions > 500, `${inversions} inversions named their own chord`);
});

test('shells: a root, third and seventh are enough', () => {
  for (const [text, name] of [
    ['C E Bb', 'C7'], ['C E B', 'Cmaj7'], ['D F C', 'Dm7'], ['C Eb B', 'Cmmaj7'], ['Bb C E', 'C7'], ['Db F Cb', 'Db7'],
    ['B D A', 'Bm7b5'], ['C E Bb D', 'C9'], ['C E Bb A', 'C13'], ['E Bb D', 'C9'], ['Bb E A', 'C13'],
  ]) assert.equal(read(text), name, text);
  assert.equal(read('B D A', 'A', 'ionian'), 'Bm7', 'the fifth nobody played is the key’s');
});

test('the lowest note, then the key, then the chord sounding decide between two names', () => {
  assert.equal(read('C E G A'), 'C6');
  assert.equal(read('A C E G'), 'Am7');
  assert.equal(read('D F A B'), 'Dm6');
  assert.equal(read('B D F A'), 'Bm7b5');
  for (const [low, name] of [['B D F Ab', 'Bdim7'], ['D F Ab B', 'Ddim7'], ['F Ab B D', 'Fdim7']]) assert.equal(read(low), name);
  assert.equal(read('B Db F G'), 'G7b5', 'neither root is lowest: the one in the key');
  const c6 = { root: 0, quality: '6', extension: 0 };
  assert.equal(read('E G A C'), 'Am7');
  assert.equal(read('E G A C', 'C', 'ionian', c6), 'C6', 'the chord sounding keeps its name');
});

test('triads with a note added, suspended, diminished and augmented', () => {
  for (const [text, name] of [
    ['F A C', 'F'], ['Eb G Bb', 'Eb'], ['F# A C#', 'F#m'], ['B D F', 'Bdim'], ['C E G#', 'Caug'], ['C F G', 'Csus4'],
    ['G C D F', 'G7sus4'], ['C E G D', 'C'], ['A C E G D', 'Am7'], ['F A C B', 'F'],
  ]) assert.equal(read(text), name, text);
});

test('two notes name a triad of the key; one names nothing', () => {
  assert.equal(read('C E'), 'C');
  assert.equal(read('D F'), 'Dm');
  assert.equal(read('A F'), 'F', 'a sixth is a third turned over');
  assert.equal(read('B D'), 'Bdim');
  assert.equal(read('G D'), 'G');
  assert.equal(read('A E'), 'Am');
  assert.equal(read('G E', 'C', 'ionian', { root: 0, quality: 'maj', extension: 0 }), 'C', 'two notes of the chord sounding');
  for (const none of ['D F#', 'C D', 'B F', 'C']) assert.equal(read(none), null, none);
});

test('a handful of keys is no chord', () => {
  for (const [text, notes] of [['C D E', [60, 62, 64]], ['C D E F', [60, 62, 64, 65]], ['white keys', [60, 62, 64, 65, 67, 69, 71]],
    ['C C# D', [60, 61, 62]], ['C C# D G', [60, 61, 62, 67]], ['E F B', [64, 65, 71]]]) {
    assert.equal(follow.recogniseChord(notes, { root: 'C', mode: SCALES.ionian }), null, text);
  }
});

test('names are spelled for the key', () => {
  for (const [text, root, mode, name] of [
    ['Db F Ab Cb', 'C', 'ionian', 'Db7'], ['F# A C E', 'C', 'ionian', 'F#m7b5'], ['Gb Bb Db', 'F', 'ionian', 'Gb'], ['Gb Bb Db', 'Bb', 'ionian', 'Gb'],
    ['C# E G#', 'E', 'ionian', 'C#m'], ['F# A C#', 'D', 'ionian', 'F#m'], ['C# E G#', 'C#', 'aeolian', 'C#m'], ['C# F G#', 'C#', 'ionian', 'Db'],
    ['Eb G Bb', 'C', 'aeolian', 'Eb'], ['Ab C Eb', 'C', 'ionian', 'Ab'],
  ]) assert.equal(read(text, root, mode), name, `${text} in ${root} ${mode}`);
  assert.equal(engineModule.nameWrittenChord(1, '7', { root: 'C', mode: 'ionian', degree: 1 }), 'Db7');
  assert.equal(engineModule.nameWrittenChord(6, '7', { root: 'C', mode: 'ionian', degree: 4 }), 'Gb7', 'bV as written');
  assert.equal(engineModule.nameWrittenChord(1, '7'), 'Db7');
});

// -- the engine ---------------------------------------------------------------------

const BEAT = 1; // 60 bpm
const quiet = { state: 'off' };
const steady = { state: 'on', randomness: 0, dissonance: 0, timing: 0, octaveWander: 0, voiceWander: 0 };
const slow = (over = {}) => sanitiseParams({
  mode: 'ionian', root: 'C', structure: 'drone', bpm: 60, swing: 0, complexity: 0.3, repetition: 1, timeSignature: '4/4',
  ...over,
  harmony: {
    rhythm: 4, seed: [{ degree: 0, extension: -1 }, { degree: 4, extension: -1 }],
    hookRule: { chance: 0, when: 'pass', pool: [], order: 'weight' }, ...(over.harmony || {}),
  },
  tracks: {
    pad: steady, bass: { ...steady, density: 2 }, melody: quiet, arp: quiet, texture: quiet, percussion: quiet, ...(over.tracks || {}),
  },
});

/**
 * Play `params` with Jam on. `hands` is [[notes, on, off], …] in seconds; each
 * entry's notes may carry their own delay as [midi, seconds].
 */
async function jam(params, hands, { bars = 5, listen = null, seed = 1, during = null } = {}) {
  const events = [];
  const queue = hands.flatMap(([notes, on, off]) => notes.map((n) => (Array.isArray(n) ? { midi: n[0], on: on + n[1], off } : { midi: n, on, off })));
  const played = await recordPiece(params, {
    bars, seed, step: 0.02,
    during: (engine) => {
      engine.setJam(true);
      if (listen) engine.setJamListen(listen);
      for (const type of ['jam', 'jamHeard']) engine.on(type, (e) => events.push({ type, at: engine.now(), ...e }));
      during?.(engine);
    },
    at: (engine, now) => {
      for (const n of queue) {
        if (!n.down && now >= n.on - 1e-9) { assert.ok(engine.noteOn('melody', n.midi, 0.7), 'the key did not sound'); n.down = now; }
        else if (n.down && !n.up && now >= n.off - 1e-9) { engine.noteOff('melody', n.midi); n.up = now; }
      }
    },
  });
  const start = played.bars[0].time;
  return {
    ...played, start, events,
    landed: events.filter((e) => e.type === 'jam' && e.following),
    returned: events.filter((e) => e.type === 'jam' && !e.following),
    heard: events.filter((e) => e.type === 'jamHeard'),
    struck: Math.max(...queue.map((n) => n.down ?? 0)),
    track: (name, a, b = Infinity) => played.notes.filter((n) => n.track === name && !n.live && n.time >= a - 1e-6 && n.time < b - 1e-6),
  };
}
/** The band's own chord changes on bars of 4 beats from `start` (a few ms after 0). */
const beatAfter = (played, time) => played.start + Math.ceil((time - played.start - 1e-6) / BEAT) * BEAT;

for (const [what, mode, notes, want, seed] of [
  ['F major over C Lydian', 'lydian', 'F A C', 'F A C'],
  ['Db7 in C major', 'ionian', 'Db F Ab Cb', 'Db F Ab Cb'],
  ['F minor 7 in C major', 'ionian', 'F Ab C Eb', 'F Ab C Eb'],
  ['B diminished', 'ionian', 'B D F', 'B D F'],
  ['Eb major over a pentatonic', 'majorPentatonic', 'Eb G Bb', 'Eb G Bb'],
  ['F7 over the blues scale', 'blues', 'F A C Eb', 'F A C Eb'],
  ['G major over whole tone', 'wholeTone', 'G B D', 'G B D'],
]) {
  test(`${what}, held: pad and bass are on it from the next beat`, async () => {
    // Bar 1 (from 4 s) is one of the four bars the loop's first chord lasts.
    const played = await jam(slow({ mode }), [[stack(notes), 5.3, 60]], { seed: seed ?? 1 });
    const land = played.landed[0];
    assert.ok(land, 'the band never followed');
    const beat = beatAfter(played, played.struck + 0.1);
    assert.ok(Math.abs(land.time - beat) < 1e-6, `it landed at ${land.time}, not on the next beat, ${beat}`);
    assert.ok(land.time - played.struck <= BEAT + 0.13, `${land.time - played.struck} s after the chord`);
    const pad = played.track('pad', beat, played.start + 16);
    const bass = played.track('bass', beat, played.start + 16);
    assert.ok(pad.length && bass.length, `${pad.length} pad notes, ${bass.length} bass notes`);
    assert.ok(Math.abs(pad[0].time - beat) < 1e-6, `the pad struck at ${pad[0].time}`);
    assert.deepEqual(pcs(pad.map((n) => n.midi)), named(want), 'the pad');
    for (const n of bass) assert.ok(named(want).includes(pc(n.midi)), `bass ${n.midi} at ${n.time}`);
    assert.ok(bass.some((n) => pc(n.midi) === NOTES[want.split(' ')[0]]), 'the bass has the root');
    // Named before the band moved.
    assert.ok(played.heard.length === 1 && played.heard[0].at < played.struck + 0.1, `named at ${played.heard[0]?.at}`);
    assert.equal(played.heard[0].name, land.name);
  });
}

test('a chord tapped for 150 ms moves the band, which stays while anything is played and goes back two bars after', async () => {
  const played = await jam(slow({ harmony: { rhythm: 8 } }), [[stack('Db F Ab Cb'), 5.3, 5.45]], { bars: 7 });
  assert.equal(played.landed.length, 1);
  assert.equal(played.landed[0].name, 'Db7');
  assert.equal(played.returned.length, 1, 'it went back once');
  const back = played.returned[0].time;
  // Let go at 5.45: the first barline at least two bars on is bar 4's.
  assert.ok(Math.abs(back - (played.start + 16)) < 1e-6, `back at ${back}`);
  const during = played.track('pad', played.landed[0].time, back);
  assert.deepEqual(pcs(during.map((n) => n.midi)), named('Db F Ab Cb'));
  // The loop's own chord still had bars to run: it is struck again there and then.
  const after = played.track('pad', back, back + 4);
  assert.deepEqual(pcs(after.map((n) => n.midi)), named('C E G'), 'the loop’s own chord');
  for (const n of played.track('bass', back, back + 4)) assert.ok(named('C G').includes(pc(n.midi)), `bass ${n.midi} after going back`);
});

test('a chord held ten bars stays ten bars, and the loop’s clock runs on underneath', async () => {
  const loop = { harmony: { rhythm: 1, seed: [0, 3, 4, 5].map((degree) => ({ degree, extension: -1 })) } };
  const own = await recordPiece(slow(loop), { bars: 15, step: 0.02 });
  const played = await jam(slow(loop), [[stack('Eb G Bb'), 5.3, 45.3]], { bars: 15 });
  const from = played.landed[0].time;
  assert.equal(played.landed.length, 1);
  assert.deepEqual(pcs(played.track('pad', from, 45.3).map((n) => n.midi)), named('Eb G Bb'));
  for (const n of played.track('bass', from, 45.3)) assert.ok(named('Eb Bb').includes(pc(n.midi)), `bass ${n.midi} at ${n.time}`);
  const back = played.returned[0].time;
  assert.ok(back >= 45.3 + 8 && back < 45.3 + 12.1, `held to 45.3 s, back at ${back}`);
  const names = (list) => list.filter((c) => c.time >= back - 1e-6).map((c) => [c.bar, c.name]);
  assert.ok(names(played.chords).length >= 2);
  assert.deepEqual(names(played.chords), names(own.chords).slice(0, names(played.chords).length));
});

test('the same chord struck again does not strike the band again', async () => {
  const again = [5.3, 6.4, 7.6, 8.7, 10.2].map((at) => [stack('Db F Ab Cb'), at, at + 0.3]);
  const once = await jam(slow(), [again[0]], { bars: 3 });
  const played = await jam(slow(), again, { bars: 3 });
  assert.deepEqual(played.landed.map((e) => e.name), ['Db7']);
  assert.deepEqual(played.heard.map((e) => e.name), ['Db7']);
  const strikes = (run) => run.track('pad', run.landed[0].time, run.start + 12).map((n) => [n.midi, +n.time.toFixed(3)]);
  assert.deepEqual(strikes(played), strikes(once));
  // Nor does the chord the band is on already.
  const own = await jam(slow(), [[stack('C E G'), 5.3, 9]], { bars: 3 });
  assert.equal(own.landed[0]?.name, 'C');
  assert.equal(own.track('pad', 5.3, own.start + 12).length, 0);
});

test('every beat of the bar will do', async () => {
  for (const [at, beat] of [[4.3, 5], [5.3, 6], [6.3, 7], [7.3, 8]]) {
    const played = await jam(slow(), [[stack('Ab C Eb'), at, 60]], { bars: 3 });
    const land = played.landed[0].time - played.start;
    assert.ok(Math.abs(land - beat) < 1e-6, `struck at ${at}, landed at ${land}`);
    const pad = played.track('pad', played.start + beat);
    assert.ok(Math.abs(pad[0].time - played.start - beat) < 1e-6, `the pad struck at ${pad[0].time}`);
  }
});

test('a rolled chord is one chord', async () => {
  for (const gap of [0.04, 0.07, 0.12]) {
    const notes = stack('C Eb G Bb').map((midi, i) => [midi, i * gap]);
    const played = await jam(slow(), [[notes, 5.2, 60]], { bars: 3 });
    assert.deepEqual(played.landed.map((e) => e.name), ['Cm7'], `${gap} s between the fingers`);
    assert.deepEqual(played.heard.map((e) => e.name), ['Cm7'], `${gap} s between the fingers, as named`);
  }
});

test('melody, arp, texture and an added track go with the pad and the bass', async () => {
  const grid = { mode: 'manual', weights: [1], steps: Array.from({ length: 16 }, () => ({ on: true, prob: 1, vmin: 0.6, vmax: 0.8 })) };
  for (const [mode, text] of [['ionian', 'Db7'], ['lydian', 'F'], ['majorPentatonic', 'Eb'], ['blues', 'A7'], ['wholeTone', 'G'], ['wholeTone', 'Dm7b5']]) {
    const chord = follow.recogniseChord(stack({ Db7: 'Db F Ab Cb', F: 'F A C', Eb: 'Eb G Bb', A7: 'A C# E G', G: 'G B D', Dm7b5: 'D F Ab C' }[text]), { root: 'C', mode: SCALES[mode] });
    const scale = pcs(engineModule.chordScale(mode, chord.root, chord.quality));
    const tones = [...follow.chordPitches(chord)];
    const heard = { melody: 0, arp: 0, texture: 0, user: 0 };
    for (let seed = 1; seed <= 3; seed += 1) {
      const params = slow({
        mode, complexity: 0.8,
        userTracks: [{ id: 'user1', label: 'LEAD', family: 'melodic', voiceSet: 'pad' }],
        tracks: { melody: steady, arp: steady, texture: { ...steady, density: 2 }, user1: { ...steady, sequencers: [grid] } },
      });
      const user = params.userTracks[0].id;
      const played = await jam(params, [[[...tones].map((p) => 60 + p).sort((a, b) => a - b), 21.3, 60]], { bars: 9, seed, listen: 'chords' });
      const from = played.landed[0].time;
      assert.ok(from - played.struck <= BEAT + 0.13);
      for (const track of ['melody', 'arp', 'texture', user]) {
        for (const n of played.track(track, from)) {
          assert.ok((track === 'arp' ? tones : scale).includes(pc(n.midi)), `${track} over ${chord.name} in ${mode}: ${n.midi} at ${n.time}`);
          heard[track === user ? 'user' : track] += 1;
        }
      }
    }
    for (const [track, n] of Object.entries(heard)) assert.ok(n > 6, `${track} over ${text} in ${mode} played ${n} notes`);
  }
});

test('chords in beats: the player’s chord takes the bar from its beat, and the loop comes back in step', async () => {
  const loop = { harmony: { rhythm: 1, beats: 1, seed: [0, 3, 4, 5].map((degree) => ({ degree, extension: -1 })) } };
  const own = await recordPiece(slow(loop), { bars: 6, step: 0.02 });
  const played = await jam(slow(loop), [[stack('Db F Ab Cb'), 5.3, 5.5]], { bars: 6 });
  const from = played.landed[0].time;
  const back = played.returned[0].time;
  assert.ok(Math.abs(from - played.start - 6) < 1e-6, `landed at ${from}`);
  const pad = played.track('pad', from, back);
  assert.ok(Math.abs(pad[0].time - from) < 1e-6, `the pad struck at ${pad[0].time}`);
  assert.deepEqual(pcs(pad.map((n) => n.midi)), named('Db F Ab Cb'));
  assert.ok(!pad.some((n) => n.time > from + 1e-6 && n.time < played.start + 8 - 1e-6), 'one chord, not one a beat');
  for (const n of played.track('bass', from, back)) assert.ok(named('Db Ab').includes(pc(n.midi)), `bass ${n.midi} at ${n.time}`);
  const names = (list) => list.filter((c) => c.time >= back - 1e-6).map((c) => [c.bar, c.beat, c.name]);
  assert.ok(names(played.chords).length >= 4);
  assert.deepEqual(names(played.chords), names(own.chords).slice(0, names(played.chords).length));
});

test('a written loop hands over to the player and takes itself back', async () => {
  const seed = ['ii7', 'bII7'].map((token) => { const c = parseWrittenChord(token); return { degree: c.degree, extension: 0, root: c.root, quality: c.quality }; });
  const played = await jam(slow({ harmony: { rhythm: 1, seed } }), [[stack('E G# B'), 5.3, 5.5]], { bars: 6 });
  assert.deepEqual(played.landed.map((e) => e.name), ['E']);
  assert.deepEqual(pcs(played.track('pad', played.landed[0].time, played.returned[0].time).map((n) => n.midi)), named('E G# B'));
  assert.ok(played.chords.slice(-1)[0].name.match(/^(Dm7|Db7)$/));
});

test('what is no chord leaves the band alone, and says so', async () => {
  const played = await jam(slow(), [[[60, 61, 62, 63], 5.3, 7]], { bars: 3 });
  const own = await recordPiece(slow(), { bars: 3, step: 0.02 });
  assert.equal(played.landed.length, 0);
  assert.deepEqual(played.heard.map((e) => e.name), [null]);
  const sound = (list) => list.filter((n) => !n.live).map((n) => [n.track, n.midi, +n.time.toFixed(3)]);
  assert.deepEqual(sound(played.notes), sound(own.notes));
});

test('a tune over a held chord does not move the band; its seventh does', async () => {
  const over = [[[72], 7.4, 7.9], [[74], 8.4, 8.9], [[81], 9.4, 9.9], [[79], 10.4, 10.9]];
  const played = await jam(slow(), [[stack('F A C'), 5.3, 60], ...over], { bars: 4 });
  assert.deepEqual(played.landed.map((e) => e.name), ['F']);
  const seventh = await jam(slow(), [[stack('F A C'), 5.3, 60], [[63], 8.4, 60]], { bars: 4 });
  assert.deepEqual(seventh.landed.map((e) => e.name), ['F', 'F7']);
});

test('after a chord, one held note is the chord of the key built on it', async () => {
  const played = await jam(slow(), [[stack('Db F Ab'), 5.3, 5.5], [[67], 9.3, 60]], { bars: 6, listen: 'chords' });
  assert.deepEqual(played.landed.map((e) => e.name), ['Db', 'G']);
});

test('while it hears a line, three notes struck together are still a chord; a line of single notes is not', async () => {
  const line = [[[62], 4.1, 5.9], [[65], 6.1, 6.9], [[69], 7.1, 7.9], [[67], 8.1, 9.4]];
  const played = await jam(slow(), [...line, [stack('Db F Ab'), 10.3, 60]], { bars: 4 });
  assert.equal(played.landed[0].listen, 'melody');
  const chord = played.landed.find((e) => e.listen === 'chords');
  assert.equal(chord?.name, 'Db');
  assert.ok(Math.abs(chord.time - played.start - 11) < 1e-6, `it landed at ${chord.time}`);
});

test('Jam on in the middle of a bar, a chord already down: the next beat', async () => {
  let on = false;
  const events = [];
  const played = await recordPiece(slow(), {
    bars: 3, step: 0.02,
    during: (engine) => engine.on('jam', (e) => events.push(e)),
    at: (engine, now) => {
      if (now < 5.3 || on) return;
      for (const midi of stack('Ab C Eb')) engine.noteOn('melody', midi, 0.7);
      engine.setJam(true);
      on = true;
    },
  });
  assert.equal(events[0]?.name, 'Ab');
  assert.ok(Math.abs(events[0].time - played.bars[0].time - 6) < 1e-6, `it landed at ${events[0].time}`);
});

test('Jam off gives the band its own chord back at the next bar', async () => {
  let off = false;
  const played = await recordPiece(slow({ harmony: { rhythm: 8 } }), {
    bars: 5, step: 0.02,
    during: (engine) => engine.setJam(true),
    at: (engine, now) => {
      if (now > 5.3 && now < 5.33) for (const midi of stack('Ab C Eb')) engine.noteOn('melody', midi, 0.7);
      if (now > 9.5 && !off) { engine.allNotesOff(); engine.setJam(false); off = true; }
    },
  });
  const at = (a, b) => pcs(played.notes.filter((n) => n.track === 'pad' && n.time > a && n.time < b).map((n) => n.midi));
  assert.deepEqual(at(5.5, 9), named('Ab C Eb'));
  assert.deepEqual(at(9.6, 14), named('C E G'));
});

test('a change of key leaves the player’s chord where it is', async () => {
  let moved = false;
  const played = await jam(slow({ harmony: { rhythm: 1 } }), [[stack('F A C'), 5.3, 60]], {
    bars: 5,
    during: (engine) => engine.on('bar', (e) => { if (e.bar === 2 && !moved) { moved = true; engine.setParams({ root: 'D' }); } }),
  });
  assert.ok(moved);
  assert.deepEqual(pcs(played.track('pad', played.start + 12).map((n) => n.midi)), named('F A C'));
});

test('a step with a stated pitch keeps it', async () => {
  const steps = Array.from({ length: 16 }, (_, i) => ({ on: i % 4 === 0, prob: 1, vmin: 0.6, vmax: 0.8, midi: 36 }));
  const params = slow({ tracks: { bass: { ...steady, sequencers: [{ mode: 'manual', weights: [1], steps }] } } });
  const played = await jam(params, [[stack('Db F Ab'), 5.3, 60]], { bars: 4 });
  assert.equal(played.landed.length, 1);
  assert.deepEqual([...new Set(played.track('bass', 5).map((n) => n.midi))], [36]);
});

test('Match how busily I play: off, loud playing lifts nothing; on by default', async () => {
  const lift = async (set) => {
    let done = -1;
    let most = 0;
    await recordPiece(slow({ bpm: 120 }), {
      bars: 6, during: (engine) => { engine.setJam(true); assert.equal(engine.getResolved().jamDynamics, true); if (set) engine.setJamDynamics(false); },
      at: (engine, now) => {
        const slot = Math.floor(now / 0.25);
        if (slot !== done) { done = slot; engine.noteOff('melody', 64); engine.noteOn('melody', 64, 1); }
        most = Math.max(most, Math.abs(engine.getJam().lift));
      },
    });
    return most;
  };
  assert.ok(await lift(false) > 0.1);
  assert.equal(await lift(true), 0);
});

let failures = 0;
for (const [name, fn] of tests) {
  try {
    await fn();
    console.log(`ok   ${name}`);
  } catch (error) {
    failures += 1;
    console.error(`FAIL ${name}\n     ${String(error.message).split('\n').slice(0, 14).join('\n     ')}`);
  }
}
console.log(`\n${tests.length - failures}/${tests.length} passed`);
process.exit(failures ? 1 : 0);
