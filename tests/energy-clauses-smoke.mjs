/**
 * Energy, read clause by clause against the owner's own description (item 80,
 * 2026-07-29, verbatim in the Q&A archive):
 *
 *   "Max energy would have drum fills all over the place, possible 8 or 16 to
 *    the floor if you started with 4 to the floor. Bass would likely follow
 *    kick, with incidentals, etc. All instruments would be in, and showing off
 *    and LPF's would likely be open, you'd have something filling every pitch
 *    section, with doubling in many for a wall of sound. Less energy brings in
 *    less, of any or all of these."
 *
 *   node tests/energy-clauses-smoke.mjs
 *
 * The fills, the doubled floor and the bass following the kick are held by
 * genre-smoke, kit-rule-smoke and engine-smoke; the open LPFs at the top by
 * energy-measure D5. This suite holds the three clauses a 2026-12-18 audit of
 * v0.0.318 measured as unmet:
 *
 *   A. "Less energy brings in less" — of the LPFs too. Below Energy 9 %
 *      (complexity 0.15) every track's tone ceiling closes, up to an octave at
 *      the bottom; from 0.15 to 0.85 it is untouched.
 *   B. "Doubling in many": only the arp doubled, so a piece without one (Far
 *      Rain, Lofi Beats) had no doubling at any Energy. From 0.85 the pad's top
 *      voice gains its octave.
 *   C. "All instruments would be in": at full Energy a melody still sat out
 *      ~30 % of bars on Deep House (its phrase breathing). From 0.85 the
 *      breathing rests shrink to none at full; draws unchanged.
 *
 * And the owner's later complaint stays held here at the engine: Energy never
 * brings back a track a preset turned off (Far Rain at full Energy is still
 * its pad and its rain). Hand-ticked; seeds pinned.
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

const SETTLE_BARS = 8;
const BARS = 40;

/** Play `params` at Energy `energy` for BARS bars; every note and each bar's resolved state. */
async function play(params0, energy, seed) {
  const params = structuredClone(params0);
  params.complexity = complexityFromEnergy(energy);
  const notes = [];
  const bars = [];
  globalThis.document = { hidden: true, addEventListener() {} };
  try {
    const engine = engineModule.createEngine(params, { rng: seededRng(seed) });
    builtEngines.push(engine);
    const barSeconds = (60 / engine.getParams().bpm) * 4;
    engine.on('note', (note) => notes.push({ ...note, bar: Math.floor(note.time / barSeconds + 1e-6) }));
    engine.on('bar', () => bars.push(engine.getResolved()));
    await engine.start();
    assert.ok(handTicker.size > 0, 'the engine must be on the hand ticker');
    const steps = Math.ceil((barSeconds * BARS) / 0.5);
    for (let i = 0; i < steps; i++) {
      for (const ctx of liveContexts) ctx.currentTime += 0.5;
      await handTicker.tick();
    }
    engine.stop();
    return { notes, bars };
  } finally {
    delete globalThis.document;
  }
}

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

// ---------------------------------------------------------------------------
// A — the LPFs close as Energy falls to its floor
// ---------------------------------------------------------------------------

test('A: energyToneCeiling closes below complexity 0.15, is identity to 0.85, opens above', () => {
  const { energyToneCeiling, ENERGY_TONE_CLOSE_BELOW } = engineModule;
  assert.equal(ENERGY_TONE_CLOSE_BELOW, 0.15, 'the closing window is Energy 0-9 % (complexity 0.15)');
  for (const c of [0.15, 0.175, 0.3, 0.42, 0.6, 0.825, 0.85]) {
    assert.equal(energyToneCeiling(4000, c), 4000, `complexity ${c} must leave the ceiling untouched`);
  }
  assert.equal(energyToneCeiling(4000, 0), 2000, 'complexity 0 closes the ceiling by one octave');
  let previous = 0;
  for (let c = 0; c <= 1.0001; c += 0.01) {
    const hz = energyToneCeiling(4000, c);
    assert.ok(hz >= previous - 1e-9, `the ceiling fell as complexity rose, at ${c.toFixed(2)}`);
    previous = hz;
  }
  assert.equal(energyToneCeiling(4000, 1), 18000, 'full Energy opens every ceiling');
});

test('A: at Energy 0 every track\'s resolved tone ceiling sits below its value at 22 %', async () => {
  const at = async (energy) => (await play(presetParams('far-rain'), energy, 5)).bars.at(-1).tracks;
  const low = await at(0);
  const own = await at(0.22);
  const shown = Object.keys(own).map((id) => `${id} ${low[id].tone}/${own[id].tone}`).join('  ');
  console.log(`     Far Rain tone ceiling, Energy 0 / 22 %: ${shown}`);
  for (const id of Object.keys(own)) {
    assert.ok(low[id].tone < own[id].tone * 0.8, `${id}'s ceiling did not close at Energy 0: ${shown}`);
  }
});

// ---------------------------------------------------------------------------
// B — doubling in many
// ---------------------------------------------------------------------------

/** Pad notes that sit an octave over another pad note struck at the same moment. */
function padDoubles(notes) {
  const pad = notes.filter((n) => n.track === 'pad' && n.bar >= SETTLE_BARS);
  return pad.filter((n) => n.source === 'double'
    && pad.some((m) => m !== n && m.midi === n.midi - 12 && Math.abs(m.time - n.time) < 0.05));
}

for (const [name, build] of [['Far Rain', () => presetParams('far-rain')], ['Lofi Beats', () => genreParams('lofi-beats')]]) {
  test(`B: ${name} (no arp) doubles at full Energy, and not at 75 %`, async () => {
    const top = await play(build(), 1, 7);
    const below = await play(build(), 0.75, 7);
    const pads = top.notes.filter((n) => n.track === 'pad' && n.bar >= SETTLE_BARS && n.source !== 'double').length;
    const doubles = padDoubles(top.notes).length;
    console.log(`     ${name}: ${doubles} pad octave doubles over ${pads} pad notes at full; ${padDoubles(below.notes).length} at 75 %`);
    assert.ok(doubles > 0 && doubles * 6 >= pads, `${name} had ${doubles} doubles over ${pads} pad notes at full Energy`);
    assert.equal(below.notes.filter((n) => n.source === 'double').length, 0, 'nothing doubles below Energy 0.8');
    for (const n of padDoubles(top.notes)) {
      const under = top.notes.find((m) => m.track === 'pad' && m.midi === n.midi - 12 && Math.abs(m.time - n.time) < 0.05);
      assert.ok(n.velocity < under.velocity, 'a double sits under the note it copies');
    }
  });
}

// ---------------------------------------------------------------------------
// C — all instruments in
// ---------------------------------------------------------------------------

/**
 * Share of the settled bars, while the track is active, in which it starts a
 * note. A melody bar answered by the arp (call and response: the same cell in
 * another voice, its notes flagged `motif`) is the tune playing, not resting.
 */
function playingShare(run, track) {
  let active = 0;
  let playing = 0;
  for (let bar = SETTLE_BARS; bar < BARS - 1; bar++) {
    if (!run.bars[bar]?.tracks?.[track]?.active) continue;
    active += 1;
    if (run.notes.some((n) => n.bar === bar && (n.track === track
      || (track === 'melody' && n.track === 'arp' && typeof n.motif === 'boolean')))) playing += 1;
  }
  return active ? playing / active : 0;
}

test('C: at full Energy the melody plays in (nearly) every bar it is active', async () => {
  const rows = [];
  for (const slug of ['deep-house', 'lofi-beats', 'synthwave']) {
    for (const seed of [3, 7]) {
      const share = playingShare(await play(genreParams(slug), 1, seed), 'melody');
      rows.push(`${slug}/${seed} ${share.toFixed(2)}`);
      assert.ok(share >= 0.95, `${slug} (seed ${seed}) melody sat out ${((1 - share) * 100).toFixed(0)} % of bars at full Energy`);
    }
  }
  console.log(`     melody playing share at full Energy: ${rows.join('  ')}`);
});

// ---------------------------------------------------------------------------
// The owner's guard: Energy never re-adds a track the preset turned off
// ---------------------------------------------------------------------------

test('Energy never brings back a track Far Rain turned off', async () => {
  const preset = presetParams('far-rain');
  const off = Object.entries(preset.tracks).filter(([, t]) => t.state === 'off').map(([id]) => id);
  assert.ok(off.includes('bass') && off.includes('melody'), 'Far Rain ships bass and melody Off');
  for (const energy of [0, 0.5, 1]) {
    const run = await play(preset, energy, 9);
    const heard = new Set(run.notes.map((n) => n.track));
    for (const id of off) assert.ok(!heard.has(id), `${id} sounded at Energy ${energy}`);
  }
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
