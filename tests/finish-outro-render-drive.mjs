/**
 * The Finish outro and the Stop fade, measured note by note in a real render.
 *
 *   npm run build && .vibe/measure.sh local drive tests/finish-outro-render-drive.mjs
 *
 * The owner, v0.0.314, Far Rain at its defaults, by ear: "early in the fade
 * one chord cuts out abruptly while the rest keeps fading". Nobody in the
 * container can hear that, but a chord that stops is a level that falls, and a
 * fall has a speed. This puts a meter on EVERY NOTE the engine plays — each
 * voice's play() is wrapped so the note renders into its own gain node, which
 * feeds an AudioWorklet that reports the note's RMS per 128-frame block — and
 * on the output, then presses Finish (and, separately, Stop) on the real page
 * while a piece plays.
 *
 * The law it holds: nothing that is sounding stops faster than a release.
 * For every note sounding at or after the press, the level may not fall more
 * than MAX_DROP_DB within any 100 ms while the note is within FLOOR_DB (24 dB) of its
 * own peak, until the piece has ended (state finished/stopped). A voice's own
 * release falls at under 10 dB per 100 ms; the engine's 50 ms cancel fade
 * falls 80 dB in 50 ms. The 2026-12-15 fault was the second: the closing bar
 * released the chord the pad was holding through that cancel, while the
 * closing triad was still in its attack (Far Rain's pad: 5 s), so the chord
 * vanished at the barline.
 *
 * The outro's length is held too: the closing bar starts within one bar (plus
 * the lookahead) of the press, and the piece reports finished FINISH_FADE +
 * FINISH_TAIL (8.6 s) after the closing bar, by which time the output is at
 * least 50 dB below where it was when the closing bar began.
 *
 * Stop is held the same way over its own fade (0.5 s, plus the 0.2 s before
 * the context suspends): it used to cancel every note in 50 ms under that
 * half-second master fade.
 *
 * Each Finish is pressed MID-CHORD — in a bar whose pad chord was struck to
 * run longer than the bar — because that is when the closing bar has a
 * sounding chord to end; a press in a chord's last bar passes on any code.
 *
 * Configs: the Far Rain factory preset (the report), the Ambient genre and
 * Lofi Beats (bass, percussion and texture as well), each at its own
 * settings; Stop on Far Rain.
 */

const MAX_DROP_DB = 30; // per 100 ms; a release is < 10, the cancel fade is 80 in 50 ms
// Only a fall that starts within this many dB of the note's own peak counts:
// a voice's sources stop once its release is ~40 dB down, which is a voice's
// tail ending, not the music being cut.
const FLOOR_DB = 24;
const WINDOW_BLOCKS = 10; // RMS window, 10 × 128 frames ≈ 27 ms (a 73 Hz period is 14 ms)

const INSTALL = async (moduleUrl) => {
  if (window.__noteMeter) return { ok: true, reused: true };
  const mod = await import(moduleUrl);
  const meter = { on: false, notes: [], ctx: null, sink: null, ready: null, taps: {} };
  window.__noteMeter = meter;
  const code = `
    class NoteMeter extends AudioWorkletProcessor {
      constructor() { super(); this.prev = 0; this.rms = []; this.from = -1; this.seen = false; this.quiet = 0; this.done = false;
        this.port.onmessage = (e) => { if (e.data === 'stop') this.done = true; }; }
      flush() { if (this.rms.length) { this.port.postMessage({ from: this.from, rms: this.rms }); this.rms = []; this.from = -1; } }
      process(inputs) {
        if (this.done) { this.flush(); return false; }
        const ch = inputs[0];
        const n = 128;
        let ss = 0;
        if (ch && ch.length) {
          for (let i = 0; i < n; i++) { let v = 0; for (const c of ch) v += c[i]; v /= ch.length; ss += v * v; }
        }
        const r = Math.sqrt(ss / n);
        if (this.from < 0) this.from = currentFrame;
        this.rms.push(r);
        if (r > 1e-7) { this.seen = true; this.quiet = 0; } else if (this.seen) this.quiet += 1;
        if (this.rms.length >= 64) this.flush();
        // A note that has sounded and then been silent for ~1.5 s is over.
        if (this.seen && this.quiet > 560) { this.flush(); this.port.postMessage({ end: true }); return false; }
        return true;
      }
    }
    registerProcessor('ambi4-note-meter', NoteMeter);`;
  meter.code = code;
  const ensure = async (ctx) => {
    if (meter.ctx === ctx) return meter.ready;
    meter.ctx = ctx;
    const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
    meter.ready = ctx.audioWorklet.addModule(url).then(() => {
      meter.sink = ctx.createGain();
      meter.sink.gain.value = 0;
      meter.sink.connect(ctx.destination);
      meter.loaded = true;
    });
    return meter.ready;
  };
  meter.ensure = ensure;
  const attach = (ctx, node, record) => {
    const m = new AudioWorkletNode(ctx, 'ambi4-note-meter', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
    node.connect(m);
    m.connect(meter.sink);
    record.blocks = [];
    m.port.onmessage = (e) => { if (e.data.rms) record.blocks.push(e.data); };
    record.node = m;
    return m;
  };
  meter.attach = attach;
  for (const [track, bank] of Object.entries(mod.VOICES || {})) {
    for (const [id, voice] of Object.entries(bank || {})) {
      if (!voice || typeof voice.play !== 'function' || voice.__metered) continue;
      const original = voice.play;
      const wrapped = function play(ctx, destination, note, patch) {
        if (!meter.on || !meter.loaded || meter.ctx !== ctx) return original.call(this, ctx, destination, note, patch);
        const g = ctx.createGain();
        g.connect(destination);
        const record = { track, id, midi: note && note.midi, when: note && note.when, duration: note && note.duration, source: note && note.source, cancels: [] };
        meter.notes.push(record);
        attach(ctx, g, record);
        const handle = original.call(this, ctx, g, note, patch);
        if (handle && typeof handle.cancel === 'function') {
          const cancel = handle.cancel;
          handle.cancel = (...args) => { record.cancels.push({ at: args[0] ?? ctx.currentTime, fade: args[1] ?? null, now: ctx.currentTime }); return cancel.apply(handle, args); };
        }
        if (handle && handle.legato) record.legato = true;
        return handle;
      };
      bank[id] = { ...voice, play: wrapped, __metered: true };
    }
  }
  return { ok: true };
};

const ARM = async () => {
  const meter = window.__noteMeter;
  const engine = window.__ambi4Engine;
  const out = engine.getOutputAnalyser();
  if (!out) return { error: 'no output analyser' };
  await meter.ensure(out.context);
  meter.notes = [];
  meter.taps = {};
  meter.log = [];
  meter.taps.output = {};
  meter.attach(out.context, out, meter.taps.output);
  if (!meter.wired) {
    meter.wired = true;
    engine.on('bar', (e) => meter.log && meter.log.push({ kind: 'bar', time: e.time, bar: e.bar }));
    engine.on('state', (e) => meter.log && meter.log.push({ kind: 'state', ctxTime: out.context.currentTime, ...e }));
    engine.on('note', (e) => meter.log && e.track === 'pad' && meter.log.push({ kind: 'pad', time: e.time, duration: e.duration }));
  }
  meter.on = true;
  return { ok: true, sr: out.context.sampleRate };
};

const NOW = () => {
  const ctx = window.__noteMeter.ctx;
  return ctx ? ctx.currentTime : null;
};

const ANALYSE = ([pressAt, kind, maxDrop, windowBlocks, FLOOR_DB]) => {
  const meter = window.__noteMeter;
  meter.on = false;
  const sr = meter.ctx.sampleRate;
  const blockSec = 128 / sr;
  const env = (record) => {
    // Contiguous per-block RMS, keyed by ctx time.
    const blocks = record.blocks || [];
    if (!blocks.length) return null;
    const t0 = blocks[0].from / sr;
    const flat = [];
    for (const b of blocks) {
      const at = Math.round((b.from / sr - t0) / blockSec);
      for (let i = 0; i < b.rms.length; i++) flat[at + i] = b.rms[i];
    }
    for (let i = 0; i < flat.length; i++) if (flat[i] === undefined) flat[i] = 0;
    // Sliding RMS over windowBlocks blocks.
    const level = [];
    let acc = 0;
    for (let i = 0; i < flat.length; i++) {
      acc += flat[i] * flat[i];
      if (i >= windowBlocks) acc -= flat[i - windowBlocks] * flat[i - windowBlocks];
      level.push(Math.sqrt(Math.max(acc, 0) / Math.min(i + 1, windowBlocks)));
    }
    return { t0, level };
  };
  const db = (v) => 20 * Math.log10(Math.max(v, 1e-9));
  const log = meter.log || [];
  const endState = log.find((e) => e.kind === 'state' && e.running === false);
  // A Stop's own state event comes at the press; what matters is the fade
  // after it, up to the suspend (FADE_OUT + 0.2 s).
  const endAt = kind === 'stop' ? pressAt + 0.7 : endState ? endState.ctxTime : Infinity;
  const closing = log.filter((e) => e.kind === 'bar' && e.time >= pressAt - 1e-6);
  const closingAt = kind === 'finish' && closing.length ? closing[0].time : null;
  const lag = Math.round(0.1 / blockSec);
  const fastest = (e, from, to, floorRel = 40) => {
    // Largest fall over 100 ms, starting from a level within floorRel dB of
    // the record's own peak, with the start in [from, to).
    let peak = 0;
    for (const v of e.level) peak = Math.max(peak, v);
    if (!(peak > 0)) return { drop: 0, peak: 0 };
    const floor = peak * Math.pow(10, -floorRel / 20);
    let worst = 0, at = null, fromDb = null;
    for (let i = 0; i + lag < e.level.length; i++) {
      const t = e.t0 + i * blockSec;
      if (t < from || t >= to) continue;
      const a = e.level[i];
      if (a < floor) continue;
      const d = db(a) - db(e.level[i + lag]);
      if (d > worst) { worst = d; at = t; fromDb = db(a) - db(peak); }
    }
    return { drop: +worst.toFixed(1), at: at === null ? null : +at.toFixed(3), fromDbRelPeak: fromDb === null ? null : +fromDb.toFixed(1), peakDb: +db(peak).toFixed(1) };
  };
  const notes = [];
  for (const r of meter.notes) {
    const e = env(r);
    if (!e) continue;
    const end = e.t0 + e.level.length * blockSec;
    if (end < pressAt) continue; // over before the press
    const f = fastest(e, pressAt, endAt, FLOOR_DB);
    // Where the note is at the end of the window, against its own peak: a
    // Stop must have taken every note to silence before the context suspends.
    let peak = 0;
    for (const v of e.level) peak = Math.max(peak, v);
    const k = Math.floor((endAt - e.t0) / blockSec);
    const tailDb = Number.isFinite(endAt) && peak > 0 ? +(db(k >= 0 && k < e.level.length ? e.level[k] : 0) - db(peak)).toFixed(1) : null;
    notes.push({ tailDb, track: r.track, id: r.id, midi: r.midi, when: r.when === undefined ? null : +(+r.when).toFixed(3), dur: r.duration === undefined ? null : +(+r.duration).toFixed(2), source: r.source ?? null, legato: !!r.legato, cancels: r.cancels.map((c) => ({ at: +(+c.at).toFixed(3), fade: c.fade, now: +c.now.toFixed(3) })), ...f });
  }
  // The output: how fast it ever fell, and its level through the ending.
  const o = env(meter.taps.output);
  const outFast = o ? fastest(o, pressAt, endAt, 50) : null;
  const levelAt = (t, span = 0.25) => {
    if (!o) return null;
    const a = Math.max(0, Math.floor((t - o.t0) / blockSec));
    const b = Math.min(o.level.length, Math.floor((t + span - o.t0) / blockSec));
    let ss = 0, n = 0;
    for (let i = a; i < b; i++) { ss += o.level[i] * o.level[i]; n += 1; }
    return n ? +db(Math.sqrt(ss / n)).toFixed(1) : null;
  };
  const curve = [];
  if (o) for (let t = pressAt - 0.5; t < Math.min(endAt + 1, o.t0 + o.level.length * blockSec); t += 0.5) curve.push([+(t - pressAt).toFixed(1), levelAt(t)]);
  for (const r of [...meter.notes, meter.taps.output]) { try { r.node && r.node.port.postMessage('stop'); } catch {} }
  return {
    pressAt: +pressAt.toFixed(3), closingAt: closingAt === null ? null : +closingAt.toFixed(3), endAt: Number.isFinite(endAt) ? +endAt.toFixed(3) : null,
    barSeconds: closing.length > 1 ? null : null,
    bars: log.filter((e) => e.kind === 'bar').slice(-4).map((e) => +e.time.toFixed(3)),
    outputFastest: outFast, levelAtClosing: closingAt === null ? null : levelAt(closingAt - 0.25), levelAtPress: levelAt(pressAt - 0.25),
    levelAtFadeEnd: closingAt === null ? null : levelAt(closingAt + 8 - 0.25),
    curve, notes,
  };
};

const CONFIGS = [
  { name: 'Far Rain (factory preset)', preset: 'far-rain', kind: 'finish', play: 13000 },
  { name: 'Ambient (genre)', genre: 'g:ambient', kind: 'finish', play: 13000 },
  { name: 'Lofi Beats (genre)', genre: 'g:lofi-beats', kind: 'finish', play: 13000 },
  { name: 'Far Rain, Stop', preset: 'far-rain', kind: 'stop', play: 11000 },
  // Stop pressed while the closing bar is still releasing the old chord: the
  // release must give way to Stop's own fade, not run on past the suspend.
  { name: 'Far Rain, Finish then Stop in the release', preset: 'far-rain', kind: 'finish-stop', play: 11000 },
  // 2026-12-18: Play pressed during the ending (the lock screen's play, or the
  // engine's start()) begins the piece again from the top. The outro's notes
  // still sounding used to go in the voices' 50 ms cancel; they now leave
  // over Stop's own fade, so the same law holds for every note struck before
  // the press, and each is silent 0.7 s after it.
  { name: 'Far Rain, Finish then Play in the release', preset: 'far-rain', kind: 'finish-play', play: 11000 },
];

export default async function drive(page) {
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + (e && e.message ? e.message : String(e))));

  const moduleUrl = await page.evaluate(async () => {
    const html = await (await fetch('/')).text();
    const direct = html.match(/\/_astro\/engine-voices\.[A-Za-z0-9_-]+\.js/);
    if (direct) return direct[0];
    const entry = html.match(/\/_astro\/index\.astro[^"']+\.js/);
    if (!entry) return null;
    const js = await (await fetch(entry[0])).text();
    const inner = js.match(/engine-voices\.[A-Za-z0-9_-]+\.js/);
    return inner ? '/_astro/' + inner[0] : null;
  });
  if (!moduleUrl) throw new Error('finish-outro-render: no engine-voices module URL');

  const results = [];
  const runs = [];
  const check = (name, ok, got) => results.push({ name, ok: !!ok, got });

  for (const config of CONFIGS) {
    // A fresh boot each time: about:blank first, or a same-document navigation re-boots nothing.
    const url = page.url().startsWith('about:') ? runs.url : page.url();
    runs.url = url;
    await page.goto('about:blank');
    await page.goto(url, { waitUntil: 'networkidle' });
    await page.waitForSelector('#generator-app[data-parts="ready"]', { timeout: 20000 });
    await page.click('#consent-slot button:has-text("Save on this device")').catch(() => {});
    await page.waitForTimeout(300);
    const installed = await page.evaluate(([fn, u]) => new Function(`return (${fn})`)()(u), [INSTALL.toString(), moduleUrl]);
    if (!installed.ok) throw new Error('install failed');
    const picked = await page.evaluate(({ preset, genre }) => {
      if (preset) {
        const card = document.querySelector(`#factory-preset-row .factory-preset[data-preset="${preset}"]`);
        if (!card) return null;
        card.click();
        return preset;
      }
      // The picker lists the favourites only; the rest are still genres.
      const sel = document.getElementById('genre-select');
      let opt = [...sel.options].find((o) => o.value === genre);
      if (!opt) { opt = document.createElement('option'); opt.value = genre; opt.textContent = genre; sel.append(opt); }
      sel.value = opt.value;
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      return opt.value;
    }, { preset: config.preset, genre: config.genre || null });
    check(`${config.name}: loaded`, picked, picked);
    if (!picked) continue;
    await page.waitForTimeout(500);
    const pinned = await page.evaluate(() => { const p = window.__ambi4Engine.getParams(); return { bpm: p.bpm, root: p.root, mode: p.mode, ts: p.timeSignature, tracks: Object.fromEntries(Object.entries(p.tracks).map(([k, v]) => [k, v.state + '/' + v.voice])), mono: Object.fromEntries(Object.entries(p.tracks).map(([k, v]) => [k, v.mono === true])) }; });

    // Arm the meters on the context the engine will play into: Play first
    // makes the context, the meters must be in place before its first note.
    await page.evaluate(() => window.__ambi4Engine.arm && window.__ambi4Engine.arm());
    await page.waitForTimeout(200);
    const armed = await page.evaluate(ARM);
    if (armed.error) { check(`${config.name}: armed`, false, armed); continue; }
    await page.click('#toggle-play');
    await page.waitForTimeout(config.play);
    // The case the owner heard: Finish pressed while the pad holds a chord
    // that still has bars to run, so the closing bar lands MID-CHORD. Wait
    // (up to 30 s) for a bar whose pad chord outlasts it, and press inside it.
    const midChord = await page.waitForFunction(() => {
      const m = window.__noteMeter;
      const now = m.ctx.currentTime;
      const bars = m.log.filter((e) => e.kind === 'bar');
      if (bars.length < 2) return false;
      const b = bars[bars.length - 1];
      const len = b.time - bars[bars.length - 2].time;
      if (!(now > b.time + 0.1 && now < b.time + len - 0.6)) return false;
      return m.log.some((e) => e.kind === 'pad' && Math.abs(e.time - b.time) < 0.25 && e.duration > len * 1.5);
    }, null, { timeout: 30000, polling: 50 }).then(() => true).catch(() => false);
    const pressAt = await page.evaluate(NOW);
    await page.click('#toggle-play'); // Finish
    if (config.kind === 'stop') {
      await page.waitForTimeout(150);
      await page.click('#toggle-play'); // Stop (the key reads Stop during an ending)
    } else if (config.kind === 'finish-stop' || config.kind === 'finish-play') {
      // 0.8 s into the closing bar: the old chord is mid-release.
      await page.waitForFunction((t0) => {
        const m = window.__noteMeter;
        const closing = m.log.find((e) => e.kind === 'bar' && e.time >= t0);
        return closing && m.ctx.currentTime >= closing.time + 0.8;
      }, pressAt, { timeout: 15000, polling: 20 }).catch(() => {});
      if (config.kind === 'finish-play') {
        // Play during the ending: the toggle reads Stop here, so through the
        // engine itself, as the lock screen's play does.
        await page.evaluate(() => { window.__ambi4Engine.start(); });
      } else {
        await page.click('#toggle-play'); // Stop
      }
    }
    const stops = config.kind !== 'finish';
    const stopAt = stops ? await page.evaluate(NOW) : null;
    // Wait for the ending, then a margin. A Play in the ending has no ending
    // to wait for: the piece is playing again.
    if (config.kind !== 'finish-play') {
      await page.waitForFunction(() => (window.__noteMeter.log || []).some((e) => e.kind === 'state' && e.running === false), null, { timeout: 30000 }).catch(() => {});
    }
    await page.waitForTimeout(1500);
    const m = await page.evaluate(ANALYSE, [stops ? stopAt : pressAt, stops ? 'stop' : 'finish', MAX_DROP_DB, WINDOW_BLOCKS, FLOOR_DB]);
    // A MONO track's hand-over (the note in progress released at the next
    // note's onset, 50 ms) is the mono law, a line moving on, not the music
    // stopping: it is reported in worstNotes but not held here.
    // Told by timing, not by the recorded cancel: a slurred note's handle is
    // the rig's own, which the meter does not wrap.
    const handover = (n) => pinned.mono[n.track] && n.at !== null && m.notes.some((o) => o !== n && o.track === n.track && o.when !== null && o.when > n.when && o.when >= n.at - 0.03 && o.when <= n.at + 0.1);
    // After a Play in the ending the law is on the OUTRO's notes, the ones
    // struck before the press; the new piece's are a new performance.
    const judged = config.kind === 'finish-play'
      ? m.notes.filter((n) => n.when !== null && n.when < stopAt) : m.notes;
    // A drum hit is over in milliseconds by itself (the worn kit's tick in 22):
    // it counts only once something has cancelled it. Lofi's kit comes in from
    // the second bar since 27.0 beta 4, so its hits are metered here now.
    const ownEnd = (n) => n.track === 'percussion' && n.at !== null && !(n.cancels || []).some((c) => c.at <= n.at);
    const offenders = judged.filter((n) => n.drop > MAX_DROP_DB && !handover(n) && !ownEnd(n));
    runs.push({ config: config.name, pinned, midChord, ...m, notes: undefined, noteCount: m.notes.length, offenders, worstNotes: [...m.notes].sort((a, b) => b.drop - a.drop).slice(0, 6) });
    check(`${config.name}: notes were metered`, m.notes.length > 0, m.notes.length);
    check(`${config.name}: no sounding note falls more than ${MAX_DROP_DB} dB in 100 ms before the piece has ended`, offenders.length === 0,
      offenders.map((n) => `${n.track}/${n.id} midi ${n.midi} (${n.source}) struck ${n.when}: −${n.drop} dB at ${n.at} (from ${n.fromDbRelPeak} dB rel. peak) cancels ${JSON.stringify(n.cancels)}`));
    check(`${config.name}: pressed while a pad chord had bars still to run`, midChord, midChord);
    if (config.kind === 'finish') {
      const bar = 60 / pinned.bpm * 4 * 1.6; // generous: one bar of any metre up to 6/4, plus lookahead
      check(`${config.name}: the closing bar starts within a bar of the press`, m.closingAt !== null && m.closingAt - m.pressAt <= bar, m.closingAt === null ? null : +(m.closingAt - m.pressAt).toFixed(2));
      const length = m.closingAt !== null && m.endAt !== null ? m.endAt - m.closingAt : null;
      check(`${config.name}: finished 8.6 s (fade 8 s + 0.6 s tail) after the closing bar`, length !== null && Math.abs(length - 8.6) < 0.3, length === null ? null : +length.toFixed(2));
      check(`${config.name}: the output is ≥ 50 dB down by the end of the fade`, m.levelAtClosing !== null && m.levelAtFadeEnd !== null && m.levelAtClosing - m.levelAtFadeEnd >= 50, [m.levelAtClosing, m.levelAtFadeEnd]);
    } else {
      check(`${config.name}: stopped`, m.endAt !== null, m.endAt);
      // Silent before the suspend (FADE_OUT + 0.2 s), or the suspend freezes
      // the note mid-fade and the next Play resumes it.
      const loud = judged.filter((n) => n.tailDb !== null && n.tailDb > -60);
      check(`${config.name}: every note is ≥ 60 dB below its peak 0.7 s after Stop`, loud.length === 0,
        loud.map((n) => `${n.track}/${n.id} midi ${n.midi} struck ${n.when}: ${n.tailDb} dB, cancels ${JSON.stringify(n.cancels)}`));
    }
  }
  const failed = results.filter((r) => !r.ok);
  if (errors.length) failed.push({ name: 'page errors', got: errors });
  if (failed.length) {
    // Thrown, so measure.sh (and tests/sweep-drives.sh) exits non-zero.
    throw new Error('finish-outro-render-drive: ' + failed.length + ' failed\n'
      + failed.map((r) => `  ✗ ${r.name}\n      got ${JSON.stringify(r.got)}`).join('\n')
      + '\n\nRUNS ' + JSON.stringify(runs));
  }
  return { passed: results.length, results, runs };
}
