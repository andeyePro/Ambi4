/**
 * Playing from a reserve: the phone's route to the speaker.
 *
 * A browser works a live AudioContext out a few thousandths of a second before
 * it is heard, and a phone that is late once (an app swiped away, a tab drawn)
 * clicks. Here the whole mix is worked out half a second ahead in an
 * OfflineAudioContext, a CHUNK at a time, and a second context that does
 * nothing else plays the chunks end to end. That one has no worklet, on
 * purpose: in Safari a worklet takes a context off its real-time thread.
 * See docs/engine-v2-contract.md, "The phone's reserve".
 *
 * `openAhead` answers the OfflineAudioContext itself, wearing what the engine
 * asks of a live one (state, resume, suspend, close), so nothing that builds
 * on it knows the difference. Its currentTime is where the work has got to;
 * `heard` is the same clock at the ear.
 */

/** Frames worked out at a time: 85 ms at 48 kHz. An analyser hands them over, so a power of two. */
export const CHUNK = 4096;
/** Seconds kept ready. What a dial moves is heard this much later. */
export const RESERVE = 0.5;
/**
 * And once the page is hidden, when nobody is at a dial. Made at once: a phone
 * goes on for a moment, then can hold this thread up for a second or two.
 */
export const HIDDEN = 3;
/** The first chunk after silence sounds this soon. */
const START = 0.06;
/**
 * An offline context keeps all it renders, 11 MB a minute: at TURN seconds the
 * piece moves to a new one, or at LENGTH if a take is being saved (10 minutes at most).
 */
const TURN = 5 * 60;
const LENGTH = 16 * 60;

// A note reaches a kept worklet node as a message, and an offline render does
// not wait for one. What this sends back was behind it in the same queue.
const ECHO = `registerProcessor('ambi4-echo', class extends AudioWorkletProcessor {
  constructor() { super(); this.port.onmessage = (e) => this.port.postMessage(e.data); }
  process() { return true; }
});`;

/**
 * `before(still)` is called ahead of each chunk, with the clock standing
 * still, and must schedule whatever starts inside it. `failed` is called once
 * if the work cannot go on.
 */
export function openAhead(Context, { before, failed, turn = TURN, length = LENGTH }) {
  const Offline = globalThis.OfflineAudioContext;
  if (typeof Offline !== 'function' || typeof AudioWorkletNode !== 'function' || !('suspend' in Offline.prototype)) return null;
  const out = new Context();
  const rate = out.sampleRate;
  const gate = out.createGain();
  gate.connect(out.destination);
  const info = { reserve: 0, lowest: null, gaps: 0, lost: 0 };
  const queued = new Set();
  let takes = [];
  let at = 0;          // the frame of `out` the next chunk starts on
  let fresh = true;    // nothing is queued, and that is as it should be
  let full = false;    // the reserve has filled since
  let busy = false;
  let making = 0;      // which chunk is being worked out, counted from 1; 0 between two
  let asked = 0;
  let over = false;
  let changed = null;
  let streamDest = null;

  // Whether the speaker's clock runs, whatever its state is called: after an
  // interruption Safari can leave a context that plays named 'interrupted'.
  let seen = 0;
  const runs = () => { const was = seen; seen = out.currentTime; return out.state === 'running' || seen > was; };
  const ready = () => (fresh ? 0 : at / rate - out.currentTime);

  function take() {
    const off = new Offline(1, Math.ceil(rate * length / CHUNK) * CHUNK, rate);
    const tail = off.createGain();
    tail.channelCount = 2;
    tail.channelCountMode = 'explicit';
    const split = off.createChannelSplitter(2);
    tail.connect(split);
    const ears = [0, 1].map((channel) => {
      const ear = off.createAnalyser();
      ear.fftSize = CHUNK;
      split.connect(ear, channel);
      return ear;
    });
    // Nothing is heard from here; it keeps the graph running.
    ears[0].connect(off.destination);
    // Its own two, before the live context's take their names.
    const halt = off.suspend.bind(off);
    const go = off.resume.bind(off);
    const self = { off, done: 0, ends: Infinity, started: false };
    let echo = null;
    let heardBack = null;
    const url = URL.createObjectURL(new Blob([ECHO], { type: 'text/javascript' }));
    self.ready = off.audioWorklet.addModule(url).then(() => {
      echo = new AudioWorkletNode(off, 'ambi4-echo', { numberOfInputs: 0 });
      echo.port.onmessage = () => heardBack?.();
    }, () => {}).then(() => URL.revokeObjectURL(url));
    self.settle = () => echo && new Promise((done) => {
      const late = setTimeout(done, 100);
      heardBack = () => { clearTimeout(late); done(); };
      echo.port.postMessage(0);
    });
    self.render = async () => {
      const there = halt((self.done + CHUNK) / rate);
      if (self.started) go().catch(fail);
      else { self.started = true; self.all = off.startRendering(); self.all.catch(fail); }
      await there;
      self.done += CHUNK;
      const sound = out.createBuffer(2, CHUNK, rate);
      ears.forEach((ear, channel) => ear.getFloatTimeDomainData(sound.getChannelData(channel)));
      return sound;
    };
    // Safari gives back what a dropped context rendered only once it has run to
    // its end, and the samples been moved out of it: with nothing connected, a
    // tenth of a second. Left alone they stayed, every context's. transfer(0)
    // frees them there and then, a clone when the collector next comes by.
    self.drop = () => {
      if (!self.started) return;
      tail.disconnect();
      ears[0].disconnect();
      // An open port keeps its handler, and the handler everything above.
      if (echo) { echo.port.onmessage = null; echo.port.close?.(); echo = null; }
      go().catch(() => {});
      self.all.then((all) => { const { buffer } = all.getChannelData(0); if (buffer.transfer) buffer.transfer(0); else structuredClone(buffer, { transfer: [buffer] }); }, () => {});
    };
    const own = (get, set) => ({ get, set, configurable: true });
    Object.defineProperties(off, {
      state: own(() => (over ? 'closed' : out.state)),
      baseLatency: own(() => out.baseLatency),
      outputLatency: own(() => (out.outputLatency || 0) + ready()),
      onstatechange: own(() => changed, (fn) => { changed = fn; }),
      heard: own(() => self.done / rate - Math.max(0, ready())),
      awake: own(() => out.currentTime),
      making: own(() => making),
      ahead: own(() => ({ ...info, reserve: ready() })),
      spent: own(() => self.done > rate * (off.taking ? length - 30 : turn)),
    });
    return Object.assign(off, {
      resume() { const woken = out.resume(); pump(); return woken; },
      suspend: () => out.suspend(),
      close,
      addEventListener: out.addEventListener.bind(out),
      removeEventListener: out.removeEventListener.bind(out),
      /** What is heard, faded to `level` over `seconds`, now and not a reserve later. */
      fade(level, seconds) {
        const { gain } = gate;
        const now = out.currentTime;
        const from = gain.value;
        gain.cancelScheduledValues(now);
        gain.setValueAtTime(from, now);
        gain.linearRampToValueAtTime(level, now + seconds);
      },
      /** A new piece: what the last one left ready is not played. */
      clear() {
        for (const node of queued) { try { node.stop(); } catch { /* spent */ } }
        queued.clear();
        fresh = true;
        full = false;
        gate.gain.cancelScheduledValues(0);
        gate.gain.value = 1;
        pump();
      },
      /** The engine's mix goes in here; answers its output route. */
      sink(node) {
        node.connect(tail);
        try { if (!streamDest) gate.connect(streamDest = out.createMediaStreamDestination()); } catch { streamDest = null; }
        return { mode: 'reserve', streamDest };
      },
      /** A new clock beside this one, for turn(). Its worklets want loading first. */
      next: () => take(), // not `take` itself: its arrows would keep this context as their `this`
      /** From this chunk on `to` plays too, its 0 being this moment; this one rings on for `seconds`. */
      turn(to, seconds) {
        self.ends = self.done + seconds * rate;
        takes.push(to.own);
      },
      own: self,
    });
  }

  async function pump() {
    if (busy) return;
    busy = true;
    try {
      while (!over && runs() && ready() < (globalThis.document?.hidden ? HIDDEN : RESERVE)) {
        await takes[0].ready;
        before();
        takes = takes.filter((one) => one.done < one.ends || one.drop());
        const now = takes;
        await Promise.all(now.map((one) => one.settle()));
        making = asked += 1;
        const sounds = await Promise.all(now.map((one) => one.render()));
        making = 0;
        if (!over) queue(sounds);
      }
      if (ready() >= RESERVE) full = true;
    } catch (error) {
      fail(error);
    } finally {
      busy = false;
      if (over) for (const one of takes) one.drop();
    }
  }

  function queue(sounds) {
    const now = Math.ceil(out.currentTime * rate);
    const late = now - at;
    if (!fresh && full) info.lowest = Math.min(info.lowest ?? RESERVE, Math.max(0, -late / rate));
    const gap = !fresh && late > 0;
    if (gap) {
      info.gaps += 1;
      info.lost += late / rate + START;
      full = false;
    }
    if (fresh || gap) at = now + Math.ceil(START * rate);
    fresh = false;
    for (const sound of sounds) {
      if (gap) for (const channel of [0, 1]) { const x = sound.getChannelData(channel); for (let i = 0; i < 256; i += 1) x[i] *= i / 256; }
      const node = out.createBufferSource();
      node.buffer = sound;
      node.connect(gate);
      node.onended = () => { queued.delete(node); node.disconnect(); pump(); };
      node.start(at / rate);
      queued.add(node);
    }
    at += CHUNK;
  }

  function fail() {
    if (over) return;
    close();
    failed();
  }

  function close() {
    if (over) return Promise.resolve();
    over = true;
    const heard = out.state === 'running';
    if (heard) takes[0].off.fade(0, 0.03);
    // Not under a chunk still being made: pump() lets go of them then.
    if (!busy) for (const one of takes) one.drop();
    return heard ? new Promise((done) => { setTimeout(done, 60); }).then(() => out.close()) : out.close();
  }

  out.onstatechange = (event) => { pump(); changed?.(event); };
  const first = take();
  takes = [first.own];
  return first;
}
