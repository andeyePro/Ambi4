/**
 * Nothing of the last piece sounds in the next one:
 *   node tests/stop-tail-smoke.mjs
 *
 * A suspended AudioContext is a frozen one. Whatever its reverb, its echoes
 * and its notes still held when it went to sleep plays on when Play wakes it.
 * The engine slept 0.7 s after a Stop or a Finish, with a reverb of up to 6 s
 * still ringing under a shut output: rendered on real Web Audio
 * (node-web-audio-api, Ambient, tail 6 s), the last piece's tail came back a
 * second into the next at -50 dB RMS and -37 dB peak, as loud as the new piece
 * itself was at that moment (-52 dB). So the context runs on, output shut,
 * until the tail has rung out, and only then sleeps.
 *
 * Runs on the virtual clock of tests/lib/power-rig.mjs, whose context freezes
 * its time when suspended, as a browser's does.
 */
import assert from 'node:assert/strict';
import { createClock, createAudioRig, seededRandom } from './lib/power-rig.mjs';

const TAIL = 3;
const clock = createClock();
const audio = createAudioRig(clock);
clock.install();
globalThis.URL.createObjectURL = () => 'blob:tail';
globalThis.URL.revokeObjectURL = () => {};
globalThis.document = { hidden: false, addEventListener() {}, removeEventListener() {} };
globalThis.AudioContext = audio.CountingContext;
Math.random = seededRandom(5);
const { createEngine, TRACK_ORDER } = await import('../src/scripts/ambient-engine.js');

const step = async (seconds) => { await clock.advance(seconds * 1000, { yieldEvery: 20 }); };
const settle = async (promise) => { await clock.advance(20); await promise; };

async function playing() {
  const engine = createEngine({
    bpm: 90, complexity: 0.7, reverbTail: TAIL,
    tracks: Object.fromEntries(TRACK_ORDER.map((id) => [id, { state: 'auto' }])),
  }, { rng: seededRandom(9) });
  await settle(engine.start());
  const ctx = audio.contexts.at(-1);
  await step(20);
  return { engine, ctx };
}

/** Seconds of audio rendered between now and the sleep (which must come). */
async function renderedUntilSleep(ctx) {
  const from = ctx.currentTime;
  for (let i = 0; i < 200 && ctx.state !== 'suspended'; i += 1) await step(0.1);
  assert.equal(ctx.state, 'suspended', 'the stopped context never went to sleep');
  return ctx.currentTime - from;
}

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

test('Stop: the reverb rings out before the context sleeps, and no note is frozen in it', async () => {
  const { engine, ctx } = await playing();
  engine.stop();
  const seconds = await renderedUntilSleep(ctx);
  assert.ok(seconds >= 0.5 + TAIL, `asleep ${seconds.toFixed(2)} s after Stop, inside a ${TAIL} s tail`);
  assert.ok(seconds < TAIL + 4, `still awake ${seconds.toFixed(2)} s after Stop`);
  assert.equal(ctx.playing.size, 0, `${ctx.playing.size} sources were frozen mid-note`);
});

test('Finish (and so the sleep timer): the same', async () => {
  const { engine, ctx } = await playing();
  let ended = false;
  engine.finish({ fadeSeconds: 4 }).then(() => { ended = true; });
  for (let i = 0; i < 400 && !ended; i += 1) await step(0.05);
  assert.ok(ended, 'the outro never ended');
  const seconds = await renderedUntilSleep(ctx);
  assert.ok(seconds >= TAIL, `asleep ${seconds.toFixed(2)} s after the ending, inside a ${TAIL} s tail`);
  assert.equal(ctx.playing.size, 0, `${ctx.playing.size} sources were frozen mid-note`);
});

test('Play the moment an ending is over: the closing chord does not ring on under the new piece', async () => {
  const { engine, ctx } = await playing();
  let ended = false;
  engine.finish({ fadeSeconds: 4 }).then(() => { ended = true; });
  for (let i = 0; i < 400 && !ended; i += 1) await step(0.05);
  assert.ok(ended, 'the outro never ended');
  const old = new Set(ctx.playing);
  assert.ok(old.size > 0, 'the closing chord had already gone: the case was not reached');
  await settle(engine.start());
  await step(0.7);
  const left = [...old].filter((source) => ctx.playing.has(source)).length;
  assert.equal(left, 0, `${left} of the old piece's ${old.size} sources still play 0.7 s into the new one`);
  engine.stop();
  await renderedUntilSleep(ctx);
});

test('Stop on a paused piece: what the pause froze rings out unheard, then the context sleeps', async () => {
  const { engine, ctx } = await playing();
  engine.pause();
  await step(1);
  assert.equal(ctx.state, 'suspended', 'precondition: a pause freezes the context');
  engine.stop();
  await step(0.1);
  const seconds = await renderedUntilSleep(ctx);
  assert.ok(seconds >= TAIL, `the frozen tail had ${seconds.toFixed(2)} s to ring out, of ${TAIL} s`);
  assert.equal(ctx.playing.size, 0, `${ctx.playing.size} sources were left frozen`);
});

test('Stop from the lock screen: no note taken over ahead of time plays on past it', async () => {
  // Hidden, the engine books 2.5 s ahead, and a mono line's note is released at
  // the NEXT note's onset, which may be that far off. It was off the books by
  // then, so Stop missed it: Play again and it sounded in the new piece.
  const { VOICES } = await import('../src/scripts/engine-voices.js');
  const bank = Object.values(VOICES.bass).filter((voice) => typeof voice?.play === 'function');
  const originals = bank.map((voice) => voice.play);
  const notes = [];
  bank.forEach((voice, i) => {
    voice.play = function counted(ctx, out, note, patch) {
      const handle = originals[i].call(this, ctx, out, note, patch);
      if (!handle || handle.legato) return handle;
      const record = { silentBy: note.when + note.duration };
      notes.push(record);
      const { cancel } = handle;
      return { ...handle, cancel: (at, fade) => {
        record.silentBy = Math.min(record.silentBy, Math.max(at ?? 0, ctx.currentTime) + (fade ?? 0.05));
        return cancel(at, fade);
      } };
    };
  });
  globalThis.document.hidden = true;
  try {
    const engine = createEngine({
      bpm: 100, complexity: 0.7, reverbTail: 0.5,
      tracks: Object.fromEntries(TRACK_ORDER.map((id) => [id, { state: id === 'bass' ? 'on' : 'off', ...(id === 'bass' ? { mono: true, voice: 'upright' } : {}) }])),
    }, { rng: seededRandom(21) });
    await settle(engine.start());
    const ctx = audio.contexts.at(-1);
    await step(20);
    assert.ok(notes.filter((n) => n.silentBy > ctx.currentTime).length > 2, 'nothing was booked ahead: the case was not reached');
    const before = notes.filter((n) => n.silentBy <= ctx.currentTime).length;
    engine.stop();
    const left = notes.slice(before).filter((n) => n.silentBy > ctx.currentTime + 0.51);
    assert.ok(notes.length - before > 2);
    assert.equal(left.length, 0, `${left.length} bass notes ran on after Stop, the last for ${Math.max(...left.map((n) => n.silentBy - ctx.currentTime)).toFixed(1)} s`);
    await renderedUntilSleep(ctx);
  } finally {
    globalThis.document.hidden = false;
    bank.forEach((voice, i) => { voice.play = originals[i]; });
  }
});

let failed = 0;
for (const [name, fn] of tests) {
  try {
    await fn();
    console.log(`ok   ${name}`);
  } catch (error) {
    failed += 1;
    console.log(`FAIL ${name}\n     ${error.message.split('\n')[0]}`);
  }
}
console.log(`\n${tests.length - failed}/${tests.length} passed`);
process.exit(failed ? 1 : 0);
