/**
 * The engine's leftovers from the owner's listening test (2026-12-15), each
 * measured at the engine (2026-12-18, fix/engine-leftovers).
 *
 *   node tests/engine-leftovers-smoke.mjs
 *
 * 1. Nothing stops instantaneously while it is sounding. A MONO track's note
 *    re-struck over (releaseMono) and every note still sounding when Play is
 *    pressed during an ending went through the voices' 50 ms cancel: a cut.
 *    Every cancel the engine sends either path now carries a fade, the mono
 *    hand-over's MONO_HANDOVER_FADE (a crossfade, 16 dB per 100 ms) and
 *    Play-during-ending's Stop fade. The render itself is
 *    tests/onset-render.mjs's (mono hand-over row) and
 *    tests/finish-outro-render-drive.mjs's (Finish then Play).
 * 2. A Change re-draw of the bass groove changes ONLY the bass: the groove
 *    draws from its own stream, so the piece's rng (pad, chords, melody,
 *    texture, arp, kit) is the same note for note whether the re-draw fires
 *    or not.
 * 3. Change at Never holds a track the player ADDS too: it is born held, so
 *    the piece stays held (pieceHeld) — no new section, no new chord loop.
 * 4. A texture marked Continuous (Far Rain's rain) never leaves a gap, at
 *    any Energy, and is quieter rather than absent at low Energy.
 * 5. The bass's groove-fifth is never off the mode at Dissonance 0 (the two
 *    pentatonic presets played a perfect fifth the mode does not have).
 *
 * The scheduler is ticked by hand (fixtures/hand-ticker.mjs).
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installHandTicker } from './fixtures/hand-ticker.mjs';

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

const engineModule = await import('../src/scripts/ambient-engine.js');
const { compileGenre } = await import('../src/scripts/genre-compiler.js');
const { complexityFromEnergy } = await import('../src/scripts/energy-map.js');

const seededRng = (seed) => () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
const builtEngines = [];
const repoFile = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const genreParams = (slug) => compileGenre(JSON.parse(repoFile(`src/data/genres/${slug}.json`)), { rng: seededRng(3) });
const presetParams = (slug) => structuredClone(JSON.parse(repoFile('src/data/factory-presets.json')).find((p) => p.slug === slug).params);

// The Change dial's own mapping (index.astro changeRandomnessFromT /
// changeRepetitionFromT): Never is the bottom 8% of travel.
const CHANGE_DETENT = 0.08;
const changeRandomness = (t) => (t <= CHANGE_DETENT ? 0 : 0.15 + 0.7 * ((t - CHANGE_DETENT) / (1 - CHANGE_DETENT)));
const changeRepetition = (t) => (t <= CHANGE_DETENT ? 0.9
  : Math.min(1, Math.max(0, 0.85 - 0.7 * ((t - CHANGE_DETENT) / (1 - CHANGE_DETENT)))));
function atChange(params, t) {
  const r = changeRandomness(t);
  for (const id of Object.keys(params.tracks)) {
    params.tracks[id].randomness = r;
    params.tracks[id].hold = r === 0;
  }
  params.repetition = changeRepetition(t);
  return params;
}

/**
 * Play `params` for `seconds` and hand every note and every bar's resolved
 * state to the callbacks. Hidden-tab clock (0.5 s steps), one hand tick a step.
 */
async function play(params, { seed, seconds, onNote = () => {}, onBar = () => {}, onEngine = () => {}, stop = true }) {
  globalThis.document = { hidden: true, addEventListener() {} };
  try {
    const engine = engineModule.createEngine(params, { rng: seededRng(seed) });
    builtEngines.push(engine);
    onEngine(engine);
    const barSeconds = (60 / engine.getParams().bpm) * 4;
    engine.on('note', (note) => onNote(note, barSeconds));
    engine.on('bar', () => onBar(engine.getResolved()));
    await engine.start();
    assert.ok(handTicker.size > 0, 'the engine must be on the hand ticker');
    const steps = Math.ceil(seconds / 0.5);
    for (let i = 0; i < steps; i++) {
      for (const ctx of liveContexts) ctx.currentTime += 0.5;
      await handTicker.tick();
    }
    if (stop) engine.stop();
    return barSeconds;
  } finally {
    delete globalThis.document;
  }
}


const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const release = () => { for (const made of builtEngines) if (made.running) made.stop(); builtEngines.length = 0; liveContexts.length = 0; };

// ---------------------------------------------------------------------------
// 1 — the 50 ms cancel is gone from the mono hand-over and Play-during-ending
// ---------------------------------------------------------------------------

const voicesModule = await import('../src/scripts/engine-voices.js');
/** Every cancel the engine sends, recorded by wrapping each voice's handle. */
const cancels = [];
for (const [track, family] of Object.entries(voicesModule.VOICES)) {
  for (const [id, voice] of Object.entries(family)) {
    if (!voice || typeof voice.play !== 'function') continue;
    const play0 = voice.play;
    voice.play = function wrapped(ctx, out, note, patch) {
      const handle = play0.call(this, ctx, out, note, patch);
      if (handle && typeof handle.cancel === 'function') {
        const cancel0 = handle.cancel;
        handle.cancel = (at, fade) => {
          cancels.push({ track, id, at, fade, now: ctx.currentTime, when: note.when, midi: note.midi });
          return cancel0(at, fade);
        };
      }
      return handle;
    };
  }
}

const { MONO_HANDOVER_FADE } = engineModule;

test('1: a mono hand-over crossfades the old note (no 50 ms cut)', async () => {
  // The finish-outro drive allows a sounding note 30 dB per 100 ms, and the
  // fade stacks on the voice's own decay: 0.3 s (27 dB) measured 33-36 dB on
  // Lofi's sub bass in that drive, 0.5 s (16 dB) passes. So 0.5 s at least.
  const slowest = 0.5;
  cancels.length = 0;
  const params = genreParams('synthwave');
  assert.equal(params.tracks.bass.mono, true, 'Synthwave ships a mono bass');
  await play(params, { seed: 5, seconds: 40, stop: false });
  const bass = cancels.filter((c) => c.track === 'bass');
  assert.ok(bass.length > 5, `only ${bass.length} bass hand-overs were cancelled`);
  const cut = bass.filter((c) => !(c.fade >= slowest));
  assert.equal(cut.length, 0, `${cut.length} of ${bass.length} bass hand-overs used the 50 ms cut: ${JSON.stringify(cut.slice(0, 3))}`);
  assert.equal(typeof MONO_HANDOVER_FADE, 'number', 'MONO_HANDOVER_FADE is exported');
  assert.ok(bass.every((c) => c.fade === MONO_HANDOVER_FADE), 'every hand-over uses MONO_HANDOVER_FADE');
  // tests/onset-render.mjs renders the hand-over at the same fade.
  assert.match(readFileSync(new URL('./onset-render.mjs', import.meta.url), 'utf8'),
    new RegExp(`MONO_HANDOVER_FADE = ${MONO_HANDOVER_FADE};`), 'onset-render renders the engine\'s own hand-over fade');
  release();
});

test('1: a mono texture hands over more slowly, by the 30 dB per 100 ms law; the bass is unchanged', async () => {
  // 0.5 s put 32 dB per 100 ms on texture/call (tests/onset-render.mjs
  // renders every voice at its own family's fade).
  const { monoHandoverFade, MONO_HANDOVER_FADE_TEXTURE } = engineModule;
  assert.equal(typeof monoHandoverFade, 'function', 'one hand-over fade for every track');
  assert.equal(monoHandoverFade('bass'), 0.5);
  assert.ok(MONO_HANDOVER_FADE_TEXTURE >= 0.75, `${MONO_HANDOVER_FADE_TEXTURE} s`);
  assert.match(readFileSync(new URL('./onset-render.mjs', import.meta.url), 'utf8'),
    new RegExp(`MONO_HANDOVER_FADE_TEXTURE = ${MONO_HANDOVER_FADE_TEXTURE};`), 'onset-render renders the texture\'s own fade');
  cancels.length = 0;
  const params = genreParams('synthwave');
  params.tracks.texture = { ...params.tracks.texture, state: 'on', mono: true, continuous: true, voice: 'call', voiceWander: 0, macroPatch: [] };
  await play(params, { seed: 5, seconds: 40, stop: false });
  const texture = cancels.filter((c) => c.track === 'texture');
  assert.ok(texture.length > 2, `only ${texture.length} texture hand-overs were cancelled`);
  assert.deepEqual([...new Set(texture.map((c) => c.fade))], [MONO_HANDOVER_FADE_TEXTURE]);
  release();
});

test('1: Play during an ending fades the outro\'s sounding notes (no 50 ms cut)', async () => {
  cancels.length = 0;
  const params = presetParams('far-rain');
  let engine = null;
  await play(params, { seed: 5, seconds: 30, stop: false, onEngine: (e) => { engine = e; } });
  engine.finish();
  for (let i = 0; i < 4; i++) { for (const ctx of liveContexts) ctx.currentTime += 0.5; await handTicker.tick(); }
  const before = cancels.length;
  await engine.start();
  const fresh = cancels.slice(before);
  assert.ok(fresh.length > 0, 'Play during the ending ended no sounding note');
  const cut = fresh.filter((c) => !(c.fade >= 0.3));
  assert.equal(cut.length, 0, `${cut.length} of ${fresh.length} notes were cut in 50 ms by Play during the ending: ${JSON.stringify(cut.slice(0, 3))}`);
  release();
});

// ---------------------------------------------------------------------------
// 2 — a bass re-draw changes only the bass
// ---------------------------------------------------------------------------

test('2: a Change re-draw of the bass groove leaves every other track note for note', async () => {
  const run = async (redraw, seed) => {
    const params = atChange(genreParams('synthwave'), 1);
    params.structure = 'drone';
    // Off: a groove rule that holds (Chance 0) spends no draw and skips the
    // engine's re-draw law; nothing else about the piece reads it.
    if (!redraw) params.tracks.bass.grooveRule = { chance: 0 };
    const notes = { bass: [], rest: [] };
    const grooves = new Set();
    await play(params, {
      seed,
      seconds: 200,
      onNote: (n) => (n.track === 'bass' ? notes.bass : notes.rest).push(`${n.track}:${n.midi}@${n.time.toFixed(4)}:${n.velocity.toFixed(4)}:${n.duration.toFixed(4)}`),
      onBar: (r) => grooves.add(JSON.stringify(r.tracks.bass && r.tracks.bass.groove)),
    });
    release();
    return { ...notes, grooves: grooves.size };
  };
  let fired = 0;
  for (const seed of [11, 13]) {
    const on = await run(true, seed);
    const off = await run(false, seed);
    if (on.grooves > off.grooves) fired += 1;
    const firstDiff = on.rest.findIndex((x, i) => x !== off.rest[i]);
    assert.ok(on.rest.length === off.rest.length && firstDiff === -1,
      `seed ${seed}: the re-draw moved the OTHER tracks (${on.rest.length} vs ${off.rest.length} notes; first difference ${on.rest[firstDiff]} vs ${off.rest[firstDiff]})`);
  }
  assert.ok(fired > 0, 'no re-draw fired in either run, so nothing was proved');
});

// ---------------------------------------------------------------------------
// 3 — Never holds an added track too
// ---------------------------------------------------------------------------

test('3: a track added at Change Never is held, and the piece stays held', async () => {
  const params = atChange(genreParams('synthwave'), 0);
  let engine = null;
  const bars = [];
  let added = null;
  await play(params, {
    seed: 11,
    seconds: 240,
    onEngine: (e) => { engine = e; },
    onBar: (r) => {
      if (r.bar === 6 && !added) added = engine.addTrack({ label: 'Mine', family: 'melodic' });
      bars.push({ bar: r.bar, section: `${r.section.label}:${r.section.intensity}`, hook: JSON.stringify(r.hook && { degrees: r.hook.degrees, inversions: r.hook.inversions, extensions: r.hook.extensions }) });
    },
    stop: false,
  });
  assert.ok(added, 'the track was added');
  const track = engine.getParams().tracks[added.id];
  release();
  const settled = bars.filter((b) => b.bar >= 8);
  const distinct = (field) => [...new Set(settled.map((b) => b[field]))];
  assert.equal(distinct('section').length, 1, `the structure moved after the add: ${distinct('section').join(' | ')}`);
  assert.equal(distinct('hook').length, 1, `the chord loop changed after the add (${distinct('hook').length} loops)`);
  assert.equal(track.randomness, 0, `the added track kept randomness ${JSON.stringify(track.randomness)}`);
  assert.equal(track.hold, true, 'the added track is not held');
});

test('3: a track added while the piece is NOT held keeps the default randomness', async () => {
  const engine = engineModule.createEngine(genreParams('synthwave'), { rng: seededRng(3) });
  const made = engine.addTrack({ label: 'Mine', family: 'melodic' });
  const track = engine.getParams().tracks[made.id];
  assert.notEqual(track.randomness, 0);
  assert.equal(track.hold, false);
});

// ---------------------------------------------------------------------------
// 4 — a continuous texture never leaves a gap; low Energy is quieter
// ---------------------------------------------------------------------------

/** Share of [from, to) s the texture has a note sounding, its mean velocity. */
async function textureCoverage(params0, energy, seed, continuous) {
  const params = structuredClone(params0);
  params.complexity = complexityFromEnergy(energy);
  if (continuous !== undefined) params.tracks.texture.continuous = continuous;
  const spans = [];
  let velocity = 0;
  await play(params, { seed, seconds: 120, onNote: (n) => {
    if (n.track !== 'texture') return;
    spans.push([n.time, n.time + n.duration]);
    velocity += n.velocity;
  } });
  release();
  spans.sort((a, b) => a[0] - b[0]);
  const from = 20, to = 115;
  let covered = 0, reach = from;
  for (const [a, b] of spans) {
    const s = Math.max(a, reach), e = Math.min(b, to);
    if (e > s) { covered += e - s; reach = e; }
  }
  return { coverage: covered / (to - from), velocity: velocity / Math.max(1, spans.length) };
}

test('4: Far Rain\'s rain (Continuous) sounds all the time at Energy 0 and 4 %, quieter than at 22 %', async () => {
  const preset = presetParams('far-rain');
  const rows = {};
  for (const energy of [0, 0.04, 0.22]) {
    rows[energy] = [];
    for (const seed of [5, 7, 9]) rows[energy].push(await textureCoverage(preset, energy, seed));
  }
  const show = (e) => rows[e].map((r) => `${(r.coverage * 100).toFixed(0)}%/${r.velocity.toFixed(2)}`).join(' ');
  console.log(`     Far Rain texture coverage/velocity: E0 ${show(0)} | E4% ${show(0.04)} | E22% ${show(0.22)}`);
  for (const energy of [0, 0.04, 0.22]) {
    for (const r of rows[energy]) assert.ok(r.coverage >= 0.97, `Energy ${energy}: the rain sounds only ${(r.coverage * 100).toFixed(0)}% of the time`);
  }
  const mean = (e) => rows[e].reduce((sum, r) => sum + r.velocity, 0) / rows[e].length;
  assert.ok(mean(0) < mean(0.22) * 0.8, `the rain is not quieter at Energy 0 (${mean(0).toFixed(2)}) than at 22% (${mean(0.22).toFixed(2)})`);
  // The switch is what does it: the same rain, Drifting, is patchy.
  const drifting = await textureCoverage(preset, 0, 5, false);
  assert.ok(drifting.coverage < 0.8, `a drifting texture was already continuous (${(drifting.coverage * 100).toFixed(0)}%) — this proves nothing`);
  assert.equal(preset.tracks.texture.continuous, true, 'Far Rain marks its texture Continuous');
});

test('4: Continuous is sparse, texture-only, and a sent false clears it', () => {
  const { sanitiseParams } = engineModule;
  const on = sanitiseParams({ tracks: { texture: { continuous: true }, pad: { continuous: true } } });
  assert.equal(on.tracks.texture.continuous, true);
  assert.equal('continuous' in on.tracks.pad, false, 'only the texture takes it');
  assert.equal('continuous' in sanitiseParams({}).tracks.texture, false, 'absent by default');
  const kept = sanitiseParams({ tracks: { texture: { level: 0.5 } } }, on);
  assert.equal(kept.tracks.texture.continuous, true, 'absence inherits');
  const off = sanitiseParams({ tracks: { texture: { continuous: false } } }, on);
  assert.equal('continuous' in off.tracks.texture, false, 'false clears');
});

// ---------------------------------------------------------------------------
// 5 — the groove-fifth never leaves the mode
// ---------------------------------------------------------------------------

for (const slug of ['first-light', 'wind-down']) {
  test(`5: ${slug} — no bass groove note off the mode at Dissonance 0`, async () => {
    const out = [];
    let fifths = 0;
    for (const seed of [5, 7, 9]) {
      await play(presetParams(slug), { seed, seconds: 150, onNote: (n) => {
        if (n.track !== 'bass' || !String(n.source).startsWith('groove') && n.source !== 'approach') return;
        if (n.source === 'groove-fifth') fifths += 1;
        if (n.role === 'outside') out.push(`${n.source} ${n.midi} (interval ${n.interval})`);
      } });
      release();
    }
    assert.ok(fifths > 10, `only ${fifths} groove-fifths: nothing measured`);
    assert.equal(out.length, 0, `${out.length} bass groove notes off the mode: ${out.slice(0, 4).join(', ')}`);
  });
}

// ---------------------------------------------------------------------------
// 6 — a stolen voice and a released key fade; they are not cut in 50 ms
// ---------------------------------------------------------------------------

test('6: a note the power budget steals while it sounds fades over STEAL_FADE; a queued one never starts', async () => {
  const { STEAL_FADE } = engineModule;
  assert.equal(typeof STEAL_FADE, 'number', 'STEAL_FADE is exported');
  // The same law as the hand-over (finish-outro drive: 30 dB per 100 ms).
  assert.ok(STEAL_FADE >= 0.5, `STEAL_FADE ${STEAL_FADE} is faster than the 30 dB per 100 ms law allows`);
  const onsetRender = readFileSync(new URL('./onset-render.mjs', import.meta.url), 'utf8');
  for (const [name, value] of [['STEAL_FADE', STEAL_FADE], ['KEY_RELEASE_FADE', engineModule.KEY_RELEASE_FADE]]) {
    assert.match(onsetRender, new RegExp(`const ${name} = ${value};`), `onset-render renders the engine's own ${name}`);
  }
  let sounding = 0;
  let queued = 0;
  const cut = [];
  const ghost = [];
  for (const [slug, cap] of [['lofi-beats', 8], ['soul-groove', 14]]) {
    cancels.length = 0;
    const params = genreParams(slug);
    params.complexity = 1;
    await play(params, { seed: 7, seconds: 60, stop: false, onEngine: (e) => e.setPowerBudget({ maxNotes: cap }) });
    for (const c of cancels) {
      const from = Math.max(Number.isFinite(c.at) ? c.at : c.now, c.now);
      if (c.when <= c.now + 1e-9) {
        // Sounding at the instant it is ended.
        if (c.fade === undefined || c.fade < 0.3) cut.push({ slug, ...c });
        if (c.fade === STEAL_FADE) sounding += 1;
      } else {
        queued += 1;
        // A queued note ended with a fade that outlasts its onset would start
        // inside the fade: a ghost note.
        if (Number.isFinite(c.fade) && from < c.when && from + c.fade > c.when) ghost.push({ slug, ...c });
      }
    }
    release();
  }
  assert.equal(cut.length, 0, `${cut.length} sounding notes cut in 50 ms under the budget: ${JSON.stringify(cut.slice(0, 3))}`);
  assert.ok(sounding > 5, `only ${sounding} sounding notes were stolen: nothing measured`);
  assert.ok(queued > 5, `only ${queued} queued notes were stolen: nothing measured`);
  assert.equal(ghost.length, 0, `${ghost.length} queued notes would start inside a fade: ${JSON.stringify(ghost.slice(0, 3))}`);
});

test('6: a key let go releases over KEY_RELEASE_FADE (noteOff and All notes off)', async () => {
  const { KEY_RELEASE_FADE } = engineModule;
  assert.equal(typeof KEY_RELEASE_FADE, 'number', 'KEY_RELEASE_FADE is exported');
  assert.ok(KEY_RELEASE_FADE >= 0.5, `KEY_RELEASE_FADE ${KEY_RELEASE_FADE} is faster than the hand-over law allows`);
  const params = genreParams('ambient');
  let engine = null;
  await play(params, { seed: 5, seconds: 4, stop: false, onEngine: (e) => { engine = e; } });
  const tick = async () => { for (const ctx of liveContexts) ctx.currentTime += 0.5; await handTicker.tick(); };
  const struck = liveContexts[0].currentTime;
  // The keys' own notes: struck now, at these pitches (the piece's pad notes
  // are on the same voice).
  const keys = (from) => cancels.slice(from).filter((c) => c.track === 'pad' && c.when === struck && [60, 64].includes(c.midi));
  assert.ok(engine.noteOn('pad', 60, 0.8), 'noteOn refused');
  assert.ok(engine.noteOn('pad', 64, 0.8), 'noteOn refused');
  await tick();
  const mark = cancels.length;
  assert.ok(engine.noteOff('pad', 60), 'noteOff refused');
  const offs = keys(mark);
  assert.equal(offs.length, 1, `noteOff ended ${offs.length} key notes`);
  assert.equal(offs[0].fade, KEY_RELEASE_FADE, `noteOff cut the key: fade ${offs[0].fade}`);
  const mark2 = cancels.length;
  assert.equal(engine.allNotesOff(), 1, 'All notes off released the wrong number of keys');
  const panic = keys(mark2);
  assert.equal(panic.length, 1, `All notes off ended ${panic.length} key notes`);
  assert.equal(panic[0].fade, KEY_RELEASE_FADE, `All notes off cut the key: fade ${panic[0].fade}`);
  release();
});

// ---------------------------------------------------------------------------
// 7 — editing the manual bass step grid changes only the bass
// ---------------------------------------------------------------------------

test('7: a different manual bass grid leaves every other track note for note', async () => {
  const lane = (on) => Array.from({ length: 20 }, (_, i) => (on[i] ? { on: true, ...on[i] } : { on: false }));
  const gridA = lane({ 0: {}, 4: { prob: 0.7 }, 8: {}, 12: { prob: 0.5 } });
  const gridB = lane({ 0: {}, 2: { prob: 0.6 }, 3: {}, 6: { prob: 0.4 }, 8: {}, 10: {}, 11: { prob: 0.8 }, 14: {} });
  const run = async (steps, seed) => {
    const params = genreParams('lofi-beats');
    params.tracks.bass.state = 'on';
    params.tracks.bass.sequencers = [{ ...params.tracks.bass.sequencers?.[0], mode: 'manual', steps }];
    params.tracks.bass.sequencer = params.tracks.bass.sequencers[0];
    const notes = { bass: [], rest: [] };
    await play(params, {
      seed,
      seconds: 90,
      onNote: (n) => (n.track === 'bass' ? notes.bass : notes.rest).push(`${n.track}:${n.midi ?? n.kind}@${n.time.toFixed(4)}:${n.velocity.toFixed(4)}:${n.duration.toFixed(4)}`),
    });
    release();
    return notes;
  };
  for (const seed of [11, 13]) {
    const a = await run(gridA, seed);
    const b = await run(gridB, seed);
    assert.ok(a.bass.length > 10 && b.bass.length > 10, `the manual bass hardly played (${a.bass.length}, ${b.bass.length})`);
    assert.notDeepEqual(a.bass, b.bass, 'the two grids played the same bass: nothing was edited');
    const firstDiff = a.rest.findIndex((x, i) => x !== b.rest[i]);
    assert.ok(a.rest.length === b.rest.length && firstDiff === -1,
      `seed ${seed}: editing the bass grid moved the OTHER tracks (${a.rest.length} vs ${b.rest.length} notes; first difference ${a.rest[firstDiff]} vs ${b.rest[firstDiff]})`);
  }
});

let failures = 0;
for (const [name, fn] of tests) {
  try {
    await fn();
    console.log(`ok   ${name}`);
  } catch (error) {
    failures += 1;
    console.error(`FAIL ${name}\n     ${error.message}`);
  } finally {
    release();
  }
}
console.log(`${tests.length - failures}/${tests.length} passed`);
// Explicit: a mock context left suspended mid reverb fade keeps that fade's
// poll waiting for a resume that never comes, and the suite never ends.
process.exit(failures ? 1 : 0);
