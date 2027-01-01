/** How a stated bass groove is varied, bar by bar. Pure: every draw is the caller's. */

const pick = (arr, rng) => arr[Math.floor(rng() * arr.length) % arr.length];
const sortGroove = (steps) => steps.slice().sort((a, b) => a.beat - b.beat);

/**
 * The runs a fill is drawn from: beats BEFORE the barline, paired with the tone
 * each takes. Every placement is off the pulse, so the root discipline survives
 * a fill intact, and the last note of the run is the one scheduleBass re-pitches
 * towards the chord ahead — which is what turns a run into an approach.
 */
const BASS_FILLS = Object.freeze([
  { before: [0.5, 0.25], tones: ['fifth', 'octave'] },
  { before: [0.75, 0.5, 0.25], tones: ['root', 'fifth', 'octave'] },
  { before: [0.75, 0.5, 0.25], tones: ['octave', 'fifth', 'octave'] },
  { before: [0.5, 0.25], tones: ['octave', 'fifth'] },
]);

export function cloneBassGroove(groove) {
  return {
    feel: groove.feel,
    beats: groove.beats,
    pocket: groove.pocket ?? 0,
    steps: groove.steps.map((step) => ({ ...step })),
    ...(groove.choice ? { choice: structuredClone(groove.choice) } : {}),
  };
}

/**
 * One development of a stated groove — the same idea, said slightly
 * differently. `state` is the groove itself, which is what most bars play; the
 * rest are the variations a bassist reaches for without changing the line:
 *
 * - ghost      a quiet extra note in a gap
 * - push       one off-pulse note anticipated by a semiquaver
 * - simplify   the last off-pulse note dropped
 * - double     an off-pulse note repeated an eighth later
 * - fill       the turnaround: the bar's last quarter cleared for a short run
 *              into whatever comes next (v24)
 *
 * `starts` is passed so every branch can re-assert the harmonic contract: a
 * step that lands on a felt pulse is the root, whatever it was before.
 */
export function developBassGroove(groove, op, {
  starts = [0, 1, 2, 3], rng = Math.random,
} = {}) {
  const next = cloneBassGroove(groove);
  const beats = next.beats;
  const onPulse = (beat) => starts.some((start) => Math.abs(start - beat) < 1e-9);
  const offPulse = next.steps.filter((step) => !onPulse(step.beat));
  const taken = (beat) => next.steps.some((step) => Math.abs(step.beat - beat) < 1e-9);

  if (op === 'ghost') {
    const slots = [];
    for (let beat = 0.5; beat < beats - 1e-9; beat += 0.5) {
      if (!onPulse(beat) && !taken(beat)) slots.push(beat);
    }
    if (slots.length) {
      const beat = pick(slots, rng);
      next.steps.push({ beat, tone: 'octave', gate: 0.3, accent: false, ghost: true });
    }
  } else if (op === 'push' && offPulse.length) {
    const step = pick(offPulse, rng);
    const to = step.beat - 0.25;
    if (to > 0 && !onPulse(to) && !taken(to)) step.beat = to;
  } else if (op === 'simplify' && offPulse.length) {
    const last = offPulse[offPulse.length - 1];
    next.steps = next.steps.filter((step) => step !== last);
  } else if (op === 'double' && offPulse.length) {
    const step = pick(offPulse, rng);
    const beat = step.beat + 0.5;
    if (beat < beats - 1e-9 && !onPulse(beat) && !taken(beat)) {
      next.steps.push({ ...step, beat, gate: 0.3, accent: false, ghost: true });
    }
  } else if (op === 'fill') {
    // The turnaround. Everything the groove had in the bar's last quarter is
    // cleared — a fill REPLACES the tail of the line rather than crowding it —
    // and the felt pulses are left alone, so the bar still lands where it did.
    const run = pick(BASS_FILLS, rng);
    const from = beats - Math.max(...run.before);
    next.steps = next.steps.filter((step) => onPulse(step.beat) || step.beat < from - 1e-9);
    run.before.forEach((before, i) => {
      const beat = beats - before;
      if (beat <= 0 || onPulse(beat) || taken(beat)) return;
      next.steps.push({
        beat, tone: run.tones[i] ?? 'octave', gate: 0.45, accent: false, fill: true,
      });
    });
  }

  // The contract, re-asserted after every branch: felt pulses voice the root.
  for (const step of next.steps) if (onPulse(step.beat)) step.tone = 'root';
  next.steps = sortGroove(next.steps);
  return next;
}
