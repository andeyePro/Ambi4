/**
 * jam-tempo.js — follow a live player's tempo from their note onsets.
 *
 * Pure, dependency-free and deterministic: no DOM, no AudioContext, no clock.
 * Every time is passed in, in seconds, on whatever timeline the caller uses
 * (the engine's AudioContext time). Built for a monophonic wind controller
 * whose player sits ahead of, behind, or drifts away from the band.
 *
 * How it hears a tempo:
 *  1. Onsets closer together than GRACE_SEC are one gesture (a grace-note
 *     flurry, a tongued double); the gesture counts once, at its LAST onset,
 *     which is the note the ornament leads into.
 *  2. Each inter-onset interval (IOI) is folded onto the beat: it is read as
 *     a quarter, third, half, two-thirds, one, one-and-a-half, two, three or
 *     four beats, whichever implies a tempo nearest the current one. So
 *     semiquavers, triplets, minims and dotted notes all vote for the SAME
 *     tempo rather than for its half or double. An IOI that folds nowhere
 *     within FOLD_TOL (a rest, a fermata) votes for nothing.
 *  3. A weighted median (in log-tempo) picks the votes that agree; the
 *     tempo is the least-squares slope of onset time against folded beat
 *     position, never a naive mean of intervals,
 *     so rubato and the odd wrong interval cannot drag it.
 *  4. The proposal moves only with confidence, by at most MAX_STEP (3 %) per
 *     bar of elapsed time, and always within [minBpm, maxBpm].
 *
 * Wiring notes: docs/jam-follow-notes.md.
 */

export const TEMPO = Object.freeze({
  GRACE_SEC: 0.09,      // onsets closer than this are one gesture
  WINDOW_BARS: 8,       // evidence older than this many bars is forgotten
  MAX_ONSETS: 128,      // hard cap on stored onsets
  FOLDS: Object.freeze([0.25, 1 / 3, 0.5, 2 / 3, 1, 1.5, 2, 3, 4]),
  FOLD_TOL: 0.11,       // |ln(implied/current)| a fold may differ by (~11.6 %)
  AGREE_TOL: 0.06,      // votes within this log-distance of the median agree
  REFOLD_TOL: 0.14,     // re-fold tolerance against the median (half a fold step)
  MIN_VOTES: 10,        // fewer folded IOIs than this is not enough evidence
  MIN_CONFIDENCE: 0.5,  // below this the tempo does not move
  DEADBAND: 0.004,      // relative gap too small to chase (0.4 %)
  MAX_STEP: 0.03,       // largest relative change per bar
  PHASE_BARS: 2,        // phase is read from this many recent bars
});

const finite = (x, d) => (Number.isFinite(Number(x)) ? Number(x) : d);
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

/**
 * @param {{bpm?:number, beatsPerBar?:number, minBpm?:number, maxBpm?:number}} opts
 */
export function createTempoFollower(opts = {}) {
  const minBpm = Math.max(1, finite(opts.minBpm, 40));
  const maxBpm = Math.max(minBpm, finite(opts.maxBpm, 220));
  const beatsPerBar = Math.max(1, finite(opts.beatsPerBar, 4));
  let bpm = clamp(finite(opts.bpm, 90), minBpm, maxBpm);
  /** Onsets sorted by time: { t, w }. */
  let onsets = [];
  let lastUpdate = null;

  const barSec = () => (60 / bpm) * beatsPerBar;

  function onset(timeSec, weight = 1) {
    const t = Number(timeSec);
    if (!Number.isFinite(t)) return;
    const w = clamp(finite(weight, 1), 0, 4);
    if (w <= 0) return;
    // Insert in order (late-arriving events are allowed); stable on ties.
    let i = onsets.length;
    while (i > 0 && onsets[i - 1].t > t) i -= 1;
    onsets.splice(i, 0, { t, w });
    if (onsets.length > TEMPO.MAX_ONSETS) onsets.splice(0, onsets.length - TEMPO.MAX_ONSETS);
  }

  /** Grace flurries collapse to one gesture, kept at its last onset. */
  function gestures(list) {
    const out = [];
    for (const o of list) {
      const prev = out[out.length - 1];
      if (prev && o.t - prev.t < TEMPO.GRACE_SEC) {
        prev.t = o.t;
        prev.w = Math.max(prev.w, o.w);
      } else {
        out.push({ t: o.t, w: o.w });
      }
    }
    return out;
  }

  /** Fold one IOI onto the current beat: { implied, d, s }, or null when it folds nowhere. */
  function fold(ioi) {
    let best = null;
    for (const s of TEMPO.FOLDS) {
      const implied = (60 * s) / ioi;
      const d = Math.abs(Math.log(implied / bpm));
      if (d <= TEMPO.FOLD_TOL && (best === null || d < best.d)) best = { implied, d, s };
    }
    return best;
  }

  function weightedMedian(votes) {
    const sorted = [...votes].sort((a, b) => a.v - b.v || a.w - b.w);
    const total = sorted.reduce((s, x) => s + x.w, 0);
    let acc = 0;
    for (const x of sorted) {
      acc += x.w;
      if (acc >= total / 2) return x.v;
    }
    return sorted[sorted.length - 1].v;
  }

  /** Pooled least-squares tempo of the onset chains, folded to `beat`. */
  function slopeBpm(list, beat) {
    const chains = [];
    let chain = list.length ? [{ t: list[0].t, b: 0 }] : [];
    for (let i = 1; i < list.length; i += 1) {
      const ioi = list[i].t - list[i - 1].t;
      let best = null;
      for (const s of TEMPO.FOLDS) {
        const d = Math.abs(Math.log(ioi / (s * beat)));
        if (d <= TEMPO.REFOLD_TOL && (best === null || d < best.d)) best = { d, s };
      }
      if (best) {
        chain.push({ t: list[i].t, b: chain[chain.length - 1].b + best.s });
      } else {
        chains.push(chain);
        chain = [{ t: list[i].t, b: 0 }];
      }
    }
    chains.push(chain);
    let sxy = 0;
    let sxx = 0;
    for (const c of chains) {
      if (c.length < 2) continue;
      const mb = c.reduce((a, x) => a + x.b, 0) / c.length;
      const mt = c.reduce((a, x) => a + x.t, 0) / c.length;
      for (const x of c) {
        sxy += (x.b - mb) * (x.t - mt);
        sxx += (x.b - mb) * (x.b - mb);
      }
    }
    if (sxx <= 0 || sxy <= 0) return null;
    return 60 / (sxy / sxx);
  }

  /** Circular mean of onsets against the quaver grid that ends at timeSec. */
  function phaseAt(timeSec, list) {
    const q = 30 / bpm;
    const from = timeSec - barSec() * TEMPO.PHASE_BARS;
    let sx = 0;
    let sy = 0;
    let n = 0;
    for (const o of list) {
      if (o.t < from || o.t > timeSec) continue;
      const a = (2 * Math.PI * (o.t - timeSec)) / q;
      sx += o.w * Math.cos(a);
      sy += o.w * Math.sin(a);
      n += 1;
    }
    if (!n || Math.hypot(sx, sy) < 1e-9) return 0;
    const off = (Math.atan2(sy, sx) / (2 * Math.PI)) * q;
    return Math.abs(off) < 1e-12 ? 0 : off;
  }

  /**
   * Read the evidence at timeSec (call it at the band's bar line). Returns
   * { bpm, confidence, phaseOffsetSec }: the bpm the band should be playing
   * at NOW (already rate-limited), how sure the player's tempo reading is,
   * and how far the player sits from the band's quaver grid, positive = late.
   */
  function update(timeSec) {
    const t = Number(timeSec);
    if (!Number.isFinite(t)) return { bpm, confidence: 0, phaseOffsetSec: 0 };
    const from = t - barSec() * TEMPO.WINDOW_BARS;
    onsets = onsets.filter((o) => o.t >= from);
    const list = gestures(onsets.filter((o) => o.t <= t));
    const votes = [];
    for (let i = 1; i < list.length; i += 1) {
      const ioi = list[i].t - list[i - 1].t;
      const f = fold(ioi);
      if (f !== null) votes.push({ v: Math.log(f.implied), w: Math.min(list[i].w, list[i - 1].w), ioi, s: f.s });
    }
    let confidence = 0;
    let target = bpm;
    if (votes.length) {
      const med = weightedMedian(votes);
      const total = votes.reduce((s, x) => s + x.w, 0);
      const agree = votes.reduce((s, x) => s + (Math.abs(x.v - med) <= TEMPO.AGREE_TOL ? x.w : 0), 0);
      confidence = clamp((agree / total) * Math.min(1, votes.length / TEMPO.MIN_VOTES), 0, 1);
      // The tempo itself is a least-squares slope, not an average of
      // intervals: every interval is re-folded against the median beat, the
      // onsets are laid out on a beat line (a chain breaks at a rest or at an
      // interval that folds nowhere), and seconds-per-beat is the pooled
      // slope of time against beat position across the chains. One late note
      // lengthens one interval and shortens the next, so a slope cancels the
      // jitter that a median or mean of single intervals would keep.
      target = slopeBpm(list, 60 / Math.exp(med)) || Math.exp(med);
    }
    // Elapsed bars since the last read cap the step; the first read counts as one.
    const bars = lastUpdate === null ? 1 : clamp((t - lastUpdate) / barSec(), 0, 1);
    lastUpdate = t;
    const rel = target / bpm - 1;
    if (confidence >= TEMPO.MIN_CONFIDENCE && Math.abs(rel) > TEMPO.DEADBAND) {
      const step = TEMPO.MAX_STEP * bars;
      bpm = clamp(bpm * (1 + clamp(rel, -step, step)), minBpm, maxBpm);
    }
    return { bpm, confidence, phaseOffsetSec: phaseAt(t, list) };
  }

  /** Forget every onset; optionally set the band's tempo. */
  function reset(nextBpm) {
    onsets = [];
    lastUpdate = null;
    if (nextBpm !== undefined) bpm = clamp(finite(nextBpm, bpm), minBpm, maxBpm);
  }

  return { onset, update, reset };
}
