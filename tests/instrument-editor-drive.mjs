/**
 * The modelled instruments' editors, laid out and turned in a browser:
 *
 *   npm run build && .vibe/measure.sh local drive tests/instrument-editor-drive.mjs
 *
 * Each voice arrives on the melody by a link (the Electric guitar is retired,
 * and no picker has it), at a phone's width and a desktop's: every
 * dial of its section is there under a name, no two dials touch, nothing runs
 * past the edge, and a dial moved by its key moves the ENGINE's value, not only
 * its readout.
 */
export default async function drive(page) {
  const url = page.url();
  const problems = [];
  const seen = {};
  for (const [width, height] of [[390, 844], [1280, 900]]) {
    for (const [voice, section, first] of [['epiano', 'tine', 'bark'], ['drawbar', 'organ', 'bar4'], ['electric', 'electric', 'drive']]) {
      // A boot each: leaving a voice just edited asks a question first.
      await page.goto('about:blank');
      await page.setViewportSize({ width, height });
      const link = Buffer.from(JSON.stringify({ o: { kind: 'genre', id: 'synthwave', seed: 5 }, d: { tracks: { melody: { voice } } }, v: 1 })).toString('base64url');
      await page.goto(`${url.split('#')[0]}#p=${link}`, { waitUntil: 'networkidle' });
      await page.waitForSelector('#generator-app[data-parts="ready"]', { timeout: 20000 });
      await page.click('#consent-slot button:has-text("No thanks")', { timeout: 3000 }).catch(() => {});
      await page.click('#tab-advanced');
      await page.evaluate(() => {
        const editor = document.getElementById('voice-editor-melody');
        if (!editor || editor.hidden) document.getElementById('voice-edit-toggle-melody').click();
      });
      const field = `${section}.${first}`;
      const found = await page.waitForSelector(`#voice-editor-melody .knob-cell[data-field="${field}"]`, { timeout: 8000 }).then(() => true, () => false);
      if (!found) { problems.push(`${width}: ${voice} drew no ${field}`); continue; }
      await page.waitForTimeout(400);
      const laid = await page.evaluate((s) => {
        const cells = [...document.querySelectorAll(`#voice-editor-melody .knob-cell[data-field^="${s}."]`)];
        const box = cells.map((c) => c.getBoundingClientRect());
        const hits = [];
        box.forEach((a, i) => box.forEach((b, j) => {
          if (j > i && Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5) hits.push(`${cells[i].dataset.field}/${cells[j].dataset.field}`);
        }));
        const labels = cells.map((c) => { const l = c.querySelector('.knob-label'); return { name: l ? l.textContent : '', wide: l ? l.scrollWidth - c.clientWidth : 0 }; });
        return { n: cells.length, hits, unnamed: labels.filter((l) => !l.name).length, over: labels.filter((l) => l.wide > 1).map((l) => l.name), past: box.filter((b) => b.right > innerWidth || b.left < 0).length };
      }, section);
      if (laid.hits.length || laid.unnamed || laid.over.length || laid.past) problems.push(`${width}: ${voice} ${JSON.stringify(laid)}`);
      const stored = () => page.evaluate(([v, s, k]) => window.__ambi4Engine.getParams().patches?.melody?.[v]?.[s]?.[k] ?? null, [voice, section, first]);
      const before = await stored();
      const dial = page.locator(`#voice-editor-melody .knob-cell[data-field="${field}"] .knob-dial`);
      await dial.evaluate((el) => el.scrollIntoView({ block: 'center' }));
      await dial.focus();
      for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowUp');
      await page.waitForTimeout(300);
      const after = await stored();
      if (typeof after !== 'number' || after === before) problems.push(`${width}: ${voice} ${field} ${before} then ${after} in the engine`);
      seen[`${voice}@${width}`] = { dials: laid.n, before, after };
    }
  }
  if (problems.length) throw new Error(`instrument-editor:\n  ${problems.join('\n  ')}`);
  return seen;
}
