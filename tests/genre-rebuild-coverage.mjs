/**
 * Every input to a genre's music can be entered by a person in the app.
 * Run with:  node tests/genre-rebuild-coverage.mjs
 *
 * The owner's rule (2026-12-15): open Synthwave, see how it was made, open a
 * blank Ambi4 in another browser, enter everything by hand, get
 * probabilistically identical music. An audit found the compiler drawing from
 * things no person could see or type — progression rows with no weight, and a
 * second list (fallbackLists.progressions) that silently doubled some loops.
 *
 *  1. WEIGHTED PROGRESSIONS. A progressionGrammar row is a string (weight 1)
 *     or { value, weight }, like a mode; the fallback list is read only by a
 *     genre with no grammar row. The three genres that carried one now write
 *     its weight on the row, and the pool they compile from is the pool they
 *     always had.
 *  2. COVERAGE. Every path genre-compiler.js READS from a genre — recorded by
 *     a Proxy over every shipped genre and a union genre that switches every
 *     branch on, and backed by a scan of the compiler's own source — is in
 *     src/scripts/genre-fields.js: PANEL_FIELDS (a control holds it) or
 *     KNOWN_GAPS (named, with the reason). A new hidden field fails here.
 *  3. THE PUBLIC GENRES carry no KNOWN_GAPS path that changes the sound.
 */

import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const compiler = await import('../src/scripts/genre-compiler.js');
const { compileGenre, expandProgression, genreChordFaults, progressionRow } = compiler;
const { PANEL_FIELDS, KNOWN_GAPS, classifyGenrePath } = await import('../src/scripts/genre-fields.js');
const { SCALES } = await import('../src/scripts/ambient-engine.js');

const GENRE_DIR = new URL('../src/data/genres/', import.meta.url);
const GENRES = readdirSync(GENRE_DIR).filter((f) => f.endsWith('.json')).sort()
  .map((f) => JSON.parse(readFileSync(new URL(f, GENRE_DIR), 'utf8')));
const bySlug = (slug) => structuredClone(GENRES.find((g) => g.slug === slug));
const PUBLIC = ['synthwave', 'techno-tools'];

function mulberry(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SEEDS = 400;
const compileAll = (genre, opts = {}) => {
  const out = [];
  for (let s = 1; s <= SEEDS; s++) out.push(JSON.stringify(compileGenre(genre, { rng: mulberry(s), ...opts })));
  return out;
};

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

// 1 -- weighted progressions ---------------------------------------------------

/** The seed pool as the compiler draws it: the first-pick seed of a fine rng sweep. */
function drawnSeeds(genre, n = 2000) {
  const counts = new Map();
  for (let i = 0; i < n; i++) {
    let used = false;
    const rng = () => {
      if (used) return 0.5;
      used = true;
      return (i + 0.5) / n; // a uniform sweep of the one roll that picks the seed
    };
    const seed = expandProgression(genre, rng).seed;
    counts.set(seed, (counts.get(seed) ?? 0) + 1);
  }
  return Object.fromEntries([...counts].map(([k, v]) => [k, Math.round((v / n) * 1000) / 1000]));
}

/** Two seed-share maps alike to the sweep's resolution. */
function assertShares(actual, expected) {
  assert.deepEqual(Object.keys(actual).sort(), Object.keys(expected).sort());
  for (const [k, v] of Object.entries(expected)) {
    assert.ok(Math.abs(actual[k] - v) <= 0.002, `${k}: drawn ${actual[k]}, expected ${v}`);
  }
}

const share = (weights) => {
  const total = Object.values(weights).reduce((a, b) => a + b, 0);
  return Object.fromEntries(Object.entries(weights).map(([k, v]) => [k, Math.round((v / total) * 1000) / 1000]));
};

// The pools these genres drew from BEFORE the fold — grammar rows at 1, each
// fallback-list seed +1 — written out as numbers so the fold cannot drift.
const HISTORIC_POOLS = {
  synthwave: { 'i VI III VII': 2, 'i VII VI VII': 2, 'i iv VI VII': 1, 'VI VII i i': 1, 'i VI VII v': 1 },
  'techno-tools': { i: 2, 'i i i VII': 1, 'i II': 1, 'i v': 1 },
  'deep-house': { 'i IV': 2, 'i IV i v': 1, 'i v IV v': 1, 'i VI': 1, 'i VII VI VII': 2, 'i v VI VII': 1 },
};

for (const [slug, weights] of Object.entries(HISTORIC_POOLS)) {
  test(`${slug}: the row weights draw the seed pool the fallback double-count used to (${Object.values(weights).join('/')})`, () => {
    assertShares(drawnSeeds(bySlug(slug)), share(weights));
  });
}

test('no shipped genre keeps a fallbackLists.progressions list (the weight lives on the row)', () => {
  const left = GENRES.filter((g) => g.fallbackLists && 'progressions' in g.fallbackLists).map((g) => g.slug);
  assert.deepEqual(left, []);
});

test('a string row and { value, weight: 1 } compile to the same bytes; a seed on two rows is its weight summed', () => {
  const base = bySlug('synthwave');
  const asObjects = structuredClone(base);
  asObjects.essence.chordLanguage.progressionGrammar = base.essence.chordLanguage.progressionGrammar
    .map((row) => (typeof row === 'string' ? { value: row, weight: 1 } : row));
  assert.deepEqual(compileAll(asObjects), compileAll(base));
  const repeated = structuredClone(base);
  repeated.essence.chordLanguage.progressionGrammar = base.essence.chordLanguage.progressionGrammar
    .flatMap((row) => (typeof row === 'string' ? [row] : Array.from({ length: row.weight }, () => row.value)));
  assert.deepEqual(compileAll(repeated), compileAll(base));
});

test('fallbackLists.progressions is ignored while the grammar has a row, and used when it has none', () => {
  const base = bySlug('synthwave');
  const withList = structuredClone(base);
  withList.fallbackLists.progressions = ['i VI III VII', 'i iv VI VII', 'VI VII i i'];
  assert.deepEqual(compileAll(withList), compileAll(base), 'a hidden list must not move the draw');
  const noGrammar = structuredClone(withList);
  noGrammar.essence.chordLanguage.progressionGrammar = [];
  assert.deepEqual(Object.keys(drawnSeeds(noGrammar)).sort(), ['VI VII i i', 'i VI III VII', 'i iv VI VII']);
});

test('a weight of 0 is never drawn, and a weight moves the draw', () => {
  const g = bySlug('synthwave');
  g.essence.chordLanguage.progressionGrammar = [{ value: 'i VI III VII', weight: 0 }, 'i iv VI VII', { value: 'VI VII i i', weight: 3 }];
  assertShares(drawnSeeds(g), { 'i iv VI VII': 0.25, 'VI VII i i': 0.75 });
  assert.deepEqual(progressionRow({ value: ' i  VI ', weight: '2' }), { value: 'i  VI', weight: 2 });
  assert.equal(progressionRow(42), null);
});

// 2 -- what the compiler reads ---------------------------------------------------

/** Wrap a genre so every property read is recorded as a dotted path, `[]` for an index. */
function recording(value, path, reads) {
  if (value === null || typeof value !== 'object') return value;
  return new Proxy(value, {
    get(target, key, receiver) {
      const got = Reflect.get(target, key, receiver);
      if (typeof key === 'symbol') return got;
      let next;
      if (Array.isArray(target)) {
        if (!/^\d+$/.test(key)) return got; // length, map, filter...
        next = `${path}[]`;
      } else {
        next = path ? `${path}.${key}` : key;
      }
      reads.add(next);
      return recording(got, next, reads);
    },
  });
}

/** Every shipped genre merged — objects deep-merged, lists concatenated — plus every branch switched on. */
function unionGenre() {
  const merge = (a, b) => {
    if (Array.isArray(a) && Array.isArray(b)) return [...a, ...b];
    if (a && b && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b)) {
      const out = { ...a };
      for (const [k, v] of Object.entries(b)) out[k] = k in out ? merge(out[k], v) : structuredClone(v);
      return out;
    }
    return a === undefined || a === null ? structuredClone(b) : a;
  };
  const u = GENRES.reduce((acc, g) => merge(acc, structuredClone(g)), {});
  const per = u.essence.instrumentation.perTrack;
  per.bass.grooveRule = { chance: 0.5, when: 'bar', order: 'weight', pool: [] };
  per.melody.motif = { shape: 'arch', steps: [0, 1], beats: [0, 1], lengths: [1, 1] };
  per.melody.densityScale = 0.8;
  per.pad.voiceRule = { chance: 0.5, when: 'bar', order: 'weight', pool: [{ id: 'glass', weight: 1 }] };
  per.pad.autoThreshold = 0.4;
  per.percussion.variantRule = { chance: 1, when: 'bar', order: 'weight', pool: [{ tab: 0, weight: 1 }] };
  per.percussion.fillRule = { chance: 0.2, when: 'bar', order: 'weight', pool: [{ tab: 0, weight: 1 }] };
  u.essence.process = { arpPhase: 2, arpAdditive: { every: 2, mode: 'grow' } };
  u.fallbackLists.progressions = ['i VI'];
  return u;
}

function compilerReads() {
  const reads = new Set();
  const subjects = [...GENRES.map((g) => structuredClone(g)), unionGenre()];
  const noGrammar = unionGenre();
  noGrammar.essence.chordLanguage.progressionGrammar = [];
  subjects.push(noGrammar);
  const grammarOnly = structuredClone(GENRES[0]); // a grammar-path genre: no kit
  delete grammarOnly.fallbackLists;
  subjects.push(GENRES.find((g) => !g.fallbackLists) ?? grammarOnly);
  for (const genre of subjects) {
    const positions = Object.fromEntries((genre.defiance ?? []).map((d) => [d.param, 0.7]));
    for (let s = 1; s <= 24; s++) {
      for (const kitComplexity of [undefined, 0.2, 0.6, 0.8, 0.95]) {
        compileGenre(recording(genre, '', reads), { rng: mulberry(s), kitComplexity, defiance: positions });
      }
      for (const mode of Object.keys(SCALES)) expandProgression(recording(genre, '', reads), mulberry(s), mode);
    }
    genreChordFaults(recording(genre, '', reads));
  }
  return reads;
}

/**
 * The backstop: the compiler's own source, every `alias.member.chain` whose
 * alias names a part of a genre. A branch no data above switches on still
 * shows up here.
 */
function sourceReads() {
  const source = readFileSync(new URL('../src/scripts/genre-compiler.js', import.meta.url), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  const ALIASES = {
    genre: '',
    essence: 'essence',
    language: 'essence.chordLanguage',
    groove: 'essence.grooveGrammar',
    instrumentation: 'essence.instrumentation',
    perTrack: 'essence.instrumentation.perTrack',
    spec: 'essence.instrumentation.perTrack.*',
    fallbacks: 'fallbackLists',
    process: 'essence.process',
  };
  const out = new Set();
  const re = new RegExp(`(?<![\\w.])(${Object.keys(ALIASES).join('|')})((?:\\.[A-Za-z_]\\w*)+)`, 'g');
  for (const [, alias, chain] of source.matchAll(re)) {
    const members = chain.slice(1).split('.').filter((m) => !['length', 'map', 'filter', 'trim', 'every', 'some', 'includes'].includes(m));
    if (!members.length) continue;
    out.add([ALIASES[alias], ...members].filter(Boolean).join('.'));
  }
  return out;
}

test('every path the compiler reads from a genre is panel-enterable or a named KNOWN_GAP', () => {
  const reads = compilerReads();
  assert.ok(reads.size > 40, `the recorder saw too little (${reads.size})`);
  const hidden = [...reads].filter((p) => !classifyGenrePath(p)).sort();
  assert.deepEqual(hidden, [], `the compiler reads genre paths no list declares:\n  ${hidden.join('\n  ')}`);
  // Every declared field is real: the compiler does read it.
  const unread = [...PANEL_FIELDS, ...KNOWN_GAPS.filter((g) => g.path !== 'cluster').map((g) => g.path)]
    .filter((pattern) => ![...reads].some((p) => classifyGenrePath(p)?.field === pattern || classifyGenrePath(p)?.gap?.path === pattern));
  assert.deepEqual(unread, [], `declared but never read by the compiler: ${unread.join(', ')}`);
});

test("the compiler's source names no genre member outside the lists (the backstop)", () => {
  const hidden = [...sourceReads()].filter((p) => !classifyGenrePath(p)).sort();
  assert.deepEqual(hidden, [], `the compiler source reads: ${hidden.join(', ')}`);
});

test('the recorder sees a field it was never told about (proof the gate can fail)', () => {
  const reads = new Set();
  const g = structuredClone(GENRES[0]);
  const spy = recording(g, '', reads);
  void spy.essence.secretField;
  assert.equal(classifyGenrePath([...reads].find((p) => p.endsWith('secretField'))), null);
});

// 3 -- the public genres -----------------------------------------------------------

/** Every leaf path a genre file writes, `[]` for an index. */
function dataPaths(value, path = '', out = new Set()) {
  if (Array.isArray(value)) {
    out.add(path);
    value.forEach((v) => dataPaths(v, `${path}[]`, out));
  } else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) dataPaths(v, path ? `${path}.${k}` : k, out);
  } else {
    out.add(path);
  }
  return out;
}

for (const slug of PUBLIC) {
  test(`${slug}: uses no KNOWN_GAPS path that changes the sound`, () => {
    const used = [...dataPaths(bySlug(slug))]
      .map((p) => [p, classifyGenrePath(p)])
      .filter(([, c]) => c?.kind === 'gap' && c.gap.sound)
      .map(([p, c]) => `${p} (${c.gap.reason})`);
    assert.deepEqual(used, [], `${slug} cannot be rebuilt by hand: ${used.join('; ')}`);
  });
}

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
