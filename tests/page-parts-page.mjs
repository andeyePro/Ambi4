/**
 * tests/page-parts-page.mjs
 * Run with: npm run build && node tests/page-parts-page.mjs
 *
 * What a first-time listener does not need before Play is fetched after the
 * page is usable (src/scripts/page/). This holds the bargain:
 *   - the page's own script stays small, and no part is preloaded with it;
 *   - every name a part takes from the page is one the page lends, and a part
 *     uses no name it does not have;
 *   - a closed Rules panel builds nothing;
 *   - opened before its part is here, each door says it is loading and then
 *     opens; a failed fetch says so, and Try again works.
 */
import { createRequire, registerHooks } from 'node:module';
import { readFileSync, readdirSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { PART_FILES, pageSource, partSource } from './lib/page-source.mjs';

const failures = [];
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures.push(what); };
const dist = new URL('../dist/', import.meta.url);
const chunks = readdirSync(new URL('_astro/', dist)).filter((f) => f.endsWith('.js'));
const html = readFileSync(new URL('index.html', dist), 'utf8');

// ---- what the first visit downloads -----------------------------------------
{
  const entry = chunks.find((f) => f.startsWith('index.astro_astro_type_script'));
  const kb = (f) => gzipSync(readFileSync(new URL(`_astro/${f}`, dist))).length / 1000;
  const size = kb(entry);
  check(size < 120, `the page's own script is under 120 kB compressed (${size.toFixed(0)} kB)`);
  const first = [...html.matchAll(/(?:href|src)="\/_astro\/([^"]+\.js)"/g)].map((m) => m[1]);
  const total = [...new Set(first)].reduce((n, f) => n + kb(f), 0);
  // Written chords (the engine's table and the editor's) took 4 kB of this, and
  // Jam reading and following any chord another 4, and the acoustic kit's and
  // the bass's playing dials with the arp's spreads 1.
  check(total < 258, `the scripts of a first visit are under 258 kB compressed (${total.toFixed(0)} kB)`);
  for (const file of PART_FILES) {
    const name = file.replace(/\.js$/, '.');
    check(chunks.some((f) => f.startsWith(name)), `${file} is a chunk of its own`);
    check(!html.includes(`/_astro/${name}`), `${file} is not fetched before the page is usable`);
    // A browser can remember a file it failed to fetch, and Try again only
    // renews the part's own address.
    const built = chunks.find((f) => f.startsWith(name));
    const own = built ? [...readFileSync(new URL(`_astro/${built}`, dist), 'utf8').matchAll(/(?:\bfrom|\bimport)\s*["'`]\.\/([\w.-]+\.js)["'`]/g)].map((m) => m[1]) : [];
    const late = own.filter((f) => !first.includes(f));
    check(!late.length, `${file} imports only what the first visit has${late.length ? `, but not ${late.join(', ')}` : ''}`);
  }
}

// ---- the names lent ---------------------------------------------------------
{
  const { parse } = createRequire(import.meta.url)('@babel/parser');
  const page = pageSource();
  const start = page.indexOf('pageTable ??= {');
  const table = page.slice(start, page.indexOf('\n        };', start) + 10).replace('pageTable ??=', 'x =');
  const lent = new Set(parse(table).program.body[0].expression.right.properties.map((p) => p.key.name));
  check(lent.size > 100, `the page lends its parts ${lent.size} names`);
  const GLOBALS = new Set(['undefined', 'NaN', 'Infinity', 'arguments', 'window', 'document', 'navigator', 'console', 'URL', 'Blob',
    'File', 'Event', 'CustomEvent', 'Element', 'HTMLElement', 'Node', 'AudioContext', 'OfflineAudioContext', 'MediaRecorder', 'CSS',
    'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'requestAnimationFrame', 'cancelAnimationFrame', 'queueMicrotask',
    'structuredClone', 'performance', 'getComputedStyle', 'matchMedia', 'MutationObserver', 'location', 'history', 'alert', 'confirm',
    ...Object.getOwnPropertyNames(globalThis)]);
  for (const file of PART_FILES) {
    const ast = parse(partSource(file), { sourceType: 'module' });
    // Not a scope analysis: a name declared ANYWHERE in the file counts as
    // declared. That is enough to catch a name left behind on the page.
    const declared = new Set();
    const used = new Map();
    const fromPage = new Set();
    const bind = (n) => {
      if (!n) return;
      if (n.type === 'Identifier') declared.add(n.name);
      else if (n.type === 'ObjectPattern') n.properties.forEach((p) => bind(p.type === 'RestElement' ? p.argument : p.value));
      else if (n.type === 'ArrayPattern') n.elements.forEach(bind);
      else if (n.type === 'AssignmentPattern') bind(n.left);
      else if (n.type === 'RestElement') bind(n.argument);
    };
    const walk = (n, parent, key) => {
      if (!n || typeof n.type !== 'string') return;
      if (n.type === 'VariableDeclarator') {
        bind(n.id);
        if (n.init?.type === 'Identifier' && n.init.name === 'page') n.id.properties.forEach((p) => fromPage.add(p.key.name));
      }
      if (/Function|ObjectMethod|ClassMethod/.test(n.type)) { bind(n.id); (n.params || []).forEach(bind); }
      if (n.type === 'CatchClause') bind(n.param);
      if (/^Import.*Specifier$/.test(n.type)) { const { local: name } = n; bind(name); }
      if (n.type === 'MemberExpression' && n.object.type === 'Identifier' && n.object.name === 'page' && !n.computed) fromPage.add(n.property.name);
      if (n.type === 'Identifier') {
        const name = (parent.type.endsWith('MemberExpression') && key === 'property' && !parent.computed)
          || (/^Object(Property|Method)$/.test(parent.type) && key === 'key' && !parent.computed)
          || /Label|Break|Continue|Specifier/.test(parent.type);
        if (!name) used.set(n.name, n.loc.start.line);
      }
      for (const k of Object.keys(n)) {
        if (/loc|Comments$/.test(k)) continue;
        const v = n[k];
        if (Array.isArray(v)) v.forEach((c) => walk(c, n, k));
        else if (v && typeof v === 'object') walk(v, n, k);
      }
    };
    walk(ast.program, { type: '' }, '');
    const missing = [...used].filter(([name]) => !declared.has(name) && !GLOBALS.has(name)).map(([name, line]) => `${name} (line ${line})`);
    check(!missing.length, `${file}: every name it uses is its own or the page's${missing.length ? `, but not ${missing.join(', ')}` : ''}`);
    const unlent = [...fromPage].filter((name) => !lent.has(name));
    check(!unlent.length, `${file}: the page lends all ${fromPage.size} names it takes${unlent.length ? `, but not ${unlent.join(', ')}` : ''}`);
  }
}

// ---- the doors, before their parts are here ---------------------------------
// The fetches of the parts are failed, then allowed, by name.
const mode = {}; // part file name without .js → 'fail'
const asked = [];
registerHooks({
  resolve(specifier, context, next) {
    const at = next(specifier, context);
    const name = PART_FILES.map((f) => f.replace(/\.js$/, '')).find((n) => new RegExp(`/_astro/${n}\\.`).test(at.url));
    if (!name || !/index\.astro|\?again/.test(`${context.parentURL}${at.url}`)) return at;
    asked.push(at.url);
    if (mode[name] === 'fail') throw new Error(`Failed to fetch dynamically imported module: ${at.url.replace(/\?.*/, '')}`);
    return at;
  },
});
const { boot, waitUntil } = await import('./lib/page-harness.mjs');

for (const f of PART_FILES) mode[f.replace(/\.js$/, '')] = 'fail';
const { win, failed } = await boot('https://ambi4.work/', { label: 'parts', cookie: 'ambi4-consent=granted' });
const doc = win.document;
const $ = (id) => doc.getElementById(id);
check(!failed, `with every part unreachable the page still boots${failed ? `: ${failed}` : ''}`);
check(!doc.querySelector('.part-note'), 'a fetch that failed in the background is not announced');
check($('genre-rules').querySelectorAll('*').length < 60, `a closed Rules panel is not built (${$('genre-rules').querySelectorAll('*').length} elements)`);
check(win.__ambi4Engine.getParams().bpm > 0, 'the engine is up without them');

const doors = [
  // First: the editor needs the lessons' words from it.
  { what: 'the tour', part: 'tour-text', host: () => $('tutorial-panel'), open: () => $('tutorial-toggle').click(), built: () => /Press Play/.test($('tutorial-step-text').textContent) },
  { what: 'Edit', part: 'track-editor', host: () => $('voice-editor-pad'), open: () => $('voice-edit-toggle-pad').click(), built: () => $('voice-editor-pad').querySelector('.knob-cell[data-field]') },
  { what: 'Rules', part: 'genre-rules', host: () => $('genre-rules'), open: () => $('genre-rules-toggle').click(), built: () => $('genre-rules').querySelector('.rules-dial') },
  { what: 'Recipe', part: 'recipe-view', host: () => $('recipe-sheet'), open: () => $('recipe-toggle').click(), built: () => $('recipe-sheet').querySelector('.recipe-line') },
  { what: 'New voice', part: 'new-voice', host: () => $('track-voice-pad').parentElement, open: () => { const pick = $('track-voice-pad'); pick.value = [...pick.options].find((o) => /^New/.test(o.textContent)).value; pick.dispatchEvent(new win.Event('change', { bubbles: true })); }, built: () => $('voice-new-chooser')?.querySelector('.new-voice-door') },
  { what: 'the preset terms', part: 'submit-preset', host: () => $('submit-terms-info').querySelector('.info-box'), open: () => { $('tab-advanced').click(); $(win.__ambi4FoldMore('#submit-terms-open').slice(1)).click(); $('submit-terms-open').click(); }, built: () => /yours to share/.test($('submit-terms-info').textContent) },
  { what: 'a Create door', part: 'create-doors', host: () => $('create-doors').parentElement, open: () => $('guided-start').click(), built: () => $('guided-choices').childElementCount > 1 },
];
for (const door of doors) {
  door.open();
  check(/Loading/.test(door.host().textContent), `${door.what}: says it is loading`);
  await waitUntil(() => door.host().querySelector('.part-note button'), 4000);
  const note = door.host().querySelector('.part-note');
  check(/Could not load/.test(note?.textContent ?? ''), `${door.what}: a failed fetch says so`);
  check(!door.built(), `${door.what}: nothing half-built stands behind the message`);
  delete mode[door.part];
  const before = asked.length;
  const again = note?.querySelector('button');
  again?.focus();
  again?.click();
  await waitUntil(() => door.built(), 8000);
  check(Boolean(door.built()), `${door.what}: Try again opens it`);
  check(!door.host().querySelector('.part-note'), `${door.what}: the message goes`);
  await waitUntil(() => doc.activeElement !== doc.body, 1000);
  check(doc.activeElement !== doc.body && !doc.activeElement.closest('[hidden]'), `${door.what}: the keyboard keeps its place`);
  check(asked.slice(before).some((url) => url.includes(`/${door.part}.`) && url.includes('?again=')), `${door.what}: the next try asks under a fresh address`);
}

// The editor brings the lists of what moves each spread: each track's, and the piece's.
check(doc.querySelectorAll('#voice-editor-pad [data-patch-list="pad"] select').length > 0, 'the pad’s editor lists what moves its spreads');
check(doc.querySelectorAll('#adv-patching > [data-patch-list="@global"]').length === 1, 'Advanced lists what moves the piece’s own spreads, once');

console.log(failures.length ? `\npage-parts-page: ${failures.length} FAILED` : '\npage-parts-page ok');
process.exit(failures.length ? 1 : 0);
