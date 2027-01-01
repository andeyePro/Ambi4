/**
 * loudness.js: keeps every piece at one listening level, slowly. The engine
 * fetches it with the players.
 *
 * It measures what reaches the Volume dial as an ear would (ITU-R BS.1770's
 * weighting, and its relative gate: a pause does not turn the music up), and
 * moves ONE gain between that dial and the limiter. It is a hand on a fader, not
 * a compressor: it averages over TAU seconds, never moves faster than UP or DOWN
 * dB a second, and rests while the piece is within REST dB of where it should
 * be, so no beat, bar or section is squashed. Volume and every track's Level
 * keep what they were set to, and the balance between tracks is not touched.
 */

/** Loudness into the limiter at Volume 100%; the limiter adds 3.4 dB. At the 80% it opens at, about -16 LUFS. */
export const TARGET_LUFS = -17.5;
export const LEVEL_RANGE_DB = 6;
/** Where a usual beat's peak may go at Volume 100%: at 80%, half a dB into the limiter. A piece of sharp hits stays quieter instead of being squashed. */
export const TOP_DB = -3.5;
const TAU = 15;
const FIRST = 5;     // seconds heard before it moves at all
const UP = 0.25;
const DOWN = 0.5;
const REST = 1;
const WINDOW = 16384;

/** K-weighted mean square of a block, its first part left to the filters to settle in. */
export function weighed(x, sr = 48000) {
  // BS.1770's two filters, from the analogue prototypes, so any rate is right.
  const stage = (f, q, high, mid) => {
    const k = Math.tan((Math.PI * f) / sr);
    const a = 1 + k / q + k * k;
    return [(high + (mid * k) / q + k * k) / a, (2 * (k * k - high)) / a, (high - (mid * k) / q + k * k) / a, (2 * (k * k - 1)) / a, (1 - k / q + k * k) / a];
  };
  const shelf = stage(1681.974450955533, 0.7071752369554196, 1.584864701130855, 1.258720930232562);
  const [, , , a1, a2] = stage(38.13547087602444, 0.5003270373238773, 1, 0);
  const [b0, b1, b2, c1, c2] = shelf;
  let p1 = 0; let p2 = 0; let q1 = 0; let q2 = 0; let sum = 0;
  const settle = x.length >> 3;
  for (let i = 0; i < x.length; i += 1) {
    const y = b0 * x[i] + p1;
    p1 = b1 * x[i] - c1 * y + p2;
    p2 = b2 * x[i] - c2 * y;
    const z = y + q1;
    q1 = -2 * y - a1 * z + q2;
    q2 = y - a2 * z;
    if (i >= settle) sum += z * z;
  }
  return sum / (x.length - settle);
}

/**
 * Where the gain should go, from one measurement. `state` is { mean, top, heard, db };
 * pure, so a test can run hours of it.
 */
export function step(state, power, seconds, peak = 0) {
  const loud = 10 * Math.log10(power + 1e-20);
  if (loud < -70 || (state.heard > 0 && loud < 10 * Math.log10(state.mean) - 10)) return state.db;
  state.heard += seconds;
  // A plain average until there is TAU of it, then a fading one.
  state.mean += (power - state.mean) * Math.min(1, seconds / Math.min(state.heard, TAU));
  // The eighth power: the hits decide it, however many quiet moments lie between.
  state.top += (peak ** 8 - state.top) * Math.min(1, seconds / Math.min(state.heard, TAU));
  if (state.heard < FIRST) return state.db;
  // 2.3: both channels count, and what is read is their middle.
  const want = Math.max(-LEVEL_RANGE_DB, Math.min(LEVEL_RANGE_DB, TARGET_LUFS - (10 * Math.log10(state.mean) + 2.3), TOP_DB - 2.5 * Math.log10(state.top + 1e-30)));
  const off = want - state.db;
  // Once it does move it goes all the way: stopping at REST would leave every piece a dB off.
  if (Math.abs(off) > REST) state.moving = true;
  if (state.moving) state.db += Math.max(-DOWN * seconds, Math.min(UP * seconds, off));
  if (Math.abs(off) < 0.1) state.moving = false;
  return state.db;
}

/** One for a graph: call it as often as you like, and it works three times a second. */
export function createLeveller(ctx, { output, level }, from) {
  const ear = ctx.createAnalyser();
  if (typeof ear.getFloatTimeDomainData !== 'function') return () => {};
  ear.fftSize = WINDOW;
  output.connect(ear);
  const block = new Float32Array(WINDOW);
  const length = WINDOW / ctx.sampleRate;
  const base = level.gain.value;
  // Carried from the graph before this one, the piece stays as loud as it was.
  const state = from || { mean: 0, top: 0, heard: 0, db: 0 };
  if (from) level.gain.value = base * 10 ** (state.db / 20);
  let last = ctx.currentTime;
  let fader = 0;
  return Object.assign(() => {
    const now = ctx.currentTime;
    if (now - last < length) return;
    // Stopped or asleep since: the next piece is listened to afresh.
    if (now - last > 5) state.heard = state.mean = state.top = 0;
    const was = fader;
    fader = output.gain.value;
    last = now;
    // Mid-fade, or turned right down: nothing to go by.
    if (fader < 0.01 || Math.abs(fader - was) > 0.02 * fader) return;
    ear.getFloatTimeDomainData(block);
    const db = state.db;
    const own = base / fader;
    const peak = block.reduce((top, x) => Math.max(top, Math.abs(x)), 0);
    if (step(state, weighed(block, ctx.sampleRate) * own * own, length, peak * own) !== db) {
      level.gain.setTargetAtTime(base * 10 ** (state.db / 20), now, 0.5);
    }
  }, { state });
}
