/**
 * The voice-rule Pool leaves opt-in voices out — run with:
 *   npm run build && node tests/opt-in-pool-page.mjs
 *
 * v0.0.316: the Organ stab is OPT-IN (engine-voices.js `optIn`), like the
 * plucked strings and Sync lead: the engine's voice wander never draws it.
 * But the Pool a person opens is derived from the WHOLE voice bank, so
 * opening it on Synthwave (the guided tour's "Hold the melody's voice"
 * chapter does exactly that) offered Organ stab, Plucked string and Sync lead
 * — and pressing Done put them in a rule the engine DOES draw from, bringing
 * back the voice the owner called "jarring, garish and awful". The derived
 * pool is the wander made visible, so it leaves opt-in voices out unless the
 * track is on one.
 *
 * Red on v0.0.315: the Pool rows included stab, string and sync.
 */
import { boot, forgetDevice, waitUntil, adoptGlobals, realError } from './fixtures/page-harness.mjs';

const failures = [];
forgetDevice();
const page = await boot('https://ambi4.work/', 'opt-in-pool');
if (page.failed) {
  realError(`opt-in-pool-page FAILED — the page did not boot: ${page.failed}`);
  process.exit(1);
}
const { win } = page;
adoptGlobals(win);
const doc = win.document;
const engine = win.__ambi4Engine;
doc.getElementById('tutorial-toggle').click();
doc.getElementById('tutorial-chapter-hold').click();
if (!(await waitUntil(() => engine.getParams().genre === 'synthwave'))) failures.push('the chapter did not put Synthwave on');
// Steps 1 -> 3: the third step opens the Pool editor.
for (let i = 0; i < 2; i++) {
  doc.getElementById('tutorial-next').click();
  await new Promise((resolve) => setTimeout(resolve, 200));
}
await waitUntil(() => doc.querySelectorAll('#voice-blend-editor .blend-row[data-voice]').length > 0);
const rows = [...doc.querySelectorAll('#voice-blend-editor .blend-row[data-voice]')].map((row) => row.dataset.voice);
const melody = engine.getParams().tracks.melody.voice;
if (rows.length < 4) failures.push(`the Pool opened with ${rows.length} voices: ${rows.join(', ')}`);
if (!rows.includes('call')) failures.push('the Pool has no Call for the chapter to take out');
for (const id of ['stab', 'string', 'sync']) {
  if (rows.includes(id) && id !== melody) failures.push(`the Pool offers the opt-in voice ${id} (melody is on ${melody})`);
}
// Done commits what the editor shows: no opt-in voice reaches the engine's rule.
doc.querySelector('#voice-blend-editor .blend-actions .secondary-button:last-child')?.click();
await waitUntil(() => !doc.getElementById('voice-blend-editor'));
const rule = engine.getParams().tracks.melody.voiceRule;
for (const id of ['stab', 'string', 'sync']) {
  if (rule && rule.pool.some((entry) => entry.id === id)) failures.push(`Done put the opt-in voice ${id} into the engine's pool`);
}

if (failures.length) {
  realError(`opt-in-pool-page FAILED\n  - ${failures.join('\n  - ')}`);
  process.exit(1);
}
console.log(`opt-in-pool-page ok — the Pool opened with ${rows.join(', ')}`);
process.exit(0);
