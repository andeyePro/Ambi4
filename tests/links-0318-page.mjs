/**
 * A link made on v0.0.318 opens with the sound it had there — run with:
 *   npm run build && node tests/links-0318-page.mjs
 *
 * v0.0.318 is what ambi4.work ran when 27.0 was made, so its links are in
 * other people's messages. A link is an origin and the sender's changes, and
 * this build has since moved values in the origins (the hidden genres' and the
 * factory presets' levels, Techno's texture rung, tracks that never entered).
 *
 * tests/fixtures/links-0318.json is [payload, digest]: links to all twelve
 * genres and all twelve factory presets, four of them with changes, opened on
 * the v0.0.318 build itself, and what its engine then held (soundOf). It is
 * FROZEN: regenerating it on a later build would prove nothing.
 *
 * Also: the same origin in a link that names its build plays TODAY's values,
 * so the shim reaches nothing but old links.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { boot, forgetDevice, realError } from './lib/page-harness.mjs';
import { soundOf } from './lib/sound-of.mjs';

const LINKS = JSON.parse(readFileSync(new URL('./fixtures/links-0318.json', import.meta.url), 'utf8'));
const failures = [];
async function open(value) {
  forgetDevice();
  const { win, failed } = await boot(`https://ambi4.work/#p=${value}`, { label: 'link', cookie: 'ambi4-consent=granted' });
  if (failed) { realError(`links-0318-page FAILED: did not boot: ${failed}`); process.exit(1); }
  const digest = createHash('sha256').update(soundOf(win)).digest('hex').slice(0, 16);
  win.close();
  return digest;
}
let moved = 0;
for (const [value, want] of LINKS) {
  const payload = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
  const { kind, id } = payload.o;
  if ((await open(value)) !== want) failures.push(`${kind} ${id}${Object.keys(payload.d).length ? ', with changes' : ''}: not what v0.0.318 played`);
  if (id === 'acid-jazz' || (id === 'deep-focus' && !Object.keys(payload.d).length)) {
    const today = await open(Buffer.from(JSON.stringify({ ...payload, c: 'today' }), 'utf8').toString('base64url'));
    if (today === want) failures.push(`${kind} ${id}: a link that names its build still gets v0.0.318's values`);
    moved += 1;
  }
}
if (LINKS.length !== 28 || moved !== 2) failures.push(`the fixture is not the one this suite was written on (${LINKS.length} links, ${moved} controls)`);
forgetDevice();
if (failures.length) {
  realError(`links-0318-page FAILED: ${failures.length} of ${LINKS.length}:`);
  for (const f of failures) process.stderr.write(`  - ${f}\n`);
  process.exit(1);
}
console.log(`links-0318-page ok: ${LINKS.length} links made on v0.0.318 play what they played there`);
process.exit(0);
