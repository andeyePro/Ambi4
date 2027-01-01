/**
 * Which parts of a genre file a person can ENTER in the app (v0.0.317).
 *
 * The owner's rule (2026-12-15): the music is algorithmic, and every input to
 * it can be typed by a human in the app — open Synthwave, see how it was made,
 * open a blank Ambi4 in another browser, enter everything by hand, and get
 * probabilistically identical music. This module is the list that rule is
 * checked against, shared by both sides of it:
 *
 *  - tests/genre-rebuild-coverage.mjs records every path genre-compiler.js
 *    reads from a genre and fails when one is in neither list below — so a new
 *    hidden field fails the gate the day it is read — and fails when ANY
 *    shipped genre carries a KNOWN_GAPS path that changes the sound (since
 *    the rebuild-gaps change there is none: every sounding input has a
 *    control);
 *  - the page's Rules panel imports the same list to build and verify its form.
 *
 * PATH SYNTAX. Dotted from the genre file's root. `*` is any one key (a track
 * id, a voice id, a mode name). A path covers everything below it, so
 * `essence.modes` covers each row's `value` and `weight`. Array elements are
 * covered by their array's path.
 *
 * SHAPES the panel writes, which the compiler reads exactly as the genre files
 * do (see docs/engine-v2-contract.md § v25 addendum):
 *
 *   essence.bpm, essence.swing         [lo, hi] numbers
 *   essence.loosens                    { from: 0..1, bars: 0..32 }: the share of its
 *                                      randomness a piece opens with, and the bars
 *                                      after its last player comes in to reach it all
 *                                      (beside Intro and ending)
 *   essence.turns                      { min, max } bars, in fours: how long the tracks
 *                                      with a `plays` play or rest (the same place)
 *   essence.timeSignatures, .modes,
 *   chordLanguage.harmonicRhythm,
 *   essence.energyArc                  [{ value, weight }] (a bare value = weight 1)
 *   chordLanguage.progressionGrammar   [ "i VI III VII" | { value: "i VI III VII", weight: 2 } ]
 *                                      a bare string = weight 1; one seed on two
 *                                      rows sums; weight <= 0 is never drawn
 *   chordLanguage.substitutionRules    [{ from, to, prob }]
 *   chordLanguage.modeNumerals         { <mode>: { <numeral>: <numeral> } }
 *                                      e.g. { "aeolian": { "II": "VII" } }
 *   chordLanguage.chordsAs             'scale' (or absent): chords stacked from
 *                                      the mode; 'written': as each symbol says
 *                                      ("bII7", "VI7b9"), rows and substitutions
 *   chordLanguage.intro                'V7 | IV7 | I7 IV7 | I7 V7': bars played
 *                                      before the genre's own chords begin
 *   chordLanguage.ending               { chords: 'I7 IV7 | I7 V7 | I7', slows }:
 *                                      the last bars when a piece finishes
 *   chordLanguage.changes              { parts, order, odds, shortest, fresh }: a song
 *                                      form and the odds of its rules
 *                                      (chord-changes.js), in place of the rows;
 *                                      read only where chordsAs is 'written'
 *   chordLanguage.extensionBias        number 0..1
 *   chordLanguage.hookRule             { chance, when, order, pool: [...] } (engine-sanitised)
 *   grooveGrammar.anchorPatterns,
 *   grooveGrammar.syncopationCells     [ "x---x---" mask strings ]
 *   grooveGrammar.articulation         [ articulation names ] — the compiler reads
 *                                      only whether EVERY name is holdOne/longShort
 *   grooveGrammar.pocketMs             [lo, hi] milliseconds
 *   instrumentation.perTrack.<track>   { state, voice, level, randomness,
 *                                      autoThreshold, entersAt (bars), sitsOut 0..1, plays
 *                                      0..1 (its share of the bars, on Auto),
 *                                      phraseForm "AAB" and leansIn 0..1 (melody),
 *                                      spreadSteps (bars; Line-up "more": Spreads),
 *                                      spreadShape rise, fall, swell or cycle (beside
 *                                      it; absent, the spreads jump),
 *                                      voiceRule, grooveRule (bass),
 *                                      walking, walkingFigure, walkingSlide, walkingSkips,
 *                                      walkingHolds, walkingGhosts, walkingTriplets
 *                                      (bass, 0..1; Line-up row's Walk dial and
 *                                      "more": Walking bass),
 *                                      pattern, patternNotes, patternOctaves,
 *                                      patternColour, patternAccents, patternSlides,
 *                                      patternChanges (bass, 0..1; "more": Bass
 *                                      pattern),
 *                                      motifRule, motif (melody),
 *                                      restBars 0..3 (melody; its Line-up dial
 *                                      Leaves free), scaleCents [ cents ]
 *                                      (melody; "more": Melody scale),
 *                                      stabs [ mask strings ] (pad; "more":
 *                                      Chord rhythm),
 *                                      variantRule, fillRule (percussion) }
 *   instrumentation.reverbTail         seconds
 *   instrumentation.patches            { <track>: { <voice>: patch } } (voice editor)
 *   fallbackLists.grooves              [{ low, mid, high }] the kit's mask rows: x a
 *                                      hit, o one tied on to the next step (an
 *                                      open hat), - a rest
 *   essence.dissonanceRange            [lo, hi] 0..1
 *   essence.densityBias                number 0..2
 *   instrumentation.perTrack.<t>.densityScale
 *                                      number 0..2, the track's share of the
 *                                      density (Line-up row's Share dial; read
 *                                      for arp, melody and texture only)
 *   fallbackLists.motifs               [{ shape, steps, beats, lengths }] the
 *                                      melody's opening cells, one drawn per
 *                                      piece (Line-up "more": Opening cells)
 *   essence.process                    { arpPhase: percent > 0 or { min, max },
 *                                        arpGate: 0.1..1 or { min, max },
 *                                        arpAdditive: { every >= 1, mode },
 *                                        arpFigure: { rate, pattern, octaves, steps } }
 *                                      (Line-up "more": Arp process)
 *   cluster                            1 Calm | 2 Groove | 3 Drive, the
 *                                      picker's mood (the Mood select beside
 *                                      Save genre); never compiled
 */

export const PANEL_FIELDS = Object.freeze([
  'essence.bpm',
  'essence.swing',
  'essence.timeSignatures',
  'essence.modes',
  'essence.energyArc',
  'essence.dissonanceRange',
  'essence.densityBias',
  'essence.loosens',
  'essence.turns',
  'essence.chordLanguage.progressionGrammar',
  'essence.chordLanguage.substitutionRules',
  'essence.chordLanguage.modeNumerals',
  'essence.chordLanguage.chordsAs',
  'essence.chordLanguage.changes',
  'essence.chordLanguage.intro',
  'essence.chordLanguage.ending',
  'essence.chordLanguage.extensionBias',
  'essence.chordLanguage.harmonicRhythm',
  'essence.chordLanguage.hookRule',
  'essence.grooveGrammar.anchorPatterns',
  'essence.grooveGrammar.syncopationCells',
  'essence.grooveGrammar.articulation',
  'essence.grooveGrammar.pocketMs',
  'essence.instrumentation.perTrack.*.state',
  'essence.instrumentation.perTrack.*.voice',
  'essence.instrumentation.perTrack.*.level',
  'essence.instrumentation.perTrack.*.randomness',
  'essence.instrumentation.perTrack.*.autoThreshold',
  'essence.instrumentation.perTrack.*.entersAt',
  'essence.instrumentation.perTrack.*.plays',
  'essence.instrumentation.perTrack.*.phraseForm',
  'essence.instrumentation.perTrack.*.leansIn',
  'essence.instrumentation.perTrack.*.sitsOut',
  'essence.instrumentation.perTrack.*.spreadSteps',
  'essence.instrumentation.perTrack.*.spreadShape',
  // The per-track RULES (Now / Chance / Pool), each set in its own editor.
  'essence.instrumentation.perTrack.*.voiceRule',
  'essence.instrumentation.perTrack.*.grooveRule',
  'essence.instrumentation.perTrack.*.walking',
  'essence.instrumentation.perTrack.*.walkingFigure',
  'essence.instrumentation.perTrack.*.pattern',
  'essence.instrumentation.perTrack.*.patternNotes',
  'essence.instrumentation.perTrack.*.patternOctaves',
  'essence.instrumentation.perTrack.*.patternColour',
  'essence.instrumentation.perTrack.*.patternAccents',
  'essence.instrumentation.perTrack.*.patternSlides',
  'essence.instrumentation.perTrack.*.patternChanges',
  'essence.instrumentation.perTrack.*.walkingSlide',
  'essence.instrumentation.perTrack.*.walkingSkips',
  'essence.instrumentation.perTrack.*.walkingHolds',
  'essence.instrumentation.perTrack.*.walkingGhosts',
  'essence.instrumentation.perTrack.*.walkingTriplets',
  'essence.instrumentation.perTrack.*.walkingListens',
  'essence.instrumentation.perTrack.*.scaleCents',
  'essence.instrumentation.perTrack.*.restBars',
  'essence.instrumentation.perTrack.*.listens',
  'essence.instrumentation.perTrack.*.fromBass',
  'essence.instrumentation.perTrack.*.stabs',
  'essence.instrumentation.perTrack.*.strum',
  'essence.instrumentation.perTrack.*.motifRule',
  'essence.instrumentation.perTrack.*.motif',
  'essence.instrumentation.perTrack.*.variantRule',
  'essence.instrumentation.perTrack.*.fillRule',
  'essence.instrumentation.reverbTail',
  'essence.instrumentation.patches',
  // The kit: the genre's own drum patterns, one sequencer tab each.
  'fallbackLists.grooves',
  // Rebuild gaps (v0.0.317): the last sounding inputs, each given a control.
  'essence.instrumentation.perTrack.*.densityScale',
  'fallbackLists.motifs',
  'essence.process',
  // The picker's mood: shown and settable, but no part of the sound.
  'cluster',
]);

/** PANEL_FIELDS the compiler never reads, because they do not change the sound. */
export const PANEL_ONLY_FIELDS = Object.freeze(['cluster']);

/**
 * What the compiler reads that no panel control holds yet. `sound` says
 * whether a value there changes what plays: a public genre may not carry a
 * `sound: true` gap, because then nobody could rebuild it by hand.
 */
export const KNOWN_GAPS = Object.freeze([
  Object.freeze({
    path: 'slug',
    sound: false,
    reason: 'the inert genre tag the engine carries; a hand-built genre has its own',
  }),
]);

/**
 * A stored genre in the shape this build reads (rebuild gaps, v0.0.317). Two
 * fields were retired, and a genre of a person's own saved before then may
 * still hold them:
 *
 *  - `fallbackLists.progressions`, the legacy loop list, which the compiler
 *    read only when no progressionGrammar row could be drawn. It is folded in
 *    as rows (a string row weighs 1, and a loop written twice sums, exactly
 *    as the list did) when — and only when — the grammar has no row above
 *    weight 0, so the draw is byte-for-byte the one the old read made; then
 *    the list is dropped, so nothing hidden is left.
 *  - `defiance`, the genre-defying dials, which nothing ever moved.
 *
 * Pure: returns a deep copy, the input untouched.
 */
export function foldLegacyGenre(genre) {
  if (!genre || typeof genre !== 'object' || Array.isArray(genre)) return genre;
  const out = JSON.parse(JSON.stringify(genre));
  delete out.defiance;
  const lists = out.fallbackLists && typeof out.fallbackLists === 'object' ? out.fallbackLists : null;
  if (lists && 'progressions' in lists) {
    const legacy = (Array.isArray(lists.progressions) ? lists.progressions : [])
      .filter((entry) => typeof entry === 'string' && entry.trim());
    delete lists.progressions;
    const essence = out.essence && typeof out.essence === 'object' ? out.essence : null;
    const language = essence && essence.chordLanguage && typeof essence.chordLanguage === 'object' ? essence.chordLanguage : null;
    const rows = language && Array.isArray(language.progressionGrammar) ? language.progressionGrammar : [];
    const drawable = rows.some((entry) => {
      const value = entry && typeof entry === 'object' ? entry.value : entry;
      // The compiler's own reading of a weight (numberOr): absent, null, '',
      // a boolean or not a number all weigh 1.
      const raw = entry && typeof entry === 'object' ? entry.weight : undefined;
      const num = raw === null || raw === undefined || raw === '' || typeof raw === 'boolean' ? 1 : Number(raw);
      const weight = Number.isFinite(num) ? num : 1;
      return typeof value === 'string' && value.trim() && weight > 0;
    });
    if (!drawable && legacy.length && essence) {
      essence.chordLanguage = language || {};
      essence.chordLanguage.progressionGrammar = [...rows, ...legacy];
    }
  }
  return out;
}

const segments = (path) => String(path).replace(/\[\]/g, '.[]').split('.').filter(Boolean);

/** `pattern` (with `*`) matches the first pattern-length segments of `path`. */
function prefixMatch(pattern, path) {
  const p = segments(pattern);
  const q = segments(path);
  if (q.length < p.length) return false;
  return p.every((seg, i) => seg === '*' || seg === q[i]);
}

/** `path` is a container on the way down to `pattern` (reading `essence` to reach `essence.modes`). */
function containerOf(pattern, path) {
  const p = segments(pattern);
  const q = segments(path);
  if (q.length >= p.length) return false;
  return q.every((seg, i) => p[i] === '*' || p[i] === seg);
}

/**
 * How a read of `path` (dotted; `[]` for an array element) is accounted for:
 * `{ kind: 'gap', gap }` when a KNOWN_GAPS entry covers it (gaps win, being
 * the more specific ruling), `{ kind: 'panel', field }`, `{ kind: 'container' }`
 * for a parent on the way down to either list, or null — a hidden field.
 */
export function classifyGenrePath(path) {
  const gap = KNOWN_GAPS.find((entry) => prefixMatch(entry.path, path));
  if (gap) return { kind: 'gap', gap };
  const field = PANEL_FIELDS.find((pattern) => prefixMatch(pattern, path));
  if (field) return { kind: 'panel', field };
  const all = [...PANEL_FIELDS, ...KNOWN_GAPS.map((entry) => entry.path)];
  if (all.some((pattern) => containerOf(pattern, path))) return { kind: 'container' };
  return null;
}
