/**
 * The walking bass — run with:
 *   node tests/walking-bass-smoke.mjs
 *
 * The line first (src/scripts/walking-bass.js), over thousands of seeds: what it
 * may play and where it must arrive. Then the engine, read from the bass notes
 * it publishes.
 */
import assert from 'node:assert/strict';
import { recordPiece } from './fixtures/genre-equivalence.mjs';
import { walkLine, walkTurns, walkOpening } from '../src/scripts/walking-bass.js';
import { NOTE_SOURCES, SCALES, chordScale, parseWrittenChord, sanitiseParams } from '../src/scripts/ambient-engine.js';

// A visible tab: a hidden one plans further ahead.
globalThis.document = { hidden: false, addEventListener() {}, removeEventListener() {} };

const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const pc = (n) => ((n % 12) + 12) % 12;
const LOW = 28;
const HIGH = 55;

// -- the line ----------------------------------------------------------------------

const fold = (root) => { let m = 36 + root; while (m > HIGH) m -= 12; return m; };
const chordOn = (scale, degree, key = 0) => {
  const at = (step) => pc(key + scale[(degree + step) % scale.length]);
  const seven = scale.length === 7;
  const tones = seven ? [at(0), at(2), at(4)] : [at(0), at(1), at(3)];
  const fifth = pc(tones[2] - tones[0]);
  return { root: fold(tones[0]), scale: scale.map((s) => pc(s + key)), tones, fifth: fifth >= 6 && fifth <= 8 ? fifth : 0 };
};
/** Every case: a scale, two of its degrees, a length in beats, a seed. */
function* cases(seeds) {
  const scales = [SCALES.ionian, SCALES.aeolian, SCALES.phrygian, SCALES.blues, SCALES.majorPentatonic, SCALES.wholeTone]
    .filter(Boolean).map((s) => s.map(Number));
  assert.ok(scales.length >= 5, 'the scales are there to test on');
  let seed = 0;
  for (let i = 0; i < seeds; i += 1) {
    seed += 7919;
    const scale = scales[i % scales.length];
    const degree = (i * 3) % scale.length;
    const next = (i * 5 + 1) % scale.length;
    const key = i % 12;
    yield { seed, count: 1 + (i % 9), chord: chordOn(scale, degree, key), into: chordOn(scale, next, key) };
  }
}
const walk = (c, over = {}) => walkLine({
  seed: c.seed, count: c.count, start: c.chord.root, target: c.into.root, chord: c.chord, targetFifth: c.into.fifth, low: LOW, high: HIGH, ...over,
});

test('6000 lines: in range, root first, chord scale between, no repeats, no leap over an octave', () => {
  let moves = 0;
  let steps = 0;
  let turns = 0;
  for (const c of cases(6000)) {
    const { line, leads } = walk(c, { slide: (c.seed % 3) / 2 });
    const what = `seed ${c.seed}: ${line} into ${c.into.root}`;
    assert.equal(line.length, c.count, what);
    assert.equal(line[0], c.chord.root, what);
    assert.equal(leads, c.count > 1, what);
    line.forEach((midi, i) => {
      assert.ok(Number.isInteger(midi) && midi >= LOW && midi <= HIGH, what);
      if (i > 0 && i < c.count - 1) assert.ok(c.chord.scale.includes(pc(midi)), `off the chord's scale, ${what}`);
      if (i === 0) return;
      const d = Math.abs(midi - line[i - 1]);
      assert.ok(d > 0, `a note twice running, ${what}`);
      assert.ok(d <= 12, `a leap of ${d}, ${what}`);
      if (i < c.count - 1) { moves += 1; if (d <= 4) steps += 1; }
      if (i > 1 && Math.sign(midi - line[i - 1]) !== Math.sign(line[i - 1] - line[i - 2])) turns += 1;
    });
    if (c.count === 1) continue;
    const last = line[c.count - 1];
    const away = last - c.into.root;
    assert.ok(away !== 0, `the arrival is played twice, ${what}`);
    assert.ok([1, 2].includes(Math.abs(away)) || (c.into.fifth && [c.into.fifth, c.into.fifth - 12].includes(away)), `the last beat is ${away} from the next root, ${what}`);
  }
  assert.ok(steps / moves > 0.8, `mostly stepwise: ${steps} of ${moves}`);
  assert.ok(turns / moves < 0.55, `one direction at a time: ${turns} turns in ${moves}`);
});

test('Slide in: at 100 the last beat is always a semitone away, at 0 a scale step is one of the chord’s own', () => {
  for (const c of cases(3000)) {
    if (c.count < 2) continue;
    const slid = walk(c, { slide: 1 }).line.at(-1);
    assert.equal(Math.abs(slid - c.into.root), 1, `seed ${c.seed}: ${slid} into ${c.into.root}`);
  }
  // C major, IV into V: F's scale has both neighbours of G a whole tone away.
  for (let seed = 1; seed < 500; seed += 1) {
    const last = walk({ seed, count: 4, chord: chordOn(SCALES.ionian, 3), into: chordOn(SCALES.ionian, 4) }).line.at(-1);
    assert.ok(![42, 44].includes(last), `seed ${seed}: a semitone, ${last}, with Slide in at 0`);
  }
});

test('Skips add notes and change none; each is another note than its neighbours', () => {
  let some = 0;
  for (const c of cases(3000)) {
    const plain = walk(c, { slide: 0.5 });
    const all = walk(c, { slide: 0.5, skips: 1 });
    assert.deepEqual(plain.skips, []);
    assert.deepEqual(all.line, plain.line, `seed ${c.seed}`);
    for (const { before, midi } of all.skips) {
      some += 1;
      assert.ok(midi >= LOW && midi <= HIGH && c.chord.scale.includes(pc(midi)));
      assert.notEqual(midi, all.line[before - 1]);
      assert.notEqual(midi, all.line[before] ?? c.into.root);
    }
  }
  assert.ok(some > 10000, `${some} skips`);
});

test('a chord going on: later bars open on root, third or fifth, reached by the scale; the same seed is the same line', () => {
  const heard = new Set();
  for (const c of cases(3000)) {
    const open = (barsIn) => walkOpening({ seed: c.seed + barsIn, chord: c.chord, barsIn, low: LOW, high: HIGH });
    assert.equal(open(0), c.chord.root);
    assert.equal(open(2), c.chord.root);
    const second = open(1);
    assert.ok(second >= LOW && second <= HIGH && c.chord.tones.includes(pc(second)));
    heard.add(c.chord.tones.indexOf(pc(second)));
    const on = { target: second, arrives: false };
    const { line, leads } = walk(c, on);
    assert.equal(leads, false);
    assert.notEqual(line.at(-1), c.count > 1 ? second : null);
    assert.ok(line.every((midi) => c.chord.scale.includes(pc(midi)) || !c.chord.scale.includes(pc(c.chord.root))), `seed ${c.seed}: ${line}`);
    assert.deepEqual(walk(c, on), walk(c, on));
  }
  assert.equal(heard.size, 3, 'root, third and fifth are all used');
});

// -- the engine --------------------------------------------------------------------

const slot = (text) => { const c = parseWrittenChord(text); return { degree: c.degree, extension: 0, root: c.root, quality: c.quality }; };
const quiet = { state: 'off' };
const steady = { state: 'on', randomness: 0.3, dissonance: 0, timing: 0, octaveWander: 0, voiceWander: 0 };
const LOOP = ['ii7', 'V7', 'Imaj7', 'VI7b9'];
const piece = ({ bass = {}, loop = LOOP, harmony = {}, tracks = {}, ...over } = {}) => sanitiseParams({
  mode: 'ionian', root: 'C', structure: 'drone', bpm: 120, swing: 0, complexity: 0.4, repetition: 1, timeSignature: '4/4', ...over,
  harmony: { rhythm: 1, seed: loop.map(slot), hookRule: { chance: 0, when: 'pass', pool: [], order: 'weight' }, ...harmony },
  tracks: { pad: steady, bass: { ...steady, ...bass }, melody: quiet, arp: quiet, texture: quiet, percussion: quiet, ...tracks },
});
/** The bass bar by bar, from the bar it enters in. */
async function basslines(params, options = {}) {
  const played = await recordPiece(params, { bars: 13, seed: 1, ...options });
  const bass = played.notes.filter((n) => n.track === 'bass').sort((a, b) => a.time - b.time);
  const out = [];
  for (let i = 0; i + 1 < played.bars.length; i += 1) {
    const [from, to] = [played.bars[i].time, played.bars[i + 1].time];
    out.push({ index: i, from, to, notes: bass.filter((n) => n.time >= from - 1e-6 && n.time < to - 1e-6) });
  }
  const first = out.findIndex((b) => b.notes.length);
  return { ...played, bass, lines: out.slice(first).map((b) => ({ ...b, beats: b.notes.map((n) => +((n.time - b.from) / (60 / params.bpm)).toFixed(3)) })) };
}
const major = [0, 2, 4, 5, 7, 9, 11];
// Each chord's root and scale: C major's own notes, and for A7b9 its C# and Bb.
const CHORDS = [[2, major], [7, major], [0, major], [9, [9, 10, 1, 2, 4, 5, 7]]];
const near = (from, root) => [1, 2].includes(Math.abs(from - root)) || [7, -5].includes(from - root);

test('Dm7 G7 Cmaj7 A7b9 at Walk 100: every beat, every root on its downbeat, every change led into', async () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    const { lines } = await basslines(piece({ bass: { walking: 1, randomness: 0, walkingSlide: 0.4 } }), { seed });
    for (const [i, bar] of lines.entries()) {
      const [root, scale] = CHORDS[bar.index % 4];
      const text = `seed ${seed}, bar ${bar.index}: ${bar.notes.map((n) => n.midi)}`;
      assert.deepEqual(bar.beats, [0, 1, 2, 3], text);
      assert.equal(pc(bar.notes[0].midi), root, text);
      for (const n of bar.notes.slice(1, 3)) assert.ok(scale.includes(pc(n.midi)), text);
      assert.deepEqual(bar.notes.map((n) => n.source), ['walk', 'walk', 'walk', 'walk-in'], text);
      // Detached: over before the next begins.
      for (const n of bar.notes) assert.ok(n.duration > 0.25 && n.duration < 0.5, `${n.duration} s long, ${text}`);
      if (lines[i + 1]) assert.ok(near(bar.notes[3].midi, lines[i + 1].notes[0].midi), `into ${lines[i + 1].notes[0].midi}, ${text}`);
    }
    assert.ok(lines.length > 9);
  }
  for (const source of ['walk', 'walk-in', 'walk-skip']) assert.ok(NOTE_SOURCES.bass.includes(source));
});

test('Walk 0 is the old bass, and Walk 100 moves no other track', async () => {
  const full = { pad: steady, melody: steady, arp: steady, percussion: steady };
  const all = async (bass) => (await recordPiece(piece({ bass, tracks: full }), { bars: 12, seed: 3 })).notes;
  const none = await all({});
  assert.deepEqual(await all({ walking: 0, walkingSlide: 1, walkingSkips: 1 }), none);
  const walked = await all({ walking: 1 });
  const others = (notes) => notes.filter((n) => n.track !== 'bass').map((n) => [n.track, n.midi, n.time, n.velocity, n.duration]);
  assert.deepEqual(others(walked), others(none));
  assert.notDeepEqual(walked, none);
});

test('the same seed is the same line; another seed is another', async () => {
  const line = async (seed) => (await basslines(piece({ bass: { walking: 1, walkingSlide: 0.5, walkingSkips: 0.5 } }), { seed })).bass.map((n) => [n.midi, n.time, n.velocity]);
  assert.deepEqual(await line(4), await line(4));
  assert.notDeepEqual(await line(4), await line(5));
});

test('Walk 50: each chord is walked whole or grooved whole', async () => {
  let walked = 0;
  let grooved = 0;
  for (const seed of [1, 2, 3, 4]) {
    for (const bar of (await basslines(piece({ bass: { walking: 0.5 } }), { seed })).lines) {
      const of = bar.notes.filter((n) => n.source.startsWith('walk')).length;
      assert.ok(of === 0 || (of === 4 && bar.notes.length === 4), `bar ${bar.index}: ${bar.notes.map((n) => n.source)}`);
      if (of) walked += 1; else grooved += 1;
    }
  }
  assert.ok(walked > 8 && grooved > 8, `${walked} walked, ${grooved} grooved`);
});

test('two chords in a bar: root and approach, twice', async () => {
  const { lines } = await basslines(piece({ bass: { walking: 1 }, harmony: { beats: 2 } }));
  for (const [i, bar] of lines.entries()) {
    const notes = bar.notes.map((n) => n.midi);
    assert.deepEqual(bar.beats, [0, 1, 2, 3], `${notes}`);
    assert.deepEqual([pc(notes[0]), pc(notes[2])], bar.index % 2 ? [0, 9] : [2, 7], `bar ${bar.index}: ${notes}`);
    assert.ok(near(notes[1], notes[2]), `${notes}`);
    if (lines[i + 1]) assert.ok(near(notes[3], lines[i + 1].notes[0].midi), `${notes}`);
  }
});

test('one chord a beat: roots', async () => {
  const { lines } = await basslines(piece({ bass: { walking: 1 }, harmony: { beats: 1 } }));
  for (const bar of lines) assert.deepEqual(bar.notes.map((n) => pc(n.midi)), [2, 7, 0, 9], `bar ${bar.index}`);
});

test('every metre walks its own beats', async () => {
  for (const [metre, beats] of [['3/4', [0, 1, 2]], ['5/4', [0, 1, 2, 3, 4]], ['6/8', [0, 1.5]], ['7/8', [0, 1, 2]], ['9/8', [0, 1.5, 3]], ['2/4', [0, 1]],
    ['2/2', [0, 2]], ['5/16', [0, 0.5]], ['12/16', [0, 0.75, 1.5, 2.25]], ['4/4+3/4', null]]) {
    const params = piece({ bass: { walking: 1 }, timeSignature: metre });
    assert.equal(params.timeSignature, metre, 'a metre the engine has');
    const { lines } = await basslines(params);
    for (const [i, bar] of lines.entries()) {
      assert.deepEqual(bar.beats, beats ?? (bar.index % 2 ? [0, 1, 2] : [0, 1, 2, 3]), `${metre}, bar ${bar.index}`);
      assert.equal(pc(bar.notes[0].midi), CHORDS[bar.index % 4][0], `${metre}, bar ${bar.index}`);
      if (lines[i + 1]) assert.ok(near(bar.notes.at(-1).midi, lines[i + 1].notes[0].midi), `${metre}, bar ${bar.index}`);
    }
  }
});

test('a chord of four bars: no note twice running, a chord tone on each downbeat, one arrival', async () => {
  const { lines } = await basslines(piece({ bass: { walking: 1 }, harmony: { rhythm: 4 } }));
  const triads = [[2, 5, 9], [7, 11, 2], [0, 4, 7], [9, 1, 4]];
  const all = lines.flatMap((b) => b.notes);
  all.forEach((n, i) => { if (i) assert.notEqual(n.midi, all[i - 1].midi, `note ${i}`); });
  for (const bar of lines) {
    const chord = Math.floor(bar.index / 4) % 4;
    assert.ok(triads[chord].includes(pc(bar.notes[0].midi)), `bar ${bar.index}: ${bar.notes[0].midi}`);
    if (bar.index % 4 === 0) assert.equal(pc(bar.notes[0].midi), triads[chord][0]);
    assert.equal(bar.notes[3].source, bar.index % 4 === 3 ? 'walk-in' : 'walk', `bar ${bar.index}`);
  }
});

test('swing: skips fall late, on the off-beat; the beats stay', async () => {
  for (const [swing, at] of [[0, 0.5], [1, null]]) {
    const { lines } = await basslines(piece({ swing, bass: { walking: 1, walkingSkips: 1 } }));
    let skips = 0;
    for (const bar of lines) for (const [i, n] of bar.notes.entries()) {
      const off = +(bar.beats[i] % 1).toFixed(3);
      if (n.source !== 'walk-skip') { assert.equal(off, 0); continue; }
      skips += 1;
      if (at !== null) assert.equal(off, at); else assert.ok(off > 0.6 && off < 0.8, `at ${off} of the beat`);
    }
    assert.ok(skips > 20, `${skips} skips`);
  }
});

test('Holds, Ghosts and Triplets: each on its own draws, none over the note into the next chord', async () => {
  let seen = [0, 0, 0];
  for (const c of cases(600)) {
    const { line } = walk(c);
    const all = { seed: c.seed, line, target: c.into.root, chord: c.chord, low: LOW, high: HIGH };
    const none = walkTurns(all);
    assert.deepEqual([none.held.size, none.ghosts.length, none.runs.length], [0, 0, 0]);
    const held = walkTurns({ ...all, holds: 1 }).held;
    for (const i of held) assert.ok(i + 1 < line.length - 1, 'the last beat is held over');
    const { ghosts } = walkTurns({ ...all, ghosts: 1 });
    for (const g of ghosts) assert.equal(g.midi, line[g.after]);
    const { runs } = walkTurns({ ...all, triplets: 1 });
    for (const r of runs) for (const m of r.midis) assert.ok(c.chord.scale.includes(pc(m)) && m >= LOW && m <= HIGH);
    seen = [seen[0] + held.size, seen[1] + ghosts.length, seen[2] + runs.length];
  }
  assert.ok(seen.every((n) => n > 300), `${seen}`);
  const play = async (bass) => (await basslines(piece({ swing: 0.66, bass: { walking: 1, ...bass } }))).bass;
  const plain = await play({});
  const long = await play({ walkingHolds: 1 });
  const longest = (notes) => Math.max(...notes.map((n) => n.duration));
  assert.ok(long.length < plain.length * 0.8 && longest(long) > longest(plain) * 1.5, 'a held pair is one long note');
  assert.ok((await play({ walkingGhosts: 1 })).length > plain.length * 1.7 && (await play({ walkingTriplets: 1 })).length > plain.length * 2);
});

test('Randomness: a walked line played by a hand, no two notes alike in length; at 0 they are', async () => {
  const lengths = async (randomness) => {
    const { bass } = await basslines(piece({ bass: { walking: 1, randomness } }));
    return new Set(bass.map((n) => n.duration.toFixed(3))).size / bass.length;
  };
  assert.ok(await lengths(0.3) > 0.6, 'the notes are alike');
  assert.ok(await lengths(0) < 0.2, 'Randomness 0 still varies them');
});

test('steps written by hand win over Walk', async () => {
  const steps = Array.from({ length: 16 }, (_, i) => ({ on: i === 0 || i === 6, prob: 1, vmin: 0.7, vmax: 0.7 }));
  const { lines } = await basslines(piece({ bass: { walking: 1, sequencer: { mode: 'manual', slots: 16, steps }, sequencers: [{ mode: 'manual', steps, hand: true }] } }));
  for (const bar of lines.slice(1)) assert.ok(bar.notes.length && bar.notes.every((n) => n.source === 'step'), `bar ${bar.index}: ${bar.notes.map((n) => n.source)}`);
});

test('Jam moving the chord mid-bar: the walk goes on over the new chord, every beat, no note cut or doubled', async () => {
  for (const hidden of [false, true]) for (const [at, seed] of [[5.3, 1], [6.3, 2], [6.8, 3], [9.3, 4]]) {
    globalThis.document.hidden = hidden;
    const landed = [];
    let down = false;
    const params = piece({ bpm: 60, bass: { walking: 1, walkingSkips: 0.5 }, harmony: { rhythm: 4 } });
    const { bass, bars, notes } = await recordPiece(params, {
      bars: 5, seed, step: 0.02,
      during: (engine) => { engine.setJam(true); engine.on('jam', (e) => landed.push(e)); },
      at: (engine, now) => { if (!down && now >= at) { down = true; for (const m of [49, 53, 56, 59]) engine.noteOn('melody', m, 0.7); } },
    }).then((r) => ({ ...r, bass: r.notes.filter((n) => n.track === 'bass') }));
    globalThis.document.hidden = false;
    const what = `${hidden ? 'hidden' : 'visible'}, played at ${at}`;
    const land = landed.find((e) => e.following);
    assert.ok(land, `the band never followed, ${what}`);
    // The last word on each moment: what a moved note replaces was withdrawn.
    const final = new Map();
    for (const n of bass) final.set(n.time.toFixed(3), n);
    const line = [...final.values()].filter((n) => n.time >= land.time - 1e-3 && n.time < bars.at(-1).time - 1e-3).sort((a, b) => a.time - b.time);
    const beats = line.filter((n) => n.source !== 'walk-skip');
    assert.equal(pc(beats[0].midi), 1, `the first beat is Db, ${what}: ${line.map((n) => n.midi)}`);
    const scale = new Set(chordScale('ionian', 1, '7', 1).map(pc));
    line.forEach((n, i) => {
      const led = n.source === 'walk-in';
      assert.ok(scale.has(pc(n.midi)) || led, `${n.midi} at ${n.time} is off Db7, ${what}: ${line.map((x) => x.midi)}`);
      assert.ok(n.source.startsWith('walk'), n.source);
      if (i) assert.ok(n.time > line[i - 1].time + 0.1, `two notes at once, ${what}`);
    });
    beats.forEach((n, i) => { if (i) assert.ok(Math.abs(n.time - beats[i - 1].time - 1) < 1e-3, `a beat missed at ${n.time}, ${what}`); });
    assert.ok(notes.length);
  }
});

test('a tempo change mid-bar: every beat still once, none past its barline', async () => {
  for (const [from, to] of [[60, 120], [60, 200], [120, 60]]) for (const at of [6.6, 7.3]) {
    let changed = false;
    const params = piece({ bpm: from, bass: { walking: 1, walkingSkips: 1 } });
    const played = await recordPiece(params, {
      bars: 8, seed: 2, step: 0.02, at: (engine, now) => { if (!changed && now >= at) { changed = true; engine.setParams({ bpm: to }); } },
    });
    const bass = played.notes.filter((n) => n.track === 'bass').sort((a, b) => a.time - b.time);
    for (let i = 1; i + 1 < played.bars.length; i += 1) {
      const [a, b] = [played.bars[i].time, played.bars[i + 1].time];
      const bar = bass.filter((n) => n.time >= a - 1e-6 && n.time < b - 1e-6);
      assert.deepEqual(bar.filter((n) => n.source !== 'walk-skip').map((n) => n.source), ['walk', 'walk', 'walk', 'walk-in'], `${from} to ${to} at ${at}, bar ${i}`);
      bar.forEach((n, j) => { if (j) assert.ok(n.time > bar[j - 1].time + 0.02, `${from} to ${to} at ${at}, bar ${i}: two at ${n.time}`); });
    }
  }
});

test('the settings: 0 to 1, kept when not sent, cleared by null, only on the bass', () => {
  const p = sanitiseParams({ tracks: { bass: { walking: 4, walkingSlide: 0.5, walkingSkips: 0 }, melody: { walking: 1 } } });
  assert.deepEqual([p.tracks.bass.walking, p.tracks.bass.walkingSlide], [1, 0.5]);
  assert.ok(!('walkingSkips' in p.tracks.bass) && !('walking' in p.tracks.melody));
  assert.equal(sanitiseParams({ tracks: { bass: { level: 0.4 } } }, p).tracks.bass.walking, 1);
  assert.ok(!('walking' in sanitiseParams({ tracks: { bass: { walking: null } } }, p).tracks.bass));
});

let failed = 0;
for (const [name, fn] of tests) {
  try { await fn(); console.log(`ok   ${name}`); } catch (error) { failed += 1; console.log(`FAIL ${name}\n     ${error.message.split('\n').slice(0, 12).join('\n     ')}`); }
}
console.log(failed ? `walking-bass-smoke: ${failed} of ${tests.length} FAILED` : `walking-bass-smoke: ${tests.length} passed`);
process.exit(failed ? 1 : 0);
