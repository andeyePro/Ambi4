/**
 * Playing, swing, tempo and entry, on the notes the engine schedules. Run with:
 *   node tests/feel-smoke.mjs
 *
 *  1. a take played with the swing reads back as it was played: its notes snap
 *     to where the steps SOUND and keep the length they were held;
 *  2. a triplet grid (the arp's 1/8 triplet, a drawn triplet lane) is even at
 *     any Swing;
 *  3. a slowdown inside a bar does not end a held note before the next comes;
 *  4. steps written on the arp keep their place in the bar when Auto picks
 *     another Rate;
 *  5. a track's Enters (tracks.*.entersAt) says the bar it may first sound in,
 *     and the beat-led genres bring their kit in with it.
 *
 * All five red on ea7805e (27.0 beta 4). The scheduler is ticked by hand.
 */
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

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const { compileGenre } = await import('../src/scripts/genre-compiler.js');
const QUIET = { timing: 0, pan: 0, dynamics: 0, octaveWander: 0, voiceWander: 0, macroPatch: [] };
const OFF = { state: 'off' };
const SILENT = { pad: OFF, bass: OFF, melody: OFF, arp: OFF, texture: OFF, percussion: OFF };
const uniqueBars = (bars) => [...new Map(bars.map((b) => [b.time, b])).values()].sort((a, b) => a.time - b.time);
const lane = (count, on) => Array.from({ length: count }, (_, i) => ({ on: i in on, prob: 1, vmin: 0.7, vmax: 0.7, ...(on[i] || {}) }));
const manual = (steps) => [{ mode: 'manual', hand: true, steps }];
/** Onsets (in beats from their barline) of the second full bar of `track`. */
function secondBar(r, track, bpm) {
  const [, a, b] = uniqueBars(r.bars);
  return r.notes.filter((n) => n.track === track && n.time >= a.time - 1e-6 && n.time < b.time - 1e-6)
    .map((n) => ({ beat: (n.time - a.time) * bpm / 60, held: n.duration * bpm / 60 })).sort((x, y) => x.beat - y.beat);
}
const near = (got, want, within = 1e-3) => got.length === want.length && got.every((x, i) => Math.abs(x - want[i]) <= within);
const say = (xs) => xs.map((x) => x.toFixed(3)).join(' ');
const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('a take played with the swing reads back as it was played', async () => {
  const { swungSlots, createEngine } = engineModule;
  const bad = [];
  for (const [metre, swing, stepBeats] of [['4/4', 1, 0.5], ['4/4', 0.6, 0.25], ['4/4', 1, 0.25], ['6/8', 1, 0.5], ['4/4', 1, 1 / 3], ['4/4', 0, 0.25]]) {
    const n = Math.round((metre === '6/8' ? 3 : 4) / stepBeats);
    const edges = swungSlots(metre, stepBeats, n, swing);
    // Every second and third step, held 80 % of its own box, a hair early or late.
    const played = edges.slice(0, n).flatMap((at, i) => (i % 3 === 2 ? [] : [{ at, held: (edges[i + 1] - at) * 0.8 }]));
    const params = { bpm: 100, timeSignature: metre, swing, structure: 'drone', complexity: 0.5,
      tracks: { ...SILENT, texture: OFF, bass: { state: 'on', ...QUIET, stepBeats, sequencers: manual(lane(20, {})) } } };
    const engine = createEngine(params, { rng: seededRng(1) });
    engine.setLastTake({ track: 'bass', beats: played.map(({ at, held }, i) => {
      const start = at + 2 * edges[n] + (i % 2 ? 0.02 : -0.02);
      return { start, end: start + held, lane: null, velocity: 0.7, midi: null };
    }) });
    engine.requantiseCapture();
    const r = await run(engine.getParams(), { seconds: 9 });
    const got = secondBar(r, 'bass', 100);
    if (!near(got.map((x) => x.beat), played.map((x) => x.at))) bad.push(`${metre} swing ${swing} steps of ${stepBeats.toFixed(2)}: played ${say(played.map((x) => x.at))}, read back ${say(got.map((x) => x.beat))}`);
    else if (!near(got.map((x) => x.held), played.map((x) => x.held), 0.01)) bad.push(`${metre} swing ${swing} steps of ${stepBeats.toFixed(2)}: held ${say(played.map((x) => x.held))}, read back ${say(got.map((x) => x.held))}`);
  }
  assert.equal(bad.length, 0, bad.join('; '));
});

test('triplets are even at any Swing: the arp, a drawn line and the grid the page draws', async () => {
  const third = 1 / 3;
  const every = Array.from({ length: 12 }, (_, i) => i * third);
  const all = Object.fromEntries(every.map((_, i) => [i, {}]));
  const tracks = { ...SILENT, arp: { state: 'on', mono: false, ...QUIET, sequencers: manual(lane(20, all)) },
    bass: { state: 'on', ...QUIET, stepBeats: third, sequencers: manual(lane(15, all)) } };
  const r = await run({ bpm: 100, swing: 1, structure: 'drone', complexity: 0.5, arp: { mode: 'manual', rate: '1/8T', gate: 0.5 }, tracks }, { seconds: 9 });
  for (const track of ['arp', 'bass']) {
    const got = secondBar(r, track, 100);
    assert.ok(near(got.map((x) => x.beat), every), `${track}: triplets at ${say(got.map((x) => x.beat))}`);
    assert.ok(Math.max(...got.map((x) => x.held)) - Math.min(...got.map((x) => x.held)) < 1e-3, `${track}: triplets of unequal length`);
  }
  assert.ok(near(engineModule.swungSlots('4/4', third, 12, 1), [...every, 4]));
  // An eighth beside them still swings.
  const eighths = await run({ bpm: 100, swing: 1, structure: 'drone', complexity: 0.5, arp: { mode: 'manual', rate: '1/8', gate: 0.5 },
    tracks: { ...tracks, bass: OFF, arp: { ...tracks.arp, sequencers: manual(lane(20, { 0: {}, 1: {} })) } } }, { seconds: 9 });
  assert.ok(near(secondBar(eighths, 'arp', 100).map((x) => x.beat), [0, 0.75]));
});

test('a slowdown inside a bar does not break a slur: the held note lasts until the next comes', async () => {
  const bad = [];
  for (const [bpm, slow] of [[120, 40], [180, 60], [120, 100]]) {
    // One note held two and a half beats, tied, then the next.
    const steps = lane(10, { 0: { tie: true }, 5: {} });
    for (let i = 1; i < 4; i++) steps[i].tie = true;
    const engine = engineModule.createEngine({ bpm, swing: 0, structure: 'drone', complexity: 0.5, tempoLanding: 'beat',
      tracks: { ...SILENT, bass: { state: 'on', mono: true, voice: 'sawbass', ...QUIET, stepBeats: 0.5, sequencers: manual(steps) } } }, { rng: seededRng(1) });
    const notes = []; const bars = [];
    engine.on('note', (e) => notes.push(e)); engine.on('bar', (e) => bars.push(e));
    await engine.start();
    await advance(5 * 60 / bpm, { step: 0.02 });
    const at = bars.at(-1).time;
    while (clock().currentTime < at + 0.05) await advance(0.02, { step: 0.02 });
    engine.setParams({ bpm: slow });
    await advance(12, { step: 0.02 });
    const [first, next] = notes.filter((n) => n.track === 'bass' && n.time >= at - 1e-6);
    // A take-over starts no new source at the join; a note that had ended is struck again.
    const born = clock().nodes.filter((n) => n.kind === 'oscillator' && Math.abs((n.startedAt ?? -1) - next.time) < 1e-3).length;
    const asked = next.time - first.time;
    if (!(asked > first.duration * 1.05)) bad.push(`${bpm} to ${slow}: the next note did not move`);
    if (born) bad.push(`${bpm} to ${slow}: the held note ended ${(asked - first.duration).toFixed(2)} s before the next, which was struck afresh`);
    engine.stop(); liveContexts.length = 0;
  }
  assert.equal(bad.length, 0, bad.join('; '));
});

test('steps written on the arp keep their place when Auto picks the Rate', async () => {
  const bad = [];
  for (const [complexity, rate] of [[0.2, '1/4'], [0.5, '1/8'], [0.95, '1/16']]) {
    const tracks = { ...SILENT, arp: { state: 'on', mono: false, ...QUIET, sequencers: manual(lane(20, { 0: { gate: 0.5 }, 4: {}, 6: {} })) } };
    const r = await run({ bpm: 100, swing: 0, structure: 'drone', complexity, arp: { mode: 'auto', rate: '1/8' }, tracks }, { seconds: 9 });
    const got = [...new Set(secondBar(r, 'arp', 100).map((x) => x.beat.toFixed(3)))].map(Number);
    if (!near(got, [0, 2, 3])) bad.push(`Auto at ${rate}: written on beats 0 2 3, played on ${say(got)}`);
  }
  assert.equal(bad.length, 0, bad.join('; '));
});

test('Enters says the bar a track may first sound in, and is stored, cleared and named', async () => {
  const { sanitiseParams, createEngine } = engineModule;
  const p = sanitiseParams({ tracks: { percussion: { entersAt: 2.4 }, melody: { entersAt: 99 } } });
  assert.equal(p.tracks.percussion.entersAt, 2);
  assert.equal(p.tracks.melody.entersAt, 16);
  assert.equal('entersAt' in p.tracks.bass, false, 'sparse');
  assert.equal(sanitiseParams({ tracks: { bass: { level: 0.3 } } }, p).tracks.percussion.entersAt, 2, 'absent keeps it');
  assert.equal('entersAt' in sanitiseParams({ tracks: { percussion: { entersAt: null } } }, p).tracks.percussion, false, 'null clears it');
  const kitOn = (extra) => ({ bpm: 100, structure: 'drone', complexity: 0.6, tracks: { ...SILENT, pad: { state: 'on' }, percussion: { state: 'on', ...extra } } });
  assert.equal(createEngine(kitOn({})).getRecipe().tracks.percussion.entersAt, 5, 'the recipe names the staged turn');
  for (const bar of [0, 2, 7, null]) {
    const r = await run(kitOn(bar === null ? {} : { entersAt: bar }), { seconds: 24 });
    const first = r.notes.find((n) => n.track === 'percussion').time;
    const at = uniqueBars(r.bars).findIndex((b, i, all) => first >= b.time - 0.03 && !(all[i + 1] && first >= all[i + 1].time - 0.03));
    // Left alone it is the staged turn; that bar's own pattern may be a rest.
    assert.ok(bar === null ? at >= 5 : at === bar, `Enters ${bar}: the kit came in at bar ${at}`);
    assert.equal(r.engine.entryBar('percussion'), bar ?? 5);
  }
});

test('the beat-led genres have their beat within eight seconds, by a field the Rules panel shows', async () => {
  const { PANEL_FIELDS } = await import('../src/scripts/genre-fields.js');
  assert.ok(PANEL_FIELDS.includes('essence.instrumentation.perTrack.*.entersAt'));
  for (const slug of ['lofi-beats', 'downtempo', 'deep-house', 'soul-groove', 'acid-jazz']) {
    const genre = JSON.parse(readFileSync(new URL(`../src/data/genres/${slug}.json`, import.meta.url), 'utf8'));
    for (const seed of [1, 2, 3]) {
      const params = compileGenre(genre, { rng: seededRng(seed) });
      assert.equal(params.tracks.percussion.entersAt, genre.essence.instrumentation.perTrack.percussion.entersAt, slug);
      const r = await run(params, { seed, seconds: 25 });
      const first = r.notes.find((n) => n.track === 'percussion')?.time - uniqueBars(r.bars)[0].time;
      assert.ok(first < 9, `${slug} seed ${seed}: the first beat came after ${first?.toFixed(1)} s`);
    }
  }
});

let failures = 0;
for (const [name, fn] of tests) {
  try {
    await fn();
    console.log(`ok   ${name}`);
  } catch (e) {
    failures += 1;
    console.log(`FAIL ${name}\n     ${String(e.message).split('\n')[0]}`);
  }
}
console.log(`\n${tests.length - failures}/${tests.length} passed`);
process.exit(failures ? 1 : 0);
