/**
 * Back from a pause made outside the page, whatever the context does then:
 *   node tests/pause-return-smoke.mjs [engine.js]
 *
 * The owner's iPhone, 27.0 beta 32: paused from the Dynamic Island, and neither
 * the island's Play, Resume nor Stop and Play gave any sound again. Each way a
 * context has of not coming back is met here by each of those three, in the
 * reserve and on the direct route, and one press has to be enough.
 */
import assert from 'node:assert/strict';
import { lives, settle, wait } from './lib/stoppable-contexts.mjs';

const { createEngine } = await import(process.argv[2] ?? '../src/scripts/ambient-engine.js');
const session = { kind: 'auto', lost: false, get type() { return this.kind; }, set type(t) { this.kind = t; release(); } };
// What WebKit does: a session iOS has taken is asked for again only once no
// context is left and the type is the browser's own.
const release = () => { if (session.kind === 'auto' && lives.every((c) => c.state === 'closed')) session.lost = false; };
let pressed = 0;
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
  userAgent: 'iPhone', audioSession: session, userActivation: { get isActive() { return Date.now() - pressed < 2000; } },
} });
globalThis.HTMLInputElement = class { get switch() { return false; } };

// The speaker runs by the wall clock where nothing is wrong with it.
const { resume, close } = AudioContext.prototype;
AudioContext.prototype.resume = function () {
  this.asked = true;
  if (session.lost) return Promise.reject(new Error('Failed to start the audio device'));
  if (Date.now() - pressed > 2000 && !this.ran) return new Promise(() => {});
  if (this.fault === 'never settles' || this.fault === 'stays interrupted') return new Promise(() => {});
  this.ran = true;
  return resume.call(this);
};
AudioContext.prototype.close = async function () { await close.call(this); release(); };
let then = performance.now();
setInterval(() => {
  const now = performance.now();
  for (const c of lives) if (c.state === 'running' && c.fault !== 'stands still') c.pass((now - then) / 1000);
  then = now;
}, 20);

const FAULTS = ['nothing wrong', 'never settles', 'stands still', 'stays interrupted', 'session lost', 'render frozen'];
const WAYS = ['Resume', 'island Play', 'Stop then Play'];
const press = () => { pressed = Date.now(); };
let failed = 0;
let run = 0;

async function round(route, fault, way) {
  globalThis.location = { search: route === 'direct' ? '?sound=direct' : '' };
  OfflineAudioContext.frozen = false;
  session.lost = false;
  const engine = createEngine({ bpm: 200 }, { rng: () => 0.4 });
  const bars = [];
  const states = [];
  engine.on('bar', (e) => bars.push(e));
  engine.on('state', (e) => states.push(e));
  press();
  await engine.start();
  await wait(1700);
  assert.equal(engine.getOutputInfo().mode, route, 'the route');
  const ctx = lives.at(-1);
  // Paused from outside.
  if (fault === 'render frozen') { OfflineAudioContext.frozen = true; await wait(100); }
  if (fault !== 'nothing wrong') ctx.fault = fault;
  if (fault === 'session lost') session.lost = true;
  ctx.set('suspended');
  if (fault === 'stays interrupted') ctx.set('interrupted');
  await wait(60);
  const at = engine.now();
  const inBar = bars.filter((b) => b.time <= at).at(-1).bar;
  assert.equal(engine.paused, true, 'paused');
  pressed = 0;
  const before = bars.length;
  const { bar: last } = bars.at(-1);
  const sounds = async (ms) => {
    for (let t = 0; t < ms; t += 50) {
      const from = engine.now();
      await wait(50);
      const on = lives.at(-1);
      if (on.state === 'running' && !on.fault && engine.now() > from && engine.now() - from < 1) return t;
    }
    return null;
  };
  if (way === 'island Play') {
    // The system wakes the context itself; the page has no press of its own.
    ctx.resume().catch(() => {});
    await wait(2600);
    OfflineAudioContext.frozen = false; // a phone's page is thawed by now; this render is still gone
    if (!engine.paused) assert.ok(await sounds(200) !== null, 'says it plays, and nothing is heard');
    press();
    engine.resume();
  } else {
    OfflineAudioContext.frozen = false;
    press();
    if (way === 'Resume') engine.resume(); else { engine.stop(); await settle(); engine.start(); }
  }
  const took = await sounds(4000);
  assert.notEqual(took, null, 'no sound after one press');
  assert.ok(engine.running && !engine.paused, 'the transport says so');
  assert.deepEqual(states.at(-1), { running: true, paused: false });
  assert.equal(lives.filter((c) => c.state !== 'closed').length, 1, 'one context is left');
  for (let t = 0; t < 1500 && bars.length === before; t += 50) await wait(50);
  const next = bars[before]?.bar ?? null;
  assert.equal(next, way === 'Stop then Play' ? 0 : fault === 'nothing wrong' ? last + 1 : inBar, `the bar it goes on from (bars ${bars.map((b) => b.bar)})`);
  if (fault !== 'nothing wrong') assert.ok(engine.getOutputInfo().freshStarts >= 1, 'counted');
  else if (way !== 'Stop then Play') assert.equal(engine.getOutputInfo().freshStarts ?? 0, 0, 'a context that comes back is kept');
  engine.stop();
  await wait(50);
  for (const c of lives) if (c.state !== 'closed') await c.close();
  return took;
}

// Stop closed the context; a key played then must not be played into it.
for (const route of ['reserve', 'direct']) {
  run += 1;
  globalThis.location = { search: route === 'direct' ? '?sound=direct' : '' };
  const engine = createEngine({});
  press();
  await engine.start();
  await wait(100);
  const ctx = lives.at(-1);
  ctx.fault = 'never settles';
  ctx.set('suspended');
  engine.stop();
  await wait(50);
  press();
  const played = engine.noteOn('melody', 60, 0.8);
  await settle();
  const ok = played && lives.at(-1) !== ctx && lives.at(-1).state === 'running';
  if (!ok) failed += 1;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${route}: a key after Stop is heard`);
  engine.stop();
  for (const c of lives) if (c.state !== 'closed') await c.close();
}

for (const route of ['reserve', 'direct']) {
  for (const fault of FAULTS) {
    if (route === 'direct' && fault === 'render frozen') continue;
    for (const way of WAYS) {
      const name = `${route}: ${fault}, then ${way}`;
      run += 1;
      try { console.log(`ok   ${name} (${await round(route, fault, way)} ms)`); } catch (error) { failed += 1; console.log(`FAIL ${name}: ${String(error?.message ?? error).split('\n')[0]}`); for (const c of lives) if (c.state !== 'closed') await c.close(); }
    }
  }
}
console.log(`\n${run - failed}/${run} passed`);
process.exit(failed ? 1 : 0);
