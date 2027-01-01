/**
 * Polish — the master's Glue and Tone — run with:
 *
 *   node tests/polish-smoke.mjs
 *
 * TODO.md "Default-sound improvements that are actually cheap": master-bus
 * compression, tape/console saturation and a tilt EQ, off by default. The
 * saturation is the master Drive (tests/saturation-smoke.mjs holds it); this
 * suite holds the other two — `params.polish.glue` and `params.polish.tone`.
 * See ambient-engine.js § Polish and docs/engine-v2-contract.md § Polish.
 * What they DO to a signal is measured from real renders by
 * tests/polish-render.mjs; this is the graph, the ramps and the data:
 *
 *  1. SPARSE. Absent, or 0, builds no node: the whole recorded graph is
 *     identical to an engine that has never heard of polish, and every
 *     automation event on every node of the mix graph is identical too.
 *  2. Glue > 0 puts a DynamicsCompressor and its trim BESIDE makeup → fader;
 *     Tone ≠ 0 puts a low and a high shelf at the pivot BESIDE the safety
 *     compressor → makeup. The original wires are never cut, and the two
 *     compose in series (Tone feeds the node Glue hangs off).
 *  3. The settings are the documented laws, recomputed here.
 *  4. Every move is a setTargetAtTime glide: crossfaded in from silence, no
 *     step, no disconnect.
 *  5. The sanitiser clamps, keeps polish sparse, refuses a span, and a
 *     recipe names polish only when it is set and round-trips it as text.
 */
import assert from 'node:assert/strict';
import { installHandTicker } from './fixtures/hand-ticker.mjs';

// --------------------------------------------------------------------------
// A graph-recording AudioContext mock (tests/saturation-smoke.mjs's).
// --------------------------------------------------------------------------

function makeParam(owner, name, initial) {
  let value = initial;
  const param = {
    owner,
    name,
    events: [],
    get value() { return value; },
    set value(v) { value = v; param.events.push({ type: 'value', v }); },
    setValueAtTime(v, t) { value = v; param.events.push({ type: 'setValueAtTime', v, t }); return param; },
    linearRampToValueAtTime(v, t) { value = v; param.events.push({ type: 'linearRamp', v, t }); return param; },
    exponentialRampToValueAtTime(v, t) { value = v; param.events.push({ type: 'expRamp', v, t }); return param; },
    setTargetAtTime(v, t, c) { value = v; param.events.push({ type: 'setTargetAtTime', v, t, c }); return param; },
    setValueCurveAtTime() { param.events.push({ type: 'curve' }); return param; },
    cancelScheduledValues(t) { param.events.push({ type: 'cancel', t }); return param; },
    cancelAndHoldAtTime(t) { param.events.push({ type: 'cancelAndHold', t }); return param; },
  };
  return param;
}

let nextId = 0;
function makeNode(ctx, kind) {
  const node = {
    id: nextId++,
    kind,
    ctx,
    connections: [],
    disconnects: [],
    type: kind === 'biquad' ? 'lowpass' : 'sine',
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
    getFloatFrequencyData(array) { array.fill(-100); },
    setPeriodicWave() {},
    connect(target) { this.connections.push(target); return target; },
    disconnect(target) {
      this.disconnects.push(target ?? null);
      if (target) this.connections = this.connections.filter((n) => n !== target);
      else this.connections = [];
    },
    start(t = 0) { this.startedAt = t; },
    stop() {},
  };
  for (const [name, initial] of [
    ['gain', 1], ['frequency', 440], ['detune', 0], ['Q', 1], ['pan', 0], ['delayTime', 0.25],
    ['playbackRate', 1], ['offset', 1], ['threshold', -24], ['knee', 30], ['ratio', 12],
    ['attack', 0.003], ['release', 0.25],
  ]) node[name] = makeParam(node, name, initial);
  return node;
}

const liveContexts = [];
class MockAudioContext {
  constructor() {
    this.currentTime = 0;
    this.sampleRate = 48000;
    this.state = 'running';
    this.nodes = [];
    this.destination = this.track(makeNode(this, 'destination'));
    liveContexts.push(this);
  }

  track(node) { this.nodes.push(node); return node; }
  createGain() { return this.track(makeNode(this, 'gain')); }
  createOscillator() { return this.track(makeNode(this, 'oscillator')); }
  createBiquadFilter() { return this.track(makeNode(this, 'biquad')); }
  createStereoPanner() { return this.track(makeNode(this, 'panner')); }
  createPanner() { return this.track(makeNode(this, 'panner3d')); }
  createConvolver() { return this.track(makeNode(this, 'convolver')); }
  createDelay() { return this.track(makeNode(this, 'delay')); }
  createDynamicsCompressor() { return this.track(makeNode(this, 'compressor')); }
  createAnalyser() { return this.track(makeNode(this, 'analyser')); }
  createBufferSource() { return this.track(makeNode(this, 'buffersource')); }
  createConstantSource() { return this.track(makeNode(this, 'constantsource')); }
  createWaveShaper() { return this.track(makeNode(this, 'waveshaper')); }
  createChannelMerger() { return this.track(makeNode(this, 'merger')); }
  createChannelSplitter() { return this.track(makeNode(this, 'splitter')); }
  createPeriodicWave() { return { kind: 'periodicwave' }; }
  createBuffer(channels, length, sampleRate) {
    const data = Array.from({ length: channels }, () => new Float32Array(length));
    return { numberOfChannels: channels, length, sampleRate, getChannelData: (i) => data[i] };
  }

  resume() { this.state = 'running'; return Promise.resolve(); }
  suspend() { this.state = 'suspended'; return Promise.resolve(); }
  close() { this.state = 'closed'; return Promise.resolve(); }
}

globalThis.AudioContext = MockAudioContext;

const handTicker = installHandTicker(); // every start() below runs on it, not on real timers
const engineModule = await import('../src/scripts/ambient-engine.js');
const { createEngine, sanitiseParams } = engineModule;
const { recipeFromParams, recipeToText, recipeFromText } = await import('../src/scripts/recipe.js');

const seededRng = (seed) => () => ((seed = (seed * 48271) % 2147483647) / 2147483647);

/**
 * Move the mock clock, one scheduler pass per step (tests/fixtures/
 * hand-ticker.mjs) — so two runs schedule the same notes in the same order,
 * which is what lets the whole graph be compared.
 */
async function advance(seconds, step = 0.1) {
  for (let t = 0; t < seconds; t += step) {
    for (const ctx of liveContexts) ctx.currentTime += step;
    await handTicker.tick();
  }
}

const BASE = {
  bpm: 120, structure: 'drone', timeSignature: '4/4', complexity: 0.6, mode: 'dorian', root: 'D',
  tracks: {
    pad: { state: 'on' }, bass: { state: 'on' }, melody: { state: 'on' },
    arp: { state: 'off' }, texture: { state: 'off' }, percussion: { state: 'off' },
  },
};

/** Build, start and run an engine for a few seconds; returns it and its mock context. */
async function run(extra = {}, seconds = 4) {
  const before = liveContexts.length;
  const tracks = Object.fromEntries(Object.entries(BASE.tracks)
    .map(([name, track]) => [name, { ...track, ...((extra.tracks || {})[name] || {}) }]));
  const engine = createEngine({ ...BASE, ...extra, tracks }, { rng: seededRng(4242) });
  await engine.start();
  const ctx = liveContexts[before];
  assert.ok(ctx, 'the engine never built an AudioContext');
  await advance(seconds);
  return { engine, ctx };
}

/** The mix graph alone — buildGraph and the track chains, every node made before the first voice. */
function mixSignature(ctx) {
  const firstVoice = ctx.nodes.findIndex((n) => n.kind === 'oscillator' || n.kind === 'buffersource');
  const index = new Map(ctx.nodes.map((n, i) => [n, i]));
  return ctx.nodes.slice(0, firstVoice).map((n, i) => `${i}:${n.kind}->[${n.connections.map((c) => index.get(c) ?? '?').join(',')}]`).join(' ');
}

/** The whole graph as a string: node kinds in creation order and every edge by creation index. */
function signature(ctx) {
  const index = new Map(ctx.nodes.map((n, i) => [n, i]));
  return ctx.nodes.map((n, i) => `${i}:${n.kind}->[${n.connections.map((c) => index.get(c) ?? '?').join(',')}]`).join(' ');
}


/**
 * Every automation event on every node buildGraph makes — the bus and the six
 * track chains, which end on the chains' analysers (two bus analysers plus
 * one per track) — in creation order. Voices are left out: their release
 * times follow the wall clock the mock scheduler runs on.
 */
function mixEvents(ctx) {
  let seen = 0;
  const want = 2 + engineModule.TRACK_ORDER.length;
  const end = ctx.nodes.findIndex((n) => n.kind === 'analyser' && ++seen === want);
  assert.ok(end > 0, 'could not find the end of the mix graph');
  const firstVoice = end + 1;
  const names = ['gain', 'frequency', 'Q', 'threshold', 'knee', 'ratio', 'attack', 'release', 'delayTime'];
  return JSON.stringify(ctx.nodes.slice(0, firstVoice).map((n) => names.map((k) => (n[k] ? n[k].events : null))));
}

/** The graph's fixed nodes: the safety compressor (−18), the makeup (×16) and the fader it feeds. */
function busNodes(ctx) {
  const safety = ctx.nodes.find((n) => n.kind === 'compressor' && n.threshold.value === -18);
  assert.ok(safety, 'no safety compressor');
  const makeup = safety.connections.find((n) => n.kind === 'gain' && n.gain.value === 16);
  assert.ok(makeup, 'no makeup gain after the safety compressor');
  const output = makeup.connections.find((n) => n.kind === 'gain' && n.connections.some((c) => c.connections.some((d) => d.kind === 'compressor' && d.threshold.value === -6)));
  assert.ok(output, 'no fader between the makeup and the limiter');
  return { safety, makeup, output };
}

/** The crossfade a stage's tail feeds: wet → to, and from's cancel → to. */
function crossfade(ctx, from, head, tail) {
  const wet = tail.connections[0];
  const to = wet.connections[0];
  const cancel = from.connections.find((n) => n !== head && n !== to && n.kind === 'gain'
    && n.connections.length === 1 && n.connections[0] === to);
  return { wet, to, cancel };
}

function glueStage(ctx) {
  const glue = ctx.nodes.filter((n) => n.kind === 'compressor' && n.threshold.value !== -18 && n.threshold.value !== -6);
  if (glue.length === 0) return null;
  assert.equal(glue.length, 1, `${glue.length} glue compressors`);
  const [compressor] = glue;
  const from = ctx.nodes.find((n) => n.connections.includes(compressor));
  const trim = compressor.connections[0];
  return { from, compressor, trim, ...crossfade(ctx, from, compressor, trim) };
}

function toneStage(ctx) {
  const low = ctx.nodes.find((n) => n.kind === 'biquad' && n.type === 'lowshelf');
  if (!low) return null;
  const high = low.connections[0];
  const from = ctx.nodes.find((n) => n.connections.includes(low));
  return { from, low, high, ...crossfade(ctx, from, low, high) };
}

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

// --------------------------------------------------------------------------

test('absent and 0 build the identical graph, and automate it identically', async () => {
  // Events are read BEFORE stop: a stop's release lands wherever the wall
  // clock put it, which differs run to run whatever the params.
  const a = await run({}, 2.5);
  const eventsA = mixEvents(a.ctx);
  a.engine.stop();
  const b = await run({ polish: { glue: 0, tone: 0 } }, 2.5);
  const eventsB = mixEvents(b.ctx);
  b.engine.stop();
  for (const r of [a, b]) {
    assert.equal(glueStage(r.ctx), null, 'a glue compressor exists at 0');
    assert.equal(toneStage(r.ctx), null, 'a tone shelf exists at 0');
  }
  assert.ok(a.ctx.nodes.filter((n) => n.kind === 'oscillator').length > 10, 'the run played almost nothing');
  assert.equal(signature(b.ctx), signature(a.ctx), 'polish 0 changed the node graph');
  {
    const ea = JSON.parse(eventsA);
    const eb = JSON.parse(eventsB);
    const at = ea.findIndex((row, i) => JSON.stringify(row) !== JSON.stringify(eb[i]));
    assert.equal(at, -1, `polish 0 changed an automation event on mix node ${at}: ${JSON.stringify(ea[at])} vs ${JSON.stringify(eb[at])}`);
  }
  const c = await run({}, 1);
  const count = c.ctx.nodes.length;
  const mix = mixSignature(c.ctx);
  c.engine.setParams({ polish: { glue: 0, tone: 0 } });
  c.engine.setParams({ polish: null });
  assert.equal(c.ctx.nodes.length, count, 'a polish-0 edit made nodes');
  assert.equal(mixSignature(c.ctx), mix, 'a polish-0 edit rewired the mix graph');
  c.engine.stop();
  assert.ok(!('polish' in b.engine.getParams()), 'a polish of zeros was stored');
});

test('glue > 0: a compressor and its trim beside makeup → fader, on the documented law', async () => {
  const { engine, ctx } = await run({ polish: { glue: 0.6 } });
  const st = glueStage(ctx);
  assert.ok(st, 'glue 0.6 built no compressor');
  const { makeup, output } = busNodes(ctx);
  assert.equal(st.from, makeup, 'the glue stage does not hang off the makeup');
  assert.equal(st.to, output, 'the glue stage does not feed the fader');
  assert.ok(makeup.connections.includes(output), 'the original makeup → fader wire is gone');
  assert.ok(st.cancel, 'no cancel branch');
  // The law, written out here: threshold −10 → −28 dB, ratio 1 → 4, knee 12.
  assert.ok(Math.abs(st.compressor.threshold.value - (-10 - 18 * 0.6)) < 1e-9, `threshold ${st.compressor.threshold.value}`);
  assert.ok(Math.abs(st.compressor.ratio.value - (1 + 3 * 0.6)) < 1e-9, `ratio ${st.compressor.ratio.value}`);
  assert.equal(st.compressor.knee.value, 12);
  assert.equal(st.compressor.attack.value, 0.02);
  assert.equal(st.compressor.release.value, 0.25);
  const law = engineModule.glueLaw(0.6);
  assert.ok(Math.abs(st.trim.gain.value - 10 ** (-engineModule.compressorMakeupDb(law.threshold, 12, law.ratio) / 20)) < 1e-12,
    'the trim is not the inverse of the compressor\'s own makeup');
  assert.ok(st.trim.gain.value < 1, 'the trim does not take the makeup out');
  assert.deepEqual(engine.getParams().polish, { glue: 0.6 });
  engine.stop();
});

test('the makeup the trim cancels is the spec\'s: 0 at ratio 1, about 10 dB at −28 dB / 4:1', () => {
  const { compressorMakeupDb } = engineModule;
  // Measured on node-web-audio-api for a sine far below threshold
  // (2026-10-23): −12/1.5 → +1.2 dB, −20/2.5 → +5.0 dB, −28/4 → +9.9 dB.
  assert.ok(Math.abs(compressorMakeupDb(-12, 12, 1.5) - 1.2) < 0.2);
  assert.ok(Math.abs(compressorMakeupDb(-20, 12, 2.5) - 5.0) < 0.2);
  assert.ok(Math.abs(compressorMakeupDb(-28, 12, 4) - 9.9) < 0.2);
  assert.ok(Math.abs(compressorMakeupDb(-10, 12, 1)) < 0.2);
});

test('tone ≠ 0: a low and a high shelf at the pivot beside compressor → makeup, gains ±6 dB × tone', async () => {
  const { engine, ctx } = await run({ polish: { tone: -0.5 } });
  const st = toneStage(ctx);
  assert.ok(st, 'tone −0.5 built no shelf');
  const { safety, makeup } = busNodes(ctx);
  assert.equal(st.from, safety, 'the tone stage does not hang off the safety compressor');
  assert.equal(st.to, makeup, 'the tone stage does not feed the makeup');
  assert.ok(safety.connections.includes(makeup), 'the original compressor → makeup wire is gone');
  assert.equal(st.high.type, 'highshelf');
  assert.equal(st.low.frequency.value, 800);
  assert.equal(st.high.frequency.value, 800);
  assert.equal(st.low.gain.value, 3);
  assert.equal(st.high.gain.value, -3);
  assert.ok(st.cancel, 'no cancel branch');
  assert.equal(glueStage(ctx), null, 'tone alone built a glue compressor');
  engine.stop();
});

test('glue and tone together compose in series: tone feeds the node glue hangs off', async () => {
  const { engine, ctx } = await run({ polish: { glue: 1, tone: 1 } });
  const glue = glueStage(ctx);
  const tone = toneStage(ctx);
  assert.equal(tone.to, glue.from, 'tone and glue sit in parallel, not in series');
  engine.stop();
});

test('every polish move is a glide: crossfaded in from silence, no step, no disconnect', async () => {
  const { engine, ctx } = await run({}, 2);
  engine.setParams({ polish: { glue: 0.5, tone: 0.7 } });
  const glue = glueStage(ctx);
  const tone = toneStage(ctx);
  assert.ok(glue && tone, 'turning polish up on a running engine did not build both stages');
  await advance(1);
  engine.setParams({ polish: { glue: 1, tone: -1 } });
  await advance(1);
  engine.setParams({ polish: { glue: 0 } });
  await advance(1);
  engine.setParams({ polish: null });
  await advance(1);
  engine.stop();
  for (const [name, st, inner] of [
    ['glue', glue, [glue.compressor.threshold, glue.compressor.ratio, glue.trim.gain]],
    ['tone', tone, [tone.low.gain, tone.high.gain]],
  ]) {
    for (const key of ['wet', 'cancel']) {
      const ev = st[key].gain.events;
      assert.deepEqual(ev[0], { type: 'value', v: 0 }, `${name} ${key} was not born at 0`);
      for (const e of ev.slice(1)) assert.equal(e.type, 'setTargetAtTime', `${name} ${key} moved by ${e.type}`);
      assert.ok(ev.length >= 3, `${name} ${key} was never ramped in and back out`);
      assert.equal(ev.at(-1).v, 0, `${name} ${key} did not glide back to 0`);
    }
    const wetT = st.wet.gain.events.slice(1);
    const canT = st.cancel.gain.events.slice(1);
    assert.equal(wetT.length, canT.length);
    for (let i = 0; i < wetT.length; i++) {
      assert.equal(canT[i].v + wetT[i].v, 0, `${name}: cancel is not the negative of wet`);
      assert.equal(canT[i].t, wetT[i].t);
    }
    for (const param of inner) {
      assert.equal(param.events[0].type, 'value', `${name} ${param.name}: first write is not the silent creation write`);
      for (const e of param.events.slice(1)) assert.equal(e.type, 'setTargetAtTime', `${name} ${param.name} moved by ${e.type}`);
      assert.ok(param.events.length >= 2, `${name} ${param.name} never moved with its dial`);
    }
    for (const node of Object.values(st)) {
      if (node && node.disconnects) assert.equal(node.disconnects.length, 0, `${name}: ${node.kind} was disconnected while it could sound`);
    }
  }
  // The moves are the laws: tone −1 is +6 dB low, −6 dB high.
  assert.equal(tone.low.gain.events.at(-1).v, 6);
  assert.equal(tone.high.gain.events.at(-1).v, -6);
  assert.equal(glue.compressor.threshold.events.at(-1).v, -28);
});

test('the sanitiser clamps, keeps polish sparse, merges by field and refuses a span', () => {
  const on = sanitiseParams({ polish: { glue: 0.4, tone: -0.25 } });
  assert.deepEqual(on.polish, { glue: 0.4, tone: -0.25 });
  assert.deepEqual(sanitiseParams({ polish: { glue: 7, tone: -9 } }).polish, { glue: 1, tone: -1 });
  assert.ok(!('polish' in sanitiseParams({ polish: { glue: -3 } })), 'a negative glue is stored');
  assert.ok(!('polish' in sanitiseParams({})), 'a default params object carries polish');
  assert.deepEqual(sanitiseParams({ polish: { tone: 0 } }, on).polish, { glue: 0.4 }, 'an explicit tone 0 did not clear it alone');
  assert.deepEqual(sanitiseParams({ polish: { glue: null } }, on).polish, { tone: -0.25 }, 'null glue did not clear it alone');
  assert.ok(!('polish' in sanitiseParams({ polish: null }, on)), 'null does not clear polish');
  assert.deepEqual(sanitiseParams({ polish: { glue: 'loud' } }, on).polish, on.polish, 'junk did not keep the stored value');
  assert.deepEqual(sanitiseParams({ polish: { glue: { min: 0.2, max: 0.6 }, tone: { min: -1, max: 1 } } }, on).polish, on.polish,
    'a span replaced a stored polish field');
  assert.deepEqual(sanitiseParams({}, on).polish, on.polish, 'an unrelated edit dropped polish');
  assert.deepEqual(sanitiseParams({ polish: { tone: 0.5 } }, on).polish, { glue: 0.4, tone: 0.5 }, 'a tone edit dropped the glue');
});

test('a recipe names polish when it is set and never when it is not, and the text round-trips', () => {
  const plain = recipeFromParams(sanitiseParams({}));
  assert.ok(!('polish' in plain), 'a recipe names an unset polish');
  const set = recipeFromParams(sanitiseParams({ polish: { glue: 0.35, tone: -0.6 } }));
  assert.deepEqual(set.polish, { glue: 0.35, tone: -0.6 });
  const text = recipeToText(set);
  assert.match(text, /^Master glue: 0\.35$/m);
  assert.match(text, /^Master tone: -0\.6$/m);
  assert.deepEqual(recipeFromText(text), set, 'the recipe text does not round-trip polish');
  // And the recipe, handed back to the sanitiser, is the same polish.
  assert.deepEqual(sanitiseParams(recipeFromText(text)).polish, { glue: 0.35, tone: -0.6 });
});

test('the registry rows: polish.glue 0..1, polish.tone −1..1, master scope, not rangeable', () => {
  const { PARAM_REGISTRY, isRangeable } = engineModule;
  assert.deepEqual([...PARAM_REGISTRY['polish.glue'].domain], [0, 1]);
  assert.deepEqual([...PARAM_REGISTRY['polish.tone'].domain], [-1, 1]);
  for (const path of ['polish.glue', 'polish.tone']) {
    assert.equal(PARAM_REGISTRY[path].scope, 'master');
    assert.equal(isRangeable(path), false);
  }
});

// --------------------------------------------------------------------------

let failed = 0;
for (const [name, fn] of tests) {
  try {
    await fn();
    console.log(`ok   ${name}`);
  } catch (error) {
    failed++;
    console.log(`FAIL ${name}\n     ${error.message}`);
  }
}
console.log(`\n${tests.length - failed}/${tests.length} polish tests passed`);
process.exit(failed ? 1 : 0);
