/**
 * electric-kernel.js: a clean electric guitar, as the machine it is. A pick
 * pulls one string aside somewhere along its length and lets go; every overtone
 * of the string then dies at its own rate, the high ones first; a magnetic
 * pickup under one point of the string hears each overtone by how far the
 * string moves there; the lead and the tone knob round off the top; a valve
 * amplifier flattens the loudest peaks; a paper loudspeaker has the last word.
 *
 * A guitar has six strings, and each pitch is played on the string that puts it
 * nearest the nut, as a hand would, so where along the string the pick and the
 * pickup fall changes from note to note. The pitch is steady: no bend and no
 * vibrato.
 *
 * Pure DSP, no Web Audio, so Node measures the bytes the browser plays. The
 * worklet is built from the SOURCE TEXT of `createElectricNote`
 * (note-processor.js): it may read nothing outside its own body.
 *
 * `options`: sampleRate, seed, freq, velocity (0..1), and the dials:
 *   pick      where the open string is picked, a fraction of it from the bridge
 *   pickup    where the pickup is, the same way
 *   hardness  how small and hard the pick is: a thumb to a thin plectrum, kHz
 *   ring      seconds the string's low overtones take to fall 60 dB at A3
 *   strings   how much faster the high overtones die: new roundwound to old flat
 *   tone      the tone knob: where the pickup's own treble ends, Hz
 *   noise     the scrape of the pick
 *   drive     how hard the amplifier is pushed
 *   cabinet   how much of the loudspeaker is in the sound: none is the bare lead
 *   bass, treble  dB, the tone controls, ahead of the amplifier's valve
 *   variation how unlike one another two strokes are
 *
 * The dials' defaults were set by MEASUREMENT with the amplifier and speaker
 * out of the way: fitted, by sample-match.js's ruler, to the pickup's signal of
 * an archtop guitar, Karoryfer Samples' Shinyguitar,
 * https://github.com/sfzinstruments/karoryfer.shinyguitar (CC0). The amplifier
 * and the speaker are from published curves, not fitted. No recording is in the
 * app or is needed to play it.
 *
 * What is not a dial: how the brightness and the ring change along the
 * neck and with touch, the string's stiffness, its two rates of decay, the lead's
 * resonance and the scrape's own length and colour. They describe the
 * instrument, not a sound of it.
 */
export function createElectricNote(options) {
  const o = options || {};
  const sr = o.sampleRate > 3000 ? o.sampleRate : 48000;
  const num = (v, d) => (Number.isFinite(v) ? v : d);
  let seed = (Number.isFinite(o.seed) ? Math.floor(o.seed) : 1) >>> 0;
  const random = () => {
    seed = (seed + 0x6D2B79F5) >>> 0;
    let t = seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const f = Math.min(Math.max(num(o.freq, 220), 20), sr * 0.4);
  const v = Math.min(1, Math.max(0.02, num(o.velocity, 0.7)));
  const vary = num(o.variation, 0);
  const luck = () => vary * (random() + random() - 1);
  const TWO = 2 * Math.PI;

  // -- the string: the highest open one at or below the note.
  let open = 82.41;
  for (const s of [82.41, 110, 146.83, 196, 246.94, 329.63]) if (s <= f * 1.01) open = s;
  const fretted = Math.max(1, f / open);
  const wound = open < 190 ? 1 : 0;
  const where = (x) => Math.min(0.5, Math.max(0.01, x * fretted));
  const pick = where(num(o.pick, 0.15) * (1 + 0.5 * luck()));
  const pickup = where(num(o.pickup, 0.25));
  const hard = num(o.hardness, 3) * 1000 * Math.max(v, 0.15) ** 2 * Math.pow(2, 0.8 * luck());
  const octaves = Math.log2(f / 220);
  const ring = num(o.ring, 8) * Math.pow(2, -0.472 * octaves);
  const dull = num(o.strings, 0.3);
  const stiff = 0.00001 * (wound ? 1 : 0.6);

  // -- the modes: each a rotating pair, its level the sum of two decays (the
  // string swings two ways at once, and the bridge takes one of them sooner).
  const most = Math.min(48, Math.floor((sr * 0.42) / f));
  const co = new Float64Array(most); const si = new Float64Array(most);
  const re = new Float64Array(most); const im = new Float64Array(most);
  const e1 = new Float64Array(most); const e2 = new Float64Array(most);
  const k1 = new Float64Array(most); const k2 = new Float64Array(most);
  const share = 0.776;
  const quick = 0.259;
  const blunt = (x) => (x < 0 ? -1 : 1) * Math.hypot(x, 0.0469);
  let count = 0;
  let total = 0;
  const cents = 1.5 * luck();
  for (let n = 1; n <= most; n++) {
    const hz = f * n * Math.sqrt((1 + stiff * n * n) / (1 + stiff)) * Math.pow(2, cents / 1200);
    if (hz > sr * 0.42) break;
    // Pulled aside to a corner: 1/n in what the pickup hears (it hears speed).
    // Neither the pick nor the magnet is a point, so no overtone is wholly missed.
    const a = (blunt(Math.sin(n * Math.PI * pick)) / n / Math.max(0.05, Math.sin(Math.PI * pick)))
      * blunt(Math.sin(n * Math.PI * pickup))
      * Math.exp(-Math.pow(hz / hard, 0.609))
      * Math.pow(10, (vary * 3 * (random() + random() - 1)) / 20);
    if (Math.abs(a) < 1e-6) continue;
    const rate = 6.9078 / ring + dull * Math.pow(hz / 1000, 0.3) * Math.pow(n, 1.64) * 6;
    const w = (TWO * hz) / sr;
    co[count] = Math.cos(w); si[count] = Math.sin(w);
    re[count] = 0; im[count] = 1;
    e1[count] = a * share; e2[count] = a * (1 - share);
    k1[count] = Math.exp(-rate / quick / sr); k2[count] = Math.exp(-rate / sr);
    total += a * a;
    count += 1;
  }
  const scale = 0.45 / Math.sqrt(total + 1e-9);

  // -- the pickup's own roll-off with the lead on it: a resonant low-pass.
  const biquad = (kind, hz, q, db = 0) => {
    const w = (TWO * Math.min(hz, sr * 0.45)) / sr;
    const c = Math.cos(w); const al = Math.sin(w) / (2 * q);
    const A = Math.pow(10, db / 40);
    let b;
    if (kind === 'low') b = [(1 - c) / 2, 1 - c, (1 - c) / 2, 1 + al, -2 * c, 1 - al];
    else if (kind === 'high') b = [(1 + c) / 2, -1 - c, (1 + c) / 2, 1 + al, -2 * c, 1 - al];
    else b = [1 + al * A, -2 * c, 1 - al * A, 1 + al / A, -2 * c, 1 - al / A];
    return [b[0] / b[3], b[1] / b[3], b[2] / b[3], b[4] / b[3], b[5] / b[3]];
  };
  const lead = [biquad('low', num(o.tone, 3500), 3.17)];
  // A 12-inch paper cone in an open box, by its published curve: nothing below
  // 80 Hz, a hump where the box speaks, a rise to 2.6 kHz, a cliff after 5.
  const cone = [biquad('high', 85, 0.8), biquad('peak', 130, 1, 3), biquad('peak', 450, 0.8, -3), biquad('peak', 2600, 1.1, 5), biquad('low', 4800, 0.9), biquad('low', 5600, 0.7)];
  const tone = [biquad('peak', 90, 0.5, num(o.bass, 0)), biquad('peak', 4000, 0.5, num(o.treble, 0))];
  const chain = (list) => ({ c: Float64Array.from(list.flat()), z: new Float64Array(list.length * 2), n: list.length });
  const through = (q, x) => {
    let y = x;
    const { c, z } = q;
    for (let i = 0, j = 0; i < q.n; i++, j += 5) {
      const out = c[j] * y + z[2 * i];
      z[2 * i] = c[j + 1] * y - c[j + 3] * out + z[2 * i + 1];
      z[2 * i + 1] = c[j + 2] * y - c[j + 4] * out;
      y = out;
    }
    return y;
  };
  const wire = chain(lead);
  const knobs = chain(tone);
  const box = chain(cone);
  const cab = Math.min(1, Math.max(0, num(o.cabinet, 1)));

  // -- the amplifier: harder playing pushes it harder. It bends one way sooner
  // than the other, as one valve does, and gives back what it takes.
  const drive = Math.min(1, Math.max(0, num(o.drive, 0)));
  const push = drive > 0 ? (0.4 + 7 * drive * drive) * (0.3 + 0.7 * v) * 2 : 0;
  const bias = 0.3;
  const flat = Math.tanh(bias);
  const slope = 1 - flat * flat;

  const s = new Float64Array(3); // pick noise, its last sample, the wait
  s[0] = num(o.noise, 0.1) * (0.5 + 0.5 * v) * (1 + luck());
  const kn = Math.exp(-1 / (0.00823 * sr));
  let gain = 1;
  const mix = new Float64Array(64);
  /** The string alone, up to 64 samples: one overtone at a time over them all. */
  const swing = (size) => {
    for (let i = 0; i < size; i++) mix[i] = 0;
    for (let k = 0; k < count; k++) {
      const c = co[k]; const d = si[k]; const f1 = k1[k]; const f2 = k2[k];
      let a = re[k]; let b = im[k]; let p = e1[k]; let q = e2[k];
      for (let i = 0; i < size; i++) {
        const r = a * c + b * d;
        b = b * c - a * d;
        a = r;
        mix[i] += r * (p + q);
        p *= f1; q *= f2;
      }
      re[k] = a; im[k] = b; e1[k] = p; e2[k] = q;
    }
  };
  const play = (out, from, to) => {
    let start = from;
    for (let i = from; i < to; i++) {
      // The highest overtones die first, and are then no longer worked out.
      if ((i & 63) === 0) while (count > 0 && Math.abs(e1[count - 1]) + Math.abs(e2[count - 1]) < 1e-5) count -= 1;
      if (i === from || (i & 63) === 0) { start = i; swing(Math.min(to, (i | 63) + 1) - i); }
      let x = mix[i - start] * scale;
      if (s[0] > 1e-6) {
        const white = random() * 2 - 1;
        const was = s[1];
        s[1] += (white - was) * 0.298;
        x += (s[1] - was) * s[0];
        s[0] *= kn;
      }
      x = through(wire, x);
      x = through(knobs, x);
      if (push) x = (Math.tanh(push * x + bias) - flat) / (slope * push);
      if (cab > 0) x += cab * (through(box, x) - x);
      out[i] = x * gain;
    }
  };

  // As loud whatever the dials say: they change the colour, Level the level. The
  // note's first moments are played once in silence to find out how loud it is.
  const kept = [re, im, e1, e2, s, wire.z, knobs.z, box.z].map((a) => [a, a.slice()]);
  const all = count;
  const head = new Float32Array(Math.ceil(sr * Math.max(0.02, 2 / f)));
  let warmed = 0;
  /** Play that much more of them. Whatever is left when the note starts is played then. */
  const warm = (samples) => {
    if (warmed >= head.length) return;
    const to = Math.min(head.length, warmed + samples);
    play(head, warmed, to);
    warmed = to;
    if (to < head.length) return;
    let sum = 0;
    let peak = 1e-9;
    for (const x of head) { sum += x * x; peak = Math.max(peak, Math.abs(x)); }
    gain = Math.min(0.2 / Math.sqrt(sum / head.length + 1e-18), 0.8 / peak);
    for (const [a, was] of kept) a.set(was);
    count = all;
  };
  /** Write the next samples of the note into out[from..to). */
  const run = (out, from, to) => {
    warm(head.length);
    play(out, from, to);
  };
  return { run, warm };
}
