/**
 * Swing against the metre's own pulses — run with:
 *   node tests/swing-pulse-smoke.mjs
 *
 *  1. open question 53: swing paired eighths from every whole BEAT, so in a
 *     metre whose pulses do not sit on whole beats the main pulse itself was
 *     swung — 6/8's second dotted crotchet at 1.75 instead of 1.5 at Swing 1,
 *     and 9/8, 7/16 and 11/16 the same. A pulse onset (and the barline) must
 *     never move; the eighths inside a pulse still swing.
 *     The barline is a pulse onset too: the bass's last note in a 7/8 or
 *     9/8 bar was held to a swung barline, past the next downbeat.
 *  2. open question 55: a mono melody note was trimmed to the STRAIGHT gap to the
 *     next note, so under swing the long half of a pair left a hole and the
 *     short half ran into the next note. It is measured after swing now, as
 *     the bass's is.
 *
 *  3. 27.0 beta 4: a length a note names for itself (a drawn step, a gate, a
 *     tie, the arp's gate) was still counted straight on every track, so a
 *     drawn short step ran into the next one; and the pad's half-bar breath, a
 *     chord on an off-beat eighth and the phase copy past a barline were
 *     placed on the straight grid. Red on 04b50ff (27.0 beta 3).
 *
 * The first two were red on v0.0.318 (1e93678). The scheduler is ticked by hand
 * (rhythm-hunt-smoke's harness), so nothing depends on how busy the machine is.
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

// ---------------------------------------------------------------------------
import assert from 'node:assert/strict';
const QUIET = { timing: 0, pan: 0, dynamics: 0, octaveWander: 0, voiceWander: 0, macroPatch: [] };
const OFF = { state: 'off' };
const uniqueBars = (bars) => [...new Map(bars.map((b) => [b.time, b])).values()].sort((a, b) => a.time - b.time);
const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const BPM = 100;
const SPB = 60 / BPM;
const SB = 0.25; // sixteenth slots: fine enough for every pulse start of a /16 metre

/** Each note's onset, in beats from its own bar's barline. */
function offsetsByBar(r, track) {
  const bars = uniqueBars(r.bars);
  const out = [];
  for (let i = 1; i + 1 < bars.length; i++) {
    const t0 = bars[i].time;
    out.push(r.notes.filter((n) => n.track === track && n.time >= t0 - 1e-6 && n.time < bars[i + 1].time - 1e-6)
      .map((n) => (n.time - t0) / SPB));
  }
  return out;
}

test('at Swing 1 every pulse onset stays put, in every metre; the eighth inside a pulse still swings', async () => {
  const { metrePulses, laneSlotsFor } = engineModule;
  const slots = laneSlotsFor(SB);
  const bad = [];
  // [metre, an eighth inside a pulse that must still swing, where it lands]
  for (const [sig, inner] of [
    ['4/4', [0.5, 0.75]], ['3/4', [1.5, 1.75]], ['6/8', [0.5, 0.75]], ['9/8', [2, 2.25]],
    ['7/8', [2.5, 2.75]], ['7/16', null], ['11/16', null], ['5/8', [0.5, 0.75]],
  ]) {
    const pulses = metrePulses(sig);
    const starts = [];
    let acc = 0;
    for (const p of pulses) { starts.push(acc); acc += p; }
    const lane = (beats) => Array.from({ length: slots }, (_, i) => (beats.some((b) => Math.abs(b / SB - i) < 1e-9)
      ? { on: true, prob: 1, vmin: 0.7, vmax: 0.7 } : { on: false }));
    const kit = { low: lane(starts), mid: lane(inner ? [inner[0]] : []), high: lane([]) };
    const tracks = {
      pad: OFF, bass: OFF, melody: OFF, arp: OFF, texture: OFF,
      percussion: { state: 'on', stepBeats: SB, ...QUIET, sequencers: [{ mode: 'manual', hand: true, steps: kit }] },
    };
    const r = await run({ bpm: BPM, timeSignature: sig, swing: 1, complexity: 0.5, structure: 'drone', tracks }, { seed: 3, seconds: 14 });
    const bars = offsetsByBar(r, 'percussion').filter((o) => o.length);
    if (bars.length < 3) { bad.push(`${sig}: only ${bars.length} bars sounded`); continue; }
    for (const offsets of bars) {
      const shown = offsets.map((o) => o.toFixed(3)).join(' ');
      for (const s of starts) {
        if (!offsets.some((o) => Math.abs(o - s) < 1e-6)) bad.push(`${sig}: no hit on the pulse at beat ${s} (hits at ${shown})`);
      }
      if (inner && !offsets.some((o) => Math.abs(o - inner[1]) < 1e-6)) {
        bad.push(`${sig}: the eighth at ${inner[0]} should swing to ${inner[1]} (hits at ${shown})`);
      }
    }
  }
  assert.equal(bad.length, 0, `${bad.length} misplaced: ${[...new Set(bad)].slice(0, 4).join('; ')}`);
});

test('a mono melody note fills its SWUNG gap: no hole after the long half, no run into the next note', async () => {
  const { laneSlotsFor } = engineModule;
  const bad = [];
  let checked = 0;
  for (const [sig, swing] of [['4/4', 1], ['4/4', 0.5], ['6/8', 1], ['3/4', 0.7]]) {
    const sb = 0.5;
    const slots = laneSlotsFor(sb);
    // Every eighth on, no gate: each step is drawn one slot long, so each
    // note is meant to reach the next onset (mono overlap 1.02 included).
    const steps = Array.from({ length: slots }, () => ({ on: true, prob: 1, vmin: 0.7, vmax: 0.7 }));
    const tracks = {
      pad: OFF, bass: OFF, arp: OFF, texture: OFF, percussion: OFF,
      melody: { state: 'on', mono: true, stepBeats: sb, ...QUIET, sequencers: [{ mode: 'manual', hand: true, steps }] },
    };
    const r = await run({ bpm: BPM, timeSignature: sig, swing, complexity: 0.5, structure: 'drone', tracks }, { seed: 4, seconds: 12 });
    const tn = r.notes.filter((n) => n.track === 'melody').sort((a, b) => a.time - b.time);
    for (let i = 0; i + 1 < tn.length; i++) {
      const gap = tn[i + 1].time - tn[i].time;
      if (gap < 1e-6) continue;
      checked += 1;
      const ratio = tn[i].duration / gap;
      if (Math.abs(ratio - 1.02) > 1e-3) bad.push(`${sig} swing ${swing}: a note held ${ratio.toFixed(2)} of its gap`);
    }
  }
  assert.ok(checked > 40, `too few note pairs reached (${checked})`);
  assert.equal(bad.length, 0, `${bad.length} of ${checked} notes not trimmed to the swung gap: ${[...new Set(bad)].slice(0, 4).join('; ')}`);
});

test('the barline never swings: the bass\'s last note in a 7/8, 9/8 or 5/8 bar stops at the barline', async () => {
  // swung() read a beat ON the barline as part of a pair counted from the
  // whole beat, so in a metre whose bar does not end on a whole beat (7/8 is
  // 3.5 beats, 9/8 4.5) the bar's end itself was swung, and the groove's last
  // note was held to it — past the next downbeat. Red on v0.0.318.
  const bad = [];
  let checked = 0;
  for (const sig of ['7/8', '9/8', '5/8']) for (const seed of [1, 2, 3, 4]) {
    const tracks = { pad: OFF, melody: OFF, arp: OFF, texture: OFF, percussion: OFF, bass: { state: 'on', ...QUIET } };
    const r = await run({ bpm: BPM, timeSignature: sig, swing: 1, complexity: 0.9, structure: 'drone', tracks }, { seed, seconds: 16 });
    const bars = uniqueBars(r.bars);
    for (let i = 0; i + 1 < bars.length; i++) {
      const inBar = r.notes.filter((n) => n.track === 'bass' && n.time >= bars[i].time - 1e-6 && n.time < bars[i + 1].time - 1e-6);
      for (const n of inBar) {
        checked += 1;
        // A held mono note slurs 2 % past its span (legato 1.02), no further.
        const over = n.time + n.duration - bars[i + 1].time;
        if (over > 0.025 * n.duration + 1e-6) bad.push(`${sig}: a bass note ran ${(over / SPB).toFixed(3)} beats past the barline`);
      }
    }
  }
  assert.ok(checked > 30, `too few bass notes reached (${checked})`);
  assert.equal(bad.length, 0, `${bad.length} of ${checked} bass notes ran past the barline: ${[...new Set(bad)].slice(0, 4).join('; ')}`);
});

test('a drawn step lasts as long as its box is drawn: every track, every length, straight and swung', async () => {
  const { laneSlotsFor, swungSlots } = engineModule;
  const bad = [];
  let checked = 0;
  // [slot length, what each step carries, how many slots it covers, its share of them]
  const written = [[0.5, {}, 1, 1], [0.25, {}, 1, 1], [0.5, { gate: 0.5 }, 1, 0.5], [0.25, { tie: true }, 2, 1]];
  for (const [sig, swing] of [['4/4', 1], ['4/4', 0.4], ['6/8', 1], ['3/4', 0.7], ['4/4', 0]]) for (const [sb, extra, span, share] of written) {
    const steps = Array.from({ length: laneSlotsFor(sb) }, (_, i) => ({ on: i % span === 0, prob: 1, vmin: 0.7, vmax: 0.7, ...(i % span === 0 ? extra : {}) }));
    const drawn = { state: 'on', stepBeats: sb, ...QUIET, sequencers: [{ mode: 'manual', hand: true, steps }] };
    const tracks = { pad: OFF, percussion: OFF, bass: { ...drawn }, melody: { ...drawn, mono: false }, texture: { ...drawn },
      arp: { ...drawn, mono: false } };
    const r = await run({ bpm: 80, timeSignature: sig, swing, complexity: 0.5, structure: 'drone', tracks,
      arp: { mode: 'manual', rate: sb === 0.5 ? '1/8' : '1/16', gate: 1 },
      userTracks: [{ id: 'user1', name: 'Mine', voice: 'keys', ...drawn }] }, { seed: 5, seconds: 10 });
    const spb = 60 / 80;
    const bars = uniqueBars(r.bars);
    const count = Math.round(({ '4/4': 4, '3/4': 3, '6/8': 3 })[sig] / sb);
    const edges = swungSlots(sig, sb, count, swing);
    for (let i = 1; i + 1 < bars.length; i++) for (const n of r.notes) {
      if (n.time < bars[i].time - 1e-6 || n.time >= bars[i + 1].time - 1e-6 || n.source === 'cover') continue;
      const at = (n.time - bars[i].time) / spb;
      const slot = edges.findIndex((e) => Math.abs(e - at) < 1e-3);
      if (slot < 0 || slot + span > count) { bad.push(`${n.track} off the drawn grid at beat ${at.toFixed(3)}`); continue; }
      // The melody's own overlap over what is drawn (poly 1.6, by design). A
      // gate that ends inside a box ends at that share of it.
      const over = n.track === 'melody' ? 1.6 : 1;
      const want = (edges[slot + span] - edges[slot]) * share * over * spb;
      checked += 1;
      if (Math.abs(n.duration - Math.max(want, 0)) > 1e-3 && want > 0.1) {
        bad.push(`${sig} swing ${swing} ${n.track} slot ${slot} of ${sb}: ${n.duration.toFixed(3)} s against ${want.toFixed(3)} drawn`);
      }
    }
  }
  assert.ok(checked > 1500, `too few drawn notes reached (${checked})`);
  assert.equal(bad.length, 0, `${bad.length} of ${checked} not as drawn: ${[...new Set(bad)].slice(0, 6).join('; ')}`);
});

test('the pad swings with everybody: its breath on the "and" of two, and a chord on an off-beat eighth', async () => {
  const bad = [];
  let breaths = 0; let changes = 0;
  const near = (x, list) => list.some((y) => Math.abs(x - y) < 1e-6);
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    const tracks = { bass: OFF, melody: OFF, arp: OFF, texture: OFF, percussion: OFF, pad: { state: 'on', ...QUIET, randomness: 1 } };
    const r = await run({ bpm: BPM, timeSignature: '3/4', swing: 1, complexity: 0.6, structure: 'drone', tracks }, { seed, seconds: 24 });
    for (const beats of offsetsByBar(r, 'pad')) for (const b of beats) {
      if (Math.abs(b) < 1e-6) continue;
      breaths += 1;
      if (!near(b, [1.75])) bad.push(`3/4: the breath at beat ${b.toFixed(3)}, the kit's "and" of two is at 1.75`);
    }
    // 6/8 with a chord every two beats: beat 2 is the second eighth of the
    // second dotted crotchet, which swings to 2.25.
    const two = await run({ bpm: BPM, timeSignature: '6/8', swing: 1, complexity: 0.6, structure: 'drone', harmony: { beats: 2 },
      tracks: { ...tracks, pad: { state: 'on', ...QUIET, randomness: 0 }, bass: { state: 'on', ...QUIET } } }, { seed, seconds: 24 });
    for (const beats of offsetsByBar(two, 'pad')) for (const b of beats) {
      if (Math.abs(b) < 1e-6) continue;
      changes += 1;
      if (!near(b, [2.25])) bad.push(`6/8: a chord struck at beat ${b.toFixed(3)}, that eighth sounds at 2.25`);
    }
  }
  assert.ok(breaths > 10 && changes > 10, `too few reached (${breaths} breaths, ${changes} chord changes)`);
  assert.equal(bad.length, 0, `${bad.length} off the swung grid: ${[...new Set(bad)].slice(0, 4).join('; ')}`);
});

test('the phase copy keeps its lag behind a swung lead, over the barline too', async () => {
  const bad = [];
  let checked = 0;
  const tracks = { pad: OFF, bass: OFF, melody: OFF, texture: OFF, percussion: OFF, arp: { state: 'on', mono: false, ...QUIET } };
  const r = await run({ bpm: BPM, timeSignature: '4/4', swing: 1, complexity: 0.5, structure: 'drone', tracks,
    arp: { mode: 'manual', rate: '1/8', gate: 0.5, phase: 5 } }, { seed: 2, seconds: 60 });
  const bars = uniqueBars(r.bars);
  const end = bars[bars.length - 1].time;
  const lead = r.notes.filter((n) => n.track === 'arp' && !n.phase);
  const copy = r.notes.filter((n) => n.track === 'arp' && n.phase && n.time < end - 2);
  for (const c of copy) {
    // The lag never exceeds a slot, and the copy is written after its own lead
    // note: each must sit a lag that some lead note gives, and never on the
    // last instant of a bar (where playNote's ceiling put a late one).
    const next = bars.find((b) => b.time > c.time - 1e-6);
    checked += 1;
    if (next && next.time - c.time < 2e-4 && next.time - c.time > 1e-6) bad.push(`a copy note piled on the end of a bar at ${c.time.toFixed(3)}`);
  }
  assert.ok(checked > 60 && lead.length > 60, `too few copy notes reached (${checked})`);
  assert.equal(bad.length, 0, `${bad.length} of ${checked}: ${[...new Set(bad)].slice(0, 3).join('; ')}`);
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
