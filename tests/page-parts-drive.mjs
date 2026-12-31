/**
 * The parts fetched after the page is usable, in a real browser with a bad
 * connection.
 *
 *   npm run build && .vibe/measure.sh local drive tests/page-parts-drive.mjs
 *
 * tests/page-parts-page.mjs holds the words and the retry in jsdom, where Node
 * does the importing. What only a browser can show is whether it asks again at
 * all: some remember a module they failed to fetch for the life of the page.
 */
export default async function drive(page) {
  const results = [];
  const check = (name, ok, got = ok) => results.push({ name, ok: Boolean(ok), got, want: true });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));

  const home = await page.evaluate(() => location.origin + location.pathname);
  const PARTS = /\/_astro\/(track-editor|genre-rules|create-doors|recipe-view|tour-text)\./;
  let down = true;
  await page.route(PARTS, (route) => (down ? route.abort() : route.continue()));
  await page.goto('about:blank');
  await page.goto(home, { waitUntil: 'load' });
  // Every background fetch has been tried, and has failed.
  await page.waitForSelector('#generator-app[data-parts="ready"]', { timeout: 60000 });
  await page.click('#consent-slot button:has-text("No thanks")', { timeout: 3000 }).catch(() => {});
  check('a background failure is not announced', await page.locator('.part-note').count() === 0);

  await page.click('#toggle-play');
  await page.waitForFunction(() => window.__ambi4Engine.running, undefined, { timeout: 15000 }).catch(() => {});
  check('Play works without any of them', await page.evaluate(() => window.__ambi4Engine.running));
  await page.click('#toggle-play');

  const door = async (name, open, host, built) => {
    down = true;
    await open();
    const again = page.locator(`${host} .part-note button`);
    await again.waitFor({ timeout: 15000 }).catch(() => {});
    check(`${name}: a failed fetch says so`, await again.count() === 1);
    down = false;
    await again.click({ timeout: 5000 }).catch(() => {});
    check(`${name}: Try again opens it`, await page.locator(built).first().waitFor({ timeout: 20000 }).then(() => true, () => false));
  };
  await door('the tour', () => page.click('#tutorial-toggle'), '#tutorial-panel', '#tutorial-panel:has-text("Press Play")');
  await page.click('#tutorial-close');
  await door('Rules', () => page.click('#genre-rules-toggle'), '#genre-rules', '#genre-rules .rules-dial .knob');
  await page.click('#genre-rules-toggle');
  await page.click('[role="tab"]:has-text("Advanced")');
  await door('Edit', () => page.click('#voice-edit-toggle-pad'), '#voice-editor-pad', '#voice-editor-pad .knob-cell[data-field] .knob');
  check('no page errors', !errors.length, errors);
  const failed = results.filter((r) => !r.ok);
  if (failed.length) throw new Error(`page-parts-drive: ${failed.length} failed\n${failed.map((r) => `  ✗ ${r.name}: ${JSON.stringify(r.got)}`).join('\n')}`);
  return { passed: results.length };
}
