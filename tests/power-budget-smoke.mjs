/**
 * What an all-day listen costs, as counts that do not depend on the machine:
 *   node tests/power-budget-smoke.mjs            (needs `npm run build` first)
 *   node tests/power-budget-smoke.mjs --report   the table, and no verdict
 *
 * Everything runs on the virtual clock of tests/lib/power-rig.mjs, so the
 * numbers are the same on an idle machine and a drowning one. Each budget is
 * set between what 27.0 beta 3 did and what the build does now, with room for
 * music that happens to be busier; the beta 3 figure is beside it.
 *
 * The first half drives the engine alone. The saving there is a scheduler that
 * sleeps until there is something to schedule, and the proof that nobody can
 * hear it is that the notes are the SAME notes, to the microsecond, as a
 * scheduler woken every 25 ms throughout.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createClock, createAudioRig, seededRandom } from './lib/power-rig.mjs';

const REPORT = process.argv.includes('--report');
const part = (process.argv.find((a) => a.startsWith('--part=')) || '').slice(7);
const SELF = fileURLToPath(import.meta.url);

const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const under = (value, budget, what) => {
  assert.ok(value <= budget, `${what}: ${value} against a budget of ${budget}`);
};

// ---------------------------------------------------------------------------
// The engine alone
// ---------------------------------------------------------------------------

/** `worker`: how the ticker's Worker treats the interval it is posted. */
async function engineRig({ worker = (ms) => ms, seed = 11, params = {} } = {}) {
  const clock = createClock();
  const audio = createAudioRig(clock);
  clock.install();
  const Base = clock.Worker;
  globalThis.Worker = class extends Base {
    postMessage(ms) { super.postMessage(ms > 0 ? worker(ms) : ms); }
  };
  globalThis.URL.createObjectURL = () => 'blob:power';
  globalThis.URL.revokeObjectURL = () => {};
  let hidden = false;
  const listeners = new Set();
  globalThis.document = {
    get hidden() { return hidden; },
    addEventListener(type, fn) { if (type === 'visibilitychange') listeners.add(fn); },
    removeEventListener(type, fn) { listeners.delete(fn); },
  };
  globalThis.AudioContext = audio.CountingContext;
  Math.random = seededRandom(seed);
  const { createEngine, TRACK_ORDER } = await import('../src/scripts/ambient-engine.js');
  const engine = createEngine({
    bpm: 96, complexity: 0.75, randomness: 0.6,
    tracks: Object.fromEntries(TRACK_ORDER.map((id) => [id, { state: 'auto' }])),
    ...params,
  }, { rng: seededRandom(seed + 1) });
  const notes = [];
  engine.on('note', (n) => notes.push([n.track, n.midi, n.time.toFixed(6), n.duration.toFixed(6), n.velocity.toFixed(6)].join(' ')));
  const settle = async (promise) => { await clock.advance(20); await promise; };
  await settle(engine.start());
  return {
    clock, audio, engine, notes, settle,
    setHidden(value) { hidden = value; for (const fn of listeners) fn(); },
    async wakes(seconds) {
      const from = clock.counts.workerWakes;
      await clock.advance(seconds * 1000);
      return Math.round(((clock.counts.workerWakes - from) / seconds) * 10) / 10;
    },
  };
}

async function performPiece(options) {
  const rig = await engineRig(options);
  await rig.clock.advance(30000);
  rig.setHidden(true);
  await rig.clock.advance(20000);
  rig.setHidden(false);
  await rig.clock.advance(15000);
  rig.engine.pause();
  await rig.clock.advance(3000);
  await rig.settle(rig.engine.resume());
  await rig.clock.advance(10000);
  rig.engine.setParams({ bpm: 138 });
  await rig.clock.advance(15000);
  const late = rig.engine.getStats().late.count;
  rig.engine.stop();
  return { notes: rig.notes, late };
}

if (!part || part === 'engine') {
  test('the scheduler wakes for its pulses, not forty times a second', async () => {
    const rig = await engineRig();
    under(await rig.wakes(30), 8, 'wakes a second in view (40 before)');
    rig.setHidden(true);
    under(await rig.wakes(30), 2.5, 'wakes a second with the tab hidden (40 before)');
    assert.equal(rig.engine.getStats().late.count, 0, 'no pulse was reached late');
    rig.engine.stop();
  });

  test('the notes are the same notes a 25 ms scheduler plays, through hiding, pausing and a tempo change', async () => {
    const now = await performPiece({});
    const steady = await performPiece({ worker: () => 25 });
    assert.ok(steady.notes.length > 200, `only ${steady.notes.length} notes were compared`);
    assert.deepEqual(now.notes, steady.notes);
    assert.equal(now.late, 0);
    assert.equal(steady.late, 0);
  });

  test('a hidden tab whose timers are clamped to a second still schedules every pulse in time', async () => {
    const rig = await engineRig({ worker: (ms) => Math.max(ms, 1000) });
    rig.setHidden(true);
    await rig.clock.advance(60000);
    assert.ok(rig.notes.length > 50, 'the piece stopped');
    assert.equal(rig.engine.getStats().late.count, 0);
    rig.engine.stop();
  });

  test('Jam, which listens between the pulses, keeps every wake', async () => {
    const rig = await engineRig();
    await rig.clock.advance(3010);
    rig.engine.setJam(true);
    assert.ok(await rig.wakes(5) >= 39, 'Jam was left asleep');
    rig.engine.setJam(false);
    under(await rig.wakes(10), 8, 'wakes a second once Jam is off');
    rig.engine.stop();
  });

  test('forty minutes leave nothing behind: every note takes its nodes with it', async () => {
    const rig = await engineRig();
    rig.setHidden(true);
    const at = [];
    for (let i = 0; i < 4; i++) {
      await rig.clock.advance(600000, { yieldEvery: 50 });
      at.push(rig.audio.alive().wired);
    }
    assert.ok(rig.audio.madeTotal > 50000, 'the piece was not playing');
    under(Math.max(...at), 1500, `nodes wired, sampled every ten minutes (${at.join(', ')})`);
    assert.equal(rig.clock.liveTimers, 0, 'timers piled up');
    // A hidden tab stopped with notes queued 2.5 s ahead: silenced, they end
    // on the audio clock, which Stop has put to sleep. Playing on lets them go.
    rig.setHidden(false);
    rig.engine.stop();
    await rig.clock.advance(3000);
    await rig.settle(rig.engine.start());
    await rig.clock.advance(5000);
    rig.engine.stop();
    await rig.clock.advance(3000);
    const left = rig.audio.alive();
    assert.equal(left.sources, 0, 'sources still running after Stop');
    under(left.wired, 60, 'nodes wired after Stop (the standing graph)');
    assert.equal(rig.clock.liveWorkers, 0, 'the ticker outlived the piece');
  });
}

// ---------------------------------------------------------------------------
// The built page
// ---------------------------------------------------------------------------

async function openPage(reducedMotion) {
  const { bootPowerPage } = await import('./lib/power-page.mjs');
  const page = await bootPowerPage({ reducedMotion });
  page.engine.setParams({ bpm: 90, complexity: 0.6 });
  page.governor.setTier('full');
  page.play = async () => {
    const started = page.engine.start();
    await page.clock.advance(50);
    await started;
  };
  return page;
}

const states = {};

async function measurePage() {
  const page = await openPage(false);
  const { engine, clock, doc } = page;
  await page.play();
  await page.settle(15);
  states['in view'] = await page.window(20);
  await page.setHidden(true);
  await page.settle(3);
  states['tab hidden'] = await page.window(20);
  await page.setHidden(false);
  states['back in view'] = await page.window(5);
  const scopeToggle = doc.getElementById('front-scope-toggle');
  scopeToggle.click();
  states['scope folded'] = await page.window(10);
  const roll = doc.getElementById('roll-stage');
  roll.hidden = true;
  await page.settle(1);
  states['both away'] = await page.window(10);
  roll.hidden = false;
  scopeToggle.click();
  await page.settle(1);
  engine.pause();
  await page.settle(1);
  states.paused = await page.window(10);
  // The page's own ways to change a still picture: each draws it once more.
  states['paused, Spread pressed'] = await page.window(5, () => doc.getElementById('front-scope-spread').click());
  const resumed = engine.resume();
  await clock.advance(50);
  await resumed;
  states.resumed = await page.window(5);
  // A sleep timer that runs out in a hidden tab, where its countdown is not drawn.
  doc.getElementById('sleep-custom').value = '1';
  doc.getElementById('sleep-start').click();
  await clock.advance(2000);
  const chip = doc.getElementById('sleep-chip');
  assert.ok(!chip.hidden && chip.textContent, 'the sleep timer did not start');
  await page.setHidden(true);
  states['hidden, sleep timer set'] = await page.window(10);
  await clock.advance(55000);
  await page.setHidden(false);
  assert.ok(chip.hidden, 'the countdown was still showing after it ran out in a hidden tab');
  engine.stop();
  await page.settle(3);
  states.stopped = await page.window(10);
}

if (!part || part === 'page') {
  test('the page boots and is measured', measurePage);
  test('in view: the displays draw, and no frame is asked for that will not be drawn on', () => {
    const s = states['in view'];
    assert.ok(s.canvas['front-scope'] > 1000 && s.canvas['track-visualiser'] > 100, 'the displays are not drawing');
    under(s.framesAsked, 33, 'frames asked for a second, two displays (60 before they shared a clock)');
    under(s.framesWoken, 33, 'frames a second (60 before)');
    under(s.canvasCalls, 300000, 'canvas calls a second (976,000 before)');
    under(s.domWrites, 90, 'DOM writes a second (152 before)');
    under(s.domWritesSame, 5, 'DOM writes a second that change nothing (73 before)');
  });
  test('tab hidden: the scheduler, and nothing else', () => {
    const s = states['tab hidden'];
    under(s.schedulerWakes, 2.5, 'scheduler wakes a second (40 before)');
    under(s.timerWakes, 0.5, 'timer wakes a second (10 before)');
    under(s.framesAsked, 0, 'frames asked for');
    under(s.canvasCalls, 0, 'canvas calls');
    under(s.domWrites, 1, 'DOM writes a second (161 before)');
    under(s.intervals, 0, 'intervals alive (4 before)');
    assert.ok(s.nodesMade > 10, 'the piece stopped');
    under(states['hidden, sleep timer set'].domWrites, 1, 'DOM writes a second under a sleep timer');
  });
  test('back in view, everything moves again', () => {
    const s = states['back in view'];
    assert.ok(s.canvas['front-scope'] > 1000 && s.canvas['track-visualiser'] > 100, 'a display stayed dark');
    assert.ok(s.intervals >= 4, `only ${s.intervals} of the four polls came back`);
  });
  test('a display put away costs nothing', () => {
    under(states['scope folded'].canvas['front-scope'] || 0, 0, 'folded scope, canvas calls');
    under(states['scope folded'].framesAsked, 45, 'one display, frames asked for a second (60 before)');
    under(states['both away'].framesAsked, 0, 'no display, frames asked for');
    under(states['both away'].domWrites, 20, 'no display, DOM writes a second (156 before)');
  });
  test('paused: a still picture, not thirty copies of it a second', () => {
    const s = states.paused;
    under(s.framesAsked, 0, 'frames asked for a second (120 before)');
    under(s.canvasCalls, 0, 'canvas calls a second (1,327,000 before)');
    under(s.domWrites, 1, 'DOM writes a second (82 before)');
    under(s.schedulerWakes, 0, 'scheduler wakes');
  });
  test('paused, a control that changes the picture still redraws it; Resume moves it', () => {
    const s = states['paused, Spread pressed'];
    assert.ok(s.canvas['front-scope'] > 0, 'Spread did nothing to a paused scope');
    under(s.framesAsked, 1, 'frames asked for a second after it');
    assert.ok(states.resumed.framesAsked > 20, 'the displays did not start again');
  });
  test('stopped: no scheduler, no frames, no sources, next to no writes', () => {
    const s = states.stopped;
    under(s.schedulerWakes + s.framesAsked + s.canvasCalls + s.sources + s.workers, 0, 'work after Stop');
    under(s.domWrites, 1, 'DOM writes a second (44 before)');
    under(s.timerWakes, 1.5, 'timer wakes a second (5 before)');
  });
}

if (part === 'reduced') {
  test('reduced motion: two frames a second are drawn and about two are asked for', async () => {
    const page = await openPage(true);
    await page.play();
    await page.settle(5);
    const s = await page.window(15);
    states['reduced motion'] = s;
    assert.ok(s.canvasCalls > 0, 'nothing drew');
    under(s.framesAsked, 10, 'frames asked for a second, two displays (120 before)');
  });
}

// ---------------------------------------------------------------------------

let failures = 0;
for (const [name, fn] of tests) {
  try {
    await fn();
    if (!REPORT) console.log(`ok   ${name}`);
  } catch (e) {
    failures += 1;
    if (!REPORT) console.log(`FAIL ${name}\n     ${String(e && e.message).split('\n').slice(0, 4).join('\n     ')}`);
  }
}

if (REPORT && Object.keys(states).length) {
  const names = Object.keys(states);
  console.log(['per second', ...names].join('\t'));
  for (const key of Object.keys(states[names[0]])) {
    if (key === 'canvas' || key === 'dom') continue;
    console.log([key, ...names.map((n) => states[n][key])].join('\t'));
  }
}

if (!part) {
  // Its own process: scope.js asks for the preference once and keeps it.
  try {
    process.stdout.write(execFileSync(process.execPath, [SELF, '--part=reduced', ...(REPORT ? ['--report'] : [])], { encoding: 'utf8' }));
  } catch (e) {
    failures += 1;
    process.stdout.write(String(e.stdout || e.message));
  }
}
if (!REPORT) console.log(`\n${failures ? `${failures} FAILED` : 'all within budget'}${part ? ` (${part})` : ''}`);
process.exit(failures && !REPORT ? 1 : 0);
