/**
 * The D4 bays — run with:
 *   node tests/knob-bays-smoke.mjs
 *
 * docs/dial-control-plane-plan.md § D4 and the fourth-bay item: a spread dial
 * grows a TINY DIAL in each lower corner. The left one (sampling) says WHEN the
 * walk moves — note, bar, chord, section; the right one (the step rule) says
 * WHAT value a Step source takes. This file holds knob.js's half of the
 * contract in jsdom: the page's half (the engine, saved, shared) is held by
 * tests/sampling-bay-drive.mjs on a real page.
 *
 *   - no `bays` option, no bay layer: every other dial is untouched;
 *   - hidden until the dial is spread, and hidden again on a collapse, with
 *     the setting kept (it is the caller's);
 *   - inherited draws DIM, an explicit token bright;
 *   - a vertical drag turns it a position at a time, a tap returns it to
 *     inherit, the keyboard does both;
 *   - a refused position stays put and SAYS so;
 *   - nothing done to a bay reaches the big dial — not a drag, not a
 *     double-click (the big dial's reset), not a key;
 *   - the typing box stays children[2];
 *   - to a screen reader the dial is a named group whose slider, number button
 *     and tiny dials are siblings: nothing a person can reach is inside a
 *     slider, whose children are presentational.
 */

import assert from 'node:assert/strict';
import { JSDOM } from './lib/jsdom.mjs';

const dom = new JSDOM('<!doctype html><html><body></body></html>', { pretendToBeVisual: true });
globalThis.window = dom.window;
globalThis.document = dom.window.document;
const { createKnob } = await import('../src/scripts/knob.js');

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

function fire(el, type, props = {}) {
  const evt = new dom.window.Event(type, { bubbles: true, cancelable: true });
  for (const [k, v] of Object.entries({ button: 0, pointerId: 1, clientX: 0, clientY: 0, ...props })) {
    Object.defineProperty(evt, k, { value: v });
  }
  el.dispatchEvent(evt);
  return evt;
}
function key(el, k) {
  const evt = new dom.window.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true });
  el.dispatchEvent(evt);
  return evt;
}

const POSITIONS = ['note', 'bar', 'chord', 'section'].map((token) => ({ token, label: token, icon: '' }));
const STEPS = ['absolute', 'walk', 'up', 'down', 'pingpong', 'cycle'].map((token) => ({ token, label: token, icon: '' }));

function make({ value = 0.5, stepShown = false } = {}) {
  const state = { sampling: null, stepRule: null, stepShown, refusals: [], inputs: [], sets: [], attached: null };
  const container = document.createElement('div');
  document.body.appendChild(container);
  const knob = createKnob(container, {
    label: 'Level',
    min: 0,
    max: 1,
    value,
    onInput: (v) => state.inputs.push(v),
    bays: {
      left: {
        name: 'sampling',
        positions: POSITIONS,
        inherit: 'bar',
        get: () => state.sampling,
        set: (t) => { state.sets.push(['sampling', t]); state.sampling = t === 'bar' ? null : t; },
        refused: { note: 'not built' },
        onRefused: (w) => state.refusals.push(w),
      },
      right: {
        name: 'step rule',
        positions: STEPS,
        inherit: 'absolute',
        get: () => state.stepRule,
        set: (t) => { state.stepRule = t === 'absolute' ? null : t; },
        shown: () => state.stepShown,
      },
      attach: (entry) => { state.attached = entry; },
    },
  });
  const left = knob.el.querySelector('.knob-bay-left');
  const right = knob.el.querySelector('.knob-bay-right');
  return { knob, state, left, right };
}
const shown = (el) => el.style.display !== 'none';

test('a dial without bays has no bay layer (every other dial untouched)', () => {
  const c = document.createElement('div');
  const knob = createKnob(c, { label: 'x', min: 0, max: 1, value: 0.5 });
  assert.equal(knob.el.querySelector('.knob-bays'), null);
  assert.equal(knob.el.children.length, 2);
});

test('hidden on a single value; both corners appear when spread (the step rule only when shown)', () => {
  const { knob, state, left, right } = make();
  assert.ok(left && right, 'both bays are built');
  assert.equal(shown(left), false, 'no sampling bay on a single value (D3)');
  assert.equal(shown(right), false);
  knob.set({ min: 0.3, max: 0.7 });
  assert.equal(shown(left), true, 'a spread grows the sampling bay');
  assert.equal(shown(right), false, 'the step rule stays hidden on a continuous source');
  state.stepShown = true;
  state.attached.refresh();
  assert.equal(shown(right), true, 'and appears when the source steps');
  assert.equal(knob.el.getAttribute('data-bay-right'), 'shown');
});

test('inherited draws dim at the inherited position; explicit draws bright', () => {
  const { knob, state, left } = make({ value: { min: 0.2, max: 0.8 } });
  assert.equal(left.getAttribute('data-token'), 'bar');
  assert.equal(left.getAttribute('data-inherited'), 'true');
  assert.match(left.getAttribute('aria-valuetext'), /inherited/);
  state.sampling = 'section';
  knob.refreshBays();
  assert.equal(left.getAttribute('data-token'), 'section');
  assert.equal(left.getAttribute('data-inherited'), 'false');
});

test('a vertical drag turns the tiny dial and never the big one', () => {
  const { knob, state, left } = make({ value: { min: 0.2, max: 0.8 } });
  fire(left, 'pointerdown', { clientX: 5, clientY: 100 });
  fire(left, 'pointermove', { clientX: 5, clientY: 84 });
  fire(left, 'pointerup', { clientX: 5, clientY: 84 });
  assert.equal(state.sampling, 'chord', 'one position up from bar is chord');
  fire(left, 'pointerdown', { clientX: 5, clientY: 100 });
  fire(left, 'pointermove', { clientX: 5, clientY: 70 });
  fire(left, 'pointerup', { clientX: 5, clientY: 70 });
  assert.equal(state.sampling, 'section');
  assert.deepEqual(state.inputs, [], 'the big dial heard nothing');
  assert.equal(knob.el.children[0].getAttribute('aria-valuetext'), 'from 0.2 to 0.8, drifting');
});

test('a tap returns it to inherit (D4: tap its centre)', () => {
  const { state, left } = make({ value: { min: 0.2, max: 0.8 } });
  state.sampling = 'chord';
  fire(left, 'pointerdown', { clientX: 5, clientY: 100 });
  fire(left, 'pointerup', { clientX: 6, clientY: 101 });
  assert.equal(state.sampling, null);
  assert.deepEqual(state.sets.at(-1), ['sampling', null]);
});

test('a refused position stays put and says why', () => {
  const { state, left } = make({ value: { min: 0.2, max: 0.8 } });
  fire(left, 'pointerdown', { clientX: 5, clientY: 100 });
  fire(left, 'pointermove', { clientX: 5, clientY: 116 });
  fire(left, 'pointerup', { clientX: 5, clientY: 116 });
  assert.equal(state.sampling, null, 'note is not taken');
  assert.deepEqual(state.refusals, ['not built']);
  assert.equal(left.getAttribute('data-token'), 'bar');
});

test('a double-click on a bay does not reset the big dial', () => {
  const { knob, left } = make({ value: { min: 0.2, max: 0.8 } });
  fire(left, 'dblclick');
  assert.equal(knob.el.children[0].getAttribute('aria-valuetext'), 'from 0.2 to 0.8, drifting');
});

test('the keyboard turns it, Backspace inherits, and the big dial hears no key', () => {
  const { knob, state, left } = make({ value: { min: 0.2, max: 0.8 } });
  key(left, 'ArrowUp');
  assert.equal(state.sampling, 'chord');
  key(left, 'End');
  assert.equal(state.sampling, 'section');
  key(left, 'Backspace');
  assert.equal(state.sampling, null);
  key(left, 'ArrowDown');
  assert.equal(state.sampling, null, 'down from bar is the refused note');
  assert.equal(state.refusals.length, 1);
  assert.deepEqual(state.inputs, [], 'the big dial heard no key');
  assert.equal(knob.el.children[0].getAttribute('aria-valuetext'), 'from 0.2 to 0.8, drifting');
});

test('a key a tiny dial does not use still reaches the page (Undo, a shortcut, Escape), and not the big dial', () => {
  const { state, left } = make({ value: { min: 0.2, max: 0.8 } });
  const heard = [];
  const listen = (e) => heard.push(e.key);
  dom.window.addEventListener('keydown', listen);
  try {
    for (const k of ['z', '?', '3', 'Escape', ' ']) key(left, k);
    assert.deepEqual(heard, ['z', '?', '3', 'Escape', ' ']);
    // The page keys are the big dial's own: a tiny dial must not pass them on to it.
    for (const k of ['PageUp', 'PageDown', 'ArrowUp', 'Home', 'Backspace']) key(left, k);
    assert.equal(heard.length, 5, 'a key the big dial acts on got past the tiny one');
    assert.deepEqual(state.inputs, []);
  } finally {
    dom.window.removeEventListener('keydown', listen);
  }
});

test('a collapse hides the bays and keeps the setting', () => {
  const { knob, state, left } = make({ value: { min: 0.2, max: 0.8 } });
  key(left, 'ArrowUp');
  knob.set(0.5);
  assert.equal(shown(left), false);
  assert.equal(state.sampling, 'chord');
  knob.set({ min: 0.4, max: 0.6 });
  assert.equal(left.getAttribute('data-token'), 'chord', 'remembered on reopening (D3)');
});

test('slider, number button and tiny dials are siblings in a named group', async () => {
  const { knob, left, right } = make({ value: { min: 0.2, max: 0.8 }, stepShown: true });
  const { el } = knob;
  assert.equal(el.getAttribute('role'), 'group');
  assert.equal(el.getAttribute('aria-label'), 'Level');
  assert.equal(el.hasAttribute('tabindex'), false, 'the group is no tab stop of its own');
  assert.deepEqual([...el.attributes].filter((a) => a.name.startsWith('aria-value')), [], 'a group carries no value');
  const slider = el.querySelector('[role="slider"]');
  assert.equal(slider, knob.slider);
  assert.equal(slider.getAttribute('aria-label'), 'Level');
  for (const s of [slider, left, right]) {
    assert.equal(s.querySelector('button, input, [tabindex], [role]'), null, `${s.className} holds something to reach`);
  }
  const readout = el.querySelector('.knob-value');
  assert.equal(slider.contains(readout), false);
  const stops = [...el.querySelectorAll('button, [tabindex="0"]')];
  assert.deepEqual(stops, [slider, readout, left, right], 'focus order: dial, number, tiny dials');
  el.focus();
  assert.equal(document.activeElement, slider, 'focusing the dial focuses its slider');
  el.setAttribute('aria-label', 'Block 2 intensity');
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(slider.getAttribute('aria-label'), 'Block 2 intensity', 'a renamed dial renames its slider');
  assert.match(readout.getAttribute('aria-label'), /^Block 2 intensity: /);
});

test('one slider, two ends: the value text says both plainly', () => {
  const { knob } = make({ value: { min: 0.2, max: 0.8 } });
  const said = () => knob.slider.getAttribute('aria-valuetext');
  assert.equal(said(), 'from 0.2 to 0.8, drifting');
  knob.setLive(0.5);
  assert.equal(said(), 'from 0.2 to 0.8, now 0.5');
  knob.slider.focus();
  assert.equal(said(), 'from 0.2 to 0.8, drifting', 'a focused dial is not re-read as it walks');
  knob.slider.blur();
  assert.equal(said(), 'from 0.2 to 0.8, now 0.5');
  knob.set({ min: 0.4, max: 0.4 });
  assert.equal(said(), '0.4, both ends the same');
});

test('the typing box is still children[2]; the readout children[1]', () => {
  const { knob } = make({ value: { min: 0.2, max: 0.8 } });
  const readout = knob.el.children[1];
  assert.equal(readout.className, 'knob-value');
  readout.click();
  assert.equal(knob.el.children[2].tagName, 'INPUT');
});

let failed = 0;
for (const [name, fn] of tests) {
  try {
    fn();
    console.log(`  ok  ${name}`);
  } catch (err) {
    failed++;
    console.log(`  FAIL ${name}\n       ${err.message.split('\n').join('\n       ')}`);
  }
}
console.log(`knob-bays-smoke: ${tests.length - failed}/${tests.length} passed`);
if (failed) process.exit(1);
