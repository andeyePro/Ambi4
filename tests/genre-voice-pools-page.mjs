/**
 * The voices each track may play, chosen in Rules — run with:
 *   npm run build && node tests/genre-voice-pools-page.mjs
 *
 * The Line-up's Voices are weighted rows. This drives them as a person does
 * and reads the ENGINE: what is typed lands, a hand-picked voice on a track
 * that was not touched survives, an untouched genre is not called edited, and
 * a genre saved from the panel keeps the pool so Next draws from it.
 */
import { applyRules, boot, forgetDevice, seedWith, waitUntil, adoptGlobals, realError } from './fixtures/page-harness.mjs';

const failures = [];
const same = (got, want, what) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) failures.push(`${what}: ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`);
};
forgetDevice();
const page = await boot('https://ambi4.work/', 'pools', seedWith({ generator: { genre: 'techno-tools', origin: { kind: 'genre', id: 'techno-tools', seed: 5 } } }));
if (page.failed) {
  realError(`genre-voice-pools-page FAILED — the page did not boot: ${page.failed}`);
  process.exit(1);
}
const { win } = page;
adoptGlobals(win);
const doc = win.document;
const engine = win.__ambi4Engine;
const fire = (el, type) => el.dispatchEvent(new win.Event(type, { bubbles: true }));
const choose = (el, value) => { el.value = value; fire(el, 'change'); };
const type = (el, value) => { el.value = value; fire(el, 'input'); fire(el, 'change'); };
const row = (track) => doc.querySelector(`#genre-rules-lineup-ui .rules-lineup-row[data-track="${track}"]`);
const pills = (track) => [...row(track).querySelectorAll('.rules-voice')];
const shown = (track) => pills(track).map((p) => [p.querySelector('select').value, p.querySelector('input')?.value ?? null, p.querySelector('.rules-voice-share')?.textContent ?? null]);
const add = (track) => row(track).querySelector('.rules-voice-add').click();
const apply = () => applyRules(doc);
const toggle = doc.getElementById('genre-rules-toggle');
const error = () => { const el = doc.getElementById('genre-rules-error'); return el.hidden ? '' : el.textContent; };
const rule = (track) => engine.getParams().tracks[track].voiceRule;

choose(doc.getElementById('genre-select'), 'g:synthwave');
doc.querySelector('#leave-guard .leave-guard-move')?.click();
await waitUntil(() => engine.getParams().genre === 'synthwave');
toggle.click();
await waitUntil(() => row('bass'));

// Synthdrive's own bass, shown and playing: the mellow Round, no saw.
same(shown('bass'), [['round', null, null]], "Synthdrive's bass voices");
same(engine.getParams().tracks.bass.voice, 'round', "Synthdrive's bass at the engine");
same(shown('pad'), [['polysaw', null, null]], 'one voice shows no weight');

// The pad slips to other voices now and then unless told not to, and says so.
const when = (track) => row(track).querySelector('.rules-voice-when')?.value;
same(when('pad'), 'roam', "what the unedited pad's menu says");
same(rule('pad') ?? null, null, 'the unedited pad has no rule at the engine');

// Apply with nothing touched is not an edit.
apply();
same(toggle.textContent, 'Rules', 'the button after an Apply of nothing');

// A voice picked by hand on the melody is not this panel's business.
choose(doc.getElementById('track-voice-melody'), 'bell');
await waitUntil(() => engine.getParams().tracks.melody.voice === 'bell');

// Three voices for the pad, one at weight 0, drawn each section.
add('pad');
choose(pills('pad')[1].querySelector('select'), 'strings');
add('pad');
choose(pills('pad')[2].querySelector('select'), 'choir');
if (![...pills('pad')[2].querySelectorAll('option')].find((o) => o.value === 'strings').disabled) failures.push('a voice already listed is offered a second time');
type(pills('pad')[0].querySelector('input'), '1.5');
type(pills('pad')[1].querySelector('input'), '0.5');
type(pills('pad')[2].querySelector('input'), '0');
same(shown('pad').map((p) => p[2]), ['75%', '25%', '0%'], 'the odds beside the weights');
choose(row('pad').querySelector('.rules-voice-when'), 'section');
apply();
same(error(), '', 'the message after Apply');
const padRule = { chance: 1, when: 'section', pool: [{ id: 'polysaw', weight: 1.5 }, { id: 'strings', weight: 0.5 }], order: 'weight' };
const sorted = (r) => r && { chance: r.chance, when: r.when, pool: r.pool, order: r.order };
await waitUntil(() => rule('pad'));
same(sorted(rule('pad')), padRule, 'the pad pool at the engine');
same(engine.getParams().tracks.melody.voice, 'bell', 'the hand-picked melody voice after ruling the pad');
same(toggle.textContent, 'Rules · edited', 'the button after an edit');

// Two for the bass, drawn once a piece unless told otherwise.
add('bass');
choose(pills('bass')[1].querySelector('select'), 'fingered');
same([when('bass'), shown('bass').map((p) => p[2])], ['piece', ['50%', '50%']], 'a second bass voice');
apply();
await waitUntil(() => rule('bass'));

// Every weight at 0 is refused in words, and changes nothing.
type(pills('bass')[0].querySelector('input'), '0');
type(pills('bass')[1].querySelector('input'), '0');
apply();
if (!/Bass: at least one voice/.test(error())) failures.push(`all weights at 0 said ${JSON.stringify(error())}`);
same(rule('bass')?.pool?.length, 2, 'the bass pool after a refused Apply');

// One voice left is the only one the track plays, until others are let in.
pills('bass')[1].querySelector('.rules-remove').click();
choose(pills('bass')[0].querySelector('select'), 'sub');
apply();
same(error(), '', 'the message once one voice is left');
await waitUntil(() => engine.getParams().tracks.bass.voice === 'sub');
const subOnly = { chance: 1, when: 'piece', pool: [{ id: 'sub', weight: 1 }], order: 'weight' };
same([when('bass'), rule('bass')], ['only', subOnly], 'one bass voice at the engine');
choose(row('bass').querySelector('.rules-voice-when'), 'roam');
apply();
await waitUntil(() => !rule('bass'));
same([engine.getParams().tracks.bass.voice, rule('bass') ?? null], ['sub', null], 'one bass voice with others let in');
choose(row('bass').querySelector('.rules-voice-when'), 'only');
apply();
await waitUntil(() => rule('bass'));

// A change plays as it is made, with the panel left open and the field kept.
const typing = pills('pad')[1]?.querySelector('input');
if (typing) {
  typing.focus();
  type(typing, '4');
  await waitUntil(() => rule('pad')?.pool?.[1]?.weight === 4);
  same([rule('pad')?.pool?.[1]?.weight, doc.activeElement === typing, doc.getElementById('genre-rules').hidden], [4, true, false], 'a weight typed with the panel open: at the engine, focus kept, panel open');
  type(typing, '0.5');
  await waitUntil(() => rule('pad')?.pool?.[1]?.weight === 0.5);
} else failures.push('the pad has no second voice to type a weight for');
await new Promise((r) => setTimeout(r, 400));

// Closing the panel plays a change made just before: by its button, by Escape, and by a press outside.
const panel = doc.getElementById('genre-rules');
const bpm = () => engine.getParams().bpm;
const setTempo = (value) => {
  const cell = doc.querySelector('#genre-rules-tempo-ui .rules-dial[data-field="essence.bpm"]');
  cell.querySelector('.knob-value').click();
  const box = cell.querySelector('.knob-value-edit');
  box.value = value;
  box.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
};
const closers = {
  'the Rules button': () => toggle.click(),
  Escape: () => panel.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })),
  'a press outside': () => doc.body.dispatchEvent(new win.Event('pointerdown', { bubbles: true })),
};
let tempo = 150;
for (const [how, close] of Object.entries(closers)) {
  tempo += 5;
  setTempo(`${tempo}-${tempo}`);
  close();
  await waitUntil(() => bpm() === tempo);
  same([panel.hidden, bpm()], [true, tempo], `closing by ${how} with the tempo changed`);
  toggle.click();
  await waitUntil(() => !panel.hidden && row('bass'));
}
// Rules that cannot be applied are kept, and the panel opens on them again.
add('bass');
for (const pill of pills('bass')) type(pill.querySelector('input'), '0');
toggle.click();
same([panel.hidden, rule('bass')], [true, subOnly], 'closing on rules that cannot be applied');
if (!/not applied yet/.test(doc.body.textContent)) failures.push('closing on rules that cannot be applied said nothing');
toggle.click();
same(shown('bass').map((p) => p[1]), ['0', '0'], 'the refused rules on opening again');
if (!/at least one voice/.test(error())) failures.push(`opening on refused rules shows ${JSON.stringify(error())} for why`);
pills('bass')[1].querySelector('.rules-remove').click();
toggle.click();
same(toggle.textContent, 'Rules · edited', 'the button after putting it right and closing');
toggle.click();
await waitUntil(() => row('bass'));

// Saved as a genre of your own, the pool is the genre's: Next keeps it.
doc.getElementById('genre-rules-name').value = 'Pools';
setTempo('170-170'); // not applied: Save does it
doc.getElementById('genre-rules-save').click();
await waitUntil(() => String(engine.getParams().genre).startsWith('u-'));
same(shown('pad').map((p) => p[0]), ['polysaw', 'strings'], "the saved genre's pad voices");
same(bpm(), 170, 'the tempo typed just before Save genre');
{
  // Picking the genre again is a new draw, by the same road as Next.
  const mine = engine.getParams().genre;
  for (const value of ['g:techno-tools', `g:${mine}`]) {
    choose(doc.getElementById('genre-select'), value);
    doc.querySelector('#leave-guard .leave-guard-move')?.click();
    await waitUntil(() => `g:${engine.getParams().genre}` === value);
  }
  same(sorted(rule('pad')), padRule, 'the pad pool after a new draw');
  same([engine.getParams().tracks.bass.voice, rule('bass')], ['sub', subOnly], 'the bass voice after a new draw');
}

win.close();
if (failures.length) {
  realError(`genre-voice-pools-page FAILED (${failures.length}):\n  - ${failures.join('\n  - ')}`);
  process.exit(1);
}
console.log('genre-voice-pools-page: ok — the voices chosen in Rules are the voices drawn');
process.exit(0);
