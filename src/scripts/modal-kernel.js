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
 *   dark    Hz: that noise is this much duller first, 12 dB an octave above here
 *   drop    { cents, time }: the pitch starts this far above and falls (a drum)
 *   rise    seconds over which it opens, as a finger lets a string go (0: at once)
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

  const rise = o.rise > 0 ? Math.round(o.rise * sr) : 0;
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
    // A drum head starts from rest, and so does a string let go over a `rise`.
    const phase = random() * (o.drop || rise ? 0.5 : 2 * Math.PI);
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

  // The white source goes through two more poles for a soft thing on a string.
  const dull = o.dark > 0 ? 1 - Math.exp((-2 * Math.PI * o.dark) / sr) : 1;
  let once = 0;
  let x = 0;

  const drop = o.drop || null;
  const moving = Boolean(drop && drop.cents);
  const gain = o.gain > 0 ? o.gain : 1;
  let n = 0;

  const tune = () => {
    const t = n / sr;
    let cents = 0;
    if (drop && drop.cents) cents += drop.cents * Math.exp(-t / Math.max(0.002, drop.time));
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
      once += dull * (random() * 2 - 1 - once);
      x += dull * (once - x);
      for (let at = 0; at < nb.length; at += 9) {
        const v = nb[at] * x + nb[at + 3];
        nb[at + 3] = nb[at + 4] - nb[at + 1] * v;
        nb[at + 4] = -nb[at] * x - nb[at + 2] * v;
        y += v * (nb[at + 5] + nb[at + 6]);
        nb[at + 5] *= nb[at + 7];
        nb[at + 6] *= nb[at + 8];
      }
    }
    // Smooth at both ends: a level that arrives in a step or a corner is a click.
    if (n <= rise) y *= 0.5 - 0.5 * Math.cos((Math.PI * n) / rise);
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
        out[i] = this.note.next();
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
