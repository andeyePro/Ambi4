/**
 * Acid House's rules, entered by hand on another genre — run with:
 *   npm run build && node tests/acid-house-page.mjs
 *
 * The link opens the genre. Then, in Techno Tools' Rules: a bass pattern, a
 * filter that climbs, an open hat; each is read back from the ENGINE, from a
 * share link on a second device, and off again.
 */
import { boot, forgetDevice, seedWith, waitUntil, adoptGlobals, realError, clipboard } from './fixtures/page-harness.mjs';

const failures = [];
const same = (got, want, what) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) failures.push(`${what}: ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`);
};
const need = (page, what) => { if (page.failed) { realError(`acid-house-page FAILED: ${what} did not boot: ${page.failed}`); process.exit(1); } };

forgetDevice();
const arrival = await boot('https://ambi4.work/#genre=acid-house', 'acid-link');
need(arrival, 'the link');
adoptGlobals(arrival.win);
await waitUntil(() => arrival.win.__ambi4Engine.getParams().genre === 'acid-house');
{
  const { genre, tracks, patches } = arrival.win.__ambi4Engine.getParams();
  same([genre, arrival.win.document.getElementById('genre-select').value], ['acid-house', 'g:acid-house'], 'the link opens it, in the public list');
  same([tracks.bass.pattern, tracks.bass.driftShape, tracks.bass.driftBars, tracks.percussion.voice, patches.bass.acid.squelch.accent], [1, 'rise', 16, 'machine', 0.8], 'what the engine holds');
}

forgetDevice();
const page = await boot('https://ambi4.work/', 'acid-hand', seedWith({ generator: { genre: 'techno-tools', origin: { kind: 'genre', id: 'techno-tools', seed: 5 } } }));
need(page, 'the page');
const { win } = page;
adoptGlobals(win);
const doc = win.document;
const engine = win.__ambi4Engine;
const bass = () => engine.getParams().tracks.bass;
const dial = (field) => doc.querySelector(`#genre-rules .rules-dial[data-field$="${field}"]`);
const setDial = (field, value) => {
  dial(field).querySelector('.knob-value').click();
  const box = dial(field).querySelector('.knob-value-edit');
  box.value = value;
  box.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
};
const open = (fold) => { if (doc.getElementById(`genre-rules-fold-${fold}`).hidden) doc.querySelector(`[data-fold="${fold}"]`).click(); };

doc.getElementById('genre-rules-toggle').click();
await waitUntil(() => doc.querySelector('[data-fold="pattern"]'));
same([bass().pattern ?? null, bass().driftShape], [null, 'drift'], 'before');
open('pattern');
for (const [field, value] of [['bass.pattern', '100'], ['bass.patternNotes', '70'], ['bass.patternSlides', '30'], ['bass.patternAccents', '40']]) setDial(field, value);
await waitUntil(() => bass().patternAccents === 0.4);
same([bass().pattern, bass().patternNotes, bass().patternSlides, bass().patternAccents], [1, 0.7, 0.3, 0.4], 'the pattern, in the engine');

open('steps');
setDial('bass.spreadSteps', '16');
await waitUntil(() => bass().driftShape === 'step');
same(bass().driftShape, 'step', 'bars alone jump');
const shape = doc.getElementById('genre-rules-spread-shape-bass');
same(shape.hidden, false, 'the list beside the dial shows');
shape.value = 'rise';
shape.dispatchEvent(new win.Event('change', { bubbles: true }));
await waitUntil(() => bass().driftShape === 'rise');
same([bass().driftShape, bass().driftBars], ['rise', 16], 'a climb over sixteen bars');

// A step of the High row goes from rest to hit to open to rest.
const high = () => [...doc.querySelectorAll('#genre-rules .rule-step')].filter((el) => /to open it|rings into/.test(el.getAttribute('aria-label') || el.title || ''))[0]
  ?.parentElement.querySelectorAll('.rule-step')[1];
const words = () => high().getAttribute('aria-label') || high().title;
const lane = () => engine.getParams().tracks.percussion.sequencers[0].steps.high[1];
const was = words();
for (let i = 0; i < 3 && !/rings into/.test(words()); i += 1) high().click();
same(/rings into/.test(words()) && high().classList.contains('rule-step-long'), true, `an open hat (it was ${was})`);
await waitUntil(() => lane().tie === true);
same([lane().on, lane().tie], [true, true], 'the open hat, in the engine');

clipboard.text = '';
doc.getElementById('preset-share').click();
await waitUntil(() => clipboard.text.includes('#'));
const link = clipboard.text;

if (doc.getElementById('genre-rules').hidden) doc.getElementById('genre-rules-toggle').click();
await waitUntil(() => dial('bass.pattern'));
open('pattern');
setDial('bass.pattern', '0');
await waitUntil(() => !bass().pattern);
same(bass().pattern ?? null, null, 'off again');

forgetDevice();
const other = await boot(link, 'acid-arrival');
need(other, 'the shared link');
const got = other.win.__ambi4Engine.getParams().tracks;
same([got.bass.pattern, got.bass.patternNotes, got.bass.driftShape, got.percussion.sequencers[0].steps.high[1].tie], [1, 0.7, 'rise', true], 'a second device');

if (failures.length) { realError(`acid-house-page FAILED\n- ${failures.join('\n- ')}`); process.exit(1); }
console.log('acid-house-page passed: the link, and a pattern, a climb and an open hat entered by hand');
process.exit(0);
