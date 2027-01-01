/**
 * starting-patches.js — the plain sounds New… puts on a track. Read by the New…
 * chooser (page/new-voice.js) and nothing before it.
 */

/**
 * The starting patch per synthesis engine, and the three noise colours — what
 * New… → Synth and New… → Noise put on a track. Blank slate's init patch (his
 * 117: one oscillator, no spread, the filter open, resonance and filter
 * envelope at their floors) is the precedent; his brief for these adds "the
 * simplest voice that still sounds good: a plain open sawtooth for
 * Subtractive, not a sine". So each is one source at its plainest audible
 * setting, the filter open, an envelope that plays a held note as held and
 * lets it go without a click, and a little room — never a factory voice's
 * character.
 *
 * Every entry is a COMPLETE patch for the sections it names, so laying it over
 * a cleared voice gives exactly this sound whatever was there before. It is
 * played by a HOST: an existing voice of the track's own bank whose engine is
 * the one named and whose dials reach every field the patch sets
 * (new-voice-smoke holds that, and voices-smoke plays each one). A track with
 * no such voice has no host for it, and New… says so rather than offering a
 * door that does nothing — the kit, for one, has no oscillator voice. A host
 * that is a retired voice (retired-voices.js) offers nothing either. Additive's
 * host is a voice made for it, six sines and nothing else: Organ stab adds a
 * key click, and Glass and the Drawbar organ are each more than partials.
 *
 * The noise colours are the Coloured noise voice with its weather taken out:
 * no sweep, no gusts, no droplets, the band as wide as it goes, and the bed's
 * tilt and band centre set so its slope across 125 Hz-8 kHz measures close to
 * white (flat), pink (-3 dB per octave) and brown (-6 dB per octave) —
 * new-voice-smoke renders them and measures it. They are approximations by a
 * bandpassed pink bed, which is the only noise this voice has; nothing new is
 * synthesised for them.
 */
const PLAIN_ROOM = { reverb: 0.2, delay: 0 };
const OPEN_FILTER = { type: 'lowpass', cutoff: 12000, q: 0.7 };
const HELD = { attack: 0.01, decay: 0.3, sustain: 0.8, release: 0.3 };
const STRUCK = { attack: 0.003, decay: 0.8, sustain: 0, release: 0.05 };
const NOISE_SOURCE = {
  octave: 0, bandWidth: 4, sweepRate: 0, sweepDepth: 0, gust: 0, burst: 0, swell: 0,
};
const NOISE_BED = { attack: 1, decay: 0.01, sustain: 1, release: 1.5 };

const deepFreeze = (value) => {
  if (value && typeof value === 'object') {
    for (const inner of Object.values(value)) deepFreeze(inner);
    Object.freeze(value);
  }
  return value;
};

export const STARTING_PATCHES = deepFreeze({
  subtractive: {
    door: 'synth',
    engine: 'subtractive',
    name: 'New subtractive',
    words: 'A plain open sawtooth: one oscillator, the filter wide open.',
    hosts: { pad: 'warm', bass: 'round', melody: 'pluck', arp: 'softPluck' },
    patch: {
      source: { shape1: 2, shape2: null, mix: 0, detune: 0, octave: 0, fold: 0 },
      filter: { ...OPEN_FILTER, q: 0.1, envAmount: 0 },
      adsr: { ...HELD },
      sends: { ...PLAIN_ROOM },
    },
  },
  fm: {
    door: 'synth',
    engine: 'fm',
    name: 'New FM',
    words: 'One sine wobbling another at the same pitch: bright at the start, mellowing as it holds.',
    hosts: { melody: 'keys', arp: 'crystal', texture: 'sparkle' },
    patch: {
      source: { octave: 0 },
      fm: { ratio: 1, depth: 1, bite: 0.5 },
      filter: { ...OPEN_FILTER },
      adsr: { attack: 0.005, decay: 1.2, sustain: 0.3, release: 0.4 },
      sends: { ...PLAIN_ROOM },
    },
  },
  additive: {
    door: 'synth',
    engine: 'additive',
    name: 'New additive',
    words: 'The sawtooth again, built from its partials: each a sine at 1/n of the first.',
    hosts: { melody: 'additive' },
    patch: {
      source: { octave: 0 },
      additive: { p1: 1, p2: 1, p3: 1, p4: 1, p5: 1, p6: 1, stretch: 0 },
      filter: { ...OPEN_FILTER },
      adsr: { ...HELD },
      sends: { ...PLAIN_ROOM },
    },
  },
  modal: {
    door: 'synth',
    engine: 'physical',
    name: 'New modal',
    words: 'A wooden bar struck by an even mallet, ringing at its own overtones.',
    hosts: { arp: 'marimba', texture: 'chimes' },
    patch: {
      source: { octave: 0 },
      modal: { material: 'wood', hardness: 1, damping: 1 },
      filter: { ...OPEN_FILTER },
      adsr: { ...STRUCK },
      sends: { ...PLAIN_ROOM },
    },
  },
  white: {
    door: 'noise',
    engine: 'noise',
    name: 'White noise',
    words: 'Flat: as much at the top as the bottom, a radio between stations.',
    hosts: { texture: 'colour' },
    patch: {
      source: { ...NOISE_SOURCE, tilt: 0.35, bandCentre: 4000 },
      filter: { ...OPEN_FILTER },
      adsr: { ...NOISE_BED },
      sends: { reverb: 0.3, delay: 0 },
    },
  },
  pink: {
    door: 'noise',
    engine: 'noise',
    name: 'Pink noise',
    words: 'Softer at the top: steady rain, a waterfall.',
    hosts: { texture: 'colour' },
    patch: {
      source: { ...NOISE_SOURCE, tilt: 0, bandCentre: 1000 },
      filter: { ...OPEN_FILTER },
      adsr: { ...NOISE_BED },
      sends: { reverb: 0.3, delay: 0 },
    },
  },
  brown: {
    door: 'noise',
    engine: 'noise',
    name: 'Brown noise',
    words: 'Mostly low: a rumble, like distant traffic or surf heard from indoors.',
    hosts: { texture: 'colour' },
    patch: {
      source: { ...NOISE_SOURCE, tilt: -0.3, bandCentre: 450 },
      filter: { ...OPEN_FILTER },
      adsr: { ...NOISE_BED },
      sends: { reverb: 0.3, delay: 0 },
    },
  },
});

/**
 * The voice of `voices` that plays a starting patch on this voice set, and the
 * patch itself (a fresh copy), or null when the set has no host for it.
 */
export function startingPatchFor(voices, voiceSet, id) {
  const entry = Object.prototype.hasOwnProperty.call(STARTING_PATCHES, id) ? STARTING_PATCHES[id] : null;
  const voice = entry ? entry.hosts[voiceSet] : null;
  if (!voice || !voices[voiceSet]?.[voice]) return null;
  return { voice, patch: structuredClone(entry.patch) };
}
