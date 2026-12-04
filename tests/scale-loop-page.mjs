/**
 * A scale round trip, on the page — run with:
 *   npm run build && node tests/scale-loop-page.mjs
 *
 * Type the loop i iv VII v in Aeolian, pick the minor pentatonic (five notes:
 * no VII), then Aeolian again. Until this check the engine dropped the loop in
 * the pentatonic and came back with none, while the page went on showing
 * i iv VII v and its chord cards — a loop the engine was not playing.
 *
 * Now (docs/engine-v2-contract.md, the seed law): the engine keeps the loop
 * and parks it where the scale cannot play it; the page puts the cards away
 * and says it is parked; back in Aeolian the cards return and the ENGINE's
 * stored loop is the one typed.
 *
 * Red on v0.0.312 (no parked hint, the cards still showing, and the engine's
 * seed null after the round trip).
 */
import { boot, forgetDevice, waitUntil, adoptGlobals, realError } from './fixtures/page-harness.mjs';

const failures = [];
forgetDevice();
const page = await boot('https://ambi4.work/', 'scale-loop');
if (page.failed) {
  realError(`scale-loop-page FAILED — the page did not boot: ${page.failed}`);
  process.exit(1);
}
const { win } = page;
adoptGlobals(win);
const doc = win.document;
const engine = win.__ambi4Engine;
const mode = doc.getElementById('mode');
const hint = doc.getElementById('progression-hint');
const chips = doc.getElementById('progression-chords');
const box = doc.querySelector('#progression-row .progression-input');
const degrees = () => (engine.getParams().harmony.seed || []).map((s) => s.degree).join(',');
const pick = (value) => {
  mode.value = value;
  mode.dispatchEvent(new win.Event('change', { bubbles: true }));
};

if (!mode || !hint || !chips || !box) {
  realError('scale-loop-page FAILED — the scale select or the chord loop control is missing');
  process.exit(1);
}

pick('aeolian');
box.value = 'i iv VII v';
box.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
await waitUntil(() => degrees() === '0,3,6,4');
if (degrees() !== '0,3,6,4') failures.push(`precondition: typing i iv VII v in Aeolian left the engine's loop at [${degrees()}]`);
if (chips.hidden || chips.querySelectorAll('.chord-chip').length !== 4) failures.push('precondition: the four chord cards are not showing in Aeolian');

pick('minorPentatonic');
await new Promise((r) => setTimeout(r, 60));
if (!/^Parked/.test(hint.textContent)) failures.push(`in the pentatonic the hint reads ${JSON.stringify(hint.textContent)}, not that the loop is parked`);
if (!/\bvii\b/i.test(hint.textContent)) failures.push('the parked hint does not name the chord the scale lacks');
if (!chips.hidden) failures.push('in the pentatonic the chord cards still show a loop the engine is not playing');
if (degrees() !== '0,3,6,4') failures.push(`the engine did not keep the loop through the pentatonic (holds [${degrees()}])`);

pick('aeolian');
await new Promise((r) => setTimeout(r, 60));
if (degrees() !== '0,3,6,4') failures.push(`back in Aeolian the engine's loop is [${degrees()}], not the i iv VII v typed`);
if (/^Parked/.test(hint.textContent)) failures.push('back in Aeolian the hint still says the loop is parked');
if (chips.hidden || chips.querySelectorAll('.chord-chip').length !== 4) failures.push('back in Aeolian the chord cards did not return');
if (box.value.trim().toLowerCase() !== 'i iv vii v') failures.push(`back in Aeolian the box reads ${JSON.stringify(box.value)}`);
win.close();

if (failures.length) {
  realError(`scale-loop-page FAILED (${failures.length}):\n  - ${failures.join('\n  - ')}`);
  process.exit(1);
}
console.log('scale-loop-page: ok — a scale round trip parks the loop and brings it back');
process.exit(0);
