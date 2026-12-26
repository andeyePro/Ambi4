/**
 * Patching on a real page: what moves each spread.
 *
 *   npm run build && .vibe/measure.sh local drive tests/patching-drive.mjs
 *
 * The "What moves each spread" list sits behind the "more" an editor already
 * has (and Advanced Sound's, for the piece-wide dials). This meets it the way a
 * person would, and asserts the ENGINE every time (a control drawing a value
 * the engine never got is the failure this project has had twice):
 *
 *   - nothing on the surface: no list shows before "more" is pressed, and a
 *     dial holding one value has no row;
 *   - a spread dial has one, on its own drift; picking Complexity connects it,
 *     and the sounding Level lands where the Complexity dial stands;
 *   - a choice that would drive a dial from itself is offered greyed, in words;
 *   - LFO 1 brings its length dial and takes it away again;
 *   - the connection is saved, shared (dotted, stamped 6) and opens elsewhere;
 *   - removing the track that owned the source says which dial it freed, and
 *     undo brings both back;
 *   - a genre picked afterwards clears the engine's connections;
 *   - the Recipe sheet names the connection, and its line opens its row;
 *   - piece-wide spreads have the same list; nothing in either paints past its box.
 */

const decode = (link) => JSON.parse(Buffer.from(link.slice(link.indexOf('#p=') + 3), 'base64url').toString('utf8'));

export default async function drive(page) {
  const results = [];
  const check = (name, got, want) => {
    const ok = typeof want === 'function' ? Boolean(want(got)) : JSON.stringify(got) === JSON.stringify(want);
    results.push({ name, ok, got, want: typeof want === 'function' ? '(predicate)' : want });
  };
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e && e.message ? e.message : e}`));
  const home = await page.evaluate(() => location.origin + location.pathname);

  const routing = () => page.evaluate(() => window.__ambi4Engine.getParams().routing);
  const LEVEL = (t) => `.track-row[data-track="${t}"] .level-knob .knob`;
  const type = async (sel, text) => {
    await page.evaluate((s) => {
      const v = document.querySelector(`${s} .knob-value`);
      v.scrollIntoView({ block: 'center' });
      v.click();
    }, sel);
    // The box opens with its text selected. Ctrl+A would undo that on a Mac,
    // where it means "start of the line", and "30-70" became "30-7050".
    await page.keyboard.type(text);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(450);
  };
  const row = (address) => page.evaluate((a) => {
    const el = [...document.querySelectorAll('.patch-row')].find((r) => r.dataset.address === a && r.getClientRects().length);
    if (!el) return null;
    const s = el.querySelector('select');
    return { value: s.value, text: s.selectedOptions[0]?.textContent, note: el.querySelector('.patch-note')?.textContent || '' };
  }, address);
  const pick = async (address, value) => {
    const sel = `.patch-row[data-address="${address}"] select`;
    await page.locator(sel).scrollIntoViewIfNeeded();
    await page.locator(sel).focus();
    await page.selectOption(sel, value);
    await page.waitForTimeout(400);
  };
  const editor = async (track) => {
    await page.evaluate((t) => {
      const ed = document.getElementById(`voice-editor-${t}`);
      if (ed.hidden) document.getElementById(`voice-edit-toggle-${t}`).click();
    }, track);
    await page.waitForSelector(`#ve-more-${track}`);
  };
  const more = async (track) => {
    await page.evaluate((t) => {
      const b = document.getElementById(`ve-more-${t}`);
      if (b.getAttribute('aria-expanded') !== 'true') b.click();
    }, track);
    await page.waitForTimeout(200);
  };
  const genre = async (slug) => {
    await page.selectOption('#genre-select', `g:${slug}`);
    await page.waitForFunction((g) => window.__ambi4Engine.getParams().genre === g, slug);
    await page.waitForTimeout(500);
  };

  await page.click('#consent-slot button:has-text("Save on this device")').catch(() => {});
  await page.click('#tab-advanced');
  await genre('synthwave');
  await type(LEVEL('pad'), '50');
  await editor('pad');
  check('no list on the surface: it waits behind "more"', await page.evaluate(() =>
    [...document.querySelectorAll('.patch-list')].filter((el) => el.getClientRects().length).length), 0);
  await more('pad');
  check('a dial holding one value has no row', await row('pad.level'), null);
  await type(LEVEL('pad'), '30-70');
  check('spreading it adds its row, on its own drift', await row('pad.level'), { value: '', text: 'Its own drift', note: '' });

  await pick('pad.level', 'param.@global.complexity');
  check('picking Complexity connects it at the ENGINE', await routing(), [{ source: 'param.@global.complexity', destination: 'pad.level' }]);
  check('the row reads it back, and keeps the keyboard focus', [await row('pad.level'), await page.evaluate(() =>
    document.activeElement.closest('.patch-row')?.dataset.address)],
  [{ value: 'param.@global.complexity', text: 'Complexity (Energy)', note: '' }, 'pad.level']);
  await page.waitForTimeout(400);
  check('saved on this device', await page.evaluate(() => JSON.parse(localStorage.getItem('ambi4:generator') || '{}').routing),
    [{ source: 'param.@global.complexity', destination: 'pad.level' }]);

  await page.evaluate(() => window.__ambi4Engine.setParams({ bpm: 200 }));
  await page.evaluate(() => window.__ambi4Engine.start());
  const lands = (want) => page.waitForFunction((w) =>
    Math.abs(window.__ambi4Engine.getResolved().tracks.pad.level - w) < 0.005, want, { timeout: 15000 }).then(() => true, () => false);
  await type('#complexity-dial-adv .knob', '100');
  check('Complexity at 100 puts the sounding Level at the top of its spread', await lands(0.7), true);
  await type('#complexity-dial-adv .knob', '0');
  check('…and at 0 at the bottom', await lands(0.3), true);
  await page.evaluate(() => window.__ambi4Engine.stop());

  // A loop is greyed out and says so.
  await pick('pad.level', 'param.bass.level');
  await type(LEVEL('bass'), '20-60');
  await editor('bass');
  await more('bass');
  check('a source that would go round in a loop is greyed, in words', await page.evaluate(() => {
    const o = document.querySelector('.patch-row[data-address="bass.level"] option[value="param.pad.level"]');
    return o && [o.disabled, o.textContent];
  }), [true, 'Level (would go round in a loop)']);

  // LFO 1 brings its own dial.
  await pick('bass.level', 'lfo.1');
  const lfo = '#ve-more-box-bass .patch-dial .knob';
  check('LFO 1 brings its length dial', await page.locator(lfo).count(), 1);
  await type(lfo, '8');
  check('…which sets it at the ENGINE', await page.evaluate(() => window.__ambi4Engine.getParams().lfo1), { bars: 8 });
  check('nothing in the open lists paints past its box', await page.evaluate(() => {
    const out = [];
    for (const list of document.querySelectorAll('.patch-list')) {
      const box = list.getBoundingClientRect();
      if (!box.width) continue;
      const seen = [...list.querySelectorAll('.patch-dial-name, select, .patch-note, .patch-dial .knob')].map((el) => [el, el.getBoundingClientRect()]);
      for (const [el, r] of seen) {
        if (r.left < box.left - 0.5 || r.right > box.right + 0.5) out.push(`${el.className || el.tagName} past the list`);
        if (el.scrollWidth > el.clientWidth + 1 && el.classList.contains('patch-dial-name')) out.push(`${el.textContent} overflows`);
      }
      for (let i = 0; i < seen.length; i++) for (let j = i + 1; j < seen.length; j++) {
        const [a, b] = [seen[i][1], seen[j][1]];
        if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5) out.push(`${seen[i][0].textContent.slice(0, 20)} over ${seen[j][0].textContent.slice(0, 20)}`);
      }
    }
    return out;
  }), []);
  await pick('bass.level', '');
  check('Its own drift disconnects, and the LFO dial goes with it', [await routing(), await page.locator(lfo).count()],
    [[{ source: 'param.bass.level', destination: 'pad.level' }], 0]);

  // The Recipe sheet names it, and its line opens this very row, folds and all.
  await page.evaluate(() => {
    document.getElementById('ve-more-pad')?.click();
    document.getElementById('recipe-toggle').click();
  });
  await page.waitForSelector('#recipe-lines .recipe-line');
  const line = await page.evaluate(() => {
    const el = [...document.querySelectorAll('.recipe-line')].find((l) => l.textContent.startsWith('What moves Level'));
    const words = el && [el.tagName, el.querySelector('.recipe-value').textContent];
    el?.click();
    return words;
  });
  await page.waitForTimeout(900);
  check('the Recipe sheet names the connection', line, ['BUTTON', 'Bass \u00b7 Level']);
  check('…and its line lands on the row that sets it, on screen', await page.evaluate(() => {
    const el = document.activeElement;
    return [el.closest('.patch-row')?.dataset.address, el.getClientRects().length > 0];
  }), ['pad.level', true]);

  // Shared: dotted, stamped, and playing on a fresh page.
  await page.evaluate(() => {
    window.__copied = null;
    navigator.clipboard.writeText = (text) => { window.__copied = text; return Promise.resolve(); };
    const fold = window.__ambi4FoldMore('#preset-share');
    if (fold) document.querySelector(fold).click();
    document.getElementById('preset-share').click();
  });
  await page.waitForFunction(() => window.__copied);
  const link = await page.evaluate(() => window.__copied);
  const payload = decode(link);
  check('the link carries it dotted, stamped 6', [payload.v, payload.d.routing], [6, [{ source: 'param.bass.level', destination: 'pad.level' }]]);
  await page.goto('about:blank');
  await page.goto(home + link.slice(link.indexOf('#')));
  await page.waitForFunction(() => window.__ambi4Engine && !document.getElementById('generator-app').hidden);
  await page.waitForTimeout(500);
  check('a fresh page opening it holds the connection', await routing(), [{ source: 'param.bass.level', destination: 'pad.level' }]);

  // A genre picked now must not go on being driven by the link's connection.
  await page.click('#tab-advanced');
  await genre('techno-tools');
  check('a genre picked afterwards clears it at the ENGINE', await routing(), []);

  // The source's track is removed.
  await page.evaluate(() => window.__ambi4Engine.addTrack({ label: 'Drone', family: 'melodic', voiceSet: 'pad' }));
  await page.waitForSelector('#track-remove-drone');
  await type(LEVEL('pad'), '30-70');
  await editor('pad');
  await more('pad');
  await pick('pad.level', 'param.drone.level');
  check('a track of your own can be a source', await routing(), [{ source: 'param.drone.level', destination: 'pad.level' }]);
  await page.waitForTimeout(700); // its own undo step
  await page.click('#track-remove-drone');
  await page.waitForTimeout(900);
  check('removing the track disconnects it at the ENGINE', await routing(), []);
  check('…says which dial it freed', await page.evaluate(() => document.getElementById('dial-confirm')?.textContent),
    (t) => /Drone was moving Pad . Level: it drifts on its own again/.test(t || ''));
  await editor('pad'); // pressing the other row's button folded it away
  await more('pad');
  check('…and the row reads its own drift', (await row('pad.level'))?.value, '');
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(900);
  check('undo brings the track and the connection back', await routing(), [{ source: 'param.drone.level', destination: 'pad.level' }]);

  // The piece-wide dials: the same list, behind Sound's own more.
  const fold = await page.evaluate(() => window.__ambi4FoldMore('#adv-patching'));
  if (fold) await page.click(fold);
  check('no piece-wide list while no piece-wide dial is spread', await page.evaluate(() =>
    document.querySelector('#adv-patching .patch-list')?.hidden), true);
  await type('#complexity-dial-adv .knob', '30-60');
  await pick('@global.complexity', 'macro.1');
  check('a piece-wide spread takes a source the same way', await routing(), (r) => r.some((e) => e.source === 'macro.1' && e.destination === '@global.complexity'));

  check('no page errors', errors, []);
  const failed = results.filter((r) => !r.ok);
  if (failed.length) {
    throw new Error(
      'patching-drive: ' + failed.length + ' failed\n' +
      failed.map((r) => `  ✗ ${r.name}\n      got  ${JSON.stringify(r.got)}\n      want ${JSON.stringify(r.want)}`).join('\n'),
    );
  }
  return { passed: results.length };
}
