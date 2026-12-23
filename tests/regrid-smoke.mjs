/**
 * open question 58: a grid keeps every step's place in TIME when its step size
 * changes, and the step grid's swung slots are the engine's own swing law.
 * Run with:  node tests/regrid-smoke.mjs
 *
 * Before, a lane kept each step's slot NUMBER: four on the floor at
 * semiquavers (0 4 8 12) became one kick a bar at crotchets.
 */
import assert from 'node:assert/strict';

globalThis.document = { hidden: true, addEventListener() {} };
const engine = await import('../src/scripts/ambient-engine.js');
const { regridSequencers, regridArpSequencers, arpLaneLength, ARP_RATES, swungSlots, swungBeat, laneSlotsFor, stepsPerBarAt, metrePulses, ALL_STEP_RESOLUTIONS, createEngine } = engine;

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

const lane = (beats, on = {}) => Array.from({ length: laneSlotsFor(beats) }, (_, i) => (
  { on: i in on, prob: 1, vmin: 0.5, vmax: 0.9, ...(on[i] || {}) }));
const seq = (steps, mode = 'manual') => [{ mode, weights: [1], steps }];
const move = (steps, from, to, metre = '4/4', mode = 'manual') => regridSequencers(seq(steps, mode), from, to, metre)[0].steps;
const lit = (steps) => steps.flatMap((s, i) => (s.on ? [i] : []));

test('four on the floor is four on the floor at every straight step size, there and back', () => {
  const kick = lane(0.25, { 0: {}, 4: {}, 8: {}, 12: {} });
  assert.deepEqual(lit(move(kick, 0.25, 1)), [0, 1, 2, 3]);
  assert.deepEqual(lit(move(kick, 0.25, 0.125)), [0, 8, 16, 24]);
  assert.deepEqual(lit(move(move(kick, 0.25, 1), 1, 0.25)), [0, 4, 8, 12]);
});

test('every step lands within half a new step of where it sounded, inside the bar, at every pair of sizes', () => {
  for (const metre of ['4/4', '3/4', '6/8', '7/8', '5/4']) {
    for (const from of ALL_STEP_RESOLUTIONS) {
      for (const to of ALL_STEP_RESOLUTIONS) {
        const n = stepsPerBarAt(metre, from);
        const m = stepsPerBarAt(metre, to);
        for (let i = 0; i < n; i++) {
          const out = lit(move(lane(from, { [i]: {} }), from, to, metre));
          assert.equal(out.length, 1, `${metre} ${from}->${to} step ${i}: ${out}`);
          assert.ok(out[0] < m, `${metre} ${from}->${to} step ${i} left the bar`);
          const off = Math.abs(out[0] * to - i * from);
          assert.ok(off <= to / 2 + 1e-6 || out[0] === m - 1, `${metre} ${from}->${to} step ${i} moved ${off} beats`);
        }
      }
    }
  }
});

test('steps that land together merge, and the one nearest the slot speaks', () => {
  const out = move(lane(0.25, { 4: { vmax: 0.7, midi: 60 }, 5: { vmax: 1, midi: 62 } }), 0.25, 1);
  assert.deepEqual(lit(out), [1]);
  assert.equal(out[1].vmax, 0.7);
  assert.equal(out[1].midi, 60);
  // A sounding step beats a silent one that sits nearer.
  assert.deepEqual(lit(move(lane(0.25, { 5: {} }), 0.25, 1)), [1]);
});

test('a tied run keeps its length, and stops before the next step that sounds', () => {
  const tied = (steps) => steps.flatMap((s, i) => (s.tie === true ? [i] : []));
  const run = lane(0.25, { 0: { tie: true }, 8: {} });
  for (const i of [1, 2]) run[i].tie = true;
  assert.deepEqual(tied(move(run, 0.25, 0.125)), [0, 1, 2, 3, 4, 5, 6]);
  assert.deepEqual(tied(move(run, 0.25, 0.5)), [0]);
  assert.deepEqual(tied(move(run, 0.25, 1)), []);
});

test('an untouched Auto lane stays all-on; a kit moves lane by lane; absent fields go as null', () => {
  assert.equal(lit(move(lane(0.25, Object.fromEntries(Array.from({ length: 20 }, (_, i) => [i, {}]))), 0.25, 0.125, '4/4', 'auto')).length, 40);
  const kit = regridSequencers([{ mode: 'manual', weights: [1], hand: true, steps: { low: lane(0.25, { 8: {} }), high: lane(0.25, { 2: {} }) } }], 0.25, 0.5)[0];
  assert.deepEqual([lit(kit.steps.low), lit(kit.steps.high), kit.hand], [[4], [1], true]);
  for (const key of ['tie', 'gate', 'group', 'midi']) assert.equal(kit.steps.low[0][key], null);
});

test('the engine moves nothing by itself: a stepBeats that arrives with its lanes keeps them', () => {
  const e = createEngine();
  const steps = lane(1, { 0: {}, 1: {}, 2: {}, 3: {} });
  e.setParams({ tracks: { melody: { stepBeats: 1, sequencers: seq(steps) } } });
  assert.deepEqual(lit(e.getParams().tracks.melody.sequencers[0].steps), [0, 1, 2, 3]);
  // The page's payload: moved lanes and the new size together, nothing stale left behind.
  const now = e.getParams().tracks.melody;
  e.setParams({ tracks: { melody: { stepBeats: 0.25, sequencers: regridSequencers(now.sequencers, 1, 0.25) } } });
  assert.deepEqual(lit(e.getParams().tracks.melody.sequencers[0].steps), [0, 4, 8, 12]);
});

test('a new arp Rate keeps every step at its place in the bar, in every metre', () => {
  const arpLane = (on) => Array.from({ length: 20 }, (_, i) => ({ on: on.includes(i), prob: 1, vmin: 0.5, vmax: 0.9 }));
  const go = (on, from, to, metre = '4/4') => regridArpSequencers(seq(arpLane(on)), from, to, metre)[0].steps;
  assert.deepEqual(lit(go([0, 2, 5], '1/8', '1/16')), [0, 4, 10]);
  assert.deepEqual(lit(go([0, 4, 10], '1/16', '1/8')), [0, 2, 5]);
  assert.deepEqual(lit(go([0, 1, 2, 3], '1/4', '1/8T')), [0, 3, 6, 9]);
  for (const metre of ['4/4', '3/4', '6/8', '7/8', '5/4']) {
    for (const from of Object.keys(ARP_RATES)) for (const to of Object.keys(ARP_RATES)) {
      const m = arpLaneLength(metre, to);
      for (let i = 0; i < arpLaneLength(metre, from); i++) {
        const steps = go([i], from, to, metre);
        const out = lit(steps);
        assert.equal(steps.length, 20);
        assert.equal(out.length, 1, `${metre} ${from}->${to} step ${i}: ${out}`);
        assert.ok(out[0] < m, `${metre} ${from}->${to} step ${i} left the bar`);
        const off = Math.abs(out[0] * ARP_RATES[to] - i * ARP_RATES[from]);
        assert.ok(off <= ARP_RATES[to] / 2 + 1e-6 || out[0] === m - 1, `${metre} ${from}->${to} step ${i} moved ${off} beats`);
      }
    }
  }
});

test('swungSlots: straight at 0, long-short at 1, pulses and the barline never move', () => {
  assert.deepEqual(swungSlots('4/4', 0.25, 16, 0), Array.from({ length: 17 }, (_, i) => i / 4));
  assert.deepEqual(swungSlots('4/4', 0.25, 4, 1), [0, 0.375, 0.75, 0.875, 1]);
  for (const metre of ['4/4', '6/8', '7/8', '9/8', '7/16']) {
    const beats = metrePulses(metre).reduce((a, b) => a + b, 0);
    const n = stepsPerBarAt(metre, 0.25);
    const edges = swungSlots(metre, 0.25, n, 0.8);
    assert.ok(Math.abs(edges[n] - beats) < 1e-9, `${metre}: the bar ends at ${edges[n]}`);
    let at = 0;
    for (const pulse of metrePulses(metre)) { assert.ok(edges.some((e) => Math.abs(e - at) < 1e-9), `${metre}: pulse at ${at} moved`); at += pulse; }
    for (let i = 0; i < n; i++) assert.ok(edges[i + 1] > edges[i]);
  }
  assert.equal(swungSlots('4/4', 0.5, 2, 0.3)[1], swungBeat(0.5, 0.5, 0.3));
});

let failures = 0;
for (const [name, fn] of tests) {
  try { await fn(); console.log(`  ok    ${name}`); } catch (error) {
    failures += 1;
    console.log(`  FAIL  ${name}\n        ${error.message.split('\n').slice(0, 4).join(' ')}`);
  }
}
console.log(`\n${tests.length - failures}/${tests.length} passed`);
process.exit(failures ? 1 : 0);
