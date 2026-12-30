/**
 * Chords made from a song form: a skeleton of parts (a 12-bar blues, an AABA
 * tune) and a few rules with odds, giving different chords each time that
 * always fill exactly the same bars.
 *
 * Pure and seeded, shared by the engine (which makes a new set as it plays),
 * the genre compiler (which makes the first) and the Rules panel. See
 * docs/engine-v2-contract.md, "Chords from a song form".
 *
 * The rules are M. J. Steedman's, "A Generative Grammar for Jazz Chord
 * Sequences", Music Perception 2(1), 1984; his rule numbers are given below.
 * M. Rohrmeier, "The Syntax of Jazz Harmony: Diatonic Tonality, Phrase
 * Structure, and Form", Music Theory & Analysis 7(1), 2020, is the later
 * account of the same dependencies (each chord prepares the one after it).
 *
 *   { parts: { A: [{ chord: 'I', bars: 2 }, ...], B: [...] },
 *     order: 'AABA',
 *     odds: { plagal, prepare, minor, tritone, passing, climb },   0 to 1
 *     shortest: 1 | 0.5,                 bars, the shortest chord a rule makes
 *     fresh: 'pass' | 'section' | 'piece' }      when new chords are made
 */
import {
  CHORD_QUALITIES, isWrittenSlot, parseWrittenChord, usualDegree, writtenChordFault,
} from './written-chords.js';

export const CHANGE_PARTS = Object.freeze(['A', 'B', 'C', 'D']);
export const CHANGE_RULES = Object.freeze(['plagal', 'prepare', 'minor', 'tritone', 'passing', 'climb']);
export const CHANGE_FRESH = Object.freeze(['pass', 'section', 'piece']);
export const CHANGE_SHORTEST = Object.freeze([1, 0.5]);
export const CHANGE_ORDER_MAX = 8;
export const CHANGE_PART_CHORDS_MAX = 16;
export const CHANGE_CHORD_BARS_MAX = 16;
/** The most chords one time through may hold: a 32-bar tune in half bars. */
export const CHANGE_SLOTS_MAX = 64;
/** How far back from its cadence `prepare` may reach: Steedman's longest chain. */
const PREPARE_MAX = 5;

const slots = (text) => text.split(' ').map((entry) => {
  const [chord, bars] = entry.split(':');
  return { chord, bars: Number(bars) };
});
/** The forms the Rules panel can start from. */
export const CHANGE_STARTS = Object.freeze({
  blues: {
    parts: { A: slots('I:2 I7:2 IV:2 I:2 V7:2 I:2') },
    order: 'A',
    odds: { plagal: 0.6, prepare: 0.6, minor: 0.8, tritone: 0.15, passing: 0.2, climb: 0.1 },
    shortest: 1,
    fresh: 'pass',
  },
  aaba: {
    parts: {
      A: slots('I:1 vi7:1 ii7:1 V7:1 I:1 vi7:1 ii7:0.5 V7:0.5 I:1'),
      B: slots('III7:2 VI7:2 II7:2 V7:2'),
    },
    order: 'AABA',
    odds: { plagal: 0.2, prepare: 0.4, minor: 0.8, tritone: 0.2, passing: 0.2, climb: 0.1 },
    shortest: 0.5,
    fresh: 'pass',
  },
});

const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const inHalves = (bars) => Number.isInteger(bars * 2);
const plainOrder = (order) => (typeof order === 'string' ? order.replace(/[\s,-]+/g, '').toUpperCase() : '');
const barsWords = (bars) => {
  const whole = Math.floor(bars);
  const words = `${whole || bars === whole ? whole : ''}${bars === whole ? '' : '\u00bd'}`;
  return `${words} bar${bars <= 1 && bars > 0 ? '' : 's'}`;
};

/** How many bars one part lasts, or the whole form when no part is named. */
export function changesBars(changes, part = null) {
  const barsOf = (id) => (changes?.parts?.[id] ?? []).reduce((sum, entry) => sum + (Number(entry.bars) || 0), 0);
  return part ? barsOf(part) : [...plainOrder(changes?.order)].reduce((sum, id) => sum + barsOf(id), 0);
}
export const changesBarsWords = (changes, part = null) => barsWords(changesBars(changes, part));

/** Why `value` is not a song form this build can play, in words; null when it is one. */
export function changesFault(value) {
  if (!isObject(value) || !isObject(value.parts)) return 'A song form needs a part A with at least one chord.';
  const order = plainOrder(value.order);
  if (!order) return 'Write the order the parts are played in, such as AABA. One part on its own is A.';
  if (order.length > CHANGE_ORDER_MAX) return `The order holds up to ${CHANGE_ORDER_MAX} parts; this one has ${order.length}.`;
  const strange = [...order].find((id) => !CHANGE_PARTS.includes(id));
  if (strange) return `The order uses the letters A to D; "${strange}" is not one of them.`;
  for (const id of CHANGE_PARTS) {
    const part = value.parts[id];
    if (!Array.isArray(part) || !part.length) {
      if (order.includes(id)) return `The order plays part ${id}, which has no chords.`;
      continue;
    }
    if (part.length > CHANGE_PART_CHORDS_MAX) return `Part ${id} holds up to ${CHANGE_PART_CHORDS_MAX} chords; it has ${part.length}.`;
    for (const entry of part) {
      const fault = writtenChordFault(entry?.chord);
      if (fault) return `Part ${id}: ${fault}`;
      const bars = Number(entry.bars);
      if (!(bars >= 0.5 && bars <= CHANGE_CHORD_BARS_MAX) || !inHalves(bars)) {
        return `Part ${id}: ${entry.chord} lasts from half a bar to ${CHANGE_CHORD_BARS_MAX} bars, in half bars.`;
      }
    }
    if (!Number.isInteger(changesBars(value, id))) {
      return `Part ${id} is ${changesBarsWords(value, id)} long: a part ends at the end of a bar, so make it a whole number.`;
    }
  }
  const total = changesBars(value);
  const shortest = Number(value.shortest) === 0.5 ? 0.5 : 1;
  const written = [...order].reduce((sum, id) => sum + value.parts[id].length, 0);
  if (Math.max(total / shortest, written) > CHANGE_SLOTS_MAX) {
    return `The whole form is ${barsWords(total)}: the most is ${CHANGE_SLOTS_MAX} bars, or ${CHANGE_SLOTS_MAX / 2} when chords may be half a bar.`;
  }
  return null;
}

/** A song form in its one stored shape, or null when it is not one (changesFault says why). */
export function cleanChanges(value) {
  if (changesFault(value)) return null;
  const parts = {};
  for (const id of CHANGE_PARTS) {
    if (!Array.isArray(value.parts[id]) || !value.parts[id].length) continue;
    parts[id] = value.parts[id].map((entry) => ({ chord: parseWrittenChord(entry.chord).token, bars: Number(entry.bars) }));
  }
  const oddsOf = (id) => {
    const odds = Number(isObject(value.odds) ? value.odds[id] : 0);
    return Number.isFinite(odds) ? Math.min(1, Math.max(0, odds)) : 0;
  };
  return {
    parts,
    order: plainOrder(value.order),
    odds: Object.fromEntries(CHANGE_RULES.map((id) => [id, oddsOf(id)])),
    shortest: Number(value.shortest) === 0.5 ? 0.5 : 1,
    fresh: CHANGE_FRESH.includes(value.fresh) ? value.fresh : 'pass',
  };
}

const MAJOR_SEVENTHS = new Set(['7', '9', '13', '7b9', '7#9', '7b5', '7#5', '7sus4']);
const MINOR_SEVENTHS = new Set(['m7', 'm9', 'm13', 'm7b9', 'm7#5', 'm7b5']);
/** A chord with a seventh leads on to the next: Steedman's "x7" and "xm7". */
const leads = (quality) => MAJOR_SEVENTHS.has(quality) || MINOR_SEVENTHS.has(quality);
const isPlain = (quality) => !leads(quality) && quality !== 'dim7';
const isMajor = (quality) => isPlain(quality) && quality !== 'sus4' && !CHORD_QUALITIES[quality].minor;
/** What the first part of a split leading chord sounds as: the chord without its seventh (rule 1). */
const withoutSeventh = (quality) => (quality === '7sus4' ? 'sus4' : quality === 'm7b5' ? quality
  : MAJOR_SEVENTHS.has(quality) ? 'maj' : MINOR_SEVENTHS.has(quality) ? 'm' : quality);

/** A chord `semitones` and `steps` of the scale above `from`. */
function above(from, semitones, steps, quality) {
  const root = (from.root + semitones) % 12;
  const degree = (from.degree + steps) % 7;
  // Spelled on its own numeral where one accidental allows, else as usual.
  return { root, quality, degree: isWrittenSlot({ degree, root, quality }) ? degree : usualDegree(root) };
}

/** One part, its rules applied. Times are bars from its start. */
function makePart(part, { odds, shortest }, rng) {
  const hit = (rule) => odds[rule] > 0 && rng() < odds[rule];
  let at = 0;
  // Each piece remembers the written chord whose time it is (`home`); `made`
  // is a chord a substitution has replaced, which no rule replaces again.
  let line = part.map(({ chord, bars }) => {
    const { root, quality, degree } = parseWrittenChord(chord);
    const home = { quality, start: at, end: at + bars };
    at += bars;
    return { root, quality, degree, start: home.start, end: home.end, home, made: false, moved: false };
  });
  const steps = CHANGE_SHORTEST.filter((step) => step >= shortest);
  /** Where the bar (or half bar) that ends at `time` starts. */
  const gridBefore = (time, step) => (Math.ceil(time / step - 1e-9) - 1) * step;

  /** Cut the piece holding `start` to `end` so that it is a piece of its own; null when it cannot be. */
  const cut = (start, end) => {
    const i = line.findIndex((piece) => piece.start <= start && piece.end >= end);
    if (i < 0) return null;
    const whole = line[i];
    for (const length of [end - start, start - whole.start, whole.end - end]) {
      if (length > 0 && length < shortest && length !== whole.end - whole.start) return null;
    }
    const middle = { ...whole, start, end };
    line.splice(i, 1, ...[{ ...whole, end: start }, middle, { ...whole, start: end }].filter((p) => p.end > p.start));
    return middle;
  };
  /** The last bar (or half bar) of a leading chord, which carries its seventh and stays. */
  const cadenceStart = (home, step) => Math.max(home.start, gridBefore(home.end, step));

  // Rule 2: x becomes x and its subdominant, each half as long. Only a chord
  // without a seventh: one that leads on keeps its time and resolves.
  const plagal = (start, end) => {
    const length = end - start;
    const step = length > 1 ? 1 : 0.5;
    const middle = start + Math.ceil(length / 2 / step) * step;
    if (middle - start < shortest || end - middle < shortest) return;
    if (hit('plagal')) {
      const half = cut(middle, end);
      if (half) Object.assign(half, above(half, 5, 3, 'maj'), { moved: true });
      return;
    }
    plagal(start, middle);
    plagal(middle, end);
  };
  if (odds.plagal > 0) for (const { home } of [...line]) if (isPlain(home.quality)) plagal(home.start, home.end);

  // Rules 3a and 3b, back from each chord with a seventh: what comes before it
  // becomes its dominant seventh, then the dominant seventh of that, and so on.
  if (odds.prepare > 0) {
    for (const { home, root, degree } of line.filter((piece) => leads(piece.quality)).reverse()) {
      const step = steps.length > 1 && rng() < 0.5 ? steps[1] : steps[0];
      let target = { root, degree, quality: home.quality };
      let time = cadenceStart(home, step);
      for (let n = 0; n < PREPARE_MAX && time > 0; n += 1) {
        const before = line.find((piece) => piece.start < time && piece.end >= time);
        const start = before ? Math.max(before.start, gridBefore(time, step)) : 0;
        // His restriction on w, and the chord the part opens on, which is the
        // form itself (unless it leads: then its first half may be prepared).
        if (!before || before.made || before.quality === 'dim7'
          || (leads(before.quality) && time === before.home.end)
          || (start === 0 && !leads(before.quality)) || !hit('prepare')) break;
        const piece = cut(start, time);
        if (!piece) break;
        const quality = !MINOR_SEVENTHS.has(target.quality) && hit('minor') ? 'm7' : '7';
        Object.assign(piece, above(target, 7, 4, quality), { made: true });
        target = piece;
        time = start;
      }
    }
  }

  // Rule 5: the last two of three or more equal steps on one major chord
  // become the minor sevenths one and two steps above it.
  if (odds.climb > 0) {
    const free = (piece) => !piece.made && (isMajor(piece.quality) || MAJOR_SEVENTHS.has(piece.quality));
    // The runs first: what the rule writes is not a run of its own.
    const runs = [];
    for (const piece of line) {
      const run = runs[runs.length - 1];
      if (!free(piece)) continue;
      if (run && run.last.end === piece.start && run.last.root === piece.root) run.last = piece;
      else if (isPlain(piece.quality)) runs.push({ start: piece.start, last: piece });
    }
    for (const { start, last } of runs) {
      const { home, quality } = last;
      for (const step of steps) {
        const end = leads(quality) && last.end === home.end ? cadenceStart(home, step) : last.end;
        if (end - start < 3 * step) continue;
        if (hit('climb')) {
          const second = cut(end - 2 * step, end - step);
          const third = second && cut(end - step, end);
          if (third) {
            const from = { root: second.root, degree: second.degree };
            Object.assign(second, above(from, 2, 1, 'm7'), { made: true });
            Object.assign(third, above(from, 4, 2, 'm7'), { made: true });
          }
        }
        break;
      }
    }
  }

  // Rule 1 undone where nothing used it: the untouched pieces of one written
  // chord are that chord again, whole. A piece cut off before the end of a
  // chord with a seventh has not got the seventh yet.
  line = line.reduce((out, piece) => {
    const before = out[out.length - 1];
    const own = (p) => !p.made && !p.moved;
    if (before && own(before) && own(piece) && before.home === piece.home) before.end = piece.end;
    else out.push({ ...piece });
    return out;
  }, []);
  for (const piece of line) if (!piece.made && !piece.moved && piece.end < piece.home.end) piece.quality = withoutSeventh(piece.quality);

  // Rule 4: a dominant seventh a fifth above the chord after it becomes the one
  // a semitone above it, minor when it leads to a minor seventh.
  for (let i = line.length - 2; i >= 0; i -= 1) {
    const next = line[i + 1];
    if (!MAJOR_SEVENTHS.has(line[i].quality) || next.quality === 'dim7' || line[i].root !== (next.root + 7) % 12) continue;
    if (hit('tritone')) Object.assign(line[i], above(next, 1, 1, MINOR_SEVENTHS.has(next.quality) ? 'm7' : '7'), { made: true });
  }

  // Rule 6: the end of a chord becomes the diminished seventh a semitone up,
  // on the way to a chord a tone up.
  if (odds.passing > 0) {
    for (let i = 0; i + 1 < line.length; i += 1) {
      const piece = line[i];
      if (piece.made || !isPlain(piece.quality) || line[i + 1].root !== (piece.root + 2) % 12) continue;
      const step = steps.find((size) => piece.end - piece.start >= 2 * size);
      if (!step || !hit('passing')) continue;
      const last = cut(piece.end - step, piece.end);
      if (last) Object.assign(last, above(last, 1, 0, 'dim7'), { made: true });
    }
  }
  return line.map(({ root, quality, degree, start, end }) => ({ root, quality, degree, bars: end - start }));
}

/**
 * One time through the form: `[{ root, quality, degree, bars }]`, always the
 * form's own number of bars. A part played twice is the same both times. Null
 * when `changes` is not a song form, and then nothing is drawn.
 */
export function makeChanges(changes, rng = Math.random) {
  const form = cleanChanges(changes);
  if (!form) return null;
  const made = {};
  for (const id of new Set(form.order)) made[id] = makePart(form.parts[id], form, rng);
  return [...form.order].flatMap((id) => made[id].map((slot) => ({ ...slot })));
}
