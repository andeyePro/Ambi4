/**
 * A share link is a visit, not a takeover, until Save (fc-37/52) — run with:
 *   npm run build && node tests/link-hold-page.mjs
 *
 * Opening a share link stopped overwriting the stored setup at boot in
 * v0.0.285, but the settings funnel still stored the WHOLE live setup on the
 * first tab switch or dial move, so the link's setup replaced the visitor's
 * own with no Save made, while the arrival note said "Save to keep it".
 *
 * Against the built page in jsdom, consent granted:
 *   1. a device with its own setup (Synthwave) opens a link to Techno Tools;
 *   2. the arrival note says nothing is stored until Save, and that the
 *      visitor's own setup is kept;
 *   3. a tab switch stores the tab (a screen-only choice) and nothing else:
 *      the stored setup is still Synthwave, field for field;
 *   4. a dial move (Swing, by keyboard, reaching the engine) still leaves the
 *      stored setup as it was;
 *   5. the next plain visit plays Synthwave, on the tab the link visit left;
 *   6. opening the link again and pressing Save makes the link's setup the
 *      stored one;
 *   7. a device with NO setup of its own stores nothing from a link visit;
 *   8. choosing a DIFFERENT piece on a link visit (a genre, Next, a factory
 *      preset, a saved preset, Blank slate) makes it the visitor's: stored,
 *      kept by a later dial move, and the note stops saying it is not;
 *   9. Back and ⌘Z to the link's piece hold it again: a dial moved on it
 *      leaves the chosen piece stored; ⇧⌘Z away lets go again;
 *  10. after Save, Back to the link's piece is stored like any other;
 *  11. the same choice before the visitor has answered the storage question is
 *      kept when they then say yes.
 *
 * Red on v0.0.312: steps 2, 3, 4, 5 and 7 fail (the store holds Techno).
 */

import { boot, prefs, forgetDevice, waitUntil, adoptGlobals, clipboard, sleep, realError } from './lib/page-harness.mjs';

const failures = [];
const fail = (msg) => failures.push(msg);
const HOME = 'https://ambi4.work/';
const GRANTED = 'ambi4-consent=granted';
const STORE_WAIT = 450; // the funnel's debounce is 250 ms

const storedOf = (win) => {
  const raw = win.localStorage.getItem('ambi4:generator');
  return raw ? JSON.parse(raw) : null;
};
const withoutUi = (s) => { if (!s) return s; const { ui, ...rest } = s; return rest; };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const seedStored = (stored) => (win) => {
  if (stored) win.localStorage.setItem('ambi4:generator', JSON.stringify(stored));
};

async function pickGenre(win, slug) {
  adoptGlobals(win);
  const select = win.document.getElementById('genre-select');
  select.value = `g:${slug}`;
  select.dispatchEvent(new win.Event('change', { bubbles: true }));
  return waitUntil(() => win.__ambi4Engine.getParams().genre === slug);
}

async function moveSwing(win) {
  adoptGlobals(win);
  const knob = win.document.querySelector('#swing-dial [role="slider"]');
  if (!knob) return 'no Swing knob';
  const before = win.__ambi4Engine.getParams().swing;
  for (let i = 0; i < 30; i += 1) {
    knob.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
  }
  const moved = await waitUntil(() => !same(win.__ambi4Engine.getParams().swing, before));
  return moved ? '' : `Swing did not move at the engine (still ${JSON.stringify(before)})`;
}

// ---- the maker: a link to Techno Tools, then their own setup on Synthwave --------
forgetDevice();
const maker = await boot(HOME, { label: 'maker', cookie: GRANTED });
if (maker.failed) {
  realError(`link-hold-page FAILED: a clean device did not boot: ${maker.failed}`);
  process.exit(1);
}
if (!(await pickGenre(maker.win, 'techno-tools'))) fail('the maker could not pick Techno');
clipboard.text = '';
maker.win.document.getElementById('preset-share').click();
await waitUntil(() => clipboard.text.includes('#p='));
const link = clipboard.text;
if (!link.includes('#p=')) {
  realError('link-hold-page FAILED: Share copied no link');
  process.exit(1);
}
const LINK = HOME + link.slice(link.indexOf('#p='));
if (!(await pickGenre(maker.win, 'synthwave'))) fail('the maker could not pick Synthwave');
await sleep(STORE_WAIT);
const OWN = storedOf(maker.win);
if (!OWN || OWN.genre !== 'synthwave' || (OWN.ui && OWN.ui.activeTab === 'advanced')) {
  realError(`link-hold-page FAILED: the own setup was not stored as Synthwave on Simple (${JSON.stringify(OWN && { genre: OWN.genre, tab: OWN.ui && OWN.ui.activeTab })})`);
  process.exit(1);
}
maker.win.close();

// ---- 1-4. the link visit ----------------------------------------------------
forgetDevice();
let visit = await boot(LINK, { label: 'visit', cookie: GRANTED, seed: seedStored(OWN) });
if (visit.failed) fail(`the link visit did not boot: ${visit.failed}`);
else {
  const { win } = visit;
  if (win.__ambi4Engine.getParams().genre !== 'techno-tools') fail(`the link did not play Techno (${win.__ambi4Engine.getParams().genre})`);
  const note = win.document.getElementById('share-note');
  const said = note && !note.hidden ? note.textContent : '';
  if (!/Nothing from it is stored on this device until you press Save \(under Save or share\); your own setup is kept as it was and comes back on your next visit, unless you choose another piece here\./.test(said)) {
    fail(`the arrival note does not say what the visit keeps: ${JSON.stringify(said)}`);
  }
  if (/Save to keep it/.test(said)) fail('the arrival note still says "Save to keep it"');
  if (/—/.test(said)) fail('the arrival note carries an em dash');

  win.document.getElementById('tab-advanced').click();
  await sleep(STORE_WAIT);
  const afterTab = storedOf(win);
  if (!afterTab || !same(withoutUi(afterTab), withoutUi(OWN))) {
    fail(`a tab switch on a link visit replaced the stored setup (stored genre ${afterTab && afterTab.genre})`);
  }
  if (!afterTab || !afterTab.ui || afterTab.ui.activeTab !== 'advanced') {
    fail(`a tab switch on a link visit did not store the tab (${JSON.stringify(afterTab && afterTab.ui && afterTab.ui.activeTab)})`);
  }

  const moved = await moveSwing(win);
  if (moved) fail(moved);
  await sleep(STORE_WAIT);
  const afterDial = storedOf(win);
  if (!afterDial || !same(withoutUi(afterDial), withoutUi(OWN))) {
    fail(`a dial move on a link visit replaced the stored setup (stored genre ${afterDial && afterDial.genre}, swing ${JSON.stringify(afterDial && afterDial.swing)} vs own ${JSON.stringify(OWN.swing)})`);
  }
  // pagehide flushes a pending write: that flush must hold the link back too.
  await moveSwing(win);
  win.dispatchEvent(new win.Event('pagehide'));
  const afterHide = storedOf(win);
  if (!afterHide || !same(withoutUi(afterHide), withoutUi(OWN))) fail('the pagehide flush stored the link\'s setup');

  // ---- 5. the next plain visit -------------------------------------------
  const carried = storedOf(win);
  win.close();
  forgetDevice();
  const plain = await boot(HOME, { label: 'plain', cookie: GRANTED, seed: seedStored(carried) });
  if (plain.failed) fail(`the plain visit did not boot: ${plain.failed}`);
  else {
    const genre = plain.win.__ambi4Engine.getParams().genre;
    if (genre !== 'synthwave') fail(`the next plain visit played ${genre}, not the visitor's own Synthwave`);
    const tab = plain.win.document.getElementById('tab-advanced');
    if (!tab || tab.getAttribute('aria-selected') !== 'true') fail('the next plain visit did not open on the tab the link visit left');
    plain.win.close();
  }
}

// ---- 6. Save makes the link's setup the visitor's own -----------------------
forgetDevice();
visit = await boot(LINK, { label: 'save', cookie: GRANTED, seed: seedStored(OWN) });
if (visit.failed) fail(`the second link visit did not boot: ${visit.failed}`);
else {
  const { win } = visit;
  win.document.getElementById('preset-name').value = 'from the link';
  win.document.getElementById('preset-save').click();
  await sleep(STORE_WAIT);
  const stored = storedOf(win);
  if (!stored || stored.genre !== 'techno-tools') fail(`Save on a link visit did not store the link's setup (stored genre ${stored && stored.genre})`);
  const presets = prefs.get('presets');
  if (!Array.isArray(presets) || !presets.some((p) => p && p.name === 'from the link')) fail('Save on a link visit did not keep the preset');
  // Every later change is stored as normal.
  const moved = await moveSwing(win);
  if (moved) fail(moved);
  await sleep(STORE_WAIT);
  const later = storedOf(win);
  if (!later || same(later.swing, stored && stored.swing)) fail('after Save, a dial move on the link visit was not stored');
  win.close();
}

// ---- 7. a device with no setup of its own ----------------------------------
forgetDevice();
visit = await boot(LINK, { label: 'fresh', cookie: GRANTED });
if (visit.failed) fail(`a fresh device's link visit did not boot: ${visit.failed}`);
else {
  const { win } = visit;
  const note = win.document.getElementById('share-note');
  const said = note && !note.hidden ? note.textContent : '';
  if (!/Nothing from it is stored on this device until you press Save \(under Save or share\)\./.test(said) || /your own setup/.test(said)) {
    fail(`a fresh device's arrival note is not exact: ${JSON.stringify(said)}`);
  }
  win.document.getElementById('tab-advanced').click();
  await moveSwing(win);
  await sleep(STORE_WAIT);
  if (storedOf(win)) fail('a link visit on a device with no setup of its own stored the link\'s setup');
  win.close();
}

// ---- 8. a different piece is the visitor's own -------------------------------
const noteOf = (win) => { const n = win.document.getElementById('share-note'); return n && !n.hidden ? n.textContent : ''; };
const undoKey = (win, shiftKey = false) => {
  adoptGlobals(win);
  win.document.body.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'z', ctrlKey: true, shiftKey, bubbles: true, cancelable: true }));
};
const press = (win, id) => { adoptGlobals(win); win.document.getElementById(id).click(); };
const ways = {
  'another genre': (win) => pickGenre(win, 'synthwave'),
  Next: (win) => press(win, 'fast-forward'),
  'a factory preset': (win) => { adoptGlobals(win); win.document.querySelector('.factory-preset[data-preset="deep-focus"]').click(); },
  'Blank slate': (win) => press(win, 'blank-slate'),
  "Create's Blank slate": (win) => press(win, 'create-blank'),
  'a saved preset': (win) => {
    adoptGlobals(win);
    const load = win.document.getElementById('preset-load');
    load.value = '0';
    load.dispatchEvent(new win.Event('change', { bubbles: true }));
  },
};
for (const [name, act] of Object.entries(ways)) {
  forgetDevice();
  const seed = (win) => { if (name === 'a saved preset') win.localStorage.setItem('ambi4:presets', JSON.stringify([{ name: 'mine', params: withoutUi(OWN) }])); };
  visit = await boot(LINK, { label: `choose: ${name}`, cookie: GRANTED, seed });
  if (visit.failed) { fail(`${name}: did not boot: ${visit.failed}`); continue; }
  const { win } = visit;
  const linkSeed = win.__ambi4Engine.getParams();
  await act(win);
  await sleep(STORE_WAIT);
  const stored = storedOf(win);
  const live = win.__ambi4Engine.getParams();
  if (same(live, linkSeed)) fail(`${name} on a link visit changed nothing at the engine`);
  if (!stored) fail(`${name} on a link visit was not stored, so a reload loses it`);
  else if ((stored.genre ?? null) !== (live.genre ?? null)) fail(`${name}: stored genre ${stored.genre}, playing ${live.genre}`);
  if (/Nothing from it is stored/.test(noteOf(win))) fail(`${name}: the note still says nothing is stored`);
  if (!/yours now, and is kept on this device/.test(noteOf(win))) fail(`${name}: the note says ${JSON.stringify(noteOf(win))}`);
  await moveSwing(win);
  await sleep(STORE_WAIT);
  const later = storedOf(win);
  if (!later || same(later.swing, stored && stored.swing)) fail(`${name}: a later dial move was not stored`);
  win.close();
}

// ---- 9. Back, undo and redo --------------------------------------------------
for (const way of ['Back', 'undo']) {
  forgetDevice();
  visit = await boot(LINK, { label: way, cookie: GRANTED, seed: seedStored(OWN) });
  if (visit.failed) { fail(`${way}: did not boot: ${visit.failed}`); continue; }
  const { win } = visit;
  await pickGenre(win, 'synthwave');
  await sleep(STORE_WAIT);
  const chosen = storedOf(win);
  if (same(withoutUi(chosen), withoutUi(OWN))) fail(`${way}: the chosen genre was not stored`);
  if (way === 'Back') press(win, 'rewind'); else undoKey(win);
  await waitUntil(() => win.__ambi4Engine.getParams().genre === 'techno-tools');
  if (win.__ambi4Engine.getParams().genre !== 'techno-tools') fail(`${way} did not return to the link's piece`);
  await sleep(50);
  await moveSwing(win);
  await sleep(STORE_WAIT);
  if (!same(withoutUi(storedOf(win)), withoutUi(chosen))) fail(`${way} to the link's piece stored it (genre ${storedOf(win)?.genre})`);
  if (!/Nothing from it is stored/.test(noteOf(win))) fail(`${way}: the note does not say the link's piece is not stored: ${JSON.stringify(noteOf(win))}`);
  if (way === 'undo') {
    undoKey(win); // the dial
    await sleep(50);
    undoKey(win, true);
    await sleep(STORE_WAIT);
    if (storedOf(win)?.genre !== 'synthwave') fail('redo of a dial on the link piece stored the link');
  }
  // Save, then away and Back: the link's piece is theirs now.
  if (way === 'Back') {
    press(win, 'preset-save');
    await sleep(STORE_WAIT);
    if (storedOf(win)?.genre !== 'techno-tools') fail('Save after Back did not store the link\'s piece');
    await pickGenre(win, 'synthwave');
    await sleep(STORE_WAIT);
    press(win, 'rewind');
    await sleep(STORE_WAIT);
    if (storedOf(win)?.genre !== 'techno-tools') fail('Back to a SAVED link piece was held as a visit');
  }
  win.close();
}
{
  forgetDevice();
  visit = await boot(LINK, { label: 'redo', cookie: GRANTED });
  const { win } = visit;
  await pickGenre(win, 'synthwave');
  await sleep(STORE_WAIT);
  undoKey(win);
  await sleep(STORE_WAIT);
  undoKey(win, true);
  await sleep(STORE_WAIT);
  if (win.__ambi4Engine.getParams().genre !== 'synthwave') fail('redo did not bring the chosen genre back');
  await moveSwing(win);
  await sleep(STORE_WAIT);
  const stored = storedOf(win);
  if (stored?.genre !== 'synthwave' || !same(stored.swing, win.__ambi4Engine.getParams().swing)) fail('after redo, the chosen piece is not stored');
  win.close();
}

// ---- 11. chosen first, answered after ------------------------------------------
{
  forgetDevice();
  visit = await boot(LINK, { label: 'ask', cookie: '' });
  const { win } = visit;
  await pickGenre(win, 'synthwave');
  await sleep(STORE_WAIT);
  if (storedOf(win)) fail('a piece was stored before the visitor said yes');
  if (!/only if you choose Save on this device/.test(noteOf(win))) fail(`unanswered, the note says ${JSON.stringify(noteOf(win))}`);
  const yes = [...win.document.querySelectorAll('#consent-slot button')].find((b) => /Save on this device/.test(b.textContent));
  if (!yes) fail('no consent card after choosing a piece');
  else {
    yes.click();
    await sleep(STORE_WAIT);
    if (storedOf(win)?.genre !== 'synthwave') fail('saying yes did not keep the chosen piece');
  }
  win.close();
}
forgetDevice();

if (failures.length) {
  realError(`link-hold-page FAILED: ${failures.length} failure(s):`);
  for (const f of failures) process.stderr.write(`  - ${f}\n`);
  process.exit(1);
}
console.log('link-hold-page ok: a link visit stores only the tab until Save, the own setup comes back, Save makes the link yours, and so does choosing another piece');
process.exit(0);
