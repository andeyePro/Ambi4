/**
 * engine-voices.js — the timbre library for the ambient generator.
 *
 * One `play(ctx, destination, note, patch)` function per voice, grouped by
 * track and exported as VOICES (see docs/engine-v2-contract.md). Each voice
 * builds its own throwaway node graph, schedules it entirely on the audio
 * clock, and tears itself down when the tail has finished, so a session that
 * runs for hours accumulates nothing.
 *
 * House rules every voice follows:
 *   - render DRY into `destination`; the engine owns reverb and delay sends
 *   - gain moves are exponential ramps or setTargetAtTime, never a step to zero
 *   - amplitude scales with velocity squared, which tracks perceived loudness
 *     far better than a linear scale
 *   - peak per-note gain stays at or below ~0.25, and voices within a track
 *     are loudness-matched so swapping a voice never jumps the mix
 *   - a patch can change the sound but never the level guarantees: nothing a
 *     patch sets adds gain, and resonance is paid for with a matching trim
 *
 * Pure module: it imports the Vowel filter's formant table and the plucked
 * string's decay law, fetches the AudioWorklet kernels (KERNELS) when a voice
 * first needs one, and touches no AudioContext until a voice is played, so
 * importing this outside a browser is safe.
 *
 * Layout:
 *   1. constants + pure helpers
 *   1b. waveform morphing (the continuous sine→triangle→saw→square dial)
 *   1c. wavefolding (the `fold` modifier's transfer curve)
 *   2. the per-note rig (node bookkeeping, envelopes, teardown, cancel)
 *   3. building blocks shared by several voices (FM, LFO, drum primitives)
 *   3b. v19 noise sculpting: the primitives the texture noise voices share
 *   3c. the patch model, and every voice's published defaults
 *   4. voices: pad, bass, melody, texture, arp, percussion
 *   5. VOICES export
 */

import { pluckT60 } from './pluck-decay.js';
import { VOWEL_HOME, vowelBank } from './vowel-formants.js';
import { INSTRUMENT_DIALS, instrumentOf } from './instrument-dials.js';

// ---------------------------------------------------------------------------
// 1. Constants and pure helpers
// ---------------------------------------------------------------------------

/**
 * The floor every exponential ramp aims at. Web Audio cannot ramp
 * exponentially to zero, and anything below this is inaudible anyway.
 */
const SILENCE = 1e-4;

/** How long cancel() takes to fade a note out. Short, but not a click. */
const CANCEL_FADE = 0.05;
/**
 * open question 49: the shortest ramp a slur takes to a NEW level (the slurred
 * note's own velocity), so a quiet-to-loud slur swells rather than steps, and
 * the velocity floor that keeps the (v'/v)^2 scale finite for a v=0 note.
 */
const SLUR_LEVEL_RAMP = 0.02;
const SLUR_VELOCITY_FLOOR = 0.01;
/**
 * The longest fade a caller may ask cancel() for. 2026-12-15: a 50 ms fade
 * does not click, but on a sustained chord it is still a CUT — the owner heard
 * the pad's chord "cut out abruptly" at Finish's closing bar, where the engine
 * released it through cancel() while the closing triad was still in its
 * attack. A release-length fade is what ends a sounding chord musically.
 */
const CANCEL_FADE_MAX = 30;

/**
 * Per-track reference peak at full velocity. These are the numbers that keep
 * the six tracks in balance with each other; individual patches trim around
 * them only to correct for spectral loudness (noisy timbres read louder than
 * sines at the same peak).
 */
const PEAK = {
  pad: 0.12,
  bass: 0.24,
  melody: 0.18,
  texture: 0.1,
  arp: 0.16,
  percussion: 0.22,
};

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const between = (lo, hi) => lo + Math.random() * (hi - lo);

/** Equal temperament, A4 = 440 Hz at MIDI 69. */
const midiToFreq = (midi) => 440 * Math.pow(2, (midi - 69) / 12);

/** Percussion notes carry no pitch, so every patch needs a sane fallback. */
function freqOf(note, fallback) {
  if (Number.isFinite(note.freq) && note.freq > 0) return note.freq;
  if (Number.isFinite(note.midi)) return midiToFreq(note.midi);
  return fallback;
}

function velOf(note) {
  return clamp(Number.isFinite(note.velocity) ? note.velocity : 0.7, 0, 1);
}

function durOf(note, fallback) {
  return Number.isFinite(note.duration) && note.duration > 0 ? note.duration : fallback;
}

/**
 * A throttled tab can hand us a `when` that has already gone past; starting a
 * source in the past makes it jump in at full level, which clicks.
 */
function timeOf(ctx, note) {
  const when = Number.isFinite(note.when) ? note.when : ctx.currentTime;
  return Math.max(when, ctx.currentTime);
}

/** Velocity squared, floored so a velocity-0 note can still be ramped. */
function level(base, velocity) {
  return Math.max(base * velocity * velocity, SILENCE * 2);
}

/**
 * The modelled instruments' velocity: in proportion, not squared, and as loud as
 * level() at the velocity `at`. Their models already brighten with a harder hand.
 */
const played = (base, velocity, at) => Math.max(base * velocity * at, SILENCE * 2);

/** 0.4–1 multiplier for cutoffs: harder notes are brighter, not just louder. */
const brightness = (velocity) => 0.4 + 0.6 * velocity;

/**
 * A bandpass only passes the slice of a noise source that falls inside its
 * band, so a burst asking for a given peak comes out far below it — a Q of 15
 * costs about 20 dB. This is the fraction that survives (crest factor included),
 * and its inverse is the makeup a noise layer needs to land where it was aimed.
 */
function noiseShare(freq, q, sampleRate) {
  const bandwidth = freq / Math.max(q, 0.5);
  return Math.min(1, 3 * Math.sqrt(bandwidth / (sampleRate * 0.5)));
}

/** Makeup gain for the above, capped so a narrow band never runs away. */
function noiseMakeup(freq, q, sampleRate) {
  return 1 / Math.max(noiseShare(freq, q, sampleRate), 1 / 6);
}

/**
 * Attack / hold / release, entirely in exponential ramps. Linear in decibels,
 * which is what a fade sounds like. Returns the time the tail has finished.
 */
function env(param, t0, { attack, hold, release, peak, open }) {
  const top = Math.max(peak, SILENCE * 2);
  const sustainEnd = t0 + attack + Math.max(hold, 0);
  param.setValueAtTime(open ? top : SILENCE, t0);
  param.exponentialRampToValueAtTime(top, t0 + attack);
  param.setValueAtTime(top, sustainEnd);
  param.exponentialRampToValueAtTime(SILENCE, sustainEnd + release);
  return sustainEnd + release;
}

/** Struck-string shape: near-instant rise, exponential fall, no sustain. */
function hit(param, t0, { attack = 0.004, decay, peak }) {
  const top = Math.max(peak, SILENCE * 2);
  param.setValueAtTime(SILENCE, t0);
  param.exponentialRampToValueAtTime(top, t0 + attack);
  param.exponentialRampToValueAtTime(SILENCE, t0 + attack + decay);
  return t0 + attack + decay;
}

/**
 * Two seconds of noise per colour per context, generated once and looped by
 * every patch that needs it. Keyed weakly so a discarded context is collectable.
 */
const NOISE_CACHE = new WeakMap();
const NOISE_SECONDS = 2;

/**
 * v0.0.215 — the length of noise a sustained BED reads (`rig.noise(…, { bed:
 * true })`): wash and coloured noise, the two texture voices whose whole note
 * is noise held for seconds.
 *
 * A looped buffer is a periodic signal. Under a hat or a breath transient two
 * seconds of noise never comes round, so the shared buffer is fine there; under
 * a bed held for six seconds it comes round three times, the same figure with
 * the same small swells and hollows each time — at a steady one-to-two-second
 * stroke, which is the sound of someone sawing (the owner, on Ambient's
 * texture: "a noise layer in it that always makes me think there's someone
 * sawing"). Measured by `tests/wash-saw-render.mjs` as the noise's own
 * autocorrelation: coloured noise 0.997 at exactly 2.00 s, the wash 0.49 at
 * 1.87 s (its 1.07-rate layer; the 0.92 one came round at 2.17 s).
 *
 * Twelve seconds outlasts any texture note Ambient writes (3-6 s, plus the
 * wash's 3.25 s or colour's 3.5 s release, read at up to 1.07×), so inside one
 * note the figure never repeats at all; on a longer held note it comes round
 * after twelve, which is no stroke anybody works a saw at. The cost is one
 * buffer per colour per context, made the first time a bed plays — 4.6 MB of
 * stereo float at 48 kHz.
 */
const BED_NOISE_SECONDS = 12;

/** The Noise type dial's stops: each a step of 3 dB an octave darker than the last. */
const NOISE_TYPES = ['white', 'pink', 'brown'];
/** The buffers, a step apart: a layer that is pink as built is `dark` at Brown. */
const NOISE_COLOURS = [...NOISE_TYPES, 'dark'];
const BROWN_CORNER = 40;

function noiseBuffer(ctx, colour, seconds = NOISE_SECONDS) {
  let cache = NOISE_CACHE.get(ctx);
  if (!cache) {
    cache = {};
    NOISE_CACHE.set(ctx, cache);
  }
  const key = seconds === NOISE_SECONDS ? colour : `${colour}:${seconds}`;
  if (cache[key]) return cache[key];

  const length = Math.max(Math.floor(ctx.sampleRate * seconds), 1024);
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
  // The long bed buffer draws from its own generator, not Math.random: twelve
  // seconds of stereo is over a million draws, and taking them from the shared
  // stream would move every random choice a voice makes after it (a gust's
  // walk, a grain's time) — a seeded check would be measuring the buffer's
  // length, not the dial. The short buffers keep their old source exactly.
  let state = 0x9e3779b9;
  const draw = seconds === NOISE_SECONDS ? Math.random : () => {
    state ^= state << 13; state >>>= 0;
    state ^= state >>> 17;
    state ^= state << 5; state >>>= 0;
    return state / 4294967296;
  };
  for (let channel = 0; channel < 2; channel++) {
    const data = buffer.getChannelData(channel);
    if (colour === 'pink' || colour === 'dark') {
      // Paul Kellett's three-pole approximation: -3 dB/octave, which reads as
      // breath or air rather than the hiss of white noise.
      let b0 = 0;
      let b1 = 0;
      let b2 = 0;
      for (let i = 0; i < length; i++) {
        const white = draw() * 2 - 1;
        b0 = 0.99765 * b0 + white * 0.099046;
        b1 = 0.963 * b1 + white * 0.2965164;
        b2 = 0.57 * b2 + white * 1.0526913;
        data[i] = (b0 + b1 + b2 + white * 0.1848) * 0.22;
      }
    } else {
      for (let i = 0; i < length; i++) data[i] = draw() * 2 - 1;
    }
    if (colour === 'brown' || colour === 'dark') {
      // Another 6 dB an octave down above BROWN_CORNER. The first pass is only
      // run up, so the loop's end meets its beginning.
      const keep = Math.exp((-2 * Math.PI * BROWN_CORNER) / ctx.sampleRate);
      let y = 0;
      for (let i = 0; i < length * 2; i++) {
        y = keep * y + 8 * (1 - keep) * data[i % length];
        if (i >= length) data[i - length] = y;
      }
    }
  }
  cache[key] = buffer;
  return buffer;
}

// ---------------------------------------------------------------------------
// 1b. Waveform morphing — one continuous dial from sine to square
// ---------------------------------------------------------------------------

const OSC_TYPES = ['sine', 'triangle', 'sawtooth', 'square'];

/**
 * Fourier sine coefficients for the four canonical shapes, index = harmonic:
 * sine is its fundamental alone, triangle 1/n² on odd harmonics with
 * alternating sign, sawtooth 1/n on every harmonic, square 1/n on odd ones.
 * A fractional shape on the outer two segments is a linear blend of the shapes
 * either side of it; the middle segment is the v20 skew family below.
 */
const MORPH_HARMONICS = 32;
const MORPH_STEP = 1 / 16;   // dial resolution: 49 cached waves span the dial

const CANONICAL = [0, 1, 2, 3].map((shape) => {
  const b = new Float32Array(MORPH_HARMONICS + 1);
  for (let n = 1; n <= MORPH_HARMONICS; n++) {
    if (shape === 0) b[n] = n === 1 ? 1 : 0;
    else if (shape === 1) b[n] = n % 2 ? (n % 4 === 1 ? 1 : -1) / (n * n) : 0;
    else if (shape === 2) b[n] = 1 / n;
    else b[n] = n % 2 ? 1 / n : 0;
  }
  return b;
});

/**
 * v20 peak skew: where the peak of the skewed triangle sits at the top of the
 * triangle→saw segment. It never reaches 1 — a peak at 1 IS the ramp, which is
 * the canonical sawtooth waiting at shape 2.
 */
const SKEW_MAX = 0.99;

/**
 * Fourier sine coefficients of a triangle whose peak sits `a` of the way
 * through its rise — the half-range expansion of the triangular pulse, the
 * same series a plucked string's initial displacement has:
 *
 *     b_n = (−1)^(n+1) · 2·sin(nπa) / (n²π²·a·(1−a))
 *
 * `a` = 0.5 is the symmetric triangle exactly (sin(nπ/2) kills every even
 * harmonic and leaves ±1/n² on the odd ones); as `a` → 1 the sine expands to
 * sin(nπa) ≈ (−1)^(n+1)·nπ(1−a) and the whole series collapses to 2/(nπ) — the
 * sawtooth's 1/n. So one closed form walks the segment from triangle to saw
 * with a real waveform at every point in between, rather than crossfading two
 * spectra that never describe a shape you could draw.
 *
 * The (−1)^(n+1) is a half-period shift and a polarity flip, which no ear can
 * hear: it costs nothing at a = 0.5 (the even harmonics it touches are zero
 * there) and buys sign agreement with the canonical sawtooth at the far end,
 * so the family leaves BOTH ends of the segment in phase with the integer stop
 * it meets there.
 */
function skewHarmonics(a) {
  const b = new Float32Array(MORPH_HARMONICS + 1);
  const scale = 2 / (Math.PI * Math.PI * a * (1 - a));
  for (let n = 1; n <= MORPH_HARMONICS; n++) {
    b[n] = (n % 2 ? 1 : -1) * scale * Math.sin(n * Math.PI * a) / (n * n);
  }
  return b;
}

const WAVE_CACHE = new WeakMap();

/**
 * A PeriodicWave for any point on the sine(0)→triangle(1)→saw(2)→square(3)
 * dial. Sine→triangle and saw→square are a linear blend of the two spectra
 * either side; triangle→saw is the skew family above, its peak travelling from
 * 50 % to SKEW_MAX of the rise (v20). Either way the coefficients are scaled so
 * their RMS is the same at every point — level loudness across the dial —
 * while the browser's own peak normalisation (left on) keeps the rendered wave
 * in bounds. Quantised to 1/16 of a shape and cached per context, so a swept
 * dial reuses a small fixed set of waves rather than building one per note.
 *
 * Every integer stop is still the canonical spectrum, to the last bit: shape 1
 * comes out of the blend branch at blend 0, shape 2 belongs to the segment
 * above it, and both are the browser's own oscillator type anyway (applyShape
 * never asks for a wave at an integer). A patch saved before v20 therefore
 * sounds exactly as it did unless it was parked on a FRACTIONAL 1.x — where a
 * dull crossfade that only ever sounded like a triangle and a saw playing at
 * once is now one triangle leaning over: the same fundamental, harmonics
 * filling in evenly, and a distinct hollow-to-reedy travel as the dial rises.
 */
export function shapeWave(ctx, shape) {
  const s = Math.round(clamp(Number.isFinite(shape) ? shape : 0, 0, 3) / MORPH_STEP) * MORPH_STEP;
  let cache = WAVE_CACHE.get(ctx);
  if (!cache) {
    cache = new Map();
    WAVE_CACHE.set(ctx, cache);
  }
  const key = Math.round(s / MORPH_STEP);
  const hit = cache.get(key);
  if (hit) return hit;

  const lower = Math.min(Math.floor(s), 2);
  const blend = s - lower;
  const from = CANONICAL[lower];
  const to = CANONICAL[lower + 1];
  const skew = lower === 1 && blend > 0
    ? skewHarmonics(0.5 + (SKEW_MAX - 0.5) * blend)
    : null;
  const imag = new Float32Array(MORPH_HARMONICS + 1);
  let power = 0;
  for (let n = 1; n <= MORPH_HARMONICS; n++) {
    imag[n] = skew ? skew[n] : from[n] * (1 - blend) + to[n] * blend;
    power += imag[n] * imag[n];
  }
  const norm = 1 / Math.sqrt(power);
  for (let n = 1; n <= MORPH_HARMONICS; n++) imag[n] *= norm;
  const wave = ctx.createPeriodicWave(new Float32Array(MORPH_HARMONICS + 1), imag);
  cache.set(key, wave);
  return wave;
}

/**
 * Give an oscillator its shape: a legacy type string as-is, an integer shape
 * as the native type it names (so 2.0 IS the browser's own sawtooth), and a
 * fractional shape as a morphed PeriodicWave.
 */
function applyShape(ctx, node, shape) {
  if (typeof shape !== 'number') {
    node.type = shape;
    return;
  }
  const s = Math.round(clamp(shape, 0, 3) / MORPH_STEP) * MORPH_STEP;
  if (Number.isInteger(s)) node.type = OSC_TYPES[s];
  else node.setPeriodicWave(shapeWave(ctx, s));
}

// ---------------------------------------------------------------------------
// 1c. Wavefolding — the v20 `fold` modifier's transfer curve
// ---------------------------------------------------------------------------

/** Dial resolution, and how many points the shaper's curve is drawn with. */
const FOLD_STEP = 1 / 32;
const FOLD_POINTS = 1024;
/**
 * How far round the sine the fold dial travels at 1. π turns the transfer
 * curve back on itself once either side of zero — the peaks of the wave fold
 * over — which is a wavefolder; much past that and the harmonics land above
 * anything a 2× oversampled shaper can keep clean.
 */
const FOLD_TURN = Math.PI;
/**
 * The band of input peaks a curve is drawn for. A divisor, so it needs a floor;
 * and the ceiling is 1 because a WaveShaper's input domain IS ±1 — drawing the
 * curve for a stack that sums past full scale would be drawing it for input the
 * node cannot be handed.
 */
const FOLD_MIN_PEAK = 0.25;
const FOLD_MAX_PEAK = 1;
/**
 * How finely the input peak is quantised for the cache. Far finer than the
 * dial's own step: this one is not a control a listener moves, it is the
 * voice's own number, and a coarse step here would draw a curve for a stack
 * several per cent away from the one actually feeding it.
 */
const FOLD_PEAK_STEP = 1 / 256;

const FOLD_CURVES = new Map();

/**
 * The transfer curve of the sine wavefolder, for a stack whose summed peak is
 * `nominal`:
 *
 *     y(x) = C · nominal · sin(θ · x / nominal),  θ = amount · π
 *
 * Small θ is the identity line, so the bottom of the dial is continuous with
 * the bypass at 0; as θ grows the line bends over and finally folds, which
 * turns a sine into an odd-harmonic tone (at fold 1 a sine comes out with a
 * third harmonic LOUDER than its fundamental) without the spectral splash a
 * clipper makes. Reading the input in units of the stack's own peak is what
 * makes the dial mean the same thing on a voice whose oscillators sum to 1 and
 * on one that sums to 0.7 — a folder fed a quiet signal otherwise just sits
 * there being a gain.
 *
 * C is the loudness discipline. It is the gain that puts the RMS of a
 * full-scale sine back exactly where it went in, capped so the curve can never
 * reach past the peak it was handed: no setting of this dial adds gain, and the
 * band it holds is 0 to −1.2 dB across the whole travel (the cap bites only in
 * the top tenth, where the folded wave has genuinely lost energy at the peaks).
 *
 * The amount is quantised to the dial's step and the peak far finer, and the
 * curve is cached against both, the way the morph dial caches its waves: a
 * swept dial reuses a handful of tables instead of drawing 1024 points per
 * note. The peak quantises DOWNWARDS — a curve drawn for slightly less than the
 * stack brings the stack slightly further into the fold, which is quieter;
 * rounding the other way would hand back a shade of gain.
 */
function foldCurve(amount, nominal) {
  const steps = Math.floor(clamp(nominal, FOLD_MIN_PEAK, FOLD_MAX_PEAK) / FOLD_PEAK_STEP);
  const peak = steps * FOLD_PEAK_STEP;
  const key = `${Math.round(amount / FOLD_STEP)}:${steps}`;
  const hit = FOLD_CURVES.get(key);
  if (hit) return hit;

  const theta = amount * FOLD_TURN;
  // RMS of the folded reference sine, and the largest excursion the curve makes
  // inside ±nominal — the two numbers C is built from. The excursion is exact
  // rather than sampled: past a quarter turn the curve has reached the top of
  // the sine and folded back, so 1 is the most it can ever be.
  let power = 0;
  const samples = 512;
  for (let i = 0; i < samples; i++) {
    const y = Math.sin(theta * Math.sin((2 * Math.PI * (i + 0.5)) / samples));
    power += y * y;
  }
  const rms = Math.sqrt(power / samples);
  const excursion = theta >= Math.PI / 2 ? 1 : Math.sin(theta);
  const c = Math.min((1 / Math.SQRT2) / rms, 1 / excursion);

  const curve = new Float32Array(FOLD_POINTS);
  for (let i = 0; i < FOLD_POINTS; i++) {
    const x = (2 * i) / (FOLD_POINTS - 1) - 1;
    curve[i] = c * peak * Math.sin((theta * x) / peak);
  }
  FOLD_CURVES.set(key, curve);
  return curve;
}

// ---------------------------------------------------------------------------
// 2. The per-note rig
// ---------------------------------------------------------------------------

/**
 * Per AudioContext: every note not yet taken down, as the function that does it once its last
 * source is half a second past its stop. Safari loses some 'ended' events (111
 * of 7,500 notes on a busy page), and those notes' silent nodes ran for ever:
 * so each new note looks for them.
 */
const RINGING = new WeakMap();

/**
 * Bookkeeping for one note: every node a patch creates is registered here, and
 * the rig stops all sources at the end of the tail and disconnects the whole
 * graph once the last source has actually ended. Patches never call
 * start/stop/disconnect themselves.
 */
function createRig(ctx, destination, note) {
  const nodes = [];
  const sources = [];
  let cleaned = false;
  let cancelled = false;
  // The fade cancel() wrote: { t0, v0, t1 } of its exponential ramp to SILENCE.
  let cancelRamp = null;
  let pending = 0;
  // v12 legato: what a mono track needs to retune this note instead of
  // striking a new one. Null until the voice declares itself glide-able.
  let held = null;
  // Parallel layer envelopes registered through holdAlso() — see there.
  const alsoHeld = [];
  // Pitch params that are not an oscillator's `frequency` — the worklet
  // oscillator's own a-rate `frequency` — registered through retune().
  const pitchParams = [];
  // What a voice does besides changing pitch when a slur takes the note over.
  let onSlur = null;
  // The filters, and whether anything in the note is in stereo — see finish().
  const filters = [];
  let stereo = false;

  const out = ctx.createGain();
  out.gain.value = 1;
  const panner = ctx.createStereoPanner();
  panner.pan.value = clamp(Number.isFinite(note.pan) ? note.pan : 0, -1, 1);
  out.connect(panner);
  panner.connect(destination);
  nodes.push(out, panner);

  function keep(node) {
    nodes.push(node);
    return node;
  }

  function cleanup() {
    if (cleaned) return;
    cleaned = true;
    RINGING.get(ctx)?.delete(overdue);
    for (const node of nodes) node.disconnect();
  }

  const overdue = () => {
    if (sources.every((source) => ctx.currentTime > source.stopTime + 0.5)) cleanup();
  };

  function entryFor(node) {
    return sources.find((s) => s.node === node);
  }

  const rig = {
    out,
    sampleRate: ctx.sampleRate,

    gain(value = 1) {
      const node = ctx.createGain();
      node.gain.value = value;
      return keep(node);
    },

    filter(type, frequency, q = 1) {
      const node = ctx.createBiquadFilter();
      node.type = type;
      node.frequency.value = Math.max(frequency, 10);
      node.Q.value = q;
      filters.push(node);
      return keep(node);
    },

    panner(value) {
      const node = ctx.createStereoPanner();
      node.pan.value = clamp(value, -1, 1);
      return keep(node);
    },

    delay(seconds) {
      const node = ctx.createDelay(Math.max(seconds * 4, 0.2));
      node.delayTime.value = seconds;
      return keep(node);
    },

    /**
     * A fixed waveshaping curve. Oversampled 2×: a folder makes harmonics well
     * above the input's, and without it the ones past Nyquist come back down
     * the spectrum as inharmonic grit.
     */
    shaper(curve) {
      const node = ctx.createWaveShaper();
      node.curve = curve;
      node.oversample = '2x';
      return keep(node);
    },

    /** `shape` is a legacy type string or a number on the morph dial. */
    osc(shape, frequency, start, detune = 0) {
      const node = ctx.createOscillator();
      applyShape(ctx, node, shape);
      node.frequency.value = Math.max(frequency, 0.01);
      if (detune) node.detune.value = detune;
      node.start(start);
      // Every oscillator is assumed to track the note's pitch — carriers,
      // partials and FM modulators all do. The exceptions are control-rate
      // sources, which unpitch() takes back out.
      sources.push({ node, start, stop: null, base: Math.max(frequency, 0.01), pitched: true });
      return keep(node);
    },

    /**
     * Keep a node the rig did not build (the plucked string's AudioWorkletNode)
     * on the teardown list, so the note disconnects it with everything else.
     */
    adopt(node) {
      return keep(node);
    },

    /**
     * Register a scheduled source the rig did not build — the ConstantSource
     * whose start and stop ARE a worklet note's lifetime, since an
     * AudioWorkletNode has no start/stop of its own and the teardown keys on
     * sources ending. Unpitched: there is nothing in it a glide could retune.
     */
    track(node, start) {
      node.start(start);
      sources.push({ node, start, stop: null, base: 0, pitched: false });
      return keep(node);
    },

    /**
     * Register a pitch AudioParam the rig did not build — the pulse/sync
     * worklet's a-rate `frequency`, which has no source entry of its own (the
     * node has no start or stop) — so a legato glide slides it with the
     * oscillators. `base` is the frequency it was set to.
     */
    retune(param, base) {
      if (param && typeof param.setTargetAtTime === 'function' && base > 0) pitchParams.push({ param, base });
      return param;
    },

    /** Declare an oscillator a control signal: a glide must not retune it. */
    unpitch(node) {
      const entry = entryFor(node);
      if (entry) entry.pitched = false;
      return node;
    },

    /** Something in this note has two channels: see finish(). */
    widen() { stereo = true; },

    noise(start, { colour = 'white', rate = 1, bed = false } = {}) {
      stereo = true;
      const node = ctx.createBufferSource();
      // v0.0.215: a sustained bed reads the long buffer, so its figure does
      // not come round inside the note — see BED_NOISE_SECONDS.
      node.buffer = noiseBuffer(ctx, colour, bed ? BED_NOISE_SECONDS : NOISE_SECONDS);
      node.loop = true;
      node.playbackRate.value = rate;
      // A random read offset stops repeated bursts sounding like the same clip
      // (and, on the long buffer, spreads the beds over all of it).
      node.start(start, Math.random() * (bed ? BED_NOISE_SECONDS : 1.5));
      sources.push({ node, start, stop: null, base: 0, pitched: false });
      return keep(node);
    },

    /**
     * Declare this note glide-able (v12). `freq` is the pitch every registered
     * oscillator was tuned from, `amp` the output envelope param, `level` the
     * value it holds through the note, `release` its fade and `until` the time
     * that hold ends — past which there is no sustain left to retune.
     *
     * A struck voice (sustain 0) simply never calls this: its identity IS the
     * attack, so a mono track re-strikes it rather than sliding it.
     */
    legato({ freq, amp, level: holdLevel, release, until }) {
      if (!(holdLevel > SILENCE * 2) || !Number.isFinite(freq) || freq <= 0) return;
      // `velocity` is the one this level was struck for: every sustaining
      // voice holds level(base, v) x sustain, so a slurred note of another
      // velocity holds this level x (v'/v)^2 (open question 49, see glide()).
      held = {
        freq, amp, level: holdLevel, release: Math.max(release, 0.01), until,
        velocity: Math.max(velOf(note), SLUR_VELOCITY_FLOOR),
      };
    },

    /**
     * AUDIT FIX: a PARALLEL layer with its own envelope, declared so a legato
     * takeover re-holds it too. Only the main amp used to be re-held, so a
     * slurred mono line lost every such layer from note 2 on — the flute's
     * breath band went silent mid-phrase, and bass `breath` lost the very
     * layer it is named for (measured: air envelope dead at 1.41 s of a 2 s
     * slurred run). Melody and bass both ship mono+glide by default, so this
     * was every legato note of two shipped voices.
     */
    holdAlso(param, { level, release, at }) {
      if (!param || !(level > SILENCE * 2)) return;
      // `at(v)`, when given, is the level this layer holds for a note of
      // velocity v; a slur re-holds it there. Without it the layer keeps its
      // own level and only follows the main amp it feeds.
      alsoHeld.push({
        param, level, release: Math.max(release, 0.01), at: typeof at === 'function' ? at : null,
      });
    },

    /** Call `fn({ at, velocity })` at each slur this note is taken over by. */
    slurred(fn) {
      onSlur = fn;
    },

    /** Retire one source early — used by grains and one-shot transients. */
    stopAt(node, time) {
      const entry = entryFor(node);
      if (entry) entry.stop = time;
    },

    /**
     * Close the note off: stop every source at the end of its tail, arm the
     * teardown, and hand back the contract's cancel handle.
     */
    finish(endTime) {
      // A filter whose stereo input ends goes back to one channel, and Safari
      // then waits for ever for the new channel's tail: every such note stayed
      // on the audio thread's list, checked every block (3,000 marimba notes
      // took 31% of a fast core, now 7%). Held at two, a filter never changes; what it
      // is given in mono it already passed to a stereo mix as two the same.
      if (stereo) for (const node of filters) node.channelCountMode = 'explicit';
      for (const source of sources) {
        const at = Math.max(source.stop === null ? endTime : source.stop, source.start + 0.005);
        source.stopTime = at;
        source.node.stop(at);
      }
      pending = sources.length;
      for (const source of sources) {
        source.node.onended = () => {
          pending -= 1;
          if (pending <= 0) cleanup();
        };
      }
      const ringing = RINGING.get(ctx) || new Set();
      for (const check of ringing) check();
      RINGING.set(ctx, ringing.add(overdue));
      if (!sources.length) cleanup();
      return handle();
    },
  };

  const handle = () => ({ cancel, glide, extend });

  /**
   * Hold this still-sounding note on to `until`, at the level it has: a tempo
   * that slows mid-bar moves the end a held note was given (see retimeHeld in
   * the engine). Only the release is re-timed, from the moment it was due, so
   * the note is untouched up to there and nothing steps. True when it took.
   *
   * False for a struck voice (it has no hold), for a note already releasing or
   * cancelled, and without cancelAndHoldAtTime (Firefox): that is glide()'s
   * rule, and there a mono line re-strikes at every note as it is.
   */
  function extend(until) {
    if (cleaned || cancelled || !held || !(until > held.until)) return false;
    if (held.until <= ctx.currentTime) return false;
    const params = [{ param: held.amp, release: held.release }, ...alsoHeld];
    if (params.some(({ param }) => typeof param.cancelAndHoldAtTime !== 'function')) return false;
    for (const { param, release } of params) {
      param.cancelAndHoldAtTime(held.until);
      param.setTargetAtTime(SILENCE, until, release / 5);
    }
    held.until = until;
    const stopAt = until + held.release + 0.05;
    for (const source of sources) {
      // A layer that ends by itself (a pluck's click) keeps its own end.
      if (source.stop !== null || source.stopTime >= stopAt) continue;
      source.stopTime = stopAt;
      source.node.stop(stopAt);
    }
    return true;
  }

  /**
   * Take this still-sounding note over at a new pitch (v12 mono legato):
   * every pitched oscillator slides to the new frequency over `glide` seconds
   * and the amp envelope is re-held rather than re-struck, so the line is one
   * continuous sound. Returns a handle for the note that now sounds, or null
   * when there is nothing left to take over — the caller then plays normally.
   */
  function glide({ freq, when, duration, glide: seconds, velocity }) {
    if (cleaned || cancelled || !held) return null;
    if (!Number.isFinite(freq) || freq <= 0) return null;
    const at = Math.max(Number.isFinite(when) ? when : ctx.currentTime, ctx.currentTime);
    // Past the hold the envelope is already releasing: re-opening it there
    // would step the gain back up, which is a click, not a slur.
    if (at > held.until + 1e-6) return null;
    // 2026-10-30 (click audit): without cancelAndHoldAtTime (Firefox) there is
    // no way to keep the value the envelope HAS at `at` — cancelling drops it
    // back to the last completed event and setting the held level steps there,
    // the v0.0.140 click. Refused, the engine re-strikes and releases this
    // note through cancel(), which fades its own output gain and never steps.
    if (typeof held.amp.cancelAndHoldAtTime !== 'function') return null;

    // setTargetAtTime is asymptotic, so a third of the asked-for glide as the
    // time constant lands the pitch ~95 % of the way there in the time asked.
    const constant = Math.max(Number.isFinite(seconds) ? seconds : 0.05, 0.005) / 3;
    const ratio = freq / held.freq;
    for (const source of sources) {
      if (!source.pitched) continue;
      source.node.frequency.setTargetAtTime(Math.max(source.base * ratio, 0.01), at, constant);
      source.base *= ratio;
    }
    for (const pitch of pitchParams) {
      pitch.param.setTargetAtTime(Math.max(pitch.base * ratio, 0.01), at, constant);
      pitch.base *= ratio;
    }
    held.freq = freq;

    const sustainEnd = at + Math.max(Number.isFinite(duration) ? duration : 0.3, 0.02);
    // v0.0.140 — MEASURED CLICK FIX (the last of the three the corrected
    // onset harness found). This used to cancel the envelope and SET the level
    // at the takeover instant. If the note being taken over was not already at
    // that level — and on a slow-attack voice it is nowhere near it; `breath`
    // takes 180 ms to open and the takeover lands at 120 ms — the gain jumped
    // there in one sample. `tests/onset-render.mjs` measured 0.147 of full
    // scale, 92% of the note's own loudness, on a SINE voice whose waveform
    // cannot account for any of it.
    //
    // `cancelAndHoldAtTime` is the primitive for this: it keeps the value the
    // envelope actually HAS at that instant instead of dropping back to the
    // last completed event, and the level is then reached by a short ramp over
    // the same glide the pitch is taking. A slur is one continuous sound; its
    // amplitude should arrive the way its pitch does. Where the method is
    // missing, glide() has already refused the takeover (above).
    // Never past the note's own end (2026-11-06): a slurred note shorter than
    // the move (a swung off-16th at 220 bpm is ~20 ms) must still be released
    // on time (tests/onset-render.mjs, short slur: nine voices red).
    //
    // 27.0 beta 4: the move is setTargetAtTime, NOT a linear ramp. A ramp is
    // measured from the PREVIOUS event, and cancelAndHoldAtTime inserts none
    // while the envelope is simply holding — which is where nearly every slur
    // lands. The ramp was therefore anchored where the first note's decay had
    // ended, so the FIRST note crept towards the second one's level for its
    // whole length (0.1 into 1 rendered at 0.43 half a second early), and a
    // slur booked while that note was already sounding stepped the level on the
    // spot. The outro learned the same lesson on 2026-10-30. setTargetAtTime
    // starts from whatever the gain IS at `at` and needs no anchor
    // (tests/slur-level-render.mjs).
    //
    // open question 49 (2026-12-18): the slurred note arrives at ITS OWN level.
    // `held.level` was the level of the note that BEGAN the chain, so a quiet
    // approach note (0.25) slurred over a downbeat (0.92) held every note
    // after it 22.6 dB down until the chain broke — New Age seed 1001 played
    // 19 dB apart on two runs. The new level is reached by the same move, and
    // a level change gets at least SLUR_LEVEL_RAMP of it (where the note is
    // that long), so a 22 dB move is a swell, never a step.
    let settle = Math.min(constant * 3, 0.03, sustainEnd - at);
    if (Number.isFinite(velocity)) {
      const v = Math.max(clamp(velocity, 0, 1), SLUR_VELOCITY_FLOOR);
      const scale = (v * v) / (held.velocity * held.velocity);
      if (Math.abs(scale - 1) > 1e-6) {
        held.level = Math.max(held.level * scale, SILENCE * 2);
        for (const layer of alsoHeld) {
          if (layer.at) layer.level = Math.max(layer.at(v), SILENCE * 2);
        }
        held.velocity = v;
        settle = Math.min(Math.max(settle, SLUR_LEVEL_RAMP), sustainEnd - at);
      }
    }
    // 95 % of the way there after `settle`, like the pitch.
    const approach = settle / 3;
    held.amp.cancelAndHoldAtTime(at);
    held.amp.setTargetAtTime(held.level, at, approach);
    // An RC release rather than a ramp to a floor: the envelope is being
    // re-held here, not re-struck, and a target decay cannot collide with
    // whatever the next takeover schedules on top of it. A fifth of the
    // release as the time constant puts it ~43 dB down by the source stop.
    held.amp.setTargetAtTime(SILENCE, sustainEnd, held.release / 5);
    // Every declared parallel layer is re-held on the same schedule, so a
    // slurred phrase keeps its breath, air or shimmer instead of playing the
    // bare tone from the second note on.
    for (const layer of alsoHeld) {
      // A layer param lacking the method in a browser that has it on the main
      // amp does not exist; the guard keeps a stand-in param from throwing.
      if (typeof layer.param.cancelAndHoldAtTime === 'function') layer.param.cancelAndHoldAtTime(at);
      layer.param.setTargetAtTime(layer.level, at, approach);
      layer.param.setTargetAtTime(SILENCE, sustainEnd, layer.release / 5);
    }
    held.until = sustainEnd;
    onSlur?.({ at, velocity });

    // Web Audio lets a later stop() supersede an earlier one that has not yet
    // fired, which is what keeps the sources alive through the new note.
    const stopAt = sustainEnd + held.release + 0.05;
    for (const source of sources) {
      if (source.stopTime !== undefined && source.stopTime >= stopAt) continue;
      source.stopTime = stopAt;
      source.node.stop(stopAt);
    }
    // `legato: true` is how the engine knows no new note was born and the one
    // it already has on the books is the one now sounding.
    return { ...handle(), legato: true };
  }

  /**
   * End the note from `at` (default now) by fading the rig's own output to
   * silence over `fade` seconds (default CANCEL_FADE, 50 ms — a hard stop
   * that does not click). A longer fade is a release: the engine asks for one
   * wherever the note is still part of the music, so a chord it ends goes the
   * way a chord releases rather than vanishing (2026-12-15).
   */
  function cancel(at, fade) {
    if (cleaned) return;
    const now = ctx.currentTime;
    const span = Number.isFinite(fade) ? Math.min(Math.max(fade, CANCEL_FADE), CANCEL_FADE_MAX) : CANCEL_FADE;
    // A mono track releases the note it is replacing AT the new onset, which
    // the lookahead puts in the future; a bare cancel() still means "now".
    const from = Math.max(Number.isFinite(at) ? at : now, now);
    if (cancelled) {
      // A second cancel only ever brings the end SOONER: stop() landing on a
      // pad chord still in its closing-bar release must end it with the rest,
      // or the suspend freezes it mid-release and the next start() resumes it.
      // The fade is re-aimed from the level the first one HAS at that instant
      // (known exactly: it is an exponential ramp this function wrote), so
      // nothing steps.
      const r = cancelRamp;
      if (!r || from + span >= r.t1 - 1e-6) return;
      // Re-aimed from `from` even when that is BEFORE the first fade begins
      // (a mono note queued with its release at the next onset, taken back
      // by Jam before it has sounded): the gain there is still v0, held.
      const t = from;
      const v = t <= r.t0 ? r.v0
        : t >= r.t1 ? SILENCE : r.v0 * Math.pow(SILENCE / r.v0, (t - r.t0) / (r.t1 - r.t0));
      if (typeof out.gain.cancelAndHoldAtTime === 'function') {
        out.gain.cancelAndHoldAtTime(t);
      } else {
        out.gain.cancelScheduledValues(t);
      }
      // Both ways: before the first fade begins the hold inserts no event, and
      // a ramp with no anchor would start fading at once instead of at `t`.
      out.gain.setValueAtTime(v, t);
      out.gain.exponentialRampToValueAtTime(SILENCE, t + span);
      cancelRamp = { t0: t, v0: v, t1: t + span };
      stopSourcesBy(t + span + 0.01);
      return;
    }
    cancelled = true;
    // `out` is the rig's own output gain: 1 since creation, automated by
    // nothing but this function, which runs once — so its value now is its
    // value at `from`, and holding it there steps nothing.
    const current = Math.max(out.gain.value, SILENCE);
    out.gain.cancelScheduledValues(from);
    out.gain.setValueAtTime(current, from);
    out.gain.exponentialRampToValueAtTime(SILENCE, from + span);
    cancelRamp = { t0: from, v0: current, t1: from + span };
    stopSourcesBy(from + span + 0.01);
  }

  /**
   * Stop every source by `end`. A source whose own tail ends sooner keeps its
   * own stop: a release only ever ends a note earlier than it would have
   * ended, never later.
   */
  function stopSourcesBy(end) {
    for (const source of sources) {
      const at2 = Math.max(end, source.start + 0.005);
      if (source.stopTime !== undefined && source.stopTime <= at2) continue;
      source.stopTime = at2;
      source.node.stop(at2);
    }
  }

  return rig;
}

/**
 * The legato pathway a sustaining voice offers the engine: when a mono track
 * hands over its previous note, retune that note instead of starting one.
 * Returns the handle of the note now sounding, or null to play normally.
 */
function takeOver(ctx, note, freq) {
  const from = note && note.legatoFrom;
  if (!from || typeof from !== 'object') return null;
  // The engine hands over `{ freq, handle, glide }`; a bare handle is accepted
  // too, so a caller that only has the previous note's handle still works.
  const previous = typeof from.glide === 'function' ? from : from.handle;
  if (!previous || typeof previous.glide !== 'function') return null;
  return previous.glide({
    freq,
    when: timeOf(ctx, note),
    duration: durOf(note, 1),
    glide: typeof from.glide === 'number' ? from.glide : 0.05,
    // open question 49: the new note's own velocity, which the engine books.
    velocity: velOf(note),
  });
}

/**
 * The level a sustaining envelope actually holds. A patch asking for sustain 0
 * turns the voice struck, and a struck note has no sustain to slide.
 */
const heldLevel = (peak, p) => (p ? peak * p.adsr.sustain : peak);

/**
 * Close a sustaining voice off: publish the hold a legato glide would need to
 * reopen, then hand back the note's handle. `end` is what sustainEnv()
 * returned, so `end - release` is the moment the hold gives way to the fade.
 */
function finishSustained(rig, {
  amp, freq, peak, release, end, p,
}) {
  const fade = p ? p.adsr.release : release;
  rig.legato({ freq, amp, level: heldLevel(peak, p), release: fade, until: end - fade });
  return rig.finish(end + 0.05);
}

// ---------------------------------------------------------------------------
// 3. Shared building blocks
// ---------------------------------------------------------------------------

/**
 * Two-operator FM: a sine modulator on the carrier's frequency, with its own
 * decaying index. The index envelope is what makes an FM tone bright on the
 * attack and mellow in the tail rather than buzzing all the way through.
 * Since v0.0.175 the callers hand in the patch's `fm` section: ratio and the
 * index decay ("bite") straight from the dials, and the index law scaled by
 * the depth multiplier — at the defaults the graph is the one that shipped.
 */
function fm(rig, carrier, { t, freq, ratio, index, decay, floor = 0.02 }) {
  const mod = rig.osc('sine', freq * ratio, t);
  const depth = rig.gain(Math.max(index, SILENCE));
  mod.connect(depth);
  depth.connect(carrier.frequency);
  depth.gain.setValueAtTime(Math.max(index, SILENCE), t);
  depth.gain.exponentialRampToValueAtTime(Math.max(index * floor, SILENCE), t + decay);
  return { mod, depth };
}

/** A low-frequency oscillator wired into an AudioParam. Returns the depth gain. */
function lfo(rig, param, { t, rate, depth }) {
  // Control rate, not note pitch: a legato glide must leave this where it is.
  const osc = rig.unpitch(rig.osc('sine', rate, t));
  const amount = rig.gain(depth);
  osc.connect(amount);
  amount.connect(param);
  return amount;
}

/**
 * The pitched body of a drum: an oscillator whose frequency drops away as the
 * skin relaxes. The bend is most of what separates a kick from a tom.
 */
function membrane(rig, dest, {
  t, type = 'sine', from, to, bend, attack = 0.004, decay, peak, p = null, hold = 0, span = 1,
}) {
  // A drum's skin is the one oscillator a percussion patch can pick the shape
  // of, and the pitch control moves the whole kit rather than one note.
  const shift = transpose(p);
  // AUDIT FIX: a layer that DECLARES its waveform (the hand drum's triangle
  // ring) keeps it while the shape dial sits where the voice published it —
  // otherwise the kit's own defaults could not reproduce the kit.
  const dialMoved = p && p.anchor && Number.isFinite(p.anchor.shape1)
    ? Math.abs(p.source.shape1 - p.anchor.shape1) > 1e-9
    : true;
  const osc = rig.osc(p && dialMoved ? p.source.shape1 : type, from * shift, t);
  const amp = rig.gain(SILENCE);
  osc.connect(amp);
  amp.connect(dest);
  osc.frequency.setValueAtTime(from * shift, t);
  osc.frequency.exponentialRampToValueAtTime(Math.max(to * shift, 20), t + bend);
  return struckEnv(amp.gain, t, { attack, decay, peak, hold, span }, p);
}

/** The power of the NOISE_COLOURS buffer `step` at `f`, against white's. */
const noisePower = (step, f) => (step % 2 ? 1130 / f : 1) * (step > 1 ? 64 / (1 + (f / BROWN_CORNER) ** 2) : 1);

/** The gain that keeps a filtered burst as loud, to an ear, as in the colour it was built in. */
function typeMakeup(type, freq, q, from, to) {
  let was = 0;
  let is = 0;
  for (let f = 30; f < 16000; f *= 1.2) {
    const r = f / freq;
    const heard = f * (type === 'bandpass' ? 1 / (1 + (q * (r - 1 / r)) ** 2) : Math.min(1, r ** (type === 'lowpass' ? -4 : 4)))
      * (1 + 1.5 / (1 + 2.9e6 / (f * f))) / (1 + 1600 / (f * f)) ** 2;
    was += heard * noisePower(from, f);
    is += heard * noisePower(to, f);
  }
  return Math.sqrt(was / is);
}

/**
 * Filtered noise burst: hats, slaps, ticks, mallet clicks, breath transients.
 * Pass `p` only where the burst IS the voice's amplitude envelope — a transient
 * layered under a tone keeps its own short shape, or the patch's attack would
 * swallow the very click it exists for.
 *
 * Passing `p` also puts the burst under the percussion patch's source.noise
 * (v18): every noise layer in the kit is one of these calls, which is exactly
 * what that dial is for. At 0 the layer is not built at all — a silenced hat
 * should cost no nodes, and nothing here may schedule an inaudible source.
 */
function noiseBurst(rig, dest, {
  t, colour = 'white', type = 'bandpass', freq, q = 1, decay, peak, attack = 0.002, rate = 1,
  p = null, hold = 0, span = 1,
}) {
  const scale = Math.min(noiseLevel(p), 1);
  if (scale <= 0) return t;
  const from = NOISE_COLOURS.indexOf(colour);
  const to = from + noiseStep(p);
  const source = rig.noise(t, { colour: NOISE_COLOURS[to], rate });
  const filter = rig.filter(type, freq, q);
  const amp = rig.gain(SILENCE);
  source.connect(filter);
  filter.connect(amp);
  amp.connect(dest);
  const makeup = (type === 'bandpass' ? noiseMakeup(freq, q, rig.sampleRate) : 1)
    * (to > from ? typeMakeup(type, freq, q, from, to) : 1);
  const end = struckEnv(amp.gain, t, { attack, decay, peak: peak * scale * makeup, hold, span }, p);
  // v0.0.140 — MEASURED CLICK FIX. This used to stop the noise source twenty
  // milliseconds after the burst's envelope ended. Stopping a buffer source is
  // instantaneous AND is quantised to the render block, while envelopes are not,
  // and whatever the source was still contributing went to zero in one sample.
  // `tests/onset-render.mjs` measured the result on the two voices whose bursts
  // are shortest: arp/marimba lost 0.103 of full scale in one sample — 82% of
  // the note's own loudness right there — and melody/stab 0.031, both at exactly
  // the same sample, because both bursts' stops rounded up to the same block.
  // Moving the stop half a second later removed the step completely (0.103 →
  // 0.005), which is what identified it. So the source now stops with the rest
  // of the note, through rig.finish(): a looping buffer whose gain is at the
  // envelope floor costs one node's worth of CPU for the length of one note, and
  // a click costs the listener the note.
  return end;
}

// ---------------------------------------------------------------------------
// 3b. v19 noise sculpting — the primitives the two texture noise voices share
// ---------------------------------------------------------------------------

/** How far `sweepDepth` 1 swings the band, either side of its centre. */
const SWEEP_OCTAVES = 1.5;
/** How far a gust at `gust` 1 can walk the brightness. */
const GUST_OCTAVES = 0.6;
/** `swell` 1 makes the attack four times as long… */
const SWELL_STRETCH = 3;
/** …and starts the band this far below its centre, opening as it rises. */
const SWELL_OCTAVES = 1.6;
/** Grains per second at `burst` 1, and the ceiling the node budget imposes. */
const BURST_RATE = 1.6;
const BURST_MAX = 14;

/**
 * `cadence` is calls per bar and a voice never sees a bar, so it is counted
 * against a 4/4 bar at 120 bpm and scaled by the note's own length. The cap is
 * the node budget again: the top of the dial is a phrase, not a swarm.
 */
const CALL_BAR = 2;
const CALL_MAX = 6;

/** The corners the tilt dial reaches, and the settings that leave it inaudible. */
const TILT_DARK = 90;
const TILT_BRIGHT = 9000;
const TILT_FLAT_LOW = 18000;
const TILT_FLAT_HIGH = 18;

/**
 * A bandpass wide enough to be a bed rather than a whistle: `octaves` of
 * bandwidth as the Q a biquad wants. 0.1 octaves is a resonance (Q ~14), 4 is
 * most of the spectrum (Q ~0.27).
 */
function bandQ(octaves) {
  const width = Math.pow(2, clamp(octaves, 0.1, 4));
  return clamp(Math.sqrt(width) / (width - 1), 0.1, 20);
}

/**
 * The tilt dial as one biquad on a pink bed: below zero a lowpass walks down
 * to a brown rumble, above it a highpass walks up to a blue hiss, and either
 * side of zero the filter is wide open — so the dial is continuous through the
 * middle instead of switching noise sources under the listener.
 */
function tiltFilter(rig, tilt, shift) {
  const t = clamp(tilt, -1, 1);
  const freq = t < 0
    ? TILT_FLAT_LOW * Math.pow(TILT_DARK / TILT_FLAT_LOW, -t)
    : TILT_FLAT_HIGH * Math.pow(TILT_BRIGHT / TILT_FLAT_HIGH, t);
  return rig.filter(t < 0 ? 'lowpass' : 'highpass', clamp(freq * shift, 20, 18000), 0.7);
}

/**
 * Both ends of the tilt dial throw most of the bed away, so both need a little
 * back. Bounded at 2× because the level guarantee outranks the loudness match:
 * a dial may never make a voice hot, only closer to where it started.
 */
const tiltMakeup = (tilt) => 1 + Math.abs(clamp(tilt, -1, 1));

/**
 * The weather over one note: where the band sits and how loud the bed is, at a
 * handful of scheduled instants rather than on an LFO. Two things move it — the
 * periodic sweep, and a bounded random walk for the gusts — and the grid is
 * dense enough for whichever of the two is asking for more. Automation is free
 * where a node is not, which is what keeps a steady voice inside its budget.
 *
 * `level` only ever ducks: a gust must not be able to add gain.
 */
function bedMotion(t0, { attack, span, sweepRate, sweepDepth, gust, gustRate, swell }) {
  const rate = clamp(sweepRate * 6 + gustRate * 3, 0.08, 8);
  const count = clamp(Math.ceil(span * rate), 1, 32);
  const points = [];
  let walk = 0;
  for (let i = 1; i <= count; i++) {
    const elapsed = Math.min(i / rate, span);
    walk = clamp(walk + (Math.random() - 0.5) * 0.9, -1, 1);
    // The crescendo shaper is spent once the attack is over; past it only the
    // sweep and the gusts are left moving.
    const rising = attack > 0 && elapsed < attack ? 1 - elapsed / attack : 0;
    points.push({
      at: t0 + elapsed,
      level: 1 - gust * 0.55 * (walk * 0.5 + 0.5),
      octaves: sweepDepth * SWEEP_OCTAVES * Math.sin(2 * Math.PI * sweepRate * elapsed)
        + gust * GUST_OCTAVES * walk
        - swell * SWELL_OCTAVES * rising,
    });
  }
  return points;
}

/** Where the weather had got to at `when`; flat calm before the first point. */
function motionAt(points, when) {
  let found = null;
  for (const point of points) {
    if (point.at > when) break;
    found = point;
  }
  return found ?? { level: 1, octaves: 0 };
}

/** The widest the band ever gets, which is where its makeup has to be measured. */
const motionTop = (s) => s.sweepDepth * SWEEP_OCTAVES + s.gust * GUST_OCTAVES;

/** The band's centre frequency across the note, swell first and gusts after. */
function bandMotion(param, t0, centre, swell, points) {
  const at = (octaves) => clamp(centre * Math.pow(2, octaves), 20, 18000);
  param.setValueAtTime(at(-swell * SWELL_OCTAVES), t0);
  for (const point of points) param.exponentialRampToValueAtTime(at(point.octaves), point.at);
}

/**
 * adsrEnv()'s shape with the sustain segment walked by the gusts instead of
 * held flat. Same currency (all exponential), same return value — the moment
 * the tail has finished — so a bed answers the release dial like any other
 * voice, and the attack ramp lands where the patch asked for it.
 */
function bedEnv(param, t0, { attack, hold, release, peak }, adsr, points) {
  const top = Math.max(peak, SILENCE * 2);
  const decayEnd = t0 + attack + Math.max(adsr.decay, 0.002);
  param.setValueAtTime(SILENCE, t0);
  param.exponentialRampToValueAtTime(top, t0 + attack);
  const sustain = top * adsr.sustain;
  if (sustain <= SILENCE * 2) {
    param.exponentialRampToValueAtTime(SILENCE, decayEnd);
    return decayEnd;
  }
  param.exponentialRampToValueAtTime(sustain, decayEnd);
  const sustainEnd = Math.max(decayEnd, t0 + attack + Math.max(hold, 0));
  let last = sustain;
  for (const point of points) {
    if (point.at <= decayEnd || point.at >= sustainEnd) continue;
    last = Math.max(sustain * point.level, SILENCE * 2);
    param.exponentialRampToValueAtTime(last, point.at);
  }
  param.setValueAtTime(last, sustainEnd);
  param.exponentialRampToValueAtTime(SILENCE, sustainEnd + release);
  return sustainEnd + release;
}

/**
 * The granular half of the surface: `burst` grains per second of short filtered
 * noise, scattered across the note and through the band the weather has moved
 * to. `burstSharp` runs them from soft damp droplets to a dry bright crackle.
 *
 * Each grain is trimmed by 1/√count, because incoherent sources sum in power —
 * so turning the density up makes the cloud louder by the square root rather
 * than by the grain, and no setting of the dial can run the mix away.
 */
function grainField(rig, dest, {
  t, span, centre, q, peak, s, motion, min = 0,
}) {
  const count = clamp(Math.round(s.burst * BURST_RATE * span), min, BURST_MAX);
  if (count <= 0) return t;
  const trim = 1 / Math.sqrt(count);
  const decay = 0.02 + (1 - s.burstSharp) * 0.16;
  const attack = 0.0012 + (1 - s.burstSharp) * 0.02;
  // A sharper grain is a brighter one: a droplet has body, a crackle has none.
  const bright = Math.pow(2, s.burstSharp * 1.2);
  const scatter = s.bandWidth / 2;
  let end = t;
  for (let i = 0; i < count; i++) {
    const at = t + (i + Math.random()) * (span / count);
    const octaves = motionAt(motion, at).octaves + between(-scatter, scatter);
    const panner = rig.panner(between(-0.4, 0.4));
    panner.connect(dest);
    const done = noiseBurst(rig, panner, {
      t: at,
      colour: 'pink',
      freq: clamp(centre * Math.pow(2, octaves) * bright, 60, 12000),
      q,
      decay: decay * between(0.7, 1.3),
      attack,
      peak: peak * trim * between(0.6, 1),
    });
    if (done > end) end = done;
  }
  return end;
}

// ---------------------------------------------------------------------------
// 3c. The patch model
// ---------------------------------------------------------------------------

/**
 * A patch is the voice editor's view of a voice: the few controls a listener
 * can move without the voice stopping being that voice. Every voice publishes a
 * complete one as `defaults` — an honest description of what it already does,
 * so the editor opens on the sound you can hear rather than on a blank synth.
 *
 * Everything below is written so that no patch costs nothing: `patchFor()`
 * returns null and each helper falls through to the v2 path unchanged. That
 * matters because the engine only passes a patch for a voice the user has
 * actually edited, and an untouched voice must sound exactly as it did before
 * there was an editor at all.
 */

// v0.0.257: 'vowel' is a bank of formants, not a biquad type — see
// mainFilter() and src/scripts/vowel-formants.js.
const FILTER_TYPES = ['lowpass', 'highpass', 'bandpass', 'notch', 'vowel'];
// v12: two octaves either way, and detune reaches flat as well as sharp.
const OCTAVES = [-2, -1, 0, 1, 2];
// v18: percussion tunes in semitones instead — the same two octaves either
// way, but continuous, because a drum a minor third down is a different drum.
const PITCH_RANGE = 24;

const oneOf = (value, allowed, fallback) => (allowed.includes(value) ? value : fallback);
const inRange = (value, lo, hi, fallback) => (
  Number.isFinite(value) ? clamp(value, lo, hi) : fallback
);
const part = (patch, key) => (patch[key] && typeof patch[key] === 'object' ? patch[key] : {});

/**
 * One oscillator slot from the two fields that can describe it: an explicit
 * shape number wins, then the legacy type string (sine→0, triangle→1,
 * sawtooth→2, square→3), then the voice's default. `null` in either field is
 * the single-oscillator setting for slot two. A patch may carry shapes,
 * strings, both, or neither — the engine's sanitiser is being upgraded in
 * step with this, but nothing here depends on which side lands first.
 */
function shapeOf(shape, osc, fallback, nullable) {
  if (nullable && shape === null) return null;
  if (Number.isFinite(shape)) return clamp(shape, 0, 3);
  const legacy = OSC_TYPES.indexOf(osc);
  if (legacy >= 0) return legacy;
  if (nullable && osc === null) return null;
  return fallback;
}

/**
 * True for a voice tuned in semitones rather than by the octave switch — which
 * since v18 is exactly the percussion kits, and is declared by the defaults
 * they publish rather than by anyone here knowing which track they came from.
 */
const semitoned = (defaults) => defaults.source.pitch !== undefined;

/**
 * True for the v19 voices that read the noise-sculpting dials, and for the one
 * that reads the call dials. Declared the same way `semitoned` is: by what the
 * voice publishes, so nothing here has to know which track it came from, and a
 * voice that has no use for a family never grows its fields.
 */
const sculpted = (defaults) => defaults.source.tilt !== undefined;
const calling = (defaults) => defaults.source.cadence !== undefined;

/**
 * True for a v20 voice that offers the shape MODIFIERS — declared the same way
 * again, by publishing the field. That is the oscillator-stack voices: the ones
 * whose layers sum at a single point a folder can sit on, and where the stack
 * IS the sound rather than a garnish on noise or the carrier of an FM pair.
 */
const folding = (defaults) => defaults.source.fold !== undefined;

/**
 * True for a voice that publishes the FM engine section (v0.0.175, unit 4 of
 * docs/synthesis-programme.md) — declared by publishing `fm` in its defaults,
 * exactly as the families above are. Only a voice whose play() hands
 * `p.fm` to the fm() helper declares it; a pad never grows FM dials.
 */
const modulated = (defaults) => defaults.fm !== undefined;

/**
 * True for a voice that publishes the Additive section (v0.0.176, unit 5):
 * its partials are drawbars. Declared by publishing `additive`, whose keys
 * name exactly the partials the voice has (p1..pN) plus `stretch`.
 */
const summed = (defaults) => defaults.additive !== undefined;

/**
 * True for a voice that publishes the Modal section (v0.0.177, unit 6): a
 * struck object whose overtones come from a material table. Declared by
 * publishing `modal`; chimes and marimba do, and their own tables are their
 * default materials, so the defaults are the literals they always rang with.
 */
const struck = (defaults) => defaults.modal !== undefined;

/**
 * True for a voice that publishes the Plucked-string section (a string on an
 * AudioWorklet — docs/synthesis-programme.md § 2). Declared by publishing
 * `pluck`: the Plucked strings and the Double bass.
 */
const plucked = (defaults) => defaults.pluck !== undefined;

/**
 * True for a voice that publishes the Pulse & sync section (a band-limited
 * pulse, or a hard-synced pair, on an AudioWorklet oscillator —
 * docs/synthesis-programme.md § 2). Only Pulse bass and Sync lead do.
 */
const pulsed = (defaults) => defaults.pulse !== undefined;

/** The slave shapes a Sync lead can play; the registry's enumeration. */
const SYNC_SLAVES = ['saw', 'pulse'];

/**
 * The section's dials, patch over defaults, clamped to the registry — and
 * only the fields the voice publishes: Pulse bass has a width and nothing to
 * sync, so a stray ratio on its patch is not carried.
 */
const pulseOf = (patch, d) => {
  const asked = part(patch, 'pulse');
  const own = d.pulse;
  return {
    ...('width' in own ? { width: inRange(asked.width, 0.05, 0.95, own.width) } : {}),
    ...('ratio' in own ? { ratio: inRange(asked.ratio, 1, 8, own.ratio) } : {}),
    ...('slave' in own ? { slave: oneOf(asked.slave, SYNC_SLAVES, own.slave) } : {}),
  };
};

/**
 * A modelled instrument's section (instrument-dials.js), patch over defaults,
 * clamped to its rows: `tine`, `organ` or `electric`, declared by publishing it.
 */
const instrumentDials = (patch, d, section) => {
  const asked = part(patch, section);
  return Object.fromEntries(Object.entries(INSTRUMENT_DIALS[section]).map(([key, [, lo, hi]]) => [
    key,
    Array.isArray(lo) ? oneOf(asked[key], lo, d[section][key]) : inRange(asked[key], lo, hi, d[section][key]),
  ]));
};

/** The string's three dials, patch over defaults, clamped to the registry. */
const pluckOf = (patch, d) => {
  const asked = part(patch, 'pluck');
  return {
    damping: inRange(asked.damping, 0, 1, d.pluck.damping),
    brightness: inRange(asked.brightness, 0, 1, d.pluck.brightness),
    position: inRange(asked.position, 0.05, 0.5, d.pluck.position),
    ...('finger' in d.pluck ? { finger: inRange(asked.finger, 0, 1, d.pluck.finger) } : {}),
  };
};

/** How the acoustic kit is played: each 0 to 1 (param-registry.js says what). */
const strikeFields = (patch, d) => {
  const asked = part(patch, 'strike');
  return Object.fromEntries(Object.entries(d.strike).map(([key, own]) => [key, inRange(asked[key], 0, 1, own)]));
};

/** Squelch's own dials, patch over defaults, clamped to the registry. */
const squelchOf = (patch, d) => {
  const asked = part(patch, 'squelch');
  return {
    decay: inRange(asked.decay, 0.03, 2.5, d.squelch.decay),
    accent: inRange(asked.accent, 0, 1, d.squelch.accent),
    steep: inRange(asked.steep, 0, 1, d.squelch.steep),
  };
};

/**
 * The overtone tables, `[ratio, mix, span]` per partial: the ratio over the
 * note, the level, and how long that partial rings relative to the whole.
 * `metal` IS chimes' table and `wood` IS marimba's, verbatim; glass and bell
 * are the two struck objects those did not cover — a rung goblet and a
 * church bell's hum, prime, tierce, quint and nominal.
 */
const MATERIAL_TABLES = Object.freeze({
  metal: [[1, 0.42, 1], [2.76, 0.26, 0.7], [5.4, 0.16, 0.45], [8.93, 0.09, 0.28]],
  wood: [[1, 1, 1], [4, 0.22, 0.35], [9.2, 0.07, 0.18]],
  glass: [[1, 0.5, 1], [2.32, 0.3, 0.6], [4.25, 0.18, 0.4], [6.63, 0.1, 0.25]],
  bell: [[1, 0.45, 1], [2, 0.3, 0.8], [2.4, 0.2, 0.7], [3, 0.15, 0.5], [4.2, 0.1, 0.4]],
});
const MATERIALS = Object.keys(MATERIAL_TABLES);

/** The modal fields a struck voice plays, patch over defaults. */
const modalOf = (patch, d) => {
  const asked = part(patch, 'modal');
  return {
    material: oneOf(asked.material, MATERIALS, d.modal.material),
    hardness: inRange(asked.hardness, 0, 2, d.modal.hardness),
    damping: inRange(asked.damping, 0.25, 4, d.modal.damping),
  };
};

/** The table a struck voice rings with: the patch's material, else its own. */
function modalTable(p, own) {
  const m = p && p.modal ? p.modal.material : own;
  return MATERIAL_TABLES[m] || MATERIAL_TABLES[own];
}

/**
 * One partial of a struck voice through the patch. Hardness tilts the upper
 * partials (the fundamental never moves: `1 + (h - 1) * 0.5 * i`, so a hard
 * strike brings the overtones up and a soft one loses them) and damping
 * divides the ring. `i` is zero-based. At the defaults both are the literals.
 */
function modalPartial(p, i, ratio, mix, span) {
  const m = p && p.modal ? p.modal : null;
  const h = m && Number.isFinite(m.hardness) ? m.hardness : 1;
  const damp = m && Number.isFinite(m.damping) ? m.damping : 1;
  return { ratio, mix: Math.max(SILENCE, mix * (1 + (h - 1) * 0.5 * i)), span: span / damp };
}

/** The mallet click's level under the patch: hardness scales it, 1 as shipped. */
const strikeOf = (p) => (p && p.modal && Number.isFinite(p.modal.hardness) ? p.modal.hardness : 1);

/** The partial levels and stretch a summed voice plays, patch over table. */
function additiveOf(patch, d) {
  const asked = part(patch, 'additive');
  const out = {};
  for (const key of Object.keys(d.additive)) {
    out[key] = key === 'stretch'
      ? inRange(asked.stretch, -0.1, 0.1, d.additive.stretch)
      : inRange(asked[key], 0, 2, d.additive[key]);
  }
  return out;
}

/**
 * One partial of a summed voice, through the patch: `[ratio, mix]` from the
 * voice's own table, the level scaled by that partial's drawbar and the ratio
 * stretched by the section's offset. `i` is zero-based; the fundamental never
 * stretches. At the defaults (every level 1, stretch 0) both are the literals.
 */
function partialOf(p, i, ratio, mix) {
  const a = p && p.additive ? p.additive : null;
  const lvl = a && Number.isFinite(a[`p${i + 1}`]) ? a[`p${i + 1}`] : 1;
  const st = a && Number.isFinite(a.stretch) ? a.stretch : 0;
  return { ratio: ratio * (1 + st * i), mix: mix * lvl };
}

/** The noise-sculpting half of a v19 source, clamped to the schema. */
const sculptFields = (source, d) => ({
  tilt: inRange(source.tilt, -1, 1, d.source.tilt),
  bandCentre: inRange(source.bandCentre, 60, 8000, d.source.bandCentre),
  bandWidth: inRange(source.bandWidth, 0.1, 4, d.source.bandWidth),
  sweepRate: inRange(source.sweepRate, 0, 0.5, d.source.sweepRate),
  sweepDepth: inRange(source.sweepDepth, 0, 1, d.source.sweepDepth),
  gust: inRange(source.gust, 0, 1, d.source.gust),
  gustRate: inRange(source.gustRate, 0.02, 0.5, d.source.gustRate),
  burst: inRange(source.burst, 0, 1, d.source.burst),
  burstSharp: inRange(source.burstSharp, 0, 1, d.source.burstSharp),
  swell: inRange(source.swell, 0, 1, d.source.swell),
});

/** The call-synthesis half of a v19 source, clamped to the schema. */
const callFields = (source, d) => ({
  glide: inRange(source.glide, -24, 24, d.source.glide),
  glideCurve: inRange(source.glideCurve, 0, 1, d.source.glideCurve),
  formant1: inRange(source.formant1, 60, 8000, d.source.formant1),
  formant2: inRange(source.formant2, 60, 8000, d.source.formant2),
  cadence: inRange(source.cadence, 0.5, 8, d.source.cadence),
  irregular: inRange(source.irregular, 0, 1, d.source.irregular),
});

/**
 * A percussion patch's transposition, in semitones. A patch stored before v18
 * carries the octave switch instead, which is the same move ×12 — so a saved
 * kit tuned an octave down still comes back an octave down.
 */
function pitchOf(source, d) {
  if (Number.isFinite(source.pitch)) return clamp(source.pitch, -PITCH_RANGE, PITCH_RANGE);
  if (Number.isFinite(source.octave)) {
    return clamp(source.octave * 12, -PITCH_RANGE, PITCH_RANGE);
  }
  return d.source.pitch;
}

/**
 * Merge a partial patch over a voice's defaults and clamp every field to the
 * schema. The engine sanitises too, but a voice that trusts its caller is one
 * NaN away from a silent track for the rest of the session, so nothing here
 * believes a number until it has checked it.
 */
function patchFor(defaults, patch, kind = null) {
  if (!patch || typeof patch !== 'object') return null;
  const source = part(patch, 'source');
  const filter = part(patch, 'filter');
  const shape = part(patch, 'adsr');
  const sends = part(patch, 'sends');
  const d = defaults;
  // v0.0.159 (his 129a): a kit publishes a PER-SOUND envelope in
  // defaults.perKind, and the note's own kind picks it. The engine delivers
  // the lane's user overrides in `kindAdsr` (kept apart from the kit-wide
  // adsr so provenance survives the merge); a raw caller that still hands the
  // whole patch with `perKind` intact — the tests do — gets the same reading.
  const dk = kind && d.perKind && d.perKind[kind] ? d.perKind[kind].adsr : null;
  const rawPerKind = kind && patch.perKind && typeof patch.perKind === 'object'
    && !Array.isArray(patch.perKind) && patch.perKind[kind]
    ? part(patch.perKind[kind], 'adsr') : {};
  const own = { ...rawPerKind, ...part(patch, 'kindAdsr') };
  // His ruling a, exactly as worded: the kit-wide DECAY dial is a SCALE over
  // every sound's own decay (published value = factor 1, double = every sound
  // rings twice its own length). Attack, sustain and release stay kit-wide
  // values a sound's own tab can override — a dial that says 0.001 s must
  // mean 0.001 s, so only the one he named scales.
  const kitScaled = (f, lo, hi) => {
    const base = inRange(own[f], lo, hi, dk[f]);
    const factor = Number.isFinite(shape[f]) && Number.isFinite(d.adsr[f]) && d.adsr[f] > 0
      ? clamp(shape[f], lo, hi) / d.adsr[f]
      : 1;
    return clamp(base * factor, lo, hi);
  };
  const kitExact = (f, lo, hi) => inRange(own[f], lo, hi, inRange(shape[f], lo, hi, dk[f]));
  const shape1 = shapeOf(source.shape1, source.osc1, d.source.shape1, false);
  const shape2 = shapeOf(source.shape2, source.osc2, d.source.shape2, true);
  return {
    source: {
      shape1,
      shape2,
      // The strings ride along as the nearest canonical shapes, for anything
      // still reading the legacy fields off a sanitised patch.
      osc1: OSC_TYPES[clamp(Math.round(shape1), 0, 3)],
      osc2: shape2 === null ? null : OSC_TYPES[clamp(Math.round(shape2), 0, 3)],
      mix: inRange(source.mix, 0, 1, d.source.mix),
      detune: inRange(source.detune, -50, 50, d.source.detune),
      // A voice has one tuning control or the other, never both: the octave
      // switch for anything that plays notes, semitones for a kit that does not.
      ...(semitoned(d)
        ? {
          pitch: pitchOf(source, d),
          // On the acoustic kit Noise is a balance: from 1 to 2 the skin gives way to it.
          noise: inRange(source.noise, 0, d.strike ? 2 : 1, d.source.noise),
          noiseType: oneOf(source.noiseType, NOISE_TYPES, 'white'),
        }
        : { octave: oneOf(source.octave, OCTAVES, d.source.octave) }),
      ...(sculpted(d) ? sculptFields(source, d) : {}),
      ...(calling(d) ? callFields(source, d) : {}),
      // v20 modifier. Read defensively: the engine's sanitiser learns `fold`
      // in its own time, and until it does the field simply never arrives and
      // every voice that offers one stays on its published 0 — which is the
      // bypass, so a patch saved before v20 cannot sound different.
      ...(folding(d) ? { fold: inRange(source.fold, 0, 1, d.source.fold) } : {}),
    },
    filter: {
      type: oneOf(filter.type, FILTER_TYPES, d.filter.type),
      cutoff: inRange(filter.cutoff, 40, 12000, d.filter.cutoff),
      q: inRange(filter.q, 0.1, 20, d.filter.q),
      envAmount: inRange(filter.envAmount, 0, 1, d.filter.envAmount),
      // v0.0.257: the Vowel filter's position along u–o–a–e–i. No stock
      // voice publishes one (none ships a vowel filter), so it rests on 'a'
      // until a patch sets it; it is only READ while the type is 'vowel'.
      vowel: inRange(filter.vowel, 0, 4, VOWEL_HOME),
    },
    adsr: dk
      ? {
        attack: kitExact('attack', 0.001, 8),
        decay: kitScaled('decay', 0.001, 8),
        sustain: inRange(own.sustain, 0, 1, inRange(shape.sustain, 0, 1, dk.sustain)),
        release: kitExact('release', 0.01, 12),
      }
      : {
        attack: inRange(shape.attack, 0.001, 8, d.adsr.attack),
        decay: inRange(shape.decay, 0.001, 8, d.adsr.decay),
        sustain: inRange(shape.sustain, 0, 1, d.adsr.sustain),
        release: inRange(shape.release, 0.01, 12, d.adsr.release),
      },
    // Carried for completeness only: the engine reads sends off the defaults
    // and drives its own per-track send gains with them.
    sends: {
      reverb: inRange(sends.reverb, 0, 1, d.sends.reverb),
      delay: inRange(sends.delay, 0, 1, d.sends.delay),
    },
    // v0.0.175: the FM section, on the voices that publish it. `depth` is a
    // multiplier over the voice's own index law (1 = as shipped); `ratio` and
    // `bite` (the index decay) default to the literals each voice authored.
    ...(modulated(d) ? {
      fm: {
        ratio: inRange(part(patch, 'fm').ratio, 0.25, 16, d.fm.ratio),
        depth: inRange(part(patch, 'fm').depth, 0, 4, d.fm.depth),
        bite: inRange(part(patch, 'fm').bite, 0.02, 4, d.fm.bite),
      },
    } : {}),
    // v0.0.176: the Additive section, on the voices that publish it.
    ...(summed(d) ? { additive: additiveOf(patch, d) } : {}),
    // v0.0.177: the Modal section, on the voices that publish it.
    ...(struck(d) ? { modal: modalOf(patch, d) } : {}),
    // The Plucked-string section, on the two voices that publish it.
    ...(plucked(d) ? { pluck: pluckOf(patch, d) } : {}),
    ...(d.strike ? { strike: strikeFields(patch, d) } : {}),
    ...(d.squelch ? { squelch: squelchOf(patch, d) } : {}),
    // The Pulse & sync section, on Pulse bass and Sync lead.
    ...(pulsed(d) ? { pulse: pulseOf(patch, d) } : {}),
    // The electric piano's, the organ's or the electric guitar's own section.
    ...(instrumentOf(d) ? { [instrumentOf(d)]: instrumentDials(patch, d, instrumentOf(d)) } : {}),
    // AUDIT FIX (voices cluster): the voice's OWN published values, so a
    // patch can be applied RELATIVE to what the voice authored rather than
    // replacing it. A kit publishes ONE adsr and ONE filter but plays three
    // kinds, each with its own authored ring and damp — the old absolute
    // substitution meant any patch (a dial nudge, Reset to default) gave the
    // hat the kick's decay (up to 11.6× measured) and the mid's lowpass in
    // front of a 9 kHz burst (~32 dB down: the hat vanished).
    anchor: {
      // v0.0.159: on a kit the anchor is the SOUND's own published decay, so
      // a layer that declares no span rings at exactly the envelope the dial
      // names (span = layerDecay / kindDecay = 1 for each kind's primary
      // layer, and every declared span in the kit tables is authored relative
      // to its own kind's primary).
      decay: dk ? dk.decay : d.adsr.decay,
      cutoff: d.filter.cutoff,
      type: d.filter.type,
      shape1: d.source.shape1,
    },
  };
}

/** A frequency after the patch's octave shift; the identity without a patch. */
const shifted = (p, f) => (p ? f * Math.pow(2, p.source.octave) : f);

/** The same for a kit: source.pitch in semitones, unity without a patch. */
const transpose = (p) => (
  p && Number.isFinite(p.source.pitch) ? Math.pow(2, p.source.pitch / 12) : 1
);

/**
 * How much of a kit's noise component the patch is asking for. Unity is the
 * level the voice was built at, which is what the defaults publish, so an
 * unedited kit is untouched and no setting of the dial can add gain.
 */
const noiseLevel = (p) => (
  p && Number.isFinite(p.source.noise) ? p.source.noise : 1
);
/** How many steps darker than built the patch wants its noise: 0, 1 or 2. */
const noiseStep = (p) => Math.max(0, NOISE_TYPES.indexOf(p?.source.noiseType));

/**
 * Re-balance a subtractive voice's oscillator layers under a patch.
 *
 * Layers declare the group they belong to ('b' is the osc2 group), their native
 * weight, their native detune in cents, and `spread` — where they sit in the
 * detune field, in units of the voice's default detune. Total weight is
 * conserved across the mix, so no mix setting can make a voice louder than it
 * already is, and at the voice's own default mix and detune the numbers come
 * back out exactly as they were written.
 */
function layersFor(p, layers) {
  if (!p) {
    return layers.map((l) => ({ type: l.type, ratio: l.ratio, gain: l.weight, cents: l.cents }));
  }
  const total = layers.reduce((sum, l) => sum + l.weight, 0);
  const b = layers.reduce((sum, l) => sum + (l.group === 'b' ? l.weight : 0), 0);
  const a = total - b;
  // No osc2 layer to cross into means mix has nothing to do: a voice built on
  // one oscillator must not be able to fade itself out.
  const mix = p.source.shape2 === null || b <= 0 ? 0 : p.source.mix;
  const scaleA = a > 0 ? (total * (1 - mix)) / a : 0;
  const scaleB = b > 0 ? (total * mix) / b : 0;
  // AUDIT FIX: a group can hold layers of DIFFERENT declared waveforms —
  // sawbass is a sawtooth pair with a SINE sub-octave inside group 'a' — and
  // the old blanket assignment turned that sub into a sawtooth under any
  // patch, including the voice's own defaults: a fifth and a stack of
  // partials the pure sub never had, which is exactly the mud the voice's own
  // comment promises to avoid. A layer keeps its declared type while the
  // shape dial sits where the voice published it.
  const dialA = Math.abs(p.source.shape1 - (p.anchor?.shape1 ?? p.source.shape1)) > 1e-9;
  return layers.map((l) => {
    const isB = l.group === 'b' && p.source.shape2 !== null;
    // A group-'b' layer whose osc2 has been switched OFF collapses onto
    // shape1 — that is the single-oscillator law, and it outranks a declared
    // waveform (voices-smoke pins it). Only a genuine group-'a' layer keeps
    // what it declared, and only while the dial has not moved.
    const keepDeclared = !isB && l.group !== 'b' && !dialA;
    return {
      type: keepDeclared ? l.type : (isB ? p.source.shape2 : p.source.shape1),
      ratio: l.ratio,
      gain: Math.max(l.weight * (isB ? scaleB : scaleA), SILENCE),
      cents: l.spread * p.source.detune,
    };
  });
}

/**
 * How far the patch is folding, quantised to the dial's step. Zero for a voice
 * that publishes no `fold`, and for a patch that has not moved it — and zero
 * has to mean zero, because the bypass below is what keeps an unfolded voice
 * the exact graph it has always been.
 */
function foldOf(p) {
  if (!p || !Number.isFinite(p.source.fold)) return 0;
  return Math.round(clamp(p.source.fold, 0, 1) / FOLD_STEP) * FOLD_STEP;
}

/**
 * Where an oscillator stack should sum (v20). At fold 0 that is `dest` itself:
 * a dial at rest builds no node, so an unfolded voice costs nothing and cannot
 * sound any different from the voice that had no dial at all. Above 0 it is a
 * wavefolder in front of `dest`, drawn for `nominal` — the peak the stack sums
 * to, which is what the curve reads its input in units of.
 *
 * The folder goes between the stack and the amp envelope, not after it: a
 * folder is a nonlinearity, so downstream of the envelope every note would fold
 * differently on the way in and fall back out of the fold on the way out, which
 * is an attack artefact rather than a timbre.
 */
function foldBus(rig, p, dest, nominal) {
  const amount = foldOf(p);
  if (amount <= 0) return dest;
  const shaper = rig.shaper(foldCurve(amount, nominal));
  shaper.connect(dest);
  return shaper;
}

/** The peak an oscillator stack sums to, worst case: every layer in phase. */
const stackPeak = (layers) => layers.reduce((sum, l) => sum + l.gain, 0);

/**
 * A resonant filter peaks at its cutoff, so a patch winding Q up would walk a
 * voice past the level it is supposed to hold. This is the trim that stops it:
 * unity at the voice's own Q, quieter above it, never louder.
 */
const qTrim = (q) => Math.min(1, 1 / Math.sqrt(Math.max(q, 1)));

/**
 * v0.0.257 — the Vowel filter: three band-passes in PARALLEL at the formants
 * of the patch's vowel position (u–o–a–e–i, src/scripts/vowel-formants.js),
 * Q from the Resonance dial, the formants' gains summing to 1 — so the bank
 * never exceeds unity at any frequency, position or Q (each band-pass peaks
 * at 0 dB), and nothing a patch sets adds gain.
 *
 * Returns { node, out } in mainFilter's shape. `node` is the bank's INPUT,
 * and it carries `frequency` and `Q` params because every caller schedules
 * its own cutoff sweep (and LFOs) on them. Those params belong to a biquad
 * that is connected to nothing: a vowel has no cutoff for a voice's sweep to
 * move, so the sweep is kept off the sound rather than reinterpreted — which
 * is why the editors take Cutoff and Env amount off the surface while Vowel
 * is the type (FILTER_TYPE_DIALS in param-registry.js).
 */
function vowelFilter(rig, p) {
  const input = rig.gain(1);
  const out = rig.gain(1);
  const bank = vowelBank(p.filter.vowel, p.filter.q);
  bank.freqs.forEach((centre, k) => {
    const formant = rig.filter('bandpass', centre, bank.Q);
    const level = rig.gain(bank.gains[k]);
    input.connect(formant);
    formant.connect(level);
    level.connect(out);
  });
  const held = rig.filter('lowpass', 1000, 0.7);
  input.frequency = held.frequency;
  input.Q = held.Q;
  return { node: input, out };
}

/**
 * The voice's main filter. Without a patch it is exactly the filter the voice
 * asked for, and its own node is the output; with one it is the patch's
 * type/cutoff/Q, with the resonance trim spliced behind it.
 */
function mainFilter(rig, p, { type, freq, q = 1 }) {
  if (!p) {
    const node = rig.filter(type, freq, q);
    return { node, out: node };
  }
  if (p.filter.type === 'vowel') return vowelFilter(rig, p);
  // AUDIT FIX: the patch used to replace type AND cutoff outright, which is
  // wrong wherever the AUTHORED filter is that layer's character — the soft
  // kit's hat is a 6.75 kHz highpass in front of a 9 kHz burst, and swapping
  // in the kit-wide 1.39 kHz lowpass silenced it. A patch now RE-TUNES:
  // the layer keeps its own type and the cutoff moves by the same ratio the
  // dial moved from the voice's published cutoff. A patch that leaves the
  // dial alone therefore sounds exactly like no patch at all.
  const anchor = p.anchor && Number.isFinite(p.anchor.cutoff) ? p.anchor.cutoff : null;
  const sameType = !p.anchor || p.filter.type === p.anchor.type;
  const useType = sameType ? type : p.filter.type;
  const useFreq = anchor && anchor > 0 && sameType
    ? clamp(freq * (p.filter.cutoff / anchor), 20, 20000)
    : p.filter.cutoff;
  const node = rig.filter(useType, useFreq, p.filter.q);
  const level = Math.min(1, qTrim(p.filter.q) / qTrim(q));
  if (level === 1) return { node, out: node };
  const trim = rig.gain(level);
  node.connect(trim);
  return { node, out: trim };
}

/**
 * A filter for a voice that has none of its own: `dest` untouched without a
 * patch, otherwise the input of a patch filter feeding `dest`.
 */
function insertFilter(rig, p, dest) {
  if (!p) return dest;
  if (p.filter.type === 'vowel') {
    const { node, out } = vowelFilter(rig, p);
    out.connect(dest);
    return node;
  }
  const node = rig.filter(p.filter.type, p.filter.cutoff, p.filter.q);
  const trim = rig.gain(qTrim(p.filter.q));
  node.connect(trim);
  trim.connect(dest);
  return node;
}

/**
 * Maps a cutoff the voice wanted onto the patch's filter: the voice's sweep is
 * read as a ratio around its own nominal cutoff and re-applied around the
 * patch's, raised to envAmount — so envAmount 1 is the voice's own movement
 * transposed, and 0 is a filter that does not move at all.
 */
function cutoffAt(p, nominal) {
  if (!p) return (hz) => hz;
  const base = Math.max(nominal, 10);
  return (hz) => clamp(
    p.filter.cutoff * Math.pow(Math.max(hz, 10) / base, p.filter.envAmount), 20, 18000,
  );
}

/** How much of a voice's own filter movement survives the patch. */
const envDepth = (p) => (p ? p.filter.envAmount : 1);

/**
 * A patch's ADSR in the same all-exponential currency as env() and hit(): rise
 * to the peak, fall to the sustain level, hold there for the note, release.
 * Sustain 0 ends the note at the decay, the way a struck voice does, and `span`
 * lets one partial of a stack ring for its own fraction of the whole.
 */
function adsrEnv(param, t0, { hold = 0, peak, open }, adsr, span = 1) {
  const top = Math.max(peak, SILENCE * 2);
  const sustain = peak * adsr.sustain;
  const decayEnd = t0 + adsr.attack + Math.max(adsr.decay * span, 0.002);
  // `open`: the source opens itself, over the same attack.
  param.setValueAtTime(open ? top : SILENCE, t0);
  param.exponentialRampToValueAtTime(top, t0 + adsr.attack);
  if (sustain <= SILENCE * 2) {
    param.exponentialRampToValueAtTime(SILENCE, decayEnd);
    return decayEnd;
  }
  param.exponentialRampToValueAtTime(sustain, decayEnd);
  const sustainEnd = Math.max(decayEnd, t0 + adsr.attack + Math.max(hold, 0));
  const release = Math.max(adsr.release * span, 0.01);
  param.setValueAtTime(sustain, sustainEnd);
  param.exponentialRampToValueAtTime(SILENCE, sustainEnd + release);
  return sustainEnd + release;
}

/** env() under a patch: the patch's ADSR replaces the voice's own shape. */
function sustainEnv(param, t0, base, p) {
  return p ? adsrEnv(param, t0, base, p.adsr) : env(param, t0, base);
}

/**
 * hit() under a patch — with `span` scaling a partial's ring.
 *
 * AUDIT FIX: a layer that declares no span used to inherit the kit's single
 * published decay wholesale. It now defaults to the layer's OWN authored
 * decay expressed against the voice's published one, so the patch's Decay
 * dial SCALES every layer proportionally (which is what a kit-wide dial
 * means) instead of flattening them all onto one number.
 */
function struckEnv(param, t0, base, p) {
  if (!p) return hit(param, t0, base);
  let span = base.span;
  if (span === undefined) {
    const anchor = p.anchor && Number.isFinite(p.anchor.decay) ? p.anchor.decay : null;
    span = anchor && anchor > 0 && Number.isFinite(base.decay) ? base.decay / anchor : 1;
  }
  // NOT also forcing sustain to 0 here, though a struck layer arguably has no
  // plateau: that removes the release response adsrEnv only applies to a
  // sustaining envelope, and `bass.upright`'s own release law caught it.
  // v0.0.159 (his 129a): on a kit, p.adsr is now the SOUND's own envelope
  // (per-kind published default, exact per-kind overrides, kit-wide dials as
  // a scale) and p.anchor.decay is that sound's published decay — so the
  // span a layer declares is honoured relative to its own kind's primary,
  // and an undeclared span is 1: the layer rings at exactly the envelope the
  // dial names. The old kit-wide anchor left secondaries up to 16% off.
  return adsrEnv(param, t0, base, p.adsr, span);
}

/**
 * What every voice sounds like today, in the schema's terms.
 *
 * Sources publish both a numeric shape1/shape2 (the morph dial, v5) and the
 * legacy osc1/osc2 strings they correspond to, per the contract's
 * compatibility note; the numbers are authoritative, the strings are for
 * readers that predate the dial.
 *
 * Cutoffs are the voice's own base cutoff evaluated at its fallback pitch and
 * velocity 0.7, so applying a voice's defaults reproduces it at that pitch;
 * ADSR times are its shape for a note of typical length. `envAmount` is 1 for a
 * voice whose filter moves and 0 for one whose filter sits still, and a voice
 * with no filter of its own publishes a wide-open lowpass — the nearest the
 * schema comes to saying "none". Sends are per-voice taste: pads and textures
 * sit back in the room, bass stays dry, arps and percussion in between.
 */
const DEFAULTS = {
  pad: {
    warm: {
      source: {
        osc1: 'sawtooth', osc2: 'triangle', shape1: 2, shape2: 1, mix: 0.52, detune: 8, octave: 0,
        fold: 0,
      },
      filter: { type: 'lowpass', cutoff: 440, q: 0.7, envAmount: 1 },
      adsr: { attack: 2.4, decay: 0.01, sustain: 1, release: 4.25 },
      sends: { reverb: 0.6, delay: 0.25 },
    },
    glass: {
      source: { osc1: 'sine', osc2: null, shape1: 0, shape2: null, mix: 0, detune: 4, octave: 0 },
      filter: { type: 'highpass', cutoff: 180, q: 0.5, envAmount: 0 },
      adsr: { attack: 2.1, decay: 0.01, sustain: 1, release: 5 },
      sends: { reverb: 0.7, delay: 0.35 },
      // v0.0.176: five drawbars over glass's own stretched partial table.
      additive: { p1: 1, p2: 1, p3: 1, p4: 1, p5: 1, stretch: 0 },
    },
    strings: {
      source: {
        osc1: 'sawtooth', osc2: 'sawtooth', shape1: 2, shape2: 2, mix: 0.4, detune: 14, octave: 0,
        fold: 0,
      },
      filter: { type: 'lowpass', cutoff: 1080, q: 0.8, envAmount: 0 },
      adsr: { attack: 1.8, decay: 0.01, sustain: 1, release: 3.75 },
      sends: { reverb: 0.6, delay: 0.2 },
    },
    choir: {
      source: {
        // v0.0.158 (his 135): 14, not 9 — the dial is now the EXACT gap
        // between osc 1 and osc 2 in cents, and this voice's authored gap is
        // 14 (osc 1 at -9, osc 2 at +5). The layer spreads were rescaled in
        // the same commit, so the sound at these defaults is bit-identical.
        osc1: 'sawtooth', osc2: 'sawtooth', shape1: 2, shape2: 2, mix: 0.5, detune: 14, octave: 0,
        fold: 0,
      },
      filter: { type: 'lowpass', cutoff: 1800, q: 0.5, envAmount: 1 },
      adsr: { attack: 2.1, decay: 0.01, sustain: 1, release: 4.25 },
      sends: { reverb: 0.7, delay: 0.25 },
    },
    // v27 signature voice: the wide detuned saw stack an eighties record opens
    // on. Faster than the other pads on purpose — a chord that takes three
    // seconds to arrive cannot be the thing the listener names.
    polysaw: {
      source: {
        osc1: 'sawtooth', osc2: 'sawtooth', shape1: 2, shape2: 2, mix: 0.44, detune: 9, octave: 0,
        fold: 0,
      },
      filter: { type: 'lowpass', cutoff: 1620, q: 0.9, envAmount: 1 },
      adsr: { attack: 1.2, decay: 0.01, sustain: 1, release: 3.6 },
      sends: { reverb: 0.5, delay: 0.3 },
    },
  },
  bass: {
    sub: {
      source: {
        osc1: 'sine', osc2: 'sine', shape1: 0, shape2: 0, mix: 0.118, detune: 0, octave: 0,
        fold: 0,
      },
      filter: { type: 'lowpass', cutoff: 228, q: 0.6, envAmount: 0 },
      adsr: { attack: 0.12, decay: 0.01, sustain: 1, release: 0.75 },
      sends: { reverb: 0.08, delay: 0 },
    },
    round: {
      source: {
        osc1: 'triangle', osc2: 'sine', shape1: 1, shape2: 0, mix: 0.333, detune: 0, octave: 0,
        fold: 0,
      },
      filter: { type: 'lowpass', cutoff: 585, q: 1.4, envAmount: 1 },
      adsr: { attack: 0.05, decay: 0.01, sustain: 1, release: 0.55 },
      sends: { reverb: 0.12, delay: 0.05 },
    },
    breath: {
      source: {
        osc1: 'sine', osc2: null, shape1: 0, shape2: null, mix: 0, detune: 0, octave: 0, fold: 0,
      },
      filter: { type: 'lowpass', cutoff: 12000, q: 0.7, envAmount: 0 },
      adsr: { attack: 0.18, decay: 0.01, sustain: 1, release: 0.9 },
      sends: { reverb: 0.18, delay: 0.05 },
    },
    // v27. Four bass voices with a NAME rather than a shade: a fingered funk
    // line, a big detuned analogue one, a resonant squelch and a plucked
    // acoustic. The short releases are the point — the existing three all hold
    // through their whole note, which is why every genre's bass smears.
    fingered: {
      source: {
        osc1: 'sawtooth', osc2: 'triangle', shape1: 2, shape2: 1, mix: 0.471, detune: 0, octave: 0,
        fold: 0,
      },
      filter: { type: 'lowpass', cutoff: 455, q: 2.2, envAmount: 1 },
      adsr: { attack: 0.008, decay: 0.01, sustain: 1, release: 0.14 },
      sends: { reverb: 0.08, delay: 0.04 },
    },
    sawbass: {
      source: {
        osc1: 'sawtooth', osc2: 'sawtooth', shape1: 2, shape2: 2, mix: 0.32, detune: 7, octave: 0,
        fold: 0,
      },
      filter: { type: 'lowpass', cutoff: 390, q: 1.8, envAmount: 1 },
      adsr: { attack: 0.012, decay: 0.01, sustain: 1, release: 0.4 },
      sends: { reverb: 0.1, delay: 0.08 },
    },
    acid: {
      source: {
        osc1: 'sawtooth', osc2: null, shape1: 2, shape2: null, mix: 0, detune: 0, octave: 0,
        fold: 0,
      },
      filter: { type: 'lowpass', cutoff: 455, q: 9, envAmount: 1 },
      adsr: { attack: 0.006, decay: 0.01, sustain: 1, release: 0.12 },
      sends: { reverb: 0.05, delay: 0.06 },
      squelch: { decay: 0.22, accent: 0, steep: 0 },
    },
    upright: {
      source: {
        osc1: 'sine', osc2: 'triangle', shape1: 0, shape2: 1, mix: 0.272, detune: 0, octave: 0,
        fold: 0,
      },
      filter: { type: 'lowpass', cutoff: 208, q: 0.8, envAmount: 1 },
      adsr: { attack: 0.012, decay: 0.9, sustain: 0, release: 0.05 },
      sends: { reverb: 0.12, delay: 0.03 },
    },
    // The double bass, plucked (modal-models.js): measured from recordings.
    // Damping 0.4 and Brightness 0.5 are the instrument as it was. Opt-in, like
    // the plucked string.
    double: {
      source: { osc1: 'sine', osc2: null, shape1: 0, shape2: null, mix: 0, detune: 0, octave: 0 },
      filter: { type: 'lowpass', cutoff: 12000, q: 0.7, envAmount: 0 },
      adsr: { attack: 0.003, decay: 0.01, sustain: 1, release: 0.1 },
      sends: { reverb: 0.4, delay: 0 },
      pluck: { damping: 0.4, brightness: 0.5, position: 0.194, finger: 0.3 },
    },
    // A band-limited pulse on an AudioWorklet oscillator, with its Width on a
    // dial (docs/synthesis-programme.md § 2). Opt-in: no genre or preset
    // names it, and the voice wander never lands on it (see `optIn` on its
    // VOICES entry). The width defaults off-square, where a pulse has the
    // even harmonics a square lacks — the reason to reach for one. The
    // cutoff is the saw bass's law, f × 6 at its 65 Hz fallback pitch.
    pulse: {
      source: { osc1: 'square', osc2: null, shape1: 3, shape2: null, mix: 0, detune: 0, octave: 0 },
      filter: { type: 'lowpass', cutoff: 390, q: 1.6, envAmount: 1 },
      adsr: { attack: 0.008, decay: 0.01, sustain: 1, release: 0.3 },
      sends: { reverb: 0.08, delay: 0.05 },
      pulse: { width: 0.3 },
    },
  },
  melody: {
    pluck: {
      source: {
        osc1: 'sawtooth', osc2: 'sawtooth', shape1: 2, shape2: 2, mix: 0.267, detune: 6, octave: 0,
        fold: 0,
      },
      filter: { type: 'lowpass', cutoff: 3520, q: 4, envAmount: 1 },
      adsr: { attack: 0.006, decay: 1.1, sustain: 0, release: 0.05 },
      sends: { reverb: 0.4, delay: 0.35 },
    },
    bell: {
      source: { osc1: 'sine', osc2: null, shape1: 0, shape2: null, mix: 0, detune: 6, octave: 0 },
      filter: { type: 'highpass', cutoff: 140, q: 0.6, envAmount: 0 },
      adsr: { attack: 0.005, decay: 2.4, sustain: 0, release: 0.05 },
      sends: { reverb: 0.55, delay: 0.4 },
      // v0.0.175: the literals bell's fm() call always used, now dials.
      fm: { ratio: 3.47, depth: 1, bite: 0.8 },
    },
    flute: {
      source: { osc1: 'sine', osc2: null, shape1: 0, shape2: null, mix: 0, detune: 0, octave: 0 },
      filter: { type: 'lowpass', cutoff: 12000, q: 0.7, envAmount: 0 },
      adsr: { attack: 0.09, decay: 0.01, sustain: 1, release: 0.32 },
      sends: { reverb: 0.45, delay: 0.25 },
    },
    keys: {
      source: { osc1: 'sine', osc2: null, shape1: 0, shape2: null, mix: 0, detune: 0, octave: 0 },
      filter: { type: 'lowpass', cutoff: 4280, q: 0.7, envAmount: 0 },
      adsr: { attack: 0.004, decay: 1.7, sustain: 0, release: 0.05 },
      sends: { reverb: 0.35, delay: 0.3 },
      fm: { ratio: 1, depth: 1, bite: 0.3 },
    },
    // v19 call synthesis. The melody reading is a small bright bird: a rising
    // fifth, three calls to the bar, formants up where a whistle lives.
    call: {
      source: {
        osc1: 'sine', osc2: null, shape1: 0, shape2: null, mix: 0, detune: 0, octave: 0,
        glide: 7, glideCurve: 0.55, formant1: 1900, formant2: 3400, cadence: 3, irregular: 0.25,
      },
      filter: { type: 'lowpass', cutoff: 12000, q: 0.7, envAmount: 0 },
      adsr: { attack: 0.006, decay: 0.05, sustain: 1, release: 0.4 },
      sends: { reverb: 0.5, delay: 0.3 },
    },
    // v27. Four instruments an ear can name in one bar: a barking tine piano,
    // a nylon-string guitar, a worn tape-transport keyboard and a drawbar
    // chord stab. `keys` stays what it always was — the polite tine — and
    // `tines` is the one with the bark on the attack.
    tines: {
      source: { osc1: 'sine', osc2: null, shape1: 0, shape2: null, mix: 0, detune: 0, octave: 0 },
      filter: { type: 'lowpass', cutoff: 4060, q: 0.8, envAmount: 0 },
      adsr: { attack: 0.005, decay: 1.55, sustain: 0, release: 0.05 },
      sends: { reverb: 0.3, delay: 0.25 },
      fm: { ratio: 1, depth: 1, bite: 0.12 },
    },
    nylon: {
      source: {
        // v0.0.158 (his 135): -5, not 5 — the dial reads the exact osc 1 to
        // osc 2 gap now, and nylon's second string sits 5 cents FLAT.
        osc1: 'triangle', osc2: 'sawtooth', shape1: 1, shape2: 2, mix: 0.306, detune: -5, octave: 0,
        fold: 0,
      },
      filter: { type: 'lowpass', cutoff: 2200, q: 2.4, envAmount: 1 },
      adsr: { attack: 0.005, decay: 1, sustain: 0, release: 0.05 },
      sends: { reverb: 0.35, delay: 0.2 },
    },
    tape: {
      source: {
        // v0.0.158 (his 135): 9, not 6 — the authored gap is 9 cents (osc 1
        // at -4, osc 2 at +5); the dial now says so exactly.
        osc1: 'triangle', osc2: 'sawtooth', shape1: 1, shape2: 2, mix: 0.375, detune: 9, octave: 0,
        fold: 0,
      },
      filter: { type: 'lowpass', cutoff: 1800, q: 0.8, envAmount: 0 },
      adsr: { attack: 0.006, decay: 1.4, sustain: 0, release: 0.05 },
      sends: { reverb: 0.35, delay: 0.3 },
    },
    stab: {
      source: { osc1: 'sine', osc2: null, shape1: 0, shape2: null, mix: 0, detune: 0, octave: 0 },
      filter: { type: 'lowpass', cutoff: 2640, q: 0.7, envAmount: 0 },
      adsr: { attack: 0.006, decay: 0.01, sustain: 1, release: 0.09 },
      sends: { reverb: 0.28, delay: 0.2 },
      // v0.0.176: six drawbars, the tonewheel registration as shipped.
      additive: { p1: 1, p2: 1, p3: 1, p4: 1, p5: 1, p6: 1, stretch: 0 },
    },
    // A sawtooth by its first six partials.
    additive: {
      source: { osc1: 'sine', osc2: null, shape1: 0, shape2: null, mix: 0, detune: 0, octave: 0 },
      filter: { type: 'lowpass', cutoff: 12000, q: 0.7, envAmount: 0 },
      adsr: { attack: 0.01, decay: 0.3, sustain: 0.8, release: 0.3 },
      sends: { reverb: 0.2, delay: 0 },
      additive: { p1: 1, p2: 1, p3: 1, p4: 1, p5: 1, p6: 1, stretch: 0 },
    },
    // The plucked string (Karplus–Strong on an AudioWorklet). Opt-in: no
    // genre or preset names it, and the voice wander never lands on it (see
    // `optIn` on its VOICES entry). The filter is the patch filter after the
    // string, published wide open — the string's own tone is the Pluck
    // section's Brightness, inside the loop, where a filter cannot reach.
    string: {
      source: { osc1: 'sine', osc2: null, shape1: 0, shape2: null, mix: 0, detune: 0, octave: 0 },
      filter: { type: 'lowpass', cutoff: 12000, q: 0.7, envAmount: 0 },
      adsr: { attack: 0.003, decay: 0.01, sustain: 1, release: 0.4 },
      sends: { reverb: 0.35, delay: 0.25 },
      pluck: { damping: 0.4, brightness: 0.5, position: 0.18 },
    },
    // A hard-synced pair on an AudioWorklet oscillator: a saw (or pulse)
    // slave reset by a master at the note, its own pitch Sync ratio × the
    // note. Opt-in, like the string. The ratio defaults between harmonics,
    // where sync's vocal, tearing peak is; the lowpass after it sits open.
    sync: {
      source: { osc1: 'sawtooth', osc2: null, shape1: 2, shape2: null, mix: 0, detune: 0, octave: 0 },
      filter: { type: 'lowpass', cutoff: 6000, q: 0.7, envAmount: 0 },
      adsr: { attack: 0.006, decay: 0.3, sustain: 0.7, release: 0.3 },
      sends: { reverb: 0.3, delay: 0.25 },
      pulse: { ratio: 2.5, slave: 'saw', width: 0.5 },
    },
  },
  texture: {
    sparkle: {
      source: { osc1: 'sine', osc2: null, shape1: 0, shape2: null, mix: 0, detune: 0, octave: 0 },
      filter: { type: 'highpass', cutoff: 500, q: 0.6, envAmount: 0 },
      adsr: { attack: 0.02, decay: 1.5, sustain: 0, release: 0.05 },
      sends: { reverb: 0.8, delay: 0.5 },
      fm: { ratio: 7.1, depth: 1, bite: 0.3 },
    },
    grains: {
      source: { osc1: 'sine', osc2: null, shape1: 0, shape2: null, mix: 0, detune: 0, octave: 0 },
      filter: { type: 'lowpass', cutoff: 12000, q: 0.7, envAmount: 0 },
      adsr: { attack: 0.01, decay: 0.01, sustain: 1, release: 0.2 },
      sends: { reverb: 0.75, delay: 0.4 },
    },
    chimes: {
      source: { osc1: 'sine', osc2: null, shape1: 0, shape2: null, mix: 0, detune: 3, octave: 0 },
      filter: { type: 'highpass', cutoff: 250, q: 0.5, envAmount: 0 },
      adsr: { attack: 0.008, decay: 6.3, sustain: 0, release: 0.05 },
      sends: { reverb: 0.8, delay: 0.45 },
      // v0.0.177: a tube's overtones, struck as shipped.
      modal: { material: 'metal', hardness: 1, damping: 1 },
    },
    wash: {
      source: { osc1: 'sine', osc2: null, shape1: 0, shape2: null, mix: 0, detune: 0, octave: 0 },
      filter: { type: 'bandpass', cutoff: 320, q: 1.2, envAmount: 1 },
      adsr: { attack: 2.4, decay: 0.01, sustain: 1, release: 3.25 },
      sends: { reverb: 0.85, delay: 0.3 },
    },
    // v19. The two sculpting voices open on the quietest useful corner of the
    // surface — a wide, slightly dark bed that drifts, and a slow cloud — so
    // that switching a texture track to either changes the timbre without
    // changing the balance. `swell: 0` is deliberate: the crescendo shaper is
    // a stretch of the attack the patch asks for, and at rest it must leave
    // that attack exactly where the ADSR put it.
    colour: {
      source: {
        osc1: 'sine', osc2: null, shape1: 0, shape2: null, mix: 0, detune: 0, octave: 0,
        tilt: -0.35, bandCentre: 480, bandWidth: 2.2, sweepRate: 0.05, sweepDepth: 0.12,
        gust: 0.2, gustRate: 0.07, burst: 0.06, burstSharp: 0.5, swell: 0,
      },
      filter: { type: 'lowpass', cutoff: 12000, q: 0.7, envAmount: 0 },
      adsr: { attack: 2.6, decay: 0.01, sustain: 1, release: 3.5 },
      sends: { reverb: 0.8, delay: 0.25 },
    },
    cloud: {
      source: {
        osc1: 'sine', osc2: null, shape1: 0, shape2: null, mix: 0, detune: 0, octave: 0,
        tilt: 0.1, bandCentre: 1200, bandWidth: 1.4, sweepRate: 0.08, sweepDepth: 0.2,
        gust: 0.25, gustRate: 0.09, burst: 0.45, burstSharp: 0.55, swell: 0,
      },
      filter: { type: 'lowpass', cutoff: 12000, q: 0.7, envAmount: 0 },
      adsr: { attack: 1.2, decay: 0.01, sustain: 1, release: 2.4 },
      sends: { reverb: 0.75, delay: 0.4 },
    },
    // The texture reading of the same call primitive: slower and sitting
    // lower than melody's quick bright bird — but still RISING, and up where
    // a whistle lives. It used to be "slow, low and falling" (glide −9
    // through formants at 620/1400 Hz), and a low resonance falling and dying
    // every 1⅓ seconds is acoustically a saw stroke, which is exactly what
    // the owner kept reporting (2026-07-29, item 85: sawing with Texture set
    // to Call). His ruling: call is a bird. Birds rise.
    call: {
      source: {
        osc1: 'sine', osc2: null, shape1: 0, shape2: null, mix: 0, detune: 0, octave: 0,
        glide: 6, glideCurve: 0.4, formant1: 1300, formant2: 2600, cadence: 1.5, irregular: 0.35,
      },
      filter: { type: 'lowpass', cutoff: 12000, q: 0.7, envAmount: 0 },
      adsr: { attack: 0.008, decay: 0.05, sustain: 1, release: 1.4 },
      sends: { reverb: 0.85, delay: 0.35 },
    },
  },
  arp: {
    softPluck: {
      source: {
        osc1: 'triangle', osc2: 'sine', shape1: 1, shape2: 0, mix: 0.167, detune: 0, octave: 0,
        fold: 0,
      },
      filter: { type: 'lowpass', cutoff: 2640, q: 1.6, envAmount: 1 },
      adsr: { attack: 0.006, decay: 0.47, sustain: 0, release: 0.05 },
      sends: { reverb: 0.35, delay: 0.4 },
    },
    crystal: {
      source: { osc1: 'sine', osc2: null, shape1: 0, shape2: null, mix: 0, detune: 0, octave: 0 },
      filter: { type: 'highpass', cutoff: 350, q: 0.7, envAmount: 0 },
      adsr: { attack: 0.003, decay: 0.525, sustain: 0, release: 0.05 },
      sends: { reverb: 0.45, delay: 0.5 },
      fm: { ratio: 2.01, depth: 1, bite: 0.09 },
    },
    marimba: {
      source: { osc1: 'sine', osc2: null, shape1: 0, shape2: null, mix: 0, detune: 0, octave: 0 },
      filter: { type: 'lowpass', cutoff: 3184, q: 0.8, envAmount: 0 },
      adsr: { attack: 0.003, decay: 0.53, sustain: 0, release: 0.05 },
      sends: { reverb: 0.3, delay: 0.35 },
      // v0.0.177: a rosewood bar's overtones, struck as shipped.
      modal: { material: 'wood', hardness: 1, damping: 1 },
    },
    // v27: the damped comping pluck a funk guitarist or a keyboard player
    // chops sixteenths on. Shorter and more resonant than any arp before it.
    muted: {
      source: {
        osc1: 'sawtooth', osc2: 'square', shape1: 2, shape2: 3, mix: 0.286, detune: 0, octave: 0,
        fold: 0,
      },
      filter: { type: 'lowpass', cutoff: 3080, q: 5, envAmount: 1 },
      adsr: { attack: 0.004, decay: 0.225, sustain: 0, release: 0.05 },
      sends: { reverb: 0.25, delay: 0.3 },
    },
    // The arp's plucked string: the melody's model, damped harder and let go
    // sooner so a sixteenth still articulates. Opt-in: no
    // genre or preset names it, and the voice wander never lands on it (see
    // `optIn` on its VOICES entry). The filter is the patch filter after the
    // string, published wide open — the string's own tone is the Pluck
    // section's Brightness, inside the loop, where a filter cannot reach.
    string: {
      source: { osc1: 'sine', osc2: null, shape1: 0, shape2: null, mix: 0, detune: 0, octave: 0 },
      filter: { type: 'lowpass', cutoff: 12000, q: 0.7, envAmount: 0 },
      adsr: { attack: 0.003, decay: 0.01, sustain: 1, release: 0.25 },
      sends: { reverb: 0.3, delay: 0.3 },
      pluck: { damping: 0.6, brightness: 0.55, position: 0.18 },
    },
  },
  // v18: a kit is tuned in semitones, not by the octave switch, and its noise
  // component has a level of its own. `pitch: 0` is the kit as it was built;
  // `noise: 1` is every noise layer at the level the voice was balanced at —
  // soft's brush and hat, hand's finger noise and slap, tick's clicks — so an
  // unedited kit sounds exactly as it did, and the dial only ever takes noise
  // away. Turned right down, a kind whose whole sound IS noise (soft's hat,
  // tick's mid and high) falls silent; that is the honest answer for a hat.
  percussion: {
    soft: {
      source: {
        osc1: 'sine', osc2: null, shape1: 0, shape2: null, mix: 0, detune: 0, pitch: 0, noise: 1, noiseType: 'white',
      },
      filter: { type: 'lowpass', cutoff: 1390, q: 0.8, envAmount: 0 },
      adsr: { attack: 0.006, decay: 0.3, sustain: 0, release: 0.05 },
      sends: { reverb: 0.2, delay: 0.1 },
      // v0.0.159 (his 129a): each sound's OWN authored envelope — the values
      // its primary layer is written with in percSoft() — published so the
      // kit editor's per-sound tabs open on the truth and the engine can hold
      // each sound to its own length. The kit-wide adsr above stays as the
      // SCALE anchor. voices-smoke measures both laws off the rendered graph.
      perKind: {
        low: { adsr: { attack: 0.008, decay: 0.36, sustain: 0, release: 0.05 } },
        mid: { adsr: { attack: 0.006, decay: 0.3, sustain: 0, release: 0.05 } },
        high: { adsr: { attack: 0.004, decay: 0.075, sustain: 0, release: 0.05 } },
      },
    },
    hand: {
      source: {
        osc1: 'sine', osc2: null, shape1: 0, shape2: null, mix: 0, detune: 0, pitch: 0, noise: 1, noiseType: 'white',
      },
      filter: { type: 'lowpass', cutoff: 12000, q: 0.7, envAmount: 0 },
      adsr: { attack: 0.004, decay: 0.15, sustain: 0, release: 0.05 },
      sends: { reverb: 0.25, delay: 0.12 },
      perKind: {
        low: { adsr: { attack: 0.005, decay: 0.45, sustain: 0, release: 0.05 } },
        mid: { adsr: { attack: 0.004, decay: 0.15, sustain: 0, release: 0.05 } },
        high: { adsr: { attack: 0.0015, decay: 0.05, sustain: 0, release: 0.05 } },
      },
    },
    tick: {
      source: {
        osc1: 'sine', osc2: null, shape1: 0, shape2: null, mix: 0, detune: 0, pitch: 0, noise: 1, noiseType: 'white',
      },
      filter: { type: 'lowpass', cutoff: 12000, q: 0.7, envAmount: 0 },
      adsr: { attack: 0.0015, decay: 0.035, sustain: 0, release: 0.05 },
      sends: { reverb: 0.3, delay: 0.2 },
      perKind: {
        low: { adsr: { attack: 0.003, decay: 0.05, sustain: 0, release: 0.05 } },
        mid: { adsr: { attack: 0.0015, decay: 0.035, sustain: 0, release: 0.05 } },
        high: { adsr: { attack: 0.001, decay: 0.022, sustain: 0, release: 0.05 } },
      },
    },
    // v27: the worn kit — a thumpy short kick, a snare that is a puff of
    // filtered noise rather than a crack, and hats kept dark and low.
    dust: {
      source: {
        osc1: 'sine', osc2: null, shape1: 0, shape2: null, mix: 0, detune: 0, pitch: 0, noise: 1, noiseType: 'white',
      },
      filter: { type: 'lowpass', cutoff: 4040, q: 0.7, envAmount: 0 },
      adsr: { attack: 0.008, decay: 0.34, sustain: 0, release: 0.05 },
      sends: { reverb: 0.18, delay: 0.08 },
      perKind: {
        low: { adsr: { attack: 0.008, decay: 0.28, sustain: 0, release: 0.05 } },
        mid: { adsr: { attack: 0.004, decay: 0.13, sustain: 0, release: 0.05 } },
        high: { adsr: { attack: 0.002, decay: 0.028, sustain: 0, release: 0.05 } },
      },
    },
    // A drum machine's kick, clap and hat, shut or open.
    machine: {
      source: {
        osc1: 'sine', osc2: null, shape1: 0, shape2: null, mix: 0, detune: 0, pitch: 0, noise: 1, noiseType: 'white',
      },
      filter: { type: 'lowpass', cutoff: 12000, q: 0.7, envAmount: 0 },
      adsr: { attack: 0.001, decay: 0.16, sustain: 0, release: 0.05 },
      sends: { reverb: 0.1, delay: 0 },
      perKind: {
        low: { adsr: { attack: 0.002, decay: 0.34, sustain: 0, release: 0.05 } },
        mid: { adsr: { attack: 0.001, decay: 0.16, sustain: 0, release: 0.05 } },
        high: { adsr: { attack: 0.001, decay: 0.045, sustain: 0, release: 0.05 } },
      },
    },
    // A kick, a snare and a closed hi-hat (modal-models.js). Each sound's Decay
    // scales the ring its model has.
    acoustic: {
      source: {
        osc1: 'sine', osc2: null, shape1: 0, shape2: null, mix: 0, detune: 0, pitch: 0, noise: 1, noiseType: 'white',
      },
      filter: { type: 'lowpass', cutoff: 12000, q: 0.7, envAmount: 0 },
      adsr: { attack: 0.002, decay: 0.3, sustain: 0, release: 0.05 },
      sends: { reverb: 0.14, delay: 0 },
      strike: { vary: 0.6, bury: 0.4, buzz: 0.12 },
      perKind: {
        low: { adsr: { attack: 0.002, decay: 0.3, sustain: 0, release: 0.05 } },
        mid: { adsr: { attack: 0.001, decay: 0.2, sustain: 0, release: 0.05 } },
        high: { adsr: { attack: 0.001, decay: 0.08, sustain: 0, release: 0.05 } },
      },
    },
  },
};

/** The published defaults are reference data; nobody gets to edit them in place. */
for (const track of Object.values(DEFAULTS)) {
  for (const patch of Object.values(track)) {
    for (const [key, group] of Object.entries(patch)) {
      // perKind nests a sparse patch per sound (v0.0.159) — freeze those too.
      if (key === 'perKind') {
        for (const per of Object.values(group)) {
          for (const section of Object.values(per)) Object.freeze(section);
          Object.freeze(per);
        }
      }
      Object.freeze(group);
    }
    Object.freeze(patch);
  }
  Object.freeze(track);
}
Object.freeze(DEFAULTS);

/**
 * Which of a voice's defaults the voice editor should actually show, derived
 * from what each play() above genuinely reads off its patch — not aspiration,
 * the truth of the code. Each field is `true` (every field in that section's
 * schema applies), `false` (none does), or the subset that does.
 *
 * `source` is true only for voices built on layersFor() with both an 'a' and
 * a 'b' group (shape1/shape2/mix all have two oscillators to move between);
 * `detune` needs at least one layer with a nonzero `spread`, or a direct read
 * of `p.source.detune` outside layersFor (glass's partial jitter, bell's
 * beating partial, chimes' tube scatter); `octave` is honoured by every voice
 * that plays notes, via `shifted()` on its base frequency, and the kits honour
 * `pitch` in its place through membrane()'s own bend, so a tuning control is
 * never absent. `shape1` alone (no shape2/mix/detune) shows up where
 * a voice reads `p.source.shape1` straight — wash's quiet anchor tone,
 * percussion's membrane skin — without ever having a second oscillator to
 * blend against.
 *
 * `fold` (v20) is published, and therefore declared, by exactly the voices
 * whose oscillator layers sum at a point a folder can sit on and where that
 * sum IS the voice: every `source: true` stack, plus the two single-tone
 * voices built the same way (bass.breath and v27's bass.acid). It is deliberately absent everywhere else, and the absences are
 * the honest ones — an FM pair (bell, crystal, flute, keys) has a carrier a
 * folder would fight with rather than shape, glass and chimes and marimba are
 * additive/modal partials with no summing bus of their own, the noise voices
 * have no oscillator worth folding (wash's anchor is 0.14 of a bed: the same
 * marginal path shape1 already carries), and a kit's membrane is a bending
 * skin, not a stack.
 *
 * `filter` is true only for the six voices whose own cutoff or formants move
 * over the note (`envAmount` scales that movement: 1 in their defaults);
 * every other voice still takes the patch's type/cutoff/q — through
 * mainFilter() or insertFilter() — it just has nothing for envAmount to bend.
 *
 * `adsr` and `sends` are true for all 21: every voice's own output envelope
 * runs through sustainEnv()/struckEnv(), which is adsrEnv() under any patch,
 * and sends are the engine's to apply outside play() entirely, so no voice
 * can decline them.
 */
/**
 * The two v19 families, written once because more than one voice declares each
 * of them. Every field here is read by the play() that names it: the sculpting
 * list drives the bed's colour, band, weather and grains; the call list drives
 * the chirp's sweep, its two formants and its phrasing. `shape1` is on the call
 * list alone — a chirp has an oscillator to re-type, a noise bed does not.
 */
const SCULPT_CONTROLS = [
  'octave', 'tilt', 'bandCentre', 'bandWidth', 'sweepRate', 'sweepDepth',
  'gust', 'gustRate', 'burst', 'burstSharp', 'swell',
];
const CALL_CONTROLS = [
  'shape1', 'octave', 'glide', 'glideCurve', 'formant1', 'formant2', 'cadence', 'irregular',
];

const CONTROLS = {
  pad: {
    warm: { source: true, filter: true, adsr: true, sends: true },
    glass: { source: ['detune', 'octave'], additive: ['p1', 'p2', 'p3', 'p4', 'p5', 'stretch'], filter: ['type', 'cutoff', 'q'], adsr: true, sends: true },
    strings: { source: true, filter: ['type', 'cutoff', 'q'], adsr: true, sends: true },
    choir: { source: true, filter: true, adsr: true, sends: true },
    polysaw: { source: true, filter: true, adsr: true, sends: true },
  },
  bass: {
    sub: { source: true, filter: ['type', 'cutoff', 'q'], adsr: true, sends: true },
    round: { source: true, filter: true, adsr: true, sends: true },
    // Single sine layer at spread 0: shape1, fold and octave move it; mix/
    // detune/shape2 have no second oscillator or scatter to act on.
    breath: {
      source: ['shape1', 'octave', 'fold'], filter: ['type', 'cutoff', 'q'], adsr: true, sends: true,
    },
    fingered: { source: true, filter: true, adsr: true, sends: true },
    sawbass: { source: true, filter: true, adsr: true, sends: true },
    // One layer again, like breath: the squelch is the filter, not a blend.
    acid: {
      source: ['shape1', 'octave', 'fold'], squelch: true, filter: true, adsr: true, sends: true,
    },
    upright: { source: true, filter: true, adsr: true, sends: true },
    double: { source: ['octave'], pluck: true, filter: ['type', 'cutoff', 'q'], adsr: true, sends: true },
    // One worklet oscillator: no second oscillator to blend or detune, and no
    // morph (its shape is the pulse); octave is its source control.
    pulse: { source: ['octave'], pulse: true, filter: true, adsr: true, sends: true },
  },
  melody: {
    pluck: { source: true, filter: true, adsr: true, sends: true },
    bell: { source: ['detune', 'octave'], fm: true, filter: ['type', 'cutoff', 'q'], adsr: true, sends: true },
    flute: { source: ['octave'], filter: ['type', 'cutoff', 'q'], adsr: true, sends: true },
    keys: { source: ['octave'], fm: true, filter: ['type', 'cutoff', 'q'], adsr: true, sends: true },
    call: { source: CALL_CONTROLS, filter: ['type', 'cutoff', 'q'], adsr: true, sends: true },
    // An FM pair and an additive drawbar stack: octave is the only source
    // control either of them can honestly offer.
    tines: { source: ['octave'], fm: true, filter: ['type', 'cutoff', 'q'], adsr: true, sends: true },
    nylon: { source: true, filter: true, adsr: true, sends: true },
    tape: { source: true, filter: ['type', 'cutoff', 'q'], adsr: true, sends: true },
    stab: { source: ['octave'], additive: ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'stretch'], filter: ['type', 'cutoff', 'q'], adsr: true, sends: true },
    additive: { source: ['octave'], additive: ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'stretch'], filter: ['type', 'cutoff', 'q'], adsr: true, sends: true },
    // The string has no oscillator to re-type, blend or detune: octave is
    // its only source control, the Pluck section is its voice, and the patch
    // filter sits after the string (type, cutoff, Q — it does not move).
    string: { source: ['octave'], pluck: true, filter: ['type', 'cutoff', 'q'], adsr: true, sends: true },
    // The sync pair is one source; Ratio, Slave and Width are its section.
    // The filter sits still (envAmount 0 published), so its envelope dial is
    // left off rather than shown doing nothing.
    sync: { source: ['octave'], pulse: true, filter: ['type', 'cutoff', 'q'], adsr: true, sends: true },
  },
  texture: {
    sparkle: { source: ['octave'], fm: true, filter: ['type', 'cutoff', 'q'], adsr: true, sends: true },
    grains: { source: ['octave'], filter: ['type', 'cutoff', 'q'], adsr: true, sends: true },
    chimes: { source: ['detune', 'octave'], modal: true, filter: ['type', 'cutoff', 'q'], adsr: true, sends: true },
    // SPEC-CRITIC: shape1 only reaches the quiet 0.14-weight anchor tone
    // under the noise sweep — mechanically real, audibly marginal.
    wash: { source: ['shape1', 'octave'], filter: true, adsr: true, sends: true },
    // v19: no oscillator anywhere in either voice, so the morph dials, the mix
    // and the detune have nothing to act on — but every sculpting dial does,
    // and `octave` moves the whole spectral picture (band, tilt corner and
    // grain centres together) rather than a pitch.
    colour: { source: SCULPT_CONTROLS, filter: ['type', 'cutoff', 'q'], adsr: true, sends: true },
    cloud: { source: SCULPT_CONTROLS, filter: ['type', 'cutoff', 'q'], adsr: true, sends: true },
    call: { source: CALL_CONTROLS, filter: ['type', 'cutoff', 'q'], adsr: true, sends: true },
  },
  arp: {
    softPluck: { source: true, filter: true, adsr: true, sends: true },
    crystal: { source: ['octave'], fm: true, filter: ['type', 'cutoff', 'q'], adsr: true, sends: true },
    marimba: { source: ['octave'], modal: true, filter: ['type', 'cutoff', 'q'], adsr: true, sends: true },
    muted: { source: true, filter: true, adsr: true, sends: true },
    string: { source: ['octave'], pluck: true, filter: ['type', 'cutoff', 'q'], adsr: true, sends: true },
  },
  percussion: {
    // Its skins and cymbal are modes, not an oscillator: no shape to pick.
    acoustic: { source: ['pitch', 'noise', 'noiseType'], strike: true, filter: ['type', 'cutoff', 'q'], adsr: true, sends: true },
    // membrane() reads shape1+pitch for the pitched skin; noiseBurst() (hat/
    // click layers) has no oscillator, but since v18 it does read `noise` —
    // between them the two cover every layer a kit builds. Each is a per-kind
    // partial (a membrane is real for the kinds that strike one, noise for the
    // kinds that have a noise layer), declared at the voice level as the union.
    soft: {
      source: ['shape1', 'pitch', 'noise', 'noiseType'], filter: ['type', 'cutoff', 'q'], adsr: true, sends: true,
    },
    hand: {
      source: ['shape1', 'pitch', 'noise', 'noiseType'], filter: ['type', 'cutoff', 'q'], adsr: true, sends: true,
    },
    tick: {
      source: ['shape1', 'pitch', 'noise', 'noiseType'], filter: ['type', 'cutoff', 'q'], adsr: true, sends: true,
    },
    dust: {
      source: ['shape1', 'pitch', 'noise', 'noiseType'], filter: ['type', 'cutoff', 'q'], adsr: true, sends: true,
    },
    machine: {
      source: ['shape1', 'pitch', 'noise', 'noiseType'], filter: ['type', 'cutoff', 'q'], adsr: true, sends: true,
    },
  },
};

for (const track of Object.values(CONTROLS)) {
  for (const controls of Object.values(track)) {
    if (Array.isArray(controls.source)) Object.freeze(controls.source);
    if (Array.isArray(controls.filter)) Object.freeze(controls.filter);
    Object.freeze(controls);
  }
  Object.freeze(track);
}
Object.freeze(CONTROLS);

/**
 * The synthesis class each voice actually belongs to (v18), for the selector's
 * "custom [engine]" display and, since v0.0.172, the chip at the top of every
 * voice editor (docs/synthesis-programme.md § 2 rules on the classes). Six
 * classes, and the honest one wins even when a neighbour on the same track
 * reads differently:
 *
 *   subtractive  oscillators through a filter that shapes them
 *   fm           a carrier whose frequency a modulator drives
 *   additive     partials summed at their own levels — drawbars
 *   noise        noise is the source; anything pitched is a garnish on it
 *   physical     a model of a struck object: a bending skin, or a modal stack
 *                of an instrument's real overtone ratios
 *   hybrid       two of the above each carrying a real share of the sound
 *
 * The line for `hybrid` is a SUSTAINED second engine, not a transient: pluck's
 * string tick, chimes' mallet and marimba's woody click are one-shot garnish
 * and change nothing, while flute's breath band and bass.breath's air run the
 * length of the note with their own envelopes and do. Where a noise layer is
 * fed through the same filters as the oscillators it is not a second engine at
 * all — it is more source material for a subtractive one, which is why choir,
 * whose breath goes through its formants, stays subtractive.
 */
const ENGINE_TYPES = {
  pad: {
    // Four detuned saw/triangle layers under a lowpass that sweeps and breathes.
    warm: 'subtractive',
    // Additive: five stretched sine partials, 0.88 of the mix, fading in out of
    // step under their own tremolos — plus an FM carrier at 0.12 for the
    // shimmer. Neither is a garnish on the other, and neither is a filter
    // shaping a source, so the honest answer is hybrid rather than 'fm'.
    glass: 'hybrid',
    // Five-voice saw ensemble through a lowpass; the chorus taps are an effect
    // on the output, not a synthesis method.
    strings: 'subtractive',
    // Saw pair (plus breath into the same filters) through moving formants —
    // vowel filtering is subtractive synthesis by definition.
    choir: 'subtractive',
    // Six detuned saws through one opening lowpass and a two-tap chorus; the
    // chorus is an effect on the output, not a synthesis method.
    polysaw: 'subtractive',
  },
  bass: {
    // Every harmonic of the string with its own decay, as measured.
    double: 'physical',
    // Sine plus an octave partial through a lowpass; static, but a filter stack.
    sub: 'subtractive',
    // Triangle and sine under a resonant lowpass falling over the note.
    round: 'subtractive',
    // A clean sine and a band of pink air that swells beside it on its own
    // envelope for the whole note: two engines, and the voice is named for the
    // quieter one.
    breath: 'hybrid',
    // Saw and triangle under a resonant cutoff that snaps shut in 90 ms; the
    // finger noise is a 12 ms transient, which is garnish and not an engine.
    fingered: 'subtractive',
    // Two detuned saws over a sine sub-octave through a falling lowpass.
    sawbass: 'subtractive',
    // One saw through a lowpass at Q 9 whose envelope IS the sound.
    acid: 'subtractive',
    // Sine and triangle under a lowpass, struck rather than held; the thump is
    // a 30 ms burst, the same garnish line pluck's string tick sits on.
    upright: 'subtractive',
    // One band-limited pulse (a worklet oscillator) under a falling lowpass:
    // a new oscillator shape, the same subtractive voice.
    pulse: 'subtractive',
  },
  melody: {
    // Two saws under a resonant cutoff dropping a decade in a quarter second.
    pluck: 'subtractive',
    // Sine carrier, 3.47 modulator, decaying index — textbook two-operator FM.
    bell: 'fm',
    // Sine tone and its octave with a parallel breath band on its own envelope.
    flute: 'hybrid',
    // Sine carrier at ratio 1 with a velocity-scaled index: an FM tine.
    keys: 'fm',
    // Since v0.0.88 (his ruling deleted the breath) the call is ONE engine:
    // chirped oscillators through a formant pair — vowel filtering is
    // subtractive synthesis by definition (the choir's own comment's law).
    call: 'subtractive',
    // Sine carrier at ratio 1 with a high index that collapses in 120 ms —
    // the same two-operator pair as keys, driven hard enough to bark.
    tines: 'fm',
    // Triangle and saw under a resonant cutoff falling onto a body resonance.
    nylon: 'subtractive',
    // Two detuned layers under a fixed muffling lowpass, both wowing on their
    // own slow LFO: a filter shaping oscillators, wobble and all.
    tape: 'subtractive',
    // Six drawbar partials at the tonewheel ratios, struck by a key click —
    // an additive model of a real machine. Classed `physical` until v0.0.172,
    // beside the modal voices; the synthesis programme gave additive its own
    // class because drawbars are the one engine a listener can read at a
    // glance, and the editor chip would otherwise teach the wrong word.
    stab: 'additive',
    // Six sines at whole multiples of the note, and nothing else.
    additive: 'additive',
    // A Karplus–Strong string: a delay line one period long, fed a burst of
    // noise and read back through a lossy, darkening loop — a physical model
    // of a vibrating string. Where no AudioWorklet can run, the voice falls
    // back to a subtractive stack (see stringVoice); the class names the model
    // the voice IS, and the fallback is a stand-in for it, not its identity.
    string: 'physical',
    // A hard-synced oscillator pair through a lowpass: sync is an oscillator
    // technique, and what follows it is the subtractive filter and envelope.
    sync: 'subtractive',
  },
  texture: {
    // Two or three sine carriers, each with a ratio-7.1 modulator.
    sparkle: 'fm',
    // A cloud of bandpassed noise grains; not one oscillator in the voice.
    grains: 'noise',
    // The real overtone ratios of a struck tube (1 : 2.76 : 5.4 : 8.93), each
    // partial ringing for its own span — modal synthesis of a physical object.
    chimes: 'physical',
    // Two decorrelated pink layers through a sweeping band; the 0.14 anchor
    // sine only tells the wash which chord it is in.
    wash: 'noise',
    // A tilted pink bed through one moving band, with droplets over it. Not an
    // oscillator in the voice.
    colour: 'noise',
    // The same surface with the bed taken away and the grains left: still
    // nothing but filtered noise.
    cloud: 'noise',
    // The melody voice's own body, at the texture track's level — and the
    // same v0.0.88 ruling: subtractive, not hybrid.
    call: 'subtractive',
  },
  arp: {
    // Triangle and sine octave under a resonant lowpass that falls.
    softPluck: 'subtractive',
    // Sine carrier, 2.01 modulator: a glassy FM ping.
    crystal: 'fm',
    // A bar's own overtones (1 : 4 : 9.2) with per-partial decays, struck by a
    // mallet click — the same modal model as chimes.
    marimba: 'physical',
    // Saw and square under a cutoff at Q 5 that shuts in 60 ms.
    muted: 'subtractive',
    // The melody's Karplus–Strong string, damped for sixteenths.
    string: 'physical',
  },
  percussion: {
    // The modes of a real kick, snare and hat.
    acoustic: 'physical',
    // Membranes whose skins bend as they relax, with beater and brush noise
    // over them: two of its three kinds are a modelled drum.
    soft: 'physical',
    // Every kind strikes a membrane — the wide fast bend is the whole point of
    // the voice — with slap and finger noise layered on top.
    hand: 'physical',
    // The kit that is mostly not a drum: mid and high are filtered clicks with
    // no oscillator at all, and even low leads with a noise burst and only
    // adds a short pitched body under it.
    tick: 'noise',
    // Kick and snare are both a bending skin — the snare's is buried under a
    // puff of noise, but it is there and it is what gives the kit its weight.
    dust: 'physical',
    // A sine and filtered noise, and nothing that stands for a skin.
    machine: 'subtractive',
  },
};

for (const track of Object.values(ENGINE_TYPES)) Object.freeze(track);
Object.freeze(ENGINE_TYPES);

// ---------------------------------------------------------------------------
// 4a. Pads — long attacks, long releases, movement in the filter
// ---------------------------------------------------------------------------

/** Warm: a detuned saw/triangle stack under a slowly opening lowpass. */
function padWarm(ctx, destination, note, patch) {
  const rig = createRig(ctx, destination, note);
  const p = patchFor(DEFAULTS.pad.warm, patch);
  const t = timeOf(ctx, note);
  const f = shifted(p, freqOf(note, 220));
  const v = velOf(note);
  const dur = durOf(note, 6);

  const attack = p ? p.adsr.attack : clamp(dur * 0.4, 1.6, 3.2);
  const release = p ? p.adsr.release : between(3.5, 5);
  const hold = Math.max(0.3, dur - attack);

  const amp = rig.gain(SILENCE);
  const { node: lowpass, out: filtered } = mainFilter(rig, p, { type: 'lowpass', freq: f * 2, q: 0.7 });
  amp.connect(lowpass);
  filtered.connect(rig.out);

  const at = cutoffAt(p, f * 2);
  const open = clamp(f * (4 + 3 * v), 500, 4200);
  lowpass.frequency.setValueAtTime(at(Math.max(f * 1.5, 110)), t);
  // v0.0.236: the sweep ends no later than the release begins. It used to
  // end at attack x 1.3 whatever the note, so a note shorter than that (a
  // one-bar chord at 60-90 bpm) put the release target BEFORE the sweep's
  // end on the same param — an out-of-order timeline no engine draws as an
  // opening sweep (tests/automation-order-smoke.mjs). Every longer note is
  // scheduled exactly as before.
  const sweepEnd = Math.min(t + attack * 1.3, t + attack + hold);
  lowpass.frequency.exponentialRampToValueAtTime(at(open), sweepEnd);
  lowpass.frequency.setTargetAtTime(at(Math.max(open * 0.45, 220)), t + attack + hold, release * 0.5);
  // A held chord that never moves reads as synthetic; this is the slow breath.
  lfo(rig, lowpass.frequency, {
    t, rate: between(0.05, 0.11), depth: at(open) * 0.16 * envDepth(p),
  });

  const layers = layersFor(p, [
    { type: 'sawtooth', group: 'a', ratio: 1, weight: 0.26, cents: -7, spread: -0.875 },
    { type: 'sawtooth', group: 'a', ratio: 1, weight: 0.22, cents: 8, spread: 1 },
    { type: 'triangle', group: 'b', ratio: 1, weight: 0.3, cents: 2, spread: 0.25 },
    { type: 'triangle', group: 'b', ratio: 0.5, weight: 0.22, cents: -3, spread: -0.375 },
  ]);
  const stack = foldBus(rig, p, amp, stackPeak(layers));
  for (const layer of layers) {
    const osc = rig.osc(layer.type, f * layer.ratio, t, layer.cents);
    const gain = rig.gain(layer.gain);
    osc.connect(gain);
    gain.connect(stack);
  }

  const end = sustainEnv(amp.gain, t, { attack, hold, release, peak: level(PEAK.pad, v) }, p);
  return rig.finish(end + 0.05);
}

/** Glass: additive sine partials that fade in out of step, with FM shimmer. */
function padGlass(ctx, destination, note, patch) {
  const rig = createRig(ctx, destination, note);
  const p = patchFor(DEFAULTS.pad.glass, patch);
  const t = timeOf(ctx, note);
  const f = shifted(p, freqOf(note, 220));
  const v = velOf(note);
  const dur = durOf(note, 6);

  const attack = p ? p.adsr.attack : clamp(dur * 0.35, 1.5, 2.8);
  const release = p ? p.adsr.release : between(4, 6);
  const hold = Math.max(0.3, dur - attack);

  const amp = rig.gain(SILENCE);
  const { node: highpass, out: filtered } = mainFilter(rig, p, { type: 'highpass', freq: 180, q: 0.5 });
  amp.connect(highpass);
  filtered.connect(rig.out);

  // Slightly stretched partials: harmonic enough to be a chord tone, detuned
  // enough to ring like struck glass. The patch's detune is that scatter — the
  // stack is additive, so osc types and mix have nothing to bite on here.
  const jitter = Math.abs(p ? p.source.detune : 4);
  const partials = [[1, 0.4], [2, 0.2], [3.01, 0.14], [4.98, 0.09], [6.97, 0.05]];
  partials.forEach(([ratioOf, mixOf], i) => {
    // v0.0.176: the drawbars — this partial's level and its stretched ratio,
    // both the literal at the defaults.
    const { ratio, mix } = partialOf(p, i, ratioOf, mixOf);
    const start = t + i * 0.28;
    const osc = rig.osc('sine', f * ratio, start, between(-jitter, jitter));
    const gain = rig.gain(SILENCE);
    osc.connect(gain);
    gain.connect(amp);
    // Each partial arrives in its own time, so the pad assembles rather than
    // starts; the tremolo keeps the upper ones alive underneath. A drawbar at
    // zero still ramps to SILENCE, never to 0: an exponential ramp to zero is
    // an error, and a level that is not built cannot be turned back up.
    gain.gain.setValueAtTime(SILENCE, start);
    gain.gain.exponentialRampToValueAtTime(Math.max(mix, SILENCE), start + attack * 0.7);
    if (i > 0) lfo(rig, gain.gain, { t: start, rate: between(0.08, 0.22), depth: mix * 0.35 });
  });

  const carrier = rig.osc('sine', f, t);
  const carrierGain = rig.gain(0.12);
  carrier.connect(carrierGain);
  carrierGain.connect(amp);
  const shimmer = fm(rig, carrier, {
    t, freq: f, ratio: 3.5, index: f * (0.1 + 0.2 * v), decay: attack, floor: 0.5,
  });
  lfo(rig, shimmer.depth.gain, { t, rate: 0.07, depth: f * 0.08 });

  const end = sustainEnv(amp.gain, t, {
    attack, hold, release, peak: level(PEAK.pad * 1.05, v),
  }, p);
  return rig.finish(end + 0.05);
}

/** Strings: a five-voice sawtooth ensemble through a two-tap modulated chorus. */
function padStrings(ctx, destination, note, patch) {
  const rig = createRig(ctx, destination, note);
  const p = patchFor(DEFAULTS.pad.strings, patch);
  const t = timeOf(ctx, note);
  const f = shifted(p, freqOf(note, 220));
  const v = velOf(note);
  const dur = durOf(note, 6);

  const attack = p ? p.adsr.attack : clamp(dur * 0.3, 1.5, 2.6);
  const release = p ? p.adsr.release : between(3, 4.5);
  const hold = Math.max(0.3, dur - attack);

  const amp = rig.gain(SILENCE);
  const { node: lowpass, out: filtered } = mainFilter(rig, p, {
    type: 'lowpass', freq: clamp(f * 6 * brightness(v), 700, 5000), q: 0.8,
  });
  amp.connect(lowpass);

  const dry = rig.gain(0.6);
  filtered.connect(dry);
  dry.connect(rig.out);

  // Two short delays with independent slow modulation: the classic ensemble
  // effect, and the only width a mono oscillator stack can get.
  for (const [time, rate, mix] of [[0.0121, 0.61, 0.35], [0.0193, 0.43, 0.32]]) {
    const delay = rig.delay(time);
    const gain = rig.gain(mix);
    filtered.connect(delay);
    delay.connect(gain);
    gain.connect(rig.out);
    lfo(rig, delay.delayTime, { t, rate, depth: 0.0028 });
  }

  // The outer pair of the ensemble is the osc2 group: widening the mix pushes
  // the section outwards rather than adding a second instrument.
  const layers = layersFor(p, [
    { type: 'sawtooth', group: 'b', ratio: 1, weight: 0.2, cents: -14, spread: -1 },
    { type: 'sawtooth', group: 'a', ratio: 1, weight: 0.2, cents: -7, spread: -0.5 },
    { type: 'sawtooth', group: 'a', ratio: 1, weight: 0.2, cents: 0, spread: 0 },
    { type: 'sawtooth', group: 'a', ratio: 1, weight: 0.2, cents: 7, spread: 0.5 },
    { type: 'sawtooth', group: 'b', ratio: 1, weight: 0.2, cents: 14, spread: 1 },
  ]);
  const stack = foldBus(rig, p, amp, stackPeak(layers));
  for (const layer of layers) {
    const osc = rig.osc(layer.type, f * layer.ratio, t, layer.cents + between(-2, 2));
    const gain = rig.gain(layer.gain);
    osc.connect(gain);
    gain.connect(stack);
    // Individual drift keeps the unison from locking into a static beat.
    lfo(rig, osc.detune, { t, rate: between(0.09, 0.3), depth: between(1.5, 4) });
  }

  const end = sustainEnv(amp.gain, t, {
    attack, hold, release, peak: level(PEAK.pad * 0.9, v),
  }, p);
  return rig.finish(end + 0.05);
}

/** Choir: saw and breath through two bandpass formants that drift ooh → aah. */
function padChoir(ctx, destination, note, patch) {
  const rig = createRig(ctx, destination, note);
  const p = patchFor(DEFAULTS.pad.choir, patch);
  const t = timeOf(ctx, note);
  const f = shifted(p, freqOf(note, 220));
  const v = velOf(note);
  const dur = durOf(note, 6);

  const attack = p ? p.adsr.attack : clamp(dur * 0.35, 1.8, 3.5);
  const release = p ? p.adsr.release : between(3.5, 5);
  const hold = Math.max(0.3, dur - attack);

  const amp = rig.gain(SILENCE);
  const { node: tame, out: filtered } = mainFilter(rig, p, {
    type: 'lowpass', freq: clamp(f * 8, 1800, 4000), q: 0.5,
  });
  amp.connect(tame);
  filtered.connect(rig.out);

  const source = rig.gain(1);
  // /u/ on entry, opening towards /a/ as the note settles: the vowel change is
  // what makes filtered saw read as voices rather than as a filter sweep. The
  // vowel is this voice's filter movement, so envAmount is how far it travels.
  const formants = [[320, 730, 8, 1], [800, 1090, 9, 0.55]];
  for (const [from, to, q, mix] of formants) {
    const band = rig.filter('bandpass', from, q);
    const gain = rig.gain(mix);
    source.connect(band);
    band.connect(gain);
    gain.connect(amp);
    band.frequency.setValueAtTime(from, t);
    band.frequency.setTargetAtTime(from + (to - from) * envDepth(p), t + attack * 0.4, attack * 0.7);
    lfo(rig, band.frequency, { t, rate: between(0.11, 0.2), depth: from * 0.06 * envDepth(p) });
  }

  const layers = layersFor(p, [
    // v0.0.158 (his 135): spreads normalised so one cent of dial is one cent
    // of gap between the two oscillators (-9/14 and 5/14; the default detune
    // moved 9 -> 14 in the same commit, so cents at the defaults are exactly
    // the authored -9/+5 they always were).
    { type: 'sawtooth', group: 'a', ratio: 1, weight: 0.34, cents: -9, spread: -9 / 14 },
    { type: 'sawtooth', group: 'b', ratio: 1, weight: 0.34, cents: 5, spread: 5 / 14 },
  ]);
  // The fold sits on the voices, not on the breath: folding noise is grit, not
  // a timbre, and the formants have to see the vowel it makes either way.
  const stack = foldBus(rig, p, source, stackPeak(layers));
  for (const layer of layers) {
    const osc = rig.osc(layer.type, f * layer.ratio, t, layer.cents);
    const gain = rig.gain(layer.gain);
    osc.connect(gain);
    gain.connect(stack);
    // Vibrato arrives late, the way a held sung note does.
    const depth = lfo(rig, osc.detune, { t, rate: between(4.4, 5.2), depth: 1 });
    depth.gain.setValueAtTime(0, t);
    depth.gain.setTargetAtTime(between(5, 8), t + 1, 0.9);
  }

  const breath = rig.noise(t, { colour: 'pink' });
  const breathBand = rig.filter('bandpass', clamp(f * 4, 400, 3000), 1.2);
  const breathGain = rig.gain(0.1);
  breath.connect(breathBand);
  breathBand.connect(breathGain);
  breathGain.connect(source);

  const end = sustainEnv(amp.gain, t, {
    attack, hold, release, peak: level(PEAK.pad * 1.1, v),
  }, p);
  return rig.finish(end + 0.05);
}

/**
 * Poly saw: six detuned saws, an octave layer under them, one lowpass that
 * opens as the chord lands and a two-tap chorus across the output. Where warm
 * and strings take three seconds to assemble, this one is a chord — the attack
 * is short enough to be played, which is what makes it name its own era.
 */
function padPolysaw(ctx, destination, note, patch) {
  const rig = createRig(ctx, destination, note);
  const p = patchFor(DEFAULTS.pad.polysaw, patch);
  const t = timeOf(ctx, note);
  const f = shifted(p, freqOf(note, 220));
  const v = velOf(note);
  const dur = durOf(note, 6);

  const attack = p ? p.adsr.attack : clamp(dur * 0.12, 0.6, 1.4);
  const release = p ? p.adsr.release : between(3.2, 4.4);
  const hold = Math.max(0.3, dur - attack);

  const nominal = clamp(f * 9 * brightness(v), 900, 6000);
  const amp = rig.gain(SILENCE);
  const { node: lowpass, out: filtered } = mainFilter(rig, p, {
    type: 'lowpass', freq: nominal, q: 0.9,
  });
  amp.connect(lowpass);

  const dry = rig.gain(0.62);
  filtered.connect(dry);
  dry.connect(rig.out);

  // The ensemble width: two short modulated taps, the same trick padStrings
  // uses, at a slower rate so the stack sounds detuned rather than seasick.
  for (const [time, rate, mix] of [[0.0093, 0.33, 0.34], [0.0157, 0.21, 0.3]]) {
    const delay = rig.delay(time);
    const gain = rig.gain(mix);
    filtered.connect(delay);
    delay.connect(gain);
    gain.connect(rig.out);
    lfo(rig, delay.delayTime, { t, rate, depth: 0.0022 });
  }

  const at = cutoffAt(p, nominal);
  lowpass.frequency.setValueAtTime(at(clamp(f * 4, 400, 3000)), t);
  lowpass.frequency.exponentialRampToValueAtTime(at(nominal), t + attack * 0.9);
  lfo(rig, lowpass.frequency, { t, rate: between(0.06, 0.13), depth: at(nominal) * 0.1 * envDepth(p) });

  const layers = layersFor(p, [
    { type: 'sawtooth', group: 'a', ratio: 1, weight: 0.2, cents: 0, spread: 0 },
    { type: 'sawtooth', group: 'a', ratio: 1, weight: 0.18, cents: -9, spread: -1 },
    { type: 'sawtooth', group: 'a', ratio: 1, weight: 0.18, cents: 9, spread: 1 },
    { type: 'sawtooth', group: 'b', ratio: 1, weight: 0.14, cents: -19, spread: -2.111 },
    { type: 'sawtooth', group: 'b', ratio: 1, weight: 0.14, cents: 19, spread: 2.111 },
    { type: 'sawtooth', group: 'b', ratio: 0.5, weight: 0.16, cents: 2, spread: 0.222 },
  ]);
  const stack = foldBus(rig, p, amp, stackPeak(layers));
  for (const layer of layers) {
    const osc = rig.osc(layer.type, f * layer.ratio, t, layer.cents);
    const gain = rig.gain(layer.gain);
    osc.connect(gain);
    gain.connect(stack);
  }

  const end = sustainEnv(amp.gain, t, {
    attack, hold, release, peak: level(PEAK.pad * 0.95, v),
  }, p);
  return rig.finish(end + 0.05);
}

// ---------------------------------------------------------------------------
// 4b. Bass — one clean fundamental, nothing detuned down there
// ---------------------------------------------------------------------------

/** Sub: a single sine with a whisper of second harmonic for small speakers. */
function bassSub(ctx, destination, note, patch) {
  const p = patchFor(DEFAULTS.bass.sub, patch);
  const f = shifted(p, freqOf(note, 65));
  // A mono track hands its previous note over rather than stacking a new one.
  const slurred = takeOver(ctx, note, f);
  if (slurred) return slurred;

  const rig = createRig(ctx, destination, note);
  const t = timeOf(ctx, note);
  const v = velOf(note);
  const dur = durOf(note, 2);

  const amp = rig.gain(SILENCE);
  const { node: lowpass, out: filtered } = mainFilter(rig, p, {
    type: 'lowpass', freq: clamp(f * 3.5, 90, 260), q: 0.6,
  });
  amp.connect(lowpass);
  filtered.connect(rig.out);

  const attack = p ? p.adsr.attack : 0.12;
  const release = p ? p.adsr.release : 0.75;
  const hold = Math.max(0.1, dur - attack);

  // Untuned unison would beat against itself at these frequencies, so the only
  // colour is a fixed octave partial well below the fundamental's level — and
  // the patch's detune, if asked for, goes on that partial alone.
  const layers = layersFor(p, [
    { type: 'sine', group: 'a', ratio: 1, weight: 0.9, cents: 0, spread: 0 },
    { type: 'sine', group: 'b', ratio: 2, weight: 0.12, cents: 0, spread: 1 },
  ]);
  const stack = foldBus(rig, p, amp, stackPeak(layers));
  for (const layer of layers) {
    const osc = rig.osc(layer.type, f * layer.ratio, t, layer.cents);
    const gain = rig.gain(layer.gain);
    osc.connect(gain);
    gain.connect(stack);
  }

  const peak = level(PEAK.bass, v);
  const end = sustainEnv(amp.gain, t, { attack, hold, release, peak }, p);
  return finishSustained(rig, { amp: amp.gain, freq: f, peak, release, end, p });
}

/** Round: triangle body with a soft filter fall — plucked, but with no edge. */
function bassRound(ctx, destination, note, patch) {
  const p = patchFor(DEFAULTS.bass.round, patch);
  const f = shifted(p, freqOf(note, 65));
  const slurred = takeOver(ctx, note, f);
  if (slurred) return slurred;

  const rig = createRig(ctx, destination, note);
  const t = timeOf(ctx, note);
  const v = velOf(note);
  const dur = durOf(note, 2);

  const amp = rig.gain(SILENCE);
  const { node: lowpass, out: filtered } = mainFilter(rig, p, { type: 'lowpass', freq: f * 9, q: 1.4 });
  amp.connect(lowpass);
  filtered.connect(rig.out);

  const at = cutoffAt(p, f * 9);
  lowpass.frequency.setValueAtTime(at(clamp(f * (6 + 8 * v), 120, 2400)), t);
  lowpass.frequency.exponentialRampToValueAtTime(at(Math.max(f * 2.2, 80)), t + 0.4);

  const layers = layersFor(p, [
    { type: 'triangle', group: 'a', ratio: 1, weight: 0.7, cents: 0, spread: 0 },
    { type: 'sine', group: 'b', ratio: 1, weight: 0.35, cents: 0, spread: 1 },
  ]);
  const stack = foldBus(rig, p, amp, stackPeak(layers));
  for (const layer of layers) {
    const osc = rig.osc(layer.type, f * layer.ratio, t, layer.cents);
    const gain = rig.gain(layer.gain);
    osc.connect(gain);
    gain.connect(stack);
  }

  const attack = p ? p.adsr.attack : 0.05;
  const release = p ? p.adsr.release : 0.55;
  const hold = Math.max(0.1, dur - attack);
  const peak = level(PEAK.bass * 0.95, v);
  const end = sustainEnv(amp.gain, t, { attack, hold, release, peak }, p);
  return finishSustained(rig, { amp: amp.gain, freq: f, peak, release, end, p });
}

/** Breath: a clean fundamental with a slow band of air swelling over it. */
function bassBreath(ctx, destination, note, patch) {
  const p = patchFor(DEFAULTS.bass.breath, patch);
  const f = shifted(p, freqOf(note, 65));
  const slurred = takeOver(ctx, note, f);
  if (slurred) return slurred;

  const rig = createRig(ctx, destination, note);
  const t = timeOf(ctx, note);
  const v = velOf(note);
  const dur = durOf(note, 2);

  const amp = rig.gain(SILENCE);
  // No filter of its own: the patch's, if there is one, goes on the way out.
  amp.connect(insertFilter(rig, p, rig.out));

  const attack = p ? p.adsr.attack : 0.18;
  const release = p ? p.adsr.release : 0.9;
  const hold = Math.max(0.1, dur - attack);

  const [tone] = layersFor(p, [
    { type: 'sine', group: 'a', ratio: 1, weight: 0.85, cents: 0, spread: 0 },
  ]);
  const osc = rig.osc(tone.type, f * tone.ratio, t, tone.cents);
  const oscGain = rig.gain(tone.gain);
  osc.connect(oscGain);
  // The air is left alone: fold is the tone's dial, and the band of noise over
  // it is weather, not part of the waveform being bent.
  oscGain.connect(foldBus(rig, p, amp, stackPeak([tone])));

  const air = rig.noise(t, { colour: 'pink' });
  const band = rig.filter('bandpass', clamp(f * 4, 150, 900), 2.5);
  // Highpassing the noise above the fundamental keeps the bottom end clean;
  // low-frequency noise under a bass note is just mud.
  const clear = rig.filter('highpass', Math.max(f * 1.6, 90), 0.7);
  const airGain = rig.gain(SILENCE);
  air.connect(band);
  band.connect(clear);
  clear.connect(airGain);
  airGain.connect(amp);
  const airPeak = 0.08 + 0.06 * v;
  env(airGain.gain, t, {
    attack: attack * 2.5,
    hold: Math.max(0.05, hold - attack * 1.5),
    release,
    // Well under the tone: at the bottom of the mix a band of noise riding a
    // sustained note is heard as wind behind it, not as breath in it.
    peak: airPeak,
  });
  // The voice is NAMED for this layer: a slur must carry it too.
  rig.holdAlso(airGain.gain, { level: airPeak, release, at: (vel) => 0.08 + 0.06 * vel });
  lfo(rig, band.frequency, { t, rate: 0.23, depth: f * 0.5 });

  const peak = level(PEAK.bass * 0.95, v);
  const end = sustainEnv(amp.gain, t, { attack, hold, release, peak }, p);
  return finishSustained(rig, { amp: amp.gain, freq: f, peak, release, end, p });
}

/**
 * Fingered: the funk bass. A saw/triangle pair under a resonant cutoff that
 * snaps almost shut in 90 ms, a finger click on the front, and a release short
 * enough that a staccato sixteenth actually stops — which is the difference
 * between a line that locks with the kick and one that smears over it.
 */
function bassFingered(ctx, destination, note, patch) {
  const p = patchFor(DEFAULTS.bass.fingered, patch);
  const f = shifted(p, freqOf(note, 65));
  const slurred = takeOver(ctx, note, f);
  if (slurred) return slurred;

  const rig = createRig(ctx, destination, note);
  const t = timeOf(ctx, note);
  const v = velOf(note);
  const dur = durOf(note, 2);

  const amp = rig.gain(SILENCE);
  const { node: lowpass, out: filtered } = mainFilter(rig, p, { type: 'lowpass', freq: f * 7, q: 2.2 });
  amp.connect(lowpass);
  filtered.connect(rig.out);

  const at = cutoffAt(p, f * 7);
  lowpass.frequency.setValueAtTime(at(clamp(f * (10 + 14 * v), 200, 3000)), t);
  lowpass.frequency.exponentialRampToValueAtTime(at(Math.max(f * 2.6, 90)), t + 0.09);

  const layers = layersFor(p, [
    { type: 'sawtooth', group: 'a', ratio: 1, weight: 0.45, cents: 0, spread: 0 },
    { type: 'triangle', group: 'b', ratio: 1, weight: 0.4, cents: 0, spread: 1 },
  ]);
  const stack = foldBus(rig, p, amp, stackPeak(layers));
  for (const layer of layers) {
    const osc = rig.osc(layer.type, f * layer.ratio, t, layer.cents);
    const gain = rig.gain(layer.gain);
    osc.connect(gain);
    gain.connect(stack);
  }

  // Outside the amp envelope, like pluck's string tick: the click IS the
  // finger, and an 8 ms attack would swallow it.
  noiseBurst(rig, lowpass, {
    t, freq: clamp(f * 6, 300, 2200), q: 1.2, decay: 0.012, peak: 0.06 * v, attack: 0.001,
  });

  const attack = p ? p.adsr.attack : 0.008;
  const release = p ? p.adsr.release : 0.14;
  const hold = Math.max(0.06, dur - attack);
  const peak = level(PEAK.bass * 0.9, v);
  const end = sustainEnv(amp.gain, t, { attack, hold, release, peak }, p);
  return finishSustained(rig, { amp: amp.gain, freq: f, peak, release, end, p });
}

/** Saw bass: two detuned saws over a sine sub, wide and slow to close. */
function bassSawbass(ctx, destination, note, patch) {
  const p = patchFor(DEFAULTS.bass.sawbass, patch);
  const f = shifted(p, freqOf(note, 65));
  const slurred = takeOver(ctx, note, f);
  if (slurred) return slurred;

  const rig = createRig(ctx, destination, note);
  const t = timeOf(ctx, note);
  const v = velOf(note);
  const dur = durOf(note, 2);

  const amp = rig.gain(SILENCE);
  const { node: lowpass, out: filtered } = mainFilter(rig, p, { type: 'lowpass', freq: f * 6, q: 1.8 });
  amp.connect(lowpass);
  filtered.connect(rig.out);

  const at = cutoffAt(p, f * 6);
  lowpass.frequency.setValueAtTime(at(clamp(f * (5 + 9 * v), 160, 2600)), t);
  lowpass.frequency.exponentialRampToValueAtTime(at(Math.max(f * 2.4, 85)), t + 0.35);

  // The detune is on the two saws only: the sine below them stays dead centre,
  // because two beating oscillators at 40 Hz is a wobble, not a bass note.
  const layers = layersFor(p, [
    { type: 'sawtooth', group: 'a', ratio: 1, weight: 0.4, cents: 0, spread: 0 },
    { type: 'sine', group: 'a', ratio: 0.5, weight: 0.28, cents: 0, spread: 0 },
    { type: 'sawtooth', group: 'b', ratio: 1, weight: 0.32, cents: 7, spread: 1 },
  ]);
  const stack = foldBus(rig, p, amp, stackPeak(layers));
  for (const layer of layers) {
    const osc = rig.osc(layer.type, f * layer.ratio, t, layer.cents);
    const gain = rig.gain(layer.gain);
    osc.connect(gain);
    gain.connect(stack);
  }

  const attack = p ? p.adsr.attack : 0.012;
  const release = p ? p.adsr.release : 0.4;
  const hold = Math.max(0.08, dur - attack);
  const peak = level(PEAK.bass * 0.85, v);
  const end = sustainEnv(amp.gain, t, { attack, hold, release, peak }, p);
  return finishSustained(rig, { amp: amp.gain, freq: f, peak, release, end, p });
}

/** The velocities an accent begins at and is whole by. */
const ACCENT_FROM = 0.78;
const ACCENT_WHOLE = 0.92;
/** The most octaves one accent opens the filter by, and how far a run of them can. */
const ACCENT_OCTAVES = 1;
const ACCENT_MOST = 2;
/** An accented note's filter closes at least this fast, in seconds. */
const ACCENT_DECAY = 0.2;
/** What is left of one accent this many seconds later is a third of it, and the next adds to that. */
const ACCENT_MEMORY = 0.25;
/** Per track input: the accents' charge, and when it was last topped up. */
const ACCENTS = new WeakMap();

/** How many octaves an accent of `amount` at `t` opens the filter by: more, the closer it follows others. */
function accentLift(destination, t, amount) {
  const was = ACCENTS.get(destination);
  const left = was && t >= was.t ? was.charge * Math.exp((was.t - t) / ACCENT_MEMORY) : 0;
  const charge = Math.min(left + amount, ACCENT_MOST / ACCENT_OCTAVES);
  ACCENTS.set(destination, { t, charge });
  return charge * ACCENT_OCTAVES;
}

/**
 * Acid: one saw through a lowpass at Q 9 whose envelope is the whole voice —
 * open on the attack, shut by the end of the note, and the harder the note the
 * further it opens. Mono legato slides it, which is the other half of the sound.
 *
 * Its own section: `decay` is how long the filter takes to close. `accent` is
 * what a note struck hard does besides being louder: the filter opens further
 * and closes sooner, and accents that follow one another open it further still.
 * A slurred note goes on closing where the last one was, unless it is accented.
 * `steep` brings in a second filter on the same cutoff, from 12 dB an octave to 24.
 */
function bassAcid(ctx, destination, note, patch) {
  const p = patchFor(DEFAULTS.bass.acid, patch);
  const f = shifted(p, freqOf(note, 65));
  const slurred = takeOver(ctx, note, f);
  if (slurred) return slurred;

  const rig = createRig(ctx, destination, note);
  const t = timeOf(ctx, note);
  const v = velOf(note);
  const dur = durOf(note, 2);
  const s = p ? p.squelch : DEFAULTS.bass.acid.squelch;

  const amp = rig.gain(SILENCE);
  const { node: lowpass, out: filtered } = mainFilter(rig, p, { type: 'lowpass', freq: f * 7, q: 9 });
  amp.connect(lowpass);
  const cutoffs = [lowpass.frequency];
  if (s.steep > 0) {
    // Three octaves above the cutoff at the least, on it at the most.
    const second = rig.filter('lowpass', 1000, 0);
    cutoffs.push(second.frequency);
    filtered.connect(second);
    second.connect(rig.out);
  } else filtered.connect(rig.out);
  const above = (param) => (param === lowpass.frequency ? 1 : 2 ** (3 * (1 - s.steep)));

  const at = cutoffAt(p, f * 7);
  const shut = at(Math.max(f * 1.8, 80));
  /** Where a note of this velocity opens the filter to, and how long it takes to close. */
  const opening = (velocity, when) => {
    const accent = s.accent * clamp((velocity - ACCENT_FROM) / (ACCENT_WHOLE - ACCENT_FROM), 0, 1);
    const open = at(clamp(f * (6 + 20 * velocity), 180, 4000));
    if (!accent) return { accent, open, decay: s.decay };
    return {
      accent,
      open: Math.min(open * 2 ** accentLift(destination, when, accent), 9000),
      decay: s.decay + (Math.min(s.decay, ACCENT_DECAY) - s.decay) * accent,
    };
  };
  const { open, decay } = opening(v, t);
  for (const param of cutoffs) {
    param.setValueAtTime(Math.min(open * above(param), 18000), t);
    param.exponentialRampToValueAtTime(Math.min(shut * above(param), 18000), t + decay);
  }
  // A slide does not strike the filter again, but an accent on it still opens it.
  rig.slurred(({ at: when, velocity }) => {
    const next = opening(velocity ?? v, when);
    if (!next.accent) return;
    for (const param of cutoffs) {
      param.cancelAndHoldAtTime(when);
      param.setTargetAtTime(Math.min(next.open * above(param), 18000), when, 0.003);
      param.setTargetAtTime(Math.min(shut * above(param), 18000), when + 0.012, next.decay / 4);
    }
  });

  const [tone] = layersFor(p, [
    { type: 'sawtooth', group: 'a', ratio: 1, weight: 0.8, cents: 0, spread: 0 },
  ]);
  const osc = rig.osc(tone.type, f * tone.ratio, t, tone.cents);
  const oscGain = rig.gain(tone.gain);
  osc.connect(oscGain);
  oscGain.connect(foldBus(rig, p, amp, stackPeak([tone])));

  const attack = p ? p.adsr.attack : 0.006;
  const release = p ? p.adsr.release : 0.12;
  const hold = Math.max(0.05, dur - attack);
  // A resonant peak is paid for in the envelope: Q 9 is several dB of lift
  // this voice must not spend on being louder than its neighbours.
  const peak = level(PEAK.bass * 0.6, v);
  const end = sustainEnv(amp.gain, t, { attack, hold, release, peak }, p);
  return finishSustained(rig, { amp: amp.gain, freq: f, peak, release, end, p });
}

/**
 * Upright: sine and triangle with a thumb thump on the front, struck rather
 * than held — a walked quarter note decays away under the next one, which is
 * what stops four to the bar turning into a drone.
 */
function bassUpright(ctx, destination, note, patch) {
  const rig = createRig(ctx, destination, note);
  const p = patchFor(DEFAULTS.bass.upright, patch);
  const t = timeOf(ctx, note);
  const f = shifted(p, freqOf(note, 65));
  const v = velOf(note);
  const dur = durOf(note, 2);

  const amp = rig.gain(SILENCE);
  const { node: lowpass, out: filtered } = mainFilter(rig, p, {
    type: 'lowpass', freq: f * 3.2, q: 0.8,
  });
  amp.connect(lowpass);
  filtered.connect(rig.out);

  const at = cutoffAt(p, f * 3.2);
  lowpass.frequency.setValueAtTime(at(clamp(f * (4 + 3 * v), 120, 1200)), t);
  lowpass.frequency.exponentialRampToValueAtTime(at(Math.max(f * 2.2, 75)), t + 0.12);

  const layers = layersFor(p, [
    { type: 'sine', group: 'a', ratio: 1, weight: 0.75, cents: 0, spread: 0 },
    { type: 'triangle', group: 'b', ratio: 1, weight: 0.28, cents: 0, spread: 1 },
  ]);
  const stack = foldBus(rig, p, amp, stackPeak(layers));
  for (const layer of layers) {
    const osc = rig.osc(layer.type, f * layer.ratio, t, layer.cents);
    const gain = rig.gain(layer.gain);
    osc.connect(gain);
    gain.connect(stack);
  }

  // The thumb, not the string: a low, dull knock ahead of the tone.
  noiseBurst(rig, lowpass, {
    t, colour: 'pink', type: 'lowpass', freq: 180, q: 0.7, decay: 0.03, peak: 0.05 * v,
    attack: 0.002,
  });

  // A struck note peaks where a held one only aims: two thirds of the track
  // reference lands its attack level with the three sustaining basses.
  const decay = clamp(dur * 0.8 + 0.2, 0.3, 1.2);
  const end = struckEnv(amp.gain, t, {
    attack: 0.012, decay, hold: dur, peak: level(PEAK.bass * 0.68, v),
  }, p);
  return rig.finish(end + 0.05);
}

// ---------------------------------------------------------------------------
// 4c. Melody
// ---------------------------------------------------------------------------

/** Pluck: a resonant filter falling fast across a saw pair, with a string tick. */
function melodyPluck(ctx, destination, note, patch) {
  const rig = createRig(ctx, destination, note);
  const p = patchFor(DEFAULTS.melody.pluck, patch);
  const t = timeOf(ctx, note);
  const f = shifted(p, freqOf(note, 440));
  const v = velOf(note);
  const dur = durOf(note, 1);

  const amp = rig.gain(SILENCE);
  const { node: lowpass, out: filtered } = mainFilter(rig, p, { type: 'lowpass', freq: f * 8, q: 4 });
  amp.connect(lowpass);
  filtered.connect(rig.out);

  // The whole character is here: a resonant cutoff dropping from bright to
  // near the fundamental in a quarter of a second.
  const at = cutoffAt(p, f * 8);
  lowpass.frequency.setValueAtTime(at(clamp(f * (5 + 12 * v), 300, 9000)), t);
  lowpass.frequency.exponentialRampToValueAtTime(at(Math.max(f * 1.8, 120)), t + 0.28);

  const layers = layersFor(p, [
    { type: 'sawtooth', group: 'a', ratio: 1, weight: 0.55, cents: 0, spread: 0 },
    { type: 'sawtooth', group: 'b', ratio: 1, weight: 0.2, cents: 6, spread: 1 },
  ]);
  const stack = foldBus(rig, p, amp, stackPeak(layers));
  for (const layer of layers) {
    const osc = rig.osc(layer.type, f * layer.ratio, t, layer.cents);
    const gain = rig.gain(layer.gain);
    osc.connect(gain);
    gain.connect(stack);
  }

  // The string tick sits outside the amp envelope — routed through it, the
  // 6 ms attack would swallow the very transient that sells the pluck.
  noiseBurst(rig, lowpass, {
    t, freq: clamp(f * 3, 200, 6000), q: 1, decay: 0.014, peak: 0.08 * v, attack: 0.001,
  });

  const decay = clamp(dur * 0.9 + 0.2, 0.35, 1.8);
  const end = struckEnv(amp.gain, t, {
    attack: 0.006, decay, hold: dur, peak: level(PEAK.melody, v),
  }, p);
  return rig.finish(end + 0.05);
}

/** Bell: inharmonic two-operator FM with a long, slowly beating shimmer. */
function melodyBell(ctx, destination, note, patch) {
  const rig = createRig(ctx, destination, note);
  // Two-operator FM: the carrier is a sine by definition, so osc types and mix
  // have nothing to act on. Detune moves the beating partial, octave the pitch.
  const p = patchFor(DEFAULTS.melody.bell, patch);
  const t = timeOf(ctx, note);
  const f = shifted(p, freqOf(note, 440));
  const v = velOf(note);
  const dur = durOf(note, 1);

  const amp = rig.gain(SILENCE);
  const { node: highpass, out: filtered } = mainFilter(rig, p, {
    type: 'highpass', freq: 140, q: 0.6,
  });
  amp.connect(highpass);
  filtered.connect(rig.out);

  const carrier = rig.osc('sine', f, t);
  const carrierGain = rig.gain(0.7);
  carrier.connect(carrierGain);
  carrierGain.connect(amp);
  // A non-integer ratio puts the partials off the harmonic series, which is
  // what a bell is; the index decay turns the clang into a hum.
  fm(rig, carrier, {
    t, freq: f, ratio: p ? p.fm.ratio : 3.47,
    index: f * (1.5 + 2.5 * v) * (p ? p.fm.depth : 1), decay: p ? p.fm.bite : 0.8,
  });

  // A second, slightly detuned partial gives the tail a slow beat.
  const partial = rig.osc('sine', f * 2.76, t, p ? p.source.detune : 6);
  const partialGain = rig.gain(SILENCE);
  partial.connect(partialGain);
  partialGain.connect(amp);
  struckEnv(partialGain.gain, t, {
    attack: 0.005, decay: clamp(dur, 0.8, 2.5), hold: dur, span: 0.5, peak: 0.16,
  }, p);

  const decay = clamp(dur * 1.6 + 0.8, 1.8, 5);
  const end = struckEnv(amp.gain, t, {
    attack: 0.005, decay, hold: dur, peak: level(PEAK.melody * 0.95, v),
  }, p);
  return rig.finish(end + 0.05);
}

/** Flute: near-sine tone with breath noise and vibrato that arrives late. */
function melodyFlute(ctx, destination, note, patch) {
  // A blown tone with its octave and its breath: nothing here is an oscillator
  // stack, so osc types, mix and detune have no meaning. Octave does.
  const p = patchFor(DEFAULTS.melody.flute, patch);
  const f = shifted(p, freqOf(note, 440));
  // The one melody voice that sustains, so the one that can be slurred: a
  // struck voice's identity is its attack, and sliding it would erase the line.
  const slurred = takeOver(ctx, note, f);
  if (slurred) return slurred;

  const rig = createRig(ctx, destination, note);
  const t = timeOf(ctx, note);
  const v = velOf(note);
  const dur = durOf(note, 1);

  const amp = rig.gain(SILENCE);
  amp.connect(insertFilter(rig, p, rig.out));

  const attack = p ? p.adsr.attack : 0.09;
  const release = p ? p.adsr.release : 0.32;
  const hold = Math.max(0.06, dur - attack);

  const osc = rig.osc('sine', f, t);
  const oscGain = rig.gain(0.8);
  osc.connect(oscGain);
  oscGain.connect(amp);
  const octave = rig.osc('sine', f * 2, t);
  const octaveGain = rig.gain(Math.max(0.07 * v, SILENCE));
  octave.connect(octaveGain);
  octaveGain.connect(amp);

  // Silent at the onset, easing in over the first half second: vibrato on the
  // attack sounds like a synth, vibrato on the sustain sounds like a player.
  const vibrato = lfo(rig, osc.detune, { t, rate: 5.1, depth: 1 });
  vibrato.connect(octave.detune);
  vibrato.gain.setValueAtTime(0, t);
  vibrato.gain.setTargetAtTime(9, t + Math.min(0.45, dur * 0.4), 0.35);

  const air = rig.noise(t, { colour: 'pink' });
  const band = rig.filter('bandpass', clamp(f * 2.2, 300, 6000), 2.2);
  const airGain = rig.gain(SILENCE);
  air.connect(band);
  band.connect(airGain);
  airGain.connect(amp);
  // Breath peaks with the onset and settles back, as it does on a real blow.
  const breathPeak = Math.max(0.07 + 0.08 * v, SILENCE * 2);
  const breathSustain = Math.max(0.025 + 0.035 * v, SILENCE * 2);
  airGain.gain.setValueAtTime(SILENCE, t);
  airGain.gain.exponentialRampToValueAtTime(breathPeak, t + attack * 0.6);
  airGain.gain.exponentialRampToValueAtTime(breathSustain, t + attack + Math.min(0.25, hold * 0.5));
  airGain.gain.setValueAtTime(breathSustain, t + attack + hold);
  airGain.gain.exponentialRampToValueAtTime(SILENCE, t + attack + hold + release);
  // The breath is half of what makes this a flute: a slur must carry it, or
  // notes 2+ of a legato phrase are a bare sine (melody ships mono+glide).
  rig.holdAlso(airGain.gain, {
    level: breathSustain, release, at: (vel) => Math.max(0.025 + 0.035 * vel, SILENCE * 2),
  });

  // Loudness match, not peak match: the flute HOLDS its level where pluck,
  // bell and keys decay away from theirs, so an equal peak reads several dB
  // louder over the note. 0.62 of the track reference lands its sustained
  // level in the same place as its struck neighbours' average.
  const peak = level(PEAK.melody * 0.62, v);
  const end = sustainEnv(amp.gain, t, { attack, hold, release, peak }, p);
  return finishSustained(rig, { amp: amp.gain, freq: f, peak, release, end, p });
}

/** Keys: electric-piano tine — sine carrier, self-ratio FM, velocity brightness. */
function melodyKeys(ctx, destination, note, patch) {
  const rig = createRig(ctx, destination, note);
  // FM again: sine carrier, sine modulator, so only octave applies from source.
  const p = patchFor(DEFAULTS.melody.keys, patch);
  const t = timeOf(ctx, note);
  const f = shifted(p, freqOf(note, 440));
  const v = velOf(note);
  const dur = durOf(note, 1);

  const amp = rig.gain(SILENCE);
  const { node: lowpass, out: filtered } = mainFilter(rig, p, {
    type: 'lowpass', freq: clamp(f * 6 + 2000 * brightness(v), 900, 9000), q: 0.7,
  });
  amp.connect(lowpass);
  filtered.connect(rig.out);

  const carrier = rig.osc('sine', f, t);
  const carrierGain = rig.gain(0.75);
  carrier.connect(carrierGain);
  carrierGain.connect(amp);
  // Ratio 1 keeps the added partials harmonic; the index scales with velocity,
  // so playing harder adds harmonics rather than just volume.
  fm(rig, carrier, {
    t, freq: f, ratio: p ? p.fm.ratio : 1,
    index: f * (0.5 + 2.2 * v * v) * (p ? p.fm.depth : 1), decay: p ? p.fm.bite : 0.3,
  });

  // The tine itself: a short, high, quiet ping over the body of the note.
  const tine = rig.osc('sine', f * 4.02, t);
  const tineGain = rig.gain(SILENCE);
  tine.connect(tineGain);
  tineGain.connect(amp);
  struckEnv(tineGain.gain, t, {
    attack: 0.002, decay: 0.22, hold: dur, span: 0.13, peak: Math.max(0.14 * v * v, SILENCE * 2),
  }, p);

  const decay = clamp(dur * 1.3 + 0.4, 0.8, 3.2);
  const end = struckEnv(amp.gain, t, {
    attack: 0.004, decay, hold: dur, peak: level(PEAK.melody, v),
  }, p);
  return rig.finish(end + 0.05);
}

/**
 * Tines: the same two-operator pair as keys, driven four times as hard and
 * collapsing four times as fast — the bark on the attack that a tine piano is
 * recognised by, with a slow tremolo over the body underneath it.
 */
function melodyTines(ctx, destination, note, patch) {
  const rig = createRig(ctx, destination, note);
  const p = patchFor(DEFAULTS.melody.tines, patch);
  const t = timeOf(ctx, note);
  const f = shifted(p, freqOf(note, 440));
  const v = velOf(note);
  const dur = durOf(note, 1);

  const amp = rig.gain(SILENCE);
  const { node: lowpass, out: filtered } = mainFilter(rig, p, {
    type: 'lowpass', freq: clamp(f * 7 + 1200 * brightness(v), 1200, 9000), q: 0.8,
  });
  amp.connect(lowpass);

  // The tremolo rides the output, not the envelope: it is the amplifier
  // wobbling, and it must not be able to take the note to zero.
  const trem = rig.gain(0.88);
  filtered.connect(trem);
  trem.connect(rig.out);
  lfo(rig, trem.gain, { t, rate: between(4.2, 5.4), depth: 0.1 });

  const carrier = rig.osc('sine', f, t);
  const carrierGain = rig.gain(0.72);
  carrier.connect(carrierGain);
  carrierGain.connect(amp);
  // Index four times keys', decay a third of it: harmonics that arrive with
  // the hammer and are gone by the time the note is ringing.
  fm(rig, carrier, {
    t, freq: f, ratio: p ? p.fm.ratio : 1,
    index: f * (1.2 + 3.6 * v * v) * (p ? p.fm.depth : 1), decay: p ? p.fm.bite : 0.12,
  });

  // The tine itself — higher and shorter than keys', and it is what barks.
  const tine = rig.osc('sine', f * 7.94, t);
  const tineGain = rig.gain(SILENCE);
  tine.connect(tineGain);
  tineGain.connect(amp);
  struckEnv(tineGain.gain, t, {
    attack: 0.0015, decay: 0.09, hold: dur, span: 0.06, peak: Math.max(0.13 * v * v, SILENCE * 2),
  }, p);

  const decay = clamp(dur * 1.2 + 0.35, 0.7, 2.6);
  const end = struckEnv(amp.gain, t, {
    attack: 0.005, decay, hold: dur, peak: level(PEAK.melody * 0.95, v),
  }, p);
  return rig.finish(end + 0.05);
}

/**
 * Nylon: a warm triangle-led pluck with a fast cutoff fall and the box behind
 * it — a narrow resonance around the low 190s that every nylon-strung guitar
 * has, and the thing that separates this from a synth pluck.
 */
function melodyNylon(ctx, destination, note, patch) {
  const rig = createRig(ctx, destination, note);
  const p = patchFor(DEFAULTS.melody.nylon, patch);
  const t = timeOf(ctx, note);
  const f = shifted(p, freqOf(note, 440));
  const v = velOf(note);
  const dur = durOf(note, 1);

  const amp = rig.gain(SILENCE);
  const { node: lowpass, out: filtered } = mainFilter(rig, p, { type: 'lowpass', freq: f * 5, q: 2.4 });
  amp.connect(lowpass);
  filtered.connect(rig.out);

  const at = cutoffAt(p, f * 5);
  lowpass.frequency.setValueAtTime(at(clamp(f * (4 + 7 * v), 300, 7000)), t);
  lowpass.frequency.exponentialRampToValueAtTime(at(Math.max(f * 1.6, 140)), t + 0.18);

  // The stack sums here so the body can be tapped off it in parallel; the
  // folder, if the patch asks for one, still sits ahead of both.
  const body = rig.gain(1);
  body.connect(amp);
  const resonance = rig.filter('bandpass', 192, 3.2);
  const resonanceGain = rig.gain(0.18);
  body.connect(resonance);
  resonance.connect(resonanceGain);
  resonanceGain.connect(amp);

  const layers = layersFor(p, [
    // v0.0.158 (his 135): spread +1 with the DEFAULT detune now -5, not
    // spread -1 with detune 5 — same -5 cents at the defaults, but the dial
    // reads the signed gap honestly: minus means osc 2 flat of osc 1.
    { type: 'triangle', group: 'a', ratio: 1, weight: 0.5, cents: 0, spread: 0 },
    { type: 'sawtooth', group: 'b', ratio: 1, weight: 0.22, cents: -5, spread: 1 },
  ]);
  const stack = foldBus(rig, p, body, stackPeak(layers));
  for (const layer of layers) {
    const osc = rig.osc(layer.type, f * layer.ratio, t, layer.cents);
    const gain = rig.gain(layer.gain);
    osc.connect(gain);
    gain.connect(stack);
  }

  // Nail on wound nylon: darker and softer than a plectrum, but still a click.
  noiseBurst(rig, lowpass, {
    t, colour: 'pink', freq: clamp(f * 2.5, 200, 4000), q: 1.4, decay: 0.01, peak: 0.05 * v,
    attack: 0.001,
  });

  const decay = clamp(dur * 0.8 + 0.2, 0.3, 1.1);
  const end = struckEnv(amp.gain, t, {
    attack: 0.005, decay, hold: dur, peak: level(PEAK.melody * 0.92, v),
  }, p);
  return rig.finish(end + 0.05);
}

/**
 * Tape: two detuned layers under a fixed muffle, each wowing on its own slow
 * LFO. The pitch is never quite still and the top end is never quite there —
 * a keyboard that has been round the block, which is a genre all by itself.
 */
function melodyTape(ctx, destination, note, patch) {
  const rig = createRig(ctx, destination, note);
  const p = patchFor(DEFAULTS.melody.tape, patch);
  const t = timeOf(ctx, note);
  const f = shifted(p, freqOf(note, 440));
  const v = velOf(note);
  const dur = durOf(note, 1);

  const amp = rig.gain(SILENCE);
  // The muffle does not move: a worn machine is dull all the way through the
  // note, not a filter sweep pretending to be one.
  const { node: lowpass, out: filtered } = mainFilter(rig, p, {
    type: 'lowpass', freq: clamp(f * 3.4 + 300, 700, 2600), q: 0.8,
  });
  amp.connect(lowpass);
  filtered.connect(rig.out);

  const layers = layersFor(p, [
    // v0.0.158 (his 135): -4/9 and 5/9, so one cent of dial is one cent of
    // gap (default detune moved 6 -> 9; cents at the defaults unchanged).
    { type: 'triangle', group: 'a', ratio: 1, weight: 0.5, cents: -4, spread: -4 / 9 },
    { type: 'sawtooth', group: 'b', ratio: 1, weight: 0.3, cents: 5, spread: 5 / 9 },
  ]);
  const stack = foldBus(rig, p, amp, stackPeak(layers));
  for (const layer of layers) {
    const osc = rig.osc(layer.type, f * layer.ratio, t, layer.cents);
    const gain = rig.gain(layer.gain);
    osc.connect(gain);
    gain.connect(stack);
    // Wow, not vibrato: slow enough to hear as a sagging transport, and the
    // two layers wander independently so they beat against each other.
    lfo(rig, osc.detune, { t, rate: between(0.45, 0.85), depth: between(9, 15) });
  }

  const decay = clamp(dur * 1.1 + 0.3, 0.6, 2.2);
  const end = struckEnv(amp.gain, t, {
    attack: 0.006, decay, hold: dur, peak: level(PEAK.melody * 0.95, v),
  }, p);
  return rig.finish(end + 0.05);
}

/**
 * Stab: six drawbar partials at the tonewheel ratios with a key click on the
 * front, held for exactly as long as the chord is and cut. Sustained, so the
 * peak is trimmed the way flute's is — a held tone at a struck voice's peak
 * reads several dB louder than its neighbours.
 */
function melodyStab(ctx, destination, note, patch) {
  const rig = createRig(ctx, destination, note);
  const p = patchFor(DEFAULTS.melody.stab, patch);
  const t = timeOf(ctx, note);
  const f = shifted(p, freqOf(note, 440));
  const v = velOf(note);
  const dur = durOf(note, 1);

  const amp = rig.gain(SILENCE);
  const { node: lowpass, out: filtered } = mainFilter(rig, p, {
    type: 'lowpass', freq: clamp(f * 6, 1200, 6000), q: 0.7,
  });
  amp.connect(lowpass);
  filtered.connect(rig.out);

  const attack = p ? p.adsr.attack : 0.006;
  const release = p ? p.adsr.release : 0.09;
  const hold = Math.max(0.05, dur - attack);

  // The drawbars: fundamental, octave, twelfth, double octave, and the two
  // upper mutations that make the registration read as an organ rather than
  // as a filtered saw.
  [[1, 0.5], [2, 0.28], [3, 0.18], [4, 0.12], [6, 0.07], [8, 0.05]].forEach(([ratioOf, mixOf], i) => {
    // v0.0.176: the drawbars are dials now (partialOf); the table is the
    // registration as shipped, and a bar pulled to zero sits at SILENCE.
    const { ratio, mix } = partialOf(p, i, ratioOf, mixOf);
    const osc = rig.osc('sine', f * ratio, t);
    const gain = rig.gain(Math.max(mix, SILENCE));
    osc.connect(gain);
    gain.connect(amp);
  });

  // Key click: the contact bounce, outside the envelope so the attack cannot
  // swallow it. It is most of what says "organ" on a short chord.
  noiseBurst(rig, lowpass, {
    t, freq: clamp(f * 5, 600, 6000), q: 1.1, decay: 0.007, peak: 0.07 * v, attack: 0.0008,
  });

  const end = sustainEnv(amp.gain, t, {
    attack, hold, release, peak: level(PEAK.melody * 0.7, v),
  }, p);
  return rig.finish(end + 0.05);
}

/** Additive: six sines at 1 to 6 times the note, each at 1/n of the first. No click, no noise: New… starts from it. */
function melodyAdditive(ctx, destination, note, patch) {
  const rig = createRig(ctx, destination, note);
  const d = DEFAULTS.melody.additive;
  const p = patchFor(d, patch) || d;
  const t = timeOf(ctx, note);
  const f = shifted(p, freqOf(note, 440));
  const { attack, release } = p.adsr;
  const amp = rig.gain(SILENCE);
  const { node: lowpass, out: filtered } = mainFilter(rig, p, { type: 'lowpass', freq: 12000, q: 0.7 });
  amp.connect(lowpass);
  filtered.connect(rig.out);
  for (let i = 0; i < 6; i++) {
    const { ratio, mix } = partialOf(p, i, i + 1, 0.5 / (i + 1));
    const gain = rig.gain(Math.max(mix, SILENCE));
    rig.osc('sine', f * ratio, t).connect(gain);
    gain.connect(amp);
  }
  const end = sustainEnv(amp.gain, t, {
    attack, hold: Math.max(0.05, durOf(note, 1) - attack), release, peak: level(PEAK.melody * 0.7, velOf(note)),
  }, p);
  return rig.finish(end + 0.05);
}

// ---------------------------------------------------------------------------
// 4d. Texture
// ---------------------------------------------------------------------------

/** Sparkle: two or three high FM glints, staggered, each with a long fade. */
function textureSparkle(ctx, destination, note, patch) {
  const rig = createRig(ctx, destination, note);
  // FM glints: sine carriers, so source is octave only.
  const p = patchFor(DEFAULTS.texture.sparkle, patch);
  const t = timeOf(ctx, note);
  const base = shifted(p, freqOf(note, 1568));
  const v = velOf(note);
  const dur = durOf(note, 3);

  const amp = rig.gain(1);
  const { node: highpass, out: filtered } = mainFilter(rig, p, {
    type: 'highpass', freq: 500, q: 0.6,
  });
  amp.connect(highpass);
  filtered.connect(rig.out);

  const glints = Math.random() < 0.5 ? 2 : 3;
  let end = t;
  for (let i = 0; i < glints; i++) {
    const at = t + i * between(0.08, 0.26);
    const freq = clamp(base * (i === 0 ? 1 : between(1.4, 2.1)), 400, 6000);
    const carrier = rig.osc('sine', freq, at);
    const gain = rig.gain(SILENCE);
    carrier.connect(gain);
    gain.connect(amp);
    // A high modulator ratio scatters energy into a thin band of upper
    // partials: a glint rather than a note.
    fm(rig, carrier, {
      t: at, freq, ratio: p ? p.fm.ratio : 7.1,
      index: freq * (0.8 + 1.4 * v) * (p ? p.fm.depth : 1), decay: p ? p.fm.bite : 0.3,
    });
    const spread = between(0.8, 1.2);
    const decay = clamp(dur * 0.5, 1.1, 2.4) * spread;
    const done = struckEnv(gain.gain, at, {
      attack: 0.02, decay, hold: dur, span: spread,
      peak: level(PEAK.texture, v) * (i === 0 ? 1 : 0.55),
    }, p);
    if (done > end) end = done;
  }
  return rig.finish(end + 0.05);
}

/** Grains: a scatter of tiny enveloped noise bursts through resonant bands. */
function textureGrains(ctx, destination, note, patch) {
  const rig = createRig(ctx, destination, note);
  // A cloud of noise: no oscillators to re-type, so source is octave only, and
  // the patch's ADSR shapes the cloud rather than each grain inside it.
  const p = patchFor(DEFAULTS.texture.grains, patch);
  const t = timeOf(ctx, note);
  const base = shifted(p, freqOf(note, 880));
  const v = velOf(note);
  const dur = durOf(note, 2.5);

  const amp = rig.gain(1);
  amp.connect(insertFilter(rig, p, rig.out));

  const count = 6 + Math.floor(Math.random() * 4);
  const spread = clamp(dur, 0.8, 3.5);
  let end = t;
  for (let i = 0; i < count; i++) {
    const at = t + (i / count) * spread + between(0, spread / count);
    const ratio = [1, 1.5, 2, 3, 4][Math.floor(Math.random() * 5)];
    // Each grain gets its own narrow band and its own place in the field, so
    // the cloud has width even before the engine's reverb.
    const panner = rig.panner(between(-0.35, 0.35));
    panner.connect(amp);
    const done = noiseBurst(rig, panner, {
      t: at,
      freq: clamp(base * ratio, 200, 9000),
      q: 8 + Math.random() * 8,
      decay: between(0.05, 0.14),
      peak: level(PEAK.texture * 0.85, v) * between(0.6, 1),
      attack: 0.012,
    });
    if (done > end) end = done;
  }

  if (p) {
    // Unity at the top, so the contour only ever shapes the cloud — the grains
    // already carry the velocity.
    const contour = adsrEnv(amp.gain, t, { hold: spread, peak: 1 }, p.adsr);
    end = Math.max(end, contour);
  }
  return rig.finish(end + 0.05);
}

/** Chimes: tubular-bell partial stack with a mallet tick and a very long tail. */
function textureChimes(ctx, destination, note, patch) {
  const rig = createRig(ctx, destination, note);
  // A partial stack, so detune is the scatter between the tubes and source
  // otherwise has nothing to say.
  const p = patchFor(DEFAULTS.texture.chimes, patch);
  const t = timeOf(ctx, note);
  const f = clamp(shifted(p, freqOf(note, 880)), 200, 2200);
  const v = velOf(note);
  const dur = durOf(note, 4);

  const amp = rig.gain(1);
  const { node: highpass, out: filtered } = mainFilter(rig, p, {
    type: 'highpass', freq: 250, q: 0.5,
  });
  amp.connect(highpass);
  filtered.connect(rig.out);

  // Ratios from a struck tube: nothing here is a harmonic of anything else,
  // which is why the stack shimmers instead of fusing into one pitch.
  // v0.0.177: the table is the patch's material (metal IS this voice's own
  // table); hardness and damping shape each partial, the literals at 1.
  const partials = modalTable(p, 'metal');
  const life = clamp(dur * 1.2 + 1.5, 3, 7);
  const jitter = Math.abs(p ? p.source.detune : 3);
  let end = t;
  partials.forEach(([ratioOf, mixOf, spanOf], i) => {
    const { ratio, mix, span } = modalPartial(p, i, ratioOf, mixOf, spanOf);
    const osc = rig.osc('sine', f * ratio, t, between(-jitter, jitter));
    const gain = rig.gain(SILENCE);
    osc.connect(gain);
    gain.connect(amp);
    const done = struckEnv(gain.gain, t, {
      attack: 0.008, decay: life * span, hold: dur, span,
      peak: level(PEAK.texture, v) * mix * 2.4,
    }, p);
    if (done > end) end = done;
  });

  noiseBurst(rig, amp, {
    t, freq: clamp(f * 4, 800, 9000), q: 1.5, decay: 0.02, peak: 0.05 * v * strikeOf(p), attack: 0.001,
  });

  return rig.finish(end + 0.05);
}

/**
 * Wash: pink noise swelling through a held bandpass, with a faint sine — the
 * whistle — at the note's own pitch. (The band used to sweep up and back down;
 * v0.0.80 stopped it. The noise used to loop every two seconds; v0.0.215 gave
 * it a buffer long enough not to.)
 */
function textureWash(ctx, destination, note, patch) {
  const rig = createRig(ctx, destination, note);
  const p = patchFor(DEFAULTS.texture.wash, patch);
  const t = timeOf(ctx, note);
  const f = clamp(shifted(p, freqOf(note, 660)), 120, 3000);
  const v = velOf(note);
  const dur = durOf(note, 6);

  const amp = rig.gain(SILENCE);
  amp.connect(rig.out);

  const attack = p ? p.adsr.attack : clamp(dur * 0.4, 1.2, 3);
  const release = p ? p.adsr.release : between(2.5, 4);
  const hold = Math.max(0.3, dur - attack);

  // v0.0.80 — the band no longer sweeps.
  //
  // The owner on Ambient: "the whistling is fine, it's called 'call' so let it
  // be a bird sound not a sawing sound." Two things were moving in this voice
  // and only one of them is the bird. The Q wobble is the bird and stays. The
  // BAND's slow ramp — 320 Hz up to f × 2.4 × brightness across the note and
  // back down again — is the saw, and it is gone: a band centre travelling two
  // and a half octaves over six seconds, on every note, is a filter sweep, and
  // a filter sweep repeated forever is the sound of an instrument being played
  // by a machine.
  //
  // The band now HOLDS at the geometric mean of the two ends it used to travel
  // between, which is the centre of the region it spent the note passing
  // through — the least-surprising place to stop it, and the frequency the
  // makeup gain below was already computed at, so the level is now exact
  // rather than an average of a moving target.
  const { node: band, out: filtered } = mainFilter(rig, p, {
    type: 'bandpass', freq: 320, q: 1.2,
  });
  filtered.connect(amp);
  const at = cutoffAt(p, 320);
  const top = clamp(f * 2.4 * brightness(v), 600, 5000);
  const centre = clamp(Math.sqrt(at(320) * at(top)), 120, 5000);
  band.frequency.setValueAtTime(centre, t);
  lfo(rig, band.Q, { t, rate: 0.06, depth: 0.5 * envDepth(p) });

  // Two layers at slightly different playback rates decorrelate, which is what
  // makes a noise swell feel wide rather than flat. The makeup gain only makes
  // sense for a band: anything wider passes the noise whole already.
  const q = p ? p.filter.q : 1.2;
  const makeup = (p ? p.filter.type : 'bandpass') === 'bandpass'
    ? noiseMakeup(centre, q, rig.sampleRate)
    : 1;
  //
  // v0.0.215: both layers read the LONG noise buffer. On the shared two-second
  // loop each one came round every 2.17 s and 1.87 s for the whole note — the
  // same figure again and again, which is the saw that outlived v0.0.80's
  // sweep fix (noise autocorrelation 0.49 at 1.87 s, ~0.01 now). The whistle
  // (the anchor sine below) is untouched.
  for (const rate of [0.92, 1.07]) {
    const noise = rig.noise(t, { colour: 'pink', rate, bed: true });
    const gain = rig.gain(0.5 * makeup);
    noise.connect(gain);
    gain.connect(band);
  }

  // A faint sine keeps the wash anchored to the current harmony.
  const [anchor] = layersFor(p, [
    { type: 'sine', group: 'a', ratio: 1, weight: 0.14, cents: 0, spread: 0 },
  ]);
  const tone = rig.osc(anchor.type, f * anchor.ratio, t, anchor.cents);
  const toneGain = rig.gain(anchor.gain);
  tone.connect(toneGain);
  toneGain.connect(amp);

  const end = sustainEnv(amp.gain, t, {
    attack, hold, release, peak: level(PEAK.texture * 1.6, v),
  }, p);
  return rig.finish(end + 0.05);
}

/**
 * Coloured noise (v19): a steady spectrally-shaped bed. Pink noise through the
 * tilt dial's single filter, then through one band the sculpting dials own —
 * where it sits, how wide it is, how far and how fast it sweeps — with the
 * gusts walking level and brightness and `burst` dropping the occasional
 * droplet over the top.
 *
 * Nothing here is pitched, so the note's own frequency is not read at all: a
 * bed sounds the same whichever chord tone triggered it, and `octave` moves
 * the whole spectral picture instead of a pitch.
 *
 * Steady cost: noise, tilt, band, amp, and the patch's own filter — six nodes,
 * whatever the dials say. The sweep and the gusts are scheduled automation.
 */
function textureColour(ctx, destination, note, patch) {
  const rig = createRig(ctx, destination, note);
  const d = DEFAULTS.texture.colour;
  const p = patchFor(d, patch);
  const s = p ? p.source : d.source;
  const adsr = p ? p.adsr : d.adsr;
  const t = timeOf(ctx, note);
  const v = velOf(note);
  const dur = durOf(note, 6);
  const shift = shifted(p, 1);

  const attack = Math.max(adsr.attack, 0.001) * (1 + s.swell * SWELL_STRETCH);
  const hold = Math.max(0.3, dur - attack);
  const centre = clamp(s.bandCentre * shift, 40, 16000);
  const q = bandQ(s.bandWidth);
  const out = insertFilter(rig, p, rig.out);

  // v0.0.215: the long buffer — on the two-second loop at rate 1 this bed was
  // one figure repeating exactly every 2.00 s (autocorrelation 0.997).
  const noise = rig.noise(t, { colour: 'pink', rate: 1, bed: true });
  const tilt = tiltFilter(rig, s.tilt, shift);
  const band = rig.filter('bandpass', centre, q);
  const amp = rig.gain(SILENCE);
  noise.connect(tilt);
  tilt.connect(band);
  band.connect(amp);
  amp.connect(out);

  // Measured at the TOP of the sweep, where the band is widest and passes
  // most: makeup taken at the centre would let a swept band come out hotter
  // than the level it was aimed at.
  const makeup = noiseMakeup(
    clamp(centre * Math.pow(2, motionTop(s)), 20, 18000), q, rig.sampleRate,
  ) * tiltMakeup(s.tilt);
  const span = attack + hold + adsr.release;
  const motion = bedMotion(t, { ...s, attack, span });
  bandMotion(band.frequency, t, centre, s.swell, motion);
  const end = bedEnv(amp.gain, t, {
    attack, hold, release: adsr.release, peak: level(PEAK.texture * 0.9, v) * makeup,
  }, adsr, motion);

  // Droplets sit ON the bed rather than in it: their own one-shot envelopes,
  // and the bed's weather only tells them where to land in the spectrum.
  const drops = grainField(rig, out, {
    t, span, centre, q: bandQ(Math.min(s.bandWidth, 1.2)), motion, s,
    peak: level(PEAK.texture * 0.45, v),
  });
  return rig.finish(Math.max(end, drops) + 0.05);
}

/**
 * Grain cloud (v19): the same surface with the bed taken away. Every sound in
 * the voice is a short filtered grain, so `burst` is the whole density dial
 * and the ADSR shapes the cloud rather than anything inside it — grains keep
 * falling through the release, which is what makes a long release a fade
 * rather than a cut.
 *
 * At least one grain always sounds: a cloud dialled to nothing is silence, and
 * silence with a scheduled envelope over it is a leak waiting to happen.
 */
function textureCloud(ctx, destination, note, patch) {
  const rig = createRig(ctx, destination, note);
  const d = DEFAULTS.texture.cloud;
  const p = patchFor(d, patch);
  const s = p ? p.source : d.source;
  const adsr = p ? p.adsr : d.adsr;
  const t = timeOf(ctx, note);
  const v = velOf(note);
  const dur = durOf(note, 4);
  const shift = shifted(p, 1);

  const attack = Math.max(adsr.attack, 0.001) * (1 + s.swell * SWELL_STRETCH);
  const hold = Math.max(0.3, dur - attack);
  const centre = clamp(s.bandCentre * shift, 40, 16000);
  const out = insertFilter(rig, p, rig.out);

  const tilt = tiltFilter(rig, s.tilt, shift);
  const amp = rig.gain(SILENCE);
  tilt.connect(amp);
  amp.connect(out);

  const span = attack + hold + adsr.release;
  const motion = bedMotion(t, { ...s, attack, span });
  // Unity at the top: the grains already carry the velocity, so the contour
  // only ever shapes the cloud.
  const end = bedEnv(amp.gain, t, { attack, hold, release: adsr.release, peak: 1 }, adsr, motion);
  const grains = grainField(rig, tilt, {
    t, span, centre, q: bandQ(s.bandWidth), motion, s, min: 1,
    peak: level(PEAK.texture * 0.9, v) * tiltMakeup(s.tilt),
  });
  return rig.finish(Math.max(end, grains) + 0.05);
}

/**
 * Call (v19): the pitched half of the surface, offered to melody and texture
 * alike. A note becomes `cadence` gliding chirps, each one an oscillator
 * sweeping `glide` semitones along a curve `glideCurve` bends, with a band of
 * breath beside it — both through the same two formants, which is where the
 * character lives. `irregular` unsettles the timing and the starting pitch.
 *
 * Cadence is calls per BAR and a voice cannot see bars, so it is counted
 * against a two-second reference bar (a 4/4 bar at 120 bpm) and scaled by the
 * note's own length. The count is capped: the dial's top end is a phrase, not
 * a licence to schedule a hundred oscillators inside one note.
 *
 * Steady cost: two formants and their balance, the amp, and the patch's own
 * filter — seven nodes; two more per chirp. (The breath noise layer was
 * deleted in v0.0.88 on the owner's ruling — the whistle IS the bird.)
 */
function callVoice(ctx, destination, note, patch, d, basePeak) {
  const rig = createRig(ctx, destination, note);
  const p = patchFor(d, patch);
  const s = p ? p.source : d.source;
  const adsr = p ? p.adsr : d.adsr;
  const t = timeOf(ctx, note);
  const v = velOf(note);
  const dur = durOf(note, 1.5);
  const base = clamp(shifted(p, freqOf(note, 660)), 40, 8000);

  const hold = Math.max(0.15, dur - adsr.attack);
  const span = adsr.attack + hold;
  const out = insertFilter(rig, p, rig.out);

  const amp = rig.gain(SILENCE);
  amp.connect(out);
  // A formant is a resonance of the body, not of the note: `octave` moves the
  // pitch the chirp sweeps from and leaves these exactly where the dials put
  // them, so what a listener sets is what they hear. (The noise voices read
  // `octave` the other way round — with no pitch to move, it can only mean
  // "move the whole spectrum" — and both readings are the honest one for the
  // voice that makes them.)
  const formants = [[s.formant1, 3.5, 0.6], [s.formant2, 4.5, 0.4]].map(([freq, q, weight]) => {
    const node = rig.filter('bandpass', clamp(freq, 60, 12000), q);
    const gain = rig.gain(weight);
    node.connect(gain);
    gain.connect(amp);
    return node;
  });
  // v0.0.88: the breath layer is GONE, on the owner's ruling (his 101): the
  // whistle is the bird; a band of pink noise pulsing every call "is not a
  // natural part of a bird call, or a noise we hear in reality with that
  // duration and spacing, other than someone sawing — please just delete the
  // noise from the Call instrument and be done with it."

  // Cadence is a RATE, so it sets the gap between calls and the note's length
  // sets how many of them fit. Past the cap the phrase simply stops early
  // rather than stretching: a quick bird gives a quick phrase and then a rest,
  // it does not slow down because the note it was handed was a long one.
  const spacing = clamp(CALL_BAR / s.cadence, 0.05, 8);
  const count = clamp(Math.round(span / spacing), 1, CALL_MAX);
  // AUDIT FIX: the Release dial rings each chirp up to 16x its own length
  // (below), and with a long release at a cadence of 3 or more the tails
  // overlap the next chirps' heads, so their peaks added on the bus — 1.215
  // at velocity 1 and release 12 s, where every voice is held to 1. The
  // phrase is drawn first (the same draws in the same order, so an unpatched
  // call is byte-identical), the most chirps that ever sound at once is
  // counted, and only when that stack at full tilt would pass unity is every
  // chirp trimmed by the same factor. A trim, never a limiter: nothing moves
  // while sounding, and a phrase whose chirps stay apart is untouched.
  const ring = clamp(adsr.release / Math.max(0.05, d.adsr.release), 0.25, 16);
  const chirps = [];
  for (let i = 0; i < count; i++) {
    const at = Math.max(t, t + i * spacing + s.irregular * between(-0.35, 0.35) * spacing);
    const length = clamp(spacing * 0.55, 0.04, 1.4) * (1 + s.irregular * between(-0.3, 0.3));
    const from = clamp(base * Math.pow(2, s.irregular * between(-2, 2) / 12), 40, 9000);
    // attack 0.2 + hold 0.3 of the length, then the ringing release.
    chirps.push({ at, length, from, stop: at + length * 0.5 + length * 0.5 * ring + 0.02 });
  }
  let stacked = 1;
  for (const { at } of chirps) {
    const sounding = chirps.filter((c) => c.at <= at + 1e-9 && at < c.stop - 1e-9).length;
    if (sounding > stacked) stacked = sounding;
  }
  // The two formants' weights sum to 1 and the patch filter's trim is at most
  // 1, so a chirp reaches the bus at no more than its own peak.
  const full = level(basePeak, v);
  const peak = stacked * full * 3 > 1 ? full / (stacked * full * 3) : full;
  let end = t;
  for (const { at, length, from } of chirps) {
    const to = clamp(from * Math.pow(2, s.glide / 12), 30, 12000);
    // The curve is where the sweep is at half time: near the start pitch is a
    // slow lift into a fast one, near the arrival pitch is the other way round.
    const mid = clamp(from * Math.pow(to / from, 0.15 + 0.7 * s.glideCurve), 30, 12000);

    const osc = rig.osc(s.shape1, from, at);
    osc.frequency.setValueAtTime(from, at);
    osc.frequency.exponentialRampToValueAtTime(mid, at + length * 0.5);
    osc.frequency.exponentialRampToValueAtTime(to, at + length);
    const tone = rig.gain(SILENCE);
    osc.connect(tone);
    for (const formant of formants) {
      tone.connect(formant);
    }
    // AUDIT FIX: the Release dial was dead here — every chirp's ring was
    // derived from its own length alone, so the adsr the editor shows had
    // no effect on the tail. The ring now scales with the patch's release,
    // anchored to the voice's default so an unpatched call is byte-identical.
    // (`ring` is computed above the loop, where the stack is counted.)
    const shape = { attack: length * 0.2, hold: length * 0.3, release: length * 0.5 * ring };
    // ×3: the deleted breath layer carried most of the voice's energy (its
    // makeup gain sat it at up to twice the tone), so the bare whistle needs
    // making up to hold call's place in the mix — measured 0.0051 peak bare
    // against 0.0271 with the breath, ~0.016 with the ×3.
    const done = env(tone.gain, at, { ...shape, peak: peak * 3 });
    rig.stopAt(osc, done + 0.02);
    if (done > end) end = done;
  }

  const gate = adsrEnv(amp.gain, t, { hold, peak: 1 }, adsr);
  return rig.finish(Math.max(end, gate) + 0.05);
}

/** Call, as melody hears it: bright, quick, and at the melody track's level. */
function melodyCall(ctx, destination, note, patch) {
  return callVoice(ctx, destination, note, patch, DEFAULTS.melody.call, PEAK.melody * 0.45);
}

/** Call, as texture hears it: the same body, sitting back in the bed. */
function textureCall(ctx, destination, note, patch) {
  return callVoice(ctx, destination, note, patch, DEFAULTS.texture.call, PEAK.texture * 0.5);
}

// ---------------------------------------------------------------------------
// 4e. Arpeggiator — short tails, so 1/16 at 120 bpm still articulates
// ---------------------------------------------------------------------------

/** Soft pluck: triangle with a quick filter fall and no bite at all. */
function arpSoftPluck(ctx, destination, note, patch) {
  const rig = createRig(ctx, destination, note);
  const p = patchFor(DEFAULTS.arp.softPluck, patch);
  const t = timeOf(ctx, note);
  const f = shifted(p, freqOf(note, 440));
  const v = velOf(note);
  const dur = durOf(note, 0.25);

  const amp = rig.gain(SILENCE);
  const { node: lowpass, out: filtered } = mainFilter(rig, p, {
    type: 'lowpass', freq: f * 6, q: 1.6,
  });
  amp.connect(lowpass);
  filtered.connect(rig.out);

  const at = cutoffAt(p, f * 6);
  lowpass.frequency.setValueAtTime(at(clamp(f * (4 + 6 * v), 300, 7000)), t);
  lowpass.frequency.exponentialRampToValueAtTime(at(Math.max(f * 2, 150)), t + 0.12);

  const layers = layersFor(p, [
    { type: 'triangle', group: 'a', ratio: 1, weight: 0.6, cents: 0, spread: 0 },
    { type: 'sine', group: 'b', ratio: 2, weight: 0.12, cents: 0, spread: 1 },
  ]);
  const stack = foldBus(rig, p, amp, stackPeak(layers));
  for (const layer of layers) {
    const osc = rig.osc(layer.type, f * layer.ratio, t, layer.cents);
    const gain = rig.gain(layer.gain);
    osc.connect(gain);
    gain.connect(stack);
  }

  const decay = clamp(dur * 1.4 + 0.12, 0.16, 0.5);
  const end = struckEnv(amp.gain, t, {
    attack: 0.006, decay, hold: dur, peak: level(PEAK.arp, v),
  }, p);
  return rig.finish(end + 0.03);
}

/** Crystal: glassy FM ping, bright and short, with a highpassed tail. */
function arpCrystal(ctx, destination, note, patch) {
  const rig = createRig(ctx, destination, note);
  // FM ping: sine carrier, so source offers octave and nothing else.
  const p = patchFor(DEFAULTS.arp.crystal, patch);
  const t = timeOf(ctx, note);
  const f = shifted(p, freqOf(note, 440));
  const v = velOf(note);
  const dur = durOf(note, 0.25);

  const amp = rig.gain(SILENCE);
  const { node: highpass, out: filtered } = mainFilter(rig, p, {
    type: 'highpass', freq: 350, q: 0.7,
  });
  amp.connect(highpass);
  filtered.connect(rig.out);

  const carrier = rig.osc('sine', f, t);
  const carrierGain = rig.gain(0.65);
  carrier.connect(carrierGain);
  carrierGain.connect(amp);
  fm(rig, carrier, {
    t, freq: f, ratio: p ? p.fm.ratio : 2.01,
    index: f * (1 + 2 * v) * (p ? p.fm.depth : 1), decay: p ? p.fm.bite : 0.09,
  });

  const partial = rig.osc('sine', f * 4.01, t);
  const partialGain = rig.gain(SILENCE);
  partial.connect(partialGain);
  partialGain.connect(amp);
  struckEnv(partialGain.gain, t, {
    attack: 0.002, decay: 0.1, hold: dur, span: 0.2, peak: Math.max(0.12 * v, SILENCE * 2),
  }, p);

  const decay = clamp(dur * 1.5 + 0.15, 0.2, 0.55);
  const end = struckEnv(amp.gain, t, {
    attack: 0.003, decay, hold: dur, peak: level(PEAK.arp * 0.9, v),
  }, p);
  return rig.finish(end + 0.03);
}

/** Marimba: fundamental plus the bar's 4:1 overtone over a woody mallet tick. */
function arpMarimba(ctx, destination, note, patch) {
  const rig = createRig(ctx, destination, note);
  // A struck bar and its overtones: a partial stack, so source is octave only.
  const p = patchFor(DEFAULTS.arp.marimba, patch);
  const t = timeOf(ctx, note);
  const f = shifted(p, freqOf(note, 440));
  const v = velOf(note);
  const dur = durOf(note, 0.25);

  const amp = rig.gain(1);
  const { node: lowpass, out: filtered } = mainFilter(rig, p, {
    type: 'lowpass', freq: clamp(f * 5 + 1200 * brightness(v), 800, 7000), q: 0.8,
  });
  amp.connect(lowpass);
  filtered.connect(rig.out);

  // Low bars ring longer than high ones, as they do on the instrument.
  const life = clamp(dur * 1.4 + 0.18, 0.18, 0.6) * clamp(Math.pow(440 / f, 0.35), 0.7, 1.5);
  const peak = level(PEAK.arp * 0.85, v);
  let end = t;
  // v0.0.177: wood IS this voice's own table; the patch may pick another.
  modalTable(p, 'wood').forEach(([ratioOf, mixOf, spanOf], i) => {
    const { ratio, mix, span } = modalPartial(p, i, ratioOf, mixOf, spanOf);
    const osc = rig.osc('sine', f * ratio, t);
    const gain = rig.gain(SILENCE);
    osc.connect(gain);
    gain.connect(amp);
    const done = struckEnv(gain.gain, t, {
      attack: 0.003, decay: life * span, hold: dur, span, peak: peak * mix,
    }, p);
    if (done > end) end = done;
  });

  noiseBurst(rig, amp, {
    t, freq: clamp(f * 3.5, 700, 4000), q: 1.2, decay: 0.008, peak: 0.07 * v * strikeOf(p), attack: 0.001,
  });

  return rig.finish(end + 0.03);
}

/**
 * Muted: the comping chop. A saw and a square through a cutoff at Q 5 that
 * shuts in 60 ms, with a pick click on the front — damped, percussive and gone
 * before the next sixteenth, which is what makes a chord chart into a groove.
 */
function arpMuted(ctx, destination, note, patch) {
  const rig = createRig(ctx, destination, note);
  const p = patchFor(DEFAULTS.arp.muted, patch);
  const t = timeOf(ctx, note);
  const f = shifted(p, freqOf(note, 440));
  const v = velOf(note);
  const dur = durOf(note, 0.25);

  const amp = rig.gain(SILENCE);
  const { node: lowpass, out: filtered } = mainFilter(rig, p, { type: 'lowpass', freq: f * 7, q: 5 });
  amp.connect(lowpass);
  filtered.connect(rig.out);

  const at = cutoffAt(p, f * 7);
  lowpass.frequency.setValueAtTime(at(clamp(f * (6 + 8 * v), 400, 8000)), t);
  lowpass.frequency.exponentialRampToValueAtTime(at(Math.max(f * 2.2, 200)), t + 0.06);

  const layers = layersFor(p, [
    { type: 'sawtooth', group: 'a', ratio: 1, weight: 0.5, cents: 0, spread: 0 },
    { type: 'square', group: 'b', ratio: 1, weight: 0.2, cents: 0, spread: 1 },
  ]);
  const stack = foldBus(rig, p, amp, stackPeak(layers));
  for (const layer of layers) {
    const osc = rig.osc(layer.type, f * layer.ratio, t, layer.cents);
    const gain = rig.gain(layer.gain);
    osc.connect(gain);
    gain.connect(stack);
  }

  noiseBurst(rig, lowpass, {
    t, freq: clamp(f * 4, 600, 5000), q: 1.5, decay: 0.006, peak: 0.06 * v, attack: 0.0008,
  });

  // A resonant filter at Q 5 lifts what it passes; the trim is paid here.
  const decay = clamp(dur * 0.7 + 0.05, 0.07, 0.26);
  const end = struckEnv(amp.gain, t, {
    attack: 0.004, decay, hold: dur, peak: level(PEAK.arp * 0.8, v),
  }, p);
  return rig.finish(end + 0.03);
}

// ---------------------------------------------------------------------------
// 4c-bis. The plucked string — Karplus–Strong on an AudioWorklet
// ---------------------------------------------------------------------------

/**
 * Per AudioContext: each worklet module's load, started once and cached —
 * a Map from the module's name ('pluck', 'pulse') to its entry. `state` is
 * 'loading' until addModule settles, then 'ready' or 'failed'. A WeakMap, so
 * a closed context takes its entries with it.
 */
const WORKLETS = new WeakMap();

/**
 * The worklet string's makeup into the envelope. The kernel leaves every pluck
 * at a peak of 0.62 and never passes ±0.95 (pluck-smoke's bounded grid): this
 * brings its RMS near the fallback stack's while the worst case stays under the
 * house ceiling, 0.95 x 1.55 x the melody's 0.166 envelope peak = 0.244.
 */
const STRING_MAKEUP = 1.55;

/**
 * One Blob URL per module, each built from its kernel's own source text. The
 * kernels are fetched when a voice first asks for one, so a piece that never
 * plays one never downloads it.
 */
const KERNELS = {
  pluck: () => import('./pluck-kernel.js'),
  pulse: () => import('./pulse-kernel.js'),
  // The double bass and the acoustic kit.
  modal: () => import('./modal-band.js'),
  // The electric piano, the drawbar organ and the electric guitar.
  instruments: () => import('./instruments.js'),
};
/** The kernels that have arrived, by name. */
const kernels = {};
const workletUrls = {};

function workletUrl(name) {
  if (workletUrls[name]) return workletUrls[name];
  if (typeof Blob !== 'function' || typeof URL === 'undefined'
    || typeof URL.createObjectURL !== 'function') return null;
  workletUrls[name] = URL.createObjectURL(new Blob([kernels[name].source()], { type: 'text/javascript' }));
  return workletUrls[name];
}

/**
 * Start (once) loading the plucked string's processor into `ctx`, and say
 * whether it is ready NOW. Never throws, never awaits: a voice's play() is
 * synchronous and schedules on the audio clock, so the first note on a fresh
 * context — before addModule has resolved — plays the fallback, and every note
 * after it plays the string. Exported as preparePluckString for anything that
 * wants to warm a context ahead of the first note (it returns the promise).
 *
 * The module is served as a Blob URL made from pluck-kernel.js's own source
 * text (pluckWorkletSource), not from public/ or a bundler `?url` import: the
 * same bytes then run in dev, in the production build and under Node, and
 * engine-voices.js stays importable by the Node suites with no bundler.
 */
export function preparePluckString(ctx) {
  const entry = workletEntry(ctx, 'pluck');
  return entry ? entry.promise : Promise.resolve(false);
}

/** The same for the pulse/sync oscillator (Pulse bass, Sync lead). */
export function preparePulseOscillator(ctx) {
  const entry = workletEntry(ctx, 'pulse');
  return entry ? entry.promise : Promise.resolve(false);
}

/** The same for the band instruments (double bass, acoustic kit). */
export function prepareModalNotes(ctx) {
  const entry = workletEntry(ctx, 'modal');
  return entry ? entry.promise : Promise.resolve(false);
}

/** The same for the electric piano, the drawbar organ and the electric guitar. */
export function prepareInstruments(ctx) {
  const entry = workletEntry(ctx, 'instruments');
  return entry ? entry.promise : Promise.resolve(false);
}

function workletEntry(ctx, name) {
  if (!ctx || typeof ctx !== 'object') return null;
  let modules = WORKLETS.get(ctx);
  if (!modules) {
    modules = new Map();
    WORKLETS.set(ctx, modules);
  }
  let entry = modules.get(name);
  if (entry) return entry;
  entry = { state: 'failed', promise: Promise.resolve(false) };
  try {
    const worklet = ctx.audioWorklet;
    if (worklet && typeof worklet.addModule === 'function' && typeof AudioWorkletNode === 'function') {
      entry.state = 'loading';
      entry.promise = (kernels[name] ? Promise.resolve(kernels[name]) : KERNELS[name]())
        .then((kernel) => { kernels[name] = kernel; }, () => {
          // Not downloaded: the next note asks again.
          modules.delete(name);
          throw new Error(`the ${name} kernel did not arrive`);
        })
        .then(() => {
          const url = workletUrl(name);
          if (!url) throw new Error('no Blob URLs here');
          return worklet.addModule(url);
        })
        .then(() => { entry.state = 'ready'; return true; })
        .catch(() => { entry.state = 'failed'; return false; });
    }
  } catch {
    entry.state = 'failed';
  }
  modules.set(name, entry);
  return entry;
}

const pluckEntry = (ctx) => workletEntry(ctx, 'pluck');

const pluckReady = (ctx) => {
  const entry = pluckEntry(ctx);
  return Boolean(entry && entry.state === 'ready');
};

/**
 * The string itself, in the worklet: one AudioWorkletNode per note, silent
 * until `t` and silent again from `stop`, kept alive (and torn down) by a
 * zero-offset ConstantSource the rig tracks as the note's source. Returns
 * false — and builds nothing that would outlive the note — when the node
 * cannot be made, so the caller falls back.
 */
function workletString(ctx, rig, dest, { t, stop, f, v, s }) {
  return Boolean(workletNote(ctx, rig, dest, 'pluck', t, stop, STRING_MAKEUP, {
    processorOptions: {
      freq: f,
      damping: s.damping,
      brightness: s.brightness,
      position: s.position,
      velocity: v,
      // From Math.random, so a seeded performance seeds its strings too.
      seed: Math.floor(Math.random() * 2147483647),
    },
  }));
}

/**
 * Per AudioContext: the worklet nodes whose notes are over, kept for the next.
 * Safari frees no AudioWorkletNode while its context lives, and still visits
 * one connected to nothing every block: a new node a note cost 37% of a fast
 * core after 5,000 notes. The nodes number as many as ever sounded at once.
 * `park` goes nowhere, and a node connected only to it is not run.
 */
const KEPT = new WeakMap();

/** A node for one note: one whose last note is over, or a new one. */
function workletNode(ctx, name, channels, parameterData, note) {
  let kept = KEPT.get(ctx);
  if (!kept) KEPT.set(ctx, kept = { park: ctx.createGain() });
  const spare = kept[name + channels] ??= [];
  let node = spare.pop();
  if (node) {
    node.port.postMessage({ note });
    for (const key in parameterData) {
      const param = node.parameters.get(key);
      param.cancelScheduledValues(0);
      param.value = parameterData[key];
    }
  } else {
    node = new AudioWorkletNode(ctx, kernels[name].processor, {
      numberOfInputs: 0, // handing the kernel an input it never reads cost Safari as much as a drum
      numberOfOutputs: 1,
      outputChannelCount: [channels],
      ...(parameterData ? { parameterData } : {}),
      processorOptions: { ...note, kept: true },
    });
  }
  return {
    node,
    over(gain) {
      node.connect(kept.park);
      node.disconnect(gain);
      spare.push(node);
    },
  };
}

/**
 * One note of a kernel: a node under a source the rig can start and stop. The
 * node, or null (and nothing left behind) where it cannot be made. An
 * AudioWorkletNode has no start or stop, so a zero-offset ConstantSource is the
 * rig's source, and every stop the rig schedules (the note's end, a glide that
 * holds it longer, a cancel) reaches the processor through its port.
 */
function workletNote(ctx, rig, dest, name, start, stop, makeup, { parameterData, processorOptions, channels = 1 }) {
  let node;
  let over;
  let life;
  try {
    life = ctx.createConstantSource();
    ({ node, over } = workletNode(ctx, name, channels, parameterData, { ...processorOptions, start, stop }));
  } catch {
    return null;
  }
  life.offset.value = 0;
  if (channels > 1) rig.widen();
  const port = node.port && typeof node.port.postMessage === 'function' ? node.port : null;
  rig.track({
    start: (when) => life.start(when),
    stop(when) {
      life.stop(when);
      if (port) port.postMessage({ stop: when });
    },
    get onended() { return life.onended; },
    set onended(fn) { life.onended = fn; },
    disconnect: () => life.disconnect(),
  }, start);
  let into = dest;
  if (makeup !== 1) {
    into = rig.gain(makeup);
    into.connect(dest);
  }
  life.connect(into);
  node.connect(into);
  rig.adopt({ disconnect: () => over(into) });
  return node;
}

/**
 * The FALLBACK, for a context with no AudioWorklet (an old browser, the Node
 * suites' mocks, an addModule that failed) and for the first note on a context
 * whose worklet is still loading: the nylon voice's subtractive pluck — a
 * triangle and a saw through a lowpass that falls from bright towards the
 * fundamental, with a nail click on the front — under the same envelope, so
 * every dial still does what it says:
 *
 *   damping     the T60 the string would have had, as an exponential ring
 *   brightness  where the lowpass starts, and how loud the click is
 *   position    the triangle/saw balance: a pluck at the middle of a string
 *               cancels its even harmonics and a triangle has only odd ones,
 *               while near the bridge every harmonic speaks, as in a saw
 *
 * It is a stand-in, not a model: it cannot go inharmonic the way the string
 * does, and it says so here rather than in the editor because the editor is
 * showing the dials of the string the browser will play from the next note.
 */
function fallbackString(rig, dest, { t, f, v, s, t60 }) {
  const ring = rig.gain(1);
  ring.gain.setValueAtTime(1, t);
  ring.gain.exponentialRampToValueAtTime(1e-3, t + t60);
  ring.connect(dest);

  const lowpass = rig.filter('lowpass', f * 4, 1.2);
  lowpass.connect(ring);
  const open = clamp(f * (2 + 14 * s.brightness * (0.55 + 0.45 * v)), 200, 12000);
  const shut = Math.min(Math.max(f * 1.5, 120), open);
  lowpass.frequency.setValueAtTime(open, t);
  lowpass.frequency.exponentialRampToValueAtTime(shut, t + clamp(t60 * 0.25, 0.05, 1.5));

  const middle = (s.position - 0.05) / 0.45;
  const triangle = 0.72 * (0.3 + 0.6 * middle);
  for (const [type, weight] of [['triangle', triangle], ['sawtooth', 0.72 - triangle]]) {
    const osc = rig.osc(type, f, t);
    const gain = rig.gain(weight);
    osc.connect(gain);
    gain.connect(lowpass);
  }

  // The Double bass has a dial for the finger, 0.3 as built and nothing at 0.
  if (s.finger !== 0) noiseBurst(rig, lowpass, {
    t, colour: 'pink', freq: clamp(f * 2.5, 200, 4000), q: 1.4, decay: 0.01,
    peak: 0.05 * v * (0.5 + s.brightness) * (s.finger ?? 0.3) / 0.3, attack: 0.001,
  });
}

/**
 * Plucked string: a Karplus–Strong string (src/scripts/pluck-kernel.js) run
 * sample by sample in an AudioWorklet, so it tunes at any pitch — the 128-
 * sample floor a DelayNode feedback loop has is what kept this model out
 * until now. Signal path, both branches:
 *
 *   string → amp (the envelope) → patch filter → out
 *
 * The envelope rises in 3 ms (the excitation starts on a noise sample, and
 * nothing may start on a step), holds while the note is held — the string
 * decays on its own inside the loop — and releases over `release` when the
 * note ends, which is a hand muting the string. A held note longer than the
 * string can ring is released when the string has fallen 60 dB, so the node
 * is not kept alive for silence.
 */
function stringVoice(ctx, destination, note, patch, d, basePeak) {
  const rig = createRig(ctx, destination, note);
  const p = patchFor(d, patch);
  const s = p ? p.pluck : d.pluck;
  const t = timeOf(ctx, note);
  const f = shifted(p, freqOf(note, 440));
  const v = velOf(note);
  const dur = durOf(note, 1);
  const t60 = pluckT60(s.damping);

  const amp = rig.gain(SILENCE);
  const { node: filter, out: filtered } = mainFilter(rig, p, { type: 'lowpass', freq: 12000, q: 0.7 });
  amp.connect(filter);
  filtered.connect(rig.out);

  const end = sustainEnv(amp.gain, t, {
    attack: 0.003, hold: Math.min(dur, t60), release: d.adsr.release, peak: level(basePeak, v),
  }, p);

  const strung = pluckReady(ctx)
    && workletString(ctx, rig, amp, { t, stop: end + 0.05, f, v, s });
  if (!strung) fallbackString(rig, amp, { t, f, v, s, t60 });
  return rig.finish(end + 0.05);
}

// -- the band instruments: modal-kernel.js playing modal-models.js ----------------

const modalReady = (ctx) => workletEntry(ctx, 'modal')?.state === 'ready';

/** One note or hit in the worklet; false when the node cannot be made. */
function workletModal(ctx, rig, dest, { t, stop, makeup, ...sound }) {
  return Boolean(workletNote(ctx, rig, dest, 'modal', t, stop, 1, {
    processorOptions: { ...sound, gain: (sound.gain > 0 ? sound.gain : 1) * makeup, seed: Math.floor(Math.random() * 2147483647) },
  }));
}

/**
 * Double bass, plucked: the same path and envelope as stringVoice, with the
 * modal note where the Karplus–Strong string is. Until the worklet has loaded,
 * and where there is none, fallbackString plays. Damping scales the measured
 * ring (0.4 leaves it), Brightness tilts the harmonics by up to 6 dB an octave
 * each way (0.5 leaves them).
 *
 * The string opens itself, along a curve with no corner in it. An exponential
 * attack does nearly all its climbing in the last millisecond, and on a wave
 * this slow that was a click. Attack still sets how long it takes.
 */
function bassDouble(ctx, destination, note, patch) {
  const rig = createRig(ctx, destination, note);
  const d = DEFAULTS.bass.double;
  const p = patchFor(d, patch);
  const s = p ? p.pluck : d.pluck;
  const f = shifted(p, freqOf(note, 440));
  const v = velOf(note);
  const t = timeOf(ctx, note);
  const t60 = pluckT60(s.damping);

  const amp = rig.gain(SILENCE);
  const { node: filter, out: filtered } = mainFilter(rig, p, { type: 'lowpass', freq: 12000, q: 0.7 });
  amp.connect(filter);
  filtered.connect(rig.out);
  const open = modalReady(ctx);
  const end = sustainEnv(amp.gain, t, {
    open, attack: 0.003, hold: Math.min(durOf(note, 1), t60), release: d.adsr.release, peak: played(PEAK.bass, v, 0.7),
  }, p);

  const strung = open && workletModal(ctx, rig, amp, {
    t,
    stop: end + 0.05,
    makeup: DOUBLE_MAKEUP,
    rise: (p || d).adsr.attack + 0.003,
    ...kernels.modal.pluckedNote(kernels.modal.STRINGS.bass, {
      freq: f, velocity: v, ring: t60 / pluckT60(0.4), tone: 12 * (s.brightness - 0.5), position: s.position, finger: s.finger,
    }),
  });
  if (!strung) fallbackString(rig, amp, { t, f, v, s, t60 });
  return rig.finish(end + 0.05);
}

// -- the modelled instruments: instruments.js ------------------------------------

/** Sine waves for a stand-in: [ratio, level, seconds to fall 60 dB (held if none)]. */
function sines(rig, dest, t, f, tones) {
  for (const [ratio, weight, t60] of tones) {
    const gain = rig.gain(Math.max(weight, SILENCE));
    if (t60) {
      gain.gain.setValueAtTime(Math.max(weight, SILENCE), t);
      gain.gain.exponentialRampToValueAtTime(Math.max(weight * 1e-3, SILENCE), t + t60);
    }
    rig.osc('sine', f * ratio, t).connect(gain);
    gain.connect(dest);
  }
}

/**
 * What each modelled instrument is to the voice library: its label, class and
 * shelf, its makeup into the envelope, the envelope's own release, and any dial
 * a track sets differently.
 */
const INSTRUMENTS = {
  epiano: {
    section: 'tine', label: 'Electric piano', category: 'keys', engineType: 'physical', makeup: 1.3, release: 0.25, reverb: 0.25,
    stand: (rig, dest, { t, f, v, s }) => sines(rig, dest, t, f, [[1, 0.5, s.ring], [2, Math.min(0.4, 0.15 * s.bark * v * v), s.ring / 2]]),
  },
  drawbar: {
    section: 'organ', label: 'Drawbar organ', category: 'keys', engineType: 'physical', makeup: 0.66, release: 0.06, reverb: 0.2,
    // Under a tune the organ is a bed: the first three drawbars, the middle one eased.
    tracks: { pad: { bar513: 3, percussion: 0 } },
    stand: (rig, dest, { t, f, s }) => {
      const out = [[0.5, s.bar16], [1.5, s.bar513], [1, s.bar8], [2, s.bar4], [3, s.bar223]].map(([ratio, bar]) => [ratio, bar > 0 ? 10 ** ((bar - 8) * 0.15) : 0]);
      const total = Math.hypot(...out.map(([, a]) => a)) || 1;
      sines(rig, dest, t, f, (total > 0.01 ? out : [[1, 1]]).filter(([, a]) => a > 0).map(([ratio, a]) => [ratio, (0.6 * a) / Math.max(total, 0.01)]));
    },
  },
  electric: {
    section: 'electric', label: 'Electric guitar', category: 'plucked', engineType: 'physical', makeup: 1.2, release: 0.12, reverb: 0.2,
    stand: (rig, dest, { t, f, s }) => sines(rig, dest, t, f, [[1, 0.4, s.ring], [2, 0.25, s.ring / 2], [3, 0.12, s.ring / 3]]),
  },
};

/**
 * One note of a modelled instrument: the kernel → amp (the envelope) → patch
 * filter → out, as stringVoice. The model decays by itself, so the envelope only
 * opens in 3 ms, holds, and lets go over Release. Two channels only where the
 * model has a left and a right (a tremolo, a rotating speaker).
 *
 * Until the worklet has loaded, and where there is none, a few sine waves stand
 * in: the drawbars that are out, or the first overtones dying away.
 */
function instrumentNote(ctx, destination, note, patch, track, d, kit) {
  const rig = createRig(ctx, destination, note);
  const p = patchFor(d, patch);
  const s = (p || d)[kit.section];
  const t = timeOf(ctx, note);
  const f = shifted(p, freqOf(note, 440));
  const v = velOf(note);
  const { release } = (p || d).adsr;

  const amp = rig.gain(SILENCE);
  const { node: filter, out: filtered } = mainFilter(rig, p, { type: 'lowpass', freq: 12000, q: 0.7 });
  amp.connect(filter);
  filtered.connect(rig.out);
  const end = sustainEnv(amp.gain, t, {
    attack: 0.003, hold: Math.min(durOf(note, 1), 24), release, peak: played(PEAK[track], v, track === 'arp' ? 0.65 : 0.5),
  }, p);

  const ready = workletEntry(ctx, 'instruments')?.state === 'ready';
  if (!ready || !workletNote(ctx, rig, amp, 'instruments', t, end + 0.05, kit.makeup, {
    channels: s.tremolo > 0 || (s.rotary && s.rotary !== 'off') ? 2 : 1,
    processorOptions: { ...s, kind: kit.section, freq: f, velocity: v, tail: release + 0.05, seed: Math.floor(Math.random() * 2147483647) },
  })) kit.stand(rig, amp, { t, f, v, s });
  return rig.finish(end + 0.05);
}

/** The melody's plucked string, at the nylon guitar's level. */
function melodyString(ctx, destination, note, patch) {
  return stringVoice(ctx, destination, note, patch, DEFAULTS.melody.string, PEAK.melody * 0.92);
}

/** The arp's plucked string, at the muted comp's level. */
function arpString(ctx, destination, note, patch) {
  return stringVoice(ctx, destination, note, patch, DEFAULTS.arp.string, PEAK.arp * 0.8);
}

// ---------------------------------------------------------------------------
// 4c-ter. Pulse width and hard sync — an AudioWorklet oscillator
// ---------------------------------------------------------------------------

/**
 * The worklet oscillator's makeup into the envelope. The kernel's 50 % pulse
 * is ±0.5 and its narrowest (5 %) peaks at 0.95, never past 1
 * (pwm-sync-smoke's bounded grid); 1.25 puts a square near the fallback's
 * level while the worst case stays under the house ceiling:
 * 0.95 × 1.25 × the bass's 0.204 envelope peak = 0.242. The sync lead's saw
 * slave sits within ±0.625, so it takes 1.6 into the melody's 0.153:
 * 1 × 1.6 × 0.153 = 0.245 at the very worst (a 5 % pulse slave).
 */
const PULSE_MAKEUP = { pulse: 1.25, sync: 1.6 };

/**
 * The morph-dial shape nearest a pulse of this width, for the fallback: the
 * square at 50 %, leaning back toward the saw as the pulse narrows or widens
 * (a 5 % pulse has every harmonic, as a saw does; a square only the odd
 * ones). 3 at 50 %, 2.1 at 5 % or 95 % — a PeriodicWave from shapeWave().
 */
const pulseShape = (width) => 3 - Math.abs(2 * width - 1);

/**
 * The oscillator itself, in the worklet: one AudioWorkletNode per note
 * (processor `ambi4-pulse-osc`), its a-rate `frequency`, `width` and `ratio`
 * set from the dials through parameterData, its frequency registered with the
 * rig so a legato glide slides it. False when the node cannot be made.
 */
function workletPulse(ctx, rig, dest, { t, stop, f, mode, slave, width, ratio }) {
  const node = workletNote(ctx, rig, dest, 'pulse', t, stop, PULSE_MAKEUP[mode] || 1, {
    parameterData: { frequency: f, width, ratio },
    processorOptions: { mode, slave },
  });
  if (!node) return false;
  const params = node.parameters;
  rig.retune(params && typeof params.get === 'function' ? params.get('frequency') : null, f);
  return true;
}

/**
 * The FALLBACK, for a context with no AudioWorklet (an old browser, the Node
 * suites' mocks, an addModule that failed) and for the first note on a context
 * whose worklet is still loading. The nearest honest subtractive sound, under
 * the same envelope and filter:
 *
 *   pulse  the morph dial's shape nearest that width (pulseShape): the
 *          square at 50 %, saw-leaning toward either end. It cannot be a
 *          true 20 % pulse — no OscillatorNode can — but Width still moves it
 *          the way the real pulse's spectrum moves.
 *   sync   the slave's own shape (a saw, or the pulse's nearest shape) at the
 *          note, through a +6 dB peak at note × ratio: hard sync's tone is a
 *          resonant-sounding peak at the slave's pitch, and a peaking filter
 *          is the nearest a plain oscillator gets to one. Not a sync — the
 *          tearing sweep a moving ratio makes needs the real thing.
 */
function fallbackPulse(rig, dest, { t, f, mode, slave, width, ratio }) {
  const shape = slave === 'saw' ? 2 : pulseShape(width);
  const osc = rig.osc(shape, f, t);
  if (mode !== 'sync') {
    const gain = rig.gain(0.6);
    osc.connect(gain);
    gain.connect(dest);
    return;
  }
  const trim = rig.gain(0.5);
  const formant = rig.filter('peaking', clamp(f * ratio, 40, 16000), 1.4);
  formant.gain.value = 6;
  osc.connect(trim);
  trim.connect(formant);
  formant.connect(dest);
}

/**
 * Worklet when ready, the fallback otherwise — and first sight of a fresh
 * context starts the module loading, so the next note plays the real thing.
 * `s` is the patch's (or the defaults') Pulse & sync section.
 */
function pulseSource(ctx, rig, dest, { t, stop, f, mode, s }) {
  const slave = mode === 'sync' ? s.slave : 'pulse';
  const width = Number.isFinite(s.width) ? s.width : 0.5;
  const ratio = mode === 'sync' && Number.isFinite(s.ratio) ? s.ratio : 1;
  const entry = workletEntry(ctx, 'pulse');
  const ready = Boolean(entry && entry.state === 'ready');
  if (ready && workletPulse(ctx, rig, dest, { t, stop, f, mode, slave, width, ratio })) return;
  fallbackPulse(rig, dest, { t, f, mode, slave, width, ratio });
}

/**
 * Pulse bass: one band-limited pulse (src/scripts/pulse-kernel.js, run in an
 * AudioWorklet) under the saw bass's falling lowpass. Width is the voice:
 * off-square it has the even harmonics a square lacks — hollow at 50 %,
 * reedy and nasal toward either end. Mono legato slides it, the worklet's
 * frequency param and the fallback's oscillator alike.
 */
function bassPulse(ctx, destination, note, patch) {
  const d = DEFAULTS.bass.pulse;
  const p = patchFor(d, patch);
  const f = shifted(p, freqOf(note, 65));
  const slurred = takeOver(ctx, note, f);
  if (slurred) return slurred;

  const rig = createRig(ctx, destination, note);
  const t = timeOf(ctx, note);
  const v = velOf(note);
  const dur = durOf(note, 2);
  const s = p ? p.pulse : d.pulse;

  const amp = rig.gain(SILENCE);
  const { node: lowpass, out: filtered } = mainFilter(rig, p, { type: 'lowpass', freq: f * 6, q: 1.6 });
  amp.connect(lowpass);
  filtered.connect(rig.out);

  const at = cutoffAt(p, f * 6);
  lowpass.frequency.setValueAtTime(at(clamp(f * (5 + 9 * v), 160, 2600)), t);
  lowpass.frequency.exponentialRampToValueAtTime(at(Math.max(f * 2.4, 85)), t + 0.3);

  const attack = p ? p.adsr.attack : d.adsr.attack;
  const release = p ? p.adsr.release : d.adsr.release;
  const hold = Math.max(0.08, dur - attack);
  const peak = level(PEAK.bass * 0.85, v);
  const end = sustainEnv(amp.gain, t, { attack, hold, release, peak }, p);
  pulseSource(ctx, rig, amp, { t, stop: end + 0.05, f, mode: 'pulse', s });
  return finishSustained(rig, { amp: amp.gain, freq: f, peak, release, end, p });
}

/**
 * Sync lead: a hard-synced pair (src/scripts/pulse-kernel.js, in an
 * AudioWorklet). A master at the note resets a saw — or a pulse, at Width —
 * running Sync ratio × faster, so the pitch stays the note while the ratio
 * moves a bright, vocal peak through its harmonics. A wide-open lowpass and
 * the published ADSR (its decay and sustain included, patched or not) after
 * it; mono legato slides it.
 */
function melodySync(ctx, destination, note, patch) {
  const d = DEFAULTS.melody.sync;
  const p = patchFor(d, patch);
  const f = shifted(p, freqOf(note, 440));
  const slurred = takeOver(ctx, note, f);
  if (slurred) return slurred;

  const rig = createRig(ctx, destination, note);
  const t = timeOf(ctx, note);
  const v = velOf(note);
  const dur = durOf(note, 1);
  const s = p ? p.pulse : d.pulse;
  // The published envelope IS the unpatched one, decay and sustain included.
  const shape = p || { adsr: d.adsr };

  const amp = rig.gain(SILENCE);
  const { node: filter, out: filtered } = mainFilter(rig, p, { type: 'lowpass', freq: 6000, q: 0.7 });
  amp.connect(filter);
  filtered.connect(rig.out);

  const peak = level(PEAK.melody * 0.85, v);
  const end = adsrEnv(amp.gain, t, { hold: dur, peak }, shape.adsr);
  pulseSource(ctx, rig, amp, { t, stop: end + 0.05, f, mode: 'sync', s });
  return finishSustained(rig, { amp: amp.gain, freq: f, peak, release: shape.adsr.release, end, p: shape });
}

// ---------------------------------------------------------------------------
// 4f. Percussion — note.kind selects the drum; midi and freq are null
// ---------------------------------------------------------------------------

const KIND_TRIM = { low: 1, mid: 0.85, high: 0.5 };
const DRUM_MAKEUP = { low: 1.15, mid: 1.1, high: 1.2 };
const DOUBLE_MAKEUP = 1.6;

function kindOf(note) {
  return note.kind === 'low' || note.kind === 'high' ? note.kind : 'mid';
}

/** Soft kit: muffled kick, warm tom, brushed hat. Nothing with a transient edge. */
function percSoft(ctx, destination, note, patch) {
  const rig = createRig(ctx, destination, note);
  // A kit has one filter control for three drums: whichever damp the struck
  // kind uses is the one the patch takes over.
  const kind = kindOf(note);
  const p = patchFor(DEFAULTS.percussion.soft, patch, kind);
  const t = timeOf(ctx, note);
  const v = velOf(note);
  const dur = durOf(note, 0.25);
  const peak = level(PEAK.percussion * KIND_TRIM[kind], v);

  const amp = rig.gain(1);
  amp.connect(rig.out);
  let end = t;

  if (kind === 'low') {
    const { node: damp, out: damped } = mainFilter(rig, p, {
      type: 'lowpass', freq: 180 + 120 * v, q: 0.7,
    });
    damped.connect(amp);
    end = membrane(rig, damp, {
      t, from: 110, to: 44, bend: 0.09, attack: 0.008, decay: 0.36, peak, p, hold: dur,
    });
    // A little low thud under the tone: the beater, not the skin.
    noiseBurst(rig, damp, {
      t, colour: 'pink', type: 'lowpass', freq: 140, q: 0.7, decay: 0.05, peak: peak * 0.35,
      p, hold: dur, span: 0.14,
    });
  } else if (kind === 'mid') {
    const { node: damp, out: damped } = mainFilter(rig, p, {
      type: 'lowpass', freq: 900 + 700 * v, q: 0.8,
    });
    damped.connect(amp);
    end = membrane(rig, damp, {
      t, from: 190, to: 118, bend: 0.12, attack: 0.006, decay: 0.3, peak, p, hold: dur,
    });
    noiseBurst(rig, damp, {
      t, colour: 'pink', freq: 420, q: 1.6, decay: 0.11, peak: peak * 0.3, attack: 0.004,
      p, hold: dur, span: 0.37,
    });
  } else {
    const { node: air, out: aired } = mainFilter(rig, p, {
      type: 'highpass', freq: 5000 + 2500 * v, q: 0.7,
    });
    aired.connect(amp);
    end = noiseBurst(rig, air, {
      t, freq: 9000, q: 1.2, decay: 0.075, peak, attack: 0.004, p, hold: dur,
    });
  }

  return rig.finish(end + 0.03);
}

/**
 * Acoustic kit: a kick, a snare and a closed hi-hat (modal-models.js), in the
 * worklet. Each sound's own Decay scales its ring,
 * the kit's Pitch does what it says, and Noise is a balance: the skin alone at 0,
 * the drum as measured at 1, its noise alone at 2 (the dial reads 0 to 100%). Until the worklet has loaded, and
 * where there is none, a skin and a burst of noise stand in.
 */
function percAcoustic(ctx, destination, note, patch) {
  const rig = createRig(ctx, destination, note);
  const kind = kindOf(note);
  const d = DEFAULTS.percussion.acoustic;
  const asked = patchFor(d, patch, kind);
  // The Cutoff dial's top is no filter at all: a hat has more above it.
  const p = asked && asked.filter.cutoff >= 12000 ? { ...asked, filter: { ...asked.filter, cutoff: 18000 } } : asked;
  const own = d.perKind[kind].adsr;
  const t = timeOf(ctx, note);
  const v = velOf(note);
  const dur = durOf(note, 0.25);
  const peak = played(PEAK.percussion * KIND_TRIM[kind], v, 0.65);
  const { node: tone, out: toned } = mainFilter(rig, p, { type: 'lowpass', freq: 18000, q: 0.7 });
  toned.connect(rig.out);

  const strike = p?.strike ?? d.strike;
  if (note.buzz) {
    // The snare's wires, set off by the bass: they part a little once a cycle of its
    // note. Any deeper, or as loud as the bass's own top, and the bass sounds distorted.
    if (!modalReady(ctx)) return rig.finish(t + 0.05);
    const end = t + 0.5;
    const amp = rig.gain(SILENCE);
    amp.connect(tone);
    const loud = peak * strike.buzz;
    amp.gain.setValueAtTime(SILENCE, t);
    amp.gain.linearRampToValueAtTime(loud, t + 0.02);
    amp.gain.setTargetAtTime(0, t + 0.04, 0.11);
    const flap = rig.gain(0.5);
    flap.connect(amp);
    const rate = rig.osc('sawtooth', note.buzz, t);
    const depth = rig.gain(0.15);
    rate.connect(depth);
    depth.connect(flap.gain);
    workletModal(ctx, rig, flap, { t, stop: end, makeup: DRUM_MAKEUP.mid, ...kernels.modal.wireBuzz() });
    return rig.finish(end + 0.03);
  }
  if (modalReady(ctx)) {
    const adsr = p ? p.adsr : own;
    const hit = kernels.modal.drumHit(kind, strike);
    const ring = clamp(adsr.decay / own.decay, 0.1, 8) * hit.ring;
    const end = t + { low: 0.9, mid: 0.8, high: 0.45 }[kind] * Math.max(1, ring);
    const amp = rig.gain(SILENCE);
    amp.connect(tone);
    amp.gain.setValueAtTime(SILENCE, t);
    amp.gain.linearRampToValueAtTime(peak, t + adsr.attack);
    amp.gain.setValueAtTime(peak, end - 0.06);
    amp.gain.linearRampToValueAtTime(0, end);
    if (workletModal(ctx, rig, amp, {
      t, stop: end + 0.01, makeup: DRUM_MAKEUP[kind],
      ...kernels.modal.struckDrum(kernels.modal.DRUMS[kind], { velocity: v, pitch: transpose(p) * hit.pitch, noise: noiseLevel(p), touch: hit.noise, slope: noiseStep(p), ring, vary: strike.vary, edge: hit.edge }),
    })) return rig.finish(end + 0.03);
  }

  let end = t;
  const turn = (Math.max(noiseLevel(p) - 1, 0) * Math.PI) / 2;
  if (kind !== 'high' && noiseLevel(p) < 2) {
    // The kit has no shape dial, so a shape on the patch is not heard here either.
    const skin = p && { ...p, source: { ...p.source, shape1: d.source.shape1 } };
    end = membrane(rig, tone, {
      t, from: kind === 'low' ? 105 : 230, to: kind === 'low' ? 62 : 185, bend: 0.03, attack: own.attack, decay: own.decay,
      peak: peak * (kind === 'low' ? 1 : 0.5) * Math.cos(turn), p: skin, hold: dur,
    });
  }
  end = Math.max(end, noiseBurst(rig, tone, {
    t, freq: { low: 900, mid: 2600, high: 8500 }[kind], q: 0.7, decay: kind === 'low' ? 0.02 : own.decay, span: kind === 'low' ? 0.02 / own.decay : 1,
    // The last factor is the loudness the skin leaves as it goes.
    peak: peak * { low: 0.15, mid: 0.5, high: 1 }[kind] * Math.hypot(1, Math.sin(turn) * { low: 64, mid: 2.4, high: 0 }[kind]), attack: own.attack, p, hold: dur,
  }));
  return rig.finish(end + 0.03);
}

/** Hand drum: dum with a real pitch drop, an open slap, and a finger tick. */
function percHand(ctx, destination, note, patch) {
  const rig = createRig(ctx, destination, note);
  const kind = kindOf(note);
  const p = patchFor(DEFAULTS.percussion.hand, patch, kind);
  const t = timeOf(ctx, note);
  const v = velOf(note);
  const dur = durOf(note, 0.25);
  const peak = level(PEAK.percussion * KIND_TRIM[kind], v);

  const amp = rig.gain(1);
  // The drum's own bands are its character; a patch filter sits across the kit.
  amp.connect(insertFilter(rig, p, rig.out));
  let end = t;

  if (kind === 'low') {
    // The wide, fast bend is the hand-drum signature: a struck head detunes
    // hard and then settles.
    end = membrane(rig, amp, {
      t, from: 165, to: 72, bend: 0.075, attack: 0.005, decay: 0.45, peak, p, hold: dur,
    });
    const ring = membrane(rig, amp, {
      t, type: 'triangle', from: 264, to: 170, bend: 0.06, attack: 0.004, decay: 0.1,
      peak: peak * 0.22, p, hold: dur, span: 0.22,
    });
    if (ring > end) end = ring;
    noiseBurst(rig, amp, {
      t, colour: 'pink', freq: 900, q: 1.4, decay: 0.03, peak: peak * 0.18, attack: 0.002,
      p, hold: dur, span: 0.067,
    });
  } else if (kind === 'mid') {
    end = membrane(rig, amp, {
      t, from: 320, to: 205, bend: 0.05, attack: 0.004, decay: 0.15, peak, p, hold: dur,
    });
    const slap = noiseBurst(rig, amp, {
      t, freq: 1800 + 900 * v, q: 1.3, decay: 0.08, peak: peak * 0.55, attack: 0.002,
      p, hold: dur, span: 0.53,
    });
    if (slap > end) end = slap;
  } else {
    end = noiseBurst(rig, amp, {
      t, freq: 3400 + 1800 * v, q: 2.6, decay: 0.05, peak, attack: 0.0015, p, hold: dur,
    });
    const tick = membrane(rig, amp, {
      t, from: 900, to: 700, bend: 0.02, attack: 0.002, decay: 0.03, peak: peak * 0.3,
      p, hold: dur, span: 0.6,
    });
    if (tick > end) end = tick;
  }

  return rig.finish(end + 0.03);
}

/** Ticks: the minimal kit — filtered clicks, barely more than punctuation. */
function percTick(ctx, destination, note, patch) {
  const rig = createRig(ctx, destination, note);
  const kind = kindOf(note);
  const p = patchFor(DEFAULTS.percussion.tick, patch, kind);
  const t = timeOf(ctx, note);
  const v = velOf(note);
  const dur = durOf(note, 0.25);
  const peak = level(PEAK.percussion * KIND_TRIM[kind] * 0.8, v);

  const amp = rig.gain(1);
  amp.connect(insertFilter(rig, p, rig.out));
  let end = t;

  if (kind === 'low') {
    end = noiseBurst(rig, amp, {
      t, colour: 'pink', type: 'lowpass', freq: 240, q: 0.8, decay: 0.05, peak, attack: 0.003,
      p, hold: dur,
    });
    const body = membrane(rig, amp, {
      t, from: 96, to: 70, bend: 0.03, attack: 0.004, decay: 0.07, peak: peak * 0.7,
      p, hold: dur, span: 1.4,
    });
    if (body > end) end = body;
  } else if (kind === 'mid') {
    end = noiseBurst(rig, amp, {
      t, freq: 1100 + 700 * v, q: 6, decay: 0.035, peak, attack: 0.0015, p, hold: dur,
    });
  } else {
    end = noiseBurst(rig, amp, {
      t, type: 'highpass', freq: 7000 + 2000 * v, q: 0.8, decay: 0.022, peak, attack: 0.001,
      p, hold: dur,
    });
  }

  return rig.finish(end + 0.03);
}

/**
 * Dust: the worn kit. A short thumpy kick, a snare that is mostly a puff of
 * filtered noise over a small body, and hats kept dark and well down — the
 * sound of a kit recorded onto something that had already been used twice.
 */
function percDust(ctx, destination, note, patch) {
  const rig = createRig(ctx, destination, note);
  const kind = kindOf(note);
  const p = patchFor(DEFAULTS.percussion.dust, patch, kind);
  const t = timeOf(ctx, note);
  const v = velOf(note);
  const dur = durOf(note, 0.25);
  // The whole kit sits a shade under the others: a lo-fi kit that punches
  // through is not a lo-fi kit.
  const peak = level(PEAK.percussion * KIND_TRIM[kind] * 0.9, v);

  const amp = rig.gain(1);
  amp.connect(rig.out);
  let end = t;

  if (kind === 'low') {
    const { node: damp, out: damped } = mainFilter(rig, p, {
      type: 'lowpass', freq: 150 + 90 * v, q: 0.7,
    });
    damped.connect(amp);
    end = membrane(rig, damp, {
      t, from: 95, to: 42, bend: 0.11, attack: 0.008, decay: 0.28, peak, p, hold: dur,
    });
    noiseBurst(rig, damp, {
      t, colour: 'pink', type: 'lowpass', freq: 120, q: 0.7, decay: 0.04, peak: peak * 0.3,
      p, hold: dur, span: 0.14,
    });
  } else if (kind === 'mid') {
    const { node: damp, out: damped } = mainFilter(rig, p, {
      type: 'lowpass', freq: 3200 + 1200 * v, q: 0.7,
    });
    damped.connect(amp);
    // The snare, and it is a puff rather than a crack: a wide band of noise
    // with a long-ish fall, over a body too small to ring.
    end = noiseBurst(rig, damp, {
      t, colour: 'pink', freq: 1500, q: 0.9, decay: 0.13, peak: peak * 0.9, attack: 0.004,
      p, hold: dur,
    });
    const body = membrane(rig, damp, {
      t, from: 200, to: 150, bend: 0.05, attack: 0.005, decay: 0.08, peak: peak * 0.35,
      p, hold: dur, span: 0.62,
    });
    if (body > end) end = body;
  } else {
    const { node: damp, out: damped } = mainFilter(rig, p, {
      type: 'lowpass', freq: 4200 + 1500 * v, q: 0.7,
    });
    damped.connect(amp);
    end = noiseBurst(rig, damp, {
      t, freq: 5200, q: 0.9, decay: 0.028, peak: peak * 0.55, attack: 0.002, p, hold: dur,
    });
  }

  return rig.finish(end + 0.03);
}

/**
 * A drum machine: every sound is a circuit and none is a recording. A sine that
 * drops into a long thump with a click on its front; a clap, three quick bursts
 * and a tail, over a short body; and a hat of bright noise, shut unless its
 * stroke is tied to the next step, when it rings open until the tie ends.
 */
function percMachine(ctx, destination, note, patch) {
  const rig = createRig(ctx, destination, note);
  const kind = kindOf(note);
  const p = patchFor(DEFAULTS.percussion.machine, patch, kind);
  const t = timeOf(ctx, note);
  const v = velOf(note);
  const dur = durOf(note, 0.25);
  // Its kick is nearly as loud every time, its clap less so, and its hats are where the accents are.
  const peak = level(PEAK.percussion * { low: 1.1, mid: 1.15, high: 0.9 }[kind], v ** { low: 0.4, mid: 0.6, high: 1 }[kind]);
  const amp = rig.gain(1);
  amp.connect(insertFilter(rig, p, rig.out));
  let end = t;

  if (kind === 'low') {
    end = membrane(rig, amp, { t, from: 210, to: 50, bend: 0.06, attack: 0.002, decay: 0.34, peak, p, hold: dur });
    // What a small loudspeaker hears of the kick.
    membrane(rig, amp, { t, type: 'triangle', from: 900, to: 160, bend: 0.03, attack: 0.001, decay: 0.05, peak: peak * 0.5, p, hold: dur, span: 0.15 });
    noiseBurst(rig, amp, { t, freq: 2600, q: 0.8, decay: 0.01, peak: peak * 0.35, attack: 0.001, p, hold: dur, span: 0.03 });
  } else if (kind === 'mid') {
    // The bursts are hands a hundredth of a second apart.
    for (const [late, span, loud] of [[0, 0.08, 0.7], [0.011, 0.08, 0.8], [0.022, 1, 1]]) {
      const ends = noiseBurst(rig, amp, { t: t + late, freq: 1350, q: 1.3, decay: 0.16 * span, peak: peak * loud, attack: 0.001, p, hold: dur, span });
      if (ends > end) end = ends;
    }
    membrane(rig, amp, { t: t + 0.022, from: 240, to: 180, bend: 0.03, attack: 0.001, decay: 0.07, peak: peak * 0.4, p, hold: dur, span: 0.45 });
  } else {
    const choke = rig.gain(1);
    choke.connect(amp);
    const open = note.held === true;
    end = noiseBurst(rig, choke, { t, type: 'highpass', freq: 7600, q: 3, decay: open ? 1 : 0.045, peak: peak * (open ? 0.85 : 1), attack: 0.001, p, hold: dur, span: open ? 22 : 1 });
    if (open && end > t + dur) {
      // The next stroke shuts it.
      choke.gain.setTargetAtTime(SILENCE, t + dur, 0.008);
      end = t + dur + 0.07;
    }
  }
  return rig.finish(end + 0.03);
}

// ---------------------------------------------------------------------------
// 5. The library
// ---------------------------------------------------------------------------

export const VOICES = {
  pad: {
    warm: {
      label: 'Warm',
      play: padWarm,
      engineType: ENGINE_TYPES.pad.warm,
      defaults: DEFAULTS.pad.warm,
      controls: CONTROLS.pad.warm,
    },
    glass: {
      label: 'Glass',
      play: padGlass,
      engineType: ENGINE_TYPES.pad.glass,
      defaults: DEFAULTS.pad.glass,
      controls: CONTROLS.pad.glass,
    },
    strings: {
      label: 'Strings',
      play: padStrings,
      engineType: ENGINE_TYPES.pad.strings,
      defaults: DEFAULTS.pad.strings,
      controls: CONTROLS.pad.strings,
    },
    choir: {
      label: 'Choir',
      play: padChoir,
      engineType: ENGINE_TYPES.pad.choir,
      defaults: DEFAULTS.pad.choir,
      controls: CONTROLS.pad.choir,
    },
    polysaw: {
      label: 'Poly saw',
      play: padPolysaw,
      engineType: ENGINE_TYPES.pad.polysaw,
      defaults: DEFAULTS.pad.polysaw,
      controls: CONTROLS.pad.polysaw,
    },
  },
  bass: {
    sub: {
      label: 'Sub',
      play: bassSub,
      engineType: ENGINE_TYPES.bass.sub,
      defaults: DEFAULTS.bass.sub,
      controls: CONTROLS.bass.sub,
    },
    round: {
      label: 'Round',
      play: bassRound,
      engineType: ENGINE_TYPES.bass.round,
      defaults: DEFAULTS.bass.round,
      controls: CONTROLS.bass.round,
    },
    breath: {
      label: 'Breath',
      play: bassBreath,
      engineType: ENGINE_TYPES.bass.breath,
      defaults: DEFAULTS.bass.breath,
      controls: CONTROLS.bass.breath,
    },
    fingered: {
      label: 'Fingered',
      play: bassFingered,
      engineType: ENGINE_TYPES.bass.fingered,
      defaults: DEFAULTS.bass.fingered,
      controls: CONTROLS.bass.fingered,
    },
    sawbass: {
      label: 'Saw bass',
      play: bassSawbass,
      engineType: ENGINE_TYPES.bass.sawbass,
      defaults: DEFAULTS.bass.sawbass,
      controls: CONTROLS.bass.sawbass,
    },
    acid: {
      label: 'Squelch',
      play: bassAcid,
      engineType: ENGINE_TYPES.bass.acid,
      defaults: DEFAULTS.bass.acid,
      controls: CONTROLS.bass.acid,
    },
    upright: {
      label: 'Upright',
      play: bassUpright,
      engineType: ENGINE_TYPES.bass.upright,
      defaults: DEFAULTS.bass.upright,
      controls: CONTROLS.bass.upright,
    },
    pulse: {
      label: 'Pulse bass',
      play: bassPulse,
      engineType: ENGINE_TYPES.bass.pulse,
      defaults: DEFAULTS.bass.pulse,
      controls: CONTROLS.bass.pulse,
      // Opt-in: the engine's voice wander never draws it (no stock genre
      // or preset names it either), so every shipped piece sounds as it did.
      optIn: true,
    },
    double: {
      label: 'Double bass',
      play: bassDouble,
      engineType: ENGINE_TYPES.bass.double,
      defaults: DEFAULTS.bass.double,
      controls: CONTROLS.bass.double,
      // Opt-in: the engine's voice wander never draws it.
      optIn: true,
    },
  },
  melody: {
    pluck: {
      label: 'Pluck',
      play: melodyPluck,
      engineType: ENGINE_TYPES.melody.pluck,
      defaults: DEFAULTS.melody.pluck,
      controls: CONTROLS.melody.pluck,
    },
    bell: {
      label: 'Bell',
      play: melodyBell,
      engineType: ENGINE_TYPES.melody.bell,
      defaults: DEFAULTS.melody.bell,
      controls: CONTROLS.melody.bell,
    },
    flute: {
      label: 'Flute',
      play: melodyFlute,
      engineType: ENGINE_TYPES.melody.flute,
      defaults: DEFAULTS.melody.flute,
      controls: CONTROLS.melody.flute,
    },
    keys: {
      label: 'Keys',
      play: melodyKeys,
      engineType: ENGINE_TYPES.melody.keys,
      defaults: DEFAULTS.melody.keys,
      controls: CONTROLS.melody.keys,
    },
    call: {
      label: 'Call',
      play: melodyCall,
      engineType: ENGINE_TYPES.melody.call,
      defaults: DEFAULTS.melody.call,
      controls: CONTROLS.melody.call,
    },
    tines: {
      label: 'Tines',
      play: melodyTines,
      engineType: ENGINE_TYPES.melody.tines,
      defaults: DEFAULTS.melody.tines,
      controls: CONTROLS.melody.tines,
    },
    nylon: {
      label: 'Nylon guitar',
      play: melodyNylon,
      engineType: ENGINE_TYPES.melody.nylon,
      defaults: DEFAULTS.melody.nylon,
      controls: CONTROLS.melody.nylon,
    },
    tape: {
      label: 'Worn keys',
      play: melodyTape,
      engineType: ENGINE_TYPES.melody.tape,
      defaults: DEFAULTS.melody.tape,
      controls: CONTROLS.melody.tape,
    },
    stab: {
      label: 'Organ stab',
      play: melodyStab,
      engineType: ENGINE_TYPES.melody.stab,
      defaults: DEFAULTS.melody.stab,
      controls: CONTROLS.melody.stab,
      // Opt-in since v0.0.316. Requirement: the organ stab must not turn up
      // uninvited, because it sounds jarring in most genres. It was heard in
      // Synthwave, which never names it: the melody's voice wander drew it. No stock genre or
      // preset names it now (Deep House's lead moved to tines) and the wander
      // never lands on it. Retired since 27.0 beta 35; stored pieces and share
      // links name it.
      optIn: true,
    },
    additive: {
      label: 'Additive',
      play: melodyAdditive,
      engineType: ENGINE_TYPES.melody.additive,
      defaults: DEFAULTS.melody.additive,
      controls: CONTROLS.melody.additive,
      // Opt-in, as above.
      optIn: true,
    },
    string: {
      label: 'Plucked string',
      play: melodyString,
      engineType: ENGINE_TYPES.melody.string,
      defaults: DEFAULTS.melody.string,
      controls: CONTROLS.melody.string,
      // Opt-in: the engine's voice wander never draws it (no stock genre
      // or preset names it either), so every shipped piece sounds as it did.
      optIn: true,
    },
    sync: {
      label: 'Sync lead',
      play: melodySync,
      engineType: ENGINE_TYPES.melody.sync,
      defaults: DEFAULTS.melody.sync,
      controls: CONTROLS.melody.sync,
      // Opt-in, as above.
      optIn: true,
    },
  },
  texture: {
    sparkle: {
      label: 'Sparkle',
      play: textureSparkle,
      engineType: ENGINE_TYPES.texture.sparkle,
      defaults: DEFAULTS.texture.sparkle,
      controls: CONTROLS.texture.sparkle,
    },
    grains: {
      label: 'Grains',
      play: textureGrains,
      engineType: ENGINE_TYPES.texture.grains,
      defaults: DEFAULTS.texture.grains,
      controls: CONTROLS.texture.grains,
    },
    chimes: {
      label: 'Chimes',
      play: textureChimes,
      engineType: ENGINE_TYPES.texture.chimes,
      defaults: DEFAULTS.texture.chimes,
      controls: CONTROLS.texture.chimes,
    },
    wash: {
      label: 'Wash',
      play: textureWash,
      engineType: ENGINE_TYPES.texture.wash,
      defaults: DEFAULTS.texture.wash,
      controls: CONTROLS.texture.wash,
    },
    colour: {
      label: 'Coloured noise',
      play: textureColour,
      engineType: ENGINE_TYPES.texture.colour,
      defaults: DEFAULTS.texture.colour,
      controls: CONTROLS.texture.colour,
    },
    cloud: {
      label: 'Grain cloud',
      play: textureCloud,
      engineType: ENGINE_TYPES.texture.cloud,
      defaults: DEFAULTS.texture.cloud,
      controls: CONTROLS.texture.cloud,
    },
    call: {
      label: 'Call',
      play: textureCall,
      engineType: ENGINE_TYPES.texture.call,
      defaults: DEFAULTS.texture.call,
      controls: CONTROLS.texture.call,
    },
  },
  arp: {
    softPluck: {
      label: 'Soft pluck',
      play: arpSoftPluck,
      engineType: ENGINE_TYPES.arp.softPluck,
      defaults: DEFAULTS.arp.softPluck,
      controls: CONTROLS.arp.softPluck,
    },
    crystal: {
      label: 'Crystal',
      play: arpCrystal,
      engineType: ENGINE_TYPES.arp.crystal,
      defaults: DEFAULTS.arp.crystal,
      controls: CONTROLS.arp.crystal,
    },
    marimba: {
      label: 'Marimba',
      play: arpMarimba,
      engineType: ENGINE_TYPES.arp.marimba,
      defaults: DEFAULTS.arp.marimba,
      controls: CONTROLS.arp.marimba,
    },
    muted: {
      label: 'Muted comp',
      play: arpMuted,
      engineType: ENGINE_TYPES.arp.muted,
      defaults: DEFAULTS.arp.muted,
      controls: CONTROLS.arp.muted,
    },
    string: {
      label: 'Plucked string',
      play: arpString,
      engineType: ENGINE_TYPES.arp.string,
      defaults: DEFAULTS.arp.string,
      controls: CONTROLS.arp.string,
      // Opt-in: the engine's voice wander never draws it (no stock genre
      // or preset names it either), so every shipped piece sounds as it did.
      optIn: true,
    },
  },
  percussion: {
    soft: {
      label: 'Soft kit',
      play: percSoft,
      engineType: ENGINE_TYPES.percussion.soft,
      defaults: DEFAULTS.percussion.soft,
      controls: CONTROLS.percussion.soft,
    },
    hand: {
      label: 'Hand drum',
      play: percHand,
      engineType: ENGINE_TYPES.percussion.hand,
      defaults: DEFAULTS.percussion.hand,
      controls: CONTROLS.percussion.hand,
    },
    tick: {
      label: 'Ticks',
      play: percTick,
      engineType: ENGINE_TYPES.percussion.tick,
      defaults: DEFAULTS.percussion.tick,
      controls: CONTROLS.percussion.tick,
    },
    dust: {
      label: 'Worn kit',
      play: percDust,
      engineType: ENGINE_TYPES.percussion.dust,
      defaults: DEFAULTS.percussion.dust,
      controls: CONTROLS.percussion.dust,
    },
    acoustic: {
      label: 'Acoustic kit',
      play: percAcoustic,
      engineType: ENGINE_TYPES.percussion.acoustic,
      defaults: DEFAULTS.percussion.acoustic,
      controls: CONTROLS.percussion.acoustic,
      // Opt-in: the engine's voice wander never draws it.
      optIn: true,
    },
    machine: {
      label: 'Drum machine',
      play: percMachine,
      engineType: ENGINE_TYPES.percussion.machine,
      defaults: DEFAULTS.percussion.machine,
      controls: CONTROLS.percussion.machine,
      // Opt-in: the engine's voice wander never draws it.
      optIn: true,
    },
  },
};

// The modelled instruments, on the three tracks that play them. All opt-in: the
// voice wander never draws one, so no shipped piece changes.
for (const [id, kit] of Object.entries(INSTRUMENTS)) {
  for (const track of ['melody', 'pad', 'arp']) {
    const defaults = {
      source: { osc1: 'sine', osc2: null, shape1: 0, shape2: null, mix: 0, detune: 0, octave: 0 },
      filter: { type: 'lowpass', cutoff: 12000, q: 0.7, envAmount: 0 },
      adsr: { attack: 0.003, decay: 0.01, sustain: 1, release: kit.release },
      sends: { reverb: kit.reverb, delay: 0 },
      [kit.section]: { ...Object.fromEntries(Object.entries(INSTRUMENT_DIALS[kit.section]).map(([key, [value]]) => [key, value])), ...kit.tracks?.[track] },
    };
    VOICES[track][id] = {
      label: kit.label,
      play: (ctx, destination, note, patch) => instrumentNote(ctx, destination, note, patch, track, defaults, kit),
      engineType: kit.engineType,
      defaults,
      controls: Object.freeze({ source: ['octave'], [kit.section]: true, filter: ['type', 'cutoff', 'q'], adsr: true, sends: true }),
      optIn: true,
      category: kit.category,
    };
  }
}

/**
 * v0.0.158 (his 135): what the detune dial actually IS, per voice, so the
 * editor can say so instead of one label covering three mechanisms.
 *
 * - 'pair' — a genuine two-oscillator voice. The layer spreads are normalised
 *   so the dial value IS the gap between osc 1 and osc 2, in cents, sign and
 *   all (voices-smoke MEASURES this: render at dial D, read the two layers'
 *   cents off the graph, the difference must be exactly D). With osc 2 off
 *   there is no gap to set, so the editor hides the dial — his 117 instinct,
 *   now true by construction.
 * - 'stack' — a unison stack (the eighties saw is five saws spread apart).
 *   The dial scales the width of the whole field; the conventional name is
 *   unison detune or SPREAD, and the editor keeps that name. Not chorus:
 *   chorus is delayed modulated copies, a different mechanism.
 * - 'scatter' — no oscillator pair at all: glass's partial jitter, bell's
 *   beating partial, chimes' tube scatter. Spread again, per-note.
 */
const DETUNE_MODES = {
  pair: [
    ['pad', 'choir'],
    ['bass', 'sub'], ['bass', 'round'], ['bass', 'fingered'],
    ['bass', 'sawbass'], ['bass', 'upright'],
    ['melody', 'pluck'], ['melody', 'nylon'], ['melody', 'tape'],
    ['arp', 'softPluck'], ['arp', 'muted'],
  ],
  stack: [['pad', 'warm'], ['pad', 'strings'], ['pad', 'polysaw']],
  scatter: [['pad', 'glass'], ['melody', 'bell'], ['texture', 'chimes']],
};
for (const [mode, pairs] of Object.entries(DETUNE_MODES)) {
  for (const [track, id] of pairs) VOICES[track][id].detuneMode = mode;
}

// ---------------------------------------------------------------------------
// 6. New… — categories and starting patches (TODO "Factory, edited and your
//    own", step 3: the New… half)
// ---------------------------------------------------------------------------

/**
 * What a listener would call each voice — the shelf it sits on in the New…
 * chooser's Instrument door. The order here IS the order the door lists its
 * headings in; a category no voice of a track uses simply has no heading
 * there (no brass voice exists yet, and the list does not pretend one does).
 *
 * The test is what an ear names, not how the voice is built: Upright is a
 * plucked string even though it is subtractive underneath; Bell, Chimes and
 * Marimba are struck tuned objects (mallets) whether FM or modal makes them;
 * a synth is a sound that only exists on a synthesiser. `nature` is the
 * birdsong the Call voices make; `drums` is every kit.
 */
export const VOICE_CATEGORIES = Object.freeze([
  'keys', 'wind', 'brass', 'strings', 'plucked', 'mallets', 'voice', 'synth', 'noise', 'nature', 'drums',
]);

export const CATEGORY_LABELS = Object.freeze({
  keys: 'Keys',
  wind: 'Wind',
  brass: 'Brass',
  strings: 'Strings',
  plucked: 'Plucked',
  mallets: 'Mallets and bells',
  voice: 'Voices',
  synth: 'Synth',
  noise: 'Noise and texture',
  nature: 'Nature',
  drums: 'Drums',
});

const CATEGORIES = {
  pad: { warm: 'synth', glass: 'synth', strings: 'strings', choir: 'voice', polysaw: 'synth' },
  bass: {
    sub: 'synth', round: 'synth', breath: 'synth', fingered: 'plucked', sawbass: 'synth',
    acid: 'synth', upright: 'plucked', double: 'plucked', pulse: 'synth',
  },
  melody: {
    pluck: 'synth', bell: 'mallets', flute: 'wind', keys: 'keys', call: 'nature', tines: 'keys',
    nylon: 'plucked', tape: 'keys', stab: 'keys', additive: 'synth', string: 'plucked', sync: 'synth',
  },
  texture: {
    sparkle: 'synth', grains: 'noise', chimes: 'mallets', wash: 'noise', colour: 'noise',
    cloud: 'noise', call: 'nature',
  },
  arp: { softPluck: 'synth', crystal: 'synth', marimba: 'mallets', muted: 'plucked', string: 'plucked' },
  percussion: { soft: 'drums', hand: 'drums', tick: 'drums', dust: 'drums', acoustic: 'drums', machine: 'drums' },
};
for (const [track, bank] of Object.entries(CATEGORIES)) {
  for (const [id, category] of Object.entries(bank)) {
    if (VOICES[track]?.[id]) VOICES[track][id].category = category;
  }
}

const BAND = new Set([VOICES.bass.double, VOICES.percussion.acoustic]);

/** Load what these tracks' voices play from, before a note asks: a promise, or null for nothing to load. */
export function prepareVoices(ctx, tracks, from) {
  // A piece moving from one context to another takes every kernel with it.
  if (from) return Promise.all([...(WORKLETS.get(from)?.keys() || [])].map((name) => workletEntry(ctx, name)?.promise));
  const wanted = Object.entries(tracks || {})
    .filter(([, spec]) => spec && spec.state !== 'off').map(([track, spec]) => VOICES[track]?.[spec.voice]);
  const loads = [['modal', (voice) => BAND.has(voice)], ['instruments', (voice) => instrumentOf(voice?.defaults)]]
    .filter(([name, plays]) => wanted.some(plays) && workletEntry(ctx, name)?.state !== 'ready')
    .map(([name]) => workletEntry(ctx, name)?.promise);
  return loads.length ? Promise.all(loads) : null;
}
