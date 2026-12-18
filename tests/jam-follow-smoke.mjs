/**
 * Jam follow — Follow my tempo and Follow my key, wired into the engine.
 *
 *   node tests/jam-follow-smoke.mjs
 *
 * engine.setJamTempo(on) / getJamTempo(): opt-in, off by default. With Jam on
 * and the follower on, the player's onsets move the band's tempo toward
 * theirs at barlines, through the Tempo dial's own path (setParams), at most
 * 3 % a bar, with the bar grid unbroken. Off, nothing moves. A hand on the
 * Tempo dial re-seeds it; stop forgets what it heard.
 *
 * engine.setJamKey(on) / getJamKey(): the same shape for the key. A line
 * clearly in another key moves the band's key once, at the next section
 * boundary (the next barline without sections), through setParams({ root,
 * mode }), so the old pad is released through its cancel fade.
 *
 * Ticked by hand (tests/fixtures/hand-ticker.mjs).
 */
import assert from 'node:assert/strict';
import { installHandTicker } from './fixtures/hand-ticker.mjs';

// Minimal AudioContext mock — the same thin shape voice-rule-smoke.mjs uses:
// enough surface for the engine's graph, no node-graph assertions here since
// this suite only reads 'bar' events.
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
      this.stoppedAt = t;
      // The clock when stop() was CALLED: a voice schedules its own end as it
      // starts the note; a cut is decided after the note began.
      this.stopCalledAt = this.context ? this.context.currentTime : null;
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
    node.context = this;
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

const handTicker = installHandTicker();
const engineModule = await import('../src/scripts/ambient-engine.js');

const seededRng = (seed) => () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
const tests = [];
const test = (name, fn) => tests.push([name, fn]);

const PARAMS = {
  bpm: 90, structure: 'drone', timeSignature: '4/4', complexity: 0.5, mode: 'ionian', root: 'C',
  harmony: { rhythm: 1 },
  tracks: {
    pad: { state: 'on' }, bass: { state: 'on' }, melody: { state: 'off' },
    arp: { state: 'off' }, texture: { state: 'off' }, percussion: { state: 'off' },
  },
};
const STEP = 0.0625;          // quavers at 96 bpm are 0.3125 s: five steps
const QUAVER96 = 60 / 96 / 2;

/** Quavers at 96 from `from` to `until` (seconds), Jam on throughout. */
function quavers(from, until) {
  let last = -1;
  return (engine, now) => {
    if (!engine.getJam().on) engine.setJam(true);
    const k = Math.round((now - from) / QUAVER96);
    if (now >= from - 1e-9 && now < until && k !== last && Math.abs(now - from - k * QUAVER96) < 1e-6) {
      last = k;
      engine.noteOff('melody', 60 + ((k + 3) % 4) * 2);
      engine.noteOn('melody', 60 + (k % 4) * 2, 0.8);
    }
  };
}

/** Run `seconds`, calling at(engine, now) each step; record every bar. */
async function run(seconds, at, { follow = false, engine: given = null } = {}) {
  if (!given) liveContexts.length = 0;
  const engine = given || engineModule.createEngine(PARAMS, { rng: seededRng(4242) });
  if (follow) engine.setJamTempo(true);
  const bars = [];
  const jams = [];
  const offBar = engine.on('bar', (e) => bars.push({ bar: e.bar, time: e.time, bpm: engine.getParams().bpm }));
  const offJam = engine.on('jam', (e) => jams.push(e));
  await engine.start();
  const ctx = liveContexts[liveContexts.length - 1];
  for (let i = 0; i < Math.round(seconds / STEP); i++) {
    at(engine, ctx.currentTime);
    ctx.currentTime = +(ctx.currentTime + STEP).toFixed(6);
    await handTicker.tick();
  }
  if (typeof offBar === 'function') offBar();
  if (typeof offJam === 'function') offJam();
  return { engine, bars, jams, ctx };
}

test('setJamTempo is a boolean, off by default, reported by getResolved().jamTempo', () => {
  liveContexts.length = 0;
  const engine = engineModule.createEngine(PARAMS, { rng: seededRng(1) });
  assert.equal(typeof engine.setJamTempo, 'function', 'engine.setJamTempo is missing');
  assert.equal(engine.getJamTempo(), false);
  assert.equal(engine.getResolved().jamTempo, false);
  assert.equal(engine.setJamTempo(true), true);
  assert.equal(engine.getResolved().jamTempo, true);
  assert.equal(engine.setJamTempo('yes'), false, 'only true turns it on');
});

test('quavers at 96 against a band at 90 pull the tempo toward 96, at most 3 % a bar, the grid unbroken', async () => {
  const r = await run(40, quavers(0, 40), { follow: true });
  r.engine.stop();
  const bpms = r.bars.map((b) => b.bpm);
  assert.ok(r.bars.length >= 12, `${r.bars.length} bars`);
  const last = bpms[bpms.length - 1];
  assert.ok(last > 93, `the band did not follow toward 96 (${bpms.map((b) => b.toFixed(1)).join(' ')})`);
  assert.ok(last <= 96 * 1.01, `the band overshot 96 (${last})`);
  for (let i = 1; i < bpms.length; i++) {
    assert.ok(Math.abs(bpms[i] / bpms[i - 1] - 1) <= 0.03 + 1e-6, `bar ${i}: ${bpms[i - 1]} -> ${bpms[i]} is more than 3 %`);
  }
  for (let i = 1; i < r.bars.length; i++) {
    assert.equal(r.bars[i].bar, r.bars[i - 1].bar + 1, `the bar count reset at ${i}`);
    const gap = r.bars[i].time - r.bars[i - 1].time;
    const want = (4 * 60) / r.bars[i - 1].bpm;
    // Within Follow my tempo's phase nudge (at most 20 ms a bar, 2026-12-18).
    assert.ok(Math.abs(gap - want) <= 0.02 + 1e-6, `bar ${i} lasted ${gap.toFixed(4)} s, not ${want.toFixed(4)}: the grid broke`);
  }
  const told = r.jams.filter((e) => typeof e.bpm === 'number');
  assert.ok(told.length >= 1, 'no jam event carried bpm');
  assert.ok(told.every((e) => typeof e.tempoConfidence === 'number' && e.tempoConfidence >= 0.5), 'tempoConfidence missing or low');
});

test('with Follow my tempo off, the same playing never moves the bpm', async () => {
  const r = await run(30, quavers(0, 30));
  r.engine.stop();
  assert.ok(r.bars.every((b) => b.bpm === 90), `the bpm moved: ${[...new Set(r.bars.map((b) => b.bpm))]}`);
  assert.ok(r.jams.every((e) => e.bpm === undefined), 'a jam event carried bpm with follow off');
});

test('a hand on the Tempo dial is kept, and the follower re-seeds there', async () => {
  let moved = false;
  const r = await run(30, (engine, now) => {
    quavers(0, 10)(engine, now);
    if (!moved && now >= 10) { engine.setParams({ bpm: 70 }); moved = true; }
  }, { follow: true });
  r.engine.stop();
  const after = r.bars.filter((b) => b.time > 12);
  assert.ok(after.length >= 4, 'too few bars after the dial move');
  assert.ok(after.every((b) => b.bpm === 70), `the dial move was not kept: ${[...new Set(after.map((b) => b.bpm))]}`);
});

test('stop forgets what the follower heard: a silent restart moves nothing', async () => {
  const first = await run(7, quavers(0, 7), { follow: true });
  first.engine.stop();
  const bpmAtStop = first.engine.getParams().bpm;
  assert.ok(bpmAtStop > 90 && bpmAtStop < 95, `precondition: the tempo was still following (${bpmAtStop})`);
  const again = await run(16, (engine) => { if (!engine.getJam().on) engine.setJam(true); }, { engine: first.engine });
  again.engine.stop();
  assert.ok(again.bars.length >= 4, `${again.bars.length} bars after the restart`);
  assert.ok(again.bars.every((b) => b.bpm === bpmAtStop), `a silent restart moved the bpm: ${[...new Set(again.bars.map((b) => b.bpm))]}`);
});

// --------------------------------------------------------------------------
// Follow my key
// --------------------------------------------------------------------------

const KEY_PARAMS = { ...PARAMS, bpm: 120, harmony: { rhythm: 4 } };
const G_LINE = [67, 69, 71, 72, 74, 76, 78, 79]; // G major up to G, crotchets, F# in every bar

/** A G-major line in crotchets at 120 (0.5 s), Jam on throughout. */
function gLine(until) {
  let last = -1;
  return (engine, now) => {
    if (!engine.getJam().on) engine.setJam(true);
    const k = Math.round(now / 0.5);
    if (now < until && k !== last && Math.abs(now - k * 0.5) < 1e-6) {
      if (last >= 0) engine.noteOff('melody', G_LINE[last % G_LINE.length]);
      last = k;
      engine.noteOn('melody', G_LINE[k % G_LINE.length], 0.8);
    }
  };
}

async function runKey(seconds, at, follow) {
  liveContexts.length = 0;
  const engine = engineModule.createEngine(KEY_PARAMS, { rng: seededRng(4242) });
  if (follow) engine.setJamKey(true);
  const bars = [];
  const jams = [];
  engine.on('bar', (e) => bars.push({ bar: e.bar, time: e.time, root: engine.getParams().root, mode: engine.getParams().mode }));
  engine.on('jam', (e) => jams.push(e));
  await engine.start();
  const ctx = liveContexts[0];
  for (let i = 0; i < Math.round(seconds / STEP); i++) {
    at(engine, ctx.currentTime);
    ctx.currentTime = +(ctx.currentTime + STEP).toFixed(6);
    await handTicker.tick();
  }
  return { engine, bars, jams, ctx };
}

test('setJamKey is a boolean, off by default, reported by getResolved().jamKey', () => {
  liveContexts.length = 0;
  const engine = engineModule.createEngine(PARAMS, { rng: seededRng(1) });
  assert.equal(typeof engine.setJamKey, 'function', 'engine.setJamKey is missing');
  assert.equal(engine.getJamKey(), false);
  assert.equal(engine.getResolved().jamKey, false);
  assert.equal(engine.setJamKey(true), true);
  assert.equal(engine.getResolved().jamKey, true);
  assert.equal(engine.setJamKey(1), false, 'only true turns it on');
});

test('eight bars clearly a fifth up move the key once, at a barline, the old pad released through its fade', async () => {
  const reference = await runKey(24, gLine(24), false);
  reference.engine.stop();
  assert.ok(reference.bars.every((b) => b.root === 'C'), 'with Follow my key off the key moved');
  assert.ok(reference.jams.every((e) => e.key === undefined), 'a jam event carried key with follow off');
  const r = await runKey(24, gLine(24), true);
  r.engine.stop();
  const roots = r.bars.map((b) => b.root);
  const changes = r.bars.filter((b, i) => i > 0 && (b.root !== r.bars[i - 1].root || b.mode !== r.bars[i - 1].mode));
  assert.equal(changes.length, 1, `the key changed ${changes.length} times: ${roots.join(' ')}`);
  assert.equal(changes[0].root, 'G', `followed to ${changes[0].root} ${changes[0].mode}`);
  const told = r.jams.filter((e) => e.key !== undefined);
  assert.equal(told.length, 1, 'the key change was not announced once on the jam event');
  assert.equal(told[0].key, 'G');
  assert.ok(Math.abs(told[0].time - changes[0].time) < 1e-6, 'the key landed off the barline');
  const cut = changes[0].time;
  // Since 2026-12-15 (fix/finish-outro) the old pad is RELEASED over the
  // engine's PAD_RELEASE (3 s), not cut through the 50 ms cancel fade: its
  // sources stop about 3 s after the barline. So: more sources started
  // before the cut end in that release window than without the change, and
  // none more than the reference is stopped within 0.2 s of it (a hard stop
  // stops its sources 0.1 s after the cut).
  const PAD_RELEASE = 3;
  const stoppedIn = (ctx, lo, hi) => ctx.nodes.filter((n) => (n.kind === 'oscillator' || n.kind === 'buffersource')
    && typeof n.startedAt === 'number' && n.startedAt < cut - 1e-6
    && typeof n.stoppedAt === 'number' && n.stoppedAt >= lo && n.stoppedAt < hi);
  const endedAt = (ctx) => stoppedIn(ctx, cut + PAD_RELEASE - 0.5, cut + PAD_RELEASE + 0.5);
  // A hard stop is a stop() CALLED after the source began, landing on the
  // cut. A pad note whose own scheduled end (drawn per note from Math.random
  // in the voice) happens to fall just after the barline is not one: counting
  // it made this check red on about one run in four (int316b).
  const hardAt = (ctx) => stoppedIn(ctx, cut - 1e-6, cut + 0.2)
    .filter((n) => typeof n.stopCalledAt === 'number' && n.stopCalledAt > n.startedAt + 1e-6);
  const ended = endedAt(r.ctx);
  assert.ok(ended.length > endedAt(reference.ctx).length, 'nothing of the old key was released at the change');
  assert.ok(hardAt(r.ctx).length <= hardAt(reference.ctx).length,
    `${hardAt(r.ctx).length - hardAt(reference.ctx).length} source(s) of the old pad were hard-stopped at the barline instead of released`);
});

test('with sections, the followed key waits for the next section boundary', async () => {
  const blocks = [{ label: 'A', bars: 8, intensity: 0.4 }, { label: 'B', bars: 8, intensity: 0.6 }];
  liveContexts.length = 0;
  const engine = engineModule.createEngine({ ...KEY_PARAMS, structure: 'custom', customStructure: blocks }, { rng: seededRng(4242) });
  engine.setJamKey(true);
  const bars = [];
  const sections = [];
  engine.on('bar', (e) => bars.push({ bar: e.bar, time: e.time, root: engine.getParams().root }));
  engine.on('section', (e) => sections.push(e));
  await engine.start();
  const ctx = liveContexts[0];
  const line = gLine(Infinity);
  for (let i = 0; i < Math.round(36 / STEP); i++) {
    line(engine, ctx.currentTime);
    ctx.currentTime = +(ctx.currentTime + STEP).toFixed(6);
    await handTicker.tick();
  }
  engine.stop();
  const first = bars.find((b) => b.root !== 'C');
  assert.ok(first, `the key never moved: ${bars.map((b) => b.root).join(' ')}`);
  assert.equal(first.bar, 8, `the key landed at bar ${first.bar}, not the section boundary at bar 8`);
  assert.ok(sections.some((s) => s.bar === first.bar && s.label === 'B'), 'no section began where the key landed');
});

test('stop forgets what the key follower heard', async () => {
  // Five bars of G: not yet enough to move. Stop, restart, three more bars:
  // without the reset the old five plus these three would move it.
  liveContexts.length = 0;
  const engine = engineModule.createEngine(KEY_PARAMS, { rng: seededRng(4242) });
  engine.setJamKey(true);
  const roots = [];
  engine.on('bar', () => roots.push(engine.getParams().root));
  for (const seconds of [10, 10]) {
    await engine.start();
    const ctx = liveContexts[liveContexts.length - 1];
    const line = gLine(Infinity);
    const t0 = ctx.currentTime;
    for (let i = 0; i < Math.round(seconds / STEP); i++) {
      line(engine, ctx.currentTime - t0);
      ctx.currentTime = +(ctx.currentTime + STEP).toFixed(6);
      await handTicker.tick();
    }
    engine.allNotesOff();
    engine.stop();
  }
  assert.ok(roots.every((x) => x === 'C'), `the key moved across a stop: ${roots.join(' ')}`);
});


let failures = 0;
for (const [name, fn] of tests) {
  try {
    await fn();
    console.log(`ok   ${name}`);
  } catch (error) {
    failures += 1;
    console.error(`FAIL ${name}\n     ${error.message}`);
  }
}
console.log(`\n${tests.length - failures}/${tests.length} passed`);
process.exit(failures ? 1 : 0);
