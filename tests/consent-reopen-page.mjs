/**
 * Changing your mind after No thanks (fc-44) — run with:
 *   npm run build && node tests/consent-reopen-page.mjs
 *
 * No thanks sets a year-long cookie and nothing in the page asked again; only
 * clearing cookies did. Against the built page in jsdom:
 *   1. no answer yet: the footer's Remember on this device is hidden;
 *   2. No thanks on the card: it appears in the footer, at once;
 *   3. a visit with the year-long No cookie: it is there from boot;
 *   4. pressing it reopens the card; Save on this device grants, the link
 *      goes, and this visit's setup and presets land in storage;
 *   5. pressing it and saying No thanks again keeps the No and the link;
 *   6. a granted visit never shows it.
 *
 * Red on v0.0.312: there is no such link, so 2-5 fail.
 */

import { boot, forgetDevice, waitUntil, adoptGlobals, sleep, realError } from './lib/page-harness.mjs';

const failures = [];
const fail = (msg) => failures.push(msg);
const HOME = 'https://ambi4.work/';
const WAIT = 450;

const reopen = (win) => win.document.getElementById('consent-reopen');
const reopenShowing = (win) => {
  const button = reopen(win);
  if (!button) return false;
  for (let el = button; el; el = el.parentElement) if (el.hidden) return false;
  return Boolean(button.closest('footer'));
};
const cardButton = (win, label) => [...win.document.querySelectorAll('#consent-slot button')].find((b) => b.textContent === label);

async function moveSwing(win) {
  adoptGlobals(win);
  const knob = win.document.querySelector('#swing-dial [role="slider"]');
  if (!knob) return false;
  const before = JSON.stringify(win.__ambi4Engine.getParams().swing);
  for (let i = 0; i < 30; i += 1) knob.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
  return waitUntil(() => JSON.stringify(win.__ambi4Engine.getParams().swing) !== before);
}

// ---- 1-2. a first visit, No thanks on the card ------------------------------
forgetDevice();
{
  const { win, failed } = await boot(HOME, { label: 'first' });
  if (failed) fail(`first: the page did not boot: ${failed}`);
  else {
    if (reopenShowing(win)) fail('first: Remember on this device shows before any answer');
    await moveSwing(win);
    await sleep(WAIT);
    const no = cardButton(win, 'No thanks');
    if (!no) fail('first: a dial move raised no consent card');
    else {
      no.click();
      await sleep(30);
      if (!/ambi4-consent=denied/.test(win.document.cookie)) fail('first: No thanks set no denied cookie');
      if (!reopenShowing(win)) fail('first: after No thanks the footer offers no Remember on this device');
    }
    win.close();
  }
}

// ---- 3-4. the year-long No, then a yes from the footer ----------------------
forgetDevice();
{
  const { win, failed } = await boot(HOME, { label: 'declined-yes', cookie: 'ambi4-consent=denied' });
  if (failed) fail(`declined: the page did not boot: ${failed}`);
  else if (!reopenShowing(win)) fail('declined: a visit with the No cookie has no Remember on this device in the footer');
  else {
    // This visit's own things, kept in memory under the No.
    await moveSwing(win);
    win.document.getElementById('preset-name').value = 'mine';
    win.document.getElementById('preset-save').click();
    await sleep(WAIT);
    if (win.localStorage.getItem('ambi4:presets') !== null) fail('declined: a preset reached storage under No thanks');
    const swing = win.__ambi4Engine.getParams().swing;
    reopen(win).click();
    await sleep(30);
    const yes = cardButton(win, 'Save on this device');
    if (!yes) fail('declined: Remember on this device did not reopen the card');
    else {
      if (reopenShowing(win)) fail('declined: the footer link stays while its card is open');
      yes.click();
      await sleep(WAIT);
      if (!/ambi4-consent=granted/.test(win.document.cookie)) fail(`declined: the yes did not grant (${win.document.cookie})`);
      if (reopenShowing(win)) fail('declined: the footer link stays after a yes');
      const presets = JSON.parse(win.localStorage.getItem('ambi4:presets') || 'null');
      if (!Array.isArray(presets) || !presets.some((p) => p && p.name === 'mine')) fail('declined: the visit\'s preset did not land in storage on the yes');
      const stored = JSON.parse(win.localStorage.getItem('ambi4:generator') || 'null');
      if (!stored || JSON.stringify(stored.swing) !== JSON.stringify(swing)) fail(`declined: the visit's setup did not land in storage on the yes (stored swing ${JSON.stringify(stored && stored.swing)}, live ${JSON.stringify(swing)})`);
    }
    win.close();
  }
}

// ---- 5. asking again and saying No again ------------------------------------
forgetDevice();
{
  const { win, failed } = await boot(HOME, { label: 'declined-no', cookie: 'ambi4-consent=denied' });
  if (failed) fail(`declined-no: the page did not boot: ${failed}`);
  else if (!reopen(win)) fail('declined-no: no Remember on this device');
  else {
    reopen(win).click();
    await sleep(30);
    const no = cardButton(win, 'No thanks');
    if (!no) fail('declined-no: the card did not reopen');
    else {
      no.click();
      await sleep(30);
      if (!/ambi4-consent=denied/.test(win.document.cookie)) fail('declined-no: the second No did not keep the No');
      if (!reopenShowing(win)) fail('declined-no: after a second No the footer link is gone');
    }
    win.close();
  }
}

// ---- 6. granted -------------------------------------------------------------
forgetDevice();
{
  const { win, failed } = await boot(HOME, { label: 'granted', cookie: 'ambi4-consent=granted' });
  if (failed) fail(`granted: the page did not boot: ${failed}`);
  else if (reopenShowing(win)) fail('granted: Remember on this device shows on a granted visit');
  if (!failed) win.close();
}
forgetDevice();

if (failures.length) {
  realError(`consent-reopen-page FAILED: ${failures.length} failure(s):`);
  for (const f of failures) process.stderr.write(`  - ${f}\n`);
  process.exit(1);
}
console.log('consent-reopen-page ok: after No thanks the footer offers the choice again, and a yes keeps the visit');
process.exit(0);
