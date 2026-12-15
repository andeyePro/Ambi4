/**
 * v0.0.316 — Energy and Change, measured at the engine (owner, by ear on
 * v0.0.314, 2026-12-15).
 *
 *   node tests/energy-change-smoke.mjs
 *
 * B. "Energy 0% and 4% give a LOUD, rapidly changing bass, more energetic
 *    than 22%." Below the dial's lower knot the bass groove thinned to its
 *    accented anchor, so the line's mean velocity ROSE as Energy fell, and a
 *    'mixed' feel clipped that one note to a stab. Gated here: across Energy
 *    0 / 0.04 / 0.22 / 0.5 / 1, on two genres with the bass On, the bass's
 *    onset rate never falls as Energy rises, its notes are no louder and no
 *    shorter at 0 and 4% than at 22%, and the whole piece's onset rate never
 *    falls either. Engine values (the note events), seeds pinned.
 *
 * C. "Change: Never clearly does not hold: instruments drop out and the music
 *    changes a lot." Never writes randomness 0 (and hold) to every track; the
 *    structure still moved to new sections (Auto tracks joining and leaving),
 *    the chord loop was still mutated and its chord lengths re-drawn, and a
 *    sparse track whose held bar happened to be empty fell silent for good.
 *    Gated over five minutes at Never: the active set, the section and the
 *    loop never change, the bars repeat with a fixed period, and Far Rain's
 *    rain keeps sounding. And "Change 100% did little, the bass stayed
 *    constant": on a one-section structure the bass groove was never
 *    re-drawn at any Change; it now is, more often the higher Change is.
 *
 * The scheduler is ticked by hand (fixtures/hand-ticker.mjs), so nothing here
 * depends on machine load.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installHandTicker } from './fixtures/hand-ticker.mjs';

const handTicker = installHandTicker();

// Minimal AudioContext mock — the same thin shape voice-rule-smoke.mjs uses:
// enough surface for the engine's graph, no node-graph assertions here since
// this suite only reads 'bar' and 'note' events.
// --------------------------------------------------------------------------

function makeParam(value) {
  return {
    value,
    setValueAtTime(v) { this.value = v; return this; },
    linearRampToValueAtTime(v) { this.value = v; return this; },
    exponentialRampToValueAtTime(v) {
      assert.ok(v > 0, 'exponential ramps must never target zero');
      this.value = v;
      return this;
    },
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
    disconnect(target) {
      if (target) this.connections = this.connections.filter((n) => n !== target);
      else this.connections = [];
    },
    start(t = 0) {
      assert.ok(Number.isFinite(t) && t >= 0, `osc.start time must be finite: ${t}`);
      this.startedAt = t;
    },
    stop(t = 0) {
      assert.ok(Number.isFinite(t), `osc.stop time must be finite: ${t}`);
      if (typeof this.startedAt === 'number') {
        assert.ok(t >= this.startedAt, 'osc.stop must not precede osc.start');
      }
    },
  };
}

const liveContexts = [];

class MockAudioContext {
  constructor() {
    this.currentTime = 0;
    this.sampleRate = 48000;
    this.state = 'running';
    this.nodes = [];
    this.destination = this.track(makeNode('destination'));
    liveContexts.push(this);
  }

  track(node) {
    this.nodes.push(node);
    return node;
  }

  createGain() { return this.track(makeNode('gain')); }
  createOscillator() { return this.track(makeNode('oscillator')); }
  createBiquadFilter() { return this.track(makeNode('biquad')); }
  createStereoPanner() { return this.track(makeNode('panner')); }
  createPanner() { return this.track(makeNode('panner3d')); }
  createConvolver() { return this.track(makeNode('convolver')); }
  createDelay() { return this.track(makeNode('delay')); }
  createDynamicsCompressor() { return this.track(makeNode('compressor')); }
  createAnalyser() { return this.track(makeNode('analyser')); }
  createBufferSource() { return this.track(makeNode('buffersource')); }
  createConstantSource() { return this.track(makeNode('constantsource')); }
  createWaveShaper() { return this.track(makeNode('waveshaper')); }
  createChannelMerger() { return this.track(makeNode('merger')); }
  createChannelSplitter() { return this.track(makeNode('splitter')); }
  createPeriodicWave() { return { kind: 'periodicwave' }; }

  createBuffer(channels, length, sampleRate) {
    const data = Array.from({ length: channels }, () => new Float32Array(length));
    return { numberOfChannels: channels, length, sampleRate, getChannelData: (i) => data[i] };
  }

  resume() { this.state = 'running'; return Promise.resolve(); }
  suspend() { this.state = 'suspended'; return Promise.resolve(); }
}


globalThis.AudioContext = MockAudioContext;

const engineModule = await import('../src/scripts/ambient-engine.js');
const { compileGenre } = await import('../src/scripts/genre-compiler.js');
const { complexityFromEnergy } = await import('../src/scripts/energy-map.js');

const seededRng = (seed) => () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
const builtEngines = [];
const repoFile = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const genreParams = (slug) => compileGenre(JSON.parse(repoFile(`src/data/genres/${slug}.json`)), { rng: seededRng(3) });
const presetParams = (slug) => structuredClone(JSON.parse(repoFile('src/data/factory-presets.json')).find((p) => p.slug === slug).params);

// The Change dial's own mapping (index.astro changeRandomnessFromT /
// changeRepetitionFromT): Never is the bottom 8% of travel.
const CHANGE_DETENT = 0.08;
const changeRandomness = (t) => (t <= CHANGE_DETENT ? 0 : 0.15 + 0.7 * ((t - CHANGE_DETENT) / (1 - CHANGE_DETENT)));
const changeRepetition = (t) => (t <= CHANGE_DETENT ? 0.9
  : Math.min(1, Math.max(0, 0.85 - 0.7 * ((t - CHANGE_DETENT) / (1 - CHANGE_DETENT)))));
function atChange(params, t) {
  const r = changeRandomness(t);
  for (const id of Object.keys(params.tracks)) {
    params.tracks[id].randomness = r;
    params.tracks[id].hold = r === 0;
  }
  params.repetition = changeRepetition(t);
  return params;
}

/**
 * Play `params` for `seconds` and hand every note and every bar's resolved
 * state to the callbacks. Hidden-tab clock (0.5 s steps), one hand tick a step.
 */
async function play(params, { seed, seconds, onNote = () => {}, onBar = () => {} }) {
  globalThis.document = { hidden: true, addEventListener() {} };
  try {
    const engine = engineModule.createEngine(params, { rng: seededRng(seed) });
    builtEngines.push(engine);
    const barSeconds = (60 / engine.getParams().bpm) * 4;
    engine.on('note', (note) => onNote(note, barSeconds));
    engine.on('bar', () => onBar(engine.getResolved()));
    await engine.start();
    assert.ok(handTicker.size > 0, 'the engine must be on the hand ticker');
    const steps = Math.ceil(seconds / 0.5);
    for (let i = 0; i < steps; i++) {
      for (const ctx of liveContexts) ctx.currentTime += 0.5;
      await handTicker.tick();
    }
    engine.stop();
    return barSeconds;
  } finally {
    delete globalThis.document;
  }
}

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

// ---------------------------------------------------------------------------
// B — low Energy is calm
// ---------------------------------------------------------------------------

const ENERGIES = [0, 0.04, 0.22, 0.5, 1];
const SETTLE_BARS = 6;
const MEASURE_BARS = 30;

/** Per-track onsets per bar, mean velocity and mean length, over three seeds. */
async function measureEnergy(params0, energy) {
  const per = {};
  let bars = 0;
  for (const seed of [5, 7, 9]) {
    const params = structuredClone(params0);
    params.complexity = complexityFromEnergy(energy);
    const barSeconds = await play(params, {
      seed,
      seconds: (60 / params0.bpm) * 4 * MEASURE_BARS,
      onNote: (note, barS) => {
        if (note.time < SETTLE_BARS * barS) return;
        const row = per[note.track] ||= { n: 0, velocity: 0, duration: 0 };
        row.n += 1;
        row.velocity += note.velocity;
        row.duration += note.duration;
      },
    });
    bars += MEASURE_BARS - SETTLE_BARS;
    assert.ok(barSeconds > 0);
  }
  const out = {};
  for (const [track, row] of Object.entries(per)) {
    out[track] = { rate: row.n / bars, velocity: row.velocity / row.n, duration: row.duration / row.n };
  }
  out.all = { rate: Object.values(per).reduce((sum, row) => sum + row.n, 0) / bars };
  return out;
}

for (const slug of ['synthwave', 'techno-tools']) {
  test(`B: ${slug} — the bass and the piece are calmer at low Energy, never more agitated`, async () => {
    const base = genreParams(slug);
    assert.equal(base.tracks.bass.state, 'on', `${slug} must ship its bass On for this to measure it`);
    const rows = [];
    for (const energy of ENERGIES) rows.push(await measureEnergy(base, energy));
    const show = (key, field) => rows.map((r, i) => `${ENERGIES[i]}: ${r[key] ? r[key][field].toFixed(2) : '-'}`).join('  ');
    console.log(`     ${slug} bass rate     ${show('bass', 'rate')}`);
    console.log(`     ${slug} bass velocity ${show('bass', 'velocity')}`);
    console.log(`     ${slug} bass length   ${show('bass', 'duration')}`);
    console.log(`     ${slug} all rate      ${show('all', 'rate')}`);
    for (let i = 1; i < rows.length; i++) {
      // 5% of slack for the draw; a step DOWN past it is Energy doing the reverse.
      assert.ok(rows[i].bass.rate >= rows[i - 1].bass.rate * 0.95,
        `bass onsets fell as Energy rose ${ENERGIES[i - 1]} → ${ENERGIES[i]}: ${show('bass', 'rate')}`);
      assert.ok(rows[i].all.rate >= rows[i - 1].all.rate * 0.95,
        `the piece's onsets fell as Energy rose ${ENERGIES[i - 1]} → ${ENERGIES[i]}: ${show('all', 'rate')}`);
    }
    const at22 = rows[2].bass;
    for (const i of [0, 1]) {
      assert.ok(rows[i].bass.velocity <= at22.velocity,
        `the bass is LOUDER at Energy ${ENERGIES[i]} than at 0.22: ${show('bass', 'velocity')}`);
      assert.ok(rows[i].bass.duration >= at22.duration,
        `the bass notes are SHORTER at Energy ${ENERGIES[i]} than at 0.22: ${show('bass', 'duration')}`);
    }
  });
}

test('B: the calm floor leaves Energy 9% and up exactly as it was', () => {
  const { bassCalmScale, BASS_CALM_BELOW } = engineModule;
  assert.equal(typeof bassCalmScale, 'function', 'bassCalmScale is exported');
  assert.equal(bassCalmScale(BASS_CALM_BELOW), 1);
  assert.equal(bassCalmScale(complexityFromEnergy(0.22)), 1, 'Far Rain\'s own 22% must be untouched');
  assert.equal(bassCalmScale(complexityFromEnergy(0.1)), 1, 'Energy 10% must be untouched');
  assert.equal(bassCalmScale(0.175), 1, 'Techno Tools ships complexity 0.175: its own sound must be untouched');
  assert.ok(bassCalmScale(0) < bassCalmScale(0.1) && bassCalmScale(0.1) < 1, 'quieter the lower it goes');
});

// ---------------------------------------------------------------------------
// C — Never holds; Change moves things more the higher it goes
// ---------------------------------------------------------------------------

const FIVE_MINUTES = 300;

/** Five minutes at one Change position: every bar's state and note set. */
async function playAtChange(params0, t, seed = 11) {
  const params = atChange(structuredClone(params0), t);
  const bars = [];
  const notes = {};
  const barSeconds = await play(params, {
    seed,
    seconds: FIVE_MINUTES,
    onNote: (note, barS) => {
      const bar = Math.floor(note.time / barS + 1e-6);
      (notes[bar] ||= []).push(`${note.track}:${note.midi}@${(note.time / barS - bar).toFixed(2)}`);
    },
    onBar: (r) => bars.push({
      bar: r.bar,
      active: Object.entries(r.tracks).filter(([, x]) => x.active).map(([id]) => id).join(','),
      section: `${r.section.label}:${r.section.intensity}`,
      hook: JSON.stringify(r.hook && { degrees: r.hook.degrees, inversions: r.hook.inversions, extensions: r.hook.extensions }),
      groove: JSON.stringify(r.tracks.bass && r.tracks.bass.groove),
    }),
  });
  const total = Math.floor(FIVE_MINUTES / barSeconds);
  return { bars, notes, total };
}

/** The smallest period P (≤ max) with every bar in [from, to) equal to bar + P. */
function barPeriod(notes, from, to, max) {
  const key = (b) => (notes[b] || []).slice().sort().join(' ');
  for (let p = 1; p <= max; p++) {
    let ok = true;
    for (let b = from; b + p < to && ok; b++) ok = key(b) === key(b + p);
    if (ok) return p;
  }
  return 0;
}

for (const [label, params] of [
  ['Synthwave', () => genreParams('synthwave')],
  ['Far Rain', () => presetParams('far-rain')],
]) {
  test(`C: ${label} at Never holds for five minutes — no track joins or drops, no new section, no new loop`, async () => {
    const { bars, notes, total } = await playAtChange(params(), 0);
    const settled = bars.filter((b) => b.bar >= 8);
    assert.ok(settled.length > 40, `only ${settled.length} settled bars`);
    const distinct = (field) => [...new Set(settled.map((b) => b[field]))];
    assert.deepEqual(distinct('active'), [settled[0].active],
      `tracks joined or dropped out at Never: ${distinct('active').join(' | ')}`);
    assert.deepEqual(distinct('section'), [settled[0].section],
      `the structure moved to new sections at Never: ${distinct('section').join(' | ')}`);
    assert.deepEqual(distinct('hook'), [settled[0].hook],
      `the chord loop changed at Never (${distinct('hook').length} loops)`);
    const period = barPeriod(notes, 12, total - 2, 64);
    assert.ok(period > 0, 'the bars at Never never settle into a repeating loop');
    // Everything the hold froze still sounds: no instrument held silent.
    for (const id of settled[0].active.split(',')) {
      const heard = Object.entries(notes).some(([b, list]) => Number(b) >= 12 && list.some((n) => n.startsWith(`${id}:`)));
      assert.ok(heard, `${id} is active at Never but was held silent`);
    }
  });
}

test('C: Change moves the bass groove, more the higher it goes (one-section structure)', async () => {
  const counts = [];
  for (const t of [0, 0.25, 1]) {
    const grooves = new Set();
    for (const seed of [11, 13]) {
      const params = genreParams('synthwave');
      params.structure = 'drone';
      const { bars } = await playAtChange(params, t, seed);
      for (const b of bars) if (b.bar >= 8) grooves.add(`${seed}|${b.groove}`);
    }
    counts.push(grooves.size);
  }
  console.log(`     distinct bass grooves over 2 × 5 min at Change Never / 25% / 100%: ${counts.join(' / ')}`);
  assert.equal(counts[0], 2, 'at Never each run keeps one groove');
  assert.ok(counts[2] > counts[1], `Change 100% re-drew the groove no more than 25% did: ${counts.join(' / ')}`);
  assert.ok(counts[2] >= 2 * 3, `Change 100% barely moved the bass (${counts[2]} grooves over two runs)`);
});

let failures = 0;
for (const [name, fn] of tests) {
  try {
    await fn();
    console.log(`ok   ${name}`);
  } catch (error) {
    failures += 1;
    console.error(`FAIL ${name}\n     ${error.message}`);
  } finally {
    for (const made of builtEngines) if (made.running) made.stop();
    builtEngines.length = 0;
    liveContexts.length = 0;
  }
}
console.log(`${tests.length - failures}/${tests.length} passed`);
if (failures) process.exit(1);
