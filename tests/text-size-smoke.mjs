/**
 * Every piece of text follows the browser's own text-size setting.
 *
 *   node tests/text-size-smoke.mjs
 *
 * A font size in px ignores that setting (Chrome's Font size, Firefox's text
 * zoom default, Safari's minimum), so the page's text is in rem, and the
 * width rules that decide how many columns it gets are in em, which reads the
 * same setting. Text painted on a canvas is out of reach of both and is not
 * claimed here. What the sizes do to the LAYOUT is tests/text-size-drive.mjs.
 */
import { readFileSync, readdirSync } from 'node:fs';

const failures = [];
const lines = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8').split('\n');
const list = (dir) => readdirSync(new URL(`../${dir}`, import.meta.url)).map((f) => `${dir}/${f}`);

const sheets = [...list('src/pages'), ...list('src/layouts'), ...list('src/styles')].filter((p) => /\.(astro|css)$/.test(p));
let rems = 0;
for (const path of sheets) {
  lines(path).forEach((line, i) => {
    if (/font-size:[^;]*\d+(\.\d+)?px/.test(line) || /\bfont:[^;]*\d+(\.\d+)?px/.test(line)) failures.push(`${path}:${i + 1} sets text in px: ${line.trim()}`);
    if (/@media[^{]*width:\s*[\d.]+px/.test(line)) failures.push(`${path}:${i + 1} decides columns in px: ${line.trim()}`);
    if (/font-size:[^;]*rem/.test(line)) rems += 1;
  });
}
for (const path of list('src/scripts').filter((p) => p.endsWith('.js'))) {
  lines(path).forEach((line, i) => {
    if (/style\.(fontSize|font)\s*=.*\d+px/.test(line)) failures.push(`${path}:${i + 1} sets text in px: ${line.trim()}`);
  });
}
if (rems < 100) failures.push(`only ${rems} rem sizes found: this looked at the wrong files`);

for (const f of failures) console.error(`FAIL ${f}`);
console.log(failures.length ? `text-size-smoke: ${failures.length} failed` : `text-size-smoke ok: ${rems} text sizes in rem, none in px`);
process.exit(failures.length ? 1 : 0);
