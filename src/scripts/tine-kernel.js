/**
 * tine-kernel.js: an electric piano of the tine kind, as the
 * machine it is. A hammer strikes a steel tine; the tine is one arm of a tuning
 * fork whose other arm, the tonebar, keeps it ringing; the tip swings past the
 * pole of a magnetic pickup, and the pickup hears how fast the field through it
 * changes. Every overtone of the note comes from that last step: a small swing
 * is nearly a sine, a wide one passes the pole sharply and barks, and because
 * the swing dies away the bark mellows into the tail by itself.
 *
 * Pure DSP, no Web Audio, so Node measures the bytes the browser plays. The
 * worklet is built from the SOURCE TEXT of `createTineNote` (note-processor.js):
 * it may read nothing outside its own body.
 *
 * The defaults the voice plays (engine-voices.js DEFAULTS, `tine`) were set by
 * MEASUREMENT: each dial was fitted until the model's notes measured closest, by
 * sample-match.js's ruler, to recordings of a 1977 stage piano of that kind:
 * jRhodes3d by Jeff Learman, https://github.com/sfzinstruments/jlearman.jRhodes3d,
 * samples licensed CC BY 4.0. No recording is in the app or is needed to play it.
 *
 * `options`: sampleRate, seed, freq, velocity (0..1), and the dials:
 *   bark     how far the tine swings at full velocity, in pickup widths
 *   touch    how much of that swing depends on how hard the key is struck
 *   pickup   how far off the tine's resting line the pickup sits
 *   ring     seconds the tine takes to fall 60 dB at middle C
 *   tonebar  share of the swing the tonebar keeps, falling far more slowly
 *   register how much shorter, smaller and purer the notes get going up
 *   tonebarRing  seconds that share takes to fall 60 dB at middle C
 *   bell     the tine's own second mode, the ping at the front
 *   bellPitch    how many times the note's pitch that ping is, at middle C
 *   bellRing seconds the ping takes to fall 60 dB at middle C
 *   hammer   the thump of the key and the hammer
 *   damper   the thud of the felt coming back when the key is let go
 *   bass, treble  dB, the tone controls of the amplifier
 *   tremolo       how far the sound swings between left and right
 *   tremoloRate   swings a second; `time`, the clock at the first sample, keeps
 *                 every key of a chord on the same swing
 *   variation     how unlike one another the keys, and the strikes, are
 *
 * What is not a dial: the laws below that carry the sound up and down the
 * keyboard from middle C (`register` scales them together), and where the thump,
 * the hammer's contact and the two tone controls sit. They describe the
 * instrument, not a sound of it.
 */
export function createTineNote(options) {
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
  const f = Math.min(Math.max(num(o.freq, 261.63), 16), sr * 0.4);
  const v = Math.min(1, Math.max(0.02, num(o.velocity, 0.7)));
  const octaves = Math.log2(f / 261.63);

  // Each key of a real one was set up by hand and no two match: `own` is the
  // same every time that key is struck, `luck` is this strike's.
  const vary = num(o.variation, 0);
  const key = Math.round(12 * octaves);
  const own = (n) => {
    const s = Math.sin((key + 60) * 12.9898 + n * 78.233) * 43758.5453;
    return 2 * (s - Math.floor(s)) - 1;
  };
  const luck = () => random() + random() - 1;
  const stray = (n, a, b) => vary * (a * own(n) + b * luck());

  const reg = num(o.register, 0.5);
  // -- the swing, in pickup widths.
  const swing = num(o.bark, 2) * Math.pow(v, num(o.touch, 1)) * Math.pow(2, -octaves * reg * 1.05 - Math.max(0, octaves - 1) ** 2 * reg * 0.966) * (1 + stray(1, 0.18, 0.1));
  const rest = num(o.pickup, 0.4) * (1 + stray(2, 0.35, 0));
  const fall = (t60) => Math.exp(-6.9078 / (Math.max(0.01, t60) * sr));
  const shorter = Math.pow(2, -reg * 0.472 * octaves - Math.max(0, octaves - 2.13) ** 2 * reg * 2.26);
  const bar = Math.min(1, Math.max(0, num(o.tonebar, 0.5)));
  const ring = num(o.ring, 6) * shorter * (1 + stray(3, 0.15, 0));
  const barRing = num(o.tonebarRing, 30) * shorter;

  // Three rotating pairs: the tine, its tonebar, and the second mode.
  const w = (2 * Math.PI * f * Math.pow(2, stray(4, 2, 0.6) / 1200)) / sr;
  const ratio = num(o.bellPitch, 7.3) * Math.pow(2, -0.0665 * octaves) * (1 + stray(5, 0.02, 0));
  const wb = ratio * w < 2.8 ? ratio * w : 0;
  const c1 = Math.cos(w); const s1 = Math.sin(w);
  const c2 = Math.cos(wb); const s2 = Math.sin(wb);
  const k1 = fall(ring);
  const k2 = fall(barRing);
  const k3 = fall(num(o.bellRing, 0.6) * Math.pow(2, -2.3 * octaves));
  // The second mode's share of the tip's swing.
  const chime = wb ? num(o.bell, 0.03) * num(o.bark, 2) * Math.pow(v, 2.85) * Math.pow(2, octaves * 0.526) * (1 + stray(6, 0.4, 0.3)) : 0;

  // The pickup: a chisel-edged pole, whose field falls off as the logarithm of
  // the distance; what the coil gives is how fast that changes at the tip.
  const rate = sr / (2 * Math.PI * 261.63);

  // The thump: noise through a two-pole band.
  const wt = (2 * Math.PI * 75) / sr;
  const at = Math.sin(wt) / (2 * 1.5);
  const n0 = at / (1 + at); const n1 = (-2 * Math.cos(wt)) / (1 + at); const n2 = (1 - at) / (1 + at);
  const thump = num(o.hammer, 0.1) * Math.pow(v, 0.5) * 8;
  const kt = fall(0.3);

  // The tone controls: a low and a high shelf, one pole each.
  const lo = Math.pow(10, num(o.bass, 0) / 20) - 1;
  const hi = Math.pow(10, num(o.treble, 0) / 20) - 1;
  const al = 1 - Math.exp((-2 * Math.PI * 300) / sr);
  const ah = 1 - Math.exp((-2 * Math.PI * 3000) / sr);

  // The hammer is felt or rubber: it stays on the tine for a moment.
  const soft = 1 - Math.exp(-1 / (0.0005 * sr));

  // The damper: softer than the thump and higher, and only once `off` is called.
  const wd = (2 * Math.PI * 260) / sr;
  const ad = Math.sin(wd) / 1.4;
  const d0 = ad / (1 + ad); const d1 = (-2 * Math.cos(wd)) / (1 + ad); const d2 = (1 - ad) / (1 + ad);
  const kd = fall(0.09);
  const felt = 1 - Math.exp(-1 / (0.004 * sr));

  // The tremolo: one side up as the other goes down.
  const depth = Math.min(1, Math.max(0, num(o.tremolo, 0)));
  const wm = (2 * Math.PI * Math.max(0, num(o.tremoloRate, 4))) / sr;
  const phase = (wm * sr * num(o.time, 0)) % (2 * Math.PI);
  let count = 0;

  // What moves, in one typed array: a closure's own doubles would each be a new
  // object a sample on the audio thread. Sine phase, as the hammer throws the
  // tine from rest.
  const s = new Float64Array(18);
  const rested = () => {
    s.fill(0);
    s[1] = 1; s[3] = 1;
    s[4] = swing * (1 - bar); s[5] = swing * bar; s[6] = chime;
    s[7] = Math.log(1 + rest * rest);
    s[10] = thump;
  };
  let gain = 1;
  const play = (out, from, to, right) => {
    let r1 = s[0]; let i1 = s[1]; let r2 = s[2]; let i2 = s[3];
    let e1 = s[4]; let e2 = s[5]; let e3 = s[6]; let was = s[7];
    let z1 = s[8]; let z2 = s[9]; let et = s[10];
    let low = s[11]; let high = s[12]; let on = s[13];
    let q1 = s[14]; let q2 = s[15]; let ed = s[16]; let gd = s[17];
    for (let i = from; i < to; i++) {
      const a = r1 * c1 + i1 * s1; i1 = i1 * c1 - r1 * s1; r1 = a;
      const b = r2 * c2 + i2 * s2; i2 = i2 * c2 - r2 * s2; r2 = b;
      on += (1 - on) * soft;
      const u = on * ((e1 + e2) * r1 + e3 * r2) - rest;
      const now = Math.log(1 + u * u);
      e1 *= k1; e2 *= k2; e3 *= k3;
      let y = (now - was) * rate;
      was = now;
      if (et > 1e-6) {
        const x = random() * 2 - 1;
        const q = n0 * x + z1;
        z1 = z2 - n1 * q;
        z2 = -n0 * x - n2 * q;
        y += q * et * on;
        et *= kt;
      }
      if (ed > 1e-6) {
        const x = random() * 2 - 1;
        const q = d0 * x + q1;
        q1 = q2 - d1 * q;
        q2 = -d0 * x - d2 * q;
        gd += (ed - gd) * felt;
        y += q * gd;
        ed *= kd;
      }
      low += (y - low) * al;
      high += (y - high) * ah;
      y = (y + lo * low + hi * (y - high)) * gain;
      if (depth > 0 && right) {
        const m = 0.5 * Math.sin(phase + wm * count);
        count += 1;
        out[i] = y * (1 - depth * (0.5 - m));
        right[i] = y * (1 - depth * (0.5 + m));
      } else {
        out[i] = y;
        if (right) right[i] = y;
      }
    }
    s[0] = r1; s[1] = i1; s[2] = r2; s[3] = i2; s[4] = e1; s[5] = e2; s[6] = e3; s[7] = was;
    s[8] = z1; s[9] = z2; s[10] = et; s[11] = low; s[12] = high; s[13] = on;
    s[14] = q1; s[15] = q2; s[16] = ed; s[17] = gd;
  };
  // As loud whatever the dials say: they change the colour, Level the level. The
  // note's first moments are played once in silence to find out how loud it is.
  rested();
  const head = new Float32Array(Math.ceil(sr * Math.max(0.06, 4 / f)));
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
    gain = Math.min(0.25 / Math.sqrt(sum / head.length + 1e-18), 0.8 / peak);
    rested();
    count = 0;
  };
  /** Write the next samples of the note into out[from..to), and right (or not). */
  const run = (out, from, to, right) => {
    warm(head.length);
    play(out, from, to, right);
  };
  /** The key is let go: the felt lands. The envelope outside does the silencing. */
  const off = () => { s[16] = (num(o.damper, 0) * 0.6) / gain; };
  return { run, off, warm };
}
