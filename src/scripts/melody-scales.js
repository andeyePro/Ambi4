/**
 * melody-scales.js — the melody's own scale, in cents above the key note.
 *
 * Without one the melody follows the chords. With one it is sung in that scale
 * whatever the chord is, and a note may lie between two piano keys: a hundred
 * cents is one key. What is stored, in `tracks.melody.scaleCents`, is always the
 * list itself; MELODY_SCALES are the ones Rules offers by name.
 */
const PIANO_BLUES = [0, 300, 500, 600, 700, 1000];

const NOTES_MAX = 24;

/** A list of cents, sorted, within the octave and without repeats; null for fewer than two. */
export function cleanScaleCents(value) {
  if (!Array.isArray(value)) return null;
  const cents = value.filter((c) => typeof c === 'number' && Number.isFinite(c))
    .map((c) => Math.round(c * 10) / 10).filter((c) => c >= 0 && c < 1200)
    .sort((a, b) => a - b);
  const own = cents.filter((c, i) => i === 0 || c - cents[i - 1] >= 1).slice(0, NOTES_MAX);
  return own.length > 1 ? own : null;
}

/**
 * A melody row's scale: undefined where it says nothing. `blueNotes` is the
 * setting this one replaced; a link or genre carrying it gets the same scale.
 */
export function scaleCentsOf(row) {
  if (!row || typeof row !== 'object') return undefined;
  if ('scaleCents' in row) return cleanScaleCents(row.scaleCents);
  return Number(row.blueNotes) > 0 ? PIANO_BLUES.slice() : undefined;
}

/** The scales the Rules offer the melody by name. */
export const MELODY_SCALES = Object.freeze([
  // The third, fifth and seventh early blues singers centred on: Cutting,
  // "Microtonal Analysis of Blue Notes and the Blues Scale" (2019). The key
  // note, fourth and fifth are the pure ones.
  { id: 'sung-blues', label: 'Blues, as sung', cents: [0, 319, 498, 583, 702, 1038] },
  { id: 'piano-blues', label: 'Blues, as on a piano', cents: [0, 300, 500, 600, 700, 1000] },
  // Both pentatonics and the flat fifth: a third that can be either, over a seventh chord.
  { id: 'mixed-blues', label: 'Blues, major and minor mixed', cents: [0, 200, 300, 400, 500, 600, 700, 900, 1000] },
  { id: 'minor-pentatonic', label: 'Minor pentatonic', cents: [0, 300, 500, 700, 1000] },
  { id: 'major-pentatonic', label: 'Major pentatonic', cents: [0, 200, 400, 700, 900] },
  { id: 'pure-major', label: 'Major, pure ratios', cents: [0, 204, 386, 498, 702, 884, 1088] },
  { id: 'harmonics', label: 'Harmonics 8 to 16', cents: [0, 204, 386, 551, 702, 841, 969, 1088] },
  { id: 'quarter-tones', label: 'Major with quarter-tone third and seventh', cents: [0, 200, 350, 500, 700, 900, 1050] },
  { id: 'five-equal', label: 'Five equal steps', cents: [0, 240, 480, 720, 960] },
]);

/** What a scale is called on screen: its name, or its cents. */
export function scaleCentsWords(cents) {
  const named = MELODY_SCALES.find((s) => s.cents.join() === cents.join());
  return named ? named.label : `${cents.join(' ')} cents`;
}
