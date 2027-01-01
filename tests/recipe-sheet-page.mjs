/**
 * The Recipe sheet is complete, and its lines go where they say.
 *
 *   npm run build && node tests/recipe-sheet-page.mjs
 *
 * The rebuild rule: any piece can be rebuilt by hand on a Blank slate, so the
 * sheet that says how must leave nothing out. On the built page:
 *
 *  1. every parameter engine.getParams() holds is changed, one at a time, and
 *     the sheet's text has to change with it. The parameters are WALKED, not
 *     listed, so a new one fails here the day it exists; the sparse ones a
 *     piece only carries when set are added from RECIPE_FIELDS and by hand.
 *     RECIPE_SHEET_OMITS is the one way out;
 *  2. every line of a playing piece is pressed: focus lands on the control
 *     that carries that name and reads that value, and nothing in the engine
 *     has moved;
 *  3. Copy as text carries every line, folded or not.
 */
import { boot, forgetDevice, waitUntil, adoptGlobals, realError } from './fixtures/page-harness.mjs';
import { RECIPE_SHEET_OMITS, recipeSheetText } from '../src/scripts/recipe-sheet.js';
import { RECIPE_FIELDS } from '../src/scripts/recipe.js';
import { VOICES } from '../src/scripts/engine-voices.js';
import { PARAM_REGISTRY } from '../src/scripts/param-registry.js';
import { MACRO_DIALS, spreadDialsFor } from '../src/scripts/spread-dials.js';

const failures = [];
const finish = () => {
  if (failures.length) {
    realError(`recipe-sheet-page FAILED (${failures.length})\n  - ${failures.slice(0, 60).join('\n  - ')}`);
    process.exit(1);
  }
};
forgetDevice();
const page = await boot('https://ambi4.work/', 'recipe-sheet');
if (page.failed) {
  realError(`recipe-sheet-page FAILED: the page did not boot: ${page.failed}`);
  process.exit(1);
}
const { win } = page;
adoptGlobals(win);
const doc = win.document;
const engine = win.__ambi4Engine;
const toggle = doc.getElementById('recipe-toggle');
if (!toggle || typeof win.__ambi4Recipe !== 'function') {
  failures.push('the page has no Recipe button beside the genre picker');
  finish();
}
const genre = doc.getElementById('genre-select');
genre.value = 'g:synthwave';
genre.dispatchEvent(new win.Event('change', { bubbles: true }));
if (!(await waitUntil(() => engine.getParams().genre === 'synthwave'))) failures.push('Synthwave did not load');
const openSheet = async () => {
  if (doc.getElementById('recipe-sheet').hidden) toggle.click();
  await waitUntil(() => doc.querySelectorAll('.recipe-line').length > 20);
};
await openSheet();

// ---- 2 and 3 first, on the piece as the genre made it ----------------------
const sections = win.__ambi4Recipe();
const lines = sections.flatMap((s) => s.lines.map((line) => ({ ...line, section: s.title })));
if (doc.querySelectorAll('.recipe-line').length !== lines.length) failures.push(`the sheet draws ${doc.querySelectorAll('.recipe-line').length} of ${lines.length} lines`);
{
  let copied = null;
  Object.defineProperty(win.navigator, 'clipboard', { configurable: true, value: { writeText: async (t) => { copied = t; } } });
  doc.getElementById('recipe-copy').click();
  await waitUntil(() => copied !== null);
  if (copied !== recipeSheetText(win.__ambi4Recipe(), 'Synthdrive')) failures.push('Copy as text is not the sheet');
  for (const line of lines) if (!String(copied).includes(`\n${line.label}: ${line.value}`)) failures.push(`the copied text has no "${line.section} ${line.label}"`);
}
// Everything a link could carry past the page's controls has one now.
if (lines.some((line) => /no control/.test(line.value))) failures.push('a line still says no control sets it');
const before = JSON.stringify(engine.getParams());
let dials = 0;
// A dial's slider holds focus; the dial around it carries the name and the flash.
const control = () => doc.activeElement?.closest('.knob') || doc.activeElement;
for (const line of lines) {
  const at = `${line.section} "${line.label}: ${line.value.slice(0, 60)}"`;
  if (!line.go) { failures.push(`${at} names no control, on a stock genre`); continue; }
  await openSheet();
  const row = doc.querySelector(`.recipe-line[data-recipe="${line.id}"]`);
  if (!row) { failures.push(`${at} is not on the sheet`); continue; }
  doc.body.focus();
  doc.activeElement?.blur?.();
  row.click();
  const landed = await waitUntil(() => {
    const a = control();
    return a && a !== doc.body && !a.closest('#recipe-sheet') && a.classList.contains('voice-picker-flash');
  }, 3000);
  const el = control();
  if (!landed) { failures.push(`${at} landed on nothing (${el?.id || el?.className})`); continue; }
  if (el.closest('[hidden]')) failures.push(`${at} landed on a control that is folded away`);
  if (line.go.track && !el.closest(`#voice-editor-${line.go.track}`)) failures.push(`${at} left the ${line.go.track} editor`);
  if (el.classList.contains('knob')) {
    dials += 1;
    // The dial wears the line's last words and reads its value.
    const label = el.querySelector('.knob-label').firstChild.textContent.replace(/ · auto$/, '');
    const value = el.querySelector('.knob-value').textContent;
    const named = line.label.endsWith(label) || (label === 'Chance' && line.label.endsWith('chance'));
    if (!named) failures.push(`${at} landed on the "${label}" dial`);
    const said = line.value.split(/, | · auto/)[0];
    const near = Math.abs(parseFloat(said) - parseFloat(value)) <= 3 && /chance|Swing|Density/.test(line.label); // stepped dials
    if (said !== value && !near) failures.push(`${at}: its dial reads "${value}"`);
  } else if (el.tagName === 'SELECT' && !/^Block/.test(line.label)) {
    const shown = (el.selectedOptions[0]?.textContent || '').replace(/ · drawn$/, '');
    // Before Play the bass has no groove yet, and its lists show the likeliest.
    if (!line.value.includes(shown) && line.value !== 'drawn') failures.push(`${at}: its list shows "${shown}"`);
  } else if (el.type === 'radio' && !el.checked) failures.push(`${at} landed on the choice that is not set`);
}
if (dials < 60) failures.push(`only ${dials} lines landed on a dial`);
if (JSON.stringify(engine.getParams()) !== before) failures.push('following the lines changed the engine');

// ---- a drift's own rules have controls, and their lines lead there --------
{
  const key = (el, value) => { el.value = value; el.dispatchEvent(new win.Event('change', { bubbles: true })); };
  const follow = async (label) => {
    if (!doc.getElementById('recipe-sheet').hidden) toggle.click();
    await openSheet();
    const line = win.__ambi4Recipe().flatMap((s) => s.lines).find((l) => l.label === label && l.go?.track === 'pad');
    if (!line) return null;
    doc.querySelector(`.recipe-line[data-recipe="${line.id}"]`).click();
    await waitUntil(() => control()?.classList.contains('voice-picker-flash') && !control().closest('#recipe-sheet'), 3000);
    const el = control();
    return { value: line.value, el, hidden: Boolean(el.closest('[hidden]')) };
  };
  const box = doc.getElementById('voice-editor-pad');
  await follow('Spread shape');
  key(box.querySelector('.drift-shape select'), 'step');
  const length = await follow('Spread length');
  if (!length || length.hidden || length.el.querySelector('.knob-value')?.textContent !== length.value || length.value !== '8 bars') failures.push(`Spread length reads "${length?.value}" and lands on ${length?.el.className}`);
  if (box.querySelector('.patch-path-number')?.hidden === false) failures.push('a path number shows before anyone asked for the same path');
  key(box.querySelector('.patch-path select'), 'same');
  if (!Number.isInteger(engine.getParams().tracks.pad.walkSeed)) failures.push('The same path each Play gave the engine no path');
  key(box.querySelector('.patch-path-number'), '4821');
  if (engine.getParams().tracks.pad.walkSeed !== 4821) failures.push(`path 4821 typed, the engine holds ${engine.getParams().tracks.pad.walkSeed}`);
  const path = await follow('Path');
  if (!path || path.hidden || !/4821/.test(path.value) || path.el.value !== 'same') failures.push(`Path reads "${path?.value}" and lands on ${path?.el.className}`);
  key(box.querySelector('.patch-path select'), 'new');
  if ('walkSeed' in engine.getParams().tracks.pad) failures.push('A new path each Play left the engine its path');
  key(box.querySelector('.drift-shape select'), 'drift');
  if (win.__ambi4Recipe().flatMap((s) => s.lines).some((l) => l.label === 'Spread length' && l.go.track === 'pad')) failures.push('a plain drift lists a Spread length it does not have');

  // A typed Variation is the percentage it reads (20 was taken as 2000%), and
  // its tiny dial, like the dial, writes every track.
  const whole = JSON.parse(JSON.stringify(engine.getParams()));
  for (const [sel, want] of [['#randomness-dial-adv .knob', '20% \u2013 60%'], ['#randomness-dial .knob', null], ['#track-extras-pad .knob', '20% \u2013 60%']]) {
    const dial = doc.querySelector(sel);
    dial.querySelector('.knob-value').click();
    const typed = dial.querySelector('input');
    typed.value = '20-60';
    typed.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    const stored = engine.getParams().tracks.pad.randomness;
    if (typeof stored !== 'object' || (want && (stored.min !== 0.2 || stored.max !== 0.6))) failures.push(`20-60 typed into ${sel} became ${JSON.stringify(stored)}`);
    const reads = dial.querySelector('.knob-value').textContent;
    if (reads !== '20% \u2013 60%') failures.push(`20-60 typed into ${sel} reads "${reads}"`);
    const bay = dial.querySelector('.knob-bay-left');
    bay.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    const missed = Object.keys(engine.getParams().tracks).filter((id) => engine.getParams().sampling[`${id}.randomness`] !== 'chord');
    if (missed.length !== (sel.includes('extras') ? 5 : 0)) failures.push(`${sel}'s tiny dial left out ${missed}`);
    bay.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Delete', bubbles: true }));
  }
  delete whole.arp.steps;
  engine.setParams(whole);

  // The arp's grid keeps its places when its Rate changes.
  const beatsOf = { '1/4': 1, '1/8': 0.5, '1/16': 0.25, '1/8T': 1 / 3 };
  const p = engine.getParams();
  p.arp.mode = 'manual';
  p.arp.rate = '1/8';
  delete p.arp.steps;
  engine.setParams(p);
  toggle.click();
  const arpEditor = doc.getElementById('voice-editor-arp');
  if (arpEditor.hidden) doc.getElementById('voice-edit-toggle-arp').click();
  await waitUntil(() => doc.getElementById('arp-rate') && arpEditor.querySelector('.seq-rows [role="gridcell"]'));
  key(doc.getElementById('arp-rate'), '1/8');
  const at = () => {
    const live = engine.getParams();
    const n = Math.ceil(4 / beatsOf[live.arp.rate] - 1e-6);
    return live.tracks.arp.sequencers[0].steps.slice(0, n).flatMap((s, i) => (s.on ? [i * beatsOf[live.arp.rate]] : []));
  };
  // Tap the third and sixth steps off, which makes the line a person's.
  for (const i of [2, 5]) {
    const cell = arpEditor.querySelectorAll('.seq-rows [role="gridcell"]')[i];
    cell.focus();
    cell.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  }
  const was = at();
  key(doc.getElementById('arp-rate'), '1/16');
  if (was.length === 8 || JSON.stringify(at()) !== JSON.stringify(was)) failures.push(`a new arp Rate moved its steps: beats ${was} became ${at()}`);
  // Auto and back: the grid stays as written while Auto picks the Rate, and
  // moves with the Rate it takes over at.
  key(doc.getElementById('arp-rate'), '1/8');
  engine.setParams({ complexity: 0.95 }); // Auto would play sixteenths
  const mode = (id) => { const input = doc.getElementById(id); input.checked = true; input.dispatchEvent(new win.Event('change', { bubbles: true })); };
  mode('arp-mode-auto');
  if (JSON.stringify(at()) !== JSON.stringify(was)) failures.push(`arp Auto rewrote its steps: beats ${was} became ${at()}`);
  mode('arp-mode-manual');
  if (engine.getParams().arp.rate !== '1/16' || JSON.stringify(at()) !== JSON.stringify(was)) failures.push(`taking the arp over from Auto at ${engine.getParams().arp.rate} moved its steps: beats ${was} became ${at()}`);
}

// ---- a track that came in a link: its own dials lead to the voice's --------
{
  const entry = { id: 'user1', label: 'Drone', family: 'melodic', voiceSet: 'pad', colourToken: '--track-user-1',
    manifest: { schema: 'ambi4.instrument/1', id: 'user1', label: 'Drone', kind: 'melodic', voiceSet: 'pad', voice: 'warm',
      dials: [{ section: 'filter', field: 'cutoff', label: 'Brightness', min: 200, max: 2000, default: 800, unit: 'Hz' }] } };
  engine.setParams({ userTracks: [entry], tracks: { user1: { state: 'on', voice: 'warm' } } });
  const line = win.__ambi4Recipe().flatMap((s) => s.lines).find((l) => /Brightness/.test(l.label));
  if (!line) failures.push('an added track\u2019s own dial is not on the sheet');
  else if (!line.go || /no control/.test(line.value)) failures.push(`an added track\u2019s own dial has no control: "${line.value}"`);
  else if (!/200 to 2000 Hz/.test(line.value)) failures.push(`an added track\u2019s own dial reads "${line.value}"`);
  if (win.__ambi4Recipe().flatMap((s) => s.lines).some((l) => /no control/.test(l.value) || !l.go)) failures.push('a line still says no control sets it');
  engine.setParams({ userTracks: [] });
}

// ---- 1. nothing is left out ------------------------------------------------
const sheet = () => recipeSheetText(win.__ambi4Recipe(), 'x');
const clone = (v) => structuredClone(v);
// A piece with every track on and every grid a person's, so nothing is inert.
{
  const p = engine.getParams();
  for (const t of Object.values(p.tracks)) {
    t.state = 'on';
    if (t.sequencers) for (const seq of t.sequencers) seq.mode = 'manual';
  }
  if (p.tracks.melody.sequencers.length < 2) p.tracks.melody.sequencers.push(clone(p.tracks.melody.sequencers[0]));
  for (const seq of p.tracks.melody.sequencers) seq.weights = p.tracks.melody.sequencers.map(() => 1);
  p.arp.mode = 'manual';
  // Unpatched from Randomness: a dial on Auto plays the macro, not its own value.
  for (const t of Object.values(p.tracks)) t.macroPatch = [];
  // The wander is the voice policy only where no rule or blend is.
  for (const t of Object.values(p.tracks)) { t.voiceRule = null; t.voiceWeights = null; }
  p.structure = 'custom';
  p.customStructure = [{ label: 'A', bars: 8, intensity: 0.4, tracks: { pad: 'on' } }, { label: 'B', bars: 4, intensity: 0.8, tracks: {} }];
  delete p.arp.steps;
  engine.setParams(p);
}
const omitted = (path) => RECIPE_SHEET_OMITS.some(({ path: pattern }) => {
  const a = pattern.split('.');
  const b = path.split('.');
  return b.length >= a.length && a.every((part, i) => part === '*' || part === b[i]);
});
const get = (o, path) => path.split('.').reduce((n, k) => (n === null || n === undefined ? undefined : n[k]), o);
const put = (o, path, value) => {
  const keys = path.split('.');
  let n = o;
  for (const k of keys.slice(0, -1)) { if (n[k] === null || typeof n[k] !== 'object') n[k] = {}; n = n[k]; }
  n[keys.at(-1)] = value;
};
const WORDS = ['off', 'auto', 'on', 'manual', 'custom', 'drone', 'G', 'aeolian', 'dorian', '3/4', 'swell', 'step', 'grow', 'down', '1/4', 'high', 'low',
  'rise', 'own', 'mixed', 'held', 'even', 'holdOne', 'and', 'section', 'piece', 'turn', 'chain', 'B', 'V', 'Kick'];
const candidates = (v, path) => {
  if (typeof v === 'boolean') return [!v];
  if (typeof v === 'number') return [v > 0.5 ? v * 0.4 : v + 0.5, v + 1, v - 1, v + 7, 0, 1, 2, 100];
  if (typeof v === 'string') return [...(/voice$|pool\.\d+\.id$/.test(path) ? Object.keys(VOICES[path.split('.')[1]] || {}).concat('invert') : []), ...WORDS];
  if (v === null) return [0.7, 0.2, 'x', { min: 0.2, max: 0.7 }];
  return [];
};
/**
 * Paths the engine keeps and never plays, each for a reason stated elsewhere:
 * a dial spread-dials.js says does nothing on that track, and the weight of a
 * lone step grid.
 */
const unheard = (path) => {
  const [, track, dial, i] = path.split('.');
  if (/^tracks\.\w+\.\w+$/.test(path) && MACRO_DIALS.includes(dial) && dial !== 'voiceWander') return !spreadDialsFor(track).includes(dial);
  if (dial === 'sequencers' && /weights/.test(path)) return base.tracks[track].sequencers.length < 2 && Number(i) === 0;
  if (path === 'tracks.percussion.density') return true; // changed below, where it is heard
  if (dial === 'driftBars') return true; // Drift has no pass to time; changed below under a shape that does
  // Read only by a cable; both are changed under one below.
  return ['lfo1.bars', 'macro1'].includes(path);
};
let tried = 0;
const base = engine.getParams();
delete base.arp.steps;
const inert = [];
/**
 * The sheet of `base` itself, which most changes start from: read once, and
 * read again every fiftieth time, because it stands for nothing if anything
 * but the change under test can move it.
 */
let baseWords = null;
let baseReads = 0;
const wordsOf = (isBase) => {
  if (!isBase) return sheet();
  baseReads += 1;
  if (baseWords !== null && baseReads % 50) return baseWords;
  const now = sheet();
  if (baseWords !== null && now !== baseWords) failures.push('the sheet of one piece changed between two readings of it');
  baseWords = now;
  return now;
};
function change(path, values, setup = null) {
  if (omitted(path) || (!setup && unheard(path))) return;
  const from = clone(base);
  if (setup) setup(from);
  engine.setParams(from);
  const was = JSON.stringify(get(engine.getParams(), path));
  const words = wordsOf(!setup);
  for (const value of values) {
    const next = clone(from);
    put(next, path, value);
    for (const t of Object.values(next.tracks)) delete t.sequencer;
    engine.setParams(next);
    if (JSON.stringify(get(engine.getParams(), path)) === was) continue;
    tried += 1;
    if (sheet() === words) failures.push(`${path} ${was} -> ${JSON.stringify(value)} changes nothing on the sheet`);
    // A sparse field stays when a later payload is silent about it.
    const undo = clone(from);
    if (get(from, path) === undefined) put(undo, path, null);
    engine.setParams(undo);
    return;
  }
  inert.push(path);
}
const walk = (node, path) => {
  if (node === null || typeof node !== 'object') { change(path, candidates(node, path)); return; }
  for (const [key, child] of Object.entries(node)) {
    const at = path ? `${path}.${key}` : key;
    if (omitted(at) || at === 'patches') continue;
    // Steps: the first lit one of each lane stands for its row.
    if (Array.isArray(node) && /\.steps(\.\w+)?$/.test(path)) {
      if (Number(key) === Math.max(0, node.findIndex((s) => s.on))) walk(child, at);
      continue;
    }
    walk(child, at);
  }
};
walk(base, '');

// What a piece only carries once it is set.
const T = 'tracks.melody';
const stepAt = `${T}.sequencers.0.steps.0`;
const span = { min: 0.2, max: 0.8 };
const SPARSE = {
  loosens: { from: 0.2, bars: 5 }, 'tracks.bass.walkingFigure': 0.4, 'tracks.bass.pattern': 1, 'tracks.bass.patternNotes': 0.7,
  'tracks.bass.patternOctaves': 0.3, 'tracks.bass.patternColour': 0.2, 'tracks.bass.patternAccents': 0.3, 'tracks.bass.patternSlides': 0.25, 'tracks.bass.patternChanges': 0.45, 'tracks.melody.fromBass': 0.4,
  ...Object.fromEntries(['pad', 'arp', 'melody', 'bass', 'texture', 'percussion'].map((id) => [`tracks.${id}.plays`, 0.5])),
  turns: { min: 8, max: 12 }, 'tracks.melody.leansIn': 0.4, 'tracks.melody.phraseForm': 'AAB',
  drive: 0.4, 'polish.glue': 0.4, 'polish.tone': -0.3, 'harmony.beats': 2, 'harmony.voicing': [{ inversion: 2, extension: 1 }, { inversion: 1, extension: -1 }, { inversion: 0, extension: 0 }, { inversion: 0, extension: 0 }],
  'harmony.hookRule': { chance: 0.5, when: 'section', order: 'turn', pool: [{ voicing: [{ inversion: 1, extension: 0 }], weight: 2 }] },
  'harmony.intro': 'V7 | I7',
  'harmony.ending': { chords: 'I7 V7 | I7', slows: 0.2 },
  'harmony.changes': { parts: { A: [{ chord: 'I', bars: 8 }], B: [{ chord: 'V7', bars: 8 }] }, order: 'AAB', odds: { plagal: 0.3, prepare: 0.4, minor: 0.5, tritone: 0.6, passing: 0.7, climb: 0.8 }, shortest: 0.5, fresh: 'section' },
  'arp.phase': 1.5, 'arp.additive': { every: 4, mode: 'grow-shrink' },
  [`${T}.voiceRule`]: { chance: 0.35, when: 'piece', order: 'turn', pool: [{ id: 'keys', weight: 1 }, { id: 'bell', weight: 3 }] },
  [`${T}.voiceWeights`]: { keys: 2, bell: 1 },
  [`${T}.motif`]: { steps: [0, 2, 4], beats: [0, 1, 2], lengths: [1, 1, 2], shape: 'rise' },
  [`${T}.motifRule`]: { chance: 0.2, when: 'phrase', order: 'turn', pool: [{ id: 'invert', weight: 2 }] },
  'tracks.bass.grooveRule': { now: { feel: 'held', articulation: 'even', anchor: 'own', cells: ['push'] }, chance: 0.4, when: 'bar', order: 'turn', pool: [{ feel: 'staccato', weight: 2 }] },
  'tracks.pad.stabs': ['x---x---'], 'tracks.melody.scaleCents': [0, 350, 702], 'tracks.melody.restBars': 2, 'tracks.melody.listens': 0.4, 'tracks.bass.walkingListens': 0.4,
  'tracks.bass.walking': 0.6, 'tracks.bass.walkingSlide': 0.3, 'tracks.bass.walkingSkips': 0.2,
  'tracks.bass.walkingHolds': 0.2, 'tracks.bass.walkingGhosts': 0.1, 'tracks.bass.walkingTriplets': 0.1, 'tracks.pad.strum': 30,
  'tracks.percussion.variantRule': { chance: 0.3, when: 'section', order: 'turn', pool: [{ tab: 0, weight: 2 }] },
  'tracks.percussion.fillRule': { chance: 0.3, when: 'section', order: 'turn', pool: [{ tab: 0, weight: 2 }] },
  [`${T}.autoThreshold`]: 0.9, [`${T}.entersAt`]: 7, [`${T}.walkSeed`]: 77, [`${T}.walkHold`]: ['level'], [`${T}.drive`]: 0.6, [`${T}.passingNotes`]: 0.7,
  [`${T}.sequencerAdvance`]: 'chain', [`${T}.stepBeats`]: 0.5, 'tracks.texture.continuous': true,
  sampling: { 'pad.level': 'chord' }, stepRule: { 'pad.level': 'up' },
  routing: [{ source: 'lfo.1', destination: 'pad.level' }],
  [`${stepAt}.gate`]: 0.5, [`${stepAt}.midi`]: 61, [`${stepAt}.tie`]: true, [`${stepAt}.group`]: 2, [`${T}.sequencers.0.hand`]: true,
};
for (const [path, value] of Object.entries(SPARSE)) {
  change(path, [value], (p) => { if (path.startsWith(stepAt)) p.tracks.melody.sequencers[0].steps[0].on = true; });
}
// Each field of each rule, in turn.
for (const [path, value] of Object.entries(SPARSE)) {
  if (!/Rule$|additive$|motif$/.test(path) || path === 'stepRule') continue;
  const inside = (node, at) => {
    if (node === null || typeof node !== 'object') {
      change(at, candidates(node, at), (p) => {
        put(p, path, clone(value));
        if (/weight$/.test(at)) put(p, `${path}.order`, 'weight'); // in turn, weights say nothing
      });
      const p = clone(base);
      put(p, path, null);
      engine.setParams(p);
      return;
    }
    for (const [key, child] of Object.entries(node)) inside(child, `${at}.${key}`);
  };
  inside(value, path);
}
// A spread on a global dial is sent at the dial's own key.
for (const [key, value, words] of [['bpm', { min: 70, max: 90 }, 'Tempo: 70 bpm \u2013 90 bpm'], ['swing', span, 'Swing: 20% \u2013 80%'],
  ['repetition', span, 'Reprise: 20% \u2013 80%'], ['reverbTail', { min: 1, max: 3 }, 'Reverb tail: 1 s \u2013 3 s'], ['complexity', { min: 0.28, max: 0.85 }, 'Energy: 20% \u2013 80%']]) {
  engine.setParams({ [key]: value });
  if (!sheet().includes(words)) failures.push(`a spread ${key} does not read "${words}"`);
  engine.setParams({ [key]: base[key] });
}
// The kit's density is heard only while the app writes the kit.
change('tracks.percussion.density', [0.4], (p) => { for (const tab of p.tracks.percussion.sequencers) tab.mode = 'auto'; });
for (const id of Object.keys(base.tracks)) change(`tracks.${id}.driftBars`, [21], (p) => { p.tracks[id].driftShape = 'rise'; });
// A kit sound's own envelope moves on its own address.
change('sampling', [{ [`percussion.patch.${base.tracks.percussion.voice}.kindAdsr.decay`]: 'chord' }], (p) => {
  put(p, `patches.percussion.${base.tracks.percussion.voice}.perKind.low.adsr.decay`, { min: 0.5, max: 2 });
});
change('lfo1.bars', [9], (p) => { p.routing = [{ source: 'lfo.1', destination: 'pad.level' }]; });
change('macro1', [0.9], (p) => { p.routing = [{ source: 'macro.1', destination: 'pad.level' }]; });
// A connection names its dial and its mover in the page's words, and leads to
// the row that sets it (followed in a browser by tests/patching-drive.mjs).
engine.setParams({ routing: [{ source: 'param.bass.level', destination: 'pad.level' }, { source: 'param.@global.complexity', destination: '@global.volume' }] });
for (const words of ['What moves Level: Bass \u00b7 Level', 'What moves Volume: Complexity (Energy)']) {
  if (!sheet().includes(words)) failures.push(`a connection does not read "${words}"`);
}
engine.setParams({ routing: [], sampling: {}, stepRule: {} });

// Every dial of every stock voice.
for (const [track, bank] of Object.entries(VOICES)) {
  if (!base.tracks[track]) continue;
  for (const [voice, entry] of Object.entries(bank)) {
    for (const [path, row] of Object.entries(PARAM_REGISTRY)) {
      if (!path.startsWith('patch.')) continue;
      const [, part, field] = path.split('.');
      const spec = entry.controls[part];
      if (!spec || (Array.isArray(spec) && !spec.includes(field === 'vowel' ? 'type' : field))) continue;
      if (field === 'osc1' || field === 'osc2') continue; // the pre-v5 spelling of the shapes
      const stock = (entry.defaults[part] || {})[field];
      const osc = ['shape1', 'shape2', 'mix', 'detune', 'octave'].includes(field);
      if (stock === undefined && field !== 'vowel' && !osc) continue;
      if (track === 'percussion' && ['shape2', 'mix', 'detune', 'octave'].includes(field)) continue;
      const [lo, hi] = row.kind === 'enum' ? [] : row.domain;
      change(`patches.${track}.${voice}.${part}.${field}`,
        row.kind === 'enum' ? row.domain.filter((v) => v !== stock) : field === 'octave' ? [1, -1] : [lo + (hi - lo) * 0.83, lo + (hi - lo) * 0.3],
        (p) => {
          p.tracks[track].voice = voice;
          if (osc && spec === true) put(p, `patches.${track}.${voice}.source.shape2`, 1);
          put(p, `patches.${track}.${voice}.filter.type`, field === 'vowel' ? 'vowel' : 'lowpass');
        });
    }
  }
}
for (const kind of ['low', 'mid', 'high']) change(`patches.percussion.${base.tracks.percussion.voice}.perKind.${kind}.adsr.decay`, [3]);
// A voice the track may move to brings its own dials.
change('patches.melody.bell.fm.depth', [3.5], (p) => { p.tracks.melody.voice = 'keys'; p.tracks.melody.voiceRule = SPARSE[`${T}.voiceRule`]; });

for (const { path } of RECIPE_FIELDS) {
  if (path === 'patches' || path === 'walks' || omitted(path)) continue; // the dials above; a drifting dial's place this instant
  const covered = get(base, path) !== undefined || Object.keys(SPARSE).includes(path)
    || Object.keys(SPARSE).includes(path.replace(/^tracks\.\w+/, 'tracks.melody'));
  if (!covered) failures.push(`RECIPE_FIELDS has ${path}, which this suite never changes`);
}
if (tried < 500) failures.push(`only ${tried} parameters were changed`);
if (process.env.RECIPE_VERBOSE) console.log(`inert to the engine: ${inert.join(', ')}`);
finish();
console.log(`recipe-sheet-page ok: ${lines.length} lines followed (${dials} dials), ${tried} parameters each show on the sheet, ${inert.length} the engine would not take`);
process.exit(0);
