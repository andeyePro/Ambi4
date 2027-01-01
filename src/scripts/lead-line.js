/**
 * A tune in phrases. A melody with a phrase form (`phraseForm`, "AAB") is not a
 * cell turned over bar by bar: each letter is a phrase of four bars, made from
 * the melody's cell by rule. A says it, the same letter says it again over
 * whatever chords are there now, and a new letter answers it.
 *
 * Pure: the caller hands in the cell, the scale, the chords and a seeded
 * stream. See docs/engine-v2-contract.md, "A tune in phrases".
 */
const mod = (n, m) => ((n % m) + m) % m;

/** Semitones above the key note of step `step` of `scale`. */
const pitch = (scale, step) => scale[mod(step, scale.length)] + 12 * Math.floor(step / scale.length);

/** The step nearest `step` on a note of the chord (`tones`, semitones above the key note); `way` looks only up (1) or down (-1). */
export function toneNear(scale, tones, step, way = 0) {
  for (let away = way ? 1 : 0; away <= scale.length; away += 1) {
    for (const at of way ? [step + way * away] : [step - away, step + away]) {
      if (tones.some((tone) => Math.abs(mod(pitch(scale, at) - tone + 6, 12) - 6) < 0.5)) return at;
    }
  }
  return step;
}

/** The note leaned on to reach `to`: the scale's next one, from the side the tune comes from, or the other where that is no step. */
function leanOn(scale, from, to) {
  const way = from > to ? 1 : -1;
  const fits = (at) => at !== from && Math.abs(pitch(scale, at) - pitch(scale, to)) <= 2.1;
  return [to + way, to - way].find(fits) ?? null;
}

/** A letter's own turn of the cell: A is the cell, B its notes backwards, C upside down, D both. */
function turned(steps, letter) {
  const line = letter === 'B' || letter === 'D' ? [...steps].reverse() : [...steps];
  return letter === 'C' || letter === 'D' ? line.map((step) => 2 * line[0] - step) : line;
}

/**
 * One bar of a phrase. `k` is the bar of it, `sung` how many are sung, and
 * `closes` whether it is the form's last: that one comes home to the chord's own
 * root, on the next bar's first beat where there is one free. Bars are said in
 * pairs: the cell, each long note on the chord under it, then a shorter bar
 * that carries on from its last note to a held one. `leans` is how often a long
 * note is led into by a short one a step away in the scale, which therefore
 * always resolves. `chord(beat)` is `{ tones, root }` in semitones above the
 * key note; `last` the step the bar before ended on.
 *
 * Returns `{ beat, step, length, role }` notes, role `lean`, `main` or `end`.
 */
export function leadBar({ cell, letter = 'A', k, sung, closes = false, last = null, scale, chord, leans, beats: barBeats, random }) {
  const size = scale.length;
  const near = (beat, step, way) => toneNear(scale, chord(beat).tones, step, way);
  const home = (beat, step) => {
    const at = toneNear(scale, [chord(beat).root], step);
    return pitch(scale, at) > 12 ? at - size : pitch(scale, at) < 0 ? at + size : at;
  };
  if (k >= sung) return closes && k === sung ? [{ beat: 0, step: home(0, last ?? 0), length: Math.min(2, barBeats), role: 'end' }] : [];

  const steps = turned(cell.steps, letter);
  const long = cell.beats.map((beat, i) => ({ beat, step: steps[i], led: false }))
    .filter(({ beat }, i) => !(beat % 1 && cell.beats[i + 1] - beat <= 0.5));
  long.forEach((note) => { note.led = cell.beats.some((beat) => beat % 1 && note.beat - beat === 0.5); });
  // The whole phrase in one singer's octave, its top no higher than a tenth or so.
  const middle = long.reduce((sum, { step }) => sum + pitch(scale, step), 0) / long.length;
  const top = Math.max(...long.map(({ step }) => pitch(scale, step)));
  let shift = -size * Math.round((middle - 9) / 12);
  if (top + (12 * shift) / size > 12) shift -= size;
  const ends = k === sung - 1;
  let main;
  if (k % 2 === 0 && !(ends && sung > 1)) {
    // Notes that differ in the cell still differ once each is on its chord.
    main = [];
    long.forEach(({ beat, step, led }, i) => {
      const before = main[i - 1];
      const way = before ? Math.sign(step - long[i - 1].step) : 0;
      const at = near(beat, step + shift);
      main.push({ beat, step: way && (at - before.step) * way <= 0 ? near(beat, before.step, way) : at, led, role: 'main' });
    });
    if (ends) main.at(-1).role = 'end';
  } else {
    const [first, second = { beat: first.beat + 1 }] = long;
    const from = near(first.beat, last ?? first.step + shift);
    const falls = pitch(scale, from) > (closes ? 2 : 5) || (pitch(scale, from) > 2 && random() < 0.6);
    const between = near(second.beat, from, falls ? -1 : 1);
    const end = Math.min(Math.floor(second.beat) + 1, barBeats - 1) - (random() < 0.4 ? 0.5 : 0);
    const open = near(end, between, falls ? -1 : 1);
    // An asking phrase stops anywhere but home; the last one stops there.
    const asks = scale.length > 2 && home(end, open) === open ? near(end, open, falls ? 1 : -1) : open;
    const stops = closes && ends && sung >= 4 ? home(end, open) : asks;
    main = [{ beat: first.beat, step: from }, { beat: second.beat, step: between }]
      .filter(({ beat, step }, i) => beat < end && !(i && step === stops)).map((note) => ({ ...note, role: 'main' }));
    main.push({ beat: end, step: stops, role: 'end' });
  }

  const notes = [];
  main.forEach((note, i) => {
    const before = main[i - 1];
    const lean = random() < leans;
    if (before && note.beat % 1 === 0 && note.beat - before.beat >= 1 && (note.led || lean)) {
      const step = leanOn(scale, before.step, note.step);
      if (step !== null) notes.push({ beat: note.beat - 0.5, step, role: 'lean' });
    }
    notes.push({ beat: note.beat, step: note.step, role: note.role });
  });
  return notes.map((note, i) => {
    const room = (notes[i + 1]?.beat ?? barBeats) - note.beat;
    return { ...note, length: note.role === 'end' ? Math.min(2, Math.max(1, room)) : note.role === 'lean' ? 0.45 : Math.min(room, 1) };
  });
}
