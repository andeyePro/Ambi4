/**
 * The parameter registry — phase 1 of the modulation-routing programme
 * (docs/dial-control-plane-plan.md § Build sequence; unblocked by the owner's
 * 137 ruling, 2026-08-13: the graph is free at launch).
 *
 * ONE declarative table, keyed by dotted path, that both the engine sanitiser
 * and the page read — so a dial's domain, its curve, its unit and whether a
 * span is legal on it exist in exactly one place. Until now the engine's
 * PATCH_SCHEMA, the page's knob literals and the boot-time capability probes
 * each carried their own copy of these facts, and the probes existed largely
 * to ask the engine questions this table now answers statically.
 *
 * The registry is DATA: no functions, no DOM, no audio. The engine derives
 * its sanitisers from it (see buildPatchSchema in ambient-engine.js); the
 * page derives dial specs from it as phase 2 lands. Rows are frozen — a
 * consumer that wants to vary one copies it.
 *
 * Row fields:
 * - `kind`     — 'number' | 'enum'
 * - `domain`   — [lo, hi] for numbers; the legal values array for enums
 * - `nullable` — null is a MEANINGFUL stored value (osc2/shape2: "single
 *                oscillator"), not an absence
 * - `integer`  — stored value rounds to whole steps (octave — a span keeps
 *                fractional ENDS meaningless, so ends round too)
 * - `rangeable`— a {min,max} span is legal here. Derived, not asserted, by
 *                everything downstream: false on enums (D9) and on a few numbers that
 *                cannot honestly wander (master.drive, track.drive, …)
 * - `curve`    — 'linear' | 'log', the UI's mapping hint
 * - `unit`     — display unit ('' | 'ct' | 'st' | 'oct' | 'Hz' | 's')
 * - `scope`    — where in the D7 inheritance chain the parameter lives
 *                (every patch field is 'voice'; v0.0.249 added the first
 *                'master' and 'track' rows, `master.drive` and `track.drive`,
 *                keyed by their own prefix rather than `patch.` — bus rows
 *                join the table as their phases land; `polish.glue` and
 *                `polish.tone` are 'master' rows living at params.polish)
 * - `sampling` — when a stepped modulation source fires for this parameter
 *                ('bar' is the walk every build has had; the four legal
 *                values are reserved below)
 * - `hint`     — what you will HEAR when you turn it, in one or two plain
 *                sentences (v0.0.172, docs/synthesis-programme.md § 3): the
 *                dial's tooltip and accessible description. A master or track
 *                row carries its own. A patch row's are in patch-hints.js,
 *                fetched with the editor, so a first visit does not download
 *                them. tests/registry-contract.mjs refuses a row without
 *                words, and a bare label never ships.
 */

import { DIAL_DOMAIN } from './spread-dials.js';
import { INSTRUMENT_DIALS } from './instrument-dials.js';

const OSC_TYPES = Object.freeze(['sine', 'triangle', 'sawtooth', 'square']);
// v0.0.257: 'vowel' is the formant bank (src/scripts/vowel-formants.js),
// positioned by its own row, patch.filter.vowel — not a fifth biquad type.
const FILTER_TYPES = Object.freeze(['lowpass', 'highpass', 'bandpass', 'notch', 'vowel']);

/**
 * v0.0.257: which Filter dials each filter type actually listens to. A vowel
 * has no cutoff (its formants are not a function of one frequency, so a Hz
 * readout would lie) and nothing for a voice's cutoff sweep to bend, so
 * Cutoff and Env amount leave the surface while Vowel is chosen and the Vowel
 * dial joins it; every other type is the cutoff filter it always was. Data,
 * read by both editors and the sound finder, so "which dials are live" is
 * stated once. Type itself is always live.
 */
export const FILTER_TYPE_DIALS = Object.freeze({
  lowpass: Object.freeze(['cutoff', 'q', 'envAmount']),
  highpass: Object.freeze(['cutoff', 'q', 'envAmount']),
  bandpass: Object.freeze(['cutoff', 'q', 'envAmount']),
  notch: Object.freeze(['cutoff', 'q', 'envAmount']),
  vowel: Object.freeze(['vowel', 'q']),
});
// v0.0.177: the overtone tables a modal voice can ring with (unit 6).
const MATERIALS = Object.freeze(['metal', 'wood', 'glass', 'bell']);
// The Pulse & sync section's slave shapes (engine-voices.js SYNC_SLAVES).
const SYNC_SLAVES = Object.freeze(['saw', 'pulse']);
// The kits' noise colours (engine-voices.js NOISE_TYPES): white is each drum's own.
const NOISE_TYPES = Object.freeze(['white', 'pink', 'brown']);

/**
 * D7's reserved wire vocabulary, verbatim from the plan (2026-08-12). These
 * are the spellings a serialised graph edge, sampling field or step rule will
 * use; they live in code now so the registry build and the doc cannot drift.
 * `inst` and `random` are ruled out by name in the plan — do not add them.
 */
export const RESERVED_TOKENS = Object.freeze({
  pathLevels: Object.freeze(['dial', 'voice', 'instrument', 'track', 'bus', 'master']),
  modulationSources: Object.freeze(['env', 'lfo', 'macro', 'param']),
  utilityModules: Object.freeze(['sh', 'mix', 'mul', 'slew']),
  sampling: Object.freeze(['note', 'bar', 'chord', 'section']),
  stepRules: Object.freeze(['absolute', 'walk', 'up', 'down', 'pingpong', 'cycle']),
});

const number = (lo, hi, over = {}) => Object.freeze({
  kind: 'number',
  domain: Object.freeze([lo, hi]),
  nullable: false,
  integer: false,
  rangeable: true,
  curve: 'linear',
  unit: '',
  scope: 'voice',
  sampling: 'bar',
  hint: '',
  ...over,
});

const enumeration = (values, over = {}) => Object.freeze({
  kind: 'enum',
  domain: values,
  nullable: false,
  integer: false,
  // D9: only enumerations and identity fields are genuinely non-rangeable.
  rangeable: false,
  curve: 'linear',
  unit: '',
  scope: 'voice',
  sampling: 'bar',
  hint: '',
  ...over,
});

/**
 * The modelled instruments' rows (`patch.tine.*`, `patch.organ.*`,
 * `patch.electric.*`), made from instrument-dials.js.
 */
const instrumentRows = Object.fromEntries(Object.entries(INSTRUMENT_DIALS).flatMap(([section, dials]) => (
  Object.entries(dials).map(([key, [, lo, hi, how]]) => [`patch.${section}.${key}`, Array.isArray(lo)
    ? enumeration(Object.freeze(lo))
    : number(lo, hi, {
      ...(how === 'log' ? { curve: 'log' } : {}),
      ...(how === 'whole' ? { integer: true } : {}),
    })])
)));

/**
 * The voice-patch namespace — every field the engine's PATCH_SCHEMA
 * sanitises, one row each, domains identical to the sanitisers the schema
 * carried by hand (engine-smoke asserts the two never drift).
 */
export const PARAM_REGISTRY = Object.freeze({
  'patch.source.osc1': enumeration(OSC_TYPES),
  'patch.source.osc2': enumeration(OSC_TYPES, { nullable: true }),
  'patch.source.shape1': number(0, 3),
  'patch.source.shape2': number(0, 3, { nullable: true }),
  'patch.source.mix': number(0, 1),
  // Bipolar since v12; v0.0.158 made the value the exact osc1→osc2 gap on
  // pair voices, which is why the unit is honest cents.
  'patch.source.detune': number(-50, 50, { unit: 'ct' }),
  'patch.source.octave': number(-2, 2, { integer: true, unit: 'oct' }),
  'patch.source.pitch': number(-24, 24, { unit: 'st' }),
  // `over`: the acoustic kit alone reads on to 2, where its noise has taken the
  // skin's place; its dial shows 0 to 2 as 0 to 100%. Up to 1 means what it always did.
  'patch.source.noise': number(0, 1, { over: 2 }),
  'patch.source.noiseType': enumeration(NOISE_TYPES),
  'patch.source.fold': number(0, 1),
  'patch.source.tilt': number(-1, 1),
  'patch.source.bandCentre': number(60, 8000, { curve: 'log', unit: 'Hz' }),
  'patch.source.bandWidth': number(0.1, 4),
  'patch.source.sweepRate': number(0, 0.5),
  'patch.source.sweepDepth': number(0, 1),
  'patch.source.gust': number(0, 1),
  'patch.source.gustRate': number(0.02, 0.5),
  'patch.source.burst': number(0, 1),
  'patch.source.burstSharp': number(0, 1),
  'patch.source.swell': number(0, 1),
  'patch.source.glide': number(-24, 24, { unit: 'st' }),
  'patch.source.glideCurve': number(0, 1),
  'patch.source.formant1': number(60, 8000, { curve: 'log', unit: 'Hz' }),
  'patch.source.formant2': number(60, 8000, { curve: 'log', unit: 'Hz' }),
  'patch.source.cadence': number(0.5, 8),
  'patch.source.irregular': number(0, 1),
  'patch.filter.type': enumeration(FILTER_TYPES),
  'patch.filter.cutoff': number(40, 12000, { curve: 'log', unit: 'Hz' }),
  'patch.filter.q': number(0.1, 20, { curve: 'log' }),
  // v0.0.257 — the Vowel filter's position, a SEPARATE row rather than a
  // reinterpretation of cutoff: cutoff is Hz on a log curve and a span of it
  // is a frequency band, while a vowel position is an index into a table with
  // its own readout (u–o–a–e–i) and its own default ('a'). Sharing one row
  // would make every reader of filter.cutoff — the words, the finder, sample
  // matching, a saved span — branch on the type to know what the number means.
  // 0..4 is VOWELS' index range (tests/vowel-filter-smoke.mjs pins it).
  // Rangeable: a span walks the vowel bar by bar, like any other dial.
  'patch.filter.vowel': number(0, 4),
  'patch.filter.envAmount': number(0, 1),
  'patch.adsr.attack': number(0.001, 8, { curve: 'log', unit: 's' }),
  'patch.adsr.decay': number(0.001, 8, { curve: 'log', unit: 's' }),
  'patch.adsr.sustain': number(0, 1),
  'patch.adsr.release': number(0.01, 12, { curve: 'log', unit: 's' }),
  // v0.0.175 — the FM engine section (docs/synthesis-programme.md § 2, unit
  // 4). Read only by a voice whose defaults publish `fm` (bell, keys, tines,
  // sparkle, crystal); the others never grow the fields, which is the
  // disclosure rule. Ratio and bite take the voice's authored literal as
  // their default; depth is a MULTIPLIER over the voice's own velocity-scaled
  // index law (`f * (1.5 + 2.5 * v)` and the like), so 1 is the voice as
  // shipped and no flat field could have reproduced it.
  'patch.fm.ratio': number(0.25, 16, { curve: 'log' }),
  'patch.fm.depth': number(0, 4),
  'patch.fm.bite': number(0.02, 4, { curve: 'log', unit: 's' }),
  // v0.0.176 — the Additive engine section (docs/synthesis-programme.md § 2,
  // unit 5): drawbars. Read only by a voice whose defaults publish
  // `additive` (glass, stab), and only the partials that voice HAS — glass
  // is five sines, stab six — so the editor never shows a dial that moves
  // nothing. Each level is a MULTIPLIER over the voice's own partial table
  // (1 = as shipped); stretch is an OFFSET on the upper partials' ratios
  // (0 = as shipped), because glass's partials are already stretched and a
  // plain drawbar value would change the shipped sound.
  'patch.additive.p1': number(0, 2),
  'patch.additive.p2': number(0, 2),
  'patch.additive.p3': number(0, 2),
  // 2026-11-06: P4 up are named by their place in THIS voice's own list, not
  // as harmonics: the organ stab is 1, 2, 3, 4, 6, 8 and glass 1, 2, 3.01,
  // 4.98, 6.97, so "two octaves and a fifth" was the stab's P5 and glass's
  // nothing. P1–P3 are the same on both.
  'patch.additive.p4': number(0, 2),
  'patch.additive.p5': number(0, 2),
  'patch.additive.p6': number(0, 2),
  'patch.additive.p7': number(0, 2),
  'patch.additive.p8': number(0, 2),
  'patch.additive.stretch': number(-0.1, 0.1),
  // v0.0.177 — the Modal engine section (docs/synthesis-programme.md § 2,
  // unit 6): a struck object. Read only by a voice whose defaults publish
  // `modal` (chimes, marimba). Material picks the overtone table — the
  // voice's own table is its default, so metal on chimes and wood on marimba
  // are the literals. Hardness scales the mallet click and tilts the upper
  // partials (1 = as struck today); damping divides every partial's ring
  // (1 = as shipped). No size dial: the note sets the pitch.
  'patch.modal.material': enumeration(MATERIALS),
  'patch.modal.hardness': number(0, 2),
  'patch.modal.damping': number(0.25, 4, { curve: 'log' }),
  // The Plucked-string section (docs/synthesis-programme.md § 2, the
  // physical-modelling row): a Karplus–Strong string on an AudioWorklet.
  // Read only by a voice whose defaults publish `pluck` (the melody's and the
  // arp's Plucked string). Damping maps to the fundamental's T60 (0 → 8 s,
  // 1 → 0.2 s, log); brightness sets the loop filter's corner between the
  // 8th and the 200th harmonic and opens the excitation; position is where
  // along the string it is plucked, as a fraction of its length.
  'patch.pluck.damping': number(0, 1),
  'patch.pluck.brightness': number(0, 1),
  'patch.pluck.position': number(0.05, 0.5),
  'patch.pluck.finger': number(0, 1),
  // How the acoustic kit is played.
  'patch.strike.vary': number(0, 1),
  'patch.strike.bury': number(0, 1),
  'patch.strike.buzz': number(0, 1),
  // Squelch's own three (engine-voices.js, bassAcid): how long its filter takes
  // to close, what an accented note does to it, and how steep it is.
  'patch.squelch.decay': number(0.03, 2.5, { curve: 'log' }),
  'patch.squelch.accent': number(0, 1),
  'patch.squelch.steep': number(0, 1),
  // The Pulse & sync section (docs/synthesis-programme.md § 2, the "PWM,
  // hard sync" row): a band-limited oscillator on an AudioWorklet
  // (src/scripts/pulse-kernel.js). Read only by a voice whose defaults
  // publish `pulse`, and only the fields it publishes: Pulse bass has Width,
  // Sync lead has Ratio, Synced wave (`slave` on the wire) and Width (which
  // shapes it only on a synced pulse, as its hint says). Ratio is the slave's frequency over the note,
  // three octaves on a log dial.
  'patch.pulse.width': number(0.05, 0.95),
  'patch.pulse.ratio': number(1, 8, { curve: 'log' }),
  'patch.pulse.slave': enumeration(SYNC_SLAVES),
  ...instrumentRows,
  'patch.sends.reverb': number(0, 1),
  'patch.sends.delay': number(0, 1),
  // v0.0.254 — opt-in saturation (TODO.md "saturation on track and master").
  // The first rows OUTSIDE the patch namespace: `master.drive` is a top-level
  // param, `track.drive` the same field on every track (params.tracks.<id>).
  // Both are sparse — absent and 0 are the same value, and neither builds a
  // single node — so a piece that never turns one up keeps today's graph.
  // Not rangeable: a spread would re-drive the stage every bar, and the stage
  // has no walk of its own yet; a span is refused rather than played as its
  // midpoint, which would be a lying control.
  'master.drive': number(0, 1, { scope: 'master', rangeable: false, hint: 'Tape-style warmth on the whole mix: off at the left, a gentle glow a little way in, thick and saturated at the right. The level holds as it rises.' }),
  'track.drive': number(0, 1, { scope: 'track', rangeable: false, hint: 'Tape-style warmth on this track alone: off at the left, a gentle glow a little way in, thick and saturated at the right. Its level holds as it rises.' }),
  // v0.0.275 (D8) — the Randomise row dissolved into dials of their own
  // (spread-dials.js holds the field map and the decode shim). Every one is
  // rangeable, and on Pan and Timing the spread IS the randomisation: each
  // note lands somewhere between its two ends, drawn per note (never walked
  // per bar — v7's per-note-natured case). The three amount dials walk a
  // span per bar like any other dial. Domains are spread-dials.js's, so the
  // sanitiser and these rows cannot disagree.
  'track.pan': number(...DIAL_DOMAIN.pan, { scope: 'track', hint: 'Where the track sits, left to right. A spread scatters each note between its two ends; at Auto the spread follows the track\'s Randomness.' }),
  'track.timing': number(...DIAL_DOMAIN.timing, { scope: 'track', hint: 'Pushes the track ahead of the beat or drags it behind, up to 25 ms. A spread scatters each note inside it, which is the human feel; at Auto it follows the track\'s Randomness.' }),
  'track.dynamics': number(...DIAL_DOMAIN.dynamics, { scope: 'track', hint: 'How much the track\'s loudness breathes: a slow swing of up to 6 dB around its Level, and an accent on every note. At Auto it follows the track\'s Randomness.' }),
  'track.octaveWander': number(...DIAL_DOMAIN.octaveWander, { scope: 'track', hint: 'How often a note jumps an octave up or down. At Auto it follows the track\'s Randomness.' }),
  'track.voiceWander': number(...DIAL_DOMAIN.voiceWander, { scope: 'track', hint: 'How likely the track is to wander to another of its voices at each bar, when no voice rule says otherwise. At Auto it follows the track\'s Randomness.' }),
  'track.passingNotes': number(...DIAL_DOMAIN.passingNotes, { scope: 'track', hint: 'How often a note steps to its neighbour in the scale on the way: a passing tone, always in key. Dissonance decides first; this adds in-key steps to the notes it leaves alone.' }),
  // Polish (TODO.md "Default-sound improvements that are actually cheap"):
  // the master's glue compressor and tilt EQ, `params.polish.glue` and
  // `params.polish.tone`. Sparse like Drive — absent at 0, and 0 builds no
  // node — and the third Polish dial, warmth, IS master.drive: one saturator
  // on the master, not two. Not rangeable, for Drive's reason: a compressor
  // or a tilt that wandered bar to bar would pump the mix, and a refused span
  // says so rather than playing its midpoint.
  'polish.glue': number(0, 1, { scope: 'master', rangeable: false, hint: 'Gently squeezes the whole mix so it sits together: off at the left, the loud moments pulled down further to the right. Quiet passages keep their level.' }),
  'polish.tone': number(-1, 1, { scope: 'master', rangeable: false, hint: 'Tilts the whole mix: darker and fuller to the left, brighter and lighter to the right, untouched in the middle.' }),
});

/** The rows of one patch section, as [field, row] pairs in table order. */
export function patchSectionRows(section) {
  const prefix = `patch.${section}.`;
  const rows = [];
  for (const [path, row] of Object.entries(PARAM_REGISTRY)) {
    if (path.startsWith(prefix)) rows.push([path.slice(prefix.length), row]);
  }
  return rows;
}

/** The patch section names the registry knows, in first-appearance order. */
export function patchSections() {
  const seen = [];
  for (const path of Object.keys(PARAM_REGISTRY)) {
    // Only the patch namespace has sections; master/track rows are not one.
    if (!path.startsWith('patch.')) continue;
    const [, section] = path.split('.');
    if (!seen.includes(section)) seen.push(section);
  }
  return seen;
}

/** One row by dotted path, or null — never throws on an unknown path. */
export function paramRow(path) {
  return Object.prototype.hasOwnProperty.call(PARAM_REGISTRY, path)
    ? PARAM_REGISTRY[path]
    : null;
}

/** D9 as a question: may this path carry a {min,max} span? Unknown → false. */
export function isRangeable(path) {
  const row = paramRow(path);
  return Boolean(row && row.rangeable);
}
