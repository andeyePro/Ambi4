/**
 * The Double bass and the Acoustic kit, rendered by the
 * browser's own AudioWorklet:
 *
 *   npm run build && .vibe/measure.sh local drive tests/band-instruments-drive.mjs
 *
 * The node suites have no AudioWorklet and hear only the stand-ins. Here every
 * voice is rendered at soft and loud, low and high: it sounds from the worklet,
 * at its pitch, inside its track's ceiling, starts from silence, and each dial
 * moves it.
 */
const PROBE = async (url) => {
  const { VOICES, prepareModalNotes } = await import(url);
  const SR = 48000;
  const render = async (set, id, note, patch, worklet = true, seconds = 1.6) => {
    const ctx = new OfflineAudioContext(1, SR * seconds, SR);
    if (worklet && !(await prepareModalNotes(ctx))) throw new Error('the worklet did not load');
    // The same draws every time, so two plays differ only by what was moved.
    let seed = 7;
    Math.random = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
    VOICES[set][id].play(ctx, ctx.destination, { when: 0.1, duration: 0.8, velocity: 0.8, pan: 0, kind: null, ...note }, patch || VOICES[set][id].defaults);
    return (await ctx.startRendering()).getChannelData(0);
  };
  const at = (x, f, from, n) => {
    let re = 0; let im = 0;
    for (let i = 0; i < n; i++) { const g = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n); re += x[from + i] * g * Math.cos((2 * Math.PI * f * i) / SR); im += x[from + i] * g * Math.sin((2 * Math.PI * f * i) / SR); }
    return Math.hypot(re, im);
  };
  const peakOf = (x) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  const rows = [];
  for (const [set, id, midis] of [['bass', 'double', [28, 40, 52]]]) {
    for (const midi of midis) {
      const freq = 440 * 2 ** ((midi - 69) / 12);
      const still = JSON.parse(JSON.stringify(VOICES[set][id].defaults));
      let peak = 0;
      for (const velocity of [0.2, 0.7, 1]) peak = Math.max(peak, peakOf(await render(set, id, { midi, velocity }, still)));
      const x = await render(set, id, { midi }, still);
      let best = 0; let cents = null;
      // The second harmonic stands in where the bass's own is below its body.
      for (let c = -60; c <= 60; c += 4) { const a = at(x, 2 * freq * 2 ** (c / 1200), 9600, 24000); if (a > best) { best = a; cents = c; } }
      rows.push({ voice: `${set}.${id}`, midi, peak, first: Math.abs(x[Math.round(0.1 * SR) + 1]), cents });
    }
    const difference = async (over) => {
      const base = JSON.parse(JSON.stringify(VOICES[set][id].defaults));
      const moved = JSON.parse(JSON.stringify(base)); Object.assign(moved.pluck, over);
      const [a, b] = [await render(set, id, { midi: midis[1] }, base), await render(set, id, { midi: midis[1] }, moved)];
      let d = 0; let p = 0; for (let i = 0; i < a.length; i++) { d += (a[i] - b[i]) ** 2; p += a[i] ** 2; }
      return Math.sqrt(d / p);
    };
    const nothing = await difference({});
    for (const over of [{ damping: 1 }, { brightness: 1 }, { position: 0.5 }, { finger: 1 }]) {
      rows.push({ voice: `${set}.${id}`, dial: Object.keys(over)[0], moved: await difference(over), nothing });
    }
  }
  for (const kind of ['low', 'mid', 'high']) {
    const x = await render('percussion', 'acoustic', { kind, velocity: 1, duration: 0.2 });
    const stand = await render('percussion', 'acoustic', { kind, velocity: 1, duration: 0.2 }, null, false);
    rows.push({ voice: `kit.${kind}`, peak: peakOf(x), stand: peakOf(stand), first: Math.abs(x[Math.round(0.1 * SR) + 1]) });
  }
  // The kit's own three dials.
  const kit = (over) => { const p = JSON.parse(JSON.stringify(VOICES.percussion.acoustic.defaults)); Object.assign(p.strike, over); return p; };
  const power = (x, from, to) => { let e = 0; for (let i = Math.round(from * SR); i < Math.round(to * SR); i++) e += x[i] ** 2; return e; };
  const hits = async (kind, over, n = 8) => {
    const ctx = new OfflineAudioContext(1, SR * n, SR);
    await prepareModalNotes(ctx);
    let seed = 11;
    Math.random = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
    for (let i = 0; i < n; i++) VOICES.percussion.acoustic.play(ctx, ctx.destination, { when: i + 0.1, duration: 0.2, velocity: 0.8, pan: 0, kind, midi: null }, kit(over));
    const x = (await ctx.startRendering()).getChannelData(0);
    return Array.from({ length: n }, (_, i) => ({ loud: 10 * Math.log10(power(x, i + 0.1, i + 0.9)), tail: 10 * Math.log10(power(x, i + 0.35, i + 0.9) / power(x, i + 0.1, i + 0.9)) }));
  };
  const spread = (list) => Math.max(...list) - Math.min(...list);
  const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length;
  for (const kind of ['low', 'mid', 'high']) {
    const alike = await hits(kind, { vary: 0, bury: 0 }); const varied = await hits(kind, { vary: 1, bury: 0 });
    rows.push({ voice: `kit.${kind}`, dial: 'vary', moved: spread(varied.map((h) => h.tail)) / 10, nothing: spread(alike.map((h) => h.tail)) / 10 });
  }
  const bounced = await hits('low', { vary: 0, bury: 0 }); const buried = await hits('low', { vary: 0, bury: 1 });
  rows.push({ voice: 'kit.low', dial: 'bury', moved: (mean(bounced.map((h) => h.tail)) - mean(buried.map((h) => h.tail))) / 10, nothing: 0 });
  for (const buzz of [0, 1]) {
    const x = await render('percussion', 'acoustic', { kind: 'mid', midi: null, buzz: 41, velocity: 0.8, duration: 0.3 }, kit({ buzz }));
    rows.push({ voice: 'kit.mid', dial: `buzz ${buzz}`, level: peakOf(x), first: Math.abs(x[Math.round(0.1 * SR) + 1]) });
  }
  // At its own setting the rattle stays well under the bass's top: any nearer and
  // the two are heard as one distorted bass.
  const top = async (buf) => {
    const c = new OfflineAudioContext(1, buf.length, SR);
    const b = c.createBuffer(1, buf.length, SR); b.copyToChannel(buf, 0);
    const n = c.createBufferSource(); n.buffer = b;
    const h = [0, 1].map(() => { const f = c.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 1000; return f; });
    n.connect(h[0]); h[0].connect(h[1]); h[1].connect(c.destination); n.start();
    return 10 * Math.log10(power((await c.startRendering()).getChannelData(0), 0.1, 0.5));
  };
  for (const v of [0.5, 0.7, 0.9]) {
    const bass = await top(await render('bass', 'double', { midi: 33, velocity: v, duration: 0.5 }));
    const rattle = await top(await render('percussion', 'acoustic', { kind: 'mid', midi: null, buzz: 55, velocity: v * v, duration: 0.3 }));
    rows.push({ voice: 'kit.mid', dial: `rattle under a bass at ${v}`, under: bass - rattle });
  }
  return rows;
};

export default async function drive(page) {
  const url = await page.evaluate(async () => {
    const html = await (await fetch('/')).text();
    const direct = html.match(/\/_astro\/engine-voices\.[A-Za-z0-9_-]+\.js/);
    if (direct) return direct[0];
    const js = await (await fetch(html.match(/\/_astro\/index\.astro[^"']+\.js/)[0])).text();
    return `/_astro/${js.match(/engine-voices\.[A-Za-z0-9_-]+\.js/)[0]}`;
  });
  const rows = await page.evaluate(([fn, u]) => new Function(`return (${fn})`)()(u), [PROBE.toString(), url]);
  const problems = [];
  for (const r of rows) {
    const name = `${r.voice} ${r.midi ?? r.dial ?? ''}`;
    if ('peak' in r && !(r.peak > 0.02 && r.peak < 0.26)) problems.push(`${name}: peak ${r.peak.toFixed(3)}`);
    if ('first' in r && r.first > 0.01) problems.push(`${name}: starts at ${r.first.toFixed(3)}`);
    if ('level' in r && (r.dial === 'buzz 0' ? r.level > 1e-4 : !(r.level > 0.001 && r.level < 0.1))) problems.push(`${name}: rattles at ${r.level.toFixed(4)}`);
    if ('under' in r && !(r.under >= 6)) problems.push(`${name}: only ${r.under.toFixed(1)} dB below it`);
    if ('cents' in r && Math.abs(r.cents) > 12) problems.push(`${name}: ${r.cents} cents off`);
    if ('moved' in r && !(r.moved > r.nothing + (r.dial === 'finger' ? 0.004 : 0.05))) problems.push(`${name}: the dial moved ${r.moved.toFixed(3)}, two plays alike differ by ${r.nothing.toFixed(3)}`);
  }
  if (problems.length) throw new Error(`band-instruments:\n  ${problems.join('\n  ')}\n${JSON.stringify(rows)}`);
  return rows;
}
