/**
 * Jam timing — the band hears what arrived after the barline decided.
 *
 *   node tests/jam-timing-smoke.mjs
 *
 * The engine plans a bar when it SCHEDULES it: up to LOOKAHEAD (0.12 s)
 * ahead, 2.5 s in a hidden tab. A chord played just before the barline
 * used to miss it, and the band played a whole bar behind the player. Now
 * (jamLate in src/scripts/ambient-engine.js):
 *
 *  - a chord struck after the barline decided, before it sounded, moves the
 *    pad and bass on the first beat still safely ahead: the barline itself
 *    when it is far enough off (a hidden tab), else the next beat, the old
 *    pad RELEASED, never cut;
 *  - a new chord struck mid-bar moves the pad and the bass on the next beat,
 *    the notes they let go of released; not when the band listens for a melody; in a hidden tab, where the next bar's bass is
 *    already booked, the moved bass sounds from that beat (it used to slur
 *    onto the booked note and stay silent until the barline);
 *  - Follow my tempo nudges the band's barlines toward a player who sits
 *    behind the beat, at most 20 ms a bar, never a jump; off, the grid stays.
 *
 * "Heard" below means a note at least one of whose sources sounded for more
 * than 20 ms: a queued note the engine silenced before it began is in the
 * 'note' stream but never sounds. Each note's sources are the mock nodes made
 * between its 'note' event and the one before (voice.play, then emit).
 *
 * Ticked by hand (tests/fixtures/hand-ticker.mjs), 10 ms steps.
 */
import assert from 'node:assert/strict';
import { installHandTicker } from './fixtures/hand-ticker.mjs';
import { degreeTones } from '../src/scripts/chord-follow.js';

// Minimal AudioContext mock — jam-smoke's.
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
const IONIAN = engineModule.SCALES.ionian;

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
const BAR = 2; // 4 beats at 120
const BEAT = 0.5;
const STEP = 0.01;
// The barline under test is bar 4's; the piece starts a little after zero,
// so it is read from the reference run's own 'bar' events (the same clock
// steps give the same grid).
const barAt = (r, n) => r.bars.find((b) => b.bar === n).time;
const pc = (midi) => ((midi % 12) + 12) % 12;
const SOURCES = new Set(['oscillator', 'buffersource']);

/** C-major triad of degree d, root in the bass, around middle C. */
const triadOf = (d) => {
  const t = degreeTones(IONIAN, d);
  return [48 + t.root, ...[...t.triad].filter((p) => p !== t.root).map((p) => 60 + p)];
};

/** Run `bars` bars, calling at(engine, now) at every step. */
async function run(bars, at = () => {}, { hidden = false, follow = false, listen = null, seed = 4242, params = PARAMS } = {}) {
  liveContexts.length = 0;
  globalThis.document = { hidden };
  try {
    const engine = engineModule.createEngine(params, { rng: seededRng(seed) });
    if (follow) engine.setJamTempo(true);
    if (listen) engine.setJamListen(listen);
    const notes = [];
    const bars_ = [];
    const jams = [];
    let ctx = null;
    let seen = 0;
    engine.on('note', (e) => {
      if (!ctx) return;
      const made = ctx.nodes.slice(seen);
      seen = ctx.nodes.length;
      if (e.live || !Number.isFinite(e.midi)) return;
      notes.push({ ...e, sources: made.filter((n) => SOURCES.has(n.kind)) });
    });
    engine.on('bar', (e) => bars_.push(e));
    engine.on('jam', (e) => jams.push(e));
    await engine.start();
    assert.ok(handTicker.size >= 1, 'the engine is not on the hand ticker');
    ctx = liveContexts[0];
    seen = ctx.nodes.length;
    for (let i = 0; i < Math.round((bars * BAR) / STEP); i++) {
      at(engine, ctx.currentTime);
      ctx.currentTime = +(ctx.currentTime + STEP).toFixed(6);
      await handTicker.tick();
    }
    engine.stop();
    return { engine, notes, bars: bars_, jams, ctx };
  } finally {
    delete globalThis.document;
  }
}

/** Sounded: some source ran for more than 20 ms. */
const heard = (n) => n.sources.some((s) => typeof s.startedAt === 'number'
  && (typeof s.stoppedAt !== 'number' || s.stoppedAt - s.startedAt > 0.02));
const heardIn = (r, track, from, to) => r.notes.filter((n) => n.track === track && heard(n)
  && n.time >= from - 1e-6 && n.time < to - 1e-6);
/**
 * A source of `track` begun before `at` and stopped there by a decision made
 * after it began AND after the player struck (`struck`): a cut Jam made.
 * The second clause matters since the mono hand-over fades over
 * MONO_HANDOVER_FADE (0.5 s): a re-strike scheduled a lookahead before the
 * player touched a key releases the note it replaces over that fade, and when
 * the fade happens to end within 0.1 s of the change it looked like a cut
 * (v0.0.317's merge). A stop decided before the player played is the piece's
 * own hand-over, faded, not Jam's answer to him.
 */
const cutAt = (r, track, at, struck) => r.notes.filter((n) => n.track === track).flatMap((n) => n.sources)
  .filter((s) => typeof s.startedAt === 'number' && s.startedAt < at - 1e-6
    && typeof s.stoppedAt === 'number' && s.stoppedAt >= at - 1e-6 && s.stoppedAt < at + 0.1
    && typeof s.stopCalledAt === 'number' && s.stopCalledAt > s.startedAt + 1e-6
    && s.stopCalledAt >= struck - 1e-6);

/** Jam on from the start; `midis` struck at `on`, let go at `off`. */
function player(midis, on, off, track = 'melody') {
  let struck = false;
  let released = false;
  return (engine, now) => {
    if (!engine.getJam().on) engine.setJam(true);
    if (!struck && now >= on - 1e-9) { for (const m of midis) engine.noteOn(track, m, 0.8); struck = true; }
    if (!released && now >= off - 1e-9) { for (const m of midis) engine.noteOff(track, m); released = true; }
  };
}

/** A degree the reference plays in none of bars 3-5, the reference, and bar 4's barline. */
async function pick(opts) {
  const reference = await run(6, () => {}, opts);
  const L = barAt(reference, 4);
  const playing = new Set([
    ...heardIn(reference, 'bass', L - BAR, L + BAR).map((n) => pc(n.midi)),
    ...heardIn(reference, 'pad', L - BAR - 0.06, L + BAR).map((n) => pc(n.midi)),
  ]);
  const d = [3, 4, 5, 1, 2, 6].find((x) => ![...degreeTones(IONIAN, x).triad].some((p) => playing.has(p)) )
    ?? [3, 4, 5, 1, 2].find((x) => !playing.has(degreeTones(IONIAN, x).root));
  assert.ok(d !== undefined, 'the reference plays every root in bars 3-4');
  return { reference, d, tones: degreeTones(IONIAN, d), L };
}

const chordTone = (tones) => (n) => tones.triad.has(pc(n.midi));

/**
 * The "bass not cut" checks bite only when a bass note is SOUNDING at the
 * change: with seed 4242 every bass note had ended before the beat Jam moved
 * on, so they passed with Jam's bass release fade removed. BASS_SEED's groove
 * holds a bass note across beat 4 of bar 3 and across beat 2 of bar 4, the
 * two changes below; heldAcross() asserts it, so a groove that stops holding
 * there fails loudly instead of going quiet. Proved: with jamMoveBass's
 * JAM.BASS_RELEASE dropped from its jamClear call, both checks fail.
 */
const BASS_SEED = 499;
// Begun before Jam decides the change (DECIDE_AHEAD, 0.2 s, before it), so a
// cut is a stop called after the note began, which is what cutAt() counts.
const heldAcross = (r, at) => r.notes.filter((n) => n.track === 'bass'
  && n.time < at - 0.25 && n.time + n.duration > at + 0.2
  && n.sources.some((s) => typeof s.startedAt === 'number' && s.startedAt < at - 0.25));

test('visible: a chord struck 50 ms before the barline moves pad and bass on the next beat, the old pad released', async () => {
  const { reference, d, tones, L } = await pick({ seed: BASS_SEED });
  assert.ok(heldAcross(reference, L + BEAT).length, 'no bass note held across the next beat: the cut check would be vacuous');
  const jam = await run(6, player(triadOf(d), L - 0.05, L + 1.2), { seed: BASS_SEED });
  // The barline itself was decided before the chord arrived: it plays the reference.
  const padOnBar = heardIn(jam, 'pad', L - 0.05, L + 0.05);
  assert.ok(padOnBar.length >= 2, 'no pad struck at the barline');
  assert.ok(padOnBar.every((n) => padOnBar.length && heardIn(reference, 'pad', L - 0.05, L + 0.05).some((m) => m.midi === n.midi)),
    'the barline\'s own pad is not the one decided before the chord arrived');
  // From the next beat: the player's chord, pad and bass.
  const padAfter = heardIn(jam, 'pad', L + BEAT - 0.05, L + BAR);
  assert.ok(padAfter.length >= 2, `the pad did not move to degree ${d} on the next beat (${padAfter.length} notes struck)`);
  assert.ok(padAfter.every(chordTone(tones) ) || padAfter.filter(chordTone(tones)).length >= 2,
    `the new pad ${padAfter.map((n) => n.midi)} is not degree ${d}`);
  const bassAfter = heardIn(jam, 'bass', L + BEAT, L + BAR);
  assert.ok(bassAfter.length >= 1, 'no bass after the next beat');
  assert.ok(bassAfter.every(chordTone(tones)), `bass ${bassAfter.map((n) => n.midi)} after the next beat is not on degree ${d}`);
  assert.ok(heardIn(jam, 'pad', L + 0.05, L + BEAT - 0.05).length === 0, 'the pad moved between the barline and the beat');
  // Released, never cut.
  assert.equal(cutAt(jam, 'pad', L + BEAT, L - 0.05).length, 0, 'the old pad was cut at the beat instead of released');
  assert.equal(cutAt(jam, 'bass', L + BEAT, L - 0.05).length, 0, 'the old bass note was cut at the beat');
  const told = jam.jams.find((e) => e.degree === d);
  assert.ok(told, 'no jam event for the chord');
  assert.ok(Math.abs(told.time - (L + BEAT)) < 1e-6, `the jam event says ${told.time}, not the beat it landed on`);
});

test('hidden tab: a chord struck 150 ms before the barline lands ON it, though the bar was planned 2.5 s earlier', async () => {
  const { reference, d, tones, L } = await pick({ hidden: true });
  const jam = await run(6, player(triadOf(d), L - 0.15, L + 1.2), { hidden: true });
  const padOnBar = heardIn(jam, 'pad', L - 0.06, L + 0.06);
  assert.ok(padOnBar.length >= 2, `${padOnBar.length} pad notes sound at the barline`);
  assert.ok(padOnBar.filter(chordTone(tones)).length >= 2, `the barline's pad ${padOnBar.map((n) => n.midi)} is not degree ${d}`);
  const old = heardIn(reference, 'pad', L - 0.06, L + 0.06).map((n) => n.midi).filter((m) => !tones.triad.has(pc(m)));
  assert.ok(old.length, 'the reference pad shares every tone with the new chord: pick another');
  assert.ok(!padOnBar.some((n) => old.includes(n.midi)), 'the reference chord still sounds at the barline');
  const bass = heardIn(jam, 'bass', L, L + BAR);
  assert.ok(bass.length >= 1 && bass.every(chordTone(tones)), `bass ${bass.map((n) => n.midi)} in the bar is not on degree ${d}`);
});

for (const hidden of [false, true]) {
  test(`${hidden ? 'hidden' : 'visible'}: a chord changed mid-bar moves pad and bass on the next beat, released and never cut`, async () => {
    const { reference, d, tones, L } = await pick({ hidden, seed: BASS_SEED });
    // Struck just after the beat before one a bass note is held across, so
    // the bass moves while that note is sounding (beat 3 or 4 of bar 3).
    const beat = [L - 2 * BEAT, L - BEAT].find((t) => heldAcross(reference, t).length);
    assert.ok(beat !== undefined, 'no bass note held across beat 3 or 4 of bar 3: the cut check would be vacuous');
    const struck = beat - BEAT + 0.01;
    const jam = await run(6, player(triadOf(d), struck, struck + 2.5), { hidden, seed: BASS_SEED });
    const before = (r) => heardIn(r, 'bass', L - BAR, struck).map((n) => [n.midi, +n.time.toFixed(4)]);
    assert.deepEqual(before(jam), before(reference), 'the bass moved before the chord was played');
    const told = jam.jams.find((e) => e.degree === d);
    assert.ok(told, 'no jam event for the chord');
    const change = told.time;
    assert.ok(change > struck && change <= struck + BEAT + 1e-6, `the bass moved at ${change}, not on the beat after ${struck}`);
    assert.ok(Math.abs(change - beat) < 1e-6, `the bass moved at ${change}, not at ${beat}, where its note is held`);
    assert.ok(change < L - 1e-6, 'the bass waited for the barline');
    const moved = heardIn(jam, 'bass', change, L);
    assert.ok(moved.length >= 1, 'no bass between the next beat and the barline');
    assert.ok(moved.every(chordTone(tones)), `bass ${moved.map((n) => n.midi)} after the next beat is not on degree ${d}`);
    assert.equal(cutAt(jam, 'bass', change, struck).length, 0, 'the bass note sounding at the change was cut, not released');
    // The pad: as the reference until the beat, the player's chord from it.
    const padIn = (r) => heardIn(r, 'pad', L - BAR - 0.06, change - 0.06).map((n) => n.midi);
    assert.deepEqual(padIn(jam), padIn(reference), 'the pad changed before the beat');
    const padNow = heardIn(jam, 'pad', change - 0.06, L + BAR).sort((a, b) => a.time - b.time);
    assert.ok(padNow.length >= 3 && Math.abs(padNow[0].time - change) < 1e-6, `the pad moved at ${padNow[0]?.time}, not ${change}`);
    assert.ok(padNow.every(chordTone(tones)), `the pad ${padNow.map((n) => n.midi)} is not degree ${d}`);
    assert.equal(cutAt(jam, 'pad', change, struck).length, 0, 'the old pad was cut at the beat, not released');
  });
}

for (const beats of [null, 1]) {
  test(`hidden tab, a chord outside the key${beats ? ', chords in beats' : ''}: every track is on it from the next beat, though the next bars are booked`, async () => {
    const on = { state: 'on', dissonance: 0 };
    const params = {
      ...PARAMS, complexity: 0.8, harmony: { rhythm: 1, ...(beats ? { beats } : {}) },
      tracks: { ...PARAMS.tracks, pad: on, bass: on, melody: on, arp: on, texture: on },
    };
    const DB7 = [49, 53, 56, 59];
    const scale = new Set(engineModule.chordScale('ionian', 1, '7').map(pc));
    const tones = new Set(DB7.map(pc));
    const sounded = {};
    for (const seed of [1, 2, 3]) {
      const struck = 5 * BAR + BEAT + 0.05;
      const jam = await run(8, player(DB7, struck, 100), { hidden: true, seed, params });
      const change = jam.jams.find((e) => e.name === 'Db7')?.time;
      assert.ok(change > struck && change <= struck + BEAT + 0.11, `it landed at ${change}`);
      for (const n of jam.notes.filter((x) => heard(x) && x.time >= change - 0.02 && x.time < 8 * BAR)) {
        const allowed = ['pad', 'bass', 'arp'].includes(n.track) ? tones : scale;
        assert.ok(allowed.has(pc(n.midi)), `seed ${seed}: ${n.track} ${n.midi} at ${n.time.toFixed(2)}, ${n.source}`);
        sounded[n.track] = (sounded[n.track] ?? 0) + 1;
      }
    }
    for (const track of ['pad', 'bass', 'melody', 'arp', 'texture']) assert.ok(sounded[track] > 2, `${track} played ${sounded[track] ?? 0} notes`);
  });
}

test('listening for a melody, a mid-bar chord does not move the band before the barline', async () => {
  const { reference, d, L } = await pick({});
  const struck = L - BAR + BEAT + 0.01;
  const jam = await run(5, player(triadOf(d), struck, struck + 2.5), { listen: 'melody' });
  const line = (r) => heardIn(r, 'bass', L - BAR, L).map((n) => [n.midi, +n.time.toFixed(4)]);
  assert.deepEqual(line(jam), line(reference), 'the bass moved mid-bar while listening for a melody');
});

test('a legato line whose note changes just after the barline is still heard as a line, not as chords', async () => {
  const { L } = await pick({});
  // C D E F G A ... a crotchet apart, legato (the next struck before the last
  // let go), the changes falling a few ms after each barline: a wind player
  // a hair late. Listening on Auto.
  const line = [60, 62, 64, 65, 67, 69, 71, 72];
  let k = 0;
  const jam = await run(7, (engine, now) => {
    if (!engine.getJam().on) engine.setJam(true);
    const t = L - 3 * BAR + 0.04 + k * BEAT;
    if (now >= t - 1e-9 && t < L + 2 * BAR) {
      const m = line[k % line.length];
      engine.noteOn('melody', m, 0.8);
      if (k > 0) engine.noteOff('melody', line[(k - 1) % line.length]);
      k += 1;
    }
  });
  const heardAs = jam.jams.filter((e) => e.following).map((e) => e.listen);
  assert.ok(heardAs.length >= 1, 'the band never followed the line');
  assert.ok(heardAs.every((l) => l === 'melody'), `the line was heard as ${JSON.stringify(heardAs)}`);
});

for (const listen of ['melody', 'auto']) {
  test(`listening for a melody (${listen}): a line landing 30 ms after each barline for 8 bars never re-strikes a sounding pad`, async () => {
    const { L } = await pick({});
    const start = L - 3 * BAR;
    const line = [60, 64, 67, 65, 62, 69, 71, 72, 67, 64, 60, 62];
    let k = 0;
    const jam = await run(12, (engine, now) => {
      if (!engine.getJam().on) engine.setJam(true);
      const t = start + 0.03 + k * BEAT;
      if (now >= t - 1e-9 && k < 8 * 4) {
        engine.noteOn('melody', line[k % line.length], 0.8);
        if (k > 0) engine.noteOff('melody', line[(k - 1) % line.length]);
        k += 1;
      }
    }, { listen: listen === 'auto' ? null : listen });
    const lines = jam.bars.map((b) => b.time);
    const onBarline = (t) => lines.some((b) => Math.abs(t - b) < 0.06);
    const restruck = jam.notes.filter((n) => n.track === 'pad' && n.source === 'jam' && heard(n) && !onBarline(n.time));
    assert.equal(restruck.length, 0, `the pad was re-struck mid-bar ${restruck.length} time(s): ${restruck.map((n) => n.time.toFixed(2))}`);
    assert.ok(jam.jams.some((e) => e.following), 'the band never followed the line');
  });
}

/** Crotchets on middle C, `lag` seconds behind the band's opening grid (bar 0 at `start`). */
function behind(lag, start) {
  let k = 0;
  return (engine, now) => {
    if (!engine.getJam().on) engine.setJam(true);
    const t = start + k * BEAT + lag;
    if (now >= t - 1e-9) {
      engine.noteOff('melody', 60);
      engine.noteOn('melody', 60, 0.8);
      k += 1;
    }
  };
}

test('Follow my tempo: a player 40 ms behind pulls the barlines later, at most 20 ms a bar, never past them', async () => {
  const start = barAt(await run(1), 0);
  const r = await run(14, behind(0.04, start), { follow: true });
  const gaps = r.bars.slice(1).map((b, i) => b.time - r.bars[i].time);
  assert.ok(gaps.length >= 12, `${gaps.length} bars`);
  for (const [i, g] of gaps.entries()) {
    assert.ok(g >= BAR - 1e-6 && g <= BAR + 0.02 + 1e-6, `bar ${i + 1} lasted ${g.toFixed(4)} s: a nudge past 20 ms, or the wrong way`);
  }
  const shift = r.bars[r.bars.length - 1].time - (r.bars.length - 1) * BAR - r.bars[0].time;
  assert.ok(shift > 0.025, `the band moved ${shift.toFixed(4)} s toward a player 40 ms behind`);
  assert.ok(shift < 0.05, `the band moved ${shift.toFixed(4)} s, past the player`);
  assert.ok(r.bars.every((b, i) => i === 0 || b.bar === r.bars[i - 1].bar + 1), 'the bar count broke');
});

test('Follow my tempo off: the same player moves no barline', async () => {
  const r = await run(10, behind(0.04, barAt(await run(1), 0)));
  const gaps = r.bars.slice(1).map((b, i) => b.time - r.bars[i].time);
  assert.ok(gaps.every((g) => Math.abs(g - BAR) < 1e-6), `the grid moved: ${gaps.map((g) => g.toFixed(4))}`);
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
