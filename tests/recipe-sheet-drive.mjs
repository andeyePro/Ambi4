/**
 * The Recipe sheet in a real browser: a press on a line has to bring its
 * control on screen, focused, which jsdom (tests/recipe-sheet-page.mjs, every
 * line) cannot see.
 *
 *   npm run build && .vibe/measure.sh local drive tests/recipe-sheet-drive.mjs
 */
export default async function drive(page) {
  const results = [];
  const check = (name, got, ok) => results.push({ name, ok: Boolean(ok), got });
  await page.click('#consent-slot button:has-text("Save on this device")').catch(() => {});
  await page.selectOption('#genre-select', 'g:synthwave');
  await page.waitForFunction(() => window.__ambi4Engine?.getParams().genre === 'synthwave');
  await page.click('#toggle-play');
  await page.waitForFunction(() => window.__ambi4Engine.running, null, { timeout: 10000 }).catch(() => {});
  const open = async () => {
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.click('#recipe-toggle');
    await page.waitForSelector('#recipe-sheet:not([hidden]) .recipe-line');
  };
  await open();
  const sheet = await page.evaluate(() => {
    const el = document.getElementById('recipe-sheet');
    const r = el.getBoundingClientRect();
    return {
      title: document.getElementById('recipe-title').textContent,
      inside: r.left >= 0 && r.right <= window.innerWidth,
      sideways: el.scrollWidth - el.clientWidth,
      shown: [...el.querySelectorAll('.recipe-line')].filter((n) => n.getClientRects().length).length,
      all: el.querySelectorAll('.recipe-line').length,
    };
  });
  check('it names the genre playing', sheet.title, sheet.title === 'Recipe: Synthdrive');
  check('it fits the window', sheet, sheet.inside && sheet.sideways <= 0);
  check('what plays shows first, the rest behind more', sheet, sheet.shown > 15 && sheet.shown < sheet.all / 2);

  // One line of every kind of control, folded ones through their more.
  const wanted = [
    ['Piece', 'Tempo'], ['Piece', 'Reverb tail'], ['Piece', 'Time signature'], ['Chords', 'Chords'], ['Chords', 'Voicing pool'],
    ['Bass', 'Voice'], ['Bass', 'Level'], ['Bass', 'Joins at'], ['Bass', 'Groove pool'], ['Bass', 'Filter Cutoff'],
    ['Pad', 'Glide'], ['Arp', 'Gate'], ['Melody', 'Motif chance'], ['Percussion', 'Envelope Decay'], ['Percussion', 'steps'],
  ];
  for (const [section, label] of wanted) {
    if (await page.locator('#recipe-sheet').isHidden()) {
      if (!(await page.locator('#genre-rules').isHidden())) await page.keyboard.press('Escape');
      await open();
    }
    const id = await page.evaluate(([s, l]) => {
      const found = window.__ambi4Recipe().find((x) => x.title === s);
      return (found.lines.find((x) => x.label === l) || found.lines.find((x) => x.label.endsWith(l)))?.id;
    }, [section, label]);
    if (!id) { check(`${section} ${label}`, 'no such line', false); continue; }
    const row = page.locator(`.recipe-line[data-recipe="${id}"]`);
    if (await row.isHidden()) await page.click(`#recipe-sheet .rule-more[aria-controls="recipe-more-${id.replace(/-\d+$/, '')}"]`);
    await row.click();
    await page.waitForFunction(() => (document.activeElement?.closest('.knob') || document.activeElement)?.classList.contains('voice-picker-flash'), null, { timeout: 8000 }).catch(() => {});
    await page.waitForTimeout(150);
    const at = await page.evaluate(() => {
      const el = document.activeElement.closest('.knob') || document.activeElement; // a dial's slider holds the focus
      const r = el.getBoundingClientRect();
      const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return {
        el: `${el.tagName}#${el.id}.${el.className}`.slice(0, 80),
        label: el.querySelector?.('.knob-label')?.textContent || el.getAttribute('aria-label') || el.id,
        flashed: el.classList.contains('voice-picker-flash'),
        onScreen: r.width > 0 && r.top >= 0 && r.bottom <= window.innerHeight && r.left >= -1 && r.right <= window.innerWidth + 1,
        reachable: Boolean(top && (el.contains(top) || top.contains(el))),
        sheetShut: document.getElementById('recipe-sheet').hidden,
      };
    });
    check(`${section} ${label} lands on its control`, at, at.flashed && at.onScreen && at.reachable && at.sheetShut);
  }
  const failed = results.filter((r) => !r.ok);
  if (failed.length) throw new Error(`recipe-sheet-drive: ${failed.length} of ${results.length} failed\n${JSON.stringify(failed, null, 1)}`);
  return { passed: results.length };
}
