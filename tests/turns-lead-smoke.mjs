/**
 * Players who take turns, and a melody in phrases — run with:
 *   node tests/turns-lead-smoke.mjs
 *
 * The rules first (src/scripts/turns.js, src/scripts/lead-line.js), then
 * 12-Bar Blues over twenty long pieces, read from the notes the engine publishes.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mulberry, recordPiece } from './fixtures/genre-equivalence.mjs';
import { applyGenreOverrides, compileGenre } from '../src/scripts/genre-compiler.js';
import * as ending from '../src/scripts/ending.js';
import { sanitiseParams } from '../src/scripts/ambient-engine.js';

globalThis.document = { hidden: false, addEventListener() {}, removeEventListener() {} };
const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const BLUES = JSON.parse(readFileSync(new URL('../src/data/genres/blues.json', import.meta.url), 'utf8'));
const TRACKS = ['bass', 'percussion', 'melody', 'arp', 'pad'];
const pc = (n) => ((Math.round(n) % 12) + 12) % 12;
const keyed = (seed) => (key) => mulberry([...`${seed}|${key}`].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619), 2166136261))();

test('a turn starts where a phrase does, never crosses the loop, and each player gets its share', async () => {
  const { makeTurns } = await import('../src/scripts/turns.js');
  const tracks = Object.entries({ percussion: 0.86, melody: 0.46, arp: 0.76, pad: 0.58 }).map(([name, share]) => ({ name, share }));
  const rules = { tracks, turns: { min: 4, max: 12 }, from: 16, loop: 12, least: 1 };
  const count = { percussion: 0, melody: 0, arp: 0, pad: 0 };
  const lengths = new Set();
  for (let seed = 1; seed <= 40; seed += 1) {
    const turns = makeTurns(keyed(seed));
    let was = null; let since = 0;
    const out = { percussion: 0, melody: 0, arp: 0, pad: 0 };
    for (let bar = 0; bar < 136; bar += 1) {
      const playing = turns.at(bar, rules);
      const now = [...playing].sort().join();
      if (bar < 16) { assert.equal(playing.size, 4, `bar ${bar}: everyone plays before the turns begin`); continue; }
      if (was !== null && now !== was) { assert.equal((bar - 16) % 4, 0, `seed ${seed} bar ${bar}: a change in mid phrase`); lengths.add(bar - since); since = bar; }
      if (was === null) since = bar;
      was = now;
      assert.ok(playing.size >= 1);
      for (const { name } of tracks) { count[name] += playing.has(name); out[name] = playing.has(name) ? 0 : out[name] + 1; assert.ok(out[name] <= 24, `${name} is out ${out[name]} bars`); }
    }
    assert.deepEqual([...makeTurns(keyed(seed)).at(99, rules)].sort(), [...turns.at(99, rules)].sort(), 'the same piece, the same players');
  }
  for (const { name, share } of tracks) assert.ok(Math.abs(count[name] / 4800 - share) < 0.05, `${name}: ${count[name] / 4800}`);
  assert.ok([4, 8, 12].every((n) => lengths.has(n)), `${[...lengths]}`);
  // Turns of eight bars in a loop of twelve: eight, then the four that are left.
  const at = new Set();
  const turns = makeTurns(keyed(3));
  const eights = { ...rules, turns: { min: 8, max: 8 } };
  for (let bar = 17; bar < 400; bar += 1) if ([...turns.at(bar, eights)].sort().join() !== [...turns.at(bar - 1, eights)].sort().join()) at.add((bar - 16) % 12);
  assert.deepEqual([...at].sort(), [0, 8], 'a turn runs across the loop');
});

test('a phrase said twice has one rhythm, a lean resolves by a step, and the last phrase comes home', async () => {
  const { leadBar } = await import('../src/scripts/lead-line.js');
  const scale = [0, 2, 3, 4, 5, 6, 7, 9, 10];
  const cell = { steps: [0, 3, 6], beats: [0, 1, 2] };
  const say = (letter, closes, root, random) => {
    let last = null; const bars = [];
    for (let k = 0; k < 4; k += 1) {
      const notes = leadBar({ cell, letter, k, sung: 2, closes, last, scale, leans: 0.6, beats: 4, random, chord: () => ({ root, tones: [0, 4, 7, 10].map((n) => (n + root) % 12) }) });
      if (notes.length) last = notes.at(-1).step;
      bars.push(notes);
    }
    return bars;
  };
  const midi = (step) => scale[((step % 9) + 9) % 9] + 12 * Math.floor(step / 9);
  let leans = 0;
  for (let seed = 1; seed <= 60; seed += 1) {
    const [a, again, answer] = [say('A', false, 0, mulberry(seed)), say('A', false, 5, mulberry(seed)), say('B', true, 0, mulberry(seed))];
    assert.deepEqual(a[0].filter((n) => n.role === 'main').map((n) => n.beat), again[0].filter((n) => n.role === 'main').map((n) => n.beat));
    for (const [bars, root] of [[a, 0], [again, 5], [answer, 0]]) for (const notes of bars) notes.forEach((n, i) => {
      if (n.role !== 'lean') { assert.ok([0, 4, 7, 10].includes(pc(midi(n.step) - root)), `seed ${seed}: ${midi(n.step)} over ${root}`); return; }
      leans += 1;
      assert.ok(Math.abs(midi(notes[i + 1].step) - midi(n.step)) <= 2, 'a lean goes by a step');
    });
    assert.equal(pc(midi(answer.flat().at(-1).step)), 0, `seed ${seed}: the answer ends on the key note`);
    assert.equal(a[2].length + a[3].length, 0, 'bars left free are free');
  }
  assert.ok(leans > 20);
});

test('each new setting is checked, kept, cleared by null, and gone from the piece when empty', () => {
  assert.deepEqual([ending.cleanTurns({ min: 6, max: 3 }), ending.cleanTurns(8), ending.cleanTurns('x')], [{ min: 4, max: 8 }, { min: 8, max: 8 }, null]);
  assert.deepEqual([ending.cleanPhraseForm(' aab '), ending.cleanPhraseForm('xyz'), ending.cleanPhraseForm('')], ['AAB', null, null]);
  const set = sanitiseParams({ turns: { min: 8, max: 12 }, tracks: { arp: { plays: 0.7 }, melody: { phraseForm: 'AAB', leansIn: 0.5 } } });
  const read = (p) => [p.turns, p.tracks.arp.plays, p.tracks.melody.phraseForm, p.tracks.melody.leansIn];
  assert.deepEqual(read(set), [{ min: 8, max: 12 }, 0.7, 'AAB', 0.5]);
  assert.deepEqual(read(sanitiseParams({ bpm: 90 }, set)), read(set));
  assert.deepEqual(read(sanitiseParams({ turns: null, tracks: { arp: { plays: null }, melody: { phraseForm: null, leansIn: null } } }, set)), Array(4).fill(undefined));
  const ruled = applyGenreOverrides(BLUES, { turns: { min: 8, max: 8 }, perTrack: { arp: { state: 'auto', level: 0.5, plays: 0.3 }, melody: { state: 'auto', level: 0.5, phraseForm: 'AB' } } });
  const piece = compileGenre(ruled, { rng: mulberry(1) });
  assert.deepEqual([piece.turns, piece.tracks.arp.plays, piece.tracks.melody.phraseForm, piece.tracks.melody.leansIn], [{ min: 8, max: 8 }, 0.3, 'AB', undefined]);
});

// -- twenty pieces -------------------------------------------------------------
const PIECES = 20;
const BARS = 120;
const pieces = [];
async function play() {
  if (pieces.length) return pieces;
  for (let seed = 1; seed <= PIECES; seed += 1) {
    const params = { ...compileGenre(BLUES, { rng: mulberry(seed) }), root: 'C' };
    const { bars, chords, notes } = await recordPiece(params, { seed, bars: BARS + 1 });
    const barOf = (t) => bars.findLastIndex((b) => b.time <= t + 0.06);
    const sounds = Object.fromEntries(TRACKS.map((t) => [t, Array(BARS).fill(false)]));
    for (const n of notes) if (sounds[n.track] && barOf(n.time) < BARS) sounds[n.track][barOf(n.time)] = true;
    // In: it sounds somewhere in the phrase, so the bars a melody leaves free are not a rest.
    const inn = Object.fromEntries(TRACKS.map((t) => [t, sounds[t].map((_, b) => sounds[t].slice(b - (b % 4), b - (b % 4) + 4).some(Boolean))]));
    pieces.push({ params, bars, chords, notes, barOf, sounds, inn });
  }
  return pieces;
}

test('12-Bar Blues: every piece has all five in within 32 bars, and the arp by bar 9', async () => {
  (await play()).forEach(({ params, sounds }, i) => {
    for (const t of TRACKS) assert.notEqual(params.tracks[t].state, 'off', `piece ${i + 1}: ${t}`);
    const first = TRACKS.map((t) => sounds[t].indexOf(true));
    assert.ok(first.every((b) => b >= 0 && b < 32), `piece ${i + 1}: they come in at ${first}`);
    assert.ok(first[3] <= 8, `piece ${i + 1}: the arp comes in at bar ${first[3] + 1}`);
  });
});

test('12-Bar Blues: then they take turns, by shares, and nobody is left alone or away for long', async () => {
  const share = { bass: 0, percussion: 0, melody: 0, arp: 0, pad: 0 };
  let bars = 0; let trades = 0;
  (await play()).forEach(({ inn }, i) => {
    const away = { bass: 0, percussion: 0, melody: 0, arp: 0, pad: 0 };
    let alone = 0;
    for (let b = 24; b < BARS; b += 1) {
      bars += 1;
      for (const t of TRACKS) { share[t] += inn[t][b]; away[t] = inn[t][b] ? 0 : away[t] + 1; assert.ok(away[t] <= 24, `piece ${i + 1}: ${t} is away ${away[t]} bars`); }
      alone = TRACKS.slice(1).some((t) => inn[t][b]) ? 0 : alone + 1;
      assert.ok(alone <= 4, `piece ${i + 1}: the bass is alone at bar ${b + 1}`);
      trades += b > 24 && inn.melody[b] !== inn.melody[b - 1] && inn.arp[b] !== inn.arp[b - 1] && inn.melody[b] !== inn.arp[b];
    }
  });
  const range = { bass: [1, 1], percussion: [0.8, 0.9], melody: [0.4, 0.5], arp: [0.7, 0.8], pad: [0.5, 0.65] };
  for (const [t, [low, high]] of Object.entries(range)) assert.ok(share[t] / bars >= low && share[t] / bars <= high, `${t} plays ${(share[t] / bars).toFixed(2)}`);
  assert.ok(trades / PIECES >= 1, `melody and arp trade places ${trades / PIECES} times a piece`);
});

test('12-Bar Blues: the melody lands on the chord, its blue notes resolve, and it says a phrase again', async () => {
  const count = { strong: 0, home: 0, other: 0, settled: 0, pairs: 0, leaps: 0, ends: 0, rests: 0, twice: 0, same: 0 };
  for (const { params, bars, chords, notes, barOf } of await play()) {
    const beat = 60 / params.bpm;
    const tune = notes.filter((n) => n.track === 'melody' && barOf(n.time) < BARS).sort((a, b) => a.time - b.time);
    const inChord = (n) => {
      const name = chords.filter((c) => c.time <= n.time + 0.06).at(-1).name;
      const root = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[name[0]] + (name[1] === '#') - (name[1] === 'b');
      return [0, 4, 7, 10].includes(pc(n.midi - root));
    };
    const where = tune.map((n) => { const x = (n.time - bars[barOf(n.time)].time) / beat; const f = Math.floor(x + 0.15); return x - f > 0.25 ? f + 0.5 : f; });
    tune.forEach((n, i) => {
      if (where[i] % 2 === 0) { count.strong += 1; count.home += inChord(n); }
      const next = tune[i + 1];
      const gap = next ? (next.time - n.time) / beat : 99;
      if (!inChord(n)) { count.other += 1; count.settled += gap < 2 && Math.abs(next.midi - n.midi) < 2.2 && inChord(next); }
      if (gap < 2) { count.pairs += 1; count.leaps += Math.abs(next.midi - n.midi) > 4.1; }
      if (gap > 2.2) { count.rests += 1; count.ends += inChord(n); }
    });
    const rhythm = Array(BARS).fill('');
    tune.forEach((n, i) => { rhythm[barOf(n.time)] += `${where[i]} `; });
    for (let b = 8; b + 3 < BARS; b += 4) {
      const [a, c] = [rhythm.slice(b - 4, b).join('|'), rhythm.slice(b, b + 4).join('|')];
      if (a.length > 5 && c.length > 5) { count.twice += 1; count.same += a === c; }
    }
  }
  assert.ok(count.home / count.strong > 0.97, `on the chord on 1 and 3: ${count.home} of ${count.strong}`);
  assert.ok(count.settled / count.other > 0.9, `other notes that settle by a step: ${count.settled} of ${count.other}`);
  assert.ok(count.leaps / count.pairs < 0.15, `leaps: ${count.leaps} of ${count.pairs}`);
  assert.ok(count.ends / count.rests > 0.97, `phrases ending on the chord: ${count.ends} of ${count.rests}`);
  assert.ok(count.same / count.twice > 0.15, `phrases in the rhythm of the one before: ${count.same} of ${count.twice}`);
});

let failed = 0;
for (const [name, fn] of tests) {
  try { await fn(); console.log(`ok   ${name}`); } catch (error) { failed += 1; console.log(`FAIL ${name}\n     ${error.stack.split('\n').slice(0, 4).join('\n     ')}`); }
}
console.log(`turns-lead-smoke: ${tests.length - failed}/${tests.length} passed`);
process.exit(failed ? 1 : 0);
