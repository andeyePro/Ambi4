/**
 * The retired instruments (src/scripts/retired-voices.js) — run with:
 *   node tests/retired-voices-smoke.mjs
 *
 * An older instrument is never offered and never drawn, yet plays wherever a
 * piece already names it. This holds the parts with no page: the engine's
 * drift between voices, the public genres with every track turned on, the
 * sound finder, New…'s plain sounds and the tour. Everything is run twice,
 * the second time with seven more voices in the list: adding one must stay a
 * one-line change. tests/retired-voices-page.mjs holds the pickers.
 *
 * Red before the list existed: Synthdrive's melody drifted onto Tines.
 */
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { recordPiece, mulberry } from './fixtures/genre-equivalence.mjs';
import { setGenreTable, sanitiseParams, RETIRED_VOICES, isRetiredVoice } from '../src/scripts/ambient-engine.js';
import { compileGenre } from '../src/scripts/genre-compiler.js';
import { VOICES } from '../src/scripts/engine-voices.js';
import { SOUND_WORDS, findSound } from '../src/scripts/sound-finder.js';
import { STARTING_PATCHES } from '../src/scripts/starting-patches.js';
import { LESSON_CHAPTERS, RULE_CHAPTERS } from '../src/scripts/page/tour-text.js';

const NOW = { pad: ['electric'], bass: ['upright'], melody: ['stab', 'tines', 'electric'], arp: ['electric'] };
const MAYBE = { bass: ['fingered'], melody: ['nylon', 'flute', 'tape'], pad: ['strings', 'choir'], arp: ['muted'] };

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const GENRES = readdirSync(new URL('../src/data/genres/', import.meta.url)).filter((f) => f.endsWith('.json'))
  .map((f) => JSON.parse(read(`../src/data/genres/${f}`)));
setGenreTable(GENRES);
const PUBLIC = [...read('../src/pages/index.astro').match(/PUBLIC_GENRE_SLUGS = new Set\(\[([^\]]+)\]/)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
assert.ok(PUBLIC.length >= 4 && PUBLIC.every((slug) => GENRES.some((g) => g.slug === slug)), `the public genres read as ${PUBLIC}`);

/** Every voice each track sounded, bar by bar. */
async function heard(params, seed, bars) {
  const out = {};
  await recordPiece(params, { seed, bars, step: 0.5, at: (engine) => {
    for (const [track, { voice }] of Object.entries(engine.getResolved().tracks)) (out[track] ??= new Set()).add(voice);
  } });
  return out;
}
const retiredIn = (sounded, own = {}) => Object.entries(sounded)
  .flatMap(([track, ids]) => [...ids].filter((id) => isRetiredVoice(track, id) && own[track] !== id).map((id) => `${track} ${id}`));

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('the list names voices the library has, and leaves every track some to offer', () => {
  for (const [set, entries] of Object.entries(RETIRED_VOICES)) {
    for (const [id, instead] of Object.entries(entries)) {
      assert.ok(VOICES[set]?.[id], `${set}.${id} is not a voice`);
      assert.ok(instead === null || (VOICES[set][instead] && !isRetiredVoice(set, instead)), `${set}.${id}: its replacement ${instead} is not offered`);
    }
    assert.ok(Object.keys(VOICES[set]).filter((id) => !isRetiredVoice(set, id)).length >= 4, `${set} has under four voices left`);
  }
});

test('a track left to drift never lands on a retired voice', async () => {
  for (const seed of [1, 2]) {
    const params = sanitiseParams({ bpm: 120, tracks: Object.fromEntries(['pad', 'bass', 'melody', 'arp'].map((id) => [id, { state: 'on', voiceWander: 1, macroPatch: [] }])) });
    const sounded = await heard(params, seed, 64);
    assert.deepEqual(retiredIn(sounded), []);
    assert.ok(sounded.melody.size >= 3, `the melody hardly moved: ${[...sounded.melody]}`);
  }
});

test('a track on a retired voice drifts off it and comes back', async () => {
  const params = sanitiseParams({ bpm: 120, tracks: { melody: { state: 'on', voice: 'tines', voiceWander: 1, macroPatch: [] } } });
  const turns = [];
  await recordPiece(params, { seed: 3, bars: 64, step: 0.5, at: (engine) => {
    const { voice } = engine.getResolved().tracks.melody;
    if (voice !== turns.at(-1)) turns.push(voice);
  } });
  assert.ok(turns.slice(1).includes('tines'), turns.join(' '));
  assert.deepEqual(turns.filter((id) => id !== 'tines' && isRetiredVoice('melody', id)), []);
});

test('no public genre names one, and every track turned on plays one that is offered', async () => {
  for (const genre of GENRES.filter((g) => PUBLIC.includes(g.slug))) {
    for (let seed = 1; seed <= 4; seed++) {
      const params = compileGenre(genre, { rng: mulberry(seed) });
      for (const track of Object.values(params.tracks)) track.state = 'on';
      assert.deepEqual(retiredIn(await heard(params, seed, 64)), [], `${genre.slug}, seed ${seed}`);
    }
  }
});

test('a genre that names one keeps it', async () => {
  let named = 0;
  for (const genre of GENRES) {
    const params = compileGenre(genre, { rng: mulberry(5) });
    const own = Object.entries(params.tracks).filter(([track, spec]) => isRetiredVoice(track, spec.voice));
    if (!own.length) continue;
    named += own.length;
    for (const [, spec] of own) spec.state = 'on';
    const sounded = await heard(params, 5, 2);
    for (const [track, spec] of own) assert.ok(sounded[track].has(spec.voice), `${genre.slug}: ${track} plays ${[...sounded[track]]}, not ${spec.voice}`);
  }
  assert.ok(named >= 4, `${named} tracks name one`);
});

test('the sound finder answers every word with a voice that is offered', () => {
  for (const { word } of SOUND_WORDS) {
    for (const set of ['pad', 'melody', 'bass', 'arp', 'texture']) {
      const { voice, moves } = findSound([word], set, { offered: (id) => !isRetiredVoice(set, id) });
      assert.ok(voice && !isRetiredVoice(set, voice), `${word} on ${set}: ${voice}`);
      assert.equal(moves.length, 2, `${word} on ${set}`);
    }
  }
});

test('New… and the tour stand on voices that are offered', () => {
  const on = [
    ...Object.entries(STARTING_PATCHES).flatMap(([id, { hosts }]) => Object.entries(hosts).map(([set, voice]) => [id, set, voice])),
    ...[...LESSON_CHAPTERS, ...RULE_CHAPTERS].filter((c) => c.voice).map((c) => [c.label, c.track, c.voice]),
  ];
  assert.ok(on.length >= 15);
  assert.deepEqual(on.filter(([, set, voice]) => isRetiredVoice(set, voice)), []);
  const words = JSON.stringify([LESSON_CHAPTERS, RULE_CHAPTERS]);
  for (const name of ['Organ stab', 'Tines', 'Upright', 'Electric guitar']) assert.ok(!words.includes(name), `the tour names ${name}`);
});

let failures = 0;
for (const round of ['as shipped', 'with seven more']) {
  if (round === 'as shipped') {
    for (const [set, ids] of Object.entries(NOW)) for (const id of ids) if (!isRetiredVoice(set, id)) { failures += 1; console.error(`FAIL ${set}.${id} is not retired`); }
  } else {
    for (const [set, ids] of Object.entries(MAYBE)) for (const id of ids) RETIRED_VOICES[set][id] ??= null;
  }
  for (const [name, fn] of tests) {
    try {
      await fn();
      console.log(`ok   ${name} (${round})`);
    } catch (error) {
      failures += 1;
      console.error(`FAIL ${name} (${round})\n     ${error.message}`);
    }
  }
}
console.log(failures ? `retired-voices-smoke FAILED: ${failures}` : 'retired-voices-smoke ok');
process.exit(failures ? 1 : 0);
