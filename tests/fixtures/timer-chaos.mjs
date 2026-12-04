/**
 * Timer chaos: a preload that makes real timers behave the way a loaded
 * machine makes them behave, deterministically, with no CPU burned.
 *
 *   node --import ./tests/fixtures/timer-chaos.mjs tests/vary-migration-smoke.mjs
 *   TIMER_CHAOS_SEED=7 node --import ./tests/fixtures/timer-chaos.mjs tests/<suite>.mjs
 *
 * - setInterval: each due callback is DROPPED with probability 0.7, so a
 *   ticker misses runs of intervals, as a starved event loop makes it.
 * - setTimeout: each delay is stretched by 0-20 ms.
 * - setImmediate: each callback is held 0-3 ms by a synchronous spin before
 *   it runs, so wall-clock time passes between any two yields.
 *
 * A suite whose outcome depends on how real timers interleave with its mock
 * clock goes red under this (vary-migration-smoke did, every seed tried, before 2026-12-04);
 * one driven by a hand ticker does not notice. Not a suite (it lives under
 * fixtures/, which tests/all.mjs does not walk).
 */

let seed = Number(process.env.TIMER_CHAOS_SEED) || 20261204;
const rng = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
const spin = (ms) => { const end = performance.now() + ms; while (performance.now() < end) { /* held */ } };

const realSetInterval = globalThis.setInterval;
const realSetTimeout = globalThis.setTimeout;
const realSetImmediate = globalThis.setImmediate;

globalThis.setInterval = function chaosInterval(fn, ms, ...args) {
  return realSetInterval(function dropped(...a) { if (rng() >= 0.7) fn(...a); }, ms, ...args);
};
globalThis.setTimeout = function chaosTimeout(fn, ms = 0, ...args) {
  return realSetTimeout(fn, ms + rng() * 20, ...args);
};
globalThis.setImmediate = function chaosImmediate(fn, ...args) {
  return realSetImmediate((...a) => { spin(rng() * 3); fn(...a); }, ...args);
};
