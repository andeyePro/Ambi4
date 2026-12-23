/**
 * The v0.0.56 dial gesture contract — run with:
 *   node tests/knob-gesture.mjs
 *
 * This is the file the ladder asked for BEFORE the gesture rebuild rather than
 * after it: knobscope-smoke.mjs exercises click-to-toggle, double-click reset
 * and the inside/outside-face zone scheme, all three of which the rebuild
 * deletes, so the new behaviour needed somewhere to be specified that was not
 * "whatever the code now does".
 *
 * "Feels right on a phone" is not a gate. Axis lock, re-arm, nearest-end grab,
 * push-through, spread open/close and the reset tap are all decidable from a
 * pointer sequence, so they are decided here.
 *
 * The mock DOM carries getBoundingClientRect — without it knob.js cannot tell
 * the hub from the rim and every press degrades to plain single-value drag,
 * which would quietly pass half of these tests for the wrong reason.
 */

import assert from 'node:assert/strict';
import { createKnob } from '../src/scripts/knob.js';

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

// --------------------------------------------------------------------------
// Mock DOM
// --------------------------------------------------------------------------

// A 100×100 knob at the viewport origin: centre (50,50), face radius 31,
// hub radius 31 × 0.45 ≈ 13.95. Every coordinate below is in that frame.
const KNOB_RECT = { left: 0, top: 0, width: 100, height: 100 };

function mockElement(tag) {
  const listeners = new Map();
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
    appendChild(child) { child.parentNode = this; this.children.push(child); return child; },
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
    getBoundingClientRect() { return { ...KNOB_RECT, right: KNOB_RECT.left + KNOB_RECT.width, bottom: KNOB_RECT.top + KNOB_RECT.height }; },
    setPointerCapture() {},
    releasePointerCapture() {},
    focus() {},
    querySelector() { return null; },
  };
  Object.defineProperty(el, 'textContent', {
    get() {
      if (this.children.length) return this.children.map((c) => (c.nodeType === 3 ? c.textContent : c.textContent || '')).join('');
      return textContentValue;
    },
    set(v) { this.children.length = 0; textContentValue = String(v); },
  });
  return el;
}

globalThis.document = {
  createElement: (tag) => mockElement(tag),
  createElementNS: (_ns, tag) => mockElement(tag),
  createTextNode: (text) => ({ nodeType: 3, textContent: String(text) }),
  addEventListener() {},
  removeEventListener() {},
};

// --------------------------------------------------------------------------
// Helpers
// --------------------------------------------------------------------------

function makeKnob(overrides = {}) {
  const seen = [];
  const container = mockElement('div');
  const handle = createKnob(container, {
    label: 'Test',
    min: 0,
    max: 100,
    value: 50,
    onInput: (v) => seen.push(v),
    ...overrides,
  });
  return { handle, seen, el: handle.el };
}

/** Find a descendant by its data-role attribute. */
function byRole(el, role) {
  if (el.getAttribute && el.getAttribute('data-role') === role) return el;
  for (const child of el.children || []) {
    const found = byRole(child, role);
    if (found) return found;
  }
  return null;
}

const CENTRE = { x: 50, y: 50 };

/** Press, move through a list of offsets from the press point, release. */
function drag(el, from, offsets, opts = {}) {
  el.dispatch('pointerdown', { clientX: from.x, clientY: from.y, button: 0, pointerId: 1, ...opts });
  for (const [dx, dy] of offsets) {
    el.dispatch('pointermove', { clientX: from.x + dx, clientY: from.y + dy, pointerId: 1, ...opts });
  }
  const last = offsets.length ? offsets[offsets.length - 1] : [0, 0];
  el.dispatch('pointerup', { clientX: from.x + last[0], clientY: from.y + last[1], pointerId: 1, ...opts });
}

function tap(el, at) {
  el.dispatch('pointerdown', { clientX: at.x, clientY: at.y, button: 0, pointerId: 1 });
  el.dispatch('pointerup', { clientX: at.x, clientY: at.y, pointerId: 1 });
}

const last = (arr) => arr[arr.length - 1];

// --------------------------------------------------------------------------
// Axis lock
// --------------------------------------------------------------------------

test('nothing moves before the lock threshold', () => {
  const { el, seen } = makeKnob();
  // 5 px is inside LOCK_PX (6): a hand resting on the control is not a gesture.
  // Started OFF the hub, because a press-and-release on the hub is now the
  // zero button and would fire on release.
  drag(el, { x: 90, y: 50 }, [[0, -3], [0, -5]]);
  assert.equal(seen.length, 0);
});

test('a vertical drag past the threshold moves the value, not the spread', () => {
  const { el, seen } = makeKnob();
  drag(el, { x: 50, y: 90 }, [[0, -20], [0, -40]]);
  assert.ok(seen.length > 0, 'expected the drag to commit something');
  assert.equal(typeof last(seen), 'number', 'a vertical drag must stay single-valued');
  assert.ok(last(seen) > 50, `drag up should raise the value, got ${last(seen)}`);
});

test('a horizontal drag past the threshold opens a spread, not a value change', () => {
  const { el, seen } = makeKnob();
  drag(el, { x: 50, y: 90 }, [[20, 0], [40, 0]]);
  const v = last(seen);
  assert.equal(typeof v, 'object', `a horizontal drag must open a span, got ${JSON.stringify(v)}`);
  // Opened about the value it started from, so the midpoint is unchanged.
  assert.equal((v.min + v.max) / 2, 50, 'the span must open about the existing value');
  assert.ok(v.max > v.min, 'the span must have width');
});

test('the axis that wins is the larger of |dx| and |dy| at the moment of lock', () => {
  const { el, seen } = makeKnob();
  // Mostly sideways, slightly up: still a spread. The rejected diagonal scheme
  // would have moved both and made this ambiguous.
  drag(el, { x: 50, y: 90 }, [[10, -4], [40, -8]]);
  assert.equal(typeof last(seen), 'object');
});

test('the locked axis owns the rest of the gesture', () => {
  const { el, seen } = makeKnob();
  // Lock vertical, then swing hard sideways without returning to the origin:
  // the spread must never open.
  drag(el, { x: 50, y: 90 }, [[0, -20], [60, -22], [60, -40]]);
  assert.ok(seen.every((v) => typeof v === 'number'), 'a locked value axis must not start spreading');
});

test('returning to the origin re-arms the axis', () => {
  const { el, seen } = makeKnob();
  el.dispatch('pointerdown', { clientX: 50, clientY: 90, button: 0, pointerId: 1 });
  // Lock vertical …
  el.dispatch('pointermove', { clientX: 50, clientY: 70, pointerId: 1 });
  assert.equal(typeof last(seen), 'number');
  // … come back inside REARM_PX of where the press started …
  el.dispatch('pointermove', { clientX: 51, clientY: 88, pointerId: 1 });
  // … and go sideways: the gesture is allowed to change its mind.
  el.dispatch('pointermove', { clientX: 90, clientY: 88, pointerId: 1 });
  el.dispatch('pointerup', { clientX: 90, clientY: 88, pointerId: 1 });
  assert.equal(typeof last(seen), 'object', 'after re-arming, a sideways drag must spread');
});

// --------------------------------------------------------------------------
// Spread
// --------------------------------------------------------------------------

test('dragging left closes a spread back to a single value', () => {
  const { el, seen } = makeKnob({ value: { min: 30, max: 70 } });
  drag(el, { x: 50, y: 90 }, [[-30, 0], [-120, 0]]);
  assert.equal(typeof last(seen), 'number', 'narrowing past zero must collapse to a single value');
  assert.equal(last(seen), 50, 'the collapsed value is the midpoint the span had');
});

test('a spread cannot be pushed outside the knob bounds', () => {
  const { el, seen } = makeKnob({ value: 10 });
  drag(el, { x: 50, y: 90 }, [[20, 0], [400, 0]]);
  const v = last(seen);
  assert.equal(typeof v, 'object');
  assert.ok(v.min >= 0 && v.max <= 100, `span escaped its bounds: ${JSON.stringify(v)}`);
});

test('a dial already at its ceiling still opens a span, one-sided', () => {
  // The symmetric-only rule failed here in the worst possible way: silently.
  // A Volume or a Reprise sitting at 100% is exactly where someone reaches
  // for variation, and the gesture did nothing at all.
  const { el, seen } = makeKnob({ value: 100 });
  drag(el, { x: 50, y: 90 }, [[20, 0], [40, 0]]);
  const v = last(seen);
  assert.equal(typeof v, 'object', 'a dial at its ceiling must still be able to spread');
  assert.equal(v.max, 100);
  assert.ok(v.min < 100, 'the span must have width');
});

test('a dial at its floor opens a span the same way', () => {
  const { el, seen } = makeKnob({ value: 0 });
  drag(el, { x: 50, y: 90 }, [[20, 0], [40, 0]]);
  const v = last(seen);
  assert.equal(typeof v, 'object');
  assert.equal(v.min, 0);
  assert.ok(v.max > 0);
});

test('the width the gesture asked for survives being pushed off a bound', () => {
  // 40 px of travel on a 200 px full-spread scale over a 0–100 range is a
  // half-width of 20, so a width of 40 either way.
  const centred = makeKnob({ value: 50 });
  drag(centred.el, { x: 50, y: 90 }, [[20, 0], [40, 0]]);
  const a = last(centred.seen);
  const atCeiling = makeKnob({ value: 100 });
  drag(atCeiling.el, { x: 50, y: 90 }, [[20, 0], [40, 0]]);
  const b = last(atCeiling.seen);
  assert.equal(b.max - b.min, a.max - a.min, 'a span at a bound must keep the width, not half of it');
});

test('an enumeration ignores the horizontal axis entirely', () => {
  const { el, seen } = makeKnob({ allowRange: false, step: 1, max: 3, value: 1 });
  drag(el, { x: 50, y: 90 }, [[20, 0], [60, 0]]);
  assert.equal(seen.length, 0, 'a non-rangeable dial must not open a span');
});

test('spreadable is the default — a caller opts out, never in', () => {
  const { el, seen } = makeKnob(); // no allowRange passed at all
  drag(el, { x: 50, y: 90 }, [[20, 0], [40, 0]]);
  assert.equal(typeof last(seen), 'object', 'every dial spreads unless it says otherwise');
});

// --------------------------------------------------------------------------
// Which end a press grabs
// --------------------------------------------------------------------------

test('a press on the rim grabs the nearer end and moves it alone', () => {
  // Span 20–80 on a 0–100 dial over a 270° sweep: min sits at -81°, max at
  // +81°. A press on the right-hand rim is unambiguously nearer max.
  const { el, seen } = makeKnob({ value: { min: 20, max: 80 } });
  drag(el, { x: 90, y: 50 }, [[0, -20], [0, -40]]);
  const v = last(seen);
  assert.equal(typeof v, 'object');
  assert.equal(v.min, 20, 'the far end must not move');
  assert.ok(v.max > 80 || v.max === 100, `the near end should have risen, got ${v.max}`);
});

test('a press on the far rim grabs the other end', () => {
  const { el, seen } = makeKnob({ value: { min: 20, max: 80 } });
  drag(el, { x: 10, y: 50 }, [[0, -20], [0, -40]]);
  const v = last(seen);
  assert.equal(typeof v, 'object');
  assert.equal(v.max, 80, 'the far end must not move');
  assert.ok(v.min > 20, `the near end should have risen, got ${v.min}`);
});

test('a press on the hub moves both ends together, keeping the width', () => {
  const { el, seen } = makeKnob({ value: { min: 20, max: 40 } });
  drag(el, CENTRE, [[0, -20], [0, -40]]);
  const v = last(seen);
  assert.equal(typeof v, 'object');
  assert.equal(v.max - v.min, 20, 'the width must survive a hub drag');
  assert.ok(v.min > 20, 'the whole span should have moved up');
});

test('a span moved by the hub stops at the bound instead of being squashed', () => {
  const { el, seen } = makeKnob({ value: { min: 70, max: 90 } });
  drag(el, CENTRE, [[0, -20], [0, -400]]);
  const v = last(seen);
  assert.equal(v.max, 100);
  assert.equal(v.max - v.min, 20, 'the width must survive hitting the ceiling');
});

test('one end pushed past the other carries it along rather than wedging', () => {
  const { el, seen } = makeKnob({ value: { min: 20, max: 80 } });
  // Grab min (left rim) and drive it hard upward, past max.
  drag(el, { x: 10, y: 50 }, [[0, -20], [0, -400]]);
  const v = last(seen);
  assert.ok(v.min <= v.max, 'the ends must never invert');
  assert.equal(v.min, v.max, 'pushed all the way, the span collapses and travels together');
});

// --------------------------------------------------------------------------
// Tap to reset
// --------------------------------------------------------------------------

test('a double-click resets to the declared default', () => {
  const { el, seen } = makeKnob({ value: 20, defaultValue: 60 });
  el.dispatch('dblclick', {});
  assert.equal(last(seen), 60);
});

test('a double-click resets the spread too', () => {
  const { el, seen } = makeKnob({ value: { min: 10, max: 90 }, defaultValue: 60 });
  el.dispatch('dblclick', {});
  assert.equal(last(seen), 60, 'the reset must collapse a span, not just move it');
});

test('open question 39: a resetTarget asked at reset time wins over the default', () => {
  let target = 45;
  const { el, seen } = makeKnob({ value: 20, defaultValue: 60, resetTarget: () => target });
  el.dispatch('dblclick', {});
  assert.equal(last(seen), 45, 'the reset must go to the target, not the declared default');
  target = { min: 30, max: 50 };
  el.dispatch('dblclick', {});
  assert.deepEqual(last(seen), { min: 30, max: 50 }, 'a range target restores a span');
  target = null;
  el.dispatch('dblclick', {});
  assert.equal(last(seen), 60, 'a null target falls back to the declared default');
});

test('open question 39: a resetTarget that throws still resets to the default', () => {
  const { el, seen } = makeKnob({ value: 20, defaultValue: 60, resetTarget: () => { throw new Error('x'); } });
  el.dispatch('dblclick', {});
  assert.equal(last(seen), 60);
});

test('a tap outside the hub does nothing', () => {
  const { el, seen } = makeKnob({ value: 20, defaultValue: 60 });
  tap(el, { x: 90, y: 50 });
  assert.equal(seen.length, 0, 'an ordinary tap on the face must be inert, never destructive');
});

test('a single tap on the hub ZEROES the dial — the zero button', () => {
  // v0.0.63: the meaning the owner assigned the inner circle on 2026-07-27,
  // which it then spent six versions without. Zero is not default: this goes
  // to the bottom of the dial's own scale, while double-click restores the
  // default.
  const { el, seen } = makeKnob({ value: 20, defaultValue: 60 });
  tap(el, CENTRE);
  assert.equal(last(seen), 0);
  assert.equal(el.getAttribute('data-zeroed'), 'true');
});

test('the zero button collapses a spread as well', () => {
  const { el, seen } = makeKnob({ value: { min: 30, max: 70 } });
  tap(el, CENTRE);
  assert.equal(last(seen), 0, 'a zeroed dial is one value, not a span sitting at the bottom');
});

test('a dial that cannot spread has no inner circle to press', () => {
  // "You can also delete the inner circle for dials that cannot be spread."
  // Both of the hub's jobs are meaningless on an enumeration.
  const { el, seen } = makeKnob({ allowRange: false, step: 1, max: 3, value: 1 });
  assert.equal(byRole(el, 'hub'), null);
  tap(el, CENTRE);
  assert.equal(seen.length, 0, 'and pressing where it would have been does nothing');
});

test('a drag that starts on the hub is a drag, not a reset or a zero', () => {
  // defaultValue is deliberately a value the drag arithmetic cannot land on
  // by coincidence — 60 used to be reachable exactly, which made this pass and
  // fail for reasons that had nothing to do with the reset.
  const { el, seen } = makeKnob({ value: 20, defaultValue: 7 });
  drag(el, CENTRE, [[0, -20], [0, -40]]);
  assert.ok(seen.length > 0, 'the drag must commit something');
  assert.notEqual(last(seen), 7, 'travel past the tap slop must rule out the reset');
  assert.notEqual(last(seen), 0, 'and must rule out the zero button');
});

test('the keyboard reset stays an equal route, not an afterthought', () => {
  // The motor-control argument against double-click has not gone away; it is
  // answered by Backspace/Delete rather than by removing the reset.
  const { el, seen } = makeKnob({ value: 20, defaultValue: 60 });
  el.dispatch('keydown', { key: 'Backspace' });
  assert.equal(last(seen), 60);
});

test('the indicator doubles in thickness while a drag is live, and only then', () => {
  const { el } = makeKnob();
  assert.equal(el.getAttribute('data-dragging'), 'false');
  el.dispatch('pointerdown', { clientX: 50, clientY: 90, button: 0, pointerId: 1 });
  el.dispatch('pointermove', { clientX: 50, clientY: 70, pointerId: 1 });
  assert.equal(el.getAttribute('data-dragging'), 'true',
    'a live drag must be visible — an invisible pointer capture is the bug this fixes');
  el.dispatch('pointerup', { clientX: 50, clientY: 70, pointerId: 1 });
  assert.equal(el.getAttribute('data-dragging'), 'false', 'letting go must be visible too');
});

// --------------------------------------------------------------------------
// Keyboard
// --------------------------------------------------------------------------

test('Shift+Right widens the spread, Shift+Left narrows it', () => {
  const { el, seen } = makeKnob({ value: 50, step: 1 });
  el.dispatch('keydown', { key: 'ArrowRight', shiftKey: true });
  const opened = last(seen);
  assert.equal(typeof opened, 'object', 'a keyboard user must be able to CREATE a span');
  assert.equal((opened.min + opened.max) / 2, 50);
  el.dispatch('keydown', { key: 'ArrowLeft', shiftKey: true });
  assert.equal(typeof last(seen), 'number', 'narrowing past zero collapses it again');
});

test('Backspace resets to the default', () => {
  const { el, seen } = makeKnob({ value: 20, defaultValue: 60 });
  el.dispatch('keydown', { key: 'Backspace' });
  assert.equal(last(seen), 60);
});

test('Delete resets to the default', () => {
  const { el, seen } = makeKnob({ value: 20, defaultValue: 60 });
  el.dispatch('keydown', { key: 'Delete' });
  assert.equal(last(seen), 60);
});

test('plain arrows still move the value', () => {
  const { el, seen } = makeKnob({ value: 50, step: 1 });
  el.dispatch('keydown', { key: 'ArrowUp' });
  assert.equal(last(seen), 51);
  el.dispatch('keydown', { key: 'ArrowDown' });
  assert.equal(last(seen), 50);
});

// --------------------------------------------------------------------------
// fc-40: a typed number into a span whose ends agree sets both ends
// --------------------------------------------------------------------------

/** Click the readout, type into its box, press Enter. */
function typeInto(el, text) {
  const value = el.children.find((c) => c.className === 'knob-value');
  value.dispatch('click');
  const box = el.children.find((c) => c.className === 'knob-value-edit');
  assert.ok(box, 'the readout opened no typing box');
  const prefill = box.value;
  box.value = text;
  box.dispatch('keydown', { key: 'Enter' });
  return prefill;
}

test('a typed number into a collapsed span sets both ends', () => {
  const { el, seen } = makeKnob({ value: 44, rangeDefault: true });
  typeInto(el, '22');
  assert.deepEqual(last(seen), { min: 22, max: 22 });
});

test('a typed number above a collapsed span sets both ends too', () => {
  const { el, seen } = makeKnob({ value: 44, rangeDefault: true });
  el.dispatch('keydown', { key: 'ArrowUp', shiftKey: true }); // the max end is now the active one…
  el.dispatch('keydown', { key: 'ArrowDown', shiftKey: true }); // …and back onto the min: collapsed again
  typeInto(el, '70');
  assert.deepEqual(last(seen), { min: 70, max: 70 });
});

test('a collapsed span opens its typing box on the one value', () => {
  const { el } = makeKnob({ value: 44, rangeDefault: true, format: (v) => `${v} Hz`, parse: (n) => n });
  assert.equal(typeInto(el, ''), '44');
});

test('an open span still moves only the end being worked', () => {
  const { el, seen } = makeKnob({ value: { min: 20, max: 80 } });
  typeInto(el, '30');
  assert.deepEqual(last(seen), { min: 30, max: 80 });
});

// --------------------------------------------------------------------------
// fc-42: one press or notch is one shown unit
// --------------------------------------------------------------------------

// Tempo's own mapping: a 0-1 log scale over 20-220 bpm, step 0.001 (about
// 0.2 bpm at 80, which the whole-bpm readout rounds away).
const bpmOf = (t) => 20 * Math.pow(11, t);
const tOf = (b) => Math.log(Math.min(220, Math.max(20, b)) / 20) / Math.log(11);
const tempoKnob = (extra = {}) => makeKnob({
  min: 0, max: 1, step: 0.001, value: tOf(80),
  format: (t) => `${Math.round(bpmOf(t))} bpm`,
  parse: (n) => tOf(n),
  ...extra,
});
const bpmSeen = (seen) => Math.round(bpmOf(last(seen)));

test('one ArrowUp on a log-mapped Tempo is one bpm at the value it emits', () => {
  const { el, seen } = tempoKnob({ unitStep: 1 });
  el.dispatch('keydown', { key: 'ArrowUp' });
  assert.equal(bpmSeen(seen), 81);
  el.dispatch('keydown', { key: 'ArrowDown' });
  el.dispatch('keydown', { key: 'ArrowDown' });
  assert.equal(bpmSeen(seen), 79);
});

test('one wheel notch on Tempo is one bpm', () => {
  const { el, seen } = tempoKnob({ unitStep: 1 });
  el.dispatch('wheel', { deltaY: -100 });
  assert.equal(bpmSeen(seen), 81);
  el.dispatch('wheel', { deltaY: 100 });
  assert.equal(bpmSeen(seen), 80);
});

test('Page Up on Tempo is ten bpm', () => {
  const { el, seen } = tempoKnob({ unitStep: 1 });
  el.dispatch('keydown', { key: 'PageUp' });
  assert.equal(bpmSeen(seen), 90);
});

test('every press moves the readout, even on a dial with no unitStep', () => {
  // A percentage dial on a 0.001 grid: one raw step is 0.1%, which a
  // whole-percent readout rounds away.
  const { el, seen } = makeKnob({ min: 0, max: 1, step: 0.001, value: 0.5, format: (v) => `${Math.round(v * 100)}%` });
  for (let i = 1; i <= 3; i++) {
    el.dispatch('keydown', { key: 'ArrowUp' });
    assert.equal(Math.round(last(seen) * 100), 50 + i, `press ${i}`);
  }
  const { el: el2, seen: seen2 } = tempoKnob();
  el2.dispatch('keydown', { key: 'ArrowUp' });
  assert.equal(bpmSeen(seen2), 81, 'a guarded Tempo without unitStep still moves one shown bpm');
});

test('a press at the top of the scale stays put rather than looping', () => {
  const { el, seen } = tempoKnob({ unitStep: 1, value: 1 });
  el.dispatch('keydown', { key: 'ArrowUp' });
  assert.equal(seen.length, 0);
});

// --------------------------------------------------------------------------
// Display states
// --------------------------------------------------------------------------

// fc-38: a span whose ends agree reads as the one value, as the row above an
// editor does ("900 Hz", never "900 Hz – 900 Hz"); open it and both show.
const readout = (el) => el.children.find((c) => c.className === 'knob-value')?.textContent;

test('a collapsed span shows the one value, not the same number twice', () => {
  const { el } = makeKnob({ value: 40, rangeDefault: true, format: (v) => `${v} Hz` });
  assert.equal(el.children[0].getAttribute('aria-valuetext'), '40 Hz, both ends the same');
  assert.equal(readout(el), '40 Hz');
});

test('ends that only differ below the readout\'s rounding still read as one', () => {
  const { el } = makeKnob({ value: { min: 40.2, max: 40.4 }, format: (v) => `${Math.round(v)} Hz` });
  assert.equal(readout(el), '40 Hz');
  assert.equal(el.children[0].getAttribute('aria-valuetext'), '40 Hz, both ends the same');
});

test('opening the span brings both ends back to the readout', () => {
  const { el } = makeKnob({ value: 40, step: 1, rangeDefault: true, format: (v) => `${v} Hz` });
  el.dispatch('keydown', { key: 'ArrowRight', shiftKey: true });
  assert.match(readout(el), /^\d+ Hz – \d+ Hz$/);
  el.dispatch('keydown', { key: 'ArrowLeft', shiftKey: true });
  assert.equal(readout(el), '40 Hz');
});

test('a dial at its minimum with no spread reads as zeroed', () => {
  const { el } = makeKnob({ value: 0 });
  assert.equal(el.getAttribute('data-zeroed'), 'true');
});

test('a dial anywhere else does not', () => {
  const { el } = makeKnob({ value: 1 });
  assert.equal(el.getAttribute('data-zeroed'), 'false');
});

test('a spread sitting at the minimum is not zeroed — it is drifting', () => {
  const { el } = makeKnob({ value: { min: 0, max: 20 } });
  assert.equal(el.getAttribute('data-zeroed'), 'false');
});

test('the zeroed look follows the value', () => {
  const { handle, el } = makeKnob({ value: 0 });
  assert.equal(el.getAttribute('data-zeroed'), 'true');
  handle.set(40);
  assert.equal(el.getAttribute('data-zeroed'), 'false');
  handle.set(0);
  assert.equal(el.getAttribute('data-zeroed'), 'true');
});

test('the live pointer shows only inside a span', () => {
  const { handle, el } = makeKnob({ value: 50 });
  const live = byRole(el, 'live-pointer');
  assert.ok(live, 'the live pointer element must exist');
  handle.setLive(50);
  assert.equal(live.style.display, 'none', 'in single mode the main pointer already is the live value');
  handle.set({ min: 20, max: 80 });
  handle.setLive(60);
  assert.notEqual(live.style.display, 'none');
});

test('v0.0.198: inside a span the live value is printed as a number, and read aloud', () => {
  const { handle, el } = makeKnob({ value: 50 });
  const live = byRole(el, 'live-readout');
  assert.ok(live, 'the live readout element must exist');
  handle.setLive(50);
  assert.equal(live.style.display, 'none', 'single mode prints no second number');
  handle.set({ min: 20, max: 80 });
  handle.setLive(60);
  assert.notEqual(live.style.display, 'none');
  assert.ok(/^now /.test(live.textContent), `expected "now …", got "${live.textContent}"`);
  assert.ok(/now/.test(el.children[0].getAttribute('aria-valuetext')), `aria-valuetext carries the live value: ${el.children[0].getAttribute('aria-valuetext')}`);
  handle.setLive(null);
  assert.equal(live.style.display, 'none');
  assert.ok(/drifting/.test(el.children[0].getAttribute('aria-valuetext')), 'without a live value the span reads as drifting again');
});

test('the live pointer is clamped into the span and never commits', () => {
  const { handle, el, seen } = makeKnob({ value: { min: 20, max: 80 } });
  const live = byRole(el, 'live-pointer');
  handle.setLive(999);
  assert.equal(seen.length, 0, 'setLive is display-only — it must never fire onInput');
  const t = live.getAttribute('transform');
  assert.ok(/rotate\(/.test(t), `expected a rotation, got ${t}`);
  handle.setLive(null);
  assert.equal(live.style.display, 'none');
});

test('angular aiming is off for a touch pointer — vertical wins there', () => {
  // The owner's instinct, confirmed by the research he asked for: on a small
  // dial under a fingertip the reported angle is noise, and every professional
  // audio interface uses vertical drag for exactly that reason.
  const { el, seen } = makeKnob({ value: 10 });
  el.dispatch('pointerdown', { clientX: 50, clientY: 74, button: 0, pointerId: 1, pointerType: 'touch' });
  el.dispatch('pointermove', { clientX: 50, clientY: 28, pointerId: 1, pointerType: 'touch' });
  el.dispatch('pointerup', { clientX: 50, clientY: 28, pointerId: 1, pointerType: 'touch' });
  assert.notEqual(last(seen), 50, 'a touch drag must be relative, not an angle');
  assert.ok(last(seen) > 10, 'and dragging up must still raise the value');
});

test('grabbing an end on the face moves it to where you point', () => {
  // v0.0.65, the owner's ask: "more intuitive to move it where you want it to
  // go than to move up to increase and down to decrease". Straight up from the
  // centre is the middle of the sweep, so a dial at 10 pointed straight up
  // should land at 50 whatever direction the finger travelled to get there.
  const { el, seen } = makeKnob({ value: 10 });
  el.dispatch('pointerdown', { clientX: 50, clientY: 74, button: 0, pointerId: 1, pointerType: 'mouse' });
  el.dispatch('pointermove', { clientX: 50, clientY: 28, pointerId: 1, pointerType: 'mouse' });
  el.dispatch('pointerup', { clientX: 50, clientY: 28, pointerId: 1, pointerType: 'mouse' });
  assert.equal(last(seen), 50, `pointing at the top of the sweep should read 50, got ${last(seen)}`);
});

test('a drag that starts in the hub never jumps to an angle on its way out', () => {
  // v0.0.289: Master Volume read 68 % then snapped on the first move of an
  // upward drag from its centre (live-click-drive). The hub is "the whole
  // control" and drags vertically; leaving it must not hand the value to the
  // angle the pointer happens to cross. Red on v0.0.288: 26 -> 29 -> 50.
  const { el, seen } = makeKnob({ value: 26 });
  el.dispatch('pointerdown', { clientX: 50, clientY: 50, button: 0, pointerId: 1, pointerType: 'mouse' });
  let prev = 26;
  for (let y = 46; y >= -10; y -= 6) {
    el.dispatch('pointermove', { clientX: 50, clientY: y, pointerId: 1, pointerType: 'mouse' });
    const v = last(seen);
    if (v === undefined) continue;
    assert.ok(v - prev <= 4, `one 6px move took the value from ${prev} to ${v}`);
    prev = v;
  }
  el.dispatch('pointerup', { clientX: 50, clientY: -10, pointerId: 1, pointerType: 'mouse' });
  assert.ok(prev > 26, 'and the drag still raised the value');
});

test('the dead zone at the bottom is refused, never wrapped', () => {
  // Directly below the centre IS the gap in a 270° sweep. A dial that followed
  // the finger there would jump from full to nothing in a millimetre.
  const { el, seen } = makeKnob({ value: 50 });
  el.dispatch('pointerdown', { clientX: 50, clientY: 40, button: 0, pointerId: 1 });
  el.dispatch('pointermove', { clientX: 50, clientY: 68, pointerId: 1 });
  el.dispatch('pointerup', { clientX: 50, clientY: 68, pointerId: 1 });
  assert.ok(last(seen) === undefined || (last(seen) > 0 && last(seen) < 100),
    `the value must not have jumped to an extreme, got ${last(seen)}`);
});

test('leaving the face reverts to relative vertical, which is the fine control', () => {
  const { el, seen } = makeKnob({ value: 50 });
  // Start on the face pointing at the top …
  el.dispatch('pointerdown', { clientX: 50, clientY: 30, button: 0, pointerId: 1 });
  el.dispatch('pointermove', { clientX: 50, clientY: 26, pointerId: 1 });
  const aimed = last(seen);
  // … then travel well outside it, where 20px is a measured 10 units rather
  // than an angle.
  el.dispatch('pointermove', { clientX: 50, clientY: -20, pointerId: 1 });
  el.dispatch('pointerup', { clientX: 50, clientY: -20, pointerId: 1 });
  assert.notEqual(last(seen), aimed, 'the drag must keep working past the face edge');
});

test('only the end being moved is bolded', () => {
  const { el } = makeKnob({ value: { min: 20, max: 80 } });
  // Press on the right rim: nearer max, so max alone should read as gripped.
  el.dispatch('pointerdown', { clientX: 90, clientY: 50, button: 0, pointerId: 1 });
  el.dispatch('pointermove', { clientX: 90, clientY: 30, pointerId: 1 });
  assert.equal(el.getAttribute('data-grip'), 'max');
  el.dispatch('pointerup', { clientX: 90, clientY: 30, pointerId: 1 });
  assert.equal(el.getAttribute('data-grip'), 'none');
});

test('a spread drag bolds both, because it moves both', () => {
  const { el } = makeKnob({ value: { min: 20, max: 80 } });
  el.dispatch('pointerdown', { clientX: 90, clientY: 50, button: 0, pointerId: 1 });
  el.dispatch('pointermove', { clientX: 130, clientY: 50, pointerId: 1 });
  assert.equal(el.getAttribute('data-grip'), 'both');
  el.dispatch('pointerup', { clientX: 130, clientY: 50, pointerId: 1 });
});

test('the centre hub is drawn', () => {
  const { el } = makeKnob();
  assert.ok(byRole(el, 'hub'), 'the reset/whole-control target must be visible, not invisible');
});

// --------------------------------------------------------------------------

let failed = 0;
for (const [name, fn] of tests) {
  try {
    fn();
    console.log(`ok   ${name}`);
  } catch (err) {
    failed++;
    console.log(`FAIL ${name}\n     ${err.message}`);
  }
}
console.log(`\n${tests.length - failed}/${tests.length} passed`);
process.exit(failed ? 1 : 0);
