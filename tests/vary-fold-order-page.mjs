/**
 * A legacy `vary` block beside the new fields folds in ONE order, on the page
 * and in the engine — run with:
 *   npm run build && node tests/vary-fold-order-page.mjs
 *
 * docs/engine-v2-contract.md (v0.0.275, D8, "Precedence"): newest first, a
 * field the partial sends; then the partial's `vary` block; then the base. A
 * field sent without a `macroPatch` beside it unpatches its dial; a sent
 * `macroPatch` is the whole list. The engine's sanitiser (sanitiseDissolved)
 * has always done that. The page's loader (normaliseV6Tracks) folded `vary`
 * LAST, over fields it could no longer tell from its own DEFAULTS, so a link
 * carrying both played one thing on arrival in the engine's reading and
 * another in the page's, and the page's won (it pushes its tree).
 *
 * Each case boots the BUILT page on a whole-tree link carrying the mix and
 * compares what the page's engine then holds with the engine sanitiser's own
 * reading of the same tree (src/scripts/ambient-engine.js, imported here).
 *
 * Red on v0.0.312 (pan read 0.4's spread instead of the sent 0.1, and a sent
 * empty macroPatch was re-patched by the vary block's null).
 */
import { sanitiseParams } from '../src/scripts/ambient-engine.js';
import { boot, forgetDevice, encodePayload, adoptGlobals, realError } from './fixtures/page-harness.mjs';

const CASES = [
  {
    label: 'sent fields beside a vary block that names them',
    tracks: { pad: { vary: { pan: 0.4, volume: null, pitch: 0.2 }, pan: 0.1, dynamics: 0.3 } },
  },
  {
    label: 'a sent macroPatch beside a vary null',
    tracks: { melody: { vary: { timing: null, voice: 0.5 }, macroPatch: ['pan'] } },
  },
  {
    label: 'a sent spread beside vary amounts on two tracks',
    tracks: {
      bass: { vary: { timing: 0.2, pan: null }, timing: { min: -0.1, max: 0.3 } },
      arp: { vary: { pitch: 0.6, volume: 0.1 }, octaveWander: 0.05 },
    },
  },
];
const FIELDS = ['pan', 'timing', 'dynamics', 'octaveWander', 'voiceWander'];
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const failures = [];
let n = 0;
for (const { label, tracks } of CASES) {
  const tree = { bpm: 90, mode: 'aeolian', root: 'C', tracks };
  const engineReading = sanitiseParams(structuredClone(tree));
  forgetDevice();
  n += 1;
  const page = await boot(`https://ambi4.work/#p=${encodePayload(tree)}`, `vary-${n}`);
  if (page.failed) { failures.push(`${label}: the page did not boot (${page.failed})`); continue; }
  adoptGlobals(page.win);
  const live = page.win.__ambi4Engine.getParams();
  for (const [id, partial] of Object.entries(tracks)) {
    const mine = live.tracks[id];
    const theirs = engineReading.tracks[id];
    // Only what the partial speaks to: the base under it is each side's own
    // defaults (the page's DEFAULTS patch all five dials; the engine's spare
    // the pad's voice wander), which this law does not decide.
    const touched = new Set(Object.keys(partial).filter((k) => FIELDS.includes(k)));
    for (const aspect of Object.keys(partial.vary || {})) {
      touched.add({ voice: 'voiceWander', volume: 'dynamics', pitch: 'octaveWander', timing: 'timing', pan: 'pan' }[aspect]);
    }
    for (const field of touched) {
      if (!same(mine[field], theirs[field])) {
        failures.push(`${label}: ${id}.${field} is ${JSON.stringify(mine[field])} on the page, ${JSON.stringify(theirs[field])} in the engine's reading`);
      }
      const pagePatched = (mine.macroPatch || []).includes(field);
      const enginePatched = (theirs.macroPatch || []).includes(field);
      if (pagePatched !== enginePatched) {
        failures.push(`${label}: ${id}.${field} is ${pagePatched ? '' : 'not '}patched to the macro on the page, ${enginePatched ? '' : 'not '}in the engine's reading`);
      }
    }
    if (Array.isArray(partial.macroPatch) && !same(mine.macroPatch, theirs.macroPatch)) {
      failures.push(`${label}: ${id}.macroPatch is ${JSON.stringify(mine.macroPatch)} on the page, ${JSON.stringify(theirs.macroPatch)} in the engine's reading (a sent list is the whole list)`);
    }
  }
  page.win.close();
}

if (failures.length) {
  realError(`vary-fold-order-page FAILED (${failures.length}):\n  - ${failures.join('\n  - ')}`);
  process.exit(1);
}
console.log(`vary-fold-order-page: ok — ${CASES.length} mixed vary + field links read the same on the page and in the engine`);
process.exit(0);
