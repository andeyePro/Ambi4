/**
 * The tiny dials on the built page, where the dials' branches met:
 *   npm run build && node tests/tiny-dial-page.mjs
 *
 *  1. Undo works while a tiny dial has the focus. It kept every key to itself;
 *  2. a Recipe line that lands on a dial lets go of its highlight when the dial
 *     loses focus. The focus is on the slider inside the dial now, whose blur
 *     never reached the listener on the dial (with reduced motion the outline
 *     stayed for good).
 */
import { boot, forgetDevice, consoleErrors, realError, sleep, adoptGlobals } from './lib/page-harness.mjs';

const failures = [];
const check = (name, ok, detail = '') => {
  if (!ok) failures.push(name);
  (ok ? console.log : realError)(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` ${detail}`}`);
};

forgetDevice();
const page = await boot('https://ambi4.work/', {
  label: 'tiny-dial',
  cookie: 'ambi4-consent=granted',
  seed: (win) => win.localStorage.setItem('ambi4:generator', JSON.stringify({
    ui: { activeTab: 'advanced' },
    tracks: { pad: { state: 'on', level: { min: 0.3, max: 0.7 } } },
    sampling: { 'pad.level': 'chord' },
  })),
});
if (page.failed) {
  realError(`tiny-dial-page FAILED: the page did not boot: ${page.failed}`);
  process.exit(1);
}
const { win } = page;
adoptGlobals(win);
const doc = win.document;
const engine = win.__ambi4Engine;
const press = (el, key, more = {}) => el.dispatchEvent(new win.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more }));
const bay = (track, side) => doc.querySelector(`#track-level-${track} .knob-bay-${side}`);

check('the stored piece reached the engine', engine.getParams().sampling['pad.level'] === 'chord', JSON.stringify(engine.getParams().sampling));
await sleep(400);
bay('pad', 'left').focus();
press(bay('pad', 'left'), 'Backspace');
check('Backspace hands it back to inherit in the engine', engine.getParams().sampling['pad.level'] === undefined, JSON.stringify(engine.getParams().sampling));
await sleep(400);
press(bay('pad', 'left'), 'z', { metaKey: true });
await sleep(50);
check('Undo is heard from the tiny dial', engine.getParams().sampling['pad.level'] === 'chord', JSON.stringify(engine.getParams().sampling));

doc.getElementById('recipe-toggle').click();
for (let i = 0; i < 100 && doc.querySelectorAll('.recipe-line').length < 10; i += 1) await sleep(20);
const line = [...doc.querySelectorAll('.recipe-line')].find((el) => el.querySelector('.recipe-label')?.textContent === 'Tempo');
line.click();
for (let i = 0; i < 100 && !doc.querySelector('.knob.voice-picker-flash'); i += 1) await sleep(20);
const lit = doc.querySelector('.knob.voice-picker-flash');
check('a Recipe line lights the dial it lands on, and focuses its slider', lit && lit.contains(doc.activeElement) && doc.activeElement !== lit);
doc.activeElement.blur();
check('the light goes when the dial loses focus', lit && !lit.classList.contains('voice-picker-flash'));

const errors = consoleErrors.filter((l) => !/Not implemented/.test(l));
check('no console errors', errors.length === 0, errors.slice(0, 2).join(' | ').slice(0, 300));
console.log(`\n${failures.length ? `FAILED: ${failures.length}` : 'all green'}`);
process.exit(failures.length ? 1 : 0);
