/**
 * The last of a spread's rules a person could not reach, on a real page.
 *
 *   npm run build && .vibe/measure.sh local drive tests/spread-controls-drive.mjs
 *
 * Every piece can be rebuilt by hand, so what a link could carry has a control,
 * and every check reads the ENGINE:
 *
 *   - Never, on the tiny dial: the pad's Level stands still while it plays, and
 *     it is refused, in words, while something else moves the spread;
 *   - Variation's tiny dial sets every track; a kit sound's tab has its own;
 *   - Spread length and Path, behind the editor's "more", only where they do
 *     something, and a share link carries both;
 *   - Swing on Texture, not on Pad;
 *   - the arp's steps keep their beats when its Rate changes;
 *   - nothing in the list paints past its box or over its neighbour.
 */
export default async function drive(page) {
  const results = [];
  const check = (name, got, want) => {
    const ok = typeof want === 'function' ? Boolean(want(got)) : JSON.stringify(got) === JSON.stringify(want);
    results.push({ name, ok, got, want: typeof want === 'function' ? '(predicate)' : want });
  };
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e && e.message ? e.message : e}`));
  const home = await page.evaluate(() => location.origin + location.pathname);
  const params = () => page.evaluate(() => JSON.parse(JSON.stringify(window.__ambi4Engine.getParams())));
  const LEVEL = '.track-row[data-track="pad"] .level-knob .knob';
  const type = async (sel, text) => {
    await page.evaluate((s) => {
      const v = document.querySelector(`${s} .knob-value`);
      v.scrollIntoView({ block: 'center' });
      v.click();
    }, sel);
    await page.keyboard.type(text);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(450);
  };
  const turn = async (sel, ...keys) => {
    await page.evaluate((s) => document.querySelector(`${s} .knob-bay-left`).focus(), sel);
    for (const key of keys) await page.keyboard.press(key);
    await page.waitForTimeout(350);
    return page.evaluate((s) => document.querySelector(`${s} .knob-bay-left`).getAttribute('aria-valuetext'), sel);
  };
  const open = async (track, more = true) => {
    await page.evaluate((t) => {
      if (document.getElementById(`voice-editor-${t}`).hidden) document.getElementById(`voice-edit-toggle-${t}`).click();
    }, track);
    await page.waitForSelector(`#ve-more-${track}`);
    if (!more) return;
    await page.evaluate((t) => {
      const b = document.getElementById(`ve-more-${t}`);
      if (b.getAttribute('aria-expanded') !== 'true') b.click();
    }, track);
    await page.waitForTimeout(200);
  };
  const visible = (sel) => page.evaluate((s) => [...document.querySelectorAll(s)].filter((el) => el.getClientRects().length).length, sel);

  await page.click('#consent-slot button:has-text("Save on this device")').catch(() => {});
  await page.click('#tab-advanced');
  await page.selectOption('#genre-select', 'g:synthwave');
  await page.waitForFunction(() => window.__ambi4Engine.getParams().genre === 'synthwave');
  await page.waitForTimeout(500);

  // Never.
  await type(LEVEL, '30-70');
  check('the slowest position is Never', await turn(LEVEL, 'End'), 'Never');
  check('…and the ENGINE holds that spread', (await params()).tracks.pad.walkHold, ['level']);
  await page.evaluate(() => { window.__ambi4Engine.setParams({ bpm: 200 }); return window.__ambi4Engine.start(); });
  const stood = await page.evaluate(async () => {
    const e = window.__ambi4Engine;
    const seen = [];
    for (let i = 0; i < 24; i++) {
      await new Promise((r) => { setTimeout(r, 250); });
      const t = e.getResolved().tracks;
      seen.push(t.pad.level);
    }
    return [new Set(seen).size, seen[0] >= 0.3 && seen[0] <= 0.7];
  });
  check('five bars on, the sounding Level has not moved', stood, [1, true]);
  await page.evaluate(() => window.__ambi4Engine.stop());
  await open('pad');
  check('its row says so', await page.evaluate(() => document.querySelector('.patch-row[data-address="pad.level"] .patch-note')?.textContent || ''), (t) => /Never/.test(t));
  await page.selectOption('.patch-row[data-address="pad.level"] select', 'lfo.1');
  await page.waitForTimeout(350);
  check('a mover takes the spread over from Never', [(await params()).tracks.pad.walkHold ?? null, (await params()).routing.length], [null, 1]);
  await turn(LEVEL, 'End');
  check('Never is refused while something else moves it, in words', [(await params()).tracks.pad.walkHold ?? null,
    /Something else moves this spread/.test(await page.evaluate(() => document.getElementById('dial-confirm')?.textContent || ''))], [null, true]);
  await page.selectOption('.patch-row[data-address="pad.level"] select', '');
  await turn(LEVEL, 'Backspace');

  // Path and Spread length.
  check('no length on a plain drift, and no path number before it is asked for',
    [await visible('.patch-spread-length'), await visible('.patch-path'), await visible('.patch-path-number')], [0, 1, 0]);
  await page.selectOption('#voice-editor-pad .patch-path select', 'same');
  await page.fill('#voice-editor-pad .patch-path-number', '4821');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(300);
  check('path 4821 reaches the ENGINE', (await params()).tracks.pad.walkSeed, 4821);
  await page.selectOption('#voice-editor-pad .drift-shape select', 'step');
  await page.waitForTimeout(200);
  check('Step has a length', await visible('.patch-spread-length'), 1);
  await type('#voice-editor-pad .patch-spread-length .knob', '3');
  check('…which reaches the ENGINE', (await params()).tracks.pad.driftBars, 3);
  check('nothing in the list paints past its box or over a neighbour', await page.evaluate(() => {
    const list = document.querySelector('#voice-editor-pad .patch-list');
    const box = list.getBoundingClientRect();
    const seen = [...list.querySelectorAll('.patch-dial-name, select, input, .patch-note, .knob')].map((el) => [el, el.getBoundingClientRect()]).filter(([, r]) => r.width);
    const out = seen.filter(([, r]) => r.left < box.left - 0.5 || r.right > box.right + 0.5).map(([el]) => `${el.className || el.tagName} past the list`);
    for (let i = 0; i < seen.length; i++) for (let j = i + 1; j < seen.length; j++) {
      const [a, b] = [seen[i][1], seen[j][1]];
      if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5) out.push(`${seen[i][0].className || seen[i][0].tagName} over ${seen[j][0].className || seen[j][0].tagName}`);
    }
    return out;
  }), []);

  // Variation writes every track, and so does its tiny dial.
  await type('#randomness-dial-adv .knob', '20-60');
  check('Variation has a tiny dial', await turn('#randomness-dial-adv .knob', 'ArrowUp'), 'Every chord');
  const now = await params();
  check('…and it sets every track at the ENGINE', Object.keys(now.tracks).filter((id) => now.sampling[`${id}.randomness`] !== 'chord'), []);
  await turn('#randomness-dial-adv .knob', 'Backspace');

  // A kit sound's own tab.
  await open('percussion', false);
  await page.evaluate(() => document.getElementById('kit-kind-percussion-low').click());
  await page.waitForTimeout(300);
  const DECAY = '#voice-editor-percussion .patch-controls .knob-cell[data-field="adsr.decay"] .knob';
  await type(DECAY, '0.2-0.8');
  await turn(DECAY, 'ArrowUp');
  const kit = await params();
  check("a kit sound's own Decay moves at its own address", kit.sampling, { [`percussion.patch.${kit.tracks.percussion.voice}.kindAdsr.decay`]: 'chord' });

  // Swing on Texture, not on Pad.
  await page.evaluate(() => document.getElementById('scope-swing-per').click());
  await open('texture', false);
  check('Per instrument gives Texture a Swing dial', await visible('#voice-editor-texture .track-swing-knob'), 1);
  await type('#voice-editor-texture .track-swing-knob .knob', '10');
  check('…which reaches the ENGINE', (await params()).tracks.texture.swing, (v) => typeof v === 'number' && v > 0);
  await open('pad');
  check('…and Pad, which has no steps, none', await visible('#voice-editor-pad .track-swing-knob'), 0);

  // The arp's grid keeps its beats.
  await open('arp', false);
  await page.selectOption('#arp-rate', '1/8');
  await page.waitForTimeout(300);
  for (const i of [2, 5]) {
    await page.evaluate((n) => document.querySelectorAll('#voice-editor-arp .seq-rows [role="gridcell"]')[n].focus(), i);
    await page.keyboard.press('Enter');
  }
  await page.waitForTimeout(300);
  const beats = async () => {
    const p = await params();
    const size = { '1/8': 0.5, '1/16': 0.25 }[p.arp.rate];
    return p.tracks.arp.sequencers[0].steps.slice(0, 4 / size).flatMap((s, i) => (s.on ? [i * size] : []));
  };
  const was = await beats();
  await page.selectOption('#arp-rate', '1/16');
  await page.waitForTimeout(400);
  check('a new arp Rate leaves every step on its beat', await beats(), was);
  check('…and there was a line to keep', was.length, (n) => n > 0 && n < 8);

  // Shared.
  await page.evaluate(() => {
    window.__copied = null;
    navigator.clipboard.writeText = (text) => { window.__copied = text; return Promise.resolve(); };
    const fold = window.__ambi4FoldMore('#preset-share');
    if (fold) document.querySelector(fold).click();
    document.getElementById('preset-share').click();
  });
  await page.waitForFunction(() => window.__copied);
  const link = await page.evaluate(() => window.__copied);
  const sent = await params();
  await page.goto('about:blank');
  await page.goto(home + link.slice(link.indexOf('#')));
  await page.waitForFunction(() => window.__ambi4Engine && !document.getElementById('generator-app').hidden);
  await page.waitForTimeout(700);
  const got = await params();
  const carried = (p) => [p.tracks.pad.walkSeed, p.tracks.pad.driftBars, p.tracks.texture.swing, p.sampling];
  check('a link carries the path, the length, the swing and the tiny dials', carried(got), carried(sent));

  // Another piece leaves none of it behind.
  await page.click('#tab-advanced');
  await page.selectOption('#genre-select', 'g:techno-tools');
  // The kit sound edited above is an edited voice, so the page asks first.
  await page.waitForSelector('#leave-guard');
  await page.click('.leave-guard-move');
  await page.waitForFunction(() => window.__ambi4Engine.getParams().genre === 'techno-tools').catch(() => {});
  const next = await params();
  check('a genre picked afterwards clears them at the ENGINE', [next.tracks.pad.walkSeed ?? null, next.tracks.pad.driftBars, next.tracks.texture.swing, next.sampling], [null, 8, null, {}]);

  check('no page errors', errors, []);
  const failed = results.filter((r) => !r.ok);
  if (failed.length) {
    throw new Error(`spread-controls-drive: ${failed.length} failed\n${failed.map((r) => `  ✗ ${r.name}\n      got  ${JSON.stringify(r.got)}\n      want ${JSON.stringify(r.want)}`).join('\n')}`);
  }
  return { passed: results.length };
}
