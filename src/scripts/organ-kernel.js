/**
 * organ-kernel.js: a tonewheel organ with drawbars, its percussion, its key
 * contacts, its scanner chorus and its rotating speaker, as the machine it is.
 *
 * Nine drawbars bring in nine sine waves, and every key plays the same wheels:
 * the wheels never stop, so a note's phase belongs to the clock and not to the
 * key, and a wheel above the highest or below the lowest is the one an octave
 * inside. Each key closes nine contacts, never quite together: that ragged few
 * milliseconds is the key click. The speaker is a horn and a drum turning
 * opposite ways, each heard as a path growing longer and shorter (the pitch
 * moves) and a mouth turning towards and away (the level and the top move).
 *
 * Pure DSP, no Web Audio, so Node measures the bytes the browser plays. The
 * worklet is built from the SOURCE TEXT of `createOrganNote` (note-processor.js):
 * it may read nothing outside its own body.
 *
 * Built from the published workings of the instrument (the drawbars' pitches and
 * 3 dB steps, the 91 wheels, a scanner of about 7 turns a second, a horn of
 * about 0.8 and 6.7 turns a second), not fitted to a recording: no recording of
 * one with a licence this project accepts was found.
 *
 * `options`: sampleRate, seed, freq, velocity (it moves the click only: an organ
 * key has no touch), time (the clock at the first sample), and the dials:
 *   bar16 .. bar1  the drawbars, 0 (in) to 8 (out), 3 dB a step
 *   percussion     level of the struck harmonic
 *   percussionHarmonic  '2nd' (an octave up) or '3rd' (a twelfth up)
 *   percussionRing seconds it takes to fall 60 dB
 *   click          the key contacts, clean to ragged
 *   leakage        how much of the wheels not asked for is heard anyway
 *   chorus         the scanner: straight at 0, chorus in the middle, vibrato at 1
 *   rotary         'off', 'slow' or 'fast'
 *   rotaryDepth    how close the microphones are to the speaker
 *   drive          how hard the valve amplifier is pushed
 *   variation      how unlike one another the wheels, and the key strokes, are
 */
export function createOrganNote(options) {
  const o = options || {};
  const sr = o.sampleRate > 3000 ? o.sampleRate : 48000;
  const num = (v, d, lo, hi) => Math.min(hi, Math.max(lo, Number.isFinite(v) ? v : d));
  let seed = (Number.isFinite(o.seed) ? Math.floor(o.seed) : 1) >>> 0;
  const random = () => {
    seed = (seed + 0x6D2B79F5) >>> 0;
    let t = seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const f = num(o.freq, 261.63, 16, sr * 0.4);
  const v = num(o.velocity, 0.7, 0, 1);
  const time = num(o.time, 0, 0, 1e9);
  const vary = num(o.variation, 0, 0, 1);

  // -- the wheels this key plays: [semitones above the key, drawbar].
  const pulls = [[-12, o.bar16], [7, o.bar513], [0, o.bar8], [12, o.bar4], [19, o.bar223], [24, o.bar2], [28, o.bar135], [31, o.bar113], [36, o.bar1]];
  const click = num(o.click, 0.3, 0, 1);
  const leak = num(o.leakage, 0, 0, 1) * 0.02;
  const count = pulls.length + 1;
  const hz = new Float64Array(count);
  const amp = new Float64Array(count);
  const opens = new Int32Array(count);
  const wheel = (semitones) => {
    let w = f * Math.pow(2, semitones / 12);
    while (w > 5925) w /= 2;
    while (w < 32) w *= 2;
    return w;
  };
  // The wheels were set by hand too: the same one is always the same.
  const own = (w) => {
    const s = Math.sin(Math.round(12 * Math.log2(w / 440)) * 12.9898) * 43758.5453;
    return 2 * (s - Math.floor(s)) - 1;
  };
  let total = 0;
  pulls.forEach(([semitones, pull], i) => {
    const step = num(pull, 0, 0, 8);
    hz[i] = wheel(semitones);
    const level = step > 0 ? Math.pow(10, (-3 * (8 - step)) / 20) * Math.min(1, step) : 0;
    amp[i] = Math.max(level, leak) * Math.pow(10, (vary * 2.5 * own(hz[i])) / 20);
    total += amp[i] * amp[i];
    opens[i] = Math.floor(random() * (0.0005 + 0.006 * click) * sr);
  });
  // The percussion borrows a drawbar's wheel through an envelope of its own.
  hz[9] = wheel(o.percussionHarmonic === '2nd' ? 12 : 19);
  amp[9] = 1.4 * num(o.percussion, 0, 0, 1);
  opens[9] = 0;
  const ring = Math.exp(-6.9078 / (num(o.percussionRing, 0.5, 0.05, 4) * sr));
  // Above the E over middle C the wheels are the horn's alone, which spends half its
  // turn facing away: without this the top keys come out 4 dB under the rest.
  const turned = o.rotary === 'slow' || o.rotary === 'fast' ? num(o.rotaryDepth, 0.5, 0, 1) : 0;
  const lift = 1 + 0.5 * turned * Math.min(1, Math.max(0, Math.log2(f / 330) / 1.2));
  // As loud whatever is pulled out: a stop changes the colour, Level the level.
  const scale = (0.5 * lift) / Math.sqrt(total + 0.35 * amp[9] * amp[9] + 1e-4);
  // A contact closing on a wheel in mid-swing is a step; here it takes from
  // 2.5 ms (no click) down to 0.4 ms, so it is steep and never a step.
  const close = 1 - Math.exp(-1 / ((0.0025 - 0.0021 * click) * sr));

  // -- the rest of the machine.
  const drive = num(o.drive, 0, 0, 1);
  const push = 1 + 5 * drive * drive;
  const bias = 0.25 * drive;
  const flat = Math.tanh(bias);
  const makeup = 1 / (push * (1 - flat * flat)) + (1 - 1 / push) * 0.45;
  const scan = num(o.chorus, 0, 0, 1);
  const dry = Math.min(1, 2 - 2 * scan);
  const wet = Math.min(1, 2 * scan);
  const spin = o.rotary === 'slow' ? 0.8 : o.rotary === 'fast' ? 6.7 : 0;
  const near = turned;
  const cabinet = o.rotary === 'slow' || o.rotary === 'fast';
  const TWO = 2 * Math.PI;

  const SIZE = 1024; // 21 ms at 48 kHz: more than the scanner or the horn needs
  const line = new Float64Array(SIZE);
  const horn = new Float64Array(SIZE);
  const read = (buf, at, back) => {
    const p = at - back;
    const i = Math.floor(p);
    const frac = p - i;
    return buf[i & (SIZE - 1)] * (1 - frac) + buf[(i + 1) & (SIZE - 1)] * frac;
  };
  const split = 1 - Math.exp((-TWO * 800) / sr);
  const throat = 1 - Math.exp((-TWO * 5200) / sr);
  const behind = 1 - Math.exp((-TWO * 1600) / sr);

  // What moves: a wheel each (a rotating pair and its contact), then the rest.
  const re = new Float64Array(count);
  const im = new Float64Array(count);
  const co = new Float64Array(count);
  const si = new Float64Array(count);
  const shut = new Float64Array(count);
  for (let i = 0; i < count; i++) {
    const w = (TWO * hz[i]) / sr;
    const phase = (TWO * hz[i] * time) % TWO;
    re[i] = Math.sin(phase); im[i] = Math.cos(phase);
    co[i] = Math.cos(w); si[i] = Math.sin(w);
  }
  const s = new Float64Array(8); // drum1 drum2 throat behindL behindR percussion bounce tick
  s[5] = 1; s[6] = click * (0.4 + 0.6 * v) * 0.5;
  const bounceFall = Math.exp(-1 / (0.0022 * sr));
  let n = 0;
  let mix = new Float64Array(128);

  /** Write the next samples of the note into left[from..to) and right (or not). */
  const run = (left, from, to, right) => {
    // One wheel at a time over the samples; one nobody hears is not turned.
    if (mix.length < to - from) mix = new Float64Array(to - from);
    for (let i = from; i < to; i++) mix[i - from] = 0;
    for (let k = 0; k < count; k++) {
      if (!amp[k]) continue;
      const c = co[k]; const d = si[k]; const level = amp[k]; const open = opens[k] - n;
      const fade = k === 9 ? ring : 1;
      let a = re[k]; let b = im[k]; let on = shut[k]; let e = k === 9 ? s[5] : 1;
      for (let i = 0; i < to - from; i++) {
        const r = a * c + b * d;
        b = b * c - a * d;
        a = r;
        if (i >= open) {
          on += (1 - on) * close;
          mix[i] += r * level * on * e;
        }
        e *= fade;
      }
      re[k] = a; im[k] = b; shut[k] = on;
      if (k === 9) s[5] = e;
    }
    for (let i = from; i < to; i++) {
      let x = mix[i - from] * scale;
      if (s[6] > 1e-5) {
        // The contacts bounce: a tick with no bottom to it.
        const white = random() * 2 - 1;
        x += (white - s[7]) * s[6] * Math.min(1, n / 24) * 0.25;
        s[7] = white;
        s[6] *= bounceFall;
      }
      const t = time + n / sr;
      line[n & (SIZE - 1)] = x;
      if (wet > 0) x = 0.5 * (dry * x + wet * read(line, n, (0.0011 + 0.00045 * Math.sin(TWO * 6.87 * t)) * sr)) * (2 / Math.sqrt(dry * dry + wet * wet + dry * wet));
      if (drive > 0) x = (Math.tanh(push * x + bias) - flat) * makeup;
      let l = x;
      let r = x;
      if (cabinet) {
        s[0] += (x - s[0]) * split;
        s[1] += (s[0] - s[1]) * split;
        const low = s[1];
        s[2] += (x - low - s[2]) * throat;
        horn[n & (SIZE - 1)] = s[2];
        const a = TWO * spin * t;
        const b = -TWO * spin * 0.86 * t;
        const l0 = Math.cos(a); const r0 = Math.cos(a - 2.1);
        const hl = read(horn, n, (0.0011 - 0.00055 * near * l0) * sr);
        const hr = read(horn, n, (0.0011 - 0.00055 * near * r0) * sr);
        // Facing away the horn is quieter, and its top is gone first.
        s[3] += (hl - s[3]) * behind;
        s[4] += (hr - s[4]) * behind;
        const fl = 0.5 + 0.5 * l0; const fr = 0.5 + 0.5 * r0;
        l = low * (1 - 0.3 * near * (0.5 - 0.5 * Math.cos(b))) + s[3] + (hl - s[3]) * (1 - 0.8 * near * (1 - fl)) - near * 0.45 * (1 - fl) * s[3];
        r = low * (1 - 0.3 * near * (0.5 - 0.5 * Math.cos(b - 2.1))) + s[4] + (hr - s[4]) * (1 - 0.8 * near * (1 - fr)) - near * 0.45 * (1 - fr) * s[4];
      }
      if (right) { left[i] = l; right[i] = r; } else left[i] = 0.5 * (l + r);
      n += 1;
    }
  };
  return { run };
}
