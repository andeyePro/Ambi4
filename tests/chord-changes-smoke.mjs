/**
 * Chords made from a song form — run with:
 *   node tests/chord-changes-smoke.mjs
 *
 * Three parts. The rules on their own (src/scripts/chord-changes.js), over
 * thousands of seeds and against the examples Steedman published. The data's
 * trip: overrides, the compiler, the sanitiser. And the engine, reading the
 * pitches the pad and bass publish: where each chord lands, when the form comes
 * round, when its chords are new, and that Jam and a key change keep its place.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { recordPiece } from './fixtures/genre-equivalence.mjs';
import {
  CHANGE_RULES, CHANGE_SLOTS_MAX, CHANGE_STARTS, changesBars, changesFault, cleanChanges, makeChanges,
} from '../src/scripts/chord-changes.js';
import { CHORD_QUALITIES, isWrittenSlot, parseWrittenChord, writtenName, writtenSlot, writtenSymbol } from '../src/scripts/written-chords.js';
import { createEngine, sanitiseParams, seededStream } from '../src/scripts/ambient-engine.js';
import { applyGenreOverrides, compileGenre } from '../src/scripts/genre-compiler.js';

const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const pc = (n) => ((Math.round(n) % 12) + 12) % 12;
const pcs = (list) => [...new Set(list.map(pc))].sort((a, b) => a - b);

const { blues, aaba } = CHANGE_STARTS;
const none = Object.fromEntries(CHANGE_RULES.map((id) => [id, 0]));
const formOf = (text, over = {}) => ({
  parts: { A: text.split(' ').map((entry) => ({ chord: entry.split(':')[0], bars: Number(entry.split(':')[1] ?? 1) })) },
  order: 'A', shortest: 1, fresh: 'pass', ...over, odds: { ...none, ...(over.odds || {}) },
});
const like = (start, over = {}) => ({ ...structuredClone(start), ...over, odds: { ...none, ...(over.odds || {}) } });
const barsOf = (set) => set.reduce((sum, slot) => sum + slot.bars, 0);
const symbols = (set) => set.map((slot) => `${writtenSymbol(slot)}:${slot.bars}`).join(' ');
/** Bar by bar: "I / IV / I / V7,I7", a held chord written again in each bar. */
const byBar = (set) => {
  const bars = [];
  let at = 0;
  for (const slot of set) {
    for (let t = at; t < at + slot.bars; t = Math.floor(t) + 1) (bars[Math.floor(t)] ??= []).push(writtenSymbol(slot));
    at += slot.bars;
  }
  return bars.map((bar) => bar.join(',')).join('/');
};

// -- the rules --------------------------------------------------------------------

test('always the form’s own bars, always chords, always an end: 6000 seeds at any odds', () => {
  const draw = seededStream(1);
  const forms = [blues, aaba, formOf('I:16'), formOf('i7:4 iv7:4 V7b9:4 i:4'), formOf('I:0.5 vi7:0.5 ii7:0.5 V7:0.5 I:1.5 V7:0.5'), formOf('V7:16'), formOf('I:3 IV:3 V7sus4:3 I:3')];
  let most = 0;
  for (let s = 0; s < 6000; s += 1) {
    const at = s % 3;
    const form = {
      ...structuredClone(forms[s % forms.length]),
      odds: Object.fromEntries(CHANGE_RULES.map((id) => [id, at === 0 ? 1 : at === 1 ? draw() : Math.round(draw())])),
      shortest: s % 2 ? 0.5 : 1,
    };
    assert.equal(changesFault(form), null);
    let draws = 0;
    const rng = seededStream(s);
    const set = makeChanges(form, () => { draws += 1; assert.ok(draws < 5000, 'the rules never end'); return rng(); });
    assert.equal(barsOf(set), changesBars(form), `seed ${s}: ${symbols(set)}`);
    assert.ok(set.length <= CHANGE_SLOTS_MAX, `${set.length} chords`);
    most = Math.max(most, set.length);
    const least = Math.min(form.shortest, ...Object.values(form.parts).flat().map((entry) => entry.bars));
    for (const slot of set) {
      assert.ok(isWrittenSlot(slot), JSON.stringify(slot));
      assert.equal(parseWrittenChord(writtenSymbol(slot)).root, slot.root, writtenSymbol(slot));
      assert.ok(slot.bars >= least, `seed ${s}: ${writtenSymbol(slot)} is ${slot.bars} bars`);
    }
    assert.deepEqual(sanitiseParams({ harmony: { seed: set.map(writtenSlot) } }).harmony.seed, set.map(writtenSlot), 'the engine takes it whole');
  }
  assert.ok(most > 30, `the busiest set held ${most} chords`);
});

test('every rule at 0 gives the form back unchanged, and draws nothing', () => {
  const never = () => { throw new Error('a draw'); };
  for (const shortest of [1, 0.5]) {
    assert.equal(symbols(makeChanges(like(blues, { shortest }), never)), 'I:2 I7:2 IV:2 I:2 V7:2 I:2');
    const a = 'I:1 vi7:1 ii7:1 V7:1 I:1 vi7:1 ii7:0.5 V7:0.5 I:1';
    assert.equal(symbols(makeChanges(like(aaba, { shortest }), never)), `${a} ${a} III7:2 VI7:2 II7:2 V7:2 ${a}`);
    assert.equal(symbols(makeChanges(formOf('I7:1 I7:1 IV:4', { shortest }), never)), 'I7:1 I7:1 IV:4', 'two written the same stay two');
  }
  for (const absent of [undefined, null, {}, { parts: {} }]) assert.equal(makeChanges(absent, never), null);
});

test('the same dice make the same chords; a part played again is the same again', () => {
  for (let s = 1; s <= 50; s += 1) {
    const set = makeChanges(aaba, seededStream(s));
    assert.deepEqual(makeChanges(aaba, seededStream(s)), set);
    const bars = byBar(set).split('/');
    assert.deepEqual(bars.slice(8, 16), bars.slice(0, 8), 'the second A');
    assert.deepEqual(bars.slice(24, 32), bars.slice(0, 8), 'the last A');
  }
  const seen = new Set(Array.from({ length: 50 }, (_, s) => byBar(makeChanges(aaba, seededStream(s)))));
  assert.ok(seen.size > 40, `${seen.size} different tunes in 50`);
});

/** Every set a rule on its own can make of `form`, bar by bar. */
const outcomes = (form, seeds = 400) => new Set(Array.from({ length: seeds }, (_, s) => byBar(makeChanges(form, seededStream(s)))));
const alone = (text, rule, over = {}) => [...outcomes(formOf(text, { ...over, odds: { [rule]: over.p ?? 0.5, ...(over.odds || {}) } }))].sort();

test('plagal: a chord splits into itself and its subdominant, and one with a seventh keeps its time', () => {
  assert.deepEqual(alone('I:2', 'plagal'), ['I/I', 'I/IV']);
  assert.deepEqual(alone('IV:2 V7:2', 'plagal'), ['IV/IV/V7/V7', 'IV/bVII/V7/V7']);
  assert.deepEqual(alone('i:1', 'plagal', { shortest: 0.5 }), ['i', 'i,IV']);
  assert.deepEqual(alone('I:1', 'plagal'), ['I'], 'nothing shorter than the shortest');
  assert.deepEqual(alone('I:4', 'plagal', { p: 1 }), ['I/I/IV/IV']);
});

test('prepare: the dominant seventh of what follows, back from the cadence, and never into the form', () => {
  assert.deepEqual(alone('I:2 V7:2', 'prepare'), ['I/I/II7/V7', 'I/I/V7/V7', 'I/VI7/II7/V7']);
  // His example (10): the tonic of bar 7 stays while bar 8 is a plain tonic.
  for (const set of outcomes(like(blues, { odds: { prepare: 0.5 } }), 2000)) {
    const bars = set.split('/');
    assert.equal(bars[0], 'I', set);
    if (bars[7] === 'I') assert.equal(bars[6], 'I', set);
    if (bars[8] !== 'II7') assert.equal(bars[7], 'I', set);
    assert.deepEqual([bars[3], bars[9], bars[10], bars[11]], ['I7', 'V7', 'I', 'I'], set);
  }
  // A cadence chord is not replaced, whatever follows it.
  assert.deepEqual(alone('I:1 II7:1 III7:1', 'prepare', { p: 1 }), ['I/II7/III7']);
  // No further back than his longest chain, five chords (his example (15)).
  assert.equal(alone('I:12 V7:1', 'prepare', { p: 1 })[0], 'I/I/I/I/I/I/I/#IV7/VII7/III7/VI7/II7/V7');
});

test('minor: the chord that prepares is a minor seventh as often as this says, and they alternate', () => {
  assert.deepEqual(alone('I:4 V7:1', 'prepare', { p: 1, odds: { minor: 1 } }), ['I/iii7/VI7/ii7/V7']);
  assert.deepEqual(alone('I:2 ii7:1 V7:1', 'prepare', { p: 1, odds: { minor: 1 } }), ['I/VI7/ii7/V7'], 'a minor seventh is prepared by a dominant one');
  assert.deepEqual(alone('I:2 V7:2', 'minor', { p: 1 }), ['I/I/V7/V7'], 'on its own it does nothing');
});

test('tritone: only a dominant seventh a fifth above what follows, which stays put', () => {
  assert.deepEqual(alone('V7:1 I:1', 'tritone'), ['V7/I', 'bII7/I']);
  assert.deepEqual(alone('VI7:1 ii7:1', 'tritone', { p: 1 }), ['biii7/ii7'], 'minor before a minor seventh');
  assert.deepEqual(alone('II7:1 I:1 ii7:1 V7:1', 'tritone', { p: 1 }), ['II7/I/ii7/V7']);
  assert.deepEqual(alone('III7:1 VI7:1 II7:1 V7:1 I:1', 'tritone', { p: 1 }), ['III7/bIII7/II7/bII7/I'], 'every other one of a chain');
});

test('passing: a diminished seventh on the way to a chord a tone up, and nowhere else', () => {
  assert.deepEqual(alone('I:2 ii7:1 V7:1', 'passing'), ['I/#idim7/ii7/V7', 'I/I/ii7/V7']);
  assert.deepEqual(alone('I:2 IV:2 V7:1', 'passing'), ['I/I/IV/#ivdim7/V7', 'I/I/IV/IV/V7']);
  assert.deepEqual(alone('I:1 ii7:1', 'passing', { shortest: 0.5, p: 1 }), ['I,#idim7/ii7']);
  assert.deepEqual([...outcomes(like(blues, { odds: { passing: 1 } }))], ['I/I/I7/I7/IV/IV/I/I/V7/V7/I/I'], 'the plain blues has no such step');
});

test('climb: the end of a long plain chord goes up through the ii and the iii', () => {
  assert.deepEqual(alone('I:4', 'climb'), ['I/I/I/I', 'I/I/ii7/iii7']);
  assert.deepEqual(alone('I:2 V7:1', 'climb', { shortest: 0.5, p: 1 }), ['I/ii7,iii7/V7']);
  assert.deepEqual(alone('I:2', 'climb', { p: 1 }), ['I/I'], 'too short for three');
  assert.deepEqual(alone('i:4', 'climb', { p: 1 }), ['i/i/i/i'], 'a major chord’s rule');
  // Coker's example (d): the first three bars of a blues.
  assert.deepEqual([...outcomes(like(blues, { odds: { climb: 1 } }))], ['I/ii7/iii7/I7/IV/IV/I/I/V7/V7/I/I']);
});

test('Steedman’s published twelve-bars can all be reached', () => {
  const reach = (form, want, odds) => {
    for (let s = 0; s < 400000; s += 1) if (byBar(makeChanges(like(form, { shortest: 0.5, odds }), seededStream(s))) === want) return s;
    return assert.fail(`${want} was not reached`);
  };
  const some = { plagal: 0.25, prepare: 0.8, tritone: 0.4 };
  // (17) and (18), from the form as the app gives it.
  reach(blues, 'I/IV/I/V7,I7/IV/IV/III7/bIII7/II7/V7/I/I', some);
  reach(blues, 'I/IV/I/V7,I7/IV/IV/III7/bIII7/II7/bII7/I/I', some);
  // (8), (12), (13): he writes bar 3 as the plain tonic and bar 4 as its
  // seventh even where nothing has divided them. As the app gives it the
  // seventh lasts both bars; written out as his, each is exact.
  const his = { ...blues, parts: { A: formOf('I:2 I:1 I7:1 IV:2 I:2 V7:2 I:2').parts.A } };
  for (const [head, form] of [['I/IV/I/I7', his], ['I/IV/I7/I7', blues]]) {
    reach(form, `${head}/IV/IV/I/I/II7/V7/I/I`, some);
    reach(form, `${head}/IV/IV/I/VI7/II7/V7/I/I`, some);
    reach(form, `${head}/IV/IV/III7/VI7/II7/V7/I/I`, some);
  }
  // (15), the deepest chain he gives.
  reach(his, 'I/IV/I/I7/#IV7/VII7/III7/VI7/II7/V7/I/I', { plagal: 0.4, prepare: 0.9 });
});

// -- what is refused, and why -------------------------------------------------------

test('a form that cannot be played is refused in words', () => {
  for (const [form, words] of [
    [null, /needs a part A/], [{ ...blues, order: '' }, /order/], [{ ...blues, order: 'AB' }, /part B, which has no chords/],
    [{ ...blues, order: 'AXA' }, /"X"/], [{ ...blues, order: 'AAAAAAAAA' }, /up to 8/], [formOf('I:1 H7:1'), /Part A: "H7" is not a chord/],
    [formOf('I:1 V7:0.5'), /1\u00bd bars/], [formOf('I:0.25'), /half a bar/], [formOf('I:17'), /16 bars/],
    [formOf('I:16 I:16 I:1'), null], [formOf('I:16 I:16 I:1', { shortest: 0.5 }), /33 bars.*32/],
    [{ ...formOf('I:16 I:16'), order: 'AAA' }, /96 bars/], [formOf(Array(17).fill('I:1').join(' ')), /up to 16 chords/],
  ]) {
    if (words) assert.match(changesFault(form) ?? 'nothing', words);
    else assert.equal(changesFault(form), null);
    assert.equal(cleanChanges(form) === null, Boolean(words));
  }
  const clean = cleanChanges({ ...blues, order: ' a ', odds: { plagal: 7, prepare: 'x', secret: 1 }, shortest: 0.3, fresh: 'never', extra: 1 });
  assert.deepEqual(clean, { parts: blues.parts, order: 'A', odds: { ...none, plagal: 1 }, shortest: 1, fresh: 'pass' });
});

// -- the compiler and the sanitiser ---------------------------------------------------

const genre = (language) => ({
  slug: 'x',
  essence: {
    bpm: [100, 100], modes: ['ionian'], timeSignatures: ['4/4'],
    chordLanguage: { harmonicRhythm: [2], extensionBias: 0.5, progressionGrammar: ['ii7 V7 Imaj7 I6'], ...language },
    instrumentation: { perTrack: { pad: { state: 'on' }, bass: { state: 'on' } } },
  },
});

test('the compiler makes the opening chords and hands the form on; from the scale it is not read', () => {
  const form = { ...blues };
  const compiled = compileGenre(genre({ chordsAs: 'written', changes: form }), { rng: seededStream(4) });
  assert.deepEqual(compiled.harmony.changes, cleanChanges(form));
  assert.equal(barsOf(compiled.harmony.seed), 12);
  assert.deepEqual(sanitiseParams({}, compiled).harmony, compiled.harmony, 'both survive an unrelated write');
  assert.ok(!('changes' in sanitiseParams({ harmony: { changes: null } }, compiled).harmony));
  assert.deepEqual(sanitiseParams({ harmony: { changes: { order: 'Z' } } }, compiled).harmony.changes, compiled.harmony.changes, 'junk keeps what was there');
  const plain = compileGenre(genre({ chordsAs: 'written' }), { rng: seededStream(4) });
  for (const [language, want] of [[{ changes: form }, { chordsAs: 'scale' }], [{ chordsAs: 'written', changes: { order: 'Q' } }, { chordsAs: 'written' }]]) {
    assert.deepEqual(compileGenre(genre(language), { rng: seededStream(4) }), compileGenre(genre(want), { rng: seededStream(4) }));
  }
  assert.ok(!('changes' in plain.harmony));
  assert.equal(compiled.repetition, 0.5, 'the loop length is read off the six chords written');
  // The Rules panel's override: a form laid on, and null for the loops again.
  const laid = applyGenreOverrides(genre({ chordsAs: 'written' }), { changes: form });
  assert.deepEqual(compileGenre(laid, { rng: seededStream(4) }), compiled);
  assert.ok(!('changes' in applyGenreOverrides(laid, { changes: null }).essence.chordLanguage));
  assert.deepEqual(applyGenreOverrides(laid, { changes: { order: 'Q' } }).essence.chordLanguage, laid.essence.chordLanguage);
});

test('a loop may say its lengths: kept, bounded, and only then longer than sixteen', () => {
  const slot = (token, bars) => writtenSlot({ ...parseWrittenChord(token), bars });
  const seedOf = (slots) => sanitiseParams({ harmony: { seed: slots } }).harmony.seed;
  assert.deepEqual(seedOf([slot('I7', 1.5), slot('V7', 0.5)]).map((s) => s.bars), [1.5, 0.5]);
  for (const bars of [0.3, 0, -1, 17, '1', NaN]) assert.ok(!('bars' in seedOf([{ ...slot('I7'), bars }])[0]), String(bars));
  const many = (n, bars) => Array.from({ length: n }, () => slot('I7', bars));
  assert.equal(seedOf(many(64, 0.5)).length, 64);
  assert.equal(seedOf(many(65, 0.5)), null);
  assert.equal(seedOf(many(17)), null, 'a loop without lengths is still sixteen at most');
  assert.equal(seedOf([...many(16, 1), slot('I7')]), null);
});

// -- the engine -------------------------------------------------------------------------

const quiet = { state: 'off' };
const steady = { state: 'on', randomness: 0, dissonance: 0, timing: 0, octaveWander: 0, voiceWander: 0 };
const piece = (changes, over = {}) => sanitiseParams({
  mode: 'ionian', root: 'C', structure: 'drone', bpm: 120, swing: 0, complexity: 0.3, repetition: 1, timeSignature: '4/4',
  ...over,
  harmony: { rhythm: 3, seed: null, ...(changes ? { changes } : {}), ...(over.harmony || {}) },
  tracks: { pad: steady, bass: steady, melody: quiet, arp: quiet, texture: quiet, percussion: quiet, ...(over.tracks || {}) },
});
const nameOf = (slot, key = 0) => writtenName(slot.root + key, slot.quality, { key, degree: slot.degree });
/** Where each chord of `set` should start, `from` bars in: [bar, beat, name]. */
const landings = (set, from = 0, half = 2, key = 0) => {
  let at = from;
  return set.map((slot) => {
    const start = at;
    at += slot.bars;
    return [Math.floor(start), start % 1 ? half : 0, nameOf(slot, key)];
  });
};
/** The same, as the engine published them; `chord` also fires in a held chord's other bars. */
const landed = (played) => played.chords
  .map((c) => [c.bar, c.beat ?? 0, c.name])
  .filter(([bar, beat, name], i, all) => i === 0 || name !== all[i - 1][2] || (beat > 0 && bar !== all[i - 1][0]));
const runs = (list) => list.filter((entry, i) => i === 0 || entry[2] !== list[i - 1][2]);
const passes = (played, form, count) => Array.from({ length: count }, (_, i) => {
  const length = changesBars(form);
  return played.chords.filter((c) => c.bar >= i * length && c.bar < (i + 1) * length).map((c) => `${c.bar % length}.${c.beat ?? 0} ${c.name}`).join(' ');
});

test('twelve bars, then bar 13 starts again: the pad and bass sound each chord where it belongs', async () => {
  const form = like(blues, { shortest: 0.5, fresh: 'piece', odds: { plagal: 0.6, prepare: 0.7, minor: 0.7, tritone: 0.3 } });
  let halves = 0;
  for (let seed = 1; seed <= 6; seed += 1) {
    const set = makeChanges(form, seededStream(seed));
    const played = await recordPiece(piece(form, { harmony: { seed: set.map(writtenSlot) } }), { bars: 25, seed });
    const want = [...landings(set), ...landings(set, 12)];
    assert.deepEqual(runs(landed(played)).filter(([bar]) => bar < 24), runs(want), `seed ${seed}: ${symbols(set)}`);
    const secPerBar = 2;
    const slots = [...set, ...set];
    want.forEach(([bar, beat], i) => {
      const from = (bar + beat / 4) * secPerBar + played.chords[0].time;
      const to = from + slots[i].bars * secPerBar;
      const tones = pcs(Object.values(CHORD_QUALITIES[slots[i].quality].tones).concat(0).map((n) => n + slots[i].root));
      const pad = played.notes.filter((n) => n.track === 'pad' && n.time >= from - 0.03 && n.time < to - 0.03);
      assert.deepEqual(pcs(pad.map((n) => n.midi)), tones, `seed ${seed}, pad, bar ${bar + 1} beat ${beat}, ${want[i][2]}`);
      for (const n of pad) assert.ok(n.time + n.duration <= to + 0.35, `seed ${seed}: the pad of ${want[i][2]} rings ${n.time + n.duration - to} s past it`);
      const bass = played.notes.filter((n) => n.track === 'bass' && n.time >= from - 0.03 && n.time < to - 0.03);
      if (bar > 0) for (const n of bass) assert.ok(tones.includes(pc(n.midi)), `seed ${seed}, bass, bar ${bar + 1}: ${n.midi} under ${want[i][2]}`);
      if (beat) halves += 1;
    });
  }
  assert.ok(halves > 8, `${halves} chords began half way through a bar`);
});

test('in three, five and seven a form is still twelve bars, a half bar beginning on a beat', async () => {
  const form = formOf('I:1 IV:0.5 V7:0.5 vi:1.5 ii7:0.5 V7:2');
  const set = makeChanges(form, () => 0.5);
  for (const [timeSignature, half] of [['3/4', 2], ['5/4', 3], ['6/8', 1.5], ['7/8', 2]]) {
    const played = await recordPiece(piece(form, { timeSignature }), { bars: 13 });
    assert.deepEqual(runs(landed(played)).filter(([bar]) => bar < 12), runs([...landings(set, 0, half), ...landings(set, 6, half)]), timeSignature);
  }
});

test('new chords each time round, each section or once a piece, as Fresh says', async () => {
  const odds = { plagal: 0.5, prepare: 0.6, minor: 0.5, tritone: 0.4 };
  const kinds = (played, form, n) => new Set(passes(played, form, n)).size;
  const run = (fresh, over = {}, bars = 73) => recordPiece(piece({ ...like(blues, { odds }), fresh }, over), { bars, seed: 3 });
  const pass = await run('pass');
  assert.ok(kinds(pass, blues, 6) >= 5, 'a new set each time');
  assert.equal(kinds(await run('piece'), blues, 6), 1, 'one set for the piece');
  // The sections change at bars 25 and 57, the form comes round at 25, 37, 49, 61.
  const custom = [{ label: 'A', bars: 24, intensity: 0.4 }, { label: 'B', bars: 32, intensity: 0.6 }, { label: 'C', bars: 40, intensity: 0.4 }];
  const section = await run('section', { structure: 'custom', customStructure: custom });
  const [p1, p2, p3, p4, p5, p6] = passes(section, blues, 6);
  assert.deepEqual([p1 === p2, p3 === p4, p4 === p5], [true, true, true], 'nothing new inside a section');
  assert.deepEqual([p2 === p3, p5 === p6], [false, false], 'new after one, once the form is through');
  // Every pass is a whole form, whatever the sections do.
  for (const text of [...passes(pass, blues, 6), p1, p3, p5]) assert.match(text, /^0\.0 C /);
  assert.deepEqual((await run('pass')).chords, pass.chords, 'the same seed plays the same chords');
  const other = await recordPiece(piece({ ...like(blues, { odds }), fresh: 'pass' }), { bars: 73, seed: 4 });
  assert.notDeepEqual(other.chords, pass.chords);
});

test('AABA plays its order, 32 bars, and comes round', async () => {
  const form = like(aaba);
  const played = await recordPiece(piece(form), { bars: 65 });
  const [one, two] = passes(played, form, 2);
  assert.equal(one, two);
  const bar = (n) => played.chords.filter((c) => c.bar === n).map((c) => c.name).join(',');
  const a = ['C', 'Am7', 'Dm7', 'G7', 'C', 'Am7', 'Dm7,G7', 'C'];
  assert.deepEqual(Array.from({ length: 32 }, (_, i) => bar(i)), [...a, ...a, 'E7', 'E7', 'A7', 'A7', 'D7', 'D7', 'G7', 'G7', ...a]);
});

test('a change of key keeps the place in the form', async () => {
  const form = like(blues);
  const played = await recordPiece(piece(form), {
    bars: 25,
    at: (engine, now) => { if (now > 6.5 && engine.getParams().root === 'C') engine.setParams({ root: 'D' }); },
  });
  const changed = played.chords.find((c) => c.name.startsWith('G') || c.name.startsWith('D'))?.bar;
  assert.equal(changed, 5, 'the key changed in the middle of a chord');
  const set = makeChanges(form, () => 0);
  const barName = (n, key) => { let at = 0; for (const s of set) { at += s.bars; if (n % 12 < at) return nameOf(s, key); } return null; };
  for (const c of played.chords) assert.equal(c.name, barName(c.bar, c.bar < changed ? 0 : 2), `bar ${c.bar + 1}`);
});

const varied = like(blues, { shortest: 0.5, odds: { plagal: 0.5, prepare: 0.6, tritone: 0.3 } });
for (const [listen, midis, form, what] of [
  ['chords', [61, 65, 68], varied, 'short chords'], ['melody', [67], varied, 'short chords'],
  ['chords', [61, 65, 68], formOf('I:4 IV:4 V7:4'), 'long chords'], ['melody', [67], formOf('I:4 IV:4 V7:4'), 'long chords'],
]) {
  test(`Jam, heard as ${listen}, over ${what}: the band leaves with the player and comes back where the form has got to`, async () => {
    const run = (jam) => {
      let held = false;
      return recordPiece(piece(form, { harmony: { seed: makeChanges(form, seededStream(8)).map(writtenSlot) } }), {
        bars: 30,
        seed: 2,
        during: (engine) => { if (jam) { engine.setJam(true); engine.setJamListen(listen); } },
        at: (engine, now) => {
          if (!jam) return;
          const down = now > 6.5 && now < 15.2 && now % 1 < 0.7;
          if (down !== held) for (const midi of midis) (down ? engine.noteOn('melody', midi, 0.7) : engine.noteOff('melody', midi));
          held = down;
        },
      });
    };
    const alone = await run(false);
    const joined = await run(true);
    const barOf = (played, n) => played.chords.filter((c) => c.bar === n).map((c) => `${c.beat ?? 0} ${c.name}`).join(',');
    const away = Array.from({ length: 30 }, (_, n) => n).filter((n) => barOf(alone, n) !== barOf(joined, n));
    assert.ok(away.length >= 2, 'the band followed the player');
    assert.ok(Math.min(...away) >= 3 && Math.max(...away) <= 11, `away in bars ${away}`);
  });
}

test('a repeat, a re-roll and an edit all keep the form whole', async () => {
  const odds = { plagal: 0.5, prepare: 0.6, tritone: 0.4 };
  const once = { ...like(blues, { odds }), fresh: 'piece' };
  let rolled = false;
  const roll = await recordPiece(piece(once), { bars: 25, seed: 5, at: (engine, now) => { if (now > 9 && !rolled) { rolled = true; engine.randomise('pad'); } } });
  const [first, second] = passes(roll, once, 2);
  assert.notEqual(first, second, 'a re-roll brings new chords');
  const still = await recordPiece(piece(once), { bars: 13, seed: 5 });
  assert.equal(passes(still, once, 1)[0], first, 'when the form comes round, not before');
  // New chords asked for by hand: harmony.seed, taken at the same moment.
  const mine = formOf('i:4 iv:4 V7:4');
  let sent = false;
  let waiting = null;
  const edit = await recordPiece(piece(once), {
    bars: 25,
    seed: 5,
    at: (engine, now) => {
      if (now > 9 && !sent) { sent = true; engine.setParams({ harmony: { seed: makeChanges(mine).map(writtenSlot) } }); waiting = engine.getResolved().hook.waiting; }
    },
  });
  assert.equal(waiting, true);
  assert.equal(passes(edit, once, 1)[0], first);
  assert.deepEqual(edit.chords.filter((c) => [12, 16, 20].includes(c.bar)).map((c) => c.name), ['Cm', 'Fm', 'G7']);
});

test('a loop with lengths and no form mutates as any loop does, its lengths standing', async () => {
  const slots = makeChanges(formOf('I:2 IV:0.5 V7:0.5 vi7:1')).map(writtenSlot);
  const played = await recordPiece(piece(null, { repetition: 0, harmony: { seed: slots } }), { bars: 41, seed: 9 });
  for (let bar = 0; bar < 40; bar += 1) {
    assert.equal(played.chords.filter((c) => c.bar === bar).length, bar % 4 === 2 ? 2 : 1, `bar ${bar + 1}`);
  }
});

test('a walking bass arrives on every new chord’s root, half bars and the turn round included', async () => {
  const odds = { plagal: 0.5, prepare: 0.7, minor: 0.5, tritone: 0.4, passing: 0.3 };
  // Opening on a dominant, which the rules may swap, so the turn round differs too.
  const turning = { ...formOf('VI7:2 ii7:1.5 V7:2.5 I:1 I7:1 IV:2 V7:2', { shortest: 0.5, odds }), fresh: 'pass' };
  let halves = 0;
  let turns = 0;
  for (const form of [{ ...like(blues, { shortest: 0.5, odds }), fresh: 'pass' }, turning]) {
    for (let seed = 1; seed <= 5; seed += 1) {
      const played = await recordPiece(piece(form, { tracks: { bass: { ...steady, walking: 1, entersAt: 0 } } }), { bars: 49, seed });
      const chords = played.chords.filter((c, i, all) => i === 0 || c.name !== all[i - 1].name);
      const opens = new Set();
      for (const [i, c] of chords.entries()) {
        if (c.bar < 1 || c.bar > 47) continue;
        const bass = played.notes.filter((n) => n.track === 'bass' && n.source !== 'walk-skip');
        const landing = bass.find((n) => Math.abs(n.time - c.time) < 0.06);
        assert.ok(landing, `seed ${seed}, bar ${c.bar + 1}: no note where ${c.name} starts`);
        const slot = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B', 'C#', 'D#', 'Gb', 'G#', 'A#', 'Cb'];
        const root = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 1, 3, 6, 8, 10, 11][slot.indexOf(/^[A-G][b#]?/.exec(c.name)[0])];
        assert.equal(pc(landing.midi), root, `seed ${seed}, bar ${c.bar + 1} beat ${c.beat ?? 0}: ${landing.midi} under ${c.name}`);
        // The note before leads in: a semitone, a tone or a fifth away, never the root itself.
        const before = bass.filter((n) => n.time < c.time - 0.06).at(-1);
        if (before && i > 0) assert.ok([1, 2, 5, 7, 10, 11].includes(pc(landing.midi - before.midi)), `seed ${seed}, bar ${c.bar + 1}: ${before.midi} to ${landing.midi} into ${c.name}`);
        if (c.beat) halves += 1;
        if (c.bar % 12 === 0) { turns += 1; opens.add(c.name); }
      }
      if (form === turning && opens.size > 1) turns += 100;
    }
  }
  assert.ok(halves > 20, `${halves} chords began half way through a bar`);
  assert.ok(turns > 100, 'the opening chord never changed at the turn round');
});

test('getParams lends no reference, and the form is in what it hands out', () => {
  const engine = createEngine(piece(blues));
  engine.getParams().harmony.changes.parts.A.length = 0;
  assert.deepEqual(engine.getParams().harmony.changes, cleanChanges(blues));
  engine.setParams({ bpm: 90 });
  assert.deepEqual(engine.getParams().harmony.changes, cleanChanges(blues));
});

test('no genre is named in the code that makes the chords', () => {
  const source = readFileSync(new URL('../src/scripts/chord-changes.js', import.meta.url), 'utf8');
  assert.ok(!/slug/.test(source));
});

let failed = 0;
for (const [name, fn] of tests) {
  try {
    await fn();
    console.log(`ok   ${name}`);
  } catch (error) {
    failed += 1;
    console.log(`FAIL ${name}\n     ${String(error?.stack ?? error).split('\n').slice(0, 12).join('\n     ')}`);
  }
}
console.log(`\n${tests.length - failed}/${tests.length} chord-changes tests passed`);
process.exit(failed ? 1 : 0);
