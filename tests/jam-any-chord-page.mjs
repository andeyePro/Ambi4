/**
 * Jam on the BUILT page in jsdom, played from the computer keys, read at the
 * ENGINE as well as on the status line:
 *
 *   npm run build && node tests/jam-any-chord-page.mjs
 */
import { boot, forgetDevice, adoptGlobals, realError, waitUntil } from './fixtures/page-harness.mjs';
import { installHandTicker } from './fixtures/hand-ticker.mjs';

const failures = [];
const check = (ok, words) => { if (!ok) failures.push(words); };
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

forgetDevice();
const ticker = installHandTicker();
let clock = 0;
const { win, failed } = await boot('https://ambi4.work/', 'jam', (w) => {
  // A visit that left Match how busily I play off, and a setting of the
  // switch that is no longer there.
  w.localStorage.setItem('ambi4:jamDynamics', 'false');
  w.localStorage.setItem('ambi4:chordFollow', 'true');
  // The hand ticker is a Worker, made from an object URL, which jsdom lacks.
  w.URL.createObjectURL = () => 'blob:ticker';
  w.URL.revokeObjectURL = () => {};
  const Plain = w.AudioContext;
  w.AudioContext = class extends Plain {
    constructor() {
      super();
      Object.defineProperty(this, 'currentTime', { get: () => clock });
    }
  };
  adoptGlobals(w);
});
if (failed) {
  realError(`jam-any-chord-page FAILED: the page did not boot: ${failed}`);
  process.exit(1);
}
adoptGlobals(win);
const doc = win.document;
const $ = (id) => doc.getElementById(id);
const engine = win.__ambi4Engine;
const says = () => $('jam-status').textContent;
const tick = async (seconds, each = null) => {
  for (let t = 0; t < seconds; t += 0.02) {
    clock += 0.02;
    await ticker.tick();
    if (each) each();
  }
  await settle();
};
const keys = (type, list) => {
  for (const key of list) doc.body.dispatchEvent(new win.KeyboardEvent(type, { key, cancelable: true, code: `Key${key.toUpperCase()}`, bubbles: true }));
};
const change = (el, value) => {
  if (el.type === 'checkbox') el.checked = value; else el.value = value;
  el.dispatchEvent(new win.Event('change', { bubbles: true }));
};

change($('root'), 'C');
change($('mode'), 'ionian');
engine.setParams({
  bpm: 60, structure: 'drone', timeSignature: '4/4', harmony: { rhythm: 4, seed: [0, 4] },
  tracks: { pad: { state: 'on' }, bass: { state: 'on' }, melody: { state: 'off' }, arp: { state: 'off' }, texture: { state: 'off' }, percussion: { state: 'off' } },
});

// ---- the panel -----------------------------------------------------------------
check(!$('play-along-follow') && !/Follow my chords/.test(doc.body.textContent), 'Follow my chords is still on the page');
$('play-along-open').click();
$('play-along-toggle').click();
$('play-along-jam').click();
await settle();
check(engine.getJam().on, 'Jam never reached the engine');
check(says() === 'Press Play, then play a chord', `before Play the line says ${JSON.stringify(says())}`);
check($('jam-more-box').hidden, 'the choices are not folded away');
const line = [...$('play-along-jam').parentElement.children].map((el) => el.id);
check(line.join() === 'play-along-jam,jam-info,jam-status', `beside Jam: ${line}`);
$('jam-more').click();
check(!$('jam-more-box').hidden && $('jam-more').getAttribute('aria-expanded') === 'true', 'more does not open');
const choices = [...$('jam-more-box').querySelectorAll('label > span')].map((el) => el.textContent.trim());
check(choices.join('|') === 'Listens for:|Follow my tempo|Follow my key|Match how busily I play', `under more: ${choices}`);
check(!$('jam-dynamics').checked && engine.getResolved().jamDynamics === false, 'Match how busily I play forgot it was off');
change($('jam-dynamics'), true);
check(engine.getResolved().jamDynamics === true, 'switching it on never reached the engine');
check(win.localStorage.getItem('ambi4:jamDynamics') === 'true', `kept as ${win.localStorage.getItem('ambi4:jamDynamics')}`);

// ---- a chord outside the key ------------------------------------------------------
const notes = [];
const lines = [];
engine.on('note', (e) => { if (!e.live && Number.isFinite(e.midi) && ['pad', 'bass'].includes(e.track)) notes.push(e); });
const hear = () => { if (lines.at(-1) !== says()) lines.push(says()); };
if (!engine.running) $('toggle-play').click();
check(await waitUntil(() => engine.running), 'Play did not start the piece');
await tick(5.2, hear);
check(says() === 'Play a chord', `playing, the line says ${JSON.stringify(says())}`);
// C sharp, F, G sharp, B on the computer keys: D flat 7 in C major.
keys('keydown', ['s', 'v', 'h', 'm']);
const struck = clock;
await tick(2, hear);
const jam = engine.getJam();
check(jam.following && jam.name === 'Db7', `the engine follows ${JSON.stringify(jam)}`);
check(lines.slice(1).join('|') === 'You: D♭ 7|The band is on D♭ 7', `the line said ${JSON.stringify(lines)}`);
const after = notes.filter((n) => n.time > struck + 0.05);
const first = Math.min(...after.map((n) => n.time));
check(first <= struck + 1.13, `the band moved ${(first - struck).toFixed(2)} s after the chord`);
for (const track of ['pad', 'bass']) {
  const pcs = after.filter((n) => n.track === track).map((n) => n.midi % 12);
  check(pcs.length && pcs.every((pc) => [1, 5, 8, 11].includes(pc)), `${track} played ${pcs} over D flat 7`);
}

// ---- let go: two bars later, its own ----------------------------------------------
keys('keyup', ['s', 'v', 'h', 'm']);
await tick(6, hear);
check(engine.getJam().name === 'Db7', 'the band went back before two bars');
await tick(7, hear);
check(!engine.getJam().following, 'the band never went back');
check(says() === "Back to the band's own chords", `the line says ${JSON.stringify(says())}`);

// ---- no chord -----------------------------------------------------------------------
keys('keydown', ['z', 's', 'x', 'd']);
await tick(1.5, hear);
check(/^No chord recognised/.test(says()), `four neighbouring keys: ${JSON.stringify(says())}`);
keys('keyup', ['z', 's', 'x', 'd']);
$('play-along-toggle').click();
await settle();
check(!engine.getJam().on && says() === '', 'Keys off left Jam on');

if (failures.length) {
  realError(`jam-any-chord-page FAILED (${failures.length}):`);
  for (const failure of failures) realError(`  - ${failure}`);
  process.exit(1);
}
console.log('jam-any-chord-page: Jam from the computer keys, the engine and the line agree');
process.exit(0);
