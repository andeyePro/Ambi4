/**
 * The D4 bays on a real page: the sampling dial and the step rule.
 *
 *   npm run build && .vibe/measure.sh local drive tests/sampling-bay-drive.mjs
 *
 * TODO.md "Sampling control" and "Step rule in the fourth bay": a spread dial
 * grows two tiny dials in its lower corners. The engine halves shipped long
 * ago (params.sampling v0.0.167, params.stepRule v0.0.231) with nothing on the
 * page to reach them. tests/knob-bays-smoke.mjs holds knob.js's half; this
 * holds the page's, the way the owner would meet it, and asserts the ENGINE
 * every time (CLAUDE.md: a control drawing a value the engine never got is the
 * failure he has hit twice):
 *
 *   - hidden on a single value, shown once the pad's Level is spread;
 *   - a drag up turns it to Every chord, and the engine samples per chord;
 *   - it is saved (localStorage) and shared (the link carries it, stamped,
 *     and a fresh page opening the link plays it);
 *   - Every note is refused, and says so under the dials;
 *   - a tap hands it back to inherit;
 *   - the fourth bay is hidden on a continuous shape, appears on Step (hold),
 *     and its rule reaches the engine;
 *   - a factory preset loaded afterwards clears both maps at the engine
 *     (before v0.0.319 the engine kept the last piece's maps: the page never
 *     said them out loud on a load).
 */

const decode = (page, url) =>
  page.evaluate((u) => {
    const value = new URLSearchParams(new URL(u).hash.slice(1)).get('p') || '';
    const b64 = value.replace(/-/g, '+').replace(/_/g, '/');
    const binary = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
    return JSON.parse(new TextDecoder().decode(Uint8Array.from(binary, (c) => c.charCodeAt(0))));
  }, url);

export default async function drive(page) {
  const results = [];
  const check = (name, got, want) => {
    const ok = typeof want === 'function' ? want(got) : JSON.stringify(got) === JSON.stringify(want);
    results.push({ name, ok, got, want: typeof want === 'function' ? '(predicate)' : want });
  };
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e && e.message ? e.message : e}`));

  const home = await page.evaluate(() => location.origin + location.pathname);
  const engine = (path) => page.evaluate((p) => {
    let v = window.__ambi4Engine.getParams();
    for (const k of p) v = v == null ? v : v[k];
    return v === undefined ? null : JSON.parse(JSON.stringify(v));
  }, path);
  const LEVEL = '.track-row[data-track="pad"] .level-knob .knob';
  const bay = (side) => page.evaluate(([sel, s]) => {
    const el = document.querySelector(`${sel} .knob-bay-${s}`);
    if (!el) return null;
    return { shown: getComputedStyle(el).display !== 'none', token: el.getAttribute('data-token'), inherited: el.getAttribute('data-inherited') };
  }, [LEVEL, side]);
  const bayBox = async (side) => page.evaluate(([sel, s]) => {
    const el = document.querySelector(`${sel} .knob-bay-${s}`);
    el.scrollIntoView({ block: 'center' });
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width };
  }, [LEVEL, side]);

  await page.click('#consent-slot button:has-text("Save on this device")').catch(() => {});
  await page.waitForTimeout(250);
  await page.click('#tab-advanced');
  await page.waitForTimeout(500);

  check('the pad Level dial carries both bays', await page.evaluate((sel) => document.querySelectorAll(`${sel} .knob-bay`).length, LEVEL), 2);
  // Pin a single value first: a fresh visit draws a random genre.
  await page.evaluate((sel) => {
    const v = document.querySelector(`${sel} .knob-value`);
    v.scrollIntoView({ block: 'center' });
    v.click();
  }, LEVEL);
  await page.keyboard.press('Control+A');
  await page.keyboard.type('50');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(300);
  check('hidden while the dial holds one value (D3)', (await bay('left'))?.shown, false);

  // Spread it the way a person can: type a span into the readout.
  await page.evaluate((sel) => document.querySelector(`${sel} .knob-value`).click(), LEVEL);
  await page.keyboard.press('Control+A');
  await page.keyboard.type('30-70');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(400);
  check('the Level is spread at the engine', await engine(['tracks', 'pad', 'level']), (v) => v && typeof v === 'object' && v.max > v.min);
  check('the sampling bay appears, inherited, on Every bar', await bay('left'), { shown: true, token: 'bar', inherited: 'true' });
  check('the fourth bay stays hidden on a continuous shape', (await bay('right'))?.shown, false);
  const box = await bayBox('left');
  check('the bay is at least 10px across', box.w >= 10, true);
  // Layout: a screenshot cannot tell 1px apart from 1px overlapped, so the
  // bay's rect is measured against its own dial and every caption in the row.
  check('the bay paints inside its own dial and over no caption', await page.evaluate((sel) => {
    const knob = document.querySelector(sel);
    const b = knob.querySelector('.knob-bay-left').getBoundingClientRect();
    const k = knob.getBoundingClientRect();
    const out = [];
    if (b.left < k.left - 0.5 || b.right > k.right + 0.5 || b.top < k.top - 0.5) out.push('outside its dial');
    const row = knob.closest('.track-row') || document;
    for (const el of row.querySelectorAll('.knob-label, .knob-value, label, button:not(.knob-value)')) {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      const ix = Math.min(b.right, r.right) - Math.max(b.left, r.left);
      const iy = Math.min(b.bottom, r.bottom) - Math.max(b.top, r.top);
      if (ix > 0.5 && iy > 0.5) out.push(`overlaps ${el.className || el.tagName}`);
    }
    return out;
  }, LEVEL), []);

  // Drag it up one position.
  await page.mouse.move(box.x, box.y);
  await page.mouse.down();
  for (let dy = 4; dy <= 20; dy += 4) await page.mouse.move(box.x, box.y - dy);
  await page.mouse.up();
  await page.waitForTimeout(400);
  check('a drag up turns it to Every chord, drawn bright', await bay('left'), { shown: true, token: 'chord', inherited: 'false' });
  check('…and the ENGINE samples the pad Level per chord', await engine(['sampling']), { 'pad:level': 'chord' });
  check('the big dial kept its span', await engine(['tracks', 'pad', 'level']), (v) => v && typeof v === 'object' && v.max > v.min);
  await page.waitForTimeout(500);
  check('saved on this device', await page.evaluate(() => {
    try { return JSON.parse(localStorage.getItem('ambi4:generator') || '{}').sampling ?? null; } catch { return null; }
  }), { 'pad:level': 'chord' });

  // Shared: the link carries it, stamped, and a fresh page plays it.
  await page.evaluate(() => {
    window.__copied = null;
    navigator.clipboard.writeText = (text) => { window.__copied = text; return Promise.resolve(); };
  });
  await page.evaluate(() => (typeof window.__ambi4FoldMore === 'function' ? window.__ambi4FoldMore('#preset-share') : null))
    .then((more) => (more ? page.click(more) : null)).catch(() => {});
  await page.waitForTimeout(150);
  await page.click('#preset-share');
  await page.waitForTimeout(700);
  const link = await page.evaluate(() => window.__copied);
  check('Share produced a link', typeof link === 'string' && link.includes('#p='), true);
  if (typeof link === 'string' && link.includes('#p=')) {
    const payload = await decode(page, link);
    check('the link is stamped for a build that knows sampling', payload && payload.v, (v) => v >= 2);
    const local = await page.evaluate((u) => location.origin + location.pathname + new URL(u).hash, link);
    await page.goto('about:blank');
    await page.goto(local);
    await page.waitForTimeout(2500);
    check('a fresh page opening the link samples per chord at its ENGINE', await engine(['sampling']), { 'pad:level': 'chord' });
    await page.goto('about:blank');
    await page.goto(home);
    await page.waitForTimeout(2500);
    await page.click('#tab-advanced');
    await page.waitForTimeout(500);
    check('the stored setup still has it after the link visit', await engine(['sampling']), { 'pad:level': 'chord' });
  }

  // Every note is refused, out loud.
  await page.evaluate((sel) => document.querySelector(`${sel} .knob-bay-left`).focus(), LEVEL);
  await page.keyboard.press('ArrowDown'); // chord -> bar
  await page.keyboard.press('ArrowDown'); // bar -> note: refused
  await page.waitForTimeout(250);
  check('Every note is refused and stays on Every bar', await bay('left'), { shown: true, token: 'bar', inherited: 'true' });
  check('…and says why under the dials', await page.evaluate(() => document.getElementById('dial-confirm')?.textContent || ''), (t) => /not built yet/i.test(t));
  check('turning back to Every bar IS inheriting (bar is never stored)', await engine(['sampling']), {});

  // A tap hands an explicit setting back to inherit.
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp'); // section
  await page.waitForTimeout(200);
  check('the keyboard turns it to Every section', await engine(['sampling']), { 'pad:level': 'section' });
  const box2 = await bayBox('left');
  await page.mouse.click(box2.x, box2.y);
  await page.waitForTimeout(300);
  check('a tap hands it back to inherit, drawn dim', await bay('left'), { shown: true, token: 'bar', inherited: 'true' });
  check('…and the ENGINE inherits (no override)', await engine(['sampling']), {});
  check('the tap left the big dial alone', await engine(['tracks', 'pad', 'level']), (v) => v && typeof v === 'object' && v.max > v.min);

  // The fourth bay: only on a Step (hold) track.
  await page.evaluate(() => {
    const row = document.querySelector('.track-row[data-track="pad"]');
    row?.querySelector('.voice-edit-toggle')?.click();
  });
  await page.waitForTimeout(600);
  await page.evaluate(() => {
    const select = document.querySelector('#voice-editor-pad .drift-shape select') || document.querySelector('.drift-shape select');
    select.value = 'step';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await page.waitForTimeout(300);
  check('the fourth bay appears on a Step (hold) track', await bay('right'), { shown: true, token: 'absolute', inherited: 'true' });
  await page.evaluate((sel) => document.querySelector(`${sel} .knob-bay-right`).focus(), LEVEL);
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await page.waitForTimeout(250);
  check('two turns up is Walk up', await bay('right'), { shown: true, token: 'up', inherited: 'false' });
  check('…and the step rule reaches the ENGINE', await engine(['stepRule']), { 'pad:level': 'up' });
  // Set a sampling too, so the preset load below has both maps to clear.
  await page.evaluate((sel) => document.querySelector(`${sel} .knob-bay-left`).focus(), LEVEL);
  await page.keyboard.press('ArrowUp');
  await page.waitForTimeout(200);
  await page.evaluate(() => {
    const select = document.querySelector('#voice-editor-pad .drift-shape select') || document.querySelector('.drift-shape select');
    select.value = 'drift';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await page.waitForTimeout(300);
  check('back on Drift the fourth bay hides again', (await bay('right'))?.shown, false);
  check('…its rule is kept (the setting outlives the shape)', await engine(['stepRule']), { 'pad:level': 'up' });

  // A factory preset says both maps out loud.
  await page.click('#tab-simple');
  await page.waitForTimeout(300);
  const loaded = await page.evaluate(() => {
    const c = document.querySelector('#factory-preset-row .factory-preset');
    if (!c) return false;
    c.scrollIntoView({ block: 'center' });
    c.click();
    return true;
  });
  check('a factory preset was loaded', loaded, true);
  await page.waitForTimeout(1200);
  check('the preset cleared the sampling map at the ENGINE', await engine(['sampling']), {});
  check('…and the step-rule map', await engine(['stepRule']), {});

  check('no page errors', errors, []);
  const failed = results.filter((r) => !r.ok);
  if (failed.length) {
    throw new Error(
      'sampling-bay-drive: ' + failed.length + ' failed\n' +
      failed.map((r) => `  ✗ ${r.name}\n      got  ${JSON.stringify(r.got)}\n      want ${JSON.stringify(r.want)}`).join('\n'),
    );
  }
  return { passed: results.length };
}
