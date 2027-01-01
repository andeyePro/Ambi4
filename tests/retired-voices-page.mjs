/**
 * The retired instruments on the page (src/scripts/retired-voices.js) — run with:
 *   npm run build && node tests/retired-voices-page.mjs
 *
 * No picker, New… list, Rules line-up or Pool offers one; a track that is on
 * one still shows it by name, says it is an older sound, and lets it go once
 * another is picked. Run again with seven more in the list, through a link to
 * a genre that uses three of them. tests/retired-voices-smoke.mjs holds the
 * engine, the sound finder and the tour.
 */
import { readdirSync } from 'node:fs';
import { applyRules, boot, forgetDevice, seedWith, waitUntil, adoptGlobals, encodePayload, realError } from './fixtures/page-harness.mjs';

const ASTRO = new URL('../dist/_astro/', import.meta.url);
const engineFile = readdirSync(ASTRO).find((f) => /^ambient-engine\..*\.js$/.test(f));
// The page reads the list off this same module, so a voice added here is retired there.
const RETIRED = Object.values(await import(new URL(engineFile, ASTRO).href))
  .find((v) => v?.melody?.tines === 'epiano');
const NOW = { pad: ['electric'], bass: ['upright'], melody: ['stab', 'tines', 'electric'], arp: ['electric'] };
const MAYBE = { bass: ['fingered'], melody: ['nylon', 'flute', 'tape'], pad: ['strings', 'choir'], arp: ['muted'] };
// A stand-in for the replacement each of the seven is to have.
const INSTEAD = { fingered: 'double', muted: 'string' };
const SETS = Object.keys(NOW);

const failures = [];
const fail = (why) => failures.push(why);
const link = (id) => `https://ambi4.work/#p=${encodePayload({ o: { kind: 'genre', id, seed: 5 }, d: {}, v: 1 })}`;

async function visit(url, label, seed, body) {
  forgetDevice();
  const { win, failed } = await boot(url, label, seed);
  if (failed) { fail(`${label}: ${failed}`); return; }
  adoptGlobals(win);
  const doc = win.document;
  const tools = {
    win, doc, engine: win.__ambi4Engine,
    picker: (track) => doc.getElementById(`track-voice-${track}`),
    listed: (track) => [...doc.querySelectorAll(`#track-voice-${track} .stock-voices option`)].map((o) => o.value),
    words: (track) => doc.getElementById(doc.getElementById(`track-voice-${track}`).getAttribute('aria-describedby'))?.textContent || '',
    choose: (el, value) => { el.value = value; el.dispatchEvent(new win.Event('change', { bubbles: true })); },
  };
  await body(tools);
  win.close();
}

/** Nothing on a page that uses none of `gone` offers one. */
const nothingOffers = (label, gone) => visit('https://ambi4.work/', label,
  seedWith({ generator: { genre: 'techno-tools', origin: { kind: 'genre', id: 'techno-tools', seed: 5 } }, hidden: { voices: ['bass/upright'], genres: [] } }),
  async ({ doc, listed, picker, choose, engine, words }) => {
    const offered = (where, set, ids) => {
      if (ids.length < 4) fail(`${label}: ${where} on ${set} lists only ${ids}`);
      for (const id of ids) if (gone[set].includes(id)) fail(`${label}: ${where} offers ${set} ${id}`);
    };
    for (const set of SETS) {
      offered('the picker', set, listed(set));
      if (/older sound/.test(words(set))) fail(`${label}: the ${set} picker calls its voice old`);
    }
    if (doc.querySelector('#track-voice-bass .hidden-entry')) fail(`${label}: a retired voice hidden earlier is offered back`);
    // New…, every voice by kind.
    for (const set of SETS) {
      choose(picker(set), '__new');
      await waitUntil(() => doc.querySelector('#voice-new-chooser [data-door="instrument"]'));
      doc.querySelector('#voice-new-chooser [data-door="synth"]')?.click();
      if (doc.querySelector('#voice-new-chooser [data-start="additive"]')?.disabled !== (set !== 'melody')) fail(`${label}: New… should offer a plain Additive on the melody, and only there (${set})`);
      doc.querySelector('.new-voice-back')?.click();
      doc.querySelector('#voice-new-chooser [data-door="instrument"]')?.click();
      const list = doc.getElementById(`new-voice-instrument-${set}`);
      offered('New…', set, [...(list?.options || [])].map((o) => o.value).filter(Boolean));
      doc.querySelector('.new-voice-close')?.click();
    }
    // The Rules line-up, and the voice its + offers first.
    doc.getElementById('genre-rules-toggle').click();
    const row = (set) => doc.querySelector(`#genre-rules-lineup-ui .rules-lineup-row[data-track="${set}"]`);
    await waitUntil(() => row('bass'));
    for (const set of SETS) {
      row(set)?.querySelector('.rules-voice-add')?.click();
      for (const el of row(set)?.querySelectorAll('.rules-voice-pick') || []) {
        // A row on a voice the genre's own pool names keeps it, and offers no other.
        offered('the Line-up', set, [...el.options].map((o) => o.value).filter((id) => id !== el.value));
      }
      if (!row(set)?.querySelector('.rules-voice-pick')) fail(`${label}: the Line-up has no voice for ${set}`);
    }
    doc.getElementById('genre-rules-cancel')?.click();
    // The Pool, made from every voice the track has.
    doc.getElementById('tab-advanced').click();
    doc.getElementById('voice-edit-toggle-bass').click();
    await waitUntil(() => doc.getElementById('voice-rule-pool-bass'));
    doc.getElementById('voice-rule-pool-bass')?.click();
    await waitUntil(() => doc.getElementById('blend-add-bass'));
    const pool = doc.getElementById('voice-blend-editor');
    offered('the Pool', 'bass', [...(pool?.querySelectorAll('.blend-row[data-voice]') || [])].map((r) => r.dataset.voice)
      .concat([...(pool?.querySelectorAll('#blend-add-bass option') || [])].map((o) => o.value).filter(Boolean)));
  });

/** A link to a genre on one plays it, shows it, says what it is, and lets it go. */
const stillPlays = (label, slug, uses) => visit(link(slug), label, null, async ({ engine, picker, listed, words, choose, doc }) => {
  for (const [track, id, name, instead] of uses) {
    if (engine.getParams().tracks[track].voice !== id) fail(`${label}: ${track} plays ${engine.getParams().tracks[track].voice}, not ${id}`);
    const option = [...picker(track).options].find((o) => o.value === id);
    if (option?.textContent !== name) fail(`${label}: the ${track} picker does not list ${name}`);
    if (!picker(track).selectedOptions[0]?.textContent.startsWith(name)) fail(`${label}: the ${track} picker reads ${picker(track).selectedOptions[0]?.textContent}`);
    if (!words(track).endsWith(`${name} is an older sound, kept for old pieces.${instead ? ` Use ${instead} instead.` : ''}`)) fail(`${label}: the ${track} tooltip reads "${words(track)}"`);
  }
  // Rules shows the genre's own voices, and Next draws the genre again with them.
  doc.getElementById('genre-rules-toggle').click();
  const picks = (t) => [...doc.querySelectorAll(`#genre-rules-lineup-ui .rules-lineup-row[data-track="${t}"] .rules-voice-pick`)];
  await waitUntil(() => picks(uses[0][0]).length);
  for (const [t, v] of uses) if (!picks(t).some((el) => el.value === v)) fail(`${label}: Rules does not show ${t} on ${v}`);
  applyRules(doc);
  doc.getElementById('genre-rules-cancel')?.click();
  const pieceWas = JSON.stringify(engine.getParams());
  doc.querySelector('[data-transport="fastforward"]').click();
  await waitUntil(() => JSON.stringify(engine.getParams()) !== pieceWas);
  for (const [t, v] of uses) if (engine.getParams().tracks[t].voice !== v) fail(`${label}: after Rules and Next ${t} plays ${engine.getParams().tracks[t].voice}, not ${v}`);
  const [track, id] = uses[0];
  const other = listed(track).find((v) => v !== id);
  choose(picker(track), other);
  await waitUntil(() => doc.getElementById('leave-guard') || engine.getParams().tracks[track].voice === other);
  doc.querySelector('#leave-guard .leave-guard-move')?.click();
  await waitUntil(() => engine.getParams().tracks[track].voice === other && !listed(track).includes(id));
  if (listed(track).includes(id)) fail(`${label}: ${id} is still offered after ${track} moved to ${other}`);
  if (/older sound/.test(words(track))) fail(`${label}: the tooltip still calls ${other} old`);
});

await nothingOffers('now', NOW);
if (!RETIRED) fail('the engine publishes no list of retired voices');
else {
  // Before any page that plays one: an earlier page's timers still act on `document`.
  for (const [set, ids] of Object.entries(MAYBE)) for (const id of ids) RETIRED[set][id] ??= INSTEAD[id] || null;
  await nothingOffers('seven more', Object.fromEntries(SETS.map((set) => [set, Object.keys(RETIRED[set])])));
  await stillPlays('soul-groove', 'soul-groove', [['melody', 'tines', 'Tines', 'Electric piano'], ['bass', 'fingered', 'Fingered', 'Double bass'], ['pad', 'strings', 'Strings'], ['arp', 'muted', 'Muted comp', 'Plucked string']]);
  await stillPlays('bossa', 'bossa', [['bass', 'upright', 'Upright', 'Double bass'], ['melody', 'nylon', 'Nylon guitar']]);
}
forgetDevice();

if (failures.length) {
  realError(`retired-voices-page FAILED:\n  - ${failures.join('\n  - ')}`);
  process.exit(1);
}
console.log('retired-voices-page ok: offered nowhere, still played and named where a piece has one');
process.exit(0);
