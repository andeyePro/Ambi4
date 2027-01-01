/**
 * What broke the sound on a phone, held as laws a mock can check:
 *   node tests/phone-audio-smoke.mjs
 *
 * What each one cost in real WebKit is in docs/engine-v2-contract.md
 * ("The phone's audio thread"). Nothing here renders sound.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createClock, createAudioRig, seededRandom } from './lib/power-rig.mjs';

const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const SR = 48000;

// --- the worklet processors, driven block by block --------------------------

const scope = { currentFrame: 0, sampleRate: SR };
const registered = {};
Object.assign(globalThis, {
  sampleRate: SR,
  AudioWorkletProcessor: class { constructor() { this.port = { onmessage: null, postMessage() {} }; } },
  registerProcessor: (name, C) => { registered[name] = C; },
});
Object.defineProperty(globalThis, 'currentFrame', { get: () => scope.currentFrame, configurable: true });
Object.defineProperty(globalThis, 'currentTime', { get: () => scope.currentFrame / SR, configurable: true });

const { pluckedNote, STRINGS } = await import('../src/scripts/modal-models.js');
const kernels = await Promise.all(['modal-kernel', 'pluck-kernel', 'pulse-kernel', 'instruments'].map((f) => import(`../src/scripts/${f}.js`)));
for (const kernel of kernels) {
  const source = Object.entries(kernel).find(([k, v]) => /source/i.test(k) && typeof v === 'function')[1];
  // eslint-disable-next-line no-new-func
  new Function(source())();
}

const PARAMS = { frequency: [220], width: [0.3], ratio: [2] };
/** `node` for `blocks` from `scope.currentFrame`, and whether it is still alive. */
function run(node, blocks, channels = 1) {
  const out = Array.from({ length: channels }, () => new Float32Array(blocks * 128));
  let alive = true;
  for (let b = 0; b < blocks; b++) {
    const block = out.map((c) => c.subarray(b * 128, b * 128 + 128));
    alive = node.process([[]], [block], PARAMS);
    scope.currentFrame += 128;
  }
  return { out, alive };
}
const NOTES = {
  'ambi4-pluck-string': { freq: 220, damping: 0.4, brightness: 0.5, position: 0.3, seed: 7 },
  'ambi4-pulse-osc': { mode: 'sync', slave: 'saw' },
};
const noteFor = (name) => NOTES[name] || (/modal/.test(name)
  ? { ...pluckedNote(STRINGS.bass, { freq: 60, velocity: 0.7 }), seed: 7 }
  : { kind: 'tine', freq: 220, velocity: 0.7, seed: 7 });

test('a kept node outlives its note, and plays the next exactly as a new node would', () => {
  assert.equal(Object.keys(registered).length, 4, Object.keys(registered).join());
  for (const [name, Processor] of Object.entries(registered)) {
    const o = noteFor(name);
    const first = 40 * 128;
    const second = 200 * 128 + 57;
    const fresh = () => ({ ...o, start: second / SR, stop: second / SR + 0.1 });
    scope.currentFrame = 0;
    const kept = new Processor({ processorOptions: { ...o, seed: 3, start: first / SR, stop: first / SR + 0.05, kept: true } });
    assert.equal(run(kept, 150).alive, true, `${name}: a kept node ended with its note`);
    kept.port.onmessage({ data: { note: fresh() } });
    const again = run(kept, 150);
    assert.equal(again.alive, true, `${name}: a kept node ended with its second note`);
    scope.currentFrame = 150 * 128;
    const once = run(new Processor({ processorOptions: fresh() }), 150);
    assert.equal(once.alive, false, `${name}: a node nobody keeps must still end`);
    assert.ok(once.out[0].some((x) => Math.abs(x) > 1e-3), `${name}: silent`);
    assert.deepEqual(again.out[0], once.out[0], `${name}: the second note differs`);
  }
});

test('an instrument note is made before it sounds, one a block, and sounds the same', () => {
  const Processor = registered[Object.keys(registered).find((n) => !NOTES[n] && !/modal/.test(n))];
  for (const kind of ['tine', 'electric', 'organ']) {
    const o = { kind, freq: 110, velocity: 0.8, seed: 5, bar8: 8, start: 60 * 128 / SR, stop: 1 };
    scope.currentFrame = 0;
    const early = [new Processor({ processorOptions: o }), new Processor({ processorOptions: o }), new Processor({ processorOptions: o })];
    for (const node of early) node.process([], [[new Float32Array(128)]]);
    assert.deepEqual(early.map((n) => Boolean(n.note)), [true, false, false], `${kind}: three notes of a chord, one made a block`);
    scope.currentFrame = 128;
    const a = run(early[0], 100).out[0];
    scope.currentFrame = 60 * 128;
    const b = run(new Processor({ processorOptions: o }), 41).out[0];
    assert.ok(b.some((x) => Math.abs(x) > 1e-3), `${kind}: silent`);
    assert.deepEqual(a.subarray(59 * 128), b, `${kind}: made early, it sounds different`);
  }
});

// --- the voices' graph ------------------------------------------------------

test('a run of notes reuses its worklet nodes, and none is ever left connected to nothing', async () => {
  const clock = createClock();
  const { CountingContext } = createAudioRig(clock);
  const ctx = new CountingContext();
  const made = [];
  const sources = [];
  ctx.audioWorklet = { addModule: async () => {} };
  const URLs = [URL.createObjectURL];
  URL.createObjectURL = () => 'blob:x';
  ctx.createConstantSource = () => {
    const s = { offset: { value: 1 }, connect() {}, disconnect() {}, start() {}, stop() {}, onended: null };
    sources.push(s);
    return s;
  };
  globalThis.AudioWorkletNode = class {
    constructor(c, name, options) {
      this.options = options; this.to = new Set(); this.posted = [];
      this.port = { postMessage: (m) => this.posted.push(m) };
      this.parameters = { get: () => ({ value: 0, cancelScheduledValues() {}, setTargetAtTime() {} }) };
      made.push(this);
    }
    connect(n) { this.to.add(n); }
    disconnect(n) { if (n) this.to.delete(n); else this.to.clear(); }
  };
  try {
    const { VOICES } = await import('../src/scripts/engine-voices.js');
    const note = { midi: 40, freq: 82.4, when: 0.5, duration: 0.3, velocity: 0.7, pan: 0 };
    const dest = ctx.createGain();
    const voice = VOICES.melody.string;
    voice.play(ctx, dest, note);
    await new Promise((r) => setImmediate(r)); await new Promise((r) => setImmediate(r)); await new Promise((r) => setImmediate(r));
    sources.length = 0;
    for (let i = 0; i < 100; i++) {
      voice.play(ctx, dest, note);
      voice.play(ctx, dest, note);
      for (const s of sources.splice(0)) s.onended();
      for (const n of made) assert.ok(n.to.size > 0, 'a node whose note is over is connected to nothing: Safari runs it for ever');
    }
    assert.equal(made.length, 2, 'nodes made for 200 notes, two at a time');
    assert.ok(made.every((n) => n.options.numberOfInputs === 0), 'a kernel that reads no input is handed one every block');
    assert.equal(made[0].posted.filter((m) => m.note).length, 99, 'a kept node was not given its notes');
  } finally {
    delete globalThis.AudioWorkletNode;
    [URL.createObjectURL] = URLs;
  }
});

test('a filter at the voice\'s own resonance has no level of 1 behind it', async () => {
  const { VOICES } = await import('../src/scripts/engine-voices.js');
  const gains = (q) => {
    const { CountingContext } = createAudioRig(createClock());
    const ctx = new CountingContext();
    let made = 0;
    const make = ctx.createGain.bind(ctx);
    ctx.createGain = () => { made++; return make(); };
    const patch = structuredClone(VOICES.pad.warm.defaults);
    patch.filter.q = q;
    VOICES.pad.warm.play(ctx, ctx.createGain(), { midi: 60, freq: 261.6, when: 0.5, duration: 1, velocity: 0.7, pan: 0 }, patch);
    return made;
  };
  assert.equal(gains(VOICES.pad.warm.defaults.filter.q), gains(6) - 1);
});

test('two drawings share one frame, a wasted frame teaches the clock, and one that fails takes only itself down', async () => {
  const before = Object.fromEntries(['window', 'requestAnimationFrame', 'setTimeout', 'clearTimeout'].map((k) => [k, globalThis[k]]));
  let frame = null;
  let sleep = null;
  let asked = 0;
  try {
    globalThis.window = { devicePixelRatio: 3, matchMedia: (q) => ({ matches: q === '(pointer: coarse)' }) };
    globalThis.requestAnimationFrame = (fn) => { asked++; frame = fn; return asked; };
    globalThis.setTimeout = (fn, ms) => { if (ms === undefined) return 0; sleep = { fn, ms }; return 1; };
    globalThis.clearTimeout = () => { sleep = null; };
    const { onFrame, pixelRatio } = await import('../src/scripts/frame-clock.js?phone');
    assert.equal(pixelRatio(), 2, 'a phone paints the third pixel nobody can see');
    const drawn = { scope: 0, roll: 0 };
    const draw = (name) => function again() { drawn[name]++; onFrame(again, 1000 / 30); };
    onFrame(draw('scope'));
    onFrame(draw('roll'));
    let t = 1000;
    const tick = () => { const f = frame; frame = null; f(t); };
    tick();
    for (let i = 0; i < 30; i++) {
      assert.equal(frame, null, 'a frame was asked for in between');
      const { fn, ms } = sleep;
      sleep = null;
      fn();
      t += Math.max(ms, 1000 / 30);
      tick();
    }
    assert.deepEqual(drawn, { scope: 31, roll: 31 });
    assert.equal(asked, 31, 'frames asked for, two drawings');
    // A browser that answers at once runs a frame too early: next time, later.
    const first = sleep.ms;
    sleep.fn();
    sleep = null;
    t += first;
    tick();
    assert.equal(drawn.scope, 31, 'drawn before it was due');
    while (drawn.scope === 31) {
      if (sleep) { t += sleep.ms; sleep.fn(); sleep = null; } else t += 5;
      tick();
    }
    assert.ok(sleep.ms > first, 'the same frame would be wasted again');
    onFrame(() => { throw new Error('a drawing failed'); });
    sleep.fn();
    t += 40;
    tick();
    assert.equal(drawn.scope, 33, 'one drawing took the other with it');
  } finally {
    Object.assign(globalThis, before);
  }
});

test('every filter in a note with stereo noise is held at two channels before the note can sound', async () => {
  const { VOICES } = await import('../src/scripts/engine-voices.js');
  let held = 0;
  for (const [track, bank] of Object.entries(VOICES)) {
    for (const [id, voice] of Object.entries(bank)) {
      const { CountingContext } = createAudioRig(createClock());
      const ctx = new CountingContext();
      const filters = [];
      let noise = 0;
      const filter = ctx.createBiquadFilter.bind(ctx);
      const buffer = ctx.createBufferSource.bind(ctx);
      ctx.createBiquadFilter = () => { const f = filter(); filters.push(f); return f; };
      ctx.createBufferSource = () => { noise += 1; return buffer(); };
      voice.play(ctx, ctx.createGain(), { midi: 60, freq: 261.6, kind: track === 'percussion' ? 'high' : null, when: 0.5, duration: 0.5, velocity: 0.8, pan: 0 });
      if (!noise) continue;
      for (const f of filters) { held += 1; assert.equal(f.channelCountMode, 'explicit', `${track}.${id}`); }
    }
  }
  assert.ok(held > 40, `only ${held} filters seen`);
});

test('a note whose ended event never comes is taken down by a later note', async () => {
  const { VOICES } = await import('../src/scripts/engine-voices.js');
  const clock = createClock();
  const { CountingContext } = createAudioRig(clock);
  const ctx = new CountingContext();
  let down = 0;
  const panner = ctx.createStereoPanner.bind(ctx);
  ctx.createStereoPanner = () => { const p = panner(); p.disconnect = () => { down += 1; }; return p; };
  for (const make of ['createOscillator', 'createBufferSource']) {
    const real = ctx[make].bind(ctx);
    ctx[make] = () => Object.defineProperty(real(), 'onended', { set() {} });
  }
  const dest = ctx.createGain();
  const play = () => VOICES.arp.marimba.play(ctx, dest, { midi: 60, freq: 261.6, when: ctx.currentTime + 0.1, duration: 0.2, velocity: 0.8, pan: 0 });
  play();
  await clock.advance(200);
  play();
  assert.equal(down, 0, 'a note still sounding was taken down');
  await clock.advance(5000);
  play();
  assert.equal(down, 2);
});

// --- the engine on a virtual clock ------------------------------------------

/** 12-Bar Blues. `stall(ms)`: the page is held up that long, then goes on. */
async function blues({ maxNotes, spy, navigator } = {}) {
  const clock = createClock();
  const audio = createAudioRig(clock);
  const { setImmediate: tick } = globalThis;
  clock.install();
  globalThis.setImmediate = tick;
  let until = -1;
  let owed = null;
  const Base = clock.Worker;
  globalThis.Worker = class extends Base {
    constructor() {
      super();
      Object.defineProperty(this, 'onmessage', {
        set(fn) { this.fn = fn; },
        get() { if (clock.now >= until) return this.fn; owed = this.fn; return null; },
      });
    }
  };
  URL.createObjectURL = () => 'blob:x';
  URL.revokeObjectURL = () => {};
  globalThis.document = { hidden: false, addEventListener() {}, removeEventListener() {} };
  globalThis.AudioContext = audio.CountingContext;
  if (navigator) Object.defineProperty(globalThis, 'navigator', { value: navigator, configurable: true });
  Math.random = seededRandom(5);
  const { createEngine } = await import('../src/scripts/ambient-engine.js');
  const { compileGenre } = await import('../src/scripts/genre-compiler.js');
  const genre = JSON.parse(readFileSync(new URL('../src/data/genres/blues.json', import.meta.url)));
  const compiled = compileGenre(genre, { rng: seededRandom(3) });
  const engine = createEngine(compiled.params ?? compiled, { rng: seededRandom(4), ...(spy ? { voices: spy(clock) } : {}) });
  if (maxNotes) engine.setPowerBudget({ maxNotes, reverbSeconds: 1 });
  const notes = [];
  const bars = [];
  engine.on('note', (n) => notes.push({ ...n, now: engine.now() }));
  engine.on('bar', (b) => bars.push(b.time));
  const started = engine.start();
  await clock.advance(20);
  await started;
  return {
    clock, engine, notes, bars,
    async stall(ms) {
      until = clock.now + ms;
      await clock.advance(ms);
      const fn = owed; owed = null;
      fn?.({ data: 0 });
    },
  };
}

test('a page held up for half a second, one or two never bunches its notes, and stays on the beat', async () => {
  for (const ms of [200, 500, 1000, 2000]) {
    const rig = await blues();
    await rig.clock.advance(30000);
    const from = rig.notes.length;
    await rig.stall(ms);
    await rig.clock.advance(12000);
    const after = rig.notes.slice(from);
    const late = after.filter((n) => n.time < n.now - 0.0601);
    // A long held note may join for what is left of it.
    assert.deepEqual(late.map((n) => n.track), [], `${ms} ms: notes played late`);
    const steps = rig.bars.slice(1).map((t, i) => t - rig.bars[i]);
    const usual = [...steps].sort((a, b) => a - b)[steps.length >> 1];
    for (const s of steps) assert.ok(Math.abs(s - usual) < 0.02, `${ms} ms: a bar of ${s.toFixed(3)} s among bars of ${usual.toFixed(3)}`);
    rig.engine.stop();
  }
});

test('after a late wake the next one as late is not heard at all; a quiet minute brings the engine back', async () => {
  const rig = await blues();
  await rig.clock.advance(20000);
  assert.equal(rig.engine.getStats().late.lead, 0.12);
  await rig.stall(500);
  await rig.clock.advance(8000);
  const { count, dropped, lead } = rig.engine.getStats().late;
  assert.ok(lead > 0.6, `working ${lead} s ahead`);
  await rig.stall(500);
  await rig.clock.advance(4000);
  const then = rig.engine.getStats().late;
  assert.equal(then.count, count, 'the second hold-up was heard');
  assert.equal(then.dropped, dropped);
  await rig.clock.advance(75000);
  assert.equal(rig.engine.getStats().late.lead, 0.12, 'it never came back');
  rig.engine.stop();
});

test('Eco takes back no note before it has been heard', async () => {
  const { VOICES } = await import('../src/scripts/engine-voices.js');
  let played = 0;
  let unheard = 0;
  let ended = 0;
  const real = new Map();
  for (const bank of Object.values(VOICES)) {
    for (const voice of Object.values(bank)) {
      const { play } = voice;
      real.set(voice, play);
      voice.play = (ctx, dest, note, patch) => {
        const handle = play(ctx, dest, note, patch);
        if (!handle || handle.legato) return handle;
        played += 1;
        return { ...handle, cancel(at, fade) {
          if (Math.max(at ?? 0, ctx.currentTime) <= note.when) unheard += 1; else ended += 1;
          return handle.cancel(at, fade);
        } };
      };
    }
  }
  try {
    const rig = await blues({ maxNotes: 8 });
    await rig.clock.advance(120000);
    assert.ok(played > 500 && ended > 20, `${played} notes, ${ended} released early: nothing was tested`);
    assert.equal(unheard, 0, `of ${played} notes`);
    rig.engine.stop();
  } finally { for (const [voice, play] of real) voice.play = play; }
});

test('an iPhone that plays a page as music gets the direct route; one that does not keeps the element', async () => {
  const kept = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  globalThis.Audio = class { play() { return Promise.resolve(); } pause() {} };
  try {
    const phone = (audioSession) => ({ userAgent: 'iPhone (mock)', maxTouchPoints: 5, audioSession });
    const mode = async (session) => {
      const rig = await blues({ navigator: phone(session) });
      const out = rig.engine.getOutputInfo();
      rig.engine.stop();
      return out.mode;
    };
    globalThis.HTMLInputElement = class {};
    assert.equal(await mode({ type: 'auto' }), 'element', 'before Safari 17.4 a locked screen stops the direct route');
    HTMLInputElement.prototype.switch = false;
    assert.equal(await mode({ type: 'auto' }), 'direct');
    assert.equal(await mode(Object.freeze({ type: 'auto' })), 'element', 'refused');
    assert.equal(await mode(undefined), 'element', 'an older iPhone');
  } finally {
    delete globalThis.Audio;
    delete globalThis.HTMLInputElement;
    if (kept) Object.defineProperty(globalThis, 'navigator', kept); else delete globalThis.navigator;
  }
});

test('starting one page holds the others, and only those that are playing', async () => {
  const all = [];
  globalThis.BroadcastChannel = class {
    constructor() { all.push(this); }
    postMessage(data) { for (const c of all) if (c !== this) c.onmessage?.({ data }); }
  };
  const { createAudioHealth, healthText } = await import('../src/scripts/page/audio-health.js');
  const page = (running) => {
    const p = { held: 0, engine: { running, now: () => 0 } };
    p.part = createAudioHealth({ engine: p.engine, hold: () => { p.held += 1; } });
    return p;
  };
  const [a, b, c] = [page(true), page(true), page(false)];
  a.part.claim();
  assert.deepEqual([a.held, b.held, c.held], [0, 1, 0]);
  const words = healthText({
    getOutputInfo: () => ({ state: 'running', sampleRate: 48000, mode: 'direct', freshStarts: 4, baseLatency: 0.005, outputLatency: 0.015 }),
    getStats: () => ({ totalActiveNotes: 9, late: { count: 2, wake: 0.41, lead: 0.735, dropped: 3 } }),
  }, 1.5);
  for (const w of ['running', '48000 Hz', 'direct', '20 ms', '9 notes', 'Late beats 2', '410 ms', '735 ms ahead', 'left out 3', 'Fresh starts 4', '1.50 s']) assert.ok(words.includes(w), `${w}: ${words}`);
});

// --- a context Safari puts to sleep by itself --------------------------------

/**
 * An engine playing on a context that behaves as WebKit's does: `outside(state)`
 * is the system changing it, with the event that follows, and every resume()
 * the page makes is counted. `session` is navigator.audioSession, or nothing.
 */
async function playing({ session, interruptedHolds = true } = {}) {
  const clock = createClock();
  clock.install();
  const { CountingContext } = createAudioRig(clock);
  const asked = [];
  let ctx = null;
  let made = 0;
  class SafariContext extends CountingContext {
    constructor() { super(); ctx = this; made += 1; }
    resume() {
      asked.push(this.state);
      if (interruptedHolds && this.state === 'interrupted') return new Promise(() => {});
      return super.resume();
    }
    outside(state) { this.move(state); return clock.advance(1); }
  }
  const saved = { AudioContext: globalThis.AudioContext, navigator: Object.getOwnPropertyDescriptor(globalThis, 'navigator') };
  globalThis.AudioContext = SafariContext;
  Object.defineProperty(globalThis, 'navigator', { value: session ? { audioSession: session } : {}, configurable: true, writable: true });
  const { createEngine } = await import('../src/scripts/ambient-engine.js');
  const engine = createEngine({}, { rng: seededRandom(4) });
  const states = [];
  engine.on('state', (e) => states.push(e));
  const started = engine.start();
  await clock.advance(20);
  await started;
  await clock.advance(100); // heard to play
  asked.length = 0;
  states.length = 0;
  return {
    engine, ctx, asked, states, clock, made: () => made,
    done() {
      engine.stop();
      globalThis.AudioContext = saved.AudioContext;
      if (saved.navigator) Object.defineProperty(globalThis, 'navigator', saved.navigator);
    },
  };
}

test('the lock screen pauses the piece, and its Play brings the piece back', async () => {
  const p = await playing({ session: { type: 'playback' } });
  try {
    await p.ctx.outside('suspended');
    assert.deepEqual(p.asked, [], 'the engine took the context back from the lock screen');
    assert.equal(p.ctx.state, 'suspended');
    assert.equal(p.engine.paused, true, 'the piece must be paused, not only its sound');
    assert.deepEqual(p.states.at(-1), { running: true, paused: true }, 'the page must be told');
    await p.ctx.outside('running');
    assert.equal(p.engine.paused, false);
    assert.deepEqual(p.states.at(-1), { running: true, paused: false });
    // And the page's own Resume works on it as well.
    await p.ctx.outside('suspended');
    const pressed = p.engine.resume();
    await p.clock.advance(1);
    await pressed;
    assert.equal(p.ctx.state, 'running');
    assert.equal(p.engine.paused, false);
  } finally { p.done(); }
});

test('a call is never fought for the sound, and the piece comes back once when it ends', async () => {
  const p = await playing({ session: { type: 'playback' } });
  try {
    await p.ctx.outside('interrupted');
    await p.clock.advance(5000);
    assert.deepEqual(p.asked, [], 'asked for the sound during the call');
    assert.equal(p.engine.paused, false);
    await p.ctx.outside('suspended');
    assert.deepEqual(p.asked, ['suspended'], 'one ask, when it is over');
    assert.equal(p.ctx.state, 'running');
    // Taken away again at once: the piece gives way, and says so.
    await p.ctx.outside('interrupted');
    await p.ctx.outside('suspended');
    assert.equal(p.asked.length, 1);
    assert.equal(p.engine.paused, true);
    const out = p.engine.getOutputInfo();
    assert.deepEqual([out.interruptions, out.wakesAsked], [2, 1]);
  } finally { p.done(); }
});

test('coming back to the page during a call asks once, and builds no second context', async () => {
  const p = await playing({ session: { type: 'playback' } });
  try {
    await p.ctx.outside('interrupted');
    const first = p.ctx;
    const pokes = [p.engine.resume(), p.engine.resume()];
    assert.equal(p.asked.length, 1);
    await p.clock.advance(3000);
    await Promise.all(pokes);
    assert.equal(p.made(), 1, 'a second context');
    assert.equal(first.state, 'interrupted');
  } finally { p.done(); }
});

test('where a browser has no lock-screen sound of its own, a lost context is asked back', async () => {
  const p = await playing();
  try {
    await p.ctx.outside('suspended');
    assert.deepEqual(p.asked, ['suspended']);
    assert.equal(p.engine.paused, false);
  } finally { p.done(); }
});

const log = console.log;
let failed = 0;
for (const [name, fn] of tests) {
  try { await fn(); log(`ok   ${name}`); } catch (error) { failed += 1; log(`FAIL ${name}\n     ${String(error && error.message).slice(0, 400)}`); }
}
log(`\n${tests.length - failed}/${tests.length} passed`);
process.exit(failed ? 1 : 0);
