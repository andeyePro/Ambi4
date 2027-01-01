/**
 * Players who listen to each other — run with:
 *   node tests/listening-smoke.mjs
 *
 * The rules first (src/scripts/listening.js), then 12-Bar Blues at the engine:
 * how often its lead and bass grind, land together and leave each other room,
 * with Listens at 0 and at 1.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mulberry, recordPiece } from './fixtures/genre-equivalence.mjs';
import { compileGenre } from '../src/scripts/genre-compiler.js';
import { bassHears, grinds, leadHears } from '../src/scripts/listening.js';

globalThis.document = { hidden: false, addEventListener() {}, removeEventListener() {} };
const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('a semitone grinds in any octave, and nothing else does', () => {
  assert.deepEqual([1, 11, 13, 23, -1].map((d) => grinds(60 + d, 60)), [true, true, true, true, true]);
  assert.deepEqual([0, 2, 3, 6, 7, 10, 12].map((d) => grinds(60 + d, 60)), Array(7).fill(false));
});

test('the lead takes the bass’s timing, and steps off a grinding note', () => {
  const note = { beat: 1, at: 1, duration: 1, degree: 61, velocity: 0.6, nudge: 0.01, source: 'motif', secPerBeat: 0.5 };
  const bass = [{ at: 1, until: 2, midi: 36, nudge: -0.004 }];
  const hear = (amount) => leadHears({ notes: [note], bass, amount, random: () => 0.5, pitch: (n) => n.degree, home: (n) => n.degree, changes: () => false })[0];
  assert.equal(hear(0), note);
  assert.equal(hear(1).nudge, -0.004);
  assert.equal(grinds(hear(1).degree, 36), false);
});

test('the bass keeps out of a busy beat and answers in an empty one', () => {
  const line = [0, 0.6, 1, 2, 3].map((at) => ({ at, midi: 40 + at, velocity: 0.6, source: at === 0.6 ? 'walk-ghost' : 'walk' }));
  const { line: kept, answers } = bassHears({ line, lead: [0, 0.5], amount: 1, random: () => 0.1 });
  assert.equal(kept.some((n) => n.source === 'walk-ghost'), false);
  assert.ok(kept[0].velocity < 0.6 && kept[1].velocity > 0.6);
  assert.deepEqual(answers.map(({ before }) => before.at), [2, 3]);
});

const BLUES = JSON.parse(readFileSync(new URL('../src/data/genres/blues.json', import.meta.url), 'utf8'));
// A tune in phrases keeps its own notes whatever it hears, so its part here is
// the cell turned over bar by bar, in the scale that grinds most.
const play = async (listens) => {
  const genre = JSON.parse(JSON.stringify(BLUES));
  delete genre.essence.instrumentation.perTrack.melody.phraseForm;
  Object.assign(genre.essence.instrumentation.perTrack.melody, { scaleCents: [0, 300, 500, 600, 700, 1000], state: 'on' });
  genre.essence.instrumentation.perTrack.melody.listens = listens;
  genre.essence.instrumentation.perTrack.bass.walkingListens = listens;
  const out = { together: 0, grind: 0, late: [], busy: [], gap: [], notes: [] };
  for (let seed = 1; seed <= 6; seed += 1) {
    const params = compileGenre(genre, { rng: mulberry(seed) });
    const { notes } = await recordPiece(params, { seed, bars: 24 });
    const beat = 60 / params.bpm;
    const lead = notes.filter((n) => n.track === 'melody');
    const bass = notes.filter((n) => n.track === 'bass');
    for (const n of lead) {
      const near = bass.filter((b) => Math.abs(b.time - n.time) < 0.2 * beat).sort((a, b) => Math.abs(a.time - n.time) - Math.abs(b.time - n.time))[0];
      if (!near) continue;
      out.together += 1;
      out.late.push(Math.abs(near.time - n.time));
      if (grinds(n.midi, near.midi)) out.grind += 1;
    }
    for (const b of bass.filter((n) => n.source === 'walk')) (lead.some((n) => Math.abs(n.time - b.time) < 0.6 * beat) ? out.busy : out.gap).push(b.velocity);
    out.notes.push(...notes.filter((n) => n.source === 'walk-answer'));
    out.other = notes.filter((n) => n.track === 'percussion' || n.track === 'pad').map((n) => [n.track, n.midi, Math.round(n.time * 1e6)]);
  }
  return out;
};
const middle = (list) => [...list].sort((a, b) => a - b)[list.length >> 1];
const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length;

test('12-Bar Blues: listening, they grind less, land together and leave room; the pad and kit do not move', async () => {
  const [deaf, hearing] = [await play(0), await play(1)];
  assert.ok(hearing.grind / hearing.together < 0.4 * (deaf.grind / deaf.together), `grinding ${deaf.grind}/${deaf.together} became ${hearing.grind}/${hearing.together}`);
  assert.ok(middle(hearing.late) < 0.001 && middle(deaf.late) > 0.004, `apart by ${middle(deaf.late)} s became ${middle(hearing.late)} s`);
  const room = ({ gap, busy }) => mean(gap) / mean(busy);
  assert.ok(room(hearing) > room(deaf) + 0.05, `the bass plays up in the gaps: ${room(deaf)} became ${room(hearing)}`);
  assert.equal(deaf.notes.length, 0);
  assert.ok(hearing.notes.length > 10, `${hearing.notes.length} pickups`);
  assert.deepEqual(hearing.other, deaf.other);
});

let failed = 0;
for (const [name, fn] of tests) {
  try { await fn(); console.log(`ok   ${name}`); } catch (error) { failed += 1; console.log(`FAIL ${name}\n     ${error.message}`); }
}
console.log(`listening-smoke: ${tests.length - failed}/${tests.length} passed`);
process.exit(failed ? 1 : 0);
