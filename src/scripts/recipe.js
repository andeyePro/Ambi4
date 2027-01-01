/**
 * The recipe — TODO.md "Reconstructible Ambi4" § "Recipe schema and
 * round-trip gate". A recipe is the subset of the engine's params that the
 * owner should be able to read, copy by hand and rebuild from a Blank slate:
 * one canonical, ordered list of fields (`RECIPE_FIELDS`), a way to lift them
 * out of a params object (`recipeFromParams`), and a plain-text form a person
 * could follow with a pen (`recipeToText` / `recipeFromText`).
 *
 * PURE MODULE: no DOM, no audio, no import of ambient-engine.js. The track
 * list, which tracks are tuned/sequenced, and the dissolved Randomise dials
 * are therefore copied here as literals rather than imported — the same shape param-
 * registry.js already keeps for the patch namespace. A drift between this
 * copy and the engine's own tables is what tests/recipe-roundtrip.mjs (which
 * imports both) would catch, not a design goal of this file.
 *
 * What a recipe is NOT: it is not every field getParams() returns. Fields
 * left out on purpose — spans, sampling, routing, lfo1, macro1, userTracks,
 * genre, volume, speed, tempoLanding, customStructure, per-track swing/hold/
 * mono/glide/driftRate/voiceWeights/lanes/stepBeats —
 * are either UI/session state, superseded by the voice rule, or outside the
 * eight decision layers the "Reconstructible Ambi4" diagnosis names. Adding
 * one is a deliberate edit to this file, not an omission to silently patch.
 */

/** Registry order (ambient-engine.js TRACK_ORDER) — pad, bass, melody, texture, arp, percussion. */
const TRACK_ORDER = Object.freeze(['pad', 'bass', 'melody', 'texture', 'arp', 'percussion']);

/** Tracks a chord discipline means something to (ambient-engine.js TUNED_TRACKS). */
const TUNED_TRACKS = Object.freeze(['pad', 'bass', 'melody', 'texture', 'arp']);

/** Tracks with a step grid of their own (ambient-engine.js SEQUENCED_TRACKS, membership only). */
const SEQUENCED_TRACKS = Object.freeze(['melody', 'bass', 'arp', 'percussion']);

/** ambient-engine.js VARY_ASPECTS — read from old sheets only (see LEGACY_ROWS). */
const VARY_ASPECTS = Object.freeze(['voice', 'volume', 'pitch', 'timing', 'pan']);

/**
 * v0.0.275 (D8): the Randomise row dissolved into dials of their own
 * (spread-dials.js) — Pan and Timing spreads, Dynamics, Octave wander, the
 * voice wander, the Randomness macro patch, and Passing notes (tuned tracks,
 * sparse). The labels name the dial a person turns.
 */
const DISSOLVED_ROWS = Object.freeze([
  ['pan', 'pan', 'range'],
  ['timing', 'timing', 'range'],
  ['dynamics', 'dynamics', 'range'],
  ['octaveWander', 'octave wander', 'range'],
  ['voiceWander', 'voice wander', 'range'],
  ['macroPatch', 'follows Randomness', 'json'],
]);

const trackLabel = (track) => track[0].toUpperCase() + track.slice(1);

/** The recipe rows for one track's fields, in the order they read best. */
function trackFields(track) {
  const label = trackLabel(track);
  // Labels never contain ": " — recipeToText/recipeFromText use it as the
  // ONE label/value delimiter per line, so a label that carried its own
  // colon (e.g. "Pad: state") would make "Pad: state: on" unparsable.
  const rows = [
    { path: `tracks.${track}.state`, label: `${label} state`, kind: 'enum' },
    { path: `tracks.${track}.voice`, label: `${label} voice`, kind: 'enum' },
    { path: `tracks.${track}.voiceRule`, label: `${label} voice rule`, kind: 'voiceRule' },
    { path: `tracks.${track}.level`, label: `${label} level`, kind: 'range' },
    { path: `tracks.${track}.randomness`, label: `${label} randomness`, kind: 'range' },
    // v0.0.200: the auto ladder is a rule — the energy at which the track joins on Auto.
    { path: `tracks.${track}.autoThreshold`, label: `${label} joins at`, kind: 'number' },
    { path: `tracks.${track}.plays`, label: `${label} plays, as a share of the bars`, kind: 'number' },
    { path: `tracks.${track}.entersAt`, label: `${label} enters after bars`, kind: 'number' },
    // v0.0.216: the walk as a rule — the seed its min-max walks follow, and
    // the walks it holds still.
    { path: `tracks.${track}.walkSeed`, label: `${label} walk seed`, kind: 'number' },
    { path: `tracks.${track}.walkHold`, label: `${label} walk hold`, kind: 'json' },
    { path: `tracks.${track}.driftShape`, label: `${label} spread shape`, kind: 'enum' },
    { path: `tracks.${track}.driftBars`, label: `${label} spread length, in bars`, kind: 'number' },
  ];
  if (TUNED_TRACKS.includes(track)) {
    rows.push({ path: `tracks.${track}.dissonance`, label: `${label} dissonance`, kind: 'range' });
  }
  rows.push({ path: `tracks.${track}.density`, label: `${label} density`, kind: 'range' });
  // v0.0.254: the track's own saturation — sparse like the master's.
  rows.push({ path: `tracks.${track}.drive`, label: `${label} drive`, kind: 'number' });
  // v0.0.203: the bass groove — feel, articulation, anchor and cells — as a rule.
  if (track === 'bass') {
    rows.push({ path: 'tracks.bass.grooveRule', label: 'Bass groove rule', kind: 'grooveRule' });
    rows.push({ path: 'tracks.bass.walking', label: 'Bass walk', kind: 'number' });
    rows.push({ path: 'tracks.bass.walkingSlide', label: 'Bass walk slide in', kind: 'number' });
    rows.push({ path: 'tracks.bass.walkingSkips', label: 'Bass walk skips', kind: 'number' });
    for (const part of ['', 'Notes', 'Octaves', 'Colour', 'Accents', 'Slides', 'Changes']) rows.push({ path: `tracks.bass.pattern${part}`, label: `Bass pattern${part && ` ${part.toLowerCase()}`}`, kind: 'number' });
    for (const turn of ['Figure', 'Holds', 'Ghosts', 'Triplets', 'Listens']) rows.push({ path: `tracks.bass.walking${turn}`, label: `Bass walk ${turn.toLowerCase()}`, kind: 'number' });
  }
  if (track === 'melody') {
    rows.push({ path: 'tracks.melody.scaleCents', label: 'Melody scale, in cents', kind: 'json' });
    rows.push({ path: 'tracks.melody.restBars', label: 'Melody bars left free', kind: 'number' }, { path: 'tracks.melody.listens', label: 'Melody listens', kind: 'number' }, { path: 'tracks.melody.fromBass', label: 'Melody from the bass', kind: 'number' }, { path: 'tracks.melody.leansIn', label: 'Melody leans in', kind: 'number' }, { path: 'tracks.melody.phraseForm', label: 'Melody phrases', kind: 'json' });
  }
  if (track === 'pad') rows.push({ path: 'tracks.pad.stabs', label: 'Pad chord rhythm', kind: 'json' }, { path: 'tracks.pad.strum', label: 'Pad strum, in milliseconds a note', kind: 'number' });
  for (const [field, words, kind] of DISSOLVED_ROWS) {
    rows.push({ path: `tracks.${track}.${field}`, label: `${label} ${words}`, kind });
  }
  if (TUNED_TRACKS.includes(track)) {
    rows.push({ path: `tracks.${track}.passingNotes`, label: `${label} passing notes`, kind: 'range' });
  }
  if (SEQUENCED_TRACKS.includes(track)) {
    rows.push({ path: `tracks.${track}.sequencers`, label: `${label} sequencers`, kind: 'sequencers' });
    rows.push({ path: `tracks.${track}.sequencerAdvance`, label: `${label} sequencer advance`, kind: 'enum' });
  }
  // 2026-12-18: the texture's Continuous switch (sparse: present only when on).
  if (track === 'texture') {
    rows.push({ path: 'tracks.texture.continuous', label: 'Texture continuous', kind: 'json' });
  }
  if (track === 'percussion') {
    // The kit's tab rules (ambient-engine.js sanitiseTabRule): which tab plays
    // when, and the one-bar fills that always hand back.
    rows.push({ path: `tracks.${track}.variantRule`, label: `${label} variant rule`, kind: 'tabRule' });
    rows.push({ path: `tracks.${track}.fillRule`, label: `${label} fill rule`, kind: 'tabRule' });
  }
  // The melody's motif as a rule: Now is the cell the piece opens on (its
  // shape, steps, rhythm and leap), the rule its Chance / When / Pool of
  // developments. engine.getRecipe() names the opening cell even when the
  // piece never set one — that cell is a decision the piece made.
  if (track === 'melody') {
    rows.push({ path: 'tracks.melody.motif', label: 'Melody motif', kind: 'motif' });
    rows.push({ path: 'tracks.melody.motifRule', label: 'Melody motif rule', kind: 'motifRule' });
  }
  return rows;
}

/**
 * THE CANONICAL FIELD LIST — one row per field a recipe carries, in the order
 * a reader should meet them: the piece as a whole, its harmony, then every
 * track (registry order), then the arp's own auto/manual behaviour, then the
 * patch bank. `recipeToText` walks this list. The Recipe sheet a person reads
 * (recipe-sheet.js) keeps its order and says more: every field that sounds, in
 * the words of the controls; tests/recipe-sheet-page.mjs holds it to this list.
 */
export const RECIPE_FIELDS = Object.freeze([
  { path: 'bpm', label: 'Tempo', kind: 'number' },
  { path: 'timeSignature', label: 'Time signature', kind: 'enum' },
  { path: 'root', label: 'Key', kind: 'enum' },
  { path: 'mode', label: 'Mode', kind: 'enum' },
  { path: 'swing', label: 'Swing', kind: 'number' },
  { path: 'structure', label: 'Structure', kind: 'enum' },
  { path: 'customStructure', label: 'Structure blocks', kind: 'json' },
  { path: 'complexity', label: 'Complexity', kind: 'number' },
  { path: 'repetition', label: 'Repetition', kind: 'number' },
  { path: 'reverbTail', label: 'Reverb tail', kind: 'number' },
  // How a piece loosens up (ending.js, cleanLoosens). Sparse.
  { path: 'loosens', label: 'Loosens up', kind: 'json' },
  { path: 'turns', label: 'Bars in a turn', kind: 'json' },
  // v0.0.254: the master's tape-style saturation. Sparse: absent (0, no
  // stage at all) on every piece that never turns it up.
  { path: 'drive', label: 'Master drive', kind: 'number' },
  // Polish: the master's glue compressor and tilt EQ. Sparse like Drive —
  // absent on every piece that leaves them at 0.
  { path: 'polish.glue', label: 'Master glue', kind: 'number' },
  { path: 'polish.tone', label: 'Master tone', kind: 'number' },
  { path: 'harmony.seed', label: 'Chord loop', kind: 'json' },
  // "Chord loop as voiced": per slot the inversion and colour (Now), then how
  // and when the loop may move, and the voicings a move picks from.
  { path: 'harmony.voicing', label: 'Chord voicing', kind: 'voicing' },
  { path: 'harmony.hookRule', label: 'Chord loop rule', kind: 'hookRule' },
  // The song form the chords are made from as the piece plays. Sparse: only on
  // a piece whose chords are made from one; the loop above is what it opens on.
  { path: 'harmony.changes', label: 'Song form', kind: 'json' },
  { path: 'harmony.intro', label: 'Intro', kind: 'json' },
  { path: 'harmony.ending', label: 'Ending', kind: 'json' },
  { path: 'harmony.rhythm', label: 'Harmonic rhythm', kind: 'enum' },
  // Chord length in beats — sparse: absent (bar-level harmony) on every piece
  // that does not ask for it; when present it governs the harmonic rhythm.
  { path: 'harmony.beats', label: 'Chord length in beats', kind: 'number' },
  ...TRACK_ORDER.flatMap(trackFields),
  { path: 'arp.mode', label: 'Arp mode', kind: 'enum' },
  { path: 'arp.pattern', label: 'Arp pattern', kind: 'enum' },
  { path: 'arp.rate', label: 'Arp rate', kind: 'enum' },
  { path: 'arp.octaves', label: 'Arp octaves', kind: 'number' },
  { path: 'arp.steps', label: 'Arp steps', kind: 'json' },
  // v0.0.217: the phase process — percent slower the arp's copy runs. Sparse:
  // absent (no copy) on every piece that does not ask for one.
  { path: 'arp.phase', label: 'Arp phase', kind: 'range' },
  // v0.0.228: the additive process — { every, mode }. Sparse the same way.
  { path: 'arp.additive', label: 'Arp additive', kind: 'json' },
  { path: 'patches', label: 'Patches', kind: 'json' },
  // v0.0.216: the live position (0..1) inside every min-max walk, by the
  // dial's address ('pad.level', 'melody.patch.keys.filter.cutoff'). Engine state rather than
  // params: getRecipe writes it, applyRecipe lands it at the next barline,
  // recipeFromParams never sees it.
  { path: 'walks', label: 'Walk positions', kind: 'json' },
].map(Object.freeze));

/** A dotted path read out of a plain object tree; undefined for anything absent. */
function getPath(obj, path) {
  let node = obj;
  for (const part of path.split('.')) {
    if (node === null || typeof node !== 'object') return undefined;
    node = node[part];
  }
  return node;
}

/** A dotted path written into a plain object tree, building the nodes it needs. */
function setPath(obj, path, value) {
  const parts = path.split('.');
  let node = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    const part = parts[i];
    if (!node[part] || typeof node[part] !== 'object') node[part] = {};
    node = node[part];
  }
  node[parts[parts.length - 1]] = value;
}

const cloneValue = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

/**
 * A track's `sequencers` list, reduced to what the recipe names — mode, the
 * transition weights, the step grid, and `hand` when a person wrote it. The
 * WEIGHTS were left out until the kit's tab rules shipped: they are what the
 * variant rule's null chance ("the tabs' own weights decide") points at, so
 * a recipe that names that rule must carry the odds it names — a kit's fill
 * visit rate, a groove's alternate bar.
 */
function liftSequencers(list) {
  if (!Array.isArray(list)) return undefined;
  return list.map((sequencer) => {
    const lifted = { mode: sequencer.mode, weights: cloneValue(sequencer.weights), steps: cloneValue(sequencer.steps) };
    if (sequencer.hand === true) lifted.hand = true;
    return lifted;
  });
}

/**
 * The recipe of a params object: RECIPE_FIELDS walked in canonical order, each
 * field's value copied from `params` at its path and written into the recipe
 * at the SAME path — a recipe is therefore shaped exactly like a params
 * partial, and `applyRecipe` can hand one straight to `setParams`. A field
 * absent from `params` (an untuned track's dissonance, a track with no voice
 * rule set) is left out rather than written as null or a default: the recipe
 * only ever says what the piece actually decided.
 */
export function recipeFromParams(params) {
  const recipe = {};
  for (const row of RECIPE_FIELDS) {
    const value = getPath(params, row.path);
    if (value === undefined) continue;
    const lifted = row.kind === 'sequencers' ? liftSequencers(value) : cloneValue(value);
    if (lifted === undefined) continue;
    setPath(recipe, row.path, lifted);
  }
  return recipe;
}

// ---------------------------------------------------------------------------
// Text form — one line per field, in RECIPE_FIELDS order. Round-trip is the
// contract: recipeFromText(recipeToText(r)) must deep-equal r for every
// recipe recipeFromParams can produce, which is what tests/recipe-roundtrip.mjs
// pins for three compiled genres.
// ---------------------------------------------------------------------------

/** bpm and reverbTail print their unit; every other number is bare. */
const NUMBER_UNIT = Object.freeze({ bpm: 'bpm', reverbTail: 's' });

function formatNumber(path, value) {
  const unit = NUMBER_UNIT[path];
  return unit ? `${value} ${unit}` : String(value);
}

/** parseFloat tolerates ("96 bpm" → 96) a unit this same file appended. */
function parseNumberText(text) {
  return parseFloat(text.trim());
}

/** enum values are the engine's own strings, except harmony.rhythm's bar counts. */
const INTEGER_TEXT = /^-?\d+(?:\.\d+)?$/;
function parseEnumText(text) {
  const trimmed = text.trim();
  return INTEGER_TEXT.test(trimmed) ? Number(trimmed) : trimmed;
}

/** RangeValue: a plain number, a {min,max} span, or null ("follows the macro"). */
function formatRange(value) {
  if (value === null) return 'auto';
  if (value && typeof value === 'object') return `${value.min} to ${value.max}`;
  return String(value);
}

function parseRangeText(text) {
  const trimmed = text.trim();
  if (trimmed === 'auto') return null;
  const sep = trimmed.indexOf(' to ');
  if (sep === -1) return Number(trimmed);
  return {
    min: Number(trimmed.slice(0, sep)),
    max: Number(trimmed.slice(sep + 4)),
  };
}

/**
 * The voice rule as a sentence: "chance <n|hold> when <bar|section|piece>
 * order <weight|turn|other> pool <id:weight,...|empty>", or "none" when the track
 * carries no rule at all (the pre-v0.0.195 wander/blend, unaffected).
 */
function formatVoiceRule(rule) {
  if (!rule) return 'none';
  const chance = rule.chance === null ? 'hold' : String(rule.chance);
  const pool = rule.pool && rule.pool.length
    ? rule.pool.map((entry) => `${entry.id}:${entry.weight}`).join(',')
    : 'empty';
  return `chance ${chance} when ${rule.when} order ${rule.order} pool ${pool}`;
}

const VOICE_RULE_TEXT = /^chance (\S+) when (\S+) order (\S+) pool (.+)$/;

function parseVoiceRuleText(text) {
  const trimmed = text.trim();
  if (trimmed === 'none') return null;
  const match = VOICE_RULE_TEXT.exec(trimmed);
  if (!match) throw new Error(`recipeFromText: unreadable voice rule "${text}"`);
  const [, chanceText, when, order, poolText] = match;
  const pool = poolText === 'empty' ? [] : poolText.split(',').map((entry) => {
    const at = entry.lastIndexOf(':');
    return { id: entry.slice(0, at), weight: Number(entry.slice(at + 1)) };
  });
  return { chance: chanceText === 'hold' ? null : Number(chanceText), when, order, pool };
}

/**
 * v0.0.203: one groove as "feel/articulation/anchor/cells", cells joined by
 * "+" ("none" for an empty list); a field the groove leaves to the engine is
 * "-". So "mixed/longShort/kick/and+push", or "held/-/-/-".
 */
function formatGroove(choice) {
  const field = (value) => (value === undefined ? '-' : value);
  const cells = choice.cells === undefined ? '-' : choice.cells.length ? choice.cells.join('+') : 'none';
  return [field(choice.feel), field(choice.articulation), field(choice.anchor), cells].join('/');
}

function parseGroove(text) {
  const parts = text.split('/');
  if (parts.length !== 4) throw new Error(`recipeFromText: unreadable groove "${text}"`);
  const [feel, articulation, anchor, cells] = parts;
  const out = {};
  if (feel !== '-') out.feel = feel;
  if (articulation !== '-') out.articulation = articulation;
  if (anchor !== '-') out.anchor = anchor;
  if (cells !== '-') out.cells = cells === 'none' ? [] : cells.split('+');
  return out;
}

/**
 * The groove rule as a sentence: "now <groove|drawn> chance <n|auto> when
 * <bar|section|piece> order <weight|turn> pool <groove:weight,...|empty>".
 * Chance "auto" is the engine's own law (null): redrawn at every restatement.
 */
function formatGrooveRule(rule) {
  if (!rule) return 'none';
  const now = rule.now ? formatGroove(rule.now) : 'drawn';
  const chance = rule.chance === null ? 'auto' : String(rule.chance);
  const pool = rule.pool && rule.pool.length
    ? rule.pool.map((entry) => `${formatGroove(entry)}:${entry.weight}`).join(',')
    : 'empty';
  return `now ${now} chance ${chance} when ${rule.when} order ${rule.order} pool ${pool}`;
}

const GROOVE_RULE_TEXT = /^now (\S+) chance (\S+) when (\S+) order (\S+) pool (.+)$/;

function parseGrooveRuleText(text) {
  const trimmed = text.trim();
  if (trimmed === 'none') return null;
  const match = GROOVE_RULE_TEXT.exec(trimmed);
  if (!match) throw new Error(`recipeFromText: unreadable groove rule "${text}"`);
  const [, nowText, chanceText, when, order, poolText] = match;
  const rule = {};
  if (nowText !== 'drawn') rule.now = parseGroove(nowText);
  rule.chance = chanceText === 'auto' ? null : Number(chanceText);
  rule.when = when;
  rule.pool = poolText === 'empty' ? [] : poolText.split(',').map((entry) => {
    const at = entry.lastIndexOf(':');
    return { ...parseGroove(entry.slice(0, at)), weight: Number(entry.slice(at + 1)) };
  });
  rule.order = order;
  return rule;
}

/**
 * A kit tab rule as a sentence: "chance <n|weights> when <bar|section|piece>
 * order <weight|turn> pool <tab:weight,...|empty>", tabs counted from 1 as
 * the grid's tab strip numbers them. "chance weights" is the variant rule's
 * null: the tabs' own Shuffle weights (or In order chain) decide each bar.
 */
function formatTabRule(rule) {
  if (!rule) return 'none';
  const chance = rule.chance === null ? 'weights' : String(rule.chance);
  const pool = rule.pool && rule.pool.length
    ? rule.pool.map((entry) => `${entry.tab + 1}:${entry.weight}`).join(',')
    : 'empty';
  return `chance ${chance} when ${rule.when} order ${rule.order} pool ${pool}`;
}

function parseTabRuleText(text) {
  const trimmed = text.trim();
  if (trimmed === 'none') return null;
  const match = VOICE_RULE_TEXT.exec(trimmed);
  if (!match) throw new Error(`recipeFromText: unreadable tab rule "${text}"`);
  const [, chanceText, when, order, poolText] = match;
  const pool = poolText === 'empty' ? [] : poolText.split(',').map((entry) => {
    const at = entry.lastIndexOf(':');
    return { tab: Number(entry.slice(0, at)) - 1, weight: Number(entry.slice(at + 1)) };
  });
  return { chance: chanceText === 'weights' ? null : Number(chanceText), when, pool, order };
}

/**
 * A hook voicing as words a person can write with a pen: one token per slot,
 * the inversion (root, 1st, 2nd) and a colour mark — "+" one step wider than
 * the piece, "-" one narrower, nothing for as the piece plays it. So
 * "root 1st+ 2nd- root".
 */
const INVERSION_WORDS = Object.freeze(['root', '1st', '2nd']);
const VOICING_TOKEN = /^(root|1st|2nd)([+-]?)$/;

function formatVoicing(voicing) {
  return voicing.map((slot) => {
    const mark = slot.extension > 0 ? '+' : slot.extension < 0 ? '-' : '';
    return `${INVERSION_WORDS[slot.inversion] ?? 'root'}${mark}`;
  }).join(' ');
}

function parseVoicingText(text) {
  return text.trim().split(/\s+/).map((token) => {
    const match = VOICING_TOKEN.exec(token);
    if (!match) throw new Error(`recipeFromText: unreadable chord voicing "${text}"`);
    return {
      inversion: INVERSION_WORDS.indexOf(match[1]),
      extension: match[2] === '+' ? 1 : match[2] === '-' ? -1 : 0,
    };
  });
}

/**
 * The chord loop rule as a sentence: "chance <n|auto> when <pass|section|
 * piece> order <weight|turn> pool <voicing xW; ...|empty>". auto is a null
 * chance — the loop moves as Repetition says, the pre-rule law.
 */
function formatHookRule(rule) {
  if (!rule) return 'none';
  const chance = rule.chance === null ? 'auto' : String(rule.chance);
  const pool = rule.pool && rule.pool.length
    ? rule.pool.map((entry) => `${formatVoicing(entry.voicing)} x${entry.weight}`).join('; ')
    : 'empty';
  return `chance ${chance} when ${rule.when} order ${rule.order} pool ${pool}`;
}

const HOOK_RULE_TEXT = /^chance (\S+) when (\S+) order (\S+) pool (.+)$/;

function parseHookRuleText(text) {
  const trimmed = text.trim();
  if (trimmed === 'none') return null;
  const match = HOOK_RULE_TEXT.exec(trimmed);
  if (!match) throw new Error(`recipeFromText: unreadable chord loop rule "${text}"`);
  const [, chanceText, when, order, poolText] = match;
  const pool = poolText === 'empty' ? [] : poolText.split('; ').map((entry) => {
    const at = entry.lastIndexOf(' x');
    return { voicing: parseVoicingText(entry.slice(0, at)), weight: Number(entry.slice(at + 2)) };
  });
  return { chance: chanceText === 'auto' ? null : Number(chanceText), when, order, pool };
}

/**
 * A motif as a line a person can write with a pen: "<shape> steps 0,1,2,4
 * beats 0,1,2,3 lengths 1,1,1,1" — steps are scale steps from the chord root,
 * beats the onsets in the bar, lengths in beats. "none" is no cell.
 */
function formatMotif(cell) {
  if (!cell) return 'none';
  const list = (values) => values.map(String).join(',');
  return `${cell.shape} steps ${list(cell.steps)} beats ${list(cell.beats)} lengths ${list(cell.lengths)}`;
}

const MOTIF_TEXT = /^(\S+) steps (\S+) beats (\S+) lengths (\S+)$/;

function parseMotifText(text) {
  const trimmed = text.trim();
  if (trimmed === 'none') return null;
  const match = MOTIF_TEXT.exec(trimmed);
  if (!match) throw new Error(`recipeFromText: unreadable motif "${text}"`);
  const numbers = (list) => list.split(',').map(Number);
  return { steps: numbers(match[2]), beats: numbers(match[3]), lengths: numbers(match[4]), shape: match[1] };
}

/**
 * The motif rule as a sentence: "chance <n|auto> when <phrase|section|piece>
 * order <weight|turn> pool <op:weight,...|empty|auto>". Chance auto is the old
 * law; pool auto is the engine's own mix of developments.
 */
function formatMotifRule(rule) {
  if (!rule) return 'none';
  const chance = rule.chance === null ? 'auto' : String(rule.chance);
  const pool = rule.pool === null ? 'auto'
    : rule.pool.length ? rule.pool.map((entry) => `${entry.id}:${entry.weight}`).join(',') : 'empty';
  return `chance ${chance} when ${rule.when} order ${rule.order} pool ${pool}`;
}

function parseMotifRuleText(text) {
  const trimmed = text.trim();
  if (trimmed === 'none') return null;
  const match = VOICE_RULE_TEXT.exec(trimmed);
  if (!match) throw new Error(`recipeFromText: unreadable motif rule "${text}"`);
  const [, chanceText, when, order, poolText] = match;
  const pool = poolText === 'auto' ? null : poolText === 'empty' ? [] : poolText.split(',').map((entry) => {
    const at = entry.lastIndexOf(':');
    return { id: entry.slice(0, at), weight: Number(entry.slice(at + 1)) };
  });
  return { chance: chanceText === 'auto' ? null : Number(chanceText), when, pool, order };
}

function formatValue(row, value) {
  switch (row.kind) {
    case 'number': return formatNumber(row.path, value);
    case 'enum': return String(value);
    case 'range': return formatRange(value);
    case 'voiceRule': return formatVoiceRule(value);
    case 'grooveRule': return formatGrooveRule(value);
    case 'tabRule': return formatTabRule(value);
    case 'voicing': return formatVoicing(value);
    case 'hookRule': return formatHookRule(value);
    case 'motif': return formatMotif(value);
    case 'motifRule': return formatMotifRule(value);
    // 'sequencers' and 'json': structured data too shapeless for prose — a
    // person reads it as a data line, the way they would in a JSON preset.
    default: return JSON.stringify(value);
  }
}

function parseValue(row, text) {
  switch (row.kind) {
    case 'number': return parseNumberText(text);
    case 'enum': return parseEnumText(text);
    case 'range': return parseRangeText(text);
    case 'voiceRule': return parseVoiceRuleText(text);
    case 'grooveRule': return parseGrooveRuleText(text);
    case 'tabRule': return parseTabRuleText(text);
    case 'voicing': return parseVoicingText(text);
    case 'hookRule': return parseHookRuleText(text);
    case 'motif': return parseMotifText(text);
    case 'motifRule': return parseMotifRuleText(text);
    default: return JSON.parse(text);
  }
}

/**
 * v0.0.275: the lines a sheet printed before the Randomise row dissolved
 * ("Pad vary pan: 0.45"). Read, never written: they land at the old
 * `vary.*` path, and the engine's sanitiser folds that into the new dials —
 * the same shim every old share link goes through, forever.
 */
const LEGACY_ROWS = Object.freeze(TRACK_ORDER.flatMap((track) => VARY_ASPECTS.map((aspect) => Object.freeze({
  path: `tracks.${track}.vary.${aspect}`, label: `${trackLabel(track)} vary ${aspect}`, kind: 'range',
}))));

/** The recipe as text: one "Label: value" line per present field, in order. */
export function recipeToText(recipe) {
  const lines = [];
  for (const row of RECIPE_FIELDS) {
    const value = getPath(recipe, row.path);
    if (value === undefined) continue;
    lines.push(`${row.label}: ${formatValue(row, value)}`);
  }
  return lines.join('\n');
}

/**
 * The inverse of recipeToText. Lines are matched by their label, not their
 * position, so reordering or a blank line between them changes nothing; a
 * line naming a label RECIPE_FIELDS does not have is skipped rather than
 * thrown at, which is what lets a person annotate a printed sheet.
 */
export function recipeFromText(text) {
  const byLabel = new Map([...LEGACY_ROWS, ...RECIPE_FIELDS].map((row) => [row.label, row]));
  const recipe = {};
  for (const rawLine of String(text).split('\n')) {
    if (!rawLine.trim()) continue;
    const sep = rawLine.indexOf(': ');
    if (sep === -1) continue;
    const row = byLabel.get(rawLine.slice(0, sep));
    if (!row) continue;
    setPath(recipe, row.path, parseValue(row, rawLine.slice(sep + 2)));
  }
  return recipe;
}
