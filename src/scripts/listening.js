/**
 * Two players who can hear each other. Each has a Listens dial, 0 to 1: how
 * often it takes notice of what the other is about to play this bar.
 *
 * Pure and seeded, on a stream of its own: at 0 nothing here runs, and nothing
 * else in the piece moves whatever it is set to. See docs/engine-v2-contract.md,
 * "Players who listen".
 */

/** Two onsets this close, in beats, are struck as one. */
const TOGETHER = 0.2;

/** Do these two notes grind: a semitone apart, in any octave? */
export function grinds(a, b) {
  const apart = (((a - b) % 12) + 12) % 12;
  return Math.abs(apart - 1) < 0.6 || Math.abs(apart - 11) < 0.6;
}

/**
 * The lead, hearing the bass. `notes` are the bar's, each `{ beat, at, duration,
 * degree, velocity, nudge, source }`; `bass` its `{ at, until, midi, nudge }`.
 * `pitch(note)` is the MIDI a note plays and `home(note)` the degree nearest it
 * on the chord under it; `changes(beat)` says whether a chord begins there.
 *
 * A note struck with a bass note lands with it, early or late as that is; the
 * first note on a new chord is one of that chord's; and a note that would grind
 * against the bass steps to the nearest that does not. A note that is already
 * the chord's (`sure`, from a phrase form) keeps its pitch. Returns new notes.
 */
export function leadHears({ notes, bass, amount, random, pitch, home, changes }) {
  return notes.map((note) => {
    const heard = random() < amount;
    if (!heard || note.source === 'grace') return note;
    const out = { ...note };
    const struck = bass.reduce((best, b) => (Math.abs(b.at - note.at) < Math.abs((best?.at ?? Infinity) - note.at) ? b : best), null);
    const together = struck && Math.abs(struck.at - note.at) < TOGETHER ? struck : null;
    if (together) out.nudge = together.nudge + (together.at - note.at) * note.secPerBeat;
    if (note.source === 'cadence' || note.sure) return out;
    if (changes(note.beat)) out.degree = home(note);
    const under = bass.filter((b) => b.at < note.at + note.duration && b.until > note.at + 0.05);
    const cost = (degree) => under.reduce((sum, b) => sum + (grinds(pitch({ ...out, degree }), b.midi)
      ? (b === together ? 2 : 1) * (Math.min(b.until, note.at + note.duration) - Math.max(b.at, note.at)) : 0), 0);
    let best = cost(out.degree);
    for (const step of [-1, 1, -2, 2]) {
      if (best < 0.1) break;
      const there = cost(note.degree + step);
      if (there < best - 0.05) { best = there; out.degree = note.degree + step; }
    }
    return out;
  });
}

/** The step of `scale` (semitones, or null for steps above the chord's root) a tune sings each rung on. */
export function rungSteps(scale) {
  if (!scale) return [0, 2, 4, 5, 6];
  const steps = [];
  for (const rung of [0, 4, 7, 9, 10]) {
    const near = scale.reduce((best, note, i) => (Math.abs(note - rung) < Math.abs(scale[best] - rung) ? i : best), 0);
    steps.push(steps.length ? Math.max(steps.at(-1) + 1, near) : near);
  }
  return steps;
}

/**
 * A tune's cell made from the bass's figure (makeFigure): the bass's own climb,
 * or its way back down while the bass climbs. It keeps the figure's beats, but
 * holds one note over two of them where there are more than three (over the
 * bass's third, where the tune has a scale of its own, since a sung third
 * grinds against it). One later note then comes half a beat early, or gets a
 * short note of the scale before it, on the side the tune comes from. `starts`
 * are the bar's beats and `length` its length in beats; `steps` is rungSteps'
 * answer, and `own` whether the tune has a scale of its own. Returns a cell as buildMotif does.
 */
export function cellFromFigure({ figure, starts, length, steps, own = false, random }) {
  const falls = random() < 0.5;
  const line = falls ? figure.back : figure.up;
  let at = starts.map((beat, i) => ({ beat, step: steps[line[i % line.length]] }));
  const any = 1 + Math.floor(random() * (at.length - 1));
  const third = own ? line.indexOf(1) : -1;
  const held = third > 0 && third < at.length ? third : any;
  if (at.length > 3) at = at.filter((_, i) => i !== held);
  at = at.slice(0, 5);
  const early = 1 + Math.floor(random() * (at.length - 1));
  if (at[early]) {
    const { beat, step } = at[early];
    if (random() < 0.35) at[early].beat -= 0.5;
    else at.splice(early, 0, { beat: beat - 0.5, step: step + (at[early - 1].step > step ? 1 : -1) });
  }
  const beats = at.map(({ beat }) => beat);
  return {
    steps: at.map(({ step }) => step),
    beats,
    lengths: beats.map((beat, i) => (i + 1 < beats.length ? beats[i + 1] - beat : Math.min(2, Math.max(0.5, length - beat)))),
    shape: falls ? 'fall' : 'rise',
  };
}

const EXTRA = new Set(['walk-skip', 'walk-ghost', 'walk-triplet']);

/**
 * The bass, hearing the lead. `line` is the bar's notes, each `{ at, midi,
 * velocity, source }`, and `lead` the lead's onsets in beats. While the lead is
 * playing a beat, the bass leaves out its short extra notes there and sits
 * back; where the lead leaves a gap it plays up, with a quick pickup into the
 * next beat, at most two a bar.
 *
 * Returns `{ line, answers }`: what is left of `line`, each with its new
 * velocity, and the pickups, `{ before, midi, velocity }`, `before` the note
 * they lead to. `answers` (0..1) is how much of its usual answering it does.
 */
export function bassHears({ line, lead, amount, random, answers: usual = 1 }) {
  const main = line.filter((note) => !EXTRA.has(note.source));
  const kept = [];
  const answers = [];
  main.forEach((note, i) => {
    const next = main[i + 1];
    const to = next ? next.at : note.at + 1;
    const heard = random() < amount;
    const answer = random() < amount * 0.8 * usual;
    const extras = line.filter((other) => EXTRA.has(other.source) && other.at > note.at && other.at < to);
    if (!heard) { kept.push(note, ...extras); return; }
    const busy = lead.some((at) => at > note.at - TOGETHER && at < to - TOGETHER);
    kept.push({ ...note, velocity: note.velocity * (busy ? 0.88 : 1.12) });
    if (busy) return;
    kept.push(...extras);
    // Only a walk is a line to answer with; a groove keeps its own rhythm.
    if (!answer || extras.length || answers.length >= 2 || !next || to - note.at < 0.75) return;
    if (!String(next.source).startsWith('walk')) return;
    answers.push({ before: next, midi: next.midi, velocity: note.velocity * 0.8 });
  });
  return { line: kept, answers };
}
