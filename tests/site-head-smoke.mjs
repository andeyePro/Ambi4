#!/usr/bin/env node
/**
 * The built site's head, footer and parked pages — what a link preview, a
 * browser tab and a search engine see. Run after `npm run build`:
 *
 *   node tests/site-head-smoke.mjs
 *
 * Asserts, on the BUILT HTML in dist/:
 *  - every page links the favicon and carries Open Graph + Twitter preview
 *    tags whose image is an absolute URL to a file that exists in dist/;
 *  - the footer puts a separator before the build stamp (it rendered as
 *    "AGPL-3.0 sourcev0.0.318" in a text extraction);
 *  - /playlists/ only redirects home, and no page links to it;
 *  - the shared stylesheet still styles the footer, panels and track colours;
 *  - the logo design-review page is not shipped;
 *  - the generator's head names every module its boot waits for, so a slow
 *    phone fetches them beside the page script instead of after it, and the
 *    hashed files are cached for good;
 *  - no page ships an HTML comment: the templates' comments are notes to
 *    whoever edits them, and Astro copies them into view-source unless the
 *    build strips them (astro.config.mjs).
 */
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from './lib/jsdom.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = join(ROOT, 'dist');

let failures = 0;
const check = (ok, msg) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`);
  if (!ok) failures++;
};

if (!existsSync(join(DIST, 'index.html'))) {
  console.log('FAIL dist/index.html missing — run `npm run build` first');
  process.exit(1);
}

const htmlFiles = [];
(function walk(dir) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full);
    else if (name.endsWith('.html')) htmlFiles.push(full);
  }
})(DIST);

const SITE = 'https://ambi4.work';
const pages = htmlFiles
  .map((file) => ({ file, rel: relative(DIST, file), doc: new JSDOM(readFileSync(file, 'utf8')).window.document }))
  // Astro's redirect stubs are meta-refresh pages with no layout.
  .filter(({ doc }) => !doc.querySelector('meta[http-equiv="refresh"]'));

check(pages.some((p) => p.rel === 'index.html'), 'the generator page is among the built pages');

for (const { rel, doc } of pages) {
  const meta = (sel) => doc.querySelector(sel)?.getAttribute('content') ?? '';
  const icon = doc.querySelector('link[rel="icon"]')?.getAttribute('href') ?? '';
  check(icon && existsSync(join(DIST, icon.split('?')[0])), `${rel}: favicon linked and present (${icon || 'none'})`);
  for (const tag of ['og:title', 'og:description', 'og:image', 'og:url']) {
    check(meta(`meta[property="${tag}"]`) !== '', `${rel}: ${tag} set`);
  }
  for (const tag of ['twitter:card', 'twitter:title', 'twitter:description', 'twitter:image']) {
    check(meta(`meta[name="${tag}"]`) !== '', `${rel}: ${tag} set`);
  }
  const img = meta('meta[property="og:image"]');
  check(img.startsWith(`${SITE}/`) && existsSync(join(DIST, img.slice(SITE.length))), `${rel}: og:image is absolute and exists (${img})`);

  const stamp = doc.querySelector('.site-footer .build-version');
  if (stamp) {
    const before = stamp.parentElement?.textContent.replace(/\s+/g, ' ') ?? '';
    check(/·\s*Ambi4 \d/.test(before), `${rel}: a separator precedes the footer build stamp`);
  }
}

const oldPlaylists = join(DIST, 'playlists/index.html');
check(existsSync(oldPlaylists) && /http-equiv="refresh" content="0;url=\/"/.test(readFileSync(oldPlaylists, 'utf8')), 'an old /playlists/ link goes to the generator, not a 404');
for (const { rel, doc } of pages) {
  const linked = [...doc.querySelectorAll('a[href]')].some((a) => /^\/playlists\/?$/.test(a.getAttribute('href')));
  check(!linked, `${rel}: does not link to /playlists/`);
}

check(!existsSync(join(DIST, 'logo', 'preview.html')), 'the logo design-review page is not shipped');

// The shared stylesheet still styles what the pages use. Removing the
// playlists page once took the footer, the faceplate panels, the panel labels
// and every track colour out of global.css with it: the site built, every
// suite was green, and popovers had no background and all lamps one colour.
{
  const home = pages.find((p) => p.rel === 'index.html').doc;
  const css = [...home.querySelectorAll('link[rel="stylesheet"]')]
    .map((l) => readFileSync(join(DIST, l.getAttribute('href')), 'utf8')).join('\n')
    + [...home.querySelectorAll('style')].map((s) => s.textContent).join('\n');
  // The rule as global.css writes it: the bare selector, not a page's
  // attribute-scoped variant or a media query's partial override.
  const declares = (selector, property) => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .some(([, sels, body]) => sels.split(',').some((x) => x.trim() === selector)
      && new RegExp(`(^|;)\\s*${property}\\s*:`).test(body));
  const used = new Set([...home.querySelectorAll('[class]')].flatMap((el) => [...el.classList]));
  for (const [selector, property] of [
    ['.site-footer', 'border-top'], ['.site-footer a', 'color'], ['.site-footer .footer-link-button', 'color'],
    ['.module-panel', 'padding'], ['.module-panel', 'border-radius'], ['.panel-label', 'text-transform'],
    ['.track-chip', 'background'],
    ...[...used].filter((c) => /^track-color-/.test(c)).map((c) => [`.${c}`, '--track-accent']),
    // User tracks are made at run time, so their classes are not in the HTML.
    ...[1, 2, 3, 4, 5, 6].map((n) => [`.track-color-user-${n}`, '--track-accent']),
  ]) check(declares(selector, property), `the stylesheet gives ${selector} its ${property}`);
  check([...used].filter((c) => /^track-color-/.test(c)).length >= 6, 'all six built-in tracks carry a colour class');
}

// A slow phone: the page script, its static imports, and the modules init()
// fetches first (with theirs) all start downloading from the head.
{
  const home = pages.find((p) => p.rel === 'index.html').doc;
  const preloaded = [...home.querySelectorAll('head link[rel="modulepreload"]')].map((l) => l.getAttribute('href').replace('/_astro/', ''));
  const source = readFileSync(join(ROOT, 'src/pages/index.astro'), 'utf8');
  const warm = /for \(const warm of \[([\s\S]*?)\]\)/.exec(source)?.[1] ?? '';
  const names = [...warm.matchAll(/scripts\/([\w-]+)\.js/g)].map((m) => m[1]);
  check(names.length >= 8, `init() fetches its modules together (${names.length})`);
  for (const name of names) check(preloaded.some((f) => f.startsWith(`${name}.`)), `the head preloads ${name}`);
  const entry = home.querySelector('script[type="module"][src]').getAttribute('src').replace('/_astro/', '');
  for (const chunk of new Set([entry, ...preloaded])) {
    const file = join(DIST, '_astro', chunk);
    check(existsSync(file), `preloaded ${chunk} exists`);
    if (!existsSync(file)) continue;
    const late = [...readFileSync(file, 'utf8').matchAll(/(?:\bfrom|\bimport)\s*["'`]\.\/([\w.-]+\.js)["'`]/g)].map((m) => m[1]).filter((dep) => !preloaded.includes(dep));
    check(late.length === 0, `${chunk}: nothing it imports is found only after it arrives (${late.join(', ') || 'none'})`);
  }
  check(preloaded.length < 25, `only what the boot needs is preloaded (${preloaded.length})`);
  const headers = existsSync(join(DIST, '_headers')) ? readFileSync(join(DIST, '_headers'), 'utf8') : '';
  check(/^\/_astro\/\*\n\s+Cache-Control: .*max-age=31536000.*immutable/m.test(headers), 'the hashed files are cached for good');
}

// Editors' notes stay in the source. <script> and <style> bodies are skipped:
// "<!--" is not a comment there.
for (const file of htmlFiles) {
  const html = readFileSync(file, 'utf8').replace(/<script\b[\s\S]*?<\/script>|<style\b[\s\S]*?<\/style>/gi, '');
  const n = (html.match(/<!--/g) ?? []).length;
  check(n === 0, `${relative(DIST, file)}: ships no HTML comment (${n} found)`);
}

console.log(failures ? `\n${failures} failure(s)` : '\nall good');
process.exit(failures ? 1 : 0);
