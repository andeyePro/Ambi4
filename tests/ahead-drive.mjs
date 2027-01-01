/**
 * The phone's reserve (src/scripts/ahead.js), in a real WebKit, starved:
 *
 *   npm run build && .vibe/measure.sh local drive tests/ahead-drive.mjs
 *
 * One genre is played by each route, `?sound=direct` and `?sound=ahead`, under
 * the same three hardships at once: a worklet that holds the render thread up
 * for 5 to 20 ms at random, the page hidden and shown every second with both
 * threads stalled as it goes (a phone's app switcher), and processes that keep
 * every core busy. What a listener would have missed is counted, never
 * listened for: on the direct route how far the audio clock falls behind the
 * wall clock (WebKit plays silence for a late block and never renders it), and
 * on the reserve that, and every time the reserve ran out.
 *
 * Then the chunks themselves, end to end: no step where two meet, none where
 * the piece moves to a new context, and Stop, Play, Pause and a key all work.
 *
 * It cannot hear the speaker: a block the GPU process itself missed shows in
 * neither count.
 */
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
import { cpus } from 'node:os';

const { webkit } = await import(pathToFileURL(join(process.cwd(), 'node_modules', 'playwright', 'index.mjs')).href);
const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Before the page: keep what every live context is asked to play, and count what is built. */
const INIT = () => {
  window.__built = 0;
  for (const name of Object.getOwnPropertyNames(BaseAudioContext.prototype)) {
    if (!/^create(Gain|Oscillator|BufferSource|BiquadFilter|ConstantSource|StereoPanner|WaveShaper)$/.test(name)) continue;
    const make = BaseAudioContext.prototype[name];
    BaseAudioContext.prototype[name] = function (...args) { window.__built += 1; return make.apply(this, args); };
  }
  window.__chunks = [];
  const start = AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start = function (when, ...rest) {
    if (window.__keep && this.context instanceof AudioContext && this.buffer?.length === 4096) {
      window.__chunks.push({ at: Math.round(when * this.context.sampleRate), left: this.buffer.getChannelData(0).slice(), right: this.buffer.getChannelData(1).slice() });
    }
    return start.call(this, when, ...rest);
  };
  window.__hidden = false;
  Object.defineProperty(document, 'hidden', { get: () => window.__hidden });
  Object.defineProperty(document, 'visibilityState', { get: () => (window.__hidden ? 'hidden' : 'visible') });
};

/** The stretch of playing under load, measured inside the page. */
const STARVE = async (seconds) => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const engine = window.__ambi4Engine;
  const ctx = engine.getOutputAnalyser().context;
  const source = `registerProcessor('hold-up', class extends AudioWorkletProcessor {
    constructor() { super(); this.seed = 7; this.owed = 0; this.port.onmessage = (e) => { this.owed = e.data; }; }
    random() { this.seed = (this.seed * 16807) % 2147483647; return this.seed / 2147483647; }
    process() {
      if (this.owed < 0) return true;
      const ms = this.owed || (this.random() < 0.006 ? 5 + 15 * this.random() : 0);
      this.owed = 0;
      for (const end = Date.now() + ms; Date.now() < end;);
      return true;
    }
  });`;
  await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([source], { type: 'text/javascript' })));
  const hold = new AudioWorkletNode(ctx, 'hold-up', { numberOfInputs: 0 });
  hold.connect(Object.getOwnPropertyDescriptor(BaseAudioContext.prototype, 'destination').get.call(ctx));
  const before = { ...engine.getOutputInfo().ahead };
  const wall = performance.now();
  const clock = engine.now();
  const onHide = { ms: 0, built: 0 };
  const onShow = { ms: 0, built: 0 };
  while (performance.now() - wall < seconds * 1000) {
    for (const [hidden, sums] of [[true, onHide], [false, onShow]]) {
      await wait(500);
      hold.port.postMessage(60);
      window.__hidden = hidden;
      const t = performance.now();
      const built = window.__built;
      document.dispatchEvent(new Event('visibilitychange'));
      if (!hidden) window.dispatchEvent(new Event('focus'));
      sums.ms = Math.max(sums.ms, performance.now() - t);
      sums.built = Math.max(sums.built, window.__built - built);
      for (const end = performance.now() + 120; performance.now() < end;);
    }
  }
  const lost = (performance.now() - wall) / 1000 - (engine.now() - clock);
  hold.disconnect();
  hold.port.postMessage(-1); // it is still run when nothing hears it
  const { ahead } = engine.getOutputInfo();
  return { lost: Math.round(lost * 1000) / 1000, gaps: ahead ? ahead.gaps - before.gaps : null, least: ahead ? ahead.lowest : null, onHide, onShow };
};

export default async function drive(harnessPage) {
  const results = [];
  const notes = {};
  const check = (name, ok, got) => results.push({ name, ok: Boolean(ok), got });
  const home = new URL(harnessPage.url());
  const browser = await webkit.launch();
  const hogs = [];
  try {
    const open = async (sound) => {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, userAgent: IPHONE_UA });
      await context.addInitScript(INIT);
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(String(e && e.message)));
      home.search = sound ? `?sound=${sound}` : '';
      home.hash = '#genre=phase-music';
      await page.goto(home.href);
      await page.waitForFunction(() => window.__ambi4Engine);
      await sleep(1500);
      await page.locator('#toggle-play').first().tap();
      await page.waitForFunction(() => window.__ambi4Engine.running && window.__ambi4Engine.getOutputInfo()?.state === 'running', null, { timeout: 15000 });
      await sleep(4000);
      return { page, errors, context };
    };

    for (const sound of ['direct', 'ahead']) {
      const { page, errors, context } = await open(sound);
      const mode = await page.evaluate(() => window.__ambi4Engine.getOutputInfo().mode);
      check(`${sound}: the address chooses the route`, (mode === 'reserve') === (sound === 'ahead'), mode);
      for (let i = 0; i < cpus().length; i += 1) hogs.push(spawn(process.execPath, ['-e', 'setTimeout(() => process.exit(), 40000); (function spin() { for (let i = 0; i < 1e7; i += 1); setImmediate(spin); })()'], { stdio: 'ignore' }));
      notes[sound] = await page.evaluate(STARVE, 15);
      for (const hog of hogs.splice(0)) hog.kill();
      check(`${sound}: no page errors`, errors.length === 0, errors);
      if (sound === 'direct') check('direct: the hardship is one that is heard', notes.direct.lost > 0.1, notes.direct.lost);
      else {
        check('ahead: the reserve never ran out', notes.ahead.gaps === 0, notes.ahead.gaps);
        check('ahead: nothing was lost', Math.abs(notes.ahead.lost) < 0.06, notes.ahead.lost);
        check('ahead: hiding the page builds nothing', notes.ahead.onHide.built === 0, notes.ahead.onHide.built);
      }
      if (sound === 'ahead') {
        // The joins, and a move to a new context at a barline.
        notes.turn = await page.evaluate(async () => {
          const wait = (ms) => new Promise((r) => setTimeout(r, ms));
          const engine = window.__ambi4Engine;
          const old = engine.getOutputAnalyser().context;
          window.__old = new WeakRef(old);
          let turned = null;
          const unhook = engine.on('rebuilt', (e) => { turned = e; }); // or this would keep `old` itself
          window.__keep = true;
          await wait(2000);
          Object.defineProperty(old, 'spent', { get: () => true });
          for (let i = 0; i < 200 && !turned; i += 1) await wait(100);
          await wait(4000);
          window.__keep = false;
          unhook();
          const { ahead } = engine.getOutputInfo();
          return { turned, moved: engine.getOutputAnalyser().context !== old, gaps: ahead.gaps, now: engine.now() };
        });
        const sound1 = await page.evaluate(() => {
          const by = new Map();
          for (const c of window.__chunks) {
            const at = by.get(c.at);
            if (at) { at.n += 1; for (let i = 0; i < 4096; i += 1) at.left[i] += c.left[i]; } else by.set(c.at, { n: 1, left: c.left });
          }
          const list = [...by].sort((a, b) => a[0] - b[0]);
          let broken = 0; let join = 0; let inside = 0; let doubled = null; let peak = 0;
          const curve = (x, i) => Math.abs(x[i - 2] - 3 * x[i - 1] + 3 * x[i] - x[i + 1]);
          const levels = [];
          for (let k = 1; k < list.length; k += 1) {
            if (list[k][0] !== list[k - 1][0] + 4096) broken += 1;
            if (list[k][1].n > 1 && doubled === null) doubled = k;
            const x = new Float32Array(8192); x.set(list[k - 1][1].left); x.set(list[k][1].left, 4096);
            for (let i = 4094; i < 4099; i += 1) join = Math.max(join, curve(x, i));
            let sum = 0;
            for (let i = 4200; i < 8100; i += 1) { inside = Math.max(inside, curve(x, i)); peak = Math.max(peak, Math.abs(x[i])); sum += x[i] * x[i]; }
            levels.push(Math.sqrt(sum / 3900));
          }
          const mean = (a) => a.reduce((s, v) => s + v, 0) / Math.max(1, a.length);
          return { chunks: list.length, broken, join, inside, doubled, peak, before: mean(levels.slice(Math.max(0, doubled - 24), doubled)), after: mean(levels.slice(doubled, doubled + 24)) };
        });
        notes.sound = sound1;
        check('chunks: each starts on the sample the last one ended', sound1.chunks > 50 && sound1.broken === 0, sound1);
        check('chunks: no join is rougher than the music itself', sound1.join <= sound1.inside, [sound1.join, sound1.inside]);
        check('a new context: the piece moved, without a gap', notes.turn.moved && notes.turn.turned?.by > 0 && notes.turn.gaps === 0, notes.turn);
        check('a new context: both play while the old one rings out', sound1.doubled > 0, sound1.doubled);
        check('a new context: as loud after as before, within 6 dB', Math.abs(20 * Math.log10(sound1.after / sound1.before)) < 6, [sound1.before, sound1.after]);

        // It rings out first, then is run to its end and let go.
        notes.kept = true;
        for (let i = 0; i < 25 && notes.kept; i += 1) {
          await sleep(2000);
          await page.requestGC();
          notes.kept = await page.evaluate(() => Boolean(window.__old.deref()));
        }
        check('a new context: the browser has the old one back', !notes.kept, notes.kept);

        notes.hands = await page.evaluate(async () => {
          const wait = (ms) => new Promise((r) => setTimeout(r, ms));
          const engine = window.__ambi4Engine;
          const mode = () => engine.getOutputInfo().mode;
          const moves = async () => { const t = engine.now(); await wait(400); return engine.now() - t; };
          const out = {};
          engine.pause(); await wait(300); out.pausedMoves = await moves();
          await engine.resume(); await wait(200); out.resumedMoves = await moves(); out.pausedMode = mode();
          engine.stop(); await wait(300); await engine.start(); await wait(1500); out.again = [mode(), engine.running, await moves(), engine.getOutputInfo().ahead?.gaps];
          const t = performance.now(); engine.noteOn('melody', 64, 0.8); out.keyMs = performance.now() - t;
          await wait(1500); out.key = [mode(), engine.running, await moves()];
          engine.noteOff?.('melody', 64);
          return out;
        });
        check('a key goes to the direct route, and the piece plays on', notes.hands.key[0] !== 'reserve' && notes.hands.key[1] && Math.abs(notes.hands.key[2] - 0.4) < 0.15, notes.hands.key);
        check('Pause holds the clock and Play lets it go', notes.hands.pausedMoves === 0 && Math.abs(notes.hands.resumedMoves - 0.4) < 0.15, notes.hands);
        check('Stop then Play is still on the reserve', notes.hands.again[0] === 'reserve' && notes.hands.again[1] && notes.hands.again[3] === 0, notes.hands.again);
      }
      notes[`${sound}Errors`] = errors;
      await context.close();
    }
  } catch (error) {
    check('the drive ran', false, String(error && error.stack || error).slice(0, 900));
  } finally {
    for (const hog of hogs) hog.kill();
    await browser.close();
  }
  return { ok: results.every((r) => r.ok), failed: results.filter((r) => !r.ok), passed: results.filter((r) => r.ok).map((r) => r.name), notes };
}
