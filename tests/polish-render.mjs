/**
 * Polish — Glue, Drive (warmth) and Tone — measured from REAL offline renders.
 *
 *   npm run build && .vibe/measure.sh local drive tests/polish-render.mjs
 *
 * (Also runs in Node against dist/ on node-web-audio-api, the second Web
 * Audio engine this house renders on — see docs/rendering-host.md.)
 *
 * tests/polish-smoke.mjs holds the graph, the sanitiser and the share/recipe
 * round trip under a mock. A mock cannot hear what a compressor or a shelf
 * actually DOES to a signal, so this file renders through the very functions
 * the engine calls — connectGlueStage, connectDriveStage, connectToneStage,
 * imported from the shipped bundle — and measures:
 *
 *  1. GLUE: the gain reduction, in dB, on a loud burst at glue = 1 (at least
 *     GLUE_MIN_GR_DB), and that a QUIET sine — below every threshold the law
 *     uses — leaves at the level it arrived (within 0.5 dB) at every glue,
 *     because the trim cancels the compressor's own makeup.
 *  2. WARMTH (master Drive): THD on a sine at the drive reference level grows
 *     from clean at 0 to at least WARMTH_MIN_THD at 1.
 *  3. TONE: the spectral slope, in dB per octave, fitted across 100 Hz –
 *     6.4 kHz, at tone = +1 and −1 — positive, negative, symmetric, and the
 *     pivot itself within 0.5 dB of untouched.
 *  4. NO CLICK: each dial moved while a sine sounds — off → full, full →
 *     off, and Tone end to end — never steps the signal harder, nor bends it
 *     more sharply (the second difference, where a step of any size shows),
 *     than the sine's own steepest either side of the move (× STEP_MARGIN).
 */

const PROBE = async (moduleUrl) => {
  const m = await import(moduleUrl);
  const SR = 48000;
  const need = ['connectGlueStage', 'connectToneStage', 'connectDriveStage', 'glueLaw', 'toneLaw', 'DRIVE_REFERENCE'];
  const missing = need.filter((k) => !(k in m));
  if (missing.length) return { error: `the engine bundle has no ${missing.join(', ')}` };
  const STAGES = { glue: m.connectGlueStage, tone: m.connectToneStage, drive: (ctx, f, t, v, at) => m.connectDriveStage(ctx, f, t, '4x', v, at) };

  /**
   * One render: a sine of `freq` at peak `amp` into `from`, `to` into the
   * destination, today's dry wire from → to, and the stage applied at each
   * [time, value] in `moves` (time 0 before rendering starts).
   */
  async function render(kind, freq, amp, moves, secs = 1) {
    const ctx = new OfflineAudioContext(1, Math.round(SR * secs), SR);
    const osc = ctx.createOscillator();
    osc.frequency.value = freq;
    const from = ctx.createGain();
    from.gain.value = amp;
    const to = ctx.createGain();
    osc.connect(from);
    from.connect(to);
    to.connect(ctx.destination);
    osc.start(0);
    for (const [time, value] of moves) {
      if (time === 0) { STAGES[kind](ctx, from, to, value, 0); continue; }
      ctx.suspend(time).then(() => { STAGES[kind](ctx, from, to, value, time); ctx.resume(); });
    }
    const buf = await ctx.startRendering();
    return buf.getChannelData(0);
  }

  const rmsDb = (d, from, to) => {
    let s = 0;
    const a = Math.floor(from * SR);
    const b = Math.floor(to * SR);
    for (let i = a; i < b; i++) s += d[i] * d[i];
    return 10 * Math.log10(s / (b - a) + 1e-30);
  };
  /** Harmonic amplitudes 1..9 by direct DFT over a whole number of cycles. */
  const harmonics = (d, freq, from) => {
    const start = Math.floor(from * SR);
    const N = 128 * 128;
    let mean = 0;
    for (let i = 0; i < N; i++) mean += d[start + i];
    mean /= N;
    const h = [];
    for (let k = 1; k <= 9; k++) {
      let re = 0;
      let im = 0;
      for (let i = 0; i < N; i++) {
        const ph = (2 * Math.PI * freq * k * i) / SR;
        re += (d[start + i] - mean) * Math.cos(ph);
        im += (d[start + i] - mean) * Math.sin(ph);
      }
      h.push((2 * Math.hypot(re, im)) / N);
    }
    return h;
  };
  const thd = (h) => Math.sqrt(h.slice(1).reduce((a, b) => a + b * b, 0)) / h[0];
  const maxStep = (d, from, to) => {
    let worst = 0;
    for (let i = Math.max(1, Math.floor(from * SR)); i < Math.min(d.length, Math.floor(to * SR)); i++) {
      worst = Math.max(worst, Math.abs(d[i] - d[i - 1]));
    }
    return worst;
  };
  /**
   * The steepest CHANGE of slope — the second difference. A sine's is tiny
   * (A·ω², 5e-4 at 220 Hz and 0.66 peak) and smooth, while a step of size D
   * in the stream shows up as a second difference of about D. A gain or a
   * shelf that jumps from loud to quiet can hide under the first difference
   * (the signal after it is gentler than before); it cannot hide here.
   */
  const maxBend = (d, from, to) => {
    let worst = 0;
    for (let i = Math.max(2, Math.floor(from * SR)); i < Math.min(d.length, Math.floor(to * SR)); i++) {
      worst = Math.max(worst, Math.abs(d[i] - 2 * d[i - 1] + d[i - 2]));
    }
    return worst;
  };

  const out = {};

  // 1. Glue. 375 Hz: 128 samples a cycle, so every window holds whole cycles.
  {
    const loud = 10 ** (-6 / 20);
    const quiet = 10 ** (-40 / 20);
    const dryLoud = rmsDb(await render('glue', 375, loud, []), 0.6, 1);
    const wetLoud = rmsDb(await render('glue', 375, loud, [[0, 1]]), 0.6, 1);
    out.glueGainReductionDb = +(dryLoud - wetLoud).toFixed(2);
    out.glueQuietDeltaDb = {};
    const dryQuiet = rmsDb(await render('glue', 375, quiet, []), 0.6, 1);
    for (const g of [0.25, 0.5, 1]) {
      const wet = rmsDb(await render('glue', 375, quiet, [[0, g]]), 0.6, 1);
      out.glueQuietDeltaDb[g] = +(wet - dryQuiet).toFixed(3);
    }
  }

  // 2. Warmth: the master Drive stage, at its documented reference level.
  {
    const amp = m.DRIVE_REFERENCE;
    out.warmthThd = {};
    for (const d of [0, 0.5, 1]) {
      const data = await render('drive', 375, amp, d > 0 ? [[0, d]] : []);
      out.warmthThd[d] = +(thd(harmonics(data, 375, 0.5)) * 100).toFixed(3);
    }
  }

  // 3. Tone: a sine at each octave from 100 Hz to 6.4 kHz, wet over dry.
  {
    const freqs = [100, 200, 400, 800, 1600, 3200, 6400];
    const amp = 0.1;
    const dry = [];
    for (const f of freqs) dry.push(rmsDb(await render('tone', f, amp, [], 0.6), 0.4, 0.6));
    out.toneSlopeDbPerOct = {};
    out.tonePivotDb = {};
    out.toneBandsDb = {};
    for (const t of [1, -1]) {
      const gains = [];
      for (let i = 0; i < freqs.length; i++) {
        gains.push(rmsDb(await render('tone', freqs[i], amp, [[0, t]], 0.6), 0.4, 0.6) - dry[i]);
      }
      // Least-squares slope of gain (dB) on log2(frequency).
      const xs = freqs.map((f) => Math.log2(f));
      const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
      const my = gains.reduce((a, b) => a + b, 0) / gains.length;
      let num = 0;
      let den = 0;
      for (let i = 0; i < xs.length; i++) { num += (xs[i] - mx) * (gains[i] - my); den += (xs[i] - mx) ** 2; }
      out.toneSlopeDbPerOct[t] = +(num / den).toFixed(3);
      out.tonePivotDb[t] = +gains[freqs.indexOf(800)].toFixed(3);
      out.toneBandsDb[t] = gains.map((g) => +g.toFixed(2));
    }
  }

  // 4. No click: every dial moved mid-note. 220 Hz at peak 0.35 — the
  // programme's level after the makeup — so the sine's own steepest step is
  // ~0.01 and a gain step of a few percent would stand far above it.
  {
    const amp = 0.35;
    const cases = [
      ['glue', [[0.4, 1], [1.2, 0]]],
      ['drive', [[0.4, 1], [1.2, 0]]],
      ['tone', [[0.4, -1], [1.2, 1], [2.0, 0]]],
    ];
    out.steps = {};
    for (const [kind, moves] of cases) {
      const data = await render(kind, 220, amp, moves, 2.8);
      const rows = [];
      for (const [time] of moves) {
        const before = maxStep(data, time - 0.2, time - 0.01);
        const during = maxStep(data, time - 0.01, time + 0.4);
        const after = maxStep(data, time + 0.4, time + 0.6);
        rows.push({
          time,
          before: +before.toFixed(5),
          during: +during.toFixed(5),
          after: +after.toFixed(5),
          bendBefore: +maxBend(data, time - 0.2, time - 0.01).toFixed(6),
          bendDuring: +maxBend(data, time - 0.01, time + 0.4).toFixed(6),
          bendAfter: +maxBend(data, time + 0.4, time + 0.6).toFixed(6),
        });
      }
      out.steps[kind] = rows;
    }
  }
  return out;
};

const GLUE_MIN_GR_DB = 6;
const GLUE_QUIET_TOL_DB = 0.5;
const WARMTH_MIN_THD = 3; // percent, at drive 1
const TONE_MIN_SLOPE = 1.2; // dB per octave at |tone| = 1
const STEP_MARGIN = 1.25;

export default async function drive(page) {
  const moduleUrl = await page.evaluate(async () => {
    const html = await (await fetch('/')).text();
    const direct = html.match(/\/_astro\/ambient-engine\.[A-Za-z0-9_-]+\.js/);
    if (direct) return direct[0];
    const entry = html.match(/\/_astro\/index\.astro[^"']+\.js/);
    if (!entry) return null;
    const js = await (await fetch(entry[0])).text();
    const nested = js.match(/ambient-engine\.[A-Za-z0-9_-]+\.js/);
    return nested ? `/_astro/${nested[0]}` : null;
  });
  if (!moduleUrl) throw new Error('polish-render: could not find the ambient-engine module URL');
  const r = await page.evaluate(
    ([fn, url]) => new Function(`return (${fn})`)()(url),
    [PROBE.toString(), moduleUrl],
  );
  if (r.error) throw new Error(`polish-render: ${r.error}`);

  const failures = [];
  if (!(r.glueGainReductionDb >= GLUE_MIN_GR_DB)) {
    failures.push(`glue 1 pulls a −6 dBFS burst down ${r.glueGainReductionDb} dB, under ${GLUE_MIN_GR_DB}`);
  }
  for (const [g, delta] of Object.entries(r.glueQuietDeltaDb)) {
    if (!(Math.abs(delta) <= GLUE_QUIET_TOL_DB)) failures.push(`glue ${g} moves a −40 dBFS sine ${delta} dB — the makeup is not cancelled`);
  }
  if (!(r.warmthThd[0] < 0.1)) failures.push(`the dry path carries ${r.warmthThd[0]}% THD`);
  if (!(r.warmthThd[1] >= WARMTH_MIN_THD && r.warmthThd[1] > r.warmthThd[0.5])) {
    failures.push(`warmth THD ${JSON.stringify(r.warmthThd)} does not grow to ${WARMTH_MIN_THD}% at 1`);
  }
  const up = r.toneSlopeDbPerOct[1];
  const down = r.toneSlopeDbPerOct[-1];
  if (!(up >= TONE_MIN_SLOPE)) failures.push(`tone +1 tilts ${up} dB/oct, under +${TONE_MIN_SLOPE}`);
  if (!(down <= -TONE_MIN_SLOPE)) failures.push(`tone −1 tilts ${down} dB/oct, not under −${TONE_MIN_SLOPE}`);
  if (!(Math.abs(up + down) < 0.1)) failures.push(`tone ±1 is not symmetric: ${up} and ${down} dB/oct`);
  for (const [t, db] of Object.entries(r.tonePivotDb)) {
    if (!(Math.abs(db) < 0.5)) failures.push(`tone ${t} moves the 800 Hz pivot ${db} dB`);
  }
  for (const [kind, rows] of Object.entries(r.steps)) {
    for (const row of rows) {
      const limit = STEP_MARGIN * Math.max(row.before, row.after);
      if (!(row.during <= limit)) failures.push(`${kind} moved at ${row.time} s steps ${row.during}, over ${limit.toFixed(5)} (the sine's own ${row.before} / ${row.after})`);
      const bendLimit = STEP_MARGIN * Math.max(row.bendBefore, row.bendAfter);
      if (!(row.bendDuring <= bendLimit)) failures.push(`${kind} moved at ${row.time} s bends ${row.bendDuring}, over ${bendLimit.toFixed(6)} (the sine's own ${row.bendBefore} / ${row.bendAfter}) — a step in the stream`);
    }
  }
  if (failures.length) throw new Error(`polish-render:\n  ${failures.join('\n  ')}\n${JSON.stringify(r)}`);
  return r;
}
