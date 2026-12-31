/**
 * Are two genres the same music? (v0.0.317)
 *
 * The owner's rule: open Synthwave, see how it was made, enter everything by
 * hand in a blank Ambi4, and get probabilistically identical music. This is
 * the instrument that says whether "identical" holds, in three layers:
 *
 *  1. COMPILED, seed by seed. Both genres compiled over the same N seeds; every
 *     compiled path that differs is counted. `identical` means none did, so
 *     the engine — deterministic under its rng — plays the same notes. Ignored:
 *     the genre tag (`genre`, the slug), and patches for voices that never
 *     sound (a track that is off, or a voice the track neither plays nor names
 *     in its voice rule's pool).
 *  2. THE DRAWS, as distributions. The categorical draws (metre, mode,
 *     structure, harmonic rhythm, the expanded loop) as histograms over the
 *     seeds, compared by total-variation distance; the numeric ones (bpm,
 *     swing, complexity, repetition) by mean. Two genres that write the same
 *     odds in a different order differ seed by seed and pass here.
 *  3. THE NOTES. Each genre played through the real engine on a mock
 *     AudioContext, hand-ticked (fixtures/hand-ticker.mjs), and read back as
 *     statistics: the chord-root histogram (semitones above the key's tonic,
 *     i.e. the degree), onsets per track per bar, and the velocity
 *     distribution.
 *
 * `equivalent` = layers 2 and 3 within tolerance; `identical` = layer 1 clean.
 *
 *   import { compareGenres } from './fixtures/genre-equivalence.mjs';
 *   const r = await compareGenres(a, b, { seeds: 400, renderSeeds: 6, bars: 16 });
 *   r.identical, r.equivalent, r.reasons, r.compiled.diffs, r.draws, r.render
 *
 * Tolerances (`tolerance` option, each overridable):
 *   draws      0.05  total-variation distance per categorical draw
 *   drawMean   0.02  relative difference of a numeric draw's mean
 *   chords     0.08  total-variation distance of the chord-root histogram
 *   velocity   0.08  total-variation distance of the velocity histogram (10 bins)
 *   onsets     0.15  relative difference of a track's onsets per bar (floor 0.25 absolute)
 */

import { compileGenre } from '../../src/scripts/genre-compiler.js';
import { installHandTicker } from './hand-ticker.mjs';

export const DEFAULT_TOLERANCE = Object.freeze({
  draws: 0.05,
  drawMean: 0.02,
  chords: 0.08,
  velocity: 0.08,
  onsets: 0.15,
});

export function mulberry(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const isObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

/** A compiled params object with what cannot change the sound taken out. */
export function soundingParams(params) {
  const out = structuredClone(params);
  delete out.genre;
  if (isObject(out.patches)) {
    for (const [track, voices] of Object.entries(out.patches)) {
      const spec = out.tracks?.[track];
      const sounding = new Set();
      if (spec && spec.state !== 'off') {
        if (spec.voice) sounding.add(spec.voice);
        for (const entry of spec.voiceRule?.pool ?? []) if (entry?.id) sounding.add(entry.id);
      }
      for (const voice of Object.keys(voices ?? {})) if (!sounding.has(voice)) delete voices[voice];
      if (!Object.keys(voices ?? {}).length) delete out.patches[track];
    }
  }
  return out;
}

function diffPaths(a, b, path, into) {
  if (JSON.stringify(a) === JSON.stringify(b)) return;
  if (isObject(a) && isObject(b)) {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) diffPaths(a[k], b[k], path ? `${path}.${k}` : k, into);
    return;
  }
  into.set(path, (into.get(path) ?? 0) + 1);
}

/** Total-variation distance between two count maps. */
export function tvd(a, b) {
  const sum = (m) => [...m.values()].reduce((x, y) => x + y, 0) || 1;
  const ta = sum(a);
  const tb = sum(b);
  let d = 0;
  for (const k of new Set([...a.keys(), ...b.keys()])) d += Math.abs((a.get(k) ?? 0) / ta - (b.get(k) ?? 0) / tb);
  return Math.round((d / 2) * 1000) / 1000;
}

const bump = (m, k) => m.set(k, (m.get(k) ?? 0) + 1);
const relDiff = (a, b) => (a === b ? 0 : Math.abs(a - b) / Math.max(Math.abs(a), Math.abs(b), 1e-9));

const CATEGORICAL = {
  timeSignature: (p) => p.timeSignature,
  mode: (p) => p.mode,
  structure: (p) => p.structure,
  'harmony.rhythm': (p) => String(p.harmony?.rhythm),
  'harmony.seed': (p) => JSON.stringify(p.harmony?.seed ?? []),
};
const NUMERIC = ['bpm', 'swing', 'complexity', 'repetition'];

/** Layers 1 and 2: compile both over `seeds` seeds. */
export function compareCompiled(a, b, { seeds = 400, tolerance = {} } = {}) {
  const tol = { ...DEFAULT_TOLERANCE, ...tolerance };
  const diffs = new Map();
  const hist = Object.fromEntries(Object.keys(CATEGORICAL).map((k) => [k, [new Map(), new Map()]]));
  const sums = Object.fromEntries(NUMERIC.map((k) => [k, [0, 0]]));
  for (let s = 1; s <= seeds; s++) {
    const pa = soundingParams(compileGenre(a, { rng: mulberry(s) }));
    const pb = soundingParams(compileGenre(b, { rng: mulberry(s) }));
    diffPaths(pa, pb, '', diffs);
    for (const [k, read] of Object.entries(CATEGORICAL)) {
      bump(hist[k][0], read(pa));
      bump(hist[k][1], read(pb));
    }
    for (const k of NUMERIC) {
      sums[k][0] += Number(pa[k]) || 0;
      sums[k][1] += Number(pb[k]) || 0;
    }
  }
  const draws = {};
  for (const [k, [ha, hb]] of Object.entries(hist)) {
    const d = tvd(ha, hb);
    draws[k] = { tvd: d, pass: d <= tol.draws };
  }
  for (const [k, [sa, sb]] of Object.entries(sums)) {
    const ma = sa / seeds;
    const mb = sb / seeds;
    const d = relDiff(ma, mb);
    draws[k] = { a: Math.round(ma * 1000) / 1000, b: Math.round(mb * 1000) / 1000, rel: Math.round(d * 1000) / 1000, pass: d <= tol.drawMean };
  }
  return {
    compiled: {
      seeds,
      identical: diffs.size === 0,
      diffs: [...diffs].sort((x, y) => y[1] - x[1]).map(([path, count]) => ({ path, count })),
    },
    draws,
  };
}

// -- layer 3: the notes --------------------------------------------------------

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
    gain: makeParam(1), frequency: makeParam(440), detune: makeParam(0), Q: makeParam(1),
    pan: makeParam(0), delayTime: makeParam(0.25), playbackRate: makeParam(1), offset: makeParam(1),
    threshold: makeParam(-24), knee: makeParam(30), ratio: makeParam(12), attack: makeParam(0.003),
    release: makeParam(0.25),
    type: 'sine', normalize: true, loop: false, buffer: null, curve: null, oversample: 'none',
    fftSize: 2048, smoothingTimeConstant: 0.8,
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

let engineModule = null;
let handTicker = null;

async function engineReady() {
  if (!engineModule) {
    if (!globalThis.document) globalThis.document = { hidden: true, addEventListener() {} };
    handTicker = installHandTicker();
    engineModule = await import('../../src/scripts/ambient-engine.js');
  }
  return engineModule;
}

const PITCH = { C: 0, 'C#': 1, D: 2, 'D#': 3, E: 4, F: 5, 'F#': 6, G: 7, 'G#': 8, A: 9, 'A#': 10, B: 11 };
const pc = (m) => ((Math.round(m) % 12) + 12) % 12;

/**
 * Play one genre for `bars` bars per seed, `renderSeeds` seeds, and read the
 * notes back. Same seed = same compile = same engine rng, so a genre against
 * itself renders the same statistics exactly.
 */
export async function renderStats(genre, { renderSeeds = 6, bars = 16, step = 0.25 } = {}) {
  const { createEngine } = await engineReady();
  const savedContext = globalThis.AudioContext;
  globalThis.AudioContext = MockAudioContext;
  const chordRoots = new Map();
  const velocity = new Map();
  const onsets = new Map();
  let totalBars = 0;
  try {
    for (let s = 1; s <= renderSeeds; s++) {
      const params = compileGenre(genre, { rng: mulberry(s) });
      const tonic = PITCH[params.root] ?? 0;
      const engine = createEngine(params, { rng: mulberry(s * 7919) });
      let barCount = 0;
      engine.on('bar', () => { barCount += 1; });
      engine.on('chord', (c) => {
        const root = PITCH[/^[A-G]#?/.exec(c.name)?.[0]];
        if (root !== undefined) bump(chordRoots, pc(root - tonic));
      });
      engine.on('note', (n) => {
        bump(onsets, n.track);
        if (Number.isFinite(n.velocity)) bump(velocity, Math.min(9, Math.floor(n.velocity * 10)));
      });
      await engine.start();
      if (!(handTicker.size > 0)) throw new Error('genre-equivalence: the engine is not on the hand ticker');
      // Count whole bars: stop once `bars` have begun past the first.
      let guard = 0;
      while (barCount <= bars && guard < 20000) {
        for (const ctx of liveContexts) ctx.currentTime += step;
        await handTicker.tick();
        guard += 1;
      }
      engine.stop();
      liveContexts.length = 0;
      totalBars += bars;
    }
  } finally {
    globalThis.AudioContext = savedContext;
  }
  const perBar = Object.fromEntries([...onsets].sort().map(([t, n]) => [t, Math.round((n / totalBars) * 1000) / 1000]));
  return { chordRoots, velocity, onsetsPerBar: perBar, bars: totalBars };
}

/**
 * Play `params` for `bars` bars on the same mock clock and hand back what was
 * published: `{ bars, chords, notes, engine }`, each event with its time.
 * `during(engine)` runs once, before the first bar; `at(engine, now)` before
 * every step of the clock.
 */
export async function recordPiece(params, { seed = 1, bars = 8, step = 0.05, during = null, at = null } = {}) {
  const { createEngine } = await engineReady();
  const savedContext = globalThis.AudioContext;
  globalThis.AudioContext = MockAudioContext;
  const out = { bars: [], chords: [], notes: [] };
  try {
    const engine = createEngine(params, { rng: mulberry(seed) });
    for (const [type, list] of [['bar', out.bars], ['chord', out.chords], ['note', out.notes]]) {
      engine.on(type, (event) => list.push(event));
    }
    await engine.start();
    if (during) await during(engine);
    for (let guard = 0; out.bars.length <= bars && guard < 200000; guard += 1) {
      if (at) at(engine, liveContexts[0].currentTime);
      for (const ctx of liveContexts) ctx.currentTime += step;
      await handTicker.tick();
    }
    out.engine = engine;
    engine.stop();
  } finally {
    liveContexts.length = 0;
    globalThis.AudioContext = savedContext;
  }
  return out;
}

/** Layer 3 for two genres. */
export async function compareRendered(a, b, { renderSeeds = 6, bars = 16, tolerance = {} } = {}) {
  const tol = { ...DEFAULT_TOLERANCE, ...tolerance };
  const ra = await renderStats(a, { renderSeeds, bars });
  const rb = await renderStats(b, { renderSeeds, bars });
  const chords = tvd(ra.chordRoots, rb.chordRoots);
  const vel = tvd(ra.velocity, rb.velocity);
  const onsets = {};
  for (const track of new Set([...Object.keys(ra.onsetsPerBar), ...Object.keys(rb.onsetsPerBar)])) {
    const x = ra.onsetsPerBar[track] ?? 0;
    const y = rb.onsetsPerBar[track] ?? 0;
    onsets[track] = { a: x, b: y, pass: Math.abs(x - y) <= Math.max(0.25, tol.onsets * Math.max(x, y)) };
  }
  return {
    chordRoots: { tvd: chords, pass: chords <= tol.chords, a: Object.fromEntries(ra.chordRoots), b: Object.fromEntries(rb.chordRoots) },
    velocity: { tvd: vel, pass: vel <= tol.velocity },
    onsets,
    identical: chords === 0 && vel === 0 && Object.values(onsets).every((o) => o.a === o.b),
  };
}

/**
 * The whole comparison. `render: false` skips layer 3 (it plays the engine and
 * costs seconds, not milliseconds).
 */
export async function compareGenres(a, b, { seeds = 400, renderSeeds = 6, bars = 16, render = true, tolerance = {} } = {}) {
  const { compiled, draws } = compareCompiled(a, b, { seeds, tolerance });
  const rendered = render ? await compareRendered(a, b, { renderSeeds, bars, tolerance }) : null;
  const reasons = [];
  for (const [k, v] of Object.entries(draws)) if (!v.pass) reasons.push(`draw ${k} ${v.tvd !== undefined ? `tvd ${v.tvd}` : `mean ${v.a} vs ${v.b}`}`);
  if (rendered) {
    if (!rendered.chordRoots.pass) reasons.push(`chord roots tvd ${rendered.chordRoots.tvd}`);
    if (!rendered.velocity.pass) reasons.push(`velocity tvd ${rendered.velocity.tvd}`);
    for (const [t, o] of Object.entries(rendered.onsets)) if (!o.pass) reasons.push(`${t} onsets/bar ${o.a} vs ${o.b}`);
  }
  return {
    identical: compiled.identical,
    equivalent: reasons.length === 0,
    reasons,
    compiled,
    draws,
    render: rendered,
  };
}
