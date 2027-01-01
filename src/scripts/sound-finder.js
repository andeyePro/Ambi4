/**
 * The sound-in-mind finder — unit 16 of docs/synthesis-programme.md (§ 4,
 * layer 4). A person picks WORDS, not methods: bright or dark, plucky or
 * sustained, clean or gritty, warm or glassy, thick or thin, still or moving.
 * The finder answers with a starting voice on the track they are on, the
 * engine it is, and the dial moves that carry it there — and says why in a
 * line. It is a lookup, not an AI: every row below is a claim a person can
 * check by ear and the render suite can check by measurement.
 *
 * Pure: no DOM, no audio, no engine import. `tests/sound-finder-smoke.mjs`
 * holds the table's referential integrity in Node — every voice named exists
 * and is of the engine claimed, every dial named is a registry row the voice
 * exposes, every direction is up or down — and the measured proof (bright
 * moves the spectral centroid up, plucky shortens the sounding length,
 * gritty spreads power off the strongest partial, moving makes the centroid
 * travel further, and so on, each by at least 5%) lives in
 * tests/pending/sound-finder-render-drive.mjs until the bridge key returns.
 * `source.detune` is a SIGNED gap (-50..50 cents), so "down" from 0 or 8
 * WIDENS the gap: no row uses detune down for "less beating".
 *
 * Shape: one entry per WORD; `sets` maps a voice set to the starting voice and
 * the moves there. A word missing a set has nothing honest to say for that
 * track (a kit is not "glassy"), and the finder says so rather than guessing.
 * `or` is the row to use once that voice is retired (retired-voices.js).
 */

const up = (field, note) => ({ field, direction: 'up', note });
const down = (field, note) => ({ field, direction: 'down', note });

export const SOUND_WORDS = Object.freeze([
  {
    word: 'bright', opposite: 'dark',
    why: 'Brightness is top end: a filter open, an FM depth up, hard mallets.',
    sets: {
      pad: { voice: 'glass', moves: [up('filter.cutoff', 'open the top end'), up('additive.p4', 'more of the high partials')] },
      melody: { voice: 'bell', moves: [up('fm.depth', 'drive the wobble harder'), up('fm.bite', 'keep it bright longer')] },
      bass: { voice: 'sawbass', moves: [up('filter.cutoff', 'open the filter'), up('source.mix', 'and both saws through it')] },
      arp: { voice: 'crystal', moves: [up('fm.depth', 'more overtones'), up('filter.cutoff', 'and let them through')] },
      texture: { voice: 'sparkle', moves: [up('fm.depth', 'more sparkle'), up('filter.cutoff', 'and let it through')] },
    },
  },
  {
    word: 'dark', opposite: 'bright',
    why: 'Darkness is the top end taken away: a low cutoff, a soft strike, little FM.',
    sets: {
      pad: { voice: 'warm', moves: [down('filter.cutoff', 'close the filter'), down('filter.envAmount', 'and keep it closed')] },
      melody: { voice: 'tape', moves: [down('filter.cutoff', 'close the filter'), up('adsr.attack', 'soften the start')], or: { voice: 'keys', moves: [down('filter.cutoff', 'close the filter'), down('fm.depth', 'fewer overtones')] } },
      bass: { voice: 'sawbass', moves: [down('filter.cutoff', 'close the filter'), down('filter.envAmount', 'and keep it closed')] },
      arp: { voice: 'marimba', moves: [down('modal.hardness', 'a soft mallet'), down('filter.cutoff', 'muffle the rest')] },
      texture: { voice: 'colour', moves: [down('source.tilt', 'brown and rumbling'), down('source.bandCentre', 'the band low')] },
    },
  },
  {
    word: 'plucky', opposite: 'sustained',
    why: 'A pluck is a fast attack and no sustain: the note falls away as soon as it lands.',
    sets: {
      pad: { voice: 'warm', moves: [down('adsr.attack', 'strike, do not swell'), down('adsr.sustain', 'let it fall away')] },
      melody: { voice: 'pluck', moves: [down('adsr.decay', 'shorter'), down('adsr.release', 'and stop dead')] },
      bass: { voice: 'double', moves: [up('pluck.damping', 'damp the string'), down('adsr.release', 'and stop dead')] },
      arp: { voice: 'softPluck', moves: [down('adsr.decay', 'shorter'), down('adsr.release', 'and stop dead')] },
      texture: { voice: 'chimes', moves: [up('modal.damping', 'choke the ring'), up('modal.hardness', 'a sharper strike')] },
    },
  },
  {
    word: 'sustained', opposite: 'plucky',
    why: 'A sustained sound holds while the note lasts and takes its time to fade.',
    sets: {
      pad: { voice: 'strings', moves: [up('adsr.attack', 'swell in'), up('adsr.release', 'and let it linger')], or: { voice: 'warm', moves: [up('adsr.attack', 'swell in'), up('adsr.release', 'and let it linger')] } },
      melody: { voice: 'flute', moves: [up('adsr.attack', 'ease in'), up('adsr.release', 'and ease out')], or: { voice: 'keys', moves: [up('adsr.sustain', 'hold the note'), up('adsr.release', 'and ease out')] } },
      bass: { voice: 'round', moves: [up('adsr.attack', 'ease in'), up('adsr.release', 'and let it ring on')] },
      arp: { voice: 'crystal', moves: [up('adsr.sustain', 'hold the note'), up('adsr.release', 'and let it ring into the next')] },
      texture: { voice: 'wash', moves: [up('adsr.attack', 'swell in'), up('adsr.release', 'and fade slowly')] },
    },
  },
  {
    word: 'clean', opposite: 'gritty',
    why: 'Clean is one tone with nothing folding or beating against it.',
    sets: {
      pad: { voice: 'glass', moves: [down('additive.p2', 'less of the second partial'), down('additive.p3', 'and of the third')] },
      melody: { voice: 'keys', moves: [down('fm.depth', 'fewer overtones'), down('filter.q', 'no ring')] },
      bass: { voice: 'sub', moves: [down('source.mix', 'less of the second sine'), down('filter.q', 'no ring')] },
      arp: { voice: 'softPluck', moves: [down('source.shape1', 'a rounder wave'), down('source.mix', 'less of the second oscillator')] },
      texture: { voice: 'sparkle', moves: [down('fm.depth', 'plainer'), down('filter.q', 'no ring')] },
    },
  },
  {
    word: 'gritty', opposite: 'clean',
    why: 'Grit is a wave folded back on itself, a filter ringing, an FM driven hard.',
    sets: {
      pad: { voice: 'polysaw', moves: [up('source.fold', 'fold the wave'), up('filter.q', 'and ring the filter')] },
      melody: { voice: 'keys', moves: [up('fm.depth', 'drive the wobble'), up('filter.q', 'and ring the filter')] },
      bass: { voice: 'acid', moves: [up('source.fold', 'fold it'), up('filter.q', 'squelch')] },
      arp: { voice: 'muted', moves: [up('source.fold', 'fold the chop'), up('filter.q', 'and ring it')], or: { voice: 'crystal', moves: [up('fm.depth', 'drive the FM'), up('fm.bite', 'and give it more bite')] } },
      // v0.0.296: not the filter here — Sparkle's is a high-pass under sine
      // glints, nothing broad to ring, so more q purified it (impurity -36 %,
      // tests/sound-finder-render-drive.mjs). More bite on top of the drive
      // is grit it can deliver.
      texture: { voice: 'sparkle', moves: [up('fm.depth', 'drive the FM'), up('fm.bite', 'and give it more bite')] },
    },
  },
  {
    word: 'warm', opposite: 'glassy',
    why: 'Warmth is a low-passed saw with a little detune, or wood struck softly.',
    sets: {
      pad: { voice: 'warm', moves: [up('source.detune', 'a little beating'), down('filter.cutoff', 'and no top end')] },
      melody: { voice: 'nylon', moves: [down('filter.cutoff', 'round it off'), up('adsr.release', 'and let it breathe')], or: { voice: 'pluck', moves: [down('filter.cutoff', 'round it off'), up('adsr.release', 'and let it breathe')] } },
      bass: { voice: 'sawbass', moves: [down('filter.cutoff', 'round it off'), up('source.detune', 'a little width')] },
      arp: { voice: 'marimba', moves: [down('modal.hardness', 'a soft mallet'), down('modal.damping', 'and let the wood ring')] },
      texture: { voice: 'colour', moves: [down('source.tilt', 'towards brown'), down('source.bandWidth', 'a narrow, purring band')] },
    },
  },
  {
    word: 'glassy', opposite: 'warm',
    why: 'Glass is stretched partials, high and pure, or an FM bell with little drive.',
    sets: {
      pad: { voice: 'glass', moves: [up('additive.stretch', 'stretch the partials'), up('filter.cutoff', 'and let them through')] },
      melody: { voice: 'bell', moves: [up('fm.ratio', 'an inharmonic ratio'), up('filter.cutoff', 'only the high partials through')] },
      bass: { voice: 'double', moves: [up('pluck.brightness', 'a brighter pluck'), up('filter.cutoff', 'and let it through')] },
      arp: { voice: 'crystal', moves: [up('fm.ratio', 'an inharmonic ratio'), up('adsr.release', 'and let it ring')] },
      texture: { voice: 'chimes', moves: [down('modal.damping', 'let the tubes ring'), up('filter.cutoff', 'and let the top through')] },
    },
  },
  {
    word: 'thick', opposite: 'thin',
    why: 'Thickness is more sound at once: detuned layers, a folded wave, a fuller stack.',
    sets: {
      pad: { voice: 'polysaw', moves: [up('source.detune', 'spread the stack'), up('filter.cutoff', 'and let all of it through')] },
      melody: { voice: 'pluck', moves: [up('source.detune', 'two oscillators apart'), up('filter.cutoff', 'and let all of it through')] },
      bass: { voice: 'sawbass', moves: [up('source.detune', 'two saws apart'), up('source.mix', 'both saws, evenly')] },
      // v0.0.296: a 95 ms chop is over before a detune spread can beat, and
      // more mix toward the square leaves only odd harmonics — both thinned
      // it (18.8 -> 12.6 components). More of the saw brings back the even
      // harmonics the square lacks — more sound at once — and the filter
      // lets them through.
      arp: { voice: 'muted', moves: [down('source.mix', 'all saw, every harmonic'), up('filter.cutoff', 'and let all of it through')], or: { voice: 'softPluck', moves: [up('source.fold', 'fold the wave'), up('source.mix', 'more of the second oscillator')] } },
      texture: { voice: 'colour', moves: [up('source.bandWidth', 'a wider band'), up('source.tilt', 'and less of it rolled off')] },
    },
  },
  {
    word: 'thin', opposite: 'thick',
    why: 'Thin is one voice, in tune, with the bottom taken away.',
    sets: {
      pad: { voice: 'glass', moves: [down('additive.p1', 'less fundamental'), up('filter.cutoff', 'more top')] },
      melody: { voice: 'bell', moves: [down('fm.depth', 'a purer tone'), up('filter.cutoff', 'and thinner')] },
      bass: { voice: 'pulse', moves: [down('pulse.width', 'a narrower pulse'), up('filter.cutoff', 'and more top over the bottom')] },
      arp: { voice: 'crystal', moves: [down('fm.depth', 'a purer tone'), up('filter.cutoff', 'and the bottom taken away')] },
      texture: { voice: 'colour', moves: [down('source.bandWidth', 'a narrow band'), up('source.bandCentre', 'sat high')] },
    },
  },
  {
    word: 'still', opposite: 'moving',
    why: 'Still is a sound that does not move inside itself: no sweep, no gust, no drift.',
    sets: {
      pad: { voice: 'warm', moves: [down('filter.envAmount', 'a filter that holds'), down('filter.q', 'no ring')] },
      melody: { voice: 'keys', moves: [down('fm.bite', 'no bright flash'), down('filter.q', 'no ring')] },
      bass: { voice: 'sub', moves: [down('filter.q', 'no ring at the cutoff'), down('source.mix', 'one sine')] },
      arp: { voice: 'softPluck', moves: [down('filter.envAmount', 'no wah'), down('filter.q', 'no ring')] },
      texture: { voice: 'colour', moves: [down('source.gust', 'no gusts'), down('source.burst', 'no droplets')] },
    },
  },
  {
    word: 'moving', opposite: 'still',
    why: 'Moving is a sound that changes as it sounds: a filter opening, a band sweeping, gusts.',
    sets: {
      pad: { voice: 'warm', moves: [down('adsr.attack', 'a filter that opens inside the note'), up('filter.q', 'and rings as it opens')] },
      melody: { voice: 'keys', moves: [down('fm.bite', 'a bright flash that fades fast'), up('fm.depth', 'and drive it harder')] },
      bass: { voice: 'acid', moves: [down('filter.cutoff', 'start the filter low, so each note opens it further'), up('filter.q', 'and squelches')] },
      arp: { voice: 'softPluck', moves: [down('filter.cutoff', 'a wah that starts closed'), up('filter.q', 'and rings')] },
      texture: { voice: 'colour', moves: [up('source.sweepDepth', 'a band that sweeps'), up('source.gust', 'and gusts')] },
    },
  },
]);

/** The word pairs, for a picker: [['bright', 'dark'], ...] in table order. */
export function wordPairs() {
  const seen = new Set();
  const pairs = [];
  for (const entry of SOUND_WORDS) {
    if (seen.has(entry.word) || seen.has(entry.opposite)) continue;
    seen.add(entry.word);
    seen.add(entry.opposite);
    pairs.push([entry.word, entry.opposite]);
  }
  return pairs;
}

/**
 * What the table says for these words on this voice set: the starting voice
 * the most words agree on, and every move the chosen words ask for on it (a
 * word whose voice was not chosen still contributes the moves that exist on
 * the chosen voice's dials — that is what `exposes` is for). `exposes(voice,
 * field)` is the caller's knowledge of which dials a voice has; without it,
 * every move is offered. `offered(voice)` is false for a retired voice, whose
 * row gives way to its `or`, or to nothing.
 */
export function findSound(words, voiceSet, { exposes = null, offered = () => true } = {}) {
  const chosen = [...new Set((Array.isArray(words) ? words : []).map((w) => String(w).toLowerCase()))];
  const applicable = chosen.map((word) => {
    const entry = SOUND_WORDS.find((e) => e.word === word);
    const own = entry?.sets?.[voiceSet];
    const row = [own, own?.or].find((r) => r && offered(r.voice));
    return row && { ...row, word, why: entry.why };
  }).filter(Boolean);
  if (!applicable.length) {
    return { voice: null, moves: [], why: chosen.length ? `Nothing here is honestly ${chosen.join(' and ')} on this track.` : 'Pick a word or two.', words: chosen };
  }
  const votes = new Map();
  for (const entry of applicable) {
    const { voice } = entry;
    votes.set(voice, (votes.get(voice) || 0) + 1);
  }
  // The voice most words agree on; a tie goes to the first word picked.
  let { voice } = applicable[0];
  for (const [candidate, count] of votes) if (count > votes.get(voice)) voice = candidate;
  const moves = [];
  for (const entry of applicable) {
    for (const move of entry.moves) {
      if (exposes && !exposes(voice, move.field)) continue;
      if (moves.some((m) => m.field === move.field)) continue;
      moves.push({ ...move, word: entry.word });
    }
  }
  const why = applicable.map((entry) => entry.why).join(' ');
  return { voice, moves, why, words: chosen };
}

/**
 * Apply a move to a value inside a domain: a third of the way towards the
 * end the direction names, never past it. A span moves both ends.
 */
export function moveValue(value, direction, [lo, hi]) {
  const step = (v) => {
    const n = Number.isFinite(v) ? v : lo;
    return direction === 'up' ? Math.min(hi, n + (hi - n) / 3) : Math.max(lo, n - (n - lo) / 3);
  };
  if (value && typeof value === 'object' && Number.isFinite(value.min) && Number.isFinite(value.max)) {
    return { min: step(value.min), max: step(value.max) };
  }
  return step(value);
}
