/**
 * The Double bass and the Acoustic kit, rendered by the
 * browser's own AudioWorklet:
 *
 *   npm run build && .vibe/measure.sh local drive tests/band-instruments-drive.mjs
 *
 * The node suites have no AudioWorklet and hear only the stand-ins. Here every
 * voice is rendered at soft and loud, low and high: it sounds from the worklet,
 * at its pitch, inside its track's ceiling, starts from silence, and each dial
 * moves it. The kits' Noise and Noise type are measured the same way: as
 * levels to an ear (K-weighted), as pitch left in the drum, and as brightness.
 *
 * Three faults the owner heard, each as a number:
 *   the click   a pluck's loudest 5 ms above 4 kHz as it starts, against the
 *               whole note: a plucked gut string has next to nothing there, and
 *               a level that opens too fast puts it there. Alone, and in a
 *               walking line cut off or crossfaded as the engine does it.
 *   the finger  the note with the finger less the same note without: where its
 *               energy sits, and how soon it is over.
 *   the snare   its loudest pitch, and how long its top rings.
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
  // Noise and Noise type. Eight hits of a drum, by one number each: how loud to
  // an ear, and how bright (the frequency its energy sits about).
  const sharp = (x, f, times = 2) => {
    let y = x;
    for (let k = 0; k < times; k++) {
      const w = (2 * Math.PI * f) / SR; const alpha = Math.sin(w) / (2 * [0.541, 1.307][k]); const c = Math.cos(w);
      const [b0, b1, a1, a2] = [(1 + c) / 2, -(1 + c), -2 * c, 1 - alpha].map((v) => v / (1 + alpha));
      const o = new Float64Array(y.length); let x1 = 0; let x2 = 0; let y1 = 0; let y2 = 0;
      for (let i = 0; i < y.length; i++) { const v = b0 * y[i] + b1 * x1 + b0 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = y[i]; y2 = y1; y1 = v; o[i] = v; }
      y = o;
    }
    return y;
  };
  const click = (x, top, when) => {
    let worst = 0;
    for (let t = when - 0.002; t < when + 0.035; t += 0.001) worst = Math.max(worst, power(top, t, t + 0.005) / 0.005);
    return 10 * Math.log10(worst / (power(x, when, when + 0.2) / 0.2 + 1e-20));
  };
  const plucks = [];
  for (const midi of [28, 33, 38, 43, 47]) {
    for (const velocity of [0.5, 0.7, 0.9]) { const x = await render('bass', 'double', { midi, velocity }); plucks.push(click(x, sharp(x, 4000), 0.1)); }
  }
  rows.push({ voice: 'bass.double', dial: 'click, one note', clicks: plucks });
  // Two bars of a walk: every other note cuts the last one off, the rest cross with it.
  {
    const ctx = new OfflineAudioContext(1, SR * 5, SR);
    await prepareModalNotes(ctx);
    let seed = 5;
    Math.random = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
    let last = null;
    const walk = [33, 37, 40, 42, 43, 42, 40, 37];
    walk.forEach((midi, i) => {
      const when = 0.1 + i * 0.55;
      if (last && i % 2) last.cancel(when, 0.5);
      last = VOICES.bass.double.play(ctx, ctx.destination, { when, midi, duration: i % 2 ? 0.55 : 0.8, velocity: 0.75, pan: 0, kind: null }, VOICES.bass.double.defaults);
    });
    const x = (await ctx.startRendering()).getChannelData(0); const top = sharp(x, 4000);
    rows.push({ voice: 'bass.double', dial: 'click, walking', clicks: walk.map((_, i) => click(x, top, 0.1 + i * 0.55)) });
  }
  for (const midi of [28, 38, 47]) {
    const touched = (finger) => { const p = JSON.parse(JSON.stringify(VOICES.bass.double.defaults)); p.pluck.finger = finger; return p; };
    const [off, on] = [await render('bass', 'double', { midi }, touched(0)), await render('bass', 'double', { midi }, touched(1))];
    const flesh = on.map((v, i) => v - off[i]);
    let slope = 0; for (let i = 1; i < flesh.length; i++) slope += (flesh[i] - flesh[i - 1]) ** 2;
    const all = power(flesh, 0, 1.6);
    let over = 0; let i = 0; for (; over < 0.9 * all; i++) over += flesh[i] ** 2;
    rows.push({ voice: 'bass.double', dial: `finger at ${midi}`, fleshHz: (Math.sqrt(slope / all) * SR) / (2 * Math.PI), fleshMs: (i / SR - 0.1) * 1000 });
  }
  // What a note asks the worklet for with Finger at 0: no noise at all.
  {
    const Node = AudioWorkletNode; const asked = [];
    globalThis.AudioWorkletNode = function Spy(c, n, o) { asked.push(o.processorOptions.noise); return new Node(c, n, o); };
    const p = JSON.parse(JSON.stringify(VOICES.bass.double.defaults)); p.pluck.finger = 0;
    try { await render('bass', 'double', { midi: 33 }, p); } finally { globalThis.AudioWorkletNode = Node; }
    rows.push({ voice: 'bass.double', dial: 'finger at 0', left: asked.length ? asked[0].filter((v, i) => i % 6 === 2 && v !== 0).length : null });
  }
  for (const velocity of [0.5, 0.8, 1]) {
    const x = await render('percussion', 'acoustic', { kind: 'mid', midi: null, velocity, duration: 0.2 }, kit({ vary: 0, buzz: 0 }));
    let hz = 0; let best = 0;
    for (let f = 100; f < 4000; f *= 2 ** (1 / 48)) { const a = at(x, f, 4800, 9600); if (a > best) { best = a; hz = f; } }
    const top = sharp(x, 2000);
    const from = power(top, 0.102, 0.112);
    let t = 0.112; while (t < 1.4 && power(top, t, t + 0.01) > from * 1e-4) t += 0.002;
    rows.push({ voice: 'kit.mid', dial: `snare at ${velocity}`, headHz: hz, topMs: (t - 0.1) * 1000 });
  }
  const drum = async (id, kind, source, worklet = true, velocity = 0.7) => {
    const ctx = new OfflineAudioContext(1, SR * 8, SR);
    if (worklet) await prepareModalNotes(ctx);
    let seed = 11;
    Math.random = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
    const p = JSON.parse(JSON.stringify(VOICES.percussion[id].defaults));
    Object.assign(p.source, source);
    if (p.strike) p.strike = { vary: 0, bury: 0, buzz: 0 };
    for (let i = 0; i < 8; i++) VOICES.percussion[id].play(ctx, ctx.destination, { when: i + 0.1, duration: 0.2, velocity, pan: 0, kind, midi: null }, p);
    return (await ctx.startRendering()).getChannelData(0);
  };
  const weigh = (x) => {
    let y = x;
    for (const [b0, b1, b2, a1, a2] of [[1.53512485958697, -2.69169618940638, 1.19839281085285, -1.69065929318241, 0.73248077421585], [1, -2, 1, -1.99004745483398, 0.99007225036621]]) {
      const o = new Float64Array(y.length); let x1 = 0; let x2 = 0; let y1 = 0; let y2 = 0;
      for (let i = 0; i < y.length; i++) { const v = b0 * y[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = y[i]; y2 = y1; y1 = v; o[i] = v; }
      y = o;
    }
    return 10 * Math.log10(y.reduce((m, v) => m + v * v, 0) / y.length + 1e-20);
  };
  const bright = (x) => { let d = 0; let e = 1e-20; for (let i = 1; i < x.length; i++) { d += (x[i] - x[i - 1]) ** 2; e += x[i] ** 2; } return (Math.sqrt(d / e) * SR) / (2 * Math.PI); };
  // A skin rings at one pitch for eight hits alike; noise never repeats. What two
  // hits have in common is the pitch left in the drum.
  const alike = (x) => {
    let ab = 0; let aa = 0; let bb = 0;
    for (let i = 0; i < 0.4 * SR; i++) { const a = x[Math.round(2.1 * SR) + i]; const b = x[Math.round(3.1 * SR) + i]; ab += a * b; aa += a * a; bb += b * b; }
    return Math.abs(ab) / Math.sqrt(aa * bb + 1e-30);
  };
  // Every kit, one beside another: as a peak, and eight hits to an ear.
  for (const id of Object.keys(VOICES.percussion)) {
    for (const velocity of [0.7, 1]) {
      const [peaks, loud] = [[], []];
      for (const kind of ['low', 'mid', 'high']) { const x = await drum(id, kind, {}, true, velocity); peaks.push(peakOf(x)); loud.push(weigh(x)); }
      rows.push({ voice: `kits.${id}`, dial: `at ${velocity}`, velocity, peaks, loud });
    }
  }
  for (const worklet of [true, false]) {
    for (const kind of ['low', 'mid', 'high']) {
      const levels = {}; const pitched = {};
      for (const noise of [0, 0.5, 1, 1.25, 1.5, 1.75, 2]) { const x = await drum('acoustic', kind, { noise }, worklet); levels[noise] = weigh(x); pitched[noise] = alike(x); }
      rows.push({ voice: `kit.${kind}`, dial: `noise${worklet ? '' : ', no worklet'}`, levels, pitched });
    }
  }
  for (const id of ['acoustic', 'soft', 'hand', 'tick', 'dust']) {
    for (const kind of ['low', 'mid', 'high']) {
      const noise = id === 'acoustic' ? 2 : 1;
      const [white, pink, brown] = [await drum(id, kind, { noise, noiseType: 'white' }), await drum(id, kind, { noise, noiseType: 'pink' }), await drum(id, kind, { noise, noiseType: 'brown' })];
      const plain = await drum(id, kind, { noise });
      rows.push({ voice: `${id}.${kind}`, dial: 'noise type', off: plain.reduce((m, v, i) => Math.max(m, Math.abs(v - white[i])), 0), moved: Math.min(...[[white, pink], [pink, brown]].map(([a, b]) => a.reduce((m, v, i) => Math.max(m, Math.abs(v - b[i])), 0))), types: [white, pink, brown].map(weigh), hz: [white, pink, brown].map(bright) });
    }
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
    // A struck drum is a spike: at the loudness of an oscillator kit it stands three
    // to ten times as high. So a drum is held to loudness below, and here only to
    // leave room under full scale with every other track at its own level.
    if ('peak' in r && !(r.peak > 0.02 && r.peak < (r.voice.startsWith('kit.') ? 0.75 : 0.26))) problems.push(`${name}: peak ${r.peak.toFixed(3)}`);
    if (r.clicks && !(Math.max(...r.clicks) < -50)) problems.push(`${name}: clicks, ${Math.max(...r.clicks).toFixed(1)} dB of the note above 4 kHz as it starts`);
    if ('fleshHz' in r && !(r.fleshHz < 1000 && r.fleshMs < 60)) problems.push(`${name}: the finger sits at ${Math.round(r.fleshHz)} Hz for ${Math.round(r.fleshMs)} ms`);
    if ('left' in r && r.left !== 0) problems.push(`${name}: ${r.left} bands of noise are left`);
    if ('headHz' in r && !(r.headHz > 160 && r.headHz < 235)) problems.push(`${name}: its loudest pitch is ${Math.round(r.headHz)} Hz`);
    if ('topMs' in r && !(r.topMs < 220)) problems.push(`${name}: its top rings ${Math.round(r.topMs)} ms`);
    if ('first' in r && r.first > 0.01) problems.push(`${name}: starts at ${r.first.toFixed(3)}`);
    if ('level' in r && (r.dial === 'buzz 0' ? r.level > 1e-4 : !(r.level > 0.001 && r.level < 0.1))) problems.push(`${name}: rattles at ${r.level.toFixed(4)}`);
    if ('under' in r && !(r.under >= 6)) problems.push(`${name}: only ${r.under.toFixed(1)} dB below it`);
    if ('cents' in r && Math.abs(r.cents) > 12) problems.push(`${name}: ${r.cents} cents off`);
    if ('nothing' in r && !(r.moved > r.nothing + (r.dial === 'finger' ? 0.004 : 0.05))) problems.push(`${name}: the dial moved ${r.moved.toFixed(3)}, two plays alike differ by ${r.nothing.toFixed(3)}`);
  }
  // Beside the loudest of the other kits' own, at the strength a groove plays at the
  // snare and hats are level with it. The kick is 12 dB over it, and the hats 13 at full
  // strength, where they are brighter too. Both are as they were made: held there.
  for (const velocity of [0.7, 1]) {
    const kits = rows.filter((r) => r.loud && r.velocity === velocity);
    const ours = kits.find((r) => r.voice === 'kits.acoustic').loud;
    ours.forEach((loud, i) => {
      const over = loud - Math.max(...kits.filter((r) => r.voice !== 'kits.acoustic').map((r) => r.loud[i]));
      console.log(`over the loudest other kit at ${velocity}, ${['kick', 'snare', 'hats'][i]}: ${over.toFixed(1)} dB`);
      if (!(over < (velocity === 1 ? [9, 5, 15] : [14, 4, 4])[i])) problems.push(`kits.acoustic at ${velocity} ${['kick', 'snare', 'hats'][i]}: ${over.toFixed(1)} dB over the loudest other kit`);
    });
  }
  for (const { voice, dial, levels, pitched, off, moved, types, hz } of rows) {
    if (levels) {
      // From the drum as made (stored 1, the dial's middle) up to noise alone:
      // no louder or quieter than a couple of dB, and in no sudden step.
      for (const at of [1.25, 1.5, 1.75, 2]) if (Math.abs(levels[at] - levels[1]) > 2.5) problems.push(`${voice} ${dial}: ${at} is ${(levels[at] - levels[1]).toFixed(1)} dB from the middle`);
      if (!voice.endsWith('high')) {
        if (!(pitched[1] > 0.5 || dial !== 'noise')) problems.push(`${voice} ${dial}: the middle has no pitch (${pitched[1].toFixed(2)})`);
        if (!(pitched[2] < 0.2)) problems.push(`${voice} ${dial}: noise alone still has a pitch (${pitched[2].toFixed(2)})`);
      }
    }
    if (types) {
      // A filter rings on for up to 3 ms after its source ends, until the note is
      // taken down, which two plays do not do on the same block: 4e-5 at most, -87 dB.
      if (off > 1e-4) problems.push(`${voice}: White is ${off} from the drum as made`);
      if (!(moved > 1e-3)) problems.push(`${voice}: a type moves the sound by only ${moved}`);
      if (Math.max(...types) - Math.min(...types) > 3) problems.push(`${voice}: the noise types are ${types.map((v) => v.toFixed(1)).join(' / ')} dB`);
      // Two kicks' noise is a thud under their own skin, all below 200 Hz: too low
      // for the balance of the whole drum to show its colour.
      if (!/^(soft|dust)\.low/.test(voice) && !(hz[1] < hz[0] && hz[2] < hz[1])) problems.push(`${voice}: not darker by type: ${hz.map(Math.round).join(' / ')} Hz`);
    }
  }
  if (problems.length) throw new Error(`band-instruments:\n  ${problems.join('\n  ')}\n${JSON.stringify(rows)}`);
  return rows;
}
