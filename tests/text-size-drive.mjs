/**
 * The page at 200 % text, on a desk and on a phone.
 *
 *   npm run build && .vibe/measure.sh local drive tests/text-size-drive.mjs
 *
 * Boots a second browser whose DEFAULT FONT SIZE is 32 px instead of 16, which
 * is what "Very large" does in Chrome's settings (a root font-size set by
 * script would not move the em media queries). At 1280 and 390 wide, on
 * Simple, on Advanced with its folds open and in the pad's editor:
 *  - the text really is twice the size;
 *  - no two pieces of text are drawn over each other;
 *  - the page does not scroll sideways;
 *  - a dial still has its slider, its number and its name on screen.
 * Chromium only: the flag is Chromium's.
 */
export default async function drive(page) {
  const type = page.context().browser().browserType();
  if (type.name() !== 'chromium') return { skipped: `${type.name()} has no default-font-size flag` };
  const results = [];
  const check = (name, got, want) => results.push({ name, ok: typeof want === 'function' ? !!want(got) : JSON.stringify(got) === JSON.stringify(want), got });
  const url = page.url();
  const browser = await type.launch({ args: ['--blink-settings=defaultFontSize=32'] });

  const collisions = () => {
    const leaves = [];
    for (const el of document.querySelectorAll('body *')) {
      if (el.closest('[hidden], [aria-hidden="true"]')) continue;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || +cs.opacity === 0) continue;
      if (cs.position === 'absolute' || cs.position === 'fixed') continue;
      if ([...el.children].some((c) => c.textContent.trim())) continue;
      const text = el.textContent.trim();
      const rects = [...el.getClientRects()].filter((r) => r.width >= 1 && r.height >= 1);
      if (text && rects.length) leaves.push({ el, rects, text: text.slice(0, 30) });
    }
    const out = [];
    for (let i = 0; i < leaves.length; i += 1) {
      for (let j = i + 1; j < leaves.length; j += 1) {
        const [a, b] = [leaves[i], leaves[j]];
        if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
        const hit = a.rects.some((p) => b.rects.some((q) => Math.min(p.right, q.right) - Math.max(p.left, q.left) > 1
          && Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top) > 1));
        if (hit) out.push(`"${a.text}" over "${b.text}"`);
      }
    }
    return out;
  };

  try {
    for (const [width, height] of [[1280, 900], [390, 844]]) {
      const p = await browser.newPage({ viewport: { width, height } });
      await p.goto(url, { waitUntil: 'networkidle', timeout: 45000 });
      await p.waitForSelector('#generator-app[data-parts="ready"]', { timeout: 30000 });
      await p.waitForSelector('#speed-dial .knob', { timeout: 30000 });
      const size = (sel) => p.evaluate((s) => parseFloat(getComputedStyle(document.querySelector(s)).fontSize), sel);
      check(`${width}: a dial's name is twice its 11 px`, await size('#speed-dial .knob-label'), 22);
      check(`${width}: Play's caption is twice its 18 px`, await size('#toggle-play'), 36);
      const look = async (where) => {
        await p.waitForTimeout(500);
        check(`${width} ${where}: no text over text`, await p.evaluate(collisions), []);
        check(`${width} ${where}: no sideways scroll`, await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), (n) => n <= 1);
      };
      await look('Simple');
      await p.evaluate(() => document.getElementById('tab-advanced').click());
      await p.evaluate(() => { for (const b of document.querySelectorAll('[id^="adv-more-"][aria-expanded="false"]')) b.click(); });
      await look('Advanced');
      await p.evaluate(() => document.getElementById('voice-edit-toggle-pad').click());
      await p.waitForSelector('#voice-editor-pad .patch-controls .knob', { timeout: 30000 });
      await look('pad editor');
      check(`${width}: every shown dial has a slider, a number and its name`, await p.evaluate(() => [...document.querySelectorAll('.knob')]
        .filter((k) => k.getClientRects().length)
        .filter((k) => !k.getAttribute('aria-label') || !['.knob-dial', '.knob-value'].every((s) => { const r = k.querySelector(s)?.getBoundingClientRect(); return r && r.width > 1 && r.height > 1 && r.left >= -1 && r.right <= innerWidth + 1; }))
        .map((k) => k.getAttribute('aria-label'))), []);
      await p.close();
    }
  } finally {
    await browser.close();
  }

  const failed = results.filter((r) => !r.ok);
  if (failed.length) throw new Error(`text-size-drive: ${failed.length} failed\n` + failed.map((r) => `  ✗ ${r.name}: ${JSON.stringify(r.got).slice(0, 900)}`).join('\n'));
  return { passed: results.length, checks: results.map((r) => r.name) };
}
