/**
 * No genre plays a diminished or half-diminished chord, or stacks a minor
 * ninth over its bass — in any mode it can draw, any loop it can write, any
 * mutation the hook can make, at any Energy.
 * Run with:  node tests/genre-half-dim-smoke.mjs
 *
 * The owner, by ear on v0.0.314, of Lofi Beats: "unlistenable". The screen
 * showed i9 vi9 ii9 v9 in C Dorian, which the engine plays as Cm7, Am7b5,
 * Dm7, Gm7: chord numerals are MODE-RELATIVE (genre-compiler.js,
 * parseChordToken), so a loop written for one mode lands on the diminished
 * degree of another. Lofi Beats was fixed on its own (ionian only, a hookRule
 * that holds its degrees); an audit then found the same fault in eight more
 * genres, and two engine paths that reach it in EVERY genre:
 *
 *  1. THE LOOP AS WRITTEN. Every genre x every mode it lists x every seed
 *     (grammar and fallback list) x every way the substitution rules can
 *     leave each token, compiled by the real compiler — the rules forced to
 *     prob 0 or 1 in every combination, so whatever a roll can reach is
 *     reached. At v0.0.316: Ambient (IV in lydian, ii in aeolian), Cinematic,
 *     Deep House, Downtempo, Minimalism, New Age, Soul Groove, Synthwave
 *     (VI in dorian) and Techno Tools.
 *  2. THE MUTATION. mutateHook substitutes a slot by the diatonic walk, which
 *     reaches every degree of a seven-note mode — the diminished one too
 *     (Lofi Beats' loop met Bm7b5 about once in four hundred bars before its
 *     hookRule). Every genre's every mode, from every degree, thousands of
 *     draws.
 *  3. THE NINTH. The engine stacks diatonic thirds, so a ninth on ionian's
 *     iii, aeolian's v or phrygian's TONIC is a minor ninth; Energy lifts the
 *     colour past the ninth's threshold, and an inversion rotates it into the
 *     pad's four notes, over a bass playing the root. Every degree, inversion,
 *     extension nudge and colour from 0 to 1.
 *  4. THE WIRING. The pure checks above pass the scale in by hand; this plays
 *     every genre through the real engine (mock AudioContext, hand-ticked) at
 *     Energy 100 and Change at its most restless, and reads every chord it
 *     announces. Plus an ionian probe with no rule and no genre, where the
 *     walk and the mutation are the engine's alone.
 *
 * Diminished is measured here, not taken from the engine: root to fifth is six
 * semitones in the stack buildChord builds (degree, +2, +4 scale steps).
 */

import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { installHandTicker } from './fixtures/hand-ticker.mjs';

const handTicker = installHandTicker();

function makeParam(value) {
  return {
    value,
    setValueAtTime(v) { this.value = v; return this; },
    linearRampToValueAtTime(v) { this.value = v; return this; },
    exponentialRampToValueAtTime(v) { this.value = v; return this; },
    setTargetAtTime(v) { this.value = v; return this; },
    setValueCurveAtTime() { return this; },
    cancelScheduledValues() { return this; },
    cancelAndHoldAtTime() { return this; },
  };
}

function makeNode(kind) {
  return {
    kind,
    connections: [],
    gain: makeParam(1),
    frequency: makeParam(440),
    detune: makeParam(0),
    Q: makeParam(1),
    pan: makeParam(0),
    delayTime: makeParam(0.25),
    playbackRate: makeParam(1),
    offset: makeParam(1),
    threshold: makeParam(-24),
    knee: makeParam(30),
    ratio: makeParam(12),
    attack: makeParam(0.003),
    release: makeParam(0.25),
    type: 'sine',
    normalize: true,
    loop: false,
    buffer: null,
    curve: null,
    oversample: 'none',
    fftSize: 2048,
    smoothingTimeConstant: 0.8,
    get frequencyBinCount() { return this.fftSize / 2; },
    getByteTimeDomainData(array) { array.fill(128); },
    getByteFrequencyData(array) { array.fill(0); },
    getFloatTimeDomainData(array) { array.fill(0); },
    setPeriodicWave() {},
    connect(target) { this.connections.push(target); },
    disconnect() { this.connections = []; },
    start() {},
    stop() {},
  };
}

const liveContexts = [];

class MockAudioContext {
  constructor() {
    this.currentTime = 0;
    this.sampleRate = 48000;
    this.state = 'running';
    this.destination = makeNode('destination');
    liveContexts.push(this);
  }

  createGain() { return makeNode('gain'); }
  createOscillator() { return makeNode('oscillator'); }
  createBiquadFilter() { return makeNode('biquad'); }
  createStereoPanner() { return makeNode('panner'); }
  createPanner() { return makeNode('panner3d'); }
  createConvolver() { return makeNode('convolver'); }
  createDelay() { return makeNode('delay'); }
  createDynamicsCompressor() { return makeNode('compressor'); }
  createAnalyser() { return makeNode('analyser'); }
  createBufferSource() { return makeNode('buffersource'); }
  createConstantSource() { return makeNode('constantsource'); }
  createWaveShaper() { return makeNode('waveshaper'); }
  createChannelMerger() { return makeNode('merger'); }
  createChannelSplitter() { return makeNode('splitter'); }
  createPeriodicWave() { return { kind: 'periodicwave' }; }

  createBuffer(channels, length, sampleRate) {
    const data = Array.from({ length: channels }, () => new Float32Array(length));
    return { numberOfChannels: channels, length, sampleRate, getChannelData: (i) => data[i] };
  }

  resume() { this.state = 'running'; return Promise.resolve(); }
  suspend() { this.state = 'suspended'; return Promise.resolve(); }
}

globalThis.AudioContext = MockAudioContext;
globalThis.document = { hidden: true, addEventListener() {} };

const engineModule = await import('../src/scripts/ambient-engine.js');
const { compileGenre } = await import('../src/scripts/genre-compiler.js');
const { SCALES, buildHook, mutateHook, voiceHookChord, createEngine } = engineModule;

const GENRE_DIR = new URL('../src/data/genres/', import.meta.url);
const GENRES = readdirSync(GENRE_DIR).filter((f) => f.endsWith('.json')).sort()
  .map((f) => JSON.parse(readFileSync(new URL(f, GENRE_DIR), 'utf8')));

const pc = (m) => ((Math.round(m) % 12) + 12) % 12;
const semis = (degree, scale) => scale[((degree % scale.length) + scale.length) % scale.length]
  + 12 * Math.floor(degree / scale.length);
/** Root to fifth of the engine's stack on `degree` is a tritone. */
const diminished = (degree, scale) => semis(degree + 4, scale) - semis(degree, scale) === 6;

const seededRng = (seed) => {
  let s = (seed * 7919 + 104729) % 2147483647;
  const next = () => ((s = (s * 48271) % 2147483647) / 2147483647);
  for (let i = 0; i < 12; i++) next();
  return next;
};

/** The modes a genre can draw: listed with a positive weight, known to the engine. */
const modesOf = (genre) => genre.essence.modes
  .filter((m) => (typeof m === 'object' ? (m.weight ?? 1) > 0 : true))
  .map((m) => (typeof m === 'object' ? m.value : m))
  .filter((mode) => SCALES[mode]);

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

// 1 -- the loop as written ---------------------------------------------------

/** Every chord the compiler can hand the engine, per mode: [{ mode, seed, degree }]. */
function writtenChords(genre) {
  const language = genre.essence.chordLanguage;
  const seeds = [...new Set([
    ...(language.progressionGrammar ?? []),
    ...(genre.fallbackLists?.progressions ?? []),
  ])];
  const rules = language.substitutionRules ?? [];
  // Only a roll can go either way: a prob-1 rule always fires and a prob-0
  // one never does, so those stay as written.
  const rolled = rules.map((rule, i) => (rule.prob > 0 && rule.prob < 1 ? i : -1)).filter((i) => i >= 0);
  const out = [];
  for (const mode of modesOf(genre)) {
    for (const seed of seeds) {
      for (let mask = 0; mask < 2 ** rolled.length; mask++) {
        const forced = structuredClone(genre);
        forced.essence.modes = [{ value: mode, weight: 1 }];
        forced.essence.chordLanguage.progressionGrammar = [seed];
        forced.essence.chordLanguage.substitutionRules = rules
          .map((rule, i) => (rolled.includes(i)
            ? { ...rule, prob: (mask >> rolled.indexOf(i)) & 1 ? 1 : 0 } : rule));
        if (forced.fallbackLists) delete forced.fallbackLists.progressions;
        const params = compileGenre(forced, { rng: seededRng(mask + 1) });
        assert.equal(params.mode, mode);
        for (const slot of params.harmony.seed ?? []) out.push({ mode, seed, degree: slot.degree });
      }
    }
  }
  return out;
}

const NUMERALS = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];

for (const genre of GENRES) {
  test(`${genre.slug}: no loop it can write is diminished in any mode it draws`, () => {
    const bad = new Set();
    for (const { mode, seed, degree } of writtenChords(genre)) {
      if (diminished(degree, SCALES[mode])) bad.add(`${NUMERALS[degree] ?? degree} in ${mode} (loop "${seed}")`);
    }
    assert.deepEqual([...bad], [], `${genre.slug} plays diminished chords: ${[...bad].join('; ')}`);
  });
}

// 2 -- the mutation -----------------------------------------------------------

for (const genre of GENRES) {
  test(`${genre.slug}: no mutation of the loop lands on a diminished degree`, () => {
    const bad = new Set();
    for (const mode of modesOf(genre)) {
      const scale = SCALES[mode];
      for (let start = 0; start < scale.length; start++) {
        if (diminished(start, scale)) continue; // a written one is part 1's finding
        const rng = seededRng(start * 31 + scale.length);
        let hook = buildHook({ seed: [0, start, start, start].map((degree) => ({ degree, extension: 0 })), scaleLength: scale.length });
        for (let i = 0; i < 400; i++) {
          hook = mutateHook(hook, { scaleLength: scale.length, complexity: rng(), rng, scale });
          for (const degree of hook.degrees) if (degree !== 0 && diminished(degree, scale)) bad.add(`${NUMERALS[degree]} in ${mode}`);
        }
      }
    }
    assert.deepEqual([...bad], [], `the hook's mutation reaches ${[...bad].join(', ')}`);
  });
}

// 3 -- the ninth --------------------------------------------------------------

for (const genre of GENRES) {
  test(`${genre.slug}: no voicing stacks a minor ninth over the root`, () => {
    const bad = new Set();
    for (const mode of modesOf(genre)) {
      const scale = SCALES[mode];
      for (let degree = 0; degree < scale.length; degree++) {
        for (let inversion = 0; inversion < 3; inversion++) {
          for (const extension of [-1, 0, 1]) {
            for (let colour = 0; colour <= 1.0001; colour += 0.05) {
              // Four notes: the pad's and the arp's most (planPad, chordMidis(4, 4)).
              const voiced = voiceHookChord(degree, colour, {
                inversion, extension, scaleLength: scale.length, scale,
              }).slice(0, 4);
              const root = semis(degree, scale);
              if (voiced.some((d) => pc(semis(d, scale) - root) === 1)) {
                bad.add(`${NUMERALS[degree]} in ${mode}`);
              }
            }
          }
        }
      }
    }
    assert.deepEqual([...bad], [], `a minor ninth sounds over the root of ${[...bad].join(', ')}`);
  });
}

// 4 -- the wiring -------------------------------------------------------------

const ROOTS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

/** Play `params` for `bars`, collecting every chord the engine announces. */
async function play(params, bars, seed) {
  const engine = createEngine(params, { rng: seededRng(seed) });
  const chords = [];
  engine.on('chord', (c) => chords.push(c));
  await engine.start();
  assert.ok(handTicker.size > 0, 'the engine must run on the hand ticker');
  const seconds = (60 / (params.bpm * (params.speed ?? 1))) * 4 * bars;
  for (let t = 0; t < seconds; t += 0.25) {
    for (const ctx of liveContexts) ctx.currentTime += 0.25;
    await handTicker.tick();
  }
  engine.stop();
  liveContexts.length = 0;
  return chords;
}

/** A chord's faults, from the notes it sounds: a tritone or a semitone over its root. */
function chordFaults(chords) {
  const bad = new Map();
  for (const c of chords) {
    const [, letter, sign] = /^([A-G])([#b]?)/.exec(c.name) ?? [];
    const root = letter ? pc(ROOTS.indexOf(letter) + (sign === '#' ? 1 : sign === 'b' ? -1 : 0)) : -1;
    if (root < 0) continue;
    const intervals = c.midis.map((m) => pc(m - root));
    const kind = intervals.includes(6) ? 'b5' : intervals.includes(1) ? 'b9' : null;
    if (kind) bad.set(`${c.name} (${kind})`, (bad.get(`${c.name} (${kind})`) ?? 0) + 1);
  }
  return bad;
}

const restless = (params) => {
  params.complexity = 1;      // Energy 100: the ninth's threshold, every slot
  params.repetition = 0;      // Change at its most restless: a mutation most passes
  params.harmony = { ...params.harmony, rhythm: 1 };
  params.bpm = 150;
  return params;
};

for (const genre of GENRES) {
  test(`${genre.slug}: played at Energy 100, most restless, it announces no diminished chord and no b9`, async () => {
    const bad = new Map();
    let total = 0;
    for (let seed = 1; seed <= 4; seed++) {
      const params = restless(compileGenre(genre, { rng: seededRng(seed * 101) }));
      params.root = ROOTS[(seed * 5) % 12];
      const chords = await play(params, 48, seed * 7);
      total += chords.length;
      for (const [name, n] of chordFaults(chords)) bad.set(`${name} in ${params.mode}`, n);
    }
    assert.ok(total > 100, `too few chords to judge (${total})`);
    assert.deepEqual([...bad.keys()], [], `${genre.slug} announced ${[...bad].map(([k, n]) => `${k} x${n}`).join(', ')}`);
  });
}

test('the engine alone (no genre, no rule): the walk and the mutation never reach a diminished chord', async () => {
  const bad = new Map();
  let total = 0;
  for (const [i, mode] of ['ionian', 'aeolian', 'dorian', 'phrygian', 'lydian', 'mixolydian'].entries()) {
    const params = restless({ ...engineModule.DEFAULT_PARAMS, mode, root: ROOTS[i * 2] });
    delete params.harmony.seed;
    delete params.harmony.hookRule;
    const chords = await play(params, 96, 11 + i);
    total += chords.length;
    for (const [name, n] of chordFaults(chords)) bad.set(`${name} in ${mode}`, n);
  }
  assert.ok(total > 300, `too few chords to judge (${total})`);
  assert.deepEqual([...bad.keys()], [], `announced ${[...bad].map(([k, n]) => `${k} x${n}`).join(', ')}`);
});

let failures = 0;
for (const [name, fn] of tests) {
  try {
    await fn();
    console.log(`  ok    ${name}`);
  } catch (error) {
    failures += 1;
    console.log(`  FAIL  ${name}\n        ${error.message.split('\n')[0]}`);
  }
}
console.log(`\n${tests.length - failures}/${tests.length} passed`);
process.exit(failures ? 1 : 0);
