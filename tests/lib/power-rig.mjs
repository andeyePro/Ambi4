/**
 * What the app COSTS while it plays, as counts that do not depend on how busy
 * the machine is: scheduler wakes, animation frames asked for, canvas calls,
 * DOM writes, timers, audio nodes made and left connected, parameter events.
 *
 * Everything runs on a virtual clock (setTimeout, setInterval, the frame
 * callback, Date.now, performance.now, the ticker Worker and the AudioContext's
 * currentTime all read it), so a minute of playing takes a second or two and
 * always gives the same numbers. Nothing here renders audio.
 *
 * It lives in tests/lib/ so tests/all.mjs never runs it as a suite.
 */

const real = {
  setTimeout: globalThis.setTimeout,
  setImmediate: globalThis.setImmediate,
};

export function createClock({ frameMs = 1000 / 60 } = {}) {
  let now = 0; // ms
  let nextId = 1;
  const timers = new Map(); // id -> { at, every, fn }
  const frames = new Map();
  let nextFrame = frameMs;
  const counts = { timerFires: 0, frameRequests: 0, framesWoken: 0, workerWakes: 0 };
  const clockHooks = new Set(); // run after every step, given `now`
  let hidden = () => false;

  const add = (fn, ms, every) => {
    const id = nextId++;
    const delay = Math.max(1, Number(ms) || 0);
    timers.set(id, { at: now + delay, every: every ? delay : 0, fn, kind: 'timer' });
    return id;
  };
  const clock = {
    get now() { return now; },
    counts,
    /** Timers the page itself holds (the workers' own are not in it). */
    get liveTimers() { return [...timers.values()].filter((t) => t.kind === 'timer').length; },
    get liveIntervals() { return [...timers.values()].filter((t) => t.kind === 'timer' && t.every).length; },
    get liveWorkers() { return [...timers.values()].filter((t) => t.kind === 'worker').length; },
    get pendingFrames() { return frames.size; },
    setHidden(fn) { hidden = fn; },
    onStep(fn) { clockHooks.add(fn); return () => clockHooks.delete(fn); },
    setTimeout: (fn, ms, ...args) => add(() => fn(...args), ms, false),
    setInterval: (fn, ms, ...args) => add(() => fn(...args), ms, true),
    clear: (id) => { timers.delete(id && typeof id === 'object' ? id.id : id); },
    requestAnimationFrame(fn) {
      counts.frameRequests += 1;
      const id = nextId++;
      frames.set(id, fn);
      return id;
    },
    cancelAnimationFrame(id) { frames.delete(id); },
    /** Move the clock on by `ms`, firing everything due in order. */
    async advance(ms, { yieldEvery = 1 } = {}) {
      const target = now + ms;
      let steps = 0;
      for (;;) {
        let dueId = null;
        let due = null;
        for (const [id, t] of timers) if (!due || t.at < due.at) { due = t; dueId = id; }
        const frameAt = frames.size && !hidden() ? nextFrameAt() : Infinity;
        const at = Math.min(due ? due.at : Infinity, frameAt);
        if (at > target) break;
        now = at;
        for (const hook of clockHooks) hook(now);
        if (frameAt <= (due ? due.at : Infinity)) {
          nextFrame = frameAt + frameMs;
          const batch = [...frames.values()];
          frames.clear();
          counts.framesWoken += 1;
          for (const fn of batch) fn(now);
        } else {
          if (due.every) due.at = now + due.every;
          else timers.delete(dueId);
          if (due.kind === 'worker') counts.workerWakes += 1;
          else counts.timerFires += 1;
          due.fn();
        }
        steps += 1;
        if (steps % yieldEvery === 0) await new Promise((r) => real.setImmediate(r));
      }
      now = target;
      for (const hook of clockHooks) hook(now);
      await new Promise((r) => real.setImmediate(r));
    },
  };
  function nextFrameAt() {
    while (nextFrame <= now) nextFrame += frameMs;
    return nextFrame;
  }
  /** The engine's ticker protocol: a posted number > 0 is an interval, 0 stops it. */
  clock.Worker = class VirtualWorker {
    constructor() { this.onmessage = null; this.id = null; }
    postMessage(ms) {
      if (this.id !== null) timers.delete(this.id);
      this.id = null;
      if (!(ms > 0)) return;
      this.id = nextId++;
      timers.set(this.id, { at: now + ms, every: ms, kind: 'worker', fn: () => this.onmessage?.({ data: 0 }) });
    }
    terminate() { if (this.id !== null) timers.delete(this.id); this.id = null; }
  };
  clock.install = (target = globalThis) => {
    const perf = target.performance;
    Object.assign(target, {
      setTimeout: clock.setTimeout,
      setInterval: clock.setInterval,
      clearTimeout: clock.clear,
      clearInterval: clock.clear,
      Worker: clock.Worker,
    });
    const epoch = 1_760_000_000_000;
    Date.now = () => epoch + now;
    if (perf) Object.defineProperty(perf, 'now', { configurable: true, value: () => now });
  };
  return clock;
}

// ---------------------------------------------------------------------------
// A counting AudioContext on that clock
// ---------------------------------------------------------------------------

export function createAudioRig(clock) {
  const made = {}; // kind -> count ever made
  let params = 0;
  const contexts = [];
  const bump = (kind) => { made[kind] = (made[kind] || 0) + 1; };

  function param(value = 0) {
    const p = { value, defaultValue: value };
    for (const m of ['setValueAtTime', 'linearRampToValueAtTime', 'exponentialRampToValueAtTime',
      'setTargetAtTime', 'setValueCurveAtTime', 'cancelScheduledValues', 'cancelAndHoldAtTime']) {
      p[m] = (v) => {
        params += 1;
        if (typeof v === 'number' && !m.startsWith('cancel')) p.value = v;
        return p;
      };
    }
    return p;
  }

  class CountingContext {
    constructor() {
      this.state = 'running';
      this.sampleRate = 48000;
      this.baseLatency = 0.01;
      this.outputLatency = 0.02;
      this.time = 0;
      this.last = clock.now;
      this.wired = new Set(); // nodes with at least one outgoing connection
      this.playing = new Set(); // sources started and not yet ended
      this.watchers = new Set();
      this.destination = this.node('destination');
      this.listener = {};
      clock.onStep(() => this.run());
      contexts.push(this);
    }

    get currentTime() { this.run(); return this.time; }

    run() {
      const dt = (clock.now - this.last) / 1000;
      this.last = clock.now;
      if (this.state === 'running') this.time += dt;
      for (const source of [...this.playing]) {
        if (source.stopAt !== null && source.stopAt <= this.time) {
          this.playing.delete(source);
          source.onended?.({});
        }
      }
    }

    node(kind, extra = {}) {
      bump(kind);
      const ctx = this;
      const node = {
        kind,
        context: ctx,
        out: new Set(),
        connect(target) { node.out.add(target); ctx.wired.add(node); return target; },
        disconnect(target) {
          if (target) node.out.delete(target); else node.out.clear();
          if (!node.out.size) ctx.wired.delete(node);
        },
        addEventListener() {},
        removeEventListener() {},
        ...extra,
      };
      return node;
    }

    source(kind, extra) {
      const node = this.node(kind, { onended: null, stopAt: null, ...extra });
      node.start = () => { this.playing.add(node); };
      node.stop = (t = 0) => { node.stopAt = Math.max(t, this.time); };
      return node;
    }

    createGain() { return this.node('gain', { gain: param(1) }); }
    createOscillator() { return this.source('oscillator', { frequency: param(440), detune: param(0), type: 'sine', setPeriodicWave() {} }); }
    createBufferSource() { return this.source('bufferSource', { buffer: null, playbackRate: param(1), detune: param(0), loop: false }); }
    createConstantSource() { return this.source('constantSource', { offset: param(1) }); }
    createBiquadFilter() { return this.node('biquad', { type: 'lowpass', frequency: param(350), Q: param(1), gain: param(0), detune: param(0) }); }
    createStereoPanner() { return this.node('panner', { pan: param(0) }); }
    createDelay() { return this.node('delay', { delayTime: param(0) }); }
    createConvolver() { return this.node('convolver', { buffer: null, normalize: true }); }
    createDynamicsCompressor() {
      return this.node('compressor', { threshold: param(-24), knee: param(30), ratio: param(12), attack: param(0.003), release: param(0.25), reduction: 0 });
    }
    createWaveShaper() { return this.node('shaper', { curve: null, oversample: 'none' }); }
    createAnalyser() {
      // A sine, so a scope that asks is given a trace to draw.
      const fill = (a, mid, amp) => { for (let i = 0; i < a.length; i++) a[i] = mid + amp * Math.sin(i / 9); };
      return this.node('analyser', {
        fftSize: 2048, smoothingTimeConstant: 0.8, minDecibels: -100, maxDecibels: -30,
        get frequencyBinCount() { return this.fftSize / 2; },
        getByteTimeDomainData: (a) => fill(a, 128, 60),
        getFloatTimeDomainData: (a) => fill(a, 0, 0.4),
        getByteFrequencyData: (a) => a.fill(0),
        getFloatFrequencyData: (a) => a.fill(-100),
      });
    }
    createMediaStreamDestination() { return this.node('streamDestination', { stream: { getTracks: () => [] } }); }
    createBuffer(channels, length, sampleRate) {
      const data = Array.from({ length: channels }, () => new Float32Array(length));
      return { numberOfChannels: channels, length, sampleRate, duration: length / sampleRate, getChannelData: (i) => data[i] };
    }
    createPeriodicWave() { return {}; }
    move(state) {
      this.run();
      if (this.state !== state) {
        this.state = state;
        this.onstatechange?.({});
        for (const fn of [...this.watchers]) fn({});
      }
      return Promise.resolve();
    }
    resume() { return this.move('running'); }
    suspend() { return this.move('suspended'); }
    close() { return this.move('closed'); }
    addEventListener(type, fn) { if (type === 'statechange') this.watchers.add(fn); }
    removeEventListener(type, fn) { this.watchers.delete(fn); }
  }

  return {
    CountingContext,
    contexts,
    get paramEvents() { return params; },
    get madeTotal() { return Object.values(made).reduce((a, b) => a + b, 0); },
    made,
    /** Nodes still wired to something, and sources still sounding, in the live context. */
    alive() {
      const ctx = contexts[contexts.length - 1];
      if (!ctx) return { wired: 0, sources: 0, convolvers: 0 };
      ctx.run();
      return {
        wired: ctx.wired.size,
        // A suspended context renders nothing: what is left in it costs nothing.
        sources: ctx.state === 'running' ? ctx.playing.size : 0,
        frozen: ctx.state === 'running' ? 0 : ctx.playing.size,
        contextState: ctx.state,
        oscillators: [...ctx.playing].filter((n) => n.kind === 'oscillator').length,
        convolvers: [...ctx.wired].filter((n) => n.kind === 'convolver').length,
      };
    },
  };
}

export function seededRandom(seed = 0x0badf00d) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
