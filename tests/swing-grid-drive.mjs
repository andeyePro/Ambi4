/**
 * The step grid drawn where it plays, and a status line that moves nothing.
 *
 *   npm run build && .vibe/measure.sh local drive tests/swing-grid-drive.mjs
 *
 * In a real layout: at a hard swing each step's left edge sits at the time the
 * engine plays it (within a few px: the gaps are even), its pitch and chance
 * rows line up under it, and at Swing 0 the columns are even again. And the
 * Create status line (open question 17): "Chords written" appearing leaves
 * Musical typing exactly where it was.
 */
export default async function drive(page) {
  const results = [];
  const check = (name, ok, got) => results.push({ name, ok: Boolean(ok), got });
  await page.click('#consent-slot button:has-text("Save on this device")').catch(() => {});
  await page.evaluate(() => {
    const sel = document.getElementById('genre-select');
    sel.value = 'g:synthwave';
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    const metre = document.getElementById('timeSignature');
    metre.value = '4/4';
    metre.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await page.click('#tab-advanced');
  await page.evaluate(() => document.getElementById('voice-edit-toggle-bass').click());
  await page.waitForSelector('#voice-editor-bass .seq-cell');
  const rows = () => page.evaluate(() => {
    const lane = document.querySelector('#voice-editor-bass .seq-cell').parentElement;
    const left = (el) => el.getBoundingClientRect().left;
    const cells = [...lane.querySelectorAll('.seq-cell')];
    const probs = [...document.querySelectorAll('#voice-editor-bass .seq-prob')].slice(0, cells.length);
    const box = lane.getBoundingClientRect();
    const right = cells.at(-1).getBoundingClientRect().right;
    return {
      at: cells.map((c) => (left(c) - box.left) / (right - box.left + 3)),
      least: Math.min(...cells.map((c) => c.getBoundingClientRect().width)),
      probOff: Math.max(...cells.map((c, i) => Math.abs(left(c) - left(probs[i])))),
      width: right - box.left,
    };
  });
  const swing = async (name) => {
    await page.evaluate(() => {
      const k = document.querySelector('#swing-dial .knob');
      k.scrollIntoView({ block: 'center' });
      k.focus();
    });
    await page.keyboard.press(name);
    await page.waitForTimeout(250);
    return page.evaluate(() => { const s = window.__ambi4Engine.getParams().swing; return typeof s === 'number' ? s : (s.min + s.max) / 2; });
  };
  const fold = await page.evaluate(() => window.__ambi4FoldMore?.('#swing-dial'));
  if (fold) await page.click(fold);
  await swing('Home');
  const straight = await rows();
  check('straight: even columns', straight.at.every((x, i) => Math.abs(x - i / 16) * straight.width < 2), straight);
  const amount = await swing('Shift+End');
  check('Swing moved at the engine', amount > 0.4, amount);
  const swung = await rows();
  const split = 0.5 * (1 + amount * 0.5);
  const law = (i) => Math.floor(i / 4) + [0, split / 2, split, split + (1 - split) / 2][i % 4];
  const worst = Math.max(...swung.at.map((x, i) => Math.abs(x - law(i) / 4) * swung.width));
  check('swung: every step starts where it plays, within 6 px', worst < 6, { worst, amount, ...swung });
  check('no column under 22 px', swung.least >= 21.5, swung.least);
  check('the chance bars line up under their steps', swung.probOff < 1, swung.probOff);

  await page.click('#play-along-open');
  await page.waitForTimeout(200);
  await page.selectOption('#create-write', 'chords');
  await page.waitForTimeout(150);
  const typing = () => page.evaluate(() => document.getElementById('play-along-section-title').getBoundingClientRect().top - document.getElementById('compose-chords-text').getBoundingClientRect().top);
  const before = await typing();
  await page.fill('#compose-chords-text', 'i iv v i');
  await page.click('#compose-chords-write');
  await page.waitForTimeout(300);
  const said = await page.evaluate(() => document.getElementById('guided-tip').textContent);
  check('the status line spoke', /Chords written/.test(said), said);
  const after = await typing();
  check('and Musical typing did not move', Math.abs(after - before) < 1, { before, after });

  const failed = results.filter((r) => !r.ok);
  if (failed.length) {
    throw new Error(`swing-grid-drive: ${failed.length} failed\n${failed.map((r) => `  ✗ ${r.name}\n      got ${JSON.stringify(r.got)}`).join('\n')}`);
  }
  return { passed: results.length };
}
