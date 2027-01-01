import { canonical } from '../../src/scripts/keepsakes.js';
import { VOICES } from '../../src/scripts/engine-voices.js';

/**
 * What a booted page would play, as one comparable text: the engine's own
 * params without the random seed, and without the reverb tail, which is the
 * device's power tier's to cap and not the link's. A voice rule that only spells
 * out the engine's own drift (Synthdrive's melody, 27.0 beta 35) is left out too:
 * tests/retired-voices-smoke.mjs holds that it plays the same voices and notes.
 */
export function soundOf(win) {
  const { seed: _seed, reverbTail: _tail, ...rest } = win.__ambi4Engine.getParams();
  const tracks = Object.fromEntries(Object.entries(rest.tracks).map(([id, { voiceRule, ...track }]) => {
    const drift = Object.keys(VOICES[id] || {}).filter((voice) => !VOICES[id][voice].optIn).map((voice) => ({ id: voice, weight: 1 }));
    const own = voiceRule && canonical(voiceRule) !== canonical({ chance: null, when: 'bar', order: 'other', pool: drift });
    return [id, own ? { ...track, voiceRule } : track];
  }));
  return canonical({ ...rest, tracks });
}
