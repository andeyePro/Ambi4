/**
 * Squelch and the drum machine, measured from a real render against what is
 * published about the circuits they stand for.
 *
 *   npm run build && .vibe/measure.sh local drive tests/squelch-render.mjs
 *
 *  1. a slide is one sound: the pitch bends into place in about 60 ms (an RC
 *     of 12 ms is published) and the level never dips or steps;
 *  2. a slid note leaves the filter closing, and an accent on it opens it;
 *  3. an accent opens the filter further and closes it sooner (200 ms, whatever
 *     the dial says), and accents a sixteenth apart open it further each time;
 *  4. at full Steepness the filter falls at 18 to 24 dB an octave, not 12;
 *  5. an open hat rings until its tie ends and then shuts without a click, and
 *     a shut one is gone within a sixteenth.
 */
const PROBE = async (moduleUrl) => {
  const { VOICES } = await import(moduleUrl);
  const SR = 48000;
  const step = 0.125;
  const acid = VOICES.bass.acid;
  const patchOf = (over = {}) => {
    const p = JSON.parse(JSON.stringify(acid.defaults));
    p.filter = { ...p.filter, cutoff: 500, q: 12, envAmount: 0.8, ...over.filter };
    p.squelch = { decay: 0.5, accent: 0.8, steep: 1, ...over.squelch };
    p.adsr = { attack: 0.003, decay: 1.2, sustain: 0.5, release: 0.03, ...over.adsr };
    return p;
  };
  const render = async (notes, patch, voice = acid, seconds = 2) => {
    const ctx = new OfflineAudioContext(1, SR * seconds, SR);
    let handle = null; let freq = 0; const took = [];
    for (const n of notes) {
      const h = voice.play(ctx, ctx.destination, { velocity: 0.7, duration: step * 0.55, ...n,
        ...(n.slid ? { legatoFrom: { freq, handle, glide: 0.035 } } : {}) }, patch);
      took.push(h?.legato === true);
      handle = h; freq = n.freq;
    }
    return { data: (await ctx.startRendering()).getChannelData(0), took };
  };
  const rms = (d, a, b) => { let s = 0; const i = Math.round(a * SR); const j = Math.round(b * SR); for (let k = i; k < j; k++) s += d[k] * d[k]; return Math.sqrt(s / (j - i)); };
  const dB = (x) => 20 * Math.log10(Math.max(x, 1e-9));
  // The energy of one harmonic band, by Goertzel.
  const at = (d, f, a, n = 2048) => { const w = (2 * Math.PI * f) / SR; let re = 0; let im = 0; const i = Math.round(a * SR); for (let k = 0; k < n; k++) { const h = 0.5 - 0.5 * Math.cos((2 * Math.PI * k) / n); re += d[i + k] * h * Math.cos(w * k); im += d[i + k] * h * Math.sin(w * k); } return Math.hypot(re, im) / n; };
  /** How much there is above 2 kHz at `a`, in dB. */
  const bright = (d, f, a, span = 0.02) => {
    let hi = 0; const n = Math.round(span * SR);
    for (let h = 1; h * f < 12000; h += 1) { if (h * f > 2000) hi += at(d, h * f, a, n) ** 2; }
    return 10 * Math.log10(hi + 1e-14);
  };
  const out = {};

  // 1. Root to octave, slid: the pitch by zero crossings of the fundamental.
  const slideNotes = (v2) => [{ when: 0.2, freq: 65, duration: step * 1.02 }, { when: 0.2 + step, freq: 130, slid: true, duration: 0.3, velocity: v2 }];
  const slid = await render(slideNotes(0.7), patchOf());
  out.took = slid.took[1];
  const join = 0.2 + step;
  const share = (t) => { const hi = at(slid.data, 130, t, 1478); const odd = at(slid.data, 195, t, 1478); return hi / (hi + odd); };
  out.before = +share(join - 0.05).toFixed(2); out.after = +share(join + 0.05).toFixed(2);
  const levels = []; for (let t = join - 0.03; t < join + 0.08; t += 0.0154) levels.push(dB(rms(slid.data, t, t + 0.0154)));
  out.slideDip = +(Math.max(...levels) - Math.min(...levels)).toFixed(1);
  const jump = (d, a, b) => { let m = 0; for (let i = Math.round(a * SR); i < b * SR; i++) m = Math.max(m, Math.abs(d[i] - 2 * d[i - 1] + d[i - 2])); return m; };
  out.slideStep = +(jump(slid.data, join - 0.002, join + 0.004) / jump(slid.data, 0.21, join - 0.002)).toFixed(2);

  // 2. The filter across the slide, and with an accent on the slid note.
  const hit = (await render(slideNotes(0.95), patchOf())).data;
  const none = (await render(slideNotes(0.95), patchOf({ squelch: { accent: 0 } }))).data;
  out.slidBright = +bright(none, 130, join + 0.02).toFixed(1);
  out.slidAccentBright = +bright(hit, 130, join + 0.02).toFixed(1);

  // 3. One note plain and accented, its filter long open.
  const long = { when: 0.2, freq: 65, duration: 1 };
  const plain = (await render([{ ...long }], patchOf({ squelch: { decay: 1 } }))).data;
  const loud = (await render([{ ...long, velocity: 0.95 }], patchOf({ squelch: { decay: 1 } }))).data;
  const same = (await render([{ ...long, velocity: 0.95 }], patchOf({ squelch: { decay: 1, accent: 0 } }))).data;
  out.plain = [0.21, 0.5].map((t) => +bright(plain, 65, t, 0.0308).toFixed(1));
  out.unaccented = [0.21, 0.5].map((t) => +bright(same, 65, t, 0.0308).toFixed(1));
  out.accented = [0.21, 0.5].map((t) => +bright(loud, 65, t, 0.0308).toFixed(1));
  const run = [0, 1, 2].map((i) => ({ when: 0.2 + i * step, freq: 65, velocity: 0.95 }));
  const three = (await render(run, patchOf({ filter: { cutoff: 300 } }))).data;
  out.run = run.map((n) => +bright(three, 65, n.when + 0.005, 0.0308).toFixed(1));

  // 4. The slope, two to three octaves above the cutoff, the filter held still.
  const still = async (steep) => {
    const d = (await render([{ ...long }], patchOf({ filter: { cutoff: 300, q: 1, envAmount: 0 }, squelch: { steep, accent: 0 } }))).data;
    // The saw itself falls 6 dB an octave.
    return +(dB(at(d, 65 * 18, 0.5, 8192)) - dB(at(d, 65 * 36, 0.5, 8192)) - 6).toFixed(1);
  };
  out.slopes = [await still(0), await still(1)];

  // 5. The hat.
  const kit = VOICES.percussion.machine;
  const hat = async (over) => (await render([{ when: 0.2, kind: 'high', freq: null, midi: null, duration: 0.14, ...over }], null, kit, 1)).data;
  const shut = await hat({}); const open = await hat({ held: true, duration: 0.25 });
  out.shut = [0.2, 0.3].map((t) => +dB(rms(shut, t, t + 0.02)).toFixed(1));
  out.open = [0.2, 0.42, 0.5].map((t) => +dB(rms(open, t, t + 0.02)).toFixed(1));
  const sounds = {};
  for (const kind of ['low', 'mid', 'high']) sounds[kind] = +dB(rms(await hat({ kind, velocity: 0.8 }), 0.2, 0.4)).toFixed(1);
  out.sounds = sounds;
  out.others = {};
  for (const id of ['soft', 'dust', 'tick']) out.others[id] = await Promise.all(['low', 'mid', 'high'].map(async (kind) => {
    const d = (await render([{ when: 0.2, kind, freq: null, midi: null, duration: 0.14, velocity: 0.8 }], null, VOICES.percussion[id], 1)).data;
    return +dB(rms(d, 0.2, 0.4)).toFixed(1);
  }));
  return out;
};

export default async function drive(page) {
  const moduleUrl = await page.evaluate(async () => {
    const html = await (await fetch('/')).text();
    const entry = html.match(/\/_astro\/index\.astro[^"']+\.js/);
    const nested = (await (await fetch(entry[0])).text()).match(/engine-voices\.[A-Za-z0-9_-]+\.js/);
    return `/_astro/${nested[0]}`;
  });
  const r = await page.evaluate(([fn, url]) => new Function(`return (${fn})`)()(url), [PROBE.toString(), moduleUrl]);
  const faults = [];
  const must = (ok, what) => { if (!ok) faults.push(what); };
  must(r.took, 'the second note was struck, not slid into');
  must(r.before < 0.7 && r.after > 0.9, `the pitch did not bend: ${r.before} to ${r.after}`);
  must(r.slideDip < 6, `the level moves ${r.slideDip} dB across a slide`);
  must(r.slideStep < 1.2, `a step of ${r.slideStep} at the join`);
  must(r.slidAccentBright > r.slidBright + 4, `an accent on a slid note: ${r.slidBright} to ${r.slidAccentBright} dB`);
  must(r.accented[0] > r.unaccented[0] + 2, `an accent opens the filter ${r.unaccented[0]} to ${r.accented[0]} dB`);
  must(r.accented[1] < r.unaccented[1] - 3, `and closes it sooner: ${r.unaccented[1]} to ${r.accented[1]} dB`);
  must(r.run[1] > r.run[0] + 1 && r.run[2] > r.run[1], `a run of accents: ${r.run}`);
  must(r.slopes[0] < 16 && r.slopes[1] > 18 && r.slopes[1] < 28, `slopes of ${r.slopes} dB an octave`);
  must(r.shut[1] < r.shut[0] - 20, `a shut hat rings: ${r.shut}`);
  must(r.open[1] > r.open[0] - 16 && r.open[2] < r.open[1] - 20, `an open hat: ${r.open}`);
  if (faults.length) throw new Error(`squelch-render: ${faults.join('; ')}\n${JSON.stringify(r)}`);
  return r;
}
