/**
 * A stand-in for the engine's ticker Worker, so a suite ticks the scheduler BY
 * HAND, once per mock-clock step, instead of racing the engine's real 25 ms
 * interval against a mock clock (texture-grid-smoke's pattern, 2026-10-30).
 *
 * On real timers a loaded machine starves the interval, the mock clock runs
 * past the scheduler by more than RESYNC_GAP, the engine resyncs its bar grid,
 * and whatever the suite counted moves. Ticked by hand, the outcome is a
 * function of the clock steps alone; tests/fixtures/timer-chaos.mjs is how
 * that is shown without loading the machine.
 *
 *   import { installHandTicker } from './fixtures/hand-ticker.mjs';
 *   const handTicker = installHandTicker();   // before any engine.start()
 *   ...
 *   ctx.currentTime += step;
 *   await handTicker.tick();                   // one scheduler pass, then yield
 *
 * The engine takes the Worker path only where Worker, Blob and
 * URL.createObjectURL exist (Node 22 has the last two). `size` is the number
 * of live hand tickers: assert it after a start() so a suite cannot drift
 * back onto real timers unnoticed (tick() itself refuses if none was ever made).
 */

const tickers = new Set();
let made = 0;

export function installHandTicker() {
  globalThis.Worker = class HandTickerWorker {
    constructor() { this.onmessage = null; tickers.add(this); made += 1; }
    postMessage() {}
    terminate() { tickers.delete(this); }
  };
  return {
    get size() { return tickers.size; },
    /** One scheduler pass for every live engine, then let promises settle. */
    async tick() {
      if (!made) throw new Error('hand-ticker: no engine has taken it, so this suite is on real timers');
      for (const ticker of [...tickers]) ticker.onmessage?.({ data: 0 });
      await new Promise((resolve) => setImmediate(resolve));
    },
  };
}
