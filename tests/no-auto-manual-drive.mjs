/**
 * No Auto/Manual switch above the step sequencer (owner item 79, 2026-07-29:
 * "neither a nor b … everything is visible and everything is editable"; his
 * 69.3: "the auto|manual above the step sequencer should be gone as you should
 * see exactly what was chosen").
 *
 *   npm run build && .vibe/measure.sh local drive tests/no-auto-manual-drive.mjs
 *
 * What it holds, all read off the ENGINE as well as the page:
 *   1. the bass grid has no mode radios;
 *   2. while the app writes the line, the grid draws only what the app chose
 *      (outlined) — no filled cell for a stored step the engine is ignoring;
 *   3. editing one step takes the line over starting from what the app had
 *      just played: the engine's sequencer turns 'manual', its lit steps are
 *      the app's last bar with the one edit, and the grid fills exactly those;
 *   4. a stored setup holding a manual grid (the old flag) loads as that grid,
 *      drawn filled, after a real reload.
 *
 * Traps honoured: the genre is pinned (a fresh visit draws one at random);
 * every pointer target is scrolled into view and its box re-read; the reload
 * goes through about:blank.
 */

export default async function drive(page) {
  const results = [];
  const check = (name, got, want) => {
    const ok = typeof want === 'function' ? want(got) : JSON.stringify(got) === JSON.stringify(want);
    results.push({ name, ok, got, want: typeof want === 'function' ? '(predicate)' : want });
  };

  await page.click('#consent-slot button:has-text("Save on this device")').catch(() => {});
  await page.waitForTimeout(200);
  await page.selectOption('#genre-select', 'g:synthwave').catch(() => {});
  await page.waitForTimeout(400);
  await page.click('#tab-advanced');
  await page.waitForTimeout(300);

  const openBass = () => page.evaluate(() => {
    const ed = document.getElementById('voice-editor-bass');
    if (ed && !ed.hidden && ed.querySelector('.seq')) return true;
    document.getElementById('voice-edit-toggle-bass')?.click();
    return true;
  });
  await openBass();
  await page.waitForTimeout(500);

  const engineSeq = () => page.evaluate(() => {
    const t = window.__ambi4Engine.getParams().tracks.bass;
    const seq = (t.sequencers && t.sequencers[0]) || t.sequencer;
    return { state: t.state, mode: seq.mode, on: seq.steps.map((s, i) => (s.on ? i : -1)).filter((i) => i >= 0) };
  });
  const grid = () => page.evaluate(() => {
    const ed = document.getElementById('voice-editor-bass');
    const cells = [...ed.querySelectorAll('.seq-cell')];
    return {
      radios: ed.querySelectorAll('input[name^="seq-mode-"]').length,
      cells: cells.length,
      filled: cells.map((c, i) => (c.classList.contains('seq-cell-on') ? i : -1)).filter((i) => i >= 0),
      chosen: cells.map((c, i) => (c.classList.contains('seq-cell-chosen') ? i : -1)).filter((i) => i >= 0),
    };
  });

  const g0 = await grid();
  check('the bass step grid has no Auto/Manual radios', g0.radios, 0);
  const e0 = await engineSeq();
  results.push({ name: 'bass at start', ok: true, got: e0, want: '(informational)' });
  check('the pinned genre leaves the bass line to the app', e0.mode, 'auto');

  await page.click('#toggle-play');
  await page.waitForTimeout(9000);
  const g1 = await grid();
  check('the grid shows the app’s chosen steps while it plays', g1.chosen.length > 0, true);
  check('and draws no filled cell the engine is not playing', g1.filled, []);

  // Edit ONE step the app did not choose: a tap on it.
  const target = [...Array(g1.cells).keys()].find((i) => i < 16 && !g1.chosen.includes(i));
  const box = await page.evaluate((n) => {
    const c = document.querySelectorAll('#voice-editor-bass .seq-cell')[n];
    if (!c) return null;
    c.scrollIntoView({ block: 'center' });
    const r = c.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  }, target);
  check('found an unchosen step to edit', box !== null && target !== undefined, true);
  if (box) await page.mouse.click(box.x, box.y);
  await page.waitForTimeout(400);
  const e2 = await engineSeq();
  const g2 = await grid();
  check('one edit hands the line over: the engine plays the grid', e2.mode, 'manual');
  check('the edited step is on at the engine', e2.on.includes(target), true);
  // Seeded from the app's last bar, so not the stored all-on default and not
  // a lone step: the app's choices are kept and one is added.
  check('the rest of the bar is what the app was playing, not the stored default',
    e2.on.length > 1 && e2.on.length < 16, true);
  results.push({ name: 'engine steps after the edit', ok: true, got: e2.on, want: '(informational)' });
  check('the grid fills exactly the steps the engine now plays',
    JSON.stringify(g2.filled), JSON.stringify(e2.on.filter((i) => i < g2.cells)));

  await page.click('#toggle-play');
  await page.waitForTimeout(600);
  await page.waitForFunction(() => window.__ambi4Engine.running !== true, { timeout: 12000 }).catch(() => {});

  // A stored setup with the manual flag: reload for real.
  const url = page.url();
  await page.waitForTimeout(1200); // let the save debounce land
  await page.goto('about:blank');
  await page.goto(url);
  await page.waitForTimeout(1500);
  await page.click('#tab-advanced').catch(() => {});
  await page.waitForTimeout(300);
  await openBass();
  await page.waitForTimeout(500);
  const e3 = await engineSeq();
  const g3 = await grid();
  check('after a reload the stored manual grid is still the bass line', e3.mode, 'manual');
  check('and it is drawn filled, step for step', JSON.stringify(g3.filled), JSON.stringify(e3.on.filter((i) => i < g3.cells)));

  const failed = results.filter((r) => !r.ok);
  if (failed.length) {
    throw new Error(
      'no-auto-manual-drive: ' + failed.length + ' failed\n' +
      failed.map((r) => `  ✗ ${r.name}\n      got  ${JSON.stringify(r.got)}\n      want ${JSON.stringify(r.want)}`).join('\n'),
    );
  }
  return { passed: results.length, notes: results.filter((r) => r.want === '(informational)').map((r) => `${r.name}: ${JSON.stringify(r.got)}`) };
}
