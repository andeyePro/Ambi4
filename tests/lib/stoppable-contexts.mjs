/**
 * AudioContext and OfflineAudioContext a test can stop, break or freeze. The
 * speaker's clock is moved by hand, with pass().
 */
export const SR = 48000;
export const wait = (ms) => new Promise((r) => setTimeout(r, ms));
export const settle = async () => { for (let i = 0; i < 40; i += 1) await new Promise((r) => setImmediate(r)); };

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
export const lives = [];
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
globalThis.OfflineAudioContext = class extends Base {
  constructor(channels, length, rate) { super(); this.length = length; this.sampleRate = rate; this.currentTime = 0; this.state = 'suspended'; }
  suspend(time) { return new Promise((done) => { this.stopsAt = { time, done }; }); }
  run() {
    if (OfflineAudioContext.frozen) return new Promise(() => {});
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
