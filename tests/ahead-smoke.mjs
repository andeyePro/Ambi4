/**
 * The phone's reserve (src/scripts/ahead.js) on contexts a test can stop:
 *   node tests/ahead-smoke.mjs
 *
 * What it does to real sound is tests/ahead-drive.mjs and
 * tests/ahead-null-drive.mjs, in a real WebKit. Here: what it counts, and when
 * the engine uses it.
 */
import assert from 'node:assert/strict';

const SR = 48000;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const settle = async () => { for (let i = 0; i < 40; i += 1) await new Promise((r) => setImmediate(r)); };

const param = (value = 1) => ({
  value,
  setValueAtTime(v) { this.value = v; return this; },
  linearRampToValueAtTime(v) { this.value = v; return this; },
  exponentialRampToValueAtTime(v) { this.value = v; return this; },
  setTargetAtTime(v) { this.value = v; return this; },
  cancelScheduledValues() { return this; },
  cancelAndHoldAtTime() { return this; },
});
/** Any node: every property asked for is a param, a number or nothing. */
function node(context, extra = {}) {
  return {
    context, connect: (to) => to, disconnect() {}, start() {}, stop() {}, addEventListener() {},
    gain: param(), frequency: param(), detune: param(), Q: param(), pan: param(), delayTime: param(), offset: param(), playbackRate: param(),
    threshold: param(), knee: param(), ratio: param(), attack: param(), release: param(),
    setPeriodicWave() {}, getFloatTimeDomainData: (x) => x.fill(0.1), port: { postMessage() {} }, parameters: new Map(), ...extra,
  };
}
class Base {
  constructor() { this.sampleRate = SR; this.destination = node(this); this.audioWorklet = { addModule: async () => {} }; }
  createBuffer(channels, length, sampleRate) {
    const data = Array.from({ length: channels }, () => new Float32Array(length));
    return { numberOfChannels: channels, length, sampleRate, duration: length / sampleRate, getChannelData: (i) => data[i] };
  }
  createPeriodicWave() { return {}; }
}
for (const name of ['Gain', 'ChannelSplitter', 'ChannelMerger', 'Analyser', 'BiquadFilter', 'DynamicsCompressor', 'Convolver', 'Delay', 'Oscillator', 'ConstantSource', 'StereoPanner', 'WaveShaper', 'BufferSource']) {
  Base.prototype[`create${name}`] = function () { return node(this); };
}

/** The speaker's context: its clock is moved by hand, and chunks end as it passes them. */
const lives = [];
globalThis.AudioContext = class extends Base {
  constructor() { super(); this.state = 'suspended'; this.currentTime = 0; this.chunks = []; this.listeners = []; lives.push(this); }
  createBufferSource() {
    const own = node(this, { start: (when = 0) => { if (own.buffer?.length === 4096) this.chunks.push({ when, until: when + 4096 / SR, own }); } });
    return own;
  }
  createMediaStreamDestination() { return node(this, { stream: {} }); }
  set(state) { if (this.state === state) return; this.state = state; this.onstatechange?.({}); }
  async resume() { this.set('running'); }
  async suspend() { this.set('suspended'); }
  async close() { this.set('closed'); }
  addEventListener() {}
  removeEventListener() {}
  async pass(seconds) {
    this.currentTime += seconds;
    for (const chunk of this.chunks) if (!chunk.ended && chunk.until <= this.currentTime) { chunk.ended = true; chunk.own.onended?.(); }
    await settle();
  }
};
const offlines = [];
globalThis.OfflineAudioContext = class extends Base {
  constructor(channels, length, rate) { super(); this.length = length; this.sampleRate = rate; this.currentTime = 0; this.state = 'suspended'; offlines.push(this); }
  suspend(time) { return new Promise((done) => { this.stopsAt = { time, done }; }); }
  run() {
    if (OfflineAudioContext.broken) return Promise.reject(new Error('no memory'));
    const { time, done } = this.stopsAt;
    setImmediate(() => { this.currentTime = time; done(); });
    return new Promise(() => {});
  }
  startRendering() { return this.run(); }
  resume() { this.run(); return Promise.resolve(); }
};
globalThis.AudioWorkletNode = class { constructor(ctx) { Object.assign(this, node(ctx)); this.port = { postMessage: (x) => setImmediate(() => this.port.onmessage?.({ data: x })) }; } };
globalThis.Audio = undefined;
URL.createObjectURL = () => 'blob:x';
URL.revokeObjectURL = () => {};

const { openAhead, RESERVE, HIDDEN, CHUNK } = await import('../src/scripts/ahead.js');
const tests = [];
const test = (name, fn) => tests.push([name, fn]);
async function open(more = {}) {
  const calls = { before: 0, failed: 0 };
  const ctx = openAhead(AudioContext, { before: () => { calls.before += 1; }, failed: () => { calls.failed += 1; }, ...more });
  ctx.sink(ctx.createGain());
  await ctx.resume();
  await settle();
  return { ctx, calls, out: lives.at(-1) };
}

test('half a second is kept ready, in chunks that meet, each asked for before it is made', async () => {
  const { ctx, calls, out } = await open();
  assert.ok(ctx.ahead.reserve >= RESERVE, `${ctx.ahead.reserve}`);
  for (let i = 0; i < 40; i += 1) await out.pass(0.05);
  const frames = out.chunks.map((c) => Math.round(c.when * SR));
  frames.slice(1).forEach((at, i) => assert.equal(at - frames[i], CHUNK));
  assert.equal(calls.before, out.chunks.length);
  assert.equal(ctx.ahead.gaps, 0);
  // The ear is a reserve behind the work, and keeps the speaker's time.
  const heard = ctx.heard;
  await out.pass(0.3);
  assert.ok(Math.abs(ctx.heard - heard - 0.3) < 1e-6);
});

test('a stall shorter than the reserve is not heard; a longer one is counted, with what it cost', async () => {
  const { ctx, out } = await open();
  for (let i = 0; i < 5; i += 1) await out.pass(0.05);
  await out.pass(0.35);
  assert.equal(ctx.ahead.gaps, 0);
  assert.ok(ctx.ahead.lowest < 0.25 && ctx.ahead.lowest > 0, `least ${ctx.ahead.lowest}`);
  for (let i = 0; i < 5; i += 1) await out.pass(0.05);
  await out.pass(0.9);
  assert.equal(ctx.ahead.gaps, 1);
  assert.ok(ctx.ahead.lost > 0.3 && ctx.ahead.lost < 0.6, `lost ${ctx.ahead.lost}`);
  const after = out.chunks.length;
  for (let i = 0; i < 5; i += 1) await out.pass(0.05);
  assert.ok(out.chunks.length > after, 'it goes on');
  assert.equal(ctx.ahead.gaps, 1);
});

test('hidden, the reserve fills to three seconds at once, and is let down when the page shows', async () => {
  const { ctx, out } = await open();
  globalThis.document = { hidden: true };
  try {
    for (let i = 0; i < 4; i += 1) await out.pass(0.05);
    for (let i = 0; i < 10; i += 1) await settle();
    assert.ok(ctx.ahead.reserve > HIDDEN - 0.2, `${ctx.ahead.reserve}`);
    await out.pass(2.5); // the page held up, going or coming back
    assert.equal(ctx.ahead.gaps, 0);
    globalThis.document.hidden = false;
    for (let i = 0; i < 40; i += 1) await out.pass(0.05);
    assert.ok(ctx.ahead.reserve < RESERVE + 0.1 && ctx.ahead.gaps === 0, `${ctx.ahead.reserve}`);
  } finally { delete globalThis.document; }
});

test('paused, nothing is made and nothing is lost', async () => {
  const { ctx, out } = await open();
  await out.pass(0.1);
  await ctx.suspend();
  await settle();
  const { length } = out.chunks;
  const { heard } = ctx;
  await settle();
  assert.equal(ctx.state, 'suspended');
  assert.equal(out.chunks.length, length);
  await ctx.resume();
  await out.pass(0.05);
  assert.ok(Math.abs(ctx.heard - heard - 0.05) < 1e-6);
  assert.equal(ctx.ahead.gaps, 0);
});

test('a context that cannot render says so once, and lets go of the speaker', async () => {
  OfflineAudioContext.broken = true;
  const { calls, out } = await open();
  OfflineAudioContext.broken = false;
  await wait(100);
  assert.equal(calls.failed, 1);
  assert.equal(out.state, 'closed');
});

test('the engine: an iPhone plays from the reserve, the address can choose, a key goes direct', async () => {
  const { createEngine } = await import('../src/scripts/ambient-engine.js');
  const real = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const as = async ({ phone, search = '' }) => {
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { userAgent: phone ? 'iPhone' : 'Mac', audioSession: { type: 'auto' } } });
    globalThis.HTMLInputElement = class { get switch() { return false; } };
    globalThis.location = { search };
    const engine = createEngine({});
    await engine.start();
    await settle();
    return engine;
  };
  try {
    for (const [who, want] of [
      [{ phone: true }, 'reserve'], [{ phone: false }, 'direct'],
      [{ phone: true, search: '?sound=direct' }, 'direct'], [{ phone: false, search: '?sound=ahead' }, 'reserve'],
    ]) {
      const engine = await as(who);
      assert.equal(engine.getOutputInfo().mode, want, JSON.stringify(who));
      engine.stop();
    }
    const engine = await as({ phone: true });
    const speaker = lives.at(-1);
    await speaker.pass(0.3);
    assert.equal(engine.noteOn('melody', 60, 0.8), true);
    assert.equal(engine.getOutputInfo().mode, 'direct', 'a key must sound under the hand');
    assert.equal(engine.running, true);
    engine.stop();
    // A long piece moves to a new context at a barline, and goes on.
    const long = await as({ phone: true });
    const out = lives.at(-1);
    const old = long.getOutputAnalyser().context;
    Object.defineProperty(old, 'spent', { get: () => true });
    const bars = [];
    const moves = [];
    long.on('bar', (e) => bars.push(e.bar));
    long.on('rebuilt', (e) => moves.push(e.by > 0));
    for (let i = 0; i < 400 && bars.length < 4; i += 1) await out.pass(0.05);
    assert.deepEqual(moves, [true], 'it moved, once');
    assert.notEqual(long.getOutputAnalyser().context, old);
    bars.slice(1).forEach((n, i) => assert.equal(n, bars[i] + 1, `bars ${bars}`));
    assert.equal(long.getOutputInfo().ahead.gaps, 0);
    long.stop();
  } finally { Object.defineProperty(globalThis, 'navigator', real); }
});

let failed = 0;
for (const [name, fn] of tests) {
  try { await fn(); console.log(`ok   ${name}`); } catch (error) { failed += 1; console.log(`FAIL ${name}\n     ${String(error && error.stack).slice(0, 700)}`); }
}
console.log(`\n${tests.length - failed}/${tests.length} passed`);
process.exit(failed ? 1 : 0);
