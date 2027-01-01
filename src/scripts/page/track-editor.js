/**
 * The track editor: the dials of a voice, its step grid, its rules, the voice pool,
 * the sound finder and Match a sample. A part of the generator page
 * (src/pages/index.astro), fetched after the page is usable; `page` is what the page
 * lends it.
 */
import { whyWords } from '../note-words.js';
import * as wordsApi from '../patch-words.js';
import * as finderApi from '../sound-finder.js';
import * as sampleMatchApi from '../sample-match.js';
import { INSTRUMENT_WORDS, patchHint } from '../patch-hints.js';
import { instrumentOf } from '../instrument-dials.js';

/** The two modules as shipped inside this file, for the browser proofs of them. */
export { finderApi as soundFinder, sampleMatchApi as sampleMatch };

const PLUCK_DIALS = [['damping', 'Damping'], ['brightness', 'Brightness'], ['position', 'Position'], ['finger', 'Finger']];
const STRIKE_DIALS = [['vary', 'Vary'], ['bury', 'Bury'], ['buzz', 'Buzz']];
const SQUELCH_DIALS = [['decay', 'Filter decay'], ['accent', 'Accent'], ['steep', 'Steepness']];
/** The sections that say how a string is plucked and a kit is hit. */
const PLAYED_SECTIONS = [['pluck', 'Plucked string', PLUCK_DIALS], ['strike', 'How it is hit', STRIKE_DIALS], ['squelch', 'Squelch', SQUELCH_DIALS]];
/** The drum a dial acts on, as a test of its lane: any kick has a beater, only the snare rattles. */
const ONE_DRUM = { 'strike.bury': (lane) => lane.kind === 'low', 'strike.buzz': (lane) => lane.key === 'mid' };
/**
 * Is `field` drawn for this sound? `lane` is the drum whose tab is open, null
 * on Common. A dial for one drum is on that drum's tab; a track without tabs
 * keeps it on the only page there is.
 */
const drawnFor = (field, track, lane) => !ONE_DRUM[field] || (lane ? ONE_DRUM[field](lane) : track !== 'percussion');

export function createTrackEditor(page) {
  // Never reassigned on the page, so taken once. What the page can reassign is
  // read as page.<name> each time.
  const {
    clamp, isPlainObject, stockPicks, settleStockPick, groupStockVoices, stockVoiceOptions, pctFormat, mapRV,
    voiceBankIds, isOptInVoice, engine, persistSettings, soundingVoice, refreshVoiceSelect, describe,
    engineCaps, mountedRules, ruleLevel, voiceLabel, refreshGrooveUi, sayUnderDials, GROOVE_FEELS,
    GROOVE_ARTICULATIONS, GROOVE_ANCHORS, GROOVE_CELLS, grooveLabel, grooveNowFull, rangeMid, motifNowText,
    cleanMacroPatch, spreadDialsFor, DIAL_WALK_KEY, sanitiseRangeValueIn, walkBays,
    MONO_DEFAULTS, refreshWalkBays, plainFormat, syncScopeControls, syncGridSwing, TRACK_DENSITY_MAX,
    OPT_GRID_TRACKS, pctParse, dialHint, DRIVE_REFUSED_WORDS, driveFormat, registryRowHint, pitchName,
    updateComplexityDisplay, syncTrackOffIndicator, arpStepsPerBar, updateScopeMode, BLOCKS_MODULE,
    isPercussiveTrack, PAID_FEATURES_HIDDEN, laneSlotsForBeats, SEQ_MAX, SEQ_GATE_MIN, SEQ_GATE_MAX,
    PERC_LANE_KINDS, PERC_BUILTIN_LANES, PERC_MAX_LANES, PERC_NEW_LANE_KIND, laneInsertIndex,
    normalisePercLanes, laneListFor, defaultLane, normaliseSequencerList, asHeading, sendPatch, infoButton,
    parseNoteNameToMidi, trackStepBeats, stepsPerBarFor, slotEdgesFor, pulseStartsFor, DEFAULTS,
    ARP_PATTERNS, ARP_PHASE_MAX, ARP_ADDITIVE_MAX, ARP_ADDITIVE_MODES, arpPhaseFormat, arpPhaseHint,
    arpAdditiveFormat, arpAdditiveHint, arpPhaseOf, ARP_ADDITIVE_REFUSED, ARP_ADDITIVE_SHAPE_HINT,
    arpPhaseLabel, arpAdditiveLabel, syncArpUI, isNumberOrRange, SHAPE_NAMES, SHAPE_FROM_STRING, readShape,
    writeShape, OSC_TYPES, FILTER_TYPES, voiceSetOf, trackColourClass, engineWordsFor,
    hasOptGrid, patchFieldName, userVoiceById, PATCH_SECTIONS, FALLBACK_PATCH, deepMerge, stockVoiceKey,
    persistHidden, syncMyVoicesEverywhere, saveAsMyVoice, forgetMyVoice, getVoicesTable, resolveTrackPatch,
    RULE_LEVEL_WORDS, micTakes, SCOPE_FREQ, registerExtras, buildTrackExtras, veMoreOpen,
    setRuleLevel, applyScopeVisibility, openEditors, teardownEditor, scheduleScopeRender, renderVoiceEditor,
    voiceEngineType, isMySavedVoice, patchChanges, describeChange, confirmBackToFactory, resetVoiceToFactory,
    USER_VOICE_VALUE_PREFIX, VOICE_DRAFT_VALUE_PREFIX, rememberFocus, closeBlendEditor,
    renderVoiceEditorIfOpen, revealRuleLayer, highlightTutorialTarget, releaseInfoDock, tutorialPanel,
    tutorialToggle, renderTutorial, adoptEngineRouting, dialName, GLOBAL_DIAL_NAMES, heldSpreads, isHoldValue,
    MODULATOR_NAMES, refreshPatchLists, reportConnections, setHeldSpreads, sourceName, TRACK_PATCH_DIALS,
  } = page;

  // v12: mini waveform glyphs for the shape dials — inline SVG paths on a
  // 24×24 canvas, stroked in currentColor so they pick up the theme's
  // tick/text colour wherever they're placed (ring mark or readout).
  const SHAPE_GLYPH_PATHS = [
    // sine
    '<path d="M1 12 C4 3 8 3 12 12 C16 21 20 21 23 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
    // triangle
    '<path d="M1 12 L6.5 3 L12 12 L17.5 21 L23 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
    // sawtooth — one full cycle: two ramps, each ended by a truly vertical
    // drop (the old path trailed off mid-ramp with no closing edge).
    '<path d="M3 18 L12 6 L12 18 L21 6 L21 18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
    // square — one full cycle: high half, drop, low half, rise. Exactly two
    // verticals (the old path opened on a third, at the left edge).
    '<path d="M3 6 L12 6 L12 18 L21 18 L21 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
  ];

  // v14: what each canonical mark sounds like, shown as an SVG <title> on
  // the mark glyph — a native tooltip that reaches AT as well, and needs no
  // knob.js change (markGlyphs markup is inserted verbatim).
  const SHAPE_MARK_HINTS = [
    'Sine — pure, no harmonics: the softest of the four.',
    'Triangle — odd harmonics, falling away fast: hollow and flute-like.',
    'Sawtooth — every harmonic: bright and brassy, the richest.',
    'Square — odd harmonics only: hollow but strong, clarinet-ish.',
  ];

  function shapeMarkGlyph(index) {
    return `<title>${SHAPE_MARK_HINTS[index]}</title>${SHAPE_GLYPH_PATHS[index]}`;
  }

  // Passed to knob.js's `markGlyphs`: one entry per canonical mark value.
  // The 24×24 paths are centred on the mark by the -12,-12 translate.
  const SHAPE_MARK_GLYPHS = Object.fromEntries(
    [0, 1, 2, 3].map((i) => [
      i,
      `<svg viewBox="0 0 24 24" width="12" height="12" x="-6" y="-6" overflow="visible">${shapeMarkGlyph(i)}</svg>`,
    ])
  );

  // Pan, Timing, Dynamics, Octave wander and Passing notes: the feel row's spreads.
  const panText = (v) => {
    const n = Math.round(clamp(v, -1, 1) * 100);
    return n === 0 ? 'C' : n < 0 ? `L${-n}` : `R${n}`;
  };
  const panParse = (n) => clamp(Math.abs(n) > 1 ? n / 100 : n, -1, 1);
  const timingText = (v) => {
    const ms = Math.round(clamp(v, -1, 1) * 25);
    return ms === 0 ? '0ms' : `${ms > 0 ? '+' : ''}${ms}ms`;
  };
  const timingParse = (n) => clamp(Math.abs(n) > 1 ? n / 25 : n, -1, 1);
  const SPREAD_DIAL_SPECS = {
    pan: {
      label: 'Pan', min: -1, max: 1, step: 0.01, spread: true, format: panText, parse: panParse,
      hint: (name) => `Where ${name} sits, left to right. Drag sideways for a spread: each note lands somewhere between its two ends. At Auto the spread follows this track's Randomness; turn it to set your own, double-click to hand it back.`,
    },
    timing: {
      label: 'Timing', min: -1, max: 1, step: 0.02, spread: true, format: timingText, parse: timingParse,
      hint: (name, track) => (track === 'bass'
        ? `Pushes the bass ahead of the beat or drags it behind, up to 25 ms. Its spread is the pocket: how far the whole line lays back behind the kick, steady all section. At Auto the pocket follows this track's Randomness; double-click to hand it back.`
        : `Pushes ${name} ahead of the beat or drags it behind, up to 25 ms. Drag sideways for a spread: each note lands somewhere inside it, which is the human feel. At Auto the spread follows this track's Randomness; turn it to set your own, double-click to hand it back.`),
    },
    dynamics: {
      label: 'Dynamics', min: 0, max: 1, step: 0.01, spread: false, format: pctFormat, parse: pctParse,
      hint: (name) => `How much ${name}'s loudness breathes: a slow swing of up to 6 dB around its Level, and an accent on every note. At Auto it follows this track's Randomness; turn it to set your own, double-click to hand it back.`,
    },
    octaveWander: {
      label: 'Octave wander', min: 0, max: 1, step: 0.01, spread: false, format: pctFormat, parse: pctParse,
      hint: (name, track) => `How often ${track === 'melody' ? 'a bar of the motif' : 'a note'} jumps an octave up or down. At Auto it follows this track's Randomness; turn it to set your own, double-click to hand it back.`,
    },
    passingNotes: {
      label: 'Passing notes', min: 0, max: 1, step: 0.01, spread: false, format: pctFormat, parse: pctParse, macro: false,
      hint: (name) => `How often a note of ${name} steps to its neighbour in the scale on the way — a passing tone, always in key. Dissonance decides first; this adds in-key steps to the notes it leaves alone. Off at the left.`,
    },
  };

  const SEQ_GATE_DEFAULT = 0.9;
  const SEQ_GATE_NUDGE = 0.05;

  // Probability-group dot colours (v13/v14): group id → hue. Deliberately
  // distinct from the six track accents so a group never reads as a track.
  const GROUP_COLOURS = ['#d98324', '#3f8f6d', '#8a5cd6', '#c2456b', '#3f7fbf', '#9a8f2e'];

  function nextLaneId(lanes) {
    const taken = new Set(lanes.map((lane) => lane.id));
    for (let n = lanes.length + 1; ; n++) {
      const id = `lane${n}`;
      if (!taken.has(id)) return id;
    }
  }

  function clampProbWindow(mid, width) {
    let min = mid - width / 2;
    let max = mid + width / 2;
    if (min < 0) {
      max -= min;
      min = 0;
    }
    if (max > 1) {
      min -= max - 1;
      max = 1;
    }
    return { min: clamp(min, 0, 1), max: clamp(max, 0, 1) };
  }

  /** Move a prob RangeValue's midpoint to `mid`, keeping its width; a
   * plain number just becomes `mid`. */
  function shiftRangeMid(v, mid) {
    mid = clamp(mid, 0, 1);
    if (!isPlainObject(v)) return mid;
    const width = clamp(v.max - v.min, 0, 1);
    return clampProbWindow(mid, width);
  }

  /** Widen/narrow a prob RangeValue by `delta` around its current
   * midpoint (splitting a plain number into a range on first widen);
   * narrowing to ~0 collapses back to a plain number. */
  function resizeRangeWidth(v, delta) {
    const isRange = isPlainObject(v);
    const width = isRange ? clamp(v.max - v.min, 0, 1) : 0;
    const mid = isRange ? clamp((v.min + v.max) / 2, 0, 1) : clamp(v, 0, 1);
    const nextWidth = clamp(width + delta, 0, 1);
    if (nextWidth <= 0.001) return mid;
    return clampProbWindow(mid, nextWidth);
  }

  function logToValue(t, min, max) {
    return min * Math.pow(max / min, t);
  }
  function valueToLog(v, min, max) {
    return Math.log(v / min) / Math.log(max / min);
  }

  const SHAPE_LABELS = ['Sine', 'Tri', 'Saw', 'Sq'];

  // ---- v14 live mini-waveform readout ---------------------------------
  // The shape dials used to print "Saw~Sq" and a pair of static icons. The
  // readout is now a tiny trace of the ACTUAL interpolated wave: the four
  // canonical shapes are crossfaded sample-by-sample, which is exactly
  // linear interpolation of their Fourier coefficients (the engine's own
  // morph), so what you see is the wave you get. Redrawn only when the
  // value changes — knob.js calls `glyph` from updateView, never on a timer.
  function canonicalWave(kind, phase) {
    switch (kind) {
      case 0:
        return Math.sin(2 * Math.PI * phase);
      case 1:
        // 0 at phase 0, +1 at a quarter, -1 at three quarters — in phase
        // with the sine above, so a morph between them never lurches.
        return 4 * Math.abs(phase - Math.floor(phase + 0.75) + 0.25) - 1;
      case 2:
        return 2 * (phase - Math.floor(phase + 0.5));
      default:
        return phase < 0.5 ? 1 : -1;
    }
  }

  function morphedWave(shape, phase) {
    const c = clamp(shape, 0, 3);
    const lo = Math.floor(c);
    const hi = Math.min(3, lo + 1);
    const t = c - lo;
    return canonicalWave(lo, phase) * (1 - t) + canonicalWave(hi, phase) * t;
  }

  const WAVE_W = 46;
  const WAVE_H = 18;
  const WAVE_SAMPLES = 64;

  function shapeGlyph(v) {
    const points = [];
    for (let i = 0; i <= WAVE_SAMPLES; i++) {
      const phase = i / WAVE_SAMPLES;
      const y = WAVE_H / 2 - morphedWave(v, phase) * (WAVE_H / 2 - 1.5);
      points.push(`${((phase * WAVE_W).toFixed(1))},${y.toFixed(1)}`);
    }
    return (
      `<svg class="wave-readout" viewBox="0 0 ${WAVE_W} ${WAVE_H}" width="${WAVE_W}" height="${WAVE_H}" aria-hidden="true">` +
      `<polyline points="${points.join(' ')}" fill="none" stroke="currentColor" stroke-width="1.5" ` +
      'stroke-linejoin="round" stroke-linecap="round"/></svg>'
    );
  }

  // ---- v12/v18 detune dial --------------------------------------------
  // Bipolar where the registry row's floor is below zero (phase 2c: both
  // editors read the dial's ends straight off registryDial('source.detune'),
  // so the dial and the sanitiser cannot disagree), with a centre detent so
  // "in tune" is findable by feel.
  const DETUNE_DETENT = 1; // cents swallowed either side of zero

  function detuneFormat(v, bipolar) {
    const n = Math.round(v);
    if (!bipolar) return `${n} ct`;
    if (n === 0) return 'In tune';
    return `${n > 0 ? '+' : ''}${n} ct`;
  }

  function pickStockVoice(track, voice) {
    const select = document.getElementById(`track-voice-${track}`);
    if (!select || select.value === voice) return Promise.resolve(true);
    settleStockPick(track, false);
    return new Promise((resolve) => {
      stockPicks.set(track, resolve);
      revealStockVoice(track, voice);
      select.value = voice;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
  }

  /** Step 3: a hidden stock voice back in its picker, for code that picks it by value (the sound finder). */
  function revealStockVoice(track, voiceId) {
    const select = document.getElementById(`track-voice-${track}`);
    if (!select) return;
    const option = stockVoiceOptions(select).find((entry) => entry.value === voiceId);
    // Appended for the pick; the refresh the pick triggers puts it back in bank order.
    if (option && !option.isConnected) groupStockVoices(select).append(option);
  }

  // The last match's line per track, so the editor rebuild that applying
  // a match causes does not fold its own answer away.
  const lastSampleMatch = new Map();
  // The match RUNNING on each track, if any. It belongs to the track, not
  // to the editor that started it: an editor is rebuilt by closing and
  // reopening it (or by a voice change), and a match held in the old
  // editor's DOM carried on with no Stop while the new editor let a
  // second one start alongside. Closing the editor does NOT cancel it —
  // the search runs to its end (or until Stop) and the editor shows its
  // progress and its Stop again on reopen. Each build registers its
  // answer line and buttons as the run's `ui`, so progress always lands
  // in the editor on screen.
  const sampleMatchRuns = new Map();

  const KIT_TAB_BAY_NOTE = ' On a kit sound\u2019s tab, every sound with a value of its own on this dial moves together.';

  // Vary knobs run on a 22-position scale: raw 0 is the Auto detent
  // (null — "follows Randomness"); raw 1–21 map to explicit 0–100%.
  // v16: vary aspects are rangeable (v7 list; the engine walks vary.* per
  // bar exactly as it walks randomness), so raw may arrive as {min,max}.
  // The Auto detent is a SINGLE-value state only — a range always spans
  // explicit percentages, so its min thumb floors at raw 1, and a range
  // that collapses onto the detent reads as Auto again.
  const varyPct = (raw) => clamp((Math.round(raw) - 1) / 20, 0, 1);
  // v0.0.55: the detent reads "Auto", not "Auto (follows Randomness)".
  // Measured collision, not a judgement call: the readout box is centred
  // on its cell with `overflow: visible` (the deliberate v18 rule that
  // lets a long value bleed into a gutter instead of pushing the faces out
  // of line), the parenthetical rendered 148px wide, and `.vary-knob`
  // cells are 84px on a 92px pitch — so each of the four captions was
  // painted 56px over both neighbours and the row read as one smear. What
  // it follows is already the first thing the dial's own tooltip says.
  const varyFormat = (raw) =>
    Math.round(raw) <= 0 ? 'Auto' : pctFormat(varyPct(raw));
  const varyRawNumber = (v) => (v === null ? 0 : 1 + Math.round(clamp(v, 0, 1) * 20));
  const varyRawFromValue = (v) => (isPlainObject(v) ? mapRV(v, varyRawNumber) : varyRawNumber(v));
  const varyValueFromRaw = (raw) => {
    if (isPlainObject(raw)) {
      if (Math.round(raw.max) <= 0) return null;
      return { min: varyPct(Math.max(1, raw.min)), max: varyPct(raw.max) };
    }
    return Math.round(raw) <= 0 ? null : varyPct(raw);
  };

  /** The rule this track would have: its own, or one made from the legacy blend or the bank. Pure. */
  function deriveVoiceRule(track) {
    const t = page.settings.tracks[track];
    if (isPlainObject(t.voiceRule)) return structuredClone(t.voiceRule);
    const weights = isPlainObject(t.voiceWeights) ? t.voiceWeights : null;
    const pool = weights
      ? Object.entries(weights).filter(([, w]) => w > 0).map(([id, w]) => ({ id, weight: w }))
      : voiceBankIds(track).filter((id) => id === t.voice || !isOptInVoice(track, id))
        .map((id) => ({ id, weight: 1 }));
    return { chance: weights ? 1 : null, when: weights ? 'section' : 'bar', pool, order: 'weight' };
  }

  /** The track's voice rule, written into settings if it had none (the blend it replaces is dropped). */
  function ensureVoiceRule(track) {
    const t = page.settings.tracks[track];
    if (!isPlainObject(t.voiceRule)) {
      t.voiceRule = deriveVoiceRule(track);
      delete t.voiceWeights;
    }
    return t.voiceRule;
  }

  function commitVoiceRule(track) {
    const rule = page.settings.tracks[track].voiceRule;
    engine.setParams({ tracks: { [track]: { voiceRule: isPlainObject(rule) ? structuredClone(rule) : null, voiceWeights: null } } });
    persistSettings();
    soundingVoice.delete(track);
    refreshVoiceSelect(track);
  }

  /** The When selector and the Pool button, beside the Voice chance knob. */
  function appendVoiceRuleControls(cells, track) {
    const wrap = document.createElement('div');
    wrap.className = 'vary-knob voice-rule-controls';
    const when = document.createElement('select');
    when.className = 'genre-select voice-rule-when';
    when.id = `voice-rule-when-${track}`;
    when.setAttribute('aria-label', `${page.TRACK_LABELS[track]} voice chance: when`);
    for (const [value, text] of [['bar', 'each bar'], ['section', 'each section'], ['piece', 'each piece']]) {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = text;
      when.append(option);
    }
    const stored = page.settings.tracks[track].voiceRule;
    when.value = isPlainObject(stored) ? stored.when : 'bar';
    when.addEventListener('change', () => {
      ensureVoiceRule(track).when = when.value;
      commitVoiceRule(track);
    });
    describe(when, 'When the voice may be redrawn: at every bar, at every new section, or once per piece.');
    const pool = document.createElement('button');
    pool.type = 'button';
    pool.className = 'secondary-button voice-rule-pool';
    pool.id = `voice-rule-pool-${track}`;
    pool.textContent = 'Pool…';
    pool.addEventListener('click', () => openBlendEditor(track));
    describe(pool, 'The voices a redraw may pick from, in order and weighted: add, remove, reorder, and choose by weight or in turn.');
    wrap.append(when, pool);
    cells.append(wrap);
  }

  /**
   * v0.0.196: the voice rule on the primitive — Now is the pick (a press
   * goes to its picker), Chance is the knob the Randomise loop mounts
   * into the slot, When is the primitive's, Pool is summarised with an
   * Edit… that opens the pool editor.
   */
  function buildVoiceRule(container, track) {
    if (!page.ruleApi || !engineCaps.spreads[track]) return null;
    const t = page.settings.tracks[track];
    const derived = deriveVoiceRule(track);
    const stored = isPlainObject(t.voiceRule) ? t.voiceRule : null;
    const row = document.createElement('div');
    row.className = 'vary-row rule-row';
    const handle = page.ruleApi.createRule(row, {
      id: 'voice',
      name: 'Voice',
      level: ruleLevel(),
      describe,
      now: {
        text: voiceLabel(track, t.voice),
        hint: 'The voice playing now — your pick. Press to open the voice list.',
        onOpen: () => {
          // v0.0.205: his report — scrolling a few pixels to the row's
          // picker and focusing it did not read as anything happening.
          // Open the list itself where the browser allows it, and flash
          // the picker so the eye lands on it either way.
          const select = document.getElementById(`track-voice-${track}`);
          if (!select) return;
          try { select.scrollIntoView({ block: 'center' }); } catch {}
          select.focus();
          select.classList.remove('voice-picker-flash');
          void select.offsetWidth;
          select.classList.add('voice-picker-flash');
          try { if (typeof select.showPicker === 'function') select.showPicker(); } catch {}
        },
      },
      chance: {
        when: derived.when,
        whenIds: { select: `voice-rule-when-${track}` },
        onWhen: (value) => {
          ensureVoiceRule(track).when = value;
          commitVoiceRule(track);
        },
      },
      pool: {
        rows: derived.pool,
        order: derived.order,
        labelOf: (id) => voiceLabel(track, id),
        hint: 'The voices a redraw may pick from, in order and weighted: add, remove, reorder, and choose by weight or in turn.',
        ids: { edit: `voice-rule-pool-${track}` },
        onEdit: () => openBlendEditor(track),
      },
    });
    handle.setMark(Boolean(stored));
    container.append(row);
    mountedRules.add(handle, handle.el);
    return handle;
  }

  function ensureGrooveRule() {
    const t = page.settings.tracks.bass;
    if (!isPlainObject(t.grooveRule)) t.grooveRule = { chance: null, when: 'section', pool: [], order: 'weight' };
    if (!Array.isArray(t.grooveRule.pool)) t.grooveRule.pool = [];
    return t.grooveRule;
  }

  function commitGrooveRule() {
    const rule = page.settings.tracks.bass.grooveRule;
    engine.setParams({ tracks: { bass: { grooveRule: isPlainObject(rule) ? structuredClone(rule) : null } } });
    persistSettings();
    refreshGrooveUi();
  }

  function buildGrooveRule(container, track) {
    if (track !== 'bass' || !page.ruleApi || !engineCaps.grooveRule) return null;
    const stored = isPlainObject(page.settings.tracks.bass.grooveRule) ? page.settings.tracks.bass.grooveRule : null;
    const row = document.createElement('div');
    row.className = 'vary-row rule-row groove-rule-row';
    const nowRow = document.createElement('div');
    nowRow.className = 'groove-now';
    const selects = {};
    const handle = page.ruleApi.createRule(row, {
      id: 'groove',
      name: 'Groove',
      level: ruleLevel(),
      describe,
      now: {
        text: grooveLabel(stored && stored.now),
        hint: 'The groove the bass line is playing now: its feel, which notes ring and which clip, what it locks to, and its offbeat figure. Press to pick them.',
        onOpen: () => { try { selects.feel.focus(); } catch {} },
      },
      chance: {
        when: stored ? stored.when : 'section',
        whenIds: { select: 'groove-rule-when' },
        onWhen: (value) => {
          ensureGrooveRule().when = value;
          commitGrooveRule();
        },
      },
      pool: {
        rows: (stored ? stored.pool : []).map((entry) => ({ id: grooveLabel(entry), weight: entry.weight })),
        order: stored ? stored.order : 'weight',
        hint: 'The grooves a redraw may pick from, in order and weighted. Add what plays, reorder, remove, and choose by weight or in turn.',
        ids: { edit: 'groove-rule-pool' },
        onEdit: () => {
          poolPanel.hidden = !poolPanel.hidden;
          if (!poolPanel.hidden) renderPool();
        },
      },
    });

    // -- Now: four pickers. An explicit pick holds (Auto becomes Hold).
    const pickers = [
      ['feel', 'Feel', GROOVE_FEELS, 'How long the notes are: held notes lean into each other, staccato leaves air between them, mixed holds the anchor and clips the offbeats.'],
      ['articulation', 'Lengths', GROOVE_ARTICULATIONS, 'Which notes of the bar ring and which clip, as a cycle: even, long-short, short-long, or hold the first and clip the rest.'],
      ['anchor', 'Anchor', GROOVE_ANCHORS, 'What the line counts from: the kick drum\'s hits when a kit is playing, or its own stride through the beats.'],
      ['cells', 'Offbeat', GROOVE_CELLS, 'The figure hung between the beats, where the fifth and octave live. How many the bar carries still follows Energy; this picks which figure. No offbeat keeps the line on the beats.'],
    ];
    for (const [field, label, options, hint] of pickers) {
      const select = document.createElement('select');
      select.className = 'genre-select groove-now-select';
      select.id = `groove-now-${field}`;
      select.setAttribute('aria-label', `Groove ${label.toLowerCase()}`);
      for (const [value, text] of options) {
        const option = document.createElement('option');
        option.value = value;
        option.textContent = text;
        select.append(option);
      }
      describe(select, hint);
      select.addEventListener('change', () => {
        const rule = ensureGrooveRule();
        const now = grooveNowFull();
        if (field === 'cells') now.cells = select.value === 'none' ? [] : [select.value];
        else now[field] = select.value;
        rule.now = now;
        if (rule.chance === null) rule.chance = 0;
        if (page.grooveUi && page.grooveUi.chanceKnob && typeof page.grooveUi.chanceKnob.set === 'function') {
          try { page.grooveUi.chanceKnob.set(grooveChanceRaw(rule.chance)); } catch {}
        }
        commitGrooveRule();
      });
      selects[field] = select;
      nowRow.append(select);
    }
    handle.el.querySelector('.rule-now')?.append(nowRow);

    // -- Chance: Auto (the engine's own law) at the left detent, then Hold, then 5..100 %.
    const grooveChanceRaw = (chance) => (chance === null || chance === undefined ? 0 : 1 + Math.round(clamp(chance, 0, 1) * 20));
    const grooveChanceFromRaw = (raw) => (Math.round(raw) <= 0 ? null : (Math.round(raw) - 1) / 20);
    const grooveChanceFormat = (raw) => (Math.round(raw) <= 0 ? 'Auto' : Math.round(raw) === 1 ? 'Hold' : `${(Math.round(raw) - 1) * 5}%`);
    let chanceKnob = null;
    if (page.knobApi) {
      const cell = document.createElement('div');
      cell.className = 'vary-knob';
      handle.chanceSlot.append(cell);
      try {
        chanceKnob = page.knobApi.createKnob(cell, {
          label: 'Groove chance',
          min: 0,
          max: 21,
          step: 1,
          value: grooveChanceRaw(stored ? stored.chance : null),
          marks: [0],
          format: grooveChanceFormat,
          // Single-valued, for Loop chance's reason (docs/engine-v2-contract.md,
          // the bass groove as a rule): Chance is already a probability
          // rolled afresh at every When, and its left end is two named
          // positions (Auto, Hold). It used to take the sideways drag and
          // hand the engine NaN, which the sanitiser read as Auto.
          allowRange: false,
          onRangeRefused: () =>
            sayUnderDials(
              'Groove chance holds one value \u2014 it is already a chance, rolled afresh at every When, ' +
                'so the groove moves unevenly on its own. Drag it up or down to set how often the bass changes groove.',
              undefined,
              { hold: true }
            ),
          defaultValue: 0,
          onInput: (v) => {
            const rule = ensureGrooveRule();
            rule.chance = grooveChanceFromRaw(v);
            // Hold or any number keeps what you hear: write it down as Now.
            if (rule.chance !== null && !isPlainObject(rule.now)) rule.now = grooveNowFull();
            commitGrooveRule();
          },
        });
        describe(chanceKnob.el, 'Chance: how likely the bass is to move to another groove from its pool, at each bar, section or piece (the When beside it). Hold keeps the groove you hear for good; at the left detent, Auto, the app redraws it whenever a section or the energy moves. It holds one value rather than a range: it is already a chance, rolled afresh each time.');
      } catch {
        cell.remove();
      }
    }

    // -- Pool: an inline list — add what plays, reorder, remove, by weight or in turn.
    const poolPanel = document.createElement('div');
    poolPanel.className = 'groove-pool';
    poolPanel.id = 'groove-pool-panel';
    poolPanel.hidden = true;
    const poolList = document.createElement('div');
    poolList.className = 'blend-rows';
    poolPanel.append(poolList);
    function renderPool() {
      if (poolPanel.hidden) return;
      const rule = isPlainObject(page.settings.tracks.bass.grooveRule) ? page.settings.tracks.bass.grooveRule : null;
      const rows = rule ? rule.pool : [];
      poolList.innerHTML = '';
      if (!rows.length) {
        const empty = document.createElement('p');
        empty.className = 'hint';
        empty.textContent = 'Empty: a redraw has nothing to move to, so the groove holds.';
        poolList.append(empty);
      }
      rows.forEach((entry, index) => {
        const line = document.createElement('div');
        line.className = 'blend-row groove-pool-row';
        const name = document.createElement('span');
        name.textContent = grooveLabel(entry);
        const weight = document.createElement('input');
        weight.type = 'number';
        weight.min = '1';
        weight.max = '10';
        weight.step = '1';
        weight.value = String(clamp(Math.round(entry.weight), 1, 10));
        weight.setAttribute('aria-label', `Weight of ${grooveLabel(entry)}`);
        weight.hidden = rule.order === 'turn';
        weight.addEventListener('change', () => {
          entry.weight = clamp(Math.round(Number(weight.value) || 1), 1, 10);
          commitGrooveRule();
        });
        const move = (to) => { rows.splice(to, 0, rows.splice(index, 1)[0]); commitGrooveRule(); };
        const up = document.createElement('button');
        up.type = 'button';
        up.className = 'secondary-button blend-move';
        up.textContent = '▲';
        up.disabled = index === 0;
        up.setAttribute('aria-label', `Move ${grooveLabel(entry)} up`);
        up.addEventListener('click', () => move(index - 1));
        const down = document.createElement('button');
        down.type = 'button';
        down.className = 'secondary-button blend-move';
        down.textContent = '▼';
        down.disabled = index === rows.length - 1;
        down.setAttribute('aria-label', `Move ${grooveLabel(entry)} down`);
        down.addEventListener('click', () => move(index + 1));
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'secondary-button blend-remove';
        remove.textContent = '×';
        remove.setAttribute('aria-label', `Remove ${grooveLabel(entry)} from the pool`);
        remove.addEventListener('click', () => { rows.splice(index, 1); commitGrooveRule(); });
        line.append(name, weight, up, down, remove);
        poolList.append(line);
      });
    }
    const poolFoot = document.createElement('div');
    poolFoot.className = 'blend-order groove-pool-foot';
    const addNow = document.createElement('button');
    addNow.type = 'button';
    addNow.className = 'secondary-button';
    addNow.id = 'groove-pool-add';
    addNow.textContent = 'Add what plays';
    describe(addNow, 'Put the groove playing now into the pool, as one more a redraw may pick.');
    addNow.addEventListener('click', () => {
      const rule = ensureGrooveRule();
      if (rule.pool.length >= 16) return;
      rule.pool.push({ ...grooveNowFull(), weight: 1 });
      commitGrooveRule();
    });
    const order = document.createElement('select');
    order.className = 'genre-select';
    order.id = 'groove-pool-order';
    order.setAttribute('aria-label', 'Groove pool: draw order');
    for (const [value, text] of [['weight', 'By weight'], ['turn', 'In turn']]) {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = text;
      order.append(option);
    }
    order.value = stored ? stored.order : 'weight';
    order.addEventListener('change', () => {
      ensureGrooveRule().order = order.value;
      commitGrooveRule();
    });
    poolFoot.append(addNow, order);
    poolPanel.append(poolFoot);
    handle.el.querySelector('.rule-pool')?.after(poolPanel);

    container.append(row);
    mountedRules.add(handle, handle.el);
    page.grooveUi = { handle, selects, chanceKnob, renderPool };
    refreshGrooveUi();
    return handle;
  }

  // ---- the melody's motif as a rule (Reconstructible Ambi4) ----------
  // Now is the cell (shape, steps, rhythm) - pressing it keeps the cell
  // playing as yours and holds it; Chance (with When: phrase, section or
  // piece) is how likely a new cell is drawn; Pool is the developments a
  // bar may make of it, edited in place.
  const MOTIF_OP_LABELS = Object.freeze({
    repeat: 'Repeat', transpose: 'Transpose', displace: 'Displace', invert: 'Invert', retrograde: 'Backwards',
  });
  const MOTIF_OP_IDS = Object.freeze(Object.keys(MOTIF_OP_LABELS));
  const MOTIF_RULE_WHEN = Object.freeze([['phrase', 'each phrase'], ['section', 'each section'], ['piece', 'each piece']]);

  function ensureMotifRule() {
    const t = page.settings.tracks.melody;
    if (!isPlainObject(t.motifRule)) t.motifRule = { chance: null, when: 'section', pool: null, order: 'weight' };
    return t.motifRule;
  }
  function commitMotifRule(extra = {}) {
    const t = page.settings.tracks.melody;
    engine.setParams({ tracks: { melody: {
      motifRule: isPlainObject(t.motifRule) ? structuredClone(t.motifRule) : null, ...extra,
    } } });
    persistSettings();
  }
  /** The engine's own mix at today's Repetition and Complexity, as a starting Pool. */
  function defaultMotifPool() {
    const num = (v, d) => (typeof v === 'number' ? v : isPlainObject(v) ? rangeMid(v) : d);
    const fn = page.engineModule && page.engineModule.defaultMotifOpWeights;
    const rows = typeof fn === 'function'
      ? fn(num(page.settings.repetition, 0.5), num(page.settings.complexity, 0.5))
      : MOTIF_OP_IDS.map((id) => [id, 1]);
    return rows.map(([id, w]) => ({ id, weight: Math.max(0.1, Math.round(w * 10) / 10) }));
  }

  /** Pool, edited in place under the rule: weight 0 leaves an op out, the arrows order them. */
  function toggleMotifPoolEditor(row, handle) {
    const open = row.querySelector('.motif-pool-editor');
    if (open) { open.remove(); return; }
    const rule = ensureMotifRule();
    const start = Array.isArray(rule.pool) ? rule.pool : defaultMotifPool();
    const rows = start.map((entry) => ({ id: entry.id, weight: entry.weight }));
    for (const id of MOTIF_OP_IDS) if (!rows.some((r) => r.id === id)) rows.push({ id, weight: 0 });
    const box = document.createElement('div');
    box.className = 'motif-pool-editor';
    box.id = 'motif-pool-editor';
    const list = document.createElement('div');
    list.className = 'motif-pool-rows';
    const order = document.createElement('select');
    order.className = 'genre-select motif-pool-order';
    order.setAttribute('aria-label', 'Motif pool: how a bar picks');
    for (const [value, text] of [['weight', 'By weight'], ['turn', 'In turn']]) {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = text;
      order.append(option);
    }
    order.value = rule.order === 'turn' ? 'turn' : 'weight';
    describe(order, 'By weight: each bar draws a development, the heavier the likelier. In turn: the bars of a phrase take them in this order, one each.');
    const commit = () => {
      const r = ensureMotifRule();
      r.pool = rows.filter((x) => x.weight > 0).map((x) => ({ id: x.id, weight: x.weight }));
      r.order = order.value;
      commitMotifRule();
      handle.setPool(r.pool, r.order);
      handle.setMark(true);
    };
    const draw = () => {
      list.innerHTML = '';
      rows.forEach((entry, i) => {
        const line = document.createElement('div');
        line.className = 'motif-pool-row';
        line.dataset.op = entry.id;
        const name = document.createElement('span');
        name.textContent = MOTIF_OP_LABELS[entry.id] || entry.id;
        const weight = document.createElement('input');
        weight.type = 'number';
        weight.min = '0';
        weight.max = '10';
        weight.step = '0.1';
        weight.value = String(entry.weight);
        weight.setAttribute('aria-label', `${MOTIF_OP_LABELS[entry.id]} weight (0 leaves it out)`);
        weight.addEventListener('change', () => {
          const w = Number(weight.value);
          entry.weight = Number.isFinite(w) ? clamp(Math.round(w * 10) / 10, 0, 10) : 0;
          commit();
        });
        const up = document.createElement('button');
        up.type = 'button';
        up.className = 'secondary-button';
        up.textContent = '▲';
        up.disabled = i === 0;
        up.setAttribute('aria-label', `Move ${MOTIF_OP_LABELS[entry.id]} up`);
        up.addEventListener('click', () => { [rows[i - 1], rows[i]] = [rows[i], rows[i - 1]]; commit(); draw(); });
        const down = document.createElement('button');
        down.type = 'button';
        down.className = 'secondary-button';
        down.textContent = '▼';
        down.disabled = i === rows.length - 1;
        down.setAttribute('aria-label', `Move ${MOTIF_OP_LABELS[entry.id]} down`);
        down.addEventListener('click', () => { [rows[i + 1], rows[i]] = [rows[i], rows[i + 1]]; commit(); draw(); });
        line.append(name, weight, up, down);
        list.append(line);
      });
    };
    order.addEventListener('change', commit);
    const own = document.createElement('button');
    own.type = 'button';
    own.className = 'secondary-button motif-pool-auto';
    own.textContent = "Engine's own mix";
    describe(own, 'Hand the choice back to the app: Reprise and Complexity decide the mix.');
    own.addEventListener('click', () => {
      const r = ensureMotifRule();
      r.pool = null;
      commitMotifRule();
      handle.setPool(null, r.order);
      box.remove();
    });
    const done = document.createElement('button');
    done.type = 'button';
    done.className = 'secondary-button';
    done.textContent = 'Done';
    done.addEventListener('click', () => box.remove());
    const foot = document.createElement('div');
    foot.className = 'motif-pool-foot';
    foot.append(order, own, done);
    box.append(list, foot);
    draw();
    row.append(box);
  }

  function buildMotifRule(container, knobs) {
    if (!page.ruleApi || !engineCaps.motifRule) return null;
    const t = page.settings.tracks.melody;
    const rule = isPlainObject(t.motifRule) ? t.motifRule : null;
    const row = document.createElement('div');
    row.className = 'vary-row rule-row motif-rule-row';
    let handle = null;
    let chanceKnob = null;
    const keep = () => {
      const mine = page.settings.tracks.melody;
      const live = isPlainObject(page.liveMotif) ? page.liveMotif : isPlainObject(mine.motif) ? mine.motif : null;
      if (!live) { handle.setNow('press Play first'); return; }
      const cell = structuredClone(live);
      mine.motif = cell;
      ensureMotifRule().chance = 0;
      commitMotifRule({ motif: structuredClone(cell) });
      chanceKnob?.set?.(1);
      handle.setMark(true);
      handle.setNow(motifNowText());
    };
    handle = page.ruleApi.createRule(row, {
      id: 'motif',
      name: 'Motif',
      level: ruleLevel(),
      describe,
      now: {
        text: motifNowText(),
        hint: "The melody's idea: the short cell every bar of a phrase develops - its shape, then its steps up or down the scale from the chord's root. Press to keep the cell playing now as yours: the piece opens on it and Chance goes to Hold.",
        onOpen: keep,
      },
      chance: {
        when: rule ? rule.when : 'section',
        whenOptions: MOTIF_RULE_WHEN,
        whenIds: { select: 'motif-rule-when' },
        whenHint: 'When a new cell may be drawn: at the end of every phrase, at the first phrase of each new section, or once per piece (the piece may open on a fresh cell instead of yours).',
        onWhen: (value) => {
          ensureMotifRule().when = value;
          commitMotifRule();
          handle.setMark(true);
        },
      },
      pool: {
        rows: rule ? rule.pool : null,
        order: rule ? rule.order : 'weight',
        labelOf: (id) => MOTIF_OP_LABELS[id] || id,
        words: {
          empty: 'empty - the cell, stated plain every bar',
          auto: "the engine's own mix - Reprise and Complexity decide",
        },
        hint: 'What each bar of a phrase may do with the cell: repeat it, move it onto another chord tone, push it later in the bar, turn it upside down, or run it backwards. The first bar of a phrase always states it plain.',
        ids: { edit: 'motif-rule-pool' },
        onEdit: () => toggleMotifPoolEditor(row, handle),
      },
    });
    handle.setMark(Boolean(rule) || isPlainObject(t.motif));
    const hint = "Chance: how likely the melody is to draw a NEW cell at each phrase, section or piece (the When beside it). 0 reads Hold and keeps the cell for good; at the left detent (Auto) the app decides: a new section brings a new cell, or one it has played before. It holds one value rather than a range: it is already a chance, rolled afresh each time.";
    const onChance = (raw) => {
      const value = varyValueFromRaw(raw);
      ensureMotifRule().chance = value === null ? null : clamp(Number(isPlainObject(value) ? rangeMid(value) : value) || 0, 0, 1);
      commitMotifRule();
      handle.setMark(true);
      handle.setNow(motifNowText());
    };
    const raw = varyRawFromValue(rule ? rule.chance : null);
    if (page.knobApi) {
      const cell = document.createElement('div');
      cell.className = 'vary-knob';
      handle.chanceSlot.append(cell);
      try {
        chanceKnob = page.knobApi.createKnob(cell, {
          label: 'Motif chance',
          min: 0,
          max: 21,
          step: 1,
          value: raw,
          marks: [0],
          format: (v) => (Math.round(v) === 1 ? 'Hold' : varyFormat(v)),
          // Single-valued, for Loop chance's reason (docs/engine-v2-contract.md,
          // the melody's motif as a rule): already a probability rolled at
          // every When, left end named positions. It used to draw a span
          // and quietly store the span's middle.
          allowRange: false,
          onRangeRefused: () =>
            sayUnderDials(
              'Motif chance holds one value \u2014 it is already a chance, rolled afresh at every When, ' +
                'so new cells come unevenly on their own. Drag it up or down to set how often the melody draws a new cell.',
              undefined,
              { hold: true }
            ),
          defaultValue: 0,
          onInput: onChance,
        });
        describe(chanceKnob.el, hint);
        if (knobs) knobs.push(chanceKnob);
      } catch {
        cell.remove();
        chanceKnob = null;
      }
    }
    if (!chanceKnob) {
      const input = document.createElement('input');
      input.type = 'range';
      input.min = '0';
      input.max = '21';
      input.step = '1';
      input.value = String(raw);
      input.setAttribute('aria-label', 'Motif chance');
      input.addEventListener('input', () => onChance(Number(input.value)));
      describe(input, hint);
      handle.chanceSlot.append(input);
      chanceKnob = { set: (v) => { input.value = String(v); } };
    }
    container.append(row);
    mountedRules.add(handle, handle.el);
    return handle;
  }

  /**
   * v0.0.275 (D8): the Randomise row is gone. Four of its dials are
   * ordinary dials in the feel row now (buildSpreadDials, below); the
   * fifth, Voice, was already the voice rule's Chance (v0.0.195), and
   * that is all this builds — the knob, mounted in the rule's Chance slot.
   * Its Auto detent is the voice wander patched to the Randomness macro.
   */
  function buildVoiceChance(container, track, knobs) {
    if (!engineCaps.spreads[track]) return;
    const voiceRule = buildVoiceRule(container, track);
    let cells = null;
    if (!voiceRule) {
      // No rule primitive: the knob and its When / Pool… get a row of
      // their own, labelled for what they are.
      const row = document.createElement('div');
      row.className = 'vary-row voice-chance-row';
      const title = document.createElement('span');
      title.className = 'panel-label';
      title.textContent = 'Voice';
      cells = document.createElement('div');
      cells.className = 'vary-cells';
      row.append(title, cells);
      container.append(row);
    }
    const key = 'voice';
    const label = 'Voice chance';
    {
      const commitVary = (value) => {
        const t = page.settings.tracks[track];
        // Auto (null) is the voice wander patched to Randomness; a number
        // is the wander's own amount, unpatched — exactly vary.voice.
        if (value === null) {
          if (!t.macroPatch.includes('voiceWander')) t.macroPatch = cleanMacroPatch([...t.macroPatch, 'voiceWander']);
        } else {
          t.voiceWander = value;
          t.macroPatch = t.macroPatch.filter((id) => id !== 'voiceWander');
        }
        const partial = { voiceWander: structuredClone(t.voiceWander), macroPatch: t.macroPatch.slice() };
        // v0.0.195: the Voice knob is the voice rule's CHANCE — the first
        // Now / Chance / Pool. Auto (null) follows Randomness at the old
        // wander law; 0 holds the pick for good. The pool, if none was
        // built, is every voice this track can play, in bank order.
        {
          const chance = value === null ? null : (isPlainObject(value) ? rangeMid(value) : value);
          const rule = ensureVoiceRule(track);
          rule.chance = chance === null ? null : clamp(Number(chance) || 0, 0, 1);
          // A Blank slate track has an empty pool: raising Chance on it
          // means "let it move", so the pool is the bank until you edit it.
          if (rule.chance !== 0 && !rule.pool.length) rule.pool = voiceBankIds(track).map((id) => ({ id, weight: 1 }));
          partial.voiceRule = structuredClone(rule);
          refreshVoiceSelect(track);
          if (voiceRule) { voiceRule.setMark(true); voiceRule.setPool(rule.pool, rule.order); }
        }
        engine.setParams({ tracks: { [track]: partial } });
        persistSettings();
      };
      const t = page.settings.tracks[track];
      const stored = isPlainObject(t.voiceRule)
        ? t.voiceRule.chance
        : (t.macroPatch.includes('voiceWander') ? null : t.voiceWander);
      const raw = varyRawFromValue(stored);
      // Which shape the value currently has, so the readout can tell the
      // Auto detent (single mode, raw 0) from a range whose min thumb
      // happens to be sitting at the bottom of the scale (0%).
      let ranged = isPlainObject(stored);
      let built = false;
      // v0.0.196: the voice knob is the rule's Chance layer.
      const parent = voiceRule ? voiceRule.chanceSlot : cells;
      if (page.knobApi) {
        const cell = document.createElement('div');
        cell.className = 'vary-knob';
        parent.append(cell);
        try {
          const handle = page.knobApi.createKnob(cell, {
            label,
            min: 0,
            max: 21,
            step: 1,
            value: raw,
            marks: [0],
            format: (v) => (ranged ? pctFormat(varyPct(Math.max(1, v))) : Math.round(v) === 1 ? 'Hold' : varyFormat(v)),
            allowRange: true,
            // The page's default voice wander is the Auto detent (raw 0):
            // dblclick returns to "follows Randomness".
            defaultValue: 0,
            onInput: (v) => {
              const value = varyValueFromRaw(v);
              const was = ranged;
              ranged = isPlainObject(value);
              // The knob PAINTS before it emits, so a gesture that flips
              // `ranged` was drawn with the old flag: a span double-clicked
              // back to the Auto detent read "0%" over an engine that
              // held Auto (tests/dials-everywhere-drive.mjs, 2026-10-30),
              // and a span dragged shut onto raw 1 read "0%" for Hold.
              // Repaint with the flag the value now has; set() is silent.
              if (was !== ranged) queueMicrotask(() => { try { handle.set(v); } catch {} });
              commitVary(value);
            },
          });
          describe(
            handle.el,
            `Chance: how likely ${page.TRACK_LABELS[track]} is to move to another voice from its pool, at each bar, section or piece (the When beside it). 0 reads Hold and keeps the voice you picked for good; at the left detent it follows this track's Randomness dial.`
          );
          handle.live = (now) => 1 + now.spreads.voiceWander * 20;
          if (knobs) knobs.push(handle);
          built = true;
        } catch {
          cell.remove();
        }
      }
      if (!built) {
        // Slider fallback (no knob.js): single-value only — it shows the
        // midpoint of a loaded range and collapses it on the first edit,
        // the same policy the Level/Randomness fallbacks follow.
        const rawMid = Math.round(rangeMid(raw));
        const wrap = document.createElement('div');
        wrap.className = 'control vary-slider';
        const id = `vary-${track}-${key}`;
        const lrow = document.createElement('div');
        lrow.className = 'control-label-row';
        const lab = document.createElement('label');
        lab.htmlFor = id;
        lab.textContent = label;
        const readout = document.createElement('span');
        readout.className = 'value-readout';
        readout.textContent = varyFormat(rawMid);
        lrow.append(lab, readout);
        const input = document.createElement('input');
        input.type = 'range';
        input.id = id;
        input.min = '0';
        input.max = '21';
        input.step = '1';
        input.value = String(rawMid);
        input.setAttribute('aria-valuetext', varyFormat(rawMid));
        input.addEventListener('input', () => {
          const r = parseInt(input.value, 10) || 0;
          readout.textContent = varyFormat(r);
          input.setAttribute('aria-valuetext', varyFormat(r));
          commitVary(varyValueFromRaw(r));
        });
        wrap.append(lrow, input);
        parent.append(wrap);
      }
      if (!voiceRule) appendVoiceRuleControls(cells, track);
    }
    // v0.0.203: the bass's groove rule sits under its voice rule.
    buildGrooveRule(container, track);
  }

  function buildSpreadDials(row, track, knobs) {
    if (!engineCaps.spreads[track]) return;
    const user = page.USER_TRACK_BY_ID.get(track);
    const dials = spreadDialsFor(track, user ? user.family : null)
      .filter((dial) => dial !== 'passingNotes' || page.TUNED_TRACKS.includes(track) || (user && user.family === 'melodic'));
    for (const dial of dials) buildSpreadDial(row, track, dial, knobs);
  }

  function buildSpreadDial(row, track, dial, knobs) {
    const spec = SPREAD_DIAL_SPECS[dial];
    const name = page.TRACK_LABELS[track] || track;
    const t = page.settings.tracks[track];
    const macroable = spec.macro !== false;
    let patched = macroable && t.macroPatch.includes(dial);
    const stored = () => (dial === 'passingNotes' ? (t.passingNotes ?? 0) : t[dial]);
    // A patched dial shows its own value (Pan's and Timing's centre, a
    // scalar's 0) and reads Auto, never "Auto – Auto".
    const shown = () => {
      const v = stored();
      if (!patched) return v;
      return spec.spread ? (isPlainObject(v) ? (v.min + v.max) / 2 : v) : 0;
    };
    const format = (v) => {
      if (!patched) return spec.format(v);
      return spec.spread && Math.abs(v) >= spec.step / 2 ? `${spec.format(v)} Auto` : 'Auto';
    };
    const commit = () => {
      const partial = dial === 'passingNotes'
        ? { passingNotes: t.passingNotes === undefined ? 0 : structuredClone(t.passingNotes) }
        : { [dial]: structuredClone(t[dial]), macroPatch: t.macroPatch.slice() };
      engine.setParams({ tracks: { [track]: partial } });
      persistSettings();
    };
    let handle = null;
    const refresh = () => { try { handle?.set?.(shown()); } catch {} };
    const onValue = (v) => {
      const value = sanitiseRangeValueIn(v, spec.min, spec.max, 0);
      if (dial === 'passingNotes') {
        if (isPlainObject(value) || value > 0) t.passingNotes = value;
        else delete t.passingNotes;
        commit();
        return;
      }
      // A vertical move on a patched SPREAD dial moves its centre and
      // leaves the spread with Randomness; anything else is the dial's
      // own value now, and unpatches it.
      if (patched && spec.spread && typeof value === 'number') {
        t[dial] = value;
      } else {
        t[dial] = value;
        if (patched) {
          patched = false;
          t.macroPatch = t.macroPatch.filter((id) => id !== dial);
          queueMicrotask(refresh);
        }
      }
      commit();
    };
    const onReset = () => {
      if (!macroable) return;
      t[dial] = 0;
      if (!patched) {
        patched = true;
        t.macroPatch = cleanMacroPatch([...t.macroPatch, dial]);
      }
      commit();
      queueMicrotask(refresh);
    };
    const hint = spec.hint(name, track);
    if (page.knobApi) {
      const cell = document.createElement('div');
      cell.className = `knob-cell spread-dial spread-dial-${dial}`;
      cell.dataset.spreadDial = dial;
      row.append(cell);
      try {
        handle = page.knobApi.createKnob(cell, {
          label: spec.label,
          min: spec.min,
          max: spec.max,
          step: spec.step,
          value: shown(),
          format,
          parse: spec.parse,
          allowRange: true,
          defaultValue: 0,
          onInput: onValue,
          onReset,
          // Pan and Timing scatter per note and walk nothing: no bays.
          bays: spec.spread ? undefined : walkBays(track, DIAL_WALK_KEY[dial]),
        });
        describe(handle.el, hint);
        handle.live = ({ now, spreads }) => (dial in now ? now[dial] : spreads[dial]) ?? null;
        if (knobs) knobs.push(handle);
        return;
      } catch {
        cell.remove();
        handle = null;
      }
    }
    // Slider fallback (no knob.js): single-valued, the midpoint of a span.
    const wrap = document.createElement('div');
    wrap.className = 'control ve-control';
    const id = `spread-${track}-${dial}`;
    const labelRow = document.createElement('div');
    labelRow.className = 'control-label-row';
    const label = document.createElement('label');
    label.htmlFor = id;
    label.textContent = spec.label;
    const readout = document.createElement('span');
    readout.className = 'value-readout';
    readout.textContent = format(rangeMid(shown()));
    labelRow.append(label, readout);
    const input = document.createElement('input');
    input.type = 'range';
    input.id = id;
    input.min = String(spec.min);
    input.max = String(spec.max);
    input.step = String(spec.step);
    input.value = String(rangeMid(shown()));
    // The readout, spoken: a bare range input reads its raw number.
    input.setAttribute('aria-valuetext', readout.textContent);
    input.addEventListener('input', () => {
      const v = parseFloat(input.value);
      onValue(v);
      readout.textContent = format(v);
      input.setAttribute('aria-valuetext', readout.textContent);
    });
    wrap.append(labelRow, input);
    row.append(wrap);
    describe(input, hint);
  }

  // ---- v12 mono + glide (melodic tracks; engine params since v12) -----
  // A monophonic track sounds one note at a time and slurs between them,
  // which is what turns a generative line into something singable. Both
  // params existed engine-side without UI; the toggle and the dial sit in
  // the editor header beside the state lamp, because "one note at a time"
  // is a property of the LINE, not of the patch.
  const MONO_HINT =
    'Poly plays as many notes at once as the part asks for. Mono plays one at a time — each new note ends the one before it, the way a voice or a wind instrument does, which is what turns a generative line into something singable.';
  const GLIDE_HINT =
    'How far each note slides into the next one. Off is a clean step; higher slurs between pitches, and a slurred note still swells or softens to its own loudness. Mono only.';

  // ---- 2026-12-18: the texture's Drifts | Continuous --------------------
  // Energy decides how often the generated texture strikes, so a drifting
  // texture comes and goes, and at the bottom of Energy it was silent more
  // than half the time — Far Rain's rain stopped and started. Continuous
  // is the texture as a BED: it never leaves a gap, and low Energy makes
  // it quieter instead. The same segmented pair as Poly | Mono.
  const TEXTURE_FLOW_HINT =
    'Drifts lets Energy decide how often the texture sounds, so it comes and goes, and at low Energy it is often silent. Continuous keeps it sounding at every Energy, like rain that never stops: lower Energy makes it quieter instead of sparser.';
  function buildTextureFlow(container, track) {
    if (!engineCaps.textureContinuous || !isPlainObject(page.settings.tracks[track])) return;
    const group = document.createElement('div');
    group.className = 'segmented voice-mode texture-flow';
    group.setAttribute('role', 'radiogroup');
    group.setAttribute('aria-label', `${page.TRACK_LABELS[track]} flow`);
    for (const [value, text] of [['drifts', 'Drifts'], ['continuous', 'Continuous']]) {
      const input = document.createElement('input');
      input.type = 'radio';
      input.name = `texture-flow-${track}`;
      input.id = `texture-flow-${track}-${value}`;
      input.value = value;
      input.checked = (page.settings.tracks[track].continuous === true) === (value === 'continuous');
      const label = document.createElement('label');
      label.htmlFor = input.id;
      label.textContent = text;
      input.addEventListener('change', () => {
        if (!input.checked) return;
        const on = value === 'continuous';
        if (on) page.settings.tracks[track].continuous = true;
        else delete page.settings.tracks[track].continuous;
        engine.setParams({ tracks: { [track]: { continuous: on } } });
        persistSettings();
      });
      group.append(input, label);
    }
    container.append(group);
    describe(group, TEXTURE_FLOW_HINT);
  }

  function buildMonoGlide(container, track, knobs) {
    if (!engineCaps.mono[track] && !engineCaps.glide[track]) return;
    if (engineCaps.mono[track]) {
      // v0.0.58: Poly | Mono as a segmented pair, replacing a single
      // button captioned "Mono" and distinguished only by fill-versus-
      // outline. That control could not be read: fill-versus-outline says
      // nothing about which state it is IN as opposed to which state it
      // would put you in, and the caption never changed either way. The
      // same rule as the Universal | Per instrument control — show both
      // options with the current one selected, never one button that
      // states its state and swaps label.
      const group = document.createElement('div');
      group.className = 'segmented voice-mode';
      group.setAttribute('role', 'radiogroup');
      group.setAttribute('aria-label', `${page.TRACK_LABELS[track]} voicing`);
      const radios = [];
      for (const [value, text] of [['poly', 'Poly'], ['mono', 'Mono']]) {
        const input = document.createElement('input');
        input.type = 'radio';
        input.name = `voice-mode-${track}`;
        input.id = `voice-mode-${track}-${value}`;
        input.value = value;
        input.checked = (page.settings.tracks[track].mono === true) === (value === 'mono');
        const label = document.createElement('label');
        label.htmlFor = input.id;
        label.textContent = text;
        input.addEventListener('change', () => {
          if (!input.checked) return;
          const on = value === 'mono';
          page.settings.tracks[track].mono = on;
          engine.setParams({ tracks: { [track]: { mono: on } } });
          persistSettings();
        });
        group.append(input, label);
        radios.push(input);
      }
      container.append(group);
      describe(group, MONO_HINT);
    }
    if (!engineCaps.glide[track]) return;
    // v0.0.74: rangeable. Until this version the engine read glide with
    // numberIn(), so the dial collapsed a span to its midpoint before
    // writing — the engine now walks it, so the span travels whole.
    const commitGlide = (v) => {
      const value = isPlainObject(v)
        ? { min: clamp(v.min, 0, 1), max: clamp(v.max, 0, 1) }
        : clamp(v, 0, 1);
      page.settings.tracks[track].glide = value;
      engine.setParams({ tracks: { [track]: { glide: value } } });
      persistSettings();
    };
    const stored = page.settings.tracks[track].glide ?? 0;
    const value = isPlainObject(stored)
      ? { min: clamp(stored.min, 0, 1), max: clamp(stored.max, 0, 1) }
      : clamp(stored, 0, 1);
    const glideFormat = (v) => (v <= 0.005 ? 'Off' : pctFormat(v));
    if (page.knobApi) {
      const cell = document.createElement('div');
      cell.className = 'glide-knob';
      container.append(cell);
      try {
        const handle = page.knobApi.createKnob(cell, {
          label: 'Glide',
          // v0.0.74: the engine walks it now, so the spread is real. The
          // v0.0.56 opt-out named the engine gap as the reason and the gap
          // is closed — track glide takes a {min,max} exactly as the
          // patch-level glide always did.
          min: 0,
          max: 1,
          value,
          format: glideFormat,
          defaultValue: MONO_DEFAULTS[track].glide,
          onInput: commitGlide,
          bays: walkBays(track, 'glide'),
        });
        describe(handle.el, GLIDE_HINT);
        handle.live = ({ now }) => now.glide;
        if (knobs) knobs.push(handle);
        return;
      } catch {
        cell.remove();
      }
    }
    const wrap = document.createElement('label');
    wrap.className = 'glide-slider';
    const name = document.createElement('span');
    name.className = 'visually-hidden';
    name.textContent = `${page.TRACK_LABELS[track]} glide. ${GLIDE_HINT}`;
    const input = document.createElement('input');
    input.type = 'range';
    input.min = '0';
    input.max = '1';
    input.step = '0.01';
    input.value = String(value);
    input.addEventListener('input', () => commitGlide(parseFloat(input.value)));
    wrap.append(name, input);
    container.append(wrap);
    describe(input, GLIDE_HINT);
  }

  // ---- v21: per-track drift rate --------------------------------------
  // One dial over every RangeValue walk this track owns: at 1 a ranged
  // dial crosses its span at the engine's own ±0.15/bar, at the bottom it
  // creeps. Rendered only where the engine advertises the param.
  const DRIFT_HINT =
    'How fast this track’s min–max dials drift between their two ends. Low is a slow creep; 1 is the normal rate. ' +
    'It holds one value rather than a range: it is the pace every other span walks at.';
  // Said under the dials when a spread gesture reaches Drift rate (CLAUDE.md:
  // a control that cannot do what it advertises says so). Single-valued by
  // contract — docs/engine-v2-contract.md, tracks[t].driftRate.
  const DRIFT_REFUSED_WORDS =
    'Drift rate holds one value \u2014 it is the pace every other min\u2013max dial on this track walks at, ' +
    'so a spread here would be a walk setting its own pace. Drag it up or down for slower or faster drifting.';

  // v26: every feel dial this track owns lands in ONE row (the caller's),
  // so drift rate can never be stranded on a line of its own — the
  // percussion editor's drift/swing pair was the named offender.
  /**
   * v0.0.72 — what a spread DOES between its ends.
   *
   * Owner, asking for the patching system: "so you can have a voice
   * crescendo when you want it to rather than just setting it to be a
   * random volume between min and max." Until now a spread meant exactly
   * one thing — somewhere in here, unpredictably — so a crescendo, one of
   * the most ordinary things a musician asks for, was unreachable.
   *
   * Four words rather than four icons, because the difference between
   * these is a sentence and not a picture, and a row of glyphs for
   * rise/fall/swell would be guessed wrong by everyone.
   */
  const DRIFT_SHAPES = [
    ['drift', 'Drift'],
    ['rise', 'Rise'],
    ['fall', 'Fall'],
    ['swell', 'Swell'],
    // v0.0.136: the modulation graph's first two sources, on every
    // spreadable dial at once.
    ['cycle', 'Cycle (LFO)'],
    ['step', 'Step (hold)'],
  ];
  const DRIFT_SHAPE_HINT =
    'What this track’s min–max dials do between their two ends. Drift wanders between them at random. Rise climbs from the bottom to the top and starts again — a crescendo. Fall is the same going down. Swell goes up and comes back. Cycle is an LFO: a smooth sine between the two ends, over and over, at the Drift rate beside this and the Spread length under more — vibrato, tremolo, a filter breathing. Step holds one random value per pass and jumps to the next, which is a sample-and-hold.';

  function buildDriftShapeControl(container, track) {
    if (!engineCaps.driftShape || !engineCaps.driftShape[track]) return;
    const wrap = document.createElement('label');
    wrap.className = 'drift-shape';
    const name = document.createElement('span');
    name.className = 'block-field-name';
    name.textContent = 'between';
    const select = document.createElement('select');
    select.setAttribute('aria-label', `${page.TRACK_LABELS[track]} spread shape`);
    // Each shape is offered only if the ENGINE keeps it: this list grew in
    // v0.0.136 and an engine bundle that predates a value would silently
    // drop it, leaving an option that does nothing — the dead-control
    // failure this project keeps catching.
    const engineShapes = page.engineModule && Array.isArray(page.engineModule.DRIFT_SHAPES)
      ? page.engineModule.DRIFT_SHAPES
      : null;
    for (const [value, label] of DRIFT_SHAPES) {
      if (engineShapes && !engineShapes.includes(value)) continue;
      if (!engineShapes && (value === 'cycle' || value === 'step')) continue;
      const option = document.createElement('option');
      option.value = value;
      option.textContent = label;
      select.append(option);
    }
    select.value = page.settings.tracks[track].driftShape || 'drift';
    select.addEventListener('change', () => {
      page.settings.tracks[track].driftShape = select.value;
      engine.setParams({ tracks: { [track]: { driftShape: select.value } } });
      persistSettings();
      refreshWalkBays(); // the step-rule bay shows only on a Step track
    });
    wrap.append(name, select);
    container.append(wrap);
    describe(select, DRIFT_SHAPE_HINT);
  }

  function buildDriftRateControl(container, track, knobs) {
    if (!engineCaps.driftRate[track]) return;
    const commitDrift = (v) => {
      const value = clamp(rangeMid(v), 0.02, 1);
      page.settings.tracks[track].driftRate = value;
      engine.setParams({ tracks: { [track]: { driftRate: value } } });
      persistSettings();
    };
    const stored = page.settings.tracks[track].driftRate;
    const value = clamp(typeof stored === 'number' && Number.isFinite(stored) ? stored : 1, 0.02, 1);
    if (page.knobApi) {
      const cell = document.createElement('div');
      cell.className = 'knob-cell drift-knob';
      container.append(cell);
      try {
        const handle = page.knobApi.createKnob(cell, {
          label: 'Drift rate',
          // v0.0.56 opt-out: a plain number in the engine, and the one
          // dial where a spread is also circular — drift rate is how fast
          // every OTHER spread walks. It says so rather than refusing in
          // silence.
          allowRange: false,
          onRangeRefused: () => sayUnderDials(DRIFT_REFUSED_WORDS, undefined, { hold: true }),
          min: 0.02,
          max: 1,
          step: 0.01,
          value,
          format: (v) => `${plainFormat(v)}×`,
          defaultValue: 1,
          onInput: commitDrift,
        });
        describe(handle.el, DRIFT_HINT);
        if (knobs) knobs.push(handle);
        return;
      } catch {
        cell.remove();
      }
    }
    const wrap = document.createElement('div');
    wrap.className = 'control ve-control';
    const id = `drift-rate-${track}`;
    const labelRow = document.createElement('div');
    labelRow.className = 'control-label-row';
    const label = document.createElement('label');
    label.htmlFor = id;
    label.textContent = 'Drift rate';
    const readout = document.createElement('span');
    readout.className = 'value-readout';
    readout.textContent = `${plainFormat(value)}×`;
    labelRow.append(label, readout);
    const input = document.createElement('input');
    input.type = 'range';
    input.id = id;
    input.min = '0.02';
    input.max = '1';
    input.step = '0.01';
    input.value = String(value);
    input.addEventListener('input', () => {
      const v = parseFloat(input.value);
      readout.textContent = `${plainFormat(v)}×`;
      commitDrift(v);
    });
    wrap.append(labelRow, input);
    container.append(wrap);
    describe(input, DRIFT_HINT);
  }

  // ---- v21: per-track Swing (pulsed tracks) + Density (tuned) ---------
  // Both carry an AUTO DETENT at the bottom of the sweep that writes null
  // — "follow the global Swing" / "let complexity set the rate" — so the
  // dial has to distinguish "explicitly zero" from "not set". Same 22-
  // position trick the Randomise mini-knobs use: raw 0 is the detent, raw
  // 1–21 map onto the param's own range. Neither is rangeable: the engine
  // reads both as plain scalars (or null), so a {min,max} would be dropped.
  const TRACK_SWING_HINT =
    'This track’s own swing. At the left detent it follows the global Swing dial; anywhere else overrides it for this track alone. Triplet steps stay even at any setting.';
  const TRACK_DENSITY_HINT =
    'How busy this track is, on top of Complexity. At the left detent Complexity decides; 1 is that same rate, 2 is twice it.';
  const FEEL_STEPS = 21;

  const feelRawFromValue = (v, max) =>
    v === null || v === undefined ? 0 : 1 + Math.round((clamp(v, 0, max) / max) * (FEEL_STEPS - 1));
  const feelStepValue = (n, max) =>
    (n <= 0 ? null : clamp(((n - 1) / (FEEL_STEPS - 1)) * max, 0, max));
  /**
   * v0.0.74: this dial spreads, with one rule the others do not need.
   * Its bottom stop is AUTO, which is not a smaller amount of swing — it
   * is "follow the global dial", a different KIND of answer. So a span is
   * pushed up off that stop rather than allowed to include it: a range
   * reading "Auto to heavy" would be claiming the track alternates
   * between following and leading, which the engine has no way to do.
   */
  const feelValueFromRaw = (raw, max) => {
    if (isPlainObject(raw)) {
      const lo = Math.max(1, Math.round(raw.min));
      const hi = Math.max(lo, Math.round(raw.max));
      if (hi <= 0) return null;
      return hi === lo
        ? feelStepValue(lo, max)
        : { min: feelStepValue(lo, max), max: feelStepValue(hi, max) };
    }
    return feelStepValue(Math.round(raw), max);
  };
  const feelRawFromStored = (stored, max) =>
    (isPlainObject(stored)
      ? { min: feelRawFromValue(stored.min, max), max: feelRawFromValue(stored.max, max) }
      : feelRawFromValue(typeof stored === 'number' ? stored : null, max));

  function buildFeelControl(parent, track, knobs, spec) {
    const { key, label, max, hint, format, className } = spec;
    const commitFeel = (raw) => {
      const value = feelValueFromRaw(raw, max);
      page.settings.tracks[track][key] = value;
      engine.setParams({ tracks: { [track]: { [key]: value } } });
      if (key === 'swing') syncGridSwing();
      // v0.0.57: moving ONE track off its auto detent is what makes the
      // global dial per-instrument, so the Universal | Per instrument
      // control re-reads rather than being told.
      syncScopeControls();
      persistSettings();
    };
    const stored = page.settings.tracks[track][key];
    const raw = feelRawFromStored(stored, max);
    // Unrounded between the steps (v0.0.272): the stored value is always a
    // whole step, but the live "now" a walk reports falls between them,
    // and rounding it would print a value the engine is not playing.
    const rawFormat = (v) => (Math.round(v) <= 0 ? 'Auto' : format(clamp(((v - 1) / (FEEL_STEPS - 1)) * max, 0, max)));
    if (page.knobApi) {
      const cell = document.createElement('div');
      cell.className = `knob-cell ${className}`;
      parent.append(cell);
      try {
        const handle = page.knobApi.createKnob(cell, {
          label,
          // v0.0.74: it spreads. The v0.0.56 note called this "an
          // enumeration of named grooves", which it is not — the steps are
          // a quantised view of a continuous 0–max amount, and the engine
          // walks a span between two of them. See feelValueFromRaw for the
          // one stop a span may not include.
          min: 0,
          max: FEEL_STEPS,
          step: 1,
          value: raw,
          marks: [0],
          format: rawFormat,
          defaultValue: 0,
          onInput: commitFeel,
          bays: walkBays(track, key),
        });
        describe(handle.el, hint);
        // v0.0.272: the live mark on a spread Swing/Density. The engine
        // reports the value in the param's own units; this dial's are the
        // 22-position raw scale, so `live` carries it across (unrounded
        // — a walk sits between steps).
        handle.live = (now) => 1 + (clamp(now[key], 0, max) / max) * (FEEL_STEPS - 1);
        if (knobs) knobs.push(handle);
        return;
      } catch {
        cell.remove();
      }
    }
    const wrap = document.createElement('div');
    wrap.className = 'control ve-control';
    const id = `${key}-${track}`;
    const labelRow = document.createElement('div');
    labelRow.className = 'control-label-row';
    const name = document.createElement('label');
    name.htmlFor = id;
    name.textContent = label;
    const readout = document.createElement('span');
    readout.className = 'value-readout';
    readout.textContent = rawFormat(raw);
    labelRow.append(name, readout);
    const input = document.createElement('input');
    input.type = 'range';
    input.id = id;
    input.min = '0';
    input.max = String(FEEL_STEPS);
    input.step = '1';
    input.value = String(raw);
    input.setAttribute('aria-valuetext', rawFormat(raw));
    input.addEventListener('input', () => {
      const v = parseInt(input.value, 10) || 0;
      readout.textContent = rawFormat(v);
      input.setAttribute('aria-valuetext', rawFormat(v));
      commitFeel(v);
    });
    wrap.append(labelRow, input);
    parent.append(wrap);
    describe(input, hint);
  }

  function buildFeelRow(row, track, knobs) {
    const wantsSwing = engineCaps.trackSwing[track];
    const wantsDensity = page.TUNED_TRACKS.includes(track) && engineCaps.trackDensity[track];
    if (!wantsSwing && !wantsDensity) return;
    if (wantsSwing) {
      buildFeelControl(row, track, knobs, {
        key: 'swing',
        label: 'Swing',
        max: 1,
        hint: OPT_GRID_TRACKS.includes(track) ? `${TRACK_SWING_HINT} It moves the steps you write; while the app writes this track there are none to swing.` : TRACK_SWING_HINT,
        format: (v) => (v <= 0.005 ? 'Straight' : pctFormat(v)),
        className: 'track-swing-knob',
      });
    }
    if (wantsDensity) {
      buildFeelControl(row, track, knobs, {
        key: 'density',
        label: 'Density',
        max: TRACK_DENSITY_MAX,
        hint: TRACK_DENSITY_HINT,
        format: (v) => `${plainFormat(v)}×`,
        className: 'track-density-knob',
      });
    }
  }

  // ---- v14: per-track Dissonance (tuned tracks only) -----------------
  // How far this instrument may stray from the chord the group is
  // playing: 0 is strict, low values allow passing/neighbour tones,
  // high ones borrow from outside the mode. RangeValue-capable, so it
  // can drift between two bounds like every other v7 dial.
  const DISSONANCE_HINT =
    'How far this instrument may stray from the group chord. 0 keeps strictly to it.';

  function buildDissonanceControl(row, track, knobs) {
    if (!engineCaps.dissonance[track]) return;
    const commitDissonance = (v) => {
      v = sanitiseRangeValueIn(v, 0, 1, 0);
      page.settings.tracks[track].dissonance = v;
      engine.setParams({ tracks: { [track]: { dissonance: v } } });
      persistSettings();
    };
    const value = sanitiseRangeValueIn(page.settings.tracks[track].dissonance, 0, 1, 0);
    if (page.knobApi) {
      const cell = document.createElement('div');
      cell.className = 'knob-cell dissonance-knob';
      row.append(cell);
      try {
        const handle = page.knobApi.createKnob(cell, {
          label: 'Dissonance',
          min: 0,
          max: 1,
          value,
          format: pctFormat,
        parse: pctParse,
          allowRange: true,
          defaultValue: 0,
          onInput: commitDissonance,
          bays: walkBays(track, 'dissonance'),
        });
        describe(handle.el, DISSONANCE_HINT);
        handle.live = ({ dissonance }) => dissonance ?? null;
        if (knobs) knobs.push(handle);
        return;
      } catch {
        cell.remove();
      }
    }
    const wrap = document.createElement('div');
    wrap.className = 'control ve-control';
    const id = `dissonance-${track}`;
    const labelRow = document.createElement('div');
    labelRow.className = 'control-label-row';
    const label = document.createElement('label');
    label.htmlFor = id;
    label.textContent = 'Dissonance';
    const readout = document.createElement('span');
    readout.className = 'value-readout';
    readout.textContent = pctFormat(rangeMid(value));
    labelRow.append(label, readout);
    const input = document.createElement('input');
    input.type = 'range';
    input.id = id;
    input.min = '0';
    input.max = '1';
    input.step = '0.01';
    input.value = String(rangeMid(value));
    input.addEventListener('input', () => {
      const v = parseFloat(input.value);
      readout.textContent = pctFormat(v);
      commitDissonance(v);
    });
    wrap.append(labelRow, input);
    row.append(wrap);
    describe(input, DISSONANCE_HINT);
  }

  // ---- v21 pad breath (pad editor only) --------------------------------
  // How deep the pad's own bar-phased swell goes. Not RangeValue-capable
  // (a plain 0-1 depth) and pad-only — the engine already breathes on its
  // own bar clock, this just exposes how far.
  const PAD_BREATH_HINT = 'How much the pad swells with each bar. It holds one value rather than a range: the swell is already the movement.';
  // Said under the dials when a spread gesture reaches Breath. Single-valued
  // by contract (docs/engine-v2-contract.md, padBreath): it used to draw a
  // span and quietly hand the engine its middle.
  const PAD_BREATH_REFUSED_WORDS =
    'Breath holds one value \u2014 it is the depth of the swell the pad already makes every bar, ' +
    'and a depth that wandered would blur the bar it marks. Drag it up or down for a deeper or flatter swell.';

  function buildPadBreathControl(row, track, knobs) {
    if (track !== 'pad' || !engineCaps.padBreath) return;
    const shipped = typeof page.enginePadBreath === 'number' ? page.enginePadBreath : 0.5;
    const stored =
      typeof page.settings.tracks.pad.padBreath === 'number' && Number.isFinite(page.settings.tracks.pad.padBreath)
        ? clamp(page.settings.tracks.pad.padBreath, 0, 1)
        : shipped;
    page.settings.tracks.pad.padBreath = stored;
    engine.setParams({ padBreath: stored });
    const commitPadBreath = (v) => {
      v = clamp(rangeMid(v), 0, 1);
      page.settings.tracks.pad.padBreath = v;
      engine.setParams({ padBreath: v });
      persistSettings();
    };
    if (page.knobApi) {
      const cell = document.createElement('div');
      cell.className = 'knob-cell pad-breath-knob';
      row.append(cell);
      try {
        const handle = page.knobApi.createKnob(cell, {
          label: 'Breath',
          min: 0,
          max: 1,
          value: stored,
          format: pctFormat,
        parse: pctParse,
          allowRange: false,
          onRangeRefused: () => sayUnderDials(PAD_BREATH_REFUSED_WORDS, undefined, { hold: true }),
          defaultValue: shipped,
          onInput: commitPadBreath,
        });
        describe(handle.el, PAD_BREATH_HINT);
        if (knobs) knobs.push(handle);
        return;
      } catch {
        cell.remove();
      }
    }
    const wrap = document.createElement('div');
    wrap.className = 'control ve-control';
    const id = 'pad-breath';
    const labelRow = document.createElement('div');
    labelRow.className = 'control-label-row';
    const label = document.createElement('label');
    label.htmlFor = id;
    label.textContent = 'Breath';
    const readout = document.createElement('span');
    readout.className = 'value-readout';
    readout.textContent = pctFormat(stored);
    labelRow.append(label, readout);
    const input = document.createElement('input');
    input.type = 'range';
    input.id = id;
    input.min = '0';
    input.max = '1';
    input.step = '0.01';
    input.value = String(stored);
    input.addEventListener('input', () => {
      const v = parseFloat(input.value);
      readout.textContent = pctFormat(v);
      commitPadBreath(v);
    });
    wrap.append(labelRow, input);
    row.append(wrap);
    describe(input, PAD_BREATH_HINT);
  }

  // ---- v0.0.254 Drive (every track's editor, in its feel row) ---------
  // The same dial as the master's, on this track alone: 0 is off (no
  // stage built), and the engine fades the saturation in and out. Sparse
  // in settings exactly as in the engine — opening an editor writes
  // nothing, so it can never read as an edit.
  function buildDriveControl(row, track, knobs) {
    if (!engineCaps.drive || !isPlainObject(page.settings.tracks[track])) return;
    const stored = typeof page.settings.tracks[track].drive === 'number' && Number.isFinite(page.settings.tracks[track].drive)
      ? clamp(page.settings.tracks[track].drive, 0, 1) : 0;
    const hint = dialHint('Saturated', 'Off', null, registryRowHint('track.drive'), null);
    const commitDrive = (value) => {
      const v = clamp(rangeMid(value), 0, 1);
      if (!isPlainObject(page.settings.tracks[track])) return;
      if (v > 0) page.settings.tracks[track].drive = v;
      else delete page.settings.tracks[track].drive;
      engine.setParams({ tracks: { [track]: { drive: v } } });
      persistSettings();
    };
    if (page.knobApi) {
      const cell = document.createElement('div');
      cell.className = 'knob-cell drive-knob';
      cell.dataset.trackField = 'drive';
      row.append(cell);
      try {
        const handle = page.knobApi.createKnob(cell, {
          label: 'Drive',
          min: 0,
          max: 1,
          step: 0.01,
          value: stored,
          format: driveFormat,
          parse: pctParse,
          defaultValue: 0,
          allowRange: false,
          onRangeRefused: () => sayUnderDials(DRIVE_REFUSED_WORDS, undefined, { hold: true }),
          onInput: commitDrive,
        });
        describe(handle.el, hint);
        if (knobs) knobs.push(handle);
        return;
      } catch {
        cell.remove();
      }
    }
    const wrap = document.createElement('div');
    wrap.className = 'control ve-control';
    wrap.dataset.trackField = 'drive';
    const id = `drive-${track}`;
    const labelRow = document.createElement('div');
    labelRow.className = 'control-label-row';
    const label = document.createElement('label');
    label.htmlFor = id;
    label.textContent = 'Drive';
    const readout = document.createElement('span');
    readout.className = 'value-readout';
    readout.textContent = driveFormat(stored);
    labelRow.append(label, readout);
    const input = document.createElement('input');
    input.type = 'range';
    input.id = id;
    input.min = '0';
    input.max = '1';
    input.step = '0.01';
    input.value = String(stored);
    input.addEventListener('input', () => {
      const v = parseFloat(input.value);
      readout.textContent = driveFormat(v);
      commitDrive(v);
    });
    wrap.append(labelRow, input);
    row.append(wrap);
    describe(input, hint);
  }

  // AUDIT FIX (cleanup): ONE spelling of a note name on screen. This had
  // its own ASCII table, so a pinned step read "C#5" while the piano roll
  // and the pitch readout — which use PITCH_LETTERS — said "C♯5" for the
  // same note. The typographic sharp wins (it is what the rest of the app
  // shows); parseNoteNameToMidi accepts either when TYPING. The scale
  // ROOT list stays ASCII: those strings are engine param values, not
  // display text.
  const midiToNoteName = (midi) => pitchName(midi);

  /**
   * Push a track's whole sequencer LIST. `sequencers` is authoritative
   * for a v14 engine; the singular `sequencer` (an alias of [0]) rides
   * along so a pre-v14 sanitiser still honours the first pattern. An
   * engine that understands neither simply drops both keys.
   */
  /** v0.0.194: does any step in any of this track's sequencers sound? */
  function sequencersHaveSteps(list) {
    return (list || []).some((seq) => {
      if (!seq || !seq.steps) return false;
      const lanes = Array.isArray(seq.steps) ? [seq.steps] : Object.values(seq.steps);
      return lanes.some((lane) => Array.isArray(lane) && lane.some((step) => step && step.on));
    });
  }

  function commitSequencer(track, { tapped = false } = {}) {
    const t = page.settings.tracks[track];
    t.sequencer = t.sequencers[0];
    // v0.0.194 (the Blank slate first minute): a step tapped on the grid of
    // a SILENT track switches the track on — in the same payload as the
    // step, so the engine never holds a grid it will not play — and marks
    // the sequencers hand-written, so the line sounds from the next bar
    // rather than waiting a staged intro nobody asked for. Before this,
    // Blank slate then tapping steps was silence forever: the lit cells
    // reached the engine and the Off state stopped them at the door.
    let switchedOn = false;
    if (tapped && t.state === 'off' && sequencersHaveSteps(t.sequencers)) {
      t.state = 'on';
      for (const seq of t.sequencers) if (seq && seq.mode === 'manual') seq.hand = true;
      switchedOn = true;
    }
    const partial = {
      tracks: {
        [track]: {
          ...(switchedOn ? { state: 'on' } : {}),
          sequencers: structuredClone(t.sequencers),
          sequencer: structuredClone(t.sequencers[0]),
          // v21: the lane list travels WITH the patterns it keys, so a
          // lane and its steps can never reach the engine apart.
          ...(track === 'percussion' ? { lanes: structuredClone(t.lanes) } : {}),
        },
      },
    };
    if (track === 'arp') {
      // Mirror the on-flags into the legacy boolean mask so pre-v6
      // engines still honour the grid (and the complexity estimate
      // keeps working). The mirror is fixed at 16 slots, but only the
      // first arpStepsPerBar() of those actually sound this bar — pad
      // the rest with false so a pre-v6 engine can't play a step that
      // isn't really in the pattern (and the complexity estimate below
      // isn't skewed by stale "on" flags left over from a faster rate).
      const steps = t.sequencers[0].steps;
      const n = Math.min(16, arpStepsPerBar());
      page.settings.arp.steps = Array.from({ length: 16 }, (unused, i) => (i < n ? !!steps[i].on : false));
      partial.arp = { steps: page.settings.arp.steps.slice() };
      updateComplexityDisplay();
    }
    engine.setParams(partial);
    persistSettings();
    if (switchedOn) {
      // The state went in the payload above; this is the UI's half of
      // setTrackState, without sending it twice.
      syncTrackOffIndicator(track);
      updateComplexityDisplay();
      updateScopeMode(track);
      page.updateFrontScope();
      const tip = document.getElementById('guided-tip');
      if (tip) {
        // v0.0.196: on a tuned track, a tapped step plays the chord's
        // note, not a melody of its own choosing — say so, and point at
        // how to give a step its own pitch, rather than leaving that
        // discoverable only by reading the grid legend.
        tip.textContent = `${page.TRACK_LABELS[track] || track} switched on: a step you tap plays` +
          (page.TUNED_TRACKS.includes(track)
            ? ', on the chord\u2019s note \u2014 press P to give it its own.'
            : '.');
      }
    }
  }

  let blocksApi;
  // v21: blocks.js grew a lane SPEC — `lanes: [{id, label}]`, rendered in
  // exactly the order given, which is what lets a renamed/reordered kit
  // read the same in both editors. An older build takes bare id strings
  // and reverses them for display, and would turn an object into the
  // string "[object Object]" — so the shape is probed, not assumed, using
  // the module's own pure fromParams().
  let blocksLaneSpec = false;

  function probeBlocksLaneSpec(api) {
    if (typeof api.fromParams !== 'function') return false;
    try {
      const layout = api.fromParams(
        { mode: 'manual', weights: [1], steps: {} },
        {
          track: 'percussion',
          lanes: [
            { id: 'high', label: 'High' },
            { id: 'low', label: 'Low' },
          ],
        }
      );
      const ids = layout && Array.isArray(layout.lanes) ? layout.lanes.map((lane) => lane.id) : [];
      return ids[0] === 'high' && ids[1] === 'low';
    } catch {
      return false;
    }
  }

  async function loadBlocksModule() {
    if (blocksApi !== undefined) return blocksApi;
    if (!BLOCKS_MODULE) {
      blocksApi = null;
      return null;
    }
    try {
      const mod = await BLOCKS_MODULE();
      blocksApi = mod && typeof mod.createBlockEditor === 'function' ? mod : null;
      blocksLaneSpec = blocksApi ? probeBlocksLaneSpec(blocksApi) : false;
    } catch {
      blocksApi = null;
    }
    return blocksApi;
  }

  const BLOCKS_SVG =
    '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round">' +
    '<rect x="3" y="4" width="18" height="6" rx="1.5"/>' +
    '<rect x="3" y="14" width="12" height="6" rx="1.5"/>' +
    '</svg>';

  /** Next free probability-group id in a lane (v14 conditional trigs).
   * Scans the WHOLE stored lane, not just the slots this metre plays: a
   * group in the tail (a 5/4 bar's last beat, seen from 4/4) is still the
   * lane's, and handing out its id again would merge two groups. */
  function nextGroupId(lane, slots = Array.isArray(lane) ? lane.length : 0) {
    let top = -1;
    for (let i = 0; i < slots; i++) {
      const g = lane[i] && lane[i].group;
      if (Number.isFinite(g) && g > top) top = g;
    }
    return top + 1;
  }

  /** How many groups a lane already uses, so the row can offer the next. */
  function groupsUsedIn(lane, slots = Array.isArray(lane) ? lane.length : 0) {
    const seen = new Set();
    for (let i = 0; i < slots; i++) {
      const g = lane[i] && lane[i].group;
      if (Number.isFinite(g)) seen.add(g);
    }
    return [...seen].sort((a, b) => a - b);
  }

  const SEQ_LEGEND_BASE =
    'Keys: arrows move (on a one-lane grid ↑/↓ shift the step\'s velocity band) · Enter/Space toggles a step · Shift+↑/↓ velocity top · ' +
    'Alt+↑/↓ velocity bottom · [ and ] (or , and .) probability, Shift+[ / Shift+] ' +
    '(or Shift+, / Shift+.) narrows/widens a drifting probability range · T ties a ' +
    'step to the next one · G paints the step into the selected probability group ' +
    '(Esc drops the selection). ' +
    'Hover a lit step (or read its label) and it says what the app plays there and why. ' +
    'An outlined step is one the app chose, and the first ' +
    'edit makes the line yours starting from the bar it just played (filled steps are ' +
    'yours; Undo gives it back). ' +
    'Pointer: drag a cell vertically for the velocity band, grab the fat handle at ' +
    'the band top for its loudest edge, drag sideways across cells to tie them into ' +
    'one long note, and drag the thin bar under a step for its probability. The dots ' +
    'along the bottom are the probability groups: each step shows one dot per group ' +
    'the lane uses plus an EMPTY one for the next: press the empty dot to start a new ' +
    'group, press a coloured one to put that step in that group — gaps are fine — and ' +
    'press the dot a step already holds to take it out. Inside a group ' +
    'each step in turn only gets its chance if the previous member actually sounded. ' +
    'Under Swing the columns are as wide as their steps last, so a step is drawn where it plays.';

  // v21: the third per-step axis only exists where the engine takes it, so
  // its keys are only documented there too.
  const SEQ_LEGEND_GATE =
    ' Note length: − and = (or + ) shorten and lengthen the note under the ' +
    'cursor, and dragging in the LOWER HALF of a cell does the same with the ' +
    'pointer (the upper half still shapes the velocity band). The bar fills ' +
    'the width of its step at length 1; past that the note runs into the next ' +
    'step and an arrow marks the overhang.';

  const SEQ_LEGEND_PITCH =
    ' Pitch: P types the step\u2019s own note (C#4 or a MIDI number; empty clears it) \u2014 ' +
    'a pinned step plays exactly that note, never re-pitched; Alt+drag a cell up or ' +
    'down nudges the pin by semitones. An unpinned step plays the chord\u2019s root ' +
    '(or its fifth) until you give it one of its own \u2014 focus it and press P, or ' +
    'Alt+drag it up or down.';

  const SEQ_LEGEND_RESOLUTION =
    ' Resolution: the \u00d72 / \u00f72 pair under the grid chooses the note value a '
    + 'step covers \u2014 crotchets down to hemi-demi-semiquavers. A finer grid draws '
    + 'more cells for the same bar and the app plays exactly those. Triplets puts '
    + 'three steps in the time of two at whatever note value you are on, and \u00d72 / '
    + '\u00f72 then walk the triplet note values; press it again for straight time.';

  const SEQ_LEGEND_KIT_RULES =
    ' Tabs: with two or more, the kit shows two rules under the tab strip. ' +
    'Variant says which tab plays: its Chance is how likely a redraw is at each ' +
    'bar, each new section or once (0 holds the tab playing; Auto lets the ' +
    'tabs\u2019 own weights (By weight) or order (In turn) decide), and its Pool is the tabs a ' +
    'redraw may land on. Fill is a one-bar visit that always hands back: its ' +
    'Chance is how often, its When any bar, the last bar of each section or once, ' +
    'and a tab in its Pool plays only as a fill.';

  const SEQ_LEGEND_LANES =
    ' Lanes: “Add lane” copies the pattern of the lane it lands beside, its ' +
    'name is click-to-type, and Low/Mid/High says which of the kit’s sounds ' +
    'it plays. ▲/▼ move a lane (Alt+↑/↓ from its name does the same, and the ' +
    'grip can be dragged); the three built-in lanes cannot be removed.';

  /**
   * Shared metre-aware step grid: one lane for melody/bass/arp, and one per
   * kit lane (HIGH kinds at the top) for percussion. Per step: on/off,
   * velocity band (vertical drag, fat top handle), probability (mini-bar
   * under the cell), tie (sideways drag), probability group (dot row) and —
   * where the engine takes it — note length (lower-half drag).
   * A track may own SEVERAL sequencers (v14 Markov chain): the tab strip
   * picks which one this grid edits, "+" copies the current one, and each
   * carries a weight — how likely the others are to hand over to it at
   * loop end. Cells form a roving-tabindex ARIA grid; every value is
   * keyboard-adjustable and announced via aria-label.
   *
   * v21 lanes: percussion's lane list is user-editable (add/rename/re-kind/
   * remove/reorder, built-ins protected, cap 8). The lane id keys the step
   * map AND the kit editor's perKind overrides, so `onLanes` lets the voice
   * editor above rebuild its instrument tabs when the list changes.
   */
  function buildSequencer(container, track, { onLanes = null } = {}) {
    const label = page.TRACK_LABELS[track];
    const trackSettings = () => page.settings.tracks[track];
    const laneList = () => trackSettings().lanes;
    let lanes = laneListFor(track, trackSettings());
    const list = () => page.settings.tracks[track].sequencers;
    // The third axis is melodic-only: a kit hit has no length to shape.
    const gateAxis = engineCaps.stepGate && track !== 'percussion';
    const laneAxis = track === 'percussion' && engineCaps.percussionLanes;
    // v0.0.111: the pitch pin is offered where the engine honours it —
    // melody, bass and user melodic lines; the arp's pitches are
    // sequence-derived and pinning one there would be a dial the engine
    // ignores, the exact failure this repo tests against.
    const pitchAxis = engineCaps.stepPitch && ['melody', 'bass'].includes(track)
      || (engineCaps.stepPitch && !['percussion', 'arp', 'melody', 'bass'].includes(track)
          && page.TUNED_TRACKS.includes(track));
    const SEQ_LEGEND =
      SEQ_LEGEND_BASE + (gateAxis ? SEQ_LEGEND_GATE : '')
      + (pitchAxis ? SEQ_LEGEND_PITCH : '')
      + (engineCaps.stepResolution && track !== 'arp' ? SEQ_LEGEND_RESOLUTION : '')
      + (laneAxis ? SEQ_LEGEND_LANES : '')
      + (track === 'percussion' && engineCaps.kitRules ? SEQ_LEGEND_KIT_RULES : '');
    let active = 0;
    const current = () => list()[Math.min(active, list().length - 1)];
    const laneSteps = (lane) => (lane.key ? current().steps[lane.key] : current().steps);

    const root = document.createElement('div');
    root.className = 'seq';
    container.append(root);

    const head = document.createElement('div');
    head.className = 'seq-head';
    const titleBox = document.createElement('span');
    titleBox.className = 'seq-title';
    const title = document.createElement('span');
    title.className = 'panel-label';
    title.textContent = 'Step sequencer';
    asHeading(title, 5);
    titleBox.append(title);
    infoButton(titleBox, 'the step sequencer', SEQ_LEGEND);
    // Owner item 79 (2026-07-29) and 69.3: no Auto/Manual switch — there is
    // no mode, only data. A sequencer whose stored mode is 'auto' is the
    // APP's: the grid draws only what the app chose (outlined), because
    // the stored steps are inert there and drawing them would show a
    // pattern nobody hears. The first edit takes the line over starting
    // from what the app just played (takeOver below) and the stored mode
    // turns 'manual', which is how old links and setups already say it.
    const owned = () => current().mode === 'manual';

    // -- v13/v16 editor entries: blocks now, JS later -------------------
    const editors = document.createElement('div');
    editors.className = 'seq-editors';
    const blockButton = document.createElement('button');
    blockButton.type = 'button';
    blockButton.className = 'round-button seq-editor-button seq-blocks-button';
    blockButton.innerHTML = BLOCKS_SVG;
    blockButton.setAttribute('aria-label', `Edit ${label}'s pattern as blocks`);
    blockButton.setAttribute('aria-expanded', 'false');
    // The block editor is not released yet, so it is not rendered.
    blockButton.hidden = !BLOCKS_MODULE || PAID_FEATURES_HIDDEN;
    editors.append(blockButton);
    // The v13 JS-editor entry (>_) is unreleased and is not built at
    // all pre-launch — not greyed, not tooltipped. Flipping
    // PAID_FEATURES_HIDDEN brings it back as a disabled affordance until
    // the editor itself exists.
    if (!PAID_FEATURES_HIDDEN) {
      const codeButton = document.createElement('button');
      codeButton.type = 'button';
      codeButton.className = 'round-button seq-editor-button seq-code-button';
      codeButton.textContent = '>_';
      codeButton.disabled = true;
      codeButton.setAttribute('aria-label', 'JS editor');
      describe(codeButton, 'JS editor coming.');
      editors.append(codeButton);
    }
    head.append(titleBox, editors);

    // -- v14 multi-sequencer tab strip + per-sequencer weight -----------
    const tabsRow = document.createElement('div');
    tabsRow.className = 'seq-tabs';
    const tabs = document.createElement('div');
    tabs.className = 'segmented seq-tab-strip';
    tabs.setAttribute('role', 'radiogroup');
    tabs.setAttribute('aria-label', `${label} sequencers`);
    const addButton = document.createElement('button');
    addButton.type = 'button';
    addButton.className = 'secondary-button seq-add';
    addButton.textContent = '+';
    addButton.setAttribute('aria-label', 'Add a sequencer (copies the current one)');
    const weightWrap = document.createElement('label');
    weightWrap.className = 'seq-weight';
    const weightLabel = document.createElement('span');
    weightLabel.textContent = 'Weight';
    const weightInput = document.createElement('input');
    weightInput.type = 'number';
    weightInput.min = '0';
    weightInput.max = '100';
    weightInput.step = '0.5';
    weightInput.inputMode = 'decimal';
    weightWrap.append(weightLabel, weightInput);
    // v0.0.116: HOW the tabs advance. By weight (was Shuffle) is the
    // Markov pick the weights drive; In turn (was In order, renamed
    // 2026-10-30 to match the Pool's words) plays the tabs as a composed
    // sequence —
    // and then the weight box hides, because a control the engine
    // ignores must not be on screen.
    const orderWrap = document.createElement('div');
    orderWrap.className = 'segmented seq-order';
    const orderRadios = [];
    for (const [value, text] of [['weights', 'By weight'], ['chain', 'In turn']]) {
      const input = document.createElement('input');
      input.type = 'radio';
      input.name = `seq-order-${track}`;
      input.id = `seq-order-${track}-${value}`;
      input.value = value;
      const lab = document.createElement('label');
      lab.htmlFor = input.id;
      lab.textContent = text;
      input.addEventListener('change', () => {
        if (!input.checked) return;
        if (value === 'chain') page.settings.tracks[track].sequencerAdvance = 'chain';
        else delete page.settings.tracks[track].sequencerAdvance;
        engine.setParams({
          tracks: { [track]: { sequencerAdvance: value === 'chain' ? 'chain' : null } },
        });
        persistSettings();
        renderTabs();
      });
      orderWrap.append(input, lab);
      orderRadios.push(input);
    }
    tabsRow.append(tabs, addButton, orderWrap, weightWrap);
    describe(
      orderWrap,
      'By weight picks the next sequencer at random, the heavier the likelier; In turn plays the tabs as a composed sequence, 1 then 2 then 3, and wraps.'
    );
    describe(
      weightInput,
      'How likely the other sequencers are to hand over to this one when a loop ends.'
    );
    describe(addButton, 'Add a sequencer — a copy of the one showing now.');

    // The kit's tab rules: which tab plays when, and the fills.
    const kitRules = track === 'percussion' && engineCaps.kitRules && page.ruleApi ? buildKitRules() : null;

    // -- v21 kit lane management ---------------------------------------
    const laneBar = document.createElement('div');
    laneBar.className = 'seq-lane-bar';
    laneBar.hidden = !laneAxis;
    const addLaneButton = document.createElement('button');
    addLaneButton.type = 'button';
    addLaneButton.className = 'secondary-button seq-lane-add';
    addLaneButton.textContent = 'Add lane';
    laneBar.append(addLaneButton);
    describe(
      addLaneButton,
      'Add a kit lane — it copies the pattern of the lane it lands beside, and you can rename it and pick which of the kit’s sounds it plays.'
    );

    // v0.0.94 (his 89): mass edit — "fill a whole row, or every second
    // note". Three actions on the focused lane (single-lane tracks have
    // only lane 0, so focus is moot there). Wired after the grid exists;
    // handlers resolve the lane at click time.
    const massBar = document.createElement('div');
    massBar.className = 'seq-lane-bar seq-mass-bar';
    const massActions = ['Fill', 'Every 2nd', 'Clear'].map((text) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'secondary-button seq-mass-action';
      b.textContent = text;
      massBar.append(b);
      return b;
    });
    describe(massActions[0], 'Turn every step in this lane on.');
    describe(massActions[1], 'Every second step on, the rest off — the quickest pulse.');
    describe(massActions[2], 'Turn every step in this lane off.');

    // v0.0.131 (owner item 89): the editing resolution, as the ×2 / ÷2
    // controller he asked for — "whole notes, semi-brieves, quavers,
    // semi-quavers, demi-semi-quavers". ÷2 halves the slot (finer grid),
    // ×2 doubles it. The readout names the note value, because that is
    // what a musician is choosing; triplets are NOT on this ladder, by
    // his own reading, and say so in the tooltip rather than pretending.
    // v0.0.137 finishes item 89: triplets, which he named as the one thing
    // ×2/÷2 cannot reach, get their own ladder and their own button.
    const NOTE_VALUE_NAMES = new Map([
      [1, 'crotchets'],
      [0.5, 'quavers'],
      [0.25, 'semiquavers'],
      [0.125, 'demi-semiquavers'],
      [0.0625, 'hemi-demi-semiquavers'],
      [2 / 3, 'crotchet triplets'],
      [1 / 3, 'quaver triplets'],
      [1 / 6, 'semiquaver triplets'],
      [1 / 12, 'demi-semiquaver triplets'],
    ]);
    // Looked up with a tolerance, never by ===: a rung that has been through
    // JSON (a share link, a saved setup) can differ from 1/3 in its last
    // bit, and a readout that fell back to "0.3333333333333333 beats"
    // would be this project's readout-lying failure in a new costume.
    const noteValueName = (beats) => {
      for (const [rung, name] of NOTE_VALUE_NAMES) {
        if (Math.abs(rung - beats) < 1e-9) return name;
      }
      return `${beats} beats`;
    };
    const resBar = document.createElement('div');
    resBar.className = 'seq-lane-bar seq-res-bar';
    resBar.hidden = !engineCaps.stepResolution || track === 'arp';
    const resCoarser = document.createElement('button');
    resCoarser.type = 'button';
    resCoarser.className = 'secondary-button seq-res-step';
    resCoarser.textContent = '×2';
    const resLabel = document.createElement('span');
    resLabel.className = 'value-readout seq-res-readout';
    const resFiner = document.createElement('button');
    resFiner.type = 'button';
    resFiner.className = 'secondary-button seq-res-step';
    resFiner.textContent = '÷2';
    const resTriplet = document.createElement('button');
    resTriplet.type = 'button';
    resTriplet.className = 'secondary-button seq-res-step seq-res-triplet';
    resTriplet.textContent = 'Triplets';
    resTriplet.hidden = !engineCaps.stepTriplets;
    resBar.append(resCoarser, resLabel, resFiner, resTriplet);
    // A real name, the tooltip's own words: "×2" read out alone does not
    // say which way it goes (a test picked the coarser one by its glyph).
    // The glyph stays in the name so a voice user can say what they see.
    resCoarser.setAttribute('aria-label', 'Coarser grid ×2');
    resFiner.setAttribute('aria-label', 'Finer grid ÷2');
    describe(resCoarser, 'Coarser grid: each step covers twice the time (fewer, longer steps). What you wrote keeps its place in the bar; steps that land together become one.');
    describe(resFiner, 'Finer grid: each step covers half the time. What you wrote keeps its place in the bar.');
    describe(resTriplet, 'Triplets: three steps in the time of two, at the note value you are on. Press again for straight time.');

    const RES_STRAIGHT = page.engineModule && Array.isArray(page.engineModule.STEP_RESOLUTIONS)
      ? [...page.engineModule.STEP_RESOLUTIONS].sort((a, b) => b - a)
      : [1, 0.5, 0.25, 0.125, 0.0625];
    const RES_TRIPLET = page.engineModule && Array.isArray(page.engineModule.STEP_RESOLUTIONS_TRIPLET)
      ? [...page.engineModule.STEP_RESOLUTIONS_TRIPLET].sort((a, b) => b - a)
      : [2 / 3, 1 / 3, 1 / 6, 1 / 12];
    const sameRung = (a, b) => Math.abs(a - b) < 1e-9;
    const onTripletLadder = (beats) => RES_TRIPLET.some((rung) => sameRung(rung, beats));
    // ×2/÷2 walks WITHIN the feel you are in: halving a quaver triplet
    // gives a semiquaver triplet, and never silently straightens the grid.
    const ladderFor = (beats) => (onTripletLadder(beats) ? RES_TRIPLET : RES_STRAIGHT);
    const rungIndex = (ladder, beats) => ladder.findIndex((rung) => sameRung(rung, beats));

    function syncResolutionUI() {
      if (resBar.hidden) return;
      const beats = trackStepBeats(track);
      const ladder = ladderFor(beats);
      const at = rungIndex(ladder, beats);
      resLabel.textContent = noteValueName(beats);
      resCoarser.disabled = at <= 0;
      resFiner.disabled = at < 0 || at >= ladder.length - 1;
      resLabel.setAttribute('aria-label', `Editing resolution: ${resLabel.textContent}`);
      const triplet = onTripletLadder(beats);
      resTriplet.setAttribute('aria-pressed', triplet ? 'true' : 'false');
    }

    // The ENGINE resizes the lanes: it owns how many slots a resolution
    // stores, so the page asks and then adopts the answer rather than
    // guessing at a length (the readout-lying failure class).
    // open question 58: every step keeps its place in TIME. The lanes used
    // to keep each step's slot number, so four on the floor at semiquavers
    // became one kick a bar at crotchets. Only this press moves a grid; a
    // setup or link that arrives on another step size was written there.
    function applyResolution(next, beats) {
      if (!Number.isFinite(next) || sameRung(next, beats)) return;
      const partial = { stepBeats: next };
      if (page.engineModule && typeof page.engineModule.regridSequencers === 'function') {
        partial.sequencers = page.engineModule.regridSequencers(
          page.settings.tracks[track].sequencers, beats, next, page.settings.timeSignature);
      }
      page.settings.tracks[track].stepBeats = next;
      engine.setParams({ tracks: { [track]: partial } });
      try {
        const live = engine.getParams()?.tracks?.[track];
        if (live && Array.isArray(live.sequencers)) {
          page.settings.tracks[track].sequencers = structuredClone(live.sequencers);
          page.settings.tracks[track].sequencer = page.settings.tracks[track].sequencers[0];
          if (live.stepBeats !== undefined) page.settings.tracks[track].stepBeats = live.stepBeats;
          else delete page.settings.tracks[track].stepBeats;
        }
      } catch {}
      persistSettings();
      render();
    }

    function stepResolution(direction) {
      const beats = trackStepBeats(track);
      const ladder = ladderFor(beats);
      const at = rungIndex(ladder, beats);
      applyResolution(ladder[clamp(at + direction, 0, ladder.length - 1)], beats);
    }

    // Switching feel keeps the NOTE VALUE — quavers become quaver triplets,
    // not whichever number happens to be nearest. The engine owns that
    // mapping so the page and a share link agree on it.
    function toggleTriplet() {
      const beats = trackStepBeats(track);
      const triplet = !onTripletLadder(beats);
      let next = null;
      if (page.engineModule && typeof page.engineModule.nearestResolution === 'function') {
        next = page.engineModule.nearestResolution(beats, { triplet });
      } else {
        const from = triplet ? RES_STRAIGHT : RES_TRIPLET;
        const to = triplet ? RES_TRIPLET : RES_STRAIGHT;
        const at = rungIndex(from, beats);
        next = to[clamp(at < 0 ? 2 : at, 0, to.length - 1)];
      }
      applyResolution(next, beats);
    }

    resCoarser.addEventListener('click', () => stepResolution(-1));
    resFiner.addEventListener('click', () => stepResolution(1));
    resTriplet.addEventListener('click', toggleTriplet);

    const scroll = document.createElement('div');
    scroll.className = 'seq-scroll';
    const beatsEl = document.createElement('div');
    beatsEl.className = 'seq-beats';
    beatsEl.setAttribute('aria-hidden', 'true');
    const gridEl = document.createElement('div');
    gridEl.className = 'seq-rows';
    gridEl.setAttribute('role', 'grid');
    gridEl.setAttribute('aria-label', `${label} step sequencer`);
    scroll.append(beatsEl, gridEl);

    const blocksHost = document.createElement('div');
    blocksHost.className = 'seq-blocks';
    blocksHost.hidden = true;

    // v0.0.75: the scale the pitch ticks are drawn against. A contour with
    // no scale beside it is a picture rather than a readout, and the
    // window widens as the piece uses more of its range — so it has to say
    // what it currently is rather than be inferred.
    const pitchLegend = document.createElement('p');
    pitchLegend.className = 'seq-pitch-legend';
    pitchLegend.hidden = true;

    root.append(head, tabsRow, ...(kitRules ? [kitRules.host] : []), laneBar, massBar, resBar, scroll, pitchLegend, blocksHost);

    let cellRefs = []; // [lane][step] -> { cell, band, bandTop, probFill, dot }
    let focusPos = { lane: 0, step: 0 };
    let playhead = -1;

    function stepText(lane, i, s) {
      const lanePart = lane.label ? `${lane.label} lane, ` : '';
      const probPart = isPlainObject(s.prob)
        ? `probability ${Math.round(s.prob.min * 100)} to ${Math.round(s.prob.max * 100)}%, drifting`
        : `probability ${Math.round(s.prob * 100)}%`;
      const tiePart = s.tie === true ? ', tied to the next step' : '';
      const groupPart = Number.isFinite(s.group) ? `, group ${s.group + 1}` : '';
      const gatePart =
        gateAxis && Number.isFinite(s.gate) ? `, length ${s.gate.toFixed(2)} of a step` : '';
      const pinPart = Number.isFinite(s.midi)
        ? `, pinned to ${midiToNoteName(s.midi)} \u2014 plays exactly that note`
        : '';
      // v0.0.75: the app's own notes belong in the label too. A tick
      // drawn on the face is invisible to a screen reader, and "show what
      // the app is doing" is not a sighted-only promise.
      const notes = chosenNotesAt(lane, i);
      const notePart = notes ? `, the app plays ${notes}` : '';
      if (!owned()) {
        // The app's line: its stored steps are not what plays, so the
        // label says what the app chose here and how to take it over.
        const picked = (chosen.get(lane.key ?? '') || chosen.get('') || new Set()).has(i);
        const what = notes ? `the app plays ${notes}` : picked ? 'the app plays here' : 'the app leaves this empty';
        return `${lanePart}step ${i + 1}: ${what}; edit it to make the line yours`;
      }
      return (
        `${lanePart}step ${i + 1}: ${s.on ? 'on' : 'off'}, ` +
        `velocity ${Math.round(s.vmin * 100)} to ${Math.round(s.vmax * 100)}%, ` +
        probPart +
        gatePart +
        pinPart +
        tiePart +
        groupPart +
        notePart
      );
    }

    /** The step's note length, defaulted to whatever the engine plays an
     * unmarked step at — so the dial and the sound agree before the user
     * has ever touched the axis. */
    function stepGate(s) {
      return Number.isFinite(s.gate) ? s.gate : SEQ_GATE_DEFAULT;
    }

    function setStepGate(s, value) {
      s.gate = clamp(Math.round(value / SEQ_GATE_NUDGE) * SEQ_GATE_NUDGE, SEQ_GATE_MIN, SEQ_GATE_MAX);
    }

    function updateCell(li, i) {
      const lane = lanes[li];
      const s = laneSteps(lane)[i];
      const ref = cellRefs[li][i];
      const mine = owned();
      ref.cell.classList.toggle('seq-cell-on', mine && s.on);
      ref.cell.classList.toggle('seq-cell-tie', mine && s.tie === true);
      // role=gridcell + a label stating on/off/velocity/probability is
      // the valid pattern here: aria-selected implies row/grid
      // *selection* (not toggle state) and aria-pressed is only valid
      // on button-role elements, so neither belongs on a gridcell —
      // the label alone carries the state. aria-valuetext is likewise
      // dropped: it's a range-widget attribute, inert on a gridcell.
      const text = stepText(lane, i, s);
      ref.cell.setAttribute('aria-label', text);
      ref.band.style.bottom = `${s.vmin * 100}%`;
      ref.band.style.height = `${Math.max(0, s.vmax - s.vmin) * 100}%`;
      // v21 third axis: the band stops where the note stops, so a short
      // gate reads as a short bar inside its step. Past 1 the note runs on
      // into the next step, which the legato arrow marks instead (the bar
      // itself cannot show width it hasn't got).
      if (gateAxis) {
        const gate = stepGate(s);
        ref.band.style.right = 'auto';
        ref.band.style.width = `calc((100% - 4px) * ${Math.min(gate, 1)})`;
        ref.cell.classList.toggle('seq-cell-legato', mine && s.on && gate > 1);
      }
      // The fat grab handle rides the band's loud edge; ≥10 px tall (CSS)
      // so the velocity top is reachable without pixel-hunting.
      ref.bandTop.style.bottom = `${s.vmax * 100}%`;
      // A plain prob fills from 0 to the value (matches the on/off
      // cell's velocity band read); a ranged prob instead shows the
      // drifting window itself (left edge at min, width = max-min).
      if (isPlainObject(s.prob)) {
        ref.probFill.style.left = `${s.prob.min * 100}%`;
        ref.probFill.style.width = `${Math.max(0, s.prob.max - s.prob.min) * 100}%`;
        ref.probFill.classList.add('seq-prob-fill-range');
      } else {
        ref.probFill.style.left = '0';
        ref.probFill.style.width = `${s.prob * 100}%`;
        ref.probFill.classList.remove('seq-prob-fill-range');
      }
      const grouped = mine && Number.isFinite(s.group);
      const selected = grouped && activeGroup && activeGroup.lane === li && activeGroup.id === s.group;
      // v0.0.145: one dot per group slot. The dot for the group this step is
      // in is filled in that group's colour; the rest are empty, and the
      // last empty one is how a new group gets started.
      const dots = ref.dots && ref.dots.length ? ref.dots : [ref.dot];
      for (const dot of dots) {
        const id = Number(dot.dataset.group);
        const mine = grouped && s.group === id;
        dot.classList.toggle('seq-dot-on', mine);
        dot.classList.toggle('seq-dot-active', !!(mine && selected));
        dot.style.background = mine ? GROUP_COLOURS[id % GROUP_COLOURS.length] : '';
        dot.setAttribute(
          'aria-label',
          mine
            ? `Step ${i + 1} is in probability group ${id + 1} — press to take it out`
            : `Put step ${i + 1} in probability group ${id + 1}`
        );
      }
      drawPin(li, i);
    }

    function setFocus(li, i, focus = true) {
      const n = stepsPerBarFor(track);
      li = clamp(li, 0, lanes.length - 1);
      i = clamp(i, 0, n - 1);
      // v0.0.92: a step absorbed into a tied note has no box of its own —
      // walk on in the direction of travel rather than focusing nothing.
      // AUDIT FIX: the old pair of walks could still land on a hidden
      // cell — slot 0 absorbed into a tie (or a hidden run reaching the
      // last slot) left `i` exactly where it started, so focus went to a
      // box nobody can see and the keyboard edited an invisible step.
      // The search now sweeps OUTWARD from the wanted slot and only
      // gives up if the whole lane is absorbed, which cannot happen.
      const hidden = (idx) => cellRefs[li][idx]?.cell.style.display === 'none';
      if (hidden(i)) {
        const dir = i >= focusPos.step ? 1 : -1;
        let found = -1;
        for (let step = 0; step < n && found < 0; step++) {
          const ahead = i + step * dir;
          const behind = i - step * dir;
          if (ahead >= 0 && ahead < n && !hidden(ahead)) found = ahead;
          else if (behind >= 0 && behind < n && !hidden(behind)) found = behind;
        }
        if (found >= 0) i = found;
      }
      const prev = (cellRefs[focusPos.lane] || [])[focusPos.step];
      if (prev) prev.cell.tabIndex = -1;
      focusPos = { lane: li, step: i };
      const ref = cellRefs[li][i];
      ref.cell.tabIndex = 0;
      if (focus) ref.cell.focus();
    }

    // v0.0.94 (his 89): the mass actions land on the focused lane —
    // which is lane 0 everywhere but the kit, where the last-touched
    // lane is the one under the hand.
    {
      const massFns = [
        (st) => { st.on = true; },
        (st, i) => { st.on = i % 2 === 0; },
        (st) => { st.on = false; },
      ];
      // v0.0.150: a mass edit rewrites the lane's whole rhythm, so it drops
      // the TIES with it. Found while writing gesture-integrity-drive:
      // pressing Clear left the merged wide boxes behind — a tie on a step
      // that is off means nothing musically, and the boxes it merges are
      // still hidden, so the lane read as "cleared" while showing a shape it
      // no longer has and swallowing a cell nobody could then click.
      // null, not delete: an absent field survives the engine's step merge.
      const untie = (st) => { st.tie = null; };
      massActions.forEach((btn, idx) => {
        btn.addEventListener('click', () => {
          const li = clamp(focusPos.lane, 0, lanes.length - 1);
          const steps = laneSteps(lanes[li]);
          // The stored lane can be longer than the bar being shown (the
          // engine keeps a fixed-length lane; the metre decides how many
          // steps are in play) — mass edit acts on the VISIBLE bar.
          const n = Math.min(stepsPerBarFor(track), steps.length, cellRefs[li].length);
          for (let i = 0; i < n; i++) { massFns[idx](steps[i], i); untie(steps[i]); }
          for (let i = 0; i < n; i++) updateCell(li, i);
          applyTieSpans(li);
          commitSequencer(track);
        });
      });
    }

    /** Join the group above, or start a new one; a grouped step leaves. */
    /**
     * v0.0.92 (his 105): a tie MERGES the boxes — one double-width box
     * for two tied steps, triple for three — instead of a marker nobody
     * could see. The head cell spans the run in all three rows (cells,
     * group dots, probability bars); absorbed steps lose their boxes,
     * which is honest, because the engine drops them from the bar.
     */
    function applyTieSpans(li) {
      const lane = laneSteps(lanes[li]);
      const refs = cellRefs[li];
      const rowsOf = (r) => [r.cell, r.probFill?.parentElement, r.dot?.parentElement];
      // AUDIT FIX: bounded by the VISIBLE bar, not the stored lane. The
      // stored lane is a fixed twenty slots while the metre decides how
      // many are in play, so a tie stored past the bar's end (switch 5/4
      // → 3/4 with ties near the old end) made a head span more columns
      // than the grid has — the box overran its own row.
      const visible = Math.min(stepsPerBarFor(track), lane.length, refs.length);
      let i = 0;
      while (i < visible) {
        let span = 1;
        while (owned() && i + span < visible && lane[i + span - 1].tie === true) span += 1;
        const head = refs[i];
        if (head) {
          for (const el of rowsOf(head)) {
            if (!el) continue;
            el.style.display = '';
            el.style.gridColumn = span > 1 ? `span ${span}` : '';
          }
        }
        for (let k = 1; k < span; k++) {
          const r = refs[i + k];
          if (!r) continue;
          for (const el of rowsOf(r)) {
            if (el) el.style.display = 'none';
          }
        }
        i += span;
      }
    }

    /**
     * v0.0.103 (his ruling on the groups question): "the probability
     * group is not always contiguous … I want to be able to select a
     * bunch of items, and have them in one probability group", and "a
     * gap is NOT a probability group boundary". So the join-my-left-
     * neighbour rule is gone, replaced by painting into a SELECTED
     * group: touch any group's dot to select it (its dots ring), touch
     * ungrouped dots to paint them in — gaps and all — touch a selected
     * member again to remove it, Esc drops the selection, and touching
     * an ungrouped dot with nothing selected starts a fresh group.
     * Groups stay within one lane: the engine rolls each lane's chain
     * on its own, so a cross-lane paint starts a new group there.
     */
    let activeGroup = null; // { lane, id } — the group selected for painting

    function repaintDots() {
      const n = stepsPerBarFor(track);
      for (let l = 0; l < lanes.length; l++) {
        for (let k = 0; k < Math.min(n, cellRefs[l].length); k++) updateCell(l, k);
      }
    }

    /**
     * The dots a cell offers: one per group the lane already uses, plus one
     * empty for the next. Capped by the colour list, because a group with no
     * colour of its own cannot be read off the grid.
     */
    const MAX_GROUPS = GROUP_COLOURS.length;
    function groupSlots(li) {
      const used = groupsUsedIn(laneSteps(lanes[li]));
      const slots = [...used];
      // The next id the lane would hand out, offered as an empty dot.
      if (slots.length < MAX_GROUPS) {
        let next = 0;
        while (slots.includes(next)) next += 1;
        slots.push(next);
      }
      return slots;
    }
    function buildDots(li) {
      return groupSlots(li).map((id) => {
        const dot = document.createElement('button');
        dot.type = 'button';
        dot.className = 'seq-dot';
        dot.dataset.group = String(id);
        return dot;
      });
    }

    /** Put this step in group `id` — or take it out if it is already in it. */
    function setGroup(li, i, id) {
      const lane = laneSteps(lanes[li]);
      const s = lane[i];
      if (Number.isFinite(s.group) && s.group === id) {
        // null, not delete: an absent field survives the engine's step
        // merge, so null is the only thing that actually clears one.
        s.group = null;
        if (activeGroup && activeGroup.lane === li && activeGroup.id === id) activeGroup = null;
      } else {
        s.group = id;
        activeGroup = { lane: li, id };
      }
      rebuildDotRow(li);
      repaintDots();
      commitSequencer(track);
    }

    /**
     * The dot COUNT depends on how many groups the lane uses, so a click
     * that starts a new group has to grow every cell's row by one. Rebuilt
     * only when the count actually changes — a click is not a drag, but a
     * needless rebuild of every cell's buttons still throws away focus.
     */
    function rebuildDotRow(li) {
      const refs = cellRefs[li];
      if (!refs) return;
      const wanted = groupSlots(li);
      const first = refs.find((r) => r && r.dot)?.dot?.parentElement;
      if (first && first.children.length === wanted.length) return;
      for (let i = 0; i < refs.length; i++) {
        const ref = refs[i];
        const host = ref && ref.dot ? ref.dot.parentElement : null;
        if (!host) continue;
        host.replaceChildren(...buildDots(li));
        ref.dot = host.firstElementChild;
        ref.dots = [...host.children];
        wireDots(li, i, ref.dots);
      }
    }

    function wireDots(li, i, dots) {
      for (const dot of dots) {
        dot.addEventListener('click', (e) => {
          e.stopPropagation();
          setGroup(li, i, Number(dot.dataset.group));
        });
      }
    }

    function toggleGroup(li, i) {
      const lane = laneSteps(lanes[li]);
      const s = lane[i];
      if (Number.isFinite(s.group)) {
        if (activeGroup && activeGroup.lane === li && activeGroup.id === s.group) {
          // null, not delete: the engine's step sanitiser merges against
          // the stored step, so an ABSENT field keeps the old value —
          // null is the explicit "clear it" the merge law understands.
          s.group = null; // a selected member touched again leaves the group
        } else {
          activeGroup = { lane: li, id: s.group }; // select for painting, change nothing
          repaintDots();
          return;
        }
      } else {
        if (!activeGroup || activeGroup.lane !== li) {
          activeGroup = { lane: li, id: nextGroupId(lane) };
        }
        s.group = activeGroup.id;
      }
      repaintDots();
      commitSequencer(track);
    }

    /** The pin, visible on the cell: a tiny note-name label. */
    function drawPin(li, i) {
      const ref = cellRefs[li][i];
      if (!ref) return;
      const s = laneSteps(lanes[li])[i];
      let label = ref.cell.querySelector('.seq-pin');
      if (owned() && Number.isFinite(s.midi)) {
        if (!label) {
          label = document.createElement('span');
          label.className = 'seq-pin';
          label.setAttribute('aria-hidden', 'true');
          ref.cell.append(label);
        }
        label.textContent = midiToNoteName(s.midi);
      } else if (label) {
        label.remove();
      }
    }

    /** P on a focused cell: type the step's own note in place. */
    function openPitchEditor(li, i, cell) {
      if (cell.querySelector('.seq-pitch-input')) return;
      const s = laneSteps(lanes[li])[i];
      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'seq-pitch-input';
      // AUDIT FIX: the input sits INSIDE the cell, so clicking into it
      // (to place the caret) reached the cell's own pointerdown — which
      // closed the editor on blur and toggled the step off.
      for (const type of ['pointerdown', 'pointerup', 'click', 'dblclick']) {
        input.addEventListener(type, (event) => event.stopPropagation());
      }
      input.value = Number.isFinite(s.midi) ? midiToNoteName(s.midi) : '';
      input.placeholder = 'C#4';
      input.setAttribute('aria-label', 'This step\u2019s own note \u2014 empty clears the pin');
      cell.append(input);
      input.focus();
      input.select();
      let closed = false;
      const done = (commitIt) => {
        if (closed) return;
        closed = true;
        input.remove();
        cell.focus();
        if (!commitIt) return;
        const text = input.value.trim();
        if (!text) {
          s.midi = null; // null, not delete — the engine's merge law
        } else {
          const named = parseNoteNameToMidi(text);
          const numbered = Number.isFinite(Number(text))
            ? clamp(Math.round(Number(text)), 0, 127)
            : null;
          const midi = named ?? numbered;
          if (midi === null) return; // not understood: change nothing
          s.midi = midi;
          s.on = true; // naming a pitch implies the step should sound
        }
        updateCell(li, i);
        commitSequencer(track);
      };
      input.addEventListener('keydown', (event) => {
        event.stopPropagation();
        if (event.key === 'Enter') {
          event.preventDefault();
          done(true);
        } else if (event.key === 'Escape') {
          event.preventDefault();
          done(false);
        }
      });
      input.addEventListener('blur', () => done(true));
    }

    /**
     * The first edit of the app's line takes it over (owner item 79: keep
     * all the app's ideas and change just one of them). The steps become
     * the app's last whole bar — on where it played, off where it did
     * not, at the default band and full chance — so the bar after the
     * edit sounds like the one before it bar the edit itself; the
     * pitches stay the app's to choose unless a step is pinned. Fields
     * are written in place (null, not delete: the engine's merge law), so
     * a handler already holding a step object edits the seeded one.
     */
    function takeOver({ commit = false } = {}) {
      const seq = current();
      if (!seq || seq.mode === 'manual') return;
      const played = lastBarChosen.size ? lastBarChosen : chosen;
      const n = stepsPerBarFor(track);
      lanes.forEach((lane) => {
        const set = played.get(lane.key ?? '') || played.get('') || null;
        const steps = laneSteps(lane);
        for (let i = 0; i < steps.length; i++) {
          const s = steps[i];
          s.on = i < n && !!set && set.has(i);
          s.prob = 1;
          s.vmin = 0.5;
          s.vmax = 0.9;
          for (const k of ['tie', 'gate', 'midi', 'group']) if (s[k] != null) s[k] = null;
        }
      });
      seq.mode = 'manual';
      root.classList.remove('seq-app');
      activeGroup = null;
      for (let li = 0; li < cellRefs.length; li++) {
        for (let i = 0; i < cellRefs[li].length; i++) if (cellRefs[li][i]) updateCell(li, i);
        applyTieSpans(li);
        rebuildDotRow(li);
      }
      repaintDots();
      if (commit) commitSequencer(track);
    }
    // Capture phase, so the seed lands BEFORE the handler that edits.
    // Only gestures that change a step take over: arrows that only move
    // focus, tab and lane operations, and the resolution buttons do not.
    const TAKE_KEYS = new Set(['Enter', ' ', 't', 'T', 'g', 'G', 'p', 'P', '-', '_', '=', '+',
      '[', ']', ',', '.', '{', '}', '<', '>']);
    root.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (e.target.closest && e.target.closest('.seq-cell, .seq-prob') && !e.target.closest('input')) takeOver();
    }, true);
    root.addEventListener('click', (e) => {
      if (e.target.closest && e.target.closest('.seq-dot, .seq-mass-action')) takeOver();
    }, true);
    root.addEventListener('keydown', (e) => {
      if (!e.target.closest || !e.target.closest('.seq-cell') || e.target.closest('input')) return;
      if (e.ctrlKey || e.metaKey) return;
      const vertical = e.key === 'ArrowUp' || e.key === 'ArrowDown';
      const edits = TAKE_KEYS.has(e.key) || (vertical && (e.shiftKey || e.altKey || lanes.length === 1));
      // P opens the note box, whose Escape commits nothing: send the
      // takeover itself so the engine is never left behind the page.
      if (edits) takeOver({ commit: e.key === 'p' || e.key === 'P' });
    }, true);

    function wireCell(li, i, cell, probEl, bandTop, dot) {
      const getStep = () => laneSteps(lanes[li])[i];
      const commit = (opts) => {
        updateCell(li, i);
        applyTieSpans(li);
        commitSequencer(track, opts);
      };

      // v0.0.145: the dots are wired per group slot in wireDots — a single
      // listener here would fire for the first dot as well and take the step
      // out of a group the click was trying to put it into.
      wireDots(li, i, [...dot.parentElement.children]);

      // Fat handle: drags the band's TOP (loudest) edge on its own.
      bandTop.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        setFocus(li, i);
        const rect = cell.getBoundingClientRect();
        const vAt = (clientY) => clamp(1 - (clientY - rect.top) / rect.height, 0, 1);
        const onMove = (ev) => {
          const s = getStep();
          s.on = true;
          s.vmax = Math.max(s.vmin, vAt(ev.clientY));
          updateCell(li, i);
        };
        const onUp = () => {
          bandTop.removeEventListener('pointermove', onMove);
          bandTop.removeEventListener('pointerup', onUp);
          bandTop.removeEventListener('pointercancel', onUp);
          commitSequencer(track);
        };
        try {
          bandTop.setPointerCapture(e.pointerId);
        } catch {}
        bandTop.addEventListener('pointermove', onMove);
        bandTop.addEventListener('pointerup', onUp);
        bandTop.addEventListener('pointercancel', onUp);
      });

      cell.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        e.preventDefault();
        setFocus(li, i);
        const rect = cell.getBoundingClientRect();
        const vAt = (clientY) => clamp(1 - (clientY - rect.top) / rect.height, 0, 1);
        const v0 = vAt(e.clientY);
        const slots = stepsPerBarFor(track);
        // AUDIT FIX: measured from a PLAIN cell, not from `rect` — the
        // head of a merged tie is span× wider, so re-dragging a tie moved
        // by span columns per column of travel.
        const columnWidth = (() => {
          const plain = [...gridEl.querySelectorAll('.seq-cell')]
            .find((el) => el.style.display !== 'none' && el.style.gridColumn === '');
          const w = plain ? plain.getBoundingClientRect().width : rect.width;
          return (w > 0 ? w : rect.width) + 3; // grid gap
        })();
        let gesture = null; // 'band' | 'tie' | 'gate'
        let tieEnd = i;
        // v21: which axis a vertical drag means is decided by where it
        // STARTED — lower half is the note's length, upper half the
        // velocity band it has always been. The fat top handle (its own
        // element) is unaffected either way.
        const gateZone = gateAxis && v0 <= 0.5;
        const pitchZone = pitchAxis && e.altKey;
        let pitch0 = null;
        let gate0 = SEQ_GATE_DEFAULT;

        /** Sideways drag merges the crossed steps into one tied note. */
        const applyTie = (end) => {
          const lane = laneSteps(lanes[li]);
          const last = clamp(end, i, slots - 1);
          for (let k = i; k <= last; k++) {
            lane[k].on = true;
            // null, not delete: an absent field survives the engine's
            // step merge — null is what actually unties there.
            if (k < last) lane[k].tie = true;
            else lane[k].tie = null;
            updateCell(li, k);
          }
          // Dragging back shortens the run: the steps beyond it lose the
          // tie they picked up on the way out.
          for (let k = last + 1; k <= tieEnd && k < slots; k++) {
            lane[k].tie = null;
            updateCell(li, k);
          }
          tieEnd = last;
          // v0.0.144 (his 119): "there's a view bug, you need to go out and
          // in to see the wide boxes." The merge into one wide box is drawn
          // by applyTieSpans, and the DRAG never called it — only the
          // keyboard T did, through commit(). So the boxes stayed separate
          // until something else rebuilt the grid, which is what closing and
          // reopening the editor does.
          applyTieSpans(li);
        };

        const onMove = (ev) => {
          const dx = ev.clientX - e.clientX;
          const dy = ev.clientY - e.clientY;
          if (!gesture) {
            if (Math.abs(dx) < 6 && Math.abs(dy) < 4) return;
            gesture = pitchZone ? 'pitch'
              : Math.abs(dx) > Math.abs(dy) ? 'tie' : gateZone ? 'gate' : 'band';
            if (gesture === 'gate') gate0 = stepGate(getStep());
            if (gesture === 'pitch') {
              const s = getStep();
              pitch0 = Number.isFinite(s.midi) ? s.midi : 60;
            }
          }
          if (gesture === 'pitch') {
            const s = getStep();
            s.on = true;
            s.midi = clamp(pitch0 + Math.round(-dy / 8), 0, 127);
            updateCell(li, i);
            return;
          }
          if (gesture === 'tie') {
            applyTie(i + Math.round(dx / Math.max(1, columnWidth)));
            return;
          }
          if (gesture === 'gate') {
            const s = getStep();
            s.on = true; // shaping a length implies the step should sound
            // A full cell height of travel covers the whole 0.1–2 span.
            setStepGate(s, gate0 + (vAt(ev.clientY) - v0) * (SEQ_GATE_MAX - SEQ_GATE_MIN));
            updateCell(li, i);
            return;
          }
          const v1 = vAt(ev.clientY);
          const s = getStep();
          s.on = true; // shaping a band implies the step should sound
          s.vmin = Math.min(v0, v1);
          s.vmax = Math.max(v0, v1);
          updateCell(li, i);
        };
        const finish = (toggleOnTap) => () => {
          cell.removeEventListener('pointermove', onMove);
          cell.removeEventListener('pointerup', up);
          cell.removeEventListener('pointercancel', cancel);
          let tapped = false;
          if (!gesture && toggleOnTap) {
            const s = getStep();
            s.on = !s.on;
            tapped = s.on; // a step switched ON by a tap is what wakes a silent track
            updateCell(li, i);
          }
          commitSequencer(track, { tapped });
        };
        const up = finish(true);
        const cancel = finish(false);
        try {
          cell.setPointerCapture(e.pointerId);
        } catch {}
        cell.addEventListener('pointermove', onMove);
        cell.addEventListener('pointerup', up);
        cell.addEventListener('pointercancel', cancel);
      });

      const probFromEvent = (ev) => {
        const r = probEl.getBoundingClientRect();
        const p = clamp((ev.clientX - r.left) / Math.max(1, r.width), 0, 1);
        const s = getStep();
        // The mini-bar drags the midpoint only — an existing {min,max}
        // shifts with it (width preserved) rather than collapsing.
        s.prob = shiftRangeMid(s.prob, Math.round(p * 20) / 20);
        updateCell(li, i);
      };
      probEl.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        e.preventDefault();
        setFocus(li, i);
        probFromEvent(e);
        const onMove = (ev) => probFromEvent(ev);
        const onUp = () => {
          probEl.removeEventListener('pointermove', onMove);
          probEl.removeEventListener('pointerup', onUp);
          probEl.removeEventListener('pointercancel', onUp);
          commitSequencer(track);
        };
        try {
          probEl.setPointerCapture(e.pointerId);
        } catch {}
        probEl.addEventListener('pointermove', onMove);
        probEl.addEventListener('pointerup', onUp);
        probEl.addEventListener('pointercancel', onUp);
      });

      cell.addEventListener('keydown', (e) => {
        const s = getStep();
        const nudge = 0.05;
        const snap = (v) => Math.round(v * 20) / 20;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          s.on = !s.on;
          commit({ tapped: s.on });
        } else if (e.key === 't' || e.key === 'T') {
          // Keyboard equivalent of the sideways tie drag.
          e.preventDefault();
          if (s.tie === true) s.tie = null; // null unties at the ENGINE too — a deleted key would survive its step merge
          else if (i < stepsPerBarFor(track) - 1) s.tie = true;
          commit();
        } else if (e.key === 'g' || e.key === 'G') {
          e.preventDefault();
          // v0.0.145: the keyboard equivalent of pressing a dot — the active
          // group if one is selected, otherwise the next free group slot,
          // which is the empty dot the row is now showing.
          const slots = groupSlots(li);
          const id = activeGroup && activeGroup.lane === li
            ? activeGroup.id
            : slots[slots.length - 1];
          setGroup(li, i, id);
        } else if (e.ctrlKey || e.metaKey) {
          // AUDIT FIX: a browser/OS chord is not a grid edit — ⌘T, ⌘G,
          // ⌘[ and friends were silently tying, grouping and re-probing
          // steps on their way past.
          return;
        } else if (pitchAxis && (e.key === 'p' || e.key === 'P')) {
          e.preventDefault();
          openPitchEditor(li, i, cellRefs[li][i].cell);
        } else if (e.key === 'Escape' && activeGroup) {
          // Drop the group selection so the next dot press starts fresh.
          e.preventDefault();
          activeGroup = null;
          repaintDots();
        } else if (gateAxis && (e.key === '-' || e.key === '_')) {
          // Keyboard pair for the note-length axis. '+' arrives as
          // Shift+'=' on most layouts, so both characters are accepted.
          e.preventDefault();
          setStepGate(s, stepGate(s) - SEQ_GATE_NUDGE);
          commit();
        } else if (gateAxis && (e.key === '=' || e.key === '+')) {
          e.preventDefault();
          setStepGate(s, stepGate(s) + SEQ_GATE_NUDGE);
          commit();
        } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          const d = e.key === 'ArrowUp' ? nudge : -nudge;
          if (e.shiftKey) {
            e.preventDefault();
            s.vmax = clamp(snap(s.vmax + d), s.vmin, 1);
            commit();
          } else if (e.altKey) {
            e.preventDefault();
            s.vmin = clamp(snap(s.vmin + d), 0, s.vmax);
            commit();
          } else if (lanes.length > 1) {
            e.preventDefault();
            setFocus(li + (e.key === 'ArrowDown' ? 1 : -1), i);
          } else {
            // Single-lane track: there's no other lane for plain
            // Up/Down to move focus to, so nudge the whole velocity
            // band (vmin+vmax together) instead of silently eating
            // the key (which would otherwise block page scroll for
            // nothing).
            e.preventDefault();
            const width = s.vmax - s.vmin;
            const vmin = clamp(snap(s.vmin + d), 0, 1 - width);
            s.vmin = vmin;
            s.vmax = clamp(snap(vmin + width), 0, 1);
            commit();
          }
        } else if (e.key === 'ArrowRight') {
          e.preventDefault();
          setFocus(li, i + 1);
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          setFocus(li, i - 1);
        } else if (e.key === 'Home') {
          e.preventDefault();
          setFocus(li, 0);
        } else if (e.key === 'End') {
          e.preventDefault();
          setFocus(li, stepsPerBarFor(track) - 1);
        } else if (e.key === '[' || e.key === ',') {
          e.preventDefault();
          // Moves the midpoint only — an existing {min,max} shifts with
          // it (width preserved), same policy as the pointer drag.
          s.prob = shiftRangeMid(s.prob, snap(rangeMid(s.prob) - nudge));
          commit();
        } else if (e.key === ']' || e.key === '.') {
          e.preventDefault();
          s.prob = shiftRangeMid(s.prob, snap(rangeMid(s.prob) + nudge));
          commit();
        } else if (e.key === '{' || e.key === '<') {
          // Shift+[ / Shift+, — narrow the drifting prob range around
          // its midpoint (narrowing to ~0 collapses back to a number).
          e.preventDefault();
          s.prob = resizeRangeWidth(s.prob, -nudge * 2);
          commit();
        } else if (e.key === '}' || e.key === '>') {
          // Shift+] / Shift+. — widen it (splitting a plain number into
          // a range on first widen).
          e.preventDefault();
          s.prob = resizeRangeWidth(s.prob, nudge * 2);
          commit();
        }
      });
    }

    // -- v21 lane operations (percussion) -------------------------------
    // Every one of these ends in commitLanes(), which repairs the list,
    // re-keys the step map to it, re-renders and pushes lanes+patterns to
    // the engine in one setParams — so a lane and its steps are never
    // briefly out of step with each other.

    function commitLanes(focusLaneId) {
      const t = trackSettings();
      t.lanes = normalisePercLanes(t.lanes);
      normaliseSequencerList(t, track);
      lanes = laneListFor(track, t);
      focusPos = { lane: Math.min(focusPos.lane, lanes.length - 1), step: focusPos.step };
      render();
      commitSequencer(track);
      if (onLanes) onLanes();
      if (focusLaneId) {
        const index = lanes.findIndex((lane) => lane.key === focusLaneId);
        const name = laneNameButtons[index];
        if (name) name.focus();
      }
    }

    function addLane() {
      const t = trackSettings();
      if (t.lanes.length >= PERC_MAX_LANES) return;
      const at = laneInsertIndex(t.lanes, PERC_NEW_LANE_KIND);
      const id = nextLaneId(t.lanes);
      // "Nearest" is the lane it lands beside — the one above it, or the
      // one below when it lands at the top. Copying that pattern is what
      // makes a new tom/cymbal lane immediately playable rather than an
      // empty row to fill in from scratch.
      const nearest = t.lanes[at - 1] || t.lanes[at] || null;
      t.lanes.splice(at, 0, {
        id,
        label: `Lane ${t.lanes.length + 1}`,
        kind: PERC_NEW_LANE_KIND,
      });
      for (const seq of list()) {
        const source = nearest && isPlainObject(seq.steps) ? seq.steps[nearest.id] : null;
        seq.steps[id] = source
          ? structuredClone(source)
          : defaultLane(PERC_NEW_LANE_KIND, laneSlotsForBeats(t.stepBeats));
      }
      commitLanes(id);
    }

    function removeLane(index) {
      const t = trackSettings();
      const lane = t.lanes[index];
      if (!lane || PERC_BUILTIN_LANES.includes(lane.id)) return;
      t.lanes.splice(index, 1);
      for (const seq of list()) {
        if (isPlainObject(seq.steps)) delete seq.steps[lane.id];
      }
      // A removed lane takes its kit-editor overrides with it too — ids are
      // reused (lane4 removed, lane4 added), and inheriting the old lane's
      // sound would be a ghost the user never asked for.
      const bank = isPlainObject(page.settings.patches[track]) ? page.settings.patches[track] : null;
      for (const voiceId of Object.keys(bank || {})) {
        const patch = bank[voiceId];
        if (!isPlainObject(patch) || !isPlainObject(patch.perKind)) continue;
        if (!(lane.id in patch.perKind)) continue;
        delete patch.perKind[lane.id];
        if (!Object.keys(patch.perKind).length) delete patch.perKind;
        sendPatch(track, voiceId, patch);
      }
      commitLanes();
      // The × that was pressed went with its row, and the redraw dropped
      // focus to the page. Land on the neighbouring lane's × — the one that
      // moved up into its place, else the one above — or on Add lane.
      // Read from the page, not this closure, and again once the editor has
      // settled: the commit can rebuild the whole of it a moment later, and
      // then this grid and its Add lane are gone too.
      const land = () => {
        const live = gridEl.isConnected ? gridEl.parentElement : document.getElementById(`voice-editor-${track}`);
        const heads = live?.querySelectorAll('.seq-lane-head') || [];
        const removeAt = (i) => (heads[i] ? heads[i].querySelector('.seq-lane-remove') : null);
        const next = removeAt(index) || removeAt(index - 1)
          || (addLaneButton.isConnected ? addLaneButton : live?.querySelector('.seq-lane-add'));
        if (next && typeof next.focus === 'function') next.focus();
      };
      page.lastPress = null; // this press knows its own successor
      land();
      for (const ms of [0, 300]) {
        setTimeout(() => {
          const now = document.activeElement;
          if (!now || now === document.body || !now.isConnected) land();
        }, ms);
      }
    }

    function renameLane(index, text) {
      const t = trackSettings();
      const lane = t.lanes[index];
      const name = String(text || '').trim().slice(0, 32);
      if (!lane || !name || name === lane.label) return;
      lane.label = name;
      commitLanes(lane.id);
    }

    function setLaneKind(index, kind) {
      const t = trackSettings();
      const lane = t.lanes[index];
      if (!lane || PERC_BUILTIN_LANES.includes(lane.id)) return;
      if (!PERC_LANE_KINDS.some(([k]) => k === kind)) return;
      lane.kind = kind;
      commitLanes(lane.id);
    }

    function moveLane(from, to) {
      const t = trackSettings();
      const target = clamp(to, 0, t.lanes.length - 1);
      if (from === target || !t.lanes[from]) return;
      const [lane] = t.lanes.splice(from, 1);
      t.lanes.splice(target, 0, lane);
      commitLanes(lane.id);
    }

    addLaneButton.addEventListener('click', addLane);

    let laneNameButtons = [];

    /**
     * One lane's header: a grip, the click-to-type name, the kind picker
     * (which of the kit's sounds it plays), the two move buttons and —
     * for a user lane — remove. Rendered as a row of its own so the grid
     * keeps to rows-of-cells; the built-in lanes get everything except
     * remove, which is what "built-ins protected" means here.
     */
    function buildLaneHead(lane, index) {
      const headRow = document.createElement('div');
      headRow.className = 'seq-lane seq-lane-head-row';
      headRow.setAttribute('role', 'row');
      const head = document.createElement('div');
      head.className = 'seq-lane-head';
      head.setAttribute('role', 'rowheader');
      headRow.append(head);
      if (!laneAxis) {
        const text = document.createElement('span');
        text.className = 'seq-lane-label';
        text.textContent = lane.label;
        head.append(text);
        return headRow;
      }

      const grip = document.createElement('button');
      grip.type = 'button';
      grip.className = 'seq-lane-grip';
      grip.textContent = '⠿';
      grip.setAttribute('aria-label', `Drag to move the ${lane.label} lane`);
      head.append(grip);

      const name = document.createElement('button');
      name.type = 'button';
      name.className = 'seq-lane-label seq-lane-name typable';
      name.textContent = lane.label;
      name.setAttribute('aria-label', `${lane.label} lane — click to rename`);
      name.addEventListener('click', () => {
        const input = document.createElement('input');
        input.type = 'text';
        input.className = 'typable-input seq-lane-input';
        input.value = lane.label;
        input.setAttribute('aria-label', `${lane.label} lane name`);
        head.replaceChild(input, name);
        input.focus();
        input.select();
        let done = false;
        const finish = (save) => {
          if (done) return;
          done = true;
          const value = input.value;
          if (input.parentNode === head) head.replaceChild(name, input);
          if (save) renameLane(index, value);
          else name.focus();
        };
        input.addEventListener('keydown', (event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            finish(true);
          } else if (event.key === 'Escape') {
            event.preventDefault();
            finish(false);
          }
        });
        input.addEventListener('blur', () => finish(true));
      });
      // Alt+↑/↓ from the name is the keyboard reorder — plain arrows stay
      // free for moving around the grid itself.
      name.addEventListener('keydown', (event) => {
        if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
        event.preventDefault();
        moveLane(index, index + (event.key === 'ArrowDown' ? 1 : -1));
      });
      head.append(name);

      const kindNote = () => document.createElement('span');
      const builtin = PERC_BUILTIN_LANES.includes(lane.key);
      // v0.0.65: a built-in lane gets NO sound picker. It used to get a
      // DISABLED one whose only option was the lane's own name, so the
      // editor showed three greyed dropdowns each repeating the row label
      // beside them — the owner's "unusable dropdowns between drum
      // instruments". A control that cannot be used and says nothing new
      // is worse than no control. A user-added lane still gets one,
      // because there it is a real choice.
      if (builtin) {
        head.append(kindNote(lane));
      } else {
      const kind = document.createElement('select');
      kind.className = 'seq-lane-kind';
      kind.setAttribute('aria-label', `${lane.label} lane sound`);
      for (const [value, kindLabel] of PERC_LANE_KINDS) {
        const option = document.createElement('option');
        option.value = value;
        option.textContent = kindLabel;
        kind.append(option);
      }
      kind.value = lane.kind;
      // A built-in lane IS its kind — the engine fixes that pairing, so
      // the picker shows the mapping without offering to break it.
      kind.disabled = builtin;
      kind.addEventListener('change', () => setLaneKind(index, kind.value));
      describe(
        kind,
        builtin
          ? 'A built-in lane always plays its own sound; rename it or move it instead.'
          : 'Which of the kit’s sounds this lane plays.'
      );
      head.append(kind);
      }

      // v0.0.66 (owner, item 77): "don't let minor things like title
      // editing and ordering take up a tonne of UI space, when people will
      // mainly be editing normally."
      //
      // Reordering and removing are rare; playing with the pattern is the
      // whole point of the panel. So the ▲ ▼ × controls no longer sit in
      // every lane header permanently — they appear on hover or focus, and
      // are always present to a screen reader and to the keyboard, which
      // is what stops "tidier" meaning "unreachable". The grip still drags
      // at any time and Alt+↑/↓ from the name still reorders, so nothing
      // that worked before stopped working.
      const tools = document.createElement('span');
      tools.className = 'seq-lane-tools';
      const move = (delta, glyph, what) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'round-button seq-lane-move';
        button.textContent = glyph;
        button.setAttribute('aria-label', `Move the ${lane.label} lane ${what}`);
        button.disabled = delta < 0 ? index === 0 : index === lanes.length - 1;
        button.addEventListener('click', () => moveLane(index, index + delta));
        tools.append(button);
      };
      move(-1, '▲', 'up');
      move(1, '▼', 'down');
      head.append(tools);

      if (!builtin) {
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'round-button seq-lane-remove';
        remove.textContent = '×';
        remove.setAttribute('aria-label', `Remove the ${lane.label} lane`);
        remove.addEventListener('click', () => removeLane(index));
        describe(remove, 'Remove this lane and its pattern.');
        tools.append(remove);
      }

      // Pointer reorder: the grip drags, and the lane lands on whichever
      // header its release is nearest. Nothing re-renders mid-drag, so the
      // element under the captured pointer stays put until the drop.
      grip.addEventListener('pointerdown', (event) => {
        if (event.pointerType === 'mouse' && event.button !== 0) return;
        event.preventDefault();
        const heads = Array.from(gridEl.querySelectorAll('.seq-lane-head'));
        const centres = heads.map((el) => {
          const rect = el.getBoundingClientRect();
          return rect.top + rect.height / 2;
        });
        const nearestTo = (clientY) => {
          let best = index;
          let bestDistance = Infinity;
          centres.forEach((centre, k) => {
            const distance = Math.abs(clientY - centre);
            if (distance < bestDistance) {
              bestDistance = distance;
              best = k;
            }
          });
          return best;
        };
        head.classList.add('seq-lane-dragging');
        const onMove = (ev) => {
          const target = nearestTo(ev.clientY);
          heads.forEach((el, k) => el.classList.toggle('seq-lane-drop', k === target && k !== index));
        };
        const onUp = (ev) => {
          grip.removeEventListener('pointermove', onMove);
          grip.removeEventListener('pointerup', onUp);
          grip.removeEventListener('pointercancel', onCancel);
          heads.forEach((el) => el.classList.remove('seq-lane-drop'));
          head.classList.remove('seq-lane-dragging');
          moveLane(index, nearestTo(ev.clientY));
        };
        const onCancel = () => {
          grip.removeEventListener('pointermove', onMove);
          grip.removeEventListener('pointerup', onUp);
          grip.removeEventListener('pointercancel', onCancel);
          heads.forEach((el) => el.classList.remove('seq-lane-drop'));
          head.classList.remove('seq-lane-dragging');
        };
        try {
          grip.setPointerCapture(event.pointerId);
        } catch {}
        grip.addEventListener('pointermove', onMove);
        grip.addEventListener('pointerup', onUp);
        grip.addEventListener('pointercancel', onCancel);
      });

      laneNameButtons[index] = name;
      return headRow;
    }

    /**
     * The kit's variant schedule and fills as rules (engine:
     * sanitiseTabRule), on the rule primitive. VARIANT: Now is the tab
     * playing, Chance is how likely a redraw is at its When (Auto follows
     * the tabs' own Shuffle weights / In order; 0 holds), Pool is the
     * tabs a redraw may land on. FILL: Now is the fill tab, Chance how
     * likely a one-bar fill is at its When (bar, the last bar of each
     * section, or once), Pool the tabs a fill is drawn from — and a fill
     * tab only ever plays as a fill. Until a person moves one, each shows
     * the rule the tabs' weights already follow (kitBankRules: a compiled
     * Energy fill reads "20 %"), unmarked.
     */
    function buildKitRules() {
      const host = document.createElement('div');
      host.className = 'seq-tab-rules';
      const keys = ['variantRule', 'fillRule'];
      const handles = {};
      const knobs = {};
      const panels = {};
      const tabName = (tab) => `Tab ${Number(tab) + 1}`;
      const own = (key) => (isPlainObject(page.settings.tracks.percussion[key]) ? page.settings.tracks.percussion[key] : null);
      function derive(key) {
        const read = page.genreCompiler && typeof page.genreCompiler.kitBankRules === 'function'
          ? page.genreCompiler.kitBankRules(list(), page.settings.tracks.percussion.sequencerAdvance)
          : null;
        const fallback = key === 'variantRule'
          ? { chance: 1, when: 'bar', order: 'weight', pool: list().map((unused, tab) => ({ tab, weight: 1 })) }
          : { chance: 0, when: 'bar', order: 'weight', pool: [] };
        return read && read[key] ? structuredClone(read[key]) : fallback;
      }
      /** The rule as shown: the person's, else what the tabs already do. */
      function shown(key) {
        const rule = own(key);
        if (rule) return rule;
        const derived = derive(key);
        // Unruled, which tab plays IS the tabs' own law: Auto.
        if (key === 'variantRule') derived.chance = null;
        return derived;
      }
      function ensure(key) {
        if (!own(key)) {
          const rule = derive(key);
          if (key === 'variantRule') rule.chance = null;
          page.settings.tracks.percussion[key] = rule;
        }
        return page.settings.tracks.percussion[key];
      }
      function commit(key) {
        const rule = own(key);
        engine.setParams({ tracks: { percussion: { [key]: rule ? structuredClone(rule) : null } } });
        persistSettings();
        // The dial that made this edit already shows it: redrawing it
        // mid-gesture would fight the hand.
        committing = true;
        try { renderTabs(); } finally { committing = false; }
      }
      let committing = false;
      const nowText = (key) => {
        if (key === 'fillRule') {
          const rule = shown('fillRule');
          return rule.pool.length && rule.chance > 0 ? rule.pool.map((entry) => tabName(entry.tab)).join(', ') : 'No fill';
        }
        let playing = 0;
        let filling = false;
        try {
          const kit = engine.getResolved().tracks.percussion;
          if (Number.isFinite(kit.sequencer)) playing = kit.sequencer;
          filling = kit.fill === true;
        } catch {}
        return `${tabName(playing)}${filling ? ' · fill' : ''} playing`;
      };
      const openTab = (tab) => {
        if (!Number.isFinite(tab) || tab < 0 || tab >= list().length) return;
        active = tab;
        render();
      };
      const HINTS = {
        variantRule: {
          now: 'The tab playing now. Press to open it in the grid below.',
          chance: 'Chance: how likely the kit is to move to another tab from its pool, at each bar, each new section, or once when it comes in (the When beside it). 0 reads Hold and keeps the tab playing for good; at the left detent, Auto, the tabs\u2019 own By weight or In turn decide. It holds one value rather than a range: it is already a chance, rolled afresh each time.',
          when: 'When the tab may be redrawn: at every bar, at the first bar of every new section, or once, when the kit comes in.',
          pool: 'The tabs a redraw may land on, in order and weighted: by weight draws among them (the playing tab included), in turn steps to the next. Empty holds. A tab the fill rule owns is stepped over.',
        },
        fillRule: {
          now: 'The tab a fill plays. Press to open it in the grid below.',
          chance: 'Chance: how likely a fill is \u2014 one bar of a fill tab, then straight back to the tab it interrupted. Off means no fills. A tab in the fill pool plays only as a fill. It holds one value rather than a range: it is already a chance, rolled afresh each time.',
          when: 'When a fill may come: at any bar, on the last bar of every section (a fill into the next), or once, into the second section.',
          pool: 'The tabs a fill is drawn from, by weight or in turn. Empty means no fills.',
        },
      };
      for (const key of keys) {
        const fill = key === 'fillRule';
        const rule = shown(key);
        const row = document.createElement('div');
        row.className = 'vary-row rule-row seq-tab-rule';
        const handle = page.ruleApi.createRule(row, {
          id: fill ? 'kit-fill' : 'kit-variant',
          name: fill ? 'Fill' : 'Variant',
          level: ruleLevel(),
          describe,
          now: {
            text: nowText(key),
            hint: HINTS[key].now,
            onOpen: () => {
              if (fill) {
                const pool = shown('fillRule').pool;
                if (pool.length) openTab(pool[0].tab);
                return;
              }
              try { openTab(engine.getResolved().tracks.percussion.sequencer ?? 0); } catch {}
            },
          },
          chance: {
            when: rule.when,
            whenIds: { select: `kit-${fill ? 'fill' : 'variant'}-when` },
            onWhen: (value) => {
              ensure(key).when = value;
              commit(key);
            },
          },
          pool: {
            rows: [],
            order: rule.order,
            labelOf: tabName,
            empty: fill ? 'empty \u2014 no fills' : 'empty \u2014 the tab playing, and only that',
            hint: HINTS[key].pool,
            ids: { edit: `kit-${fill ? 'fill' : 'variant'}-pool` },
            onEdit: () => {
              panels[key].hidden = !panels[key].hidden;
              drawPool(key);
            },
          },
        });
        describe(handle.when, HINTS[key].when, { replace: true });
        host.append(row);
        mountedRules.add(handle, handle.el);
        handles[key] = handle;
        // Chance: raw 0 is Auto (variant only), 1 is Hold / Off, 2..21 are 5..100 %.
        const rawOf = (chance) => (chance === null || chance === undefined ? 0 : 1 + Math.round(clamp(chance, 0, 1) * 20));
        const fromRaw = (raw) => (Math.round(raw) <= 0 && !fill ? null : varyPct(Math.max(1, Math.round(raw))));
        const label = (raw) => (Math.round(raw) <= 0 ? 'Auto' : Math.round(raw) === 1 ? (fill ? 'Off' : 'Hold') : pctFormat(varyPct(raw)));
        const onChance = (raw) => {
          const r = ensure(key);
          r.chance = fromRaw(raw);
          // A fill with nothing to play: the bank's own fill tab, else the last tab.
          if (fill && r.chance > 0 && !r.pool.length) {
            const read = derive('fillRule');
            r.pool = read.pool.length ? read.pool : [{ tab: list().length - 1, weight: 1 }];
          }
          commit(key);
        };
        const cell = document.createElement('div');
        cell.className = 'vary-knob';
        handle.chanceSlot.append(cell);
        let built = false;
        if (page.knobApi) {
          try {
            knobs[key] = page.knobApi.createKnob(cell, {
              label: 'Chance',
              min: fill ? 1 : 0,
              max: 21,
              step: 1,
              value: rawOf(rule.chance),
              marks: fill ? [1] : [0],
              format: label,
              // Typed entry reads a percentage, the number the readout shows.
              parse: (pct) => 1 + Math.round(clamp(pct, 0, 100) / 5),
              // Single-valued on purpose, as Loop chance is
              // (docs/engine-v2-contract.md, the kit's tab rules): the
              // chance is already a probability rolled afresh at every
              // When, so a span would be a chance of a chance, and its
              // left end is named positions (Auto, Hold / Off).
              allowRange: false,
              onRangeRefused: () =>
                sayUnderDials(
                  `${fill ? 'Fill' : 'Kit'} chance holds one value \u2014 it is already a chance, rolled afresh at every When, ` +
                    `so the ${fill ? 'fills come' : 'kit moves'} unevenly on ${fill ? 'their' : 'its'} own. ` +
                    `Drag it up or down to set how often.`,
                  undefined,
                  { hold: true }
                ),
              defaultValue: fill ? 1 : 0,
              onInput: onChance,
            });
            describe(knobs[key].el, HINTS[key].chance);
            built = true;
          } catch {
            cell.innerHTML = '';
          }
        }
        if (!built) {
          const input = document.createElement('input');
          input.type = 'range';
          input.id = `kit-${fill ? 'fill' : 'variant'}-chance`;
          input.min = fill ? '1' : '0';
          input.max = '21';
          input.step = '1';
          input.value = String(rawOf(rule.chance));
          input.setAttribute('aria-label', `${fill ? 'Fill' : 'Variant'} chance`);
          input.addEventListener('input', () => onChance(Number(input.value)));
          describe(input, HINTS[key].chance);
          cell.append(input);
          knobs[key] = { set: (v) => { input.value = String(v); } };
        }
        knobs[key].rawOf = rawOf;
        const panel = document.createElement('div');
        panel.className = 'seq-tab-pool';
        panel.id = `kit-${fill ? 'fill' : 'variant'}-pool-editor`;
        panel.hidden = true;
        host.append(panel);
        panels[key] = panel;
      }

      /** The pool editor: every tab, in pool order first; tick, weigh, reorder; by weight or in turn. */
      function drawPool(key) {
        const panel = panels[key];
        if (panel.hidden) return;
        panel.innerHTML = '';
        const rule = shown(key);
        const n = list().length;
        const fillTabs = new Set(key === 'variantRule' ? shown('fillRule').pool.map((entry) => entry.tab) : []);
        const inPool = rule.pool.map((entry) => entry.tab);
        const order = [...inPool, ...[...Array(n).keys()].filter((tab) => !inPool.includes(tab))];
        const edit = (fn) => {
          const r = ensure(key);
          fn(r);
          commit(key);
          drawPool(key);
        };
        for (const tab of order) {
          const at = inPool.indexOf(tab);
          const entry = at >= 0 ? rule.pool[at] : null;
          const row = document.createElement('div');
          row.className = 'blend-row seq-tab-pool-row';
          row.dataset.tab = String(tab);
          const lab = document.createElement('label');
          const tick = document.createElement('input');
          tick.type = 'checkbox';
          tick.checked = Boolean(entry);
          tick.addEventListener('change', () => edit((r) => {
            if (tick.checked) r.pool.push({ tab, weight: 1 });
            else r.pool = r.pool.filter((e) => e.tab !== tab);
          }));
          lab.append(tick, ` ${tabName(tab)}${fillTabs.has(tab) ? ' (a fill)' : ''}`);
          const weight = document.createElement('input');
          weight.type = 'number';
          weight.min = '0.01';
          weight.max = '100';
          weight.step = '0.5';
          weight.value = String(entry ? entry.weight : 1);
          weight.disabled = !entry || rule.order === 'turn';
          weight.setAttribute('aria-label', `${tabName(tab)} weight`);
          weight.addEventListener('change', () => {
            const w = parseFloat(weight.value);
            if (!Number.isFinite(w) || w <= 0) return;
            edit((r) => { const e = r.pool.find((x) => x.tab === tab); if (e) e.weight = clamp(w, 0.01, 100); });
          });
          const move = (dir, text) => {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'secondary-button';
            b.textContent = text;
            b.disabled = !entry || at + dir < 0 || at + dir >= inPool.length;
            b.setAttribute('aria-label', `Move ${tabName(tab)} ${dir < 0 ? 'up' : 'down'}`);
            b.addEventListener('click', () => edit((r) => {
              const i = r.pool.findIndex((x) => x.tab === tab);
              const j = i + dir;
              if (i < 0 || j < 0 || j >= r.pool.length) return;
              [r.pool[i], r.pool[j]] = [r.pool[j], r.pool[i]];
            }));
            return b;
          };
          row.append(lab, weight, move(-1, '\u25b2'), move(1, '\u25bc'));
          panel.append(row);
        }
        const orderSelect = document.createElement('select');
        orderSelect.className = 'genre-select';
        orderSelect.setAttribute('aria-label', `${key === 'fillRule' ? 'Fill' : 'Variant'} pool order`);
        for (const [value, text] of [['weight', 'By weight'], ['turn', 'In turn']]) {
          const option = document.createElement('option');
          option.value = value;
          option.textContent = text;
          orderSelect.append(option);
        }
        orderSelect.value = rule.order;
        orderSelect.addEventListener('change', () => edit((r) => { r.order = orderSelect.value; }));
        const actions = document.createElement('div');
        actions.className = 'blend-actions';
        const reset = document.createElement('button');
        reset.type = 'button';
        reset.className = 'secondary-button';
        reset.textContent = key === 'fillRule' ? 'Back to the tabs\u2019 weights' : 'Back to Auto';
        reset.disabled = !own(key);
        reset.addEventListener('click', () => {
          delete page.settings.tracks.percussion[key];
          commit(key);
          drawPool(key);
        });
        describe(reset, 'Drop this rule: the tabs\u2019 own By weight or In turn decide again.');
        actions.append(orderSelect, reset);
        panel.append(actions);
      }

      function refresh() {
        host.hidden = list().length < 2;
        for (const key of keys) {
          const rule = shown(key);
          const handle = handles[key];
          handle.setNow(nowText(key));
          handle.setWhen(rule.when);
          handle.setPool(rule.pool.map((entry) => ({ id: String(entry.tab), weight: entry.weight })), rule.order);
          handle.setMark(Boolean(own(key)));
          if (!committing && knobs[key] && typeof knobs[key].set === 'function') knobs[key].set(knobs[key].rawOf(rule.chance));
          drawPool(key);
        }
      }
      // The Now of the variant follows the kit live: the bar event fires
      // before the bar's tab is chosen, so it reads a tick later.
      // Unsubscribed by the sequencer's destroy() as well as lazily on a
      // bar: a STOPPED engine fires no bars, so each kit-editor rebuild
      // while stopped used to leave one more listener (and the whole
      // detached editor it closes over) on the engine until Play.
      const off = engine.on('bar', () => setTimeout(() => {
        if (!host.isConnected) { off(); return; }
        handles.variantRule.setNow(nowText('variantRule'));
      }, 0));
      return {
        host,
        refresh,
        destroy: off,
        supersedes: () => {
          const rule = own('variantRule');
          return Boolean(rule && rule.chance !== null);
        },
      };
    }

    function renderTabs() {
      const seqs = list();
      tabs.innerHTML = '';
      // A single sequencer needs no chooser and no transition weight —
      // the strip only earns its space once there's something to pick
      // between. "+" stays, so a second one is always one click away.
      tabsRow.classList.toggle('seq-tabs-single', seqs.length < 2);
      seqs.forEach((unused, index) => {
        const input = document.createElement('input');
        input.type = 'radio';
        input.name = `seq-pick-${track}`;
        input.id = `seq-pick-${track}-${index}`;
        input.value = String(index);
        input.checked = index === active;
        const lab = document.createElement('label');
        lab.htmlFor = input.id;
        lab.textContent = String(index + 1);
        input.addEventListener('change', () => {
          if (!input.checked) return;
          active = index;
          render();
        });
        tabs.append(input, lab);
      });
      addButton.disabled = seqs.length >= SEQ_MAX;
      const chained = page.settings.tracks[track].sequencerAdvance === 'chain';
      orderWrap.hidden = seqs.length < 2 || !engineCaps.chainMode;
      for (const radio of orderRadios) {
        radio.checked = radio.value === (chained ? 'chain' : 'weights');
      }
      // A chained list ignores its weights: hiding the box is the honest
      // rendering of that, not a convenience.
      weightWrap.hidden = chained || seqs.length < 2;
      // A variant rule with a Chance of its own decides which tab plays;
      // By weight / In turn and the weights then do nothing, so they go.
      if (kitRules) {
        kitRules.refresh();
        if (kitRules.supersedes()) {
          orderWrap.hidden = true;
          weightWrap.hidden = true;
        }
      }
      weightInput.value = String(seqs[0].weights[active] ?? 1);
      weightInput.setAttribute('aria-label', `Sequencer ${active + 1} weight`);
    }

    addButton.addEventListener('click', () => {
      const seqs = list();
      if (seqs.length >= SEQ_MAX) return;
      seqs.push(structuredClone(current()));
      normaliseSequencerList(page.settings.tracks[track], track);
      active = list().length - 1;
      render();
      commitSequencer(track);
    });

    weightInput.addEventListener('input', () => {
      const parsed = parseFloat(weightInput.value);
      if (!Number.isFinite(parsed)) return; // mid-edit blank keeps the stored value
      const w = clamp(parsed, 0, 100);
      // One number per sequencer: "how likely everyone is to hand over to
      // this one", written into every sequencer's transition row.
      for (const seq of list()) seq.weights[active] = w;
      commitSequencer(track);
    });

    /**
     * The grid drew even columns while the engine played them swung. Each
     * column is now as wide as its step lasts; the narrowest keeps the
     * 22 px every column has always been allowed, so a swung bar scrolls a
     * little sooner on a phone. No swing: the stylesheet's even columns.
     */
    function syncSwing() {
      const edges = slotEdgesFor(track);
      const widths = edges.slice(1).map((edge, i) => edge - edges[i]);
      const least = Math.min(...widths);
      if (!(least > 0) || widths.every((w) => Math.abs(w - least) < 1e-6)) {
        root.style.removeProperty('--seq-columns');
        return;
      }
      root.style.setProperty('--seq-columns', widths
        .map((w) => `minmax(${Math.round((22 * w) / least)}px, ${+(w / least).toFixed(3)}fr)`)
        .join(' '));
    }

    function render() {
      // A structural redraw — tab switch, metre change, lane add/remove —
      // invalidates the paint selection: activeGroup is keyed by lane
      // INDEX against the lane list being rebuilt, and group ids restart
      // from 0 on every sequencer, so a selection carried across a redraw
      // painted steps into an unrelated group on whatever lane now holds
      // that index. Escape drops it mid-grid; this drops it on rebuild.
      activeGroup = null;
      const n = stepsPerBarFor(track);
      const pulseStarts = pulseStartsFor(track, n);
      const pulseSet = new Set(pulseStarts);
      root.style.setProperty('--seq-cols', String(n));
      syncSwing();
      beatsEl.innerHTML = '';
      gridEl.innerHTML = '';
      cellRefs = lanes.map(() => []);
      laneNameButtons = [];
      addLaneButton.disabled = lanes.length >= PERC_MAX_LANES;
      root.classList.toggle('seq-app', !owned());
      renderTabs();
      syncResolutionUI();
      for (let i = 0; i < n; i++) {
        const b = document.createElement('span');
        const pulseIndex = pulseStarts.indexOf(i);
        if (pulseIndex !== -1) {
          b.textContent = String(pulseIndex + 1);
          b.className = 'seq-beat-mark';
        }
        beatsEl.append(b);
      }
      lanes.forEach((lane, li) => {
        // v0.0.93 (his 89/105): probability-group dots sit BELOW the
        // lane's cells, beside the probability bars — notes and pitch at
        // the top, chance and grouping together at the bottom, which is
        // his reading order. Still their own grid row — row > gridcell >
        // button, the standard "gridcell owning a widget" shape.
        const dotRow = document.createElement('div');
        dotRow.className = 'seq-lane seq-dot-row';
        dotRow.setAttribute('role', 'row');
        const row = document.createElement('div');
        row.className = 'seq-lane';
        row.setAttribute('role', 'row');
        const headRow = lane.key ? buildLaneHead(lane, li) : null;
        // Per-lane tint, derived from the track's own colour so a kit of
        // eight lanes still reads as one instrument: the top lane wears
        // the accent at full strength and each one below it is mixed
        // further back towards the panel.
        if (lane.key) {
          const mix = lanes.length > 1 ? 100 - Math.round((li / (lanes.length - 1)) * 55) : 100;
          const tint = `color-mix(in srgb, var(--track-accent, var(--link)) ${mix}%, var(--panel))`;
          for (const el of [headRow, dotRow, row]) {
            el.classList.add('seq-lane-tinted');
            el.style.setProperty('--lane-tint', tint);
          }
        }
        // The probability mini-bars sit on the grid line directly under
        // their cells (same columns, so each bar is tied to its step),
        // but a role="row" must only own gridcell children — so they
        // get a row of their own rather than living inside the cell row
        // above. It is a drawing: each step's name already says its chance,
        // so the whole row is hidden from a screen reader, not an empty one.
        const probRow = document.createElement('div');
        probRow.className = 'seq-lane seq-prob-row';
        probRow.setAttribute('aria-hidden', 'true');
        for (let i = 0; i < n; i++) {
          const dotCell = document.createElement('div');
          dotCell.className = 'seq-dot-cell';
          dotCell.setAttribute('role', 'gridcell');
          // v0.0.145 (his 119): "once one dot is selected, a second empty
          // dot should appear next to it to allow a second probability
          // group, then third, etc." So a cell carries one dot per group the
          // lane uses PLUS an empty one for the next group — the way to
          // start a second group is visible instead of being "press Escape
          // first, then a dot", which nothing on screen ever said.
          dotCell.append(...buildDots(li));
          dotRow.append(dotCell);
          const dot = dotCell.firstElementChild;
          const cell = document.createElement('div');
          cell.className = 'seq-cell';
          cell.setAttribute('role', 'gridcell');
          if (pulseSet.has(i)) cell.classList.add('seq-cell-beat');
          cell.tabIndex = -1;
          const band = document.createElement('span');
          band.className = 'seq-band';
          const bandTop = document.createElement('span');
          bandTop.className = 'seq-band-top';
          // v0.0.75: where the app's chosen notes sit in pitch. Empty and
          // invisible until a note actually lands here, so a percussion
          // grid (whose midi numbers are kit slots, not pitches) and a
          // silent track both look exactly as they did.
          const pitch = document.createElement('span');
          pitch.className = 'seq-pitch';
          pitch.setAttribute('aria-hidden', 'true');
          cell.append(band, bandTop, pitch);
          const prob = document.createElement('span');
          prob.className = 'seq-prob';
          prob.setAttribute('aria-hidden', 'true');
          const probFill = document.createElement('span');
          probFill.className = 'seq-prob-fill';
          prob.append(probFill);
          probRow.append(prob);
          cellRefs[li][i] = { cell, band, bandTop, probFill, dot, dots: [...dotCell.children], pitch };
          wireCell(li, i, cell, prob, bandTop, dot);
          row.append(cell);
        }
        if (headRow) gridEl.append(headRow);
        gridEl.append(row, probRow, dotRow);
        applyTieSpans(li);
      });
      for (let li = 0; li < lanes.length; li++) {
        for (let i = 0; i < n; i++) updateCell(li, i);
      }
      // A rebuild throws the cells away; the app's own notes survive it,
      // so repaint them onto the new ones rather than waiting for the next
      // bar to arrive.
      paintChosen();
      paintPitch();
      focusPos = {
        lane: Math.min(focusPos.lane, lanes.length - 1),
        step: Math.min(focusPos.step, n - 1),
      };
      cellRefs[focusPos.lane][focusPos.step].cell.tabIndex = 0;
      setPlayhead(playhead);
    }

    /**
     * v14 playhead: the sounding step lights white. Driven from bar/note
     * events at step rate (see schedulePlayhead) — a class swap on two
     * DOM nodes, never a rAF loop.
     */
    /**
     * v0.0.67 — the grid shows what the app actually chose.
     *
     * The first thing on the agreed plan, and the thing everything else
     * depends on: "Right now the app decides the chords, the rhythm and
     * which notes get played, and shows you none of it." In Auto the grid
     * rendered only steps a user had typed, so the panel was blank while
     * the engine played a full pattern through it — undimmed, unannotated,
     * with a playhead sweeping across nothing.
     *
     * The engine already emits every scheduled note (track, lane, time,
     * velocity). This turns that stream into the grid's own coordinates
     * and paints it as a layer BENEATH the user's steps: a chosen step is
     * outlined, a step the user typed is filled. The two are deliberately
     * different marks, because the difference between "the app decided
     * this" and "I decided this" is the whole point of showing it.
     *
     * It is a READOUT and holds no state the engine reads back. Editing a
     * step still writes the sequencer exactly as before.
     */
    const chosen = new Map(); // laneKey -> Set of step indices
    let chosenBar = -1;
    let lastBarChosen = new Map(); // the bar before chosenBar, whole

    /**
     * v0.0.75 — the other half of step 1: the app's chosen PITCHES.
     *
     * v0.0.67 made the rhythm visible and the owner's next line was the
     * obvious one: "a bass line's rhythm is now visible and its notes are
     * not." The engine's note event has always carried `midi`; nothing was
     * reading it here, so the grid could show you WHEN the app plays and
     * never WHICH NOTE.
     *
     * Drawn as a tick inside the step, positioned by pitch, so a line's
     * SHAPE is readable across a bar without reading a single name — which
     * is what a grid is for. The names are on the cell itself (title and
     * aria-label) and the range being drawn is stated under the grid,
     * because a contour with no scale beside it is a picture, not a
     * readout.
     *
     * Percussion is excluded on purpose: a kit lane's midi number is a
     * slot in a kit, not a pitch, and drawing it as one would be inventing
     * a melody out of an implementation detail.
     */
    const chosenPitch = new Map(); // laneKey -> Map(step -> Set of midi)
    // v0.0.239: what each of those notes is against the chord under it,
    // as the engine reported it (laneKey -> Map("step:midi" -> role)).
    const chosenRole = new Map();
    // v0.0.246: and WHY it was chosen (laneKey -> Map("step:midi" -> words)).
    const chosenWhy = new Map();
    const ROLE_WORDS = {
      root: 'the chord\u2019s root', third: 'its third', fifth: 'its fifth', sixth: 'its sixth',
      seventh: 'its seventh', ninth: 'its ninth', eleventh: 'its eleventh',
      passing: 'a passing note', outside: 'outside the scale',
    };
    const namedNote = (key, step, midi) => {
      const role = chosenRole.get(key)?.get(`${step}:${midi}`);
      const why = chosenWhy.get(key)?.get(`${step}:${midi}`);
      const roleWords = role && ROLE_WORDS[role] ? ROLE_WORDS[role] : '';
      const parts = [roleWords, why].filter(Boolean);
      return parts.length ? `${pitchName(midi)} (${parts.join(' \u2014 ')})` : pitchName(midi);
    };
    const tunedGrid = !isPercussiveTrack(track);
    // The window the ticks are drawn in. It only ever widens while an
    // editor is open: a range that re-fitted itself every bar would move
    // every tick whenever one new note arrived, and a contour you cannot
    // compare with the bar before it is not a contour.
    let pitchLo = Infinity;
    let pitchHi = -Infinity;
    const PITCH_MIN_SPAN = 12; // one octave, so a one-note track is not full-scale

    function pitchWindow() {
      if (!(pitchLo <= pitchHi)) return null;
      const mid = (pitchLo + pitchHi) / 2;
      const half = Math.max(PITCH_MIN_SPAN, pitchHi - pitchLo) / 2;
      return { lo: mid - half, hi: mid + half };
    }

    /** The app's notes on one step, named, or null if it chose none. */
    function chosenNotesAt(lane, i) {
      if (!tunedGrid) return null;
      const key = chosenPitch.has(lane?.key ?? '') ? (lane?.key ?? '') : null;
      const perStep = chosenPitch.get(key) || null;
      const notes = perStep ? perStep.get(i) : null;
      if (!notes || !notes.size) return null;
      return [...notes].sort((a, b) => a - b).map((midi) => namedNote(key, i, midi)).join(', ');
    }

    function paintPitch() {
      const win = tunedGrid ? pitchWindow() : null;
      for (let li = 0; li < cellRefs.length; li++) {
        const key = lanes[li] ? lanes[li].key : null;
        const perStep = chosenPitch.get(key ?? '') || chosenPitch.get(null) || null;
        for (let i = 0; i < cellRefs[li].length; i++) {
          const ref = cellRefs[li][i];
          if (!ref || !ref.pitch) continue;
          const notes = win && perStep ? perStep.get(i) : null;
          if (!notes || !notes.size) {
            if (ref.pitch.childElementCount) ref.pitch.replaceChildren();
            ref.cell.removeAttribute('title');
            continue;
          }
          const sorted = [...notes].sort((a, b) => a - b);
          ref.pitch.replaceChildren(...sorted.map((midi) => {
            const mark = document.createElement('i');
            mark.className = 'seq-pitch-mark';
            const at = (midi - win.lo) / (win.hi - win.lo);
            mark.style.bottom = `${clamp(at, 0, 1) * 100}%`;
            return mark;
          }));
          const roleKey = chosenPitch.has(key ?? '') ? (key ?? '') : null;
          ref.cell.title = sorted.map((midi) => namedNote(roleKey, i, midi)).join(' · ');
          // Re-label rather than wait for the next updateCell: the notes
          // arrive from the engine, not from an edit, so nothing else
          // would touch this cell.
          const lane = lanes[li];
          if (lane) ref.cell.setAttribute('aria-label', stepText(lane, i, laneSteps(lane)[i]));
        }
      }
      if (pitchLegend) {
        pitchLegend.hidden = !win;
        if (win) {
          pitchLegend.textContent =
            `The app’s notes are drawn between ${pitchName(win.lo)} and ${pitchName(win.hi)}.`;
        }
      }
    }

    function laneIndexFor(laneKey) {
      if (!laneKey) return 0;
      const i = lanes.findIndex((lane) => lane.key === laneKey);
      return i === -1 ? 0 : i;
    }

    function paintChosen() {
      for (let li = 0; li < cellRefs.length; li++) {
        const key = lanes[li] ? lanes[li].key : null;
        const set = chosen.get(key ?? '') || chosen.get(null) || null;
        for (let i = 0; i < cellRefs[li].length; i++) {
          const ref = cellRefs[li][i];
          if (!ref) continue;
          ref.cell.classList.toggle('seq-cell-chosen', !!set && set.has(i));
        }
      }
    }

    /** One scheduled note, in this grid's coordinates. */
    function noteChosen(step, laneKey, bar, midi, role = null, source = null, development = null) {
      if (bar !== chosenBar) {
        lastBarChosen = new Map([...chosen].map(([k, v]) => [k, new Set(v)]));
        chosen.clear();
        chosenPitch.clear();
        chosenRole.clear();
        chosenWhy.clear();
        chosenBar = bar;
      }
      const key = laneKey ?? '';
      if (!chosen.has(key)) chosen.set(key, new Set());
      chosen.get(key).add(step);
      if (tunedGrid && Number.isFinite(midi)) {
        if (!chosenPitch.has(key)) chosenPitch.set(key, new Map());
        const perStep = chosenPitch.get(key);
        if (!perStep.has(step)) perStep.set(step, new Set());
        perStep.get(step).add(midi);
        if (typeof role === 'string') {
          if (!chosenRole.has(key)) chosenRole.set(key, new Map());
          chosenRole.get(key).set(`${step}:${midi}`, role);
        }
        const why = whyWords(source, development);
        if (why) {
          if (!chosenWhy.has(key)) chosenWhy.set(key, new Map());
          chosenWhy.get(key).set(`${step}:${midi}`, why);
        }
        if (midi < pitchLo) pitchLo = midi;
        if (midi > pitchHi) pitchHi = midi;
      }
      paintChosen();
      paintPitch();
    }

    function clearChosen() {
      if (!chosen.size && !chosenPitch.size) return;
      chosen.clear();
      chosenPitch.clear();
      chosenRole.clear();
      chosenWhy.clear();
      chosenBar = -1;
      // The window is NOT reset with the notes: it is what makes two bars
      // comparable, and re-fitting it on every stop would redraw the same
      // line at a different height the moment play resumed.
      paintChosen();
      paintPitch();
    }

    function setPlayhead(index) {
      const n = stepsPerBarFor(track);
      for (let li = 0; li < cellRefs.length; li++) {
        const prev = cellRefs[li][playhead];
        if (prev) prev.cell.classList.remove('seq-cell-playing');
      }
      playhead = index >= 0 && index < n ? index : -1;
      if (playhead < 0) return;
      for (let li = 0; li < cellRefs.length; li++) {
        const ref = cellRefs[li][playhead];
        if (ref) ref.cell.classList.add('seq-cell-playing');
      }
    }

    // -- v16 block editor ----------------------------------------------
    // A second EDITOR for the same data, not a second copy of it: the
    // block surface compiles to this track's sequencer params and commits
    // through commitSequencer, exactly as the grid does. It stands in
    // place of the grid while open so the two can never show different
    // patterns, and setValue() re-reads the live params every time it
    // opens (the grid may have moved them meanwhile).
    //
    // It is handed the ACTIVE sequencer object, so blocks.js round-trips
    // in its 'sequencer' form and hands back the same shape — the multi-
    // sequencer list, and which of them is being edited, stay this page's
    // business.
    // Lane order: this page lists lanes TOP-DOWN (High first, the v14
    // rule). A v21 blocks.js takes that order verbatim as `[{id, label}]`;
    // an older one takes bare ids and renders them bottom-up, so it is
    // handed the REVERSE — which puts High at the top of both editors
    // either way. Read at OPEN time, not at build time: v21 lanes are
    // user-editable, so the list a block editor is given has to be the one
    // the grid is showing now.
    const laneIdsNow = () => lanes.map((lane) => lane.key).filter(Boolean);
    const laneSpecNow = () =>
      blocksLaneSpec
        ? lanes.filter((lane) => lane.key).map((lane) => ({ id: lane.key, label: lane.label }))
        : laneIdsNow().reverse();
    let blockEditor = null;
    let blockLaneKey = '';

    function blockParams() {
      return structuredClone(current());
    }

    /**
     * Take a compiled pattern back from the block editor. Accepts either a
     * sequencer object or a { sequencer } wrapper, and only touches the
     * keys it recognises; normaliseSequencerList then repairs anything
     * malformed (lane padding, clamping) before the engine sees it, so a
     * half-built compile can't corrupt the track.
     */
    function applyBlockParams(next) {
      const incoming = isPlainObject(next) && isPlainObject(next.sequencer) ? next.sequencer : next;
      if (!isPlainObject(incoming)) return;
      const seq = current();
      if (incoming.steps !== undefined) seq.steps = incoming.steps;
      if (typeof incoming.mode === 'string') seq.mode = incoming.mode;
      normaliseSequencerList(page.settings.tracks[track], track);
      render();
      commitSequencer(track);
    }

    function closeBlocks() {
      blocksHost.hidden = true;
      scroll.hidden = false;
      blockButton.setAttribute('aria-expanded', 'false');
    }

    async function openBlocks() {
      const api = await loadBlocksModule();
      if (!api) {
        // The module resolved but has no createBlockEditor (a build older
        // than the page): retire the affordance rather than leave a button
        // that does nothing.
        blockButton.hidden = true;
        return;
      }
      const laneSpec = laneSpecNow();
      // A lane added/removed/reordered/renamed since the editor was built
      // means a different canvas, which blocks.js takes at CONSTRUCTION —
      // so the editor is rebuilt rather than fed a list it cannot adopt.
      const laneKey = lanes.map((lane) => `${lane.key}:${lane.label}`).join('|');
      if (blockEditor && laneKey !== blockLaneKey) {
        try {
          blockEditor.destroy?.();
        } catch {}
        blockEditor = null;
        blocksHost.innerHTML = '';
      }
      if (!blockEditor) {
        try {
          blockEditor = api.createBlockEditor(blocksHost, {
            track,
            timeSignature: page.settings.timeSignature,
            // Percussion names its lanes; a single-lane track passes none
            // and lets blocks.js infer its own lane id from the steps.
            ...(laneSpec.length ? { lanes: laneSpec } : {}),
            value: blockParams(),
            onChange: applyBlockParams,
          });
          blockLaneKey = laneKey;
        } catch {
          blocksHost.innerHTML = '';
          blockButton.hidden = true;
          return;
        }
      }
      try {
        blockEditor.setValue?.(blockParams());
      } catch {}
      blocksHost.hidden = false;
      scroll.hidden = true;
      blockButton.setAttribute('aria-expanded', 'true');
    }

    blockButton.addEventListener('click', () => {
      if (blocksHost.hidden) openBlocks();
      else closeBlocks();
    });
    describe(blockButton, `Build ${label}'s pattern out of blocks instead of the grid.`);

    function destroy() {
      try {
        blockEditor?.destroy?.();
      } catch {}
      blockEditor = null;
      try {
        kitRules?.destroy?.();
      } catch {}
    }

    render();
    return { refresh: render, syncSwing, setPlayhead, noteChosen, clearChosen, destroy };
  }

  const ARP_RATES = [
    ['1/4', '1/4'],
    ['1/8', '1/8'],
    ['1/16', '1/16'],
    ['1/8T', '1/8 triplet'],
  ];

  function buildArpSection(container) {
    const panel = document.createElement('div');
    panel.className = 'arp-inline';
    const title = document.createElement('span');
    title.className = 'panel-label';
    title.textContent = 'Arpeggiator';
    asHeading(title, 5);
    panel.append(title);

    const modeGroup = document.createElement('div');
    modeGroup.className = 'segmented';
    modeGroup.setAttribute('role', 'radiogroup');
    modeGroup.setAttribute('aria-label', 'Arpeggiator mode');
    const modeRadios = [];
    for (const m of ['auto', 'manual']) {
      const input = document.createElement('input');
      input.type = 'radio';
      input.name = 'arp-mode';
      input.id = `arp-mode-${m}`;
      input.value = m;
      const lab = document.createElement('label');
      lab.htmlFor = input.id;
      lab.textContent = m === 'auto' ? 'Auto' : 'Manual';
      input.addEventListener('change', () => {
        if (!input.checked) return;
        // Owner ruling 2026-09-25: auto writes its ACTUAL choice into Now
        // rather than switching to whatever Manual was last left at, so
        // the sound does not jump on the mode toggle either.
        if (m === 'manual') {
          touchArpManual({});
          return;
        }
        page.settings.arp.mode = m;
        engine.setParams({ arp: { mode: m } });
        syncArpUI();
        persistSettings();
      });
      modeGroup.append(input, lab);
      modeRadios.push(input);
    }
    panel.append(modeGroup);
    describe(modeGroup, 'Auto decides Pattern, Rate and Octaves from Complexity, and writes what it '
      + 'chose here — Now. Touching a field below takes over from there, starting from what Auto just played. '
      + 'Steps you wrote keep their place in the bar at any Rate.');

    // v0.0.201: no longer hidden in auto — the manual fields double as the
    // live "Now" readout for what auto is actually playing (see
    // applyResolvedArp / the arp-auto-tag readouts next to Pattern/Rate,
    // and the octaves readout's " · auto" suffix).
    const manual = document.createElement('div');
    manual.className = 'arp-manual';
    panel.append(manual);

    function arpSelect(labelText, options, value, onChange) {
      const wrap = document.createElement('div');
      wrap.className = 'control';
      const id = `arp-${labelText.toLowerCase()}`;
      const row = document.createElement('div');
      row.className = 'control-label-row';
      const lab = document.createElement('label');
      lab.htmlFor = id;
      lab.textContent = labelText;
      // v0.0.201: "up · auto" beside the select while auto is resolving
      // it — hidden in manual, where the select's own value already says
      // everything there is to say.
      const readout = document.createElement('span');
      readout.className = 'value-readout arp-auto-tag';
      readout.hidden = true;
      row.append(lab, readout);
      const select = document.createElement('select');
      select.id = id;
      for (const [v, text] of options) {
        const opt = document.createElement('option');
        opt.value = v;
        opt.textContent = text;
        select.append(opt);
      }
      select.value = value;
      select.addEventListener('change', () => onChange(select.value));
      wrap.append(row, select);
      manual.append(wrap);
      return { select, readout };
    }

    // UI review fix 10 (2026-10-03): Octaves and Gate are dials, like
    // every other number in the editor — knob.js first, exactly as
    // buildFeelControl does, with the native range kept as the fallback
    // for a page whose knob.js is missing or throws. Both shapes answer
    // to the same small handle: show(value, auto) draws a value without
    // committing it, and `el` carries the dimmed auto-resolved class.
    const arpKnobs = document.createElement('div');
    arpKnobs.className = 'arp-knobs';
    // Why each arp dial holds one value, said under the dials when a spread
    // gesture reaches it (docs/engine-v2-contract.md, the Arpeggiator
    // editor). The arp is a repeating figure; these ARE the figure.
    const ARP_REFUSED_WORDS = {
      Octaves: 'Octaves holds one value \u2014 it is the span of the figure the arp repeats, and a figure whose span changed bar to bar would stop being one figure. Set the arp to Auto to let Complexity choose it.',
      Additive: ARP_ADDITIVE_REFUSED,
    };
    function arpRange(labelText, { min, max, step, value, defaultValue, format, parse, hint, onChange, span = false }) {
      const id = `arp-${labelText.toLowerCase()}`;
      const show = format || ((v) => String(v));
      if (page.knobApi) {
        const cell = document.createElement('div');
        cell.className = `knob-cell arp-knob ${id}-knob`;
        cell.id = id;
        if (!arpKnobs.isConnected) manual.append(arpKnobs);
        arpKnobs.append(cell);
        try {
          const handle = page.knobApi.createKnob(cell, {
            label: labelText,
            min,
            max,
            step,
            value,
            // A single value: the engine takes one octave count, gate,
            // phase and additive count — the figure's own shape — and
            // says why rather than refusing in silence.
            allowRange: span,
            onRangeRefused: () => sayUnderDials(ARP_REFUSED_WORDS[labelText] || `${labelText} holds one value.`, undefined, { hold: true }),
            format: show,
            parse,
            defaultValue,
            onInput: (v) => onChange(span ? v : String(v)),
          });
          // The tooltip says it is single-valued, as the refusal line does.
          if (hint) describe(handle.el, span ? hint : `${hint} It holds one value rather than a range: it is part of the figure the arp repeats.`);
          const labelEl = handle.el.querySelector('.knob-label');
          return {
            el: cell,
            knob: handle,
            show: (v, auto = false) => {
              handle.set(isPlainObject(v) ? v : Number(v));
              // The " · auto" tag rides on the dial's own label, so the
              // cell does not grow a line while auto is choosing.
              // The first node only: the live "now" sits inside the label too.
              if (labelEl) labelEl.firstChild.textContent = auto ? `${labelText} · auto` : labelText;
            },
          };
        } catch {
          cell.remove();
        }
      }
      const wrap = document.createElement('div');
      wrap.className = 'control';
      const row = document.createElement('div');
      row.className = 'control-label-row';
      const lab = document.createElement('label');
      lab.htmlFor = id;
      lab.textContent = labelText;
      const readout = document.createElement('span');
      readout.className = 'value-readout';
      readout.textContent = show(value);
      row.append(lab, readout);
      const input = document.createElement('input');
      input.type = 'range';
      input.min = String(min);
      input.max = String(max);
      input.step = String(step);
      input.value = String(value);
      input.id = id;
      input.addEventListener('input', () => {
        readout.textContent = show(Number(input.value));
        onChange(input.value);
      });
      if (hint) describe(input, hint);
      wrap.append(row, input);
      manual.append(wrap);
      return {
        el: input,
        show: (v, auto = false) => {
          input.value = String(v);
          readout.textContent = auto ? `${show(Number(v))} · auto` : show(Number(v));
        },
      };
    }

    const patternField = arpSelect('Pattern', ARP_PATTERNS, page.settings.arp.pattern, (v) => {
      touchArpManual({ pattern: v });
    });
    const rateField = arpSelect('Rate', ARP_RATES, page.settings.arp.rate, (v) => {
      touchArpManual({ rate: v });
    });
    const pattern = patternField.select;
    const rate = rateField.select;
    const octaves = arpRange('Octaves', {
      min: 1,
      max: 3,
      step: 1,
      value: page.settings.arp.octaves,
      defaultValue: DEFAULTS.arp.octaves,
      hint: 'How many octaves the broken chord climbs through before it turns. Touching it takes over from Auto, starting from what Auto just played.',
      onChange: (v) => {
        touchArpManual({ octaves: parseInt(v, 10) });
      },
    });
    const gate = arpRange('Gate', {
      min: 0.1,
      max: 1,
      step: 0.01,
      value: page.settings.arp.gate,
      defaultValue: DEFAULTS.arp.gate,
      format: (v) => pctFormat(v),
      parse: (n) => n / 100, // typed "60" is 60 %, not 60
      hint: 'How long each note of the arpeggio holds before the next: low is clipped and staccato, high runs the notes into each other. A spread lets it change as the piece goes on.',
      span: true,
      onChange: (v) => {
        page.settings.arp.gate = mapRV(v, (x) => parseFloat(x));
        engine.setParams({ arp: { gate: page.settings.arp.gate } });
        persistSettings();
      },
    });

    // v0.0.217 — the phase process (phase shifting): a second copy of
    // the arp's own figure, this many percent slower, drifting out of step
    // one note at a time and back into unison. Independent of Auto/Manual:
    // it is a process applied to whatever figure is playing, so it sits
    // outside both, like Gate. 0 is off — no copy at all.
    // A dial like Octaves and Gate (UI review fix 10); the live line under
    // the dials says how far behind the copy has fallen, read off the
    // engine (getResolved().arpPhase) as it plays.
    const phaseValue = arpPhaseOf(page.settings);
    const phaseLive = document.createElement('p');
    phaseLive.className = 'arp-phase-live field-hint';
    phaseLive.id = 'arp-phase-live';
    const phase = arpRange('Phase', {
      min: 0,
      max: ARP_PHASE_MAX,
      step: 0.1,
      value: phaseValue,
      defaultValue: 0,
      format: arpPhaseFormat,
      hint: arpPhaseHint(true),
      span: true,
      onChange: (v) => {
        page.settings.arp.phase = mapRV(v, (x) => Math.round(parseFloat(x) * 10) / 10);
        const n = arpPhaseOf(page.settings);
        if (!n) delete page.settings.arp.phase;
        phaseLive.textContent = `Phase: ${arpPhaseLabel(n, null)}`;
        engine.setParams({ arp: { phase: n || null } });
        persistSettings();
      },
    });
    phaseLive.textContent = `Phase: ${arpPhaseLabel(phaseValue, null)}`;

    // v0.0.228 — the additive process (Glass): the arp plays only the
    // first two notes of its figure, and every N repetitions it adds the
    // next one, until the whole figure sounds. A dial beside Phase, the
    // same shape: 0 is off, the live line says where the cell stands
    // (getResolved().arpAdditive). Its shape is a select like Pattern.
    const additiveEvery = () => (isPlainObject(page.settings.arp.additive)
      && Number(page.settings.arp.additive.every) >= 1 ? Number(page.settings.arp.additive.every) : 0);
    const additiveMode = () => (isPlainObject(page.settings.arp.additive)
      && page.settings.arp.additive.mode === 'grow-shrink' ? 'grow-shrink' : 'grow');
    const additiveLive = document.createElement('p');
    additiveLive.className = 'arp-additive-live field-hint';
    additiveLive.id = 'arp-additive-live';
    const pushAdditive = (every, mode) => {
      if (every >= 1) page.settings.arp.additive = { every, mode };
      else delete page.settings.arp.additive;
      additiveLive.textContent = `Additive: ${arpAdditiveLabel(every, mode, null)}`;
      // Progressive: the Shape only matters while the process runs.
      additiveShapeWrap().hidden = !(every >= 1);
      engine.setParams({ arp: { additive: every >= 1 ? { every, mode } : null } });
      persistSettings();
    };
    const additive = arpRange('Additive', {
      min: 0,
      max: ARP_ADDITIVE_MAX,
      step: 1,
      value: additiveEvery(),
      defaultValue: 0,
      format: arpAdditiveFormat,
      hint: arpAdditiveHint(true),
      onChange: (v) => pushAdditive(Math.round(parseFloat(v)) || 0, additiveMode()),
    });
    const additiveShapeField = arpSelect('Shape', ARP_ADDITIVE_MODES, additiveMode(), (v) => {
      pushAdditive(additiveEvery(), v === 'grow-shrink' ? 'grow-shrink' : 'grow');
    });
    const additiveShapeWrap = () => additiveShapeField.select.closest('.control') || additiveShapeField.select;
    additiveShapeWrap().hidden = !(additiveEvery() >= 1);
    describe(additiveShapeField.select, ARP_ADDITIVE_SHAPE_HINT);
    additiveLive.textContent = `Additive: ${arpAdditiveLabel(additiveEvery(), additiveMode(), null)}`;
    (arpKnobs.parentNode ? arpKnobs : phase.el).after(phaseLive);
    phaseLive.after(additiveLive);

    container.append(panel);
    page.arpUI = {
      modeRadios,
      manual,
      pattern,
      patternOut: patternField.readout,
      rate,
      rateOut: rateField.readout,
      octaves,
      gate,
      phase,
      phaseOut: phaseLive,
      additive,
      additiveShape: additiveShapeField.select,
      additiveOut: additiveLive,
    };
    syncArpUI();
  }

  let veControlId = 0;

  function veSection(parent, heading) {
    const section = document.createElement('div');
    section.className = 've-section';
    const h = document.createElement('span');
    h.className = 've-heading';
    asHeading(h, 5);
    h.textContent = heading;
    section.append(h);
    parent.append(section);
    return section;
  }

  function veRange(parent, labelText, { min, max, step, value, log = false, format, onChange, hint = '', field = '' }) {
    const wrap = document.createElement('div');
    wrap.className = 'control ve-control';
    if (field) wrap.dataset.field = field; // v0.0.188: the same seam the knob cells carry
    const id = `ve-control-${++veControlId}`;
    const row = document.createElement('div');
    row.className = 'control-label-row';
    const label = document.createElement('label');
    label.htmlFor = id;
    label.textContent = labelText;
    const readout = document.createElement('span');
    readout.className = 'value-readout';
    row.append(label, readout);
    const input = document.createElement('input');
    input.type = 'range';
    input.id = id;
    if (log) {
      input.min = '0';
      input.max = '1';
      input.step = '0.001';
      input.value = String(valueToLog(clamp(value, min, max), min, max));
    } else {
      input.min = String(min);
      input.max = String(max);
      input.step = String(step);
      input.value = String(clamp(value, min, max));
    }
    const fmt = format || ((v) => String(Math.round(v * 100) / 100));
    const current = () =>
      log ? logToValue(parseFloat(input.value), min, max) : parseFloat(input.value);
    readout.textContent = fmt(clamp(value, min, max));
    input.addEventListener('input', () => {
      const v = clamp(current(), min, max);
      readout.textContent = fmt(v);
      onChange(v);
    });
    wrap.append(row, input);
    parent.append(wrap);
    describe(input, hint);
    return input;
  }

  function veSelect(parent, labelText, { options, value, onChange, hint = '', field = '' }) {
    const wrap = document.createElement('div');
    wrap.className = 'control ve-control';
    if (field) wrap.dataset.field = field;
    const id = `ve-control-${++veControlId}`;
    const label = document.createElement('label');
    label.htmlFor = id;
    label.textContent = labelText;
    const select = document.createElement('select');
    select.id = id;
    for (const [v, text] of options) {
      const opt = document.createElement('option');
      opt.value = v;
      opt.textContent = text;
      if (v === String(value)) opt.selected = true;
      select.append(opt);
    }
    select.addEventListener('change', () => onChange(select.value));
    wrap.append(label, select);
    parent.append(wrap);
    describe(select, hint);
    return select;
  }

  const hzFormat = (v) => `${Math.round(v)} Hz`;
  const secFormat = (v) => (v < 0.1 ? `${Math.round(v * 1000)} ms` : `${Math.round(v * 100) / 100} s`);
  // The typing box's text for a seconds dial: the readout's unit, three
  // significant figures (see addLogKnob).
  const secEditFormat = (v) => (v < 0.1 ? `${+(v * 1000).toPrecision(3)} ms` : `${+v.toPrecision(3)} s`);

  // v0.0.175: a multiplier — the FM ratio (× the note) and depth (× as shipped).
  // How a modelled instrument's dial reads (patch-hints.js names one each).
  // Its percentages reach down to a fifth of one, so they keep two figures.
  const INSTRUMENT_FORMATS = {
    pct: (v) => `${v >= 0.1 ? Math.round(v * 100) : +(v * 100).toPrecision(2)}%`,
    db: (v) => `${v > 0 ? '+' : ''}${Math.round(v * 10) / 10} dB`,
    rate: (v) => `${Math.round(v * 100) / 100} Hz`,
    plain: (v) => String(Math.round(v * 100) / 100),
    times: (v) => timesFormat(v),
    sec: (v) => secFormat(v),
    hz: (v) => hzFormat(v),
    pick: (v) => `${Math.round(v * 10) / 10} kHz`,
  };
  const timesFormat = (v) => `${Math.round(v * 100) / 100}×`;
  // v0.0.176: the additive stretch, a signed percentage per partial step.
  const stretchFormat = (v) => `${v > 0 ? '+' : ''}${Math.round(v * 1000) / 10}%`;

  // Phase 2c: the Type dial's ORDER is the registry row's value list (it
  // was a literal copy of it); only the short dial names are a page fact.
  const FILTER_DIAL_LABELS = { lowpass: 'LP', highpass: 'HP', bandpass: 'BP', notch: 'Notch', vowel: 'Vowel' };
  // v0.0.257: the Vowel filter's position reads as letters, u–o–a–e–i, the
  // way the shape dial reads as shapes — 'a' on a letter, 'a~e' between.
  // The letters come from the engine (vowel-formants.js via
  // PATCH_VOWELS); the literal is the fallback an older bundle boots on.
  const VOWEL_LETTERS = (page.engineModule && Array.isArray(page.engineModule.PATCH_VOWELS) && page.engineModule.PATCH_VOWELS.length)
    ? page.engineModule.PATCH_VOWELS : ['u', 'o', 'a', 'e', 'i'];
  const vowelFormat = (v) => {
    const top = VOWEL_LETTERS.length - 1;
    const x = clamp(Number.isFinite(v) ? v : 2, 0, top);
    const r = Math.round(x);
    if (Math.abs(x - r) < 0.05) return VOWEL_LETTERS[r];
    return `${VOWEL_LETTERS[Math.floor(x)]}~${VOWEL_LETTERS[Math.ceil(x)]}`;
  };
  // v0.0.251: which Filter dials a filter type listens to
  // (FILTER_TYPE_DIALS in param-registry.js). A type the table does not
  // know shows the cutoff dials, which is every type before Vowel.
  const filterDialLive = (type, key) => {
    if (key === 'type') return true;
    const table = page.engineModule && page.engineModule.FILTER_TYPE_DIALS;
    const live = table && table[type];
    if (Array.isArray(live)) return live.includes(key);
    return key !== 'vowel';
  };
  const shapeFormat = (v) => {
    const r = Math.round(clamp(v, 0, 3));
    if (Math.abs(v - r) < 0.05) return SHAPE_LABELS[r];
    return `${SHAPE_LABELS[Math.floor(v)]}~${SHAPE_LABELS[Math.ceil(v)]}`;
  };

  // ---- v19 sculpting surface (noise voices) + call synthesis ----------
  // Sixteen source fields the engine and the voice library landed together;
  // both editors below build their dials straight off this table, so a
  // label, a unit or a range is stated exactly once. `fallback` is only
  // reached when neither the stored patch nor the voice's own defaults
  // carry the field (an older save opened on a newer voice).
  //
  // Only the Hz centres are log-mapped: sweep/gust rates run 0–0.5 Hz and
  // 0.02–0.5 Hz, where a linear dial already gives the slow end most of
  // its travel, and sweepRate reaches 0 (which no log map can express).
  // None takes rangeDefault — v7 puts filter cutoff and the sends on that
  // list, not these; they open as single values and split on a click.
  const rateHzFormat = (v) => (v < 0.005 ? 'Off' : `${(Math.round(v * 100) / 100).toFixed(2)} Hz`);
  const octaveSpanFormat = (v) => `${plainFormat(v)} oct`;
  const semitoneFormat = (v) => {
    const n = Math.round(v);
    return n > 0 ? `+${n} st` : `${n} st`;
  };
  const perBarFormat = (v) => `${plainFormat(v)}/bar`;

  // v0.0.172: the hint each of these dials shows moved to its registry
  // row (param-registry.js), where every other dial's words now live —
  // one source for a dial's domain and its description.
  const SCULPT_GROUPS = [
    ['Spectral', [
      {
        field: 'tilt',
        label: 'Tilt',
        marks: [-1, 0, 1],
        fallback: 0,
        format: (v) => (v <= -0.995 ? 'Brown' : v >= 0.995 ? 'White' : plainFormat(v)),
      },
      {
        field: 'bandCentre',
        label: 'Band',
        fallback: 800,
        format: hzFormat,
      },
      {
        field: 'bandWidth',
        label: 'Width',
        step: 0.05,
        fallback: 2,
        format: octaveSpanFormat,
      },
    ]],
    ['Motion', [
      {
        field: 'sweepRate',
        label: 'Sweep',
        step: 0.005,
        fallback: 0.05,
        format: rateHzFormat,
      },
      {
        field: 'sweepDepth',
        label: 'Depth',
        fallback: 0.15,
        format: pctFormat,
        parse: pctParse,
      },
      {
        field: 'gust',
        label: 'Gust',
        fallback: 0.2,
        format: pctFormat,
        parse: pctParse,
      },
      {
        field: 'gustRate',
        label: 'Gust rate',
        step: 0.005,
        fallback: 0.08,
        format: rateHzFormat,
      },
      {
        field: 'swell',
        label: 'Swell',
        fallback: 0,
        format: pctFormat,
        parse: pctParse,
      },
    ]],
    ['Bursts', [
      {
        field: 'burst',
        label: 'Density',
        fallback: 0.2,
        format: pctFormat,
        parse: pctParse,
      },
      {
        field: 'burstSharp',
        label: 'Sharpness',
        fallback: 0.5,
        format: pctFormat,
        parse: pctParse,
      },
    ]],
  ];

  const CALL_GROUPS = [
    ['Glide', [
      {
        field: 'glide',
        label: 'Sweep',
        step: 1,
        marks: [-24, -12, 0, 12, 24],
        fallback: 0,
        format: semitoneFormat,
      },
      {
        field: 'glideCurve',
        label: 'Curve',
        fallback: 0.5,
        format: pctFormat,
        parse: pctParse,
      },
    ]],
    ['Formants', [
      {
        field: 'formant1',
        label: 'Formant 1',
        fallback: 900,
        format: hzFormat,
      },
      {
        field: 'formant2',
        label: 'Formant 2',
        fallback: 2200,
        format: hzFormat,
      },
    ]],
    ['Phrasing', [
      {
        field: 'cadence',
        label: 'Cadence',
        step: 0.1,
        fallback: 2,
        format: perBarFormat,
      },
      {
        field: 'irregular',
        label: 'Irregular',
        fallback: 0.25,
        format: pctFormat,
        parse: pctParse,
      },
    ]],
  ];

  /**
   * Which v19 group sets this voice actually asks for. A voice declares a
   * family by SHIPPING its fields in `defaults` — the same test the voice
   * library uses internally — because `controls: true` means "every field
   * in the schema applies", which was written long before these sixteen
   * existed and must not be read as a claim about them. `controls` then
   * gets the final say, so a voice can still hide a field it defaults.
   */
  /**
   * Phase 2a of the routing programme (v0.0.166): the spec tables above
   * keep only what is genuinely per-dial — label, format, marks, step,
   * fallback (the hint joined the registry row in v0.0.172). Each dial's min/max and log-ness come from the
   * REGISTRY row for patch.source.<field>, the same table the engine's
   * sanitiser is built from, so a domain exists in exactly one place.
   * A row the registry lacked would leave that spec without a domain —
   * engine-smoke's drift test makes that impossible to ship.
   */
  function overlayRegistryDomains(groups) {
    const table = page.engineModule && page.engineModule.PARAM_REGISTRY;
    return groups.map(([heading, specs]) => [heading, specs.flatMap((spec) => {
      // Phase 2c: the whole registry dial — domain, curve, and whether it
      // may spread (rangeable, once the blanket engineCaps.patchV19Range).
      const dial = registryDial(`source.${spec.field}`);
      if (dial && dial.kind === 'number') {
        return [{
          ...spec,
          dial,
          min: dial.min,
          max: dial.max,
          ...(dial.log ? { log: true } : {}),
        }];
      }
      // v0.0.171: these specs carry no min/max of their own any more —
      // phase 2a deleted the literals so a dial's domain would be stated
      // exactly once. That makes a MISSING row a dial with undefined
      // bounds, whose write clamp is clamp(x, undefined, undefined) —
      // NaN, into the patch, silently. A dial that cannot say what it
      // does is not shipped at all: drop it, and say why in the console
      // so the next reader is not hunting a NaN. tests/registry-contract
      // holds the same law at the gate, which is what stops it shipping.
      if (spec.min === undefined || spec.max === undefined) {
        if (table) {
          console.error(`ambi4: no registry row for patch.source.${spec.field} — dial omitted`);
        }
        return [];
      }
      return [spec];
    })]);
  }

  function v19GroupsFor(sourceSpec, defaults) {
    const shipped = defaults && isPlainObject(defaults.source) ? defaults.source : null;
    if (!shipped) return [];
    const groups = [];
    if (engineCaps.patchSculpt && shipped.tilt !== undefined && controlsFieldAllowed(sourceSpec, 'tilt')) {
      groups.push(...overlayRegistryDomains(SCULPT_GROUPS));
    }
    if (engineCaps.patchCall && shipped.cadence !== undefined && controlsFieldAllowed(sourceSpec, 'cadence')) {
      groups.push(...overlayRegistryDomains(CALL_GROUPS));
    }
    return groups;
  }

  /** A v19 field's starting value: the patch's, else the voice's, else the table's. */
  function v19Value(patch, defaults, spec) {
    const stored = isPlainObject(patch.source) ? patch.source[spec.field] : undefined;
    const shipped = defaults && isPlainObject(defaults.source) ? defaults.source[spec.field] : undefined;
    const fallback = isNumberOrRange(shipped) ? shipped : spec.fallback;
    return sanitiseRangeValueIn(stored, spec.min, spec.max, fallback);
  }

  // ---- v8: applicable-controls (voice metadata may hide sections) ----
  // `controls` (VOICES[track][voiceId].controls, may be absent) is
  // { source?, filter?, adsr?, sends? }, each true | false | string[] of
  // field names. Absent whole descriptor, or an absent section key,
  // means "applies" (render everything) — only an explicit false or a
  // field array narrows what's shown. Field names match the Patch
  // schema: source: shape1/shape2/mix/detune/octave; filter:
  // type/cutoff/q/envAmount; adsr: attack/decay/sustain/release;
  // sends: reverb/delay.
  function controlsSectionSpec(controls, section) {
    if (!isPlainObject(controls)) return true;
    const v = controls[section];
    return v === undefined ? true : v;
  }
  function controlsSectionVisible(spec) {
    if (spec === false) return false;
    if (Array.isArray(spec)) return spec.length > 0;
    return true;
  }
  function controlsFieldAllowed(spec, field) {
    if (spec === false) return false;
    if (Array.isArray(spec)) return spec.includes(field);
    return true;
  }

  /**
   * Phase 2c: a registry field's DIAL — everything the row knows about
   * drawing it, from the row and nowhere else: its ends, its curve, its
   * unit and whether it may spread (`rangeable`, once a literal passed at
   * every call site). An enumeration's dial is its value index, 0 to
   * n−1. Both editors spread this into every registry-backed control;
   * what stays per dial is genuinely a page fact — label, format, step,
   * marks, the value a patch without the field shows. Phase 2b's
   * fallback literals (the domain a registry-less engine bundle would
   * have booted on) are gone: the engine and its registry are one
   * module, so that bundle cannot exist, and a field with no row is
   * null here — the dial is not drawn rather than drawn without bounds.
   */
  function registryDial(path) {
    const table = page.engineModule && page.engineModule.PARAM_REGISTRY;
    const row = table ? table[`patch.${path}`] : null;
    if (!row) return null;
    if (row.kind === 'enum') {
      const values = row.domain.slice();
      return { field: path, kind: 'enum', values, min: 0, max: values.length - 1, log: false, unit: row.unit, allowRange: row.rangeable === true };
    }
    return {
      field: path,
      kind: 'number',
      min: row.domain[0],
      max: row.domain[1],
      over: row.over,
      log: row.curve === 'log',
      whole: row.integer === true,
      unit: row.unit,
      allowRange: row.rangeable === true,
    };
  }
  /** Whole-step tick marks across a dial's ends (an enumeration's indices). */
  const integerMarks = (dial) => Array.from({ length: dial.max - dial.min + 1 }, (_, i) => dial.min + i);

  /**
   * v0.0.172: what you will hear when you turn this dial, from the same
   * registry row its domain comes from (docs/synthesis-programme.md § 3).
   * Both editors call this for every dial, so no dial is a bare label;
   * an engine bundle without a registry, or a row without words, gives
   * '' and describe() then attaches nothing.
   */
  const MATERIAL_LABELS = { metal: 'Metal', wood: 'Wood', glass: 'Glass', bell: 'Bell' };
  const materialLabel = (id) => MATERIAL_LABELS[id] || id;
  // The Sync lead's synced shapes, as its Synced wave dial and select show
  // them. The stored field stays `pulse.slave`: links and setups carry it.
  const SLAVE_LABELS = { saw: 'Saw', pulse: 'Pulse' };

  function registryHint(path, balance = false) {
    const table = page.engineModule && page.engineModule.PARAM_REGISTRY;
    return table ? patchHint(path, table[`patch.${path}`], balance) : '';
  }
  /**
   * A kit's Noise dial. On the kit that has a skin to give way (it publishes
   * `strike`) it is a balance, stored 0 to 2 (the row's `over`) and read 0 to
   * 100%: the middle, 1, is the kit as made, which is what 1 always meant.
   */
  function noiseDialFor(defaults) {
    const dial = registryDial('source.noise');
    const balance = isPlainObject(defaults?.strike);
    return dial && { ...dial, balance, ...(balance ? { max: dial.over } : {}) };
  }
  const NOISE_READOUT = { step: 0.02, format: (v) => pctFormat(v / 2), parse: (v) => pctParse(v) * 2 };
  const NOISE_TYPE_LABELS = { white: 'White', pink: 'Pink', brown: 'Brown' };

  // Fallback editor: the pre-v5 slider/select controls — the path when
  // knob.js is missing or its API throws. Writes the same
  // shape-normalised patch the knob editor writes.
  //
  // v7 RangeValue: a plain <input type=range> has one thumb, so this
  // editor stays a single-value editor for the fields the knob editor
  // now ranges (mix, detune, filter cutoff/q/envAmount, ADSR ×4, both
  // sends) — it reads a RangeValue's midpoint for display and always
  // writes back a plain number, collapsing any existing {min,max}.
  function buildSliderEditor(container, patch, commit, controls, track = null, defaults = null, detuneMode = null, lane = null) {
    const sourceSpec = controlsSectionSpec(controls, 'source');
    const filterSpec = controlsSectionSpec(controls, 'filter');
    const adsrSpec = controlsSectionSpec(controls, 'adsr');
    const sendsSpec = controlsSectionSpec(controls, 'sends');

    const source = controlsSectionVisible(sourceSpec) ? veSection(container, 'Source') : null;
    if (source && controlsFieldAllowed(sourceSpec, 'shape1')) {
      veSelect(source, 'Osc 1', {
        hint: registryHint('source.shape1'),
        field: 'source.shape1',
        options: OSC_TYPES,
        value: SHAPE_NAMES[Math.round(readShape(patch.source, 1) ?? 0)],
        onChange: (v) => {
          writeShape(patch.source, 1, SHAPE_FROM_STRING[v]);
          commit();
        },
      });
    }
    // Same v26 linkage the knob editor makes: no second oscillator, no
    // balance to set between them.
    let osc2Enabled = null;
    let syncMixControl = () => {};
    if (source && controlsFieldAllowed(sourceSpec, 'shape2')) {
      const initialShape2 = readShape(patch.source, 2);
      osc2Enabled = initialShape2 !== null;
      const osc2Control = veSelect(source, 'Osc 2', {
        hint: registryHint('source.shape2'),
        field: 'source.shape2',
        options: [['none', 'None'], ...OSC_TYPES],
        value: initialShape2 === null ? 'none' : SHAPE_NAMES[Math.round(initialShape2)],
        onChange: (v) => {
          writeShape(patch.source, 2, v === 'none' ? null : SHAPE_FROM_STRING[v]);
          osc2Enabled = v !== 'none';
          syncMixControl();
          commit();
        },
      });
      if (osc2Control) describe(osc2Control, 'Adds a second oscillator; Mix balances the two.');
    }
    const sMix = registryDial('source.mix');
    if (source && sMix && controlsFieldAllowed(sourceSpec, 'mix')) {
      const mixControl = veRange(source, 'Mix', {
        hint: registryHint('source.mix'),
        field: sMix.field,
        min: sMix.min,
        max: sMix.max,
        step: 0.01,
        value: rangeMid(sanitiseRangeValueIn(patch.source.mix, sMix.min, sMix.max, 0.5)),
        onChange: (v) => {
          patch.source.mix = v;
          commit();
        },
      });
      const mixWrap = mixControl ? mixControl.closest('.control') : null;
      if (osc2Enabled !== null && mixWrap) {
        syncMixControl = () => {
          mixWrap.hidden = !osc2Enabled;
        };
        syncMixControl();
      }
    }
    const sDetune = registryDial('source.detune');
    if (source && sDetune && controlsFieldAllowed(sourceSpec, 'detune')) {
      const bipolar = sDetune.min < 0;
      // v0.0.158 (his 135): same honesty as the knob editor — on a pair
      // voice the value is the exact osc1-to-osc2 gap and the control
      // follows the OSC 2 select; on a stack it stays Spread.
      const pairGap = detuneMode === 'pair';
      const detuneControl = veRange(source, pairGap ? 'Detune' : 'Spread', {
        hint: registryHint('source.detune'),
        field: sDetune.field,
        min: sDetune.min,
        max: sDetune.max,
        step: 1,
        value: rangeMid(sanitiseRangeValueIn(patch.source.detune, sDetune.min, sDetune.max, 4)),
        format: (v) => detuneFormat(v, bipolar),
        onChange: (v) => {
          const n = Math.round(v);
          patch.source.detune = bipolar && Math.abs(n) <= DETUNE_DETENT ? 0 : n;
          commit();
        },
      });
      const detuneWrap = detuneControl ? detuneControl.closest('.control') : null;
      if (pairGap && osc2Enabled !== null && detuneWrap) {
        const syncMixOnly = syncMixControl;
        syncMixControl = () => {
          syncMixOnly();
          detuneWrap.hidden = !osc2Enabled;
        };
        syncMixControl();
      }
    }
    // v18: the same percussion Pitch/Noise swap the knob editor makes,
    // gated on the same engine probe (see buildKnobEditor).
    const pitchInPlaceOfOctave = track === 'percussion' && engineCaps.patchPitch;
    const sourceEditable = (field) =>
      controlsFieldAllowed(sourceSpec, field) || controlsFieldAllowed(sourceSpec, 'octave');

    const sOctave = registryDial('source.octave');
    if (source && sOctave && !pitchInPlaceOfOctave && controlsFieldAllowed(sourceSpec, 'octave')) {
      veSelect(source, 'Octave', {
        hint: registryHint('source.octave'),
        field: sOctave.field,
        // The dial's stops, signed.
        options: integerMarks(sOctave).map((n) => [String(n), n > 0 ? `+${n}` : String(n)]),
        value: String(patch.source.octave),
        onChange: (v) => {
          patch.source.octave = parseInt(v, 10);
          commit();
        },
      });
    }
    const sPitch = registryDial('source.pitch');
    if (source && sPitch && pitchInPlaceOfOctave && sourceEditable('pitch')) {
      const [sPtLo, sPtHi] = [sPitch.min, sPitch.max];
      veRange(source, 'Pitch', {
        hint: registryHint('source.pitch'),
        field: sPitch.field,
        min: sPtLo,
        max: sPtHi,
        step: 1,
        value: clamp(
          typeof patch.source.pitch === 'number'
            ? patch.source.pitch
            : (patch.source.octave || 0) * 12,
          sPtLo,
          sPtHi
        ),
        format: (v) => (v > 0 ? `+${Math.round(v)} st` : `${Math.round(v)} st`),
        onChange: (v) => {
          patch.source.pitch = Math.round(clamp(v, sPtLo, sPtHi));
          commit();
        },
      });
    }
    const sNoise = noiseDialFor(defaults);
    if (source && sNoise && track === 'percussion' && engineCaps.patchNoise && sourceEditable('noise')) {
      const [sNzLo, sNzHi] = [sNoise.min, sNoise.max];
      veRange(source, 'Noise', {
        hint: registryHint('source.noise', sNoise.balance),
        field: sNoise.field,
        min: sNzLo,
        max: sNzHi,
        step: 0.01,
        value: rangeMid(sanitiseRangeValueIn(patch.source.noise, sNzLo, sNzHi, defaults?.source?.noise ?? 1)),
        format: pctFormat,
        parse: pctParse,
        ...(sNoise.balance ? NOISE_READOUT : {}),
        onChange: (v) => {
          // Clamped against the pair the control draws, as Pitch above
          // already is — the fallback editor and the knob editor must not
          // disagree about a field's bounds, which is the whole point of
          // both of them asking the registry.
          patch.source.noise = clamp(v, sNzLo, sNzHi);
          commit();
        },
      });
    }
    const sNoiseType = registryDial('source.noiseType');
    if (source && sNoiseType && defaults?.source?.noiseType) {
      veSelect(source, 'Noise type', {
        hint: registryHint('source.noiseType'),
        field: sNoiseType.field,
        options: sNoiseType.values.map((m) => [m, NOISE_TYPE_LABELS[m] || m]),
        value: patch.source.noiseType,
        onChange: (v) => { patch.source.noiseType = v; commit(); },
      });
    }
    // AUDIT FIX: gated on the VOICE publishing a `fold`, not on it having a
    // shape1. engine-voices only builds a folder where `defaults.source.fold`
    // exists (folding()), and patchFor drops the field otherwise — so on
    // wash, both call voices and all four kits the dial moved, wrote into
    // the patch, persisted into presets and share links, and did NOTHING.
    if (
      source &&
      engineCaps.patchFold &&
      controlsFieldAllowed(sourceSpec, 'fold') &&
      typeof defaults?.source?.fold === 'number' &&
      registryDial('source.fold')
    ) {
      const sFold = registryDial('source.fold');
      const [sFdLo, sFdHi] = [sFold.min, sFold.max];
      veRange(source, 'Fold', {
        hint: registryHint('source.fold'),
        field: sFold.field,
        min: sFdLo,
        max: sFdHi,
        step: 0.01,
        value: rangeMid(sanitiseRangeValueIn(patch.source.fold, sFdLo, sFdHi, defaults?.source?.fold ?? 0)),
        format: pctFormat,
        parse: pctParse,
        onChange: (v) => {
          patch.source.fold = clamp(v, sFdLo, sFdHi);
          commit();
        },
      });
    }
    // The v19 groups get their own sections here too — the fallback is the
    // no-knob.js path, not a cut-down instrument, and these sixteen dials
    // ARE the sculpting voices. Single-value only, like every other
    // rangeable field in this editor.
    for (const [heading, specs] of v19GroupsFor(sourceSpec, defaults)) {
      const groupSection = veSection(container, heading);
      for (const spec of specs) {
        veRange(groupSection, spec.label, {
          hint: registryHint(`source.${spec.field}`),
          field: `source.${spec.field}`,
          min: spec.min,
          max: spec.max,
          step: spec.step || 0.01,
          log: spec.log === true,
          value: rangeMid(v19Value(patch, defaults, spec)),
          format: spec.format,
          onChange: (v) => {
            patch.source[spec.field] = spec.step === 1 ? Math.round(v) : v;
            commit();
          },
        });
      }
    }

    // v0.0.175: the FM section, on the voices that publish it (see the
    // knob editor's copy for the rule).
    const fmSpecS = controlsSectionSpec(controls, 'fm');
    const fmOnS = defaults && isPlainObject(defaults.fm) && isPlainObject(patch.fm) && controlsSectionVisible(fmSpecS);
    const fmS = fmOnS ? veSection(container, 'FM') : null;
    // Phase 2c: each control's ends and curve are its registry dial's.
    const sliderCurve = (d) => (d.log ? { log: true } : { step: 0.01 });
    const fmRatioS = registryDial('fm.ratio');
    if (fmS && fmRatioS && controlsFieldAllowed(fmSpecS, 'ratio')) {
      const [lo, hi] = [fmRatioS.min, fmRatioS.max];
      veRange(fmS, 'Ratio', {
        hint: registryHint('fm.ratio'),
        field: fmRatioS.field,
        min: lo, max: hi, ...sliderCurve(fmRatioS),
        value: rangeMid(sanitiseRangeValueIn(patch.fm.ratio, lo, hi, defaults.fm.ratio)),
        format: timesFormat,
        onChange: (v) => { patch.fm.ratio = v; commit(); },
      });
    }
    const fmDepthS = registryDial('fm.depth');
    if (fmS && fmDepthS && controlsFieldAllowed(fmSpecS, 'depth')) {
      const [lo, hi] = [fmDepthS.min, fmDepthS.max];
      veRange(fmS, 'Depth', {
        hint: registryHint('fm.depth'),
        field: fmDepthS.field,
        min: lo, max: hi, ...sliderCurve(fmDepthS),
        value: rangeMid(sanitiseRangeValueIn(patch.fm.depth, lo, hi, defaults.fm.depth)),
        format: timesFormat,
        onChange: (v) => { patch.fm.depth = v; commit(); },
      });
    }
    const fmBiteS = registryDial('fm.bite');
    if (fmS && fmBiteS && controlsFieldAllowed(fmSpecS, 'bite')) {
      const [lo, hi] = [fmBiteS.min, fmBiteS.max];
      veRange(fmS, 'Bite', {
        hint: registryHint('fm.bite'),
        field: fmBiteS.field,
        min: lo, max: hi, ...sliderCurve(fmBiteS),
        value: rangeMid(sanitiseRangeValueIn(patch.fm.bite, lo, hi, defaults.fm.bite)),
        format: secFormat,
        onChange: (v) => { patch.fm.bite = v; commit(); },
      });
    }

    // v0.0.176: the Additive section (see the knob editor's copy).
    const addSpecS = controlsSectionSpec(controls, 'additive');
    const addOnS = defaults && isPlainObject(defaults.additive) && isPlainObject(patch.additive) && controlsSectionVisible(addSpecS);
    const addS = addOnS ? veSection(container, 'Additive') : null;
    if (addS) {
      for (const key of Object.keys(defaults.additive)) {
        const d = registryDial(`additive.${key}`);
        if (!d || !controlsFieldAllowed(addSpecS, key)) continue;
        const isStretch = key === 'stretch';
        const [lo, hi] = [d.min, d.max];
        veRange(addS, isStretch ? 'Stretch' : `P${key.slice(1)}`, {
          hint: registryHint(`additive.${key}`),
          field: d.field,
          min: lo, max: hi, ...sliderCurve(d),
          value: rangeMid(sanitiseRangeValueIn(patch.additive[key], lo, hi, defaults.additive[key])),
          format: isStretch ? stretchFormat : timesFormat,
          onChange: (v) => { patch.additive[key] = v; commit(); },
        });
      }
    }

    // v0.0.177: the Modal section (see the knob editor's copy).
    const modalSpecS = controlsSectionSpec(controls, 'modal');
    const modalOnS = defaults && isPlainObject(defaults.modal) && isPlainObject(patch.modal) && controlsSectionVisible(modalSpecS);
    const modalS = modalOnS ? veSection(container, 'Modal') : null;
    const materialS = registryDial('modal.material');
    if (modalS && materialS && controlsFieldAllowed(modalSpecS, 'material')) {
      veSelect(modalS, 'Material', {
        hint: registryHint('modal.material'),
        field: materialS.field,
        options: materialS.values.map((m) => [m, materialLabel(m)]),
        value: patch.modal.material,
        onChange: (v) => { patch.modal.material = v; commit(); },
      });
    }
    const hardnessS = registryDial('modal.hardness');
    if (modalS && hardnessS && controlsFieldAllowed(modalSpecS, 'hardness')) {
      const [lo, hi] = [hardnessS.min, hardnessS.max];
      veRange(modalS, 'Hardness', {
        hint: registryHint('modal.hardness'),
        field: hardnessS.field,
        min: lo, max: hi, ...sliderCurve(hardnessS),
        value: rangeMid(sanitiseRangeValueIn(patch.modal.hardness, lo, hi, defaults.modal.hardness)),
        format: timesFormat,
        onChange: (v) => { patch.modal.hardness = v; commit(); },
      });
    }
    const dampingS = registryDial('modal.damping');
    if (modalS && dampingS && controlsFieldAllowed(modalSpecS, 'damping')) {
      const [lo, hi] = [dampingS.min, dampingS.max];
      veRange(modalS, 'Damping', {
        hint: registryHint('modal.damping'),
        field: dampingS.field,
        min: lo, max: hi, ...sliderCurve(dampingS),
        value: rangeMid(sanitiseRangeValueIn(patch.modal.damping, lo, hi, defaults.modal.damping)),
        format: timesFormat,
        onChange: (v) => { patch.modal.damping = v; commit(); },
      });
    }

    // The Plucked-string section (see the knob editor's copy): three
    // plain dials, each its registry row's domain and curve.
    for (const [section, title, dials] of PLAYED_SECTIONS) {
    const pluckSpecS = controlsSectionSpec(controls, section);
    const pluckOnS = defaults && isPlainObject(defaults[section]) && isPlainObject(patch[section]) && controlsSectionVisible(pluckSpecS);
    const pluckS = pluckOnS ? veSection(container, title) : null;
    for (const [key, label] of dials) {
      const dial = registryDial(`${section}.${key}`);
      if (!pluckS || !dial || !(key in defaults[section]) || !controlsFieldAllowed(pluckSpecS, key) || !drawnFor(dial.field, track, lane)) continue;
      const [lo, hi] = [dial.min, dial.max];
      veRange(pluckS, label, {
        hint: registryHint(`${section}.${key}`),
        field: dial.field,
        min: lo, max: hi, ...sliderCurve(dial),
        value: rangeMid(sanitiseRangeValueIn(patch[section][key], lo, hi, defaults[section][key])),
        format: pctFormat,
        onChange: (v) => { patch[section][key] = v; commit(); },
      });
    }
    }

    // A modelled instrument's section (see the knob editor's copy).
    const modelS = instrumentOf(defaults);
    if (modelS && isPlainObject(patch[modelS]) && controlsSectionVisible(controlsSectionSpec(controls, modelS))) {
      const [heading, words] = INSTRUMENT_WORDS[modelS];
      const section = veSection(container, heading);
      for (const [key, [label, how]] of Object.entries(words)) {
        const dial = registryDial(`${modelS}.${key}`);
        if (!dial) continue;
        const held = patch[modelS];
        const hint = registryHint(dial.field);
        if (dial.kind === 'enum') {
          veSelect(section, label, {
            hint,
            field: dial.field,
            options: dial.values.map((m) => [m, m[0].toUpperCase() + m.slice(1)]),
            value: held[key],
            onChange: (v) => { held[key] = v; commit(); },
          });
          continue;
        }
        veRange(section, label, {
          hint,
          field: dial.field,
          min: dial.min, max: dial.max, ...sliderCurve(dial),
          ...(dial.whole ? { step: 1 } : {}),
          value: rangeMid(sanitiseRangeValueIn(held[key], dial.min, dial.max, defaults[modelS][key])),
          format: INSTRUMENT_FORMATS[how],
          onChange: (v) => { held[key] = v; commit(); },
        });
      }
    }

    // The Pulse & sync section (see the knob editor's copy): only the
    // fields the voice publishes — Width on Pulse bass; Sync ratio, Synced wave
    // and Width on Sync lead.
    const pulseSpecS = controlsSectionSpec(controls, 'pulse');
    const pulseOnS = defaults && isPlainObject(defaults.pulse) && isPlainObject(patch.pulse) && controlsSectionVisible(pulseSpecS);
    const pulseS = pulseOnS ? veSection(container, 'Pulse & sync') : null;
    const pulseHas = (key) => pulseS && key in defaults.pulse && controlsFieldAllowed(pulseSpecS, key);
    const pulseRatioS = registryDial('pulse.ratio');
    if (pulseRatioS && pulseHas('ratio')) {
      const [lo, hi] = [pulseRatioS.min, pulseRatioS.max];
      veRange(pulseS, 'Sync ratio', {
        hint: registryHint('pulse.ratio'),
        field: pulseRatioS.field,
        min: lo, max: hi, ...sliderCurve(pulseRatioS),
        value: rangeMid(sanitiseRangeValueIn(patch.pulse.ratio, lo, hi, defaults.pulse.ratio)),
        format: timesFormat,
        onChange: (v) => { patch.pulse.ratio = v; commit(); },
      });
    }
    const pulseSlaveS = registryDial('pulse.slave');
    if (pulseSlaveS && pulseHas('slave')) {
      veSelect(pulseS, 'Synced wave', {
        hint: registryHint('pulse.slave'),
        field: pulseSlaveS.field,
        options: pulseSlaveS.values.map((m) => [m, SLAVE_LABELS[m] || m]),
        value: patch.pulse.slave,
        onChange: (v) => { patch.pulse.slave = v; commit(); },
      });
    }
    const pulseWidthS = registryDial('pulse.width');
    if (pulseWidthS && pulseHas('width')) {
      const [lo, hi] = [pulseWidthS.min, pulseWidthS.max];
      veRange(pulseS, 'Width', {
        hint: registryHint('pulse.width'),
        field: pulseWidthS.field,
        min: lo, max: hi, ...sliderCurve(pulseWidthS),
        value: rangeMid(sanitiseRangeValueIn(patch.pulse.width, lo, hi, defaults.pulse.width)),
        format: pctFormat,
        onChange: (v) => { patch.pulse.width = v; commit(); },
      });
    }

    // v0.0.189 (phase 2c, the fallback's half): the Filter, Envelope and
    // Sends controls are one loop over the registry, exactly as the knob
    // editor's became in v0.0.187 — domain, curve (log sliders map through
    // the log) and unit (the format) from the row; per control only the
    // label, the initial value a stored patch without the field shows,
    // the slider step, and cutoff's whole-hertz write (phase 2c deleted
    // the pre-registry fallback domains). Witnessed byte-identical by page-boot's
    // fallback fixture (tests/fixtures/editor-controls-fallback.json).
    const SLIDER_DIALS = [
      ['filter', 'Filter', filterSpec, [
        ['cutoff', 'Cutoff', { initial: 2000, write: Math.round }],
        // v0.0.257: the Vowel filter's position — on the surface only
        // while Vowel is the type, in Cutoff's place (filterDialLive).
        ['vowel', 'Vowel', { initial: 2, format: vowelFormat, withType: true }],
        ['q', 'Resonance', { initial: 0.7 }],
        ['envAmount', 'Env amount', { initial: 0.3 }],
      ]],
      ['adsr', 'Envelope', adsrSpec, [
        ['attack', 'Attack', { initial: 0.01 }],
        ['decay', 'Decay', { initial: 0.2 }],
        ['sustain', 'Sustain', { initial: 0.7 }],
        ['release', 'Release', { initial: 0.5 }],
      ]],
      ['sends', 'Sends', sendsSpec, [
        ['reverb', 'Reverb', { initial: 0.3 }],
        ['delay', 'Delay', { initial: 0.15 }],
      ]],
    ];
    // v0.0.251: the filter controls whose visibility follows the type.
    const sliderFilterWraps = {};
    const syncSliderFilter = () => {
      for (const [key, wrap] of Object.entries(sliderFilterWraps)) {
        if (wrap) wrap.hidden = !filterDialLive(patch.filter.type, key);
      }
    };
    const sliderFormat = (unit) => (unit === 'Hz' ? hzFormat : unit === 's' ? secFormat : undefined);
    for (const [section, heading, spec, dials] of SLIDER_DIALS) {
      const box = controlsSectionVisible(spec) ? veSection(container, heading) : null;
      if (!box) continue;
      if (section === 'filter' && controlsFieldAllowed(spec, 'type')) {
        veSelect(box, 'Type', {
          hint: registryHint('filter.type'),
          field: 'filter.type',
          options: FILTER_TYPES,
          value: patch.filter.type,
          onChange: (v) => {
            patch.filter.type = v;
            syncSliderFilter();
            commit();
          },
        });
      }
      for (const [key, label, ui] of dials) {
        const path = `${section}.${key}`;
        const d = registryDial(path);
        // The Vowel dial rides with Type: a voice that offers the type
        // menu offers its vowel, without every CONTROLS list naming it.
        if (!d || !controlsFieldAllowed(spec, ui.withType ? 'type' : key)) continue;
        const [lo, hi] = [d.min, d.max];
        const sliderInput = veRange(box, label, {
          hint: registryHint(path),
          field: d.field,
          min: lo,
          max: hi,
          ...(d.log ? { log: true } : { step: ui.step || 0.01 }),
          value: rangeMid(sanitiseRangeValueIn(patch[section][key], lo, hi, ui.initial)),
          ...(ui.format ? { format: ui.format } : sliderFormat(d.unit) ? { format: sliderFormat(d.unit) } : {}),
          onChange: (v) => {
            patch[section][key] = ui.write ? ui.write(v) : v;
            commit();
          },
        });
        if (section === 'filter') sliderFilterWraps[key] = sliderInput.closest('.ve-control');
      }
      if (section === 'filter') syncSliderFilter();
    }
  }

  // Knob-based editor (v5 module look). Throws only if createKnob does —
  // the caller catches and falls back to buildSliderEditor.
  // v12: `defaults` is the voice's own default Patch (base = deepMerge
  // (FALLBACK_PATCH, voice.defaults) in renderVoiceEditor) — every knob's
  // `defaultValue` comes from it, so double-click resets to what the
  // VOICE ships with, not just whatever the patch happened to load with.
  /**
   * `ghost` (v14 kit editor, percussion only) is null on the Common tab and
   * otherwise describes the per-instrument override being edited:
   *   { get(field), isOverridden(field), follow(field), refreshers }
   * `field` on a knob's options is the dotted patch path it edits
   * ('filter.cutoff'); it is consumed here, never passed to createKnob.
   */
  function buildKnobEditor(container, patch, commit, knobs, controls, defaults, ghost = null, track = null, detuneMode = null, walkPrefix = null, lane = null) {
    // Phase 2c: every registry-backed dial is its registryDial() — field,
    // ends and whether it may spread come from the row, and `facts` is the one place they are handed to createKnob. No dial
    // here states a domain, a curve or allowRange of its own;
    // tests/registry-contract.mjs scans this function to hold that.
    const facts = (dial) => ({ field: dial.field, min: dial.min, max: dial.max, allowRange: dial.allowRange });
    const sourceSpec = controlsSectionSpec(controls, 'source');
    const filterSpec = controlsSectionSpec(controls, 'filter');
    const adsrSpec = controlsSectionSpec(controls, 'adsr');
    const sendsSpec = controlsSectionSpec(controls, 'sends');
    const allowed = (spec, field) => controlsFieldAllowed(spec, field);

    const sections = document.createElement('div');
    sections.className = 'knob-sections';
    container.append(sections);

    function knobSection(heading) {
      const s = document.createElement('div');
      s.className = 'knob-section';
      const h = document.createElement('span');
      h.className = 'panel-label';
      asHeading(h, 5);
      h.textContent = heading;
      const row = document.createElement('div');
      row.className = 'knob-row';
      s.append(h, row);
      sections.append(s);
      return row;
    }

    function addKnob(row, options) {
      const cell = document.createElement('div');
      cell.className = 'knob-cell';
      row.append(cell);
      const { field, ghostMap, hint, ...knobOptions } = options;
      // v0.0.171: the dial says which parameter it edits, in the DOM.
      // A deliberate test seam, like window.__ambi4Engine — a dial's
      // bounds are only checkable against the registry row they are meant
      // to come from if something can pair the two up, and the label is a
      // display fact ('OSC 1'), not the parameter's name.
      if (field) cell.dataset.field = field;
      // The kit editor's "common" value, in this dial's own domain (a log
      // dial's ghost has to be mapped exactly as its live value was).
      // Handed to createKnob up front so a ghost-capable knob.js draws the
      // muted pointer on its first paint, not one frame later.
      const common = ghost && field ? ghost.get(field) : undefined;
      const ghostValue =
        common === undefined || common === null
          ? null
          : ghostMap
            ? ghostMap(common)
            : common;
      // v0.0.319: a spread patch dial's address is track.patch.<voice>.<field>.
      // A kit sound's own envelope walks as kindAdsr, one key for every
      // sound that has one; a dial still following Common walks as Common's.
      const address = () => `${walkPrefix}.${ghost && field.startsWith('adsr.') && ghost.isOverridden(field)
        ? `kindAdsr.${field.slice(5)}` : field}`;
      const bays = walkPrefix && track && field && knobOptions.allowRange !== false
        ? walkBays(track, address, ghost ? KIT_TAB_BAY_NOTE : '') : undefined;
      const withBays = bays ? { ...knobOptions, bays } : knobOptions;
      const handle = page.knobApi.createKnob(
        cell,
        ghostValue === null ? withBays : { ...withBays, ghostValue }
      );
      // Where a spread stands in the note being played, in this dial's own
      // units. A sound of the kit reports only once it has been struck.
      if (field && track) {
        const [section, key] = field.split('.');
        const kind = ghost?.kind;
        handle.live = (_, resolved) => {
          const patch = kind ? resolved.kinds[kind] : resolved.patches[track];
          if (!patch) return undefined;
          const at = (kind && section === 'adsr' ? patch.kindAdsr?.[key] : undefined) ?? patch[section]?.[key];
          return typeof at === 'number' ? (ghostMap ? ghostMap(at) : at) : null;
        };
      }
      knobs.push(handle);
      // v0.0.172: every dial says what you will hear, from its registry
      // row — the same tooltip-and-description the sculpt dials have had
      // since v19, now for the whole editor and from one source.
      if (field) describe(handle.el, hint || registryHint(field));
      if (ghostValue !== null) addGhost(cell, handle, field, knobOptions.format, ghostValue);
      return { cell, handle };
    }

    /**
     * The kit editor's "what does Common say" affordance, in whichever
     * form knob.js supports: a real GHOST POINTER on the dial face when it
     * exposes setGhost(), and otherwise a secondary text readout under the
     * dial ("common 2.0 kHz") with a dot in the track colour. Either way an
     * overridden dial takes the track accent (a ring on the cell) plus a
     * "follow" button that clears the override.
     */
    function addGhost(cell, handle, field, format, shown) {
      const fmt = typeof format === 'function' ? format : (v) => String(v);
      const pointer = typeof handle.setGhost === 'function';
      const row = document.createElement('div');
      row.className = 'knob-ghost';
      const follow = document.createElement('button');
      follow.type = 'button';
      follow.className = 'link-button knob-follow';
      follow.textContent = 'follow';
      follow.addEventListener('click', () => ghost.follow(field));
      describe(follow, 'Drop this instrument’s own value and follow the Common dial again.');
      if (pointer) {
        row.append(follow);
      } else {
        const dot = document.createElement('span');
        dot.className = 'knob-ghost-dot';
        dot.setAttribute('aria-hidden', 'true');
        const text = document.createElement('span');
        text.className = 'knob-ghost-value';
        text.textContent = `common ${
          isPlainObject(shown) ? `${fmt(shown.min)}–${fmt(shown.max)}` : fmt(shown)
        }`;
        row.append(dot, text, follow);
      }
      cell.classList.add('knob-cell-ghosted');
      if (pointer) cell.classList.add('knob-cell-ghost-pointer');
      cell.append(row);
      const refresh = () => {
        const overridden = ghost.isOverridden(field);
        cell.classList.toggle('knob-cell-overridden', overridden);
        follow.hidden = !overridden;
        // Re-asserted rather than set once: a knob that rebuilt its face
        // (a range split, a value commit) must not lose the pointer.
        if (pointer) {
          try {
            handle.setGhost(shown);
          } catch {}
        }
      };
      refresh();
      ghost.refreshers.push(refresh);
    }

    // The page owns the log transforms: the knob itself is linear, its
    // 0–1 position mapped onto the unit's range in format/onInput. v7:
    // `value`/the value onValue receives may be number|{min,max} — the
    // log map is monotonic over the (positive) domains this is used for,
    // so mapping each thumb independently preserves min ≤ max. `knobOpts`
    // carries allowRange/rangeDefault through to createKnob. v12:
    // `defaultLinear` (optional, same domain as `value`) is mapped through
    // the same toLog and passed on as the knob's `defaultValue`.
    // Phase 2c: handed the registry dial, whose ends the log maps over and
    // whose field and rangeability it carries to createKnob.
    function addLogKnob(row, label, dial, value, format, onValue, knobOpts, defaultLinear) {
      const { min, max } = dial;
      const toLog = (v) => valueToLog(clamp(v, min, max), min, max);
      const fromLog = (t) => logToValue(clamp(t, 0, 1), min, max);
      return addKnob(row, {
        label,
        min: 0,
        max: 1,
        value: mapRV(value, toLog),
        format: (t) => format(fromLog(t)),
        // Typed entry arrives in the dial's DISPLAY unit (Hz, ms, %…) —
        // the same unit format prints — and maps back through the log.
        // Rebuild rule (2026-12-18): a seconds dial reads "10 ms" below a
        // tenth of a second, and its typing box offered the bare number,
        // which was read as seconds: 10 ms typed back became 8 s. The box
        // now offers the number WITH its unit, to three significant
        // figures the readout rounds away ("1.5 ms" under a "2 ms").
        ...(format === secFormat ? {
          editFormat: (t) => secEditFormat(fromLog(t)),
          // "0.4 s" and "400 ms" say their unit; a bare number is in the
          // unit the box showed.
          parse: (n, ctx) => toLog((ctx?.unit ? /^ms$/i.test(ctx.unit) : /\bms\b/.test(ctx?.shown || '')) ? n / 1000 : n),
        } : { parse: (n) => toLog(n) }),
        // Ten significant figures: the log map's float noise (0.18 typed,
        // 0.18000000000000002 stored) is not a value anyone chose.
        onInput: (t) => onValue(mapRV(t, (x) => +fromLog(x).toPrecision(10))),
        // The ghost readout is handed the COMMON patch value in this
        // param's own units, so it needs the same linear→log mapping the
        // live value got before the (log-domain) format runs on it.
        ghostMap: (v) => mapRV(v, toLog),
        ...(defaultLinear != null ? { defaultValue: mapRV(defaultLinear, toLog) } : {}),
        ...knobOpts,
        field: dial.field,
        allowRange: dial.allowRange,
      });
    }

    // -- source --
    const source = controlsSectionVisible(sourceSpec) ? knobSection('Source') : null;
    const shape1Dial = registryDial('source.shape1');
    if (source && shape1Dial && allowed(sourceSpec, 'shape1')) {
      addKnob(source, {
        label: 'OSC 1',
        ...facts(shape1Dial),
        glyphOnly: true,
        // v0.0.74: the morph spreads. It was always CONTINUOUS — fractional
        // positions between sine, triangle, saw and square have been legal
        // since v5 — so calling it discrete was simply wrong.
        // v0.0.171: and its ends come from the registry row like every
        // other numeric dial. These two morphs were the pair phase 2a's
        // own summary claimed to have converted and had not; phase 2c
        // dropped the literal 0–3 they still fell back on, and their
        // marks are the row's whole steps (one per waveform).
        value: readShape(patch.source, 1) ?? 0,
        marks: integerMarks(shape1Dial),
        markGlyphs: SHAPE_MARK_GLYPHS,
        glyph: shapeGlyph,
        format: shapeFormat,
        defaultValue: readShape(defaults.source, 1) ?? 0,
        onInput: (v) => {
          writeShape(patch.source, 1, v);
          commit();
        },
      });
    }

    // v26: Mix is the osc1↔osc2 BALANCE, so it means nothing with one
    // source — it hides and re-shows with the Osc 2 toggle. `null` here is
    // "this voice has no Osc 2 control at all", which leaves Mix alone.
    let osc2Enabled = null;
    let syncMixCell = () => {};

    // Osc 2's "off" affordance: a toggle beside its dial (shape2 null).
    const shape2Dial = registryDial('source.shape2');
    if (source && shape2Dial && allowed(sourceSpec, 'shape2')) {
      let lastShape2 = readShape(patch.source, 2);
      osc2Enabled = lastShape2 !== null;
      const shape2Default = readShape(defaults.source, 2);
      const osc2Cell = document.createElement('div');
      osc2Cell.className = 'knob-cell knob-cell-toggle';
      const osc2Toggle = document.createElement('button');
      osc2Toggle.type = 'button';
      osc2Toggle.className = 'secondary-button osc2-toggle';
      osc2Toggle.textContent = 'Osc 2';
      osc2Toggle.setAttribute('aria-pressed', String(lastShape2 !== null));
      osc2Toggle.setAttribute('aria-label', 'Oscillator 2 on');
      osc2Cell.append(osc2Toggle);
      source.append(osc2Cell);
      describe(osc2Toggle, 'Adds a second oscillator; Mix balances the two.');

      const shape2Knob = addKnob(source, {
        label: 'OSC 2',
        // v0.0.74: the morph spreads. It was always CONTINUOUS — fractional
        // positions between sine, triangle, saw and square have been legal
        // since v5 — so calling it discrete was simply wrong.
        ...facts(shape2Dial),
        glyphOnly: true,
        value: lastShape2 ?? 0,
        marks: integerMarks(shape2Dial),
        markGlyphs: SHAPE_MARK_GLYPHS,
        glyph: shapeGlyph,
        format: shapeFormat,
        // Only a voice whose own default has osc2 ON declares a dial
        // default here — an off-by-default voice has no canonical "on"
        // shape to reset to, so the knob falls back to its own initial
        // (0) while the cell is reachable at all (i.e. toggled on).
        ...(shape2Default != null ? { defaultValue: shape2Default } : {}),
        onInput: (v) => {
          lastShape2 = mapRV(v, (x) => clamp(x, shape2Dial.min, shape2Dial.max));
          writeShape(patch.source, 2, lastShape2);
          commit();
        },
      });
      shape2Knob.cell.hidden = lastShape2 === null;

      osc2Toggle.addEventListener('click', () => {
        const on = osc2Toggle.getAttribute('aria-pressed') !== 'true';
        osc2Toggle.setAttribute('aria-pressed', String(on));
        shape2Knob.cell.hidden = !on;
        osc2Enabled = on;
        syncMixCell();
        if (on) {
          if (lastShape2 === null) lastShape2 = 0;
          writeShape(patch.source, 2, lastShape2);
          try {
            shape2Knob.handle.set?.(lastShape2);
          } catch {}
        } else {
          writeShape(patch.source, 2, null);
        }
        commit();
      });
    }

    const mixDial = registryDial('source.mix');
    if (source && mixDial && allowed(sourceSpec, 'mix')) {
      const [mixLo, mixHi] = [mixDial.min, mixDial.max];
      const mixKnob = addKnob(source, {
        label: 'Mix',
        ...facts(mixDial),
        value: sanitiseRangeValueIn(patch.source.mix, mixLo, mixHi, 0.5),
        format: plainFormat,
        defaultValue: defaults.source.mix,
        onInput: (v) => {
          patch.source.mix = mapRV(v, (x) => clamp(x, mixLo, mixHi));
          commit();
        },
      });
      // Visibility only — patch.source.mix is left exactly as it was, so
      // re-enabling Osc 2 brings the stored balance back untouched.
      if (osc2Enabled !== null && mixKnob) {
        syncMixCell = () => {
          mixKnob.cell.hidden = !osc2Enabled;
        };
        syncMixCell();
      }
    }
    // v12 shipped this unipolar because the sanitiser clamped detune to
    // [0,50]; it has taken -50..50 since v18, and the boot probe says so
    // rather than the version number. Bipolar gets a centre detent: the
    // ±1 ct either side of zero is inaudible, so swallowing it buys a
    // dial you can return to true by feel.
    const detuneDial = registryDial('source.detune');
    if (source && detuneDial && allowed(sourceSpec, 'detune')) {
      const bipolar = detuneDial.min < 0;
      const detent = (x) => {
        const n = Math.round(clamp(x, detuneDial.min, detuneDial.max));
        return bipolar && Math.abs(n) <= DETUNE_DETENT ? 0 : n;
      };
      // v0.0.143 (his 117): "surely that should only exist when you have
      // OSC 2 on, as IMHO it would intuitively be the detune between OSC1
      // and OSC2". v0.0.158 (his 135) finishes the thought: on a genuine
      // two-oscillator voice (detuneMode 'pair') the layer spreads are
      // normalised so the dial value IS the exact gap between osc 1 and
      // osc 2 in cents — so it is called Detune, and it hides with osc 2
      // off, because a gap needs two. On a unison STACK (the eighties saw
      // is five saws spread apart) the dial scales the whole field's
      // width, keeps the conventional name Spread, and still works with
      // osc 2 off. voices-smoke MEASURES both claims off the rendered
      // graph rather than trusting the tables.
      const pairGap = detuneMode === 'pair';
      const spreadCell = addKnob(source, {
        label: pairGap ? 'Detune' : 'Spread',
        ...facts(detuneDial),
        step: 1,
        ...(bipolar ? { marks: [detuneDial.min, 0, detuneDial.max] } : {}),
        value: sanitiseRangeValueIn(patch.source.detune, detuneDial.min, detuneDial.max, 4),
        format: (v) => detuneFormat(v, bipolar),
        defaultValue: defaults.source.detune,
        onInput: (v) => {
          patch.source.detune = mapRV(v, detent);
          commit();
        },
      });
      describe(
        spreadCell.cell,
        pairGap
          ? 'The exact gap between OSC 1 and OSC 2, in cents — plus is OSC 2 '
            + 'sharp of OSC 1, minus flat.'
          : 'How far apart the oscillator stack sits, in cents. This voice is '
            + 'a stack of the same waveform rather than two different ones, so '
            + 'this still widens it with OSC 2 off.'
      );
      // A gap needs two oscillators: on a pair voice the dial follows the
      // OSC 2 toggle the same way Mix does. Composed onto syncMixCell so
      // the toggle's one call keeps both in step; the stored value is
      // untouched, so switching OSC 2 back on restores the gap as was.
      if (pairGap && osc2Enabled !== null) {
        const syncMixOnly = syncMixCell;
        syncMixCell = () => {
          syncMixOnly();
          spreadCell.cell.hidden = !osc2Enabled;
        };
        syncMixCell();
      }
    }
    // v18: percussion trades the 3-position Octave switch for a continuous
    // Pitch dial (±24 semitones) and gains a Noise dial — but only where
    // the engine's own PATCH_SCHEMA accepts those fields (probed at boot).
    // Without engine support the Octave switch stays exactly as it was.
    const pitchInPlaceOfOctave = track === 'percussion' && engineCaps.patchPitch;
    // The voice's `controls` may not name the new fields yet: a percussion
    // voice that lets you edit Octave is letting you edit the same thing.
    const sourceEditable = (field) =>
      allowed(sourceSpec, field) || allowed(sourceSpec, 'octave');

    // open question 11: the dial spans the row's two octaves either way, as
    // the sanitiser and every voice's OCTAVES table do. It stopped at one,
    // so a link carrying +2 played at +2 under a dial reading +1.
    const octaveDial = registryDial('source.octave');
    if (source && octaveDial && !pitchInPlaceOfOctave && allowed(sourceSpec, 'octave')) {
      addKnob(source, {
        label: 'Octave',
        ...facts(octaveDial),
        // v0.0.74: this spreads now. The owner's "either tell me why you
        // won't add variation to all dials, or add it to them all" — and
        // the reason I had given did not survive contact. An oscillator
        // that jumps octave bar by bar is an ordinary synth behaviour;
        // the engine takes a span here and rounds the walk to one of the
        // switch's own stops, so a span never lands between them.
        step: 1,
        value: sanitiseRangeValueIn(patch.source.octave, octaveDial.min, octaveDial.max, 0),
        marks: integerMarks(octaveDial),
        format: (v) => (v > 0 ? `+${Math.round(v)}` : String(Math.round(v))),
        defaultValue: defaults.source.octave,
        onInput: (v) => {
          patch.source.octave = mapRV(v, (n) => Math.round(clamp(n, octaveDial.min, octaveDial.max)));
          commit();
        },
      });
    }

    const pitchDial = registryDial('source.pitch');
    if (source && pitchDial && pitchInPlaceOfOctave && sourceEditable('pitch')) {
      const semitones = (v) => {
        const n = Math.round(v);
        return n > 0 ? `+${n} st` : `${n} st`;
      };
      const [ptLo, ptHi] = [pitchDial.min, pitchDial.max];
      addKnob(source, {
        label: 'Pitch',
        ...facts(pitchDial),
        step: 1,
        // An older stored patch carries the octave switch instead; ×12
        // reads it in the new dial's units so nothing jumps on upgrade.
        // AUDIT FIX: pitch is rangeable like every numeric dial — the old
        // clamp() on a {min,max} span produced NaN, so a sideways drag
        // wrote NaN into the patch and the pitch silently reverted.
        value: sanitiseRangeValueIn(
          patch.source.pitch ?? (patch.source.octave || 0) * 12,
          ptLo,
          ptHi,
          0
        ),
        // Ends, octaves either way and the centre: the row's ±24 drawn.
        marks: [ptLo, ptLo / 2, 0, ptHi / 2, ptHi],
        format: semitones,
        defaultValue: defaults.source.pitch ?? (defaults.source.octave || 0) * 12,
        onInput: (v) => {
          patch.source.pitch = mapRV(v, (n) => Math.round(clamp(n, ptLo, ptHi)));
          commit();
        },
      });
    }

    const noiseDial = noiseDialFor(defaults);
    if (source && noiseDial && track === 'percussion' && engineCaps.patchNoise && sourceEditable('noise')) {
      const [nzLo, nzHi] = [noiseDial.min, noiseDial.max];
      addKnob(source, {
        label: 'Noise',
        ...facts(noiseDial),
        value: sanitiseRangeValueIn(patch.source.noise, nzLo, nzHi, defaults.source.noise ?? 0.5),
        format: pctFormat,
        parse: pctParse,
        ...(noiseDial.balance ? { ...NOISE_READOUT, marks: [nzLo, 1, nzHi], hint: registryHint(noiseDial.field, true) } : {}),
        ...(defaults.source.noise != null ? { defaultValue: defaults.source.noise } : {}),
        onInput: (v) => {
          patch.source.noise = mapRV(v, (x) => clamp(x, nzLo, nzHi));
          commit();
        },
      });
    }
    const noiseTypeDial = registryDial('source.noiseType');
    if (source && noiseTypeDial && defaults.source.noiseType) {
      const types = noiseTypeDial.values;
      const at = (v) => types[Math.round(clamp(v, noiseTypeDial.min, noiseTypeDial.max))];
      addKnob(source, {
        label: 'Noise type',
        ...facts(noiseTypeDial),
        ghostMap: (v) => Math.max(0, types.indexOf(v)),
        step: 1,
        value: Math.max(0, types.indexOf(patch.source.noiseType)),
        marks: integerMarks(noiseTypeDial),
        format: (v) => NOISE_TYPE_LABELS[at(v)],
        defaultValue: Math.max(0, types.indexOf(defaults.source.noiseType)),
        onInput: (v) => { patch.source.noiseType = at(v); commit(); },
      });
    }

    // v20 wavefolder: a shape MODIFIER, so it belongs to whatever has an
    // oscillator to fold — a voice that lets you re-type shape1 has one.
    // Bypassed at 0 (no extra nodes), which is every voice's default until
    // the library starts shipping folded ones.
    // AUDIT FIX (see the fallback builder above): the voice must publish a
    // fold for the dial to do anything.
    if (
      source &&
      engineCaps.patchFold &&
      allowed(sourceSpec, 'fold') &&
      typeof defaults?.source?.fold === 'number' &&
      registryDial('source.fold')
    ) {
      const foldDial = registryDial('source.fold');
      const [fdLo, fdHi] = [foldDial.min, foldDial.max];
      addKnob(source, {
        label: 'Fold',
        ...facts(foldDial),
        value: sanitiseRangeValueIn(patch.source.fold, fdLo, fdHi, defaults.source.fold ?? 0),
        format: pctFormat,
        parse: pctParse,
        defaultValue: defaults.source.fold ?? 0,
        onInput: (v) => {
          patch.source.fold = mapRV(v, (x) => clamp(x, fdLo, fdHi));
          commit();
        },
      });
    }

    // -- v19 sculpting / call groups --
    // Their own labelled sub-rows rather than more dials crowded into
    // Source: sixteen fields in one row would read as a wall, and the
    // group names (Spectral / Motion / Bursts, Glide / Formants /
    // Phrasing) are how the surface is taught.
    for (const [heading, specs] of v19GroupsFor(sourceSpec, defaults)) {
      const row = knobSection(heading);
      for (const spec of specs) {
        const write = (v) => {
          patch.source[spec.field] = mapRV(v, (x) =>
            spec.step === 1 ? Math.round(clamp(x, spec.min, spec.max)) : clamp(x, spec.min, spec.max)
          );
          commit();
        };
        // Phase 2c: field and rangeability are the spec's registry dial
        // (once one blanket engineCaps.patchV19Range for all sixteen).
        const knobOpts = {
          ...(spec.step ? { step: spec.step } : {}),
          ...(spec.marks ? { marks: spec.marks } : {}),
        };
        const shipped = isPlainObject(defaults.source) ? defaults.source[spec.field] : undefined;
        const fallbackDefault = isNumberOrRange(shipped) ? shipped : spec.fallback;
        const cell = spec.log
          ? addLogKnob(
              row,
              spec.label,
              spec.dial,
              v19Value(patch, defaults, spec),
              spec.format,
              write,
              knobOpts,
              fallbackDefault
            )
          : addKnob(row, {
              label: spec.label,
              ...facts(spec.dial),
              value: v19Value(patch, defaults, spec),
              format: spec.format,
              defaultValue: fallbackDefault,
              onInput: write,
              ...knobOpts,
            });
        void cell;
      }
    }

    // -- FM (v0.0.175, unit 4 of docs/synthesis-programme.md) --
    // Only a voice whose defaults publish `fm` grows the section: the
    // disclosure rule the Spectral, Motion and Burst rows already follow.
    const fmSpec = controlsSectionSpec(controls, 'fm');
    const fmOn = isPlainObject(defaults.fm) && isPlainObject(patch.fm) && controlsSectionVisible(fmSpec);
    const fmRow = fmOn ? knobSection('FM') : null;
    // Phase 2c: a dial's curve is its row's — log rows take the log knob.
    const addRegistryKnob = (row, label, dial, value, format, write, defaultValue) => (dial.log
      ? addLogKnob(row, label, dial, value, format, write, {}, defaultValue)
      : addKnob(row, { label, ...facts(dial), value, format, defaultValue, onInput: write }));
    const fmRatioDial = registryDial('fm.ratio');
    if (fmRow && fmRatioDial && allowed(fmSpec, 'ratio')) {
      const [lo, hi] = [fmRatioDial.min, fmRatioDial.max];
      addRegistryKnob(
        fmRow, 'Ratio', fmRatioDial,
        sanitiseRangeValueIn(patch.fm.ratio, lo, hi, defaults.fm.ratio),
        timesFormat,
        (v) => {
          patch.fm.ratio = mapRV(v, (x) => clamp(x, lo, hi));
          commit();
        },
        defaults.fm.ratio
      );
    }
    const fmDepthDial = registryDial('fm.depth');
    if (fmRow && fmDepthDial && allowed(fmSpec, 'depth')) {
      const [lo, hi] = [fmDepthDial.min, fmDepthDial.max];
      addRegistryKnob(
        fmRow, 'Depth', fmDepthDial,
        sanitiseRangeValueIn(patch.fm.depth, lo, hi, defaults.fm.depth),
        timesFormat,
        (v) => {
          patch.fm.depth = mapRV(v, (x) => clamp(x, lo, hi));
          commit();
        },
        defaults.fm.depth
      );
    }
    const fmBiteDial = registryDial('fm.bite');
    if (fmRow && fmBiteDial && allowed(fmSpec, 'bite')) {
      const [lo, hi] = [fmBiteDial.min, fmBiteDial.max];
      addRegistryKnob(
        fmRow, 'Bite', fmBiteDial,
        sanitiseRangeValueIn(patch.fm.bite, lo, hi, defaults.fm.bite),
        secFormat,
        (v) => {
          patch.fm.bite = mapRV(v, (x) => clamp(x, lo, hi));
          commit();
        },
        defaults.fm.bite
      );
    }

    // -- Additive (v0.0.176, unit 5) -- drawbars, on a voice that publishes
    // `additive`, and only the partials it has (the controls list).
    const addSpec = controlsSectionSpec(controls, 'additive');
    const addOn = isPlainObject(defaults.additive) && isPlainObject(patch.additive) && controlsSectionVisible(addSpec);
    const addRow = addOn ? knobSection('Additive') : null;
    if (addRow) {
      for (const key of Object.keys(defaults.additive)) {
        const dial = registryDial(`additive.${key}`);
        if (!dial || !allowed(addSpec, key) || !isPlainObject(patch.additive)) continue;
        const isStretch = key === 'stretch';
        const [lo, hi] = [dial.min, dial.max];
        addRegistryKnob(
          addRow, isStretch ? 'Stretch' : `P${key.slice(1)}`, dial,
          sanitiseRangeValueIn(patch.additive[key], lo, hi, defaults.additive[key]),
          isStretch ? stretchFormat : timesFormat,
          (v) => {
            patch.additive[key] = mapRV(v, (x) => clamp(x, lo, hi));
            commit();
          },
          defaults.additive[key]
        );
      }
    }

    // -- Modal (v0.0.177, unit 6) -- a struck object, on a voice that
    // publishes `modal`. Material is an enumeration dial like Type.
    const modalSpec = controlsSectionSpec(controls, 'modal');
    const modalOn = isPlainObject(defaults.modal) && isPlainObject(patch.modal) && controlsSectionVisible(modalSpec);
    const modalRow = modalOn ? knobSection('Modal') : null;
    const materialDial = registryDial('modal.material');
    if (modalRow && materialDial && allowed(modalSpec, 'material')) {
      const materials = materialDial.values;
      const top = materialDial.max;
      addKnob(modalRow, {
        label: 'Material',
        // An enumeration: the dial is the value index, and its row says
        // it may not spread — see the Type dial.
        ...facts(materialDial),
        ghostMap: (v) => Math.max(0, materials.indexOf(v)),
        step: 1,
        value: Math.max(0, materials.indexOf(patch.modal.material)),
        marks: integerMarks(materialDial),
        format: (v) => materialLabel(materials[Math.round(clamp(v, materialDial.min, top))]),
        defaultValue: Math.max(0, materials.indexOf(defaults.modal.material)),
        onInput: (v) => {
          patch.modal.material = materials[Math.round(clamp(v, materialDial.min, top))];
          commit();
        },
      });
    }
    const hardnessDial = registryDial('modal.hardness');
    if (modalRow && hardnessDial && allowed(modalSpec, 'hardness')) {
      const [lo, hi] = [hardnessDial.min, hardnessDial.max];
      addRegistryKnob(
        modalRow, 'Hardness', hardnessDial,
        sanitiseRangeValueIn(patch.modal.hardness, lo, hi, defaults.modal.hardness),
        timesFormat,
        (v) => {
          patch.modal.hardness = mapRV(v, (x) => clamp(x, lo, hi));
          commit();
        },
        defaults.modal.hardness
      );
    }
    const dampingDial = registryDial('modal.damping');
    if (modalRow && dampingDial && allowed(modalSpec, 'damping')) {
      const [lo, hi] = [dampingDial.min, dampingDial.max];
      addRegistryKnob(
        modalRow, 'Damping', dampingDial,
        sanitiseRangeValueIn(patch.modal.damping, lo, hi, defaults.modal.damping),
        timesFormat,
        (v) => {
          patch.modal.damping = mapRV(v, (x) => clamp(x, lo, hi));
          commit();
        },
        defaults.modal.damping
      );
    }

    // -- Plucked string -- a Karplus-Strong string on an AudioWorklet, on
    // a voice that publishes `pluck` (the melody's and the arp's Plucked
    // string) and no other: the disclosure rule, as for Modal. Three
    // linear dials, domains, spread and words from their registry rows.
    for (const [section, title, dials] of PLAYED_SECTIONS) {
    const pluckSpec = controlsSectionSpec(controls, section);
    const pluckOn = isPlainObject(defaults[section]) && isPlainObject(patch[section]) && controlsSectionVisible(pluckSpec);
    const pluckRow = pluckOn ? knobSection(title) : null;
    // v0.0.251 merge: the row's own facts (domain, rangeable), as every
    // other registry dial since phase 2c.
    for (const [key, label] of dials) {
      const dial = registryDial(`${section}.${key}`);
      if (!pluckRow || !dial || !(key in defaults[section]) || !allowed(pluckSpec, key) || !drawnFor(dial.field, track, lane)) continue;
      const [lo, hi] = [dial.min, dial.max];
      addKnob(pluckRow, {
        label,
        ...facts(dial),
        value: sanitiseRangeValueIn(patch[section][key], lo, hi, defaults[section][key]),
        format: pctFormat,
        parse: pctParse,
        defaultValue: defaults[section][key],
        onInput: (v) => {
          patch[section][key] = mapRV(v, (x) => clamp(x, lo, hi));
          commit();
        },
      });
    }
    }

    // -- A modelled instrument -- the section of the one machine a voice
    // plays (instrument-dials.js), on a voice that publishes it. Every
    // constant that is part of the SOUND is one of these dials.
    const model = instrumentOf(defaults);
    if (model && isPlainObject(patch[model]) && controlsSectionVisible(controlsSectionSpec(controls, model))) {
      const [heading, words] = INSTRUMENT_WORDS[model];
      const row = knobSection(heading);
      for (const [key, [label, how]] of Object.entries(words)) {
        const dial = registryDial(`${model}.${key}`);
        if (!dial) continue;
        if (dial.kind === 'enum') {
          const at = (v) => dial.values[Math.round(clamp(v, dial.min, dial.max))];
          addKnob(row, {
            label,
            ...facts(dial),
            ghostMap: (v) => Math.max(0, dial.values.indexOf(v)),
            step: 1,
            value: Math.max(0, dial.values.indexOf(patch[model][key])),
            marks: integerMarks(dial),
            format: (v) => at(v)[0].toUpperCase() + at(v).slice(1),
            defaultValue: Math.max(0, dial.values.indexOf(defaults[model][key])),
            onInput: (v) => { patch[model][key] = at(v); commit(); },
          });
          continue;
        }
        const value = sanitiseRangeValueIn(patch[model][key], dial.min, dial.max, defaults[model][key]);
        const write = (v) => {
          patch[model][key] = mapRV(v, (x) => (dial.whole ? Math.round(clamp(x, dial.min, dial.max)) : clamp(x, dial.min, dial.max)));
          commit();
        };
        if (dial.log) addLogKnob(row, label, dial, value, INSTRUMENT_FORMATS[how], write, {}, defaults[model][key]);
        else {
          addKnob(row, {
            label,
            ...facts(dial),
            ...(dial.whole ? { step: 1, marks: integerMarks(dial) } : {}),
            value,
            format: INSTRUMENT_FORMATS[how],
            ...(how === 'pct' ? { parse: pctParse } : {}),
            defaultValue: defaults[model][key],
            onInput: write,
          });
        }
      }
    }

    // -- Pulse & sync -- a band-limited oscillator on an AudioWorklet,
    // on a voice that publishes `pulse` (Pulse bass, Sync lead) and no
    // other: the disclosure rule again, and only the fields that voice
    // publishes. Sync ratio is a log dial (three octaves); Synced wave is an
    // enumeration dial like Material; Width is a plain percentage, and on
    // a saw slave its hint says it does nothing rather than hiding it.
    const pulseSpec = controlsSectionSpec(controls, 'pulse');
    const pulseOn = isPlainObject(defaults.pulse) && isPlainObject(patch.pulse) && controlsSectionVisible(pulseSpec);
    const pulseRow = pulseOn ? knobSection('Pulse & sync') : null;
    const pulseHas = (key) => pulseRow && key in defaults.pulse && allowed(pulseSpec, key);
    const pulseRatioDial = registryDial('pulse.ratio');
    if (pulseRatioDial && pulseHas('ratio')) {
      const [lo, hi] = [pulseRatioDial.min, pulseRatioDial.max];
      addRegistryKnob(
        pulseRow, 'Sync ratio', pulseRatioDial,
        sanitiseRangeValueIn(patch.pulse.ratio, lo, hi, defaults.pulse.ratio),
        timesFormat,
        (v) => {
          patch.pulse.ratio = mapRV(v, (x) => clamp(x, lo, hi));
          commit();
        },
        defaults.pulse.ratio
      );
    }
    const pulseSlaveDial = registryDial('pulse.slave');
    if (pulseSlaveDial && pulseHas('slave')) {
      const slaves = pulseSlaveDial.values;
      const top = pulseSlaveDial.max;
      addKnob(pulseRow, {
        label: 'Synced wave',
        ...facts(pulseSlaveDial),
        ghostMap: (v) => Math.max(0, slaves.indexOf(v)),
        step: 1,
        value: Math.max(0, slaves.indexOf(patch.pulse.slave)),
        marks: integerMarks(pulseSlaveDial),
        format: (v) => SLAVE_LABELS[slaves[Math.round(clamp(v, pulseSlaveDial.min, top))]],
        defaultValue: Math.max(0, slaves.indexOf(defaults.pulse.slave)),
        onInput: (v) => {
          patch.pulse.slave = slaves[Math.round(clamp(v, pulseSlaveDial.min, top))];
          commit();
        },
      });
    }
    const pulseWidthDial = registryDial('pulse.width');
    if (pulseWidthDial && pulseHas('width')) {
      const [lo, hi] = [pulseWidthDial.min, pulseWidthDial.max];
      addKnob(pulseRow, {
        label: 'Width',
        ...facts(pulseWidthDial),
        value: sanitiseRangeValueIn(patch.pulse.width, lo, hi, defaults.pulse.width),
        format: pctFormat,
        parse: pctParse,
        defaultValue: defaults.pulse.width,
        onInput: (v) => {
          patch.pulse.width = mapRV(v, (x) => clamp(x, lo, hi));
          commit();
        },
      });
    }

    // -- filter, envelope, sends: ONE loop over the registry (phase 2c,
    // v0.0.187). Each numeric dial's domain, curve (log → addLogKnob) and
    // unit (→ the format) come from its row, and whether it may spread
    // is the row's `rangeable`, derived rather than hand-passed. What
    // stays per dial is what is genuinely a page fact: its label, whether
    // it opens as a span by default (cutoff and the sends, since v7), and
    // cutoff's whole-hertz write. Each dial is its registryDial() and
    // nothing else (Resonance turns on its row's log curve since open
    // question 10: the useful end below 2 has most of the travel).
    // The Type dial (an enumeration) and the kit's envelope note keep
    // their own code, inside the loop's own section.
    const PATCH_DIALS = [
      ['filter', 'Filter', filterSpec, [
        ['cutoff', 'Cutoff', { initial: 2000, rangeDefault: true, write: Math.round }],
        // v0.0.257: the Vowel filter's position, a row of its own
        // (patch.filter.vowel), shown in Cutoff's place only while Vowel
        // is the type — filterDialLive() and syncFilterCells below. It
        // rides with Type (`withType`): a voice offering the type menu
        // offers its vowel. Letters for a readout, a tick per vowel.
        ['vowel', 'Vowel', { initial: 2, format: vowelFormat, marks: true, withType: true }],
        ['q', 'Resonance', { initial: 0.7 }],
        ['envAmount', 'Env amount', { initial: 0.3 }],
      ]],
      ['adsr', 'Envelope', adsrSpec, [
        ['attack', 'Attack', { initial: 0.01 }],
        ['decay', 'Decay', { initial: 0.2 }],
        ['sustain', 'Sustain', { initial: 0.7 }],
        ['release', 'Release', { initial: 0.5 }],
      ]],
      ['sends', 'Sends', sendsSpec, [
        ['reverb', 'Reverb', { initial: 0.3, rangeDefault: true }],
        ['delay', 'Delay', { initial: 0.15, rangeDefault: true }],
      ]],
    ];
    const formatForUnit = (unit) => (unit === 'Hz' ? hzFormat : unit === 's' ? secFormat : plainFormat);
    // v0.0.251: the filter cells whose visibility follows the type.
    // Visibility only, as with Mix and OSC 2: the stored cutoff is left
    // exactly as it was, so choosing Low-pass again brings it back.
    const filterCells = {};
    const syncFilterCells = () => {
      for (const [key, cell] of Object.entries(filterCells)) {
        if (cell) cell.hidden = !filterDialLive(patch.filter.type, key);
      }
    };
    for (const [section, heading, spec, dials] of PATCH_DIALS) {
      const row = controlsSectionVisible(spec) ? knobSection(heading) : null;
      if (!row) continue;
      const typeDial = section === 'filter' ? registryDial('filter.type') : null;
      if (typeDial && allowed(spec, 'type')) {
      const order = typeDial.values;
      addKnob(row, {
        label: 'Type',
        // An enumeration, so its row says it may not spread. The dial's
        // domain is the value index, the patch stores the name.
        ...facts(typeDial),
        ghostMap: (v) => Math.max(0, order.indexOf(v)),
        step: 1,
        value: Math.max(0, order.indexOf(patch.filter.type)),
        marks: integerMarks(typeDial),
        format: (v) => FILTER_DIAL_LABELS[order[Math.round(clamp(v, typeDial.min, typeDial.max))]],
        defaultValue: Math.max(0, order.indexOf(defaults.filter.type)),
        onInput: (v) => {
          patch.filter.type = order[Math.round(clamp(v, typeDial.min, typeDial.max))];
          syncFilterCells();
          commit();
        },
      });

      }
      if (section === 'adsr' && track === 'percussion') {
      describe(
        row,
        ghost
          ? 'This sound’s own envelope — exact. The Common tab’s Decay '
            + 'scales every sound together; its other dials apply to any '
            + 'sound that has not set its own.'
          : 'Each sound keeps its own envelope (see its tab). Decay here '
            + 'SCALES them all — double it and every sound rings twice as '
            + 'long; the other dials apply to sounds that have not set '
            + 'their own.'
      );

      }
      for (const [key, label, ui] of dials) {
        const path = `${section}.${key}`;
        const dial = registryDial(path);
        if (!dial || !allowed(spec, ui.withType ? 'type' : key)) continue;
        const [lo, hi] = [dial.min, dial.max];
        const format = ui.format || formatForUnit(dial.unit);
        const value = sanitiseRangeValueIn(patch[section][key], lo, hi, ui.initial);
        const write = ui.write
          ? (v) => { patch[section][key] = mapRV(v, ui.write); commit(); }
          : dial.log
            ? (v) => { patch[section][key] = v; commit(); }
            : (v) => { patch[section][key] = mapRV(v, (x) => clamp(x, lo, hi)); commit(); };
        const knobOpts = ui.rangeDefault ? { rangeDefault: true } : {};
        // A field no stock voice publishes (filter.vowel) resets to the
        // dial's own initial; every other field's default is the voice's.
        const resetTo = defaults[section][key] ?? ui.initial;
        let made;
        if (dial.log) {
          made = addLogKnob(row, label, dial, value, format, write, knobOpts, resetTo);
        } else {
          made = addKnob(row, {
            label,
            ...facts(dial),
            ...(ui.step ? { step: ui.step } : {}),
            ...(ui.marks ? { marks: integerMarks(dial) } : {}),
            value,
            format,
            defaultValue: resetTo,
            onInput: write,
            ...knobOpts,
          });
        }
        if (section === 'filter' && made) filterCells[key] = made.cell;
      }
      if (section === 'filter') syncFilterCells();
    }
  }

  // The sound finder's pressed words per track, and the sound they left.
  const finderRuns = new Map();
  const finderMark = (track) => JSON.stringify([page.settings.tracks[track]?.voice, page.settings.patches[track] || {}]);

  async function renderVoiceEditorBuild(track, opts = {}) {
    const container = document.getElementById(`voice-editor-${track}`);
    const voiceId = opts.voiceId || page.settings.tracks[track].voice;

    // Claim the editor slot BEFORE the await, not after: a quick row
    // switch closes this container (hiding it, tearing down whatever
    // was registered) while we're still awaiting the voices module, so
    // registering openEditors first lets that teardown actually find
    // and cancel us instead of racing a build onto a hidden container.
    teardownEditor(track);
    container.innerHTML = '';
    const ed = { scope: null, knobs: [], extras: null, seq: null };
    openEditors.set(track, ed);

    const voices = await getVoicesTable();
    if (container.hidden) return; // closed while awaiting — leave no live rAF scope loop behind
    // Superseded while awaiting: a second render of this track claimed the
    // slot after this one did. It builds the editor; this one must build
    // nothing — appending here as well put every control in the container
    // twice, and left this build's listeners (engine subscriptions, the
    // pins and rules registries) holding it alive after the next render
    // detached it, since teardownEditor only ever sees the registered one.
    if (openEditors.get(track) !== ed) return;
    const voiceEntry = voices && voices[track] && voices[track][voiceId] ? voices[track][voiceId] : null;
    // Feature-detect .defaults / .controls — absent on an older
    // engine-voices build; absent .controls = render every section/field
    // (the pre-v8 behaviour).
    const defaults = voiceEntry && voiceEntry.defaults ? voiceEntry.defaults : null;
    const controls = voiceEntry && voiceEntry.controls ? voiceEntry.controls : null;
    // The voice's full default Patch — every knob's `defaultValue` (what a
    // double-click returns to) is read off it. Same expression
    // resolveTrackPatch merges the stored override onto, so the dials and
    // the sound they describe can never disagree.
    const base = deepMerge(FALLBACK_PATCH, defaults || {});
    // resolveTrackPatch reads voicesTable (set by the getVoicesTable()
    // await just above) + normalises shapes the same way this used to
    // inline — also feeds the front oscilloscope's stopped-state preview.
    const patch = resolveTrackPatch(track, voiceId);

    // ---- v14 kit editor: Common | High | Mid | Low -------------------
    // The percussion patch may carry sparse per-instrument overrides at
    // patch.perKind[kind]; `kitKind` is null on the Common tab and the
    // kind id on an instrument tab. The dials always edit ONE object:
    // `editView` — the patch itself on Common, or a merged
    // common+override view on an instrument tab, whose differences from
    // common are folded back into perKind on every commit (so an
    // override only ever exists for a dial the user actually moved).
    // The engine may not honour perKind yet; the overrides persist and
    // are preset-captured regardless, and an engine that ignores the key
    // simply plays the common patch.
    //
    // v21: the tabs are the LANE list, not a fixed low/mid/high triple —
    // perKind keys follow lane ids, so a lane the user added gets its own
    // tab and its own overrides. The three built-in lanes keep the ids the
    // v14 kit editor wrote, so every stored override still lands.
    const kitCapable = track === 'percussion';
    const kitTabList = () =>
      kitCapable
        ? laneListFor(track, page.settings.tracks[track]).map((lane) => [lane.key, lane.label])
        : [];
    let kitKind =
      kitCapable && kitTabList().some(([k]) => k === opts.kind) ? opts.kind : null;
    let editView = patch;
    let ghostRefreshers = [];

    function commonPatch() {
      const clone = structuredClone(patch);
      delete clone.perKind;
      return clone;
    }

    // v0.0.159 (his 129a): the voice publishes each sound's OWN envelope
    // in defaults.perKind, so a sound's tab opens on that truth and an
    // override only ever records what the user moved AWAY from it. The
    // kit-wide envelope dials on Common are a SCALE over all of them.
    function publishedKind(kind) {
      const per = base && isPlainObject(base.perKind) ? base.perKind : null;
      return per && isPlainObject(per[kind]) ? structuredClone(per[kind]) : {};
    }
    function kindBaseline(kind) {
      return deepMerge(commonPatch(), publishedKind(kind));
    }

    function kindOverride(kind) {
      const per = isPlainObject(patch.perKind) ? patch.perKind : null;
      return per && isPlainObject(per[kind]) ? per[kind] : {};
    }

    /** Fields of `view` that differ from `common`, section by section. */
    function sparseOverride(common, view) {
      const out = {};
      for (const section of PATCH_SECTIONS) {
        const from = isPlainObject(common[section]) ? common[section] : {};
        const to = isPlainObject(view[section]) ? view[section] : {};
        for (const field of Object.keys(to)) {
          if (JSON.stringify(to[field]) === JSON.stringify(from[field])) continue;
          if (!out[section]) out[section] = {};
          out[section][field] = structuredClone(to[field]);
        }
      }
      return out;
    }

    function storePatch() {
      collapseSpans(patch);
      if (!page.settings.patches[track]) page.settings.patches[track] = {};
      page.settings.patches[track][voiceId] = patch;
      sendPatch(track, voiceId, patch);
      scheduleScopeRender(track);
      persistSettings();
      // The row's selector reads "Custom (…)" from this comparison.
      refreshVoiceSelect(track);
      renderWords();
    }

    /**
     * Rebuild rule (2026-12-18): a span whose two ends meet is a number.
     * Typing "900-900" into a spread dial (every spread dial's readout
     * offers its value that way) stored { min: 900, max: 900 }, and the
     * engine opens a walk for any span — one draw from the piece's dice —
     * so a patch typed in to match a genre played different notes from
     * the genre itself. The dial still shows its two equal ends.
     */
    function collapseSpans(node) {
      if (!isPlainObject(node)) return;
      for (const [key, v] of Object.entries(node)) {
        if (isPlainObject(v) && Object.keys(v).length === 2 && Number.isFinite(v.min) && v.min === v.max) node[key] = v.min;
        else collapseSpans(v);
      }
    }

    function commit() {
      collapseSpans(editView);
      if (kitKind) {
        const over = sparseOverride(kindBaseline(kitKind), editView);
        if (!isPlainObject(patch.perKind)) patch.perKind = {};
        if (Object.keys(over).length) patch.perKind[kitKind] = over;
        else delete patch.perKind[kitKind];
        if (!Object.keys(patch.perKind).length) delete patch.perKind;
        for (const refresh of ghostRefreshers) refresh();
      }
      storePatch();
    }

    // v14 header: track name + "sounding" note, the dice re-roll and the
    // Randomness mirror. UI review fix 12 (2026-10-03): no Off/Auto/On
    // radios here any more — the row's lamp, right above, is the one
    // control for a track's state.
    container.classList.add(trackColourClass(track));
    const header = document.createElement('div');
    header.className = 've-header';
    const headerTitle = document.createElement('span');
    headerTitle.className = 'panel-label ve-title';
    asHeading(headerTitle, 4);
    headerTitle.textContent = page.TRACK_LABELS[track];
    const sounding = document.createElement('span');
    sounding.className = 'value-readout ve-sounding';
    sounding.hidden = true;
    const extrasBox = document.createElement('div');
    extrasBox.className = 'track-extras ve-extras';
    // v0.0.172 (docs/synthesis-programme.md § 3): the editor names the
    // engine. A chip beside the track name says which synthesis class
    // this voice is, and one sentence under the header says what that
    // means — so the words are taught where the dials are, and a section
    // that appears only on this engine's voices has already been
    // introduced. The chip carries the class id in the DOM for the tests.
    const engineId = voiceEntry && typeof voiceEntry.engineType === 'string'
      ? voiceEntry.engineType.trim()
      : '';
    const engineWords = engineId
      ? engineWordsFor(engineId, voiceEntry) || { label: engineId[0].toUpperCase() + engineId.slice(1), words: '' }
      : null;
    // v0.0.184: the chip is a button — press it for a short lesson on
    // this engine, on these dials.
    const engineChip = document.createElement('button');
    engineChip.type = 'button';
    engineChip.className = 've-engine';
    if (engineWords) {
      engineChip.dataset.engine = engineId;
      engineChip.textContent = engineWords.label;
      const chapter = lessonFor(engineId, voiceEntry);
      describe(engineChip, `${engineWords.words}${chapter ? ' Press for a short lesson on it.' : ''}`);
      engineChip.addEventListener('click', () => {
        if (!openLesson(track, chapter)) engineChip.blur();
      });
    } else {
      engineChip.hidden = true;
    }
    // UI review fix 8 (2026-10-03): the button that rescues a ruined
    // sound sits in the head beside the engine chip, where it is seen
    // before any dial is touched — it used to be the last thing in the
    // panel, below everything it would undo.
    function resetLabel() {
      // fc-41: a User voice goes back to its last save, and says so.
      if (!kitKind) return isMySavedVoice(track, voiceId) ? '↺ Back to last save' : '↺ Back to factory';
      const found = kitTabList().find(([k]) => k === kitKind);
      return `Clear ${found ? found[1] : kitKind} overrides`;
    }

    const resetButton = document.createElement('button');
    resetButton.type = 'button';
    resetButton.className = 'secondary-button ve-reset';
    resetButton.addEventListener('click', () => {
      if (kitKind) {
        // On an instrument tab, reset means "drop THIS instrument's
        // overrides" — the common patch the whole kit shares is not the
        // thing the user is looking at.
        const per = isPlainObject(patch.perKind) ? patch.perKind : null;
        if (per) {
          delete per[kitKind];
          if (!Object.keys(per).length) delete patch.perKind;
        }
        storePatch();
        buildPatchControls();
        scheduleScopeRender(track, true);
        return;
      }
      // v0.0.206: back to FACTORY — the genre's own patch where it ships
      // one (Synthwave's Poly saw), the saved one for a User voice — and
      // past two changes it asks first, listing them.
      confirmBackToFactory(`${page.TRACK_LABELS[track] || track}: ${voiceLabel(track, voiceId)}`,
        patchChanges(track, voiceId).map(describeChange),
        () => resetVoiceToFactory(track, voiceId),
        isMySavedVoice(track, voiceId) ? { verb: 'Back to last save' } : undefined);
    });
    // UI review fix 17: "Rules show" where it acts. Same setting as the
    // Advanced tab's select (setRuleLevel keeps every copy in step).
    const levelWrap = document.createElement('label');
    levelWrap.className = 've-rule-level-row';
    levelWrap.append(document.createTextNode('Rules show '));
    const levelSelect = document.createElement('select');
    levelSelect.className = 've-rule-level';
    levelSelect.id = `ve-rule-level-${track}`;
    for (const [value, label] of [['simple', 'what plays'], ['advanced', '+ chance'], ['expert', '+ pool']]) {
      const opt = document.createElement('option');
      opt.value = value;
      opt.textContent = label;
      levelSelect.append(opt);
    }
    levelSelect.value = ruleLevel();
    levelSelect.addEventListener('change', () => setRuleLevel(levelSelect.value));
    describe(levelSelect, RULE_LEVEL_WORDS);
    levelWrap.append(levelSelect);
    if (!page.ruleApi) levelWrap.hidden = true;
    header.append(headerTitle, engineChip, resetButton, levelWrap, sounding, extrasBox);
    container.append(header);
    if (engineWords && engineWords.words) {
      const words = document.createElement('p');
      words.className = 'hint ve-engine-words';
      words.textContent = engineWords.words;
      container.append(words);
    }
    ed.extras = buildTrackExtras(extrasBox, track, { knobs: ed.knobs, withDice: true });
    ed.sounding = sounding;
    ed.voiceId = voiceId;
    registerExtras(track, ed.extras);
    // Mono/glide belong to the LINE, so they sit in the header beside the
    // state lamp rather than among the patch dials — and only on the
    // melodic tracks: a kit has no pitch to slur between.
    if (page.TUNED_TRACKS.includes(track)) buildMonoGlide(extrasBox, track, ed.knobs);
    // The texture's Drifts | Continuous, beside them for the same reason.
    if (track === 'texture') buildTextureFlow(extrasBox, track);
    buildVoiceChance(container, track, ed.knobs);
    // The melody's motif as a rule, on the same primitive as its voice.
    if (track === 'melody') ed.motifRule = buildMotifRule(container, ed.knobs);
    refreshRuleChapterHighlight();
    // v26: ONE aligned row for this track's feel dials — Dissonance,
    // Drift rate, Swing, Density, Breath — however few of them this
    // track and this engine build actually have. v0.0.275: led by the
    // dials the Randomise row dissolved into (Pan, Timing, Dynamics,
    // Octave wander, Passing notes), each only where it acts.
    const feelRow = document.createElement('div');
    feelRow.className = 'dissonance-row feel-row';
    container.append(feelRow);
    buildSpreadDials(feelRow, track, ed.knobs);
    buildDissonanceControl(feelRow, track, ed.knobs);
    buildDriftRateControl(feelRow, track, ed.knobs);
    // Beside the rate, because the two are one idea: what the spread does,
    // and how fast it does it.
    buildDriftShapeControl(feelRow, track);
    buildFeelRow(feelRow, track, ed.knobs);
    // An editor opened while the dial is Universal must arrive with its
    // per-track copy already hidden, not hide it a frame later.
    applyScopeVisibility();
    buildPadBreathControl(feelRow, track, ed.knobs);
    // v0.0.254: the track's saturation, a dial like the others in its row.
    buildDriveControl(feelRow, track, ed.knobs);
    if (!feelRow.childElementCount) feelRow.remove();

    // v6 step sequencer at the top of the pulsed tracks' panels. Arp
    // always shows it (on/off degrades to the legacy boolean mask);
    // melody/bass/percussion need engine support or the grid is dead.
    // v0.0.262: the texture's grid is OPT-IN — shown once it has one;
    // until then a single button gives it one (stored in Auto, so adding
    // it changes nothing you hear until a step is set and Manual chosen).
    const optGrid = OPT_GRID_TRACKS.includes(track) && engineCaps.textureGrid;
    const showSeq =
      track === 'arp' ||
      ((page.SEQ_SINGLE_TRACKS.includes(track) || isPercussiveTrack(track)) &&
        engineCaps.sequencer[track]) ||
      (optGrid && hasOptGrid(page.settings.tracks[track]));
    if (optGrid && !showSeq) {
      const addRow = document.createElement('div');
      addRow.className = 'seq-head seq-opt-grid';
      const addGrid = document.createElement('button');
      addGrid.type = 'button';
      addGrid.className = 'secondary-button';
      addGrid.id = `seq-add-grid-${track}`;
      addGrid.textContent = 'Add a step grid';
      describe(addGrid, `${page.TRACK_LABELS[track] || track} drifts over the chords and scale with no grid. Add one to place its notes yourself: the first step you set makes it play exactly the grid. Create \u2192 Write \u2192 Melody onto ${page.TRACK_LABELS[track] || track} writes one for you.`);
      addGrid.addEventListener('click', () => {
        const t = page.settings.tracks[track];
        const blankStep = () => ({ on: false, prob: 1, vmin: 0.6, vmax: 0.8 });
        // At the track's own rung: a twenty-slot lane on a demisemiquaver
        // track drew a grid with no cells past slot 20.
        t.sequencers = [{ mode: 'auto', weights: [1], steps: Array.from({ length: laneSlotsForBeats(t.stepBeats) }, blankStep) }];
        t.sequencer = t.sequencers[0];
        engine.setParams({ tracks: { [track]: { sequencers: structuredClone(t.sequencers) } } });
        persistSettings();
        renderVoiceEditor(track);
      });
      addRow.append(addGrid);
      container.append(addRow);
    }
    // Editing the lane list re-keys perKind, so the kit tabs below have to
    // follow it. Assigned once they exist; a no-op until then.
    let syncKitTabs = () => {};
    if (showSeq) ed.seq = buildSequencer(container, track, { onLanes: () => syncKitTabs() });

    // Arpeggiator controls live here now, above the voice sections.
    if (track === 'arp') buildArpSection(container);

    if (page.scopeApi) {
      const head = document.createElement('div');
      head.className = 'scope-head';
      const scopeCanvas = document.createElement('canvas');
      scopeCanvas.className = 'patch-scope';
      scopeCanvas.setAttribute('aria-label', `${track} voice waveform preview`);
      const indicator = document.createElement('span');
      indicator.className = 'scope-mode';
      indicator.textContent = 'OFFLINE';
      head.append(scopeCanvas, indicator);
      container.append(head);
      ed.scope = {
        canvas: scopeCanvas,
        indicator,
        live: null,
        analyser: null, // the analyser node s.live is currently attached to
        debounce: null,
        // The scope traces whatever the dials are editing — the common
        // patch, or the instrument view on a kit tab.
        getPatch: () => editView,
      };
      updateScopeMode(track); // draws the static trace or attaches live
    }

    // Kit tabs (percussion only), directly above the dials they retarget.
    let kitTabs = null;
    if (kitCapable) {
      kitTabs = document.createElement('div');
      kitTabs.className = 'segmented kit-tabs';
      kitTabs.setAttribute('role', 'radiogroup');
      kitTabs.setAttribute('aria-label', 'Kit editor target');
      const renderKitTabs = () => {
        kitTabs.innerHTML = '';
        for (const [value, labelText] of [['common', 'Common'], ...kitTabList()]) {
          const input = document.createElement('input');
          input.type = 'radio';
          input.name = `kit-kind-${track}`;
          input.id = `kit-kind-${track}-${value}`;
          input.value = value;
          input.checked = (kitKind || 'common') === value;
          const label = document.createElement('label');
          label.htmlFor = input.id;
          label.textContent = labelText;
          input.addEventListener('change', () => {
            if (!input.checked) return;
            kitKind = value === 'common' ? null : value;
            opts.kind = kitKind;
            buildPatchControls();
            scheduleScopeRender(track, true);
          });
          kitTabs.append(input, label);
        }
      };
      renderKitTabs();
      syncKitTabs = () => {
        // A lane the tabs were pointing at may have gone (or been
        // renamed): fall back to Common rather than editing an override
        // nothing plays any more.
        if (kitKind && !kitTabList().some(([k]) => k === kitKind)) {
          kitKind = null;
          opts.kind = null;
          renderKitTabs();
          buildPatchControls();
          scheduleScopeRender(track, true);
          return;
        }
        renderKitTabs();
      };
      container.append(kitTabs);
      describe(
        kitTabs,
        'Common holds the whole kit’s sound. Pick an instrument to give it its own values for any dial — the rest keep following Common.'
      );
    }

    // The dial set is rebuilt in place whenever the kit tab changes; the
    // knobs it owns are tracked separately so a rebuild destroys exactly
    // those and leaves the header/vary/sequencer knobs alone.
    const patchBox = document.createElement('div');
    patchBox.className = 'patch-controls';
    container.append(patchBox);
    let patchKnobs = [];
    // v0.0.173: the patch in words, under the dials, from the SAME object
    // the dials edit — so the words and the readouts cannot disagree. It
    // is rewritten on every store (a dial moved, a kit tab's override,
    // follow), and speaks of the Common patch on a kit whatever tab is
    // open, because the sound a listener hears is the whole kit's.
    // UI review fix 9 (2026-10-03): the words, the save row and the
    // finder sit behind ONE "more" under the dials, in the rule
    // primitive's own "more" style — the dials are the editor's basic
    // layer; these are the next one down. Open by default only at the
    // Rules show "+ pool" (expert) level; whatever the person last chose
    // for this track survives a re-render (a finder word
    // rebuilds the editor, and must not fold its own answer away).
    const moreToggle = document.createElement('button');
    moreToggle.type = 'button';
    moreToggle.className = 'rule-more ve-more';
    moreToggle.id = `ve-more-${track}`;
    const moreBox = document.createElement('div');
    moreBox.className = 've-more-box';
    moreBox.id = `ve-more-box-${track}`;
    // UI review fix 18: the fold is rule-control.js's bindMore — the same
    // one the Advanced tab's Sound / Music / Presets sections use.
    const moreLabel = (open) => `${page.TRACK_LABELS[track] || track}: ${open ? 'fold away' : 'show'} the sound in words, what moves each spread, Save voice, Hide this voice, the sound finder and Match a sample`;
    const moreStartsOpen = veMoreOpen.has(track) ? veMoreOpen.get(track) : ruleLevel() === 'expert';
    let applyMore;
    if (page.ruleApi && typeof page.ruleApi.bindMore === 'function') {
      applyMore = page.ruleApi.bindMore(moreToggle, moreBox, {
        label: moreLabel,
        open: moreStartsOpen,
        onToggle: (open) => veMoreOpen.set(track, open),
      }).set;
    } else {
      // No rule module: nothing to fold with, so nothing is folded away.
      moreToggle.hidden = true;
      applyMore = () => { moreBox.hidden = false; };
      applyMore();
    }
    ed.applyMore = applyMore;
    const moreRow = document.createElement('div');
    moreRow.className = 've-more-row';
    const moreInfo = document.createElement('span');
    moreInfo.className = 've-more-info';
    moreInfo.id = `ve-more-info-${track}`;
    infoButton(
      moreInfo,
      'the voice editor\u2019s more',
      'The next layer down, for when the dials are not enough. It holds the sound described in words; What moves each spread (hand a spread dial\u2019s movement to an LFO, a macro or another dial); Save voice (keeps this voice, with every dial as it is, under a name you choose, on this device) and Forget this voice; Hide this voice (takes it out of the voice picker); \u201cA sound in mind?\u201d, which sets the voice and dials that say the words you press, at once (Undo takes it back); and Match a sample, which measures one recording you give it, in your browser and uploading nothing, and sets this track\u2019s dials to the closest stock voice. It starts open only when Rules show is at + pool.'
    );
    moreRow.append(moreToggle, moreInfo);
    container.append(moreRow, moreBox);
    const wordsLine = document.createElement('p');
    wordsLine.className = 'hint ve-words';
    moreBox.append(wordsLine);
    const patchList = buildPatchList(moreBox, track);
    if (patchList) ed.knobs.push(patchList);
    // v0.0.182 (unit 8): keep this sound as a voice of your own. A name
    // box and Save under the words line; Forget when the track is playing
    // one of the person's own voices on this base.
    const saveRow = document.createElement('div');
    saveRow.className = 've-save-row';
    const voiceName = document.createElement('input');
    voiceName.type = 'text';
    voiceName.className = 've-voice-name';
    voiceName.maxLength = 40;
    voiceName.placeholder = 'Name this sound';
    voiceName.setAttribute('aria-label', 'A name for your voice');
    const saveVoice = document.createElement('button');
    saveVoice.type = 'button';
    saveVoice.className = 'secondary-button ve-save-voice';
    saveVoice.textContent = 'Save voice';
    describe(saveVoice, 'Keeps this voice with every dial as it is now, in this track\'s picker under User. It stays on this device.');
    const forgetVoice = document.createElement('button');
    forgetVoice.type = 'button';
    forgetVoice.className = 'secondary-button ve-forget-voice';
    forgetVoice.textContent = 'Forget this voice';
    const currentMine = () => {
      const tag = page.settings.tracks[track] && isPlainObject(page.settings.tracks[track].userVoice) ? page.settings.tracks[track].userVoice : null;
      const mine = tag ? userVoiceById(tag.id) : null;
      return mine && mine.voice === voiceId ? mine : null;
    };
    forgetVoice.hidden = !currentMine();
    // Factory, edited and your own step 3: hide what this track plays —
    // the person's own voice if it is one, else the stock voice — from
    // the pickers. The one place a voice is looked at closely, and the
    // fold that already holds Save and Forget, so no new surface.
    const hideVoice = document.createElement('button');
    hideVoice.type = 'button';
    hideVoice.className = 'secondary-button ve-hide-voice';
    hideVoice.textContent = 'Hide this voice';
    describe(hideVoice, 'Takes this voice out of the voice picker, on every track that plays these voices. It keeps playing wherever it is in use, and links that name it still play it. "Hidden…" at the foot of the picker brings it back.');
    const hideKey = () => {
      const mine = currentMine();
      return mine ? mine.id : stockVoiceKey(voiceSetOf(track), voiceId);
    };
    const syncHideVoice = () => {
      // A retired voice leaves the list by itself once the track moves on.
      hideVoice.hidden = page.hiddenPrefs.voices.includes(hideKey())
        || (!currentMine() && page.engineModule.isRetiredVoice(voiceSetOf(track), voiceId));
    };
    syncHideVoice();
    hideVoice.addEventListener('click', () => {
      const key = hideKey();
      const name = currentMine()?.name || voiceLabel(track, voiceId);
      if (!page.hiddenPrefs.voices.includes(key)) page.hiddenPrefs.voices = [...page.hiddenPrefs.voices, key];
      persistHidden();
      syncMyVoicesEverywhere();
      syncHideVoice();
      sayUnderDials(`Hidden: ${name} keeps playing here, and leaves the list once you pick another voice. "Hidden…" at the foot of the picker brings it back.`);
    });
    saveVoice.addEventListener('click', () => {
      if (saveAsMyVoice(track, voiceId, voiceName.value)) {
        voiceName.value = '';
        forgetVoice.hidden = !currentMine();
        syncHideVoice();
      }
    });
    voiceName.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        saveVoice.click();
      }
    });
    forgetVoice.addEventListener('click', () => {
      const mine = currentMine();
      if (mine) forgetMyVoice(mine.id);
      forgetVoice.hidden = true;
      syncHideVoice();
    });
    saveRow.append(voiceName, saveVoice, forgetVoice, hideVoice);
    moreBox.append(saveRow);

    // v0.0.185 (unit 16): "What sound do you have in mind?" — press words
    // and the voice that says them is set at once, as Match a sample's is
    // (open question 15); Undo takes it back.
    // A kit gets the row too, and the honest answer that no word fits.
    {
      const finder = document.createElement('div');
      finder.className = 've-finder';
      const finderLabel = document.createElement('span');
      finderLabel.className = 'panel-label';
      finderLabel.textContent = 'A sound in mind?';
      const chips = document.createElement('div');
      chips.className = 've-finder-words';
      // The words pressed outlive the editor, which every press rebuilds.
      // They hold only while the track still sounds as they left it: an
      // undo, a dial or another voice, and the next press starts afresh.
      const kept = finderRuns.get(track);
      const run = kept && kept.left === finderMark(track) ? kept : { picked: new Set(), from: null, voice: null, left: null };
      const picked = run.picked;
      const answer = document.createElement('p');
      answer.className = 'hint ve-finder-answer';
      let found = null;
      const exposes = (voice, field) => {
        const entry = page.voicesTable && page.voicesTable[voiceSetOf(track)] && page.voicesTable[voiceSetOf(track)][voice];
        if (!entry) return false;
        const [section, key] = field.split('.');
        const spec = entry.controls ? entry.controls[section] : undefined;
        if (spec === false) return false;
        if (Array.isArray(spec) && !spec.includes(key)) return false;
        // v0.0.251: a dial the patch's filter type has taken off the
        // surface (Cutoff, Env amount under Vowel) is not a move to offer.
        if (section === 'filter') {
          const live = resolveTrackPatch(track, voice);
          if (live && live.filter && !filterDialLive(live.filter.type, key)) return false;
        }
        if (['fm', 'additive', 'modal', 'pluck', 'strike', 'squelch', 'pulse'].includes(section) || INSTRUMENT_WORDS[section]) return !!(entry.defaults && entry.defaults[section] && key in entry.defaults[section]);
        if (section === 'source' && !['osc1', 'osc2', 'shape1', 'shape2', 'mix', 'detune', 'octave'].includes(key)) {
          return !!(entry.defaults && entry.defaults.source && key in entry.defaults.source);
        }
        return true;
      };
      const readWords = () => {
        found = picked.size ? finderApi.findSound([...picked], voiceSetOf(track), {
          exposes, offered: (id) => !page.engineModule.isRetiredVoice(voiceSetOf(track), id),
        }) : null;
        for (const el of chips.querySelectorAll('.ve-finder-word')) {
          el.setAttribute('aria-pressed', String(picked.has(el.dataset.word)));
        }
        if (!found) {
          answer.textContent = run.voice
            ? `No word pressed. ${voiceLabel(track, run.voice)} stays as the words left it; Undo takes it back.`
            : 'Press a word or two, and the voice and dials that say it are set at once.';
        } else if (!found.voice) {
          answer.textContent = found.why;
        } else {
          const engineName = voiceEngineType(track, found.voice);
          const moves = found.moves.map((m) => `${m.direction === 'up' ? '↑' : '↓'} ${m.note}`).join(', ');
          answer.textContent = `Set: ${voiceLabel(track, found.voice)}${engineName ? ` (${engineName})` : ''}: ${moves}. ${found.why}`;
        }
      };
      for (const [a, b] of finderApi.wordPairs()) {
        for (const word of [a, b]) {
          const chip = document.createElement('button');
          chip.type = 'button';
          chip.className = 'rules-mini-button ve-finder-word';
          chip.dataset.word = word;
          chip.textContent = word;
          chip.setAttribute('aria-pressed', 'false');
          chip.addEventListener('click', () => {
            if (run.left !== null && run.left !== finderMark(track)) {
              picked.clear();
              run.from = run.voice = run.left = null;
            }
            const opposite = word === a ? b : a;
            if (picked.has(word)) picked.delete(word);
            else {
              picked.add(word);
              picked.delete(opposite);
            }
            readWords();
            if (found && found.voice) setFound();
          });
          chips.append(chip);
        }
      }
      describe(chips, 'Pressing a word puts the voice that says it on this track and moves the dials it names a third of the way, so you hear the words become a sound. Undo takes it back.');
      const setFound = async () => {
        if (!page.engineModule) return;
        const want = found;
        const registry = page.engineModule.PARAM_REGISTRY || {};
        // Every press works from the sound the first one found, never from
        // the last press's answer, so words do not pile their moves up.
        if (!run.from) run.from = structuredClone(page.settings.patches[track] || {});
        if (!page.settings.patches[track]) page.settings.patches[track] = {};
        for (const voice of new Set([run.voice, want.voice])) {
          if (!voice) continue;
          if (run.from[voice]) page.settings.patches[track][voice] = structuredClone(run.from[voice]);
          else delete page.settings.patches[track][voice];
          if (voice !== want.voice) sendPatch(track, voice, resolveTrackPatch(track, voice));
        }
        // The voice first: a pick puts an edited voice back to its stock
        // sound, so the moves have to land after it.
        if (!(await pickStockVoice(track, want.voice))) {
          if (found !== want) return; // a later word is being set
          picked.clear();
          run.from = run.voice = run.left = null;
          readWords();
          return;
        }
        // Then the moves, on the resolved patch, a third of the way each.
        const live = resolveTrackPatch(track, want.voice);
        for (const move of want.moves) {
          const row = registry[`patch.${move.field}`];
          if (!row || row.kind !== 'number') continue;
          const [section, key] = move.field.split('.');
          if (!isPlainObject(live[section])) live[section] = {};
          live[section][key] = finderApi.moveValue(live[section][key], move.direction, row.domain);
        }
        if (!page.settings.patches[track]) page.settings.patches[track] = {};
        page.settings.patches[track][want.voice] = live;
        sendPatch(track, want.voice, live);
        run.voice = want.voice;
        run.left = finderMark(track);
        finderRuns.set(track, run);
        persistSettings();
        refreshVoiceSelect(track);
        renderVoiceEditor(track);
        sayUnderDials(`${voiceLabel(track, want.voice)}, moved towards ${want.words.join(' and ')}. ⌘Z takes it back.`);
      };
      finder.append(finderLabel, chips, answer);
      moreBox.append(finder);
      refreshRuleChapterHighlight();
      readWords();
    }

    // v0.0.229: "Match a sample" — the sound finder's other half. Words
    // describe a sound you have in mind; a sample IS one. The file is
    // decoded and measured here in the browser and then dropped: nothing
    // is uploaded, nothing is kept, and nothing of the recording plays —
    // what you get is a stock voice of this track with its dials set, the
    // app's no-samples rule intact (docs/synthesis-programme.md § 2).
    // v0.0.234: on the kit it matches ONE sound — the open tab's (Low,
    // Mid, High, or a lane of your own) — and sets that sound's own dials
    // on this kit, exactly as turning them on its tab would; the other
    // sounds are untouched. On Common it says which tab to open. A user
    // percussive track has no tabs, so it has no row.
    const kitMatch = voiceSetOf(track) === 'percussion';
    if (!kitMatch || kitCapable) {
      const matcher = document.createElement('div');
      matcher.className = 've-sample-match';
      const matchLabel = document.createElement('span');
      matchLabel.className = 'panel-label';
      matchLabel.textContent = 'Match a sample';
      const fileInput = document.createElement('input');
      fileInput.type = 'file';
      fileInput.accept = 'audio/*,.wav,.mp3,.ogg,.flac,.m4a,.aif,.aiff';
      fileInput.className = 'visually-hidden';
      fileInput.id = `ve-sample-file-${track}`;
      fileInput.tabIndex = -1;
      const choose = document.createElement('button');
      choose.type = 'button';
      choose.className = 'secondary-button ve-sample-choose';
      choose.textContent = 'Choose a sound file…';
      const record = document.createElement('button');
      record.type = 'button';
      record.className = 'secondary-button ve-sample-record';
      record.textContent = 'Record a note';
      record.setAttribute('aria-pressed', 'false');
      const stop = document.createElement('button');
      stop.type = 'button';
      stop.className = 'secondary-button ve-sample-stop';
      stop.textContent = 'Stop';
      stop.hidden = true;
      const matchAnswer = document.createElement('p');
      matchAnswer.className = 'hint ve-finder-answer ve-sample-answer';
      matchAnswer.setAttribute('aria-live', 'polite');
      matchAnswer.textContent = kitMatch
        ? 'Open a sound\'s tab above (Low, Mid, High…), then give it one hit of a drum: that sound\'s own dials move to match it. The recording itself is never played.'
        : 'One note works best: a few seconds, starting at its start. The closest synth on this track takes its place — the recording itself is never played.';
      const nameOf = patchFieldName;
      const fieldExposed = (voice, field) => {
        const entry = page.voicesTable && page.voicesTable[voiceSetOf(track)] && page.voicesTable[voiceSetOf(track)][voice];
        if (!entry) return false;
        const [section, key] = field.split('.');
        const spec = entry.controls ? entry.controls[section] : undefined;
        if (spec === false) return false;
        if (Array.isArray(spec) && !spec.includes(key)) return false;
        return !!(entry.defaults && entry.defaults[section] && key in entry.defaults[section]);
      };
      // A kit sound is played the way the engine plays a lane: its own
      // envelope changes ride in kindAdsr over the kit-wide adsr (the
      // v0.0.159 provenance rule), and the note names the drum.
      let kitJob = null;
      const asPlayed = (patch, note) => {
        if (!kitJob) return [patch, note];
        const { adsr = {}, ...rest } = patch;
        const kindAdsr = {};
        for (const [k, v] of Object.entries(adsr)) if (v !== kitJob.baseline.adsr?.[k]) kindAdsr[k] = v;
        return [{ ...rest, adsr: kitJob.commonAdsr, kindAdsr }, { ...note, kind: kitJob.kind }];
      };
      const renderOffline = async (voiceId, patch, note, seconds) => {
        const SR = 24000;
        const ctx = new OfflineAudioContext(1, Math.round(SR * (seconds || sampleMatchApi.MAX_SECONDS)), SR);
        const [playPatch, playNote] = asPlayed(patch, note);
        sampleMatchApi.withSeededRandom(() => page.voicesTable[voiceSetOf(track)][voiceId].play(ctx, ctx.destination, playNote, playPatch));
        const buffer = await ctx.startRendering();
        return { samples: buffer.getChannelData(0), sampleRate: SR };
      };
      stop.addEventListener('click', () => {
        const run = sampleMatchRuns.get(track);
        if (run) run.cancelled = true;
      });
      const matchUi = { answer: matchAnswer, choose, record, stop };
      const showRunning = (ui, on) => {
        // The progress line counts up while it runs: busy keeps the live
        // region quiet until the run says its one real answer.
        ui.answer.setAttribute('aria-busy', String(on));
        const held = document.activeElement;
        ui.stop.hidden = !on;
        ui.choose.disabled = on;
        ui.record.disabled = on;
        // A disabled button cannot keep focus; Stop is what the run offers.
        if (on && (held === ui.choose || held === ui.record)) ui.stop.focus();
        else if (!on && held === ui.stop) ui.choose.focus();
      };
      // The match ends by rebuilding this editor. If the user's focus was
      // in it (Stop, usually, or Choose), it belongs on Choose in the new
      // one; the generic restore cannot know Stop is gone.
      let focusWasHere = false;
      const settleMatchFocus = () => {
        const c = document.getElementById(`voice-editor-${track}`);
        const a = document.activeElement;
        if (focusWasHere && c && !c.hidden && (!a || a === document.body)) {
          c.querySelector('.ve-sample-choose')?.focus({ preventScroll: true });
        }
      };
      choose.addEventListener('click', () => fileInput.click());
      // One path for a chosen file and a recorded note: `source` names it
      // and hands over its encoded bytes; the decoder does the rest.
      const matchFrom = async (source) => {
        if (!source || sampleMatchRuns.has(track)) return;
        if (kitMatch && !kitKind) {
          matchAnswer.textContent = 'Pick a sound\'s tab first — Low, Mid, High or one of yours — so the match knows which drum this is.';
          return;
        }
        // The sound this match is FOR. The search runs for seconds, and
        // the tabs stay live: read at the end, kitKind is whatever tab is
        // open then, and the Low match landed on High (or on Common).
        const matchKind = kitKind;
        if (typeof OfflineAudioContext !== 'function') {
          matchAnswer.textContent = 'This browser cannot render sound offline, which the match needs. A current Chrome, Firefox or Safari can.';
          return;
        }
        await getVoicesTable();
        const registry = page.engineModule && page.engineModule.PARAM_REGISTRY;
        const set = page.voicesTable && page.voicesTable[voiceSetOf(track)];
        if (!set || !registry) {
          matchAnswer.textContent = 'The voices have not loaded yet — try again in a moment.';
          return;
        }
        if (sampleMatchRuns.has(track)) return; // one started while the voices loaded
        const job = { cancelled: false, ui: matchUi, text: '' };
        sampleMatchRuns.set(track, job);
        showRunning(job.ui, true);
        // Every line the run says goes to the editor on screen now.
        const say = (text) => { job.text = text; job.ui.answer.textContent = text; };
        // The voice the match was started on (2026-11-06 hunt): a kit match
        // that finishes after the person picked another kit must not write
        // the old kit's sound under the new one.
        const startVoice = page.settings.tracks[track] ? page.settings.tracks[track].voice : null;
        try {
          say(`Listening to ${source.name}…`);
          // Only the READ is blamed on the file (2026-11-06 hunt): every
          // later throw used to be reported as an unreadable file too.
          let decoded;
          try {
            const bytes = await source.bytes();
            const decoder = new OfflineAudioContext(1, 1, 44100);
            decoded = await decoder.decodeAudioData(bytes);
          } catch {
            say(source.kind === 'file'
              ? 'That file could not be read as audio. WAV, MP3, OGG, FLAC and M4A all work in most browsers.'
              : 'This browser recorded the note in a form it cannot read back. Choose a sound file instead.');
            return;
          }
          const channels = [];
          for (let c = 0; c < decoded.numberOfChannels; c++) channels.push(decoded.getChannelData(c));
          const target = sampleMatchApi.analyseSample(sampleMatchApi.mixDown(channels), decoded.sampleRate);
          if (!target) {
            say(`That ${source.kind} is silent or too short to measure — nothing to match.`);
            return;
          }
          const hidden = new Set(page.hiddenPrefs.voices || []);
          const lane = kitMatch ? laneListFor(track, page.settings.tracks[track]).find((l) => l.key === kitKind) : null;
          const tabLabel = lane ? lane.label || kitKind : '';
          if (kitMatch) {
            const baseline = kindBaseline(kitKind);
            delete baseline.perKind;
            kitJob = { kind: lane && lane.kind ? lane.kind : 'mid', baseline, commonAdsr: structuredClone(commonPatch().adsr || {}) };
          } else {
            kitJob = null;
          }
          const candidates = kitMatch
            ? [{
              id: voiceId,
              label: `${voiceLabel(track, voiceId)} · ${tabLabel}`,
              defaults: structuredClone(kitJob.baseline),
              fields: sampleMatchApi.searchFieldsFor(kitJob.baseline, registry, (field) => fieldExposed(voiceId, field) && drawnFor(field, track, lane), { allow: ['source.pitch'] }),
            }]
            : Object.entries(set)
            .filter(([id]) => id === voiceId || !(hidden.has(stockVoiceKey(voiceSetOf(track), id))
              || page.engineModule.isRetiredVoice(voiceSetOf(track), id)))
            .map(([id, entry]) => ({
              id,
              label: voiceLabel(track, id),
              defaults: structuredClone(entry.defaults),
              fields: sampleMatchApi.searchFieldsFor(entry.defaults, registry, (field) => fieldExposed(id, field)),
            }));
          const heard = target.pitched && target.note ? `${target.note.name} (${Math.round(target.freq)} Hz)` : 'an unpitched sound';
          const result = await sampleMatchApi.matchSample(target, {
            candidates,
            render: renderOffline,
            budget: kitMatch ? 300 : 600,
            octaves: !kitMatch,
            fallbackFreq: SCOPE_FREQ[voiceSetOf(track)] || 220,
            cancelled: () => job.cancelled,
            onProgress: (done, total) => {
              say(`Heard ${heard}. Trying the voices… ${Math.min(100, Math.round((100 * done) / total))}%`);
            },
          });
          if (!result.best) {
            say(sampleMatchApi.describeMatch(target, result, nameOf));
            return;
          }
          const best = result.best;
          {
            const c = document.getElementById(`voice-editor-${track}`);
            const a = document.activeElement;
            focusWasHere = !!c && (!a || a === document.body || c.contains(a));
          }
          if (kitMatch && page.settings.tracks[track] && page.settings.tracks[track].voice !== startVoice) {
            say(`The kit changed while matching (${voiceLabel(track, startVoice)} → ${voiceLabel(track, page.settings.tracks[track].voice)}), so nothing was set. Match again on this kit.`);
            return;
          }
          if (kitMatch) {
            // The sound's own dials, exactly as turning them on its tab:
            // set them on the tab's view and commit, which keeps only
            // what differs from the sound as published.
            //
            // On the patch as it is NOW, for the sound it was started on:
            // the editor may have been rebuilt meanwhile (its `patch` is
            // then a stale copy, and committing it would undo whatever
            // was changed since), or another tab opened.
            if (openEditors.get(track) !== ed) {
              const now = resolveTrackPatch(track, voiceId);
              for (const key of Object.keys(patch)) delete patch[key];
              Object.assign(patch, now);
            }
            kitKind = matchKind;
            opts.kind = matchKind;
            editView = deepMerge(structuredClone(kindBaseline(kitKind)), kindOverride(kitKind));
            for (const f of candidates[0].fields) {
              const [section, key] = f.field.split('.');
              if (!isPlainObject(editView[section])) editView[section] = {};
              editView[section][key] = best.patch[section][key];
            }
            commit();
            const line = `${sampleMatchApi.describeMatch(target, result, nameOf)}${job.cancelled ? ' (stopped early — the best so far)' : ''} Only ${tabLabel} changed. ⌘Z takes it back.`;
            lastSampleMatch.set(track, line);
            sampleMatchRuns.delete(track);
            await renderVoiceEditor(track, { kind: kitKind });
            settleMatchFocus();
            sayUnderDials(line);
            return;
          }
          // Apply exactly as the picker and the finder do: the voice
          // first, then the dials on its resolved patch.
          if (!(await pickStockVoice(track, best.id))) {
            say(`${sampleMatchApi.describeMatch(target, result, nameOf)} You kept the voice you had, so nothing was set.`);
            return;
          }
          const live = resolveTrackPatch(track, best.id);
          for (const f of candidates.find((c) => c.id === best.id).fields) {
            const [section, key] = f.field.split('.');
            const value = best.patch[section][key];
            if (section === 'source' && (key === 'shape1' || key === 'shape2')) writeShape(live.source, key === 'shape1' ? 1 : 2, value);
            else {
              if (!isPlainObject(live[section])) live[section] = {};
              live[section][key] = value;
            }
          }
          if (!page.settings.patches[track]) page.settings.patches[track] = {};
          page.settings.patches[track][best.id] = live;
          sendPatch(track, best.id, live);
          persistSettings();
          refreshVoiceSelect(track);
          const line = `${sampleMatchApi.describeMatch(target, result, nameOf)}${job.cancelled ? ' (stopped early — the best so far)' : ''} ⌘Z takes it back.`;
          lastSampleMatch.set(track, line);
          sampleMatchRuns.delete(track);
          await renderVoiceEditor(track);
          settleMatchFocus();
          sayUnderDials(line);
        } catch (error) {
          say(`The match stopped part-way: ${error && error.message ? error.message : 'an unexpected error'}. Nothing after that point was set.`);
        } finally {
          if (sampleMatchRuns.get(track) === job) sampleMatchRuns.delete(track);
          showRunning(job.ui, false);
        }
      };
      fileInput.addEventListener('change', () => {
        const file = fileInput.files && fileInput.files[0];
        fileInput.value = '';
        if (file) matchFrom({ name: file.name, kind: 'file', bytes: () => file.arrayBuffer() });
      });

      // Record a note: the microphone for up to four seconds (press again
      // to stop sooner), then the same match. The browser asks first, as
      // it always does; the stream is closed the moment the take ends,
      // and the take is matched and dropped like a file.
      let asking = false;
      const stopTake = () => { const take = micTakes.get(track); if (take && take.recorder.state === 'recording') take.recorder.stop(); };
      record.addEventListener('click', async () => {
        if (micTakes.has(track)) { stopTake(); return; }
        // A second press while the browser is still asking for the
        // microphone opened a second stream; the first recorder's take
        // was then overwritten, so neither Stop nor the four-second cap
        // could reach it and the microphone stayed open.
        if (sampleMatchRuns.has(track) || asking) return;
        if (!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia) || typeof MediaRecorder !== 'function') {
          matchAnswer.textContent = 'This browser cannot record from a microphone here. Choose a sound file instead.';
          return;
        }
        let stream;
        asking = true;
        try {
          stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
        } catch {
          matchAnswer.textContent = 'No microphone — the browser was refused it, or there is none. Choose a sound file instead.';
          return;
        } finally {
          asking = false;
        }
        const chunks = [];
        const closeMic = () => { for (const t of stream.getTracks()) t.stop(); };
        let recorder;
        try {
          recorder = new MediaRecorder(stream);
        } catch {
          closeMic();
          matchAnswer.textContent = 'This browser cannot record from the microphone here. Choose a sound file instead.';
          return;
        }
        const take = {
          recorder,
          timer: 0,
          dropped: false,
          // The editor closed or rebuilt under the take: stop, close the
          // microphone, and match nothing.
          drop() {
            take.dropped = true;
            clearTimeout(take.timer);
            try { if (recorder.state === 'recording') recorder.stop(); } catch {}
            closeMic();
            if (micTakes.get(track) === take) micTakes.delete(track);
          },
        };
        micTakes.set(track, take);
        recorder.addEventListener('dataavailable', (event) => { if (event.data && event.data.size) chunks.push(event.data); });
        recorder.addEventListener('stop', () => {
          clearTimeout(take.timer);
          closeMic();
          if (micTakes.get(track) === take) micTakes.delete(track);
          if (take.dropped) return;
          record.textContent = 'Record a note';
          record.setAttribute('aria-pressed', 'false');
          const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
          matchFrom({ name: 'your note', kind: 'recording', bytes: () => blob.arrayBuffer() });
        });
        try {
          recorder.start();
        } catch {
          take.drop();
          matchAnswer.textContent = 'The microphone would not start recording. Choose a sound file instead.';
          return;
        }
        take.timer = setTimeout(stopTake, 4000);
        record.textContent = 'Stop recording';
        record.setAttribute('aria-pressed', 'true');
        matchAnswer.textContent = 'Recording — play or sing one note now. It stops by itself after four seconds.';
      });
      if (lastSampleMatch.has(track)) matchAnswer.textContent = lastSampleMatch.get(track);
      // A match still running on this track (this editor was rebuilt
      // under it): take it over — its progress, its Stop.
      const runningHere = sampleMatchRuns.get(track);
      if (runningHere) {
        runningHere.ui = matchUi;
        showRunning(matchUi, true);
        if (runningHere.text) matchAnswer.textContent = runningHere.text;
      }
      const matchButtons = document.createElement('div');
      matchButtons.className = 've-finder-words';
      matchButtons.append(choose, record, stop);
      // After the append: describe() needs a parent for the accessible
      // description, so before it the buttons had a tooltip and no description.
      describe(choose, 'Pick a recording of ONE note — a pluck, a pad, a whistle, a bell. The app measures its pitch, how it starts and fades, and its tone, then tries every voice on this track at that pitch and turns their dials until one measures closest. The file never leaves your browser and is not kept; only the dial settings are.');
      describe(record, 'Records one note from your microphone — up to four seconds, or press again to stop — and matches it exactly as a file is matched. The browser asks before it listens; nothing is kept or sent anywhere.');
      describe(stop, 'Stops the match now and keeps the closest voice it has found so far. \u2318Z takes it back.');
      matcher.append(matchLabel, fileInput, matchButtons, matchAnswer);
      moreBox.append(matcher);
      refreshRuleChapterHighlight();
    }

    function renderWords() {
      try {
        wordsLine.textContent = wordsApi.describePatch({
          engineType: voiceEntry && typeof voiceEntry.engineType === 'string' ? voiceEntry.engineType : '',
          patch,
          controls,
          detuneMode: voiceEntry && voiceEntry.detuneMode ? voiceEntry.detuneMode : null,
        });
      } catch {
        wordsLine.textContent = '';
      }
      wordsLine.hidden = !wordsLine.textContent;
    }
    renderWords();

    function buildPatchControls() {
      for (const knob of patchKnobs) {
        try {
          knob.destroy?.();
        } catch {}
      }
      ed.knobs = ed.knobs.filter((knob) => !patchKnobs.includes(knob));
      patchKnobs = [];
      ghostRefreshers = [];
      patchBox.innerHTML = '';

      let ghost = null;
      if (kitKind) {
        // The baseline a sound's tab edits against is common + the
        // sound's published envelope (v0.0.159) — the ghost then shows
        // that truth, not the kit-wide number, under an overridden dial.
        const common = kindBaseline(kitKind);
        editView = deepMerge(structuredClone(common), kindOverride(kitKind));
        const readPath = (source, field) => {
          const [section, key] = field.split('.');
          const box = isPlainObject(source[section]) ? source[section] : null;
          return box ? box[key] : undefined;
        };
        ghost = {
          kind: kitKind,
          refreshers: ghostRefreshers,
          get: (field) => readPath(common, field),
          isOverridden: (field) => readPath(kindOverride(kitKind), field) !== undefined,
          follow: (field) => {
            const [section, key] = field.split('.');
            const per = isPlainObject(patch.perKind) ? patch.perKind : null;
            if (per && isPlainObject(per[kitKind]) && isPlainObject(per[kitKind][section])) {
              delete per[kitKind][section][key];
              if (!Object.keys(per[kitKind][section]).length) delete per[kitKind][section];
              if (!Object.keys(per[kitKind]).length) delete per[kitKind];
              if (!Object.keys(per).length) delete patch.perKind;
            }
            storePatch();
            buildPatchControls();
            scheduleScopeRender(track, true);
          },
        };
      } else {
        editView = patch;
      }

      // On a sound's tab the dial DEFAULTS are the sound's own published
      // envelope, so double-click returns to that sound's truth.
      const tabBase = kitKind ? deepMerge(base, publishedKind(kitKind)) : base;
      const lane = kitKind ? laneListFor(track, page.settings.tracks[track]).find((l) => l.key === kitKind) ?? null : null;
      let knobsBuilt = false;
      // v0.0.188: a deliberate test seam on the same terms as
      // window.__ambi4Engine. The slider editor is the path the page takes
      // when knob.js is missing or throws, and nothing could boot it on
      // purpose — a path nothing can reach is a path that rots. With the
      // flag set, page-boot renders every stock voice through it and pins
      // the result (tests/fixtures/editor-controls-fallback.json).
      const forceSliders = typeof window !== 'undefined' && window.__ambi4SliderEditor === true;
      if (page.knobApi && !forceSliders) {
        try {
          buildKnobEditor(patchBox, editView, commit, patchKnobs, controls, tabBase, ghost, track,
            voiceEntry && voiceEntry.detuneMode ? voiceEntry.detuneMode : null,
            `patch.${voiceId}`, lane);
          knobsBuilt = true;
        } catch {
          for (const knob of patchKnobs) {
            try {
              knob.destroy?.();
            } catch {}
          }
          patchKnobs = [];
          patchBox.innerHTML = '';
        }
      }
      // Slider fallback: no knob.js, so no ghost pointers either — the
      // instrument tabs still edit the override, just without the
      // "common" read-out.
      if (!knobsBuilt) {
        buildSliderEditor(patchBox, editView, commit, controls, track, tabBase,
          voiceEntry && voiceEntry.detuneMode ? voiceEntry.detuneMode : null, lane);
      }
      ed.knobs.push(...patchKnobs);
      if (resetButton) resetButton.textContent = resetLabel();
    }


    buildPatchControls(); // also sets the reset button's label
  }

  // The editor's re-render folds the voice rule back to its level, which
  // would hide the Pool… the focus is going back to: a person who was in
  // the Pool layer comes back to it open.
  const poolLayersOf = (track) => [...document.querySelectorAll(`[id="voice-rule-pool-${track}"]`)]
    .map((button) => button.closest('.rule-layer[data-layer="pool"]'))
    .filter(Boolean);
  function poolLayerOpen(track) {
    return poolLayersOf(track).some((layer) => !layer.hidden);
  }
  function reopenPoolLayer(track) {
    for (const layer of poolLayersOf(track)) {
      const more = layer.closest('.rule')?.querySelector(':scope > .rule-more');
      for (let i = 0; i < 3 && more && layer.hidden; i++) more.click();
    }
  }
  function openBlendEditor(track) {
    const reopening = document.getElementById('voice-blend-editor')?.contains(document.activeElement);
    const keep = reopening ? page.blendFocusBack : null;
    closeBlendEditor({ refocus: false });
    page.blendFocusBack = keep || rememberFocus(`#voice-rule-pool-${track}`, `#track-voice-${track}`, '#genre-select');
    // Measured now: committing the rule re-renders the editor behind.
    const poolWasOpen = poolLayerOpen(track);
    const select = document.getElementById(`track-voice-${track}`);
    if (!select || !page.settings.tracks[track]) return;
    const voices = [...select.options]
      .filter((o) => o.value && !o.value.startsWith('__') && !o.value.startsWith(USER_VOICE_VALUE_PREFIX)
        && !o.value.startsWith(VOICE_DRAFT_VALUE_PREFIX))
      .map((o) => ({ id: o.value, label: o.textContent }));
    // Step 3: a hidden voice is not offered — but one the pool already
    // holds stays in it, or Done would quietly drop it from the rule.
    {
      const held = new Set(deriveVoiceRule(track).pool.map((entry) => entry.id));
      for (const option of stockVoiceOptions(select)) {
        if (held.has(option.value) && !voices.some((v) => v.id === option.value)) voices.push({ id: option.value, label: option.textContent });
      }
    }
    if (voices.length < 2) return;
    const labelOf = (id) => voices.find((v) => v.id === id)?.label || id;
    // v0.0.195: the editor edits the rule's POOL — an ordered, weighted
    // list — and its order law. A legacy blend arrives as a pool of its
    // weights (ensureVoiceRule); a track with neither starts on its pick.
    // A copy until Done: Cancel must leave settings and the engine exactly
    // as they were, blend included.
    const rule = deriveVoiceRule(track);
    const rows = rule.pool.filter((entry) => voices.some((v) => v.id === entry.id)).map((entry) => ({ ...entry }));
    let order = rule.order;
    const panel = document.createElement('div');
    panel.className = 'module-panel blend-editor';
    panel.id = 'voice-blend-editor';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-labelledby', 'voice-blend-title');
    const title = document.createElement('span');
    title.className = 'panel-label popover-title';
    asHeading(title, 2);
    title.id = 'voice-blend-title';
    title.textContent = `Pool — ${page.TRACK_LABELS[track] || track}`;
    panel.append(title);
    const hint = document.createElement('p');
    hint.className = 'hint';
    hint.textContent =
      'The voices a redraw may pick from. By weight draws by these weights, '
      + 'and may keep the one playing; always a change never does; in turn steps down the list. Voice chance in the '
      + 'editor says how often; 0 holds what you picked.';
    panel.append(hint);
    const list = document.createElement('div');
    list.className = 'blend-rows';
    panel.append(list);
    const render = () => {
      list.innerHTML = '';
      rows.forEach((entry, index) => {
        const row = document.createElement('div');
        row.className = 'blend-row';
        row.dataset.voice = entry.id;
        const label = document.createElement('label');
        label.textContent = labelOf(entry.id);
        label.htmlFor = `blend-weight-${track}-${entry.id}`;
        const input = document.createElement('input');
        input.type = 'number';
        input.id = `blend-weight-${track}-${entry.id}`;
        input.min = '1';
        input.max = '10';
        input.step = '1';
        input.inputMode = 'numeric';
        input.value = String(clamp(Math.round(entry.weight), 1, 10));
        input.title = 'Weight';
        input.addEventListener('change', () => {
          entry.weight = clamp(Math.round(Number(input.value) || 1), 1, 10);
          input.value = String(entry.weight);
        });
        const up = document.createElement('button');
        up.type = 'button';
        up.className = 'secondary-button blend-move';
        up.textContent = '▲';
        up.setAttribute('aria-label', `Move ${labelOf(entry.id)} up`);
        up.disabled = index === 0;
        up.addEventListener('click', () => { rows.splice(index - 1, 0, rows.splice(index, 1)[0]); render(); });
        const down = document.createElement('button');
        down.type = 'button';
        down.className = 'secondary-button blend-move';
        down.textContent = '▼';
        down.setAttribute('aria-label', `Move ${labelOf(entry.id)} down`);
        down.disabled = index === rows.length - 1;
        down.addEventListener('click', () => { rows.splice(index + 1, 0, rows.splice(index, 1)[0]); render(); });
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'secondary-button blend-remove';
        remove.textContent = '×';
        remove.setAttribute('aria-label', `Remove ${labelOf(entry.id)} from the pool`);
        remove.addEventListener('click', () => { rows.splice(index, 1); render(); });
        row.append(label, input, up, down, remove);
        list.append(row);
      });
      const spare = voices.filter((v) => !rows.some((entry) => entry.id === v.id));
      const addRow = document.createElement('div');
      addRow.className = 'blend-row blend-add';
      const add = document.createElement('select');
      add.className = 'genre-select';
      add.id = `blend-add-${track}`;
      add.setAttribute('aria-label', 'Add a voice to the pool');
      const first = document.createElement('option');
      first.value = '';
      first.textContent = spare.length ? 'Add a voice…' : 'Every voice is in';
      add.append(first);
      for (const v of spare) {
        const option = document.createElement('option');
        option.value = v.id;
        option.textContent = v.label;
        add.append(option);
      }
      add.disabled = !spare.length;
      add.addEventListener('change', () => {
        if (!add.value) return;
        rows.push({ id: add.value, weight: 1 });
        render();
      });
      addRow.append(add);
      list.append(addRow);
    };
    render();
    const orderRow = document.createElement('div');
    orderRow.className = 'blend-order';
    orderRow.setAttribute('role', 'radiogroup');
    orderRow.setAttribute('aria-label', 'Draw order');
    for (const [value, text] of [['weight', 'By weight'], ['other', 'By weight, always a change'], ['turn', 'In turn']]) {
      const lab = document.createElement('label');
      const radio = document.createElement('input');
      radio.type = 'radio';
      radio.name = `blend-order-${track}`;
      radio.value = value;
      radio.checked = order === value;
      radio.addEventListener('change', () => { if (radio.checked) order = value; });
      lab.append(radio, document.createTextNode(` ${text}`));
      orderRow.append(lab);
    }
    panel.append(orderRow);
    const actions = document.createElement('div');
    actions.className = 'blend-actions';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'secondary-button';
    cancel.textContent = 'Cancel';
    cancel.addEventListener('click', closeBlendEditor);
    const clear = document.createElement('button');
    clear.type = 'button';
    clear.className = 'secondary-button';
    clear.textContent = 'No pool';
    clear.addEventListener('click', () => {
      rule.pool = [];
      rule.chance = 0;
      page.settings.tracks[track].voiceRule = rule;
      delete page.settings.tracks[track].voiceWeights;
      commitVoiceRule(track);
      const back = closeBlendEditor({ refocus: false });
      // The editor re-renders asynchronously (it awaits the voices
      // table): focus goes back once the rebuilt Pool… is there.
      Promise.resolve(renderVoiceEditorIfOpen(track)).catch(() => {}).then(() => {
        if (poolWasOpen) reopenPoolLayer(track);
        back?.();
      });
    });
    const done = document.createElement('button');
    done.type = 'button';
    done.className = 'secondary-button';
    done.textContent = 'Done';
    done.addEventListener('click', () => {
      rule.pool = rows.map((entry) => ({ id: entry.id, weight: entry.weight }));
      rule.order = order;
      // A pool built by hand with the knob still on Hold would never draw:
      // a person who lists voices wants them heard, so Hold lifts to the
      // old blend's law (every section) unless Chance was set on purpose.
      if (rule.chance === 0 && rows.length > 1) {
        rule.chance = 1;
        if (rule.when === 'bar') rule.when = 'section';
      }
      page.settings.tracks[track].voiceRule = rule;
      delete page.settings.tracks[track].voiceWeights;
      commitVoiceRule(track);
      const back = closeBlendEditor({ refocus: false });
      // The editor re-renders asynchronously (it awaits the voices
      // table): focus goes back once the rebuilt Pool… is there.
      Promise.resolve(renderVoiceEditorIfOpen(track)).catch(() => {}).then(() => {
        if (poolWasOpen) reopenPoolLayer(track);
        back?.();
      });
    });
    actions.append(cancel, clear, done);
    panel.append(actions);
    panel.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') closeBlendEditor();
    });
    document.body.append(panel);
    panel.querySelector('input, select, button')?.focus();
  }

  /**
   * v0.0.201: called just before a manual edit takes over from auto —
   * copies what auto is playing RIGHT NOW into the manual fields, so the
   * bar that follows the switch sounds identical to the one before it
   * (owner ruling 2026-09-25, "auto writes its choice into Now"). A
   * no-op unless `apply` is true, so a plain field edit already in
   * manual mode cannot clobber the other two fields with a live reading.
   */
  function seedArpManualFromResolved(apply) {
    if (!apply) return;
    const resolved = engineCaps.getResolved ? engine.getResolved().arp : null;
    if (!resolved) return;
    page.settings.arp.pattern = resolved.pattern;
    page.settings.arp.rate = resolved.rate;
    page.settings.arp.octaves = resolved.octaves;
  }

  /** Touching Pattern/Rate/Octaves: seed from auto's Now, apply the one
   *  field the user actually touched, and land in manual. */
  function touchArpManual(patch) {
    const rateWas = page.settings.arp.rate; // the Rate the grid is written in, whatever Auto plays
    seedArpManualFromResolved(page.settings.arp.mode === 'auto');
    Object.assign(page.settings.arp, patch);
    page.settings.arp.mode = 'manual';
    // Its grid is counted in the Rate, so a new Rate moves every step to
    // its own place in the bar, as ×2 and ÷2 do for the other grids.
    const t = page.settings.tracks.arp;
    const moved = page.settings.arp.rate !== rateWas && typeof page.engineModule?.regridArpSequencers === 'function';
    if (moved) {
      t.sequencers = page.engineModule.regridArpSequencers(t.sequencers, rateWas, page.settings.arp.rate, page.settings.timeSignature);
      // The legacy mask, written as a load writes it, so Redo lands on it.
      page.settings.arp.steps = t.sequencers[0].steps.slice(0, 16).map((step) => Boolean(step.on));
    }
    engine.setParams({
      ...(moved ? { tracks: { arp: { sequencers: structuredClone(t.sequencers) } } } : {}),
      arp: {
        mode: 'manual',
        pattern: page.settings.arp.pattern,
        rate: page.settings.arp.rate,
        octaves: page.settings.arp.octaves,
        ...(moved ? { steps: page.settings.arp.steps.slice() } : {}),
      },
    });
    if (moved) {
      // Settings keep what the ENGINE kept, as applyResolution does.
      const live = engine.getParams()?.tracks?.arp;
      if (Array.isArray(live?.sequencers)) t.sequencers = structuredClone(live.sequencers);
      t.sequencer = t.sequencers[0];
    }
    syncArpUI();
    // The grid's length and pulse marks come from the Rate.
    if (moved) try { openEditors.get('arp')?.seq?.refresh(); } catch {}
    persistSettings();
  }

  // ---- v13 tutorial panel (right-docked, stepped, no library) ---------
  /** The chapter an editor's chip opens, by the engine and the sections the voice publishes. */
  function lessonFor(engineId, voiceEntry) {
    const defaults = voiceEntry && isPlainObject(voiceEntry.defaults) ? voiceEntry.defaults : {};
    // The plucked string and the whole instruments have no lesson yet; the
    // modal one would be wrong.
    if (isPlainObject(defaults.pluck) || instrumentOf(defaults)) return null;
    const key = engineId === 'hybrid'
      ? (isPlainObject(defaults.additive) ? 'additive' : isPlainObject(defaults.fm) ? 'fm' : 'subtractive')
      : engineId;
    return page.partReady.tour.LESSON_CHAPTERS.find((chapter) => chapter.engine === key) || null;
  }

  /**
   * An editor builds asynchronously (it awaits the voices module), so a
   * rule chapter's first highlight can land before its target exists, and a
   * rebuild replaces the element the highlight sat on. The editor calls this
   * once its rules are in, so the ring follows the control.
   */
  function refreshRuleChapterHighlight() {
    let active = null;
    try { active = page.lesson; } catch { return; } // before the tour is wired, `lesson` is not yet declared
    if (!active || !active.chapter.id) return;
    const step = page.lesson.chapter.steps[clamp(page.lesson.step | 0, 0, page.lesson.chapter.steps.length - 1)];
    if (step.reveal) revealRuleLayer(page.lesson.chapter.track, step.reveal);
    highlightTutorialTarget(step.target);
  }

  /**
   * v0.0.184: open a chapter on one editor. The editor must be open (the
   * chip lives in it, so it is); a chapter whose dials this voice lacks
   * is refused with a line under the dials rather than a highlight of
   * nothing.
   */
  function openLesson(track, chapter) {
    if (!chapter) return false;
    const editor = document.getElementById(`voice-editor-${track}`);
    if (!editor || editor.hidden) return false;
    const missing = chapter.steps.filter((step) => !editor.querySelector(step.target));
    if (missing.length) {
      sayUnderDials(`This voice has no ${chapter.label.split(' ')[0]} dials to show the lesson on.`);
      return false;
    }
    releaseInfoDock(false);
    page.lesson = { track, chapter, step: 0 };
    page.settings.ui.tutorialOpen = true;
    tutorialPanel.hidden = false;
    tutorialToggle.setAttribute('aria-expanded', 'true');
    renderTutorial();
    persistSettings();
    return true;
  }

  // -- what moves each spread: one list to a track, and one for the piece ------

  const PATCH_LIST_INFO = [
    'A spread dial drifts between its two ends by itself. Here you can hand that movement to something else: pick it beside the dial\u2019s name, and the spread stays exactly as wide as you set it.',
    '',
    'LFO 1 \u2014 one slow wave the whole piece shares, up and back down.',
    'Macro 1 \u2014 one dial of your own that can move as many spreads as you like.',
    'Any other dial \u2014 the spread follows where that dial stands. Turn Complexity up and, say, Reverb opens with it.',
    '',
    'A change lands on the next bar. Pick Its own drift to disconnect. While a dial is being moved, the track\u2019s Drift rate and spread shape leave it alone; the tiny dial at its lower left still says when it moves.',
    '',
    'Pan and Timing are not listed: their spread is drawn afresh for every note, so there is nothing to move.',
    '',
    'Spread length \u2014 on a track whose spreads Rise, Fall, Swell, Cycle or Step: how many bars one pass takes.',
    'Path \u2014 a drift wanders somewhere new each time you press Play. The same path each Play gives it a number, and that number always wanders the same way: note it down and you can have the same drift again.',
  ].join('\n');

  /** The dials of one track that a row or a source may name right now. */
  function trackPatchDials(live, track) {
    const user = page.USER_TRACK_BY_ID.get(track);
    const spreads = spreadDialsFor(track, user ? user.family : null);
    const own = live.tracks?.[track];
    if (!own) return [];
    return TRACK_PATCH_DIALS.filter(({ field }) => {
      if (field in SPREAD_DIAL_SPECS) return spreads.includes(field);
      if (field === 'swing') return Boolean(engineCaps.trackSwing[track]);
      if (field === 'density') return Boolean(engineCaps.trackDensity[track]);
      if (field === 'glide') return page.TUNED_TRACKS.includes(track) && own.mono === true;
      return own[field] !== undefined;
    });
  }

  /** Addresses of `owner`'s dials that are spread (and so can be moved). */
  function spreadAddresses(live, owner) {
    if (owner === '@global') {
      return Object.keys(GLOBAL_DIAL_NAMES).filter((dial) => live.spans?.[dial]).map((dial) => `@global.${dial}`);
    }
    const track = live.tracks?.[owner];
    if (!track) return [];
    const auto = Array.isArray(track.macroPatch) ? track.macroPatch : [];
    const out = trackPatchDials(live, owner)
      .filter(({ field }) => isPlainObject(track[field]) && !auto.includes(field))
      .map(({ dial }) => `${owner}.${dial}`);
    const voice = openEditors.get(owner)?.voiceId || track.voice;
    const patch = live.patches?.[owner]?.[voice];
    for (const [section, fields] of Object.entries(isPlainObject(patch) ? patch : {})) {
      for (const [field, value] of Object.entries(isPlainObject(fields) ? fields : {})) {
        if (!isPlainObject(value) || !page.engineModule.isRangeable(`patch.${section}.${field}`)) continue;
        out.push(`${owner}.patch.${voice}.${section}.${field}`);
      }
    }
    return out;
  }

  /** Point the one slot of `address` at `source` ('' = its own drift). */
  function setPatchSource(address, source) {
    const edges = (engine.getParams().routing || []).filter((edge) => edge.destination !== address);
    if (source) {
      edges.push({ source, destination: address });
      setHeldSpreads([address], false); // one mover a spread: Never gives way
    }
    engine.setParams({ routing: edges });
    adoptEngineRouting();
    persistSettings();
    reportConnections();
    refreshWalkBays(); // and the lists with them
  }

  /** LFO 1's length and Macro 1's value: shown where something uses them. */
  const MODULATOR_DIALS = {
    'lfo.1': {
      label: 'LFO 1 length', min: 1, max: 64, step: 1,
      read: (live) => live.lfo1.bars,
      format: (v) => (Math.round(v) <= 1 ? 'Still' : `${Math.round(v)} bars`),
      write: (v) => ({ lfo1: { bars: Math.round(v) } }),
      hint: 'How many bars LFO 1 takes to go from the bottom of a spread to the top and back. Spreads move once a bar, so one bar is no movement at all. Everything that follows LFO 1 shares it.',
      refused: 'LFO 1 length holds one value: it is the pace the spreads it moves go at.',
    },
    'macro.1': {
      label: 'Macro 1', min: 0, max: 1, step: 0.01,
      read: (live) => live.macro1,
      format: pctFormat, parse: pctParse,
      write: (v) => ({ macro1: v }),
      hint: 'Where every spread that follows Macro 1 sits: 0% is the bottom of each one, 100% the top.',
      refused: 'Macro 1 holds one value. Spread the dials it moves, not the macro.',
    },
  };

  const SPREAD_LENGTH_HINT = 'How many bars one pass of this track\u2019s spreads takes at the normal Drift rate: bottom to top for a Rise, there and back for a Swell or a Cycle, and how long a Step stands still. A slower Drift rate makes it longer.';
  const SPREAD_LENGTH_REFUSED = 'Spread length holds one value: it is the pace the track\u2019s spreads move at.';
  const DRIFT_PATH_HINT = 'Where this track\u2019s spreads wander. A new path each Play is the usual drift. The same path each Play starts them in the same places and wanders the same way every time, from the next Play; its number is the path, so typing the same number gives the same drift.';
  /**
   * A track's own drift, under its rows: how long a pass of a shape takes
   * (tracks[t].driftBars) and whether its random path is the same each Play
   * (tracks[t].walkSeed). Each shows only where it changes something.
   */
  function buildOwnDrift(track) {
    const t = () => page.settings.tracks[track] || {};
    const length = document.createElement('div');
    length.className = 'knob-cell patch-spread-length';
    const path = document.createElement('div');
    path.className = 'patch-row patch-path';
    const name = document.createElement('span');
    name.className = 'patch-dial-name';
    name.textContent = 'Path';
    const select = document.createElement('select');
    select.setAttribute('aria-label', `${page.TRACK_LABELS[track] || track}: the path its spreads wander`);
    for (const [value, text] of [['new', 'A new path each Play'], ['same', 'The same path each Play']]) {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = text;
      select.append(option);
    }
    const number = document.createElement('input');
    number.type = 'number';
    number.min = '0';
    number.max = String(page.engineModule.WALK_SEED_MAX);
    number.step = '1';
    number.inputMode = 'numeric';
    number.className = 'patch-path-number';
    number.setAttribute('aria-label', `${page.TRACK_LABELS[track] || track}: path number`);
    path.append(name, select, number);
    const setSeed = (seed) => {
      if (seed === null) delete t().walkSeed;
      else t().walkSeed = seed;
      engine.setParams({ tracks: { [track]: { walkSeed: seed } } });
      persistSettings();
      refresh();
    };
    select.addEventListener('change', () => setSeed(select.value === 'same' ? 1 + Math.floor(Math.random() * 9999) : null));
    number.addEventListener('change', () => {
      const typed = number.value.trim() === '' ? NaN : Number(number.value);
      if (Number.isFinite(typed)) setSeed(clamp(Math.floor(typed), 0, page.engineModule.WALK_SEED_MAX));
      else refresh();
    });
    describe(select, DRIFT_PATH_HINT);
    describe(number, DRIFT_PATH_HINT);
    let handle = null;
    let drawn = null;
    const bars = () => (Number.isFinite(t().driftBars) ? t().driftBars : page.engineModule.DEFAULT_PARAMS.tracks.pad.driftBars);
    const commit = (v) => {
      const n = clamp(Math.round(rangeMid(v)), 1, 64);
      drawn = n;
      t().driftBars = n;
      engine.setParams({ tracks: { [track]: { driftBars: n } } });
      persistSettings();
    };
    if (page.knobApi) {
      drawn = bars();
      handle = page.knobApi.createKnob(length, {
        label: 'Spread length', min: 1, max: 64, step: 1, value: drawn,
        format: (v) => `${Math.round(v)} ${Math.round(v) === 1 ? 'bar' : 'bars'}`,
        allowRange: false,
        onRangeRefused: () => sayUnderDials(SPREAD_LENGTH_REFUSED, undefined, { hold: true }),
        defaultValue: page.engineModule.DEFAULT_PARAMS.tracks.pad.driftBars,
        onInput: commit,
      });
      describe(handle.el, SPREAD_LENGTH_HINT);
    }
    function refresh() {
      const shape = t().driftShape || 'drift';
      const seeded = typeof t().walkSeed === 'number';
      length.hidden = !handle || shape === 'drift';
      if (handle && bars() !== drawn) { drawn = bars(); handle.set?.(drawn); }
      path.hidden = !seeded && !['drift', 'step'].includes(shape) && !heldSpreads(track).length;
      select.value = seeded ? 'same' : 'new';
      number.hidden = !seeded;
      if (seeded && document.activeElement !== number) number.value = String(t().walkSeed);
    }
    return { length, path, refresh, destroy: () => handle?.destroy?.() };
  }

  /**
   * Build one list into `box` for `owner` (a track id, or @global). The
   * rows are rebuilt only when what they say changes, never on a timer, so
   * an open menu or a dial under the hand is left alone.
   */
  function buildPatchList(box, owner) {
    if (!page.engineModule || typeof page.engineModule.closesLoop !== 'function') return null;
    const root = document.createElement('div');
    root.className = 'patch-list';
    root.dataset.patchList = owner;
    const head = document.createElement('div');
    head.className = 'info-head patch-head';
    const title = document.createElement('span');
    title.className = 'panel-label';
    title.textContent = 'What moves each spread';
    head.append(title);
    infoButton(head, 'what moves each spread', PATCH_LIST_INFO);
    const rows = document.createElement('div');
    rows.className = 'patch-rows';
    const dials = document.createElement('div');
    dials.className = 'patch-dials';
    const own = owner === '@global' ? null : buildOwnDrift(owner);
    root.append(head, rows, ...(own ? [own.path] : []), dials);
    if (own) dials.append(own.length);
    box.append(root);
    const handles = new Map();
    let drawn = '';

    const buildRow = (live, edges, address, spread) => {
      const edge = edges.find((e) => e.destination === address);
      const row = document.createElement('label');
      row.className = 'patch-row';
      row.dataset.address = address;
      const name = document.createElement('span');
      name.className = 'patch-dial-name';
      name.textContent = dialName(address, owner);
      const select = document.createElement('select');
      select.setAttribute('aria-label', `What moves ${dialName(address)}`);
      const option = (parent, source, text) => {
        const el = document.createElement('option');
        el.value = source;
        const loop = Boolean(source) && page.engineModule.closesLoop(edges, source, address);
        el.textContent = loop ? `${text} (would go round in a loop)` : text;
        el.disabled = loop;
        parent.append(el);
      };
      const group = (label, entries) => {
        if (!entries.length) return;
        const el = document.createElement('optgroup');
        el.label = label;
        for (const [source, text] of entries) option(el, source, text);
        select.append(el);
      };
      option(select, '', 'Its own drift');
      group('Shared movers', Object.entries(MODULATOR_NAMES));
      const read = (at) => page.engineModule.paramSource(at);
      group('The whole piece', Object.entries(GLOBAL_DIAL_NAMES)
        .filter(([dial]) => `@global.${dial}` !== address)
        .map(([dial, text]) => [read(`@global.${dial}`), text]));
      for (const track of [owner, ...page.TRACK_IDS.filter((id) => id !== owner)]) {
        if (track === '@global') continue;
        group(page.TRACK_LABELS[track] || track, trackPatchDials(live, track)
          .filter(({ dial }) => `${track}.${dial}` !== address)
          .map(({ dial, name: text }) => [read(`${track}.${dial}`), text]));
      }
      // A link may follow a dial the menu does not offer (a voice dial, a
      // track this piece lacks): it is shown, never silently re-pointed.
      if (edge && ![...select.options].some((o) => o.value === edge.source)) {
        option(select, edge.source, sourceName(edge.source, owner));
      }
      select.value = edge ? edge.source : '';
      select.addEventListener('change', () => setPatchSource(address, select.value));
      row.append(name, select);
      const track = live.tracks?.[owner];
      const from = edge && page.engineModule.splitAddress(page.engineModule.paramSourceAddress(edge.source))?.owner;
      // A voice dial's connection waits while the track plays another voice.
      const voice = /^patch\.([^.]+)\./.exec(page.engineModule.splitAddress(address).dial)?.[1];
      const elsewhere = voice && track && voice !== (openEditors.get(owner)?.voiceId || track.voice);
      const held = !edge && heldSpreads(owner).includes(page.engineModule.splitAddress(address).dial);
      const words = held ? 'Held still: the tiny dial at its lower left is on Never.'
        : !edge ? ''
        : elsewhere ? `Waiting: this dial belongs to another voice, ${voiceLabel(owner, voice)}.`
        : !spread ? 'Waiting: this dial holds one value. Drag it sideways to give it a spread to move in.'
        : from && from !== '@global' && !live.tracks?.[from] ? 'Waiting: this piece has no such track, so the dial drifts on its own.'
        : track && (track.hold === true || isHoldValue(track.randomness)) ? 'Waiting: this track\u2019s Randomness is on Hold, so nothing on it moves.'
        : '';
      if (words) {
        const note = document.createElement('span');
        note.className = 'hint patch-note';
        note.textContent = words;
        row.append(note);
      }
      return row;
    };

    const refresh = () => {
      const live = engine.getParams();
      const edges = live.routing || [];
      const spread = spreadAddresses(live, owner);
      const mine = edges.map((e) => e.destination).filter((d) => page.engineModule.splitAddress(d).owner === owner);
      const listed = [...new Set([...spread, ...mine])];
      const track = live.tracks?.[owner];
      const now = JSON.stringify([listed, spread, edges, heldSpreads(owner), page.TRACK_IDS, track && [track.hold, isHoldValue(track.randomness)],
        page.TRACK_IDS.map((id) => trackPatchDials(live, id).length), page.TRACK_IDS.map((id) => page.TRACK_LABELS[id])]);
      // The piece-wide list is for a piece-wide spread: with none, it goes.
      root.hidden = owner === '@global' && !listed.length;
      if (now !== drawn) {
        drawn = now;
        const focused = document.activeElement?.closest?.('.patch-row')?.dataset.address;
        const had = focused && rows.contains(document.activeElement);
        rows.textContent = '';
        for (const address of listed) rows.append(buildRow(live, edges, address, spread.includes(address)));
        if (!listed.length) {
          const empty = document.createElement('p');
          empty.className = 'hint patch-empty';
          empty.textContent = 'No dial on this track is spread yet. Drag one sideways to give it two ends, and choose here what moves it between them.';
          rows.append(empty);
        }
        if (had) [...rows.querySelectorAll('.patch-row')].find((r) => r.dataset.address === focused)?.querySelector('select')?.focus();
      }
      for (const [source, spec] of Object.entries(MODULATOR_DIALS)) {
        const used = edges.some((e) => e.source === source && mine.includes(e.destination));
        const held = handles.get(source);
        const value = spec.read(live);
        if (!used) {
          if (held) { held.handle.destroy?.(); held.cell.remove(); handles.delete(source); }
        } else if (held) {
          if (held.value !== value) { held.value = value; held.handle.set?.(value); }
        } else if (page.knobApi) {
          const cell = document.createElement('div');
          cell.className = 'knob-cell patch-dial';
          dials.append(cell);
          const entry = { cell, value, handle: null };
          const { read: _read, write, hint, refused, ...look } = spec;
          entry.handle = page.knobApi.createKnob(cell, {
            ...look, value,
            allowRange: false,
            onRangeRefused: () => sayUnderDials(refused, undefined, { hold: true }),
            defaultValue: spec.read(page.engineModule.DEFAULT_PARAMS),
            onInput: (v) => {
              const partial = write(rangeMid(v));
              entry.value = spec.read({ ...live, ...partial });
              Object.assign(page.settings, structuredClone(partial));
              engine.setParams(partial);
              persistSettings();
              refreshPatchLists();
            },
          });
          describe(entry.handle.el, hint);
          handles.set(source, entry);
        }
      }
    };
    root.__ambi4PatchRefresh = () => { refresh(); own?.refresh(); };
    root.__ambi4PatchRefresh();
    return { destroy: () => { own?.destroy(); for (const { handle } of handles.values()) handle.destroy?.(); handles.clear(); root.remove(); } };
  }

  return { renderVoiceEditorBuild, buildKnobEditor, openBlendEditor, buildPatchList };
}
