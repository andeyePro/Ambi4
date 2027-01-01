/**
 * Smoke test for src/scripts/knob.js + src/scripts/scope.js — run with:
 *   node tests/knobscope-smoke.mjs
 *
 * Drives createKnob() against a mock DOM (document/createElementNS/events)
 * and renderPatchWave()/renderPatchWaveComposite()/attachLiveScope()/
 * attachMultiScope() against a mock 2d canvas context, mock
 * OfflineAudioContext, mock engine, and mock rAF — proving the aria
 * contract, silent set(), key/drag/dblclick interaction, destroy
 * idempotence, the offline audio-graph build (morphed PeriodicWave
 * coefficients + filter config), the math-model fallback (including the
 * v19 roadmap "Offline waveform rule": range-mode dial midpoints,
 * source.pitch overriding octave, and the deterministic noise-burst
 * fallback for percussion/noise voices), per-canvas render coalescing (both
 * renderPatchWave's queue and renderPatchWaveComposite's token-based
 * supersede), live-scope subscribe/unsubscribe, multi-scope per-track
 * traces/colours/gain/legend/perf discipline, and the multi-scope DOM legend
 * (opts.legendContainer/onSelectionChange: click-toggle, dblclick-solo +
 * restore, mock setTimeout/clearTimeout for the click/dblclick
 * disambiguation delay) — including bare-Node import safety for both
 * modules.
 */

import assert from 'node:assert/strict';

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

// --------------------------------------------------------------------------
// Mock DOM (for knob.js)
// --------------------------------------------------------------------------

function mockElement(tag) {
  const listeners = new Map(); // type -> Set<fn>
  let textContentValue = '';
  const el = {
    tagName: tag,
    children: [],
    attributes: {},
    style: {},
    className: '',
    parentNode: null,
    setAttribute(k, v) { this.attributes[k] = String(v); },
    getAttribute(k) { return k in this.attributes ? this.attributes[k] : null; },
    appendChild(child) {
      child.parentNode = this;
      this.children.push(child);
      return child;
    },
    removeChild(child) {
      const i = this.children.indexOf(child);
      if (i >= 0) this.children.splice(i, 1);
      child.parentNode = null;
    },
    remove() { if (this.parentNode) this.parentNode.removeChild(this); },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) { listeners.get(type)?.delete(fn); },
    listenerCount(type) { return listeners.get(type)?.size || 0; },
    dispatch(type, evt = {}) {
      for (const fn of [...(listeners.get(type) || [])]) {
        fn({ type, preventDefault() {}, stopPropagation() {}, ...evt });
      }
    },
    setPointerCapture() {},
    releasePointerCapture() {},
    focus() {},
  };
  // Real elements' `.textContent` setter clears every child (including text
  // nodes) before the new string becomes the sole content — knob.js's v12
  // glyph readout relies on that (setValueText re-renders from scratch each
  // call). A plain stored field wouldn't replicate the "clears children"
  // half of that contract, so this is a real accessor.
  Object.defineProperty(el, 'textContent', {
    get() {
      if (this.children.length) {
        return this.children.map((c) => (c.nodeType === 3 ? c.textContent : c.textContent || '')).join('');
      }
      return textContentValue;
    },
    set(v) {
      this.children.length = 0;
      textContentValue = String(v);
    },
  });
  return el;
}

function mockTextNode(text) {
  return { nodeType: 3, textContent: String(text) };
}

const docListeners = new Map(); // document-level (visibilitychange etc.)
const mockDocument = {
  hidden: false,
  createElement: (tag) => mockElement(tag),
  createElementNS: (_ns, tag) => mockElement(tag),
  createTextNode: (text) => mockTextNode(text),
  addEventListener(type, fn) {
    if (!docListeners.has(type)) docListeners.set(type, new Set());
    docListeners.get(type).add(fn);
  },
  removeEventListener(type, fn) { docListeners.get(type)?.delete(fn); },
};

// --------------------------------------------------------------------------
// Mock 2d canvas (for scope.js)
// --------------------------------------------------------------------------

// Matches scope.js's private FALLBACK_TRACE (getComputedStyle is undefined in
// bare Node, so drawScope always falls back to this amber literal here).
const TRACE_COLOR = '#f5b642';

// `propWrites`, if passed, collects every property NAME assigned on the 2d
// context (not just method calls) so tests can assert e.g. 'shadowBlur' is
// never touched during a normal frame.
function makeCtx2d(calls, propWrites) {
  const record = (name) => { calls[name] = (calls[name] || 0) + 1; };
  // Every moveTo/lineTo issued while strokeStyle is the trace colour is the
  // actual waveform path (grid lines stroke in the grid colour); tests reset
  // this between frames to inspect one frame's drawn Y-span in isolation.
  // `pointsByColor` is the generalised form for multi-scope tests, keyed by
  // whatever strokeStyle was active — lets a test tell N distinct trace
  // colours apart from each other and from the grid colour.
  const base = {
    clearRect() { record('clearRect'); },
    fillRect(x, y, w, h) {
      record('fillRect');
      (calls.fillRects ||= []).push({ x, y, w, h, style: this.fillStyle });
    },
    beginPath() {},
    moveTo(x, y) {
      if (this.strokeStyle === TRACE_COLOR) {
        (calls.tracePoints ||= []).push(y);
        (calls.tracePointsXY ||= []).push({ x, y });
      }
      ((calls.pointsByColor ||= {})[this.strokeStyle] ||= []).push(y);
    },
    lineTo(x, y) {
      record('lineTo');
      calls.lastLineY = y;
      if (this.strokeStyle === TRACE_COLOR) {
        (calls.tracePoints ||= []).push(y);
        (calls.tracePointsXY ||= []).push({ x, y });
      }
      ((calls.pointsByColor ||= {})[this.strokeStyle] ||= []).push(y);
    },
    stroke() {
      record('stroke');
      const by = (calls.strokesByColor ||= {});
      by[this.strokeStyle] = (by[this.strokeStyle] || 0) + 1;
    },
    fill() { record('fill'); },
    setTransform() {},
    measureText(text) { return { width: String(text).length * 6 }; },
    fillText(text) { record('fillText'); (calls.fillTexts ||= []).push(text); },
  };
  if (!propWrites) {
    return {
      ...base,
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      lineJoin: '',
      lineCap: '',
      shadowColor: '',
      shadowBlur: 0,
      font: '',
      textAlign: '',
      textBaseline: '',
    };
  }
  return new Proxy(base, {
    set(target, prop, value) {
      propWrites.add(prop);
      target[prop] = value;
      return true;
    },
  });
}

function makeCanvas(calls, opts = {}) {
  let ctx = null;
  return {
    width: 600,
    height: 300,
    clientWidth: 600,
    clientHeight: 300,
    getContext(kind) {
      if (kind !== '2d') return null;
      if (!ctx) ctx = makeCtx2d(calls, opts.propWrites);
      return ctx;
    },
    getBoundingClientRect() {
      return { width: 600, height: 300 };
    },
  };
}

// --------------------------------------------------------------------------
// Mock OfflineAudioContext
// --------------------------------------------------------------------------

function makeBuffer(length, sampleRate) {
  const data = new Float32Array(length);
  for (let i = 0; i < length; i++) data[i] = Math.sin((2 * Math.PI * i) / 200) * 0.5;
  return { length, sampleRate, getChannelData: () => data };
}

function makeOfflineClass({ manual = false, ctors, pending }) {
  const makeParam = (v = 0) => ({ value: v });
  return class MockOfflineAudioContext {
    constructor(channels, length, sampleRate) {
      this.channels = channels;
      this.length = length;
      this.sampleRate = sampleRate;
      this.destination = {};
      this.oscillators = [];
      this.gains = [];
      this.filters = [];
      ctors.push(this);
    }
    createPeriodicWave(real, imag, opts) {
      return { real, imag, opts };
    }
    createOscillator() {
      const osc = {
        type: 'sine',
        frequency: makeParam(),
        detune: makeParam(),
        wave: null,
        started: false,
        setPeriodicWave(w) { this.wave = w; },
        connect() {},
        start() { this.started = true; },
      };
      this.oscillators.push(osc);
      return osc;
    }
    createGain() {
      const gain = { gain: makeParam(1), connect() {} };
      this.gains.push(gain);
      return gain;
    }
    createBiquadFilter() {
      const filter = { type: 'lowpass', frequency: makeParam(), Q: makeParam(), connect() {} };
      this.filters.push(filter);
      return filter;
    }
    startRendering() {
      if (!manual) return Promise.resolve(makeBuffer(this.length, this.sampleRate));
      return new Promise((resolve) => {
        pending.push(() => resolve(makeBuffer(this.length, this.sampleRate)));
      });
    }
  };
}

// --------------------------------------------------------------------------
// Knob tests
// --------------------------------------------------------------------------

let createKnob;
let scope;

test('knob: imports cleanly in bare Node (no document) and degrades inert', async () => {
  assert.equal(typeof globalThis.document, 'undefined');
  const mod = await import('../src/scripts/knob.js');
  createKnob = mod.createKnob;
  assert.equal(typeof createKnob, 'function');
  assert.equal(typeof mod.default, 'function');
  // No DOM at call time → inert handle rather than a throw.
  const inert = createKnob(null, { label: 'x', min: 0, max: 1, value: 0.5 });
  assert.equal(inert.el, null);
  inert.set(1);
  inert.destroy();
});

test('scope: imports cleanly in bare Node', async () => {
  scope = await import('../src/scripts/scope.js');
  assert.equal(typeof scope.renderPatchWave, 'function');
  assert.equal(typeof scope.attachLiveScope, 'function');
  // From here on the tests want a document mock.
  globalThis.document = mockDocument;
});

function makeTestKnob(overrides = {}) {
  const container = mockElement('div');
  const inputs = [];
  const knob = createKnob(container, {
    label: 'Cutoff',
    min: 0,
    max: 10,
    value: 5,
    step: 1,
    onInput: (v) => inputs.push(v),
    ...overrides,
  });
  return { container, knob, inputs };
}

test('knob: aria slider contract on the face, inside a named group', () => {
  const { container, knob } = makeTestKnob();
  const el = knob.el;
  assert.equal(container.children[0], el);
  assert.equal(el.getAttribute('role'), 'group');
  assert.equal(el.children[0].getAttribute('role'), 'slider');
  assert.equal(el.children[0].getAttribute('tabindex'), '0');
  assert.equal(el.getAttribute('aria-label'), 'Cutoff');
  assert.equal(el.children[0].getAttribute('aria-valuemin'), '0');
  assert.equal(el.children[0].getAttribute('aria-valuemax'), '10');
  assert.equal(el.children[0].getAttribute('aria-valuenow'), '5');
  assert.equal(el.children[0].getAttribute('aria-valuetext'), '5');
  knob.destroy();
});

test('knob: set() updates value + aria silently (no onInput)', () => {
  const { knob, inputs } = makeTestKnob();
  knob.set(3);
  assert.equal(knob.el.children[0].getAttribute('aria-valuenow'), '3');
  assert.equal(knob.el.children[0].getAttribute('aria-valuetext'), '3');
  assert.deepEqual(inputs, []);
  knob.set(99); // clamps
  assert.equal(knob.el.children[0].getAttribute('aria-valuenow'), '10');
  assert.deepEqual(inputs, []);
  knob.destroy();
});

test('knob: keyboard events fire onInput per change and clamp at ends', () => {
  const { knob, inputs } = makeTestKnob();
  const el = knob.el;
  el.dispatch('keydown', { key: 'ArrowUp' });     // 5 → 6
  el.dispatch('keydown', { key: 'PageUp' });      // 6 → 16 → clamps 10
  el.dispatch('keydown', { key: 'ArrowUp' });     // at max: no change, no onInput
  el.dispatch('keydown', { key: 'Home' });        // → 0
  el.dispatch('keydown', { key: 'ArrowDown' });   // at min: no change
  el.dispatch('keydown', { key: 'End' });         // → 10
  el.dispatch('keydown', { key: 'PageDown' });    // 10 → 0
  el.dispatch('keydown', { key: 'z' });           // unhandled key: ignored
  assert.deepEqual(inputs, [6, 10, 0, 10, 0]);
  assert.equal(el.children[0].getAttribute('aria-valuenow'), '0');
  knob.destroy();
});

test('knob: pointer drag and wheel adjust the value', () => {
  const { knob, inputs } = makeTestKnob({ step: undefined });
  const el = knob.el;
  el.dispatch('pointerdown', { button: 0, pointerId: 1, clientY: 200 });
  el.dispatch('pointermove', { clientY: 180 }); // 20 px up = +1 of a 0–10 range
  el.dispatch('pointerup', { pointerId: 1 });
  assert.equal(inputs.length, 1);
  assert.ok(Math.abs(inputs[0] - 6) < 1e-9, `expected ~6, got ${inputs[0]}`);
  el.dispatch('wheel', { deltaY: -3 }); // one small step up
  assert.equal(inputs.length, 2);
  assert.ok(inputs[1] > inputs[0]);
  knob.destroy();
});

test('knob: reset returns to the INITIAL value and fires onInput', () => {
  // v0.0.56: double-click is gone — a reset is a tap on the centre hub, or
  // Backspace/Delete from the keyboard. The semantics below are unchanged.
  const { knob, inputs } = makeTestKnob();
  knob.el.dispatch('keydown', { key: 'End' }); // → 10
  knob.el.dispatch('keydown', { key: 'Backspace' });
  assert.equal(knob.el.children[0].getAttribute('aria-valuenow'), '5');
  assert.deepEqual(inputs, [10, 5]);
  knob.el.dispatch('keydown', { key: 'Backspace' }); // already at initial: no extra onInput
  assert.deepEqual(inputs, [10, 5]);
  knob.destroy();
});

test('knob: destroy removes the node + listeners and is idempotent', () => {
  const { container, knob } = makeTestKnob();
  const el = knob.el;
  assert.equal(container.children.length, 1);
  assert.ok(el.listenerCount('keydown') > 0);
  knob.destroy();
  assert.equal(container.children.length, 0);
  assert.equal(el.listenerCount('keydown'), 0);
  assert.equal(el.listenerCount('pointerdown'), 0);
  assert.equal(el.listenerCount('wheel'), 0);
  knob.destroy(); // repeat destroy must be a no-op, not a throw
});

// --------------------------------------------------------------------------
// Knob tests — v7 dual min/max range mode
// --------------------------------------------------------------------------

// A click = pointerdown + pointerup at (nearly) the same spot, fast.
function clickKnob(el, x = 50, y = 50) {
  el.dispatch('pointerdown', { button: 0, pointerId: 1, clientX: x, clientY: y });
  el.dispatch('pointerup', { pointerId: 1, clientX: x, clientY: y });
}

test('knob v7: number-only knob ignores clicks as mode toggles', () => {
  const { knob, inputs } = makeTestKnob(); // no allowRange
  clickKnob(knob.el);
  assert.equal(knob.el.children[0].getAttribute('aria-valuetext'), '5', 'must stay in single mode');
  assert.equal(knob.el.children[0].getAttribute('aria-valuenow'), '5');
  assert.deepEqual(inputs, [], 'a click on a number-only knob must not emit');
  knob.destroy();
});

test('knob v0.0.56: a tap no longer toggles range mode', () => {
  // The click-to-toggle gesture is deleted. A span is opened by a horizontal
  // drag (or Shift+Right), and an ordinary tap on the face does nothing at
  // all — the owner's ruling that a control must not do two different things
  // depending on how a press is timed.
  const { knob, inputs } = makeTestKnob({ allowRange: true });
  const el = knob.el;
  clickKnob(el);
  assert.deepEqual(inputs, [], 'a tap must not emit');
  assert.equal(el.children[0].getAttribute('aria-valuetext'), '5', 'a tap must not open a span');
  knob.destroy();
});

test('knob v7: {min,max} initial value renders range mode', () => {
  const { knob, inputs } = makeTestKnob({ allowRange: true, value: { min: 2, max: 8 } });
  const el = knob.el;
  assert.equal(el.children[0].getAttribute('aria-valuenow'), '2');
  assert.equal(el.children[0].getAttribute('aria-valuetext'), 'from 2 to 8, drifting');
  assert.equal(el.children[1].textContent, '2 – 8', 'readout shows "min – max"');
  assert.deepEqual(inputs, []);
  knob.destroy();
});

test('knob v7: plain arrows move min, Shift-arrows move max', () => {
  const { knob, inputs } = makeTestKnob({ allowRange: true, value: { min: 4, max: 6 } });
  const el = knob.el;
  el.dispatch('keydown', { key: 'ArrowUp' });                 // min 4 → 5
  el.dispatch('keydown', { key: 'ArrowUp', shiftKey: true }); // max 6 → 7
  assert.deepEqual(inputs, [{ min: 5, max: 6 }, { min: 5, max: 7 }]);
  el.dispatch('keydown', { key: 'ArrowUp' }); // min 5 → 6
  el.dispatch('keydown', { key: 'ArrowUp' }); // min 6 → 7 (meets max exactly, no push needed)
  assert.deepEqual(inputs.slice(2), [{ min: 6, max: 7 }, { min: 7, max: 7 }]);
  el.dispatch('keydown', { key: 'ArrowDown' });                 // min 7 → 6
  el.dispatch('keydown', { key: 'ArrowDown', shiftKey: true }); // max 7 → 6
  assert.deepEqual(inputs.slice(4), [{ min: 6, max: 7 }, { min: 6, max: 6 }]);
  assert.equal(el.children[0].getAttribute('aria-valuetext'), '6, both ends the same');
  knob.destroy();
});

test('knob v16: keyed push-through — min past max carries max up, max past min carries min down', () => {
  const { knob, inputs } = makeTestKnob({ allowRange: true, value: { min: 4, max: 6 } });
  const el = knob.el;
  el.dispatch('keydown', { key: 'ArrowUp' }); // min 4 → 5 (max stays 6)
  el.dispatch('keydown', { key: 'ArrowUp' }); // min 5 → 6: meets max exactly, range collapses
  el.dispatch('keydown', { key: 'ArrowUp' }); // min 6 → 7: PAST max(6) — pushes max up to 7 too
  assert.deepEqual(inputs, [{ min: 5, max: 6 }, { min: 6, max: 6 }, { min: 7, max: 7 }]);
  el.dispatch('keydown', { key: 'ArrowUp' }); // min 7 → 8: still collapsed — pushes max to 8 again
  assert.deepEqual(inputs[3], { min: 8, max: 8 }, 'min pushing past max must carry max along, not clamp');
  assert.equal(el.children[0].getAttribute('aria-valuetext'), '8, both ends the same');
  el.dispatch('keydown', { key: 'ArrowDown', shiftKey: true }); // max 8 → 7: PAST min(8) — pushes min to 7
  assert.deepEqual(inputs[4], { min: 7, max: 7 }, 'max pushing past min must carry min along, not clamp');
  el.dispatch('keydown', { key: 'ArrowDown', shiftKey: true }); // max 7 → 6: still below min(7) — pushes min to 6
  assert.deepEqual(inputs[5], { min: 6, max: 6 });
  el.dispatch('keydown', { key: 'ArrowDown' }); // min 6 → 5: below max(6), no push — ordinary move
  assert.deepEqual(inputs[6], { min: 5, max: 6 });
  assert.equal(el.children[0].getAttribute('aria-valuetext'), 'from 5 to 6, drifting');
  knob.destroy();
});

test('knob v7: onInput payload is a number in single mode, {min,max} in range mode', () => {
  const { knob, inputs } = makeTestKnob({ allowRange: true });
  const el = knob.el;
  el.dispatch('keydown', { key: 'ArrowUp' }); // single: 5 → 6
  assert.equal(typeof inputs[0], 'number');
  assert.equal(inputs[0], 6);
  el.dispatch('keydown', { key: 'ArrowRight', shiftKey: true }); // → range, ±1 about 6
  assert.deepEqual(inputs[1], { min: 5, max: 7 });
  el.dispatch('wheel', { deltaY: -3, shiftKey: true }); // Shift-wheel edits max
  assert.deepEqual(inputs[2], { min: 5, max: 8 });
  el.dispatch('wheel', { deltaY: -3 }); // plain wheel edits min
  assert.deepEqual(inputs[3], { min: 6, max: 8 });
  knob.destroy();
});

test('knob v7: set({min,max}) and set(number) switch mode silently', () => {
  const { knob, inputs } = makeTestKnob({ allowRange: true });
  knob.set({ min: 2, max: 8 });
  assert.equal(knob.el.children[0].getAttribute('aria-valuetext'), 'from 2 to 8, drifting');
  assert.equal(knob.el.children[0].getAttribute('aria-valuenow'), '2');
  assert.deepEqual(inputs, [], 'set() must not emit');
  knob.set(4);
  assert.equal(knob.el.children[0].getAttribute('aria-valuetext'), '4');
  assert.equal(knob.el.children[0].getAttribute('aria-valuenow'), '4');
  assert.deepEqual(inputs, []);
  knob.destroy();
});

test('knob v0.0.56: reset restores the INITIAL value AND spread', () => {
  // Numeric initial spread open → reset returns to single 5.
  const a = makeTestKnob({ allowRange: true });
  a.knob.el.dispatch('keydown', { key: 'ArrowRight', shiftKey: true }); // → {4,6}
  assert.deepEqual(a.inputs[0], { min: 4, max: 6 });
  a.knob.el.dispatch('keydown', { key: 'Backspace' });
  assert.equal(a.knob.el.children[0].getAttribute('aria-valuetext'), '5');
  assert.equal(a.inputs[a.inputs.length - 1], 5);
  a.knob.destroy();
  // Range initial narrowed to a single value → reset returns to range {2,8}.
  const b = makeTestKnob({ allowRange: true, value: { min: 2, max: 8 } });
  for (let i = 0; i < 3; i++) b.knob.el.dispatch('keydown', { key: 'ArrowLeft', shiftKey: true });
  assert.equal(b.inputs[b.inputs.length - 1], 5, 'narrowed all the way, it collapses to the midpoint');
  b.knob.el.dispatch('keydown', { key: 'Backspace' });
  assert.deepEqual(b.inputs[b.inputs.length - 1], { min: 2, max: 8 });
  assert.equal(b.knob.el.children[0].getAttribute('aria-valuetext'), 'from 2 to 8, drifting');
  const settled = b.inputs.length;
  b.knob.el.dispatch('keydown', { key: 'Backspace' }); // already at initial form: no extra onInput
  assert.equal(b.inputs.length, settled);
  b.knob.destroy();
});

test('knob v7: aria-valuetext + readout apply the format fn to both ends', () => {
  const { knob } = makeTestKnob({
    allowRange: true,
    value: { min: 2, max: 8 },
    format: (v) => `${v}Hz`,
  });
  assert.equal(knob.el.children[0].getAttribute('aria-valuetext'), 'from 2Hz to 8Hz, drifting');
  assert.equal(knob.el.children[1].textContent, '2Hz – 8Hz');
  knob.destroy();
});

test('knob v7: rangeDefault splits a numeric initial into min=max=value', () => {
  const { knob, inputs } = makeTestKnob({ allowRange: true, rangeDefault: true });
  assert.equal(knob.el.children[0].getAttribute('aria-valuetext'), '5, both ends the same');
  // fc-38: both ends agree, so the readout shows the one value.
  assert.equal(knob.el.children[1].textContent, '5');
  assert.deepEqual(inputs, []);
  // reset restores the range form (rangeDefault IS the initial mode).
  knob.el.dispatch('keydown', { key: 'End', shiftKey: true });
  knob.el.dispatch('keydown', { key: 'Backspace' });
  assert.equal(knob.el.children[0].getAttribute('aria-valuetext'), '5, both ends the same');
  knob.destroy();
});

// --------------------------------------------------------------------------
// Knob tests — v12 declared defaultValue + glyphs
// --------------------------------------------------------------------------

test('knob v12: defaultValue overrides the reset target (single mode)', () => {
  const { knob, inputs } = makeTestKnob({ value: 5, defaultValue: 2 });
  knob.el.dispatch('keydown', { key: 'End' }); // → 10
  knob.el.dispatch('keydown', { key: 'Backspace' });
  assert.equal(knob.el.children[0].getAttribute('aria-valuenow'), '2', 'must reset to defaultValue, not initial 5');
  assert.deepEqual(inputs, [10, 2]);
  knob.el.dispatch('keydown', { key: 'Backspace' }); // already at default: no extra onInput
  assert.deepEqual(inputs, [10, 2]);
  knob.destroy();
});

test('knob v12: defaultValue as {min,max} switches mode+values on reset', () => {
  const { knob, inputs } = makeTestKnob({ allowRange: true, value: 5, defaultValue: { min: 1, max: 3 } });
  knob.el.dispatch('keydown', { key: 'End' }); // single → 10
  knob.el.dispatch('keydown', { key: 'Backspace' });
  assert.equal(knob.el.children[0].getAttribute('aria-valuetext'), 'from 1 to 3, drifting');
  assert.deepEqual(inputs[inputs.length - 1], { min: 1, max: 3 });
  knob.destroy();
});

test('knob v12: a scalar defaultValue collapses a range-mode knob back to single', () => {
  const { knob, inputs } = makeTestKnob({ allowRange: true, value: { min: 2, max: 8 }, defaultValue: 4 });
  knob.el.dispatch('keydown', { key: 'ArrowUp', shiftKey: true }); // max 8 → 9, still range
  knob.el.dispatch('keydown', { key: 'Backspace' });
  assert.equal(knob.el.children[0].getAttribute('aria-valuetext'), '4');
  assert.equal(inputs[inputs.length - 1], 4);
  knob.destroy();
});

test('knob v12: omitted defaultValue keeps the pre-v12 initial-value/mode reset', () => {
  const { knob, inputs } = makeTestKnob({ allowRange: true, value: { min: 2, max: 8 } });
  knob.el.dispatch('keydown', { key: 'ArrowUp' }); // still range, min moves
  knob.el.dispatch('keydown', { key: 'Backspace' });
  assert.equal(knob.el.children[0].getAttribute('aria-valuetext'), 'from 2 to 8, drifting');
  assert.deepEqual(inputs[inputs.length - 1], { min: 2, max: 8 });
  knob.destroy();
});

test('knob v12: markGlyphs draws a glyph group at a matching major mark, plain ticks elsewhere', () => {
  const container = mockElement('div');
  const knob = createKnob(container, {
    label: 'Shape',
    min: 0,
    max: 3,
    value: 0,
    marks: [0, 1, 2, 3],
    markGlyphs: { '0': '<path d="M0 0"/>', '2': '<path d="M2 2"/>' },
  });
  const svg = knob.el.children[0].children[0];
  const ticksGroup = svg.children.find((c) => c.tagName === 'g' && !c.attributes.transform);
  const glyphNodes = ticksGroup.children.filter((c) => c.tagName === 'g' && c.attributes.transform);
  assert.equal(glyphNodes.length, 2, 'exactly the two marks with a markGlyphs entry get a glyph <g>');
  assert.ok(glyphNodes.every((g) => typeof g.innerHTML === 'string' && g.innerHTML.startsWith('<path')));
  const lineTicks = ticksGroup.children.filter((c) => c.tagName === 'line');
  // 25 minor ticks + 2 plain major ticks (marks 1 and 3, which have no glyph)
  assert.equal(lineTicks.length, 25 + 2);
  knob.destroy();
});

test('knob v12: glyph(value) prepends a no-text glyph span; readout text is unchanged', () => {
  const { knob } = makeTestKnob({
    min: 0,
    max: 3,
    value: 1,
    step: null,
    format: (v) => `v${Math.round(v)}`,
    glyph: (v) => `<svg><path d="glyph-${Math.round(v)}"/></svg>`,
  });
  const valueEl = knob.el.children[1];
  assert.equal(valueEl.children.length, 2, 'a glyph span plus the text node');
  const glyphSpan = valueEl.children[0];
  assert.equal(glyphSpan.className, 'knob-value-glyph');
  assert.ok(glyphSpan.innerHTML.includes('glyph-1'));
  const textNode = valueEl.children[1];
  assert.equal(textNode.textContent, 'v1');
  assert.equal(knob.el.children[0].getAttribute('aria-valuetext'), 'v1', 'aria-valuetext is unaffected by the glyph');
  knob.destroy();
});

test('knob v12: glyph returning null draws no glyph span, just the text node', () => {
  const { knob } = makeTestKnob({ value: 5, glyph: () => null });
  const valueEl = knob.el.children[1];
  assert.equal(valueEl.children.length, 1);
  assert.equal(valueEl.children[0].textContent, '5');
  knob.destroy();
});

test('knob v12: a throwing glyph() degrades to text-only, never breaks the knob', () => {
  const { knob } = makeTestKnob({
    value: 5,
    glyph: () => {
      throw new Error('boom');
    },
  });
  const valueEl = knob.el.children[1];
  assert.equal(valueEl.children.length, 1);
  assert.equal(valueEl.children[0].textContent, '5');
  knob.destroy();
});

// --------------------------------------------------------------------------
// Knob tests — kit-editor ghost pointer (iteration 2)
// --------------------------------------------------------------------------

function ghostPointerOf(knob) {
  const svg = knob.el.children[0].children[0];
  return svg.children.find((c) => c.attributes['data-role'] === 'ghost-pointer');
}
function ghostArcOf(knob) {
  const svg = knob.el.children[0].children[0];
  return svg.children.find((c) => c.attributes['data-role'] === 'ghost-arc');
}

test('knob: ghostValue renders a hidden-by-default ghost pointer + arc when omitted', () => {
  const { knob } = makeTestKnob();
  assert.equal(ghostPointerOf(knob).style.display, 'none');
  assert.equal(ghostArcOf(knob).style.display, 'none');
  knob.destroy();
});

test('knob: a scalar ghostValue shows the ghost pointer, not the arc, at the right angle', () => {
  const { knob } = makeTestKnob({ ghostValue: 7 });
  const pointer = ghostPointerOf(knob);
  const arc = ghostArcOf(knob);
  assert.equal(pointer.style.display, '');
  assert.equal(arc.style.display, 'none');
  // min 0 max 10 → 270° sweep, degFor(7) = -135 + 270*7/10 = 54.
  assert.equal(pointer.attributes.transform, 'rotate(54 50 50)');
  knob.destroy();
});

test('knob: setGhost(v) moves the ghost pointer without touching the live value/onInput', () => {
  const { knob, inputs } = makeTestKnob({ value: 3, ghostValue: 2 });
  const pointer = ghostPointerOf(knob);
  assert.equal(pointer.attributes.transform, 'rotate(-81 50 50)'); // degFor(2) = -135+270*0.2 = -81
  knob.setGhost(8);
  assert.equal(pointer.attributes.transform, 'rotate(81 50 50)'); // degFor(8) = -135+270*0.8 = 81
  assert.equal(knob.el.children[0].getAttribute('aria-valuenow'), '3', 'the live value is unaffected');
  assert.deepEqual(inputs, [], 'a ghost move never fires onInput');
  knob.destroy();
});

test('knob: setGhost(null) hides the ghost pointer again', () => {
  const { knob } = makeTestKnob({ ghostValue: 5 });
  assert.equal(ghostPointerOf(knob).style.display, '');
  knob.setGhost(null);
  assert.equal(ghostPointerOf(knob).style.display, 'none');
  assert.equal(ghostArcOf(knob).style.display, 'none');
  knob.destroy();
});

test('knob: a {min,max} ghostValue draws the thin ghost arc, not the ghost pointer', () => {
  const { knob } = makeTestKnob({ ghostValue: { min: 2, max: 8 } });
  const pointer = ghostPointerOf(knob);
  const arc = ghostArcOf(knob);
  assert.equal(pointer.style.display, 'none', 'a range ghost never shows the single-value pointer');
  assert.equal(arc.style.display, '');
  assert.ok(arc.attributes.d.startsWith('M '), 'the ghost arc gets a real path');
  knob.destroy();
});

test('knob: switching a range ghost back to a scalar swaps arc for pointer', () => {
  const { knob } = makeTestKnob({ ghostValue: { min: 2, max: 8 } });
  knob.setGhost(6);
  assert.equal(ghostArcOf(knob).style.display, 'none');
  assert.equal(ghostPointerOf(knob).style.display, '');
  knob.destroy();
});

test('knob: ghostValue clamps into [min,max] like a live value would', () => {
  const { knob } = makeTestKnob({ ghostValue: 99 });
  const pointer = ghostPointerOf(knob);
  assert.equal(pointer.attributes.transform, 'rotate(135 50 50)', 'clamped to max=10 → the sweep end angle');
  knob.destroy();
});

test('knob: the ghost pointer draws behind the live pointer/max-thumb in DOM order (z-order)', () => {
  const { knob } = makeTestKnob({ allowRange: true, value: { min: 2, max: 8 }, ghostValue: 5 });
  const svg = knob.el.children[0].children[0];
  const ghostIndex = svg.children.indexOf(ghostPointerOf(knob));
  const arcIndex = svg.children.indexOf(ghostArcOf(knob));
  // Both ghost nodes are appended once, right after the face — well before
  // the live pointer group(s) that get appended afterwards.
  const laterGroups = svg.children.filter((c) => c.tagName === 'g' && !c.attributes['data-role']);
  const lastFaceLikeIndex = Math.max(ghostIndex, arcIndex);
  assert.ok(laterGroups.length >= 2, 'sanity: the live pointer + max-thumb groups exist');
  for (const g of laterGroups) {
    // ticksGroup (the very first 'g') has no data-role either, so only check
    // any 'g' appended AFTER the ghost pair.
    if (svg.children.indexOf(g) > lastFaceLikeIndex) {
      assert.ok(svg.children.indexOf(g) > ghostIndex && svg.children.indexOf(g) > arcIndex);
    }
  }
  knob.destroy();
});

test('knob: inert bare-Node handle accepts setGhost without a document', async () => {
  const bareMod = await import('../src/scripts/knob.js');
  const savedDoc = globalThis.document;
  delete globalThis.document;
  const inert = bareMod.createKnob(null, { label: 'x', min: 0, max: 1, value: 0.5, ghostValue: 0.2 });
  inert.setGhost(0.7);
  inert.destroy();
  globalThis.document = savedDoc;
});

// --------------------------------------------------------------------------
// Knob tests — v14 range-zone drag + click-to-type
// --------------------------------------------------------------------------

// A square 100×100 face, top-left at the origin — matches how pointerDeg /
// pointerFaceZone read rect.width as the SVG's (square) pixel side. Centre
// is (50,50); FACE_R=31 viewBox units → a 31px face radius at this scale.
const SQUARE_RECT = { left: 0, top: 0, width: 100, height: 100 };

// v0.0.56 replaced the inside/outside-face zone scheme with "the nearer end
// by sweep angle", so a thumb can grab either end anywhere on the dial. The
// zone test that stood here is gone; the replacement contract — nearest-end
// grab, the centre hub carrying both ends, axis lock, re-arm, spread open and
// close, and the reset tap — lives in tests/knob-gesture.mjs, which also
// carries the mock geometry those need.

test('knob v0.0.56: the hub drags both ends of a span together', () => {
  const { knob, inputs } = makeTestKnob({ allowRange: true, step: undefined, value: { min: 4, max: 6 } });
  knob.el.getBoundingClientRect = () => SQUARE_RECT;
  // 5px above centre is inside the hub (radius 31 × 0.45 ≈ 14), so this grabs
  // the whole span. v0.0.65: the pointer then leaves the hub and lands on the
  // face, where the span follows where it POINTS rather than by relative
  // travel — 25px above centre is +25° into the sweep, which is 0.5926 of the
  // way along a 0–10 dial, so the span of width 2 centres there.
  // The move has to be mostly VERTICAL or the axis lock reads it as a spread
  // drag and widens the span instead of moving it — which is correct, and is
  // why the obvious "up and to the right" point was the wrong probe. Straight
  // up alone points at the middle of the sweep, where this span already sits,
  // so it correctly emits nothing. Slightly right of straight up is a real
  // move on the value axis.
  knob.el.dispatch('pointerdown', { button: 0, pointerId: 1, clientX: 50, clientY: 45 });
  knob.el.dispatch('pointermove', { clientX: 56, clientY: 28 });
  knob.el.dispatch('pointerup', { pointerId: 1, clientX: 56, clientY: 28 });
  const moved = inputs[inputs.length - 1];
  assert.ok(moved && typeof moved === 'object', 'a hub drag must still emit a span');
  assert.equal(+(moved.max - moved.min).toFixed(6), 2, 'the width must survive a hub drag');
  assert.ok(moved.min > 4, `the span should have moved up, got ${JSON.stringify(moved)}`);
  knob.destroy();
});

test('knob v16: dragging min past max pushes max along (collapses, then both move together)', () => {
  const { knob, inputs } = makeTestKnob({ allowRange: true, step: undefined, value: { min: 4, max: 6 } });
  knob.el.getBoundingClientRect = () => SQUARE_RECT;
  // min sits at −27°, max at +27° on a 0–10 dial. A press up and to the LEFT
  // (−45°) is nearer min, so this grabs min — no zone, no modifier, just the
  // side of the dial the end is on.
  knob.el.dispatch('pointerdown', { button: 0, pointerId: 1, clientX: 20, clientY: 20 });
  knob.el.dispatch('pointermove', { clientX: 20, clientY: -20 }); // 40px up = +2: min 4 → 6, meets max exactly
  assert.deepEqual(inputs[inputs.length - 1], { min: 6, max: 6 }, 'reaching max exactly collapses the range');
  knob.el.dispatch('pointermove', { clientX: 20, clientY: -60 }); // another 40px up = +2: min PAST max — pushes it
  assert.deepEqual(inputs[inputs.length - 1], { min: 8, max: 8 }, 'dragging min past max must carry max along, not clamp at 6');
  knob.el.dispatch('pointermove', { clientX: 20, clientY: -100 }); // both keep moving together while collapsed
  assert.deepEqual(inputs[inputs.length - 1], { min: 10, max: 10 });
  knob.el.dispatch('pointerup', { pointerId: 1, clientX: 20, clientY: -100 });
  knob.destroy();
});

test('knob v16: dragging max past min pushes min along (collapses, then both move together)', () => {
  const { knob, inputs } = makeTestKnob({ allowRange: true, step: undefined, value: { min: 4, max: 6 } });
  knob.el.getBoundingClientRect = () => SQUARE_RECT;
  // Mirror of the test above: a press up and to the RIGHT (+45°) is nearer
  // max, so this grabs max.
  knob.el.dispatch('pointerdown', { button: 0, pointerId: 1, clientX: 80, clientY: 20 });
  knob.el.dispatch('pointermove', { clientX: 80, clientY: 60 }); // 40px down = −2: max 6 → 4, meets min exactly
  assert.deepEqual(inputs[inputs.length - 1], { min: 4, max: 4 }, 'reaching min exactly collapses the range');
  knob.el.dispatch('pointermove', { clientX: 80, clientY: 100 }); // another 40px down = −2: max PAST min — pushes it
  assert.deepEqual(inputs[inputs.length - 1], { min: 2, max: 2 }, 'dragging max past min must carry min along, not clamp at 4');
  knob.el.dispatch('pointerup', { pointerId: 1, clientX: 80, clientY: 100 });
  knob.destroy();
});

test('knob v14: Shift remains a secondary max alias when face geometry is unavailable', () => {
  // No getBoundingClientRect override on this knob's root — pointerFaceZone
  // and pointerDeg both degrade to null, so Shift is the only way in.
  const { knob, inputs } = makeTestKnob({ allowRange: true, step: undefined, value: { min: 4, max: 6 } });
  const el = knob.el;
  el.dispatch('pointerdown', { button: 0, pointerId: 1, clientX: 50, clientY: 100, shiftKey: true });
  el.dispatch('pointermove', { clientY: 80 }); // 20px up = +1
  el.dispatch('pointerup', { pointerId: 1 });
  assert.deepEqual(inputs[inputs.length - 1], { min: 4, max: 7 }, 'Shift-held drag must still move max');
  knob.destroy();
});

test('knob v14: the readout is a focusable button; click swaps it for a pre-filled input', () => {
  const { knob } = makeTestKnob({ value: 5, min: 0, max: 10, step: 1 });
  const valueEl = knob.el.children[1];
  assert.equal(valueEl.tagName, 'button');
  valueEl.dispatch('click');
  assert.equal(valueEl.style.display, 'none', 'the readout button must hide while editing');
  const input = knob.el.children[2];
  assert.equal(input.tagName, 'input');
  assert.equal(input.value, '5', 'single mode pre-fills the plain current value');
  knob.destroy();
});

test('knob v14: Enter commits a typed value through the clamp path and fires onInput', () => {
  const { knob, inputs } = makeTestKnob({ value: 5, min: 0, max: 10, step: 1 });
  const valueEl = knob.el.children[1];
  valueEl.dispatch('click');
  const input = knob.el.children[2];
  input.value = '99'; // out of range — must clamp through the normal commit path
  input.dispatch('keydown', { key: 'Enter' });
  assert.equal(knob.el.children[0].getAttribute('aria-valuenow'), '10', 'must clamp at max like any other commit');
  assert.deepEqual(inputs, [10]);
  assert.equal(valueEl.style.display, '', 'the readout button must reappear after commit');
  assert.equal(knob.el.children.length, 2, 'the input must be removed after commit');
  knob.destroy();
});

test('knob v14: blur commits exactly like Enter', () => {
  const { knob, inputs } = makeTestKnob({ value: 5, min: 0, max: 10, step: 1 });
  const valueEl = knob.el.children[1];
  valueEl.dispatch('click');
  const input = knob.el.children[2];
  input.value = '7';
  input.dispatch('blur');
  assert.equal(knob.el.children[0].getAttribute('aria-valuenow'), '7');
  assert.deepEqual(inputs, [7]);
  knob.destroy();
});

test('knob v14: Esc cancels the edit without committing or emitting', () => {
  const { knob, inputs } = makeTestKnob({ value: 5, min: 0, max: 10, step: 1 });
  const valueEl = knob.el.children[1];
  valueEl.dispatch('click');
  const input = knob.el.children[2];
  input.value = '9';
  input.dispatch('keydown', { key: 'Escape' });
  assert.equal(knob.el.children[0].getAttribute('aria-valuenow'), '5', 'value must be unchanged');
  assert.deepEqual(inputs, [], 'Esc must not fire onInput');
  assert.equal(valueEl.style.display, '', 'the readout button must reappear after cancel');
  assert.equal(knob.el.children.length, 2, 'the input must be removed after cancel');
  knob.destroy();
});

test('knob v14: range text parse accepts "a-b" and "a to b", order-independent, both thumbs', () => {
  const { knob, inputs } = makeTestKnob({
    allowRange: true,
    step: undefined,
    min: 0,
    max: 1,
    value: { min: 0.1, max: 0.9 },
  });
  const valueEl = knob.el.children[1];
  valueEl.dispatch('click');
  let input = knob.el.children[2];
  assert.equal(input.value, '0.1-0.9', 'range mode pre-fills "min-max"');
  input.value = '0.2-0.7';
  input.dispatch('keydown', { key: 'Enter' });
  assert.equal(knob.el.children[0].getAttribute('aria-valuetext'), 'from 0.2 to 0.7, drifting');
  assert.deepEqual(inputs[inputs.length - 1], { min: 0.2, max: 0.7 });

  valueEl.dispatch('click');
  input = knob.el.children[2];
  input.value = '0.9 to 0.3'; // reversed order — must sort into min/max
  input.dispatch('keydown', { key: 'Enter' });
  assert.equal(knob.el.children[0].getAttribute('aria-valuetext'), 'from 0.3 to 0.9, drifting');
  assert.deepEqual(inputs[inputs.length - 1], { min: 0.3, max: 0.9 });
  knob.destroy();
});

test('knob v14: a lone number in range mode sets the ACTIVE thumb only', () => {
  const { knob, inputs } = makeTestKnob({
    allowRange: true,
    step: undefined,
    min: 0,
    max: 10,
    value: { min: 2, max: 8 },
  });
  const valueEl = knob.el.children[1];
  // Default active thumb is min.
  valueEl.dispatch('click');
  let input = knob.el.children[2];
  input.value = '3';
  input.dispatch('keydown', { key: 'Enter' });
  assert.deepEqual(inputs[inputs.length - 1], { min: 3, max: 8 }, 'a lone number must move min only, by default');

  // Shift-arrow moves max, making max the active thumb (the exact nudge
  // amount doesn't matter here — the typed edit below overwrites it).
  knob.el.dispatch('keydown', { key: 'ArrowUp', shiftKey: true });
  valueEl.dispatch('click');
  input = knob.el.children[2];
  input.value = '6';
  input.dispatch('keydown', { key: 'Enter' });
  assert.deepEqual(inputs[inputs.length - 1], { min: 3, max: 6 }, 'active thumb switched to max must be the one moved');
  knob.destroy();
});

test('knob v16: a typed lone number past the other thumb pushes it along, never swaps', () => {
  const { knob, inputs } = makeTestKnob({
    allowRange: true,
    step: undefined,
    min: 0,
    max: 10,
    value: { min: 2, max: 8 },
  });
  const el = knob.el;
  const valueEl = el.children[1];
  // Active thumb is min by default: typing a value ABOVE the current max
  // must push max along, not swap min/max or clamp at the old max.
  valueEl.dispatch('click');
  let input = el.children[2];
  input.value = '9';
  input.dispatch('keydown', { key: 'Enter' });
  assert.deepEqual(inputs[inputs.length - 1], { min: 9, max: 9 }, 'typed min > max must push max, not swap');
  assert.equal(el.children[0].getAttribute('aria-valuetext'), '9, both ends the same');

  // Switch active thumb to max, then type a value BELOW the current min.
  el.dispatch('keydown', { key: 'ArrowDown', shiftKey: true }); // max active, still collapsed
  valueEl.dispatch('click');
  input = el.children[2];
  input.value = '5';
  input.dispatch('keydown', { key: 'Enter' });
  assert.deepEqual(inputs[inputs.length - 1], { min: 5, max: 5 }, 'typed max < min must push min, not swap');
  knob.destroy();
});

test('knob v14: unparsable typed text is discarded silently, value unchanged', () => {
  const { knob, inputs } = makeTestKnob({ value: 5, min: 0, max: 10, step: 1 });
  const valueEl = knob.el.children[1];
  valueEl.dispatch('click');
  const input = knob.el.children[2];
  input.value = 'banana';
  input.dispatch('keydown', { key: 'Enter' });
  assert.equal(knob.el.children[0].getAttribute('aria-valuenow'), '5');
  assert.deepEqual(inputs, []);
  knob.destroy();
});

test('knob v14: the readout is keyboard-reachable — Enter/Space open the editor with no pointer', () => {
  const { knob } = makeTestKnob({ value: 5, min: 0, max: 10, step: 1 });
  const valueEl = knob.el.children[1];
  valueEl.dispatch('keydown', { key: 'Enter' });
  assert.equal(knob.el.children.length, 3, 'Enter on the readout must open the editor');
  assert.equal(knob.el.children[2].value, '5');
  knob.el.children[2].dispatch('keydown', { key: 'Escape' });
  assert.equal(knob.el.children.length, 2);

  valueEl.dispatch('keydown', { key: ' ' });
  assert.equal(knob.el.children.length, 3, 'Space on the readout must also open the editor');
  knob.destroy();
});

test('knob v14: a readout click never collides with the face click-to-toggle-mode gesture', () => {
  const { knob, inputs } = makeTestKnob({ allowRange: true, value: 5 });
  const valueEl = knob.el.children[1];
  valueEl.dispatch('click');
  assert.equal(knob.el.children[0].getAttribute('aria-valuetext'), '5', 'a readout click must open the editor, never toggle range mode');
  assert.deepEqual(inputs, []);
  knob.destroy();

  // In a real DOM, pointerdown/pointerup on the readout button bubble up to
  // the root — where the face's click-to-toggle-mode logic lives. Simulate
  // that bubbling explicitly (the mock never bubbles on its own) by putting
  // the readout as `target` on a root-dispatched click-shaped pointer pair,
  // and assert onPointerDown's e.target guard suppresses the toggle.
  const { knob: knob2, inputs: inputs2 } = makeTestKnob({ allowRange: true, value: 5 });
  const valueEl2 = knob2.el.children[1];
  knob2.el.dispatch('pointerdown', { button: 0, pointerId: 1, clientX: 10, clientY: 10, target: valueEl2 });
  knob2.el.dispatch('pointerup', { pointerId: 1, clientX: 10, clientY: 10, target: valueEl2 });
  assert.equal(knob2.el.children[0].getAttribute('aria-valuetext'), '5', 'a bubbled readout pointerdown must not drive the face drag/toggle logic');
  assert.deepEqual(inputs2, []);
  knob2.destroy();
});

// --------------------------------------------------------------------------
// Scope tests — offline path
// --------------------------------------------------------------------------

const basePatch = (over = {}) => ({
  source: { shape1: 0, shape2: null, mix: 0.5, detune: 0, octave: 0, ...(over.source || {}) },
  filter: { type: 'highpass', cutoff: 1200, q: 5, ...(over.filter || {}) },
});

test('scope: offline path builds the graph — sine vs saw coefficients, filter config', async () => {
  const ctors = [];
  globalThis.OfflineAudioContext = makeOfflineClass({ ctors, pending: [] });
  try {
    const calls = {};
    const canvas = makeCanvas(calls);

    // shape 0 (sine): fundamental only
    await scope.renderPatchWave(canvas, basePatch(), { freq: 220 });
    assert.equal(ctors.length, 1);
    const sineCtx = ctors[0];
    assert.equal(sineCtx.oscillators.length, 1, 'shape2:null must build a single oscillator');
    const sineImag = sineCtx.oscillators[0].wave.imag;
    assert.ok(Math.abs(sineImag[1]) > 0.9, 'sine fundamental expected');
    assert.ok(Math.abs(sineImag[2]) < 1e-6, 'sine must have no 2nd harmonic');
    assert.ok(sineCtx.oscillators[0].started);

    // filter comes from the patch
    assert.equal(sineCtx.filters.length, 1);
    assert.equal(sineCtx.filters[0].type, 'highpass');
    assert.equal(sineCtx.filters[0].frequency.value, 1200);
    assert.equal(sineCtx.filters[0].Q.value, 5);

    // shape 2 (sawtooth) + shape2/detune: two oscillators, rich harmonics
    await scope.renderPatchWave(canvas, basePatch({ source: { shape1: 2, shape2: 3, detune: 7 } }));
    const sawCtx = ctors[ctors.length - 1];
    assert.equal(sawCtx.oscillators.length, 2);
    const sawImag = sawCtx.oscillators[0].wave.imag;
    assert.ok(Math.abs(sawImag[2]) > 1e-3, 'sawtooth must have a 2nd harmonic');
    assert.notDeepEqual([...sineImag], [...sawImag], 'coefficients must differ for shape 0 vs 2');
    assert.equal(sawCtx.oscillators[1].detune.value, 7, 'osc2 carries the detune');

    // legacy string names still map (square → odd harmonics only)
    await scope.renderPatchWave(canvas, basePatch({ source: { shape1: 'square' } }));
    const sqImag = ctors[ctors.length - 1].oscillators[0].wave.imag;
    assert.ok(Math.abs(sqImag[3]) > 1e-3, 'square must have a 3rd harmonic');
    assert.ok(Math.abs(sqImag[2]) < 1e-6, 'square must have no 2nd harmonic');

    assert.ok(calls.fillRect >= 1, 'expected background fills');
    assert.ok(calls.stroke >= 1, 'expected the trace to be stroked');
  } finally {
    delete globalThis.OfflineAudioContext;
  }
});

test('scope: fallback path draws without OfflineAudioContext', async () => {
  assert.equal(typeof globalThis.OfflineAudioContext, 'undefined');
  const calls = {};
  const canvas = makeCanvas(calls);
  await scope.renderPatchWave(canvas, basePatch({ filter: { type: 'lowpass', cutoff: 400, q: 1 } }));
  assert.ok(calls.fillRect >= 1, 'expected background fill');
  assert.ok(calls.stroke >= 1, 'expected grid + trace strokes');
  assert.ok(calls.lineTo >= 100, 'expected a many-point trace polyline');
  // Bad canvas degrades to a resolved promise, no throw.
  await scope.renderPatchWave({}, basePatch());
  await scope.renderPatchWave({ getContext: () => null }, basePatch());
});

test('scope: v20 skew segment (shape 1..2) replaces the old linear coefficient crossfade', async () => {
  const ctors = [];
  globalThis.OfflineAudioContext = makeOfflineClass({ ctors, pending: [] });
  try {
    const calls = {};
    const canvas = makeCanvas(calls);
    // shape 1 exactly (t=0 of the 1..2 segment) must still be the ordinary
    // canonical triangle — continuous with the 0..1 segment's own endpoint.
    await scope.renderPatchWave(canvas, basePatch({ source: { shape1: 1 } }), { freq: 220 });
    const triImag = ctors[ctors.length - 1].oscillators[0].wave.imag;
    await scope.renderPatchWave(canvas, basePatch({ source: { shape1: 1.5 } }), { freq: 220 });
    const midImag = ctors[ctors.length - 1].oscillators[0].wave.imag;

    // The OLD behaviour (linear crossfade of the two canonical coefficient
    // sets) at shape=1.5 would just be the RMS-normalised average of the
    // triangle and (pure) saw spectra. The v20 skewed-triangle spectrum at
    // the SAME dial position is a different, and richer, harmonic set — the
    // 3rd/4th harmonics in particular are non-zero here (the linear crossfade
    // keeps every even harmonic exactly zero, since both triangle and saw's
    // even sine terms alternate zero/non-zero in a way that averages to a
    // strict odd/even pattern; the skew formula has no such symmetry).
    assert.ok(Math.abs(midImag[3]) > 1e-3, 'skewed triangle at shape 1.5 must carry a 3rd harmonic');
    assert.ok(Math.abs(midImag[4]) > 1e-3, 'skewed triangle at shape 1.5 must carry a 4th harmonic (never zero in a pure crossfade of odd-only spectra)');
    assert.notDeepEqual([...triImag], [...midImag], 'shape must still move the spectrum');
  } finally {
    delete globalThis.OfflineAudioContext;
  }
});

test('scope: skew waveform — the drawn peak x position moves as shape sweeps 1.25/1.5/1.75', async () => {
  assert.equal(typeof globalThis.OfflineAudioContext, 'undefined');
  // A near-flat filter (high cutoff, low Q) so the drawn trace reflects the
  // oscillator spectrum, not the filter's own shaping.
  const flatFilter = { type: 'lowpass', cutoff: 12000, q: 0.7 };
  function peakX(shape1) {
    const calls = {};
    const canvas = makeCanvas(calls);
    return scope
      .renderPatchWave(canvas, { source: { shape1, shape2: null, mix: 0, detune: 0, octave: 0 }, filter: flatFilter }, { freq: 220 })
      .then(() => {
        let minY = Infinity;
        let minX = 0;
        for (const { x, y } of calls.tracePointsXY) {
          if (y < minY) {
            minY = y;
            minX = x;
          }
        }
        return minX;
      });
  }
  const x125 = await peakX(1.25);
  const x150 = await peakX(1.5);
  const x175 = await peakX(1.75);
  assert.ok(x125 < x150, `peak must move right from shape 1.25 (${x125}) to 1.5 (${x150})`);
  assert.ok(x150 < x175, `peak must move right from shape 1.5 (${x150}) to 1.75 (${x175})`);
});

test('scope: concurrent renders per canvas coalesce — latest wins', async () => {
  const ctors = [];
  const pending = [];
  globalThis.OfflineAudioContext = makeOfflineClass({ manual: true, ctors, pending });
  try {
    const calls = {};
    const canvas = makeCanvas(calls);
    const p1 = scope.renderPatchWave(canvas, basePatch({ filter: { cutoff: 100 } }));
    const p2 = scope.renderPatchWave(canvas, basePatch({ filter: { cutoff: 200 } }));
    const p3 = scope.renderPatchWave(canvas, basePatch({ filter: { cutoff: 300 } }));
    assert.equal(ctors.length, 1, 'only the first render starts while busy');
    assert.equal(ctors[0].filters[0].frequency.value, 100);

    pending.shift()(); // finish render 1
    await p1;
    assert.equal(ctors.length, 2, 'intermediate patch (200) must be skipped');
    assert.equal(ctors[1].filters[0].frequency.value, 300, 'latest patch wins');

    pending.shift()(); // finish render 2
    await Promise.all([p2, p3]);
    assert.equal(ctors.length, 2);
    assert.ok(calls.stroke >= 2, 'both completed renders drew');
  } finally {
    delete globalThis.OfflineAudioContext;
  }
});

// --------------------------------------------------------------------------
// Scope tests — v19 roadmap "Offline waveform rule" (fallback math model)
// --------------------------------------------------------------------------

test('scope: fallback — a range-mode {min,max} dial previews at its MIDPOINT, not the schema default', async () => {
  assert.equal(typeof globalThis.OfflineAudioContext, 'undefined');
  const plain = {};
  await scope.renderPatchWave(makeCanvas(plain), basePatch({ filter: { cutoff: 100 } }));
  const rangeSameMid = {};
  await scope.renderPatchWave(makeCanvas(rangeSameMid), basePatch({ filter: { cutoff: { min: 50, max: 150 } } }));
  assert.deepEqual(
    rangeSameMid.tracePoints,
    plain.tracePoints,
    'a {min,max} range must draw identically to a plain value at the same midpoint'
  );

  const rangeFar = {};
  await scope.renderPatchWave(makeCanvas(rangeFar), basePatch({ filter: { cutoff: { min: 11000, max: 12000 } } }));
  assert.notDeepEqual(
    rangeFar.tracePoints,
    plain.tracePoints,
    'a range value must actually move the trace, not silently fall back to the field default (12000)'
  );
});

test('scope: fallback — source.pitch (percussion) overrides octave for the base frequency', async () => {
  const octaveOnly = {};
  await scope.renderPatchWave(makeCanvas(octaveOnly), basePatch({ source: { octave: 1 } }), { freq: 220 });
  const pitchZero = {};
  await scope.renderPatchWave(
    makeCanvas(pitchZero),
    basePatch({ source: { octave: 1, pitch: 0 } }),
    { freq: 220 }
  );
  assert.notDeepEqual(
    pitchZero.tracePoints,
    octaveOnly.tracePoints,
    'a present source.pitch must win over source.octave, not just add to it'
  );

  const pitchUp = {};
  await scope.renderPatchWave(
    makeCanvas(pitchUp),
    basePatch({ source: { octave: 1, pitch: 12 } }),
    { freq: 220 }
  );
  assert.notDeepEqual(pitchUp.tracePoints, pitchZero.tracePoints, 'pitch itself must move the trace');
});

test('scope: fallback — source.noise draws a deterministic filtered noise-burst layer', async () => {
  const noiseOff = {};
  await scope.renderPatchWave(makeCanvas(noiseOff), basePatch({ source: { noise: 0 } }), { freq: 220 });
  const noiseOn = {};
  await scope.renderPatchWave(makeCanvas(noiseOn), basePatch({ source: { noise: 1 } }), { freq: 220 });
  assert.notDeepEqual(
    noiseOn.tracePoints,
    noiseOff.tracePoints,
    'source.noise must visibly change the trace even with the oscillator unchanged'
  );

  // Deterministic: the same patch renders the SAME noise trace every time —
  // a fixed comb of partials, not fresh Math.random() per call.
  const noiseOnAgain = {};
  await scope.renderPatchWave(makeCanvas(noiseOnAgain), basePatch({ source: { noise: 1 } }), { freq: 220 });
  assert.deepEqual(noiseOnAgain.tracePoints, noiseOn.tracePoints, 'the noise burst must be repeatable, not random');

  // The noise layer runs through the SAME patch filter as the oscillator —
  // moving cutoff must move the noise-only trace too.
  const noiseOnlyLow = {};
  await scope.renderPatchWave(
    makeCanvas(noiseOnlyLow),
    basePatch({ source: { noise: 1 }, filter: { cutoff: 80 } }),
    { freq: 220 }
  );
  assert.notDeepEqual(
    noiseOnlyLow.tracePoints,
    noiseOn.tracePoints,
    'the noise-burst layer must respond to the filter cutoff dial'
  );
});

test('scope: renderPatchWaveComposite draws the graticule once + one thin trace per entry, each its own colour', async () => {
  const editorCalls = {};
  await scope.renderPatchWave(makeCanvas(editorCalls), basePatch(), { freq: 220 });
  const editorTracePoints = editorCalls.tracePoints.length; // one path, stroked twice: glow, then line

  const calls = {};
  const canvas = makeCanvas(calls);
  await scope.renderPatchWaveComposite(canvas, [
    { id: 'pad', patch: basePatch(), freq: 220 },
    { id: 'bass', patch: basePatch({ filter: { cutoff: 300 } }), freq: 55 },
    { id: 'texture', patch: basePatch({ source: { shape1: 2 } }), freq: 440 },
  ]);
  assert.ok(calls.fillRect >= 1, 'graticule background drawn');
  const traceEntries = Object.values(calls.pointsByColor || {}).filter((pts) => pts.length >= 50);
  assert.equal(traceEntries.length, 3, 'one non-trivial trace per entry, in distinct colours');
  assert.equal(editorCalls.strokesByColor[TRACE_COLOR], 2, 'an editor trace is a glow underlay and a line');
  for (const [color, points] of Object.entries(calls.pointsByColor)) {
    if (points.length < 50) continue;
    assert.equal(points.length, editorTracePoints, 'the same trace, point for point');
    assert.equal(calls.strokesByColor[color], 1, 'a composite trace is thin — one stroke pass, no glow underlay');
  }
});

test('scope: renderPatchWaveComposite — concurrent calls per canvas coalesce, only the latest ever draws', async () => {
  const ctors = [];
  const pending = [];
  globalThis.OfflineAudioContext = makeOfflineClass({ manual: true, ctors, pending });
  try {
    const calls = {};
    const canvas = makeCanvas(calls);
    const p1 = scope.renderPatchWaveComposite(canvas, [
      { id: 'pad', patch: basePatch({ filter: { cutoff: 100 } }) },
    ]);
    const p2 = scope.renderPatchWaveComposite(canvas, [
      { id: 'pad', patch: basePatch({ filter: { cutoff: 999 } }) },
    ]);
    assert.equal(ctors.length, 2, 'each call starts its own offline render (token-based, not queued)');

    pending[1](); // p2 (the later call) finishes first
    await p2;
    const strokesAfterP2 = calls.stroke || 0;
    assert.ok(strokesAfterP2 >= 1, 'the latest call draws');

    pending[0](); // p1 finishes AFTER p2 already drew
    await p1;
    assert.equal(calls.stroke, strokesAfterP2, 'a superseded call must never draw once a newer one has landed');
  } finally {
    delete globalThis.OfflineAudioContext;
  }
});

test('scope: renderPatchWaveComposite degrades safely — bad canvas, no entries, malformed entries', async () => {
  await scope.renderPatchWaveComposite(null, []);
  await scope.renderPatchWaveComposite({}, [{ id: 'pad', patch: basePatch() }]);
  await scope.renderPatchWaveComposite({ getContext: () => null }, [{ id: 'pad', patch: basePatch() }]);

  const calls = {};
  const canvas = makeCanvas(calls);
  await scope.renderPatchWaveComposite(canvas, [null, {}, { id: 'pad' }, { id: 'pad', patch: basePatch() }]);
  assert.ok(calls.fillRect >= 1, 'still drew the graticule despite malformed entries mixed in');
});

// --------------------------------------------------------------------------
// Scope tests — live scope
// --------------------------------------------------------------------------

function makeAnalyser({ float = true } = {}) {
  const analyser = {
    fftSize: 128,
    getByteTimeDomainData(buf) {
      for (let i = 0; i < buf.length; i++) buf[i] = 128 + Math.round(Math.sin(i / 4) * 100);
    },
  };
  if (float) {
    analyser.getFloatTimeDomainData = (buf) => {
      for (let i = 0; i < buf.length; i++) buf[i] = Math.sin(i / 4) * 0.8;
    };
  }
  return analyser;
}

function withMockRaf(fn) {
  // Between two frames a loop sleeps on a timer and only then asks for the next
  // one (tests/power-budget-smoke.mjs). Here that sleep takes no time: stepFrame
  // ends it before delivering frames, and `rafCbs.size` counts a loop asleep as
  // well as one waiting on a frame — "is this loop still going to draw?".
  const frameCbs = new Map();
  const rests = new Map();
  let nextId = 1;
  const prevSet = globalThis.setTimeout;
  const prevClear = globalThis.clearTimeout;
  globalThis.setTimeout = (cb) => {
    const id = `rest-${nextId++}`;
    rests.set(id, cb);
    return id;
  };
  globalThis.clearTimeout = (id) => { if (!rests.delete(id)) prevClear(id); };
  globalThis.requestAnimationFrame = (cb) => {
    const id = nextId++;
    frameCbs.set(id, cb);
    return id;
  };
  globalThis.cancelAnimationFrame = (id) => { frameCbs.delete(id); };
  const rafCbs = { get size() { return frameCbs.size + rests.size; } };
  const stepFrame = (ts = 0) => {
    const woken = [...rests.values()];
    rests.clear();
    for (const cb of woken) cb();
    const frames = [...frameCbs.values()];
    frameCbs.clear();
    for (const cb of frames) cb(ts);
  };
  try {
    return fn({ rafCbs, stepFrame });
  } finally {
    globalThis.setTimeout = prevSet;
    globalThis.clearTimeout = prevClear;
    delete globalThis.requestAnimationFrame;
    delete globalThis.cancelAnimationFrame;
  }
}

// setTimeout/clearTimeout mock for the DOM legend's click/dblclick
// disambiguation timer — deterministic control instead of a real 250ms
// sleep per test. `advance()` fires every currently-pending timer once.
function withMockTimers(fn) {
  const timers = new Map();
  let nextId = 1;
  const prevSet = globalThis.setTimeout;
  const prevClear = globalThis.clearTimeout;
  globalThis.setTimeout = (cb, ms) => {
    const id = nextId++;
    timers.set(id, cb);
    return id;
  };
  globalThis.clearTimeout = (id) => { timers.delete(id); };
  const advance = () => {
    const pending = [...timers.values()];
    timers.clear();
    for (const cb of pending) cb();
  };
  try {
    return fn({ advance, pendingCount: () => timers.size });
  } finally {
    globalThis.setTimeout = prevSet;
    globalThis.clearTimeout = prevClear;
  }
}

test('scope: live scope subscribes (rAF + visibility) and unsubscribes on destroy', () => {
  withMockRaf(({ rafCbs, stepFrame }) => {
    const calls = {};
    const canvas = makeCanvas(calls);
    const before = docListeners.get('visibilitychange')?.size || 0;

    const live = scope.attachLiveScope(canvas, makeAnalyser());
    assert.equal(typeof live.destroy, 'function');
    assert.equal(rafCbs.size, 1, 'a frame must be scheduled');
    assert.equal((docListeners.get('visibilitychange')?.size || 0), before + 1);

    stepFrame();
    assert.ok(calls.stroke >= 1, 'expected a drawn trace');
    assert.equal(rafCbs.size, 1, 'loop must reschedule itself');

    live.destroy();
    assert.equal(rafCbs.size, 0, 'destroy must cancel the pending frame');
    assert.equal((docListeners.get('visibilitychange')?.size || 0), before);
    live.destroy(); // idempotent
  });
});

test('scope: live scope works via the byte fallback and pauses when hidden', () => {
  withMockRaf(({ rafCbs, stepFrame }) => {
    const calls = {};
    const canvas = makeCanvas(calls);
    const live = scope.attachLiveScope(canvas, makeAnalyser({ float: false }));
    stepFrame();
    assert.ok(calls.stroke >= 1, 'byte-only analyser must still draw');

    mockDocument.hidden = true;
    try {
      stepFrame(40); // loop sees hidden and stops rescheduling
      assert.equal(rafCbs.size, 0, 'hidden document must pause the loop');
      for (const cb of [...(docListeners.get('visibilitychange') || [])]) cb();
      mockDocument.hidden = false;
      for (const cb of [...(docListeners.get('visibilitychange') || [])]) cb();
      assert.equal(rafCbs.size, 1, 'visible again must resume the loop');
    } finally {
      mockDocument.hidden = false;
    }
    live.destroy();

    // Degenerate inputs return inert handles, never throw.
    scope.attachLiveScope(canvas, null).destroy();
    scope.attachLiveScope(null, makeAnalyser()).destroy();
    scope.attachLiveScope(canvas, {}).destroy();
  });
});

test('scope: live scope caps at 30fps — a tick 10ms later is skipped, a tick past the budget draws', () => {
  withMockRaf(({ stepFrame }) => {
    const calls = {};
    const canvas = makeCanvas(calls);
    const live = scope.attachLiveScope(canvas, makeAnalyser());

    stepFrame(0); // first scheduled tick always draws
    assert.ok(calls.stroke > 0, 'expected a drawn frame');
    const afterFirst = calls.stroke;
    stepFrame(10); // 10ms later — inside the ~33.3ms/30fps budget
    assert.equal(calls.stroke, afterFirst, 'must skip a frame inside the 30fps budget');
    stepFrame(40); // past the budget — draws again
    assert.ok(calls.stroke > afterFirst, 'must draw once the budget has elapsed');

    live.destroy();
  });
});

test('scope: live scope never sets shadowBlur/shadowColor during a normal frame', () => {
  withMockRaf(({ stepFrame }) => {
    const calls = {};
    const propWrites = new Set();
    const canvas = makeCanvas(calls, { propWrites });
    const live = scope.attachLiveScope(canvas, makeAnalyser());
    stepFrame(0);
    live.destroy();
    assert.ok(!propWrites.has('shadowBlur'), 'live scope must never set ctx.shadowBlur');
    assert.ok(!propWrites.has('shadowColor'), 'live scope must never set ctx.shadowColor');
  });
});

test('scope: caps devicePixelRatio backing-store sizing at 3 even when the browser reports higher', () => {
  const calls = {};
  const canvas = makeCanvas(calls);
  const prevWindow = globalThis.window;
  globalThis.window = { devicePixelRatio: 4 };
  try {
    scope.attachLiveScope(canvas, makeAnalyser()).destroy();
    assert.equal(canvas.width, 1800, 'backing store must clamp to dpr 3, not 4');
    assert.equal(canvas.height, 900);
  } finally {
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
  }
});

test('scope: passes devicePixelRatio through unclamped at 2.5 (browser zoom on retina)', () => {
  const calls = {};
  const canvas = makeCanvas(calls);
  const prevWindow = globalThis.window;
  globalThis.window = { devicePixelRatio: 2.5 };
  try {
    scope.attachLiveScope(canvas, makeAnalyser()).destroy();
    assert.equal(canvas.width, 1500, 'expected backing store at the full 2.5 ratio, not clamped');
    assert.equal(canvas.height, 750);
  } finally {
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
  }
});

test('scope: IntersectionObserver stops the live-scope loop when fully out of view, resumes on re-entry', () => {
  withMockRaf(({ rafCbs }) => {
    let ioCallback = null;
    const prevIO = globalThis.IntersectionObserver;
    globalThis.IntersectionObserver = class {
      constructor(cb) { ioCallback = cb; }
      observe() {}
      disconnect() {}
    };
    try {
      const calls = {};
      const canvas = makeCanvas(calls);
      const live = scope.attachLiveScope(canvas, makeAnalyser());
      assert.equal(rafCbs.size, 1, 'a frame must be scheduled while in view');

      ioCallback([{ isIntersecting: false }]);
      assert.equal(rafCbs.size, 0, 'scrolling fully out of view must stop the loop');

      ioCallback([{ isIntersecting: true }]);
      assert.equal(rafCbs.size, 1, 'scrolling back into view must resume the loop');

      live.destroy();
    } finally {
      if (prevIO === undefined) delete globalThis.IntersectionObserver;
      else globalThis.IntersectionObserver = prevIO;
    }
  });
});

// --------------------------------------------------------------------------
// Scope tests — live scope auto-gain (v9 flatline fix)
// --------------------------------------------------------------------------

// A configurable float analyser: `sample(i, len)` generates each buffer
// value; `fftSize` starts small like a real analyser default so the
// LIVE_FFT_SIZE bump-up on attach is exercised too.
function makeCustomAnalyser({ fftSize = 128, sample }) {
  return {
    fftSize,
    getFloatTimeDomainData(buf) {
      for (let i = 0; i < buf.length; i++) buf[i] = sample(i, buf.length);
    },
  };
}

const parseGain = (label) => Number(/×([\d.]+)/.exec(label)?.[1]);

test('scope: live scope auto-gain amplifies a real ~0.03-peak track signal to a visible trace', () => {
  withMockRaf(({ stepFrame }) => {
    const calls = {};
    const canvas = makeCanvas(calls);
    const analyser = makeCustomAnalyser({ sample: (i) => Math.sin(i / 4) * 0.03 });
    const live = scope.attachLiveScope(canvas, analyser);

    calls.tracePoints = [];
    stepFrame(0);
    const span = Math.max(...calls.tracePoints) - Math.min(...calls.tracePoints);
    assert.ok(
      span >= 0.4 * canvas.height,
      `expected the amplified trace to span >=40% of the ${canvas.height}px trace height, got ${span}`
    );
    assert.ok(!calls.fillTexts[0].includes('silent'), 'a real signal must not read as silent');

    live.destroy();
  });
});

test('scope: live scope stays flat under the silence floor — never amplifies noise into a fake signal', () => {
  withMockRaf(({ stepFrame }) => {
    const calls = {};
    const canvas = makeCanvas(calls);
    // Peak ~0.0005, well under the 0.002 SILENCE_FLOOR.
    const analyser = makeCustomAnalyser({ sample: (i) => Math.sin(i * 1.7) * 0.0005 });
    const live = scope.attachLiveScope(canvas, analyser);

    calls.tracePoints = [];
    stepFrame(0);
    const mid = canvas.height / 2;
    assert.ok(
      calls.tracePoints.every((y) => y === mid),
      'sub-floor noise must draw a flat line at the centre, never an amplified squiggle'
    );
    assert.equal(calls.fillTexts[0], 'silent');
    assert.ok(calls.stroke >= 1, 'the flat line itself must still be drawn (dim state), not skipped');

    live.destroy();
  });
});

test('scope: live scope auto-gain approaches a step change smoothly across frames, not in one jump', () => {
  withMockRaf(({ stepFrame }) => {
    const calls = {};
    const canvas = makeCanvas(calls);
    let amplitude = 0.1;
    const analyser = makeCustomAnalyser({ sample: (i) => Math.sin(i / 4) * amplitude });
    const live = scope.attachLiveScope(canvas, analyser);

    stepFrame(0); // establishes the initial running peak (first frame always snaps)
    const gain1 = parseGain(calls.fillTexts[0]);

    amplitude = 0.01; // signal gets quieter → target gain (1/peak) rises toward 100, capped at 40
    stepFrame(200); // dt = 200ms
    const gain2 = parseGain(calls.fillTexts[1]);
    stepFrame(400); // dt = 200ms
    const gain3 = parseGain(calls.fillTexts[2]);

    assert.ok(gain2 > gain1, `expected gain to rise after the step (${gain1} -> ${gain2})`);
    assert.ok(gain3 > gain2, `expected gain to keep rising smoothly (${gain2} -> ${gain3})`);
    assert.ok(gain3 < 40, 'must not have already reached the cap in two 200ms steps');

    live.destroy();
  });
});

test('scope: live scope falls back to an untriggered scrolling window when no edge is found', () => {
  withMockRaf(({ stepFrame }) => {
    const calls = {};
    const canvas = makeCanvas(calls);
    // Always positive (no −→+ zero crossing anywhere): a slow near-DC pad
    // that varies gently with index so different scroll offsets read
    // visibly different samples.
    const analyser = makeCustomAnalyser({
      sample: (i, len) => 0.05 + 0.03 * Math.sin(i / (len * 4)),
    });
    const live = scope.attachLiveScope(canvas, analyser);

    calls.tracePoints = [];
    stepFrame(0);
    const frame1 = [...calls.tracePoints];
    assert.ok(frame1.length > 0, 'expected a drawn trace even with no trigger edge');

    calls.tracePoints = [];
    stepFrame(33);
    const frame2 = [...calls.tracePoints];

    assert.notDeepEqual(frame1, frame2, 'an untriggered pad must still visibly scroll frame to frame');

    live.destroy();
  });
});

test('scope: live scope draws a tiny gain readout — dB while playing, "silent" at the floor', () => {
  withMockRaf(({ stepFrame }) => {
    const calls = {};
    const canvas = makeCanvas(calls);
    const analyser = makeCustomAnalyser({ sample: (i) => Math.sin(i / 4) * 0.05 });
    const live = scope.attachLiveScope(canvas, analyser);
    stepFrame(0);
    assert.match(calls.fillTexts[0], /^×[\d.]+ \(-?[\d.]+ dB\)$/);
    live.destroy();
  });
});

// --------------------------------------------------------------------------
// Scope tests — attachMultiScope
// --------------------------------------------------------------------------

const MULTI_TRACKS = ['pad', 'arp', 'melody', 'bass', 'texture', 'percussion'];
const FALLBACK_GRID_COLOR = 'rgba(245, 182, 66, 0.16)'; // matches scope.js's private FALLBACK_GRID

function makeMockEngine({ running = true, analysers = {} } = {}) {
  const listeners = new Map();
  return {
    running,
    getAnalysers() { return analysers; },
    on(type, cb) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(cb);
      return () => listeners.get(type)?.delete(cb);
    },
    emit(type, payload) {
      for (const cb of [...(listeners.get(type) || [])]) cb(payload);
    },
    listenerCount(type) { return listeners.get(type)?.size || 0; },
  };
}

function traceColorsDrawn(calls) {
  return Object.keys(calls.pointsByColor || {}).filter((c) => c !== FALLBACK_GRID_COLOR);
}

test('multiScope: draws one trace per selected track, each in its own colour (fallback hues)', () => {
  withMockRaf(({ stepFrame }) => {
    const calls = {};
    const canvas = makeCanvas(calls);
    const analysers = Object.fromEntries(MULTI_TRACKS.map((t) => [t, makeCustomAnalyser({ sample: (i) => Math.sin(i / 4) * 0.05 })]));
    const engine = makeMockEngine({ analysers });
    const live = scope.attachMultiScope(canvas, engine);
    assert.equal(typeof live.destroy, 'function');
    assert.equal(typeof live.setTracks, 'function');

    stepFrame(0);
    const colors = traceColorsDrawn(calls);
    assert.equal(colors.length, 6, `expected 6 distinct trace colours, got ${colors.length}: ${colors}`);
    assert.equal(new Set(colors).size, 6, 'fallback hues must be distinct per track');
    assert.deepEqual(calls.fillTexts, MULTI_TRACKS, 'legend must label every selected track, in order');

    live.destroy();
  });
});

test('multiScope: a silent track draws no trace, but stays in the legend', () => {
  withMockRaf(({ stepFrame }) => {
    const calls = {};
    const canvas = makeCanvas(calls);
    const analysers = {
      pad: makeCustomAnalyser({ sample: (i) => Math.sin(i / 4) * 0.05 }), // loud
      arp: makeCustomAnalyser({ sample: (i) => Math.sin(i * 1.7) * 0.0005 }), // sub-floor
    };
    const engine = makeMockEngine({ analysers });
    const live = scope.attachMultiScope(canvas, engine, { tracks: ['pad', 'arp'] });

    stepFrame(0);
    const colors = traceColorsDrawn(calls);
    assert.equal(colors.length, 1, 'only the loud track draws a trace');
    assert.deepEqual(calls.fillTexts, ['pad', 'arp'], 'the silent track still gets a legend label');

    live.destroy();
  });
});

test('multiScope: setTracks() narrows the drawn + legend set', () => {
  withMockRaf(({ stepFrame }) => {
    const calls = {};
    const canvas = makeCanvas(calls);
    const analysers = Object.fromEntries(MULTI_TRACKS.map((t) => [t, makeCustomAnalyser({ sample: (i) => Math.sin(i / 4) * 0.05 })]));
    const engine = makeMockEngine({ analysers });
    const live = scope.attachMultiScope(canvas, engine);

    stepFrame(0);
    assert.equal(traceColorsDrawn(calls).length, 6);

    live.setTracks(['bass', 'melody']);
    calls.pointsByColor = {};
    calls.fillTexts = [];
    stepFrame(40); // past the 30fps budget, so this tick actually draws
    assert.equal(traceColorsDrawn(calls).length, 2, 'narrowed selection must draw only 2 traces');
    assert.deepEqual(calls.fillTexts, ['bass', 'melody']);

    // Unknown ids are dropped silently, known order preserved.
    live.setTracks(['percussion', 'not-a-track', 'pad']);
    calls.pointsByColor = {};
    calls.fillTexts = [];
    stepFrame(80);
    assert.equal(traceColorsDrawn(calls).length, 2);
    assert.deepEqual(calls.fillTexts, ['percussion', 'pad']);

    live.destroy();
  });
});

test('multiScope: per-trace auto-gain is independent — a quiet track still reads as a visible trace', () => {
  withMockRaf(({ stepFrame }) => {
    const calls = {};
    const canvas = makeCanvas(calls);
    const analysers = {
      pad: makeCustomAnalyser({ sample: (i) => Math.sin(i / 4) * 0.3 }), // loud
      arp: makeCustomAnalyser({ sample: (i) => Math.sin(i / 4) * 0.03 }), // quiet, above floor
    };
    const engine = makeMockEngine({ analysers });
    const live = scope.attachMultiScope(canvas, engine, { tracks: ['pad', 'arp'] });

    stepFrame(0);
    const byColor = calls.pointsByColor;
    const spans = Object.entries(byColor)
      .filter(([color]) => color !== FALLBACK_GRID_COLOR)
      .map(([, ys]) => Math.max(...ys) - Math.min(...ys));
    assert.equal(spans.length, 2);
    for (const span of spans) {
      assert.ok(
        span >= 0.3 * canvas.height,
        `expected both the loud and the quiet-but-audible track to read as a visible trace, got span ${span}`
      );
    }

    live.destroy();
  });
});

test('multiScope: draws the shared graticule exactly once per frame regardless of track count', () => {
  withMockRaf(({ stepFrame }) => {
    const calls = {};
    const canvas = makeCanvas(calls);
    const analysers = Object.fromEntries(MULTI_TRACKS.map((t) => [t, makeCustomAnalyser({ sample: (i) => Math.sin(i / 4) * 0.05 })]));
    const engine = makeMockEngine({ analysers });
    const live = scope.attachMultiScope(canvas, engine);
    stepFrame(0);
    const backgroundFills = calls.fillRects.filter((r) => r.w === canvas.width && r.h === canvas.height);
    assert.equal(backgroundFills.length, 1, 'exactly one background fill (the shared graticule), not one per track');
    live.destroy();
  });
});

test('multiScope: analysers are re-fetched on the engine "state" event, not polled every frame', () => {
  withMockRaf(({ stepFrame }) => {
    const calls = {};
    const canvas = makeCanvas(calls);
    const engine = makeMockEngine({ running: false, analysers: {} });
    const live = scope.attachMultiScope(canvas, engine);

    stepFrame(0);
    assert.equal(traceColorsDrawn(calls).length, 0, 'not running yet: no analysers, no traces');

    // Engine starts; analysers become available; only a 'state' event (or
    // tab-visible-again) makes attachMultiScope pick them up.
    engine.running = true;
    engine.getAnalysers = () => ({ pad: makeCustomAnalyser({ sample: (i) => Math.sin(i / 4) * 0.05 }) });
    calls.pointsByColor = {};
    stepFrame(33);
    assert.equal(traceColorsDrawn(calls).length, 0, 'must not pick up the new analyser without a state event');

    engine.emit('state', { running: true });
    calls.pointsByColor = {};
    stepFrame(66);
    assert.equal(traceColorsDrawn(calls).length, 1, 'the state event must trigger the re-fetch');

    live.destroy();
    assert.equal(engine.listenerCount('state'), 0, 'destroy must unsubscribe from the engine');
  });
});

test('multiScope: identity change (context rebuild) is picked up on tab-visible-again', () => {
  withMockRaf(({ stepFrame }) => {
    const calls = {};
    const canvas = makeCanvas(calls);
    const analyserA = makeCustomAnalyser({ sample: (i) => Math.sin(i / 4) * 0.05 });
    const engine = makeMockEngine({ analysers: { pad: analyserA } });
    const live = scope.attachMultiScope(canvas, engine, { tracks: ['pad'] });
    stepFrame(0);
    assert.equal(traceColorsDrawn(calls).length, 1);

    // A context rebuild swaps analyser identity without a 'state' event.
    const analyserB = makeCustomAnalyser({ sample: () => 0 }); // silent replacement
    engine.getAnalysers = () => ({ pad: analyserB });
    mockDocument.hidden = true;
    for (const cb of [...(docListeners.get('visibilitychange') || [])]) cb();
    mockDocument.hidden = false;
    for (const cb of [...(docListeners.get('visibilitychange') || [])]) cb();
    calls.pointsByColor = {};
    stepFrame(33);
    assert.equal(traceColorsDrawn(calls).length, 0, 'must have switched to the new (silent) analyser');

    live.destroy();
  });
});

test('multiScope: pauses when hidden and via IntersectionObserver, like the single live scope', () => {
  withMockRaf(({ rafCbs }) => {
    let ioCallback = null;
    const prevIO = globalThis.IntersectionObserver;
    globalThis.IntersectionObserver = class {
      constructor(cb) { ioCallback = cb; }
      observe() {}
      disconnect() {}
    };
    try {
      const calls = {};
      const canvas = makeCanvas(calls);
      const engine = makeMockEngine({ analysers: { pad: makeCustomAnalyser({ sample: (i) => Math.sin(i / 4) * 0.05 }) } });
      const live = scope.attachMultiScope(canvas, engine);
      assert.equal(rafCbs.size, 1, 'a frame must be scheduled');

      ioCallback([{ isIntersecting: false }]);
      assert.equal(rafCbs.size, 0, 'scrolling out of view must stop the loop');
      ioCallback([{ isIntersecting: true }]);
      assert.equal(rafCbs.size, 1, 'scrolling back into view must resume the loop');

      mockDocument.hidden = true;
      for (const cb of [...(docListeners.get('visibilitychange') || [])]) cb();
      assert.equal(rafCbs.size, 0, 'hidden document must pause the loop');
      mockDocument.hidden = false;
      for (const cb of [...(docListeners.get('visibilitychange') || [])]) cb();
      assert.equal(rafCbs.size, 1, 'visible again must resume the loop');

      live.destroy();
      assert.equal(rafCbs.size, 0, 'destroy must cancel the pending frame');
    } finally {
      if (prevIO === undefined) delete globalThis.IntersectionObserver;
      else globalThis.IntersectionObserver = prevIO;
    }
  });
});

test('multiScope: caps at 30fps like the single live scope', () => {
  withMockRaf(({ stepFrame }) => {
    const calls = {};
    const canvas = makeCanvas(calls);
    const engine = makeMockEngine({ analysers: { pad: makeCustomAnalyser({ sample: (i) => Math.sin(i / 4) * 0.05 }) } });
    const live = scope.attachMultiScope(canvas, engine);

    stepFrame(0);
    const afterFirst = calls.stroke;
    stepFrame(10); // inside the ~33.3ms/30fps budget
    assert.equal(calls.stroke, afterFirst, 'must skip a frame inside the 30fps budget');
    stepFrame(40); // past the budget
    assert.ok(calls.stroke > afterFirst, 'must draw once the budget has elapsed');

    live.destroy();
  });
});

test('multiScope: reuses one sample buffer per track across frames (no per-frame allocation)', () => {
  withMockRaf(({ stepFrame }) => {
    const calls = {};
    const canvas = makeCanvas(calls);
    let padBufs = new Set();
    let arpBufs = new Set();
    const padAnalyser = {
      fftSize: 8192,
      getFloatTimeDomainData(buf) {
        padBufs.add(buf);
        for (let i = 0; i < buf.length; i++) buf[i] = Math.sin(i / 4) * 0.05;
      },
    };
    const arpAnalyser = {
      fftSize: 8192,
      getFloatTimeDomainData(buf) {
        arpBufs.add(buf);
        for (let i = 0; i < buf.length; i++) buf[i] = Math.sin(i / 3) * 0.05;
      },
    };
    const engine = makeMockEngine({ analysers: { pad: padAnalyser, arp: arpAnalyser } });
    const live = scope.attachMultiScope(canvas, engine, { tracks: ['pad', 'arp'] });
    stepFrame(0);
    stepFrame(33);
    stepFrame(66);
    assert.equal(padBufs.size, 1, 'pad must reuse the same buffer instance every frame');
    assert.equal(arpBufs.size, 1, 'arp must reuse the same buffer instance every frame');
    assert.notEqual([...padBufs][0], [...arpBufs][0], 'each track must own its own buffer');
    live.destroy();
  });
});

test('multiScope: never sets shadowBlur/shadowColor during a normal frame', () => {
  withMockRaf(({ stepFrame }) => {
    const calls = {};
    const propWrites = new Set();
    const canvas = makeCanvas(calls, { propWrites });
    const engine = makeMockEngine({ analysers: { pad: makeCustomAnalyser({ sample: (i) => Math.sin(i / 4) * 0.05 }) } });
    const live = scope.attachMultiScope(canvas, engine);
    stepFrame(0);
    live.destroy();
    assert.ok(!propWrites.has('shadowBlur'), 'multi-scope must never set ctx.shadowBlur');
    assert.ok(!propWrites.has('shadowColor'), 'multi-scope must never set ctx.shadowColor');
  });
});

test('multiScope: caps devicePixelRatio backing-store sizing at 3 like the single live scope', () => {
  const calls = {};
  const canvas = makeCanvas(calls);
  const engine = makeMockEngine({ analysers: {} });
  const prevWindow = globalThis.window;
  globalThis.window = { devicePixelRatio: 4 };
  try {
    scope.attachMultiScope(canvas, engine).destroy();
    assert.equal(canvas.width, 1800, 'backing store must clamp to dpr 3, not 4');
    assert.equal(canvas.height, 900);
  } finally {
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
  }
});

test('multiScope: degenerate inputs return inert handles, never throw', () => {
  const calls = {};
  const canvas = makeCanvas(calls);
  const engine = makeMockEngine();
  scope.attachMultiScope(null, engine).destroy();
  scope.attachMultiScope(canvas, null).destroy();
  const inert = scope.attachMultiScope({}, engine);
  inert.setTracks(['pad']);
  inert.destroy();
});

// --------------------------------------------------------------------------
// Scope tests — attachMultiScope registry-driven track list (engine.getTracks())
// --------------------------------------------------------------------------

const REGISTRY_TRACKS = [
  { id: 'pad', label: 'Pad', builtin: true, colourToken: '--track-pad', family: 'melodic' },
  { id: 'bass', label: 'Bass', builtin: true, colourToken: '--track-bass', family: 'melodic' },
  { id: 'melody', label: 'Melody', builtin: true, colourToken: '--track-melody', family: 'melodic' },
  { id: 'texture', label: 'Texture', builtin: true, colourToken: '--track-texture', family: 'melodic' },
  { id: 'arp', label: 'Arp', builtin: true, colourToken: '--track-arp', family: 'melodic' },
  { id: 'percussion', label: 'Percussion', builtin: true, colourToken: '--track-percussion', family: 'percussive' },
  { id: 'drone', label: 'Drone', builtin: false, colourToken: '--track-drone', family: 'melodic' },
];

function makeRegistryEngine({ running = true, analysers = {}, tracks = REGISTRY_TRACKS } = {}) {
  const engine = makeMockEngine({ running, analysers });
  engine.getTracks = () => tracks;
  return engine;
}

test('multiScope: registry-driven track list — a 7-track engine.getTracks() draws 7 traces, default selection follows its order', () => {
  withMockRaf(({ stepFrame }) => {
    const calls = {};
    const canvas = makeCanvas(calls);
    const trackIds = REGISTRY_TRACKS.map((t) => t.id);
    const analysers = Object.fromEntries(trackIds.map((t) => [t, makeCustomAnalyser({ sample: (i) => Math.sin(i / 4) * 0.05 })]));
    const engine = makeRegistryEngine({ analysers });
    const live = scope.attachMultiScope(canvas, engine);

    stepFrame(0);
    const colors = traceColorsDrawn(calls);
    assert.equal(colors.length, 7, `expected 7 distinct trace colours, got ${colors.length}: ${colors}`);
    assert.equal(new Set(colors).size, 7, 'fallback hues must be distinct per registry track');
    assert.deepEqual(calls.fillTexts, trackIds, 'canvas legend must label every registry track, in registry order');

    live.destroy();
  });
});

test('multiScope: registry-driven track list — DOM legend uses registry labels, one button per registry track, in order', () => {
  const calls = {};
  const canvas = makeCanvas(calls);
  const legendContainer = mockElement('div');
  const engine = makeRegistryEngine({ analysers: {} });
  const live = scope.attachMultiScope(canvas, engine, { legendContainer });

  assert.equal(legendContainer.children.length, 7, 'one legend button per registry track');
  assert.deepEqual(
    legendButtonIds(legendContainer),
    REGISTRY_TRACKS.map((t) => t.label),
    'legend labels must prefer the registry label over the raw id',
  );

  live.destroy();
});

test('multiScope: registry-driven track list — falls back to the canonical six when the engine has no getTracks()', () => {
  withMockRaf(({ stepFrame }) => {
    const calls = {};
    const canvas = makeCanvas(calls);
    const analysers = Object.fromEntries(MULTI_TRACKS.map((t) => [t, makeCustomAnalyser({ sample: (i) => Math.sin(i / 4) * 0.05 })]));
    const engine = makeMockEngine({ analysers }); // no getTracks()
    const live = scope.attachMultiScope(canvas, engine);

    stepFrame(0);
    assert.deepEqual(calls.fillTexts, MULTI_TRACKS, 'without a registry, the legend must draw the hardcoded canonical six, in order');

    live.destroy();
  });
});

test('multiScope: registry-driven track list — a malformed getTracks() (bad entry) falls back rather than half-applying', () => {
  withMockRaf(({ stepFrame }) => {
    const calls = {};
    const canvas = makeCanvas(calls);
    const analysers = Object.fromEntries(MULTI_TRACKS.map((t) => [t, makeCustomAnalyser({ sample: (i) => Math.sin(i / 4) * 0.05 })]));
    const engine = makeMockEngine({ analysers });
    engine.getTracks = () => [{ id: 'pad', label: 'Pad' }, { label: 'Missing id' }];
    const live = scope.attachMultiScope(canvas, engine);

    stepFrame(0);
    assert.deepEqual(calls.fillTexts, MULTI_TRACKS, 'a malformed registry must fall back to the full hardcoded six, not a partial list');

    live.destroy();
  });
});

test('multiScope: registry-driven track list — per-lane colour prefers entry.colourToken', () => {
  const prevGetComputedStyle = globalThis.getComputedStyle;
  globalThis.getComputedStyle = () => ({
    getPropertyValue(name) {
      // Deliberately NOT --track-<id>: proves the fetched colour comes from
      // the registry's own colourToken field, not a re-derived lookup.
      return name === '--custom-drone-colour' ? '#00ff00' : '';
    },
  });
  try {
    withMockRaf(({ stepFrame }) => {
      const calls = {};
      const canvas = makeCanvas(calls);
      const analysers = { drone: makeCustomAnalyser({ sample: (i) => Math.sin(i / 4) * 0.05 }) };
      const engine = makeRegistryEngine({
        analysers,
        tracks: [{ id: 'drone', label: 'Drone', builtin: false, colourToken: '--custom-drone-colour', family: 'melodic' }],
      });
      const live = scope.attachMultiScope(canvas, engine);

      stepFrame(0);
      assert.ok(
        Object.keys(calls.pointsByColor || {}).includes('#00ff00'),
        `expected the drone trace to use its registry colourToken (#00ff00), got: ${Object.keys(calls.pointsByColor || {})}`,
      );

      live.destroy();
    });
  } finally {
    if (prevGetComputedStyle === undefined) delete globalThis.getComputedStyle;
    else globalThis.getComputedStyle = prevGetComputedStyle;
  }
});

// --------------------------------------------------------------------------
// Scope tests — attachMultiScope DOM legend (opts.legendContainer)
// --------------------------------------------------------------------------

function legendButtonIds(container) {
  return container.children.map((btn) => btn.children[1].textContent);
}

function pressedIds(container) {
  return container.children.filter((btn) => btn.getAttribute('aria-pressed') === 'true').map((btn) => btn.children[1].textContent);
}

test('multiScope: DOM legend renders one real button per track, aria-pressed matches the initial selection', () => {
  const calls = {};
  const canvas = makeCanvas(calls);
  const legendContainer = mockElement('div');
  const engine = makeMockEngine({ analysers: {} });
  const live = scope.attachMultiScope(canvas, engine, { legendContainer, tracks: ['pad', 'bass'] });

  assert.equal(legendContainer.children.length, 6, 'one button per known track, always all six');
  assert.deepEqual(legendButtonIds(legendContainer), MULTI_TRACKS, 'canonical track order, fixed regardless of selection');
  for (const btn of legendContainer.children) assert.equal(btn.tagName, 'button');
  assert.deepEqual(pressedIds(legendContainer), ['pad', 'bass']);

  withMockRaf(({ stepFrame }) => {
    stepFrame(0);
    assert.deepEqual(calls.fillTexts, undefined, 'canvas-drawn legend must be skipped when a legendContainer is supplied');
  });

  live.destroy();
});

test('multiScope: DOM legend click toggles the track after the disambiguation delay and fires onSelectionChange', () => {
  withMockTimers(({ advance, pendingCount }) => {
    const calls = {};
    const canvas = makeCanvas(calls);
    const legendContainer = mockElement('div');
    const engine = makeMockEngine({ analysers: {} });
    const changes = [];
    const live = scope.attachMultiScope(canvas, engine, {
      legendContainer,
      tracks: ['pad', 'arp'],
      onSelectionChange: (ids) => changes.push(ids),
    });

    const arpBtn = legendContainer.children.find((b) => b.children[1].textContent === 'arp');
    arpBtn.dispatch('click');
    assert.equal(pendingCount(), 1, 'the toggle must be delayed, not immediate');
    assert.equal(arpBtn.getAttribute('aria-pressed'), 'true', 'still pressed before the delay elapses');
    assert.deepEqual(changes, [], 'onSelectionChange must not fire before the delay elapses');

    advance();
    assert.equal(arpBtn.getAttribute('aria-pressed'), 'false', 'toggled off after the delay');
    assert.deepEqual(changes, [['pad']]);

    // Toggling back on appends to the end of the drawn/z-order list.
    arpBtn.dispatch('click');
    advance();
    assert.equal(arpBtn.getAttribute('aria-pressed'), 'true');
    assert.deepEqual(changes[1], ['pad', 'arp'], 're-enabling must append, not reorder to canonical position');

    live.destroy();
  });
});

test('multiScope: DOM legend dblclick solos a track; a second dblclick on it restores the prior selection', () => {
  withMockTimers(() => {
    const calls = {};
    const canvas = makeCanvas(calls);
    const legendContainer = mockElement('div');
    const engine = makeMockEngine({ analysers: {} });
    const changes = [];
    const live = scope.attachMultiScope(canvas, engine, {
      legendContainer,
      tracks: ['pad', 'bass', 'melody'],
      onSelectionChange: (ids) => changes.push(ids),
    });

    const btnFor = (id) => legendContainer.children.find((b) => b.children[1].textContent === id);
    const doubleClick = (btn) => {
      btn.dispatch('click');
      btn.dispatch('click'); // cancels the first click's pending toggle
      btn.dispatch('dblclick');
    };

    doubleClick(btnFor('melody'));
    assert.deepEqual(pressedIds(legendContainer), ['melody'], 'solo must leave only the double-clicked track on');
    assert.deepEqual(changes[changes.length - 1], ['melody']);

    // Soloing a DIFFERENT track while one is already soloed must not
    // overwrite the remembered pre-solo selection.
    doubleClick(btnFor('bass'));
    assert.deepEqual(pressedIds(legendContainer), ['bass']);

    doubleClick(btnFor('bass')); // second dblclick on the now-soloed track: restore
    assert.deepEqual(pressedIds(legendContainer).sort(), ['bass', 'melody', 'pad'], 'must restore the ORIGINAL selection, not the solo before it');
    assert.deepEqual(changes[changes.length - 1].slice().sort(), ['bass', 'melody', 'pad']);

    // No stray toggle from the two cancelled single clicks in each doubleClick().
    assert.equal(changes.length, 3, 'exactly one onSelectionChange per dblclick solo/restore, no extra toggles');

    live.destroy();
  });
});

test('multiScope: Alt/Option-click on a legend key solos it at once, with no toggle and no double-click', () => {
  withMockTimers(({ pendingCount }) => {
    const calls = {};
    const canvas = makeCanvas(calls);
    const legendContainer = mockElement('div');
    const engine = makeMockEngine({ analysers: {} });
    const changes = [];
    const live = scope.attachMultiScope(canvas, engine, {
      legendContainer,
      tracks: ['pad', 'bass', 'melody'],
      onSelectionChange: (ids) => changes.push(ids),
    });
    const btnFor = (id) => legendContainer.children.find((b) => b.children[1].textContent === id);

    btnFor('bass').dispatch('click', { altKey: true });
    assert.deepEqual(pressedIds(legendContainer), ['bass'], 'Alt-click must solo immediately');
    assert.deepEqual(changes, [['bass']], 'one selection change, from the solo');
    assert.equal(pendingCount(), 0, 'no toggle timer left behind');

    btnFor('bass').dispatch('click', { altKey: true }); // second Alt-click on the soloed key restores
    assert.deepEqual(pressedIds(legendContainer).sort(), ['bass', 'melody', 'pad']);

    live.destroy();
  });
});

test('multiScope: pressing and holding a legend key solos it, and the release click does not toggle it back', () => {
  withMockTimers(({ advance, pendingCount }) => {
    const calls = {};
    const canvas = makeCanvas(calls);
    const legendContainer = mockElement('div');
    const engine = makeMockEngine({ analysers: {} });
    const changes = [];
    const live = scope.attachMultiScope(canvas, engine, {
      legendContainer,
      tracks: ['pad', 'bass', 'melody'],
      onSelectionChange: (ids) => changes.push(ids),
    });
    const btnFor = (id) => legendContainer.children.find((b) => b.children[1].textContent === id);
    const melody = btnFor('melody');

    melody.dispatch('pointerdown', { button: 0 });
    assert.equal(pendingCount(), 1, 'the hold is a timer');
    advance(); // the hold elapses
    assert.deepEqual(pressedIds(legendContainer), ['melody'], 'a hold solos');
    melody.dispatch('pointerup', { button: 0 });
    melody.dispatch('click'); // the click that ends the hold
    advance();
    assert.deepEqual(pressedIds(legendContainer), ['melody'], 'the release click must not toggle the soloed key off');
    assert.equal(changes.length, 1, 'exactly one change: the solo');

    // Released early, it is just a click again: a toggle after the window.
    const bass = btnFor('bass');
    bass.dispatch('pointerdown', { button: 0 });
    bass.dispatch('pointerup', { button: 0 });
    assert.equal(pendingCount(), 0, 'releasing before the hold elapses cancels it');
    bass.dispatch('click');
    advance();
    assert.deepEqual(pressedIds(legendContainer).sort(), ['bass', 'melody'], 'a short tap still toggles');

    live.destroy();
  });
});

test('multiScope: a plain click after a solo does not later trigger a stale restore', () => {
  withMockTimers(({ advance }) => {
    const calls = {};
    const canvas = makeCanvas(calls);
    const legendContainer = mockElement('div');
    const engine = makeMockEngine({ analysers: {} });
    const live = scope.attachMultiScope(canvas, engine, { legendContainer, tracks: ['pad'] });
    const btnFor = (id) => legendContainer.children.find((b) => b.children[1].textContent === id);

    btnFor('pad').dispatch('click');
    btnFor('pad').dispatch('click');
    btnFor('pad').dispatch('dblclick'); // solo pad (already the only one — pressed stays ['pad'])
    assert.deepEqual(pressedIds(legendContainer), ['pad']);

    btnFor('bass').dispatch('click'); // a plain toggle must clear the pending solo-restore
    advance();
    assert.deepEqual(pressedIds(legendContainer).sort(), ['bass', 'pad']);

    btnFor('pad').dispatch('click');
    btnFor('pad').dispatch('click');
    btnFor('pad').dispatch('dblclick'); // solo pad again — a fresh solo, not a "restore"
    assert.deepEqual(pressedIds(legendContainer), ['pad']);

    live.destroy();
  });
});

test('multiScope: programmatic setTracks() syncs the legend aria-pressed but never fires onSelectionChange', () => {
  const calls = {};
  const canvas = makeCanvas(calls);
  const legendContainer = mockElement('div');
  const engine = makeMockEngine({ analysers: {} });
  const changes = [];
  const live = scope.attachMultiScope(canvas, engine, {
    legendContainer,
    tracks: ['pad'],
    onSelectionChange: (ids) => changes.push(ids),
  });

  live.setTracks(['texture', 'percussion']);
  assert.deepEqual(pressedIds(legendContainer).sort(), ['percussion', 'texture']);
  assert.deepEqual(changes, [], 'setTracks() is the caller-driven path — it must stay silent');

  live.destroy();
});

test('multiScope: destroy() empties the legend DOM and removes its listeners', () => {
  const calls = {};
  const canvas = makeCanvas(calls);
  const legendContainer = mockElement('div');
  const engine = makeMockEngine({ analysers: {} });
  const live = scope.attachMultiScope(canvas, engine, { legendContainer });
  const padBtn = legendContainer.children.find((b) => b.children[1].textContent === 'pad');
  assert.ok(padBtn.listenerCount('click') > 0);

  live.destroy();
  assert.equal(legendContainer.children.length, 0, 'destroy must remove the legend DOM');
  assert.equal(padBtn.listenerCount('click'), 0, 'destroy must remove the click listener');
  assert.equal(padBtn.listenerCount('dblclick'), 0, 'destroy must remove the dblclick listener');
  live.destroy(); // idempotent
});

test('multiScope: a non-DOM legendContainer is ignored gracefully (falls back to the canvas legend)', () => {
  withMockRaf(({ stepFrame }) => {
    const calls = {};
    const canvas = makeCanvas(calls);
    const engine = makeMockEngine({ analysers: {} });
    const live = scope.attachMultiScope(canvas, engine, { legendContainer: { not: 'a dom element' } });
    stepFrame(0);
    assert.deepEqual(calls.fillTexts, MULTI_TRACKS, 'must fall back to the canvas-drawn legend');
    live.destroy();
  });
});

// --------------------------------------------------------------------------
// Scope tests — attachMultiScope v26: spread mode + total (master) trace
// --------------------------------------------------------------------------

// Match scope.js's private v26 constants — see the FALLBACK_GRID_COLOR
// comment above for why the test mirrors these literally instead of
// exporting them.
const V26_TOTAL_TRACE_COLOR = '#ffffff';
const V26_TOTAL_TRACE_OUTLINE_COLOR = 'rgba(8, 8, 8, 0.65)';

test('multiScope v26: spread mode gives each selected track its own non-overlapping vertical band', () => {
  withMockRaf(({ stepFrame }) => {
    const calls = {};
    const canvas = makeCanvas(calls);
    const analysers = {
      pad: makeCustomAnalyser({ sample: (i) => Math.sin(i / 4) * 0.3 }),
      bass: makeCustomAnalyser({ sample: (i) => Math.sin(i / 4) * 0.3 }),
    };
    const engine = makeMockEngine({ analysers });
    const live = scope.attachMultiScope(canvas, engine, { tracks: ['pad', 'bass'], spread: true });

    stepFrame(0);
    const byColor = calls.pointsByColor;
    const colors = Object.keys(byColor).filter((c) => c !== FALLBACK_GRID_COLOR);
    assert.equal(colors.length, 2);
    const [rangeA, rangeB] = colors.map((c) => ({ min: Math.min(...byColor[c]), max: Math.max(...byColor[c]) }));
    const overlap = Math.min(rangeA.max, rangeB.max) - Math.max(rangeA.min, rangeB.min);
    assert.ok(overlap < 0, `expected the two tracks' bands not to overlap in spread mode, got overlap ${overlap}`);

    const layout = live.getLayout();
    assert.equal(layout.spread, true);
    assert.equal(layout.bands.length, 2);
    assert.deepEqual(layout.bands.map((b) => b.id), ['pad', 'bass'], 'bands must follow selection order');
    assert.ok(layout.bands[0].bottom <= layout.bands[1].top + 1e-9, 'bands must stack top-to-bottom without overlapping');

    live.destroy();
  });
});

test('multiScope v26: spread mode draws a small canvas id label per band and skips the shared bottom legend', () => {
  withMockRaf(({ stepFrame }) => {
    const calls = {};
    const canvas = makeCanvas(calls);
    const analysers = {
      pad: makeCustomAnalyser({ sample: (i) => Math.sin(i / 4) * 0.3 }),
      bass: makeCustomAnalyser({ sample: (i) => Math.sin(i / 4) * 0.3 }),
    };
    const engine = makeMockEngine({ analysers });
    const live = scope.attachMultiScope(canvas, engine, { tracks: ['pad', 'bass'], spread: true });
    stepFrame(0);
    assert.deepEqual(calls.fillTexts, ['pad', 'bass'], 'one canvas-drawn id label per band, in band order, no shared bottom legend');
    live.destroy();
  });
});

test('multiScope v27: clicking a spread label hides all labels; any click brings them back; overlay mode is untouched', () => {
  withMockRaf(({ stepFrame }) => {
    const calls = {};
    const listeners = {};
    const canvas = makeCanvas(calls);
    canvas.addEventListener = (type, fn) => { listeners[type] = fn; };
    canvas.removeEventListener = (type) => { delete listeners[type]; };
    const analysers = {
      pad: makeCustomAnalyser({ sample: (i) => Math.sin(i / 4) * 0.3 }),
      bass: makeCustomAnalyser({ sample: (i) => Math.sin(i / 4) * 0.3 }),
    };
    const engine = makeMockEngine({ analysers });
    const live = scope.attachMultiScope(canvas, engine, { tracks: ['pad', 'bass'], spread: true });
    stepFrame(0);
    assert.deepEqual(calls.fillTexts, ['pad', 'bass'], 'labels drawn before any click');
    assert.equal(live.getSpreadLabelsHidden(), false, 'labels start visible');

    // click inside the first band's label strip (top-left corner)
    listeners.click({ offsetX: 10, offsetY: 5 });
    calls.fillTexts = [];
    stepFrame(40);
    assert.deepEqual(calls.fillTexts, [], 'label click: no labels drawn');
    assert.equal(live.getSpreadLabelsHidden(), true, 'labels reported hidden');

    // any click restores — even far from a label
    listeners.click({ offsetX: 500, offsetY: 250 });
    calls.fillTexts = [];
    stepFrame(80);
    assert.deepEqual(calls.fillTexts, ['pad', 'bass'], 'any click brings the labels back');

    // a click NOT on a label, while visible, changes nothing
    listeners.click({ offsetX: 500, offsetY: 250 });
    assert.equal(live.getSpreadLabelsHidden(), false, 'off-label click while visible is inert');

    // leaving spread mode resets: hidden labels return with overlay mode
    listeners.click({ offsetX: 10, offsetY: 5 });
    assert.equal(live.getSpreadLabelsHidden(), true);
    live.setSpread(false);
    assert.equal(live.getSpreadLabelsHidden(), false, 'overlay mode clears the hidden state');

    live.destroy();
    assert.equal(listeners.click, undefined, 'destroy removes the click listener');
  });
});

test('multiScope v26: setSpread(bool) is runtime-switchable — overlay ↔ spread without re-attaching', () => {
  withMockRaf(({ stepFrame }) => {
    const calls = {};
    const canvas = makeCanvas(calls);
    const analysers = {
      pad: makeCustomAnalyser({ sample: (i) => Math.sin(i / 4) * 0.3 }),
      bass: makeCustomAnalyser({ sample: (i) => Math.sin(i / 4) * 0.3 }),
    };
    const engine = makeMockEngine({ analysers });
    const live = scope.attachMultiScope(canvas, engine, { tracks: ['pad', 'bass'] });

    const overlapOf = (byColor) => {
      const colors = Object.keys(byColor).filter((c) => c !== FALLBACK_GRID_COLOR);
      const [a, b] = colors.map((c) => ({ min: Math.min(...byColor[c]), max: Math.max(...byColor[c]) }));
      return Math.min(a.max, b.max) - Math.max(a.min, b.min);
    };

    stepFrame(0);
    assert.ok(overlapOf(calls.pointsByColor) > 0, 'overlay mode (default): both tracks share one band and must overlap');

    live.setSpread(true);
    calls.pointsByColor = {};
    stepFrame(40);
    assert.ok(overlapOf(calls.pointsByColor) < 0, 'after setSpread(true): bands must no longer overlap');

    live.setSpread(false);
    calls.pointsByColor = {};
    stepFrame(80);
    assert.ok(overlapOf(calls.pointsByColor) > 0, 'after setSpread(false): back to one shared overlapping band');

    live.destroy();
  });
});

test('multiScope v26: total trace defaults to hidden; opts.totalAnalyser + setTotalVisible(true) draws a white trace over a dark outline', () => {
  withMockRaf(({ stepFrame }) => {
    const calls = {};
    const canvas = makeCanvas(calls);
    const engine = makeMockEngine({ analysers: {} });
    const totalAnalyser = makeCustomAnalyser({ sample: (i) => Math.sin(i / 4) * 0.4 });
    const live = scope.attachMultiScope(canvas, engine, { tracks: [], totalAnalyser });

    stepFrame(0);
    assert.ok(!Object.keys(calls.strokesByColor || {}).includes(V26_TOTAL_TRACE_COLOR), 'total trace must default to hidden');

    live.setTotalVisible(true);
    calls.strokesByColor = {};
    stepFrame(40);
    assert.ok(Object.keys(calls.strokesByColor).includes(V26_TOTAL_TRACE_COLOR), 'expected the white total trace after setTotalVisible(true)');
    assert.ok(Object.keys(calls.strokesByColor).includes(V26_TOTAL_TRACE_OUTLINE_COLOR), 'expected a dark outline stroke underneath it');

    live.setTotalVisible(false);
    calls.strokesByColor = {};
    stepFrame(80);
    assert.ok(!Object.keys(calls.strokesByColor).includes(V26_TOTAL_TRACE_COLOR), 'setTotalVisible(false) must turn it back off');

    live.destroy();
  });
});

test('multiScope v26: setTotalVisible(true) without opts.totalAnalyser is a harmless no-op', () => {
  withMockRaf(({ stepFrame }) => {
    const calls = {};
    const canvas = makeCanvas(calls);
    const engine = makeMockEngine({ analysers: {} });
    const live = scope.attachMultiScope(canvas, engine, { tracks: [] });
    live.setTotalVisible(true);
    stepFrame(0);
    assert.ok(!Object.keys(calls.pointsByColor || {}).includes(V26_TOTAL_TRACE_COLOR));
    live.destroy();
  });
});

test('multiScope v26: spread + total composition — the total band always appends after the track bands', () => {
  withMockRaf(({ stepFrame }) => {
    const calls = {};
    const canvas = makeCanvas(calls);
    const analysers = {
      pad: makeCustomAnalyser({ sample: (i) => Math.sin(i / 4) * 0.3 }),
      bass: makeCustomAnalyser({ sample: (i) => Math.sin(i / 4) * 0.3 }),
    };
    const totalAnalyser = makeCustomAnalyser({ sample: (i) => Math.sin(i / 4) * 0.4 });
    const engine = makeMockEngine({ analysers });
    const live = scope.attachMultiScope(canvas, engine, { tracks: ['pad', 'bass'], spread: true, totalAnalyser });

    stepFrame(0);
    const before = live.getLayout();
    assert.equal(before.bands.length, 2, 'total is hidden by default: 2 track bands only');

    live.setTotalVisible(true);
    calls.pointsByColor = {};
    stepFrame(40);
    const after = live.getLayout();
    assert.equal(after.bands.length, 3, 'total gets an extra band once visible');
    const padAfter = after.bands.find((b) => b.id === 'pad');
    const bassAfter = after.bands.find((b) => b.id === 'bass');
    const totalAfter = after.bands.find((b) => b.id === 'total');
    assert.ok(totalAfter, 'expected a total band');
    assert.ok(padAfter.top < bassAfter.top && bassAfter.top < totalAfter.top, 'total band must sit after every track band');

    live.destroy();
  });
});

test('multiScope v26: getLayout() before any frame has drawn falls back to a fresh CSS-box measurement', () => {
  const calls = {};
  const canvas = makeCanvas(calls);
  const engine = makeMockEngine({ analysers: {} });
  mockDocument.hidden = true; // keeps the rAF loop from ever running, so no frame has drawn yet
  try {
    const live = scope.attachMultiScope(canvas, engine, { tracks: ['pad'] });
    const layout = live.getLayout();
    assert.equal(layout.width, 600);
    assert.equal(layout.height, 300);
    assert.equal(layout.spread, false);
    assert.deepEqual(layout.bands, [{ id: null, top: 0, bottom: 300, mid: 150, height: 300 }]);
    live.destroy();
  } finally {
    mockDocument.hidden = false;
  }
});

test('multiScope v26: fullscreen-scale resize (mock 3840×2160 CSS px) — dpr cap holds, buffers survive a mid-session resize, no throw', () => {
  withMockRaf(({ stepFrame }) => {
    const calls = {};
    let rectW = 3840;
    let rectH = 2160;
    const padBufs = new Set();
    const canvas = {
      width: 0,
      height: 0,
      get clientWidth() { return rectW; },
      get clientHeight() { return rectH; },
      getContext(kind) { return kind === '2d' ? makeCtx2d(calls) : null; },
      getBoundingClientRect() { return { width: rectW, height: rectH }; },
    };
    const padAnalyser = {
      fftSize: 8192,
      getFloatTimeDomainData(buf) {
        padBufs.add(buf);
        for (let i = 0; i < buf.length; i++) buf[i] = Math.sin(i / 4) * 0.05;
      },
    };
    const totalAnalyser = makeCustomAnalyser({ sample: (i) => Math.sin(i / 3) * 0.2 });
    const engine = makeMockEngine({ analysers: { pad: padAnalyser } });
    const prevWindow = globalThis.window;
    globalThis.window = { devicePixelRatio: 4 };
    try {
      const live = scope.attachMultiScope(canvas, engine, { tracks: ['pad'], spread: true, totalAnalyser });
      live.setTotalVisible(true);

      stepFrame(0);
      assert.equal(canvas.width, 3840 * 3, 'backing store must clamp to dpr 3, not 4, at fullscreen CSS size');
      assert.equal(canvas.height, 2160 * 3);
      const layout1 = live.getLayout();
      assert.equal(layout1.width, 3840);
      assert.equal(layout1.height, 2160);
      assert.equal(layout1.bands.length, 2);

      // Exit fullscreen: the CSS box shrinks. fitCanvas re-measures every
      // drawn frame (no ResizeObserver dependency for this module to track
      // a shrink), so the very next frame must resize cleanly.
      rectW = 1024;
      rectH = 576;
      stepFrame(40);
      assert.equal(canvas.width, 1024 * 3);
      assert.equal(canvas.height, 576 * 3);
      const layout2 = live.getLayout();
      assert.equal(layout2.width, 1024);
      assert.equal(layout2.height, 576);

      stepFrame(80);
      assert.equal(padBufs.size, 1, 'the per-track sample buffer must be reused across a resize, not reallocated');

      live.destroy();
    } finally {
      if (prevWindow === undefined) delete globalThis.window;
      else globalThis.window = prevWindow;
    }
  });
});

// --------------------------------------------------------------------------
// Runner
// --------------------------------------------------------------------------

let failures = 0;
for (const [name, fn] of tests) {
  try {
    await fn();
    console.log(`ok   ${name}`);
  } catch (error) {
    failures += 1;
    console.error(`FAIL ${name}\n     ${error.stack || error.message}`);
  }
}
console.log(`\n${tests.length - failures}/${tests.length} passed`);
process.exit(failures ? 1 : 0);
