/**
 * Endings, and tracks that sit pieces out — run with:
 *   node tests/ending-smoke.mjs
 *
 * What may be written (src/scripts/ending.js), then 12-Bar Blues told to finish
 * at many places, read from the notes and chords the engine publishes.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mulberry, recordPiece } from './fixtures/genre-equivalence.mjs';
import { applyGenreOverrides, compileGenre } from '../src/scripts/genre-compiler.js';
import { cleanEnding, cleanIntro, endingFault } from '../src/scripts/ending.js';
import { sanitiseParams } from '../src/scripts/ambient-engine.js';

globalThis.document = { hidden: false, addEventListener() {}, removeEventListener() {} };
const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const BLUES = JSON.parse(readFileSync(new URL('../src/data/genres/blues.json', import.meta.url), 'utf8'));

test('an ending is bars of written chords; a fault says why, and is never stored', () => {
  assert.deepEqual(cleanEnding({ chords: ' I7  IV7|I7 V7 |I7 ', slows: 0.9 }), { chords: 'I7 IV7 | I7 V7 | I7', slows: 0.5 });
  for (const bad of ['I7 | | I7', 'I7 | I7 V7', 'H7 | I', 'I I I I I | I', Array(9).fill('I').join('|')]) {
    assert.ok(endingFault(bad), bad);
    assert.equal(cleanEnding({ chords: bad }), null, bad);
  }
  assert.equal(endingFault(''), null);
  const kept = sanitiseParams({ harmony: { ending: { chords: 'IV | I', slows: 0.1 } } });
  assert.deepEqual(sanitiseParams({ harmony: { ending: { chords: 'zz' } } }, kept).harmony.ending, { chords: 'IV | I', slows: 0.1 });
  assert.ok(!('ending' in sanitiseParams({ harmony: { ending: null } }, kept).harmony));
  assert.ok(!('ending' in applyGenreOverrides(BLUES, { ending: null }).essence.chordLanguage));
});

/** The piece told to finish in bar `from`: its notes and chords, and where the ending began. */
async function finished(params, from, seed) {
  let asked = false;
  const out = await recordPiece(params, {
    seed, bars: from + 6,
    at: (engine) => { if (!asked && out0.bars > from) { asked = true; engine.finish(); } },
    during: (engine) => { engine.on('bar', () => { out0.bars += 1; }); engine.on('state', (s) => { if (s.finished) out0.over = true; }); },
  });
  return out;
}
let out0;
const run = async (params, from, seed) => { out0 = { bars: 0 }; return finished(params, from, seed); };

test('12-Bar Blues ends on its turnaround, slowing, and everyone lands together', async () => {
  for (let seed = 1; seed <= 6; seed += 1) {
    const params = compileGenre(BLUES, { rng: mulberry(seed) });
    params.tracks.pad.state = seed % 3 ? 'on' : 'off';
    params.tracks.arp.state = seed % 2 ? 'on' : 'off';
    // Nobody resting when the end comes.
    for (const track of ['melody', 'percussion']) params.tracks[track].state = 'on';
    const from = 8 + seed;
    const { bars, chords, notes } = await run(params, from, seed);
    const last = notes.filter((n) => n.source === 'closing');
    assert.ok(last.length, `seed ${seed}: it closes`);
    const land = Math.min(...last.map((n) => n.time));
    const at = bars.findIndex((b) => Math.abs(b.time - land) < 0.01);
    assert.equal(bars.length - 1, at, `seed ${seed}: nothing follows the last chord`);
    const names = chords.filter((c) => c.time > bars[at - 2].time - 0.01).map((c) => c.name);
    const roots = chords.filter((c) => c.time > bars[at - 2].time - 0.01).map((c) => (((c.midis[0] ?? 0) % 12) + 12) % 12);
    assert.equal(names.length, 5, `seed ${seed}: ${names}`);
    assert.ok(names.every((n) => /7/.test(n)) && names[0] === names[2] && names[2] === names[4], `seed ${seed}: ${names} ${roots}`);
    const lengths = [bars[at - 1].time - bars[at - 2].time, land - bars[at - 1].time];
    assert.ok(lengths[1] > 1.08 * lengths[0], `seed ${seed}: the last bar is slower (${lengths})`);
    const playing = new Set(last.map((n) => n.track));
    for (const track of ['bass', 'melody', ...(params.tracks.pad.state === 'on' ? ['pad'] : [])]) assert.ok(playing.has(track), `seed ${seed}: ${track} lands`);
    assert.ok(last.filter((n) => ['pad', 'arp', 'melody'].includes(n.track)).length >= 4, `seed ${seed}: the chord is whole with the pad ${params.tracks.pad.state}`);
    assert.ok(notes.some((n) => n.track === 'percussion' && Math.abs(n.time - land) < 0.02), `seed ${seed}: the kit lands`);
    for (const track of ['melody', 'bass', 'percussion']) {
      assert.ok(notes.some((n) => n.track === track && n.time > bars[at - 2].time - 0.05 && n.time < land - 0.1), `seed ${seed}: ${track} plays the ending`);
    }
    assert.ok(!notes.some((n) => n.time > land + 0.3), `seed ${seed}: silence after`);
  }
});

test('12-Bar Blues opens on its intro, player by player, then starts its twelve bars', async () => {
  assert.equal(cleanIntro(' V7|IV7 I7 '), 'V7 | IV7 I7');
  assert.equal(cleanIntro('V7 | | I7'), null);
  for (let seed = 1; seed <= 6; seed += 1) {
    const params = compileGenre(BLUES, { rng: mulberry(seed) });
    // Everyone in, whoever this piece leaves out, each at the genre's own bar.
    for (const [track, { entersAt }] of Object.entries(BLUES.essence.instrumentation.perTrack)) if (entersAt !== undefined) Object.assign(params.tracks[track], { state: 'on', entersAt });
    params.tracks.pad.state = seed % 3 ? 'on' : 'off';
    const { bars, chords, notes } = await recordPiece(params, { seed, bars: 19 });
    const at = (i) => chords.filter((c) => c.time > bars[i].time - 0.01 && c.time < bars[i + 1].time - 0.01).map((c) => c.name);
    const [five, four, [one, fourAgain], [oneAgain, fiveAgain], home] = [at(0), at(1), at(2), at(3), at(4)];
    assert.ok(five[0] === fiveAgain && four[0] === fourAgain && one === oneAgain && home[0] === one && new Set([five[0], four[0], one]).size === 3, `seed ${seed}: ${[five, four, one, fourAgain, home]}`);
    const first = (track) => bars.findIndex((b, i) => notes.some((n) => n.track === track && n.time > b.time - 0.06 && n.time < (bars[i + 1]?.time ?? Infinity) - 0.06));
    const [bass, kit, lead, arp, pad] = ['bass', 'percussion', 'melody', 'arp', 'pad'].map(first);
    assert.deepEqual([bass, kit], [0, 2], `seed ${seed}`);
    assert.ok(lead >= 4 && lead < 8 && arp >= 8 && arp < 12 && (seed % 3 ? pad >= 12 : pad === -1), `seed ${seed}: ${[lead, arp, pad]}`);
  }
});

test('with none written, a piece closes on its home chord at the next bar, as before', async () => {
  const params = compileGenre(applyGenreOverrides(BLUES, { ending: null }), { rng: mulberry(2) });
  params.tracks.pad.state = 'on';
  const { notes } = await run(params, 9, 2);
  assert.deepEqual([...new Set(notes.filter((n) => n.source === 'closing').map((n) => n.track))].sort(), ['bass', 'pad']);
});

test('Sits out: that share of pieces leave the track off, each track by itself', () => {
  const count = { pad: 0, arp: 0, both: 0 };
  const genre = structuredClone(BLUES);
  Object.assign(genre.essence.instrumentation.perTrack.pad, { sitsOut: 0.2 });
  Object.assign(genre.essence.instrumentation.perTrack.arp, { sitsOut: 0.3 });
  for (const row of Object.values(genre.essence.instrumentation.perTrack)) row.state = 'on';
  for (let seed = 1; seed <= 3000; seed += 1) {
    const { pad, arp, melody } = compileGenre(genre, { rng: mulberry(seed) }).tracks;
    count.pad += pad.state === 'off'; count.arp += arp.state === 'off'; count.both += pad.state === 'off' && arp.state === 'off';
    assert.equal(melody.state, 'on');
  }
  for (const [key, want] of [['pad', 0.2], ['arp', 0.3], ['both', 0.06]]) assert.ok(Math.abs(count[key] / 3000 - want) < 0.03, `${key}: ${count[key] / 3000}`);
});

let failed = 0;
for (const [name, fn] of tests) {
  try { await fn(); console.log(`ok   ${name}`); } catch (error) { failed += 1; console.log(`FAIL ${name}\n     ${error.stack.split('\n').slice(0, 6).join('\n     ')}`); }
}
console.log(`ending-smoke: ${tests.length - failed}/${tests.length} passed`);
process.exit(failed ? 1 : 0);
