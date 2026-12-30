/**
 * A first visitor's own genre is kept — run with:
 *   .vibe/measure.sh local drive tests/keep-genre-drive.mjs
 *
 * A link opens a blank genre with Rules open, over the question about
 * remembering things on this device. Save genre brings the question into the
 * panel; a yes there, and the genre, with a later change saved into it, is
 * still here after a reload.
 */
export default async function drive(page) {
  const base = page.url().split('#')[0].split('?')[0];
  const results = [];
  const check = (name, got, want) => results.push({ name, got, ok: JSON.stringify(got) === JSON.stringify(want) });
  for (const [width, height] of [[1280, 900], [390, 844]]) {
    const ctx = await page.context().browser().newContext({ viewport: { width, height } });
    const p = await ctx.newPage();
    const errors = [];
    p.on('pageerror', (e) => errors.push(String(e).slice(0, 200)));
    const see = () => p.evaluate(() => ({
      name: document.getElementById('genre-rules-name').value,
      mine: [...document.querySelectorAll('#genre-select optgroup')].filter((g) => g.label === 'User').flatMap((g) => [...g.children].map((o) => o.textContent)),
      bpm: window.__ambi4Engine.getParams().bpm,
    }));
    const tempo = async (n) => {
      await p.locator('#genre-rules .rules-dial[data-field="essence.bpm"] .knob-value').first().click();
      await p.locator('#genre-rules .rules-dial[data-field="essence.bpm"] .knob-value-edit').fill(`${n}-${n}`);
      await p.keyboard.press('Enter');
      await p.waitForFunction((bpm) => window.__ambi4Engine.getParams().bpm === bpm, n, { timeout: 10000 });
    };
    await p.goto(`${base}#new-genre=Ada`);
    await p.waitForSelector('#genre-rules:not([hidden]) .rules-dial', { timeout: 30000 });
    await tempo(144);
    await p.click('#genre-rules-save');
    await p.waitForTimeout(700);
    check(`${width}: Save genre brings the question into the panel`, await p.evaluate(() => document.getElementById('genre-rules').contains(document.getElementById('consent-slot'))), true);
    const pressed = await p.click('#consent-slot button:has-text("Save on this device")', { timeout: 5000 }).then(() => true, () => false);
    check(`${width}: the answer can be pressed`, pressed, true);
    if (pressed) {
      await p.waitForTimeout(400);
      check(`${width}: answered, the question is gone and Rules is still open`, await p.evaluate(() => [document.querySelectorAll('#consent-slot button').length, document.getElementById('genre-rules').contains(document.getElementById('consent-slot')), document.getElementById('genre-rules').hidden]), [0, false, false]);
      await tempo(150);
      await p.click('#genre-rules-save');
      await p.waitForTimeout(700);
      await p.goto('about:blank');
      await p.goto(base);
      await p.waitForSelector('#generator-app[data-parts="ready"]');
      await p.click('#genre-rules-toggle');
      await p.waitForSelector('#genre-rules:not([hidden]) .rules-dial');
      check(`${width}: after a reload`, await see(), { name: 'Ada', mine: ['Ada'], bpm: 150 });
    }
    check(`${width}: no page errors`, errors, []);
    await ctx.close();
  }
  const failed = results.filter((r) => !r.ok);
  if (failed.length) throw new Error('keep-genre: ' + failed.map((r) => `${r.name}: got ${JSON.stringify(r.got)}`).join('\n  '));
  return { results };
}
