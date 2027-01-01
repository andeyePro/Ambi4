/**
 * The leveller's hand, in Node: loudness.js is pure but for its last function.
 * What it does to a real piece is tests/mix-balance-drive.mjs, in a browser.
 */
import assert from 'node:assert/strict';
import { weighed, step, createLeveller, TARGET_LUFS, TOP_DB, LEVEL_RANGE_DB } from '../src/scripts/loudness.js';

let passed = 0;
const check = (name, run) => { run(); passed += 1; console.log(`  ok  ${name}`); };
const dB = (x) => 10 * Math.log10(x);
const fresh = () => ({ mean: 0, top: 0, heard: 0, db: 0 });
const BLOCK = 0.341;
/** Play `seconds` of a steady level (LUFS, both channels) with this peak, and note every place the gain went. */
const play = (state, lufs, seconds, peak = 0.01) => {
  const path = [];
  for (let t = 0; t < seconds; t += BLOCK) path.push(step(state, 10 ** ((typeof lufs === 'function' ? lufs(t) : lufs) / 10 - 0.23), BLOCK, peak));
  return path;
};
const near = (a, b, by, what) => assert.ok(Math.abs(a - b) <= by, `${what}: ${a} is not within ${by} of ${b}`);

check('K weighting reads as BS.1770 does, at any sample rate', () => {
  // The standard's own check: a sine at 997 Hz, 0 dBFS in one channel, is -3.01 LUFS.
  for (const rate of [44100, 48000, 96000]) {
    const at = (hz) => dB(weighed(Float32Array.from({ length: 16384 }, (_, i) => Math.sin((2 * Math.PI * hz * i) / rate)), rate)) - 0.691;
    near(at(997), -3.01, 0.05, `997 Hz at ${rate}`);
    near(at(10000) - at(997), 3.3, 0.3, `the top at ${rate}`);
    assert.ok(at(40) < at(997) - 4, `40 Hz is not turned down at ${rate}`);
  }
});

check('a quiet piece and a loud one end at the same level', () => {
  for (const lufs of [TARGET_LUFS - 5, TARGET_LUFS + 4]) {
    const s = fresh();
    play(s, lufs, 60);
    near(lufs + s.db, TARGET_LUFS, 0.3, `from ${lufs}`);
  }
});

check('it never goes further than its range, nor faster than its hand', () => {
  const s = fresh();
  const path = [0, ...play(s, -45, 200), ...play(s, -5, 200)];
  assert.equal(Math.max(...path), LEVEL_RANGE_DB);
  assert.equal(Math.min(...path), -LEVEL_RANGE_DB);
  for (let i = 1; i < path.length; i += 1) assert.ok(path[i] - path[i - 1] <= 0.25 * BLOCK + 1e-9 && path[i - 1] - path[i] <= 0.5 * BLOCK + 1e-9, 'a jump');
});

check('a bar that swells and falls is not flattened', () => {
  const s = fresh();
  play(s, TARGET_LUFS, 60);
  const path = play(s, (t) => TARGET_LUFS + 4 * Math.sin((2 * Math.PI * t) / 2), 60);
  assert.ok(Math.max(...path) - Math.min(...path) < 1.6, `it moved ${Math.max(...path) - Math.min(...path)} dB`);
});

check('a pause does not turn the music up', () => {
  const s = fresh();
  play(s, TARGET_LUFS, 60);
  const held = s.db;
  play(s, TARGET_LUFS - 25, 120);
  play(s, -120, 120);
  assert.equal(s.db, held);
});

check('sharp hits stop it short of the limiter', () => {
  const s = fresh();
  const peak = 10 ** ((TOP_DB - 2) / 20);
  play(s, TARGET_LUFS - 6, 90, peak);
  near(s.db, 2, 0.2, 'the lift');
});

check('it reads the fader out, rests through a fade, and ramps the one gain', () => {
  const moves = [];
  let volume = 0.2; let loud = 0.02;
  const ear = { getFloatTimeDomainData: (b) => { for (let i = 0; i < b.length; i += 1) b[i] = volume * loud * Math.sin(i / 7.6); } };
  const ctx = { currentTime: 0, sampleRate: 48000, createAnalyser: () => ear };
  const output = { gain: { value: volume }, connect: (to) => assert.equal(to, ear) };
  const level = { gain: { value: 1, setTargetAtTime: (value, at, tau) => { assert.ok(tau >= 0.3); moves.push(value); } } };
  const tick = createLeveller(ctx, { output, level });
  const run = (seconds, fader) => { for (let t = 0; t < seconds; t += 0.05) { ctx.currentTime += 0.05; if (fader) output.gain.value = volume = fader(t); tick(); } };
  run(40);
  const at20 = moves.at(-1);
  assert.ok(at20 > 1.5, 'it never turned a quiet piece up');
  const before = moves.length;
  run(6, (t) => 0.2 * 0.5 ** t);
  assert.equal(moves.length, before, 'it moved during a fade');
  output.gain.value = volume = 0.8;
  run(30);
  near(moves.at(-1), at20, 0.03, 'Volume changed what it does');
  loud = 0;
  const still = moves.length;
  run(20);
  assert.equal(moves.length, still, 'it moved in silence');
  assert.doesNotThrow(createLeveller({ createAnalyser: () => ({}) }, {}));
});

console.log(`${passed}/${passed} passed`);
