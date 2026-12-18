/**
 * Parked voice edits do not travel in a share link (2026-12-18) — run with:
 *   npm run build && node tests/share-drafts-page.mjs
 *
 * voiceDrafts are the edits the leave-guard parks under Edited on one device.
 * Like lastTake they are session bookkeeping: a link opens identically
 * without them, so carrying them was size and a small leak (TODO "Decide
 * whether parked voice edits travel": they rode the own-genre link's diff).
 *
 * Against the built page in jsdom, consent granted:
 *   1. a maker whose stored setup holds a parked pad edit copies a Share link;
 *   2. the maker's own parked edit is still theirs (the strip is the link's
 *      alone, not the live settings');
 *   3. a fresh device opens the link and presses Save: the preset it keeps
 *      holds no voiceDrafts, so nothing parked arrived with the link.
 *
 * Red on v0.0.318: step 3 (the link carried the maker's parked edit).
 */

import { boot, prefs, forgetDevice, waitUntil, adoptGlobals, clipboard, sleep, realError } from './lib/page-harness.mjs';

const failures = [];
const fail = (msg) => failures.push(msg);
const HOME = 'https://ambi4.work/';
const GRANTED = 'ambi4-consent=granted';
const STORE_WAIT = 450; // the funnel's debounce is 250 ms
const PARKED = { pad: { warm: { filter: { cutoff: 640 } } } };

const storedOf = (win) => {
  const raw = win.localStorage.getItem('ambi4:generator');
  return raw ? JSON.parse(raw) : null;
};

// ---- the maker: a stored setup with a parked edit -------------------------
forgetDevice();
const first = await boot(HOME, { label: 'seed', cookie: GRANTED });
if (first.failed) {
  realError(`share-drafts-page FAILED: a clean device did not boot: ${first.failed}`);
  process.exit(1);
}
adoptGlobals(first.win);
const select = first.win.document.getElementById('genre-select');
select.value = 'g:synthwave';
select.dispatchEvent(new first.win.Event('change', { bubbles: true }));
await waitUntil(() => first.win.__ambi4Engine.getParams().genre === 'synthwave');
await sleep(STORE_WAIT);
const own = storedOf(first.win);
first.win.close();
if (!own) {
  realError('share-drafts-page FAILED: the maker stored no setup');
  process.exit(1);
}
own.voiceDrafts = structuredClone(PARKED);

forgetDevice();
const maker = await boot(HOME, {
  label: 'maker',
  cookie: GRANTED,
  seed: (win) => win.localStorage.setItem('ambi4:generator', JSON.stringify(own)),
});
if (maker.failed) {
  realError(`share-drafts-page FAILED: the maker did not boot: ${maker.failed}`);
  process.exit(1);
}
clipboard.text = '';
maker.win.document.getElementById('preset-share').click();
await waitUntil(() => clipboard.text.includes('#p='));
const link = clipboard.text;
if (!link.includes('#p=')) {
  realError('share-drafts-page FAILED: Share copied no link');
  process.exit(1);
}
const LINK = HOME + link.slice(link.indexOf('#p='));
// 2. The maker's own parked edit stays with them.
maker.win.document.getElementById('tab-advanced').click();
await sleep(STORE_WAIT);
const makerAfter = storedOf(maker.win);
if (!makerAfter || JSON.stringify(makerAfter.voiceDrafts) !== JSON.stringify(PARKED)) {
  fail(`sharing took the maker's own parked edit (${JSON.stringify(makerAfter && makerAfter.voiceDrafts)})`);
}
maker.win.close();

// ---- 3. a fresh device opens the link and saves it -------------------------
forgetDevice();
const visit = await boot(LINK, { label: 'visit', cookie: GRANTED });
if (visit.failed) fail(`the link visit did not boot: ${visit.failed}`);
else {
  const { win } = visit;
  adoptGlobals(win);
  if (win.__ambi4Engine.getParams().genre !== 'synthwave') fail(`the link did not play the maker's Synthwave (${win.__ambi4Engine.getParams().genre})`);
  win.document.getElementById('preset-name').value = 'from the link';
  win.document.getElementById('preset-save').click();
  await sleep(STORE_WAIT);
  // The preset Save keeps is the visit's whole setup (parked edits
  // included, as presets keep them), so it shows what the link brought.
  const presets = prefs.get('presets');
  const saved = Array.isArray(presets) ? presets.find((p) => p && p.name === 'from the link') : null;
  if (!saved || !saved.params) fail('Save on the link visit kept no preset');
  else if ('voiceDrafts' in saved.params) fail(`the share link carried parked voice edits: ${JSON.stringify(saved.params.voiceDrafts)}`);
  win.close();
}
forgetDevice();

if (failures.length) {
  realError(`share-drafts-page FAILED: ${failures.length} failure(s):`);
  for (const f of failures) process.stderr.write(`  - ${f}\n`);
  process.exit(1);
}
console.log('share-drafts-page ok: a share link leaves parked voice edits on the maker\'s device');
process.exit(0);
