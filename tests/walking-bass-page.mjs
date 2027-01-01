/**
 * The walking bass, entered by hand — run with:
 *   npm run build && node tests/walking-bass-page.mjs
 *
 * Turns the bass row's Walk in Rules, and Slide in and Skips behind "more", and
 * reads the ENGINE's stored values; then a saved genre drawn afresh, and a share
 * link opened by a second device.
 */
import {
  applyRules, boot, forgetDevice, seedWith, waitUntil, adoptGlobals, realError, clipboard, consoleErrors,
} from './fixtures/page-harness.mjs';

const failures = [];
const same = (got, want, what) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) failures.push(`${what}: ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`);
};
forgetDevice();
const page = await boot('https://ambi4.work/', 'walking', seedWith({ generator: { genre: 'techno-tools', origin: { kind: 'genre', id: 'techno-tools', seed: 5 } } }));
if (page.failed) {
  realError(`walking-bass-page FAILED: the page did not boot: ${page.failed}`);
  process.exit(1);
}
const { win } = page;
adoptGlobals(win);
const doc = win.document;
const engine = win.__ambi4Engine;
const choose = (el, value) => { el.value = value; el.dispatchEvent(new win.Event('change', { bubbles: true })); };
const FIELDS = ['walking', 'walkingSlide', 'walkingSkips'];
const read = (from = engine) => FIELDS.map((key) => from.getParams().tracks.bass[key] ?? null);
const dial = (field) => doc.querySelector(`#genre-rules .rules-dial[data-field="essence.perTrack.bass.${field}"]`);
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

await pick('synthwave');
doc.getElementById('genre-rules-toggle').click();
await waitUntil(() => dial('walking'));
same(read(), [null, null, null], 'a stock genre walks');
same(doc.querySelectorAll('#genre-rules [data-field$=".walking"]').length, 1, 'rows with a Walk dial');
applyRules(doc);
same(read(), [null, null, null], 'an Apply of nothing');

setDial('walking', '60');
await waitUntil(() => read()[0] === 0.6);
same(read(), [0.6, null, null], 'the engine after Walk 60');
const more = doc.querySelector('[data-fold="walking"]');
if (doc.getElementById('genre-rules-fold-walking').hidden) more.click();
same(doc.getElementById('genre-rules-fold-walking').hidden, false, 'the fold open');
await waitUntil(() => dial('walkingSlide'));
setDial('walkingSlide', '40');
await waitUntil(() => read()[1] === 0.4);
setDial('walkingSkips', '25');
await waitUntil(() => read()[2] === 0.25);
same(read(), [0.6, 0.4, 0.25], 'the engine after all three');

// Saved, it is a genre whose every draw walks.
choose(doc.getElementById('genre-rules-name'), 'Walkers');
doc.getElementById('genre-rules-save').click();
await waitUntil(() => String(engine.getParams().genre).startsWith('u-'));
const mine = engine.getParams().genre;
await pick('techno-tools');
same(read(), [null, null, null], 'another genre');
await pick(mine);
same(read(), [0.6, 0.4, 0.25], 'a fresh draw from the saved genre');

// The Recipe sheet's line leads to the dial, out of its closed fold.
doc.querySelector('[data-fold="walking"]').click();
same(doc.getElementById('genre-rules-fold-walking').hidden, true, 'the fold closed');
doc.getElementById('recipe-toggle').click();
const line = () => [...doc.querySelectorAll('.recipe-line')].find((el) => /Walk skips/.test(el.textContent));
await waitUntil(line);
same(/25/.test(line()?.textContent), true, 'the sheet says Skips');
line()?.click();
await waitUntil(() => dial('walkingSkips')?.contains(doc.activeElement));
same([doc.getElementById('genre-rules-fold-walking').hidden, !!dial('walkingSkips')?.contains(doc.activeElement)], [false, true], 'the sheet\u2019s Walk skips line opens the fold and lands on its dial');

clipboard.text = '';
doc.getElementById('preset-share').click();
await waitUntil(() => clipboard.text.includes('#'));
const link = clipboard.text;

// Back to 0 is off again.
if (doc.getElementById('genre-rules').hidden) doc.getElementById('genre-rules-toggle').click();
await waitUntil(() => dial('walking'));
setDial('walking', '0');
await waitUntil(() => read()[0] === null);
same(read()[0], null, 'the engine after Walk back to 0');

forgetDevice();
const other = await boot(link, 'walking-arrival');
if (other.failed) failures.push(`the link did not boot: ${other.failed}`);
else {
  await waitUntil(() => other.win.__ambi4Engine?.getParams().tracks.bass.walking);
  same(read(other.win.__ambi4Engine), [0.6, 0.4, 0.25], 'the other end of a share link');
}

if (consoleErrors.length) failures.push(`console errors: ${consoleErrors.slice(0, 3).join(' | ')}`);
if (failures.length) {
  realError(`walking-bass-page FAILED\n  - ${failures.join('\n  - ')}`);
  process.exit(1);
}
console.log('ok   the walking bass: the Rules dials, Save genre and a share link all reach the engine');
process.exit(0);
