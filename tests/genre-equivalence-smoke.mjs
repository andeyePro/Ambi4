/**
 * The genre-equivalence instrument (tests/fixtures/genre-equivalence.mjs)
 * tells the same music from different music.
 * Run with:  node tests/genre-equivalence-smoke.mjs
 *
 * It is the check behind the owner's rule that a genre rebuilt by hand in the
 * app plays probabilistically the same as the shipped one, so it has to be
 * shown to say "same" when it is and "different" when it is not:
 *
 *  - Synthwave against itself: identical, compiled and rendered.
 *  - Synthwave against a copy written differently but meaning the same (a
 *    string row as { value, weight: 1 }, the slug renamed, a patch for a
 *    voice no track plays): identical.
 *  - Synthwave against Techno Tools: different on every layer.
 *  - Synthwave against Synthwave with ONE loop's weight changed: caught, by
 *    the per-seed compile and by the loop draw's distribution.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compareGenres, compareCompiled } from './fixtures/genre-equivalence.mjs';

const load = (slug) => JSON.parse(readFileSync(new URL(`../src/data/genres/${slug}.json`, import.meta.url), 'utf8'));
const synthwave = load('synthwave');
const techno = load('techno-tools');

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('synthwave vs itself: identical, compiled and rendered', async () => {
  const r = await compareGenres(synthwave, structuredClone(synthwave), { seeds: 400, renderSeeds: 4, bars: 12 });
  assert.equal(r.identical, true, JSON.stringify(r.compiled.diffs));
  assert.equal(r.equivalent, true, r.reasons.join('; '));
  assert.equal(r.render.identical, true, 'the same genre must render the same notes');
  assert.ok(Object.values(r.render.onsets).some((o) => o.a > 1), 'too few notes rendered to judge');
});

test('synthwave vs a copy written differently but meaning the same: identical', () => {
  const copy = structuredClone(synthwave);
  copy.slug = 'my-synthwave';
  copy.name = 'My Synthwave';
  copy.essence.chordLanguage.progressionGrammar = copy.essence.chordLanguage.progressionGrammar
    .map((row) => (typeof row === 'string' ? { value: row, weight: 1 } : row));
  copy.essence.instrumentation.patches.pad.glass = { filter: { cutoff: 300 } }; // a voice the pad never plays
  const r = compareCompiled(synthwave, copy, { seeds: 400 });
  assert.equal(r.compiled.identical, true, JSON.stringify(r.compiled.diffs));
});

test('synthwave vs techno-tools: different on every layer', async () => {
  const r = await compareGenres(synthwave, techno, { seeds: 400, renderSeeds: 4, bars: 12 });
  assert.equal(r.identical, false);
  assert.equal(r.equivalent, false);
  const paths = r.compiled.diffs.map((d) => d.path);
  for (const p of ['bpm', 'harmony.seed', 'tracks.bass.voice']) assert.ok(paths.includes(p), `${p} should differ`);
  assert.ok(r.reasons.some((x) => x.startsWith('draw harmony.seed')), r.reasons.join('; '));
  assert.ok(r.reasons.some((x) => /onsets|velocity|chord roots/.test(x)), `the notes should differ: ${r.reasons.join('; ')}`);
});

test('synthwave vs synthwave with one loop weight changed (2 -> 1): detected', () => {
  const changed = structuredClone(synthwave);
  const rows = changed.essence.chordLanguage.progressionGrammar;
  const i = rows.findIndex((row) => typeof row === 'object' && row.value === 'i VI III VII');
  assert.ok(i >= 0, 'synthwave writes i VI III VII at weight 2');
  rows[i] = { value: 'i VI III VII', weight: 1 };
  const r = compareCompiled(synthwave, changed, { seeds: 400 });
  assert.equal(r.compiled.identical, false);
  assert.ok(r.compiled.diffs.some((d) => d.path === 'harmony.seed'), JSON.stringify(r.compiled.diffs));
  assert.equal(r.draws['harmony.seed'].pass, false, `loop draw tvd ${r.draws['harmony.seed'].tvd}`);
});

let failed = 0;
for (const [name, fn] of tests) {
  try {
    await fn();
    console.log(`ok   ${name}`);
  } catch (error) {
    failed += 1;
    console.log(`FAIL ${name}\n     ${String(error.message).split('\n').join('\n     ')}`);
  }
}
console.log(`\n${tests.length - failed}/${tests.length} passed`);
process.exit(failed ? 1 : 0);
