/**
 * Work a person has saved is not lost — run with:
 *   npm run build && node tests/keep-work-page.mjs
 *
 * Against the built page in jsdom. "Another tab" is a write straight to the
 * store, which is all another tab is to this one; it is not announced with a
 * storage event unless the step says so (a tab asleep hears none).
 *   1. another tab saves a preset, voice, genre, layout, favourite and hidden
 *      mark; this tab then saves one of each kind: all of them are stored;
 *   2. what another tab deleted stays deleted; one name saved in both is two;
 *   3. a storage event brings another tab's preset into the list;
 *   4. the store cleared while the page is open: the next edit stores the
 *      listed presets again;
 *   5. No thanks in another tab... then Remember on this device: the presets
 *      listed here are stored again;
 *   6. the last edit is stored the moment the page is hidden;
 *   7. a preset saved with no name does not replace the last such one;
 *   8. a Save over a name says so, and its Undo puts the old one back;
 *   9. a deleted preset, layout and genre come back with Undo and with ⌘Z;
 *  10. a voice a newer build stored survives this build's own voice Save;
 *  11. the everything file: out, and in on an empty device, and in again;
 *  12. an unanswered consent card goes when another tab has answered, and
 *      says when No thanks would delete something.
 *
 * Red on 27.0 beta 5: every step.
 */
import { boot, prefs, forgetDevice, waitUntil, adoptGlobals, sleep, realError } from './lib/page-harness.mjs';

const failures = [];
const fail = (msg) => failures.push(msg);
const HOME = 'https://ambi4.work/';
const GRANTED = 'ambi4-consent=granted';
const NS = 'ambi4:';
const read = (win, key) => JSON.parse(win.localStorage.getItem(NS + key) ?? 'null');
const write = (win, key, value) => win.localStorage.setItem(NS + key, JSON.stringify(value));
const names = (win) => (read(win, 'presets') || []).map((p) => p.name).join('|');
const listed = (win) => [...win.document.querySelectorAll('#preset-load option')].slice(1).map((o) => o.textContent).join('|');
const same = (what, got, want) => { if (got !== want) fail(`${what}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); };

async function open(label, { cookie = GRANTED, stored = {} } = {}) {
  forgetDevice();
  const { win, failed } = await boot(HOME, { label, cookie, seed: (w) => { for (const [k, v] of Object.entries(stored)) write(w, k, v); } });
  if (failed) { realError(`keep-work-page FAILED: ${label} did not boot: ${failed}`); process.exit(1); }
  win.URL.createObjectURL = () => 'blob:x'; // jsdom has neither, and the release comes ten seconds later
  win.URL.revokeObjectURL = () => {};
  adoptGlobals(win);
  return win;
}
const $ = (win, id) => win.document.getElementById(id);
function save(win, name) {
  $(win, 'preset-name').value = name;
  $(win, 'preset-save').click();
}
function press(win, target, key, init = {}) {
  target.dispatchEvent(new win.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }));
}
function moveSwing(win) {
  const knob = win.document.querySelector('#swing-dial [role="slider"]');
  for (let i = 0; i < 5; i += 1) press(win, knob, 'ArrowUp');
}
const undoIn = (el) => [...(el?.querySelectorAll('button') ?? [])].find((b) => b.textContent === 'Undo');
/** A step that stops short is a failure, and the ones after it still run. */
const step = async (run) => { try { await run(); } catch (err) { fail(`a step stopped: ${err && err.message} ${String(err && err.stack).match(/keep-work-page\.mjs:\d+/)?.[0] ?? ''}`); } };
const essence = { tempo: { min: 80, max: 90 } };
const genre = (slug, name) => ({ slug, name, essence });
const voice = (id, name, base = 'warm') => ({ id, name, voiceSet: 'pad', voice: base, patch: {} });
const layout = { pins: [], tab: 'simple', editor: null };

// ---- 1, 2, 3 ---------------------------------------------------------------
await step(async () => {
  const win = await open('two-tabs', { stored: { presets: [{ name: 'old', params: {} }, { name: 'going', params: {} }] } });
  same('1: the list at boot', listed(win), 'old|going');
  write(win, 'presets', [{ name: 'old', params: {} }, { name: 'theirs', params: { bpm: 71 } }, { name: 'both', params: { bpm: 72 } }]);
  write(win, 'layout', { pins: [{ key: 'their-pin', label: 'x' }], saved: { Theirs: layout } });
  write(win, 'genre', { favourites: ['deep-focus', 'synthwave'].slice(1), hideOthers: false, picked: true });
  write(win, 'voices', [voice('v-theirs', 'Theirs')]);
  write(win, 'genres', [genre('u-theirs', 'Theirs')]);
  save(win, 'both');
  same('1, 2: presets after a Save here', names(win), 'old|theirs|both|both 2');
  same("2: the other tab's piece is whole", read(win, 'presets').find((p) => p.name === 'both 2')?.params.bpm, 72);
  $(win, 'layout-name').value = 'Mine';
  $(win, 'layout-save').click();
  same('1: layouts', Object.keys(read(win, 'layout').saved).sort().join('|'), 'Mine|Theirs');
  same('1: pins', read(win, 'layout').pins.map((p) => p.key).join('|'), 'their-pin');
  $(win, 'genre-favourites-toggle').click(); // the list is drawn as it opens
  const box = [...win.document.querySelectorAll('#genre-favourites-list input')].find((b) => b.value !== 'synthwave' && !b.checked);
  box.checked = true;
  box.dispatchEvent(new win.Event('change', { bubbles: true }));
  same('1: favourites', read(win, 'genre').favourites.slice().sort().join('|'), ['synthwave', box.value].sort().join('|'));
  // A voice Save, through its editor.
  $(win, 'voice-edit-toggle-pad').click();
  const nameBox = () => [...$(win, 'voice-editor-pad').querySelectorAll('input[type="text"]')].find((i) => /name/i.test(`${i.placeholder} ${i.getAttribute('aria-label')}`));
  await waitUntil(nameBox, 5000);
  if (!nameBox()) fail('1: no voice name box');
  else {
    nameBox().value = 'Mine';
    press(win, nameBox(), 'Enter');
    same('1: voices', (read(win, 'voices') || []).map((v) => v.name).sort().join('|'), 'Mine|Theirs');
  }
  write(win, 'presets', [...read(win, 'presets'), { name: 'later', params: {} }]);
  win.dispatchEvent(new win.StorageEvent('storage', { key: 'ambi4:presets' }));
  if (!listed(win).includes('later')) fail(`3: a storage event did not bring the preset in (${listed(win)})`);
  if (![...$(win, 'genre-select').querySelectorAll('option')].some((o) => o.textContent.includes('Theirs'))) fail("3: another tab's genre is not in the picker");
  win.close();
});
// ---- 4, 6 -------------------------------------------------------------------
await step(async () => {
  const win = await open('cleared', { stored: { presets: [{ name: 'kept', params: {} }] } });
  win.localStorage.clear();
  moveSwing(win);
  Object.defineProperty(win.document, 'hidden', { configurable: true, value: true });
  Object.defineProperty(win.document, 'visibilityState', { configurable: true, value: 'hidden' });
  win.document.dispatchEvent(new win.Event('visibilitychange'));
  if (!read(win, 'generator')) fail('6: the edit was not stored when the page was hidden');
  await sleep(400);
  same('4: a cleared store is stored again', names(win), 'kept');
  win.close();
});
// ---- 5 ----------------------------------------------------------------------
await step(async () => {
  const win = await open('declined', { stored: { presets: [{ name: 'kept', params: {} }] } });
  prefs.setConsent(false); // another tab's No thanks wipes the store
  same('5: control, wiped', names(win), '');
  moveSwing(win);
  await sleep(400);
  same('5: control, a No is honoured', names(win), '');
  $(win, 'consent-reopen').click();
  await waitUntil(() => win.document.querySelector('#consent-slot button'));
  [...win.document.querySelectorAll('#consent-slot button')].find((b) => /Save on this device/.test(b.textContent)).click();
  await sleep(400);
  same('5: presets listed here are stored on a yes', names(win), 'kept');
  win.close();
});
// ---- 7, 8, 9 -----------------------------------------------------------------
await step(async () => {
  const win = await open('names');
  save(win, '');
  moveSwing(win);
  save(win, '');
  same('7: two saves with no name', names(win), 'Untitled|Untitled 2');
  save(win, 'Calm');
  const first = JSON.stringify(read(win, 'presets')[2].params);
  moveSwing(win);
  save(win, 'Calm');
  const line = $(win, 'dial-confirm');
  if (!/^Saved as Calm, in place of the one there before\./.test(line.textContent)) fail(`8: a Save over a name said ${JSON.stringify(line.textContent)}`);
  if (JSON.stringify(read(win, 'presets')[2].params) === first) fail('8: control, the Save did not land');
  undoIn(line)?.click();
  same('8: Undo puts the old one back', JSON.stringify(read(win, 'presets')[2].params) === first, true);

  const pick = $(win, 'preset-load');
  for (const way of ['Undo', '⌘Z']) {
    pick.value = '2';
    $(win, 'preset-delete').click();
    same(`9: control, deleted (${way})`, names(win), 'Untitled|Untitled 2');
    const swing = JSON.stringify(win.__ambi4Engine.getParams().swing);
    if (way === 'Undo') undoIn(line)?.click();
    else press(win, win.document.body, 'z', { metaKey: true });
    same(`9: back with ${way}`, names(win), 'Untitled|Untitled 2|Calm');
    same(`9: the piece is untouched by ${way}`, JSON.stringify(win.__ambi4Engine.getParams().swing), swing);
  }
  press(win, win.document.body, 'z', { metaKey: true, shiftKey: true });
  same('9: ⇧⌘Z deletes it again', names(win), 'Untitled|Untitled 2');
  $(win, 'layout-name').value = 'Desk';
  $(win, 'layout-save').click();
  $(win, 'layout-forget').click();
  same('9: control, layout forgotten', Object.keys(read(win, 'layout').saved).join('|'), '');
  undoIn(line)?.click();
  same('9: the layout is back', Object.keys(read(win, 'layout').saved).join('|'), 'Desk');
  win.close();
});
await step(async () => {
  const win = await open('genre', { stored: { genres: [genre('u-mine', 'Mine')], genre: { favourites: ['u-mine'] } } });
  const select = $(win, 'genre-select');
  select.value = 'g:u-mine';
  select.dispatchEvent(new win.Event('change', { bubbles: true }));
  await waitUntil(() => win.__ambi4Engine.getParams().genre === 'u-mine');
  await sleep(400);
  $(win, 'genre-rules-forget').click();
  same('9: control, genre forgotten', JSON.stringify([read(win, 'genres').length, win.__ambi4Engine.getParams().genre]), '[0,null]');
  press(win, win.document.body, 'z', { metaKey: true });
  same('9: ⌘Z brings the genre back, and its tag', JSON.stringify([read(win, 'genres')[0]?.slug, win.__ambi4Engine.getParams().genre]), '["u-mine","u-mine"]');
  win.close();
});
// ---- 10, 11 --------------------------------------------------------------------
await step(async () => {
  const odd = ['__proto__', '🎹 <b>été</b>', 'constructor'];
  const saved = Object.create(null);
  for (const n of odd) saved[n] = layout;
  const stored = {
    presets: odd.map((name, i) => ({ name, params: { bpm: 70 + i } })),
    voices: [voice('v-new', 'From later', 'not-made-yet'), voice('v-mine', 'Mine')],
    genres: [genre('u-mine', 'My genre')],
    layout: { pins: [], saved },
    genre: { favourites: ['u-mine', 'synthwave'], hideOthers: false, picked: true },
    hidden: { voices: ['pad/glass', 'v-mine'], genres: [] },
  };
  let win = await open('file-out', { stored });
  let blob = null;
  let name = '';
  win.URL.createObjectURL = (b) => { blob = b; return 'blob:x'; };
  win.HTMLAnchorElement.prototype.click = function click() { name = this.download; };
  $(win, 'keep-open').click();
  if (!$(win, 'keep-more-box') || !$(win, 'keep-more-box').hidden) fail('11: the file is not folded under more');
  $(win, 'keep-more')?.click();
  $(win, 'keep-copy-out')?.click();
  const said = $(win, 'keep-status').textContent;
  if (!/^ambi4-everything-\d{4}-\d\d-\d\d\.json$/.test(name)) fail(`11: the file is named ${JSON.stringify(name)}`);
  if (!said.includes('3 presets, 1 voice, 1 genre and 3 layouts')) fail(`11: the file out said ${JSON.stringify(said)}`);
  const text = blob ? await new Promise((resolve) => {
    const reader = new win.FileReader();
    reader.onload = () => resolve(reader.result);
    reader.readAsText(blob);
  }) : '';
  win.close();
  const openFile = async (w, body) => {
    $(w, 'keep-status').textContent = '';
    const input = $(w, 'keep-copy-file');
    if (!input) return '';
    Object.defineProperty(input, 'files', { configurable: true, value: [{ text: async () => body }] });
    input.dispatchEvent(new w.Event('change', { bubbles: true }));
    await waitUntil(() => $(w, 'keep-status').textContent);
    return $(w, 'keep-status').textContent;
  };
  win = await open('file-in', { stored: { presets: [{ name: 'constructor', params: { bpm: 99 } }, { name: 'own', params: {} }] } });
  let words = await openFile(win, text);
  same('11: presets', names(win), ['constructor', 'own', '__proto__', '🎹 <b>été</b>', 'constructor 2'].join('|'));
  same('11: their own is not replaced', read(win, 'presets')?.[0].params.bpm, 99);
  same('11: voices, a newer build’s too', (read(win, 'voices') || []).map((v) => v.id).sort().join('|'), 'v-mine|v-new');
  same('11: genres', (read(win, 'genres') || []).map((g) => g.slug).join('|'), 'u-mine');
  same('11: layouts', Object.keys(read(win, 'layout')?.saved ?? {}).sort().join('|'), [...odd].sort().join('|'));
  same('11: favourites', (read(win, 'genre')?.favourites ?? []).join('|'), 'u-mine|synthwave');
  same('11: hidden', (read(win, 'hidden')?.voices ?? []).join('|'), 'pad/glass|v-mine');
  if (!/^Added 3 presets, 1 voice, 1 genre and 3 layouts\. Your own were left alone, so one came in as constructor 2\./.test(words)) fail(`11: opening it said ${JSON.stringify(words)}`);
  words = await openFile(win, text);
  if (!/^Nothing to add/.test(words)) fail(`11: opened twice, it said ${JSON.stringify(words)}`);
  same('11: opened twice adds nothing', (read(win, 'presets') || []).length, 5);
  words = await openFile(win, text.slice(0, text.length / 2));
  if (!/damaged or was cut short/.test(words)) fail(`11: half a file said ${JSON.stringify(words)}`);
  // ---- 10: this build's own Save keeps the voice it cannot play
  $(win, 'voice-edit-toggle-pad').click();
  const nameBox = () => [...$(win, 'voice-editor-pad').querySelectorAll('input[type="text"]')].find((i) => /name/i.test(`${i.placeholder} ${i.getAttribute('aria-label')}`));
  await waitUntil(nameBox, 5000);
  nameBox().value = 'Another';
  press(win, nameBox(), 'Enter');
  same('10: voices after a Save here', (read(win, 'voices') || []).map((v) => v.name).sort().join('|'), 'Another|From later|Mine');
  win.close();
});
// ---- 12 -----------------------------------------------------------------------
await step(async () => {
  const win = await open('asked', { cookie: null, stored: { presets: [{ name: 'kept', params: {} }] } });
  moveSwing(win);
  const card = () => win.document.querySelector('#consent-slot button');
  await waitUntil(card);
  if (!/No thanks deletes it/.test($(win, 'consent-slot').textContent)) fail('12: the card does not say No thanks deletes what is stored');
  win.document.cookie = `${GRANTED}; Path=/`;
  win.dispatchEvent(new win.Event('focus'));
  await sleep(50);
  if (card()) fail('12: the card still asks after another tab answered');
  same('12: nothing was deleted', names(win), 'kept');
  win.close();
});
forgetDevice();

if (failures.length) {
  realError(`keep-work-page FAILED: ${failures.length} failure(s):`);
  for (const f of failures) process.stderr.write(`  - ${f}\n`);
  process.exit(1);
}
console.log('keep-work-page ok: two tabs, a cleared store, a hidden page, deletes and the file all keep what was saved');
process.exit(0);
