/**
 * A link that did not arrive whole says so, and changes nothing — run with:
 *   npm run build && node tests/link-damage-page.mjs
 *
 * Against the built page in jsdom, on a device with a setup of its own:
 *   1. a link cut short at several lengths, one with a character changed, one
 *      whose middle an app replaced with an ellipsis, one lower-cased, and an
 *      empty one: the note says it was cut short or changed, no link name is
 *      shown, the engine holds the visitor's own setup, the store is as it was;
 *   2. a link with a line break, spaces or closing punctuation put in or
 *      after it opens as itself;
 *   3. a link with no checksum (every one minted before) still opens;
 *   4. a changed character anywhere in a sample of positions is never played;
 *   5. a link pasted into an open tab's address bar (a fragment change only)
 *      loads: the page reloads on it, and stores the last edit first;
 *   6. a link to a genre hidden on this device, and to one off the public
 *      list, plays that genre.
 *
 * Red on 27.0 beta 5: 1 (silent), 2, 4 and 5.
 */
import { boot, forgetDevice, waitUntil, adoptGlobals, clipboard, sleep, realError } from './lib/page-harness.mjs';

const failures = [];
const fail = (msg) => failures.push(msg);
const HOME = 'https://ambi4.work/';
const GRANTED = 'ambi4-consent=granted';
const die = (msg) => { realError(`link-damage-page FAILED: ${msg}`); process.exit(1); };

async function visit(url, label, seed = null) {
  forgetDevice();
  const { win, failed } = await boot(url, { label, cookie: GRANTED, seed });
  if (failed) die(`${label} did not boot: ${failed}`);
  adoptGlobals(win);
  return win;
}
async function pick(win, slug) {
  const select = win.document.getElementById('genre-select');
  select.value = `g:${slug}`;
  select.dispatchEvent(new win.Event('change', { bubbles: true }));
  if (!(await waitUntil(() => win.__ambi4Engine.getParams().genre === slug))) die(`could not pick ${slug}`);
}
async function copy(win) {
  clipboard.text = '';
  win.document.getElementById('preset-share').click();
  await waitUntil(() => clipboard.text.includes('#p='));
  return clipboard.text.slice(clipboard.text.indexOf('#p=') + 3);
}
/** What sounds, without the seed-drawn session fields. */
const sound = (win) => {
  const { seed: _seed, ...rest } = win.__ambi4Engine.getParams();
  return JSON.stringify(rest);
};

const maker = await visit(HOME, 'maker');
await pick(maker, 'techno-tools');
const LINK = await copy(maker);
const TECHNO = sound(maker);
await pick(maker, 'synthwave');
await sleep(450);
const OWN = maker.localStorage.getItem('ambi4:generator');
maker.close();
const own = (win) => win.localStorage.setItem('ambi4:generator', OWN);
const plain = await visit(HOME, 'own', own);
const OWN_SOUND = sound(plain);
plain.close();

const flip = (at) => LINK.slice(0, at) + (LINK[at] === 'A' ? 'B' : 'A') + LINK.slice(at + 1);
const mid = Math.floor(LINK.length / 2);
// ---- 1
const damaged = {
  'cut to a tweet': LINK.slice(0, 200),
  'cut in half': LINK.slice(0, mid),
  'one character short': LINK.slice(0, -1),
  'a character changed': flip(mid),
  'an ellipsis in the middle': `${LINK.slice(0, 60)}…${LINK.slice(-60)}`,
  'lower-cased': LINK.toLowerCase(),
  empty: '',
};
for (const [what, value] of Object.entries(damaged)) {
  const win = await visit(`${HOME}#p=${value}`, `damaged-${what}`, own);
  const note = win.document.getElementById('share-note');
  if (note.hidden || !/cut short or changed on its way here, so nothing from it was loaded/.test(note.textContent)) {
    fail(`1 ${what}: the note says ${JSON.stringify(note.hidden ? '' : note.textContent.slice(0, 120))}`);
  }
  if (/[a-z]/.test(win.document.getElementById('share-name-value').textContent)) fail(`1 ${what}: a link name is shown`);
  if (sound(win) !== OWN_SOUND) fail(`1 ${what}: the visitor's own setup is not what loaded`);
  if (win.localStorage.getItem('ambi4:generator') !== OWN) fail(`1 ${what}: the store changed`);
  win.close();
}
// ---- 2, 3
const { h: sum, ...unsummed } = JSON.parse(Buffer.from(LINK, 'base64url').toString('utf8'));
if (!sum) fail('3: a copied link carries no checksum');
const whole = {
  'a line break': `${LINK.slice(0, 76)}%0A${LINK.slice(76)}`,
  'a space': `${LINK.slice(0, 76)}%20${LINK.slice(76)}`,
  'a full stop and bracket': `${LINK}).`,
  'a tracking field': `${LINK}&utm_source=chat`,
  'no checksum': Buffer.from(JSON.stringify(unsummed), 'utf8').toString('base64url'),
};
for (const [what, value] of Object.entries(whole)) {
  const win = await visit(`${HOME}#p=${value}`, `whole-${what}`, own);
  if (sound(win) !== TECHNO) fail(`2, 3 ${what}: the link's piece is not what loaded`);
  if (!/^Loaded /.test(win.document.getElementById('share-note').textContent)) fail(`2, 3 ${what}: the note does not say it loaded`);
  win.close();
}
// ---- 4
for (let i = 1; i <= 8; i += 1) {
  const at = Math.floor((LINK.length * i) / 9);
  const win = await visit(`${HOME}#p=${flip(at)}`, `flip-${at}`, own);
  if (sound(win) !== OWN_SOUND) fail(`4: a link with character ${at} changed was played`);
  win.close();
}
// ---- 5
{
  const win = await visit(HOME, 'pasted', own);
  let reloaded = '';
  win.__ambi4Reload = () => { reloaded = win.location.hash; };
  const knob = win.document.querySelector('#swing-dial [role="slider"]');
  for (let i = 0; i < 5; i += 1) knob.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
  win.location.hash = '#other';
  await sleep(20);
  if (reloaded) fail('5: a fragment that is no link reloads the page');
  win.location.hash = `#p=${LINK}`;
  await waitUntil(() => reloaded, 1000);
  if (reloaded !== `#p=${LINK}`) fail('5: a link pasted into an open tab does nothing');
  if (win.localStorage.getItem('ambi4:generator') === OWN) fail('5: the edit made just before was not stored');
  win.close();
}
// ---- 6
{
  const hide = (win) => { own(win); win.localStorage.setItem('ambi4:hidden', JSON.stringify({ voices: [], genres: ['techno-tools'] })); };
  let win = await visit(`${HOME}#p=${LINK}`, 'hidden-here', hide);
  if (sound(win) !== TECHNO) fail('6: a link to a genre hidden here does not play it');
  win.close();
  const slug = 'acid-jazz';
  const value = Buffer.from(JSON.stringify({ o: { kind: 'genre', id: slug, seed: 5 }, d: {}, v: 1 }), 'utf8').toString('base64url');
  win = await visit(`${HOME}#p=${value}`, 'unlisted', own);
  if (win.__ambi4Engine.getParams().genre !== slug) fail(`6: a link to ${slug} plays ${win.__ambi4Engine.getParams().genre}`);
  win.close();
}
forgetDevice();

if (failures.length) {
  realError(`link-damage-page FAILED: ${failures.length} failure(s):`);
  for (const f of failures) process.stderr.write(`  - ${f}\n`);
  process.exit(1);
}
console.log('link-damage-page ok: a damaged link says so and changes nothing; one with an app’s marks in it opens');
process.exit(0);
