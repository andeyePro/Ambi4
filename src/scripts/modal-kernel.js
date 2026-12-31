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

  // One mode at a time over a run of samples, not one sample at a time over the
  // modes: the same sums in the same order, at a fraction of the work. A mode or
  // a band 180 dB down is asleep, and is no longer worked out.
  const mix = new Float64Array(128);
  const hiss = new Float64Array(128);
  const ASLEEP = 1e-9 / gain;
  let ringing = bands ? nb.length : 0;
  /** Write the next samples of the note into out[from..to). */
  const run = (out, from, to) => {
    while (from < to) {
      if (n === 0 || (moving && n % 32 === 0)) tune();
      const size = Math.min(to - from, moving ? 32 - (n % 32) : 128);
      for (let i = 0; i < size; i++) mix[i] = 0;
      let kept = 0;
      for (let k = 0; k < live; k++) {
        const c = cos[k]; const s = sin[k]; const f1 = k1[k]; const f2 = k2[k];
        let a = re[k]; let b = im[k]; let p = e1[k]; let q = e2[k];
        for (let i = 0; i < size; i++) {
          const r = a * c - b * s;
          b = a * s + b * c;
          a = r;
          mix[i] += r * (p + q);
          p *= f1;
          q *= f2;
        }
        if (p + q < ASLEEP) continue;
        re[kept] = a; im[kept] = b; e1[kept] = p; e2[kept] = q;
        if (kept !== k) { hz[kept] = hz[k]; cos[kept] = c; sin[kept] = s; k1[kept] = f1; k2[kept] = f2; }
        kept += 1;
      }
      live = kept;
      if (ringing) {
        for (let i = 0; i < size; i++) {
          once += dull * (random() * 2 - 1 - once);
          hiss[i] = x += dull * (once - x);
        }
        kept = 0;
        for (let at = 0; at < ringing; at += 9) {
          const b0 = nb[at]; const b1 = nb[at + 1]; const b2 = nb[at + 2]; const f1 = nb[at + 7]; const f2 = nb[at + 8];
          let z1 = nb[at + 3]; let z2 = nb[at + 4]; let p = nb[at + 5]; let q = nb[at + 6];
          for (let i = 0; i < size; i++) {
            const h = hiss[i];
            const v = b0 * h + z1;
            z1 = z2 - b1 * v;
            z2 = -b0 * h - b2 * v;
            mix[i] += v * (p + q);
            p *= f1;
            q *= f2;
          }
          if (p + q < ASLEEP) continue;
          nb[kept] = b0; nb[kept + 1] = b1; nb[kept + 2] = b2; nb[kept + 3] = z1; nb[kept + 4] = z2;
          nb[kept + 5] = p; nb[kept + 6] = q; nb[kept + 7] = f1; nb[kept + 8] = f2;
          kept += 9;
        }
        ringing = kept;
      }
      // Smooth at both ends: a level that arrives in a step or a corner is a click.
      for (let i = 0; i < size && n + i < rise; i++) mix[i] *= 0.5 - 0.5 * Math.cos((Math.PI * (n + i + 1)) / rise);
      for (let i = 0; i < size; i++) out[from + i] = mix[i] * gain;
      n += size;
      from += size;
    }
  };
  const one = new Float64Array(1);
  const next = () => { run(one, 0, 1); return one[0]; };
  /** How many modes and bands are still worked out. */
  const awake = () => live + ringing / 9;
  return { run, next, awake };
}

/**
 * The AudioWorkletProcessor, called in the worklet scope with the factory.
 * Silent until `start` and from `stop`, which a { stop } message moves, as the
 * plucked string's does. A { note } message hands a node kept for the next note
 * that note (`kept`: engine-voices.js, workletNote), and it never ends by
 * itself. The voice's own envelope owns the onset and the release.
 */
export function defineModalProcessor(factory) {
  /* global AudioWorkletProcessor, registerProcessor, currentTime, sampleRate */
  class ModalProcessor extends AudioWorkletProcessor {
    constructor(init) {
      super();
      this.take((init && init.processorOptions) || {});
      this.kept = Boolean(this.o.kept);
      if (this.port) {
        this.port.onmessage = (event) => {
          const data = event && event.data;
          if (data && data.note) this.take(data.note);
          if (data && typeof data.stop === 'number' && data.stop === data.stop) this.stop = data.stop;
        };
      }
    }

    take(o) {
      this.o = o;
      this.start = typeof o.start === 'number' ? o.start : 0;
      this.stop = typeof o.stop === 'number' ? o.stop : Infinity;
      this.note = null;
    }

    process(inputs, outputs) {
      const out = outputs[0] && outputs[0][0];
      if (!out) return this.kept || currentTime < this.stop;
      const size = out.length;
      if (currentTime < this.stop && currentTime + size / sampleRate > this.start) {
        let from = 0;
        while (from < size && currentTime + from / sampleRate < this.start) from += 1;
        let to = size;
        while (to > from && currentTime + (to - 1) / sampleRate >= this.stop) to -= 1;
        if (from < to) {
          if (!this.note) this.note = factory(Object.assign({}, this.o, { sampleRate }));
          this.note.run(out, from, to);
        }
      }
      return this.kept || currentTime < this.stop;
    }
  }
  registerProcessor('ambi4-modal-note', ModalProcessor);
}

export const MODAL_PROCESSOR = 'ambi4-modal-note';

export function modalWorkletSource() {
  return `(${defineModalProcessor.toString()})(${createModalNote.toString()});\n`;
}
