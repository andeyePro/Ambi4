/**
 * Controls that show what the engine has — run with:
 *   npm run build && node tests/control-truth-page.mjs
 *
 * On the BUILT page (the shared jsdom harness), every check reading the
 * ENGINE's value and not only the readout:
 *  1. Octave spans ±2 (open question 11): a stored +2 reads +2, Home and End
 *     store -2 and +2.
 *  2. Resonance turns on a log curve (open question 10) and a stored Q comes
 *     through opening the editor unchanged.
 *  3. The Sync lead's second oscillator dial is named Synced wave (16).
 *  4. A finder word applies at once (15); a second word starts from the sound
 *     the first one found, and Undo takes it back.
 *  5. Changing the step size keeps each step's place in time (58), and an
 *     undo brings a merged step back.
 *  6. Under Swing the grid's columns are the engine's swung slots.
 *  7. The Main page's Scale picker steers a genre's own loop off a diminished
 *     chord, gives it back with its own scale, and leaves a typed loop alone.
 */
import { boot, forgetDevice, waitUntil, adoptGlobals, realError } from './fixtures/page-harness.mjs';

const { swungSlots } = await import('../src/scripts/ambient-engine.js');
const failures = [];
const check = (name, ok, got) => { if (!ok) failures.push(`${name}: ${JSON.stringify(got)}`); };
forgetDevice();
const page = await boot('https://ambi4.work/', 'control-truth');
if (page.failed) {
  realError(`control-truth-page FAILED — the page did not boot: ${page.failed}`);
  process.exit(1);
}
const { win } = page;
adoptGlobals(win);
const doc = win.document;
const engine = win.__ambi4Engine;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const choose = (select, value) => {
  select.value = value;
  select.dispatchEvent(new win.Event('change', { bubbles: true }));
};
const key = (el, name, more = {}) => el.dispatchEvent(new win.KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...more }));
const undo = async () => { key(doc.body, 'z', { metaKey: true }); await wait(100); };
const editor = (track) => doc.getElementById(`voice-editor-${track}`);
const open = async (track) => {
  if (editor(track).hidden) doc.getElementById(`voice-edit-toggle-${track}`).click();
  await waitUntil(() => !editor(track).hidden && editor(track).querySelector('.patch-controls .knob-cell'));
};
const dial = (track, field) => editor(track).querySelector(`.knob-cell[data-field="${field}"] .knob`);

await waitUntil(() => doc.querySelector('#genre-select option[value="g:synthwave"]'));
choose(doc.getElementById('genre-select'), 'g:synthwave');
doc.querySelector('#leave-guard .leave-guard-move')?.click();
await waitUntil(() => engine.getParams().genre === 'synthwave');

// 1, 2 -- Octave and Resonance
{
  const voice = engine.getParams().tracks.melody.voice;
  await open('melody');
  const patch = () => engine.getParams().patches.melody[engine.getParams().tracks.melody.voice];
  const octave = dial('melody', 'source.octave');
  check('the melody has an Octave dial', Boolean(octave), voice);
  if (octave) {
    check('Octave is drawn from -2 to +2', octave.querySelector('.knob-dial')?.getAttribute('aria-valuemin') === '-2' && octave.querySelector('.knob-dial')?.getAttribute('aria-valuemax') === '2', [octave.querySelector('.knob-dial')?.getAttribute('aria-valuemin'), octave.querySelector('.knob-dial')?.getAttribute('aria-valuemax')]);
    key(octave, 'End', { shiftKey: true });
    const high = patch().source.octave;
    check('End stores +2 at the engine', (high.max ?? high) === 2, high);
    check('and reads +2', /\+2/.test(octave.querySelector('.knob-dial')?.getAttribute('aria-valuetext')), octave.querySelector('.knob-dial')?.getAttribute('aria-valuetext'));
    key(octave, 'Home');
    const low = patch().source.octave;
    check('Home stores -2 at the engine', (low.min ?? low) === -2, low);
  }
  const before = JSON.stringify(patch().filter.q);
  const q = dial('melody', 'filter.q');
  check('the melody has a Resonance dial', Boolean(q), voice);
  if (q) {
    check('Resonance is on the log axis', q.querySelector('.knob-dial')?.getAttribute('aria-valuemin') === '0' && q.querySelector('.knob-dial')?.getAttribute('aria-valuemax') === '1', [q.querySelector('.knob-dial')?.getAttribute('aria-valuemin'), q.querySelector('.knob-dial')?.getAttribute('aria-valuemax')]);
    check('opening the editor moved no stored Q', JSON.stringify(patch().filter.q) === before, patch().filter.q);
    key(q, 'End', { shiftKey: true });
    const top = patch().filter.q;
    check('End stores Q 20', Math.abs((top.max ?? top) - 20) < 1e-6, top);
  }
}

// 3 -- Synced wave
const pickVoice = async (id) => {
  choose(doc.getElementById('track-voice-melody'), id);
  doc.querySelector('#leave-guard .leave-guard-move')?.click(); // an edited voice asks first
  await waitUntil(() => engine.getParams().tracks.melody.voice === id);
};
await pickVoice('sync');
await waitUntil(() => dial('melody', 'pulse.slave'));
{
  const cell = dial('melody', 'pulse.slave')?.closest('.knob-cell');
  check('the synced oscillator is named Synced wave', cell?.querySelector('.knob-label')?.textContent === 'Synced wave', cell?.textContent);
}

// 4 -- the finder
{
  await pickVoice('pluck');
  await waitUntil(() => engine.getParams().tracks.melody.voice === 'pluck' && editor('melody').querySelector('.ve-finder-word'));
  await wait(400); // its own undo point
  const word = (id) => editor('melody').querySelector(`.ve-finder-word[data-word="${id}"]`);
  const press = async (id) => {
    const was = word(id);
    was.click();
    await waitUntil(() => word(id) && word(id) !== was);
  };
  const state = () => JSON.stringify([engine.getParams().tracks.melody.voice, engine.getParams().patches.melody]);
  check('there is no Set it up button', !editor('melody').querySelector('.ve-finder-go'), 'button');
  const from = state();
  await press('glassy');
  const alone = state();
  check('a word applies at once', alone !== from && engine.getParams().tracks.melody.voice !== 'pluck', engine.getParams().tracks.melody.voice);
  check('and its moves survive the voice pick', JSON.stringify(JSON.parse(state())[1]) !== JSON.stringify(JSON.parse(from)[1]) && editor('melody').querySelector('.ve-finder-answer').textContent.startsWith('Set: '), state().slice(0, 200));
  word('glassy').click(); // off: the sound stays
  check('pressing the word off leaves the sound to Undo', state() === alone, state().slice(0, 200));
  await press('glassy');
  check('pressing it again lands on the same sound: moves do not pile up', state() === alone, engine.getParams().tracks.melody.voice);
  await wait(400);
  await undo();
  check('Undo takes the word back', engine.getParams().tracks.melody.voice === 'pluck', engine.getParams().tracks.melody.voice);
  await waitUntil(() => word('glassy'));
  check('and no word is left pressed', word('glassy')?.getAttribute('aria-pressed') === 'false', word('glassy')?.getAttribute('aria-pressed'));
  // An EDITED voice asks before it is left, and the moves wait for the answer.
  await wait(200);
  key(dial('melody', 'filter.q'), 'End', { shiftKey: true });
  const edited = state();
  word('glassy').click();
  check('leaving an edited voice asks first', Boolean(doc.querySelector('#leave-guard')), 'no dialog');
  doc.querySelector('#leave-guard .leave-guard-cancel')?.click();
  await wait(100);
  check('Keep editing sets nothing', state() === edited, state().slice(0, 300));
  check('and lets the word go', word('glassy').getAttribute('aria-pressed') === 'false', 'pressed');
  word('glassy').click();
  doc.querySelector('#leave-guard .leave-guard-move')?.click();
  await waitUntil(() => state() === alone || engine.getParams().tracks.melody.voice !== 'pluck');
  await wait(300);
  const moved = JSON.parse(state());
  check('Move on sets the voice AND its moves', JSON.stringify(moved[1][moved[0]]) === JSON.stringify(JSON.parse(alone)[1][JSON.parse(alone)[0]]), moved[0]);
}

// 5 -- the step size
const onSlots = () => {
  const { steps } = engine.getParams().tracks.melody.sequencers[0];
  return steps.slice(0, 80).flatMap((s, i) => (s.on ? [i] : [])).filter((i) => i * (engine.getParams().tracks.melody.stepBeats ?? 0.25) < 4);
};
const size = (label) => [...editor('melody').querySelectorAll('.seq-res-step')].find((b) => b.textContent === label).click();
{
  choose(doc.getElementById('timeSignature'), '4/4');
  [...editor('melody').querySelectorAll('.seq-mass-action')].find((b) => b.textContent === 'Clear').click();
  for (const i of [0, 4, 5, 8, 12]) key(editor('melody').querySelectorAll('.seq-cell')[i], 'Enter');
  check('precondition: five steps written at semiquavers', JSON.stringify(onSlots()) === '[0,4,5,8,12]', onSlots());
  size('÷2');
  check('÷2 keeps every step where it was in the bar', JSON.stringify(onSlots()) === '[0,8,10,16,24]', onSlots());
  size('×2');
  await wait(400);
  size('×2');
  size('×2');
  check('at crotchets it is four on the floor', JSON.stringify(onSlots()) === '[0,1,2,3]', onSlots());
  await wait(400);
  await undo();
  await waitUntil(() => onSlots().length === 5);
  check('Undo brings the merged step back', JSON.stringify(onSlots()) === '[0,4,5,8,12]', onSlots());
}

// 6 -- swing
{
  await open('melody');
  const columns = () => editor('melody').querySelector('.seq-res-bar').parentElement.style.getPropertyValue('--seq-columns');
  const swing = doc.querySelector('#swing-dial .knob');
  key(swing, 'Home');
  engine.getParams().tracks.melody.swing === null || check('precondition: the melody follows the global Swing', false, engine.getParams().tracks.melody.swing);
  check('straight: the stylesheet\'s even columns', columns() === '', columns());
  key(swing, 'End', { shiftKey: true });
  check('precondition: Swing is at the top', (engine.getParams().swing.max ?? engine.getParams().swing) === 1, engine.getParams().swing);
  const fr = [...columns().matchAll(/([\d.]+)fr/g)].map((m) => Number(m[1]));
  const amount = typeof engine.getParams().swing === 'number' ? engine.getParams().swing : 0.5;
  const edges = swungSlots ? swungSlots('4/4', 0.25, 16, amount) : [0, 1];
  const widths = edges.slice(1).map((edge, i) => edge - edges[i]);
  const least = Math.min(...widths);
  check('swung: a column is as wide as its step lasts', fr.length === 16 && fr.every((f, i) => Math.abs(f - widths[i] / least) < 0.01), fr);
  key(swing, 'Home');
  if (typeof engine.getParams().swing === 'number') check('and back to straight', columns() === '', columns());
}

// 7 -- the scale picker
{
  const degrees = () => (engine.getParams().harmony.seed || []).map((slot) => slot.degree);
  const written = degrees();
  const mode = engine.getParams().mode;
  check('precondition: Synthwave is in aeolian on a loop of its own', mode === 'aeolian' && written.length > 0, [mode, written]);
  const DIM = { ionian: 6, dorian: 5, mixolydian: 2, lydian: 3, phrygian: 4 };
  let met = 0;
  for (const [to, dim] of Object.entries(DIM)) {
    choose(doc.getElementById('mode'), to);
    check(`${to}: the engine took the scale`, engine.getParams().mode === to, engine.getParams().mode);
    check(`${to}: no diminished chord`, !degrees().includes(dim), degrees());
    check(`${to}: every other chord is the genre's own`, degrees().every((d, i) => written[i] === dim || d === written[i]), degrees());
    if (written.includes(dim)) met += 1;
  }
  check('precondition: some scale would have made one of its chords diminished', met > 0, written);
  choose(doc.getElementById('mode'), mode);
  check('its own scale brings its own chords back', JSON.stringify(degrees()) === JSON.stringify(written), degrees());
  const box = doc.querySelector('.progression-input');
  box.value = 'i7 VII7 iv7';
  key(box, 'Enter');
  choose(doc.getElementById('mode'), 'ionian');
  check('a loop the person typed is played as written', JSON.stringify(degrees()) === '[0,6,3]', degrees());
}
win.close();

if (failures.length) {
  realError(`control-truth-page FAILED (${failures.length}):\n  - ${failures.join('\n  - ')}`);
  process.exit(1);
}
console.log('control-truth-page: ok');
process.exit(0);
