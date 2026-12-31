/**
 * A link that opens a blank genre — run with:
 *   npm run build && node tests/new-genre-link-page.mjs
 *
 * `#new-genre=A name` opens New genre, from blank, with Rules open and the name
 * filled in. This opens one as a first visit and as a return visit, builds a
 * genre from it, and reads the ENGINE. `#genre=blues` opens a stock genre.
 */
import { boot, forgetDevice, seedWith, waitUntil, adoptGlobals, realError } from './fixtures/page-harness.mjs';

const failures = [];
const same = (got, want, what) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) failures.push(`${what}: ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`);
};
const visits = [
  ['first', () => {}, "https://ambi4.work/#new-genre=Ed's%20jazz", "Ed's jazz"],
  ['return', seedWith({ generator: { genre: 'techno-tools', bpm: 131, origin: { kind: 'genre', id: 'techno-tools', seed: 5 } } }), 'https://ambi4.work/#new-genre', ''],
];
for (const [visit, seed, url, name] of visits) {
  forgetDevice();
  const page = await boot(url, `new-genre-${visit}`, seed);
  if (page.failed) { failures.push(`${visit}: the page did not boot: ${page.failed}`); continue; }
  const { win } = page;
  adoptGlobals(win);
  const doc = win.document;
  const engine = win.__ambi4Engine;
  const panel = doc.getElementById('genre-rules');
  const chords = () => doc.querySelector('#genre-rules-progressions-ui .rules-row');
  const box = doc.getElementById('genre-rules-name');
  if (!(await waitUntil(() => !panel.hidden && chords()))) { failures.push(`${visit}: Rules did not open`); continue; }
  same([box.value, win.location.hash, doc.getElementById('genre-select').value], [name, '', ''], `${visit}: the name box, the address and the picker`);
  same(engine.getParams().genre ?? null, null, `${visit}: the genre at the engine`);
  if (visit === 'return') same(engine.getParams().bpm, 131, 'return: what was playing is left alone');
  // Answering the cookie question leaves the panel open.
  doc.getElementById('consent-slot').dispatchEvent(new win.Event('pointerdown', { bubbles: true }));
  same(panel.hidden, false, `${visit}: Rules shut by a press on the cookie question`);
  if (!name) continue;
  const tempo = doc.querySelector('#genre-rules-tempo-ui .rules-dial[data-field="essence.bpm"]');
  tempo.querySelector('.knob-value').click();
  const edit = tempo.querySelector('.knob-value-edit');
  edit.value = '144-144';
  edit.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  doc.getElementById('genre-rules-save').click();
  await waitUntil(() => engine.getParams().bpm === 144);
  same(engine.getParams().bpm, 144, `${visit}: the tempo at the engine after Save genre`);
  same(doc.getElementById('genre-select').selectedOptions[0]?.textContent, name, `${visit}: the genre in the picker`);
  // Changed and saved again under its own name, it is the same genre.
  const slug = engine.getParams().genre;
  same(box.value, name, `${visit}: the name box once saved`);
  const setTempo = async (text, bpm) => {
    doc.querySelector('#genre-rules-tempo-ui .rules-dial[data-field="essence.bpm"] .knob-value').click();
    const field = doc.querySelector('#genre-rules-tempo-ui .rules-dial[data-field="essence.bpm"] .knob-value-edit');
    field.value = text;
    field.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await waitUntil(() => engine.getParams().bpm === bpm);
  };
  const options = () => [...doc.querySelectorAll('#genre-select optgroup')].find((g) => g.label === 'User')?.querySelectorAll('option').length;
  await setTempo('150-150', 150);
  doc.getElementById('genre-rules-save').click();
  await new Promise((done) => setTimeout(done, 300));
  same([doc.getElementById('genre-rules-error').hidden, engine.getParams().genre, options(), doc.getElementById('genre-rules-toggle').textContent],
    [true, slug, 1, 'Rules'], `${visit}: saved again under its own name`);
  doc.getElementById('fast-forward').click();
  await new Promise((done) => setTimeout(done, 400));
  same(engine.getParams().bpm, 150, `${visit}: Next draws from the changed genre`);
  // Under another name it is a second genre.
  box.value = 'Another';
  doc.getElementById('genre-rules-save').click();
  await waitUntil(() => options() === 2);
  same([options(), engine.getParams().genre === slug, box.value], [2, false, 'Another'], `${visit}: saved under another name`);
}
// `#genre=blues` opens on that genre, for someone new and someone returning.
for (const [visit, seed, slug] of [['first', () => {}, 'blues'], ['return', visits[1][1], '12-bar-blues']]) {
  forgetDevice();
  const page = await boot(`https://ambi4.work/#genre=${slug}`, `genre-link-${visit}`, seed);
  if (page.failed) { failures.push(`${visit} genre link: the page did not boot: ${page.failed}`); continue; }
  adoptGlobals(page.win);
  await waitUntil(() => page.win.__ambi4Engine.getParams().genre === 'blues');
  same([page.win.__ambi4Engine.getParams().genre, page.win.document.getElementById('genre-select').value, page.win.location.hash], ['blues', 'g:blues', ''], `${visit}: a link to 12-Bar Blues`);
}
if (failures.length) {
  realError(`new-genre-link-page FAILED\n- ${failures.join('\n- ')}`);
  process.exit(1);
}
console.log('new-genre-link-page passed: a link opens a blank genre with Rules open and its name filled in');
process.exit(0);
