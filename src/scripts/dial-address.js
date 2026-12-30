/**
 * dial-address.js: the ONE spelling of a dial's address, and of a modulation
 * source, on every wire Ambi4 writes (open question 1, option a; open
 * question 2, option a; docs/dial-control-plane-plan.md § D7).
 *
 *   address      <owner>.<dial>          pad.level
 *                                        melody.patch.keys.filter.cutoff
 *                                        @global.complexity   (piece-wide)
 *   source       <module>.<number>       lfo.1  macro.1
 *                param.<address>         param.@global.complexity
 *                                        (another dial, read as a source)
 *
 * One separator, the dot. The FIRST dot ends the owner: a track id never holds
 * a dot (USER_TRACK_ID), so an address always splits one way. The dial half is
 * the engine's walk parameter verbatim, dots and all.
 *
 * Until this module an address on the wire was the engine's internal walk key,
 * with a colon after the owner (`pad:level`). Links, presets and stored setups
 * carrying that spelling never expire, so it is READ for ever and never
 * written: toAddress() takes either and answers the dotted one. The engine's
 * own maps keep the walk key, because a seeded walk's path is a hash of it
 * (seededWalkDraw) and respelling it would change what a stored piece plays.
 *
 * Pure strings: no DOM, no audio, no engine import.
 */

import { RESERVED_TOKENS } from './param-registry.js';

/** The owner of the piece-wide dials. */
export const GLOBAL_OWNER = '@global';

const OWNER = '[@A-Za-z][A-Za-z0-9_-]{0,31}';
const DIAL = '[A-Za-z0-9_.-]{1,64}';
const ADDRESS = new RegExp(`^(${OWNER})\\.(${DIAL})$`);
const LEGACY_WALK_KEY = new RegExp(`^(${OWNER}):(${DIAL})$`);

/** `lfo.1` and its kind name a SOURCE. No dial's name starts with a digit, so
 * nothing real is lost by refusing one as a dial's address. */
const MODULE_ADDRESS = new RegExp(
  `^(?:${[...RESERVED_TOKENS.modulationSources, ...RESERVED_TOKENS.utilityModules].join('|')})\\.\\d`,
);

/** The word before the address of a dial read as a source. */
export const PARAM_SOURCE = 'param';
const PARAM_PREFIX = `${PARAM_SOURCE}.`;

/** { owner, dial } of an address in either spelling, or null for anything else. */
export function splitAddress(value) {
  if (typeof value !== 'string') return null;
  const match = LEGACY_WALK_KEY.exec(value) || (MODULE_ADDRESS.test(value) ? null : ADDRESS.exec(value));
  return match ? { owner: match[1], dial: match[2] } : null;
}

/** The dotted address of either spelling, or null when it is not an address. */
export function toAddress(value) {
  const parts = splitAddress(value);
  return parts ? `${parts.owner}.${parts.dial}` : null;
}

/** The engine's internal walk key (`owner:dial`) for either spelling, or null. */
export function toWalkKey(value) {
  const parts = splitAddress(value);
  return parts ? `${parts.owner}:${parts.dial}` : null;
}

/** The address a `param.` source reads, or null when it is not one. */
export function paramSourceAddress(source) {
  if (typeof source !== 'string' || !source.startsWith(PARAM_PREFIX)) return null;
  const address = source.slice(PARAM_PREFIX.length);
  // Never shipped with a colon, so there is no old spelling to read here.
  return address.includes(':') ? null : toAddress(address);
}

/** The source that reads the dial at `address`. */
export function paramSource(address) {
  const dotted = toAddress(address);
  return dotted ? PARAM_PREFIX + dotted : null;
}

/**
 * Would `source` driving `destination` close a loop through `edges`? Only a
 * dial read as a source can: an LFO or a macro is driven by nothing. `edges`
 * hold dotted addresses, one per destination; an edge already on `destination`
 * is the one being replaced, so the walk back from the source stops there.
 */
export function closesLoop(edges, source, destination) {
  const drivenBy = new Map(edges.map((edge) => [edge.destination, edge.source]));
  const seen = new Set();
  let at = paramSourceAddress(source);
  while (at && !seen.has(at)) {
    if (at === destination) return true;
    seen.add(at);
    at = paramSourceAddress(drivenBy.get(at));
  }
  return false;
}
