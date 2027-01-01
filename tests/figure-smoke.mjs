/**
 * A bass that keeps a figure, a melody made from it, a piece that loosens up
 * and players who sit out — run with:
 *   node tests/figure-smoke.mjs
 *
 * The rules first (walking-bass.js, listening.js, ending.js), then the engine
 * and 12-Bar Blues, read from the notes the engine publishes.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mulberry, recordPiece } from './fixtures/genre-equivalence.mjs';
import { chordRungs, figureLine, figurePassing, makeFigure } from '../src/scripts/walking-bass.js';
import { cellFromFigure, rungSteps } from '../src/scripts/listening.js';
import { cleanLoosens } from '../src/scripts/ending.js';
import { NOTE_SOURCES, parseWrittenChord, sanitiseParams } from '../src/scripts/ambient-engine.js';
import { applyGenreOverrides, compileGenre } from '../src/scripts/genre-compiler.js';

globalThis.document = { hidden: false, addEventListener() {}, removeEventListener() {} };
const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const pc = (n) => ((n % 12) + 12) % 12;
const BLUES = JSON.parse(readFileSync(new URL('../src/data/genres/blues.json', import.meta.url), 'utf8'));
/** The blues with players who sit whole pieces out, which it no longer has. */
const SITTING = structuredClone(BLUES);
for (const [track, sitsOut] of Object.entries({ percussion: 0.1, melody: 0.1, arp: 0.3, pad: 0.25 })) {
  Object.assign(SITTING.essence.instrumentation.perTrack[track], { sitsOut, state: 'on' });
  delete SITTING.essence.instrumentation.perTrack[track].plays;
}
const TRACKS = ['bass', 'percussion', 'melody', 'arp', 'pad'];

// -- the figure ------------------------------------------------------------------

const seventh = (root) => ({ root, scale: [0, 2, 4, 5, 7, 9, 10].map((n) => pc(n + root)), tones: [0, 4, 7].map((n) => pc(n + root)), fifth: 7 });

test('a figure climbs the chord from its root, comes back down, and never stands still', () => {
  const shapes = new Set();
  for (let seed = 1; seed <= 2000; seed += 1) {
    const { up, back } = makeFigure({ seed, count: 4 });
    shapes.add(`${up}|${back}`);
    assert.equal(up[0], 0);
    assert.ok(back[0] >= 3 && back[3] <= 2, `${back}`);
    for (const half of [up, back]) {
      assert.equal(half.length, 4);
      assert.ok(half.slice(1).every((rung, i) => rung !== half[i] && Math.abs(rung - half[i]) <= 2 && rung >= 1 && rung <= 4), `${half}`);
    }
  }
  assert.ok(shapes.size >= 8, `only ${shapes.size} figures`);
  assert.deepEqual(makeFigure({ seed: 9, count: 4, skips: 0.5 }), makeFigure({ seed: 9, count: 4, skips: 0.5 }));
  assert.deepEqual(makeFigure({ seed: 9, count: 4 }).skips, []);
});

test('on every chord it is the same shape from that chord’s root, and a lead is a semitone from the next', () => {
  assert.deepEqual(chordRungs(seventh(36)), [0, 4, 7, 9, 10]);
  assert.equal(figurePassing(40, 43, seventh(36)), 41);
  assert.equal(figurePassing(45, 46, seventh(36)), 45);
  for (let seed = 1; seed <= 300; seed += 1) {
    const figure = makeFigure({ seed, count: 4 });
    for (const barsIn of [0, 1]) {
      const on = (root) => figureLine({ figure, count: 4, chord: seventh(root), barsIn, low: 28 }).line.map((midi) => midi - root);
      assert.deepEqual(on(29), on(36));
      if (!barsIn) assert.equal(on(36)[0], 0);
      const led = figureLine({ figure, count: 4, chord: seventh(36), barsIn, target: 29, lead: true, low: 28 });
      assert.ok(led.leads && Math.abs(led.line[3] - 29) === 1 && led.line[3] !== led.line[2], `${led.line}`);
      assert.deepEqual(led.line.slice(0, 3), on(36).slice(0, 3).map((n) => n + 36));
    }
  }
});

test('a tune’s cell keeps the figure’s beats and its climb, or its way down', () => {
  const steps = rungSteps([0, 3, 5, 6, 7, 10]);
  assert.deepEqual(steps, [0, 1, 4, 5, 6]);
  for (let seed = 1; seed <= 500; seed += 1) {
    const figure = makeFigure({ seed, count: 4 });
    const cell = cellFromFigure({ figure, starts: [0, 1, 2, 3], length: 4, steps, own: true, random: mulberry(seed) });
    assert.ok(cell.beats.length >= 3 && cell.beats[0] === 0 && cell.beats.every((beat, i) => !i || beat > cell.beats[i - 1]), `${cell.beats}`);
    assert.ok(cell.beats.filter((beat) => beat % 1).length === 1, `${cell.beats}`);
    const from = (cell.shape === 'fall' ? figure.back : figure.up).map((rung) => steps[rung]);
    cell.beats.forEach((beat, i) => { if (beat % 1 === 0) assert.equal(cell.steps[i], from[beat], `${cell.steps} at ${cell.beats}, from ${from}`); });
  }
});

// -- the engine --------------------------------------------------------------------

const slot = (text) => { const c = parseWrittenChord(text); return { degree: c.degree, extension: 0, root: c.root, quality: c.quality }; };
const off = { state: 'off' };
const steady = { state: 'on', randomness: 0.3, dissonance: 0, timing: 0, octaveWander: 0, voiceWander: 0, entersAt: 0 };
const piece = (tracks, over = {}) => sanitiseParams({
  mode: 'mixolydian', root: 'C', structure: 'drone', bpm: 120, swing: 0, complexity: 0.5, repetition: 1, timeSignature: '4/4', ...over,
  harmony: { rhythm: 1, seed: ['I7', 'I7', 'IV7', 'V7'].map(slot), hookRule: { chance: 0, when: 'pass', pool: [], order: 'weight' } },
  tracks: { pad: off, bass: off, melody: off, arp: off, texture: off, percussion: off, ...tracks },
});
const ROOTS = [0, 0, 5, 7];
/** One track bar by bar, each note's step above its chord's root and where it falls. */
async function shapes(params, track, { bars = 16, seed = 1 } = {}) {
  const played = await recordPiece(params, { bars, seed });
  const beat = 60 / params.bpm;
  return played.bars.slice(0, bars).map(({ time }, i) => played.notes
    .filter((n) => n.track === track && n.time >= time - 0.02 && n.time < played.bars[i + 1].time - 0.02)
    .map((n) => ({ at: Math.round(((n.time - time) / beat) * 4) / 4, step: pc(n.midi - ROOTS[i % 4]), source: n.source })));
}
const say = (notes) => notes.map(({ at, step }) => `${at}:${step}`).join(' ');

test('Figure 100: every bar on a new chord is one shape, its rhythm too; a second bar of a chord answers it', async () => {
  const rhythms = new Set();
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    const bars = (await shapes(piece({ bass: { ...steady, walking: 1, walkingFigure: 1 } }), 'bass', { seed })).map(say);
    assert.equal(new Set(bars.filter((_, i) => i % 4 !== 1)).size, 1, `seed ${seed}: ${bars.slice(0, 4).join(' / ')}`);
    assert.equal(new Set(bars.filter((_, i) => i % 4 === 1)).size, 1, `seed ${seed}`);
    assert.notEqual(bars[0], bars[1]);
    const skipped = await shapes(piece({ bass: { ...steady, walking: 1, walkingFigure: 1, walkingSkips: 0.4 } }), 'bass', { seed });
    const own = skipped.map((bar) => bar.filter((n) => n.source === 'walk-figure').map((n) => n.at).join());
    assert.equal(new Set(own).size, 1, `seed ${seed}: the figure's short notes move: ${own}`);
    rhythms.add(own[0]);
  }
  assert.ok(rhythms.size > 2, 'every piece has the same rhythm');
  assert.ok(NOTE_SOURCES.bass.includes('walk-figure'));
});

test('Figure 0 is the walk as it was; between, that share of the bars keep it, and most that leave end a four', async () => {
  const bass = { ...steady, walking: 1, walkingSkips: 0.2 };
  const notes = async (tracks) => (await recordPiece(piece(tracks), { bars: 12, seed: 4 })).notes;
  assert.deepEqual(await notes({ bass: { ...bass, walkingFigure: 0 }, pad: steady }), await notes({ bass, pad: steady }));
  let kept = 0; let turned = 0; let total = 0;
  for (let seed = 1; seed <= 12; seed += 1) {
    const at = async (walkingFigure) => (await shapes(piece({ bass: { ...steady, walking: 1, walkingFigure } }), 'bass', { seed, bars: 32 })).map(say);
    const [all, some] = [await at(1), await at(0.7)];
    some.forEach((bar, i) => { total += 1; if (bar === all[i]) kept += 1; else if (i % 4 === 3) turned += 1; });
  }
  const left = total - kept;
  assert.ok(Math.abs(kept / total - 0.7) < 0.08, `${kept} of ${total} kept`);
  assert.ok(turned / left > 0.35, `${turned} of ${left} that leave end a four`);
});

test('From the bass 100: the tune’s opening bar is the figure’s, and starts on a note of its chord', async () => {
  let shared = 0; let all = 0;
  for (let seed = 1; seed <= 12; seed += 1) {
    const params = piece({
      bass: { ...steady, walking: 1, walkingFigure: 1 },
      melody: { ...steady, randomness: 0, fromBass: 1, motifRule: { chance: 0, when: 'phrase', pool: [], order: 'weight' } },
    });
    const { bars, notes } = await recordPiece(params, { bars: 9, seed });
    const inBar = (track, i) => notes.filter((n) => n.track === track && n.time >= bars[i].time - 0.02 && n.time < bars[i + 1].time - 0.02);
    const step = (list, i) => list.map((n) => pc(n.midi - ROOTS[i % 4]));
    // Beat by beat, the bass's own first bar (its climb) or second (its way
    // down), all of it a step or so along where that would not start on the chord.
    const SCALE = [0, 2, 4, 5, 7, 9, 10];
    const beatOf = (n, i) => Math.round((n.time - bars[i].time) * 4) / 2;
    const at = (track, i) => new Map(inBar(track, i).filter((n) => beatOf(n, i) % 1 === 0).map((n) => [beatOf(n, i), pc(n.midi - ROOTS[i % 4])]));
    const [up, back, tune] = [at('bass', 0), at('bass', 1), at('melody', 0)];
    all += 1;
    shared += [up, back].some((figure) => tune.size > 1 && new Set([...tune].map(([beat, s]) => (SCALE.indexOf(s) - SCALE.indexOf(figure.get(beat)) + 7) % 7)).size === 1);
    for (let i = 0; i < 8; i += 1) assert.ok([0, 4, 7, 10].includes(step(inBar('melody', i), i)[0]), `seed ${seed} bar ${i + 1}`);
  }
  assert.ok(shared / all >= 0.9, `${shared} of ${all} tunes are the figure's, beat by beat`);
});

test('Loosens: what it may be, and the piece without it is as it was', async () => {
  assert.deepEqual(cleanLoosens({ from: 0.2, bars: 90.2 }), { from: 0.2, bars: 32 });
  assert.deepEqual(cleanLoosens({ from: 0 }), { from: 0, bars: 8 });
  for (const none of [null, {}, { from: 1, bars: 4 }, { from: 'x' }, { from: -1 }, 'x']) assert.equal(cleanLoosens(none), null);
  const set = sanitiseParams({ loosens: { from: 0.1, bars: 6 } });
  assert.deepEqual(sanitiseParams({ bpm: 90 }, set).loosens, { from: 0.1, bars: 6 });
  assert.ok(!('loosens' in sanitiseParams({ loosens: null }, set)));
  assert.ok(!('loosens' in sanitiseParams({})));
  assert.deepEqual(compileGenre(BLUES, { rng: mulberry(1) }).loosens, BLUES.essence.loosens);
  assert.ok(!('loosens' in compileGenre(applyGenreOverrides(BLUES, { loosens: null }), { rng: mulberry(1) })));
  assert.deepEqual(compileGenre(applyGenreOverrides(BLUES, { loosens: { from: 0.5, bars: 3 } }), { rng: mulberry(1) }).loosens, { from: 0.5, bars: 3 });
});

test('Loosens: the opening has one drum pattern and few extra notes, and it is all there after its bars', async () => {
  const seen = { early: 0, late: 0, earlyShort: 0, lateShort: 0, was: 0, wasShort: 0 };
  const EXTRA = ['walk-skip', 'walk-ghost', 'walk-triplet', 'walk-answer'];
  for (let seed = 1; seed <= 12; seed += 1) {
    const read = async (genre) => {
      const params = compileGenre(genre, { rng: mulberry(seed) });
      for (const track of TRACKS) params.tracks[track].state = 'on';
      const played = await recordPiece(params, { bars: 33, seed });
      const bar = (i) => played.notes.filter((n) => n.time >= played.bars[i].time - 0.05 && n.time < played.bars[i + 1].time - 0.05);
      const kit = (i) => bar(i).filter((n) => n.track === 'percussion').map((n) => `${n.kind}${Math.round((n.time - played.bars[i].time) * params.bpm / 15)}`).sort().join();
      const same = (from, to) => Array.from({ length: to - from }, (_, k) => kit(from + k) === kit(from + k - 1)).filter(Boolean).length / (to - from);
      const short = (from, to) => Array.from({ length: to - from }, (_, k) => bar(from + k).filter((n) => EXTRA.includes(n.source)).length).reduce((a, b) => a + b, 0) / (to - from);
      return { same, short };
    };
    const [now, was] = [await read(BLUES), await read(applyGenreOverrides(BLUES, { loosens: null }))];
    seen.early += now.same(3, 9) / 12; seen.earlyShort += now.short(3, 9) / 12;
    seen.late += now.same(20, 32) / 12; seen.lateShort += now.short(20, 32) / 12;
    seen.was += was.same(20, 32) / 12; seen.wasShort += was.short(20, 32) / 12;
  }
  assert.ok(seen.early > 0.65 && seen.late < 0.35, JSON.stringify(seen));
  assert.ok(seen.earlyShort < seen.lateShort * 0.45, JSON.stringify(seen));
  assert.ok(Math.abs(seen.late - seen.was) < 0.12 && Math.abs(seen.lateShort - seen.wasShort) < 0.35, JSON.stringify(seen));
});

// -- who plays -------------------------------------------------------------------------

test('Sits out: the bass always plays, never with fewer than two others, and no turn is left empty', () => {
  const count = Object.fromEntries(TRACKS.map((t) => [t, 0]));
  const turns = [0, 2, 4, 8, 12];
  for (let seed = 1; seed <= 2000; seed += 1) {
    const { tracks } = compileGenre(SITTING, { rng: mulberry(seed) });
    const playing = TRACKS.filter((t) => tracks[t].state === 'on');
    for (const t of TRACKS) if (!playing.includes(t)) { count[t] += 1; assert.equal(tracks[t].entersAt, 0, `seed ${seed}: ${t} switched on waits`); }
    assert.ok(playing.includes('bass') && playing.length >= 3, `seed ${seed}: ${playing}`);
    assert.deepEqual(playing.map((t) => tracks[t].entersAt), turns.slice(0, playing.length), `seed ${seed}: ${playing}`);
  }
  for (const [t, want] of Object.entries({ percussion: 0.1, melody: 0.1, arp: 0.3, pad: 0.25 })) assert.ok(Math.abs(count[t] / 2000 - want) < 0.04, `${t}: ${count[t] / 2000}`);
  // The floor: with nearly everyone asked to go, three stay, but never one at 100.
  const empty = structuredClone(SITTING);
  Object.entries({ percussion: 1, melody: 0.99, arp: 0.98, pad: 0.97 }).forEach(([t, sitsOut]) => { empty.essence.instrumentation.perTrack[t].sitsOut = sitsOut; });
  for (let seed = 1; seed <= 50; seed += 1) {
    const { tracks } = compileGenre(empty, { rng: mulberry(seed) });
    assert.ok(tracks.percussion.state === 'off' && TRACKS.filter((t) => tracks[t].state === 'on').length >= 3, `seed ${seed}`);
  }
});

test('a track that sits out plays from the next bar when it is switched on', async () => {
  let tried = 0;
  for (let seed = 1; tried < 6; seed += 1) {
    const params = compileGenre(SITTING, { rng: mulberry(seed) });
    const quiet = ['percussion', 'arp', 'pad'].find((t) => params.tracks[t].state === 'off');
    if (!quiet) continue;
    tried += 1;
    let bars = 0; let when = null;
    const { notes } = await recordPiece(params, {
      seed, bars: 8,
      during: (engine) => { engine.on('bar', () => { bars += 1; }); },
      at: (engine, now) => { if (bars === 3 && when === null) { when = now; engine.setParams({ tracks: { [quiet]: { state: 'on' } } }); } },
    });
    const first = notes.find((n) => n.track === quiet);
    assert.ok(first && first.time > when && first.time < when + 3 * 240 / params.bpm, `seed ${seed}: ${quiet} at ${first?.time}, asked at ${when}`);
  }
});

test('a melody that comes in half way through a phrase sings what is left of it', async () => {
  const bars = await shapes(piece({ melody: { ...steady, randomness: 0, restBars: 2, entersAt: 2 } }), 'melody', { bars: 12 });
  assert.deepEqual(bars.map((b) => b.length > 0), [0, 0, 1, 1, 1, 1, 0, 0, 1, 1, 0, 0].map(Boolean));
});

let failed = 0;
for (const [name, fn] of tests) {
  try { await fn(); console.log(`ok   ${name}`); } catch (error) { failed += 1; console.log(`FAIL ${name}\n     ${error.stack.split('\n').slice(0, 6).join('\n     ')}`); }
}
console.log(`figure-smoke: ${tests.length - failed}/${tests.length} passed`);
process.exit(failed ? 1 : 0);
