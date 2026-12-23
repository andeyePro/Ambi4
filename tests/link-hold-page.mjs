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
 *   7. a device with NO setup of its own stores nothing from a link visit.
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
  if (!/Nothing from it is stored on this device until you press Save \(Advanced, Presets, more\); your own setup is kept as it was and comes back on your next visit\./.test(said)) {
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
  if (!/Nothing from it is stored on this device until you press Save \(Advanced, Presets, more\)\./.test(said) || /your own setup/.test(said)) {
    fail(`a fresh device's arrival note is not exact: ${JSON.stringify(said)}`);
  }
  win.document.getElementById('tab-advanced').click();
  await moveSwing(win);
  await sleep(STORE_WAIT);
  if (storedOf(win)) fail('a link visit on a device with no setup of its own stored the link\'s setup');
  win.close();
}
forgetDevice();

if (failures.length) {
  realError(`link-hold-page FAILED: ${failures.length} failure(s):`);
  for (const f of failures) process.stderr.write(`  - ${f}\n`);
  process.exit(1);
}
console.log('link-hold-page ok: a link visit stores only the tab until Save, the own setup comes back, Save makes the link yours');
process.exit(0);
