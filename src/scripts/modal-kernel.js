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
  const room = count + 3; // they are worked out in fours, the last made up with silence
  const hz = new Float64Array(room);
  const re = new Float64Array(room);
  const im = new Float64Array(room);
  const cos = new Float64Array(room);
  const sin = new Float64Array(room);
  const e1 = new Float64Array(room);
  const e2 = new Float64Array(room);
  const k1 = new Float64Array(room);
  const k2 = new Float64Array(room);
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
  const nb = new Float64Array((bands + 3) * 9); // b0 a1 a2 z1 z2 e1 e2 k1 k2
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
  let moving = Boolean(drop && drop.cents);
  const gain = o.gain > 0 ? o.gain : 1;
  let n = 0;

  const tune = () => {
    const t = n / sr;
    let cents = 0;
    if (drop && drop.cents) cents += drop.cents * Math.exp(-t / Math.max(0.002, drop.time));
    // A ten-thousandth of a cent from its own pitch: it has arrived.
    if (Math.abs(cents) < 1e-4) moving = false;
    const ratio = Math.pow(2, cents / 1200);
    for (let i = 0; i < live; i++) {
      const w = (2 * Math.PI * Math.min(hz[i] * ratio, sr * 0.48)) / sr;
      cos[i] = Math.cos(w);
      sin[i] = Math.sin(w);
    }
  };

  // Four modes at a time over a run of samples, not one sample at a time over the
  // modes: the same sums at a fraction of the work, because a processor waits for
  // one mode's last sample and can do three others meanwhile. A mode or a band
  // 120 dB down is asleep, and is no longer worked out.
  const mix = new Float64Array(128);
  const hiss = new Float64Array(128);
  const ASLEEP = 1e-6 / gain;
  let ringing = bands * 9;
  const rows = [hz, re, im, cos, sin, e1, e2, k1, k2];
  /** Write the next samples of the note into out[from..to). */
  const run = (out, from, to) => {
    while (from < to) {
      if (n === 0 || (moving && n % 32 === 0)) tune();
      const size = Math.min(to - from, moving ? 32 - (n % 32) : 128);
      for (let i = 0; i < size; i++) mix[i] = 0;
      for (let k = live; k % 4; k++) e1[k] = e2[k] = 0;
      for (let k = 0; k < live; k += 4) {
        const c0 = cos[k]; const s0 = sin[k]; const f0 = k1[k]; const g0 = k2[k];
        let a0 = re[k]; let b0 = im[k]; let p0 = e1[k]; let q0 = e2[k];
        const c1 = cos[k + 1]; const s1 = sin[k + 1]; const f1 = k1[k + 1]; const g1 = k2[k + 1];
        let a1 = re[k + 1]; let b1 = im[k + 1]; let p1 = e1[k + 1]; let q1 = e2[k + 1];
        const c2 = cos[k + 2]; const s2 = sin[k + 2]; const f2 = k1[k + 2]; const g2 = k2[k + 2];
        let a2 = re[k + 2]; let b2 = im[k + 2]; let p2 = e1[k + 2]; let q2 = e2[k + 2];
        const c3 = cos[k + 3]; const s3 = sin[k + 3]; const f3 = k1[k + 3]; const g3 = k2[k + 3];
        let a3 = re[k + 3]; let b3 = im[k + 3]; let p3 = e1[k + 3]; let q3 = e2[k + 3];
        for (let i = 0; i < size; i++) {
          const r0 = a0 * c0 - b0 * s0; b0 = a0 * s0 + b0 * c0; a0 = r0;
          const r1 = a1 * c1 - b1 * s1; b1 = a1 * s1 + b1 * c1; a1 = r1;
          const r2 = a2 * c2 - b2 * s2; b2 = a2 * s2 + b2 * c2; a2 = r2;
          const r3 = a3 * c3 - b3 * s3; b3 = a3 * s3 + b3 * c3; a3 = r3;
          mix[i] += r0 * (p0 + q0) + r1 * (p1 + q1) + r2 * (p2 + q2) + r3 * (p3 + q3);
          p0 *= f0; q0 *= g0; p1 *= f1; q1 *= g1; p2 *= f2; q2 *= g2; p3 *= f3; q3 *= g3;
        }
        re[k] = a0; im[k] = b0; e1[k] = p0; e2[k] = q0;
        re[k + 1] = a1; im[k + 1] = b1; e1[k + 1] = p1; e2[k + 1] = q1;
        re[k + 2] = a2; im[k + 2] = b2; e1[k + 2] = p2; e2[k + 2] = q2;
        re[k + 3] = a3; im[k + 3] = b3; e1[k + 3] = p3; e2[k + 3] = q3;
      }
      let kept = 0;
      for (let k = 0; k < live; k++) {
        if (e1[k] + e2[k] < ASLEEP) continue;
        if (kept !== k) for (const row of rows) row[kept] = row[k];
        kept += 1;
      }
      live = kept;
      if (ringing) {
        // random(), written out: a call a sample was a third of a drum.
        let at = seed; let o1 = once; let o2 = x;
        for (let i = 0; i < size; i++) {
          at = (at + 0x6D2B79F5) | 0;
          let t = Math.imul(at ^ (at >>> 15), at | 1);
          t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
          o1 += dull * (((t ^ (t >>> 14)) >>> 0) / 4294967296 * 2 - 1 - o1);
          hiss[i] = o2 += dull * (o1 - o2);
        }
        seed = at; once = o1; x = o2;
        nb.fill(0, ringing);
        for (let at = 0; at < ringing; at += 36) {
          const b0 = nb[at]; const c0 = nb[at + 1]; const d0 = nb[at + 2]; const f0 = nb[at + 7]; const g0 = nb[at + 8];
          let y0 = nb[at + 3]; let z0 = nb[at + 4]; let p0 = nb[at + 5]; let q0 = nb[at + 6];
          const b1 = nb[at + 9]; const c1 = nb[at + 10]; const d1 = nb[at + 11]; const f1 = nb[at + 16]; const g1 = nb[at + 17];
          let y1 = nb[at + 12]; let z1 = nb[at + 13]; let p1 = nb[at + 14]; let q1 = nb[at + 15];
          const b2 = nb[at + 18]; const c2 = nb[at + 19]; const d2 = nb[at + 20]; const f2 = nb[at + 25]; const g2 = nb[at + 26];
          let y2 = nb[at + 21]; let z2 = nb[at + 22]; let p2 = nb[at + 23]; let q2 = nb[at + 24];
          const b3 = nb[at + 27]; const c3 = nb[at + 28]; const d3 = nb[at + 29]; const f3 = nb[at + 34]; const g3 = nb[at + 35];
          let y3 = nb[at + 30]; let z3 = nb[at + 31]; let p3 = nb[at + 32]; let q3 = nb[at + 33];
          for (let i = 0; i < size; i++) {
            const h = hiss[i];
            const v0 = b0 * h + y0; y0 = z0 - c0 * v0; z0 = -b0 * h - d0 * v0;
            const v1 = b1 * h + y1; y1 = z1 - c1 * v1; z1 = -b1 * h - d1 * v1;
            const v2 = b2 * h + y2; y2 = z2 - c2 * v2; z2 = -b2 * h - d2 * v2;
            const v3 = b3 * h + y3; y3 = z3 - c3 * v3; z3 = -b3 * h - d3 * v3;
            mix[i] += v0 * (p0 + q0) + v1 * (p1 + q1) + v2 * (p2 + q2) + v3 * (p3 + q3);
            p0 *= f0; q0 *= g0; p1 *= f1; q1 *= g1; p2 *= f2; q2 *= g2; p3 *= f3; q3 *= g3;
          }
          nb[at + 3] = y0; nb[at + 4] = z0; nb[at + 5] = p0; nb[at + 6] = q0;
          nb[at + 12] = y1; nb[at + 13] = z1; nb[at + 14] = p1; nb[at + 15] = q1;
          nb[at + 21] = y2; nb[at + 22] = z2; nb[at + 23] = p2; nb[at + 24] = q2;
          nb[at + 30] = y3; nb[at + 31] = z3; nb[at + 32] = p3; nb[at + 33] = q3;
        }
        kept = 0;
        for (let at = 0; at < ringing; at += 9) {
          if (nb[at + 5] + nb[at + 6] < ASLEEP) continue;
          if (kept !== at) nb.copyWithin(kept, at, at + 9);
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
