/**
 * A walking bass line: a note on every beat, moving by step and chord tone and
 * arriving on the next chord's root from close by.
 *
 * Pure and seeded: the same input gives the same line. The engine says which
 * beats a chord holds and what comes after it (ambient-engine.js, walkedEvents);
 * this decides the pitches. See docs/engine-v2-contract.md, "The walking bass".
 *
 * A chord here is `{ root, scale, tones, fifth }`: its root as the MIDI note the
 * bass plays, its scale and its root, third and fifth as pitch classes (0-11),
 * and the fifth in semitones above the root (0 when it has none).
 */

const pc = (n) => ((n % 12) + 12) % 12;

/** mulberry32: the line's own stream, so it draws nothing of the piece's. */
function stream(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * The first note of a chord's bar. `barsIn` counts from the bar the chord
 * began in: that bar and every second one after it open on the root, those
 * between on the root, third or fifth, the one nearest the root.
 */
export function walkOpening({ seed, chord, barsIn = 0, low, high }) {
  if (barsIn % 2 === 0) return chord.root;
  const tone = chord.tones[Math.floor(stream(seed)() * chord.tones.length)] ?? pc(chord.root);
  const up = pc(tone - chord.root);
  const near = up > 6 ? [up - 12, up] : [up, up - 12];
  return near.map((step) => chord.root + step).find((midi) => midi >= low && midi <= high) ?? chord.root;
}

/** The notes that lead into `target`, each with what choosing it costs. */
function leadingNotes({ chord, target, fifth, arrives, slide, low, high, random }) {
  const slides = random() < slide && arrives;
  const semitones = [{ midi: target - 1 }, { midi: target + 1 }];
  // The scale's own neighbours; a five-note scale's may be three away.
  const steps = [];
  for (const way of [-1, 1]) {
    for (let d = 1; d <= (arrives ? 2 : 4); d += 1) {
      if (!chord.scale.includes(pc(target + way * d))) continue;
      steps.push({ midi: target + way * d, cost: 0 });
      break;
    }
  }
  if (arrives && fifth) steps.push({ midi: target + fifth, cost: 1.5 }, { midi: target + fifth - 12, cost: 1.5 });
  // Whichever kind was not asked for is there for when the other cannot be had.
  return [...semitones.map(({ midi }) => ({ midi, cost: slides ? 0 : 50 })),
    ...steps.map(({ midi, cost }) => ({ midi, cost: slides ? cost + 50 : cost }))]
    .filter(({ midi }) => midi >= low && midi <= high);
}

/**
 * The pitches of `count` beats of one chord, the first on `start`, leading to
 * `target` on the beat after them. `figure`, when given, is those pitches
 * already decided (`{ line, leads }`, figureLine), and only the skips are drawn.
 *
 * `arrives` says the target is a chord's root: the last beat then comes from a
 * semitone or scale step away, or from that root's `targetFifth`. False is the
 * same chord going on over a barline, reached by its own scale. `slide` (0..1)
 * is how often that last beat is a semitone whatever the scale; `skips` (0..1)
 * how often a beat gains a short note before it.
 *
 * Returns `{ line: [midi], leads, skips: [{ before, midi }] }`: `leads` is
 * whether the last note of `line` leads into the target, and `before` the beat
 * a short note comes before, `count` being the target itself.
 */
export function walkLine({
  seed, count, start, target, chord, targetFifth = 0, arrives = true, slide = 0, skips = 0, low, high, figure = null,
}) {
  const random = stream(seed);
  const line = figure ? figure.line : [start];
  let leads = Boolean(figure?.leads);
  if (count > 1 && !figure) {
    const last = leadingNotes({ chord, target, fifth: targetFifth, arrives, slide, low, high, random });
    line.push(...bestPath({ count, start, target, chord, last, low, high, random }));
    leads = arrives;
  }
  const added = [];
  // Every draw is made whatever Skips says, so turning it up only adds notes.
  for (let before = 1; before <= count; before += 1) {
    const wanted = random() < skips;
    const midi = skipNote(line[before - 1], before < count ? line[before] : target, { chord, low, high, random });
    if (wanted && midi !== null) added.push({ before, midi });
  }
  return { line, leads, skips: added };
}

/**
 * The rungs of a chord a figure climbs, as semitones above its root: the root,
 * its third and fifth, then the lowest and the highest note its scale has
 * between the fifth and the octave (the sixth and the seventh).
 */
export function chordRungs(chord) {
  const up = (tone) => pc(tone - chord.root);
  const fifth = chord.fifth || 7;
  const above = chord.scale.map(up).filter((step) => step > fifth).sort((a, b) => a - b);
  return [0, up(chord.tones[1]), fifth, above[0] ?? 12, above.length > 1 ? above.at(-1) : 12];
}

/**
 * The shape a bass keeps coming back to, `count` beats long, made once from
 * `seed`: `up`, which starts on the root and climbs the chord's rungs one or
 * two at a time, turning back at most once; `back`, which starts from the top
 * and comes down towards the root; and `skips`, the beats a short note follows,
 * the same ones every time, each beat's odds being `skips`.
 */
export function makeFigure({ seed, count, skips = 0 }) {
  const random = stream(seed);
  const up = [0];
  let way = 1;
  for (let i = 1; i < count; i += 1) {
    const at = up[i - 1];
    const size = random() < 0.25 ? 2 : 1;
    if (random() < 0.25 && i > 1) way = -1;
    if (at + way * size > 4) way = -1;
    if (at + way * size < 1) way = 1;
    up.push(Math.max(1, Math.min(4, at + way * size)));
  }
  const top = up[up.length - 1] === 4 ? 3 : 4;
  const back = [top];
  way = -1;
  for (let i = 1; i < count; i += 1) {
    if (back[i - 1] === 1) way = 1;
    back.push(back[i - 1] + way);
    if (back[i] === top) way = -1;
  }
  const beats = up.map((_, i) => i).filter(() => random() < skips);
  return { up, back, skips: beats.slice(0, 2) };
}

/**
 * `count` beats of the figure on `chord`, transposed to its root. `barsIn` is
 * how many bars the chord has gone on: `up` and `back` take turns. Where the
 * next chord is another (`target`, its root), `lead` puts the last beat a
 * semitone from that root, on the side the line comes from.
 */
export function figureLine({ figure, count, chord, barsIn = 0, target = null, lead = false, low }) {
  const rungs = chordRungs(chord);
  const line = (barsIn % 2 ? figure.back : figure.up).slice(0, count).map((rung) => chord.root + rungs[rung]);
  const leads = lead && target !== null && count > 2;
  if (leads) {
    const from = line[count - 2];
    line[count - 1] = target + (from > target + 1 || from === target - 1 || target <= low ? 1 : -1);
  }
  return { line, leads };
}

/** The short note between two of a figure's: the scale's own between them, or the first again. */
export function figurePassing(from, into, chord) {
  const way = Math.sign(into - from);
  for (let midi = from + way; way && midi !== into; midi += way) if (chord.scale.includes(pc(midi))) return midi;
  return from;
}

/**
 * What a player does with a line besides walk it. Each chance (0..1) is asked
 * on its own draws, so one never moves another:
 * `holds`: a pair of beats is one long note; the second beat's pitch is left out.
 * `ghosts`: a beat is followed by a damped pluck of the same string.
 * `triplets`: the last two thirds of a beat fall or climb into the next.
 * The note into a chord change is never held over: it is what leads there.
 *
 * Returns `{ held: Set, ghosts: [{ after, midi }], runs: [{ after, midis }] }`,
 * each beat counted from 0 in `line`.
 */
export function walkTurns({ seed, line, target, chord, holds = 0, ghosts = 0, triplets = 0, low, high }) {
  const random = stream(seed ^ 0x5bd1e995);
  const turns = { held: new Set(), ghosts: [], runs: [] };
  line.forEach((midi, i) => {
    const [hold, ghost, run] = [random(), random(), random()];
    const way = random();
    const last = i === line.length - 1;
    const spoken = turns.held.has(i - 1);
    if (i % 2 === 0 && i + 1 < line.length - 1 && hold < holds) turns.held.add(i);
    if (turns.held.has(i) || spoken) return;
    const into = last ? target : line[i + 1];
    if (run < triplets) {
      const near = [];
      for (let m = Math.max(low, into - 5); m <= Math.min(high, into + 5); m += 1) if (m !== into && chord.scale.includes(pc(m))) near.push(m);
      const side = near.filter((m) => (way < 0.6 ? m > into : m < into));
      const steps = (side.length > 1 ? side : near).sort((a, b) => Math.abs(b - into) - Math.abs(a - into)).slice(-2);
      if (steps.length === 2) { turns.runs.push({ after: i, midis: steps }); return; }
    }
    if (ghost < ghosts) turns.ghosts.push({ after: i, midi });
  });
  return turns;
}

/**
 * The cheapest way from `start` to one of the `last` notes: steps are free,
 * leaps cost more the wider they are and more again off the chord, and so does
 * turning round. Small seeded costs make lines over the same chords differ.
 */
function bestPath({ count, start, target, chord, last, low, high, random }) {
  const pool = [];
  for (let midi = low; midi <= high; midi += 1) if (chord.scale.includes(pc(midi))) pool.push(midi);
  const inChord = (midi) => chord.tones.includes(pc(midi));
  const heading = random() < 0.5 ? -1 : 1;
  const move = (a, b) => {
    const d = Math.abs(b - a);
    if (d === 0) return Infinity;
    if (d > 12) return 100;
    if (d <= 2) return 0;
    const chordal = inChord(a) && inChord(b);
    if (d <= 4) return chordal ? 0.7 : 1.6;
    if (d <= 7) return chordal ? 2.2 : 5;
    return chordal ? 5 : 10;
  };
  // A path so far, by its last two notes: all the next step has to know.
  let paths = [{ notes: [start], cost: 0 }];
  for (let beat = 1; beat < count; beat += 1) {
    const ends = beat === count - 1;
    const choices = ends ? last : pool.map((midi) => ({ midi, cost: midi === target ? 0.8 : 0 }));
    const costs = choices.map(({ cost }) => cost + random() * 1.4);
    const best = new Map();
    for (const { notes, cost } of paths) {
      const from = notes[notes.length - 1];
      const before = notes[notes.length - 2];
      const way = before === undefined ? heading : Math.sign(from - before);
      choices.forEach(({ midi }, i) => {
        let total = cost + costs[i] + move(from, midi);
        if (total === Infinity) return;
        if (Math.sign(midi - from) !== way) total += before === undefined ? 1.2 : 0.8;
        if (midi === before) total += 1.5;
        const key = from * 128 + midi;
        const held = best.get(key);
        if (!held || total < held.cost) best.set(key, { notes: [...notes, midi], cost: total });
      });
    }
    paths = [...best.values()];
  }
  return paths.reduce((a, b) => (b.cost < a.cost ? b : a)).notes.slice(1);
}

/** A short note between `from` and `into`, near the second and neither of them. */
function skipNote(from, into, { chord, low, high, random }) {
  let best = null;
  for (let midi = Math.max(low, into - 7); midi <= Math.min(high, into + 7); midi += 1) {
    const roll = random();
    if (midi === from || midi === into || Math.abs(midi - from) > 12 || !chord.scale.includes(pc(midi))) continue;
    const cost = Math.max(0, Math.abs(midi - into) - 2) * 0.5 + Math.max(0, Math.abs(midi - from) - 4) * 0.3
      + (chord.tones.includes(pc(midi)) ? 0 : 0.6) + roll;
    if (!best || cost < best.cost) best = { midi, cost };
  }
  return best ? best.midi : null;
}
