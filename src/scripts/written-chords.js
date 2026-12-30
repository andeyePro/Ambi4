/**
 * Chords "as written": a symbol that sounds as it says, in or out of the key.
 *
 * Pure tables and arithmetic, shared by the engine (which plays them), the
 * genre compiler (which reads them) and the page (which lets a person enter
 * them). See docs/engine-v2-contract.md, "Chords as written".
 *
 * A symbol is an optional b or # (♭ ♯), a numeral and a suffix: bII7, VI7b9,
 * iim7b5. The numeral counts the MAJOR scale whatever the piece's mode, so a
 * symbol names one chord always: bVI is eight semitones above the tonic in
 * ionian and in aeolian. Upper case has a major third, lower case a minor one.
 */

/** The major scale the numerals count, in semitones above the tonic. */
export const NUMERAL_ROOTS = Object.freeze([0, 2, 4, 5, 7, 9, 11]);
const NUMERALS = Object.freeze(['i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii']);

/** Steps in the scale a written chord carries. */
export const WRITTEN_STEPS = 7;

/**
 * Every quality a written chord can have. `tones` maps a scale step above the
 * root to the semitones it sits at (1 is the ninth, 5 the sixth or thirteenth);
 * `stack` is the voicing, in scale steps, low to high (five notes at most, the
 * pad's own limit). `minor` picks the numeral's case, `suffix` its ending and
 * `name` what follows the note name.
 */
const quality = (minor, suffix, name, tones, stack) => Object.freeze({
  minor, suffix, name, tones: Object.freeze(tones), stack: Object.freeze(stack),
});
const TRIAD = [0, 2, 4];
const SEVENTH = [0, 2, 4, 6];
const NINTH = [0, 2, 4, 6, 8];
export const CHORD_QUALITIES = Object.freeze({
  maj: quality(false, '', '', { 2: 4, 4: 7 }, TRIAD),
  6: quality(false, '6', '6', { 2: 4, 4: 7, 5: 9 }, [0, 2, 4, 5]),
  7: quality(false, '7', '7', { 2: 4, 4: 7, 6: 10 }, SEVENTH),
  maj7: quality(false, 'maj7', 'maj7', { 2: 4, 4: 7, 6: 11 }, SEVENTH),
  9: quality(false, '9', '9', { 1: 2, 2: 4, 4: 7, 6: 10 }, NINTH),
  maj9: quality(false, 'maj9', 'maj9', { 1: 2, 2: 4, 4: 7, 6: 11 }, NINTH),
  13: quality(false, '13', '13', { 1: 2, 2: 4, 4: 7, 5: 9, 6: 10 }, [0, 2, 4, 6, 12]),
  '7b9': quality(false, '7b9', '7b9', { 1: 1, 2: 4, 4: 7, 6: 10 }, NINTH),
  '7#9': quality(false, '7#9', '7#9', { 1: 3, 2: 4, 4: 7, 6: 10 }, NINTH),
  '7b5': quality(false, '7b5', '7b5', { 2: 4, 4: 6, 6: 10 }, SEVENTH),
  '7#5': quality(false, '7#5', '7#5', { 2: 4, 4: 8, 6: 10 }, SEVENTH),
  sus4: quality(false, 'sus4', 'sus4', { 3: 5, 4: 7 }, [0, 3, 4]),
  '7sus4': quality(false, '7sus4', '7sus4', { 3: 5, 4: 7, 6: 10 }, [0, 3, 4, 6]),
  m: quality(true, '', 'm', { 2: 3, 4: 7 }, TRIAD),
  m6: quality(true, '6', 'm6', { 2: 3, 4: 7, 5: 9 }, [0, 2, 4, 5]),
  m7: quality(true, '7', 'm7', { 2: 3, 4: 7, 6: 10 }, SEVENTH),
  mmaj7: quality(true, 'maj7', 'mmaj7', { 2: 3, 4: 7, 6: 11 }, SEVENTH),
  m9: quality(true, '9', 'm9', { 1: 2, 2: 3, 4: 7, 6: 10 }, NINTH),
  mmaj9: quality(true, 'maj9', 'mmaj9', { 1: 2, 2: 3, 4: 7, 6: 11 }, NINTH),
  m13: quality(true, '13', 'm13', { 1: 2, 2: 3, 4: 7, 5: 9, 6: 10 }, [0, 2, 4, 6, 12]),
  m7b9: quality(true, '7b9', 'm7b9', { 1: 1, 2: 3, 4: 7, 6: 10 }, NINTH),
  'm7#5': quality(true, '7#5', 'm7#5', { 2: 3, 4: 8, 6: 10 }, SEVENTH),
  m7b5: quality(true, 'm7b5', 'm7b5', { 2: 3, 4: 6, 6: 10 }, SEVENTH),
  dim7: quality(true, 'dim7', 'dim7', { 2: 3, 4: 6, 6: 9 }, SEVENTH),
});

/** The suffixes a person may choose, in the order a menu lists them. */
export const WRITTEN_SUFFIXES = Object.freeze([
  '', '6', '7', 'maj7', '9', 'maj9', '13', '7b9', '7#9', '7b5', '7#5', 'm7b5', 'dim7', 'sus4', '7sus4',
]);
export const WRITTEN_ACCIDENTALS = Object.freeze(['', 'b', '#']);

/** Other spellings of the same suffix. */
const SUFFIX_ALIASES = Object.freeze({
  M7: 'maj7', M9: 'maj9', '\u00f8': 'm7b5', '\u00f87': 'm7b5', o7: 'dim7', '\u00b07': 'dim7',
});

const own = (table, key) => Object.prototype.hasOwnProperty.call(table, key);
const TOKEN = /^([b#]?)([ivIV]+)(.*)$/;

/** `token` cut into its parts, spelled plainly; null when there is no numeral in it. */
export function splitWrittenChord(token) {
  const text = (typeof token === 'string' ? token.trim() : '').replace(/\u266d/g, 'b').replace(/\u266f/g, '#');
  const match = TOKEN.exec(text);
  const degree = match ? NUMERALS.indexOf(match[2].toLowerCase()) : -1;
  // One case throughout: "iV" is a slip, and the case decides the third.
  if (degree < 0 || (match[2] !== match[2].toLowerCase() && match[2] !== match[2].toUpperCase())) return null;
  const suffix = own(SUFFIX_ALIASES, match[3]) ? SUFFIX_ALIASES[match[3]] : match[3];
  return { accidental: match[1], numeral: match[2], degree, minor: match[2] === match[2].toLowerCase(), suffix };
}

/** The quality a numeral's case and a suffix name together, or null. */
function qualityOf(minor, suffix) {
  // These say their own third (or have none), so either case may carry them.
  if (suffix === 'm7b5' || suffix === 'dim7' || suffix === 'sus4' || suffix === '7sus4') return suffix;
  if (minor && suffix === '7b5') return 'm7b5';
  const found = Object.keys(CHORD_QUALITIES)
    .find((id) => CHORD_QUALITIES[id].minor === minor && CHORD_QUALITIES[id].suffix === suffix);
  return found ?? null;
}

/**
 * One symbol as written: `{ token, degree, minor, suffix, root, quality }`,
 * `root` 0-11 semitones above the tonic. Null when it is not one
 * (writtenChordFault says why).
 */
export function parseWrittenChord(token) {
  const parts = splitWrittenChord(token);
  const id = parts ? qualityOf(parts.minor, parts.suffix) : null;
  if (!id) return null;
  const shift = parts.accidental === 'b' ? -1 : parts.accidental === '#' ? 1 : 0;
  return {
    token: `${parts.accidental}${parts.numeral}${parts.suffix}`,
    degree: parts.degree,
    minor: parts.minor,
    suffix: parts.suffix,
    root: (NUMERAL_ROOTS[parts.degree] + shift + 12) % 12,
    quality: id,
  };
}

/**
 * A parsed chord as harmony.seed stores it. `degree` and `extension` are for a
 * build that knows no written chords: the colour its own suffix law reads.
 */
export function writtenSlot({ degree, root, quality: id, bars }) {
  const { suffix } = CHORD_QUALITIES[id];
  const slot = { degree, extension: /9|13/.test(suffix) ? 1 : /7/.test(suffix) ? 0 : -1, root, quality: id };
  // How long the chord lasts, where its loop says so.
  if (bars) slot.bars = bars;
  return slot;
}

/** Why `token` is not a written chord, in words; null when it is one. */
export function writtenChordFault(token) {
  if (parseWrittenChord(token)) return null;
  const parts = splitWrittenChord(token);
  if (!parts) return `"${token}" is not a chord: write a numeral from I to VII, with b or # before it if you want one.`;
  if (parts.minor && parts.suffix === '7#9') {
    return `"${token}" cannot be played: a #9 is the same note as the minor third. Write it in capitals, as ${parts.accidental}${parts.numeral.toUpperCase()}7#9.`;
  }
  return `"${token}": the app does not know the ending "${parts.suffix}". Use one of: ${WRITTEN_SUFFIXES.filter(Boolean).join(', ')}, or none for a plain chord.`;
}

/** Whether `slot` carries a chord as written, and one this build can play. */
export function isWrittenSlot(slot) {
  if (!slot || typeof slot !== 'object' || typeof slot.quality !== 'string' || !own(CHORD_QUALITIES, slot.quality)) return false;
  if (!Number.isInteger(slot.degree) || slot.degree < 0 || slot.degree >= WRITTEN_STEPS) return false;
  if (!Number.isInteger(slot.root) || slot.root < 0 || slot.root > 11) return false;
  return Math.abs(rootAtStep(slot.root, slot.degree) - NUMERAL_ROOTS[slot.degree]) <= 1;
}

/** `root` in the octave that puts it nearest its numeral (so bI is -1, #VII is 12). */
function rootAtStep(root, degree) {
  const away = (((root - NUMERAL_ROOTS[degree]) % 12) + 12) % 12;
  return NUMERAL_ROOTS[degree] + (away > 6 ? away - 12 : away);
}

/** The numeral a root is usually written on: bII, bIII, #IV, bVI, bVII. */
const USUAL_DEGREE = Object.freeze([0, 1, 1, 2, 2, 3, 3, 4, 5, 5, 6, 6]);
export const usualDegree = (root) => USUAL_DEGREE[((Math.round(root) % 12) + 12) % 12];

/** A written slot back as its symbol: `{ degree: 1, root: 1, quality: '7' }` is "bII7". */
export function writtenSymbol(slot) {
  const kind = CHORD_QUALITIES[slot.quality];
  const shift = rootAtStep(slot.root, slot.degree) - NUMERAL_ROOTS[slot.degree];
  const numeral = kind.minor ? NUMERALS[slot.degree] : NUMERALS[slot.degree].toUpperCase();
  return `${shift < 0 ? 'b' : shift > 0 ? '#' : ''}${numeral}${kind.suffix}`;
}

/**
 * The seven-step scale a written chord is played in, indexed from the TONIC's
 * step like any mode here: the chord's own tones sit on steps d, d+2, d+4 ...
 * and every other step keeps `base`'s note, moved to the nearest free semitone
 * only where a chord tone has taken it or it would break the ascending order.
 * Steps may fall below 0 or above 11 (bII7's seventh is under the tonic); they
 * always ascend, inside one octave.
 */
export function writtenScaleSteps(base, root, qualityId, degree = usualDegree(root)) {
  const { tones } = CHORD_QUALITIES[qualityId];
  const n = WRITTEN_STEPS;
  const low = rootAtStep(root, degree);
  // Worked upward from the chord's root, so its tones are where the table says.
  const line = new Array(n + 1).fill(null);
  line[0] = low;
  line[n] = low + 12;
  for (const [step, semis] of Object.entries(tones)) line[Number(step)] = low + semis;
  const wanted = (step) => base[(degree + step) % n] + 12 * Math.floor((degree + step) / n);
  for (let from = 0; from < n; from += 1) {
    if (line[from + 1] !== null) continue;
    let to = from + 1;
    while (line[to] === null) to += 1;
    const run = to - from - 1;
    // At most two free steps in a row, and never more semitones than a fourth.
    let best = null;
    const place = (picked) => {
      if (picked.length === run) {
        const cost = picked.reduce((sum, v, i) => sum + Math.abs(v - wanted(from + 1 + i)), 0);
        if (!best || cost < best.cost) best = { cost, picked };
        return;
      }
      const after = picked.length ? picked[picked.length - 1] : line[from];
      for (let v = after + 1; v <= line[to] - (run - picked.length); v += 1) place([...picked, v]);
    };
    place([]);
    best.picked.forEach((v, i) => { line[from + 1 + i] = v; });
  }
  const out = new Array(n);
  for (let step = 0; step < n; step += 1) {
    const at = degree + step;
    out[at % n] = line[step] - 12 * Math.floor(at / n);
  }
  return out;
}

/**
 * The scale steps a written chord sounds, above its own root. `extension` is
 * the hand-set nudge of a voicing: 0 is the symbol, +1 adds the next colour
 * (a seventh, then a ninth) and -1 drops the top one, never below three notes.
 */
export function writtenStack(qualityId, extension = 0) {
  const { stack } = CHORD_QUALITIES[qualityId];
  if (extension < 0) return stack.length > 3 ? stack.slice(0, -1) : [...stack];
  if (extension > 0 && stack.length < 5) {
    const next = [6, 8].find((step) => step > stack[stack.length - 1] && !(step === 6 && stack.includes(5)));
    if (next !== undefined) return [...stack, next];
  }
  return [...stack];
}

const LETTERS = 'CDEFGAB';
/** Each pitch class as it is usually spelled, away from any key. */
const USUAL_NAMES = Object.freeze(['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B']);
/** The minor keys usually written with sharps. */
const MINOR_TONICS = Object.freeze({ 1: 'C#', 8: 'G#' });

/**
 * A chord's root as a musician spells it. In a key (`key`, the tonic's pitch
 * class; `minor`, whether its third is) the letter is the numeral's own, so
 * bII in C is Db, VI in E is C# and bV in C is Gb. `degree` is the numeral's
 * step, the usual one when it is not given. With no key, or where that would
 * need a Cb, an E# or a double accidental, the usual spelling.
 */
export function spellRoot(rootPc, { key = null, minor = false, degree = null } = {}) {
  const pc = ((Math.round(rootPc) % 12) + 12) % 12;
  const usual = USUAL_NAMES[pc];
  if (!Number.isFinite(key)) return usual;
  const keyPc = ((Math.round(key) % 12) + 12) % 12;
  const tonic = (minor && MINOR_TONICS[keyPc]) || USUAL_NAMES[keyPc];
  const letter = (LETTERS.indexOf(tonic[0]) + (degree ?? usualDegree(pc - keyPc))) % 7;
  const away = (pc - NUMERAL_ROOTS[letter] + 12) % 12;
  if (away !== 0 && away !== 1 && away !== 11) return usual;
  const name = `${LETTERS[letter]}${away === 1 ? '#' : away === 11 ? 'b' : ''}`;
  return ['Cb', 'Fb', 'E#', 'B#'].includes(name) ? usual : name;
}

/**
 * The name of a chord as it was written: writtenName(9, '7b9') is "A7b9".
 * `extension` -1 is the chord without its seventh, which makes a diminished or
 * an augmented triad of two of them. `context` is spellRoot's.
 */
export function writtenName(rootPc, qualityId, { extension = 0, ...context } = {}) {
  const triad = extension < 0 ? { m7b5: 'dim', '7#5': 'aug' }[qualityId] : null;
  return `${spellRoot(rootPc, context)}${triad ?? CHORD_QUALITIES[qualityId]?.name ?? ''}`;
}

const SPOKEN = Object.freeze({
  '': 'major', m: 'minor', dim: 'diminished', aug: 'augmented', maj7: 'major 7', maj9: 'major 9',
  '7b9': '7 flat 9', '7#9': '7 sharp 9', '7b5': '7 flat 5', '7#5': '7 sharp 5', sus4: 'sus 4', '7sus4': '7 sus 4',
  m6: 'minor 6', m7: 'minor 7', mmaj7: 'minor major 7', m9: 'minor 9', mmaj9: 'minor major 9', m13: 'minor 13',
  m7b9: 'minor 7 flat 9', 'm7#5': 'minor 7 sharp 5', m7b5: 'minor 7 flat 5', dim7: 'diminished 7',
});
/** A chord name for a person to read: "Bbm7" is "B\u266d minor 7". */
export function chordWords(name) {
  const [, letter, accidental, rest] = /^([A-G])([#b]?)(.*)$/.exec(name) ?? [];
  if (!letter) return name;
  const sign = accidental === 'b' ? '\u266d' : accidental === '#' ? '\u266f' : '';
  return `${letter}${sign} ${SPOKEN[rest] ?? rest}`;
}
