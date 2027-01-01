/**
 * The bass pattern, open hats, sweeping spreads and Squelch's own dials, then
 * the genre made with them — run with:
 *   node tests/acid-house-smoke.mjs
 *
 * Everything is read from the notes the engine publishes, over 24 seeds, and
 * held to what the published descriptions of the style say (the genre's notes
 * are in docs/engine-v2-contract.md, "Acid House"). The last test breaks the
 * genre in each way the rules guard against and checks that they notice.
 * How Squelch itself sounds is measured in tests/squelch-render.mjs.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mulberry, recordPiece } from './fixtures/genre-equivalence.mjs';
import { SCALES, sanitiseParams } from '../src/scripts/ambient-engine.js';
import { applyGenreOverrides, compileGenre, maskToLane } from '../src/scripts/genre-compiler.js';
import { makeBassPattern } from '../src/scripts/bass-pattern.js';
import { VOICES } from '../src/scripts/engine-voices.js';

// A visible tab: a hidden one plans further ahead.
globalThis.document = { hidden: false, addEventListener() {}, removeEventListener() {} };
const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const genre = JSON.parse(readFileSync(new URL('../src/data/genres/acid-house.json', import.meta.url)));
const SEEDS = Array.from({ length: 24 }, (_, i) => i + 1);
const pc = (n) => ((n % 12) + 12) % 12;
const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length;

/** A piece as sixteenths: for each bar, `bass[16]`, `low/mid/high[16]` and how many stabs. */
async function play(from, seed, bars = 32) {
  const params = compileGenre(from, { rng: mulberry(seed) });
  const played = await recordPiece(params, { seed, bars: bars + 1 });
  const step = 60 / params.bpm / 4;
  const grid = played.bars.slice(0, bars).map(({ time }) => {
    const row = { bass: Array(16).fill(null), low: Array(16).fill(null), mid: Array(16).fill(null), high: Array(16).fill(null), stabs: 0 };
    for (const n of played.notes) {
      if (n.time < time - 0.02 || n.time >= time + 16 * step - 0.02) continue;
      const at = Math.round((n.time - time) / step);
      const note = { midi: n.midi, steps: n.duration / step, velocity: n.velocity, late: Math.abs(n.time - time - at * step), source: n.source };
      if (n.track === 'bass') row.bass[at] = note;
      else if (n.track === 'percussion') row[n.kind][at] = note;
      else if (n.track === 'pad') row.stabs += 1;
    }
    return row;
  });
  return { params, grid, root: pc(SCALES_ROOT(params.root)) };
}
const SCALES_ROOT = (root) => ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'].indexOf(root);
const shape = (bar) => bar.bass.map((n) => (n ? `${n.midi}${n.steps > 1 ? '~' : ''}${n.velocity > 0.8 ? '!' : ''}` : '.'));
const differ = (a, b) => a.filter((x, i) => x !== b[i]).length;

/** What a fan would name in the first seconds, as a list of what is missing. */
function faults({ params, grid, root }) {
  const wrong = [];
  const must = (ok, what) => { if (!ok) wrong.push(what); };
  must(params.bpm >= 118 && params.bpm <= 128 && params.swing === 0, 'tempo');
  must(['phrygian', 'aeolian'].includes(params.mode), 'mode');
  // The bass: in every bar, mostly the root, one pattern.
  must(grid.every((bar) => bar.bass.some(Boolean)), 'the bass leaves');
  const first = grid[0].bass;
  const notes = first.filter(Boolean);
  const on = (test) => notes.filter(test).length;
  must(notes.length >= 9 && notes.length <= 14, `${notes.length} notes in the bar`);
  must(on((n) => pc(n.midi) === root) / notes.length >= 0.6, 'the root is not most of it');
  must(new Set(notes.filter((n) => pc(n.midi) === root).map((n) => n.midi)).size === 2, 'no octave jump');
  const colours = new Set(notes.map((n) => pc(n.midi - root)).filter(Boolean));
  must(colours.size >= 1 && colours.size <= 2 && [...colours].every((c) => SCALES[params.mode].includes(c)), `colours ${[...colours]}`);
  must(on((n) => n.velocity > 0.8) >= 2 && on((n) => n.velocity <= 0.8) >= 4, 'accents');
  must(on((n) => n.steps > 1) >= 1, 'slides');
  const shapes = grid.map(shape);
  const moved = shapes.slice(1).map((bar, i) => differ(bar, shapes[i]));
  must(Math.max(...moved) <= 3, `${Math.max(...moved)} steps change at once`);
  must(moved.filter(Boolean).length <= 8, `it changes in ${moved.filter(Boolean).length} bars of ${moved.length}`);
  // The drums, in the bars they play.
  const beats = grid.filter((bar) => ['low', 'mid', 'high'].some((k) => bar[k].some(Boolean)));
  must(beats.length >= grid.length * 0.6, 'the drums hardly play');
  must(!!grid[0].low[0], 'no kick on the first beat');
  const floor = beats.filter((bar) => bar.low.every((n, i) => !!n === (i % 4 === 0)));
  must(floor.length >= beats.length * 0.75, 'four to the floor');
  must(beats.filter((bar) => bar.mid[4] && bar.mid[12]).length >= beats.length * 0.75, 'clap on 2 and 4');
  must(beats.filter((bar) => [2, 6].every((i) => bar.high[i]?.steps > 1.5)).length >= beats.length * 0.75, 'open hats off the beat');
  must(beats.some((bar) => bar.high.filter((n) => n && n.steps <= 1.5).length >= 4) || beats.every((bar) => bar.high[2]), 'closed hats');
  // Where the drums play, every eighth bar is a fill and every other fill leaves the kick out.
  const ends = [7, 15, 23, 31].filter((i) => i < grid.length && grid[i - 1].low.some(Boolean) && beats.includes(grid[i]));
  const usual = (i) => JSON.stringify([grid[i].low, grid[i].mid].map((row) => row.map(Boolean)));
  must(ends.every((i) => usual(i) !== usual(i - 1)), 'no fill at the end of eight bars');
  must(ends.length < 2 || ends.some((i) => !grid[i].low.some(Boolean)), 'the kick never drops out');
  // Nothing else but the stab.
  must(['arp', 'melody', 'texture'].every((t) => params.tracks[t].state === 'off'), 'something else plays');
  must(grid.every((bar) => [...bar.bass, ...bar.low].every((n) => !n || n.late < 0.003)), 'off the grid');
  return wrong;
}

test('a bass pattern: the same draw gives the same bar, each dial does what it says, and Changes moves two steps at most', () => {
  const rules = { slots: 16, scale: [0, 1, 3, 5, 7, 8, 10], notes: 0.7, octaves: 0.3, colour: 0.2, accents: 0.3, slides: 0.3, changes: 1 };
  const count = (steps, test) => steps.filter((s) => s.on && test(s)).length;
  for (const seed of SEEDS) {
    const make = () => {
      const was = new Map();
      const rng = mulberry(seed);
      const base = rng();
      let h = 0;
      return makeBassPattern((key) => {
        if (was.has(key)) return was.get(key);
        h = 0; for (const c of `${base}|${key}`) h = (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0;
        const x = mulberry(h)(); was.set(key, x); return x;
      });
    };
    const a = make(); const b = make();
    b.at(99, rules);
    assert.deepEqual(a.at(40, rules), b.at(40, rules), 'asked in another order');
    const steps = a.at(0, rules);
    assert.equal(count(steps, () => true), 11);
    assert.equal(steps[0].on && steps[0].tone === 0, true, 'the first step is the root');
    assert.equal(count(steps, (s) => s.tone === 12), 3);
    assert.equal(count(steps, (s) => s.tone !== 0 && s.tone !== 12), 2);
    assert.equal(count(steps, (s) => s.accent), 3);
    assert.ok(count(steps, (s) => s.slide) >= 1);
    for (const [i, s] of steps.entries()) if (s.slide) assert.ok(steps[i + 1].on && steps[i + 1].tone !== s.tone, 'a slide goes somewhere');
    let last = steps;
    for (let bar = 1; bar < 200; bar += 1) {
      const now = a.at(bar, rules);
      const moved = now.filter((s, i) => s.on !== last[i].on || s.tone !== last[i].tone || s.accent !== last[i].accent).length;
      assert.ok(moved <= 2, `${moved} steps at bar ${bar}`);
      if (bar % 4) assert.equal(JSON.stringify(now), JSON.stringify(last), 'only every four bars');
      last = now;
    }
    assert.deepEqual(make().at(150, { ...rules, changes: 0 }), steps, 'Changes at 0 never moves');
    const bare = make().at(0, { ...rules, octaves: 0, colour: 0, accents: 0, slides: 0 });
    assert.equal(count(bare, (s) => s.tone || s.accent || s.slide), 0);
  }
});

test('without a Pattern nothing moves, and with one only the bass does', async () => {
  const params = compileGenre(JSON.parse(readFileSync(new URL('../src/data/genres/techno-tools.json', import.meta.url))), { rng: mulberry(3) });
  const notes = async (bass) => (await recordPiece(sanitiseParams({ ...params, tracks: { ...params.tracks, bass: { ...params.tracks.bass, ...bass } } }), { seed: 3, bars: 8 })).notes
    .map((n) => `${n.track} ${n.time.toFixed(4)} ${n.midi} ${n.velocity.toFixed(4)}`);
  const rest = (list) => list.filter((n) => !n.startsWith('bass'));
  const plain = await notes({});
  assert.deepEqual(await notes({ patternNotes: 0.5, patternSlides: 1 }), plain, 'the others wait for Pattern');
  const with1 = await notes({ pattern: 1, patternNotes: 0.5 });
  assert.notDeepEqual(with1, plain);
  assert.deepEqual(rest(with1), rest(plain));
});

test('a kit pattern\'s o is a hit tied on to the next step, and it is heard that long', () => {
  const lane = maskToLane('xxo-', '4/4');
  assert.deepEqual(lane.slice(0, 4).map((s) => [s.on, s.tie === true]), [[true, false], [true, false], [true, true], [false, false]]);
  assert.equal(maskToLane('---------------o', '4/4')[15].tie, undefined, 'the last step has nothing to run into');
});

test('a genre\'s spreads climb over the bars it says, all together, and come back to the start', async () => {
  const { driftShape, driftBars } = compileGenre(genre, { rng: mulberry(1) }).tracks.bass;
  assert.deepEqual([driftShape, driftBars], ['rise', 16]);
  const own = (over) => compileGenre(applyGenreOverrides(genre, { perTrack: { bass: { ...genre.essence.instrumentation.perTrack.bass, ...over } } }), { rng: mulberry(1) }).tracks.bass;
  assert.equal(own({ spreadShape: 'swell' }).driftShape, 'swell');
  assert.equal(own({ spreadShape: undefined }).driftShape, 'step', 'without one they jump, as they always did');
  assert.equal(own({ spreadShape: 'nonsense' }).driftShape, 'step');
});

test('the filter: cutoff, resonance, envelope and decay climb for sixteen bars and peak in the bar before the change', async () => {
  // What the voice is handed for each note, read by standing in for it.
  const acid = VOICES.bass.acid;
  const real = acid.play;
  for (const seed of [1, 7, 19]) {
    const handed = [];
    const params = compileGenre(genre, { rng: mulberry(seed) });
    try {
      acid.play = (ctx, out, note, patch) => { handed.push({ when: note.when, patch }); return real(ctx, out, note, patch); };
      const played = await recordPiece(params, { seed, bars: 33 });
      assert.ok(handed.length > 200, 'Squelch is what plays the bass');
      const at = (i, get) => mean(handed.filter((h) => h.when >= played.bars[i].time - 0.01 && h.when < played.bars[i + 1].time - 0.01).map((h) => get(h.patch)));
      for (const get of [(p) => p.filter.cutoff, (p) => p.filter.q, (p) => p.filter.envAmount, (p) => p.squelch.decay]) {
        const bars = Array.from({ length: 32 }, (_, i) => at(i, get));
        for (let i = 1; i < 32; i += 1) if (i % 16) assert.ok(bars[i] > bars[i - 1], `seed ${seed}: falls at bar ${i}`);
        assert.ok(bars[16] < bars[15], 'it starts again');
      }
    } finally { acid.play = real; }
  }
});

test(`Acid House is Acid House on every one of ${SEEDS.length} seeds`, async () => {
  const patterns = new Set();
  let stabs = 0; let rests = 0; let bars = 0; let moves = 0;
  for (const seed of SEEDS) {
    const piece = await play(genre, seed);
    assert.deepEqual(faults(piece), [], `seed ${seed}`);
    patterns.add(shape(piece.grid[0]).map((s) => s.replace(/\d+/, (m) => m - piece.root)).join(' '));
    stabs += piece.grid.filter((bar) => bar.stabs).length;
    rests += piece.grid.filter((bar) => !bar.high.some(Boolean)).length;
    bars += piece.grid.length;
    moves += piece.grid.slice(1).filter((bar, i) => differ(shape(bar), shape(piece.grid[i]))).length;
  }
  assert.equal(patterns.size, SEEDS.length, 'a pattern of its own every time');
  assert.ok(stabs / bars > 0.15 && stabs / bars < 0.6, `the stab plays ${(stabs / bars).toFixed(2)} of the bars`);
  assert.ok(rests / bars > 0.01 && rests / bars < 0.25, `the drums rest ${(rests / bars).toFixed(2)} of them`);
  assert.ok(moves / SEEDS.length > 1 && moves / SEEDS.length < 6, `${(moves / SEEDS.length).toFixed(1)} changes in 32 bars`);
});

test('and the rules notice when it is not', async () => {
  const broken = {
    'no pattern': (g) => { delete g.essence.instrumentation.perTrack.bass.pattern; },
    'a new line all the time': (g) => { g.essence.instrumentation.perTrack.bass.patternChanges = 1; g.essence.instrumentation.perTrack.bass.pattern = 0.5; },
    'no slides': (g) => { g.essence.instrumentation.perTrack.bass.patternSlides = 0; },
    'no accents': (g) => { g.essence.instrumentation.perTrack.bass.patternAccents = 0; },
    'no octaves': (g) => { g.essence.instrumentation.perTrack.bass.patternOctaves = 0; },
    'no fills': (g) => { g.essence.instrumentation.perTrack.percussion.fillRule.chance = 0; },
    'shut hats': (g) => { for (const row of g.fallbackLists.grooves) row.high = row.high.replaceAll('o', 'x'); },
    'a broken beat': (g) => { for (const row of g.fallbackLists.grooves) row.low = 'x-----x---x-----'; },
    'a major key': (g) => { g.essence.modes = [{ value: 'ionian', weight: 1 }]; },
    'a shuffle': (g) => { g.essence.swing = [0.5, 0.5]; },
    'a tune on top': (g) => { g.essence.instrumentation.perTrack.melody.state = 'on'; },
  };
  for (const [name, spoil] of Object.entries(broken)) {
    const copy = structuredClone(genre);
    spoil(copy);
    let caught = 0;
    for (const seed of SEEDS.slice(0, 4)) caught += faults(await play(copy, seed)).length > 0;
    assert.ok(caught >= 3, `${name}: noticed on ${caught} of 4`);
  }
});

let failed = 0;
for (const [name, fn] of tests) {
  try { await fn(); console.log(`ok   ${name}`); } catch (error) { failed += 1; console.log(`FAIL ${name}\n     ${error.message}`); }
}
console.log(`\n${tests.length - failed}/${tests.length} passed`);
process.exit(failed ? 1 : 0);
