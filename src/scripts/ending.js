/**
 * How a piece opens, and how it ends when it is told to finish: a few last bars of chords, a
 * slowing, and one chord the whole band lands on. An intro is bars of chords
 * before the piece's own begin.
 *
 *   { chords: 'I7 IV7 | I7 V7 | I7', slows: 0.25 }      an ending
 *   'V7 | IV7 | I7 IV7 | I7 V7'                         an intro
 *
 * Bars are divided by |, the chords in a bar share it evenly, and the last bar
 * is the chord everyone holds. `slows` is how much slower the last bar before
 * it has become by its end, 0 to 0.5. See docs/engine-v2-contract.md, "Endings".
 */
import { parseWrittenChord, writtenChordFault, writtenSlot } from './written-chords.js';

const BARS_MAX = 8;
const IN_BAR_MAX = 4;
export const ENDING_SLOWS_MAX = 0.5;

const barsOf = (text) => String(text).split('|').map((bar) => bar.split(/\s+/).filter(Boolean));

/** Why `text` is not bars of chords, in words that call it `what`; null when it is, or is empty. */
function barsFault(text, what) {
  if (!String(text).trim()) return null;
  const bars = barsOf(text);
  if (bars.some((bar) => !bar.length)) return `${what} has an empty bar: put a chord on each side of every |.`;
  if (bars.length > BARS_MAX) return `${what} has ${BARS_MAX} bars at most.`;
  if (bars.some((bar) => bar.length > IN_BAR_MAX)) return `${what} has ${IN_BAR_MAX} chords a bar at most.`;
  for (const chord of bars.flat()) if (writtenChordFault(chord)) return writtenChordFault(chord);
  return null;
}

/** The same for an intro, and for an ending, whose last bar everyone holds. */
export const introFault = (text) => barsFault(text, 'An intro');
export const endingFault = (text) => barsFault(text, 'An ending')
  ?? (barsOf(text).pop().length > 1 ? 'The last bar of an ending is one chord, for everyone to hold.' : null);

const tidy = (text) => barsOf(text).map((bar) => bar.join(' ')).join(' | ');

/** `value` as an intro the engine can play, or null. */
export const cleanIntro = (value) => (typeof value === 'string' && value.trim() && !introFault(value) ? tidy(value) : null);

/** `value` as an ending the engine can play, or null. */
export function cleanEnding(value) {
  if (!value || typeof value !== 'object' || typeof value.chords !== 'string') return null;
  if (!value.chords.trim() || endingFault(value.chords)) return null;
  const slows = Number(value.slows);
  return {
    chords: tidy(value.chords),
    slows: Number.isFinite(slows) ? Math.min(ENDING_SLOWS_MAX, Math.max(0, slows)) : 0,
  };
}

/** The most bars a piece may take to loosen up after its last player is in. */
export const LOOSENS_BARS_MAX = 32;

/**
 * `value` as how a piece loosens up, `{ from, bars }`, or null for one that
 * plays at its full randomness throughout: `from` (0..1) is the share of it the
 * piece opens with, `bars` how long after its last player comes in it is all there.
 */
export function cleanLoosens(value) {
  if (!value || typeof value !== 'object' || !(value.from >= 0 && value.from < 1)) return null;
  const bars = Math.round(Number(value.bars));
  return { from: value.from, bars: Number.isFinite(bars) ? Math.min(LOOSENS_BARS_MAX, Math.max(0, bars)) : 8 };
}

/** The bars of clean `chords`, each a list of written chords. */
export const chordBars = (chords) => barsOf(chords).map((bar) => bar.map((chord) => writtenSlot(parseWrittenChord(chord))));

/** How many bars a turn of the tracks that take turns lasts, `{ min, max }` in whole phrases of four; null for none. */
export function cleanTurns(value) {
  const ends = [value?.min ?? value, value?.max ?? value];
  if (!ends.every(Number.isFinite)) return null;
  const [min, max] = ends.map((bars) => 4 * Math.min(8, Math.max(1, Math.round(bars / 4)))).sort((a, b) => a - b);
  return { min, max };
}

/** A melody's phrase form, one letter A to D a phrase ("AAB"), or null. */
export const cleanPhraseForm = (value) => (typeof value === 'string' && value.toUpperCase().replace(/[^A-D]/g, '').slice(0, 8)) || null;
