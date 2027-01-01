/**
 * Every factory preset's level, measured against the two public genres.
 *
 *   npm run build && .vibe/measure.sh local drive tests/preset-loudness-drive.mjs
 *
 * genre-measure-drive's method (48 bars, RMS per bar off an AudioWorklet on
 * the output, the median bar, two runs) on the twelve factory presets, with
 * the two public genres measured in the same session as the reference. Each
 * preset and genre arrives through the share link a listener's own link uses,
 * so what is measured is what the app plays, the preset's own Volume included.
 * Math.random is seeded per run, so a run is reproducible note for note.
 *
 * Beside the RMS it measures what an ear makes of it (27.0 beta 4): integrated
 * loudness per ITU-R BS.1770 (K-weighted, 400 ms blocks, both gates, LUFS), the
 * sample peak, and how hard the output limiter works (the share of 50 ms looks
 * at more than 1 dB of reduction, and the deepest). RMS overrates a sub-heavy
 * preset and underrates a hissy one; the two are printed side by side.
 *
 * FAILS when a preset's loudness (LUFS) sits more than LOUDNESS_SPREAD_DB from the
 * reference, its own Volume included. Until 27.0 beta 30 it was the median RMS that was held;
 * the leveller works in LUFS, so a piece at its target can still read low in RMS: loading a preset must not jump the volume. A preset's level is
 * its own per-track Levels, so the fix is one factor over all of them in
 * src/data/factory-presets.json, never code. A quiet preset whose loudest Level
 * is already at 100% cannot be raised that way without changing its balance: it
 * is reported (`atCeiling`), not failed. Far Rain is reported too: it is rain
 * heard far off, and genre-fidelity-smoke holds its texture to 45% or less.
 */

const BARS = 48;
const CONCURRENCY = 5;
const STAGGER_MS = 5000;
const SEEDS = [1001, 20260];
const LOUDNESS_SPREAD_DB = 4;
const REFERENCE = ['synthwave', 'techno-tools'];
/** Quiet on purpose, so a low reading is not a fault (a loud one still is). */
const DISTANT = new Set(['far-rain']);
// Each preset's tempo, which no two share: proof that the link pinned it.
const PRESETS = {
  'deep-focus': 72, 'open-plan': 63, 'glass-office': 74, 'long-read': 66, 'first-light': 84, push: 112,
  sketchbook: 88, 'night-shift': 64, 'wind-down': 52, breathe: 40, 'far-rain': 58, 'dawn-song': 62,
};

const shareLink = (base, origin) => {
  // `c`: without it this is a v0.0.318 link, and plays that build's levels.
  const b64 = Buffer.from(JSON.stringify({ o: origin, d: {}, c: 'measure', v: 1 }), 'utf8').toString('base64')
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${base}#p=${b64}`;
};
const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
const dB = (x) => (x > 0 ? 20 * Math.log10(x) : -120);
const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

/** Integrated loudness from 100 ms K-weighted powers: 400 ms blocks every 100 ms, gated at -70 LUFS and at 10 LU under the rest. */
function integratedLufs(powers) {
  const blocks = [];
  for (let i = 0; i + 4 <= powers.length; i++) blocks.push(mean(powers.slice(i, i + 4)));
  const lufs = (p) => (p > 0 ? -0.691 + 10 * Math.log10(p) : -120);
  const loud = blocks.filter((p) => lufs(p) > -70);
  if (!loud.length) return -120;
  const gate = lufs(mean(loud)) - 10;
  return lufs(mean(loud.filter((p) => lufs(p) > gate)));
}

async function measureOne(browser, base, { kind, id, seed }) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  try {
    const page = await context.newPage();
    await page.addInitScript((s) => {
      let state = s;
      Math.random = () => ((state = (state * 48271) % 2147483647) / 2147483647);
      // The limiter has no public handle; its threshold (-6 dB) names it.
      window.__comps = [];
      const make = BaseAudioContext.prototype.createDynamicsCompressor;
      BaseAudioContext.prototype.createDynamicsCompressor = function patched() {
        const node = make.call(this);
        window.__comps.push(node);
        return node;
      };
    }, seed);
    await page.goto(shareLink(base, kind === 'genre' ? { kind, id, seed } : { kind, id }), { waitUntil: 'networkidle', timeout: 45000 });
    await page.waitForFunction(() => !!window.__ambi4Engine?.getParams, undefined, { timeout: 60000 });
    await page.click('#consent-slot button:has-text("No thanks")').catch(() => {});
    const held = await page.evaluate(() => { const p = window.__ambi4Engine.getParams(); return { genre: p.genre, bpm: p.bpm, volume: p.volume, ts: p.timeSignature,
      topLevel: Math.max(...Object.values(p.tracks).map((t) => (t.level && typeof t.level === 'object' ? t.level.max : t.level))) }; });
    if (kind === 'genre' ? held.genre !== id : held.bpm !== PRESETS[id]) throw new Error(`the link did not pin it: ${JSON.stringify(held)}`);
    await page.evaluate(() => {
      window.__pl = { bars: [], rms: [], k: [], peak: 0, gr: [] };
      setInterval(() => {
        const limiter = window.__comps.find((c) => Math.abs(c.threshold.value + 6) < 1e-6);
        if (limiter && window.__pl.bars.length > 1) window.__pl.gr.push(limiter.reduction);
      }, 50);
      window.__ambi4Engine.on('bar', (e) => window.__pl.bars.push(e.time));
    });
    await page.click('#toggle-play');
    await page.waitForFunction(() => !!window.__ambi4Engine.getOutputAnalyser?.(), undefined, { timeout: 20000 });
    await page.evaluate(async () => {
      const a = window.__ambi4Engine.getOutputAnalyser();
      const ctx = a.context;
      const sink = ctx.createGain();
      sink.gain.value = 0;
      sink.connect(ctx.destination);
      const code = `class PresetTap extends AudioWorkletProcessor {
        constructor() {
          super(); this.sum = 0; this.n = 0; this.t0 = currentTime; this.peak = 0;
          this.k = 0; this.kn = 0; this.kt = currentTime;
          // BS.1770's two filters, designed for this context's sample rate.
          const q = (f0, Q) => { const K = Math.tan(Math.PI * f0 / sampleRate); return { K, Q, a0: 1 + K / Q + K * K }; };
          const s = q(1681.974450955533, 0.7071752369554196), h = q(38.13547087602444, 0.5003270373238773);
          const Vh = Math.pow(10, 3.999843853973347 / 20), Vb = Math.pow(Vh, 0.4996667741545416);
          this.f = [
            [(Vh + Vb * s.K / s.Q + s.K * s.K) / s.a0, 2 * (s.K * s.K - Vh) / s.a0, (Vh - Vb * s.K / s.Q + s.K * s.K) / s.a0,
              2 * (s.K * s.K - 1) / s.a0, (1 - s.K / s.Q + s.K * s.K) / s.a0],
            [1, -2, 1, 2 * (h.K * h.K - 1) / h.a0, (1 - h.K / h.Q + h.K * h.K) / h.a0],
          ];
          this.z = [0, 1].map(() => [[0, 0], [0, 0]]);
        }
        weigh(c, x) {
          for (let j = 0; j < 2; j++) {
            const [b0, b1, b2, a1, a2] = this.f[j]; const z = this.z[c][j];
            const y = b0 * x + z[0]; z[0] = b1 * x - a1 * y + z[1]; z[1] = b2 * x - a2 * y; x = y;
          }
          return x;
        }
        process(inputs) {
          const ch = inputs[0];
          if (ch && ch.length) {
            const L = ch[0], R = ch[1] || ch[0];
            for (let i = 0; i < L.length; i++) {
              const v = (L[i] + R[i]) / 2; this.sum += v * v;
              this.peak = Math.max(this.peak, Math.abs(L[i]), Math.abs(R[i]));
              const l = this.weigh(0, L[i]), r = this.weigh(1, R[i]); this.k += l * l + r * r;
            }
          }
          this.kn += 128;
          if (this.kn >= sampleRate / 10) {
            this.port.postMessage({ kt: this.kt, k: this.k / this.kn, peak: this.peak });
            this.k = 0; this.kn = 0; this.peak = 0; this.kt = currentTime;
          }
          this.n += 128;
          if (this.n >= 2048) {
            this.port.postMessage({ t: this.t0, p: this.sum / this.n });
            this.sum = 0; this.n = 0; this.t0 = currentTime;
          }
          return true;
        }
      }
      registerProcessor('ambi4-preset-tap', PresetTap);`;
      await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([code], { type: 'application/javascript' })));
      const node = new AudioWorkletNode(ctx, 'ambi4-preset-tap', { numberOfInputs: 1, numberOfOutputs: 1 });
      node.port.onmessage = (m) => {
        if ('kt' in m.data) window.__pl.k.push(m.data); else window.__pl.rms.push(m.data);
      };
      a.connect(node);
      node.connect(sink);
    });
    const barSec = ({ '3/4': 3, '4/4': 4, '5/4': 5, '6/8': 3, '7/8': 3.5 }[held.ts] || 4) * 60 / held.bpm;
    await page.waitForFunction((bars) => {
      const rec = window.__pl;
      return rec.bars.length > bars && window.__ambi4Engine.getOutputAnalyser().context.currentTime > rec.bars[bars] + 0.2;
    }, BARS, { timeout: Math.round((BARS + 2) * barSec * 1250) + 40000, polling: 500 });
    const raw = await page.evaluate(() => window.__pl);
    // Bar 0 is the tap's warm-up and the entry bar, as in genre-measure-drive.
    const barDb = [];
    for (let i = 1; i < BARS; i++) {
      const frames = raw.rms.filter((f) => f.t + 0.023 >= raw.bars[i] && f.t + 0.023 < raw.bars[i + 1]);
      if (frames.length) barDb.push(dB(Math.sqrt(mean(frames.map((f) => f.p)))));
    }
    if (barDb.length < BARS - 4) throw new Error(`only ${barDb.length} bars tapped`);
    const heard = raw.k.filter((f) => f.kt >= raw.bars[1] && f.kt < raw.bars[BARS]);
    const gr = raw.gr;
    // No looks at all would read as "never limited".
    if (gr.length < BARS) throw new Error(`the limiter was looked at only ${gr.length} times`);
    return { id, seed, lufs: +integratedLufs(heard.map((f) => f.k)).toFixed(2), peakDb: +dB(Math.max(...heard.map((f) => f.peak))).toFixed(1),
      limitedShare: +(gr.filter((g) => g < -1).length / Math.max(1, gr.length)).toFixed(3), limiterDeepestDb: +Math.min(0, ...gr).toFixed(1), volume: held.volume, topLevel: held.topLevel, medianDb: +median(barDb).toFixed(2), loudestDb: +Math.max(...barDb).toFixed(1) };
  } finally {
    await context.close().catch(() => {});
  }
}

export default async function drive(page) {
  const base = await page.evaluate(() => location.origin + location.pathname);
  const browser = page.context().browser();
  const jobs = [];
  for (const seed of SEEDS) {
    for (const id of REFERENCE) jobs.push({ kind: 'genre', id, seed });
    for (const id of Object.keys(PRESETS)) jobs.push({ kind: 'preset', id, seed });
  }
  const runs = [];
  const faults = [];
  let next = 0;
  await Promise.all(Array.from({ length: CONCURRENCY }, async (_, lane) => {
    await new Promise((r) => setTimeout(r, lane * STAGGER_MS));
    while (next < jobs.length) {
      const job = jobs[next++];
      try {
        runs.push(await measureOne(browser, base, job));
      } catch {
        // A page that never booted is the Mac under load: one rested retry.
        await new Promise((r) => setTimeout(r, 10000));
        try { runs.push(await measureOne(browser, base, job)); } catch (err) { faults.push(`${job.id}/${job.seed}: ${err && err.message}`); }
      }
    }
  }));
  const level = (id) => mean(runs.filter((r) => r.id === id).map((r) => r.medianDb));
  const referenceDb = mean(REFERENCE.map(level));
  const lufsOf = (id) => mean(runs.filter((r) => r.id === id).map((r) => r.lufs));
  const referenceLufs = mean(REFERENCE.map(lufsOf));
  const heard = (id) => ({
    lufs: +lufsOf(id).toFixed(1), offLu: +(lufsOf(id) - referenceLufs).toFixed(1),
    peakDb: Math.max(...runs.filter((r) => r.id === id).map((r) => r.peakDb)),
    limitedShare: +mean(runs.filter((r) => r.id === id).map((r) => r.limitedShare)).toFixed(3),
    limiterDeepestDb: Math.min(...runs.filter((r) => r.id === id).map((r) => r.limiterDeepestDb)),
  });
  const genres = Object.fromEntries(REFERENCE.map((id) => [id, { medianDb: +level(id).toFixed(1), ...heard(id) }]));
  const presets = {};
  for (const id of Object.keys(PRESETS)) {
    const offDb = level(id) - referenceDb;
    const offLu = lufsOf(id) - referenceLufs;
    const atCeiling = offLu < 0 && runs.some((r) => r.id === id && r.topLevel >= 0.99);
    presets[id] = { medianDb: +level(id).toFixed(1), offDb: +offDb.toFixed(1), atCeiling, ...heard(id) };
    if (!atCeiling && !(DISTANT.has(id) && offLu < 0) && !(Math.abs(offLu) <= LOUDNESS_SPREAD_DB)) faults.push(`${id}: ${lufsOf(id).toFixed(1)} LUFS is ${offLu.toFixed(1)} LU from the public genres' ${referenceLufs.toFixed(1)} (allowed ±${LOUDNESS_SPREAD_DB})`);
  }
  const result = { referenceDb: +referenceDb.toFixed(1), referenceLufs: +referenceLufs.toFixed(1), genres, presets, runs };
  if (faults.length) throw new Error(`preset-loudness-drive: ${faults.length} fault(s)\n  ${faults.join('\n  ')}\n${JSON.stringify(result)}`);
  return result;
}
