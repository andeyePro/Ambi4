/**
 * Two real tabs, and the everything file, in a browser:
 *   npm run build && .vibe/measure.sh local drive tests/keep-work-drive.mjs
 *
 *   1. a preset saved in one tab is listed in the other without a reload, and
 *      one saved in each is stored from both;
 *   2. a deleted preset comes back with the note's own Undo;
 *   3. Save or share → more is on screen at 1280 and 390, the file downloads,
 *      and opening it adds back what was deleted.
 *
 * tests/keep-work-page.mjs holds the same in jsdom; this is the real storage
 * event, download and file chooser.
 */
export default async function drive(page) {
  const results = [];
  const check = (name, got, want) => {
    const ok = typeof want === 'function' ? want(got) : JSON.stringify(got) === JSON.stringify(want);
    results.push({ name, ok, got });
  };
  const listed = (p) => p.evaluate(() => [...document.querySelectorAll('#preset-load option')].slice(1).map((o) => o.textContent));
  const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem('ambi4:presets') || '[]').map((p) => p.name));
  const save = async (p, name) => {
    await p.evaluate((n) => {
      document.getElementById('preset-name').value = n;
      document.getElementById('preset-save').click();
    }, name);
    await p.waitForTimeout(400);
  };
  await save(page, 'First tab');
  await page.click('#consent-slot button:has-text("Save on this device")').catch(() => {});
  await page.waitForTimeout(400);

  // The bridge opens its page with browser.newPage(), whose context refuses a
  // second one: window.open is the same thing a person does.
  const [other] = await Promise.all([page.waitForEvent('popup'), page.evaluate(() => { window.open('about:blank'); })]);
  await other.goto(page.url(), { waitUntil: 'load' });
  await other.waitForFunction(() => window.__ambi4Engine && !document.getElementById('generator-app').hidden);
  await save(other, 'Second tab');
  await page.waitForTimeout(400);
  check("the other tab's preset is listed here", await listed(page), ['First tab', 'Second tab']);
  await save(page, 'First again');
  check('nothing was taken away', await stored(), ['First tab', 'Second tab', 'First again']);
  await other.close();

  const drop = () => page.evaluate(() => {
    document.getElementById('preset-load').value = '1';
    document.getElementById('preset-delete').click();
  });
  await drop();
  check('deleted', await stored(), ['First tab', 'First again']);
  await page.evaluate(() => document.querySelector('#dial-confirm .note-undo')?.click());
  check('Undo in the note brings it back', await stored(), ['First tab', 'Second tab', 'First again']);

  for (const [w, h] of [[1280, 800], [390, 844]]) {
    await page.setViewportSize({ width: w, height: h });
    await page.waitForTimeout(300);
    await page.click('#keep-open');
    if (await page.evaluate(() => document.getElementById('keep-more-box').hidden)) await page.click('#keep-more');
    const spill = await page.evaluate(() => {
      const box = document.getElementById('keep-panel').getBoundingClientRect();
      return [box.left < 0, box.right > document.documentElement.clientWidth, document.documentElement.scrollWidth > document.documentElement.clientWidth];
    });
    check(`${w}: the panel is on screen with more open`, spill, [false, false, false]);
    if (w === 1280) await page.keyboard.press('Escape');
  }
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#keep-copy-out')]);
  check('the file is named', download.suggestedFilename(), (n) => /^ambi4-everything-\d{4}-\d\d-\d\d\.json$/.test(n));
  await drop();
  await page.setInputFiles('#keep-copy-file', await download.path());
  await page.waitForTimeout(500);
  check('opening it adds back only what was deleted', (await stored()).sort(), ['First again', 'First tab', 'Second tab']);
  check('and says so', await page.textContent('#keep-status'), (t) => /^Added 1 preset\. 2 were here already\./.test(t));
  const failed = results.filter((r) => !r.ok);
  if (failed.length) throw new Error(`keep-work-drive: ${failed.length} failed\n${failed.map((r) => `  ✗ ${r.name}\n      got ${JSON.stringify(r.got)}`).join('\n')}`);
  return { passed: results.length };
}
