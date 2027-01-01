/**
 * ambient-engine.js — procedural six-track ambient generator.
 *
 * Pure Web Audio API, no dependencies, no assets, no network. Import from an
 * Astro page's <script type="module"> and drive it with createEngine().
 *
 * Importing this module in a non-browser environment is safe: nothing touches
 * AudioContext until arm() or start() is called, and the voice library is
 * pulled in with a dynamic import from there (falling back to the built-in sine
 * voices below if it is missing).
 *
 * Layout of this file:
 *   1. music theory tables + pure helpers (unit-testable, no audio)
 *   2. parameter validation
 *   3. phrase / harmony / structure / arp / percussion generators (pure)
 *   4. fallback voices + audio graph
 *   5. scheduler + public engine
 */

// The parameter registry is the ONE table both this sanitiser and the page
// read (dial-control-plane phase 1): pure frozen data, no audio, no DOM —
// importing it keeps this module's import-anywhere promise intact.
import { PARAM_REGISTRY, RESERVED_TOKENS as REGISTRY_TOKENS, patchSectionRows, patchSections } from './param-registry.js';

// Re-exported so the page (and anything else driving the engine) reads the
// SAME table the sanitiser above is built from — the phase-1 contract.
export { PARAM_REGISTRY, RESERVED_TOKENS, paramRow, isRangeable } from './param-registry.js';
// v0.0.251: which Filter dials each type listens to, and the Vowel filter's
// letters — the page's editors read both from here rather than restating them.
export { FILTER_TYPE_DIALS } from './param-registry.js';
// The one spelling of a dial's address and of a modulation source.
import { GLOBAL_OWNER, splitAddress, toAddress, toWalkKey, paramSourceAddress, closesLoop } from './dial-address.js';
export { GLOBAL_OWNER, splitAddress, toAddress, paramSource, paramSourceAddress, closesLoop } from './dial-address.js';
export { VOWELS as PATCH_VOWELS } from './vowel-formants.js';
// The older voices nothing offers or draws (the page reads the list from here).
import { isRetiredVoice } from './retired-voices.js';
export { RETIRED_VOICES, isRetiredVoice } from './retired-voices.js';

// The recipe schema (TODO.md "Reconstructible Ambi4"): a pure module, no
// import of this one, so getRecipe()/applyRecipe() below are read/write seams
// over it rather than a second copy of what a recipe is.
import { recipeFromParams } from './recipe.js';
// Jam: the band follows the player's chord. Pure.
import {
  chordName, chordPitches, followDegree, harmoniseMelody, lineTexture, recogniseChord, rootName,
} from './chord-follow.js';
import { createTempoFollower, TEMPO as JAM_TEMPO } from './jam-tempo.js';
import { createKeyFollower, KEY_MODES } from './jam-key.js';
import {
  CHORD_QUALITIES, chordWords, isWrittenSlot, usualDegree, writtenName, writtenScaleSteps, writtenSlot, writtenStack,
} from './written-chords.js';
import { scaleCentsOf } from './melody-scales.js';
import { chordBars, cleanEnding, cleanIntro, cleanLoosens, cleanPhraseForm, cleanTurns } from './ending.js';

/**
 * The bass track's own settings, each 0..1 and absent for 0: `walking` is the
 * chance a chord is walked rather than grooved, `walkingFigure` how often a
 * walked bar keeps to the piece's figure rather than going its own way,
 * `walkingSlide` how often its last beat leads into the next root by a
 * semitone, `walkingSkips` how often a beat gains a short note before it.
 * `walkingHolds`, `walkingGhosts` and `walkingTriplets` are the player's own
 * turns. `walkingListens` is how often it takes notice of the melody.
 * `pattern` is how much of the piece the bass plays one bar of sixteenths over
 * and over (bass-pattern.js); the others say what is in that bar, and
 * `patternChanges` how often a step or two of it is different.
 */
export const WALKING_FIELDS = Object.freeze(['walking', 'walkingFigure', 'walkingSlide', 'walkingSkips', 'walkingHolds', 'walkingGhosts', 'walkingTriplets', 'walkingListens',
  'pattern', 'patternNotes', 'patternOctaves', 'patternColour', 'patternAccents', 'patternSlides', 'patternChanges']);
export {
  CHORD_QUALITIES, WRITTEN_ACCIDENTALS, WRITTEN_SUFFIXES, isWrittenSlot, parseWrittenChord, splitWrittenChord,
  usualDegree, writtenChordFault, writtenSlot, writtenSymbol,
} from './written-chords.js';
import { CHANGE_CHORD_BARS_MAX, CHANGE_SLOTS_MAX, cleanChanges, makeChanges } from './chord-changes.js';
export { CHANGE_SLOTS_MAX, changesFault, cleanChanges, makeChanges } from './chord-changes.js';
import {
  VARY_ASPECTS as LEGACY_VARY_ASPECTS, MACRO_DIALS, DIAL_DOMAIN, DIAL_WALK_KEY,
  PAN_SPREAD as DIAL_PAN_SPREAD, TIMING_SPREAD as DIAL_TIMING_SPREAD,
  foldLegacyVary, foldPartialDissolved, cleanMacroPatch, spreadOf, spreadDialsFor,
} from './spread-dials.js';

// ---------------------------------------------------------------------------
// 1. Music theory
// ---------------------------------------------------------------------------

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

/** Flat spellings the UI might send; normalised to the sharp names above. */
const ENHARMONICS = {
  DB: 'C#', EB: 'D#', FB: 'E', GB: 'F#', AB: 'G#', BB: 'A#', 'E#': 'F', 'B#': 'C',
};

/**
 * Semitone offsets from the root. v21 completes the diatonic set: ionian,
 * mixolydian and phrygian join the three modes that were already here, so the
 * plain major scale, its bVII-flavoured cousin and the bII-flavoured dark one
 * are all reachable. Everything downstream stacks chords in SCALE STEPS, so a
 * new table is all a new mode needs — the chords, the tune and the bass line
 * are diatonic to whatever is in here by construction.
 */
/**
 * Semitone offsets from the root. Every entry is 12-TET, which is the whole
 * reason they are cheap to add — a scale here is an array, not a feature.
 *
 * v0.0.57 added the six that make the list usable: blues, harmonic and melodic
 * minor, locrian, the octatonic (whole-half diminished) and chromatic. Adding
 * them is purely additive — no existing key changed, so every stored preset
 * and every share link keeps the scale it had.
 *
 * NOT here, and not one item each: maqamat need quarter tones (24-TET),
 * gamelan slendro and pelog are genuinely non-12-TET and vary per instrument
 * set, and ragas are as much ascent/descent rules and ornament as pitch set.
 * Those need the pitch pipeline rebuilt around cents or ratios, which is the
 * alternate-tunings item, and naming them by region ("Middle Eastern") rather
 * than by scale would be inaccurate as well as lazy.
 */
export const SCALES = Object.freeze({
  majorPentatonic: [0, 2, 4, 7, 9],
  minorPentatonic: [0, 3, 5, 7, 10],
  ionian: [0, 2, 4, 5, 7, 9, 11],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  aeolian: [0, 2, 3, 5, 7, 8, 10],
  wholeTone: [0, 2, 4, 6, 8, 10],
  // The minor pentatonic plus the flattened fifth — the note that makes it
  // read as blues rather than as a pentatonic.
  blues: [0, 3, 5, 6, 7, 10],
  // Natural minor with a raised seventh: the augmented second between the
  // sixth and seventh is the whole character of it.
  harmonicMinor: [0, 2, 3, 5, 7, 8, 11],
  // Ascending (jazz) melodic minor. The classical descending form reverts to
  // natural minor, which is a rule about direction rather than a pitch set,
  // and this table holds pitch sets.
  melodicMinor: [0, 2, 3, 5, 7, 9, 11],
  locrian: [0, 1, 3, 5, 6, 8, 10],
  // Octatonic, whole-half. Symmetric, so it has only three transpositions.
  diminished: [0, 2, 3, 5, 6, 8, 9, 11],
  chromatic: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
});

/**
 * The seven-note scale a mode of any other size plays in while its loop is
 * written (chordScale): a written chord needs a step for each of its tones, so
 * a pentatonic takes the diatonic scale it is part of, blues the dorian its
 * sixth comes from, and the rest their nearest seven notes.
 */
const WRITTEN_PARENTS = Object.freeze({
  majorPentatonic: SCALES.ionian,
  minorPentatonic: SCALES.aeolian,
  blues: SCALES.dorian,
  wholeTone: Object.freeze([0, 2, 4, 6, 7, 9, 10]),
  diminished: Object.freeze([0, 2, 3, 5, 6, 8, 11]),
  chromatic: SCALES.ionian,
});

/** The seven notes a written loop's chords are drawn over in `mode`. */
export function writtenBase(mode) {
  return WRITTEN_PARENTS[mode] ?? SCALES[mode] ?? SCALES.ionian;
}

const writtenScales = new Map();
/**
 * The scale every track reads while a chord written as `root` (semitones above
 * the tonic) and `quality` sounds in `mode`: seven steps from the tonic's own,
 * the chord's tones on degree d, d+2, d+4 ... and the mode's notes between
 * them (written-chords.js writtenScaleSteps). ionian, 9, '7' is
 * [1, 2, 4, 5, 7, 9, 11]. `degree` is the numeral's step, the usual one when
 * it is not given. Null for a quality this build does not know.
 */
export function chordScale(mode, root, quality, degree = usualDegree(root)) {
  if (!isWrittenSlot({ degree, root, quality })) return null;
  const key = `${mode}|${degree}|${root}|${quality}`;
  let steps = writtenScales.get(key);
  if (!steps) {
    steps = Object.freeze(writtenScaleSteps(writtenBase(mode), root, quality, degree));
    writtenScales.set(key, steps);
  }
  return steps;
}

/**
 * Pulse lengths per bar, measured in quarter notes. Compound and additive
 * metres are expressed as their felt pulses rather than raw denominators:
 * 6/8 is two dotted-quarter pulses, 7/8 is 2+2+3 eighths.
 */
export const TIME_SIGNATURES = Object.freeze({
  '3/4': [1, 1, 1],
  '4/4': [1, 1, 1, 1],
  '5/4': [1, 1, 1, 1, 1],
  '6/8': [1.5, 1.5],
  '7/8': [1, 1, 1.5],
});

/**
 * THE TRACK REGISTRY — one entry per track, and the single source of truth for
 * every fixed six-key table in this file. Track order, the sequenced set, the
 * tuned set, the mix table, the auto-activation ladder and the staged entry are
 * all views over this list rather than six literals that have to be kept in
 * step by hand.
 *
 * The shape is already the one v21's registry API needs (see
 * docs/engine-v2-contract.md, "Track-registry API"): a user track would be an
 * entry with `builtin: false` pushed on by addTrack() and dropped by
 * removeTrack(), with the derived views rebuilt around it. Neither exists yet —
 * this list is a constant, and every value in it is what it was before the
 * tables were folded together.
 *
 * Fields:
 *   id            stable key: what params.tracks, note events and patches use
 *   label         display name
 *   builtin       the six here are undeletable; a user track would be false
 *   colourToken   CSS custom property carrying this track's accent colour
 *   family        'melodic' = pitched and chord-following; 'percussive' = a kit
 *   sequenced     null = sustained, no step grid. A NUMBER = this track's place
 *                 in SEQUENCED_TRACKS, whose order is load-bearing: the Markov
 *                 sequencer pass draws one rng() per track in it. Test it
 *                 against null, never for truthiness — melody sits at 0.
 *   tuned         sounds a pitch, so a chord discipline means something to it
 *   mix           dry level, tone ceiling and DEFAULT effect sends (buildGraph)
 *   autoThreshold the energy at which an 'auto' track switches itself on
 *   stageIndex    the first bar this track may sound in (staged entry, ruling 7)
 */
const TRACK_REGISTRY = Object.freeze([
  {
    id: 'pad', displayOrder: 0, label: 'Pad', builtin: true, colourToken: '--track-pad', family: 'melodic',
    sequenced: null, tuned: true, stageIndex: 0, autoThreshold: 0,
    mix: Object.freeze({ level: 0.36, dry: 0.8, reverb: 0.45, delay: 0.1, tone: 4000 }),
  },
  {
    id: 'bass', displayOrder: 3, label: 'Bass', builtin: true, colourToken: '--track-bass', family: 'melodic',
    sequenced: 1, tuned: true, stageIndex: 1, autoThreshold: 0.1,
    mix: Object.freeze({ level: 0.44, dry: 1.0, reverb: 0.08, delay: 0.0, tone: 12000 }),
  },
  {
    id: 'melody', displayOrder: 2, label: 'Melody', builtin: true, colourToken: '--track-melody', family: 'melodic',
    sequenced: 0, tuned: true, stageIndex: 2, autoThreshold: 0.24,
    mix: Object.freeze({ level: 0.28, dry: 0.75, reverb: 0.5, delay: 0.28, tone: 6000 }),
  },
  {
    id: 'texture', displayOrder: 4, label: 'Texture', builtin: true, colourToken: '--track-texture', family: 'melodic',
    sequenced: null, tuned: true, stageIndex: 3, autoThreshold: 0.36,
    mix: Object.freeze({ level: 0.2, dry: 0.6, reverb: 0.7, delay: 0.35, tone: 12000 }),
  },
  {
    id: 'arp', displayOrder: 1, label: 'Arp', builtin: true, colourToken: '--track-arp', family: 'melodic',
    sequenced: 2, tuned: true, stageIndex: 4, autoThreshold: 0.48,
    mix: Object.freeze({ level: 0.2, dry: 0.7, reverb: 0.45, delay: 0.25, tone: 6500 }),
  },
  {
    id: 'percussion', displayOrder: 5, label: 'Percussion', builtin: true, colourToken: '--track-percussion',
    family: 'percussive',
    sequenced: 3, tuned: false, stageIndex: 5, autoThreshold: 0.6,
    mix: Object.freeze({ level: 0.24, dry: 0.85, reverb: 0.3, delay: 0.12, tone: 9000 }),
  },
].map((track) => Object.freeze(track)));

const TRACK_BY_ID = new Map(TRACK_REGISTRY.map((track) => [track.id, track]));

/** The public view of a track: identity and presentation, no engine internals. */
// Public view order is the DISPLAY order (user-decided: pad, arp, melody,
// bass, texture, percussion) — distinct from registry/engine order, which is
// staging + rng-draw order and must not change (byte-identity guarantee).
const TRACK_VIEWS = Object.freeze([...TRACK_REGISTRY]
  .sort((a, b) => a.displayOrder - b.displayOrder)
  .map((track) => Object.freeze({
  id: track.id,
  label: track.label,
  builtin: track.builtin,
  colourToken: track.colourToken,
  family: track.family,
})));

/**
 * The tracks this engine has, in order — what a lane-building consumer (track
 * rows, editors, visualiser lanes) should read instead of hardcoding six ids.
 * Frozen, and the same list on every call, so nothing can edit the registry
 * through it.
 */
export function getTracks() {
  return TRACK_VIEWS;
}

/**
 * The bar a track may first sound in; -1 for anything not in the registry.
 * `tracks` is the registry to answer from: the floor by default, an engine's
 * own list (floor + its user tracks) when one passes it.
 */
function stageIndexOf(name, tracks = TRACK_REGISTRY) {
  // The floor keeps its prebuilt index; any other list is searched as given.
  const track = tracks === TRACK_REGISTRY
    ? TRACK_BY_ID.get(name)
    : tracks.find((entry) => entry.id === name);
  return track ? track.stageIndex : -1;
}

/** The staged entry per built-in track: the bars that pass before it may sound. */
export const STAGE_BARS = Object.freeze(Object.fromEntries(
  TRACK_REGISTRY.map((track) => [track.id, track.stageIndex]),
));
/** What a track's own `entersAt` may say, in bars. */
export const ENTERS_AT_RANGE = Object.freeze([0, 16]);

/** The last bar of the staged entry: by then every track has had its turn. */
const MAX_STAGE_INDEX = Math.max(...TRACK_REGISTRY.map((track) => track.stageIndex));

/** Fixed track order — also the order auto-tracks switch themselves on in. */
export const TRACK_ORDER = Object.freeze(TRACK_REGISTRY.map((track) => track.id));

export const TRACK_STATES = Object.freeze(['off', 'auto', 'on']);

export const STRUCTURES = Object.freeze([
  'auto', 'drone', 'waves', 'build', 'abab', 'journey', 'custom',
]);

// v0.0.97: V for verse-style blocks, with numbered variants — the owner's
// v0.0.39 backlog item. Additive: every stored structure keeps its letters.
export const STRUCTURE_LABELS = Object.freeze(['A', 'B', 'C', 'D', 'V', 'V1', 'V2', 'V3', 'V4']);

export const ARP_PATTERNS = Object.freeze(['up', 'down', 'updown', 'random']);

/** Arp step length in quarter notes. */
export const ARP_RATES = Object.freeze({ '1/4': 1, '1/8': 0.5, '1/16': 0.25, '1/8T': 1 / 3 });

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/**
 * A pitch brought into [lo, hi] by OCTAVES, keeping its pitch class — the rule
 * the melody's band has always followed. Clamping a pitch lands it on the range
 * edge, which is the same note whatever the chord: up to v0.0.220 the arp's top
 * octave piled onto MIDI 96 (the tonic C over every Bossa V7, an eleventh
 * against it). The range must be at least an octave wide, which every caller's
 * is; a non-finite pitch is returned unchanged for the caller to refuse.
 */
export function foldIntoRange(midi, lo, hi) {
  if (!Number.isFinite(midi)) return midi;
  let out = midi;
  while (out > hi) out -= 12;
  while (out < lo) out += 12;
  return out;
}

/** The subdivision swing is felt in: the eighth-note pair (v14). */
export const SWING_UNIT = 0.5;

/**
 * Where an onset lands once swing is applied. Each pair of `unit` beats is
 * re-timed so the point where its halves meet moves later — an even 50/50
 * split at swing 0, the classic long-short 75/25 at swing 1 — and everything
 * inside each half is stretched or squeezed with it, so a sixteenth between
 * two swung eighths keeps its place in the figure instead of colliding with
 * them. Pair starts (the downbeats) never move.
 *
 * `origin` and `span` (open question 53): the pairs are counted from `origin` —
 * the start of the pulse `beat` falls in — so a pulse onset never moves, and a
 * pair that would run past `span` beats from it (the third eighth of a 6/8
 * dotted crotchet, a 7/16 pulse shorter than a pair) has no partner to swing
 * against and stays straight. With whole-beat pulses this is exactly the
 * beat-paired arithmetic it replaced.
 */
export function swungBeat(beat, unit = SWING_UNIT, swing = 0, { origin = 0, span = Infinity } = {}) {
  const amount = clamp(Number(swing) || 0, 0, 1);
  if (amount <= 0 || !(unit > 0) || !Number.isFinite(beat)) return beat;
  const pair = unit * 2;
  const base = origin + Math.floor((beat - origin) / pair) * pair;
  if (base - origin + pair > span + 1e-9) return beat;
  const phase = beat - base;
  const split = unit * (1 + amount * 0.5);
  if (phase <= unit) return base + phase * (split / unit);
  return base + split + (phase - unit) * ((pair - split) / (pair - unit));
}
/** swungBeat backwards: the beat as written that sounds at `beat`. */
function unswungBeat(beat, unit, amount, { origin = 0, span = Infinity } = {}) {
  const pair = unit * 2;
  const base = origin + Math.floor((beat - origin) / pair) * pair;
  if (base - origin + pair > span + 1e-9) return beat;
  const split = unit * (1 + amount * 0.5);
  const phase = beat - base;
  return phase <= split ? base + phase * (unit / split)
    : base + unit + (phase - split) * ((pair - unit) / (pair - split));
}
const round3 = (v) => Math.round(v * 1000) / 1000;

/**
 * Whether a step divides its beat in three. Swing is the eighth-pair law: it
 * bends a pair of eighths towards the triplet's long-short. Steps already in
 * triplets have no pair to bend, and swung by it they came out in three
 * unequal lengths, so a triplet grid is never swung, whatever the dial says.
 */
export function isTripletStep(stepBeats) {
  const slots = 1 / Number(stepBeats);
  return Number.isFinite(slots) && slots > 0 && Math.abs(slots * 16 - Math.round(slots * 16 / 3) * 3) < 1e-6;
}

/**
 * Where a beat of ONE BAR lands once swung: the bar's pulses are handed in, so
 * the scheduler (a live bar) and the step grid (a metre) read the same law.
 * open question 53: the pairs count from each PULSE's own start, not from each
 * whole beat. Counted from the beat, a pulse that does not sit on a whole beat
 * was itself swung (6/8's second dotted crotchet at 1.75 at Swing 1; 9/8, 7/16
 * and 11/16 the same). A beat on or past the barline is in the next bar, whose
 * downbeat never moves either. Before the bar there is no pulse to measure in:
 * the old reading.
 */
function swungInBar(beat, amount, { starts, pulses, beats }, law = swungBeat) {
  if (!(amount > 0) || !Number.isFinite(beat)) return beat;
  if (beat >= beats - 1e-9) return law(beat, SWING_UNIT, amount, { origin: beats });
  if (beat < 0) return law(beat, SWING_UNIT, amount, {});
  let index = 0;
  for (let i = 0; i < starts.length; i++) if (starts[i] <= beat + 1e-9) index = i;
  return law(beat, SWING_UNIT, amount, { origin: starts[index] ?? 0, span: pulses[index] ?? Infinity });
}

/** A metre as swungInBar reads it: its pulses, their starts and its length. */
function barShape(timeSignature) {
  const pulses = metrePulses(timeSignature) ?? [1, 1, 1, 1];
  const starts = [];
  let beats = 0;
  for (const pulse of pulses) { starts.push(beats); beats += pulse; }
  return { starts, pulses, beats };
}

/**
 * The step grid under swing: where each of `count` slots of `stepBeats` STARTS,
 * in beats, with the end of the last one behind them (count + 1 numbers). The
 * page draws its columns, moves its playhead and places the app's own notes
 * from these, so a step is drawn where it plays. A triplet grid is straight at
 * any swing (isTripletStep).
 */
export function swungSlots(timeSignature, stepBeats, count, swing = 0) {
  const amount = isTripletStep(stepBeats) ? 0 : clamp(Number(swing) || 0, 0, 1);
  const shape = barShape(timeSignature);
  return Array.from({ length: count + 1 }, (unused, i) => swungInBar(i * stepBeats, amount, shape));
}

/** Equal temperament, A4 = 440 Hz, MIDI 69. */
export function midiToFreq(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/** 'C' → 0, 'Bb' → 10. Returns 0 for anything unrecognised. */
export function pitchClass(name) {
  if (typeof name !== 'string') return 0;
  const key = name.trim().replace(/^([a-g])/i, (m) => m.toUpperCase());
  const normalised = ENHARMONICS[key.toUpperCase()] ?? key;
  const index = NOTE_NAMES.indexOf(normalised);
  return index < 0 ? 0 : index;
}

/** Canonical sharp spelling of a root name, or null if unrecognised. */
export function normaliseRoot(name) {
  if (typeof name !== 'string') return null;
  const key = name.trim().replace(/^([a-g])/i, (m) => m.toUpperCase());
  const normalised = ENHARMONICS[key.toUpperCase()] ?? key;
  return NOTE_NAMES.includes(normalised) ? normalised : null;
}

/**
 * Map a scale degree (any integer, negative or beyond one octave) onto a MIDI
 * note. `baseOctave` is scientific pitch notation, so degree 0 in octave 4 with
 * root C is middle C (60).
 */
export function scaleDegreeToMidi(degree, scale, rootPc = 0, baseOctave = 4) {
  const n = scale.length;
  const octaveShift = Math.floor(degree / n);
  const index = ((degree % n) + n) % n;
  return (baseOctave + 1) * 12 + rootPc + scale[index] + 12 * octaveShift;
}

/**
 * Snap an arbitrary MIDI note to the nearest member of the scale, keeping it in
 * the same octave region. Used to keep transposed/derived notes (a bass fifth,
 * a drifting texture note) inside the current mode.
 */
export function quantiseToScale(midi, scale, rootPc = 0) {
  const relative = midi - rootPc;
  const octave = Math.floor(relative / 12);
  const pc = relative - octave * 12;
  // scale[0] + 12 lets a note just below the octave snap upward instead of
  // being dragged all the way down to the flat seventh.
  const candidates = scale.concat([scale[0] + 12]);
  let best = candidates[0];
  for (const c of candidates) {
    if (Math.abs(c - pc) < Math.abs(best - pc)) best = c;
  }
  return rootPc + octave * 12 + best;
}

/**
 * v0.0.98: the pulse grid for a metre — named OR custom. The named list stays
 * canonical; a custom 'N/4' (N 2–5) or 'N/8' (N 3–10) parses to the same
 * shape. /8 groups in threes when the bar divides into them (6/8, 9/8),
 * otherwise twos with the odd three at the end — how the shipped 7/8 has
 * always grouped. The bounds follow the sequencer: no bar may need more than
 * the grid's twenty sixteenth-steps. Returns null for anything else.
 */
export function metrePulses(timeSignature) {
  // AUDIT FIX (hardening): a plain property read let INHERITED keys through —
  // metrePulses('constructor') returned a function, and the sanitiser stored
  // it as the metre, reachable from a crafted share link (whose payload is
  // attacker-authored JSON). Own keys only, and the answer must be an array.
  const named = Object.prototype.hasOwnProperty.call(TIME_SIGNATURES, timeSignature)
    ? TIME_SIGNATURES[timeSignature]
    : null;
  if (Array.isArray(named)) return named;
  // v0.0.146 (his 120): "Time signatures, is there a reason not to allow any
  // positive non-zero rational number in numerator and denominator?" The reason
  // is not the ratio — it is that a lane stores FIVE BEATS (MAX_LANE_BEATS), so
  // a bar longer than that has nowhere to be drawn. Inside five beats the
  // denominators that name a real note value all work, and two more are added
  // here: the HALF note (a 2/2 or 4/2 cut-time feel, two slow pulses where 4/4
  // has four) and the SIXTEENTH (5/16, 7/16, 11/16 — the odd metres a lot of
  // Balkan and progressive music is written in). Denominators that are not
  // powers of two are still refused, and the reason is stated rather than
  // hidden: a beat of a third or a fifth of a note has no note value to draw
  // it with, so the grid could not label a single one of its own cells.
  // v0.0.160 (his 134): ADDITIVE metres — '4/4+3/4' is a repeating CYCLE of
  // bars, one component each, which is how 7/4 fits a five-beat lane: no bar
  // is ever wider than its own component. This top-level read answers for the
  // WIDEST component (storage, lane sizing, readouts all want the longest
  // bar); the scheduler asks metreAt() for the bar it is actually planning.
  // Up to four components, each a legal single metre.
  if (typeof timeSignature === 'string' && timeSignature.includes('+')) {
    const parts = metreComponents(timeSignature);
    if (!parts) return null;
    let widest = null;
    for (const part of parts) {
      const pulses = metrePulses(part);
      const beats = pulses.reduce((a, b) => a + b, 0);
      if (!widest || beats > widest.beats) widest = { pulses, beats };
    }
    return widest.pulses;
  }
  const m = /^([0-9]{1,2})\/(2|4|8|16)$/.exec(String(timeSignature ?? ''));
  if (!m) return null;
  const n = Number(m[1]);
  const d = m[2];
  if (d === '2') {
    // A half-note pulse is two quarter beats, so two of them fill four.
    if (n < 1 || n > 2) return null;
    return Array.from({ length: n }, () => 2);
  }
  if (d === '4') {
    if (n < 2 || n > 5) return null;
    return Array.from({ length: n }, () => 1);
  }
  // Eighths and sixteenths group the same way, one note value apart: threes all
  // through where the count divides by three, otherwise pairs with a three at
  // the end (7/8 is 2+2+3, which is what the named table has always said, and
  // 7/16 is the same shape a note value finer).
  const grouped = (count, unit) => {
    if (count % 3 === 0) return Array.from({ length: count / 3 }, () => 3 * unit);
    const pulses = [];
    let left = count;
    while (left > 3) {
      pulses.push(2 * unit);
      left -= 2;
    }
    pulses.push((left === 3 ? 3 : 2) * unit);
    return pulses;
  };
  if (d === '16') {
    if (n < 3 || n > 20) return null;
    return grouped(n, 0.25);
  }
  if (n < 3 || n > 10) return null;
  return grouped(n, 0.5);
}

/**
 * v0.0.160 (his 134): the components of an additive metre — '4/4+3/4' →
 * ['4/4', '3/4'] — when every part is a legal single metre and there are at
 * most four of them; null for a plain metre or anything malformed. A part may
 * not itself contain '+', so this cannot recurse.
 */
export function metreComponents(timeSignature) {
  if (typeof timeSignature !== 'string' || !timeSignature.includes('+')) return null;
  const parts = timeSignature.split('+').map((s) => s.trim());
  if (parts.length < 2 || parts.length > 4) return null;
  if (parts.some((p) => p.includes('+') || !Array.isArray(metrePulses(p)))) return null;
  return parts;
}

/**
 * The single metre bar number `barIndex` plays: the additive cycle taken in
 * order, repeating — bar 0 of '4/4+3/4' is 4/4, bar 1 is 3/4, bar 2 is 4/4
 * again. A plain metre answers itself for every bar.
 */
export function metreAt(timeSignature, barIndex = 0) {
  const parts = metreComponents(timeSignature);
  if (!parts) return timeSignature;
  const n = parts.length;
  const i = ((Math.round(barIndex) % n) + n) % n;
  return parts[i];
}

/**
 * v0.0.171: the canonical spelling of a single 'N/d' metre — a leading zero on
 * the numerator and stray whitespace are the same metre, and must store the
 * same way every time. Built on metrePulses' own legality check rather than a
 * second parser: this only reformats what metrePulses already accepts.
 */
function canonicalSingleMetre(part) {
  const trimmed = typeof part === 'string' ? part.trim() : '';
  const m = /^([0-9]{1,2})\/(2|4|8|16)$/.exec(trimmed);
  if (!m) return null;
  const canon = `${Number(m[1])}/${m[2]}`;
  return Array.isArray(metrePulses(canon)) ? canon : null;
}

/**
 * v0.0.171: the canonical spelling of ANY metre this engine accepts, plain or
 * additive — a typed '04/4' or '4/4 + 3/4' normalises to '4/4' / '4/4+3/4'
 * rather than storing verbatim or being refused. Anything metrePulses would
 * refuse still answers null; the sanitiser runs the STORED value through this
 * same gate every call, so a refusal there falls back to the stored spelling
 * rather than the default.
 */
export function normaliseMetre(timeSignature) {
  if (typeof timeSignature !== 'string') return null;
  const trimmed = timeSignature.trim();
  if (!trimmed) return null;
  if (trimmed.includes('+')) {
    const parts = trimmed.split('+');
    if (parts.length < 2 || parts.length > 4) return null;
    const canon = parts.map(canonicalSingleMetre);
    return canon.every((p) => p !== null) ? canon.join('+') : null;
  }
  return canonicalSingleMetre(trimmed);
}

/** Total quarter-note beats in a bar of the given time signature (the widest
 * bar of an additive cycle — see metrePulses). */
export function beatsPerBar(timeSignature) {
  const pulses = metrePulses(timeSignature) ?? TIME_SIGNATURES['4/4'];
  return pulses.reduce((a, b) => a + b, 0);
}

// ---------------------------------------------------------------------------
// 2. Parameters
// ---------------------------------------------------------------------------

const DEFAULT_TRACK_VOICES = Object.freeze({
  pad: 'warm',
  bass: 'sub',
  melody: 'pluck',
  texture: 'sparkle',
  arp: 'softPluck',
  percussion: 'soft',
});

/**
 * v14: the melody passed the user's gate and ships on auto. The bass did not —
 * "a rhythm instrument, not a low-pitch random" — so it stays silent until the
 * groove rework below passes the same subjective test.
 */
const DEFAULT_TRACK_STATES = Object.freeze({
  pad: 'auto',
  bass: 'off',
  melody: 'auto',
  texture: 'auto',
  arp: 'auto',
  percussion: 'auto',
});

const ARP_MODES = ['auto', 'manual'];
/** v0.0.217: the phase copy's level against the lead it follows. */
const ARP_PHASE_VELOCITY = 0.8;
const ARP_STEP_COUNT = 16;

export const SEQUENCER_MODES = Object.freeze(['auto', 'manual']);

/** Longest metre grid (5/4 = 20 sixteenths); shorter metres use a prefix. */
export const SEQUENCER_STEP_COUNT = 20;

/** Tracks with a pulse to sequence. pad is sustained, so no grid; texture's is opt-in (OPT_GRID_TRACKS). */
export const SEQUENCED_TRACKS = Object.freeze(TRACK_REGISTRY
  .filter((track) => track.sequenced !== null)
  .sort((a, b) => a.sequenced - b.sequenced)
  .map((track) => track.id));

/**
 * The BUILT-IN percussion lanes. v21 made the kit dynamic — a lane is now an
 * entry in `tracks.percussion.lanes` with its own id — but these three are
 * undeletable, keep their ids forever, and are what every legacy `steps: {low,
 * mid, high}` grid and every stored perKind patch is keyed by.
 */
export const PERCUSSION_LANES = Object.freeze(['low', 'mid', 'high']);

/** The voice kinds a lane may sound through: what the drum voices synthesise. */
export const PERCUSSION_KINDS = Object.freeze(['low', 'mid', 'high']);

/** Lanes per kit, built-ins included. More than this is a UI accident. */
export const MAX_PERCUSSION_LANES = 8;

// Low / Mid / High. v0.0.65 renamed these to Kick / Snare / Hat, which the
// owner had not asked for and did not want — "High, Mid and Low is a good
// starting point", and the rows are click-to-rename anyway, so a user who
// wants a kit names one. Reverted at v0.0.66.
const PERCUSSION_LANE_LABELS = Object.freeze({ low: 'Low', mid: 'Mid', high: 'High' });

/**
 * Tracks whose step grid is OPT-IN (the "Start with ANY track" leftover,
 * v0.0.262): texture has no grid until one is written to it, and it is NOT in
 * SEQUENCED_TRACKS — that list's order is the Markov pass's draw order, so
 * joining it would move the rng stream of every piece ever written. A texture
 * with no `sequencers` key plans exactly as it always has; one with a grid in
 * MANUAL mode plays the grid's steps instead of drifting; a grid in auto mode
 * is stored but inert, as melody's is under auto. The grid is sparse: only a
 * write puts the key there, and `sequencers: null` takes it away.
 */
export const OPT_GRID_TRACKS = Object.freeze(['texture']);

/** Tracks that sound a pitch, so a chord discipline means anything to them. */
export const TUNED_TRACKS = Object.freeze(TRACK_REGISTRY
  .filter((track) => track.tuned)
  .map((track) => track.id));

// -- v23 user tracks --------------------------------------------------------
//
// The registry above is the FLOOR: six built-ins and every table derived from
// them, frozen at import and unreachable from a running engine. A user track
// lives in `params.userTracks` instead, and everything the engine needs to
// treat it like a built-in — its place in the engine order, on the ladder, in
// the staged entry, in the mix — is derived from that entry by the instance
// track layer. Nothing here edits a line of the floor.

/** Tracks per engine, built-ins included: six of the user's own on top. */
const MAX_TRACKS = 12;

const MAX_USER_TRACKS = MAX_TRACKS - TRACK_REGISTRY.length;

/**
 * 2–24 characters, lowercase ASCII, digits and hyphen, starting with a letter.
 * `#` is banned explicitly because a frozen plan key is `${track}#${lane}`;
 * whitespace, dots and uppercase because the id is a params key, a CSS-var
 * suffix and a share-link token.
 */
const USER_TRACK_ID = /^[a-z][a-z0-9-]{1,23}$/;

/**
 * Ids a user track may not take: the six built-ins, the three TRACK_STATES —
 * they collide with the state values in every select a UI builds — and four
 * names a consumer is entitled to read as "not one track".
 */
const RESERVED_TRACK_IDS = Object.freeze([
  ...TRACK_ORDER, ...TRACK_STATES, 'master', 'global', 'all', 'none',
]);

const USER_TRACK_LABEL_MAX = 24;

export const TRACK_FAMILIES = Object.freeze(['melodic', 'percussive']);

/**
 * The voice banks a user track may sound through — the built-in six, and only
 * those. No new voice code ships for a user track (the v10 boundary): it plays
 * a stock bank, so a shared preset always arrives with something to sound.
 */
const VOICE_SETS = TRACK_ORDER;

const COLOUR_TOKEN = /^--[a-z][a-z0-9-]{1,31}$/;

/**
 * A user track joins at the DECORATIVE tier, deliberately not the pad/bass
 * one. Built-in levels are not scaled down to make room: a built-in's gain must
 * not depend on how many tracks the user made, and twelve tracks at full tilt
 * lean on the master's headroom and the glue compressor, which is what they
 * are for.
 */
const USER_TRACK_MIX = Object.freeze({
  melodic: Object.freeze({ level: 0.2, dry: 0.7, reverb: 0.45, delay: 0.25, tone: 6500 }),
  percussive: Object.freeze({ level: 0.24, dry: 0.85, reverb: 0.3, delay: 0.12, tone: 9000 }),
});

/**
 * The auto ladder for user track `ordinal`: 0.65, 0.70 … 0.90, rising and all
 * above percussion's 0.6, so the active set stays a PREFIX of the engine's
 * track order — the property the v22 ladder proof asserts.
 */
const userAutoThreshold = (ordinal) => round3(0.6 + 0.05 * (ordinal + 1));

/**
 * One `params.userTracks` entry, or null when it is unusable. An entry that
 * fails validation is dropped WHOLE — never coerced, never renamed — and its
 * `tracks` entry then orphans and drops with it.
 */
function sanitiseUserTrack(value, taken) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const id = typeof value.id === 'string' ? value.id : '';
  if (!USER_TRACK_ID.test(id) || RESERVED_TRACK_IDS.includes(id) || taken.has(id)) return null;
  const family = oneOf(value.family, TRACK_FAMILIES, null);
  const voiceSet = oneOf(value.voiceSet, VOICE_SETS, null);
  if (!family || !voiceSet) return null;
  // The kit bank and the percussive family imply each other: the drum voices
  // are the only ones that synthesise a struck, pitchless sound, and they are
  // the only ones a pitched line has nothing to say through.
  if ((family === 'percussive') !== (voiceSet === 'percussion')) return null;
  const label = typeof value.label === 'string'
    ? value.label.trim().slice(0, USER_TRACK_LABEL_MAX) : '';
  if (!label) return null;
  const colourToken = typeof value.colourToken === 'string' && COLOUR_TOKEN.test(value.colourToken)
    ? value.colourToken
    : null;
  const entry = { id, label, family, voiceSet, colourToken };
  // The manifest is settled LAST because it has to agree with the entry above:
  // a document naming a different id, label, kind or bank is not this track's
  // manifest. Rejecting one costs the manifest alone — the track survives and
  // falls back to its voiceSet's stock editor, which a manifest is optional for.
  const manifest = sanitiseManifest(value.manifest, entry);
  if (manifest) entry.manifest = manifest;
  return entry;
}

/**
 * `params.userTracks` — the ordered identity list, and the AUTHORITY on which
 * tracks an engine has: supplying an entry creates the track, omitting one
 * removes it. That is what lets loading a preset recreate a user's tracks with
 * no extra API call.
 *
 * Order is creation order everywhere (engine order, sequenced order, staging,
 * the ladder), so entries past the cap are dropped from the TAIL. An absent
 * list means zero user tracks, which is every params object written before
 * this window.
 */
function sanitiseUserTracks(value, base) {
  const source = Array.isArray(value) ? value : Array.isArray(base) ? base : [];
  const taken = new Set();
  const list = [];
  for (const raw of source) {
    if (list.length >= MAX_USER_TRACKS) break;
    const entry = sanitiseUserTrack(raw, taken);
    if (!entry) continue;
    taken.add(entry.id);
    // Absent ⇒ the engine assigns one, so the theme always has a var to define
    // and a consumer never meets a track with no colour at all.
    if (!entry.colourToken) entry.colourToken = `--track-user-${list.length + 1}`;
    list.push(entry);
  }
  return list;
}

/**
 * Why `addTrack` would refuse this spec, as one of the contract's codes, or
 * null when it would take it. Pure, allocates nothing beyond the answer, and
 * makes no decision the add path then makes differently — `canAddTrack` IS
 * this function, so the probe a UI disables its button from can never disagree
 * with the call it guards.
 *
 * `taken` is the set of ids already spoken for: this engine's user tracks. The
 * reserved ones are checked separately so the caller gets `reserved-id` rather
 * than `duplicate-id` for a built-in.
 *
 * Two fields are OPTIONAL here and required by the sanitiser, which is not an
 * inconsistency: `sanitiseUserTracks` reads stored data that must survive a
 * round trip byte for byte, while this reads a UI's request and may fill a
 * blank in. An id that is ABSENT is generated (see `uniqueTrackId`); an id that
 * is PRESENT and malformed is still a fault. Same for `voiceSet`, whose only
 * sensible value for a kit is the kit bank.
 */
function userTrackFault(spec, taken) {
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) return 'bad-id';
  if (spec.id !== undefined) {
    if (typeof spec.id !== 'string' || !USER_TRACK_ID.test(spec.id)) return 'bad-id';
    if (RESERVED_TRACK_IDS.includes(spec.id)) return 'reserved-id';
    if (taken.has(spec.id)) return 'duplicate-id';
  }
  if (typeof spec.label !== 'string' || !spec.label.trim()) return 'bad-label';
  if (!TRACK_FAMILIES.includes(spec.family)) return 'bad-family';
  const voiceSet = spec.voiceSet === undefined ? defaultVoiceSet(spec.family) : spec.voiceSet;
  if (!VOICE_SETS.includes(voiceSet)) return 'bad-voice-set';
  // The kit bank and the percussive family imply each other, exactly as they do
  // in a stored entry: the drum voices are the only ones that synthesise a
  // struck, pitchless sound.
  if ((spec.family === 'percussive') !== (voiceSet === 'percussion')) return 'bad-voice-set';
  if (spec.colourToken !== undefined
    && (typeof spec.colourToken !== 'string' || !COLOUR_TOKEN.test(spec.colourToken))) {
    // The sanitiser TOLERATES an unusable colour (it assigns one instead),
    // because it reads untrusted stored data and must never lose a preset over
    // presentation. A call from a UI is not that: it is a bug in the caller.
    return 'bad-colour-token';
  }
  return null;
}

/** The bank a family plays from when the caller names none. */
const defaultVoiceSet = (family) => (family === 'percussive' ? 'percussion' : VOICE_SETS[0]);

/** What each fault code means, in the words the thrown error carries. */
const TRACK_FAULTS = Object.freeze({
  'bad-id': 'a track id is 2-24 characters of lowercase ASCII, digits and hyphen, starting with a letter',
  'reserved-id': 'that id is a built-in track or a reserved word',
  'duplicate-id': 'this engine already has a track with that id',
  'bad-label': 'a track needs a label: a non-empty string',
  'bad-family': `a track family is one of ${TRACK_FAMILIES.join(', ')}`,
  'bad-voice-set': `a voice set is one of ${VOICE_SETS.join(', ')}, and a percussive track takes the kit`,
  'bad-colour-token': 'a colour token looks like --track-something',
  cap: `an engine carries ${MAX_TRACKS} tracks: the six built-ins and ${MAX_USER_TRACKS} of your own`,
});

/**
 * The error a fault throws. A code is carried on the error rather than encoded
 * in the message: "your id is bad" and "you are full" are different answers and
 * a caller has to be able to tell them apart, which a returned `false` never
 * let it do.
 */
function trackFaultError(code) {
  const Fault = code === 'cap' ? RangeError : TypeError;
  const error = new Fault(TRACK_FAULTS[code] ?? code);
  error.code = code;
  return error;
}

/**
 * An id for a track whose caller supplied none: the label, lowercased and
 * hyphenated, with a numeric suffix if that name is already spoken for. Stable
 * in the sense that matters — the same label on the same engine always lands on
 * the same id — and collision-safe against the built-ins, the reserved words
 * and every user track already here.
 */
function uniqueTrackId(label, taken) {
  const slug = String(label).toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^[^a-z]+/, '')
    .replace(/-+$/, '')
    .slice(0, 24);
  // A label of nothing but punctuation or digits still deserves a track.
  const base = USER_TRACK_ID.test(slug) ? slug : 'track';
  const free = (id) => !taken.has(id) && !RESERVED_TRACK_IDS.includes(id);
  if (free(base)) return base;
  for (let n = 2; n <= MAX_TRACKS + 2; n++) {
    const suffix = `-${n}`;
    const id = `${base.slice(0, 24 - suffix.length)}${suffix}`;
    if (free(id)) return id;
  }
  // Unreachable while the cap is checked first: there are more candidates above
  // than an engine can hold tracks.
  return null;
}

/**
 * v0.0.275: the legacy Randomise aspects — no longer a stored field (D8: the
 * row dissolved into Pan, Timing, Dynamics, Octave wander and the voice
 * wander, see spread-dials.js), still the vocabulary every old share link and
 * stored piece speaks, which the sanitiser folds into the new fields forever.
 */
export const VARY_ASPECTS = LEGACY_VARY_ASPECTS;
export { MACRO_DIALS };

const DEFAULT_TRACK_LEVEL = 0.8;

/**
 * v21: randomness ships as a RANGE — a gentle drift between 0.35 and 0.65
 * rather than a fixed 0.5. The v8 clarification gated this on the page's
 * capability probe accepting a RangeValue reply; it does, so the flip ships.
 * The migration rule is the sanitiser's usual one: only an ABSENT randomness
 * takes the new default, so every stored number stays the number it was.
 */
const DEFAULT_TRACK_RANDOMNESS = Object.freeze({ min: 0.35, max: 0.65 });

/** What an unreadable randomness resolves to — the default range's midpoint. */
const RANDOMNESS_FALLBACK = (DEFAULT_TRACK_RANDOMNESS.min + DEFAULT_TRACK_RANDOMNESS.max) / 2;

/**
 * v14 randomness 0 = HOLD, read on the STORED value rather than the resolved
 * one: a range that reaches zero on some bars would otherwise flicker in and
 * out of hold as its walk wandered. A number holds at 0; a range holds only
 * when its whole span is at zero, which this epsilon makes reachable from a
 * dial that cannot land on exactly 0 twice.
 */
const RANDOMNESS_HOLD_EPSILON = 0.001;

/**
 * v21 driftRate: how fast this track's RangeValue walks move, 0.02–1 scaling
 * the ±0.15/bar step every walk has taken so far. 1 is that step unchanged, so
 * a params object that never mentions the field sounds exactly as it did.
 */
const DEFAULT_TRACK_DRIFT_RATE = 1;

/**
 * v0.0.72 — what a spread DOES between its two ends.
 *
 * Owner, on the patching system: "so you can have a voice crescendo when you
 * want it to rather than just setting it to be a random volume between min and
 * max." That sentence is the whole of this. Until now every {min,max} did
 * exactly one thing — a bounded random walk — so a spread could only ever mean
 * "somewhere in here, unpredictably". A crescendo was unreachable, and it is
 * one of the most ordinary things a musician asks for.
 *
 *   drift  the bounded random walk, unchanged and still the default
 *   rise   min to max over `driftBars`, then straight back to min
 *   fall   max to min over `driftBars`, then back to max
 *   swell  min up to max and back down again across `driftBars`
 *
 * This is not the modulation graph. The graph lets any source drive any
 * destination and is a much larger build; this gives the ONE shape a spread
 * most obviously wants, on the machinery that already exists, and it composes
 * with the graph rather than blocking it — a shaped span is just a source with
 * a fixed waveform.
 */
/**
 * v0.0.136 — the modulation graph's first two real sources.
 *
 * `cycle` is an LFO: the span's value follows a sine, endlessly, at the rate
 * and bar-length the two dials already name. `step` is a sample-and-hold: one
 * fresh random value per pass, held flat until the next. Between them they are
 * what "a source driving a destination" means on almost every dial a musician
 * would reach for — and they arrive on the machinery that already exists, so
 * EVERY spreadable dial gets them at once rather than waiting for a socket UI.
 *
 * This is still not the whole graph: a source here drives the dial its span is
 * on, not an arbitrary destination, and there is one source per destination.
 * That remains the larger build, and this composes with it — these two are
 * simply the waveforms a fixed-shape source can have.
 */
export const DRIFT_SHAPES = Object.freeze(['drift', 'rise', 'fall', 'swell', 'cycle', 'step']);

/**
 * v0.0.231: the step rule — what value a `step` (sample-and-hold) source takes
 * each time it fires, per walk key in `params.stepRule`. The six reserved
 * wire tokens (docs/dial-control-plane-plan.md § D7), in order: `absolute`
 * (the default, never stored — a fresh value anywhere in the span, what every
 * build has done), `walk` (a random step either way from the held value,
 * reflected at the ends), `up` / `down` (one step a fire, stopping at the
 * end), `pingpong` (up to the top and back, again and again), `cycle` (up to
 * the top, then back to the bottom). The step is the track's own walk step,
 * Drift rate x 0.15 of the span. A rule on a continuous shape is inert.
 */
export const STEP_RULES = REGISTRY_TOKENS.stepRules;
const DEFAULT_DRIFT_SHAPE = 'drift';
/** How many bars a shaped drift takes to complete one pass. */
const DRIFT_BARS_RANGE = Object.freeze([1, 64]);
const DEFAULT_DRIFT_BARS = 8;
const DRIFT_RATE_RANGE = Object.freeze([0.02, 1]);

/**
 * v21 per-track swing and density. Both ship null, and null MEANS something:
 * swing null follows the global dial (under the same warp law), density null
 * takes whatever complexity asked for. An explicit number — 0 included —
 * overrides for that track alone, so a straight bass under a swung kit, or a
 * busy texture over a sparse everything-else, is one field each.
 */
const TRACK_SWING_RANGE = Object.freeze([0, 1]);
const TRACK_DENSITY_RANGE = Object.freeze([0, 2]);

/**
 * v14 dissonance: how far a tuned track may stray from the chord the group is
 * playing. 0 — the shipped value — is the strict chord discipline every
 * version so far has had; low values let passing and neighbour tones through;
 * high ones borrow from outside the mode altogether.
 */
const DEFAULT_TRACK_DISSONANCE = 0;

/**
 * v12 mono/legato. A monophonic track sounds one note at a time: the note in
 * progress is released the instant the next one starts, which is what turns a
 * generative line from an overlapping wash into something singable — and costs
 * fewer nodes, not more. `glide` 0–1 maps onto GLIDE_RANGE seconds of
 * portamento for the voices that can slur (a sustaining voice retunes; a
 * struck one re-strikes, because its attack IS the note).
 *
 * The two melodic lines ship mono; pad, texture, arp and percussion do not —
 * a chord and a drum kit are polyphonic by nature.
 */
const DEFAULT_TRACK_MONO = Object.freeze({ melody: true, bass: true });
const DEFAULT_TRACK_GLIDE = Object.freeze({ melody: 0.3, bass: 0.15 });
const GLIDE_RANGE = Object.freeze([0.02, 0.12]);

/** The step a legacy `arp.steps` boolean expands to, and every lane's default. */
const DEFAULT_STEP = Object.freeze({ on: true, prob: 1, vmin: 0.5, vmax: 0.9 });
/** A slot past a stored lane: the default step, switched off. */
const SILENT_STEP = Object.freeze({ ...DEFAULT_STEP, on: false });

/**
 * v21 per-step gate: how long a sequenced note sounds, as a fraction of the
 * grid step it starts on. It is OPTIONAL and absent by default — a step
 * without one keeps the gap-derived length every version so far has had — and
 * it may exceed 1, which overlaps the note into the step after it (legato on a
 * mono track, a genuine overlap on a polyphonic one).
 */
const STEP_GATE_RANGE = Object.freeze([0.1, 2]);

/** Oscillator shapes a patch may ask a subtractive voice for. */
// Sourced from the registry rows (phase 1): one list, two long-standing names.
export const PATCH_OSC_TYPES = PARAM_REGISTRY['patch.source.osc1'].domain;

export const PATCH_FILTER_TYPES = PARAM_REGISTRY['patch.filter.type'].domain;

/**
 * How many sequencer slots a metre uses, counted from slot 0. Every metre is
 * gridded in sixteenths, which reproduces the contract's table exactly:
 * 3/4→12, 4/4→16, 5/4→20, 6/8→12, 7/8→14.
 *
 * SPEC-CRITIC [6/8 grid] → ruling 4: 6/8 is carried in TIME_SIGNATURES as two
 * dotted-quarter pulses (3 quarter-note beats), so sixteenths give 12 slots —
 * the same 12 the contract asks for, and the same answer as counting the six
 * eighths and halving each. A 6/8 slot is therefore a semiquaver, NOT a triplet
 * subdivision of the dotted pulse, and no metre needs a special case.
 */
export function sequencerStepsPerBar(timeSignature) {
  return Math.round(beatsPerBar(timeSignature) * 4);
}

/** One sequencer slot, in beats — the sixteenth the grid above is counted in. */
export const SEQUENCER_STEP_BEATS = 0.25;

/**
 * v0.0.131 — the editing RESOLUTION owner item 89 asked for: "the ability to
 * choose the editing resolution, so you can input whole notes, semi-brieves,
 * quavers, semi-quavers, demi-semi-quavers, triplets… a x2 /2 controller could
 * easily control all eventualities other than triplets."
 *
 * A slot's length in beats, per track. The default is the sixteenth every
 * version so far has baked, so a params object that never mentions it behaves
 * exactly as before — and `SEQUENCER_STEP_BEATS` remains that default's name.
 * The ladder is the ×2/÷2 one: each step doubles or halves. Triplets are NOT
 * on it, by his own reading, and get their own control when they come.
 */
export const STEP_RESOLUTIONS = Object.freeze([1, 0.5, 0.25, 0.125, 0.0625]);

/**
 * v0.0.137 — the case his own ladder cannot reach, in his words: "a x2 /2
 * controller could easily control all eventualities OTHER THAN TRIPLETS." So
 * triplets get their own rungs and their own control rather than being bent
 * onto the halving ladder: three in the space of two, at each note value.
 *
 *   2/3   crotchet triplets — three in the space of two beats
 *   1/3   quaver triplets
 *   1/6   semiquaver triplets
 *   1/12  demi-semiquaver triplets
 *
 * The two ladders are separate lists, not one sorted set, because ×2/÷2 must
 * walk WITHIN a feel: halving a quaver triplet gives a semiquaver triplet, and
 * a musician switching between straight and swung thirds is making a different
 * decision from choosing a note value.
 */
export const STEP_RESOLUTIONS_TRIPLET = Object.freeze([2 / 3, 1 / 3, 1 / 6, 1 / 12]);

/** Every legal slot length: the straight ladder plus the triplet one. */
export const ALL_STEP_RESOLUTIONS = Object.freeze([
  ...STEP_RESOLUTIONS,
  ...STEP_RESOLUTIONS_TRIPLET,
]);

/** Is this rung one of the triplet ones? (The page's straight/triplet toggle.) */
export function isTripletResolution(stepBeats) {
  return STEP_RESOLUTIONS_TRIPLET.some((rung) => Math.abs(rung - stepBeats) < 1e-9);
}

/**
 * The same NOTE VALUE on the other ladder: quavers ↔ quaver triplets, not
 * whatever number happens to be closest. The two ladders are written in the
 * same order for exactly this reason, so the mapping is by position — a
 * musician switching feel expects to keep the note value they were on.
 */
export function nearestResolution(stepBeats, { triplet }) {
  const from = triplet ? STEP_RESOLUTIONS : STEP_RESOLUTIONS_TRIPLET;
  const to = triplet ? STEP_RESOLUTIONS_TRIPLET : STEP_RESOLUTIONS;
  const at = from.findIndex((rung) => Math.abs(rung - stepBeats) < 1e-9);
  // v0.0.171: a rung on NEITHER ladder falls back to the DEFAULT note value's
  // POSITION — the mapping is positional, so the answer must be an index, not
  // a value looked up in the destination. The sixteenth is not on the triplet
  // ladder at all, so to.indexOf answered -1 there and the clamp below turned
  // it into the coarsest rung: crotchet triplets, four note values from the
  // one implied. The page's own fallback branch has always used this index.
  const index = at < 0 ? STEP_RESOLUTIONS.indexOf(SEQUENCER_STEP_BEATS) : at;
  return to[Math.max(0, Math.min(index, to.length - 1))];
}

/**
 * The longest bar the grid stores for, in beats: 5/4 is the widest metre the
 * sequencer accepts, so a lane holds one bar of the FINEST resolution the
 * track is set to and metres shorter than that use a prefix — the same law
 * `sanitiseStepLane` has always followed, now expressed in beats rather than
 * baked as the number 20.
 */
const MAX_LANE_BEATS = 5;

/** How many slots a lane STORES at a given resolution (the storage cap). */
const legalResolution = (stepBeats) =>
  ALL_STEP_RESOLUTIONS.some((rung) => Math.abs(rung - stepBeats) < 1e-9);

export function laneSlotsFor(stepBeats) {
  const beats = legalResolution(stepBeats) ? stepBeats : SEQUENCER_STEP_BEATS;
  // Rounded: a triplet rung does not divide the five-beat storage window
  // exactly (5 ÷ ⅔ is 7.5), and a lane is a whole number of slots. The bar's
  // own count below is what decides what PLAYS, so a spare stored slot is the
  // same harmless tail a shorter metre already leaves.
  return Math.round(MAX_LANE_BEATS / beats);
}

/** How many slots a metre PLAYS at a given resolution (a prefix of the lane). */
export function stepsPerBarAt(timeSignature, stepBeats) {
  const beats = legalResolution(stepBeats) ? stepBeats : SEQUENCER_STEP_BEATS;
  // FLOOR, not round: a triplet rung need not divide an odd metre exactly (a
  // crotchet-triplet grid is 4½ slots to a 3/4 bar), and a rounded-up count
  // would draw a step that sounds PAST the barline. A short tail is the same
  // prefix a shorter metre already leaves; a step past the bar is a lie.
  // Straight rungs divide exactly, so this is identical for all of them.
  return Math.min(laneSlotsFor(beats), Math.max(1, Math.floor(beatsPerBar(timeSignature) / beats + 1e-9)));
}

/**
 * How long a gated sequencer note sounds, in beats: the span it covers on the
 * grid — a tie merges slots, and the tie wins — scaled by its gate. A gate
 * above 1 therefore runs past the slots it was given, which is the legato case.
 */
function gatedSpan(note, gate, stepBeats) {
  return (note.slots ?? 1) * stepBeats * gate;
}

/**
 * How long a note a manual grid DREW lasts, in beats (v0.0.143, his 119).
 *
 * His measurement: "trying this with a bass line having 4 1/16ths as a merged
 * note sounds no different to a single 1/16th." He was exactly right, and both
 * halves of the old model were at fault:
 *
 *   * a manual BASS step rang until the NEXT onset, so a lone sixteenth already
 *     sustained to the end of the bar — measured 1.8 s either way at 120 bpm —
 *     and merging four of them changed nothing at all;
 *   * a manual MELODY or user-track step was a flat one BEAT, so a four-slot
 *     tie at sixteenths came to exactly the beat it already had.
 *
 * A grid that draws a one-slot box and plays eight slots is the same class of
 * fault as a readout that lies about its dial. So a drawn note is as long as
 * what is drawn: the slots it spans, times its gate if it names one. Sustaining
 * a sparse grid is still available and is now something you ASK for — tie the
 * steps, or set the gate — rather than the only thing on offer.
 */
function drawnSpan(note, stepBeats) {
  const slots = note.slots ?? 1;
  return note.gate !== undefined ? gatedSpan(note, note.gate, stepBeats) : slots * stepBeats;
}

function defaultStepLane() {
  return Array.from({ length: SEQUENCER_STEP_COUNT }, () => ({ ...DEFAULT_STEP }));
}

/**
 * v28 record-arm, half one: which grid slot an onset belongs to. `origin` is
 * any downbeat of the grid being written (a bar in the FUTURE is as good as one
 * in the past — the grid is a cycle, so origins a whole number of bars apart
 * give the same answer), `stepSeconds` one slot in seconds, `stepCount` the
 * slots the metre uses.
 *
 * A performance longer than one lap of the grid folds back onto it, and a note
 * played before the origin is as playable as one after it, which is what the
 * positive modulo — rather than a clamp — is for. Anything unusable answers
 * null: a caller with no clock must drop the note, not write it to slot 0.
 *
 * `swing` and `timeSignature` (with `barSeconds`): the slots are where they
 * SOUND, swungSlots, so a take played with the swing lands on the steps it was
 * played on. On a straight ruler a swung off-beat was written a step late.
 */
export function captureSlot(seconds, {
  origin = 0, stepSeconds, stepCount, barSeconds, stepBeats, swing = 0, timeSignature,
} = {}) {
  const step = Number(stepSeconds);
  const slots = Math.round(Number(stepCount));
  const at = Number(seconds);
  if (!Number.isFinite(step) || step <= 0) return null;
  if (!Number.isFinite(slots) || slots < 1) return null;
  if (!Number.isFinite(at)) return null;
  const from = Number.isFinite(Number(origin)) ? Number(origin) : 0;
  // 2026-11-06 (play-along hunt): the take folds by the BAR, not by the lane.
  // A lane of stepCount slots need not fill its bar — 3/4 on the 2/3-beat
  // triplet grid is 4 slots for 4.5 beats, 7/8 at 1/3 beat is 10 for 10.5,
  // the arp in 7/8 at 1/4 is 4 for 3.5 — and folding by stepCount × step
  // walked every later bar's downbeat off slot 0. So: the onset's phase
  // within ITS bar, then the nearest slot; a phase that rounds past the last
  // slot is the next bar's downbeat, slot 0. Without barSeconds (a caller
  // from before this) the old lane-length fold stands.
  const bar = Number(barSeconds);
  if (Number.isFinite(bar) && bar > 0) {
    const phase = (((at - from) % bar) + bar) % bar;
    if (swing > 0 && timeSignature && stepBeats > 0) {
      const beat = phase * (stepBeats / step);
      const edges = swungSlots(timeSignature, stepBeats, slots - 1, swing);
      let slot = 0;
      for (let i = 1; i < slots; i++) if (Math.abs(edges[i] - beat) < Math.abs(edges[slot] - beat)) slot = i;
      return bar * (stepBeats / step) - beat < Math.abs(edges[slot] - beat) ? 0 : slot;
    }
    const slot = Math.round(phase / step);
    if (slot >= slots) return 0;
    // A bar that ends mid-slot (the arp in 7/8 at 1/4 is 3.5 slots): an
    // onset nearer the barline than its own slot is the next downbeat played
    // a touch early, not the last slot played late (review of v0.0.312).
    return bar - phase < Math.abs(phase - slot * step) ? 0 : slot;
  }
  const slot = Math.round((at - from) / step);
  return ((slot % slots) + slots) % slots;
}

/**
 * v28 record-arm, half two: a played-note capture as a sequencer step lane —
 * the pure half of the record button, so what it writes can be judged without
 * an AudioContext anywhere near it.
 *
 * `notes` are `{ start, end, velocity, lane }` in context seconds. The grid it
 * builds is a FULL lane (or, given `lanes`, one lane per kit id): every slot
 * off except the ones played, each played slot carrying the velocity it was
 * struck at and — where the key was released — the length it was held for as
 * the v21 gate. Two presses on one slot leave the LAST: a re-strike inside a
 * grid slot is a correction, not a chord.
 *
 * What it cannot carry is PITCH: a step lane has never held one. A recorded
 * lane is therefore a rhythm, played in the harmony the piece is in — which is
 * what the UI has to say out loud, because it is not what a keyboard implies.
 */
export function quantiseCapture(notes, options = {}) {
  const { lanes = null, stepSeconds, stepBeats } = options;
  const laneIds = Array.isArray(lanes) && lanes.length
    ? lanes.filter((id) => typeof id === 'string')
    : null;
  // v0.0.171: a blank lane is sized the same law sanitiseStepLane already
  // honours — laneSlotsFor(stepBeats) — so a take on a finer-than-sixteenth
  // track stores its whole window rather than the fixed twenty. A caller with
  // no stepBeats (every one before this version) keeps the old size exactly.
  const laneSize = stepBeats === undefined ? SEQUENCER_STEP_COUNT : laneSlotsFor(stepBeats);
  const blank = () => Array.from({ length: laneSize },
    () => ({ ...DEFAULT_STEP, on: false }));
  const kit = laneIds && laneIds.length ? laneIds : null;
  const steps = kit ? Object.fromEntries(kit.map((id) => [id, blank()])) : blank();
  const span = Number(stepSeconds);
  // How many steps long a note held `held` seconds from `slot` is. Under swing
  // the steps differ in length, so its end is read back through the swing law:
  // the length swungSpan gives the written gate is then the length it was held.
  const amount = isTripletStep(stepBeats) ? 0 : clamp(Number(options.swing) || 0, 0, 1);
  const shape = amount > 0 && options.timeSignature ? barShape(options.timeSignature) : null;
  const stepsHeld = (slot, held) => {
    if (!shape) return held / span;
    const from = slot * stepBeats;
    const end = swungInBar(from, amount, shape) + (held / span) * stepBeats;
    return (swungInBar(end, amount, shape, unswungBeat) - from) / stepBeats;
  };
  let written = 0;
  for (const note of Array.isArray(notes) ? notes : []) {
    if (!note || typeof note !== 'object') continue;
    const slot = captureSlot(note.start, options);
    if (slot === null) continue;
    // An unknown lane id (a kit edited mid-take) lands on the first lane rather
    // than being dropped: the hit happened, and silence would be a lie.
    const lane = kit ? (kit.includes(note.lane) ? note.lane : kit[0]) : null;
    const target = kit ? steps[lane] : steps;
    if (!target) continue;
    const velocity = round3(clamp(Number(note.velocity) || DEFAULT_STEP.vmax, 0.05, 1));
    const step = { ...DEFAULT_STEP, on: true, prob: 1, vmin: velocity, vmax: velocity };
    // An open row (end null) has no length: Number(null) is 0, not a gap.
    const held = note.end == null ? NaN : Number(note.end) - Number(note.start);
    if (Number.isFinite(held) && held > 0 && Number.isFinite(span) && span > 0) {
      step.gate = round3(clamp(stepsHeld(slot, held), STEP_GATE_RANGE[0], STEP_GATE_RANGE[1]));
    }
    target[slot] = step;
    written += 1;
  }
  return { steps, written };
}

/**
 * The per-track facts the defaults and the sanitiser need, asked about a
 * built-in or a user track alike: which voice bank it plays from, whether a
 * chord discipline means anything to it, whether it owns a kit of lanes, and
 * what a fresh entry ships with. `userById` is the sanitised `userTracks` as a
 * lookup; without one only the six built-ins exist.
 */
function trackShape(name, userById) {
  const user = userById ? userById.get(name) : undefined;
  if (user) {
    return {
      voiceSet: user.voiceSet,
      tuned: user.family === 'melodic',
      percussive: user.family === 'percussive',
      // EVERY user track is sequenced. There is no motif engine, bass groove or
      // chord wash written for one, so its step grid is its whole material.
      sequenced: true,
      // The user just made it: it should sound.
      state: 'on',
      // The pad/texture voice wander and the melody/bass mono+glide are
      // built-in-specific rulings, not defaults a new track inherits.
      mono: false,
      glide: 0,
    };
  }
  return {
    voiceSet: name,
    tuned: TUNED_TRACKS.includes(name),
    percussive: name === 'percussion',
    sequenced: SEQUENCED_TRACKS.includes(name),
    state: DEFAULT_TRACK_STATES[name],
    mono: DEFAULT_TRACK_MONO[name] === true,
    glide: DEFAULT_TRACK_GLIDE[name] ?? 0,
  };
}

function defaultSequencer(percussive) {
  if (percussive) {
    return {
      mode: 'auto',
      weights: [1],
      steps: Object.fromEntries(PERCUSSION_LANES.map((lane) => [lane, defaultStepLane()])),
    };
  }
  return { mode: 'auto', weights: [1], steps: defaultStepLane() };
}

/**
 * How many grid slots apart the opening pulse strikes: four sixteenths, so one
 * hit on each quarter-note beat, in every metre the grid counts.
 */
const OPENING_PULSE_SLOTS = 4;

/** A lane whose steps are on wherever `on(i)` says so, off everywhere else. */
const openingLane = (on) => Array.from({ length: SEQUENCER_STEP_COUNT },
  (unused, i) => ({ ...DEFAULT_STEP, on: on(i) }));

/**
 * The grid a track ADDED THROUGH THE API opens on: a pulse on the beat, not the
 * stock lane's note on every sixteenth. A new track should sound like a
 * decision before it is edited, and sixteen notes a bar out of the box is a
 * texture nobody chose.
 *
 * This is the add path's default alone (chair ruling, v0.0.29 backlog): a
 * stored params blob keeps whatever it says, and `defaultTracks` is untouched,
 * so nothing already written changes under anyone.
 */
function openingGrid(family) {
  const pulse = (i) => i % OPENING_PULSE_SLOTS === 0;
  if (family !== 'percussive') return { sequencer: { steps: openingLane(pulse) } };
  // One voice on the beat rather than the whole kit at once: three lanes
  // striking together on every beat is a thud, not an opening.
  const [first, ...rest] = PERCUSSION_LANES;
  return {
    sequencer: {
      steps: {
        [first]: openingLane(pulse),
        ...Object.fromEntries(rest.map((lane) => [lane, openingLane(() => false)])),
      },
    },
  };
}

/** The kit a fresh params object ships: the three built-ins, in their own order. */
function defaultPercussionLanes() {
  return PERCUSSION_LANES.map((id, order) => ({
    id, label: PERCUSSION_LANE_LABELS[id], kind: id, order,
  }));
}

/**
 * v11 default change: the two SUSTAINED tracks ship a small explicit voice
 * wander instead of following the randomness macro. A pad left on one timbre
 * for an hour is the single loudest complaint about auto, and 0.15 is roughly
 * one voice change every twenty-six bars — noticed over a session, invisible
 * over a phrase. Every other track (and every other aspect) still defaults to
 * null = "follow this track's randomness".
 */
const DEFAULT_VARY_VOICE = Object.freeze({
  pad: 0.15,
  texture: 0.15,
  // v12: the bass explicitly does NOT wander. Following the randomness macro
  // sent it onto the breath voice every few bars, whose pink-noise layer reads
  // as wind following each note — a fault, not a colour, at the bottom of the
  // mix. An explicit 0 beats the macro; a user who wants the wander can ask.
  bass: 0,
});

/**
 * v0.0.275: a track's dissolved Randomise row as it ships — the old defaults,
 * moved. Every aspect followed the Randomness macro, so every dial is in the
 * macro patch, except where a track shipped an explicit voice wander (pad and
 * texture 0.15, the bass 0 since v12): that one is the number it was.
 */
function defaultDissolved(track) {
  const voice = DEFAULT_VARY_VOICE[track];
  return {
    pan: 0,
    timing: 0,
    dynamics: 0,
    octaveWander: 0,
    voiceWander: voice ?? 0,
    macroPatch: MACRO_DIALS.filter((id) => id !== 'voiceWander' || voice === undefined),
  };
}

function defaultTracks() {
  const tracks = {};
  for (const name of TRACK_ORDER) {
    const shape = trackShape(name, null);
    const track = {
      state: shape.state,
      voice: DEFAULT_TRACK_VOICES[shape.voiceSet],
      level: DEFAULT_TRACK_LEVEL,
      randomness: { ...DEFAULT_TRACK_RANDOMNESS },
      driftRate: DEFAULT_TRACK_DRIFT_RATE,
      driftShape: DEFAULT_DRIFT_SHAPE,
      driftBars: DEFAULT_DRIFT_BARS,
      swing: null,
      density: null,
      hold: false,
      mono: shape.mono,
      glide: shape.glide,
      ...defaultDissolved(name),
    };
    if (shape.tuned) track.dissonance = DEFAULT_TRACK_DISSONANCE;
    if (shape.percussive) track.lanes = defaultPercussionLanes();
    if (shape.sequenced) {
      // v14 Sequencer 2.0: a track owns a LIST of sequencers and picks between
      // them at each loop end; `sequencer` is the same object as `sequencers[0]`,
      // so every v6 caller still reads and writes the one it knows about.
      track.sequencers = [defaultSequencer(shape.percussive)];
      track.sequencer = track.sequencers[0];
    }
    tracks[name] = track;
  }
  return tracks;
}

function defaultArp() {
  return {
    mode: 'auto',
    pattern: 'up',
    rate: '1/8',
    octaves: 2,
    gate: 0.6,
    steps: new Array(ARP_STEP_COUNT).fill(true),
  };
}

function defaultCustomStructure() {
  // v0.0.73: the empty per-track map is part of the default shape, so
  // `sanitiseParams()` and DEFAULT_PARAMS agree — a default that the sanitiser
  // would rewrite is not a default.
  return [
    { label: 'A', bars: 8, intensity: 0.4, tracks: {} },
    { label: 'B', bars: 8, intensity: 0.7, tracks: {} },
  ];
}

/** Freeze a plain-object/array tree in place. DEFAULT_PARAMS is public API. */
function deepFreeze(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
  Object.freeze(value);
  for (const entry of Object.values(value)) deepFreeze(entry);
  return value;
}

/**
 * v21 reverbTail bounds, in seconds. 0.5 is a room, 6 is a cathedral; past
 * that the IR costs more than the effect is worth on a phone, which is the
 * same argument the power governor's tier cap makes from the other side.
 */
export const REVERB_TAIL_RANGE = Object.freeze([0.5, 6]);

/**
 * v21 harmonic rhythm: how many bars one chord of the hook holds. 'auto' is
 * the repetition-weighted one-or-two-bar draw every version so far has made;
 * a fixed number pins it, and the loop's PASS length follows from it — eight
 * chords at four bars each is a thirty-two bar pass.
 *
 * v0.0.77: the four-value whitelist became a RANGE plus a named option. The
 * owner's note was "chord length still has no custom option in beats, bars or
 * sections", and 3, 5, 6 and 12 bars are all perfectly ordinary lengths that
 * the whitelist simply had no room for — a whitelist was the wrong shape for a
 * bar count, not a deliberate restriction.
 *
 * `'section'` holds one chord for a whole structure block, which is the other
 * unit he named: the length is read from the section itself as it starts, so a
 * verse of six bars and a chorus of eight each get one chord of their own
 * length without anyone typing either number.
 *
 * BEATS are deliberately absent from THIS list, because a sub-bar chord is a
 * change to the harmony frame and to every scheduler that reads it, not a new
 * bar count: that is `harmony.beats` (HARMONY_BEATS_MAX, below), a separate
 * opt-in field which, when set, governs the harmonic rhythm instead of this.
 */
export const HARMONY_RHYTHM_MAX_BARS = 16;
export const HARMONY_RHYTHMS = Object.freeze([
  'auto', 'section',
  ...Array.from({ length: HARMONY_RHYTHM_MAX_BARS }, (_, i) => i + 1),
]);

/**
 * Chord length in BEATS — `harmony.beats`, sparse and opt-in. A whole number
 * of quarter-note beats from 1 to HARMONY_BEATS_MAX. When set it replaces
 * `harmony.rhythm` as the harmonic rhythm: every barline starts a chord, and
 * inside the bar the hook advances again every `beats` beats — at beats 0, b,
 * 2b, … while that is still inside the bar. The barline always restarts the
 * grid, so a length that does not divide the bar leaves a shorter LAST chord
 * (3 beats in 4/4: a three-beat chord, then a one-beat one), and a length of
 * the whole bar or more is exactly one chord per bar. Absent is today's
 * bar-level harmony, to the byte. See docs/engine-v2-contract.md.
 */
export const HARMONY_BEATS_MAX = 8;

/**
 * v21 padBreath: the depth of the pad's bar-phased swell, which is exactly
 * what the contour has always swung by. Shipping the old constant AS the
 * default is what keeps a params object that never mentions it sounding the
 * same; 0 is a flat sustain and 1 is as much dynamic as the voicing allows.
 */
const DEFAULT_PAD_BREATH = 0.28;

/**
 * v26 genre tag. `params.genre` is the slug of the genre a params object was
 * COMPILED from (src/data/genres/[slug].json, expanded page-side by
 * src/scripts/genre-compiler.js) and nothing more: the engine never reads it
 * while it plays, because everything a genre asks for has already been written
 * into the params it arrived with. Carrying the tag is what lets a UI, a share
 * link or a preset say which genre a piece came from without the engine having
 * to ship — or parse — a byte of genre data.
 *
 * `setGenreTable(list)` hands the engine the slugs the PAGE knows about, and
 * that is the whole registry: with a table set, an unknown slug is refused like
 * any other unknown enum value; with no table set the engine stays
 * data-agnostic and keeps any slug-shaped string as an opaque tag. SHAPE, not
 * membership, is the boundary that matters — a slug can arrive from a share
 * link — so it is character-checked and length-capped either way.
 */
const GENRE_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const GENRE_SLUG_MAX = 32;

/** null = no registry provided: any slug-shaped tag is kept. */
let genreTable = null;

/**
 * Register the genres this page knows about — slugs, or the genre files
 * themselves. An empty list (or null) clears the table back to data-agnostic.
 * Returns the table as it now stands, which is what a caller checks a load
 * against.
 */
export function setGenreTable(list) {
  const slugs = [];
  for (const entry of Array.isArray(list) ? list : []) {
    const slug = genreSlugShape(typeof entry === 'string' ? entry : entry && entry.slug);
    if (slug !== undefined && !slugs.includes(slug)) slugs.push(slug);
  }
  genreTable = slugs.length ? new Set(slugs) : null;
  return slugs;
}

/** A slug-shaped string, lowercased and trimmed; undefined for anything else. */
function genreSlugShape(value) {
  if (typeof value !== 'string') return undefined;
  const slug = value.trim().toLowerCase();
  if (!slug || slug.length > GENRE_SLUG_MAX || !GENRE_SLUG.test(slug)) return undefined;
  return slug;
}

/** A usable genre tag: slug-shaped, and known when a table has been registered. */
function genreSlug(value) {
  const slug = genreSlugShape(value);
  if (slug === undefined) return undefined;
  return genreTable && !genreTable.has(slug) ? undefined : slug;
}

/** The modulation sources this build honours besides a dial (`param.` plus
 * the dial's own address). A link naming any other is REFUSED (and reported by
 * routingRefusals), never guessed at. */
const ROUTING_SOURCES = Object.freeze(['lfo.1', 'macro.1']);
const ROUTING_EDGE_CAP = 64;

/** The track dials that can be read as a source, by the name they walk under,
 * with the domain a position is measured across. Every one is a dial on the
 * page; patch dials are read off the registry instead (sourceDialRow). */
const SOURCE_TRACK_DIALS = Object.freeze({
  level: [0, 1],
  randomness: [0, 1],
  dissonance: [0, 1],
  swing: TRACK_SWING_RANGE,
  density: TRACK_DENSITY_RANGE,
  glide: [0, 1],
  driftRate: DRIFT_RATE_RANGE,
  passingNotes: DIAL_DOMAIN.passingNotes,
  pan: DIAL_DOMAIN.pan,
  timing: DIAL_DOMAIN.timing,
  [DIAL_WALK_KEY.dynamics]: DIAL_DOMAIN.dynamics,
  [DIAL_WALK_KEY.octaveWander]: DIAL_DOMAIN.octaveWander,
  [DIAL_WALK_KEY.voiceWander]: DIAL_DOMAIN.voiceWander,
});

/** The amount dials that keep an old name on the wire, back to their field. */
const SOURCE_AMOUNT_DIALS = Object.freeze(Object.fromEntries(
  ['dynamics', 'octaveWander', 'voiceWander'].map((id) => [DIAL_WALK_KEY[id], id]),
));

/** `patch.<voice>.<section>.<field>` as its parts and registry row, or null. */
function patchDialParts(dial) {
  const match = /^patch\.([^.]+)\.([^.]+)\.([^.]+)$/.exec(dial);
  if (!match) return null;
  const path = `patch.${match[2]}.${match[3]}`;
  const row = Object.prototype.hasOwnProperty.call(PARAM_REGISTRY, path) ? PARAM_REGISTRY[path] : null;
  return row && row.kind === 'number'
    ? { voiceId: match[1], section: match[2], field: match[3], row } : null;
}

/** { domain, curve } of the dial at `address` read as a source, or null when
 * this build has no such dial. Whether its TRACK is in the piece is not asked:
 * a stored link outlives the setup it was made in, and an edge on a missing
 * track is inert rather than refused, at either end. */
function sourceDialRow(address) {
  const { owner, dial } = splitAddress(address);
  const own = (table) => Object.prototype.hasOwnProperty.call(table, dial);
  if (owner === GLOBAL_OWNER) return own(NUMERIC_RANGES) ? { domain: NUMERIC_RANGES[dial], curve: 'linear' } : null;
  if (own(SOURCE_TRACK_DIALS)) return { domain: SOURCE_TRACK_DIALS[dial], curve: 'linear' };
  const patch = patchDialParts(dial);
  return patch ? { domain: patch.row.domain, curve: patch.row.curve } : null;
}

/** Why one offered edge cannot be stored whatever the others say, or null. */
function routingEdgeRefusal(edge) {
  if (!edge || typeof edge !== 'object' || Array.isArray(edge)) return 'malformed';
  const read = paramSourceAddress(edge.source);
  if (!ROUTING_SOURCES.includes(edge.source) && !(read && sourceDialRow(read))) return 'unknown-source';
  return toAddress(edge.destination) ? null : 'bad-destination';
}

/**
 * An offered routing list as the edges to keep and the ones refused, the one
 * reading both the sanitiser and routingRefusals take. One slot per
 * destination: the LAST edge naming a dial wins, whichever way either spelled
 * it. Then, in list order, an edge that would close a loop of dials driving
 * dials is refused (`circular`): a loop has no first value, so there is
 * nothing honest to play, and the older edges are the ones already sounding.
 */
function foldRouting(list) {
  const refused = [];
  const refuse = (edge, index, reason) => refused.push({
    index, reason,
    source: edge && typeof edge === 'object' ? edge.source : undefined,
    destination: edge && typeof edge === 'object' ? edge.destination : undefined,
  });
  const byDest = new Map();
  list.forEach((edge, index) => {
    const reason = index >= ROUTING_EDGE_CAP ? 'over-cap' : routingEdgeRefusal(edge);
    if (reason) refuse(edge, index, reason);
    else byDest.set(toAddress(edge.destination), { edge, index });
  });
  const edges = [];
  for (const [destination, { edge, index }] of [...byDest].sort((a, b) => a[1].index - b[1].index)) {
    if (closesLoop(edges, edge.source, destination)) refuse(edge, index, 'circular');
    else edges.push({ source: edge.source, destination });
  }
  refused.sort((a, b) => a.index - b.index);
  return { edges, refused };
}

/** The edges of an offered routing list the sanitiser will not keep, with
 * the reason, so a share link's loss is reported rather than silent. */
export function routingRefusals(list) {
  if (!Array.isArray(list)) return list === undefined ? [] : [{ index: -1, reason: 'not-a-list' }];
  return foldRouting(list).refused;
}

/** v0.0.216: the param half of a walk key — what `tracks[t].walkHold` lists. */
const WALK_PARAM_GRAMMAR = /^[A-Za-z0-9_.-]{1,64}$/;

/** v0.0.216: the largest walk seed — any unsigned 32-bit integer. */
export const WALK_SEED_MAX = 4294967295;

/** FNV-1a over a walk key, so every dial of a seeded track walks its own path. */
function hashWalkKey(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** A 32-bit avalanche (murmur3's finaliser). */
function mixWalk32(h) {
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

const walkDrawBits = new Float64Array(1);
const walkDrawWords = new Uint32Array(walkDrawBits.buffer);

/**
 * v0.0.216: the draw a SEEDED walk takes instead of the piece's rng — a pure
 * function of (walkSeed, walk key, the walk's current position), in [0, 1).
 * With no position it is the walk's starting point. Because the next step is
 * decided by where the walk IS rather than by how many draws the piece has
 * made, a rebuild at any rng seed that starts a dial from the same position
 * (the recipe's `walks`) walks the very same path from there on.
 */
export function seededWalkDraw(seed, key, position) {
  let h = mixWalk32((seed ^ hashWalkKey(key)) >>> 0);
  if (position !== undefined) {
    walkDrawBits[0] = position;
    h = mixWalk32((h ^ walkDrawWords[0]) >>> 0);
    h = mixWalk32((h ^ walkDrawWords[1]) >>> 0);
  }
  return h / 4294967296;
}

/**
 * 2026-12-18: a small seeded generator (mulberry32) for a stream of draws that
 * must stay out of the piece's own rng — the bass groove's (bassRng in
 * createEngine) and a song form's (changesRng, and the genre compiler's). Pure: the same seed gives the same stream.
 */
export function seededStream(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const DEFAULT_PARAMS = Object.freeze({
  speed: 1,
  // v14: straight by default. The dial is global; per-track overrides are a
  // later param, so one value gives the whole rhythm section the same feel.
  swing: 0,
  complexity: 0.5,
  repetition: 0.5,
  root: 'C',
  mode: 'majorPentatonic',
  timeSignature: '4/4',
  // v26: which genre this params object was compiled from, or null for none.
  genre: null,
  bpm: 60,
  volume: 0.8,
  // v21: seconds of reverb tail. 4 is the length every version so far has
  // baked, so a params object that never mentions it sounds unchanged.
  reverbTail: 4,
  padBreath: DEFAULT_PAD_BREATH,
  // v0.0.57: where a tempo change lands. 'beat' re-reads tempo every pulse so
  // the change is heard within one beat — right when the mover wants to hear
  // what they just did. 'bar' waits for the barline, which is musically
  // tidier and is what every version before v0.0.48 did. The owner asked for
  // both so he could compare them; Simple moves tempo with 'beat', Advanced
  // with 'bar'.
  tempoLanding: 'beat',
  // v0.0.56: per-key {min,max} for any of the NUMERIC_RANGES keys the user has
  // spread with a horizontal drag. Empty is every params object written before
  // this version, and stays byte-identical to one — a key absent here is a
  // dial that is not drifting.
  spans: Object.freeze({}),
  // v0.0.167 (routing phase 4, engine half): WHEN each spread's walk
  // advances, per dial — sparse, keyed by the dial's address ('pad.level').
  sampling: Object.freeze({}),
  stepRule: Object.freeze({}),
  // v0.0.168 (routing phase 5, first slice): the modulation graph's edges —
  // { source, destination }, one slot per destination — and the two global
  // sources they can name today.
  routing: Object.freeze([]),
  lfo1: Object.freeze({ bars: 4 }),
  macro1: 0.5,
  // v26 seed: the chord loop the hook establishes from, or null to walk one.
  harmony: Object.freeze({ rhythm: 'auto', seed: null }),
  structure: 'auto',
  customStructure: Object.freeze(defaultCustomStructure().map(Object.freeze)),
  arp: Object.freeze({ ...defaultArp(), steps: Object.freeze(new Array(ARP_STEP_COUNT).fill(true)) }),
  // v23: the user's own tracks, in creation order. Empty is every params
  // object written before this window, and stays byte-identical to one.
  userTracks: Object.freeze([]),
  tracks: deepFreeze(defaultTracks()),
  // Sparse by design: an absent track/voice/section/field means "voice default".
  patches: Object.freeze({}),
});

const NUMERIC_RANGES = {
  speed: [0.25, 2],
  swing: [0, 1],
  complexity: [0, 1],
  repetition: [0, 1],
  // 20-220: spans commercially-proven extremes (Richter's Sleep ~<50 to
  // hardcore/thrash 200+); the speed multiplier reaches further either side.
  bpm: [20, 220],
  volume: [0, 1],
  reverbTail: REVERB_TAIL_RANGE,
  padBreath: [0, 1],
};

function numberIn(value, range, fallback) {
  const num = typeof value === 'number' ? value : Number(value);
  if (value === undefined || value === null || value === '' || !Number.isFinite(num)) return fallback;
  return clamp(num, range[0], range[1]);
}

function oneOf(value, allowed, fallback) {
  return typeof value === 'string' && allowed.includes(value) ? value : fallback;
}

/**
 * A param whose `null` is meaningful — "follow the global/derived value" —
 * rather than a missing one. An explicit null is kept, a usable number is
 * clamped, and anything else falls back to the stored value and then to null,
 * so an unrelated edit can never turn a follower into a fixed number.
 */
function nullableNumber(partial, base, key, range) {
  if (partial && key in partial && partial[key] === null) return null;
  const sent = patchNumber(partial ? partial[key] : undefined, range[0], range[1]);
  if (sent !== undefined) return sent;
  const stored = patchNumber(base ? base[key] : undefined, range[0], range[1]);
  return stored !== undefined ? stored : null;
}

/**
 * The nullable-number helper's rangeable twin (v0.0.74): the same three-way
 * answer — explicit null, a sent value, the stored one — except the value may
 * be a `{ min, max }` span rather than a plain number.
 */
function nullableRange(partial, base, key, range) {
  if (partial && key in partial && partial[key] === null) return null;
  const sent = sanitiseRangeValue(partial ? partial[key] : undefined, range[0], range[1]);
  if (sent !== undefined) return sent;
  const stored = sanitiseRangeValue(base ? base[key] : undefined, range[0], range[1]);
  return stored !== undefined ? stored : null;
}

/**
 * v7 RangeValue: a rangeable param accepts a plain number or `{ min, max }`.
 * Both bounds are clamped into [lo, hi] and swapped if they arrive reversed, so
 * `{ min: 0.9, max: 0.1 }` stores as `{ min: 0.1, max: 0.9 }`. An object needs
 * BOTH bounds usable — a half-written `{ min: 0.2 }` is rejected rather than
 * guessed at, so the caller's fallback (the inherited value, then the param
 * default) decides. Returns undefined for anything unusable, which makes
 * `sanitiseRangeValue(a, …) ?? sanitiseRangeValue(b, …) ?? fallback` the
 * standard call shape.
 */
export function sanitiseRangeValue(value, lo = 0, hi = 1) {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const min = patchNumber(value.min, lo, hi);
    const max = patchNumber(value.max, lo, hi);
    if (min === undefined || max === undefined) return undefined;
    return min <= max ? { min, max } : { min: max, max: min };
  }
  return patchNumber(value, lo, hi);
}

const copyRangeValue = (v) => (v !== null && typeof v === 'object' ? { ...v } : v);

/**
 * Whether a randomness value means HOLD. A NUMBER holds at 0 — the v14 rule,
 * unchanged. A RANGE holds when its top is at zero too (within
 * RANDOMNESS_HOLD_EPSILON), because a range that can reach any audible value at
 * all is asking to drift; only a span pinned at the bottom is asking to stop.
 * Read from the stored value, never the resolved one, so a hold is a state the
 * user set rather than a bar the walk happened to land on.
 */
export function randomnessIsHold(value) {
  if (value === null || value === undefined) return false;
  if (typeof value === 'object') return value.max <= RANDOMNESS_HOLD_EPSILON;
  return value <= 0;
}

/**
 * One harmonic rhythm value: 'auto', or a bar count from HARMONY_RHYTHMS as a
 * NUMBER whichever form it arrived in — a `<select>` sends its options as
 * strings, and "4 bars" and 4 are the same musical instruction. Anything else
 * returns null, which lets the caller fall back to the stored value.
 */
function harmonyRhythm(value) {
  if (value === 'auto') return 'auto';
  if (value === 'section') return 'section';
  const num = typeof value === 'number' ? value : Number(value);
  if (value === undefined || value === null || value === '' || !Number.isFinite(num)) return null;
  const bars = Math.round(num);
  return bars >= 1 && bars <= HARMONY_RHYTHM_MAX_BARS ? bars : null;
}

/**
 * One chord length in beats (harmony.beats): a whole number of beats, rounded
 * and clamped into 1..HARMONY_BEATS_MAX, from a number or a numeric string. Junk
 * (anything else, or a string that is not a number) returns null so the caller keeps the stored
 * value.
 */
function harmonyBeats(value) {
  if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return null;
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return null;
  return clamp(Math.round(num), 1, HARMONY_BEATS_MAX);
}

/**
 * v26 hook seed. `harmony.seed` is a chord loop supplied from OUTSIDE the
 * engine — the genre compiler's expanded progression, a UI, a share link — in
 * the same mode-relative degrees everything else here speaks: degree 0 is the
 * tonic, and the mode decides whether it is major or minor. A slot arrives
 * either already parsed (`{ degree, extension }`) or as a roman-numeral string
 * in the compiler's grammar: an ordinal numeral, case a colour hint the mode
 * overrules, an optional suffix, and no accidentals.
 *
 * The suffix becomes the slot's extension NUDGE rather than an absolute
 * colour, because `complexity` already carries the loop's average colour: a
 * ninth asks for one step more than the piece is playing, a seventh for
 * exactly it, and a plain triad for one step less. That is what makes a
 * written symbol sound like the symbol it is at any complexity.
 *
 * A slot may also say its chord AS WRITTEN: `{ degree, extension, root,
 * quality }`, root in semitones above the tonic and quality one of
 * CHORD_QUALITIES. The symbol is then the whole of it: chordScale gives the
 * notes, Complexity does not widen it and the mode does not recolour it.
 * `degree` and `extension` are what a build without written chords plays.
 *
 * A written slot may also say how long its chord lasts: `bars`, in half bars
 * from 0.5. Without it the chord follows harmony.rhythm.
 */
const SEED_NUMERALS = Object.freeze({ i: 0, ii: 1, iii: 2, iv: 3, v: 4, vi: 5, vii: 6 });
const SEED_TOKEN = /^([ivIV]+)(.*)$/;

function seedExtension(suffix) {
  if (/(?:9|11|13)/.test(suffix)) return 1;
  return /7/.test(suffix) ? 0 : -1;
}

/** One seed slot, in either accepted form; null for anything this mode cannot play. */
function seedSlot(value, scaleLength) {
  if (typeof value === 'string') {
    const match = SEED_TOKEN.exec(value.trim());
    const degree = match ? SEED_NUMERALS[match[1].toLowerCase()] : undefined;
    if (degree === undefined || degree >= scaleLength) return null;
    return { degree, extension: seedExtension(match[2]) };
  }
  if (!value || typeof value !== 'object') return null;
  const degree = typeof value.degree === 'number' ? value.degree : Number(value.degree);
  // A written chord brings its own seven steps, so any mode can play it.
  const written = isWrittenSlot(value);
  if (!Number.isInteger(degree) || degree < 0 || (degree >= scaleLength && !written)) return null;
  const extension = typeof value.extension === 'number' ? value.extension : Number(value.extension);
  return {
    degree,
    extension: Number.isFinite(extension) ? clamp(Math.round(extension), -1, 1) : 0,
    ...(written ? { root: value.root, quality: value.quality } : {}),
    ...(written && hasLength(value) ? { bars: value.bars } : {}),
  };
}

/** Whether a slot says how many bars its chord lasts, and it is a length the engine plays. */
const hasLength = (slot) => typeof slot.bars === 'number' && Number.isInteger(slot.bars * 2)
  && slot.bars >= 0.5 && slot.bars <= CHANGE_CHORD_BARS_MAX;

/** Whether a loop's chords are written (all of them: seedWithin sees to that). */
const seedIsWritten = (seed) => Array.isArray(seed) && seed.length > 0 && isWrittenSlot(seed[0]);

/**
 * A whole seed or nothing: one to HOOK_MAX_CHORDS slots (HOOK_MAX_WRITTEN when
 * the chords are written, CHANGE_SLOTS_MAX when each of those also says its
 * length, as a song form's do), every one of them a degree the CURRENT mode
 * actually has. A partly-usable seed is refused rather
 * than repaired — half a progression is not the progression the caller asked
 * for, and the walk the engine would fill the rest with is nobody's.
 */
function sanitiseHookSeed(value, mode) {
  return seedWithin(value, (SCALES[mode] ?? SCALES[DEFAULT_PARAMS.mode]).length);
}

/**
 * The loop as KEPT, whatever the mode: every slot a degree some scale has.
 * A stored seed is no longer re-filtered against each new mode (2026-11-06
 * hunt): i iv VII v taken through a pentatonic used to come back from it as
 * no loop at all, while the page still showed it. It is kept and PARKED
 * where the mode cannot play it (playableHookSeed), and plays again the
 * moment the scale can.
 */
const SEED_DEGREES_MAX = Math.max(...Object.values(SCALES).map((s) => s.length));
function keptHookSeed(value) {
  return seedWithin(value, SEED_DEGREES_MAX);
}

/** The seed the hook plays in `mode`: the stored loop, or null while it is parked. */
export function playableHookSeed(seed, mode) {
  if (!Array.isArray(seed) || !seed.length) return null;
  const scaleLength = (SCALES[mode] ?? SCALES[DEFAULT_PARAMS.mode]).length;
  return seed.every((slot) => slot && (slot.degree < scaleLength || isWrittenSlot(slot))) ? seed : null;
}

function seedWithin(value, scaleLength) {
  if (!Array.isArray(value) || !value.length || value.length > CHANGE_SLOTS_MAX) return undefined;
  if (value.length > HOOK_MAX_WRITTEN && !value.every((slot) => isWrittenSlot(slot) && hasLength(slot))) return undefined;
  // A loop is written whole or not at all: one chord without its written half
  // and the rest are read as scale degrees too.
  if (!value.every(isWrittenSlot)) {
    if (value.length > HOOK_MAX_CHORDS) return undefined;
    value = value.map((entry) => (entry && typeof entry === 'object'
      ? { degree: entry.degree, extension: entry.extension } : entry));
  }
  const slots = [];
  for (const entry of value) {
    const slot = seedSlot(entry, scaleLength);
    if (!slot) return undefined;
    slots.push(slot);
  }
  return slots;
}

/**
 * Reconstructible Ambi4, "Chord loop as voiced": the hook's voicing as a rule,
 * in the one shape every rule follows (owner ruling 2026-09-25).
 *
 *   NOW     `harmony.voicing` — per hook slot, `{ inversion: 0–2, extension:
 *           -1/0/+1 }`. Applied when the loop is established and adopted at
 *           the next pass boundary when it changes, never mid-loop. A slot
 *           past the end of the list keeps the loop's own voicing; when set,
 *           a slot's extension here wins over the seed's suffix.
 *   CHANCE  `harmony.hookRule.chance` — how likely the loop is to move at each
 *           `when` ('pass' = every time round the loop, 'section', 'piece').
 *           0 holds the voicing for good (no mutation, no recall); null
 *           follows Repetition (hookMutationChance, the pre-rule law).
 *   POOL    `harmony.hookRule.pool` — ordered, weighted alternative voicings a
 *           move picks from, `order` 'weight' or 'turn'. Empty means the
 *           engine's own move: a recall from the bank when one is due, else
 *           one mutateHook.
 *
 * Both are sparse: absent from a sanitised harmony unless set, and an
 * explicit null clears. A piece that sets neither plays the pre-rule hook to
 * the byte (tests/audio-reference.mjs).
 */
export const HOOK_RULE_WHEN = Object.freeze(['pass', 'section', 'piece']);
const HOOK_RULE_ORDER = Object.freeze(['weight', 'turn']);
const HOOK_RULE_POOL_CAP = 16;

/** One voicing list, or undefined when it is not one (the caller keeps the stored). */
function sanitiseHookVoicing(value) {
  if (!Array.isArray(value) || !value.length || value.length > CHANGE_SLOTS_MAX) return undefined;
  const out = [];
  for (const entry of value) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return undefined;
    const inv = Number(entry.inversion ?? 0);
    const ext = Number(entry.extension ?? 0);
    if (!Number.isFinite(inv) || !Number.isFinite(ext)) return undefined;
    out.push({ inversion: clamp(Math.round(inv), 0, 2), extension: clamp(Math.round(ext), -1, 1) });
  }
  return out;
}

function sanitiseHookRule(value, base) {
  const from = base && typeof base === 'object' && !Array.isArray(base) ? base : null;
  const v = value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  if (!v && !from) return undefined;
  const at = (key) => (v && key in v ? v[key] : from ? from[key] : undefined);
  const chanceRaw = at('chance');
  const chance = chanceRaw === null || chanceRaw === undefined
    ? null
    : Number.isFinite(Number(chanceRaw)) ? clamp(Number(chanceRaw), 0, 1) : null;
  const when = oneOf(at('when'), HOOK_RULE_WHEN, 'pass');
  const order = oneOf(at('order'), HOOK_RULE_ORDER, 'weight');
  const pool = [];
  const poolRaw = at('pool');
  if (Array.isArray(poolRaw)) {
    for (const entry of poolRaw) {
      const voicing = sanitiseHookVoicing(entry && typeof entry === 'object' ? entry.voicing : undefined);
      if (!voicing) continue;
      const w = Number(entry.weight ?? 1);
      pool.push({ voicing, weight: Number.isFinite(w) && w > 0 ? clamp(w, 0.01, 100) : 1 });
      if (pool.length >= HOOK_RULE_POOL_CAP) break;
    }
  }
  return { chance, when, pool, order };
}

function sanitiseHarmony(value, base, mode) {
  const from = base && typeof base === 'object' ? base : DEFAULT_PARAMS.harmony;
  const v = value && typeof value === 'object' ? value : null;
  const sent = v && 'rhythm' in v ? harmonyRhythm(v.rhythm) : null;
  // Seed law, as for the genre tag: an explicit null releases it, and a SENT
  // seed the mode cannot play is refused whole, keeping the stored one. The
  // stored one is KEPT through a mode that cannot play it (2026-11-06 hunt: a
  // scale round trip used to lose it) and parked there: the hook plays
  // playableHookSeed, which is null while any slot is a degree the mode lacks.
  const seed = v && 'seed' in v && v.seed === null ? null
    : (v && 'seed' in v ? sanitiseHookSeed(v.seed, mode) : undefined)
      ?? keptHookSeed(from.seed) ?? null;
  const out = { rhythm: sent ?? harmonyRhythm(from.rhythm) ?? 'auto', seed };
  // The voicing rule, sparse, by the same law: an explicit null clears, an
  // unusable value keeps the stored one, absent keeps the stored one.
  const voicing = v && 'voicing' in v && v.voicing === null ? undefined
    : (v && 'voicing' in v ? sanitiseHookVoicing(v.voicing) : undefined)
      ?? sanitiseHookVoicing(from.voicing);
  if (voicing) out.voicing = voicing;
  const hookRule = v && 'hookRule' in v && v.hookRule === null ? undefined
    : sanitiseHookRule(v && 'hookRule' in v ? v.hookRule : undefined, from.hookRule);
  if (hookRule) out.hookRule = hookRule;
  // Chord length in beats, sparse by the same law: an explicit null clears,
  // a number is rounded and clamped into 1..HARMONY_BEATS_MAX, junk keeps the
  // stored value, absent keeps the stored value — and absent everywhere is
  // no field at all, which is what keeps every older piece byte-identical.
  const beats = v && 'beats' in v && v.beats === null ? null
    : (v && 'beats' in v ? harmonyBeats(v.beats) : null) ?? harmonyBeats(from.beats);
  if (beats !== null) out.beats = beats;
  // The song form the chords are made from (chord-changes.js), sparse by the
  // same law. `seed` is the set the piece opens with; the engine makes the rest.
  const changes = v && 'changes' in v && v.changes === null ? null
    : (v && 'changes' in v ? cleanChanges(v.changes) : null) ?? cleanChanges(from.changes);
  if (changes) out.changes = changes;
  // How it ends (ending.js), sparse by the same law.
  const ending = v && 'ending' in v && v.ending === null ? null
    : (v && 'ending' in v ? cleanEnding(v.ending) : null) ?? cleanEnding(from.ending);
  if (ending) out.ending = ending;
  const intro = v && 'intro' in v && v.intro === null ? null
    : (v && 'intro' in v ? cleanIntro(v.intro) : null) ?? cleanIntro(from.intro);
  if (intro) out.intro = intro;
  return out;
}

/** 16 booleans; short arrays are padded with `true`, long ones truncated. */
function sanitiseSteps(value, base) {
  const source = Array.isArray(value) ? value : Array.isArray(base) ? base : null;
  const steps = new Array(ARP_STEP_COUNT);
  for (let i = 0; i < ARP_STEP_COUNT; i++) {
    steps[i] = source && i < source.length ? Boolean(source[i]) : true;
  }
  return steps;
}

/**
 * v0.0.217 — the arp's PHASE PROCESS (TODO "Minimalism needs a PROCESS
 * mechanism"): `arp.phase` is how many PERCENT slower a second copy of the
 * arp's own figure runs than the first — phase shifting as a param.
 * ARP_PHASE_MIN to ARP_PHASE_MAX; SPARSE — absent unless set, and 0 or null
 * removes it — so the default arp, every genre that does not ask for it and
 * every stored piece keep their params (and their audio) to the byte. A number
 * outside the range clamps; anything that is not a number keeps what was there.
 */
export const ARP_PHASE_MAX = 10;
const ARP_PHASE_MIN = 0.1;
function sanitiseArpPhase(value, base) {
  if (value === null) return undefined;
  // A spread wanders inside itself as the piece goes on.
  if (typeof (value ?? base) === 'object') return sanitiseRangeValue(value ?? base, ARP_PHASE_MIN, ARP_PHASE_MAX) ?? undefined;
  if (value !== undefined) {
    const n = Number(value);
    if (Number.isFinite(n)) return n <= 0 ? undefined : clamp(n, ARP_PHASE_MIN, ARP_PHASE_MAX);
  }
  const b = Number(base);
  return Number.isFinite(b) && b > 0 ? clamp(b, ARP_PHASE_MIN, ARP_PHASE_MAX) : undefined;
}

/**
 * v0.0.228 — the arp's ADDITIVE PROCESS, the second process of TODO
 * "Minimalism needs a PROCESS mechanism": additive structure.
 * The arp's figure is a fixed cell; the arp plays only its first notes, and
 * after `every` complete repetitions of that cell it adds the next note —
 * 1-2, 1-2-3, 1-2-3-4, … — until the whole figure sounds. `mode` says what
 * happens then: 'grow' holds the full figure for its `every` repetitions and
 * starts again from two notes; 'grow-shrink' takes the notes away again one
 * at a time (…, 1-2-3-4-5, 1-2-3-4, 1-2-3, 1-2, 1-2-3, …).
 *
 * `arp.additive = { every, mode }`, `every` a whole number of repetitions
 * 1..ARP_ADDITIVE_MAX. SPARSE like `phase`: absent unless set, and 0, null or
 * every < 1 removes it, so the default arp and every stored piece keep their
 * params and their audio to the byte. A bare number is shorthand for
 * `{ every }`. A partial that names only one field keeps the other; a
 * non-number `every` or unknown `mode` keeps what was there. No rng draw
 * anywhere in it (see planArpAdditive).
 */
export const ARP_ADDITIVE_MAX = 16;
export const ARP_ADDITIVE_MODES = ['grow', 'grow-shrink'];
function sanitiseArpAdditive(value, base) {
  if (value === null || value === 0) return undefined;
  const b = base && typeof base === 'object' ? base : null;
  const bEvery = b ? Number(b.every) : NaN;
  const baseOut = Number.isFinite(bEvery) && Math.round(bEvery) >= 1
    ? { every: clamp(Math.round(bEvery), 1, ARP_ADDITIVE_MAX), mode: oneOf(b.mode, ARP_ADDITIVE_MODES, 'grow') }
    : undefined;
  if (value === undefined) return baseOut;
  const v = typeof value === 'number' ? { every: value }
    : value && typeof value === 'object' ? value : null;
  if (!v) return baseOut;
  let every = baseOut ? baseOut.every : undefined;
  if ('every' in v) {
    if (v.every === null) return undefined;
    const n = Number(v.every);
    if (Number.isFinite(n)) {
      if (Math.round(n) < 1) return undefined;
      every = clamp(Math.round(n), 1, ARP_ADDITIVE_MAX);
    }
  }
  if (every === undefined) return undefined;
  return { every, mode: oneOf(v.mode, ARP_ADDITIVE_MODES, baseOut ? baseOut.mode : 'grow') };
}

function sanitiseArp(value, base) {
  const from = base && typeof base === 'object' ? base : DEFAULT_PARAMS.arp;
  const v = value && typeof value === 'object' ? value : null;
  const at = (key) => (v && key in v ? v[key] : undefined);
  const arp = {
    mode: oneOf(at('mode'), ARP_MODES, oneOf(from.mode, ARP_MODES, 'auto')),
    pattern: oneOf(at('pattern'), ARP_PATTERNS, oneOf(from.pattern, ARP_PATTERNS, 'up')),
    rate: oneOf(at('rate'), Object.keys(ARP_RATES), oneOf(from.rate, Object.keys(ARP_RATES), '1/8')),
    octaves: Math.round(numberIn(at('octaves'), [1, 3], numberIn(from.octaves, [1, 3], 2))),
    gate: sanitiseRangeValue(at('gate'), 0.1, 1) ?? sanitiseRangeValue(from.gate, 0.1, 1) ?? 0.6,
    steps: sanitiseSteps(at('steps'), from.steps),
  };
  // v0.0.217: after `steps`, so an arp without a phase serialises exactly as
  // it did before the key existed.
  const phase = sanitiseArpPhase(at('phase'), from.phase);
  if (phase !== undefined) arp.phase = phase;
  // v0.0.228: after `phase`, for the same reason.
  const additive = sanitiseArpAdditive(at('additive'), from.additive);
  if (additive !== undefined) arp.additive = additive;
  return arp;
}

/**
 * One sequencer step. A bare boolean is the legacy `arp.steps` mask entry and
 * expands to a full-probability step in the default velocity band. vmin/vmax
 * swap rather than reject when they arrive reversed, matching RangeValue.
 */
function sanitiseStep(value, base) {
  const from = base && typeof base === 'object' && !Array.isArray(base) ? base : DEFAULT_STEP;
  const v = typeof value === 'boolean' ? { on: value }
    : value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  const at = (key) => (v && key in v ? v[key] : undefined);
  let vmin = numberIn(at('vmin'), [0, 1], numberIn(from.vmin, [0, 1], DEFAULT_STEP.vmin));
  let vmax = numberIn(at('vmax'), [0, 1], numberIn(from.vmax, [0, 1], DEFAULT_STEP.vmax));
  if (vmin > vmax) [vmin, vmax] = [vmax, vmin];
  const step = {
    on: v && 'on' in v ? Boolean(v.on) : Boolean(from.on),
    // prob is rangeable (v7): a range means the effective probability drifts.
    prob: sanitiseRangeValue(at('prob'), 0, 1)
      ?? sanitiseRangeValue(from.prob, 0, 1)
      ?? DEFAULT_STEP.prob,
    vmin,
    vmax,
  };
  // v14 tie/group are OPTIONAL fields: a step that never carried one does not
  // grow one, so the shipped grid stays exactly the four fields v6 defined.
  const tie = at('tie') !== undefined ? Boolean(at('tie')) : from.tie === true ? true : undefined;
  if (tie) step.tie = true;
  // v21 gate is optional the same way: a step that never carried one is still
  // the four fields v6 defined, and sending `null` (or rubbish) clears one
  // back to the gap-derived length rather than guessing at a number.
  const gate = at('gate') !== undefined
    ? patchNumber(at('gate'), STEP_GATE_RANGE[0], STEP_GATE_RANGE[1])
    : patchNumber(from.gate, STEP_GATE_RANGE[0], STEP_GATE_RANGE[1]);
  if (gate !== undefined) step.gate = gate;
  const group = at('group') !== undefined ? groupId(at('group')) : groupId(from.group);
  if (group !== null) step.group = group;
  // v0.0.109: an optional PITCH. A step that names one plays exactly that
  // MIDI note — no chord re-pitch, no register fold, no cadence rewrite; a
  // step without one keeps today's harmonic logic entirely. Same merge law
  // as tie/group/gate: absent inherits the stored step, null clears.
  const midi = at('midi') !== undefined ? stepMidi(at('midi')) : stepMidi(from.midi);
  if (midi !== null) step.midi = midi;
  return step;
}

/** A step's pinned pitch: an integer MIDI note 0–127, or null for "unpinned". */
function stepMidi(value) {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') return null;
  const num = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(num) && num >= 0 && num <= 127 ? Math.round(num) : null;
}

/** A probability group's id: a non-negative integer, or null for "ungrouped". */
function groupId(value) {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') return null;
  const num = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(num) && num >= 0 ? Math.round(num) : null;
}

/**
 * Exactly as many steps as the track's RESOLUTION stores; short input keeps the
 * base beyond it. At the default sixteenth this is the twenty slots every
 * previous version had, byte for byte — a lane only grows when a user asks for
 * a finer resolution, so no share link or preset pays for a feature it does
 * not use.
 */
/** A stored lane somebody wrote: at least one of its steps is switched off. */
function laneWritten(lane) {
  if (!Array.isArray(lane)) return false;
  return lane.some((step) => step === false
    || (step && typeof step === 'object' && 'on' in step && !step.on));
}

function sanitiseStepLane(value, base, stepBeats = SEQUENCER_STEP_BEATS) {
  const source = Array.isArray(value) ? value : null;
  const from = Array.isArray(base) ? base : null;
  const slots = laneSlotsFor(stepBeats);
  // A slot past every lane anyone WROTE is one nobody wrote: it pads SILENT.
  // ÷2 on a written grid used to switch every new slot on (DEFAULT_STEP is the
  // all-on default), so a sparse line gained a note in every new slot. A lane
  // that is still the untouched all-on default — nothing in it switched off —
  // is not a written one, and keeps growing all-on: a track nobody has written
  // gates nothing out at any rung.
  const pad = laneWritten(source) || laneWritten(from) ? SILENT_STEP : DEFAULT_STEP;
  const lane = new Array(slots);
  for (let i = 0; i < slots; i++) {
    lane[i] = sanitiseStep(
      source && i < source.length ? source[i] : undefined,
      from && i < from.length ? from[i]
        : source && i < source.length ? DEFAULT_STEP : pad,
    );
  }
  return lane;
}

/**
 * open question 58: one lane moved to another step size, each step kept at its
 * PLACE IN TIME. A step goes to the slot nearest where it sounded (half-way
 * goes to the earlier one); steps that land together merge, and the one that
 * was nearest to that slot speaks for them. A tied run keeps its length, cut
 * short before the next step that sounds. A step inside the bar stays inside
 * it; the stored tail past the bar (a longer metre's steps) keeps to the tail.
 *
 * `keepOpen`: a lane nobody wrote, the all-on default an Auto pattern carries,
 * stays all-on, because it is a gate that lets everything through, not a line.
 *
 * Pure. The STORED grid moves only when a PERSON changes the step size: a params
 * object that arrives with a `stepBeats` (a link, a preset, a stored setup) was
 * written on that grid and is never moved. Every optional field is spelled out,
 * null when absent, because the step merge law reads an absent one as "keep".
 * `arp.origins`, an array, is filled with the step each slot came from.
 */
function regridLane(lane, fromBeats, toBeats, timeSignature, keepOpen, arp = null) {
  const slots = arp ? arp.slots : laneSlotsFor(toBeats);
  const blank = () => ({ ...SILENT_STEP, tie: null, gate: null, group: null, midi: null });
  if (!Array.isArray(lane)) return Array.from({ length: slots }, blank);
  if (keepOpen && !laneWritten(lane)) return Array.from({ length: slots }, () => ({ ...blank(), on: true }));
  const steps = lane.map((step) => sanitiseStep(step, SILENT_STEP));
  const fromBar = arp ? arp.fromBar : stepsPerBarAt(timeSignature, fromBeats);
  const toBar = arp ? arp.toBar : stepsPerBarAt(timeSignature, toBeats);
  const nearest = (at) => Math.ceil(at - 0.5 - 1e-6);
  const won = new Map();
  for (let i = 0; i < steps.length; i++) {
    const inBar = i < fromBar;
    const region = inBar ? fromBar : steps.length;
    let span = 1;
    if (steps[i].on) while (i + span < region && steps[i + span - 1].tie === true) span += 1;
    const at = (i * fromBeats) / toBeats;
    const slot = inBar ? Math.min(nearest(at), toBar - 1) : Math.max(nearest(at), toBar);
    if (slot < slots) {
      const distance = Math.abs(at - slot);
      const held = won.get(slot);
      const better = !held || (steps[i].on !== held.step.on ? steps[i].on : distance < held.distance - 1e-6);
      if (better) {
        const end = Math.min(nearest(((i + span) * fromBeats) / toBeats), inBar ? toBar : slots);
        won.set(slot, { from: i, step: steps[i], distance, span: span > 1 ? Math.max(1, end - slot) : 1 });
      }
    }
    i += span - 1;
  }
  const out = Array.from({ length: slots }, blank);
  const order = [...won.keys()].sort((a, b) => a - b);
  for (const [slot, { step, from }] of won) {
    out[slot] = { ...blank(), ...step, tie: null };
    if (arp && arp.origins) arp.origins[slot] = from;
  }
  // Ties last: a silent step inside a run must not wipe the run's.
  order.forEach((slot) => {
    const { step, span } = won.get(slot);
    if (!step.on) return;
    const next = order.find((other) => other > slot && won.get(other).step.on) ?? slots;
    for (let i = slot; i < Math.min(slot + span, next) - 1; i++) out[i].tie = true;
  });
  return out;
}

/** A track's whole sequencer list moved to another step size (regridLane). */
export function regridSequencers(sequencers, fromBeats, toBeats, timeSignature = '4/4', arp = null) {
  return (Array.isArray(sequencers) ? sequencers : []).map((sequencer) => {
    const move = (lane) => regridLane(lane, fromBeats, toBeats, timeSignature, sequencer.mode !== 'manual', arp);
    const steps = sequencer.steps;
    return {
      ...sequencer,
      steps: steps && typeof steps === 'object' && !Array.isArray(steps)
        ? Object.fromEntries(Object.entries(steps).map(([id, lane]) => [id, move(lane)]))
        : move(steps),
    };
  });
}

/**
 * The arp's grid moved to another Rate by the same law: its steps are counted
 * in the rate, not in `stepBeats`, its bar rounds up (arpLaneLength), and its
 * lane always stores the same number of slots. The page calls it when a person
 * changes the Rate, which rewrites the grid; the engine calls it when Auto
 * plays another Rate than the grid is written in, for the bar it plans, and the
 * grid itself stays as written.
 */
export function regridArpSequencers(sequencers, fromRate, toRate, timeSignature = '4/4', origins = null) {
  return regridSequencers(sequencers, ARP_RATES[fromRate] ?? 0.5, ARP_RATES[toRate] ?? 0.5, timeSignature, {
    slots: SEQUENCER_STEP_COUNT,
    fromBar: arpLaneLength(timeSignature, fromRate),
    toBar: arpLaneLength(timeSignature, toRate),
    origins,
  });
}

/** A track's slot length: one of the ×2/÷2 ladder, defaulting to the sixteenth. */
function stepBeatsOf(value, base) {
  const asked = typeof value === 'number' ? value : Number(value);
  if (legalResolution(asked)) return asked;
  const stored = typeof base === 'number' ? base : Number(base);
  if (legalResolution(stored)) return stored;
  return SEQUENCER_STEP_BEATS;
}

/**
 * One sequencer. `percussive` — not the track's NAME — decides between a kit's
 * lane-map grid and a single lane, so a user percussive track gets the kit
 * shape its own lanes need rather than the melodic one the id 'percussion'
 * used to be the only key to.
 */
function sanitiseSequencer(percussive, value, base, laneIds = PERCUSSION_LANES, stepBeats = SEQUENCER_STEP_BEATS) {
  const from = base && typeof base === 'object' ? base : null;
  const v = value && typeof value === 'object' ? value : null;
  const at = (key) => (v && key in v ? v[key] : undefined);
  const mode = oneOf(at('mode'), SEQUENCER_MODES,
    oneOf(from && from.mode, SEQUENCER_MODES, 'auto'));
  const weights = sanitiseWeights(at('weights'), from ? from.weights : undefined);
  // v0.0.194: `hand` marks a sequencer a PERSON wrote — the page's typed
  // writers and a grid tapped on a silent track set it; a compiled genre never
  // does. Emitted only when true, so every stored piece reads back byte-equal.
  // A SENT sequencer must say `hand` itself: a genre compile, a preset, a
  // share link and Blank slate all send theirs without it, and none of them
  // may inherit a person's flag from the slot they replace.
  const hand = v ? at('hand') === true : Boolean(from && from.hand === true);
  const handKey = hand ? { hand: true } : {};
  if (!percussive) {
    return { mode, weights, steps: sanitiseStepLane(at('steps'), from ? from.steps : undefined, stepBeats), ...handKey };
  }
  const rawLanes = at('steps');
  const baseLanes = from && from.steps && typeof from.steps === 'object' ? from.steps : null;
  // v21: the grid's keys ARE the kit's lane ids, so an added lane arrives with
  // a full grid of its own and a removed one takes its grid with it. The
  // built-in ids never move, which is what keeps every legacy {low,mid,high}
  // grid readable forever.
  const steps = {};
  for (const lane of laneIds) {
    steps[lane] = sanitiseStepLane(
      rawLanes && typeof rawLanes === 'object' ? rawLanes[lane] : undefined,
      baseLanes ? baseLanes[lane] : undefined,
      stepBeats,
    );
  }
  return { mode, weights, steps, ...handKey };
}

/** A lane id: a non-empty trimmed string, capped so a UI cannot mint an essay. */
function laneId(value) {
  if (typeof value !== 'string') return null;
  return value.trim().slice(0, 32) || null;
}

/**
 * v21 dynamic percussion lanes. The kit is a LIST — the three built-ins plus
 * up to five user lanes — each naming the voice kind it sounds through, so a
 * lane called 'clap' can be struck by the same high voice the built-in 'high'
 * uses without any voice needing to know it exists.
 *
 * The built-ins are undeletable: a list that omits one gets it back with its
 * stored label, because every legacy grid and every stored perKind patch is
 * keyed to them. A built-in's label and position are editable; its kind is
 * not — the lane called 'low' IS the low voice, by definition.
 */
function sanitisePercussionLanes(value, base) {
  const stored = Array.isArray(base) && base.length ? base : defaultPercussionLanes();
  const source = Array.isArray(value) ? value : stored;
  const fallback = new Map(stored.map((lane) => [lane.id, lane]));
  const seen = new Map();
  for (const raw of source) {
    if (!raw || typeof raw !== 'object') continue;
    const id = laneId(raw.id);
    if (!id || seen.has(id)) continue;
    const from = fallback.get(id);
    const builtin = PERCUSSION_LANES.includes(id);
    const label = typeof raw.label === 'string' && raw.label.trim()
      ? raw.label.trim().slice(0, 32)
      : from ? from.label : PERCUSSION_LANE_LABELS[id] ?? id;
    seen.set(id, {
      id,
      label,
      kind: builtin ? id : oneOf(raw.kind, PERCUSSION_KINDS, from ? from.kind : 'mid'),
      order: Math.round(numberIn(raw.order, [0, MAX_PERCUSSION_LANES - 1], seen.size)),
    });
  }
  // A built-in the caller left out comes back BEHIND everything they did list,
  // so a deliberate reorder of the lanes they care about survives intact.
  let next = seen.size ? Math.max(...[...seen.values()].map((lane) => lane.order)) + 1 : 0;
  for (const id of PERCUSSION_LANES) {
    if (seen.has(id)) continue;
    const from = fallback.get(id);
    seen.set(id, {
      ...(from ?? { id, label: PERCUSSION_LANE_LABELS[id], kind: id }),
      order: next,
    });
    next += 1;
  }
  const lanes = [];
  let user = 0;
  for (const lane of [...seen.values()].sort((a, b) => a.order - b.order)) {
    // The cap counts the built-ins, which never lose their place: only user
    // lanes past the eighth are dropped.
    if (!PERCUSSION_LANES.includes(lane.id)) {
      if (PERCUSSION_LANES.length + user >= MAX_PERCUSSION_LANES) continue;
      user += 1;
    }
    lanes.push(lane);
  }
  return lanes.map((lane, order) => ({ ...lane, order }));
}

/**
 * One sequencer's transition weights: how likely each sequencer in the track's
 * list is to play next when this one reaches the end of its loop. Non-negative
 * numbers only; an all-zero or unusable set means "stay on this one", which is
 * the single-sequencer behaviour every earlier version had.
 */
function sanitiseWeights(value, base) {
  const source = Array.isArray(value) ? value : Array.isArray(base) ? base : [1];
  const weights = source.map((weight) => numberIn(weight, [0, 100], 0));
  return weights.length ? weights : [1];
}

/**
 * The track's sequencer LIST (v14). `sequencers` is authoritative; the singular
 * `sequencer` is accepted as input for slot 0 and emitted as an alias of it, so
 * a v6 caller that only knows about one sequencer keeps working unchanged.
 * Every sequencer's weight vector is padded/truncated to the list length, which
 * is what keeps the Markov pick total over the sequencers that exist.
 */
function sanitiseSequencerList(percussive, partial, base, laneIds = PERCUSSION_LANES, stepBeats = SEQUENCER_STEP_BEATS) {
  const baseList = Array.isArray(base) ? base : [];
  const sent = partial && Array.isArray(partial.sequencers) ? partial.sequencers : null;
  const list = [];
  if (sent) {
    for (let i = 0; i < sent.length && i < MAX_SEQUENCERS; i++) {
      list.push(sanitiseSequencer(percussive, sent[i], baseList[i], laneIds, stepBeats));
    }
  } else {
    for (const stored of baseList.slice(0, MAX_SEQUENCERS)) {
      list.push(sanitiseSequencer(percussive, undefined, stored, laneIds, stepBeats));
    }
  }
  if (!list.length) list.push(sanitiseSequencer(percussive, undefined, baseList[0], laneIds, stepBeats));
  // The singular field writes into slot 0 unless the caller sent the whole list.
  const single = partial && 'sequencer' in partial ? partial.sequencer : undefined;
  if (!sent && single !== undefined) {
    list[0] = sanitiseSequencer(percussive, single, baseList[0], laneIds, stepBeats);
  }
  for (const sequencer of list) {
    // A sequencer the caller added without weights is reachable: an unmentioned
    // slot weighs 1, so "add a copy" is audible without a second edit.
    sequencer.weights = Array.from({ length: list.length },
      (unused, i) => (i < sequencer.weights.length ? sequencer.weights[i] : 1));
  }
  return list;
}

/** More than this many alternates per track is a UI accident, not a sequence. */
const MAX_SEQUENCERS = 8;

const DISSOLVED_FIELDS = Object.freeze(['pan', 'timing', 'dynamics', 'octaveWander', 'voiceWander']);

/**
 * v0.0.275 (D8): the dissolved Randomise row — Pan and Timing as spreads,
 * Dynamics, Octave wander and the voice wander as amounts, and `macroPatch`,
 * the dials the track's Randomness macro is patched to (the old `null`).
 *
 * Precedence, newest first: a field the partial sends; the partial's legacy
 * `vary` block (THE SHIM — it lives forever, because share links carrying
 * vary.* never expire); the base's fields, or the base's own legacy vary
 * when the base predates this build; the defaults. A field sent without a
 * `macroPatch` beside it unpatches that dial — the old "an explicit number
 * overrides the macro" — and a sent `macroPatch` is the whole list.
 * `passingNotes` is sparse: present only while above 0 (or spanned).
 */
function sanitiseDissolved(partial, baseTrack, name, shape) {
  const defaults = defaultDissolved(name);
  const fields = {};
  const legacyBase = Boolean(baseTrack && !Array.isArray(baseTrack.macroPatch) && baseTrack.vary);
  for (const field of DISSOLVED_FIELDS) {
    const [lo, hi] = DIAL_DOMAIN[field];
    const stored = legacyBase ? undefined : sanitiseRangeValue(baseTrack ? baseTrack[field] : undefined, lo, hi);
    fields[field] = stored !== undefined ? stored : defaults[field];
  }
  let macro = legacyBase ? defaults.macroPatch
    : cleanMacroPatch(baseTrack && baseTrack.macroPatch) ?? defaults.macroPatch;
  if (legacyBase) macro = foldLegacyVary(baseTrack.vary, fields, macro);
  // The partial over that base, by the law the page's loaders share
  // (spread-dials.js foldPartialDissolved): a sent field, then its vary.
  macro = foldPartialDissolved(partial, fields, macro, (field) => {
    const [lo, hi] = DIAL_DOMAIN[field];
    return sanitiseRangeValue(partial ? partial[field] : undefined, lo, hi);
  });
  const out = { ...fields, macroPatch: macro };
  // 2026-10-30 (bug hunt): Passing notes is kept only where it is drawn —
  // melody, texture and a melodic user line call dissonanceDraw, and only
  // they show its dial (spreadDialsFor). On pad, bass and arp it was stored,
  // carried in links and raised their schema stamp while nothing played it.
  if (spreadDialsFor(name, shape.percussive ? 'percussive' : shape.tuned ? 'melodic' : null).includes('passingNotes')) {
    const [lo, hi] = DIAL_DOMAIN.passingNotes;
    const sent = partial && 'passingNotes' in partial
      ? (partial.passingNotes === null ? 0 : sanitiseRangeValue(partial.passingNotes, lo, hi))
      : undefined;
    const value = sent !== undefined ? sent
      : sanitiseRangeValue(baseTrack ? baseTrack.passingNotes : undefined, lo, hi);
    if (value !== undefined && (typeof value === 'object' || value > 0)) out.passingNotes = value;
  }
  return out;
}

/**
 * The per-track section, built over `order` — the built-ins plus whichever user
 * tracks survived `sanitiseUserTracks`. A key that is in neither is DROPPED
 * SILENTLY, exactly as it always has been: this loop never reads a key off the
 * input that the id set does not name.
 */
/**
 * v0.0.162 (his 128: a — weighted by section): several voices on one track,
 * each with a weight; each new SECTION draws the sounding voice from them.
 * `{ voiceId: weight }`, positive finite weights on plausible ids; null
 * clears the blend; anything else is dropped. Ids the library does not know
 * are kept out at draw time (voiceFor's own fallback law), not here — the
 * sanitiser has no voice bank to ask.
 */
/**
 * v0.0.195: the voice RULE — the first instance of the one logic every rule
 * will follow (owner ruling 2026-09-25): NOW is `tracks[t].voice`, the pick;
 * CHANCE is how likely a redraw is at each `when` (bar, section or piece) —
 * 0 holds the pick for good, null follows the track's Randomness at the old
 * wander factor; POOL is the ordered, weighted list a redraw may pick from,
 * `by weight`, `in turn`, or `other`: by weight, never the one playing (as the
 * wander draws). Sparse: present only when set. A track with no
 * rule keeps the pre-v0.0.195 wander and blend to the byte.
 */
const VOICE_RULE_WHEN = Object.freeze(['bar', 'section', 'piece']);
const VOICE_RULE_ORDER = Object.freeze(['weight', 'turn', 'other']);
const VOICE_RULE_POOL_CAP = 32;
function sanitiseVoiceRule(value, base) {
  if (value === null) return null;
  const from = base && typeof base === 'object' && !Array.isArray(base) ? base : null;
  const v = value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  if (!v && !from) return null;
  const at = (key) => (v && key in v ? v[key] : from ? from[key] : undefined);
  const chanceRaw = at('chance');
  const chance = chanceRaw === null || chanceRaw === undefined
    ? null
    : Number.isFinite(Number(chanceRaw)) ? clamp(Number(chanceRaw), 0, 1) : null;
  const when = oneOf(at('when'), VOICE_RULE_WHEN, 'bar');
  const order = oneOf(at('order'), VOICE_RULE_ORDER, 'weight');
  const poolRaw = at('pool');
  const pool = [];
  const seen = new Set();
  if (Array.isArray(poolRaw)) {
    for (const entry of poolRaw) {
      const id = entry && typeof entry === 'object' ? entry.id : entry;
      if (typeof id !== 'string' || !MANIFEST_VOICE_ID.test(id) || seen.has(id)) continue;
      const w = entry && typeof entry === 'object' ? Number(entry.weight) : 1;
      pool.push({ id, weight: Number.isFinite(w) && w > 0 ? clamp(w, 0.01, 100) : 1 });
      seen.add(id);
      if (pool.length >= VOICE_RULE_POOL_CAP) break;
    }
  }
  return { chance, when, pool, order };
}

/**
 * v0.0.203: the bass GROOVE rule — the same Now / Chance / Pool logic as the
 * voice rule, over the four choices buildBassGroove used to make in secret:
 * the FEEL (the gate table), the ARTICULATION (the length cycle over the
 * pulse spine), the ANCHOR (lock to the kit's low lane, or keep the bass's
 * own stride) and the syncopation CELLS hung off the pulses.
 *
 *   now     { feel, articulation, anchor, cells } — what plays. Applied at the
 *           first statement of the piece and after every edit that sends it;
 *           a field left out is drawn as before.
 *   chance  null: the engine's own law, whole (every restatement of the
 *           groove — a new section, a moved energy band — draws afresh from
 *           its density-shaped lists; When and Pool are not consulted). 0:
 *           hold the choice for good. Above 0: at each When, the odds of a
 *           redraw from the Pool; between moments the choice is held, even
 *           across restatements.
 *   when    'bar' | 'section' | 'piece' (default section — a groove is a
 *           section's idea).
 *   pool    ordered, weighted grooves a redraw may pick from; empty holds.
 *   order   'weight' | 'turn'.
 *
 * Sparse and bass-only: absent, the engine draws exactly the stream it
 * always drew. The name lists are literals here (not BASS_FEEL_NAMES and
 * friends, which are declared further down the module) so a sanitise at
 * module load can never meet them in their temporal dead zone.
 */
const GROOVE_RULE_FEELS = Object.freeze(['staccato', 'held', 'mixed']);
const GROOVE_RULE_ARTICULATIONS = Object.freeze(['even', 'longShort', 'shortLong', 'holdOne']);
const GROOVE_RULE_ANCHORS = Object.freeze(['kick', 'own']);
const GROOVE_RULE_CELLS = Object.freeze(['and', 'push', 'pickup', 'straddle']);
const GROOVE_RULE_CELL_CAP = 2; // buildBassGroove hangs at most two
const GROOVE_RULE_POOL_CAP = 16;
const GROOVE_RULE_WHEN = VOICE_RULE_WHEN;
const GROOVE_RULE_ORDER = VOICE_RULE_ORDER;

/** One groove choice, cleaned: only the fields it names, null when it names none. */
function sanitiseGrooveChoice(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const out = {};
  if (GROOVE_RULE_FEELS.includes(value.feel)) out.feel = value.feel;
  if (GROOVE_RULE_ARTICULATIONS.includes(value.articulation)) out.articulation = value.articulation;
  if (GROOVE_RULE_ANCHORS.includes(value.anchor)) out.anchor = value.anchor;
  if (Array.isArray(value.cells)) {
    out.cells = value.cells.filter((cell) => GROOVE_RULE_CELLS.includes(cell)).slice(0, GROOVE_RULE_CELL_CAP);
  }
  return Object.keys(out).length ? out : null;
}

const copyGrooveChoice = (choice) => (choice
  ? { ...choice, ...(Array.isArray(choice.cells) ? { cells: choice.cells.slice() } : {}) }
  : null);

function copyGrooveRule(rule) {
  if (!rule) return rule;
  const out = {};
  if (rule.now) out.now = copyGrooveChoice(rule.now);
  out.chance = rule.chance;
  out.when = rule.when;
  out.pool = rule.pool.map((entry) => ({ ...copyGrooveChoice(entry), weight: entry.weight }));
  out.order = rule.order;
  return out;
}

function sanitiseGrooveRule(value, base) {
  if (value === null) return null;
  const from = base && typeof base === 'object' && !Array.isArray(base) ? base : null;
  const v = value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  if (!v && !from) return null;
  const at = (key) => (v && key in v ? v[key] : from ? from[key] : undefined);
  const chanceRaw = at('chance');
  const chance = chanceRaw === null || chanceRaw === undefined
    ? null
    : Number.isFinite(Number(chanceRaw)) ? clamp(Number(chanceRaw), 0, 1) : null;
  const now = at('now') === null ? null : sanitiseGrooveChoice(at('now'));
  const pool = [];
  const poolRaw = at('pool');
  if (Array.isArray(poolRaw)) {
    for (const entry of poolRaw) {
      const choice = sanitiseGrooveChoice(entry);
      if (!choice) continue;
      const w = Number(entry.weight);
      pool.push({ ...choice, weight: Number.isFinite(w) && w > 0 ? clamp(w, 0.01, 100) : 1 });
      if (pool.length >= GROOVE_RULE_POOL_CAP) break;
    }
  }
  const rule = {};
  if (now) rule.now = now;
  rule.chance = chance;
  rule.when = oneOf(at('when'), GROOVE_RULE_WHEN, 'section');
  rule.pool = pool;
  rule.order = oneOf(at('order'), GROOVE_RULE_ORDER, 'weight');
  return rule;
}

/**
 * The kit's TAB rules — "Kit variant schedule and fills as rules"
 * (TODO.md, Reconstructible Ambi4). The same Now / Chance / Pool logic as the
 * voice rule, over the step grid's tabs (a percussive track's `sequencers`):
 *
 *   variantRule  which tab plays. CHANCE is how likely a redraw is at each
 *                `when` (bar, the first bar of each section, or once — the
 *                first bar the kit sounds); 0 holds the tab playing for good;
 *                NULL follows the tabs' own Shuffle weights / In order chain,
 *                byte for byte the law every build before this had. POOL is
 *                the ordered, weighted tabs a redraw may land on, by weight
 *                (the whole pool, the playing tab included) or in turn; an
 *                empty pool holds.
 *   fillRule     a one-bar visit that always hands back. CHANCE (never null:
 *                0 is "no fills") is how likely a fill is at each `when` (any
 *                bar, the LAST bar of each section, or once — the last bar of
 *                the first section); POOL is the tabs a fill is drawn from.
 *                A tab in the fill pool plays only as a fill: every variant
 *                draw, ruled or by the tabs' weights, steps over it.
 *
 * Pool entries are `{ tab, weight }`, tab a 0-based index into the list. Both
 * rules are sparse, merge field by field, and null clears; a tab the list no
 * longer has is pruned here, so getParams never names a tab that is not there.
 */
const TAB_RULE_KEYS = Object.freeze(['variantRule', 'fillRule']);
function sanitiseTabRule(value, base, tabs, nullableChance) {
  if (value === null) return null;
  const from = base && typeof base === 'object' && !Array.isArray(base) ? base : null;
  const v = value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  if (!v && !from) return null;
  const at = (key) => (v && key in v ? v[key] : from ? from[key] : undefined);
  const chanceRaw = at('chance');
  const chanceNum = chanceRaw === null || chanceRaw === undefined || chanceRaw === '' ? NaN : Number(chanceRaw);
  const chance = Number.isFinite(chanceNum) ? clamp(chanceNum, 0, 1) : nullableChance ? null : 0;
  const when = oneOf(at('when'), VOICE_RULE_WHEN, 'bar');
  const order = oneOf(at('order'), VOICE_RULE_ORDER, 'weight');
  const poolRaw = at('pool');
  const pool = [];
  const seen = new Set();
  if (Array.isArray(poolRaw)) {
    for (const entry of poolRaw) {
      const raw = entry && typeof entry === 'object' ? entry.tab : entry;
      const tab = typeof raw === 'number' ? raw : Number.NaN;
      if (!Number.isInteger(tab) || tab < 0 || tab >= tabs || seen.has(tab)) continue;
      const w = entry && typeof entry === 'object' ? Number(entry.weight) : 1;
      pool.push({ tab, weight: Number.isFinite(w) && w > 0 ? clamp(w, 0.01, 100) : 1 });
      seen.add(tab);
    }
  }
  return { chance, when, pool, order };
}

/**
 * The melody's motif as a rule (Reconstructible Ambi4, "Melody motif and
 * development as rules") — the same one logic as the voice rule:
 *
 *   NOW     `tracks.melody.motif = { steps, beats, lengths, shape }` — the cell
 *           the piece OPENS on: scale steps relative to the chord root (its
 *           shape and its leap), onsets in beats and note lengths (its
 *           rhythm). Sparse: unset, the opening cell is buildMotif's draw,
 *           exactly as before. A Chance-0 rule holds it for the whole piece.
 *   CHANCE  `tracks.melody.motifRule.chance` — how likely a NEW cell is drawn
 *           at each `when` (phrase, section or piece). null follows the old
 *           law (a new section draws a new or recalled cell, and a hook recall
 *           brings its paired cell back); 0 holds the cell for good.
 *   POOL    `motifRule.pool` — the developments a bar of the phrase may make
 *           of the cell (developMotif's ops), ordered and weighted, drawn
 *           `by weight` or `in turn`. null is the engine's own mix (Repetition
 *           and Complexity decide); an empty pool states the cell plain.
 *
 * A cell's `when` has no `bar`: a motif changes only at a phrase boundary —
 * mid-phrase it would break the idea it is in the middle of stating.
 *
 * The typed melody is the special case of the same fields: a cell written by
 * hand (Now) at Chance 0 with an empty pool is that line, stated verbatim over
 * whatever chord is under it, for the whole piece.
 */
export const MOTIF_SHAPES = Object.freeze(['rise', 'fall', 'arch', 'dip', 'own']);
export const MOTIF_RULE_WHEN = Object.freeze(['phrase', 'section', 'piece']);
/** The melody's own numbers, each with its most; absent for 0. `restBars`: how
 * many bars at the end of every four it leaves free. `listens`: how often a
 * note of it takes notice of the bass (listening.js). `fromBass`: how often a
 * new cell is made from the bass's figure. `leansIn`: in a phrase form, how
 * often a note is led into by the one beside it. */
export const MELODY_FEEL = Object.freeze({ restBars: 3, listens: 1, fromBass: 1, leansIn: 1 });
/** The pad's: `strum`, the milliseconds between one note of a chord and the next. */
export const PAD_FEEL = Object.freeze({ strum: 120 });
export const STABS_MAX = 4;
/**
 * The pad's chord rhythm: one to four bars of steps ("x-----x---------", a
 * sixteenth each), played in turn, striking the chord short on each x. Null
 * when no bar has a strike in it.
 */
export function cleanStabs(value) {
  if (!Array.isArray(value)) return null;
  const bars = value.filter((bar) => typeof bar === 'string' && bar.trim())
    .slice(0, STABS_MAX).map((bar) => bar.trim().slice(0, 20).replace(/[^xX]/g, '-').toLowerCase());
  return bars.some((bar) => bar.includes('x')) ? bars : null;
}
const MOTIF_RULE_ORDER = Object.freeze(['weight', 'turn']);
const MOTIF_RULE_OPS = Object.freeze(['repeat', 'transpose', 'displace', 'invert', 'retrograde']);
const MOTIF_NOTE_CAP = 16;
const MOTIF_STEP_RANGE = Object.freeze([-14, 21]);
const MOTIF_BEAT_LIMIT = 16;
const MOTIF_LENGTH_RANGE = Object.freeze([0.125, 8]);

/**
 * One cell, sanitised: notes paired by index (steps[i] at beats[i] for
 * lengths[i]), sorted by onset, duplicates dropped, at most MOTIF_NOTE_CAP.
 * A missing length is the gap to the next onset (1 beat for the last). Null
 * when nothing playable survives. The KEY decides like voiceRule: present
 * (even null) replaces, absent inherits `base`.
 */
function sanitiseMotif(value, base) {
  const raw = value === undefined ? base : value;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const steps = Array.isArray(raw.steps) ? raw.steps : [];
  const beats = Array.isArray(raw.beats) ? raw.beats : [];
  const lengths = Array.isArray(raw.lengths) ? raw.lengths : [];
  const notes = [];
  for (let i = 0; i < Math.min(steps.length, beats.length); i++) {
    const step = Number(steps[i]);
    const beat = Number(beats[i]);
    if (!Number.isFinite(step) || !Number.isFinite(beat) || beat < 0 || beat >= MOTIF_BEAT_LIMIT) continue;
    const length = Number(lengths[i]);
    notes.push({
      step: Math.round(clamp(step, MOTIF_STEP_RANGE[0], MOTIF_STEP_RANGE[1])),
      beat,
      length: Number.isFinite(length) && length > 0 ? clamp(length, MOTIF_LENGTH_RANGE[0], MOTIF_LENGTH_RANGE[1]) : null,
    });
  }
  notes.sort((a, b) => a.beat - b.beat);
  const kept = [];
  for (const note of notes) {
    if (kept.length && Math.abs(kept[kept.length - 1].beat - note.beat) < 1e-9) continue;
    kept.push(note);
    if (kept.length >= MOTIF_NOTE_CAP) break;
  }
  if (!kept.length) return null;
  return {
    steps: kept.map((note) => note.step),
    beats: kept.map((note) => note.beat),
    lengths: kept.map((note, i) => note.length ?? clamp(
      i + 1 < kept.length ? kept[i + 1].beat - note.beat : 1, MOTIF_LENGTH_RANGE[0], MOTIF_LENGTH_RANGE[1],
    )),
    shape: oneOf(raw.shape, MOTIF_SHAPES, 'own'),
  };
}

/**
 * The motif rule, sanitised: a partial merges field by field over `base`,
 * exactly as the voice rule does. `pool` is null (the engine's own mix) or an
 * ordered list of `{ id, weight }` over developMotif's ops, each op at most
 * once.
 */
function sanitiseMotifRule(value, base) {
  if (value === null) return null;
  const from = base && typeof base === 'object' && !Array.isArray(base) ? base : null;
  const v = value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  if (!v && !from) return null;
  const at = (key) => (v && key in v ? v[key] : from ? from[key] : undefined);
  const chanceRaw = at('chance');
  const chance = chanceRaw === null || chanceRaw === undefined
    ? null
    : Number.isFinite(Number(chanceRaw)) ? clamp(Number(chanceRaw), 0, 1) : null;
  const when = oneOf(at('when'), MOTIF_RULE_WHEN, 'section');
  const order = oneOf(at('order'), MOTIF_RULE_ORDER, 'weight');
  const poolRaw = at('pool');
  let pool = null;
  if (Array.isArray(poolRaw)) {
    pool = [];
    const seen = new Set();
    for (const entry of poolRaw) {
      const id = entry && typeof entry === 'object' ? entry.id : entry;
      if (!MOTIF_RULE_OPS.includes(id) || seen.has(id)) continue;
      const w = entry && typeof entry === 'object' ? Number(entry.weight) : 1;
      pool.push({ id, weight: Number.isFinite(w) && w > 0 ? clamp(w, 0.01, 100) : 1 });
      seen.add(id);
    }
  }
  return { chance, when, pool, order };
}

/**
 * v0.0.216: a track's held walks — the param halves of its walk keys
 * ('level', 'vary.volume', 'patch.keys.filter.cutoff') whose walk stands still
 * where it is. Deduplicated, capped at 64; anything else (or an empty list)
 * is no hold at all, which is the sparse answer.
 */
function sanitiseWalkHold(value) {
  if (!Array.isArray(value)) return undefined;
  const out = [];
  for (const entry of value) {
    if (typeof entry !== 'string' || !WALK_PARAM_GRAMMAR.test(entry) || out.includes(entry)) continue;
    out.push(entry);
    if (out.length >= 64) break;
  }
  return out.length ? out : undefined;
}

function sanitiseVoiceWeights(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const out = {};
  for (const [id, weight] of Object.entries(value)) {
    if (!MANIFEST_VOICE_ID.test(id)) continue;
    const w = Number(weight);
    if (Number.isFinite(w) && w > 0) out[id] = clamp(w, 0.01, 100);
  }
  return Object.keys(out).length ? out : null;
}

function sanitiseTracks(value, base, order = TRACK_ORDER, userById = null) {
  const from = base && typeof base === 'object' ? base : DEFAULT_PARAMS.tracks;
  const v = value && typeof value === 'object' ? value : null;
  const tracks = {};
  for (const name of order) {
    const shape = trackShape(name, userById);
    const baseTrack = from[name] && typeof from[name] === 'object' ? from[name] : {};
    const partial = v && v[name] && typeof v[name] === 'object' ? v[name] : null;
    const voiceCandidate = partial && typeof partial.voice === 'string' && partial.voice.trim()
      ? partial.voice.trim()
      : typeof baseTrack.voice === 'string' && baseTrack.voice.trim()
        ? baseTrack.voice.trim()
        : DEFAULT_TRACK_VOICES[shape.voiceSet];
    const track = {
      state: oneOf(partial && partial.state, TRACK_STATES,
        oneOf(baseTrack.state, TRACK_STATES, shape.state)),
      voice: voiceCandidate,
      level: sanitiseRangeValue(partial && partial.level, 0, 1)
        ?? sanitiseRangeValue(baseTrack.level, 0, 1)
        ?? DEFAULT_TRACK_LEVEL,
      // Migration: the v21 default range only ever reaches a track that has no
      // randomness of its own — an inherited number is re-clamped, not replaced.
      randomness: sanitiseRangeValue(partial && partial.randomness, 0, 1)
        ?? sanitiseRangeValue(baseTrack.randomness, 0, 1)
        ?? { ...DEFAULT_TRACK_RANDOMNESS },
      driftRate: numberIn(partial && partial.driftRate, DRIFT_RATE_RANGE,
        numberIn(baseTrack.driftRate, DRIFT_RATE_RANGE, DEFAULT_TRACK_DRIFT_RATE)),
      driftShape: oneOf(partial && partial.driftShape, DRIFT_SHAPES,
        oneOf(baseTrack.driftShape, DRIFT_SHAPES, DEFAULT_DRIFT_SHAPE)),
      driftBars: Math.round(numberIn(partial && partial.driftBars, DRIFT_BARS_RANGE,
        numberIn(baseTrack.driftBars, DRIFT_BARS_RANGE, DEFAULT_DRIFT_BARS))),
      // v0.0.74: both rangeable. `null` still means "follow the global dial",
      // which is why these keep their own nullable helper rather than joining
      // the plain sanitiseRangeValue fields — a span and an absence are
      // different answers and collapsing either into the other loses one.
      swing: nullableRange(partial, baseTrack, 'swing', TRACK_SWING_RANGE),
      density: nullableRange(partial, baseTrack, 'density', TRACK_DENSITY_RANGE),
      hold: partial && 'hold' in partial ? Boolean(partial.hold) : Boolean(baseTrack.hold),
      mono: partial && 'mono' in partial ? Boolean(partial.mono)
        : 'mono' in baseTrack ? Boolean(baseTrack.mono) : shape.mono,
      // v0.0.74: rangeable. It was a plain number only because nothing had
      // walked it yet — glide is continuous seconds of portamento, so a span
      // is a track whose notes slide further on some bars than others, which
      // is a real musical behaviour and not a switch between named positions.
      glide: sanitiseRangeValue(partial && partial.glide, 0, 1)
        ?? sanitiseRangeValue(baseTrack.glide, 0, 1)
        ?? shape.glide,
      ...sanitiseDissolved(partial, baseTrack, name, shape),
    };
    // v0.0.162: sparse — present only while a blend is set. Supplying the key
    // (even null) replaces; omitting it inherits, like every other field.
    const weights = sanitiseVoiceWeights(
      partial && 'voiceWeights' in partial ? partial.voiceWeights : baseTrack.voiceWeights
    );
    if (weights) track.voiceWeights = weights;
    // v0.0.195: sparse like the blend — the key (even null) replaces, its
    // absence inherits; a partial rule merges field by field.
    const rule = sanitiseVoiceRule(
      partial && 'voiceRule' in partial ? partial.voiceRule : undefined, baseTrack.voiceRule
    );
    if (rule) track.voiceRule = rule;
    // 2026-12-18: the texture's Continuous switch — sparse (stored only when
    // on), texture only: the generated texture is the one with a drift to
    // keep going. A sent false clears it; absence inherits.
    if (name === 'texture') {
      const continuous = partial && 'continuous' in partial
        ? partial.continuous === true : baseTrack.continuous === true;
      if (continuous) track.continuous = true;
    }
    // v0.0.203: the bass groove rule — sparse the same way, bass only.
    if (name === 'bass') {
      const groove = sanitiseGrooveRule(
        partial && 'grooveRule' in partial ? partial.grooveRule : undefined, baseTrack.grooveRule
      );
      if (groove) track.grooveRule = groove;
      // The walking bass: sparse numbers, 0 and null both off.
      for (const key of WALKING_FIELDS) {
        const amount = nullableNumber(partial, baseTrack, key, [0, 1]);
        if (amount > 0) track[key] = amount;
      }
    }
    // The melody's own scale and the bars it leaves free, the pad's chord
    // rhythm: sparse the same way, absent for none.
    if (name === 'melody') {
      for (const [key, top] of Object.entries(MELODY_FEEL)) {
        const amount = nullableNumber(partial, baseTrack, key, [0, top]);
        if (amount > 0) track[key] = top > 1 ? Math.round(amount) : amount;
        if (!track[key]) delete track[key];
      }
      const asked = scaleCentsOf(partial);
      const scaleCents = asked === undefined ? scaleCentsOf(baseTrack) : asked;
      if (scaleCents) track.scaleCents = scaleCents;
      const form = cleanPhraseForm(partial && 'phraseForm' in partial ? partial.phraseForm : baseTrack.phraseForm);
      if (form) track.phraseForm = form;
    }
    if (name === 'pad') {
      const stabs = cleanStabs(partial && 'stabs' in partial ? partial.stabs : baseTrack.stabs);
      if (stabs) track.stabs = stabs;
      const strum = Math.round(nullableNumber(partial, baseTrack, 'strum', [0, PAD_FEEL.strum]) ?? 0);
      if (strum > 0) track.strum = strum;
    }
    // v0.0.198: the auto ladder — owner ruling 2026-09-25, every such
    // decision is a visible, editable rule. Sparse: the KEY is omitted
    // (not stored as null) when there is no override, so a piece that
    // never touched this field reads back byte-identical; nullableNumber's
    // own null-means-"follow" three-way answer (explicit null clears an
    // override back to the registry, a sent number replaces, absence
    // inherits the stored value) decides what that number is.
    const autoThreshold = nullableNumber(partial, baseTrack, 'autoThreshold', [0, 1]);
    if (autoThreshold !== null) track.autoThreshold = autoThreshold;
    // On Auto, the share of the bars it plays, taking turns with the others
    // (turns.js) in place of the ladder. Sparse; 0 is the ladder.
    const plays = TRACK_BY_ID.has(name) ? nullableNumber(partial, baseTrack, 'plays', [0, 1]) : null;
    if (plays > 0) track.plays = plays;
    // 27.0 beta 5: how many bars into the piece the track may first sound,
    // over the engine's staged entry. Sparse, the same three-way answer.
    // Built-ins only: the Rules panel, where it is set, has no row for the rest.
    const entersAt = TRACK_BY_ID.has(name) ? nullableNumber(partial, baseTrack, 'entersAt', ENTERS_AT_RANGE) : null;
    if (entersAt !== null) track.entersAt = Math.round(entersAt);
    // v0.0.254: the track's Drive — sparse like the master's (0/null is off
    // and never stored; a sent number replaces; junk or absence inherits).
    const drive = driveOf(partial ? partial.drive : undefined, driveOf(baseTrack.drive));
    if (drive > 0) track.drive = drive;
    // The motif rule (melody only): sparse like the voice rule — the key
    // (even null) replaces, its absence inherits, so a piece that never set
    // either reads back byte-identical.
    if (name === 'melody') {
      const motif = sanitiseMotif(partial && 'motif' in partial ? partial.motif : undefined, baseTrack.motif);
      if (motif) track.motif = motif;
      const motifRule = sanitiseMotifRule(
        partial && 'motifRule' in partial ? partial.motifRule : undefined, baseTrack.motifRule
      );
      if (motifRule) track.motifRule = motifRule;
    }
    // v0.0.216: the walk as a rule. walkSeed (an unsigned 32-bit integer)
    // takes this track's min-max walks off the piece's rng onto their own
    // seeded path; walkHold lists the walks that stand still. Both sparse,
    // with the same three-way answer as autoThreshold / voiceWeights.
    const walkSeed = nullableNumber(partial, baseTrack, 'walkSeed', [0, WALK_SEED_MAX]);
    if (walkSeed !== null) track.walkSeed = Math.floor(walkSeed);
    const walkHold = sanitiseWalkHold(
      partial && 'walkHold' in partial ? partial.walkHold : baseTrack.walkHold
    );
    if (walkHold) track.walkHold = walkHold;
    if (shape.tuned) {
      track.dissonance = sanitiseRangeValue(partial && partial.dissonance, 0, 1)
        ?? sanitiseRangeValue(baseTrack.dissonance, 0, 1)
        ?? DEFAULT_TRACK_DISSONANCE;
    }
    if (shape.percussive) {
      // A user kit gets its OWN lanes — the three built-in ids, undeletable
      // here as in the built-in kit, plus whatever the user added. Nothing is
      // shared with the built-in percussion track.
      track.lanes = sanitisePercussionLanes(partial && partial.lanes, baseTrack.lanes);
    }
    // v0.0.262: an opt-in grid exists when the caller sends one, or the base
    // already had one; an explicit null (either field) takes it away.
    let gridded = shape.sequenced;
    if (!gridded && !userById?.has(name) && OPT_GRID_TRACKS.includes(name)) {
      const dropped = partial && ((('sequencers' in partial) && partial.sequencers === null)
        || (('sequencer' in partial) && partial.sequencer === null));
      const sent = partial && ((Array.isArray(partial.sequencers) && partial.sequencers.length)
        || (partial.sequencer && typeof partial.sequencer === 'object'));
      const stored = Array.isArray(baseTrack.sequencers) && baseTrack.sequencers.length > 0;
      gridded = !dropped && Boolean(sent || stored);
    }
    if (gridded) {
      // v0.0.131: the track's editing RESOLUTION decides how many slots a lane
      // stores and how many of them a bar plays. Absent means the sixteenth
      // every version so far baked, so nothing about a stored setup changes.
      const stepBeats = stepBeatsOf(
        partial && 'stepBeats' in partial ? partial.stepBeats : undefined,
        baseTrack.stepBeats
      );
      if (stepBeats !== SEQUENCER_STEP_BEATS) track.stepBeats = stepBeats;
      const storedList = Array.isArray(baseTrack.sequencers) ? baseTrack.sequencers
        : baseTrack.sequencer ? [baseTrack.sequencer] : undefined;
      track.sequencers = sanitiseSequencerList(shape.percussive, partial, storedList,
        track.lanes ? track.lanes.map((lane) => lane.id) : undefined, stepBeats);
      track.sequencer = track.sequencers[0];
      // v0.0.116: how the list advances at loop end. 'weights' is the Markov
      // shuffle every build has had; 'chain' plays the list IN ORDER and
      // wraps — the linear multi-bar sequence a typed melody or a MIDI file
      // is. Absent inherits, anything unrecognised falls back to weights.
      const advance = partial && 'sequencerAdvance' in partial
        ? partial.sequencerAdvance
        : baseTrack.sequencerAdvance;
      if (advance === 'chain') track.sequencerAdvance = 'chain';
      // The kit's tab rules (sanitiseTabRule): sparse, percussive tracks
      // only, sanitised AFTER the list so a pool can be held to the tabs
      // that exist. Absent keys stay absent — every stored piece reads back
      // byte-identical.
      if (shape.percussive) {
        for (const key of TAB_RULE_KEYS) {
          const tabRule = sanitiseTabRule(
            partial && key in partial ? partial[key] : undefined,
            baseTrack[key], track.sequencers.length, key === 'variantRule'
          );
          if (tabRule) track[key] = tabRule;
        }
      }
    }
    tracks[name] = track;
  }
  return tracks;
}

/**
 * The arp's step grid moved into `tracks.arp.sequencer` (v6 amendment), but the
 * legacy 16-boolean `arp.steps` mask stays a supported input: when a call sends
 * it and does NOT set the sequencer lane in the same call, the mask writes
 * through to the first 16 slots at full probability in the default band. Slots
 * 16–19 (5/4 only) are left alone — the legacy mask has nothing to say there.
 */
function bridgeLegacyArpSteps(partial, tracks, arp) {
  const sentMask = Boolean(partial && partial.arp && typeof partial.arp === 'object'
    && Array.isArray(partial.arp.steps));
  if (!sentMask) return;
  const sentTrack = partial.tracks && typeof partial.tracks === 'object'
    && partial.tracks.arp && typeof partial.tracks.arp === 'object' ? partial.tracks.arp : null;
  const sentLane = Boolean(sentTrack && ((sentTrack.sequencer
    && typeof sentTrack.sequencer === 'object' && 'steps' in sentTrack.sequencer)
    || Array.isArray(sentTrack.sequencers)));
  if (sentLane) return;
  const lane = tracks.arp.sequencer.steps;
  for (let i = 0; i < ARP_STEP_COUNT; i++) {
    lane[i] = { ...DEFAULT_STEP, on: arp.steps[i] };
  }
}

/**
 * `tracks.percussion.sequencer` is the authoritative home of the drum grid, but
 * the v6 shape put it at the top level as `percussion: { mode, steps }`. That
 * form is still accepted as INPUT and merged in; it is never emitted, and a
 * call that sets the authoritative path in the same breath wins outright.
 */
function bridgeLegacyPercussion(partial, tracks) {
  const legacy = partial && typeof partial === 'object' ? partial.percussion : undefined;
  if (!legacy || typeof legacy !== 'object' || Array.isArray(legacy)) return;
  const sentTrack = partial.tracks && typeof partial.tracks === 'object'
    && partial.tracks.percussion && typeof partial.tracks.percussion === 'object'
    ? partial.tracks.percussion : null;
  if (sentTrack && (sentTrack.sequencer || Array.isArray(sentTrack.sequencers))) return;
  tracks.percussion.sequencers[0] = sanitiseSequencer(
    true, legacy, tracks.percussion.sequencers[0],
    tracks.percussion.lanes.map((lane) => lane.id),
  );
  tracks.percussion.sequencer = tracks.percussion.sequencers[0];
}

/**
 * How many slots the arp lane uses in a bar (ruling 9a). Unlike the other
 * sequenced tracks the arp lane is indexed by arp step at the CURRENT rate, not
 * by sixteenth, so that it replaces the old 16-boolean mask one for one.
 */
export function arpLaneLength(timeSignature, rate) {
  const stepBeats = ARP_RATES[rate] ?? ARP_RATES['1/8'];
  return Math.min(
    SEQUENCER_STEP_COUNT,
    Math.max(1, Math.ceil(beatsPerBar(timeSignature) / stepBeats - 1e-6)),
  );
}

/**
 * Custom structure blocks. Anything that is not a usable block is dropped; a
 * non-array keeps whatever the base had. An empty result is legal and makes
 * `structure: 'custom'` fall back to the auto preset at play time.
 */
function sanitiseCustomStructure(value, base) {
  const source = Array.isArray(value) ? value : Array.isArray(base) ? base : [];
  const blocks = [];
  for (const raw of source) {
    if (!raw || typeof raw !== 'object') continue;
    const label = typeof raw.label === 'string' ? raw.label.trim().toUpperCase() : '';
    if (!STRUCTURE_LABELS.includes(label)) continue;
    // v0.0.73: a block may say what each instrument DOES in it. Owner's item
    // 76, second half — what an instrument plays in the chorus versus the
    // verse, which the app decided and nothing could touch. Sparse by design:
    // a track absent from the map is 'auto', which is what every block written
    // before this version means, so nothing about an existing structure moves.
    const tracks = {};
    if (raw.tracks && typeof raw.tracks === 'object') {
      for (const [name, state] of Object.entries(raw.tracks)) {
        if (state === 'on' || state === 'off') tracks[name] = state;
      }
    }
    // v0.0.97: an optional TITLE rides with the letter, so B can double as
    // "bridge" and C as "chorus" — display-only, additive, absent means the
    // letter speaks for itself.
    const title = typeof raw.title === 'string' ? raw.title.trim().slice(0, 24) : '';
    blocks.push({
      label,
      ...(title ? { title } : {}),
      bars: Math.round(numberIn(raw.bars, [1, 32], 8)),
      intensity: numberIn(raw.intensity, [0, 1], 0.5),
      tracks,
    });
    if (blocks.length === 8) break;
  }
  return blocks;
}

/**
 * A number inside [lo, hi], or undefined when the value is not usable. Sparse
 * schemas (patches, range values) drop an unusable field rather than defaulting
 * it, because defaulting would silently overwrite an inherited value.
 */
function patchNumber(value, lo, hi) {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') return undefined;
  const num = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(num) ? clamp(num, lo, hi) : undefined;
}

/**
 * Per-field coercion for the Patch schema. Every entry returns undefined for a
 * value it cannot use, which is what drops the field from the sanitised patch.
 *
 * The v7 rangeable fields take `number | { min, max }` — the range dials in the
 * voice editor write the object form, and the field's OWN bounds clamp both
 * ends. As of v0.0.74 that is every NUMERIC field, the shape morphs and octave
 * included; the one field still refusing a span is the filter `type`, which is
 * a string enum and has no numeric axis for a span to mean anything along.
 * `perKind` runs through the very same field table, so a kit override is
 * rangeable exactly where the common patch is.
 */
/** v5 morph positions of the legacy oscillator names. */
const OSC_SHAPES = Object.freeze({ sine: 0, triangle: 1, sawtooth: 2, square: 3 });

/**
 * PATCH_SCHEMA, built from the registry (phase 1 of the routing programme).
 * The hand-written table this replaces carried every domain twice over —
 * here and in the page's dial literals — and the derivation preserves its
 * semantics exactly: enums answer only their own values (null legal where
 * the row says so — a null osc2/shape2 is "single oscillator", not unset),
 * numbers clamp through sanitiseRangeValue, and octave rounds value AND span
 * ends because a fractional octave stop does not exist. engine-smoke pins
 * the registry and this build against each other so neither can drift.
 * The field-by-field history the old literal carried lives on in
 * param-registry.js and git; the LAWS live in the tests.
 */
function patchFieldSanitiser(row) {
  if (row.kind === 'enum') {
    return row.nullable
      ? (v) => (v === null ? null : oneOf(v, row.domain, undefined))
      : (v) => oneOf(v, row.domain, undefined);
  }
  const [lo, top] = row.domain;
  const hi = row.over ?? top;
  if (row.integer) {
    return (v) => {
      const ranged = sanitiseRangeValue(v, lo, hi);
      if (ranged === undefined) return undefined;
      if (typeof ranged === 'number') return Math.round(ranged);
      return { min: Math.round(ranged.min), max: Math.round(ranged.max) };
    };
  }
  if (row.nullable) {
    return (v) => (v === null ? null : sanitiseRangeValue(v, lo, hi));
  }
  return (v) => sanitiseRangeValue(v, lo, hi);
}

const PATCH_SCHEMA = Object.freeze(Object.fromEntries(patchSections().map((section) => [
  section,
  Object.freeze(Object.fromEntries(
    patchSectionRows(section).map(([field, row]) => [field, patchFieldSanitiser(row)])
  )),
])));

// -- v23 user instrument manifests -------------------------------------------
//
// A manifest is JSON DATA and nothing else: dial ranges, labels, a voiceSet
// name. It carries no function body, no source string and no URL, which is what
// lets it TRAVEL in a saved preset and in a share link while the v10 boundary
// (user CODE never travels) stands unmoved. It declares which of the voice
// editor's dials a user track shows, and compiles to exactly the
// `controls`/`defaults` pair `VOICES[track][voiceId]` already publishes, so the
// page's dial builder needs no new branch to render one.

const MANIFEST_SCHEMA = 'ambi4.instrument/1';

/** Dials per manifest. Past this the tail is dropped, as the track cap does. */
const MANIFEST_DIAL_MAX = 24;

const MANIFEST_DIAL_LABEL_MAX = 20;

const MANIFEST_CURVES = Object.freeze(['linear', 'log']);

const MANIFEST_UNITS = Object.freeze(['', '%', 'Hz', 's', 'st', 'ct', 'oct', 'dB', 'x']);

/** The four Patch sections a dial may name, in the editor's own order. */
const MANIFEST_SECTIONS = Object.freeze(Object.keys(PATCH_SCHEMA));

/**
 * A voice id inside a bank. NOT checked for membership: the voice library is
 * loaded lazily and the engine cannot know which ids it offers — the same
 * ruling `sanitisePatches` already makes for patch voice keys. The grammar is
 * here so an id is safe to use as an object key and a DOM id, not to police the
 * library.
 */
const MANIFEST_VOICE_ID = /^[A-Za-z][A-Za-z0-9_-]{0,31}$/;

/**
 * What a manifest may not contain ANYWHERE, at any depth, in a key or a value:
 * a string that reads like code or like a smuggled URL. Word boundaries keep
 * ordinary prose ("Important", "Formant") out of it while still catching the
 * bare words the contract names.
 *
 * Finding one REJECTS THE WHOLE MANIFEST rather than cleaning it. A manifest
 * arrives from a share link — untrusted, cross-device — and a document that has
 * tried to smuggle a function body has told you what it is; stripping the field
 * and keeping the rest would be trusting the remainder of a forgery.
 */
const MANIFEST_CODE_SHAPED = /\bfunction\b|=>|\bimport\b|javascript:|data:/i;

/** Whether anything in this value reads like code. Depth-limited, cycle-safe. */
function manifestCarriesCode(value, depth = 0) {
  if (typeof value === 'string') return MANIFEST_CODE_SHAPED.test(value);
  if (typeof value === 'function') return true;
  if (!value || typeof value !== 'object') return false;
  // Deeper than any legal manifest goes; a nest built to outrun the walk is
  // itself grounds to refuse the document.
  if (depth > 6) return true;
  if (Array.isArray(value)) return value.some((item) => manifestCarriesCode(item, depth + 1));
  for (const [key, item] of Object.entries(value)) {
    if (MANIFEST_CODE_SHAPED.test(key)) return true;
    if (manifestCarriesCode(item, depth + 1)) return true;
  }
  return false;
}

/**
 * The range PATCH_SCHEMA itself allows for a field, DERIVED from the field's
 * own coercion rather than restated beside it: a table written out by hand is a
 * table that drifts the first time a bound moves. Probing with a value past any
 * plausible bound returns whatever the field clamps to, in both directions.
 *
 * null for a field the schema does not have, and for an ENUM field (osc types,
 * filter type), which has no numeric range to dial through — a manifest dial on
 * one is dropped rather than rendered as a knob the engine would then refuse.
 */
const PATCH_FIELD_RANGES = new Map();

function patchFieldRange(section, field) {
  const key = `${section}.${field}`;
  if (PATCH_FIELD_RANGES.has(key)) return PATCH_FIELD_RANGES.get(key);
  const fields = PATCH_SCHEMA[section];
  const coerce = fields ? fields[field] : undefined;
  let range = null;
  if (typeof coerce === 'function') {
    const min = coerce(-1e12);
    const max = coerce(1e12);
    if (typeof min === 'number' && typeof max === 'number' && min < max) {
      // Whether the field takes `{ min, max }` engine-side, asked the same way:
      // a manifest cannot make a single-valued field rangeable, and a dial that
      // wrote a range the sanitiser then dropped is the silent-drop the v21 gate
      // rule exists to prevent.
      const spread = coerce({ min, max });
      range = { min, max, rangeable: Boolean(spread) && typeof spread === 'object' };
    }
  }
  PATCH_FIELD_RANGES.set(key, range);
  return range;
}

/** A finite number, or null — a manifest bound is never coerced from a string. */
const manifestNumber = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/**
 * One dial, or null when it cannot be rendered honestly. A dial naming a field
 * PATCH_SCHEMA does not know is DROPPED, never rendered: a control the engine
 * will silently drop is worse than no control. Bounds outside the schema's own
 * range for that field are CLAMPED to it rather than rejected — the manifest
 * asked for something reasonable and slightly wrong, which is a different thing
 * from asking for something that does not exist.
 */
function sanitiseManifestDial(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const section = oneOf(value.section, MANIFEST_SECTIONS, null);
  if (!section) return null;
  const field = typeof value.field === 'string' ? value.field : '';
  const range = patchFieldRange(section, field);
  if (!range) return null;
  const label = typeof value.label === 'string'
    ? value.label.trim().slice(0, MANIFEST_DIAL_LABEL_MAX) : '';
  if (!label) return null;
  const rawMin = manifestNumber(value.min);
  const rawMax = manifestNumber(value.max);
  const rawDefault = manifestNumber(value.default);
  if (rawMin === null || rawMax === null || rawDefault === null) return null;
  if (!(rawMin < rawMax)) return null;
  const min = clamp(rawMin, range.min, range.max);
  const max = clamp(rawMax, range.min, range.max);
  // Both ends clamped onto the same bound leaves nothing to turn.
  if (!(min < max)) return null;
  return {
    section,
    field,
    label,
    min,
    max,
    // A default outside the dial's own span is pulled onto it: the alternative
    // is a knob whose double-click-to-default lands somewhere it cannot be
    // dragged to, which is a broken control rather than a missing one.
    default: clamp(rawDefault, min, max),
    curve: oneOf(value.curve, MANIFEST_CURVES, 'linear'),
    // An unrecognised unit is presentation, not meaning: it degrades to no unit
    // rather than costing the manifest its dial.
    unit: value.unit === undefined ? '' : oneOf(value.unit, MANIFEST_UNITS, ''),
    // Asked for AND supported: a field the engine takes single-valued stays
    // single-valued whatever the manifest says.
    rangeable: value.rangeable === false ? false : range.rangeable,
  };
}

/**
 * `dials`, deduplicated and capped. Duplicate `field` within a section: LAST
 * wins, and it wins in its own position — a manifest that restates a dial meant
 * the restatement. Entries past the cap are dropped from the TAIL, as
 * `userTracks` drops its own.
 */
function sanitiseManifestDials(value) {
  if (!Array.isArray(value)) return [];
  const byKey = new Map();
  for (const raw of value) {
    const dial = sanitiseManifestDial(raw);
    if (!dial) continue;
    const key = `${dial.section}.${dial.field}`;
    byKey.delete(key);
    byKey.set(key, dial);
  }
  return [...byKey.values()].slice(0, MANIFEST_DIAL_MAX);
}

/**
 * One `params.userTracks[].manifest`, or null when it is unusable. `entry` is
 * the already-sanitised track it belongs to, and the manifest must AGREE with
 * it: a document describing a different track's id, label, kind or bank is not
 * this track's manifest and is not repaired into one.
 *
 * A rejected manifest costs the manifest ONLY — never the track. A user track
 * without one is a perfectly good track: it gets its voiceSet's stock editor,
 * which is exactly what a receiving device that refused a foreign document
 * should fall back to.
 */
function sanitiseManifest(value, entry) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  if (value.schema !== MANIFEST_SCHEMA) return null;
  if (manifestCarriesCode(value)) return null;
  if (value.id !== entry.id) return null;
  if (value.kind !== entry.family) return null;
  if (value.voiceSet !== entry.voiceSet) return null;
  const label = typeof value.label === 'string'
    ? value.label.trim().slice(0, USER_TRACK_LABEL_MAX) : '';
  if (label !== entry.label) return null;
  const voice = typeof value.voice === 'string' && MANIFEST_VOICE_ID.test(value.voice)
    ? value.voice : null;
  if (!voice) return null;
  const dials = sanitiseManifestDials(value.dials);
  // Every dial dropped means an editor with nothing in it, which is strictly
  // worse than the stock one. Refuse the manifest and let the track keep it.
  if (!dials.length) return null;
  const out = { schema: MANIFEST_SCHEMA, id: entry.id, label, kind: entry.family, voiceSet: entry.voiceSet, voice };
  // Presentation only, so an unusable one is dropped rather than fatal — the
  // track's own colourToken is the authority a consumer reads in any case.
  if (typeof value.colourToken === 'string' && COLOUR_TOKEN.test(value.colourToken)) {
    out.colourToken = value.colourToken;
  }
  out.dials = dials;
  return out;
}

/** A manifest nobody can write through to the engine's own copy. */
const copyManifest = (manifest) => (manifest
  ? { ...manifest, dials: manifest.dials.map((dial) => ({ ...dial })) }
  : null);

/**
 * What a manifest MEANS to a voice editor: the same `controls`/`defaults` pair
 * the voice library publishes for a built-in voice, plus the per-field spec
 * table the v19 sculpting groups already read.
 *
 * - `controls[section]` is the manifest's fields for that section, or `false`
 *   when it declares none — a section with no dials vanishes from the editor.
 * - `defaults[section]` is a patch object of each dial's default. It is an
 *   OVERLAY: merge it over the named voice's own defaults (`{...voice.defaults
 *   [section], ...defaults[section]}`). The engine cannot do that merge itself
 *   — the voice library is loaded lazily and a manifest is sanitised on the
 *   synchronous setParams path — so the caller that already holds VOICES does
 *   it, and takes `engineType` from the named voice at the same time.
 * - `dials[]` carries `fallback` alongside `default`, which is the field name
 *   the v19 `{ field, min, max, fallback, unit }` spec shape uses, so a
 *   read-out carries its unit and double-click-to-default works untouched.
 */
function compileManifest(manifest) {
  if (!manifest) return null;
  const controls = {};
  const defaults = {};
  for (const section of MANIFEST_SECTIONS) {
    const rows = manifest.dials.filter((dial) => dial.section === section);
    if (!rows.length) {
      controls[section] = false;
      continue;
    }
    controls[section] = rows.map((dial) => dial.field);
    defaults[section] = Object.fromEntries(rows.map((dial) => [dial.field, dial.default]));
  }
  return {
    id: manifest.id,
    label: manifest.label,
    kind: manifest.kind,
    voiceSet: manifest.voiceSet,
    voice: manifest.voice,
    controls,
    defaults,
    dials: manifest.dials.map((dial) => ({ ...dial, fallback: dial.default })),
  };
}

/** The four Patch sections, clamped and stripped of unknown keys. */
function sanitisePatchSections(value) {
  const out = {};
  for (const [section, fields] of Object.entries(PATCH_SCHEMA)) {
    const raw = value[section];
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const clean = {};
    for (const [key, coerce] of Object.entries(fields)) {
      if (!(key in raw)) continue;
      const coerced = coerce(raw[key]);
      if (coerced !== undefined) clean[key] = coerced;
    }
    if (section === 'source') {
      // Legacy osc strings double as morph positions so downstream consumers
      // can read either key; an explicit shape wins over the string it shadows.
      if (!('shape1' in clean) && typeof clean.osc1 === 'string') clean.shape1 = OSC_SHAPES[clean.osc1];
      if (!('shape2' in clean) && 'osc2' in clean) {
        clean.shape2 = clean.osc2 === null ? null : OSC_SHAPES[clean.osc2];
      }
    }
    if (Object.keys(clean).length) out[section] = clean;
  }
  return out;
}

/**
 * v14 kit editor, v21 lane keys: `perKind = { [laneId]: Patch }`, each a sparse
 * Patch that overrides the common one for percussion notes struck by that lane.
 * Sparse both ways — an absent lane, and an absent field inside one, both mean
 * "follow the common patch" — and never nested, so a perKind inside a perKind
 * is dropped like any other unknown key. Keys that name no lane of the current
 * kit are dropped too, which is what stops a removed lane's patch lingering.
 */
function sanitisePerKind(value, laneIds = PERCUSSION_LANES) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const out = {};
  for (const kind of laneIds) {
    const raw = value[kind];
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const patch = sanitisePatchSections(raw);
    if (Object.keys(patch).length) out[kind] = patch;
  }
  return Object.keys(out).length ? out : null;
}

/** One patch, clamped and stripped of unknown keys. null when nothing survives. */
function sanitisePatch(value, laneIds = PERCUSSION_LANES) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const out = sanitisePatchSections(value);
  const perKind = sanitisePerKind(value.perKind, laneIds);
  if (perKind) out.perKind = perKind;
  return Object.keys(out).length ? out : null;
}

/** Field-level merge of two already-sanitised section maps. */
function mergeSections(from, patch) {
  const out = {};
  for (const section of Object.keys(PATCH_SCHEMA)) {
    const merged = { ...(from?.[section] ?? {}), ...(patch?.[section] ?? {}) };
    if (Object.keys(merged).length) out[section] = merged;
  }
  return out;
}

/** Field-level merge of `incoming` over `base`; an unusable patch keeps `base`. */
function mergePatch(base, incoming, laneIds = PERCUSSION_LANES) {
  const from = sanitisePatch(base, laneIds);
  if (incoming === undefined) return from;
  const patch = sanitisePatch(incoming, laneIds);
  if (!patch) return from;
  if (!from) return patch;
  const out = mergeSections(from, patch);
  // Overrides merge per kind, so editing one dial of one instrument leaves the
  // rest of that instrument — and every other instrument — where it was.
  const kinds = new Set([
    ...Object.keys(from.perKind ?? {}),
    ...Object.keys(patch.perKind ?? {}),
  ]);
  if (kinds.size) {
    out.perKind = {};
    for (const kind of kinds) {
      out.perKind[kind] = mergeSections(from.perKind?.[kind], patch.perKind?.[kind]);
    }
  }
  return out;
}

/**
 * `{ [track]: { [voiceId]: Patch } }`, merged deeply over the base. Unknown
 * track names are dropped; unknown voice ids are kept, because the engine
 * cannot know which ids the (lazily loaded) voice library offers.
 */
function sanitisePatches(value, base, laneIds = PERCUSSION_LANES, order = TRACK_ORDER) {
  const from = base && typeof base === 'object' && !Array.isArray(base) ? base : {};
  const v = value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  const out = {};
  for (const track of order) {
    const baseBank = from[track] && typeof from[track] === 'object' && !Array.isArray(from[track])
      ? from[track]
      : null;
    const partialBank = v && v[track] && typeof v[track] === 'object' && !Array.isArray(v[track])
      ? v[track]
      : null;
    // v0.0.143 — NULL CLEARS, the same law the step lane already follows
    // (absent inherits, null clears). Until now a patch could only ever
    // ACCUMULATE: `patches` merged and nothing in the API could take one back,
    // so a genre's kit patch survived a Blank slate and "Voices back to stock,
    // patches cleared" cleared them in the page's own settings while the engine
    // went on playing the patch it already had. Found by measuring the kit's
    // patch either side of a Blank slate rather than assuming it was empty.
    //   patches: { pad: null }              drops that track's whole bank
    //   patches: { pad: { warm: null } }    drops one voice's entry
    if (v && track in v && v[track] === null) continue;
    const ids = new Set([
      ...(baseBank ? Object.keys(baseBank) : []),
      ...(partialBank ? Object.keys(partialBank) : []),
    ]);
    const bank = {};
    for (const id of ids) {
      if (!id.trim()) continue;
      if (partialBank && id in partialBank && partialBank[id] === null) continue;
      const merged = mergePatch(
        baseBank ? baseBank[id] : undefined,
        partialBank && id in partialBank ? partialBank[id] : undefined,
        laneIds,
      );
      if (merged) bank[id] = merged;
    }
    if (Object.keys(bank).length) out[track] = bank;
  }
  return out;
}

/**
 * Merge `partial` over `base`, clamping numbers, rejecting unknown enum values
 * and silently ignoring unknown keys (including v1's `voices`). `arp`, `tracks`
 * and `customStructure` merge deeply. Always returns a complete, freshly
 * allocated params object.
 *
 * `order` supplies the BUILT-IN track list the per-track sections are built
 * from — the floor's six by default, an engine's own list when it passes one.
 * Which USER tracks exist is never taken from it: `userTracks` is sanitised
 * first and is the sole authority, which is what makes omitting an entry remove
 * the track on the same call that omits it.
 */
export function sanitiseParams(partial, base = DEFAULT_PARAMS, order = TRACK_ORDER) {
  const from = base && typeof base === 'object' ? base : DEFAULT_PARAMS;
  const p = partial && typeof partial === 'object' ? partial : null;
  const at = (key) => (p && key in p ? p[key] : undefined);

  const out = {};
  for (const key of Object.keys(NUMERIC_RANGES)) {
    const range = NUMERIC_RANGES[key];
    // v0.0.56: the global dials spread too, so any of these may arrive as
    // {min,max}. `params[key]` stays a NUMBER at all times regardless — every
    // one of the several dozen places that reads params.bpm, params.swing and
    // the rest keeps reading a plain number, and the spread lives beside it in
    // `spans` (below), resolved into `params[key]` once a bar. Doing it the
    // other way — a RangeValue in `params` and a resolve at each read site —
    // would have meant auditing every one of those sites for a case that is
    // silently wrong rather than loudly broken when missed.
    const spread = sanitiseRangeValue(at(key), range[0], range[1]);
    if (spread && typeof spread === 'object') {
      out[key] = numberIn((spread.min + spread.max) / 2, range, DEFAULT_PARAMS[key]);
      (out.spans || (out.spans = {}))[key] = spread;
      continue;
    }
    // Re-clamping the inherited value too means a bad `base` can never leak.
    out[key] = numberIn(at(key), range, numberIn(from[key], range, DEFAULT_PARAMS[key]));
    // An explicit plain number CLOSES any span this key was carrying: setting
    // a dial to one value is how you say "stop drifting".
    if (at(key) === undefined && from.spans && from.spans[key]) {
      (out.spans || (out.spans = {}))[key] = { ...from.spans[key] };
    }
  }
  if (!out.spans) out.spans = {};
  // v0.0.167: sampling — when a spread's walk advances. Values are the
  // reserved tokens the engine HONOURS today: bar (the default, never
  // stored), chord, section. 'note' is dropped: a spread moves once a bar at
  // most, and a token accepted but played as bar would be a lying control. A
  // spread that never moves is tracks[t].walkHold. Supplying `sampling` replaces the map; absent inherits.
  {
    const asked = at('sampling');
    const source = asked !== undefined ? asked : from.sampling;
    const map = {};
    if (source && typeof source === 'object' && !Array.isArray(source)) {
      for (const [key, value] of Object.entries(source)) {
        const address = toAddress(key);
        if (address && (value === 'chord' || value === 'section')) map[address] = value;
      }
    }
    out.sampling = map;
  }
  // v0.0.231: the step rule, per walk key. Same law as sampling: supplying
  // replaces, absent inherits, the default (`absolute`) is never stored, and
  // a word outside the reserved six is dropped rather than guessed at.
  {
    const asked = at('stepRule');
    const source = asked !== undefined ? asked : from.stepRule;
    const map = {};
    if (source && typeof source === 'object' && !Array.isArray(source)) {
      for (const [key, value] of Object.entries(source)) {
        const address = toAddress(key);
        if (address && value !== 'absolute' && STEP_RULES.includes(value)) map[address] = value;
      }
    }
    out.stepRule = map;
  }
  // v0.0.168: the graph's edges. One slot per destination (D4) — the LAST
  // edge naming a destination wins, because the newest patch REPLACES the
  // occupant; nothing sums, nothing fights. Sources, addresses and loops are
  // foldRouting's. Supplying replaces; absent inherits — same law as sampling.
  {
    const asked = at('routing');
    const source = asked !== undefined ? asked : from.routing;
    out.routing = Array.isArray(source) ? foldRouting(source).edges : [];
  }
  {
    const lfoAsked = at('lfo1');
    const lfoFrom = from.lfo1 && typeof from.lfo1 === 'object' ? from.lfo1 : {};
    const v = lfoAsked && typeof lfoAsked === 'object' && !Array.isArray(lfoAsked) ? lfoAsked : null;
    const atLfo = (key) => (v && key in v ? v[key] : undefined);
    // v0.0.171: an unusable (or absent) asked bars must MERGE against the
    // stored value — same law sanitiseArp's nested numbers already follow —
    // rather than falling straight to the default and resetting it.
    const bars = Math.round(numberIn(atLfo('bars'), [1, 64], numberIn(lfoFrom.bars, [1, 64], 4)));
    out.lfo1 = { bars };
    out.macro1 = numberIn(at('macro1'), [0, 1], numberIn(from.macro1, [0, 1], 0.5));
  }
  {
    const asked = at('tempoLanding');
    const inherited = from.tempoLanding === 'bar' ? 'bar' : 'beat';
    out.tempoLanding = asked === 'beat' || asked === 'bar' ? asked : inherited;
  }
  // v0.0.254: master Drive — sparse. 0 (or null) is "off" and is never
  // stored, so a piece that never touched it reads back byte-identical;
  // anything unusable keeps the stored value.
  {
    const drive = driveOf(at('drive'), driveOf(from.drive));
    if (drive > 0) out.drive = drive;
  }
  // How a piece loosens up (ending.js) — sparse: null clears, junk keeps.
  {
    const loosens = at('loosens') === null ? null : cleanLoosens(at('loosens')) ?? cleanLoosens(from.loosens);
    if (loosens) out.loosens = loosens;
    const turns = at('turns') === null ? null : cleanTurns(at('turns')) ?? cleanTurns(from.turns);
    if (turns) out.turns = turns;
  }
  // Polish (Glue and Tone) — sparse the same way: present only while a field
  // is off its zero, and holding only the fields that are. null clears the
  // lot; a field the partial does not name keeps its stored value; junk (a
  // span included — neither is rangeable) keeps the stored one too.
  {
    const asked = at('polish');
    const base = polishOf(from);
    const v = asked && typeof asked === 'object' && !Array.isArray(asked) ? asked : null;
    const field = (key) => (asked === null ? null : v && key in v ? v[key] : undefined);
    const glue = glueOf(field('glue'), base.glue);
    const tone = toneOf(field('tone'), base.tone);
    if (glue > 0 || tone !== 0) {
      out.polish = {};
      if (glue > 0) out.polish.glue = glue;
      if (tone !== 0) out.polish.tone = tone;
    }
  }
  out.root = normaliseRoot(at('root')) ?? normaliseRoot(from.root) ?? DEFAULT_PARAMS.root;
  out.mode = oneOf(at('mode'), Object.keys(SCALES), oneOf(from.mode, Object.keys(SCALES), DEFAULT_PARAMS.mode));
  // v0.0.98: any metre metrePulses() can grid is legal — the named five plus
  // custom N/4 and N/8 inside the sequencer's bounds.
  // v0.0.171: normaliseMetre() is metrePulses' own legality check plus the
  // canonical spelling — array-checked the same way, so a crafted share
  // payload's inherited keys still cannot ride in as a metre. The STORED
  // value runs through the same gate every call, so a refused asked value
  // falls back to the (already canonical) stored one, never the default.
  out.timeSignature = normaliseMetre(at('timeSignature'))
    ?? normaliseMetre(from.timeSignature)
    ?? DEFAULT_PARAMS.timeSignature;
  // An explicit null clears the tag; anything unusable keeps the stored one, so
  // an unrelated edit can never silently strip a piece's genre.
  out.genre = at('genre') === null ? null
    : genreSlug(at('genre')) ?? genreSlug(from.genre) ?? null;
  out.harmony = sanitiseHarmony(at('harmony'), from.harmony, out.mode);
  out.structure = oneOf(at('structure'), STRUCTURES, oneOf(from.structure, STRUCTURES, 'auto'));
  out.customStructure = sanitiseCustomStructure(at('customStructure'), from.customStructure);
  out.arp = sanitiseArp(at('arp'), from.arp);
  // Identity before anything keyed by it: the surviving user tracks define the
  // id set the per-track sections below are then built over.
  out.userTracks = sanitiseUserTracks(at('userTracks'), from.userTracks);
  const userById = new Map(out.userTracks.map((entry) => [entry.id, entry]));
  const ids = [...order.filter((name) => TRACK_BY_ID.has(name)), ...userById.keys()];
  out.tracks = sanitiseTracks(at('tracks'), from.tracks, ids, userById);
  bridgeLegacyArpSteps(p, out.tracks, out.arp);
  bridgeLegacyPercussion(p, out.tracks);
  // Lanes are settled before the patches that key off them, so adding a lane
  // and its kit override in ONE call keeps the override.
  out.patches = sanitisePatches(at('patches'), from.patches,
    out.tracks.percussion.lanes.map((lane) => lane.id), ids);
  return out;
}

/** A patch nobody can write through to the engine's own copy. */
function copyPatch(patch) {
  const out = {};
  for (const [section, fields] of Object.entries(patch)) {
    out[section] = section === 'perKind'
      ? Object.fromEntries(Object.entries(fields).map(([kind, sections]) => [kind, copyPatch(sections)]))
      // A rangeable field may hold a `{ min, max }` object, which a spread of
      // the section alone would hand out by reference.
      : Object.fromEntries(
        Object.entries(fields).map(([field, value]) => [field, copyRangeValue(value)]),
      );
  }
  return out;
}

function copyPatches(patches) {
  const out = {};
  for (const [track, bank] of Object.entries(patches)) {
    const copy = {};
    for (const [id, patch] of Object.entries(bank)) copy[id] = copyPatch(patch);
    out[track] = copy;
  }
  return out;
}

const copyStep = (step) => ({ ...step, prob: copyRangeValue(step.prob) });

const copyStepLane = (lane) => lane.map(copyStep);

function copySequencer(sequencer) {
  const steps = Array.isArray(sequencer.steps)
    ? copyStepLane(sequencer.steps)
    : Object.fromEntries(
      Object.keys(sequencer.steps).map((lane) => [lane, copyStepLane(sequencer.steps[lane])]),
    );
  // v0.0.292: `hand` travels with the copy. getParams() handed out every
  // sequencer without it, so the engine kept a person's mark and reported
  // none, and anything that read the tracks back (the undo snapshot, a
  // reconcile) wrote the line back as the app's (undo-everywhere-drive).
  return { mode: sequencer.mode, weights: sequencer.weights.slice(), steps, ...(sequencer.hand === true ? { hand: true } : {}) };
}

function copyTrack(track) {
  const out = {
    ...track,
    level: copyRangeValue(track.level),
    randomness: copyRangeValue(track.randomness),
    glide: copyRangeValue(track.glide),
    swing: copyRangeValue(track.swing),
    density: copyRangeValue(track.density),
    pan: copyRangeValue(track.pan),
    timing: copyRangeValue(track.timing),
    dynamics: copyRangeValue(track.dynamics),
    octaveWander: copyRangeValue(track.octaveWander),
    voiceWander: copyRangeValue(track.voiceWander),
    macroPatch: Array.isArray(track.macroPatch) ? track.macroPatch.slice() : [],
  };
  if ('passingNotes' in track) out.passingNotes = copyRangeValue(track.passingNotes);
  if ('dissonance' in track) out.dissonance = copyRangeValue(track.dissonance);
  // The motif and its rule are objects inside the track: copied, never lent.
  if (track.motif) out.motif = cloneMotif(track.motif);
  if (track.stabs) out.stabs = track.stabs.slice();
  if (track.motifRule) {
    out.motifRule = {
      ...track.motifRule,
      pool: track.motifRule.pool ? track.motifRule.pool.map((entry) => ({ ...entry })) : null,
    };
  }
  if (track.lanes) out.lanes = track.lanes.map((lane) => ({ ...lane }));
  if (track.grooveRule) out.grooveRule = copyGrooveRule(track.grooveRule);
  if (track.walkHold) out.walkHold = track.walkHold.slice();
  if (track.sequencers) {
    out.sequencers = track.sequencers.map(copySequencer);
    // The alias survives the copy: the caller edits one object, not two.
    out.sequencer = out.sequencers[0];
  }
  return out;
}

const copyVoicing = (voicing) => voicing.map((slot) => ({ ...slot }));
const copyHarmony = (harmony) => {
  const out = {
    ...harmony,
    seed: harmony.seed ? harmony.seed.map((slot) => ({ ...slot })) : null,
  };
  if (harmony.voicing) out.voicing = copyVoicing(harmony.voicing);
  if (harmony.changes) out.changes = structuredClone(harmony.changes);
  if (harmony.ending) out.ending = { ...harmony.ending };
  if (harmony.intro) out.intro = harmony.intro;
  if (harmony.hookRule) {
    out.hookRule = {
      ...harmony.hookRule,
      pool: harmony.hookRule.pool.map((entry) => ({ ...entry, voicing: copyVoicing(entry.voicing) })),
    };
  }
  return out;
};

/** Deep copy of a sanitised params object — what getParams() hands out. */
function copyParams(params, order = TRACK_ORDER) {
  return {
    ...params,
    // Each span is an object inside the map; a spread of the map alone would
    // hand the caller live references into the engine's own state.
    spans: Object.fromEntries(
      Object.entries(params.spans || {}).map(([key, span]) => [key, { ...span }])
    ),
    sampling: { ...(params.sampling || {}) },
    stepRule: { ...(params.stepRule || {}) },
    routing: (params.routing || []).map((edge) => ({ ...edge })),
    lfo1: { ...(params.lfo1 || { bars: 4 }) },
    ...(params.loosens ? { loosens: { ...params.loosens } } : {}),
    ...(params.turns ? { turns: { ...params.turns } } : {}),
    // A manifest is an object inside the entry: a spread of the entry alone
    // would hand its dials out by reference.
    userTracks: params.userTracks.map((entry) => (entry.manifest
      ? { ...entry, manifest: copyManifest(entry.manifest) }
      : { ...entry })),
    harmony: copyHarmony(params.harmony),
    customStructure: params.customStructure.map((block) => ({ ...block })),
    arp: { ...params.arp, steps: params.arp.steps.slice() },
    tracks: Object.fromEntries(order.map((name) => [name, copyTrack(params.tracks[name])])),
    patches: copyPatches(params.patches),
  };
}

// ---------------------------------------------------------------------------
// 3. Generators (pure — no audio, no shared state)
// ---------------------------------------------------------------------------

const pick = (arr, rng) => arr[Math.floor(rng() * arr.length) % arr.length];
const between = (lo, hi, rng) => lo + rng() * (hi - lo);

function shuffle(arr, rng) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/**
 * Chord as scale degrees stacked in thirds from `degree`. Because the stack is
 * built in scale steps rather than semitones it stays diatonic in every mode,
 * including the pentatonics and whole tone (where "thirds" are wider and give
 * the open, quartal colour those scales are wanted for).
 * complexity adds the 7th, then the 9th.
 */
export function buildChord(degree, complexity = 0.5) {
  const steps = [0, 2, 4];
  if (complexity >= 0.35) steps.push(6);
  if (complexity >= 0.7) steps.push(8);
  return steps.map((s) => degree + s);
}

/**
 * Whether the chord the engine stacks on `degree` has a DIMINISHED fifth in
 * `scale` — a dim triad, and with its seventh a half-diminished (m7b5) chord.
 * Measured in semitones, root to the stack's third scale step, so it holds in
 * every scale the engine has: ionian's vii, dorian's vi, phrygian's v,
 * lydian's #iv, mixolydian's iii, aeolian's ii, locrian's tonic.
 */
export function diminishedDegree(degree, scale) {
  if (!Array.isArray(scale) || scale.length < 3) return false;
  const [root, , fifth] = buildChord(degree, 0)
    .map((d) => scaleDegreeToMidi(d, scale, 0, 0));
  return fifth - root === 6;
}

/**
 * v0.0.317 (genre half-dim): the degree a WALK may move to. Chord numerals
 * are mode-relative, so the diatonic walk reached every degree of a seven-note
 * mode — the diminished one included — and a loop the hook mutated onto it
 * played an m7b5 the owner heard as "unlistenable" (Lofi Beats, v0.0.314).
 * A diminished target is redirected, without a draw, to the chord a third
 * BELOW it, which is the chord it is the upper three notes of (vii° → V,
 * aeolian ii° → VII, dorian vi° → IV): the same function, consonant. Then the
 * nearest neighbours. Degree 0 is never redirected away from (a person who
 * picks locrian picked its tonic), nor is anything in a scale with no
 * consonant degree left to go to. Without a `scale` the walk is unguarded,
 * as it always was. Exported for the genre compiler, which steers a WRITTEN
 * loop the same way when a mode a person added puts a numeral on the
 * diminished degree (genre-compiler.js steerNumeral); `current` -1 there.
 */
export function consonantDegree(target, current, scale) {
  if (!Array.isArray(scale) || target === 0 || !diminishedDegree(target, scale)) return target;
  const n = scale.length;
  for (const step of [-2, 1, -1, 2, -3, 3]) {
    const next = (((target + step) % n) + n) % n;
    if (next !== current && !diminishedDegree(next, scale)) return next;
  }
  return target;
}

/**
 * Random walk to a related chord. Fourth/fifth-ish moves (±3, ±4 scale steps)
 * dominate; complexity opens up the wider, more surprising jumps.
 */
export function nextChordDegree(current, scaleLength, complexity = 0.5, rng = Math.random) {
  const moves = [3, -3, 4, -4, 1, -1];
  const weights = [3, 3, 2.5, 2.5, 2, 2];
  if (complexity > 0.4) {
    moves.push(2, -2);
    weights.push(1.5 * complexity, 1.5 * complexity);
  }
  if (complexity > 0.75) {
    moves.push(5, -5);
    weights.push(complexity, complexity);
  }
  const total = weights.reduce((a, b) => a + b, 0);
  let r = rng() * total;
  let move = moves[0];
  for (let i = 0; i < moves.length; i++) {
    r -= weights[i];
    if (r <= 0) { move = moves[i]; break; }
  }
  const next = (((current + move) % scaleLength) + scaleLength) % scaleLength;
  return next === current ? (next + 3) % scaleLength : next;
}

/** The walk's next degree, steered off a diminished chord when `scale` is known. */
function nextHookDegree(current, scaleLength, complexity, rng, scale) {
  return consonantDegree(nextChordDegree(current, scaleLength, complexity, rng), current, scale);
}

/** A four-chord loop, always starting on the tonic. */
export function generateProgression(scaleLength, complexity = 0.5, rng = Math.random) {
  const chords = [0];
  for (let i = 1; i < 4; i++) {
    chords.push(nextChordDegree(chords[i - 1], scaleLength, complexity, rng));
  }
  return chords;
}

// -- the hook (v11) ---------------------------------------------------------
//
// The v2 harmony was memoryless: every chord change re-rolled the walk and
// overwrote the stored loop, so nothing ever came back and the ear had nothing
// to learn. The hook keeps ONE loop and treats it as material — it establishes
// early, mutates a little at a time, banks the shapes that stick and brings
// them back later. A variant is three parallel arrays, one entry per slot:
//
//   degrees     the chord roots, as scale degrees (mode-correct by construction)
//   inversions  0–2, how many chord tones are rotated an octave up (voicing)
//   extensions  -1/0/+1, a colour nudge on top of the piece's complexity
//   written     only on a written loop: each slot's `{ degree, root, quality }`
//   bars        only where the loop says its lengths: each slot's, or null

/**
 * The memory both the hook and the melody's motif are built on. It keeps a
 * handful of variants, ranked by a deliberately crude salience — how long a
 * shape survived untouched, how hot the section it played under — and draws
 * one back on request. De-duplicating on a caller-supplied key is what stops
 * one shape filling every slot; a `key` is a variant's identity, so storing
 * the same shape twice only ever raises its salience.
 *
 * v12 generalises this out of the v11 hook rather than giving the motif a
 * second, parallel implementation: the ear-worm mechanism is the same
 * mechanism whether what returns is a chord loop or a tune.
 */
export function createVariantBank({ size = 6, clone = (variant) => variant } = {}) {
  let entries = [];
  return {
    get entries() { return entries; },
    get length() { return entries.length; },
    clear() { entries = []; },

    /** Keep `variant` under `key`, dropping the least salient once full. */
    store(key, variant, salience, extra = null) {
      const known = entries.find((entry) => entry.key === key);
      if (known) {
        known.salience = Math.max(known.salience, salience);
        if (extra) Object.assign(known, extra);
        return known;
      }
      const entry = { ...(extra ?? {}), key, variant: clone(variant), salience };
      entries.push(entry);
      if (entries.length > size) {
        let worst = 0;
        for (let i = 1; i < entries.length; i++) {
          if (entries[i].salience < entries[worst].salience) worst = i;
        }
        entries.splice(worst, 1);
      }
      return entry;
    },

    find(predicate) {
      return entries.find(predicate) ?? null;
    },

    /**
     * A weighted draw over everything except what is playing now — recalling
     * the shape already sounding is not a return, so an empty field means no
     * recall this time and the caller carries on.
     */
    recall(currentKey, weight, rng = Math.random) {
      const candidates = entries.filter((entry) => entry.key !== currentKey);
      if (!candidates.length) return null;
      const weights = candidates.map((entry) => Math.max(0.05, weight(entry)));
      const total = weights.reduce((sum, value) => sum + value, 0);
      let r = rng() * total;
      let chosen = candidates[candidates.length - 1];
      for (let i = 0; i < candidates.length; i++) {
        r -= weights[i];
        if (r <= 0) { chosen = candidates[i]; break; }
      }
      return chosen;
    },
  };
}

export const HOOK_MIN_CHORDS = 4;
export const HOOK_MAX_CHORDS = 8;
/** A loop of written chords may be a whole form: twelve bars at a chord a bar. */
export const HOOK_MAX_WRITTEN = 16;

const HOOK_BANK_SIZE = 6;         // ear-worms kept; the least salient is dropped
const HOOK_RECALL_MIN = 4;        // loop passes between recalls, at repetition 1
const HOOK_RECALL_SPAN = 4;       // extra passes the cycle can run to at repetition 0
const HOOK_SNAPSHOT_EVERY = 3;    // passes between bank snapshots
const HOOK_STABLE_TO_BANK = 2;    // passes unmutated that make a variant worth keeping
const HOOK_HOT_INTENSITY = 0.7;   // section intensity that makes a pass worth keeping

const MOTIF_BANK_SIZE = 6;        // cells kept, ranked the same way hooks are
const PHRASE_BARS = 4;            // bars per melodic phrase: statement, two developments, cadence
const MELODY_BAND = 14;           // semitones either side of the octave-4 root the tune may use

/**
 * Establish a hook from the same diatonic walk the engine has always used, so
 * it is in the mode whatever the mode is. Repetition sets the loop LENGTH: a
 * listener asking for repetition gets the tightest four-chord loop, one asking
 * for wander gets eight chords before anything comes round again.
 *
 * v26: a `seed` (harmony.seed — a genre's expanded progression, a UI's own
 * loop) IS the establishment. Its degrees and their colour are taken as given
 * and its length replaces the repetition draw, but the voicing stays the
 * engine's, exactly as it is for a walked loop — which is what leaves
 * mutation, banking and recall to treat a seeded hook as ordinary material
 * rather than as a frozen one.
 */
export function buildHook({
  scaleLength = 5, complexity = 0.5, repetition = 0.5, seed = null, rng = Math.random, scale = null,
} = {}) {
  if (Array.isArray(seed) && seed.length) {
    if (seedIsWritten(seed)) {
      const written = seed.slice(0, CHANGE_SLOTS_MAX);
      return {
        degrees: written.map((slot) => slot.degree),
        inversions: written.map(() => 0),
        // The quality says how wide the chord is; only a hand-set voicing nudges it.
        extensions: written.map(() => 0),
        written: written.map(({ degree, root, quality }) => ({ degree, root, quality })),
        ...(written.some(hasLength) ? { bars: written.map((slot) => (hasLength(slot) ? slot.bars : null)) } : {}),
      };
    }
    const slots = seed.slice(0, HOOK_MAX_CHORDS);
    return {
      degrees: slots.map((slot) => ((slot.degree % scaleLength) + scaleLength) % scaleLength),
      inversions: slots.map(() => 0),
      extensions: slots.map((slot) => clamp(Math.round(slot.extension ?? 0), -1, 1)),
    };
  }
  const span = HOOK_MAX_CHORDS - HOOK_MIN_CHORDS;
  const length = clamp(
    Math.round(HOOK_MIN_CHORDS + (1 - clamp(repetition, 0, 1)) * span),
    HOOK_MIN_CHORDS, HOOK_MAX_CHORDS,
  );
  const degrees = [0];
  while (degrees.length < length) {
    degrees.push(nextHookDegree(degrees[degrees.length - 1], scaleLength, complexity, rng, scale));
  }
  return { degrees, inversions: degrees.map(() => 0), extensions: degrees.map(() => 0) };
}

export function cloneHook(variant) {
  return {
    degrees: [...variant.degrees],
    inversions: [...variant.inversions],
    extensions: [...variant.extensions],
    ...(variant.written ? { written: [...variant.written] } : {}),
    ...(variant.bars ? { bars: [...variant.bars] } : {}),
  };
}

const sameWritten = (a, b) => (a && b
  ? a.degree === b.degree && a.root === b.root && a.quality === b.quality : !a && !b);

/** A variant's identity — what the bank de-duplicates on. */
export function hookKey(variant) {
  return variant.degrees
    .map((degree, i) => `${degree}.${variant.inversions[i]}.${variant.extensions[i]}${
      variant.written ? `.${variant.written[i].root}.${variant.written[i].quality}` : ''}`)
    .join('|');
}

/**
 * How far a variant has travelled from a plain loop, per chord: rotated
 * voicings and colour nudges both count. Busy sections prefer the busy
 * variants, calm sections the plain ones.
 */
export function hookEnergy(variant) {
  let energy = 0;
  for (let i = 0; i < variant.degrees.length; i++) {
    if (variant.inversions[i] > 0) energy += 1;
    energy += Math.abs(variant.extensions[i]);
  }
  return energy / Math.max(1, variant.degrees.length);
}

/**
 * ONE bounded mutation, never more: a voicing swap, a single-chord
 * substitution, or an extension change. Slot 0 keeps its degree — the tonic
 * return is what makes a loop recognisable as a loop — but its voicing and
 * colour are fair game. Every mutation is audible: each branch changes the
 * slot it lands on. Given the `scale`, a substitution never lands on a
 * diminished chord (consonantDegree) — the same draws, a different target.
 *
 * A written loop is never walked out of what was written: its substitution is
 * another of the chords in `loop` (the loop as established), diminished or
 * not, and its colour is the symbol's, so that branch re-voices instead.
 */
export function mutateHook(variant, {
  scaleLength = 5, complexity = 0.5, rng = Math.random, scale = null, loop = null,
} = {}) {
  const next = cloneHook(variant);
  const slot = Math.floor(rng() * next.degrees.length) % next.degrees.length;
  const roll = rng();
  if (roll < 0.35 || (slot === 0 && roll < 0.85)) {
    next.inversions[slot] = (next.inversions[slot] + 1) % 3;
  } else if (next.written) {
    const others = roll < 0.85
      ? (loop?.written ?? variant.written).filter((chord) => !sameWritten(chord, next.written[slot])) : [];
    if (others.length) {
      next.written[slot] = pick(others, rng);
      next.degrees[slot] = next.written[slot].degree;
    } else {
      next.inversions[slot] = (next.inversions[slot] + 1) % 3;
    }
  } else if (roll < 0.85) {
    next.degrees[slot] = nextHookDegree(next.degrees[slot], scaleLength, complexity, rng, scale);
  } else {
    next.extensions[slot] = next.extensions[slot] >= 1 ? -1 : next.extensions[slot] + 1;
  }
  return next;
}

/**
 * One hook slot as the scale degrees to sound: the diatonic stack, coloured by
 * complexity plus the slot's own extension nudge, then rotated into its
 * inversion. Rotating by a whole scale length rather than by semitones is what
 * keeps an inverted voicing inside the mode.
 *
 * v0.0.317: given the `scale`, a ninth that would sit a MINOR ninth over the
 * root is left out — the avoid note no voicing of the chord sounds (phrygian's
 * tonic, aeolian's v, ionian's iii, dorian's ii). Rotated up an inversion it
 * would sound against the bass, which plays the root. The chord keeps its
 * seventh, so the colour still rises with Energy.
 *
 * A written chord (`quality`) is its own stack, whatever the colour, in the
 * seven steps of its own `scale` (chordScale).
 */
export function voiceHookChord(degree, colourAmount = 0.5, {
  inversion = 0, extension = 0, scaleLength = 5, scale = null, quality = null,
} = {}) {
  const written = quality !== null && Object.hasOwn(CHORD_QUALITIES, quality);
  let stack = written ? writtenStack(quality, extension).map((step) => degree + step)
    : buildChord(degree, clamp(colourAmount + extension * 0.3, 0, 1));
  if (Array.isArray(scale) && stack.length > 4 && !written) {
    const semis = (d) => scaleDegreeToMidi(d, scale, 0, 0);
    if ((((semis(stack[4]) - semis(stack[0])) % 12) + 12) % 12 === 1) stack = stack.slice(0, 4);
  }
  const rotation = ((inversion % stack.length) + stack.length) % stack.length;
  return stack
    .map((d, i) => (i < rotation ? d + scaleLength : d))
    .sort((a, b) => a - b);
}

/**
 * An honest name for a chord, from the semitones it actually contains (v14,
 * for the visualiser's bar labels). `rootPc` is the chord's own root pitch
 * class, `semitones` the intervals above it — so the name describes what the
 * ear meets, not what the stack was called when it was built. That matters in
 * the pentatonics and whole tone, where a diatonic "third" is nothing of the
 * kind: stacking scale steps in majorPentatonic gives a sixth chord, and this
 * says so rather than calling it a triad.
 *
 * Only the qualities the engine can actually produce are named; anything else
 * degrades to the root name plus the intervals it could not place, which is
 * still true.
 */
export function nameChord(rootPc, semitones) {
  const root = NOTE_NAMES[((Math.round(rootPc) % 12) + 12) % 12];
  const set = new Set((Array.isArray(semitones) ? semitones : [])
    .map((s) => ((Math.round(s) % 12) + 12) % 12));
  set.delete(0);
  if (!set.size) return `${root}5`;

  const third = set.has(3) ? 'min' : set.has(4) ? 'maj' : null;
  const fifth = set.has(7) ? 'perfect' : set.has(6) ? 'dim' : set.has(8) ? 'aug' : null;
  const seventh = set.has(10) ? 'min' : set.has(11) ? 'maj' : null;
  const sixth = set.has(9) && !seventh;
  const ninth = set.has(2);

  let quality = '';
  // A diminished triad carrying a MINOR seventh is half-diminished, and the
  // seventh degree of every seven-note mode makes one: calling it "dim7" would
  // promise a diminished seventh that is not in the chord, so it reads m7b5.
  if (third === 'min') quality = fifth === 'dim' && seventh !== 'min' ? 'dim' : 'm';
  else if (third === 'maj') quality = fifth === 'aug' ? 'aug' : '';
  else if (set.has(5)) quality = 'sus4';
  else if (ninth) quality = 'sus2';
  else if (set.has(9)) quality = 'm';           // a bare root+sixth reads as its relative minor 7 shape
  else quality = '5';

  let extension = '';
  if (seventh === 'maj') extension = quality === 'm' ? 'maj7' : 'maj7';
  else if (seventh === 'min') extension = '7';
  else if (sixth && quality !== 'sus2' && quality !== 'sus4') extension = '6';
  if (ninth && seventh) extension = seventh === 'maj' ? 'maj9' : '9';
  else if (ninth && !extension && quality !== 'sus2') extension = 'add9';

  // A named fifth that the quality has not already accounted for.
  const tail = fifth === 'dim' && quality !== 'dim' ? 'b5' : fifth === 'aug' && third !== 'maj' ? '#5' : '';
  // A suspension takes its extension in front of it, the way it is written: D9sus4.
  return quality.startsWith('sus')
    ? `${root}${extension}${quality}${tail}`
    : `${root}${quality}${extension}${tail}`;
}

/**
 * The name of a chord as it was written: nameWrittenChord(9, '7b9') is "A7b9".
 * Given the piece's `root` and `mode`, and the numeral's `degree`, it is
 * spelled for that key (spellRoot in written-chords.js).
 */
export function nameWrittenChord(rootPc, quality, { root = null, mode = null, degree = null } = {}) {
  const steps = SCALES[mode];
  const key = root === null || !steps ? {} : { key: pitchClass(root), minor: steps.includes(3) && !steps.includes(4), degree };
  return writtenName(rootPc, quality, key);
}
/** `name` with its root spelled `root` instead. */
const respell = (name, root) => name.replace(/^[A-G]#?/, root);

/**
 * A melodic phrase of 1–2 bars. Note degrees are RELATIVE to the chord root
 * degree, so a stored phrase stays consonant when reused over a different
 * chord. Density runs from about one note per bar to six as complexity rises;
 * positions are drawn from beat starts first and only spill onto offbeats when
 * the phrase is dense or complex.
 */
export function generatePhrase({
  beatsPerBar: barBeats,
  bars = 1,
  complexity = 0.5,
  scaleLength = 5,
  // vary.pitch (v6 amendment 2) raises the passing-note likelihood without
  // touching density; null keeps the complexity-derived value.
  passing = null,
  rng = Math.random,
}) {
  const density = clamp(complexity, 0, 1);
  const passingChance = passing === null || passing === undefined
    ? density * 0.55
    : clamp(passing, 0, 1);
  const notes = [];
  for (let bar = 0; bar < bars; bar++) {
    const downbeats = [];
    for (let b = 0; b < barBeats; b += 1) downbeats.push(b);
    const offbeats = [];
    for (let b = 0.5; b < barBeats; b += 1) offbeats.push(b);
    shuffle(downbeats, rng);
    shuffle(offbeats, rng);

    const wanted = 1 + Math.round(density * 5);
    const count = Math.max(1, Math.min(wanted, downbeats.length + offbeats.length));
    const chosen = [];
    while (chosen.length < count) {
      const preferOff = downbeats.length === 0 || (offbeats.length > 0 && rng() < density * 0.45);
      const source = preferOff && offbeats.length ? offbeats : downbeats;
      if (!source.length) break;
      chosen.push(source.pop());
    }
    chosen.sort((a, b) => a - b);

    let previous = null;
    for (const beat of chosen) {
      let degree;
      if (previous !== null && rng() < passingChance) {
        // passing tone: step to a neighbouring scale degree
        degree = previous + (rng() < 0.5 ? -1 : 1);
      } else {
        // chord tone (root / third / fifth of the stack), sometimes an octave up
        degree = pick([0, 2, 4], rng) + (rng() < 0.25 ? scaleLength : 0);
      }
      degree = Math.round(clamp(degree, -2, scaleLength * 2));
      previous = degree;
      notes.push({
        bar,
        beat,
        degree,
        duration: rng() < 0.3 ? 2 : 1,
        velocity: 0.55 + rng() * 0.35,
      });
    }
  }
  return { bars, notes };
}

// -- the motif (v12) --------------------------------------------------------
//
// A tune is not a stream of well-chosen notes, it is one small idea heard
// again. The motif is that idea: a 3–5 note cell with a fixed rhythm and a
// fixed contour, stated at the top of every phrase and DEVELOPED rather than
// re-rolled — repeated, moved onto another tone of the chord under it, pushed
// off the beat, turned upside down, run backwards. The rhythm is what survives
// every one of those, which is what makes the cell recognisable after it has
// been transposed and inverted.
//
// Degrees are scale steps RELATIVE to the chord root, exactly as phrases have
// always been, so a cell stays consonant wherever the hook takes it.

export const MOTIF_MIN_NOTES = 3;
export const MOTIF_MAX_NOTES = 5;

/** The developments a motif can undergo. `repeat` is the statement itself. */
export const MOTIF_OPS = Object.freeze([
  'repeat', 'transpose', 'displace', 'invert', 'retrograde',
]);

/** Onset spacings a cell is built from, opened up by complexity. */
const MOTIF_GAPS = Object.freeze([
  [1, 1, 1.5, 2],        // calm: crotchets and longer
  [0.5, 1, 1, 1.5],      // middling: a quaver pair inside a walking line
  [0.5, 0.5, 0.75, 1],   // busy: quavers, with the occasional dotted lean
]);

/**
 * Build a cell. Contour comes from one of four shapes so the line has a
 * direction rather than a wander; intervals are scale STEPS, and at most one
 * of them is a leap — stepwise motion is what makes a tune hummable, and a
 * single leap is what stops it being a scale.
 */
export function buildMotif({
  beatsPerBar: barBeats = 4,
  complexity = 0.5,
  scaleLength = 5,
  rng = Math.random,
} = {}) {
  const c = clamp(complexity, 0, 1);
  const wanted = clamp(
    Math.round(MOTIF_MIN_NOTES + c * (MOTIF_MAX_NOTES - MOTIF_MIN_NOTES)),
    MOTIF_MIN_NOTES, MOTIF_MAX_NOTES,
  );
  const gaps = MOTIF_GAPS[c < 0.35 ? 0 : c < 0.7 ? 1 : 2];

  const beats = [0];
  let at = 0;
  for (let i = 1; i < wanted; i++) {
    at += pick(gaps, rng);
    if (at > barBeats - 0.25 + 1e-9) break;
    beats.push(at);
  }
  const count = beats.length;
  const lengths = beats.map((beat, i) => (i + 1 < count
    ? beats[i + 1] - beat
    : clamp(barBeats - beat, 0.5, 2)));

  const shape = pick(['rise', 'fall', 'arch', 'dip'], rng);
  const turn = Math.max(1, Math.floor(count / 2));
  // One leap per cell at most, and only sometimes: a cell of pure steps is a
  // perfectly good tune, a cell of pure leaps is a fanfare nobody can sing.
  const leapAt = rng() < 0.7 ? 1 + (Math.floor(rng() * Math.max(1, count - 1)) % Math.max(1, count - 1)) : -1;
  const steps = [0];
  for (let i = 1; i < count; i++) {
    const up = shape === 'rise' ? 1
      : shape === 'fall' ? -1
        : shape === 'arch' ? (i <= turn ? 1 : -1)
          : (i <= turn ? -1 : 1);
    const size = i === leapAt ? (rng() < 0.35 ? 3 : 2) : 1;
    steps.push(clamp(steps[i - 1] + up * size, -scaleLength, scaleLength * 2));
  }

  return { steps, beats, lengths, shape };
}

export function cloneMotif(motif) {
  return {
    steps: [...motif.steps],
    beats: [...motif.beats],
    lengths: [...motif.lengths],
    shape: motif.shape,
  };
}

/** A cell's identity — pitch shape and rhythm together, which is what an ear keeps. */
export function motifKey(motif) {
  return `${motif.steps.join(',')}|${motif.beats.join(',')}`;
}

/** The chord tone nearest a scale degree, in any octave. Where a phrase lands. */
export function nearestChordTone(degree, scaleLength = 5, tones = [0, 2, 4]) {
  let best = 0;
  let distance = Infinity;
  for (let octave = -2; octave <= 2; octave++) {
    for (const tone of tones) {
      const candidate = tone + octave * scaleLength;
      const away = Math.abs(candidate - degree);
      // A tie resolves towards the home octave: a cadence has two equally near
      // chord tones about as often as not, and the one that keeps the line
      // where it has been singing beats the one an octave away.
      if (away < distance || (away === distance && Math.abs(candidate) < Math.abs(best))) {
        distance = away;
        best = candidate;
      }
    }
  }
  return best;
}

/**
 * One development of a cell. Every branch keeps the rhythm except `displace`,
 * which keeps everything BUT the rhythm's position — between them the ear can
 * always find the cell again.
 *
 * - repeat      the statement, untouched
 * - transpose   the whole cell onto another tone of the chord under it
 * - displace    the same cell, pushed later in the bar
 * - invert      the contour mirrored about its first note
 * - retrograde  the pitches run backwards over the same rhythm
 */
/**
 * The mix of developments a mid-phrase bar draws from when no motif rule
 * names a pool: repetition favours the plain statement, and the less
 * repetition and the more complexity, the more the cell is turned over.
 * Exported so a page seeding a Pool from "what the engine does now" shows
 * exactly these weights.
 */
export function defaultMotifOpWeights(repetition = 0.5, complexity = 0.5) {
  const wander = 1 - repetition;
  return [
    ['repeat', 0.5 + repetition * 0.9],
    ['transpose', 1.1],
    ['displace', 0.3 + wander * 0.5],
    ['invert', (0.12 + wander * 0.5) * (0.4 + complexity)],
    ['retrograde', (0.1 + wander * 0.45) * (0.4 + complexity)],
  ];
}

export function developMotif(motif, op, {
  beatsPerBar: barBeats = 4, scaleLength = 5, rng = Math.random,
} = {}) {
  const cell = cloneMotif(motif);
  if (op === 'transpose') {
    const shift = pick([2, 4, -scaleLength, scaleLength, 2, 4], rng);
    cell.steps = cell.steps.map((step) => step + shift);
    return cell;
  }
  if (op === 'displace') {
    const by = pick([0.5, 1, 0.5], rng);
    const beats = [];
    const steps = [];
    const lengths = [];
    for (let i = 0; i < cell.beats.length; i++) {
      const beat = cell.beats[i] + by;
      if (beat > barBeats - 0.25 + 1e-9) break;
      beats.push(beat);
      steps.push(cell.steps[i]);
      lengths.push(Math.min(cell.lengths[i], barBeats - beat));
    }
    // A displacement that pushed everything off the end is no development at
    // all; the statement is better than silence.
    if (beats.length < 2) return cell;
    cell.beats = beats;
    cell.steps = steps;
    cell.lengths = lengths;
    return cell;
  }
  if (op === 'invert') {
    const pivot = cell.steps[0];
    cell.steps = cell.steps.map((step) => 2 * pivot - step);
    return cell;
  }
  if (op === 'retrograde') {
    cell.steps = [...cell.steps].reverse();
    return cell;
  }
  return cell;
}

// -- the bass groove (v14, craft pass v24) -----------------------------------
//
// The v12 bass drew a bar of rhythm from a density and repeated it. The user's
// verdict on that was blunt: "it's a rhythm instrument, not a low-pitch
// random". So the bass now has a GROOVE — an anchor pulse that never moves,
// one or two syncopation cells that give the section its feel, and a note
// length per step (a bassist's staccato/held mix is half of what makes a line
// recognisable). The groove is stated once per section and DEVELOPED bar to
// bar the way the melody's motif is, rather than re-rolled.
//
// v24 (the second failed verdict, "still definitely the weakest link") is a
// FEEL pass on top of that. The notes were already right; what was missing was
// everything a bassist does between the notes:
//
//  - POCKET.  Timing was the generic ±25 ms per-note humanisation, drawn
//    independently for every note, which reads as drunk rather than deep. A
//    bassist picks ONE relationship to the beat and keeps it all night, so the
//    groove now carries a single lay-back constant every note of the section
//    shares.
//  - ARTICULATION.  The gate table was per ROLE (anchor/pulse/offbeat), so
//    every pulse in a bar was the same length; on a mono track that makes the
//    whole spine either slur or re-strike as one. Grooves now carry an
//    articulation cycle, so which notes ring into the next and which stop short
//    is part of the line's identity.
//  - CONTOUR.  The ghost velocity was 0.42 against a 0.74 pulse — five decibels,
//    which is a slightly quiet note, not a ghost. Ghosts are 0.25 now and the
//    anchor accent is worth hearing.
//  - FILLS.  There were none. A line that never turns around is a loop.
//  - INTERNAL PULSE.  With no kit playing, every non-anchor pulse was an
//    independent coin flip. The bass now supplies its own anchor grid on the
//    same terms it locks to a kick, so a drummerless line still has a spine.
//
// The harmonic contract is untouched: every felt pulse takes the root; the
// fifth and the octave only ever appear between the pulses.

/** Note lengths a groove is built from: the gate a step's span is played at. */
const BASS_FEELS = Object.freeze({
  // Short, springy notes with air between them — the most obviously "played" feel.
  staccato: { anchor: 0.55, pulse: 0.45, offbeat: 0.35 },
  // Long notes that lean into each other; the anchor carries the bar.
  held: { anchor: 0.98, pulse: 0.9, offbeat: 0.6 },
  // A held anchor answered by short offbeats — the classic bass-line shape.
  mixed: { anchor: 0.95, pulse: 0.5, offbeat: 0.35 },
});

export const BASS_FEEL_NAMES = Object.freeze(Object.keys(BASS_FEELS));

/**
 * How a groove spreads its note lengths ACROSS the bar: a multiplier cycle
 * applied to the pulse spine, step by step, on top of the feel's own gate.
 *
 * This is the half of articulation the v14 table could not express. A gate is
 * only ever a fraction of the span to the next note, and on the shipped mono
 * bass a note that reaches the next onset is slurred into it while anything
 * shorter is re-struck and cut at that onset — so a bar whose steps all carry
 * one gate has exactly one articulation, however that gate is tuned. Cycling
 * the multiplier is what makes "long, short, long, short" a thing the line can
 * say, and saying the same one every bar is what makes it the line's identity.
 */
const BASS_ARTICULATIONS = Object.freeze({
  even: [1],                        // the pump: every pulse the same length
  longShort: [1.8, 0.5],            // the dotted lean — ring, clip, ring, clip
  shortLong: [0.5, 1.8],            // the same lean the other way up
  holdOne: [2, 0.55, 0.75, 0.55],   // hold the anchor, clip everything under it
});

export const BASS_ARTICULATION_NAMES = Object.freeze(Object.keys(BASS_ARTICULATIONS));

/**
 * v0.0.316 — the bass's calm floor (owner, 2026-12-15, by ear on v0.0.314:
 * "0% and 4% bring a LOUD, rapidly changing bass, more energetic than 22%").
 * Measured: below the dial's lower knot the groove thinned to its accented
 * anchor alone, so the line's MEAN velocity rose as Energy fell (0.80 at
 * complexity 0.04 against 0.52 at 0.30 on Synthwave) and a 'mixed' feel
 * clipped that one note to a stab. Below BASS_CALM_BELOW the line now plays
 * 'held' (long notes) and quieter, the velocity scaled from BASS_CALM_FLOOR
 * at complexity 0 up to 1 at the threshold (complexity 0.15 is Energy 9%,
 * below every stock genre's and preset's own complexity, the lowest being
 * Techno Tools at 0.175). At and above it nothing changes and no draw moves,
 * so every stream from Energy 9% up is byte-identical.
 */
export const BASS_CALM_BELOW = 0.15;
const BASS_CALM_FLOOR = 0.6;

/** The calm floor's velocity scale at this complexity: 1 at and above the threshold. */
export function bassCalmScale(complexity) {
  const c = clamp(Number.isFinite(Number(complexity)) ? Number(complexity) : 1, 0, 1);
  if (c >= BASS_CALM_BELOW) return 1;
  return BASS_CALM_FLOOR + (1 - BASS_CALM_FLOOR) * (c / BASS_CALM_BELOW);
}

/**
 * 2026-12-18: a CONTINUOUS texture (tracks.texture.continuous, the texture
 * editor's "Continuous" switch): a bed — Far Rain's rain — rather than drifting
 * notes that come and go. Energy decides how often the generated texture
 * strikes, and at Energy 0-4 % a drifting one sounded under half the time
 * (42-62 % of the time on Far Rain); a continuous one never leaves a gap,
 * and below TEXTURE_CALM_BELOW it is QUIETER instead, its velocity scaled
 * from TEXTURE_CALM_FLOOR at complexity 0 up to 1 at the threshold (0.3 is
 * Far Rain's own complexity, Energy 22 %).
 */
export const TEXTURE_CALM_BELOW = 0.3;
const TEXTURE_CALM_FLOOR = 0.55;

/** A continuous texture's velocity scale at this complexity: 1 at and above the threshold. */
export function textureCalmScale(complexity) {
  const c = clamp(Number.isFinite(Number(complexity)) ? Number(complexity) : 1, 0, 1);
  if (c >= TEXTURE_CALM_BELOW) return 1;
  return TEXTURE_CALM_FLOOR + (1 - TEXTURE_CALM_FLOOR) * (c / TEXTURE_CALM_BELOW);
}

/**
 * What each role of note is played at. The gaps between these are the contour:
 * an accent nobody can hear is not an accent, and a ghost note is a bassist's
 * quietest gesture — felt through the fingers, barely present in the mix.
 */
const BASS_VELOCITIES = Object.freeze({
  accent: 0.92,
  pulse: 0.68,
  offbeat: 0.58,
  ghost: 0.25,
  fill: 0.74,
});

/** Where a ghost's velocity has to sit for it to read as one, after shaping. */
export const BASS_GHOST_CEILING = 0.34;

/**
 * The bass's lay-back, in seconds behind the grid at vary.timing 1. A rhythm
 * section is heard as one instrument when the bass sits in a CONSISTENT
 * relationship to the kick — a fraction behind it, all night — so this is a
 * per-groove constant rather than a per-note draw, and it never runs early.
 */
export const BASS_POCKET = 0.022;

/** The shortest note the bass will play, and the shortest bass line worth one. */
const BASS_MIN_NOTE = 0.06;

/**
 * The register the line lives in: E1 to G3. An octave pop off a high chord root
 * would otherwise land in the tune's own register, where it stops sounding like
 * a bass at all.
 */
const BASS_RANGE = Object.freeze({ low: 28, high: 55 });
/** Where a walking line lives: a double bass's lower strings, E1 to B2, with every root in its bottom octave. */
const WALK_RANGE = Object.freeze({ low: 28, high: 47 });

/**
 * v0.0.245 — why a pitched note was chosen: the `source` on a 'note' event,
 * by the track that generates it. Telemetry only: every value is a fact the
 * planner had already decided (no draw is made to name it), so no piece
 * moves. Drum hits carry none. A melody bar played by the arp (call and
 * response) keeps the melody's sources. See docs/engine-v2-contract.md.
 */
export const NOTE_SOURCES = Object.freeze({
  // the chord struck on its span / the half-bar re-attack / the energy octave
  // double of its top voice / silence floor / final bar / a repeat's replay
  // striking again the chord its opening bar sits inside / a chord rhythm's strike
  pad: Object.freeze(['voicing', 'breath', 'double', 'cover', 'closing', 'restrike', 'stab']),
  // groove step by tone / the off-beat lean into the next chord / the root an
  // empty pattern still owes / a beat of a walked chord / its last beat, leading
  // into the next root / its figure's own short note / a short note before a beat /
  // a step of the bass pattern / a hand-sequenced step /
  // floor / final bar
  bass: Object.freeze(['groove-root', 'groove-fifth', 'groove-octave', 'approach', 'owed-root',
    'walk', 'walk-in', 'walk-figure', 'walk-skip', 'walk-ghost', 'walk-triplet', 'walk-answer', 'pattern', 'step', 'cover', 'closing']),
  // a cell note as developed / one a dissonance draw leant off it / a grace
  // note / the phrase-ending chord tone / a hand-sequenced step / floor
  melody: Object.freeze(['motif', 'lean', 'grace', 'cadence', 'step', 'cover']),
  // the figure's step / the phase copy / the additive cell's slot / the
  // energy octave double / a hand-sequenced step / floor
  arp: Object.freeze(['figure', 'phase', 'cell', 'double', 'step', 'cover']),
  // the drift's own draw / a step of its opt-in grid (v0.0.262) / floor
  texture: Object.freeze(['drift', 'step', 'cover']),
  // user-track lines; `live` is any track played by hand (play-along)
  user: Object.freeze(['step']),
  live: Object.freeze(['live']),
});

/** What a walked note is played at: every beat alike, 2 and 4 of 4/4 a little up. */
const BASS_WALK_VELOCITIES = Object.freeze({ beat: 0.72, lift: 0.79, skip: 0.42, ghost: 0.26 });
/** A bass pattern's two levels, a plain step and an accented one, and how much of a step a note holds. */
const BASS_PATTERN = Object.freeze({ plain: 0.7, accent: 0.95, gate: 0.55, bars: 8 });
/** How much of its beat a walked note holds, by feel: clear of the next unless Held. */
const BASS_WALK_GATES = Object.freeze({ staccato: 0.5, mixed: 0.85, held: 0.98 });

/** The turnaround: which bar of a section may carry a fill, and how often. */
const BASS_FILL_CYCLE = 8;
const BASS_FILL_CHANCE = 0.7;

/** v0.0.316: how often (groove bars) the line may be re-drawn by Change. */
const BASS_REDRAW_BARS = 16;

/**
 * v0.0.316: the chance a groove is re-drawn at a BASS_REDRAW_BARS boundary,
 * from the bass's randomness: 0 at or below 0.15 (the Change dial's first
 * step above Never), rising linearly to 0.6 at 0.85 (Change 100%).
 */
export function bassRedrawChance(randomness) {
  const r = clamp(Number(randomness) || 0, 0, 1);
  return r <= 0.15 ? 0 : clamp(((r - 0.15) / 0.7) * 0.6, 0, 0.6);
}

/**
 * One groove's pocket: the seconds every note of the line sits behind its grid
 * position. `amount` is the track's timing vary — at 0 the bass is machine-tight
 * (the user asked for no humanisation and gets none), and everywhere above it
 * the line leans back by a groove-constant few milliseconds.
 */
export function bassPocketSeconds(amount = 0, rng = Math.random) {
  const depth = clamp(Number(amount) || 0, 0, 1);
  return clamp(BASS_POCKET * depth * (0.6 + rng() * 0.8), 0, BASS_POCKET);
}

/**
 * Offbeat placements a groove syncopates on, as a fraction of the pulse that
 * carries them. Every cell is a real rhythmic figure rather than a random
 * offbeat: the "and" of the beat, the push into the next one, the two-note
 * pickup.
 */
const BASS_CELLS = Object.freeze([
  [0.5],            // the and
  [0.75],           // the push, late into the next pulse
  [0.5, 0.75],      // a two-note pickup
  [0.25, 0.75],     // a syncopated pair straddling the beat
]);

/** v0.0.203: the cells by name, index for index — what the groove rule calls them. */
export const BASS_CELL_NAMES = GROOVE_RULE_CELLS;

export const BASS_GROOVE_OPS = Object.freeze([
  'state', 'ghost', 'push', 'simplify', 'double', 'fill',
]);

/**
 * A groove for the section that is starting. `starts` are the bar's felt
 * pulses; `lowLane` (optional) are the beats percussion's low lane is hitting,
 * which the groove locks onto where it can — a bass and a kick that agree on
 * their onsets are heard as one instrument, which is the whole point of a
 * rhythm section.
 */
export function buildBassGroove({
  starts = [0, 1, 2, 3], beats = 4, intensity = 0.5, complexity = 0.5,
  lowLane = null, densityScale = 1, timingVary = 0, rng = Math.random, choice = null,
} = {}) {
  // v0.0.203: `choice` is the groove rule's Now (or a pool draw) — any field it
  // names REPLACES the draw for that field, and every draw is still made, so
  // the rest of the stream is the one the engine would have drawn anyway. The
  // realised four choices come back as `groove.choice`, which is what the
  // rule's Now reads and what the recipe names.
  const want = choice && typeof choice === 'object' ? choice : {};
  // v21 densityScale (0–2) is the track's own density param: it multiplies the
  // rate the groove was going to have, and 1 leaves it exactly where it was.
  const scale = Number.isFinite(Number(densityScale)) ? clamp(Number(densityScale), 0, 2) : 1;
  const density = clamp(
    (0.2 + clamp(intensity, 0, 1) * 0.5 + clamp(complexity, 0, 1) * 0.3) * scale, 0, 1,
  );
  const drawnFeel = pick(
    density < 0.45 ? ['held', 'mixed'] : density < 0.75 ? ['mixed', 'staccato', 'held'] : ['staccato', 'mixed'],
    rng,
  );
  // The calm floor (BASS_CALM_BELOW): the draw is still made, so the stream
  // is unchanged; only the feel it lands on is held.
  const calm = clamp(complexity, 0, 1) < BASS_CALM_BELOW;
  const feelName = BASS_FEELS[want.feel] ? want.feel : calm ? 'held' : drawnFeel;
  const gates = BASS_FEELS[feelName];
  const drawnArticulation = pick(
    density < 0.4 ? ['holdOne', 'longShort'] : ['longShort', 'shortLong', 'holdOne', 'even'], rng,
  );
  const articulationName = BASS_ARTICULATIONS[want.articulation] ? want.articulation : drawnArticulation;
  const articulation = BASS_ARTICULATIONS[articulationName];
  const pocket = bassPocketSeconds(timingVary, rng);

  // v24: the anchor grid the groove is built against. With a kit playing it is
  // the kick's own onsets, which is what makes the two read as one instrument;
  // with no kit it is a stride through the bar's felt pulses, drawn once. Either
  // way the line has a spine it keeps, instead of an independent coin flip on
  // every beat, which is what a drummerless bass used to be.
  // v0.0.203: anchor 'own' is the rule saying "keep your own stride even with
  // a kit playing" — the lock is the default ('kick'), as it always was.
  const anchorName = want.anchor === 'own' ? 'own' : 'kick';
  const locked = anchorName === 'kick' && Array.isArray(lowLane) && lowLane.length ? lowLane : null;
  const stride = density > 0.66 ? 1 : density > 0.4 ? 2 : 2 + Math.floor(rng() * 2);
  const anchors = locked ?? starts.filter((_, i) => i % stride === 0);
  const near = (beat) => anchors.some((hit) => Math.abs(hit - beat) < 0.13);

  // The anchor: root, accented, the thing the ear counts from. It sits on the
  // downbeat unless the kick does not — a groove whose first low hit is the
  // second pulse anchors there instead, which is what locking to the low lane
  // means when the pattern is not four-on-the-floor.
  const anchorAt = !near(starts[0] ?? 0)
    ? starts.find((start) => near(start)) ?? starts[0] ?? 0
    : starts[0] ?? 0;
  const steps = [{ beat: anchorAt, tone: 'root', gate: gates.anchor, accent: true }];
  if (anchorAt !== (starts[0] ?? 0)) {
    // The bar still owes its downbeat a root; it just is not the accent.
    steps.push({ beat: starts[0] ?? 0, tone: 'root', gate: gates.pulse, accent: false });
  }

  for (let i = 1; i < starts.length; i++) {
    // v14: when percussion is playing, its low lane IS the bass's grid — every
    // pulse the kick lands on is taken, so the two are heard as one instrument.
    // Away from the anchor grid it is a density draw, and a thinner one than
    // v14's: a pulse the line DOESN'T take is where a bass line breathes, and
    // the shipped bass took nearly all of them.
    //
    // v0.0.99, Energy redesign stage 1a (his Techno-at-0% report, measured):
    // an unconditional kick-lock meant a four-on-the-floor kit forced the
    // bass onto EVERY pulse at any Energy — the one line Energy could not
    // thin. Below the dial's midpoint the lock loosens with complexity (the
    // accented anchor itself never goes; this is the pulses after it), and
    // from 0.5 up the chance is exactly the old 1, so everything at or above
    // the midpoint — including the frozen references there — is untouched.
    // The rng draw count is unchanged either way, so streams above the
    // midpoint stay byte-identical.
    const c = clamp(complexity, 0, 1);
    const kickLock = c >= 0.5 ? 1 : 0.55 + 0.9 * c;
    const chance = near(starts[i]) ? kickLock : density * 0.55;
    if (rng() < chance) {
      steps.push({ beat: starts[i], tone: 'root', gate: gates.pulse, accent: false });
    }
  }

  // The articulation cycle runs over the pulse spine in the order it is played,
  // so the same step of the line is the same length every bar it is stated.
  const spine = sortGroove(steps);
  spine.forEach((step, i) => {
    step.gate = clamp(step.gate * articulation[i % articulation.length], 0.12, 1);
  });

  // Syncopation: one cell, hung off a pulse, plus a second when the section is
  // busy enough to carry it. Off-pulse notes are where the fifth and octave
  // live, so the root discipline survives every one of them.
  //
  // v0.0.105, Energy stage 1b (his ruling on the 0% residue): the first cell
  // used to be UNCONDITIONAL, which made the line's off-pulse articulation —
  // the acid figure on a Techno bass — immune to the Energy dial entirely.
  // "0% would remove the acid articulation if 4 to the floor is genre-
  // defining": below the midpoint the cell now fades with complexity and is
  // GONE at the bottom, while the anchors keep the genre's identity. From
  // 0.5 up nothing changes and no extra rng draw is made, so every stream
  // at or above the midpoint stays byte-identical to the previous build.
  const cellComplexity = clamp(complexity, 0, 1);
  const baseCell = cellComplexity >= 0.5 ? 1 : rng() < cellComplexity * 1.9 ? 1 : 0;
  const cells = baseCell + (density > 0.6 && rng() < density ? 1 : 0);
  // v0.0.203: a rule's cells name the figure each hung cell takes, in order
  // (cycling); an EMPTY list is "no syncopation" and hangs none. The count
  // and every draw stay the engine's, so only the figure moves.
  const wantCells = Array.isArray(want.cells) ? want.cells.filter((name) => BASS_CELL_NAMES.includes(name)) : null;
  const cellNames = [];
  for (let c = 0; c < cells; c++) {
    const drawnCell = pick(BASS_CELL_NAMES, rng);
    if (wantCells && !wantCells.length) {
      // Consume the pulse draw this cell would have made; its notes' own
      // draws are skipped with them (only ever under a rule).
      rng();
      continue;
    }
    const cellName = wantCells ? wantCells[c % wantCells.length] : drawnCell;
    cellNames.push(cellName);
    const cell = BASS_CELLS[BASS_CELL_NAMES.indexOf(cellName)];
    const pulse = starts[1 + (Math.floor(rng() * Math.max(1, starts.length - 1)) % Math.max(1, starts.length - 1))]
      ?? starts[0];
    for (const offset of cell) {
      const beat = pulse + offset;
      if (beat >= beats - 1e-9) continue;
      if (spine.some((step) => Math.abs(step.beat - beat) < 1e-9)) continue;
      spine.push({
        beat,
        tone: rng() < 0.65 ? 'fifth' : 'octave',
        gate: gates.offbeat,
        accent: false,
        ghost: rng() < 0.4,
      });
    }
  }

  // v0.0.114, Energy stage 2c — "Bass would likely follow kick, with
  // incidentals": above 0.75 the line takes the kick's OFF-pulse onsets too
  // (a doubled floor puts kicks between the pulses, and at the top the two
  // instruments read as one), each with a chance rising from 0 at 0.75 to
  // 0.9 at full. Drawn only at or above 0.75, so every stream below keeps
  // its exact old draws.
  if (locked && cellComplexity >= 0.75) {
    for (const onset of locked) {
      if (starts.some((start) => Math.abs(start - onset) < 0.13)) continue;
      if (onset >= beats - 1e-9) continue;
      if (spine.some((step) => Math.abs(step.beat - onset) < 1e-9)) continue;
      if (rng() < (cellComplexity - 0.75) * 3.6) {
        spine.push({
          beat: onset,
          tone: rng() < 0.5 ? 'root' : 'octave',
          gate: clamp(gates.pulse * 0.8, 0.12, 1),
          accent: false,
        });
      }
    }
  }

  // The phrase ending. Whatever the line's last note of the bar is, it commits
  // to one of the two things a bassist does into a change: a held groove rings
  // across the barline and lets the mono glide carry the root over, anything
  // shorter lifts off it so the next downbeat lands in air. Doing neither is
  // what made every bar of the shipped line the same shape as the one before.
  const sorted = sortGroove(spine);
  const tail = sorted[sorted.length - 1];
  if (tail) tail.gate = feelName === 'held' ? 1 : Math.min(tail.gate ?? 0.9, 0.45);

  return {
    feel: feelName,
    beats,
    pocket,
    steps: sorted,
    // A rule's named figures are reported as named, even on a statement too
    // quiet to hang any: the count is the engine's, the figures are the rule's.
    choice: {
      feel: feelName,
      articulation: articulationName,
      anchor: anchorName,
      cells: wantCells && wantCells.length ? wantCells.slice() : cellNames,
    },
  };
}

const sortGroove = (steps) => steps.slice().sort((a, b) => a.beat - b.beat);

/**
 * Which development a bar of the groove states. Bar 0 of every four-bar cycle
 * is the groove itself — a line nobody ever hears plain is not a groove — and
 * `variation` (the bass's randomness) decides how far the others stray:
 * whether the bar varies at all, which way, and whether it simply says again
 * what the bar before said, because a development stated twice is the one the
 * ear actually catches.
 *
 * All four draws are made whatever the variation is — the rule the register
 * wander already follows: the dial changes the LINE, not the position every
 * later draw in the bar takes in the stream. At variation 0 the groove is
 * stated every bar, so a frozen bass is frozen bar for bar.
 *
 * v24 adds the turnaround. A fill only ever lands on the last bar of an
 * eight-bar count, which is also why it can never fall in the opening bars of a
 * section: the ear has to have learnt the line before a fill can be heard as
 * leaving it. `intensity` scales how often, so a quiet section barely fills at
 * all, and a fill is never said twice running.
 */
export function bassGrooveOp(
  barInCycle, variation = 0.5, rng = Math.random, previousOp = 'state', intensity = 0.5,
) {
  const roll = rng();
  const again = rng();
  const choice = rng();
  const turnaround = rng();
  if (barInCycle % 4 === 0 || variation <= 0) return 'state';
  if (barInCycle % BASS_FILL_CYCLE === BASS_FILL_CYCLE - 1
    && turnaround < clamp(intensity, 0, 1) * BASS_FILL_CHANCE) return 'fill';
  if (previousOp !== 'state' && previousOp !== 'fill'
    && again < 0.25 + (1 - variation) * 0.45) return previousOp;
  if (roll >= variation * 0.6) return 'state';
  const weights = [
    ['ghost', 1.2],
    ['push', 0.8],
    ['simplify', 0.7],
    ['double', 0.6],
  ];
  const total = weights.reduce((sum, [, weight]) => sum + weight, 0);
  let r = choice * total;
  for (const [op, weight] of weights) {
    r -= weight;
    if (r <= 0) return op;
  }
  return 'state';
}

// -- song structure ---------------------------------------------------------

const WAVES_PERIOD = 16;
const BUILD_BARS = 32;
const BUILD_RELEASE_BARS = 8;

// v0.0.202: exported (deep-frozen) so the page can SHOW a preset's blocks
// bar by bar and a person can take one over as Custom from exactly what was
// playing — the preset is no longer decided in secret.
export const PRESET_BLOCKS = Object.freeze({
  abab: Object.freeze([
    Object.freeze({ label: 'A', bars: 8, intensity: 0.4 }),
    Object.freeze({ label: 'B', bars: 8, intensity: 0.7 }),
  ]),
  journey: Object.freeze([
    Object.freeze({ label: 'A', bars: 8, intensity: 0.35 }),
    Object.freeze({ label: 'A', bars: 8, intensity: 0.45 }),
    Object.freeze({ label: 'B', bars: 8, intensity: 0.65 }),
    Object.freeze({ label: 'A', bars: 8, intensity: 0.45 }),
    Object.freeze({ label: 'C', bars: 8, intensity: 0.8 }),
    Object.freeze({ label: 'B', bars: 8, intensity: 0.6 }),
  ]),
});

/**
 * v0.0.202: the blocks a resolved preset plays, as plain copies — the
 * preset's own for abab / journey, the person's for custom, and null for the
 * shapeless presets (drone, waves, build), which are curves, not blocks.
 */
export function structureBlocksFor(preset, customStructure = []) {
  const blocks = preset === 'custom' ? customStructure : PRESET_BLOCKS[preset];
  if (!Array.isArray(blocks) || !blocks.length) return null;
  return blocks.map((block) => ({ ...block }));
}

/**
 * Which preset actually plays. 'auto' picks from complexity; 'custom' with no
 * usable blocks degrades to that same auto choice rather than going silent.
 */
export function resolveStructure(structure, complexity = 0.5, customStructure = []) {
  const c = clamp(Number.isFinite(Number(complexity)) ? Number(complexity) : 0.5, 0, 1);
  const auto = c < 0.33 ? 'drone' : c < 0.55 ? 'waves' : c < 0.75 ? 'abab' : 'journey';
  if (structure === 'custom') {
    return Array.isArray(customStructure) && customStructure.length ? 'custom' : auto;
  }
  if (typeof structure !== 'string' || !STRUCTURES.includes(structure) || structure === 'auto') {
    return auto;
  }
  return structure;
}

/**
 * The section in force during `bar` (0-based, counted from the moment the
 * structure was last (re)started). Pure, so the sequencing is unit-testable.
 */
export function sectionAtBar(preset, bar, customStructure = []) {
  const index = Math.max(0, Math.floor(Number(bar) || 0));
  if (preset === 'drone') return { label: 'A', intensity: 0.35 };
  if (preset === 'waves') {
    const phase = (index % WAVES_PERIOD) / WAVES_PERIOD;
    return { label: 'A', intensity: round3(0.5 - 0.25 * Math.cos(2 * Math.PI * phase)) };
  }
  if (preset === 'build') {
    const b = index % (BUILD_BARS + BUILD_RELEASE_BARS);
    if (b < BUILD_BARS) {
      return { label: 'A', intensity: round3(0.2 + 0.65 * (b / (BUILD_BARS - 1))) };
    }
    const t = (b - BUILD_BARS + 1) / BUILD_RELEASE_BARS;
    return { label: 'B', intensity: round3(0.85 - 0.55 * t) };
  }
  const blocks = preset === 'custom' ? customStructure : PRESET_BLOCKS[preset];
  if (!Array.isArray(blocks) || !blocks.length) return { label: 'A', intensity: 0.35 };
  const total = blocks.reduce((sum, block) => sum + block.bars, 0);
  let pos = index % total;
  for (const block of blocks) {
    if (pos < block.bars) {
      // v0.0.73: the per-track map travels with the section, so whoever is
      // deciding whether a track sounds can see what THIS block asked for.
      return { label: block.label, title: block.title || '', intensity: block.intensity, tracks: block.tracks || {} };
    }
    pos -= block.bars;
  }
  return { label: blocks[0].label, title: blocks[0].title || '', intensity: blocks[0].intensity, tracks: blocks[0].tracks || {} };
}

/**
 * Which 'auto' tracks play at this section intensity and complexity. The
 * thresholds rise along TRACK_ORDER, so the active set is always a prefix of
 * it: pad first, arp and percussion last to join.
 */
/**
 * v14 retune: at the shipped defaults the old ladder never reached percussion
 * at all — complexity 0.5 under `waves` tops out at energy 0.64, short of the
 * 0.78 it used to ask for — so the kit the user likes best simply never
 * arrived. The top of the ladder is pulled down to fit inside the range the
 * defaults actually cover, and the rest is spread evenly beneath it. The order
 * is unchanged: pad first, percussion still last in.
 */
// v0.0.198: exported so a UI can show a track's floor default — the value an
// unset per-track override falls back to (see sanitiseTracks, autoThresholdFor).
export const AUTO_THRESHOLDS = Object.freeze(Object.fromEntries(
  TRACK_REGISTRY.map((track) => [track.id, track.autoThreshold]),
));

/** A track's place on the ladder, from the floor's own table. */
const floorAutoThreshold = (name) => AUTO_THRESHOLDS[name];

/**
 * `tracks` and `thresholdFor` default to the floor, so every existing caller
 * asks the same question of the same six; an engine passes its own list and
 * its own threshold accessor so a user track can join the ladder.
 */
export function autoActiveTracks(intensity = 0.5, complexity = 0.5,
  tracks = TRACK_ORDER, thresholdFor = floorAutoThreshold) {
  const energy = ladderEnergy(intensity, complexity);
  return tracks.filter((name) => energy >= thresholdFor(name));
}

/**
 * The energy the auto ladder reads: section intensity and complexity blended.
 * Exported (open question 50) so the genre compiler can ask how high a drawn
 * piece's arc ever climbs without a second copy of the blend.
 */
export function ladderEnergy(intensity = 0.5, complexity = 0.5) {
  return 0.55 * clamp(Number(intensity) || 0, 0, 1) + 0.45 * clamp(Number(complexity) || 0, 0, 1);
}

// -- the silence floor (v14) ------------------------------------------------
//
// The defect the user reported: at the shipped defaults the piece can fall
// silent for whole bars at a time — the pad takes one of its v11 breathing
// rests while the texture happens to be below its activation threshold, and
// nothing at all is left sounding. The engine's own guard is in beginBar; the
// two predicates below are the same question asked of a RECORDING, so the
// property can be checked from outside without reaching into engine state.

/**
 * How many bars of the log a note is audible in. `notes` are 'note' events
 * ({ time, duration }); `bars` are 'bar' events ({ bar, time }). The final bar
 * is not judged: nothing has told us when it ends.
 */
export function silentBars(notes, bars) {
  const list = Array.isArray(bars) ? bars.filter((b) => b && Number.isFinite(b.time)) : [];
  const sounds = Array.isArray(notes) ? notes.filter((n) => n && Number.isFinite(n.time)) : [];
  const silent = [];
  for (let i = 0; i + 1 < list.length; i++) {
    const from = list[i].time;
    const to = list[i + 1].time;
    const heard = sounds.some((note) => note.time < to - 1e-9
      && note.time + Math.max(0, Number(note.duration) || 0) > from + 1e-9);
    if (!heard) silent.push(list[i].bar ?? i);
  }
  return silent;
}

/** The longest stretch of consecutive silent bars in a recording. */
export function longestSilentRun(notes, bars) {
  const silent = new Set(silentBars(notes, bars));
  let longest = 0;
  let run = 0;
  const list = Array.isArray(bars) ? bars : [];
  for (let i = 0; i + 1 < list.length; i++) {
    if (silent.has(list[i].bar ?? i)) {
      run += 1;
      if (run > longest) longest = run;
    } else {
      run = 0;
    }
  }
  return longest;
}

/**
 * The property the v14 defect asks for: a piece that never falls audibly
 * silent. `maxSilentBars` is the tolerance — 0 for "something is always
 * sounding", 1 for the single bar of breath a solo pad is allowed.
 */
export function isContinuouslyAudible(notes, bars, { maxSilentBars = 0 } = {}) {
  return longestSilentRun(notes, bars) <= Math.max(0, maxSilentBars);
}

// -- arpeggiator ------------------------------------------------------------

/** The arp's register: every arp note is FOLDED into it (foldIntoRange). */
export const ARP_LOW = 36;
export const ARP_HIGH = 96;

/** Pattern/rate/octaves/density the arp uses in `mode: 'auto'`. */
export function autoArpSettings(complexity = 0.5) {
  const c = clamp(Number(complexity) || 0, 0, 1);
  return {
    mode: 'auto',
    pattern: c < 0.35 ? 'up' : c < 0.65 ? 'updown' : c < 0.85 ? 'down' : 'random',
    rate: c < 0.3 ? '1/4' : c < 0.55 ? '1/8' : c < 0.8 ? '1/8T' : '1/16',
    octaves: c < 0.4 ? 1 : c < 0.75 ? 2 : 3,
    density: round3(0.3 + c * 0.55),
  };
}

/**
 * The note order the arp walks. 'random' returns the plain ascending pool and
 * the caller draws from it; 'updown' folds back without repeating the top and
 * bottom notes.
 */
export function buildArpSequence(chordMidis, pattern = 'up', octaves = 1) {
  const base = Array.from(new Set(chordMidis)).sort((a, b) => a - b);
  if (!base.length) return [];
  const span = clamp(Math.round(octaves) || 1, 1, 3);
  const pool = [];
  for (let o = 0; o < span; o++) {
    for (const midi of base) pool.push(midi + 12 * o);
  }
  if (pattern === 'down') return pool.slice().reverse();
  if (pattern === 'updown') {
    if (pool.length < 3) return pool.slice();
    return pool.concat(pool.slice(1, -1).reverse());
  }
  return pool;
}

/**
 * One bar of ambient percussion: a soft low pulse near the bar start, at most
 * one more low later in the bar, and a couple of mid/high accents. Never a
 * groove — the hit count is capped at five however dense things get.
 */
export function generatePercussionPattern({
  pulses = [1, 1, 1, 1], density = 0.5, rng = Math.random, complexity = null,
} = {}) {
  const d = clamp(Number(density) || 0, 0, 1);
  const count = Array.isArray(pulses) && pulses.length ? pulses.length : 4;
  // v0.0.108, Energy 1c for the AUTO kit — his ladder, verbatim: "A kit can
  // arrive very gently — a ride first, then soft kicks, rim shots or brushes
  // at low energy." Below the midpoint the kick-anchor yields (a gentle bar
  // opens on the ride, not the kick), every velocity scales down, and a soft
  // ride tick becomes the low-Energy anchor instead. At 0.5 and above every
  // factor is 1 and NO extra rng draw is made, so upper streams — and the
  // frozen references there — are byte-identical to the previous build.
  // `null` complexity (a caller predating the ladder) means NO ladder at
  // either end: the exact legacy pattern, draw for draw.
  const c = complexity === null || !Number.isFinite(Number(complexity))
    ? null
    : clamp(Number(complexity), 0, 1);
  const soft = c !== null && c < 0.5;
  const kickYield = soft ? 0.35 + 1.3 * c : 1;
  const velocityScale = soft ? 0.6 + 0.8 * c : 1;
  const hits = [];
  if (rng() < (0.55 + d * 0.4) * kickYield) {
    hits.push({ pulse: 0, offset: rng() * 0.05, kind: 'low', velocity: round3((0.55 + rng() * 0.25) * velocityScale) });
  }
  if (count > 2 && rng() < d * 0.55 * kickYield) {
    hits.push({
      pulse: 1 + Math.floor(rng() * (count - 1)),
      offset: rng() * 0.05,
      kind: 'low',
      velocity: round3((0.35 + rng() * 0.2) * velocityScale),
    });
  }
  const accents = Math.round(d * 3);
  for (let i = 0; i < accents; i++) {
    if (rng() > 0.35 + d * 0.5) continue;
    hits.push({
      pulse: Math.floor(rng() * count) % count,
      offset: rng() * 0.5,
      kind: rng() < 0.45 ? 'mid' : 'high',
      velocity: round3((0.25 + rng() * 0.35) * velocityScale),
    });
  }
  // The ride that arrives before the kicks: only drawn below the midpoint,
  // so streams at or above it never see these calls.
  if (soft && rng() < 0.75 - c) {
    hits.push({
      pulse: 0,
      offset: rng() * 0.1,
      kind: 'high',
      velocity: round3((0.2 + rng() * 0.15) * velocityScale),
    });
  }
  // v0.0.112, Energy stage 2a — "drum fills all over the place" at the top:
  // from 0.75 a fill runs into the barline, more often the higher the dial,
  // crescendoing mid/high strokes on the bar's last pulse. Drawn only at or
  // above 0.75, so everything in [0.5, 0.75) keeps its exact old stream.
  if (c !== null && c >= 0.75 && rng() < (c - 0.7) * 2.4) {
    const strokes = 2 + Math.floor(rng() * 3); // 2–4 strokes
    for (let s = 0; s < strokes; s++) {
      const back = (strokes - s) / strokes;
      hits.push({
        pulse: count - 1,
        offset: 1 - back * 0.9,
        kind: rng() < 0.6 ? 'mid' : 'high',
        velocity: round3(clamp(0.3 + (1 - back) * 0.45, 0.05, 1)),
      });
    }
  }
  hits.sort((a, b) => a.pulse - b.pulse || a.offset - b.offset);
  return hits;
}

// ---------------------------------------------------------------------------
// 4. Fallback voices + audio graph
// ---------------------------------------------------------------------------

const LOOKAHEAD = 0.12;         // seconds of audio scheduled ahead of the clock (visible tab)
const LOOKAHEAD_HIDDEN = 2.5;   // hidden tabs clamp timers to >=1 s, so stay well ahead
const LEAD_MAX = 1;              // …and as far ahead as a busy device can push it (see tick)
const LEAD_HOLD = 60;            // seconds without a late wake before it comes back
const LATE_PLAY = 0.06;          // a note this far behind is still played, a hair late
const RESYNC_GAP = 8;            // behind by more than a busy device explains (sleep) → resync
const TICK_MS = 25;             // scheduler wake-up interval, at its busiest
const TICK_HOLD_MS = 500;       // the longest a visible tab sleeps between wakes
const TICK_HIDDEN_MS = 500;     // a hidden one wakes this often: 2.5 s ahead, it has 2 s to spare
const ASK_AGAIN_MS = 2000;      // a context that stops again this soon is not asked back
// Safari can leave ctx.resume() pending forever, or answer it and play nothing.
// A context is given this long to start its clock, and SLOW_START_MS where none
// has yet on this page: a cold device, or headphones far away.
const RESUME_TIMEOUT_MS = 700;
const SLOW_START_MS = 2000;
const CLOSE_MS = 250;
const CANCEL_TAIL = 12.5;       // max patch release (12 s) + margin; live-note prune window
const NOTE_RATE_WINDOW = 20;    // seconds of onset history behind getStats().notesPerMin
const NODES_PER_TRACK = 6;      // input, tone, dry, reverb send, delay send, analyser
const NODES_PER_NOTE = 6;       // sources + filter + amp + panner, averaged over the library
const FADE_OUT = 0.5;        // stop() fade — the master's AND every sounding note's
// 2026-12-15: how long a pad chord the piece ends early takes to release — at
// the closing bar, a key change, a repeat coming round, a Jam chord change.
// It used to go through the 50 ms cancel fade: no click, but on a sustained
// chord a cut all the same, and with a slow-attack pad (Far Rain's: 5 s) the
// chord replacing it was still near silence, so the owner heard "one chord
// cuts out abruptly" early in Finish's fade. −80 dB over 3 s is ~2.7 dB per
// 100 ms: a release, heard as the old chord giving way to the new one.
const PAD_RELEASE = 3;
/**
 * 2026-12-18: how long a MONO track's note takes to leave when the next one
 * re-strikes over it (releaseMono), and how long the notes still sounding when
 * Play is pressed during an ending take to go. Both went through the voices'
 * 50 ms cancel — no click, but the old note stopped dead under the new one,
 * the "nothing may stop instantaneously while it is sounding" rule. The
 * hand-over is a short exponential crossfade: −80 dB over 0.5 s is 16 dB per
 * 100 ms, and the old note is ~16 dB down 100 ms in, under the new note's
 * attack, so the line still reads as one note at a time. 0.3 s (27 dB per
 * 100 ms) was tried first and measured too fast: the fade stacks on the
 * voice's own decay, and Lofi's sub bass fell 33-36 dB per 100 ms in the
 * finish-outro drive, over its 30 dB law. At 0.5 s the same notes pass.
 */
export const MONO_HANDOVER_FADE = 0.5;
/**
 * The same hand-over on the texture track. Its whistle (texture/call) falls
 * 15.9 dB per 100 ms on its own, and 0.5 s on top of that made 32 dB per
 * 100 ms, over the 30 dB law; 0.75 s makes 26.6 (STEAL_FADE's measurement,
 * below). A texture is a wash, so the longer overlap does not blur a line.
 */
export const MONO_HANDOVER_FADE_TEXTURE = 0.75;
/** How long the note a mono track replaces takes to leave, by the voice family it plays. */
export const monoHandoverFade = (family) => (family === 'texture' ? MONO_HANDOVER_FADE_TEXTURE : MONO_HANDOVER_FADE);
/**
 * 2026-12-18: the fade a note STOLEN by the power budget (stealForBudget)
 * leaves over, when it is sounding by the time the new note needs its room.
 * It used the voices' 50 ms cancel, a cut. A steal frees power, so a longer
 * fade costs polyphony: a stolen note keeps rendering for the fade while it is
 * already off the budget's books. Measured (120 s at Energy 100 %, the eco
 * 8-note and low 14-note caps, six genres): most steals take a note that is
 * still QUEUED, which never sounded and is silenced at once whatever this is;
 * sounding steals run at 0.01-0.31 a second, so at 0.5 s the cap is exceeded
 * by 0.15 notes on average (0.02 at 50 ms; it grows in proportion, ~0.23 at
 * 0.75 s), and the worst instant over the cap is the same at every fade (+1
 * to +5: a burst of steals at one onset). So the fade is set by the law, not
 * by power: no sounding note may fall more than 30 dB in 100 ms
 * (tests/onset-render.mjs renders it on every voice). The mono hand-over's
 * 0.5 s (16 dB per 100 ms) failed it on texture/call, a whistle that falls
 * 15.9 dB per 100 ms on its own where it was stolen: 32 dB. 0.75 s is 10.7 dB
 * per 100 ms, 26.6 there.
 */
export const STEAL_FADE = 0.75;
/**
 * 2026-12-18: the fade a key the player lets go of leaves over (noteOff). It
 * used the voices' 50 ms cancel, so a held chord vanished at the key-up; a
 * release is what ends a note the player is sounding. The steal's 0.75 s, for
 * the same measured reason (10.7 dB per 100 ms leaves room under the 30 dB
 * law for a voice's own fall), and short enough that a line played legato on
 * the keys does not smear.
 */
export const KEY_RELEASE_FADE = 0.75;
const FADE_IN = 1.2;         // start() fade
const FINISH_FADE = 8;       // finish() default outro fade
const FINISH_FADE_RANGE = [1, 30];
const ENDING_RING = 1.5;     // how long a written ending's last chord rings before the fade
const FINISH_TAIL = 0.6;     // reverb/delay allowance after the outro fade
const SILENCE = 0.0001;      // exponential ramps cannot reach zero
// 2026-10-30: how long pause() takes to fade the mix out before it suspends,
// and resume() to bring it back. Short enough to feel instant on the button.
const PAUSE_FADE = 0.06;

/**
 * Freeze a param at the value it HAS at `at`, dropping whatever was scheduled
 * after. cancelAndHoldAtTime where it exists; elsewhere the cancel anchored at
 * the value read now, which is exact when `at` is now (one render quantum at
 * worst) — never use the fallback with a future `at`.
 */
function holdParam(param, at) {
  if (typeof param.cancelAndHoldAtTime === 'function') {
    param.cancelAndHoldAtTime(at);
  } else {
    param.cancelScheduledValues(at);
    param.setValueAtTime(Math.max(param.value, SILENCE), at);
  }
}
const MASTER_HEADROOM = 0.7; // keeps the compressor's input where it was
// v0.0.69: +24 dB after the compressor. Sized from a measurement, not a guess
// — the mix peaked at −32.6 dBFS, so this lands it near −9 dBFS with the
// limiter below catching whatever a dense bar adds on top.
const MASTER_MAKEUP = 16;
const MASTER_LEVEL = 1.28; // where loudness.js starts from

/** Pitches the fallback percussion voice uses for each hit kind. */
const PERCUSSION_TONES = { low: 72, mid: 220, high: 1500 };

/**
 * Minimal single-oscillator voice used when engine-voices.js cannot be loaded
 * (a bare Node import, a failed chunk fetch). Deliberately plain: it keeps the
 * engine audible and testable without pretending to be the real voice library.
 */
function fallbackVoice(config) {
  return {
    label: config.label,
    play(ctx, destination, note) {
      const freq = note.freq ?? PERCUSSION_TONES[note.kind] ?? 220;
      const when = Number.isFinite(note.when) ? note.when : ctx.currentTime;
      const duration = Math.max(0.05, note.duration || 0.3);
      const attack = Math.min(config.attack, duration * 0.5);
      const sustain = Math.max(attack, duration);
      const peak = Math.max(config.peak * clamp(note.velocity ?? 0.7, 0, 1), SILENCE * 2);
      const end = when + sustain + config.release;

      const panner = ctx.createStereoPanner();
      panner.pan.value = clamp(note.pan ?? 0, -1, 1);
      panner.connect(destination);

      // cancel() fades `out`, a gain nothing else automates, so it never has
      // to cut into the envelope on `amp` (2026-10-30, the click audit).
      const out = ctx.createGain();
      out.connect(panner);
      const amp = ctx.createGain();
      amp.connect(out);
      amp.gain.setValueAtTime(SILENCE, when);
      amp.gain.exponentialRampToValueAtTime(peak, when + attack);
      amp.gain.setValueAtTime(peak, when + sustain);
      amp.gain.exponentialRampToValueAtTime(SILENCE, end);

      const osc = ctx.createOscillator();
      osc.type = config.type;
      osc.frequency.setValueAtTime(freq, when);
      if (config.pitchDrop) {
        osc.frequency.exponentialRampToValueAtTime(
          Math.max(freq * config.pitchDrop, 20), when + sustain,
        );
      }
      osc.connect(amp);
      osc.onended = () => {
        osc.disconnect();
        amp.disconnect();
        out.disconnect();
        panner.disconnect();
      };
      osc.start(when);
      osc.stop(end + 0.02);

      let cancelled = false;
      let cancelledBy = Infinity;
      let cancelledFrom = Infinity;
      return {
        cancel(at, fade) {
          // Click-free hard stop: a fade from wherever the envelope is, at the
          // instant asked for (a mono hand-off passes the next note's onset)
          // and never before the note was due to start. The envelope on `amp`
          // is left alone — cancelling it dropped the gain back to the last
          // completed event, a step down mid-attack or up mid-release.
          // `fade` (seconds) asks for a release instead of a stop, as the
          // library's rig does (2026-12-15).
          // A second cancel may only bring the end sooner (stop() during a
          // release); a target decay starts from whatever level the first one
          // has reached, so re-aiming it steps nothing.
          const from = Math.max(Number.isFinite(at) ? at : ctx.currentTime, ctx.currentTime, when);
          const span = Number.isFinite(fade) && fade > 0.1 ? Math.min(fade, 30) : 0.1;
          if (cancelled && !(from + span < cancelledBy - 1e-6)) return;
          // Sooner than a first cancel still in the future: that one has not
          // begun, so it is simply withdrawn.
          if (cancelled && from < cancelledFrom) out.gain.cancelScheduledValues(from);
          if (!cancelled || from < cancelledFrom) out.gain.setValueAtTime(1, from);
          cancelled = true;
          cancelledFrom = Math.min(cancelledFrom, from);
          cancelledBy = from + span;
          // A target decay reaches −80 dB in about 9.2 time constants.
          out.gain.setTargetAtTime(SILENCE, from, span === 0.1 ? 0.015 : span / Math.log(1 / SILENCE));
          if (from + span < end + 0.02) osc.stop(from + span);
        },
      };
    },
  };
}

export const FALLBACK_VOICES = Object.freeze({
  pad: { warm: fallbackVoice({ label: 'Warm', type: 'sine', peak: 0.22, attack: 1.5, release: 2.5 }) },
  bass: { sub: fallbackVoice({ label: 'Sub', type: 'sine', peak: 0.3, attack: 0.08, release: 0.6 }) },
  melody: { pluck: fallbackVoice({ label: 'Pluck', type: 'triangle', peak: 0.18, attack: 0.01, release: 0.5 }) },
  texture: { sparkle: fallbackVoice({ label: 'Sparkle', type: 'sine', peak: 0.1, attack: 0.01, release: 2 }) },
  arp: { softPluck: fallbackVoice({ label: 'Soft pluck', type: 'triangle', peak: 0.14, attack: 0.008, release: 0.35 }) },
  percussion: {
    soft: fallbackVoice({
      label: 'Soft kit', type: 'sine', peak: 0.24, attack: 0.004, release: 0.14, pitchDrop: 0.5,
    }),
  },
});

/**
 * Dry level, tone ceiling and DEFAULT effect-send amounts per track — the send
 * levels a voice gets when no patch names its own. The numbers live in the
 * registry; this is the by-id view of them. Levels are lower than v1's
 * four-track set: six sources sum, so pad/bass keep the bulk of the budget and
 * the four decorative tracks each sit well under it. Worst case (every track
 * on, velocity 1) lands under unity before the master's 0.7 headroom and the
 * glue compressor.
 */
const TRACK_MIX = Object.freeze(Object.fromEntries(
  TRACK_REGISTRY.map((track) => [track.id, track.mix]),
));

/** A track's mix row, from the floor's own table. */
const floorMix = (name) => TRACK_MIX[name];

/**
 * Energy's filter axis (owner item 80): "LPFs would likely be open" at max
 * Energy. Every track runs through a lowpass TONE CEILING (the `tone` row
 * above, opened and closed by section intensity in applyTracks). From
 * complexity 0.85 (Energy 0.8, where the wall-of-sound octave double starts:
 * "something filling every pitch section" is the same sentence as the open
 * LPFs) that ceiling opens towards ENERGY_TONE_OPEN_HZ, evenly in octaves on a
 * smoothstep, and at full Energy every track's ceiling is fully open whatever
 * the section says.
 *
 * From 0.15 to 0.85 the ceiling is returned UNCHANGED, bit for bit (below
 * 0.15 it closes: ENERGY_TONE_CLOSE_BELOW), so every piece at the default
 * Energy (complexity 0.42) and every shipped preset and genre (the highest
 * compiles to 0.825, lofi-beats) sounds exactly as before.
 * 0.85 rather than the 0.75 the rhythm axes use is that margin. It is the track's
 * shared tone stage, not a voice's Cutoff dial: no user-visible dial is
 * scaled behind its back (that axis waits on the patch sockets, open question 2),
 * and the value is reported as `tone` in getResolved().tracks so it can be
 * read rather than taken on trust. Pure arithmetic; exported for the tests.
 */
export const ENERGY_TONE_OPEN_FROM = 0.85;
export const ENERGY_TONE_OPEN_HZ = 18000;
/**
 * 2026-12-18, the same sentence read from the bottom: "Less energy brings in
 * less, of any or all of these" — the LPFs too. Below ENERGY_TONE_CLOSE_BELOW
 * (BASS_CALM_BELOW, Energy 9 %: under every stock genre's and preset's own
 * complexity, the lowest being Techno Tools at 0.175) the ceiling closes, on
 * the same smoothstep, by up to ENERGY_TONE_CLOSE_OCTAVES at complexity 0.
 * Between the two windows the ceiling is untouched, bit for bit.
 */
export const ENERGY_TONE_CLOSE_BELOW = BASS_CALM_BELOW;
export const ENERGY_TONE_CLOSE_OCTAVES = 1;

/**
 * How far into the top of the dial this complexity sits: 0 at and below
 * ENERGY_TONE_OPEN_FROM, 1 at full Energy, a smoothstep between. One curve
 * for every top-of-the-dial axis (the open LPFs here; the instruments that
 * stop sitting bars out; the pad's octave double), so they arrive together.
 */
export function energyTopOpen(complexity) {
  const c = Number.isFinite(complexity) ? Math.min(1, Math.max(0, complexity)) : 0;
  if (!(c > ENERGY_TONE_OPEN_FROM)) return 0;
  const t = (c - ENERGY_TONE_OPEN_FROM) / (1 - ENERGY_TONE_OPEN_FROM);
  return t * t * (3 - 2 * t);
}

export function energyToneCeiling(ceiling, complexity) {
  const c = Number.isFinite(complexity) ? Math.min(1, Math.max(0, complexity)) : 0;
  if (c < ENERGY_TONE_CLOSE_BELOW && ceiling > 0) {
    const t = 1 - c / ENERGY_TONE_CLOSE_BELOW;
    return ceiling * Math.pow(2, -ENERGY_TONE_CLOSE_OCTAVES * t * t * (3 - 2 * t));
  }
  if (!(c > ENERGY_TONE_OPEN_FROM) || !(ceiling > 0) || ceiling >= ENERGY_TONE_OPEN_HZ) return ceiling;
  return ceiling * Math.pow(ENERGY_TONE_OPEN_HZ / ceiling, energyTopOpen(c));
}

/**
 * The instance track layer (v23). Every derived table above is a module
 * constant, frozen at import and unreachable from a running engine, so an
 * engine reads its tracks through THESE accessors instead — one indirection
 * that a user track added at runtime can reach, where a captured constant
 * would have frozen it out.
 *
 * With no user tracks (all this window ships) each accessor hands back the
 * module's own frozen object: `trackOrder() === TRACK_ORDER`,
 * `trackViews() === TRACK_VIEWS`. That identity is load-bearing, not an
 * optimisation — nothing copies, re-sorts or allocates, so the v22 identity
 * proofs and `engine.getTracks() === getTracks()` hold exactly as they did.
 */
export function createTrackLayer() {
  let userTracks = [];
  let registry = TRACK_REGISTRY;
  let order = TRACK_ORDER;
  let sequenced = SEQUENCED_TRACKS;
  let tuned = TUNED_TRACKS;
  let views = TRACK_VIEWS;
  let byId = TRACK_BY_ID;
  let bars = MAX_STAGE_INDEX;

  /**
   * A user track's registry row: the same shape a built-in's is, with every
   * engine-facing number derived by v23's ORDER RULE — appended after every
   * built-in in engine order, in sequenced order, in the staged entry and on
   * the ladder. That is what keeps the first six draws of every per-track rng
   * pass the built-ins' own draws, in the order they have always been.
   */
  const userRow = (entry, ordinal) => Object.freeze({
    id: entry.id,
    displayOrder: TRACK_VIEWS.length + ordinal,
    label: entry.label,
    builtin: false,
    colourToken: entry.colourToken,
    family: entry.family,
    voiceSet: entry.voiceSet,
    sequenced: SEQUENCED_TRACKS.length + ordinal,
    tuned: entry.family === 'melodic',
    stageIndex: MAX_STAGE_INDEX + 1 + ordinal,
    autoThreshold: userAutoThreshold(ordinal),
    mix: USER_TRACK_MIX[entry.family],
  });

  /**
   * Rebuild every accessor over floor + `list` (a sanitised `params.userTracks`).
   *
   * With no user tracks each one is set back to THE MODULE'S OWN frozen object
   * — same reference, no copy, no re-sort — so `trackOrder() === TRACK_ORDER`
   * and `engine.getTracks() === getTracks()` stay true and every v22 identity
   * proof with them. That shortcut is load-bearing, not an optimisation.
   */
  function setUserTracks(list) {
    userTracks = Array.isArray(list) ? list : [];
    if (!userTracks.length) {
      registry = TRACK_REGISTRY;
      order = TRACK_ORDER;
      sequenced = SEQUENCED_TRACKS;
      tuned = TUNED_TRACKS;
      views = TRACK_VIEWS;
      byId = TRACK_BY_ID;
      bars = MAX_STAGE_INDEX;
      return;
    }
    const rows = userTracks.map(userRow);
    registry = Object.freeze([...TRACK_REGISTRY, ...rows]);
    order = Object.freeze(registry.map((row) => row.id));
    sequenced = Object.freeze([...SEQUENCED_TRACKS, ...rows.map((row) => row.id)]);
    tuned = Object.freeze([...TUNED_TRACKS,
      ...rows.filter((row) => row.tuned).map((row) => row.id)]);
    // Display order: the built-ins in their fixed display order first, user
    // tracks after, in creation order — an insertion BELOW everything that was
    // already on screen, which is the v18 hardware-panel rule.
    views = Object.freeze([...TRACK_VIEWS, ...rows.map((row) => Object.freeze({
      id: row.id,
      label: row.label,
      builtin: false,
      colourToken: row.colourToken,
      family: row.family,
    }))]);
    byId = new Map(registry.map((row) => [row.id, row]));
    bars = MAX_STAGE_INDEX + rows.length;
  }

  return {
    setUserTracks,
    trackRegistry: () => registry,
    trackOrder: () => order,
    sequencedTracks: () => sequenced,
    tunedTracks: () => tuned,
    trackViews: () => views,
    trackById: (id) => byId.get(id),
    /** This engine's user tracks, in creation order — nothing built-in. */
    userTrackIds: () => userTracks.map((entry) => entry.id),
    mixFor: (id) => {
      const row = byId.get(id);
      return row ? row.mix : floorMix(id);
    },
    autoThresholdFor: (id) => {
      const row = byId.get(id);
      return row ? row.autoThreshold : floorAutoThreshold(id);
    },
    /**
     * The voice bank a track plays from: a built-in's is its own id, a user
     * track's is the stock set it named. Never undefined — an id the layer has
     * forgotten (a track removed while a note of its was mid-dispatch) still
     * has to resolve to a bank rather than throw at the bottom of the voice
     * system.
     */
    voiceSetFor: (id) => {
      const row = byId.get(id);
      return row ? row.voiceSet ?? row.id : TRACK_ORDER[0];
    },
    // The module helper, asked about this engine's registry rather than the
    // floor's — the shadowing is deliberate: every call site inside
    // createEngine reads the layer's answer, not the module's.
    stageIndexOf: (id) => stageIndexOf(id, registry),
    stageBars: () => bars,
  };
}

function audioContextCtor() {
  const g = globalThis;
  return g.AudioContext || g.webkitAudioContext || null;
}

/** True when this environment can actually make sound. */
export function isSupported() {
  return audioContextCtor() !== null;
}

/** How long a reverb tail swap takes to crossfade (v21). */
const REVERB_CROSSFADE = 0.5;
// 2026-10-30: how long the Reverb tail dial must rest before a rebuild that
// would land on a crossfade still running (a drag sends a change per step).
const REVERB_SETTLE_MS = 200;
const REVERB_DECAY = 3.2;
const REVERB_RETURN_LEVEL = 0.9;

/**
 * The longest an OUTGOING tail takes to fade (v0.0.294). The new convolver
 * starts empty — it has heard nothing yet — so its wet level builds over its
 * own tail; an outgoing tail gone in the same half-second it takes the new one
 * to fade in left the reverb collapsed under the swap. It now fades over its
 * own length, capped here, never shorter than the fade-in.
 */
const REVERB_OUT_MAX = 2;
const REVERB_CURVE_POINTS = 64;

/** An exponential ramp `{t0, v0, t1, v1}`'s value at `time` (both ends > 0). */
export function outputRampAt(ramp, time) {
  const x = (time - ramp.t0) / (ramp.t1 - ramp.t0);
  if (!(x > 0)) return ramp.v0;
  if (x >= 1) return ramp.v1;
  return ramp.v0 * Math.pow(ramp.v1 / ramp.v0, x);
}

/**
 * Hold the output gain at a FUTURE `time` without cancelAndHoldAtTime
 * (Firefox) — the outro's closing bar (2026-11-06 audit). A plain
 * cancelScheduledValues(time) removes the end of a volume ramp still running
 * at `time`, so the gain falls back to the ramp's start at once, and a level
 * read now then steps it again at `time`: two steps of a ranged Volume's span.
 * The ramp the engine last wrote (`ramp`, or null when another writer set the
 * level since) is known, so its value at `time` is too: a ramp still running
 * then is re-ended there — the same exponential over [t0, time], nothing moves
 * before the closing bar — and a finished one is held at its end. Only a level
 * some other writer set falls back to the value read now.
 */
export function holdOutputAt(gain, time, ramp, floor = SILENCE) {
  gain.cancelScheduledValues(time);
  if (ramp && ramp.t0 <= time && time < ramp.t1) {
    gain.exponentialRampToValueAtTime(outputRampAt(ramp, time), time);
  } else {
    gain.setValueAtTime(ramp && ramp.t1 <= time ? ramp.v1 : Math.max(gain.value, floor), time);
  }
}

/**
 * How far ahead of the clock a swap is scheduled, seconds. The audio thread
 * keeps rendering while the page schedules, and Chromium moves an event that is
 * already in the past up to its own clock: a swap asked for at `currentTime`
 * put the new return's 0 on the very start of its rise curve, the curve threw,
 * and the tail never changed. 20 ms is several quanta clear of that.
 */
export const REVERB_SWAP_LEAD = 0.02;

/** How long each side of a swap fades: { inSeconds, outSeconds }. */
export function reverbSwapShape(oldSeconds) {
  const old = Number.isFinite(oldSeconds) && oldSeconds > 0 ? oldSeconds : REVERB_CROSSFADE;
  return { inSeconds: REVERB_CROSSFADE, outSeconds: clamp(old, REVERB_CROSSFADE, REVERB_OUT_MAX) };
}

/** A return's level at `time` while it fades in along the equal-power curve. */
export function reverbRiseValue(rise, time) {
  if (!rise) return REVERB_RETURN_LEVEL;
  const x = (time - rise.start) / rise.dur;
  if (!(x < 1)) return rise.level;
  if (x <= 0) return 0;
  return rise.level * Math.sin((Math.PI / 2) * x);
}

/**
 * Schedule one reverb swap's two fades — the engine's swapReverb calls this,
 * and tests/reverb-swap-render.mjs renders it through real convolvers.
 *
 * EQUAL-POWER, not linear (v0.0.294). The two tails are uncorrelated noise, so
 * their powers add: two linear ramps crossing at half level sum to half the
 * power, a 3 dB hole at the midpoint — on a ranged Reverb tail, once a bar,
 * which reads as pumping. sin² + cos² = 1 holds the sum level throughout.
 *
 * Nothing steps (docs/engine-v2-contract.md): the outgoing gain is held at the
 * value it HAS (`outFrom`, which the caller computes from its own rise, exact
 * to the curve's interpolation) and its curve starts from that value one
 * render quantum later — a curve may not begin on the hold's own event time.
 * The incoming gain starts at 0, where a new return already sits.
 */
export function scheduleReverbSwap(previousGain, nextGain, { time, sampleRate = 48000, level = REVERB_RETURN_LEVEL, outFrom = level, oldSeconds }) {
  const { inSeconds, outSeconds } = reverbSwapShape(oldSeconds);
  const n = REVERB_CURVE_POINTS;
  const rise = new Float32Array(n);
  const fall = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (Math.PI / 2) * (i / (n - 1));
    rise[i] = level * Math.sin(x);
    fall[i] = outFrom * Math.cos(x);
  }
  fall[n - 1] = 0;
  const quantum = 128 / sampleRate;
  nextGain.setValueAtTime(0, time);
  if (typeof nextGain.cancelAndHoldAtTime === 'function') {
    nextGain.setValueCurveAtTime(rise, time + quantum, inSeconds);
  } else {
    // Firefox (2026-11-06): it has no cancelAndHoldAtTime, AND it cannot
    // cancel a value curve once the curve has started — cancelScheduledValues
    // leaves it, from any time, and every event inside it then throws
    // ("Can't add events during a curve event"; measured in Firefox 132 by
    // tests/firefox-drive.mjs). The next swap must re-hold this return
    // mid-rise, so here the rise is the same sine drawn as linear ramps
    // through the same points, which a cancel does remove. The outgoing FALL
    // stays a curve: nothing schedules on a retiring return again.
    for (let i = 1; i < n; i++) nextGain.linearRampToValueAtTime(rise[i], time + quantum + (inSeconds * i) / (n - 1));
  }
  if (typeof previousGain.cancelAndHoldAtTime === 'function') {
    previousGain.cancelAndHoldAtTime(time);
  } else {
    // Without cancelAndHoldAtTime the outgoing return's rise is ramps (above),
    // so a swap landing mid-rise cancels the ramps still to come and holds
    // the value the rise HAS (outFrom). `time` is a moment ahead
    // (REVERB_SWAP_LEAD), so the hold is a ramp to that value: a plain set
    // would leave the last ramp point standing until then, a step. Before v0.0.297 the rise here was a
    // curve, the hold landed inside it and threw, after the new tail was
    // wired and before anything could retire it: a second reverb for the
    // rest of the visit.
    previousGain.cancelScheduledValues(time);
    previousGain.linearRampToValueAtTime(outFrom, time);
  }
  previousGain.setValueCurveAtTime(fall, time + quantum, outSeconds);
  return {
    rise: { start: time + quantum, dur: inSeconds, level },
    endsAt: time + quantum + outSeconds,
  };
}

/**
 * Procedural impulse response: stereo noise under an exponential decay, with a
 * few milliseconds of fade-in so the reverb blooms instead of cracking.
 */
export function createImpulseResponse(ctx, seconds = 4, decay = REVERB_DECAY, rng = Math.random) {
  const length = Math.max(1, Math.floor(ctx.sampleRate * seconds));
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
  const fadeIn = Math.max(1, ctx.sampleRate * 0.01);
  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    for (let i = 0; i < length; i++) {
      const t = i / length;
      const envelope = Math.pow(1 - t, decay) * (1 - Math.exp(-i / fadeIn));
      data[i] = (rng() * 2 - 1) * envelope;
    }
  }
  return buffer;
}

// ---------------------------------------------------------------------------
// v0.0.254 — opt-in saturation: a tape/console-style waveshaper with a Drive
// amount on the master and on every track (TODO.md "saturation on track and
// master"; "default-sound improvements that are actually cheap").
//
// SPARSE BY CONTRACT. Drive absent or 0 builds NOTHING: buildGraph and
// createTrackChain are untouched, so every piece that never turns a Drive up
// renders the graph — and the samples — it always has (audio-reference holds
// that line). The stage is built lazily, the first time a Drive goes above 0.
//
// THE CURVE. y(u) = tanh(u + b) − tanh(b), b = DRIVE_BIAS. tanh is the smooth
// odd saturator every console/tape model starts from (odd harmonics); the
// small bias tilts it so the two halves of the wave flatten at slightly
// different heights, which is where the even, "warm" harmonics come from. It
// is strictly monotonic (tanh is) and passes through 0 at 0, so silence stays
// silence. The WaveShaper's curve spans u in [−DRIVE_CURVE_SPAN, +SPAN]; at
// the curve's ends tanh is flat to 1e-6, so the clamp the node applies past
// its input range adds no corner. Oversampled 4x on the master and 2x on a
// track (a track stage is one of up to six), so the harmonics the curve makes
// above Nyquist are filtered rather than folded back. The asymmetry also
// makes a little DC; a 10 Hz high-pass on the wet path takes it out before it
// reaches the compressor and limiter.
//
// THE LAW. Drive d in [0, 1] sets how hard a reference sine (peak
// DRIVE_REFERENCE = −30 dBFS — where this material actually sits: measured
// on node-web-audio-api, the stock voices at velocity 0.8 times their track
// gains land −40 to −28 dBFS at a track's input, and the v0.0.69 bus reading
// was −33 dBFS peak) is pushed into the curve: u_peak = DRIVE_REFERENCE ·
// 10^((DRIVE_FLOOR_DB + d · DRIVE_RANGE_DB) / 20), so 0.25 (nearly clean)
// just above 0 and ~4 (deep saturation) at 1. The pre-gain into the shaper is that push over the
// curve's span. The POST-gain is the inverse of what the stage does to the
// reference sine's RMS: post = rms(ref) / rms(y(pushed ref) minus its DC). So
// a sine at the reference level leaves at the SAME RMS at every drive
// (tests/saturation-smoke.mjs measures it), which is what "the level must not
// jump as Drive rises" means for a level-matched saturator. Quieter material
// is lifted a little and louder material held down a little as drive rises —
// that is saturation's compression, not a level jump.
//
// THE RAMP. The stage never interrupts the dry path. It is built beside it:
//   from ──────────────────────────────────────────► to   (today's wire)
//   from ─► pre ─► shaper ─► post ─► dc ─► wet(w) ─► to
//   from ─► cancel(−w) ───────────────────────────► to
// so `to` hears x + w·sat(x) − w·x = (1 − w)·x + w·sat(x): a dry/wet
// crossfade whose dry half is the untouched original wire. w is born 0 and
// moves only by setTargetAtTime, so the first turn of the dial fades the
// saturation in; returning the dial to 0 fades it back out (the nodes stay,
// silent and exact — at w = 0 both branches add zeros). Drive changes while
// it sounds move pre and post by setTargetAtTime too. No setValueAtTime, no
// disconnect and no reconnect, ever, on a sounding path.
// ---------------------------------------------------------------------------

export const DRIVE_REFERENCE = Math.pow(10, -30 / 20);
export const DRIVE_FLOOR_DB = 18;
export const DRIVE_RANGE_DB = 24;
export const DRIVE_BIAS = 0.12;
export const DRIVE_CURVE_SPAN = 8;
const DRIVE_CURVE_POINTS = 4097;
/** setTargetAtTime constant for every drive move: ~95% there in 0.15 s. */
export const DRIVE_GLIDE = 0.05;
const DRIVE_DC_HZ = 10;

/** The saturator itself, on the curve's own axis u. */
export function driveShape(u) {
  return Math.tanh(u + DRIVE_BIAS) - Math.tanh(DRIVE_BIAS);
}

let driveCurveCache = null;
/** The WaveShaper curve: driveShape over u in [−SPAN, SPAN], an odd point count so 0 is a sample. */
export function driveCurve() {
  if (driveCurveCache) return driveCurveCache;
  const curve = new Float32Array(DRIVE_CURVE_POINTS);
  const half = (DRIVE_CURVE_POINTS - 1) / 2;
  for (let i = 0; i < DRIVE_CURVE_POINTS; i++) {
    curve[i] = driveShape(((i - half) / half) * DRIVE_CURVE_SPAN);
  }
  driveCurveCache = curve;
  return curve;
}

/**
 * The documented law: the pre-gain into the shaper and the post-gain after
 * it, for a drive in (0, 1]. Pure and deterministic (a 256-point sine), so
 * the smoke test recomputes it and the engine cannot quietly drift from it.
 */
export function driveLaw(drive) {
  const d = Math.min(1, Math.max(0, Number(drive) || 0));
  const push = Math.pow(10, (DRIVE_FLOOR_DB + d * DRIVE_RANGE_DB) / 20);
  const pre = push / DRIVE_CURVE_SPAN;
  const N = 256;
  let sum = 0;
  let sumSq = 0;
  for (let i = 0; i < N; i++) {
    const y = driveShape(push * DRIVE_REFERENCE * Math.sin((2 * Math.PI * i) / N));
    sum += y;
    sumSq += y * y;
  }
  const mean = sum / N;
  const rmsOut = Math.sqrt(Math.max(sumSq / N - mean * mean, 1e-30));
  const rmsIn = DRIVE_REFERENCE / Math.SQRT2;
  return { pre, post: rmsIn / rmsOut };
}

/** A drive as stored: a number in [0, 1]; null clears to 0, junk keeps the fallback. */
function driveOf(value, fallback = 0) {
  if (value === null) return 0;
  if (value === undefined || value === '' || typeof value === 'object' || typeof value === 'boolean') return fallback;
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(1, Math.max(0, num));
}

// Keyed by the node a stage hangs off (graph.master, or a chain's input), so
// a rebuilt context or a dropped chain takes its stage with it.
const DRIVE_STAGES = new WeakMap();

/** Build a silent stage beside the from → to wire (see THE RAMP above). */
function createDriveStage(ctx, from, to, oversample, drive) {
  const law = driveLaw(drive);
  // Plain .value writes are safe ONLY here: the whole branch is silent until
  // wet/cancel move, and they are born at 0.
  const pre = ctx.createGain();
  pre.gain.value = law.pre;
  const shaper = ctx.createWaveShaper();
  shaper.curve = driveCurve();
  shaper.oversample = oversample;
  const post = ctx.createGain();
  post.gain.value = law.post;
  const dc = ctx.createBiquadFilter();
  dc.type = 'highpass';
  dc.frequency.value = DRIVE_DC_HZ;
  dc.Q.value = Math.SQRT1_2;
  const wet = ctx.createGain();
  wet.gain.value = 0;
  const cancel = ctx.createGain();
  cancel.gain.value = 0;
  from.connect(pre);
  pre.connect(shaper);
  shaper.connect(post);
  post.connect(dc);
  dc.connect(wet);
  wet.connect(to);
  from.connect(cancel);
  cancel.connect(to);
  const stage = { pre, shaper, post, dc, wet, cancel, drive: 0 };
  DRIVE_STAGES.set(from, stage);
  return stage;
}

/**
 * Bring one stage into line with a drive: nothing at all while it is 0 and no
 * stage exists; otherwise every move is a setTargetAtTime glide.
 */
function applyDriveStage(ctx, from, to, oversample, drive, time) {
  let stage = DRIVE_STAGES.get(from);
  if (!stage) {
    if (!(drive > 0)) return null;
    stage = createDriveStage(ctx, from, to, oversample, drive);
  }
  if (stage.drive === drive) return stage;
  if (drive > 0) {
    const law = driveLaw(drive);
    stage.pre.gain.setTargetAtTime(law.pre, time, DRIVE_GLIDE);
    stage.post.gain.setTargetAtTime(law.post, time, DRIVE_GLIDE);
    stage.wet.gain.setTargetAtTime(1, time, DRIVE_GLIDE);
    stage.cancel.gain.setTargetAtTime(-1, time, DRIVE_GLIDE);
  } else {
    // Out by the same crossfade; pre/post keep their last law, so a dial
    // turned back up fades in from exactly the colour it faded out with.
    stage.wet.gain.setTargetAtTime(0, time, DRIVE_GLIDE);
    stage.cancel.gain.setTargetAtTime(0, time, DRIVE_GLIDE);
  }
  stage.drive = drive;
  return stage;
}

/**
 * The stage as a standalone seam — the same function the engine calls — so a
 * test can render a sine through it on a real (offline) Web Audio context and
 * measure the harmonics and the level, rather than trusting the arithmetic.
 */
export const connectDriveStage = applyDriveStage;

/** Unwire a stage whose host chain is being dropped. */
function dropDriveStage(from) {
  const stage = DRIVE_STAGES.get(from);
  if (!stage) return;
  for (const key of ['pre', 'shaper', 'post', 'dc', 'wet', 'cancel']) {
    try { stage[key].disconnect(); } catch { /* already gone */ }
  }
  DRIVE_STAGES.delete(from);
}

// ---------------------------------------------------------------------------
// Polish — the master's glue compressor and tilt EQ (TODO.md "Default-sound
// improvements that are actually cheap"). Two Web Audio nodes' worth each,
// nothing to download, nearly free on Eco. Warmth, the third of the three,
// is the master Drive above: one saturator on the master, not two, so Polish
// is Glue, Drive and Tone side by side (docs/engine-v2-contract.md § Polish).
//
// SPARSE BY CONTRACT, exactly as Drive is. `params.polish` is absent unless a
// field is off its zero; absent or zero builds NOTHING, so every stock piece
// renders the graph — and the samples — it always has. The stages are built
// lazily, the first time a dial leaves zero.
//
// WHERE. The chain on the master is now
//   master ─(drive)─► safety compressor ─(tone)─► makeup ─(glue)─► fader ─► level ─► limiter
// Tone hangs beside the compressor → makeup wire and Glue beside makeup →
// fader, so the three compose in SERIES (each hears the one before it) while
// each still uses the Drive stage's crossfade beside the untouched wire:
//   from ──────────────────────────────► to       (today's wire, never cut)
//   from ─► <the stage's nodes> ─► wet(w) ─► to
//   from ─► cancel(−w) ────────────────► to
// so `to` hears (1 − w)·x + w·stage(x), w born 0 and moved only by
// setTargetAtTime. At w = 1 the dry half cancels exactly (x − x is 0 in
// floating point), and back at 0 both branches add zeros.
//
// GLUE. A DynamicsCompressor on the full mix after the makeup, where the
// programme sits around −20 dBFS RMS with peaks near −9 (v0.0.69's bus
// reading plus MASTER_MAKEUP). g in [0, 1] moves threshold −10 → −28 dB and
// ratio 1 → 4, knee 12 dB, attack 20 ms, release 250 ms — a bus compressor's
// numbers, slow enough to ride the phrase rather than the note. Web Audio's
// compressor adds its own makeup gain, (1 / curve(1))^0.6 by the spec's
// static curve; glueTrim() recomputes that curve and cancels it, so material
// BELOW the threshold leaves at the level it arrived and only the loud
// moments are pulled down. That is what "glue" means here: the dynamic range
// narrows, the quiet does not get louder. tests/polish-render.mjs measures
// the gain reduction on a loud burst and the level held on a quiet sine.
//
// TONE. A tilt: a low shelf and a high shelf at the same pivot,
// TONE_PIVOT_HZ, with opposite gains ±t·TONE_SHELF_DB. Web Audio's shelves
// are the cookbook's (S = 1), half their gain at the corner, so the two
// cancel at the pivot and the spectrum tips around it: t = +1 lifts the top
// and thins the bottom, t = −1 the reverse. Measured as a slope across
// 100 Hz–6.4 kHz (six octaves centred on the pivot) by the same render test.
//
// Every move — the crossfade and every parameter inside a stage — is a
// setTargetAtTime glide with the Drive stage's constant. No setValueAtTime,
// no disconnect, no reconnect on a sounding path.
// ---------------------------------------------------------------------------

export const GLUE_THRESHOLD_TOP_DB = -10;
export const GLUE_THRESHOLD_RANGE_DB = 18;
export const GLUE_RATIO_RANGE = 3;
export const GLUE_KNEE_DB = 12;
export const GLUE_ATTACK = 0.02;
export const GLUE_RELEASE = 0.25;
/** How long a newborn glue compressor's look-ahead takes to fill before its crossfade starts. */
export const GLUE_SETTLE = 0.02;
export const TONE_PIVOT_HZ = 800;
export const TONE_SHELF_DB = 6;

/** Glue as stored: [0, 1]; null clears to 0, junk keeps the fallback. */
function glueOf(value, fallback = 0) {
  return driveOf(value, fallback);
}

/** Tone as stored: [−1, 1]; null clears to 0, junk keeps the fallback. */
function toneOf(value, fallback = 0) {
  if (value === null) return 0;
  if (value === undefined || value === '' || typeof value === 'object' || typeof value === 'boolean') return fallback;
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(1, Math.max(-1, num));
}

/** The polish fields of a params object, zero where absent. */
function polishOf(params) {
  const p = params && params.polish && typeof params.polish === 'object' ? params.polish : {};
  return { glue: glueOf(p.glue), tone: toneOf(p.tone) };
}

const dbToGain = (db) => Math.pow(10, db / 20);
const gainToDb = (g) => 20 * Math.log10(g);

/**
 * The makeup gain, in dB, a spec DynamicsCompressor adds to everything it
 * passes: the static curve's gain at full scale, inverted and raised to 0.6
 * (Web Audio API § DynamicsCompressorNode — the knee is the spec's
 * exponential, its k found by the same 15-step bisection). Pure, so the
 * render test can check the node against it.
 */
export function compressorMakeupDb(threshold, knee, ratio) {
  const lt = dbToGain(threshold);
  const kneeCurve = (x, k) => (x < lt ? x : lt + (1 - Math.exp(-k * (x - lt))) / k);
  const slopeAt = (x, k) => {
    if (x < lt) return 1;
    const x2 = x * 1.001;
    return (gainToDb(kneeCurve(x2, k)) - gainToDb(kneeCurve(x, k))) / (gainToDb(x2) - gainToDb(x));
  };
  const kneeEndDb = threshold + knee;
  const kneeEnd = dbToGain(kneeEndDb);
  let minK = 0.1;
  let maxK = 10000;
  let k = 5;
  for (let i = 0; i < 15; i++) {
    if (slopeAt(kneeEnd, k) < 1 / ratio) maxK = k;
    else minK = k;
    k = Math.sqrt(minK * maxK);
  }
  const yKneeEndDb = gainToDb(kneeCurve(kneeEnd, k));
  const full = 1 < lt ? 1 : 1 < kneeEnd ? kneeCurve(1, k) : dbToGain(yKneeEndDb + (0 - kneeEndDb) / ratio);
  return 0.6 * -gainToDb(full);
}

/** The documented Glue law for g in [0, 1]: the compressor's settings and the trim that cancels its makeup. */
export function glueLaw(glue) {
  const g = Math.min(1, Math.max(0, Number(glue) || 0));
  const threshold = GLUE_THRESHOLD_TOP_DB - g * GLUE_THRESHOLD_RANGE_DB;
  const ratio = 1 + g * GLUE_RATIO_RANGE;
  const trim = dbToGain(-compressorMakeupDb(threshold, GLUE_KNEE_DB, ratio));
  return { threshold, ratio, knee: GLUE_KNEE_DB, attack: GLUE_ATTACK, release: GLUE_RELEASE, trim };
}

/** The documented Tone law for t in [−1, 1]: the two shelves' gains in dB. */
export function toneLaw(tone) {
  const t = Math.min(1, Math.max(-1, Number(tone) || 0));
  return { low: -t * TONE_SHELF_DB, high: t * TONE_SHELF_DB, frequency: TONE_PIVOT_HZ };
}

// Keyed by the node a stage hangs off (the graph's compressor for Tone, its
// makeup gain for Glue), so a rebuilt context takes its stages with it.
const GLUE_STAGES = new WeakMap();
const TONE_STAGES = new WeakMap();

/** wet and cancel, born silent, wired beside from → to; `head` is where the stage's own path starts. */
function polishCrossfade(ctx, from, to, head, tail) {
  const wet = ctx.createGain();
  wet.gain.value = 0;
  const cancel = ctx.createGain();
  cancel.gain.value = 0;
  from.connect(head);
  tail.connect(wet);
  wet.connect(to);
  from.connect(cancel);
  cancel.connect(to);
  return { wet, cancel };
}

function createGlueStage(ctx, from, to, glue) {
  const law = glueLaw(glue);
  // Plain .value writes are safe ONLY here: the branch is silent until
  // wet/cancel move, and they are born at 0.
  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.value = law.threshold;
  compressor.ratio.value = law.ratio;
  compressor.knee.value = law.knee;
  compressor.attack.value = law.attack;
  compressor.release.value = law.release;
  const trim = ctx.createGain();
  trim.gain.value = law.trim;
  compressor.connect(trim);
  const stage = { compressor, trim, ...polishCrossfade(ctx, from, to, compressor, trim), amount: 0 };
  GLUE_STAGES.set(from, stage);
  return stage;
}

function createToneStage(ctx, from, to, tone) {
  const law = toneLaw(tone);
  const low = ctx.createBiquadFilter();
  low.type = 'lowshelf';
  low.frequency.value = law.frequency;
  low.gain.value = law.low;
  const high = ctx.createBiquadFilter();
  high.type = 'highshelf';
  high.frequency.value = law.frequency;
  high.gain.value = law.high;
  low.connect(high);
  const stage = { low, high, ...polishCrossfade(ctx, from, to, low, high), amount: 0 };
  TONE_STAGES.set(from, stage);
  return stage;
}

function glideCrossfade(stage, on, time) {
  stage.wet.gain.setTargetAtTime(on ? 1 : 0, time, DRIVE_GLIDE);
  stage.cancel.gain.setTargetAtTime(on ? -1 : 0, time, DRIVE_GLIDE);
}

/** Bring the Glue stage into line: nothing while 0 with none built; every move a glide. */
function applyGlueStage(ctx, from, to, glue, time) {
  let stage = GLUE_STAGES.get(from);
  let fadeAt = time;
  if (!stage) {
    if (!(glue > 0)) return null;
    stage = createGlueStage(ctx, from, to, glue);
    // A compressor is born with an empty look-ahead line (~6 ms in the spec's
    // implementation), so its output starts with a step when the line fills.
    // The crossfade waits that out at exactly 0 rather than letting the first
    // percent of wet carry the step to the mix: measured, starting at once
    // put a second-difference spike five times the sine's own into the
    // output (tests/polish-render.mjs).
    fadeAt = time + GLUE_SETTLE;
  }
  if (stage.amount === glue) return stage;
  if (glue > 0) {
    const law = glueLaw(glue);
    stage.compressor.threshold.setTargetAtTime(law.threshold, time, DRIVE_GLIDE);
    stage.compressor.ratio.setTargetAtTime(law.ratio, time, DRIVE_GLIDE);
    stage.trim.gain.setTargetAtTime(law.trim, time, DRIVE_GLIDE);
  }
  // Out by the crossfade alone; the compressor keeps its last law, so a dial
  // turned back up fades in from the setting it faded out with.
  glideCrossfade(stage, glue > 0, fadeAt);
  stage.amount = glue;
  return stage;
}

/** Bring the Tone stage into line, by the same rules. */
function applyToneStage(ctx, from, to, tone, time) {
  let stage = TONE_STAGES.get(from);
  if (!stage) {
    if (tone === 0) return null;
    stage = createToneStage(ctx, from, to, tone);
  }
  if (stage.amount === tone) return stage;
  if (tone !== 0) {
    const law = toneLaw(tone);
    stage.low.gain.setTargetAtTime(law.low, time, DRIVE_GLIDE);
    stage.high.gain.setTargetAtTime(law.high, time, DRIVE_GLIDE);
  }
  glideCrossfade(stage, tone !== 0, time);
  stage.amount = tone;
  return stage;
}

/** The two stages as standalone seams — the functions the engine calls — for the render test. */
export const connectGlueStage = applyGlueStage;
export const connectToneStage = applyToneStage;

/**
 * One track's chain — input → tone → dry, both sends and an analyser — wired
 * into a graph that already exists.
 *
 * Split out of buildGraph because a track added while the piece is playing
 * needs exactly this and nothing else. It DRAWS NO RANDOMNESS: the reverb
 * impulse response is the only rng buildGraph makes and it is not rebuilt, so
 * gaining a track cannot shift the note stream of the tracks already sounding.
 */
function createTrackChain(ctx, graph, mix) {
  const input = ctx.createGain();
  input.gain.value = SILENCE;
  // Section intensity opens and closes this filter — the "brightness" the
  // structure asks for, applied engine-side because voices own their timbre.
  const tone = ctx.createBiquadFilter();
  tone.type = 'lowpass';
  tone.frequency.value = mix.tone;
  tone.Q.value = 0.4;
  const dry = ctx.createGain();
  dry.gain.value = mix.dry;
  const reverbSend = ctx.createGain();
  reverbSend.gain.value = mix.reverb;
  const delaySend = ctx.createGain();
  delaySend.gain.value = mix.delay;
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 1024;
  analyser.smoothingTimeConstant = 0.75;

  input.connect(tone);
  tone.connect(dry);
  dry.connect(graph.master);
  tone.connect(reverbSend);
  reverbSend.connect(graph.reverbBus);
  // Both sends are always wired: a patch can raise either from zero, so the
  // send level — not the connection — is what decides audibility.
  tone.connect(delaySend);
  delaySend.connect(graph.delay);
  tone.connect(analyser);
  return { input, tone, dry, reverbSend, delaySend, analyser };
}

/** Unwire a retired track's chain: nothing downstream may still hear it. */
function dropTrackChain(chain) {
  if (chain && chain.input) dropDriveStage(chain.input);
  for (const node of Object.values(chain)) {
    try {
      node.disconnect();
    } catch {
      // A node that will not unwire is already past doing any harm.
    }
  }
}

function buildGraph(ctx, tracks = TRACK_ORDER, mixFor = floorMix, rng = Math.random) {
  const master = ctx.createGain();
  // v0.0.47: a fixed headroom trim. Nothing automates this any more — the
  // listening-level fader is `output`, downstream of the compressor.
  master.gain.value = MASTER_HEADROOM;

  // Gentle glue compressor — a safety net against unlucky note pile-ups, not
  // the thing doing the mixing.
  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.value = -18;
  compressor.knee.value = 24;
  compressor.ratio.value = 3;
  compressor.attack.value = 0.02;
  compressor.release.value = 0.3;
  master.connect(compressor);

  /**
   * v0.0.47 — the listening-level fader, AFTER the compressor.
   *
   * It used to be `master.gain`, i.e. INSIDE the compressor. With threshold
   * −18 dB, knee 24 dB and ratio 3, the soft knee spans −30 to −6 dBFS, which
   * is exactly where this material sits — so the compressor ate a large part of
   * every fader move. Differentiating the knee: around −20 dBFS programme the
   * fader kept roughly 0.72 of its effect, and around −10 dBFS about 0.44. The
   * dial was weakest precisely where people actually listen.
   *
   * Downstream of the compressor it is a pure attenuator, and the compressor
   * sees the same programme level whatever the listening level is — so its glue
   * behaviour stops changing with the volume knob, which is the second bug this
   * fixes.
   *
   * `master.gain` is now a fixed headroom trim and nothing automates it.
   * `masterAnalyser` deliberately stays on the compressor: the scope should
   * show the music, not how loud it is being played.
   */
  const output = ctx.createGain();
  output.gain.value = SILENCE;

  /**
   * v0.0.69 — MAKEUP AND A LIMITER, because the whole thing was far too quiet.
   *
   * The owner's report: at full volume with the Mac at full it is "not
   * particularly loud, but turning on YouTube is deafening", so system alarms
   * are startling by comparison. Measured through the master analyser on a
   * real playing mix: peak −32.6 dBFS, RMS −44.4 dBFS. Streaming music sits
   * near −14 LUFS with peaks close to full scale, so this was roughly thirty
   * decibels below any normal listening level. Not "a bit quiet".
   *
   * The makeup goes AFTER the compressor deliberately. Raising the level going
   * IN would have pushed programme through the −18 dB threshold and turned a
   * safety net into the thing doing the mixing — the same class of mistake
   * v0.0.47 fixed by moving the fader out of the compressor.
   *
   * The limiter is the price of the makeup: with 24 dB of gain a dense bar can
   * reach full scale, and clipping is the one artefact a listener will not
   * forgive. It sits AFTER the fader so it protects the actual output whatever
   * the listening level, and it is a brick wall in intent — a high ratio, no
   * knee, fast attack — not a second glue stage.
   */
  const makeup = ctx.createGain();
  makeup.gain.value = MASTER_MAKEUP;
  compressor.connect(makeup);
  makeup.connect(output);

  const limiter = ctx.createDynamicsCompressor();
  // Its own makeup lifts all it passes by 0.6 of the range it takes away, 3.4 dB
  // here, so what it holds is held at -2.6 dBFS: the start of a hard hit gets
  // through its attack by up to 1.7 dB, and that must fit under full scale too.
  limiter.threshold.value = -6;
  limiter.knee.value = 0;
  limiter.ratio.value = 20;
  limiter.attack.value = 0.001;
  limiter.release.value = 0.08;
  // Between the fader and the limiter: the one gain the leveller moves
  // (loudness.js). Its resting place is worth 2.1 dB.
  const level = ctx.createGain();
  level.gain.value = MASTER_LEVEL;
  output.connect(level);
  level.connect(limiter);

  /**
   * A second analyser, on what actually LEAVES the engine.
   *
   * `masterAnalyser` deliberately taps the compressor so the oscilloscope
   * shows the music rather than how loud it is being played — that is the
   * right call for a scope and the wrong one for a meter. Nothing could
   * measure the real output level, which is how it went thirty decibels quiet
   * without anyone noticing. This is the meter: post-fader, post-limiter, a
   * dead end that costs the mix nothing.
   */
  const outputAnalyser = ctx.createAnalyser();
  outputAnalyser.fftSize = 1024;
  outputAnalyser.smoothingTimeConstant = 0;
  limiter.connect(outputAnalyser);
  // The OUTPUT's route (ctx.destination, or a media element via a
  // MediaStreamDestination on iOS) is wired by the engine, not here.

  // v26 master tap — what the scope's white "total" trace reads. It hangs off
  // the COMPRESSOR, so it hears exactly what leaves the engine whichever
  // output route is wired, and it is a dead end: an analyser passes nothing
  // on, so tapping the master costs the mix nothing.
  const masterAnalyser = ctx.createAnalyser();
  masterAnalyser.fftSize = 1024;
  masterAnalyser.smoothingTimeConstant = 0.75;
  compressor.connect(masterAnalyser);

  // v21: the track sends feed a BUS rather than the convolver itself, so a
  // reverbTail rebuild can crossfade to a second convolver without touching —
  // or momentarily silencing — a single send.
  const reverbBus = ctx.createGain();
  reverbBus.gain.value = 1;
  const convolver = ctx.createConvolver();
  convolver.normalize = true;
  convolver.buffer = createImpulseResponse(ctx, DEFAULT_PARAMS.reverbTail, REVERB_DECAY, rng);
  const reverbReturn = ctx.createGain();
  reverbReturn.gain.value = REVERB_RETURN_LEVEL;
  reverbBus.connect(convolver);
  convolver.connect(reverbReturn);
  reverbReturn.connect(master);

  // Dotted-eighth feedback delay; delayTime is retuned to tempo at bar starts.
  const delay = ctx.createDelay(2);
  delay.delayTime.value = 0.75;
  const feedback = ctx.createGain();
  feedback.gain.value = 0.3;
  const delayTone = ctx.createBiquadFilter();
  delayTone.type = 'lowpass';
  delayTone.frequency.value = 2600;
  const delayReturn = ctx.createGain();
  delayReturn.gain.value = 0.5;
  delay.connect(delayTone);
  delayTone.connect(feedback);
  feedback.connect(delay);
  delayTone.connect(delayReturn);
  delayReturn.connect(master);

  // `convolver`, `reverbReturn` and `reverbSeconds` are the LIVE tail: a swap
  // replaces all three, which is why nothing else holds a reference to them.
  const graph = {
    master, compressor, makeup, output, level, limiter, masterAnalyser, outputAnalyser, reverbBus, convolver, reverbReturn,
    reverbSeconds: DEFAULT_PARAMS.reverbTail, delay, feedback, tracks: {},
  };
  for (const name of tracks) graph.tracks[name] = createTrackChain(ctx, graph, mixFor(name));
  return graph;
}

// ---------------------------------------------------------------------------
// 5. Public engine
// ---------------------------------------------------------------------------

let voicesPromise = null;
/** engine-voices' prepareVoices, once it has loaded. */
let prepareVoices = null;
const PREPARE_WAIT_MS = 600;

/**
 * The voice library, or the fallback set if it is unavailable. Cached across
 * engines; the import is deliberately inside a function so importing this
 * module stays side-effect free.
 */
function loadVoices() {
  if (!voicesPromise) {
    voicesPromise = import('./engine-voices.js')
      .then((mod) => {
        prepareVoices = mod?.prepareVoices ?? null;
        return mod && mod.VOICES && typeof mod.VOICES === 'object' ? mod.VOICES : FALLBACK_VOICES;
      })
      .catch(() => FALLBACK_VOICES);
  }
  return voicesPromise;
}

/** What the players do with a bar (players.js): fetched apart, so the page shows without it. */
let players = null;
let playersPromise = null;
const loadPlayers = () => {
  playersPromise ??= import('./players.js').then((mod) => { players = mod; }).catch(() => {});
  return playersPromise;
};

/** A phone's route to the speaker (ahead.js), once it has loaded; only a phone fetches it. */
let openAhead = null;
const loadAhead = () => import('./ahead.js').then((mod) => { openAhead = mod.openAhead; }).catch(() => {});

/** Whether a track takes the Enters rule: the built-in ones, which a genre stages. */
const hasEntryRule = (id) => TRACK_BY_ID.has(id);

/**
 * `options.rng` replaces Math.random for EVERY draw the engine makes, including
 * the reverb impulse response — a seeded generator makes a performance
 * reproducible bar for bar, which is what the property tests need.
 */
export function createEngine(initialParams, options = {}) {
  // v23: this engine's own view of its tracks. Nothing below reads a module
  // track table directly — every one of them is a floor an added track has to
  // be able to stand on top of.
  loadPlayers();
  // `?sound=ahead` and `?sound=direct` in the address force one route, to compare them.
  const asked = /[?&]sound=(ahead|direct)/.exec(globalThis.location?.search)?.[1];
  const aheadLoading = asked !== 'direct' && (asked || needsElementSink()) ? loadAhead() : null;
  let live = false;            // hands on the keys: no reserve, which they would hear as lag
  let levelled;                // what the leveller had learned on the context before this one
  let turning = null;          // the context the piece moves to next (turnOver)
  const layer = createTrackLayer();
  const {
    trackOrder, sequencedTracks, trackViews, userTrackIds, trackById,
    mixFor, autoThresholdFor: layerAutoThresholdFor, voiceSetFor, stageIndexOf, stageBars,
  } = layer;

  let params = sanitiseParams(initialParams, DEFAULT_PARAMS, trackOrder());
  layer.setUserTracks(params.userTracks);

  /**
   * v0.0.198: the per-track OVERRIDE, when this piece set one, else the
   * registry's own ladder position (`layerAutoThresholdFor`, unchanged for a
   * piece that never touched the field — the byte-identity guarantee).
   */
  const autoThresholdFor = (name) => {
    const track = params.tracks && params.tracks[name];
    const override = track && Number.isFinite(track.autoThreshold) ? track.autoThreshold : null;
    return override !== null ? override : layerAutoThresholdFor(name);
  };
  /** The bar a track may first sound in: its own `entersAt`, else its staged turn. */
  const stageBarOf = (name) => {
    const own = params.tracks && params.tracks[name] ? params.tracks[name].entersAt : undefined;
    return Number.isFinite(own) ? own : stageIndexOf(name);
  };
  /**
   * The share of its full randomness the bar being planned is played with: 1,
   * or where the piece loosens up (`params.loosens`) what it opens with,
   * rising, slowly at first, to 1 so many bars after the last player is in.
   */
  function loosened() {
    const { loosens } = params;
    if (!loosens) return 1;
    const last = Math.max(0, ...trackOrder().filter((name) => params.tracks[name].state !== 'off').map(stageBarOf));
    const through = clamp(currentBarNumber / Math.max(1, last + loosens.bars), 0, 1);
    return loosens.from + (1 - loosens.from) * through * through;
  }
  let rng = options && typeof options.rng === 'function' ? options.rng : Math.random;
  /** Run `plan` with every draw it makes taken from `stream`, then hand the piece's rng back. */
  function withStream(stream, plan) {
    const piece = rng;
    rng = stream;
    try { return plan(); } finally { rng = piece; }
  }

  let ctx = null;
  let graph = null;
  let voices = null;
  let isRunning = false;
  let starting = false;        // start() is between its first await and running
  let lead = LOOKAHEAD;        // seconds scheduled ahead, in a visible tab
  let leadUntil = 0;           // ctx time it may come back down
  let wakeDue = null;          // ctx time the next wake was asked for
  let ticker = null;           // { stop() } — Worker-backed, or setInterval fallback
  let suspendTimer = null;
  let ctxSampleRate = 0;       // hardware rate at context creation (iOS can change it)
  let idleSuspended = false;   // the engine suspended the context itself to save power
  let paused = false;          // v26: held mid-piece — the clock is suspended, nothing cleared
  let waking = null;           // the page's poke still waiting, which a second one joins
  let lastState = null;        // ctx.state as handleStateChange last saw it
  let heldOutside = false;     // the lock screen paused the piece, not the page
  let askedAt = -Infinity;     // Date.now() when the context was last asked back
  let wakesAsked = 0;
  let interruptions = 0;
  let freshStarts = 0;         // contexts thrown away because a press got no sound from them
  let proof = 0;               // the newest soundOrFresh(); an older one gives way
  let clockRan = false;        // some context's clock has been seen to move
  let closing = null;          // the close a new context waits for (throwAway)
  let heardBars = [];          // the last bars scheduled, for rewind()
  const again = new Map();     // bar number → its decisions, to be played again after a rewind
  let restrike = false;        // the first of those strikes the chord it was in
  let pauseTimer = null;       // 2026-10-30: the suspend waiting out pause()'s fade
  let output = null;           // { mode: 'element', streamDest, el } | { mode: 'direct' }
  const liveNotes = new Set(); // { handle, end } cancel handles for sounding notes
  // Notes off the books that are still to be heard out: a mono note released at
  // the next onset, a note the power budget took. In a hidden tab that onset is
  // up to 2.5 s ahead, so a Stop must reach these too (cancelLiveNotes).
  const leavingNotes = new Set();

  // v21 reverbTail. `reverbBudget` is the governor's cap (Infinity = uncapped);
  // `reverbTarget` is the tail the live or in-flight IR is for; `reverbFades`
  // are the outgoing convolvers, each waiting out its own crossfade.
  let reverbBudget = Infinity;
  let reverbTarget = null;
  let reverbBuildTimer = null;
  const reverbFades = new Set();   // { convolver, ret, timer }
  // v12 mono: the note each monophonic track currently has sounding, so the
  // next one can either slur into it or replace it.
  const monoNotes = new Map(); // track → { entry, handle, freq, until, voice }

  // Graceful ending state
  let finishRequest = null;    // { promise, resolve, fadeSeconds } while finishing
  let outroStarted = false;    // the closing bar has begun and the fade is running
  // The written ending being played: `{ bars, at, slows }`, `at` the bar of it
  // sounding, its last bar the closing one. Null with none.
  let ending = null;
  // The last exponential ramp written to the output gain ({t0, v0, t1, v1}),
  // or null when something else (a pause's or a resume's target decay) wrote
  // it since. beginOutro's Firefox fallback reads the ramp's own value at the
  // closing bar from it (2026-11-06 audit) — see outputRampAt.
  let outputRamp = null;
  let outroScheduled = false;  // the closing bar is fully scheduled: stop generating
  let finishDeadline = 0;      // ctx time at which the outro is silent
  let finishTimer = null;

  // Scheduler state
  let nextPulseTime = 0;
  let pulseIndex = 0;
  let bar = null;              // tempo/metre snapshot, refreshed at each bar start
  let barIndex = 0;            // bars since start(), for events
  let currentBarNumber = 0;    // barIndex of the bar being scheduled (barIndex runs ahead)
  let currentBarTime = 0;      // ctx time of that bar's downbeat — the humanisation floor
  let delayTarget = 0;

  // Repeat brackets (v15): the bar range the piece is looping over, and the
  // realised decisions of every bar in it — captured on the first traversal,
  // replayed verbatim on every later pass.
  let loopRegion = null;            // { start, end } — end exclusive
  const loopCapture = new Map();    // bar number → that bar's captured decisions
  let loopRecord = null;            // the record the bar being scheduled reads/writes

  // Structure state
  let structureKey = '';
  let structureBar = 0;        // bars since this structure started
  // v0.0.316: each loop slot's chord length while the piece is held (chordSpanBars).
  const heldChordSpans = new Map();
  let currentSection = { label: 'A', intensity: 0.35 };
  let sectionAnnounced = false;

  // Harmonic state — the v11 hook: one loop, mutated, banked, recalled.
  let hook = null;             // the variant currently sounding
  let hookIndex = 0;           // slot within the loop
  let hookFresh = false;       // the loop has been established but not yet sounded
  let hookPass = 0;            // completed loop passes since the hook was established
  let hookStable = 0;          // passes the current variant has survived unmutated
  let hookRecallAt = 0;        // the pass at which the next recall is due
  const hookBank = createVariantBank({ size: HOOK_BANK_SIZE, clone: cloneHook });
  let hookSectionPending = false; // a section changed: re-pick a variant at the next pass
  let hookSeedKey = '';        // the harmony.seed the sounding loop was established from
  // "Chord loop as voiced": the harmony.voicing the sounding loop last adopted,
  // the loop as established (before any move — what the recipe names as Now),
  // and the In-turn cursor through the rule's pool.
  let hookVoicingKey = '';
  let hookBase = null;
  let hookTurn = 0;
  // A chord longer than the bars it has been given so far (a bar and a half, or
  // one that began at the half bar): what is left of it, in bars.
  let chordRest = 0;
  // The song form's own stream (changesStream), and whether a re-roll has asked
  // for new chords when the form next comes round.
  let changesRng = null;
  let changesAsked = false;
  let changesComing = null; // the next time through, where something has asked ahead
  let chordDegree = 0;
  let chordInversion = 0;
  let chordExtension = 0;
  let chordWritten = null;    // { degree, root, quality } while the chord sounding is a written one
  let chordBarsLeft = 0;
  // Jam (the band follows the player): on, the recent onsets { midi, at, vel }
  // (midi null for a kit pad, which counts for dynamics only), the degree the
  // band is following (null = its own loop), the last moment a note sounded
  // (struck or let go: jamLastOnset, named before releases counted), and the
  // dynamics lift on the section intensity. See setJam.
  let jamOn = false;
  const jamNotes = [];
  let jamChord = null;
  let jamLastOnset = -Infinity;
  let jamLift = 0;
  let jamName = null;
  // The chord followed when it is one the player played (recogniseChord): {
  // degree, root, quality, extension, pc, name }, sounded as written. Null
  // while jamChord is a degree of the mode (a melody harmonised, a lone note).
  let jamWritten = null;
  // A chord recognised and not yet landed, and when its last note was struck.
  let jamAsk = null;
  let jamReadAt = -Infinity;
  // The band is sounding a chord Jam put there (setHarmonyTo), and this
  // barline strikes a chord again in the middle of its bars: Jam has put the
  // band on another (jamBar), or the key has changed under a loop that says
  // its lengths.
  let barReplays = false;      // the bar being scheduled is a repeat's replay
  let jamPlaced = false;
  let jamTurn = false;
  // Whether how hard and how busily the player plays lifts the band.
  let jamDynamics = true;
  // Jam for a melody instrument (setJamListen, jamBreath, jamBend): how the
  // band listens ('chords' | 'melody' | 'auto'), the breath samples { at, v }
  // from the page's breath/expression controller, and the pitch bend now (in
  // semitones) with the time it was last moved. See setJamListen.
  let jamListen = 'auto';
  // Jam "Follow my tempo" (setJamTempo): opt-in, off by default. When on with
  // Jam on, every player onset feeds src/scripts/jam-tempo.js, it is read at
  // each barline, and a confident proposal is queued and landed at the NEXT
  // barline through setParams({ bpm }) — the Tempo dial's own path. Off, the
  // follower is never fed and nothing moves. See docs/jam-follow-notes.md.
  let jamFollowTempo = false;
  let jamTempoFollower = null;
  let jamTempoPending = null;
  let jamTempoConfidence = 0;
  let jamTempoSetting = false;
  // Jam "Follow my key" (setJamKey): opt-in, off by default. Finished notes
  // (pitch class, beats sounded, strong beat) feed src/scripts/jam-key.js,
  // read at each barline; a change it proposes is queued and applied at the
  // next SECTION boundary (the next barline when the structure has none)
  // through setParams({ root, mode }), the user's own key change, so the old
  // pad is released (PAD_RELEASE) at that barline.
  let jamFollowKey = false;
  let jamKeyFollower = null;
  let jamKeyPending = null;
  let jamKeySetting = false;
  // 'auto': the texture it last settled on, and the contrary bars in a row.
  let jamHeardAs = null;
  let jamHeardFlip = 0;
  // The chord name waiting to replace the shown one, and its bars running.
  let jamNamePending = null;
  let jamNameRun = 0;
  // The last Jam barline and the bar length then (the window after a tempo
  // change is the elapsed bar's own length).
  let jamLastBarAt = -Infinity;
  let jamLastBarDur = null;
  const jamBreathSamples = [];
  let jamBendSt = 0;
  let jamBendSince = 0;
  // The late re-hearing (jamLate): one record per Jam barline still being
  // played or queued ({ time, bar, decidedAt, the state it decided from, the
  // degree pad and bass play }), the pad and bass notes the piece has sent
  // while Jam is on ({ track, midi, at, dur, vel, pan }, logged from the
  // engine's own 'note' stream), and whether a note has arrived since the
  // bass last listened. See jamLate.
  const jamRecs = [];
  const jamLog = [];
  let jamLogOff = null;
  let jamMoveDirty = false;
  let jamMovedAt = -Infinity;
  // Follow my tempo's phase nudge: seconds the bar that is playing ends late
  // (or early), toward where the player's beat sits. See jamBar.
  let jamPhaseNudge = 0;
  // Chord length in beats (harmony.beats): the bar's chords, one entry per
  // chord in force — { beat, degree, inversion, extension } — or null when the
  // bar has ONE chord, which is every bar unless harmony.beats is set. Read
  // through chordAtBeat()/withChordAt(), never directly.
  let barChords = null;
  // The pad's plan for this bar's later chords (null: no pad, or resting).
  let barPadPlan = null;
  // This bar's chord rhythm, { plan, beats }, or null when the pad holds its chords.
  let barStabs = null;

  // Pad breathing (v11)
  let padSwellPhase = 0;       // position in the pad's four-bar dynamic contour
  let padRested = true;        // the chord span just gone was a rest: true at a
                               // start, so a piece never opens on a silent pad
  // The plan of the chord the pad last struck (null when it rested on it or
  // the pad was off), so a repeat that opens mid-chord can strike that chord
  // again on each replay.
  let lastPadStrike = null;

  // The v14 silence floor: tracks promoted for one bar to cover a gap, how
  // many bars have now passed with nothing audible, and the end of the last
  // note the engine scheduled (how far the piece is covered to).
  const promoted = new Set();
  let silentRun = 0;
  let lastNoteEnd = 0;
  // The bar's bass line, planned at the barline and SENT a pulse at a time:
  // each entry waits for the pulse it falls in.
  let bassQueue = [];

  // Melodic state — the v12 motif: one cell per section, developed bar by bar,
  // banked and recalled through the same machinery as the hook.
  let motif = null;              // the cell every melody bar is a development of
  let motifPhrase = 0;           // phrases the current cell has been heard through
  let motifSalience = 0;         // phrases it has survived without being replaced
  let motifSectionPending = false; // a section changed: re-pick a cell at the next phrase
  let motifPending = null;       // a cell the hook's recall asked the melody to bring back
  let openingMotif = null;       // the cell this performance opened on — what the recipe names
  let phraseBar = 0;             // bar within the current phrase
  const motifBank = createVariantBank({ size: MOTIF_BANK_SIZE, clone: cloneMotif });

  // The bass's per-section groove, drawn once per section rather than per bar,
  // and the bar count it is developed against.
  let bassGroove = null;
  let bassGrooveKey = '';
  let bassGrooveBar = 0;
  let bassGrooveOpLast = 'state';
  // v0.0.203: the groove rule's live state. `grooveChoice` is the Now that is
  // playing (the four choices the current groove was built from);
  // `grooveOpening` the first one this performance stated, which is what the
  // recipe names when no rule says otherwise. `grooveNowPending` makes the
  // next statement take the rule's Now (at start, and after an edit that
  // sends one); `grooveDirty` forces a restatement at the next bar without
  // restarting the section's four- and eight-bar clocks.
  let grooveChoice = null;
  let grooveOpening = null;
  let grooveNowPending = true;
  let grooveDirty = false;
  // v0.0.316 (int316): the rng a Change re-draw of the groove is decided and
  // built with — a side stream, never the piece's rng (planBass). Null when
  // the next build is not a re-draw.
  let grooveRedrawRng = null;
  let grooveRedraws = 0;
  // 2026-12-18: the bass GROOVE's own stream — every draw the groove makes
  // (its build, its bar-by-bar development, its rule's Chance and Pool, its
  // velocity jitter) comes from here, never from the piece's rng. Seeded by
  // ONE draw of the piece's rng the first time a performance's groove needs
  // it (bassStream), so a fixed-seed piece still plays the same bass and a
  // piece with no generated bass draws nothing extra. Before it, a re-draw
  // that fired changed how many draws the new groove's notes took from the
  // piece's rng, which shifted every later pad voicing, chord and melody
  // note: a bass-only change re-shuffled the whole piece from that bar on
  // (TODO, 2026-12-15).
  let bassRng = null;
  let bassSeed = 0;
  function bassStream() {
    if (!bassRng) {
      bassSeed = Math.floor(rng() * 4294967296);
      bassRng = seededStream(bassSeed);
    }
    return bassRng;
  }
  // A walked line draws nothing from that stream: each of its choices is a pure
  // function of the seed and of where it is, so Walk never moves the groove.
  const walkHash = (...where) => hashWalkKey(`${bassSeed}|${where.join('|')}`);
  let chordStartBar = 0; // the bar the chord sounding began in
  let lastChordBar = 0; // the bar the latest chord began in, half way through or not
  let bassRerolls = 0;   // times the bass has been re-rolled
  let patternMade = null; // bass-pattern.js's own pattern, as it is by this bar
  let turnsTaken = null; // turns.js's own account of who has played how much,
  let turnPlayers = null; // and who of them plays in this bar
  /** Who of the tracks that take turns is in, from this bar on. */
  function takeTurns() {
    const tracks = params.tracks;
    const taking = trackOrder().filter((name) => tracks[name].state === 'auto' && tracks[name].plays);
    if (!taking.length || !players) { turnPlayers = null; return; }
    if (turnPlayers && pieceHeld()) return;
    bassStream();
    turnsTaken ??= players.makeTurns((key) => seededWalkDraw(bassSeed, `turns|${key}`));
    const loop = hook?.bars ? hook.bars.reduce((sum, bars) => sum + bars, 0) : (hook?.degrees.length ?? 0) * params.harmony.rhythm;
    const bars = Number.isInteger(loop) && loop >= 4 ? loop : 16;
    const intro = introBars();
    // Everyone has come in, and the loop has come round, before anyone rests.
    const last = Math.max(...taking.map(stageBarOf));
    turnPlayers = turnsTaken.at(currentBarNumber, {
      tracks: taking.map((name) => ({ name, share: tracks[name].plays })),
      turns: params.turns ?? { min: 4, max: 12 },
      loop: bars,
      from: intro + Math.max(0, Math.ceil((last - intro) / bars)) * bars,
      least: Math.max(0, 2 - trackOrder().filter((name) => tracks[name].state === 'on').length),
    });
  }
  /** How many bars the intro has. */
  const introBars = () => (params.harmony.intro ? chordBars(params.harmony.intro).length : 0);
  let walkedRoot = null; // the root of the last bar walked on one chord, and how
  let walkedBars = 0;    // many bars before it had the same
  /** The bass's figure for a bar of `count` beats: the same one all piece long. */
  const bassFigure = (count) => {
    bassStream();
    return players.makeFigure({ seed: walkHash('figure', bassRerolls), count, skips: params.tracks.bass.walkingSkips ?? 0 });
  };
  let grooveSectionMoment = false;
  let groovePiecePending = true;
  // The line's lay-back: ONE constant every bass note of the section shares
  // (v24). Null until the groove — or, on a manual grid, the first bar — draws it.
  let bassPocket = null;
  let bassPocketAmount = 0; // the Timing spread amount bassPocket was drawn at

  // Realised bar plans (see planFor): every random draw a bar needs is made
  // once, at the barline, so hold can replay a bar identically.
  let melodyPlan = { motifDerived: false, notes: [] };
  let melodyShift = 0;         // the bar's octave transposition into the register band
  let responder = null;        // the instrument answering the melody this bar (v14)
  let texturePlan = [];
  // 2026-12-18: ctx time the continuous texture's notes sound until (the
  // latest end of any it has planned): a pulse starting with nothing left
  // sounding is owed a note.
  let textureCoverEnd = 0;
  let arpPlan = null;
  let percussionPlan = [];
  // v23: one realised plan per user track, in creation order — `{ kit, events }`,
  // a kit's lane hits or a melodic line's notes.
  const userPlans = new Map();
  let arpCursor = 0;           // position in the note sequence
  // v0.0.217 phase process: how many beats the copy has fallen behind the
  // lead at the start of the NEXT bar, and at the start of the bar being
  // played; and the copy notes a bar's lag pushed past its own barline,
  // sounded early in the bar after (see schedulePulse).
  let arpPhaseLag = 0;
  let arpPhaseBarLag = 0;
  let arpPhaseCarry = [];
  // v0.0.228 additive process: where the cell stands at the next bar's first
  // arp slot (planArpAdditive's state), and this bar's slot → cell map.
  let arpAdditiveNext = null;
  let arpAdditiveBar = null;
  let autoArpSteps = null;
  // The dial-set density the auto arp's mask was drawn at (2026-11-06 hunt):
  // every stock genre compiles repetition 1, so the "reroll" below never
  // fires, and the mask drawn in the first bar outlived every turn of the
  // arp's Density or Complexity — 6 notes a bar at Density 0. A change in
  // what the DIALS ask for redraws it; the section's intensity does not.
  let autoArpKey = null;
  let percussionBank = [];
  let bankTimeSignature = null; // metre the phrase/percussion banks were made in

  // Randomisation state
  const walkPhases = new Map();     // `${track}:${param}` → walk position in [0, 1]
  // v0.0.216: how many bars each track's walks have stepped this performance
  // (a held or frozen bar does not count) — what a SEEDED walk opened late
  // replays to, so its position never depends on WHEN something first read it.
  const walkTicks = new Map();
  // v0.0.216: walk positions a recipe asked for, landed at the next barline
  // (never mid-bar: nothing may change instantaneously while it is sounding).
  const pendingWalkPositions = new Map();
  const held = new Set();           // tracks whose bar plan is frozen right now
  const frozenPlans = new Map();    // plan key → the plan a held track replays
  const pendingRandomise = new Set(); // tracks to re-roll at the next barline
  const activeSequencer = new Map();  // track → index into tracks[t].sequencers
  // Tracks that have played at least one bar since the transport started. The
  // FIRST bar of a sequence is slot 0, so the advance below skips it once.
  const sequencerPlayed = new Set();
  // The kit's fill rule (sanitiseTabRule): the tab a playing fill hands back
  // to, the last fill tab drawn (In turn walks on from it), and the tracks
  // whose once-per-piece fill has had its moment. All ephemeral.
  const fillReturn = new Map();
  const fillLast = new Map();
  const fillPieceSpent = new Set();
  // vary.voice wander: EPHEMERAL, so it never reaches params/getParams.
  const wanderedVoice = new Map();  // track → the voice id actually sounding
  // v0.0.162 (his 128 a): the section's draw from a track's voiceWeights —
  // ephemeral like the wander; getParams keeps reporting the user's config.
  const sectionVoice = new Map();   // track → the voice this section drew
  // v0.0.195: the voice the track's RULE drew (ephemeral like the wander, so
  // getParams keeps reporting the pick — Now — and the resolved view the draw).
  const ruleVoice = new Map();
  const pieceDrawPending = new Set(); // tracks whose 'piece' rule may draw at bar 0
  // Per-kind patch merges (v14 kit), by `${track}:${voice}:${kind}`.
  const kindPatches = new Map();
  // The same merges with every v7 range resolved to a number, thrown away each
  // bar so a ranged patch drifts instead of freezing at its first resolution.
  const resolvedPatches = new Map();

  // v9 cost accounting
  let maxNotes = Infinity;          // power budget: simultaneous sounding notes
  let statsStart = 0;               // ctx time the note-rate window started
  // Pulses the scheduler reached AFTER their own start time: the main thread
  // was held past the lookahead and whatever that pulse plays starts late or
  // not at all — the one starvation a listener hears. Cumulative for the
  // engine's life (a monotonic count is what a governor compares between
  // ticks); getStats().late publishes them.
  let lateCount = 0;
  let lateWorst = 0;                // seconds, the furthest behind any pulse was
  let lateLastAt = 0;               // ctx time of the last late pulse
  let lateWake = 0;                 // seconds, the furthest behind any wake was
  let lateDropped = 0;              // notes left out because their moment had passed
  const noteTimes = new Map();      // track → recent note onsets (ctx seconds)

  // v23: the chains of removed tracks, waiting on their own last note. Cutting
  // a note that is still ringing is exactly the click the 50 ms-fade rule
  // exists to prevent, so a chain is unwired only once nothing it carries is
  // still sounding — immediately, on a stopped engine.
  const retiring = new Map();       // track → its chain, still ringing out

  const listeners = new Map();
  /** Whether the loop playing (or about to be established) is written chords. */
  const loopWritten = () => (hook ? Boolean(hook.written) : Boolean(params.harmony.changes) || seedIsWritten(playingSeed()));
  /** The scale the piece's degrees count, whatever chord is sounding. */
  const modeScale = () => (loopWritten() ? writtenBase(params.mode) : SCALES[params.mode]);
  /** The scale of `chord` (`{ written }`): its own when written, else the mode's. */
  const scaleOf = (chord, mode = params.mode, base = modeScale()) => (chord.written
    ? chordScale(mode, chord.written.root, chord.written.quality, chord.written.degree) : base);
  /** The scale of the chord sounding now. Same length as modeScale, always. */
  const scale = () => scaleOf({ written: chordWritten });

  // -- events ----------------------------------------------------------------

  function on(type, callback) {
    if (typeof type !== 'string' || typeof callback !== 'function') return () => {};
    if (!listeners.has(type)) listeners.set(type, new Set());
    listeners.get(type).add(callback);
    return () => {
      const set = listeners.get(type);
      if (set) set.delete(callback);
    };
  }

  function emit(type, payload) {
    const set = listeners.get(type);
    if (!set || !set.size) return;
    for (const callback of [...set]) {
      try {
        callback(payload);
      } catch {
        // A faulty listener must never take the scheduler down with it.
      }
    }
  }

  // -- randomisation core ----------------------------------------------------

  /**
   * One bounded random walk per (track, param), stepped once a bar. A range
   * value drifts coherently rather than jumping per note, which is the whole
   * point of the v7 dual dial: the listener hears a slow change of mind, not
   * noise. Reflecting at the ends keeps the walk inside [0, 1] without piling
   * probability mass up against a hard clamp.
   */
  const WALK_STEP = 0.15;

  // v0.0.167: what the CURRENT bar begins, for sampling-gated walks. Set at
  // the top of scheduleBar (section) and just before advanceWalks (chord —
  // read off chordBarsLeft before the harmony frame decrements it).
  let samplingSectionFresh = false;
  let samplingChordFresh = false;

  // v0.0.168 (routing phase 5, first slice): what each patched destination
  // is currently being HELD AT by its source. Recomputed once a bar under
  // the same sampling gate a walk obeys, so chord/section sampling composes
  // with a route; a removed edge drops out and the internal walk resumes.
  const routedPositions = new Map();
  let lfo1Phase = 0;

  /**
   * Where a dial stands in its own travel right now, 0–1: what an edge whose
   * source is `param.<address>` delivers. A spread dial is read where its walk
   * (or its own source) has put it this bar, a dial that follows another (Auto,
   * a track's Swing) at what it follows, and a log dial by its travel rather
   * than its units, so half way round Cutoff is half way through the span it
   * drives. undefined when the piece has no such dial: that edge is inert.
   */
  function dialPosition(address) {
    const row = sourceDialRow(address);
    const { owner, dial } = splitAddress(address);
    if (!row) return undefined;
    let value;
    if (owner === GLOBAL_OWNER) {
      const span = params.spans ? params.spans[dial] : null;
      value = span ? resolveRange(owner, dial, span) : params[dial];
    } else if (!params.tracks[owner]) {
      return undefined;
    } else if (dial === 'randomness') value = macroAmount(owner);
    else if (dial === 'dissonance') value = trackDissonance(owner);
    else if (dial === 'swing') value = trackSwing(owner);
    else if (dial === 'density') value = trackDensity(owner);
    else if (dial === 'passingNotes') value = trackPassingNotes(owner);
    else if (dial === 'pan' || dial === 'timing') value = spreadCentre(owner, dial);
    else if (SOURCE_AMOUNT_DIALS[dial]) value = dialAmount(owner, SOURCE_AMOUNT_DIALS[dial]);
    else if (Object.prototype.hasOwnProperty.call(SOURCE_TRACK_DIALS, dial)) value = resolveRange(owner, dial, params.tracks[owner][dial]) ?? 0;
    else {
      const { voiceId, section, field } = patchDialParts(dial);
      const fieldOf = (patch) => (patch && patch[section] ? patch[section][field] : undefined);
      const bank = params.patches[owner];
      const entry = voiceBank(owner)[voiceId];
      const stored = fieldOf(bank && bank[voiceId]);
      value = resolveRange(owner, dial, stored === undefined ? fieldOf(entry && entry.defaults) : stored);
    }
    if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
    const [lo, hi] = row.domain;
    const at = clamp(value, lo, hi);
    return clamp(row.curve === 'log'
      ? Math.log(at / lo) / Math.log(hi / lo)
      : (at - lo) / (hi - lo), 0, 1);
  }

  function routingSourceValue(source) {
    const read = paramSourceAddress(source);
    if (read) return dialPosition(read);
    if (source === 'lfo.1') {
      return clamp(0.5 - Math.cos(lfo1Phase * Math.PI * 2) * 0.5, 0, 1);
    }
    if (source === 'macro.1') {
      return clamp(Number.isFinite(params.macro1) ? params.macro1 : 0.5, 0, 1);
    }
    return undefined;
  }

  function advanceRouting() {
    const bars = params.lfo1 && Number.isFinite(params.lfo1.bars)
      ? Math.max(1, params.lfo1.bars) : 4;
    lfo1Phase = (lfo1Phase + 1 / bars) % 1;
    const edges = Array.isArray(params.routing) ? params.routing : [];
    // A dial that drives another is itself delivered first, so a chain lands
    // whole on the barline rather than a bar late per link. The list holds no
    // loop (foldRouting), so the walk up always ends.
    const byDest = new Map(edges.map((edge) => [edge.destination, edge]));
    const delivered = new Set();
    const deliver = (edge) => {
      if (delivered.has(edge)) return;
      delivered.add(edge);
      const upstream = byDest.get(paramSourceAddress(edge.source));
      if (upstream) deliver(upstream);
      const key = toWalkKey(edge.destination);
      const track = splitAddress(edge.destination).owner;
      // Hold and freeze cover a routed dial exactly as they cover a walk:
      // the held value stands until the track is released.
      if (held.has(track) || isFrozenTrack(track)) return;
      const sampling = walkSampling(key);
      if (routedPositions.has(key)) {
        if (sampling === 'chord' && !samplingChordFresh) return;
        if (sampling === 'section' && !samplingSectionFresh) return;
      }
      const value = routingSourceValue(edge.source);
      if (value !== undefined) routedPositions.set(key, value);
      // The dial it read has gone (its track was removed, or a source voice
      // has no such field): the destination's own walk takes it back.
      else routedPositions.delete(key);
    };
    edges.forEach(deliver);
    for (const key of [...routedPositions.keys()]) {
      if (!byDest.has(toAddress(key))) routedPositions.delete(key);
    }
  }

  /** The sampling this walk key follows: its override, else bar (the
   * registry default for every row today — when rows diverge, this is where
   * the registry's own sampling column gets read). */
  function walkSampling(key) {
    const token = params.sampling ? params.sampling[toAddress(key)] : undefined;
    return token === 'chord' || token === 'section' ? token : 'bar';
  }

  function walk(track, param) {
    const key = `${track}:${param}`;
    // v0.0.168: a patched destination's position IS its source — the edge
    // replaces the internal randomiser (D4: one slot, nothing sums).
    const routed = routedPositions.get(key);
    if (routed !== undefined) return routed;
    let position = walkPhases.get(key);
    if (position === undefined) {
      const seed = walkSeedFor(track);
      position = seed === null ? rng() : seededWalkStart(track, key, seed);
      walkPhases.set(key, position);
    }
    return position;
  }

  /** v0.0.216: this track's walk seed, or null while its walks use the piece rng. */
  function walkSeedFor(track) {
    const config = params.tracks[track];
    return config && Number.isInteger(config.walkSeed) ? config.walkSeed : null;
  }

  /** v0.0.216: is this walk key one its track holds still (tracks[t].walkHold)? */
  function walkIsHeld(track, key) {
    const config = params.tracks[track];
    return Boolean(config && config.walkHold && config.walkHold.includes(key.slice(key.indexOf(':') + 1)));
  }

  /** v0.0.216: one step of the bounded reflecting walk, given its draw. */
  function reflectStep(track, position, draw) {
    let next = position + (draw * 2 - 1) * walkStep(track);
    if (next < 0) next = -next;
    if (next > 1) next = 2 - next;
    return clamp(next, 0, 1);
  }

  /**
   * v0.0.216: where a seeded walk stands when something first reads it — its
   * seeded start, stepped once for every bar the track's walks have already
   * stepped, so a dial first read on bar 9 stands where it would had it been
   * read on bar 0. Only the plain 'drift' walk sampled per bar replays: a
   * shaped drift follows its own phase, and a chord/section-sampled walk's
   * steps depend on the chord loop rather than the bar count.
   */
  function seededWalkStart(track, key, seed) {
    let position = seededWalkDraw(seed, key);
    if (driftShapeFor(track) !== 'drift' || walkSampling(key) !== 'bar' || walkIsHeld(track, key)) {
      return position;
    }
    const ticks = walkTicks.get(track) || 0;
    for (let i = 0; i < ticks; i++) position = reflectStep(track, position, seededWalkDraw(seed, key, position));
    return position;
  }

  /** v0.0.216: land the positions a recipe asked for (see applyRecipe). */
  function landPendingWalkPositions() {
    if (!pendingWalkPositions.size) return;
    for (const [key, position] of pendingWalkPositions) {
      const track = key.slice(0, key.indexOf(':'));
      if (params.tracks[track]) walkPhases.set(key, position);
    }
    pendingWalkPositions.clear();
    resolvedPatches.clear();
  }

  /** Which shape this track's spreads follow between their two ends. */
  function driftShapeFor(track) {
    const config = params.tracks[track];
    return config && DRIFT_SHAPES.includes(config.driftShape) ? config.driftShape : DEFAULT_DRIFT_SHAPE;
  }

  /** How many bars one pass of a shaped drift takes. */
  function driftBarsFor(track) {
    const config = params.tracks[track];
    const bars = config && Number.isFinite(config.driftBars) ? config.driftBars : DEFAULT_DRIFT_BARS;
    return Math.max(1, Math.round(clamp(bars, DRIFT_BARS_RANGE[0], DRIFT_BARS_RANGE[1])));
  }

  // One phase counter per shaped walk key, in bars. Kept beside walkPhases
  // rather than inside it because the phase is a COUNT and the walk position
  // is a value — folding them would make a resumed piece jump.
  const driftPhases = new Map();
  // The value a `step` (sample-and-hold) source is holding, per walk key.
  const stepHolds = new Map();
  // v0.0.231: which way a pingpong step rule is travelling, per walk key.
  const stepDirections = new Map();

  /**
   * The value a step source takes when it fires, by its step rule. `absolute`
   * draws exactly as every build has (so a piece with no rule is untouched);
   * the relative rules move from the held value by the track's walk step,
   * and the deterministic ones make no draw at all.
   */
  function stepRuleNext(track, key, previous, draw) {
    const rule = params.stepRule ? params.stepRule[toAddress(key)] : undefined;
    if (!rule || previous === undefined) return draw();
    const size = walkStep(track);
    const snap = (v) => +clamp(v, 0, 1).toFixed(9);
    if (rule === 'walk') return reflectStep(track, previous, draw());
    if (rule === 'up') return snap(previous + size);
    if (rule === 'down') return snap(previous - size);
    if (rule === 'cycle') return previous >= 1 - 1e-9 ? 0 : snap(previous + size);
    if (rule === 'pingpong') {
      let dir = stepDirections.get(key) ?? 1;
      if (previous >= 1 - 1e-9) dir = -1;
      else if (previous <= 1e-9) dir = 1;
      stepDirections.set(key, dir);
      return snap(previous + dir * size);
    }
    return draw();
  }

  /**
   * The next walk position for a shaped drift. `driftRate` still scales it, so
   * the one dial that already meant "how fast does this move" keeps meaning
   * that for every shape rather than only for the random one.
   */
  function shapedNext(track, key, position, shape) {
    const bars = driftBarsFor(track);
    const rate = params.tracks[track] && typeof params.tracks[track].driftRate === 'number'
      ? clamp(params.tracks[track].driftRate, DRIFT_RATE_RANGE[0], DRIFT_RATE_RANGE[1])
      : DEFAULT_TRACK_DRIFT_RATE;
    const step = rate / bars;
    // A pass starts at its own start, so a 16-bar rise is at its lowest in bar 1
    // and its highest in bar 16. (Sample and hold counts as it always has.)
    const phase = ((driftPhases.get(key) ?? (shape === 'step' ? 0 : -step)) + step) % 1;
    driftPhases.set(key, phase);
    if (shape === 'rise') return phase;
    if (shape === 'fall') return 1 - phase;
    if (shape === 'cycle') {
      // An LFO: a sine over the pass, so it arrives back where it started and
      // keeps going — the difference between a swell (one gesture) and a
      // vibrato/tremolo (a shape the piece lives inside).
      return clamp(0.5 - Math.cos(phase * Math.PI * 2) * 0.5, 0, 1);
    }
    if (shape === 'step') {
      // Sample and hold: one value per pass, held flat. The draw happens when
      // the phase WRAPS, so the rate dial means the same thing here as
      // everywhere else, and a held or frozen track never reaches this code.
      const previous = stepHolds.get(key);
      if (previous === undefined || phase < step) {
        // v0.0.203: a seeded track's sample-and-hold draws off its own path.
        const seed = walkSeedFor(track);
        const drawn = stepRuleNext(track, key, previous,
          () => (seed === null ? rng() : seededWalkDraw(seed, key, previous ?? position)));
        stepHolds.set(key, drawn);
        return drawn;
      }
      return previous;
    }
    // swell: up over the first half, back down over the second.
    return phase < 0.5 ? phase * 2 : (1 - phase) * 2;
  }

  /** v21: this track's walk step, driftRate scaling the ±0.15/bar default. */
  function walkStep(track) {
    const config = params.tracks[track];
    const rate = config && typeof config.driftRate === 'number'
      ? config.driftRate : DEFAULT_TRACK_DRIFT_RATE;
    return WALK_STEP * clamp(rate, DRIFT_RATE_RANGE[0], DRIFT_RATE_RANGE[1]);
  }

  function advanceWalks() {
    // v14 random/hold merge: randomness 0 IS a hold, so a track sitting at 0
    // drifts by nothing at all.
    const frozen = new Set(trackOrder().filter(isFrozenTrack));
    // v0.0.216: the bar count a seeded walk opened late replays to.
    for (const name of trackOrder()) {
      if (!held.has(name) && !frozen.has(name)) walkTicks.set(name, (walkTicks.get(name) || 0) + 1);
    }
    for (const [key, position] of walkPhases) {
      // SPEC-CRITIC [hold/prob] → ruling 5: hold freezes every draw the bar
      // makes, and the walk step is one of them. A held track's ranged params —
      // step probability included — therefore sit still until it is released.
      const track = key.slice(0, key.indexOf(':'));
      if (held.has(track) || frozen.has(track)) continue;
      // v0.0.216: a held walk (tracks[t].walkHold) stands where it is.
      if (walkIsHeld(track, key)) continue;
      // v0.0.167: a chord- or section-sampled walk advances only on a bar
      // that BEGINS one — covering the '@global' pseudo-track for free,
      // since its phases live in the same map. Shaped drifts hold their
      // phase counters the same way: the gate sits before the shape runs.
      const sampling = walkSampling(key);
      if (sampling === 'chord' && !samplingChordFresh) continue;
      if (sampling === 'section' && !samplingSectionFresh) continue;
      // v0.0.72: a SHAPED drift advances on a fixed path instead of wandering.
      // The walk position is the same 0–1 number either way, so every consumer
      // — resolveRange, the live readouts, the dial's own live mark — is
      // untouched by this; only how the number gets from bar to bar changes.
      const shape = driftShapeFor(track);
      if (shape !== 'drift') {
        walkPhases.set(key, shapedNext(track, key, position, shape));
        continue;
      }
      // v0.0.203: a seeded track steps off its own path, decided by where
      // the walk stands; every other track draws from the piece rng as ever.
      const seed = walkSeedFor(track);
      walkPhases.set(key, reflectStep(track, position, seed === null ? rng() : seededWalkDraw(seed, key, position)));
    }
    // Every patch resolution the last bar handed out was taken against the walk
    // positions this loop has just moved, so none of them survives the barline.
    // A frozen track's re-resolution lands on the same numbers, which is what
    // makes randomness 0 hold a ranged patch still as well as a ranged plan.
    resolvedPatches.clear();
  }

  /**
   * v0.0.56: the global dials that have been spread take their new value for
   * the bar about to be scheduled. They walk on the same bounded reflecting
   * walk the per-track ranges use — a slow change of mind rather than noise —
   * under a reserved pseudo-track key, which is deliberately not a real track
   * name so a hold or a freeze on any track cannot stop the global dials
   * drifting.
   *
   * `params[key]` stays a plain number throughout; this is the only writer.
   * Anything that reads params.bpm (and the several dozen sites that do) is
   * therefore untouched by the whole feature.
   */
  const GLOBAL_WALK_KEY = GLOBAL_OWNER;
  // A drifting master level glides over most of a bar rather than stepping:
  // the walk is meant to be heard as the piece breathing, not as a fader being
  // nudged once a bar.
  const BAR_WALK_RAMP = 1.5;

  function resolveGlobalSpans() {
    const spans = params.spans;
    if (!spans) return;
    let touchedVolume = false;
    let touchedReverb = false;
    for (const key of Object.keys(spans)) {
      const span = spans[key];
      if (!span || typeof span !== 'object') continue;
      const range = NUMERIC_RANGES[key];
      if (!range) continue;
      const at = span.min + (span.max - span.min) * walk(GLOBAL_WALK_KEY, key);
      params[key] = clamp(at, range[0], range[1]);
      if (key === 'volume') touchedVolume = true;
      else if (key === 'reverbTail') touchedReverb = true;
    }
    // Most of these keys are read fresh by the bar they affect, so writing the
    // number is the whole job. Two are not: the master level and the reverb
    // tail are pushed into the audio graph when they change, and a walk that
    // moved them without pushing would be a dial that visibly drifts and is
    // inaudible — the exact failure this whole feature exists to avoid.
    if (touchedVolume) applyLevels(BAR_WALK_RAMP);
    if (touchedReverb) ensureReverbTail();
  }

  /**
   * A RangeValue as the number the schedulers (and, per ruling 9c, the voices)
   * actually consume. A plain number passes straight through and never opens a
   * walk, so a default params object makes no extra draws at all.
   */
  function resolveRange(track, param, rangeValue) {
    if (rangeValue === null || rangeValue === undefined) return null;
    if (typeof rangeValue !== 'object') return rangeValue;
    return rangeValue.min + (rangeValue.max - rangeValue.min) * walk(track, param);
  }

  /**
   * v0.0.275 (D8): is this dial patched to the track's Randomness macro —
   * the old `null`, "follow this track's randomness"? An unpatched dial's own
   * value rules, so an explicit 0 is a real "leave this alone" even when
   * Randomness is high (SPEC-CRITIC [vary-off], ruling 6/amendment 2).
   */
  function macroPatched(track, dial) {
    const list = params.tracks[track].macroPatch;
    return Array.isArray(list) && list.includes(dial);
  }

  /** The Randomness macro's value as a patched dial reads it, 0–1. */
  function macroAmount(track) {
    return clamp(resolveRange(track, 'randomness', params.tracks[track].randomness) ?? 0, 0, 1);
  }

  /**
   * A scalar dissolved dial's amount, 0–1: Dynamics, Octave wander, the voice
   * wander. The macro when patched; else the dial, walked under its legacy
   * walk key when spanned — the exact law vary.* had.
   */
  function dialAmount(track, dial) {
    if (macroPatched(track, dial)) return macroAmount(track);
    const value = resolveRange(track, DIAL_WALK_KEY[dial], params.tracks[track][dial]);
    return clamp(value ?? 0, 0, 1);
  }

  /**
   * A spread dial's scatter — Pan's full width, Timing's half-width — or the
   * macro when patched. The two old laws (±PAN_SPREAD·a, ±TIMING_SPREAD·a)
   * are this width times the same draw, so a migrated spread is exact.
   */
  function spreadAmount(track, dial) {
    if (macroPatched(track, dial)) return macroAmount(track);
    const { width } = spreadOf(params.tracks[track][dial]);
    return dial === 'timing' ? width / 2 : width;
  }

  /** A spread dial's centre: where Pan sits, how far Timing pushes or drags. */
  function spreadCentre(track, dial) {
    return spreadOf(params.tracks[track][dial]).centre;
  }

  /** A track's randomness macro as a number, resolving a v7 range via its walk. */
  function trackRandomness(track) {
    const value = resolveRange(track, 'randomness', params.tracks[track].randomness);
    return clamp(value ?? RANDOMNESS_FALLBACK, 0, 1) * loosened();
  }

  /**
   * v14: randomness 0 means HOLD — the material loops exactly, nothing drifts
   * and nothing re-rolls. The `hold` param stays a separate switch (the UI
   * drives both from the one dial), so this is the half of the merge the
   * engine owes: at 0 a track's own generators stop varying, whether or not
   * anything set hold.
   *
   * v21: read from the STORED value (randomnessIsHold), not the resolved one.
   * The default randomness is a range now, and a range whose walk dipped to
   * zero for one bar is a quiet bar, not a hold — only a span pinned at the
   * bottom freezes the track.
   */
  function isFrozenTrack(track) {
    // v0.0.170: a routing edge may address something that is not a track at
    // all — '@global' is how a global dial is addressed, and a share link
    // outlives the setup it was made in, so an edge naming a track this piece
    // no longer has is ordinary. Nothing that is not a track can be frozen,
    // and asking one for its randomness used to kill the scheduler on the
    // first bar it drew. advanceWalks reaches the same answer by testing a
    // Set built from trackOrder(); this is the same law, asked track-wise.
    const config = params.tracks[track];
    return config ? randomnessIsHold(config.randomness) : false;
  }

  /**
   * v0.0.316: the WHOLE piece is held — every track's randomness is a hold,
   * which is what the Simple tab's Change dial writes at Never. The owner, by
   * ear on v0.0.314: "Never clearly does not hold: instruments drop out and
   * the music changes a lot". A per-track hold freezes that track's own
   * material while the harmony moves on underneath it (ruling 5, unchanged);
   * a piece-wide one also holds what belongs to no single track: the
   * structure does not move to a new section (so no Auto track joins or
   * leaves), the chord loop is not mutated or recalled, and an 'auto' chord
   * length repeats each slot's first length rather than redrawing it. The
   * loop still PLAYS round — only nothing new is written into it. Anything
   * the player changes (a new seed, a Now, a structure) still lands.
   */
  function pieceHeld() {
    const order = trackOrder();
    return order.length > 0 && order.every(isFrozenTrack);
  }

  /** A track's dissonance (v14): how far it may stray from the group chord. */
  function trackDissonance(track) {
    const config = params.tracks[track];
    if (!config || config.dissonance === undefined) return 0;
    return clamp(resolveRange(track, 'dissonance', config.dissonance) ?? 0, 0, 1);
  }

  /**
   * v21 per-track swing: the track's own amount, or the global dial when it is
   * following (null). Read once per bar into the bar snapshot, exactly as the
   * global one is, so a change of feel lands on a barline.
   */
  function trackSwing(track) {
    const own = params.tracks[track].swing;
    if (own === null || own === undefined) return clamp(params.swing, 0, 1);
    return clamp(resolveRange(track, 'swing', own) ?? params.swing, 0, 1);
  }

  /**
   * v21 per-track density: the multiplier on this track's own event rate, 1
   * while it follows complexity (null). Every AUTO planner draws against it; a
   * manual grid never does, because a sequenced bar is the user's own
   * statement of when the track sounds.
   */
  /**
   * v0.0.131: the track's editing resolution, in beats per slot — the default
   * sixteenth unless the track asked for another rung of the ×2/÷2 ladder.
   * Every scheduler reads the grid through this and `trackSlots` below, so a
   * slot means the same thing to the plan, the note length and the playhead.
   */
  function trackStepBeats(track) {
    const asked = params.tracks[track] && params.tracks[track].stepBeats;
    return legalResolution(asked) ? asked : SEQUENCER_STEP_BEATS;
  }

  /** How many slots this track's bar plays at its own resolution — the bar
   * being planned, so an additive cycle's shorter bars play their own prefix
   * (v0.0.160). Every caller runs inside scheduleBar, after currentBarNumber
   * is set to the bar under construction. */
  function trackSlots(track) {
    return stepsPerBarAt(metreAt(params.timeSignature, currentBarNumber), trackStepBeats(track));
  }

  function trackDensity(track) {
    const value = params.tracks[track].density;
    if (value === null || value === undefined) return 1;
    return resolveRange(track, 'density', value) ?? 1;
  }

  /** The kit as it currently stands: the lane list the drum grid is keyed by. */
  function percussionLanes() {
    return params.tracks.percussion.lanes ?? [];
  }

  /** The lane an auto-generated hit of `kind` sounds through: the first mapped to it. */
  function laneForKind(kind) {
    const lane = percussionLanes().find((entry) => entry.kind === kind);
    return lane ? lane.id : kind;
  }

  /** Per-note velocity jitter: ±15 % of the note's own velocity at Dynamics 1. */
  function velocityJitter(track, from = rng) {
    return 1 + dialAmount(track, 'dynamics') * between(-0.15, 0.15, from);
  }

  const TIMING_SPREAD = DIAL_TIMING_SPREAD; // seconds of humanisation at Timing half-width 1
  const PAN_SPREAD = DIAL_PAN_SPREAD;       // per-note scatter at Pan width 1
  const VOICE_WANDER_CHANCE = 0.25;  // per-bar wander probability at voice wander 1
  const OCTAVE_WANDER_CHANCE = 0.18; // per-note register jump at Octave wander 1
  // v0.0.275: the Passing notes dial — at 1, 45 % of the notes a Dissonance
  // draw left alone step to a neighbouring degree inside the mode.
  const PASSING_NOTE_CHANCE = 0.45;

  /**
   * Seconds to nudge one note off its grid position (v6 amendment 2). Drawn in
   * the bar plan, so a held bar keeps its feel, and clamped forward at dispatch
   * — that clamp is what stops a negative nudge breaching the lookahead.
   */
  function timingNudge(track) {
    // The draw first, then the amount: the order vary.timing made them in,
    // because a patched amount can open the Randomness walk (one rng draw).
    const nudge = between(-TIMING_SPREAD, TIMING_SPREAD, rng) * spreadAmount(track, 'timing');
    const centre = spreadCentre(track, 'timing');
    const at = centre === 0 ? nudge : centre * TIMING_SPREAD + nudge;
    lastDraws[`${track}:timing`] = at / TIMING_SPREAD;
    return at;
  }

  // Pan and Timing are drawn for every note rather than walked: the latest
  // draw, in the dial's own units, for the dial's live mark.
  const lastDraws = {};

  /** Per-note stereo placement: the Pan dial's centre plus its spread's scatter. */
  function panSpread(track) {
    const scatter = between(-PAN_SPREAD, PAN_SPREAD, rng) * spreadAmount(track, 'pan');
    const centre = spreadCentre(track, 'pan');
    return (lastDraws[`${track}:pan`] = centre === 0 ? scatter : centre + scatter);
  }

  /**
   * Register wander: an occasional octave jump. Both draws are made whatever the
   * aspect amount is, so turning vary.pitch down changes the music without
   * shifting every later draw in the bar onto a different rng position.
   */
  function octaveWander(track) {
    const direction = rng() < 0.5 ? -1 : 1;
    return rng() < OCTAVE_WANDER_CHANCE * dialAmount(track, 'octaveWander') ? direction : 0;
  }

  /**
   * One dissonance decision for one note (v14). Returns 0 for the strict
   * chord discipline every earlier version had, `{ chromatic: false, dir }`
   * for a passing/neighbour tone still inside the mode, or
   * `{ chromatic: true, dir }` for a borrowed tone from outside it — the
   * higher the dial, the more often, and the more often borrowed.
   *
   * Nothing is drawn at dissonance 0, so the shipped defaults spend no
   * randomness on a feature they are not using.
   */
  function dissonanceDraw(track) {
    const amount = trackDissonance(track);
    const passing = trackPassingNotes(track);
    if (amount <= 0 && passing <= 0) return 0;
    if (amount > 0 && rng() < amount * 0.45) {
      const dir = rng() < 0.5 ? -1 : 1;
      return { chromatic: rng() < amount * 0.7, dir };
    }
    // v0.0.275: Passing notes — an in-mode step for a note Dissonance left
    // alone. At 0 (every stored piece) nothing here draws, so the stream is
    // the one every earlier version made.
    if (passing <= 0 || rng() >= passing * PASSING_NOTE_CHANCE) return 0;
    return { chromatic: false, dir: rng() < 0.5 ? -1 : 1 };
  }

  /** The Passing notes dial, 0–1 (sparse: absent is 0). */
  function trackPassingNotes(track) {
    const config = params.tracks[track];
    if (!config || config.passingNotes === undefined) return 0;
    return clamp(resolveRange(track, DIAL_WALK_KEY.passingNotes, config.passingNotes) ?? 0, 0, 1);
  }

  /** A sequencer step's firing probability, resolving a v7 range via its walk. */
  function effectiveProb(track, param, prob) {
    return clamp(resolveRange(track, param, prob) ?? 1, 0, 1);
  }

  /**
   * The sequencer a pulsed track is CURRENTLY playing, or null for pad and
   * texture. With one sequencer this is the one the v6 param always was; with
   * several (v14) it is whichever the Markov walk last landed on.
   */
  function sequencerFor(track) {
    const list = params.tracks[track].sequencers;
    if (!list || !list.length) return params.tracks[track].sequencer ?? null;
    const at = clamp(activeSequencer.get(track) ?? 0, 0, list.length - 1);
    return list[at];
  }

  /**
   * End of a loop: which of the track's sequencers plays the next bar. The
   * current one's weights are the transition row of a small Markov chain, so a
   * user can make one sequence lead reliably into another, or let a set of
   * variations shuffle. A single sequencer (or an all-zero row) never moves,
   * and never draws.
   */
  function advanceSequencers() {
    for (const track of gridTracks()) {
      const list = params.tracks[track].sequencers;
      if (!list || list.length < 2) continue;
      if (held.has(track)) continue;
      // AUDIT FIX — "advance only while sounding", which is what the filed
      // finding asked for. Two things were wrong. This runs at the TOP of a
      // bar, before anything reads a lane, so a track's first bar was already
      // one advance past slot 0; and a track staged to enter later (melody
      // waits two bars at the defaults) had its sequence walked while it was
      // SILENT, so a typed melody opened several bars into its own
      // composition. A silent track therefore does not move, and the first
      // bar a track sounds is slot 0. No draw is spent on a skipped bar,
      // which is why the frozen reference moves for the multi-sequencer
      // genres — deliberately, and stated in the commit.
      if (!isActive(track)) continue;
      const variantRule = ruledVariant(track);
      const fillRule = params.tracks[track].fillRule || null;
      // A piece that has yet to loosen up stays on the pattern it is playing,
      // unless that is a fill, which hands back.
      const loose = loosened();
      if (loose < 1 && sequencerPlayed.has(track) && !fillReturn.has(track) && params.tracks[track].sequencerAdvance !== 'chain') {
        const now = activeSequencer.get(track) ?? 0;
        if (list[now]?.weights[now] > 0 && rng() >= loose) continue;
      }
      if (!sequencerPlayed.has(track)) {
        sequencerPlayed.add(track);
        // A once-per-piece variant rule draws HERE — the first bar the kit
        // sounds is the only bar 'piece' names.
        if (variantRule || fillRule) {
          const fills = fillTabsOf(fillRule, list);
          let next = firstUnfilled(list, fills, 0);
          if (variantRule && variantRule.when === 'piece') next = drawVariantTab(variantRule, list, next, fills);
          if (next !== 0) clearFrozen(track);
          activeSequencer.set(track, next);
        }
        continue;
      }
      // The tab rules, when one is set, are the whole policy. A variant rule
      // whose chance is null with no fill rule beside it is the old law below,
      // to the byte.
      if (variantRule || fillRule) {
        advanceByTabRules(track, list, variantRule, fillRule);
        continue;
      }
      const from = clamp(activeSequencer.get(track) ?? 0, 0, list.length - 1);
      // v0.0.116 chain mode: the list plays IN ORDER and wraps — a composed
      // sequence, not a shuffle. No draw, so a chained track never moves the
      // stream of anything else. A chain ignores the Variation hold too: the
      // list IS the composition, not a variation set, so randomness 0 (Hold)
      // must not pin a typed melody to its first bar.
      if (params.tracks[track].sequencerAdvance === 'chain') {
        activeSequencer.set(track, (from + 1) % list.length);
        clearFrozen(track);
        continue;
      }
      if (isFrozenTrack(track)) continue;
      const weights = list[from].weights;
      const total = weights.reduce((sum, weight) => sum + Math.max(0, weight), 0);
      if (total <= 0) continue;
      let r = rng() * total;
      let next = from;
      for (let i = 0; i < weights.length; i++) {
        r -= Math.max(0, weights[i]);
        if (r <= 0) { next = i; break; }
      }
      if (next !== from) clearFrozen(track);
      activeSequencer.set(track, next);
    }
  }

  // -- the kit's tab rules (sanitiseTabRule) -----------------------------------

  /** The track's variant rule when it decides anything itself; null chance follows the tabs. */
  function ruledVariant(track) {
    const rule = params.tracks[track].variantRule;
    return rule && rule.chance !== null ? rule : null;
  }

  /** The tabs a fill rule owns — they play only as fills. */
  function fillTabsOf(rule, list) {
    const tabs = new Set();
    if (!rule) return tabs;
    for (const entry of rule.pool) if (entry.tab < list.length) tabs.add(entry.tab);
    return tabs;
  }

  /** The first tab at or after `from` that the fill rule does not own. */
  function firstUnfilled(list, fills, from) {
    for (let k = 0; k < list.length; k++) {
      const i = (from + k) % list.length;
      if (!fills.has(i)) return i;
    }
    return from;
  }

  /** One weighted pick from pool entries, on the engine's own rng. */
  function weightedTab(pool) {
    const total = pool.reduce((sum, entry) => sum + entry.weight, 0);
    let at = rng() * total;
    for (const entry of pool) {
      at -= entry.weight;
      if (at <= 1e-12) return entry.tab;
    }
    return pool[pool.length - 1].tab;
  }

  /**
   * A variant rule's moment: with its chance, the next tab from its pool — by
   * weight over the whole pool (the playing tab included, the blend law the
   * voice rule has), or the entry after the playing one in turn. Chance 0, a
   * missed chance or an empty pool keep the tab playing.
   */
  function drawVariantTab(rule, list, current, fills) {
    const p = rule.chance;
    if (!(p > 0)) return current;
    if (p < 1 && rng() >= p) return current;
    const pool = rule.pool.filter((entry) => entry.tab < list.length && !fills.has(entry.tab));
    if (!pool.length) return current;
    if (rule.order === 'turn') {
      const at = pool.findIndex((entry) => entry.tab === current);
      return pool[(at + 1) % pool.length].tab;
    }
    return weightedTab(pool);
  }

  /** The tabs' own law (Shuffle weights / In order) with the fill tabs stepped over. */
  function tabsOwnLaw(track, list, current, fills) {
    if (params.tracks[track].sequencerAdvance === 'chain') {
      for (let k = 1; k <= list.length; k++) {
        const next = (current + k) % list.length;
        if (!fills.has(next)) return next;
      }
      return current;
    }
    if (isFrozenTrack(track)) return current;
    const weights = list[current].weights.map((weight, i) => (fills.has(i) ? 0 : Math.max(0, weight)));
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    if (total <= 0) return current;
    let r = rng() * total;
    for (let i = 0; i < weights.length; i++) {
      r -= weights[i];
      if (r <= 0) return i;
    }
    return current;
  }

  /** Is this bar one of a fill rule's moments? */
  function fillDue(track, rule) {
    if (rule.when === 'bar') return true;
    if (!sectionEndsThisBar()) return false;
    if (rule.when === 'section') return true;
    if (fillPieceSpent.has(track)) return false;
    fillPieceSpent.add(track);
    return true;
  }

  /**
   * End of a loop under the tab rules. A playing fill hands back first, to
   * the tab it interrupted; then the variant law moves (the rule's own draw
   * at its moment, or the tabs' weights when it has no chance of its own);
   * then a fill may interrupt — never on the bar a fill has just handed back.
   */
  function advanceByTabRules(track, list, variantRule, fillRule) {
    const from = clamp(activeSequencer.get(track) ?? 0, 0, list.length - 1);
    const fills = fillTabsOf(fillRule, list);
    const back = fillReturn.get(track);
    fillReturn.delete(track);
    let next = back !== undefined ? clamp(back, 0, list.length - 1) : from;
    if (variantRule) {
      const due = variantRule.when === 'bar' || (variantRule.when === 'section' && samplingSectionFresh);
      if (due) next = drawVariantTab(variantRule, list, next, fills);
    } else {
      next = tabsOwnLaw(track, list, next, fills);
    }
    // A fill tab never plays as a variant: a hold on one (the rule set while
    // it was playing) steps to the first tab the fill rule does not own.
    if (fills.has(next)) next = firstUnfilled(list, fills, next);
    if (fillRule && back === undefined && fillRule.chance > 0 && fills.size && fillDue(track, fillRule)
      && (fillRule.chance >= 1 || rng() < fillRule.chance)) {
      const pool = fillRule.pool.filter((entry) => entry.tab < list.length);
      let tab;
      if (fillRule.order === 'turn') {
        const at = pool.findIndex((entry) => entry.tab === fillLast.get(track));
        tab = pool[(at + 1) % pool.length].tab;
      } else {
        tab = weightedTab(pool);
      }
      fillLast.set(track, tab);
      fillReturn.set(track, next);
      next = tab;
    }
    if (next !== from) clearFrozen(track);
    activeSequencer.set(track, next);
  }

  /**
   * A step's effective probability inside its group (v14 conditional trigs):
   * within a group, a step only has its own chance if the group's previous
   * step actually sounded. Break the chain and the rest of the group stays
   * quiet until the group starts again on the next bar.
   */
  function groupedProb(sounded, step, prob) {
    if (step.group === undefined) return prob;
    return sounded.get(step.group) === false ? 0 : prob;
  }

  /**
   * Ties (v14): a step marked `tie` merges with the step after it — ONE note
   * spanning both. The absorbed step is dropped from the bar, so the note in
   * front of it simply runs on to whatever comes next.
   */
  function mergeTies(notes, lane, slots) {
    if (!notes.some((note) => lane[note.index] && lane[note.index].tie === true)) return notes;
    const merged = [];
    let i = 0;
    while (i < notes.length) {
      const note = notes[i];
      let end = note.index;
      while (end + 1 < slots && lane[end].tie === true) end += 1;
      // How many grid slots the merged note covers, for the tracks whose note
      // length is its own field rather than the gap to the next onset.
      note.slots = end - note.index + 1;
      merged.push(note);
      i += 1;
      while (i < notes.length && notes[i].index <= end) i += 1;
    }
    return merged;
  }

  /**
   * v0.0.262: every track with a step grid right now — the sequenced set in
   * its load-bearing order, then an opt-in grid track (texture) only while it
   * HAS a grid. Appended last and absent when gridless, so a piece with no
   * texture grid walks exactly the list it always walked.
   */
  function gridTracks() {
    const extra = OPT_GRID_TRACKS.filter((name) => params.tracks[name]
      && Array.isArray(params.tracks[name].sequencers) && params.tracks[name].sequencers.length);
    return extra.length ? [...sequencedTracks(), ...extra] : sequencedTracks();
  }

  function isManual(track) {
    const sequencer = sequencerFor(track);
    return Boolean(sequencer && sequencer.mode === 'manual');
  }

  /** v0.0.194: a manual sequencer a person wrote (see sanitiseSequencer's `hand`). */
  function isHandWritten(track) {
    const sequencer = sequencerFor(track);
    return Boolean(sequencer && sequencer.mode === 'manual' && sequencer.hand === true);
  }

  /**
   * v0.0.194: the first bar this track may sound in, as the transport can show
   * it — null for a track that is off. A hand-written track switched on enters
   * at bar 0; everything else keeps its staged turn (ruling 7).
   */
  function entryBar(track) {
    const config = params.tracks[track];
    if (!config || config.state === 'off') return null;
    if (config.state === 'on' && isHandWritten(track)) return 0;
    return Math.max(0, stageBarOf(track));
  }

  // -- repeat brackets -------------------------------------------------------

  /**
   * Back to the bar that was being heard `at` the old clock, for a new context.
   * The scheduler is ahead of the ear, by seconds on a hidden phone; those bars
   * are played again as they were decided, so every count comes out level.
   */
  function rewind(at) {
    const from = Math.max(0, heardBars.filter((b) => b.time <= at).length - 1);
    const bars = heardBars.slice(from);
    heardBars = [];
    if (!bars.length || finishRequest || jamOn) return;
    again.clear();
    for (const b of bars) again.set(b.bar, b.record);
    ({ bar: barIndex, left: chordBarsLeft, pad: lastPadStrike } = bars[0]);
    restrike = true;
  }

  /** The longest span a pair of brackets may enclose (v15). */
  const MAX_LOOP_BARS = 64;

  /**
   * One decision of the bar being scheduled, taken once and replayed on every
   * later pass of a repeat that encloses it. Outside a loop — and on the first
   * traversal of one — this is just `realise()`, so nothing about the ordinary
   * path changes.
   */
  function once(key, realise) {
    if (!loopRecord) return realise();
    if (key in loopRecord) return loopRecord[key];
    const value = realise();
    loopRecord[key] = value;
    return value;
  }

  /**
   * The record for the bar about to be scheduled: a fresh one outside the loop
   * and on the range's first traversal, and the captured one on every pass
   * after that.
   */
  function loopRecordFor(number) {
    if (!loopRegion || number < loopRegion.start || number >= loopRegion.end) {
      // Kept for rewind(), and replayed only after one.
      const kept = again.get(number) ?? {};
      again.delete(number);
      return kept;
    }
    let record = loopCapture.get(number);
    if (!record) {
      record = {};
      loopCapture.set(number, record);
    }
    return record;
  }

  /**
   * `setLoopRegion(4, 8)` is the pair of brackets 𝄆4 … 8𝄇: bars 4–7 play, and
   * the bar that would have been 8 is bar 4 again. Reversed brackets are
   * normalised rather than rejected, an empty span becomes the single bar it
   * was drawn around, and an over-long one is clamped — a repeat is a
   * performance gesture, and the engine would rather play a sane range than
   * ignore the click. Returns the range it actually took, or null.
   */
  function setLoopRegion(startBar, endBar) {
    // Anything that is not a bar number — null, '', a boolean, a shape — is a
    // caller mistake, and a mistake must not move brackets that are already set.
    const barNumber = (value) => (value === null || value === undefined || value === ''
      || typeof value === 'boolean' ? NaN : Math.floor(Number(value)));
    const from = barNumber(startBar);
    const to = barNumber(endBar);
    if (!Number.isFinite(from) || !Number.isFinite(to)) return null;
    const start = Math.max(0, Math.min(from, to));
    let end = Math.max(start + 1, Math.max(0, Math.max(from, to)));
    if (end - start > MAX_LOOP_BARS) end = start + MAX_LOOP_BARS;
    // Re-setting the range that is already playing keeps its captured material:
    // the brackets did not move, so nothing about the repeat should change.
    if (loopRegion && loopRegion.start === start && loopRegion.end === end) {
      return { start, end };
    }
    loopRegion = { start, end };
    loopCapture.clear();
    loopRecord = null;
    return { start, end };
  }

  /**
   * Release the repeat. The piece plays on from the close of the brackets —
   * the next bar is the one after the range, not another pass of it — so
   * clearing mid-loop resumes the piece where the repeat interrupted it
   * instead of replaying the bars it has already been round.
   */
  function clearLoopRegion() {
    if (!loopRegion) return false;
    const { start, end } = loopRegion;
    loopRegion = null;
    loopCapture.clear();
    loopRecord = null;
    if (isRunning && barIndex > start && barIndex < end) {
      structureBar += end - barIndex;
      barIndex = end;
    }
    return true;
  }

  // -- hold / re-roll --------------------------------------------------------

  /** Bar-level tracks whose plan is often an empty bar (planFor's no-silence rule). */
  const SPARSE_HELD_TRACKS = new Set(['texture', 'arp', 'percussion']);
  const isSilentPlan = (plan) => plan === null || plan === undefined
    || (Array.isArray(plan) ? plan.length === 0
      : Array.isArray(plan.steps) ? plan.steps.length === 0 : false);
  const planKey = (track, sub) => (sub === undefined ? track : `${track}#${sub}`);

  /**
   * A held track replays the bar plan it froze; every other track realises a
   * fresh one. The plan holds the DRAWS, never absolute pitch, so a frozen bar
   * still follows the progression, root and mode — harmony keeps advancing
   * underneath a hold (ruling 5).
   *
   * A repeat is a positional hold laid over the top: inside the brackets the
   * plan a bar realised is the plan that bar keeps, whatever hold says.
   */
  function planFor(track, sub, realise) {
    return once(`plan:${track}`, () => {
      if (!held.has(track)) return realise();
      const key = planKey(track, sub);
      let plan = frozenPlans.get(key);
      if (!plan) {
        plan = realise();
        // v0.0.316: a hold keeps what plays; it never freezes a silence. A
        // sparse track (texture, arp, the kit) draws an EMPTY bar often —
        // the Far Rain texture more than half the time — and freezing that
        // one took the instrument out for as long as the hold lasted, which
        // is the "instruments drop out" the owner heard at Change: Never.
        // An empty bar is not kept; the next bar draws again until one has
        // something in it, and that one is held. A written grid is the
        // player's own material, silence included, so it freezes as drawn.
        if (!(SPARSE_HELD_TRACKS.has(track) && !isManual(track) && isSilentPlan(plan))) {
          frozenPlans.set(key, plan);
        }
      }
      return plan;
    });
  }

  function clearFrozen(track) {
    for (const key of [...frozenPlans.keys()]) {
      if (key === track || key.startsWith(`${track}#`)) frozenPlans.delete(key);
    }
  }

  /** Hold engages and releases on the barline, never mid-bar. */
  function applyHolds() {
    for (const name of trackOrder()) {
      const wanted = params.tracks[name].hold === true;
      if (wanted === held.has(name)) continue;
      if (wanted) {
        held.add(name);
      } else {
        held.delete(name);
        clearFrozen(name);
      }
    }
  }

  /**
   * Re-roll the material of every track randomise() named, effective from this
   * bar. A held track drops its frozen plan and re-freezes on the new draw —
   * one re-roll, then still held (ruling 5).
   */
  function consumeRandomise() {
    if (!pendingRandomise.size) return;
    for (const name of pendingRandomise) {
      clearFrozen(name);
      switch (name) {
        case 'pad':
        case 'bass':
          // pad and bass share one harmony: re-rolling either writes a new hook
          // for both, which is what "new voicing seed" means here. The bank goes
          // with it — recalling the old ear-worm is precisely what a re-roll is
          // asking not to hear.
          // A song form keeps its place: its new chords come when it does.
          if (params.harmony.changes && hook) changesAsked = true;
          else {
            hook = null;
            hookBank.clear();
            chordBarsLeft = 0;
            chordRest = 0;
          }
          // The bass's own re-roll is its rhythm; the pattern is redrawn for
          // the section it is in.
          bassGroove = null;
          bassGrooveKey = '';
          bassGrooveBar = 0;
          bassGrooveOpLast = 'state';
          bassPocket = null;
          bassRerolls += 1;
          patternMade = null;
          // v0.0.203: a re-roll lets go of the live choice — a held rule's Now
          // still rules the redraw (Chance 0 means yours), nothing else does.
          grooveChoice = null;
          break;
        case 'melody':
          motifBank.clear();
          motif = null;
          motifPending = null;
          motifPhrase = 0;
          phraseBar = 0;
          break;
        case 'arp':
          autoArpSteps = null;
          arpCursor = 0;
          // A re-rolled figure is new material: its process starts in unison.
          arpPhaseLag = 0;
          arpPhaseBarLag = 0;
          arpPhaseCarry = [];
          arpAdditiveNext = null;
          arpAdditiveBar = null;
          break;
        case 'percussion':
          percussionBank = [];
          break;
        default:
          // texture draws its whole bar afresh anyway: dropping the frozen
          // plan above is the entire re-roll.
          break;
      }
    }
    pendingRandomise.clear();
  }

  function randomise(track) {
    if (track === undefined || track === null) {
      for (const name of trackOrder()) pendingRandomise.add(name);
      return;
    }
    // Stopped, or an unknown track name: nothing to do, and nothing to throw.
    if (typeof track === 'string' && trackOrder().includes(track)) pendingRandomise.add(track);
  }

  // -- track activity --------------------------------------------------------

  function sectionIntensity() {
    const base = currentSection ? currentSection.intensity : 0.5;
    // Jam's dynamics follow: the player's lift, eased once a bar and bounded.
    // Exactly zero whenever Jam has never been on, so the sum is never taken.
    return jamLift !== 0 ? clamp(base + jamLift, 0, 1) : base;
  }

  function isActive(name) {
    const state = params.tracks[name].state;
    if (state === 'off') return false;
    // The silence floor promoted this track for the bar being scheduled: it is
    // covering a gap nothing else would have filled.
    if (promoted.has(name)) return true;
    // The closing bar always gets its pad and bass, whatever the section
    // intensity would otherwise have decided — that is the resolution.
    if (outroStarted && (name === 'pad' || name === 'bass')) return true;
    // SPEC-CRITIC [staged-drone] → ruling 7: staged entry is a property of the
    // PIECE, not of the structure preset, so it is counted in barIndex and
    // never restarts when the structure changes mid-piece. Bar 0 is pad alone
    // under every preset (drone included) and every track state — a track
    // forced 'on' still waits its turn — with all six eligible by bar 5.
    // v0.0.194: EXCEPT a line a person wrote by hand and switched on (the
    // sequencer carries `hand`): there is no intro to stage for a bass line
    // somebody just typed after Blank slate, and two silent bars read as "it
    // does not work". Every generated track — and every stored piece, whose
    // sequencers carry no `hand` — waits exactly as before. Whether this
    // should also hold inside a genre is an open question for the owner (his ruling 7).
    if (state === 'on' && isHandWritten(name)) return true;
    if (currentBarNumber < stageBarOf(name)) return false;
    if (state === 'on') return true;
    // v0.0.73: what this SECTION says about this track, if it says anything.
    // Sits below the track's own 'on'/'off' — a track switched off by hand
    // stays off everywhere, which is the less surprising precedence — and
    // above the intensity ladder, which is the app deciding for you and is
    // exactly what a per-section statement is meant to override.
    const inSection = currentSection && currentSection.tracks
      ? currentSection.tracks[name] : undefined;
    if (inSection === 'on') return true;
    if (inSection === 'off') return false;
    if (params.tracks[name].plays) return !turnPlayers || turnPlayers.has(name);
    return autoActiveTracks(sectionIntensity(), params.complexity,
      trackOrder(), autoThresholdFor).includes(name);
  }

  /** Effective harmonic colour: complexity, opened up by section intensity. */
  function colour() {
    return clamp(params.complexity * (0.6 + sectionIntensity() * 0.6), 0, 1);
  }

  // -- live parameter application -------------------------------------------

  /**
   * The v8 gain chain (SPEC-CRITIC [multiplier order] → ruling 2):
   *
   *   mixFor(t).level × clamp(level-drift × volume-walk, SILENCE, 1)
   *
   * The user's `level` and the vary.volume walk multiply INSIDE a clamp to 1,
   * so the tuned v5 mix is a ceiling that nothing can push past: that clamp is
   * the headroom guarantee, and MASTER_HEADROOM stays exactly as it was. The
   * walk is 2^(0.5·a·u) with u a reflected walk in [-2, 2], i.e. ±6 dB at
   * a = 1, centred on the configured level.
   */
  function trackGain(name) {
    const mix = mixFor(name).level;
    const level = resolveRange(name, 'level', params.tracks[name].level);
    const amount = dialAmount(name, 'dynamics');
    const swing = Math.pow(2, 0.5 * amount * (walk(name, 'volumeWalk') * 4 - 2));
    return mix * clamp(level * swing, SILENCE, 1);
  }

  /**
   * A track's tone ceiling in Hz: its mix row's tone, opened or closed by the
   * section's intensity, then opened further by Energy's filter axis at the
   * top of the dial (energyToneCeiling; identity up to 0.85). Always reached
   * through setTargetAtTime, never set, so an Energy move is a glide.
   */
  function toneCeiling(name, intensity = sectionIntensity()) {
    const sectioned = mixFor(name).tone * (0.55 + intensity * 0.75);
    return clamp(energyToneCeiling(sectioned, params.complexity), 300, 18000);
  }

  /**
   * Track gains and brightness. Written with setTargetAtTime so it can be
   * scheduled at a future bar boundary without cancelling the master fade or
   * jumping from whatever value the ramp happens to be passing through.
   */
  function applyTracks(rampSeconds, when = null) {
    if (!ctx || !graph) return;
    const time = when ?? ctx.currentTime;
    const intensity = sectionIntensity();
    const constant = Math.max(rampSeconds / 3, 0.02);
    for (const name of trackOrder()) {
      const track = graph.tracks[name];
      // A track switched off stops SCHEDULING; what is already sounding rings
      // out on its own release rather than being pulled out from under the
      // listener. Muting therefore waits until the tail is gone, which the next
      // bar's pass picks up — nothing here ever cancels a live note.
      const level = isActive(name) ? trackGain(name)
        : hasSoundingNotes(name, time) ? null : SILENCE;
      if (level !== null) {
        track.input.gain.setTargetAtTime(Math.max(level, SILENCE), time, constant);
      }
      track.tone.frequency.setTargetAtTime(toneCeiling(name, intensity), time, constant);
    }
  }

  /**
   * Every v7 RangeValue in a patch as the number ruling 9c promises the voices:
   * one drift walk per (track, voice, field), so a ranged cutoff and a ranged
   * reverb send on the same voice wander independently while a note's own draws
   * leave both alone. A patch of plain numbers is returned unchanged and opens
   * no walk at all — the shipped defaults cost nothing.
   */
  function resolvePatchRanges(track, voiceId, patch) {
    let out = null;
    // kindAdsr (v0.0.159) carries the same rangeable fields as adsr.
    for (const section of [...Object.keys(PATCH_SCHEMA), 'kindAdsr']) {
      const fields = patch[section];
      if (!fields) continue;
      for (const [field, value] of Object.entries(fields)) {
        if (!value || typeof value !== 'object') continue;
        if (!out) out = { ...patch };
        if (out[section] === fields) out[section] = { ...fields };
        const resolved = resolveRange(track, `patch.${voiceId}.${section}.${field}`, value);
        // v0.0.74: octave is a switch, not a slider. A span of −1 to +1 is a
        // real ask — the voice jumps octave bar by bar — but landing on 0.37 of
        // an octave is not a thing a switch can be, so the walk picks a
        // position and this rounds it to one of the switch's own stops.
        out[section][field] = field === 'octave' && typeof resolved === 'number'
          ? Math.round(resolved)
          : resolved;
      }
    }
    return out ?? patch;
  }

  /**
   * The patch the currently selected voice of `track` should be played with,
   * for a note struck by `lane` (v14 kit editor; v21 keys the overrides by lane
   * id rather than voice kind, which for the three built-ins is the same
   * string). A percussion note whose lane names a per-instrument override is
   * played with that override merged over the common patch; every other note —
   * every note of a melodic track included, since only percussion carries a
   * lane — is played with the common patch alone, with the overrides stripped
   * so they can never reach a voice they were not written for.
   *
   * What comes back is always NUMBERS (ruling 9c): a ranged field is resolved
   * through its walk here, so nothing downstream — play(), applySends,
   * getResolved — ever meets a `{ min, max }`.
   *
   * Two caches sit behind this because it is on the per-note path. The MERGED
   * patch is cached per (track, voice, kind) and only setParams() drops it —
   * the voice is in the key, so a wander needs no invalidation of its own. The
   * RESOLVED patch is cached under the same key but thrown away every bar,
   * which is what stops a ranged patch freezing on the first note that read it.
   */
  function patchFor(track, lane = null) {
    const bank = params.patches[track];
    if (!bank) return undefined;
    const voiceId = effectiveVoice(track);
    const common = bank[voiceId];
    if (!common) return undefined;
    const key = `${track}:${voiceId}:${lane ?? ''}`;
    const cached = resolvedPatches.get(key);
    if (cached) return cached;
    let merged = kindPatches.get(key);
    if (!merged) {
      if (common.perKind) {
        const over = lane === null ? null : common.perKind[lane];
        merged = mergeSections(common, over);
        // v0.0.159 (his 129a): adsr keeps its PROVENANCE across the merge.
        // The kit-wide dials stay in `adsr` — the voice applies them as a
        // SCALE over each sound's own envelope — and the lane's own envelope
        // overrides ride separately in `kindAdsr`, exact. Folding both into
        // one section is what made a lane's short envelope unknowable.
        if (over && over.adsr && Object.keys(over.adsr).length) {
          merged.kindAdsr = { ...over.adsr };
          if (common.adsr && Object.keys(common.adsr).length) {
            merged.adsr = { ...common.adsr };
          } else {
            delete merged.adsr;
          }
        }
      } else {
        merged = common;
      }
      kindPatches.set(key, merged);
    }
    const resolved = resolvePatchRanges(track, voiceId, merged);
    resolvedPatches.set(key, resolved);
    return resolved;
  }

  /**
   * Per-track reverb and delay send levels: the current voice's user patch
   * when it names one, else that voice's published `defaults.sends`, else the
   * track's mix default (the fallback voices publish no defaults). Ramped,
   * never jumped, so editing a send while the piece plays does not click.
   */
  function applySends(rampSeconds, when = null) {
    if (!ctx || !graph) return;
    const time = when ?? ctx.currentTime;
    const constant = Math.max(rampSeconds / 3, 0.02);
    for (const name of trackOrder()) {
      const patchSends = patchFor(name)?.sends;
      const voice = voiceFor(name);
      const voiceSends = voice && voice.defaults ? voice.defaults.sends : null;
      const reverb = typeof patchSends?.reverb === 'number' ? patchSends.reverb
        : typeof voiceSends?.reverb === 'number' ? voiceSends.reverb
          : mixFor(name).reverb;
      const delay = typeof patchSends?.delay === 'number' ? patchSends.delay
        : typeof voiceSends?.delay === 'number' ? voiceSends.delay
          : mixFor(name).delay;
      graph.tracks[name].reverbSend.gain.setTargetAtTime(reverb, time, constant);
      graph.tracks[name].delaySend.gain.setTargetAtTime(delay, time, constant);
    }
  }

  // -- reverb tail (v21) -----------------------------------------------------

  /**
   * The tail actually built: what the user asked for, capped by whatever the
   * power governor's tier allows. The two COMPOSE rather than override — an eco
   * tier shortens a 6 s hall to 1 s, and going back to full restores the 6 s
   * without the user touching the dial (Full's budget is 6 s, the top of
   * REVERB_TAIL_RANGE; Med caps at 4 s — power.js holds the table).
   */
  function effectiveReverbSeconds() {
    return clamp(Math.min(params.reverbTail, reverbBudget),
      REVERB_TAIL_RANGE[0], REVERB_TAIL_RANGE[1]);
  }

  /**
   * Rebuild the impulse response for the current effective tail, if it differs
   * from the one already live or in flight.
   *
   * The build is deferred by a macrotask rather than run here: an IR is
   * sampleRate × seconds × 2 samples of noise to generate, and the callers are
   * a parameter edit and a governor tier change — neither of which can afford
   * to block, and the second of which arrives on the frame-timing path the
   * governor is trying to protect. Nothing is disturbed while it runs: the old
   * convolver keeps rendering until the new one has crossfaded in.
   */
  function ensureReverbTail() {
    if (!ctx || !graph) return;
    const wanted = effectiveReverbSeconds();
    if (reverbTarget !== null && Math.abs(wanted - reverbTarget) < 1e-6) return;
    reverbTarget = wanted;
    // 2026-10-30 (click audit): a dial drag sends a change every step. While a
    // rebuild is pending or a crossfade is still running, the next one waits
    // for the dial to rest, so a drag builds one tail, not one per step — each
    // new convolver starts empty, and a swap per step left the reverb
    // collapsed for the whole drag.
    const settling = reverbBuildTimer !== null || reverbFades.size > 0;
    if (reverbBuildTimer !== null) clearTimeout(reverbBuildTimer);
    reverbBuildTimer = setTimeout(() => {
      reverbBuildTimer = null;
      if (!ctx || !graph || reverbTarget === null) return;
      const seconds = reverbTarget;
      swapReverb(createImpulseResponse(ctx, seconds, REVERB_DECAY), seconds);
    }, settling ? REVERB_SETTLE_MS : 0);
  }

  /**
   * Crossfade the reverb return from the live convolver to a new one over
   * REVERB_CROSSFADE seconds. Both hang off the same send bus for the duration,
   * so the tail changes character without the sends ever passing through
   * silence — swapping `convolver.buffer` in place, by contrast, cuts whatever
   * is ringing dead.
   */
  function swapReverb(buffer, seconds) {
    const next = ctx.createConvolver();
    next.normalize = true;
    next.buffer = buffer;
    const nextReturn = ctx.createGain();
    nextReturn.gain.value = 0;
    next.connect(nextReturn);
    nextReturn.connect(graph.master);
    graph.reverbBus.connect(next);

    const time = ctx.currentTime + REVERB_SWAP_LEAD;
    const previous = graph.reverbReturn;
    // Held at the value it HAS — it may itself be mid fade-in — which the
    // rise we scheduled for it says exactly; never the last completed event.
    const outFrom = reverbRiseValue(graph.reverbRise, time);
    const swap = scheduleReverbSwap(previous.gain, nextReturn.gain, {
      time, sampleRate: ctx.sampleRate, level: REVERB_RETURN_LEVEL, outFrom,
      oldSeconds: graph.reverbSeconds,
    });

    // 2026-10-30 (click audit): every outgoing tail is retired by its OWN
    // timer once its own fade has reached zero. A second swap used to unwire
    // the previous outgoing one at once, a frame into its fade, at ~95% of
    // the return level — a hard cut of the whole wet signal per dial step.
    // The fade runs on the audio clock and the timer on the wall clock: while
    // the context is suspended (a pause) the fade stands still, so the timer
    // must not cut a return still near full level (bug hunt). It gives up
    // there, and the context running again arms it afresh for what is left of
    // the fade (handleStateChange): a paused page wakes for nothing.
    const fade = { convolver: graph.convolver, ret: previous, timer: null, endsAt: swap.endsAt };
    reverbFades.add(fade);
    armReverbFade(fade);
    graph.convolver = next;
    graph.reverbReturn = nextReturn;
    graph.reverbSeconds = seconds;
    graph.reverbRise = swap.rise;
  }

  /** Retire `fade` once the audio clock has carried it to zero. */
  function armReverbFade(fade) {
    if (fade.timer !== null) clearTimeout(fade.timer);
    fade.timer = setTimeout(() => {
      fade.timer = null;
      if (ctx && ctx.currentTime < fade.endsAt) {
        if (ctx.state !== 'running') return;
        // A reserve's clock goes a chunk at a time, and can be one short.
        if (ctx.ahead) { armReverbFade(fade); return; }
      }
      endReverbFade(fade);
    }, Math.max(0, fade.endsAt - ctx.currentTime) * 1000 + 20);
  }

  /** Unwire one outgoing tail; its fade has reached zero. */
  function endReverbFade(fade) {
    if (!reverbFades.delete(fade)) return;
    clearTimeout(fade.timer);
    const { convolver, ret } = fade;
    try { graph?.reverbBus.disconnect(convolver); } catch { /* already gone */ }
    try { convolver.disconnect(); } catch { /* already gone */ }
    try { ret.disconnect(); } catch { /* already gone */ }
  }

  /** Forget every reverb node — the context that owned them has gone. */
  function resetReverbState() {
    if (reverbBuildTimer !== null) clearTimeout(reverbBuildTimer);
    reverbBuildTimer = null;
    for (const fade of reverbFades) clearTimeout(fade.timer);
    reverbFades.clear();
    reverbTarget = null;
  }

  function applyLevels(rampSeconds) {
    if (!ctx || !graph) return;
    const now = ctx.currentTime;
    // Headroom now lives on `master`, so this is the raw listening level.
    const target = Math.max(params.volume, SILENCE);
    // The outro fade owns the output gain until it is done; a volume change or
    // a parameter edit mid-ending must not pull the level back up. A pause
    // owns it too (2026-10-30, bug hunt): an edit landing during pause()'s
    // fade cancelled it and ramped back up, so the suspend cut a sounding
    // mix after all. resume() brings the level back.
    if (!outroStarted && !paused) {
      const v0 = Math.max(graph.output.gain.value, SILENCE);
      // A stopped engine's output is shut — unless the keys opened it
      // (openLiveChain). Every setParams lands here, and ramping it shut again
      // faded a held key away the moment any dial moved (review of v0.0.312).
      const v1 = isRunning || liveOutputOpen ? target : SILENCE;
      graph.output.gain.cancelScheduledValues(now);
      graph.output.gain.setValueAtTime(v0, now);
      graph.output.gain.exponentialRampToValueAtTime(v1, now + rampSeconds);
      outputRamp = { t0: now, v0, t1: now + rampSeconds, v1 };
      // The cancel above took the keys-idle fade with it: arm it again, after
      // this ramp, or the context would be suspended with the output open.
      if (!isRunning && keysSleepPending) armKeysSleep(rampSeconds);
    }

    applyTracks(rampSeconds);
    applySends(rampSeconds);
    applyDrive(now);
    applyPolish(now);

    // Feedback rises a little with complexity but never past the safe ceiling.
    const feedback = 0.18 + params.complexity * 0.17;
    graph.feedback.gain.setTargetAtTime(clamp(feedback, 0, 0.35), now, 0.2);
  }

  /**
   * v0.0.254: every Drive stage into line with params — the master's between
   * the headroom trim and the glue compressor (so the compressor and limiter
   * still catch what it adds), each track's between its input and its tone
   * filter (so the track's own brightness tames the harmonics, as tape's
   * roll-off does). A Drive of 0 with no stage built is a no-op.
   */
  function applyDrive(time) {
    if (!ctx || !graph) return;
    const at = time ?? ctx.currentTime;
    applyDriveStage(ctx, graph.master, graph.compressor, '4x', driveOf(params.drive), at);
    for (const name of trackOrder()) {
      const chain = graph.tracks[name];
      const track = params.tracks[name];
      if (!chain || !track) continue;
      applyDriveStage(ctx, chain.input, chain.tone, '2x', driveOf(track.drive), at);
    }
  }

  /**
   * Polish: Tone beside the safety compressor → makeup wire, Glue beside
   * makeup → fader (see § Polish). Both zero with no stage built is a no-op.
   */
  function applyPolish(time) {
    if (!ctx || !graph || !graph.makeup) return;
    const at = time ?? ctx.currentTime;
    const { glue, tone } = polishOf(params);
    applyToneStage(ctx, graph.compressor, graph.makeup, tone, at);
    applyGlueStage(ctx, graph.makeup, graph.output, glue, at);
  }

  function retuneDelay(time, secPerBeat) {
    const wanted = clamp(secPerBeat * 0.75, 0.05, 2);
    if (Math.abs(wanted - delayTarget) < 0.005) return;
    delayTarget = wanted;
    // setTargetAtTime glides rather than jumps: a delay-line jump would pitch-
    // shift whatever is still echoing.
    graph.delay.delayTime.setTargetAtTime(wanted, time, 0.25);
  }

  // -- note dispatch ---------------------------------------------------------

  /**
   * The bank a track plays from, addressed by its VOICE SET rather than by its
   * own id: a built-in's set is its id, a user track's is the stock set it
   * named (v10 — no new voice code ships for a user track). The library is
   * consulted first and the engine's own fallbacks stand in behind it.
   */
  function voiceBank(track) {
    const set = voiceSetFor(track);
    return voices && voices[set] && Object.keys(voices[set]).length
      ? voices[set]
      : FALLBACK_VOICES[set];
  }

  /**
   * The voice a track is ACTUALLY sounding: the user's choice, unless vary.voice
   * has wandered it. The wander is deliberately kept out of `params`, so
   * getParams() keeps reporting what the user selected (v6 amendment 2).
   */
  function effectiveVoice(track) {
    const config = params.tracks[track];
    return ruleVoice.get(track)
      ?? wanderedVoice.get(track)
      ?? sectionVoice.get(track)
      ?? (config ? config.voice : undefined);
  }

  // -- v0.0.195: the voice rule ----------------------------------------------
  function voiceRuleFor(track) {
    const config = params.tracks[track];
    return config && config.voiceRule ? config.voiceRule : null;
  }

  /** The chance a redraw fires at this `when`: explicit, or the old wander law. */
  function ruleChance(track, rule) {
    return rule.chance === null
      ? clamp(VOICE_WANDER_CHANCE * dialAmount(track, 'voiceWander'), 0, 1)
      : rule.chance;
  }

  /** One draw from the rule's pool: by weight, by weight among the OTHER voices, or the next in turn. */
  function drawFromRule(track, rule) {
    const bank = voiceBank(track) || {};
    const current = effectiveVoice(track);
    // A genre that names a retired voice in its own pool keeps it.
    const pool = rule.pool.filter((entry) => bank[entry.id] && (rule.order !== 'other' || entry.id !== current));
    if (!pool.length) return null;
    if (rule.order === 'turn') {
      const at = pool.findIndex((entry) => entry.id === current);
      return pool[(at + 1) % pool.length].id;
    }
    // By weight draws from the WHOLE pool, the current voice included — the
    // law the blend always had, so a 9:1 pool mostly stays where it is.
    const total = pool.reduce((sum, entry) => sum + entry.weight, 0);
    let at = rng() * total;
    let drawn = pool[pool.length - 1].id;
    for (const entry of pool) {
      at -= entry.weight;
      if (at <= 1e-12) { drawn = entry.id; break; }
    }
    return drawn;
  }

  /** Apply a rule draw; true when the sounding voice changed. */
  function takeRuleDraw(track, drawn) {
    if (!drawn || drawn === effectiveVoice(track)) return false;
    if (drawn === params.tracks[track].voice) ruleVoice.delete(track);
    else ruleVoice.set(track, drawn);
    return true;
  }

  /** A rule's draw at one of its moments; true when the voice changed. */
  function ruleMoment(track, rule, when) {
    if (rule.when !== when) return false;
    const p = ruleChance(track, rule);
    if (p <= 0) return false;
    if (p < 1 && rng() >= p) return false;
    return takeRuleDraw(track, drawFromRule(track, rule));
  }

  /**
   * v0.0.162 (his 128: a): each new section draws every blended track's voice
   * from its weights. Deterministic from the seed on a fresh boot (the draw
   * rides the engine's own rng in bar order); a track with no blend spends no
   * draw, so every piece stored before this behaves to the byte.
   */
  function drawSectionVoices(time, only = null) {
    let changed = false;
    for (const name of trackOrder()) {
      if (only && !only.has(name)) continue;
      const config = params.tracks[name];
      // v0.0.195: a track with a rule follows the rule and nothing else — the
      // blend below is what a rule-less voiceWeights still means.
      const rule = voiceRuleFor(name);
      if (rule) {
        if (sectionVoice.delete(name)) changed = true;
        if (wanderedVoice.delete(name)) changed = true;
        if (ruleMoment(name, rule, 'section')) changed = true;
        // A track just handed its rule (a genre loaded by Next, an edited
        // pool) is a new piece as far as its voice goes. Next does not
        // restart the clock, so bar 0 never comes round again and a
        // once-per-piece rule was never drawn: every piece after the first
        // played the same voice.
        if (only) {
          pieceDrawPending.delete(name);
          if (ruleMoment(name, rule, 'piece')) changed = true;
        }
        continue;
      }
      const weights = config && config.voiceWeights;
      if (!weights) {
        if (sectionVoice.delete(name)) changed = true;
        continue;
      }
      const bank = voiceBank(name) || {};
      const pool = Object.entries(weights).filter(([id]) => bank[id]);
      if (!pool.length) {
        if (sectionVoice.delete(name)) changed = true;
        continue;
      }
      const total = pool.reduce((sum, [, w]) => sum + w, 0);
      let at = rng() * total;
      let drawn = pool[pool.length - 1][0];
      for (const [id, w] of pool) {
        at -= w;
        if (at <= 1e-12) { drawn = id; break; }
      }
      if (sectionVoice.get(name) !== drawn) {
        sectionVoice.set(name, drawn);
        changed = true;
      }
    }
    if (changed) applySends(0.4, time);
  }

  function voiceFor(track) {
    const bank = voiceBank(track);
    // A voice id the library does not know (stale localStorage, renamed voice)
    // falls back to that track's first voice rather than going silent.
    const chosen = bank ? bank[effectiveVoice(track)] ?? bank[Object.keys(bank)[0]] : null;
    if (chosen && typeof chosen.play === 'function') return chosen;
    // The terminal fallback answers for ANY id, known or not: this is the
    // bottom of the voice system, and a note that reaches it with nothing to
    // play must go silent rather than throw inside the scheduler's lookahead.
    const spare = FALLBACK_VOICES[voiceSetFor(track)];
    return spare ? spare[Object.keys(spare)[0]] ?? null : null;
  }

  /**
   * One wander draw per track per bar, p = 0.25 × vary.voice. Only new notes are
   * affected — the engine builds a voice per note, so the switch cannot click —
   * and the sends are re-applied because the new voice publishes its own.
   *
   * An 'off' track is not evaluated at all (the off state is absolute), and a
   * held track keeps the voice it froze on, in line with hold freezing the rest
   * of the bar's draws.
   */
  function wanderVoices(time) {
    let changed = false;
    // v0.0.195: a once-per-piece draw is bar 0's; a track off or held then
    // does not get it later, or "once per piece" would mean "when it first
    // comes on".
    if (currentBarNumber > 0) pieceDrawPending.clear();
    for (const name of trackOrder()) {
      if (params.tracks[name].state === 'off' || held.has(name)) continue;
      // v0.0.195: the rule, when there is one, is the whole voice policy.
      const rule = voiceRuleFor(name);
      if (rule) {
        if (wanderedVoice.delete(name)) changed = true;
        if (ruleMoment(name, rule, 'bar')) changed = true;
        if (pieceDrawPending.delete(name) && ruleMoment(name, rule, 'piece')) changed = true;
        continue;
      }
      // v0.0.162: a track with an authored voice blend has STATED its voice
      // policy — the anti-monotony wander stands down for it entirely (before
      // any draw, so blend-free pieces keep their exact streams).
      if (params.tracks[name].voiceWeights) {
        if (wanderedVoice.delete(name)) changed = true;
        continue;
      }
      const amount = dialAmount(name, 'voiceWander');
      if (amount <= 0) {
        if (wanderedVoice.delete(name)) changed = true;
        continue;
      }
      if (rng() >= VOICE_WANDER_CHANCE * amount) continue;
      // An OPT-IN voice (`optIn: true` — the plucked string) is never a
      // wander target: it is there for whoever chooses it, and a stock piece
      // must not drift onto a voice it never named. Filtering it out keeps
      // `others` exactly the list it was before that voice existed, so the
      // draw below — and every shipped piece's stream — is unchanged.
      const bank = voiceBank(name);
      const others = Object.keys(bank).filter((id) => id !== effectiveVoice(name) && !(bank[id] && bank[id].optIn));
      if (!others.length) continue;
      // A retired voice keeps its place in the draw, so the piece's stream and
      // every other draw stand, but the next voice in the bank plays instead.
      // The track's own pick is always its to come back to.
      const at = others.indexOf(pick(others, rng));
      const next = [...others.slice(at), ...others.slice(0, at)]
        .find((id) => id === params.tracks[name].voice || !isRetiredVoice(voiceSetFor(name), id));
      if (!next) continue;
      if (next === params.tracks[name].voice) wanderedVoice.delete(name);
      else wanderedVoice.set(name, next);
      changed = true;
    }
    if (changed) applySends(0.4, time);
  }

  function pruneLiveNotes() {
    const now = ctx ? ctx.currentTime : Infinity;
    for (const notes of [liveNotes, leavingNotes]) {
      for (const entry of notes) if (entry.end <= now) notes.delete(entry);
    }
    retireChains();
  }

  /**
   * Drop the chain of every removed track whose last note has finished. Runs
   * off the same bookkeeping that prunes the live notes, so the teardown lands
   * on the audio clock rather than on a wall-clock timer that a suspended
   * context would leave dangling.
   */
  function retireChains() {
    if (!retiring.size) return;
    const at = ctx ? ctx.currentTime : Infinity;
    for (const [name, chain] of retiring) {
      // A stopped engine tears down at once: there is no clock left to ring out
      // against, and stop() has already cancelled what was sounding.
      if (ctx && isRunning && hasSoundingNotes(name, at)) continue;
      dropTrackChain(chain);
      retiring.delete(name);
    }
  }

  /** Everything keyed to a track that has just stopped existing. */
  function forgetTrack(name) {
    clearFrozen(name);
    held.delete(name);
    promoted.delete(name);
    pendingRandomise.delete(name);
    activeSequencer.delete(name);
    sequencerPlayed.delete(name);
    wanderedVoice.delete(name);
    ruleVoice.delete(name);
    sectionVoice.delete(name);
    monoNotes.delete(name);
    noteTimes.delete(name);
    // No new note is scheduled for the track from this moment: the plan it had
    // realised for the bar in progress goes with it.
    userPlans.delete(name);
    for (const key of [...walkPhases.keys()]) {
      if (key.slice(0, key.indexOf(':')) === name) walkPhases.delete(key);
    }
    walkTicks.delete(name);
    for (const key of [...pendingWalkPositions.keys()]) {
      if (key.slice(0, key.indexOf(':')) === name) pendingWalkPositions.delete(key);
    }
  }

  /**
   * Bring the runtime into line with `params.userTracks` — the authority on
   * which tracks exist. The accessors rebuild first, then the graph: a track
   * that has appeared gains its chain at once (it cannot sound before the next
   * bar in any case, having no plan for the bar already realised), and one that
   * has gone stops being scheduled at once and rings out before its chain is
   * dropped.
   */
  function syncTracks() {
    const before = trackOrder();
    layer.setUserTracks(params.userTracks);
    const after = trackOrder();
    // Compared id by id, not by reference: while any user track exists the layer
    // builds a fresh list on every call, and a mix edit is not a registry change.
    const changed = after.length !== before.length
      || after.some((name, i) => name !== before[i]);
    const wanted = new Set(after);
    for (const name of before) if (!wanted.has(name)) forgetTrack(name);
    if (graph) {
      for (const name of after) {
        if (!graph.tracks[name]) graph.tracks[name] = createTrackChain(ctx, graph, mixFor(name));
      }
      for (const name of Object.keys(graph.tracks)) {
        if (wanted.has(name)) continue;
        retiring.set(name, graph.tracks[name]);
        delete graph.tracks[name];
      }
      retireChains();
    }
    return changed;
  }

  /**
   * Whether `addTrack(spec)` would take this spec: null when it would, else the
   * code it would throw. Non-throwing and side-effect free — it is the probe an
   * Add Track control enables itself from, and it asks the SAME function the add
   * path validates with, so the button and the call can never disagree.
   *
   * Called with NO argument it asks only "is there room", which is the question
   * a control has before the user has typed anything. The cap is therefore
   * tested first: an engine that is full answers `cap` whatever else the spec
   * gets wrong, because that is the fault the user has to fix first.
   */
  function canAddTrack(spec) {
    const taken = new Set(userTrackIds());
    if (taken.size >= MAX_USER_TRACKS) return 'cap';
    return spec === undefined ? null : userTrackFault(spec, taken);
  }

  /**
   * Add a user track and hand back its public view — sugar over the params
   * `userTracks` list, which stays the authority: this writes an entry and lets
   * `setParams` create the track, exactly as loading a preset that carries one
   * does.
   *
   * THROWS rather than returning false, with `err.code` naming the fault: a
   * false cannot tell "your id is bad" from "you are full", and the sanitiser's
   * tolerance convention is for stored data, not for a UI-driven call.
   *
   * An absent `id` is generated from the label and an absent `voiceSet` follows
   * the family, so a control that asks the user for a name and a kind is a
   * complete caller.
   */
  function addTrack(spec) {
    // A missing spec is a malformed one; a full engine is full whatever it holds.
    const fault = canAddTrack(spec ?? null);
    if (fault) throw trackFaultError(fault);
    const taken = new Set(userTrackIds());
    const label = spec.label.trim().slice(0, USER_TRACK_LABEL_MAX);
    const entry = {
      id: spec.id ?? uniqueTrackId(label, taken),
      label,
      family: spec.family,
      voiceSet: spec.voiceSet ?? defaultVoiceSet(spec.family),
    };
    // An absent colour is assigned by the sanitiser, by creation ordinal, so
    // the theme always has a var to define and a consumer never meets a track
    // with no colour at all.
    if (spec.colourToken !== undefined) entry.colourToken = spec.colourToken;
    // 2026-12-18: a track added while the whole piece is held (Change at
    // Never, pieceHeld) is born held too. It used to arrive with the default
    // randomness, which un-held the piece: one added track and the structure,
    // the chord loop and every other track's frozen loop were moving again.
    const held = pieceHeld() ? { randomness: 0, hold: true } : {};
    setParams({
      userTracks: [...params.userTracks, entry],
      tracks: { [entry.id]: { ...openingGrid(entry.family), ...held } },
    });
    return trackViews().find((view) => view.id === entry.id) ?? null;
  }

  /**
   * A user track's instrument manifest, COMPILED — `{ controls, defaults,
   * dials }` in the shape the voice library publishes for a built-in voice,
   * plus the manifest's own `voiceSet`/`voice` so the caller can look the named
   * voice up and take its `engineType` (the "custom [engine]" selector-honesty
   * rule is unchanged by a manifest).
   *
   * null for a built-in, for an unknown id, and for a user track that has no
   * manifest — all three mean the same thing to the caller: build this track's
   * editor the way you always did.
   *
   * It is an ACCESSOR rather than a sixth field on the public track view: that
   * view's five keys are a pinned contract, and a manifest is a document, not a
   * label. Everything it hands back is freshly built, so a caller cannot write
   * through it into the engine's params.
   */
  function getTrackManifest(id) {
    const entry = params.userTracks.find((row) => row.id === id);
    return entry && entry.manifest ? compileManifest(entry.manifest) : null;
  }

  /**
   * Remove a user track: true when one went, false for an id this engine does
   * not have — idempotent, so a double click is not an error. A BUILT-IN throws:
   * deleting one is a programming fault, not a user outcome.
   *
   * What the caller hears is the removal's whole point: the track stops being
   * scheduled on this tick and its params go with it, but notes already sounding
   * RING OUT and the chain is unwired only behind them.
   */
  function removeTrack(id) {
    const row = trackById(id);
    if (row && row.builtin) {
      const error = new Error(`${id} is a built-in track and cannot be removed`);
      error.code = 'builtin';
      throw error;
    }
    if (!row) return false;
    setParams({ userTracks: params.userTracks.filter((entry) => entry.id !== id) });
    return true;
  }

  /**
   * End every sounding note. `fade` (seconds) is how long each takes: omitted,
   * the voices' 50 ms hard stop, which is for a context about to be suspended
   * or torn down with its output already silent. stop() passes FADE_OUT, so
   * the notes leave on the master's own fade instead of ten times faster than
   * it (2026-12-15: Stop's "half-second fade" was really 50 ms of dry sound).
   */
  function cancelLiveNotes(fade) {
    liveOutputOpen = false; // the hands are off: a stopped output is shut again
    for (const entry of [...liveNotes, ...leavingNotes]) {
      if (!entry.handle) continue;
      try {
        entry.handle.cancel(undefined, fade);
      } catch {
        // A note that will not cancel is still just one note.
      }
    }
    liveNotes.clear();
    leavingNotes.clear();
    monoNotes.clear();
    // v28: the hands' notes are on that same ledger, so the keys they were
    // holding are down against handles that have just been cancelled.
    //
    // AUDIT FIX: a key still DOWN when this runs is part of a live take, and
    // clearing the ledger dropped its end time — so a note held across a stop
    // (or an iOS context rebuild) was captured with `end: null` and quantised
    // with no length at all. The recorder's row is closed off at `now` first;
    // that is exactly what letting go of the key would have done.
    if (capture) {
      const at = ctx ? ctx.currentTime : 0;
      for (const held of heldKeys.values()) {
        if (held.row && held.row.end === null) {
          held.row.end = Math.max(at, held.row.start + 0.02);
        }
      }
    }
    heldKeys.clear();
  }

  /** Whether a track still has a note ringing (tail included) at `at`. */
  function hasSoundingNotes(track, at) {
    for (const entry of liveNotes) {
      if (entry.track === track && entry.end > at) return true;
    }
    return false;
  }

  /** Notes whose audible span covers `at` — the polyphony the CPU pays for now. */
  function countSounding(at) {
    let count = 0;
    for (const entry of liveNotes) {
      if (entry.when <= at && entry.until > at) count += 1;
    }
    return count;
  }

  /**
   * v9 voice-steal: with a power budget in force, make room for the note about
   * to be scheduled by releasing the quietest one that began before it, the
   * oldest of equals. A note is never taken back before it has been heard, nor
   * one struck with this one: under a cap of eight, 12-Bar Blues lost one note
   * in seven that way, chords and drum hits among them, and made no sense.
   *
   * The budget counts every note that has not finished by `at`, queued ones
   * included, rather than only those already sounding: a bar is scheduled in
   * one burst and out of onset order. Where only such notes are left, the cap
   * gives way rather than the music.
   *
   * A note whose voice published no cancel handle cannot be stolen, so a
   * library of un-cancellable voices degrades to "no budget", not to silence.
   */
  function stealForBudget(at) {
    if (!Number.isFinite(maxNotes)) return;
    const worse = (a, b) => (a.velocity === b.velocity ? a.when < b.when : a.velocity < b.velocity);
    const now = ctx ? ctx.currentTime : at;
    let guard = 0;
    while (guard++ < 64) {
      let allocated = 0;
      let victim = null;
      for (const entry of liveNotes) {
        if (entry.until <= at) continue;
        allocated += 1;
        if (entry.handle && entry.when < at - 0.05 && (!victim || worse(entry, victim))) victim = entry;
      }
      if (allocated < maxNotes || !victim) return;
      try {
        // Released at `at` over STEAL_FADE, not cut.
        const from = Math.max(at, now);
        victim.handle.cancel(from, STEAL_FADE);
        victim.end = from + STEAL_FADE;
        leavingNotes.add(victim);
      } catch {
        // Unstealable, but it is off the books either way.
      }
      liveNotes.delete(victim);
    }
  }

  /** Rolling per-track onset history behind getStats().notesPerMin. */
  function recordNote(track, when) {
    let times = noteTimes.get(track);
    if (!times) {
      times = [];
      noteTimes.set(track, times);
    }
    times.push(when);
    const from = when - NOTE_RATE_WINDOW;
    let stale = 0;
    while (stale < times.length && times[stale] < from) stale += 1;
    if (stale) times.splice(0, stale);
  }

  /** Whether a track sounds one note at a time (v12). */
  const isMono = (track) => params.tracks[track].mono === true;

  /** A track's portamento, in seconds: the 0–1 param across GLIDE_RANGE. */
  function glideSeconds(track) {
    const walked = resolveRange(track, 'glide', params.tracks[track].glide);
    const amount = clamp(Number(walked) || 0, 0, 1);
    return GLIDE_RANGE[0] + (GLIDE_RANGE[1] - GLIDE_RANGE[0]) * amount;
  }

  /**
   * Release the note a mono track is replacing, AT the new onset rather than
   * now: the lookahead schedules a bar before it sounds, so cancelling on the
   * spot would leave a hole where the rest of the previous note should be.
   */
  /**
   * End every pad note the PIECE has still sounding at `time` by RELEASING it
   * over `fade` seconds (PAD_RELEASE unless the caller needs it shorter) —
   * not through the 50 ms cancel fade, which on a sustained chord is a cut
   * (2026-12-15, the owner, Far Rain's Finish). A key the player is holding on
   * the pad is on the same ledger and is left alone: it is theirs to let go of
   * (review of v0.0.312 — a held chord was cancelled under the fingers at a
   * key change, at a repeat's start and at the closing bar).
   */
  function releaseSoundingPad(time, fade = PAD_RELEASE) {
    for (const entry of liveNotes) {
      if (entry.fromHands) continue;
      if (entry.track !== 'pad' || !(entry.when < time) || !(entry.until > time)) continue;
      try { entry.handle && entry.handle.cancel && entry.handle.cancel(time, fade); } catch { /* one note */ }
      entry.until = time;
      entry.end = time + CANCEL_TAIL;
    }
  }

  /**
   * The tempo changes at `at`: a held note's length is so many BEATS, so what
   * is left of it stretches or shrinks with them. Its end was booked in
   * seconds when it was struck, so a slowdown inside a bar let the note go
   * before the next one came: a hole in a slurred line.
   * `due` is where each note's end belongs; a voice is asked to hold on when
   * that is later than the end it was given. One that ends early instead is
   * left alone, as it always was: the next note takes it over. The voices that
   * can hold on are the ones that slur (extend() in engine-voices.js).
   */
  function retimeHeld(at, ratio) {
    if (!(ratio > 0) || ratio === 1 || outroStarted) return;
    for (const entry of liveNotes) {
      if (entry.fromHands || entry.seconds || !(entry.when < at)) continue;
      const due = entry.due ?? entry.until;
      if (!(due > at) || !(entry.until > at)) continue;
      entry.due = at + (due - at) * ratio;
      if (!(entry.due > entry.until + 1e-3) || typeof entry.handle?.extend !== 'function') continue;
      try {
        if (!entry.handle.extend(entry.due)) continue;
      } catch { continue; } // the note ends where it would have
      entry.until = entry.due;
      entry.end = entry.until + CANCEL_TAIL;
      if (entry.until > lastNoteEnd) lastNoteEnd = entry.until;
      const mono = monoNotes.get(entry.track);
      if (mono && mono.entry === entry) {
        mono.until = entry.until;
        mono.note.duration = entry.until - mono.note.when;
      }
    }
  }

  function releaseMono(track, previous, at) {
    // Same trim as a legato handover: the note stops here, whatever span it
    // was scheduled with.
    if (previous.note) {
      previous.note.duration = Math.max(0.02, at - previous.note.when);
    }
    if (previous.handle) {
      try {
        // A crossfade, not the 50 ms cut (MONO_HANDOVER_FADE).
        const fade = monoHandoverFade(voiceSetFor(track));
        previous.handle.cancel(at, fade);
        previous.entry.end = at + fade;
        leavingNotes.add(previous.entry);
      } catch {
        // A note that will not cancel is still just one note.
      }
    }
    liveNotes.delete(previous.entry);
  }

  function playNote(track, note) {
    const midi = note.midi ?? null;
    // Timing humanisation moves a note off its grid position in both
    // directions, and a note belongs to the bar it was planned in, so it is
    // held inside that bar at both ends. Behind: a note dragged back over the
    // barline would land in a bar the scheduler has already dispatched. Ahead:
    // a note on the bar's last subdivision, pushed forward, sounds in the NEXT
    // bar — which is inaudible in the middle of a piece and is exactly wrong at
    // the end of one, where the bar that follows is the resolving closing bar
    // and nothing but pad and bass belongs in it. The lookahead itself needs no
    // clamp — the spread (±25 ms) is a fifth of LOOKAHEAD, so a nudge can never
    // reach behind the horizon the pulse was scheduled in.
    const wanted = Number.isFinite(note.when) ? note.when : (ctx ? ctx.currentTime : 0);
    const floor = currentBarTime;
    // A hair inside the barline, not on it: a note landing exactly on the next
    // downbeat is that bar's note as far as anything reading the stream knows.
    const ceiling = bar ? floor + bar.duration - 1e-4 : Infinity;
    const full = {
      midi,
      freq: note.freq ?? (midi === null ? null : midiToFreq(midi)),
      velocity: clamp(Number(note.velocity) || 0.7, 0.01, 1),
      duration: Math.max(0.02, Number(note.duration) || 0.3),
      when: clamp(wanted, floor, Math.max(floor, ceiling)),
      pan: clamp(Number(note.pan) || 0, -1, 1),
      kind: note.kind ?? null,
      // v21: which lane of the kit struck this. Null for every melodic track,
      // and equal to `kind` for the three built-in drum lanes.
      lane: note.lane ?? null,
      // A drum stroke tied on to the next step: an open hat rings to its end.
      ...(note.held ? { held: true } : {}),
    };
    // Its moment has passed: the page was held up. A hair late, it plays now and
    // ends on time (an envelope begun in the past would open with a step). A
    // long held note joins for what is left of it. Anything else is left out:
    // several struck at once, off the beat, is worse than the gap.
    const behind = ctx ? ctx.currentTime - full.when : 0;
    if (behind > 0) {
      const left = full.duration - behind;
      if (behind > LATE_PLAY && (left < 1 || full.kind)) {
        lateDropped += 1;
        return;
      }
      full.when += behind + 0.005;
      full.duration = Math.max(0.05, left);
    }
    const voice = voiceFor(track);
    if (voice) {
      stealForBudget(full.when);
      // v12 mono: one sounding note per track. The note in progress is offered
      // to the voice as `legatoFrom` — a sustaining voice slurs into it and
      // says so, anything else re-strikes and the engine releases the old note
      // at the new onset. Either way the track never stacks.
      const mono = midi !== null && isMono(track);
      const previous = mono ? monoNotes.get(track) : null;
      const reachable = previous && previous.until >= full.when - 1e-6
        && previous.voice === effectiveVoice(track);
      if (reachable) {
        full.legatoFrom = {
          freq: previous.freq,
          handle: previous.handle,
          glide: glideSeconds(track),
        };
      }
      try {
        const handle = voice.play(ctx, graph.tracks[track].input, full,
          patchFor(track, full.lane ?? full.kind));
        const cancellable = handle && typeof handle.cancel === 'function' ? handle : null;
        pruneLiveNotes();
        if (reachable && handle && handle.legato === true) {
          // The voice took the sounding note over: nothing was born, so the
          // note already on the books simply rings on at the new pitch.
          previous.entry.until = full.when + full.duration;
          previous.entry.due = previous.entry.until;
          previous.entry.end = previous.entry.until + CANCEL_TAIL;
          previous.entry.velocity = full.velocity;
          previous.entry.handle = cancellable ?? previous.entry.handle;
          previous.handle = previous.entry.handle;
          previous.freq = full.freq;
          previous.until = previous.entry.until;
          liveNotes.add(previous.entry);
          // The note that was sounding is over AS A NOTE at the handover, even
          // though the sound carries on: trimming the span it was scheduled
          // with keeps anything counting concurrent notes (the power budget's
          // ledger, the cost meters) honest about a mono track sounding one.
          previous.note.duration = Math.max(0.02, full.when - previous.note.when);
          previous.note = full;
        } else {
          if (previous) releaseMono(track, previous, full.when);
          // Every note is booked, handle or not: the cost meters count them
          // all. A handle also lets stop() and the power budget hard-stop the
          // note — a suspended context would otherwise freeze its tail, which
          // resurrects, possibly in an old key, on the next start().
          const entry = {
            track,
            handle: cancellable,
            velocity: full.velocity,
            when: full.when,
            until: full.when + full.duration,
            end: full.when + full.duration + CANCEL_TAIL,
            // A drifting texture note is timed in seconds, not in beats.
            seconds: note.source === 'drift',
          };
          liveNotes.add(entry);
          if (mono) {
            monoNotes.set(track, {
              entry,
              note: full,
              handle: cancellable,
              freq: full.freq,
              until: entry.until,
              voice: effectiveVoice(track),
            });
          }
        }
      } catch {
        // A broken voice loses its note, not the whole performance.
      }
    }
    recordNote(track, full.when);
    if (full.when + full.duration > lastNoteEnd) lastNoteEnd = full.when + full.duration;
    const event = {
      track,
      midi: full.midi,
      kind: full.kind,
      lane: full.lane,
      velocity: full.velocity,
      time: full.when,
      duration: full.duration,
      // v0.0.275: where in the stereo field the note sits, its track's Pan
      // spread drawn — telemetry like the fields below, and the half of a
      // dissolved Randomise aspect a note stream could not otherwise show.
      pan: full.pan,
    };
    // The motif-derivation flag rides on the notes it describes, which is the
    // only place outside the engine it could honestly be observed.
    if (typeof note.motif === 'boolean') event.motif = note.motif;
    // A pitch stated on a grid step, which no change of chord moves.
    if (note.pinned === true) event.pinned = true;
    // v0.0.217: the phase copy says which player it is, for the same reason.
    if (note.phase === true) event.phase = true;
    // v0.0.228: an additive lead note says where in the growing cell it is.
    if (Number.isInteger(note.cell)) {
      event.cell = note.cell;
      event.cellLength = note.cellLength;
    }
    // v0.0.239: what the note IS against the chord under it — the telemetry
    // "see how notes are selected from the chord" needs (TODO). Pitched
    // tracks only; a drum has no pitch to relate.
    // A kit is the track that owns lanes (trackShape's `percussive`).
    const kit = params.tracks[track] && Array.isArray(params.tracks[track].lanes);
    if (!kit && Number.isFinite(full.midi)) Object.assign(event, noteRole(full.midi, full.when));
    // v0.0.245: WHY the note was chosen — the mechanism that decided it, not
    // what it turned out to be (that is `role`). Named by the caller from a
    // fact its planner had already decided; see NOTE_SOURCES. A melody note
    // also names the development its bar stated.
    if (typeof note.source === 'string') event.source = note.source;
    if (typeof note.development === 'string') event.development = note.development;
    emit('note', event);
  }

  /**
   * v0.0.239: a pitched note's role against the chord sounding when it was
   * planned. `role` is the chord tone it is (root, third, fifth, sixth,
   * seventh, ninth, eleventh), or `passing` for a scale tone outside the
   * chord, or `outside` for a note off the scale; `interval` is its distance
   * above the chord's root in semitones (0-11). Pure: it reads the harmony
   * frame and draws nothing, so no piece moves. The chord is the full stack
   * the frame names (every extension), not the pad's voicing of it, so a
   * ninth the pad leaves out still counts as a chord tone.
   */
  const ROLE_BY_INTERVAL = Object.freeze({
    0: 'root', 1: 'ninth', 2: 'ninth', 3: 'third', 4: 'third', 5: 'eleventh',
    6: 'fifth', 7: 'fifth', 8: 'fifth', 9: 'sixth', 10: 'seventh', 11: 'seventh',
  });
  let roleFrame = null;
  function noteRole(midi, when) {
    // Chord length in beats: the chord in force at the note's own beat. A
    // note humanised a hair EARLY onto a chord change still belongs to the
    // chord it was planned for, so the beat is read a tenth of a beat late.
    if (barChords && bar && Number.isFinite(bar.time) && Number.isFinite(when) && bar.secPerBeat > 0) {
      return withChordAt((when - bar.time) / bar.secPerBeat + 0.1, () => noteRoleNow(midi));
    }
    return noteRoleNow(midi);
  }
  function noteRoleNow(midi) {
    const key = `${chordDegree}|${params.mode}|${params.root}|${chordInversion}|${chordExtension}|${chordWritten ? `${chordWritten.root}${chordWritten.quality}` : ''}|${colour().toFixed(3)}`;
    if (!roleFrame || roleFrame.key !== key) {
      const root = ((scaleDegreeToMidi(chordDegree, scale(), pitchClass(params.root), 3) % 12) + 12) % 12;
      const keyPc = pitchClass(params.root);
      roleFrame = {
        key,
        root,
        chord: new Set(chordMidis(3, 7).map((m) => ((m % 12) + 12) % 12)),
        scale: new Set(scale().map((step) => (step + keyPc + 12) % 12)),
      };
    }
    const pc = ((Math.round(midi) % 12) + 12) % 12;
    const interval = (pc - roleFrame.root + 12) % 12;
    // A written 7#9 has both thirds: the lower one is its ninth.
    const role = roleFrame.chord.has(pc)
      ? (interval === 3 && chordWritten?.quality === '7#9' ? 'ninth' : ROLE_BY_INTERVAL[interval])
      : roleFrame.scale.has(pc) ? 'passing' : 'outside';
    return { role, interval };
  }

  // -- v28 live play-along ----------------------------------------------------
  //
  // A second way notes reach a track: the listener's own hands, from a QWERTY
  // keyboard or a MIDI instrument. Everything below plays through the SAME
  // chain the scheduler uses — the track's voice, its patch, its sends, its
  // level — and touches NONE of the scheduler's decision state.
  //
  // That second clause is the rule, not a detail. A live note draws no rng(),
  // is never written to a loop record, never counts towards the stats the
  // generated piece is measured by, never enters the mono/legato books and
  // never moves a bar's plan. Play a chord over a seeded piece and the piece
  // it plays is bit-for-bit the piece it would have played in silence.

  /** How long an unreleased live note sounds before it lets go by itself. */
  const LIVE_HOLD = 8;
  /** The velocity a caller that sends none is playing at. */
  const LIVE_VELOCITY = 0.8;
  /** The ramp a live note opens its track's chain with — fast, but not a click. */
  const LIVE_OPEN = 0.02;

  // The notes the hands are holding down: `track|midi` → its handle, its ledger
  // entry and (while armed) the capture row it will close.
  const heldKeys = new Map();
  let capture = null;      // { track, notes } while the record button is armed
  let captureUndo = null;  // { track, sequencers } — the lane the last write replaced
  // v0.0.107 (his "keep the raw tap data so the user can re-quantise"): the
  // last take, RAW, in beat-domain — quantisation-independent, so it can be
  // re-fitted after the metre or tempo changes. Runtime state, deliberately:
  // a take is a performance moment, not a document.
  let lastTake = null; // { track, beats: [{ start, end, lane, velocity, midi }] }

  /** A percussive track's kit, or null for anything that sounds a pitch. */
  function liveKit(name) {
    const lanes = params.tracks[name] ? params.tracks[name].lanes : null;
    return Array.isArray(lanes) && lanes.length ? lanes : null;
  }

  /**
   * Which lane of a kit a key strikes: the twelve pitch classes of ANY octave,
   * spread evenly across the lanes the kit has. Octave-independent on purpose —
   * a kit has no register, so shifting octaves on the keyboard must not move
   * the drum under the same key.
   */
  const kitLaneFor = (kit, midi) => kit[clamp(Math.floor(((midi % 12) * kit.length) / 12),
    0, kit.length - 1)];

  /**
   * A RangeValue as a number WITHOUT touching a drift walk: its midpoint.
   *
   * This is the whole of the bypass rule in one helper. A walk position is a
   * decision of the piece — and reading one the piece has not opened yet OPENS
   * it, because a fresh walk phase is seeded from rng(). A live note that
   * resolved a ranged level or a ranged cutoff the ordinary way would therefore
   * pull a number out of the piece's own stream and shift everything after it.
   */
  const liveValue = (value) => (value !== null && typeof value === 'object'
    ? (value.min + value.max) / 2 : value);

  /** The gain a live note opens its track's chain to — walk-free, see above. */
  function liveGain(name) {
    const level = liveValue(params.tracks[name].level);
    return mixFor(name).level * clamp(Number(level) || 0, SILENCE, 1);
  }

  /**
   * The patch a live note is played with: the same merge patchFor() does — the
   * voice's own patch, with the struck lane's overrides folded in — but with
   * ranged fields resolved to their midpoints and nothing written to the
   * resolved-patch cache the scheduler reads.
   */
  function livePatch(track, lane) {
    const bank = params.patches[track];
    const voiceId = effectiveVoice(track);
    const common = bank ? bank[voiceId] : undefined;
    if (!common) return undefined;
    const merged = common.perKind
      ? mergeSections(common, lane === null || lane === undefined ? null : common.perKind[lane])
      : common;
    let out = null;
    for (const section of Object.keys(PATCH_SCHEMA)) {
      const fields = merged[section];
      if (!fields) continue;
      for (const [field, value] of Object.entries(fields)) {
        if (!value || typeof value !== 'object') continue;
        if (!out) out = { ...merged };
        if (out[section] === fields) out[section] = { ...fields };
        out[section][field] = liveValue(value);
      }
    }
    return out ?? merged;
  }

  /**
   * Open the path a live note needs: the target track's own chain, and — with
   * the piece stopped — the master gain the transport otherwise keeps shut.
   *
   * A track the scheduler is not currently playing (staged out, or switched
   * off) still sounds under the hands: the listener pressed the key, and the
   * only honest answer to a key press is the note. applyTracks() closes the
   * chain again on its own terms once nothing of that track's is ringing.
   */
  function openLiveChain(name, at) {
    const chain = graph.tracks[name];
    chain.input.gain.setTargetAtTime(Math.max(liveGain(name), SILENCE), at, LIVE_OPEN);
    if (isRunning || outroStarted) return;
    liveOutputOpen = true;
    const target = Math.max(params.volume, SILENCE);
    const v0 = Math.max(graph.output.gain.value, SILENCE);
    graph.output.gain.cancelScheduledValues(at);
    graph.output.gain.setValueAtTime(v0, at);
    graph.output.gain.exponentialRampToValueAtTime(target, at + LIVE_OPEN * 4);
    outputRamp = { t0: at, v0, t1: at + LIVE_OPEN * 4, v1: target };
  }

  /**
   * 2026-11-06 (play-along hunt): after stop() the idle suspend is armed, and
   * ~0.7 s later the context is suspended — so a key played on a stopped
   * piece sounded nothing while noteOn said true and Capture wrote it down.
   * A key press IS a user gesture, so it may wake the context: the pending
   * suspend is cancelled (it would also cancel the very note being played)
   * and idleSuspended cleared, which resume() would otherwise refuse to get
   * past. The last key up re-arms the suspend (noteOff: the output fades
   * after KEYS_IDLE_SUSPEND, then the context sleeps) — but only when the
   * keys are what woke it: a context arm() left awake for a gestureless
   * start() (an alarm, a sleep timer) must stay awake, keys or no keys.
   */
  let keysWokeContext = false;
  // The keys have opened a STOPPED engine's output (openLiveChain), so
  // applyLevels must not ramp it shut again; cancelLiveNotes — every stop,
  // every suspend — closes it. And whether keysIdle's fade-then-sleep is
  // pending (armKeysSleep), so applyLevels can re-arm the fade it cancels.
  let liveOutputOpen = false;
  let keysSleepPending = false;
  function wakeForKeys() {
    const asleep = idleSuspended || suspendTimer !== null;
    if (!asleep && ctx.state === 'running') return;
    if (asleep) keysWokeContext = true;
    clearSuspend();
    idleSuspended = false;
    if (ctx.state !== 'running') {
      requestPlaybackAudioSession();
      resumeWithTimeout(); // fire and forget: noteOn stays synchronous
    }
    playOutputElement();
  }

  /** The hands are off a stopped engine the keys woke: let it sleep again. */
  function keysIdle() {
    if (!keysWokeContext || isRunning || paused || heldKeys.size > 0 || !ctx) return;
    keysWokeContext = false;
    armKeysSleep(0);
  }

  /**
   * Review of v0.0.312: openLiveChain opened the output to the listening
   * level for the keys, and suspending a context with the output open cuts
   * whatever is still ringing (a long release, the reverb's tail) mid-signal
   * — a step, where stop() fades first. So the output fades on the audio
   * clock once the wait is up, and the context sleeps after the fade. A key
   * in the meantime cancels both: wakeForKeys clears the timer and
   * openLiveChain re-anchors the gain at whatever it has reached. `after` is
   * a ramp applyLevels has just written, which the wait starts behind.
   */
  function armKeysSleep(after) {
    if (graph) {
      const at = ctx.currentTime + after + KEYS_IDLE_SUSPEND;
      graph.output.gain.cancelScheduledValues(at);
      graph.output.gain.setTargetAtTime(SILENCE, at, FADE_OUT / Math.log(1 / SILENCE));
    }
    scheduleSuspend(after + KEYS_IDLE_SUSPEND + FADE_OUT + 0.2);
    keysSleepPending = true; // after scheduleSuspend, whose clearSuspend resets it
  }

  /** How long the last key's release rings before an idle context may sleep. */
  const KEYS_IDLE_SUSPEND = 4;

  /** Let go of one held key: fade its note, drop it from the polyphony ledger. */
  function releaseKey(held, at) {
    if (held.handle) {
      try {
        // A release, not the 50 ms cut (KEY_RELEASE_FADE).
        held.handle.cancel(at, KEY_RELEASE_FADE);
      } catch {
        // A note that will not cancel still rings out on its own envelope.
      }
    }
    liveNotes.delete(held.entry);
    // Jam hears how long a note sounded, not just that it was struck.
    // The return to the band's own loop counts from the last moment a note
    // was SOUNDING, not struck: a chord held three bars and let go keeps the
    // band with the player for JAM.RETURN_BARS after the release.
    if (held.jam) {
      held.jam.off = at;
      if (jamOn) jamLastOnset = Math.max(jamLastOnset, at);
      jamKeyNote(held.jam, at);
    }
    // The capture row closes at the release, so the key's own length is what
    // the quantiser reads a gate from.
    if (held.row) held.row.end = Math.max(at, held.row.start + 0.02);
  }

  /**
   * Sound a note now, on `track`, at the listener's hand. Returns false —
   * quietly, always — for a track this engine does not have, a pitch outside
   * MIDI, or an engine with no audio graph yet: arm() or start() builds one,
   * and until then there is nothing to play through.
   */
  function noteOn(track, midi, velocity) {
    const name = typeof track === 'string' && params.tracks[track] ? track : null;
    if (!name || !ctx || !graph || !graph.tracks[name]) return false;
    const pitch = Math.round(Number(midi));
    if (!Number.isFinite(pitch) || pitch < 0 || pitch > 127) return false;
    // 2026-11-06 (play-along hunt): Pause means the piece is HELD — the
    // context is (or is about to be) suspended to freeze its clock, the
    // output has faded to silence, and resume() continues from the exact
    // pulse it left. Waking the context for a key would run that clock on
    // and spend the notes the pause is holding, and the note would still
    // play into a silenced master. So a key on a paused engine is refused
    // out loud — false, nothing recorded — rather than claimed and unheard.
    if (paused) return false;
    goLive();
    ensureContext(); // Stop may have closed the last one
    if (!isRunning) wakeForKeys();
    const sent = Number(velocity);
    const vel = clamp(Number.isFinite(sent) && sent > 0 ? sent : LIVE_VELOCITY, 0.01, 1);
    // A key pressed twice without a release is a re-strike, never a stack.
    noteOff(name, pitch);
    const when = ctx.currentTime;
    const kit = liveKit(name);
    const lane = kit ? kitLaneFor(kit, pitch) : null;
    const note = {
      midi: kit ? null : pitch,
      freq: kit ? null : midiToFreq(pitch),
      velocity: vel,
      duration: LIVE_HOLD,
      when,
      pan: 0,
      kind: lane ? lane.kind : null,
      lane: lane ? lane.id : null,
    };
    openLiveChain(name, when);
    const voice = voiceFor(name);
    let handle = null;
    if (voice) {
      stealForBudget(when);
      try {
        const played = voice.play(ctx, graph.tracks[name].input, note,
          livePatch(name, note.lane ?? note.kind));
        handle = played && typeof played.cancel === 'function' ? played : null;
      } catch {
        // A broken voice loses its note, not the keyboard.
      }
    }
    // Live notes ARE polyphony the CPU pays for, so they go on the same ledger
    // the power governor and the cost meters read. They stay off `noteTimes`:
    // notesPerMin measures the piece the engine is generating.
    const entry = {
      track: name,
      handle,
      velocity: vel,
      when,
      until: when + LIVE_HOLD,
      end: when + LIVE_HOLD + CANCEL_TAIL,
      // From the hands, not the piece: releaseSoundingPad leaves it alone.
      fromHands: true,
    };
    liveNotes.add(entry);
    const held = { track: name, midi: pitch, entry, handle, row: null };
    if (capture && capture.track === name) {
      held.row = { start: when, end: null, velocity: vel, lane: note.lane };
      capture.notes.push(held.row);
    }
    heldKeys.set(`${name}|${pitch}`, held);
    if (jamOn) {
      // An instrument on two MIDI ports sends every note twice: the same
      // pitch again within JAM.DUP_SEC is the same note, heard once.
      // (A chord on two ports arrives C E G C E G, so look back over every
      // note inside the 15 ms, not just the last.)
      let twin = null;
      for (let i = jamNotes.length - 1; i >= 0 && when - jamNotes[i].at <= JAM.DUP_SEC; i--) {
        if (jamNotes[i].midi === (kit ? null : pitch)) { twin = jamNotes[i]; break; }
      }
      if (twin) {
        held.jam = twin;
        twin.off = null;
      } else {
        held.jam = { midi: kit ? null : pitch, at: when, vel, off: null };
        jamNotes.push(held.jam);
        // A rhythm is a rhythm: kit hits feed the tempo follower too.
        if (jamFollowTempo && jamTempoFollower) jamTempoFollower.onset(when, vel);
      }
      if (jamNotes.length > JAM.MAX_NOTES) jamNotes.splice(0, jamNotes.length - JAM.MAX_NOTES);
      jamLastOnset = when;
      jamMoveDirty = true;
    }
    emit('note', {
      track: name,
      midi: note.midi,
      kind: note.kind,
      lane: note.lane,
      velocity: vel,
      time: when,
      duration: LIVE_HOLD,
      // The one field that tells a listener this note came from the hands and
      // not from the piece.
      live: true,
      source: 'live',
    });
    return true;
  }

  /** Let go of a key. False when that key was not down. */
  function noteOff(track, midi) {
    const key = `${track}|${Math.round(Number(midi))}`;
    const held = heldKeys.get(key);
    if (!held) return false;
    heldKeys.delete(key);
    releaseKey(held, ctx ? ctx.currentTime : 0);
    keysIdle();
    return true;
  }

  /**
   * Jam — the band follows the player, as bandmates would (runtime, not a
   * param: the hands' state, never in getParams, a recipe or a share link).
   *
   * While on, every live note (noteOn, from any keyboard) is heard.
   *
   * CHORDS. As soon as the notes make one, the chord is named (event
   * 'jamHeard'), in the piece's key or not (recogniseChord in
   * chord-follow.js), and on the next beat the band can safely change the
   * whole band moves to it (jamLate, jamMove; event 'jam'), as a chord written
   * outside the key does: pad, bass and every other pitched track, each note
   * sounding released and never cut. A chord held or let go is kept until
   * nothing has been played or held for JAM.RETURN_BARS, counted from the last
   * note-off; then the band goes back to its own loop, whose clock ran on
   * underneath. A single line is harmonised a bar at a time: setJamListen.
   * stop(), start() and a rebuilt context forget it all (resetJam).
   *
   * Dynamics: the mean velocity and the onsets per beat over the last
   * JAM.DYN_BARS set a target lift on the section intensity (louder, busier
   * playing builds; sparse, soft playing thins), bounded to +/- JAM.MAX_LIFT
   * and reached at most JAM.LIFT_STEP a bar. Silence aims back at zero, and so
   * does turning Jam off, or setJamDynamics(false): the lift eases out, it is
   * never dropped.
   *
   * Returns the state.
   */
  const JAM = Object.freeze({
    WINDOW_BARS: 1, RETURN_BARS: 2, DYN_BARS: 2, MAX_LIFT: 0.25, LIFT_STEP: 0.08,
    VEL_MID: 0.6, VEL_GAIN: 0.5, DENSITY_GAIN: 0.08, MAX_NOTES: 256,
    BREATH_BARS: 2, BREATH_MID: 0.5, BREATH_GAIN: 0.5, MAX_BREATH: 1024,
    BEND_HOLD_BEATS: 1, DUP_SEC: 0.015, FLIP_BARS: 2,
    // The late re-hearing (jamLate). A change lands on the first beat at
    // least LATE_MARGIN ahead of the clock (time for a queued note to be
    // silenced before it starts), decided once that beat is DECIDE_AHEAD
    // away or nearer — as late as it can safely be. A note up to
    // LATE_GRACE_BEATS after a barline was meant for it. The bass note let go
    // of releases over BASS_RELEASE, another track's that is not in the new
    // chord's scale over LINE_RELEASE. NUDGE_SLACK: a strike humanised up to
    // this much before its beat is that beat's.
    LATE_MARGIN: 0.1, DECIDE_AHEAD: 0.2, LATE_GRACE_BEATS: 0.25,
    BASS_RELEASE: 0.12, LINE_RELEASE: 0.5, NUDGE_SLACK: 0.05, MAX_RECS: 4, MAX_LOG: 512, CHORD_SPREAD: 0.08,
    // When a chord is read: this long after its last note, longer when the
    // notes came one by one (more may be coming) and longer again on two.
    // Notes within BLOCK of each other were struck as one. A lone finger this
    // long (NEW_NOTE) after a chord still held plays over it.
    SETTLE: 0.05, ROLL_SETTLE: 0.15, DYAD_SETTLE: 0.25, BLOCK: 0.04, NEW_NOTE: 0.5,
    // Follow my tempo's phase: at most PHASE_STEP seconds a bar, nothing
    // under PHASE_DEADBAND.
    PHASE_STEP: 0.02, PHASE_DEADBAND: 0.004,
  });
  const JAM_LISTEN = Object.freeze(['chords', 'melody', 'auto']);

  /**
   * Jam for a melody instrument. How the band listens to the player:
   * 'chords' names a chord from the notes held and struck (the law above);
   * 'melody' HARMONISES a single line (chord-follow.js harmoniseMelody: each
   * pitch class weighted by how long it sounded, strong beats and the note
   * held at the barline weighted up, passing notes ignored, scored against
   * the mode's own chords with a hysteresis bonus for the chord sounding and
   * a small one for the loop's next chord); 'auto' (the default) picks melody
   * when at most one note sounded at a time over the window, else chords.
   * Anything else is refused and the mode kept. Runtime, like Jam itself:
   * reported by getResolved().jamListen for the page to persist beside jam.
   */
  /**
   * Forget everything Jam has heard (the toggles, on and listen, stay): run
   * by stop(), start() and rebuildContext(), so a new clock never inherits
   * onsets from the old one (they would pass every window test for minutes)
   * and a new play never starts lifted or on the last jam's chord. The page
   * is told the band no longer follows.
   */
  function resetJam() {
    const was = jamChord !== null || jamLift !== 0;
    jamForget();
    jamPlaced = false;
    jamTurn = false;
    jamNotes.length = 0;
    jamBreathSamples.length = 0;
    jamLastOnset = -Infinity;
    jamChord = null;
    jamName = null;
    jamLift = 0;
    jamBendSt = 0;
    jamBendSince = 0;
    jamHeardAs = null;
    jamHeardFlip = 0;
    jamNamePending = null;
    jamNameRun = 0;
    jamLastBarAt = -Infinity;
    jamLastBarDur = null;
    jamRecs.length = 0;
    jamLog.length = 0;
    jamMoveDirty = false;
    jamMovedAt = -Infinity;
    jamPhaseNudge = 0;
    resetJamTempo();
    resetJamKey();
    for (const held of heldKeys.values()) held.jam = null;
    if (was) {
      emit('jam', { following: false, degree: null, name: null, listen: 'chords', bar: currentBarNumber, time: ctx ? ctx.currentTime : 0 });
    }
  }

  /** No chord of the player's: neither followed, nor heard and still to land. */
  function jamForget() {
    jamWritten = null;
    jamAsk = null;
    jamReadAt = -Infinity;
  }

  /**
   * Match how busily I play: boolean, on by default, runtime like Jam itself
   * and reported by getResolved().jamDynamics. Off, the lift eases to zero.
   */
  function setJamDynamics(on) {
    jamDynamics = on === true;
    return jamDynamics;
  }

  /** The tempo follower, forgotten and re-seeded at the engine's own bpm. */
  function resetJamTempo() {
    jamTempoPending = null;
    jamTempoConfidence = 0;
    if (!jamFollowTempo) { jamTempoFollower = null; return; }
    const bpmNow = clamp(params.bpm, 10, 400);
    if (jamTempoFollower) jamTempoFollower.reset(bpmNow);
    else jamTempoFollower = createTempoFollower({ bpm: bpmNow, beatsPerBar: bar && bar.beats ? bar.beats : 4, minBpm: 10, maxBpm: 400 });
  }

  /**
   * Follow my tempo: boolean, off by default, runtime like Jam itself and
   * reported by getResolved().jamTempo. Any change starts the follower afresh.
   */
  function setJamTempo(on) {
    const next = on === true;
    if (next !== jamFollowTempo) {
      jamFollowTempo = next;
      jamTempoFollower = null;
      resetJamTempo();
    }
    return jamFollowTempo;
  }

  function getJamTempo() {
    return jamFollowTempo;
  }

  /**
   * At a barline (start of beginBar, before the bar reads the tempo): land a
   * queued proposal through setParams — the Tempo dial's path — so it takes
   * effect at this barline and the scheduler carries the grid on unbroken.
   */
  function landJamTempo(time) {
    if (jamTempoPending === null) return;
    const target = jamTempoPending;
    jamTempoPending = null;
    if (!jamOn || !jamFollowTempo || target === params.bpm) return;
    jamTempoSetting = true;
    try { setParams({ bpm: target }); } finally { jamTempoSetting = false; }
    emit('jam', { following: jamChord !== null, degree: jamChord, name: jamName, listen: jamListen, bpm: params.bpm, tempoConfidence: jamTempoConfidence, bar: currentBarNumber, time });
  }

  /** The key follower, forgotten and re-seeded at the engine's own key. */
  function resetJamKey() {
    jamKeyPending = null;
    if (!jamFollowKey) { jamKeyFollower = null; return; }
    const tonicPc = pitchClass(params.root);
    const mode = KEY_MODES[params.mode] ? params.mode : 'ionian';
    if (jamKeyFollower) jamKeyFollower.reset(tonicPc, mode);
    else jamKeyFollower = createKeyFollower({ tonicPc, mode });
  }

  /**
   * Follow my key: boolean, off by default, runtime like Jam itself and
   * reported by getResolved().jamKey. Any change starts the follower afresh.
   */
  function setJamKey(on) {
    const next = on === true;
    if (next !== jamFollowKey) {
      jamFollowKey = next;
      jamKeyFollower = null;
      resetJamKey();
    }
    return jamFollowKey;
  }

  function getJamKey() {
    return jamFollowKey;
  }

  /**
   * Feed one finished (or, at a barline, still-held) Jam note to the key
   * follower, once. Kit hits have no pitch and are not fed. Strong = struck
   * within a semiquaver of beat 1 or of the bar's middle pulse.
   */
  function jamKeyNote(j, until) {
    if (!j || j.keyFed || j.midi === null || !jamOn || !jamFollowKey || !jamKeyFollower || !bar) return;
    j.keyFed = true;
    const spb = bar.secPerBeat || 60 / clamp(params.bpm, 10, 400);
    const beats = Math.max(0, (until - j.at) / spb);
    const pos = ((((j.at - currentBarTime) / spb) % bar.beats) + bar.beats) % bar.beats;
    const near = (x) => Math.abs(pos - x) <= 0.25 || Math.abs(pos - x - bar.beats) <= 0.25;
    jamKeyFollower.note(((j.midi % 12) + 12) % 12, beats, near(0) || near(bar.beats / 2));
  }

  /** Does the bar about to begin open a section? True when there are none. */
  function jamSectionBoundary() {
    const preset = resolveStructure(params.structure, params.complexity, params.customStructure);
    const blocks = preset === 'custom' ? params.customStructure : PRESET_BLOCKS[preset];
    if (Array.isArray(blocks) && blocks.length > 1) {
      const total = blocks.reduce((sum, block) => sum + block.bars, 0);
      let pos = total > 0 ? structureBar % total : 0;
      for (const block of blocks) {
        if (pos === 0) return true;
        if (pos < block.bars) return false;
        pos -= block.bars;
      }
      return false;
    }
    if (preset === 'build') return sectionAtBar(preset, structureBar).label !== currentSection.label;
    return true;
  }

  /**
   * At a barline (start of beginBar, before the bar snapshots its key): land
   * a queued key at a section boundary through setParams — the user's own
   * key change — so the old pad releases (PAD_RELEASE) here.
   */
  function landJamKey(time) {
    if (jamKeyPending === null) return;
    if (!jamOn || !jamFollowKey) {
      jamKeyPending = null;
      if (jamKeyFollower) resetJamKey();
      return;
    }
    if (!jamSectionBoundary()) return;
    const { tonicPc, mode } = jamKeyPending;
    jamKeyPending = null;
    jamKeySetting = true;
    try { setParams({ root: NOTE_NAMES[tonicPc], mode }); } finally { jamKeySetting = false; }
    // The band declined (the sanitiser refused it): the follower keeps the band's key.
    if (pitchClass(params.root) !== tonicPc || params.mode !== mode) { resetJamKey(); return; }
    emit('jam', { following: jamChord !== null, degree: jamChord, name: jamName, listen: jamListen, key: params.root, mode: params.mode, bar: currentBarNumber, time });
  }

  function setJamListen(mode) {
    if (JAM_LISTEN.includes(mode)) jamListen = mode;
    return jamListen;
  }

  function getJamListen() {
    return jamListen;
  }

  /**
   * Breath / expression from the page (CC2, CC11, CC7 or channel pressure),
   * 0..1, at `time` (the audio clock; now when omitted). While breath has
   * arrived within JAM.BREATH_BARS, Jam's dynamics follow the time-weighted
   * breath level (plus the note density) instead of velocity: a wind
   * player's loudness is the breath, not the attack. Same bounds and the
   * same one-step-a-bar easing. Returns the stored level.
   */
  function jamBreath(value01, time) {
    const v = clamp(Number(value01), 0, 1);
    if (!Number.isFinite(v)) return null;
    const at = Number.isFinite(time) ? time : (ctx ? ctx.currentTime : 0);
    jamBreathSamples.push({ at, v });
    if (jamBreathSamples.length > JAM.MAX_BREATH) jamBreathSamples.splice(0, jamBreathSamples.length - JAM.MAX_BREATH);
    return v;
  }

  /**
   * Pitch bend in semitones. No audio effect: it only keeps the pitch Jam
   * hears honest in melody listening, where a held note bent for at least
   * JAM.BEND_HOLD_BEATS counts as the nearest semitone it is bent to.
   */
  function jamBend(semitones) {
    const st = Number(semitones);
    const next = Number.isFinite(st) ? clamp(st, -24, 24) : 0;
    if (Math.round(next) !== Math.round(jamBendSt)) jamBendSince = ctx ? ctx.currentTime : 0;
    jamBendSt = next;
    return jamBendSt;
  }

  /** The time-weighted breath level over [from, to], or null with no breath. */
  function jamBreathLevel(from, to) {
    const list = jamBreathSamples;
    if (!list.length || !(list[list.length - 1].at >= to - bar.duration * JAM.BREATH_BARS)) return null;
    let sum = 0;
    let span = 0;
    let prev = null;
    for (const sample of list) {
      if (sample.at > to) break;
      if (sample.at <= from) { prev = sample; continue; }
      const start = prev ? Math.max(prev.at, from) : sample.at;
      if (prev) { sum += prev.v * (sample.at - start); span += sample.at - start; }
      prev = sample;
    }
    if (prev) { const start = Math.max(prev.at, from); sum += prev.v * (to - start); span += to - start; }
    return span > 0 ? sum / span : (prev ? prev.v : null);
  }

  function setJam(on) {
    const next = on === true;
    if (next === jamOn) return getJam();
    jamOn = next;
    if (jamOn) goLive();
    if (ticker !== null) ticker.every(nextWakeMs());
    jamNotes.length = 0;
    jamBreathSamples.length = 0;
    resetJamTempo();
    resetJamKey();
    jamHeardAs = null;
    jamHeardFlip = 0;
    jamLastOnset = -Infinity;
    jamRecs.length = 0;
    jamLog.length = 0;
    jamMoveDirty = false;
    jamMovedAt = -Infinity;
    jamPhaseNudge = 0;
    if (jamLogOff) { jamLogOff(); jamLogOff = null; }
    if (jamOn) jamLogOff = jamSubscribe('note', jamLogNote);
    jamForget();
    // The bar playing can move too, from its next beat.
    if (jamOn && isRunning && bar && bar.time === currentBarTime && !barReplays && !outroStarted) {
      jamKeepBar(currentBarTime, bar.duration, currentBarNumber);
    }
    // A chord already under the hands when Jam comes on is heard.
    if (jamOn && heldKeys.size) jamMoveDirty = true;
    // Off, a chord of the player's still sounding ends at the next barline.
    if (!jamOn && jamChord !== null) {
      jamChord = null;
      jamName = null;
      emit('jam', { following: false, degree: null, name: null, listen: 'chords', bar: currentBarNumber, time: ctx ? ctx.currentTime : 0 });
    }
    return getJam();
  }

  /**
   * { on, following, degree, name, lift }: what the band is doing with the
   * player. `name` is the chord it is on ("Dm7", "Db7"), null while it plays
   * its own loop.
   */
  function getJam() {
    return { on: jamOn, following: jamChord !== null, degree: jamChord, name: jamName, lift: jamLift };
  }

  /** The pitched notes the piece sends while Jam is on, for jamLate. */
  function jamLogNote(e) {
    if (!jamOn || !e || e.live || !Number.isFinite(e.midi)) return;
    // The note's place on the ledger, found as playNote left it just before
    // it said so: a mono track's newest note is its monoNotes record (whose
    // ledger entry the NEXT note takes off the books), anything else the
    // newest entry of its track at its time.
    const mono = monoNotes.get(e.track);
    let entry = null;
    if (mono && mono.note && mono.note.when === e.time) entry = mono.entry;
    else for (const x of liveNotes) if (x.track === e.track && !x.fromHands && x.when === e.time) entry = x;
    jamLog.push({
      track: e.track, midi: e.midi, at: e.time, dur: e.duration, vel: e.velocity, pan: Number(e.pan) || 0,
      pinned: e.pinned === true, source: e.source, entry, handle: entry ? entry.handle : null,
    });
    if (jamLog.length > JAM.MAX_LOG) {
      const now = ctx ? ctx.currentTime : 0;
      for (let i = jamLog.length - 1; i >= 0; i--) if (jamLog[i].at + jamLog[i].dur < now - 1) jamLog.splice(i, 1);
      if (jamLog.length > JAM.MAX_LOG) jamLog.splice(0, jamLog.length - JAM.MAX_LOG);
    }
  }

  // setJam's argument is called `on`; the engine's subscribe, by another name.
  const jamSubscribe = (type, callback) => on(type, callback);
  const jamRecEnd = (r) => r.time + r.bar.duration;
  /** The degree rec `r`'s pad plays, and its bass (which may have moved on). */
  const jamPadDegree = (r) => (r === jamRecs[jamRecs.length - 1] ? chordDegree : (r.degree ?? chordDegree));
  const jamBassDegree = (r) => r.bassDegree ?? jamPadDegree(r);
  // The same two, for a chord written outside the key: which one it is, or
  // null once the bar is on a chord of the player's (always the scale's own).
  const jamPadWritten = (r) => (r === jamRecs[jamRecs.length - 1] || r.degree === null ? chordWritten : r.written);
  const jamBassWritten = (r) => (r.bassDegree === null ? jamPadWritten(r) : r.bassWritten);
  /** The bass of `r` stays on the chord it is on while the pad moves. */
  const jamKeepBass = (r) => {
    if (r.bassDegree !== null) return;
    r.bassWritten = jamBassWritten(r);
    r.bassDegree = jamBassDegree(r);
  };
  const jamGrace = (r) => r.spb * JAM.LATE_GRACE_BEATS;

  /**
   * Take `track`'s notes out of [from, to): one still sounding at `from` is
   * RELEASED there over `fade` (never cut), one queued to start in the span
   * is silenced before it begins (it never sounded, so nothing stops). The
   * notes they were, from the log, come back: { sounding, queued }. A pinned
   * note stays; so does a sounding one `rings` accepts, unless a queued note
   * was slurred into from it.
   */
  function jamClear(track, from, to, fade, { queuedOnly = false, rings = null } = {}) {
    const now = ctx.currentTime;
    const cancel = (handle, ...args) => {
      try { handle && handle.cancel && handle.cancel(...args); } catch { /* one note */ }
    };
    const sounding = [];
    const queued = [];
    const known = new Set();
    // queuedOnly: a queued note sharing a rig with one still sounding (a mono
    // voice's slur) is left alone — taking it back would end the sounding one.
    const ringing = new Set(jamLog.filter((n) => n.track === track && n.entry
      && n.at < from - JAM.NUDGE_SLACK && n.at + n.dur > from + 1e-6).map((n) => n.entry));
    const coming = new Set(jamLog.filter((n) => n.track === track && n.entry && !n.pinned
      && n.at >= from - JAM.NUDGE_SLACK && n.at < to - 1e-6).map((n) => n.entry));
    for (let i = jamLog.length - 1; i >= 0; i--) {
      const n = jamLog[i];
      if (n.track !== track) continue;
      if (n.entry) known.add(n.entry);
      if (n.pinned && !coming.has(n.entry)) continue;
      if (queuedOnly && n.entry && ringing.has(n.entry) && n.at >= from - JAM.NUDGE_SLACK) continue;
      if (n.at >= from - JAM.NUDGE_SLACK && n.at < to - 1e-6) {
        queued.unshift(n);
        jamLog.splice(i, 1);
      } else if (!queuedOnly && n.at < from && n.at + n.dur > from + 1e-6) {
        if (rings && !coming.has(n.entry) && rings(n)) continue;
        sounding.unshift({ ...n });
        n.dur = from - n.at;
      }
    }
    for (const n of sounding) {
      cancel(n.handle, from, fade);
      if (n.entry && n.entry.until > from) {
        n.entry.until = from;
        n.entry.end = from + CANCEL_TAIL;
      }
    }
    for (const n of queued) {
      // Never begun, so silenced before it starts — unless a mono voice slurred
      // into it from a note already sounding (one rig, shared): then it is
      // released at its own onset instead.
      const shared = n.entry && sounding.some((m) => m.entry === n.entry);
      if (shared) cancel(n.handle, n.at, fade);
      else {
        cancel(n.handle, now);
        if (n.entry) liveNotes.delete(n.entry);
      }
    }
    // A note the log never saw (struck before Jam came on): the same law.
    for (const entry of [...liveNotes]) {
      if (entry.fromHands || entry.track !== track || known.has(entry)) continue;
      if (entry.when >= from - JAM.NUDGE_SLACK && entry.when < to - 1e-6) {
        cancel(entry.handle, now);
        liveNotes.delete(entry);
      } else if (!queuedOnly && !rings && entry.when < from && entry.until > from + 1e-6) {
        cancel(entry.handle, from, fade);
        entry.until = from;
        entry.end = from + CANCEL_TAIL;
      }
    }
    // A mono record that has not begun by `from` (the next bar's note, booked
    // early in a hidden tab) is no note to slur from: a note played at `from`
    // would glide onto a rig that starts later, silent until then.
    const mono = monoNotes.get(track);
    if (mono && (!liveNotes.has(mono.entry) || mono.entry.until <= from + 1e-6
      || mono.entry.when > from + 1e-6)) monoNotes.delete(track);
    return { sounding, queued };
  }

  /** Play `fn` inside rec `r`'s bar, as its own barline scheduled it. */
  function jamInBar(r, fn) {
    const saved = [bar, currentBarTime];
    bar = r.bar;
    currentBarTime = r.time;
    try { fn(); } finally { [bar, currentBarTime] = saved; }
  }

  /** The chord Jam has the band on, as setHarmonyTo takes it; null on its own loop. */
  function jamTarget() {
    if (jamChord === null) return null;
    if (jamWritten) {
      const { degree, root, quality, extension } = jamWritten;
      return { degree, written: { degree, root, quality }, extension, key: `${root}|${quality}|${extension}` };
    }
    const n = modeScale().length;
    return { degree: ((jamChord % n) + n) % n, written: null };
  }

  /** The chord sounding becomes `target`; its inversion stays the loop's. */
  function setHarmonyTo({ degree, written, extension }) {
    chordDegree = degree;
    chordWritten = written;
    if (written) chordExtension = extension;
    jamPlaced = Boolean(written);
  }

  /** The fifth the bass plays over `chord` in `scale`, in semitones above its root. */
  function bassFifth({ degree, written }, steps) {
    if (written) return CHORD_QUALITIES[written.quality].tones[4];
    const n = steps.length;
    const root = steps[((degree % n) + n) % n];
    if (steps.some((step) => (step - root - 7) % 12 === 0)) return 7;
    const own = (steps[(((degree + 4) % n) + n) % n] - root + 12) % 12;
    return own === 6 || own === 8 ? own : 0;
  }

  /**
   * The bass of rec `r` moves to `target` from `from`: the note sounding
   * there releases and the line goes on from it on the new chord's root:
   * every note the groove still had to play, at the same times, lengths and
   * levels, moved by the interval between the two roots (the fifth to the new
   * chord's own fifth), inside the bass's range. `chordOf(time)` is the chord
   * the line was on there. A pinned step keeps the pitch it states.
   */
  function jamMoveBass(r, from, target, chordOf, queuedOnly = false) {
    const steps = r.bar.scale;
    const rootOf = ({ degree, written }) => (written ? written.root : steps[((degree % steps.length) + steps.length) % steps.length]);
    const root = rootOf(target);
    const fifth = bassFifth(target, steps);
    const { sounding, queued } = jamClear('bass', from, jamRecEnd(r), JAM.BASS_RELEASE, { queuedOnly });
    const fit = (midi, time) => {
      const old = chordOf(time);
      const above = (((midi - r.bar.rootPc - rootOf(old)) % 12) + 12) % 12;
      let shift = (((root - rootOf(old)) % 12) + 12) % 12;
      if (shift > 6) shift -= 12;
      const was = bassFifth(old, steps);
      return foldIntoRange(midi + shift + (above !== 0 && above === was ? fifth - was : 0), BASS_RANGE.low, BASS_RANGE.high);
    };
    // The rest of the bar being scheduled is still waiting for its pulses
    // (bassQueue), so it moves where it waits. A note due before `from` keeps
    // the chord it was planned on, as one already sent would.
    const waiting = r.time !== currentBarTime || r.bar !== bar ? [] : bassQueue.map((entry) => ({
      entry,
      due: nextPulseTime + (bar.starts[entry.pulse] + entry.offset - bar.starts[pulseIndex]) * bar.secPerBeat + entry.nudge,
    })).filter(({ entry, due }) => !(due < from - JAM.NUDGE_SLACK || entry.note.pinned));
    const walked = rewalk(r, from, target, [
      ...queued.map((note) => ({ note, at: note.at })),
      ...waiting.map(({ entry, due }) => ({ note: entry.note, at: due })),
    ]);
    const moved = (note, time) => (walked.has(note) ? { midi: walked.get(note), source: note.source }
      : { midi: fit(note.midi, time), source: 'jam' });
    jamInBar(r, () => {
      for (const n of sounding) {
        if (queuedOnly) break;
        const left = n.at + n.dur - from;
        if (left >= JAM.BASS_RELEASE) {
          playNote('bass', { midi: fit(n.midi, n.at), when: from, duration: left, velocity: n.vel, source: 'jam' });
        }
      }
      for (const n of queued) {
        playNote('bass', { ...(n.pinned ? { midi: n.midi, source: 'jam' } : moved(n, n.at)), when: n.at, duration: n.dur, velocity: n.vel });
      }
    });
    for (const { entry, due } of waiting) entry.note = { ...entry.note, ...moved(entry.note, due) };
    r.bassDegree = target.degree;
    r.bassWritten = target.written;
  }

  const PLAIN_PAD = Object.freeze({
    maxNotes: 3,
    jitters: Object.freeze([1, 1, 1, 1, 1]),
    nudges: Object.freeze([0, 0, 0, 0, 0]),
    pans: Object.freeze([0, 0, 0, 0, 0]),
    swell: 1,
  });

  /**
   * The pad of rec `r` moves to the chord now in force (setHarmonyTo) from
   * `from`: the chord sounding is released over PAD_RELEASE and the new one
   * struck there, as many notes as the old and as loud, ringing as long as
   * the old would have. A pad that was resting joins in: a chord was asked for.
   */
  function jamMovePad(r, from, target) {
    const end = jamRecEnd(r);
    const strikes = jamLog.some((n) => n.track === 'pad' && n.at >= from - JAM.NUDGE_SLACK && n.at < end - 1e-6);
    // Struck by the bar before and ringing through this one: already there.
    if (!strikes && jamLog.some((n) => n.track === 'pad' && target.key && n.chord === target.key && n.at < from && n.at + n.dur > from + 1e-6)) return;
    const { sounding, queued } = jamClear('pad', from, end, PAD_RELEASE);
    const latest = r === jamRecs[jamRecs.length - 1];
    // Chords in beats: the pulse this one starts in is still to be sent, and
    // schedulePulse voices it there.
    if (latest && barChords && from >= nextPulseTime - 1e-6) {
      barPadPlan = barPadPlan ?? PLAIN_PAD;
      return;
    }
    if (latest && barChords) barChords[barChords.length - 1].struck = true;
    const first = queued.length ? queued[0].at : null;
    const struck = sounding.length ? sounding
      : queued.filter((n) => first !== null && n.at < first + JAM.NUDGE_SLACK * 2);
    if (!struck.length && (!target.written || barStabs)) return;
    const spanEnd = latest && !barChords ? end + Math.max(0, chordBarsLeft) * r.bar.duration : end;
    const until = struck.length && !(latest && barChords)
      ? Math.max(...[...sounding, ...queued].map((n) => n.at + n.dur)) : spanEnd;
    const midis = chordMidis(3, clamp(struck.length || 3, 2, 5));
    const vel = struck.length ? struck.reduce((sum, n) => sum + n.vel, 0) / struck.length
      : 0.68 / Math.sqrt(midis.length);
    const logged = jamLog.length;
    jamInBar(r, () => {
      midis.forEach((midi, i) => {
        const spread = midis.length > 1 ? (i / (midis.length - 1) - 0.5) * 0.5 : 0;
        playNote('pad', { midi, when: from, duration: Math.max(0.2, until - from), velocity: vel, pan: spread, source: 'jam' });
      });
    });
    for (const n of jamLog.slice(Math.min(logged, jamLog.length))) n.chord = target.key;
  }

  /** The pitch `midi`, a step of `from`'s scale, has as the same step of `to`'s. */
  function jamRefit(midi, from, to, r, chordal) {
    const old = scaleOf(from, r.bar.mode, r.bar.scale);
    const next = scaleOf(to, r.bar.mode, r.bar.scale);
    const pcOf = (n) => (((n - r.bar.rootPc) % 12) + 12) % 12;
    const above = (a, b) => (((a - b) % 12) + 12) % 12;
    // The step at or under it: a note leaning a semitone off the scale lands on it.
    const pc = pcOf(midi);
    const at = old.reduce((best, step, i) => (above(pc, step) < above(pc, old[best]) ? i : best), 0);
    let step = (((at - from.degree) % old.length) + old.length) % old.length;
    if (chordal) {
      const stack = to.written ? writtenStack(to.written.quality, to.extension) : triadSteps(to);
      if (!stack.some((s) => s % next.length === step)) {
        step = stack.reduce((best, s) => (Math.abs(s % next.length - step) < Math.abs(best - step) ? s % next.length : best), 0);
      }
    } else if (step === 2) [, step] = triadSteps(to);
    let shift = above(next[(to.degree + step) % next.length], pc);
    if (shift > 6) shift -= 12;
    return midi + shift;
  }

  /**
   * Every other pitched track over rec `r` from `from`. What is still to be
   * scheduled reads the new chord by itself; what is queued already moves to
   * the same step of the new chord's scale; a note sounding rings out, as at
   * any change of chord, unless it is outside that scale: then it is released.
   */
  function jamMoveLines(r, from, target, chordOf, to = jamRecEnd(r)) {
    const steps = scaleOf(target, r.bar.mode, r.bar.scale);
    const fits = new Set(steps.map((step) => (((step + r.bar.rootPc) % 12) + 12) % 12));
    for (const track of new Set(jamLog.map((n) => n.track))) {
      if (track === 'pad' || track === 'bass') continue;
      const { queued } = jamClear(track, from, to, JAM.LINE_RELEASE, {
        rings: (n) => n.pinned || fits.has(((n.midi % 12) + 12) % 12) || n.at + n.dur - from < JAM.BASS_RELEASE,
      });
      jamInBar(r, () => {
        for (const n of queued) {
          const midi = n.pinned ? n.midi : jamRefit(n.midi, chordOf(n.at), target, r, track === 'arp');
          playNote(track, {
            midi: n.pinned ? midi : foldIntoRange(midi, track === 'arp' ? ARP_LOW : 24, track === 'arp' ? ARP_HIGH : 108),
            when: n.at, duration: n.dur, velocity: n.vel, pan: n.pan, source: 'jam',
          });
        }
      });
    }
  }

  /** Whether `chord` already sounds everything `target` asks for, on its root. */
  function jamCovers(chord, target) {
    if (!target.written || chord.written) {
      return chord.degree === target.degree && sameWritten(chord.written, target.written)
        && (!target.written || (chord.extension ?? 0) >= target.extension);
    }
    const steps = scaleOf(chord);
    if (steps[chord.degree % steps.length] !== target.written.root) return false;
    const saved = [chordDegree, chordWritten, chordExtension];
    [chordDegree, chordWritten, chordExtension] = [chord.degree, null, chord.extension ?? 0];
    try {
      const sounds = new Set(chordMidis(3, colour() > 0.5 ? 4 : 3).map((midi) => midi % 12));
      const keyPc = pitchClass(params.root);
      return [...chordPitches({ ...target.written, extension: target.extension })].every((pc) => sounds.has((pc + keyPc) % 12));
    } finally {
      [chordDegree, chordWritten, chordExtension] = saved;
    }
  }

  /** The chords rec `r` was planned on, each from its own beat. */
  function jamChordsOf(r) {
    const latest = r === jamRecs[jamRecs.length - 1];
    const chords = latest ? barChords : r.chords;
    if (chords) return chords.slice();
    return [latest || r.degree === null
      ? { beat: 0, degree: chordDegree, inversion: chordInversion, extension: chordExtension, written: chordWritten }
      : { beat: 0, degree: r.degree, inversion: chordInversion, extension: r.extension, written: r.written }];
  }

  /**
   * The whole band goes to `target` from `from`, a beat of rec `r` (`beat`,
   * from its barline). `chords` is what it was planned on (jamChordsOf).
   */
  function jamMove(r, from, beat, target, chords) {
    const inForce = (at) => chords.reduce((found, chord) => (chord.beat <= at + 1e-9 ? chord : found), chords[0]);
    const chordOf = (time) => inForce((time - r.time) / r.spb + 0.1);
    const bassOf = r.bassDegree === null ? chordOf : () => ({ degree: r.bassDegree, written: r.bassWritten });
    if ([inForce(beat), ...chords.filter((chord) => chord.beat > beat)].every((chord) => jamCovers(chord, target))
      && (r.bassDegree === null || jamCovers(bassOf(), target))) return;
    const latest = r === jamRecs[jamRecs.length - 1];
    setHarmonyTo(target);
    const now = { beat, degree: chordDegree, inversion: chordInversion, extension: chordExtension, written: chordWritten };
    const inBar = beat > 0 || Boolean(latest ? barChords : r.chords);
    const kept = [...chords.filter((chord) => chord.beat < beat - 1e-9), now];
    if (latest) {
      if (barChords) barChords = kept;
    } else {
      r.degree = now.degree;
      r.written = now.written;
      r.extension = now.extension;
      if (r.chords) r.chords = kept;
    }
    if (isActive('bass')) jamMoveBass(r, from, target, bassOf);
    // The bass is with the rest of the band again.
    r.bassDegree = null;
    r.bassWritten = null;
    jamMoveLines(r, from, target, chordOf);
    if (isActive('pad')) jamMovePad(r, from, target);
    if (latest) {
      for (const note of arpPhaseCarry) note.midi = foldIntoRange(jamRefit(note.midi, chords[chords.length - 1], target, r, true), ARP_LOW, ARP_HIGH);
    }
    // Said here, unless the pulse it starts in will say it (chords in beats).
    if (!(latest && barChords && from >= nextPulseTime - 1e-6)) emitChord(r.number, from, inBar ? beat : undefined);
  }

  // -- the chord in the player's hands

  const pcSet = (midis) => new Set(midis.map((midi) => ((midi % 12) + 12) % 12));

  /**
   * What the hands have down, and the chord struck last (its notes within
   * JAM.CHORD_SPREAD of its final one), let go or not.
   */
  function jamGesture() {
    const down = [...heldKeys.values()].filter((held) => !liveKit(held.track))
      .map((held) => ({ midi: held.midi, at: held.jam ? held.jam.at : -Infinity }));
    const struck = [];
    for (let i = jamNotes.length - 1; i >= 0; i--) {
      const n = jamNotes[i];
      if (n.midi === null) continue;
      if (struck.length && struck[0].at - n.at > JAM.CHORD_SPREAD) break;
      struck.unshift(n);
    }
    const all = [...down, ...struck];
    if (!all.length) return null;
    const at = Math.max(...all.map((n) => n.at));
    const recent = all.filter((n) => n.at >= at - 1).map((n) => n.at);
    const before = all.filter((n) => n.at < at - 1e-9).map((n) => n.at);
    return {
      at,
      notes: all.map((n) => n.midi),
      struck: struck.map((n) => n.midi),
      down: pcSet(down.map((n) => n.midi)),
      pcs: pcSet(all.map((n) => n.midi)).size,
      struckPcs: pcSet(struck.map((n) => n.midi)).size,
      block: !(at - Math.min(at, ...recent) > JAM.BLOCK),
      // How long before the last note the others came.
      since: before.length ? at - Math.max(...before) : 0,
    };
  }

  /**
   * Whether these notes are a chord being played, however Jam listens. On
   * Auto, two notes have to be struck together (a line played legato overlaps
   * its own), and while it is hearing a line, three.
   */
  function jamIsChord(g) {
    if (!g || jamListen === 'melody') return false;
    if (jamListen === 'chords') return g.pcs >= 2;
    return jamHeardAs === 'melody' ? g.struckPcs >= 3 : g.struckPcs >= 2 || g.pcs >= 3;
  }

  const jamKey = () => ({
    root: bar.rootPc,
    mode: bar.scale,
    current: jamWritten ? { root: jamWritten.pc, quality: jamWritten.quality, extension: jamWritten.extension } : null,
  });

  /** The chord in gesture `g`, or null. */
  function jamRead(g) {
    const key = jamKey();
    const read = recogniseChord(g.notes, key)
      ?? (g.struckPcs >= 2 && g.struck.length < g.notes.length ? recogniseChord(g.struck, key) : null);
    if (!read || !key.current || g.struckPcs !== 1 || g.since < JAM.NEW_NOTE || read.root !== key.current.root) return read;
    // One finger over the whole chord still held: a tune over it, unless it
    // is the seventh the chord did not have.
    const seventh = (chord) => (chord.extension < 0 ? false : 6 in CHORD_QUALITIES[chord.quality].tones);
    const { tones } = CHORD_QUALITIES[key.current.quality];
    const under = [0, tones[2] ?? tones[3], tones[4]].map((semis) => (key.current.root + semis) % 12);
    if (!under.every((pc) => g.down.has(pc))) return read;
    return seventh(read) && !seventh(key.current) ? read : { ...key.current, name: jamWritten.name };
  }

  /** Read gesture `g` now, and say at once what it is ('jamHeard'). */
  function jamHear(g) {
    jamMoveDirty = false;
    const read = jamRead(g);
    const say = (name) => emit('jamHeard', {
      name,
      words: name === null ? null : chordWords(name),
      // The bars are a repeat's, or the piece is ending: the band stays put.
      stays: finishRequest !== null || outroStarted || barReplays,
      time: ctx.currentTime,
    });
    if (!read) {
      say(null);
      return;
    }
    jamAsk = { ...read, pc: read.root };
    if (Number.isFinite(g.at)) jamReadAt = g.at;
    if (jamListen === 'auto') {
      jamHeardAs = 'chords';
      jamHeardFlip = 0;
    }
    if (!jamWritten || jamWritten.name !== read.name) say(read.name);
  }

  /** The chord heard is the one followed from here. */
  function jamTake() {
    const { pc, quality, extension, name } = jamAsk;
    const root = (pc - bar.rootPc + 12) % 12;
    jamWritten = { degree: usualDegree(root), root, quality, extension, pc, name };
    jamChord = jamWritten.degree;
    jamName = name;
    jamNamePending = null;
    jamNameRun = 0;
    jamAsk = null;
  }

  /** What Jam's decision is made of, to run one again from where it started. */
  const jamState = () => [jamChord, jamWritten, jamName, jamHeardAs, jamHeardFlip, jamNamePending, jamNameRun];
  const setJamState = (state) => {
    [jamChord, jamWritten, jamName, jamHeardAs, jamHeardFlip, jamNamePending, jamNameRun] = state;
  };

  /**
   * Jam listens — run by tick() before it schedules. Everything it changes
   * lands on the first beat the band can still change safely (at least
   * JAM.LATE_MARGIN ahead), decided as late as possible (once that beat is
   * JAM.DECIDE_AHEAD away):
   *
   *  - A chord: named as soon as it is all there (jamHear), and the whole
   *    band moves to it on that beat, whichever beat of the bar it is.
   *  - A single line, or a lone note: notes a barline did not hear (struck
   *    after it decided and before it sounded, or up to JAM.LATE_GRACE_BEATS
   *    after) re-run that barline's decision from the state it started from,
   *    and the pad and bass move to the chord it names: on the barline itself
   *    while it is still far enough ahead, else on the next beat. A barline
   *    decides when its bar is SCHEDULED, up to LOOKAHEAD ahead (2.5 s in a
   *    hidden tab). Not under chords in beats (harmony.beats).
   *
   * Nothing changes with Jam off, in a repeat's replay or in the closing bar.
   */
  function jamLate(now) {
    if (!jamOn || !bar) return;
    let playing = null;
    if (jamMoveDirty) {
      playing = jamGesture();
      if (!jamIsChord(playing)) jamMoveDirty = false;
      else {
        const wait = playing.pcs === 2 ? JAM.DYAD_SETTLE : playing.block ? JAM.SETTLE : JAM.ROLL_SETTLE;
        if (!(now - playing.at < wait)) jamHear(playing);
      }
    }
    if (!jamRecs.length || outroStarted || finishRequest) return;
    const latest = jamRecs[jamRecs.length - 1];
    // The bar most recently scheduled must be one Jam decided (not a replay).
    if (latest.time !== currentBarTime || latest.bar !== bar) return;
    const end = jamRecEnd(latest);
    let at = null;
    let beat = 0;
    for (const r of jamRecs) {
      if (jamRecEnd(r) <= now + JAM.LATE_MARGIN) continue;
      for (const start of r.bar.starts) {
        const t = r.time + start * r.spb;
        if (t >= now + JAM.LATE_MARGIN - 1e-9 && t < end - 1e-6) { at = t; beat = start; break; }
      }
      if (at !== null) break;
    }
    if (at === null || at - now > JAM.DECIDE_AHEAD) return;
    const live = jamRecs.filter((r) => jamRecEnd(r) > at + 1e-6);
    // Struck as one just in time: this beat is its last chance to be read.
    if (jamMoveDirty && playing.block && playing.pcs > 2 && at - now < JAM.LATE_MARGIN + 0.03) jamHear(playing);
    if (jamAsk) {
      const before = jamName;
      jamTake();
      jamMovedAt = now;
      const target = jamTarget();
      // Read before any of them moves: the latest bar's is the harmony in force.
      const were = live.map(jamChordsOf);
      live.forEach((r, i) => jamMove(r, Math.max(at, r.time), r.time > at - 1e-6 ? 0 : beat, target, were[i]));
      if (jamName !== before) emitJam('chords', at);
      return;
    }
    // From here, a line or a lone note. A chord is not re-heard at a barline.
    if (barChords || jamIsChord(jamGesture())) return;
    if (jamWritten && jamListen !== 'melody' && !(jamListen === 'auto' && jamHeardAs === 'melody')) return;
    // A barline that decided before notes meant for it arrived: its decision
    // is run again, from where it started, hearing them.
    const missed = live.filter((r) => jamNotes.some((n) => n.midi !== null && n.at > r.decidedAt
      && n.at <= r.time + jamGrace(r) && n.at > r.lateSeen));
    if (!missed.length) return;
    for (const r of live) {
      for (const n of jamNotes) if (n.at <= r.time + jamGrace(r) && n.at > r.lateSeen) r.lateSeen = n.at;
    }
    const announced = { chord: jamChord, name: jamName };
    const post = jamState();
    const moved = jamMovedAt > latest.decidedAt;
    setJamState(moved ? [...post.slice(0, 3), ...latest.pre.slice(3)] : latest.pre);
    const listen = jamDecide(latest.time, latest.barDur, latest.time + jamGrace(latest), at, announced);
    // One late note on its own, on Auto, is not yet a chord: the barline's
    // own law would name the chord built on it, but a single line's first
    // note heard late must not set the band on a chord the line never meant.
    const latePcs = new Set(jamNotes.filter((n) => n.midi !== null && n.at > latest.decidedAt
      && n.at <= latest.time + jamGrace(latest)).map((n) => ((n.midi % 12) + 12) % 12));
    if (jamChord === null || (jamListen === 'auto' && listen === 'chords' && latePcs.size < 2)) {
      setJamState(post);
      return;
    }
    if (announced.say) emit('jam', announced.say);
    const target = jamTarget();
    const { degree: deg } = target;
    for (const r of missed) {
      const from = Math.max(at, r.time);
      const onBass = { degree: jamBassDegree(r), written: jamBassWritten(r) };
      const bassMoves = !jamWritten && (onBass.degree !== deg || onBass.written) && isActive('bass');
      // Heard as a melody (the chair's call, 2026-12-18): a line landing a
      // hair after the barline re-plans only what has not sounded yet. A bar
      // already under way keeps its pad; only its queued bass notes move, and
      // the bass note sounding is left to finish. Otherwise the decision
      // stands until the next barline.
      if (listen === 'melody' && from > r.time + 1e-6) {
        if (bassMoves) jamMoveBass(r, from, target, () => onBass, true);
        continue;
      }
      // A bar already sounding changes chord once at most: a line of notes
      // around the barline must not re-strike the pad beat after beat. Before
      // its barline (nothing of it sounding yet) it may be re-planned freely.
      if (from > r.time + 1e-6) {
        if (r.lateMoved) continue;
        r.lateMoved = true;
      }
      if (bassMoves) jamMoveBass(r, from, target, () => onBass);
      if (!jamWritten && (jamPadDegree(r) !== deg || jamPadWritten(r))) {
        jamKeepBass(r);
        r.degree = deg;
        r.written = null;
        const saved = [chordDegree, chordWritten];
        chordDegree = deg;
        chordWritten = null;
        if (isActive('pad')) jamMovePad(r, from, target);
        if (r !== latest) [chordDegree, chordWritten] = saved;
      }
    }
  }

  /** What the band is doing with the player, told to the page. */
  function emitJam(listen, time) {
    emit('jam', {
      following: jamChord !== null,
      degree: jamChord,
      name: jamName,
      words: jamName === null ? null : chordWords(jamName),
      listen,
      bar: currentBarNumber,
      time,
    });
  }

  /** A record of the bar at `time`, for jamLate to move or decide again. */
  function jamKeepBar(time, barDur, number) {
    jamRecs.push({
      time, bar, barDur, number, spb: bar.secPerBeat,
      decidedAt: ctx ? ctx.currentTime : time,
      lateSeen: -Infinity, lateMoved: false,
      degree: null, written: null, extension: 0, chords: null, bassDegree: null, bassWritten: null,
      pre: jamState(),
    });
    if (jamRecs.length > JAM.MAX_RECS) jamRecs.splice(0, jamRecs.length - JAM.MAX_RECS);
  }

  /**
   * Jam's harmony decision for the barline at `time` (the bar that elapsed
   * before it lasted `barDur`): the chord to follow from the notes held and
   * struck up to `upTo`, named, and announced at `emitAt` when it changed.
   * jamBar runs it at the barline with everything heard so far; jamLate runs
   * it again, from the state the barline started from, when notes the
   * barline could not yet hear arrive before it (or a hair after: the grace).
   */
  function jamDecide(time, barDur, upTo, emitAt, announced = null) {
    // Harmony: the notes held now and those struck inside the window.
    const heard = [];
    const inTime = (j) => !j || j.at <= upTo;
    for (const held of heldKeys.values()) if (!liveKit(held.track) && inTime(held.jam)) heard.push(held.midi);
    const holding = heard.length > 0;
    for (const n of jamNotes) {
      if (n.midi !== null && n.at >= time - barDur * JAM.WINDOW_BARS && n.at <= upTo) heard.push(n.midi);
    }
    const before = jamChord;
    const beforeName = jamName;
    const from = time - barDur * JAM.WINDOW_BARS;
    // A chord heard and not yet landed lands here; one struck as one a moment
    // ago is read now. A chord still arriving waits for the next beat, and so
    // does any chord when this bar is being planned from further off (a hidden
    // tab): jamLate moves this bar along with the ones before it.
    const playing = jamGesture();
    if (!holding && !(jamLastOnset >= time - barDur * JAM.RETURN_BARS)) jamAsk = null;
    const near = !ctx || time - ctx.currentTime <= JAM.DECIDE_AHEAD;
    let arriving = jamAsk !== null && !near;
    if (jamMoveDirty && upTo === Infinity && jamIsChord(playing)) {
      if (near && playing.block && playing.pcs > 2) jamHear(playing);
      else arriving = true;
    }
    const taken = jamAsk !== null && near;
    // How many of the followed chord's notes are held.
    const underHand = () => [...chordPitches({ ...jamWritten, root: jamWritten.pc })].filter((pc) => playing.down.has(pc)).length;
    let line = null;
    if (jamListen !== 'chords' && !taken && !arriving) {
      // The line inside the window, a held note bent long enough heard at
      // the semitone it is bent to.
      const beat = barDur / Math.max(1, bar.beats);
      const bent = Math.abs(jamBendSt) >= 0.5 && time - jamBendSince >= beat * JAM.BEND_HOLD_BEATS
        ? Math.round(jamBendSt) : 0;
      const sounding = new Set(jamNotes.filter((n) => n.at <= upTo));
      for (const held of heldKeys.values()) if (held.jam && inTime(held.jam)) sounding.add(held.jam);
      // A re-hearing (finite upTo): a note struck in the grace just after
      // the barline is heard as struck on it, still sounding there.
      const onBar = (n) => Number.isFinite(upTo) && n.at > time;
      line = [...sounding].filter((n) => n.midi !== null && (n.off == null || onBar(n) ? time : n.off) > from)
        .map((n) => (onBar(n) ? { ...n, at: time, off: null } : n))
        .map((n) => (n.off == null && bent ? { ...n, midi: n.midi + bent } : n));
      if (jamListen === 'auto') {
        // Decided from what sounded, and only changed after JAM.FLIP_BARS
        // bars in a row of the other texture, so it never flaps bar by bar.
        // A re-hearing reads the texture up to what has been heard since
        // (at most the grace): a chord struck 50 ms before the barline has
        // sounded together for longer than the barline could know.
        const texNow = Number.isFinite(upTo) && ctx ? Math.max(time, Math.min(ctx.currentTime, upTo)) : time;
        const texture = lineTexture(line, { from, now: texNow });
        if (texture && jamHeardAs === null) jamHeardAs = texture;
        else if (texture && texture !== jamHeardAs) {
          jamHeardFlip += 1;
          if (jamHeardFlip >= JAM.FLIP_BARS) { jamHeardAs = texture; jamHeardFlip = 0; }
        } else if (texture) jamHeardFlip = 0;
        if (jamHeardAs !== 'melody') line = null;
      }
    }
    const listen = line ? 'melody' : 'chords';
    let linePcs = null;
    if (line && line.length) {
      const current = jamChord !== null ? jamChord : chordDegree;
      let next = null;
      if (hook && hook.degrees.length) {
        next = hook.degrees[hookFresh ? hookIndex : (hookIndex + 1) % hook.degrees.length];
      }
      const sung = harmoniseMelody(line, {
        root: bar.rootPc, mode: bar.scale, from, now: time,
        beatDur: barDur / Math.max(1, bar.beats), current, next,
      });
      if (sung) {
        jamChord = sung.degree;
        jamWritten = null;
        linePcs = sung.pcs;
      }
    } else if (line) {
      if (!(jamLastOnset >= time - barDur * JAM.RETURN_BARS)) {
        jamChord = null;
        jamWritten = null;
      }
    } else if (taken) {
      jamTake();
    } else if (jamWritten && (jamReadAt >= from || arriving || (playing && underHand() > 1))) {
      // The chord being played, held or let go: the band is on it.
    } else if (heard.length) {
      // Single notes, or notes that made no chord when they were struck.
      const made = jamIsChord(playing) && playing.at >= from;
      const on = jamWritten ? chordPitches({ ...jamWritten, root: jamWritten.pc }) : null;
      if (!arriving && !made && !(on && heard.every((midi) => on.has(midi % 12)))) jamLoose(heard);
    } else if (!holding && !(jamLastOnset >= time - barDur * JAM.RETURN_BARS)) {
      jamChord = null;
      jamForget();
    }
    let name = jamWritten ? jamWritten.name : null;
    if (jamChord !== null && !jamWritten) {
      const scaleNow = bar.scale;
      const len = scaleNow.length;
      const step = (k) => scaleNow[(((jamChord + k) % len) + len) % len];
      const rootPc = (bar.rootPc + step(0)) % 12;
      const pcsHeard = linePcs ? new Set(linePcs) : new Set(heard.map((m) => (((m - bar.rootPc) % 12) + 12) % 12));
      const intervals = [0, 2, 4].map((k) => (step(k) - step(0) + 12) % 12);
      if (pcsHeard.has(step(6))) intervals.push((step(6) - step(0) + 12) % 12);
      name = respell(nameChord(rootPc, intervals), rootName(rootPc, bar.rootPc, scaleNow));
    }
    // Same degree, a different quality (Dm one bar, Dm7 the next): the name
    // the page shows changes only when the new one holds two bars running,
    // so a seventh that comes and goes is not re-announced every bar.
    if (!jamWritten && jamChord === before && name !== null && jamName !== null && name !== jamName) {
      jamNameRun = jamNamePending === name ? jamNameRun + 1 : 1;
      jamNamePending = name;
      if (jamNameRun < 2) name = jamName;
    } else {
      jamNamePending = null;
      jamNameRun = 0;
    }
    if (jamChord !== before || (name !== null && name !== beforeName)) {
      jamNamePending = null;
      jamNameRun = 0;
      jamName = name;
      // A re-hearing that lands where the page was already told: said once.
      // A re-hearing says it only once its caller keeps the result.
      if (!(announced && announced.chord === jamChord && announced.name === name)) {
        if (announced) announced.say = { following: jamChord !== null, degree: jamChord, name, listen, bar: currentBarNumber, time: emitAt };
        else emitJam(listen, emitAt);
      }
    }
    jamName = name;
    return listen;
  }

  /**
   * Notes heard one at a time over the last bar, listening for chords: a
   * broken chord is the chord it makes; otherwise the chord of the piece's
   * own scale they fit best, a lone note the chord built on it.
   */
  function jamLoose(heard) {
    const key = { root: bar.rootPc, mode: bar.scale };
    const whole = pcSet(heard).size > 2 ? recogniseChord(heard, key) : null;
    if (whole) {
      jamAsk = { ...whole, pc: whole.root };
      jamTake();
      return;
    }
    // Only notes that name a chord on their own may start a follow; after
    // that, ties go to the chord the band is already playing with you.
    if (followDegree(heard, { ...key, current: null }) === null) return;
    const current = jamWritten ? null : jamChord !== null ? jamChord : chordDegree;
    jamChord = followDegree(heard, { ...key, current });
    jamWritten = null;
  }

  /**
   * A barline the player's chord begins or ends at, with bars of the chord
   * sounding still to run: the pad is released over PAD_RELEASE and struck
   * again for the bars left (`jamTurn`, read where the bar's harmony is), and
   * the loop's own clock is not moved. A melody's chord ends the span instead,
   * except in a loop that says its lengths, which has a place to keep.
   */
  function jamTurnBar(time) {
    const target = jamTarget();
    if (!(chordBarsLeft > 0)) return;
    const now = { degree: chordDegree, written: chordWritten, extension: chordExtension };
    if (target && !target.written) {
      if (target.degree === now.degree && !now.written) return;
      if (hook?.bars) jamTurn = true;
      else chordBarsLeft = 0;
    } else if (target ? !jamCovers(now, target) : jamPlaced) jamTurn = true;
    else return;
    releaseSoundingPad(time);
  }

  /** One barline of Jam: the chord to follow, and the dynamics lift. */
  function jamBar(time) {
    if (!jamOn && jamPlaced) jamTurnBar(time);
    if (!jamOn && jamLift === 0) return;
    // The key has moved under a chord of the player's: it is the same chord.
    if (jamWritten && (bar.rootPc + jamWritten.root) % 12 !== jamWritten.pc) {
      const root = (jamWritten.pc - bar.rootPc + 12) % 12;
      const name = chordName({ ...jamWritten, root: jamWritten.pc }, { root: bar.rootPc, mode: bar.scale });
      jamWritten = { ...jamWritten, root, degree: usualDegree(root), name };
      jamChord = jamWritten.degree;
      jamName = name;
    }
    // Follow my tempo: read once per barline (`time` IS the barline, the grid
    // the follower measures phase against). A confident proposal is queued
    // for the NEXT barline, capped at 3 % of the engine's own bpm; a silent
    // player leaves the follower where it is and nothing moves.
    if (jamOn && jamFollowTempo && jamTempoFollower) {
      const t = jamTempoFollower.update(time);
      jamTempoConfidence = t.confidence;
      const now = params.bpm;
      const target = Math.round(clamp(t.bpm, now / 1.03, now * 1.03) * 1000) / 1000;
      jamTempoPending = Math.abs(target - now) > 1e-6 ? target : null;
      // The beat's PHASE: where the player sits against the band's grid
      // (positive: behind it). With a clear beat, the bar starting here ends
      // up to JAM.PHASE_STEP later (or earlier), so the band leans toward the
      // player a little each bar the way a drummer settles in — a beat
      // stretched by milliseconds, never a jump.
      const phase = Number(t.phaseOffsetSec) || 0;
      jamPhaseNudge = t.confidence >= JAM_TEMPO.MIN_CONFIDENCE && Math.abs(phase) >= JAM.PHASE_DEADBAND
        ? clamp(phase, -JAM.PHASE_STEP, JAM.PHASE_STEP) : 0;
    } else {
      jamPhaseNudge = 0;
    }
    // Follow my key: notes still held at the barline are heard now, with
    // their length so far (and not again); then one read per barline.
    if (jamOn && jamFollowKey && jamKeyFollower) {
      for (const held of heldKeys.values()) jamKeyNote(held.jam, time);
      const k = jamKeyFollower.update();
      if (k.changed) jamKeyPending = { tonicPc: k.tonicPc, mode: k.mode };
    }
    // The window is the bar that has just ELAPSED: on the first barline after
    // a tempo change that is the old tempo's bar, not the new one's.
    let barDur = bar.duration;
    if (jamLastBarDur !== null && jamLastBarDur !== bar.duration
      && time - jamLastBarAt > 0 && time - jamLastBarAt < 2 * Math.max(jamLastBarDur, bar.duration)) {
      barDur = time - jamLastBarAt;
    }
    jamLastBarAt = time;
    jamLastBarDur = bar.duration;
    const keepFrom = time - barDur * Math.max(JAM.WINDOW_BARS, JAM.DYN_BARS);
    while (jamNotes.length && jamNotes[0].at < keepFrom) jamNotes.shift();
    // Dynamics, eased: one step a bar toward the target, never a jump.
    let target = 0;
    if (jamOn && jamDynamics) {
      const dyn = jamNotes.filter((n) => n.at >= keepFrom && n.at <= time);
      const breath = jamBreathLevel(keepFrom, time);
      while (jamBreathSamples.length > 1 && jamBreathSamples[1].at <= keepFrom) jamBreathSamples.shift();
      if (breath !== null) {
        // A wind player: the breath is the loudness, the notes the busyness.
        const perBeat = dyn.length / Math.max(1, bar.beats * JAM.DYN_BARS);
        target = clamp(
          (breath - JAM.BREATH_MID) * JAM.BREATH_GAIN + (dyn.length ? clamp(perBeat - 1, -1, 2) * JAM.DENSITY_GAIN : 0),
          -JAM.MAX_LIFT, JAM.MAX_LIFT,
        );
      } else if (dyn.length) {
        const vel = dyn.reduce((sum, n) => sum + n.vel, 0) / dyn.length;
        const perBeat = dyn.length / Math.max(1, bar.beats * JAM.DYN_BARS);
        target = clamp(
          (vel - JAM.VEL_MID) * JAM.VEL_GAIN + clamp(perBeat - 1, -1, 2) * JAM.DENSITY_GAIN,
          -JAM.MAX_LIFT, JAM.MAX_LIFT,
        );
      }
    }
    jamLift += clamp(target - jamLift, -JAM.LIFT_STEP, JAM.LIFT_STEP);
    if (Math.abs(jamLift) < 1e-9) jamLift = 0;
    if (!jamOn) return;
    // The bar before this one is over as far as the decisions go: what it
    // played is kept for the late re-hearing (jamLate), as is this barline's
    // own state before it decides, so a re-run starts where this one did.
    const recBefore = jamRecs[jamRecs.length - 1];
    if (recBefore) {
      recBefore.degree = chordDegree;
      recBefore.written = chordWritten;
      recBefore.extension = chordExtension;
      recBefore.chords = barChords;
    }
    jamKeepBar(time, barDur, barIndex);
    const was = jamTarget();
    jamDecide(time, barDur, Infinity, time);
    const landing = jamTarget();
    if (landing && landing.written && landing.key !== was?.key) {
      // What still sounds from the bar before and is not in the new scale.
      jamMoveLines(recBefore ?? jamRecs[0], time, landing, () => landing, -Infinity);
    }
    jamTurnBar(time);
  }

  /** Every key up at once — the panic button, and what a toggle-off runs. */
  function allNotesOff() {
    const at = ctx ? ctx.currentTime : 0;
    let released = 0;
    for (const held of [...heldKeys.values()]) {
      releaseKey(held, at);
      released += 1;
    }
    heldKeys.clear();
    keysIdle();
    return released;
  }

  /**
   * A step written EXPLICITLY: every optional field spelled out, including the
   * ones this step does not have.
   *
   * v14 tie, v21 gate and v13 group are sticky by design — the sanitiser keeps
   * whatever the stored step had when an edit does not mention them, so that a
   * caller writing four fields cannot silently drop the fifth. A capture is not
   * an edit of the lane, it REPLACES the lane, and an undo puts back a lane
   * that may never have had a gate at all. Both therefore have to say `null`
   * out loud where the step has nothing.
   */
  const explicitStep = (step) => ({
    on: step.on === true,
    prob: copyRangeValue(step.prob),
    vmin: step.vmin,
    vmax: step.vmax,
    tie: step.tie === true,
    gate: step.gate === undefined ? null : step.gate,
    group: step.group === undefined ? null : step.group,
    // v0.0.109 pitch pins are sticky the same way: without this line a capture
    // REPLACING the lane would inherit the previous take's pinned pitches.
    midi: step.midi === undefined ? null : step.midi,
  });

  /** One sequencer, every step of it explicit — see explicitStep. */
  const explicitSequencer = (sequencer) => ({
    mode: sequencer.mode,
    weights: sequencer.weights.slice(),
    steps: Array.isArray(sequencer.steps)
      ? sequencer.steps.map(explicitStep)
      : Object.fromEntries(Object.keys(sequencer.steps)
        .map((lane) => [lane, sequencer.steps[lane].map(explicitStep)])),
    // A SENT sequencer must say `hand` itself (sanitiseSequencer), so a
    // capture re-sending the list keeps a person's mark where it was.
    ...(sequencer.hand === true ? { hand: true } : {}),
  });

  /** The swing a track's grid of `stepBeats` sounds with: none on a triplet one. */
  const gridSwing = (track, stepBeats) => (isTripletStep(stepBeats) || !params.tracks[track] ? 0
    : isRunning && bar && Number.isFinite(bar.swings[track]) ? bar.swings[track] : trackSwing(track));

  /**
   * The grid a capture quantises onto: this metre's slots, at this tempo, keyed
   * to a real downbeat while the piece plays and to the arming moment while it
   * does not. currentBarTime is the bar being SCHEDULED — ahead of what is
   * sounding — but bars are a cycle and the quantiser wraps, so a downbeat one
   * or two bars in the future is the same origin as the one under the hands.
   */
  function captureGrid(track) {
    const secPerBeat = 60 / clamp(params.bpm * params.speed, 10, 400);
    // AUDIT FIX: the ARP lane is indexed by arp step at the CURRENT rate
    // (ruling 9a), not by sixteenth — quantising an arp take to sixteenths
    // wrote slots the lane never plays and dropped every hit past its
    // (shorter) length. The capture grid is the TRACK's own grid.
    if (track === 'arp') {
      const rate = params.arp && ARP_RATES[params.arp.rate] !== undefined ? params.arp.rate : '1/8';
      const rateBeats = ARP_RATES[rate] ?? 0.5;
      const metre = metreAt(params.timeSignature, currentBarNumber);
      return {
        origin: isRunning && currentBarTime ? currentBarTime : (capture ? capture.armedAt : 0),
        stepSeconds: secPerBeat * rateBeats,
        // The fold is the bar (captureSlot): the arp lane's ceil'd length can
        // run past a short bar, and folding by it walks downbeats off slot 0.
        barSeconds: secPerBeat * beatsPerBar(metre),
        stepCount: arpLaneLength(metre, rate),
        // v0.0.171: the blank lane quantiseCapture writes into is sized off
        // this, laneSlotsFor(stepBeats) — the same law every other track's
        // grid already carries below.
        stepBeats: rateBeats,
        timeSignature: metre,
        swing: gridSwing(track, rateBeats),
      };
    }
    // A take is quantised onto the TRACK's own grid — its resolution as well
    // as the metre (v0.0.131), the same way the arp branch above uses its rate.
    const beats = params.tracks[track] ? trackStepBeats(track) : SEQUENCER_STEP_BEATS;
    const metre = metreAt(params.timeSignature, currentBarNumber);
    return {
      origin: isRunning && currentBarTime ? currentBarTime : (capture ? capture.armedAt : 0),
      stepSeconds: secPerBeat * beats,
      // A floored triplet lane is shorter than its bar; the fold is the bar.
      barSeconds: secPerBeat * beatsPerBar(metre),
      stepCount: stepsPerBarAt(metre, beats),
      stepBeats: beats,
      timeSignature: metre,
      swing: gridSwing(track, beats),
    };
  }

  /**
   * Arm the record button on a track. Only a SEQUENCED track can be armed —
   * a pad and a texture have no step grid for a take to be written into — and
   * arming a second time on top of a live capture is not an error, it just
   * re-points it and drops what was played.
   */
  function armCapture(track) {
    const name = typeof track === 'string' && params.tracks[track] ? track : null;
    if (!name || !sequencedTracks().includes(name)) return false;
    capture = { track: name, notes: [], armedAt: ctx ? ctx.currentTime : 0 };
    return true;
  }

  /**
   * Stop recording and write the take into the track's ACTIVE sequencer, in
   * manual mode — through setParams, exactly as a step the user clicked would
   * go in. The lane it replaced is kept for undoCapture(); a take with nothing
   * in it writes nothing and leaves any previous undo alone.
   */
  function stopCapture() {
    if (!capture) return null;
    const { track, notes } = capture;
    const at = ctx ? ctx.currentTime : 0;
    // A key still down when the button is pressed ends at the button.
    for (const held of [...heldKeys.values()]) {
      if (held.row && held.row.end === null) held.row.end = Math.max(at, held.row.start + 0.02);
    }
    // AUDIT FIX: the grid is read BEFORE `capture` drops — captureGrid's
    // stopped-transport branch anchors on capture.armedAt, which nulling
    // first turned into dead code (every stopped-engine take anchored at 0).
    const grid = captureGrid(track);
    capture = null;
    const config = params.tracks[track];
    // The track can have been removed while the take was running: there is
    // nothing left to write into, and the take goes with it.
    if (!config || !config.sequencers) {
      return { track, captured: notes.length, written: 0, sequencer: 0 };
    }
    const list = Array.isArray(config.sequencers) ? config.sequencers : [config.sequencer];
    const index = clamp(activeSequencer.get(track) ?? 0, 0, list.length - 1);
    const kit = liveKit(track);
    // The RAW take survives the quantiser: beats, not seconds, so a later
    // re-fit lands the same performance on whatever grid is current then.
    if (notes.length) {
      // Real beats, not slot-derived: the arp's slot is its own rate, so
      // dividing its stepSeconds back by the sixteenth would mis-scale.
      const secPerBeat = 60 / clamp(params.bpm * params.speed, 10, 400);
      lastTake = {
        track,
        beats: notes.map((note) => ({
          start: (Number(note.start) - grid.origin) / secPerBeat,
          // note.end == null FIRST: Number(null) is 0, a finite number, and
          // an unclosed row became a release at context time zero — beats
          // before the take began (-20 at a 10 s origin, 2026-11-06 hunt).
          end: note.end != null && Number.isFinite(Number(note.end))
            ? (Number(note.end) - grid.origin) / secPerBeat : null,
          lane: note.lane ?? null,
          velocity: Number.isFinite(Number(note.velocity)) ? Number(note.velocity) : null,
          midi: Number.isFinite(Number(note.midi)) ? Number(note.midi) : null,
        })),
      };
    }
    const { steps, written } = quantiseCapture(notes, {
      ...grid,
      lanes: kit ? kit.map((lane) => lane.id) : null,
    });
    if (!written) return { track, captured: notes.length, written: 0, sequencer: index };
    captureUndo = { track, sequencers: list.map(explicitSequencer) };
    const next = list.map(explicitSequencer);
    // Manual: a take is played back as it was played, not as a suggestion the
    // generator may take or leave.
    next[index] = explicitSequencer({ mode: 'manual', weights: list[index].weights, steps });
    setParams({ tracks: { [track]: { sequencers: next } } });
    return { track, captured: notes.length, written, sequencer: index };
  }

  /**
   * Re-fit the last RAW take onto the CURRENT grid — the metre or the tempo
   * may have changed since it was played; the performance has not. Writes
   * through the same path as stopCapture (manual mode, undo kept).
   */
  function requantiseCapture() {
    if (!lastTake) return null;
    const { track, beats } = lastTake;
    const config = params.tracks[track];
    if (!config || !config.sequencers) return null;
    const list = Array.isArray(config.sequencers) ? config.sequencers : [config.sequencer];
    const index = clamp(activeSequencer.get(track) ?? 0, 0, list.length - 1);
    const grid = captureGrid(track);
    const secPerBeat = 60 / clamp(params.bpm * params.speed, 10, 400);
    const notes = beats.map((row) => ({
      start: grid.origin + row.start * secPerBeat,
      end: row.end === null ? undefined : grid.origin + row.end * secPerBeat,
      lane: row.lane ?? undefined,
      velocity: row.velocity ?? undefined,
      midi: row.midi ?? undefined,
    }));
    const kit = liveKit(track);
    const { steps, written } = quantiseCapture(notes, {
      ...grid,
      lanes: kit ? kit.map((lane) => lane.id) : null,
    });
    if (!written) return { track, written: 0, sequencer: index };
    captureUndo = { track, sequencers: list.map(explicitSequencer) };
    const next = list.map(explicitSequencer);
    next[index] = explicitSequencer({ mode: 'manual', weights: list[index].weights, steps });
    setParams({ tracks: { [track]: { sequencers: next } } });
    return { track, written, sequencer: index };
  }

  /** Put back the lane the last written capture replaced. One click, once. */
  function undoCapture() {
    if (!captureUndo) return false;
    const { track, sequencers } = captureUndo;
    captureUndo = null;
    if (!params.tracks[track]) return false;
    setParams({ tracks: { [track]: { sequencers } } });
    return true;
  }

  /**
   * v0.0.164: the raw take, out and back in — so the PAGE can persist a
   * performance across a reload and Re-fit still means something tomorrow.
   * Deep copies both ways, never a live reference; the setter sanitises hard
   * (a stored blob is attacker-adjacent the day settings sync anywhere).
   */
  const TAKE_MAX_ROWS = 2000;
  function sanitiseTake(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const track = typeof value.track === 'string' && MANIFEST_VOICE_ID.test(value.track)
      ? value.track : null;
    if (!track || !Array.isArray(value.beats)) return null;
    const beats = [];
    for (const row of value.beats.slice(0, TAKE_MAX_ROWS)) {
      if (!row || typeof row !== 'object') continue;
      const start = Number(row.start);
      if (!Number.isFinite(start) || start < -64 || start > 4096) continue;
      const endRaw = Number(row.end);
      const end = Number.isFinite(endRaw) && endRaw >= start && endRaw <= 8192 ? endRaw : null;
      beats.push({
        start,
        end,
        lane: typeof row.lane === 'string' && row.lane.length <= 32 ? row.lane : null,
        velocity: Number.isFinite(Number(row.velocity)) ? clamp(Number(row.velocity), 0, 1) : null,
        midi: Number.isFinite(Number(row.midi)) ? clamp(Math.round(Number(row.midi)), 0, 127) : null,
      });
    }
    return beats.length ? { track, beats } : null;
  }
  function getLastTake() {
    return lastTake ? structuredClone(lastTake) : null;
  }
  function setLastTake(value) {
    lastTake = sanitiseTake(structuredClone(value ?? null));
    return lastTake !== null;
  }

  /** What the record button needs to draw itself. */
  function getCapture() {
    return {
      armed: Boolean(capture),
      track: capture ? capture.track : null,
      notes: capture ? capture.notes.length : 0,
      held: heldKeys.size,
      undoable: Boolean(captureUndo),
      undoTrack: captureUndo ? captureUndo.track : null,
      // The raw-take handle: which track's performance a re-fit would land.
      take: lastTake ? lastTake.track : null,
    };
  }

  // -- harmony: the hook -----------------------------------------------------

  /** A seed's identity, so a changed one can be spotted at a pass boundary. */
  const seedKey = (seed) => (seed
    ? seed.map((slot) => `${slot.degree}.${slot.extension}${slot.quality ? `.${slot.root}.${slot.quality}` : ''}${slot.bars ? `.${slot.bars}` : ''}`).join('|')
    : '');

  /** A voicing's identity, so a changed Now can be spotted at a pass boundary. */
  const voicingKey = (voicing) => (Array.isArray(voicing)
    ? voicing.map((slot) => `${slot.inversion}.${slot.extension}`).join('|')
    : '');

  /** The rule's Now laid onto a variant's slots; slots past its end keep their own. */
  function applyHookVoicing(variant, voicing) {
    const next = cloneHook(variant);
    const n = Math.min(next.degrees.length, voicing.length);
    for (let i = 0; i < n; i++) {
      next.inversions[i] = voicing[i].inversion;
      next.extensions[i] = voicing[i].extension;
    }
    return next;
  }

  /** The hook rule, or null when none is set (the pre-rule law, to the byte). */
  const hookRule = () => params.harmony.hookRule ?? null;

  /**
   * The stored loop where the scale can play it, null while it is parked —
   * so a scale that cannot play it changes the loop exactly as a dropped
   * seed always did (at the end of a pass), and a scale that can brings it
   * back the same way.
   */
  const playingSeed = () => playableHookSeed(params.harmony.seed, params.mode);

  const changesStream = () => (changesRng ??= seededStream(Math.floor(rng() * 4294967296)));

  /**
   * The song form's chords are drawn from their own stream, seeded by one draw
   * of the piece's the first time it is needed (as bassStream is): a piece
   * without a form draws nothing, and a form's rules never move another track.
   */
  function newChanges() {
    return makeChanges(params.harmony.changes, changesStream()).map(writtenSlot);
  }

  /** Whether the form gets new chords when it next comes round. */
  function changesDue() {
    const { fresh } = params.harmony.changes;
    return (changesAsked || fresh === 'pass' || (fresh === 'section' && hookSectionPending)) && !pieceHeld();
  }

  /** The next time through, made once however early it is asked for. */
  function comingChanges() {
    const form = JSON.stringify(params.harmony.changes);
    if (changesComing?.form !== form) changesComing = { form, seed: newChanges() };
    return changesComing.seed;
  }

  /** The first chord of the next time through, for a line that leads into it; null when unknown. */
  function firstOfNextPass() {
    const stored = playingSeed();
    if (seedKey(stored) !== hookSeedKey) return params.harmony.changes && seedIsWritten(stored) ? { degree: stored[0].degree, written: stored[0] } : null;
    if (params.harmony.changes && changesDue()) {
      const [first] = comingChanges();
      return { degree: first.degree, written: first };
    }
    return { degree: hook.degrees[0], written: hook.written ? hook.written[0] : null };
  }

  /** The form has come round and is due new chords: the next time through is these. */
  function remakeHook() {
    hook = buildHook({ seed: comingChanges(), scaleLength: writtenBase(params.mode).length });
    if (params.harmony.voicing) hook = applyHookVoicing(hook, params.harmony.voicing);
    changesAsked = false;
    changesComing = null;
    hookStable = 0;
  }

  /** Establish the loop and arm the first recall cycle. */
  function establishHook() {
    let seed = playingSeed();
    if (params.harmony.changes) changesStream(); // now, whoever asks for chords first
    if (params.harmony.changes && !seedIsWritten(seed)) seed = newChanges();
    changesAsked = false;
    changesComing = null;
    const written = seedIsWritten(seed);
    const walked = written ? writtenBase(params.mode) : SCALES[params.mode];
    hook = buildHook({
      scaleLength: walked.length,
      complexity: params.complexity,
      repetition: params.repetition,
      seed,
      rng,
      scale: walked,
    });
    hookSeedKey = seedKey(playingSeed());
    // The Now is part of establishment: no draw, so a piece that sets one
    // consumes the same randomness as a piece that does not.
    if (params.harmony.voicing) hook = applyHookVoicing(hook, params.harmony.voicing);
    hookVoicingKey = voicingKey(params.harmony.voicing);
    hookBase = cloneHook(hook);
    hookTurn = 0;
    hookIndex = 0;
    hookFresh = true;
    hookPass = 0;
    hookStable = 0;
    hookBank.clear();
    heldChordSpans.clear();
    hookSectionPending = false;
    hookRecallAt = nextRecallPass();
    // A rule that moves once per piece gets its one chance here, before the
    // first chord has sounded.
    const rule = hookRule();
    if (rule && rule.when === 'piece' && !params.harmony.changes && rollHookChance(rule)) moveHook(0.5);
  }

  /** Whether a rule's Chance fires: 0 never draws (held), null follows Repetition. */
  function rollHookChance(rule) {
    const chance = rule.chance === null ? hookMutationChance() : rule.chance;
    return chance > 0 && rng() < chance;
  }

  /**
   * One move of the loop under a rule: a draw from the Pool when it has
   * entries (by weight, or the next in turn), else the engine's own move — a
   * recall from the bank when one is due, otherwise one mutation.
   */
  function moveHook(intensity) {
    const rule = hookRule();
    const pool = rule ? rule.pool : [];
    if (pool.length) {
      let entry;
      if (rule.order === 'turn') {
        entry = pool[hookTurn % pool.length];
        hookTurn += 1;
      } else {
        const total = pool.reduce((sum, e) => sum + e.weight, 0);
        let r = rng() * total;
        entry = pool[pool.length - 1];
        for (const e of pool) {
          r -= e.weight;
          if (r <= 0) { entry = e; break; }
        }
      }
      hook = applyHookVoicing(hook, entry.voicing);
      hookStable = 0;
      return;
    }
    if (hookPass >= hookRecallAt && recallHook(intensity)) {
      hookRecallAt = nextRecallPass();
      return;
    }
    hook = mutateHook(hook, {
      scaleLength: modeScale().length,
      complexity: params.complexity,
      rng,
      scale: modeScale(),
      loop: hookBase,
    });
    hookStable = 0;
  }

  /**
   * When the ear-worm comes back. High repetition makes the cycle exactly its
   * shortest, so a tight loop returns to its banked shapes predictably; low
   * repetition lets the cycle run out to eight passes.
   */
  function nextRecallPass() {
    const reach = 1 + Math.round(HOOK_RECALL_SPAN * (1 - params.repetition));
    return hookPass + HOOK_RECALL_MIN + (Math.floor(rng() * reach) % reach);
  }

  /** How often a completed pass ends in a mutation: rare when repetition is high. */
  function hookMutationChance() {
    return clamp(0.12 + (1 - params.repetition) * 0.63, 0, 0.85);
  }

  /**
   * A periodic snapshot, ranked by a deliberately crude salience: a variant
   * that has survived a few passes untouched is a shape the ear has had time to
   * learn, and one playing under a hot section is a shape the piece peaked on.
   * Either also earns a slot off-cycle. The snapshot is what keeps the bank
   * stocked — waiting for salience alone starves it at low repetition, where
   * mutation rarely lets a variant sit still for long.
   */
  function bankHook(intensity) {
    const hot = intensity >= HOOK_HOT_INTENSITY;
    const due = hookPass % HOOK_SNAPSHOT_EVERY === 0;
    if (!due && hookStable < HOOK_STABLE_TO_BANK && !hot) return;
    hookBank.store(hookKey(hook), hook, hookStable + (hot ? 2 : 0));
  }

  /**
   * Bring a banked variant back. Salience is the base weight; section intensity
   * tilts the draw towards the busier, more extended variants as the piece
   * lifts, and back towards the plain ones as it settles. A recall of what is
   * already playing is not a return, so the current variant is never a
   * candidate: an empty field means no recall this pass.
   */
  function recallHook(intensity) {
    const chosen = hookBank.recall(hookKey(hook), (entry) => (
      0.5 + entry.salience * 0.25 + (intensity - 0.5) * 2 * hookEnergy(entry.variant)
    ), rng);
    if (!chosen) return false;
    hook = cloneHook(chosen.variant);
    hookStable = 0;
    // Joint recall (v12): a motif banked against this exact hook variant comes
    // back with it, so the tune and the chords that carried it return together
    // rather than as two unrelated returns. The melody adopts it at its next
    // phrase boundary — mid-phrase would break the cell it is in the middle of.
    const paired = motifBank.find((entry) => entry.hookKey === chosen.key);
    if (paired) motifPending = cloneMotif(paired.variant);
    return true;
  }

  /**
   * End of a loop pass: bank what deserves it, then decide what the next pass
   * plays — a section's pick, a recall, one mutation, or the same thing again.
   * At most one of those happens, so the loop never changes twice at once.
   */
  function completeHookPass(intensity) {
    // v26: a new harmony.seed is new material, and it lands on a pass boundary
    // — never mid-loop, where half of one progression would play into half of
    // another. The bank goes with it: the ear-worms banked off the old seed
    // belong to the progression that has just been replaced.
    if (seedKey(playingSeed()) !== hookSeedKey) {
      establishHook();
      hookFresh = false; // slot 0 of the new loop is being published right now
      return;
    }
    // A changed Now is adopted here, at the boundary, and is this pass's one
    // change. A Now cleared leaves the loop where it is, free to move again.
    const nextVoicingKey = voicingKey(params.harmony.voicing);
    if (nextVoicingKey !== hookVoicingKey) {
      hookVoicingKey = nextVoicingKey;
      if (params.harmony.voicing) {
        hook = applyHookVoicing(hook, params.harmony.voicing);
        hookStable = 0;
        if (!params.harmony.changes) return;
      }
    }
    hookPass += 1;
    // A song form varies by its own rules, so none of the moves below apply. A
    // section that has changed since is acted on here: a form is never cut.
    if (params.harmony.changes) {
      const due = changesDue();
      hookSectionPending = false;
      if (due) remakeHook();
      else hookStable += 1;
      return;
    }
    bankHook(intensity);
    // v0.0.316: a piece-wide hold (pieceHeld) writes nothing new into the
    // loop — no section pick, recall, mutation or rule move, and no draw. A
    // new seed or Now (above) is the player's change and still lands.
    if (pieceHeld()) {
      hookSectionPending = false;
      hookStable += 1;
      return;
    }
    const rule = hookRule();
    if (rule) {
      const due = rule.when === 'pass' || (rule.when === 'section' && hookSectionPending);
      hookSectionPending = false;
      if (due && rollHookChance(rule)) {
        moveHook(intensity);
        return;
      }
      hookStable += 1;
      return;
    }
    if (hookSectionPending && recallHook(intensity)) {
      hookSectionPending = false;
      hookRecallAt = nextRecallPass();
      return;
    }
    hookSectionPending = false;
    if (hookPass >= hookRecallAt && recallHook(intensity)) {
      hookRecallAt = nextRecallPass();
      return;
    }
    if (rng() < hookMutationChance()) {
      hook = mutateHook(hook, {
        scaleLength: modeScale().length,
        complexity: params.complexity,
        rng,
        scale: modeScale(),
        loop: hookBase,
      });
      hookStable = 0;
      return;
    }
    hookStable += 1;
  }

  /**
   * How many bars the chord starting now holds (v21). 'auto' is the original
   * draw — two bars the more often the more repetition was asked for — and a
   * fixed harmony.rhythm is taken at its word, which is what makes the hook's
   * pass length its chord count times this.
   */
  function chordSpanBars() {
    const rhythm = params.harmony.rhythm;
    // v0.0.77: one chord for a whole structure block. The length comes from
    // the section that is STARTING, so a six-bar verse and an eight-bar chorus
    // each hold one chord for their own length — and a chord that begins
    // mid-section runs only to that section's end, which is what makes the
    // next one land on the boundary rather than one bar past it.
    if (rhythm === 'section') return Math.max(1, sectionBarsLeft());
    if (rhythm !== 'auto') return rhythm;
    // v0.0.316: under a piece-wide hold each slot of the loop keeps the
    // length it was first given, so the loop repeats bar for bar instead of
    // re-drawing one or two bars a chord every time round.
    if (pieceHeld()) {
      if (heldChordSpans.has(hookIndex)) return heldChordSpans.get(hookIndex);
      const span = rng() < 0.5 + params.repetition * 0.2 ? 2 : 1;
      heldChordSpans.set(hookIndex, span);
      return span;
    }
    heldChordSpans.clear();
    return rng() < 0.5 + params.repetition * 0.2 ? 2 : 1;
  }

  /**
   * How many bars of the current structure block remain, counting this one.
   * Falls back to a single bar for the shapeless presets (drone, waves), which
   * have no blocks to end — there, 'section' is simply 'every bar', and that
   * is more honest than pretending a boundary exists.
   */
  function sectionBarsLeft() {
    // v0.0.202: the RESOLVED preset — 'auto' playing abab has abab's blocks.
    const preset = resolveStructure(params.structure, params.complexity, params.customStructure);
    const blocks = preset === 'custom' ? params.customStructure : PRESET_BLOCKS[preset];
    if (!Array.isArray(blocks) || !blocks.length) return 1;
    const total = blocks.reduce((sum, block) => sum + block.bars, 0);
    if (!(total > 0)) return 1;
    let pos = ((structureBar % total) + total) % total;
    for (const block of blocks) {
      if (pos < block.bars) return block.bars - pos;
      pos -= block.bars;
    }
    return 1;
  }

  /**
   * Advance to the next chord of the hook and publish it as the harmonic frame
   * every track reads. A held track re-derives its frozen plan against whatever
   * this supplies, which is how hold keeps following the harmony (ruling 5).
   */
  function advanceHarmony(intensity) {
    if (!hook) establishHook();
    if (hookFresh) {
      hookFresh = false;
    } else {
      hookIndex += 1;
      if (hookIndex >= hook.degrees.length) {
        hookIndex = 0;
        completeHookPass(intensity);
      }
    }
    chordFromHook();
    // Jam: the player's chord instead. The hook keeps its own clock underneath
    // (it advanced above, drawing exactly what it would have), so going back
    // carries the progression on from where it is now.
    const target = jamTarget();
    if (target) setHarmonyTo(target);
  }

  /** Where a chord that begins half way through the bar begins: the beat nearest the middle. */
  function halfBarBeat() {
    const half = bar.beats / 2;
    return bar.starts.slice(1).reduce((best, start) => (
      best === null || Math.abs(start - half) <= Math.abs(best - half) ? start : best), null) ?? half;
  }

  /**
   * The bar's harmony in a loop that says its lengths (`hook.bars`), the chord
   * now in force being the bar's first: one chord for its whole bars, or the
   * chords that share this bar. What is left of the last one is `chordRest`.
   */
  function lengthsFrame(intensity) {
    const now = () => ({
      degree: chordDegree, inversion: chordInversion, extension: chordExtension, written: chordWritten,
    });
    // A slot that says no length takes the piece's, as in any other loop.
    const length = () => hook.bars?.[hookIndex] ?? chordSpanBars();
    const carries = chordRest > 0; // this bar goes on with a chord already begun
    const left = chordRest || length();
    chordRest = 0;
    if (left >= 1) {
      const span = Math.floor(left);
      chordRest = left - span;
      return { fresh: true, carries, ...now(), span };
    }
    const first = now();
    advanceHarmony(intensity);
    chordRest = Math.max(0, length() - (1 - left));
    const chords = [{ beat: 0, ...first }, { beat: halfBarBeat(), ...now() }];
    // The player's chord is one chord, not the same one struck twice.
    if (jamTarget()) chords.length = 1;
    return { fresh: true, carries, ...first, span: 1, chords };
  }

  /** The chord of the hook's slot becomes the chord sounding. */
  function chordFromHook() {
    const n = modeScale().length;
    // The slot degree is taken modulo the CURRENT scale: a mode change mid-piece
    // shortens the scale under a loop that was written in a longer one.
    chordDegree = ((hook.degrees[hookIndex] % n) + n) % n;
    chordInversion = hook.inversions[hookIndex];
    chordExtension = hook.extensions[hookIndex];
    chordWritten = hook.written ? hook.written[hookIndex] : null;
    jamPlaced = false;
  }

  // -- the melody's motif ----------------------------------------------------

  /** The melody's motif rule, or null (the pre-rule law, to the byte). */
  function motifRuleFor() {
    const config = params.tracks.melody;
    return config && config.motifRule ? config.motifRule : null;
  }

  /**
   * A named cell fitted to the bar it is about to play in: notes whose onset
   * would fall in the next bar are left out (the same edge buildMotif keeps),
   * and a cell with nothing left is no cell. Lengths are untouched.
   */
  function fitMotif(cell, barBeats) {
    const keep = cell.beats.map((beat, i) => (beat <= barBeats - 0.25 + 1e-9 ? i : -1)).filter((i) => i >= 0);
    if (!keep.length) return null;
    return {
      steps: keep.map((i) => cell.steps[i]),
      beats: keep.map((i) => cell.beats[i]),
      lengths: keep.map((i) => cell.lengths[i]),
      shape: cell.shape,
    };
  }

  /**
   * Write a cell for the section that is starting. The draw is ALWAYS made,
   * named cell or not, so naming the motif costs no draw of its own: a named
   * cell equal to the one the seed would have drawn replays the piece to the
   * byte (which is what lets a recipe rebuild be exact), and a different one
   * moves the rest of the piece only as far as its own note count does.
   * The named cell (Now) is what plays when this is the piece's opening, or
   * whenever the rule holds (Chance 0) — a reset (a metre change, a re-roll)
   * comes back to it rather than to a stranger.
   */
  function establishMotif() {
    const barBeats = beatsPerBar(metreAt(params.timeSignature, currentBarNumber));
    let built = buildMotif({
      beatsPerBar: barBeats,
      complexity: params.complexity,
      // The piece's own steps: a chord of Jam's may be counting in seven.
      scaleLength: modeScale().length,
      rng,
    });
    const { fromBass } = params.tracks.melody;
    if (fromBass > 0 && rng() < fromBass && players) {
      built = players.cellFromFigure({
        figure: bassFigure(bar.starts.length), starts: bar.starts, length: barBeats, steps: players.rungSteps(melodyScale()), own: melodyScale()?.every((note) => Math.abs(note - 4) >= 0.5), random: rng,
      });
    }
    let cell = built;
    const named = params.tracks.melody.motif;
    if (named) {
      const rule = motifRuleFor();
      const opening = !openingMotif;
      const holds = Boolean(rule) && rule.chance === 0;
      // When 'piece': the one moment a piece may open on a fresh cell instead.
      const pieceRedraw = opening && rule && rule.when === 'piece' && rule.chance > 0
        && (rule.chance >= 1 || rng() < rule.chance);
      if ((opening || holds) && !pieceRedraw) cell = fitMotif(named, barBeats) || built;
    }
    if (!openingMotif) openingMotif = cloneMotif(cell);
    motif = cell;
    motifSalience = 0;
  }

  function adoptMotif(cell) {
    motif = cloneMotif(cell);
    motifSalience = 0;
  }

  /**
   * Keep the cell that is playing, ranked the way a hook variant is: phrases
   * survived, plus a bonus for having carried a hot section. The hook variant
   * it was heard against rides along, which is what lets a hook recall bring
   * its tune back with it.
   */
  function bankMotif(intensity) {
    if (!motif) return;
    const hot = intensity >= HOOK_HOT_INTENSITY;
    if (motifPhrase % HOOK_SNAPSHOT_EVERY !== 0 && motifSalience < HOOK_STABLE_TO_BANK && !hot) return;
    motifBank.store(motifKey(motif), motif, motifSalience + (hot ? 2 : 0), {
      hookKey: hook ? hookKey(hook) : '',
    });
  }

  /** Bring a banked cell back, favouring the busy ones as the piece lifts. */
  function recallMotif(intensity) {
    const chosen = motifBank.recall(motif ? motifKey(motif) : '', (entry) => (
      0.5 + entry.salience * 0.25 + (intensity - 0.5) * entry.variant.steps.length * 0.2
    ), rng);
    if (!chosen) return false;
    adoptMotif(chosen.variant);
    return true;
  }

  /**
   * End of a phrase: bank what deserves it, then decide what the next phrase
   * sings — the tune a hook recall asked for, a new cell for a new section, or
   * the same cell again. At most one of those, so the melody never changes
   * identity twice in a row.
   */
  function completeMelodyPhrase(intensity) {
    motifPhrase += 1;
    bankMotif(intensity);
    // A rule with an explicit Chance is the whole cell policy: a hook recall's
    // paired cell does not jump the queue, and a new cell is drawn only at the
    // rule's own moment — every phrase, or the first phrase of a new section
    // — with its own probability. Chance null keeps the old law below.
    const rule = motifRuleFor();
    if (rule && rule.chance !== null) {
      motifPending = null;
      const sectionTurn = motifSectionPending;
      motifSectionPending = false;
      const moment = rule.when === 'phrase' || (rule.when === 'section' && sectionTurn);
      const chance = rule.chance * loosened();
      if (moment && chance > 0 && (chance >= 1 || rng() < chance)) {
        if (!(rng() < params.repetition && recallMotif(intensity))) establishMotif();
        return;
      }
      motifSalience += 1;
      return;
    }
    if (motifPending) {
      adoptMotif(motifPending);
      motifPending = null;
      motifSectionPending = false;
      return;
    }
    if (motifSectionPending) {
      motifSectionPending = false;
      // A section wants its own idea: a banked one if the ear has heard it
      // before, otherwise something new.
      if (!(rng() < params.repetition && recallMotif(intensity))) establishMotif();
      return;
    }
    motifSalience += 1;
  }

  /**
   * The phrase clock, stepped once a bar. An 'off' melody costs nothing: no
   * cell, no draws, no development running silently in the background.
   */
  function advanceMelodyPhrase(intensity) {
    if (params.tracks.melody.state === 'off') return;
    if (!motif) {
      establishMotif();
      phraseBar = 0;
      return;
    }
    const form = params.tracks.melody.phraseForm;
    if (form && players) {
      // A form is laid along the chord loop, so its clock is the bar itself.
      const at = currentBarNumber - introBars();
      phraseBar = ((at % PHRASE_BARS) + PHRASE_BARS) % PHRASE_BARS;
      if (at > 0 && at % (PHRASE_BARS * form.length) === 0 && !held.has('melody')) completeMelodyPhrase(intensity);
      return;
    }
    // A held melody loops the phrase it is on rather than moving the cell on.
    if (held.has('melody')) {
      phraseBar = (phraseBar + 1) % PHRASE_BARS;
      return;
    }
    phraseBar += 1;
    if (phraseBar >= PHRASE_BARS) {
      phraseBar = 0;
      completeMelodyPhrase(intensity);
    }
  }

  /**
   * Publish the chord the bar is built on (v14), for the visualiser's bar
   * labels. The midis are the pad's own voicing so the label names what is
   * actually sounding, and the name is derived from those semitones rather
   * than from the degree the stack was built from.
   */
  function emitChord(barNumber, time, beat) {
    const midis = chordMidis(3, colour() > 0.5 ? 4 : 3);
    if (!midis.length) return;
    const rootMidi = scaleDegreeToMidi(chordDegree, scale(), pitchClass(params.root), 3);
    const spelling = chordWritten ? { root: params.root, mode: params.mode, degree: chordWritten.degree } : null;
    const event = {
      name: chordWritten && chordExtension === 0 ? nameWrittenChord(rootMidi % 12, chordWritten.quality, spelling)
        : chordWritten ? respell(nameChord(rootMidi % 12, midis.map((midi) => midi - rootMidi)), nameWrittenChord(rootMidi % 12, 'maj', spelling))
          : nameChord(rootMidi % 12, midis.map((midi) => midi - rootMidi)),
      midis,
      bar: barNumber,
      time,
    };
    // Chord length in beats: one event per chord, each saying where in the
    // bar it starts. Only then, or for a chord Jam moved to inside the bar: a
    // bar-level chord's event is unchanged.
    if (barChords || beat !== undefined) event.beat = beat ?? 0;
    emit('chord', event);
  }

  /**
   * Chord length in beats — the chord in force at `beat` (quarter-note beats
   * from this bar's downbeat, the PLANNED beat, before swing or nudge): the
   * last of the bar's chords that starts at or before it. Null when the bar
   * has one chord, where the live chord state IS the chord at every beat.
   */
  function chordSegmentAt(beat) {
    if (!barChords) return null;
    let found = barChords[0];
    for (const chord of barChords) {
      if (chord.beat <= beat + 1e-9) found = chord;
    }
    return found;
  }

  /**
   * THE seam every pitched reader goes through to ask "which chord is this
   * note on?" — { beat, degree, inversion, extension, written } for the chord in force
   * at `beat` of the current bar. Without harmony.beats it is the bar's one
   * chord at every beat, so a caller switched onto it changes nothing.
   */
  function chordAtBeat(beat) {
    return chordSegmentAt(beat) ?? {
      beat: 0, degree: chordDegree, inversion: chordInversion, extension: chordExtension, written: chordWritten,
    };
  }

  /** The scale a note at `beat` of this bar is read in: its chord's own when written. */
  const scaleAtBeat = (beat) => scaleOf(chordAtBeat(beat), bar.mode, bar.scale);

  /** A chord's triad as steps above its root: a suspended chord has a fourth for its third. */
  const triadSteps = (chord) => (chord.written && !(2 in CHORD_QUALITIES[chord.written.quality].tones)
    ? [0, 3, 4] : [0, 2, 4]);
  /** A root/third/fifth note's scale degree over `chord`, on its fourth where it has no third. */
  const chordToneOver = (chord, degree) => chord.degree + degree
    + (((degree % 7) + 7) % 7 === 2 && triadSteps(chord)[1] === 3 ? 1 : 0);

  /**
   * Run `fn` with the chord state set to the chord in force at `beat`, then
   * put the bar's own chord back — for the readers that go through
   * chordMidis() (the pad's voicing, the arp's figure, the chord event). A
   * plain call without harmony.beats.
   */
  function withChordAt(beat, fn) {
    const chord = chordSegmentAt(beat);
    if (!chord) return fn();
    const saved = [chordDegree, chordInversion, chordExtension, chordWritten];
    chordWritten = chord.written ?? null;
    chordDegree = chord.degree;
    chordInversion = chord.inversion;
    chordExtension = chord.extension;
    try {
      return fn();
    } finally {
      [chordDegree, chordInversion, chordExtension, chordWritten] = saved;
    }
  }

  /**
   * How many beats the bar's chord at `index` holds (harmony.beats only), as
   * `track` swings them: a chord that starts on an off-beat (beat 2 of 6/8)
   * starts, and ends the one before it, where the kit plays that eighth.
   */
  function barChordBeats(index, track = 'pad') {
    const next = barChords[index + 1];
    const { beat } = barChords[index];
    return swungSpan(beat, (next ? next.beat : bar.beats) - beat, track);
  }

  /**
   * The current chord, voiced upward from `baseOctave` with no crossings. A
   * written chord sounds every note of its symbol: `maxNotes` thins only the
   * stacks Complexity builds.
   */
  function chordMidis(baseOctave, maxNotes) {
    const degrees = voiceHookChord(chordDegree, colour(), {
      inversion: chordInversion,
      extension: chordExtension,
      scaleLength: scale().length,
      scale: scale(),
      quality: chordWritten ? chordWritten.quality : null,
    }).slice(0, chordWritten ? Infinity : maxNotes);
    const midis = [];
    let previous = -Infinity;
    for (const degree of degrees) {
      let midi = scaleDegreeToMidi(degree, scale(), pitchClass(params.root), baseOctave);
      while (midi <= previous) midi += 12;
      previous = midi;
      midis.push(midi);
    }
    return midis;
  }

  // -- per-track bar planning ------------------------------------------------

  const PAD_REST_BASE = 0.06;      // chance a calm chord span is left silent
  const PAD_REST_SPAN = 0.2;       // ...plus this much at randomness 1
  const PAD_REATTACK_BASE = 0.12;  // chance of the half-bar breath
  const PAD_REATTACK_SPAN = 0.4;   // ...plus this much at randomness 1
  const PAD_REATTACK_LEVEL = 0.7;  // the breath sits under the downbeat attack
  const PAD_SWELL_BARS = 4;        // period of the pad's dynamic contour

  /**
   * The pad's bar plan: how wide the voicing is, plus one velocity jitter per
   * possible note. Pitch is left to dispatch so a held pad still follows the
   * chord under it.
   *
   * v11 anti-monotony: the plan also carries this chord span's BREATHING — an
   * occasional half-bar re-attack, an occasional rest, and a swell factor. One
   * unbroken chord per one-or-two bars is what makes the pad feel like a held
   * key rather than a played instrument.
   */
  function planPad() {
    const intensity = sectionIntensity();
    const spread = trackRandomness('pad');
    return {
      maxNotes: colour() > 0.5 ? 4 : 3,
      jitters: Array.from({ length: 5 }, () => velocityJitter('pad')),
      nudges: Array.from({ length: 5 }, () => timingNudge('pad')),
      pans: Array.from({ length: 5 }, () => panSpread('pad')),
      // Rests thin out as the section lifts; re-attacks do the opposite. Both
      // draws are made whatever the spread is, but at randomness 0 — the hold
      // position of the dial — the pad simply keeps playing what it played.
      // Energy's top (owner item 80, "all instruments would be in"): from
      // 0.85 the rest chance shrinks to nothing at full. The draw is still
      // made, so no stream moves; at or below 0.85 the factor is exactly 1.
      rest: rng() < (PAD_REST_BASE + spread * PAD_REST_SPAN) * (1 - intensity)
        * (1 - energyTopOpen(params.complexity)) && spread > 0,
      reattack: rng() < (PAD_REATTACK_BASE + spread * PAD_REATTACK_SPAN) * (0.5 + intensity)
        && spread > 0,
      // A smooth contour rather than a per-bar draw: the pad swells and settles
      // over four bars, as deep as padBreath asks and only as far as the
      // section's intensity carries it. padBreath 0 is a flat sustain.
      swell: 1 + Math.sin(padSwellPhase * Math.PI * 2) * params.padBreath * intensity,
    };
  }

  function attackChord(time, duration, plan, level, source = 'voicing', up = false) {
    const midis = chordMidis(3, plan.maxNotes);
    // A strum runs up the strings, or back down them on an off-beat strike, and
    // slows a little towards its end. The chord still stops as one.
    const strum = (params.tracks.pad.strum ?? 0) / 1000;
    const late = (i) => { const n = up ? midis.length - 1 - i : i; return strum * n * (0.9 + 0.07 * n); };
    // Velocity per note shrinks as the voicing thickens, keeping the pad's
    // total contribution roughly constant.
    const velocity = clamp(0.85 / Math.sqrt(midis.length), 0.15, 1)
      * clamp(plan.swell ?? 1, 0.4, 1.4) * level;
    midis.forEach((midi, i) => {
      const spread = midis.length > 1 ? (i / (midis.length - 1) - 0.5) * 0.5 : 0;
      playNote('pad', {
        midi,
        when: time + plan.nudges[i] + late(i),
        duration: Math.max(0.05, duration - late(i)),
        velocity: velocity * plan.jitters[i],
        pan: spread + plan.pans[i],
        source,
      });
    });
    // Energy's top (owner item 80, "doubling in many for a wall of sound"):
    // the arp was the only instrument that doubled, so a piece without one
    // (Far Rain, Lofi Beats) had no doubling at any Energy. From 0.85 the
    // pad's top voice gains its octave above, its level rising with the dial
    // (energyTopOpen) and mirrored across the field. Deterministic, no draw:
    // no stream moves. A mono pad has room for one note, so it has none.
    // v0.0.319: the doubled voice is the highest one whose octave above
    // makes no minor ninth with the voicing (a first-inversion maj7, E G B C,
    // doubled on its C put a second B-C clash on every strike: Lofi's pad
    // measured 0.18 per strike at full Energy against its 0.08 bar). A
    // voicing where every voice would clash is not doubled.
    const open = energyTopOpen(params.complexity);
    const minorSecond = (a, b) => a !== b && ((Math.max(a, b) - Math.min(a, b)) % 12) === 1;
    const clashFree = (index) => midis.every((m, j) => j === index || !minorSecond(midis[index] + 12, m));
    let top = midis.length - 1;
    while (top >= 0 && !clashFree(top)) top -= 1;
    if (open > 0 && top >= 0 && !isMono('pad')) {
      const spread = midis.length > 1 ? 0.25 : 0;
      playNote('pad', {
        midi: midis[top] + 12,
        when: time + plan.nudges[top],
        duration,
        velocity: velocity * plan.jitters[top] * 0.6 * open,
        pan: -(spread + plan.pans[top]),
        source: source === 'restrike' ? source : 'double',
      });
    }
  }

  /** The bar's strikes of the pad's chord rhythm, or null without one. */
  function planStabs() {
    const bars = params.tracks.pad.stabs;
    if (!bars) return null;
    return planFor('pad', undefined, () => {
      const mask = bars[currentBarNumber % bars.length];
      const beats = [...mask].map((hit, i) => (hit === 'x' ? i * 0.25 : -1)).filter((beat) => beat >= 0 && beat < bar.beats - 1e-9);
      return { ...planPad(), beats };
    });
  }

  /** The strikes that fall in this pulse: the chord at that beat, half a beat long or up to the next. */
  function sendStabs(time, from, to) {
    const { beats } = barStabs;
    beats.forEach((beat, i) => {
      if (beat < from - 1e-9 || beat >= to - 1e-9) return;
      const until = Math.min(beat + 0.5, beats[i + 1] ?? bar.beats);
      const start = swung(beat, 'pad');
      const length = (swung(until, 'pad') - start) * bar.secPerBeat * 0.9;
      withChordAt(beat, () => attackChord(time + (start - from) * bar.secPerBeat, length, barStabs, beat % 1 ? 0.85 : 1, 'stab', beat % 1 > 0));
    });
  }

  function playChordVoicing(time, duration, plan, source = 'voicing', fromBeat = 0) {
    attackChord(time, duration, plan, 1, source);
    if (!plan.reattack) return;
    // The breath: the same voicing struck again, softer, half a bar in and
    // ringing to the end of the chord span. Half of a 3/4 bar is the "and" of
    // two, so under swing it moves with the eighth everybody else plays there.
    const halfBeats = bar.beats * 0.5;
    const half = bar.duration * 0.5 + (swungSpan(fromBeat, halfBeats, 'pad') - halfBeats) * bar.secPerBeat;
    if (duration - half < 0.2) return;
    attackChord(time + half, duration - half, plan, PAD_REATTACK_LEVEL, source === 'voicing' ? 'breath' : source);
  }

  // -- the silence floor -----------------------------------------------------

  // Bars 0–4 belong to the staged entry; the floor takes over after it. Read
  // through stageBars() at each bar rather than captured here: a track added
  // or removed while the piece plays lengthens or shortens the entry, and a
  // value captured at closure build would be stale from that moment on.

  /** One bar of breath is music; two in a row is the defect. */
  const SILENCE_TOLERANCE_BARS = 1;

  /** A gap is covered by the wash first, then the chord, then whatever plays. */
  const COVER_ORDER = Object.freeze(['texture', 'pad', 'arp', 'melody', 'bass', 'percussion']);

  /**
   * Whether the bar starting at `time` will be heard at all: something already
   * sounding rings through at least its first quarter, or one of the plans
   * just realised has a note in it.
   */
  function barWillSound(time) {
    if (lastNoteEnd > time + bar.duration * 0.25) return true;
    if (barStabs?.beats.length) return true;
    if (melodyPlan.notes.length || texturePlan.length
      || (arpPlan && arpPlan.steps.length) || percussionPlan.length) return true;
    for (const plan of userPlans.values()) {
      if (plan.events.length) return true;
    }
    return false;
  }

  /**
   * The tracks that could cover a silent bar. A track the user is sequencing
   * by hand is never one of them: a grid of steps at probability 0 is silence
   * somebody ASKED for, and the floor exists to catch the silence nobody did.
   */
  function coverCandidates() {
    return COVER_ORDER.filter((name) => params.tracks[name].state !== 'off'
      && currentBarNumber >= stageBarOf(name)
      && !(name === 'melody' && params.tracks.melody.restBars) // asked for, too
      && !isManual(name));
  }

  /** A cover note: soft, on the chord, and drawn from no randomness at all. */
  function playCover(track, time) {
    const rootPc = pitchClass(params.root);
    if (track === 'pad') {
      // The pad's own voicing, a shade under its usual level — the rest it was
      // taking becomes a quieter re-entry rather than a hole.
      attackChord(time, barChords ? barChordBeats(0) * bar.secPerBeat
        : bar.duration * (Math.max(0, chordBarsLeft) + 1), {
        maxNotes: 3,
        jitters: [1, 1, 1, 1, 1],
        nudges: [0, 0, 0, 0, 0],
        pans: [0, 0, 0, 0, 0],
        swell: 1,
      }, 0.8, 'cover');
      return;
    }
    if (track === 'percussion') {
      playNote('percussion', {
        midi: null, freq: null, kind: 'low', lane: laneForKind('low'),
        when: time, duration: 0.4, velocity: 0.45,
      });
      return;
    }
    const octave = track === 'texture' ? 6 : track === 'bass' ? 2 : 4;
    const midi = track === 'bass' ? bassRoot({ degree: chordDegree, written: chordWritten }, rootPc)
      : scaleDegreeToMidi(chordDegree, scale(), rootPc, octave);
    const length = bar.duration * (track === 'texture' ? 1.5 : 0.9);
    playNote(track, {
      midi,
      when: time,
      // Under harmony.beats a cover note is the bar's FIRST chord, so it ends
      // with that chord rather than ringing on under the next one.
      duration: barChords ? Math.min(length, barChordBeats(0) * bar.secPerBeat * 0.95) : length,
      velocity: track === 'texture' ? 0.32 : track === 'bass' ? 0.6 : 0.4,
      pan: 0,
      source: 'cover',
    });
  }

  /**
   * The floor itself, run once every bar after the staged entry: if nothing at
   * all would be heard, something is made to play. A piece with only ONE track
   * in it keeps a single bar of breath (SILENCE_TOLERANCE_BARS), because with
   * nothing else playing that breath IS the piece — a solo pad or a solo
   * melody must still be allowed to phrase. The moment a second track exists
   * it covers the gap instead, and the piece never falls silent at all.
   */
  function coverSilence(time) {
    if (currentBarNumber < stageBars() || outroStarted) return;
    // Which track (if any) covers this bar is a decision like any other: a
    // repeat that covered a gap on its first traversal covers it every pass.
    const cover = once('cover', () => {
      if (barWillSound(time)) {
        silentRun = 0;
        return null;
      }
      silentRun += 1;
      const candidates = coverCandidates();
      const chosen = candidates[0];
      if (!chosen) return null;
      if (candidates.length < 2 && silentRun <= SILENCE_TOLERANCE_BARS) return null;
      silentRun = 0;
      return chosen;
    });
    if (!cover) return;
    promoted.add(cover);
    // The promoted track may have been muted a moment ago; open its gain from
    // the note's own onset so the cover is actually audible.
    applyTracks(0.15, time);
    playCover(cover, time);
  }

  /**
   * A beat position as the swung bar reads it (v14), in the feel of the track
   * asking (v21). Without a track it is the global amount — what the bar as a
   * whole is swung by.
   */
  const swung = (beat, track = null) => {
    return swungInBar(beat, track === null ? bar.swing : bar.swings[track] ?? bar.swing, bar);
  };

  /**
   * How long `beats` written from `beat` last once the bar is swung: a note's
   * END is on the swung grid exactly as its start is. Counted straight, the
   * short half of a swung pair ran into the next step and the long half left a
   * hole before it, on every track whose length is its own (a drawn step, a
   * gate, a tie). With no swing it is `beats`, to the bit.
   */
  const swungSpan = (beat, beats, track = null) => {
    const extra = (swung(beat + beats, track) - (beat + beats)) - (swung(beat, track) - beat);
    return extra === 0 ? beats : Math.max(0, beats + extra);
  };

  /** Which pulse of the current bar a beat position falls in. */
  function pulseAtBeat(beat) {
    let index = 0;
    for (let i = 0; i < bar.starts.length; i++) {
      if (bar.starts[i] <= beat + 1e-9) index = i;
    }
    return index;
  }

  /** A sixteenth slot that starts a felt pulse — where the harmony must land. */
  function isStrongBeat(beat) {
    return bar.starts.some((start) => Math.abs(start - beat) < 1e-9);
  }

  /**
   * Manual bass: the step grid decides WHEN, the chord still decides WHAT. The
   * v8 harmonic contract survives because only offbeat steps are ever allowed
   * the fifth — every strong beat voices the root of the current chord.
   */
  function planBassManual() {
    // 2026-12-18: every draw the grid makes (each step's Chance, the fifth,
    // the velocity, the pocket) comes from the bass's own stream, as the
    // groove's do. Drawn from the piece's rng, a step turned on or off changed
    // how many draws the bar took, so editing the bass grid re-shuffled the
    // pad, chords and melody from that bar on. The stream is seeded here
    // unconditionally, so even a grid with nothing on spends its one draw.
    const draw = bassStream();
    const lane = sequencerFor('bass').steps;
    const slots = trackSlots('bass');
    const stepBeats = trackStepBeats('bass');
    const sounded = new Map();
    let steps = [];
    for (let i = 0; i < slots; i++) {
      const step = lane[i];
      if (!step.on) continue;
      const prob = groupedProb(sounded, step, effectiveProb('bass', `step.${i}`, step.prob));
      const fires = draw() < prob;
      if (step.group !== undefined) sounded.set(step.group, fires);
      if (!fires) continue;
      const beat = i * stepBeats;
      steps.push({
        index: i,
        beat,
        pinned: Number.isFinite(step.midi) ? step.midi : null,
        fifth: !isStrongBeat(beat) && draw() < 0.35,
        // v21: undefined here means "ring until the next step", the length
        // every manual bass grid before it had.
        gate: step.gate,
        velocity: between(step.vmin, step.vmax, draw) * velocityJitter('bass', draw),
        nudge: bassPocketFor(draw),
      });
    }
    steps = mergeTies(steps, lane, slots);
    return { manual: true, steps };
  }

  /**
   * The bass's pocket: how far behind the grid the whole line sits, in seconds
   * (v24). One constant per section, NOT a per-note draw — the generic timing
   * humanisation every other track uses scatters a note either side of the beat
   * independently, and a bass scattered that way reads as unsteady rather than
   * deep. An auto line takes the groove's own pocket; a manual grid, which has
   * no groove, draws its own on the same terms.
   */
  function bassPocketFor(from = rng) {
    const amount = spreadAmount('bass', 'timing');
    if (bassPocket === null) {
      bassPocket = bassPocketSeconds(amount, from);
      bassPocketAmount = amount;
    } else if (amount !== bassPocketAmount && !macroPatched('bass', 'timing')) {
      // v0.0.292: the Timing dial's spread is the pocket's DEPTH, and the
      // pocket is one constant per section — so a widened or narrowed spread
      // waited for the next section (or the next Play) to be heard while the
      // dial already drew it. Rescale the pocket the line already has, so
      // its own draw is kept; from nothing, draw one. Only for a dial set by
      // hand: on Auto the amount is the track's Randomness, which can walk
      // every bar, and a pocket that followed it would be jitter.
      bassPocket = bassPocketAmount > 0
        ? clamp(bassPocket * (amount / bassPocketAmount), 0, BASS_POCKET)
        : bassPocketSeconds(amount, from);
      bassPocketAmount = amount;
    }
    // v0.0.275: the Timing dial's centre moves the whole line; its spread is
    // the pocket's depth, as vary.timing was.
    const centre = spreadCentre('bass', 'timing');
    // The pocket's depth is the spread: from its near end to its far one.
    lastDraws['bass:timing'] = centre + amount * ((2 * bassPocket) / BASS_POCKET - 1);
    return centre === 0 ? bassPocket : bassPocket + centre * TIMING_SPREAD;
  }

  /**
   * The bass's groove for the section it is in (v14, replacing the v12
   * pattern). Drawn ONCE per section: a bass line that re-rolls its rhythm
   * every bar is a random walk, not a groove. Every felt pulse it plays on
   * takes the root — the v8 harmonic contract — and the fifth and the octave
   * are only ever allowed between the pulses.
   *
   * When percussion is playing, the groove is handed the low lane's onsets
   * from the bar just gone and locks onto them where it can.
   *
   * v24: the key BANDS the section intensity instead of reading it to three
   * decimals. `waves` and `build` hand out a fresh intensity for every bar (a
   * cosine and a ramp), so a three-decimal key re-rolled the groove bar by bar
   * under both of them — which is to say the v14 groove never engaged at all
   * for two of the five structure presets, and the user's "low-pitch random"
   * verdict was literally correct there. A quarter-wide band re-states the line
   * when the section's energy has actually moved, and holds it in between.
   */
  function ensureBassGroove() {
    // AUDIT FIX: complexity and density are BANDED to the groove's own
    // quarter resolution here, exactly like the intensity above. round3 of
    // a value that WALKS (a spread Energy writes params.complexity per bar;
    // a ranged Density resolves per bar) changed the key every bar — and a
    // groove that re-rolls every bar is a random walk, the very failure
    // this key exists to prevent.
    const band = (v) => Math.round(clamp(v, 0, 2) * 4) / 4;
    const key = [
      currentSection.label, bassIntensityBand(), metreAt(params.timeSignature, currentBarNumber),
      band(params.complexity), band(trackDensity('bass')),
    ].join(':');
    if (bassGroove && bassGrooveKey === key && !grooveDirty) return bassGroove;
    // The four- and eight-bar counts the groove is developed against belong to
    // the SECTION, not to one statement of the line: a swell that restates the
    // groove mid-section must not also restart the turnaround clock, or a
    // modulating structure would never reach a fill.
    if (!bassGrooveKey.startsWith(`${currentSection.label}:`)) {
      bassGrooveBar = 0;
      bassGrooveOpLast = 'state';
    }
    bassGrooveKey = key;
    bassGroove = buildBassGroove({
      starts: bar.starts,
      beats: bar.beats,
      intensity: sectionIntensity(),
      complexity: params.complexity,
      lowLane: percussionLowBeats(),
      densityScale: trackDensity('bass'),
      timingVary: spreadAmount('bass', 'timing'),
      rng: grooveRedrawRng || bassStream(),
      choice: grooveChoiceForBuild(),
    });
    grooveRedrawRng = null;
    grooveDirty = false;
    grooveChoice = copyGrooveChoice(bassGroove.choice);
    if (!grooveOpening) grooveOpening = copyGrooveChoice(bassGroove.choice);
    bassPocket = bassGroove.pocket;
    bassPocketAmount = spreadAmount('bass', 'timing');
    return bassGroove;
  }

  // -- v0.0.203: the groove rule ----------------------------------------------
  function grooveRuleFor() {
    const config = params.tracks.bass;
    return config && config.grooveRule ? config.grooveRule : null;
  }

  /** What the next statement of the groove is built from; null draws it all. */
  function grooveChoiceForBuild() {
    const rule = grooveRuleFor();
    const pending = grooveNowPending;
    grooveNowPending = false;
    if (!rule) return null;
    if (pending && rule.now) return rule.now;
    // Auto: the engine's own law — every restatement draws afresh.
    if (rule.chance === null) return null;
    // Any number holds the live choice between its moments.
    return grooveChoice ?? rule.now ?? null;
  }

  /** Does a pool row (which may name only some fields) describe `choice`? */
  const grooveFieldsMatch = (entry, choice) => Boolean(choice) && ['feel', 'articulation', 'anchor']
    .every((field) => entry[field] === undefined || entry[field] === choice[field])
    && (entry.cells === undefined || JSON.stringify(entry.cells) === JSON.stringify(choice.cells));

  /** One draw from the pool: by weight over the whole pool, or the next in turn. */
  function drawGroovePool(rule) {
    const pool = rule.pool;
    if (!pool.length) return null;
    let entry;
    if (rule.order === 'turn') {
      const at = pool.findIndex((row) => grooveFieldsMatch(row, grooveChoice));
      entry = pool[(at + 1) % pool.length];
    } else {
      const total = pool.reduce((sum, row) => sum + row.weight, 0);
      let at = bassStream()() * total;
      entry = pool[pool.length - 1];
      for (const row of pool) {
        at -= row.weight;
        if (at <= 1e-12) { entry = row; break; }
      }
    }
    const { weight, ...choice } = entry;
    return copyGrooveChoice(choice);
  }

  /**
   * A numeric Chance's moment: at each bar, at a new section, or at the
   * piece's first statement, the odds of a redraw from the Pool. A redraw is
   * heard from the NEXT bar's plan — notes already scheduled are never cut.
   * Auto (null) and Hold (0) spend no draw at all.
   */
  function grooveRuleMoment() {
    const section = grooveSectionMoment;
    const piece = groovePiecePending;
    grooveSectionMoment = false;
    groovePiecePending = false;
    const rule = grooveRuleFor();
    if (!rule || rule.chance === null || rule.chance <= 0) return;
    const due = rule.when === 'bar' || (rule.when === 'section' && section) || (rule.when === 'piece' && piece);
    if (!due) return;
    if (rule.chance < 1 && bassStream()() >= rule.chance) return;
    const drawn = drawGroovePool(rule);
    // A draw of the groove already playing is no change: the line is not
    // restated (its other draws re-rolled) for landing where it stood.
    if (!drawn || grooveFieldsMatch(drawn, grooveChoice)) return;
    grooveChoice = drawn;
    grooveNowPending = false;
    grooveDirty = true;
  }

  /** An edit that sends the rule's Now is heard at the next bar, as a restatement. */
  function noteGrooveRuleEdit(partial) {
    const bass = partial && typeof partial === 'object' && partial.tracks
      && typeof partial.tracks === 'object' ? partial.tracks.bass : null;
    if (!bass || typeof bass !== 'object' || !('grooveRule' in bass)) return;
    const rule = bass.grooveRule;
    const stored = grooveRuleFor();
    if (!rule || typeof rule !== 'object' || !('now' in rule) || !stored || !stored.now) return;
    // Writing down the groove that is ALREADY playing (Hold pressed on what
    // you hear) is no edit to the line: it is not restated, so nothing in it
    // moves. Anything else is heard from the next bar's plan.
    if (grooveChoice && grooveFieldsMatch(stored.now, grooveChoice)) return;
    grooveNowPending = true;
    grooveDirty = true;
  }

  /** The section's energy, to the nearest quarter — the groove's own resolution. */
  function bassIntensityBand() {
    return Math.round(clamp(sectionIntensity(), 0, 1) * 4) / 4;
  }

  /** Where percussion's low lane last landed, in beats — the groove's anchor grid. */
  function percussionLowBeats() {
    if (!isActive('percussion') || !percussionPlan.length) return null;
    const beats = [];
    for (const hit of percussionPlan) {
      if (hit.kind !== 'low') continue;
      beats.push((bar.starts[hit.pulse] ?? 0) + (hit.offset ?? 0));
    }
    return beats.length ? beats : null;
  }

  function planBass() {
    if (isManual('bass')) return planBassManual();
    grooveRuleMoment();
    // v0.0.316 (owner: "Change 100% ... the bass stayed constant"): the
    // groove used to be re-drawn only when the section or the energy band
    // moved, so under a one-section structure Change could not reach it at
    // all. Every BASS_REDRAW_BARS of the groove's own clock it may now be
    // re-drawn, with a chance that rises with the track's randomness — none
    // at or below the Change dial's floor (0.15) and none at a hold, where no
    // draw is made either. A rule with its own Chance decides for itself
    // (grooveRuleMoment); an Auto rule (Chance null) is the engine's law.
    const grooveRule = grooveRuleFor();
    if ((!grooveRule || grooveRule.chance === null) && bassGrooveBar > 0
      && bassGrooveBar % BASS_REDRAW_BARS === 0) {
      const chance = bassRedrawChance(trackRandomness('bass'));
      // The decision and the new groove come from a SIDE stream, a pure
      // function of the groove being replaced, how many re-draws came before
      // and the groove bar (seededWalkDraw, as a seeded walk draws). On the piece's rng
      // this one draw every 16 bars shifted every later draw of the piece —
      // pad voicings, chords, melody — so a bass-only change re-shuffled the
      // harmony: Lofi Beats' pad semitones per strike went 0.026 -> 0.056 on
      // fixed seeds (lofi-consonance-smoke). Now a check that does not fire
      // moves nothing, and one that fires changes the stream from there on.
      if (chance > 0) {
        const sideSeed = hashWalkKey(`${bassGrooveKey}|${JSON.stringify(grooveChoice)}|${grooveRedraws}|${bassGrooveBar}`);
        let position = seededWalkDraw(sideSeed, 'bass-redraw');
        if (position < chance) {
          grooveDirty = true;
          grooveRedraws += 1;
          grooveRedrawRng = () => {
            position = seededWalkDraw(sideSeed, 'bass-redraw', position);
            return position;
          };
        }
      }
    }
    const groove = ensureBassGroove();
    // The groove is stated, then developed — the same relationship the melody
    // has with its motif. randomness 0 states it every bar and draws nothing.
    const op = bassGrooveOp(bassGrooveBar, trackRandomness('bass'), bassStream(),
      bassGrooveOpLast, sectionIntensity());
    bassGrooveOpLast = op;
    const shape = op === 'state' || !players ? groove
      : players.developBassGroove(groove, op, { starts: bar.starts, rng: bassStream() });
    const pocket = bassPocketFor();
    return {
      manual: false,
      op,
      // Where a walked line is drawn from (walkedEvents). At Variation 0 the
      // same chord is walked the same way each time.
      walk: {
        from: chordStartBar,
        line: `${bassRerolls}|${trackRandomness('bass') > 0 ? chordStartBar : 'same'}`,
        pocket,
      },
      steps: shape.steps.map((step) => ({
        beat: step.beat,
        tone: step.tone,
        // The gate is what makes it sound played rather than held: a staccato
        // groove leaves air between its notes, a sustained one does not.
        gate: step.gate ?? 0.9,
        ghost: step.ghost === true,
        fill: step.fill === true,
        velocity: clamp(
          (step.ghost ? BASS_VELOCITIES.ghost
            : step.accent ? BASS_VELOCITIES.accent
              : step.fill ? BASS_VELOCITIES.fill
                : step.tone === 'root' ? BASS_VELOCITIES.pulse : BASS_VELOCITIES.offbeat)
          * velocityJitter('bass', bassStream())
          // The calm floor: quieter as Energy falls below its lower knot.
          * bassCalmScale(params.complexity),
          0.05, 1,
        ),
        // Every note of the line leans back by the same amount: the pocket is
        // the groove's, not the note's.
        nudge: pocket,
      })),
    };
  }

  /**
   * The chord the hook turns to next, or null at a pass boundary where a
   * mutation or a recall may still rewrite it. Only a known next chord earns
   * an approach note: a leading tone into the wrong chord is a wrong note.
   */
  function nextChordAhead() {
    const bars = writtenBars();
    if (bars?.next) return writtenFrameChord(bars.next[0]);
    if (!hook || (hookFresh && !bars)) return null;
    // Following the hands, the next chord is whatever they hold next: unknown.
    if (jamChord !== null) return null;
    // The next bar opens on more of this one.
    if (chordRest > 0) return null;
    const at = bars ? 0 : hookIndex + 1; // an intro leads into the loop's first
    if (at >= hook.degrees.length) return null;
    const n = modeScale().length;
    return { degree: ((hook.degrees[at] % n) + n) % n, written: hook.written ? hook.written[at] : null };
  }

  /**
   * A chord's bass root: octave 2, FOLDED into BASS_RANGE (open question
   * 54). Unfolded, a high degree in a high key — B's V, F#3 — put the root and
   * its fifth past G3: 501 of 7,819 bass notes across the stock genres × 12
   * roots, tests/bass-range-smoke.mjs.
   */
  function bassRoot(chord, rootPc, steps = scaleOf(chord)) {
    return foldIntoRange(scaleDegreeToMidi(chord.degree, steps, rootPc, 2), BASS_RANGE.low, BASS_RANGE.high);
  }

  // -- the walking bass (walking-bass.js decides the pitches) -------------------

  /**
   * What follows the chord in force at `beat` of this bar, and when:
   * `{ beat, chord }`, the beat counted from this bar's downbeat. `beat` is null
   * while the same chord goes on past the barline; `chord` is null when the next
   * one cannot be known (Jam, a loop about to be replaced).
   */
  function nextChordFrom(beat) {
    const inBar = barChords?.find((chord) => chord.beat > beat + 1e-9);
    if (inBar) return { beat: inBar.beat, chord: inBar };
    if (writtenBars()) return { beat: bar.beats, chord: nextChordAhead() };
    const turns = loopRegion && currentBarNumber === loopRegion.end - 1;
    if ((chordBarsLeft > 0 || chordRest > 0) && !turns) return { beat: null, chord: chordAtBeat(beat) };
    let chord = null;
    if (jamChord === null) {
      // A repeat's last bar goes back to its first; the end of a loop to the
      // loop's own first chord, which no variation of it ever changes, or to
      // the first of a song form's next chords.
      if (turns) chord = loopCapture.get(loopRegion.start)?.harmony ?? null;
      else if (hook && !hookFresh && hookIndex === hook.degrees.length - 1) chord = firstOfNextPass();
      else chord = nextChordAhead();
    }
    return { beat: bar.beats, chord };
  }

  /** `chord` as walking-bass.js reads it, in the bar `shape` ({ mode, scale, rootPc }). */
  function walkChord(chord, shape = bar) {
    const steps = scaleOf(chord, shape.mode, shape.scale);
    let root = bassRoot(chord, shape.rootPc, steps);
    while (root >= WALK_RANGE.low + 12) root -= 12;
    const fifth = bassFifth(chord, steps);
    const pcOf = (n) => ((n % 12) + 12) % 12;
    const third = scaleDegreeToMidi(chord.degree + triadSteps(chord)[1], steps, shape.rootPc);
    return {
      root,
      fifth,
      scale: steps.map((step) => pcOf(step + shape.rootPc)),
      tones: [pcOf(root), pcOf(third), ...(fifth ? [pcOf(root + fifth)] : [])],
    };
  }

  /**
   * This bar's walked notes as scheduleBass's own events, and the beats they
   * replace: `{ events, covers(beat) }`, or null when nothing is walked. Each
   * chord is walked or grooved whole, by Walk's chance.
   */
  function walkedEvents(at) {
    // Settled once for a bar inside a repeat, like the rest of its material.
    const rule = once('bassWalk', () => {
      const {
        walking = 0, walkingFigure = 0, walkingSlide = 0, walkingSkips = 0, walkingHolds = 0, walkingGhosts = 0, walkingTriplets = 0,
      } = params.tracks.bass;
      if (!(walking > 0) || !players) return null;
      const loose = loosened();
      // How many bars running this chord has been walked, and the figure's odds
      // in this bar: most of the bars that leave it end a four, where a line turns.
      const { root } = walkChord(chordAtBeat(0));
      walkedBars = root === walkedRoot && currentBarNumber > 0 ? walkedBars + 1 : 0;
      walkedRoot = barChords?.length > 1 ? null : root;
      const leaves = (1 - walkingFigure) * loose;
      const turn = Math.min(1, 2 * leaves);
      return {
        chance: walking,
        slide: walkingSlide,
        skips: walkingSkips * loose,
        turns: { holds: walkingHolds * loose, ghosts: walkingGhosts * loose, triplets: walkingTriplets * loose },
        figure: walkingFigure > 0 ? bassFigure(bar.starts.length) : null,
        keeps: 1 - (currentBarNumber % 4 === 3 ? turn : (4 * leaves - turn) / 3),
        leads: walkingSlide * loose,
        run: walkedBars,
        // On a chord of the player's every bar opens on its root.
        barsIn: jamChord === null ? currentBarNumber - chordStartBar : 0,
        ahead: nextChordFrom(bar.beats),
      };
    });
    if (!rule) return null;
    const spans = (barChords ?? [chordAtBeat(0)]).map((chord, i, all) => ({
      chord, from: chord.beat, to: all[i + 1]?.beat ?? bar.beats, last: i === all.length - 1,
    })).filter(({ from }) => rule.chance >= 1
      || seededWalkDraw(bassSeed, `walking|${at.from}|${from}`) < rule.chance);
    if (!spans.length) return null;
    // A feel or note-length pattern the groove rule names is the walk's too; one
    // the groove merely drew is not.
    const grooveRule = grooveRuleFor();
    const says = (field) => (grooveRule && [grooveRule.now, ...grooveRule.pool].some((choice) => choice?.[field])
      ? grooveChoice?.[field] : undefined);
    const gate = BASS_WALK_GATES[says('feel')] ?? BASS_WALK_GATES.mixed;
    const lengths = BASS_ARTICULATIONS[says('articulation')] ?? BASS_ARTICULATIONS.even;
    const fourFour = bar.pulses.length === 4 && bar.pulses.every((pulse) => pulse === 1);
    const events = [];
    for (const { chord, from, to, last } of spans) {
      const beats = [from, ...bar.starts.filter((start) => start > from + 0.2 && start < to - 0.2)];
      const over = walkChord(chord);
      const barsIn = from === 0 ? rule.barsIn : 0;
      const opening = (n) => players.walkOpening({ seed: walkHash('opening', at.line, n), chord: over, barsIn: n, ...WALK_RANGE });
      const next = last ? rule.ahead : nextChordFrom(from);
      // Where nobody can know the next chord the line comes back to this one.
      const into = next.beat !== null && next.chord ? walkChord(next.chord) : over;
      const where = walkHash('line', at.line, barsIn, from);
      const target = next.beat === null ? opening(jamChord === null ? barsIn + 1 : 0) : into.root;
      const drawn = (what) => seededWalkDraw(bassSeed, `${what}|${currentBarNumber}|${from}`);
      const figure = rule.figure && drawn('figure') < rule.keeps ? players.figureLine({
        figure: rule.figure, count: beats.length, chord: over, barsIn: from === 0 ? rule.run : 0,
        target: into.root === over.root ? null : into.root, lead: drawn('figure leads') < rule.leads, low: WALK_RANGE.low,
      }) : null;
      const walked = players.walkLine({
        figure,
        seed: where,
        count: beats.length,
        start: opening(barsIn),
        target,
        chord: over,
        targetFifth: into.fifth,
        arrives: next.beat !== null,
        slide: rule.slide,
        skips: rule.skips,
        ...WALK_RANGE,
      });
      const jitter = seededStream(where);
      const turns = players.walkTurns({
        seed: where, line: walked.line, target: next.beat === null ? opening(barsIn + 1) : into.root, chord: over, ...rule.turns, ...WALK_RANGE,
      });
      // The figure's own short notes come every time, whatever else would go there.
      const own = figure ? rule.figure.skips.filter((beat) => beat < beats.length && !turns.held.has(beat) && !turns.held.has(beat - 1)) : [];
      turns.runs = turns.runs.filter(({ after }) => !own.includes(after));
      turns.ghosts = turns.ghosts.filter(({ after }) => !own.includes(after));
      // No player gives two notes the same length or lands on the click twice.
      // How far this goes is the track's Randomness; at 0 every note is alike.
      const loose = Math.min(1, trackRandomness('bass') * 3);
      const hand = seededStream(walkHash('hand', at.line, barsIn, from));
      const add = (beat, midi, source, level, held) => events.push({
        beat, midi, source,
        gate: held * (1 - loose * 0.4 * hand()) * (hand() < 0.14 * loose ? 0.5 : 1),
        nudge: at.pocket + (hand() + hand() - 1) * 0.014 * (params.tracks.bass.timing === 0 ? 0 : loose),
        velocity: clamp(level * velocityJitter('bass', jitter) * bassCalmScale(params.complexity) * (1 + loose * 0.38 * (hand() + hand() - 1)), 0.05, 1),
      });
      beats.forEach((beat, i) => {
        if (turns.held.has(i - 1)) return;
        const pulse = pulseAtBeat(beat);
        add(beat, walked.line[i], walked.leads && i === beats.length - 1 ? 'walk-in' : 'walk',
          fourFour && pulse % 2 === 1 ? BASS_WALK_VELOCITIES.lift : BASS_WALK_VELOCITIES.beat,
          gate * lengths[pulse % lengths.length]);
      });
      // An eighth before its beat, where swing plays the off-beat late.
      const third = (i) => ((beats[i + 1] ?? to) - beats[i]) / 4;
      for (const { after, midis } of turns.runs) {
        // A quarter and a half through the beat, which full swing makes its last two thirds.
        midis.forEach((midi, n) => add(beats[after] + third(after) * (n + 1), midi, 'walk-triplet', BASS_WALK_VELOCITIES.skip * (1 + 0.2 * n), 0.8));
      }
      for (const { after, midi } of turns.ghosts) add(beats[after] + third(after) * 2, midi, 'walk-ghost', BASS_WALK_VELOCITIES.ghost, 0.2);
      for (const i of own) {
        const beat = beats[i + 1] ?? to;
        add(beat - Math.min(0.5, (beat - beats[i]) / 2), players.figurePassing(walked.line[i], walked.line[i + 1] ?? walked.line[i], over), 'walk-figure', BASS_WALK_VELOCITIES.skip * 1.2, 0.6);
      }
      // They are its share of Skips, so it takes none by chance.
      for (const { before, midi } of figure ? [] : walked.skips) {
        // One turn a beat: a held beat, a run or a ghost has the space already.
        if (turns.held.has(before - 1) || turns.held.has(before - 2) || turns.runs.some((r) => r.after === before - 1) || turns.ghosts.some((g) => g.after === before - 1)) continue;
        const beat = beats[before] ?? to;
        add(beat - Math.min(0.5, (beat - beats[before - 1]) / 2), midi, 'walk-skip', BASS_WALK_VELOCITIES.skip, 0.6);
      }
    }
    events.sort((a, b) => a.beat - b.beat);
    return { events, covers: (beat) => spans.some(({ from, to }) => beat >= from - 1e-9 && beat < to - 1e-9) };
  }

  /**
   * This bar of the bass pattern as scheduleBass's own events, or null when the
   * bass has none: the same bar of sixteenths each time, on the root in force
   * at each step. It draws nothing from the groove's stream, as a walk does not.
   */
  function patternEvents(tonesAt) {
    const steps = once('bassPattern', () => {
      const {
        pattern = 0, patternNotes = 0, patternOctaves = 0, patternColour = 0, patternAccents = 0, patternSlides = 0, patternChanges = 0,
      } = params.tracks.bass;
      if (!(pattern > 0) || !players) return null;
      bassStream();
      if (pattern < 1 && seededWalkDraw(bassSeed, `pattern|plays|${Math.floor(currentBarNumber / BASS_PATTERN.bars)}`) >= pattern) return null;
      if (!patternMade) {
        const made = walkHash('pattern', bassRerolls);
        patternMade = players.makeBassPattern((key) => seededWalkDraw(made, key));
      }
      const { root } = tonesAt(0);
      return patternMade.at(currentBarNumber, {
        slots: Math.max(1, Math.round(bar.beats * 4)),
        scale: modeScale().map((step) => ((step + pitchClass(params.root) - root) % 12 + 12) % 12).sort((a, b) => a - b),
        notes: patternNotes, octaves: patternOctaves, colour: patternColour,
        accents: patternAccents, slides: patternSlides, changes: patternChanges,
      });
    });
    if (!steps) return null;
    const sounding = steps.map((step, i) => ({ ...step, beat: i / 4 })).filter((step) => step.on);
    return sounding.map((step, i) => {
      const { root } = tonesAt(step.beat);
      const gap = ((sounding[i + 1]?.beat ?? bar.beats) - step.beat) * 4;
      const up = root + step.tone;
      return {
        beat: step.beat,
        // A colour a slide or an octave would take past the top is played below.
        midi: up > BASS_RANGE.high ? up - 12 : up,
        // A slide is held into the next note, which takes it over without being struck.
        gate: step.slide ? 1 : BASS_PATTERN.gate / gap,
        nudge: 0,
        velocity: clamp((step.accent ? BASS_PATTERN.accent : BASS_PATTERN.plain) * bassCalmScale(params.complexity), 0.05, 1),
        source: 'pattern',
      };
    });
  }

  const isWalkedNote = (note) => typeof note.source === 'string' && note.source.startsWith('walk');

  /**
   * Jam has moved the chord under a line already planned: the walked notes of
   * `moving` (`[{ note, at }]`) walk the new one from its root, on the beats and
   * at the levels they had. Returns each note's new pitch, by note.
   */
  function rewalk(r, from, target, moving) {
    const notes = moving.filter(({ note }) => isWalkedNote(note) && !note.pinned).sort((a, b) => a.at - b.at);
    const beats = notes.filter(({ note }) => note.source === 'walk' || note.source === 'walk-in');
    const pitches = new Map();
    if (!notes.length) return pitches;
    const chord = walkChord(target, r.bar);
    const { line, skips } = players.walkLine({
      seed: walkHash('jam', r.number, Math.round((from - r.time) / r.spb)),
      count: Math.max(1, beats.length), start: chord.root, target: chord.root, chord, targetFifth: chord.fifth, skips: 1, ...WALK_RANGE,
    });
    beats.forEach(({ note }, i) => pitches.set(note, line[i]));
    for (const { note, at } of notes) {
      if (pitches.has(note)) continue;
      const before = beats.filter((beat) => beat.at < at).length;
      // Before the first beat moved it is a note of the new chord, off its root.
      pitches.set(note, skips.find((skip) => skip.before === Math.max(1, before))?.midi ?? chord.root);
    }
    return pitches;
  }

  /**
   * The bass line is PLANNED at the barline — every draw it makes, in the
   * order it always made them — but each note is SENT by the pulse it falls
   * in, timed from that pulse at the tempo then in force. Sent whole at the barline, a mid-bar tempo change
   * left the rest of the bar's bass on the old tempo, and a speed-up put
   * notes past the real barline (where playNote's ceiling then piled them).
   *
   * `beat` picks the pulse, `at` is the (swung) position the note sounds at,
   * `durationAt(secPerBeat)` its length at the tempo it is sent at. The end it
   * would have at the planning tempo is credited to lastNoteEnd now, as the
   * note sent here used to, so the silence floor's barWillSound — read later
   * in this same beginBar — decides exactly what it decided before.
   */
  function queueBass(beat, at, nudge, durationAt, note) {
    const pulse = pulseAtBeat(beat);
    bassQueue.push({ beat, pulse, offset: at - bar.starts[pulse], nudge, durationAt, note });
    const floor = currentBarTime;
    const ceiling = floor + bar.duration - 1e-4;
    const when = clamp(floor + at * bar.secPerBeat + nudge, floor, Math.max(floor, ceiling));
    const end = when + Math.max(0.02, durationAt(bar.secPerBeat) || 0.3);
    if (end > lastNoteEnd) lastNoteEnd = end;
  }

  /**
   * Send the queued bass notes that fall in this pulse, at the live tempo. A
   * sent note leaves the queue, so what is left is what Jam may still move
   * (jamMoveBass). A bass switched off mid-bar sends no more of it.
   */
  function sendBassPulse(time, index) {
    if (!bassQueue.length) return;
    const due = bassQueue.filter((entry) => entry.pulse === index);
    if (!due.length) return;
    bassQueue = bassQueue.filter((entry) => entry.pulse !== index);
    if (params.tracks.bass.state === 'off') return;
    for (const entry of due) {
      buzzSnare(entry.note, time + entry.offset * bar.secPerBeat + entry.nudge);
      playNote('bass', {
        ...entry.note,
        when: time + entry.offset * bar.secPerBeat + entry.nudge,
        duration: entry.durationAt(bar.secPerBeat),
      });
    }
  }

  /** The acoustic snare's wires rattle at a bass note, when the kit is playing. */
  function buzzSnare({ midi, velocity }, when) {
    if (!ctx || !isActive('percussion') || effectiveVoice('percussion') !== 'acoustic') return;
    const patch = patchFor('percussion', 'mid');
    if (patch?.strike?.buzz === 0) return;
    const handle = voiceFor('percussion')?.play(ctx, graph.tracks.percussion.input, {
      midi: null, freq: null, kind: 'mid', buzz: midiToFreq(midi), velocity: clamp(velocity * velocity, 0.01, 1), duration: 0.3, when: Math.max(when, ctx.currentTime), pan: 0,
    }, patch);
    if (handle?.cancel) liveNotes.add({ track: 'percussion', handle, velocity, when, until: when + 0.3, end: when + 0.5 + CANCEL_TAIL, seconds: false });
  }

  function scheduleBass(time, barDuration, plan) {
    const rootPc = pitchClass(params.root);
    // A perfect fifth above the root, NOT the scale's fifth degree: in a
    // pentatonic or whole-tone mode the fifth degree is not seven semitones up,
    // and what a bass line wants under a chord is the chord's own fifth
    // reinforcing the root, not a melodic scale tone.
    //
    // v24: the octave pop keeps the line in the bass's own register. Off a high
    // chord root, root + 12 lands in the tune's octave and stops reading as a
    // bass at all, so it drops instead — and if THAT is below the bottom of the
    // range it stays on the root, which is always in it.
    //
    // Chord length in beats: the tones are those of the chord in force at the
    // step's own beat; with one chord a bar every beat answers the same.
    //
    // 2026-12-18: the perfect fifth only where the MODE has it. Measured over
    // every stock genre (six compile seeds each) and every preset, three play
    // seeds, 150 s: 28 of 12,900 groove-fifths were off the scale, all in the
    // two pentatonic presets (First Light 16 of 142, Wind Down 12 of 72), on
    // a chord whose root has no fifth in the mode. Where root + 7 is off the
    // scale the line takes the chord's own fifth (a diminished triad's flat
    // one, an augmented triad's sharp one) and, where the chord has neither,
    // the octave: a bass at Dissonance 0 never plays a note outside the mode.
    const inMode = (midi) => {
      const pc = ((midi - rootPc) % 12 + 12) % 12;
      return modeScale().some((step) => ((step % 12) + 12) % 12 === pc);
    };
    const fifthAbove = (beat, root, octave) => {
      // A written chord says its own fifth: perfect, flat or sharp.
      const { written } = chordAtBeat(beat);
      if (written) return root + CHORD_QUALITIES[written.quality].tones[4];
      if (inMode(root + 7)) return root + 7;
      const chord = new Set(withChordAt(beat, () => chordMidis(3, 7)).map((m) => ((m % 12) + 12) % 12));
      for (const alt of [root + 6, root + 8]) {
        if (inMode(alt) && chord.has(((alt % 12) + 12) % 12)) return alt;
      }
      return octave;
    };
    // open question 54: the root is folded into BASS_RANGE (bassRoot), and a
    // fifth that would pass the top of the range is taken an octave down —
    // the same pitch class, below the root. A pinned grid pitch is never moved.
    const tonesAt = (beat) => {
      const root = bassRoot(chordAtBeat(beat), rootPc);
      const octave = root + 12 <= BASS_RANGE.high ? root + 12
        : root - 12 >= BASS_RANGE.low ? root - 12 : root;
      const fifth = fifthAbove(beat, root, octave);
      return {
        root,
        fifth: fifth > BASS_RANGE.high ? fifth - 12 : fifth,
        octave,
      };
    };
    const { root } = tonesAt(0);
    if (plan.manual) {
      plan.steps.forEach((step) => {
        // v0.0.143 (his 119): as long as what is DRAWN. This used to ring until
        // the next onset, which meant a lone sixteenth sustained to the end of
        // the bar and merging four of them into one wide box changed nothing —
        // measured 1.8 s either way at 120 bpm, which is what he reported.
        // Sustain is now something the grid says: tie the steps, or set a gate.
        const at = swung(step.beat, 'bass');
        const stepBeats = trackStepBeats('bass');
        const gatedBeats = swungSpan(step.beat, drawnSpan(step, stepBeats), 'bass');
        const slotBeats = swungSpan(step.beat, stepBeats, 'bass');
        const tones = tonesAt(step.beat);
        queueBass(step.beat, at, step.nudge, (spb) => (
          // As the melody's: a floor of at most 60 % of the slot, so a short
          // gate at a fast rung does not reach the next onset and slur.
          Math.max(Math.min(0.08, 0.6 * slotBeats * spb), gatedBeats * spb)
        ), {
          midi: step.pinned ?? (step.fifth ? tones.fifth : tones.root),
          pinned: step.pinned != null,
          velocity: step.velocity,
          source: 'step',
        });
      });
      return;
    }

    const midiOf = (tone, tones) => (tone === 'fifth' ? tones.fifth : tone === 'octave' ? tones.octave : tones.root);
    let events = plan.steps.map((step) => ({ ...step, midi: midiOf(step.tone, tonesAt(step.beat)) }));

    // The approach: on a bar that turns to a new chord, the last off-beat note
    // leans towards where the harmony is going — the chord tone available here
    // that is nearest the root the next bar lands on. It RE-PITCHES a note the
    // pattern was already going to play rather than adding one, so the section
    // keeps its rhythm, and it only ever takes an off-beat, so every felt pulse
    // still voices the root.
    const nearestTo = (event, chord) => {
      const to = bassRoot(chord, rootPc);
      const tones = tonesAt(event.beat);
      const options = [tones.root, tones.fifth, tones.octave];
      return options.reduce(
        (best, midi) => (Math.abs(midi - to) < Math.abs(best - to) ? midi : best),
      );
    };
    // Chord length in beats: the same law at every chord change INSIDE the
    // bar. The last event before each boundary where the chord moves — still
    // inside the chord it leaves, never a strong beat — leans to the coming
    // chord's root, which is known (the frame drew the whole bar already). No
    // draw is made, and without harmony.beats there are no boundaries here.
    if (barChords) {
      for (let i = 1; i < barChords.length; i++) {
        const from = barChords[i - 1];
        const into = barChords[i];
        if (into.degree === from.degree && sameWritten(into.written, from.written)) continue;
        let lead = null;
        for (const event of events) {
          if (event.beat < into.beat - 1e-9) lead = event;
        }
        if (lead && lead.beat >= from.beat - 1e-9 && !isStrongBeat(lead.beat)) {
          lead.midi = nearestTo(lead, into);
          lead.approach = true;
        }
      }
    }
    const last = events[events.length - 1];
    // The end-of-bar lean is for a last note inside the bar's LAST chord. A
    // last note that falls before a mid-bar change has a nearer chord to
    // walk into — the one the loop above already leant it towards — and
    // re-aiming it at the next bar's chord would skip a chord.
    const changeAhead = Boolean(barChords && last) && barChords.some((chord) => chord.beat > last.beat + 1e-9
      && (chord.degree !== chordAtBeat(last.beat).degree
        || !sameWritten(chord.written, chordAtBeat(last.beat).written)));
    // Captured with the bar (2026-11-06 hunt): on a repeat's replay the hook
    // position is frozen, so reading the chord ahead afresh leaned the bass's
    // approach note at the wrong chord (7 of 90 replays differed).
    const target = once('bassApproach', () => (chordBarsLeft <= 0 && last && !isStrongBeat(last.beat) && !changeAhead
      ? nextChordAhead() : null));
    if (target !== null) {
      last.midi = nearestTo(last, target);
      last.approach = true;
    }

    // A bass pattern takes the place of the whole groove, and a walked chord
    // that of either.
    events = patternEvents(tonesAt) ?? events;
    // The chords that are walked take the place of the groove under them.
    const walked = plan.walk ? walkedEvents(plan.walk) : null;
    if (walked) {
      events = [...events.filter((event) => !walked.covers(event.beat)), ...walked.events]
        .sort((a, b) => a.beat - b.beat);
    }

    // A held step slurs into the next one on a mono track; anything shorter
    // stops where its gate says and leaves the gap the groove asked for.
    const legato = params.tracks.bass.mono ? 1.02 : 0.95;
    events.forEach((event, i) => {
      const next = i + 1 < events.length ? events[i + 1].beat : bar.beats;
      const gate = clamp(event.gate ?? 0.9, event.source === 'pattern' ? 0.03 : 0.12, 1);
      const at = swung(event.beat, 'bass');
      const spanBeats = swung(next, 'bass') - at;
      queueBass(event.beat, at, event.nudge, (spb) => {
        const span = spanBeats * spb;
        // The floor is the shortest note worth playing, NOT a flat 0.1 s: a
        // fixed floor is longer than a clipped sixteenth at anything above a
        // slow tempo, so every short note in the line came out the same length
        // whatever its gate said, and the staccato/held mix the groove had
        // chosen never reached the ear. Capped at the span so it can never
        // stretch a note past its slot.
        const floor = Math.min(BASS_MIN_NOTE, span * 0.6);
        return Math.max(floor, span * (gate >= 0.95 ? legato : gate));
      }, {
        midi: event.midi,
        velocity: event.velocity,
        source: event.source ?? (event.approach ? 'approach' : `groove-${event.tone === 'fifth' || event.tone === 'octave' ? event.tone : 'root'}`),
      });
    });
    if (!events.length && barChords) {
      // Under harmony.beats it owes every CHORD its root, each ending with
      // its own chord, so no root rings on under the chord after it.
      barChords.forEach((chord, i) => {
        // The pocket is drawn HERE, at the plan, in the order it always was.
        const nudge = bassPocketFor();
        const beats = barChordBeats(i, 'bass');
        queueBass(chord.beat, swung(chord.beat, 'bass'), nudge, (spb) => beats * spb * 0.95, {
          midi: tonesAt(chord.beat).root,
          velocity: 0.8,
          source: 'owed-root',
        });
      });
    } else if (!events.length) {
      // A pattern that emptied itself still owes the bar its root — in the
      // line's own pocket, like every other note it plays.
      queueBass(0, 0, bassPocketFor(), (spb) => bar.beats * spb * 0.95, {
        midi: root,
        velocity: 0.8,
        source: 'owed-root',
      });
    }
  }

  /**
   * The degrees a manual grid draws on: this bar's development of the cell, so
   * a user-sequenced rhythm still hears the tune argue with itself. A melody
   * with no cell yet falls back to the chord tones — the grid is about rhythm,
   * so it must never run out of notes to place.
   */
  function manualDegrees() {
    if (!motif || !motif.steps.length) return [0, 2, 4];
    return developMotif(motif, phraseOp(), {
      beatsPerBar: beatsPerBar(metreAt(params.timeSignature, currentBarNumber)),
      scaleLength: scale().length,
      rng,
    }).steps;
  }

  /** Manual melody: the grid gates when, the motif still supplies the pitches. */
  function planMelodyManual() {
    const lane = sequencerFor('melody').steps;
    const slots = trackSlots('melody');
    const stepBeats = trackStepBeats('melody');
    const degrees = manualDegrees();
    const sounded = new Map();
    let notes = [];
    let taken = 0;
    for (let i = 0; i < slots; i++) {
      const step = lane[i];
      if (!step.on) continue;
      const prob = groupedProb(sounded, step, effectiveProb('melody', `step.${i}`, step.prob));
      const fires = rng() < prob;
      if (step.group !== undefined) sounded.set(step.group, fires);
      if (!fires) continue;
      const stray = dissonanceDraw('melody');
      const degree = degrees[taken++ % degrees.length];
      notes.push({
        index: i,
        beat: i * stepBeats,
        degree: stray && !stray.chromatic ? degree + stray.dir : degree,
        bend: stray && stray.chromatic ? stray.dir : 0,
        // v0.0.109: a pinned step is the user's stated note, verbatim.
        pinned: Number.isFinite(step.midi) ? step.midi : null,
        duration: 1,
        gate: step.gate,
        velocity: between(step.vmin, step.vmax, rng) * velocityJitter('melody'),
        pan: between(-0.25, 0.25, rng) + panSpread('melody'),
        octave: octaveWander('melody'),
        nudge: timingNudge('melody'),
      });
    }
    notes = mergeTies(notes, lane, slots);
    // v0.0.143 (his 119): as long as what is drawn — the slots the note spans,
    // scaled by its gate if it names one. This used to leave an un-gated step at
    // the flat beat it was born with, so a four-slot tie at sixteenths came to
    // the same beat and the merge was inaudible.
    for (const note of notes) note.duration = drawnSpan(note, stepBeats);
    // The cadence rule applies whoever owns the rhythm: the last note of a
    // phrase, or of a section, lands on a chord tone.
    const last = notes[notes.length - 1];
    if (last && last.pinned == null && (phraseBar === PHRASE_BARS - 1 || sectionEndsThisBar())) {
      last.degree = nearestChordTone(last.degree, scale().length, triadSteps(chordAtBeat(last.beat)));
      last.octave = 0;
      last.source = 'cadence';
    }
    // The pitches came off the cell even though the rhythm is the user's grid.
    return { motifDerived: Boolean(motif) && notes.length > 0, notes };
  }

  /**
   * Which development this bar of the phrase states. Bar 0 is always the
   * statement — a listener cannot learn a cell that never comes back plain —
   * and the last bar of a phrase stays close to it so the cadence is
   * recognisable. The middle is where the piece argues with itself, and
   * repetition decides how hard.
   */
  function phraseOp() {
    if (phraseBar === 0) return 'repeat';
    // Before the piece has loosened up the cell mostly comes back as it was.
    const loose = loosened();
    if (loose < 1 && rng() >= loose) return 'repeat';
    return motifOp();
  }

  /** A development of the cell, by the motif rule's pool or the engine's own mix. */
  function motifOp() {
    // The motif rule's Pool, when it names one, is the whole development
    // policy for bars 1.. of the phrase (bar 0 stays the statement): by
    // weight, or the next op in turn; an empty pool states the cell plain.
    const rule = motifRuleFor();
    if (rule && rule.pool) {
      const pool = rule.pool;
      if (!pool.length) return 'repeat';
      if (rule.order === 'turn') return pool[(phraseBar - 1) % pool.length].id;
      const sum = pool.reduce((acc, entry) => acc + entry.weight, 0);
      let left = rng() * sum;
      for (const entry of pool) {
        left -= entry.weight;
        if (left <= 1e-12) return entry.id;
      }
      return pool[pool.length - 1].id;
    }
    if (phraseBar === PHRASE_BARS - 1) return rng() < 0.55 + params.repetition * 0.3 ? 'repeat' : 'transpose';
    const weights = defaultMotifOpWeights(params.repetition, params.complexity);
    const total = weights.reduce((sum, [, weight]) => sum + weight, 0);
    let r = rng() * total;
    for (const [op, weight] of weights) {
      r -= weight;
      if (r <= 0) return op;
    }
    return 'repeat';
  }

  /** Whether the bar being planned is the last of its section. */
  function sectionEndsThisBar() {
    const preset = resolveStructure(params.structure, params.complexity, params.customStructure);
    const next = sectionAtBar(preset, structureBar + 1, params.customStructure);
    return next.label !== currentSection.label;
  }

  const emptyMelodyPlan = () => ({ motifDerived: false, notes: [] });

  /**
   * Call and response (v14): every other phrase, the bar that answers the
   * statement is played by ANOTHER instrument — the same cell, the same
   * rhythm, a different voice, so the tune sounds like two players trading
   * rather than one player talking. Deliberately subtle: one bar in eight, and
   * only in auto, with both instruments already sounding and neither being
   * hand-sequenced (a user's own grid is not the engine's to reassign).
   */
  function responderTrack() {
    if (params.tracks.melody.state !== 'auto' || !isActive('melody') || isManual('melody')) return null;
    if (phraseBar !== PHRASE_BARS - 1 || motifPhrase % 2 === 0) return null;
    if (params.tracks.arp.state === 'off' || !isActive('arp') || isManual('arp')) return null;
    return 'arp';
  }

  /**
   * One octave transposition for the WHOLE bar, chosen so the cell sits inside
   * the register band. Folding note by note would keep every note in range and
   * destroy the tune doing it: a rising cell whose top note wrapped would come
   * out as a rising pair and a plunge. Moving the cell bodily keeps its
   * contour, which is the half of a motif an ear actually remembers.
   */
  /** The melody's own scale in semitones, or null where it follows the chords. */
  const melodyScale = () => params.tracks.melody.scaleCents?.map((cents) => cents / 100) ?? null;

  /** A melody note's pitch in octave 4: its step from the chord, or in the melody's own scale. */
  const melodyMidi = (note) => (note.own ? scaleDegreeToMidi(note.degree, note.own, bar.rootPc, 4)
    : scaleDegreeToMidi(chordAtBeat(note.beat).degree + note.degree, scaleAtBeat(note.beat), bar.rootPc, 4));

  /**
   * The lead and the bass take notice of each other, as far as each one's
   * Listens says (listening.js). Both have written their bar by now and neither
   * has played it. The draws are the bar's own, so a repeat hears what it heard.
   */
  function hearEachOther() {
    const ofLead = params.tracks.melody.listens ?? 0;
    const ofBass = params.tracks.bass.walkingListens ?? 0;
    if (!(ofLead > 0 || ofBass > 0) || !bassQueue.length || !players) return;
    const written = JSON.stringify([bassQueue.map(({ note }) => note.midi), melodyPlan.notes.map(({ beat, degree }) => [beat, degree])]);
    const atOf = (entry) => bar.starts[entry.pulse] + entry.offset;
    if (ofLead > 0 && !isManual('melody')) {
      const starts = new Set((barChords ?? (currentBarNumber === chordStartBar ? [{ beat: 0 }] : [])).map(({ beat }) => beat));
      const steps = scale().length;
      let landed = false;
      const notes = players.leadHears({
        notes: melodyPlan.notes.map((note) => ({ ...note, at: swung(note.beat, 'melody'), secPerBeat: bar.secPerBeat })),
        // A bass note holds the ear until the next: not its ring, which is its sound's.
        bass: bassQueue.map((entry) => ({ at: atOf(entry), midi: entry.note.midi, nudge: entry.nudge }))
          .sort((a, b) => a.at - b.at).map((b, i, all) => ({ ...b, until: Math.min(all[i + 1]?.at ?? Infinity, b.at + 2) })),
        amount: ofLead,
        random: seededStream(walkHash('lead hears', written)),
        pitch: (note) => melodyMidi(note) + (note.bend ?? 0),
        home: (note) => (note.own ? nearestToneIn(note.own, note.degree, chordAtBeat(note.beat))
          : nearestChordTone(note.degree, steps, triadSteps(chordAtBeat(note.beat)))),
        // The first note in the first beat of a chord.
        changes: (beat) => {
          const from = [...starts].find((start) => beat >= start && beat < start + 1);
          if (from === undefined || landed === from) return false;
          landed = from;
          return true;
        },
      });
      melodyPlan = { ...melodyPlan, notes };
    }
    // A lead that has not come in yet leaves no gap to answer.
    if (ofBass > 0 && !isManual('bass') && isActive('melody')) {
      const line = bassQueue.map((entry) => ({ entry, at: atOf(entry), midi: entry.note.midi, velocity: entry.note.velocity, source: entry.note.source }))
        .sort((a, b) => a.at - b.at);
      const heard = players.bassHears({
        answers: loosened(),
        line,
        lead: melodyPlan.notes.map((note) => swung(note.beat, 'melody')),
        amount: ofBass,
        random: seededStream(walkHash('bass hears', written)),
      });
      bassQueue = heard.line.map(({ entry, velocity }) => ({ ...entry, note: { ...entry.note, velocity: clamp(velocity, 0.05, 1) } }));
      for (const { before, midi, velocity } of heard.answers) {
        const beat = before.entry.beat - 0.5;
        const at = swung(beat, 'bass');
        queueBass(beat, at, before.entry.nudge, (spb) => 0.6 * (before.at - at) * spb, { midi, velocity: clamp(velocity, 0.05, 1), source: 'walk-answer' });
      }
    }
  }

  /** The step of `scale` nearest `step` within a quarter tone of a note of `chord`: where such a phrase ends. */
  function nearestToneIn(scale, step, chord) {
    const tones = [0, 2, 4, 6].map((up) => scaleDegreeToMidi(chord.degree + up, scaleOf(chord, bar.mode, bar.scale), bar.rootPc, 4));
    const apart = (a, b) => Math.abs(((((a - b) % 12) + 18) % 12) - 6);
    for (let away = 0; away < scale.length; away += 1) {
      for (const at of [step - away, step + away]) {
        if (tones.some((tone) => apart(tone, scaleDegreeToMidi(at, scale, bar.rootPc, 4)) < 0.5)) return at;
      }
    }
    return step;
  }

  function melodyOctave(plan) {
    if (!plan.notes.length) return 0;
    const centre = scaleDegreeToMidi(0, bar.scale, bar.rootPc, 4);
    let lo = Infinity;
    let hi = -Infinity;
    for (const note of plan.notes) {
      const midi = melodyMidi(note);
      if (midi < lo) lo = midi;
      if (midi > hi) hi = midi;
    }
    let best = 0;
    let cost = Infinity;
    for (let shift = -3; shift <= 3; shift++) {
      // How far outside the band the cell would hang, either end.
      const over = Math.max(0, centre - MELODY_BAND - (lo + shift * 12))
        + Math.max(0, (hi + shift * 12) - centre - MELODY_BAND);
      // Ties go to the smaller move, and to staying put over moving at all.
      if (over < cost || (over === cost && Math.abs(shift) < Math.abs(best))) {
        cost = over;
        best = shift;
      }
    }
    return best;
  }

  /** The last bar of this phrase that is sung. A tune that came in part way through one sings what was left of it. */
  function lastSungBar() {
    const { restBars = 0, entersAt } = params.tracks.melody;
    return PHRASE_BARS - 1 - (entersAt > currentBarNumber - phraseBar ? 0 : restBars);
  }

  /**
   * One bar of the melody: a development of the cell, with its own breathing.
   * Degrees stay RELATIVE to the chord, so a held bar keeps tracking the hook
   * and a transposition genuinely lands on the chord under it.
   */
  function planMelody(intensity) {
    if (isManual('melody')) return planMelodyManual();
    if (params.tracks.melody.phraseForm && players && motif) return planLead(intensity);
    const lastSung = lastSungBar();
    if (!motif || phraseBar > lastSung) return emptyMelodyPlan();
    const op = phraseOp();
    const spread = trackRandomness('melody');
    // v21 density thins or thickens the line the only two ways a motif can
    // stand: bars it sits out, and ornaments over the bars it plays.
    const density = trackDensity('melody');
    // Phrase breathing: a bar the melody sits out. Only ever mid-phrase — the
    // statement and the cadence are the two bars the phrase is made of.
    // Energy's top (owner item 80, "all instruments would be in, and showing
    // off"): from 0.85 the rest chance shrinks to nothing at full. The draw is
    // still made, so no stream moves; at or below 0.85 the factor is exactly 1.
    // A bar only Energy's top keeps in plays from a stream of its own, seeded
    // by that same draw: its notes used to draw from the piece's rng, so every
    // pad voicing after it changed too (Lofi's pad: 0.060 minor seconds a
    // strike without the extra bars, 0.093 with them).
    if (phraseBar > 0 && phraseBar < lastSung) {
      const roll = rng();
      const chance = clamp((0.1 + spread * 0.18) * (1 - intensity * 0.6) / Math.max(density, 0.05), 0, 1);
      if (spread > 0 && roll < chance * (1 - energyTopOpen(params.complexity))) return emptyMelodyPlan();
      if (spread > 0 && roll < chance) {
        return withStream(seededStream(Math.floor(roll * 4294967296)), () => planMelodyCell(op, intensity, spread, density));
      }
    }
    return planMelodyCell(op, intensity, spread, density);
  }

  let leadLast = null; // the step the phrase's last bar ended on,
  let leadOctave = 0;  // and the octave the phrase is sung in
  /** Where the bar stands in a phrase form: its phrase's place, letter, and the bar of it. */
  function formAt() {
    const form = params.tracks.melody.phraseForm;
    const at = Math.floor((currentBarNumber - introBars()) / PHRASE_BARS);
    const place = ending ? form.length - 1 : ((at % form.length) + form.length) % form.length;
    return { place, letter: form[place], closes: place === form.length - 1, again: form.indexOf(form[place]) < place };
  }

  /** A bar of a melody in phrases: lead-line.js writes it, and this is how it is played. */
  function planLead(intensity) {
    const { letter, closes, again } = formAt();
    const barBeats = beatsPerBar(metreAt(params.timeSignature, currentBarNumber));
    const own = melodyScale() ?? bar.scale;
    const sung = PHRASE_BARS - (params.tracks.melody.restBars ?? 0);
    const spread = trackRandomness('melody');
    // A phrase said again is now and then turned a little, as the cell is in any melody.
    const op = phraseBar % 2 === 0 && phraseBar < sung && again && rng() < spread * 1.5 ? motifOp() : 'repeat';
    const notes = players.leadBar({
      cell: developMotif(motif, op, { beatsPerBar: barBeats, scaleLength: own.length, rng }),
      letter, closes, sung, k: phraseBar, last: leadLast, scale: own, beats: barBeats,
      leans: clamp((params.tracks.melody.leansIn ?? 0) * trackDensity('melody'), 0, 1),
      random: seededStream(walkHash('lead', motifKey(motif), letter, phraseBar)),
      chord: (beat) => {
        const chord = chordAtBeat(beat);
        const seventh = chord.extension > (chord.written ? -1 : 0);
        const tones = (seventh ? [0, 2, 4, 6] : [0, 2, 4])
          .map((up) => scaleDegreeToMidi(chord.degree + up, scaleOf(chord, bar.mode, bar.scale), 0, 4) % 12);
        return { tones, root: tones[0] };
      },
    }).map(({ beat, step, length, role }) => {
      const stray = role === 'main' ? dissonanceDraw('melody') : 0;
      return {
        beat,
        degree: stray && !stray.chromatic ? step + stray.dir : step,
        bend: stray && stray.chromatic ? stray.dir : 0,
        duration: length,
        // The first note says where the idea starts; a note leaned on is half a note.
        velocity: (role === 'lean' ? 0.48 : role === 'end' ? 0.7 : beat === 0 ? 0.76 : 0.64) * (0.75 + intensity * 0.3) * velocityJitter('melody'),
        pan: between(-0.25, 0.25, rng) + panSpread('melody'),
        nudge: timingNudge('melody'),
        own,
        source: role === 'lean' ? 'grace' : role === 'end' ? 'cadence' : stray ? 'lean' : 'motif',
        sure: !stray,
      };
    });
    if (notes.length) leadLast = notes.at(-1).degree;
    if (phraseBar === 0) leadOctave = octaveWander('melody');
    return { motifDerived: notes.length > 0, notes, octave: leadOctave, op };
  }

  /** The bar planMelody decided to play: its development, ornaments and leans. */
  function planMelodyCell(op, intensity, spread, density) {
    const barBeats = beatsPerBar(metreAt(params.timeSignature, currentBarNumber));
    const own = melodyScale();
    const scaleLength = own ? own.length : scale().length;

    const cell = developMotif(motif, op, { beatsPerBar: barBeats, scaleLength, rng });
    // A tune that takes its cells from the bass moves with the chords as the
    // bass does: the whole cell goes to where it starts on a note of the chord.
    if (params.tracks.melody.fromBass > 0) {
      const chord = chordAtBeat(cell.beats[0]);
      const home = own ? nearestToneIn(own, cell.steps[0], chord) : nearestChordTone(cell.steps[0], scaleLength, triadSteps(chord));
      const [start] = cell.steps;
      cell.steps = cell.steps.map((step) => step + home - start);
    }
    // A calm section shortens the cell from its tail rather than punching holes
    // through it: the head of a motif is what makes the motif recognisable.
    const keep = intensity >= 0.5 || cell.beats.length <= 3
      ? cell.beats.length
      : cell.beats.length - 1;
    const cadence = phraseBar === lastSungBar() || sectionEndsThisBar();
    // At randomness 0 the bar is a hold: the cell is stated undecorated.
    const ornamentChance = spread > 0
      ? clamp(params.complexity * 0.3 * (0.4 + spread) * density, 0, 1) : 0;
    // vary.pitch moves the WHOLE cell an octave, once per bar, never one note
    // of it: a register jump inside a motif is heard as a wrong note, because
    // the contour is most of what the ear is holding on to.
    const octave = octaveWander('melody');

    const notes = [];
    for (let i = 0; i < keep; i++) {
      const beat = cell.beats[i];
      const last = i === keep - 1;
      // A cadence lands on a chord tone: that is what makes an ending sound
      // like one, whether it ends a phrase or a section.
      const degree = last && cadence && own ? nearestToneIn(own, cell.steps[i], chordAtBeat(beat))
        : last && cadence ? nearestChordTone(cell.steps[i], scaleLength, triadSteps(chordAtBeat(beat))) : cell.steps[i];
      const room = i === 0 ? beat : beat - cell.beats[i - 1];
      if (i > 0 && room >= 0.5 && rng() < ornamentChance) {
        // A grace note leaning into the beat. Ornament, not motif: it decorates
        // the cell without displacing any of it.
        notes.push({
          beat: beat - 0.25,
          degree: degree + (rng() < 0.5 ? -1 : 1),
          duration: 0.25,
          velocity: 0.4 * velocityJitter('melody'),
          pan: between(-0.25, 0.25, rng) + panSpread('melody'),
          octave: 0,
          nudge: timingNudge('melody'),
          source: 'grace',
        });
      }
      // Dissonance (v14): a note may lean off the chord — a step inside the
      // mode at low settings, a borrowed semitone at high ones. Never the
      // cadence note, which is what tells the ear the phrase has landed.
      const stray = last && cadence ? 0 : dissonanceDraw('melody');
      notes.push({
        beat,
        degree: stray && !stray.chromatic ? degree + stray.dir : degree,
        bend: stray && stray.chromatic ? stray.dir : 0,
        // The head of the cell is accented every time it comes round: the ear
        // has to be told where the idea starts.
        duration: last && cadence ? Math.max(cell.lengths[i], 1) : cell.lengths[i],
        velocity: (i === 0 ? 0.78 : 0.6) * (0.75 + intensity * 0.3) * velocityJitter('melody'),
        pan: between(-0.25, 0.25, rng) + panSpread('melody'),
        nudge: timingNudge('melody'),
        // Telemetry only (v0.0.242): which decision this note is.
        source: last && cadence ? 'cadence' : stray ? 'lean' : 'motif',
      });
    }
    if (own) for (const note of notes) note.own = own;
    return { motifDerived: notes.length > 0, notes, octave, op };
  }

  /**
   * v0.0.262: a texture line written onto its opt-in grid. The grid's steps
   * decide the onsets — exactly those, nothing drifting in between — and the
   * pitch comes from the harmony the way every other tuned grid's does (the
   * chord under the step, root/third/fifth in turn), or is the typed note
   * verbatim where a step pins one. Same event shape as the drift plan, so
   * one scheduler plays both; `grid` marks which law the pitch follows.
   */
  const TEXTURE_GRID_DEGREES = Object.freeze([0, 2, 4]);

  function planTextureGrid() {
    const lane = sequencerFor('texture').steps;
    const slots = trackSlots('texture');
    const stepBeats = trackStepBeats('texture');
    const sounded = new Map();
    let notes = [];
    let taken = 0;
    for (let i = 0; i < slots; i++) {
      const step = lane[i];
      if (!step || !step.on) continue;
      const prob = groupedProb(sounded, step, effectiveProb('texture', `step.${i}`, step.prob));
      const fires = rng() < prob;
      if (step.group !== undefined) sounded.set(step.group, fires);
      if (!fires) continue;
      const stray = dissonanceDraw('texture');
      const degree = TEXTURE_GRID_DEGREES[taken++ % TEXTURE_GRID_DEGREES.length];
      notes.push({
        index: i,
        beat: i * stepBeats,
        pinned: Number.isFinite(step.midi) ? step.midi : null,
        degree: stray && !stray.chromatic ? degree + stray.dir : degree,
        bend: stray && stray.chromatic ? stray.dir : 0,
        gate: step.gate,
        velocity: between(step.vmin, step.vmax, rng) * velocityJitter('texture'),
        pan: between(-0.8, 0.8, rng) + panSpread('texture'),
        octave: octaveWander('texture'),
        nudge: timingNudge('texture'),
      });
    }
    notes = mergeTies(notes, lane, slots);
    return notes.map((note) => {
      const pulse = pulseAtBeat(note.beat);
      return {
        grid: true,
        index: note.index,
        beat: note.beat,
        pulse,
        offset: note.beat - bar.starts[pulse],
        beats: drawnSpan(note, stepBeats),
        pinned: note.pinned,
        degree: note.degree,
        bend: note.bend,
        velocity: note.velocity,
        pan: note.pan,
        octave: note.octave,
        nudge: note.nudge,
      };
    });
  }

  /** Texture is pure drift: scale degrees rather than chord tones, one draw per pulse. */
  function planTexture(intensity) {
    // v0.0.262: a written grid, in manual mode, is the texture's whole
    // material. Without one (or under auto) not a line below changes — that
    // is the byte-identity guarantee for every piece that has no grid.
    if (isManual('texture')) return planTextureGrid();
    const chance = clamp(
      (0.05 + params.complexity * 0.3) * (0.5 + intensity) * trackDensity('texture'), 0, 1,
    );
    // 2026-12-18: a continuous texture (TEXTURE_CALM_BELOW) plays every pulse
    // that would otherwise start with nothing of it left sounding, and is
    // quieter, not sparser, at low Energy. Every draw below is made exactly as
    // for a drifting one; only which pulses sound, where an owed note starts
    // and how loud it is differ.
    const continuous = params.tracks.texture.continuous === true;
    const calm = continuous ? textureCalmScale(params.complexity) : 1;
    const events = [];
    for (let index = 0; index < bar.pulses.length; index++) {
      const drawn = rng() < chance;
      const pulseAt = currentBarTime + (bar.starts[index] ?? 0) * bar.secPerBeat;
      const owed = continuous && !drawn
        && textureCoverEnd < pulseAt + bar.pulses[index] * bar.secPerBeat;
      if (!drawn && !owed) continue;
      const stray = dissonanceDraw('texture');
      const event = {
        pulse: index,
        degree: Math.floor(rng() * bar.scale.length * 2) + (stray && !stray.chromatic ? stray.dir : 0),
        bend: stray && stray.chromatic ? stray.dir : 0,
        offset: rng() * bar.pulses[index],
        duration: between(3, 6, rng),
        velocity: between(0.3, 0.6, rng) * velocityJitter('texture') * calm,
        pan: between(-0.8, 0.8, rng) + panSpread('texture'),
        octave: octaveWander('texture'),
        nudge: timingNudge('texture'),
      };
      if (continuous) {
        // A note that would start after the bed has stopped starts on its
        // pulse instead, so no gap opens before it.
        if (owed || textureCoverEnd < pulseAt + event.offset * bar.secPerBeat) event.offset = 0;
        textureCoverEnd = Math.max(textureCoverEnd,
          pulseAt + event.offset * bar.secPerBeat + event.duration);
      }
      events.push(event);
    }
    return events;
  }

  /**
   * v0.0.201: the arp readout for getResolved() — owner ruling 2026-09-25,
   * "auto writes its choice into Now". Complexity-derived under auto, via the
   * same pure autoArpSettings() effectiveArp() calls, so the readout can never
   * drift from what the bar actually plays; the manual params verbatim
   * otherwise. Reads state only — no rng, so polling it can never perturb
   * playback (unlike effectiveArp, which may reroll the auto step mask).
   */
  function resolvedArpSettings() {
    if (params.arp.mode === 'manual') {
      return {
        pattern: params.arp.pattern,
        rate: params.arp.rate,
        octaves: params.arp.octaves,
        density: trackDensity('arp'),
        auto: false,
      };
    }
    const auto = autoArpSettings(params.complexity);
    return {
      pattern: auto.pattern,
      rate: auto.rate,
      octaves: auto.octaves,
      density: auto.density,
      auto: true,
    };
  }

  const arpGate = () => resolveRange('arp', 'gate', params.arp.gate);

  /** Manual arp settings verbatim, or the complexity-derived auto ones. */
  function effectiveArp(intensity, needMask) {
    if (params.arp.mode === 'manual') return typeof params.arp.gate === 'object' ? { ...params.arp, gate: arpGate() } : params.arp;
    const auto = autoArpSettings(params.complexity);
    const density = clamp(auto.density * (0.45 + intensity * 0.8) * trackDensity('arp'), 0, 1);
    // The sequencer lane replaces the mask outright in manual mode, so there is
    // nothing to draw for and no rng to spend.
    if (!needMask) return { ...auto, gate: arpGate(), steps: null };
    // Repetition decides how often the auto step mask is rewritten — unless the
    // arp is sitting at randomness 0, where the mask it has is the mask it keeps.
    const reroll = rng() > params.repetition && !isFrozenTrack('arp');
    // The dials as STORED, not as walked: a ranged Density with randomness
    // above 0 walks every bar, and comparing the walked value redrew the mask
    // every bar — Repetition 1 kept nothing (2026-11-06 review).
    // Complexity too (review of v0.0.312): a SPREAD Complexity writes its
    // walked number into params.complexity every bar, so the stored span is
    // what the dial says.
    const spread = params.spans && params.spans.complexity;
    const key = `${spread ? JSON.stringify(spread) : params.complexity}|${JSON.stringify(params.tracks.arp.density ?? null)}`;
    const dialsMoved = autoArpKey !== null && key !== autoArpKey && !isFrozenTrack('arp');
    if (!autoArpSteps || reroll || dialsMoved) {
      autoArpKey = key;
      autoArpSteps = new Array(ARP_STEP_COUNT);
      for (let i = 0; i < ARP_STEP_COUNT; i++) {
        const weight = i % 4 === 0 ? 0.35 : i % 2 === 0 ? 0.15 : 0;
        autoArpSteps[i] = rng() < clamp(density + weight, 0, 1);
      }
      // A stock genre keeps this one mask for the whole performance (Repetition
      // 1), so a sparse draw that left every slot of the bar empty silenced an
      // arp that was On from the first bar to the last. It keeps its downbeat.
      // No draw is added, so no other piece moves.
      const slots = Math.max(1, Math.round((bar?.beats ?? 4) / (ARP_RATES[auto.rate] ?? 0.5)));
      if (density > 0 && !autoArpSteps.slice(0, slots).some(Boolean)) autoArpSteps[0] = true;
    }
    return { ...auto, gate: arpGate(), steps: autoArpSteps };
  }

  let arpLaneAt = null; // the last lane moved to Auto's Rate, and where it came from

  /**
   * The arp's written lane as this bar plays it: `{ steps, origin(slot) }`. It
   * is counted in the stored Rate, so while Auto plays another one each step
   * goes to the slot at its own place in the bar, as a Rate chosen by hand
   * sends it. Read slot for slot, a beat drawn at an eighth's Rate played in
   * the first half of the bar whenever Auto moved to sixteenths.
   */
  function arpLaneFor(rate) {
    const sequencer = sequencerFor('arp');
    const written = params.arp.rate;
    if (rate === written) return { steps: sequencer.steps, origin: (slot) => slot };
    const metre = metreAt(params.timeSignature, currentBarNumber);
    const was = arpLaneAt;
    if (!was || was.sequencer !== sequencer || was.written !== written || was.rate !== rate || was.metre !== metre) {
      const origins = [];
      const steps = regridArpSequencers([sequencer], written, rate, metre, origins)[0].steps
        .map((step) => sanitiseStep(step, SILENT_STEP)); // its cleared fields absent, as a stored lane's are
      arpLaneAt = { sequencer, written, rate, metre, steps, origin: (slot) => origins[slot] ?? slot };
    }
    return arpLaneAt;
  }

  /**
   * Grid positions for one bar of arpeggio. Swing-free by construction. Steps
   * carry an INDEX into the arp sequence rather than a MIDI note, and a gate in
   * beats rather than seconds, so a frozen plan re-derives against the current
   * chord and tempo when hold replays it.
   */
  function planArp(intensity) {
    // Ruling 9a: the arp lane is indexed by arp step within the bar at the
    // CURRENT rate — not by sixteenth like the other sequenced tracks — so it
    // replaces the old 16-boolean mask one slot for one slot.
    const manual = isManual('arp');
    const cfg = effectiveArp(intensity, !manual);
    const stepBeats = ARP_RATES[cfg.rate] ?? 0.5;
    const { steps: lane, origin } = manual ? arpLaneFor(cfg.rate) : { steps: null, origin: null };
    const laneLength = manual ? arpLaneLength(metreAt(params.timeSignature, currentBarNumber), cfg.rate) : 0;
    const sequence = buildArpSequence(chordMidis(4, 4), cfg.pattern, cfg.octaves);
    if (!sequence.length) return null;
    // v0.0.217: stepBeats rides on the plan for the phase copy, which needs
    // the figure's length in beats (a frozen plan replays at its own rate).
    const plan = { pattern: cfg.pattern, octaves: cfg.octaves, stepBeats, steps: [] };
    let steps = 0;
    const sounded = new Map();
    // The step grid is bar-anchored: step 0 realigns to every barline. A phase
    // carried across bars rotates the pattern in any metre where a bar is not a
    // whole number of mask cycles (repro'd at 1/8T: offsets drifted 0, 12, 8,
    // 4). arpCursor is deliberately NOT reset, so the note sequence itself
    // stays continuous for melodic flow.
    for (let beat = 0; beat < bar.beats - 1e-6; beat += stepBeats) {
      const index = steps;
      steps += 1;
      let velocity;
      let gate;
      if (manual) {
        // Slots past the lane length belong to no arp step in this metre.
        if (index >= laneLength) continue;
        const step = lane[index];
        if (!step.on) continue;
        gate = step.gate;
        const prob = groupedProb(sounded, step, effectiveProb('arp', `step.${origin(index)}`, step.prob));
        const fires = rng() < prob;
        if (step.group !== undefined) sounded.set(step.group, fires);
        if (!fires) continue;
        velocity = between(step.vmin, step.vmax, rng) * velocityJitter('arp');
      } else {
        const maskIndex = index % ARP_STEP_COUNT;
        if (!cfg.steps[maskIndex]) continue;
        const accent = maskIndex % 4 === 0;
        velocity = ((accent ? 0.62 : 0.45) * (0.6 + intensity * 0.55) + rng() * 0.08)
          * velocityJitter('arp');
      }
      const seqIndex = cfg.pattern === 'random'
        ? Math.floor(rng() * sequence.length) % sequence.length
        : (arpCursor + index) % sequence.length;
      plan.steps.push({
        index,
        beat,
        seqIndex,
        gate,
        gateBeats: stepBeats * (gate ?? cfg.gate),
        velocity: clamp(velocity, 0.05, 1),
        pan: ((((index % 4)) - 1.5) / 1.5) * 0.3 + panSpread('arp'),
        octave: octaveWander('arp'),
        nudge: timingNudge('arp'),
      });
    }
    if (manual) {
      // A tied arp step holds through the slot it merges with instead of
      // re-plucking it, so the gate grows by exactly the slots it swallowed —
      // or, where the step names its own gate, that gate scales the whole
      // merged span, tie first.
      plan.steps = mergeTies(plan.steps, lane, laneLength);
      for (const step of plan.steps) {
        if (step.gate !== undefined) {
          step.gateBeats = gatedSpan(step, step.gate, stepBeats);
        } else if (step.slots > 1) {
          step.gateBeats = stepBeats * (step.slots - 1 + cfg.gate);
        }
      }
    }
    arpCursor = (arpCursor + steps) % sequence.length;
    return plan;
  }

  /** v0.0.228: the arp's additive settings, or null when it has none. */
  function arpAdditiveSettings() {
    const a = params.arp && params.arp.additive;
    return a && Number(a.every) >= 1 ? a : null;
  }

  /**
   * v0.0.228 — the additive process's bar: map every grid slot of this bar's
   * arp plan to its place in the growing cell. Runs once per bar after the
   * arp is planned. Like phase, it is a clock rather than material — a held
   * or repeated plan still moves the process on — but it is the ARP's clock:
   * a bar the arp does not play (silent, or answering the melody) does not
   * count repetitions nobody heard. Off clears it, so turning it on starts
   * again from two notes.
   */
  function advanceArpAdditive() {
    const cfg = arpAdditiveSettings();
    if (!cfg) {
      arpAdditiveNext = null;
      arpAdditiveBar = null;
      return;
    }
    const length = arpPlan ? arpSequenceFor(arpPlan).length : 0;
    if (!length || !players) {
      arpAdditiveBar = null;
      return;
    }
    const stepBeats = arpPlan.stepBeats ?? ARP_RATES[params.arp.rate] ?? 0.5;
    // The same grid planArp walks, so slot i here is step.index i there.
    let slots = 0;
    for (let beat = 0; beat < bar.beats - 1e-6; beat += stepBeats) slots += 1;
    const start = arpAdditiveNext;
    const planned = players.planArpAdditive(start, slots, length, cfg.every, cfg.mode);
    arpAdditiveBar = {
      ...planned,
      length,
      startReps: start && start.stage === planned.stage[0] ? start.reps : 0,
    };
    arpAdditiveNext = planned.next;
  }

  /** v0.0.217: the arp's phase-copy offset in percent, or 0 when it has none. */
  function arpPhasePercent() {
    const phase = params.arp && Number(typeof params.arp.phase === 'object' ? resolveRange('arp', 'phase', params.arp.phase) : params.arp.phase);
    return Number.isFinite(phase) && phase > 0 ? phase : 0;
  }

  /**
   * v0.0.217 — where the phase copy stands for a lead step at `beat` of this
   * bar: `shift` whole steps behind in the figure (the copy plays the note the
   * lead played `shift` steps earlier) and `offset` beats late on top of that.
   * The lag wraps at the figure's length — `length` steps of `stepBeats` — and
   * at the wrap the copy is back in unison. Continuous across every step
   * boundary: an offset of a whole step at shift n IS shift n+1 at offset 0.
   */
  function arpPhasePosition(beat, stepBeats, length) {
    const lag = arpPhaseBarLag + (arpPhasePercent() / 100) * beat;
    const figure = length * stepBeats;
    const wrapped = ((lag % figure) + figure) % figure;
    let shift = Math.floor(wrapped / stepBeats + 1e-9);
    let offset = wrapped - shift * stepBeats;
    if (offset < 0) offset = 0;
    if (shift >= length) shift -= length;
    return { shift, offset };
  }

  /** The MIDI notes a frozen or fresh arp plan points at, in the current chord. */
  function arpSequenceFor(plan) {
    return buildArpSequence(chordMidis(4, 4), plan.pattern, plan.octaves);
  }

  /** A written chord as the harmony frame holds one. */
  const writtenFrameChord = (written) => ({ degree: written.degree, inversion: 0, extension: 0, written });

  /** This bar of the written ending or intro, and the one after it, or null. */
  function writtenBars() {
    if (ending) return { now: ending.bars[ending.at], next: ending.bars[ending.at + 1] };
    const { intro } = params.harmony;
    // The player's chords go before an intro's.
    if (!intro || jamChord !== null || currentBarNumber > 7) return null;
    const bars = chordBars(intro);
    return bars[currentBarNumber] ? { now: bars[currentBarNumber], next: bars[currentBarNumber + 1] } : null;
  }

  /** The bar of the ending or intro being played, as a harmony frame. */
  function writtenBarsFrame({ now, next }) {
    const chords = now.map((written, i) => ({ beat: (i * bar.beats) / now.length, ...writtenFrameChord(written) }));
    chordRest = 0;
    if (!next && !hook) establishHook(); // so the band knows where it is going
    return { fresh: true, ...chords[0], span: 1, chords };
  }

  /** How much longer a beat is than the tempo says: the ending slowing down. */
  function endingStretch(done) {
    return ending && ending.slows > 0 && ending.at === ending.bars.length - 2 ? 1 / (1 - ending.slows * done) : 1;
  }

  /**
   * The last chord of a written ending, struck once by everyone playing: the
   * chord on the pad (or the arp, or the melody, where the pad sits out), its
   * root in the bass and on top, and the kit's low and high drums.
   */
  function landEnding(time, hold) {
    const chord = writtenFrameChord(ending.bars[ending.at][0]);
    chordWritten = chord.written;
    chordDegree = chord.degree;
    const rootPc = pitchClass(params.root);
    const home = scaleDegreeToMidi(chordDegree, scale(), rootPc, 4);
    const strike = (track, midi, velocity, late = 0, pan = 0) => playNote(track, {
      midi, when: time + late, duration: hold, velocity, pan, source: 'closing',
    });
    const carrier = ['pad', 'arp', 'melody'].find((name) => isActive(name));
    if (carrier) {
      const midis = [...new Set(chordMidis(carrier === 'pad' ? 3 : 4, 4))];
      const apart = Math.max(params.tracks.pad.strum ?? 0, 12) / 1000;
      midis.forEach((midi, i) => strike(carrier, midi, 0.62, i * apart, (i / Math.max(1, midis.length - 1) - 0.5) * 0.5));
    }
    if (carrier !== 'melody' && isActive('melody')) strike('melody', home + 12 * melodyShift, 0.8);
    if (isActive('bass')) strike('bass', bassRoot(chord, rootPc), 0.9);
    if (isActive('percussion')) {
      for (const [kind, velocity, duration] of [['low', 0.9, 0.4], ['high', 0.7, 0.14]]) {
        playNote('percussion', { midi: null, freq: null, kind, lane: laneForKind(kind), when: time, duration, velocity });
      }
    }
  }

  /**
   * The tonic a written loop comes home to: major or minor as its own chord on
   * the tonic is (a blues in I7 ends on I), else as the mode's third is. Null
   * for a loop of the scale's chords.
   */
  function closingChord() {
    if (!loopWritten()) return null;
    const home = (hookBase ?? hook)?.written?.find((chord) => chord.root === 0);
    const third = (home && CHORD_QUALITIES[home.quality].tones[2]) ?? modeScale()[2];
    return { degree: 0, root: 0, quality: third === 3 ? 'm' : 'maj' };
  }

  /**
   * The closing bar: a root-position tonic triad on the pad and the tonic in
   * the bass, sustained under the outro fade. Every other track is silent from
   * here — the ending resolves, it does not keep decorating.
   */
  function scheduleClosingBar(time) {
    chordWritten = closingChord();
    chordDegree = 0;
    chordInversion = 0;
    chordExtension = 0;
    chordBarsLeft = 0;
    barChords = null;
    barPadPlan = null;
    barStabs = null;
    arpPlan = null;
    // The closing bar is pad and bass alone: a phase copy still owed from the
    // last bar is not sounded (it never started, so nothing is cut).
    arpPhaseCarry = [];
    percussionPlan = [];
    melodyPlan = emptyMelodyPlan();
    responder = null;
    texturePlan = [];
    motif = null;
    phraseBar = 0;
    const rootPc = pitchClass(params.root);
    const hold = Math.max(bar.duration, finishRequest ? finishRequest.fadeSeconds : FINISH_FADE);

    // The last chord's pad, struck for the bars its chord still had to run,
    // used to ring on under the closing tonic — F and A for 2.7 s over C–E–G
    // (2026-11-06 hunt: 516 pad notes over 216 finishes, 188 outside the
    // tonic). It is released at the closing bar — over a release, not the
    // 50 ms cancel: that was the chord the owner heard "cut out abruptly"
    // early in the fade (2026-12-15, Far Rain, whose closing triad takes 5 s
    // to arrive). Never longer than half the outro, so a short ending still
    // resolves before it is silent.
    releaseSoundingPad(time, Math.min(PAD_RELEASE, (finishRequest ? finishRequest.fadeSeconds : FINISH_FADE) / 2));

    if (ending) {
      landEnding(time, hold);
      return;
    }
    if (isActive('pad')) {
      const midis = [0, 2, 4].map((degree) => scaleDegreeToMidi(degree, scale(), rootPc, 3));
      const velocity = clamp(0.85 / Math.sqrt(midis.length), 0.15, 1);
      midis.forEach((midi, i) => {
        const spread = (i / (midis.length - 1) - 0.5) * 0.5;
        playNote('pad', { midi, when: time, duration: hold, velocity, pan: spread, source: 'closing' });
      });
    }
    if (isActive('bass')) {
      playNote('bass', {
        midi: bassRoot({ degree: 0, written: chordWritten }, rootPc),
        when: time,
        duration: hold,
        velocity: 0.75,
        source: 'closing',
      });
    }
  }

  let percussionBankBand = null; // complexity band the bank's patterns were drawn at

  function choosePercussion(intensity) {
    // AUDIT FIX: the bank is invalidated when Energy leaves the band its
    // patterns were drawn in — at high Repetition `reuse` fired almost every
    // bar, so the kit kept replaying old-density patterns and the Energy
    // dial was ignored for as long as the piece ran.
    const bandNow = Math.round(clamp(params.complexity, 0, 1) * 4) / 4;
    if (percussionBankBand !== bandNow) {
      percussionBank = [];
      percussionBankBand = bandNow;
    }
    const density = clamp(
      (0.15 + intensity * params.complexity * 1.2) * trackDensity('percussion'), 0, 1,
    );
    // At randomness 0 the bank never grows past the pattern in it, so reusing
    // it is a literal loop of the bar that is already playing.
    const reuse = rng() < params.repetition || isFrozenTrack('percussion');
    if (percussionBank.length && reuse) return pick(percussionBank, rng);
    const pattern = generatePercussionPattern({
      pulses: bar.pulses, density, rng, complexity: params.complexity,
    });
    percussionBank.push(pattern);
    if (percussionBank.length > 6) percussionBank.shift();
    return pattern;
  }

  /**
   * Low-frequency content stays centred — the engine already pins the low lane
   * to the middle — so only mid and high hits take a stereo placement.
   */
  function percussionPan(kind) {
    return kind === 'low' ? 0 : between(-0.6, 0.6, rng) + panSpread('percussion');
  }

  /**
   * Manual percussion: the kit's lanes on the sixteenth grid, each slot firing
   * against its own probability and velocity band. v21: a hit carries the lane
   * that struck it AND the voice kind that lane maps onto, so a user lane
   * sounds through a real drum voice while still being identifiable downstream.
   */
  function planPercussionManual() {
    const lanes = sequencerFor('percussion').steps;
    const slots = trackSlots('percussion');
    const stepBeats = trackStepBeats('percussion');
    const hits = [];
    for (const lane of percussionLanes()) {
      const steps = lanes[lane.id];
      if (!steps) continue;
      const sounded = new Map();
      let laneHits = [];
      for (let i = 0; i < slots; i++) {
        const step = steps[i];
        if (!step.on) continue;
        const prob = groupedProb(sounded, step,
          effectiveProb('percussion', `step.${lane.id}.${i}`, step.prob));
        const fires = rng() < prob;
        if (step.group !== undefined) sounded.set(step.group, fires);
        if (!fires) continue;
        const beat = i * stepBeats;
        const pulse = pulseAtBeat(beat);
        laneHits.push({
          index: i,
          pulse,
          offset: beat - bar.starts[pulse],
          grid: true,
          lane: lane.id,
          kind: lane.kind,
          velocity: between(step.vmin, step.vmax, rng) * velocityJitter('percussion'),
          pan: percussionPan(lane.kind),
          nudge: timingNudge('percussion'),
        });
      }
      // A tie on a drum lane swallows the hit it merges with: one longer stroke.
      laneHits = mergeTies(laneHits, steps, slots);
      // How long a tied stroke is, in beats: an open hat rings until its tie ends.
      for (const hit of laneHits) if (hit.slots > 1) hit.held = hit.slots * stepBeats;
      for (const hit of laneHits) hits.push(hit);
    }
    hits.sort((a, b) => a.pulse - b.pulse || a.offset - b.offset);
    return hits;
  }

  /** Banked patterns are shared between bars, so the jitter is applied per bar. */
  function planPercussion(intensity) {
    if (isManual('percussion')) return planPercussionManual();
    return choosePercussion(intensity).map((hit) => ({
      ...hit,
      // The generator thinks in voice kinds; the kit answers with the lane
      // that plays that kind, so an auto bar is labelled like a manual one.
      lane: laneForKind(hit.kind),
      velocity: hit.velocity * velocityJitter('percussion'),
      pan: percussionPan(hit.kind),
      nudge: timingNudge('percussion'),
    }));
  }

  // -- user tracks (v23) -----------------------------------------------------
  //
  // A user track has NO bespoke generative pass: there is no motif engine, bass
  // groove or chord wash written for one, and v23's ruling is that its step
  // grid is its whole material. Both families therefore read the grid the way
  // the built-in manual planners do — a melodic track takes its pitches from
  // the chord the group is playing, a percussive one strikes its own lanes —
  // and neither honours the sequencer's auto/manual switch, because there is no
  // auto pass for it to switch to.

  /** The chord tones a user melodic line draws on: root, third, fifth. */
  const USER_TRACK_DEGREES = Object.freeze([0, 2, 4]);

  /** The register a user melodic line sits in, as pad and melody do. */
  const USER_TRACK_OCTAVE = 4;

  function planUserLine(name) {
    const lane = sequencerFor(name).steps;
    const slots = trackSlots(name);
    const stepBeats = trackStepBeats(name);
    const sounded = new Map();
    let notes = [];
    let taken = 0;
    for (let i = 0; i < slots; i++) {
      const step = lane[i];
      if (!step || !step.on) continue;
      const prob = groupedProb(sounded, step, effectiveProb(name, `step.${i}`, step.prob));
      const fires = rng() < prob;
      if (step.group !== undefined) sounded.set(step.group, fires);
      if (!fires) continue;
      const stray = dissonanceDraw(name);
      const degree = USER_TRACK_DEGREES[taken++ % USER_TRACK_DEGREES.length];
      notes.push({
        index: i,
        beat: i * stepBeats,
        pinned: Number.isFinite(step.midi) ? step.midi : null,
        degree: stray && !stray.chromatic ? degree + stray.dir : degree,
        bend: stray && stray.chromatic ? stray.dir : 0,
        duration: 1,
        gate: step.gate,
        velocity: between(step.vmin, step.vmax, rng) * velocityJitter(name),
        pan: between(-0.25, 0.25, rng) + panSpread(name),
        octave: octaveWander(name),
        nudge: timingNudge(name),
      });
    }
    notes = mergeTies(notes, lane, slots);
    for (const note of notes) note.duration = drawnSpan(note, stepBeats);
    return notes;
  }

  function planUserKit(name) {
    const lanes = sequencerFor(name).steps;
    const slots = trackSlots(name);
    const stepBeats = trackStepBeats(name);
    const hits = [];
    for (const lane of params.tracks[name].lanes) {
      const steps = lanes[lane.id];
      if (!steps) continue;
      const sounded = new Map();
      let laneHits = [];
      for (let i = 0; i < slots; i++) {
        const step = steps[i];
        if (!step.on) continue;
        const prob = groupedProb(sounded, step,
          effectiveProb(name, `step.${lane.id}.${i}`, step.prob));
        const fires = rng() < prob;
        if (step.group !== undefined) sounded.set(step.group, fires);
        if (!fires) continue;
        const beat = i * stepBeats;
        const pulse = pulseAtBeat(beat);
        laneHits.push({
          index: i,
          pulse,
          offset: beat - bar.starts[pulse],
          lane: lane.id,
          kind: lane.kind,
          velocity: between(step.vmin, step.vmax, rng) * velocityJitter(name),
          pan: percussionPan(lane.kind),
          nudge: timingNudge(name),
        });
      }
      laneHits = mergeTies(laneHits, steps, slots);
      // How long a tied stroke is, in beats: an open hat rings until its tie ends.
      for (const hit of laneHits) if (hit.slots > 1) hit.held = hit.slots * stepBeats;
      for (const hit of laneHits) hits.push(hit);
    }
    hits.sort((a, b) => a.pulse - b.pulse || a.offset - b.offset);
    return hits;
  }

  /** A kit is the track that owns lanes; everything else is a pitched line. */
  const isUserKit = (name) => Boolean(params.tracks[name].lanes);

  function planUserTrack(name) {
    const kit = isUserKit(name);
    return { kit, events: kit ? planUserKit(name) : planUserLine(name) };
  }

  /**
   * Realise this bar for every user track, after the six built-ins have taken
   * their draws — the ORDER RULE, and what keeps a piece with no user tracks
   * bit-identical to one written before them.
   */
  function planUserTracks() {
    for (const name of userTrackIds()) {
      userPlans.set(name, isActive(name)
        ? planFor(name, undefined, () => planUserTrack(name))
        : { kit: isUserKit(name), events: [] });
    }
  }

  // -- scheduler -------------------------------------------------------------

  /**
   * Snapshot tempo, metre and section for the bar about to start, then schedule
   * the bar-level events (chord change, pad voicing, bass, arp and percussion
   * plans). bpm, speed, time signature, root, mode and structure are read here
   * and nowhere else, which is what quantises those changes to bar boundaries.
   */
  function beginBar(time) {
    // The close of a repeat: the bar that would have followed it is the bar
    // the open bracket points at, and the piece plays the range again.
    if (loopRegion && barIndex >= loopRegion.end) barIndex = loopRegion.start;
    if (params.timeSignature !== bankTimeSignature) again.clear();
    loopRecord = loopRecordFor(barIndex);
    heardBars = [...heardBars.slice(-15), { bar: barIndex, time, record: loopRecord, left: chordBarsLeft, pad: lastPadStrike }];
    const replaying = Boolean(loopRecord && loopRecord.captured);
    barReplays = replaying;
    currentBarNumber = barIndex;
    currentBarTime = time;
    landJamTempo(time);
    landJamKey(time);
    bassQueue = [];
    if (params.timeSignature !== bankTimeSignature) {
      // Stored percussion patterns carry pulse indexes, and motif cells and
      // bass patterns carry beat positions, from the metre they were made in;
      // replayed in a shorter metre their out-of-range events are silently
      // dropped and the track thins out. Start them all afresh in the new
      // metre. A frozen bar plan is grid-bound the same way, so hold re-freezes
      // in the new metre.
      bankTimeSignature = params.timeSignature;
      percussionBank = [];
      motifBank.clear();
      motif = null;
      motifPending = null;
      phraseBar = 0;
      bassGroove = null;
      bassGrooveKey = '';
      bassGrooveBar = 0;
      bassGrooveOpLast = 'state';
      bassPocket = null;
      frozenPlans.clear();
    }
    // v0.0.160 (his 134): an additive metre is a repeating cycle of bars —
    // this bar plays its own component, and everything below reads `bar`.
    const pulses = metrePulses(metreAt(params.timeSignature, barIndex)) ?? TIME_SIGNATURES['4/4'];
    const secPerBeat = 60 / clamp(params.bpm * params.speed, 10, 400);
    const starts = [];
    let acc = 0;
    for (const p of pulses) {
      starts.push(acc);
      acc += p;
    }
    const secPerBeatBefore = bar ? bar.secPerBeat : null;
    const keyBefore = bar ? { scale: bar.scale, rootPc: bar.rootPc } : null;
    bar = {
      // When the bar starts — read by the note-role telemetry to place a
      // note on its own beat under harmony.beats; nothing schedules from it.
      time,
      pulses,
      starts,
      beats: acc,
      secPerBeat,
      duration: acc * secPerBeat,
      // Snapshot the harmonic frame too: pulse-level scheduling reads these
      // instead of the live params, which is what actually quantises root and
      // mode changes to bar boundaries. Tempo is the deliberate exception —
      // tick() re-reads it per pulse so a bpm change lands on the next beat.
      scale: modeScale(),
      mode: params.mode,
      rootPc: pitchClass(params.root),
      // Swing is read here and nowhere else, so a change of feel lands on a
      // barline like every other timing decision. v21 snapshots the per-track
      // amounts alongside it: same warp law, one resolved value per track.
      swing: clamp(params.swing, 0, 1),
      // A triplet grid is straight at any swing (isTripletStep); the arp's grid
      // is its plan's, settled below.
      swings: Object.fromEntries(trackOrder().map((name) => [name, trackSwing(name)])
        .map(([name, amount]) => [name, name !== 'arp' && isTripletStep(trackStepBeats(name)) && isManual(name) ? 0 : amount])),
    };
    if (secPerBeatBefore) retimeHeld(time, secPerBeat / secPerBeatBefore);

    // A key or scale change lands on this barline for every track — but the
    // pad was struck for the bars its chord still had to run, so it went on
    // sounding the old key's chord for up to seven bars under a bass and
    // melody already in the new one, while the chord readout named the new
    // chord (2026-11-06 hunt). The chord span ends here instead: the old pad
    // is released over PAD_RELEASE and the harmony steps to a chord of
    // the new key this bar.
    if (keyBefore && (keyBefore.scale !== bar.scale || keyBefore.rootPc !== bar.rootPc)) {
      // A loop that says its lengths keeps its place, and the same chord is
      // struck again in the new key.
      if (!hook?.bars) chordBarsLeft = 0;
      else if (chordBarsLeft > 0) jamTurn = true;
      releaseSoundingPad(time);
    }
    // Jam: what the player has played decides this barline's chord and lift.
    // Not on a replayed bar: a repeat bracket's harmony is frozen with it.
    if (!replaying) jamBar(time);

    retuneDelay(time, secPerBeat);

    // A repeated bar is the same bar of the structure it was the first time
    // round, so the section — and every activity decision the section drives —
    // repeats with the material rather than sliding out from under it.
    structureBar = once('structureBar', () => structureBar);
    takeTurns();

    const preset = resolveStructure(params.structure, params.complexity, params.customStructure);
    // Keyed on block count + labels only: dragging a block's intensity (or
    // bars) slider is an in-place edit of the playing structure, not a new
    // structure that should reset playback to bar 0 of block 1.
    // v0.0.202: a block preset keys on its blocks the same way, so taking
    // abab or journey over as Custom with the same blocks (what the page does
    // on the first edit) keeps the playhead where it was instead of jumping
    // back to bar zero of block one.
    const keyBlocks = preset === 'custom' ? params.customStructure : PRESET_BLOCKS[preset];
    const key = Array.isArray(keyBlocks)
      ? `blocks:${keyBlocks.length}:${keyBlocks.map((b) => b.label).join('')}`
      : preset;
    if (key !== structureKey) {
      // A new structure starts from its own bar zero rather than mid-cycle.
      structureKey = key;
      structureBar = 0;
    } else if (Array.isArray(keyBlocks)) {
      // A bars edit may have shrunk the cycle; keep the position inside it.
      const total = keyBlocks.reduce((sum, block) => sum + block.bars, 0);
      if (total > 0) structureBar %= total;
    }
    const section = sectionAtBar(preset, structureBar, params.customStructure);

    // v15: every bar says where the brackets are and whether the playhead is
    // inside them, so a piano roll can draw them without tracking the
    // transport itself. Explicitly null with none set — a roll that drew the
    // brackets must learn that they are gone.
    emit('bar', {
      bar: barIndex,
      beatsPerBar: bar.beats,
      time,
      loop: loopRegion ? {
        start: loopRegion.start,
        end: loopRegion.end,
        active: barIndex >= loopRegion.start && barIndex < loopRegion.end,
      } : null,
    });
    // The opening section is always announced, so a listener that subscribes
    // before start() learns where the piece begins.
    const changed = section.label !== currentSection.label
      || section.intensity !== currentSection.intensity;
    samplingSectionFresh = changed || !sectionAnnounced;
    if (changed || !sectionAnnounced) {
      sectionAnnounced = true;
      // v0.0.162: a new section is when a blended track re-draws its voice.
      drawSectionVoices(time);
      // v0.0.203: and when a groove rule whose When is 'section' may redraw.
      grooveSectionMoment = true;
      // A section change picks the hook variant that suits the new intensity —
      // at the next pass boundary, never mid-loop, so the loop stays a loop —
      // and, in the same spirit, its own motif at the next phrase boundary.
      if (changed) {
        hookSectionPending = true;
        if (section.label !== currentSection.label) motifSectionPending = true;
      }
      currentSection = section;
      emit('section', {
        label: section.label,
        title: section.title || '',
        intensity: section.intensity,
        bar: barIndex,
        time,
      });
    }
    const intensity = sectionIntensity();

    if (finishRequest && !outroStarted) {
      // A written ending plays its bars first, and closes on its last.
      const written = params.harmony.ending;
      if (ending) ending.at += 1;
      else if (written) ending = { bars: chordBars(written.chords), at: 0, slows: written.slows };
    }
    if (finishRequest && !outroStarted && (!ending || ending.at >= ending.bars.length - 1)) {
      beginOutro(time);
      scheduleClosingBar(time);
      emitChord(barIndex, time);
      barIndex += 1;
      structureBar += 1;
      return;
    }

    // A promotion lasts one bar: whatever covered the last gap goes back to
    // whatever its own state says before this bar's activity is decided.
    promoted.clear();
    // A removed track's chain is dropped as soon as its last note has finished,
    // which the barline is the regular chance to notice.
    retireChains();
    // Hold, re-rolls and the drift walks all settle before anything is drawn,
    // so a bar is realised exactly once against a stable set of decisions.
    applyHolds();
    // v0.0.167: will this bar start a fresh chord? The harmony frame below
    // decides with exactly this comparison, after the walks have stepped.
    if (ending) chordBarsLeft = 0;
    samplingChordFresh = chordBarsLeft <= 0;
    advanceWalks();
    // v0.0.216: a recipe's walk positions land here, after the step, so this
    // bar is the first to resolve them.
    landPendingWalkPositions();
    advanceRouting();
    resolveGlobalSpans();
    // A lane's loop is the bar, so the Markov pick between a track's several
    // sequencers happens here, before anything reads one. Not during a repeat
    // bracket's replay: the audio is frozen, so the pick must freeze with it —
    // otherwise the chain/Markov position walks on silently and the piece
    // resumes out of step when the bracket lifts.
    if (!replaying) advanceSequencers();
    consumeRandomise();
    wanderVoices(time);
    // Track gains are re-applied EVERY bar, not only when the section changes:
    // staged entry brings tracks in over the first six bars and the level and
    // volume walks step once a bar (just above), so a drone section would
    // otherwise freeze both at whatever bar 0 decided — leaving every track but
    // the pad silent for the whole piece.
    applyTracks(0.4, time);
    // The sends follow for the same reason: a ranged reverb/delay in the voice
    // patch resolves through the walk that has just stepped, and the send gains
    // are the only place that resolution can be heard. Ramped, as ever, so the
    // bar-by-bar drift glides instead of stepping.
    applySends(0.4, time);

    // The pad's dynamic contour runs off the bar clock, not off the chord
    // rhythm, so a two-bar chord still swells rather than sitting flat.
    padSwellPhase = (padSwellPhase + 1 / PAD_SWELL_BARS) % 1;

    // v0.0.217 phase process: the copy falls `phase` percent of a beat behind
    // for every beat played. Counted in BEATS, so a tempo change moves the
    // offset in seconds but not the process's place in the figure; advanced
    // under a repeat too, like the swell above — a process is a clock, not
    // material. Off means unison: turning it on starts the copy together.
    {
      const phase = arpPhasePercent();
      arpPhaseBarLag = phase > 0 ? arpPhaseLag : 0;
      arpPhaseLag = phase > 0 ? arpPhaseLag + (phase / 100) * bar.beats : 0;
      if (!(phase > 0)) arpPhaseCarry = [];
    }

    // The chord frame of the bar, which under a repeat is the frame that bar
    // sounded on the first traversal: inside the brackets the hook does not
    // advance at all, so the range's harmony is frozen with its material.
    const frame = ending ? writtenBarsFrame(writtenBars()) : once('harmony', () => {
      const opening = chordBarsLeft <= 0 && writtenBars();
      if (opening) return writtenBarsFrame(opening);
      // Harmony advances even under hold: a held track keeps following the hook,
      // it just stops re-drawing its own material (ruling 5).
      const fresh = chordBarsLeft <= 0;
      // Chord length in BEATS (harmony.beats): the barline starts a chord and
      // the hook advances again every `beats` beats inside the bar, so one bar
      // carries every chord in force across it. Only where a chord boundary
      // falls anyway (`fresh`): switching it on while a bar-level chord still
      // has bars to run lets that chord finish rather than cutting it.
      const beatsLength = params.harmony.beats;
      // A loop that says its own lengths is held to them, whatever harmony.beats
      // and harmony.rhythm say. A chord still owed part of its length goes on.
      if (fresh) {
        if (chordRest > 0) {
          chordFromHook();
          const target = jamTarget();
          if (target) setHarmonyTo(target);
        } else advanceHarmony(intensity);
        if (hook.bars) return lengthsFrame(intensity);
        chordRest = 0;
      }
      if (fresh && beatsLength) {
        const chords = [];
        for (let beat = 0; beat < bar.beats - 1e-6; beat += beatsLength) {
          if (beat > 0) advanceHarmony(intensity);
          chords.push({
            beat, degree: chordDegree, inversion: chordInversion, extension: chordExtension, written: chordWritten,
          });
          // A loop with lengths has just come in: its first chord starts here
          // and keeps its full length from the barline.
          if (hook.bars) { chordRest = hook.bars[0] ?? chordSpanBars(); break; }
        }
        // The player's chord is one chord, not the same one struck again and
        // again; the loop has advanced as far as it would have.
        if (jamWritten) chords.length = 1;
        return {
          fresh,
          degree: chords[0].degree,
          inversion: chords[0].inversion,
          extension: chords[0].extension,
          written: chords[0].written,
          // The bar is the span: every bar under harmony.beats starts fresh.
          span: 1,
          chords,
        };
      }
      if (!fresh && jamTurn) {
        chordFromHook();
        const target = jamTarget();
        if (target) setHarmonyTo(target);
        return {
          fresh: true, degree: chordDegree, inversion: chordInversion, extension: chordExtension, written: chordWritten,
          span: chordBarsLeft,
        };
      }
      return {
        fresh,
        degree: chordDegree,
        inversion: chordInversion,
        extension: chordExtension,
        written: chordWritten,
        // Read only where a span actually begins, so a bar mid-chord costs
        // nothing — and, under 'auto', draws no randomness either.
        span: fresh ? chordSpanBars() : 0,
      };
    });
    jamTurn = false;
    // Every bar of a repeat re-reads its captured frame, not just the ones a
    // chord change lands on: a range whose first bar sits mid-chord would
    // otherwise inherit the chord of the range's LAST bar on the way round.
    chordDegree = frame.degree;
    chordInversion = frame.inversion;
    chordExtension = frame.extension;
    chordWritten = frame.written;
    // The loop may have just become a written one, or stopped being one.
    bar.scale = modeScale();
    barChords = frame.chords ?? null;
    barPadPlan = null;
    barStabs = null;
    // A repeat coming round (2026-11-06 hunt): a chord struck in the loop's
    // last bar for several bars rang on over the re-struck opening — two
    // different chords at once. At the loop's start on every replay the old
    // pad is released over PAD_RELEASE.
    //
    // A loop that opens MID-chord: the chord sounding
    // over its first bar was struck before the loop, so the release above left
    // every replay's opening bars with no pad at all. The first traversal
    // captures the plan that chord was struck with ('padCarry' — no new draws,
    // so the stream is unchanged), and each replay strikes it again at the
    // loop's start for the bars it still runs inside the loop (the run of
    // captured frames that are not fresh). This is the one onset a replay has
    // that the first pass did not: the first pass heard that chord ring in
    // from before the bracket, and a replay can only have it by striking it.
    const loopOpening = loopRegion && barIndex === loopRegion.start;
    const padCarry = loopOpening && !frame.fresh ? once('padCarry', () => lastPadStrike) : null;
    if (replaying && loopOpening) {
      releaseSoundingPad(time);
      if (padCarry && isActive('pad')) {
        let carried = 0;
        for (let b = loopRegion.start; b < loopRegion.end; b += 1) {
          const harmony = loopCapture.get(b)?.harmony;
          if (!harmony || harmony.fresh || harmony.degree !== frame.degree
            || !sameWritten(harmony.written, frame.written)) break;
          carried += 1;
        }
        if (carried > 0) playChordVoicing(time, bar.duration * carried, padCarry, 'restrike');
      }
    }
    if (restrike && !frame.fresh && lastPadStrike && isActive('pad')) playChordVoicing(time, bar.duration * chordBarsLeft, lastPadStrike, 'restrike');
    restrike = false;
    if (frame.fresh) {
      chordBarsLeft = frame.span;
      chordStartBar = frame.carries ? lastChordBar : currentBarNumber;
      if (!frame.carries || frame.chords) lastChordBar = currentBarNumber;
      lastPadStrike = null;
      if (isActive('pad') && !params.tracks.pad.stabs) {
        const plan = planFor('pad', undefined, planPad);
        // The no-two-consecutive-rests rule is enforced HERE rather than in the
        // plan, so a held pad whose frozen plan says "rest" breathes in and out
        // instead of going silent for the length of the hold.
        const resting = once('padRest', () => plan.rest && !padRested);
        padRested = resting;
        lastPadStrike = resting ? null : plan;
        // Under harmony.beats the pad voices the bar's FIRST chord here, for
        // that chord's length only; each later chord is voiced by the pulse
        // it starts in (schedulePulse), struck as the one before it ends —
        // the same hand-over a bar-level chord change makes at the barline,
        // so nothing sounding is cut short.
        if (!resting && barChords) {
          barPadPlan = plan;
          playChordVoicing(time, barChordBeats(0) * bar.secPerBeat, plan);
        } else if (!resting) {
          playChordVoicing(time, bar.duration * chordBarsLeft, plan);
        }
      }
    }
    chordBarsLeft -= 1;
    barStabs = isActive('pad') ? planStabs() : null;

    if (isActive('bass')) {
      scheduleBass(time, bar.duration, planFor('bass', undefined, planBass));
      // The groove's own clock: bar 0 of every four-bar cycle states it plain.
      if (!replaying) bassGrooveBar += 1;
    }

    // A repeated bar sings the phrase it sang before, so the phrase clock —
    // and the cell it would develop or replace — stands still inside the
    // brackets rather than evolving where nothing can be heard of it.
    if (!replaying) advanceMelodyPhrase(intensity);
    // An ending is sung through, and its last bar before the close is a cadence.
    if (ending) phraseBar = ending.at === ending.bars.length - 2 ? PHRASE_BARS - 1 - (params.tracks.melody.restBars ?? 0) : 0;

    // Each bar of the phrase freezes separately, so a held melody loops at the
    // phrase's own length instead of collapsing to one bar. A manual grid has
    // no such length — the lane IS the material and it is bar-anchored — so it
    // freezes as one plan that repeats every bar.
    melodyPlan = isActive('melody')
      ? planFor('melody', isManual('melody') ? undefined
        : params.tracks.melody.phraseForm ? phraseBar + PHRASE_BARS * formAt().place : phraseBar,
        () => planMelody(intensity)) : emptyMelodyPlan();
    melodyShift = melodyOctave(melodyPlan);
    hearEachOther();
    // The answering instrument takes the melody's bar; it does not also play
    // its own, or the answer arrives underneath an arpeggio of itself.
    responder = melodyPlan.notes.length ? once('responder', responderTrack) : null;
    texturePlan = isActive('texture')
      ? planFor('texture', undefined, () => planTexture(intensity)) : [];
    arpPlan = isActive('arp') && responder !== 'arp'
      ? planFor('arp', undefined, () => planArp(intensity)) : null;
    if (arpPlan && isTripletStep(arpPlan.stepBeats)) bar.swings.arp = 0;
    advanceArpAdditive();
    percussionPlan = isActive('percussion')
      ? planFor('percussion', undefined, () => planPercussion(intensity)) : [];
    planUserTracks();

    // Everything is planned: if the bar would pass in silence, cover it.
    coverSilence(time);
    emitChord(barIndex, time);

    // The bar is fully realised: every later pass of a repeat replays it.
    if (loopRecord) loopRecord.captured = true;
    barIndex += 1;
    // v0.0.316: a piece-wide hold (pieceHeld) stands the structure still —
    // the next bar is the same bar of the same section, so no section change
    // and no Auto track joining or leaving. Released, it carries on from here.
    if (!pieceHeld()) structureBar += 1;
  }

  /** Schedule the events that fall inside one pulse of the current bar. */
  function schedulePulse(time, index) {
    // The bass is planned in beginBar and sent here, pulse by pulse, so a
    // tempo change mid-bar reaches it too. Before the outro check: the bar
    // the outro starts in still plays the bass it planned.
    sendBassPulse(time, index);
    // Melody, texture, arp and percussion all live at pulse level, and the
    // closing bar wants none of them.
    if (outroStarted) return;
    const from = bar.starts[index];
    const length = bar.pulses[index];
    const to = from + length;

    // Chord length in beats: a chord that starts inside this pulse is
    // announced, and voiced on the pad, here — at its own beat, ringing to
    // the next chord or the barline. The bar's first chord was beginBar's.
    if (barStabs) sendStabs(time, from, to);
    if (barChords) {
      barChords.forEach((chord, i) => {
        if (i === 0 || chord.struck || chord.beat < from - 1e-9 || chord.beat >= to - 1e-9) return;
        const at = time + (swung(chord.beat, 'pad') - from) * bar.secPerBeat;
        withChordAt(chord.beat, () => {
          if (barPadPlan && isActive('pad')) {
            playChordVoicing(at, barChordBeats(i) * bar.secPerBeat, barPadPlan, 'voicing', chord.beat);
          }
          emitChord(currentBarNumber, at, chord.beat);
        });
      });
    }

    // v0.0.217 phase process: the copy notes the last bar's lag carried past
    // its barline sound here, at their own place in this bar. Dropped, not
    // moved, if the arp has since gone silent or mono — none has started.
    if (index === 0 && arpPhaseCarry.length) {
      const carried = arpPhaseCarry;
      arpPhaseCarry = [];
      if (isActive('arp') && !isMono('arp') && arpPhasePercent() > 0) {
        for (const note of carried) {
          playNote('arp', {
            midi: note.midi,
            when: time + note.beat * bar.secPerBeat + note.nudge,
            duration: note.duration,
            velocity: note.velocity,
            pan: note.pan,
            phase: true,
            source: 'phase',
          });
        }
      }
    }

    if (isActive('melody')) {
      // v12 register band: ±14 semitones around the root in octave 4. A tune
      // that wanders octaves is a texture; a tune that stays inside a singer's
      // range is a tune.
      const centre = scaleDegreeToMidi(0, bar.scale, bar.rootPc, 4);
      // Monophonic notes are trimmed to the gap before the next one: a mono
      // line that let its notes run past each other would spend its life
      // cutting itself off. Polyphonic melody keeps the wash it always had.
      const mono = params.tracks.melody.mono === true;
      const overlap = mono ? 1.02 : 1.6;
      for (const note of melodyPlan.notes) {
        if (note.beat < from || note.beat >= to) continue;
        // A gated step asked for its length outright, overlap included, so it
        // is exempt: that is how a gate above 1 reaches the mono track's
        // legato instead of being trimmed back to the gap in front of it.
        const gap = mono && note.gate === undefined
          ? melodyPlan.notes.reduce(
            (room, other) => (other.beat > note.beat + 1e-9
              ? Math.min(room, other.beat - note.beat) : room),
            bar.beats - note.beat,
          )
          : Infinity;
        const at = time + (swung(note.beat, 'melody') - from) * bar.secPerBeat + (note.nudge ?? 0);
        // open question 55: a trimmed note's length is measured AFTER swing, as
        // the bass's is. Trimmed to the straight gap, the long half of a swung
        // pair left a hole and the short half ran into the next note.
        // 27.0 beta 4: a gated or polyphonic note's too, which has no gap to be
        // trimmed to but ends on the same swung grid.
        const heldBeats = gap === Infinity ? swungSpan(note.beat, note.duration, 'melody')
          : swung(note.beat + Math.min(note.duration, gap), 'melody') - swung(note.beat, 'melody');
        let midi;
        if (note.pinned != null) {
          // A pinned step plays the note it names — no transposition, no
          // register fold: folding a stated pitch would be the readout lying.
          midi = note.pinned;
        } else {
          midi = melodyMidi(note) + 12 * (melodyShift + (melodyPlan.octave ?? 0) + (note.octave ?? 0))
            + (note.bend ?? 0);
          // The band is a last guard behind the bar's own transposition, and it
          // FOLDS by octaves rather than clamping: clamping would land the note
          // on the band edge, which is not necessarily a note of the scale.
          while (midi > centre + MELODY_BAND) midi -= 12;
          while (midi < centre - MELODY_BAND) midi += 12;
        }
        // A grid note's floor is at most 60 % of its own slot: the fixed 0.1 s
        // was longer than a slot at fast rungs, so a short gate overlapped the
        // next onset and the mono track slurred into it (2026-11-06 hunt:
        // 4,746 overlaps, all from these floors). The auto line keeps 0.1 s.
        const melodyFloor = isManual('melody')
          ? Math.min(0.1, 0.6 * swungSpan(note.beat, trackStepBeats('melody'), 'melody') * bar.secPerBeat) : 0.1;
        const melodyDuration = clamp(heldBeats * bar.secPerBeat * overlap, melodyFloor, 3);
        playNote(responder ?? 'melody', {
          midi,
          when: at,
          duration: melodyDuration,
          velocity: note.velocity,
          pan: note.pan,
          motif: melodyPlan.motifDerived === true,
          // A manual grid's steps are the user's; an auto cell's notes are
          // motif / lean / grace / cadence and name the bar's development.
          source: note.source ?? (isManual('melody') ? 'step' : 'motif'),
          pinned: note.pinned != null,
          ...(typeof melodyPlan.op === 'string' ? { development: melodyPlan.op } : {}),
        });
        // v0.0.115, Energy stage 2d — "doubling in many for a wall of sound".
        //
        // AUDIT FIX (the filed dead-guard defect): this never fired on a
        // default piece. `mono` here is the MELODY track's setting, melody
        // ships mono:true, and a mono track means one sounding note per
        // track by definition — so on the tune the double is not merely
        // guarded, it is IMPOSSIBLE without breaking mono. The wall of sound
        // is therefore built where it can exist: his words are "doubling in
        // MANY", i.e. many instruments, and the poly voices are the ones with
        // room. The tune keeps its single line; the ARP doubles below (see
        // the arp block), and the pad/texture are already stacked washes.
        //
        // Kept explicit rather than deleted: a future non-stealing voice path
        // (a second handle that mono does not cut) is the only way the TUNE
        // could double, and that is a voice-layer design change, not a guard.
        void 0;
      }
    }

    if (isActive('texture')) {
      for (const event of texturePlan) {
        if (event.pulse !== index) continue;
        if (event.grid) {
          // v0.0.262: a grid step — the typed note verbatim, or the chord
          // tone under the step in the texture's own high band.
          let midi = event.pinned;
          if (midi == null) {
            midi = scaleDegreeToMidi(chordToneOver(chordAtBeat(event.beat), event.degree), scaleAtBeat(event.beat), bar.rootPc, 6);
            while (midi > 100) midi -= 12;
            while (midi < 79) midi += 12;
            midi = foldIntoRange(midi + 12 * (event.octave ?? 0) + (event.bend ?? 0), 67, 108);
          }
          playNote('texture', {
            midi,
            when: time + (swung(event.beat, 'texture') - from) * bar.secPerBeat + (event.nudge ?? 0),
            duration: Math.max(0.05, swungSpan(event.beat, event.beats, 'texture') * bar.secPerBeat),
            velocity: event.velocity,
            pan: event.pan,
            source: 'step',
            pinned: event.pinned != null,
          });
          continue;
        }
        let midi = scaleDegreeToMidi(event.degree, scaleAtBeat(from + event.offset), bar.rootPc, 6);
        while (midi > 100) midi -= 12;
        while (midi < 79) midi += 12;
        // Folded, not clamped: an octave wander off the top of the
        // 79-100 band reached 112, and a clamp sat it on 108 off the chord.
        midi = foldIntoRange(midi + 12 * (event.octave ?? 0) + (event.bend ?? 0), 67, 108);
        playNote('texture', {
          midi,
          when: time + event.offset * bar.secPerBeat + (event.nudge ?? 0),
          duration: event.duration,
          velocity: event.velocity,
          pan: event.pan,
          source: 'drift',
        });
      }
    }

    if (arpPlan) {
      const sequence = arpSequenceFor(arpPlan);
      // Energy 2d, where it can actually happen: the arp is POLYPHONIC, so a
      // doubled octave sounds beside its note instead of cutting it. From
      // 0.85 every arp note gains one, quieter and mirrored across the field.
      // Deterministic: no draw, so no stream moves. No pinned-step exemption
      // is needed or possible here — the arp's pitches are SEQUENCE-derived
      // (v0.0.109 excluded the arp from per-step pins for exactly that
      // reason), so there is no stated note to preserve.
      const doubling = params.complexity >= 0.85 && !isMono('arp');
      // v0.0.217 phase process — two players, one figure. The copy plays the
      // lead's own steps, in the lead's own rhythm, `shift` notes behind and
      // `offset` beats late (arpPhasePosition), quieter and on the other side
      // of the field. Its notes are notes like any other: each has its own
      // attack and release, and nothing sounding is ever moved or cut. A mono
      // arp has room for one note, so it has no copy (the doubling's rule).
      const phasing = arpPhasePercent() > 0 && !isMono('arp');
      const stepBeats = arpPlan.stepBeats ?? ARP_RATES[params.arp.rate] ?? 0.5;
      // v0.0.228 additive process: the slot's place in the growing cell
      // replaces the step's place in the figure. Its phase copy, if any,
      // phases against the CELL (the shift wraps at the cell's length).
      const additive = arpAdditiveBar;
      const leadSource = isManual('arp') ? 'step' : 'figure';
      for (const step of arpPlan.steps) {
        if (step.beat < from || step.beat >= to) continue;
        // Chord length in beats: the figure of the chord in force at the
        // step's beat. One chord a bar: the same figure for every step.
        const figure = barChords ? withChordAt(step.beat, () => arpSequenceFor(arpPlan)) : sequence;
        if (!figure.length) continue;
        const cellPos = additive && step.index < additive.pos.length ? additive.pos[step.index] : -1;
        const cellLen = cellPos >= 0 ? additive.stage[step.index] : 0;
        const seqIndex = cellPos >= 0 ? cellPos : step.seqIndex;
        // FOLDED into the arp's range, never clamped: three octaves
        // of a chord plus an octave wander plus the doubling run past 96, and a
        // clamp put every one of those notes on 96 whatever the chord.
        const midi = foldIntoRange(
          figure[seqIndex % figure.length] + 12 * (step.octave ?? 0), ARP_LOW, ARP_HIGH,
        );
        const at = swung(step.beat, 'arp');
        const when = time + (at - from) * bar.secPerBeat + (step.nudge ?? 0);
        const duration = Math.max(0.05, swungSpan(step.beat, step.gateBeats, 'arp') * bar.secPerBeat);
        playNote('arp', {
          midi,
          when,
          duration,
          velocity: step.velocity,
          pan: step.pan,
          ...(cellPos >= 0 ? { cell: cellPos, cellLength: cellLen } : {}),
          source: cellPos >= 0 ? 'cell' : leadSource,
        });
        if (phasing) {
          const len = cellPos >= 0 ? cellLen : figure.length;
          const { shift, offset } = arpPhasePosition(step.beat, stepBeats, len);
          const copy = {
            midi: foldIntoRange(figure[((((seqIndex - shift) % len) + len) % len) % figure.length]
              + 12 * (step.octave ?? 0), ARP_LOW, ARP_HIGH),
            duration,
            velocity: step.velocity * ARP_PHASE_VELOCITY,
            pan: -(step.pan ?? 0),
          };
          // Measured from where the lead SOUNDS: a swung last eighth plus the
          // lag can be past the barline when the written step plus it is not.
          if (at + offset < bar.beats - 1e-6) {
            playNote('arp', { ...copy, when: when + offset * bar.secPerBeat, phase: true, source: 'phase' });
          } else if (!finishRequest) {
            // Late past the barline: it belongs to the next bar's first beat.
            // Not owed into a closing bar, which is pad and bass alone.
            arpPhaseCarry.push({ ...copy, beat: at + offset - bar.beats, nudge: step.nudge ?? 0 });
          }
        }
        // A doubling that folds back onto its own note is not a doubling: it
        // would strike the same pitch twice at one instant. It is dropped.
        const doubled = doubling ? foldIntoRange(midi + 12, ARP_LOW, ARP_HIGH) : midi;
        if (doubled !== midi) {
          playNote('arp', {
            midi: doubled,
            when,
            duration,
            velocity: step.velocity * 0.5,
            pan: -(step.pan ?? 0),
            source: 'double',
          });
        }
      }
    }

    for (const hit of percussionPlan) {
      if (hit.pulse !== index) continue;
      // The 90 % ceiling is for the AUTO kit's drawn offsets. A hit written on
      // the grid sits on its own slot: clamped, every hit in the last tenth
      // of a pulse sounded early (2026-11-06 hunt: 282 off their slot — 6/8
      // and 7/8 at 32nds, 2/2 at eighths, every metre at the finest rungs).
      const offset = hit.grid ? hit.offset : Math.min(hit.offset, length * 0.9);
      // Swing is felt across the bar, so the hit is swung at its ABSOLUTE
      // position and then read back as an offset inside its own pulse.
      const swingOffset = swung(from + offset, 'percussion') - from;
      playNote('percussion', {
        midi: null,
        freq: null,
        kind: hit.kind,
        lane: hit.lane ?? hit.kind,
        when: time + swingOffset * bar.secPerBeat + (hit.nudge ?? 0),
        duration: hit.held ? hit.held * bar.secPerBeat : hit.kind === 'low' ? 0.4 : hit.kind === 'mid' ? 0.22 : 0.14,
        velocity: hit.velocity,
        pan: hit.pan ?? 0,
        held: hit.held > 0,
      });
    }

    // v23 user tracks, after every built-in — the same order they plan in.
    for (const [name, plan] of userPlans) {
      if (plan.kit) {
        for (const hit of plan.events) {
          if (hit.pulse !== index) continue;
          // A user kit is always written on its grid (see the built-in kit).
          const offset = hit.offset;
          const swingOffset = swung(from + offset, name) - from;
          playNote(name, {
            midi: null,
            freq: null,
            kind: hit.kind,
            lane: hit.lane,
            when: time + swingOffset * bar.secPerBeat + (hit.nudge ?? 0),
            duration: hit.held ? hit.held * bar.secPerBeat : hit.kind === 'low' ? 0.4 : hit.kind === 'mid' ? 0.22 : 0.14,
            velocity: hit.velocity,
            pan: hit.pan ?? 0,
            held: hit.held > 0,
          });
        }
        continue;
      }
      for (const note of plan.events) {
        if (note.beat < from || note.beat >= to) continue;
        // Folded into range by octaves, not clamped — see foldIntoRange.
        const midi = note.pinned != null ? note.pinned : foldIntoRange(
          scaleDegreeToMidi(chordToneOver(chordAtBeat(note.beat), note.degree), scaleAtBeat(note.beat), bar.rootPc, USER_TRACK_OCTAVE)
            + 12 * (note.octave ?? 0) + (note.bend ?? 0),
          24, 108,
        );
        playNote(name, {
          midi,
          when: time + (swung(note.beat, name) - from) * bar.secPerBeat + (note.nudge ?? 0),
          duration: Math.max(0.05, swungSpan(note.beat, note.duration, name) * bar.secPerBeat),
          velocity: note.velocity,
          pan: note.pan,
          source: 'step',
          pinned: note.pinned != null,
        });
      }
    }
  }

  function noteLate(behind) {
    lateCount += 1;
    if (behind > lateWorst) lateWorst = behind;
    lateLastAt = ctx ? ctx.currentTime : 0;
  }

  /**
   * One scheduler pass, then sleep until there is something to schedule. A
   * page held up by the device wakes late, and what was due meanwhile is lost:
   * after a wake 0.1 s late, most of its 0.12 s, the engine works further
   * ahead, enough for one half as long again, and comes back once a minute has
   * passed without another.
   */
  function tick(still) {
    // Played from a reserve, the scheduler runs when the work is about to go on.
    if (ctx?.ahead && !still) return;
    const now = ctx ? ctx.currentTime : 0;
    const slip = wakeDue === null ? 0 : now - wakeDue;
    if (slip > 0.1 && slip < RESYNC_GAP && !still) {
      lateWake = Math.max(lateWake, slip);
      lead = Math.min(LEAD_MAX, Math.max(lead, LOOKAHEAD + 1.5 * slip));
      leadUntil = now + LEAD_HOLD;
    } else if (now > leadUntil) lead = LOOKAHEAD;
    schedulePass();
    if (graph) (graph.leveller ??= players?.createLeveller?.(ctx, graph, levelled))?.();
    if (ticker === null) return;
    const ms = nextWakeMs();
    ticker.every(ms);
    wakeDue = typeof document !== 'undefined' && document.hidden ? null : now + ms / 1000;
  }

  /** Jam follows hands, so it never plans further ahead than it must. */
  const leadNow = () => (jamOn ? LOOKAHEAD : lead) + (ctx.ahead ? 0.1 : 0);

  /**
   * How long the scheduler may sleep. It used to wake every 25 ms and find
   * nothing to do nine times in ten; the next pulse's own time says when there
   * will be. The wake lands as that pulse enters the horizon, so it is
   * scheduled as far ahead as it ever was. The audio clock never outruns the
   * worker's, so a sleep is never too long; one a hair short is followed by a
   * TICK_MS one. Nothing between two pulses reads a parameter, so no edit
   * waits on this. Jam does listen between them, and keeps every wake.
   */
  function nextWakeMs() {
    if (!ctx || jamOn) return TICK_MS;
    const hidden = typeof document !== 'undefined' && document.hidden === true;
    if (hidden) return TICK_HIDDEN_MS;
    const idle = nextPulseTime - leadNow() - ctx.currentTime;
    return clamp(Math.ceil(idle * 1000), TICK_MS, TICK_HOLD_MS);
  }

  function schedulePass() {
    if (!ctx || !isRunning || outroScheduled) return;
    // Hidden tabs clamp timers (setInterval to >=1 s; Chrome's intensive
    // throttling far harder), so the horizon widens while hidden. Events fire
    // early there, which is fine — the visualiser is off while hidden.
    const hidden = typeof document !== 'undefined' && document.hidden === true;
    const horizon = ctx.currentTime + (hidden && !ctx.ahead ? LOOKAHEAD_HIDDEN : leadNow());
    // Behind by more than a busy device explains (system sleep, a frozen
    // tab): resume MID-PIECE by advancing the bar/structure accounting by the
    // wall-clock bars that elapsed, then continue from a fresh barline —
    // never by minting a new bar per tick, which shreds the music into
    // downbeat fragments and races the structure.
    if (nextPulseTime < ctx.currentTime - RESYNC_GAP) {
      noteLate(ctx.currentTime - nextPulseTime);
      // During the ending the closing bar is already planned and its fade is
      // running: a resync used to reset the pulse to 0, and the next pass
      // planned an ORDINARY bar of pad and bass after the closing chord
      // (2026-11-06 hunt, traced). Generation simply ends here instead.
      if (outroStarted) {
        outroScheduled = true;
        stopScheduler();
        return;
      }
      if (bar) {
        const missed = Math.floor((ctx.currentTime - nextPulseTime) / bar.duration);
        barIndex += missed;
        structureBar += missed;
      }
      nextPulseTime = ctx.currentTime + 0.05;
      pulseIndex = 0;
    }
    // Jam hears what arrived since the barline decided (see jamLate).
    if (jamOn) jamLate(ctx.currentTime);
    // The guard stops a pathological clock (a suspended tab resuming with a
    // large jump) from scheduling an unbounded burst in one pass.
    let guard = 0;
    while (nextPulseTime < horizon && guard++ < 64) {
      if (pulseIndex === 0) {
        if (ctx.spent && turnOver()) return schedulePass();
        beginBar(nextPulseTime);
      } else {
        // Tempo reads live per pulse rather than per bar, so a bpm change
        // lands on the next beat (at most one beat plus LOOKAHEAD of already-
        // committed audio) instead of waiting for the next barline — which at
        // the slow end of the dial was up to 12 s, long past the window in
        // which a listener attributes the change to their own gesture.
        // Harmony, swing and structure stay bar-snapshotted in beginBar.
        //
        // v0.0.57: unless `tempoLanding` says 'bar', in which case this loop
        // does nothing and the change waits for beginBar like every other
        // musical decision. Both exist because the immediate one is better for
        // attribution and the quantised one is better musically, and which
        // matters depends on who is turning the dial.
        const slowing = endingStretch(pulseIndex / Math.max(1, bar.pulses.length - 1));
        const live = params.tempoLanding === 'bar' && slowing === 1
          ? bar.secPerBeat
          : (60 / clamp(params.bpm * params.speed, 10, 400)) * slowing;
        if (live !== bar.secPerBeat) {
          retimeHeld(nextPulseTime, live / bar.secPerBeat);
          bar.secPerBeat = live;
          // The bar's END moves: what has played stays at the old tempo, the
          // rest runs at the new one. `bar.beats * live` treated the whole
          // bar as new-tempo, so a speed-up put the barline in the past and
          // playNote's ceiling piled the rest of the bar's notes onto one
          // time, some before currentTime (2026-11-06 hunt: 55 notes in 33
          // of 192 bars with a mid-bar change).
          const start = Array.isArray(bar.starts) && Number.isFinite(bar.starts[pulseIndex]) ? bar.starts[pulseIndex] : 0;
          bar.duration = (nextPulseTime - currentBarTime) + (bar.beats - start) * live;
          retuneDelay(nextPulseTime, live);
        }
      }
      // Behind the clock by less than RESYNC_GAP: every pulse is still counted,
      // so the beat, the chords and the form go on from where they should be.
      // What it would have played is playNote's to leave out.
      if (nextPulseTime < ctx.currentTime) noteLate(ctx.currentTime - nextPulseTime);
      schedulePulse(nextPulseTime, pulseIndex);
      nextPulseTime += bar.pulses[pulseIndex] * bar.secPerBeat;
      pulseIndex += 1;
      if (pulseIndex >= bar.pulses.length) {
        pulseIndex = 0;
        // Follow my tempo's phase nudge: this bar ends a few ms late or early.
        if (jamPhaseNudge) {
          nextPulseTime += jamPhaseNudge;
          jamPhaseNudge = 0;
        }
        if (outroStarted) {
          // The closing bar is complete: generation ends here and only the
          // fade is left to run.
          outroScheduled = true;
          stopScheduler();
          break;
        }
      }
    }
  }

  // -- transport -------------------------------------------------------------

  /**
   * The scheduler clock. Worker timers are exempt from background-tab
   * throttling (a page-level setInterval clamps to >=1 s in hidden tabs, and
   * to once a minute under Chrome's intensive throttling), so the tick lives
   * in an inline-blob Worker wherever one can be created, with a plain
   * setInterval as the fallback. every(ms) re-times the Worker (a posted
   * number > 0 is its interval, first due that long from now); the fallback
   * keeps its 25 ms, since a throttled page timer has nothing to spare.
   */
  function createTicker() {
    try {
      if (typeof Worker === 'function' && typeof Blob === 'function'
        && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
        const src = 'let t=null;onmessage=(e)=>{clearInterval(t);t=null;if(e.data>0)t=setInterval(()=>postMessage(0),e.data)};';
        const url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
        const worker = new Worker(url);
        worker.onmessage = () => tick();
        worker.postMessage(TICK_MS);
        let current = TICK_MS;
        return {
          every(ms) {
            if (ms === current) return;
            current = ms;
            worker.postMessage(ms);
          },
          stop() {
            try { worker.terminate(); } catch { /* already dead is fine */ }
            try { URL.revokeObjectURL(url); } catch { /* best effort */ }
          },
        };
      }
    } catch {
      // Worker creation can be blocked (CSP worker-src); the interval still works.
    }
    const id = setInterval(() => tick(), TICK_MS);
    return { every() {}, stop() { clearInterval(id); } };
  }

  function startScheduler() {
    wakeDue = null;
    stopScheduler(); // defensive: there must never be two tickers
    ticker = createTicker();
  }

  function stopScheduler() {
    if (ticker !== null) {
      ticker.stop();
      ticker = null;
    }
  }

  function clearSuspend() {
    keysSleepPending = false;
    if (suspendTimer !== null) {
      clearTimeout(suspendTimer);
      suspendTimer = null;
    }
  }

  /**
   * How long the reverb and the echoes ring once nothing feeds them: the tail's
   * whole length (its impulse is finite), or four echoes, each at least 9 dB
   * under the last.
   */
  const wetTailSeconds = () => Math.max(graph ? graph.reverbSeconds : 0, 4 * delayTarget) + 0.1;

  /**
   * Put a stopped engine's context to sleep, in two steps. `afterSeconds` is
   * when the output has faded shut: any note still pending ends there, unheard.
   * Then the context runs on for its wet tail, because a suspended context is a
   * frozen one: asleep at once, it kept the last piece's reverb and echoes and
   * played them into the next Play (tests/stop-tail-smoke.mjs).
   */
  function scheduleSuspend(afterSeconds) {
    clearSuspend();
    suspendTimer = setTimeout(() => {
      suspendTimer = null;
      keysSleepPending = false;
      if (!isRunning && ctx && ctx.state === 'running') {
        cancelLiveNotes();
        suspendTimer = setTimeout(sleepContext, wetTailSeconds() * 1000);
      } else {
        sleepContext();
      }
    }, afterSeconds * 1000);
  }

  function sleepContext() {
    suspendTimer = null;
    // A start() before this cancels the timer, so reaching here means we are
    // still stopped.
    if (!isRunning && ctx && ctx.state === 'running') {
      idleSuspended = true;
      const suspended = ctx.suspend();
      if (suspended && typeof suspended.catch === 'function') suspended.catch(() => {});
      if (output && output.mode === 'element') {
        try { output.el.pause(); } catch { /* an unplayable sink can't pause */ }
      }
    } else if (!isRunning && ctx && ctx.state === 'suspended') {
      // Stopped, and already asleep: Stop on a PAUSED piece, whose context
      // the pause suspended. It is the engine's own sleep all the same —
      // without the mark, a key that woke it (wakeForKeys) did not count
      // the wake as its own and the context never slept again (review of
      // v0.0.312).
      idleSuspended = true;
    }
  }

  /** Resolve the pending finish() promise and forget the outro. Emits nothing. */
  function settleFinish() {
    if (finishTimer !== null) {
      clearInterval(finishTimer);
      finishTimer = null;
    }
    outroStarted = false;
    ending = null;
    outroScheduled = false;
    if (!finishRequest) return;
    const { resolve } = finishRequest;
    finishRequest = null;
    resolve();
  }

  /** Start the master fade as the closing bar begins, and arm its completion. */
  function beginOutro(time) {
    outroStarted = true;
    const fade = finishRequest.fadeSeconds;
    const gain = graph.output.gain;
    // 2026-10-30 (click audit): `time` is the closing bar, in the future. A
    // cancel there drops a volume ramp spanning it back to its start value and
    // the anchor (read NOW) steps to another — two steps of a ranged master
    // volume's span. cancelAndHoldAtTime keeps the value the ramp HAS at
    // `time`; without it (Firefox) the old anchor stands.
    if (typeof gain.cancelAndHoldAtTime === 'function') {
      gain.cancelAndHoldAtTime(time);
    } else {
      holdOutputAt(gain, time, outputRamp);
    }
    // 2026-10-30 (live click audit, tests/live-click-drive.mjs): NOT an
    // exponentialRampToValueAtTime. A ramp is measured from the PREVIOUS
    // event, and cancelAndHoldAtTime inserts none when nothing is scheduled
    // past `time` — the steady case, every outro — so the fade was anchored
    // on the fade-in that ended seconds ago: it had "already" run for most of
    // its length, and the output stepped to that level the moment the closing
    // bar was planned (a lone step of 0.08–0.17 full scale, −17 dB in one
    // sample, measured in Chromium). setTargetAtTime starts from whatever the
    // gain IS at `time`, held ramp or steady value, and needs no anchor; the
    // constant lands it at SILENCE × the start level after `fade` seconds,
    // exactly where the ramp ended.
    // A chord the band has landed on rings before it goes.
    const ring = ending ? Math.min(ENDING_RING, fade / 2) : 0;
    gain.setTargetAtTime(SILENCE, time + ring, fade / Math.log(1 / SILENCE));
    // Pad and bass may have been an inactive auto track a moment ago.
    applyTracks(0.6, time);
    finishDeadline = time + ring + fade + FINISH_TAIL;
    if (finishTimer === null) finishTimer = setInterval(checkOutro, TICK_MS);
  }

  /**
   * The outro is timed off the audio clock rather than a wall-clock timeout, so
   * it lands with the fade it actually scheduled however the tab is throttled.
   */
  function checkOutro() {
    if (!finishRequest || !ctx || !outroStarted) return;
    if (ctx.currentTime < finishDeadline) return;
    isRunning = false;
    paused = false;
    stopScheduler();
    // The fade is done, but the closing chord is held to its end and has its
    // release still to come: Play pressed now would bring it back under the new
    // piece. It ends here, behind the shut output, which closes with it.
    cancelLiveNotes(FADE_OUT);
    emit('state', { running: false, finished: true, paused: false });
    settleFinish();
    applyLevels(0.2);
    scheduleSuspend(FADE_OUT + 0.2);
  }

  /**
   * Route the mix to the speakers. v0.0.91: the element sink is for the one
   * platform that NEEDS it. Only iOS's hardware mute switch silences a bare
   * AudioContext, and only there does the media element buy anything (there it
   * also carries lock-screen MediaSession control) — while on every platform
   * the MediaStream → <audio> pipeline adds its own buffering on top of the
   * audio context's, which is a real, audible slice of the musical-typing
   * latency the owner (a percussionist) reported as intolerable. Everywhere
   * else the mix goes straight to the destination, with the same
   * MediaStreamDestination kept connected as a silent parallel TAP — it feeds
   * getOutputStream() for the record button and adds nothing to the audible
   * path.
   */
  function needsElementSink() {
    try {
      const nav = typeof navigator !== 'undefined' ? navigator : null;
      if (!nav) return false;
      const ua = nav.userAgent || '';
      if (/iPhone|iPad|iPod/.test(ua)) return true;
      // iPadOS 13+ masquerades as macOS but is the touch device.
      return /Macintosh/.test(ua) && (nav.maxTouchPoints || 0) > 1;
    } catch {
      return false;
    }
  }

  /**
   * Whether this browser plays a bare context as music (Safari's Audio Session):
   * through the mute switch, and on with the screen locked. The element is then
   * not needed, and is worse than nothing: WebKit plays its stream 5% flat or
   * sharp for as long as its own buffer runs low or high, so one late block was
   * a dip in pitch (AudioSampleDataConverter; the owner's iPhone, 2026-12-31).
   * Safari 16.4 to 17.3 has the session but stops a bare context when the screen
   * locks; 17.4, which lifted that, is also the first with a switch input.
   */
  function playsAsMusic() {
    requestPlaybackAudioSession();
    try { return 'switch' in HTMLInputElement.prototype && navigator.audioSession.type === 'playback'; } catch { return false; }
  }

  function wireOutput() {
    if (ctx.sink) return ctx.sink(graph.limiter);
    try {
      if (needsElementSink() && !playsAsMusic() &&
          typeof Audio === 'function' && typeof ctx.createMediaStreamDestination === 'function') {
        const streamDest = ctx.createMediaStreamDestination();
        const el = new Audio();
        el.srcObject = streamDest.stream;
        graph.limiter.connect(streamDest);
        return { mode: 'element', streamDest, el };
      }
    } catch {
      // Any failure along the element route means the plain destination route.
    }
    graph.limiter.connect(ctx.destination);
    // The recording tap: not part of the audible path, so it cannot add
    // latency — but without it getOutputStream() answers null and the record
    // feature is dead on every platform that (rightly) skips the element sink.
    let streamDest = null;
    try {
      if (typeof ctx.createMediaStreamDestination === 'function') {
        streamDest = ctx.createMediaStreamDestination();
        graph.limiter.connect(streamDest);
      }
    } catch { streamDest = null; }
    return streamDest ? { mode: 'direct', streamDest } : { mode: 'direct' };
  }

  /** A sink element that will not play() is a silent engine: rewire direct. */
  function fallbackToDirect() {
    if (!output || output.mode !== 'element' || !ctx || !graph) return;
    try { output.el.pause(); } catch { /* never played */ }
    try { graph.limiter.connect(ctx.destination); } catch { /* context is gone */ }
    // The element goes; its MediaStreamDestination stays connected as the
    // recording tap, same as the plain direct route builds for itself.
    output = { mode: 'direct', streamDest: output.streamDest };
  }

  function playOutputElement() {
    if (!output || output.mode !== 'element') return;
    try {
      const played = output.el.play();
      if (played && typeof played.then === 'function') {
        played.catch(() => fallbackToDirect());
      }
    } catch {
      fallbackToDirect();
    }
  }

  /** Ask iOS to play through the mute switch (Safari 17+; harmless elsewhere). */
  function requestPlaybackAudioSession() {
    try {
      if (typeof navigator !== 'undefined' && navigator.audioSession) {
        navigator.audioSession.type = 'playback';
      }
    } catch {
      // The session type is an optimisation, never a requirement.
    }
  }

  /**
   * The context's state changed, and not always by our hand. In Safari the lock
   * screen's Pause, and a headset's, suspend a bare context themselves and call
   * no Media Session handler; its Play resumes it the same way. So that
   * suspend is a pause of the piece, and taking the context back (as this did
   * until 27.0 beta 31) was a crackle and no pause. A call or Siri is
   * 'interrupted', and Safari brings the context back when it is over: nothing
   * is asked for meanwhile, and once if it ends without.
   */
  function handleStateChange() {
    const was = lastState;
    lastState = ctx && ctx.state;
    if (lastState === 'running') {
      // The audio clock moves again: reverb tails caught mid-fade by a pause
      // finish, and are unwired, after what their fades have left.
      for (const fade of reverbFades) armReverbFade(fade);
      if (heldOutside) resume();
      return;
    }
    // A pause suspends the context deliberately; waking it here would unfreeze
    // the clock the pause exists to stop.
    if (!ctx || !isRunning || paused) return;
    if (lastState === 'interrupted') {
      interruptions += 1;
      if (was === 'running') proof += 1; // a call, not a context that will not start
      return;
    }
    const now = Date.now();
    if (now - askedAt < ASK_AGAIN_MS || (was !== 'interrupted' && output?.mode !== 'element'
      && globalThis.navigator?.audioSession?.type === 'playback')) {
      holdOutside();
      return;
    }
    askedAt = now;
    wakesAsked += 1;
    resumeWithTimeout();
  }

  /** Paused from outside the page: the context is asleep already, and it is not ours to suspend. */
  function holdOutside() {
    heldOutside = paused = true;
    stopScheduler();
    clearSuspend();
    if (ctx.fade) ctx.fade(0, 0);
    else if (graph && !outroStarted) {
      // So that it comes back from silence, as from any pause.
      const at = ctx.currentTime;
      holdParam(graph.output.gain, at);
      graph.output.gain.setValueAtTime(SILENCE, at);
      outputRamp = null;
    }
    emit('state', { running: true, paused: true });
  }

  /**
   * resume() can pend forever on Safari; race it against a timeout and let the
   * caller decide from ctx.state. Calls ctx.resume() synchronously.
   */
  function resumeWithTimeout() {
    let resumed = null;
    try {
      resumed = ctx.resume();
    } catch {
      return Promise.resolve();
    }
    if (!resumed || typeof resumed.then !== 'function') return Promise.resolve();
    return new Promise((resolve) => {
      let timer = setTimeout(() => { timer = null; resolve(); }, clockRan ? RESUME_TIMEOUT_MS : SLOW_START_MS);
      const settle = () => {
        if (timer !== null) clearTimeout(timer);
        resolve();
      };
      resumed.then(settle, settle);
    });
  }

  /** The clock at the ear. */
  const heardNow = () => ctx.heard ?? ctx.currentTime;

  /**
   * After a press of Play or Resume only a clock that moves is believed: on an
   * iPhone, after a pause from outside the page, a context can refuse to run,
   * say it will and never do so, or say that it runs and play nothing. One
   * that has not moved in RESUME_TIMEOUT_MS is thrown away and the piece goes
   * on in a new one. If that fails too the piece is held, so that the page says
   * so, and the next press tries again.
   */
  async function soundOrFresh(waited) {
    const mine = ++proof;
    const over = () => mine !== proof || !isRunning || paused;
    for (let tries = 0; ; tries += 1) {
      // Safari lets a new context sound only soon after a press.
      const may = !(globalThis.navigator?.audioSession && globalThis.navigator.userActivation?.isActive === false);
      const on = ctx;
      const from = heardNow();
      const { awake, making } = ctx;
      // The reserve would play on over a chunk that never gets made.
      const stuck = () => making && ctx.making === making;
      const most = !clockRan || tries || !may ? SLOW_START_MS : waited ? 0 : RESUME_TIMEOUT_MS;
      // Counted in looks and not by the clock: a page held up is not a context that is silent.
      for (let ms = 0; ctx.state !== 'closed' && ms < (ctx.awake > awake && !stuck() ? 3 * SLOW_START_MS : most); ms += 50) {
        await new Promise((done) => { setTimeout(done, 50); });
        if (over() || ctx !== on) return;
        if (heardNow() > from && !stuck()) { clockRan = true; return; }
      }
      if (tries > 1 || !may) break;
      await startFresh();
      if (over()) return;
      resumeWithTimeout();
    }
    holdOutside();
  }

  /**
   * Close the context and let go of Safari's audio session. Under a type of our
   * own WebKit goes on believing that the session is active after iOS has taken
   * it away, and never asks for it again; 'auto', with no context left, lets it
   * go, and the next context asks. So the close comes before the new one.
   */
  function throwAway() {
    const old = ctx;
    old.onstatechange = null;
    try { if (navigator.audioSession) navigator.audioSession.type = 'auto'; } catch { /* as it was */ }
    const closed = Promise.resolve(old.state === 'closed' ? null : old.close?.()).catch(() => {});
    closing = Promise.race([closed, new Promise((done) => { setTimeout(done, CLOSE_MS); })]);
    return closing;
  }

  /** The same piece, from the bar that was being heard, in a context with no past. */
  async function startFresh() {
    freshStarts += 1;
    const old = ctx;
    await throwAway();
    if (ctx !== old || paused) return;
    requestPlaybackAudioSession();
    rebuildContext();
  }

  /** Create the context, graph and output route once. False without Web Audio. */
  function ensureContext(next) {
    const Ctor = audioContextCtor();
    if (!Ctor) return false;
    if (ctx?.state === 'closed') {
      requestPlaybackAudioSession();
      rebuildContext();
    }
    if (!ctx) {
      ctx = next || (aheadLoading && openAhead && !live && (asked || playsAsMusic()) && openAhead(Ctor, {
        before: () => { if (ticker) tick(true); },
        failed: goLive,
      })) || new Ctor();
      ctxSampleRate = ctx.sampleRate;
      graph = buildGraph(ctx, trackOrder(), mixFor);
      output = wireOutput();
      try { ctx.onstatechange = handleStateChange; } catch { /* read-only mock */ }
      applySends(0.02);
      // The graph is built with the default tail; anything else the params (or
      // the governor) ask for is a rebuild, which this schedules if needed.
      reverbTarget = graph.reverbSeconds;
      ensureReverbTail();
    }
    return true;
  }

  /**
   * After an iOS interruption the hardware sample rate can change under the
   * context; resuming it would play through a corrupt graph (noise buffers and
   * the reverb IR are baked at the old rate). Tear down and start over.
   */
  function rebuildContext(next) {
    // 2026-11-06 (play-along hunt): a key held through the rebuild has a
    // capture row that only its release would close — and the release never
    // comes, because the key leaves heldKeys here. The row closes NOW, on the
    // OLD context's clock its start was read from; the new context's clock
    // starts again near zero, and a row spanning both would be nonsense. The
    // page ends the take on 'rebuilt' (a take straddling two clocks cannot be
    // quantised honestly) and releases its own held keys.
    if (ctx) {
      const at = ctx.currentTime;
      for (const held of heldKeys.values()) {
        if (held.row && held.row.end === null) held.row.end = Math.max(at, held.row.start + 0.02);
      }
    }
    liveNotes.clear(); // handles into the dead context; close() ends their audio
    leavingNotes.clear();
    heldKeys.clear();  // and the keys the hands were holding through them
    resetJam();        // and everything Jam heard, timed on the old clock
    // Chains still ringing out belong to the context about to close, which ends
    // their audio outright; nothing is left to unwire.
    retiring.clear();
    const old = ctx;
    ctx = null;
    levelled = graph?.leveller?.state;
    graph = null;
    turning = null;
    outputRamp = null; // its times were the old context's clock
    output = null;
    delayTarget = 0;
    resetReverbState();
    if (old && !next) {
      try { old.onstatechange = null; } catch { /* best effort */ }
      try {
        const closed = typeof old.close === 'function' ? old.close() : null;
        if (closed && typeof closed.catch === 'function') closed.catch(() => {});
      } catch {
        // A context that will not close is abandoned to the GC.
      }
    }
    if (!ensureContext(next)) return;
    if (isRunning) {
      // Same piece, fresh clock: re-anchor the scheduler and fade back in.
      if (!next && old) rewind(old.heard ?? old.currentTime);
      nextPulseTime = ctx.currentTime + 0.15;
      pulseIndex = 0;
      // A sleep measured on the old clock would run past that pulse.
      if (ticker !== null) ticker.every(TICK_MS);
      applyLevels(next ? 0.01 : FADE_IN);
      playOutputElement();
    }
    // 2026-11-06: anything tapped off the OLD graph (the WAV tap, a
    // MediaRecorder on its stream) is now listening to a closed context; the
    // page ends those takes on this event rather than leave them recording
    // silence while the UI says "recording".
    // `by`: the piece only moved on, and its new clock began this long after the old.
    emit('rebuilt', { sampleRate: ctx.sampleRate, by: next ? old.currentTime : 0 });
  }

  /** Off the reserve: what the hands play must sound under them. */
  function goLive() {
    live = true;
    if (!ctx?.ahead) return;
    rebuildContext();
    if (isRunning && !paused) { resumeWithTimeout(); soundOrFresh(); }
  }

  /**
   * An offline context keeps every second it renders, so a long piece moves to
   * a new one now and then: at a barline, between two chunks, the old one
   * ringing on under it. True once it has moved.
   */
  function turnOver() {
    if (!turning) {
      const next = ctx.next();
      const mine = turning = { next };
      Promise.all([next.own.ready, prepareVoices?.(next, params.tracks, ctx)]).then(() => { mine.loaded = true; });
    }
    if (!turning.loaded || finishRequest || heldKeys.size) return false;
    const by = ctx.currentTime;
    const due = nextPulseTime - by;
    ctx.turn(turning.next, Math.max(0, ...[...liveNotes].map((entry) => entry.end - by)) + wetTailSeconds());
    monoNotes.clear();
    noteTimes.clear();
    rebuildContext(turning.next);
    nextPulseTime = due;
    statsStart -= by;
    lastNoteEnd -= by;
    textureCoverEnd -= by;
    for (const b of heardBars) b.time -= by;
    return true;
  }

  /**
   * Create and resume the AudioContext without making a sound. Call it from a
   * user gesture so a later start() — from a timer, an alarm — is allowed to
   * play. Idempotent, and safe to call where Web Audio does not exist.
   */
  function arm() {
    if (!ensureContext()) return false;
    // Nothing may re-suspend a context the caller just armed.
    clearSuspend();
    idleSuspended = false;
    keysWokeContext = false;
    // Not on a PAUSED piece (review of v0.0.312): the pause holds the piece by
    // freezing the clock, and noteOn refuses for that reason — but the page
    // arms first (turning Keys on, an on-screen key with Keys off), and a
    // resume here ran the clock on all the same. The context was running
    // before the pause, so it is already unlocked; resume() brings it back.
    if (ctx.state !== 'running' && !paused) {
      requestPlaybackAudioSession();
      resumeWithTimeout(); // fire and forget: arm() stays synchronous
    }
    // The arming gesture is the one chance to unlock the media-element sink
    // for a later gestureless start() (a sleep timer, an alarm). A paused
    // piece's sink was playing before the pause paused it, and stays paused.
    if (!paused) playOutputElement();
    if (!voices) {
      loadVoices().then((loaded) => {
        voices = voices ?? loaded;
        // Send defaults come from the voice library; re-apply now it is here.
        if (ctx && graph) applySends(0.2);
      });
    }
    return true;
  }

  /**
   * Idempotent poke for a context that went non-running behind our back (iOS
   * interruption, auto-suspend, tab restore). Safe before arm()/start(); never
   * wakes a context the engine suspended itself to save power.
   */
  async function resume() {
    if (!ctx || idleSuspended) return;
    playOutputElement();
    if (ctx.state !== 'running') {
      requestPlaybackAudioSession();
      // Coming back to the page pokes twice, by visibility and by focus. A
      // press on Resume always asks: it may be the one the browser allows.
      if (paused || !waking) waking = resumeWithTimeout();
      const mine = waking;
      await mine;
      if (waking === mine) waking = null;
    }
    if (!ctx) return;
    if (paused) {
      // Unpausing is the ticker starting again and nothing else: the clock
      // stopped where the scheduler left it, so the piece continues from its
      // own next pulse rather than from a re-anchored one. Only a context that
      // then plays nothing is rebuilt (soundOrFresh).
      paused = heldOutside = false;
      cancelPauseSuspend();
      // pause() faded the output to silence; the mix comes back the same way
      // rather than starting again at full level on the first sample.
      if (ctx.ahead) ctx.fade(1, PAUSE_FADE);
      else if (graph && !outroStarted) {
        const now = ctx.currentTime;
        holdParam(graph.output.gain, now);
        graph.output.gain.setTargetAtTime(Math.max(params.volume, SILENCE), now, PAUSE_FADE / 4);
        outputRamp = null;
      }
      if (isRunning) {
        startScheduler();
        tick();
      }
      emit('state', { running: isRunning, paused: false });
      if (isRunning) soundOrFresh(ctx.state !== 'running');
      return;
    }
    // Not during a call: a new context would only be one more for it to stop.
    if (isRunning && ctx.state !== 'interrupted') {
      if (ctx.sampleRate !== ctxSampleRate) rebuildContext();
      soundOrFresh(ctx.state !== 'running');
    }
  }

  /**
   * v26 pause: hold the piece exactly where it is. The ticker stops and the
   * context suspends, which freezes the audio clock — so notes already
   * scheduled stay scheduled and unsounded, the bar the scheduler is in stays
   * that bar, and resume() picks the piece up at the position it left. Nothing
   * is cleared: a pause is not a stop, and only a stop starts a piece over.
   * Since 2026-10-30 the output fades for PAUSE_FADE before the suspend, and
   * the clock runs through that fade: a note scheduled to start inside it
   * plays into the falling level and is spent, rather than held.
   */
  function pause() {
    if (!isRunning || paused) return;
    paused = true;
    stopScheduler();
    // Nothing may suspend-for-idle underneath a pause: that path cancels the
    // sounding notes a pause is holding.
    clearSuspend();
    // 2026-10-30 (click audit): suspending stops rendering on whatever sample
    // the mix is on — a step from up to -9 dBFS to nothing, and the same step
    // back up on resume. The output fades first and the context suspends once
    // it is silent; the audio clock runs on for those few milliseconds, which
    // is inaudible next to a cut. During an ending the outro owns the output
    // gain, so a pause there suspends at once as it always did.
    const suspendNow = () => {
      pauseTimer = null;
      if (!paused) return;
      if (ctx && ctx.state === 'running') {
        const suspended = ctx.suspend();
        if (suspended && typeof suspended.catch === 'function') suspended.catch(() => {});
      }
      if (output && output.mode === 'element') {
        try { output.el.pause(); } catch { /* an unplayable sink can't pause */ }
      }
    };
    if (ctx && graph && ctx.state === 'running' && (!outroStarted || ctx.ahead)) {
      const now = ctx.currentTime;
      if (ctx.ahead) ctx.fade(0, PAUSE_FADE);
      else {
        holdParam(graph.output.gain, now);
        graph.output.gain.setTargetAtTime(SILENCE, now, PAUSE_FADE / 6);
        outputRamp = null;
      }
      cancelPauseSuspend();
      pauseTimer = setTimeout(suspendNow, PAUSE_FADE * 1000 + 20);
    } else {
      suspendNow();
    }
    emit('state', { running: true, paused: true });
  }

  function cancelPauseSuspend() {
    if (pauseTimer !== null) clearTimeout(pauseTimer);
    pauseTimer = null;
  }

  async function start() {
    // Play during an ending cancels it and begins again from the top. This is
    // a fast stop, so the outro's sounding tails must be ended too — they
    // would otherwise carry (in a possibly stale key) into the fresh start.
    // 2026-12-18: ended over Stop's own fade (FADE_OUT), not the voices'
    // 50 ms cancel, which cut the outro's sounding chord dead under the
    // press; they are gone well inside the new piece's FADE_IN.
    if (finishRequest) {
      settleFinish();
      isRunning = false;
      stopScheduler();
      cancelLiveNotes(FADE_OUT);
    }
    // Play on a paused engine is unpause: the piece is still there, and
    // starting it over is what stop() is for.
    if (paused) {
      await resume();
      return;
    }
    // `starting` closes the re-entrancy window the awaits below open: without
    // it, a concurrent start() (alarm timer + human) installs two tickers and
    // leaks the first forever.
    if (isRunning || starting) return;
    const Ctor = audioContextCtor();
    if (!Ctor) throw new Error('ambient-engine: Web Audio API is not available in this environment');
    starting = true;
    resetJam();
    try {
      if (!voices) voices = await loadVoices();
      if (!players) await loadPlayers();
      await aheadLoading;
      await closing;
      if (isRunning || !ensureContext()) return;
      // The hands have left the keys: back to the reserve, if a press lets a new context play.
      if (live && aheadLoading && openAhead && !jamOn && !ctx.ahead && globalThis.navigator?.userActivation?.isActive) {
        live = false;
        rebuildContext();
      }
      clearSuspend();
      idleSuspended = false;
      // Unless arm() already did it, this must be reached from a user gesture
      // for browsers to allow audio. Anything non-running — 'suspended' or
      // iOS's 'interrupted' — gets the same timeboxed poke.
      if (ctx.state !== 'running') {
        requestPlaybackAudioSession();
        await resumeWithTimeout();
        if (isRunning || !ctx) return;
      }
      if (ctx.state !== 'running' || ctx.sampleRate !== ctxSampleRate) {
        // Stuck, or back at a different hardware rate: rebuild rather than
        // play a corrupt graph. Still not running afterwards? Proceed anyway —
        // scheduling against a suspended clock is safe, and onstatechange or a
        // resume() poke will unstick it at the next user signal.
        if (ctx.sampleRate === ctxSampleRate) await startFresh();
        else rebuildContext();
        if (isRunning || !ctx) return;
        if (ctx.state !== 'running') {
          requestPlaybackAudioSession();
          await resumeWithTimeout();
          if (isRunning || !ctx) return;
        }
      }
      // A double bass's first note must be one: its sound is ready before bar 1.
      const loading = prepareVoices?.(ctx, params.tracks);
      if (loading) {
        await Promise.race([loading, new Promise((done) => { setTimeout(done, PREPARE_WAIT_MS); })]);
        if (isRunning || !ctx) return;
      }
      playOutputElement();
      ctx.clear?.();

      isRunning = true;
      chordBarsLeft = 0;
      chordRest = 0;
      chordWritten = null;
      barChords = null;
      barPadPlan = null;
    barStabs = null;
      pulseIndex = 0;
      barIndex = 0;
      currentBarNumber = 0;
      currentBarTime = 0;
      bassQueue = [];
      structureBar = 0;
      structureKey = '';
      sectionAnnounced = false;
      arpCursor = 0;
      arpPhaseLag = 0;
      arpPhaseBarLag = 0;
      arpPhaseCarry = [];
      arpAdditiveNext = null;
      arpAdditiveBar = null;
      arpPlan = null;
      percussionPlan = [];
      textureCoverEnd = 0;
      // A new performance starts a new kit bank (2026-11-06 hunt): after Stop
      // then Play, 7 of 10 restarts opened on a pattern from the last one,
      // which a fresh engine never does.
      percussionBank = [];
      percussionBankBand = null;
      // …and a new auto arp mask: the last performance's carried into the
      // next piece (2026-11-06 hunt).
      autoArpSteps = null;
      autoArpKey = null;
      melodyPlan = emptyMelodyPlan();
      responder = null;
      texturePlan = [];
      motif = null;
      motifPending = null;
      openingMotif = null;
      motifPhrase = 0;
      motifSalience = 0;
      motifSectionPending = false;
      phraseBar = 0;
      motifBank.clear();
      bassGroove = null;
      bassGrooveKey = '';
      bassGrooveBar = 0;
      bassGrooveOpLast = 'state';
      bassPocket = null;
      bassRerolls = 0;
      chordStartBar = 0;
      grooveChoice = null;
      grooveOpening = null;
      grooveNowPending = true;
      grooveDirty = false;
      grooveRedrawRng = null;
      grooveRedraws = 0;
      // A new performance seeds the groove's own stream afresh (bassStream).
      bassRng = null;
      patternMade = null;
      turnsTaken = null;
      turnPlayers = null;
      changesRng = null;
      changesComing = null;
      grooveSectionMoment = false;
      groovePiecePending = true;
      monoNotes.clear();
      // A performance starts from a fresh set of decisions: no frozen bar from
      // the last run, and drift walks that begin wherever this run takes them.
      walkPhases.clear();
      walkTicks.clear();
      // The shaped spreads too: a Rise begins at the bottom and a seeded Step
      // draws its first value afresh, so "the same path each Play" is one.
      driftPhases.clear();
      stepHolds.clear();
      stepDirections.clear();
      // ...and LFO 1's wave, with whatever it and the other sources last delivered.
      lfo1Phase = 0;
      routedPositions.clear();
      resolvedPatches.clear();
      frozenPlans.clear();
      held.clear();
      // Brackets the user drew stay drawn, but they enclose bar numbers this
      // performance has not reached yet: nothing captured is worth keeping.
      loopCapture.clear();
      loopRecord = null;
      heardBars = [];
      again.clear();
      restrike = false;
      // The voice wander is ephemeral: a new performance starts on the voices
      // the user actually selected. v0.0.195: so is a rule's draw, and a
      // rule that redraws per piece gets its one chance at bar 0.
      wanderedVoice.clear();
      ruleVoice.clear();
      pieceDrawPending.clear();
      for (const name of trackOrder()) if (voiceRuleFor(name)) pieceDrawPending.add(name);
      noteTimes.clear();
      statsStart = ctx.currentTime;
      delayTarget = 0;
      currentSection = sectionAtBar(
        resolveStructure(params.structure, params.complexity, params.customStructure),
        0,
        params.customStructure,
      );
      nextPulseTime = ctx.currentTime + 0.15;
      padSwellPhase = 0;
      padRested = true;
      lastPadStrike = null;
      promoted.clear();
      silentRun = 0;
      lastNoteEnd = 0;
      activeSequencer.clear();
      sequencerPlayed.clear();
      fillReturn.clear();
      fillLast.clear();
      fillPieceSpent.clear();
      // A performance opens on the hook's tonic. Establishing here rather than
      // at the first barline is also what resets a loop the last run left
      // mid-pass, and re-reads a mode or repetition changed while stopped.
      establishHook();
      applyLevels(FADE_IN);
      startScheduler();
      tick();
      emit('state', { running: true, paused: false });
      soundOrFresh();
    } finally {
      starting = false;
    }
  }

  /**
   * Graceful ending: the bar in progress finishes, one closing bar resolves to
   * the tonic, and the master fades out under it. Resolves when silent.
   */
  function finish(options) {
    if (finishRequest) return finishRequest.promise;
    if (!isRunning) return Promise.resolve();
    const fadeSeconds = numberIn(
      options && typeof options === 'object' ? options.fadeSeconds : undefined,
      FINISH_FADE_RANGE,
      FINISH_FADE,
    );
    // An ending leaves the repeat first: the piece plays on from the close of
    // the brackets and then resolves, rather than fading out mid-loop.
    clearLoopRegion();
    let resolve;
    const promise = new Promise((r) => { resolve = r; });
    finishRequest = { promise, resolve, fadeSeconds };
    outroStarted = false;
    outroScheduled = false;
    return promise;
  }

  function stop() {
    stopScheduler();
    // A stop ends the piece a pause was holding: the next start() is a new one.
    const frozen = paused && ctx && ctx.state === 'suspended';
    // One that something else put to sleep is not trusted with the next piece.
    const lost = heldOutside && ctx && ctx.state !== 'running';
    paused = heldOutside = false;
    cancelPauseSuspend();
    // A stop during an ending cuts the outro short but still keeps its promise.
    settleFinish();
    // End every sounding note: the context is about to be suspended, and
    // frozen tails — pads hold and release for many seconds — would otherwise
    // resurrect, in whatever key they were played in, on the next start().
    // Over FADE_OUT, the master's own fade, and so done before the suspend
    // (FADE_OUT + 0.2 s): the 50 ms cancel fade made Stop a 50 ms cut of
    // every dry note under a half-second master fade (2026-12-15).
    cancelLiveNotes(FADE_OUT);
    wanderedVoice.clear();
    resetJam();
    if (!isRunning) {
      // Already stopped: the only thing awake may be a context a key woke,
      // and the key that would have let it sleep again (noteOff → keysIdle)
      // has just been dropped with the rest (review of v0.0.312).
      keysIdle();
      return;
    }
    isRunning = false;
    emit('state', { running: false, paused: false });
    if (!ctx || !graph) return;
    if (lost) { freshStarts += 1; idleSuspended = true; throwAway(); return; }
    ctx.fade?.(0, FADE_OUT);
    applyLevels(FADE_OUT);
    if (frozen) {
      // What the pause froze (notes, reverb, echoes) would thaw under the next
      // piece. The context runs again to let it ring out, with the output shut
      // first: nothing is rendering, so there is nothing for that to cut.
      const now = ctx.currentTime;
      graph.output.gain.cancelScheduledValues(now);
      graph.output.gain.setValueAtTime(SILENCE, now);
      outputRamp = null;
      resumeWithTimeout();
    }
    scheduleSuspend(FADE_OUT + 0.2);
  }

  /**
   * A sequencer edit — mode switch or step change, in either the authoritative
   * or the legacy shape — invalidates the bar plan a hold is replaying, so the
   * edit is audible on the next bar instead of waiting for the hold to lift.
   */
  function invalidateEditedPlans(partial) {
    if (!partial || typeof partial !== 'object') return;
    const tracks = partial.tracks && typeof partial.tracks === 'object' ? partial.tracks : null;
    for (const name of [...sequencedTracks(), ...OPT_GRID_TRACKS]) {
      const track = tracks && tracks[name] && typeof tracks[name] === 'object' ? tracks[name] : null;
      if (track && ('sequencer' in track || 'sequencers' in track)) clearFrozen(name);
    }
    if (partial.arp && typeof partial.arp === 'object' && 'steps' in partial.arp) clearFrozen('arp');
    if (partial.percussion && typeof partial.percussion === 'object') clearFrozen('percussion');
  }

  /** An explicit voice choice ends any wander on that track, at once. */
  function clearWanderedVoices(partial) {
    const tracks = partial && typeof partial === 'object' && partial.tracks
      && typeof partial.tracks === 'object' ? partial.tracks : null;
    if (!tracks) return;
    let blendTouched = false;
    const touched = new Set(); // v0.0.195: only THESE tracks re-draw below
    for (const name of trackOrder()) {
      const track = tracks[name] && typeof tracks[name] === 'object' ? tracks[name] : null;
      if (track && 'voice' in track) wanderedVoice.delete(name);
      // v0.0.162: touching a blend (or the explicit voice under one) drops
      // the section's draw for that track and re-draws below, so the edit is
      // audible now rather than a section away. v0.0.195: the rule likewise —
      // Chance to 0 is heard on the next note, not the next section.
      if (track && ('voiceWeights' in track || 'voice' in track || 'voiceRule' in track)) {
        sectionVoice.delete(name);
        ruleVoice.delete(name);
        blendTouched = true;
        touched.add(name);
      }
    }
    if (blendTouched && isRunning) drawSectionVoices(null, touched);
  }

  function setParams(partial) {
    const tracksBefore = trackOrder();
    params = sanitiseParams(partial, params, tracksBefore);
    if (ctx) prepareVoices?.(ctx, params.tracks);
    // A hand on the Tempo dial re-seeds Follow my tempo at the new bpm.
    if (!jamTempoSetting && jamFollowTempo && partial && partial.bpm !== undefined) resetJamTempo();
    // ...and a hand on the key or scale re-seeds Follow my key there.
    if (!jamKeySetting && jamFollowKey && partial && (partial.root !== undefined || partial.mode !== undefined)) resetJamKey();
    // params.userTracks is AUTHORITATIVE: supplying an entry creates the track
    // and omitting one removes it, so the accessors and the graph follow it
    // before anything below reads either.
    const tracksChanged = syncTracks();
    // A track that has gone takes its edges and sampling overrides with it:
    // left stored, a later track reusing the id would silently inherit a
    // patch nobody made for it, and every share link would carry the corpse.
    if (tracksChanged) {
      const gone = tracksBefore.filter((id) => !trackOrder().includes(id));
      if (gone.length) {
        const named = (address) => gone.includes(splitAddress(address)?.owner);
        // Either end: a dial the track owned drives nothing once it has gone,
        // and the dial it drove goes back to its own drift.
        params.routing = (params.routing || []).filter((edge) => !named(edge.destination)
          && !named(paramSourceAddress(edge.source)));
        for (const key of Object.keys(params.sampling || {})) if (named(key)) delete params.sampling[key];
        for (const key of Object.keys(params.stepRule || {})) if (named(key)) delete params.stepRule[key];
      }
    }
    // An offered edge the sanitiser dropped is reported, not swallowed.
    if (partial && partial.routing !== undefined) {
      const refused = routingRefusals(partial.routing);
      if (refused.length) emit('routing-refused', { refused });
    }
    kindPatches.clear();
    resolvedPatches.clear();
    invalidateEditedPlans(partial);
    clearWanderedVoices(partial);
    noteGrooveRuleEdit(partial);
    if (ctx && graph) applyLevels(0.15);
    ensureReverbTail();
    // Announced once the whole edit has landed, so a listener that re-renders
    // from it reads a settled engine. It fires for a params-driven change as
    // well as for addTrack/removeTrack — loading a preset that carries user
    // tracks is a registry change too, and a UI cannot poll for one.
    if (tracksChanged) emit('tracks', { tracks: trackViews() });
  }

  function getParams() {
    return copyParams(params, trackOrder());
  }

  /**
   * The recipe schema's read seam: RECIPE_FIELDS lifted out of this engine's
   * OWN getParams(), never the internal `params` directly, so a recipe can
   * never see anything setParams itself would not have sanitised.
   */
  function getRecipe() {
    const recipe = recipeFromParams(getParams());
    // v0.0.200: a rule the engine resolves from a default is still a rule the
    // recipe must NAME — an unset autoThreshold is the registry's constant,
    // and that constant is what a person copying the recipe needs to see.
    for (const name of trackOrder()) {
      if (!recipe.tracks || !recipe.tracks[name]) continue;
      if (recipe.tracks[name].autoThreshold === undefined) recipe.tracks[name].autoThreshold = autoThresholdFor(name);
      if (hasEntryRule(name) && recipe.tracks[name].entersAt === undefined) recipe.tracks[name].entersAt = Math.max(0, stageBarOf(name));
    }
    // v0.0.201: the same for the arp under auto — the pattern, rate and octaves
    // it plays are Complexity's choice, and the recipe names that choice
    // rather than the manual fields auto is ignoring. Applying it back keeps
    // mode 'auto', so the rebuild plays the same bar; switching to manual
    // afterwards starts from what auto was playing.
    if (recipe.arp && recipe.arp.mode === 'auto') {
      const arpNow = resolvedArpSettings();
      recipe.arp.pattern = arpNow.pattern;
      recipe.arp.rate = arpNow.rate;
      recipe.arp.octaves = arpNow.octaves;
    }
    // v0.0.202: the blocks the piece plays, named — a block preset's (abab,
    // journey) as well as a custom one's, so a person reading the recipe sees
    // the bar-by-bar plan. Under a block preset this is the preset's own
    // blocks, which setParams stores but the preset ignores, so applying the
    // recipe back plays the same; drone, waves and build are curves named by
    // the structure field alone.
    const blocks = structureBlocksFor(
      resolveStructure(params.structure, params.complexity, params.customStructure),
      params.customStructure,
    );
    if (blocks) recipe.customStructure = blocks;
    else delete recipe.customStructure;
    // v0.0.203: the groove is a rule too. No rule set is the engine's own law
    // (Chance auto), and the choice it REALISED for the opening statement is
    // named as Now — applied to a Blank slate, that Now is what the rebuild
    // opens on at any seed, and at the same seed it replays to the byte.
    if (recipe.tracks && recipe.tracks.bass) {
      const stated = recipe.tracks.bass.grooveRule
        ?? { chance: null, when: 'section', pool: [], order: 'weight' };
      const rule = {};
      const now = stated.now ?? grooveOpening;
      if (now) rule.now = copyGrooveChoice(now);
      rule.chance = stated.chance;
      rule.when = stated.when;
      rule.pool = stated.pool;
      rule.order = stated.order;
      recipe.tracks.bass.grooveRule = rule;
    }
    // The kit's variant schedule is a rule too: with none set, the tabs' own
    // weights decide each bar — chance null, the law the recipe now names
    // alongside the weights it lifts with every tab (recipe.js). Applying
    // that named rule back is the same law to the byte (ruledVariant).
    const kit = recipe.tracks && recipe.tracks.percussion;
    if (kit && kit.variantRule === undefined) {
      kit.variantRule = { chance: null, when: 'bar', pool: [], order: 'weight' };
    }
    // "Chord loop as voiced": an unset voicing is still a voicing — the loop
    // as it was established (root position, the seed's own colour) — and the
    // recipe names it, so a person copying it sees what each slot plays. It is
    // the establishment, not the live mutation: the moves are the rule's
    // Chance, and a rebuild applying this Now establishes the same loop.
    if (!recipe.harmony || recipe.harmony.voicing === undefined) {
      const base = establishedVoicing();
      if (base) {
        recipe.harmony = recipe.harmony || {};
        recipe.harmony.voicing = base;
      }
    }
    // The motif rule: an unnamed cell is still a decision the piece made —
    // the cell it opened on is what a rebuild (at any seed) needs to open on.
    if (recipe.tracks && recipe.tracks.melody && recipe.tracks.melody.motif === undefined && openingMotif) {
      recipe.tracks.melody.motif = cloneMotif(openingMotif);
    }
    // v0.0.216: the live position inside every min-max walk, by walk key, in
    // track order — a recipe asked for and not yet landed counts as live.
    // The '@global' spans are not recipe fields, so their walks are not
    // either. Exact numbers, so a seeded walk rebuilt from here walks on
    // along the very same path (seededWalkDraw); an unseeded walk is named
    // at its position, and steps onward from the rebuild's own rng. Only
    // while the engine runs: start() begins every performance on fresh
    // walks, so a stopped engine's last positions are nobody's next ones
    // (and a recipe taken after stop() replays from bar 0 exactly as before).
    const live = new Map(isRunning ? walkPhases : []);
    for (const [key, position] of pendingWalkPositions) live.set(key, position);
    const walks = {};
    for (const name of trackOrder()) {
      const prefix = `${name}:`;
      for (const key of [...live.keys()].filter((k) => k.startsWith(prefix)).sort()) walks[toAddress(key)] = live.get(key);
    }
    if (Object.keys(walks).length) recipe.walks = walks;
    return recipe;
  }

  /**
   * The recipe schema's write seam: a recipe is already shaped like a params
   * partial (recipeFromParams walks each field into the SAME dotted path), so
   * applying one is a setParams call — no rng, no behaviour beyond what
   * setParams already does — plus, since v0.0.216, the walk positions the
   * recipe names, queued for the next barline.
   */
  function applyRecipe(recipe) {
    if (!recipe || typeof recipe !== 'object') return;
    // v0.0.216: `walks` is the one recipe field that is engine state rather
    // than params — it lands at the next barline (or the first bar of the
    // next performance), never mid-bar.
    const { walks, ...rest } = recipe;
    setParams(rest);
    if (!walks || typeof walks !== 'object') return;
    for (const [address, value] of Object.entries(walks)) {
      const key = toWalkKey(address);
      if (!key || !params.tracks[splitAddress(address).owner]) continue;
      const position = typeof value === 'number' ? value : Number.NaN;
      if (Number.isFinite(position)) pendingWalkPositions.set(key, clamp(position, 0, 1));
    }
  }

  /**
   * The voicing the loop establishes with: the established hook's when the
   * piece has started, the seed's own when it has not (root position, the
   * suffix's colour), and null when an unstarted walk has not drawn one yet.
   */
  function establishedVoicing() {
    const variant = hookBase
      ?? (playingSeed() ? buildHook({ seed: playingSeed(), scaleLength: modeScale().length }) : null);
    if (!variant) return null;
    return variant.degrees.map((_, i) => ({ inversion: variant.inversions[i], extension: variant.extensions[i] }));
  }

  /**
   * v14 live readouts: the numbers the engine is ACTUALLY playing right now,
   * for dials that show a drifting value. Every RangeValue is resolved through
   * its current walk position, the voice is the one sounding (wander included,
   * which is what lets an editor follow it), and the patch is the resolved one
   * that voice is being played with. Cheap enough to poll a few times a second
   * — it reads state, allocates a small object and draws no randomness.
   */
  function getResolved() {
    const tracks = {};
    for (const name of trackOrder()) {
      const config = params.tracks[name];
      const resolved = {
        state: config.state,
        active: isActive(name),
        // v0.0.198: the EFFECTIVE ladder position — this track's own override
        // when it has one, else the registry's, exactly what isActive's own
        // autoActiveTracks() call decides "joins" from.
        autoThreshold: autoThresholdFor(name),
        voice: effectiveVoice(name),
        level: resolveRange(name, 'level', config.level),
        // Owner item 80: the track's lowpass tone ceiling in Hz, the value
        // applyTracks is gliding it to now (section intensity and Energy's
        // filter axis both included).
        tone: Math.round(toneCeiling(name)),
        // v0.0.203: the bass groove's live Now — the four choices playing.
        ...(name === 'bass' && grooveChoice ? { groove: copyGrooveChoice(grooveChoice) } : {}),
        randomness: trackRandomness(name),
        // v21 followers, resolved: the feel this track is actually swung by
        // (its own, or the global dial it follows) and the multiplier its
        // event rate is actually taking (1 while it follows complexity).
        swing: trackSwing(name),
        density: trackDensity(name),
        held: held.has(name) || isFrozenTrack(name),
        // v0.0.275: the dissolved row, resolved — in the legacy aspect order,
        // because resolving can open a walk and the walks open in call order.
        spreads: {
          voiceWander: dialAmount(name, 'voiceWander'),
          dynamics: dialAmount(name, 'dynamics'),
          octaveWander: dialAmount(name, 'octaveWander'),
          timing: spreadAmount(name, 'timing'),
          pan: spreadAmount(name, 'pan'),
        },
      };
      if (config.dissonance !== undefined) resolved.dissonance = trackDissonance(name);
      // Where the dials with no field above stand. A walk no note has opened
      // is left shut: opening one draws from the piece.
      const at = (param, value) => (value && typeof value === 'object'
        && (walkPhases.has(`${name}:${param}`) || routedPositions.has(`${name}:${param}`))
        ? resolveRange(name, param, value) : null);
      resolved.now = {
        pan: lastDraws[`${name}:pan`],
        timing: lastDraws[`${name}:timing`],
        glide: at('glide', config.glide),
        passingNotes: at('passingNotes', config.passingNotes),
        ...(name === 'arp' ? { gate: at('gate', params.arp.gate), phase: at('phase', params.arp.phase) } : {}),
      };
      // The kit as the grid is currently keyed: a dynamic lane list is the one
      // readout a percussion UI cannot derive from anything else.
      if (config.lanes) resolved.lanes = config.lanes.map((lane) => ({ ...lane }));
      if (config.sequencers && config.sequencers.length > 1) {
        resolved.sequencer = clamp(activeSequencer.get(name) ?? 0, 0, config.sequencers.length - 1);
        // The kit's fill rule: true for the one bar a fill is playing.
        if (config.fillRule) resolved.fill = fillReturn.has(name);
      }
      // The motif rule's live Now: the cell the melody is developing right
      // now (null before its first phrase, or while it is off).
      if (name === 'melody') resolved.motif = motif ? cloneMotif(motif) : null;
      tracks[name] = resolved;
    }
    const patches = {};
    for (const name of trackOrder()) {
      const patch = patchFor(name);
      patches[name] = patch ? copyPatch(patch) : null;
    }
    // The kit's sounds with settings of their own, as last struck this bar.
    const kinds = {};
    const struck = `percussion:${effectiveVoice('percussion')}:`;
    for (const [key, patch] of resolvedPatches) if (key.startsWith(struck)) kinds[key.slice(struck.length)] = patch;
    // v0.0.56: the global dials the user has spread, at the value this bar is
    // actually playing. Only the spread ones are reported — a dial that is not
    // drifting has nothing to show that its own pointer does not already say,
    // and a live mark on top of a still pointer would be noise.
    const globals = {};
    for (const key of Object.keys(params.spans || {})) {
      if (NUMERIC_RANGES[key]) globals[key] = params[key];
    }
    return {
      running: isRunning,
      bar: currentBarNumber,
      section: { label: currentSection.label, intensity: currentSection.intensity },
      globals,
      // Jam: whether the band is following the player, and its dynamics lift.
      jam: getJam(),
      jamListen,
      jamTempo: jamFollowTempo,
      jamKey: jamFollowKey,
      jamDynamics,
      tracks,
      patches,
      kinds,
      arp: resolvedArpSettings(),
      // "Chord loop as voiced": the loop as it is sounding NOW — mutation,
      // recall and pool draws included — so a page can show the live voicing
      // beside the rule's Now and offer it to the Pool. Null before start.
      hook: hook ? {
        index: hookIndex,
        degrees: [...hook.degrees],
        voicing: hook.degrees.map((_, i) => ({ inversion: hook.inversions[i], extension: hook.extensions[i] })),
        ...(hook.written ? { written: hook.written.map((chord) => ({ ...chord })) } : {}),
        ...(hook.bars ? { bars: [...hook.bars] } : {}),
        // The stored loop has changed and plays when this one comes round.
        waiting: seedKey(playingSeed()) !== hookSeedKey,
      } : null,
      arpPhase: resolvedArpPhase(),
      arpAdditive: resolvedArpAdditive(),
    };
  }

  /**
   * v0.0.217: where the phase process stands at the start of this bar — the
   * offset in percent, the copy's lag in beats, and (while the arp has a
   * figure this bar) that lag as steps of the figure, wrapped at its length,
   * so "1.4 of 3" reads as "one note behind and drifting towards two". Null
   * when the arp has no phase copy.
   */
  /**
   * v0.0.228: where the additive process stands at the start of this bar —
   * the cell's length out of the figure's, and which repetition of the cell
   * is playing. Null when the arp has no additive process; cell null while
   * the arp has not yet played a bar under it.
   */
  function resolvedArpAdditive() {
    const cfg = arpAdditiveSettings();
    if (!cfg) return null;
    const out = { every: cfg.every, mode: cfg.mode, cell: null, figure: null, repetition: null };
    if (arpAdditiveBar && arpAdditiveBar.stage.length) {
      out.cell = arpAdditiveBar.stage[0];
      out.figure = arpAdditiveBar.length;
      out.repetition = arpAdditiveBar.startReps + 1;
    }
    return out;
  }

  function resolvedArpPhase() {
    const percent = arpPhasePercent();
    if (!(percent > 0)) return null;
    const out = { percent, lagBeats: round3(arpPhaseBarLag), steps: null, figure: null };
    const sequence = arpPlan ? arpSequenceFor(arpPlan) : [];
    const stepBeats = arpPlan ? arpPlan.stepBeats ?? ARP_RATES[params.arp.rate] ?? 0.5 : 0;
    if (sequence.length && stepBeats > 0) {
      const figure = sequence.length * stepBeats;
      out.steps = round3((((arpPhaseBarLag % figure) + figure) % figure) / stepBeats);
      out.figure = sequence.length;
    }
    return out;
  }

  /**
   * One analyser per track, plus v26's `total` — the post-compressor master
   * tap the scope draws its white trace from. Every entry is null before
   * start(), because the graph they belong to does not exist yet.
   */
  function getAnalysers() {
    return {
      ...Object.fromEntries(
        trackOrder().map((name) => [name,
          graph && graph.tracks[name] ? graph.tracks[name].analyser : null]),
      ),
      total: graph ? graph.masterAnalyser : null,
    };
  }

  /** The master tap on its own — the same node getAnalysers() files as 'total'. */
  function getMasterAnalyser() {
    return graph ? graph.masterAnalyser : null;
  }

  /** What actually leaves the engine — post-fader, post-limiter. See buildGraph. */
  /** The output route and the context's own latency figures, for display
   *  and for tests — the honest floor a browser instrument stands on. */
  function getOutputInfo() {
    if (!ctx) return null;
    return {
      mode: output ? output.mode : null,
      baseLatency: Number.isFinite(ctx.baseLatency) ? ctx.baseLatency : null,
      outputLatency: Number.isFinite(ctx.outputLatency) ? ctx.outputLatency : null,
      sampleRate: ctx.sampleRate,
      state: ctx.state,
      interruptions,
      wakesAsked,
      freshStarts,
      ahead: ctx.ahead,
    };
  }

  // The page's Save as WAV taps this node (src/scripts/wav-capture.js), so it
  // has to stay what leaves the engine: post-fader, post-limiter.
  function getOutputAnalyser() {
    return graph ? graph.outputAnalyser : null;
  }

  /** The audio clock, as it is heard. */
  function now() {
    return ctx ? ctx.heard ?? ctx.currentTime : 0;
  }

  /**
   * v9 cost meters. `activeNotes` counts notes actually sounding right now (not
   * the scheduled-but-silent ones the lookahead has already queued);
   * `notesPerMin` is a rolling rate over the last NOTE_RATE_WINDOW seconds,
   * extrapolated while the run is younger than the window; `nodesEstimate` is a
   * coarse proxy for the UI's cost meter — the fixed per-track chain plus an
   * averaged per-note node count, NOT a census (voices build what they need).
   * `total` is an alias of `totalActiveNotes` for the power governor's naming.
   */
  function getStats() {
    pruneLiveNotes();
    const at = ctx ? ctx.currentTime : 0;
    const span = clamp(at - statsStart, 1, NOTE_RATE_WINDOW);
    const perTrack = {};
    for (const name of trackOrder()) {
      perTrack[name] = { activeNotes: 0, nodesEstimate: 0, notesPerMin: 0 };
    }
    let totalActiveNotes = 0;
    for (const entry of liveNotes) {
      if (entry.when > at || entry.until <= at) continue;
      // A note left ringing by a track the user has just removed is still
      // polyphony the CPU is paying for, so it counts in the total even though
      // the track it belonged to no longer has a row.
      const row = perTrack[entry.track];
      if (row) row.activeNotes += 1;
      totalActiveNotes += 1;
    }
    for (const name of trackOrder()) {
      const times = noteTimes.get(name);
      const recent = times ? times.filter((when) => when > at - NOTE_RATE_WINDOW).length : 0;
      perTrack[name].notesPerMin = round3((recent * 60) / span);
      perTrack[name].nodesEstimate = ctx
        ? NODES_PER_TRACK + perTrack[name].activeNotes * NODES_PER_NOTE
        : 0;
    }
    return {
      perTrack,
      totalActiveNotes,
      total: totalActiveNotes,
      // The scheduler's own starvation record: pulses reached after their
      // start time, how far behind the worst was, and when the last one was.
      late: {
        count: lateCount, worstSeconds: round3(lateWorst), lastAt: round3(lateLastAt),
        // The furthest behind a wake came, how far ahead the engine now works,
        // and the notes left out.
        wake: round3(lateWake), lead: round3(lead), dropped: lateDropped,
      },
    };
  }

  /**
   * Cap the simultaneous polyphony (v9 power governor), and the reverb tail
   * with it. Anything unusable — no argument, a missing or non-finite field —
   * means "no cap" for that field, so a page that cannot read the governor's
   * sensors never starves the music. `reverbSeconds` is read
   * FEATURE-TOLERANTLY: a governor too old to publish one leaves the tail
   * uncapped rather than silencing it.
   */
  function setPowerBudget(budget) {
    const wanted = budget && typeof budget === 'object' ? budget.maxNotes : undefined;
    const num = typeof wanted === 'number' ? wanted : Number(wanted);
    maxNotes = wanted !== undefined && wanted !== null && Number.isFinite(num)
      ? Math.max(1, Math.floor(num))
      : Infinity;
    setReverbSeconds(budget && typeof budget === 'object' ? budget.reverbSeconds : undefined);
  }

  /**
   * The governor's reverb cap on its own — power.js documents `reverbSeconds`
   * as a tier budget field, and this is the hook it names. It CAPS rather than
   * sets: the tail the listener gets is min(params.reverbTail, this), so a
   * tier change never overwrites what the user asked for. Anything unusable
   * lifts the cap.
   */
  function setReverbSeconds(seconds) {
    const num = typeof seconds === 'number' ? seconds : Number(seconds);
    reverbBudget = seconds !== undefined && seconds !== null && seconds !== ''
      && Number.isFinite(num) ? num : Infinity;
    ensureReverbTail();
  }

  // Going hidden widens the scheduling horizon; ticking right away closes the
  // gap between the narrow visible lookahead and the first (possibly clamped)
  // hidden timer fire. Firing on return-to-visible is harmless.
  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', () => {
      if (isRunning && ctx && !outroScheduled && !paused) tick();
    });
  }

  return {
    arm,
    start,
    finish,
    stop,
    pause,
    resume,
    get running() {
      return isRunning;
    },
    // v26: running AND held. A paused engine has not stopped — its position,
    // its bar count and its scheduled notes are all still there.
    get paused() {
      return paused;
    },
    randomise,
    setLoopRegion,
    clearLoopRegion,
    setParams,
    getParams,
    getRecipe,
    applyRecipe,
    getResolved,
    // v0.0.194: the bar a track first may sound in (null when off), so the
    // transport can say "Bass enters in 2 bars" instead of playing silence.
    entryBar,
    getTracks: trackViews,
    canAddTrack,
    addTrack,
    removeTrack,
    getTrackManifest,
    getAnalysers,
    getMasterAnalyser,
    getOutputAnalyser,
    getOutputInfo,
    getStats,
    setPowerBudget,
    setReverbSeconds,
    // v28 live play-along, and the record button over it.
    noteOn,
    noteOff,
    allNotesOff,
    setJam,
    getJam,
    setJamListen,
    setJamTempo,
    getJamTempo,
    setJamKey,
    getJamKey,
    getJamListen,
    setJamDynamics,
    jamBreath,
    jamBend,
    armCapture,
    stopCapture,
    undoCapture,
    getLastTake,
    setLastTake,
    requantiseCapture,
    getCapture,
    // Post-master mix as a MediaStream (what the listener hears), for
    // page-side MediaRecorder. Both routes carry a MediaStreamDestination —
    // the element sink feeds its <audio> from it, the direct route keeps it
    // as a silent parallel tap. Null only pre-start or where the platform
    // has no createMediaStreamDestination.
    getOutputStream() {
      return output && output.streamDest ? output.streamDest.stream : null;
    },
    on,
    now,
  };
}

export default createEngine;
