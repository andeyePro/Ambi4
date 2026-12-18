/**
 * A mode added in the Rules panel, on the page — run with:
 *   npm run build && node tests/added-mode-dim-page.mjs
 *
 * Synthwave (shown as Synthdrive), picked, with its one mode changed to
 * ionian in Rules and Applied. Its loops are written in aeolian and VII is in
 * four of them; in ionian VII is the diminished chord (B D F in C), the
 * family of chords the owner heard as "unlistenable" on v0.0.314. Before
 * v0.0.319 the compiler played it as written (no stand-in names ionian), and
 * the panel said nothing. (Synthwave, not Lofi Beats: a fresh visit shows
 * only Synthwave and Techno Tools in the picker.)
 *
 * Now: the ENGINE's loop holds no diminished degree (VII is steered to V),
 * the panel says so in words under the modes, and the words follow the
 * panel's own edits before Apply — gone when the mode goes back to aeolian,
 * and gone when a stand-in of the person's own answers VII in ionian.
 *
 * Red on v0.0.318 (the engine's loop held degree 6 in ionian; no words).
 */
import { boot, forgetDevice, waitUntil, adoptGlobals, realError } from './fixtures/page-harness.mjs';

const failures = [];
forgetDevice();
const page = await boot('https://ambi4.work/', 'added-mode-dim');
if (page.failed) {
  realError(`added-mode-dim-page FAILED — the page did not boot: ${page.failed}`);
  process.exit(1);
}
const { win } = page;
adoptGlobals(win);
const doc = win.document;
const engine = win.__ambi4Engine;
const IONIAN_DIM = 6; // VII: ionian's B D F
const choose = (select, value) => {
  select.value = value;
  select.dispatchEvent(new win.Event('change', { bubbles: true }));
};
const words = () => doc.getElementById('genre-rules-modes-dim');
const said = () => (words() && !words().hidden ? words().textContent : '');

// Synthwave (Synthdrive), as a person picks it; then Rules, its one mode changed to ionian.
await waitUntil(() => doc.querySelector('#genre-select option[value="g:synthwave"]'));
choose(doc.getElementById('genre-select'), 'g:synthwave');
doc.querySelector('#leave-guard .leave-guard-move')?.click();
await waitUntil(() => engine.getParams().genre === 'synthwave');
if (engine.getParams().genre !== 'synthwave') failures.push(`precondition: picking Synthwave left the engine on ${JSON.stringify(engine.getParams().genre)}`);
await waitUntil(() => !doc.getElementById('genre-rules-toggle').hidden);
doc.getElementById('genre-rules-toggle').click();
await waitUntil(() => !doc.getElementById('genre-rules').hidden);
if (said()) failures.push(`Synthwave as shipped (aeolian) already has words under the modes: ${JSON.stringify(said())}`);
const modeSelect = () => doc.querySelector('#genre-rules-modes-ui select');
if (!modeSelect()) {
  realError('added-mode-dim-page FAILED — the Rules modes have no select');
  process.exit(1);
}
choose(modeSelect(), 'ionian');
if (!/In ionian, VII falls on a diminished chord, so it plays as V\./.test(said())) {
  failures.push(`with ionian picked the panel says ${JSON.stringify(said())}, not that VII falls on a diminished chord in ionian`);
}

// Apply: the ENGINE's loop holds no diminished degree.
doc.getElementById('genre-rules-apply').click();
await waitUntil(() => engine.getParams().mode === 'ionian');
const params = engine.getParams();
if (params.mode !== 'ionian') failures.push(`after Apply the engine's mode is ${JSON.stringify(params.mode)}, not ionian`);
const degrees = (params.harmony.seed || []).map((s) => s.degree);
if (!degrees.length) failures.push('after Apply the engine holds no loop from the genre');
if (degrees.includes(IONIAN_DIM)) failures.push(`the engine's loop in ionian is [${degrees}]: VII, a diminished chord, as written`);
if (doc.getElementById('genre-rules').hidden) {
  doc.getElementById('genre-rules-toggle').click();
  await waitUntil(() => !doc.getElementById('genre-rules').hidden);
}
if (!/VII falls on a diminished chord/.test(said())) failures.push(`after Apply the words under the modes are ${JSON.stringify(said())}`);

// The words follow an edit before Apply: the mode back to ionian.
choose(modeSelect(), 'aeolian');
if (said()) failures.push(`with the mode back to aeolian the panel still says ${JSON.stringify(said())}`);
choose(modeSelect(), 'ionian');
if (!/VII falls on a diminished chord/.test(said())) failures.push('back in ionian the words did not return');

// A stand-in of the person's own answers it: the words go.
const add = [...doc.querySelectorAll('#genre-rules-modes-more button')].find((b) => b.textContent === '+ stand-in');
if (!add) failures.push('no "+ stand-in" button under the modes');
else {
  add.click();
  const row = doc.querySelector('#genre-rules-modes-more .rules-standin-row');
  const selects = row ? row.querySelectorAll('select') : [];
  if (selects.length !== 3) failures.push(`the new stand-in row has ${selects.length} selects, not mode, chord and stand-in`);
  else {
    choose(selects[0], 'ionian');
    choose(selects[1], 'VII');
    choose(selects[2], 'V');
    if (said()) failures.push(`with "in ionian, VII plays as V" written the panel still says ${JSON.stringify(said())}`);
  }
}
win.close();

if (failures.length) {
  realError(`added-mode-dim-page FAILED (${failures.length}):\n  - ${failures.join('\n  - ')}`);
  process.exit(1);
}
console.log('added-mode-dim-page: ok — a mode added in Rules plays no diminished chord, and the panel says what it steered');
process.exit(0);
