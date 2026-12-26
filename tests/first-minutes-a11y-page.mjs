/**
 * The first two minutes with a screen reader or only a keyboard, on the BUILT
 * page in jsdom:
 *
 *   npm run build && node tests/first-minutes-a11y-page.mjs
 *
 * tests/a11y-drive.mjs asks Chromium whether each control has a name; this
 * asks what a person meets in ORDER: a heading outline that never jumps, a
 * way past the transport, no loose explanations read out after every control,
 * one word when the music starts, rows told apart, and focus that is never
 * dropped by a button that disables itself or left behind by a panel that
 * opened at the far end of the page.
 */
import { readFileSync } from 'node:fs';
import { boot, forgetDevice, waitUntil, adoptGlobals, realError } from './fixtures/page-harness.mjs';

const failures = [];
const check = (ok, words) => { if (!ok) failures.push(words); };
const settle = (ms = 80) => new Promise((r) => setTimeout(r, ms));

forgetDevice();
const page = await boot('https://ambi4.work/', 'first-minutes', (win) => {
  // A wide window, where an ⓘ opens in the panel beside the page.
  win.matchMedia = (media) => ({ media, matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  Object.defineProperty(win.HTMLElement.prototype, 'offsetParent', { get() { return this.closest('[hidden]') ? null : this.parentElement; } });
});
if (page.failed) {
  realError(`first-minutes-a11y-page FAILED: the page did not boot: ${page.failed}`);
  process.exit(1);
}
const { win } = page;
adoptGlobals(win);
const doc = win.document;
const $ = (id) => doc.getElementById(id);
const shown = (el) => el.isConnected && !el.closest('[hidden]') && !el.closest('[aria-hidden="true"]');
const focusName = () => (doc.activeElement === doc.body ? '<body>' : doc.activeElement.id || doc.activeElement.className);
// A key press on a button is a click with detail 0; a finger's (and so a
// phone screen reader's) is one with detail 1 and pointerType touch.
const press = async (el, { touch = false } = {}) => {
  el.focus();
  const event = new win.MouseEvent('click', { bubbles: true, cancelable: true, detail: touch ? 1 : 0 });
  if (touch) Object.defineProperty(event, 'pointerType', { value: 'touch' });
  el.dispatchEvent(event);
  await settle();
};
const key = async (name) => {
  doc.activeElement.dispatchEvent(new win.KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }));
  await settle();
};

// ---- while it loads ---------------------------------------------------------
const built = readFileSync(new URL('../dist/index.html', import.meta.url), 'utf8');
check(/id="generator-loading"[^>]*role="status"[^>]*>Loading/.test(built), 'nothing says the generator is loading while the engine downloads');
check(/<noscript><p[^>]*>[^<]*JavaScript/.test(built), 'without JavaScript the page is blank and does not say why');
check($('generator-loading')?.hidden === true, 'the loading line is still there once the generator is');
check($('generator-unavailable').getAttribute('role') === 'alert', 'the "cannot run" line is not announced');

// ---- the outline --------------------------------------------------------------
const outline = () => [...doc.querySelectorAll('h1,h2,h3,h4,h5,h6,[role="heading"]')].filter(shown)
  .map((el) => ({ level: Number(el.getAttribute('aria-level') || el.tagName[1]), text: el.textContent.trim() }));
const checkOutline = (where, wanted) => {
  const heads = outline();
  check(heads.filter((h) => h.level === 1).length === 1 && heads[0].level === 1, `${where}: the page does not start with its one h1 (${JSON.stringify(heads.slice(0, 3))})`);
  heads.forEach((h, i) => {
    check(h.text, `${where}: heading ${i + 1} is empty`);
    if (i) check(h.level <= heads[i - 1].level + 1, `${where}: the outline jumps from "${heads[i - 1].text}" (${heads[i - 1].level}) to "${h.text}" (${h.level})`);
  });
  for (const text of wanted) check(heads.some((h) => h.text === text), `${where}: no heading "${text}"`);
};
checkOutline('first page', ['Transport', 'Oscilloscope and piano roll', 'Dials', 'Factory presets']);

// ---- the way past the transport ----------------------------------------------
{
  const first = [...doc.querySelectorAll('a[href],button,input,select,textarea,[tabindex="0"]')].find((el) => shown(el) && !el.disabled);
  check(first?.id === 'skip-to-controls', `the first Tab stop is not the skip link (${first?.id || first?.className})`);
  if ($('skip-to-controls')) await press($('skip-to-controls'));
  check(focusName() === 'tab-simple', `the skip link left focus on ${focusName()}, not the open tab`);
  check(!win.location.hash, 'the skip link wrote to the address bar, which belongs to share links');
}

// ---- no explanation is read twice --------------------------------------------
const loose = () => [...doc.querySelectorAll('.visually-hidden[id^="ui-desc-"], #play-along-note, #jam-note')].filter((el) => !el.hidden);
check(doc.querySelectorAll('[id^="ui-desc-"]').length > 10, 'no control has a description at all');
check(loose().length === 0, `${loose().length} control descriptions are also loose paragraphs, read again after the control`);
check($('fast-forward').getAttribute('aria-describedby') && doc.getElementById($('fast-forward').getAttribute('aria-describedby'))?.textContent.length > 20, 'Next lost its description');

// ---- Play ----------------------------------------------------------------------
{
  const said = [];
  const heard = $('transport-heard');
  if (!heard) failures.push('no live line says the music is playing');
  else new win.MutationObserver(() => said.push(heard.textContent)).observe(heard, { childList: true, characterData: true, subtree: true });
  const play = $('toggle-play');
  await press(play);
  await waitUntil(() => win.__ambi4Engine.running && /Finish/.test(play.textContent));
  await settle();
  check(!play.hasAttribute('aria-pressed'), 'the Play key reads "Finish, pressed" while playing: its label changes, so it is not a toggle');
  check(focusName() === 'toggle-play', `after Play focus is on ${focusName()}`);
  await press($('pause-toggle'));
  check(!$('pause-toggle').hasAttribute('aria-pressed'), 'the Pause key reads "Resume, pressed" while held');
  await press($('pause-toggle'));
  await settle(600);
  check(said.join() === 'Playing,Paused,Playing', `Play, Pause, Resume said ${JSON.stringify(said)}`);
}

// ---- buttons that take themselves away -----------------------------------------------
{
  await press($('fast-forward'));
  await waitUntil(() => !$('rewind').disabled);
  for (let i = 0; i < 30 && !$('rewind').disabled; i++) await press($('rewind'));
  check($('rewind').disabled, 'Back never ran out');
  check(focusName() === 'fast-forward', `the last Back left focus on ${focusName()}, a disabled button`);
}

// ---- the tour --------------------------------------------------------------------
{
  const panel = $('tutorial-panel');
  check($('tutorial-step-text').getAttribute('aria-live') === 'polite', 'Next in the tour changes the words and says nothing');
  check(panel.getAttribute('aria-describedby') === 'tutorial-step-text', 'opening the tour does not read its first step');
  await press($('tutorial-toggle'), { touch: true });
  check(panel.contains(doc.activeElement), `a tap on ? opened the tour and left focus on ${focusName()}, a page away from it`);
  const next = $('tutorial-next');
  for (let i = 0; i < 40 && !next.disabled; i++) await press(next);
  check(next.disabled, 'the tour never reached its last step');
  check(focusName() === 'tutorial-prev', `the tour's last step left focus on ${focusName()}, a disabled button`);
  for (let i = 0; i < 40 && !$('tutorial-prev').disabled; i++) await press($('tutorial-prev'));
  check(focusName() === 'tutorial-next', `the tour's first step left focus on ${focusName()}, a disabled button`);
  checkOutline('tour', ['Guided tour']);
  await key('Escape');
  check(panel.hidden && focusName() === 'tutorial-toggle', `Escape left the tour ${panel.hidden ? 'closed' : 'open'} with focus on ${focusName()}`);
}

// ---- an ⓘ opened beside the page ------------------------------------------------
{
  const info = doc.querySelector('#processor-info .info-button');
  await press(info);
  const panel = $('tutorial-panel');
  check(doc.activeElement === panel, `an ⓘ opened its words at the end of the page and left focus on ${focusName()}`);
  check(doc.getElementById(panel.getAttribute('aria-describedby'))?.closest('#tutorial-info'), 'the panel does not read the ⓘ words it opened with');
  await key('Escape');
  check(doc.activeElement === info && panel.getAttribute('aria-describedby') === 'tutorial-step-text', `Escape from an ⓘ left focus on ${focusName()}`);
}

// ---- Advanced: rows told apart, an editor with an outline --------------------------
await press($('tab-advanced'));
{
  const rows = [...doc.querySelectorAll('.track-row')];
  const names = rows.map((row) => (row.getAttribute('role') === 'group' ? row.getAttribute('aria-label') : null));
  check(rows.length >= 6 && names.every(Boolean) && new Set(names).size === rows.length, `the track rows are not named groups: every one reads "Level, Randomness, Edit" (${names})`);
  const edits = rows.map((row) => row.querySelector('.voice-edit-toggle').getAttribute('aria-label') || row.querySelector('.voice-edit-toggle').textContent.trim());
  check(new Set(edits).size === edits.length && edits.every((name) => name.startsWith('Edit ')), `the Edit buttons are all called the same (${edits})`);
  await press($('voice-edit-toggle-melody'));
  await waitUntil(() => outline().some((h) => h.text === 'Envelope'));
  checkOutline('melody editor', ['Sound', 'Tracks', 'Melody', 'Step sequencer', 'Envelope', 'Music', 'Presets']);
  for (const list of doc.querySelectorAll('[role="tablist"]')) {
    check(list.querySelector('[role="tab"]') && !list.querySelector('input'), `the tab list "${list.getAttribute('aria-label')}" holds no tabs`);
  }
  check(loose().length === 0, `${loose().length} descriptions in the open editor are also loose paragraphs`);
}

// ---- the chord cards -----------------------------------------------------------------
{
  const genre = $('genre-select');
  genre.value = 'g:synthwave';
  genre.dispatchEvent(new win.Event('change', { bubbles: true }));
  await waitUntil(() => doc.querySelectorAll('.chord-chip').length > 1);
  const cards = () => [...doc.querySelectorAll('.chord-chip')];
  await press(cards()[1].querySelector('.chord-chip-step'));
  check(doc.activeElement === cards()[1].querySelector('.chord-chip-step'), `moving a chord left focus on ${focusName()}`);
  const n = cards().length;
  await press(cards()[n - 1].querySelector('.chord-chip-drop'));
  check(cards().length === n - 1 && doc.activeElement === cards()[n - 2].querySelector('.chord-chip-drop'), `removing a chord left focus on ${focusName()}`);
}

// ---- other lists that rebuild themselves -------------------------------------------
{
  await press($('hook-rule-pool'));
  const addNow = $('hook-pool-add-now');
  check(addNow && shown(addNow), 'the chord loop has no pool to add to');
  if (addNow) {
    await press(addNow);
    check(!addNow.isConnected, 'the voicing pool no longer rebuilds: this check proves nothing');
    check(focusName() === 'hook-pool-add-now', `adding to the voicing pool left focus on ${focusName()}`);
  }
  await press($('genre-rules-toggle'));
  await waitUntil(() => $('genre-rules').querySelector('.rules-remove'));
  const mode = [...$('genre-rules').querySelectorAll('.rules-add')].find((b) => /mode/i.test(b.textContent));
  await press(mode);
  check(/mode/i.test(doc.activeElement.textContent) && doc.activeElement.classList.contains('rules-add'), `adding a mode left focus on ${focusName()}, not Add a mode`);
  await key('Escape');
}

// ---- Recipe ------------------------------------------------------------------------
await press($('recipe-toggle'));
await waitUntil(() => doc.querySelectorAll('.recipe-line').length > 20);
checkOutline('recipe', ['Piece', 'Chords']);

if (failures.length) {
  realError(`first-minutes-a11y-page FAILED (${failures.length})\n  - ${failures.join('\n  - ')}`);
  process.exit(1);
}
console.log('first-minutes-a11y-page: outline, skip link, one voice per control, Play, tour, ⓘ and rows all hold');
process.exit(0);
