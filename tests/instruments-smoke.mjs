/**
 * The modelled instruments (instruments.js and the kernels it holds), measured
 * in Node from the same source text the browser's worklet is built from:
 *
 *   node tests/instruments-smoke.mjs
 *
 * What a listener would have to catch by ear: a note that starts with a step,
 * one that is out of tune or out of bounds at an extreme of a dial, a chord whose
 * tremolos disagree, a dial that moves nothing. The voices' wiring in a browser is
 * tests/instruments-drive.mjs.
 */
import assert from 'node:assert/strict';
import { INSTRUMENT_DIALS } from '../src/scripts/instrument-dials.js';
import { INSTRUMENT_WORDS } from '../src/scripts/patch-hints.js';
import { VOICES } from '../src/scripts/engine-voices.js';
import * as instruments from '../src/scripts/instruments.js';

const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const SR = 48000;

/** The kernels as the worklet has them: from the module's text and nothing else. */
let Processor = null;
const scope = { currentFrame: 0, sampleRate: SR };
new Function('scope', 'AudioWorkletProcessor', 'registerProcessor', `with (scope) { ${instruments.source()} }`)(
  scope, class { constructor() { this.port = {}; } }, (name, cls) => { assert.equal(name, instruments.processor); Processor = cls; });

const defaultsOf = (section) => Object.fromEntries(Object.entries(INSTRUMENT_DIALS[section]).map(([key, [value]]) => [key, value]));

/** One note through the processor, block by block: { left, right }. */
function play(section, { over = {}, midi = 60, velocity = 0.7, seconds = 1, start = 0.01, stop = Infinity, tail = 0, seed = 5 } = {}) {
  const freq = 440 * 2 ** ((midi - 69) / 12);
  const node = new Processor({ processorOptions: { ...defaultsOf(section), kind: section, freq, velocity, seed, start, stop, tail, ...over } });
  const blocks = Math.ceil((seconds * SR) / 128);
  const left = new Float32Array(blocks * 128);
  const right = new Float32Array(blocks * 128);
  for (let b = 0; b < blocks; b++) {
    scope.currentFrame = b * 128;
    if (!node.process([], [[left.subarray(b * 128, b * 128 + 128), right.subarray(b * 128, b * 128 + 128)]])) break;
  }
  return { left, right, freq, node };
}
const peak = (x) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
const rms = (x, from = 0, to = x.length) => { let s = 0; for (let i = from; i < to; i++) s += x[i] * x[i]; return Math.sqrt(s / (to - from)); };
const at = (x, f, from, n) => {
  let re = 0; let im = 0;
  for (let i = 0; i < n; i++) { const g = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n); re += x[from + i] * g * Math.cos((2 * Math.PI * f * i) / SR); im += x[from + i] * g * Math.sin((2 * Math.PI * f * i) / SR); }
  return (4 * Math.hypot(re, im)) / n;
};
const ends = ([, lo, hi]) => (Array.isArray(lo) ? lo : [lo, hi]);

for (const section of Object.keys(INSTRUMENT_DIALS)) {
  test(`${section}: every dial has its words, and no words are without a dial`, () => {
    assert.deepEqual(Object.keys(INSTRUMENT_WORDS[section][1]), Object.keys(INSTRUMENT_DIALS[section]));
    for (const [key, row] of Object.entries(INSTRUMENT_DIALS[section])) {
      const [value, lo, hi] = row;
      assert.ok(Array.isArray(lo) ? lo.includes(value) : value >= lo && value <= hi, `${section}.${key}: default ${value} is outside its dial`);
    }
  });

  test(`${section}: silent before its start, no step at its onset, finite and bounded at every extreme`, () => {
    for (const [key, row] of Object.entries(INSTRUMENT_DIALS[section])) {
      for (const value of ends(row)) {
        for (const midi of [28, 60, 96]) {
          const { left, right } = play(section, { over: { [key]: value }, midi, velocity: 1, seconds: 0.25 });
          for (const x of [left, right]) {
            assert.ok(x.every(Number.isFinite), `${section}.${key}=${value} at ${midi}: not finite`);
            assert.ok(peak(x) < 1.3, `${section}.${key}=${value} at ${midi}: peak ${peak(x).toFixed(2)}`);
            assert.equal(peak(x.subarray(0, 480)), 0, `${section}: sounds before its start`);
            // On top of this the voice opens its envelope over 3 ms.
            assert.ok(Math.abs(x[480]) < 0.1, `${section}.${key}=${value} at ${midi}: starts at ${x[480].toFixed(3)}`);
          }
        }
      }
    }
  });

  test(`${section}: as loud whatever its dials say, inside 6 dB of its own defaults`, () => {
    const own = rms(play(section, { seconds: 0.3 }).left, 480, 4800);
    for (const [key, row] of Object.entries(INSTRUMENT_DIALS[section])) {
      if (key.startsWith('leslie') || key.startsWith('tremolo')) continue;
      for (const value of ends(row)) {
        const db = 20 * Math.log10(rms(play(section, { over: { [key]: value }, seconds: 0.3 }).left, 480, 4800) / own);
        assert.ok(Math.abs(db) < 6, `${section}.${key}=${value}: ${db.toFixed(1)} dB from the defaults`);
      }
    }
  });

  test(`${section}: every dial moves the sound`, () => {
    // Where a dial works only with another, that one is up.
    const need = { tremoloRate: { tremolo: 1 }, percussionHarmonic: { percussion: 1 }, percussionRing: { percussion: 1 }, leslieDepth: { leslie: 'fast' } };
    for (const [key, row] of Object.entries(INSTRUMENT_DIALS[section])) {
      const [a, b] = [ends(row)[0], ends(row).at(-1)].map((value) => play(section, {
        over: { ...need[key], [key]: value }, midi: 72, velocity: 0.9, seconds: 1.2, stop: 1.1, tail: 0.3,
      }).left);
      let d = 0;
      for (let i = 0; i < a.length; i++) d += (a[i] - b[i]) ** 2;
      assert.ok(Math.sqrt(d / a.length) > 0.0005, `${section}.${key}: its two ends sound alike`);
    }
  });

  test(`${section}: in tune, and steady: no bend and no vibrato`, () => {
    for (const midi of [40, 55, 64, 76]) {
      const over = section === 'organ' ? { chorus: 0, leslie: 'off' } : {};
      const { left, freq } = play(section, { over, midi, seconds: 1.4 });
      const pitch = (from) => { let best = 0; let cents = 0; for (let c = -40; c <= 40; c += 1) { const a = at(left, freq * 2 ** (c / 1200), from, 24000); if (a > best) { best = a; cents = c; } } return cents; };
      const [early, late] = [pitch(2400), pitch(36000)];
      assert.ok(Math.abs(early) <= 5 && Math.abs(late) <= 5, `${section} at ${midi}: ${early} then ${late} cents`);
      assert.ok(Math.abs(early - late) <= 3, `${section} at ${midi}: moved from ${early} to ${late} cents`);
    }
  });

  test(`${section}: two strokes of one note differ a little; at variation 0 they do not differ in tone`, () => {
    const level = (seed, variation) => { const { left, freq } = play(section, { over: { variation, hammer: 0.001, click: 0, noise: 0 }, seed, midi: 52 }); return [1, 2, 3, 4].map((h) => 20 * Math.log10(at(left, freq * h, 4800, 24000) + 1e-9)); };
    const apart = (v) => { const [a, b] = [level(1, v), level(2, v)]; return Math.max(...a.map((x, i) => Math.abs(x - b[i]))); };
    assert.ok(apart(0) < 0.5, `${section}: ${apart(0).toFixed(2)} dB apart at variation 0`);
    if (section !== 'organ') assert.ok(apart(1) > 0.1, `${section}: ${apart(1).toFixed(2)} dB apart at variation 1`);
  });
}

test('tine: struck harder it barks: the overtones rise faster than the note', () => {
  for (const midi of [40, 52, 64]) {
    const bark = (velocity) => {
      const { left, freq } = play('tine', { over: { variation: 0 }, midi, velocity });
      const over = Math.hypot(...[2, 3, 4, 5, 6].map((h) => at(left, freq * h, 1200, 9600)));
      return 20 * Math.log10(over / at(left, freq, 1200, 9600));
    };
    const [soft, hard] = [bark(0.25), bark(0.95)];
    assert.ok(hard > soft + 6, `at ${midi}: ${soft.toFixed(1)} dB soft, ${hard.toFixed(1)} dB hard`);
  }
});

test('tine: the bark mellows into the tail, and low notes ring longer than high ones', () => {
  const { left, freq } = play('tine', { midi: 45, velocity: 0.9, seconds: 3 });
  const over = (from) => Math.hypot(...[3, 4, 5].map((h) => at(left, freq * h, from, 9600))) / at(left, freq, from, 9600);
  assert.ok(over(1200) > 1.5 * over(120000), 'the overtones do not die before the note');
  const falls = (midi) => { const x = play('tine', { midi, seconds: 2 }).left; return 20 * Math.log10(rms(x, 4800, 9600) / rms(x, 86400, 91200)); };
  assert.ok(falls(84) > falls(36) + 6, `falls ${falls(36).toFixed(1)} dB low, ${falls(84).toFixed(1)} dB high`);
});

test('tine: the felt lands when the key is let go, without a step', () => {
  const heard = (damper) => play('tine', { over: { damper }, seconds: 0.9, stop: 0.8, tail: 0.3 }).left;
  const [with_, without] = [heard(1), heard(0)];
  const from = Math.round(0.5 * SR);
  let before = 0; let after = 0; let step = 0;
  for (let i = 1; i < with_.length; i++) {
    const d = Math.abs(with_[i] - without[i]);
    if (i < from) before = Math.max(before, d); else after = Math.max(after, d);
    step = Math.max(step, Math.abs((with_[i] - without[i]) - (with_[i - 1] - without[i - 1])));
  }
  assert.ok(before < 1e-6 && after > 0.01, `before ${before}, after ${after}`);
  assert.ok(step < 0.04, `a step of ${step.toFixed(3)}`);
});

test('tine: the tremolo swings the sound from side to side, together under every note of a chord', () => {
  const swing = (start, midi) => {
    const { left, right } = play('tine', { over: { tremolo: 1, tremoloRate: 2, variation: 0 }, midi, start, seconds: 1.2 });
    const lean = [];
    for (let t = 0.3; t < 1.1; t += 0.05) { const i = Math.round(t * SR); lean.push(Math.log(rms(left, i, i + 1200) / rms(right, i, i + 1200))); }
    return lean;
  };
  const [a, b] = [swing(0.01, 72), swing(0.173, 76)];
  assert.ok(Math.max(...a) > 1 && Math.min(...a) < -1, 'it does not swing');
  a.forEach((x, i) => assert.ok(Math.abs(Math.tanh(x) - Math.tanh(b[i])) < 0.35, 'two notes of a chord swing apart'));
  const { left, right } = play('tine', { over: { tremolo: 0 } });
  assert.deepEqual(left, right, 'at 0 it is not still');
});

test('the processor honours a new stop, and ends', () => {
  const { left, node } = play('tine', { seconds: 0.2, stop: 5 });
  assert.ok(peak(left.subarray(4800)) > 0.01);
  node.port.onmessage({ data: { stop: 0.1 } });
  scope.currentFrame = SR;
  assert.equal(node.process([], [[new Float32Array(128)]]), false);
});

test('the voices: opt-in, and playing the model\'s own defaults', () => {
  for (const [id, section, tracks] of [['rhodes', 'tine', ['melody', 'pad', 'arp']]]) {
    for (const track of tracks) {
      const voice = VOICES[track][id];
      assert.equal(voice.optIn, true, `${track}.${id}`);
      assert.deepEqual(voice.defaults[section], defaultsOf(section), `${track}.${id}`);
    }
  }
});

let failed = 0;
for (const [name, fn] of tests) {
  try { await fn(); console.log(`ok   ${name}`); } catch (error) { failed += 1; console.log(`FAIL ${name}\n     ${error.message}`); }
}
console.log(`\n${tests.length - failed}/${tests.length} passed`);
process.exit(failed ? 1 : 0);
