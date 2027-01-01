/**
 * Melody scale, Leaves free and Chord rhythm, entered by hand — run with:
 *   npm run build && node tests/blues-page.mjs
 *
 * Sets all three in Rules and reads the ENGINE's stored values; then a saved
 * genre drawn afresh, the Recipe sheet's lines, and a share link opened by a
 * second device. Then the stock 12-Bar Blues, from the picker.
 */
import {
  applyRules, boot, forgetDevice, seedWith, waitUntil, adoptGlobals, realError, clipboard, consoleErrors,
} from './fixtures/page-harness.mjs';

const failures = [];
const same = (got, want, what) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) failures.push(`${what}: ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`);
};
forgetDevice();
const page = await boot('https://ambi4.work/', 'blues', seedWith({ generator: { genre: 'techno-tools', origin: { kind: 'genre', id: 'techno-tools', seed: 5 } } }));
if (page.failed) {
  realError(`blues-page FAILED: the page did not boot: ${page.failed}`);
  process.exit(1);
}
const { win } = page;
adoptGlobals(win);
const doc = win.document;
const engine = win.__ambi4Engine;
const choose = (el, value) => { el.value = value; el.dispatchEvent(new win.Event('change', { bubbles: true })); };
const read = (from = engine) => {
  const { melody, pad } = from.getParams().tracks;
  return [melody.scaleCents ?? null, melody.restBars ?? null, pad.stabs ?? null];
};
const dial = (field) => doc.querySelector(`#genre-rules .rules-dial[data-field="essence.perTrack.melody.${field}"]`);
const setDial = (field, value) => {
  dial(field).querySelector('.knob-value').click();
  const box = dial(field).querySelector('.knob-value-edit');
  box.value = value;
  box.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
};
const pick = async (slug) => {
  choose(doc.getElementById('genre-select'), `g:${slug}`);
  doc.querySelector('#leave-guard .leave-guard-move')?.click();
  await waitUntil(() => engine.getParams().genre === slug);
};
const fold = () => doc.getElementById('genre-rules-fold-stabs');
const rows = () => [...fold().querySelectorAll('.rules-stab-row')];

await pick('synthwave');
doc.getElementById('genre-rules-toggle').click();
await waitUntil(() => dial('restBars'));
same(doc.querySelectorAll('#genre-rules [data-field$=".restBars"]').length, 1, 'the melody row’s dial');
applyRules(doc);
same(read(), [null, null, null], 'an Apply of nothing');

const scalePick = () => doc.getElementById('genre-rules-melody-scale');
const scaleCents = () => doc.getElementById('genre-rules-melody-cents');
choose(scalePick(), 'sung-blues');
await waitUntil(() => read()[0]?.length === 6);
same(read()[0], [0, 319, 498, 583, 702, 1038], 'a named scale');
same(scaleCents().value, '0 319 498 583 702 1038', 'its cents, shown');
choose(scaleCents(), '0 350, 702');
await waitUntil(() => read()[0]?.length === 3);
same([scalePick().value, scaleCents().value], ['own', '0 350 702'], 'a scale of one’s own');
setDial('restBars', '2');
await waitUntil(() => read()[1] === 2);
if (fold().hidden) doc.querySelector('[data-fold="stabs"]').click();
same([fold().hidden, rows().length], [false, 0], 'the chord rhythm’s fold');
fold().querySelector('.rules-add').click();
rows()[0].querySelectorAll('.rule-step')[8].click();
rows()[0].querySelectorAll('.rule-step')[6].click();
await waitUntil(() => read()[2]?.[0] === 'x-----x---------');
same(read(), [[0, 350, 702], 2, ['x-----x---------']], 'the engine after all three');

choose(doc.getElementById('genre-rules-name'), 'Late bar');
doc.getElementById('genre-rules-save').click();
await waitUntil(() => String(engine.getParams().genre).startsWith('u-'));
const mine = engine.getParams().genre;
await pick('techno-tools');
same(read(), [null, null, null], 'another genre');
await pick(mine);
same(read(), [[0, 350, 702], 2, ['x-----x---------']], 'a fresh draw from the saved genre');

doc.getElementById('recipe-toggle').click();
const line = (words) => [...doc.querySelectorAll('.recipe-line')].find((el) => words.test(el.textContent));
await waitUntil(() => line(/Melody scale/));
same([/0 350 702 cents/.test(line(/Melody scale/)?.textContent), /2 of every 4 bars/.test(line(/Leaves free/)?.textContent), /x-----x---------/.test(line(/Chord rhythm/)?.textContent)], [true, true, true], 'the sheet’s three lines');
line(/Leaves free/)?.click();
await waitUntil(() => dial('restBars')?.contains(doc.activeElement));
same(!!dial('restBars')?.contains(doc.activeElement), true, 'the sheet’s Leaves free line lands on its dial');

clipboard.text = '';
doc.getElementById('preset-share').click();
await waitUntil(() => clipboard.text.includes('#'));
const link = clipboard.text;

// Off again.
if (doc.getElementById('genre-rules').hidden) doc.getElementById('genre-rules-toggle').click();
await waitUntil(() => dial('restBars'));
choose(scalePick(), '');
setDial('restBars', '0');
rows()[0].querySelector('.rules-remove').click();
await waitUntil(() => read().every((value) => value === null));
same(read(), [null, null, null], 'the engine with all three off again');

await pick('blues');
same(read(), [[0, 200, 300, 400, 500, 600, 700, 900, 1000], 2, ['x-----x---------', 'x-----x-----x---']], 'the stock 12-Bar Blues');
same(engine.getParams().harmony.seed.length, 12, 'its chords');

forgetDevice();
const other = await boot(link, 'blues-arrival');
if (other.failed) failures.push(`the link did not boot: ${other.failed}`);
else {
  await waitUntil(() => other.win.__ambi4Engine?.getParams().tracks.pad.stabs);
  same(read(other.win.__ambi4Engine), [[0, 350, 702], 2, ['x-----x---------']], 'the other end of a share link');
}

if (consoleErrors.length) failures.push(`console errors: ${consoleErrors.slice(0, 3).join(' | ')}`);
if (failures.length) {
  realError(`blues-page FAILED\n  - ${failures.join('\n  - ')}`);
  process.exit(1);
}
console.log('ok   blue notes, bars left free and a chord rhythm: Rules, Save genre, the Recipe sheet and a share link all reach the engine');
process.exit(0);
