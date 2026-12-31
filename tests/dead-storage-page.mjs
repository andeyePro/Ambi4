/**
 * A browser that keeps nothing is not asked to remember (fc-43) — run with:
 *   npm run build && node tests/dead-storage-page.mjs
 *
 * In a private window or a locked-down browser the consent card still asked
 * "Remember your settings and presets on this device?", a yes kept nothing,
 * and a preset Save then said "storage is full" (prefs.set swallowed the
 * reason). Against the built page in jsdom:
 *   1. storage refusing every write, nothing answered: a dial move does NOT
 *      raise the ask, no consent cookie is set, and the slot says settings
 *      and presets last this visit only;
 *   2. a preset Save there says why it is for this visit only, and never
 *      calls the store full;
 *   3. the same with localStorage itself throwing (a SecurityError);
 *   4. consent granted on an earlier visit, storage now dead: Save gives the
 *      real reason, not "full";
 *   5. controls: working storage still gets the ask; a store that is really
 *      full (a one-byte write lands, the preset list does not) still says
 *      full; prefs.lastFailure() names each reason.
 *
 * Red on v0.0.312: 1, 2, 3 and 4 fail.
 */

import { boot, prefs, forgetDevice, waitUntil, adoptGlobals, sleep, realError } from './lib/page-harness.mjs';

const failures = [];
const fail = (msg) => failures.push(msg);
const HOME = 'https://ambi4.work/';
const WAIT = 450;

const askShowing = (win) => [...win.document.querySelectorAll('#consent-slot button')]
  .some((b) => /Save on this device|No thanks/.test(b.textContent));
const slotText = (win) => (win.document.getElementById('consent-slot')?.textContent || '').trim();
const underDials = (win) => (win.document.getElementById('dial-confirm')?.textContent || '').trim();

async function moveSwing(win) {
  adoptGlobals(win);
  const knob = win.document.querySelector('#swing-dial [role="slider"]');
  if (!knob) return false;
  const before = JSON.stringify(win.__ambi4Engine.getParams().swing);
  for (let i = 0; i < 30; i += 1) knob.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
  return waitUntil(() => JSON.stringify(win.__ambi4Engine.getParams().swing) !== before);
}
function savePreset(win, name) {
  adoptGlobals(win);
  win.document.getElementById('preset-name').value = name;
  win.document.getElementById('preset-save').click();
}
const listed = (win, name) => [...win.document.querySelectorAll('#preset-load option')].some((o) => o.textContent === name);

for (const storage of ['dead', 'blocked']) {
  // ---- 1. nothing answered, storage dead --------------------------------
  forgetDevice();
  const { win, failed } = await boot(HOME, { label: `unasked-${storage}`, storage });
  if (failed) { fail(`${storage}: the page did not boot: ${failed}`); continue; }
  if (!(await moveSwing(win))) fail(`${storage}: Swing did not move at the engine`);
  await sleep(WAIT);
  if (askShowing(win)) fail(`${storage}: the consent card still asks to remember settings in a browser that keeps nothing`);
  if (/ambi4-consent=/.test(win.document.cookie)) fail(`${storage}: a consent cookie was set (${win.document.cookie})`);
  const said = slotText(win);
  if (!/last this visit only/.test(said) || !/private window, or storage turned off/.test(said)) {
    fail(`${storage}: the slot does not say settings and presets last this visit only (${JSON.stringify(said)})`);
  }
  // ---- 2. a preset Save there --------------------------------------------
  savePreset(win, 'kept here?');
  await waitUntil(() => underDials(win) !== "", 3000); // a loaded event loop can be slow to say it
  const line = underDials(win);
  if (!listed(win, 'kept here?')) fail(`${storage}: the preset was not listed for the visit`);
  if (!/listed for this visit only: this browser is not keeping anything for this site/.test(line)) {
    fail(`${storage}: Save did not give the real reason (${JSON.stringify(line)})`);
  }
  if (/full/i.test(line)) fail(`${storage}: Save called a dead store full`);
  if (/—/.test(line + said)) fail(`${storage}: the new words carry an em dash`);
  win.close();
}

// ---- 4. consent granted earlier, storage now dead ----------------------------
forgetDevice();
{
  const { win, failed } = await boot(HOME, { label: 'granted-dead', storage: 'dead', cookie: 'ambi4-consent=granted' });
  if (failed) fail(`granted-dead: the page did not boot: ${failed}`);
  else {
    savePreset(win, 'granted dead');
    await waitUntil(() => underDials(win) !== "", 3000); // a loaded event loop can be slow to say it
    const line = underDials(win);
    if (/full/i.test(line) || !/this browser is not keeping anything for this site/.test(line)) {
      fail(`granted-dead: Save did not give the real reason (${JSON.stringify(line)})`);
    }
    if (prefs.lastFailure && prefs.lastFailure() !== 'unavailable') fail(`granted-dead: prefs.lastFailure() is ${prefs.lastFailure()}`);
    win.close();
  }
}

// ---- 5. controls ----------------------------------------------------------------
forgetDevice();
{
  const { win, failed } = await boot(HOME, { label: 'live' });
  if (failed) fail(`live: the page did not boot: ${failed}`);
  else {
    await moveSwing(win);
    await sleep(WAIT);
    if (!askShowing(win)) fail('live: working storage no longer gets the consent ask');
    if (win.document.getElementById('consent-dead')) fail('live: working storage says nothing can be remembered');
    if (win.localStorage.getItem('ambi4:probe') !== null) fail('live: the probe key was left behind');
    win.close();
  }
}
forgetDevice();
{
  // A store with room for a byte but not for the preset list: really full.
  const seedFull = (win) => {
    const real = win.localStorage;
    const store = {
      get length() { return real.length; },
      key: (i) => real.key(i),
      getItem: (k) => real.getItem(k),
      setItem: (k, v) => {
        if (String(v).length > 2000) { const e = new Error('QuotaExceededError'); e.name = 'QuotaExceededError'; throw e; }
        real.setItem(k, v);
      },
      removeItem: (k) => real.removeItem(k),
      clear: () => real.clear(),
    };
    Object.defineProperty(win, 'localStorage', { configurable: true, value: store });
  };
  const { win, failed } = await boot(HOME, { label: 'full', cookie: 'ambi4-consent=granted', seed: seedFull });
  if (failed) fail(`full: the page did not boot: ${failed}`);
  else {
    savePreset(win, 'too big');
    await waitUntil(() => underDials(win) !== "", 3000); // a loaded event loop can be slow to say it
    const line = underDials(win);
    if (!/storage is full/.test(line)) fail(`full: a really full store no longer says so (${JSON.stringify(line)})`);
    if (typeof prefs.lastFailure !== 'function') fail('prefs.lastFailure() does not exist');
    else if (prefs.lastFailure() !== 'full') fail(`full: prefs.lastFailure() is ${prefs.lastFailure()}`);
    win.close();
  }
}
forgetDevice();

if (failures.length) {
  realError(`dead-storage-page FAILED: ${failures.length} failure(s):`);
  for (const f of failures) process.stderr.write(`  - ${f}\n`);
  process.exit(1);
}
console.log('dead-storage-page ok: a browser that keeps nothing is not asked, and Save gives the real reason');
process.exit(0);
