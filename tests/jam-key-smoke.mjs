#!/usr/bin/env node
/**
 * jam-key-smoke — the Jam key follower (src/scripts/jam-key.js).
 *
 * Every scenario is a monophonic line written out bar by bar as
 * [pitchClass, beats] pairs (4/4, so the strong beats are 1 and 3) and fed as
 * jamBar() will: note() per finished note, update() at each bar line.
 * Run: node tests/jam-key-smoke.mjs
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createKeyFollower, KEY_MODES, KEY } from '../src/scripts/jam-key.js';

let passed = 0;
function check(name, fn) {
  fn();
  passed += 1;
  console.log(`  ok  ${name}`);
}

const C = 0, Cs = 1, D = 2, Ds = 3, E = 4, F = 5, Fs = 6, G = 7, Gs = 8, A = 9, As = 10, B = 11;

/** Feed bars of [pc, beats]; returns one update() result per bar. */
function play(f, bars) {
  const out = [];
  for (const bar of bars) {
    let beat = 0;
    for (const [pc, beats] of bar) {
      f.note(pc, beats, beat === 0 || beat === 2);
      beat += beats;
    }
    out.push(f.update());
  }
  return out;
}
const repeat = (bars, n) => Array.from({ length: n }, (_, i) => bars[i % bars.length]);

// C major lines: scalewise, arpeggios, ending on C or G.
const C_MAJOR = [
  [[C, 1], [D, 0.5], [E, 0.5], [F, 1], [G, 1]],
  [[A, 1], [G, 1], [E, 1], [C, 1]],
  [[B, 0.5], [C, 0.5], [D, 1], [G, 2]],
  [[F, 1], [E, 1], [D, 1], [C, 1]],
];
// G major, the key a fifth up: F sharp, resting on G.
const G_MAJOR = [
  [[G, 1], [A, 0.5], [B, 0.5], [C, 1], [D, 1]],
  [[E, 1], [Fs, 1], [G, 2]],
  [[D, 1], [B, 1], [Fs, 0.5], [A, 0.5], [G, 1]],
  [[C, 1], [B, 1], [A, 1], [G, 1]],
];

console.log('jam-key-smoke');

check('the mode table matches SCALES in ambient-engine.js (data copy, not drift)', () => {
  const src = readFileSync(new URL('../src/scripts/ambient-engine.js', import.meta.url), 'utf8');
  for (const [name, ivs] of Object.entries(KEY_MODES)) {
    const m = src.match(new RegExp(`\\n\\s+${name}: \\[([0-9, ]+)\\]`));
    assert.ok(m, `${name} not in SCALES`);
    assert.deepEqual(m[1].split(',').map((x) => Number(x.trim())), ivs, name);
  }
});

check('no evidence: the current key, confidence 0', () => {
  const f = createKeyFollower({ tonicPc: 2, mode: 'dorian' });
  for (let i = 0; i < 6; i += 1) {
    assert.deepEqual(f.update(), { tonicPc: 2, mode: 'dorian', confidence: 0, changed: false });
  }
});

check('a line entirely in the current key never proposes a change', () => {
  const f = createKeyFollower({ tonicPc: C, mode: 'ionian' });
  const out = play(f, repeat(C_MAJOR, 32));
  for (const r of out) {
    assert.equal(r.changed, false);
    assert.equal(r.tonicPc, C);
    assert.equal(r.mode, 'ionian');
  }
  assert.ok(out[out.length - 1].confidence > 0.9, `${out[out.length - 1].confidence}`);
});

check('the same C major line against A aeolian (relative minor) stays put', () => {
  const f = createKeyFollower({ tonicPc: A, mode: 'aeolian' });
  for (const r of play(f, repeat(C_MAJOR, 16))) assert.equal(r.changed, false);
});

check('a chromatic passing note does not move it', () => {
  const f = createKeyFollower({ tonicPc: C, mode: 'ionian' });
  const bars = repeat(C_MAJOR, 16);
  bars[5] = [[F, 1], [Fs, 0.5], [G, 0.5], [A, 1], [G, 1]];
  bars[6] = [[G, 1], [Gs, 0.5], [A, 0.5], [B, 1], [C, 1]];
  for (const r of play(f, bars)) assert.equal(r.changed, false);
});

check('a passing note every bar (blue note, short and weak) still does not', () => {
  const f = createKeyFollower({ tonicPc: C, mode: 'ionian' });
  const bars = repeat([[[C, 1], [D, 0.75], [Ds, 0.25], [E, 1], [G, 1]], [[A, 1], [G, 1], [E, 1], [C, 1]]], 16);
  for (const r of play(f, bars)) assert.equal(r.changed, false);
});

check('eight bars in the key a fifth up proposes it once, with confidence', () => {
  const f = createKeyFollower({ tonicPc: C, mode: 'ionian' });
  const out = play(f, [...repeat(C_MAJOR, 4), ...repeat(G_MAJOR, 8), ...repeat(G_MAJOR, 8)]);
  const changes = out.map((r, i) => (r.changed ? i : -1)).filter((i) => i >= 0);
  assert.equal(changes.length, 1, `changes at bars ${changes}`);
  const at = changes[0];
  assert.ok(at >= 4 + KEY.OUTSIDE_BARS - 1 && at < 12, `changed at bar ${at + 1}`);
  assert.equal(out[at].tonicPc, G);
  assert.equal(out[at].mode, 'ionian');
  assert.ok(out[at].confidence >= 0.5, `confidence ${out[at].confidence}`);
  for (let i = at; i < out.length; i += 1) assert.equal(out[i].tonicPc, G);
});

check('fewer than OUTSIDE_BARS bars outside: no change', () => {
  const f = createKeyFollower({ tonicPc: C, mode: 'ionian' });
  const bars = [...repeat(C_MAJOR, 4), ...repeat(G_MAJOR, KEY.OUTSIDE_BARS - 1), ...repeat(C_MAJOR, 8)];
  for (const r of play(f, bars)) assert.equal(r.changed, false);
});

check('relative minor resolved by held and cadence notes: E aeolian, not G ionian', () => {
  const f = createKeyFollower({ tonicPc: C, mode: 'ionian' });
  const E_MINOR = [
    [[E, 2], [Fs, 0.5], [G, 0.5], [B, 1]],
    [[A, 1], [G, 1], [Fs, 1], [E, 1]],
    [[B, 1], [G, 1], [E, 2]],
    [[D, 1], [C, 1], [B, 1], [E, 1]],
  ];
  const out = play(f, repeat(E_MINOR, 10));
  const ch = out.filter((r) => r.changed);
  assert.equal(ch.length, 1);
  assert.equal(ch[0].tonicPc, E);
  assert.equal(ch[0].mode, 'aeolian');
});

check('an F major line resting on C reads as F major, not C mixolydian (same seven notes)', () => {
  // Bars end on C, the longest note is C, and B flat is in it: the old
  // tonic-only term heard C mixolydian. F and A carry the line; E and G pass.
  const F_ON_C = [
    [[F, 1], [G, 0.5], [A, 0.5], [As, 1], [C, 1]],
    [[A, 1], [F, 1], [G, 1], [C, 1]],
    [[D, 1], [As, 1], [A, 1], [F, 1]],
    [[E, 1], [F, 1], [C, 2]],
  ];
  for (const [t, m] of [[C, 'ionian'], [G, 'ionian'], [D, 'dorian']]) {
    const f = createKeyFollower({ tonicPc: t, mode: m });
    const ch = play(f, repeat(F_ON_C, 16)).filter((r) => r.changed);
    assert.equal(ch.length, 1, `from ${t} ${m}`);
    assert.deepEqual([ch[0].tonicPc, ch[0].mode], [F, 'ionian'], `from ${t} ${m}`);
  }
});

check('a line truly in C mixolydian (C E G centred, B flat colour) still reads as C mixolydian', () => {
  const C_MIXO = [
    [[C, 1], [E, 1], [G, 1], [As, 1]],
    [[C, 2], [As, 1], [G, 1]],
    [[E, 1], [G, 0.5], [A, 0.5], [As, 1], [G, 1]],
    [[F, 1], [E, 1], [D, 1], [C, 1]],
  ];
  for (const [t, m] of [[C, 'ionian'], [G, 'ionian']]) {
    const f = createKeyFollower({ tonicPc: t, mode: m });
    const ch = play(f, repeat(C_MIXO, 16)).filter((r) => r.changed);
    assert.equal(ch.length, 1, `from ${t} ${m}`);
    assert.deepEqual([ch[0].tonicPc, ch[0].mode], [C, 'mixolydian'], `from ${t} ${m}`);
  }
});

check('equal readings go to the plainer key: C D Eb F G Bb is C minor (aeolian), not C dorian', () => {
  // No sixth at all, so aeolian and dorian fit and centre identically.
  const C_MINOR = [
    [[C, 1], [D, 0.5], [Ds, 0.5], [F, 1], [G, 1]],
    [[As, 1], [G, 1], [Ds, 1], [C, 1]],
    [[D, 1], [Ds, 1], [G, 2]],
    [[F, 1], [Ds, 1], [D, 1], [C, 1]],
  ];
  const f = createKeyFollower({ tonicPc: G, mode: 'ionian' });
  const ch = play(f, repeat(C_MINOR, 12)).filter((r) => r.changed);
  assert.equal(ch.length, 1);
  assert.deepEqual([ch[0].tonicPc, ch[0].mode], [C, 'aeolian']);
});

check('pentatonic lines stay put (in a pentatonic key and in its parent major)', () => {
  const PENT = [
    [[C, 1], [D, 1], [E, 1], [G, 1]],
    [[A, 2], [G, 1], [E, 1]],
    [[D, 1], [C, 1], [A, 1], [C, 1]],
  ];
  for (const [t, m] of [[C, 'majorPentatonic'], [C, 'ionian'], [A, 'minorPentatonic'], [G, 'ionian'], [F, 'ionian']]) {
    const f = createKeyFollower({ tonicPc: t, mode: m });
    for (const r of play(f, repeat(PENT, 16))) assert.equal(r.changed, false, `${t} ${m}`);
  }
});

check('rests (empty bars) neither count as outside nor reset the run', () => {
  const f = createKeyFollower({ tonicPc: C, mode: 'ionian' });
  const bars = [G_MAJOR[0], [], G_MAJOR[1], [], G_MAJOR[2], [], G_MAJOR[3], G_MAJOR[0], G_MAJOR[1]];
  const out = play(f, bars);
  assert.equal(out.filter((r) => r.changed).length, 1);
});

check('reset forgets the evidence and sets the key', () => {
  const f = createKeyFollower({ tonicPc: C, mode: 'ionian' });
  play(f, repeat(G_MAJOR, 3));
  f.reset(G, 'ionian');
  const out = play(f, repeat(G_MAJOR, 8));
  for (const r of out) {
    assert.equal(r.changed, false);
    assert.equal(r.tonicPc, G);
  }
});

check('deterministic: same input, same output', () => {
  const run = () => {
    const f = createKeyFollower({ tonicPc: C, mode: 'ionian' });
    return JSON.stringify(play(f, [...repeat(C_MAJOR, 6), ...repeat(G_MAJOR, 10)]));
  };
  assert.equal(run(), run());
});

check('garbage input is ignored', () => {
  const f = createKeyFollower({ tonicPc: 'x', mode: 'nonsense' });
  f.note(NaN, 1, true);
  f.note(3, -1, false);
  f.note(3, 'x', false);
  assert.deepEqual(f.update(), { tonicPc: 0, mode: 'ionian', confidence: 0, changed: false });
});

console.log(`jam-key-smoke: ${passed} checks passed`);
