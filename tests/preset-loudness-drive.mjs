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
 * FAILS when a preset's median sits more than LOUDNESS_SPREAD_DB from the
 * reference: loading a preset must not jump the volume. A preset's level is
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
  const b64 = Buffer.from(JSON.stringify({ o: origin, d: {}, v: 1 }), 'utf8').toString('base64')
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${base}#p=${b64}`;
};
const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
const dB = (x) => (x > 0 ? 20 * Math.log10(x) : -120);
const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

async function measureOne(browser, base, { kind, id, seed }) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  try {
    const page = await context.newPage();
    await page.addInitScript((s) => {
      let state = s;
      Math.random = () => ((state = (state * 48271) % 2147483647) / 2147483647);
    }, seed);
    await page.goto(shareLink(base, kind === 'genre' ? { kind, id, seed } : { kind, id }), { waitUntil: 'networkidle', timeout: 45000 });
    await page.waitForFunction(() => !!window.__ambi4Engine?.getParams, undefined, { timeout: 60000 });
    await page.click('#consent-slot button:has-text("No thanks")').catch(() => {});
    const held = await page.evaluate(() => { const p = window.__ambi4Engine.getParams(); return { genre: p.genre, bpm: p.bpm, volume: p.volume, ts: p.timeSignature,
      topLevel: Math.max(...Object.values(p.tracks).map((t) => (t.level && typeof t.level === 'object' ? t.level.max : t.level))) }; });
    if (kind === 'genre' ? held.genre !== id : held.bpm !== PRESETS[id]) throw new Error(`the link did not pin it: ${JSON.stringify(held)}`);
    await page.evaluate(() => {
      window.__pl = { bars: [], rms: [] };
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
        constructor() { super(); this.sum = 0; this.n = 0; this.t0 = currentTime; }
        process(inputs) {
          const ch = inputs[0];
          if (ch && ch.length) {
            const L = ch[0], R = ch[1] || ch[0];
            for (let i = 0; i < L.length; i++) { const v = (L[i] + R[i]) / 2; this.sum += v * v; }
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
      node.port.onmessage = (m) => window.__pl.rms.push(m.data);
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
    return { id, seed, volume: held.volume, topLevel: held.topLevel, medianDb: +median(barDb).toFixed(2), loudestDb: +Math.max(...barDb).toFixed(1) };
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
  const presets = {};
  for (const id of Object.keys(PRESETS)) {
    const offDb = level(id) - referenceDb;
    const atCeiling = offDb < 0 && runs.some((r) => r.id === id && r.topLevel >= 0.99);
    presets[id] = { medianDb: +level(id).toFixed(1), offDb: +offDb.toFixed(1), atCeiling };
    if (!atCeiling && !(DISTANT.has(id) && offDb < 0) && !(Math.abs(offDb) <= LOUDNESS_SPREAD_DB)) faults.push(`${id}: median ${level(id).toFixed(1)} dBFS is ${offDb.toFixed(1)} dB from the public genres' ${referenceDb.toFixed(1)} (allowed ±${LOUDNESS_SPREAD_DB})`);
  }
  const result = { referenceDb: +referenceDb.toFixed(1), presets, runs };
  if (faults.length) throw new Error(`preset-loudness-drive: ${faults.length} fault(s)\n  ${faults.join('\n  ')}\n${JSON.stringify(result)}`);
  return result;
}
