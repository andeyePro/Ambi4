/**
 * What the band hears in the notes a person plays (Jam). Pure: notes, the
 * piece's root and its scale in, a chord out.
 *
 *  - recogniseChord names ANY chord, in the key or not, as a root and one of
 *    the qualities a written chord can have (written-chords.js);
 *  - followDegree maps notes onto the chords of the piece's own scale, as
 *    mode-relative degrees (0 is the tonic): what a lone note means;
 *  - harmoniseMelody and lineTexture are for a single line.
 *
 * followDegree's rules, each its own number below so a test can name it:
 *  - every distinct pitch class scores against each degree: a triad tone +1,
 *    the seventh +SEVENTH, another note of the mode PASSING (it is not that
 *    chord), a note off the mode OUTSIDE (it fits no chord here);
 *  - the LOWEST note is the bass: when it is the degree's root, +ROOT; so an
 *    inversion still names its chord, but a bass breaks a near tie;
 *  - a lone note is the degree it is the root of, when it is in the mode;
 *  - ties go to the CURRENT chord, otherwise to the lowest degree;
 *  - a set that fits nothing (no triad tone of the best degree, or a best
 *    score that is not above zero) returns `current`, which may be null.
 *
 * The caller passes the mode as its semitone list (SCALES[mode]) and the root
 * as a pitch class or a note name.
 */
import { CHORD_QUALITIES, spellRoot, writtenName } from './written-chords.js';

export const FOLLOW_WEIGHTS = Object.freeze({
  TRIAD: 1,
  SEVENTH: 0.6,
  PASSING: -0.5,
  OUTSIDE: -1,
  ROOT: 0.75,
});

const mod = (value, n) => ((value % n) + n) % n;

function scaleFor(mode) {
  return Array.isArray(mode) && mode.length && mode.every(Number.isInteger) ? mode : null;
}

const LETTERS = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
function rootPcOf(root) {
  if (Number.isInteger(root)) return mod(root, 12);
  const match = typeof root === 'string' ? /^\s*([A-Ga-g])([#b♯♭]?)/.exec(root) : null;
  if (!match) return 0;
  const shift = match[2] === '#' || match[2] === '♯' ? 1 : match[2] ? -1 : 0;
  return mod(LETTERS[match[1].toUpperCase()] + shift, 12);
}

/** The held notes as clean, distinct MIDI numbers, lowest first. */
function cleanHeld(held) {
  const out = new Set();
  for (const value of held ? [...held] : []) {
    const midi = Math.round(Number(value));
    if (Number.isFinite(midi) && midi >= 0 && midi <= 127) out.add(midi);
  }
  return [...out].sort((a, b) => a - b);
}

/**
 * The chord tones of degree `d` as pitch classes relative to the root:
 * { triad: Set, seventh: number }.
 */
export function degreeTones(scale, d) {
  const n = scale.length;
  return {
    triad: new Set([scale[mod(d, n)], scale[mod(d + 2, n)], scale[mod(d + 4, n)]]),
    seventh: scale[mod(d + 6, n)],
    root: scale[mod(d, n)],
  };
}

/**
 * `mode` is the mode's semitone list (the engine's SCALES[mode]).
 *
 * Score every degree of the mode against the held notes. Returns one entry
 * per degree, { degree, score, triadHits }, in degree order. Pure.
 */
export function scoreDegrees(held, { root = 'C', mode } = {}) {
  const scale = scaleFor(mode);
  const notes = cleanHeld(held);
  if (!scale || !scale.length || !notes.length) return [];
  const rootPc = rootPcOf(root);
  const inMode = new Set(scale);
  const pcs = [...new Set(notes.map((midi) => mod(midi - rootPc, 12)))];
  const bass = mod(notes[0] - rootPc, 12);
  const W = FOLLOW_WEIGHTS;
  return scale.map((_, degree) => {
    const tones = degreeTones(scale, degree);
    let score = 0;
    let triadHits = 0;
    for (const pc of pcs) {
      if (tones.triad.has(pc)) {
        score += W.TRIAD;
        triadHits += 1;
      } else if (pc === tones.seventh) score += W.SEVENTH;
      else if (inMode.has(pc)) score += W.PASSING;
      else score += W.OUTSIDE;
    }
    if (bass === tones.root) score += W.ROOT;
    return { degree, score, triadHits };
  });
}

/**
 * The degree the held notes ask for, or `current` when they fit nothing.
 * `current` is the chord now sounding (a degree, or null) — it wins ties.
 */
export function followDegree(held, { root = 'C', mode, current = null } = {}) {
  const scale = scaleFor(mode);
  const notes = cleanHeld(held);
  const hold = Number.isInteger(current) ? current : null;
  if (!scale || !scale.length || !notes.length) return hold;
  const rootPc = rootPcOf(root);
  const pcs = new Set(notes.map((midi) => mod(midi - rootPc, 12)));
  // A lone note: the degree it is the root of, when the mode has it. (The
  // whole-tone mode's triads are shared three ways; this is what makes one
  // finger still mean one chord there.)
  if (pcs.size === 1) {
    const index = scale.indexOf([...pcs][0]);
    return index >= 0 ? index : hold;
  }
  const scores = scoreDegrees(notes, { root: rootPc, mode: scale });
  let best = -Infinity;
  for (const entry of scores) best = Math.max(best, entry.score);
  const top = scores.filter((entry) => Math.abs(entry.score - best) < 1e-9);
  if (!(best > 0) || top.every((entry) => entry.triadHits === 0)) return hold;
  if (hold !== null && top.some((entry) => entry.degree === mod(hold, scale.length))) {
    return mod(hold, scale.length);
  }
  return top[0].degree;
}

// -- any chord -----------------------------------------------------------------

/**
 * What each reading costs; the cheapest wins. A played chord's lowest note is
 * worth more than anything else here, so C E G A is C6 over a C and Am7 over
 * an A; next what the piece's key would have there, then the chord sounding.
 */
export const READING = Object.freeze({
  BASS: -1, NO_FIFTH: 0.5, NO_ROOT: 1.5, NO_NINTH: 0.1, TENSION: 1.5, OFF_KEY: 0.3, CURRENT: -0.15,
});
/** How unusual a quality is: what a tie between two whole chords goes by. */
const RARITY = Object.freeze({
  6: 0.1, m6: 0.1, 9: 0.1, maj9: 0.1, m9: 0.1, 13: 0.2, m13: 0.2, sus4: 0.1, '7sus4': 0.1, mmaj7: 0.1, mmaj9: 0.2,
  '7b9': 0.3, '7#9': 0.3, '7b5': 0.3, '7#5': 0.3, m7b9: 0.6, 'm7#5': 0.6,
});
/** One played note a plain chord may carry without becoming another chord. */
const TENSIONS = Object.freeze({
  maj: [2, 6, 9], 7: [6, 9], maj7: [6, 9], 6: [2, 6], m: [2, 5], m7: [5, 9], sus4: [2], '7sus4': [2],
});
// The two triads with no quality of their own are a seventh chord without its
// seventh (writtenStack's extension -1).
const READABLE = Object.freeze([
  ...Object.entries(CHORD_QUALITIES).map(([quality, { tones, stack }]) => ({ quality, extension: 0, tones, stack })),
  { quality: 'm7b5', extension: -1, tones: { 2: 3, 4: 6 }, stack: [0, 2, 4] },
  { quality: '7#5', extension: -1, tones: { 2: 4, 4: 8 }, stack: [0, 2, 4] },
].map((entry) => Object.freeze({
  ...entry, pcs: Object.freeze([0, ...Object.values(entry.tones).map((semis) => semis % 12)]),
})));

/** The pitch classes of a chord recogniseChord returned. */
export function chordPitches({ root, quality, extension = 0 }) {
  const entry = READABLE.find((e) => e.quality === quality && e.extension === (extension < 0 ? -1 : 0))
    ?? READABLE.find((e) => e.quality === quality);
  return new Set(entry.pcs.map((semis) => (root + semis) % 12));
}

/** What it costs to read `pcs`, `bass` the lowest (all above the root), as `entry`; null when it cannot be. */
function readingCost(pcs, entry, inKey, bass) {
  const { quality, extension, tones, stack } = entry;
  let cost = extension < 0 ? 0 : RARITY[quality] ?? 0;
  const foreign = [...pcs].filter((pc) => !entry.pcs.includes(pc));
  if (foreign.length) {
    if (extension < 0 || foreign.length > 1 || !TENSIONS[quality]?.includes(foreign[0])) return null;
    if (!entry.pcs.every((pc) => pcs.has(pc) || (pc === 7 && 6 in tones))) return null;
    cost += READING.TENSION;
  }
  const missing = (step) => step in tones && !pcs.has(tones[step] % 12);
  if (missing(2) || missing(3) || missing(6) || missing(5)) return null;
  if (missing(1)) {
    if (stack.includes(8)) return null;
    cost += READING.NO_NINTH;
  }
  if (!pcs.has(0)) {
    // Rootless: a ninth or thirteenth standing on its third or its seventh.
    if ((quality !== '9' && quality !== '13') || (bass !== tones[2] && bass !== tones[6])) return null;
    cost += READING.NO_ROOT;
  }
  if (missing(4)) {
    if (!(6 in tones) || (tones[4] !== 7 && quality !== 'm7b5')) return null;
    cost += READING.NO_FIFTH + (inKey(tones[4]) ? 0 : READING.OFF_KEY);
    // A shell says nothing of its fifth: flat only where the key has it so.
    if (quality === 'm7b5' && inKey(7)) return null;
  }
  if (!inKey(0)) cost += READING.OFF_KEY;
  return cost;
}

/** Two notes: a third or a fifth names a triad of the key, when one fits. */
function readDyad([low, high], bass, inKey, current) {
  const up = mod(high - low, 12);
  const root = [3, 4, 7].includes(up) ? low : [5, 8, 9].includes(up) ? high : null;
  if (root === null) return null;
  if (bass !== root && current) {
    const sounding = chordPitches(current);
    if (sounding.has(low) && sounding.has(high)) return current;
  }
  const key = (semis) => inKey(root + semis);
  if (!key(0)) return null;
  const third = up === 7 || up === 5 ? (key(4) ? 4 : key(3) ? 3 : null) : root === low ? up : 12 - up;
  if (third === null || !key(third)) return null;
  if (key(7)) return { root, quality: third === 4 ? 'maj' : 'm', extension: 0 };
  if (up === 7 || up === 5) return null;
  if (third === 3 && key(6)) return { root, quality: 'm7b5', extension: -1 };
  if (third === 4 && key(8)) return { root, quality: '7#5', extension: -1 };
  return null;
}

/**
 * The chord the notes make, in the key or out of it, or null when they make
 * none: `{ root, quality, extension, name }`, `root` a pitch class, `quality`
 * a CHORD_QUALITIES id, `extension` -1 for a bare diminished or augmented
 * triad. `current` is the chord sounding, in the same shape. One note is no
 * chord, and neither is a handful of neighbouring keys.
 */
export function recogniseChord(held, { root = null, mode = null, current = null } = {}) {
  const notes = cleanHeld(held);
  const pcs = [...new Set(notes.map((midi) => midi % 12))];
  if (pcs.length < 2 || pcs.length > 7) return null;
  if (notes.length > 2 && notes.every((midi, i) => i === 0 || midi - notes[i - 1] <= 2)) return null;
  const scale = scaleFor(mode);
  const keyPc = root === null || !scale ? null : rootPcOf(root);
  const inKey = (pc) => keyPc === null || scale.some((step) => mod(step + keyPc, 12) === mod(pc, 12));
  const bass = notes[0] % 12;
  let best = null;
  if (pcs.length === 2) best = readDyad(pcs, bass, inKey, current);
  else {
    let least = Infinity;
    for (let at = 0; at < 12; at += 1) {
      const above = new Set(pcs.map((pc) => mod(pc - at, 12)));
      for (const entry of READABLE) {
        let cost = readingCost(above, entry, (semis) => inKey(at + semis), mod(bass - at, 12));
        if (cost === null) continue;
        if (bass === at) cost += READING.BASS;
        if (current && current.root === at && current.quality === entry.quality) cost += READING.CURRENT;
        if (cost < least - 1e-9) {
          least = cost;
          best = { root: at, quality: entry.quality, extension: entry.extension };
        }
      }
    }
  }
  if (!best) return null;
  return { root: best.root, quality: best.quality, extension: best.extension, name: chordName(best, { root, mode }) };
}

/** A recognised chord's name, spelled for the key. */
export function chordName({ root, quality, extension = 0 }, { root: key = null, mode = null } = {}) {
  return writtenName(root, quality, { extension, ...keyContext(key, mode) });
}
/** Any pitch class spelled as the root of a chord in this key. */
export const rootName = (pc, key, mode) => spellRoot(pc, keyContext(key, mode));

function keyContext(key, mode) {
  const scale = scaleFor(mode);
  if (key === null || !scale) return {};
  return { key: rootPcOf(key), minor: scale.includes(3) && !scale.includes(4) };
}

/**
 * Jam for a melody instrument (a wind controller, a voice, a single line):
 * the band harmonises the LINE rather than naming a chord from a stack of
 * held notes, which a monophonic player never plays.
 *
 * `notes` are { midi, at, off } (off null while still sounding; a bent held
 * note arrives here already rounded to the semitone it is heard at). Over
 * the window [from, now] (from is a barline) every pitch class is weighted
 * by how long it sounded inside it, more for a note that starts on a strong
 * beat (MELODY_WEIGHTS.STRONG: beats 1 and 3) and for the note still held at
 * the barline (MELODY_WEIGHTS.HELD). Notes shorter than MELODY_WEIGHTS.SHORT
 * beats (about a semiquaver) are passing notes and are ignored, unless
 * nothing else was played. Notes off the mode are colour, not evidence.
 *
 * Each degree of the mode scores the weighted share of the melody its triad
 * contains (its seventh counts SEVENTH, its root a little extra), plus
 * HYSTERESIS for the chord sounding now and NEXT for the chord the band's
 * own loop would play next, so the band changes only when the line clearly
 * asks. Returns { degree, pcs } (pcs: the evidence pitch classes relative to
 * the root, for naming) or null when there is no evidence at all. Pure.
 */
export const MELODY_WEIGHTS = Object.freeze({
  STRONG: 1.5, HELD: 1.5, SHORT: 0.3, SEVENTH: 0.4, ROOT: 0.15, HYSTERESIS: 0.2, NEXT: 0.05,
});

export function harmoniseMelody(notes, {
  root = 'C', mode, from, now, beatDur = 0.5, current = null, next = null,
} = {}) {
  const scale = scaleFor(mode);
  if (!scale || !Array.isArray(notes) || !(now > from)) return null;
  const W = MELODY_WEIGHTS;
  const rootPc = rootPcOf(root);
  const inMode = new Set(scale);
  const strong = (at) => {
    const rel = (at - from) / beatDur;
    const beat = Math.round(rel);
    return Math.abs(rel - beat) < 0.12 && mod(beat, 2) === 0;
  };
  const collect = (allowShort) => {
    const weights = new Map();
    for (const n of notes) {
      const midi = Math.round(Number(n && n.midi));
      if (!n || !Number.isFinite(midi)) continue;
      const end = n.off == null ? now : Math.min(n.off, now);
      const start = Math.max(n.at, from);
      if (!(end > start)) continue;
      const full = (n.off == null ? now : n.off) - n.at;
      if (!allowShort && full < W.SHORT * beatDur) continue;
      const pc = mod(midi - rootPc, 12);
      if (!inMode.has(pc)) continue;
      let w = (end - start) / beatDur;
      if (n.at >= from - 1e-6 && strong(n.at)) w *= W.STRONG;
      if (n.off == null) w *= W.HELD;
      weights.set(pc, (weights.get(pc) || 0) + w);
    }
    return weights;
  };
  let weights = collect(false);
  if (!weights.size) weights = collect(true);
  if (!weights.size) return null;
  let total = 0;
  for (const w of weights.values()) total += w;
  const hold = Number.isInteger(current) ? mod(current, scale.length) : null;
  const ahead = Number.isInteger(next) ? mod(next, scale.length) : null;
  let best = null;
  for (let degree = 0; degree < scale.length; degree++) {
    const tones = degreeTones(scale, degree);
    let share = 0;
    for (const [pc, w] of weights) {
      if (tones.triad.has(pc)) share += w * (pc === tones.root ? 1 + W.ROOT : 1);
      else if (pc === tones.seventh) share += w * W.SEVENTH;
    }
    let score = share / total;
    if (degree === hold) score += W.HYSTERESIS;
    if (degree === ahead) score += W.NEXT;
    if (!best || score > best.score + 1e-9) best = { degree, score };
  }
  return { degree: best.degree, pcs: [...weights.keys()] };
}

/**
 * What a player's texture over [from, now] is: 'melody' when mostly one
 * note sounds at a time, 'chords' when real simultaneous notes do, null when
 * nothing sounded. A legato overlap up to `slack` seconds is still one line,
 * and a PEDAL (a drone: one note sounding through at least PEDAL of the
 * window while others move over it) is left out, so a line over a drone is a
 * melody. 'melody' while the time with two or more notes sounding is at most
 * MOSTLY of the time anything sounds.
 */
export const TEXTURE = Object.freeze({ PEDAL: 0.75, MOSTLY: 0.25 });

export function lineTexture(notes, { from, now, slack = 0.06 } = {}) {
  const spans = (Array.isArray(notes) ? notes : [])
    .filter((n) => n && (n.off == null ? now : n.off) > from && n.at <= now)
    .map((n) => [Math.max(n.at, from), Math.min(n.off == null ? now : n.off, now)])
    .filter(([a, b]) => b > a);
  if (!spans.length) return null;
  const window = now - from;
  if (spans.length >= 3) {
    let longest = 0;
    for (let i = 1; i < spans.length; i++) if (spans[i][1] - spans[i][0] > spans[longest][1] - spans[longest][0]) longest = i;
    if (spans[longest][1] - spans[longest][0] >= TEXTURE.PEDAL * window) spans.splice(longest, 1);
  }
  // Sweep: the time two or more notes sound (each start shifted by the
  // legato slack), against the time anything sounds.
  const edges = [];
  for (const [a, b] of spans) {
    const start = Math.min(a + slack, b);
    edges.push([start, 1], [b, -1]);
  }
  edges.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  let depth = 0;
  let last = edges[0][0];
  let any = 0;
  let many = 0;
  for (const [t, d] of edges) {
    if (depth >= 1) any += t - last;
    if (depth >= 2) many += t - last;
    depth += d;
    last = t;
  }
  return many <= TEXTURE.MOSTLY * Math.max(any, 1e-9) ? 'melody' : 'chords';
}

export default followDegree;
