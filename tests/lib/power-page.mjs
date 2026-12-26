/**
 * The BUILT page on the virtual clock of power-rig.mjs: boots it once, and
 * measures what `seconds` of it cost in a given state (in view, tab hidden,
 * displays folded away, paused, stopped).
 *
 * window() returns per-second rates and the counts alive at its end. The
 * lists `canvas` and `dom` say WHO: canvas calls by canvas id, DOM writes by
 * the id of the nearest identified ancestor.
 */
import { createClock, createAudioRig, seededRandom } from './power-rig.mjs';

export async function bootPowerPage({ seed = 0x0badf00d, reducedMotion = false } = {}) {
  const { boot } = await import('./page-harness.mjs');
  // After the harness's own import: it installs its Math.random as it loads.
  Math.random = seededRandom(seed);
  const clock = createClock();
  const audio = createAudioRig(clock);
  clock.install();
  let hidden = false;
  let win = null;
  const canvasCalls = new Map();
  const observers = new Set();

  // The boot itself waits on the (now virtual) clock: pump it until it lands.
  let landed = false;
  const booting = boot('https://ambi4.work/', {
    label: `power-${seed}-${reducedMotion}`,
    seed(w) {
      win = w;
      w.AudioContext = audio.CountingContext;
      w.requestAnimationFrame = clock.requestAnimationFrame;
      w.cancelAnimationFrame = clock.cancelAnimationFrame;
      w.setTimeout = clock.setTimeout;
      w.setInterval = clock.setInterval;
      w.clearTimeout = clock.clear;
      w.clearInterval = clock.clear;
      w.Worker = clock.Worker;
      w.URL.createObjectURL = () => 'blob:power';
      w.URL.revokeObjectURL = () => {};
      w.matchMedia = (query) => ({
        media: query,
        matches: reducedMotion && /reduced-motion:\s*reduce/.test(query),
        addEventListener() {},
        removeEventListener() {},
      });
      Object.defineProperty(w.document, 'hidden', { configurable: true, get: () => hidden });
      Object.defineProperty(w.document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
      const contexts = new WeakMap();
      w.HTMLCanvasElement.prototype.getContext = function getContext() {
        let ctx = contexts.get(this);
        if (!ctx) {
          const name = this.id || 'canvas';
          const gradient = { addColorStop() {} };
          const known = {
            canvas: this,
            measureText: (s) => ({ width: String(s).length * 7 }),
            createLinearGradient: () => gradient,
            createRadialGradient: () => gradient,
            createPattern: () => null,
          };
          const call = () => { canvasCalls.set(name, (canvasCalls.get(name) || 0) + 1); };
          ctx = new Proxy(known, {
            get: (t, k) => (k in t ? t[k] : call),
            set: (t, k, v) => { t[k] = v; return true; },
          });
          contexts.set(this, ctx);
        }
        return ctx;
      };
      const shown = (el) => el.isConnected && !el.closest('[hidden]');
      w.IntersectionObserver = class {
        constructor(cb) { this.cb = cb; this.seen = new Map(); observers.add(this); }
        observe(el) { this.seen.set(el, null); }
        unobserve(el) { this.seen.delete(el); }
        disconnect() { this.seen.clear(); observers.delete(this); }
        check() {
          for (const [el, was] of this.seen) {
            const now = shown(el);
            if (now === was) continue;
            this.seen.set(el, now);
            this.cb([{ target: el, isIntersecting: now }]);
          }
        }
      };
      globalThis.IntersectionObserver = w.IntersectionObserver;
      Object.defineProperty(w.HTMLElement.prototype, 'getBoundingClientRect', {
        configurable: true,
        value() { return { x: 0, y: 0, left: 0, top: 0, width: 800, height: 300, right: 800, bottom: 300 }; },
      });
    },
  }).finally(() => { landed = true; });
  clock.setHidden(() => hidden);
  const lookAround = () => { for (const o of [...observers]) o.check(); };
  while (!landed) await clock.advance(20);
  const { failed } = await booting;
  if (failed) throw new Error(`the page did not boot: ${failed}`);

  const doc = win.document;
  const writes = new Map();
  let same = 0;
  const watcher = new win.MutationObserver((records) => {
    for (const r of records) {
      if (r.type === 'attributes' && r.target.getAttribute(r.attributeName) === r.oldValue) same += 1;
      const el = r.target.nodeType === 1 ? r.target : r.target.parentElement;
      const at = el?.closest?.('[id]');
      const key = `${at ? at.id : '?'}${r.type === 'attributes' ? `@${r.attributeName}` : ''}`;
      writes.set(key, (writes.get(key) || 0) + 1);
    }
  });
  watcher.observe(doc.documentElement, {
    subtree: true, childList: true, attributes: true, characterData: true, attributeOldValue: true,
  });

  const page = {
    win, doc, clock, audio,
    engine: win.__ambi4Engine,
    governor: win.__ambi4Governor,
    async setHidden(value) {
      hidden = value;
      doc.dispatchEvent(new win.Event('visibilitychange'));
      await clock.advance(1);
    },
    async settle(seconds = 2) { lookAround(); await clock.advance(seconds * 1000); lookAround(); },
    /** `act`, if given, is something done to the page as the window opens. */
    async window(seconds = 20, act = null) {
      lookAround();
      await clock.advance(50);
      const c0 = { ...clock.counts };
      const p0 = audio.paramEvents;
      const n0 = audio.madeTotal;
      canvasCalls.clear();
      writes.clear();
      same = 0;
      act?.();
      await clock.advance(seconds * 1000);
      const per = (a, b) => Math.round(((a - b) / seconds) * 10) / 10;
      const sum = (m) => [...m.values()].reduce((a, b) => a + b, 0);
      const top = (m) => Object.fromEntries([...m].sort((a, b) => b[1] - a[1]).slice(0, 8)
        .map(([k, v]) => [k, Math.round((v / seconds) * 10) / 10]));
      return {
        schedulerWakes: per(clock.counts.workerWakes, c0.workerWakes),
        timerWakes: per(clock.counts.timerFires, c0.timerFires),
        framesAsked: per(clock.counts.frameRequests, c0.frameRequests),
        framesWoken: per(clock.counts.framesWoken, c0.framesWoken),
        canvasCalls: per(sum(canvasCalls), 0),
        domWrites: per(sum(writes), 0),
        domWritesSame: per(same, 0),
        paramEvents: per(audio.paramEvents, p0),
        nodesMade: per(audio.madeTotal, n0),
        intervals: clock.liveIntervals,
        timers: clock.liveTimers,
        workers: clock.liveWorkers,
        ...audio.alive(),
        canvas: top(canvasCalls),
        dom: top(writes),
      };
    },
  };
  return page;
}
