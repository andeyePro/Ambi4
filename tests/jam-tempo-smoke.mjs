#!/usr/bin/env node
/**
 * jam-tempo-smoke — the Jam tempo follower (src/scripts/jam-tempo.js).
 *
 * Pure module, so every scenario is synthesised onsets fed at fixed times and
 * read once per bar, exactly as jamBar() will. Run: node tests/jam-tempo-smoke.mjs
 */
import assert from 'node:assert/strict';
import { createTempoFollower, TEMPO } from '../src/scripts/jam-tempo.js';

let passed = 0;
function check(name, fn) {
  fn();
  passed += 1;
  console.log(`  ok  ${name}`);
}

/** Deterministic PRNG (mulberry32), so jitter tests never flake. */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Drive a follower: `notes(bar, barStart, barSec)` returns onset times for
 * that bar; update runs at every bar line after the bar's notes. The bar line
 * follows the follower's own bpm, as the engine's would.
 */
function drive(f, bars, notes, startBpm, beats = 4) {
  let t = 0;
  let bpm = startBpm;
  const out = [];
  for (let b = 0; b < bars; b += 1) {
    const barSec = (60 / bpm) * beats;
    for (const at of notes(b, t, barSec) || []) f.onset(at, 1);
    t += barSec;
    const r = f.update(t);
    out.push({ ...r, prev: bpm });
    bpm = r.bpm;
  }
  return out;
}

/** A player at `playerBpm` playing every `beatsPerNote` beats, on their own clock. */
function steady(playerBpm, beatsPerNote, { jitter = 0, seed = 1 } = {}) {
  const ioi = (60 / playerBpm) * beatsPerNote;
  const r = rng(seed);
  let next = 0.05;
  return (b, start, barSec) => {
    const out = [];
    while (next < start + barSec) {
      if (next >= start) out.push(next + (jitter ? (r() * 2 - 1) * jitter : 0));
      next += ioi;
    }
    return out;
  };
}

console.log('jam-tempo-smoke');

check('no evidence: the band\'s own bpm, confidence 0', () => {
  const f = createTempoFollower({ bpm: 90, beatsPerBar: 4, minBpm: 60, maxBpm: 160 });
  const out = drive(f, 6, () => [], 90);
  for (const r of out) {
    assert.equal(r.bpm, 90);
    assert.equal(r.confidence, 0);
    assert.equal(r.phaseOffsetSec, 0);
  }
});

check('steady quavers at 96 vs band at 90: converges, never > 3 % a bar', () => {
  const f = createTempoFollower({ bpm: 90, beatsPerBar: 4, minBpm: 60, maxBpm: 160 });
  const out = drive(f, 12, steady(96, 0.5), 90);
  for (const r of out) {
    assert.ok(Math.abs(r.bpm / r.prev - 1) <= TEMPO.MAX_STEP + 1e-9, `step ${r.prev} -> ${r.bpm}`);
  }
  const bar = out.findIndex((r) => Math.abs(r.bpm - 96) < 0.5);
  assert.ok(bar >= 0 && bar <= 5, `reached 96 by bar ${bar + 1}: ${out.map((r) => r.bpm.toFixed(2)).join(' ')}`);
  assert.ok(out[out.length - 1].confidence > 0.8, `confidence ${out[out.length - 1].confidence}`);
  assert.ok(Math.abs(out[out.length - 1].bpm - 96) < 0.5);
});

check('slower player (84 vs 90) converges downward the same way', () => {
  const f = createTempoFollower({ bpm: 90, beatsPerBar: 4 });
  const out = drive(f, 12, steady(84, 0.5), 90);
  assert.ok(Math.abs(out[out.length - 1].bpm - 84) < 0.5, `${out[out.length - 1].bpm}`);
});

check('triplets at the band tempo do not move it (no 2/3 or 3/2 read)', () => {
  const f = createTempoFollower({ bpm: 90, beatsPerBar: 4 });
  const out = drive(f, 8, steady(90, 1 / 3), 90);
  for (const r of out) assert.ok(Math.abs(r.bpm - 90) < 0.5, `${r.bpm}`);
  assert.ok(out[out.length - 1].confidence > 0.8);
});

check('long notes (minims, semibreves) do not halve it', () => {
  for (const beats of [2, 4]) {
    const f = createTempoFollower({ bpm: 90, beatsPerBar: 4 });
    const out = drive(f, 10, steady(90, beats), 90);
    for (const r of out) assert.ok(Math.abs(r.bpm - 90) < 0.5, `${beats}: ${r.bpm}`);
  }
});

check('mixed triplets, crotchets and minims at 96 still read 96', () => {
  const f = createTempoFollower({ bpm: 92, beatsPerBar: 4 });
  const beat = 60 / 96;
  const pattern = [1, 1, 1 / 3, 1 / 3, 1 / 3, 2, 0.5, 0.5, 1]; // beats per note, 7-beat loop
  let next = 0.02;
  let k = 0;
  const out = drive(f, 14, (b, start, barSec) => {
    const notes = [];
    while (next < start + barSec) {
      notes.push(next);
      next += pattern[k % pattern.length] * beat;
      k += 1;
    }
    return notes;
  }, 92);
  assert.ok(Math.abs(out[out.length - 1].bpm - 96) < 0.6, `${out.map((r) => r.bpm.toFixed(1)).join(' ')}`);
});

check('a rest leaves the tempo unchanged', () => {
  const f = createTempoFollower({ bpm: 90, beatsPerBar: 4 });
  const play = steady(96, 0.5);
  const out = drive(f, 20, (b, s, d) => {
    const notes = play(b, s, d); // keep the generator's clock running
    return b < 8 ? notes : [];
  }, 90);
  const atRest = out[8].bpm;
  for (let i = 8; i < out.length; i += 1) assert.equal(out[i].bpm, atRest, `bar ${i + 1}`);
  assert.equal(out[out.length - 1].confidence, 0, 'evidence ages out of the window');
});

check('a rest inside a phrase: the IOI across it votes for nothing', () => {
  const f = createTempoFollower({ bpm: 90, beatsPerBar: 4 });
  const beat = 60 / 90;
  for (let i = 0; i < 8; i += 1) f.onset(i * beat, 1);
  // 5.3 beats of silence, which folds to no subdivision.
  for (let i = 0; i < 8; i += 1) f.onset(7 * beat + 5.3 * beat + i * beat, 1);
  const r = f.update(20 * beat);
  assert.ok(Math.abs(r.bpm - 90) < 1e-9);
});

check('+/-20 ms jitter on quavers at the band tempo stays within 1 bpm', () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    const f = createTempoFollower({ bpm: 90, beatsPerBar: 4 });
    const out = drive(f, 24, steady(90, 0.5, { jitter: 0.02, seed }), 90);
    for (const r of out) assert.ok(Math.abs(r.bpm - 90) <= 1, `seed ${seed}: ${r.bpm}`);
  }
});

check('a single flurry of grace notes does not move it', () => {
  const f = createTempoFollower({ bpm: 90, beatsPerBar: 4 });
  const beat = 60 / 90;
  const out = drive(f, 10, (b, start) => {
    const notes = [0, 1, 2, 3].map((i) => start + i * beat);
    if (b === 5) notes.push(start + 2 * beat - 0.12, start + 2 * beat - 0.08, start + 2 * beat - 0.04);
    return notes.sort((x, y) => x - y);
  }, 90);
  for (const r of out) assert.ok(Math.abs(r.bpm - 90) < 1e-9, `${r.bpm}`);
});

check('clamped to [minBpm, maxBpm]', () => {
  const f = createTempoFollower({ bpm: 98, beatsPerBar: 4, minBpm: 60, maxBpm: 100 });
  const out = drive(f, 12, steady(106, 0.5), 98);
  for (const r of out) assert.ok(r.bpm <= 100 + 1e-9);
  assert.ok(Math.abs(out[out.length - 1].bpm - 100) < 1e-9);
  const g = createTempoFollower({ bpm: 500, minBpm: 60, maxBpm: 100 });
  assert.equal(g.update(1).bpm, 100);
});

check('several updates inside one bar still respect 3 % per bar', () => {
  const f = createTempoFollower({ bpm: 90, beatsPerBar: 4 });
  const beat = 60 / 96;
  for (let i = 0; i < 64; i += 1) f.onset(i * beat * 0.5, 1);
  let prev = 90;
  const t0 = 32 * beat * 0.5;
  for (let k = 0; k < 4; k += 1) {
    const r = f.update(t0 + k * 0.25); // four reads in one second, under one bar
    prev = r.bpm;
  }
  // The first read may take one bar's step; the other three span 0.75 s, under a
  // third of a bar, so together they add under a third of another step.
  assert.ok(prev / 90 <= (1 + TEMPO.MAX_STEP) * (1 + TEMPO.MAX_STEP / 3) + 1e-9, `${prev}`);
});

check('phaseOffsetSec: a player 40 ms late reads about +0.04', () => {
  const f = createTempoFollower({ bpm: 90, beatsPerBar: 4 });
  const beat = 60 / 90;
  const out = drive(f, 4, (b, start) => [0, 1, 2, 3].map((i) => start + i * beat + 0.04), 90);
  assert.ok(Math.abs(out[3].phaseOffsetSec - 0.04) < 0.002, `${out[3].phaseOffsetSec}`);
  const g = createTempoFollower({ bpm: 90, beatsPerBar: 4 });
  const early = drive(g, 4, (b, start) => [1, 2, 3, 4].map((i) => start + i * beat - 0.03), 90);
  assert.ok(Math.abs(early[3].phaseOffsetSec + 0.03) < 0.002, `${early[3].phaseOffsetSec}`);
});

check('reset forgets the evidence and sets the bpm', () => {
  const f = createTempoFollower({ bpm: 90, beatsPerBar: 4 });
  drive(f, 6, steady(96, 0.5), 90);
  f.reset(100);
  const r = f.update(1000);
  assert.equal(r.bpm, 100);
  assert.equal(r.confidence, 0);
});

check('deterministic: same input, same output, bit for bit', () => {
  const run = () => {
    const f = createTempoFollower({ bpm: 90, beatsPerBar: 4 });
    return JSON.stringify(drive(f, 16, steady(95, 0.5, { jitter: 0.015, seed: 9 }), 90));
  };
  assert.equal(run(), run());
});

check('garbage input is ignored', () => {
  const f = createTempoFollower({ bpm: 90 });
  f.onset(NaN, 1);
  f.onset(1, -1);
  f.onset('x');
  const r = f.update(5);
  assert.equal(r.bpm, 90);
  assert.equal(r.confidence, 0);
  assert.deepEqual(f.update(NaN), { bpm: 90, confidence: 0, phaseOffsetSec: 0 });
});

console.log(`jam-tempo-smoke: ${passed} checks passed`);
