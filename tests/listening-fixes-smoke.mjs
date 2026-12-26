/**
 * The faults the listening review by numbers found, held fixed.
 * Run with:  node tests/listening-fixes-smoke.mjs
 * The review itself: scripts/listening-by-numbers.mjs, docs/listening-by-numbers.md.
 *
 *  1. A hidden genre keeps the instruments it names. With no voice rule, a
 *     track's Randomness swapped its voice for any other in the bank, one draw
 *     a bar, so five minutes into Lofi Beats the worn tape played 4-19% of the
 *     melody and the vinyl hiss was usually some pitched texture instead.
 *  2. Breathe ("One chord...") and Far Rain ("...over one low held chord")
 *     play one chord. They walked three or four.
 *  3. Breathe never leaves a breath out: its pad sounds in every bar pair.
 *  4. Night Shift's tick can be heard at all: its steps were written at
 *     velocities of 0.09-0.2, and loudness goes with the square.
 *  5. The tracks that make Lofi Beats what it is are not buried: chords, tune
 *     and kit sat about 20 LU under the sub bass.
 *  6. Play is followed by sound. The pad could rest on a piece's first chord
 *     while it was the only track in: 40 of 576 starts, up to nine seconds.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installHandTicker } from './fixtures/hand-ticker.mjs';

const noop = () => {};
const param = (value) => {
  const p = { value };
  const set = (v) => { p.value = v; return p; };
  return Object.assign(p, { setValueAtTime: set, linearRampToValueAtTime: set, exponentialRampToValueAtTime: set, setTargetAtTime: set,
    setValueCurveAtTime: () => p, cancelScheduledValues: () => p, cancelAndHoldAtTime: () => p });
};
const node = () => {
  const n = { connect: noop, disconnect: noop, start: noop, stop: noop, setPeriodicWave: noop, addEventListener: noop, fftSize: 2048, frequencyBinCount: 1024,
    getByteTimeDomainData: noop, getByteFrequencyData: noop, getFloatTimeDomainData: noop };
  for (const key of ['gain', 'frequency', 'detune', 'Q', 'pan', 'delayTime', 'playbackRate', 'offset', 'threshold', 'knee', 'ratio', 'attack', 'release']) n[key] = param(1);
  return n;
};
let live = null;
class SilentContext {
  constructor() { this.currentTime = 0; this.sampleRate = 44100; this.state = 'running'; this.destination = node(); live = this; }
  createPeriodicWave() { return {}; }
  createBuffer(channels, length, sampleRate) {
    const data = Array.from({ length: channels }, () => new Float32Array(length));
    return { numberOfChannels: channels, length, sampleRate, getChannelData: (i) => data[i] };
  }
  resume() { return Promise.resolve(); }
  suspend() { return Promise.resolve(); }
}
for (const kind of ['Gain', 'Oscillator', 'BiquadFilter', 'StereoPanner', 'Panner', 'Convolver', 'Delay', 'DynamicsCompressor', 'Analyser',
  'BufferSource', 'ConstantSource', 'WaveShaper', 'ChannelMerger', 'ChannelSplitter']) SilentContext.prototype[`create${kind}`] = node;
globalThis.AudioContext = SilentContext;
globalThis.document = { hidden: true, addEventListener: noop };

const ticker = installHandTicker();
const { createEngine } = await import('../src/scripts/ambient-engine.js');
const { compileGenre } = await import('../src/scripts/genre-compiler.js');
const read = (path) => JSON.parse(readFileSync(new URL(`../src/data/${path}`, import.meta.url), 'utf8'));
const presets = read('factory-presets.json');
const presetParams = (slug) => structuredClone(presets.find((p) => p.slug === slug).params);

/** Park-Miller, warmed past its first correlated draws. */
const seeded = (seed) => {
  let s = (seed * 7919 + 104729) % 2147483647;
  const next = () => ((s = (s * 48271) % 2147483647) / 2147483647);
  for (let i = 0; i < 12; i++) next();
  return next;
};

async function play(params, seed, seconds) {
  const engine = createEngine(params, { rng: seeded(seed) });
  const out = { notes: [], chords: new Set(), bars: [] };
  let voices = {};
  engine.on('bar', (e) => { out.bars.push(e.time); voices = engine.getResolved().tracks; });
  engine.on('note', (e) => out.notes.push({ ...e, voice: voices[e.track]?.voice }));
  engine.on('chord', (e) => out.chords.add(e.name));
  await engine.start();
  assert.ok(ticker.size >= 1, 'the engine is not on the hand ticker');
  for (let t = 0; t < seconds; t += 0.5) { live.currentTime += 0.5; await ticker.tick(); }
  engine.stop();
  return out;
}

const HIDDEN = ['acid-jazz', 'ambient', 'bossa', 'cinematic', 'deep-house', 'downtempo', 'lofi-beats', 'minimalism', 'new-age', 'soul-groove'];
const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('three minutes in, every hidden genre is still on the instruments it names', async () => {
  const strayed = [];
  for (const slug of HIDDEN) {
    const genre = read(`genres/${slug}.json`);
    const params = compileGenre(genre, { rng: seeded(11) });
    const { notes } = await play(params, 12, 180);
    assert.ok(notes.length > 60, `${slug}: too little played to judge`);
    for (const [id, spec] of Object.entries(genre.essence.instrumentation.perTrack)) {
      const own = notes.filter((n) => n.track === id);
      const right = own.filter((n) => n.voice === spec.voice).length;
      if (own.length && right < own.length) strayed.push(`${slug} ${id}: ${Math.round((100 * right) / own.length)}% on ${spec.voice}`);
    }
  }
  assert.deepEqual(strayed, []);
});

test('a genre\'s own voice rule is never one the page would carry into the next genre as the listener\'s', () => {
  // index.astro applyGenre: Chance exactly 0 means "yours", and Next keeps it.
  for (const slug of HIDDEN) {
    for (const [id, spec] of Object.entries(read(`genres/${slug}.json`).essence.instrumentation.perTrack)) {
      if (spec.voiceRule) assert.notEqual(spec.voiceRule.chance, 0, `${slug} ${id}`);
    }
  }
});

test('Breathe and Far Rain play the one chord their descriptions promise', async () => {
  for (const slug of ['breathe', 'far-rain']) {
    for (const seed of [1, 2, 3]) {
      const { chords } = await play(presetParams(slug), seed, 180);
      assert.equal(chords.size, 1, `${slug} seed ${seed} played ${[...chords].join(' ')}`);
    }
  }
});

test('Breathe never leaves a breath out: the pad is struck in every pair of bars', async () => {
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    const { notes, bars } = await play(presetParams('breathe'), seed, 180);
    const pad = notes.filter((n) => n.track === 'pad');
    for (let b = 0; b + 2 < bars.length; b += 2) {
      assert.ok(pad.some((n) => n.time >= bars[b] - 0.1 && n.time < bars[b + 2] - 0.1), `seed ${seed}: no breath in bars ${b + 1}-${b + 2}`);
    }
  }
});

test('Night Shift\'s tick is struck hard enough to exist', async () => {
  const { notes } = await play(presetParams('night-shift'), 1, 90);
  const ticks = notes.filter((n) => n.track === 'percussion');
  assert.ok(ticks.length > 10, 'the kit did not play');
  const softest = Math.min(...ticks.map((n) => n.velocity));
  assert.ok(softest >= 0.4, `softest tick at velocity ${softest.toFixed(2)}`);
});

test('Lofi Beats: chords, tune and kit stand above the sub bass on the Level dials', () => {
  // Measured, not a rule of thumb: at Level parity they were 19-22 LU under it.
  const t = read('genres/lofi-beats.json').essence.instrumentation.perTrack;
  for (const id of ['pad', 'melody', 'percussion']) assert.ok(t[id].level >= 2 * t.bass.level, `${id} ${t[id].level} against bass ${t.bass.level}`);
});

test('no piece opens on silence: the pad never rests on the first chord', async () => {
  const late = [];
  for (const id of ['synthwave', 'techno-tools', 'lofi-beats', 'ambient']) {
    const genre = read(`genres/${id}.json`);
    for (let seed = 1; seed <= 24; seed++) {
      const params = compileGenre(genre, { rng: seeded(seed) });
      const pad = params.tracks.pad;
      if (pad.state === 'off') continue;
      const { notes, bars } = await play({ ...params, tracks: { ...params.tracks, pad: { ...pad, state: 'on', randomness: 1 } } }, seed, 4);
      if (!notes.some((n) => n.track === 'pad' && n.time < bars[0] + 0.5)) late.push(`${id}/${seed}`);
    }
  }
  assert.deepEqual(late, [], 'the pad rested on the opening chord');
});

test('an arp that is On plays: one empty draw does not silence it for the whole piece', async () => {
  // Machine Tools, a drone at low Energy: seed 17's mask had no step in the bar.
  const silent = [];
  for (let seed = 1; seed <= 24; seed++) {
    const params = compileGenre(read('genres/techno-tools.json'), { rng: seeded(seed) });
    if (params.tracks.arp.state !== 'on') continue;
    const { notes } = await play(params, seed, 60);
    if (!notes.some((n) => n.track === 'arp')) silent.push(seed);
  }
  assert.deepEqual(silent, [], 'arps switched On that never played');
});

let failures = 0;
for (const [name, fn] of tests) {
  try { await fn(); console.log(`ok   ${name}`); } catch (error) { failures += 1; console.error(`FAIL ${name}\n     ${error.message}`); }
}
console.log(`\n${tests.length - failures}/${tests.length} passed`);
process.exit(failures ? 1 : 0);
