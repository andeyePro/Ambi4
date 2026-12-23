/**
 * Transport state machine, driven in a real browser.
 *
 * Run through the geometry bridge — it needs a rendered page with a live
 * AudioContext, which no mock-DOM smoke test can provide:
 *
 *   npm run build && .vibe/measure.sh local drive tests/transport-drive.mjs
 *
 * What it proves, in the owner's words from 2026-07-28: "The Stop button is
 * supposed to swap the Finish icon for the Stop icon, it is also supposed to
 * stop the playback immediately, which it does not do." Both halves are
 * checked here because both were true — the caption changed and nothing else
 * did.
 *
 * Exits non-zero (throws) on the first failed assertion, so a regression is a
 * failed command rather than a paragraph a reader has to compare by eye.
 */

const state = (page) =>
  page.evaluate(() => ({
    label: document.querySelector('.play-toggle-label').textContent.trim(),
    playGlyph: !document.querySelector('.play-glyph').hidden,
    finishGlyph: !document.querySelector('.finish-glyph').hidden,
    stopGlyph: !document.querySelector('.stop-glyph').hidden,
    disabled: document.getElementById('toggle-play').disabled,
    // The engine is not on `window`, so the honest external witness for
    // "is sound being made" is the transport's own pressed state plus the
    // Pause key's availability, both written from `engine.running`.
    pressed: document.getElementById('toggle-play').getAttribute('data-on'),
    pauseDisabled: document.getElementById('pause-toggle').disabled,
  }));

export default async function drive(page) {
  const results = [];
  const check = (name, got, want) => {
    const ok = JSON.stringify(got) === JSON.stringify(want);
    results.push({ name, ok, got, want });
    return ok;
  };

  const idle = await state(page);
  check('idle: reads Play with the ▶ glyph', [idle.label, idle.playGlyph, idle.finishGlyph, idle.stopGlyph], ['Play', true, false, false]);

  await page.click('#toggle-play');
  await page.waitForTimeout(1500);
  const playing = await state(page);
  check('playing: reads Finish with the 𝄂 glyph', [playing.label, playing.playGlyph, playing.finishGlyph, playing.stopGlyph], ['Finish', false, true, false]);
  check('playing: the key is pressed and Pause is live', [playing.pressed, playing.pauseDisabled], ['true', false]);

  // First press of Finish: the outro starts. The caption becomes Stop and the
  // key MUST stay enabled — a disabled key is the other way this gesture used
  // to die.
  await page.click('#toggle-play');
  await page.waitForTimeout(400);
  const finishing = await state(page);
  check('finishing: reads Stop with the ■ glyph', [finishing.label, finishing.playGlyph, finishing.finishGlyph, finishing.stopGlyph], ['Stop', false, false, true]);
  check('finishing: the key stays enabled', finishing.disabled, false);

  // Second press: the outro is cut short NOW. The outro is ~8 s of fade, so
  // anything under a second is proof the press did it rather than the fade
  // running its course.
  const t0 = Date.now();
  await page.click('#toggle-play');
  await page.waitForFunction(
    () => document.querySelector('.play-toggle-label').textContent.trim() === 'Play',
    { timeout: 3000 },
  ).catch(() => {});
  const elapsed = Date.now() - t0;
  const stopped = await state(page);
  check('stopped: back to Play with the ▶ glyph', [stopped.label, stopped.playGlyph, stopped.finishGlyph, stopped.stopGlyph], ['Play', true, false, false]);
  check('stopped: immediately, not after the 8 s outro', elapsed < 2000, true);
  results.push({ name: 'stop latency (ms)', ok: true, got: elapsed, want: '< 2000' });

  // ---- v0.0.58 Back: undo a setup replacement ---------------------------
  // Next has always been destructive and nothing kept a history, so "that one
  // was better" was impossible. This proves the history is real rather than
  // decorative: a full round trip on an observable value, and a button that
  // disables itself when there is nothing left to go back to.
  await page.click('#tab-advanced').catch(() => {});
  await page.waitForTimeout(300);
  const setup = () => page.evaluate(() => ({
    genre: document.getElementById('genre-select')?.value ?? null,
    backDisabled: document.getElementById('rewind')?.disabled ?? null,
    tempo: [...document.querySelectorAll('.knob')]
      .find((k) => k.getAttribute('aria-label') === 'Tempo')?.querySelector('.knob-dial')?.getAttribute('aria-valuetext') ?? null,
    // 2026-10-03: Next may draw the SAME genre (two are offered) and a
    // genre's tempo is a range, so tempo + genre alone could not see a fresh
    // draw. The chord loop and key are what a new compile actually changes.
    draw: (() => {
      const p = window.__ambi4Engine?.getParams();
      return p ? JSON.stringify([p.root, p.mode, p.harmony?.seed ?? null, p.bpm]) : null;
    })(),
  }));

  const start = await setup();
  check('Back starts disabled — there is nothing behind the first setup', start.backDisabled, true);

  await page.click('#fast-forward');
  await page.waitForTimeout(600);
  const nexted = await setup();
  check('Next actually replaced the setup', nexted.draw !== start.draw || nexted.genre !== start.genre, true);
  check('and Back became available', nexted.backDisabled, false);

  await page.click('#rewind');
  await page.waitForTimeout(700);
  const back = await setup();
  check('Back restored the setup Next replaced', [back.draw, back.genre], [start.draw, start.genre]);
  check('and disabled itself again at the end of the history', back.backDisabled, true);

  const failed = results.filter((r) => !r.ok);
  if (failed.length) {
    throw new Error(
      'transport-drive: ' + failed.length + ' failed\n' +
      failed.map((r) => `  ✗ ${r.name}\n      got  ${JSON.stringify(r.got)}\n      want ${JSON.stringify(r.want)}`).join('\n'),
    );
  }
  return { passed: results.length, checks: results.map((r) => r.name) };
}
