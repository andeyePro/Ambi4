/**
 * Rules puts its dials side by side: every group of dials that fits on one
 * line is on one line, at a desktop and a phone width, and nothing pokes out
 * of the panel. On 27.0 beta 6 every dial had a line to itself and the panel
 * was 5,676 px tall at 1280 wide.
 */
export default async function drive(page) {
  const results = [];
  const check = (name, got, ok, want) => results.push({ name, ok: Boolean(ok), got, want });
  await page.click('#consent-slot button:has-text("No thanks")').catch(() => {});
  await page.selectOption('#genre-select', 'g:synthwave');
  await page.waitForFunction(() => window.__ambi4Engine?.getParams().genre === 'synthwave');
  await page.click('#genre-rules-toggle');
  await page.waitForSelector('#genre-rules:not([hidden]) .rules-lineup-row');
  for (const [width, height, most] of [[1280, 900, 3400], [1000, 800, 3400], [700, 800, 4200], [390, 844, 5200]]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(400);
    const got = await page.evaluate(() => {
      const panel = document.getElementById('genre-rules');
      const edge = panel.getBoundingClientRect();
      const groups = new Map();
      for (const dial of panel.querySelectorAll('.rules-dial')) {
        if (!dial.offsetParent) continue;
        const key = dial.parentElement;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(dial.getBoundingClientRect());
      }
      const lines = [...groups.values()].map((boxes) => ({ dials: boxes.length, lines: new Set(boxes.map((b) => Math.round(b.top))).size }));
      const out = [...panel.querySelectorAll('.knob-value, .rules-voices > *')].filter((el) => {
        const b = el.getBoundingClientRect();
        return b.width && (b.left < edge.left || b.right > edge.right);
      }).length;
      const foot = document.getElementById('genre-rules-apply').getBoundingClientRect();
      const onScreen = edge.left >= 0 && edge.right <= document.documentElement.clientWidth && foot.left >= 0 && foot.right <= document.documentElement.clientWidth;
      return { height: panel.scrollHeight, lines, out, sideways: panel.scrollWidth - panel.clientWidth, onScreen, at: [Math.round(edge.left), Math.round(edge.right), document.documentElement.clientWidth] };
    });
    const stacked = got.lines.filter((g) => g.lines > Math.ceil(g.dials / 4));
    check(`${width}: dials sit side by side`, JSON.stringify(got.lines), got.lines.length >= 8 && !stacked.length, 'no more lines than four dials to a line needs');
    check(`${width}: the panel is short`, got.height, got.height <= most, `<= ${most}`);
    check(`${width}: the panel and its foot are on the screen`, got.at.join(' '), got.onScreen, 'inside the window');
    check(`${width}: nothing pokes out`, `${got.out} outside, ${got.sideways} px sideways`, got.out === 0 && got.sideways <= 0, 'none');
  }
  return { results };
}
