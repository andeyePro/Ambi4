/**
 * Jam — the band follows the player, as bandmates would.
 *
 *   node tests/jam-smoke.mjs
 *
 * The engine law behind the Jam toggle (engine.setJam / getJam): with Jam on,
 * the notes a player strikes through engine.noteOn name a chord (the same
 * mapper as Follow my chords, src/scripts/chord-follow.js) and the pad
 * plays it from the NEXT barline, not before (the bass from the next beat:
 * tests/jam-timing-smoke.mjs); a chord span still running
 * is ended there by releasing the old pad (PAD_RELEASE, 3 s), never a hard stop; two bars
 * of silence and the band returns to its own loop; the player's velocity and
 * density lift or thin the section intensity, eased and bounded; and Jam off
 * (or on with nothing played) is the engine exactly as it was.
 *
 * Ticked by hand (tests/fixtures/hand-ticker.mjs): the outcome is a function
 * of the clock steps alone.
 */
import assert from 'node:assert/strict';
import { installHandTicker } from './fixtures/hand-ticker.mjs';
import { degreeTones } from '../src/scripts/chord-follow.js';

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
const { SCALES } = engineModule;
const IONIAN = SCALES.ionian;

const seededRng = (seed) => () => ((seed = (seed * 48271) % 2147483647) / 2147483647);

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

const PARAMS = {
  bpm: 120, structure: 'drone', timeSignature: '4/4', complexity: 0.5, mode: 'ionian', root: 'C',
  harmony: { rhythm: 1 },
  tracks: {
    pad: { state: 'on' }, bass: { state: 'on' }, melody: { state: 'off' },
    arp: { state: 'off' }, texture: { state: 'off' }, percussion: { state: 'off' },
  },
};
const BAR = 2; // seconds: 4 beats at 120
const STEP = 0.05;

/** C-major triad of degree d, root in the bass, around middle C. */
const triadOf = (d) => {
  const t = degreeTones(IONIAN, d);
  const root = 48 + t.root;
  return [root, ...[...t.triad].filter((p) => p !== t.root).map((p) => 60 + p)];
};
// The C-major triads by degree, as the engine names them.
const NAMES = ['C', 'Dm', 'Em', 'F', 'G', 'Am', 'Bdim'];
const pc = (midi) => ((midi % 12) + 12) % 12;
const near = (a, b) => Math.abs(a - b) < 1e-6;

/**
 * Run a piece for `bars`, calling `at(engine, now)` every step. Returns the
 * chords voiced ({ bar, time, degree, jam }), the pad/bass notes, the jam
 * events, and the context.
 */
async function run(bars, at = () => {}, extra = {}) {
  liveContexts.length = 0;
  const engine = engineModule.createEngine({ ...PARAMS, ...extra }, { rng: seededRng(4242) });
  const chords = [];
  const notes = [];
  const jams = [];
  const jamOf = () => (typeof engine.getJam === 'function' ? engine.getJam() : null);
  engine.on('chord', (e) => chords.push({ bar: e.bar, time: e.time, degree: engine.getChordFollow().degree, jam: jamOf() }));
  engine.on('note', (e) => { if (!e.live && (e.track === 'pad' || e.track === 'bass')) notes.push(e); });
  engine.on('jam', (e) => jams.push(e));
  await engine.start();
  assert.ok(handTicker.size >= 1, 'the engine is not on the hand ticker');
  const ctx = liveContexts[0];
  for (let i = 0; i < Math.round((bars * BAR) / STEP); i++) {
    at(engine, ctx.currentTime);
    ctx.currentTime = +(ctx.currentTime + STEP).toFixed(6);
    await handTicker.tick();
  }
  engine.stop();
  return { engine, chords, notes, jams, ctx };
}

const byBar = (list, bar) => list.find((c) => c.bar === bar);

/** A player: Jam on from the start, `midis` struck at `on` and let go at `off`. */
function player(midis, on, off, velocity = 0.8, track = 'melody') {
  let struck = false;
  let released = false;
  return (engine, now) => {
    if (!engine.getJam().on) engine.setJam(true);
    if (!struck && now >= on - 1e-9) { for (const m of midis) engine.noteOn(track, m, velocity); struck = true; }
    if (!released && now >= off - 1e-9) { for (const m of midis) engine.noteOff(track, m); released = true; }
  };
}

test('setJam is a boolean, off by default, and getJam reports it', () => {
  liveContexts.length = 0;
  const engine = engineModule.createEngine(PARAMS, { rng: seededRng(1) });
  assert.equal(typeof engine.setJam, 'function', 'engine.setJam is missing');
  assert.deepEqual(engine.getJam(), { on: false, following: false, degree: null, name: null, lift: 0 });
  assert.equal(engine.setJam(true).on, true);
  assert.equal(engine.setJam('yes').on, false, 'only true turns it on');
  assert.equal(engine.setJam(true).on, true);
  assert.equal(engine.setJam(false).on, false);
});

test('a struck chord: the bass follows on the next beat, the pad from the next barline, held through the window; two silent bars return the loop', async () => {
  const reference = await run(10);
  const playing = new Set(reference.chords.filter((c) => c.bar >= 3 && c.bar <= 6).map((c) => c.degree));
  const d = [1, 2, 3, 4, 5, 6].find((x) => !playing.has(x));
  assert.ok(d !== undefined, 'the reference plays every degree in bars 3-6');
  const playAt = 3.5 * BAR;
  const jam = await run(10, player(triadOf(d), playAt, playAt + 0.4));
  for (let bar = 0; bar <= 3; bar++) {
    assert.equal(byBar(jam.chords, bar).degree, byBar(reference.chords, bar).degree, `bar ${bar} moved before the player played`);
  }
  for (const bar of [4, 5]) {
    assert.equal(byBar(jam.chords, bar).degree, d, `bar ${bar} did not follow the player (degree ${d})`);
    assert.ok(byBar(jam.chords, bar).time >= playAt, 'the band moved before it was played to');
  }
  // The pad and bass of bar 4 are the player's chord.
  const tones = degreeTones(IONIAN, d);
  const allowed = new Set([...tones.triad, tones.seventh, IONIAN[(d + 8) % 7], IONIAN[(d + 10) % 7], IONIAN[(d + 12) % 7]]);
  const [from, to] = [byBar(jam.chords, 4).time, byBar(jam.chords, 5).time];
  const bar4 = jam.notes.filter((n) => n.time >= from - 1e-6 && n.time < to - 1e-6);
  const pad4 = bar4.filter((n) => n.track === 'pad');
  const bass4 = bar4.filter((n) => n.track === 'bass');
  assert.ok(pad4.length >= 2, `${pad4.length} pad notes in bar 4`);
  for (const n of pad4) assert.ok(allowed.has(pc(n.midi)), `pad ${n.midi} is not in degree ${d}'s chord`);
  assert.ok(pad4.some((n) => tones.triad.has(pc(n.midi))), 'the pad sounds no tone of the triad');
  assert.ok(bass4.length >= 1, 'no bass in bar 4');
  assert.ok(tones.triad.has(pc(bass4[0].midi)), `the bass's downbeat ${bass4[0].midi} is not a chord tone of ${d}`);
  // Returned: last onset at 3.5 bars, so bar 6 (two silent bars on) is the loop's.
  assert.equal(byBar(jam.chords, 6).jam.following, false, 'still following after two silent bars');
  // The bass heard it first: struck mid-bar 3, it moved on the next beat
  // (2026-12-18, jamLate), the pad at the barline.
  assert.deepEqual(jam.jams.map((e) => [e.following, e.bar, e.bass === true]), [[true, 3, true], [false, 6, false]]);
  assert.ok(jam.jams[0].time > playAt && jam.jams[0].time <= playAt + 0.5 + 0.2, `the bass moved at ${jam.jams[0].time}, not the beat after ${playAt}`);
  const movedBass = jam.notes.filter((n) => n.track === 'bass' && n.source === 'jam');
  assert.ok(movedBass.length >= 1 && movedBass.every((n) => tones.triad.has(pc(n.midi)) && n.time >= jam.jams[0].time - 1e-6),
    `the bass after the move is not degree ${d}: ${movedBass.map((n) => `${n.midi}@${n.time.toFixed(2)}`)}`);
  assert.equal(jam.jams[0].name, NAMES[d], 'the band named the wrong chord');
  assert.equal(jam.jams[1].name, null);
});

test('a played seventh is named: D F A C is Dm7', async () => {
  const jam = await run(3, player([50, 65, 69, 72], 0.5 * BAR, 0.9 * BAR));
  assert.equal(jam.jams[0]?.name, 'Dm7');
  assert.equal(jam.jams[0]?.degree, 1);
});

test('a chord span still running is ended at the barline through the pad fade, never a hard stop', async () => {
  const extra = { harmony: { rhythm: 4 } };
  const reference = await run(4, () => {}, extra);
  const first = byBar(reference.chords, 0).degree;
  for (let bar = 1; bar <= 3; bar++) {
    assert.equal(byBar(reference.chords, bar).degree, first, 'the reference should hold one chord for four bars');
  }
  const d = [3, 4, 5, 1].find((x) => x !== first);
  const jam = await run(4, player(triadOf(d), 1.5 * BAR, 2.6 * BAR), extra);
  assert.equal(byBar(jam.chords, 1).degree, first, 'a chord landed early');
  assert.equal(byBar(jam.chords, 2).degree, d, 'the player\'s chord did not land at the next barline');
  const cut = byBar(jam.chords, 2).time;
  // Every source started before the cut and stopped near it was faded out:
  // its stop falls after the barline, never on it.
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
  const ended = endedAt(jam.ctx);
  const endedAnyway = endedAt(reference.ctx);
  assert.ok(ended.length > endedAnyway.length,
    `nothing of the old chord was released at the cut (${ended.length} vs ${endedAnyway.length} without Jam)`);
  assert.ok(hardAt(jam.ctx).length <= hardAt(reference.ctx).length,
    `${hardAt(jam.ctx).length - hardAt(reference.ctx).length} source(s) of the old pad were hard-stopped at the barline instead of released`);
});

test('dynamics: loud, busy playing lifts the intensity, eased and bounded; soft and sparse thins it; off eases it back', async () => {
  let slotDone = -1;
  const loud = await run(9, (engine, now) => {
    if (now < 6 * BAR) {
      if (!engine.getJam().on) engine.setJam(true);
      // Eighth notes at full velocity, bars 0-5.
      const slot = Math.round(now / 0.25);
      if (slot !== slotDone && near(now, slot * 0.25)) {
        slotDone = slot;
        const m = 60 + (slot % 3) * 4;
        engine.noteOff('melody', m);
        engine.noteOn('melody', m, 1);
      }
    } else if (engine.getJam().on) {
      engine.allNotesOff();
      engine.setJam(false);
    }
  });
  const lifts = loud.chords.map((c) => c.jam.lift);
  const peak = Math.max(...lifts);
  assert.ok(peak > 0.1, `the lift never rose (${lifts.map((v) => v.toFixed(2))})`);
  assert.ok(peak <= 0.25 + 1e-9, 'the lift passed its bound');
  for (let i = 1; i < lifts.length; i++) {
    assert.ok(Math.abs(lifts[i] - lifts[i - 1]) <= 0.08 + 1e-9, `the lift jumped at bar ${i}: ${lifts[i - 1]} -> ${lifts[i]}`);
  }
  assert.ok(lifts[lifts.length - 1] < peak, 'turning Jam off did not ease the lift back');
  assert.ok(lifts[lifts.length - 1] >= 0, 'the lift overshot on the way back');
  const soft = await run(5, (engine, now) => {
    if (!engine.getJam().on) engine.setJam(true);
    const slot = Math.round((now - 0.5) / BAR);
    if (near(now, slot * BAR + 0.5)) engine.noteOn('melody', 64, 0.2);
    if (near(now, slot * BAR + 0.9)) engine.noteOff('melody', 64);
  });
  const softLift = soft.chords[soft.chords.length - 1].jam.lift;
  assert.ok(softLift < -0.05, `soft, sparse playing did not thin the band (${softLift})`);
});

test('Jam off, or on with nothing played, is the engine exactly as it was', async () => {
  const a = await run(6);
  const b = await run(6, (engine) => { if (typeof engine.setJam === 'function') engine.setJam(false); });
  const c = await run(6, (engine) => { if (!engine.getJam().on) engine.setJam(true); });
  const sig = (r) => JSON.stringify([r.chords.map((x) => x.degree), r.notes.map((n) => [n.track, n.midi, +n.time.toFixed(4)])]);
  assert.ok(a.notes.length > 10, `${a.notes.length} notes`);
  assert.equal(sig(b), sig(a), 'Jam off moved the piece');
  assert.equal(sig(c), sig(a), 'Jam on with nothing played moved the piece');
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
