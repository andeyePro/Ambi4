/**
 * A song form entered by hand in Rules — run with:
 *   npm run build && node tests/chord-changes-page.mjs
 *
 * Presses the start buttons, builds a form chord by chord, turns the dials,
 * and reads the ENGINE's stored form and opening chords; then the chart of
 * the chords last made, Make new chords, an edit in the Chord editor, Save
 * genre, and a share link opened by a second device.
 */
import {
  applyRules, boot, forgetDevice, seedWith, waitUntil, adoptGlobals, realError, clipboard, consoleErrors,
} from './fixtures/page-harness.mjs';
import { CHANGE_RULES, CHANGE_STARTS, makeChanges } from '../src/scripts/chord-changes.js';
import { writtenSymbol } from '../src/scripts/written-chords.js';

const failures = [];
const ok = (value, what) => { if (!value) failures.push(what); };
const same = (got, want, what) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) failures.push(`${what}: ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`);
};
forgetDevice();
const page = await boot('https://ambi4.work/', 'form', seedWith({ generator: { genre: 'techno-tools', origin: { kind: 'genre', id: 'techno-tools', seed: 5 } } }));
if (page.failed) {
  realError(`chord-changes-page FAILED — the page did not boot: ${page.failed}`);
  process.exit(1);
}
const { win } = page;
adoptGlobals(win);
const doc = win.document;
const engine = win.__ambi4Engine;
const $ = (sel) => doc.querySelector(sel);
const fire = (el, type) => el.dispatchEvent(new win.Event(type, { bubbles: true }));
const choose = (el, value) => { el.value = value; fire(el, 'change'); };
const harmony = () => engine.getParams().harmony;
const error = () => { const el = doc.getElementById('genre-rules-error'); return el.hidden ? '' : el.textContent; };
const loop = () => (harmony().seed || []).map((slot) => `${slot.quality ? writtenSymbol(slot) : slot.degree}${slot.bars ? `:${slot.bars}` : ''}`).join(' ');
const barsOf = () => (harmony().seed || []).reduce((sum, slot) => sum + slot.bars, 0);
const button = (label, box = $('#genre-rules-form-ui')) => [...box.querySelectorAll('button')].find((b) => b.textContent === label);
const part = (id) => $(`#genre-rules-form-ui [data-part="${id}"]`);
const dial = (id) => $(`#genre-rules-form-dials [data-field="essence.changes.${id}"] input`)
  || $(`#genre-rules-form-dials [data-field="essence.changes.${id}"] .knob`);
/** Sets a dial by typing in it, as its double-click does, or by its keys. */
async function turn(id, pct) {
  const knob = dial(id);
  const end = pct === 0 ? 'Home' : pct === 100 ? 'End' : null;
  const slider = knob.matches('[role="slider"]') ? knob : knob.querySelector('[role="slider"]') || knob;
  slider.dispatchEvent(new win.KeyboardEvent('keydown', { key: end, bubbles: true }));
  slider.dispatchEvent(new win.KeyboardEvent('keyup', { key: end, bubbles: true }));
  return waitUntil(() => harmony().changes?.odds[id] === pct / 100);
}

choose($('#genre-select'), 'g:synthwave');
$('#leave-guard .leave-guard-move')?.click();
await waitUntil(() => engine.getParams().genre === 'synthwave');
$('#genre-rules-toggle').click();
await waitUntil(() => doc.querySelectorAll('#genre-rules-progressions-ui .rules-row').length);

const from = $('#genre-rules-chords-from');
ok(from.hidden && $('#genre-rules-form-ui').hidden, 'the song form is offered while the chords are from the scale');
ok(!harmony().changes, 'a stock genre carries a song form');
choose($('#genre-rules-chords-as'), 'written');
await waitUntil(() => harmony().seed.some((slot) => slot.quality));
ok(!from.hidden && from.value === 'loops', 'written chords do not offer Chord loops or A song form');
ok(!harmony().changes, 'written chords alone made a form');

// Choosing it gives a form that plays, live.
choose(from, 'form');
ok(await waitUntil(() => harmony().changes), 'the form did not reach the engine');
same(harmony().changes, CHANGE_STARTS.blues, 'the form that A song form starts with');
same(barsOf(), 12, "the bars of the opening chords");
ok($('#genre-rules-progressions-ui').hidden && $('#genre-rules-subs-ui').hidden, 'the loops and swaps that do not play are on show');
same(error(), '', 'the panel says');

for (const [label, id, bars] of [['Start from a 32-bar AABA', 'aaba', 32], ['Start from a 12-bar blues', 'blues', 12]]) {
  button(label).click();
  ok(await waitUntil(() => harmony().changes.order === CHANGE_STARTS[id].order), `${label}: nothing reached the engine`);
  same(harmony().changes, CHANGE_STARTS[id], label);
  same(barsOf(), bars, `${label}: its bars`);
  ok($('.rules-form-total').textContent.startsWith(`${bars} bars`), `${label}: the total says "${$('.rules-form-total').textContent}"`);
}

// Every dial to 0 is the form as written; one dial up acts on its own.
same([...doc.querySelectorAll('#genre-rules-form-dials [data-field]')].map((el) => el.dataset.field.split('.').pop()), [...CHANGE_RULES], 'the dials');
for (const id of CHANGE_RULES) ok(await turn(id, 0), `the ${id} dial did not reach 0 at the engine`);
await waitUntil(() => loop() === 'I:2 I7:2 IV:2 I:2 V7:2 I:2');
same(loop(), 'I:2 I7:2 IV:2 I:2 V7:2 I:2', 'every dial at 0');
ok(await turn('climb', 100), 'the Climb dial did not reach 100% at the engine');
await waitUntil(() => loop().startsWith('I:1 ii7:1'));
same(loop(), 'I:1 ii7:1 iii7:1 I7:1 IV:2 I:2 V7:2 I:2', 'Climb alone');
const chart = () => [...doc.querySelectorAll('.rules-form-chart li')].map((el) => el.textContent);
const key = engine.getParams().root;
same(chart().length, 12, 'the bars of the chart');
ok(chart()[0].startsWith(key) && chart()[1].endsWith('m7') && chart()[4] === chart()[5], `the chart reads ${chart().join(' | ')}`);

// A form by hand: A of i 2 and V7b9 2, B of iv 4, played A B A.
const chips = (id) => [...part(id).querySelectorAll('.rule-written')];
const set = (id, i, [accidental, numeral, colour], bars) => {
  choose(chips(id)[i].querySelector('.rule-chip'), numeral);
  choose(chips(id)[i].querySelector('.rule-accidental'), accidental);
  choose(chips(id)[i].querySelector('.rule-quality'), colour);
  choose(chips(id)[i].querySelector('.rule-bars'), String(bars));
};
while (chips('A').length > 1) choose(chips('A')[1].querySelector('.rule-chip'), '__remove');
ok(![...chips('A')[0].querySelectorAll('.rule-chip option')].some((o) => o.value === '__remove'), 'the last chord of a part can be removed');
button('+', part('A')).click();
set('A', 0, ['', 'i', ''], 2);
set('A', 1, ['', 'V', '7b9'], 1.5);
button('+ part').click();
choose(chips('B')[1].querySelector('.rule-chip'), '__remove');
set('B', 0, ['b', 'II', 'maj7'], 4);
applyRules(doc);
ok(/Part A is 3\u00bd bars long/.test(error()), `three and a half bars: "${error()}"`);
ok(harmony().changes.order !== 'AB', 'a refused form reached the engine');
choose(chips('A')[1].querySelector('.rule-bars'), '2');
choose($('#genre-rules-form-order'), 'abca');
applyRules(doc);
ok(/part C, which has no chords/.test(error()), `an order with a part C: "${error()}"`);
choose($('#genre-rules-form-order'), 'a b a');
ok(await turn('climb', 0), 'the Climb dial did not go back to 0');
await waitUntil(() => harmony().changes.order === 'ABA');
same(error(), '', 'once put right, the panel says');
same(harmony().changes.parts, { A: [{ chord: 'i', bars: 2 }, { chord: 'V7b9', bars: 2 }], B: [{ chord: 'bIImaj7', bars: 4 }] }, 'the parts by hand');
same(loop(), 'i:2 V7b9:2 bIImaj7:4 i:2 V7b9:2', 'the opening chords of the form by hand');

// The two choices behind "more".
choose($('.rules-form-shortest'), '0.5');
choose($('.rules-form-fresh'), 'section');
await waitUntil(() => harmony().changes.fresh === 'section');
same([harmony().changes.shortest, harmony().changes.fresh], [0.5, 'section'], 'shortest and fresh at the engine');

// Make new chords: other chords of the same form.
button('Start from a 12-bar blues').click();
await waitUntil(() => harmony().changes.order === 'A');
const seen = new Set();
for (let i = 0; i < 12; i += 1) {
  button('Make new chords').click();
  seen.add(loop());
  same(barsOf(), 12, 'the bars of new chords');
}
ok(seen.size > 6, `Make new chords made ${seen.size} different sets in 12`);
same($('.progression-input').value, loop().replaceAll(/:[\d.]+/g, ''), 'the Chords box follows');

// The Chord editor: an edit there stays, with the bars, and the form lets go.
const before = harmony().seed;
const field = $('.progression-input');
choose(field, ['bVImaj7', ...field.value.split(' ').slice(1)].join(' '));
same(harmony().seed.map((slot) => slot.bars), before.map((slot) => slot.bars), 'the bars after an edit by hand');
ok(loop().startsWith('bVImaj7:') && !harmony().changes, 'an edit by hand leaves the form in charge');
button('Make new chords').click();
ok(harmony().changes && !loop().startsWith('bVI'), 'Make new chords does not go back to the form');

// Saved, it is a genre whose Next makes its chords from the form.
applyRules(doc);
choose($('#genre-rules-name'), 'Twelve bars');
$('#genre-rules-save').click();
await waitUntil(() => String(engine.getParams().genre).startsWith('u-'));
const mine = engine.getParams().genre;
same(error(), '', 'Save genre says');
const drawn = new Set();
for (const value of ['g:techno-tools', `g:${mine}`, 'g:techno-tools', `g:${mine}`]) {
  choose($('#genre-select'), value);
  $('#leave-guard .leave-guard-move')?.click();
  await waitUntil(() => `g:${engine.getParams().genre}` === value);
  if (value.endsWith(mine)) {
    same(harmony().changes, CHANGE_STARTS.blues, 'the form of a fresh draw from the saved genre');
    drawn.add(loop());
  } else ok(!harmony().changes, 'the form went with the player to another genre');
}
ok(drawn.size === 2, 'two draws of the saved genre opened on the same chords');

// A share link, opened on another device.
const played = harmony();
clipboard.text = '';
$('#preset-share').click();
await waitUntil(() => clipboard.text.includes('#'));
const link = clipboard.text;
// Chord loops again: the form goes from the engine, not from the panel.
if ($('#genre-rules').hidden) $('#genre-rules-toggle').click();
await waitUntil(() => !$('#genre-rules-form-ui').hidden);
choose(from, 'loops');
ok(await waitUntil(() => !harmony().changes), 'Chord loops left the form in the engine');
ok(harmony().seed.every((slot) => slot.quality && !slot.bars) && !$('#genre-rules-progressions-ui').hidden, 'the loops did not come back');
choose(from, 'form');
ok(await waitUntil(() => harmony().changes), 'the form did not come back');
same(harmony().changes, CHANGE_STARTS.blues, 'the form after a look at the loops');

forgetDevice();
const other = await boot(link, 'form-arrival');
ok(!other.failed, `the link did not boot: ${other.failed}`);
if (!other.failed) {
  await waitUntil(() => other.win.__ambi4Engine?.getParams().harmony.changes);
  const got = other.win.__ambi4Engine.getParams().harmony;
  same([got.seed, got.changes], [played.seed, played.changes], 'the chords and the form at the other end of a link');
}
ok(makeChanges(played.changes), 'the form a link carries makes chords');

if (consoleErrors.length) failures.push(`console errors: ${consoleErrors.slice(0, 3).join(' | ')}`);
if (failures.length) {
  realError(`chord-changes-page FAILED\n  - ${failures.join('\n  - ')}`);
  process.exit(1);
}
console.log('ok   a song form: the start buttons, a form by hand, the dials, new chords, an edit, Save genre and a share link all reach the engine');
process.exit(0);
