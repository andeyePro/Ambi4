/**
 * Jam for a melody instrument (a monophonic wind controller): the band
 * harmonises a single line (engine.setJamListen melody/auto, chord-follow.js
 * harmoniseMelody), follows breath for dynamics (engine.jamBreath) and keeps
 * a bent pitch honest (engine.jamBend). Ticked by hand
 * (tests/fixtures/hand-ticker.mjs).
 *
 *   node tests/jam-wind-smoke.mjs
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
  engine.on('chord', (e) => chords.push({ bar: e.bar, time: e.time, degree: 'CDEFGAB'.indexOf(e.name[0]), jam: jamOf() }));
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

const listenTo = (engine, mode) => { if (typeof engine.setJamListen === 'function') engine.setJamListen(mode); };

/**
 * A wind player: Jam on, listening `mode`, and a single line of
 * [midi, on, off] (seconds) played through noteOn/noteOff.
 */
function wind(notes, mode = 'auto', velocity = 0.7) {
  const done = new Set();
  return (engine, now) => {
    if (!engine.getJam().on) { engine.setJam(true); listenTo(engine, mode); }
    notes.forEach(([m, on, off], i) => {
      if (!done.has(`${i}on`) && now >= on - 1e-9) { engine.noteOn('melody', m, velocity); done.add(`${i}on`); }
      if (!done.has(`${i}off`) && now >= off - 1e-9) { engine.noteOff('melody', m); done.add(`${i}off`); }
    });
  };
}

/** A line, bar by bar: each bar is a list of [midi, beatOn, beats]. */
function bars(first, ...each) {
  const out = [];
  each.forEach((list, b) => {
    for (const [m, on, len] of list) {
      const t = (first + b) * BAR + on * 0.5;
      out.push([m, +t.toFixed(4), +(t + len * 0.5).toFixed(4)]);
    }
  });
  return out;
}

test('a scale run over a held tonic does not move the band off I', async () => {
  // C held two beats, then a quick run down to the D below, four bars.
  const run1 = [[72, 0, 2], [71, 2, 0.3], [69, 2.3, 0.3], [67, 2.6, 0.3], [65, 2.9, 0.3], [64, 3.2, 0.3], [62, 3.5, 0.3]];
  const jam = await run(8, wind(bars(2, run1, run1, run1, run1), 'melody'));
  for (let bar = 3; bar <= 6; bar++) {
    assert.equal(byBar(jam.chords, bar).degree, 0, `bar ${bar} left I for degree ${byBar(jam.chords, bar).degree}`);
  }
});

test('a line outlining ii then V moves pad and bass to ii then V at the barlines', async () => {
  // Bar 2: D held, a quick B below, F, A. Bar 3: G held, B, D, a quick A.
  const ii = [[62, 0, 2], [59, 2, 0.2], [65, 2.2, 0.8], [69, 3, 0.9]];
  const v = [[67, 0, 2], [71, 2, 0.8], [74, 2.8, 0.8], [69, 3.6, 0.2]];
  const jam = await run(6, wind(bars(2, ii, v)));
  assert.equal(byBar(jam.chords, 3).degree, 1, `bar 3 is degree ${byBar(jam.chords, 3).degree}, not ii`);
  assert.equal(byBar(jam.chords, 4).degree, 4, `bar 4 is degree ${byBar(jam.chords, 4).degree}, not V`);
  for (const [bar, d] of [[3, 1], [4, 4]]) {
    const tones = degreeTones(IONIAN, d);
    const allowed = new Set([...tones.triad, tones.seventh, IONIAN[(d + 8) % 7], IONIAN[(d + 10) % 7], IONIAN[(d + 12) % 7]]);
    const [from, to] = [byBar(jam.chords, bar).time, byBar(jam.chords, bar + 1).time];
    const inBar = jam.notes.filter((n) => n.time >= from - 1e-6 && n.time < to - 1e-6);
    const pad = inBar.filter((n) => n.track === 'pad');
    const bass = inBar.filter((n) => n.track === 'bass');
    assert.ok(pad.length >= 2 && bass.length >= 1, `bar ${bar}: ${pad.length} pad, ${bass.length} bass notes`);
    for (const n of pad) assert.ok(allowed.has(pc(n.midi)), `bar ${bar}: pad ${n.midi} is not in degree ${d}'s chord`);
    assert.ok(tones.triad.has(pc(bass[0].midi)), `bar ${bar}: bass ${bass[0].midi} is not a tone of degree ${d}`);
  }
  const melodic = jam.jams.filter((e) => e.following);
  assert.ok(melodic.length >= 2 && melodic.every((e) => e.listen === 'melody'), 'the jam events do not say they listened to a melody');
  assert.deepEqual(melodic.slice(0, 2).map((e) => e.name.replace(/7$/, '')), ['Dm', 'G']);
});

test('a long 4th degree with quick passing notes harmonises to a chord containing it', async () => {
  const line = [[65, 0, 2.8], [64, 2.8, 0.2], [67, 3, 0.2], [71, 3.2, 0.2], [64, 3.4, 0.2], [67, 3.6, 0.2]];
  const jam = await run(5, wind(bars(2, line)));
  const d = byBar(jam.chords, 3).degree;
  assert.ok(degreeTones(IONIAN, d).triad.has(5), `bar 3 harmonised the held F as degree ${d} (${NAMES[d]}), which lacks F`);
});

test("'auto' picks melody for a mono line and chords for a held triad", async () => {
  const mono = await run(4, wind(bars(1, [[62, 0, 1.9], [65, 2, 0.9], [69, 3, 0.9]])));
  assert.equal(mono.jams[0]?.listen, 'melody', `a mono line was heard as ${mono.jams[0]?.listen}`);
  const held = await run(4, player(triadOf(4), 1.2 * BAR, 1.9 * BAR));
  assert.equal(held.jams[0]?.listen, 'chords', `a held triad was heard as ${held.jams[0]?.listen}`);
  assert.equal(held.jams[0]?.name, 'G');
});

test('breath rising 0.2 -> 0.9 at constant velocity lifts the intensity, bounded and eased, and eases back', async () => {
  let beatDone = -1;
  const r = await run(12, (engine, now) => {
    if (!engine.getJam().on) { engine.setJam(true); listenTo(engine, 'melody'); }
    if (now < 10 * BAR) {
      // One note a beat at the velocity midpoint: velocity alone asks for nothing.
      const beat = Math.round(now / 0.5);
      if (beat !== beatDone && near(now, beat * 0.5)) {
        beatDone = beat;
        engine.noteOff('melody', 64);
        engine.noteOn('melody', 64, 0.6);
      }
      const b = now / BAR;
      const breath = b < 5 ? 0.2 + (0.7 * b) / 5 : b < 7 ? 0.9 : 0.2;
      if (typeof engine.jamBreath === 'function') engine.jamBreath(breath, now);
    }
  });
  const lifts = r.chords.map((c) => c.jam.lift);
  const peak = Math.max(...lifts);
  assert.ok(peak > 0.1, `breath never lifted the band (${lifts.map((v) => v.toFixed(2))})`);
  assert.ok(peak <= 0.25 + 1e-9, 'the lift passed its bound');
  for (let i = 1; i < lifts.length; i++) {
    assert.ok(Math.abs(lifts[i] - lifts[i - 1]) <= 0.08 + 1e-9, `the lift jumped at bar ${i}`);
  }
  assert.ok(lifts[lifts.length - 1] < peak - 0.1, `the lift did not ease back (${lifts.map((v) => v.toFixed(2))})`);
});

test('a melody chord change ends a running chord span through the pad fade, never a hard stop', async () => {
  const extra = { harmony: { rhythm: 4 } };
  const reference = await run(4, () => {}, extra);
  const first = byBar(reference.chords, 0).degree;
  const d = [3, 4, 5, 1].find((x) => x !== first);
  const root = 60 + IONIAN[d];
  const jam = await run(4, wind([[root, 1.3 * BAR, 1.95 * BAR]], 'melody'), extra);
  assert.equal(byBar(jam.chords, 1).degree, first, 'a chord landed early');
  assert.equal(byBar(jam.chords, 2).degree, d, 'the line\'s chord did not land at the next barline');
  const cut = byBar(jam.chords, 2).time;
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
  assert.ok(ended.length > endedAt(reference.ctx).length, 'nothing of the old chord was released at the cut');
  assert.ok(hardAt(jam.ctx).length <= hardAt(reference.ctx).length,
    `${hardAt(jam.ctx).length - hardAt(reference.ctx).length} source(s) of the old pad were hard-stopped at the barline instead of released`);
});

test('jamListen: auto by default, refuses nonsense, round-trips through the settings report', async () => {
  liveContexts.length = 0;
  const engine = engineModule.createEngine(PARAMS, { rng: seededRng(1) });
  assert.equal(typeof engine.setJamListen, 'function', 'engine.setJamListen is missing');
  assert.equal(engine.getJamListen(), 'auto');
  assert.equal(engine.getResolved().jamListen, 'auto');
  for (const mode of ['melody', 'chords', 'auto', 'melody']) {
    assert.equal(engine.setJamListen(mode), mode);
    assert.equal(engine.getResolved().jamListen, mode);
  }
  assert.equal(engine.setJamListen('loud'), 'melody', 'a nonsense mode was taken');
  assert.equal(engine.getJamListen(), 'melody');
  // A fresh engine given the reported value is in the same state.
  const again = engineModule.createEngine(PARAMS, { rng: seededRng(2) });
  again.setJamListen(engine.getResolved().jamListen);
  assert.equal(again.getJamListen(), 'melody');
  assert.equal(typeof engine.jamBend(1.4), 'number');
  assert.equal(engine.jamBreath(2), 1, 'breath is clamped to 0..1');
});

test("Jam on listening 'chords' to a struck chord is the chords law exactly", async () => {
  const a = await run(5, player(triadOf(3), 1.5 * BAR, 1.9 * BAR));
  const play = player(triadOf(3), 1.5 * BAR, 1.9 * BAR);
  const b = await run(5, (engine, now) => { play(engine, now); listenTo(engine, 'chords'); });
  const sig = (r) => JSON.stringify([r.chords.map((x) => x.degree), r.notes.map((n) => [n.track, n.midi, +n.time.toFixed(4)])]);
  assert.equal(sig(b), sig(a));
});

test("'auto': a chord struck in the middle of a line is followed at once; two bars of the line are a line again", async () => {
  const lineBar = [[62, 0, 1.9], [65, 2, 0.9], [69, 3, 0.9]];
  const chordBar = [[55, 0, 3.9], [71, 0, 3.9], [74, 0, 3.9]]; // G B D, struck together
  // Another chord, since the band only speaks when it moves.
  const elsewhere = [[69, 0, 1.9], [72, 2, 0.9], [76, 3, 0.9]];
  const heard = (await run(8, wind(bars(1, lineBar, chordBar, lineBar, lineBar, elsewhere)))).jams.filter((e) => e.following);
  assert.deepEqual(heard.map((e) => e.listen).filter((l, i, all) => l !== all[i - 1]), ['melody', 'chords', 'melody']);
  assert.equal(heard.find((e) => e.listen === 'chords').name, 'G');
  // Two notes overlapping are the line's own legato, not a chord.
  const legato = (await run(6, wind(bars(1, lineBar, [[67, 0, 2.2], [71, 2, 2]], lineBar)))).jams.filter((e) => e.following);
  assert.ok(legato.length && legato.every((e) => e.listen === 'melody'), `a legato line was heard as ${legato.map((e) => e.listen)}`);
});

test('a line over a held drone is a melody over a pedal, the drone heard as the root', async () => {
  // C drone held throughout, a line E G E G over it.
  const drone = [[48, 0.1, 5.9 * BAR]];
  const line = bars(1, [[64, 0.5, 1.4], [67, 2, 0.9], [64, 3, 0.9]], [[67, 0, 1.9], [64, 2, 0.9], [67, 3, 0.9]],
    [[64, 0, 1.9], [67, 2, 0.9], [64, 3, 0.9]]);
  const jam = await run(6, wind([...drone, ...line]));
  const heard = jam.jams.filter((e) => e.following);
  assert.ok(heard.length >= 1 && heard.every((e) => e.listen === 'melody'),
    `a line over a drone was heard as ${jam.jams.map((e) => e.listen)}`);
  for (const bar of [2, 3, 4]) {
    assert.equal(byBar(jam.chords, bar).degree, 0, `bar ${bar}: the drone C under E and G was harmonised as ${NAMES[byBar(jam.chords, bar).degree]}`);
  }
});

test('two MIDI ports: a note twice within 15 ms counts once, for dynamics and the window', async () => {
  const once = await run(5, (engine, now) => {
    if (!engine.getJam().on) engine.setJam(true);
    const beat = Math.round(now / 0.25);
    if (near(now, beat * 0.25) && now < 4 * BAR) { engine.noteOff('melody', 64); engine.noteOn('melody', 64, 0.9); }
  });
  const twice = await run(5, (engine, now) => {
    if (!engine.getJam().on) engine.setJam(true);
    const beat = Math.round(now / 0.25);
    if (near(now, beat * 0.25) && now < 4 * BAR) {
      engine.noteOff('melody', 64);
      engine.noteOn('melody', 64, 0.9);
      engine.noteOn('melody', 64, 0.9); // the second port, same instant
    }
  });
  assert.deepEqual(twice.chords.map((c) => +c.jam.lift.toFixed(6)), once.chords.map((c) => +c.jam.lift.toFixed(6)),
    'the doubled notes lifted the band as if played twice as fast');
  // A chord on two ports arrives C E G C E G: still three notes.
  const chordTwice = await run(4, (engine, now) => {
    if (!engine.getJam().on) engine.setJam(true);
    const beat = Math.round(now / 0.5);
    if (near(now, beat * 0.5) && now < 3 * BAR) {
      for (const m of [60, 64, 67]) engine.noteOff('melody', m);
      for (const m of [60, 64, 67, 60, 64, 67]) engine.noteOn('melody', m, 0.6);
    }
  });
  const chordOnce = await run(4, (engine, now) => {
    if (!engine.getJam().on) engine.setJam(true);
    const beat = Math.round(now / 0.5);
    if (near(now, beat * 0.5) && now < 3 * BAR) {
      for (const m of [60, 64, 67]) engine.noteOff('melody', m);
      for (const m of [60, 64, 67]) engine.noteOn('melody', m, 0.6);
    }
  });
  assert.deepEqual(chordTwice.chords.map((c) => +c.jam.lift.toFixed(6)), chordOnce.chords.map((c) => +c.jam.lift.toFixed(6)),
    'a chord doubled across two ports counted six notes');
});

test('fixed velocity: with no breath, density alone still moves the lift', async () => {
  const at = (every) => (engine, now) => {
    if (!engine.getJam().on) engine.setJam(true);
    const slot = Math.round(now / every);
    if (near(now, slot * every)) { engine.noteOff('melody', 64); engine.noteOn('melody', 64, 0.6); }
  };
  const busy = await run(5, at(0.125));
  const sparse = await run(5, at(1));
  const busyLift = busy.chords[busy.chords.length - 1].jam.lift;
  const sparseLift = sparse.chords[sparse.chords.length - 1].jam.lift;
  assert.ok(busyLift > sparseLift + 0.1, `at one fixed velocity, busy (${busyLift}) and sparse (${sparseLift}) playing lift alike`);
});

test('a big bend is clamped to 24 and moves the chord only when held for a beat', async () => {
  liveContexts.length = 0;
  const engine = engineModule.createEngine(PARAMS, { rng: seededRng(1) });
  assert.equal(engine.jamBend(48), 24);
  assert.equal(engine.jamBend(-60), -24);
  assert.equal(engine.jamBend('x'), 0);
  // A held D bent up two semitones for a whole bar is heard as E.
  const w1 = wind([[62, 1.3 * BAR, 4 * BAR]], 'melody');
  const bent = await run(5, (engine2, now) => {
    w1(engine2, now);
    if (near(now, 1.35 * BAR)) engine2.jamBend(2);
  });
  assert.ok(degreeTones(IONIAN, byBar(bent.chords, 2).degree).triad.has(4), `a long bend to E was harmonised as ${NAMES[byBar(bent.chords, 2).degree]}`);
  // A flick of the bend just before the barline changes nothing.
  const plain = await run(4, wind([[62, 1.3 * BAR, 4 * BAR]], 'melody'));
  const w2 = wind([[62, 1.3 * BAR, 4 * BAR]], 'melody');
  const flick = await run(4, (engine2, now) => {
    w2(engine2, now);
    if (near(now, 1.95 * BAR)) engine2.jamBend(5);
  });
  assert.equal(byBar(flick.chords, 2).degree, byBar(plain.chords, 2).degree, 'a bend held for less than a beat moved the chord');
});

test('stop() and start() forget the jam: no lift, no chord carried, and the page is told', async () => {
  const play = player(triadOf(4), 1.3 * BAR, 3.8 * BAR, 1);
  const r = await run(4, play);
  // run() ends with engine.stop().
  const after = r.engine.getJam();
  assert.equal(after.following, false, 'still following after stop()');
  assert.equal(after.lift, 0, `stop() kept a lift of ${after.lift}`);
  const last = r.jams[r.jams.length - 1];
  assert.equal(last?.following, false, 'stop() did not tell the page the band stopped following');
  // A new play starts unlifted and on the piece's own chord.
  await r.engine.start();
  assert.deepEqual([r.engine.getJam().following, r.engine.getJam().lift], [false, 0]);
  r.engine.stop();
});

test('a rebuilt audio context forgets every onset timed on the old clock', async () => {
  liveContexts.length = 0;
  const engine = engineModule.createEngine(PARAMS, { rng: seededRng(7) });
  await engine.start();
  const ctx = liveContexts[0];
  engine.setJam(true);
  for (let i = 0; i < Math.round((4 * BAR) / STEP); i++) {
    if (near(ctx.currentTime, 1.3 * BAR)) for (const m of triadOf(4)) engine.noteOn('melody', m, 0.9);
    ctx.currentTime = +(ctx.currentTime + STEP).toFixed(6);
    await handTicker.tick();
  }
  assert.equal(engine.getJam().following, true, 'the setup did not follow the held triad');
  // The context goes non-running behind the engine's back and will not resume.
  ctx.state = 'suspended';
  ctx.resume = () => Promise.resolve();
  await engine.resume();
  // The engine looks for a moving clock first, and waits for the close.
  for (let i = 0; i < 80 && liveContexts.length < 2; i++) await new Promise((done) => { setTimeout(done, 50); });
  assert.ok(liveContexts.length >= 2, 'the context was not rebuilt');
  const jam = engine.getJam();
  assert.equal(jam.following, false, 'the band stayed locked to a chord heard on the dead clock');
  assert.equal(jam.lift, 0);
  engine.stop();
});

test('the band returns two bars after the player stops SOUNDING, not two bars after the last onset', async () => {
  const jam = await run(9, player(triadOf(4), 1.3 * BAR, 4.3 * BAR));
  for (const bar of [2, 3, 4, 5, 6]) {
    assert.equal(byBar(jam.chords, bar).jam.following, true, `bar ${bar}: the band left a chord held to bar 4.3 too soon`);
  }
  assert.equal(byBar(jam.chords, 7).jam.following, false, 'the band did not return after two silent bars');
});

test('a seventh played is a chord of its own, named each time it is played; the same chord again is not', async () => {
  const dm = [50, 65, 69];
  const dm7 = [50, 65, 69, 72];
  const strike = (plan) => {
    const done = new Set();
    return (engine, now) => {
      if (!engine.getJam().on) { engine.setJam(true); listenTo(engine, 'chords'); }
      plan.forEach(([notes, b], i) => {
        if (!done.has(`${i}on`) && now >= (b + 0.3) * BAR) { for (const m of notes) engine.noteOn('melody', m, 0.7); done.add(`${i}on`); }
        if (!done.has(`${i}off`) && now >= (b + 0.8) * BAR) { for (const m of notes) engine.noteOff('melody', m); done.add(`${i}off`); }
      });
    };
  };
  const flicker = await run(6, strike([[dm, 1], [dm7, 2], [dm, 3], [dm7, 4]]));
  const named = flicker.jams.filter((e) => e.following).map((e) => e.name);
  assert.deepEqual(named, ['Dm', 'Dm7', 'Dm', 'Dm7']);
  const held = await run(6, strike([[dm, 1], [dm7, 2], [dm7, 3], [dm7, 4]]));
  const namedHeld = held.jams.filter((e) => e.following).map((e) => e.name);
  assert.deepEqual(namedHeld, ['Dm', 'Dm7'], `the same chord was announced again: ${namedHeld}`);
});

test('after a tempo change the window is the elapsed bar, not the new bar length', async () => {
  // V struck in bar 1, ii in bar 2, then the tempo halves: the barline after
  // it must hear bar 2 alone (ii), not reach back into bar 1 (V).
  const v = player(triadOf(4), 1.3 * BAR, 1.8 * BAR);
  const ii = player(triadOf(1), 2.3 * BAR, 2.8 * BAR);
  let slowed = false;
  const r = await run(5, (engine, now) => {
    v(engine, now);
    ii(engine, now);
    if (!slowed && now >= 2.85 * BAR) { engine.setParams({ bpm: 60 }); slowed = true; }
  });
  assert.equal(byBar(r.chords, 3).degree, 1, `the bar after the tempo change heard degree ${byBar(r.chords, 3).degree}, reaching back past ii`);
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
