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

// -- the organ, with what turns standing still ----------------------------------
const STILL = { chorus: 0, leslie: 'off', drive: 0, click: 0, percussion: 0, leakage: 0, variation: 0, bar16: 0, bar513: 0, bar8: 0 };
const db = (x) => 20 * Math.log10(x + 1e-12);

test('organ: each drawbar brings in its own pitch and only that, 3 dB a step', () => {
  const pitch = { bar16: 0.5, bar513: 1.5, bar8: 1, bar4: 2, bar223: 3, bar2: 4, bar135: 5.04, bar113: 5.99, bar1: 8 };
  for (const [bar, ratio] of Object.entries(pitch)) {
    const { left, freq } = play('organ', { over: { ...STILL, bar8: bar === 'bar8' ? 8 : 0, [bar]: 8 }, midi: 60 });
    const level = (r) => { let best = 0; for (let c = -30; c <= 30; c += 3) best = Math.max(best, at(left, freq * r * 2 ** (c / 1200), 9600, 24000)); return db(best); };
    for (const [other, r] of Object.entries(pitch)) if (other !== bar && Math.abs(r - ratio) > 0.4) assert.ok(level(r) < level(ratio) - 45, `${bar} also sounds ${other}`);
  }
  const pair = (step) => { const { left, freq } = play('organ', { over: { ...STILL, bar8: 8, bar4: step }, midi: 60 }); return db(at(left, freq * 2, 9600, 24000)) - db(at(left, freq, 9600, 24000)); };
  for (const step of [8, 5, 2]) assert.ok(Math.abs(pair(step) + 3 * (8 - step)) < 0.3, `step ${step}: ${pair(step).toFixed(2)} dB`);
});

test('organ: the percussion is the harmonic named, dies in its time, and leaves the note', () => {
  for (const [which, ratio] of [['2nd', 2], ['3rd', 3]]) {
    const { left, freq } = play('organ', { over: { ...STILL, bar8: 8, percussion: 1, percussionHarmonic: which, percussionRing: 0.5 }, midi: 60, seconds: 1.4 });
    const [struck, later] = [at(left, freq * ratio, 960, 4800), at(left, freq * ratio, 28800, 4800)];
    assert.ok(db(struck) - db(later) > 45, `harmonic ${which} fell ${(db(struck) - db(later)).toFixed(1)} dB`);
    assert.ok(Math.abs(db(at(left, freq, 960, 4800)) - db(at(left, freq, 28800, 4800))) < 1, 'the note itself died');
  }
});

test('organ: a key click is heard above the drawbars, and none at 0', () => {
  const spit = (click) => { const { left } = play('organ', { over: { ...STILL, bar16: 8, bar513: 8, bar8: 8, click }, midi: 60, seconds: 0.4 }); let a = 0; let b = 0; for (let i = 482; i < 1200; i++) a += (left[i] - 2 * left[i - 1] + left[i - 2]) ** 2; for (let i = 9600; i < 10318; i++) b += (left[i] - 2 * left[i - 1] + left[i - 2]) ** 2; return db(Math.sqrt(a / b)); };
  assert.ok(spit(1) > 15, `click ${spit(1).toFixed(1)} dB`);
  assert.ok(spit(0) < 8, `no click ${spit(0).toFixed(1)} dB`);
});

test('organ: the speaker turns at 0.8 or 6.7 a second, on both sides, together under a chord', () => {
  for (const [leslie, hz] of [['slow', 0.8], ['fast', 6.7]]) {
    const curve = (start, midi) => {
      const { left, right } = play('organ', { over: { ...STILL, bar4: 8, leslie, leslieDepth: 1 }, midi, start, seconds: 5.2 });
      const y = []; for (let t = 0.3; t < 5.1; t += 0.02) { const i = Math.round(t * SR); y.push(db(rms(left, i, i + 960)) - db(rms(right, i, i + 960))); } return y;
    };
    const [a, b] = [curve(0.01, 72), curve(0.137, 79)];
    const beat = (y, f) => { let re = 0; let im = 0; y.forEach((v, i) => { const g = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / y.length); re += v * g * Math.cos(2 * Math.PI * f * i * 0.02); im += v * g * Math.sin(2 * Math.PI * f * i * 0.02); }); return [Math.hypot(re, im), Math.atan2(im, re)]; };
    let best = 0; let found = 0; for (let f = 0.3; f < 12; f += 0.05) { const [m] = beat(a, f); if (m > best) { best = m; found = f; } }
    assert.ok(Math.abs(found - hz) < 0.15, `${leslie}: ${found.toFixed(2)} turns a second`);
    assert.ok(Math.max(...a) - Math.min(...a) > 4, `${leslie}: only ${(Math.max(...a) - Math.min(...a)).toFixed(1)} dB`);
    assert.ok(Math.abs(Math.sin((beat(a, hz)[1] - beat(b, hz)[1]) / 2)) < 0.35, `${leslie}: two keys are on two speakers`);
  }
});

test('organ: nothing above the highest wheel, and no alias, at the top of the keyboard', () => {
  const { left, freq } = play('organ', { over: { ...STILL, bar8: 8, bar4: 8, bar2: 8, bar113: 8, bar1: 8 }, midi: 96 });
  const above = [freq * 4, freq * 2 ** (31 / 12), freq * 8];
  for (let f = 7000; f < 23000; f += 500) above.push(f);
  for (const f of above) assert.ok(db(at(left, f, 9600, 24000)) < -70, `${f} Hz: ${db(at(left, f, 9600, 24000)).toFixed(0)} dB`);
});

// -- the guitar, by its bare lead ------------------------------------------------
const LEAD = { drive: 0, cabinet: 0, noise: 0, variation: 0, bass: 0, treble: 0, tone: 10000, hardness: 12 };
const harmonics = (over, midi = 40, velocity = 0.9, from = 960) => { const { left, freq } = play('electric', { over: { ...LEAD, ...over }, midi, velocity, seconds: 1.5 }); return Array.from({ length: 12 }, (_, i) => db(at(left, freq * (i + 1), from, 12000))); };

test('electric: a pickup under a still point of an overtone does not hear it, nor does a pick there raise it', () => {
  for (const [key, other] of [['pickup', 'pick'], ['pick', 'pickup']]) {
    const [null4, off4] = [harmonics({ [key]: 0.25, [other]: 0.11 }), harmonics({ [key]: 0.19, [other]: 0.11 })];
    assert.ok(null4[3] - null4[2] < off4[3] - off4[2] - 12, `${key}: ${(null4[3] - null4[2]).toFixed(1)} against ${(off4[3] - off4[2]).toFixed(1)} dB`);
  }
});

test('electric: the high overtones die first, sooner on worn strings', () => {
  const fall = (strings) => { const [a, b] = [harmonics({ strings }), harmonics({ strings }, 40, 0.9, 48000)]; return [a[0] - b[0], a[9] - b[9]]; };
  const [fresh, worn] = [fall(0.005), fall(0.03)];
  assert.ok(fresh[1] > fresh[0] + 5, `fell ${fresh.map((x) => x.toFixed(1))} dB`);
  assert.ok(worn[1] > fresh[1] + 5, `worn ${worn[1].toFixed(1)}, fresh ${fresh[1].toFixed(1)} dB`);
});

test('electric: the amplifier is clean when it is let be, and crunches when a note is hit hard', () => {
  // The fourth overtone, which a pick and a pickup at a quarter leave out, is the amplifier's own.
  const made = (drive, velocity) => { const x = harmonics({ drive, pick: 0.25, pickup: 0.25 }, 52, velocity); return x[3] - x[0]; };
  const told = [made(0, 0.3), made(0, 1), made(0.2, 0.3), made(0.2, 1), made(0.5, 1), made(1, 1)].map((x) => +x.toFixed(1));
  const [, clean, soft, hard, more, most] = told;
  assert.ok(more > clean + 5 && most > clean + 10 && hard > soft + 3, told.join(', '));
});

test('electric: the loudspeaker has no top', () => {
  const level = (cabinet, h) => harmonics({ cabinet, pick: 0.04, pickup: 0.07 }, 76)[h - 1];
  // Against the note's 4th overtone (2.6 kHz), the 11th (7.2 kHz) is gone.
  const tilt = (cabinet) => level(cabinet, 11) - level(cabinet, 4);
  assert.ok(tilt(1) < tilt(0) - 15, `${tilt(0).toFixed(1)} then ${tilt(1).toFixed(1)} dB`);
});

test('the processor honours a new stop, and ends', () => {
  const { left, node } = play('tine', { seconds: 0.2, stop: 5 });
  assert.ok(peak(left.subarray(4800)) > 0.01);
  node.port.onmessage({ data: { stop: 0.1 } });
  scope.currentFrame = SR;
  assert.equal(node.process([], [[new Float32Array(128)]]), false);
});

test('the voices: opt-in, and playing the model\'s own defaults', () => {
  for (const [id, section, tracks] of [['rhodes', 'tine', ['melody', 'pad', 'arp']], ['drawbar', 'organ', ['melody', 'arp']], ['electric', 'electric', ['melody', 'pad', 'arp']]]) {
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
