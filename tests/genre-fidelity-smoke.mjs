/**
 * Genre fidelity, v0.0.316: the organ stab out of every draw, and Far Rain
 * far away. Run with:  node tests/genre-fidelity-smoke.mjs
 *
 * The owner, by ear on v0.0.314:
 *
 *  - "I HATE YOUR ORGAN STAB. It's jarring, garish and awful." He heard it in
 *    Synthwave at low Change, and Synthwave never names it: the melody's voice
 *    wander drew it out of the whole melody bank. Deep House named it as its
 *    lead outright. It is now OPT-IN (engine-voices.js), the flag the plucked
 *    string and the worklet voices already carry: the wander never lands on
 *    it, and no stock genre or preset names it. It stays in the picker — it is
 *    the only host the New additive door has, and stored pieces name it.
 *  - Far Rain: "the rain sounded close and intermittent, not far", and at high
 *    Energy "a bright bass took over, completely inappropriate for far rain".
 *    The texture was a drift that fell silent for a third of the piece at the
 *    shipped Energy and was not on the auto ladder at all below Energy ~0.4;
 *    its band sat at 2.6 kHz under a 5.2 kHz lowpass with prominent droplets.
 *    The melody (flute) wandered onto stab, call and bell once Energy
 *    brought it in.
 *
 * The playback checks run the real engine (mock AudioContext) the way the
 * page plays a preset after an Energy commit — every track `auto`, structure
 * `auto`, complexity from the Energy knots — and read getResolved() each half
 * second for the voice each track is actually sounding. The scheduler is
 * ticked by hand (fixtures/hand-ticker.mjs), so a seed is one piece every run.
 *
 * GF_ROOT=<tree> runs the suite against another checkout's src/ — that is how
 * the red proof against v0.0.315 is run.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installHandTicker } from './fixtures/hand-ticker.mjs';

// The scheduler is ticked by hand, once per mock-clock step. On real timers
// (a 1 ms setTimeout against a 25 ms interval) how many scheduler passes
// landed in each 0.5 s step depended on the machine's load, so a fixed seed
// gave a different piece run to run: Far Rain's Energy-1 depth read 5.6 to
// 6.1 beds and the check failed three runs in a row, then passed five.
const handTicker = installHandTicker();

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

const ROOT = process.env.GF_ROOT ? `file://${process.env.GF_ROOT.replace(/\/$/, '')}/` : new URL('../', import.meta.url).href;
const engineModule = await import(`${ROOT}src/scripts/ambient-engine.js`);
const { VOICES } = await import(`${ROOT}src/scripts/engine-voices.js`);
const { compileGenre } = await import(`${ROOT}src/scripts/genre-compiler.js`);
const { complexityFromEnergy } = await import(`${ROOT}src/scripts/energy-map.js`);
globalThis.document = { hidden: true, addEventListener() {} };

const readJson = (path) => JSON.parse(readFileSync(new URL(path, ROOT), 'utf8'));
const GENRE_SLUGS = ['acid-jazz', 'ambient', 'bossa', 'cinematic', 'deep-house', 'downtempo',
  'lofi-beats', 'minimalism', 'new-age', 'soul-groove', 'synthwave', 'techno-tools'];
const genres = GENRE_SLUGS.map((slug) => readJson(`src/data/genres/${slug}.json`));
const presets = readJson('src/data/factory-presets.json');
const farRain = presets.find((p) => p.slug === 'far-rain');

const seededRng = (seed) => {
  let s = (seed * 7919 + 104729) % 2147483647;
  const next = () => ((s = (s * 48271) % 2147483647) / 2147483647);
  for (let i = 0; i < 12; i++) next();
  return next;
};

/**
 * Play `params` for `bars` bars; return the notes, and per track the set of
 * voices getResolved() reported while the track was active.
 */
async function play(params, { bars = 48, seed = 1 } = {}) {
  const engine = engineModule.createEngine(params, { rng: seededRng(seed) });
  const notes = [];
  const voices = {};
  engine.on('note', (n) => notes.push(n));
  await engine.start();
  assert.ok(handTicker.size > 0, 'the engine must be on the hand ticker');
  const seconds = (60 / (params.bpm * (params.speed ?? 1))) * 4 * bars;
  for (let t = 0; t < seconds; t += 0.5) {
    for (const ctx of liveContexts) ctx.currentTime += 0.5;
    await handTicker.tick();
    const resolved = engine.getResolved().tracks;
    for (const [name, track] of Object.entries(resolved)) {
      if (!track.active) continue;
      (voices[name] ??= new Set()).add(track.voice);
    }
  }
  engine.stop();
  liveContexts.length = 0;
  return { notes, voices, seconds };
}

/** What the page does to a piece on an Energy commit (index.astro commitComplexityAuto). */
function atEnergy(params, energy) {
  const p = JSON.parse(JSON.stringify(params));
  p.complexity = complexityFromEnergy(energy);
  p.structure = 'auto';
  p.arp = { ...(p.arp ?? {}), mode: 'auto' };
  for (const track of Object.values(p.tracks)) track.state = 'auto';
  return p;
}

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

// -- the organ stab ----------------------------------------------------------

test('organ stab: opt-in, so the voice wander can never draw it', () => {
  assert.ok(VOICES.melody.stab, 'the voice still exists (the New additive door hosts on it)');
  assert.equal(VOICES.melody.stab.optIn, true, 'melody.stab must be optIn');
});

test('organ stab: no stock genre and no factory preset names it on any track', () => {
  const named = [];
  for (const genre of genres) {
    const instrumentation = genre.essence.instrumentation;
    for (const [track, spec] of Object.entries(instrumentation.perTrack)) {
      if (spec.voice === 'stab') named.push(`${genre.slug}.${track}`);
      for (const entry of spec.voiceRule?.pool ?? []) if (entry.id === 'stab') named.push(`${genre.slug}.${track} pool`);
    }
    for (const [track, bank] of Object.entries(instrumentation.patches ?? {})) {
      if (bank.stab) named.push(`${genre.slug}.patches.${track}`);
    }
  }
  for (const preset of presets) {
    for (const [track, spec] of Object.entries(preset.params.tracks ?? {})) {
      if (spec.voice === 'stab') named.push(`${preset.slug}.${track}`);
      if (spec.voiceWeights && 'stab' in spec.voiceWeights) named.push(`${preset.slug}.${track} weights`);
    }
  }
  assert.deepEqual(named, []);
});

test('organ stab: never sounds in any genre, at Energy 2% or 100%, over many seeds', async () => {
  const heard = [];
  for (const genre of genres) {
    for (const energy of [0.02, 1]) {
      for (let seed = 1; seed <= 3; seed++) {
        const params = atEnergy(compileGenre(genre, { rng: seededRng(seed * 31) }), energy);
        const { voices } = await play(params, { bars: 24, seed });
        if (voices.melody?.has('stab')) heard.push(`${genre.slug} @${energy} seed ${seed}`);
      }
    }
  }
  assert.deepEqual(heard, [], 'the melody wandered onto the organ stab');
});

// -- Far Rain ------------------------------------------------------------------

test('Far Rain: the rain is a dark, distant bed — band, lowpass, droplets, gusts and room bounded', () => {
  const texture = farRain.params.tracks.texture;
  const patch = farRain.params.patches.texture[texture.voice];
  assert.equal(texture.voice, 'colour', 'the rain is the unpitched noise bed');
  const s = patch.source;
  const hi = (v) => (typeof v === 'object' ? v.max : v);
  assert.ok(s.bandCentre <= 1200, `band centre ${s.bandCentre} Hz: distance takes the top off`);
  assert.ok(patch.filter.cutoff <= 2000, `lowpass ${patch.filter.cutoff} Hz`);
  assert.ok(s.tilt <= -0.3, `tilt ${s.tilt}: lean to the brown side`);
  assert.ok(hi(s.burst) <= 0.15, `droplets up to ${hi(s.burst)}: near drops read as close rain`);
  assert.ok(hi(s.gust) <= 0.25 && s.swell <= 0.2, `gust ${hi(s.gust)}, swell ${s.swell}: a far shower does not come and go`);
  assert.ok(patch.sends.reverb >= 0.9, `reverb send ${patch.sends.reverb}`);
  assert.ok(patch.adsr.release >= 6 && patch.adsr.attack >= 3, 'long enough envelopes that one wash runs into the next');
  // ...and inside the dial's own range (patch.adsr.release tops out at 12 s):
  // a value past it is clamped by the page, which then reads the freshly
  // loaded preset as "edited" (page-boot caught 16 s).
  assert.ok(patch.adsr.release <= 12, `release ${patch.adsr.release} s is past the dial's 12 s top`);
  assert.ok(hi(texture.level) <= 0.45 && hi(texture.level) - (texture.level.min ?? hi(texture.level)) <= 0.1,
    `texture level ${JSON.stringify(texture.level)}: lower, and steady`);
});

/**
 * Share of [from, to] with at least one bed sounding, and how many beds deep
 * it is on average while it sounds.
 */
function cover(notes, span, from, to) {
  let covered = 0;
  let summed = 0;
  let end = from;
  for (const n of notes.slice().sort((a, b) => a.time - b.time)) {
    const stop = n.time + span(n);
    const s = Math.max(n.time, end);
    const e = Math.min(stop, to);
    if (e > s) covered += e - s;
    summed += Math.max(0, Math.min(stop, to) - Math.max(n.time, from));
    end = Math.max(end, stop);
  }
  return { share: covered / (to - from), overlap: covered ? summed / covered : 0 };
}

/**
 * The rain's level, modelled from its notes the way textureColour shapes each
 * bed (bedEnv: an exponential rise from SILENCE over the swell-stretched
 * attack, the hold, an exponential fall to SILENCE over the release), the beds
 * summed in power because they are independent noise. Sampled every 0.1 s over
 * [from, to); returned in dB against one bed at velocity 0.45: the mean, the
 * lowest (a gap) and the highest (a storm).
 */
function rainLevel(notes, { attack, release, swell }, from, to) {
  const rise = attack * (1 + swell * 3);
  const amp = (n, t) => {
    const d = t - n.time;
    if (d < 0) return 0;
    const hold = Math.max(0.3, n.duration - attack);
    if (d < rise) return n.velocity * 1e-4 ** (1 - d / rise);
    if (d < rise + hold) return n.velocity;
    const r = d - rise - hold;
    return r > release ? 0 : n.velocity * 1e-4 ** (r / release);
  };
  const db = (power) => 10 * Math.log10(Math.max(power, 1e-12) / 0.45 ** 2);
  let sum = 0, k = 0, low = Infinity, high = 0;
  for (let t = from; t < to; t += 0.1) {
    let power = 0;
    for (const n of notes) power += amp(n, t) ** 2;
    sum += power; k += 1;
    low = Math.min(low, power);
    high = Math.max(high, power);
  }
  return { mean: db(sum / k), low: db(low), high: db(high) };
}

test('Far Rain: the rain is continuous as shipped and after any Energy commit; bass and melody never change voice', async () => {
  const { attack, release } = farRain.params.patches.texture.colour.adsr;
  const swell = farRain.params.patches.texture.colour.source.swell ?? 0;
  // The bed's real span (textureColour): the attack stretched by swell, a
  // hold of the note's length past it (0.3 s at least), then the release.
  const span = (n) => attack * (1 + swell * 3) + Math.max(0.3, n.duration - attack) + release;
  const rows = [];
  const faults = [];
  const SEEDS = [5, 6, 7];
  const runs = [['as shipped', farRain.params], ...[0, 0.04, 0.22, 0.5, 0.8, 1].map((e) => [`Energy ${e}`, atEnergy(farRain.params, e)])];
  let shippedHigh = null;
  for (const [label, params] of runs) {
    let share = 0;
    let overlap = 0;
    const level = { mean: 0, low: 0, high: 0 };
    const drift = { mean: 0, low: 0, high: 0 };
    const bass = new Set();
    const melody = new Set();
    let bassTop = 0;
    // The same piece with the texture Drifting: what Continuous is measured against.
    const drifting = JSON.parse(JSON.stringify(params));
    delete drifting.tracks.texture.continuous;
    for (const seed of SEEDS) {
      const { notes, voices, seconds } = await play(params, { bars: 40, seed });
      // From 25 s: after the staged entry (the texture joins at bar 4).
      const rain = notes.filter((n) => n.track === 'texture');
      const m = cover(rain, span, 25, seconds - 2);
      share += m.share / SEEDS.length;
      overlap += m.overlap / SEEDS.length;
      const l = rainLevel(rain, { attack, release, swell }, 25, seconds - 2);
      for (const key of Object.keys(level)) level[key] += l[key] / SEEDS.length;
      for (const v of voices.bass ?? []) bass.add(v);
      for (const v of voices.melody ?? []) melody.add(v);
      bassTop = Math.max(bassTop, ...notes.filter((n) => n.track === 'bass').map((n) => n.midi));
      const d = await play(drifting, { bars: 40, seed });
      const dl = rainLevel(d.notes.filter((n) => n.track === 'texture'), { attack, release, swell }, 25, d.seconds - 2);
      for (const key of Object.keys(drift)) drift[key] += dl[key] / SEEDS.length;
    }
    const dB = (x) => x.toFixed(1);
    rows.push(`${label}: rain ${(100 * share).toFixed(0)}% of the time, ${overlap.toFixed(1)} beds deep, level ${dB(level.mean)} dB (lowest ${dB(level.low)}, highest ${dB(level.high)}; Drifting ${dB(drift.mean)}, ${dB(drift.low)}, ${dB(drift.high)}); bass ${[...bass]} (top midi ${bassTop}); melody ${[...melody]}`);
    // The drift's event rate is the engine's (0.05 + 0.3 x complexity) per
    // pulse, so at Energy 0 every texture is sparse; the bed's long attack and
    // release are what carry it across. At v0.0.315 the rain sounded about
    // 60-77% of the time as shipped, and after an Energy commit it was off
    // the auto ladder entirely below Energy ~0.4 (0%).
    const energy = label === 'as shipped' ? null : Number(label.replace('Energy ', ''));
    const floor = energy === null ? 0.85 : energy >= 0.2 ? 0.75 : 0.3;
    if (share < floor) faults.push(`${label}: rain sounds only ${(100 * share).toFixed(0)}% of the time (floor ${100 * floor}%)`);
    // Gaps filled, not a storm. "Beds deep" counts every bed for its whole
    // 12 s release, so it is printed but not judged: a bed with a 10 s swell
    // and a 12 s fall can only be chained without a dip by overlapping several,
    // and the Drifting rain at Energy 1 is ~15 deep on its own (v0.0.316,
    // hand-ticked). Until v0.0.317 this read `overlap > 6`, a limit set on a
    // real-timer run that dropped notes whenever the 25 ms ticker missed its
    // 1 ms step — 5.6 to 6.1 at Energy 1 for one fixed seed. What is judged is
    // the level: Continuous must lift the lowest level (no gap below -30 dB,
    // where the Drifting rain falls to -55 dB or silence below Energy 0.5) and
    // must not raise the highest above the Drifting rain's by more than 1 dB.
    if ((energy === null || energy <= 0.22) && level.low < -30) faults.push(`${label}: the rain dips to ${dB(level.low)} dB (a gap)`);
    if (level.high > drift.high + 1) faults.push(`${label}: the rain peaks at ${dB(level.high)} dB, ${dB(level.high - drift.high)} dB over the Drifting rain (a storm)`);
    // The owner: Energy 0 and 4% were "more energetic than the default 22%".
    if (energy === null) shippedHigh = level.high;
    else if (energy <= 0.04 && level.high > shippedHigh) faults.push(`${label}: the rain peaks at ${dB(level.high)} dB, over the ${dB(shippedHigh)} dB it peaks at as shipped`);
    for (const v of bass) if (v !== 'sub') faults.push(`${label}: the bass sounded ${v}`);
    for (const v of melody) if (v !== params.tracks.melody.voice) faults.push(`${label}: the melody wandered onto ${v}`);
    if (bassTop > 55) faults.push(`${label}: the bass reached midi ${bassTop}`);
  }
  console.log(rows.map((r) => `     ${r}`).join('\n'));
  assert.deepEqual(faults, []);
  const bassPatch = farRain.params.patches.bass?.sub;
  assert.ok(bassPatch && bassPatch.filter.cutoff <= 200, 'the bass, if Energy brings it, stays a dark sub');
});

let failures = 0;
for (const [name, fn] of tests) {
  try {
    await fn();
    console.log(`ok   ${name}`);
  } catch (error) {
    failures += 1;
    console.error(`FAIL ${name}\n     ${error.message.split('\n').slice(0, 12).join('\n     ')}`);
  }
}
console.log(`\n${tests.length - failures}/${tests.length} passed`);
process.exit(failures ? 1 : 0);
