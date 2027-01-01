/**
 * Blue notes, bars left free and a chord rhythm — run with:
 *   node tests/blues-smoke.mjs
 *
 * The three settings the Blues genre is made with, read from the notes the
 * engine publishes, then the genre itself, chorus by chorus.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mulberry, recordPiece } from './fixtures/genre-equivalence.mjs';
import { SCALES, cleanStabs, parseWrittenChord, sanitiseParams } from '../src/scripts/ambient-engine.js';
import { applyGenreOverrides, compileGenre } from '../src/scripts/genre-compiler.js';

// A visible tab: a hidden one plans further ahead.
globalThis.document = { hidden: false, addEventListener() {}, removeEventListener() {} };
const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const pc = (n) => ((n % 12) + 12) % 12;

import { cleanScaleCents, MELODY_SCALES } from '../src/scripts/melody-scales.js';
const slot = (text) => { const c = parseWrittenChord(text); return { degree: c.degree, extension: 0, root: c.root, quality: c.quality }; };
const off = { state: 'off' };
const steady = { state: 'on', randomness: 0.3, dissonance: 0, timing: 0, octaveWander: 0, voiceWander: 0, entersAt: 0 };
const piece = (tracks, over = {}) => sanitiseParams({
  mode: 'ionian', root: 'C', structure: 'drone', bpm: 120, swing: 0, complexity: 0.5, repetition: 1, timeSignature: '4/4', ...over,
  harmony: { rhythm: 1, seed: ['I7', 'IV7', 'II7', 'V7'].map(slot), hookRule: { chance: 0, when: 'pass', pool: [], order: 'weight' } },
  tracks: { pad: off, bass: off, melody: off, arp: off, texture: off, percussion: off, ...tracks },
});
/** One track bar by bar: `[{ midi, beat, source, duration }]` for each. */
async function barsOf(params, track, { bars = 16, seed = 1 } = {}) {
  const played = await recordPiece(params, { bars: bars + 1, seed });
  const beat = 60 / params.bpm;
  return played.bars.slice(0, bars).map(({ time }, i) => played.notes
    .filter((n) => n.track === track && n.time >= time - 0.02 && n.time < played.bars[i + 1].time - 0.02)
    .map((n) => ({ midi: n.midi, beat: +((n.time - time) / beat).toFixed(3), source: n.source, duration: n.duration / beat })));
}

const PIANO = SCALES.blues.map((s) => s * 100);
const SUNG = MELODY_SCALES.find((s) => s.id === 'sung-blues').cents;
const centsOf = (midi) => Math.round(pc(midi) * 1000) / 10;
test('A melody scale: every melody note is in it, over any chord; without one the line follows the chords', async () => {
  const blues = new Set(SCALES.blues);
  let strange = 0;
  for (const seed of [1, 2, 3, 4]) {
    const blue = (await barsOf(piece({ melody: { ...steady, scaleCents: PIANO } }), 'melody', { seed })).flat();
    assert.ok(blue.length > 25, `${blue.length} notes`);
    for (const n of blue) assert.ok(blues.has(pc(n.midi)), `seed ${seed}: ${pc(n.midi)} at ${n.beat}`);
    strange += (await barsOf(piece({ melody: steady }), 'melody', { seed })).flat().filter((n) => !blues.has(pc(n.midi))).length;
  }
  assert.ok(strange > 20, `only ${strange} notes outside the blues scale without it`);
});

test('a scale between the keys is sung as written, and ends nearest a note of the chord', async () => {
  for (const seed of [1, 2, 3]) {
    const line = (await barsOf(piece({ melody: { ...steady, scaleCents: SUNG } }), 'melody', { seed })).flat();
    assert.ok(line.length > 25);
    for (const n of line) assert.ok(SUNG.some((c) => Math.abs(c - centsOf(n.midi)) < 0.2), `seed ${seed}: ${centsOf(n.midi)} cents`);
    assert.ok(line.some((n) => centsOf(n.midi) % 100 > 10), 'nothing between the keys');
  }
});

test('what a scale may be; the old Blue notes setting opens as the piano’s blues scale', () => {
  assert.deepEqual(cleanScaleCents([702, 0, 1200, -5, 319.04, 319, 'x', NaN]), [0, 319, 702]);
  assert.equal(cleanScaleCents([0]), null);
  assert.equal(cleanScaleCents('0 319'), null);
  assert.equal(cleanScaleCents(Array.from({ length: 60 }, (_, i) => i * 10)).length, 24);
  for (const { cents } of MELODY_SCALES) assert.deepEqual(cleanScaleCents(cents), cents);
  assert.deepEqual(sanitiseParams({ tracks: { melody: { blueNotes: 0.4 } } }).tracks.melody.scaleCents, PIANO);
  assert.ok(!('scaleCents' in sanitiseParams({ tracks: { melody: { blueNotes: 0 } } }).tracks.melody));
});

test('a phrase in the blues scale ends on a note of its chord', async () => {
  const chords = [[0, 4, 7, 10], [5, 9, 0, 3], [2, 6, 9, 0], [7, 11, 2, 5]];
  let ends = 0;
  for (const seed of [1, 2, 3, 4, 5]) {
    const bars = await barsOf(piece({ melody: { ...steady, scaleCents: PIANO } }), 'melody', { seed });
    bars.forEach((notes, i) => notes.filter((n) => n.source === 'cadence').forEach((n) => {
      ends += 1;
      assert.ok(chords[i % 4].includes(pc(n.midi)), `seed ${seed}, bar ${i + 1}: ${pc(n.midi)}`);
    }));
  }
  assert.ok(ends > 10, `${ends} phrase endings`);
});

test('Leaves free: the last bars of every four are empty, and the phrase ends before them', async () => {
  for (const restBars of [0, 1, 2, 3]) {
    for (const seed of [1, 2, 3]) {
      const bars = await barsOf(piece({ melody: { ...steady, randomness: 0, restBars } }), 'melody', { seed });
      const sung = bars.map((notes) => notes.length > 0);
      assert.deepEqual(sung, sung.map((_, i) => i % 4 < 4 - restBars), `${restBars} free, seed ${seed}`);
      bars.forEach((notes, i) => assert.equal(notes.some((n) => n.source === 'cadence'), i % 4 === 3 - restBars, `bar ${i + 1}, ${restBars} free`));
    }
  }
});

test('Chord rhythm: the pad strikes the chord of that bar on its steps, short, the bars in turn; without one it holds', async () => {
  const stabs = ['x-----x---------', '----x-------x---'];
  const bars = await barsOf(piece({ pad: { ...steady, stabs } }), 'pad', { bars: 12 });
  const roots = [0, 5, 2, 7];
  bars.forEach((notes, i) => {
    assert.deepEqual([...new Set(notes.map((n) => n.beat))], i % 2 ? [1, 3] : [0, 1.5], `bar ${i + 1}`);
    assert.ok(notes.every((n) => n.source === 'stab' && n.duration <= 0.5), `bar ${i + 1}`);
    assert.ok(notes.some((n) => pc(n.midi) === roots[i % 4]), `bar ${i + 1} has no ${roots[i % 4]}`);
  });
  const held = await barsOf(piece({ pad: steady }), 'pad', { bars: 12 });
  assert.ok(held.flat().every((n) => n.source !== 'stab'));
  // Swung with everybody else: the "and" of two plays late.
  const swung = await barsOf(piece({ pad: { ...steady, stabs: ['--x-------------'] } }, { swing: 2 / 3 }), 'pad', { bars: 4 });
  for (const n of swung.flat()) assert.ok(Math.abs(n.beat - 2 / 3) < 0.01, `${n.beat}`);
});

test('what a chord rhythm may be, and each setting absent for none', () => {
  assert.deepEqual(cleanStabs(['X..x', '', 7, 'x'.repeat(40)]), ['x--x', 'x'.repeat(20)]);
  assert.equal(cleanStabs(['----']), null);
  assert.equal(cleanStabs(Array(9).fill('x---')).length, 4);
  const p = sanitiseParams({ tracks: { melody: { scaleCents: SUNG, restBars: 2.4 }, pad: { stabs: ['x---'], scaleCents: SUNG }, bass: { stabs: ['x---'] } } });
  assert.deepEqual([p.tracks.melody.scaleCents, p.tracks.melody.restBars, p.tracks.pad.stabs], [SUNG, 2, ['x---']]);
  assert.ok(!('scaleCents' in p.tracks.pad) && !('stabs' in p.tracks.bass));
  const kept = sanitiseParams({ bpm: 90 }, p).tracks;
  assert.deepEqual([kept.melody.scaleCents, kept.melody.restBars, kept.pad.stabs], [SUNG, 2, ['x---']]);
  const cleared = sanitiseParams({ tracks: { melody: { scaleCents: null, restBars: 0 }, pad: { stabs: null } } }, p).tracks;
  assert.ok(!('scaleCents' in cleared.melody) && !('restBars' in cleared.melody) && !('stabs' in cleared.pad));
});

const KEYS = [0, 300, 500, 600, 700, 1000];
const BLUES = JSON.parse(readFileSync(new URL('../src/data/genres/blues.json', import.meta.url), 'utf8'));
test('12-Bar Blues: twelve bars of sevenths, slow or quick to change, a swung band and a sung scale', async () => {
  const forms = new Set();
  const [one, four, five] = [[0, 4, 7, 10], [5, 9, 0, 3], [7, 11, 2, 5]];
  const slow = [one, one, one, one, four, four, one, one, five, four, one, five];
  const quick = slow.map((chord, i) => (i === 1 ? four : chord));
  for (let seed = 1; seed <= 6; seed += 1) {
    const params = { ...compileGenre(BLUES, { rng: mulberry(seed) }), root: 'C' };
    assert.ok(params.swing >= 0.6 && params.swing <= 0.72);
    const recorded = await recordPiece(params, { bars: 29, seed });
    const { notes } = recorded;
    const bars = recorded.bars.slice(4); // the twelve bars start after the intro
    const inBar = (i, track) => notes.filter((n) => n.track === track && n.time >= bars[i].time - 0.06 && n.time < bars[i + 1].time - 0.06);
    const played = recorded.chords.filter((c) => c.time < bars[1].time + 0.01).at(-1).name !== recorded.chords.filter((c) => c.time < bars[0].time + 0.01).at(-1).name ? 'quick' : 'slow';
    forms.add(played);
    const form = played === 'quick' ? quick : slow;
    for (let i = 0; i < 24; i += 1) {
      const chord = form[i % 12];
      for (const n of inBar(i, 'pad')) assert.ok(chord.includes(pc(n.midi)), `seed ${seed} bar ${i + 1}: the chord has ${pc(n.midi)}`);
      assert.ok(inBar(i, 'bass').length >= 3, `seed ${seed} bar ${i + 1}: the bass walks`);
    }
    // The band stays the band: no track drifts to another voice.
    for (const [track, voice] of Object.entries({ pad: ['polysaw', 'drawbar', 'epiano'], arp: ['epiano', 'drawbar', 'marimba'], bass: ['double'], melody: ['epiano', 'drawbar'], percussion: ['acoustic'] })) {
      assert.deepEqual(params.tracks[track].voiceRule?.pool.map((v) => v.id), voice, `${track} may leave its ${voice}`);
    }
    // Any of them but the bass may sit a piece out (figure-smoke).
    const plays = (track) => params.tracks[track].state === 'on';
    assert.ok(plays('bass') && ['percussion', 'melody', 'arp', 'pad'].filter(plays).length >= 2, `seed ${seed}: too few play`);
    // On its own the bass has nobody to answer.
    assert.ok(!notes.some((n) => n.source === 'walk-answer' && n.time < bars[0].time - 0.06), `seed ${seed}: the bass answers a lead that is not there`);
    // A double bass's lower strings: the line never climbs out of them.
    const low = notes.filter((n) => n.track === 'bass').map((n) => n.midi);
    assert.ok(low.length && Math.min(...low) >= 28 && Math.max(...low) <= 47, `the bass spans ${Math.min(...low)} to ${Math.max(...low)}`);
    const tune = notes.filter((n) => n.track === 'melody');
    if (!plays('melody')) continue;
    assert.ok(tune.length > 20);
    const outside = tune.filter((n) => !KEYS.some((c) => Math.abs(c - centsOf(n.midi)) < 0.2)).length;
    assert.ok(outside / tune.length < 0.1, `seed ${seed}: ${outside} of ${tune.length} off the blues scale`);
  }
  assert.equal(forms.size, 2, 'both forms are drawn');
});

test('Spreads step: a filter jumps anywhere below its top every two bars', async () => {
  const genre = structuredClone(BLUES);
  Object.assign(genre.essence.instrumentation.perTrack.melody, { voice: 'sync', spreadSteps: 2, voiceRule: { chance: 1, when: 'piece', order: 'weight', pool: [{ id: 'sync', weight: 1 }] } });
  genre.essence.instrumentation.patches.melody.sync = { filter: { type: 'lowpass', cutoff: { min: 40, max: 1800 } } };
  const params = compileGenre(genre, { rng: mulberry(3) });
  assert.deepEqual([params.tracks.melody.driftShape, params.tracks.melody.driftBars], ['step', 2]);
  const seen = [];
  await recordPiece(params, { seed: 3, bars: 42, during: (engine) => { engine.on('bar', () => seen.push(engine.getResolved().patches.melody.filter.cutoff)); } });
  const values = [...new Set(seen)];
  assert.ok(values.every((hz) => hz >= 40 && hz <= 1800), `${values}`);
  // Past its first two bars, which find their feet: two bars each, no fewer, no more.
  const settled = seen.slice(seen.findIndex((hz, i) => i > 2 && hz !== seen[i - 1]));
  settled.forEach((hz, i) => { if (i) assert.equal(hz !== settled[i - 1], i % 2 === 0, `bar ${i}: ${settled}`); });
  assert.ok(Math.min(...values) < 400 && Math.max(...values) > 1400, `${values}`);
});

test('Strum: a chord runs up its notes, back down off the beat, and stops as one', async () => {
  const strikes = async (strum) => {
    const { notes } = await recordPiece(piece({ pad: { ...steady, randomness: 0, stabs: ['x-----x---------'], strum } }), { bars: 5, seed: 3 });
    const out = [];
    for (const n of notes.filter((note) => note.track === 'pad').sort((x, y) => x.time - y.time)) {
      if (out.length && n.time - out.at(-1)[0].time < 0.4) out.at(-1).push(n); else out.push([n]);
    }
    return out;
  };
  const ways = new Set();
  for (const chord of await strikes(40)) {
    const gaps = chord.slice(1).map((n, i) => n.time - chord[i].time);
    assert.ok(chord.length >= 3 && gaps.every((g) => g > 0.02 && g < 0.08), `${gaps}`);
    const ends = chord.map((n) => n.time + n.duration);
    assert.ok(Math.max(...ends) - Math.min(...ends) < 0.03, `the chord ends over ${ends}`);
    ways.add(Math.sign(chord.at(-1).midi - chord[0].midi));
  }
  assert.equal(ways.size, 2, 'down strokes and up strokes');
  for (const chord of await strikes(0)) assert.ok(chord.at(-1).time - chord[0].time < 0.001);
});

test('Rules: each setting reaches the compiled piece, and a row without them has none', () => {
  const row = { state: 'on', level: 0.4 };
  const ruled = compileGenre(applyGenreOverrides(BLUES, { perTrack: { melody: { ...row, scaleCents: SUNG, restBars: 1 }, pad: { ...row, stabs: ['x---'] } } }), { rng: mulberry(1) }).tracks;
  assert.deepEqual([ruled.melody.scaleCents, ruled.melody.restBars, ruled.pad.stabs], [SUNG, 1, ['x---']]);
  const bare = compileGenre(applyGenreOverrides(BLUES, { perTrack: { melody: row, pad: row } }), { rng: mulberry(1) }).tracks;
  assert.ok(!('scaleCents' in bare.melody) && !('restBars' in bare.melody) && !('stabs' in bare.pad));
});

let failed = 0;
for (const [name, fn] of tests) {
  try {
    await fn();
    console.log(`ok   ${name}`);
  } catch (error) {
    failed += 1;
    console.log(`FAIL ${name}\n     ${String(error?.stack ?? error).split('\n').slice(0, 8).join('\n     ')}`);
  }
}
console.log(`${tests.length - failed}/${tests.length} passed`);
process.exit(failed ? 1 : 0);
