/** The Damping dial as seconds: how long a plucked string's fundamental takes to fall 60 dB. */
export const pluckT60 = (damping) => 8 * Math.pow(0.2 / 8, Math.min(Math.max(Number.isFinite(damping) ? damping : 0.4, 0), 1));
