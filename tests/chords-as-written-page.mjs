/**
 * Chords "as written", entered by hand — run with:
 *   npm run build && node tests/chords-as-written-page.mjs
 *
 * Drives the choice in Rules, the three-part chord chips, the substitutions
 * and the main chord editor as a person does, and reads the ENGINE's stored
 * loop; then a genre saved from the panel and a share link opened by a second
 * device, both of which must play the same chords.
 */
import {
  applyRules, boot, forgetDevice, seedWith, waitUntil, adoptGlobals, realError, clipboard, consoleErrors,
} from './fixtures/page-harness.mjs';
import { writtenSymbol } from '../src/scripts/written-chords.js';

const failures = [];
const ok = (value, what) => { if (!value) failures.push(what); };
const same = (got, want, what) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) failures.push(`${what}: ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`);
};
forgetDevice();
const page = await boot('https://ambi4.work/', 'written', seedWith({ generator: { genre: 'techno-tools', origin: { kind: 'genre', id: 'techno-tools', seed: 5 } } }));
if (page.failed) {
  realError(`chords-as-written-page FAILED — the page did not boot: ${page.failed}`);
  process.exit(1);
}
const { win } = page;
adoptGlobals(win);
const doc = win.document;
const engine = win.__ambi4Engine;
const fire = (el, type) => el.dispatchEvent(new win.Event(type, { bubbles: true }));
const choose = (el, value) => { el.value = value; fire(el, 'change'); };
const error = () => { const el = doc.getElementById('genre-rules-error'); return el.hidden ? '' : el.textContent; };
const loop = () => (engine.getParams().harmony.seed || []).map((slot) => (slot.quality ? writtenSymbol(slot) : `${slot.degree}.${slot.extension}`)).join(' ');
const as = doc.getElementById('genre-rules-chords-as');
const rows = () => [...doc.querySelectorAll('#genre-rules-progressions-ui .rules-row')];
const chords = (row) => [...row.querySelectorAll('.rule-written')];
const [ACC, NUM, COL] = ['.rule-accidental', '.rule-chip', '.rule-quality'];
const text = (chord) => `${chord.querySelector(ACC).value}${chord.querySelector(NUM).value}${chord.querySelector(COL).value}`;
const button = (box, label) => [...box.querySelectorAll('button')].find((b) => b.textContent === label);

choose(doc.getElementById('genre-select'), 'g:synthwave');
doc.querySelector('#leave-guard .leave-guard-move')?.click();
await waitUntil(() => engine.getParams().genre === 'synthwave');
doc.getElementById('genre-rules-toggle').click();
await waitUntil(() => rows().length);

// A stock genre reads its chords from the scale, and says so.
same(as.value, 'scale', "Synthwave's chords are read");
same(doc.querySelectorAll('.rule-written').length, 0, 'three-part chips while from the scale');
ok(!engine.getParams().harmony.seed.some((slot) => slot.quality), 'a stock loop carries a written chord');
applyRules(doc);
ok(!engine.getParams().genreRules?.chordsAs && !page.win.document.querySelector('#genre-rules-error:not([hidden])'), 'an Apply of nothing stored a choice');

// As written, live: the edit plays as it is made, without Apply.
choose(as, 'written');
await waitUntil(() => engine.getParams().harmony.seed.some((slot) => slot.quality));
ok(engine.getParams().harmony.seed.every((slot) => slot.quality), 'the live loop is not written whole');

// One progression, four chords, each part by hand.
while (rows().length > 1) button(rows()[1], '×').click();
while (chords(rows()[0]).length > 1) choose(chords(rows()[0])[1].querySelector(NUM), '__remove');
for (let i = 0; i < 3; i += 1) button(rows()[0], '+').click();
const wanted = [['', 'ii', '7'], ['b', 'II', '7'], ['', 'I', 'maj7'], ['', 'VI', '7b9']];
for (const [i, [accidental, numeral, colour]] of wanted.entries()) {
  // The numeral first: its case decides which colours there are.
  choose(chords(rows()[0])[i].querySelector(NUM), numeral);
  choose(chords(rows()[0])[i].querySelector(ACC), accidental);
  choose(chords(rows()[0])[i].querySelector(COL), colour);
}
same(chords(rows()[0]).map(text), ['ii7', 'bII7', 'Imaj7', 'VI7b9'], 'the chips after choosing');
while (doc.querySelector('#genre-rules-subs-ui .rules-remove')) doc.querySelector('#genre-rules-subs-ui .rules-remove').click();
await waitUntil(() => loop() === 'ii7 bII7 Imaj7 VI7b9');
same(loop(), 'ii7 bII7 Imaj7 VI7b9', "the engine's loop");
same(error(), '', 'the panel says');

// A substitution, both ends by hand, always taken.
doc.querySelector('#genre-rules-subs-ui > .rules-add').click();
const sub = () => chords(doc.querySelector('#genre-rules-subs-ui .rules-row'));
same(sub().length, 2, 'the three-part chips of a substitution');
choose(sub()[0].querySelector(NUM), 'VI');
choose(sub()[0].querySelector(COL), '7b9');
choose(sub()[1].querySelector(ACC), 'b');
choose(sub()[1].querySelector(NUM), 'iii');
choose(sub()[1].querySelector(COL), 'dim7');
choose(doc.querySelector('#genre-rules-subs-ui .rule-length'), '100');
await waitUntil(() => loop() === 'ii7 bII7 Imaj7 biiidim7');
same(loop(), 'ii7 bII7 Imaj7 biiidim7', 'the loop with its substitution');

// A chord that cannot be is said in words, and the piece keeps what it had.
choose(sub()[1].querySelector(ACC), '');
choose(sub()[1].querySelector(NUM), 'V');
choose(sub()[1].querySelector(COL), '7#9');
choose(sub()[1].querySelector(NUM), 'v');
applyRules(doc);
ok(/minor third/.test(error()), `a v7#9 is refused with: "${error()}"`);
ok(!loop().includes('v7#9'), 'the refused chord reached the engine');
choose(sub()[1].querySelector(NUM), 'V');
applyRules(doc);
same(error(), '', 'once put right, the panel says');
same(loop(), 'ii7 bII7 Imaj7 V7#9', 'the loop once put right');

// Sixteen is the most one progression holds, and it says so.
const before = loop();
while (chords(rows()[0]).length < 17) button(rows()[0], '+').click();
applyRules(doc);
ok(/up to 16 chords/.test(error()), `seventeen chords: "${error()}"`);
same(loop(), before, 'the loop after a refused seventeenth chord');
while (chords(rows()[0]).length > 12) choose(chords(rows()[0])[12].querySelector(NUM), '__remove');
applyRules(doc);
same(engine.getParams().harmony.seed.length, 12, 'the chords of a twelve-chord loop at the engine');
while (chords(rows()[0]).length > 4) choose(chords(rows()[0])[4].querySelector(NUM), '__remove');
applyRules(doc);
same(loop(), before, 'back to four chords');

// Back to the scale with a chord it has no numeral for: refused, with the way out.
choose(as, 'scale');
applyRules(doc);
ok(/as written/.test(error()), `from the scale with bII7: "${error()}"`);
choose(as, 'written');
applyRules(doc);
same(error(), '', 'as written again');

// Saved, it is a genre whose Next draws written chords.
choose(doc.getElementById('genre-rules-name'), 'Tritone');
doc.getElementById('genre-rules-save').click();
await waitUntil(() => String(engine.getParams().genre).startsWith('u-'));
same([as.value, error()], ['written', ''], 'the saved genre reads its chords');
{
  const mine = engine.getParams().genre;
  for (const value of ['g:techno-tools', `g:${mine}`]) {
    choose(doc.getElementById('genre-select'), value);
    doc.querySelector('#leave-guard .leave-guard-move')?.click();
    await waitUntil(() => `g:${engine.getParams().genre}` === value);
  }
}
same(loop(), before, 'the loop a fresh draw from the saved genre plays');

// The main editor speaks the same symbols: cards, arrows, quality and typing.
const field = () => doc.querySelector('.progression-input');
same(field().value, loop(), 'the Chords box');
const card = (i) => doc.querySelectorAll('#progression-chords .chord-chip')[i];
same(card(1).querySelector('.chord-chip-numeral').textContent, 'bII7', 'the second card');
card(1).querySelector('.chord-chip-step').click(); // one semitone up
same(loop().split(' ')[1], 'II7', 'the second chord a semitone up');
choose(card(1).querySelector('select.chord-chip-colour'), 'm7b5');
same(loop().split(' ')[1], 'iim7b5', 'the second chord after picking a quality');
choose(field(), 'ii7 \u266dII7 Imaj7 VI7b9 I7 I7 I7 I7 I7');
same(loop(), 'ii7 bII7 Imaj7 VI7b9 I7 I7 I7 I7 I7', 'a loop typed as written, nine long');
choose(field(), 'ii7 Vsplat');
ok(/splat/.test(doc.getElementById('progression-hint').textContent), 'an unknown ending is not named');
same(loop().split(' ').length, 9, 'the loop after a refused one');
choose(doc.getElementById('mode'), 'aeolian');
same(loop().split(' ').slice(0, 4).join(' '), 'ii7 bII7 Imaj7 VI7b9', 'the loop after a change of scale');

// A share link, opened on another device.
const played = engine.getParams().harmony.seed;
clipboard.text = '';
doc.getElementById('preset-share').click();
await waitUntil(() => clipboard.text.includes('#'));
const link = clipboard.text;
forgetDevice();
const other = await boot(link, 'written-arrival');
ok(!other.failed, `the link did not boot: ${other.failed}`);
if (!other.failed) {
  await waitUntil(() => other.win.__ambi4Engine?.getParams().harmony.seed?.length);
  same(other.win.__ambi4Engine.getParams().harmony.seed, played, 'the loop at the other end of a link');
}

if (consoleErrors.length) failures.push(`console errors: ${consoleErrors.slice(0, 3).join(' | ')}`);
if (failures.length) {
  realError(`chords-as-written-page FAILED\n  - ${failures.join('\n  - ')}`);
  process.exit(1);
}
console.log('ok   chords as written: Rules, the chord editor, Save genre and a share link all reach the engine');
process.exit(0);
