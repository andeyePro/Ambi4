/**
 * The phone's reserve changes no sound, in a real WebKit:
 *
 *   npm run build && .vibe/measure.sh local drive tests/ahead-null-drive.mjs
 *
 * Every voice plays the same six seeded notes twice. Once all are written into
 * an OfflineAudioContext that renders them in one go; once they are handed to
 * the reserve (src/scripts/ahead.js) as the engine hands them, a fifth of a
 * second ahead, while it works through them a chunk at a time and keeps its
 * worklet nodes from note to note. The chunks it queues for the speaker, end to
 * end, are taken from the other render: what is left is the difference.
 */
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const PROBE = async ([voicesUrl, aheadUrl]) => {
  const V = await import(voicesUrl);
  const exported = await import(aheadUrl);
  const openAhead = Object.values(exported).find((x) => typeof x === 'function');
  const SR = 48000;
  const COUNT = 6;
  const SECONDS = 6;
  const real = Math.random;
  const PREPARE = ['prepareModalNotes', 'prepareInstruments', 'preparePluckString', 'preparePulseOscillator'];
  const player = (ctx, out, { set, id, note }) => {
    let seed = 7;
    return (i) => {
      Math.random = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };
      try {
        V.VOICES[set][id].play(ctx, out, { when: 0.3 + i * 0.6, duration: 0.3, velocity: 0.5 + 0.08 * i, pan: 0.2, kind: null, ...note }, V.VOICES[set][id].defaults);
      } finally { Math.random = real; }
    };
  };
  const whole = async (job) => {
    const ctx = new OfflineAudioContext(2, SR * SECONDS, SR);
    await Promise.all(PREPARE.map((k) => V[k]?.(ctx)));
    const play = player(ctx, ctx.destination, job);
    for (let i = 0; i < COUNT; i += 1) play(i);
    const sound = await ctx.startRendering();
    return [sound.getChannelData(0), sound.getChannelData(1)];
  };
  const reserved = (job) => new Promise((resolve, reject) => {
    const got = [new Float32Array(SR * SECONDS + 8192), new Float32Array(SR * SECONDS + 8192)];
    let at = 0;
    class Speaker extends AudioContext {
      constructor() { super({ sampleRate: SR }); }
      createBufferSource() {
        const node = super.createBufferSource();
        const start = node.start;
        node.start = (when) => {
          if (at < SR * SECONDS) for (const c of [0, 1]) got[c].set(node.buffer.getChannelData(c), at);
          at += node.buffer.length;
          if (at >= SR * SECONDS) { ctx.close(); resolve(got); }
          start.call(node, when);
        };
        return node;
      }
    }
    let next = 0;
    let play = null;
    const ctx = openAhead(Speaker, {
      before() { while (next < COUNT && 0.3 + next * 0.6 < ctx.currentTime + 0.22) play(next++); },
      failed: () => reject(new Error('the reserve gave up')),
    });
    const mix = ctx.createGain();
    ctx.sink(mix);
    Promise.all(PREPARE.map((k) => V[k]?.(ctx))).then(() => { play = player(ctx, mix, job); return ctx.resume(); }).catch(reject);
  });
  const jobs = [];
  for (const [set, bank] of Object.entries(V.VOICES)) {
    for (const id of Object.keys(bank)) {
      for (const note of set === 'percussion' ? [{ kind: 'low' }, { kind: 'high' }] : [{ midi: set === 'bass' ? 40 : 60 }]) jobs.push({ set, id, note });
    }
  }
  const rows = [];
  const work = async () => {
    for (let job = jobs.shift(); job; job = jobs.shift()) {
      const name = `${job.set}.${job.id} ${job.note.kind || ''}`.trim();
      try {
        const [a, b] = [await whole(job), await reserved(job)];
        let off = 0; let all = 0;
        for (const c of [0, 1]) for (let i = 0; i < a[c].length; i += 1) { off += (a[c][i] - b[c][i]) ** 2; all += a[c][i] ** 2; }
        rows.push([name, off === 0 ? -999 : Math.round(10 * Math.log10(off / all)), Math.round(10 * Math.log10(all / SR / SECONDS / 2 + 1e-30))]);
      } catch (error) { rows.push([name, 999, String(error).slice(0, 120)]); }
    }
  };
  await Promise.all([work(), work(), work(), work()]);
  return rows;
};

export default async function drive(harness) {
  const { webkit } = await import(pathToFileURL(join(process.cwd(), 'node_modules', 'playwright', 'index.mjs')).href);
  const browser = await webkit.launch();
  try {
    const page = await browser.newPage();
    await page.goto(harness.url());
    const urls = await page.evaluate(async () => {
      const read = async (path) => (await fetch(path)).text();
      let text = await read('/');
      const found = {};
      for (const name of ['index\\.astro[^"\']*?', 'ambient-engine', 'engine-voices', 'ahead']) {
        const hit = new RegExp(`${name}\\.[A-Za-z0-9_-]+\\.js`).exec(text);
        if (!hit) throw new Error(`no ${name} chunk`);
        found[name] = `/_astro/${hit[0]}`;
        text += await read(found[name]);
      }
      return [found['engine-voices'], found.ahead].map((path) => location.origin + path);
    });
    const rows = await page.evaluate(([source, args]) => new Function(`return (${source})`)()(args), [PROBE.toString(), urls]);
    const worst = rows.filter((row) => row[1] > -999).sort((a, b) => b[1] - a[1]);
    return { ok: rows.length > 40 && rows.every((row) => row[1] <= -80), voices: rows.length, same: rows.length - worst.length, worst: worst.slice(0, 40).map((row) => row.join(' | ')) };
  } finally {
    await browser.close();
  }
}
