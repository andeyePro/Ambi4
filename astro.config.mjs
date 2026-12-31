import { defineConfig } from 'astro/config';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

// The templates carry long HTML comments that are notes to whoever edits them
// (which version moved a button, and why). Astro copies an HTML comment into
// the page as written, so every one of them was readable in view-source. This
// drops them from the built pages; the source keeps them. <script> and <style>
// bodies are passed through untouched, since "<!--" means nothing there.
// tests/site-head-smoke.mjs holds it.
export const stripHtmlComments = (html) =>
  html
    .split(/(<script\b[\s\S]*?<\/script>|<style\b[\s\S]*?<\/style>)/gi)
    .map((part, i) => (i % 2 ? part : part.replace(/<!--[\s\S]*?-->/g, '')))
    .join('');

const stripComments = {
  name: 'ambi4-strip-html-comments',
  hooks: {
    'astro:build:done': async ({ dir }) => {
      const root = fileURLToPath(dir);
      const walk = async (d) => {
        for (const entry of await readdir(d, { withFileTypes: true })) {
          const full = join(d, entry.name);
          if (entry.isDirectory()) await walk(full);
          else if (entry.name.endsWith('.html')) {
            const html = await readFile(full, 'utf8');
            const out = stripHtmlComments(html);
            if (out !== html) await writeFile(full, out);
          }
        }
      };
      await walk(root);
    },
  },
};

// The modules the boot cannot show the generator without: the page script
// imports them together as its first act (init(), "fetched NOW, together").
// But a browser only learned of them once the 150 kB page script had arrived
// and run, and of the page script's own small static imports once it had
// arrived: two round trips spent waiting on a slow phone. Naming them all in
// the head lets everything download at once. tests/site-head-smoke.mjs holds
// this list to init()'s.
export const BOOT_MODULES = [
  'ambient-engine', 'prefs', 'genre-compiler', 'engine-voices', 'knob', 'visualiser',
  'rule-control', 'scope', 'power',
];

const preloadBootModules = {
  name: 'ambi4-preload-boot-modules',
  hooks: {
    'astro:build:done': async ({ dir }) => {
      const root = fileURLToPath(dir);
      const file = join(root, 'index.html');
      const html = await readFile(file, 'utf8');
      const entry = /<script type="module" src="\/_astro\/([^"]+)"/.exec(html)?.[1];
      if (!entry) throw new Error('index.html has no page script to preload for');
      const chunks = await readdir(join(root, '_astro'));
      const boot = BOOT_MODULES.map((name) => {
        const chunk = chunks.find((f) => f.startsWith(`${name}.`) && f.endsWith('.js'));
        if (!chunk) throw new Error(`no built chunk for the boot module ${name}`);
        return chunk;
      });
      // Every static import below the entry and the boot modules, once each.
      const wanted = new Set();
      const queue = [entry, ...boot];
      while (queue.length) {
        const chunk = queue.shift();
        if (wanted.has(chunk)) continue;
        wanted.add(chunk);
        const code = await readFile(join(root, '_astro', chunk), 'utf8');
        for (const [, dep] of code.matchAll(/(?:\bfrom|\bimport)\s*["'`]\.\/([\w.-]+\.js)["'`]/g)) queue.push(dep);
      }
      const links = [...wanted].map((chunk) => `<link rel="modulepreload" href="/_astro/${chunk}">`).join('');
      await writeFile(file, html.replace('</head>', () => `${links}</head>`));
    },
  },
};

export default defineConfig({
  site: 'https://ambi4.work',
  integrations: [stripComments, preloadBootModules],
  // v0.0.275: spread-dials.js (the dissolved Randomise row's table and
  // decode shim) is imported statically by the page AND by the engine, which
  // the page loads dynamically. Left to itself Rollup puts a shared module
  // inside the page's entry chunk, so the engine chunk imports the ENTRY
  // back: harmless in a browser (one URL, one instance), but a harness that
  // imports the bundle under a cache-busting query (tests/voice-rule-page.mjs)
  // then ran the whole page twice — two Edit handlers, the second closing the
  // editor the first opened. Its own chunk keeps the engine off the entry.
  vite: {
    build: {
      rollupOptions: {
        output: {
          manualChunks(id) {
            const path = id.replace(/\\/g, '/');
            if (path.endsWith('/src/scripts/spread-dials.js')) return 'spread-dials';
            // The modelled instruments' dials: the engine and the voices both read them.
            if (path.endsWith('/src/scripts/instrument-dials.js')) return 'spread-dials';
            // Jam (v0.0.314) made the engine import chord-follow.js, which the
            // page also imports statically: the same trap, the same cure.
            if (path.endsWith('/src/scripts/chord-follow.js')) return 'chord-follow';
            // v0.0.319: the genre compiler (loaded dynamically) now imports
            // energy-map.js for complexityFromEnergy, which the page imports
            // statically too: the same trap again.
            if (path.endsWith('/src/scripts/energy-map.js')) return 'energy-map';
            // 27.0 beta 1: Vite's own helper for dynamic imports. The page and
            // the engine both use it; it sat in a chunk of its own only while
            // the playlists page had a script too. Without this it moves into
            // the page entry, and loading the engine imports the page back.
            if (path.includes('vite/preload-helper')) return 'preload-helper';
            return undefined;
          },
        },
      },
    },
  },
  // trailingSlash defaults to 'ignore', so each entry covers both '/x' and '/x/'.
  redirects: {
    '/generator': '/',
    '/playlists': '/',
    '/ambient/eno': '/',
    '/classical/mozart': '/',
    '/instrumental/xander': '/',
  },
});
