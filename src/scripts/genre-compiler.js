/**
 * Genre compiler (v26) — src/data/genres/[slug].json → engine params.
 *
 * The genre files are GENERATIVE RULES, not presets: weighted enums, a chord
 * grammar with substitution rules and a groove grammar. This module is the one place that turns those rules into a params
 * object the engine already understands, so the engine never has to parse — or
 * ship — a note of genre data. It is pure: no DOM, no audio, no module state,
 * deterministic under the `rng` it is handed, and safe to import in Node.
 *
 * WHERE IT RUNS. Page-side, at the moment a listener picks a genre. The engine
 * takes the compiled params through its ordinary `setParams`, plus a `genre`
 * slug it carries as an inert tag (see ambient-engine.js § genre tag). That is
 * the whole engine-side contract: no genre table inside the engine, no genre
 * behaviour inside the engine, and a compiled params object that a share link
 * or a preset can hold without this module being present to read it back.
 *
 * THE DRAW ORDER is fixed, and every draw consumes exactly one rng() call
 * whether or not the genre declares anything usable for it — that is what makes
 * a seed reproduce a genre bar for bar, and what stops a genre with (say) one
 * time signature shifting every later draw in the stream:
 *
 *   1 time signature   2 mode        3 bpm            4 swing
 *   5 harmonic rhythm  6 structure   7 progression seed + one roll per token
 *   8 the melody's opening cell — ONLY when the genre writes
 *     fallbackLists.motifs (v0.0.222). Last, and absent for a genre without
 *     the list, so every other genre's stream is the stream it always was.
 *
 * Everything else — instrumentation, levels, densities, the kit, the patches —
 * is a deterministic function of the data and those draws.
 *
 * WHAT MAPS ONTO WHAT
 *
 *   essence.bpm/swing            → params.bpm / params.swing (uniform draw)
 *   essence.timeSignatures       → params.timeSignature (weighted)
 *   essence.modes                → params.mode (weighted, SCALES-checked)
*   (unit 10, v0.0.178: applyGenreOverrides lays a person's re-ruling of
 *   bpm, swing, timeSignatures, modes and harmonicRhythm onto a genre
 *   before it is compiled; unit 11, v0.0.179, adds energyArc, extensionBias,
 *   dissonanceRange, densityBias, reverbTail and perTrack instrumentation;
 *   ESSENCE_CHOICES lists what each enumerated one may hold)
 *   essence.energyArc            → params.structure (weighted, STRUCTURES-checked)
 *   chordLanguage.harmonicRhythm → params.harmony.rhythm (weighted)
 *   chordLanguage grammar + subs → params.harmony.seed (the expanded chord
 *                                  loop, which the hook establishes from),
 *                                  params.repetition (loop LENGTH) and
 *                                  params.complexity (chord COLOUR) — see below
 *   chordLanguage.extensionBias  → params.complexity, blended with the colour
 *                                  the expanded progression actually asks for
 *   chordLanguage.modeNumerals   → the seed's numerals rewritten in the drawn
 *                                  mode only (v0.0.317; no draw — modeNumeral);
 *                                  a numeral the map does not name that lands
 *                                  on the mode's diminished chord is steered
 *                                  a third down (v0.0.319; no draw — steerNumeral)
 *   chordLanguage.chordsAs       → how the grammar is read (no draw). 'scale',
 *                                  or absent: every chord stacked from the
 *                                  drawn mode, as all of the above. 'written':
 *                                  every symbol sounds as it says
 *                                  (written-chords.js); each seed slot carries
 *                                  its root and quality, and modeNumerals and
 *                                  the diminished steer do not apply
 *   chordLanguage.changes        → params.harmony.changes, a song form and the
 *                                  odds of its rules (chord-changes.js), and
 *                                  params.harmony.seed, the first chords made
 *                                  from it (one draw, last of all; only where
 *                                  chordsAs is 'written', and then the
 *                                  grammar's rows are drawn but not played)
 *   chordLanguage.hookRule       → params.harmony.hookRule (v0.0.316; pass-
 *                                  through, no draw — the engine sanitises it)
 *   grooveGrammar                → the kit grid and the bass's params — below
 *   instrumentation.perTrack     → params.tracks[*].state/voice/level/randomness
 *                                  (an Auto track with no rung of its own that
 *                                  the drawn arc never reaches gets one it can:
 *                                  reachAutoTracks, open question 50; no draw)
 *   instrumentation.reverbTail   → params.reverbTail
 *   essence.process.arpPhase     → params.arp.phase (v0.0.217; sparse, no draw)
 *   essence.process.arpAdditive  → params.arp.additive (v0.0.228; sparse, no draw)
 *   essence.process.arpFigure    → params.arp's mode, rate, pattern, octaves, steps
 *   instrumentation.patches      → params.patches (pass-through; engine clamps)
 *   essence.dissonanceRange      → params.tracks[tuned].dissonance, as a RANGE
 *   essence.densityBias          → params.tracks[*].density on the five tracks
 *                                  that read one (bass, melody, texture, arp,
 *                                  percussion; the pad has no event rate)
 *   perTrack[t].densityScale     → that track's share of the bias (v0.0.222):
 *                                  density = bias × scale on a non-groove track
 *                                  (melody, texture, arp); absent is 1
 *   perTrack.melody.motifRule    → params.tracks.melody.motifRule (pass-through)
 *   fallbackLists.motifs         → params.tracks.melody.motif, ONE cell drawn
 *                                  per compile (draw 8) — the genre's own
 *                                  opening ideas, the way fallbackLists.grooves
 *                                  is its own kit. A perTrack.melody.motif (a
 *                                  person's Now) wins; the draw is still made.
 *
 * Every one of these is a field the Rules panel shows and a person can enter
 * (src/scripts/genre-fields.js; tests/genre-rebuild-coverage.mjs). v0.0.317
 * (rebuild gaps) removed the two the app could not: the genre-defying dials
 * (`defiance`, which nothing ever handed a position, so they never moved a
 * note) and the legacy `fallbackLists.progressions` read — a stored genre
 * that still carries the list has it folded into weighted rows when it is
 * loaded (genre-fields.js foldLegacyGenre), the same draw to the byte.
 *
 * THE PROGRESSION, AND WHAT SURVIVES THE TRIP. `expandProgression` is the real
 * thing: it draws a seed from the grammar's rows by their stated weight (a row
 * is a string, weight 1, or `{ value, weight }` like a mode — v0.0.317 folded
 * the old hidden fallbackLists.progressions double-count into these weights, so
 * every weight that decides a draw is one a person can read and type), applies at most
 * one substitution rule per token at the rule's own probability, and parses the
 * result into mode-relative scale degrees under the v25 grammar vocabulary
 * rule (ordinal-1 = scale-degree index; case and 7/9/13/maj7/maj9 suffixes are
 * colour, and the engine's diatonic third-stack realises them).
 *
 * What reaches the engine is the expanded loop ITSELF, as `harmony.seed` — the
 * engine's hook establishes from those degrees instead of walking its own —
 * plus the two params that describe its shape:
 *
 *   repetition  the hook's loop LENGTH — buildHook draws
 *               round(4 + (1 - repetition) * 4) chords, so the compiled
 *               repetition is that inverted against the expanded seed's length
 *   complexity  the colour — buildChord adds the 7th at 0.35 and the 9th at
 *               0.7, so a grammar full of ninths compiles to a complexity that
 *               can actually voice them, and a triad grammar to one that cannot
 *
 * Both still matter with a seed present: complexity is the colour every slot's
 * own extension nudges from, and repetition still sets how often the loop
 * mutates and how long the recall cycle runs. The seed is an establishment,
 * not a freeze — the hook mutates, banks and recalls it as it does any loop.
 * A degree the drawn mode does not have (a VII under a pentatonic) is folded
 * an octave up before it leaves here (foldChordToken), so the loop reaches
 * the engine in every mode the genre lists; the sanitiser's whole-or-nothing
 * refusal now only meets a seed longer than the hook can hold.
 *
 * THE GROOVE GRAMMAR, AND THE TWO PATHS.
 *
 *   Kit path (fallbackLists.grooves present, nine of the twelve genres):
 *   every groove becomes a MANUAL percussion sequencer — low/mid/high masks
 *   written onto the sixteenth grid, one sequencer per groove with even
 *   transition weights, so the kit shuffles between the genre's own patterns.
 *   The bass needs no anchor instruction on this path: the engine locks the
 *   line to percussion's low lane by itself, which is exactly what the
 *   anchorPatterns describe.
 *
 *   Grammar path (no fallback kit — ambient, new age, minimalism):
 *   percussion stays on `auto` and the grammar is GUIDANCE. anchorPatterns set
 *   the auto kit's density relative to four-on-the-floor (bounded, so a
 *   sixteenth-grid anchor cannot compile to a machine-gun), and nothing fakes a
 *   grid the director did not write.
 *
 *   Both paths: pocketMs → the bass's Timing spread (tracks.bass.timing, a
 *   half-width against the engine's own lay-back ceiling, BASS_POCKET seconds
 *   at half-width 1 — vary.timing until v0.0.275), syncopationCells →
 *   a small bass-density uplift (buildBassGroove only reaches for a second cell
 *   above density 0.6), and the declared articulation set → a bass-density
 *   nudge into the band whose articulation menu matches it (buildBassGroove
 *   offers holdOne/longShort below ~0.4 and the full menu above it).
 *
 * SIXTEEN-STEP MASKS IN ODD METRES — the question the v25 review left open,
 * decided here: TRUNCATE TO THE METRE PREFIX, exactly as the sequencer contract
 * already treats its own 20-slot lanes ("shorter metres use a prefix"). A mask
 * character maps to the slot of the same index, for as many slots as the metre
 * has; 3/4 and 6/8 play the mask's first twelve, 7/8 its first fourteen, 4/4
 * all sixteen, and 5/4 plays all sixteen and RESTS the last four slots of the
 * bar. Rests, not defaults: a mask written for 4/4 has nothing to say about a
 * fifth beat, and the engine's default step is `on`, so silence has to be
 * written explicitly or the bar sprouts hits the director never wrote. Not
 * chosen: rescaling the mask onto the metre (invents onsets between the
 * written ones and destroys the clave/backbeat placements that ARE the genre)
 * and wrapping it round (puts a downbeat kick on beat 4½ of a 7/8 bar).
 */

import { cleanEnding, cleanIntro, cleanLoosens, cleanPhraseForm, cleanTurns } from './ending.js';
import {
  AUTO_THRESHOLDS,
  BASS_POCKET,
  HARMONY_RHYTHMS,
  HOOK_MAX_CHORDS,
  HOOK_MIN_CHORDS,
  PERCUSSION_LANES,
  SCALES,
  SEQUENCER_STEP_COUNT,
  ENTERS_AT_RANGE,
  WALKING_FIELDS,
  ARP_PATTERNS,
  ARP_RATES,
  MELODY_FEEL,
  PAD_FEEL,
  cleanStabs,
  STRUCTURES,
  TIME_SIGNATURES,
  TRACK_ORDER,
  TRACK_STATES,
  TUNED_TRACKS,
  consonantDegree,
  diminishedDegree,
  ladderEnergy,
  parseWrittenChord,
  resolveStructure,
  writtenSlot,
  sanitiseParams,
  seededStream,
  sectionAtBar,
  sequencerStepsPerBar,
} from './ambient-engine.js';
import { scaleCentsOf } from './melody-scales.js';
import { cleanChanges, makeChanges } from './chord-changes.js';
import { complexityFromEnergy } from './energy-map.js';

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const round3 = (v) => Math.round(v * 1000) / 1000;
const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/** A usable finite number, or `fallback` — the same reading the sanitiser does. */
function numberOr(value, fallback) {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') return fallback;
  const num = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(num) ? num : fallback;
}

/**
 * One weighted draw. ALWAYS consumes exactly one rng() call, including when
 * nothing in the list is usable — a genre that declares one time signature and
 * a genre that declares five must leave the stream in the same place, or the
 * draw order above would mean nothing. `allowed`, when given, is the engine's
 * own enum for the field: a value the engine could not accept is not a draw
 * this module gets to make.
 */
function weightedPick(list, rng, allowed = null) {
  const roll = rng();
  const pool = [];
  let total = 0;
  for (const entry of Array.isArray(list) ? list : []) {
    const value = isObject(entry) ? entry.value : entry;
    if (allowed && !allowed.includes(value)) continue;
    const weight = numberOr(isObject(entry) ? entry.weight : 1, 1);
    if (!(weight > 0)) continue;
    total += weight;
    pool.push({ value, weight });
  }
  if (!pool.length) return undefined;
  let r = roll * total;
  for (const entry of pool) {
    r -= entry.weight;
    if (r <= 0) return entry.value;
  }
  return pool[pool.length - 1].value;
}

/** A uniform draw inside `[lo, hi]`, one rng() call whatever the range says. */
function betweenRange(range, rng) {
  const roll = rng();
  if (!Array.isArray(range) || range.length < 2) return undefined;
  const lo = numberOr(range[0], undefined);
  const hi = numberOr(range[1], undefined);
  if (lo === undefined || hi === undefined) return undefined;
  return lo <= hi ? lo + roll * (hi - lo) : hi + roll * (lo - hi);
}

// -- the chord grammar ------------------------------------------------------

/** Roman ordinals, case-insensitive: the v25 grammar's whole numeral vocabulary. */
const ROMAN_ORDINALS = Object.freeze({ i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6, vii: 7 });

const CHORD_TOKEN = /^([ivIV]+)(.*)$/;

/**
 * One chord symbol as the engine reads it. The numeral is a mode-relative
 * ordinal and `degree` is ordinal-1 — the scale-degree index every engine-side
 * consumer takes, wrapping octave-up by itself in the scales shorter than seven
 * notes. Case is the director's colour hint, not an instruction: the mode
 * decides whether a degree is major or minor, which is why the vocabulary bans
 * accidentals outright.
 */
export function parseChordToken(token) {
  const text = typeof token === 'string' ? token.trim() : '';
  const match = CHORD_TOKEN.exec(text);
  if (!match) return null;
  const ordinal = ROMAN_ORDINALS[match[1].toLowerCase()];
  if (ordinal === undefined) return null;
  return {
    token: text,
    degree: ordinal - 1,
    minor: match[1] === match[1].toLowerCase(),
    suffix: match[2],
  };
}

/**
 * A parsed chord symbol folded into a mode of `scaleLength` degrees — the
 * octave-up wrap parseChordToken's note promises, done where it was not.
 *
 * Every grammar is written in seven ordinals, and five genres also list a
 * five- or six-note mode (two pentatonics, the whole-tone scale). Until
 * v0.0.287 a VII drawn under a pentatonic went to the engine as written, the
 * hook-seed sanitiser refused the whole loop ("a degree the mode cannot
 * play") and the genre walked a loop of its own: a tenth of Ambient's,
 * Deep House's and New Age's draws and a fifth of Techno Tools' pentatonic
 * ones — the genre whose one line is "a dry machine loop on ONE chord" —
 * played chords no grammar of theirs wrote. The engine's own
 * scaleDegreeToMidi already reads degree 6 of a five-note scale as degree 1
 * an octave up, so VII in a pentatonic IS II: the numeral is rewritten to
 * that ordinal, case (the director's colour hint) and suffix kept. A degree
 * the mode has is returned as written, so every draw that compiled before
 * compiles to the same bytes.
 */
const ORDINAL_NUMERALS = Object.freeze(['i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii']);

function foldChordToken(chord, scaleLength) {
  const length = Number.isInteger(scaleLength) && scaleLength > 0 ? scaleLength : 7;
  if (chord.degree < length) return chord.token;
  const numeral = ORDINAL_NUMERALS[chord.degree % length];
  return (chord.minor ? numeral : numeral.toUpperCase()) + chord.suffix;
}

/**
 * How much chord colour a symbol is asking for, on the engine's own scale:
 * `buildChord` adds the seventh at complexity 0.35 and the ninth at 0.7, so a
 * ninth-or-higher symbol has to compile above the second threshold and a plain
 * triad below the first for the notation to mean what it says.
 */
function chordColour(suffix) {
  if (/(?:9|11|13)/.test(suffix)) return 0.8;
  if (/7/.test(suffix)) return 0.5;
  return 0.2;
}

/**
 * One progressionGrammar row as `{ value, weight }`, or null when it is not a
 * usable row. A row is a seed string (weight 1) or `{ value, weight }` — the
 * same shape as a weighted mode — so a genre's "this loop is what keeps it
 * recognisable" is a number on the row, where the Rules panel can show it and
 * a person can type it, not a second hidden list.
 */
export function progressionRow(entry) {
  const value = isObject(entry) ? entry.value : entry;
  if (typeof value !== 'string' || !value.trim()) return null;
  const weight = numberOr(isObject(entry) ? entry.weight : 1, 1);
  return { value: value.trim(), weight };
}

/**
 * The seed pool: the grammar's rows, each at its own weight (a seed written on
 * two rows sums, first row's place kept; a weight of 0 or less is not drawn).
 *
 * v0.0.317: the grammar is the ONLY pool. A seed a genre also named in the
 * old `fallbackLists.progressions` list silently weighed double — Synthwave's
 * two anchor loops drew at 2/7 each, not the 1/5 its five visible rows
 * implied — and nothing a person could enter in the app said so. The three
 * genres that carried the list write those weights on their rows; the list
 * is no longer read at all (rebuild gaps), and a stored genre that still has
 * one is folded into rows on load (genre-fields.js foldLegacyGenre). The
 * compiled draws are byte-identical (tests/genre-rebuild-coverage.mjs).
 */
function seedPool(grammar) {
  const add = (weights, rows) => {
    for (const entry of Array.isArray(rows) ? rows : []) {
      const row = progressionRow(entry);
      if (!row || !(row.weight > 0)) continue;
      weights.set(row.value, (weights.get(row.value) ?? 0) + row.weight);
    }
    return weights;
  };
  const weights = add(new Map(), grammar);
  return [...weights].map(([value, weight]) => ({ value, weight }));
}

/**
 * At most ONE substitution per token, taken from the first rule that both names
 * it and wins its own roll. A substitution is a colour swap, not a rewrite
 * loop: re-running the rules over their own output would let `V7 → V13` chase
 * `V13 → …` round a cycle, and no genre file means that.
 */
/**
 * AUDIT FIX: `from` is matched case-INSENSITIVELY, because this file's own
 * vocabulary rule says case is the director's colour hint and not an
 * instruction — so `vii` and `VII` are the same chord. Nine rules across five
 * genres could never fire, four of them because the grammar spells the same
 * numeral in the other case, and two of THOSE are prob-1 rules (ambient's and
 * new age's "this chord must never survive"). One consequence is deliberate
 * and left alone: bossa's `V7 → V13` now fires on its `v7`, which is the rule
 * its director wrote.
 *
 * As written, case and accidental are part of the chord (VI7 is not vi7), so
 * `from` must name the same chord.
 */
function substituteToken(token, rules, rng, written = false) {
  const plain = (text) => (written ? parseWrittenChord(text)?.token ?? String(text) : String(text).toLowerCase());
  for (const rule of rules) {
    if (!isObject(rule) || typeof rule.from !== 'string' || typeof rule.to !== 'string') continue;
    if (plain(rule.from) !== plain(token)) continue;
    if (rng() < numberOr(rule.prob, 0)) return rule.to;
  }
  return token;
}

/**
 * v0.0.317 (genre half-dim): `chordLanguage.modeNumerals`, the genre's own
 * answer to "this numeral, in THAT mode": `{ lydian: { IV: "II" } }`. Chord
 * numerals are mode-relative, so a loop written for one mode can land on the
 * diminished degree of another — I IV in lydian is C F#dim, i VI in dorian is
 * Cm Am7b5 — and the owner heard the result in Lofi Beats as "unlistenable".
 * The map rewrites the NUMERAL only, after the substitutions and only in the
 * drawn mode, so the suffix (the colour) and every draw stay as they were;
 * a mode the map does not name compiles to the same bytes as before.
 * Numerals match case-insensitively, like substitution rules.
 */
function modeNumeral(token, map) {
  const chord = parseChordToken(token);
  if (!chord || !isObject(map)) return token;
  const key = Object.keys(map).find((from) => from.toLowerCase() === ORDINAL_NUMERALS[chord.degree]);
  const to = key === undefined ? null : parseChordToken(String(map[key]));
  return to ? `${to.token}${chord.suffix}` : token;
}

/**
 * v0.0.319 (added-mode dim): the same answer for a mode NOBODY wrote a
 * stand-in for. A person who adds dorian to Lofi Beats in the Rules panel
 * gets its vi7 on C dorian's diminished sixth degree, Am7b5 — the chord the
 * owner called "unlistenable" — because modeNumerals only names the modes the
 * genre's author thought of. So a numeral the drawn mode's map does NOT name,
 * landing on a diminished chord, is steered the way the engine steers its own
 * walk (ambient-engine.js consonantDegree): to the chord a third below, the
 * one it is the upper three notes of (dorian vi → IV, ionian vii → V), then
 * the nearest neighbours. Numeral only, case and suffix kept, no draw.
 * Generic: no mode, genre or numeral is named here.
 *
 * Returns `{ token, from, to, named }`: the token to play, and when it was
 * steered the degrees it moved between (else `to` is null). `written` is the
 * token before the map, which is what the map is keyed on. A numeral the map
 * DOES name (`named`) is the person's own answer and is played as the map
 * says, even onto a diminished chord. Degree 0 is never moved (a person who picks locrian
 * picked its tonic), nor is a chord in a mode with no consonant degree left.
 */
function steerNumeral(token, scale, map, written = token) {
  const chord = parseChordToken(token);
  const asWritten = parseChordToken(written);
  const named = Boolean(asWritten) && isObject(map)
    && Object.keys(map).some((from) => from.toLowerCase() === ORDINAL_NUMERALS[asWritten.degree]);
  if (!chord || !Array.isArray(scale) || !scale.length) return { token, from: null, to: null, named };
  const from = chord.degree % scale.length;
  if (named || from === 0 || !diminishedDegree(from, scale)) return { token, from, to: null, named };
  const to = consonantDegree(from, -1, scale);
  if (to === from || to >= ORDINAL_NUMERALS.length) return { token, from, to: null, named };
  const numeral = ORDINAL_NUMERALS[to];
  return { token: (chord.minor ? numeral : numeral.toUpperCase()) + chord.suffix, from, to, named };
}

/**
 * A written loop taken into another mode: the Main page's scale picker asks
 * this for a loop the genre or preset wrote, so choosing dorian there meets
 * the same steer as adding dorian in Rules (steerNumeral). `seed` is the
 * engine's `{ degree, extension }` slots; only a chord the new mode makes
 * diminished moves, first to the genre's own stand-in for that mode
 * (modeNumerals) and else to the chord a third below; every other slot is
 * returned as it was. `moved` lists `{ from, to }` degrees, one per chord
 * changed. A loop the mode has no degrees for is parked by the engine and is
 * returned whole, and so is a loop of written chords, which no mode recolours.
 */
export function loopInMode(seed, mode, genreJson = null) {
  const scale = SCALES[mode];
  const slots = Array.isArray(seed) ? seed : [];
  const moved = [];
  if (!scale || slots.some((slot) => !isObject(slot) || slot.quality !== undefined || !(slot.degree < scale.length))) return { seed: slots, moved };
  const language = isObject(genreJson) && isObject(genreJson.essence) ? genreJson.essence.chordLanguage : null;
  const map = isObject(language) && isObject(language.modeNumerals) ? language.modeNumerals[mode] : null;
  const out = slots.map((slot) => {
    const from = slot.degree;
    if (from === 0 || !diminishedDegree(from, scale)) return slot;
    const written = ORDINAL_NUMERALS[from];
    const played = modeNumeral(written, map);
    const to = parseChordToken(steerNumeral(played, scale, map, written).token).degree % scale.length;
    if (to === from) return slot;
    moved.push({ from, to });
    return { ...slot, degree: to };
  });
  return { seed: moved.length ? out : slots, moved };
}

/**
 * Every chord a genre can WRITE that the engine would stack as diminished:
 * each mode it lists, each seed of the grammar, each token as
 * every substitution rule that can fire on it may leave it, after the mode's
 * numeral map. `[{ mode, seed, token, chord, playsAs, standIn }]`, empty for
 * a clean genre. `playsAs` is what the compiler plays instead (steerNumeral,
 * v0.0.319), or null when nothing steers it: a stand-in that chose that chord
 * (`standIn` true), or a mode with no consonant chord to go to. The Rules
 * panel says each one in words (diminishedChordWords).
 * tests/genre-half-dim-smoke.mjs holds every shipped genre to empty, which is
 * the gate a new genre cannot ship past: a stock genre answers its own modes,
 * the steer is for the ones a person adds. Not thrown at compile: a person's
 * Rules-panel override (a mode, a loop) is theirs to make, and the page reads
 * a compile that throws as "this genre will not play". Empty too for a genre
 * whose chords are as written: a diminished chord there is one asked for.
 */
export function genreChordFaults(genreJson) {
  const genre = isObject(genreJson) ? genreJson : {};
  const essence = isObject(genre.essence) ? genre.essence : {};
  const language = isObject(essence.chordLanguage) ? essence.chordLanguage : {};
  const rules = (Array.isArray(language.substitutionRules) ? language.substitutionRules : [])
    .filter((rule) => isObject(rule) && typeof rule.from === 'string' && typeof rule.to === 'string');
  /** What one token can come out of substituteToken as. */
  const outcomes = (token) => {
    const out = [];
    for (const rule of rules) {
      if (rule.from.toLowerCase() !== token.toLowerCase()) continue;
      const prob = numberOr(rule.prob, 0);
      if (prob > 0) out.push(rule.to);
      if (prob >= 1) return out;
    }
    return [...out, token];
  };
  const faults = [];
  if (language.chordsAs === 'written') return faults;
  const modes = new Set();
  for (const entry of Array.isArray(essence.modes) ? essence.modes : []) {
    const weight = numberOr(isObject(entry) ? entry.weight : 1, 1);
    if (weight > 0) modes.add(isObject(entry) ? entry.value : entry);
  }
  for (const mode of modes) {
    const scale = SCALES[mode];
    if (!scale) continue;
    const map = isObject(language.modeNumerals) ? language.modeNumerals[mode] : null;
    for (const { value: seed } of seedPool(language.progressionGrammar)) {
      for (const token of String(seed).split(/\s+/).filter(Boolean)) {
        for (const written of outcomes(token)) {
          const played = modeNumeral(written, map);
          const chord = parseChordToken(played);
          if (!chord) continue;
          const degree = chord.degree % scale.length;
          if (degree !== 0 && diminishedDegree(degree, scale)) {
            const steered = steerNumeral(played, scale, map, written);
            faults.push({
              mode, seed, token: written, chord: played,
              playsAs: steered.to === null ? null : steered.token, standIn: steered.named,
            });
          }
        }
      }
    }
  }
  return faults;
}

/**
 * genreChordFaults in words, one line per (mode, numeral), for the Rules
 * panel: "In dorian, vi falls on a diminished chord, so it plays as IV." The
 * page shows these under the modes, so a person who adds a mode is told what
 * it does to the loop and can write a stand-in of their own.
 */
export function diminishedChordWords(genreJson) {
  const numeralOf = (token) => {
    const chord = parseChordToken(token ?? '');
    if (!chord) return null;
    return chord.minor ? ORDINAL_NUMERALS[chord.degree] : ORDINAL_NUMERALS[chord.degree].toUpperCase();
  };
  const seen = new Map();
  for (const fault of genreChordFaults(genreJson)) {
    const written = numeralOf(fault.token);
    if (!written) continue;
    const key = `${fault.mode}|${written.toLowerCase()}`;
    if (seen.has(key)) continue;
    // The stand-in's numeral in the case of the chord it IS in this mode
    // (a major third up from its root is upper case), not the written hint.
    const scale = SCALES[fault.mode];
    const target = parseChordToken(fault.playsAs ?? '');
    let as = null;
    if (target && scale) {
      const d = target.degree % scale.length;
      const step = (i) => scale[i % scale.length] + 12 * Math.floor(i / scale.length);
      as = step(d + 2) - step(d) === 4 ? ORDINAL_NUMERALS[d].toUpperCase() : ORDINAL_NUMERALS[d];
    }
    let words;
    if (as) words = `In ${fault.mode}, ${written} falls on a diminished chord, so it plays as ${as}. A stand-in can choose another.`;
    else if (fault.standIn) words = `In ${fault.mode}, ${written} plays as ${numeralOf(fault.chord)}, a diminished chord, because its stand-in says so.`;
    else words = `In ${fault.mode}, ${written} falls on a diminished chord, and this mode has no other chord to play there.`;
    seen.set(key, words);
  }
  return [...seen.values()];
}

/**
 * A genre's chord language, expanded once: a seed drawn from the pool, its
 * substitutions rolled, and the result parsed into degrees. Pure and
 * deterministic under `rng`; `compileGenre` calls it as draw 7, and hands the
 * parsed symbols on to the engine as `harmony.seed`. Given the drawn `mode`,
 * the genre's modeNumerals for it are applied, and a numeral they do not name
 * that lands on the mode's diminished chord is steered off it (no draw). With
 * `chordsAs: 'written'` neither happens, and each chord has a root and quality.
 */
export function expandProgression(genreJson, rng = Math.random, mode = null) {
  const genre = isObject(genreJson) ? genreJson : {};
  const essence = isObject(genre.essence) ? genre.essence : {};
  const language = isObject(essence.chordLanguage) ? essence.chordLanguage : {};
  const seed = weightedPick(seedPool(language.progressionGrammar), rng) ?? 'I';
  const rules = (Array.isArray(language.substitutionRules) ? language.substitutionRules : [])
    .filter(isObject);
  const numerals = isObject(language.modeNumerals) && typeof mode === 'string'
    ? language.modeNumerals[mode] : null;
  const scale = typeof mode === 'string' ? SCALES[mode] : null;
  const asWritten = language.chordsAs === 'written';
  const drawn = String(seed).split(/\s+/).filter(Boolean)
    .map((token) => substituteToken(token, rules, rng, asWritten));
  const tokens = asWritten ? drawn
    : drawn.map((written) => steerNumeral(modeNumeral(written, numerals), scale, numerals, written).token);
  const chords = tokens.map(asWritten ? parseWrittenChord : parseChordToken).filter(Boolean);
  const colour = chords.length
    ? chords.reduce((sum, chord) => sum + chordColour(chord.suffix), 0) / chords.length
    : chordColour('');
  return {
    seed,
    tokens,
    chords,
    asWritten,
    degrees: chords.map((chord) => chord.degree),
    colour: round3(colour),
  };
}

// -- the groove grammar -----------------------------------------------------

/** What a mask character means. Anything else is a rest, including a space. */
const MASK_HIT = /[xXo]/;
/** A hit tied on to the next step: on a hat, an open one. */
const MASK_LONG = 'o';

/**
 * The velocity band each built-in lane's steps are written in. A kit only reads
 * as a kit when the hats sit under the kick, and the genre's own track level
 * moves the whole kit rather than the balance inside it.
 */
const KIT_VELOCITIES = Object.freeze({
  low: Object.freeze({ vmin: 0.6, vmax: 0.95 }),
  mid: Object.freeze({ vmin: 0.5, vmax: 0.85 }),
  high: Object.freeze({ vmin: 0.35, vmax: 0.7 }),
});

const DEFAULT_KIT_VELOCITY = Object.freeze({ vmin: 0.5, vmax: 0.9 });

/**
 * A 16-step genre mask as a full 20-slot sequencer lane, in the metre it will
 * be played in — the odd-metre ruling in this file's header, in code. Slots the
 * metre does not have, and slots past the end of the mask, are written OFF
 * rather than left at the engine's `on` default.
 */
export function maskToLane(mask, timeSignature = '4/4', band = DEFAULT_KIT_VELOCITY) {
  const text = typeof mask === 'string' ? mask : '';
  const slots = Math.min(sequencerStepsPerBar(timeSignature), SEQUENCER_STEP_COUNT);
  const lane = new Array(SEQUENCER_STEP_COUNT);
  for (let i = 0; i < SEQUENCER_STEP_COUNT; i++) {
    lane[i] = {
      on: i < slots && i < text.length && MASK_HIT.test(text[i]),
      prob: 1,
      vmin: band.vmin,
      vmax: band.vmax,
      ...(text[i] === MASK_LONG && i + 1 < slots ? { tie: true } : {}),
    };
  }
  return lane;
}

/** How many hits a mask states, counted only where the metre can play them. */
function maskHits(mask, timeSignature) {
  const text = typeof mask === 'string' ? mask : '';
  const slots = Math.min(sequencerStepsPerBar(timeSignature), SEQUENCER_STEP_COUNT);
  let hits = 0;
  for (let i = 0; i < slots && i < text.length; i++) if (MASK_HIT.test(text[i])) hits += 1;
  return hits;
}

/**
 * Energy stage 1c — the kit-softness ladder, applied AT COMPILE so the grid
 * shows exactly what plays (the owner's no-secrets rule forbids a hidden
 * note-on multiplier). Below the midpoint the whole kit's velocity band
 * scales down (soft kicks are real kicks — his "a kit can arrive very
 * gently") and the high then mid lanes thin on an even, deterministic stride;
 * the LOW lane never loses a hit, because four-to-the-floor is the genre's
 * identity ("0% would remove the acid articulation IF 4 to the floor is
 * genre-defining" — the floor stays). No rng is consumed, so the compile's
 * draw stream is untouched at any value. At 0.5 and above every factor is
 * exactly 1 and the kit is byte-identical to an unshaped compile.
 */
function kitSoftness(kitComplexity) {
  const c = numberOr(kitComplexity, undefined);
  if (c === undefined || c >= 0.5) return null;
  const x = clamp(c, 0, 0.5);
  return {
    velocity: 0.6 + 0.8 * x, // 0.6 at the bottom, 1 at the midpoint
    keep: { low: 1, mid: 0.55 + 0.9 * x, high: 0.35 + 1.3 * x },
  };
}

/**
 * Energy stage 2a — the TOP of the dial (his brief, verbatim: "possibly 8 or
 * 16 to the floor if you started with 4 to the floor"). From 0.75 the LOW
 * lane doubles — a hit midway between each neighbouring pair — and from 0.92
 * it fills every slot the metre plays. Inserted hits sit a shade under the
 * written ones so the authored accents stay the accents. Deterministic, no
 * rng; the identity window [0.5, 0.75) stays exactly as authored.
 */
function kitFloorDouble(steps, kitComplexity, slots) {
  const c = numberOr(kitComplexity, undefined);
  if (c === undefined || c < 0.75) return;
  const onSlots = [];
  for (let i = 0; i < slots; i++) if (steps[i].on) onSlots.push(i);
  // AUDIT FIX (finding 70): the owner's precondition is real — "possibly 8
  // or 16 to the floor IF YOU STARTED WITH 4 TO THE FLOOR". Only an even
  // pulse doubles; a boom-bap or surdo figure keeps its authored shape at
  // any Energy (lofi-beats' kick was being rewritten into a machine floor).
  if (onSlots.length < 2) return;
  const gaps = onSlots.map((slot, k) =>
    k + 1 < onSlots.length ? onSlots[k + 1] - slot : onSlots[0] + slots - slot);
  if (!gaps.every((gap) => gap === gaps[0])) return;
  const insert = (slot, from) => {
    if (slot < 0 || slot >= slots || steps[slot].on) return;
    steps[slot] = {
      ...steps[slot],
      on: true,
      vmin: round3(clamp(steps[from].vmin * 0.85, 0.05, 1)),
      vmax: round3(clamp(steps[from].vmax * 0.85, 0.05, 1)),
    };
  };
  // 8-to-the-floor: midway between each written pair (wrapping to the bar).
  for (let k = 0; k < onSlots.length; k++) {
    const here = onSlots[k];
    const next = k + 1 < onSlots.length ? onSlots[k + 1] : onSlots[0] + slots;
    const mid = here + Math.round((next - here) / 2);
    if (mid > here && mid < next) insert(mid % slots, here);
  }
  if (c >= 0.92) {
    // 16-to-the-floor: every slot the metre plays.
    for (let i = 0; i < slots; i++) insert(i, onSlots[0]);
  }
}

/** Keep hit k of a lane on an even stride at rate r — the first hit always survives. */
const keepHit = (k, r) => k === 0 || Math.floor((k + 1) * r) > Math.floor(k * r);

/**
 * Energy stage 2b — the genre kit's FILL, as its own weighted sequencer. The
 * Markov tab machinery already knows how to visit a variant at loop end, so
 * from 0.75 the compiled kit gains one more sequencer: the first groove with
 * its last beat cleared for a crescendo run on the mid lane. The weights say
 * how often it is visited — rising with the dial — and the fill always hands
 * straight back. Honest by construction: it is a TAB in the grid the user
 * can open, edit or silence, not an improvisation over their data — and its
 * odds read back as a Fill rule (kitBankRules below: 20 % each bar at 0.75),
 * which the grid's tab strip shows and lets a person take over.
 */
function kitFillVariant(main, kitComplexity, slots) {
  const c = numberOr(kitComplexity, undefined);
  if (c === undefined || c < 0.75 || !main) return null;
  const fill = {
    mode: 'manual',
    weights: [],
    steps: Object.fromEntries(Object.entries(main.steps).map(([lane, steps]) => [
      lane,
      steps.map((step) => ({ ...step })),
    ])),
  };
  const lastBeat = Math.max(0, slots - 4);
  for (const lane of ['mid', 'high']) {
    const steps = fill.steps[lane];
    if (!steps) continue;
    for (let i = lastBeat; i < slots; i++) steps[i] = { ...steps[i], on: false };
  }
  const run = fill.steps.mid || fill.steps.high;
  if (run) {
    for (let k = 0; k < Math.min(4, slots - lastBeat); k++) {
      const i = lastBeat + k;
      run[i] = { ...run[i], on: true, vmin: round3(0.35 + k * 0.12), vmax: round3(0.5 + k * 0.12) };
    }
  }
  return fill;
}

/** The genre's fallback kit as manual sequencers — one per groove, evenly weighted. */
function compileKit(grooves, timeSignature, kitComplexity) {
  const list = (Array.isArray(grooves) ? grooves : []).filter(isObject);
  if (!list.length) return null;
  const softness = kitSoftness(kitComplexity);
  const slots = Math.min(sequencerStepsPerBar(timeSignature), SEQUENCER_STEP_COUNT);
  const compiled = list.map((groove) => ({
    mode: 'manual',
    weights: list.map(() => 1),
    steps: Object.fromEntries(PERCUSSION_LANES.map((lane) => {
      const steps = maskToLane(groove[lane], timeSignature, KIT_VELOCITIES[lane] ?? DEFAULT_KIT_VELOCITY);
      if (lane === 'low') {
        kitFloorDouble(steps, kitComplexity, slots);
      }
      if (!softness) return [lane, steps];
      const rate = softness.keep[lane] ?? 1;
      let hit = 0;
      for (const step of steps) {
        if (!step.on) continue;
        if (!keepHit(hit, rate)) step.on = false;
        hit += 1;
        step.vmin = round3(clamp(step.vmin * softness.velocity, 0.05, 1));
        step.vmax = round3(clamp(step.vmax * softness.velocity, 0.05, 1));
      }
      return [lane, steps];
    })),
  }));
  const fill = kitFillVariant(compiled[0], kitComplexity, slots);
  if (fill) {
    const c = clamp(numberOr(kitComplexity, 0.75), 0.75, 1);
    // AUDIT FIX: the weight is NORMALISED by the number of grooves. A Markov
    // row holds one weight of 1 per main groove, so a flat 0.25 meant "one bar
    // in five" only for a single-groove genre — the three-groove genres visited
    // the fill at a third of the documented rate (7.7% at 0.75 instead of 20%).
    // The rate below is the VISIT PROBABILITY, and the weight is solved for it.
    const rate = 0.2 + (c - 0.75) * 1.2; // 20% at 0.75 → 50% at full
    const mains = compiled.length;
    const fillWeight = round3((rate * mains) / (1 - rate));
    for (const sequencer of compiled) sequencer.weights = [...compiled.map(() => 1), fillWeight];
    fill.weights = [...compiled.map(() => 1), 0]; // the fill always hands back
    compiled.push(fill);
  }
  return compiled;
}

/** Is this a number above 0, or a `{ min, max }` that reaches above it? */
const arpAmount = (value) => numberOr(isObject(value) ? value.max : value, 0) > 0;

/** An arp figure a genre writes: `{ rate, pattern, octaves, steps }`, `steps` a mask of 1 to 16; null for none. */
export function cleanArpFigure(value) {
  if (!isObject(value) || typeof value.steps !== 'string') return null;
  const steps = [...value.steps.slice(0, 16)].map((c) => (/x/i.test(c) ? 'x' : '-')).join('');
  if (!steps.includes('x')) return null;
  return {
    rate: value.rate in ARP_RATES ? value.rate : '1/8',
    pattern: ARP_PATTERNS.includes(value.pattern) ? value.pattern : 'up',
    octaves: Math.round(clamp(numberOr(value.octaves, 1), 1, 3)),
    steps,
  };
}

/** What a track's spreads may do together instead of jumping: climb, fall, or go there and back. */
export const SPREAD_SWEEPS = Object.freeze(['rise', 'fall', 'swell', 'cycle']);

/** The kit's tab rules (ambient-engine.js sanitiseTabRule), carried per track. */
const KIT_RULE_KEYS = Object.freeze(['variantRule', 'fillRule']);

/**
 * The kit's tab BANK — a list of sequencers whose weights are the rows of a
 * Markov chain — read back as the two rules the engine now also takes: a
 * variant rule (which tab plays) and a fill rule (the one-bar visit that
 * always hands back). This is how a page offers "the rule this kit already
 * follows" the first time someone opens it, the way deriveVoiceRule reads a
 * voice blend: what compileKit and kitFillVariant write as weights becomes
 * Chance / Pool.
 *
 * A FILL is a tab after the first that never repeats itself (its own weight
 * in its own row is 0) and that some other tab hands over to. Its chance is
 * the visit probability the compiler solved its weight for — the mean, over
 * the main tabs' rows, of the fill's share of the row — so a compiled kit at
 * 0.75 reads "fill 20% each bar", the number kitFillVariant's comment
 * documents. The VARIANT rule draws every bar from the main tabs, each
 * weighted by the mean weight the main rows give it; In order (`chain`)
 * becomes order 'turn'. For the compiler's own kits, whose main rows are all
 * alike, the derived pair visits the tabs at exactly the rates the weights
 * did — the stream of draws is new, the odds are not.
 *
 * Pure: returns `{ variantRule, fillRule }`, each null where the bank has no
 * such thing (one tab: nothing to switch; no fill-shaped tab: no fill).
 */
export function kitBankRules(sequencers, advance) {
  const list = (Array.isArray(sequencers) ? sequencers : []).filter(isObject);
  if (list.length < 2) return { variantRule: null, fillRule: null };
  const weightOf = (row, i) => {
    const w = Array.isArray(list[row].weights) ? Number(list[row].weights[i]) : 1;
    return Number.isFinite(w) && w > 0 ? w : 0;
  };
  const chained = advance === 'chain';
  const fills = chained ? [] : list.map((unused, f) => f).filter((f) => f > 0
    && weightOf(f, f) === 0
    && list.some((unused, i) => i !== f && weightOf(i, f) > 0));
  const mains = list.map((unused, i) => i).filter((i) => !fills.includes(i));
  const rowTotal = (row) => list.reduce((sum, unused, i) => sum + weightOf(row, i), 0);
  const visit = (f) => {
    const shares = mains.map((row) => (rowTotal(row) > 0 ? weightOf(row, f) / rowTotal(row) : 0));
    return shares.reduce((sum, share) => sum + share, 0) / (shares.length || 1);
  };
  const rates = fills.map((f) => visit(f));
  const fillChance = round3(clamp(rates.reduce((sum, rate) => sum + rate, 0), 0, 1));
  const fillRule = fills.length && fillChance > 0
    ? { chance: fillChance, when: 'bar', order: 'weight', pool: fills.map((tab, k) => ({ tab, weight: round3(Math.max(0.01, rates[k])) })) }
    : null;
  const mainWeight = (i) => mains.reduce((sum, row) => sum + weightOf(row, i), 0) / mains.length;
  const pool = mains
    .map((tab) => ({ tab, weight: chained ? 1 : round3(mainWeight(tab)) }))
    .filter((entry) => entry.weight > 0);
  const variantRule = { chance: 1, when: 'bar', order: chained ? 'turn' : 'weight', pool };
  return { variantRule, fillRule };
}

/** The articulations that live BELOW buildBassGroove's density band boundary. */
const SPARSE_ARTICULATIONS = Object.freeze(['holdOne', 'longShort']);

/**
 * How the groove grammar moves the bass's density off the genre's own bias.
 * Both factors are levers the engine really has: `buildBassGroove` picks its
 * articulation menu by density band, and only reaches for a second syncopation
 * cell above density 0.6.
 */
function bassDensityDrive(groove) {
  const articulation = (Array.isArray(groove.articulation) ? groove.articulation : [])
    .filter((name) => typeof name === 'string');
  const sparse = articulation.length
    && articulation.every((name) => SPARSE_ARTICULATIONS.includes(name));
  const cells = (Array.isArray(groove.syncopationCells) ? groove.syncopationCells : [])
    .filter((cell) => typeof cell === 'string' && cell.trim()).length;
  return (sparse ? 0.8 : 1.1) * (1 + Math.min(cells, 3) * 0.1);
}

/**
 * How the anchor patterns move the AUTO kit's density, on the grammar path
 * only: the genre's mean anchor hit-rate against four-on-the-floor, bounded
 * either side so a sixteenth-grid anchor (minimalism's pulse) cannot compile
 * into a machine-gun and a one-hit drone anchor cannot silence the kit.
 */
function percussionDensityDrive(groove, timeSignature) {
  const anchors = (Array.isArray(groove.anchorPatterns) ? groove.anchorPatterns : [])
    .filter((mask) => typeof mask === 'string' && mask.trim());
  if (!anchors.length) return 1;
  const mean = anchors.reduce((sum, mask) => sum + maskHits(mask, timeSignature), 0) / anchors.length;
  return clamp(mean / 4, 0.5, 1.5);
}

/**
 * The genre's pocket as the engine's own lay-back dial. `BASS_POCKET` seconds
 * is what a Timing half-width of 1 buys, so a genre asking for the full 22 ms gets 1 and a
 * genre asking for none gets a machine-tight line — which is what a [0, 0] ms
 * pocket means (Ambient, today the only genre that declares one).
 */
function pocketToTiming(pocketMs) {
  if (!Array.isArray(pocketMs) || pocketMs.length < 2) return null;
  const lo = numberOr(pocketMs[0], undefined);
  const hi = numberOr(pocketMs[1], undefined);
  if (lo === undefined || hi === undefined) return null;
  return round3(clamp((lo + hi) / 2 / 1000 / BASS_POCKET, 0, 1));
}

// -- the compiler ------------------------------------------------------------

/** The tracks that read a density; the pad has no event rate to scale. */
const DENSITY_TRACKS = Object.freeze(['bass', 'melody', 'texture', 'arp', 'percussion']);

/**
 * One genre, compiled into a full params object — sanitiser-clean, so it can go
 * straight into `createEngine()` / `setParams()`, be stored, or be shared.
 *
 * `rng` is the seed the draws come from (deterministic: the same rng replays
 * the same genre); `kitComplexity` re-shapes the kit along its ladder.
 */
/**
 * v0.0.178 (unit 10 of docs/synthesis-programme.md): the essence fields a
 * person may re-rule from the Rules panel, each with the engine's own list of
 * legal values where one exists — the panel offers exactly these and the
 * compiler's draws refuse anything else. `bpm` and `swing` are ranges; the
 * three lists are weighted `{ value, weight }` entries.
 */
export const ESSENCE_CHOICES = Object.freeze({
  timeSignatures: Object.freeze(Object.keys(TIME_SIGNATURES)),
  modes: Object.freeze(Object.keys(SCALES)),
  harmonicRhythm: Object.freeze(HARMONY_RHYTHMS.map((r) => String(r))),
  // unit 11 (v0.0.179): the structure draw, and the track states a genre may set.
  energyArc: Object.freeze(STRUCTURES.filter((s) => s !== 'custom')),
  trackStates: Object.freeze([...TRACK_STATES]),
  // How the chord grammar is read: from the drawn mode, or as the symbols say.
  chordsAs: Object.freeze(['scale', 'written']),
});

/** A number or a `{ min, max }` span, cleaned inside `[lo, hi]`; undefined when neither. */
function cleanScalarOrSpan(v, lo, hi) {
  if (isObject(v)) {
    const a = numberOr(v.min, undefined);
    const b = numberOr(v.max, undefined);
    if (a === undefined || b === undefined) return undefined;
    const min = clamp(Math.min(a, b), lo, hi);
    const max = clamp(Math.max(a, b), lo, hi);
    return min === max ? min : { min, max };
  }
  const n = numberOr(v, undefined);
  return n === undefined ? undefined : clamp(n, lo, hi);
}

/** A weighted list cleaned to `{ value, weight }` rows the draw can use. */
function cleanWeighted(list, allowed) {
  if (!Array.isArray(list)) return null;
  const out = [];
  for (const entry of list) {
    const value = isObject(entry) ? entry.value : entry;
    const key = String(value);
    if (!allowed.includes(key)) continue;
    const weight = numberOr(isObject(entry) ? entry.weight : 1, 1);
    if (!(weight >= 0)) continue;
    // The engine's enum spells harmonic rhythms as numbers past 'auto' and
    // 'section'; a row typed as text stores what the engine compares against.
    const stored = /^\d+$/.test(key) ? Number(key) : key;
    out.push({ value: stored, weight });
  }
  return out;
}

/** A `[lo, hi]` range cleaned, ends ordered, or null when not a range. */
function cleanRange(range) {
  if (!Array.isArray(range) || range.length < 2) return null;
  const lo = numberOr(range[0], undefined);
  const hi = numberOr(range[1], undefined);
  if (lo === undefined || hi === undefined) return null;
  return [Math.min(lo, hi), Math.max(lo, hi)];
}

/**
 * The genre, DEEP-COPIED, with a person's rule overrides laid on. Moved here
 * from the page in v0.0.178 so it can be held in Node: the page stores the
 * overrides sparsely (`settings.genreRules`) and this is the one place they
 * become a genre the compiler draws from.
 *
 * Every override is laid on by Array.isArray, never by truthiness: an EMPTY
 * list is a real ruling ("this section stops ruling", the owner's 130) and
 * must not fall back to the genre's own. The chord keys (v0.0.161) keep
 * their exact semantics; the essence keys (unit 10) are `bpm` and `swing` as
 * `[lo, hi]`, and `timeSignatures`, `modes`, `harmonicRhythm` as weighted
 * lists, each cleaned against the engine's own enum. An override the shape
 * does not fit is ignored, so a stored link from a build that spelt one
 * differently degrades to the genre's own rule rather than to a refusal.
 */
export function applyGenreOverrides(genreJson, overrides = {}) {
  const edited = JSON.parse(JSON.stringify(isObject(genreJson) ? genreJson : {}));
  const over = isObject(overrides) ? overrides : {};
  edited.essence = isObject(edited.essence) ? edited.essence : {};
  const essence = edited.essence;
  if (Array.isArray(over.progressionGrammar)) {
    essence.chordLanguage = isObject(essence.chordLanguage) ? essence.chordLanguage : {};
    essence.chordLanguage.progressionGrammar = over.progressionGrammar;
  }
  if (ESSENCE_CHOICES.chordsAs.includes(over.chordsAs)) {
    essence.chordLanguage = isObject(essence.chordLanguage) ? essence.chordLanguage : {};
    essence.chordLanguage.chordsAs = over.chordsAs;
  }
  // A song form, or null for the chord loops again.
  if (over.changes === null || cleanChanges(over.changes)) {
    essence.chordLanguage = isObject(essence.chordLanguage) ? essence.chordLanguage : {};
    if (over.changes === null) delete essence.chordLanguage.changes;
    else essence.chordLanguage.changes = cleanChanges(over.changes);
  }
  // How a piece ends, or null for the plain close again.
  if (over.ending === null || cleanEnding(over.ending)) {
    essence.chordLanguage = isObject(essence.chordLanguage) ? essence.chordLanguage : {};
    if (over.ending === null) delete essence.chordLanguage.ending;
    else essence.chordLanguage.ending = cleanEnding(over.ending);
  }
  if (over.loosens === null) delete essence.loosens;
  else if (cleanLoosens(over.loosens)) essence.loosens = cleanLoosens(over.loosens);
  if (over.turns === null) delete essence.turns;
  else if (cleanTurns(over.turns)) essence.turns = cleanTurns(over.turns);
  if (over.intro === null || cleanIntro(over.intro)) {
    essence.chordLanguage = isObject(essence.chordLanguage) ? essence.chordLanguage : {};
    if (over.intro === null) delete essence.chordLanguage.intro;
    else essence.chordLanguage.intro = cleanIntro(over.intro);
  }
  if (Array.isArray(over.substitutionRules)) {
    essence.chordLanguage = isObject(essence.chordLanguage) ? essence.chordLanguage : {};
    essence.chordLanguage.substitutionRules = over.substitutionRules;
  }
  if (Array.isArray(over.grooves)) {
    edited.fallbackLists = isObject(edited.fallbackLists) ? edited.fallbackLists : {};
    edited.fallbackLists.grooves = over.grooves.map((groove) => {
      const clean = {};
      for (const lane of ['low', 'mid', 'high']) {
        if (isObject(groove) && groove[lane] !== undefined) clean[lane] = groove[lane];
      }
      return clean;
    });
  }
  if (Array.isArray(over.anchorPatterns) || Array.isArray(over.syncopationCells)) {
    essence.grooveGrammar = isObject(essence.grooveGrammar) ? essence.grooveGrammar : {};
    if (Array.isArray(over.anchorPatterns)) essence.grooveGrammar.anchorPatterns = over.anchorPatterns;
    if (Array.isArray(over.syncopationCells)) essence.grooveGrammar.syncopationCells = over.syncopationCells;
  }
  // Rebuild gaps (v0.0.317): the melody's opening cells, a list like the
  // kit's patterns (an empty list is a ruling: no list, so no draw 8), and
  // the arp's processes, `{ arpPhase, arpAdditive }` (empty: no process).
  if (Array.isArray(over.motifs)) {
    edited.fallbackLists = isObject(edited.fallbackLists) ? edited.fallbackLists : {};
    edited.fallbackLists.motifs = over.motifs.filter(isObject).map((cell) => JSON.parse(JSON.stringify(cell)));
  }
  if (isObject(over.process)) {
    const process = {};
    if (arpAmount(over.process.arpPhase)) process.arpPhase = over.process.arpPhase;
    if (arpAmount(over.process.arpGate)) process.arpGate = over.process.arpGate;
    const add = over.process.arpAdditive;
    if (isObject(add) && numberOr(add.every, 0) >= 1) {
      process.arpAdditive = { every: Math.round(numberOr(add.every, 0)), mode: add.mode === 'grow-shrink' ? 'grow-shrink' : 'grow' };
    }
    const figure = cleanArpFigure(over.process.arpFigure);
    if (figure) process.arpFigure = figure;
    if (Object.keys(process).length) essence.process = process;
    else delete essence.process;
  }
  // -- unit 10: the essence --
  const bpm = cleanRange(over.bpm);
  if (bpm) essence.bpm = bpm;
  const swing = cleanRange(over.swing);
  if (swing) essence.swing = swing;
  const metres = cleanWeighted(over.timeSignatures, ESSENCE_CHOICES.timeSignatures);
  if (metres) essence.timeSignatures = metres;
  const modes = cleanWeighted(over.modes, ESSENCE_CHOICES.modes);
  if (modes) essence.modes = modes;
  const rhythm = cleanWeighted(over.harmonicRhythm, ESSENCE_CHOICES.harmonicRhythm);
  if (rhythm) {
    essence.chordLanguage = isObject(essence.chordLanguage) ? essence.chordLanguage : {};
    essence.chordLanguage.harmonicRhythm = rhythm;
  }
  // -- unit 11 (v0.0.179): essence II --
  const arc = cleanWeighted(over.energyArc, ESSENCE_CHOICES.energyArc);
  if (arc) essence.energyArc = arc;
  const bias = numberOr(over.extensionBias, undefined);
  if (bias !== undefined) {
    essence.chordLanguage = isObject(essence.chordLanguage) ? essence.chordLanguage : {};
    essence.chordLanguage.extensionBias = clamp(bias, 0, 1);
  }
  const dissonance = cleanRange(over.dissonanceRange);
  if (dissonance) essence.dissonanceRange = [clamp(dissonance[0], 0, 1), clamp(dissonance[1], 0, 1)];
  const density = numberOr(over.densityBias, undefined);
  if (density !== undefined) essence.densityBias = clamp(density, 0, 2);
  const tail = numberOr(over.reverbTail, undefined);
  if (tail !== undefined) {
    essence.instrumentation = isObject(essence.instrumentation) ? essence.instrumentation : {};
    // The sanitiser bounds the tail (6 s today); the compiler only keeps it finite and non-negative.
    essence.instrumentation.reverbTail = Math.max(0, tail);
  }
  // Per-track instrumentation: a sparse map, each entry replacing that
  // track's whole spec — state, voice, level, randomness — so a person's row
  // is the rule and nothing of the file's row leaks under it.
  if (isObject(over.perTrack)) {
    essence.instrumentation = isObject(essence.instrumentation) ? essence.instrumentation : {};
    const per = isObject(essence.instrumentation.perTrack) ? essence.instrumentation.perTrack : {};
    for (const [name, spec] of Object.entries(over.perTrack)) {
      if (!TRACK_ORDER.includes(name) || !isObject(spec)) continue;
      const clean = {};
      if (ESSENCE_CHOICES.trackStates.includes(spec.state)) clean.state = spec.state;
      if (typeof spec.voice === 'string' && spec.voice.trim()) clean.voice = spec.voice.trim();
      const level = cleanScalarOrSpan(spec.level, 0, 1);
      if (level !== undefined) clean.level = level;
      const randomness = cleanScalarOrSpan(spec.randomness, 0, 1);
      if (randomness !== undefined) clean.randomness = randomness;
      // v0.0.222: the track's share of the density bias, a plain number 0..2.
      const densityScale = numberOr(spec.densityScale, undefined);
      if (densityScale !== undefined) clean.densityScale = clamp(densityScale, 0, 2);
      // v0.0.195: the voice rule rides through as the engine sanitises it.
      if (spec.voiceRule === null || isObject(spec.voiceRule)) clean.voiceRule = spec.voiceRule;
      // v0.0.203: the bass groove rule, the same pass-through (the engine
      // sanitises it and keeps it on the bass only).
      if (name === 'bass' && (spec.grooveRule === null || isObject(spec.grooveRule))) clean.grooveRule = spec.grooveRule;
      // The walking bass: how often a chord is walked, slid into, skipped through.
      for (const key of name === 'bass' ? WALKING_FIELDS : []) {
        const amount = numberOr(spec[key], undefined);
        if (amount !== undefined) clean[key] = clamp(amount, 0, 1);
      }
      if (name === 'pad' && cleanStabs(spec.stabs)) clean.stabs = cleanStabs(spec.stabs);
      if (name === 'pad' && numberOr(spec.strum, undefined) !== undefined) clean.strum = clamp(numberOr(spec.strum, 0), 0, PAD_FEEL.strum);
      // The melody's motif rule and cell: the same sparse pass-through.
      if (name === 'melody') {
        for (const [key, top] of Object.entries(MELODY_FEEL)) {
          const amount = numberOr(spec[key], undefined);
          if (amount !== undefined) clean[key] = clamp(amount, 0, top);
        }
        if (cleanPhraseForm(spec.phraseForm)) clean.phraseForm = cleanPhraseForm(spec.phraseForm);
        if (scaleCentsOf(spec)) clean.scaleCents = scaleCentsOf(spec);
        if (spec.motifRule === null || isObject(spec.motifRule)) clean.motifRule = spec.motifRule;
        if (spec.motif === null || isObject(spec.motif)) clean.motif = spec.motif;
      }
      // v0.0.198: the auto ladder — the same sparse pass-through, a plain
      // number 0..1 rather than an object.
      const autoThreshold = numberOr(spec.autoThreshold, undefined);
      if (autoThreshold !== undefined) clean.autoThreshold = clamp(autoThreshold, 0, 1);
      // Its share of the bars, where it takes turns with the others.
      const plays = numberOr(spec.plays, undefined);
      if (plays !== undefined) clean.plays = clamp(plays, 0, 1);
      // 27.0 beta 5: the bars before the track may enter, over its staged turn.
      const entersAt = numberOr(spec.entersAt, undefined);
      if (entersAt !== undefined) clean.entersAt = Math.round(clamp(entersAt, ...ENTERS_AT_RANGE));
      // How many pieces in a hundred the track sits out.
      const sitsOut = numberOr(spec.sitsOut, undefined);
      if (sitsOut !== undefined) clean.sitsOut = clamp(sitsOut, 0, 1);
      // The bars its spread dials hold a value before jumping to another.
      const spreadSteps = Math.round(clamp(numberOr(spec.spreadSteps, 0), 0, 32));
      if (spreadSteps) clean.spreadSteps = spreadSteps;
      // What they do in those bars, where it is not a jump at the end of them.
      if (spreadSteps && SPREAD_SWEEPS.includes(spec.spreadShape)) clean.spreadShape = spec.spreadShape;
      // The kit's tab rules ride through like the voice rule; the engine's
      // sanitiser holds their pools to the tabs the compiled kit has.
      for (const key of KIT_RULE_KEYS) {
        if (spec[key] === null || isObject(spec[key])) clean[key] = spec[key];
      }
      per[name] = clean;
    }
    essence.instrumentation.perTrack = per;
  }
  return edited;
}

export function compileGenre(genreJson, { rng = Math.random, kitComplexity } = {}) {
  const genre = isObject(genreJson) ? genreJson : {};
  const essence = isObject(genre.essence) ? genre.essence : {};
  const language = isObject(essence.chordLanguage) ? essence.chordLanguage : {};
  const groove = isObject(essence.grooveGrammar) ? essence.grooveGrammar : {};
  const instrumentation = isObject(essence.instrumentation) ? essence.instrumentation : {};
  const perTrack = isObject(instrumentation.perTrack) ? instrumentation.perTrack : {};
  const fallbacks = isObject(genre.fallbackLists) ? genre.fallbackLists : {};

  // The draws, in the order the header fixes.
  const timeSignature = weightedPick(essence.timeSignatures, rng, Object.keys(TIME_SIGNATURES));
  const mode = weightedPick(essence.modes, rng, Object.keys(SCALES));
  const bpm = betweenRange(essence.bpm, rng);
  const swing = betweenRange(essence.swing, rng);
  const rhythm = weightedPick(language.harmonicRhythm, rng, HARMONY_RHYTHMS);
  const structure = weightedPick(essence.energyArc, rng, STRUCTURES);
  const progression = expandProgression(genre, rng, mode);
  // Draw 8 (v0.0.222): the melody's opening cell, from the genre's own list.
  // No list, no draw — the stream every other genre compiles from is untouched.
  const motifList = Array.isArray(fallbacks.motifs) ? fallbacks.motifs.filter(isObject) : [];
  const drawnMotif = motifList.length
    ? motifList[Math.min(motifList.length - 1, Math.floor(rng() * motifList.length))]
    : undefined;

  const metre = timeSignature ?? '4/4';
  const partial = {};
  if (typeof genre.slug === 'string') partial.genre = genre.slug;
  if (timeSignature) partial.timeSignature = timeSignature;
  if (mode) partial.mode = mode;
  if (bpm !== undefined) partial.bpm = round3(bpm);
  if (swing !== undefined) partial.swing = round3(swing);
  if (structure) partial.structure = structure;
  // The expanded loop itself, in the engine's own hook-seed grammar: the
  // symbols that parsed, in the order the grammar wrote them — each folded
  // into the mode the draw chose (foldChordToken), so a grammar written in
  // seven degrees still reaches the engine when draw 2 lands on five or six.
  const scaleLength = (SCALES[mode] ?? SCALES.ionian).length;
  partial.harmony = {
    rhythm: rhythm ?? 'auto',
    // Any mode can play a written chord, so none is folded.
    seed: progression.chords.map((chord) => (progression.asWritten
      ? writtenSlot(chord) : foldChordToken(chord, scaleLength))),
  };
  // The song form, and the chords the piece opens with: its own stream, seeded
  // by one draw, after every other draw this function makes of the chords.
  const changes = progression.asWritten ? cleanChanges(language.changes) : null;
  if (changes) {
    partial.harmony.seed = makeChanges(changes, seededStream(Math.floor(rng() * 4294967296))).map(writtenSlot);
    partial.harmony.changes = changes;
  }
  if (cleanIntro(language.intro)) partial.harmony.intro = cleanIntro(language.intro);
  if (cleanEnding(language.ending)) partial.harmony.ending = cleanEnding(language.ending);
  // How the piece loosens up as it goes on. No draw.
  if (cleanLoosens(essence.loosens)) partial.loosens = cleanLoosens(essence.loosens);
  // How long the tracks that take turns play or rest. No draw.
  if (cleanTurns(essence.turns)) partial.turns = cleanTurns(essence.turns);
  // v0.0.316: a genre may say how its loop MOVES. Without a rule the hook's
  // own mutation can walk any slot onto any degree, which is how Lofi Beats'
  // I-vi-ii-V turned up a Bm7b5 one bar in a few hundred: lofi's loop is the
  // loop, and only its voicing breathes. Chance null keeps the Change dial
  // (Repetition) in charge of how often it moves. No draw, so every genre
  // without the field compiles to the same bytes.
  if (isObject(language.hookRule)) {
    partial.harmony.hookRule = JSON.parse(JSON.stringify(language.hookRule));
  }

  // The hook's loop length, inverted out of buildHook's own law, and the colour
  // the expanded grammar is asking the chord stack for. A song form's are read
  // off the form as written, not off one set of chords made from it.
  const written = changes ? [...changes.order].flatMap((id) => changes.parts[id])
    .map(({ chord }) => parseWrittenChord(chord)) : progression.chords;
  const colour = changes
    ? round3(written.reduce((sum, chord) => sum + chordColour(chord.suffix), 0) / written.length) : progression.colour;
  const length = clamp(written.length || HOOK_MIN_CHORDS, HOOK_MIN_CHORDS, HOOK_MAX_CHORDS);
  partial.repetition = round3(clamp(
    1 - (length - HOOK_MIN_CHORDS) / (HOOK_MAX_CHORDS - HOOK_MIN_CHORDS), 0, 1,
  ));
  partial.complexity = round3(clamp(
    (numberOr(language.extensionBias, 0.5) + colour) / 2, 0, 1,
  ));

  const reverbTail = numberOr(instrumentation.reverbTail, undefined);
  if (reverbTail !== undefined) partial.reverbTail = reverbTail;
  // v0.0.203: a PROCESS is a genre's instruction to transform its own material
  // over time, in one direction, on purpose. `process.arpPhase` is the arp's
  // phase copy, in percent slower (ambient-engine.js § arp.phase). No draw, so
  // the rng stream every other genre compiles from is untouched; absent, the
  // compiled arp is exactly what it was before the field existed.
  const process = isObject(essence.process) ? essence.process : {};
  if (arpAmount(process.arpPhase)) partial.arp = { phase: process.arpPhase };
  // How long each arp note lasts, as a share of its step.
  if (arpAmount(process.arpGate)) partial.arp = { ...(partial.arp ?? {}), gate: process.arpGate };
  // v0.0.228: `process.arpAdditive` is Glass's additive process, `{ every,
  // mode }` (ambient-engine.js § arp.additive) — passed through for the engine
  // to sanitise. No draw either; no stock genre sets it yet (see
  // docs/engine-v2-contract.md for why Minimalism keeps phase alone).
  if (isObject(process.arpAdditive) && numberOr(process.arpAdditive.every, 0) >= 1) {
    partial.arp = { ...(partial.arp ?? {}), additive: { ...process.arpAdditive } };
  }
  // `process.arpFigure`: the arp plays this one pattern throughout, in place of
  // Auto's own. No draw.
  const figure = cleanArpFigure(process.arpFigure);
  if (figure) {
    const { steps, ...how } = figure;
    partial.arp = { ...(partial.arp ?? {}), mode: 'manual', ...how, steps: Array.from({ length: 16 }, (_, i) => steps[i % steps.length] === 'x') };
  }
  // AUDIT FIX: a DEEP COPY, so nothing downstream can write through to the
  // imported genre module's own patches (the retired defiance overlay once
  // did, which broke this module's documented purity).
  if (isObject(instrumentation.patches)) {
    partial.patches = JSON.parse(JSON.stringify(instrumentation.patches));
  }

  // Dissonance ships as the genre's RANGE, so the tuned tracks drift inside the
  // band the director set rather than sitting on one value of it forever.
  const range = Array.isArray(essence.dissonanceRange) ? essence.dissonanceRange : null;
  const lo = range ? numberOr(range[0], undefined) : undefined;
  const hi = range ? numberOr(range[1], undefined) : undefined;
  const dissonance = lo === undefined || hi === undefined ? undefined
    : lo === hi ? lo : { min: Math.min(lo, hi), max: Math.max(lo, hi) };

  const kit = compileKit(fallbacks.grooves, metre, kitComplexity);
  const bias = clamp(numberOr(essence.densityBias, 1), 0, 2);
  const bassDrive = bassDensityDrive(groove);
  const percussionDrive = kit ? 1 : percussionDensityDrive(groove, metre);
  const timing = pocketToTiming(groove.pocketMs);

  const tracks = {};
  for (const name of TRACK_ORDER) {
    const spec = isObject(perTrack[name]) ? perTrack[name] : null;
    const track = {};
    if (spec) {
      if (TRACK_STATES.includes(spec.state)) track.state = spec.state;
      if (typeof spec.voice === 'string' && spec.voice.trim()) track.voice = spec.voice.trim();
      // level and randomness take number OR { min, max } — the sanitiser reads
      // both, and clamping them here would only hide a bad file.
      if (spec.level !== undefined) track.level = spec.level;
      if (spec.randomness !== undefined) track.randomness = spec.randomness;
      if (spec.voiceRule !== undefined) track.voiceRule = spec.voiceRule;
      if (name === 'bass' && spec.grooveRule !== undefined) track.grooveRule = spec.grooveRule;
      if (name === 'bass') {
        for (const key of WALKING_FIELDS) if (spec[key] !== undefined) track[key] = spec[key];
      }
      if (name === 'pad' && spec.stabs !== undefined) track.stabs = spec.stabs;
      if (name === 'pad' && spec.strum !== undefined) track.strum = spec.strum;
      if (name === 'melody') {
        for (const key of Object.keys(MELODY_FEEL)) if (spec[key] !== undefined) track[key] = spec[key];
        if (spec.scaleCents !== undefined) track.scaleCents = spec.scaleCents;
        if (spec.phraseForm !== undefined) track.phraseForm = spec.phraseForm;
      }
      if (name === 'melody' && spec.motifRule !== undefined) track.motifRule = spec.motifRule;
      if (name === 'melody' && spec.motif !== undefined) track.motif = spec.motif;
      if (spec.autoThreshold !== undefined) track.autoThreshold = spec.autoThreshold;
      if (spec.plays !== undefined) track.plays = spec.plays;
      if (spec.entersAt !== undefined) track.entersAt = spec.entersAt;
      if (spec.spreadSteps) Object.assign(track, { driftShape: SPREAD_SWEEPS.includes(spec.spreadShape) ? spec.spreadShape : 'step', driftBars: spec.spreadSteps });
      if (name === 'percussion') {
        for (const key of KIT_RULE_KEYS) if (spec[key] !== undefined) track[key] = spec[key];
      }
    }
    if (dissonance !== undefined && TUNED_TRACKS.includes(name)) track.dissonance = dissonance;
    if (name === 'melody' && drawnMotif && track.motif === undefined) {
      track.motif = JSON.parse(JSON.stringify(drawnMotif));
    }
    if (DENSITY_TRACKS.includes(name)) {
      const drive = name === 'bass' ? bassDrive : name === 'percussion' ? percussionDrive : 1;
      // v0.0.222: a track's own share of the genre's density. Groove tracks
      // (bass, percussion) keep the grammar's drive and ignore it.
      const share = name === 'bass' || name === 'percussion' || !spec
        ? 1 : clamp(numberOr(spec.densityScale, 1), 0, 2);
      track.density = round3(clamp(bias * drive * share, 0, 2));
    }
    // v0.0.275: the pocket is the bass Timing dial's spread — the exact
    // amount vary.timing carried, as a half-width (spread-dials.js).
    if (name === 'bass' && timing !== null) track.timing = timing === 0 ? 0 : { min: -timing, max: timing };
    if (name === 'percussion' && kit) track.sequencers = kit;
    if (Object.keys(track).length) tracks[name] = track;
  }
  // A track that sits some pieces out, each on its own draw. Last of all, and
  // only where a genre asks, so no other draw moves.
  const chanceOut = (name) => (isObject(perTrack[name]) ? clamp(numberOr(perTrack[name].sitsOut, 0), 0, 1) : 0);
  const plays = (name) => tracks[name] && tracks[name].state !== 'off';
  let out = TRACK_ORDER.filter((name) => chanceOut(name) > 0 && rng() < chanceOut(name)).filter(plays);
  if (out.length) sitOut(out);
  /**
   * Those tracks off. Three play at least: short of that, the ones that sit out
   * least often stay in (never one that always sits out). The players left take
   * the earliest of the bars the genre brings its players in at, in its order,
   * so nobody's empty turn is waited for; one switched on later starts at once.
   */
  function sitOut(leaving) {
    const playing = TRACK_ORDER.filter(plays);
    const back = leaving.filter((name) => chanceOut(name) < 1).sort((a, b) => chanceOut(a) - chanceOut(b));
    while (playing.length - out.length < 3 && back.length) {
      const stays = back.shift();
      out = out.filter((name) => name !== stays);
    }
    const queue = playing.filter((name) => tracks[name].entersAt !== undefined)
      .sort((a, b) => tracks[a].entersAt - tracks[b].entersAt);
    const turns = queue.map((name) => tracks[name].entersAt);
    queue.filter((name) => !out.includes(name)).forEach((name, i) => { tracks[name] = { ...tracks[name], entersAt: turns[i] }; });
    for (const name of out) tracks[name] = { ...tracks[name], state: 'off', ...(queue.includes(name) ? { entersAt: 0 } : {}) };
  }
  reachAutoTracks(tracks, perTrack, partial.structure, partial.complexity);
  if (Object.keys(tracks).length) partial.tracks = tracks;

  return sanitiseParams(partial);
}

/**
 * open question 50 (2026-12-18): a track the genre puts on Auto gets in.
 *
 * The auto ladder compares each section's energy (ladderEnergy: intensity and
 * complexity blended) with a track's rung, and a genre's complexity is its
 * CHORD COLOUR. So a genre of plain triads sat low on the ladder whatever it
 * asked for: Minimalism's Auto percussion never entered in 96 bars (rung 0.6,
 * its arc tops out at 0.54), and under a Drone — one flat section that never
 * builds — Bossa's and Deep House's Auto arp never played a note. The lamp
 * said Auto and nothing ever came.
 *
 * The rule, generic and drawless: where the drawn arc never climbs to an Auto
 * track's rung, that track joins over the TOP QUARTER of this piece's own
 * swing — the crest of a wave, the top of a build, the loudest block — and,
 * under a flat drone, from its entry bar. Never at a rung the piece would
 * still reach with Energy at zero: the calm end stays calm. It is written as
 * the track's own autoThreshold, so the lamp shows where it joins, and Energy
 * turned down takes it out again exactly as before. A rung the genre wrote itself
 * (perTrack.autoThreshold, the rules' "Joins at" dial) is the genre's word
 * and is left alone; so is a track that can already reach its rung.
 */
const AUTO_REACH_SHARE = 0.25;
const AUTO_REACH_BARS = 256; // longer than any preset's cycle

function reachAutoTracks(tracks, perTrack, structure, complexity) {
  if (!Number.isFinite(complexity)) return;
  const arc = resolveStructure(structure ?? 'auto', complexity);
  const calm = complexityFromEnergy(0);
  let low = Infinity;
  let peak = -Infinity;
  let calmPeak = -Infinity;
  for (let bar = 0; bar < AUTO_REACH_BARS; bar++) {
    const intensity = sectionAtBar(arc, bar).intensity;
    const energy = ladderEnergy(intensity, complexity);
    if (energy < low) low = energy;
    if (energy > peak) peak = energy;
    calmPeak = Math.max(calmPeak, ladderEnergy(intensity, calm));
  }
  if (!Number.isFinite(peak)) return;
  // Floored to the thousandth so the engine's >= comparison holds at the crest;
  // the calm bound is a thousandth ABOVE what Energy zero reaches.
  const reach = Math.max(
    Math.floor((peak - AUTO_REACH_SHARE * (peak - low)) * 1000) / 1000,
    Math.floor(calmPeak * 1000) / 1000 + 0.001,
  );
  if (reach > peak) return; // a genre already at the calm end: nothing to reach
  for (const name of TRACK_ORDER) {
    const spec = isObject(perTrack[name]) ? perTrack[name] : null;
    if (!spec || spec.state !== 'auto' || spec.plays || spec.autoThreshold !== undefined || tracks[name]?.state === 'off') continue;
    const rung = AUTO_THRESHOLDS[name];
    if (!Number.isFinite(rung) || rung <= peak) continue;
    tracks[name] = { ...(tracks[name] || {}), autoThreshold: Math.max(0, reach) };
  }
}
