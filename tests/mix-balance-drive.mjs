/**
 * The mix, measured the way it will be heard. Nobody in the container can hear a
 * note, so this renders 12-Bar Blues and Acid House at full processing and turns it into
 * numbers: how loud each part is beside the whole piece, on flat headphones, on a
 * small speaker, on a phone and in a car at speed; and how loud, how peaky and
 * how hard limited the whole piece leaves the page.
 *
 *   npm run build && .vibe/measure.sh local drive tests/mix-balance-drive.mjs
 *
 * HOW. The page's AudioContext is replaced by an OfflineAudioContext that calls
 * itself running, and the scheduler's worker by a pump that is ticked as the
 * render reaches each 50 ms. So the real engine plays the real genre many times
 * faster than real time, and each track is tapped after its fader. Each tap is
 * then rendered with its share of the room, and read as third-octave bands every
 * 100 ms, which is what the four listening models work on. (The echo is left out
 * of the parts; the whole piece has it.)
 *
 * LOUDNESS is ITU-R BS.1770: K-weighted, 400 ms blocks, both gates.
 *
 * THE MODELS are simple curves, not recordings of any one product:
 *   phone    nothing much under 400 Hz (18 dB an octave), a little presence at
 *            3.5 kHz: published phone sweeps start to rise at about 400 Hz
 *   speaker  18 dB an octave under 140 Hz: small wireless speakers are
 *            published at 140 to 170 Hz
 *   car      the cabin lifts what is under 80 Hz by 8 dB an octave, up to 10 dB,
 *            and the road covers it: 68 dB(A) falling 6 dB an octave, under music
 *            at 76 dB. The slope and the two levels are a judgement.
 * What they cannot say is whether it sounds good.
 *
 * `share` is how much of the time a part is playing that some band of it stands
 * clear of everything else (and of the road). A masked part still counts when
 * it is 4 dB under what covers it.
 */

const seeds = (length) => Array.from({ length }, (_, i) => (i + 1) * 1001);
const SECONDS = 84;
const CONCURRENCY = 3;
const FROM_BAR = 13;   // everyone has entered

/** Loudness beside the whole piece, in LU: [least, most] for each part, on each model. */
const BLUES = {
  bass: { flat: [-5, -0.5], speaker: [-6.5, -0.5], phone: [-8, -0.5], car: [-5, -0.5] },
  percussion: { flat: [-7, -1.7], speaker: [-7, -1.8], phone: [-4, 2.5], car: [-6, -0.5] },
  melody: { flat: [-10.5, -4.5], speaker: [-7, -1], phone: [-6.5, 1], car: [-12, -5] },
  pad: { flat: [-13.5, -6], speaker: [-10.5, -3], phone: [-12.5, -3], car: [-15, -7] },
  arp: { flat: [-19, -10], speaker: [-15, -6], phone: [-11, -1], car: [-20, -11] },
};
/** A machine and a bass line, equal partners; the stab is colour behind them, and may sink under the road. */
const ACID = {
  bass: { flat: [-4.5, -1], speaker: [-4.5, -1], phone: [-5, -0.5], car: [-4.5, -1] },
  percussion: { flat: [-6, -1.5], speaker: [-6, -1.5], phone: [-6.5, -1], car: [-6, -1.5] },
  pad: { flat: [-20, -10], speaker: [-20, -9], phone: [-21, -7], car: [-22, -10] },
};
const GENRES = [
  { id: 'blues', windows: BLUES, runs: seeds(16) },
  { id: 'acid-house', windows: ACID, runs: seeds(8), faint: ['pad'] },
];
/** The least share of the time each part must stand clear, by model. The car's is what is left above the road. */
const CLEAR = { flat: 0.75, speaker: 0.75, phone: 0.8, car: 0.1 };
const LUFS = [-18.5, -14];    // the whole piece at the Volume it opens at
const LUFS_ONE = [-20, -13];
const PEAK = 1;                // true peak, full scale: nothing may clip in the converter
const LIMITED_P95 = 3;        // dB: 19 looks in 20 find the limiter doing less than this
const RIDE_DB = 1.9;    // how far the leveller may move in any 2 s

const INIT = (SECS) => {
  const RATE = 48000;
  window.__ticks = new Set(); window.__comps = []; window.__convs = []; window.__edges = [];
  window.Worker = class {
    constructor() { window.__ticks.add(this); }
    postMessage() {}
    terminate() { window.__ticks.delete(this); }
    addEventListener() {}
  };
  const connect = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function join(to, ...rest) {
    if (window.__edges) window.__edges.push([this, to]);
    return connect.call(this, to, ...rest);
  };
  const Offline = OfflineAudioContext;
  const Fake = function Fake() {
    const c = new Offline(14, RATE * SECS, RATE);
    window.__off = c;
    c.destination.channelInterpretation = 'discrete';
    Object.defineProperty(c, 'state', { get: () => 'running' });
    Object.defineProperty(c, 'onstatechange', { set() {}, get: () => null });
    c.__resume = Offline.prototype.resume.bind(c);
    c.__suspend = Offline.prototype.suspend.bind(c);
    c.resume = c.suspend = c.close = () => Promise.resolve();
    for (const [method, list] of [['createDynamicsCompressor', window.__comps], ['createConvolver', window.__convs]]) {
      const make = c[method].bind(c);
      c[method] = () => { const node = make(); list.push(node); return node; };
    }
    return c;
  };
  window.AudioContext = Fake;
  window.webkitAudioContext = Fake;
};

const RENDER = async (SECS) => {
  const RATE = 48000;
  const engine = window.__ambi4Engine;
  engine.setPowerBudget({ maxNotes: Infinity, reverbSeconds: Infinity });
  engine.setPowerBudget = () => {};
  const bars = [];
  engine.on('bar', (b) => bars.push(b.time));
  await engine.start();
  const c = window.__off;
  const analysers = engine.getAnalysers();
  const names = Object.keys(analysers).filter((n) => n !== 'total');
  await new Promise((r) => { setTimeout(r, 1500); });   // the voices' worklets
  const merge = c.createChannelMerger(14);
  merge.connect(c.destination);
  const tap = (node, channel) => {
    const g = c.createGain();
    g.channelCount = 2; g.channelCountMode = 'explicit';
    const split = c.createChannelSplitter(2);
    node.connect(g); g.connect(split);
    split.connect(merge, 0, channel); split.connect(merge, 1, channel + 1);
  };
  const edges = window.__edges;
  const [compressor, limiter] = window.__comps;
  const master = edges.find(([, to]) => to === compressor)[0];
  const room = edges.find(([, to]) => to === window.__convs[0])[0];
  const into = edges.find(([, to]) => to === limiter)[0];
  const leads = (from, to) => edges.some(([a, b]) => a === from && b === to);
  const sends = {};
  names.forEach((name, i) => {
    const tone = edges.find(([, to]) => to === analysers[name])[0];
    const outs = edges.filter(([from]) => from === tone).map(([, to]) => to);
    sends[name] = { dry: outs.find((d) => leads(d, master)), wet: outs.find((d) => leads(d, room)) };
    tap(analysers[name], 2 + 2 * i);
  });
  const reductions = []; const levels = [];
  const STEP = 0.05;
  const pump = (t) => {
    c.__suspend(t).then(async () => {
      for (const w of [...window.__ticks]) if (w.onmessage) w.onmessage({ data: 0 });
      if (Math.round(t / STEP) % 4 === 0 && t > 2) { reductions.push(limiter.reduction); levels.push(into.gain.value); }
      if (t + STEP < SECS - 0.05) pump(t + STEP);
      await new Promise((r) => { const m = new MessageChannel(); m.port1.onmessage = r; m.port2.postMessage(0); });
      c.__resume();
    });
  };
  pump(STEP);
  window.__edges = null;
  const audio = await c.startRendering();
  const length = audio.length;
  const pair = (i) => [audio.getChannelData(i), audio.getChannelData(i + 1)];

  const impulse = window.__convs.at(-1).buffer;
  const inRoom = async (x, dry, wet) => {
    const o = new OfflineAudioContext(2, length, RATE);
    const b = o.createBuffer(2, length, RATE);
    x.forEach((d, i) => b.copyToChannel(d, i));
    const s = o.createBufferSource(); s.buffer = b;
    const g = o.createGain(); g.gain.value = dry; s.connect(g); g.connect(o.destination);
    const h = o.createGain(); h.gain.value = wet * 0.9;   // the engine's reverb return
    const v = o.createConvolver(); v.buffer = impulse;
    s.connect(h); h.connect(v); v.connect(o.destination);
    s.start();
    const y = await o.startRendering();
    return [y.getChannelData(0), y.getChannelData(1)];
  };

  // Third-octave bands, 25 Hz to 20 kHz, in dB, every 100 ms.
  const N = 4096;
  const win = Float32Array.from({ length: N }, (_, i) => Math.sqrt(2 / 3) * (1 - Math.cos((2 * Math.PI * i) / N)));
  const fft = (re, im) => {
    for (let i = 1, j = 0; i < N; i += 1) {
      let b = N >> 1;
      for (; j & b; b >>= 1) j ^= b;
      j ^= b;
      if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
    }
    for (let L = 2; L <= N; L *= 2) {
      for (let k = 0; k < L / 2; k += 1) {
        const co = Math.cos((-2 * Math.PI * k) / L); const si = Math.sin((-2 * Math.PI * k) / L);
        for (let i = k; i < N; i += L) {
          const q = i + L / 2; const u = re[q] * co - im[q] * si; const w = re[q] * si + im[q] * co;
          re[q] = re[i] - u; im[q] = im[i] - w; re[i] += u; im[i] += w;
        }
      }
    }
  };
  const bandOf = Int32Array.from({ length: N / 2 }, (_, k) => Math.round(3 * Math.log2(Math.max((k * RATE) / N, 1) / 1000) + 16));
  const bands = (st) => {
    const rows = [];
    for (let a = 0; a + N <= length; a += RATE / 10) {
      const re = new Float64Array(N); const im = new Float64Array(N);
      for (let i = 0; i < N; i += 1) { re[i] = st[0][a + i] * win[i]; im[i] = st[1][a + i] * win[i]; }
      fft(re, im);
      const row = new Array(30).fill(0);
      for (let k = 1; k < N / 2; k += 1) {
        const b = bandOf[k]; const q = N - k;
        if (b >= 0 && b < 30) row[b] += re[k] ** 2 + im[k] ** 2 + re[q] ** 2 + im[q] ** 2;
      }
      rows.push(row.map((v) => Math.round(100 * Math.log10(v / (N * N) / 2 + 1e-14)) / 10));
    }
    return rows;
  };
  // The highest point the converter will draw between the samples, four to one.
  const between = [0.25, 0.5, 0.75].map((x) => Array.from({ length: 32 }, (_, i) => {
    const d = i - 15 - x;
    return (Math.sin(Math.PI * d) / (Math.PI * d)) * Math.cos((Math.PI * d) / 33) ** 2;
  }));
  const truePeak = (st) => st.reduce((m, d) => {
    let most = m;
    for (let i = 16; i < d.length - 17; i += 1) {
      if (Math.abs(d[i]) < 0.7) continue;
      most = Math.max(most, Math.abs(d[i]));
      for (const from of [i - 1, i]) for (const taps of between) most = Math.max(most, Math.abs(taps.reduce((sum, t, k) => sum + t * d[from - 15 + k], 0)));
    }
    return most;
  }, 0);
  const top = (st) => st.reduce((m, d) => d.reduce((x, v) => Math.max(x, Math.abs(v)), m), 0);

  const parts = {};
  for (const [i, name] of names.entries()) {
    const x = pair(2 + 2 * i);
    if (top(x) > 1e-6) parts[name] = bands(await inRoom(x, sends[name].dry.gain.value, sends[name].wet.gain.value));
  }
  const resolved = engine.getResolved().tracks;
  const out = pair(0);
  return {
    parts, out: bands(out), peak: truePeak(out), bars, reductions, levels,
    voices: Object.fromEntries(names.map((n) => [n, resolved[n].voice])),
  };
};

const FC = Array.from({ length: 30 }, (_, i) => 1000 * 2 ** ((i - 16) / 3));
const pow = (d) => 10 ** (d / 10);
const dB = (x) => 10 * Math.log10(x + 1e-20);
const biquad = (b0, b1, b2, a1, a2) => (f) => {
  const w = (2 * Math.PI * f) / 48000;
  const size = (p, q, r) => (p + q * Math.cos(w) + r * Math.cos(2 * w)) ** 2 + (q * Math.sin(w) + r * Math.sin(2 * w)) ** 2;
  return dB(size(b0, b1, b2) / size(1, a1, a2));
};
const shelf = biquad(1.53512485958697, -2.69169618940638, 1.19839281085285, -1.69065929318241, 0.73248077421585);
const low = biquad(1, -2, 1, -1.99004745483398, 0.99007225036621);
const K = FC.map((f) => shelf(f) + low(f));
const aWeight = (f) => {
  const q = f * f;
  return 20 * Math.log10((12194 ** 2 * q * q) / ((q + 20.6 ** 2) * Math.sqrt((q + 107.7 ** 2) * (q + 737.9 ** 2)) * (q + 12194 ** 2))) + 2;
};
const highpass = (f, corner, order) => -dB(1 + (corner / f) ** (2 * order));
const slope = FC.map((f) => -6 * Math.log2(Math.max(f, 50) / 50));
const slopeA = dB(slope.reduce((s, d, i) => s + pow(d + aWeight(FC[i])), 0));
const MODELS = {
  flat: { curve: FC.map(() => 0) },
  speaker: { curve: FC.map((f) => highpass(f, 140, 3)) },
  phone: { curve: FC.map((f) => highpass(f, 400, 3) + 3 * Math.exp(-(Math.log2(f / 3500) ** 2))) },
  car: { curve: FC.map((f) => Math.min(10, f < 80 ? 8 * Math.log2(80 / f) : 0) + highpass(f, 35, 2)), road: slope.map((d) => d - slopeA + 68), music: 76 },
};

const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
/** Gated loudness of a run of 100 ms K-weighted powers (one channel's; both count). */
function lufs(e) {
  let blocks = [];
  for (let i = 0; i + 4 <= e.length; i += 1) blocks.push(mean(e.slice(i, i + 4)));
  blocks = blocks.filter((b) => dB(b) > -72);
  if (!blocks.length) return -99;
  const gate = mean(blocks) / 10;
  return dB(mean(blocks.filter((b) => b > gate))) + 2.32;
}
const weigh = (row, curve) => row.reduce((s, e, b) => s + e * pow(curve[b] + K[b]), 0);

/** One render: each part's loudness beside the whole and its clear share, on each model. */
function judge(run) {
  const from = Math.ceil(run.bars[FROM_BAR] * 10);
  const names = Object.keys(run.parts);
  const part = Object.fromEntries(names.map((n) => [n, run.parts[n].slice(from, -5).map((row) => row.map(pow))]));
  const whole = part[names[0]].map((_, i) => FC.map((__, b) => names.reduce((s, n) => s + part[n][i][b], 0)));
  const plain = lufs(whole.map((row) => weigh(row, MODELS.flat.curve)));
  const found = {};
  for (const [model, { curve, road, music }] of Object.entries(MODELS)) {
    const total = lufs(whole.map((row) => weigh(row, curve)));
    const noise = (b) => (road ? pow(road[b] - music + plain) : 0);
    for (const n of names) {
      const e = part[n].map((row) => weigh(row, curve));
      const own = lufs(e);
      if (own < -90) continue;
      let playing = 0; let clear = 0;
      e.forEach((x, i) => {
        if (dB(x) + 2.32 < own - 12) return;
        playing += 1;
        for (let b = 2; b < 28; b += 1) {
          const mine = part[n][i][b] * pow(curve[b]);
          if (dB(mine) > dB(whole[i][b] * pow(curve[b]) - mine + noise(b)) - 4) { clear += 1; break; }
        }
      });
      (found[n] ??= {})[model] = { lu: own - total, share: clear / Math.max(1, playing) };
    }
  }
  return { found, loud: lufs(run.out.slice(from, -5).map((row) => weigh(row.map(pow), MODELS.flat.curve))) };
}

export default async function drive(page) {
  const base = await page.evaluate(() => location.origin + location.pathname);
  const browser = page.context().browser();
  const wrong = [];
  const results = {};
  for (const { id, windows, runs: SEEDS, faint = [] } of GENRES) {
    const runs = [];
    let next = 0;
    const one = async (seed) => {
      const context = await browser.newContext();
      try {
        const tab = await context.newPage();
        const errors = [];
        tab.on('pageerror', (e) => errors.push(String(e)));
        await tab.addInitScript(INIT, SECONDS);
        const link = Buffer.from(JSON.stringify({ o: { kind: 'genre', id, seed }, d: {}, c: 'measure', v: 1 })).toString('base64url');
        await tab.goto(`${base}#p=${link}`, { waitUntil: 'networkidle', timeout: 45000 });
        await tab.waitForFunction(() => !!window.__ambi4Engine?.getParams, undefined, { timeout: 60000 });
        await tab.waitForSelector('#generator-app[data-parts="ready"]', { timeout: 20000 });
        await tab.waitForTimeout(400);
        const run = await tab.evaluate(RENDER, SECONDS);
        if (errors.length) throw new Error(`the page threw: ${errors[0]}`);
        runs.push({ seed, voices: run.voices, peak: run.peak, reductions: run.reductions, levels: run.levels, ...judge(run) });
      } finally { await context.close().catch(() => {}); }
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
      while (next < SEEDS.length) { const seed = SEEDS[next]; next += 1; await one(seed); }
    }));

    const table = {};
    for (const [name, models] of Object.entries(windows)) {
      for (const voice of new Set(runs.filter((r) => r.found[name]).map((r) => r.voices[name]))) {
        const row = (table[`${name}: ${voice}`] = {});
        for (const [model, [least, most]] of Object.entries(models)) {
          const seen = runs.filter((r) => r.voices[name] === voice && r.found[name]?.[model]).map((r) => r.found[name][model]);
          const lu = mean(seen.map((s) => s.lu)); const share = mean(seen.map((s) => s.share));
          row[model] = `${lu.toFixed(1)} LU, clear ${Math.round(100 * share)}%`;
          if (lu < least || lu > most) wrong.push(`${id}: ${name} (${voice}) is ${lu.toFixed(1)} LU beside the piece on ${model}; it belongs in ${least} to ${most}`);
          if (share < CLEAR[model] && !(model === 'car' && faint.includes(name))) wrong.push(`${id}: ${name} (${voice}) stands clear only ${Math.round(100 * share)}% of the time on ${model}`);
        }
      }
      if (!runs.some((r) => r.found[name])) wrong.push(`${id}: ${name} never played`);
    }
    const loud = runs.map((r) => r.loud);
    if (mean(loud) < LUFS[0] || mean(loud) > LUFS[1]) wrong.push(`${id}: the pieces average ${mean(loud).toFixed(1)} LUFS`);
    for (const r of runs) if (r.loud < LUFS_ONE[0] || r.loud > LUFS_ONE[1]) wrong.push(`${id}: seed ${r.seed} is ${r.loud.toFixed(1)} LUFS`);
    const peak = Math.max(...runs.map((r) => r.peak));
    if (peak > PEAK) wrong.push(`${id}: the output peaks at ${peak.toFixed(2)}`);
    const reductions = runs.flatMap((r) => r.reductions).sort((a, b) => a - b);
    const p95 = -reductions[Math.floor(reductions.length * 0.05)];
    if (p95 > LIMITED_P95) wrong.push(`${id}: one look in twenty finds the limiter taking ${p95.toFixed(1)} dB`);
    let ride = 0;
    for (const { levels } of runs) for (let i = 10; i < levels.length; i += 1) ride = Math.max(ride, Math.abs(20 * Math.log10(levels[i] / levels[i - 10])));
    if (ride > RIDE_DB) wrong.push(`${id}: the leveller moved ${ride.toFixed(1)} dB in two seconds`);

    results[id] = {
      table, lufs: { mean: +mean(loud).toFixed(1), least: +Math.min(...loud).toFixed(1), most: +Math.max(...loud).toFixed(1) },
      peak: +peak.toFixed(3), limiterP95: +p95.toFixed(1), limiterMedian: +(-reductions[reductions.length >> 1]).toFixed(1), rideIn2s: +ride.toFixed(2),
    };
  }
  if (wrong.length) throw new Error(`${wrong.length} out of place:\n  ${wrong.join('\n  ')}\n${JSON.stringify(results, null, 1)}`);
  return results;
}
