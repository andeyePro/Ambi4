/**
 * Ticks over a long play, measured: the REAL page and its engine rendered
 * offline for eight minutes while Energy, Change and the genre move under it.
 *
 *   npm run build && .vibe/measure.sh local drive tests/long-render-drive.mjs
 *
 * The owner on v0.0.314 (Chrome, headphones): "After a while I was hearing
 * something, I think that's ticks, that sounds like someone's tapping my
 * headphones." It came minutes in, while he moved Energy and Change and went
 * from Far Rain to Lofi Beats to Synthwave. onset-render renders one voice at a
 * time and live-click-drive taps ~100 s of one genre; neither plays for minutes
 * through his gestures, which is where he heard it.
 *
 * How it renders the page rather than a reconstruction of it: before the page
 * boots, `AudioContext` is replaced by an OfflineAudioContext subclass that
 * says it is running, and the scheduler's ticker Worker (recognised by its
 * source) is replaced by one this drive ticks by hand. The render then runs in
 * 25 ms steps (`suspend`/`resume`): each step ticks the scheduler, fires the
 * page's timers on the AUDIO clock (setTimeout/setInterval are virtualised
 * while it runs, so a debounce or a reverb retire lands when it would in real
 * time), and performs the owner's gestures through the page's own controls —
 * a typed value into the Energy and Change dials, the genre picker, the Far
 * Rain factory preset button. Math.random is seeded, so a run is repeatable.
 * Eight minutes render in about a minute.
 *
 * What it measures: an AudioWorklet taps what leaves the engine
 * (`getOutputAnalyser()`, post-limiter) and every track's own analyser, and
 * runs the click detector over each stream as it renders — a step |x[n]−x[n−1]|
 * that is the steepest within ±0.7 ms, more than 4× the steepest step in the
 * 4-22 ms either side of it, and LONE (≤ 8 steps within half its size in
 * ±2.5 ms: a drum's noise is dozens, a discontinuity one or two — the same
 * spike law as onset-render). That catches a source stopped mid-signal, a
 * level set rather than ramped, a node unwired while sounding, and the short
 * broadband spike a tick is.
 *
 * The verdict:
 *   - a lone step in the OUTPUT that no track's own stream accounts for is a
 *     bus-level click (a reverb swap, a send, the limiter) — red;
 *   - a lone step in a TRACK at more than 1% of that track's peak, with no
 *     noise burst of the same track within ±10 ms (a drum's attack) — red;
 *   - a CANARY: a 4e-3 step is fed into the detector's output input (not into
 *     the music) at 3 s. It must be found, or the detector is deaf and every
 *     green above is vacuous. That is the red this file is proven against.
 *
 * Result on v0.0.315 (2026-12-15): no click. Forty-three minutes of audio
 * rendered this way — all three genres at Energy 0 / default / 100 and Change
 * Never / default / Often, two eight-minute gesture journeys, the same with
 * the main thread's view of the clock 3-23 ms stale and 200-300 ms stalls,
 * and with the eco governor's 8-note cap stealing voices — found none. The
 * only lone steps were drum attacks (accounted for by a noise burst in the
 * percussion stream) and a bass tail stopping at −63 dB under its own peak.
 * So this holds the line rather than proving a fix. What it cannot see is
 * anything a real device adds: an audio-thread underrun (the render missing
 * its deadline on a busy Mac, which the owner hears as a tick and no buffer
 * ever contains) and a context glitch. See docs/TESTING.md.
 */

const SECONDS = 480;
const CANARY_AT = 3;
const CANARY_STEP = 0.004;

// Far Rain, then the owner's afternoon: Energy to both ends and back, Change
// Never and Often, Lofi Beats and Synthwave, back to the preset.
const SETUP = [{ kind: 'preset', value: 'Far Rain' }];
const TIMELINE = [
  [30, 'energy', 0], [60, 'energy', 100], [90, 'change', 0], [120, 'change', 100],
  [150, 'genre', 'g:lofi-beats'], [180, 'energy', 4], [210, 'energy', 22],
  [240, 'genre', 'g:synthwave'], [270, 'change', 0], [300, 'energy', 100],
  [330, 'preset', 'Far Rain'], [360, 'energy', 22], [390, 'change', 100],
  [420, 'energy', 0], [450, 'genre', 'g:lofi-beats'],
].map(([at, kind, value]) => ({ at, kind, value }));

const INIT = () => {
  let cfg = null;
  try { cfg = JSON.parse(window.name || 'null'); } catch { cfg = null; }
  if (!cfg || !cfg.longRender) return;
  let s = (cfg.seed >>> 0) || 1;
  Math.random = () => {
    s = (s + 0x6D2B79F5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const H = {
    virtual: false, timers: new Map(), id: 1e9, ctx: null, tickers: new Set(), errors: [],
    realST: window.setTimeout.bind(window), realCT: window.clearTimeout.bind(window),
    realSI: window.setInterval.bind(window), realCI: window.clearInterval.bind(window),
  };
  window.__longRender = H;
  const now = () => (H.ctx ? H.ctx.currentTime : 0);
  // Timers on the audio clock while the render runs: in a real tab the two
  // clocks run together, offline they do not.
  window.setTimeout = function (fn, ms, ...args) {
    if (!H.virtual) return H.realST(fn, ms, ...args);
    const id = ++H.id;
    H.timers.set(id, { due: now() + Math.max(0, +ms || 0) / 1000, fn, args });
    return id;
  };
  window.setInterval = function (fn, ms, ...args) {
    if (!H.virtual) return H.realSI(fn, ms, ...args);
    const id = ++H.id;
    const period = Math.max(0.004, (+ms || 0) / 1000);
    H.timers.set(id, { due: now() + period, fn, args, period });
    return id;
  };
  window.clearTimeout = function (id) { if (H.timers.has(id)) H.timers.delete(id); else H.realCT(id); };
  window.clearInterval = function (id) { if (H.timers.has(id)) H.timers.delete(id); else H.realCI(id); };
  H.fire = async (t) => {
    for (let guard = 0; guard < 40; guard++) {
      const due = [...H.timers].filter(([, v]) => v.due <= t + 1e-9).sort((a, b) => a[1].due - b[1].due);
      if (!due.length) break;
      for (const [id, v] of due) {
        if (!H.timers.has(id)) continue;
        if (v.period) v.due += v.period; else H.timers.delete(id);
        try { if (typeof v.fn === 'function') v.fn(...v.args); } catch (e) { H.errors.push(String(e && e.message || e)); }
      }
      await Promise.resolve(); await Promise.resolve();
    }
  };
  // The scheduler's ticker Worker (ambient-engine.js createTicker), recognised
  // by its source text and replaced by one ticked from the render loop.
  const OrigBlob = window.Blob;
  const texts = new WeakMap();
  window.Blob = class extends OrigBlob {
    constructor(parts, opts) {
      super(parts, opts);
      try { if (Array.isArray(parts) && parts.every((p) => typeof p === 'string')) texts.set(this, parts.join('')); } catch {}
    }
  };
  const urlText = new Map();
  const origCOU = URL.createObjectURL;
  URL.createObjectURL = function (b) { const u = origCOU.call(URL, b); if (texts.has(b)) urlText.set(u, texts.get(b)); return u; };
  const OrigWorker = window.Worker;
  window.Worker = function (url, opts) {
    const t = urlText.get(String(url)) || '';
    if (t.includes('onmessage=(e)=>{clearInterval(t)')) {
      const fake = { onmessage: null, postMessage() {}, terminate() { H.tickers.delete(fake); }, addEventListener() {}, removeEventListener() {} };
      H.tickers.add(fake);
      return fake;
    }
    return new OrigWorker(url, opts);
  };
  const SR = cfg.sr;
  const LEN = Math.ceil(cfg.seconds * SR);
  const Off = window.OfflineAudioContext;
  H.Off = Off;
  class Live extends Off {
    constructor() {
      super({ numberOfChannels: 1, length: LEN, sampleRate: SR });
      H.contexts = (H.contexts || 0) + 1;
    }
    get state() { return this.closedByPage ? 'closed' : 'running'; }
    resume() { return Promise.resolve(); }
    suspend(t) { return t === undefined ? Promise.resolve() : super.suspend(t); }
    close() { this.closedByPage = true; return Promise.resolve(); }
  }
  window.AudioContext = Live;
  window.webkitAudioContext = Live;
};

// The detector, on the audio thread. Input 0 is the output (stereo), input 1
// the pre-limiter master tap, inputs 2.. one per track. A candidate is judged
// H samples late, once the context after it has rendered.
const WORKLET = `
const R = 4096, M = R - 1, H = 1024, NB = R / 64, BM = NB - 1;
class Stream { constructor(f) { this.x = new Float32Array(R); this.d = new Float32Array(R); this.bm = new Float32Array(NB);
  this.last = 0; this.first = f; this.next = f; this.n = 0; this.peak = 0; } }
class Hunt extends AudioWorkletProcessor {
  constructor(o) { super(); const p = o.processorOptions || {}; this.floors = p.floors; this.st = []; this.out = []; this.lastPost = 0;
    this.port.onmessage = (e) => { if (e.data === 'flush') this.flush(true); }; }
  flush(final) {
    const stats = final ? this.st.map((s, k) => (s ? { k, n: s.n, peak: s.peak } : null)) : null;
    this.port.postMessage({ ev: this.out, stats, final: !!final }); this.out = []; this.lastPost = currentFrame;
  }
  process(inputs) {
    const f0 = currentFrame;
    for (let i = 0; i < inputs.length; i++) {
      const inp = inputs[i];
      for (let c = 0; c < inp.length && c < 2; c++) {
        const key = i * 2 + c;
        let s = this.st[key];
        // A stream that stopped being fed (a silent track) starts over: the
        // first sample after a gap is not a step.
        if (!s || s.next !== f0) { const old = s; s = this.st[key] = new Stream(f0); if (old) { s.n = old.n; s.peak = old.peak; } }
        this.feed(s, inp[c], f0, key, i);
        s.next = f0 + 128;
      }
    }
    if (this.out.length >= 300 || (this.out.length && f0 - this.lastPost > sampleRate * 2)) this.flush(false);
    return true;
  }
  feed(s, data, f0, key, input) {
    const floor = this.floors[Math.min(input, 1)];
    for (let k = 0; k < data.length; k++) {
      const n = f0 + k; const x = data[k];
      const d = n === s.first ? 0 : Math.abs(x - s.last); s.last = x;
      s.x[n & M] = x; s.d[n & M] = d;
      const b = (n >> 6) & BM; if ((n & 63) === 0) s.bm[b] = d; else if (d > s.bm[b]) s.bm[b] = d;
      s.n++; const ax = x < 0 ? -x : x; if (ax > s.peak) s.peak = ax;
      const m = n - H;
      if (m - s.first < H) continue;
      const dm = s.d[m & M];
      if (dm < floor) continue;
      let isMax = true;
      for (let j = 1; j <= 32; j++) { if (s.d[(m - j) & M] >= dm || s.d[(m + j) & M] > dm) { isMax = false; break; } }
      if (!isMax) continue;
      let cm = 0;
      const a0 = (m - 960) >> 6, a1 = (m - 192) >> 6, b0 = ((m + 192) >> 6) + 1, b1 = (m + 960) >> 6;
      for (let q = a0; q < a1; q++) { const v = s.bm[q & BM]; if (v > cm) cm = v; }
      for (let q = b0; q <= b1; q++) { const v = s.bm[q & BM]; if (v > cm) cm = v; }
      const ratio = dm / Math.max(cm, 1e-7);
      if (ratio < 2) continue;
      let sp = 0; for (let j = -110; j <= 110; j++) if (s.d[(m + j) & M] > dm * 0.5) sp++;
      let pk = 0; for (let j = -220; j <= 220; j++) { const v = Math.abs(s.x[(m + j) & M]); if (v > pk) pk = v; }
      if (this.out.length < 6000) this.out.push({ k: key, f: m, d: dm, r: ratio, sp, pk });
    }
  }
}
registerProcessor('long-render-hunt', Hunt);
`;

const RUN = async ([plan, workletSrc]) => {
  const H = window.__longRender;
  const realSleep = (ms) => new Promise((r) => H.realST(r, ms));
  const engine = window.__ambi4Engine;
  if (!engine) return { error: 'no window.__ambi4Engine' };
  const log = [];
  const typeDial = (slot, value) => {
    const root = document.getElementById(slot);
    root.querySelector('.knob-value').click();
    const input = root.querySelector('input.knob-value-edit');
    if (!input) throw new Error('no typed-value box on #' + slot);
    input.value = String(value);
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  };
  const act = (a) => {
    if (a.kind === 'energy') return typeDial('energy-dial', a.value);
    if (a.kind === 'change') return typeDial('randomness-dial', a.value);
    if (a.kind === 'genre') {
      // Lofi Beats is not on the list yet (Surprise me reaches it, and the
      // picker then lists it while it plays); the option is added the same way.
      const sel = document.getElementById('genre-select');
      if (![...sel.options].some((o) => o.value === a.value)) {
        const o = document.createElement('option'); o.value = a.value; o.textContent = a.value; sel.append(o);
      }
      sel.value = a.value;
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      return undefined;
    }
    if (a.kind === 'preset') {
      const b = [...document.querySelectorAll('#factory-preset-row button')].find((x) => x.textContent.trim().startsWith(a.value));
      if (!b) throw new Error('no factory preset button ' + a.value);
      b.click();
      return undefined;
    }
    throw new Error('unknown action ' + a.kind);
  };
  for (const a of plan.setup) { act(a); await realSleep(300); }
  await realSleep(400);
  document.getElementById('toggle-play').click();
  for (let i = 0; i < 100 && !engine.getOutputAnalyser(); i++) await realSleep(50);
  await realSleep(300);
  const out = engine.getOutputAnalyser();
  if (!out) return { error: 'the engine never started' };
  const ctx = out.context;
  if (!(ctx instanceof H.Off)) return { error: 'the engine is not on the offline context' };
  H.ctx = ctx;
  const SR = ctx.sampleRate;
  await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([workletSrc], { type: 'text/javascript' })));
  const node = new AudioWorkletNode(ctx, 'long-render-hunt', {
    numberOfInputs: 16, numberOfOutputs: 1, outputChannelCount: [1], channelCount: 2, channelCountMode: 'explicit',
    processorOptions: { floors: [0.0005, 0.00003] },
  });
  node.connect(ctx.destination);
  out.connect(node, 0, 0);
  // The canary: into the detector's output input ONLY, never the music.
  const canary = ctx.createConstantSource();
  canary.offset.value = plan.canaryStep;
  canary.connect(node, 0, 0);
  canary.start(plan.canaryAt);
  canary.stop(plan.canaryAt + 0.5);
  const slots = new Map();
  const wired = new Set();
  const wireStems = () => {
    const an = engine.getAnalysers();
    if (an.total && !wired.has(an.total)) { an.total.connect(node, 0, 1); wired.add(an.total); }
    for (const [name, a] of Object.entries(an)) {
      if (name === 'total' || !a || wired.has(a)) continue;
      if (!slots.has(name)) { if (slots.size >= 14) continue; slots.set(name, slots.size + 2); }
      a.connect(node, 0, slots.get(name)); wired.add(a);
    }
  };
  wireStems();
  const events = [];
  let stats = null;
  let finalSeen;
  const final = new Promise((r) => { finalSeen = r; });
  node.port.onmessage = (e) => { events.push(...e.data.ev); if (e.data.final) { stats = e.data.stats; finalSeen(); } };

  const pending = plan.timeline.slice();
  const STEPQ = Math.round(0.025 * SR / 128);
  const end = plan.seconds;
  const suspend = (t) => H.Off.prototype.suspend.call(ctx, t);
  const resume = () => H.Off.prototype.resume.call(ctx);
  H.virtual = true;
  let iter = 0;
  let flushed = false;
  const handler = async () => {
    const now = ctx.currentTime;
    await H.fire(now);
    for (const tk of H.tickers) { try { if (tk.onmessage) tk.onmessage({ data: 0 }); } catch (e) { H.errors.push(String(e)); } }
    while (pending.length && pending[0].at <= now) {
      const a = pending.shift();
      try { act(a); log.push({ t: +now.toFixed(2), kind: a.kind, value: a.value }); } catch (e) { log.push({ t: now, err: String(e && e.message || e) }); }
      await H.fire(now);
    }
    iter += 1;
    if (iter % 40 === 0) wireStems();
    if (iter % 8 === 0) await new Promise((r) => H.realST(r, 0));
    if (!flushed && now >= end - 0.3) {
      flushed = true;
      node.port.postMessage('flush');
      await Promise.race([final, realSleep(3000)]);
    }
    const nf = (Math.floor(now * SR / 128) + STEPQ) * 128;
    if (nf / SR < end - 0.06) suspend(nf / SR).then(handler);
    resume();
  };
  suspend((STEPQ * 128) / SR).then(handler);
  await ctx.startRendering();
  H.virtual = false;
  if (!stats) await Promise.race([final, realSleep(2000)]);
  const streams = { 0: 'output', 1: 'output', 2: 'premaster', 3: 'premaster' };
  for (const [name, i] of slots) { streams[i * 2] = name; streams[i * 2 + 1] = name; }
  return { sr: SR, contexts: H.contexts, timerErrors: H.errors.slice(0, 5), log, streams, stats, events };
};

export default async function drive(page) {
  const url = page.url();
  await page.addInitScript(INIT);
  await page.evaluate((cfg) => { localStorage.clear(); window.name = JSON.stringify(cfg); },
    { longRender: 1, seconds: SECONDS + 0.5, seed: 11, sr: 44100 });
  await page.goto(url, { waitUntil: 'networkidle', timeout: 60000 });
  await page.waitForSelector('#generator-app[data-parts="ready"]', { timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(800);
  const r = await page.evaluate(RUN, [{
    setup: SETUP, timeline: TIMELINE, seconds: SECONDS, canaryAt: CANARY_AT, canaryStep: CANARY_STEP,
  }, WORKLET]);
  if (r.error) throw new Error('long-render: ' + r.error);

  const problems = [];
  const errs = r.log.filter((l) => l.err);
  if (errs.length) problems.push('a gesture failed: ' + errs.map((l) => l.err).join('; '));
  if (r.log.length !== TIMELINE.length) problems.push(`${r.log.length} of ${TIMELINE.length} gestures were performed`);
  if (!r.stats) problems.push('the detector never reported its totals');
  const fed = r.stats && r.stats[0] ? r.stats[0].n / r.sr : 0;
  if (fed < SECONDS - 2) problems.push(`the detector heard ${fed.toFixed(1)} s of the output, not ${SECONDS}`);

  const SR = r.sr;
  const track = (k) => r.streams[k] || String(k);
  const peak = new Map((r.stats || []).filter(Boolean).map((s) => [s.k, s.peak]));
  const lone = (e) => e.r >= 4 && e.sp <= 8;
  const noisy = r.events.filter((e) => e.k >= 4 && e.sp > 8);
  const stemEvents = r.events.filter((e) => e.k >= 4);
  const canaryFrame = Math.round(CANARY_AT * SR);
  // The canary, both channels, within a quantum of where it was put.
  const heard = r.events.filter((e) => e.k <= 1 && lone(e) && Math.abs(e.f - canaryFrame) <= 128);
  if (heard.length === 0) problems.push(`the canary (a ${CANARY_STEP} step at ${CANARY_AT} s) was not detected: the detector is deaf`);
  const inCanary = (f) => f >= canaryFrame - 256 && f <= canaryFrame + 0.5 * SR + 256;

  const clicks = [];
  for (const e of r.events) {
    if (!lone(e)) continue;
    if (e.k <= 1) {
      if (inCanary(e.f) || e.d < 0.002) continue;
      // The output lags the tracks by the two compressors' look-ahead: a step
      // there is accounted for by any event of a track up to 32 ms before it.
      if (stemEvents.some((s) => e.f - s.f >= -200 && e.f - s.f <= 1400)) continue;
      clicks.push(`output ${(e.f / SR).toFixed(3)} s: a lone step of ${e.d.toFixed(4)} (${e.r.toFixed(1)}× its surroundings) that no track accounts for`);
    } else if (e.k >= 4) {
      if (e.d < 0.01 * (peak.get(e.k) || 0)) continue;
      // A drum's attack: a noise burst of the same track within ±10 ms.
      if (noisy.some((n) => track(n.k) === track(e.k) && Math.abs(n.f - e.f) <= 441)) continue;
      clicks.push(`${track(e.k)} ${(e.f / SR).toFixed(3)} s: a lone step of ${e.d.toExponential(2)} at ${(e.d / Math.max(e.pk, 1e-9)).toFixed(2)} of its local peak, ${e.r.toFixed(1)}× its surroundings`);
    }
  }
  const gestures = r.log.map((l) => `${l.t}s ${l.kind} ${l.value}`).join(', ');
  if (clicks.length) problems.push(`${clicks.length} click(s) in ${SECONDS} s (gestures: ${gestures}):\n  ` + clicks.slice(0, 20).join('\n  '));
  if (problems.length) throw new Error('long-render: ' + problems.join('\n'));
  return {
    seconds: SECONDS, gestures: r.log.length, canary: heard.length, tracks: [...new Set(Object.values(r.streams))],
    candidatesWeighed: r.events.length, clicks: 0, timerErrors: r.timerErrors,
  };
}
