/**
 * Forgetting the genre that is playing — run with:
 *   npm run build && node tests/forget-genre-rules-page.mjs
 *
 * A genre of your own with Rules edited on top of it: `settings.genreRules`
 * is a SPARSE override, read against the genre the setup is tagged with.
 * Forget this genre re-tags the setup with the genre it was made from, and
 * until this check the overrides stayed behind: overrides written against
 * one genre were then read against another, so Rules said "edited" about a
 * genre nobody had edited, its boxes showed the forgotten genre's edits laid
 * over the stock file, and Next drew from that mixture. Forgetting a genre
 * forgets the rules written on it.
 *
 * Red on v0.0.312 (the Rules button still read "Rules · edited", and the
 * stored settings still held the overrides).
 */
import { readFileSync } from 'node:fs';
import { boot, seedWith, forgetDevice, prefs, waitUntil, adoptGlobals, realError } from './fixtures/page-harness.mjs';

const stock = JSON.parse(readFileSync(new URL('../src/data/genres/synthwave.json', import.meta.url), 'utf8'));
const MINE = { ...structuredClone(stock), slug: 'u-forgettest', name: 'Night drive', madeFrom: 'synthwave', oneLiner: 'Your own, made from Synthwave.' };
const RULES = { bpm: [200, 200] };

const failures = [];
forgetDevice();
const page = await boot('https://ambi4.work/', 'forget', seedWith({
  genres: [MINE],
  generator: { genre: MINE.slug, genreRules: RULES, origin: { kind: 'genre', id: MINE.slug, seed: 5 }, bpm: 200 },
}));
if (page.failed) {
  realError(`forget-genre-rules-page FAILED — the page did not boot: ${page.failed}`);
  process.exit(1);
}
const { win } = page;
adoptGlobals(win);
const doc = win.document;
const engine = win.__ambi4Engine;
const toggle = doc.getElementById('genre-rules-toggle');
const forget = doc.getElementById('genre-rules-forget');

// The precondition: the setup is the user's genre, with Rules edited on it.
if (engine.getParams().genre !== MINE.slug) failures.push(`precondition: the engine's genre is ${JSON.stringify(engine.getParams().genre)}, not the stored genre of your own`);
if (!toggle || toggle.textContent !== 'Rules · edited') failures.push(`precondition: the Rules button reads ${JSON.stringify(toggle && toggle.textContent)}, not "Rules · edited"`);
if (!forget || forget.hidden) failures.push('precondition: Forget this genre is not offered on a genre of your own');

if (!failures.length) {
  const bpmBefore = engine.getParams().bpm;
  forget.click();
  await waitUntil(() => engine.getParams().genre === 'synthwave');
  if (engine.getParams().genre !== 'synthwave') failures.push(`Forget tagged the setup ${JSON.stringify(engine.getParams().genre)}, not the genre it was made from`);
  if (engine.getParams().bpm !== bpmBefore) failures.push(`Forget changed what is playing (bpm ${bpmBefore} -> ${engine.getParams().bpm})`);
  // The fault: the overrides written on the forgotten genre, now read against Synthwave.
  if (toggle.textContent !== 'Rules') failures.push(`after Forget the Rules button reads ${JSON.stringify(toggle.textContent)}: the forgotten genre's rule edits are being read against Synthwave`);
  // The setup is written to storage 250 ms after a change (persistSettings).
  await waitUntil(() => prefs.get('generator')?.genreRules === undefined);
  const stored = prefs.get('generator');
  if (stored && stored.genreRules !== undefined) failures.push(`after Forget the stored setup still holds genreRules ${JSON.stringify(stored.genreRules)}`);
  const stillMine = (prefs.get('genres') || []).some((g) => g && g.slug === MINE.slug);
  if (stillMine) failures.push('Forget left the genre in storage');
}
win.close();

if (failures.length) {
  realError(`forget-genre-rules-page FAILED (${failures.length}):\n  - ${failures.join('\n  - ')}`);
  process.exit(1);
}
console.log('forget-genre-rules-page: ok — forgetting the playing genre forgets the rules written on it');
process.exit(0);
