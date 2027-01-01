/**
 * The Recipe sheet: the playing piece's rules as lines a person can follow
 * (docs/dial-control-plane-plan.md § 1.5). recipe.js is the machine's
 * round-trip form; this is the reader's. Every line carries the words and the
 * readout its control shows, and `go`, the control that sets it, so the page
 * can make the line a link to it.
 *
 * It exists for the rebuild rule: any piece can be rebuilt by hand on a Blank
 * slate, so the sheet has to be COMPLETE. tests/recipe-sheet-page.mjs changes
 * every parameter the engine holds, one at a time, and fails when the sheet
 * does not change with it; RECIPE_SHEET_OMITS is the only way out of that
 * test, and each entry says why it is no part of the piece.
 *
 * PURE MODULE: no DOM, no audio, no engine import (energy-map.js is the
 * Energy dial's arithmetic, pure too). The page hands in the
 * engine's params and recipe, the names its pickers use, and `soundDials`,
 * which reads a voice's dials off the voice editor's own builder.
 */

import { energyFromComplexity, entersText } from './energy-map.js';
import { scaleCentsWords } from './melody-scales.js';
import { isWrittenSlot, writtenSymbol } from './written-chords.js';

/** Params (dotted, `*` is one key) the sheet leaves out, and why. */
export const RECIPE_SHEET_OMITS = Object.freeze([
  Object.freeze({ path: 'volume', why: 'how loud you listen, not what the piece is' }),
  Object.freeze({ path: 'genre', why: 'an inert tag; the sheet’s title names it' }),
  Object.freeze({ path: 'tempoLanding', why: 'when a tempo CHANGE lands, not what plays' }),
  Object.freeze({ path: 'arp.steps', why: 'the pre-v6 mirror of the arp’s own step grid, which is listed' }),
  Object.freeze({ path: 'tracks.*.sequencer', why: 'an alias of the first step grid, which is listed' }),
  Object.freeze({ path: 'userTracks.*.colourToken', why: 'a colour' }),
  Object.freeze({ path: 'tracks.pad.swing', why: 'the pad sounds on its chord changes and has no step to swing' }),
  Object.freeze({ path: 'tracks.percussion.mono', why: 'a drum hit has no pitch to hand over: the engine never plays a kit mono' }),
  Object.freeze({ path: 'tracks.percussion.glide', why: 'the slide of a mono line, which a kit never is' }),
]);

const isSpan = (v) => v !== null && typeof v === 'object' && Number.isFinite(v.min) && Number.isFinite(v.max);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const pct = (v) => `${Math.round(v * 100)}%`;
const plain = (v) => String(Math.round(v * 100) / 100);
const times = (v) => `${plain(v)}×`;

/** A number or a span, worded as a dial's readout words it ("35% – 65%"). */
export function dialText(value, format) {
  if (!isSpan(value)) return format(value);
  const [lo, hi] = [format(value.min), format(value.max)];
  return lo === hi ? lo : `${lo} – ${hi}`;
}

/** The value as a dial of this step stores it, so a readout rounds alike. */
const stepped = (v, lo, step) => +(lo + Math.round((v - lo) / step) * step).toPrecision(12);
const panText = (v) => {
  const n = Math.round(clamp(v, -1, 1) * 100);
  return n === 0 ? 'C' : n < 0 ? `L${-n}` : `R${n}`;
};
const timingText = (v) => {
  const ms = Math.round(stepped(clamp(v, -1, 1), -1, 0.02) * 25);
  return ms === 0 ? '0ms' : `${ms > 0 ? '+' : ''}${ms}ms`;
};
const swingText = (v) => (v <= 0.005 ? 'Straight' : pct(v));
const holdText = (v) => (v <= 0.0001 ? 'Hold' : pct(v));
const driveText = (v) => (v > 0 ? pct(v) : 'Off');
const toneText = (v) => (v === 0 ? 'Flat' : v < 0 ? `Dark ${pct(-v)}` : `Bright ${pct(v)}`);

const SAMPLING_WORDS = Object.freeze({ note: 'every note', chord: 'every chord', section: 'every section' });
const STEP_RULE_WORDS = Object.freeze({
  walk: 'random walk', up: 'walk up', down: 'walk down', pingpong: 'ping-pong', cycle: 'cycle',
});
const WHEN_WORDS = Object.freeze({
  bar: 'each bar', section: 'each section', piece: 'each piece', phrase: 'each phrase', pass: 'each time round',
});
const DRIFT_WORDS = Object.freeze({
  drift: 'Drift', rise: 'Rise', fall: 'Fall', swell: 'Swell', cycle: 'Cycle (LFO)', step: 'Step (hold)',
});
const NUMERALS = Object.freeze(['i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii']);
const INVERSIONS = Object.freeze(['root', '1st', '2nd']);
const GROOVE_WORDS = Object.freeze({
  held: 'Held', mixed: 'Mixed', staccato: 'Staccato',
  even: 'Even', longShort: 'Long-short', shortLong: 'Short-long', holdOne: 'Hold one',
  kick: 'On the kick', own: 'Own stride',
  and: 'The and', push: 'The push', pickup: 'Pickup', straddle: 'Straddle',
});
const MOTIF_SHAPES = Object.freeze({ rise: 'rising', fall: 'falling', arch: 'arched', dip: 'dipping', own: 'your own' });
const MOTIF_OPS = Object.freeze({
  repeat: 'Repeat', transpose: 'Transpose', displace: 'Displace', invert: 'Invert', retrograde: 'Backwards',
});
const ARP_PATTERNS = Object.freeze({ up: 'Up', down: 'Down', updown: 'Up-down', random: 'Random' });
const ARP_RATES = Object.freeze({ '1/8T': '1/8 triplet' });
const NOTE_VALUES = Object.freeze([
  [1, 'crotchets'], [0.5, 'quavers'], [0.25, 'semiquavers'], [0.125, 'demi-semiquavers'],
  [0.0625, 'hemi-demi-semiquavers'], [2 / 3, 'crotchet triplets'], [1 / 3, 'quaver triplets'],
  [1 / 6, 'semiquaver triplets'], [1 / 12, 'demi-semiquaver triplets'],
]);
const noteValue = (beats) => (NOTE_VALUES.find(([rung]) => Math.abs(rung - beats) < 1e-9) || [0, `${plain(beats)} beats`])[1];
const NOTE_NAMES = Object.freeze(['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B']);
const noteName = (midi) => `${NOTE_NAMES[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`;

const chanceText = (chance, hold = 'Hold') => (chance === null || chance === undefined
  ? 'Auto' : dialText(chance, (v) => (v <= 0 ? hold : pct(v))));

/** A pool as its rule words it, with the exact weights a person would type. */
function poolText(pool, order, name, words) {
  if (!Array.isArray(pool)) return words.auto || words.empty;
  if (!pool.length) return words.empty;
  const rows = pool.map((entry) => {
    const w = Number(entry.weight);
    return order !== 'turn' && Number.isFinite(w) && w !== 1 ? `${name(entry)} ×${plain(w)}` : name(entry);
  });
  return `${rows.join(' › ')} · ${order === 'turn' ? 'in turn' : order === 'other' ? 'by weight, always a change' : 'by weight'}`;
}

const numeral = (slot) => {
  if (typeof slot === 'string') return slot;
  if (isWrittenSlot(slot)) return writtenSymbol(slot);
  const base = NUMERALS[clamp(Math.round(slot.degree ?? 0), 0, 6)];
  const ext = Math.round(slot.extension ?? 0);
  return ext >= 1 ? `${base}9` : ext === 0 ? `${base}7` : base;
};
const voicingText = (voicing) => voicing
  .map((slot) => `${INVERSIONS[slot.inversion] || 'root'}${slot.extension > 0 ? '+' : slot.extension < 0 ? '-' : ''}`).join(' ');

/** The song form's rules and choices as the Rules panel names them. */
const CHANGE_WORDS = { plagal: 'To the IV', prepare: 'Lead-ins', minor: 'Minor lead', tritone: 'Slide in', passing: 'Passing', climb: 'Climb' };
const FRESH_WORDS = { pass: 'every time round', section: 'after a new section', piece: 'once a piece' };

function grooveText(choice) {
  if (!choice) return 'drawn';
  const bits = ['feel', 'articulation', 'anchor'].filter((k) => choice[k]).map((k) => GROOVE_WORDS[choice[k]] || choice[k]);
  if (Array.isArray(choice.cells)) {
    bits.push(choice.cells.length ? choice.cells.map((c) => GROOVE_WORDS[c] || c).join(' + ') : 'No offbeat');
  }
  return bits.length ? bits.join(' · ') : 'drawn';
}

/** The lit steps of one lane, those set alike said together. */
function stepsText(steps, count, gates) {
  const groups = new Map();
  steps.slice(0, count).forEach((s, i) => {
    if (!s || !s.on) return;
    const words = [
      `velocity ${Math.round(s.vmin * 100)} to ${Math.round(s.vmax * 100)}%`,
      isSpan(s.prob)
        ? `probability ${Math.round(s.prob.min * 100)} to ${Math.round(s.prob.max * 100)}%, drifting`
        : `probability ${Math.round((s.prob ?? 1) * 100)}%`,
      gates && Number.isFinite(s.gate) ? `length ${s.gate.toFixed(2)} of a step` : '',
      Number.isFinite(s.midi) ? `pinned to ${noteName(s.midi)}` : '',
      s.tie === true ? 'tied to the next step' : '',
      Number.isFinite(s.group) ? `group ${s.group + 1}` : '',
    ].filter(Boolean).join(', ');
    if (!groups.has(words)) groups.set(words, []);
    groups.get(words).push(i + 1);
  });
  if (!groups.size) return 'every step off';
  return [...groups].map(([words, at]) => `${at.length === 1 ? 'step' : 'steps'} ${at.join(' ')} (${words})`).join('; ');
}

/**
 * The sheet: `[{ id, title, lines: [{ id, label, value, now, go }] }]`.
 *
 * `now` marks what plays (the rule primitive's Now); the rest sits behind the
 * section's "more". `go` is `{ sel, track?, tab?, kind?, simple? }`: the
 * control's selector, the voice editor that holds it, the step or kit tab to
 * show first, and whether it lives on Simple.
 *
 * ctx = {
 *   params, recipe,                engine.getParams() / getRecipe()
 *   hook,                          getResolved().hook, or null
 *   tracks,                        [{ id, label, tuned, swings, percussive, user }]
 *   names: { mode, structure, voice(track, id), voiceSet(id), laneKind,
 *            dial(address, within), source(source, within) },
 *   bank(track),                   the voice ids a wander may draw
 *   spreadDials(track),            the feel-row dials that track shows
 *   dials: { swing, density, driftRate, … },  which optional dials the build has
 *   stepsPerBar(track),
 *   soundDials(track, voice, changedOnly),  [{ section, label, text, field, kind, kindLabel }]
 *   joins(track), kitDensity(),    the controls that set Joins at and the kit's Density
 *   enters(track),                 the control that sets Enters
 *   plays(track),                  the control that sets Plays
 * }
 */
export function buildRecipeSheet(ctx) {
  const { params: p, recipe: r } = ctx;
  const sections = [];
  let lines = null;
  const section = (id, title) => {
    lines = [];
    sections.push({ id, title, lines });
  };
  const add = (label, value, go, now = false) => {
    lines.push({ id: `${sections[sections.length - 1].id}-${lines.length}`, label, value, now, go: go || null });
  };

  /** What a spread's two tiny dials say, after its readout. */
  const walk = (key) => {
    const bits = [];
    const [, owner, dial] = /^([^.]+)\.(.+)$/.exec(key);
    const held = p.tracks[owner]?.walkHold;
    // A connection takes a held spread over, so it is the mover's line that says it.
    if (held && held.includes(dial) && !(p.routing || []).some((edge) => edge.destination === key)) return ', never moves';
    if (p.sampling && p.sampling[key]) bits.push(SAMPLING_WORDS[p.sampling[key]] || p.sampling[key]);
    if (p.stepRule && p.stepRule[key]) bits.push(STEP_RULE_WORDS[p.stepRule[key]] || p.stepRule[key]);
    return bits.length ? `, moves ${bits.join(', ')}` : '';
  };
  /** A voice dial's address; a kit sound's own envelope moves as kindAdsr. */
  const soundKey = (id, voice, dial) => `${id}.patch.${voice}.${dial.kind ? dial.field.replace(/^adsr\./, 'kindAdsr.') : dial.field}`;
  /** What moves a spread instead of its own drift, one line a connection. */
  const addMovers = (scope) => {
    for (const { source, destination } of p.routing || []) {
      if (destination.slice(0, destination.indexOf('.')) !== scope) continue;
      const mover = source === 'macro.1' ? `Macro 1 at ${pct(p.macro1)}`
        : source === 'lfo.1' ? `LFO 1, ${p.lfo1.bars} ${p.lfo1.bars === 1 ? 'bar' : 'bars'} long`
          : ctx.names.source(source, scope);
      const sel = `.patch-row[data-address="${destination}"] select`;
      add(`What moves ${ctx.names.dial(destination, scope)}`, mover, scope === '@global' ? { sel: `#adv-patching ${sel}` } : { track: scope, sel });
    }
  };

  // ---- the piece -----------------------------------------------------------
  const global = (key, format, scale = 1) => {
    const v = p.spans && p.spans[key] ? p.spans[key] : p[key];
    const by = (x) => format(x * scale);
    return dialText(v, by) + walk(`@global.${key}`);
  };
  section('piece', 'Piece');
  add('Tempo', global('bpm', (v) => `${Math.round(v)} bpm`, p.speed ?? 1), { sel: '#speed-dial-adv .knob' }, true);
  add('Time signature', p.timeSignature, { sel: '#timeSignature' }, true);
  add('Root', p.root, { sel: '#root' }, true);
  add('Scale', ctx.names.mode[p.mode] || p.mode, { sel: '#mode' }, true);
  add('Structure', ctx.names.structure[p.structure] || p.structure, { sel: '#structure' }, true);
  const labelOf = Object.fromEntries(ctx.tracks.map((t) => [t.id, t.label]));
  (r.customStructure || []).forEach((block, i) => {
    const plays = Object.entries(block.tracks || {}).filter(([id]) => labelOf[id])
      .map(([id, state]) => `${labelOf[id]} ${state === 'on' ? 'always plays' : 'never plays'}`);
    add(`Block ${i + 1}`, [
      `${block.label}${block.title ? ` “${block.title}”` : ''}`, `${block.bars} bars`, `intensity ${pct(block.intensity)}`, ...plays,
    ].join(', '), { sel: '#structure-blocks select', fallback: '#structure', nth: i });
  });
  // Energy, not Complexity: the two dials set the same value, but Advanced's
  // Complexity turns into an estimate once structure or a track is hand-set.
  add('Energy', global('complexity', (v) => pct(energyFromComplexity(v))), { sel: '#energy-dial .knob', simple: true }, true);
  add('Reprise', global('repetition', pct), { sel: '#repetition-dial .knob' });
  add('Swing', global('swing', swingText), { sel: '#swing-dial .knob' });
  add('Reverb tail', global('reverbTail', (v) => `${plain(v)} s`), { sel: '#reverb-tail-dial .knob' });
  const polish = p.polish || {};
  add('Glue', driveText(polish.glue || 0), { sel: '#glue-dial .knob' });
  add('Drive', driveText(p.drive || 0), { sel: '#drive-dial .knob' });
  add('Tone', toneText(polish.tone || 0), { sel: '#tone-dial .knob' });
  addMovers('@global');

  // ---- the chords ----------------------------------------------------------
  const h = p.harmony;
  section('chords', 'Chords');
  const playing = ctx.hook && ctx.hook.degrees.length
    ? ctx.hook.degrees.map((degree, i) => numeral(ctx.hook.written ? ctx.hook.written[i]
      : { degree, extension: ctx.hook.voicing[i].extension })).join(' ') : '';
  add('Chords', h.seed && h.seed.length ? h.seed.map(numeral).join(' ')
    : `the app is choosing${playing ? `; now ${playing}` : ''}`, { sel: '.progression-input' }, true);
  if (h.seed && h.seed.some((slot) => slot.bars)) {
    add('Bars each', h.seed.map((slot) => slot.bars ?? 'as Chord length says').join(' '), { sel: '.progression-input' });
  }
  if (h.intro) add('Intro', h.intro, { rules: true, sel: '#genre-rules-intro' });
  if (h.ending) add('Ending', `${h.ending.chords}${h.ending.slows > 0 ? `, slowing ${Math.round(h.ending.slows * 100)}%` : ''}`, { rules: true, sel: '#genre-rules-ending' });
  if (p.turns) add('Turns', p.turns.min === p.turns.max ? `${p.turns.min} bars` : `${p.turns.min}–${p.turns.max} bars`, { rules: true, sel: '#genre-rules-ending-ui [data-field="essence.turns"] .knob' });
  if (p.loosens) add('Loosens up', `opens at ${pct(p.loosens.from)}, all of it ${p.loosens.bars} ${p.loosens.bars === 1 ? 'bar' : 'bars'} after the last track is in`, { rules: true, sel: '#genre-rules-ending-ui [data-field="essence.loosens.from"] .knob' });
  if (h.changes) {
    const { parts, order, odds, shortest, fresh } = h.changes;
    const go = (sel) => ({ rules: true, sel });
    add('Song form', `${order}; ${Object.entries(parts).map(([id, part]) => `${id}: ${part.map(({ chord, bars }) => `${chord} ${bars}`).join(', ')}`).join('; ')} (bars)`, go('#genre-rules-form-order'), true);
    add('Song form rules', Object.entries(odds).map(([id, odd]) => `${CHANGE_WORDS[id]} ${Math.round(odd * 100)}%`).join(', '), go('#genre-rules-form-dials .knob'));
    add('New chords', `${FRESH_WORDS[fresh]}, no chord a rule makes under ${shortest === 0.5 ? 'half a bar' : 'one bar'}`, go('.rules-form-fresh'));
  }
  const voicing = r.harmony && r.harmony.voicing;
  add('Voicing', voicing ? voicingText(voicing) : 'as the loop is written',
    { sel: '#hook-rule-host .rule-now-value' }, true);
  const hookRule = h.hookRule || { chance: null, when: 'pass', pool: [], order: 'weight' };
  add('Loop chance', `${chanceText(hookRule.chance)}, ${WHEN_WORDS[hookRule.when]}`, { sel: '#hook-rule-host .rule-chance-slot .knob' });
  add('Voicing pool', poolText(hookRule.pool, hookRule.order, (entry) => voicingText(entry.voicing),
    { empty: 'empty, the loop’s own moves' }), { sel: '#hook-rule-pool' });
  add('Chord length', Number.isInteger(h.beats) ? `${h.beats} ${h.beats === 1 ? 'beat' : 'beats'}`
    : h.rhythm === 'auto' ? 'Auto' : h.rhythm === 'section' ? 'One per section'
      : `${h.rhythm} ${h.rhythm === 1 ? 'bar' : 'bars'}`, { sel: '#chordLength' }, true);

  // ---- the tracks ----------------------------------------------------------
  // Swing and Density stay on the global dial until one track leaves Auto; the
  // editors show their own copies only then, and so does the sheet.
  const perTrack = (key, which) => ctx.tracks.some((t) => t[which] && p.tracks[t.id] && (p.tracks[t.id][key] ?? null) !== null);
  const swingPerTrack = perTrack('swing', 'swings');
  const densityPerTrack = perTrack('density', 'tuned');
  const blockPlays = (id) => (r.customStructure || []).some((block) => (block.tracks || {})[id] === 'on');
  for (const { id, label, tuned, swings, percussive, user } of ctx.tracks) {
    const t = p.tracks[id];
    if (!t) continue;
    const rt = (r.tracks && r.tracks[id]) || {};
    const inEditor = (sel, more) => ({ track: id, sel, ...more });
    section(id, label);
    if (user) {
      add('Added track', `${label}, ${user.family === 'percussive' ? 'a kit' : 'a tune'} on the ${ctx.names.voiceSet(user.voiceSet)} voices`,
        { sel: `#track-lamp-${id}` }, true);
    }
    add('State', { off: 'Off', auto: 'Auto', on: 'On' }[t.state], { sel: `#track-lamp-${id}` }, true);
    // An Off track sounds nothing it holds, unless a structure block turns it on.
    if (t.state === 'off' && !blockPlays(id)) continue;
    add('Voice', ctx.names.voice(id, t.voice), { sel: `#track-voice-${id}` }, true);
    add('Level', dialText(t.level, pct) + walk(`${id}.level`), { sel: `#track-level-${id} .knob` }, true);
    add('Randomness', (t.hold === true ? 'Hold' : dialText(t.randomness, holdText)) + walk(`${id}.randomness`),
      { sel: `#track-extras-${id} .knob` }, true);

    const joins = t.autoThreshold ?? rt.autoThreshold;
    if (t.plays) add('Plays', `${pct(t.plays)}, in turns${t.state === 'auto' ? '' : ', when on Auto'}`, ctx.plays(id));
    else if (typeof joins === 'number') add('Joins at', pct(joins), ctx.joins(id));
    const enters = t.entersAt ?? rt.entersAt;
    if (typeof enters === 'number') add('Enters', entersText(enters), ctx.enters(id));

    // The voice rule, or what a track without one does: the blend a link may
    // carry, else the wander over its own bank.
    const weights = t.voiceWeights;
    const wander = t.macroPatch.includes('voiceWander') ? null : t.voiceWander;
    const rule = t.voiceRule || (weights
      ? { chance: 1, when: 'section', order: 'weight', pool: Object.entries(weights).filter(([, w]) => w > 0).map(([v, weight]) => ({ id: v, weight })) }
      : { chance: wander, when: 'bar', order: 'weight', pool: ctx.bank(id).map((v) => ({ id: v, weight: 1 })) });
    add('Voice chance', `${chanceText(rule.chance)}, ${WHEN_WORDS[rule.when]}${walk(`${id}.vary.voice`)}`,
      inEditor('.rule[data-rule="voice"] .rule-chance-slot .knob'));
    add('Voice pool', poolText(rule.pool, rule.order, (entry) => ctx.names.voice(id, entry.id),
      { empty: 'empty, the voice you picked, and only that' }), inEditor(`#voice-rule-pool-${id}`));

    if (id === 'bass' && rt.grooveRule) {
      const g = rt.grooveRule;
      add('Groove', grooveText(g.now), inEditor('#groove-now-feel'), true);
      add('Groove chance', `${chanceText(g.chance)}, ${WHEN_WORDS[g.when]}`, inEditor('.rule[data-rule="groove"] .rule-chance-slot .knob'));
      add('Groove pool', poolText(g.pool, g.order, grooveText, { empty: 'empty, the groove holds' }), inEditor('#groove-rule-pool'));
    }
    if (id === 'bass') {
      for (const [key, name] of [['walking', 'Walk'], ['walkingFigure', 'Walk figure'], ['walkingSlide', 'Walk slide in'], ['walkingSkips', 'Walk skips'], ['walkingHolds', 'Walk holds'], ['walkingGhosts', 'Walk ghosts'], ['walkingTriplets', 'Walk triplets'], ['walkingListens', 'Bass listens'], ['pattern', 'Pattern'], ['patternNotes', 'Pattern notes'], ['patternOctaves', 'Pattern octaves'], ['patternColour', 'Pattern colour'], ['patternAccents', 'Pattern accents'], ['patternSlides', 'Pattern slides'], ['patternChanges', 'Pattern changes']]) {
        if (t[key] > 0) add(name, pct(t[key]), ctx.walking(key));
      }
    }
    if (id === 'pad' && t.stabs) add('Chord rhythm', t.stabs.join(' then '), ctx.stabs());
    if (id === 'pad' && t.strum) add('Strum', `${t.strum} ms a note`, ctx.strum());
    if (id === 'melody') {
      if (t.scaleCents) add('Melody scale', scaleCentsWords(t.scaleCents), ctx.melodyScale());
      if (t.listens > 0) add('Melody listens', pct(t.listens), ctx.feel('listens'));
      if (t.fromBass > 0) add('Melody from the bass', pct(t.fromBass), ctx.feel('fromBass'));
      if (t.phraseForm) add('Melody phrases', t.phraseForm, { rules: true, sel: '#genre-rules-phrase-form' });
      if (t.leansIn > 0) add('Leans in', pct(t.leansIn), ctx.feel('leansIn'));
      if (t.restBars > 0) add('Leaves free', `${t.restBars} of every 4 bars`, ctx.feel('restBars'));
      const cell = rt.motif;
      add('Motif', cell ? `${MOTIF_SHAPES[cell.shape] || cell.shape} · ${cell.steps.join(' ')}, beats ${cell.beats.map(plain).join(' ')}, lengths ${cell.lengths.map(plain).join(' ')}`
        : 'drawn as it plays', inEditor('.rule[data-rule="motif"] .rule-now-value'), true);
      const m = t.motifRule || { chance: null, when: 'section', pool: null, order: 'weight' };
      add('Motif chance', `${chanceText(m.chance)}, ${WHEN_WORDS[m.when]}`, inEditor('.rule[data-rule="motif"] .rule-chance-slot .knob'));
      add('Motif pool', poolText(m.pool, m.order, (entry) => MOTIF_OPS[entry.id] || entry.id,
        { empty: 'empty, the cell stated plain every bar', auto: 'the engine’s own mix' }), inEditor('#motif-rule-pool'));
    }

    // The feel row, in the editor's own order.
    const spread = {
      pan: ['Pan', panText], timing: ['Timing', timingText], dynamics: ['Dynamics', pct],
      octaveWander: ['Octave wander', pct], passingNotes: ['Passing notes', pct],
    };
    const walkKey = { dynamics: 'vary.volume', octaveWander: 'vary.pitch', passingNotes: 'passingNotes' };
    for (const dial of ctx.spreadDials(id)) {
      const [name, format] = spread[dial];
      const v = t[dial] ?? 0;
      let text = dialText(v, format);
      if (t.macroPatch.includes(dial)) {
        const mid = isSpan(v) ? (v.min + v.max) / 2 : v;
        text = (dial === 'pan' || dial === 'timing') && Math.abs(mid) >= 0.005 ? `${format(mid)} Auto` : 'Auto';
      }
      add(name, text + (walkKey[dial] ? walk(`${id}.${walkKey[dial]}`) : ''), inEditor(`[data-spread-dial="${dial}"] .knob`));
    }
    if (tuned) add('Dissonance', dialText(t.dissonance ?? 0, pct) + walk(`${id}.dissonance`), inEditor('.dissonance-knob .knob'));
    add('Drift rate', times(t.driftRate ?? 1), inEditor('.drift-knob .knob'));
    add('Spread shape', DRIFT_WORDS[t.driftShape] || t.driftShape, inEditor('.drift-shape select'));
    // Drift has no pass to time; every other shape does.
    if (t.driftShape !== 'drift') add('Spread length', `${t.driftBars} ${t.driftBars === 1 ? 'bar' : 'bars'}`, inEditor('.patch-spread-length .knob'));
    if (Number.isInteger(t.walkSeed)) add('Path', `The same path each Play, number ${t.walkSeed}`, inEditor('.patch-path select'));
    if (swings && swingPerTrack) {
      add('Swing', (t.swing === null || t.swing === undefined ? 'Auto' : dialText(t.swing, swingText)) + walk(`${id}.swing`),
        inEditor('.track-swing-knob .knob'));
    }
    if (tuned && densityPerTrack) {
      add('Density', (t.density === null || t.density === undefined ? 'Auto' : dialText(t.density, times)) + walk(`${id}.density`),
        inEditor('.track-density-knob .knob'));
    }
    // The kit the app writes is as busy as the genre's Density says.
    if (!tuned && (t.density ?? null) !== null && (t.sequencers || []).some((tab) => tab.mode !== 'manual')) {
      add('Density', dialText(t.density, times), ctx.kitDensity());
    }
    if (id === 'pad') add('Breath', pct(p.padBreath), inEditor('.pad-breath-knob .knob'));
    add('Drive', driveText(t.drive || 0), inEditor('[data-track-field="drive"] .knob'));
    if (tuned) {
      add('Poly or Mono', t.mono === true ? 'Mono' : 'Poly', inEditor(`#voice-mode-${id}-${t.mono === true ? 'mono' : 'poly'}`));
      add('Glide', dialText(t.glide ?? 0, (v) => (v <= 0.005 ? 'Off' : pct(v))) + walk(`${id}.glide`), inEditor('.glide-knob .knob'));
    }
    if (id === 'texture') {
      add('Drifts or Continuous', t.continuous === true ? 'Continuous' : 'Drifts',
        inEditor(`#texture-flow-texture-${t.continuous === true ? 'continuous' : 'drifts'}`));
    }
    if (id === 'arp') {
      const a = p.arp;
      const auto = a.mode === 'auto';
      const now = (r.arp && auto) ? r.arp : a;
      const by = auto ? ' · auto' : '';
      add('Arpeggiator', auto ? 'Auto' : 'Manual', inEditor(`#arp-mode-${a.mode}`), true);
      add('Pattern', `${ARP_PATTERNS[now.pattern] || now.pattern}${by}`, inEditor('#arp-pattern'));
      add('Rate', `${ARP_RATES[now.rate] || now.rate}${by}`, inEditor('#arp-rate'));
      add('Octaves', `${now.octaves}${by}`, inEditor('#arp-octaves .knob'));
      add('Gate', pct(a.gate), inEditor('#arp-gate .knob'));
      add('Phase', a.phase > 0 ? `${Math.round(a.phase * 10) / 10}%` : 'off', inEditor('#arp-phase .knob'));
      add('Additive', a.additive && a.additive.every >= 1 ? `every ${a.additive.every}` : 'off', inEditor('#arp-additive .knob'));
      if (a.additive && a.additive.every >= 1) {
        add('Shape', a.additive.mode === 'grow-shrink' ? 'Grow, then shrink' : 'Grow, then again', inEditor('#arp-shape'));
      }
    }

    // The step grid: the app's own line, or the steps a person set.
    const tabs = Array.isArray(t.sequencers) ? t.sequencers : [];
    if (tabs.length) {
      const many = tabs.length > 1;
      if (tabs.some((tab) => tab.mode === 'manual') && id !== 'arp') {
        add('Grid', noteValue(t.stepBeats ?? 0.25), inEditor('.seq-res-step:not(:disabled)'));
      }
      if (percussive && t.lanes) {
        add('Lanes', t.lanes.map((lane) => `${lane.label} plays ${ctx.names.laneKind[lane.kind] || lane.kind}`).join(', '),
          inEditor('.seq-lane-name'));
      }
      tabs.forEach((tab, i) => {
        const at = many ? `Tab ${i + 1} ` : '';
        const go = (row) => inEditor('.seq-rows [role="gridcell"]', { tab: many ? i : undefined, lane: row });
        if (tab.mode !== 'manual') {
          add(`${at}${many ? 'steps' : 'Steps'}`, 'the app writes them', go(null));
          return;
        }
        const yours = tab.hand === true ? ', written by hand' : '';
        const count = ctx.stepsPerBar(id);
        if (Array.isArray(tab.steps)) add(`${at}${many ? 'steps' : 'Steps'}`, stepsText(tab.steps, count, true) + yours, go(null));
        else {
          for (const lane of t.lanes || []) {
            if (Array.isArray(tab.steps[lane.id])) add(`${at}${lane.label} steps`, stepsText(tab.steps[lane.id], count, false) + yours, go(lane.label));
          }
        }
      });
      if (many) {
        const row = (list) => list.map((w, i) => `tab ${i + 1} ×${plain(w)}`).join(', ');
        const rows = tabs.map((tab) => row(tab.weights));
        const same = rows.every((words) => words === rows[0]);
        add('Tabs play', t.sequencerAdvance === 'chain' ? 'In turn'
          : `By weight: ${same ? rows[0] : rows.map((words, i) => `after tab ${i + 1}, ${words}`).join('; ')}`,
        inEditor(`#seq-order-${id}-${t.sequencerAdvance === 'chain' ? 'chain' : 'weights'}`, { fallback: `#seq-pick-${id}-0` }));
      }
      if (percussive) {
        const tabName = (entry) => `Tab ${entry.tab + 1}`;
        for (const [key, name, slug, hold, empty] of [
          ['variantRule', 'Variant', 'variant', 'Hold', 'empty, the tab playing, and only that'],
          ['fillRule', 'Fill', 'fill', 'Off', 'empty, no fills'],
        ]) {
          const tabRule = t[key];
          if (!tabRule) continue;
          add(`${name} chance`, `${chanceText(tabRule.chance, hold)}, ${WHEN_WORDS[tabRule.when]}`, inEditor(`.rule[data-rule="kit-${slug}"] .rule-chance-slot .knob`));
          add(`${name} pool`, poolText(tabRule.pool, tabRule.order, tabName, { empty }), inEditor(`#kit-${slug}-pool`));
        }
      }
    }

    // The sound: every dial the voice's editor shows, then what the person or
    // the genre changed on the other voices this track may move to.
    const sound = ctx.soundDials(id, t.voice, false);
    // A track that came in a link may name its own dials (its manifest): each
    // is one of the voice's, set where that one is.
    for (const named of (user && user.manifest ? user.manifest.dials : [])) {
      const dial = sound.find((entry) => !entry.kind && entry.field === `${named.section}.${named.field}`);
      const unit = named.unit ? ` ${named.unit}` : '';
      add(`Track dial ${named.label}`, `${dial ? dial.text : 'this voice has no such dial'}, meant for ${plain(named.min)} to ${plain(named.max)}${unit}, ${plain(named.default)}${unit} to begin with`,
        dial ? inEditor(dial.sel) : { sel: `#track-voice-${id}` });
    }
    for (const dial of sound) {
      add(`${dial.kindLabel ? `${dial.kindLabel} ` : ''}${dial.section} ${dial.label}`,
        dial.text + walk(soundKey(id, t.voice, dial)),
        inEditor(dial.sel, { kind: dial.kind || undefined }));
    }
    const mayWander = t.voiceRule || weights ? rule.chance !== 0 || !rule.pool.some((entry) => entry.id === t.voice)
      : wander === null || (isSpan(wander) ? wander.max : wander) > 0;
    for (const other of mayWander ? rule.pool : []) {
      if (other.id === t.voice || !(p.patches[id] || {})[other.id]) continue;
      for (const dial of ctx.soundDials(id, other.id, true)) {
        add(`${ctx.names.voice(id, other.id)}: ${dial.kindLabel ? `${dial.kindLabel} ` : ''}${dial.section} ${dial.label}`,
          dial.text + walk(soundKey(id, other.id, dial)), { sel: `#track-voice-${id}` });
      }
    }

    addMovers(id);
  }
  return sections;
}

/** The sheet as text: a heading per section, one "Label: value" line each. */
export function recipeSheetText(sections, title) {
  return [
    `Ambi4 recipe: ${title}`,
    'Rebuild it by hand from a Blank slate: set each line on the control it names.',
    ...sections.map(({ title: head, lines }) => `\n${head.toUpperCase()}\n${lines.map((line) => `${line.label}: ${line.value}`).join('\n')}`),
  ].join('\n');
}
