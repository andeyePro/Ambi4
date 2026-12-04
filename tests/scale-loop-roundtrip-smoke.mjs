/**
 * A scale round trip keeps the chord loop — run with:
 *   node tests/scale-loop-roundtrip-smoke.mjs
 *
 * `harmony.seed` is the chord loop, written in scale degrees. Until this
 * check the STORED seed was re-filtered against every new mode, so a loop
 * with a VII in it, taken through a five-note scale (which has no VII), was
 * dropped there and never came back: i iv VII v in Aeolian, to the minor
 * pentatonic and back, returned to Aeolian with no loop at all while the
 * page still showed i iv VII v.
 *
 * The law now (docs/engine-v2-contract.md, v26 seed): a SENT seed the mode
 * cannot play is still refused whole; a STORED seed is kept through a scale
 * that cannot play it and is PARKED there (the loop walks on its own, as
 * before), then played again the moment the scale can.
 *
 * Red on v0.0.312 (the seed came back null, and the hook after the return
 * was a walk of the engine's own).
 */
import assert from 'node:assert/strict';

// Minimal AudioContext mock — the same thin shape note-source-smoke.mjs uses.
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
const seededRng = (seed) => () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
const handTickers = new Set();
globalThis.Worker = class {
  constructor() { this.onmessage = null; handTickers.add(this); }
  postMessage() {}
  terminate() { handTickers.delete(this); }
};
globalThis.Blob = class { constructor() {} };
globalThis.URL.createObjectURL = () => 'blob:x';
globalThis.URL.revokeObjectURL = () => {};
function reset() { liveContexts.length = 0; }
function clock() { return liveContexts[liveContexts.length - 1]; }
async function advance(seconds, { step = 0.05, onStep } = {}) {
  const steps = Math.ceil(seconds / step);
  for (let i = 0; i < steps; i++) {
    for (const ctx of liveContexts) if (ctx.state === 'running') ctx.currentTime += step;
    for (const ticker of [...handTickers]) ticker.onmessage?.({ data: 0 });
    if (onStep) await onStep(clock().currentTime);
    await new Promise((resolve) => setImmediate(resolve));
  }
}
const ALL_ON = {
  pad: { state: 'on' }, bass: { state: 'on' }, melody: { state: 'on' },
  arp: { state: 'on' }, texture: { state: 'on' }, percussion: { state: 'on' },
};
async function run(params, { seed = 1, seconds = 20, onStep, keep = false } = {}) {
  const engine = engineModule.createEngine(params, { rng: seededRng(seed) });
  const notes = []; const bars = []; const sections = []; const states = [];
  engine.on('note', (e) => notes.push({ ...e, at: clock().currentTime }));
  engine.on('bar', (e) => bars.push({ ...e, at: clock().currentTime }));
  engine.on('section', (e) => sections.push(e));
  engine.on('state', (e) => states.push(e));
  await engine.start();
  await advance(seconds, { onStep: onStep ? (t) => onStep(t, engine) : undefined });
  if (!keep) { try { engine.stop(); } catch {} liveContexts.length = 0; }
  return { engine, notes, bars, sections, states };
}

const { sanitiseParams } = engineModule;
const LOOP = ['i', 'iv', 'VII', 'v'];
const DEGREES = [0, 3, 6, 4];
const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('the sanitiser keeps a stored loop through a scale that cannot play it', () => {
  const aeolian = sanitiseParams({ mode: 'aeolian', harmony: { seed: LOOP } });
  assert.deepEqual(aeolian.harmony.seed.map((s) => s.degree), DEGREES);
  const pentatonic = sanitiseParams({ mode: 'minorPentatonic' }, aeolian);
  const back = sanitiseParams({ mode: 'aeolian' }, pentatonic);
  assert.ok(back.harmony.seed, 'the loop was lost on the way back from the pentatonic');
  assert.deepEqual(back.harmony.seed.map((s) => s.degree), DEGREES, 'the loop came back changed');
  // Unchanged: a SENT seed the mode cannot play is refused whole, and an
  // explicit null still releases the stored one.
  assert.equal(sanitiseParams({ mode: 'minorPentatonic', harmony: { seed: LOOP } }).harmony.seed, null,
    'a sent seed the scale cannot play must still be refused');
  assert.equal(sanitiseParams({ harmony: { seed: null } }, pentatonic).harmony.seed, null,
    'an explicit null must release a parked loop');
});

test('the engine plays the loop again after the round trip, and walks its own while it is parked', async () => {
  let phase = 'aeolian';
  const seen = { aeolian: [], pentatonic: [], back: [] };
  const r = await run({
    bpm: 200, complexity: 0.5, repetition: 1, structure: 'custom', mode: 'aeolian',
    customStructure: [{ label: 'A', bars: 128, intensity: 1 }],
    harmony: { rhythm: 1, seed: LOOP },
    tracks: { pad: { state: 'on' } },
  }, {
    seed: 3, seconds: 60, keep: true,
    onStep: (t, engine) => {
      const hook = engine.getResolved().hook;
      if (hook) seen[phase].push(hook.degrees.join(','));
      if (phase === 'aeolian' && t >= 12) { phase = 'pentatonic'; engine.setParams({ mode: 'minorPentatonic' }); }
      else if (phase === 'pentatonic' && t >= 30) { phase = 'back'; engine.setParams({ mode: 'aeolian' }); }
    },
  });
  const { engine } = r;
  try { engine.stop(); } catch {}
  reset();
  assert.ok(seen.aeolian.includes(DEGREES.join(',')), `the loop never played before the round trip (${[...new Set(seen.aeolian)]})`);
  // The change lands at the end of a pass, never mid-loop, so the loop plays
  // on into the pentatonic until then; what the scale settles on has only
  // degrees it owns.
  const settled = seen.pentatonic[seen.pentatonic.length - 1] || '';
  assert.ok(settled && settled.split(',').every((x) => Number(x) < 5),
    `the pentatonic settled on a degree it does not have (${settled})`);
  assert.equal(seen.back[seen.back.length - 1], DEGREES.join(','),
    `after the round trip the engine plays ${seen.back[seen.back.length - 1]}, not the loop ${DEGREES}`);
  assert.deepEqual((engine.getParams().harmony.seed || []).map((s) => s.degree), DEGREES, 'getParams lost the loop');
});

let failed = 0;
for (const [name, fn] of tests) {
  try { await fn(); console.log(`ok   ${name}`); }
  catch (err) { failed += 1; console.log(`FAIL ${name}\n     ${err && err.message}`); }
}
if (failed) { console.log(`scale-loop-roundtrip-smoke: ${failed} of ${tests.length} failed`); process.exit(1); }
console.log(`scale-loop-roundtrip-smoke: ${tests.length} passed`);
process.exit(0);
