/**
 * jam-key.js — follow a live player's key from the notes they play.
 *
 * Pure, dependency-free and deterministic: no DOM, no AudioContext, no clock.
 * The caller feeds each finished note (pitch class, length in beats, whether
 * it started on a strong beat) and calls update() once per bar, at the bar
 * line. Built for a monophonic line, where a chord never names the key and
 * the duration of each note is most of the evidence.
 *
 * How it hears a key:
 *  - A duration-weighted pitch-class profile per bar, notes on strong beats
 *    counting extra; the last note of each bar is also a cadence note.
 *  - Over the last WINDOW_BARS bars, each candidate (12 tonics x the modes
 *    below) is scored by how much of the line's weight lies inside its scale,
 *    how much of its scale the line uses, and how much of the line's held and
 *    cadence weight sits on its tonic triad (the tonic fully, its third and
 *    fifth half each). That last term is what separates relative major from
 *    minor, which share every note, and a major line resting on its fifth
 *    from the mixolydian of that fifth. Equal readings go to the plainer key:
 *    the one with fewer accidentals against major or minor on its tonic.
 *  - Strong hysteresis: a change is proposed only when the last OUTSIDE_BARS
 *    sounding bars (empty bars count neither way) have had OUTSIDE_SHARE of
 *    their weight outside the current key at SUSTAIN bar lines in a row, AND
 *    the best candidate for those bars fits them (MIN_FIT) AND leaves out at
 *    most 1/RATIO of what the current key leaves out. A modulation usually
 *    differs by one note (a fifth up adds one sharp), so the test is on that
 *    note's weight, not on a fixed margin of fit. A change once proposed
 *    is adopted as the follower's current key, so it is proposed once; a
 *    caller that declines it calls reset() with the key it kept.
 *
 * Wiring notes: docs/jam-follow-notes.md.
 */

// Interval sets copied from SCALES in src/scripts/ambient-engine.js (v0.0.314).
// Data only, so this module imports nothing. Chromatic is left out: it fits
// every line equally and so can never be heard. If SCALES gains a mode, add
// it here too.
export const KEY_MODES = Object.freeze({
  majorPentatonic: [0, 2, 4, 7, 9],
  minorPentatonic: [0, 3, 5, 7, 10],
  ionian: [0, 2, 4, 5, 7, 9, 11],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  aeolian: [0, 2, 3, 5, 7, 8, 10],
  wholeTone: [0, 2, 4, 6, 8, 10],
  blues: [0, 3, 5, 6, 7, 10],
  harmonicMinor: [0, 2, 3, 5, 7, 8, 11],
  melodicMinor: [0, 2, 3, 5, 7, 9, 11],
  locrian: [0, 1, 3, 5, 6, 8, 10],
  diminished: [0, 2, 3, 5, 6, 8, 9, 11],
});

export const KEY = Object.freeze({
  WINDOW_BARS: 6,       // bars of evidence scored
  OUTSIDE_BARS: 4,      // the span (in sounding bars) that must sit outside the key
  OUTSIDE_SHARE: 0.06,  // ...by at least this share of its weight
  SUSTAIN: 2,           // ...at this many bar lines in a row before a change
  MIN_BAR_WEIGHT: 1,    // a bar lighter than this (in beats) counts neither way
  MIN_FIT: 0.95,        // the proposed key must explain this share of the span
  RATIO: 3,             // ...and leave a third or less of what the current key leaves out
  STRONG: 1.5,          // weight multiplier for a note on a strong beat
  CADENCE: 1,           // weight (beats) given to the last note of each bar
  W_COVER: 0.06,        // score weight: share of the scale the line uses
  W_TONIC: 0.2,         // score weight: share of held/cadence weight on the tonic triad
  TRIAD: 0.5,           // ...its third and fifth counting this much of the tonic
  W_STAY: 0.01,         // score weight: keeping the current mode (tie-break only)
  W_PLAIN: 0.005,       // score cost per accidental against the plain major/minor (tie-break only)
});

const MODE_NAMES = Object.keys(KEY_MODES);

// Accidentals each mode carries against the plain major or minor key on its
// own tonic (the fewer of the two): ionian, aeolian and the pentatonics 0,
// mixolydian and dorian 1, locrian 2. Of two readings that fit a
// line equally and are equally centred, the plainer one is the key.
const ALTERED = Object.freeze(Object.fromEntries(MODE_NAMES.map((m) => [m,
  Math.min(...[KEY_MODES.ionian, KEY_MODES.aeolian].map((base) =>
    KEY_MODES[m].filter((iv) => !base.includes(iv)).length))])));
const pcOf = (x) => ((Math.round(Number(x)) % 12) + 12) % 12;

/**
 * @param {{tonicPc?:number, mode?:string}} opts
 */
export function createKeyFollower(opts = {}) {
  let tonicPc = Number.isFinite(Number(opts.tonicPc)) ? pcOf(opts.tonicPc) : 0;
  let mode = KEY_MODES[opts.mode] ? opts.mode : 'ionian';
  let bars = [];       // closed bars: { prof: number[12], cad: number[12], total }
  let cur = fresh();   // the bar being heard
  let outside = 0;

  function fresh() {
    return { prof: new Array(12).fill(0), cad: new Array(12).fill(0), total: 0, last: null };
  }

  const inSet = (t, m) => {
    const set = new Array(12).fill(false);
    for (const iv of KEY_MODES[m]) set[(t + iv) % 12] = true;
    return set;
  };

  function note(pc, durationBeats, strongBeat) {
    const d = Number(durationBeats);
    if (!Number.isFinite(Number(pc)) || !Number.isFinite(d) || d <= 0) return;
    const p = pcOf(pc);
    const w = Math.min(d, 8) * (strongBeat ? KEY.STRONG : 1);
    cur.prof[p] += w;
    cur.total += w;
    cur.last = p;
  }

  function fitOf(prof, total, t, m) {
    if (total <= 0) return 0;
    const set = inSet(t, m);
    let inside = 0;
    for (let p = 0; p < 12; p += 1) if (set[p]) inside += prof[p];
    return inside / total;
  }

  // Tonic evidence is the tonic TRIAD's held weight, the tonic counting
  // fully and its third and fifth half each. The tonic alone named the note
  // the line rests on, so an F major line cadencing on C read as C
  // mixolydian (the same seven notes); the triad weighs F and A against E and
  // G, which is where F major and C mixolydian actually differ.
  function triadWeight(held, t, m) {
    const ivs = KEY_MODES[m];
    const third = ivs.includes(4) ? 4 : (ivs.includes(3) ? 3 : null);
    const fifth = ivs.includes(7) ? 7 : null;
    let w = held[t];
    if (third !== null) w += KEY.TRIAD * held[(t + third) % 12];
    if (fifth !== null) w += KEY.TRIAD * held[(t + fifth) % 12];
    return w;
  }

  function score(prof, held, heldTotal, total, t, m) {
    const set = inSet(t, m);
    const notes = KEY_MODES[m];
    const used = notes.filter((iv) => prof[(t + iv) % 12] > total * 0.02).length;
    const tonic = triadWeight(held, t, m) / Math.max(1e-9, heldTotal);
    let inside = 0;
    for (let p = 0; p < 12; p += 1) if (set[p]) inside += prof[p];
    return inside / total
      + KEY.W_COVER * (used / notes.length)
      + KEY.W_TONIC * tonic
      - KEY.W_PLAIN * ALTERED[m]
      + (m === mode ? KEY.W_STAY : 0);
  }

  /**
   * Close the bar. Returns { tonicPc, mode, confidence, changed }: the key the
   * band should be in, how well the evidence supports it (0 with none), and
   * whether this call proposed a change.
   */
  function update() {
    const bar = cur;
    cur = fresh();
    if (bar.last !== null) bar.cad[bar.last] += KEY.CADENCE;
    if (bar.total >= KEY.MIN_BAR_WEIGHT) {
      bars.push(bar);
      if (bars.length > KEY.WINDOW_BARS) bars.splice(0, bars.length - KEY.WINDOW_BARS);
    }
    const sum = (list) => {
      const prof = new Array(12).fill(0);
      const cad = new Array(12).fill(0);
      let total = 0;
      // Held-and-cadence weight, the later bars counting more: where the
      // line is resting NOW names the tonic, not where it rested before.
      const held = new Array(12).fill(0);
      let heldTotal = 0;
      list.forEach((b, i) => {
        const r = (i + 1) / list.length;
        for (let p = 0; p < 12; p += 1) {
          prof[p] += b.prof[p];
          cad[p] += b.cad[p];
          held[p] += r * (b.prof[p] + b.cad[p]);
          heldTotal += r * (b.prof[p] + b.cad[p]);
        }
        total += b.total;
      });
      return { prof, cad, held, heldTotal, total };
    };
    const win = sum(bars);
    if (win.total <= 0) return { tonicPc, mode, confidence: 0, changed: false };
    const evidence = Math.min(1, win.total / (4 * KEY.WINDOW_BARS));
    const curFit = fitOf(win.prof, win.total, tonicPc, mode);
    if (bar.total >= KEY.MIN_BAR_WEIGHT) {
      const recent = bars.length >= KEY.OUTSIDE_BARS ? sum(bars.slice(-KEY.OUTSIDE_BARS)) : null;
      const outShare = recent ? 1 - fitOf(recent.prof, recent.total, tonicPc, mode) : 0;
      outside = outShare >= KEY.OUTSIDE_SHARE ? outside + 1 : 0;
      if (outside >= KEY.SUSTAIN) {
        let best = null;
        for (let t = 0; t < 12; t += 1) {
          for (const m of MODE_NAMES) {
            const s = score(recent.prof, recent.held, recent.heldTotal, recent.total, t, m);
            if (best === null || s > best.s + 1e-12) best = { s, t, m };
          }
        }
        const bestFit = fitOf(recent.prof, recent.total, best.t, best.m);
        const differs = best.t !== tonicPc || best.m !== mode;
        if (differs && bestFit >= KEY.MIN_FIT && (1 - bestFit) * KEY.RATIO <= outShare) {
          tonicPc = best.t;
          mode = best.m;
          outside = 0;
          // The span that proved it becomes the whole window, so the old
          // key's bars cannot argue against the new one.
          bars = bars.slice(-KEY.OUTSIDE_BARS);
          const confidence = (1 - (1 - bestFit) / outShare) * bestFit * Math.min(1, recent.total / (4 * KEY.OUTSIDE_BARS));
          return { tonicPc, mode, confidence, changed: true };
        }
      }
    }
    return { tonicPc, mode, confidence: curFit * evidence, changed: false };
  }

  /** Forget the evidence; optionally set the band's key. */
  function reset(nextTonic, nextMode) {
    bars = [];
    cur = fresh();
    outside = 0;
    if (Number.isFinite(Number(nextTonic))) tonicPc = pcOf(nextTonic);
    if (KEY_MODES[nextMode]) mode = nextMode;
  }

  return { note, update, reset };
}
