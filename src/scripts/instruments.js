/**
 * instruments.js: what the modelled instruments play from, fetched when one is
 * first used. One AudioWorklet module holds their kernels, each as its own
 * source text: the electric piano's (tine-kernel.js), the
 * drawbar organ's (organ-kernel.js) and the electric guitar's (electric-kernel.js).
 */
import { createTineNote } from './tine-kernel.js';
import { createOrganNote } from './organ-kernel.js';
import { createElectricNote } from './electric-kernel.js';

/**
 * The AudioWorkletProcessor, called in the worklet scope with the factories.
 * One node a note: silent until `start` and from `stop`, which a { stop }
 * message moves. `tail` before `stop` is where the player lets go, and a note
 * that has something to do then (a damper falling) is told with `off`.
 * `kind` picks the factory; `now` is the clock at the first sample, so what
 * turns whether or not a key is down (a wheel, a rotating speaker, a tremolo)
 * turns together under every note of a chord.
 */
function defineInstruments(factories) {
  /* global AudioWorkletProcessor, registerProcessor, currentFrame, sampleRate */
  class InstrumentProcessor extends AudioWorkletProcessor {
    constructor(init) {
      super();
      const o = (init && init.processorOptions) || {};
      this.o = o;
      const frame = (t, d) => (typeof t === 'number' && t === t ? Math.round(t * sampleRate) : d);
      this.start = frame(o.start, 0);
      this.stop = frame(o.stop, Infinity);
      this.tail = frame(o.tail, 0);
      this.note = null;
      this.held = true;
      if (this.port) {
        this.port.onmessage = (event) => {
          const data = event && event.data;
          if (data && typeof data.stop === 'number') this.stop = frame(data.stop, this.stop);
        };
      }
    }

    process(inputs, outputs) {
      const [left, right] = outputs[0] || [];
      const end = currentFrame + (left ? left.length : 128);
      if (left && end > this.start && currentFrame < this.stop) {
        let from = Math.max(0, this.start - currentFrame);
        const to = Math.min(left.length, this.stop - currentFrame);
        if (!this.note) this.note = factories[this.o.kind](Object.assign({}, this.o, { sampleRate, time: (currentFrame + from) / sampleRate }));
        const off = this.stop - this.tail - currentFrame;
        if (this.held && off < to) {
          const at = Math.max(from, off);
          this.note.run(left, from, at, right);
          from = at;
          this.held = false;
          if (this.note.off) this.note.off();
        }
        this.note.run(left, from, to, right);
      }
      return currentFrame < this.stop;
    }
  }
  registerProcessor('ambi4-instrument-note', InstrumentProcessor);
}

export const processor = 'ambi4-instrument-note';

export function source() {
  return `(${defineInstruments.toString()})({tine:${createTineNote.toString()},organ:${createOrganNote.toString()},electric:${createElectricNote.toString()}});\n`;
}
