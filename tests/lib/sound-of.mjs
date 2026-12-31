import { canonical } from '../../src/scripts/keepsakes.js';

/**
 * What a booted page would play, as one comparable text: the engine's own
 * params without the random seed, and without the reverb tail, which is the
 * device's power tier's to cap and not the link's.
 */
export function soundOf(win) {
  const { seed: _seed, reverbTail: _tail, ...rest } = win.__ambi4Engine.getParams();
  return canonical(rest);
}
