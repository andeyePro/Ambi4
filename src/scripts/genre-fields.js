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
 *    hidden field fails the gate the day it is read — and fails when a public
 *    genre (Synthwave, Techno Tools) carries a KNOWN_GAPS path that changes
 *    the sound;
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
 *   essence.timeSignatures, .modes,
 *   chordLanguage.harmonicRhythm,
 *   essence.energyArc                  [{ value, weight }] (a bare value = weight 1)
 *   chordLanguage.progressionGrammar   [ "i VI III VII" | { value: "i VI III VII", weight: 2 } ]
 *                                      a bare string = weight 1; one seed on two
 *                                      rows sums; weight <= 0 is never drawn
 *   chordLanguage.substitutionRules    [{ from, to, prob }]
 *   chordLanguage.modeNumerals         { <mode>: { <numeral>: <numeral> } }
 *                                      e.g. { "aeolian": { "II": "VII" } }
 *   chordLanguage.extensionBias        number 0..1
 *   chordLanguage.hookRule             { chance, when, order, pool: [...] } (engine-sanitised)
 *   grooveGrammar.anchorPatterns,
 *   grooveGrammar.syncopationCells     [ "x---x---" mask strings ]
 *   grooveGrammar.articulation         [ articulation names ] — the compiler reads
 *                                      only whether EVERY name is holdOne/longShort
 *   grooveGrammar.pocketMs             [lo, hi] milliseconds
 *   instrumentation.perTrack.<track>   { state, voice, level, randomness,
 *                                      autoThreshold, voiceRule, grooveRule (bass),
 *                                      motifRule, motif (melody),
 *                                      variantRule, fillRule (percussion) }
 *   instrumentation.reverbTail         seconds
 *   instrumentation.patches            { <track>: { <voice>: patch } } (voice editor)
 *   fallbackLists.grooves              [{ low, mid, high }] the kit's mask rows
 *   essence.dissonanceRange            [lo, hi] 0..1
 *   essence.densityBias                number 0..2
 */

export const PANEL_FIELDS = Object.freeze([
  'essence.bpm',
  'essence.swing',
  'essence.timeSignatures',
  'essence.modes',
  'essence.energyArc',
  'essence.dissonanceRange',
  'essence.densityBias',
  'essence.chordLanguage.progressionGrammar',
  'essence.chordLanguage.substitutionRules',
  'essence.chordLanguage.modeNumerals',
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
  // The per-track RULES (Now / Chance / Pool), each set in its own editor.
  'essence.instrumentation.perTrack.*.voiceRule',
  'essence.instrumentation.perTrack.*.grooveRule',
  'essence.instrumentation.perTrack.*.motifRule',
  'essence.instrumentation.perTrack.*.motif',
  'essence.instrumentation.perTrack.*.variantRule',
  'essence.instrumentation.perTrack.*.fillRule',
  'essence.instrumentation.reverbTail',
  'essence.instrumentation.patches',
  // The kit: the genre's own drum patterns, one sequencer tab each.
  'fallbackLists.grooves',
]);

/**
 * What the compiler reads that no panel control holds yet. `sound` says
 * whether a value there changes what plays: a public genre may not carry a
 * `sound: true` gap, because then nobody could rebuild it by hand.
 */
export const KNOWN_GAPS = Object.freeze([
  Object.freeze({
    path: 'essence.instrumentation.perTrack.*.densityScale',
    sound: true,
    reason: "a track's share of the density bias (v0.0.222); applyGenreOverrides carries it but the panel has no control",
  }),
  Object.freeze({
    path: 'fallbackLists.motifs',
    sound: true,
    reason: "the melody's opening-cell list, one drawn per compile (draw 8); the panel holds the melody's one motif and its motifRule, not the list",
  }),
  Object.freeze({
    path: 'essence.process',
    sound: true,
    reason: 'arpPhase and arpAdditive; settable as arp dials on a playing setup, not yet as a genre rule',
  }),
  Object.freeze({
    path: 'fallbackLists.progressions',
    sound: true,
    reason: 'legacy: read only when a genre has no progressionGrammar row (v0.0.317 folded every shipped list into row weights)',
  }),
  Object.freeze({
    path: 'defiance',
    sound: false,
    reason: 'the defy-me dials; compileGenre moves them only when handed positions, and nothing in the app passes any',
  }),
  Object.freeze({
    path: 'cluster',
    sound: false,
    reason: "the picker's mood grouping; never compiled",
  }),
  Object.freeze({
    path: 'slug',
    sound: false,
    reason: 'the inert genre tag the engine carries; a hand-built genre has its own',
  }),
]);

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
