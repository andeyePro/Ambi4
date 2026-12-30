/**
 * Save or share, the transport's two rows, and the capture pair, in a browser:
 *   npm run build && .vibe/measure.sh local drive tests/keep-share-drive.mjs
 *
 *   1. at 1280x800 the Processor dial is level with Play, and Record, Save as
 *      WAV, Save or share, Create and the clock share one line under them;
 *      at 390x844 nothing in the panel passes its edge and the genre's
 *      buttons share one line;
 *   2. the Save or share panel opens inside the screen at both sizes, Save
 *      keeps the piece and says so in the panel;
 *   3. Record and Save as WAV: greyed alike before Play, a press says why,
 *      ready together while it plays, greyed together while paused, and the
 *      reason clears when they are ready;
 *   4. the chord box wears the field styling of the selects above it.
 *
 * Red on 27.0 beta 3: 1 (two icons alone under Play), 2, 3 and 4.
 */
export default async function drive(page) {
  const results = [];
  const check = (name, got, want) => {
    const ok = typeof want === 'function' ? want(got) : JSON.stringify(got) === JSON.stringify(want);
    results.push({ name, ok, got });
  };
  await page.click('#consent-slot button:has-text("Save on this device")').catch(() => {});

  const tops = (selectors) => page.evaluate((list) => list.map((s) => {
    const el = document.querySelector(s);
    return el ? Math.round(el.getBoundingClientRect().top) : null;
  }), selectors);
  const oneLine = (list) => list.every((t) => t !== null) && Math.max(...list) - Math.min(...list) <= 2;
  const SECOND = ['#record-toggle', '#wav-save', '#keep-open', '#play-along-open', '#timers-toggle'];

  for (const [w, h] of [[1280, 800], [390, 844]]) {
    await page.setViewportSize({ width: w, height: h });
    await page.waitForTimeout(400);
    if (w === 1280) {
      check('desktop: the dial is level with Play', await tops(['#toggle-play', '#processor-dial']), oneLine);
      check('desktop: the second row is one line', await tops(SECOND), oneLine);
    } else {
      check('phone: the genre buttons share a line', await tops(['#genre-rules-toggle', '#recipe-toggle']), oneLine);
    }
    const spill = await page.evaluate(() => {
      const panel = document.querySelector('.transport-module').getBoundingClientRect();
      return [...document.querySelectorAll('.transport-module button, .transport-module select')]
        .filter((el) => el.getClientRects().length)
        .filter((el) => { const r = el.getBoundingClientRect(); return r.right > panel.right || r.left < panel.left; })
        .map((el) => el.id);
    });
    check(`${w}: nothing in the transport passes its edge`, spill, []);
    await page.evaluate(() => document.getElementById('keep-open')?.click());
    const box = await page.evaluate(() => {
      const el = document.getElementById('keep-panel');
      if (!el || el.hidden) return null;
      const r = el.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, w: innerWidth, h: innerHeight };
    });
    check(`${w}: the panel opens inside the screen`, box, (b) => !!b && b.left >= 0 && b.right <= b.w && b.top >= 0 && b.bottom <= b.h);
    if (box) {
      await page.fill('#keep-name', `size ${w}`);
      await page.click('#keep-save');
      check(`${w}: Save says so in the panel`, await page.textContent('#keep-status'), `Saved as size ${w}. It is under Presets, on the Advanced tab.`);
      await page.keyboard.press('Escape');
      check(`${w}: Escape closes it`, await page.evaluate(() => document.getElementById('keep-panel').hidden), true);
    }
    for (const [open, panel] of [['keep-open', 'keep-panel'], ['play-along-open', 'play-along'], ['timers-toggle', 'timers-popover']]) {
      if (w !== 1280) continue;
      for (const width of [1280, 561]) {
        await page.setViewportSize({ width, height: h });
        await page.evaluate((id) => document.getElementById(id)?.click(), open);
        const inside = await page.evaluate((id) => {
          const el = document.getElementById(id);
          if (!el || el.hidden) return null;
          const r = el.getBoundingClientRect();
          const m = document.querySelector('.transport-module').getBoundingClientRect();
          return { left: Math.round(r.left - m.left), right: Math.round(m.right - r.right) };
        }, panel);
        check(`${width}: ${panel} opens within the panel's width`, inside, (v) => !!v && v.left >= 0 && v.right >= 0);
        await page.evaluate((id) => document.getElementById(id)?.click(), open);
      }
      await page.setViewportSize({ width: w, height: h });
    }
  }

  for (const width of [600, 680]) {
    await page.setViewportSize({ width, height: 800 });
    await page.waitForTimeout(200);
    check(`${width}: the processor readout stays inside the panel`, await page.evaluate(() => Math.round(document.querySelector('.transport-module').getBoundingClientRect().right
      - document.getElementById('processor-readout').getBoundingClientRect().right)), (v) => v >= 0);
  }

  await page.setViewportSize({ width: 390, height: 844 });
  const pair = () => page.evaluate(() => ['record-toggle', 'wav-save'].map((id) => {
    const b = document.getElementById(id);
    return b.disabled || b.getAttribute('aria-disabled') === 'true' ? 'greyed' : 'ready';
  }));
  check('before Play: both greyed', await pair(), ['greyed', 'greyed']);
  await page.evaluate(() => { document.getElementById('record-toggle').click(); });
  check('Record says why', await page.textContent('#record-status'), 'Press Play first: Record captures the music as it plays.');
  await page.evaluate(() => { document.getElementById('wav-save').click(); });
  await page.waitForTimeout(1500);
  check('Save as WAV says why', await page.textContent('#wav-status'), 'Press Play first: Save as WAV captures the music as it plays.');
  check('the reasons fit a phone', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.click('#toggle-play');
  await page.waitForFunction(() => window.__ambi4Engine?.running, null, { timeout: 20000 });
  await page.waitForTimeout(1500);
  check('playing: both ready', await pair(), ['ready', 'ready']);
  check('playing: the reasons are gone', await page.evaluate(() => document.getElementById('record-status').textContent + document.getElementById('wav-status').textContent), '');
  await page.click('#pause-toggle');
  await page.waitForTimeout(500);
  check('paused: both greyed', await pair(), ['greyed', 'greyed']);
  await page.click('#pause-toggle');
  await page.waitForTimeout(500);
  check('resumed: both ready', await pair(), ['ready', 'ready']);

  await page.click('#tab-advanced');
  await page.waitForTimeout(300);
  const wear = (s) => page.evaluate((sel) => {
    const c = getComputedStyle(document.querySelector(sel));
    return [c.borderTopWidth, c.borderTopStyle, c.borderTopColor, c.borderTopLeftRadius, c.backgroundColor, c.color, c.paddingTop, c.fontSize];
  }, s);
  check('the chord box wears the Scale select\'s styling', await wear('.progression-input'), JSON.parse(JSON.stringify(await wear('#mode'))));

  const failed = results.filter((r) => !r.ok);
  if (failed.length) throw new Error(`keep-share-drive: ${failed.length} failed\n${failed.map((r) => `  ✗ ${r.name}\n      got ${JSON.stringify(r.got)}`).join('\n')}`);
  return { passed: results.length };
}
