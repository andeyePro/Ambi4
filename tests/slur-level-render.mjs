/**
 * What a slur does to the loudness of BOTH its notes, from a real render.
 *
 *   npm run build && .vibe/measure.sh local drive tests/slur-level-render.mjs
 *
 * A mono line's sustaining voices take the sounding note over (glide() in
 * engine-voices.js): the pitch slides and the level moves to the new note's
 * own. Until 27.0 beta 4 that move was a linear ramp, and Web Audio measures a
 * ramp from the PREVIOUS scheduled event: with the first note simply holding,
 * that was the end of its own decay. So the first note crept towards the second
 * one's level for its whole length, and a slur booked while the first note was
 * already sounding (the engine books about a beat ahead) stepped it on the
 * spot. A mock context cannot show either; this renders them.
 *
 * For every voice that slurs, quiet into loud and loud into quiet, booked
 * before the notes and again 0.12 s before the join:
 *  1. up to the join the first note is sample for sample the note it is on its
 *     own — nothing about the next note may be heard before it;
 *  2. after the join the level is that of a slur between two notes of the
 *     second note's velocity, within 1 dB;
 *  3. the new level is reached between 5 and 60 ms after the join: neither a
 *     step nor a crawl.
 */

const PROBE = async (moduleUrl) => {
  const { VOICES } = await import(moduleUrl);
  const SR = 48000;
  const JOIN = 1.0;
  const realRandom = Math.random;
  const render = async (voice, v1, v2, booked) => {
    let s = 7;
    Math.random = () => ((s = (s * 48271) % 2147483647) / 2147483647);
    try {
      const ctx = new OfflineAudioContext(1, SR * 2, SR);
      // The pulse and string voices are worklets; without the module they fall
      // back exactly as the app does before it has loaded.
      const h1 = voice.play(ctx, ctx.destination, { when: 0.2, freq: 110, midi: 45, velocity: v1, duration: 0.82 }, null);
      let took = null;
      const second = () => {
        const h2 = voice.play(ctx, ctx.destination, { when: JOIN, freq: 110, midi: 45, velocity: v2, duration: 0.6,
          legatoFrom: { freq: 110, handle: h1, glide: 0.05 } }, null);
        took = !!(h2 && h2.legato === true);
      };
      if (v2 !== null) {
        if (booked === 'ahead') second();
        else ctx.suspend(JOIN - 0.12).then(() => { second(); ctx.resume(); });
      }
      const data = (await ctx.startRendering()).getChannelData(0);
      return { took, data };
    } finally { Math.random = realRandom; }
  };
  const rms = (d, a, b) => {
    let sum = 0; const i0 = Math.round(a * SR); const i1 = Math.round(b * SR);
    for (let i = i0; i < i1; i++) sum += d[i] * d[i];
    return Math.sqrt(sum / (i1 - i0));
  };
  const dB = (x) => 20 * Math.log10(Math.max(x, 1e-9));
  const rows = [];
  for (const [track, family] of Object.entries(VOICES)) for (const [id, voice] of Object.entries(family)) {
    try {
      if (!(await render(voice, 0.5, 0.5, 'ahead')).took) continue;
    } catch { continue; } // a kit sound, or a voice that needs more than a note
    for (const booked of ['ahead', 'while sounding']) for (const [v1, v2] of [[0.4, 0.9], [0.9, 0.4]]) {
      const slur = (await render(voice, v1, v2, booked)).data;
      const alone = (await render(voice, v1, null, booked)).data;
      const level = (await render(voice, v2, v2, booked)).data;
      let worst = 0;
      const diff = new Float32Array(slur.length);
      for (let i = 0; i < slur.length; i++) diff[i] = slur[i] - alone[i];
      for (let t = 0.3; t < JOIN - 0.021; t += 0.02) worst = Math.max(worst, rms(diff, t, t + 0.02) / Math.max(rms(alone, t, t + 0.02), 1e-6));
      // The ratio to the same-velocity slur, 5 ms at a time, both carrying the
      // same waveform: 1 is there. How long until it stays within 1 dB?
      let settled = 0;
      for (let t = 0; t < 0.4; t += 0.005) {
        const off = Math.abs(dB(rms(slur, JOIN + t, JOIN + t + 0.01)) - dB(rms(level, JOIN + t, JOIN + t + 0.01)));
        if (off > 1) settled = t + 0.005;
      }
      rows.push({ voice: `${track}/${id}`, booked, v1, v2,
        earlyDb: +dB(1 + worst).toFixed(2),
        beforeDb: +(dB(rms(slur, 0.9, 0.99)) - dB(rms(alone, 0.9, 0.99))).toFixed(2),
        afterDb: +(dB(rms(slur, JOIN + 0.1, JOIN + 0.5)) - dB(rms(level, JOIN + 0.1, JOIN + 0.5))).toFixed(2),
        settledMs: Math.round(settled * 1000) });
    }
  }
  return rows;
};

export default async function drive(page) {
  const moduleUrl = await page.evaluate(async () => {
    const html = await (await fetch('/')).text();
    const direct = html.match(/\/_astro\/engine-voices\.[A-Za-z0-9_-]+\.js/);
    if (direct) return direct[0];
    const entry = html.match(/\/_astro\/index\.astro[^"']+\.js/);
    if (!entry) return null;
    const nested = (await (await fetch(entry[0])).text()).match(/engine-voices\.[A-Za-z0-9_-]+\.js/);
    return nested ? `/_astro/${nested[0]}` : null;
  });
  if (!moduleUrl) throw new Error('slur-level-render: could not find the engine-voices module URL');
  const rows = await page.evaluate(([fn, url]) => new Function(`return (${fn})`)()(url), [PROBE.toString(), moduleUrl]);
  const voices = new Set(rows.map((r) => r.voice));
  const faults = [];
  if (voices.size < 8) faults.push(`only ${voices.size} voices slurred`);
  for (const r of rows) {
    const label = `${r.voice} ${r.v1} into ${r.v2}, booked ${r.booked}`;
    if (r.earlyDb > 0.1) faults.push(`${label}: the first note is ${r.earlyDb} dB off itself before the join (${r.beforeDb} dB in its last 100 ms)`);
    if (Math.abs(r.afterDb) > 1) faults.push(`${label}: the second note is ${r.afterDb} dB from its own level`);
    if (r.settledMs < 5 || r.settledMs > 60) faults.push(`${label}: the level arrives after ${r.settledMs} ms`);
  }
  if (faults.length) throw new Error(`slur-level-render: ${faults.length} fault(s) of ${rows.length} slurs\n  ${faults.slice(0, 24).join('\n  ')}`);
  return { voices: [...voices], rows: rows.length, example: rows.filter((r) => /sawbass|acid/.test(r.voice)) };
}
