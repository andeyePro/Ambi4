/**
 * Jam in a real browser, through a real (faked) Web MIDI path.
 *
 *   npm run build && .vibe/measure.sh local drive tests/jam-drive.mjs
 *
 * Jam (Create -> Musical typing -> Jam): the band plays the chord the player
 * plays, in the key or not, from the next beat, says so on the status line, and
 * goes back to its own chords after two quiet bars.
 *
 * A fake navigator.requestMIDIAccess is installed BEFORE Keys is pressed
 * (Keys is what calls attachMidi), exposing one input, "Virtual wind", whose
 * onmidimessage the test calls with raw bytes. So the bytes travel the page's
 * own onMidiMessage -> engine.noteOn path, exactly as a real instrument's do.
 *
 * Waits are on the ENGINE's clock: its 'bar' and 'jam' events, never a fixed
 * sleep standing in for "a bar has passed". Assertions read the engine
 * (getJam, the 'chord' and 'note' events it emits) AND the status line, so a
 * readout drawing a chord the engine never chose fails, and so does the
 * reverse.
 *
 * Step 4 (a monophonic line with CC2 breath) records what the engine did and
 * asserts wind-mode behaviour only where the engine has it
 * (engine.setJamListen / engine.jamBreath); on a base without it, it says so.
 */

export default async function drive(page) {
  const results = [];
  const notes = [];
  const check = (name, got, want) => {
    const ok = typeof want === 'function' ? want(got) : JSON.stringify(got) === JSON.stringify(want);
    results.push({ name, ok, got, want: typeof want === 'function' ? '(predicate)' : want });
  };
  const note = (name, got) => notes.push(`${name}: ${JSON.stringify(got)}`);

  await page.click('#consent-slot button:has-text("Save on this device")').catch(() => {});
  await page.waitForTimeout(200);

  // ---- 1. The fake MIDI device, in place before anything asks for it. ----
  await page.evaluate(() => {
    const input = {
      id: 'virtual-wind-1',
      name: 'Virtual wind',
      manufacturer: 'ambi4 test',
      type: 'input',
      state: 'connected',
      connection: 'open',
      onmidimessage: null,
    };
    const inputs = new Map([[input.id, input]]);
    const access = { inputs, outputs: new Map(), sysexEnabled: false, onstatechange: null };
    let asked = 0;
    navigator.requestMIDIAccess = () => { asked += 1; return Promise.resolve(access); };
    window.__fakeMidi = {
      input,
      access,
      asked: () => asked,
      attached: () => typeof input.onmidimessage === 'function',
      send(bytes) {
        if (typeof input.onmidimessage !== 'function') return false;
        input.onmidimessage({ data: new Uint8Array(bytes), timeStamp: performance.now(), target: input });
        return true;
      },
      unplug() {
        input.state = 'disconnected';
        input.connection = 'closed';
        inputs.delete(input.id);
        if (typeof access.onstatechange === 'function') access.onstatechange({ port: input });
      },
    };
  });

  // The engine seam: count noteOn/noteOff (the page re-reads the method at
  // call time), and log the engine's own clock and harmony events.
  await page.evaluate(() => {
    const e = window.__ambi4Engine;
    const log = { on: [], off: [], bars: [], jam: [], chords: [], notes: [] };
    window.__jd = log;
    const on = e.noteOn.bind(e);
    const off = e.noteOff.bind(e);
    e.noteOn = (track, midi, velocity) => { const r = on(track, midi, velocity); log.on.push({ track, midi, velocity, r, at: e.now() }); return r; };
    e.noteOff = (track, midi) => { log.off.push({ track, midi, at: e.now() }); return off(track, midi); };
    e.on('bar', (b) => log.bars.push({ bar: b.bar, time: b.time, beats: b.beatsPerBar }));
    e.on('jam', (j) => log.jam.push({ ...j, status: null, at: e.now() }));
    e.on('chord', (c) => log.chords.push({ name: c.name, midis: c.midis, bar: c.bar, time: c.time }));
    e.on('note', (n) => { if (Number.isFinite(n.midi)) log.notes.push({ track: n.track, midi: n.midi, time: n.time, source: n.source }); });
    // What was heard from `t0`: a note already queued there when Jam moved its
    // track is taken back before it sounds, though its event has gone out.
    window.__heard = (t0) => log.notes.filter((n, i) => n.time >= t0 - 1e-6 && /pad|bass/i.test(n.track)
      && (n.source === 'jam' || !log.notes.some((m, k) => k > i && m.source === 'jam' && m.track === n.track && m.time <= n.time + 1e-3 && m.time >= t0 - 1e-3)));
  });

  // ---- 2. Pin genre, key and scale (a fresh visit draws a RANDOM genre). --
  await page.click('#tab-advanced').catch(() => {});
  await page.waitForTimeout(300);
  await page.selectOption('#genre-select', 'g:synthwave').catch(() => {});
  await page.waitForFunction(() => window.__ambi4Engine?.getParams?.()?.genre === 'synthwave', null, { timeout: 5000 }).catch(() => {});
  await page.selectOption('#root', 'C');
  await page.selectOption('#mode', 'ionian');
  await page.waitForTimeout(400);
  const pinned = await page.evaluate(() => {
    const p = window.__ambi4Engine.getParams();
    return { genre: p.genre, root: p.root, mode: p.mode, tracks: Object.keys(p.tracks || {}) };
  });
  check('pinned to C major', [pinned.root, pinned.mode], ['C', 'ionian']);
  note('pinned', pinned);

  // Play.
  const runningBefore = await page.evaluate(() => window.__ambi4Engine.running);
  if (!runningBefore) await page.click('#toggle-play');
  await page.waitForFunction(() => window.__ambi4Engine.running && window.__jd.bars.length >= 1, null, { timeout: 20000 }).catch(() => {});
  check('Play starts the engine (bars arrive)', await page.evaluate(() => window.__jd.bars.length >= 1), true);

  // Create -> Keys -> Jam: the clicks a user makes.
  await page.click('#play-along-open');
  await page.waitForTimeout(250);
  check('the Create popover opens', await page.evaluate(() => !document.getElementById('play-along').hidden), true);
  await page.click('#play-along-toggle');
  await page.waitForFunction(() => window.__fakeMidi.attached(), null, { timeout: 5000 }).catch(() => {});
  check('Keys asks for MIDI and attaches to "Virtual wind"',
    await page.evaluate(() => ({ asked: window.__fakeMidi.asked(), attached: window.__fakeMidi.attached() })),
    { asked: 1, attached: true });
  const jamBtn = page.locator('#play-along-jam');
  await jamBtn.scrollIntoViewIfNeeded();
  check('Jam is enabled once Keys is on', await jamBtn.isDisabled(), false);
  await jamBtn.click();
  await page.waitForTimeout(200);
  const jamOn = await page.evaluate(() => ({
    pressed: document.getElementById('play-along-jam').getAttribute('aria-pressed'),
    engine: window.__ambi4Engine.getJam().on,
    status: document.getElementById('jam-status').textContent,
  }));
  check('Jam on: button, engine and status agree',
    jamOn, (v) => v.pressed === 'true' && v.engine === true && v.status === 'Play a chord');
  note('status on arming', jamOn.status);

  // Helpers on the engine clock.
  const barCount = () => page.evaluate(() => window.__jd.bars.length);
  const waitBars = async (n, timeout = 60000) => {
    const start = await barCount();
    await page.waitForFunction((t) => window.__jd.bars.length >= t, start + n, { timeout });
  };
  const send = (bytes) => page.evaluate((b) => window.__fakeMidi.send(b), bytes);
  const status = () => page.evaluate(() => document.getElementById('jam-status').textContent);

  // ---- 3. A C major ii chord (D F A), held. ----
  const jamBefore = await page.evaluate(() => window.__jd.jam.length);
  for (const m of [62, 65, 69]) await send([0x90, m, 96]);
  const routed = await page.evaluate(() => window.__jd.on.slice(-3).map((n) => [n.midi, n.r]));
  check('the three MIDI note-ons reach engine.noteOn', routed.map((r) => r[0]), [62, 65, 69]);
  // The jam event is sent just before the beat it lands on; allow three bars
  // for a busy machine.
  const startBars = await barCount();
  await page.waitForFunction(
    ({ j, b }) => window.__jd.jam.slice(j).some((e) => e.following) || window.__jd.bars.length >= b + 4,
    { j: jamBefore, b: startBars }, { timeout: 90000 },
  ).catch(() => {});
  await page.waitForTimeout(100);
  const following = await page.evaluate((j) => {
    const e = window.__ambi4Engine;
    return {
      events: window.__jd.jam.slice(j).map((x) => ({ following: x.following, degree: x.degree, name: x.name, bar: x.bar, time: x.time })),
      struck: Math.max(...window.__jd.on.slice(-3).map((n) => n.at)),
      beat: 60 / e.getParams().bpm,
      state: e.getJam(),
      resolved: e.getResolved?.()?.jam || null,
      status: document.getElementById('jam-status').textContent,
    };
  }, jamBefore);
  const followEvent = following.events.find((x) => x.following);
  check('engine: a jam event follows the held chord', !!followEvent, true);
  check('engine: getJam follows degree 1 (ii) named Dm…',
    { following: following.state.following, degree: following.state.degree, name: following.state.name },
    (v) => v.following === true && v.degree === 1 && /^Dm/.test(v.name || ''));
  check('the Jam button looks on while it is on', await page.evaluate(() => {
    const css = (id) => getComputedStyle(document.getElementById(id)).borderColor;
    return css('play-along-jam') === css('play-along-toggle');
  }), true);
  check('status line: "The band is on D minor"', following.status, 'The band is on D minor');
  check('…on the next beat: at most one beat and the scheduling margin after the chord',
    followEvent ? +(followEvent.time - following.struck).toFixed(3) : null,
    (v) => v !== null && v > 0 && v <= following.beat + 0.3);
  check('getResolved().jam agrees with getJam()', following.resolved?.degree, following.state.degree);
  note('jam events while holding', following.events);

  // What the band PLAYED from that beat: the chord event and pad/bass pcs.
  await waitBars(2).catch(() => {});
  const band = await page.evaluate((t0) => {
    const log = window.__jd;
    const chords = log.chords.filter((c) => c.time >= t0 - 1e-6).slice(0, 3);
    const pitched = window.__heard(t0);
    const pcs = {};
    for (const n of pitched) (pcs[n.track] ||= new Set()).add(((n.midi % 12) + 12) % 12);
    return { t0, chords, pcs: Object.fromEntries(Object.entries(pcs).map(([k, v]) => [k, [...v].sort((a, b) => a - b)])) };
  }, followEvent ? followEvent.time : Infinity);
  note('band after the follow', band);
  const dmPcs = new Set([2, 5, 9, 0]); // D F A (+ C for Dm7)
  check('engine: the band\'s chord from that beat is Dm…', band.chords.map((c) => c.name),
    (v) => v.length > 0 && /^Dm/.test(v[0]));
  const padBass = Object.entries(band.pcs);
  if (padBass.length) {
    check('engine: pad/bass pitches from that beat are tones of Dm(7)',
      band.pcs, (v) => Object.values(v).every((pcs) => pcs.every((pc) => dmPcs.has(pc))));
  } else {
    note('pad/bass pitches', 'no pad or bass notes in the window (genre has none sounding yet)');
  }

  // Release, and wait past the two return bars.
  for (const m of [62, 65, 69]) await send([0x80, m, 0]);
  const jamAtRelease = await page.evaluate(() => window.__jd.jam.length);
  const relBars = await barCount();
  await page.waitForFunction(
    ({ j, b }) => window.__jd.jam.slice(j).some((e) => !e.following) || window.__jd.bars.length >= b + 7,
    { j: jamAtRelease, b: relBars }, { timeout: 120000 },
  ).catch(() => {});
  await page.waitForTimeout(100);
  const back = await page.evaluate(({ j, b }) => ({
    state: window.__ambi4Engine.getJam(),
    status: document.getElementById('jam-status').textContent,
    barsWaited: window.__jd.bars.length - b,
    events: window.__jd.jam.slice(j).map((x) => ({ following: x.following, name: x.name, bar: x.bar, time: x.time })),
    lastOnset: Math.max(...window.__jd.on.map((n) => n.at)),
    release: Math.max(...window.__jd.off.map((n) => n.at)),
    barDur: (() => { const r = window.__jd.bars.slice(-2); return r.length === 2 ? r[1].time - r[0].time : null; })(),
  }), { j: jamAtRelease, b: relBars });
  check('engine: after two quiet bars Jam is back to the loop',
    { following: back.state.following, degree: back.state.degree }, { following: false, degree: null });
  check('status line: back to its own chords', back.status, "Back to the band's own chords");
  // The contract (docs/engine-v2-contract.md, Jam): "nothing held and no
  // onset for JAM.RETURN_BARS (2) bars" -- counted from the last ONSET, so a
  // chord held for several bars returns at the first barline after release.
  const returnEvent = back.events.find((x) => !x.following);
  check('…no sooner than two bars after the last onset (the contract)',
    returnEvent && back.barDur ? +(returnEvent.time - back.lastOnset).toFixed(3) : null,
    (v) => v !== null && v >= 2 * back.barDur - 1e-3);
  if (returnEvent && back.barDur) {
    note('release -> return, in bars (the UI copy says "stop for two bars")',
      +((returnEvent.time - back.release) / back.barDur).toFixed(2));
  }
  note('return', back);

  // ---- 3b. A chord outside the key, tapped: F minor 7 over C major. ----
  const jamAtTap = await page.evaluate(() => window.__jd.jam.length);
  for (const m of [53, 56, 60, 63]) await send([0x90, m, 96]);
  await page.waitForTimeout(150);
  for (const m of [53, 56, 60, 63]) await send([0x80, m, 0]);
  await page.waitForFunction((j) => window.__jd.jam.slice(j).some((e) => e.following), jamAtTap, { timeout: 60000 }).catch(() => {});
  await waitBars(1).catch(() => {});
  const tapped = await page.evaluate((j) => {
    const landed = window.__jd.jam.slice(j).find((e) => e.following) || null;
    const pcs = new Set((landed ? window.__heard(landed.time) : []).map((n) => n.midi % 12));
    return { name: landed?.name ?? null, pcs: [...pcs].sort((a, b) => a - b), status: document.getElementById('jam-status').textContent };
  }, jamAtTap);
  check('a tapped chord outside the key: the band is on Fm7', [tapped.name, tapped.status], ['Fm7', 'The band is on F minor 7']);
  check('…and pad and bass play only its notes', tapped.pcs, (v) => v.every((pc) => [5, 8, 0, 3].includes(pc)));
  note('tapped', tapped);

  // ---- 4. A monophonic line with CC2 breath rising. ----
  const wind = await page.evaluate(() => ({
    setJamListen: typeof window.__ambi4Engine.setJamListen === 'function',
    jamBreath: typeof window.__ambi4Engine.jamBreath === 'function',
  }));
  const liftBefore = await page.evaluate(() => window.__ambi4Engine.getJam().lift);
  const jamAtLine = await page.evaluate(() => window.__jd.jam.length);
  const line = [60, 62, 64, 65, 67, 69, 67, 65, 64, 62, 60, 64, 67, 72];
  let breath = 20;
  for (const m of line) {
    await send([0xb0, 2, breath]);
    await send([0x90, m, 80]);
    // One note at a time, roughly a beat apiece; the waits shape the line,
    // they do not stand in for the clock (bars are waited on below).
    await page.waitForTimeout(220);
    breath = Math.min(127, breath + 8);
    await send([0xb0, 2, breath]);
    await send([0x80, m, 0]);
  }
  await waitBars(2).catch(() => {});
  const lineResult = await page.evaluate(({ j }) => ({
    state: window.__ambi4Engine.getJam(),
    status: document.getElementById('jam-status').textContent,
    events: window.__jd.jam.slice(j).map((x) => ({ following: x.following, name: x.name, bar: x.bar })),
  }), { j: jamAtLine });
  note('monophonic line: engine did', { liftBefore, ...lineResult });
  if (wind.setJamListen || wind.jamBreath) {
    check('wind: status reads "Harmonising you"', lineResult.status, (v) => /Harmonising you/.test(v));
    check('wind: intensity lift rose with the breath', lineResult.state.lift, (v) => v > liftBefore);
  } else {
    note('wind mode', 'wind mode absent, skipped');
  }
  const stuckAfterLine = await page.evaluate(() => {
    const ons = new Map();
    for (const n of window.__jd.on) if (n.r === true) ons.set(n.midi, (ons.get(n.midi) || 0) + 1);
    for (const n of window.__jd.off) if (ons.has(n.midi)) ons.set(n.midi, ons.get(n.midi) - 1);
    return [...ons].filter(([, c]) => c > 0).map(([m]) => m);
  });
  check('no MIDI note left held after the line', stuckAfterLine, []);

  // ---- 5. Unplug mid-note: nothing left hanging. ----
  for (const m of [57, 60, 64]) await send([0x90, m, 90]);
  await page.waitForTimeout(150);
  const offsBefore = await page.evaluate(() => window.__jd.off.length);
  await page.evaluate(() => window.__fakeMidi.unplug());
  await page.waitForTimeout(300);
  const unplugged = await page.evaluate((o) => {
    const ons = new Map();
    for (const n of window.__jd.on) if (n.r === true) ons.set(n.midi, (ons.get(n.midi) || 0) + 1);
    for (const n of window.__jd.off) if (ons.has(n.midi)) ons.set(n.midi, ons.get(n.midi) - 1);
    const stats = window.__ambi4Engine.getStats?.() || {};
    return {
      released: window.__jd.off.slice(o).map((n) => n.midi).sort((a, b) => a - b),
      stillHeld: [...ons].filter(([, c]) => c > 0).map(([m]) => m),
      readout: document.getElementById('play-along-readout').textContent,
      liveHeld: stats.liveHeld ?? stats.heldKeys ?? null,
    };
  }, offsBefore);
  check('unplugging releases the three held notes', unplugged.released, [57, 60, 64]);
  check('…and leaves no note hanging', unplugged.stillHeld, []);
  note('after unplug', unplugged);
  // A held note on a gone device must not keep Jam following it either.
  await waitBars(4).catch(() => {});
  const afterUnplug = await page.evaluate(() => ({ state: window.__ambi4Engine.getJam(), status: document.getElementById('jam-status').textContent }));
  note('jam a few bars after unplug', afterUnplug);
  check('Jam does not keep following a device that is gone', afterUnplug.state.following, false);

  await page.click('#toggle-play').catch(() => {});

  const failed = results.filter((r) => !r.ok);
  if (failed.length) {
    throw new Error(
      'jam-drive: ' + failed.length + ' failed\n' +
      failed.map((r) => `  ✗ ${r.name}\n      got  ${JSON.stringify(r.got)}\n      want ${JSON.stringify(r.want)}`).join('\n') +
      '\n  notes:\n' + notes.map((n) => '    ' + n).join('\n'),
    );
  }
  return { passed: results.length, notes };
}
