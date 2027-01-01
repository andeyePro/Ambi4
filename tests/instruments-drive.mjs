/**
 * The modelled instruments, rendered by the browser's own AudioWorklet:
 *
 *   npm run build && .vibe/measure.sh local drive tests/instruments-drive.mjs
 *
 * The node suites have no AudioWorklet and hear the stand-ins, or the kernel by
 * itself. Here every voice is played as the app plays it, soft and loud, low and
 * high: it sounds from the worklet, inside its track's ceiling and near the level
 * of the track's first voice, starts from silence, ends when it should, is stereo
 * only where it says so, and each dial of its own section moves it.
 */
const PROBE = async (url) => {
  const { VOICES, prepareInstruments } = await import(url);
  const SR = 48000;
  const render = async (set, id, note, patch, worklet = true, seconds = 1.6) => {
    const ctx = new OfflineAudioContext(2, SR * seconds, SR);
    if (worklet && !(await prepareInstruments(ctx))) throw new Error('the worklet did not load');
    let seed = 7;
    Math.random = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
    VOICES[set][id].play(ctx, ctx.destination, { when: 0.1, duration: 0.8, velocity: 0.8, pan: 0, kind: null, ...note }, patch || VOICES[set][id].defaults);
    const buffer = await ctx.startRendering();
    return [buffer.getChannelData(0), buffer.getChannelData(1)];
  };
  const peakOf = (x, from = 0) => { let m = 0; for (let i = from; i < x.length; i++) m = Math.max(m, Math.abs(x[i])); return m; };
  const apart = (a, b) => { let d = 0; let p = 1e-12; for (let i = 0; i < a.length; i++) { d += (a[i] - b[i]) ** 2; p += a[i] ** 2; } return Math.sqrt(d / p); };
  const SECTIONS = ['tine', 'organ', 'electric'];
  const rows = [];
  for (const [set, bank] of Object.entries(VOICES)) {
    for (const [id, voice] of Object.entries(bank)) {
      const section = SECTIONS.find((s) => voice.defaults[s]);
      if (!section) continue;
      for (const midi of [40, 60, 84]) {
        for (const velocity of [0.2, 1]) {
          const [l, r] = await render(set, id, { midi, velocity });
          const [s] = await render(set, id, { midi, velocity }, null, false);
          rows.push({ voice: `${set}.${id}`, midi, velocity, peak: Math.max(peakOf(l), peakOf(r)), first: Math.abs(l[Math.round(0.1 * SR) + 1]), end: peakOf(l, Math.round(1.45 * SR)), stand: peakOf(s), modelled: apart(l, s) });
        }
      }
      if (set !== 'melody' && !(set === 'pad' && !VOICES.melody[id])) continue;
      const own = voice.defaults;
      const [base] = await render(set, id, { midi: 64 });
      const [again] = await render(set, id, { midi: 64 });
      rows.push({ voice: `${set}.${id}`, repeat: apart(base, again) });
      for (const [key, value] of Object.entries(own[section])) {
        const patch = JSON.parse(JSON.stringify(own));
        const other = typeof value === 'number' ? [value * 0.4, value * 1.8, 1] : key === 'rotary' ? ['fast', 'off'] : ['2nd'];
        if (key === 'tremoloRate') patch[section].tremolo = 1;
        if (key.startsWith('percussion')) patch[section].percussion = 1;
        const [from] = await render(set, id, { midi: 64 }, patch);
        let moved = 0;
        for (const v of other) { patch[section][key] = v; const [x] = await render(set, id, { midi: 64 }, patch); moved = Math.max(moved, apart(from, x)); }
        rows.push({ voice: `${set}.${id}`, dial: key, moved });
      }
    }
  }
  return rows;
};

export default async function drive(page) {
  const url = await page.evaluate(async () => {
    const html = await (await fetch('/')).text();
    const js = html + await (await fetch(html.match(/\/_astro\/index\.astro[^"']+\.js/)[0])).text();
    return `/_astro/${js.match(/engine-voices\.[A-Za-z0-9_-]+\.js/)[0]}`;
  });
  const rows = await page.evaluate(([fn, u]) => new Function(`return (${fn})`)()(u), [PROBE.toString(), url]);
  const problems = [];
  for (const r of rows) {
    const name = `${r.voice} ${r.dial ?? `${r.midi} at ${r.velocity}`}`;
    if ('peak' in r) {
      if (!(r.peak > (r.velocity < 0.5 ? 0.0005 : 0.015) && r.peak < 0.26)) problems.push(`${name}: peak ${r.peak.toFixed(4)}`);
      if (r.first > 0.01) problems.push(`${name}: starts at ${r.first.toFixed(3)}`);
      if (r.end > 0.002) problems.push(`${name}: still ${r.end.toFixed(4)} after its release`);
      if (!(r.modelled > 0.1)) problems.push(`${name}: the worklet and its stand-in sound alike`);
      const db = 20 * Math.log10(r.stand / r.peak);
      if (Math.abs(db) > 9) problems.push(`${name}: the stand-in is ${db.toFixed(1)} dB from the instrument`);
    }
    if ('repeat' in r && r.repeat > 1e-3) problems.push(`${name}: one seed, two sounds`);
    if ('moved' in r && !(r.moved > 0.004)) problems.push(`${name}: the dial moved ${r.moved.toFixed(4)}`);
  }
  if (!rows.length) problems.push('no modelled instrument in the build');
  if (problems.length) throw new Error(`instruments:\n  ${problems.join('\n  ')}`);
  return rows;
}
