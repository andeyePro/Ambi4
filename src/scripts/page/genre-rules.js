/**
 * The Rules panel: the genre's rules as chips, dials and tap grids, and Apply and
 * Save genre. A part of the generator page (src/pages/index.astro), fetched after the
 * page is usable; `page` is what the page lends it.
 */
import { cleanEnding, cleanIntro, cleanLoosens, cleanPhraseForm, cleanTurns, endingFault, introFault, ENDING_SLOWS_MAX, LOOSENS_BARS_MAX } from '../ending.js';
import { entersText } from '../energy-map.js';
import { cleanScaleCents, MELODY_SCALES, scaleCentsOf, scaleCentsWords } from '../melody-scales.js';
import {
  WRITTEN_ACCIDENTALS, WRITTEN_SUFFIXES, parseWrittenChord, splitWrittenChord, writtenChordFault,
} from '../written-chords.js';
import {
  CHANGE_CHORD_BARS_MAX, CHANGE_ORDER_MAX, CHANGE_PARTS, CHANGE_RULES, CHANGE_STARTS,
  changesBarsWords, changesFault, cleanChanges, makeChanges,
} from '../chord-changes.js';

export function createGenreRules(page) {
  // Never reassigned on the page, so taken once. What the page can reassign is
  // read as page.<name> each time.
  const {
    infoButton, isPlainObject, BLANK_GENRE, TRACK_IDS_BUILTIN, clamp, CHORD_NUMERALS, describe, sayUnderDials, ruleLevel,
    NUMERAL_CHOICES, voiceSetOf, VOICE_LABELS, MOODS, OTHER_MOOD, pctFormat, pctParse, arpPhaseFormat,
    arpAdditiveFormat, MOTIF_SHAPE_WORDS, ARP_PHASE_MAX, ARP_ADDITIVE_MAX, ARP_ADDITIVE_MODES, arpPhaseHint,
    arpAdditiveHint, ARP_ADDITIVE_REFUSED, ARP_ADDITIVE_SHAPE_HINT, USER_GENRE_PREFIX,
    USER_GENRE_CAP, randomSeed, deepMerge, registerGenreTable, compileGenreParams, releaseLinkHold,
    settingsFromGenre, currentGenre, parkEditedVoices, syncGenreRulesUI, genreWithOverrides,
    recordCleanGenreKit, syncGenreUI, renderProgression, loadParamsSnapshot, GENRE_BY_SLUG, persistable, isUserGenreSlug,
    genreBySlug, engine, visitOnlyNote, persistKey, persistSettings,
  } = page;

  /**
   * Rebuild rule (owner, 2026-12-15): a genre's progression rows as the
   * person sees them, `{ value, weight }` per distinct loop — the
   * compiler's own seed pool (seedPool, v0.0.317). A string row weighs 1,
   * an object row its weight; a loop written twice adds up rather than
   * collapsing. (The legacy fallbackLists.progressions list is not read:
   * a stored genre that had one was folded into rows on load.)
   */
  function progressionRows(grammar) {
    const rows = [];
    const add = (value, weight) => {
      const key = String(value ?? '').trim().split(/\s+/).filter(Boolean).join(' ');
      if (!key || !Number.isFinite(weight)) return;
      const row = rows.find((r) => r.value === key);
      if (row) row.weight = Math.round((row.weight + weight) * 1000) / 1000;
      else rows.push({ value: key, weight });
    };
    for (const entry of Array.isArray(grammar) ? grammar : []) {
      if (typeof entry === 'string') add(entry, 1);
      else if (isPlainObject(entry)) add(entry.value, entry.weight === undefined ? 1 : Number(entry.weight));
    }
    return rows;
  }

  function effectiveGenreRules(genre) {
    // Stored overrides are written against the genre in play; the blank
    // genre is never in play, so none of them are its.
    const rules = genre !== BLANK_GENRE && isPlainObject(page.settings.genreRules) ? page.settings.genreRules : {};
    const essence = genre?.essence || {};
    // Array.isArray, not truthiness: an EMPTY override is a real ruling —
    // "this section stops ruling" (his 130's zero) — and must not fall
    // back to the genre's own list.
    const pick = (over, base) => (
      Array.isArray(over) ? over : (Array.isArray(base) ? base : [])
    );
    // v0.0.178: a range override is a two-number list; anything else is
    // the genre's own (or a range of nothing, which the dial draws empty).
    const range = (over, base) => {
      const src = Array.isArray(over) && over.length >= 2 ? over : (Array.isArray(base) ? base : null);
      return src && Number.isFinite(Number(src[0])) && Number.isFinite(Number(src[1]))
        ? [Number(src[0]), Number(src[1])]
        : null;
    };
    return {
      // Rebuild rule: the rows WITH their weights — what the panel shows
      // is the pool the compiler draws from.
      progressionGrammar: Array.isArray(rules.progressionGrammar)
        ? progressionRows(rules.progressionGrammar)
        : progressionRows(essence.chordLanguage?.progressionGrammar),
      chordsAs: chordsAsOf(rules.chordsAs ?? essence.chordLanguage?.chordsAs),
      // The song form; null as an override is "chord loops again".
      changes: cleanChanges(rules.changes === undefined ? essence.chordLanguage?.changes : rules.changes),
      intro: cleanIntro(rules.intro === undefined ? essence.chordLanguage?.intro : rules.intro),
      ending: cleanEnding(rules.ending === undefined ? essence.chordLanguage?.ending : rules.ending),
      loosens: cleanLoosens(rules.loosens === undefined ? essence.loosens : rules.loosens),
      turns: cleanTurns(rules.turns === undefined ? essence.turns : rules.turns),
      modeNumerals: isPlainObject(rules.modeNumerals) ? rules.modeNumerals
        : (isPlainObject(essence.chordLanguage?.modeNumerals) ? essence.chordLanguage.modeNumerals : {}),
      articulation: pick(rules.articulation, essence.grooveGrammar?.articulation),
      pocketMs: range(rules.pocketMs, essence.grooveGrammar?.pocketMs),
      substitutionRules: pick(rules.substitutionRules, essence.chordLanguage?.substitutionRules),
      grooves: pick(rules.grooves, genre?.fallbackLists?.grooves),
      anchorPatterns: pick(rules.anchorPatterns, essence.grooveGrammar?.anchorPatterns),
      syncopationCells: pick(rules.syncopationCells, essence.grooveGrammar?.syncopationCells),
      bpm: range(rules.bpm, essence.bpm),
      swing: range(rules.swing, essence.swing),
      timeSignatures: pick(rules.timeSignatures, essence.timeSignatures),
      modes: pick(rules.modes, essence.modes),
      harmonicRhythm: pick(rules.harmonicRhythm, essence.chordLanguage?.harmonicRhythm),
      // v0.0.179 (unit 11): essence II. A number override wins by being
      // finite; the line-up is per track, the file's row under the person's.
      energyArc: pick(rules.energyArc, essence.energyArc),
      extensionBias: Number.isFinite(rules.extensionBias) ? rules.extensionBias : numberOrNull(essence.chordLanguage?.extensionBias),
      dissonanceRange: range(rules.dissonanceRange, essence.dissonanceRange),
      densityBias: Number.isFinite(rules.densityBias) ? rules.densityBias : numberOrNull(essence.densityBias),
      reverbTail: Number.isFinite(rules.reverbTail) ? rules.reverbTail : numberOrNull(essence.instrumentation?.reverbTail),
      // Rebuild gaps (v0.0.317): the melody's opening cells, the arp's
      // process and the picker's mood, each the person's when ruled.
      motifs: Array.isArray(rules.motifs) ? rules.motifs
        : (Array.isArray(genre?.fallbackLists?.motifs) ? genre.fallbackLists.motifs : []),
      process: isPlainObject(rules.process) ? rules.process : (isPlainObject(essence.process) ? essence.process : {}),
      cluster: Object.prototype.hasOwnProperty.call(rules, 'cluster') ? rules.cluster : (genre?.cluster ?? null),
      perTrack: Object.fromEntries(TRACK_IDS_BUILTIN.map((id) => {
        const own = isPlainObject(essence.instrumentation?.perTrack?.[id]) ? essence.instrumentation.perTrack[id] : {};
        const over = isPlainObject(rules.perTrack) && isPlainObject(rules.perTrack[id]) ? rules.perTrack[id] : null;
        return [id, over || own];
      })),
    };
  }
  /** How a genre's chords are read: absent, or anything else, is from the scale. */
  const chordsAsOf = (value) => (value === 'written' ? 'written' : 'scale');
  /** The most chords one written progression holds: the engine's own bound. */
  const writtenMax = () => page.engineModule?.HOOK_MAX_WRITTEN ?? 16;
  const numberOrNull = (v) => (Number.isFinite(Number(v)) && v !== null && v !== undefined ? Number(v) : null);

  /** A number or `{min,max}` as the model's `[lo, hi]`; null when absent. */
  const spanOf = (v) => (isPlainObject(v) && Number.isFinite(Number(v.min)) && Number.isFinite(Number(v.max))
    ? [Number(v.min), Number(v.max)]
    : Number.isFinite(Number(v)) && v !== null && v !== undefined ? [Number(v), Number(v)] : null);
  /** The model's `[lo, hi]` back to the file's shape: a number when equal, else a span. */
  const spanBack = (pair) => (pair ? (pair[0] === pair[1] ? pair[0] : { min: pair[0], max: pair[1] }) : undefined);

  /** A weighted list as the model holds it: `{ value: string, weight }` rows. */
  function weightedRows(list) {
    return (Array.isArray(list) ? list : []).map((entry) => {
      const value = isPlainObject(entry) ? entry.value : entry;
      const weight = isPlainObject(entry) ? Number(entry.weight) : 1;
      return { value: String(value), weight: Number.isFinite(weight) ? clamp(weight, 0, 10) : 1 };
    }).filter((row) => row.value);
  }

  /** The essence field's legal values, from the compiler; a literal floor without one. */
  function essenceChoices(field) {
    const table = page.genreCompiler && page.genreCompiler.ESSENCE_CHOICES;
    if (table && Array.isArray(table[field])) return table[field].slice();
    return { timeSignatures: ['3/4', '4/4', '5/4', '6/8', '7/8'], modes: [], harmonicRhythm: ['auto', 'section', '1', '2', '4', '8'] }[field] || [];
  }
  const RHYTHM_WORDS = { auto: 'let the app decide', section: 'once a section' };
  const rhythmLabel = (v) => RHYTHM_WORDS[v] || `${v} bar${v === '1' ? '' : 's'}`;

  const CHORD_SUFFIXES = ['', '7', '9', 'maj7'];
  function chordChoices(current) {
    const list = [];
    for (const numeral of CHORD_NUMERALS) {
      for (const suffix of CHORD_SUFFIXES) {
        list.push(numeral + suffix, numeral.toLowerCase() + suffix);
      }
    }
    if (current && !list.includes(current)) list.unshift(current);
    return list;
  }

  // The bass's Walk and what its walked chords do (walking-bass.js).
  const WALKING_FIELDS = Object.freeze(['walking', 'walkingFigure', 'walkingSlide', 'walkingSkips', 'walkingHolds', 'walkingGhosts', 'walkingTriplets', 'walkingListens',
    'pattern', 'patternNotes', 'patternOctaves', 'patternColour', 'patternAccents', 'patternSlides', 'patternChanges']);
  // The melody's bars left free, and the most of them.
  const MELODY_FEEL = Object.freeze({ restBars: 3, listens: 1, fromBass: 1, leansIn: 1 });
  const PAD_FEEL = Object.freeze({ strum: 120 });
  const STABS_MAX = 4;
  // How long a turn lasts where nobody has said (ambient-engine.js, takeTurns).
  const TURNS_USUAL = Object.freeze({ min: 4, max: 12 });
  const FEEL_KEYS = Object.freeze({ bass: WALKING_FIELDS, melody: Object.keys(MELODY_FEEL), pad: Object.keys(PAD_FEEL) });
  // The Line-up row keys the Rules form models; everything else in a row
  // is carried through it as `extra`.
  const RULES_ROW_MODELLED = new Set(['state', 'voice', 'level', 'randomness', 'voiceRule', 'motifRule', 'motif', 'autoThreshold', 'plays', 'entersAt', 'sitsOut', 'spreadSteps', 'spreadShape', 'densityScale', 'stabs', 'scaleCents', 'phraseForm', 'blueNotes', ...WALKING_FIELDS, ...Object.keys(MELODY_FEEL), ...Object.keys(PAD_FEEL)]);
  // Rebuild gaps (v0.0.317): the tracks whose density takes a Share — the
  // compiler's non-groove density tracks (the bass and the kit follow
  // their grooves; the pad has no event rate).
  const SHARE_TRACKS = Object.freeze(['arp', 'melody', 'texture']);
  /** The arp's process as the compiler reads it, from the model's or a file's shape. */
  function processOf(phase, every, mode, figure, gate) {
    const out = {};
    if (phase && phase[1] > 0) out.arpPhase = spanBack(phase.map((v) => Math.round(v * 10) / 10));
    if (gate) out.arpGate = spanBack(gate);
    if (Number(every) >= 1) out.arpAdditive = { every: Math.round(Number(every)), mode: mode === 'grow-shrink' ? 'grow-shrink' : 'grow' };
    if (isPlainObject(figure) && /x/i.test(figure.steps || '')) out.arpFigure = { rate: figure.rate, pattern: figure.pattern, octaves: figure.octaves, steps: figure.steps };
    return out;
  }
  const fileProcess = (p) => (isPlainObject(p)
    ? processOf(spanOf(p.arpPhase), isPlainObject(p.arpAdditive) ? p.arpAdditive.every : 0, isPlainObject(p.arpAdditive) ? p.arpAdditive.mode : 'grow', p.arpFigure, spanOf(p.arpGate))
    : {});
  /** A typed list of numbers ("0 2 4", commas allowed); a word that is not one reads NaN, which the check names. */
  const numberList = (text) => String(text ?? '').trim().split(/[\s,]+/).filter(Boolean).map(Number);
  /** A melody cell as the Rules row writes it: steps, beats and lengths as typed lists. */
  const cellText = (list) => (Array.isArray(list) ? list.map((n) => String(n)).join(' ') : '');
  // Key order is not content: a row read back from the form lists its
  // keys in another order than the file it came from.
  const canonicalJson = (value) => JSON.stringify(value, (key, v) => (isPlainObject(v)
    ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, v[k]]))
    : v));

  /**
   * A track's voices as the Line-up shows them: one weighted row per voice a
   * piece may play, and when it is drawn. A file writes that as `voice` plus,
   * where there is a choice, a `voiceRule` (docs/engine-v2-contract.md).
   * A rule on Hold (Chance 0) plays only its pick, so only the pick is shown.
   * `voicesEdited` stays false until a person touches the rows, and an
   * untouched track is written back exactly as it was filed.
   */
  const VOICE_WHEN = Object.freeze([['piece', 'drawn each piece'], ['section', 'drawn each section'], ['bar', 'drawn each bar']]);
  // One voice: a track with no rule still slips to another of its voices now
  // and then (the engine's wander), so the panel says which of the two it is.
  const VOICE_ALONE = Object.freeze([['only', 'always this one'], ['roam', 'others now and then']]);
  function voiceChoicesOf(spec) {
    const rule = isPlainObject(spec.voiceRule) && spec.voiceRule.chance !== 0 ? spec.voiceRule : null;
    const pool = weightedRows((Array.isArray(rule?.pool) ? rule.pool : [])
      .map((entry) => (isPlainObject(entry) ? { value: entry.id, weight: entry.weight ?? 1 } : entry)));
    const plain = !rule || (rule.chance === 1 && rule.order !== 'turn');
    return {
      voices: pool.length ? pool : (typeof spec.voice === 'string' ? [{ value: spec.voice, weight: 1 }] : []),
      // 'kept': a rule set finer than these rows can say (a part Chance, or
      // In turn, both from the voice editor) keeps its own way of drawing.
      voiceWhen: pool.length > 1 ? (plain ? (rule.when || 'bar') : 'kept') : isPlainObject(spec.voiceRule) ? 'only' : 'roam',
      voicesEdited: false,
    };
  }
  /** The rows back as the file's `voice` and `voiceRule`. */
  function voiceChoicesBack(spec) {
    if (!spec.voicesEdited) {
      return {
        ...(spec.voice ? { voice: spec.voice } : {}),
        ...(isPlainObject(spec.voiceRule) ? { voiceRule: structuredClone(spec.voiceRule) } : {}),
      };
    }
    // One voice alone has no weight on screen, so none to be 0.
    const only = (id) => ({ voice: id, voiceRule: { chance: 1, when: 'piece', pool: [{ id, weight: 1 }], order: 'weight' } });
    if (spec.voices.length === 1) return spec.voiceWhen === 'roam' ? { voice: spec.voices[0].value } : only(spec.voices[0].value);
    const pool = [];
    for (const row of spec.voices) {
      if (row.weight > 0 && !pool.some((entry) => entry.id === row.value)) pool.push({ id: row.value, weight: row.weight });
    }
    if (!pool.length) return {};
    const voice = pool.reduce((best, entry) => (entry.weight > best.weight ? entry : best)).id;
    if (pool.length === 1) return only(voice);
    const kept = spec.voiceWhen === 'kept' && isPlainObject(spec.voiceRule) ? spec.voiceRule : null;
    return {
      voice,
      voiceRule: kept ? { ...structuredClone(kept), pool } : { chance: 1, when: spec.voiceWhen, pool, order: 'weight' },
    };
  }

  /**
   * The Line-up's Voices: which voices this track may play, how often each is
   * drawn against the others, and when. The same row as every other weighted
   * list on the panel (a choice, its weight, a \u00d7, and + to add), side by side.
   */
  function voiceRows(parent, id, spec) {
    const track = page.TRACK_LABELS[id] || id;
    const bank = VOICE_LABELS[voiceSetOf(id)] || {};
    // A retired voice stays on the row that has it and is offered by no other.
    const offered = Object.keys(bank).filter((vid) => !page.engineModule.isRetiredVoice(voiceSetOf(id), vid));
    const labelOf = (vid) => bank[vid] || vid;
    const touch = () => { page.rulesModelDirty = true; spec.voicesEdited = true; };
    const box = document.createElement('div');
    box.className = 'rules-voices';
    box.setAttribute('role', 'group');
    box.setAttribute('aria-label', `${track}: voices`);
    // A redraw replaces the select that asked for it: hand the focus on.
    const refocus = (i) => document.querySelectorAll(`.rules-lineup-row[data-track="${id}"] .rules-voice-pick`)[i]?.focus();
    const shares = [];
    const showShares = () => {
      const total = spec.voices.reduce((sum, row) => sum + row.weight, 0);
      shares.forEach(({ pill, words }, i) => {
        const share = total > 0 ? spec.voices[i].weight / total : 0;
        pill.style.setProperty('--share', `${Math.round(share * 100)}%`);
        words.textContent = `${Math.round(share * 100)}%`;
      });
    };
    spec.voices.forEach((entry, i) => {
      const pill = document.createElement('div');
      pill.className = 'rules-voice';
      pill.dataset.voice = entry.value;
      const pick = document.createElement('select');
      pick.className = 'rule-chip rules-voice-pick';
      pick.setAttribute('aria-label', `${track}: voice ${i + 1}`);
      for (const vid of [...new Set([...offered, entry.value])]) {
        const opt = document.createElement('option');
        opt.value = vid;
        opt.textContent = labelOf(vid);
        opt.selected = vid === entry.value;
        // Once each: a second row of one voice would only be a heavier first.
        opt.disabled = vid !== entry.value && spec.voices.some((row) => row.value === vid);
        pick.append(opt);
      }
      pick.addEventListener('change', () => { touch(); entry.value = pick.value; renderRulesUI(); refocus(i); });
      describe(pick, 'A voice this track may play in pieces drawn from these rules.');
      pill.append(pick);
      if (spec.voices.length > 1) {
        const weight = document.createElement('input');
        weight.type = 'number';
        weight.className = 'rules-weight rules-voice-weight';
        weight.min = '0';
        weight.max = '10';
        weight.step = 'any';
        weight.value = String(entry.weight);
        weight.setAttribute('aria-label', `${track}: how often ${labelOf(entry.value)}`);
        weight.addEventListener('input', () => {
          const typed = Number(weight.value);
          if (weight.value === '' || !Number.isFinite(typed)) return;
          touch();
          entry.weight = clamp(typed, 0, 10);
          showShares();
        });
        weight.addEventListener('change', () => { weight.value = String(entry.weight); });
        describe(weight, 'How often this voice is drawn against the others: 0 never, 1 as often as another 1, 2 twice as often. The percentage beside it is the odds that makes.');
        const words = document.createElement('span');
        words.className = 'rules-voice-share';
        pill.append(weight, words);
        shares.push({ pill, words });
      }
      pill.append(rulesButton('\u00d7', `Remove ${labelOf(entry.value)} from the ${track} voices`, () => {
        touch();
        spec.voices.splice(i, 1);
        if (spec.voices.length === 1) {
          spec.voices[0].weight = 1;
          spec.voiceWhen = 'only';
        }
      }, 'rules-mini-button rules-remove'));
      box.append(pill);
    });
    showShares();
    if (!spec.voices.length) {
      const any = document.createElement('span');
      any.className = 'rules-voice-share';
      any.textContent = 'any voice';
      describe(any, 'With no voice here the track keeps the voice it already has.');
      box.append(any);
    }
    // The next voice not listed yet; one that only plays when asked for
    // (page.isOptInVoice) is never the one offered first.
    const unused = offered.filter((vid) => !spec.voices.some((row) => row.value === vid));
    const spare = unused.find((vid) => !page.isOptInVoice(id, vid)) || unused[0];
    if (spare) {
      box.append(rulesButton('+ voice', `Add a voice the ${track} may play`, () => {
        touch();
        spec.voices.push({ value: spare, weight: 1 });
        if (spec.voices.length === 1) spec.voiceWhen = 'only';
        else if (spec.voices.length === 2) spec.voiceWhen = 'piece';
      }, 'secondary-button rules-add rules-voice-add'));
    }
    if (spec.voices.length) {
      const alone = spec.voices.length === 1;
      const when = document.createElement('select');
      when.className = 'rule-chip rules-voice-when';
      when.setAttribute('aria-label', alone ? `${track}: this voice alone, or others too` : `${track}: when a voice is drawn`);
      for (const [value, text] of alone ? VOICE_ALONE : [...(spec.voiceWhen === 'kept' ? [['kept', 'drawn as its voice editor says']] : []), ...VOICE_WHEN]) {
        const opt = document.createElement('option');
        opt.value = value;
        opt.textContent = text;
        when.append(opt);
      }
      when.value = spec.voiceWhen;
      when.addEventListener('change', () => { touch(); spec.voiceWhen = when.value; });
      describe(when, alone
        ? 'Always this one keeps the track to this voice. Others now and then lets it slip to another of its voices for a while, more often as Randomness goes up.'
        : 'When the track draws its voice: once for each piece, again at every new section, or at every bar.');
      box.append(when);
    }
    parent.append(box);
  }

  function buildRulesModel(genre) {
    const rules = effectiveGenreRules(genre);
    page.rulesModel = {
      blank: genre === BLANK_GENRE,
      chordsAs: rules.chordsAs,
      // The form stays on the panel while Chord loops is chosen, to go back to.
      songForm: Boolean(rules.changes),
      changes: rules.changes,
      intro: rules.intro || '',
      ending: rules.ending ? { ...rules.ending } : { chords: '', slows: 0 },
      loosens: rules.loosens ? { ...rules.loosens } : { from: 1, bars: 8 },
      turns: rules.turns ? { ...rules.turns } : { ...TURNS_USUAL },
      progressionGrammar: rules.progressionGrammar
        .map((row) => ({ chords: row.value.split(/\s+/).filter(Boolean), weight: clamp(row.weight, 0, 10) }))
        .filter((row) => row.chords.length),
      // Rebuild rule: the mode stand-ins as rows, "in <mode>, <numeral>
      // plays as <numeral>".
      modeNumerals: Object.entries(rules.modeNumerals).flatMap(([mode, map]) => (isPlainObject(map)
        ? Object.entries(map).map(([from, to]) => ({ mode, from: String(from), to: String(to) }))
        : [])),
      articulation: rules.articulation.filter((name) => typeof name === 'string'),
      pocketMs: rules.pocketMs ? [rules.pocketMs[0], rules.pocketMs[1]] : null,
      substitutionRules: rules.substitutionRules.filter(isPlainObject).map((r) => ({
        from: String(r.from ?? 'V'),
        to: String(r.to ?? 'IV'),
        prob: clamp(Number(r.prob) || 0, 0, 1),
      })),
      grooves: rules.grooves.filter(isPlainObject).map((groove) => {
        const out = {};
        for (const lane of ['low', 'mid', 'high']) {
          if (typeof groove[lane] === 'string') out[lane] = groove[lane];
        }
        return out;
      }),
      anchorPatterns: rules.anchorPatterns.map(String),
      syncopationCells: rules.syncopationCells.map(String),
      // v0.0.178: the essence.
      bpm: rules.bpm ? [rules.bpm[0], rules.bpm[1]] : null,
      swing: rules.swing ? [rules.swing[0], rules.swing[1]] : null,
      timeSignatures: weightedRows(rules.timeSignatures),
      modes: weightedRows(rules.modes),
      harmonicRhythm: weightedRows(rules.harmonicRhythm),
      // v0.0.179: essence II.
      energyArc: weightedRows(rules.energyArc),
      extensionBias: rules.extensionBias,
      dissonanceRange: rules.dissonanceRange ? [...rules.dissonanceRange] : null,
      densityBias: rules.densityBias,
      reverbTail: rules.reverbTail,
      // Rebuild gaps (v0.0.317).
      motifs: rules.motifs.filter(isPlainObject).map((cell) => ({
        shape: typeof cell.shape === 'string' ? cell.shape : null,
        steps: cellText(cell.steps),
        beats: cellText(cell.beats),
        lengths: cellText(cell.lengths),
      })),
      process: (() => {
        const p = fileProcess(rules.process);
        return { phase: spanOf(p.arpPhase || 0), gate: spanOf(p.arpGate), every: p.arpAdditive ? p.arpAdditive.every : 0, mode: p.arpAdditive ? p.arpAdditive.mode : 'grow', figure: p.arpFigure ? { ...p.arpFigure } : null };
      })(),
      cluster: Number.isFinite(rules.cluster) ? rules.cluster : null,
      perTrack: Object.fromEntries(TRACK_IDS_BUILTIN.map((id) => {
        const spec = rules.perTrack[id] || {};
        return [id, {
          // 2026-11-06 hunt: every key the form does not model rides
          // through untouched (densityScale, grooveRule, variantRule,
          // fillRule, …). Dropped, an untouched row compared as "changed"
          // and an Apply replaced the track's spec without them — Deep
          // House's melody density went 0.2 → 1 on an Apply of nothing.
          extra: Object.fromEntries(Object.entries(spec)
            .filter(([key]) => !RULES_ROW_MODELLED.has(key))
            .map(([key, value]) => [key, structuredClone(value)])),
          state: ['off', 'auto', 'on'].includes(spec.state) ? spec.state : null,
          voice: typeof spec.voice === 'string' ? spec.voice : null,
          ...voiceChoicesOf(spec),
          level: spanOf(spec.level),
          randomness: spanOf(spec.randomness),
          // v0.0.195: a filed voice rule rides through the form untouched.
          voiceRule: isPlainObject(spec.voiceRule) ? structuredClone(spec.voiceRule) : null,
          // The motif rule and cell (melody) ride through untouched too.
          motifRule: isPlainObject(spec.motifRule) ? structuredClone(spec.motifRule) : null,
          motif: isPlainObject(spec.motif) ? structuredClone(spec.motif) : null,
          // v0.0.198: the auto ladder. null means no override — the row
          // shows the registry's own floor value and edits FROM it.
          autoThreshold: Number.isFinite(spec.autoThreshold) ? spec.autoThreshold : null,
          // The same for the bar it enters: null shows the staged turn.
          entersAt: Number.isFinite(spec.entersAt) ? spec.entersAt : null,
          plays: Number.isFinite(spec.plays) ? spec.plays : null,
          sitsOut: Number.isFinite(spec.sitsOut) ? spec.sitsOut : null,
          spreadSteps: Number.isFinite(spec.spreadSteps) ? spec.spreadSteps : null,
          spreadShape: typeof spec.spreadShape === 'string' ? spec.spreadShape : null,
          // Rebuild gaps: the track's share of the density. null is none
          // written — the dial shows 1, the compiler's own reading.
          densityScale: Number.isFinite(spec.densityScale) ? spec.densityScale : null,
          // The bass's walk and the melody's feel; null is none written, which plays as 0.
          ...Object.fromEntries((FEEL_KEYS[id] || []).map((key) => [key, Number.isFinite(spec[key]) ? spec[key] : null])),
          // The melody's own scale; an empty list follows the chords.
          ...(id === 'melody' ? { scaleCents: scaleCentsOf(spec) || [], phraseForm: cleanPhraseForm(spec.phraseForm) || '' } : {}),
          // The pad's chord rhythm; an empty list holds each chord.
          ...(id === 'pad' ? { stabs: Array.isArray(spec.stabs) ? spec.stabs.slice() : [] } : {}),
        }];
      })),
    };
    page.rulesModelDirty = false;
  }

  /** What the piece playing drew from inside each span, marked on its dial. */
  const rulesLive = (resolved) => {
    for (const cell of document.querySelectorAll('#genre-rules .rules-dial')) {
      for (const el of cell.children) el.__ambi4Live?.(resolved);
    }
  };

  /**
   * v0.0.178: a spread dial for a genre range (tempo, swing) — the same
   * knob every other dial is, so the horizontal drag that opens a span
   * everywhere opens one here. The typed readout takes "lo-hi". Without
   * knob.js the pair of number boxes below does the same job.
   */
  function rulesRangeDial(parent, key, spec) {
    const m = page.rulesModel;
    rulesSpanDial(parent, `essence.${key}`, m[key], (pair) => { m[key] = pair; }, spec);
  }

  /**
   * v0.0.179: the same dial over any `[lo, hi]` the model holds — the
   * essence ranges, and each line-up row's level and randomness. `span`
   * false makes it a single-value dial (extension bias, density, hall).
   */
  function rulesSpanDial(parent, field, current, store, { label, min, max, format, parse = null, hint, step, span = true, refused, live }) {
    const cell = document.createElement('div');
    cell.className = 'knob-cell rules-dial';
    cell.dataset.field = field;
    parent.append(cell);
    // v0.0.190: the latest pair lives here, so the second of two number
    // boxes builds on the first's edit instead of on the render-time value.
    let latest = current ? [...current] : null;
    const write = (v) => {
      const lo = isPlainObject(v) ? v.min : v;
      const hi = isPlainObject(v) ? v.max : v;
      latest = [clamp(Math.min(lo, hi), min, max), clamp(Math.max(lo, hi), min, max)];
      store([...latest]);
      page.rulesModelDirty = true;
    };
    if (page.knobApi) {
      try {
        const value = current ? (current[0] === current[1] ? current[0] : { min: current[0], max: current[1] }) : min;
        const handle = page.knobApi.createKnob(cell, {
          label,
          min,
          max,
          ...(step ? { step } : {}),
          value,
          format,
          // Rebuild rule: typed entry arrives in the readout's own unit —
          // "5" on a dial reading 5% is 5%, not 500% clamped to the top.
          // A percent dial says so with `parse: pctParse`; the rest
          // (bpm, ×, s, ms) read as they are written.
          parse: parse || ((n) => Number(n)),
          allowRange: span,
          rangeDefault: span,
          // A single-valued rule says why a spread does nothing, never in silence.
          ...(span ? {} : { onRangeRefused: () => sayUnderDials(refused || `${label} holds one value.`, undefined, { hold: true }) }),
          onInput: write,
        });
        describe(handle.el, hint);
        if (live) handle.el.__ambi4Live = (resolved) => handle.setLive(page.rulesModelDirty ? null : live(resolved));
        return;
      } catch {
        cell.innerHTML = '';
      }
    }
    for (const [end, index] of (span ? [['from', 0], ['to', 1]] : [['', 0]])) {
      const input = document.createElement('input');
      input.type = 'number';
      input.min = String(min);
      input.max = String(max);
      input.step = String(step || 1);
      input.value = current ? String(current[index]) : String(min);
      input.setAttribute('aria-label', `${label} ${end}`);
      input.addEventListener('change', () => {
        const pair = latest ? [...latest] : [min, min];
        pair[index] = clamp(Number(input.value) || min, min, max);
        if (!span) pair[1] = pair[0];
        write({ min: pair[0], max: pair[1] });
      });
      describe(input, hint);
      cell.append(input);
    }
  }

  /** v0.0.178: one weighted row — a value from the engine's list, its weight, a ×. */
  function weightedRow(parent, rows, index, { choices, labelOf, what }) {
    const row = document.createElement('div');
    row.className = 'rules-row';
    const entry = rows[index];
    const select = document.createElement('select');
    select.className = 'rule-chip';
    select.setAttribute('aria-label', `${what} ${index + 1}`);
    for (const choice of choices) {
      const opt = document.createElement('option');
      opt.value = choice;
      opt.textContent = labelOf(choice);
      if (choice === entry.value) opt.selected = true;
      select.append(opt);
    }
    if (!choices.includes(entry.value)) {
      const opt = document.createElement('option');
      opt.value = entry.value;
      opt.textContent = entry.value;
      opt.selected = true;
      select.prepend(opt);
    }
    select.addEventListener('change', () => {
      page.rulesModelDirty = true;
      entry.value = select.value;
    });
    const weight = document.createElement('input');
    weight.type = 'number';
    weight.className = 'rules-weight';
    weight.min = '0';
    weight.max = '10';
    weight.step = '0.05';
    weight.value = String(entry.weight);
    weight.setAttribute('aria-label', `${what} ${index + 1} weight`);
    weight.addEventListener('change', () => {
      page.rulesModelDirty = true;
      entry.weight = clamp(Number(weight.value) || 0, 0, 10);
      weight.value = String(entry.weight);
    });
    describe(weight, 'How often this one is drawn against the others: 0 never, 1 as often as another 1, 2 twice as often.');
    row.append(select, weight);
    row.append(rulesButton('×', `Remove ${what.toLowerCase()} ${index + 1}`, () => {
      rows.splice(index, 1);
    }, 'rules-mini-button rules-remove'));
    parent.append(row);
  }

  /**
   * Rebuild rule (owner, 2026-12-15): a section's advanced rules sit
   * behind ONE "more", the rule primitive's own fold (rule-control.js
   * bindMore) — a summary of what is inside, then the button, then the
   * rows. Closed by default and open at "+ pool", like every other fold;
   * what the person presses survives the panel's re-renders.
   */
  const rulesFoldOpen = new Map();
  function rulesFold(parent, key, summary, fill) {
    const head = document.createElement('div');
    head.className = 'rules-fold-head';
    const words = document.createElement('span');
    words.className = 'rules-fold-summary';
    words.textContent = summary;
    head.append(words);
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'rule-more';
    toggle.dataset.fold = key;
    head.append(toggle);
    const box = document.createElement('div');
    box.className = 'rules-rows rules-fold';
    box.id = `genre-rules-fold-${key}`;
    parent.append(head, box);
    fill(box);
    if (!page.ruleApi || typeof page.ruleApi.bindMore !== 'function') {
      toggle.hidden = true;
      box.hidden = false;
      return;
    }
    page.ruleApi.bindMore(toggle, box, {
      label: (open) => `${summary}: ${open ? 'fold away' : 'show'}`,
      open: rulesFoldOpen.has(key) ? rulesFoldOpen.get(key) : ruleLevel() === 'expert',
      onToggle: (open) => rulesFoldOpen.set(key, open),
    });
  }

  /** A bare numeral as a select: a stand-in swaps the degree, never the colour. */
  function numeralChip(value, title, onChange) {
    const select = document.createElement('select');
    select.className = 'rule-chip';
    describe(select, title);
    select.setAttribute('aria-label', title);
    for (const n of NUMERAL_CHOICES.includes(value) ? NUMERAL_CHOICES : [value, ...NUMERAL_CHOICES]) {
      const opt = document.createElement('option');
      opt.value = n;
      opt.textContent = n;
      select.append(opt);
    }
    select.value = value;
    select.addEventListener('change', () => {
      page.rulesModelDirty = true;
      onChange(select.value);
    });
    return select;
  }

  /** The mode stand-ins, one row per (mode, numeral): "in aeolian, II plays as iv". */
  function renderStandIns(box) {
    const m = page.rulesModel;
    if (m.chordsAs === 'written') {
      const unused = document.createElement('p');
      unused.className = 'hint rules-standins-unused';
      unused.textContent = 'Not used while chords are as written: every mode plays the same chords.';
      box.append(unused);
    }
    m.modeNumerals.forEach((entry, i) => {
      const row = document.createElement('div');
      row.className = 'rules-row rules-standin-row';
      const lead = document.createElement('span');
      lead.className = 'rules-arrow';
      lead.textContent = 'in';
      row.append(lead);
      const mode = document.createElement('select');
      mode.className = 'rule-chip';
      const modeTitle = `Stand-in ${i + 1}: the mode it applies in`;
      describe(mode, modeTitle);
      mode.setAttribute('aria-label', modeTitle);
      const modes = essenceChoices('modes');
      for (const v of modes.includes(entry.mode) ? modes : [entry.mode, ...modes]) {
        const opt = document.createElement('option');
        opt.value = v;
        opt.textContent = v;
        mode.append(opt);
      }
      mode.value = entry.mode;
      mode.addEventListener('change', () => { page.rulesModelDirty = true; entry.mode = mode.value; });
      row.append(mode);
      row.append(numeralChip(entry.from, `Stand-in ${i + 1}: the chord as written`, (v) => { entry.from = v; }));
      const as = document.createElement('span');
      as.className = 'rules-arrow';
      as.textContent = 'plays as';
      row.append(as);
      row.append(numeralChip(entry.to, `Stand-in ${i + 1}: what it plays as in that mode`, (v) => { entry.to = v; }));
      row.append(rulesButton('×', `Remove stand-in ${i + 1}`, () => {
        m.modeNumerals.splice(i, 1);
      }, 'rules-mini-button rules-remove'));
      box.append(row);
    });
    box.append(rulesButton('+ stand-in', 'Add a mode stand-in', () => {
      m.modeNumerals.push({ mode: m.modes[0]?.value || 'aeolian', from: 'II', to: 'iv' });
    }, 'secondary-button rules-add'));
  }

  const ARTICULATION_WORDS = { even: 'even', longShort: 'long-short', shortLong: 'short-long', holdOne: 'hold one' };
  /** The bass's articulations, from the engine's own table; a literal floor without one. */
  function articulationChoices() {
    const names = page.engineModule && page.engineModule.BASS_ARTICULATION_NAMES;
    return Array.isArray(names) && names.length ? [...names] : ['even', 'longShort', 'shortLong', 'holdOne'];
  }

  /** The bass's articulation set and its pocket. */
  function renderBassFeel(box) {
    const m = page.rulesModel;
    const choices = articulationChoices();
    m.articulation.forEach((name, i) => {
      const row = document.createElement('div');
      row.className = 'rules-row rules-articulation-row';
      const select = document.createElement('select');
      select.className = 'rule-chip';
      const title = `Bass articulation ${i + 1}`;
      describe(select, 'One of the note-length patterns the bass may play: even, long-short, short-long, or hold one (the first note held, the rest clipped). A set of only hold one and long-short makes the bass sparser.');
      select.setAttribute('aria-label', title);
      for (const v of choices.includes(name) ? choices : [name, ...choices]) {
        const opt = document.createElement('option');
        opt.value = v;
        opt.textContent = ARTICULATION_WORDS[v] || v;
        select.append(opt);
      }
      select.value = name;
      select.addEventListener('change', () => { page.rulesModelDirty = true; m.articulation[i] = select.value; });
      row.append(select);
      row.append(rulesButton('×', `Remove bass articulation ${i + 1}`, () => {
        m.articulation.splice(i, 1);
      }, 'rules-mini-button rules-remove'));
      box.append(row);
    });
    box.append(rulesButton('+ articulation', 'Add a bass articulation', () => {
      m.articulation.push(choices.find((c) => !m.articulation.includes(c)) || 'even');
    }, 'secondary-button rules-add'));
    const dials = document.createElement('div');
    dials.className = 'rules-dials';
    box.append(dials);
    rulesSpanDial(dials, 'essence.pocketMs', m.pocketMs, (pair) => { m.pocketMs = pair; }, {
      label: 'Pocket', live: () => (m.pocketMs ? (m.pocketMs[0] + m.pocketMs[1]) / 2 : null), min: 0, max: 40, step: 1, format: (v) => `${Math.round(v)} ms`,
      hint: 'How far the bass may sit behind the beat, in milliseconds: 0 is machine-tight, more lays it back. The middle of the span sets the bass\u2019s Timing spread.',
    });
  }

  /** "Chord loop as voiced", in words: what the Rules panel shows of it. */
  function hookRuleWords(rule) {
    if (!isPlainObject(rule)) return 'Loop rule: none \u2014 the loop moves as the Change dial says. Set one in the Chord editor; Save genre keeps it.';
    const n = Array.isArray(rule.pool) ? rule.pool.length : 0;
    const how = rule.chance === 0 ? 'held as voiced' : `${n} voicing${n === 1 ? '' : 's'} drawn by ${rule.order === 'order' ? 'order' : 'weight'}, at each ${rule.when || 'pass'}`;
    return `Loop rule: ${how}. Edit it in the Chord editor; Save genre keeps it.`;
  }

  /**
   * v0.0.319 (added-mode dim): what the modes on the panel do to the loops
   * on the panel, in words — "In dorian, vi falls on a diminished chord,
   * so it plays as IV." The compiler steers such a chord a third down when
   * no stand-in names it (genre-compiler.js steerNumeral); this is where
   * a person who adds a mode is told, and can write a stand-in instead.
   * Read from the working model, so it follows every edit before Apply.
   */
  function renderDiminishedWords() {
    const box = document.getElementById('genre-rules-modes-dim');
    const m = page.rulesModel;
    if (!box || !m) return;
    const standIns = {};
    for (const entry of m.modeNumerals || []) {
      if (!isPlainObject(standIns[entry.mode])) standIns[entry.mode] = {};
      standIns[entry.mode][entry.from] = entry.to;
    }
    const words = page.genreCompiler && typeof page.genreCompiler.diminishedChordWords === 'function'
      ? page.genreCompiler.diminishedChordWords({
        essence: {
          modes: (m.modes || []).map((r) => ({ value: r.value, weight: r.weight })),
          chordLanguage: {
            chordsAs: m.chordsAs,
            progressionGrammar: (m.progressionGrammar || [])
              .filter((row) => row.chords.length)
              .map((row) => ({ value: row.chords.join(' '), weight: row.weight })),
            substitutionRules: (m.substitutionRules || []).map((r) => ({ from: r.from, to: r.to, prob: r.prob })),
            modeNumerals: standIns,
          },
        },
      })
      : [];
    box.textContent = words.join(' ');
    box.hidden = !words.length;
  }

  /** v0.0.178: the essence sections of the panel. */
  function renderEssenceRules() {
    // The diminished-chord words follow every edit on the panel; a
    // control's own listener has updated the model by the time this runs.
    const rulesPanel = document.getElementById('genre-rules');
    if (rulesPanel && !rulesPanel.dataset.dimWords) {
      rulesPanel.dataset.dimWords = '1';
      rulesPanel.addEventListener('change', () => renderDiminishedWords());
    }
    const m = page.rulesModel;
    const tempo = document.getElementById('genre-rules-tempo-ui');
    if (tempo) {
      tempo.innerHTML = '';
      rulesRangeDial(tempo, 'bpm', {
        label: 'Tempo', live: () => engine.getParams().bpm, min: 20, max: 220, step: 1, format: (v) => `${Math.round(v)} bpm`,
        hint: 'The tempos this genre draws between. Drag sideways to widen the span; each new piece lands somewhere inside it.',
      });
      rulesRangeDial(tempo, 'swing', {
        label: 'Swing', live: () => engine.getParams().swing, min: 0, max: 1, step: 0.01, format: pctFormat, parse: pctParse,
        hint: 'How much the off-beats lean, drawn from inside the span: none is straight, a little is a lilt, a lot is a shuffle.',
      });
    }
    const lists = [
      ['genre-rules-metres-ui', 'timeSignatures', { choices: essenceChoices('timeSignatures'), labelOf: (v) => v, what: 'Time signature', add: '+ metre', fresh: '4/4' }],
      ['genre-rules-modes-ui', 'modes', { choices: essenceChoices('modes'), labelOf: (v) => v, what: 'Mode', add: '+ mode', fresh: 'aeolian' }],
      ['genre-rules-rhythm-ui', 'harmonicRhythm', { choices: essenceChoices('harmonicRhythm'), labelOf: rhythmLabel, what: 'Chord change rate', add: '+ rate', fresh: '2' }],
    ];
    lists.push(['genre-rules-arc-ui', 'energyArc', { choices: essenceChoices('energyArc'), labelOf: structureLabel, what: 'Structure', add: '+ structure', fresh: 'waves' }]);
    for (const [id, key, spec] of lists) {
      const box = document.getElementById(id);
      if (!box) continue;
      box.innerHTML = '';
      m[key].forEach((_, i) => weightedRow(box, m[key], i, spec));
      box.append(rulesButton(spec.add, `Add a ${spec.what.toLowerCase()}`, () => {
        const unused = spec.choices.find((c) => !m[key].some((r) => r.value === c));
        m[key].push({ value: unused || spec.fresh, weight: 1 });
      }, 'secondary-button rules-add'));
      // Rebuild rule: the mode stand-ins live with the modes they mend.
      const slot = key === 'modes' ? document.getElementById('genre-rules-modes-more') : null;
      if (slot) {
        slot.innerHTML = '';
        // v0.0.319: a mode that puts a written chord on its diminished
        // degree, said in words where the modes are (renderDiminishedWords).
        const dim = document.createElement('p');
        dim.id = 'genre-rules-modes-dim';
        dim.className = 'hint rules-dim-words';
        slot.append(dim);
        renderDiminishedWords();
        const n = m.modeNumerals.length;
        rulesFold(slot, 'standins', `Stand-ins: ${n ? `${n} chord${n === 1 ? '' : 's'} played differently in a mode` : 'none'}`, renderStandIns);
      }
    }
    // v0.0.179: colour, dissonance, density, hall — four dials.
    const colour = document.getElementById('genre-rules-colour-ui');
    if (colour) {
      colour.innerHTML = '';
      rulesSpanDial(colour, 'essence.extensionBias', spanOf(m.extensionBias), (pair) => { m.extensionBias = pair[0]; }, {
        label: 'Colour', min: 0, max: 1, step: 0.01, span: false, format: pctFormat, parse: pctParse,
        hint: 'How coloured the chords lean: plain triads at the left, sevenths and extensions at the right. It feeds the Complexity dial.',
      });
      rulesSpanDial(colour, 'essence.dissonanceRange', m.dissonanceRange, (pair) => { m.dissonanceRange = pair; }, {
        label: 'Dissonance', live: (r) => r.tracks.melody.dissonance, min: 0, max: 1, step: 0.01, format: pctFormat, parse: pctParse,
        hint: 'How far the tuned tracks may clash with the chord, drawn from inside the span: none stays sweet, more lets rubs in.',
      });
      rulesSpanDial(colour, 'essence.densityBias', spanOf(m.densityBias), (pair) => { m.densityBias = pair[0]; }, {
        label: 'Density', min: 0, max: 2, step: 0.01, span: false, format: (v) => `${Math.round(v * 100) / 100}×`,
        hint: 'How busy every rhythmic track is, as a multiplier: 1 is as the grooves say, less is sparser, more is busier.',
      });
      rulesSpanDial(colour, 'essence.reverbTail', spanOf(m.reverbTail), (pair) => { m.reverbTail = pair[0]; }, {
        label: 'Hall', min: 0, max: reverbTailMax(), step: 0.1, span: false, format: (v) => `${Math.round(v * 10) / 10} s`,
        hint: 'How long the shared reverb rings: a dry room at the left, a cathedral at the right.',
      });
    }
    // v0.0.179: the line-up, one row per built-in track.
    const lineup = document.getElementById('genre-rules-lineup-ui');
    if (lineup) {
      lineup.innerHTML = '';
      for (const id of TRACK_IDS_BUILTIN) {
        const spec = m.perTrack[id];
        const row = document.createElement('div');
        row.className = 'rules-row rules-lineup-row';
        row.dataset.track = id;
        row.setAttribute('role', 'group');
        row.setAttribute('aria-label', page.TRACK_LABELS[id] || id);
        const name = document.createElement('span');
        name.className = 'rules-lineup-name';
        name.textContent = page.TRACK_LABELS[id] || id;
        row.append(name);
        const state = document.createElement('select');
        state.className = 'rule-chip';
        state.setAttribute('aria-label', `${page.TRACK_LABELS[id] || id}: plays`);
        for (const [v, text] of [['', 'as the app decides'], ['off', 'Off'], ['auto', 'Auto'], ['on', 'On']]) {
          const opt = document.createElement('option');
          opt.value = v;
          opt.textContent = text;
          if ((spec.state || '') === v) opt.selected = true;
          state.append(opt);
        }
        state.addEventListener('change', () => { page.rulesModelDirty = true; spec.state = state.value || null; });
        describe(state, 'Whether this track plays in pieces drawn from these rules: Off never, Auto comes and goes, On always.');
        row.append(state);
        voiceRows(row, id, spec);
        const dials = document.createElement('div');
        dials.className = 'rules-dials';
        row.append(dials);
        rulesSpanDial(dials, `essence.perTrack.${id}.level`, spec.level, (pair) => { spec.level = pair; }, {
          label: 'Level', live: (r) => r.tracks[id].level, min: 0, max: 1, step: 0.01, format: pctFormat, parse: pctParse,
          hint: 'How loud this track sits in the mix, drawn from inside the span. Together the levels also set how loud the genre plays: the stock genres are levelled to within a few decibels of each other.',
        });
        rulesSpanDial(dials, `essence.perTrack.${id}.randomness`, spec.randomness, (pair) => { spec.randomness = pair; }, {
          label: 'Variation', live: (r) => r.tracks[id].randomness, min: 0, max: 1, step: 0.01, format: pctFormat, parse: pctParse,
          hint: 'How much this track re-rolls its own material, drawn from inside the span.',
        });
        // v0.0.198: the auto ladder (owner ruling 2026-09-25 — every such
        // decision is a visible, editable rule). No override shows the
        // registry's own floor value; editing it writes the perTrack
        // override. open question 50: unset, the compiler may lower it for a
        // piece whose arc never climbs that high (the hint says so, and
        // the lamp shows the live value).
        rulesSpanDial(dials, `essence.perTrack.${id}.autoThreshold`, spanOf(spec.autoThreshold ?? autoThresholdFloor(id)), (pair) => { spec.autoThreshold = pair[0]; }, {
          label: 'Joins at', min: 0, max: 1, step: 0.01, span: false, format: pctFormat, parse: pctParse,
          hint: 'The energy at which this track joins when it is on Auto and its Plays is at “by energy”: 0 is always, 1 is only at full energy. Left at its default, a piece that never builds this far brings the track in at its own peak instead (the lamp says where); set it, and it waits for exactly this.',
        });
        rulesSpanDial(dials, `essence.perTrack.${id}.plays`, spanOf(spec.plays ?? 0), (pair) => { spec.plays = pair[0]; }, {
          label: 'Plays', min: 0, max: 1, step: 0.01, span: false, format: (v) => (v ? pctFormat(v) : 'by energy'), parse: pctParse,
          hint: 'On Auto, how much of the piece this track plays once everyone has come in: 75 is three bars in four. It plays and rests in whole phrases, taking turns with the other tracks that have a share, so one tends to come in as another leaves. Turns, under Intro and ending, is how long each lasts. At 0 the piece\u2019s energy decides, and Joins at says where. Heard only on Auto.',
        });
        // 27.0 beta 5: the bars before the track may enter. No override shows
        // the staged turn every piece has (the pad first, the kit last).
        rulesSpanDial(dials, `essence.perTrack.${id}.entersAt`, spanOf(spec.entersAt ?? page.engineModule?.STAGE_BARS?.[id] ?? 0), (pair) => { spec.entersAt = pair[0]; }, {
          label: 'Enters', min: 0, max: 16, step: 1, span: false, format: entersText,
          hint: 'How many bars into the piece this track may first sound: 0 is at once. Left alone, a piece opens on the pad and the others follow a bar apart, the kit last, after 5. A track on Auto that has no Plays also waits for its Joins at. Steps you write yourself on a track that is On start at once.',
        });
        rulesSpanDial(dials, `essence.perTrack.${id}.sitsOut`, spanOf(spec.sitsOut ?? 0), (pair) => { spec.sitsOut = pair[0]; }, {
          label: 'Sits out', min: 0, max: 1, step: 0.01, span: false, format: pctFormat, parse: pctParse,
          hint: 'How many new pieces leave this track off: 0 is none, 100 is all. Each track is drawn by itself, but at least three always play, unless their dials are at 100. The tracks after it in the running order come in sooner, and you can switch it on whenever you like.',
        });
        // Rebuild gaps (v0.0.317): the track's share of the Density dial
        // above — only where the compiler reads one, so no dial here
        // claims a power it does not have.
        if (SHARE_TRACKS.includes(id)) {
          rulesSpanDial(dials, `essence.perTrack.${id}.densityScale`, spanOf(spec.densityScale ?? 1), (pair) => { spec.densityScale = pair[0]; }, {
            label: 'Share', min: 0, max: 2, step: 0.01, span: false, format: (v) => `${Math.round(v * 100) / 100}\u00d7`,
            hint: 'This track\u2019s share of the Density: 1 is as busy as the Density says, 0.5 half as busy, 2 twice. Only the arp, the melody and the texture take a share \u2014 the bass and the kit follow their grooves, and the pad has no rhythm of its own.',
          });
        }
        if (id === 'bass') {
          walkingDial(dials, 'walking', {
            label: 'Walk',
            hint: 'How often the bass walks: a note on every beat, stepping through the chord and arriving on the next one\u2019s root. 0 never, 100 every chord; between, each chord is walked or grooved by chance. A walked chord has every beat however low the Density. "more" below adds slides, skips, held notes, ghosts and triplets. Steps you write in the bass grid play instead.',
          });
        }
        if (id === 'pad') strumDial(dials);
        if (id === 'melody') {
          rulesSpanDial(dials, 'essence.perTrack.melody.restBars', spanOf(spec.restBars ?? 0), (pair) => { spec.restBars = Math.round(pair[0]); }, {
            label: 'Leaves free', min: 0, max: MELODY_FEEL.restBars, step: 1, span: false, format: (v) => (v ? `${v} of 4 bars` : 'none'),
            hint: 'How many bars at the end of every four the melody leaves for the rest of the band to answer in.',
          });
        }
        if (id === 'melody') {
          const form = document.createElement('input');
          form.type = 'text';
          form.className = 'rules-cell-text';
          form.id = 'genre-rules-phrase-form';
          form.maxLength = 8;
          form.placeholder = 'phrases: none';
          form.setAttribute('aria-label', 'The order of the melody\u2019s phrases');
          form.value = spec.phraseForm || '';
          describe(form, 'The order of the melody\u2019s phrases, a letter for every four bars, such as AAB. A says the melody\u2019s idea, the same letter says it again over the chords it meets, and a new letter, up to D, answers it. The last one comes home to the chord\u2019s own note. Empty, the melody works its idea over bar by bar, with no form.');
          form.addEventListener('change', () => { page.rulesModelDirty = true; spec.phraseForm = cleanPhraseForm(form.value) || ''; renderRulesUI(); });
          row.insertBefore(form, dials);
          rulesSpanDial(dials, 'essence.perTrack.melody.leansIn', spanOf(spec.leansIn ?? 0), (pair) => { spec.leansIn = pair[0]; }, {
            label: 'Leans in', min: 0, max: 1, step: 0.01, span: false, format: pctFormat, parse: pctParse,
            hint: 'How often a note of a melody in phrases is led into by a short one, the next note of its scale above or below. In a blues scale those are the blue third and the flat fifth, and each settles at once. Heard only where the phrases have an order, such as AAB.',
          });
        }
        if (id === 'melody' || id === 'bass') {
          const key = id === 'bass' ? 'walkingListens' : 'listens';
          rulesSpanDial(dials, `essence.perTrack.${id}.${key}`, spanOf(spec[key] ?? 0), (pair) => { spec[key] = pair[0]; }, {
            label: 'Listens', min: 0, max: 1, step: 0.01, span: false, format: pctFormat, parse: pctParse,
            hint: id === 'bass'
              ? 'How much the bass takes notice of the melody: it keeps out of the way while the melody plays, and plays up, with quick notes into the next beat, where the melody leaves a gap.'
              : 'How much the melody takes notice of the bass: it lands with the bass\u2019s beat, starts each new chord on one of its notes, and moves off a note that would grind against the bass.',
          });
        }
        if (id === 'melody') {
          rulesSpanDial(dials, 'essence.perTrack.melody.fromBass', spanOf(spec.fromBass ?? 0), (pair) => { spec.fromBass = pair[0]; }, {
            label: 'From the bass', min: 0, max: 1, step: 0.01, span: false, format: pctFormat, parse: pctParse,
            hint: 'How often the melody\u2019s idea is made from the bass\u2019s figure: its beats and its climb, or its way back down while the bass climbs. Above 0, every bar of the melody also starts on a note of its chord. A cell you write yourself plays as written.',
          });
        }
        lineup.append(row);
      }
    }
    // Rebuild gaps (v0.0.317): the Line-up's "more" — the melody's
    // opening cells and the arp's process, at genre level.
    const lineupMore = document.getElementById('genre-rules-lineup-more');
    if (lineupMore) {
      lineupMore.innerHTML = '';
      const n = m.motifs.length;
      rulesFold(lineupMore, 'motifs', `Melody opening cells: ${n ? `${n}, one drawn per piece` : 'none \u2014 the melody draws its own'}`, renderOpeningCells);
      rulesFold(lineupMore, 'process', `Arp process: ${arpProcessWords(m.process)}`, renderArpProcess);
      const { scaleCents } = m.perTrack.melody;
      rulesFold(lineupMore, 'scale', `Melody scale: ${scaleCents.length ? scaleCentsWords(scaleCents) : 'follows the chords'}`, renderMelodyScale);
      const stabs = m.perTrack.pad.stabs;
      rulesFold(lineupMore, 'stabs', `Chord rhythm: ${stabs.length ? `the pad strikes its chords in ${stabs.length === 1 ? 'one bar' : `${stabs.length} bars, in turn`}` : 'none, so the pad holds each chord'}`, renderChordRhythm);
      const stepping = TRACK_IDS_BUILTIN.filter((id) => m.perTrack[id].spreadSteps > 0);
      const spreadWords = stepping.map((id) => `${page.TRACK_LABELS[id]}, ${SPREAD_SHAPES.find(([value]) => value === (m.perTrack[id].spreadShape || ''))?.[2] ?? 'jump'} every ${m.perTrack[id].spreadSteps} bars`);
      rulesFold(lineupMore, 'steps', `Spreads: ${stepping.length ? spreadWords.join('; ') : 'every one drifts'}`, renderSpreadSteps);
      rulesFold(lineupMore, 'walking', 'Walking bass: a figure to keep to, slides, skips and a player\u2019s own turns, where Walk is above 0', renderWalkingBass);
      const { pattern, patternNotes } = m.perTrack.bass;
      rulesFold(lineupMore, 'pattern', `Bass pattern: ${pattern > 0 ? `one bar of sixteenths, ${Math.max(1, Math.round((patternNotes ?? 0) * 16))} of them sounding, that comes round again` : 'none, so the bass plays its groove'}`, renderBassPattern);
    }
    // The mood, beside Save genre: where the picker groups the genre.
    const mood = document.getElementById('genre-rules-mood');
    if (mood) {
      mood.innerHTML = '';
      for (const entry of [...MOODS, OTHER_MOOD]) {
        const opt = document.createElement('option');
        opt.value = entry.cluster === null ? '' : String(entry.cluster);
        opt.textContent = `Mood: ${entry.label}`;
        mood.append(opt);
      }
      mood.value = Number.isFinite(m.cluster) && MOODS.some((entry) => entry.cluster === m.cluster) ? String(m.cluster) : '';
      if (!mood.dataset.bound) {
        mood.dataset.bound = '1';
        mood.addEventListener('change', () => {
          if (!page.rulesModel) return;
          page.rulesModelDirty = true;
          page.rulesModel.cluster = mood.value ? Number(mood.value) : null;
        });
        describe(mood, 'Where the genre picker groups this genre among your favourites: Calm, Groove, Drive or Other. It does not change the sound. Save genre keeps it.');
      }
    }
  }

  /** What a track's spreads do in the bars they are given: the value, the choice, and the words of the fold. */
  const SPREAD_SHAPES = [['', 'jump at the end', 'jump'], ['rise', 'climb, then start again', 'climb'], ['fall', 'fall, then start again', 'fall'], ['swell', 'climb, then come back', 'climb and come back'], ['cycle', 'go round like a wave', 'go round']];

  /** How long each track's spreads take, and what they do, instead of drifting. */
  function renderSpreadSteps(box) {
    const dials = document.createElement('div');
    dials.className = 'rules-row';
    for (const id of TRACK_IDS_BUILTIN) {
      const spec = page.rulesModel.perTrack[id];
      const shape = document.createElement('select');
      rulesSpanDial(dials, `essence.perTrack.${id}.spreadSteps`, spanOf(spec.spreadSteps ?? 0), (pair) => { spec.spreadSteps = Math.round(pair[0]); shape.hidden = !(spec.spreadSteps > 0); }, {
        label: page.TRACK_LABELS[id], min: 0, max: 32, step: 1, span: false, format: (v) => (v ? `${v} bar${v === 1 ? '' : 's'}` : 'drifts'),
        hint: 'How many bars this track\u2019s spread dials take. They stand still that long and then jump to a new value from anywhere in their spread, unless the list beside this says they climb, fall or come back. At 0 they drift gently instead.',
      });
      shape.className = 'rule-chip';
      shape.id = `genre-rules-spread-shape-${id}`;
      shape.hidden = !(spec.spreadSteps > 0);
      const title = `${page.TRACK_LABELS[id]}: what its spreads do in those bars`;
      shape.setAttribute('aria-label', title);
      for (const [value, words] of SPREAD_SHAPES) {
        const opt = document.createElement('option');
        opt.value = value;
        opt.textContent = words;
        shape.append(opt);
      }
      shape.value = spec.spreadShape || '';
      describe(shape, `${title}. Every dial of the track that has a spread goes together, so a cutoff, a resonance and a decay open at once.`);
      shape.addEventListener('change', () => {
        page.rulesModelDirty = true;
        spec.spreadShape = shape.value || null;
        renderRulesUI();
      });
      dials.append(shape);
    }
    box.append(dials);
  }

  /** One of the walking bass's dials: a plain chance, unset shown as 0. */
  function walkingDial(parent, key, { label, hint }) {
    const bass = page.rulesModel.perTrack.bass;
    rulesSpanDial(parent, `essence.perTrack.bass.${key}`, spanOf(bass[key] ?? 0), (pair) => { bass[key] = pair[0]; }, {
      label, min: 0, max: 1, step: 0.01, span: false, format: pctFormat, parse: pctParse, hint,
    });
  }

  /** The scale the melody is sung in: a named one, or any list of cents. */
  function renderMelodyScale(box) {
    const melody = page.rulesModel.perTrack.melody;
    const row = document.createElement('div');
    row.className = 'rules-row';
    const select = document.createElement('select');
    select.className = 'rule-chip';
    select.id = 'genre-rules-melody-scale';
    select.setAttribute('aria-label', 'Melody scale');
    const named = MELODY_SCALES.find((s) => s.cents.join() === melody.scaleCents.join());
    for (const [value, words] of [['', 'Follows the chords'], ...MELODY_SCALES.map((s) => [s.id, s.label]), ...(melody.scaleCents.length && !named ? [['own', 'Your own']] : [])]) {
      const opt = document.createElement('option');
      opt.value = value;
      opt.textContent = words;
      select.append(opt);
    }
    select.value = named ? named.id : melody.scaleCents.length ? 'own' : '';
    describe(select, 'The notes the melody is sung on. Following the chords, it changes with each one. In a scale of its own it stays in that scale from the key note while the chords move under it, and its notes may lie between the piano keys, as a blues singer\u2019s do.');
    const cents = document.createElement('input');
    cents.type = 'text';
    cents.className = 'rules-cell-text';
    cents.id = 'genre-rules-melody-cents';
    cents.setAttribute('aria-label', 'The melody scale in cents above the key note');
    cents.placeholder = 'or your own, in cents: 0 319 498 702';
    cents.value = melody.scaleCents.join(' ');
    describe(cents, 'The scale as cents above the key note, 0 to 1199, with spaces between. A hundred cents is one piano key, so 350 is halfway between a minor and a major third. Two notes or more.');
    const set = (list) => {
      page.rulesModelDirty = true;
      melody.scaleCents = list;
      renderRulesUI();
    };
    select.addEventListener('change', () => {
      if (select.value !== 'own') set((MELODY_SCALES.find((s) => s.id === select.value)?.cents || []).slice());
    });
    cents.addEventListener('change', () => {
      set(cleanScaleCents(cents.value.split(/[\s,]+/).filter(Boolean).map(Number)) || []);
    });
    row.append(select, cents);
    box.append(row);
  }

  /** The pad's chord rhythm: a row of steps for each bar, played in turn. */
  function renderChordRhythm(box) {
    const { stabs } = page.rulesModel.perTrack.pad;
    stabs.forEach((mask, i) => {
      const row = document.createElement('div');
      row.className = 'rules-row rules-stab-row';
      row.append(maskStrip(mask, `Chord rhythm, bar ${i + 1}`, (at) => { stabs[i] = toggleMaskAt(mask, at); }));
      row.append(rulesButton('\u00d7', `Remove bar ${i + 1} of the chord rhythm`, () => { stabs.splice(i, 1); }, 'rules-mini-button rules-remove'));
      box.append(row);
    });
    if (stabs.length < STABS_MAX) {
      box.append(rulesButton('+ bar', 'Add a bar to the chord rhythm: the pad strikes the chord, short, on each step you press', () => {
        stabs.push('x-------x-------');
      }, 'secondary-button rules-add'));
    }
  }

  /** How far apart the notes of a chord are struck. */
  function strumDial(dials) {
    const { pad } = page.rulesModel.perTrack;
    rulesSpanDial(dials, 'essence.perTrack.pad.strum', spanOf(pad.strum ?? 0), (pair) => { pad.strum = Math.round(pair[0]); }, {
      label: 'Strum', min: 0, max: PAD_FEEL.strum, step: 1, span: false, format: (v) => (v ? `${v} ms` : 'together'),
      hint: 'The time between one note of a chord and the next, as a hand crosses the strings: 0 strikes them together, 15 is brisk, 50 is slow. In a chord rhythm the strikes off the beat are strummed the other way.',
    });
  }

  /** What the walked chords do beyond a note a beat. */
  function renderWalkingBass(box) {
    const dials = document.createElement('div');
    dials.className = 'rules-dials';
    box.append(dials);
    walkingDial(dials, 'walkingFigure', {
      label: 'Figure',
      hint: 'How often a walked bar keeps to the figure: a shape through the notes of the chord, made once for each piece, that moves with the chords, comes down again in a chord\u2019s second bar, and has its own short notes, as many as Skips asks for. The other bars go their own way, most of them the last of each four. At 0 every bar does. Heard only where the bass walks.',
    });
    walkingDial(dials, 'walkingSlide', {
      label: 'Slide in',
      hint: 'How often a walked chord\u2019s last beat is a semitone away from the next root. Otherwise it comes from a step of the scale, or from that root\u2019s fifth. Heard only where the bass walks.',
    });
    walkingDial(dials, 'walkingSkips', {
      label: 'Skips',
      hint: 'How often a walked beat gains a short, quiet note just before it, swung as far as the Swing says. Heard only where the bass walks.',
    });
    walkingDial(dials, 'walkingHolds', {
      label: 'Holds',
      hint: 'How often a pair of beats is one long note, so the line breathes. The note leading into a new chord is never held. Heard only where the bass walks.',
    });
    walkingDial(dials, 'walkingGhosts', {
      label: 'Ghosts',
      hint: 'How often a beat is followed by a quiet, damped pluck of the same note. Heard only where the bass walks.',
    });
    walkingDial(dials, 'walkingTriplets', {
      label: 'Triplets',
      hint: 'How often two quick notes run from one beat into the next. A Swing near 66 makes them even triplets. Heard only where the bass walks.',
    });
  }

  /** What the bass pattern is made of. */
  function renderBassPattern(box) {
    const dials = document.createElement('div');
    dials.className = 'rules-dials';
    box.append(dials);
    for (const [key, label, hint] of [
      ['pattern', 'Pattern', 'How much of the piece the bass plays a pattern: one bar of sixteenths, made once for each piece, that comes round again and again. It takes the place of the bass\u2019s groove. At 0 there is none.'],
      ['patternNotes', 'Notes', 'How many of the sixteen steps sound. The rest are silent. The first always sounds, on the chord\u2019s root.'],
      ['patternOctaves', 'Octave jumps', 'How many of the notes after the first jump up an octave.'],
      ['patternColour', 'Colour', 'How many are neither the root nor its octave. A pattern has two such notes, from the scale, and the darker are the likelier: a flat second, a minor third, a flat seventh.'],
      ['patternAccents', 'Accents', 'How many are played hard. What that does besides being louder is the voice\u2019s own: Squelch has an Accent dial.'],
      ['patternSlides', 'Slides', 'How many run into the next note without a gap, bending to its pitch. Glide, in the bass\u2019s own panel, is how long the bend takes.'],
      ['patternChanges', 'Changes', 'The chance, every four bars, that a step or two of the pattern is different from then on. At 0 it never changes.'],
    ]) walkingDial(dials, key, { label, hint });
  }

  /** The arp's process, in words. */
  function arpProcessWords(p) {
    const parts = [];
    if (p.figure) parts.push(`one figure, in ${p.figure.rate}s`);
    if (p.phase[1] > 0) parts.push(`phase ${[...new Set(p.phase)].map(arpPhaseFormat).join(' to ')}`);
    if (p.gate) parts.push(`gate ${[...new Set(p.gate)].map(pctFormat).join(' to ')}`);
    if (p.every >= 1) parts.push(`additive ${arpAdditiveFormat(p.every)}${p.mode === 'grow-shrink' ? ', then back' : ''}`);
    return parts.length ? parts.join('; ') : 'none';
  }

  /**
   * Rebuild gaps (v0.0.317): the melody's opening cells, one row each — the
   * Motif rule's own notation ("rising · 0 2 4": the shape, then the steps
   * up or down the scale from the chord's root), with the beats each note
   * starts on and how long it lasts. One is drawn per piece.
   */
  function renderOpeningCells(box) {
    const m = page.rulesModel;
    m.motifs.forEach((cell, i) => {
      const row = document.createElement('div');
      row.className = 'rules-row rules-cell-row';
      const shape = document.createElement('select');
      shape.className = 'rule-chip';
      const shapeTitle = `Opening cell ${i + 1}: shape`;
      shape.setAttribute('aria-label', shapeTitle);
      describe(shape, 'The cell\u2019s shape, as the Motif rule names it: rising, falling, arched, dipping or your own. The steps beside it are what plays.');
      const shapes = Object.keys(MOTIF_SHAPE_WORDS);
      for (const v of !cell.shape || shapes.includes(cell.shape) ? shapes : [cell.shape, ...shapes]) {
        const opt = document.createElement('option');
        opt.value = v;
        opt.textContent = MOTIF_SHAPE_WORDS[v] || v;
        shape.append(opt);
      }
      shape.value = cell.shape || 'own';
      shape.addEventListener('change', () => { page.rulesModelDirty = true; cell.shape = shape.value; });
      row.append(shape);
      const fields = [
        ['steps', 'steps', 'The notes, as steps up (or down, with a minus) the scale from the chord\u2019s root: 0 is the root, 2 a third up, 4 a fifth. Separate them with spaces.'],
        ['beats', 'at beats', 'The beat each note starts on, counted from 0 at the start of the bar: 0.5 is the off-beat of the first beat. One per step.'],
        ['lengths', 'lasting', 'How long each note lasts, in beats: 0.25 is a sixteenth, 1 a whole beat. One per step.'],
      ];
      for (const [key, word, hint] of fields) {
        const lead = document.createElement('span');
        lead.className = 'rules-arrow';
        lead.textContent = word;
        row.append(lead);
        const input = document.createElement('input');
        input.type = 'text';
        input.className = 'rules-cell-text';
        input.value = cell[key];
        input.setAttribute('aria-label', `Opening cell ${i + 1}: ${word}`);
        input.dataset.cellField = key;
        describe(input, hint);
        input.addEventListener('change', () => { page.rulesModelDirty = true; cell[key] = input.value; });
        row.append(input);
      }
      row.append(rulesButton('\u00d7', `Remove opening cell ${i + 1}`, () => {
        m.motifs.splice(i, 1);
      }, 'rules-mini-button rules-remove'));
      box.append(row);
    });
    box.append(rulesButton('+ cell', 'Add an opening cell', () => {
      m.motifs.push({ shape: 'own', steps: '0 2 4', beats: '0 1 2', lengths: '1 1 1' });
    }, 'secondary-button rules-add'));
  }

  /**
   * Rebuild gaps (v0.0.317): the arp's process at genre level — the arp
   * editor's own Phase and Additive dials and Shape, in its own words.
   * Every piece drawn from these rules starts with the process running.
   */
  function renderArpFigure(box) {
    const { process } = page.rulesModel;
    const { figure } = process;
    if (!figure) {
      box.append(rulesButton('+ figure', 'Give the arp one figure to play throughout, in place of the ones it makes up', () => {
        process.figure = { rate: '1/8', pattern: 'up', octaves: 1, steps: 'xxxxxxxx' };
      }, 'secondary-button rules-add'));
      return;
    }
    const row = document.createElement('div');
    row.className = 'rules-row rules-figure-row';
    const pick = (key, label, choices, hint) => {
      const select = document.createElement('select');
      select.className = 'rule-chip';
      select.dataset.figure = key;
      select.setAttribute('aria-label', `Arp figure: ${label}`);
      describe(select, hint);
      for (const [value, text] of choices) {
        const opt = document.createElement('option');
        opt.value = value;
        opt.textContent = text;
        select.append(opt);
      }
      select.value = String(figure[key]);
      select.addEventListener('change', () => { page.rulesModelDirty = true; figure[key] = key === 'octaves' ? Number(select.value) : select.value; renderRulesUI(); });
      row.append(select);
    };
    pick('rate', 'rate', [['1/4', '1/4'], ['1/8', '1/8'], ['1/16', '1/16'], ['1/8T', '1/8 triplets']], 'How long each step of the figure is.');
    pick('pattern', 'direction', [['up', 'Up'], ['down', 'Down'], ['updown', 'Up and down'], ['random', 'Random']], 'The order the figure takes the chord\u2019s notes in.');
    pick('octaves', 'octaves', [['1', '1 octave'], ['2', '2 octaves'], ['3', '3 octaves']], 'How many octaves the chord\u2019s notes are spread over.');
    row.append(rulesButton('\u00d7', 'Remove the arp figure, so the arp makes up its own', () => { process.figure = null; }, 'rules-mini-button rules-remove'));
    const steps = document.createElement('div');
    steps.className = 'rules-row rules-figure-row';
    steps.append(maskStrip(figure.steps, 'Arp figure steps', (at) => { figure.steps = toggleMaskAt(figure.steps, at); }));
    if (figure.steps.length > 1) steps.append(rulesButton('\u2212', 'Take the last step off the figure', () => { figure.steps = figure.steps.slice(0, -1); }, 'rules-mini-button'));
    if (figure.steps.length < 16) steps.append(rulesButton('+', 'Add a step to the figure', () => { figure.steps += 'x'; }, 'rules-mini-button'));
    box.append(row, steps);
  }

  function renderArpProcess(box) {
    const m = page.rulesModel;
    const dials = document.createElement('div');
    dials.className = 'rules-dials';
    box.append(dials);
    rulesSpanDial(dials, 'essence.process.arpPhase', m.process.phase, (pair) => { m.process.phase = pair; }, {
      label: 'Phase', live: (r) => r.tracks.arp.now.phase, min: 0, max: ARP_PHASE_MAX, step: 0.1, format: arpPhaseFormat, hint: arpPhaseHint(false),
    });
    rulesSpanDial(dials, 'essence.process.arpGate', m.process.gate ?? spanOf(0.6), (pair) => { m.process.gate = pair; }, {
      label: 'Gate', live: (r) => r.tracks.arp.now.gate, min: 0.1, max: 1, step: 0.01, format: pctFormat, parse: pctParse,
      hint: 'How long each note of the arp lasts, as a share of its step: low is clipped, high runs the notes together. A spread lets it change as the piece goes on.',
    });
    let shapeRow = null;
    rulesSpanDial(dials, 'essence.process.arpAdditive', spanOf(m.process.every), (pair) => {
      m.process.every = Math.round(pair[0]);
      if (shapeRow) shapeRow.hidden = !(m.process.every >= 1);
    }, {
      label: 'Additive', min: 0, max: ARP_ADDITIVE_MAX, step: 1, span: false, format: arpAdditiveFormat, hint: arpAdditiveHint(false), refused: ARP_ADDITIVE_REFUSED,
    });
    shapeRow = document.createElement('div');
    shapeRow.className = 'rules-row';
    const lead = document.createElement('span');
    lead.className = 'rules-arrow';
    lead.textContent = 'Shape';
    const shape = document.createElement('select');
    shape.className = 'rule-chip';
    shape.setAttribute('aria-label', 'Arp process: additive shape');
    for (const [v, text] of ARP_ADDITIVE_MODES) {
      const opt = document.createElement('option');
      opt.value = v;
      opt.textContent = text;
      shape.append(opt);
    }
    shape.value = m.process.mode === 'grow-shrink' ? 'grow-shrink' : 'grow';
    describe(shape, ARP_ADDITIVE_SHAPE_HINT);
    shape.addEventListener('change', () => { page.rulesModelDirty = true; m.process.mode = shape.value; });
    shapeRow.append(lead, shape);
    shapeRow.hidden = !(m.process.every >= 1);
    box.append(shapeRow);
    renderArpFigure(box);
  }
  /** This track's floor default on the auto ladder, from the engine's own table. */
  function autoThresholdFloor(id) {
    const table = page.engineModule && page.engineModule.AUTO_THRESHOLDS;
    return table && Number.isFinite(table[id]) ? table[id] : 0;
  }
  /** The longest tail the engine's own gate keeps: the Hall dial's top. */
  function reverbTailMax() {
    const gate = page.engineModule && page.engineModule.sanitiseParams;
    const top = gate ? gate({ reverbTail: 1e9 }).reverbTail : null;
    return Number.isFinite(top) && top > 0 ? top : 6;
  }
  const STRUCTURE_WORDS = { auto: 'let the app decide', drone: 'drone', waves: 'waves', build: 'build', abab: 'A B A B', journey: 'journey' };
  const structureLabel = (v) => STRUCTURE_WORDS[v] || v;

  function rulesButton(label, title, onClick, className = 'rules-mini-button') {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = className;
    b.textContent = label;
    if (title) {
      describe(b, title);
      b.setAttribute('aria-label', title);
    }
    b.addEventListener('click', () => {
      page.rulesModelDirty = true;
      onClick();
      renderRulesUI();
    });
    return b;
  }

  /** A chord as a compact select — native, so keyboard and touch both
   * work for free. The remove entry keeps a chord deletable without a
   * second button per chip. */
  function chordChip(value, title, onChange, removable) {
    const select = document.createElement('select');
    select.className = 'rule-chip';
    if (title) {
      describe(select, title);
      select.setAttribute('aria-label', title);
    }
    if (removable) {
      const opt = document.createElement('option');
      opt.value = '__remove';
      opt.textContent = '× remove';
      select.append(opt);
    }
    for (const token of chordChoices(value)) {
      const opt = document.createElement('option');
      opt.value = token;
      opt.textContent = token;
      select.append(opt);
    }
    select.value = value;
    select.addEventListener('change', () => {
      page.rulesModelDirty = true;
      onChange(select.value === '__remove' ? null : select.value);
      renderRulesUI();
    });
    return select;
  }

  const ACCIDENTAL_WORDS = { '': 'no accidental', b: 'flat', '#': 'sharp' };
  /**
   * A chord as written, chosen in its three parts: accidental, numeral (whose
   * case is major or minor) and colour. A combination that is not a chord stays
   * as chosen and the check says why. The numeral keeps the plain chip's class,
   * value and remove entry.
   */
  function writtenChip(value, title, onChange, removable) {
    const parts = splitWrittenChord(value);
    // Nothing to take apart ("H7", from a file): the plain chip shows it whole.
    if (!parts) return chordChip(value, title, onChange, removable);
    const { accidental, numeral, minor, suffix } = parts;
    const box = document.createElement('span');
    box.className = 'rule-written';
    const part = (className, name, now, options, write) => {
      const select = document.createElement('select');
      select.className = className;
      describe(select, `${title}: ${name}`);
      select.setAttribute('aria-label', `${title}: ${name}`);
      for (const [v, text] of options) {
        const opt = document.createElement('option');
        opt.value = v;
        opt.textContent = text;
        select.append(opt);
      }
      select.value = now;
      select.addEventListener('change', () => {
        page.rulesModelDirty = true;
        onChange(write(select.value));
        renderRulesUI();
      });
      box.append(select);
    };
    part('rule-part rule-accidental', 'flat or sharp', accidental, WRITTEN_ACCIDENTALS
      .map((v) => [v, v === 'b' ? '\u266d' : v === '#' ? '\u266f' : '\u266e']), (v) => v + numeral + suffix);
    part('rule-chip', 'numeral, capitals major and small letters minor', numeral, [
      ...(removable ? [['__remove', '\u00d7 remove']] : []), ...NUMERAL_CHOICES.map((n) => [n, n]),
    ], (v) => (v === '__remove' ? null : accidental + v + suffix));
    const plays = (v) => parseWrittenChord(numeral + v);
    part('rule-part rule-quality', 'colour', suffix, WRITTEN_SUFFIXES
      .concat(WRITTEN_SUFFIXES.includes(suffix) ? [] : [suffix])
      .filter((v) => v === suffix || plays(v))
      .map((v) => [v, v || (minor ? 'minor' : 'major')]), (v) => accidental + numeral + v);
    for (const opt of box.querySelectorAll('.rule-accidental option')) {
      opt.setAttribute('aria-label', ACCIDENTAL_WORDS[opt.value]);
    }
    return box;
  }

  /** How the chords are read: from the scale, or as written. */
  function renderChordsAs() {
    const select = document.getElementById('genre-rules-chords-as');
    if (!select) return;
    select.value = page.rulesModel.chordsAs;
    if (select.dataset.bound) return;
    select.dataset.bound = '1';
    const slot = document.getElementById('genre-rules-chords-as-info');
    if (slot) infoButton(slot, 'how chords are read', 'From the scale: a numeral is a step of the scale in play, and the scale decides whether it sounds major or minor. VI7 in a major key is a minor chord, and the same loop changes colour with the mode. As written: each chord sounds as its symbol says, in the key or out of it, and the bass, melody, arp and other tracks follow its notes. Pick each chord in three parts: a flat or sharp if it has one, the numeral (capital for a major chord, small for a minor one; they count the major scale whatever the mode, so \u266dVI is always eight semitones above the home note), and its colour. The modes\u2019 stand-ins and the swap for a diminished chord do not apply, Energy does not widen the chords, and a progression may hold sixteen. A written genre can also make its chords from a song form instead of loops. Changing this does not rewrite your progressions, so check them after.');
    describe(select, 'From the scale: a numeral is a step of the scale, which decides major or minor. As written: a chord sounds as its symbol says, so bII7 and VI7b9 play outside the key.');
    select.addEventListener('change', () => {
      page.rulesModelDirty = true;
      page.rulesModel.chordsAs = chordsAsOf(select.value);
      renderRulesUI();
    });
    const from = document.getElementById('genre-rules-chords-from');
    if (!from) return;
    describe(from, 'Chord loops: a piece draws one loop and keeps coming back to it. A song form: you set the bars, such as a 12-bar blues, and a few rules make different chords for them each time round.');
    from.addEventListener('change', () => {
      page.rulesModelDirty = true;
      page.rulesModel.songForm = from.value === 'form';
      if (page.rulesModel.songForm) page.rulesModel.changes ??= structuredClone(CHANGE_STARTS.blues);
      renderRulesUI();
    });
  }

  // -- a song form (chord-changes.js) ------------------------------------------

  /** Whether the chords are made from the song form: only written chords can be. */
  const formInUse = (m) => m.chordsAs === 'written' && m.songForm && Boolean(m.changes);

  const RULE_DIALS = {
    plagal: ['To the IV', 'How often a plain chord gives its second half to the chord a fourth above it: C becomes C, F.'],
    prepare: ['Lead-ins', 'How often a chord is led into by the seventh chord a fifth above it. Each lead-in may get one of its own, working backwards: before G7 comes D7, before that A7.'],
    minor: ['Minor lead', 'How often a lead-in is minor: Dm7 before G7 rather than D7. It only acts on Lead-ins. The one before a minor lead-in is always a dominant.'],
    tritone: ['Slide in', 'How often a seventh chord that leads a fifth down is swapped for the one a semitone above where it is going: Db7 to C in place of G7 to C.'],
    passing: ['Passing', 'How often a diminished chord fills the step up between a chord and the one a tone above it: C, C#dim7, Dm7.'],
    climb: ['Climb', 'How often the end of a long plain major chord climbs through the two chords above it: C, Dm7, Em7.'],
  };

  const FORM_INFO = [
    'You write the plain chords and how many bars each lasts, in up to four parts, and the order the parts are played in. The app then changes those chords by the six rules, so every time round is different and always fills the same bars. No AI: each rule is a throw of the dice at the odds you set, and at 0% it never happens.',
    ...CHANGE_RULES.map((id) => `${RULE_DIALS[id][0]}. ${RULE_DIALS[id][1]}`),
    'A chord with a seventh leads somewhere, so To the IV leaves it alone. The rules look only inside one part, and a part that comes back in the same time round has the same chords again.',
    'Chord length, chord change rate and Loop chance do not apply to a song form. A change of section or of key does not cut it short, and in Jam it goes on counting while the band follows you, so the band rejoins it where it would be by then.',
    'The rules are from Mark Steedman\u2019s grammar for jazz chord sequences (1984).',
  ].join('\n\n');

  /** A plain select: `options` as [value, words]. */
  function formSelect(className, title, options, value, onChange) {
    const select = document.createElement('select');
    select.className = className;
    describe(select, title);
    select.setAttribute('aria-label', title);
    for (const [v, words] of options) {
      const opt = document.createElement('option');
      opt.value = String(v);
      opt.textContent = words;
      select.append(opt);
    }
    select.value = String(value);
    select.addEventListener('change', () => {
      page.rulesModelDirty = true;
      onChange(select.value);
      renderRulesUI();
    });
    return select;
  }

  const barsText = (bars) => `${bars === 0.5 ? '' : Math.floor(bars)}${bars % 1 ? '\u00bd' : ''}`;
  const BAR_LENGTHS = Array.from({ length: CHANGE_CHORD_BARS_MAX * 2 }, (_, i) => (i + 1) / 2)
    .map((bars) => [bars, `${barsText(bars)} ${bars > 1 ? 'bars' : 'bar'}`]);

  /** How the piece opens, and ends when it is told to finish (ending.js). */
  function renderEnding() {
    const box = document.getElementById('genre-rules-ending-ui');
    if (!box) return;
    const m = page.rulesModel;
    const { ending } = m;
    box.innerHTML = '';
    const bars = (id, words, value, hint, set) => {
      const chords = document.createElement('input');
      chords.type = 'text';
      chords.className = 'rules-cell-text';
      chords.id = id;
      chords.style.width = 'min(100%, 260px)';
      chords.setAttribute('aria-label', words);
      chords.placeholder = `${id.split('-').pop()}: none`;
      chords.value = value;
      describe(chords, hint);
      chords.addEventListener('change', () => {
        page.rulesModelDirty = true;
        set(chords.value.trim());
        renderRulesUI();
      });
      return chords;
    };
    const intro = bars('genre-rules-intro', 'The chords a piece opens on', m.intro, 'Bars played once, before the piece\u2019s own chords begin, such as V7 | IV7 | I7 IV7 | I7 V7. Write | between bars; the chords in a bar share it evenly. Each row of the Line-up has an Enters dial, which says when that player joins in.', (text) => { m.intro = text; });
    const chords = bars('genre-rules-ending', 'The chords a piece ends on', ending.chords, 'The last bars, played when you press Finish. Write | between bars; the chords in a bar share it evenly. The last bar is one chord, and everyone playing lands on it together. Left empty, the piece closes on its home chord at the next bar.', (text) => { ending.chords = text; });
    const row = document.createElement('div');
    row.className = 'rules-row';
    row.append(intro, chords);
    const dials = document.createElement('div');
    dials.className = 'rules-dials';
    box.append(row, dials);
    rulesSpanDial(dials, 'essence.ending.slows', spanOf(ending.slows), (pair) => { ending.slows = pair[0]; }, {
      label: 'Slows', min: 0, max: ENDING_SLOWS_MAX, step: 0.01, span: false, format: pctFormat, parse: pctParse,
      hint: 'How much the band slows down over the bar before the last chord. It needs an ending written beside it.',
    });
    const { loosens } = m;
    rulesSpanDial(dials, 'essence.loosens.from', spanOf(loosens.from), (pair) => { loosens.from = pair[0]; }, {
      label: 'Opens at', min: 0, max: 1, step: 0.01, span: false, format: pctFormat, parse: pctParse,
      hint: 'How much of its randomness a piece starts with. At 100 all of it, from the first bar. Lower, the bass keeps to its figure, the melody to its opening idea and the drums to one pattern, with few extra notes, and the piece loosens up from there.',
    });
    rulesSpanDial(dials, 'essence.loosens.bars', spanOf(loosens.bars), (pair) => { loosens.bars = Math.round(pair[0]); }, {
      label: 'Loose after', min: 0, max: LOOSENS_BARS_MAX, step: 1, span: false, format: (v) => `${v} bar${v === 1 ? '' : 's'}`,
      hint: 'How many bars after its last track has come in a piece reaches all of its randomness. It rises slowly at first. Heard only where Opens at is below 100.',
    });
    rulesSpanDial(dials, 'essence.turns', [m.turns.min, m.turns.max], (pair) => { [m.turns.min, m.turns.max] = pair.map(Math.round); }, {
      label: 'Turns', min: 4, max: 32, step: 4, format: (v) => `${v} bars`,
      hint: 'How long the tracks that take turns play or rest before the players change, in phrases of four bars. A turn never runs past the end of the chord loop. Which tracks take turns, and how much each plays, is Plays, on their rows in the Line-up.',
    });
  }

  function renderSongForm() {
    const m = page.rulesModel;
    const used = formInUse(m);
    const from = document.getElementById('genre-rules-chords-from');
    if (from) {
      from.hidden = m.chordsAs !== 'written';
      from.value = m.songForm ? 'form' : 'loops';
    }
    const box = document.getElementById('genre-rules-form-ui');
    if (!box) return;
    box.hidden = !used;
    box.innerHTML = '';
    // The loops and swaps are kept, and are not what plays.
    for (const id of ['genre-rules-progressions-ui', 'genre-rules-progressions-more', 'genre-rules-subs-ui', 'genre-rules-subs-label']) {
      const el = document.getElementById(id);
      if (el) el.hidden = used;
    }
    if (!used) return;
    const form = m.changes;
    const line = (...items) => {
      const row = document.createElement('div');
      row.className = 'rules-row';
      row.append(...items);
      box.append(row);
      return row;
    };
    const say = (text, className = 'hint') => {
      const el = document.createElement('span');
      el.className = className;
      el.textContent = text;
      return el;
    };
    const start = (label, id) => rulesButton(label, 'Replaces the parts, the order and the rules below.', () => {
      m.changes = structuredClone(CHANGE_STARTS[id]);
    }, 'secondary-button rules-add');
    infoButton(line(start('Start from a 12-bar blues', 'blues'), start('Start from a 32-bar AABA', 'aaba')), 'a song form', FORM_INFO);
    for (const id of CHANGE_PARTS.filter((part) => form.parts[part])) {
      const part = form.parts[id];
      const row = line(say(id, 'rules-form-part'));
      row.dataset.part = id;
      part.forEach((entry, i) => {
        const title = `Part ${id}, chord ${i + 1}`;
        const chip = writtenChip(entry.chord, title, (next) => {
          if (next === null) part.splice(i, 1);
          else entry.chord = next;
        }, part.length > 1);
        chip.append(formSelect('rule-part rule-bars', `${title}: how long it lasts`, BAR_LENGTHS, entry.bars, (v) => { entry.bars = Number(v); }));
        row.append(chip);
      });
      row.append(rulesButton('+', `Add a chord to part ${id}`, () => { part.push({ ...part[part.length - 1] }); }));
      if (id !== 'A') {
        row.append(rulesButton('\u00d7', `Remove part ${id}`, () => {
          delete form.parts[id];
          form.order = form.order.replaceAll(id, '');
        }, 'rules-mini-button rules-remove'));
      }
      row.append(say(changesBarsWords(form, id)));
    }
    const free = CHANGE_PARTS.find((id) => !form.parts[id]);
    const order = document.createElement('input');
    order.type = 'text';
    order.className = 'rules-form-order';
    order.id = 'genre-rules-form-order';
    order.maxLength = CHANGE_ORDER_MAX;
    order.spellcheck = false;
    order.value = form.order;
    describe(order, 'The parts in the order they are played, as letters: A for one part on its own, AABA for a 32-bar song. Up to eight.');
    order.addEventListener('change', () => {
      page.rulesModelDirty = true;
      form.order = order.value.replace(/\s+/g, '').toUpperCase();
      renderRulesUI();
    });
    const label = document.createElement('label');
    label.htmlFor = order.id;
    label.className = 'hint';
    label.textContent = 'Order';
    line(...(free ? [rulesButton('+ part', `Add part ${free}`, () => {
      form.parts[free] = [{ chord: 'IV', bars: 4 }, { chord: 'V7', bars: 4 }];
      form.order += free;
    }, 'secondary-button rules-add')] : []), label, order, say(`${changesBarsWords(form)} in all`, 'hint rules-form-total'));
    const dials = document.createElement('div');
    dials.className = 'rules-dials';
    dials.id = 'genre-rules-form-dials';
    box.append(dials);
    for (const id of CHANGE_RULES) {
      const [name, hint] = RULE_DIALS[id];
      rulesSpanDial(dials, `essence.changes.${id}`, spanOf(form.odds[id]), (pair) => { form.odds[id] = pair[0]; }, {
        label: name, min: 0, max: 1, step: 0.01, span: false, format: pctFormat, parse: pctParse, hint,
        refused: `${name} is one chance: 0% never, 100% wherever it can.`,
      });
    }
    const half = form.shortest === 0.5;
    const fresh = { pass: 'every time round', section: 'after a new section', piece: 'once a piece' };
    rulesFold(box, 'songform', `Shortest chord ${half ? 'half a bar' : 'one bar'}; new chords ${fresh[form.fresh]}`, (more) => {
      const row = document.createElement('div');
      row.className = 'rules-row';
      row.append(
        formSelect('rule-choice rules-form-shortest', 'The shortest chord a rule may make. Chords you write yourself may be half a bar either way.',
          [[1, 'Shortest chord: one bar'], [0.5, 'Shortest chord: half a bar']], form.shortest, (v) => { form.shortest = Number(v); }),
        formSelect('rule-choice rules-form-fresh', 'When the rules make new chords: every time the form comes round, the first time it comes round after a new section starts, or once for the whole piece.',
          Object.entries(fresh).map(([v, words]) => [v, `New chords: ${words}`]), form.fresh, (v) => { form.fresh = v; }),
      );
      more.append(row);
    });
    const make = document.createElement('button');
    make.type = 'button';
    make.className = 'secondary-button rules-add';
    make.id = 'genre-rules-form-make';
    make.textContent = 'Make new chords';
    describe(make, 'Throws the dice again for the chords. While it plays, they start when the form next comes round.');
    make.addEventListener('click', makeNewChords);
    line(make, say('', 'hint rules-form-said'));
    const chart = document.createElement('ol');
    chart.className = 'rules-form-chart';
    chart.setAttribute('aria-label', 'The chords last made, bar by bar');
    box.append(chart);
    drawFormChart();
  }

  /** The chords the form last made: the ones playing, or the ones a start would play. */
  function drawFormChart() {
    const chart = document.querySelector('#genre-rules-form-ui .rules-form-chart');
    if (!chart || document.getElementById('genre-rules').hidden) return;
    const harmony = page.settings.harmony || {};
    const live = engine.running ? engine.getResolved?.()?.hook : null;
    const set = live?.bars ? live.written.map((slot, i) => ({ ...slot, bars: live.bars[i] ?? 1 }))
      : (Array.isArray(harmony.seed) ? harmony.seed.filter((slot) => slot?.bars) : []);
    const { root, mode } = page.settings;
    const { nameWrittenChord, pitchClass } = page.engineModule;
    const key = pitchClass(root) ?? 0;
    // One cell a bar, each with the chords that sound in it.
    const cells = [];
    let at = 0;
    set.forEach((slot, i) => {
      const name = nameWrittenChord((slot.root + key) % 12, slot.quality, { root, mode, degree: slot.degree });
      for (let bar = Math.floor(at); bar < at + slot.bars; bar += 1) (cells[bar] ??= []).push([i, name]);
      at += slot.bars;
    });
    const text = cells.map((bar) => bar.map(([, name]) => name).join(' '));
    if (chart.dataset.text !== text.join('|')) {
      chart.dataset.text = text.join('|');
      chart.replaceChildren(...text.map((words) => {
        const cell = document.createElement('li');
        cell.textContent = words;
        return cell;
      }));
    }
    cells.forEach((bar, i) => {
      if (live && bar.some(([index]) => index === live.index)) chart.children[i].setAttribute('aria-current', 'true');
      else chart.children[i].removeAttribute('aria-current');
    });
    const said = document.querySelector('#genre-rules-form-ui .rules-form-said');
    const words = !harmony.changes ? 'These chords were set by hand, so the form is not making any. Make new chords goes back to it.'
      : live?.waiting ? 'New chords start when the form comes round.' : '';
    if (said && said.textContent !== words) said.textContent = words;
  }
  if (typeof engine.on === 'function') for (const event of ['chord', 'bar', 'state']) engine.on(event, drawFormChart);

  /** New dice for the chords alone, from the form as the panel shows it. */
  function makeNewChords() {
    const changes = cleanChanges(page.rulesModel?.changes);
    if (!changes || !formInUse(page.rulesModel)) {
      applyGenreRules();
      return;
    }
    const seed = makeChanges(changes).map(page.engineModule.writtenSlot);
    page.settings.harmony = { ...page.settings.harmony, seed, changes };
    engine.setParams({ harmony: { seed, changes } });
    persistSettings();
    renderProgression();
    drawFormChart();
  }

  const maskHitAt = (mask, i) => /[xXo]/.test(mask[i]);
  // Pressed, a step goes from rest to hit and back; where a hit can be long, by way of that.
  const toggleMaskAt = (mask, i, long = false) =>
    mask.slice(0, i) + (!maskHitAt(mask, i) ? 'x' : long && mask[i] !== 'o' ? 'o' : '-') + mask.slice(i + 1);
  const resizeMask = (mask, len) =>
    (mask.length >= len ? mask.slice(0, len) : mask + '-'.repeat(len - mask.length));

  function maskStrip(mask, title, onToggle, { long = false } = {}) {
    const strip = document.createElement('span');
    strip.className = 'rule-strip';
    if (title) strip.setAttribute('aria-label', title);
    [...mask].forEach((ch, i) => {
      const cell = document.createElement('button');
      cell.type = 'button';
      cell.className = 'rule-step';
      if (i % 4 === 0) cell.classList.add('rule-step-beat');
      cell.setAttribute('aria-pressed', String(/[xXo]/.test(ch)));
      if (ch === 'o') cell.classList.add('rule-step-long');
      const stepTitle = long
        ? `Step ${i + 1}: ${ch === 'o' ? 'open, rings into the next step. Press to rest' : /[xX]/.test(ch) ? 'a hit. Press to open it' : 'a rest. Press to hit'}`
        : `Step ${i + 1} — press to ${/[xX]/.test(ch) ? 'rest' : 'hit'}`;
      describe(cell, stepTitle);
      cell.setAttribute('aria-label', stepTitle);
      cell.addEventListener('click', () => {
        page.rulesModelDirty = true;
        onToggle(i);
        renderRulesUI();
      });
      strip.append(cell);
    });
    return strip;
  }

  function lengthSelect(current, choices, title, onChange) {
    const select = document.createElement('select');
    select.className = 'rule-chip rule-length';
    describe(select, title);
    select.setAttribute('aria-label', title);
    for (const n of choices.includes(current) ? choices : [current, ...choices]) {
      const opt = document.createElement('option');
      opt.value = String(n);
      opt.textContent = `${n} steps`;
      select.append(opt);
    }
    select.value = String(current);
    select.addEventListener('change', () => {
      page.rulesModelDirty = true;
      onChange(Math.round(Number(select.value) || current));
      renderRulesUI();
    });
    return select;
  }

  const RULES_INFO = [
    ['genre-rules-info', 'the genre rules', 'The rules this genre draws every bar from. Each change plays as you make it: the piece is re-drawn from YOUR rules with the same dice, so only what you change, changes. + adds a rule, \u00d7 removes one \u2014 remove every rule in a section and the app decides that part itself. Each chord progression has a weight, like the modes: how often it is drawn. A section\u2019s finer rules sit behind its \u201cmore\u201d: the modes\u2019 stand-ins (in aeolian, II plays as iv; a mode you add that puts a written chord on its diminished chord plays the chord a third below instead, and the panel says so under the modes, until a stand-in of yours chooses another), the loop\u2019s own rule, the bass\u2019s articulation and pocket beside the syncopation cells, and beside the Line-up the melody\u2019s opening cells (one is drawn per piece, written as the Motif rule writes a cell: its shape, its steps up the scale from the chord\u2019s root, the beats they start on and how long they last) and the arp\u2019s process (Phase and Additive, as in the arp editor). In the Line-up, Voices lists every voice a track may play: + voice adds one, the number is how often it is drawn against the others (the percentage beside it is the odds), and the menu after them says whether it is drawn each piece, each section or each bar. With one voice, the menu says whether the track always plays it or slips to others now and then. Share, on the arp, melody and texture rows, is that track\u2019s part of the Density. Walk, on the bass row, is how often it walks: a note a beat, stepping into each new chord. Mood, beside Save genre, is where the picker groups the genre; it does not change the sound. With no genre in play (or New genre, from blank, in the genre list) the panel holds a blank genre: every value in it is on show, your first change makes it a New genre of your own, and Save genre keeps it.'],
    ['genre-rules-save-info', 'Save genre', 'Save genre keeps every rule above, plus the voices and dials you have set, as a genre of your own: it appears in the picker under User, and Next draws fresh pieces from it. It keeps the voice each track plays now and the sound of every voice a track can reach, and nothing else \u2014 so a genre built from blank holds only what you entered. The Mood beside it says where the picker groups it. It stays on this device.'],
  ];
  for (const [id, title, body] of RULES_INFO) {
    const slot = document.getElementById(id);
    if (slot && !slot.childElementCount) infoButton(slot, title, body);
  }

  function renderRulesUI() {
    if (!page.rulesModel) return;
    const m = page.rulesModel;
    renderEssenceRules();
    renderChordsAs();
    renderSongForm();
    renderEnding();
    const chip = m.chordsAs === 'written' ? writtenChip : chordChip;

    const prog = document.getElementById('genre-rules-progressions-ui');
    if (prog) {
      prog.innerHTML = '';
      m.progressionGrammar.forEach((entry, li) => {
        const line = entry.chords;
        const row = document.createElement('div');
        row.className = 'rules-row';
        line.forEach((token, ti) => {
          row.append(chip(token, `Chord ${ti + 1} of progression ${li + 1}`, (next) => {
            if (next === null) line.splice(ti, 1);
            else line[ti] = next;
            if (!line.length) m.progressionGrammar.splice(li, 1);
          }, true));
        });
        row.append(rulesButton('+', `Add a chord to progression ${li + 1}`, () => {
          line.push(line[line.length - 1] || 'I');
        }));
        // Rebuild rule: the row's weight, the Modes rows' own box.
        const weight = document.createElement('input');
        weight.type = 'number';
        weight.className = 'rules-weight';
        weight.min = '0';
        weight.max = '10';
        weight.step = '0.05';
        weight.value = String(entry.weight);
        weight.setAttribute('aria-label', `Progression ${li + 1} weight`);
        weight.addEventListener('change', () => {
          page.rulesModelDirty = true;
          entry.weight = clamp(Number(weight.value) || 0, 0, 10);
          weight.value = String(entry.weight);
        });
        describe(weight, 'How often this loop is drawn against the others: 0 never, 1 as often as another 1, 2 twice as often. The same loop written twice adds its weights up.');
        row.append(weight);
        row.append(rulesButton('×', `Remove progression ${li + 1}`, () => {
          m.progressionGrammar.splice(li, 1);
        }, 'rules-mini-button rules-remove'));
        prog.append(row);
      });
      prog.append(rulesButton('+ progression', 'Add a progression', () => {
        m.progressionGrammar.push({ chords: ['I', 'IV', 'V', 'I'], weight: 1 });
      }, 'secondary-button rules-add'));
      // Rebuild rule: the loop's own rule ("Chord loop as voiced"), shown
      // where the loops are; it is edited in the Chord editor.
      const hook = isPlainObject(page.settings.harmony?.hookRule) ? page.settings.harmony.hookRule : null;
      const slot = document.getElementById('genre-rules-progressions-more');
      if (slot) slot.innerHTML = '';
      if (slot) rulesFold(slot, 'hook', hook ? 'Loop rule: set' : 'Loop rule: none', (box) => {
        const words = document.createElement('p');
        words.className = 'hint rules-hook-words';
        words.textContent = hookRuleWords(hook);
        box.append(words);
      });
    }

    const subs = document.getElementById('genre-rules-subs-ui');
    if (subs) {
      subs.innerHTML = '';
      m.substitutionRules.forEach((rule, ri) => {
        const row = document.createElement('div');
        row.className = 'rules-row';
        row.append(chip(rule.from, `Rule ${ri + 1}: the chord that may be swapped`, (v) => {
          if (v) rule.from = v;
        }, false));
        const arrow = document.createElement('span');
        arrow.className = 'rules-arrow';
        arrow.textContent = '→';
        arrow.setAttribute('aria-hidden', 'true');
        row.append(arrow);
        row.append(chip(rule.to, `Rule ${ri + 1}: what it becomes`, (v) => {
          if (v) rule.to = v;
        }, false));
        const prob = document.createElement('select');
        prob.className = 'rule-chip rule-length';
        const probTitle = `Rule ${ri + 1}: how often the swap happens`;
        describe(prob, probTitle);
        prob.setAttribute('aria-label', probTitle);
        const stops = [];
        for (let pct = 5; pct <= 100; pct += 5) stops.push(pct);
        const currentPct = Math.round(rule.prob * 100);
        for (const pct of stops.includes(currentPct) ? stops : [currentPct, ...stops]) {
          const opt = document.createElement('option');
          opt.value = String(pct);
          opt.textContent = `${pct}%`;
          prob.append(opt);
        }
        prob.value = String(currentPct);
        prob.addEventListener('change', () => {
          page.rulesModelDirty = true;
          rule.prob = clamp(Math.round(Number(prob.value)) / 100, 0, 1);
        });
        row.append(prob);
        row.append(rulesButton('×', `Remove substitution ${ri + 1}`, () => {
          m.substitutionRules.splice(ri, 1);
        }, 'rules-mini-button rules-remove'));
        subs.append(row);
      });
      subs.append(rulesButton('+ substitution', 'Add a substitution rule', () => {
        m.substitutionRules.push({ from: 'V', to: 'IV', prob: 0.25 });
      }, 'secondary-button rules-add'));
    }

    const kit = document.getElementById('genre-rules-anchors-ui');
    if (kit) {
      kit.innerHTML = '';
      // Rebuild rule: the kit's tap grid is there whatever the genre was
      // built on. With kit patterns the kit is written from them; with
      // none it is the auto kit, which leans on the anchor patterns — so
      // those show only then (a box the kit never reads is not shown).
      const kitLabel = document.getElementById('genre-rules-anchors-label');
      if (kitLabel) {
        kitLabel.textContent = m.grooves.length
          ? 'Kit patterns — what the kit is written from; press a step (highest lane on top)'
          : 'Kit patterns — none, so the auto kit plays, leaning on the anchor patterns below; + pattern writes the kit yourself';
      }
      {
        m.grooves.forEach((groove, gi) => {
          const block = document.createElement('div');
          block.className = 'rules-block';
          // Highest lane on top, as every drum grid draws it.
          for (const lane of ['high', 'mid', 'low']) {
            const row = document.createElement('div');
            row.className = 'rules-row';
            const label = document.createElement('span');
            label.className = 'rules-lane-label';
            label.textContent = lane;
            row.append(label);
            if (typeof groove[lane] === 'string') {
              row.append(maskStrip(groove[lane], `Pattern ${gi + 1}, ${lane} lane`, (i) => {
                groove[lane] = toggleMaskAt(groove[lane], i, lane === 'high');
              }, { long: lane === 'high' }));
              row.append(rulesButton('×', `Remove the ${lane} lane from pattern ${gi + 1}`, () => {
                delete groove[lane];
                if (!Object.keys(groove).length) m.grooves.splice(gi, 1);
              }, 'rules-mini-button rules-remove'));
            } else {
              row.append(rulesButton(`+ ${lane} lane`, `Add a ${lane} lane to pattern ${gi + 1}`, () => {
                const len = groove.low?.length || groove.mid?.length || groove.high?.length || 16;
                groove[lane] = '-'.repeat(len);
              }));
            }
            block.append(row);
          }
          const foot = document.createElement('div');
          foot.className = 'rules-row rules-block-foot';
          const len = groove.low?.length || groove.mid?.length || groove.high?.length || 16;
          foot.append(lengthSelect(len, [8, 12, 16, 20, 32], `Pattern ${gi + 1} length in steps`, (n) => {
            const clamped = clamp(n, 4, 32);
            for (const lane of ['low', 'mid', 'high']) {
              if (typeof groove[lane] === 'string') groove[lane] = resizeMask(groove[lane], clamped);
            }
          }));
          foot.append(rulesButton('× pattern', `Remove pattern ${gi + 1}`, () => {
            m.grooves.splice(gi, 1);
          }, 'rules-mini-button rules-remove'));
          block.append(foot);
          kit.append(block);
        });
        kit.append(rulesButton('+ pattern', 'Add a kit pattern', () => {
          m.grooves.push({ low: 'x---x---x---x---', mid: '----x-------x---', high: '--x---x---x---x-' });
        }, 'secondary-button rules-add'));
      }
      if (!m.grooves.length) {
        m.anchorPatterns.forEach((mask, ai) => {
          const row = document.createElement('div');
          row.className = 'rules-row';
          row.append(maskStrip(mask, `Anchor pattern ${ai + 1}`, (i) => {
            m.anchorPatterns[ai] = toggleMaskAt(mask, i);
          }));
          row.append(lengthSelect(mask.length, [8, 12, 16, 20, 32], `Pattern ${ai + 1} length in steps`, (n) => {
            m.anchorPatterns[ai] = resizeMask(mask, clamp(n, 4, 32));
          }));
          row.append(rulesButton('×', `Remove pattern ${ai + 1}`, () => {
            m.anchorPatterns.splice(ai, 1);
          }, 'rules-mini-button rules-remove'));
          kit.append(row);
        });
        kit.append(rulesButton('+ anchor', 'Add an anchor pattern', () => {
          m.anchorPatterns.push('x---x---x---x---');
        }, 'secondary-button rules-add'));
      }
    }

    const cells = document.getElementById('genre-rules-cells-ui');
    if (cells) {
      cells.innerHTML = '';
      m.syncopationCells.forEach((mask, ci) => {
        const row = document.createElement('div');
        row.className = 'rules-row';
        row.append(maskStrip(mask, `Syncopation cell ${ci + 1}`, (i) => {
          m.syncopationCells[ci] = toggleMaskAt(mask, i);
        }));
        row.append(lengthSelect(mask.length, [2, 3, 4, 6, 8], `Cell ${ci + 1} length in steps`, (n) => {
          m.syncopationCells[ci] = resizeMask(mask, clamp(n, 2, 16));
        }));
        row.append(rulesButton('×', `Remove cell ${ci + 1}`, () => {
          m.syncopationCells.splice(ci, 1);
        }, 'rules-mini-button rules-remove'));
        cells.append(row);
      });
      cells.append(rulesButton('+ cell', 'Add a syncopation cell', () => {
        m.syncopationCells.push('x-x-');
      }, 'secondary-button rules-add'));
      // Rebuild rule: the rest of the groove grammar, beside its cells.
      const pocket = m.pocketMs ? (m.pocketMs[0] === m.pocketMs[1] ? `${m.pocketMs[0]} ms` : `${m.pocketMs[0]}\u2013${m.pocketMs[1]} ms`) : 'none';
      const said = m.articulation.length ? m.articulation.map((v) => ARTICULATION_WORDS[v] || v).join(', ') : 'as the app decides';
      const slot = document.getElementById('genre-rules-cells-more');
      if (slot) slot.innerHTML = '';
      if (slot) rulesFold(slot, 'bassfeel', `Bass articulation: ${said}; pocket ${pocket}`, renderBassFeel);
    }
  }

  function readGenreRulesForm() {
    const m = page.rulesModel || {
      progressionGrammar: [], substitutionRules: [], grooves: [], anchorPatterns: [], syncopationCells: [],
      modeNumerals: [], articulation: [], pocketMs: null, motifs: [], process: null, cluster: null,
    };
    // Rebuild rule: a stand-in map, mode → { numeral: numeral }.
    const standIns = {};
    for (const entry of m.modeNumerals || []) {
      if (!isPlainObject(standIns[entry.mode])) standIns[entry.mode] = {};
      standIns[entry.mode][entry.from] = entry.to;
    }
    return {
      chordsAs: chordsAsOf(m.chordsAs),
      changes: m.songForm && m.changes ? structuredClone(m.changes) : null,
      intro: m.intro || null,
      ending: m.ending?.chords ? { ...m.ending } : null,
      loosens: cleanLoosens(m.loosens),
      // The usual length goes unsaid, unless the genre's file says one.
      turns: cleanTurns(m.turns),
      modeNumerals: standIns,
      standInRows: (m.modeNumerals || []).map((entry) => ({ ...entry })),
      articulation: [...(m.articulation || [])],
      pocketMs: m.pocketMs ? [m.pocketMs[0], m.pocketMs[1]] : null,
      // v0.0.178: the essence, as the compiler's override shape.
      bpm: m.bpm ? [m.bpm[0], m.bpm[1]] : null,
      swing: m.swing ? [m.swing[0], m.swing[1]] : null,
      timeSignatures: (m.timeSignatures || []).map((r) => ({ value: r.value, weight: r.weight })),
      modes: (m.modes || []).map((r) => ({ value: r.value, weight: r.weight })),
      harmonicRhythm: (m.harmonicRhythm || []).map((r) => ({ value: r.value, weight: r.weight })),
      // v0.0.179: essence II.
      energyArc: (m.energyArc || []).map((r) => ({ value: r.value, weight: r.weight })),
      extensionBias: Number.isFinite(m.extensionBias) ? m.extensionBias : null,
      dissonanceRange: m.dissonanceRange ? [...m.dissonanceRange] : null,
      densityBias: Number.isFinite(m.densityBias) ? m.densityBias : null,
      reverbTail: Number.isFinite(m.reverbTail) ? m.reverbTail : null,
      perTrack: Object.fromEntries(TRACK_IDS_BUILTIN.map((id) => {
        const spec = (m.perTrack || {})[id] || {};
        const out = isPlainObject(spec.extra) ? structuredClone(spec.extra) : {};
        if (spec.state) out.state = spec.state;
        Object.assign(out, voiceChoicesBack(spec));
        if (spec.level) out.level = spanBack(spec.level);
        if (spec.randomness) out.randomness = spanBack(spec.randomness);
        if (isPlainObject(spec.motifRule)) out.motifRule = structuredClone(spec.motifRule);
        if (isPlainObject(spec.motif)) out.motif = structuredClone(spec.motif);
        if (Number.isFinite(spec.autoThreshold)) out.autoThreshold = spec.autoThreshold;
        if (Number.isFinite(spec.entersAt)) out.entersAt = spec.entersAt;
        if (Number.isFinite(spec.plays)) out.plays = spec.plays;
        if (Number.isFinite(spec.sitsOut)) out.sitsOut = spec.sitsOut;
        if (spec.spreadSteps > 0) out.spreadSteps = spec.spreadSteps;
        if (spec.spreadSteps > 0 && spec.spreadShape) out.spreadShape = spec.spreadShape;
        if (Number.isFinite(spec.densityScale)) out.densityScale = spec.densityScale;
        if (id === 'pad' && spec.stabs?.some((mask) => /x/i.test(mask))) out.stabs = spec.stabs.slice();
        if (id === 'melody' && spec.scaleCents?.length) out.scaleCents = spec.scaleCents.slice();
        if (id === 'melody' && spec.phraseForm) out.phraseForm = spec.phraseForm;
        for (const key of FEEL_KEYS[id] || []) if (Number.isFinite(spec[key])) out[key] = spec[key];
        return [id, out];
      })),
      // Rebuild gaps (v0.0.317): the opening cells, the arp's process, the mood.
      motifs: (m.motifs || []).map((cell) => {
        const out = {};
        if (cell.shape) out.shape = cell.shape;
        out.steps = numberList(cell.steps);
        out.beats = numberList(cell.beats);
        out.lengths = numberList(cell.lengths);
        return out;
      }),
      process: m.process ? processOf(m.process.phase, m.process.every, m.process.mode, m.process.figure, m.process.gate) : {},
      cluster: Number.isFinite(m.cluster) ? m.cluster : null,
      // Rebuild rule: a loop weighing 1 stays a plain string (the files'
      // own spelling); any other weight is `{ value, weight }`. The same
      // loop on two rows adds up — never two rows silently becoming one.
      progressionGrammar: progressionRows(m.progressionGrammar
        .filter((row) => row.chords.length)
        .map((row) => ({ value: row.chords.join(' '), weight: row.weight })))
        .map((row) => (row.weight === 1 ? row.value : { value: row.value, weight: row.weight })),
      substitutionRules: m.substitutionRules.map((rule) => ({
        from: rule.from, to: rule.to, prob: rule.prob,
      })),
      syncopationCells: [...m.syncopationCells],
      anchorPatterns: [...m.anchorPatterns],
      grooves: m.grooves
        .map((groove) => {
          const clean = {};
          for (const lane of ['low', 'mid', 'high']) {
            if (typeof groove[lane] === 'string') clean[lane] = groove[lane];
          }
          return clean;
        })
        .filter((groove) => Object.keys(groove).length),
    };
  }

  /** The first thing wrong with the form, in plain words — or null. */
  function validateGenreRules(form) {
    // v0.0.178: the essence. Ranges are checked through the engine's own
    // gate — a tempo the sanitiser would clamp is a tempo the piece could
    // never play — and every weighted value must be one the engine names.
    const gate = page.engineModule && page.engineModule.sanitiseParams;
    if (form.bpm && gate) {
      for (const end of form.bpm) {
        if (!Number.isFinite(end) || gate({ bpm: end }).bpm !== end) {
          return `Tempo ${end} is outside what the app can play.`;
        }
      }
    }
    if (form.swing && gate) {
      for (const end of form.swing) {
        if (!Number.isFinite(end) || Math.abs(gate({ swing: end }).swing - end) > 1e-9) {
          return `Swing ${Math.round(end * 100)}% is outside 0–100%.`;
        }
      }
    }
    for (const [key, what] of [['timeSignatures', 'time signature'], ['modes', 'mode'], ['harmonicRhythm', 'chord change rate'], ['energyArc', 'structure']]) {
      const choices = essenceChoices(key);
      for (const row of form[key] || []) {
        if (choices.length && !choices.includes(String(row.value))) {
          return `"${row.value}" is not a ${what} the app knows.`;
        }
        if (!Number.isFinite(row.weight) || row.weight < 0) return `A ${what} needs a weight of 0 or more.`;
      }
      // Every weight at 0 used to pass and then compile to nothing, so the
      // engine's default stood in unseen (2026-11-06 hunt: an all-zero
      // Synthwave drew major pentatonic in 4/4 every time). An EMPTIED
      // list still means "stop ruling this".
      const rows = form[key] || [];
      if (rows.length && !rows.some((row) => row.weight > 0)) {
        return `At least one ${what} needs a weight above 0 (or remove them all to stop ruling it).`;
      }
    }
    for (const id of TRACK_IDS_BUILTIN) {
      const spec = page.rulesModel?.perTrack?.[id];
      if (spec?.voicesEdited && spec.voices.length > 1 && !spec.voices.some((row) => row.weight > 0)) {
        return `${page.TRACK_LABELS[id] || id}: at least one voice needs a weight above 0.`;
      }
    }
    // What the form in use does not read is not checked: it is not on show.
    const songForm = form.chordsAs === 'written' && Boolean(form.changes);
    const fault = (form.intro && introFault(form.intro)) || (form.ending && endingFault(form.ending.chords)) || (songForm && changesFault(form.changes));
    if (fault) return fault;
    for (const entry of songForm ? [] : form.progressionGrammar) {
      const line = isPlainObject(entry) ? entry.value : entry;
      const chords = line.split(/\s+/);
      if (form.chordsAs === 'written') {
        const fault = chords.map((token) => writtenChordFault(token)).find(Boolean);
        if (fault) return fault;
        if (chords.length > writtenMax()) return `A progression holds up to ${writtenMax()} chords; "${line}" has ${chords.length}.`;
      }
      for (const token of form.chordsAs === 'written' ? [] : chords) {
        if (!page.genreCompiler.parseChordToken(token) && parseWrittenChord(token)) {
          return `"${token}" is not one of the scale's own chords \u2014 choose "Chords: as written" to play it.`;
        }
        if (!page.genreCompiler.parseChordToken(token)) {
          return `Chord line not understood — "${token}" in "${line}" is not a roman-numeral chord.`;
        }
      }
      if (isPlainObject(entry) && (!Number.isFinite(entry.weight) || entry.weight < 0)) return 'A progression needs a weight of 0 or more.';
    }
    if (!songForm && form.progressionGrammar.length && !form.progressionGrammar.some((entry) => !isPlainObject(entry) || entry.weight > 0)) {
      return 'At least one progression needs a weight above 0 (or remove them all to stop ruling it).';
    }
    // Rebuild rule: stand-ins, articulation, pocket.
    const standInSeen = new Set();
    for (const entry of form.standInRows || []) {
      if (!page.genreCompiler.parseChordToken(entry.from) || !page.genreCompiler.parseChordToken(entry.to)) {
        return `Stand-in not understood — "${entry.from} plays as ${entry.to}" must both be roman numerals.`;
      }
      const key = `${entry.mode}:${entry.from.toLowerCase()}`;
      if (standInSeen.has(key)) return `Two stand-ins for ${entry.from} in ${entry.mode} — keep one.`;
      standInSeen.add(key);
    }
    for (const name of form.articulation || []) {
      if (!articulationChoices().includes(name)) return `"${name}" is not a bass articulation the app knows.`;
    }
    if (form.pocketMs && !form.pocketMs.every((v) => Number.isFinite(v) && v >= 0 && v <= 40)) {
      return 'The pocket is 0 to 40 ms.';
    }
    // Rebuild gaps (v0.0.317): each opening cell plays as written — the
    // engine's own bounds (sanitiseMotif), said rather than clamped.
    for (const [i, cell] of (form.motifs || []).entries()) {
      const where = `Opening cell ${i + 1}`;
      const { steps, beats, lengths } = cell;
      if (!steps.length || steps.length > 16) return `${where}: give it 1 to 16 steps.`;
      if (beats.length !== steps.length || lengths.length !== steps.length) return `${where}: one beat and one length for each of its ${steps.length} step${steps.length === 1 ? '' : 's'}.`;
      if (!steps.every((n) => Number.isInteger(n) && n >= -14 && n <= 21)) return `${where}: steps are whole numbers from -14 to 21.`;
      if (!beats.every((n) => Number.isFinite(n) && n >= 0 && n < 16)) return `${where}: beats are numbers from 0 up to 16.`;
      if (new Set(beats).size !== beats.length) return `${where}: two notes start on the same beat.`;
      if (!lengths.every((n) => Number.isFinite(n) && n >= 0.125 && n <= 8)) return `${where}: lengths are 0.125 to 8 beats.`;
    }
    for (const groove of form.grooves) {
      if (groove.INVALID) {
        return `Kit lines are "low: x---", "mid: …" or "high: …" — not "${groove.INVALID}"`;
      }
      for (const lane of ['low', 'mid', 'high']) {
        if (groove[lane] !== undefined && !/^[xo-]{4,32}$/.test(groove[lane])) {
          return `Kit patterns use only x, o and - (4 to 32 steps): "${groove[lane]}"`;
        }
      }
    }
    for (const pattern of form.anchorPatterns) {
      if (!/^[x-]{4,32}$/.test(pattern)) {
        return `Anchor patterns use only x and - (4 to 32 steps): "${pattern}"`;
      }
    }
    for (const cell of form.syncopationCells) {
      if (!/^[x-]{2,16}$/.test(cell)) {
        return `Syncopation cells use only x and - (2 to 16 steps): "${cell}"`;
      }
    }
    for (const rule of songForm ? [] : form.substitutionRules || []) {
      if (form.chordsAs === 'written') {
        const fault = writtenChordFault(rule.from) || writtenChordFault(rule.to);
        if (fault) return `Substitution ${rule.from} \u2192 ${rule.to}: ${fault}`;
      } else if (!page.genreCompiler.parseChordToken(rule.from) || !page.genreCompiler.parseChordToken(rule.to)) {
        return `Substitution not understood — "${rule.from} → ${rule.to}" must both be roman-numeral chords.`;
      }
      if (!Number.isFinite(rule.prob) || rule.prob < 0 || rule.prob > 1) {
        return 'A substitution needs odds between 0 and 100%.';
      }
    }
    return null;
  }

  /**
   * v0.0.180: the sparse overrides a form holds AGAINST a genre's own
   * file — only what differs is stored — and the tracks whose line-up row
   * was ruled. Shared by Apply and by Save as my genre.
   */
  function diffRuleOverrides(genre, form) {
    const own = genre.essence || {};
    // No length guard (v0.0.161): deleting a section's every rule IS a
    // difference — the stored empty list is what "zeroed" means.
    const differs = (lines, base) =>
      JSON.stringify(lines) !== JSON.stringify(base || []);
    const overrides = {};
    // v0.0.178: the essence, stored only where it differs from the genre's own.
    const ownRange = (r) => (Array.isArray(r) && r.length >= 2 ? [Number(r[0]), Number(r[1])] : null);
    const sameRange = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    if (form.bpm && !sameRange(form.bpm, ownRange(own.bpm))) overrides.bpm = form.bpm;
    if (form.swing && !sameRange(form.swing, ownRange(own.swing))) overrides.swing = form.swing;
    const sameWeighted = (rows, base) => JSON.stringify(rows) === JSON.stringify(weightedRows(base));
    if (!sameWeighted(form.timeSignatures, own.timeSignatures)) overrides.timeSignatures = form.timeSignatures;
    if (!sameWeighted(form.modes, own.modes)) overrides.modes = form.modes;
    if (!sameWeighted(form.harmonicRhythm, own.chordLanguage?.harmonicRhythm)) overrides.harmonicRhythm = form.harmonicRhythm;
    // v0.0.179: essence II, again only where it differs from the file.
    if (!sameWeighted(form.energyArc, own.energyArc)) overrides.energyArc = form.energyArc;
    const sameNumber = (a, b) => (a === null ? b === null || b === undefined : Number.isFinite(Number(b)) && Math.abs(a - Number(b)) < 1e-9);
    if (form.extensionBias !== null && !sameNumber(form.extensionBias, own.chordLanguage?.extensionBias)) overrides.extensionBias = form.extensionBias;
    if (form.dissonanceRange && !sameRange(form.dissonanceRange, ownRange(own.dissonanceRange))) overrides.dissonanceRange = form.dissonanceRange;
    if (form.densityBias !== null && !sameNumber(form.densityBias, own.densityBias)) overrides.densityBias = form.densityBias;
    if (form.reverbTail !== null && !sameNumber(form.reverbTail, own.instrumentation?.reverbTail)) overrides.reverbTail = form.reverbTail;
    const ruledTracks = [];
    for (const id of TRACK_IDS_BUILTIN) {
      const mine = form.perTrack[id] || {};
      const filed = isPlainObject(own.instrumentation?.perTrack?.[id]) ? own.instrumentation.perTrack[id] : {};
      if (canonicalJson(mine) !== canonicalJson(filed)) {
        overrides.perTrack = overrides.perTrack || {};
        overrides.perTrack[id] = mine;
        ruledTracks.push(id);
      }
    }
    // Rebuild rule: compared as the weighted pool, so reading a genre's
    // rows back (string or { value, weight }) is not a change.
    const asRows = (list) => JSON.stringify(progressionRows(list));
    if (asRows(form.progressionGrammar) !== asRows(own.chordLanguage?.progressionGrammar)) {
      overrides.progressionGrammar = form.progressionGrammar;
    }
    if (form.chordsAs !== chordsAsOf(own.chordLanguage?.chordsAs)) overrides.chordsAs = form.chordsAs;
    {
      const mine = cleanChanges(form.changes);
      if ((mine || !form.changes) && canonicalJson(mine) !== canonicalJson(cleanChanges(own.chordLanguage?.changes))) overrides.changes = mine;
    }
    {
      const mine = cleanIntro(form.intro);
      if ((mine || !form.intro) && mine !== cleanIntro(own.chordLanguage?.intro)) overrides.intro = mine;
    }
    {
      const mine = cleanEnding(form.ending);
      if ((mine || !form.ending) && canonicalJson(mine) !== canonicalJson(cleanEnding(own.chordLanguage?.ending))) overrides.ending = mine;
    }
    if (canonicalJson(form.turns) !== canonicalJson(cleanTurns(own.turns) ?? TURNS_USUAL)) overrides.turns = form.turns;
    if (canonicalJson(form.loosens) !== canonicalJson(cleanLoosens(own.loosens))) overrides.loosens = form.loosens;
    if (canonicalJson(form.modeNumerals) !== canonicalJson(isPlainObject(own.chordLanguage?.modeNumerals) ? own.chordLanguage.modeNumerals : {})) {
      overrides.modeNumerals = form.modeNumerals;
    }
    if (differs(form.articulation, own.grooveGrammar?.articulation)) overrides.articulation = form.articulation;
    if (form.pocketMs && !sameRange(form.pocketMs, ownRange(own.grooveGrammar?.pocketMs))) overrides.pocketMs = form.pocketMs;
    if (differs(form.substitutionRules, own.chordLanguage?.substitutionRules)) {
      overrides.substitutionRules = form.substitutionRules;
    }
    // Rebuild rule: the kit patterns whatever the genre's path — a
    // grammar-path genre given a pattern becomes a kit-path one.
    if (differs(form.grooves, genre.fallbackLists?.grooves)) {
      overrides.grooves = form.grooves;
    }
    // Rebuild gaps (v0.0.317): the opening cells, the arp's process, the mood.
    if (canonicalJson(form.motifs || []) !== canonicalJson(Array.isArray(genre.fallbackLists?.motifs) ? genre.fallbackLists.motifs : [])) {
      overrides.motifs = form.motifs;
    }
    if (form.process && canonicalJson(form.process) !== canonicalJson(fileProcess(own.process))) overrides.process = form.process;
    if ((form.cluster ?? null) !== (genre.cluster ?? null)) overrides.cluster = form.cluster;
    if (differs(form.anchorPatterns, own.grooveGrammar?.anchorPatterns)) {
      overrides.anchorPatterns = form.anchorPatterns;
    }
    if (differs(form.syncopationCells, own.grooveGrammar?.syncopationCells)) {
      overrides.syncopationCells = form.syncopationCells;
    }
    return { overrides, ruledTracks };
  }

  let landWholeLineUp = false;
  /**
   * Apply the panel. Returns why not, in words, when the rules cannot be
   * applied. `live`: as an edit is made, so without the line under the dials.
   */
  function applyGenreRules({ live = false } = {}) {
    const genre = currentGenre();
    const errorEl = document.getElementById('genre-rules-error');
    const say = (text) => {
      if (!errorEl) return;
      errorEl.textContent = text || '';
      errorEl.hidden = !text;
    };
    if (!page.genreCompiler) return;
    const form = readGenreRulesForm();
    const error = validateGenreRules(form);
    if (error) {
      say(error);
      return error;
    }
    // Rebuild rule: Apply on the blank genre makes it a genre of your own
    // in draft — New genre, under User, kept this visit until Save genre
    // names it. Built from the blank genre and the panel, nothing else.
    if (!genre) {
      if (page.USER_GENRES.filter((g) => !g.draft).length >= USER_GENRE_CAP) {
        const full = `This device holds ${USER_GENRE_CAP} genres of your own already — forget one to make room.`;
        say(full);
        return full;
      }
      // The draft IS the blank genre and what was entered is its edits, so
      // Undo takes them back and "Back to the genre's rules" is blank again.
      const draft = structuredClone(BLANK_GENRE);
      draft.slug = `${USER_GENRE_PREFIX}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
      draft.name = 'New genre';
      draft.oneLiner = 'Your own, built from a blank genre.';
      draft.transient = true;
      draft.draft = true;
      page.USER_GENRES = page.USER_GENRES.filter((g) => !g.draft);
      page.USER_GENRES.push(draft);
      registerGenreTable();
      page.settings.genre = draft.slug;
      delete page.settings.genreRules;
      page.rulesModelDirty = false;
      // Its whole line-up lands: a new genre's states and levels are the
      // rule (after Blank slate every track is Off, and would stay so).
      landWholeLineUp = true;
      try { applyGenreRules({ live }); } finally { landWholeLineUp = false; }
      syncGenreUI();
      return;
    }
    const { overrides, ruledTracks } = diffRuleOverrides(genre, form);
    const edited = genreWithOverrides(genre, overrides);
    const seed = Number.isFinite(page.settings.origin?.seed) ? page.settings.origin.seed : randomSeed();
    const compiled = compileGenreParams(edited, seed);
    if (!compiled) {
      const why = 'These rules could not make a piece, so nothing was changed.';
      say(why);
      return why;
    }
    const next = settingsFromGenre(compiled, genre.slug);
    // v0.0.149 — HIS 124, and he was right that the two editors collide:
    // "why do we have a set of Genre rules in a difficult to use text editor
    // and does it really override the much easier to use GUI of the Preset
    // editor?" It did. Apply rebuilt the WHOLE setup from the genre, so every
    // voice choice and every dial in the voice editor went back to whatever
    // the genre says — silently, under a button whose own message promises
    // that "only what you changed, changes".
    //
    // The rules decide WHAT IS PLAYED (which chords may follow which, which
    // patterns the kit is written from); the voice and preset editors decide
    // WHAT IT SOUNDS LIKE. So Apply now takes only the first kind from the
    // recompile and leaves the second alone: the sound you built survives and
    // the notes redraw. Levels and states are the mixer, which is nobody's
    // idea of a chord rule, so they stay as well.
    // v0.0.179: unless the LINE-UP itself was ruled — a person who set a
    // track's state, voice, level or variation in Rules means those to
    // land, and only for the tracks they ruled.
    // v0.0.190 (review): a row lands when it CHANGES — against the rules
    // last applied, not the genre file — so a pad ruled Off and then set
    // by hand stays as set through every later Apply; and it lands only
    // the fields it sets, so "any voice" keeps the voice you chose. The
    // track's own-voice tag rides along whenever its voice does.
    const lastRuled = isPlainObject(page.settings.genreRules) && isPlainObject(page.settings.genreRules.perTrack)
      ? page.settings.genreRules.perTrack
      : {};
    // Rebuild rule (2026-12-18): the tracks a new genre's line-up gives a
    // voice start at that voice's factory sound — see the patches below.
    const lineUpVoiced = new Set();
    for (const [id, track] of Object.entries(next.tracks || {})) {
      const mine = page.settings.tracks?.[id];
      if (!isPlainObject(mine)) continue;
      const own = isPlainObject(genre.essence?.instrumentation?.perTrack?.[id]) ? genre.essence.instrumentation.perTrack[id] : null;
      const row = landWholeLineUp ? edited.essence?.instrumentation?.perTrack?.[id]
        : ruledTracks.includes(id) && overrides.perTrack ? overrides.perTrack[id]
          // Set back to what the genre says is a change too, from the row last applied.
          : isPlainObject(lastRuled[id]) ? own : null;
      const fresh = landWholeLineUp ? Boolean(row) : row && canonicalJson(row) !== canonicalJson(lastRuled[id]);
      // FIELD by field (2026-11-06 hunt): every stock row defines state,
      // voice, level and randomness, so "the row defines it" landed all
      // four when only Variation was edited, and the voice you had chosen
      // went back to the genre's. A field lands when it differs from what
      // it was before this edit — the rules last applied, or the genre's
      // own row when none were.
      const before = landWholeLineUp ? {} : isPlainObject(lastRuled[id]) ? lastRuled[id]
        : (own || {});
      const sets = (key) => fresh && row[key] !== undefined && canonicalJson(row[key]) !== canonicalJson(before[key]);
      if (sets('voice')) lineUpVoiced.add(id);
      // The voices are one choice: the pick and the pool it is drawn from
      // land together, and an untouched row leaves both as you set them.
      const setsVoices = landWholeLineUp || (fresh && (sets('voice')
        || canonicalJson(row.voiceRule ?? null) !== canonicalJson(before.voiceRule ?? null)));
      if (!(setsVoices && row?.voice !== undefined) && typeof mine.voice === 'string') {
        track.voice = mine.voice;
        if (isPlainObject(mine.userVoice)) track.userVoice = structuredClone(mine.userVoice);
      }
      if (!setsVoices) {
        if (isPlainObject(mine.voiceRule)) track.voiceRule = structuredClone(mine.voiceRule);
        else delete track.voiceRule;
      }
      if (!sets('state') && typeof mine.state === 'string') track.state = mine.state;
      if (!sets('level') && mine.level !== undefined) track.level = structuredClone(mine.level);
      if (!sets('randomness') && mine.randomness !== undefined) track.randomness = structuredClone(mine.randomness);
      // v0.0.198: the auto ladder rides the same "a fresh row wins,
      // otherwise the sound already built survives" rule as level/randomness.
      if (!sets('autoThreshold') && mine.autoThreshold !== undefined) track.autoThreshold = mine.autoThreshold;
      if (!sets('entersAt') && !landWholeLineUp && mine.entersAt !== undefined) track.entersAt = mine.entersAt;
      for (const key of id === 'pad' ? ['stabs', ...FEEL_KEYS.pad] : id === 'melody' ? ['scaleCents', 'phraseForm', ...FEEL_KEYS.melody] : FEEL_KEYS[id] || []) {
        // Taken away in the row counts as a change: a chord rhythm has no "off" value.
        const changed = fresh && canonicalJson(row[key] ?? null) !== canonicalJson(before[key] ?? null);
        if (!changed && !landWholeLineUp && mine[key] !== undefined) track[key] = mine[key];
      }
      if (mine.mono !== undefined) track.mono = mine.mono;
    }
    // Patches are the sound outright: carried over whole, and a patch for a
    // voice the recompile happens to name too is still the user's.
    // Rebuild rule (2026-12-18): except on the voices a NEW genre's
    // line-up names. Apply on the blank genre carried over whatever the
    // setup played before it — the patch a random first visit drew — and
    // Save genre kept that patch's fields no dial shows, so a genre built
    // from blank held values nobody could see or enter. Those voices now
    // start at their factory sound, as a genre's always do; an edit made
    // to one before is parked under Edited, one pick away (parkEditedVoices).
    if (isPlainObject(page.settings.patches) && Object.keys(page.settings.patches).length) {
      const carried = structuredClone(page.settings.patches);
      if (landWholeLineUp || (genre.draft && lineUpVoiced.size)) {
        parkEditedVoices();
        for (const id of lineUpVoiced) {
          const voice = next.tracks?.[id]?.voice;
          if (isPlainObject(carried[id]) && typeof voice === 'string') delete carried[id][voice];
        }
      }
      next.patches = deepMerge(structuredClone(next.patches || {}), carried);
    }
    next.origin = { kind: 'genre', id: genre.slug, seed };
    if (Object.keys(overrides).length) next.genreRules = overrides;
    loadParamsSnapshot(next);
    recordCleanGenreKit();
    // A genre built from blank is a new piece; rules edited on the link's
    // own genre are an edit of the link's piece.
    if (landWholeLineUp) releaseLinkHold();
    say(null);
    page.rulesModelDirty = false;
    syncGenreRulesUI();
    drawFormChart();
    if (live) return;
    sayUnderDials(
      'Re-drawn from your rules — same dice, so only what you changed, changes. '
      + 'Your instruments and their dials are kept, apart from any Line-up rule you changed: '
      + 'the rules decide what is played, the voice editor decides how it sounds.'
    );
  }

  /**
   * v0.0.180 (unit 12): keep the panel's rules, and the sound built with
   * them, as a genre of the person's own. The genre object is the stock
   * file's shape with the overrides laid on (the compiler cannot tell the
   * two apart), the current patches captured into its instrumentation,
   * and the genre it was made from recorded. The setup playing now IS a
   * draw of it — it was compiled from exactly these rules at this seed —
   * so the picker moves to it without a recompile and nothing changes
   * while it is sounding.
   */
  function saveAsMyGenre() {
    let genre = currentGenre();
    const errorEl = document.getElementById('genre-rules-error');
    const say = (text) => {
      if (!errorEl) return;
      errorEl.textContent = text || '';
      errorEl.hidden = !text;
    };
    if (!page.genreCompiler) return;
    const nameInput = document.getElementById('genre-rules-name');
    const name = nameInput ? nameInput.value.trim().replace(/\s+/g, ' ') : '';
    if (!name) {
      say('Give your genre a name first.');
      nameInput?.focus();
      return;
    }
    // The genre in play, one of your own, under its own name: its changes are
    // saved into it. Any other name makes a new genre.
    const again = Boolean(genre) && isUserGenreSlug(genre.slug) && !genre.draft && !genre.transient
      && String(genre.name || '').toLowerCase() === name.toLowerCase();
    if (!again && page.USER_GENRES.filter((g) => !g.draft).length >= USER_GENRE_CAP) {
      say(`This device holds ${USER_GENRE_CAP} genres of your own already — forget one to make room.`);
      return;
    }
    // Two of your own under one name were two identical entries in the
    // picker (2026-11-06 hunt); presets already refuse a repeated name.
    // A genre a link brought (transient) is not one of your own yet: saving
    // it under its own name is what replaces it, below (2026-11-06 review).
    if (page.USER_GENRES.some((g) => !((again || g.transient) && g.slug === genre?.slug)
      && String(g.name || '').toLowerCase() === name.toLowerCase())) {
      say(`You already have a genre called "${name}" — choose another name, or forget that one first.`);
      nameInput?.focus();
      return;
    }
    // v0.0.190: what you keep must be what is playing. An edit not yet
    // applied would save a genre whose draw at this seed is not the piece
    // you hear, so Save applies it first.
    // Rebuild rule: the blank genre plays nothing until it is applied.
    if (page.rulesModelDirty || !genre) {
      if (applyGenreRules()) return;
      genre = currentGenre();
      if (page.rulesModelDirty || !genre) return;
    }
    const form = readGenreRulesForm();
    const error = validateGenreRules(form);
    if (error) {
      say(error);
      return;
    }
    const { overrides } = diffRuleOverrides(genre, form);
    // A genre of your own made from a stock one records it; one built
    // from blank (or from one of yours that was) has nothing to record.
    const base = isUserGenreSlug(genre.slug)
      ? (typeof genre.madeFrom === 'string' && GENRE_BY_SLUG.has(genre.madeFrom) ? genre.madeFrom : null)
      : genre.slug;
    const mine = genreWithOverrides(genre, overrides);
    mine.slug = again ? genre.slug : `${USER_GENRE_PREFIX}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    mine.name = name;
    delete mine.draft;
    // The mood is the genre's, or the one set beside Save genre
    // (genreWithOverrides laid it on).
    if (base) {
      mine.madeFrom = base;
      mine.oneLiner = `Your own, made from ${genreBySlug(base)?.name || base}.`;
    } else {
      delete mine.madeFrom;
      mine.oneLiner = 'Your own, built from a blank genre.';
    }
    // v0.0.195: each track's voice rule is the genre's now, held or not.
    for (const id of page.TRACK_IDS) {
      const rule = page.settings.tracks?.[id]?.voiceRule;
      if (!isPlainObject(rule)) continue;
      mine.essence.instrumentation = isPlainObject(mine.essence.instrumentation) ? mine.essence.instrumentation : {};
      const per = isPlainObject(mine.essence.instrumentation.perTrack) ? mine.essence.instrumentation.perTrack : {};
      per[id] = { ...(isPlainObject(per[id]) ? per[id] : {}), voiceRule: structuredClone(rule) };
      mine.essence.instrumentation.perTrack = per;
    }
    // v0.0.203: the bass's groove rule is the genre's now, too.
    const grooveRule = page.settings.tracks?.bass?.grooveRule;
    if (isPlainObject(grooveRule)) {
      mine.essence.instrumentation = isPlainObject(mine.essence.instrumentation) ? mine.essence.instrumentation : {};
      const per = isPlainObject(mine.essence.instrumentation.perTrack) ? mine.essence.instrumentation.perTrack : {};
      per.bass = { ...(isPlainObject(per.bass) ? per.bass : {}), grooveRule: structuredClone(grooveRule) };
      mine.essence.instrumentation.perTrack = per;
    }
    // The kit's tab rules are the genre's now too (the compiler passes
    // them through; the engine holds their pools to the kit's tabs).
    for (const key of ['variantRule', 'fillRule']) {
      const rule = page.settings.tracks?.percussion?.[key];
      if (!isPlainObject(rule)) continue;
      mine.essence.instrumentation = isPlainObject(mine.essence.instrumentation) ? mine.essence.instrumentation : {};
      const per = isPlainObject(mine.essence.instrumentation.perTrack) ? mine.essence.instrumentation.perTrack : {};
      per.percussion = { ...(isPlainObject(per.percussion) ? per.percussion : {}), [key]: structuredClone(rule) };
      mine.essence.instrumentation.perTrack = per;
    }
    // The melody's motif rule and its cell are the genre's now too —
    // the cell only when it is not simply this seed's draw from the
    // genre's own opening cells (rebuild gaps, v0.0.317): kept, that one
    // draw would win every later piece, and the list would never be drawn
    // from again.
    {
      const m = page.settings.tracks?.melody;
      const drawnCell = Number.isFinite(page.settings.origin?.seed)
        ? compileGenreParams(genreWithOverrides(genre, overrides), page.settings.origin.seed)?.tracks?.melody?.motif
        : undefined;
      const ownCell = isPlainObject(m?.motif) && !(isPlainObject(drawnCell) && canonicalJson(drawnCell) === canonicalJson(m.motif));
      if (isPlainObject(m) && (isPlainObject(m.motifRule) || ownCell)) {
        mine.essence.instrumentation = isPlainObject(mine.essence.instrumentation) ? mine.essence.instrumentation : {};
        const per = isPlainObject(mine.essence.instrumentation.perTrack) ? mine.essence.instrumentation.perTrack : {};
        const entry = { ...(isPlainObject(per.melody) ? per.melody : {}) };
        if (isPlainObject(m.motifRule)) entry.motifRule = structuredClone(m.motifRule);
        if (ownCell) entry.motif = structuredClone(m.motif);
        per.melody = entry;
        mine.essence.instrumentation.perTrack = per;
      }
    }
    // "Chord loop as voiced": the loop's rule playing now is the genre's
    // (Rebuild rule, 2026-12-15) — none playing, none kept.
    mine.essence.chordLanguage = isPlainObject(mine.essence.chordLanguage) ? mine.essence.chordLanguage : {};
    if (isPlainObject(page.settings.harmony?.hookRule)) mine.essence.chordLanguage.hookRule = structuredClone(page.settings.harmony.hookRule);
    else delete mine.essence.chordLanguage.hookRule;
    // Rebuild rule (2026-12-15): the voices actually in use and their
    // sound — each built-in track's voice as it plays now, and the patch
    // of every voice a track can reach (that voice, and its voice rule's
    // pool). Nothing else: a base genre's patches for voices no track
    // plays are not kept, so the genre holds only what you can see.
    mine.essence.instrumentation = isPlainObject(mine.essence.instrumentation) ? mine.essence.instrumentation : {};
    {
      const per = isPlainObject(mine.essence.instrumentation.perTrack) ? mine.essence.instrumentation.perTrack : {};
      const patches = {};
      for (const id of page.TRACK_IDS) {
        const track = page.settings.tracks?.[id];
        if (!isPlainObject(track)) continue;
        if (TRACK_IDS_BUILTIN.includes(id) && typeof track.voice === 'string') {
          per[id] = { ...(isPlainObject(per[id]) ? per[id] : {}), voice: track.voice };
        }
        const reach = new Set();
        if (typeof track.voice === 'string') reach.add(track.voice);
        if (typeof per[id]?.voice === 'string') reach.add(per[id].voice);
        for (const entry of Array.isArray(track.voiceRule?.pool) ? track.voiceRule.pool : []) {
          const vid = isPlainObject(entry) ? entry.id : entry;
          if (typeof vid === 'string') reach.add(vid);
        }
        for (const vid of reach) {
          const patch = page.settings.patches?.[id]?.[vid];
          if (!isPlainObject(patch)) continue;
          if (!isPlainObject(patches[id])) patches[id] = {};
          patches[id][vid] = structuredClone(patch);
        }
      }
      mine.essence.instrumentation.perTrack = per;
      if (Object.keys(patches).length) mine.essence.instrumentation.patches = patches;
      else delete mine.essence.instrumentation.patches;
    }
    // v0.0.190: saving a genre a link brought replaces it — one entry, now kept.
    if (genre.transient) page.USER_GENRES = page.USER_GENRES.filter((entry) => entry.slug !== genre.slug);
    delete mine.transient;
    if (again) page.USER_GENRES = page.USER_GENRES.map((entry) => (entry.slug === mine.slug ? mine : entry));
    else page.USER_GENRES.push(mine);
    persistKey('genres', persistable(page.USER_GENRES));
    registerGenreTable();
    // The current setup is a draw of the new genre; its rules are baked in.
    page.settings.genre = mine.slug;
    delete page.settings.genreRules;
    if (isPlainObject(page.settings.origin) && page.settings.origin.kind === 'genre') page.settings.origin.id = mine.slug;
    engine.setParams({ genre: mine.slug });
    persistSettings();
    say(null);
    page.rulesModelDirty = false;
    syncGenreUI();
    { const note = visitOnlyNote('genre'); sayUnderDials(again ? `Saved your changes to "${name}".${note}` : `Saved: "${name}" is in the picker under User, and Next draws fresh pieces from it.${note}`, note ? 9000 : undefined, note ? { hold: true } : undefined); }
    askToKeep();
  }

  /**
   * "Remember on this device" still unanswered: the genre just saved lasts
   * only as long as the tab, and the open panel can cover the question. It
   * moves in under Save genre until it is answered or the panel closes.
   */
  function askToKeep() {
    const slot = document.getElementById('consent-slot');
    const panel = document.getElementById('genre-rules');
    const row = panel?.querySelector('.rules-save-row');
    if (!slot?.querySelector('button') || !row || panel.hidden || panel.contains(slot)) return;
    const home = document.createComment('consent-slot');
    slot.replaceWith(home);
    row.after(slot);
    slot.scrollIntoView?.({ block: 'center' });
    const watch = new MutationObserver(() => {
      if (!panel.hidden && slot.querySelector('button')) return;
      watch.disconnect();
      home.replaceWith(slot);
    });
    watch.observe(panel, { attributes: true, attributeFilter: ['hidden'] });
    watch.observe(slot, { childList: true, subtree: true });
  }

  return { rulesLive, buildRulesModel, renderRulesUI, applyGenreRules, saveAsMyGenre };
}
