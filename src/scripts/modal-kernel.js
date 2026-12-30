/**
 * modal-kernel.js — struck and plucked instruments as what they physically are:
 * a set of modes, each a sine wave with its own level and its own way of dying,
 * and the short noise of the finger, the pick or the stick.
 *
 * Pure DSP, no Web Audio, so Node measures the bytes the browser plays. Like
 * pluck-kernel.js, the worklet is built from the SOURCE TEXT of
 * `createModalNote` and `defineModalProcessor`: neither may read anything
 * outside its own body.
 *
 * `options`:
 *   sampleRate, seed
 *   modes   flat, five numbers a mode: Hz, level, T60 of the first part of its
 *           decay, T60 of the rest, share of the level in the first part
 *   noise   flat, six numbers a band: centre Hz, Q, level, T60 of the first
 *           part, T60 of the rest, share in the first part
 *   drop    { cents, time }: the pitch starts this far above and falls (a drum)
 *   bend    { cents, time }: the pitch starts this far below and rises (a string)
 *   vibrato { cents, rate, delay }
 *   drive   0–1: a valve amplifier, from clean to breaking up
 *   cab     true for a guitar loudspeaker after it
 *   gain    the level out
 */
export function createModalNote(options) {
  const o = options || {};
  const sr = o.sampleRate > 3000 ? o.sampleRate : 48000;
  let seed = (Number.isFinite(o.seed) ? Math.floor(o.seed) : 1) >>> 0;
  const random = () => {
    seed = (seed + 0x6D2B79F5) >>> 0;
    let t = seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const fall = (t60) => Math.pow(10, -3 / (Math.max(0.004, t60) * sr));

  // -- the modes: a rotating pair each, its level the sum of two decays.
  const m = o.modes || [];
  const count = Math.floor(m.length / 5);
  const hz = new Float64Array(count);
  const re = new Float64Array(count);
  const im = new Float64Array(count);
  const cos = new Float64Array(count);
  const sin = new Float64Array(count);
  const e1 = new Float64Array(count);
  const e2 = new Float64Array(count);
  const k1 = new Float64Array(count);
  const k2 = new Float64Array(count);
  let live = 0;
  for (let i = 0; i < count; i++) {
    const f = m[i * 5];
    if (!(f > 0) || f > sr * 0.45) continue;
    const phase = random() * 2 * Math.PI;
    hz[live] = f;
    re[live] = Math.sin(phase);
    im[live] = Math.cos(phase);
    e1[live] = m[i * 5 + 1] * m[i * 5 + 4];
    e2[live] = m[i * 5 + 1] * (1 - m[i * 5 + 4]);
    k1[live] = fall(m[i * 5 + 2]);
    k2[live] = fall(m[i * 5 + 3]);
    live += 1;
  }

  // -- the noise: one white source through a bandpass a band.
  const b = o.noise || [];
  const bands = Math.floor(b.length / 6);
  const nb = new Float64Array(bands * 9); // b0 a1 a2 z1 z2 e1 e2 k1 k2
  for (let i = 0; i < bands; i++) {
    const f = Math.min(b[i * 6], sr * 0.45);
    const w = (2 * Math.PI * f) / sr;
    const alpha = Math.sin(w) / (2 * b[i * 6 + 1]);
    const at = i * 9;
    nb[at] = alpha / (1 + alpha);
    nb[at + 1] = (-2 * Math.cos(w)) / (1 + alpha);
    nb[at + 2] = (1 - alpha) / (1 + alpha);
    // Level is the RMS of the band as it starts, whatever its width.
    const level = b[i * 6 + 2] * Math.sqrt((3 * b[i * 6 + 1] * sr) / (Math.PI * f)) ;
    nb[at + 5] = level * b[i * 6 + 5];
    nb[at + 6] = level * (1 - b[i * 6 + 5]);
    nb[at + 7] = fall(b[i * 6 + 3]);
    nb[at + 8] = fall(b[i * 6 + 4]);
  }

  // -- the loudspeaker: three biquads in series.
  const cab = [];
  const biquad = (type, f, q, db) => {
    const w = (2 * Math.PI * Math.min(f, sr * 0.45)) / sr;
    const c = Math.cos(w);
    const alpha = Math.sin(w) / (2 * q);
    const A = Math.pow(10, (db || 0) / 40);
    let n;
    let a0 = 1 + alpha;
    let a2 = 1 - alpha;
    if (type === 'low') n = [(1 - c) / 2, 1 - c, (1 - c) / 2];
    else if (type === 'high') n = [(1 + c) / 2, -(1 + c), (1 + c) / 2];
    else { n = [1 + alpha * A, -2 * c, 1 - alpha * A]; a0 = 1 + alpha / A; a2 = 1 - alpha / A; }
    cab.push({ b0: n[0] / a0, b1: n[1] / a0, b2: n[2] / a0, a1: (-2 * c) / a0, a2: a2 / a0, z1: 0, z2: 0 });
  };
  if (o.cab) {
    biquad('high', 85, 0.8);
    biquad('peak', 2300, 1.1, 5);
    biquad('peak', 420, 0.9, -3);
    biquad('low', 4700, 0.75);
    biquad('low', 5600, 0.6);
  }

  const drive = Math.min(1, Math.max(0, o.drive || 0));
  const push = 1 + 14 * drive * drive + 3 * drive;
  const lean = 0.18 * drive; // a valve is not even: it adds second harmonic
  const settle = Math.tanh(lean);
  const makeup = drive > 0 ? 1 / (Math.pow(push, 0.72) * (1 + 1.3 * drive)) : 1;
  const drop = o.drop || null;
  const bend = o.bend || null;
  const vib = o.vibrato || null;
  const moving = Boolean((drop && drop.cents) || (bend && bend.cents) || (vib && vib.cents));
  const gain = o.gain > 0 ? o.gain : 1;
  let n = 0;
  let dcIn = 0;
  let dcOut = 0;

  const tune = () => {
    const t = n / sr;
    let cents = 0;
    if (drop && drop.cents) cents += drop.cents * Math.exp(-t / Math.max(0.002, drop.time));
    if (bend && bend.cents) {
      const u = Math.min(1, t / Math.max(0.01, bend.time));
      cents -= bend.cents * (1 - u * u * (3 - 2 * u));
    }
    if (vib && vib.cents) {
      const u = Math.min(1, Math.max(0, (t - vib.delay) / 0.25));
      // A finger pushes a string sharp and lets it back; it cannot go flat.
      cents += vib.cents * u * (0.5 - 0.5 * Math.cos(2 * Math.PI * vib.rate * (t - vib.delay)));
    }
    const ratio = Math.pow(2, cents / 1200);
    for (let i = 0; i < live; i++) {
      const w = (2 * Math.PI * Math.min(hz[i] * ratio, sr * 0.48)) / sr;
      cos[i] = Math.cos(w);
      sin[i] = Math.sin(w);
    }
  };

  const next = () => {
    if (n === 0 || (moving && n % 32 === 0)) tune();
    n += 1;
    let y = 0;
    for (let i = 0; i < live; i++) {
      const r = re[i] * cos[i] - im[i] * sin[i];
      im[i] = re[i] * sin[i] + im[i] * cos[i];
      re[i] = r;
      y += r * (e1[i] + e2[i]);
      e1[i] *= k1[i];
      e2[i] *= k2[i];
    }
    if (bands) {
      const x = random() * 2 - 1;
      for (let at = 0; at < nb.length; at += 9) {
        const v = nb[at] * x + nb[at + 3];
        nb[at + 3] = nb[at + 4] - nb[at + 1] * v;
        nb[at + 4] = -nb[at] * x - nb[at + 2] * v;
        y += v * (nb[at + 5] + nb[at + 6]);
        nb[at + 5] *= nb[at + 7];
        nb[at + 6] *= nb[at + 8];
      }
    }
    if (drive > 0) {
      const v = (Math.tanh(y * push + lean) - settle) * makeup;
      dcOut = v - dcIn + 0.9985 * dcOut;
      dcIn = v;
      y = dcOut;
    }
    for (let i = 0; i < cab.length; i++) {
      const s = cab[i];
      const v = s.b0 * y + s.z1;
      s.z1 = s.b1 * y - s.a1 * v + s.z2;
      s.z2 = s.b2 * y - s.a2 * v;
      y = v;
    }
    return y * gain;
  };
  return { next };
}

/**
 * The AudioWorkletProcessor, called in the worklet scope with the factory.
 * One node a note: silent until `start` and from `stop`, which a { stop }
 * message moves, as the plucked string's does. The voice's own envelope owns
 * the onset and the release.
 */
export function defineModalProcessor(factory) {
  /* global AudioWorkletProcessor, registerProcessor, currentTime, sampleRate */
  class ModalProcessor extends AudioWorkletProcessor {
    constructor(init) {
      super();
      const o = (init && init.processorOptions) || {};
      this.o = o;
      this.start = typeof o.start === 'number' ? o.start : 0;
      this.stop = typeof o.stop === 'number' ? o.stop : Infinity;
      this.note = null;
      if (this.port) {
        this.port.onmessage = (event) => {
          const data = event && event.data;
          if (data && typeof data.stop === 'number' && data.stop === data.stop) this.stop = data.stop;
        };
      }
    }

    process(inputs, outputs) {
      const out = outputs[0] && outputs[0][0];
      if (!out) return currentTime < this.stop;
      for (let i = 0; i < out.length; i++) {
        const t = currentTime + i / sampleRate;
        if (t < this.start || t >= this.stop) { out[i] = 0; continue; }
        if (!this.note) this.note = factory(Object.assign({}, this.o, { sampleRate }));
        // `fade`: a string of a strummed chord starts after the envelope has opened.
        const fade = this.o.fade > 0 ? Math.min(1, (t - this.start) / this.o.fade) : 1;
        out[i] = this.note.next() * fade;
      }
      return currentTime < this.stop;
    }
  }
  registerProcessor('ambi4-modal-note', ModalProcessor);
}

export const MODAL_PROCESSOR = 'ambi4-modal-note';

export function modalWorkletSource() {
  return `(${defineModalProcessor.toString()})(${createModalNote.toString()});\n`;
}
