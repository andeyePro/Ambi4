/**
 * Older instruments, by voice set: never offered and never drawn, but played
 * and named wherever a link, a saved piece, a preset or a genre already has
 * one. To retire a voice, add `id: 'its replacement'` here, or `id: null` when
 * nothing stands in for it; nothing else needs to change. A genre that drifts
 * onto one keeps doing so by naming it in that track's voice rule pool
 * (synthwave.json's melody). The tooltip of a
 * track still on one names the replacement (tests/retired-voices-smoke.mjs
 * and tests/retired-voices-page.mjs).
 */
export const RETIRED_VOICES = {
  pad: { electric: null },
  bass: { upright: 'double' },
  melody: { stab: null, tines: 'epiano', electric: null },
  arp: { electric: null },
};

export const isRetiredVoice = (voiceSet, id) => Object.hasOwn(RETIRED_VOICES[voiceSet] || {}, id);
