/**
 * The drum kits' dials say and do what they claim — run with:
 *   npm run build && node tests/drum-dials-page.mjs
 *
 * On the BUILT page (the shared jsdom harness), reading the ENGINE's value and
 * not only the readout:
 *  1. Bury is on the kick's tab alone and Buzz on the snare's; Common has
 *     neither. A lane of the person's own that plays a kick has Bury.
 *  2. A Bury or Buzz stored for the whole kit still reaches the engine, shows
 *     on its drum's tab, and its Recipe line leads there.
 *  3. The Acoustic kit's Noise is a balance: a stored 1, every old patch, reads
 *     50%; its ends are the skin alone and the noise alone. Other kits' is not.
 *  4. Every kit has a Noise type, it reaches the engine, and a link that
 *     carries one is stamped for the build that knows it. An untouched one is not.
 */
import { boot, forgetDevice, waitUntil, adoptGlobals, realError, seedWith, clipboard } from './fixtures/page-harness.mjs';

const failures = [];
const check = (name, ok, got) => { if (!ok) failures.push(`${name}: ${JSON.stringify(got)}`); };
const same = (name, got, want) => check(name, JSON.stringify(got) === JSON.stringify(want), got);

forgetDevice();
const setup = {
  genre: null, scaleId: 'minorPentatonic', key: 0, bpm: 90,
  tracks: { percussion: { state: 'on', voice: 'acoustic', lanes: [['low', 'Low'], ['mid', 'Mid'], ['high', 'High'], ['floor', 'Floor', 'low']].map(([id, label, kind = id]) => ({ id, label, kind })) } },
};
const page = await boot('https://ambi4.work/', 'drum-dials', seedWith({
  generator: setup,
  presets: [{ name: 'whole kit', params: { ...setup, patches: { percussion: { acoustic: { source: { noise: 1 }, strike: { bury: 0.8, buzz: 0.9 } } } } } }],
}));
if (page.failed) {
  realError(`drum-dials-page FAILED: the page did not boot: ${page.failed}`);
  process.exit(1);
}
const { win } = page;
adoptGlobals(win);
const doc = win.document;
const engine = win.__ambi4Engine;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const change = (el, value) => { el.value = value; el.dispatchEvent(new win.Event('change', { bubbles: true })); };
const key = (el, name, more = {}) => el.dispatchEvent(new win.KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...more }));
const editor = (track) => doc.getElementById(`voice-editor-${track}`);
const open = async (track) => {
  if (!editor(track) || editor(track).hidden) doc.getElementById(`voice-edit-toggle-${track}`).click();
  await waitUntil(() => editor(track) && !editor(track).hidden && editor(track).querySelector('.patch-controls .knob-cell'));
};
const dial = (track, field) => editor(track).querySelector(`.patch-controls .knob-cell[data-field="${field}"] .knob`);
const reads = (track, field) => dial(track, field)?.querySelector('.knob-value')?.textContent ?? null;
const strikes = (track) => [...editor(track).querySelectorAll('.patch-controls .knob-cell[data-field^="strike."]')].map((c) => c.dataset.field.slice(7)).sort();
const tab = async (value) => {
  const el = doc.getElementById(`kit-kind-percussion-${value}`);
  if (!el) { failures.push(`no ${value} tab`); return; }
  el.checked = true;
  el.dispatchEvent(new win.Event('change', { bubbles: true }));
  await wait(60);
};
const pick = async (track, voice) => {
  const was = engine.getParams().tracks[track].voice !== voice && dial(track, 'source.noise');
  change(doc.getElementById(`track-voice-${track}`), voice);
  await waitUntil(() => {
    doc.querySelector('#leave-guard .leave-guard-move')?.click(); // an edited voice asks first
    return engine.getParams().tracks[track].voice === voice;
  });
  if (was) await waitUntil(() => dial(track, 'source.noise') && dial(track, 'source.noise') !== was); // the editor redraws after
  await wait(60);
};
const kit = () => engine.getParams().patches?.percussion?.acoustic ?? {};
const share = async () => {
  clipboard.text = '';
  doc.getElementById('preset-share').click();
  await waitUntil(() => clipboard.text.includes('#p='));
  const text = clipboard.text.slice(clipboard.text.indexOf('#p=') + 3);
  return JSON.parse(Buffer.from(text.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
};

await open('percussion');
await pick('percussion', 'acoustic');
const unstamped = (await share()).v ?? 0;

// 1 -- which dial is on which tab
await tab('common');
same('Common', strikes('percussion'), ['vary']);
await tab('low');
same('the kick', strikes('percussion'), ['bury', 'vary']);
await tab('mid');
same('the snare', strikes('percussion'), ['buzz', 'vary']);
await tab('high');
same('the hat', strikes('percussion'), ['vary']);
await tab('floor');
same('a kick lane of the person\u2019s own', strikes('percussion'), ['bury', 'vary']);

// 2 -- values stored for the whole kit
{
  // Loaded as a saved preset is.
  change(doc.getElementById('preset-load'), '0');
  doc.querySelector('#leave-guard .leave-guard-move')?.click();
  await waitUntil(() => kit().strike?.bury === 0.8);
  same('the whole kit\u2019s Bury and Buzz are in the engine', [kit().strike?.bury, kit().strike?.buzz], [0.8, 0.9]);
  await open('percussion');
  await tab('low');
  same('the kick\u2019s tab reads the kit\u2019s Bury', reads('percussion', 'strike.bury'), '80%');
  await tab('mid');
  same('the snare\u2019s tab reads the kit\u2019s Buzz', reads('percussion', 'strike.buzz'), '90%');
  const toggle = doc.getElementById('recipe-toggle');
  const linesFor = async (label) => {
    if (doc.getElementById('recipe-sheet').hidden) toggle.click();
    await waitUntil(() => doc.querySelectorAll('.recipe-line').length > 20);
    return win.__ambi4Recipe().flatMap((s) => s.lines).filter((l) => l.label.endsWith(label) && l.go?.track === 'percussion');
  };
  same('and the Recipe leads a whole kit\u2019s value to a tab that has the dial', [(await linesFor('Bury')).map((l) => [l.go.kind, l.value.split(', ')[0]]), (await linesFor('Buzz')).map((l) => [l.go.kind, l.value.split(', ')[0]])],
    [[['low', '80%'], ['floor', '80%']], [['mid', '90%']]]);
  toggle.click();
  for (const [lane, field, end] of [['low', 'strike.bury', 'Home'], ['mid', 'strike.buzz', 'End']]) {
    await open('percussion');
    await tab(lane);
    const knob = dial('percussion', field);
    if (!knob) { failures.push(`${lane}: no ${field} dial`); continue; }
    key(knob, end, { shiftKey: true });
    await wait(60);
    const at = field.slice(7);
    const held = kit().perKind?.[lane]?.strike?.[at];
    check(`${field} turned on its tab is the engine's, for that drum`, held === (end === 'End' ? 1 : 0) || (held && held.max === 1), kit());
    await tab('common');
    const label = at === 'bury' ? 'Bury' : 'Buzz';
    const lines = (await linesFor(label)).filter((l) => l.go.kind === lane);
    same(`a Recipe line for ${label}`, lines.length, 1);
    if (!lines.length) continue;
    doc.querySelector(`.recipe-line[data-recipe="${lines[0].id}"]`).click();
    await waitUntil(() => doc.activeElement?.closest?.('.knob-cell')?.dataset.field === field);
    const landed = doc.activeElement?.closest?.('.knob-cell');
    same(`the ${label} line lands on its dial`, [landed?.dataset.field, landed?.querySelector('.knob-value')?.textContent], [field, lines[0].value.split(', ')[0]]);
    if (!doc.getElementById('recipe-sheet').hidden) toggle.click();
  }
}

// 3 -- Noise as a balance
await open('percussion');
{
  const noise = () => dial('percussion', 'source.noise');
  const stored = () => kit().source?.noise;
  change(doc.getElementById('preset-load'), '0');
  await waitUntil(() => kit().strike?.bury === 0.8);
  await tab('common');
  check('a stored 1 is still 1', stored() === 1, stored());
  same('and reads as the middle', [reads('percussion', 'source.noise'), noise()?.querySelector('.knob-dial').getAttribute('aria-valuemax')], ['50%', '2']);
  key(noise(), 'End');
  await wait(60);
  same('its top is noise alone', [stored(), reads('percussion', 'source.noise')], [2, '100%']);
  check('a link with noise past the middle carries the new stamp', (await share()).v === 12, (await share()).v);
  key(noise(), 'Home');
  await wait(60);
  same('its bottom is the skin alone', [stored(), reads('percussion', 'source.noise')], [0, '0%']);
  noise().querySelector('.knob-value').click();
  const typed = noise().querySelector('input');
  typed.value = '75';
  key(typed, 'Enter');
  await wait(60);
  same('a typed 75% is three quarters of the way', [stored(), reads('percussion', 'source.noise')], [1.5, '75%']);
}

// 4 -- Noise type, on every kit
for (const voice of ['soft', 'hand', 'tick', 'dust', 'acoustic']) {
  await pick('percussion', voice);
  await tab('common');
  const type = dial('percussion', 'source.noiseType');
  if (!type) { failures.push(`${voice}: no Noise type`); continue; }
  same(`${voice} opens at White`, reads('percussion', 'source.noiseType'), 'White');
  if (voice !== 'acoustic') same(`${voice}: Noise is a plain level`, dial('percussion', 'source.noise').querySelector('.knob-dial').getAttribute('aria-valuemax'), '1');
  key(type, 'End');
  await wait(60);
  same(`${voice}: Brown reaches the engine`, [engine.getParams().patches.percussion?.[voice]?.source?.noiseType, reads('percussion', 'source.noiseType')], ['brown', 'Brown']);
}
check('a link with a Noise type carries the new stamp', (await share()).v === 12, (await share()).v);
check('an untouched kit\u2019s link does not', unstamped < 12, unstamped);

if (failures.length) {
  realError(`drum-dials-page FAILED (${failures.length})\n  - ${failures.join('\n  - ')}`);
  process.exit(1);
}
console.log('drum-dials-page ok: each drum\u2019s own dials on its own tab, Noise a balance on the Acoustic kit, a Noise type on all five');
process.exit(0);
