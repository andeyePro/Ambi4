/**
 * instrument-dials.js: every dial of the modelled instruments, once. The
 * parameter registry makes its rows from this, the voices their defaults, and
 * the kernels (tine-kernel.js, organ-kernel.js) say what each one does. The words a listener reads are in patch-hints.js, which
 * only the editor fetches.
 *
 * A row is [default, low, high, how]: 'log' turns on a logarithmic scale, 'whole'
 * holds whole numbers; a list in place of low is the choices of a named setting. The
 * defaults ARE the instrument as tuned.
 */
export const INSTRUMENT_DIALS = {
  tine: {
    bark: [2.34, 0.3, 12, 'log'],
    touch: [1.91, 0.3, 4],
    pickup: [0.8, 0, 2.5],
    ring: [3.96, 1, 30, 'log'],
    tonebar: [0.67, 0, 1],
    tonebarRing: [17, 4, 120, 'log'],
    register: [1, 0, 1.5],
    bell: [0.0019, 0.0005, 0.3, 'log'],
    bellPitch: [7.53, 6, 8],
    bellRing: [1.5, 0.1, 4, 'log'],
    hammer: [0.051, 0.001, 1, 'log'],
    damper: [0.1, 0, 1],
    bass: [-2.1, -18, 12],
    treble: [7.7, -12, 18],
    tremolo: [0, 0, 1],
    tremoloRate: [4, 0.5, 9, 'log'],
    variation: [0.3, 0, 1],
  },
  organ: {
    bar16: [8, 0, 8, 'whole'],
    bar513: [8, 0, 8, 'whole'],
    bar8: [8, 0, 8, 'whole'],
    bar4: [0, 0, 8, 'whole'],
    bar223: [0, 0, 8, 'whole'],
    bar2: [0, 0, 8, 'whole'],
    bar135: [0, 0, 8, 'whole'],
    bar113: [0, 0, 8, 'whole'],
    bar1: [0, 0, 8, 'whole'],
    percussion: [0.5, 0, 1],
    percussionHarmonic: ['3rd', ['2nd', '3rd']],
    percussionRing: [0.5, 0.05, 4, 'log'],
    click: [0.3, 0, 1],
    leakage: [0.2, 0, 1],
    chorus: [0.5, 0, 1],
    leslie: ['slow', ['off', 'slow', 'fast']],
    leslieDepth: [0.6, 0, 1],
    drive: [0.2, 0, 1],
    variation: [0.3, 0, 1],
  },
};

/** The instrument section a voice's defaults carry, or undefined. */
export const instrumentOf = (defaults) => Object.keys(INSTRUMENT_DIALS).find((key) => defaults && defaults[key]);
