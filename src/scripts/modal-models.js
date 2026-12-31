/**
 * modal-models.js — what a double bass and a drum kit do
 * when they are struck, as numbers for modal-kernel.js to play.
 *
 * The numbers are MEASUREMENTS, not sound: each was fitted until the model's
 * note measured closest, by sample-match.js's own ruler, to recordings of the
 * real instrument. No recording is in the app or is needed to play it.
 *
 * Measured from CC0 (public domain) recordings: Karoryfer Samples' Meatbass
 * and Virtuosity Drums by Versilian Studios and
 * Karoryfer Samples.
 *
 * A STRING is laws, so it plays any pitch: `body` (dB) is how strongly the
 * instrument speaks at each frequency of BANDS, `first` and `rest` how long the
 * two parts of the decay take to fall 60 dB there (`ringBend`: how both change
 * an octave above A2), `share` how much is in the first part, `pluck` where the
 * finger is as a fraction of the string. `grain` is what those laws smooth away:
 * no two notes of a wooden box speak alike, so each measured pitch (MIDI, then
 * dB a harmonic) has its own colour, blended between neighbours.
 * A DRUM is its modes and its noise as they are: modal-kernel.js says what the
 * columns mean.
 */
export const BANDS = Object.freeze([45, 65, 90, 130, 180, 260, 370, 520, 740, 1050, 1500, 2100, 3000, 4200, 6000, 9000]);

export const STRINGS = Object.freeze({
  bass: {
    pluck: 0.194, share: 0.803, ringBend: [0.15, -0.62],
    body: [-19.2, -19.8, -14.3, -20.2, -30, -37.8, -32.8, -41.1, -49.3, -55.3, -77.7, -78.7, -94.7, -119, -68.5, -51.3],
    first: [4.42, 3.49, 2.91, 0.408, 0.213, 5.18, 0.5, 2.07, 0.319, 0.936, 1.04, 1.37, 3.51, 0.284, 0.0686, 0.966],
    rest: [17, 4.29, 1.6, 4.15, 10.8, 0.947, 2.88, 0.888, 0.673, 1.45, 1.78, 0.452, 0.835, 0.449, 0.718, 0.5],
    noise: [
      [90, 1, 0.0000967, 0.015, 0.0262, 0.8],
      [180, 1, 0.00221, 0.0253, 0.287, 0.8],
      [350, 1, 0.000197, 0.0385, 0.0714, 0.8],
      [700, 1, 0.00288, 0.00516, 0.221, 0.8],
      [1400, 1, 0.000484, 0.0119, 0.0844, 0.8],
      [2800, 1, 0.000551, 0.0144, 0.028, 0.8],
      [5000, 1, 0.000238, 0.0117, 0.0469, 0.8],
      [9000, 1, 0.00252, 0.0145, 0.0609, 0.8],
    ],
    grain: [
      [24, -14, 9, -2, 2, 9, 4, -12, -11, -15, -1, -15, -15, -15, -15, -15, -15],
      [27, -7, 7, -3, 5, 12, 2, -2, -8, -11, 1, -5, -15, -15, -15, -15, -1],
      [30, 1, -3, 6, 12, 12, -12, -1, -5, -1, 0, -10, -15, -15, -15, -9, 2],
      [33, 1, -8, 1, 2, -1, 5, -3, -15, -8, -8, -3, -15, 1, -14, -2, -10],
      [36, 8, -7, 5, -1, 12, 1, -12, -15, -8, -4, 10, -1, -10, -10, -3, -13],
      [39, -2, 2, 2, 4, 10, -9, -10, -8, -4, 10, 2, -15, -7, -15, -6, -4],
      [42, -15, 12, -7, -13, 12, 7, -8, 7, 1, 6, 2, -14, -11, -5, 0, 6],
      [45, 3, -11, -3, -7, 7, 7, 3, -6, -12, -4, -7, -11, -10, -12, -4, -3],
    ],
  },
});

export const DRUMS = Object.freeze({
  // The measured kick was a small open jazz drum at 83 Hz, which reads as a tom.
  // Its beater noise is kept over a larger drum with a pillow in it.
  low: {
    drop: { cents: 1000, time: 0.028 },
    modes: [
      [46, 1, 0.5, 0.8, 0.85],
      [71, 0.55, 0.2, 0.32, 0.9],
      [96, 0.42, 0.17, 0.26, 0.9],
      [152, 0.13, 0.06, 0.1, 0.9],
      [255, 0.07, 0.03, 0.05, 0.9],
      [447, 0.08, 0.012, 0.03, 0.9],
    ],
    noise: [
      [57, 1.77, 0.0006, 0.0391, 0.344, 0.809],
      [100, 2.78, 0.00181, 0.0519, 0.0369, 0.103],
      [150, 3.41, 0.00000436, 0.00381, 0.509, 0.846],
      [216, 3.38, 0.000239, 0.0464, 230, 0.884],
      [310, 3.52, 0.0028, 0.00505, 14.7, 0.969],
      [439, 3.66, 0.00000542, 0.0487, 0.667, 0.503],
      [620, 3.52, 0.00996, 0.0271, 0.00612, 0.99],
      [881, 3.55, 0.000185, 0.328, 0.443, 0.125],
      [1260, 3.49, 0.00827, 0.248, 1.56, 0.827],
      [1780, 3.7, 0.000407, 0.649, 16.5, 0.921],
      [2510, 3.49, 0.00025, 0.034, 7.27, 0.889],
      [3550, 3.7, 0.0000536, 0.0404, 39.5, 0.694],
      [5020, 3.49, 0.000181, 0.0127, 10.4, 0.782],
      [7140, 3.57, 0.0000622, 0.129, 32.8, 0.51],
    ],
  },
  mid: {
    modes: [
      [547.9, 0.113, 0.299, 2.61, 0.951],
      [534.7, 0.182, 0.179, 0.773, 0.929],
      [372.1, 0.094, 0.629, 1.8, 0.99],
      [455.6, 0.143, 0.155, 1.21, 0.99],
      [1223.1, 0.81, 0.0837, 0.14, 0.99],
      [663.6, 0.0581, 0.371, 1.73, 0.99],
      [1189.5, 0.368, 0.0852, 0.515, 0.957],
      [2679.2, 0.0205, 0.00562, 0.575, 0.627],
      [2953.1, 0.0247, 0.554, 0.683, 0.99],
      [1992.2, 0.0292, 0.296, 0.829, 0.95],
      [892.1, 0.0502, 0.0353, 2.22, 0.95],
      [3565.4, 0.00585, 0.771, 1.52, 0.99],
      [2403.8, 0.0269, 0.588, 0.636, 0.8],
      [1025.4, 0.0121, 0.532, 1.44, 0.99],
      [811.5, 0.00184, 0.0606, 0.132, 0.99],
      [1882.3, 0.0176, 0.445, 0.767, 0.361],
      [2217.8, 0.0136, 0.303, 0.987, 0.766],
      [1677.2, 0.0225, 0.552, 0.526, 0.915],
      [2644, 0.00489, 0.34, 0.653, 0.908],
      [1743.2, 0.0249, 0.382, 15, 0.99],
    ],
    noise: [
      [57, 1.77, 0.00278, 0.22, 21.8, 0.785],
      [100, 2.78, 0.00168, 0.092, 56.8, 0.923],
      [150, 3.41, 0.000341, 0.0215, 0.248, 0.99],
      [216, 3.38, 0.249, 0.0806, 0.794, 0.821],
      [310, 3.52, 0.00261, 0.00811, 0.107, 0.99],
      [439, 3.66, 0.000109, 0.00296, 0.424, 0.99],
      [620, 3.52, 0.00000705, 0.0667, 1.39, 0.454],
      [881, 3.55, 0.0165, 0.412, 0.4, 0.815],
      [1260, 3.49, 0.043, 0.367, 0.561, 0.643],
      [1780, 3.7, 0.000703, 0.571, 0.667, 0.99],
      [2510, 3.49, 0.0144, 0.56, 0.689, 0.3],
      [3550, 3.7, 0.0128, 0.65, 0.862, 0.769],
      [5020, 3.49, 0.000016, 0.013, 0.00826, 0.05],
      [7140, 3.57, 0.000012, 0.00398, 0.0951, 0.99],
      [10100, 3.61, 0.000739, 0.00882, 0.0939, 0.99],
      [14300, 3.57, 0.00141, 1.22, 83.6, 0.948],
    ],
  },
  high: {
    modes: [
      [159.7, 0.037, 0.33, 2.03, 0.973],
      [9689.9, 0.0121, 0.15, 0.557, 0.883],
      [348.6, 0.0142, 0.0309, 0.436, 0.0999],
      [418.9, 0.00731, 0.184, 1.05, 0.951],
      [4905.8, 0.00666, 0.0699, 1.07, 0.747],
      [5679.2, 0.00608, 0.385, 2.34, 0.901],
      [521.5, 0.0146, 0.171, 0.39, 0.99],
      [977.1, 0.0167, 0.15, 0.27, 0.99],
      [8794.9, 0.0469, 0.0445, 0.42, 0.981],
      [7349.1, 0.0438, 0.0366, 0.366, 0.937],
      [6366.2, 0.0125, 0.221, 0.923, 0.99],
      [4593.8, 0.0919, 0.0317, 0.133, 0.978],
      [3385.3, 0.0213, 0.15, 2.77, 0.978],
      [6521.5, 0.0712, 0.0337, 1.79, 0.99],
      [382.3, 0.00174, 0.5, 9.24, 0.98],
      [4845.7, 0.00919, 0.387, 4.57, 0.98],
      [11953.1, 0.00876, 0.316, 0.607, 0.928],
      [12156.7, 0.0043, 0.278, 0.312, 0.99],
      [10628.9, 0.0129, 0.0551, 0.185, 0.99],
      [5463.9, 0.0273, 0.129, 1.05, 0.88],
      [5118.2, 0.113, 0.0313, 0.258, 0.99],
      [7763.7, 0.00138, 0.455, 1.87, 0.771],
      [6953.6, 0.0547, 0.0366, 0.829, 0.974],
      [8072.8, 0.0418, 0.0771, 1.3, 0.98],
      [6849.6, 0.0031, 0.472, 0.859, 0.9],
      [10353.5, 0.0253, 0.159, 0.863, 0.99],
      [13730, 0.0373, 0.0315, 0.18, 0.328],
      [13110.4, 0.0101, 0.165, 0.483, 0.949],
      [3654.8, 0.000432, 0.319, 1.27, 0.858],
      [1574.7, 0.0147, 0.0572, 1.38, 0.98],
      [856.9, 0.0793, 0.0165, 0.883, 0.98],
      [7942.4, 0.00704, 0.368, 0.538, 0.99],
      [5211.9, 0.0162, 0.188, 0.71, 0.875],
      [3706.1, 0.0138, 0.166, 0.772, 0.8],
      [4700.7, 0.00248, 0.275, 3.4, 0.99],
      [6622.6, 0.00461, 0.15, 0.47, 0.86],
      [1204.1, 0.0149, 0.174, 0.436, 0.99],
      [2787.6, 0.0186, 0.0797, 0.244, 0.717],
      [993.2, 0.000395, 0.0845, 0.898, 0.99],
      [4998, 0.00848, 0.14, 1.05, 0.99],
    ],
    noise: [
      [57, 1.77, 0.000668, 3.83, 6.45, 0.273],
      [100, 2.78, 0.00101, 0.42, 2.17, 0.538],
      [150, 3.41, 0.000355, 0.24, 3.15, 0.99],
      [216, 3.38, 0.00637, 0.316, 1.46, 0.873],
      [310, 3.52, 0.0257, 0.052, 0.0846, 0.99],
      [439, 3.66, 0.0000943, 0.00472, 0.07, 0.843],
      [620, 3.52, 0.0061, 0.307, 0.439, 0.99],
      [881, 3.55, 0.014, 0.0747, 0.75, 0.99],
      [1260, 3.49, 0.00285, 0.367, 0.601, 0.774],
      [1780, 3.7, 0.00509, 0.239, 1.05, 0.911],
      [2510, 3.49, 0.022, 0.014, 0.535, 0.8],
      [3550, 3.7, 0.00726, 0.358, 3.27, 0.99],
      [5020, 3.49, 0.0114, 0.0108, 0.24, 0.99],
      [7140, 3.57, 0.012, 0.486, 0.226, 0.99],
      [10100, 3.61, 0.307, 0.0247, 0.128, 0.99],
      [14300, 3.57, 0.0199, 0.159, 0.281, 0.99],
    ],
  },
});

/** A table read at a frequency, straight-line between its points on a log scale. */
function read(table, f) {
  if (f <= BANDS[0]) return table[0];
  for (let i = 1; i < BANDS.length; i += 1) {
    if (f <= BANDS[i]) {
      const u = Math.log(f / BANDS[i - 1]) / Math.log(BANDS[i] / BANDS[i - 1]);
      return table[i - 1] * (1 - u) + table[i] * u;
    }
  }
  return table[BANDS.length - 1];
}
const readLog = (table, f) => Math.exp(read(table.map(Math.log), f));

/** How much louder each harmonic is for where the string is touched, in dB. */
const comb = (k, at) => (at > 0 ? 10 * Math.log10(Math.sin(Math.PI * k * at) ** 2 + 0.012) : 0);

/** The gain that puts a set of modes at one loudness, whatever the pitch. */
const evened = (modes) => {
  let power = 0;
  for (const [, level] of modes) power += (level * level) / 2;
  return power > 0 ? 0.2 / Math.sqrt(power) : 1;
};

/**
 * One plucked note: `{ modes, noise, gain }` for createModalNote. `ring` scales
 * the decay (1 as measured), `tone` tilts the harmonics in dB an octave (0 as
 * measured), `position` is the finger.
 */
export function pluckedNote(model, options) {
  const { freq, velocity = 0.7, tone = 0, vary = 1, finger = 1 } = options;
  // Two plucks of one real string: the finger lands elsewhere, softer or harder.
  // The spread is what eight plucks of each note measured: about 1 dB on the
  // first harmonics, 5 on the fourteenth, and up to a third in how long each rings.
  const nudge = () => vary * (Math.random() + Math.random() + Math.random() - 1.5) * 2;
  const tilt = tone + 5 * (velocity - 0.65) + 0.8 * nudge();
  const position = (options.position ?? model.pluck) * (1 + 0.1 * nudge());
  const grain = grainAt(model.grain, 69 + 12 * Math.log2(freq / 440));
  const modes = stringModes(model, freq * 2 ** ((1.5 * nudge()) / 1200), tilt, { ...options, position }, (k) => grain[k - 1] ?? grain[grain.length - 1])
    .map(([hz, level, a, b, share], i) => {
      const ring = Math.exp(nudge() * Math.min(0.3, 0.08 + 0.02 * i));
      return [hz, level * 10 ** ((nudge() * Math.min(5, 1 + 0.3 * i)) / 20), a * ring, b * ring, share];
    });
  const gain = evened(modes);
  // The finger is as loud on a high note as on a middle one: evening the
  // string's level up the neck must not lift the finger with it.
  const touch = finger * 10 ** ((tilt * 1.5 + 3 * nudge()) / 20) * Math.min(1, evened(stringModes(model, 220, tilt, options)) / gain);
  return { modes: modes.flat(), noise: model.noise.flatMap(([f, q, level, ...rest]) => [f, q, level * touch, ...rest]), gain };
}

/** The colour of the note at `midi`, between the measured pitches either side of it. */
function grainAt(rows, midi) {
  const after = rows.findIndex(([at]) => at >= midi);
  if (after < 0) return rows[rows.length - 1].slice(1);
  if (after === 0) return rows[0].slice(1);
  const [low, high] = [rows[after - 1], rows[after]];
  const u = (midi - low[0]) / (high[0] - low[0]);
  return low.slice(1).map((db, i) => db * (1 - u) + high[i + 1] * u);
}

function stringModes(model, freq, tilt, { ring = 1, position = model.pluck }, colour = () => 0) {
  const octaves = Math.log2(freq / 110);
  const modes = [];
  for (let k = 1; k <= 48; k += 1) {
    const hz = freq * k * Math.sqrt(1 + 2e-5 * k * k);
    if (hz > 9500) break;
    const db = read(model.body, hz) + comb(k, position) + tilt * Math.log2(k) + colour(k);
    if (db < -90) continue;
    modes.push([
      hz, 10 ** (db / 20),
      ring * readLog(model.first, hz) * 2 ** (model.ringBend[0] * octaves),
      ring * readLog(model.rest, hz) * 2 ** (model.ringBend[1] * octaves),
      model.share,
    ]);
  }
  return modes;
}

/**
 * How loud a set of rows is heard to be, as energy: each its level squared over
 * its two-part decay, weighed roughly as an ear weighs
 * its pitch. `of` takes a row to [Hz, level, T60, T60 of the rest, share].
 */
const heard = (rows, of) => rows.reduce((sum, row) => {
  const [f, level, a, b, share] = of(row);
  const [ka, kb] = [6.9 / a, 6.9 / b];
  const rest = 1 - share;
  // 2: one over the half second a hit is heard for. A part that dies in a few
  // hundredths of a second loses some of itself while the hit is still opening.
  const energy = (share * share * Math.exp(-ka / 650)) / (2 * ka + 2) + (rest * rest) / (2 * kb + 2) + (2 * share * rest) / (ka + kb + 2);
  const low = (f * f) / (f * f + 1600);
  return sum + level * level * energy * low * low * (1 + (1.5 * f * f) / (f * f + 2.9e6));
}, 0);
const bandOf = ([f, , ...rest]) => [f, ...rest];

/**
 * One hit: `pitch` a ratio, `ring` scales every decay. `noise` is a balance:
 * 0 the skin alone, 1 the drum as measured, 2 its noise alone, as loud as the
 * whole drum was. `slope` is the noise's colour: 0 as measured, 1 pinker by
 * 3 dB an octave, 2 browner by 6, at one loudness. `touch` scales this hit's noise.
 */
export function struckDrum(model, { velocity = 0.7, pitch = 1, noise = 1, ring = 1, vary = 0, edge = 0, slope = 0, touch = 1 }) {
  // Harder is brighter: a stick bounces off sooner. Level is the envelope's.
  const bright = (f) => 10 ** ((7 * (velocity - 0.65) * Math.log2(f / 300)) / 20);
  // No two hits land on quite the same spot: nearer the rim, the drum's upper
  // modes speak and its lowest gives way.
  const spot = (i) => 10 ** (((Math.random() - 0.5) * (3 + 5 * vary) + edge * vary * (i ? 4 * Math.cos(i * 1.7) + 2 : -2)) / 20);
  const modes = model.modes.map(([f, level, a, b, share], i) => [f * pitch, level * bright(f) * spot(i), a * ring, b * ring, share]);
  const amount = Math.min(noise, 1) * touch;
  let bands = model.noise.map(([f, q, level, a, b, share]) => [f * pitch, q, level * amount * bright(f), a * ring, b * ring, share]);
  const louder = (by) => { bands = bands.map(([f, q, level, ...rest]) => [f, q, level * by(f), ...rest]); };
  if (slope && noise > 0) {
    const before = heard(bands, bandOf);
    // Level below 150 Hz: there a real drum has next to nothing to colour.
    louder((f) => Math.max(f, 150) ** (-slope / 2));
    const even = Math.sqrt(before / heard(bands, bandOf));
    louder(() => even);
  }
  if (noise > 1) {
    // The skin fades out, and the noise takes up what it leaves.
    const turn = ((Math.min(noise, 2) - 1) * Math.PI) / 2;
    const skin = noise < 2 ? Math.cos(turn) : 0;
    const more = Math.sqrt(1 + (Math.sin(turn) ** 2 * heard(modes, ([f, level, ...rest]) => [f, level * Math.SQRT1_2, ...rest])) / heard(bands, bandOf));
    louder(() => more);
    for (const mode of modes) mode[1] *= skin;
    if (!skin) modes.length = 0;
  }
  return {
    modes: modes.flat(),
    noise: bands.flat(),
    gain: 1.8,
    ...(model.drop ? { drop: model.drop } : {}),
  };
}

/** What this hit does that the last did not. `bury`: how often the kick's beater stays in the head. */
export function drumHit(kind, { vary, bury }) {
  const drift = () => vary * (Math.random() + Math.random() - 1);
  const buried = kind === 'low' && Math.random() < bury;
  // A foot that eases off the pedal lets the hats ring a little.
  const loose = kind === 'high' && Math.random() < 0.2 * vary ? 1.6 + 1.6 * Math.random() : 1;
  return {
    ring: Math.exp(0.35 * drift()) * (buried ? 0.38 : 1) * loose,
    pitch: 2 ** ((25 * drift()) / 1200) * (buried ? 1.05 : 1),
    noise: 10 ** ((7 * drift()) / 20) * (buried ? 1.25 : 1),
    edge: drift(),
  };
}

/** The snare's wires alone, as a loud bass note sets them going. */
export function wireBuzz() {
  return {
    modes: [],
    noise: [[1700, 1.6, 0.03, 0.3, 0.5, 0.9], [2900, 1.4, 0.05, 0.3, 0.5, 0.9], [4600, 1.4, 0.04, 0.22, 0.4, 0.9], [7000, 1.6, 0.016, 0.15, 0.3, 0.9]].flat(),
    gain: 1.8,
  };
}
